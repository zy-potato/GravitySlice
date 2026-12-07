import crypto from 'node:crypto'
import type { Pool, PoolClient } from 'pg'
import {
  SLICES,
  type MeetRoomView,
  type ResponseStatus,
  type SignalStatus,
  type SignalView,
  type SliceKey,
  type TtlMinutes,
  type VisitorPublic,
} from '@/data/constants'
import { DataError } from '@/data/errors'

import type { RedisClient } from '../redis/client'

export const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const ROOM_READONLY_MS = 2 * 60 * 60_000
export const MY_ROOMS_LIMIT = 50
export const ROOM_MESSAGES_LIMIT = 200
export const SIGNAL_AUTO_REMOVE_REPORTS = 3

export type Queryable = Pool | PoolClient

export interface UserRow {
  id: string
  name: string
  avatar_seed: string
  avatar_url: string | null
  slice_id: string | null
  age_confirmed_at: Date | string | null
  is_demo: boolean
  is_registered: boolean
  status: 'guest' | 'active' | 'pending_deletion'
}

export interface SignalRow {
  id: string
  visitor_id: string
  slice: SliceKey
  lat_grid: number
  lng_grid: number
  place_label: string
  note: string
  need: number
  ttl_minutes: TtlMinutes
  status: SignalStatus
  is_demo: boolean
  source_post_id: string | null
  extended_count: number
  extended_at: Date | string | null
  expires_at: Date | string
  ended_at: Date | string | null
  created_at: Date | string
}

export interface SignalResponseRow {
  id: string
  signal_id: string
  responder_id: string
  status: 'pending' | 'accepted' | 'declined' | 'withdrawn' | 'left'
  created_at: Date | string
  updated_at: Date | string
}

export interface MeetRoomRow {
  id: string
  signal_id: string
  initiator_id: string
  responder_id: string | null
  is_group: boolean
  slice: SliceKey
  place_label: string
  last_sender_id: string | null
  last_text: string | null
  last_at: Date | string | null
  created_at: Date | string
}

export interface MeetRoomMemberRow {
  room_id: string
  user_id: string
  role: 'initiator' | 'responder'
  status: 'active' | 'left' | 'removed_by_block'
  spoke: boolean
  joined_at: Date | string
  left_at: Date | string | null
}

export interface MeetMessageRow {
  id: string
  room_id: string
  sender_id: string
  text: string
  msg_type?: string | null
  media_id?: string | null
  media_meta?: unknown
  sticker_id?: string | null
  created_at: Date | string
}

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value)
}

export function toIso(value: Date | string | null | undefined): string | null {
  if (value === null || value === undefined) return null
  if (value instanceof Date) return value.toISOString()
  const ms = Date.parse(value)
  return Number.isNaN(ms) ? null : new Date(ms).toISOString()
}

export function toIsoRequired(value: Date | string): string {
  return toIso(value) ?? new Date(0).toISOString()
}

export function toVisitorPublic(row: {
  id: string
  name: string
  avatar_seed: string
  is_demo?: boolean
  slice_id?: string | null
  avatar_url?: string | null
}): VisitorPublic {
  return {
    id: row.id,
    name: row.name,
    avatarSeed: row.avatar_seed,
    isDemo: Boolean(row.is_demo),
    ...(row.slice_id ? { sliceId: row.slice_id } : {}),
    ...(row.avatar_url ? { avatarUrl: row.avatar_url } : {}),
  }
}

export function mapViewerResponseStatus(
  rawStatus: string | null | undefined,
): ResponseStatus | null {
  if (rawStatus === 'pending' || rawStatus === 'accepted' || rawStatus === 'declined') {
    return rawStatus
  }
  return null
}

let activeUserNowFn: () => number = () => Date.now()

/** 由 buildServer 注入时钟源（便于单测/API 测试通过 ctx.advance 推进时间并验证处罚惰性过期） */
export function configureActiveUserClock(nowFn: () => number): () => void {
  activeUserNowFn = nowFn
  return () => {
    if (activeUserNowFn === nowFn) {
      activeUserNowFn = () => Date.now()
    }
  }
}

export interface ActiveUserOptions {
  /**
   * 为 true 时按写路径校验：同时拦截游客（403 auth_required）、禁言（mute）与封禁（ban）；
   * 为 false（默认，只读路径）仅拦截 ban，放行游客与 mute。
   */
  write?: boolean
  /**
   * V1.3-3：为 true 时强制正式账号（游客抛 403 auth_required），但允许 mute 用户执行自清理写操作（删帖/删评/折叠/撤回/退房/拉黑等）。
   * V1.4-5 起取消游客访问，requireActiveUser 默认强制正式账号，除非显式传 allowGuest: true。
   */
  registered?: boolean
  /** V1.4-5：仅允许存量游客过渡路径显式开启，业务读写默认 false */
  allowGuest?: boolean
}

export async function requireActiveUser(
  queryable: Queryable,
  userId: string,
  forUpdate = false,
  options?: ActiveUserOptions,
): Promise<UserRow> {
  if (!isUuid(userId)) {
    throw new DataError('身份校验失败，请重新进入', 'unauthorized')
  }
  const lock = forUpdate ? ' FOR UPDATE' : ''
  // V1.2-7 + V1.3-3：通过部分唯一索引 idx_admin_penalties_active_user 以 O(1) 标量子查询附带检查生效中处罚，
  // 同时读取 is_registered：write/registered 路径直接拒绝游客（403 auth_required）；ban 全链路拦截，mute 仅在 write=true 拦截
  const res = await queryable.query<
    UserRow & {
      active_penalty_kind: 'mute' | 'ban' | null
      active_penalty_ends_at: Date | string | null
    }
  >(
    `SELECT u.id, u.name, u.avatar_seed, u.avatar_url, u.slice_id, u.age_confirmed_at, u.is_demo, u.is_registered, u.status,
            (SELECT p.kind FROM admin_penalties p WHERE p.user_id = u.id AND p.status = 'active' LIMIT 1) AS active_penalty_kind,
            (SELECT p.ends_at FROM admin_penalties p WHERE p.user_id = u.id AND p.status = 'active' LIMIT 1) AS active_penalty_ends_at
     FROM users u
     WHERE u.id = $1 AND u.is_demo = false${lock}`,
    [userId],
  )
  const user = res.rows[0]
  if (!user) {
    throw new DataError('身份校验失败，请重新进入', 'unauthorized')
  }
  if (!options?.allowGuest && !user.is_registered) {
    throw new DataError('请先登录正式账号', 'auth_required')
  }
  if (user.active_penalty_kind) {
    const endsIso = toIso(user.active_penalty_ends_at)
    const endsMs = endsIso ? Date.parse(endsIso) : null
    const expired = endsMs !== null && !Number.isNaN(endsMs) && endsMs <= activeUserNowFn()
    if (!expired && (user.active_penalty_kind === 'ban' || options?.write === true)) {
      const kindLabel = user.active_penalty_kind === 'ban' ? '封禁' : '禁言'
      const untilText = endsIso ? `至 ${endsIso.slice(0, 16).replace('T', ' ')} UTC` : '（永久）'
      throw new DataError(`账号已被${kindLabel}${untilText}，如有异议请提交申诉`, 'forbidden')
    }
  }
  return user
}

/** 业务写路径专用身份守卫：拦截游客（403 auth_required）、禁言（mute）与封禁（ban） */
export function requireWritableUser(
  queryable: Queryable,
  userId: string,
  forUpdate = false,
): Promise<UserRow> {
  return requireActiveUser(queryable, userId, forUpdate, { write: true, registered: true })
}

/** V1.3-3：强制正式账号守卫（拦截游客 403 auth_required 与封禁 ban，放行禁言用户的自清理写路径） */
export function requireRegisteredUser(
  queryable: Queryable,
  userId: string,
  forUpdate = false,
): Promise<UserRow> {
  return requireActiveUser(queryable, userId, forUpdate, { registered: true })
}

export async function lazyExpireSignals(
  queryable: Queryable,
  nowIso: string,
  scope?: { signalId?: string; visitorId?: string },
): Promise<void> {
  if (scope?.signalId) {
    if (!isUuid(scope.signalId)) return
    await queryable.query(
      `UPDATE signals
       SET status = 'expired', ended_at = expires_at
       WHERE id = $1 AND status = 'active' AND expires_at <= $2::timestamptz`,
      [scope.signalId, nowIso],
    )
    return
  }
  if (scope?.visitorId) {
    if (!isUuid(scope.visitorId)) return
    await queryable.query(
      `UPDATE signals
       SET status = 'expired', ended_at = expires_at
       WHERE visitor_id = $1 AND status = 'active' AND expires_at <= $2::timestamptz`,
      [scope.visitorId, nowIso],
    )
    return
  }
  await queryable.query(
    `UPDATE signals
     SET status = 'expired', ended_at = expires_at
     WHERE status = 'active' AND expires_at <= $1::timestamptz`,
    [nowIso],
  )
}

export async function areUsersBlocked(
  queryable: Queryable,
  aId: string,
  bId: string,
): Promise<boolean> {
  if (!isUuid(aId) || !isUuid(bId)) return false
  const res = await queryable.query<{ ok: number }>(
    `SELECT 1 AS ok
     FROM blocks
     WHERE (blocker_id = $1 AND blocked_id = $2)
        OR (blocker_id = $2 AND blocked_id = $1)
     LIMIT 1`,
    [aId, bId],
  )
  return res.rows.length > 0
}

export async function consumeRateBucket(
  redis: RedisClient,
  key: string,
  nowMs: number,
  windowMs: number,
  limit: number,
  reason: string,
): Promise<void> {
  const res = await redis.gsSlidingWindow(
    key,
    String(nowMs),
    String(windowMs),
    String(limit),
    'consume',
    `${nowMs}:${crypto.randomUUID()}`,
  )
  if (res < 0) {
    throw new DataError(reason, 'rate_limited')
  }
}

export function sliceNameOf(slice: SliceKey): string {
  return SLICES.find((item) => item.key === slice)?.name ?? ''
}

export function buildSignalView(
  row: SignalRow,
  initiator: VisitorPublic,
  counts: {
    responseCount: number
    acceptedCount: number
    myResponse: ResponseStatus | null
    initiatorIsBuddy: boolean
  },
): SignalView {
  return {
    id: row.id,
    slice: row.slice,
    initiator,
    placeLabel: row.place_label,
    note: row.note,
    need: row.need,
    remaining: Math.max(0, row.need - counts.acceptedCount),
    ttlMinutes: row.ttl_minutes,
    status: row.status,
    isDemo: Boolean(row.is_demo),
    responseCount: counts.responseCount,
    myResponse: counts.myResponse,
    initiatorIsBuddy: counts.initiatorIsBuddy,
    expiresAt: toIsoRequired(row.expires_at),
    endedAt: toIso(row.ended_at),
    createdAt: toIsoRequired(row.created_at),
    sourcePostId: row.source_post_id ?? null,
    ...(row.extended_count > 0 ? { extended: true } : {}),
  }
}

export function computeReadOnly(signalStatus: SignalStatus, endedAtIso: string | null, nowMs: number): {
  readOnly: boolean
  readOnlyAt: string | null
} {
  if (!endedAtIso) {
    if (signalStatus === 'active') return { readOnly: false, readOnlyAt: null }
    return { readOnly: false, readOnlyAt: null }
  }
  const roMs = Date.parse(endedAtIso) + ROOM_READONLY_MS
  return {
    readOnly: nowMs > roMs,
    readOnlyAt: new Date(roMs).toISOString(),
  }
}

export function orderedBuddyPair(x: string, y: string): [string, string] {
  return x < y ? [x, y] : [y, x]
}

export type MeetRoomViewBuilderInput = {
  room: MeetRoomRow
  signalStatus: SignalStatus
  signalEndedAt: string | null
  signalIsDemo: boolean
  role: 'initiator' | 'responder'
  peer: VisitorPublic
  lastMessage: MeetRoomView['lastMessage']
  met: boolean
  myWish: boolean
  isBuddy: boolean
  nowMs: number
  members?: VisitorPublic[]
  memberCount?: number
  memberBuddyStates?: Record<string, { myWish: boolean; isBuddy: boolean }>
}

export function buildMeetRoomView(input: MeetRoomViewBuilderInput): MeetRoomView {
  const { readOnly, readOnlyAt } = computeReadOnly(input.signalStatus, input.signalEndedAt, input.nowMs)
  const base: MeetRoomView = {
    id: input.room.id,
    signalId: input.room.signal_id,
    role: input.role,
    peer: input.peer,
    slice: input.room.slice,
    placeLabel: input.room.place_label,
    isDemo: input.signalIsDemo || input.peer.isDemo,
    signalStatus: input.signalStatus,
    readOnly,
    readOnlyAt,
    lastMessage: input.lastMessage,
    lastActivityAt: input.lastMessage?.createdAt ?? toIsoRequired(input.room.created_at),
    createdAt: toIsoRequired(input.room.created_at),
    met: input.met,
    myWish: input.myWish,
    isBuddy: input.isBuddy,
  }
  if (input.room.is_group) {
    base.isGroup = true
    if (input.members) base.members = input.members
    if (input.memberCount !== undefined) base.memberCount = input.memberCount
    if (input.memberBuddyStates) base.memberBuddyStates = input.memberBuddyStates
  }
  return base
}
