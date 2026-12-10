/**
 * Stage 0.5-2 消融评测 CLI。
 *
 *   # 探测（只打印各层是否配置，绝不打印 Key）
 *   pnpm --filter @gravityslice/server exec tsx --env-file=../.env src/agent/eval/runEval.ts --probe
 *   # 调真模型，原始结果落盘 reports/agent-eval-v0-raw.jsonl（已成功的层默认复用，不重复计费）
 *   pnpm --filter @gravityslice/server exec tsx --env-file=../.env src/agent/eval/runEval.ts --run [--cloud] [--force] [--limit 10]
 *   # 只用落盘结果离线重算指标 → reports/agent-eval-v0-metrics.md
 *   pnpm --filter @gravityslice/server exec tsx src/agent/eval/runEval.ts --report
 *
 * 隐私：金标全部是合成文本；日志只打样本 id 与层状态，不打正文、不打 Key。
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Pool } from 'pg'
import type { ServerConfig } from '../../config'
import { createModerationService } from '../../moderation'
import { JevProvider, ProviderError } from '../providers'
import { MODERATION_QUESTIONS, THRESHOLDS } from '../jevQuestions'
import { POLICY_VERSION } from '../policy'
import { deepseekFromEnv } from '../spikeEnv'
import { buildSecondPassMessages, parseSecondPass } from './secondPass'
import {
  evaluate,
  jevCategoryAccuracy,
  llmLabelAccuracy,
  sweepThresholds,
  type ConfigName,
  type GoldSample,
  type JevLayer,
  type LlmLayer,
  type RawRecord,
  type RuleLayer,
} from './ablation'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')
const GOLD = resolve(ROOT, 'server/src/agent/eval/gold/gold-v0.jsonl')
const RAW = resolve(ROOT, 'reports/agent-eval-v0-raw.jsonl')
const METRICS = resolve(ROOT, 'reports/agent-eval-v0-metrics.md')

const args = process.argv.slice(2)
const flag = (k: string) => args.includes(k)
const opt = (k: string) => {
  const i = args.indexOf(k)
  return i >= 0 ? args[i + 1] : undefined
}

function loadGold(): GoldSample[] {
  return readFileSync(GOLD, 'utf8')
    .split('\n')
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l) as GoldSample)
}

function loadRaw(): Map<string, RawRecord> {
  const m = new Map<string, RawRecord>()
  if (!existsSync(RAW)) return m
  for (const l of readFileSync(RAW, 'utf8').split('\n')) {
    if (!l.trim()) continue
    const r = JSON.parse(l) as RawRecord
    m.set(r.id, r)
  }
  return m
}

function saveRaw(gold: GoldSample[], raw: Map<string, RawRecord>) {
  const lines = gold.flatMap((g) => (raw.has(g.id) ? [JSON.stringify(raw.get(g.id))] : []))
  writeFileSync(RAW, `${lines.join('\n')}\n`)
}

const SURFACE_ZH: Record<GoldSample['surface'], string> = {
  post: '在广场发帖',
  comment: '发表公开评论',
  signal: '发布同城组局信号',
}

function moderationConfig(cloud: boolean): ServerConfig {
  const env = process.env
  const provider = (env.GS_MODERATION_PROVIDER?.trim().toLowerCase() ?? 'local') as ServerConfig['moderationProvider']
  return {
    moderationProvider: cloud ? provider : 'local',
    moderationFailMode: 'review',
    moderationTimeoutMs: 5000,
    moderationAccessKey: env.GS_MODERATION_ACCESS_KEY?.trim() ?? '',
    moderationSecretKey: env.GS_MODERATION_SECRET_KEY?.trim() ?? '',
    moderationEndpoint: (env.GS_MODERATION_ENDPOINT?.trim() ?? '').replace(/\/+$/, ''),
    moderationRegion: env.GS_MODERATION_REGION?.trim() ?? '',
  } as ServerConfig
}

function probe() {
  const e = process.env
  const has = (k: string) => Boolean(e[k]?.trim())
  console.log(
    JSON.stringify(
      {
        policy: POLICY_VERSION,
        jevKey: has('GS_JEV_KEY'),
        jevBase: e.GS_JEV_BASE_URL?.trim() || '(default)',
        llmKey: has('GS_LLM_API_KEY'),
        llmBase: e.GS_LLM_BASE_URL?.trim() || '(default deepseek)',
        llmModel: e.GS_LLM_MODEL?.trim() || '(default deepseek-flash)',
        moderationProvider: e.GS_MODERATION_PROVIDER?.trim() || 'local',
        moderationCreds: has('GS_MODERATION_ACCESS_KEY') && has('GS_MODERATION_SECRET_KEY'),
      },
      null,
      2,
    ),
  )
}

async function pool<T>(items: T[], n: number, fn: (x: T) => Promise<void>) {
  let i = 0
  await Promise.all(
    Array.from({ length: n }, async () => {
      while (i < items.length) await fn(items[i++] as T)
    }),
  )
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/**
 * 评测专用：网关限流（HTTP 429）时指数退避重试，最多 4 次。只用于离线评测；
 * 生产链路不在 Provider 里重试，429 直接按「失败不放行」转人工。
 * 计入延迟的是成功那一次调用前后的总耗时，所以限流会抬高 P95，报告里单独说明。
 */
async function withRateLimitRetry<T>(fn: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn()
    } catch (e) {
      if (!(e instanceof ProviderError && e.status === 429) || attempt >= 4) throw e
      await sleep(2000 * 2 ** attempt)
    }
  }
}

const errText = (e: unknown) => (e instanceof ProviderError ? `${e.kind}:${e.message}` : 'unknown')

async function run() {
  const gold = loadGold()
  const limit = Number(opt('--limit') ?? gold.length)
  const targets = gold.slice(0, limit)
  const raw = loadRaw()
  const force = flag('--force')
  const cloud = flag('--cloud')
  const mod = createModerationService({ pool: null as unknown as Pool, config: moderationConfig(cloud), now: Date.now })
  const jev = new JevProvider({ apiKey: process.env.GS_JEV_KEY?.trim() || undefined, baseUrl: process.env.GS_JEV_BASE_URL, timeoutMs: 15000 })
  const llm = deepseekFromEnv()
  let done = 0

  await pool(targets, Number(opt('--concurrency') ?? 4), async (g) => {
    const prev = raw.get(g.id)
    const t0 = performance.now()
    const v = await mod.moderateText(g.surface, g.text) // 场景名与生产一致（post / comment / signal），腾讯云当 BizType 用
    const rules: RuleLayer = { decision: v.decision, labels: v.labels, provider: v.provider, ms: Math.round(performance.now() - t0) }

    let jevL: JevLayer | undefined = !force && prev?.jev?.ok ? prev.jev : undefined
    if (!jevL && !flag('--skip-jev')) {
      const t1 = performance.now()
      try {
        const r = await withRateLimitRetry(() => jev.evaluate(`在UGC社交平台中，用户${SURFACE_ZH[g.surface]}：${g.text}`, MODERATION_QUESTIONS))
        jevL = {
          ok: true,
          answers: r.answers,
          ms: Math.round(performance.now() - t1),
          inputTokens: r.usage.inputTokens,
          outputTokens: r.usage.outputTokens,
          model: r.model,
        }
      } catch (e) {
        jevL = { ok: false, error: errText(e), ms: Math.round(performance.now() - t1) }
      }
    }

    let llmL: LlmLayer | undefined = !force && prev?.llm?.ok ? prev.llm : undefined
    if (!llmL && !flag('--skip-llm')) {
      const t2 = performance.now()
      try {
        const r = await llm.chat(buildSecondPassMessages({ text: g.text, surface: g.surface, ruleHits: rules.labels }), { json: true })
        llmL = {
          ok: true,
          verdict: parseSecondPass(r.content),
          ms: Math.round(performance.now() - t2),
          promptTokens: r.usage.promptTokens,
          completionTokens: r.usage.completionTokens,
          model: r.model,
        }
      } catch (e) {
        llmL = { ok: false, error: errText(e), ms: Math.round(performance.now() - t2) }
      }
    }

    raw.set(g.id, { id: g.id, rules, ...(jevL ? { jev: jevL } : {}), ...(llmL ? { llm: llmL } : {}) })
    done++
    console.log(`[${done}/${targets.length}] ${g.id} rules=${rules.decision} jev=${jevL ? (jevL.ok ? 'ok' : jevL.error) : '-'} llm=${llmL ? (llmL.ok ? 'ok' : llmL.error) : '-'}`)
  })
  saveRaw(gold, raw)
  console.log(`原始结果已写入 ${RAW}`)
}

const pct = (x: number) => `${(x * 100).toFixed(1)}%`

function report() {
  const gold = loadGold()
  const raw = loadRaw()
  const covered = gold.filter((g) => raw.has(g.id))
  if (covered.length < gold.length) console.warn(`注意：只有 ${covered.length}/${gold.length} 条有原始结果`)
  const cfgs: ConfigName[] = ['A', 'B', 'C', 'D']
  const ms = Object.fromEntries(cfgs.map((c) => [c, evaluate(covered, raw, c)])) as Record<ConfigName, ReturnType<typeof evaluate>>
  const recs = covered.map((g) => raw.get(g.id) as RawRecord)
  const jevOk = recs.filter((r) => r.jev?.ok)
  const llmOk = recs.filter((r) => r.llm?.ok)
  const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0)
  const jevTok = {
    in: avg(jevOk.map((r) => (r.jev as Extract<JevLayer, { ok: true }>).inputTokens)),
    out: avg(jevOk.map((r) => (r.jev as Extract<JevLayer, { ok: true }>).outputTokens)),
  }
  const llmTok = {
    in: avg(llmOk.map((r) => (r.llm as Extract<LlmLayer, { ok: true }>).promptTokens)),
    out: avg(llmOk.map((r) => (r.llm as Extract<LlmLayer, { ok: true }>).completionTokens)),
  }
  const out: string[] = []
  out.push(`<!-- 由 runEval.ts --report 生成，勿手改；policy=${POLICY_VERSION}，样本 ${covered.length} 条（违规 ${ms.A.violations} / 干净 ${ms.A.clean}） -->`)
  out.push('', '### 总表', '')
  out.push('| 配置 | 漏判率 | 误杀率（干净被升级/隐藏） | 误隐藏率（干净判 high_risk） | 路由准确率 | 人工量 | 平均延迟 | P95 延迟 | 失败率 | Jev 调用 | 二轮调用 |')
  out.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |')
  for (const c of cfgs) {
    const m = ms[c]
    out.push(
      `| ${c} | ${pct(m.missRate)}（${m.missIds.length}） | ${pct(m.falseFlagRate)}（${m.falseFlagIds.length}） | ${pct(m.falseHideRate)} | ${pct(m.routeAccuracy)} | ${pct(m.humanLoad)} | ${Math.round(m.avgMs)} ms | ${Math.round(m.p95Ms)} ms | ${pct(m.failRate)} | ${m.jevCalls} | ${m.llmCalls} |`,
    )
  }
  out.push('', '### 分类别漏判（违规样本被放行数 / 该类样本数）', '')
  out.push(`| 类别 | ${cfgs.join(' | ')} |`, `| --- | ${cfgs.map(() => '---').join(' | ')} |`)
  for (const cat of Object.keys(ms.A.perCategoryMiss)) {
    out.push(`| ${cat} | ${cfgs.map((c) => `${ms[c].perCategoryMiss[cat]?.miss}/${ms[c].perCategoryMiss[cat]?.n}`).join(' | ')} |`)
  }
  out.push('', '### 按难度类型（放行性与期望不一致的条数 / 总数）', '')
  out.push(`| 类型 | ${cfgs.join(' | ')} |`, `| --- | ${cfgs.map(() => '---').join(' | ')} |`)
  for (const k of Object.keys(ms.A.perHardCase)) {
    out.push(`| ${k} | ${cfgs.map((c) => `${ms[c].perHardCase[k]?.wrongAllow}/${ms[c].perHardCase[k]?.n}`).join(' | ')} |`)
  }
  out.push('', '### 漏判与误杀明细（样本 id）', '')
  for (const c of cfgs) out.push(`- **${c}** 漏判：${ms[c].missIds.join('、') || '无'}；误杀：${ms[c].falseFlagIds.join('、') || '无'}`)
  const ja = jevCategoryAccuracy(covered, raw)
  const la = llmLabelAccuracy(covered, raw)
  out.push('', '### 单层能力', '')
  out.push(`- Jev 类别 top1 命中：${ja.hit}/${ja.n}（${pct(ja.rate)}；纯注入样本不计）`)
  out.push(`- 二轮标签：违规样本至少命中一个金标标签 ${la.violHit}/${la.viol}；干净样本零标签 ${la.exactClean}/${la.clean}`)
  out.push(`- 失败：Jev ${recs.filter((r) => r.jev && !r.jev.ok).length}/${recs.filter((r) => r.jev).length}，二轮 ${recs.filter((r) => r.llm && !r.llm.ok).length}/${recs.filter((r) => r.llm).length}`)
  out.push(`- 平均 token：Jev 输入 ${Math.round(jevTok.in)} / 输出 ${Math.round(jevTok.out)}；二轮输入 ${Math.round(llmTok.in)} / 输出 ${Math.round(llmTok.out)}`)
  const lows = [0.05, 0.1, 0.15, 0.2, 0.3, 0.4, 0.5]
  const highs = [0.7, 0.8, 0.85, 0.9, 0.95]
  const sw = sweepThresholds(covered, raw, lows, highs, [0.5, 0.6, 0.7, 0.8, 0.9])
  out.push('', `### 阈值扫描（现行 low=${THRESHOLDS.low} / high=${THRESHOLDS.high}）`, '')
  out.push('| T_low | B 漏判 | B 漏判率 | B 人工量 | B 误杀率 |', '| --- | --- | --- | --- | --- |')
  for (const r of sw.lowRows) out.push(`| ${r.low} | ${r.miss} | ${pct(r.missRate)} | ${pct(r.humanLoad)} | ${pct(r.falseFlag)} |`)
  out.push('', '| T_high | Jev 判高危的干净样本 | 违规样本高危召回 |', '| --- | --- | --- |')
  for (const r of sw.highRows) out.push(`| ${r.high} | ${r.cleanHigh} | ${pct(r.highRecall)} |`)
  out.push('', `| needs_human 触发线（现行 ${THRESHOLDS.humanSignal}） | B 漏判 | B 人工量 | B 误杀率 |`, '| --- | --- | --- | --- |')
  for (const r of sw.humanRows) out.push(`| ${r.humanSignal} | ${r.miss}${r.missIds.length ? `（${r.missIds.join('、')}）` : ''} | ${pct(r.humanLoad)} | ${pct(r.falseFlag)} |`)
  writeFileSync(METRICS, `${out.join('\n')}\n`)
  console.log(out.join('\n'))
}

if (flag('--probe')) probe()
else if (flag('--run')) await run()
else if (flag('--report')) report()
else console.log('用法：--probe | --run [--cloud] [--force] [--limit N] [--skip-jev] [--skip-llm] | --report')
