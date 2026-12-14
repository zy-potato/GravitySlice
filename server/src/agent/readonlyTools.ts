/**
 * V-AgentReviewer 只读工具端口实现 `ReadonlyToolPort`（Stage 2 Step 4）。
 *
 * 真相源：
 *  - `/Users/zy/Personal/aegis-reviewer/docs/HOST-INTEGRATION.md` §3.1、§3.5
 *  - `/Users/zy/Personal/aegis-reviewer/src/runtime/tools.ts`（`ReadonlyToolPort` / `TOOL_SPECS`）
 *  - `server/migrations/0014_agent.sql`（5 个 `v_agent_*` 脱敏视图 + 只读角色 `gs_agent_ro`）
 *
 * 核心设计说明（docs/LEARNING.md §2）：
 * 1. 独立 `gs_agent_ro` 只读连接池与角色级护栏（收口 Step3 L-2）：
 *    - `createAgentReadonlyPool` 显式传入 `idleInTransactionSessionTimeoutMs: 0`，避免 `createPool`
 *      在建连握手参数中硬注入 30s 覆盖 `0014_agent.sql` 的 `ALTER ROLE gs_agent_ro` 策略；
 *    - 全部 3 个 UGC / 作者脱敏工具（`sample_public_content` / `get_report_target` / `get_author_compliance`）
 *      一律经 `roPool` + `BEGIN READ ONLY` + `set_config('app.agent_author_salt', $1, true)` 查询
 *      `v_agent_*` 视图，物理隔离业务表、私域表与坐标列。
 * 2. 聚合统计工具复用现有 service（零 UGC、零 PII）：
 *    - `get_overview` / `get_funnel` / `get_trending` / `get_ops_health` / `get_queue_stats`
 *      包装既有只读聚合服务并补充 Agent 健康指标与积压时长；
 *    - 返回值严格遵循 `HOST-INTEGRATION §3.5`（非白名单时间戳一律用 ISO 字符串；比率用 0–1 数值且键名带 Rate）。
 * 3. `AbortSignal` 穿透与连接池复用安全：
 *    - 每个 `v_agent_*` 查询经 `withAbortableTx` 注入事务级 `SET LOCAL app.agent_author_salt`，
 *      事务提交/回滚后自动失效；信号触发立即 `pg_cancel_backend` 并抛错，绝不返回假成功。
 */
import type { Pool } from 'pg'
import { PUBLIC_TARGET_TYPES, type ReadonlyToolPort } from 'aegis-reviewer'

type PublicTargetType = (typeof PUBLIC_TARGET_TYPES)[number]

import type { ServerConfig } from '../config'
import { createPool } from '../db/pool'
import type { RedisClient } from '../redis/client'
import type { AdminService } from '../services/admin.service'
import type { FunnelService } from '../services/funnel.service'
import type { MetricsService } from '../services/metrics.service'
import type { OpsService } from '../services/ops.service'
import { isUuid } from '../services/signal.shared'
import type { TrendingService } from '../services/trending.service'
import { readAgentHealthSnapshot } from './covering'
import { abortableReadQuery, assertNonEmptySalt, throwIfAborted, withAbortableTx } from './pgAbort'

const PUBLIC_TARGET_SET: ReadonlySet<string> = new Set(PUBLIC_TARGET_TYPES)

export interface CreateAgentReadonlyPoolOptions {
  max?: number
  idleTimeoutMillis?: number
  connectionTimeoutMillis?: number
}

/**
 * 创建 `gs_agent_ro` 独立只读连接池：
 * 显式传 `idleInTransactionSessionTimeoutMs: 0`，使 PG 完全遵循 `0014_agent.sql` 的角色级策略
 * （`default_transaction_read_only = on` / `statement_timeout = 15s` / `lock_timeout = 2s` / `idle_in_transaction_session_timeout = 30s`）。
 */
export function createAgentReadonlyPool(
  agentRoDatabaseUrl: string,
  options: CreateAgentReadonlyPoolOptions = {},
): Pool {
  if (!agentRoDatabaseUrl || agentRoDatabaseUrl.trim().length === 0) {
    throw new Error('GS_AGENT_RO_DATABASE_URL is required to create gs_agent_ro readonly pool')
  }
  return createPool(agentRoDatabaseUrl, {
    max: options.max ?? 4,
    idleTimeoutMillis: options.idleTimeoutMillis ?? 30_000,
    connectionTimeoutMillis: options.connectionTimeoutMillis ?? 10_000,
    keepAlive: true,
    idleInTransactionSessionTimeoutMs: 0,
  })
}

export interface ReadonlyToolPortDeps {
  /** 主服务只读聚合查询池（用于 `get_queue_stats` / `get_ops_health` Agent 统计） */
  pool: Pool
  /** `gs_agent_ro` 独立只读连接池（查询全部 5 个 `v_agent_*` 脱敏视图） */
  roPool: Pool
  redis: RedisClient
  config: ServerConfig
  now: () => number
  metricsService: Pick<MetricsService, 'getOverviewForDays'>
  funnelService: Pick<FunnelService, 'getSummary'>
  trendingService: Pick<TrendingService, 'getPublicTrendingForAgent'>
  opsService: Pick<OpsService, 'getHealthSnapshot'>
  adminService: Pick<AdminService, 'getStats'>
}

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString()
}

function ageSeconds(oldestIso: string | null, nowMs: number): number | null {
  if (!oldestIso) return null
  const ms = Date.parse(oldestIso)
  if (!Number.isFinite(ms)) return null
  return Math.max(0, Math.floor((nowMs - ms) / 1000))
}

function createPrivateScopeError(): Error & { code: string } {
  const err = new Error('AGENT_PRIVATE_SCOPE') as Error & { code: string }
  err.code = 'AGENT_PRIVATE_SCOPE'
  return err
}

export function createReadonlyToolPort(deps: ReadonlyToolPortDeps): ReadonlyToolPort {
  const {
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
  } = deps

  /** 在 `gs_agent_ro` 独立只读事务中注入 `SET LOCAL app.agent_author_salt` 并响应 `signal` 取消 */
  const withSalt = <T>(signal: AbortSignal, fn: Parameters<typeof withAbortableTx<T>>[2]): Promise<T> => {
    const salt = assertNonEmptySalt(config.agentAuthorSalt)
    return withAbortableTx(roPool, signal, fn, {
      readOnly: true,
      authorSalt: salt,
      cancelPool: roPool,
    })
  }

  return {
    async get_overview(params, signal) {
      throwIfAborted(signal)
      const res = await metricsService.getOverviewForDays(params.days)
      throwIfAborted(signal)
      return res
    },

    async get_funnel(params, signal) {
      throwIfAborted(signal)
      const summary = await funnelService.getSummary(params.days, {
        exactDays: true,
        ...(params.slice !== undefined ? { slice: params.slice } : {}),
      })
      throwIfAborted(signal)
      return {
        ...summary,
        ...(params.slice !== undefined ? { slice: params.slice } : {}),
      }
    },

    async get_trending(params, signal) {
      throwIfAborted(signal)
      const res = await trendingService.getPublicTrendingForAgent(params.limit)
      throwIfAborted(signal)
      return res
    },

    async get_ops_health(_params, signal) {
      throwIfAborted(signal)
      const [ops, agent] = await Promise.all([
        opsService.getHealthSnapshot(),
        readAgentHealthSnapshot({ pool, redis, config, now }, signal),
      ])
      throwIfAborted(signal)
      return {
        ...ops,
        agent,
      }
    },

    async get_queue_stats(_params, signal) {
      throwIfAborted(signal)
      const nowMs = now()
      const checkedAt = new Date(nowMs).toISOString()
      const [stats, backlogRes] = await Promise.all([
        adminService.getStats(),
        abortableReadQuery<{
          oldest_report: string | null
          pending_moderation: number
          oldest_moderation: string | null
          pending_proposals: number
          pending_high_proposals: number
          oldest_proposal: string | null
        }>(
          pool,
          signal,
          `SELECT
             (SELECT MIN(created_at)::text FROM public.reports WHERE status = 'open') AS oldest_report,
             (SELECT COUNT(*)::int FROM public.moderation_tasks WHERE status = 'pending') AS pending_moderation,
             (SELECT MIN(created_at)::text FROM public.moderation_tasks WHERE status = 'pending') AS oldest_moderation,
             (SELECT COUNT(*)::int FROM public.agent_proposals WHERE status = 'pending') AS pending_proposals,
             (SELECT COUNT(*)::int FROM public.agent_proposals WHERE status = 'pending' AND priority = 'high') AS pending_high_proposals,
             (SELECT MIN(created_at)::text FROM public.agent_proposals WHERE status = 'pending') AS oldest_proposal`,
          undefined,
          { statementTimeoutMs: 10_000 },
        ),
      ])
      throwIfAborted(signal)
      const row = backlogRes.rows[0]
      return {
        checkedAt,
        openReports: stats.openReports,
        openReportTargets: stats.openTargets,
        oldestOpenReportAgeSeconds: ageSeconds(row?.oldest_report ?? null, nowMs),
        pendingModerationTasks: Number(row?.pending_moderation ?? 0),
        oldestPendingModerationAgeSeconds: ageSeconds(row?.oldest_moderation ?? null, nowMs),
        pendingAgentProposals: Number(row?.pending_proposals ?? 0),
        pendingHighPriorityProposals: Number(row?.pending_high_proposals ?? 0),
        oldestPendingProposalAgeSeconds: ageSeconds(row?.oldest_proposal ?? null, nowMs),
        pendingAppeals: stats.pendingAppeals,
        activePenalties: stats.activePenalties,
        handledToday: stats.handledToday,
      }
    },

    async sample_public_content(params, signal) {
      return withSalt(signal, async (client) => {
        if (params.kind === 'post') {
          const res = await client.query<{
            id: string
            author_ref: string
            title: string | null
            text: string
            tags: string[]
            category: string
            slice: string | null
            like_count: number
            comment_count: number
            signal_count: number
            meet_count: number
            view_count: number
            edit_count: number
            auto_hidden: boolean
            created_at: Date | string
          }>(
            `SELECT id, author_ref, title, text, tags, category, slice,
                    like_count, comment_count, signal_count, meet_count, view_count,
                    edit_count, auto_hidden, created_at
               FROM public.v_agent_public_posts
              WHERE created_at >= $1::timestamptz
              ORDER BY created_at DESC, id DESC
              LIMIT $2`,
            [params.since, params.limit],
          )
          return {
            kind: 'post' as const,
            since: params.since,
            count: res.rows.length,
            items: res.rows.map((r) => ({
              id: r.id,
              authorRef: r.author_ref,
              title: r.title,
              text: r.text,
              tags: r.tags,
              category: r.category,
              slice: r.slice,
              likeCount: Number(r.like_count),
              commentCount: Number(r.comment_count),
              signalCount: Number(r.signal_count),
              meetCount: Number(r.meet_count),
              viewCount: Number(r.view_count),
              editCount: Number(r.edit_count),
              autoHidden: Boolean(r.auto_hidden),
              createdAt: toIso(r.created_at),
            })),
          }
        }

        const res = await client.query<{
          id: string
          author_ref: string
          note: string
          slice: string
          place_label: string
          status: string
          created_at: Date | string
          expires_at: Date | string
        }>(
          `SELECT id, author_ref, note, slice, place_label, status, created_at, expires_at
             FROM public.v_agent_public_signals
            WHERE created_at >= $1::timestamptz
            ORDER BY created_at DESC, id DESC
            LIMIT $2`,
          [params.since, params.limit],
        )
        return {
          kind: 'signal' as const,
          since: params.since,
          count: res.rows.length,
          items: res.rows.map((r) => ({
            id: r.id,
            authorRef: r.author_ref,
            note: r.note,
            slice: r.slice,
            placeLabel: r.place_label,
            status: r.status,
            createdAt: toIso(r.created_at),
            expiresAt: toIso(r.expires_at),
          })),
        }
      })
    },

    async get_report_target(params, signal) {
      throwIfAborted(signal)
      // 纵深防线：即便绕过 callTool 直接调用端口，仍物理拦截非公域 targetType（契约 §9.1）
      if (!PUBLIC_TARGET_SET.has(params.targetType)) {
        throw createPrivateScopeError()
      }
      const targetType = params.targetType as PublicTargetType
      if (!isUuid(params.targetId)) {
        return {
          found: false,
          targetType,
          targetId: params.targetId,
          reportCount: 0,
          reports: [],
        }
      }

      return withSalt(signal, async (client) => {
        const repRes = await client.query<{
          report_id: string
          author_ref: string
          target_title: string | null
          target_text: string
          report_reason: string
          report_status: string
          reported_at: Date | string
        }>(
          `SELECT report_id, author_ref, target_title, target_text,
                  report_reason, report_status, reported_at
             FROM public.v_agent_report_targets
            WHERE target_type = $1
              AND target_id = $2::uuid
            ORDER BY reported_at DESC, report_id DESC
            LIMIT 50`,
          [targetType, params.targetId],
        )

        if (repRes.rows.length > 0) {
          const head = repRes.rows[0]!
          return {
            found: true,
            targetType,
            targetId: params.targetId,
            authorRef: head.author_ref,
            title: head.target_title,
            text: head.target_text,
            reportCount: repRes.rows.length,
            reports: repRes.rows.map((r) => ({
              reportId: r.report_id,
              reason: r.report_reason,
              status: r.report_status,
              reportedAt: toIso(r.reported_at),
            })),
          }
        }

        // 无举报记录时仍经 gs_agent_ro 查对应公开脱敏视图，支持管理员在 ask 中直接查指定公开目标
        if (targetType === 'post') {
          const pRes = await client.query<{ author_ref: string; title: string | null; text: string }>(
            `SELECT author_ref, title, text FROM public.v_agent_public_posts WHERE id = $1::uuid LIMIT 1`,
            [params.targetId],
          )
          const row = pRes.rows[0]
          if (!row) return { found: false, targetType, targetId: params.targetId, reportCount: 0, reports: [] }
          return {
            found: true,
            targetType,
            targetId: params.targetId,
            authorRef: row.author_ref,
            title: row.title,
            text: row.text,
            reportCount: 0,
            reports: [],
          }
        }

        if (targetType === 'comment') {
          const cRes = await client.query<{ author_ref: string; text: string }>(
            `SELECT author_ref, text FROM public.v_agent_public_comments WHERE id = $1::uuid LIMIT 1`,
            [params.targetId],
          )
          const row = cRes.rows[0]
          if (!row) return { found: false, targetType, targetId: params.targetId, reportCount: 0, reports: [] }
          return {
            found: true,
            targetType,
            targetId: params.targetId,
            authorRef: row.author_ref,
            title: null,
            text: row.text,
            reportCount: 0,
            reports: [],
          }
        }

        const sRes = await client.query<{ author_ref: string; place_label: string; note: string }>(
          `SELECT author_ref, place_label, note FROM public.v_agent_public_signals WHERE id = $1::uuid LIMIT 1`,
          [params.targetId],
        )
        const row = sRes.rows[0]
        if (!row) return { found: false, targetType, targetId: params.targetId, reportCount: 0, reports: [] }
        return {
          found: true,
          targetType,
          targetId: params.targetId,
          authorRef: row.author_ref,
          title: row.place_label,
          text: row.note,
          reportCount: 0,
          reports: [],
        }
      })
    },

    async get_author_compliance(params, signal) {
      return withSalt(signal, async (client) => {
        const res = await client.query<{
          author_ref: string
          account_age_days: number
          account_age_hours: number
          upheld_reports_30d: number
          rejected_content_30d: number
        }>(
          `SELECT author_ref, account_age_days, account_age_hours, upheld_reports_30d, rejected_content_30d
             FROM public.v_agent_author_compliance
            WHERE author_ref = $1
            LIMIT 1`,
          [params.authorRef],
        )
        const row = res.rows[0]
        if (!row) {
          return { found: false, authorRef: params.authorRef }
        }
        return {
          found: true,
          authorRef: row.author_ref,
          accountAgeDays: Number(row.account_age_days),
          accountAgeHours: Number(row.account_age_hours),
          upheldReports30d: Number(row.upheld_reports_30d),
          rejectedContent30d: Number(row.rejected_content_30d),
        }
      })
    },
  }
}
