/**
 * V-AgentReviewer PostgreSQL AbortSignal 取消与脱敏工具（Stage 2 Step 4）。
 *
 * 设计说明（docs/LEARNING.md §2）：
 * 1. AbortSignal 必须穿透到 PG 协议层（HOST-INTEGRATION §3.1）：
 *    - `node-postgres` 的 `client.query()` 原生不接收 `AbortSignal`，仅在 JS 侧 `Promise.race` 抛错会让
 *      底层 SQL 继续霸占连接与行锁；
 *    - `withAbortableClient` 在事务/只读查询启动时一次往返拿齐 `pg_backend_pid()` 与微秒级 `xact_start::text`，
 *      当 `signal` 触发时立刻经独立连接执行 `pg_cancel_backend(pid)`（按 `(pid, xact_start)` 精确匹配防 PID 复用误杀），
 *      强制打断 PG 后端语句并尽早归还或销毁连接。
 * 2. 信号触发后绝不返回假成功：
 *    - 每次 `await` 前后均调用 `throwIfAborted(signal)`，即使查询与中止同时竞态完成也统一抛出中止错误，
 *      确保副作用节点或死信建卡绝不会出现「跳过写入却返回成功」。
 * 3. `author_ref` 双端一致计算：
 *    - `computeAuthorRef(salt, userId)` 与 `0014_agent.sql` 的 `gs_agent_author_ref(uuid)` 逐字节一致
 *      （HMAC-SHA256 前 16 位小写 hex），严禁接受空盐（fail-closed）。
 */
import crypto from 'node:crypto'
import type { Pool, PoolClient, QueryConfig, QueryResult, QueryResultRow } from 'pg'

const CANCEL_WAIT_CAP_MS = 500

export function createAbortError(signal: AbortSignal): Error {
  const reason: unknown = signal.reason
  if (reason instanceof Error) return reason
  const err = new Error(typeof reason === 'string' && reason.length > 0 ? reason : 'Operation aborted')
  err.name = 'AbortError'
  return err
}

/** 若中止信号已触发则立即抛错；保证信号触发后绝不返回假成功 */
export function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) {
    throw createAbortError(signal)
  }
}

/** 校验非空盐并计算与 PG `gs_agent_author_ref(uuid)` 逐字节一致的 16 位 hex HMAC */
export function assertNonEmptySalt(salt: string): string {
  if (typeof salt !== 'string' || salt.trim().length === 0) {
    throw new Error('GS_AGENT_AUTHOR_SALT must be a non-empty string')
  }
  return salt
}

export function computeAuthorRef(salt: string, userId: string): string {
  assertNonEmptySalt(salt)
  return crypto.createHmac('sha256', salt).update(userId, 'utf8').digest('hex').slice(0, 16)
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

function triggerBackendCancel(
  cancelPool: Pool,
  pid: number,
  xactStartText: string | null,
): Promise<void> {
  if (pid <= 0 || cancelPool.ended || cancelPool.ending) return Promise.resolve()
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
  return cancelPool
    .query(sql, params)
    .then(() => undefined)
    .catch(() => undefined)
}

/** 在等待 `pool.connect()` 阶段响应中止：若连接迟到返回则立刻释放，绝不泄漏连接槽 */
async function connectAbortable(pool: Pool, signal: AbortSignal): Promise<PoolClient> {
  throwIfAborted(signal)
  let onAbort: (() => void) | undefined
  let settled = false
  try {
    return await new Promise<PoolClient>((resolve, reject) => {
      onAbort = () => {
        if (settled) return
        settled = true
        reject(createAbortError(signal))
      }
      signal.addEventListener('abort', onAbort, { once: true })
      pool.connect().then(
        (client) => {
          if (settled) {
            client.release()
            return
          }
          settled = true
          resolve(client)
        },
        (err) => {
          if (settled) return
          settled = true
          reject(err)
        },
      )
    })
  } finally {
    if (onAbort) signal.removeEventListener('abort', onAbort)
  }
}

export interface AbortableTxOptions {
  /** 仅打开只读事务（默认 true） */
  readOnly?: boolean
  /** 事务内注入的 `app.agent_author_salt`（传入后强制非空校验，经 `set_config(..., true)` 绑定事务生命周期） */
  authorSalt?: string
  /** 可选覆盖本事务语句超时（ms） */
  statementTimeoutMs?: number
  /** 发送 `pg_cancel_backend` 的取消连接池（默认复用 `pool`；`gs_agent_ro` 可取消自身会话） */
  cancelPool?: Pool
}

/**
 * 在支持 `AbortSignal` 真取消 PG 后端的事务内执行一组只读/脱敏查询。
 *  - 连接池复用安全：`set_config('app.agent_author_salt', $1, true)` 等价 `SET LOCAL`，事务结束即失效；
 *  - 信号中止时立刻向 PG 发送 `pg_cancel_backend(pid)` 并抛出 AbortError，销毁异常/超时连接避免污染连接池。
 */
export async function withAbortableTx<T>(
  pool: Pool,
  signal: AbortSignal,
  fn: (client: PoolClient) => Promise<T>,
  options: AbortableTxOptions = {},
): Promise<T> {
  throwIfAborted(signal)
  const salt = options.authorSalt !== undefined ? assertNonEmptySalt(options.authorSalt) : undefined
  const readOnly = options.readOnly ?? true
  const cancelPool = options.cancelPool ?? pool

  const client = await connectAbortable(pool, signal)
  let clientFatalError: Error | null = null
  let connectionBroken = false
  let abortedDuringTx = false
  let backendPid = 0
  let xactStartText: string | null = null
  let cancelPromise: Promise<void> | undefined

  const onClientError = (err: Error) => {
    if (clientFatalError === null) clientFatalError = err
  }
  client.on('error', onClientError)

  const onAbort = () => {
    abortedDuringTx = true
    if (backendPid > 0) {
      cancelPromise = triggerBackendCancel(cancelPool, backendPid, xactStartText)
    }
  }
  signal.addEventListener('abort', onAbort, { once: true })

  try {
    throwIfAborted(signal)
    await client.query(readOnly ? 'BEGIN READ ONLY' : 'BEGIN')

    // 单次往返取 PID + 微秒级 xact_start，并按需下发 SET LOCAL 盐与语句超时
    const initSqlParts = [
      `pg_backend_pid() AS pid`,
      `(SELECT xact_start::text FROM pg_stat_activity WHERE pid = pg_backend_pid()) AS xact_start`,
    ]
    const initParams: unknown[] = []
    if (salt !== undefined) {
      initParams.push(salt)
      initSqlParts.push(`set_config('app.agent_author_salt', $${initParams.length}, true)`)
    }
    if (options.statementTimeoutMs !== undefined && Number.isFinite(options.statementTimeoutMs) && options.statementTimeoutMs > 0) {
      initParams.push(`${Math.max(1, Math.floor(options.statementTimeoutMs))}ms`)
      initSqlParts.push(`set_config('statement_timeout', $${initParams.length}, true)`)
    }

    const initRes = await client.query<{ pid: number; xact_start: string | null }>(
      `SELECT ${initSqlParts.join(', ')}`,
      initParams,
    )
    backendPid = Number(initRes.rows[0]?.pid ?? 0)
    xactStartText = initRes.rows[0]?.xact_start ?? null
    throwIfAborted(signal)

    const result = await fn(client)
    if (clientFatalError) throw clientFatalError
    throwIfAborted(signal)
    await client.query('COMMIT')
    throwIfAborted(signal)
    return result
  } catch (err) {
    if (!clientFatalError) {
      await client.query('ROLLBACK').catch(() => {
        connectionBroken = true
      })
    }
    if (signal.aborted) {
      throw createAbortError(signal)
    }
    throw clientFatalError ?? err
  } finally {
    signal.removeEventListener('abort', onAbort)
    if (cancelPromise !== undefined) {
      await raceBounded(cancelPromise, CANCEL_WAIT_CAP_MS)
    }
    client.off('error', onClientError)
    client.release(Boolean(clientFatalError) || connectionBroken || abortedDuringTx)
  }
}

/** 快捷单语句可取消只读查询（自动封装在 `withAbortableTx` 中，不污染共享连接池） */
export async function abortableReadQuery<R extends QueryResultRow = QueryResultRow>(
  pool: Pool,
  signal: AbortSignal,
  queryTextOrConfig: string | QueryConfig<unknown[]>,
  values?: unknown[],
  options: Omit<AbortableTxOptions, 'readOnly'> = {},
): Promise<QueryResult<R>> {
  return withAbortableTx(
    pool,
    signal,
    (client) =>
      typeof queryTextOrConfig === 'string'
        ? values === undefined
          ? client.query<R>(queryTextOrConfig)
          : client.query<R>(queryTextOrConfig, values)
        : client.query<R>(queryTextOrConfig),
    { ...options, readOnly: true },
  )
}
