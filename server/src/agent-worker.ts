/**
 * V-AgentReviewer 独立 Worker 进程入口（Stage 2 Step 5）。
 *
 * 使用方式：
 *  - 开发：`pnpm --filter @gravityslice/server worker:agent`
 *  - 生产：`node server/dist/agent-worker.mjs`（配合 API 设置 `GS_AGENT_WORKER_ENABLED=false` 实现进程解耦）
 *  - 启动自检：`node server/dist/agent-worker.mjs --check-agent-bootstrap`
 */
import crypto from 'node:crypto'
import Fastify from 'fastify'

import { verifyAgentBootstrap } from './agent/bootstrap'
import { publishAgentEventToRedis } from './agent/eventBus'
import { assembleAgentWorker } from './agent/wiring'
import { PINO_REDACT_PATHS } from './app'
import { loadConfig } from './config'
import { createPool } from './db/pool'
import { createRedisClient } from './redis/client'
import { createAdminService } from './services/admin.service'
import { createFunnelService } from './services/funnel.service'
import { createMetricsService } from './services/metrics.service'
import { createOpsService } from './services/ops.service'
import { createTrendingService } from './services/trending.service'
import { createS3Storage } from './storage/s3'

if (process.argv.includes('--check-agent-bootstrap')) {
  const result = await verifyAgentBootstrap()
  console.log(
    JSON.stringify({
      ok: true,
      registered: result.registered,
      versions: result.versions,
    }),
  )
  process.exit(0)
}

const config = loadConfig()
const loggerHost = Fastify({
  logger: {
    level: config.logLevel,
    redact: {
      paths: [...PINO_REDACT_PATHS],
      censor: '[REDACTED]',
    },
  },
})
const logger = loggerHost.log

if (config.agentAuditMode === 'off') {
  logger.info({ mode: config.agentAuditMode }, 'GS_AGENT_AUDIT_MODE=off; standalone agent worker exiting')
  await loggerHost.close()
  process.exit(0)
}

const pool = createPool(config.databaseUrl)
const redis = createRedisClient(config.redisUrl)
const s3 = createS3Storage(config)
const now = () => Date.now()

const funnelService = createFunnelService({ pool, now })
const opsService = createOpsService({ pool, redis, config, now })
const adminService = createAdminService({ pool, redis, config, now, s3 })
const metricsService = createMetricsService({ pool, redis, now, opsService })
const trendingService = createTrendingService({ pool, redis, now })

let worker: Awaited<ReturnType<typeof assembleAgentWorker>> | null = null

const cleanupResources = async () => {
  if (worker) await worker.stop().catch(() => undefined)
  await s3.close().catch(() => undefined)
  // 有界等待 redis.quit()，避免 Redis 不可达时卡死退出流程（收口 L-1）
  await Promise.race([
    redis.quit().catch(() => undefined),
    new Promise<void>((resolve) => setTimeout(resolve, 2_000)),
  ])
  redis.disconnect()
  await pool.end().catch(() => undefined)
  await loggerHost.close().catch(() => undefined)
}

const workerEventOrigin = crypto.randomUUID()

try {
  worker = await assembleAgentWorker({
    pool,
    redis,
    config,
    now,
    metricsService,
    funnelService,
    trendingService,
    opsService,
    adminService,
    onEvent: (event) => {
      publishAgentEventToRedis(redis, config.agentStreamPrefix, event, workerEventOrigin, now)
    },
    logger,
  })
  logger.info(
    {
      mode: worker.mode.mode,
      hideAllowed: worker.mode.hideAllowed,
      concurrency: worker.concurrency,
      streamKey: worker.streamKey,
      groupName: worker.groupName,
      consumerName: worker.consumerName,
    },
    'Standalone agent worker started',
  )
} catch (err) {
  const errName = err instanceof Error ? err.name : 'UnknownError'
  const errCode =
    typeof err === 'object' && err !== null && 'code' in err && typeof (err as { code?: unknown }).code === 'string'
      ? (err as { code: string }).code
      : undefined
  const isResumableGuard = err instanceof Error && err.message.includes('未注册的图版本')
  const isConfigMissing =
    err instanceof Error &&
    (err.message.includes('GS_AGENT_RO_DATABASE_URL') || err.message.includes('GS_AGENT_AUTHOR_SALT'))
  logger.error(
    {
      stage: 'startup',
      errName,
      ...(errCode ? { errCode } : {}),
      reason: isResumableGuard
        ? 'unregistered_waiting_human'
        : isConfigMissing
          ? 'missing_agent_config'
          : 'bootstrap_failed',
    },
    'Standalone agent worker failed to start',
  )
  await cleanupResources()
  process.exit(1)
}

let shuttingDown = false
const shutdown = async (signal: string) => {
  if (shuttingDown) return
  shuttingDown = true
  logger.info({ signal }, 'Shutting down standalone agent worker')
  await cleanupResources()
  process.exit(0)
}

process.on('SIGINT', () => void shutdown('SIGINT'))
process.on('SIGTERM', () => void shutdown('SIGTERM'))
