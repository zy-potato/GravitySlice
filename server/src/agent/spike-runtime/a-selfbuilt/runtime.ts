/**
 * 方案 A：自研持久化图运行时（复盘 §1.5 的 ①–④）。
 *
 * 核心取舍：执行状态 = 审计记录，只有一份。
 *  - 每走完一个节点，在【同一个 PG 事务】里：追加 agent_steps 一行 + 更新 agent_runs.state_json/current_node。
 *    崩溃时要么两者都在，要么都不在 → 审计表与执行状态不可能对不上。
 *  - 标了 effect:'tx' 的节点（只写本库的副作用，如 hide / execute），副作用语句也进这个事务：
 *    「副作用生效」与「checkpoint 前进」原子绑定，崩溃重跑也最多生效一次（不靠幂等键兜底，幂等键作第二道防线）。
 *  - 外部调用（Jev / Xing）不能进事务：在事务外执行，返回后再提交。崩溃在调用中途 → 该节点重跑一次（至少一次语义），
 *    已提交节点（例如已经付过费的 Jev）不会重跑。
 *  - 多 worker：租约（lease_owner + lease_until）+ fencing（UPDATE ... WHERE lease_owner=我 AND step_count=期望值），
 *    租约过期被别人接管后，旧 worker 的迟到提交会被拒绝（rowCount=0 → ROLLBACK）。
 *  - 人工节点不执行代码：进入即置 waiting_human 并释放租约；resume 用 CAS（status='waiting_human' → 'queued'）
 *    把决定作为一条审计步骤写入，重复点击/并发审批只有一个成功。不会像 LangGraph 那样「恢复时从节点开头重跑」。
 *  - 每次运行固定 graph_version，从注册表取对应版本的图：等人工期间发新版，老运行仍按老图跑完（版本迁移由我们显式决定）。
 */
import { hostname } from 'node:os'
import type pg from 'pg'

export interface NodeCtx { q: Pick<pg.PoolClient, 'query'> }
export interface NodeResult<S> { update: Partial<S>; raw?: unknown }
export interface NodeSpec<S> {
  run(state: S, ctx: NodeCtx): Promise<NodeResult<S>>
  /** 'tx'：副作用与本步 checkpoint 同事务提交（只能写本库） */
  effect?: 'tx'
  retry?: { maxAttempts: number; backoffMs?: number }
  timeoutMs?: number
}
export type Edge<S> = string | ((s: S) => string)
export interface HumanSpec<S, D> {
  payload(s: S): unknown
  apply(s: S, decision: D): Partial<S>
  next: Edge<S>
}
export interface GraphDef<S> {
  name: string
  version: number
  start: string
  nodes: Record<string, NodeSpec<S>>
  human: Record<string, HumanSpec<S, never>>
  edges: Record<string, Edge<S>>
  maxSteps?: number
  validate?(s: unknown): S
}

export type RunEvent = { runId: string; seq: number; node: string; status: string }
export type DriveResult = 'done' | 'waiting_human' | 'not_runnable' | 'lease_lost' | 'failed'
export const END = 'END'

interface RunRow<S> {
  id: string; graph: string; graph_version: number; status: string; current_node: string
  state_json: S; step_count: number
}

export class GraphRuntime {
  private readonly defs = new Map<string, GraphDef<unknown>>()
  readonly worker = `${hostname()}:${process.pid}`

  constructor(
    private readonly pool: pg.Pool,
    private readonly opts: { impl: string; leaseMs?: number; onEvent?: (e: RunEvent) => void; beforeCommit?: (node: string) => void } = { impl: 'A' },
  ) {}

  register<S>(def: GraphDef<S>): this {
    this.defs.set(`${def.name}@${def.version}`, def as GraphDef<unknown>)
    return this
  }

  private def<S>(name: string, version: number): GraphDef<S> {
    const d = this.defs.get(`${name}@${version}`)
    if (!d) throw new Error(`graph ${name}@${version} not registered`)
    return d as GraphDef<S>
  }

  /** 幂等启动：同一 runId 只会建一次 */
  async start<S>(def: GraphDef<S>, runId: string, initial: S): Promise<'created' | 'duplicate'> {
    const r = await this.pool.query(
      `INSERT INTO spike.agent_runs (id, impl, graph, graph_version, status, current_node, state_json)
       VALUES ($1, $2, $3, $4, 'queued', $5, $6) ON CONFLICT (id) DO NOTHING`,
      [runId, this.opts.impl, def.name, def.version, def.start, JSON.stringify(initial)],
    )
    return r.rowCount === 1 ? 'created' : 'duplicate'
  }

  /** 认领并推进一次运行，直到结束 / 等人工 / 丢租约 */
  async drive<S>(runId: string): Promise<DriveResult> {
    const leaseMs = this.opts.leaseMs ?? 30_000
    const got = await this.pool.query<RunRow<S>>(
      `UPDATE spike.agent_runs SET status = 'running', lease_owner = $2, lease_until = now() + ($3 || ' milliseconds')::interval
       WHERE id = $1 AND status IN ('queued', 'running')
         AND (lease_owner IS NULL OR lease_until < now() OR lease_owner = $2)
       RETURNING id, graph, graph_version, status, current_node, state_json, step_count`,
      [runId, this.worker, String(leaseMs)],
    )
    const run = got.rows[0]
    if (!run) return 'not_runnable'
    const def = this.def<S>(run.graph, run.graph_version)
    let state = def.validate ? def.validate(run.state_json) : run.state_json
    let node = run.current_node
    let seq = run.step_count

    for (;;) {
      if (seq >= (def.maxSteps ?? 50)) return this.fail(runId, seq, 'max_steps')
      const human = def.human[node]
      if (human) {
        // 中断：不执行任何节点代码，只登记审批卡并释放租约
        const r = await this.pool.query(
          `UPDATE spike.agent_runs SET status = 'waiting_human', interrupt_json = $3, lease_owner = NULL, lease_until = NULL, updated_at = now()
           WHERE id = $1 AND lease_owner = $2 AND step_count = $4`,
          [runId, this.worker, JSON.stringify(human.payload(state)), seq],
        )
        if (r.rowCount !== 1) return 'lease_lost'
        this.opts.onEvent?.({ runId, seq, node, status: 'waiting_human' })
        return 'waiting_human'
      }
      const spec = def.nodes[node]
      if (!spec) return this.fail(runId, seq, `unknown node ${node}`)

      const out = await this.runNode(runId, state, node, seq, spec, def, leaseMs)
      if (out === 'lease_lost' || out === 'failed') return out
      state = out.state
      node = out.next
      seq += 1
      this.opts.onEvent?.({ runId, seq, node, status: node === END ? 'done' : 'running' })
      if (node === END) return 'done'
    }
  }

  private async runNode<S>(
    runId: string, state: S, node: string, seq: number, spec: NodeSpec<S>, def: GraphDef<S>, leaseMs: number,
  ): Promise<{ state: S; next: string } | 'lease_lost' | 'failed'> {
    const max = spec.retry?.maxAttempts ?? 1
    for (let attempt = 1; ; attempt++) {
      const client = await this.pool.connect()
      try {
        let res: NodeResult<S>
        if (spec.effect === 'tx') {
          await client.query('BEGIN')
          res = await withTimeout(spec.run(state, { q: client }), spec.timeoutMs)
        } else {
          res = await withTimeout(spec.run(state, { q: this.pool }), spec.timeoutMs)
          await client.query('BEGIN')
        }
        const next = { ...state, ...res.update } as S
        const edge = def.edges[node]
        const target = typeof edge === 'function' ? edge(next) : (edge ?? END)
        this.opts.beforeCommit?.(node)
        // fencing 必须先于写审计步骤：只有仍持有租约、且 step_count 未被别人推进时才能提交。
        // （spike 第一版先 INSERT 后 UPDATE：被接管的慢 worker 迟到提交时撞 agent_steps 主键，被当普通错误重试，
        //   又多付费调了一次 Xing——S8 场景抓到的真 bug。）
        const u = await client.query(
          `UPDATE spike.agent_runs SET state_json = $3, current_node = $4, step_count = step_count + 1,
             status = CASE WHEN $4 = 'END' THEN 'done' ELSE 'running' END,
             lease_until = CASE WHEN $4 = 'END' THEN NULL ELSE now() + ($6 || ' milliseconds')::interval END,
             lease_owner = CASE WHEN $4 = 'END' THEN NULL ELSE lease_owner END, updated_at = now()
           WHERE id = $1 AND lease_owner = $2 AND step_count = $5`,
          [runId, this.worker, JSON.stringify(next), target, seq, String(leaseMs)],
        )
        if (u.rowCount !== 1) {
          await client.query('ROLLBACK')
          return 'lease_lost'
        }
        await client.query(
          `INSERT INTO spike.agent_steps (run_id, seq, node, update_json, raw_json, worker) VALUES ($1, $2, $3, $4, $5, $6)`,
          [runId, seq + 1, node, JSON.stringify(res.update), res.raw === undefined ? null : JSON.stringify(res.raw), this.worker],
        )
        await client.query('COMMIT')
        return { state: next, next: target }
      } catch (e) {
        await client.query('ROLLBACK').catch(() => undefined)
        // 重试前确认租约仍在，否则别人已接管：直接退出，不再花钱重跑
        if (!(await this.holdsLease(runId, seq))) return 'lease_lost'
        if (attempt >= max) {
          await this.fail(runId, seq, `${node}: ${(e as Error).message}`)
          return 'failed'
        }
        await new Promise((r) => setTimeout(r, (spec.retry?.backoffMs ?? 200) * 2 ** (attempt - 1)))
      } finally {
        client.release()
      }
    }
  }

  /**
   * 人工决定：CAS waiting_human → queued，决定本身作为一条审计步骤写入（worker = human:<by>）。
   * 并发两次审批只有一个返回 accepted；之后由调用方投递 drive（生产里是 XADD runId）。
   */
  async resume<S, D>(runId: string, decision: D, by: string): Promise<'accepted' | 'conflict'> {
    const client = await this.pool.connect()
    try {
      await client.query('BEGIN')
      const r = await client.query<RunRow<S>>(
        `SELECT id, graph, graph_version, status, current_node, state_json, step_count FROM spike.agent_runs
         WHERE id = $1 AND status = 'waiting_human' FOR UPDATE`,
        [runId],
      )
      const run = r.rows[0]
      if (!run) {
        await client.query('ROLLBACK')
        return 'conflict'
      }
      const def = this.def<S>(run.graph, run.graph_version)
      const human = def.human[run.current_node] as HumanSpec<S, D> | undefined
      if (!human) throw new Error(`node ${run.current_node} is not a human node`)
      const update = human.apply(run.state_json, decision)
      const next = { ...run.state_json, ...update } as S
      const target = typeof human.next === 'function' ? human.next(next) : human.next
      await client.query(
        `INSERT INTO spike.agent_steps (run_id, seq, node, update_json, raw_json, worker) VALUES ($1, $2, $3, $4, $5, $6)`,
        [runId, run.step_count + 1, run.current_node, JSON.stringify(update), JSON.stringify({ decision }), `human:${by}`],
      )
      await client.query(
        `UPDATE spike.agent_runs SET state_json = $2, current_node = $3, step_count = step_count + 1, status = 'queued',
           interrupt_json = NULL, updated_at = now() WHERE id = $1`,
        [runId, JSON.stringify(next), target],
      )
      await client.query('COMMIT')
      return 'accepted'
    } catch (e) {
      await client.query('ROLLBACK').catch(() => undefined)
      throw e
    } finally {
      client.release()
    }
  }

  /** 回收器：租约过期的 running / 无人认领的 queued（生产里配合 Redis Stream XAUTOCLAIM） */
  async listReclaimable(): Promise<string[]> {
    const r = await this.pool.query<{ id: string }>(
      `SELECT id FROM spike.agent_runs WHERE impl = $1 AND status IN ('queued', 'running') AND (lease_until IS NULL OR lease_until < now())`,
      [this.opts.impl],
    )
    return r.rows.map((x) => x.id)
  }

  private async holdsLease(runId: string, seq: number): Promise<boolean> {
    const r = await this.pool.query('SELECT 1 FROM spike.agent_runs WHERE id = $1 AND lease_owner = $2 AND step_count = $3', [runId, this.worker, seq])
    return r.rowCount === 1
  }

  private async fail(runId: string, seq: number, reason: string): Promise<'failed'> {
    await this.pool.query(
      `UPDATE spike.agent_runs SET status = 'failed', interrupt_json = $3, lease_owner = NULL, lease_until = NULL, updated_at = now()
       WHERE id = $1 AND step_count = $2`,
      [runId, seq, JSON.stringify({ error: reason })],
    )
    return 'failed'
  }
}

function withTimeout<T>(p: Promise<T>, ms?: number): Promise<T> {
  if (!ms) return p
  return Promise.race([p, new Promise<never>((_, rej) => setTimeout(() => rej(new Error(`timeout ${ms}ms`)), ms))])
}
