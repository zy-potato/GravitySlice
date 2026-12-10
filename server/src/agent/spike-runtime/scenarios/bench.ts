/**
 * 同进程顺序跑 N 次「p-contact 从启动到 waiting_human」，比较两套运行时的每次运行耗时与写库量。
 * 前提：先跑过 scenarios/run.ts（库与表已建好）。运行：tsx scenarios/bench.ts
 */
import { auditRunId, VERSIONS_V1 } from '../shared/audit'
import { makePool, SPIKE_URL } from '../shared/db'
import { GraphRuntime } from '../a-selfbuilt/runtime'
import { auditGraph } from '../a-selfbuilt/audit-graph'
import { buildAuditGraph, makeCheckpointer } from '../b-langgraph/audit-graph'
import { LangGraphRunner } from '../b-langgraph/runner'

const N = 30
const pool = makePool()
const rt = new GraphRuntime(pool, { impl: 'A', leaseMs: 5000 }).register(auditGraph(pool, 1))
const cp = makeCheckpointer(SPIKE_URL)
const lg = new LangGraphRunner(pool, buildAuditGraph(pool, cp, 'v1'), 1)

const pct = (xs: number[], p: number) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(xs.length * p))]!
async function bench(impl: 'A' | 'B') {
  const ts: number[] = []
  for (let i = 0; i < N + 3; i++) {
    const runId = `${impl}_bench_${auditRunId('p-contact', 1000 + i)}`
    const init = { runId, postId: 'p-contact', versions: VERSIONS_V1 }
    const t0 = performance.now()
    if (impl === 'A') {
      await rt.start(auditGraph(pool, 1), runId, init)
      await rt.drive(runId)
    } else {
      await lg.start(runId, init)
    }
    if (i >= 3) ts.push(performance.now() - t0) // 前 3 次预热
  }
  return { impl, n: N, p50: Math.round(pct(ts, 0.5)), p95: Math.round(pct(ts, 0.95)) }
}

const a = await bench('A')
const b = await bench('B')
console.log(JSON.stringify([a, b]))
await cp.end()
await pool.end()
