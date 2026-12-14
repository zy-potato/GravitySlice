/**
 * V-AgentReviewer 宿主 Worker 装配层（供 `app.ts` 随 API 启动与 `agent-worker.ts` 独立进程共享）。
 *
 * 设计要点（docs/LEARNING.md §2）：
 * - 统一管理 `gs_agent_ro` 独立只读池与 `cancelPool`（独立 2 槽取消池，收口 Step3 L-2 避免主池打满时
 *   `pg_cancel_backend` 看门狗排队），并在启动异常（如 `assertResumable()` 拒绝）或 `stop()` 时成对回收资源；
 * - 保证随 `api` 进程内嵌启动与独立进程启动走完全一致的 `HOST-INTEGRATION §5` 初始化顺序。
 */
import type { FastifyBaseLogger } from 'fastify'
import type { Pool } from 'pg'
import type { DecisionClient, ReviewClient, RunEvent } from 'aegis-reviewer'

import type { ServerConfig } from '../config'
import { createPool } from '../db/pool'
import type { RedisClient } from '../redis/client'
import type { AdminService } from '../services/admin.service'
import type { FunnelService } from '../services/funnel.service'
import type { MetricsService } from '../services/metrics.service'
import type { OpsService } from '../services/ops.service'
import type { TrendingService } from '../services/trending.service'
import { createAuditHost } from './auditHost'
import {
  startAgentWorker,
  type AgentAlertMeta,
  type AgentWorkerHandle,
  type StartAgentWorkerOptions,
} from './auditWorker'
import { createAskHost, createBriefHost } from './briefAskHost'
import { assertNonEmptySalt } from './pgAbort'
import { PgRunStore } from './pgRunStore'
import { createAgentReadonlyPool, createReadonlyToolPort } from './readonlyTools'

export interface AssembleAgentWorkerDeps {
  pool: Pool
  redis: RedisClient
  config: ServerConfig
  now: () => number
  metricsService: Pick<MetricsService, 'getOverviewForDays'>
  funnelService: Pick<FunnelService, 'getSummary'>
  trendingService: Pick<TrendingService, 'getPublicTrendingForAgent'>
  opsService: Pick<OpsService, 'getHealthSnapshot'>
  adminService: Pick<AdminService, 'getStats'>
  l1?: DecisionClient
  l2?: ReviewClient
  env?: NodeJS.ProcessEnv
  leaseMs?: number
  claimIdleMs?: number
  blockMs?: number
  reclaimIntervalMs?: number
  concurrency?: number
  heartbeatIntervalMs?: number
  sweepIntervalMs?: number
  sweepBatchLimit?: number
  alertWindowMs?: number
  groupName?: string
  consumerName?: string
  autoStartLoop?: boolean
  onAlert?: (message: string, meta: AgentAlertMeta) => void
  onEvent?: (event: RunEvent) => void
  logger?: Pick<FastifyBaseLogger, 'info' | 'warn' | 'error'>
}

export async function assembleAgentWorker(deps: AssembleAgentWorkerDeps): Promise<AgentWorkerHandle> {
  const {
    pool,
    redis,
    config,
    now,
    metricsService,
    funnelService,
    trendingService,
    opsService,
    adminService,
    logger,
  } = deps

  // 启动即 fail-closed 校验只读池与脱敏盐，避免运行期每条消息才报错
  assertNonEmptySalt(config.agentAuthorSalt)
  const roPool = createAgentReadonlyPool(config.agentRoDatabaseUrl)
  // 独立 2 槽取消池，供 PgRunStore.commit 的 pg_cancel_backend 看门狗使用（收口 Step3 L-2）
  const cancelPool = createPool(config.databaseUrl, {
    max: 2,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    keepAlive: true,
    idleInTransactionSessionTimeoutMs: 0,
  })

  try {
    const store = new PgRunStore(pool, {
      cancelPool,
      ...(deps.leaseMs !== undefined ? { leaseMs: deps.leaseMs } : {}),
    })
    const tools = createReadonlyToolPort({
      pool,
      roPool,
      redis,
      config,
      now,
      metricsService,
      funnelService,
      trendingService,
      opsService,
      adminService,
    })
    const auditHost = createAuditHost({ roPool, config, now, logger: logger as FastifyBaseLogger | undefined })
    const briefHost = createBriefHost({ tools, now })
    const askHost = createAskHost({ tools, now })

    const startOpts: StartAgentWorkerOptions = {
      pool,
      store,
      redis,
      config,
      hosts: {
        audit: auditHost,
        brief: briefHost,
        ask: askHost,
      },
      now,
      l1: deps.l1,
      l2: deps.l2,
      env: deps.env,
      leaseMs: deps.leaseMs,
      claimIdleMs: deps.claimIdleMs,
      blockMs: deps.blockMs,
      reclaimIntervalMs: deps.reclaimIntervalMs,
      concurrency: deps.concurrency,
      heartbeatIntervalMs: deps.heartbeatIntervalMs,
      sweepIntervalMs: deps.sweepIntervalMs,
      sweepBatchLimit: deps.sweepBatchLimit,
      alertWindowMs: deps.alertWindowMs,
      groupName: deps.groupName,
      consumerName: deps.consumerName,
      autoStartLoop: deps.autoStartLoop,
      onAlert: deps.onAlert,
      onEvent: deps.onEvent,
      logger,
    }

    const handle = await startAgentWorker(startOpts)
    let closed = false
    return {
      ...handle,
      async stop() {
        if (closed) return
        closed = true
        try {
          await handle.stop()
        } finally {
          await Promise.allSettled([roPool.end(), cancelPool.end()])
        }
      },
    }
  } catch (err) {
    await Promise.allSettled([roPool.end(), cancelPool.end()])
    throw err
  }
}
