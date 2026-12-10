/**
 * 子进程入口：每个「worker 生命周期」都是一个独立进程，崩溃用 SIGKILL 真杀，恢复在新进程里做。
 * 用法：tsx scenarios/worker.ts <A|B> <start|recover|resume> <postId> <contentVersion> [action by] [graphVersion|variant]
 * 输出：最后一行 JSON 结果。
 */
import { auditRunId, VERSIONS_V1, type AuditState, type HumanAction } from '../shared/audit'
import { crashPoint } from '../shared/crash'
import { makePool, SPIKE_URL } from '../shared/db'
import { GraphRuntime } from '../a-selfbuilt/runtime'
import { auditGraph } from '../a-selfbuilt/audit-graph'
import { buildAuditGraph, makeCheckpointer } from '../b-langgraph/audit-graph'
import { LangGraphRunner } from '../b-langgraph/runner'

const [impl, cmd, postId, cv, a4, a5, a6] = process.argv.slice(2) as string[]
// A / B 共用同一张 agent_runs，用前缀区分（生产里只会有一套）
const runId = `${impl}_${auditRunId(postId!, Number(cv))}`
const initial: AuditState = { runId, postId: postId!, versions: VERSIONS_V1 }
const pool = makePool()

async function mainA(): Promise<unknown> {
  const codeVersion = Number(process.env.SPIKE_CODE_VERSION ?? 1) as 1 | 2
  const rt = new GraphRuntime(pool, { impl: 'A', leaseMs: 1500, beforeCommit: (n) => crashPoint(`before-commit:${n}`) })
  // 部署了 v2 的进程仍然注册 v1：老运行按自己的 graph_version 跑完
  rt.register(auditGraph(pool, 1))
  if (codeVersion === 2) rt.register(auditGraph(pool, 2))
  const def = auditGraph(pool, codeVersion)
  if (cmd === 'start') {
    const s = await rt.start(def, runId, { ...initial, versions: { ...VERSIONS_V1, graphVersion: codeVersion } })
    if (s === 'duplicate') return { runId, result: 'duplicate' }
    return { runId, result: await rt.drive(runId) }
  }
  if (cmd === 'recover') {
    for (let i = 0; i < 20; i++) {
      const r = await rt.drive(runId)
      if (r !== 'not_runnable') return { runId, result: r }
      await new Promise((res) => setTimeout(res, 200)) // 等前一个 worker 的租约过期
    }
    return { runId, result: 'not_runnable' }
  }
  if (cmd === 'resume') {
    const acc = await rt.resume(runId, { action: a4 as HumanAction, by: a5! }, a5!)
    if (acc === 'conflict') return { runId, result: 'conflict' }
    return { runId, result: await rt.drive(runId) }
  }
  throw new Error(`unknown cmd ${cmd}`)
}

async function mainB(): Promise<unknown> {
  const variant = (a6 ?? process.env.SPIKE_B_VARIANT ?? 'v1') as 'v1' | 'v2' | 'v3'
  const cp = makeCheckpointer(SPIKE_URL)
  const runner = new LangGraphRunner(pool, buildAuditGraph(pool, cp, variant), variant === 'v1' ? 1 : 2)
  try {
    if (cmd === 'start') return { runId, result: await runner.start(runId, initial) }
    if (cmd === 'recover') return { runId, result: await runner.recover(runId) }
    if (cmd === 'resume') {
      const naive = process.env.SPIKE_B_GUARD !== '1'
      return { runId, result: await runner.resume(runId, { action: a4 as HumanAction, by: a5! }, naive) }
    }
    throw new Error(`unknown cmd ${cmd}`)
  } finally {
    await cp.end()
  }
}

const t0 = performance.now()
;(impl === 'A' ? mainA() : mainB())
  .then((r) => process.stdout.write(JSON.stringify({ ...(r as object), ms: Math.round(performance.now() - t0) }) + '\n'))
  .catch((e: Error) => process.stdout.write(JSON.stringify({ runId, error: e.message.slice(0, 300) }) + '\n'))
  .finally(() => pool.end())
