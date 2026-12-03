/**
 * V1.2-7 管理后台核心服务（docs/data/v1.2-7-admin.md）。
 *
 * 设计说明（LEARNING §2）：
 * 1. 隐私红线（SQL 级隔离）：所有查询显式列举安全字段，绝不 SELECT signals.lat_grid/lng_grid/geom、
 *    users.password_hash 或 user_auth_identities.identifier_hash/identifier_enc；
 *    dm_message / meet_message 举报详情严格限定单条消息且每次读取写入 view_report_target 审计日志，不拉取上下文；
 *    受控媒体读取 GET /api/admin/media/:source/:id 必须二次核验该媒体被现存 reports 行引用，阻断任意私域媒体遍历。
 * 2. 并发与锁序：涉及处罚/申诉/处置的写事务严格遵守 0004 全局锁序（users FOR UPDATE 最先），
 *    在事务内先 lazyExpirePenalties 再依赖部分唯一索引 idx_admin_penalties_active_user 防并发双开；
 *    封禁踢线与 Redis gs:ban:<uid> 写入全部挂在 onCommit 钩子上，COMMIT 成功才外发、ROLLBACK 自动丢弃。
 * 3. 键集分页与队列热集：举报队列按 (target_type, target_id) 聚合且仅扫 status='open' 部分索引，
 *    配合 HMAC 签名游标 (min(created_at), target_type, target_id) 消除深翻 OFFSET 扫描与并发处置漂移。
 */
import crypto from 'node:crypto'
import type { Pool, PoolClient } from 'pg'
import { DataError } from '@/data/errors'
import { isValidInviteCodeFormat, normalizeInviteCode } from '@/lib/invite'
import { isValidSliceId, normalizeSliceId } from '@/lib/sliceId'

import type { ServerConfig } from '../config'
import { onCommit, withTransaction } from '../db/pool'
import type { RedisClient } from '../redis/client'
import { hmacSha256Hex } from '../security/crypto'
import { revokeUserSessions } from '../security/session'
import type { S3Storage } from '../storage/s3'
import { emitSystemNotification } from './notification.shared'
import { signCursor, verifyCursor } from './plaza.shared'
import {
  consumeRateBucket,
  isUuid,
  sliceNameOf,
  toIso,
  toIsoRequired,
  type Queryable,
} from './signal.shared'

export const ADMIN_REPORT_TARGET_TYPES = [
  'signal',
  'visitor',
  'post',
  'comment',
  'dm_message',
  'meet_message',
] as const
export type AdminReportTargetType = (typeof ADMIN_REPORT_TARGET_TYPES)[number]

export const ADMIN_MEDIA_SOURCES = [
  'post-image',
  'post-video',
  'post-poster',
  'chat-image',
  'chat-video',
  'chat-poster',
] as const
export type AdminMediaSource = (typeof ADMIN_MEDIA_SOURCES)[number]

export type PenaltyKind = 'mute' | 'ban'
export type PenaltyLevel = 1 | 2 | 3 | 4
export type PenaltyStatus = 'active' | 'lifted' | 'expired'
export type ReportDecision = 'dismiss' | 'remove' | 'penalty'
export type AppealStatus = 'pending' | 'approved' | 'rejected'

const PENALTY_DURATION_MS: Record<PenaltyLevel, number | null> = {
  1: 24 * 60 * 60_000,
  2: 7 * 24 * 60 * 60_000,
  3: 30 * 24 * 60 * 60_000,
  4: null,
}

const APPEAL_IP_WINDOW_MS = 24 * 60 * 60_000
const APPEAL_IP_LIMIT = 3

const AUDIT_META_ALLOWED_KEYS = new Set([
  'operator',
  'decision',
  'kind',
  'level',
  'penaltyId',
  'appealId',
  'targetType',
  'targetId',
  'revoked',
  'reportCount',
  'hidden',
  'sourceReportId',
  'announcementId',
  'inviteCode',
  'inviteCount',
  'maxUses',
  'resetFields',
])

const API_AVATAR_REF = /^\/api\/post-images\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i
const INVITE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'

export interface AdminAnnouncementView {
  id: string
  title: string
  body: string
  startsAt: string
  endsAt: string | null
  active: boolean
  createdBy: string
  createdAt: string
  updatedAt: string
}

export interface AdminInviteCodeView {
  code: string
  label: string
  maxUses: number
  usedCount: number
  expiresAt: string | null
  disabled: boolean
  createdBy: string
  createdAt: string
}

export interface AdminStatsView {
  openReports: number
  openTargets: number
  pendingAppeals: number
  activePenalties: number
  handledToday: number
}

export interface AdminPenaltyView {
  id: string
  userId: string
  userName?: string
  userSliceId?: string | null
  kind: PenaltyKind
  level: PenaltyLevel
  reason: string
  sourceReportId: string | null
  status: PenaltyStatus
  startsAt: string
  endsAt: string | null
  liftedAt: string | null
  liftReason: string | null
  operator: string
  createdAt: string
  updatedAt: string
}

export interface AdminReportGroupItem {
  targetType: AdminReportTargetType
  targetId: string
  reportCount: number
  reasons: string[]
  firstAt: string
  lastAt: string
  preview: string
}

export interface AdminMediaItem {
  kind: 'image' | 'video' | 'sticker'
  url: string
  thumbUrl?: string
  posterUrl?: string
  stickerId?: string
  width?: number
  height?: number
  durationMs?: number
}

export interface AdminReportDetailView {
  targetType: AdminReportTargetType
  targetId: string
  targetUserId: string | null
  target: Record<string, unknown> | null
  media: AdminMediaItem[]
  reporters: Array<{
    userId: string
    name: string
    sliceId: string | null
    reason: string
    createdAt: string
  }>
  reports: Array<{
    id: string
    reporterId: string
    reason: string
    status: 'open' | 'actioned' | 'dismissed'
    handledAt: string | null
    handledAction: string | null
    penaltyId: string | null
    createdAt: string
  }>
  activePenalty: AdminPenaltyView | null
}

export interface AdminUserDetailView {
  user: {
    id: string
    name: string
    sliceId: string | null
    isRegistered: boolean
    status: 'guest' | 'active' | 'pending_deletion'
    createdAt: string
    maskedIdentities: Array<{
      id: string
      provider: string
      maskedIdentifier: string
      verifiedAt: string
    }>
  }
  activePenalty: AdminPenaltyView | null
  penalties: AdminPenaltyView[]
  openReportsOnUser: number
}

export interface AdminAppealView {
  id: string
  penaltyId: string
  userId: string
  reason: string
  status: AppealStatus
  decisionNote: string | null
  createdAt: string
  decidedAt: string | null
  penalty: AdminPenaltyView
  user: {
    id: string
    name: string
    sliceId: string | null
  }
}

export interface AdminServiceDeps {
  pool: Pool
  redis: RedisClient
  config: ServerConfig
  now: () => number
  s3: S3Storage
}

interface PenaltyRow {
  id: string
  user_id: string
  kind: PenaltyKind
  level: number
  reason: string
  source_report_id: string | null
  status: PenaltyStatus
  starts_at: Date | string
  ends_at: Date | string | null
  lifted_at: Date | string | null
  lift_reason: string | null
  operator: string
  created_at: Date | string
  updated_at: Date | string
  user_name?: string
  user_slice_id?: string | null
}

export function isAdminReportTargetType(value: unknown): value is AdminReportTargetType {
  return typeof value === 'string' && (ADMIN_REPORT_TARGET_TYPES as readonly string[]).includes(value)
}

export function isAdminMediaSource(value: unknown): value is AdminMediaSource {
  return typeof value === 'string' && (ADMIN_MEDIA_SOURCES as readonly string[]).includes(value)
}

function parseLimit(raw: unknown, fallback = 20): number {
  if (raw === undefined || raw === null || raw === '') return fallback
  const n = Number(raw)
  if (!Number.isInteger(n) || n < 1 || n > 50) {
    throw new DataError('分页条数需为 1–50 之间的整数', 'invalid_input')
  }
  return n
}

function parsePenaltyLevel(raw: unknown): PenaltyLevel {
  const n = Number(raw)
  if (n !== 1 && n !== 2 && n !== 3 && n !== 4) {
    throw new DataError('处罚级别无效（需为 1–4）', 'invalid_input', 'level' as never)
  }
  return n
}

function parsePenaltyKind(raw: unknown): PenaltyKind {
  if (raw !== 'mute' && raw !== 'ban') {
    throw new DataError('处罚类型无效（仅支持禁言或封禁）', 'invalid_input', 'kind' as never)
  }
  return raw
}

function normalizeReason(raw: unknown, minLen: number, maxLen: number, label: string): string {
  if (typeof raw !== 'string') {
    throw new DataError(`请填写${label}`, 'invalid_input', 'reason' as never)
  }
  const trimmed = raw.trim()
  const len = [...trimmed].length
  if (len < minLen || len > maxLen) {
    throw new DataError(`${label}需在 ${minLen}–${maxLen} 字之间`, 'invalid_input', 'reason' as never)
  }
  return trimmed
}

function normalizeOptionalNote(raw: unknown, maxLen = 300): string | null {
  if (raw === undefined || raw === null || raw === '') return null
  if (typeof raw !== 'string') {
    throw new DataError('备注格式无效', 'invalid_input', 'note')
  }
  const trimmed = raw.trim()
  if (!trimmed) return null
  if ([...trimmed].length > maxLen) {
    throw new DataError(`备注不能超过 ${maxLen} 字`, 'invalid_input', 'note')
  }
  return trimmed
}

function toPenaltyView(row: PenaltyRow): AdminPenaltyView {
  return {
    id: row.id,
    userId: row.user_id,
    ...(row.user_name !== undefined ? { userName: row.user_name } : {}),
    ...(row.user_slice_id !== undefined ? { userSliceId: row.user_slice_id } : {}),
    kind: row.kind,
    level: row.level as PenaltyLevel,
    reason: row.reason,
    sourceReportId: row.source_report_id,
    status: row.status,
    startsAt: toIsoRequired(row.starts_at),
    endsAt: toIso(row.ends_at),
    liftedAt: toIso(row.lifted_at),
    liftReason: row.lift_reason,
    operator: row.operator,
    createdAt: toIsoRequired(row.created_at),
    updatedAt: toIsoRequired(row.updated_at),
  }
}

function sanitizeAuditMeta(meta: Record<string, unknown>): Record<string, unknown> {
  const clean: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(meta)) {
    if (AUDIT_META_ALLOWED_KEYS.has(k) && v !== undefined) {
      clean[k] = v
    }
  }
  return clean
}

function formatBanUntil(endsAtIso: string | null): string {
  if (!endsAtIso) return '（永久）'
  return `至 ${endsAtIso.slice(0, 16).replace('T', ' ')} UTC`
}

export function createAdminService(deps: AdminServiceDeps) {
  const { pool, redis, config, now, s3 } = deps
  const iso = () => new Date(now()).toISOString()
  const banKey = (userId: string) => `gs:ban:${userId}`

  /**
   * 惰性过期：在读写与登录判定前将到期的 active 处罚翻转为 expired，避免依赖定时任务引入窗口期。
   */
  async function lazyExpirePenalties(
    queryable: Queryable,
    nowIso: string,
    userId?: string,
    txClient?: PoolClient,
  ): Promise<void> {
    const res = userId
      ? await queryable.query<{ user_id: string; kind: PenaltyKind }>(
          `UPDATE admin_penalties
           SET status = 'expired', updated_at = $1::timestamptz
           WHERE user_id = $2 AND status = 'active' AND ends_at IS NOT NULL AND ends_at <= $1::timestamptz
           RETURNING user_id, kind`,
          [nowIso, userId],
        )
      : await queryable.query<{ user_id: string; kind: PenaltyKind }>(
          `UPDATE admin_penalties
           SET status = 'expired', updated_at = $1::timestamptz
           WHERE status = 'active' AND ends_at IS NOT NULL AND ends_at <= $1::timestamptz
           RETURNING user_id, kind`,
          [nowIso],
        )
    const expiredBanUsers = res.rows.filter((r) => r.kind === 'ban').map((r) => r.user_id)
    if (expiredBanUsers.length > 0) {
      const cleanup = () => {
        for (const uid of expiredBanUsers) {
          void redis.del(banKey(uid)).catch(() => undefined)
        }
      }
      if (txClient) onCommit(txClient, cleanup)
      else cleanup()
    }
  }

  async function writeAuditLog(
    queryable: Queryable,
    params: {
      action: string
      targetUserId: string
      sliceId: string | null
      meta: Record<string, unknown>
      nowIso: string
    },
  ): Promise<void> {
    await queryable.query(
      `INSERT INTO admin_audit_logs (id, action, target_user_id, slice_id, meta, created_at)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6::timestamptz)`,
      [
        crypto.randomUUID(),
        params.action,
        params.targetUserId,
        params.sliceId ?? '',
        JSON.stringify(sanitizeAuditMeta({ operator: config.adminOperator, ...params.meta })),
        params.nowIso,
      ],
    )
  }

  /** 在已持 users 行锁的事务内插入处罚并登记 onCommit Redis 封禁标记 + 全端踢线 */
  async function insertPenaltyInTx(
    client: PoolClient,
    params: {
      userId: string
      userSliceId: string | null
      kind: PenaltyKind
      level: PenaltyLevel
      reason: string
      sourceReportId: string | null
      nowMs: number
      nowIso: string
    },
  ): Promise<AdminPenaltyView> {
    await lazyExpirePenalties(client, params.nowIso, params.userId, client)

    const existing = await client.query<{ id: string }>(
      `SELECT id FROM admin_penalties WHERE user_id = $1 AND status = 'active' LIMIT 1`,
      [params.userId],
    )
    if (existing.rows.length > 0) {
      throw new DataError('该用户已有进行中的处罚，请先解封后再重新处罚', 'conflict')
    }

    const durationMs = PENALTY_DURATION_MS[params.level]
    const endsAtIso = durationMs === null ? null : new Date(params.nowMs + durationMs).toISOString()
    const penaltyId = crypto.randomUUID()

    let inserted: PenaltyRow
    try {
      const res = await client.query<PenaltyRow>(
        `INSERT INTO admin_penalties (
           id, user_id, kind, level, reason, source_report_id, status,
           starts_at, ends_at, operator, created_at, updated_at
         )
         VALUES ($1, $2, $3, $4, $5, $6, 'active', $7::timestamptz, $8::timestamptz, $9, $7::timestamptz, $7::timestamptz)
         RETURNING *`,
        [
          penaltyId,
          params.userId,
          params.kind,
          params.level,
          params.reason,
          params.sourceReportId,
          params.nowIso,
          endsAtIso,
          config.adminOperator,
        ],
      )
      inserted = res.rows[0]!
    } catch (err: unknown) {
      if ((err as { code?: string })?.code === '23505') {
        throw new DataError('该用户已有进行中的处罚，请先解封后再重新处罚', 'conflict')
      }
      throw err
    }

    if (params.kind === 'ban') {
      // 仅在事务 COMMIT 后写 Redis 封禁缓存与全端吊销踢线；ROLLBACK 时自动丢弃，绝不误踢
      onCommit(client, () => {
        if (durationMs !== null) {
          void redis.set(banKey(params.userId), penaltyId, 'PX', durationMs).catch(() => undefined)
        } else {
          void redis.set(banKey(params.userId), penaltyId).catch(() => undefined)
        }
        void revokeUserSessions(redis, params.userId).catch(() => undefined)
      })
    }

    return toPenaltyView(inserted)
  }

  async function resolveTargetOwner(
    queryable: Queryable,
    targetType: AdminReportTargetType,
    targetId: string,
  ): Promise<string | null> {
    if (targetType === 'visitor') {
      const r = await queryable.query<{ id: string }>(`SELECT id FROM users WHERE id = $1`, [targetId])
      return r.rows[0]?.id ?? null
    }
    if (targetType === 'signal') {
      const r = await queryable.query<{ visitor_id: string }>(`SELECT visitor_id FROM signals WHERE id = $1`, [targetId])
      return r.rows[0]?.visitor_id ?? null
    }
    if (targetType === 'post') {
      const r = await queryable.query<{ author_id: string }>(`SELECT author_id FROM posts WHERE id = $1`, [targetId])
      return r.rows[0]?.author_id ?? null
    }
    if (targetType === 'comment') {
      const r = await queryable.query<{ author_id: string }>(`SELECT author_id FROM post_comments WHERE id = $1`, [targetId])
      return r.rows[0]?.author_id ?? null
    }
    if (targetType === 'dm_message') {
      const r = await queryable.query<{ sender_id: string }>(`SELECT sender_id FROM direct_messages WHERE id = $1`, [targetId])
      return r.rows[0]?.sender_id ?? null
    }
    const r = await queryable.query<{ sender_id: string }>(`SELECT sender_id FROM meet_messages WHERE id = $1`, [targetId])
    return r.rows[0]?.sender_id ?? null
  }

  async function buildPreviews(
    items: Array<{ target_type: AdminReportTargetType; target_id: string }>,
  ): Promise<Map<string, string>> {
    const out = new Map<string, string>()
    const byType = new Map<AdminReportTargetType, string[]>()
    for (const item of items) {
      const list = byType.get(item.target_type) ?? []
      list.push(item.target_id)
      byType.set(item.target_type, list)
    }

    const signalIds = byType.get('signal')
    if (signalIds?.length) {
      const res = await pool.query<{ id: string; slice: string; place_label: string; note: string }>(
        `SELECT id, slice, place_label, note FROM signals WHERE id = ANY($1::uuid[])`,
        [signalIds],
      )
      for (const row of res.rows) {
        const prefix = sliceNameOf(row.slice as never) || row.slice
        const snippet = (row.note || row.place_label || '').slice(0, 60)
        out.set(`signal:${row.id}`, `[${prefix}] ${snippet}`.trim())
      }
    }

    const visitorIds = byType.get('visitor')
    if (visitorIds?.length) {
      const res = await pool.query<{ id: string; name: string; slice_id: string | null }>(
        `SELECT id, name, slice_id FROM users WHERE id = ANY($1::uuid[])`,
        [visitorIds],
      )
      for (const row of res.rows) {
        out.set(`visitor:${row.id}`, row.slice_id ? `${row.name}（${row.slice_id}）` : `${row.name}（游客）`)
      }
    }

    const postIds = byType.get('post')
    if (postIds?.length) {
      const res = await pool.query<{ id: string; title: string | null; text: string }>(
        `SELECT id, title, text FROM posts WHERE id = ANY($1::uuid[])`,
        [postIds],
      )
      for (const row of res.rows) {
        out.set(`post:${row.id}`, (row.title || row.text || '图片/视频帖子').slice(0, 80))
      }
    }

    const commentIds = byType.get('comment')
    if (commentIds?.length) {
      const res = await pool.query<{ id: string; text: string }>(
        `SELECT id, text FROM post_comments WHERE id = ANY($1::uuid[])`,
        [commentIds],
      )
      for (const row of res.rows) {
        out.set(`comment:${row.id}`, row.text.slice(0, 80))
      }
    }

    // D9：私信与接头消息在列表页不泄露正文，仅提示需点开详情单条审计查看
    for (const id of byType.get('dm_message') ?? []) {
      out.set(`dm_message:${id}`, '私信单条消息（点开详情审计查看）')
    }
    for (const id of byType.get('meet_message') ?? []) {
      out.set(`meet_message:${id}`, '接头单条消息（点开详情审计查看）')
    }

    return out
  }

  return {
    /** 登录签发会话前调用：拦截封禁账号，并同步维护 Redis gs:ban:<uid> 缓存 */
    async assertNotBanned(userId: string): Promise<void> {
      if (!isUuid(userId)) return
      const nowMs = now()
      const nowIso = new Date(nowMs).toISOString()
      await lazyExpirePenalties(pool, nowIso, userId)
      const res = await pool.query<{ id: string; ends_at: Date | string | null }>(
        `SELECT id, ends_at FROM admin_penalties
         WHERE user_id = $1 AND status = 'active' AND kind = 'ban'
         LIMIT 1`,
        [userId],
      )
      const ban = res.rows[0]
      if (!ban) {
        void redis.del(banKey(userId)).catch(() => undefined)
        return
      }
      const endsAtIso = toIso(ban.ends_at)
      if (endsAtIso) {
        const ttlMs = Date.parse(endsAtIso) - nowMs
        if (ttlMs > 0) {
          void redis.set(banKey(userId), ban.id, 'PX', ttlMs).catch(() => undefined)
        }
      } else {
        void redis.set(banKey(userId), ban.id).catch(() => undefined)
      }
      throw new DataError(
        `账号已被封禁${formatBanUntil(endsAtIso)}，如有异议可通过申诉入口提交申诉`,
        'forbidden',
      )
    },

    async getStats(): Promise<AdminStatsView> {
      const nowMs = now()
      const nowIso = new Date(nowMs).toISOString()
      await lazyExpirePenalties(pool, nowIso)
      const todayStart = new Date(nowMs)
      todayStart.setUTCHours(0, 0, 0, 0)
      const todayIso = todayStart.toISOString()

      const res = await pool.query<{
        open_reports: number
        open_targets: number
        pending_appeals: number
        active_penalties: number
        handled_today: number
      }>(
        `SELECT
           (SELECT count(*)::int FROM reports WHERE status = 'open') AS open_reports,
           (SELECT count(*)::int FROM (SELECT 1 FROM reports WHERE status = 'open' GROUP BY target_type, target_id) t) AS open_targets,
           (SELECT count(*)::int FROM admin_appeals WHERE status = 'pending') AS pending_appeals,
           (SELECT count(*)::int FROM admin_penalties WHERE status = 'active') AS active_penalties,
           (SELECT count(*)::int FROM reports WHERE status IN ('actioned', 'dismissed') AND handled_at >= $1::timestamptz) AS handled_today`,
        [todayIso],
      )
      const row = res.rows[0]!
      return {
        openReports: row.open_reports,
        openTargets: row.open_targets,
        pendingAppeals: row.pending_appeals,
        activePenalties: row.active_penalties,
        handledToday: row.handled_today,
      }
    },

    async listReports(params: {
      targetType?: string
      cursor?: string
      limit?: unknown
    }): Promise<{ items: AdminReportGroupItem[]; nextCursor: string | null }> {
      const limit = parseLimit(params.limit, 20)
      let targetType: AdminReportTargetType | null = null
      if (params.targetType !== undefined && params.targetType !== '') {
        if (!isAdminReportTargetType(params.targetType)) {
          throw new DataError('举报目标类型无效', 'invalid_input')
        }
        targetType = params.targetType
      }

      let cursorVal: { t: string; ty: string; id: string } | null = null
      if (params.cursor) {
        const verified = verifyCursor<{ t?: unknown; ty?: unknown; id?: unknown }>(config.authPepper, params.cursor)
        if (
          !verified ||
          typeof verified.t !== 'string' ||
          Number.isNaN(Date.parse(verified.t)) ||
          !isAdminReportTargetType(verified.ty) ||
          !isUuid(verified.id)
        ) {
          throw new DataError('分页游标无效', 'invalid_input')
        }
        cursorVal = { t: verified.t, ty: verified.ty, id: verified.id }
      }

      const values: unknown[] = []
      const whereParts: string[] = [`r.status = 'open'`]
      if (targetType) {
        values.push(targetType)
        whereParts.push(`r.target_type = $${values.length}`)
      }
      let havingSql = ''
      if (cursorVal) {
        values.push(cursorVal.t, cursorVal.ty, cursorVal.id)
        const p1 = values.length - 2
        const p2 = values.length - 1
        const p3 = values.length
        havingSql = `HAVING (min(r.created_at), r.target_type, r.target_id) > ($${p1}::timestamptz, $${p2}, $${p3}::uuid)`
      }
      values.push(limit + 1)
      const limitParam = `$${values.length}`

      const res = await pool.query<{
        target_type: AdminReportTargetType
        target_id: string
        report_count: number
        first_at: Date | string
        last_at: Date | string
        reasons: string[]
      }>(
        `SELECT
           r.target_type,
           r.target_id,
           count(*)::int AS report_count,
           min(r.created_at) AS first_at,
           max(r.created_at) AS last_at,
           (array_agg(r.reason ORDER BY r.created_at ASC))[1:3] AS reasons
         FROM reports r
         WHERE ${whereParts.join(' AND ')}
         GROUP BY r.target_type, r.target_id
         ${havingSql}
         ORDER BY min(r.created_at) ASC, r.target_type ASC, r.target_id ASC
         LIMIT ${limitParam}`,
        values,
      )

      const hasMore = res.rows.length > limit
      const pageRows = hasMore ? res.rows.slice(0, limit) : res.rows
      const previews = await buildPreviews(pageRows)

      const items: AdminReportGroupItem[] = pageRows.map((row) => ({
        targetType: row.target_type,
        targetId: row.target_id,
        reportCount: row.report_count,
        reasons: Array.isArray(row.reasons) ? row.reasons : [],
        firstAt: toIsoRequired(row.first_at),
        lastAt: toIsoRequired(row.last_at),
        preview: previews.get(`${row.target_type}:${row.target_id}`) ?? '目标内容已删除',
      }))

      const last = pageRows[pageRows.length - 1]
      const nextCursor =
        hasMore && last
          ? signCursor(config.authPepper, {
              t: toIsoRequired(last.first_at),
              ty: last.target_type,
              id: last.target_id,
            })
          : null

      return { items, nextCursor }
    },

    async getReportDetail(targetTypeRaw: string, targetId: string): Promise<AdminReportDetailView> {
      if (!isAdminReportTargetType(targetTypeRaw)) {
        throw new DataError('举报目标类型无效', 'invalid_input')
      }
      if (!isUuid(targetId)) {
        throw new DataError('举报目标 ID 无效', 'invalid_input')
      }
      const targetType = targetTypeRaw
      const nowIso = iso()

      const reportRows = await pool.query<{
        id: string
        reporter_id: string
        reason: string
        status: 'open' | 'actioned' | 'dismissed'
        handled_at: Date | string | null
        handled_action: string | null
        penalty_id: string | null
        created_at: Date | string
        reporter_name: string | null
        reporter_slice_id: string | null
      }>(
        `SELECT r.id, r.reporter_id, r.reason, r.status, r.handled_at, r.handled_action, r.penalty_id, r.created_at,
                u.name AS reporter_name, u.slice_id AS reporter_slice_id
         FROM reports r
         LEFT JOIN users u ON u.id = r.reporter_id
         WHERE r.target_type = $1 AND r.target_id = $2
         ORDER BY r.created_at ASC`,
        [targetType, targetId],
      )
      if (reportRows.rows.length === 0) {
        throw new DataError('未找到该举报记录', 'not_found')
      }

      let target: Record<string, unknown> | null = null
      let targetUserId: string | null = null
      const media: AdminMediaItem[] = []

      if (targetType === 'signal') {
        // 严禁 SELECT lat_grid / lng_grid / geom
        const r = await pool.query<{
          id: string
          visitor_id: string
          slice: string
          place_label: string
          note: string
          need: number
          ttl_minutes: number
          status: string
          created_at: Date | string
          expires_at: Date | string
          ended_at: Date | string | null
          author_name: string | null
          author_slice_id: string | null
        }>(
          `SELECT s.id, s.visitor_id, s.slice, s.place_label, s.note, s.need, s.ttl_minutes, s.status,
                  s.created_at, s.expires_at, s.ended_at,
                  u.name AS author_name, u.slice_id AS author_slice_id
           FROM signals s
           LEFT JOIN users u ON u.id = s.visitor_id
           WHERE s.id = $1`,
          [targetId],
        )
        const row = r.rows[0]
        if (row) {
          targetUserId = row.visitor_id
          target = {
            id: row.id,
            authorId: row.visitor_id,
            authorName: row.author_name ?? '已注销用户',
            authorSliceId: row.author_slice_id,
            slice: row.slice,
            sliceName: sliceNameOf(row.slice as never) || row.slice,
            placeLabel: row.place_label,
            note: row.note,
            need: row.need,
            ttlMinutes: row.ttl_minutes,
            status: row.status,
            createdAt: toIsoRequired(row.created_at),
            expiresAt: toIsoRequired(row.expires_at),
            endedAt: toIso(row.ended_at),
          }
        }
      } else if (targetType === 'visitor') {
        // 严禁 SELECT password_hash
        const r = await pool.query<{
          id: string
          name: string
          slice_id: string | null
          bio: string
          avatar_seed: string
          is_registered: boolean
          status: string
          created_at: Date | string
        }>(
          `SELECT id, name, slice_id, bio, avatar_seed, is_registered, status, created_at
           FROM users WHERE id = $1`,
          [targetId],
        )
        const row = r.rows[0]
        if (row) {
          targetUserId = row.id
          target = {
            id: row.id,
            name: row.name,
            sliceId: row.slice_id,
            bio: row.bio,
            isRegistered: row.is_registered,
            status: row.status,
            createdAt: toIsoRequired(row.created_at),
          }
        }
      } else if (targetType === 'post') {
        const r = await pool.query<{
          id: string
          author_id: string
          title: string | null
          text: string
          slice: string | null
          place_label: string | null
          searched_place_name: string | null
          auto_hidden: boolean
          like_count: number
          comment_count: number
          created_at: Date | string
          category: string
          featured_at: Date | string | null
          author_name: string | null
          author_slice_id: string | null
        }>(
          `SELECT p.id, p.author_id, p.title, p.text, p.slice, p.place_label, p.searched_place_name,
                  p.auto_hidden, p.like_count, p.comment_count, p.created_at, p.category, p.featured_at,
                  u.name AS author_name, u.slice_id AS author_slice_id
           FROM posts p
           LEFT JOIN users u ON u.id = p.author_id
           WHERE p.id = $1`,
          [targetId],
        )
        const row = r.rows[0]
        if (row) {
          targetUserId = row.author_id
          target = {
            id: row.id,
            authorId: row.author_id,
            authorName: row.author_name ?? '已注销用户',
            authorSliceId: row.author_slice_id,
            title: row.title,
            text: row.text,
            slice: row.slice,
            placeLabel: row.place_label ?? row.searched_place_name,
            autoHidden: row.auto_hidden,
            likeCount: row.like_count,
            commentCount: row.comment_count,
            createdAt: toIsoRequired(row.created_at),
            // V1.3-4c：后台举报详情给「加精 / 取消加精」用的只读字段（契约 §5.4）
            category: row.category,
            featuredAt: row.featured_at ? toIsoRequired(row.featured_at) : null,
          }
          const imgs = await pool.query<{ id: string; width: number; height: number }>(
            `SELECT id, width, height FROM post_images
             WHERE post_id = $1 AND status = 'attached'
             ORDER BY position ASC`,
            [row.id],
          )
          for (const img of imgs.rows) {
            media.push({
              kind: 'image',
              url: `/api/admin/media/post-image/${img.id}`,
              thumbUrl: `/api/admin/media/post-image/${img.id}?variant=thumb`,
              width: img.width,
              height: img.height,
            })
          }
          const vids = await pool.query<{
            id: string
            width: number
            height: number
            duration_ms: number
            poster_key: string | null
          }>(
            `SELECT id, width, height, duration_ms, poster_key FROM media_videos
             WHERE post_id = $1 AND purpose = 'post' AND status = 'attached'
             LIMIT 1`,
            [row.id],
          )
          const v = vids.rows[0]
          if (v) {
            media.push({
              kind: 'video',
              url: `/api/admin/media/post-video/${v.id}`,
              ...(v.poster_key ? { posterUrl: `/api/admin/media/post-poster/${v.id}` } : {}),
              width: v.width,
              height: v.height,
              durationMs: v.duration_ms,
            })
          }
        }
      } else if (targetType === 'comment') {
        const r = await pool.query<{
          id: string
          post_id: string
          author_id: string
          parent_id: string | null
          text: string
          auto_hidden: boolean
          created_at: Date | string
          author_name: string | null
          author_slice_id: string | null
        }>(
          `SELECT c.id, c.post_id, c.author_id, c.parent_id, c.text, c.auto_hidden, c.created_at,
                  u.name AS author_name, u.slice_id AS author_slice_id
           FROM post_comments c
           LEFT JOIN users u ON u.id = c.author_id
           WHERE c.id = $1`,
          [targetId],
        )
        const row = r.rows[0]
        if (row) {
          targetUserId = row.author_id
          target = {
            id: row.id,
            postId: row.post_id,
            parentId: row.parent_id,
            authorId: row.author_id,
            authorName: row.author_name ?? '已注销用户',
            authorSliceId: row.author_slice_id,
            text: row.text,
            autoHidden: row.auto_hidden,
            createdAt: toIsoRequired(row.created_at),
          }
        }
      } else {
        // dm_message / meet_message：D9 红线——只查被举报单条消息（绝不查上下文），每次查看必写 view_report_target 审计
        const table = targetType === 'dm_message' ? 'direct_messages' : 'meet_messages'
        const r = await pool.query<{
          id: string
          sender_id: string
          text: string
          msg_type: string
          media_id: string | null
          sticker_id: string | null
          created_at: Date | string
          sender_name: string | null
          sender_slice_id: string | null
        }>(
          `SELECT m.id, m.sender_id, m.text, m.msg_type, m.media_id, m.sticker_id, m.created_at,
                  u.name AS sender_name, u.slice_id AS sender_slice_id
           FROM ${table} m
           LEFT JOIN users u ON u.id = m.sender_id
           WHERE m.id = $1`,
          [targetId],
        )
        const row = r.rows[0]
        let senderSliceId: string | null = null
        if (row) {
          targetUserId = row.sender_id
          senderSliceId = row.sender_slice_id
          target = {
            id: row.id,
            senderId: row.sender_id,
            senderName: row.sender_name ?? '已注销用户',
            senderSliceId: row.sender_slice_id,
            msgType: row.msg_type,
            text: row.text,
            stickerId: row.sticker_id,
            createdAt: toIsoRequired(row.created_at),
            auditNotice: '仅用于处理举报',
          }
          if (row.msg_type === 'image' && row.media_id) {
            media.push({
              kind: 'image',
              url: `/api/admin/media/chat-image/${row.media_id}`,
              thumbUrl: `/api/admin/media/chat-image/${row.media_id}?variant=thumb`,
            })
          } else if (row.msg_type === 'video' && row.media_id) {
            const vRes = await pool.query<{ width: number; height: number; duration_ms: number; poster_key: string | null }>(
              `SELECT width, height, duration_ms, poster_key FROM media_videos
               WHERE id = $1 AND purpose = 'chat' AND status = 'attached'`,
              [row.media_id],
            )
            const v = vRes.rows[0]
            media.push({
              kind: 'video',
              url: `/api/admin/media/chat-video/${row.media_id}`,
              ...(v?.poster_key ? { posterUrl: `/api/admin/media/chat-poster/${row.media_id}` } : {}),
              ...(v ? { width: v.width, height: v.height, durationMs: v.duration_ms } : {}),
            })
          } else if (row.msg_type === 'sticker' && row.sticker_id) {
            const base = config.stickerBaseUrl.replace(/\/+$/, '')
            media.push({
              kind: 'sticker',
              url: `${base}/${encodeURIComponent(row.sticker_id)}.webp`,
              stickerId: row.sticker_id,
            })
          }
        }
        await writeAuditLog(pool, {
          action: 'view_report_target',
          targetUserId: targetUserId ?? targetId,
          sliceId: senderSliceId,
          meta: { targetType, targetId },
          nowIso,
        })
      }

      let activePenalty: AdminPenaltyView | null = null
      if (targetUserId) {
        await lazyExpirePenalties(pool, nowIso, targetUserId)
        const pRes = await pool.query<PenaltyRow>(
          `SELECT * FROM admin_penalties WHERE user_id = $1 AND status = 'active' LIMIT 1`,
          [targetUserId],
        )
        if (pRes.rows[0]) activePenalty = toPenaltyView(pRes.rows[0])
      }

      return {
        targetType,
        targetId,
        targetUserId,
        target,
        media,
        reporters: reportRows.rows.map((r) => ({
          userId: r.reporter_id,
          name: r.reporter_name ?? '已注销用户',
          sliceId: r.reporter_slice_id,
          reason: r.reason,
          createdAt: toIsoRequired(r.created_at),
        })),
        reports: reportRows.rows.map((r) => ({
          id: r.id,
          reporterId: r.reporter_id,
          reason: r.reason,
          status: r.status,
          handledAt: toIso(r.handled_at),
          handledAction: r.handled_action,
          penaltyId: r.penalty_id,
          createdAt: toIsoRequired(r.created_at),
        })),
        activePenalty,
      }
    },

    /**
     * 受控举报媒体读取：强制核验该媒体确实被 reports 中的某条举报间接引用，防止后台 Token 被滥用遍历无关私域聊天媒体。
     */
    async getReportedMedia(
      sourceRaw: string,
      mediaId: string,
      options: { variant?: string; rangeHeader?: string } = {},
    ): Promise<
      | { kind: 'buffer'; buffer: Buffer; contentType: string }
      | {
          kind: 'stream'
          stream: AsyncIterable<Uint8Array>
          statusCode: 200 | 206
          contentLength: number | undefined
          contentRange: string | undefined
          contentType: string
        }
    > {
      if (!isAdminMediaSource(sourceRaw) || !isUuid(mediaId)) {
        throw new DataError('媒体参数无效', 'invalid_input')
      }
      const source = sourceRaw

      if (source === 'post-image') {
        const res = await pool.query<{ object_key: string | null; thumb_key: string | null }>(
          `SELECT pi.object_key, pi.thumb_key
           FROM post_images pi
           WHERE pi.id = $1 AND pi.status = 'attached' AND pi.post_id IS NOT NULL
             AND EXISTS (SELECT 1 FROM reports r WHERE r.target_type = 'post' AND r.target_id = pi.post_id)`,
          [mediaId],
        )
        const row = res.rows[0]
        const key = options.variant === 'thumb' ? (row?.thumb_key ?? row?.object_key) : row?.object_key
        if (!key) throw new DataError('媒体不存在或无关联举报', 'not_found')
        const buffer = await s3.getObjectBuffer(key)
        return { kind: 'buffer', buffer, contentType: 'image/webp' }
      }

      if (source === 'chat-image') {
        const res = await pool.query<{ object_key: string | null; thumb_key: string | null }>(
          `SELECT ci.object_key, ci.thumb_key
           FROM chat_images ci
           WHERE ci.id = $1 AND ci.status = 'attached'
             AND (
               EXISTS (SELECT 1 FROM direct_messages dm JOIN reports r ON r.target_type = 'dm_message' AND r.target_id = dm.id WHERE dm.media_id = ci.id)
               OR EXISTS (SELECT 1 FROM meet_messages mm JOIN reports r ON r.target_type = 'meet_message' AND r.target_id = mm.id WHERE mm.media_id = ci.id)
             )`,
          [mediaId],
        )
        const row = res.rows[0]
        const key = options.variant === 'thumb' ? (row?.thumb_key ?? row?.object_key) : row?.object_key
        if (!key) throw new DataError('媒体不存在或无关联举报', 'not_found')
        const buffer = await s3.getObjectBuffer(key)
        return { kind: 'buffer', buffer, contentType: 'image/webp' }
      }

      if (source === 'post-video' || source === 'post-poster') {
        const res = await pool.query<{ object_key: string | null; poster_key: string | null }>(
          `SELECT mv.object_key, mv.poster_key
           FROM media_videos mv
           WHERE mv.id = $1 AND mv.purpose = 'post' AND mv.status = 'attached' AND mv.post_id IS NOT NULL
             AND EXISTS (SELECT 1 FROM reports r WHERE r.target_type = 'post' AND r.target_id = mv.post_id)`,
          [mediaId],
        )
        const row = res.rows[0]
        if (source === 'post-poster') {
          if (!row?.poster_key) throw new DataError('封面不存在或无关联举报', 'not_found')
          const buffer = await s3.getObjectBuffer(row.poster_key)
          return { kind: 'buffer', buffer, contentType: 'image/jpeg' }
        }
        if (!row?.object_key) throw new DataError('视频不存在或无关联举报', 'not_found')
        const streamRes = await s3.getObjectStreamWithRange(row.object_key, options.rangeHeader)
        return { kind: 'stream', ...streamRes }
      }

      // chat-video / chat-poster
      const res = await pool.query<{ object_key: string | null; poster_key: string | null }>(
        `SELECT mv.object_key, mv.poster_key
         FROM media_videos mv
         WHERE mv.id = $1 AND mv.purpose = 'chat' AND mv.status = 'attached'
           AND (
             EXISTS (SELECT 1 FROM direct_messages dm JOIN reports r ON r.target_type = 'dm_message' AND r.target_id = dm.id WHERE dm.media_id = mv.id)
             OR EXISTS (SELECT 1 FROM meet_messages mm JOIN reports r ON r.target_type = 'meet_message' AND r.target_id = mm.id WHERE mm.media_id = mv.id)
           )`,
        [mediaId],
      )
      const row = res.rows[0]
      if (source === 'chat-poster') {
        if (!row?.poster_key) throw new DataError('封面不存在或无关联举报', 'not_found')
        const buffer = await s3.getObjectBuffer(row.poster_key)
        return { kind: 'buffer', buffer, contentType: 'image/jpeg' }
      }
      if (!row?.object_key) throw new DataError('视频不存在或无关联举报', 'not_found')
      const streamRes = await s3.getObjectStreamWithRange(row.object_key, options.rangeHeader)
      return { kind: 'stream', ...streamRes }
    },

    async resolveReport(
      targetTypeRaw: string,
      targetId: string,
      input: {
        decision: ReportDecision
        penalty?: { kind: PenaltyKind; level: PenaltyLevel; reason: string }
        note?: string
      },
    ): Promise<{ reportIds: string[]; decision: ReportDecision; penaltyId: string | null; hidden: boolean }> {
      if (!isAdminReportTargetType(targetTypeRaw) || !isUuid(targetId)) {
        throw new DataError('举报目标参数无效', 'invalid_input')
      }
      const targetType = targetTypeRaw
      const { decision } = input
      if (decision !== 'dismiss' && decision !== 'remove' && decision !== 'penalty') {
        throw new DataError('处置方式无效', 'invalid_input', 'decision' as never)
      }
      if (decision === 'remove' && (targetType === 'visitor' || targetType === 'dm_message' || targetType === 'meet_message')) {
        throw new DataError('该举报类型仅支持驳回或处罚', 'invalid_input', 'decision' as never)
      }
      normalizeOptionalNote(input.note)

      let parsedPenalty: { kind: PenaltyKind; level: PenaltyLevel; reason: string } | null = null
      if (decision === 'penalty') {
        if (!input.penalty) {
          throw new DataError('请选择处罚类型、级别并填写处罚理由', 'invalid_input', 'reason' as never)
        }
        parsedPenalty = {
          kind: parsePenaltyKind(input.penalty.kind),
          level: parsePenaltyLevel(input.penalty.level),
          reason: normalizeReason(input.penalty.reason, 10, 500, '处罚理由'),
        }
      }

      const nowMs = now()
      const nowIso = new Date(nowMs).toISOString()

      return withTransaction(pool, async (client) => {
        const targetUserId = await resolveTargetOwner(client, targetType, targetId)
        let targetUserSliceId: string | null = null
        if (targetUserId) {
          // 守 0004 全局锁序：users 行锁最先
          const uRes = await client.query<{ id: string; slice_id: string | null }>(
            `SELECT id, slice_id FROM users WHERE id = $1 FOR UPDATE`,
            [targetUserId],
          )
          targetUserSliceId = uRes.rows[0]?.slice_id ?? null
        }

        const openRes = await client.query<{ id: string; reporter_id: string }>(
          `SELECT id, reporter_id FROM reports
           WHERE target_type = $1 AND target_id = $2 AND status = 'open'
           ORDER BY created_at ASC
           FOR UPDATE`,
          [targetType, targetId],
        )
        const reportIds = openRes.rows.map((r) => r.id)
        const reporterIds = [...new Set(openRes.rows.map((r) => r.reporter_id).filter((uid) => uid && uid !== targetUserId))]
        if (reportIds.length === 0) {
          throw new DataError('没有待处理的举报', 'not_found')
        }

        let penaltyId: string | null = null
        let hidden = false

        const hideContent = async () => {
          if (targetType === 'post') {
            await client.query(`UPDATE posts SET auto_hidden = true WHERE id = $1`, [targetId])
            hidden = true
          } else if (targetType === 'comment') {
            const cRes = await client.query<{ post_id: string }>(
              `UPDATE post_comments SET auto_hidden = true WHERE id = $1 RETURNING post_id`,
              [targetId],
            )
            const hiddenPostId = cRes.rows[0]?.post_id
            if (hiddenPostId) {
              await client.query(
                `UPDATE posts
                 SET comment_count = (SELECT COUNT(*)::int FROM post_comments WHERE post_id = $1 AND auto_hidden = false)
                 WHERE id = $1`,
                [hiddenPostId],
              )
            }
            hidden = true
          } else if (targetType === 'signal') {
            await client.query(
              `UPDATE signals SET status = 'removed', ended_at = COALESCE(ended_at, $2::timestamptz)
               WHERE id = $1 AND status = 'active'`,
              [targetId, nowIso],
            )
            hidden = true
          }
        }

        if (decision === 'dismiss') {
          await client.query(
            `UPDATE reports
             SET status = 'dismissed', handled_at = $3::timestamptz, handled_action = 'dismiss'
             WHERE target_type = $1 AND target_id = $2 AND status = 'open'`,
            [targetType, targetId, nowIso],
          )
        } else if (decision === 'remove') {
          await hideContent()
          await client.query(
            `UPDATE reports
             SET status = 'actioned', handled_at = $3::timestamptz, handled_action = 'remove'
             WHERE target_type = $1 AND target_id = $2 AND status = 'open'`,
            [targetType, targetId, nowIso],
          )
        } else {
          if (!targetUserId) {
            throw new DataError('目标账号不存在，无法创建处罚', 'not_found')
          }
          const created = await insertPenaltyInTx(client, {
            userId: targetUserId,
            userSliceId: targetUserSliceId,
            kind: parsedPenalty!.kind,
            level: parsedPenalty!.level,
            reason: parsedPenalty!.reason,
            sourceReportId: reportIds[0] ?? null,
            nowMs,
            nowIso,
          })
          penaltyId = created.id
          await hideContent()
          await client.query(
            `UPDATE reports
             SET status = 'actioned', handled_at = $3::timestamptz, handled_action = 'penalty', penalty_id = $4
             WHERE target_type = $1 AND target_id = $2 AND status = 'open'`,
            [targetType, targetId, nowIso, penaltyId],
          )
        }

        // V1.3-1（plan-v1.2-7 §6）：同一事务内向去重举报人写入固定安全模板系统回执，不泄露被举报人处罚细节
        const receiptBody =
          decision === 'dismiss'
            ? '你提交的举报已完成核查，暂未发现明确违规，感谢反馈。'
            : '你提交的举报已核实并处理，感谢你维护社区秩序。'
        for (const reporterId of reporterIds) {
          await emitSystemNotification(client, reporterId, '举报处理回执', receiptBody, nowIso)
        }

        await writeAuditLog(client, {
          action: 'resolve_report',
          targetUserId: targetUserId ?? targetId,
          sliceId: targetUserSliceId,
          meta: {
            decision,
            targetType,
            targetId,
            reportCount: reportIds.length,
            hidden,
            ...(penaltyId ? { penaltyId, kind: parsedPenalty!.kind, level: parsedPenalty!.level } : {}),
          },
          nowIso,
        })

        return { reportIds, decision, penaltyId, hidden }
      })
    },

    async getUserDetail(idOrSliceId: string): Promise<AdminUserDetailView> {
      const trimmed = idOrSliceId.trim()
      if (!trimmed) {
        throw new DataError('请提供用户 ID 或引力号', 'invalid_input', 'userId' as never)
      }
      const byUuid = isUuid(trimmed)
      const normalizedSlice = byUuid ? null : normalizeSliceId(trimmed)
      if (!byUuid && !isValidSliceId(normalizedSlice!)) {
        throw new DataError('请输入有效的用户 ID 或引力号', 'invalid_input', 'userId' as never)
      }

      // 显式安全列，绝不 SELECT password_hash
      const uRes = await pool.query<{
        id: string
        name: string
        slice_id: string | null
        is_registered: boolean
        status: 'guest' | 'active' | 'pending_deletion'
        created_at: Date | string
      }>(
        byUuid
          ? `SELECT id, name, slice_id, is_registered, status, created_at FROM users WHERE id = $1 AND is_demo = false`
          : `SELECT id, name, slice_id, is_registered, status, created_at FROM users WHERE slice_id = $1 AND is_demo = false`,
        [byUuid ? trimmed : normalizedSlice],
      )
      const user = uRes.rows[0]
      if (!user) {
        throw new DataError('没找到这个账号', 'not_found')
      }

      const nowIso = iso()
      await lazyExpirePenalties(pool, nowIso, user.id)

      // 显式安全列，绝不 SELECT identifier_hash / identifier_enc
      const idRes = await pool.query<{
        id: string
        provider: string
        masked_identifier: string
        verified_at: Date | string
      }>(
        `SELECT id, provider, masked_identifier, verified_at
         FROM user_auth_identities
         WHERE user_id = $1
         ORDER BY created_at ASC`,
        [user.id],
      )

      const penRes = await pool.query<PenaltyRow>(
        `SELECT * FROM admin_penalties
         WHERE user_id = $1
         ORDER BY created_at DESC, id ASC
         LIMIT 50`,
        [user.id],
      )
      const penalties = penRes.rows.map(toPenaltyView)
      const activePenalty = penalties.find((p) => p.status === 'active') ?? null

      const openRepRes = await pool.query<{ cnt: number }>(
        `SELECT count(*)::int AS cnt
         FROM reports r
         WHERE r.status = 'open'
           AND (
             (r.target_type = 'visitor' AND r.target_id = $1)
             OR (r.target_type = 'signal' AND EXISTS (SELECT 1 FROM signals s WHERE s.id = r.target_id AND s.visitor_id = $1))
             OR (r.target_type = 'post' AND EXISTS (SELECT 1 FROM posts p WHERE p.id = r.target_id AND p.author_id = $1))
             OR (r.target_type = 'comment' AND EXISTS (SELECT 1 FROM post_comments c WHERE c.id = r.target_id AND c.author_id = $1))
             OR (r.target_type = 'dm_message' AND EXISTS (SELECT 1 FROM direct_messages dm WHERE dm.id = r.target_id AND dm.sender_id = $1))
             OR (r.target_type = 'meet_message' AND EXISTS (SELECT 1 FROM meet_messages mm WHERE mm.id = r.target_id AND mm.sender_id = $1))
           )`,
        [user.id],
      )

      return {
        user: {
          id: user.id,
          name: user.name,
          sliceId: user.slice_id,
          isRegistered: user.is_registered,
          status: user.status,
          createdAt: toIsoRequired(user.created_at),
          maskedIdentities: idRes.rows.map((r) => ({
            id: r.id,
            provider: r.provider,
            maskedIdentifier: r.masked_identifier,
            verifiedAt: toIsoRequired(r.verified_at),
          })),
        },
        activePenalty,
        penalties,
        openReportsOnUser: openRepRes.rows[0]?.cnt ?? 0,
      }
    },

    async forceLogoutUser(userId: string): Promise<{ ok: true; revoked: number }> {
      if (!isUuid(userId)) {
        throw new DataError('用户 ID 无效', 'invalid_input', 'userId' as never)
      }
      const res = await pool.query<{ id: string; slice_id: string | null }>(
        `SELECT id, slice_id FROM users WHERE id = $1 AND is_demo = false`,
        [userId],
      )
      const user = res.rows[0]
      if (!user) {
        throw new DataError('没找到这个账号', 'not_found')
      }
      const revoked = await revokeUserSessions(redis, user.id)
      await writeAuditLog(pool, {
        action: 'force_logout',
        targetUserId: user.id,
        sliceId: user.slice_id,
        meta: { revoked },
        nowIso: iso(),
      })
      return { ok: true, revoked }
    },

    async createPenalty(input: {
      userId: string
      kind: PenaltyKind
      level: PenaltyLevel
      reason: string
      sourceReportId?: string
      note?: string
    }): Promise<AdminPenaltyView> {
      if (!isUuid(input.userId)) {
        throw new DataError('用户 ID 无效', 'invalid_input', 'userId' as never)
      }
      const kind = parsePenaltyKind(input.kind)
      const level = parsePenaltyLevel(input.level)
      const reason = normalizeReason(input.reason, 10, 500, '处罚理由')
      normalizeOptionalNote(input.note)
      const sourceReportId =
        input.sourceReportId !== undefined && input.sourceReportId !== ''
          ? isUuid(input.sourceReportId)
            ? input.sourceReportId
            : (() => {
                throw new DataError('关联举报 ID 无效', 'invalid_input')
              })()
          : null

      const nowMs = now()
      const nowIso = new Date(nowMs).toISOString()

      return withTransaction(pool, async (client) => {
        const uRes = await client.query<{ id: string; name: string; slice_id: string | null }>(
          `SELECT id, name, slice_id FROM users WHERE id = $1 AND is_demo = false FOR UPDATE`,
          [input.userId],
        )
        const user = uRes.rows[0]
        if (!user) {
          throw new DataError('没找到这个账号', 'not_found')
        }
        const penalty = await insertPenaltyInTx(client, {
          userId: user.id,
          userSliceId: user.slice_id,
          kind,
          level,
          reason,
          sourceReportId,
          nowMs,
          nowIso,
        })
        await writeAuditLog(client, {
          action: 'create_penalty',
          targetUserId: user.id,
          sliceId: user.slice_id,
          meta: {
            penaltyId: penalty.id,
            kind,
            level,
            ...(sourceReportId ? { sourceReportId } : {}),
          },
          nowIso,
        })
        return { ...penalty, userName: user.name, userSliceId: user.slice_id }
      })
    },

    async liftPenalty(penaltyId: string, input: { note: string }): Promise<AdminPenaltyView> {
      if (!isUuid(penaltyId)) {
        throw new DataError('处罚 ID 无效', 'invalid_input')
      }
      const note = normalizeOptionalNote(input.note, 300)
      if (!note) {
        throw new DataError('请填写解封备注', 'invalid_input', 'note')
      }
      const nowIso = iso()

      return withTransaction(pool, async (client) => {
        const ownerRes = await client.query<{ user_id: string }>(
          `SELECT user_id FROM admin_penalties WHERE id = $1`,
          [penaltyId],
        )
        const ownerId = ownerRes.rows[0]?.user_id
        if (!ownerId) {
          throw new DataError('未找到该处罚记录', 'not_found')
        }
        const uRes = await client.query<{ id: string; name: string; slice_id: string | null }>(
          `SELECT id, name, slice_id FROM users WHERE id = $1 FOR UPDATE`,
          [ownerId],
        )
        const user = uRes.rows[0]

        await lazyExpirePenalties(client, nowIso, ownerId, client)

        const pRes = await client.query<PenaltyRow>(
          `SELECT * FROM admin_penalties WHERE id = $1 FOR UPDATE`,
          [penaltyId],
        )
        const current = pRes.rows[0]
        if (!current) {
          throw new DataError('未找到该处罚记录', 'not_found')
        }
        if (current.status !== 'active') {
          throw new DataError('该处罚已失效或已解除', 'conflict')
        }

        const updatedRes = await client.query<PenaltyRow>(
          `UPDATE admin_penalties
           SET status = 'lifted', lifted_at = $2::timestamptz, lift_reason = $3, updated_at = $2::timestamptz
           WHERE id = $1
           RETURNING *`,
          [penaltyId, nowIso, note],
        )
        const updated = updatedRes.rows[0]!

        await writeAuditLog(client, {
          action: 'lift_penalty',
          targetUserId: ownerId,
          sliceId: user?.slice_id ?? null,
          meta: { penaltyId: updated.id, kind: updated.kind, level: updated.level },
          nowIso,
        })

        if (updated.kind === 'ban') {
          onCommit(client, () => {
            void redis.del(banKey(ownerId)).catch(() => undefined)
          })
        }

        return {
          ...toPenaltyView(updated),
          ...(user ? { userName: user.name, userSliceId: user.slice_id } : {}),
        }
      })
    },

    async listPenalties(params: {
      userId?: string
      status?: string
      cursor?: string
      limit?: unknown
    }): Promise<{ items: AdminPenaltyView[]; nextCursor: string | null }> {
      const limit = parseLimit(params.limit, 20)
      const statusFilter = params.status === 'all' ? 'all' : params.status === undefined || params.status === '' || params.status === 'active' ? 'active' : null
      if (!statusFilter) {
        throw new DataError('处罚状态筛选无效', 'invalid_input')
      }
      let userIdFilter: string | null = null
      if (params.userId !== undefined && params.userId !== '') {
        if (!isUuid(params.userId)) {
          throw new DataError('用户 ID 无效', 'invalid_input', 'userId' as never)
        }
        userIdFilter = params.userId
      }

      let cursorVal: { c: string; id: string } | null = null
      if (params.cursor) {
        const verified = verifyCursor<{ c?: unknown; id?: unknown }>(config.authPepper, params.cursor)
        if (!verified || typeof verified.c !== 'string' || Number.isNaN(Date.parse(verified.c)) || !isUuid(verified.id)) {
          throw new DataError('分页游标无效', 'invalid_input')
        }
        cursorVal = { c: verified.c, id: verified.id }
      }

      await lazyExpirePenalties(pool, iso(), userIdFilter ?? undefined)

      const values: unknown[] = []
      const whereParts: string[] = []
      if (statusFilter === 'active') {
        whereParts.push(`p.status = 'active'`)
      }
      if (userIdFilter) {
        values.push(userIdFilter)
        whereParts.push(`p.user_id = $${values.length}`)
      }
      if (cursorVal) {
        values.push(cursorVal.c, cursorVal.id)
        const p1 = values.length - 1
        const p2 = values.length
        whereParts.push(`(p.created_at < $${p1}::timestamptz OR (p.created_at = $${p1}::timestamptz AND p.id > $${p2}::uuid))`)
      }
      values.push(limit + 1)
      const whereSql = whereParts.length ? `WHERE ${whereParts.join(' AND ')}` : ''

      const res = await pool.query<PenaltyRow>(
        `SELECT p.*, u.name AS user_name, u.slice_id AS user_slice_id
         FROM admin_penalties p
         LEFT JOIN users u ON u.id = p.user_id
         ${whereSql}
         ORDER BY p.created_at DESC, p.id ASC
         LIMIT $${values.length}`,
        values,
      )
      const hasMore = res.rows.length > limit
      const pageRows = hasMore ? res.rows.slice(0, limit) : res.rows
      const last = pageRows[pageRows.length - 1]
      const nextCursor =
        hasMore && last
          ? signCursor(config.authPepper, { c: toIsoRequired(last.created_at), id: last.id })
          : null

      return { items: pageRows.map(toPenaltyView), nextCursor }
    },

    async listAppeals(params: {
      status?: string
      cursor?: string
      limit?: unknown
    }): Promise<{ items: AdminAppealView[]; nextCursor: string | null }> {
      const limit = parseLimit(params.limit, 20)
      const statusFilter =
        params.status === 'all'
          ? 'all'
          : params.status === undefined || params.status === '' || params.status === 'pending'
            ? 'pending'
            : null
      if (!statusFilter) {
        throw new DataError('申诉状态筛选无效', 'invalid_input')
      }

      let cursorVal: { c: string; id: string } | null = null
      if (params.cursor) {
        const verified = verifyCursor<{ c?: unknown; id?: unknown }>(config.authPepper, params.cursor)
        if (!verified || typeof verified.c !== 'string' || Number.isNaN(Date.parse(verified.c)) || !isUuid(verified.id)) {
          throw new DataError('分页游标无效', 'invalid_input')
        }
        cursorVal = { c: verified.c, id: verified.id }
      }

      await lazyExpirePenalties(pool, iso())

      const values: unknown[] = []
      const whereParts: string[] = []
      if (statusFilter === 'pending') {
        whereParts.push(`a.status = 'pending'`)
      }
      if (cursorVal) {
        values.push(cursorVal.c, cursorVal.id)
        const p1 = values.length - 1
        const p2 = values.length
        whereParts.push(`(a.created_at, a.id) > ($${p1}::timestamptz, $${p2}::uuid)`)
      }
      values.push(limit + 1)
      const whereSql = whereParts.length ? `WHERE ${whereParts.join(' AND ')}` : ''

      const res = await pool.query<{
        a_id: string
        a_penalty_id: string
        a_user_id: string
        a_reason: string
        a_status: AppealStatus
        a_decision_note: string | null
        a_created_at: Date | string
        a_decided_at: Date | string | null
        u_name: string | null
        u_slice_id: string | null
        p_id: string
        p_user_id: string
        p_kind: PenaltyKind
        p_level: number
        p_reason: string
        p_source_report_id: string | null
        p_status: PenaltyStatus
        p_starts_at: Date | string
        p_ends_at: Date | string | null
        p_lifted_at: Date | string | null
        p_lift_reason: string | null
        p_operator: string
        p_created_at: Date | string
        p_updated_at: Date | string
      }>(
        `SELECT
           a.id AS a_id, a.penalty_id AS a_penalty_id, a.user_id AS a_user_id, a.reason AS a_reason,
           a.status AS a_status, a.decision_note AS a_decision_note, a.created_at AS a_created_at, a.decided_at AS a_decided_at,
           u.name AS u_name, u.slice_id AS u_slice_id,
           p.id AS p_id, p.user_id AS p_user_id, p.kind AS p_kind, p.level AS p_level, p.reason AS p_reason,
           p.source_report_id AS p_source_report_id, p.status AS p_status, p.starts_at AS p_starts_at,
           p.ends_at AS p_ends_at, p.lifted_at AS p_lifted_at, p.lift_reason AS p_lift_reason,
           p.operator AS p_operator, p.created_at AS p_created_at, p.updated_at AS p_updated_at
         FROM admin_appeals a
         JOIN admin_penalties p ON p.id = a.penalty_id
         LEFT JOIN users u ON u.id = a.user_id
         ${whereSql}
         ORDER BY a.created_at ASC, a.id ASC
         LIMIT $${values.length}`,
        values,
      )

      const hasMore = res.rows.length > limit
      const pageRows = hasMore ? res.rows.slice(0, limit) : res.rows
      const items: AdminAppealView[] = pageRows.map((r) => ({
        id: r.a_id,
        penaltyId: r.a_penalty_id,
        userId: r.a_user_id,
        reason: r.a_reason,
        status: r.a_status,
        decisionNote: r.a_decision_note,
        createdAt: toIsoRequired(r.a_created_at),
        decidedAt: toIso(r.a_decided_at),
        user: {
          id: r.a_user_id,
          name: r.u_name ?? '已注销用户',
          sliceId: r.u_slice_id,
        },
        penalty: toPenaltyView({
          id: r.p_id,
          user_id: r.p_user_id,
          kind: r.p_kind,
          level: r.p_level,
          reason: r.p_reason,
          source_report_id: r.p_source_report_id,
          status: r.p_status,
          starts_at: r.p_starts_at,
          ends_at: r.p_ends_at,
          lifted_at: r.p_lifted_at,
          lift_reason: r.p_lift_reason,
          operator: r.p_operator,
          created_at: r.p_created_at,
          updated_at: r.p_updated_at,
        }),
      }))

      const last = pageRows[pageRows.length - 1]
      const nextCursor =
        hasMore && last
          ? signCursor(config.authPepper, { c: toIsoRequired(last.a_created_at), id: last.a_id })
          : null

      return { items, nextCursor }
    },

    async decideAppeal(
      appealId: string,
      input: { decision: 'approve' | 'reject'; note?: string },
    ): Promise<{ appeal: AdminAppealView; penalty: AdminPenaltyView }> {
      if (!isUuid(appealId)) {
        throw new DataError('申诉 ID 无效', 'invalid_input')
      }
      if (input.decision !== 'approve' && input.decision !== 'reject') {
        throw new DataError('裁决方式无效', 'invalid_input', 'decision' as never)
      }
      const note = normalizeOptionalNote(input.note, 300)
      const nowIso = iso()

      return withTransaction(pool, async (client) => {
        const lookup = await client.query<{ user_id: string; penalty_id: string }>(
          `SELECT user_id, penalty_id FROM admin_appeals WHERE id = $1`,
          [appealId],
        )
        const base = lookup.rows[0]
        if (!base) {
          throw new DataError('未找到该申诉记录', 'not_found')
        }

        // 严格锁序：users -> admin_penalties -> admin_appeals
        const uRes = await client.query<{ id: string; name: string; slice_id: string | null }>(
          `SELECT id, name, slice_id FROM users WHERE id = $1 FOR UPDATE`,
          [base.user_id],
        )
        const user = uRes.rows[0]

        await lazyExpirePenalties(client, nowIso, base.user_id, client)

        const pRes = await client.query<PenaltyRow>(
          `SELECT * FROM admin_penalties WHERE id = $1 FOR UPDATE`,
          [base.penalty_id],
        )
        let penaltyRow = pRes.rows[0]
        if (!penaltyRow) {
          throw new DataError('关联处罚不存在', 'not_found')
        }

        const aRes = await client.query<{
          id: string
          penalty_id: string
          user_id: string
          reason: string
          status: AppealStatus
          decision_note: string | null
          created_at: Date | string
          decided_at: Date | string | null
        }>(`SELECT * FROM admin_appeals WHERE id = $1 FOR UPDATE`, [appealId])
        const appealRow = aRes.rows[0]!
        if (appealRow.status !== 'pending') {
          throw new DataError('该申诉已处理', 'conflict')
        }

        const nextAppealStatus: AppealStatus = input.decision === 'approve' ? 'approved' : 'rejected'
        const updatedAppealRes = await client.query<{
          id: string
          penalty_id: string
          user_id: string
          reason: string
          status: AppealStatus
          decision_note: string | null
          created_at: Date | string
          decided_at: Date | string | null
        }>(
          `UPDATE admin_appeals
           SET status = $2, decision_note = $3, decided_at = $4::timestamptz
           WHERE id = $1
           RETURNING *`,
          [appealId, nextAppealStatus, note, nowIso],
        )
        const updatedAppeal = updatedAppealRes.rows[0]!

        if (input.decision === 'approve' && penaltyRow.status === 'active') {
          const liftRes = await client.query<PenaltyRow>(
            `UPDATE admin_penalties
             SET status = 'lifted', lifted_at = $2::timestamptz, lift_reason = $3, updated_at = $2::timestamptz
             WHERE id = $1
             RETURNING *`,
            [penaltyRow.id, nowIso, note ?? '申诉通过自动解封'],
          )
          penaltyRow = liftRes.rows[0]!
          if (penaltyRow.kind === 'ban') {
            onCommit(client, () => {
              void redis.del(banKey(base.user_id)).catch(() => undefined)
            })
          }
        }

        await writeAuditLog(client, {
          action: 'decide_appeal',
          targetUserId: base.user_id,
          sliceId: user?.slice_id ?? null,
          meta: {
            appealId: updatedAppeal.id,
            penaltyId: penaltyRow.id,
            decision: input.decision,
          },
          nowIso,
        })

        const penaltyView = toPenaltyView(penaltyRow)
        const appealView: AdminAppealView = {
          id: updatedAppeal.id,
          penaltyId: updatedAppeal.penalty_id,
          userId: updatedAppeal.user_id,
          reason: updatedAppeal.reason,
          status: updatedAppeal.status,
          decisionNote: updatedAppeal.decision_note,
          createdAt: toIsoRequired(updatedAppeal.created_at),
          decidedAt: toIso(updatedAppeal.decided_at),
          user: {
            id: base.user_id,
            name: user?.name ?? '已注销用户',
            sliceId: user?.slice_id ?? null,
          },
          penalty: penaltyView,
        }
        return { appeal: appealView, penalty: penaltyView }
      })
    },

    /**
     * 用户无会话申诉入口（D2 拍板）：
     * - 校验格式与 IP 限流（3 次/天）；
     * - 仅当账号存在 active 处罚且尚无 pending 申诉时落库；
     * - 无论账号是否存在或是否被处罚，一律返回 202 { ok: true } 防状态探测。
     */
    async submitPublicAppeal(input: { sliceId: string; reason: string }, clientIp: string): Promise<{ ok: true }> {
      const normalized = normalizeSliceId(typeof input.sliceId === 'string' ? input.sliceId : '')
      if (!isValidSliceId(normalized)) {
        throw new DataError('引力号格式无效，需为 XL 或 GS 加 8 位数字', 'invalid_input', 'sliceId')
      }
      const reason = normalizeReason(input.reason, 10, 500, '申诉理由')

      const nowMs = now()
      const ipHash = hmacSha256Hex(config.authPepper, `appeal:${clientIp || 'unknown'}`)
      await consumeRateBucket(
        redis,
        `gs:rl:appeal_ip:${ipHash}`,
        nowMs,
        APPEAL_IP_WINDOW_MS,
        APPEAL_IP_LIMIT,
        '今日申诉次数已达上限，请明天再试',
      )

      const nowIso = new Date(nowMs).toISOString()
      const uRes = await pool.query<{ id: string }>(
        `SELECT id FROM users WHERE slice_id = $1 AND is_demo = false`,
        [normalized],
      )
      const user = uRes.rows[0]
      if (!user) {
        return { ok: true }
      }

      await lazyExpirePenalties(pool, nowIso, user.id)
      const pRes = await pool.query<{ id: string }>(
        `SELECT id FROM admin_penalties WHERE user_id = $1 AND status = 'active' LIMIT 1`,
        [user.id],
      )
      const activePenalty = pRes.rows[0]
      if (!activePenalty) {
        return { ok: true }
      }

      await pool.query(
        `INSERT INTO admin_appeals (id, penalty_id, user_id, reason, status, created_at)
         VALUES ($1, $2, $3, $4, 'pending', $5::timestamptz)
         ON CONFLICT (penalty_id) WHERE status = 'pending' DO NOTHING`,
        [crypto.randomUUID(), activePenalty.id, user.id, reason, nowIso],
      )

      return { ok: true }
    },

    /**
     * V1.3-1 违规资料重置（plan-v1.2-7 §6）：
     * 仅允许将昵称/简介/头像重置为安全默认值并清理旧头像 S3 对象，严禁修改密码、绑定凭证或 slice_id。
     */
    async profileResetUser(
      idOrSliceId: string,
      input: {
        resetNickname?: boolean
        resetBio?: boolean
        resetAvatar?: boolean
        reason: string
      },
    ): Promise<{
      userId: string
      name: string
      bio: string
      avatarUrl: string | null
      resetFields: string[]
    }> {
      const resetNickname = input.resetNickname === true
      const resetBio = input.resetBio === true
      const resetAvatar = input.resetAvatar === true
      const resetFields: string[] = []
      if (resetNickname) resetFields.push('nickname')
      if (resetBio) resetFields.push('bio')
      if (resetAvatar) resetFields.push('avatar')
      if (resetFields.length === 0) {
        throw new DataError('请至少选择一项需要重置的资料字段', 'invalid_input')
      }
      const reason = normalizeReason(input.reason, 2, 200, '重置原因')

      const trimmed = idOrSliceId.trim()
      if (!trimmed) {
        throw new DataError('请提供用户 ID 或引力号', 'invalid_input', 'userId' as never)
      }
      const byUuid = isUuid(trimmed)
      const normalizedSlice = byUuid ? null : normalizeSliceId(trimmed)
      if (!byUuid && !isValidSliceId(normalizedSlice!)) {
        throw new DataError('请输入有效的用户 ID 或引力号', 'invalid_input', 'userId' as never)
      }

      const nowIso = iso()

      return withTransaction(pool, async (client) => {
        const uRes = await client.query<{
          id: string
          name: string
          bio: string
          avatar_url: string | null
          slice_id: string | null
          is_registered: boolean
        }>(
          byUuid
            ? `SELECT id, name, bio, avatar_url, slice_id, is_registered FROM users WHERE id = $1 AND is_demo = false FOR UPDATE`
            : `SELECT id, name, bio, avatar_url, slice_id, is_registered FROM users WHERE slice_id = $1 AND is_demo = false FOR UPDATE`,
          [byUuid ? trimmed : normalizedSlice],
        )
        const user = uRes.rows[0]
        if (!user) {
          throw new DataError('没找到这个账号', 'not_found')
        }

        const nextName = resetNickname
          ? user.is_registered && user.slice_id
            ? `引力用户${user.slice_id.slice(-4)}`
            : '切片访客'
          : user.name
        const nextBio = resetBio ? '' : user.bio
        const nextAvatarUrl = resetAvatar ? null : user.avatar_url

        const oldS3Keys: string[] = []
        if (resetAvatar && user.avatar_url) {
          const match = API_AVATAR_REF.exec(user.avatar_url)
          if (match?.[1]) {
            const imgRes = await client.query<{ staging_key: string; object_key: string | null; thumb_key: string | null }>(
              `DELETE FROM post_images WHERE id = $1 AND uploader_id = $2 AND post_id IS NULL RETURNING staging_key, object_key, thumb_key`,
              [match[1], user.id],
            )
            for (const row of imgRes.rows) {
              for (const k of [row.staging_key, row.object_key, row.thumb_key]) {
                if (k && !k.startsWith('/demo/')) oldS3Keys.push(k)
              }
            }
          }
        }

        await client.query(
          `UPDATE users
           SET name = $2,
               bio = $3,
               avatar_url = $4,
               nickname_changed_at = CASE WHEN $5::boolean THEN '[]'::jsonb ELSE nickname_changed_at END,
               updated_at = $6::timestamptz
           WHERE id = $1`,
          [user.id, nextName, nextBio, nextAvatarUrl, resetNickname, nowIso],
        )

        const labels = [
          ...(resetNickname ? ['昵称'] : []),
          ...(resetBio ? ['简介'] : []),
          ...(resetAvatar ? ['头像'] : []),
        ]
        await emitSystemNotification(
          client,
          user.id,
          '资料已重置',
          `因涉及社区规范问题，你的${labels.join('、')}已被重置为默认状态，请重新设置合规资料。`,
          nowIso,
        )

        await writeAuditLog(client, {
          action: 'profile_reset',
          targetUserId: user.id,
          sliceId: user.slice_id,
          meta: { resetFields: resetFields.join(',') },
          nowIso,
        })

        // 保留 reason 校验用于合法性，不写入免密审计表外露明文（符合最小化留痕原则）
        void reason

        if (oldS3Keys.length > 0 && s3) {
          onCommit(client, () => {
            void s3.deleteObjects(oldS3Keys).catch(() => undefined)
          })
        }

        return {
          userId: user.id,
          name: nextName,
          bio: nextBio,
          avatarUrl: nextAvatarUrl,
          resetFields,
        }
      })
    },

    // ==================== V1.3-1 零扇出公告横幅 ====================

    async getActiveAnnouncement(): Promise<{
      id: string
      title: string
      body: string
      startsAt: string
      endsAt: string | null
    } | null> {
      const nowIso = iso()
      const res = await pool.query<{
        id: string
        title: string
        body: string
        starts_at: Date | string
        ends_at: Date | string | null
      }>(
        `SELECT id, title, body, starts_at, ends_at
         FROM admin_announcements
         WHERE active = true
           AND starts_at <= $1::timestamptz
           AND (ends_at IS NULL OR ends_at > $1::timestamptz)
         ORDER BY created_at DESC, id ASC
         LIMIT 1`,
        [nowIso],
      )
      const row = res.rows[0]
      if (!row) return null
      return {
        id: row.id,
        title: row.title,
        body: row.body,
        startsAt: toIsoRequired(row.starts_at),
        endsAt: toIso(row.ends_at),
      }
    },

    async listAnnouncements(): Promise<{ items: AdminAnnouncementView[] }> {
      const res = await pool.query<{
        id: string
        title: string
        body: string
        starts_at: Date | string
        ends_at: Date | string | null
        active: boolean
        created_by: string
        created_at: Date | string
        updated_at: Date | string
      }>(
        `SELECT id, title, body, starts_at, ends_at, active, created_by, created_at, updated_at
         FROM admin_announcements
         ORDER BY created_at DESC, id ASC
         LIMIT 50`,
      )
      return {
        items: res.rows.map((r) => ({
          id: r.id,
          title: r.title,
          body: r.body,
          startsAt: toIsoRequired(r.starts_at),
          endsAt: toIso(r.ends_at),
          active: r.active,
          createdBy: r.created_by,
          createdAt: toIsoRequired(r.created_at),
          updatedAt: toIsoRequired(r.updated_at),
        })),
      }
    },

    async createAnnouncement(input: {
      title: string
      body: string
      startsAt?: string
      endsAt?: string | null
    }): Promise<AdminAnnouncementView> {
      const title = normalizeReason(input.title, 1, 60, '公告标题')
      const body = normalizeReason(input.body, 1, 500, '公告内容')
      const nowIso = iso()
      const startsAt =
        input.startsAt !== undefined && input.startsAt !== ''
          ? (() => {
              const ms = Date.parse(input.startsAt)
              if (Number.isNaN(ms)) throw new DataError('生效时间格式无效', 'invalid_input')
              return new Date(ms).toISOString()
            })()
          : nowIso
      let endsAt: string | null = null
      if (input.endsAt !== undefined && input.endsAt !== null && input.endsAt !== '') {
        const ms = Date.parse(input.endsAt)
        if (Number.isNaN(ms) || ms <= Date.parse(startsAt)) {
          throw new DataError('结束时间必须晚于生效时间', 'invalid_input')
        }
        endsAt = new Date(ms).toISOString()
      }

      const id = crypto.randomUUID()
      return withTransaction(pool, async (client) => {
        await client.query(
          `INSERT INTO admin_announcements (id, title, body, starts_at, ends_at, active, created_by, created_at, updated_at)
           VALUES ($1, $2, $3, $4::timestamptz, $5::timestamptz, true, $6, $7::timestamptz, $7::timestamptz)`,
          [id, title, body, startsAt, endsAt, config.adminOperator, nowIso],
        )
        await writeAuditLog(client, {
          action: 'announcement_create',
          targetUserId: id,
          sliceId: null,
          meta: { announcementId: id },
          nowIso,
        })
        return {
          id,
          title,
          body,
          startsAt,
          endsAt,
          active: true,
          createdBy: config.adminOperator,
          createdAt: nowIso,
          updatedAt: nowIso,
        }
      })
    },

    async updateAnnouncement(
      id: string,
      input: { title?: string; body?: string; startsAt?: string; endsAt?: string | null; active?: boolean },
    ): Promise<AdminAnnouncementView> {
      if (!isUuid(id)) {
        throw new DataError('公告 ID 无效', 'invalid_input')
      }
      const nowIso = iso()
      return withTransaction(pool, async (client) => {
        const curRes = await client.query<{
          id: string
          title: string
          body: string
          starts_at: Date | string
          ends_at: Date | string | null
          active: boolean
          created_by: string
          created_at: Date | string
        }>(`SELECT * FROM admin_announcements WHERE id = $1 FOR UPDATE`, [id])
        const cur = curRes.rows[0]
        if (!cur) {
          throw new DataError('公告不存在', 'not_found')
        }
        const nextTitle = input.title !== undefined ? normalizeReason(input.title, 1, 60, '公告标题') : cur.title
        const nextBody = input.body !== undefined ? normalizeReason(input.body, 1, 500, '公告内容') : cur.body
        const nextStartsAt =
          input.startsAt !== undefined
            ? (() => {
                const ms = Date.parse(input.startsAt)
                if (Number.isNaN(ms)) throw new DataError('生效时间格式无效', 'invalid_input')
                return new Date(ms).toISOString()
              })()
            : toIsoRequired(cur.starts_at)
        let nextEndsAt = toIso(cur.ends_at)
        if (input.endsAt !== undefined) {
          if (input.endsAt === null || input.endsAt === '') {
            nextEndsAt = null
          } else {
            const ms = Date.parse(input.endsAt)
            if (Number.isNaN(ms) || ms <= Date.parse(nextStartsAt)) {
              throw new DataError('结束时间必须晚于生效时间', 'invalid_input')
            }
            nextEndsAt = new Date(ms).toISOString()
          }
        }
        if (nextEndsAt && Date.parse(nextEndsAt) <= Date.parse(nextStartsAt)) {
          throw new DataError('结束时间必须晚于生效时间', 'invalid_input')
        }
        const nextActive = typeof input.active === 'boolean' ? input.active : cur.active

        await client.query(
          `UPDATE admin_announcements
           SET title = $2, body = $3, starts_at = $4::timestamptz, ends_at = $5::timestamptz,
               active = $6, updated_at = $7::timestamptz
           WHERE id = $1`,
          [id, nextTitle, nextBody, nextStartsAt, nextEndsAt, nextActive, nowIso],
        )
        await writeAuditLog(client, {
          action: 'announcement_update',
          targetUserId: id,
          sliceId: null,
          meta: { announcementId: id },
          nowIso,
        })
        return {
          id,
          title: nextTitle,
          body: nextBody,
          startsAt: nextStartsAt,
          endsAt: nextEndsAt,
          active: nextActive,
          createdBy: cur.created_by,
          createdAt: toIsoRequired(cur.created_at),
          updatedAt: nowIso,
        }
      })
    },

    // ==================== V1.3-1 内测邀请码管理 ====================

    async listInvites(): Promise<{ items: AdminInviteCodeView[] }> {
      const res = await pool.query<{
        code: string
        label: string
        max_uses: number
        used_count: number
        expires_at: Date | string | null
        disabled: boolean
        created_by: string
        created_at: Date | string
      }>(
        `SELECT code, label, max_uses, used_count, expires_at, disabled, created_by, created_at
         FROM invite_codes
         ORDER BY created_at DESC, code ASC
         LIMIT 100`,
      )
      return {
        items: res.rows.map((r) => ({
          code: r.code,
          label: r.label,
          maxUses: r.max_uses,
          usedCount: r.used_count,
          expiresAt: toIso(r.expires_at),
          disabled: r.disabled,
          createdBy: r.created_by,
          createdAt: toIsoRequired(r.created_at),
        })),
      }
    },

    async createInvites(input: {
      code?: string
      count?: number
      maxUses?: number
      label?: string
      expiresInDays?: number | null
    }): Promise<{ items: AdminInviteCodeView[] }> {
      const maxUses = input.maxUses === undefined ? 1 : Math.floor(Number(input.maxUses))
      if (!Number.isInteger(maxUses) || maxUses < 1 || maxUses > 1000) {
        throw new DataError('可使用次数需在 1–1000 之间', 'invalid_input')
      }
      const label = typeof input.label === 'string' ? input.label.trim().slice(0, 40) : ''
      let expiresAt: string | null = null
      if (input.expiresInDays !== undefined && input.expiresInDays !== null) {
        const days = Math.floor(Number(input.expiresInDays))
        if (!Number.isInteger(days) || days < 1 || days > 365) {
          throw new DataError('有效天数需在 1–365 之间', 'invalid_input')
        }
        expiresAt = new Date(now() + days * 24 * 60 * 60_000).toISOString()
      }

      const customCode = input.code !== undefined && input.code.trim() !== '' ? normalizeInviteCode(input.code) : null
      if (customCode && !isValidInviteCodeFormat(customCode)) {
        throw new DataError('自定义邀请码需为 4–32 位字母、数字或连字符', 'invalid_input', 'inviteCode')
      }
      const count = customCode ? 1 : input.count === undefined ? 1 : Math.floor(Number(input.count))
      if (!Number.isInteger(count) || count < 1 || count > 20) {
        throw new DataError('单次最多生成 20 个邀请码', 'invalid_input')
      }

      const genCode = (): string => {
        const bytes = crypto.randomBytes(8)
        let part1 = ''
        let part2 = ''
        for (let i = 0; i < 4; i += 1) {
          part1 += INVITE_ALPHABET[bytes[i]! % INVITE_ALPHABET.length]!
          part2 += INVITE_ALPHABET[bytes[i + 4]! % INVITE_ALPHABET.length]!
        }
        return `GS-${part1}-${part2}`
      }

      const nowIso = iso()
      return withTransaction(pool, async (client) => {
        const created: AdminInviteCodeView[] = []
        for (let i = 0; i < count; i += 1) {
          let insertedCode: string | null = null
          if (customCode) {
            const ins = await client.query<{ code: string }>(
              `INSERT INTO invite_codes (code, label, max_uses, used_count, expires_at, disabled, created_by, created_at)
               VALUES ($1, $2, $3, 0, $4::timestamptz, false, $5, $6::timestamptz)
               ON CONFLICT (code) DO NOTHING
               RETURNING code`,
              [customCode, label, maxUses, expiresAt, config.adminOperator, nowIso],
            )
            if (ins.rows.length === 0) {
              throw new DataError('该邀请码已存在', 'conflict', 'inviteCode')
            }
            insertedCode = ins.rows[0]!.code
          } else {
            for (let attempt = 0; attempt < 8; attempt += 1) {
              const candidate = genCode()
              const ins = await client.query<{ code: string }>(
                `INSERT INTO invite_codes (code, label, max_uses, used_count, expires_at, disabled, created_by, created_at)
                 VALUES ($1, $2, $3, 0, $4::timestamptz, false, $5, $6::timestamptz)
                 ON CONFLICT (code) DO NOTHING
                 RETURNING code`,
                [candidate, label, maxUses, expiresAt, config.adminOperator, nowIso],
              )
              if (ins.rows.length > 0) {
                insertedCode = ins.rows[0]!.code
                break
              }
            }
          }
          if (!insertedCode) {
            throw new DataError('生成邀请码失败，请重试', 'internal')
          }
          created.push({
            code: insertedCode,
            label,
            maxUses,
            usedCount: 0,
            expiresAt,
            disabled: false,
            createdBy: config.adminOperator,
            createdAt: nowIso,
          })
        }

        await writeAuditLog(client, {
          action: 'invite_create',
          targetUserId: crypto.randomUUID(),
          sliceId: null,
          meta: { inviteCount: created.length, maxUses, ...(created.length === 1 ? { inviteCode: created[0]!.code } : {}) },
          nowIso,
        })

        return { items: created }
      })
    },

    async disableInvite(rawCode: string): Promise<AdminInviteCodeView> {
      const code = normalizeInviteCode(rawCode)
      if (!isValidInviteCodeFormat(code)) {
        throw new DataError('邀请码格式无效', 'invalid_input', 'inviteCode')
      }
      const nowIso = iso()
      return withTransaction(pool, async (client) => {
        const res = await client.query<{
          code: string
          label: string
          max_uses: number
          used_count: number
          expires_at: Date | string | null
          disabled: boolean
          created_by: string
          created_at: Date | string
        }>(
          `UPDATE invite_codes SET disabled = true WHERE code = $1 RETURNING *`,
          [code],
        )
        const row = res.rows[0]
        if (!row) {
          throw new DataError('邀请码不存在', 'not_found')
        }
        await writeAuditLog(client, {
          action: 'invite_disable',
          targetUserId: crypto.randomUUID(),
          sliceId: null,
          meta: { inviteCode: row.code },
          nowIso,
        })
        return {
          code: row.code,
          label: row.label,
          maxUses: row.max_uses,
          usedCount: row.used_count,
          expiresAt: toIso(row.expires_at),
          disabled: row.disabled,
          createdBy: row.created_by,
          createdAt: toIsoRequired(row.created_at),
        }
      })
    },
  }
}

export type AdminService = ReturnType<typeof createAdminService>
