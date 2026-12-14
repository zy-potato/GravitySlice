/**
 * Agent 接管健康门控 `agentCovering()` 与运维健康快照（契约 v1.3.17 §5.1、§7.4、§10）。
 *
 * 设计说明（docs/LEARNING.md §2）：
 * 1. `agentCovering()` 三个必要条件全部成立才返回 true（fail-closed）：
 *    ① `GS_AGENT_AUDIT_MODE ∈ {'propose', 'enforce'}`（`off` / `shadow` 立即返回 false，零 Redis/PG 开销）；
 *    ② worker 心跳键 `${agentStreamPrefix}:heartbeat` 存在且距今不超过 `GS_AGENT_HEARTBEAT_STALE_S`（读不到视为超期）；
 *    ③ 最老的未审公开内容（含 `auto_hidden = true`，按当前 `contentVersion` 尚无 `done`/`waiting_human`/`failed` 运行）
 *       积压时长不超过 `GS_AGENT_MAX_LAG_S`。
 * 2. 为什么未审 lag 不按 `auto_hidden` 过滤（HOST-INTEGRATION §4.2）：
 *    - 若内容因举报或图片机审被隐藏，仍须完成文本审单并纳入积压统计，防止隐藏队列成为滞留盲区；
 *    - 可选 `${agentStreamPrefix}:enabled_since` 锚定开启 Agent 后的时间边界，避免启用前的历史存量内容永久拉高 lag。
 * 3. 与本地 `SUSPECT_PATTERNS` 分工：
 *    - `agentCovering()` 为 true 时，公开域（post / comment / signal）跳过 `ad_contact` / `external_promo` 自动隐藏，
 *      消除与 Q4 个人留号口径的冲突；为 false 时自动退回本地 `SUSPECT_PATTERNS` 兜底并发出告警日志。
 */
import type { FastifyBaseLogger } from 'fastify'
import type { Pool } from 'pg'

import type { AgentAuditMode, ServerConfig } from '../config'
import type { RedisClient } from '../redis/client'
import { abortableReadQuery, throwIfAborted } from './pgAbort'

export interface AgentHealthSnapshot {
  mode: AgentAuditMode
  autoHide: boolean
  heartbeatAlive: boolean
  heartbeatAgeSeconds: number | null
  oldestUnauditedLagSeconds: number | null
  covering: boolean
  breakerState: 'closed' | 'tripped'
  tokens24h: {
    total: number
    byGraph: Record<string, { runs: number; tokens: number }>
  }
}

export interface AgentCoveringDeps {
  pool: Pool
  redis: RedisClient
  config: ServerConfig
  now: () => number
  logger?: FastifyBaseLogger
  /** 告警节流周期（ms，默认 5 分钟），防止不健康期间每条发帖刷屏 */
  warnIntervalMs?: number
  /** 热路径短缓存 TTL（ms，默认 0；应用层传 5_000 避免每次发帖同步三表探测，按 now() 过期） */
  cacheTtlMs?: number
  /** 发布热路径未审 lag 查询语句超时上限（ms，默认 2_000，防止慢查询拖死发帖链路） */
  probeTimeoutMs?: number
}

export function agentHeartbeatKey(prefix: string): string {
  return `${prefix}:heartbeat`
}

export function agentEnabledSinceKey(prefix: string): string {
  return `${prefix}:enabled_since`
}

function parseTimestampMs(raw: string | null): number | null {
  if (!raw) return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  if (/^\d+$/.test(trimmed)) {
    const num = Number(trimmed)
    if (!Number.isFinite(num) || num <= 0) return null
    // 兼容秒级（10 位）与毫秒级（13 位）时间戳
    return num < 1e12 ? num * 1000 : num
  }
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as { ts?: unknown; updatedAt?: unknown }
      if (typeof parsed.ts === 'number' && Number.isFinite(parsed.ts)) {
        return parsed.ts < 1e12 ? parsed.ts * 1000 : parsed.ts
      }
      if (typeof parsed.updatedAt === 'string') {
        const ms = Date.parse(parsed.updatedAt)
        return Number.isFinite(ms) ? ms : null
      }
    } catch {
      return null
    }
  }
  const isoMs = Date.parse(trimmed)
  return Number.isFinite(isoMs) ? isoMs : null
}

function parseHeartbeatPayload(raw: string | null): { tsMs: number | null; mode: AgentAuditMode | null } {
  const tsMs = parseTimestampMs(raw)
  if (!raw) return { tsMs: null, mode: null }
  const trimmed = raw.trim()
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as { mode?: unknown }
      if (
        parsed.mode === 'off' ||
        parsed.mode === 'shadow' ||
        parsed.mode === 'propose' ||
        parsed.mode === 'enforce'
      ) {
        return { tsMs, mode: parsed.mode }
      }
    } catch {
      return { tsMs, mode: null }
    }
  }
  return { tsMs, mode: null }
}

/** 查询最老一条未审公开内容（含 auto_hidden）的创建/编辑时刻，走 idx_agent_runs_target 部分索引 */
async function queryOldestUnauditedIso(
  pool: Pool,
  nowIso: string,
  sinceIso: string | null,
  options: { signal?: AbortSignal; statementTimeoutMs?: number } = {},
): Promise<string | null> {
  const sql = `
    SELECT MIN(ts)::text AS oldest_ts
    FROM (
      SELECT MIN(COALESCE(p.edited_at, p.created_at)) AS ts
        FROM public.posts p
       WHERE p.is_demo = false
         AND ($2::timestamptz IS NULL OR COALESCE(p.edited_at, p.created_at) >= $2::timestamptz)
         AND NOT EXISTS (
           SELECT 1 FROM public.agent_runs ar
            WHERE ar.target_type = 'post'
              AND ar.target_id = p.id::text
              AND ar.content_version = p.edit_count
              AND ar.status IN ('done', 'waiting_human', 'failed')
         )
      UNION ALL
      SELECT MIN(c.created_at) AS ts
        FROM public.post_comments c
        JOIN public.posts p ON p.id = c.post_id
       WHERE p.is_demo = false
         AND ($2::timestamptz IS NULL OR c.created_at >= $2::timestamptz)
         AND NOT EXISTS (
           SELECT 1 FROM public.agent_runs ar
            WHERE ar.target_type = 'comment'
              AND ar.target_id = c.id::text
              AND ar.content_version = 0
              AND ar.status IN ('done', 'waiting_human', 'failed')
         )
      UNION ALL
      SELECT MIN(s.created_at) AS ts
        FROM public.signals s
       WHERE s.is_demo = false
         AND s.status = 'active'
         AND s.expires_at > $1::timestamptz
         AND ($2::timestamptz IS NULL OR s.created_at >= $2::timestamptz)
         AND NOT EXISTS (
           SELECT 1 FROM public.agent_runs ar
            WHERE ar.target_type = 'signal'
              AND ar.target_id = s.id::text
              AND ar.content_version = 0
              AND ar.status IN ('done', 'waiting_human', 'failed')
         )
    ) t
    WHERE ts IS NOT NULL
  `
  const timeoutMs = options.statementTimeoutMs ?? 10_000
  const effectiveSignal = options.signal ?? AbortSignal.timeout(timeoutMs)
  const res = await abortableReadQuery<{ oldest_ts: string | null }>(pool, effectiveSignal, sql, [nowIso, sinceIso], {
    statementTimeoutMs: timeoutMs,
  })
  return res.rows[0]?.oldest_ts ?? null
}

/** 计算 Agent 心跳、未审积压、熔断状态与近 24h token 用量（供 `get_ops_health` 与 `agentCovering()` 复用） */
export async function readAgentHealthSnapshot(
  deps: Pick<AgentCoveringDeps, 'pool' | 'redis' | 'config' | 'now'>,
  signal?: AbortSignal,
): Promise<AgentHealthSnapshot> {
  throwIfAborted(signal)
  const { pool, redis, config, now } = deps
  const nowMs = now()
  const nowIso = new Date(nowMs).toISOString()
  const since24hIso = new Date(nowMs - 24 * 60 * 60_000).toISOString()

  let hbRaw: string | null
  let enabledSinceRaw: string | null
  try {
    ;[hbRaw, enabledSinceRaw] = await Promise.all([
      redis.get(agentHeartbeatKey(config.agentStreamPrefix)),
      redis.get(agentEnabledSinceKey(config.agentStreamPrefix)),
    ])
  } catch {
    hbRaw = null
    enabledSinceRaw = null
  }
  throwIfAborted(signal)

  const { tsMs: hbMs, mode: hbMode } = parseHeartbeatPayload(hbRaw)
  const heartbeatAgeSeconds =
    hbMs !== null ? Math.max(0, Math.floor((nowMs - hbMs) / 1000)) : null
  const heartbeatAlive =
    heartbeatAgeSeconds !== null && heartbeatAgeSeconds <= config.agentHeartbeatStaleS
  // 若心跳明确报告 worker 已启动降级为 shadow/off，则判定未处于有效接管状态（fail-closed）
  const workerModeCovering = hbMode === null || hbMode === 'propose' || hbMode === 'enforce'

  const enabledSinceMs = parseTimestampMs(enabledSinceRaw)
  const sinceIso = enabledSinceMs !== null ? new Date(enabledSinceMs).toISOString() : null

  let oldestUnauditedLagSeconds: number | null = null
  let lagCheckOk: boolean
  try {
    const oldestIso = await queryOldestUnauditedIso(pool, nowIso, sinceIso, {
      ...(signal ? { signal } : {}),
      statementTimeoutMs: 10_000,
    })
    if (oldestIso) {
      const oldestMs = Date.parse(oldestIso)
      if (Number.isFinite(oldestMs)) {
        oldestUnauditedLagSeconds = Math.max(0, Math.floor((nowMs - oldestMs) / 1000))
      }
    }
    lagCheckOk = true
  } catch (err) {
    if (signal?.aborted) throw err
    lagCheckOk = false
  }
  throwIfAborted(signal)

  let breakerState: 'closed' | 'tripped' = 'closed'
  const byGraph: Record<string, { runs: number; tokens: number }> = {}
  let totalTokens = 0

  try {
    const breakerSql = `
      SELECT kind FROM public.agent_breaker_events
       WHERE kind IN ('trip', 'reset')
       ORDER BY created_at DESC, id DESC
       LIMIT 1
    `
    const tokenSql = `
      SELECT graph,
             COUNT(*)::int AS runs,
             COALESCE(SUM(
               COALESCE((tokens->>'jevInputTokens')::bigint, 0) +
               COALESCE((tokens->>'jevOutputTokens')::bigint, 0) +
               COALESCE((tokens->>'l2PromptTokens')::bigint, 0) +
               COALESCE((tokens->>'l2CompletionTokens')::bigint, 0) +
               COALESCE((tokens->>'promptTokens')::bigint, 0) +
               COALESCE((tokens->>'completionTokens')::bigint, 0)
             ), 0)::bigint AS tokens
        FROM public.agent_runs
       WHERE created_at >= $1::timestamptz
       GROUP BY graph
       ORDER BY graph ASC
    `
    const [bRes, tRes] = signal
      ? await Promise.all([
          abortableReadQuery<{ kind: string }>(pool, signal, breakerSql, undefined, { statementTimeoutMs: 10_000 }),
          abortableReadQuery<{ graph: string; runs: number; tokens: string }>(pool, signal, tokenSql, [since24hIso], {
            statementTimeoutMs: 10_000,
          }),
        ])
      : await Promise.all([
          pool.query<{ kind: string }>(breakerSql),
          pool.query<{ graph: string; runs: number; tokens: string }>(tokenSql, [since24hIso]),
        ])
    if (bRes.rows[0]?.kind === 'trip') breakerState = 'tripped'
    for (const row of tRes.rows) {
      const n = Number(row.tokens ?? 0)
      byGraph[row.graph] = { runs: Number(row.runs ?? 0), tokens: n }
      totalTokens += n
    }
  } catch (err) {
    if (signal?.aborted) throw err
  }

  const modeActive = config.agentAuditMode === 'propose' || config.agentAuditMode === 'enforce'
  const lagHealthy =
    lagCheckOk &&
    (oldestUnauditedLagSeconds === null || oldestUnauditedLagSeconds <= config.agentMaxLagS)
  const covering = modeActive && heartbeatAlive && workerModeCovering && lagHealthy

  return {
    mode: config.agentAuditMode,
    autoHide: config.agentAutoHide,
    heartbeatAlive,
    heartbeatAgeSeconds,
    oldestUnauditedLagSeconds,
    covering,
    breakerState,
    tokens24h: {
      total: totalTokens,
      byGraph,
    },
  }
}

/**
 * 构造发布链路专用的 `agentCovering()` 判定函数（契约 §5.1）：
 * - `off` / `shadow` 模式零 I/O 直接返回 false；
 * - `propose` / `enforce` 下心跳超期或未审 lag 超阈值时返回 false，并按节流周期记录降级告警。
 */
export function createAgentCoveringChecker(deps: AgentCoveringDeps): () => Promise<boolean> {
  const { pool, redis, config, now, logger } = deps
  const warnIntervalMs = deps.warnIntervalMs ?? 5 * 60_000
  const cacheTtlMs = deps.cacheTtlMs ?? 0
  const probeTimeoutMs = deps.probeTimeoutMs ?? 2_000
  let lastWarnAt = -Infinity
  let cached: { value: boolean; at: number } | null = null

  return async function isAgentCovering(): Promise<boolean> {
    if (config.agentAuditMode !== 'propose' && config.agentAuditMode !== 'enforce') {
      return false
    }
    const nowMs = now()
    if (cacheTtlMs > 0 && cached !== null && nowMs >= cached.at && nowMs - cached.at < cacheTtlMs) {
      return cached.value
    }
    const nowIso = new Date(nowMs).toISOString()

    try {
      const [hbRaw, enabledSinceRaw] = await Promise.all([
        redis.get(agentHeartbeatKey(config.agentStreamPrefix)),
        redis.get(agentEnabledSinceKey(config.agentStreamPrefix)),
      ])
      const { tsMs: hbMs, mode: hbMode } = parseHeartbeatPayload(hbRaw)
      const hbAgeS = hbMs !== null ? Math.max(0, Math.floor((nowMs - hbMs) / 1000)) : null
      if (hbMode !== null && hbMode !== 'propose' && hbMode !== 'enforce') {
        if (nowMs - lastWarnAt >= warnIntervalMs) {
          lastWarnAt = nowMs
          logger?.warn(
            { configuredMode: config.agentAuditMode, workerMode: hbMode },
            'Agent covering unhealthy: worker downgraded out of propose/enforce, falling back to local suspect patterns',
          )
        }
        if (cacheTtlMs > 0) cached = { value: false, at: nowMs }
        return false
      }
      if (hbAgeS === null || hbAgeS > config.agentHeartbeatStaleS) {
        if (nowMs - lastWarnAt >= warnIntervalMs) {
          lastWarnAt = nowMs
          logger?.warn(
            { mode: config.agentAuditMode, heartbeatAgeSeconds: hbAgeS, staleThresholdS: config.agentHeartbeatStaleS },
            'Agent covering unhealthy: heartbeat stale or missing, falling back to local suspect patterns',
          )
        }
        if (cacheTtlMs > 0) cached = { value: false, at: nowMs }
        return false
      }

      const enabledSinceMs = parseTimestampMs(enabledSinceRaw)
      const sinceIso = enabledSinceMs !== null ? new Date(enabledSinceMs).toISOString() : null
      const oldestIso = await queryOldestUnauditedIso(pool, nowIso, sinceIso, {
        statementTimeoutMs: probeTimeoutMs,
      })
      if (oldestIso) {
        const oldestMs = Date.parse(oldestIso)
        const lagS = Number.isFinite(oldestMs) ? Math.max(0, Math.floor((nowMs - oldestMs) / 1000)) : null
        if (lagS !== null && lagS > config.agentMaxLagS) {
          if (nowMs - lastWarnAt >= warnIntervalMs) {
            lastWarnAt = nowMs
            logger?.warn(
              { mode: config.agentAuditMode, lagSeconds: lagS, maxLagS: config.agentMaxLagS },
              'Agent covering unhealthy: unaudited lag exceeded threshold, falling back to local suspect patterns',
            )
          }
          if (cacheTtlMs > 0) cached = { value: false, at: nowMs }
          return false
        }
      }
      if (cacheTtlMs > 0) cached = { value: true, at: nowMs }
      return true
    } catch {
      if (nowMs - lastWarnAt >= warnIntervalMs) {
        lastWarnAt = nowMs
        logger?.warn(
          { mode: config.agentAuditMode },
          'Agent covering health probe failed, falling back to local suspect patterns',
        )
      }
      if (cacheTtlMs > 0) cached = { value: false, at: nowMs }
      return false
    }
  }
}
