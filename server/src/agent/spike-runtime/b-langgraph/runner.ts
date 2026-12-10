/**
 * 方案 B 的外壳：LangGraph 开源版不管「哪些运行在等人 / 哪些卡住了要回收 / 同一内容别重复审」，
 * 这些只能在它外面再维护一份 spike.agent_runs（复盘 §1.5 表格第 ⑤ 项）。
 * 注意：这份状态镜像与 lg.* checkpoint 分属不同事务，只能「尽量同步」——这正是本 spike 要量的不一致窗口。
 */
import type pg from 'pg'
import { Command, type AuditGraphB, type Decision } from './audit-graph'
import type { AuditState } from '../shared/audit'

export class LangGraphRunner {
  constructor(private readonly pool: pg.Pool, private readonly graph: AuditGraphB, private readonly version: number) {}

  private cfg(runId: string) {
    return { configurable: { thread_id: runId }, durability: 'sync' as const }
  }

  private async mirror(runId: string): Promise<'done' | 'waiting_human' | 'running'> {
    const snap = await this.graph.getState(this.cfg(runId))
    const waiting = snap.tasks.some((t) => (t.interrupts?.length ?? 0) > 0)
    const status = waiting ? 'waiting_human' : snap.next.length === 0 ? 'done' : 'running'
    await this.pool.query(
      `UPDATE spike.agent_runs SET status = $2, current_node = $3, state_json = $4, lease_owner = NULL, lease_until = NULL, updated_at = now()
       WHERE id = $1`,
      [runId, status, snap.next[0] ?? 'END', JSON.stringify(snap.values)],
    )
    return status
  }

  /** 启动：thread 已存在时再 invoke(input) 会在同一 thread 上重新跑一轮，所以幂等要自己挡 */
  async start(runId: string, initial: AuditState): Promise<'created' | 'duplicate' | 'done' | 'waiting_human' | 'running'> {
    const ins = await this.pool.query(
      `INSERT INTO spike.agent_runs (id, impl, graph, graph_version, status, current_node, state_json, lease_owner, lease_until)
       VALUES ($1, 'B', 'audit', $2, 'running', 'sanitize', $3, $4, now() + interval '30 seconds') ON CONFLICT (id) DO NOTHING`,
      [runId, this.version, JSON.stringify(initial), `pid:${process.pid}`],
    )
    if (ins.rowCount !== 1) return 'duplicate'
    await this.graph.invoke(initial, this.cfg(runId))
    return this.mirror(runId)
  }

  /** 崩溃后继续：从最后一个 checkpoint 接着跑（未完成的节点从头重跑） */
  async recover(runId: string): Promise<'done' | 'waiting_human' | 'running'> {
    await this.graph.invoke(null, this.cfg(runId))
    return this.mirror(runId)
  }

  /** 人工恢复。naive=true 时完全按框架默认行为（不加我们自己的 CAS），用于观察并发审批 */
  async resume(runId: string, decision: Decision, naive = true): Promise<'accepted' | 'conflict' | 'done' | 'waiting_human' | 'running'> {
    if (!naive) {
      const r = await this.pool.query(
        `UPDATE spike.agent_runs SET status = 'running' WHERE id = $1 AND status = 'waiting_human'`,
        [runId],
      )
      if (r.rowCount !== 1) return 'conflict'
    }
    await this.graph.invoke(new Command({ resume: decision }), this.cfg(runId))
    return this.mirror(runId)
  }

  async checkpointCount(runId: string): Promise<{ checkpoints: number; writes: number; blobs: number }> {
    const q = async (t: string) =>
      Number((await this.pool.query<{ n: string }>(`SELECT count(*) AS n FROM lg.${t} WHERE thread_id = $1`, [runId])).rows[0]?.n ?? 0)
    return { checkpoints: await q('checkpoints'), writes: await q('checkpoint_writes'), blobs: await q('checkpoint_blobs') }
  }

  /** 从 checkpoint 历史里取「真正生效的节点序列」，与 agent_steps 对账 */
  async effectiveNodes(runId: string): Promise<string[]> {
    // 1.x 的 CheckpointMetadata 不再带 writes：用「较早快照的 next」推出下一快照是哪个节点写的
    const hist: string[][] = []
    for await (const snap of this.graph.getStateHistory({ configurable: { thread_id: runId } })) hist.push(snap.next as string[])
    hist.reverse() // 旧 → 新
    const out: string[] = []
    for (let i = 0; i < hist.length - 1; i++) for (const n of hist[i]!) if (n !== '__start__') out.push(n)
    return out
  }
}
