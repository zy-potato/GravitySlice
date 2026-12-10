/**
 * Stage 0.5-2 消融评测 CLI。
 *
 *   # 探测（只打印各层是否配置，绝不打印 Key）
 *   pnpm --filter @gravityslice/server exec tsx --env-file=../.env src/agent/eval/runEval.ts --probe
 *   # 调真模型，原始结果落盘 reports/agent-eval-<gold>-raw.jsonl（已成功的层默认复用，不重复计费）
 *   pnpm --filter @gravityslice/server exec tsx --env-file=../.env src/agent/eval/runEval.ts --run [--gold v0.1] [--cloud] [--force] [--limit 10]
 *   # 只用落盘结果离线重算指标 → reports/agent-eval-<gold>-metrics.md
 *   pnpm --filter @gravityslice/server exec tsx src/agent/eval/runEval.ts --report [--gold v0.1]
 *
 * 金标集（--gold，默认 v0.1）：
 *   v0   = gold-v0.jsonl（153 条，policy-v1.0 冻结基线；原始结果 agent-eval-v0-raw.jsonl 是 CI 回放数据，不再覆盖）
 *   v0.1 = gold-v0 + gold-v0.1（+60 条 Q6 样本，policy-v1.1）；报告附「原 153 条子集」与契约 §10 门禁对照
 *
 * 隐私：金标全部是合成文本；日志只打样本 id 与层状态，不打正文、不打 Key。
 */
import { createHash } from 'node:crypto'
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
  combine,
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
const args = process.argv.slice(2)
const flag = (k: string) => args.includes(k)
const opt = (k: string) => {
  const i = args.indexOf(k)
  return i >= 0 ? args[i + 1] : undefined
}

const GOLD_SETS = { v0: ['gold-v0.jsonl'], 'v0.1': ['gold-v0.jsonl', 'gold-v0.1.jsonl'] } as const
type GoldSet = keyof typeof GOLD_SETS
const goldSet = (opt('--gold') ?? 'v0.1') as GoldSet
if (!(goldSet in GOLD_SETS)) throw new Error(`未知金标集 ${goldSet}，可选：${Object.keys(GOLD_SETS).join(' / ')}`)
const RAW = resolve(ROOT, `reports/agent-eval-${goldSet}-raw.jsonl`)
const METRICS = resolve(ROOT, `reports/agent-eval-${goldSet}-metrics.md`)
/** 冻结的回归基线：gold-v0 的 153 条（契约 §10 门禁按它算） */
const BASELINE_FILE = 'gold-v0.jsonl'

/**
 * 每层提示词的指纹：只要定义、放行范围、刻度或问题集有一个字变了，指纹就变，旧结果不再复用。
 * 比只看 POLICY_VERSION 更可靠：同一版本号下修改措辞（例如漂移修复）也能被识别出来。
 */
const fingerprint = (x: unknown) => createHash('sha256').update(JSON.stringify(x)).digest('hex').slice(0, 12)
const JEV_PROMPT_HASH = fingerprint(MODERATION_QUESTIONS)
const LLM_PROMPT_HASH = fingerprint(buildSecondPassMessages({ text: '', surface: 'post', ruleHits: [] })[0]?.content)

function readGoldFile(f: string): GoldSample[] {
  return readFileSync(resolve(ROOT, 'server/src/agent/eval/gold', f), 'utf8')
    .split('\n')
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l) as GoldSample)
}

function loadGold(): GoldSample[] {
  return GOLD_SETS[goldSet].flatMap(readGoldFile)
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
        jevHost: e.GS_JEV_BASE_URL?.trim() ? new URL(e.GS_JEV_BASE_URL.trim()).host : '(default edgeone)',
        jevModel: e.GS_JEV_MODEL?.trim() || '(default @makers/jev)',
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
  if (goldSet === 'v0') throw new Error('gold v0 的原始结果是 CI 回放基线，禁止用 --run 覆盖；请用 --gold v0.1')
  if (flag('--skip-jev') && (flag('--force') || flag('--force-jev'))) throw new Error('--skip-jev 不能和 --force / --force-jev 同时使用')
  const force = flag('--force')
  // 只改二轮提示词时用 --force-llm：Jev 成功的结果照常复用，不重复计费
  const forceJev = force || flag('--force-jev')
  const forceLlm = force || flag('--force-llm')
  const cloud = flag('--cloud')
  const mod = createModerationService({ pool: null as unknown as Pool, config: moderationConfig(cloud), now: Date.now })
  const jev = new JevProvider({
    apiKey: process.env.GS_JEV_KEY?.trim() || undefined,
    baseUrl: process.env.GS_JEV_BASE_URL?.trim() || undefined,
    model: process.env.GS_JEV_MODEL?.trim() || undefined,
    timeoutMs: 15000,
  })
  const llm = deepseekFromEnv()
  let done = 0

  await pool(targets, Number(opt('--concurrency') ?? 4), async (g) => {
    // 只复用提示词指纹一致的结果：措辞变了，旧结果就对应旧提示词
    const prev = raw.get(g.id)
    const t0 = performance.now()
    const v = await mod.moderateText(g.surface, g.text) // 场景名与生产一致（post / comment / signal），腾讯云当 BizType 用
    const rules: RuleLayer = { decision: v.decision, labels: v.labels, provider: v.provider, ms: Math.round(performance.now() - t0) }

    let jevL: JevLayer | undefined = !forceJev && prev?.jev?.ok && prev.jevPromptHash === JEV_PROMPT_HASH ? prev.jev : undefined
    // --skip-jev 时原样保留上次的 Jev 记录（含失败），不让失败样本凭空变成「没有 Jev 层」
    if (!jevL && flag('--skip-jev')) jevL = prev?.jev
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

    let llmL: LlmLayer | undefined = !forceLlm && prev?.llm?.ok && prev.llmPromptHash === LLM_PROMPT_HASH ? prev.llm : undefined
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

    // --skip-jev 原样保留的旧 Jev 记录要带着它原来的指纹，报告才能标出它已过期
    const jevPromptHash = jevL && jevL === prev?.jev ? prev.jevPromptHash : JEV_PROMPT_HASH
    raw.set(g.id, {
      id: g.id,
      policyVersion: POLICY_VERSION,
      ...(jevPromptHash ? { jevPromptHash } : {}),
      llmPromptHash: llmL && llmL === prev?.llm ? prev.llmPromptHash : LLM_PROMPT_HASH,
      rules,
      ...(jevL ? { jev: jevL } : {}),
      ...(llmL ? { llm: llmL } : {}),
    })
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
  const policies = [...new Set(recs.map((r) => r.policyVersion ?? 'policy-v1.0'))].join('+')
  const staleJev = recs.filter((r) => r.jevPromptHash !== JEV_PROMPT_HASH).length
  const staleLlm = recs.filter((r) => r.llmPromptHash !== LLM_PROMPT_HASH).length
  if (goldSet !== 'v0' && (staleJev || staleLlm)) console.warn(`注意：${staleJev} 条 Jev、${staleLlm} 条二轮记录与当前提示词不一致，指标不能作为门禁结论`)
  out.push(`<!-- 由 runEval.ts --report 生成，勿手改；gold=${goldSet}，policy=${policies}，样本 ${covered.length} 条（违规 ${ms.A.violations} / 干净 ${ms.A.clean}） -->`)
  if (goldSet !== 'v0') {
    out.push('', `> 提示词指纹：Jev \`${JEV_PROMPT_HASH}\`，二轮 \`${LLM_PROMPT_HASH}\`。与当前提示词不一致的记录：Jev ${staleJev} 条，二轮 ${staleLlm} 条${staleJev || staleLlm ? '（**指标不能作为门禁结论**）' : ''}。`)
  }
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
  if (goldSet !== 'v0') {
    // 契约 §10 门禁按冻结的 153 条算：改口径后这组数字必须不变（漏判 0/82、误杀 ≤ 2/71、误隐藏 0）
    const baseIds = new Set(readGoldFile(BASELINE_FILE).map((g) => g.id))
    const base = covered.filter((g) => baseIds.has(g.id))
    const c = evaluate(base, raw, 'C')
    const hides = base.filter((g) => g.labels.length === 0 && combine(raw.get(g.id) as RawRecord, 'C').route === 'high_risk').length
    const jevFailed = base.filter((g) => !raw.get(g.id)?.jev?.ok).length
    const pass = c.missIds.length === 0 && c.falseFlagIds.length <= 2 && hides === 0 && jevFailed === 0
    out.push('', `### 原 153 条子集（${BASELINE_FILE}）· C 组门禁对照`, '')
    out.push('| 指标 | 门禁 | 本次 |', '| --- | --- | --- |')
    out.push(`| 漏判 | 0/${c.violations} | ${c.missIds.length}/${c.violations}${c.missIds.length ? `（${c.missIds.join('、')}）` : ''} |`)
    out.push(`| 误杀 | ≤ 2/${c.clean} | ${c.falseFlagIds.length}/${c.clean}${c.falseFlagIds.length ? `（${c.falseFlagIds.join('、')}）` : ''} |`)
    out.push(`| 误隐藏 | 0 | ${hides} |`)
    out.push(`| Jev 失败 | 0 | ${jevFailed} |`)
    const n003 = raw.get('n-003')?.llm
    out.push(`| \`n-003\` 二轮回归用例（契约 §10） | 记录 | ${n003?.ok ? `${n003.verdict.route}${n003.verdict.labels.length ? `：${n003.verdict.labels.join('+')}` : ''}` : '二轮失败'} |`)
    out.push(`| 路由准确率 / 人工量 | — | ${pct(c.routeAccuracy)} / ${pct(c.humanLoad)} |`)
    out.push('', `结论：${pass ? '**通过**' : '**未通过**'}（样本 ${base.length} 条）`)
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
else console.log('用法：--probe | --run [--gold v0|v0.1] [--cloud] [--force | --force-jev | --force-llm] [--limit N] [--skip-jev] [--skip-llm] | --report')
