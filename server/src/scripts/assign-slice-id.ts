/**
 * 服务端管理员预留靓号分配脚本（DATA §32.4、§41.2）：
 * 用法：tsx server/src/scripts/assign-slice-id.ts <targetVisitorId> <sliceId>
 */
import { loadConfig } from '../config'
import { createPool } from '../db/pool'
import { createRedisClient } from '../redis/client'
import { createAccountService } from '../services/account.service'

async function main(): Promise<void> {
  const [, , targetVisitorId, sliceId] = process.argv
  if (!targetVisitorId || !sliceId) {
    console.error('Usage: assign-slice-id <targetVisitorId> <sliceId>')
    process.exitCode = 1
    return
  }

  const config = loadConfig()
  const pool = createPool(config.databaseUrl)
  const redis = createRedisClient(config.redisUrl)
  try {
    const service = createAccountService({
      pool,
      redis,
      config,
      now: () => Date.now(),
    })
    const updated = await service.adminAssignSliceId({ targetVisitorId, sliceId }, 'cli')
    console.log(JSON.stringify({ ok: true, id: updated.id, sliceId: updated.sliceId }))
  } finally {
    await redis.quit().catch(() => undefined)
    await pool.end().catch(() => undefined)
  }
}

void main()
