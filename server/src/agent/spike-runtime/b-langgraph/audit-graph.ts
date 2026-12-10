/**
 * 方案 B：LangGraph.js 1.7.8 + PostgresSaver 实现同一张 audit 图（业务节点与方案 A 共用 shared/audit.ts）。
 *
 * API 依据（官方文档 docs.langchain.com/oss/javascript/langgraph/*，2026-12-10 查阅）：
 *  - StateSchema + zod 字段（graph-api-state：Prefer StateSchema over the legacy alternatives）
 *  - addNode(name, fn, { retryPolicy }) / addEdge / addConditionalEdges(src, router, pathMap)
 *  - interrupt(payload) 暂停；new Command({ resume }) 恢复；恢复时「整个节点从头重跑」（interrupts: Rules of interrupts）
 *  - compile({ checkpointer })；invoke(input, { configurable: { thread_id }, durability: 'sync' })
 *  - 崩溃后继续：invoke(null, config)（checkpointers 页）
 *
 * 与方案 A 的结构性差异（本文件就是证据）：
 *  - checkpoint 由 PostgresSaver 写在 lg.* 表、它自己的连接/事务里；我们要的审计表 spike.agent_steps 只能在节点里另写一次
 *    （第二份状态）。崩溃发生在「审计已写、checkpoint 未写」之间 → 节点重跑 → 审计表多一行且内容可能与 State 不同。
 *  - 副作用节点（hide / execute）无法与 checkpoint 同事务，只能靠幂等键兜底。
 *  - await_human 节点里 interrupt() 之前的代码在恢复时会再执行一次。
 */
import { Command, END, START, StateGraph, StateSchema, interrupt } from '@langchain/langgraph'
import { PostgresSaver } from '@langchain/langgraph-checkpoint-postgres'
import { z } from 'zod' // 需 zod ≥ 4.2（StateSchema 要求 Standard JSON Schema）；server 现用 zod 3.24
import type pg from 'pg'
import { afterBreaker, afterLlm, afterMerge, nodes, type AuditState, type HumanAction } from '../shared/audit'
import { crashPoint, now } from '../shared/crash'
import { makeFakes } from '../shared/fakes'

type S = AuditState
const opt = <K extends keyof S>() => z.custom<NonNullable<S[K]>>().optional()

export const AuditStateSchema = new StateSchema({
  runId: z.string(),
  postId: z.string(),
  versions: z.custom<S['versions']>(),
  snapshot: opt<'snapshot'>(), normalized: opt<'normalized'>(), ruleHits: opt<'ruleHits'>(), jev: opt<'jev'>(),
  route: opt<'route'>(), llm: opt<'llm'>(), breakerTripped: opt<'breakerTripped'>(), hidden: opt<'hidden'>(),
  proposal: opt<'proposal'>(), humanDecision: opt<'humanDecision'>(), executed: opt<'executed'>(),
  notified: opt<'notified'>(), feedback: opt<'feedback'>(),
})

export type Decision = { action: HumanAction; by: string }

export function makeCheckpointer(connString: string): PostgresSaver {
  return PostgresSaver.fromConnString(connString, { schema: 'lg' })
}

/** variant：v1 原图；v2 在 execute 后插入 notify_author；v3 把人工节点改名（模拟不兼容发布） */
export function buildAuditGraph(pool: pg.Pool, checkpointer: PostgresSaver, variant: 'v1' | 'v2' | 'v3' = 'v1') {
  const enter = (runId: string) => async (node: string) => {
    await pool.query('INSERT INTO spike.node_entries (impl, run_id, node) VALUES ($1, $2, $3)', ['B', runId, node])
  }
  // 审计双写：节点业务完成后，在 checkpoint 之前另写 agent_steps
  const audit = async (s: S, node: string, update: unknown, raw: unknown) => {
    await pool.query(
      // 用全局序列而不是 MAX(seq)+1：后者在并发恢复时会撞主键，恰好「意外」挡住第二个请求，掩盖框架本身的行为
      `INSERT INTO spike.agent_steps (run_id, seq, node, update_json, raw_json, worker)
       VALUES ($1, nextval('spike.b_step_seq'), $2, $3, $4, $5)`,
      [s.runId, node, JSON.stringify(update), raw === undefined ? null : JSON.stringify(raw), `pid:${process.pid}`],
    )
  }
  const wrap = (name: string) => async (s: S) => {
    const out = await nodes[name]!(s, { impl: 'B', fakes: makeFakes(pool, 'B', s.runId), q: pool, enter: enter(s.runId) })
    await audit(s, name, out.update, out.raw)
    crashPoint(`before-commit:${name}`)
    return out.update
  }
  const humanNode = variant === 'v3' ? 'await_review' : 'await_human'
  const awaitHuman = async (s: S) => {
    await enter(s.runId)(humanNode) // interrupt() 之前的代码：恢复时会再跑一次
    const d = interrupt({ kind: 'audit_review', runId: s.runId, proposal: s.proposal }) as Decision
    const update = { humanDecision: { action: d.action, by: d.by, at: now().toISOString() } }
    await audit(s, humanNode, update, { decision: d })
    return update
  }
  const retry = { retryPolicy: { maxAttempts: 2, initialInterval: 50 } }

  const g = new StateGraph(AuditStateSchema)
    .addNode('sanitize', wrap('sanitize'), retry)
    .addNode('normalize', wrap('normalize'), retry)
    .addNode('rules', wrap('rules'), retry)
    .addNode('jev_triage', wrap('jev_triage'), retry)
    .addNode('merge_route', wrap('merge_route'), retry)
    .addNode('llm_review', wrap('llm_review'), retry)
    .addNode('breaker', wrap('breaker'), retry)
    .addNode('hide', wrap('hide'), retry)
    // 节点名不能与 State 字段同名（proposal / feedback 已是字段），LangGraph 会在 addNode 时报错
    .addNode('make_proposal', wrap('proposal'), retry)
    .addNode(humanNode, awaitHuman)
    .addNode('execute', wrap('execute'), retry)
    .addNode('record_feedback', wrap('feedback'), retry)
    .addEdge(START, 'sanitize')
    .addEdge('sanitize', 'normalize')
    .addEdge('normalize', 'rules')
    .addEdge('rules', 'jev_triage')
    .addEdge('jev_triage', 'merge_route')
    .addConditionalEdges('merge_route', (s) => (afterMerge(s) === 'END' ? END : afterMerge(s)), ['llm_review', 'breaker', END])
    .addConditionalEdges('llm_review', (s) => (afterLlm(s) === 'END' ? END : 'make_proposal'), ['make_proposal', END])
    .addConditionalEdges('breaker', (s) => (afterBreaker(s) === 'hide' ? 'hide' : 'make_proposal'), ['make_proposal', 'hide'])
    .addEdge('hide', 'make_proposal')
    .addEdge('make_proposal', humanNode)
    .addEdge(humanNode, 'execute')
    .addEdge('record_feedback', END)
  // v1 不能带孤立的 notify_author（compile 会报 UnreachableNodeError），所以按版本分支组装
  if (variant === 'v1') return g.addEdge('execute', 'record_feedback').compile({ checkpointer })
  return g
    .addNode('notify_author', wrap('notify_author'), retry)
    .addEdge('execute', 'notify_author')
    .addEdge('notify_author', 'record_feedback')
    .compile({ checkpointer })
}

export type AuditGraphB = ReturnType<typeof buildAuditGraph>
export { Command }
