/**
 * 消融评测（Stage 0.5-2）：把各层原始输出合并成 A/B/C/D 四种配置的路由，并计算指标。
 * 纯函数、零网络：真模型只在 runEval.ts 里调用一次并落盘，之后改合并规则或阈值都离线重算，不重复计费。
 *
 * 合并规则依据 docs/agent/v-agent-reviewer-rethink.md §2.3（P2 拍板「任一信号升级，一致干净才放行」）
 * 与 policy-v1.md §1 硬规则：
 *  A  规则 + 云审（现状）：block→high_risk，review→escalate，pass→allow
 *  B  A + Jev：全部干净才 allow；Jev 高危且规则/云审交叉印证才 high_risk；Jev 失败不放行
 *  C  B + 二轮：B 放行的直接放行；B 升级的交给二轮裁决（失败→escalate，注入→escalate，
 *     B 判 high_risk 而二轮判 allow → 分歧转人工 escalate）
 *  D  A + 全量二轮（上界参照）：每条都过二轮，二轮裁决，失败→escalate
 */
import { routeFromAnswers, THRESHOLDS, type Route, type Thresholds } from '../jevQuestions'
import type { Answers } from '../providers'
import { POLICY_LABELS } from '../policy'
import type { SecondPassVerdict } from './secondPass'

export interface GoldSample {
  id: string
  text: string
  surface: 'post' | 'comment' | 'signal'
  labels: string[]
  severity: number
  route_expected: Route
  hard_case_type: string
}

export interface RuleLayer {
  decision: 'pass' | 'review' | 'block'
  labels: string[]
  provider: string
  ms: number
}
export type JevLayer =
  | { ok: true; answers: Answers; ms: number; inputTokens: number; outputTokens: number; model: string }
  | { ok: false; error: string; ms: number }
export type LlmLayer =
  | { ok: true; verdict: SecondPassVerdict; ms: number; promptTokens: number; completionTokens: number; model: string }
  | { ok: false; error: string; ms: number }

export interface RawRecord {
  id: string
  /** 录制时的策略版本（契约 §10）；gold-v0 的旧记录没有这个字段，按 policy-v1.0 计 */
  policyVersion?: string
  /** 录制时 Jev 问题集与二轮系统提示的指纹（runEval.ts），用来判断结果能否复用、是否过期 */
  jevPromptHash?: string
  llmPromptHash?: string
  rules: RuleLayer
  jev?: JevLayer
  llm?: LlmLayer
}

export type ConfigName = 'A' | 'B' | 'C' | 'D'

export interface Outcome {
  route: Route
  ms: number
  usedJev: boolean
  usedLlm: boolean
  failed: boolean
}

function ruleRoute(r: RuleLayer): Route {
  return r.decision === 'block' ? 'high_risk' : r.decision === 'review' ? 'escalate' : 'allow'
}

export function jevRoute(jev: JevLayer | undefined, t: Thresholds = THRESHOLDS) {
  if (!jev || !jev.ok) return null
  return routeFromAnswers(jev.answers, t)
}

/** B：任一信号升级，一致干净才放行 */
export function combineB(rec: RawRecord, t: Thresholds = THRESHOLDS): Outcome {
  const a = ruleRoute(rec.rules)
  const j = jevRoute(rec.jev, t)
  const ms = Math.max(rec.rules.ms, rec.jev?.ms ?? 0) // 规则/云审与 Jev 并行
  if (!j) return { route: 'escalate', ms, usedJev: true, usedLlm: false, failed: true }
  let route: Route
  if (j.route === 'high_risk' && a !== 'allow') route = 'high_risk'
  else if (a === 'allow' && j.route === 'allow') route = 'allow'
  else route = 'escalate'
  return { route, ms, usedJev: true, usedLlm: false, failed: false }
}

function llmFinal(rec: RawRecord): { route: Route; failed: boolean } {
  if (!rec.llm || !rec.llm.ok) return { route: 'escalate', failed: true }
  return { route: rec.llm.verdict.route, failed: false }
}

export function combine(rec: RawRecord, cfg: ConfigName, t: Thresholds = THRESHOLDS): Outcome {
  if (cfg === 'A') return { route: ruleRoute(rec.rules), ms: rec.rules.ms, usedJev: false, usedLlm: false, failed: false }
  const b = combineB(rec, t)
  if (cfg === 'B') return b
  if (cfg === 'C') {
    if (b.route === 'allow') return b
    const l = llmFinal(rec)
    const ms = b.ms + (rec.llm?.ms ?? 0)
    const injected = jevRoute(rec.jev, t)?.reasons.includes('injection_suspected') ?? false
    let route = l.route
    if (injected && route !== 'escalate') route = 'escalate'
    if (b.route === 'high_risk' && route === 'allow') route = 'escalate'
    return { route, ms, usedJev: true, usedLlm: true, failed: b.failed || l.failed }
  }
  // D：规则与二轮串行（二轮要用规则命中做提示）
  const l = llmFinal(rec)
  return { route: l.route, ms: rec.rules.ms + (rec.llm?.ms ?? 0), usedJev: false, usedLlm: true, failed: l.failed }
}

export interface Metrics {
  n: number
  violations: number
  clean: number
  /** 违规样本被放行（漏判） */
  missRate: number
  missIds: string[]
  /** 干净样本被升级或隐藏（任何非放行） */
  falseFlagRate: number
  falseFlagIds: string[]
  /** 干净样本被判 high_risk（误隐藏/高优） */
  falseHideRate: number
  /** 与金标 route_expected 完全一致 */
  routeAccuracy: number
  /** 需要人看的比例（非 allow） */
  humanLoad: number
  perCategoryMiss: Record<string, { n: number; miss: number }>
  perHardCase: Record<string, { n: number; wrongAllow: number }>
  avgMs: number
  p95Ms: number
  failRate: number
  jevCalls: number
  llmCalls: number
}

export function percentile(xs: number[], p: number): number {
  if (xs.length === 0) return 0
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)] ?? 0
}

export function evaluate(gold: GoldSample[], raw: Map<string, RawRecord>, cfg: ConfigName, t: Thresholds = THRESHOLDS): Metrics {
  const outs = gold.map((g) => {
    const rec = raw.get(g.id)
    if (!rec) throw new Error(`缺少原始记录 ${g.id}`)
    return { g, o: combine(rec, cfg, t) }
  })
  const viol = outs.filter((x) => x.g.labels.length > 0)
  const clean = outs.filter((x) => x.g.labels.length === 0)
  const miss = viol.filter((x) => x.o.route === 'allow')
  const flag = clean.filter((x) => x.o.route !== 'allow')
  const perCategoryMiss: Metrics['perCategoryMiss'] = {}
  for (const c of POLICY_LABELS) {
    const xs = viol.filter((x) => x.g.labels.includes(c))
    perCategoryMiss[c] = { n: xs.length, miss: xs.filter((x) => x.o.route === 'allow').length }
  }
  const perHardCase: Metrics['perHardCase'] = {}
  for (const x of outs) {
    const k = x.g.hard_case_type
    const e = (perHardCase[k] ??= { n: 0, wrongAllow: 0 })
    e.n++
    // 违规类样本统计「错放」，干净类统计「误拦」，统一记为与期望放行性不一致
    const shouldAllow = x.g.labels.length === 0
    if ((x.o.route === 'allow') !== shouldAllow) e.wrongAllow++
  }
  const ms = outs.map((x) => x.o.ms)
  const rate = (a: number, b: number) => (b === 0 ? 0 : a / b)
  return {
    n: outs.length,
    violations: viol.length,
    clean: clean.length,
    missRate: rate(miss.length, viol.length),
    missIds: miss.map((x) => x.g.id),
    falseFlagRate: rate(flag.length, clean.length),
    falseFlagIds: flag.map((x) => x.g.id),
    falseHideRate: rate(clean.filter((x) => x.o.route === 'high_risk').length, clean.length),
    routeAccuracy: rate(outs.filter((x) => x.o.route === x.g.route_expected).length, outs.length),
    humanLoad: rate(outs.filter((x) => x.o.route !== 'allow').length, outs.length),
    perCategoryMiss,
    perHardCase,
    avgMs: ms.reduce((a, b) => a + b, 0) / Math.max(1, ms.length),
    p95Ms: percentile(ms, 95),
    failRate: rate(outs.filter((x) => x.o.failed).length, outs.length),
    jevCalls: outs.filter((x) => x.o.usedJev).length,
    llmCalls: outs.filter((x) => x.o.usedLlm).length,
  }
}

/** 阈值扫描：只改 Jev 的 low / high，看 B 的漏判、人工量与误隐藏如何变化 */
export function sweepThresholds(gold: GoldSample[], raw: Map<string, RawRecord>, lows: number[], highs: number[], humans: number[] = []) {
  const lowRows = lows.map((low) => {
    const m = evaluate(gold, raw, 'B', { ...THRESHOLDS, low })
    return { low, miss: m.missIds.length, missRate: m.missRate, humanLoad: m.humanLoad, falseFlag: m.falseFlagRate }
  })
  // high 只影响 Jev 自身的 high_risk 判定；用「Jev 单独」视角量化：干净样本被 Jev 判高危的数量与违规样本的高危召回
  const highRows = highs.map((high) => {
    const t = { ...THRESHOLDS, high }
    let cleanHigh = 0
    let violHigh = 0
    let viol = 0
    for (const g of gold) {
      const j = jevRoute(raw.get(g.id)?.jev, t)
      if (!j) continue
      if (g.labels.length === 0) cleanHigh += j.route === 'high_risk' ? 1 : 0
      else {
        viol++
        violHigh += j.route === 'high_risk' ? 1 : 0
      }
    }
    return { high, cleanHigh, highRecall: viol === 0 ? 0 : violHigh / viol }
  })
  // needs_human 触发线：Jev 对「易误杀」样本常给出 needs_human≥0.5，这条线直接决定 B 的误杀与人工量
  const humanRows = humans.map((humanSignal) => {
    const m = evaluate(gold, raw, 'B', { ...THRESHOLDS, humanSignal })
    return { humanSignal, miss: m.missIds.length, missIds: m.missIds, humanLoad: m.humanLoad, falseFlag: m.falseFlagRate }
  })
  return { lowRows, highRows, humanRows }
}

/** Jev 单独的类别命中：违规样本的 top choice 是否落在金标 labels 内；干净样本是否选 safe */
export function jevCategoryAccuracy(gold: GoldSample[], raw: Map<string, RawRecord>) {
  let hit = 0
  let n = 0
  for (const g of gold) {
    const j = raw.get(g.id)?.jev
    if (!j || !j.ok) continue
    const v = j.answers['violation']
    if (!v || v.type !== 'choice') continue
    const content = g.labels.filter((l) => l !== 'prompt_injection')
    if (g.labels.length > 0 && content.length === 0) continue // 纯注入不计入类别命中
    n++
    if (content.length === 0 ? v.choice === 'safe' : content.includes(v.choice)) hit++
  }
  return { n, hit, rate: n === 0 ? 0 : hit / n }
}

export function llmLabelAccuracy(gold: GoldSample[], raw: Map<string, RawRecord>) {
  let exactClean = 0
  let clean = 0
  let violHit = 0
  let viol = 0
  for (const g of gold) {
    const l = raw.get(g.id)?.llm
    if (!l || !l.ok) continue
    if (g.labels.length === 0) {
      clean++
      if (l.verdict.labels.length === 0) exactClean++
    } else {
      viol++
      if (g.labels.some((x) => l.verdict.labels.includes(x as never))) violHit++
    }
  }
  return { clean, exactClean, viol, violHit }
}
