/**
 * audit 图的业务节点与路由（复盘 §1.7.2）——两套运行时共用同一份，保证对比的只是「运行时」。
 *
 * 节点签名统一为 (state, deps) => { update, raw? }：
 *  - update：写回 State 的增量；raw：模型原始响应（落 agent_steps.raw_json，供录制回放）
 *  - 副作用节点（hide / execute）只通过 deps.q 写库：自研方案传入「本步 checkpoint 所在事务」，
 *    LangGraph 方案只能传连接池（它的 checkpoint 在另一条连接、另一个事务里）。
 */
import { createHash } from 'node:crypto'
import type pg from 'pg'
import { routeFromAnswers, type RouteDecision } from '../../jevQuestions'
import { crashPoint, now } from './crash'
import type { FakeProviders, Impl } from './fakes'

export type Route = 'allow' | 'allow_sampled' | 'escalate' | 'high_risk'
export type HumanAction = 'remove' | 'restore' | 'dismiss'

export interface AuditState {
  runId: string
  postId: string
  versions: { graphVersion: number; policyVersion: string; lexiconVersion: string; thresholdsVersion: string; models: string }
  snapshot?: string
  normalized?: string
  ruleHits?: string[]
  jev?: RouteDecision
  route?: Route
  llm?: { verdict: string; reason: string } | { error: string }
  breakerTripped?: boolean
  hidden?: boolean
  proposal?: { title: string; evidence: string[] }
  humanDecision?: { action: HumanAction; by: string; at: string }
  executed?: string
  notified?: boolean
  feedback?: { caseCandidate: boolean }
}

export interface Deps {
  impl: Impl
  fakes: FakeProviders
  /** 业务库写入口：A = 本步事务；B = 连接池 */
  q: Pick<pg.PoolClient, 'query'>
  /** 记录节点入口（含 interrupt 之前的代码），用于观察重跑 */
  enter(node: string): Promise<void>
}

export interface NodeOut { update: Partial<AuditState>; raw?: unknown }
export type AuditNode = (s: AuditState, d: Deps) => Promise<NodeOut>

export const VERSIONS_V1: AuditState['versions'] = {
  graphVersion: 1, policyVersion: 'policy-v1', lexiconVersion: 'lex-v1', thresholdsVersion: 'th-v1', models: 'jev@makers+xing4.1-preview',
}

/** runId = hash(target, contentVersion, policyVersion)：同一版本内容只审一次（复盘 §1.4 幂等） */
export function auditRunId(postId: string, contentVersion = 1, policyVersion = VERSIONS_V1.policyVersion): string {
  return 'audit_' + createHash('sha256').update(`post:${postId}:${contentVersion}:${policyVersion}`).digest('hex').slice(0, 16)
}

const SAMPLE_PCT = 8
const BREAKER_LIMIT = 20

export const nodes: Record<string, AuditNode> = {
  async sanitize(s, d) {
    await d.enter('sanitize')
    const r = await d.q.query<{ text: string }>('SELECT text FROM spike.posts WHERE id = $1', [s.postId])
    // 真实实现：剥离坐标/PII 字段 + UGC 定界；spike 只保留定界
    return { update: { snapshot: `<<<UGC\n${r.rows[0]?.text ?? ''}\nUGC>>>` } }
  },
  async normalize(s, d) {
    await d.enter('normalize')
    const text = (s.snapshot ?? '').replace(/加\s*[vV微]\s*[xX信]?|[vV][xX]|[wW][xX]/g, '加微信')
    return { update: { normalized: text } }
  },
  async rules(s, d) {
    await d.enter('rules')
    const hits: string[] = []
    if (/加微信\s*[:：]?\s*[A-Za-z0-9_-]{4,}/.test(s.normalized ?? '')) hits.push('offsite_contact')
    if (/包夜|陪玩|私下交易/.test(s.normalized ?? '')) hits.push('paid_companion_hint')
    return { update: { ruleHits: hits } }
  },
  async jev_triage(s, d) {
    await d.enter('jev_triage')
    const rec = await d.fakes.jev(s.postId)
    return { update: { jev: routeFromAnswers(rec.answers) }, raw: rec }
  },
  async merge_route(s, d) {
    await d.enter('merge_route')
    // 复盘 P2：任一信号升级，一致干净才放行；放行区间按 runId 确定性抽检
    const jevRoute = s.jev?.route ?? 'escalate'
    let route: Route
    if (jevRoute === 'high_risk') route = 'high_risk'
    else if (jevRoute === 'escalate' || (s.ruleHits?.length ?? 0) > 0) route = 'escalate'
    else route = parseInt(s.runId.slice(-4), 16) % 100 < SAMPLE_PCT ? 'allow_sampled' : 'allow'
    return { update: { route } }
  },
  async llm_review(s, d) {
    await d.enter('llm_review')
    try {
      const rec = await d.fakes.xing(s.postId)
      return { update: { llm: JSON.parse(rec.content) as { verdict: string; reason: string } }, raw: rec }
    } catch (e) {
      return { update: { llm: { error: (e as Error).message } } }
    }
  },
  async breaker(_s, d) {
    await d.enter('breaker')
    const r = await d.q.query<{ n: string }>(
      `SELECT count(*) AS n FROM spike.moderation_effects WHERE impl = $1 AND kind = 'hide' AND at > now() - interval '10 minutes'`,
      [d.impl],
    )
    return { update: { breakerTripped: Number(r.rows[0]?.n ?? 0) >= BREAKER_LIMIT } }
  },
  /** 副作用：先隐后审。幂等键 runId:hide */
  async hide(s, d) {
    await d.enter('hide')
    await d.q.query('INSERT INTO spike.effect_attempts (impl, run_id, kind) VALUES ($1, $2, $3)', [d.impl, s.runId, 'hide'])
    const ins = await d.q.query(
      `INSERT INTO spike.moderation_effects (idem_key, impl, kind, post_id) VALUES ($1, $2, 'hide', $3) ON CONFLICT DO NOTHING`,
      [`${d.impl}:${s.runId}:hide`, d.impl, s.postId],
    )
    if (ins.rowCount === 1) await d.q.query('UPDATE spike.posts SET auto_hidden = true WHERE id = $1', [s.postId])
    crashPoint('after-effect:hide')
    return { update: { hidden: true } }
  },
  async proposal(s, d) {
    await d.enter('proposal')
    const evidence = [
      ...(s.ruleHits ?? []).map((h) => `rule:${h}`),
      s.jev ? `jev:${s.jev.category} risk=${s.jev.risk.toFixed(2)}` : 'jev:n/a',
      s.llm && 'verdict' in s.llm ? `xing:${s.llm.verdict}（${s.llm.reason}）` : 'xing:n/a',
    ]
    return { update: { proposal: { title: s.hidden ? '已先隐，待复审' : '建议隐藏，待复审', evidence } } }
  },
  /** 副作用：执行管理员决定（真实实现复用 admin.service 写接口 + admin_audit_logs，同一事务） */
  async execute(s, d) {
    await d.enter('execute')
    const action = s.humanDecision?.action ?? 'dismiss'
    await d.q.query('INSERT INTO spike.effect_attempts (impl, run_id, kind) VALUES ($1, $2, $3)', [d.impl, s.runId, 'execute'])
    const ins = await d.q.query(
      `INSERT INTO spike.moderation_effects (idem_key, impl, kind, post_id) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
      [`${d.impl}:${s.runId}:execute`, d.impl, `execute:${action}`, s.postId],
    )
    if (ins.rowCount === 1) {
      if (action === 'remove') await d.q.query('UPDATE spike.posts SET removed = true WHERE id = $1', [s.postId])
      if (action === 'restore') await d.q.query('UPDATE spike.posts SET auto_hidden = false WHERE id = $1', [s.postId])
    }
    // 管理审计日志故意不做幂等（真实 admin_audit_logs 也是追加型），用来暴露「执行了几次」
    await d.q.query('INSERT INTO spike.admin_audit_logs (impl, run_id, action) VALUES ($1, $2, $3)', [d.impl, s.runId, action])
    return { update: { executed: action } }
  },
  /** v2 新增节点：用来观察「等人工期间发了新版本」 */
  async notify_author(_s, d) {
    await d.enter('notify_author')
    return { update: { notified: true } }
  },
  async feedback(s, d) {
    await d.enter('feedback')
    return { update: { feedback: { caseCandidate: s.humanDecision?.action === 'remove' } } }
  },
}

// ───────── 路由（条件边）：两套运行时共用 ─────────
export function afterMerge(s: AuditState): 'END' | 'llm_review' | 'breaker' {
  if (s.route === 'allow') return 'END'
  if (s.route === 'high_risk') return 'breaker'
  return 'llm_review'
}
export function afterLlm(s: AuditState): 'END' | 'proposal' {
  return s.route === 'allow_sampled' && s.llm && 'verdict' in s.llm && s.llm.verdict === 'allow' ? 'END' : 'proposal'
}
export function afterBreaker(s: AuditState): 'proposal' | 'hide' {
  return s.breakerTripped ? 'proposal' : 'hide'
}

/** 人工节点的中断载荷（审批卡） */
export function interruptPayload(s: AuditState) {
  return { kind: 'audit_review', runId: s.runId, postId: s.postId, proposal: s.proposal, askedAt: now().toISOString() }
}
