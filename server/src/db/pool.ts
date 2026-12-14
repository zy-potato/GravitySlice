import { Pool, type PoolClient } from 'pg'

export interface CreatePoolOptions {
  max?: number
  idleTimeoutMillis?: number
  connectionTimeoutMillis?: number
  /** 是否开启 TCP keepAlive（默认 true），防止半开连接导致查询无限期挂起（HOST-INTEGRATION §2.3） */
  keepAlive?: boolean
  /** TCP keepAlive 首次探测延迟（ms，默认 10_000） */
  keepAliveInitialDelayMillis?: number
  /**
   * 会话级事务内空闲超时（ms，默认 30_000；传 0 表示不显式注入，回落 PG 角色/库默认值）。
   * 兜住应用卡死在事务中不发 SQL 的场景，及时释放行锁与连接槽。
   */
  idleInTransactionSessionTimeoutMs?: number
}

export function createPool(databaseUrl: string, options: CreatePoolOptions = {}): Pool {
  const idleInTx = options.idleInTransactionSessionTimeoutMs ?? 30_000
  const pool = new Pool({
    connectionString: databaseUrl,
    max: options.max ?? 10,
    idleTimeoutMillis: options.idleTimeoutMillis ?? 30_000,
    connectionTimeoutMillis: options.connectionTimeoutMillis ?? 10_000,
    // 开启 TCP keepAlive，半开连接不会让调用无限期等待
    keepAlive: options.keepAlive ?? true,
    keepAliveInitialDelayMillis: options.keepAliveInitialDelayMillis ?? 10_000,
    // PG 16.10 无 transaction_timeout，会话级 idle_in_transaction_session_timeout 兜住事务内空闲挂起
    ...(idleInTx > 0 ? { idle_in_transaction_session_timeout: idleInTx } : {}),
  })
  // 空闲连接因 TCP keepAlive 探活失败或服务端断开触发异步 error 时，pg-pool 会自动摘除该连接；
  // 挂载空监听避免 Node 因未监听 EventEmitter error 崩溃整个进程。
  pool.on('error', () => undefined)
  return pool
}

/**
 * 事务提交后钩子（V1.2-5 实时事件）：
 * - 以 WeakMap<PoolClient, 回调[]> 挂在本次事务借出的连接上，COMMIT 成功后才依次执行，ROLLBACK 直接丢弃；
 *   这样「写库 → 发推送」天然满足先提交后通知，回滚的写入绝不会对外泄漏事件。
 * - 连接池会复用 PoolClient：每次 BEGIN 前清空残留，finally 里再清一次，防止钩子串到下一个事务。
 * - 不在事务中的连接（autocommit）语句返回即已提交，直接执行回调。
 * - 回调必须是同步 fire-and-forget；任何异常都被吞掉，绝不影响已提交事务的返回值。
 */
const commitHooks = new WeakMap<PoolClient, Array<() => void>>()
const activeTx = new WeakSet<PoolClient>()

function runHook(fn: () => void): void {
  try {
    fn()
  } catch {
    // 提交后钩子失败不影响主流程
  }
}

export function onCommit(client: PoolClient, fn: () => void): void {
  if (!activeTx.has(client)) {
    runHook(fn)
    return
  }
  const list = commitHooks.get(client)
  if (list) list.push(fn)
  else commitHooks.set(client, [fn])
}

export async function withTransaction<T>(pool: Pool, fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect()
  commitHooks.delete(client)
  activeTx.add(client)
  try {
    await client.query('BEGIN')
    const result = await fn(client)
    await client.query('COMMIT')
    activeTx.delete(client)
    const hooks = commitHooks.get(client)
    commitHooks.delete(client)
    if (hooks) for (const hook of hooks) runHook(hook)
    return result
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw err
  } finally {
    activeTx.delete(client)
    commitHooks.delete(client)
    client.release()
  }
}
