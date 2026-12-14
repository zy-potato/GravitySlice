/**
 * V-AgentReviewer PostgreSQL 16.10 版 `RunStore` 实现（Stage 2 Step 3）。
 *
 * 真相源：
 *  - `/Users/zy/Personal/aegis-reviewer/docs/HOST-INTEGRATION.md` §2.1–§2.4
 *  - `/Users/zy/Personal/aegis-reviewer/src/runtime/graph.ts`（`RunStore` 端口与语义注释）
 *  - `server/migrations/0014_agent.sql`（`agent_runs` / `agent_steps` 表与索引）
 *
 * 核心设计取舍（docs/LEARNING.md §2）：
 * 1. 原子租约认领（claim）与无重入令牌：
 *    - 绝不先 SELECT 再无条件 UPDATE；直接用单条条件 `UPDATE ... WHERE status IN ('queued','running')
 *      AND (lease_owner IS NULL OR lease_until < clock_timestamp()) RETURNING *`，借 PG 行级锁与 Read Committed
 *      的 EvalPlanQual（EPQ）重检确保并发认领恰好只有一个胜者；
 *    - 接管过期 running 租约时利用 UPDATE 右值引用旧行语义原子 `attempts + 1`，从 queued 认领不计 attempts；
 *    - `lease_owner` 为每次 drive 生成的随机令牌（`<worker>#<uuid>`），不设「自己持有」重入分支。
 * 2. Fencing 提交（commit）与不阻塞续约（renew）的锁选型：
 *    - `GraphRuntime.step()` 在执行副作用节点（`effect: 'tx'`）期间仍按 `leaseMs / 3` 周期性调用 `renew()`；
 *      若 `commit` 在事务开头就对 `agent_runs` 加 `FOR UPDATE` 行锁，长副作用期间 `renew()` 会被行锁阻塞并触发
 *      `lock_timeout`，进而误判丢租约中止节点；
 *    - 因此采用「开头轻量无锁预检（阻断已过期 fence 无效执行副作用）→ 执行 `work(tx)` → 末尾原子 fencing
 *      `UPDATE agent_runs ... WHERE id = $1 AND lease_owner = $2 AND step_count = $3`（0 行即整体 ROLLBACK 并返回
 *      `ok: false`）→ 同事务 `INSERT agent_steps` → `COMMIT`」：既与并发 `renew()` 零锁冲突，又能原子阻断提交中途
 *      被接管后的双副作用落库；
 *    - PG 事务内 `now()` 取的是事务开始时间（早于 `work(tx)`），running 提交延长租约必须用 `clock_timestamp()`，
 *      防止耗时接近 `leaseMs` 的事务提交完租约即过期。
 * 3. PG 16.10 五层超时护栏（PG 16 无 PG 17 的 `transaction_timeout`）：
 *    - 其余非 commit 方法统一在短事务内通过 `set_config(..., true)`（等价 `SET LOCAL`）施加 `statement_timeout <= 10s`
 *      与 `lock_timeout`，事务结束自动还原，绝不污染连接池中后续业务会话；
 *    - `commit` 事务预算严格 `<= fence.leaseMs`：
 *      ① `lock_timeout` 限制单次等锁时长；
 *      ② 每次 `tx.query()` 与内部 fencing/step 写入前按剩余墙钟预算动态下发 `SET LOCAL statement_timeout`
 *         与收紧后的 `lock_timeout`，防止多条短语句累计突破 `leaseMs`；
 *      ③ `SET LOCAL idle_in_transaction_session_timeout <= min(idleInTxTimeoutMs, commitBudgetMs)` 兜住事务中间的
 *         JS 空闲挂起，并临时挂载 `client.on('error')` 捕获异步 FATAL `25P03` 防止未监听 error 击垮进程；
 *      ④ 独立墙钟定时器在 `commitBudgetMs` 到点时按 `(pid, xact_start::text)`（保留 PG 微秒精度防 PID 复用误杀）
 *         调用 `pg_cancel_backend(pid)` 强制取消失控后端；
 *      ⑤ 配套 `server/src/db/pool.ts` 默认开启 TCP `keepAlive`，防止半开连接无限挂起。
 * 4. 事务句柄失效守卫：
 *    - `PgTx` 仅在 `work(tx)` 期间有效；`work(tx)` 结束、超时取消或连接致命报错后立即置 `txActive = false`，
 *      后续任何 `tx.query()` 直接抛错且串行化单连接查询链，绝不会穿透到已归还连接池的会话或触发自动提交。
 * 5. 隐私与录制回放边界：
 *    - `initial_state_json` 只在 `create` 写一次，不删改用户 State 任何字段；
 *    - `agent_steps.raw_json` / `start_seq` 原样落库，读回时 NULL 省略对应键；
 *    - 摘要列提取仅对 `audit` 图透传 `target_type` 让数据库公域白名单 CHECK 物理兜底，绝不向日志或错误拼接正文。
 */
import type { Pool, PoolClient, QueryConfig, QueryResult, QueryResultRow } from 'pg'
import type { Checkpoint, Fence, RunRecord, RunStatus, RunStore, StepRecord } from 'aegis-reviewer'

import { createAbortError } from './pgAbort'

/** `commit(fence, work)` 交给宿主副作用代码的受控事务句柄 */
export interface PgTx {
  /**
   * 在当前 `commit` 事务内执行 SQL。
   * 事务结束（提交、回滚或超时取消）后再调用立即抛错；每次执行前自动按剩余事务预算收紧 `statement_timeout` / `lock_timeout`。
   * 传入可选 `signal` 时，信号中止将立刻触发 `pg_cancel_backend` 打断当前阻塞语句并抛出中止错误（HOST-INTEGRATION §3.1）。
   */
  query<R extends QueryResultRow = QueryResultRow>(
    queryTextOrConfig: string | QueryConfig<unknown[]>,
    values?: unknown[],
    signal?: AbortSignal,
  ): Promise<QueryResult<R>>
  /** 距离本次 `commit` 事务截止时间的剩余预算（ms，最小为 0） */
  remainingMs(): number
  /** 事务句柄当前是否有效 */
  readonly active: boolean
}

export interface PgRunStoreOptions {
  /**
   * 可选参考租约时长（ms，仅做正数校验与文档构造兼容；实际租约始终以调用方传入的
   * `claim(..., leaseMs)` / `fence.leaseMs` 为准，绝不静默覆盖）。
   */
  leaseMs?: number
  /** 非 `commit` 方法的语句超时上限（ms，默认 10_000，符合 HOST-INTEGRATION §2.3 建议 ≤ 10s） */
  queryTimeoutMs?: number
  /** `commit` 与其余写操作单次等锁上限（ms，默认 5_000；`commit` 内同时不超过剩余事务预算） */
  lockTimeoutMs?: number
  /** `commit` 事务内空闲超时上限（ms，默认 30_000；实际生效取 `min(idleInTxTimeoutMs, commitBudgetMs)`） */
  idleInTxTimeoutMs?: number
  /** 可选 `commit` 事务硬封顶（ms）；设置后单次 `commit` 预算取 `min(fence.leaseMs, maxCommitTimeoutMs)` */
  maxCommitTimeoutMs?: number
  /** 可选独立取消连接池：供 `pg_cancel_backend` 看门狗使用，避免主连接池打满时取消请求排队（默认回落主 pool） */
  cancelPool?: Pool
  /** 可选观测回调：仅在 `commit` 触发墙钟预算超时或 `pg_cancel_backend` 取消时通知（严禁含正文/SQL；抛错自动吞掉） */
  onCommitTimeout?: (info: {
    runId: string
    pid: number
    budgetMs: number
    kind: 'cancel_timer' | 'budget_exhausted'
  }) => void
}

export interface DebugRunRecord<S> extends RunRecord<S> {
  leaseOwner: string | null
  leaseUntil: number | null
  lastError?: string
}

const PG_MAX_TIMEOUT_MS = 2_147_483_647
const DEFAULT_QUERY_TIMEOUT_MS = 10_000
const DEFAULT_LOCK_TIMEOUT_MS = 5_000
const DEFAULT_IDLE_IN_TX_TIMEOUT_MS = 30_000
const MAX_LAST_ERROR_LENGTH = 500
const CANCEL_WAIT_CAP_MS = 500

const FIRST_ROUTES = new Set(['allow', 'escalate', 'high_risk'])
const FINAL_ROUTES = new Set(['allow', 'escalate', 'high_risk', 'skipped'])

interface RunRow {
  id: string
  graph: string
  graph_version: string
  status: RunStatus
  current_node: string
  state_json: unknown
  step_count: number
  attempts: number
  interrupt_json: unknown | null
}

interface DebugRunRow extends RunRow {
  lease_owner: string | null
  lease_until_ms: number | string | null
  last_error: string | null
}

interface StepRow {
  run_id: string
  seq: number
  node: string
  worker: string
  ms: number
  update_json: unknown
  raw_json: unknown | null
  start_seq: number | null
}

interface RunSummaryColumns {
  targetType: string | null
  targetId: string | null
  contentVersion: number | null
  policyVersion: string | null
  thresholdsVersion: string | null
  lexiconVersion: string | null
  modelsJson: string | null
  tokensJson: string | null
  firstRoute: string | null
  finalRoute: string | null
  failed: boolean
  sampled: boolean
}

function assertPositiveFiniteMs(value: number, name: string): void {
  if (!(Number.isFinite(value) && value > 0)) {
    throw new RangeError(`${name} 必须是正的有限毫秒数`)
  }
}

/** 将毫秒预算收敛为 PostgreSQL `*_timeout` 合法正整数范围 [1, 2^31 - 1] */
function clampPgTimeoutMs(ms: number): number {
  return Math.max(1, Math.min(PG_MAX_TIMEOUT_MS, Math.floor(ms)))
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function toJsonbParam(value: unknown, fallback: string): string {
  return value === undefined ? fallback : JSON.stringify(value)
}

/** 构造与 PG `query_canceled` 一致的预算耗尽错误（保留 5 位 SQLSTATE `57014` 供 `GraphRuntime` 归因） */
function createCommitBudgetError(budgetMs: number): Error & { code: string } {
  const err = new Error(`PgRunStore commit exceeded transaction budget (${budgetMs}ms)`) as Error & {
    code: string
  }
  err.name = 'TimeoutError'
  err.code = '57014'
  return err
}

function createTxClosedError(): Error {
  return new Error('事务已结束，事务句柄不能再用')
}

function toRunRecord<S>(row: RunRow): RunRecord<S> {
  return {
    id: row.id,
    graph: row.graph,
    graphVersion: row.graph_version,
    status: row.status,
    currentNode: row.current_node,
    state: row.state_json as S,
    stepCount: Number(row.step_count),
    attempts: Number(row.attempts),
    ...(row.interrupt_json !== null ? { interrupt: row.interrupt_json } : {}),
  }
}

/**
 * 纯只读提取 `agent_runs` 的索引摘要列，绝不修改传入的 `state` 对象：
 *  - `audit` 图透传 `target.type`（由数据库 CHECK 物理拦截私域类型），非 `audit` 图保持 NULL 兼容一致性测试随机图；
 *  - 版本组、模型、token、首/终路由、failed/sampled 均按白名单校验后写入，任意自定义测试 State 零副作用通过。
 */
function extractRunSummary(graph: string, state: unknown): RunSummaryColumns {
  const empty: RunSummaryColumns = {
    targetType: null,
    targetId: null,
    contentVersion: null,
    policyVersion: null,
    thresholdsVersion: null,
    lexiconVersion: null,
    modelsJson: null,
    tokensJson: null,
    firstRoute: null,
    finalRoute: null,
    failed: false,
    sampled: false,
  }
  if (!isPlainRecord(state)) return empty

  if (graph === 'audit' && isPlainRecord(state.target)) {
    empty.targetType = typeof state.target.type === 'string' ? state.target.type : null
    empty.targetId = typeof state.target.id === 'string' ? state.target.id : null
    empty.contentVersion =
      typeof state.target.contentVersion === 'number' &&
      Number.isInteger(state.target.contentVersion) &&
      state.target.contentVersion >= 0
        ? state.target.contentVersion
        : null
  }

  if (isPlainRecord(state.versions)) {
    const v = state.versions
    empty.policyVersion = typeof v.policy === 'string' ? v.policy : null
    empty.thresholdsVersion = typeof v.thresholds === 'string' ? v.thresholds : null
    empty.lexiconVersion = typeof v.lexicon === 'string' ? v.lexicon : null
    if (isPlainRecord(v.models)) {
      empty.modelsJson = JSON.stringify(v.models)
    } else if (typeof v.model === 'string') {
      empty.modelsJson = JSON.stringify({ llm: v.model })
    }
  }

  if (isPlainRecord(state.usage)) {
    empty.tokensJson = JSON.stringify(state.usage)
  }

  if (isPlainRecord(state.firstRoute) && typeof state.firstRoute.route === 'string' && FIRST_ROUTES.has(state.firstRoute.route)) {
    empty.firstRoute = state.firstRoute.route
  }
  if (typeof state.finalRoute === 'string' && FINAL_ROUTES.has(state.finalRoute)) {
    empty.finalRoute = state.finalRoute
  }

  empty.failed = state.failed === true
  empty.sampled = state.sampled === true
  return empty
}

function executeClientQuery<R extends QueryResultRow>(
  client: PoolClient,
  queryTextOrConfig: string | QueryConfig<unknown[]>,
  values?: unknown[],
): Promise<QueryResult<R>> {
  if (typeof queryTextOrConfig === 'string') {
    return values === undefined
      ? client.query<R>(queryTextOrConfig)
      : client.query<R>(queryTextOrConfig, values)
  }
  return client.query<R>(queryTextOrConfig)
}

async function raceBounded(promise: Promise<unknown>, capMs: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      promise.catch(() => undefined),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, capMs)
      }),
    ])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

export class PgRunStore implements RunStore<PgTx> {
  private readonly queryTimeoutMs: number
  private readonly lockTimeoutMs: number
  private readonly idleInTxTimeoutMs: number
  private readonly maxCommitTimeoutMs: number | undefined
  private readonly cancelPool: Pool
  private readonly onCommitTimeout: PgRunStoreOptions['onCommitTimeout']

  constructor(
    private readonly pool: Pool,
    options: PgRunStoreOptions = {},
  ) {
    if (options.leaseMs !== undefined) assertPositiveFiniteMs(options.leaseMs, 'leaseMs')
    const queryTimeoutMs = options.queryTimeoutMs ?? DEFAULT_QUERY_TIMEOUT_MS
    const lockTimeoutMs = options.lockTimeoutMs ?? DEFAULT_LOCK_TIMEOUT_MS
    const idleInTxTimeoutMs = options.idleInTxTimeoutMs ?? DEFAULT_IDLE_IN_TX_TIMEOUT_MS
    assertPositiveFiniteMs(queryTimeoutMs, 'queryTimeoutMs')
    assertPositiveFiniteMs(lockTimeoutMs, 'lockTimeoutMs')
    assertPositiveFiniteMs(idleInTxTimeoutMs, 'idleInTxTimeoutMs')
    if (options.maxCommitTimeoutMs !== undefined) {
      assertPositiveFiniteMs(options.maxCommitTimeoutMs, 'maxCommitTimeoutMs')
    }

    this.queryTimeoutMs = clampPgTimeoutMs(queryTimeoutMs)
    this.lockTimeoutMs = clampPgTimeoutMs(lockTimeoutMs)
    this.idleInTxTimeoutMs = clampPgTimeoutMs(idleInTxTimeoutMs)
    this.maxCommitTimeoutMs =
      options.maxCommitTimeoutMs !== undefined ? clampPgTimeoutMs(options.maxCommitTimeoutMs) : undefined
    this.cancelPool = options.cancelPool ?? pool
    this.onCommitTimeout = options.onCommitTimeout
  }

  /** 观测回调异常隔离（同 GraphRuntime.event()），避免定时回调抛错跳过取消或击垮进程 */
  private notifyCommitTimeout(info: {
    runId: string
    pid: number
    budgetMs: number
    kind: 'cancel_timer' | 'budget_exhausted'
  }): void {
    try {
      this.onCommitTimeout?.(info)
    } catch {
      // 观测回调异常不影响取消与事务回滚主链路
    }
  }

  /**
   * 在受限于 `queryTimeoutMs` / `lockTimeoutMs` 的短事务内执行非 `commit` 操作：
   * `set_config(..., true)` 等价 `SET LOCAL`，事务结束自动还原，不污染共享连接池。
   */
  private async withScopedTx<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect()
    let clientFatalError: Error | null = null
    let connectionBroken = false
    const onClientError = (err: Error) => {
      // 保留首个致命错误（如 PG FATAL 25P03），不被紧随其后的 TCP EOF 断链错误覆盖
      if (clientFatalError === null) clientFatalError = err
    }
    client.on('error', onClientError)

    const effectiveLockMs = Math.min(this.lockTimeoutMs, this.queryTimeoutMs)
    try {
      await client.query('BEGIN')
      await client.query(
        `SELECT
           set_config('statement_timeout', $1, true),
           set_config('lock_timeout', $2, true),
           set_config('idle_in_transaction_session_timeout', $3, true)`,
        [`${this.queryTimeoutMs}ms`, `${effectiveLockMs}ms`, `${this.queryTimeoutMs}ms`],
      )
      const result = await fn(client)
      if (clientFatalError) throw clientFatalError
      await client.query('COMMIT')
      return result
    } catch (err) {
      if (!clientFatalError) {
        await client.query('ROLLBACK').catch(() => {
          connectionBroken = true
        })
      }
      throw clientFatalError ?? err
    } finally {
      client.off('error', onClientError)
      client.release(Boolean(clientFatalError) || connectionBroken)
    }
  }

  /**
   * 按 `(pid, xact_start::text)` 向 PG 发送 `pg_cancel_backend`：
   *  - 携带微秒级 `xact_start` 文本（规避 JS `Date` 毫秒截断）并要求 `state <> 'idle'`，
   *    避免在连接归还并复用给下一个事务后误杀无辜查询。
   */
  private triggerBackendCancel(pid: number, xactStartText: string | null): Promise<void> {
    if (this.cancelPool.ended || this.cancelPool.ending) return Promise.resolve()
    const sql =
      xactStartText !== null
        ? `SELECT pg_cancel_backend(pid)
           FROM pg_stat_activity
           WHERE pid = $1
             AND xact_start = $2::timestamptz
             AND state <> 'idle'`
        : `SELECT pg_cancel_backend(pid)
           FROM pg_stat_activity
           WHERE pid = $1
             AND state <> 'idle'`
    const params = xactStartText !== null ? [pid, xactStartText] : [pid]
    return this.cancelPool
      .query(sql, params)
      .then(() => undefined)
      .catch(() => undefined)
  }

  async create<S>(run: {
    id: string
    graph: string
    graphVersion: string
    startNode: string
    state: S
  }): Promise<'created' | 'duplicate'> {
    const stateJson = toJsonbParam(run.state, '{}')
    const summary = extractRunSummary(run.graph, run.state)
    return this.withScopedTx(async (client) => {
      const res = await client.query(
        `INSERT INTO agent_runs (
           id, graph, graph_version, status, current_node, step_count, attempts,
           initial_state_json, state_json, lease_owner, lease_until, interrupt_json,
           target_type, target_id, content_version,
           policy_version, thresholds_version, lexicon_version,
           models, tokens, first_route, final_route, failed, sampled
         ) VALUES (
           $1, $2, $3, 'queued', $4, 0, 0,
           $5::jsonb, $5::jsonb, NULL, NULL, NULL,
           $6, $7, $8,
           $9, $10, $11,
           COALESCE($12::jsonb, '{}'::jsonb), COALESCE($13::jsonb, '{}'::jsonb),
           $14, $15, $16, $17
         )
         ON CONFLICT (id) DO NOTHING`,
        [
          run.id,
          run.graph,
          run.graphVersion,
          run.startNode,
          stateJson,
          summary.targetType,
          summary.targetId,
          summary.contentVersion,
          summary.policyVersion,
          summary.thresholdsVersion,
          summary.lexiconVersion,
          summary.modelsJson,
          summary.tokensJson,
          summary.firstRoute,
          summary.finalRoute,
          summary.failed,
          summary.sampled,
        ],
      )
      return res.rowCount === 1 ? 'created' : 'duplicate'
    })
  }

  async claim<S>(runId: string, worker: string, leaseMs: number): Promise<RunRecord<S> | null> {
    assertPositiveFiniteMs(leaseMs, 'leaseMs')
    return this.withScopedTx(async (client) => {
      // 单条原子条件 UPDATE：判空闲与抢占不可拆分，并发认领依赖行锁 + EPQ 保证仅一个成功；
      // 仅当接管「已过期的 running 租约」时 attempts + 1，从 queued 首次或重试认领不加 attempts。
      const res = await client.query<RunRow>(
        `UPDATE agent_runs
            SET lease_owner = $2,
                lease_until = clock_timestamp() + ($3::double precision * interval '1 millisecond'),
                status = 'running',
                attempts = attempts + CASE
                  WHEN status = 'running' AND lease_owner IS NOT NULL THEN 1
                  ELSE 0
                END,
                updated_at = clock_timestamp()
          WHERE id = $1
            AND status IN ('queued', 'running')
            AND (lease_owner IS NULL OR lease_until < clock_timestamp())
          RETURNING id, graph, graph_version, status, current_node, state_json, step_count, attempts, interrupt_json`,
        [runId, worker, leaseMs],
      )
      const row = res.rows[0]
      return row ? toRunRecord<S>(row) : null
    })
  }

  async renew(fence: Fence): Promise<boolean> {
    assertPositiveFiniteMs(fence.leaseMs, 'fence.leaseMs')
    return this.withScopedTx(async (client) => {
      const res = await client.query(
        `UPDATE agent_runs
            SET lease_until = clock_timestamp() + ($4::double precision * interval '1 millisecond'),
                updated_at = clock_timestamp()
          WHERE id = $1
            AND status = 'running'
            AND lease_owner = $2
            AND step_count = $3`,
        [fence.runId, fence.worker, fence.expectedSeq, fence.leaseMs],
      )
      return res.rowCount === 1
    })
  }

  async commit<S, R>(
    fence: Fence,
    work: (tx: PgTx) => Promise<{ checkpoint: Checkpoint<S>; result: R }>,
  ): Promise<{ ok: true; result: R } | { ok: false }> {
    assertPositiveFiniteMs(fence.leaseMs, 'fence.leaseMs')
    const commitBudgetMs = clampPgTimeoutMs(
      this.maxCommitTimeoutMs !== undefined
        ? Math.min(fence.leaseMs, this.maxCommitTimeoutMs)
        : fence.leaseMs,
    )
    const initialLockMs = clampPgTimeoutMs(Math.min(this.lockTimeoutMs, commitBudgetMs))
    const idleInTxMs = clampPgTimeoutMs(Math.min(this.idleInTxTimeoutMs, commitBudgetMs))

    const client = await this.pool.connect()
    let clientFatalError: Error | null = null
    let connectionBroken = false
    let txActive = false
    let deadlineExceeded = false
    let signalCancelled = false
    let backendPid = 0
    let cancelTimer: ReturnType<typeof setTimeout> | undefined
    let cancelPromise: Promise<void> | undefined

    const onClientError = (err: Error) => {
      // 保留首个致命错误（如 PG FATAL 25P03），不被紧随其后的 TCP EOF 断链错误覆盖
      if (clientFatalError === null) clientFatalError = err
      txActive = false
    }
    client.on('error', onClientError)

    const deadlineMs = performance.now() + commitBudgetMs
    const remainingBudgetMs = (): number => Math.floor(deadlineMs - performance.now())

    const assertBudgetAvailable = (): number => {
      if (clientFatalError) throw clientFatalError
      const remaining = remainingBudgetMs()
      if (deadlineExceeded || remaining <= 0) {
        const firstTrigger = !deadlineExceeded
        deadlineExceeded = true
        txActive = false
        if (firstTrigger) {
          this.notifyCommitTimeout({
            runId: fence.runId,
            pid: backendPid,
            budgetMs: commitBudgetMs,
            kind: 'budget_exhausted',
          })
        }
        throw createCommitBudgetError(commitBudgetMs)
      }
      return remaining
    }

    const applyRemainingTimeouts = async (): Promise<void> => {
      const remaining = assertBudgetAvailable()
      const stmtMs = clampPgTimeoutMs(remaining)
      const lockMs = clampPgTimeoutMs(Math.min(this.lockTimeoutMs, remaining))
      await client.query(
        `SELECT set_config('statement_timeout', $1, true), set_config('lock_timeout', $2, true)`,
        [`${stmtMs}ms`, `${lockMs}ms`],
      )
    }

    try {
      await client.query('BEGIN')
      // 单次往返完成三件事：取后端 PID、取微秒级 xact_start（防 PID 复用误杀）、下发初始 PG 16 三项超时护栏
      const initRes = await client.query<{ pid: number; xact_start: string | null }>(
        `SELECT
           pg_backend_pid() AS pid,
           (SELECT xact_start::text FROM pg_stat_activity WHERE pid = pg_backend_pid()) AS xact_start,
           set_config('statement_timeout', $1, true),
           set_config('lock_timeout', $2, true),
           set_config('idle_in_transaction_session_timeout', $3, true)`,
        [`${commitBudgetMs}ms`, `${initialLockMs}ms`, `${idleInTxMs}ms`],
      )
      backendPid = Number(initRes.rows[0]?.pid ?? 0)
      const xactStartText = initRes.rows[0]?.xact_start ?? null

      // 独立墙钟 watchdog（≤ leaseMs）：即使多条语句或 SQL 内部修改 statement_timeout，仍能在预算到期时强制取消后端
      if (backendPid > 0) {
        const armMs = Math.max(1, Math.floor(deadlineMs - performance.now()))
        cancelTimer = setTimeout(() => {
          deadlineExceeded = true
          txActive = false
          // 先下发 pg_cancel_backend 再触发隔离后的观测回调，确保回调异常绝不阻断取消
          cancelPromise = this.triggerBackendCancel(backendPid, xactStartText)
          this.notifyCommitTimeout({
            runId: fence.runId,
            pid: backendPid,
            budgetMs: commitBudgetMs,
            kind: 'cancel_timer',
          })
        }, armMs)
      }

      // 轻量无锁预检：若进入 commit 时 fence 已明显过期，直接回滚退出，避免白跑宿主副作用或撞业务唯一约束；
      // 刻意不加 FOR UPDATE，避免长副作用期间阻塞 GraphRuntime 的周期性 renew()。
      const preRes = await client.query<{ graph: string; lease_owner: string | null; step_count: number }>(
        `SELECT graph, lease_owner, step_count FROM agent_runs WHERE id = $1`,
        [fence.runId],
      )
      const preRow = preRes.rows[0]
      if (!preRow || preRow.lease_owner !== fence.worker || Number(preRow.step_count) !== fence.expectedSeq) {
        await client.query('ROLLBACK')
        return { ok: false }
      }

      // 串行化单事务句柄上的并发 tx.query()，确保 (收紧预算 + 用户 SQL) 成对执行且在句柄关闭后绝不触碰底层 PoolClient
      const triggerCancel = () => this.triggerBackendCancel(backendPid, xactStartText)
      let queryChain: Promise<unknown> = Promise.resolve()
      txActive = true
      const tx: PgTx = {
        get active() {
          return txActive && !deadlineExceeded && clientFatalError === null
        },
        remainingMs() {
          return Math.max(0, remainingBudgetMs())
        },
        query<QR extends QueryResultRow = QueryResultRow>(
          queryTextOrConfig: string | QueryConfig<unknown[]>,
          values?: unknown[],
          signal?: AbortSignal,
        ): Promise<QueryResult<QR>> {
          const closedReason = () =>
            clientFatalError ?? (deadlineExceeded ? createCommitBudgetError(commitBudgetMs) : createTxClosedError())
          if (signal?.aborted) {
            return Promise.reject(createAbortError(signal))
          }
          if (!txActive) {
            return Promise.reject(closedReason())
          }
          const runOne = async (): Promise<QueryResult<QR>> => {
            if (signal?.aborted) throw createAbortError(signal)
            if (!txActive) throw closedReason()
            await applyRemainingTimeouts()
            if (signal?.aborted) throw createAbortError(signal)
            if (!txActive) throw closedReason()

            if (!signal) {
              return executeClientQuery<QR>(client, queryTextOrConfig, values)
            }

            // 将宿主副作用 AbortSignal 绑定到当前后端 PID：中止即发 pg_cancel_backend，防止等锁/慢 SQL 拖死宽限期
            const onAbort = () => {
              signalCancelled = true
              if (backendPid > 0) {
                const p = triggerCancel()
                cancelPromise = cancelPromise ? Promise.all([cancelPromise, p]).then(() => undefined) : p
              }
            }
            signal.addEventListener('abort', onAbort, { once: true })
            try {
              const res = await executeClientQuery<QR>(client, queryTextOrConfig, values)
              if (signal.aborted) throw createAbortError(signal)
              return res
            } catch (err) {
              if (signal.aborted) throw createAbortError(signal)
              throw err
            } finally {
              signal.removeEventListener('abort', onAbort)
            }
          }
          const next = queryChain.then(runOne, runOne)
          queryChain = next.then(
            () => undefined,
            () => undefined,
          )
          return next
        },
      }

      let out: { checkpoint: Checkpoint<S>; result: R }
      try {
        out = await work(tx)
      } finally {
        // work 结束立即失效句柄：无论后续提交成功、fencing 回滚还是抛错，外部残留的 tx 引用都不可再用
        txActive = false
        await queryChain
      }

      // work 返回后先复检预算与连接状态，再按剩余预算收紧后续内部语句超时
      await applyRemainingTimeouts()

      const cp = out.checkpoint
      const finished = cp.status !== 'running'
      const stateJson = toJsonbParam(cp.state, '{}')
      const interruptJson = cp.interrupt === undefined ? null : JSON.stringify(cp.interrupt)
      const summary = extractRunSummary(preRow.graph, cp.state)

      // 原子 fencing UPDATE（先验 fence 再写 step，避免迟到提交撞 agent_steps 主键误报普通错误）：
      //  - 终态（done / failed / waiting_human）同步释放租约；
      //  - running 态用 clock_timestamp() + leaseMs 续期（不能用取事务开始时间的 now()）。
      const updateRes = await client.query<{ step_count: number }>(
        `UPDATE agent_runs
            SET state_json = $4::jsonb,
                current_node = $5,
                status = $6,
                step_count = step_count + 1,
                interrupt_json = $7::jsonb,
                lease_owner = CASE WHEN $8 THEN NULL ELSE lease_owner END,
                lease_until = CASE
                  WHEN $8 THEN NULL
                  ELSE clock_timestamp() + ($9::double precision * interval '1 millisecond')
                END,
                policy_version = COALESCE($10, policy_version),
                thresholds_version = COALESCE($11, thresholds_version),
                lexicon_version = COALESCE($12, lexicon_version),
                models = COALESCE($13::jsonb, models),
                tokens = COALESCE($14::jsonb, tokens),
                first_route = $15,
                final_route = $16,
                failed = $17,
                sampled = $18,
                updated_at = clock_timestamp()
          WHERE id = $1
            AND lease_owner = $2
            AND step_count = $3
          RETURNING step_count`,
        [
          fence.runId,
          fence.worker,
          fence.expectedSeq,
          stateJson,
          cp.node,
          cp.status,
          interruptJson,
          finished,
          fence.leaseMs,
          summary.policyVersion,
          summary.thresholdsVersion,
          summary.lexiconVersion,
          summary.modelsJson,
          summary.tokensJson,
          summary.firstRoute,
          summary.finalRoute,
          summary.failed,
          summary.sampled,
        ],
      )

      if (updateRes.rowCount !== 1) {
        // 租约在 work(tx) 执行期间被接管或序号已被推进：整体回滚副作用与 checkpoint，返回 ok: false
        await client.query('ROLLBACK')
        return { ok: false }
      }

      const nextSeq = Number(updateRes.rows[0]!.step_count)
      const step = cp.step
      const stepMs = Math.max(0, Math.round(Number.isFinite(step.ms) ? step.ms : 0))
      const updateJson = toJsonbParam(step.update, '{}')
      const rawJson = step.raw === undefined ? null : JSON.stringify(step.raw)
      const startSeq = step.startSeq === undefined ? null : step.startSeq

      await applyRemainingTimeouts()
      await client.query(
        `INSERT INTO agent_steps (run_id, seq, node, worker, ms, update_json, raw_json, start_seq)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8)`,
        [fence.runId, nextSeq, step.node, fence.worker, stepMs, updateJson, rawJson, startSeq],
      )

      // COMMIT 前最后一次复检预算，防止刚好越过 leaseMs 时把迟到事务提交落盘
      assertBudgetAvailable()
      await client.query('COMMIT')
      return { ok: true, result: out.result }
    } catch (err) {
      txActive = false
      if (!clientFatalError) {
        await client.query('ROLLBACK').catch(() => {
          connectionBroken = true
        })
      }
      throw clientFatalError ?? err
    } finally {
      txActive = false
      if (cancelTimer !== undefined) clearTimeout(cancelTimer)
      if (cancelPromise !== undefined) {
        // 有界等待已触发的 pg_cancel_backend 结束，避免连接释放或测试 pool.end() 后悬挂未完成查询
        await raceBounded(cancelPromise, CANCEL_WAIT_CAP_MS)
      }
      client.off('error', onClientError)
      // 发生致命连接错、回滚失败、超时或宿主信号取消时直接销毁底层连接，绝不放回连接池污染后续调用
      const destroyClient = Boolean(clientFatalError) || connectionBroken || deadlineExceeded || signalCancelled
      client.release(destroyClient)
    }
  }

  async release(fence: Fence, error: string): Promise<boolean> {
    const safeError = error.slice(0, MAX_LAST_ERROR_LENGTH)
    return this.withScopedTx(async (client) => {
      const res = await client.query(
        `UPDATE agent_runs
            SET status = 'queued',
                lease_owner = NULL,
                lease_until = NULL,
                attempts = attempts + 1,
                last_error = $4,
                updated_at = clock_timestamp()
          WHERE id = $1
            AND lease_owner = $2
            AND step_count = $3`,
        [fence.runId, fence.worker, fence.expectedSeq, safeError],
      )
      return res.rowCount === 1
    })
  }

  async relinquish(fence: Fence): Promise<boolean> {
    return this.withScopedTx(async (client) => {
      // 未注册图版本交还队列：归还租约但不增加 attempts，不覆盖 last_error
      const res = await client.query(
        `UPDATE agent_runs
            SET status = 'queued',
                lease_owner = NULL,
                lease_until = NULL,
                updated_at = clock_timestamp()
          WHERE id = $1
            AND lease_owner = $2
            AND step_count = $3`,
        [fence.runId, fence.worker, fence.expectedSeq],
      )
      return res.rowCount === 1
    })
  }

  async resume<S>(
    runId: string,
    by: string,
    apply: (run: RunRecord<S>) => { state: S; node: string; update: unknown; raw?: unknown },
  ): Promise<'accepted' | 'conflict'> {
    // 1. 先无锁读出等待人工的快照，在事务外执行 apply（apply 抛错时不持连接、不改库）
    const seenRow = await this.withScopedTx(async (client) => {
      const res = await client.query<RunRow>(
        `SELECT id, graph, graph_version, status, current_node, state_json, step_count, attempts, interrupt_json
           FROM agent_runs
          WHERE id = $1`,
        [runId],
      )
      return res.rows[0] ?? null
    })
    if (!seenRow || seenRow.status !== 'waiting_human') return 'conflict'

    const seenRun = toRunRecord<S>(seenRow)
    const out = apply(seenRun)
    const stateJson = toJsonbParam(out.state, '{}')
    const updateJson = toJsonbParam(out.update, '{}')
    const rawJson = out.raw === undefined ? null : JSON.stringify(out.raw)
    const summary = extractRunSummary(seenRow.graph, out.state)

    // 2. 原子 CAS：同时校验 status = 'waiting_human' 与 step_count = 读到的值，并发审批只有一个胜出；
    //    并在同一事务内清空 interrupt_json、写入人工审计步骤（worker = 'human:<by>'）。
    return this.withScopedTx(async (client) => {
      const updateRes = await client.query<{ step_count: number }>(
        `UPDATE agent_runs
            SET status = 'queued',
                current_node = $2,
                state_json = $3::jsonb,
                step_count = step_count + 1,
                interrupt_json = NULL,
                lease_owner = NULL,
                lease_until = NULL,
                policy_version = COALESCE($5, policy_version),
                thresholds_version = COALESCE($6, thresholds_version),
                lexicon_version = COALESCE($7, lexicon_version),
                models = COALESCE($8::jsonb, models),
                tokens = COALESCE($9::jsonb, tokens),
                first_route = $10,
                final_route = $11,
                failed = $12,
                sampled = $13,
                updated_at = clock_timestamp()
          WHERE id = $1
            AND status = 'waiting_human'
            AND step_count = $4
          RETURNING step_count`,
        [
          runId,
          out.node,
          stateJson,
          seenRun.stepCount,
          summary.policyVersion,
          summary.thresholdsVersion,
          summary.lexiconVersion,
          summary.modelsJson,
          summary.tokensJson,
          summary.firstRoute,
          summary.finalRoute,
          summary.failed,
          summary.sampled,
        ],
      )
      if (updateRes.rowCount !== 1) return 'conflict'

      const nextSeq = Number(updateRes.rows[0]!.step_count)
      await client.query(
        `INSERT INTO agent_steps (run_id, seq, node, worker, ms, update_json, raw_json, start_seq)
         VALUES ($1, $2, $3, $4, 0, $5::jsonb, $6::jsonb, NULL)`,
        [runId, nextSeq, seenRun.currentNode, `human:${by}`, updateJson, rawJson],
      )
      return 'accepted'
    })
  }

  async listReclaimable(): Promise<string[]> {
    const rows = await this.listReclaimableWithVersions()
    return rows.map((r) => r.id)
  }

  /**
   * 供兜底扫描按已注册 `(graph, graphVersion)` 分路查询可回收运行（HOST-INTEGRATION §4.2，收口 H-1）：
   * - 已注册版本独立享受 `ORDER BY created_at ASC, id ASC LIMIT $limit`，避免发版回滚遗留大量未注册运行
   *   占满配额导致现行版本永久饥饿；
   * - 未注册版本以 `GROUP BY graph, graph_version` 精确聚合计数，不被 `LIMIT` 截断。
   */
  async listReclaimablePartitioned(
    registered: ReadonlyArray<{ graph: string; graphVersion: string }>,
    limit = 500,
  ): Promise<{
    registeredRows: Array<{ id: string; graph: string; graphVersion: string }>
    unknownCounts: Array<{ graph: string; graphVersion: string; count: number }>
  }> {
    const safeLimit = Math.max(1, Math.min(2000, Math.floor(limit)))
    const registeredKeys = registered.map((v) => `${v.graph}@${v.graphVersion}`)
    return this.withScopedTx(async (client) => {
      const registeredRows =
        registeredKeys.length === 0
          ? []
          : (
              await client.query<{ id: string; graph: string; graph_version: string }>(
                `SELECT id, graph, graph_version
                   FROM agent_runs
                  WHERE status IN ('queued', 'running')
                    AND (lease_owner IS NULL OR lease_until < clock_timestamp())
                    AND (graph || '@' || graph_version) = ANY($1::text[])
                  ORDER BY created_at ASC, id ASC
                  LIMIT $2`,
                [registeredKeys, safeLimit],
              )
            ).rows.map((r) => ({
              id: r.id,
              graph: r.graph,
              graphVersion: r.graph_version,
            }))

      const unknownRes = await client.query<{ graph: string; graph_version: string; cnt: number }>(
        `SELECT graph, graph_version, COUNT(*)::int AS cnt
           FROM agent_runs
          WHERE status IN ('queued', 'running')
            AND (lease_owner IS NULL OR lease_until < clock_timestamp())
            AND NOT ((graph || '@' || graph_version) = ANY($1::text[]))
          GROUP BY graph, graph_version
          ORDER BY graph ASC, graph_version ASC`,
        [registeredKeys],
      )

      return {
        registeredRows,
        unknownCounts: unknownRes.rows.map((r) => ({
          graph: r.graph,
          graphVersion: r.graph_version,
          count: Number(r.cnt),
        })),
      }
    })
  }

  /**
   * 供兜底扫描按 `(graph, graphVersion)` 分拣可回收运行（HOST-INTEGRATION §4.2）：
   * 命中 `idx_agent_runs_status_lease(status, lease_until)`，返回无租约 `queued` 与租约已过期 `running`。
   */
  async listReclaimableWithVersions(
    limit = 500,
  ): Promise<Array<{ id: string; graph: string; graphVersion: string }>> {
    const safeLimit = Math.max(1, Math.min(2000, Math.floor(limit)))
    return this.withScopedTx(async (client) => {
      const res = await client.query<{ id: string; graph: string; graph_version: string }>(
        `SELECT id, graph, graph_version
           FROM agent_runs
          WHERE status IN ('queued', 'running')
            AND (lease_owner IS NULL OR lease_until < clock_timestamp())
          ORDER BY created_at ASC, id ASC
          LIMIT $1`,
        [safeLimit],
      )
      return res.rows.map((r) => ({
        id: r.id,
        graph: r.graph,
        graphVersion: r.graph_version,
      }))
    })
  }

  async waitingVersions(): Promise<Array<{ graph: string; graphVersion: string }>> {
    return this.withScopedTx(async (client) => {
      // 命中部分索引 idx_agent_runs_waiting_versions(graph, graph_version) WHERE status = 'waiting_human'
      const res = await client.query<{ graph: string; graph_version: string }>(
        `SELECT DISTINCT graph, graph_version
           FROM agent_runs
          WHERE status = 'waiting_human'
          ORDER BY graph ASC, graph_version ASC`,
      )
      return res.rows.map((r) => ({ graph: r.graph, graphVersion: r.graph_version }))
    })
  }

  // ───────── 供一致性测试与运维诊断使用（HOST-INTEGRATION §2.4） ─────────

  async debugRead<S>(runId: string): Promise<DebugRunRecord<S> | undefined> {
    return this.withScopedTx(async (client) => {
      const res = await client.query<DebugRunRow>(
        `SELECT
           id,
           graph,
           graph_version,
           status,
           current_node,
           state_json,
           step_count,
           attempts,
           interrupt_json,
           lease_owner,
           CASE
             WHEN lease_owner IS NULL OR lease_until IS NULL THEN NULL
             ELSE (extract(epoch FROM lease_until) * 1000)::float8
           END AS lease_until_ms,
           last_error
          FROM agent_runs
         WHERE id = $1`,
        [runId],
      )
      const row = res.rows[0]
      if (!row) return undefined
      const leaseUntil =
        row.lease_owner === null || row.lease_until_ms === null ? null : Number(row.lease_until_ms)
      return {
        ...toRunRecord<S>(row),
        leaseOwner: row.lease_owner,
        leaseUntil,
        ...(row.last_error !== null ? { lastError: row.last_error } : {}),
      }
    })
  }

  async debugSteps(runId: string): Promise<StepRecord[]> {
    return this.withScopedTx(async (client) => {
      const res = await client.query<StepRow>(
        `SELECT run_id, seq, node, worker, ms, update_json, raw_json, start_seq
           FROM agent_steps
          WHERE run_id = $1
          ORDER BY seq ASC`,
        [runId],
      )
      return res.rows.map((row) => ({
        runId: row.run_id,
        seq: Number(row.seq),
        node: row.node,
        update: row.update_json,
        ...(row.raw_json !== null ? { raw: row.raw_json } : {}),
        worker: row.worker,
        ms: Number(row.ms),
        ...(row.start_seq !== null ? { startSeq: Number(row.start_seq) } : {}),
      }))
    })
  }
}
