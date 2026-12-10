/** 方案 A：用自研运行时声明 audit 图（v1 + 等人工期间发布的 v2）。 */
import type pg from 'pg'
import { afterBreaker, afterLlm, afterMerge, nodes, type AuditNode, type AuditState, type HumanAction } from '../shared/audit'
import { makeFakes } from '../shared/fakes'
import { now } from '../shared/crash'
import { END, type GraphDef, type HumanSpec, type NodeSpec } from './runtime'

type Decision = { action: HumanAction; by: string }

function bind(pool: pg.Pool, fn: AuditNode, effect?: 'tx'): NodeSpec<AuditState> {
  return {
    effect,
    retry: { maxAttempts: 2, backoffMs: 50 },
    run: (s, ctx) =>
      fn(s, {
        impl: 'A',
        fakes: makeFakes(pool, 'A', s.runId),
        q: ctx.q,
        enter: async (node) => {
          await pool.query('INSERT INTO spike.node_entries (impl, run_id, node) VALUES ($1, $2, $3)', ['A', s.runId, node])
        },
      }),
  }
}

export function auditGraph(pool: pg.Pool, version: 1 | 2): GraphDef<AuditState> {
  const n = (name: string, effect?: 'tx') => bind(pool, nodes[name]!, effect)
  const awaitHuman: HumanSpec<AuditState, Decision> = {
    payload: (s) => ({ kind: 'audit_review', runId: s.runId, proposal: s.proposal }),
    apply: (_s, d) => ({ humanDecision: { action: d.action, by: d.by, at: now().toISOString() } }),
    next: 'execute',
  }
  return {
    name: 'audit',
    version,
    start: 'sanitize',
    maxSteps: 30,
    nodes: {
      sanitize: n('sanitize'), normalize: n('normalize'), rules: n('rules'), jev_triage: n('jev_triage'),
      merge_route: n('merge_route'), llm_review: n('llm_review'), breaker: n('breaker'),
      hide: n('hide', 'tx'), proposal: n('proposal'), execute: n('execute', 'tx'), feedback: n('feedback'),
      ...(version === 2 ? { notify_author: n('notify_author') } : {}),
    },
    human: { await_human: awaitHuman as HumanSpec<AuditState, never> },
    edges: {
      sanitize: 'normalize', normalize: 'rules', rules: 'jev_triage', jev_triage: 'merge_route',
      merge_route: (s) => (afterMerge(s) === 'END' ? END : afterMerge(s)),
      llm_review: (s) => (afterLlm(s) === 'END' ? END : 'proposal'),
      breaker: afterBreaker,
      hide: 'proposal', proposal: 'await_human',
      execute: version === 2 ? 'notify_author' : 'feedback',
      ...(version === 2 ? { notify_author: 'feedback' } : {}),
      feedback: END,
    },
  }
}
