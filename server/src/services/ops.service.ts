/**
 * 管理后台可观测性与运维健康快照服务（V1.3-2，docs/data/v1.3-2-ops-curation.md §3）。
 * 聚合 DB/Redis 状态、视频转码 Redis Stream 队列长度与心跳、待审队列计数及内网 C++ 实时网关在线连接数。
 */
import type { Pool } from 'pg'

import type { ServerConfig } from '../config'
import { parseSentryDsn } from '../observability/sentry'
import type { RedisClient } from '../redis/client'

export interface OpsHealthSnapshot {
  ok: boolean
  checkedAt: string
  db: 'ok' | 'error'
  redis: 'ok' | 'error'
  s3Mode: 'path-style' | 'virtual-hosted'
  cdnEnabled: boolean
  moderationProvider: 'local' | 'aliyun' | 'tencent'
  sentryEnabled: boolean
  llmEnabled: boolean
  videoQueue: {
    jobsLen: number
    resultsLen: number
    pendingCount: number
    workerAlive: boolean
  }
  realtime: {
    activeConnections: number | null
  }
  queues: {
    pendingReports: number
    pendingAppeals: number
    pendingModeration: number
  }
}

export function createOpsService(deps: {
  pool: Pool
  redis: RedisClient
  config: ServerConfig
  fetchImpl?: typeof fetch
  now: () => number
}) {
  const { pool, redis, config, now } = deps
  const fetchFn = deps.fetchImpl ?? fetch

  return {
    async getHealthSnapshot(): Promise<OpsHealthSnapshot> {
      const checkedAt = new Date(now()).toISOString()
      let dbOk: boolean
      let redisOk: boolean
      let pendingReports = 0
      let pendingAppeals = 0
      let pendingModeration = 0

      try {
        const res = await pool.query<{ r: string; a: string; m: string }>(
          `SELECT
             (SELECT COUNT(DISTINCT (target_type, target_id))::text FROM reports WHERE status = 'open') AS r,
             (SELECT COUNT(*)::text FROM admin_appeals WHERE status = 'pending') AS a,
             (SELECT COUNT(*)::text FROM moderation_tasks WHERE status = 'pending') AS m`,
        )
        dbOk = true
        pendingReports = Number(res.rows[0]?.r ?? 0)
        pendingAppeals = Number(res.rows[0]?.a ?? 0)
        pendingModeration = Number(res.rows[0]?.m ?? 0)
      } catch {
        dbOk = false
      }

      let jobsLen = 0
      let resultsLen = 0
      let pendingCount = 0
      let workerAlive = false
      try {
        const pong = await redis.ping()
        redisOk = pong === 'PONG'
        const jobsKey = `${config.vidStreamPrefix}:jobs`
        const resultsKey = `${config.vidStreamPrefix}:results`
        const hbKey = `${config.vidStreamPrefix}:worker:hb`
        const [jLen, rLen, hb] = await Promise.all([
          redis.xlen(jobsKey).catch(() => 0),
          redis.xlen(resultsKey).catch(() => 0),
          redis.get(hbKey).catch(() => null),
        ])
        jobsLen = Number(jLen) || 0
        resultsLen = Number(rLen) || 0
        workerAlive = Boolean(hb)
        try {
          const pending = (await redis.call('XPENDING', jobsKey, 'vid-workers')) as unknown[]
          if (Array.isArray(pending) && typeof pending[0] === 'number') {
            pendingCount = pending[0]
          }
        } catch {
          pendingCount = 0
        }
      } catch {
        redisOk = false
      }

      let activeConnections: number | null = null
      if (config.realtimeInternalMetricsUrl) {
        try {
          const res = await fetchFn(config.realtimeInternalMetricsUrl, {
            method: 'GET',
            signal: AbortSignal.timeout(1200),
          })
          if (res.ok) {
            const text = await res.text()
            const m = text.match(/^gs_rt_active_connections\s+(\d+)/m)
            if (m && m[1]) activeConnections = Number(m[1])
          }
        } catch {
          activeConnections = null
        }
      }

      return {
        ok: dbOk && redisOk,
        checkedAt,
        db: dbOk ? 'ok' : 'error',
        redis: redisOk ? 'ok' : 'error',
        s3Mode: config.s3ForcePathStyle ? 'path-style' : 'virtual-hosted',
        cdnEnabled: Boolean(config.s3CdnBaseUrl),
        moderationProvider:
          config.moderationProvider !== 'local' && config.moderationAccessKey && config.moderationSecretKey
            ? config.moderationProvider
            : 'local',
        sentryEnabled: parseSentryDsn(config.sentryDsn) !== null,
        llmEnabled: Boolean(config.llmApiKey),
        videoQueue: { jobsLen, resultsLen, pendingCount, workerAlive },
        realtime: { activeConnections },
        queues: { pendingReports, pendingAppeals, pendingModeration },
      }
    },
  }
}

export type OpsService = ReturnType<typeof createOpsService>
