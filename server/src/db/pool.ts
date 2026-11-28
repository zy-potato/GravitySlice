import { Pool, type PoolClient } from 'pg'

export function createPool(databaseUrl: string): Pool {
  return new Pool({
    connectionString: databaseUrl,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  })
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
