import crypto from 'node:crypto'
import type { Pool, PoolClient } from 'pg'
import {
  NEARBY_LIMIT,
  PLACE_CITY_MAX,
  PLACE_DETAIL_MAX,
  PLACE_HITS_MAX,
  PLACE_NAME_MAX,
  PLACE_QUERY_MAX,
  RADIUS_OPTIONS,
  SIGNAL_EXTEND_MINUTES,
  SIGNAL_NOTE_MAX,
  SLICES,
  TTL_MINUTES,
  MAX_ACTIVE_SIGNALS,
  normalizeSourcePostId,
  type DataErrorField,
  type EmitSignalInput,
  type MeetRoom,
  type NearbyQuery,
  type NearbySignal,
  type PlaceHit,
  type PlaceSearchOptions,
  type Response,
  type ResponseView,
  type SignalView,
  type SliceKey,
  type TtlMinutes,
} from '@/data/constants'
import { DataError } from '@/data/errors'
import { bandOrder, distanceBand } from '@/lib/distance'
import { snapToGrid } from '@/lib/grid'
import { haversineMeters } from '@/lib/haversine'
import { CITIES, PLACES, nearestCity } from '@/lib/places'
import { containsSensitive } from '@/lib/sensitive'

import type { AuditEnqueuer } from '../agent/auditEnqueue'
import type { ServerConfig } from '../config'
import { onCommit, withTransaction } from '../db/pool'
import type { ModerationService } from '../moderation'
import { publishRealtime } from '../realtime/publisher'
import type { RedisClient } from '../redis/client'
import type { FunnelService } from './funnel.service'
import { hmacSha256Hex } from '../security/crypto'
import { markRecommendProfileDirty } from './recommend.shared'
import { emitConversionNotification } from './notification.shared'
import {
  areUsersBlocked,
  buildSignalView,
  consumeRateBucket,
  isUuid,
  lazyExpireSignals,
  mapViewerResponseStatus,
  requireActiveUser,
  requireRegisteredUser,
  requireWritableUser,
  sliceNameOf,
  toIso,
  toIsoRequired,
  toVisitorPublic,
  type MeetRoomRow,
  type Queryable,
  type SignalResponseRow,
  type SignalRow,
} from './signal.shared'
import { canViewerSeePost, visiblePostWhereSql } from './plaza.shared'

const SIGNAL_GRID_METERS = 200
const ORIGIN_GRID_METERS = 100
const ORIGIN_WINDOW_MS = 10 * 60_000
const ORIGIN_VISITOR_LIMIT = 8
const ORIGIN_IP_LIMIT = 40
const EMIT_WINDOW_MS = 60 * 60_000
const EMIT_VISITOR_LIMIT = 10
const EMIT_IP_LIMIT = 30
const RESPOND_WINDOW_MS = 10 * 60_000
const RESPOND_VISITOR_LIMIT = 30

const BUILTIN_ORIGIN_CELLS: ReadonlySet<string> = new Set(
  PLACES.map((p) => {
    const snapped = snapToGrid(p.lat, p.lng, ORIGIN_GRID_METERS)
    return `${snapped.lat.toFixed(6)},${snapped.lng.toFixed(6)}`
  }),
)

function clipChars(text: string, max: number): string {
  const chars = [...text]
  return chars.length > max ? chars.slice(0, max).join('') : text
}

function checkTextField(text: string, max: number, label: string, field: DataErrorField): void {
  if ([...text].length > max) {
    throw new DataError(`${label}不能超过 ${max} 字`, 'invalid_input', field)
  }
  const hit = containsSensitive(text)
  if (hit) {
    throw new DataError(`${label}包含敏感词「${hit}」，请修改后重试`, 'invalid_input', field)
  }
}

function validateLatLng(lat: unknown, lng: unknown, asEmitField: boolean): { lat: number; lng: number } {
  if (
    typeof lat !== 'number' ||
    typeof lng !== 'number' ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < -90 ||
    lat > 90 ||
    lng < -180 ||
    lng > 180
  ) {
    throw new DataError(
      '定位坐标无效，请重新定位或手动选择地标',
      'invalid_input',
      asEmitField ? 'place' : undefined,
    )
  }
  return { lat, lng }
}

function validateSlice(slice: unknown, field?: DataErrorField): SliceKey {
  if (typeof slice !== 'string' || !SLICES.some((s) => s.key === slice)) {
    throw new DataError('未知的话题', 'invalid_input', field)
  }
  return slice as SliceKey
}

function compareNearbySignals(a: NearbySignal, b: NearbySignal): number {
  return (
    bandOrder[a.distanceBand] - bandOrder[b.distanceBand] ||
    (a.initiatorIsBuddy === b.initiatorIsBuddy ? 0 : a.initiatorIsBuddy ? -1 : 1) ||
    (a.isDemo === b.isDemo ? 0 : a.isDemo ? 1 : -1) ||
    b.createdAt.localeCompare(a.createdAt)
  )
}

function toResponseApi(row: SignalResponseRow): Response {
  const status = mapViewerResponseStatus(row.status) ?? 'pending'
  return {
    id: row.id,
    signalId: row.signal_id,
    responderId: row.responder_id,
    status,
    createdAt: toIsoRequired(row.created_at),
  }
}

export interface SignalServiceDeps {
  pool: Pool
  redis: RedisClient
  config: ServerConfig
  now: () => number
  moderationService?: ModerationService
  funnelService?: FunnelService
  auditEnqueuer?: AuditEnqueuer
}

/** V1.2-5：信号当前回应者（pending / accepted），用于结束、续时后的实时通知 */
async function listLiveResponderIds(client: PoolClient, signalId: string): Promise<string[]> {
  const res = await client.query<{ responder_id: string }>(
    `SELECT responder_id FROM signal_responses WHERE signal_id = $1 AND status IN ('pending', 'accepted')`,
    [signalId],
  )
  return res.rows.map((r) => r.responder_id)
}

export function createSignalService(deps: SignalServiceDeps) {
  const { pool, redis, config, now, moderationService, funnelService, auditEnqueuer } = deps
  const iso = () => new Date(now()).toISOString()

  async function loadSignalView(
    queryable: Queryable,
    signalRow: SignalRow,
    viewerId: string,
  ): Promise<SignalView> {
    const uRes = await queryable.query<{
      id: string
      name: string
      avatar_seed: string
      is_demo: boolean
      slice_id: string | null
      avatar_url: string | null
    }>(
      `SELECT id, name, avatar_seed, is_demo, slice_id, avatar_url FROM users WHERE id = $1`,
      [signalRow.visitor_id],
    )
    const owner = uRes.rows[0]
    const initiator = owner
      ? toVisitorPublic(owner)
      : { id: signalRow.visitor_id, name: '切片用户', avatarSeed: 'default', isDemo: false }

    const cRes = await queryable.query<{
      response_count: number
      accepted_count: number
      my_response_status: string | null
      initiator_is_buddy: boolean
    }>(
      `SELECT
         COALESCE((
           SELECT COUNT(*) FROM signal_responses r
           WHERE r.signal_id = $1
             AND r.status IN ('pending', 'accepted')
             AND NOT EXISTS (
               SELECT 1 FROM blocks b
               WHERE (b.blocker_id = $2::uuid AND b.blocked_id = r.responder_id)
                  OR (b.blocker_id = r.responder_id AND b.blocked_id = $2::uuid)
             )
         ), 0)::int AS response_count,
         COALESCE((
           SELECT COUNT(*) FROM signal_responses r
           WHERE r.signal_id = $1
             AND r.status = 'accepted'
             AND NOT EXISTS (
               SELECT 1 FROM blocks b
               WHERE (b.blocker_id = $2::uuid AND b.blocked_id = r.responder_id)
                  OR (b.blocker_id = r.responder_id AND b.blocked_id = $2::uuid)
             )
         ), 0)::int AS accepted_count,
         (
           SELECT r.status FROM signal_responses r
           WHERE r.signal_id = $1 AND r.responder_id = $3::uuid
         ) AS my_response_status,
         CASE WHEN $2::uuid = $3::uuid THEN false ELSE EXISTS (
           SELECT 1 FROM buddies bd
           WHERE bd.a_id = LEAST($2::uuid, $3::uuid)
             AND bd.b_id = GREATEST($2::uuid, $3::uuid)
         ) END AS initiator_is_buddy`,
      [signalRow.id, signalRow.visitor_id, viewerId],
    )
    const row = cRes.rows[0]!
    const visiblePosts = await resolveVisibleSourcePostIds(queryable, [signalRow.source_post_id], viewerId)
    const scopedRow =
      signalRow.source_post_id && !visiblePosts.has(signalRow.source_post_id)
        ? { ...signalRow, source_post_id: null }
        : signalRow
    return buildSignalView(scopedRow, initiator, {
      responseCount: row.response_count,
      acceptedCount: row.accepted_count,
      myResponse: viewerId === signalRow.visitor_id ? null : mapViewerResponseStatus(row.my_response_status),
      initiatorIsBuddy: Boolean(row.initiator_is_buddy),
    })
  }

  /** 批量折算信号引用的 sourcePostId 对当前查看者的可见性（无引用批次对 posts 表零查询，DATA §30.2） */
  async function resolveVisibleSourcePostIds(
    queryable: Queryable,
    rawIds: readonly (string | null)[],
    viewerId: string,
  ): Promise<Set<string>> {
    const ids = [...new Set(rawIds.filter((id): id is string => typeof id === 'string' && isUuid(id)))]
    const visible = new Set<string>()
    if (ids.length === 0 || !isUuid(viewerId)) return visible
    const res = await queryable.query<{ id: string }>(
      `SELECT p.id FROM posts p WHERE p.id = ANY($1::uuid[]) AND ${visiblePostWhereSql('p', '$2::uuid')}`,
      [ids, viewerId],
    )
    for (const r of res.rows) visible.add(r.id)
    return visible
  }

  /** 在信号行锁内统计当前有效已接纳人数（实时剔除双向拉黑成员，确保 block 后释放名额一致） */
  async function countAcceptedActive(client: PoolClient, signalId: string, ownerId: string): Promise<number> {
    const res = await client.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt
       FROM signal_responses r
       WHERE r.signal_id = $1
         AND r.status = 'accepted'
         AND NOT EXISTS (
           SELECT 1 FROM blocks b
           WHERE (b.blocker_id = $2 AND b.blocked_id = r.responder_id)
              OR (b.blocker_id = r.responder_id AND b.blocked_id = $2)
         )`,
      [signalId, ownerId],
    )
    return res.rows[0]?.cnt ?? 0
  }

  /** 悲观行锁 + 惰性过期合一：先用 FOR UPDATE 锁住目标信号行，若已到 expires_at 则在同一事务内原地收敛为 expired */
  async function lockAndExpireSignal(
    client: PoolClient,
    signalId: string,
    nowMs: number,
  ): Promise<SignalRow | null> {
    const res = await client.query<SignalRow>(`SELECT * FROM signals WHERE id = $1 FOR UPDATE`, [signalId])
    const signal = res.rows[0]
    if (!signal) return null
    if (signal.status === 'active') {
      const expiresAtMs = Date.parse(toIsoRequired(signal.expires_at))
      if (!Number.isNaN(expiresAtMs) && nowMs >= expiresAtMs) {
        const upd = await client.query<SignalRow>(
          `UPDATE signals SET status = 'expired', ended_at = expires_at WHERE id = $1 RETURNING *`,
          [signalId],
        )
        return upd.rows[0] ?? signal
      }
    }
    return signal
  }

  return {
    async getNearbySignals(
      viewerId: string,
      query: NearbyQuery,
      clientIp: string,
    ): Promise<NearbySignal[]> {
      await requireActiveUser(pool, viewerId)
      const slice = validateSlice(query?.slice)
      const rawOrigin = query?.origin
      const { lat, lng } = validateLatLng(rawOrigin?.lat, rawOrigin?.lng, false)
      if (
        typeof query?.radiusMeters !== 'number' ||
        !(RADIUS_OPTIONS as readonly number[]).includes(query.radiusMeters)
      ) {
        throw new DataError('无效的搜索半径', 'invalid_input')
      }

      // 查询原点同样先吸附到 100m 网格；非内置白名单地点走 Redis ZSet+Lua 双键滑窗防多点探测三角定位
      const origin = snapToGrid(lat, lng, ORIGIN_GRID_METERS)
      const cellCoord = `${origin.lat.toFixed(6)},${origin.lng.toFixed(6)}`
      if (!BUILTIN_ORIGIN_CELLS.has(cellCoord)) {
        const cellHash = hmacSha256Hex(config.authPepper, `gs-cell-v1:${cellCoord}`).slice(0, 16)
        const ipHash = clientIp ? hmacSha256Hex(config.authPepper, `gs-ip-v1:${clientIp}`).slice(0, 16) : ''
        const allowed = await redis.gsOriginSlidingWindow(
          `gs:rl:origin:v:${viewerId}`,
          ipHash ? `gs:rl:origin:ip:${ipHash}` : 'gs:rl:origin:ip:none',
          String(now()),
          String(ORIGIN_WINDOW_MS),
          String(ORIGIN_VISITOR_LIMIT),
          String(ORIGIN_IP_LIMIT),
          cellHash,
          ipHash ? '1' : '0',
        )
        if (allowed !== 1) {
          throw new DataError('换位置太频繁了，稍后再试', 'rate_limited')
        }
      }

      const nowIso = iso()
      await lazyExpireSignals(pool, nowIso)

      type NearbyQueryRow = SignalRow & {
        init_name: string
        init_avatar_seed: string
        init_avatar_url: string | null
        init_slice_id: string | null
        init_is_demo: boolean
        my_response_status: string | null
        response_count: number
        accepted_count: number
        initiator_is_buddy: boolean
      }

      // 核心空间查询：
      // 1. LEFT JOIN LATERAL 为每条命中信号单次聚合有效回应与已通过人数，彻底避免 N+1 子查询往返；
      // 2. ST_DWithin(..., false) 使用球面近似配合 radius*1.005 放宽 0.5% 做索引粗筛，命中 idx_signals_geom_gist 部分 GiST 索引；
      // 3. 查询返回后由应用层 haversineMeters 与请求半径做精确复核，保证双端（PG/local）距离档边界完全一致。
      const res = await pool.query<NearbyQueryRow>(
        `SELECT s.*,
                u.name AS init_name,
                u.avatar_seed AS init_avatar_seed,
                u.avatar_url AS init_avatar_url,
                u.slice_id AS init_slice_id,
                u.is_demo AS init_is_demo,
                my_r.status AS my_response_status,
                COALESCE(cnt.resp_count, 0)::int AS response_count,
                COALESCE(cnt.acc_count, 0)::int AS accepted_count,
                EXISTS (
                  SELECT 1 FROM buddies bd
                  WHERE bd.a_id = LEAST($1::uuid, s.visitor_id)
                    AND bd.b_id = GREATEST($1::uuid, s.visitor_id)
                ) AS initiator_is_buddy
         FROM signals s
         JOIN users u ON u.id = s.visitor_id
         LEFT JOIN signal_responses my_r
           ON my_r.signal_id = s.id AND my_r.responder_id = $1::uuid
         LEFT JOIN LATERAL (
           SELECT
             COUNT(*) FILTER (
               WHERE r.status IN ('pending', 'accepted')
                 AND NOT EXISTS (
                   SELECT 1 FROM blocks b
                   WHERE (b.blocker_id = s.visitor_id AND b.blocked_id = r.responder_id)
                      OR (b.blocker_id = r.responder_id AND b.blocked_id = s.visitor_id)
                 )
             ) AS resp_count,
             COUNT(*) FILTER (
               WHERE r.status = 'accepted'
                 AND NOT EXISTS (
                   SELECT 1 FROM blocks b
                   WHERE (b.blocker_id = s.visitor_id AND b.blocked_id = r.responder_id)
                      OR (b.blocker_id = r.responder_id AND b.blocked_id = s.visitor_id)
                 )
             ) AS acc_count
           FROM signal_responses r
           WHERE r.signal_id = s.id
         ) cnt ON true
         WHERE s.status = 'active'
           AND s.slice = $2
           AND s.visitor_id <> $1::uuid
           AND s.expires_at > $3::timestamptz
           AND NOT EXISTS (
             SELECT 1 FROM blocks b
             WHERE (b.blocker_id = $1::uuid AND b.blocked_id = s.visitor_id)
                OR (b.blocker_id = s.visitor_id AND b.blocked_id = $1::uuid)
           )
           AND ST_DWithin(
             s.geom,
             ST_SetSRID(ST_MakePoint($4, $5), 4326)::geography,
             $6,
             false
           )`,
        [viewerId, slice, nowIso, origin.lng, origin.lat, query.radiusMeters * 1.005],
      )

      const visibleSourcePosts = await resolveVisibleSourcePostIds(
        pool,
        res.rows.map((r) => r.source_post_id),
        viewerId,
      )
      const result: NearbySignal[] = []
      for (const row of res.rows) {
        const meters = haversineMeters(origin.lat, origin.lng, row.lat_grid, row.lng_grid)
        if (meters > query.radiusMeters) continue
        const initiator = toVisitorPublic({
          id: row.visitor_id,
          name: row.init_name,
          avatar_seed: row.init_avatar_seed,
          avatar_url: row.init_avatar_url,
          slice_id: row.init_slice_id,
          is_demo: row.init_is_demo,
        })
        const scopedRow =
          row.source_post_id && !visibleSourcePosts.has(row.source_post_id)
            ? { ...row, source_post_id: null }
            : row
        const view = buildSignalView(scopedRow, initiator, {
          responseCount: row.response_count,
          acceptedCount: row.accepted_count,
          myResponse: mapViewerResponseStatus(row.my_response_status),
          initiatorIsBuddy: Boolean(row.initiator_is_buddy),
        })
        result.push({ ...view, distanceBand: distanceBand(meters) })
      }
      result.sort(compareNearbySignals)
      return result.slice(0, NEARBY_LIMIT)
    },

    async emitSignal(
      visitorId: string,
      input: EmitSignalInput,
      clientIp: string,
    ): Promise<SignalView> {
      const user = await requireWritableUser(pool, visitorId)
      if (!user.age_confirmed_at) {
        throw new DataError('请先确认年满 18 岁', 'forbidden')
      }
      if (user.status === 'pending_deletion') {
        throw new DataError('账号正在注销冷静期，撤销注销后才能发起信号', 'forbidden')
      }

      const placeLabel = typeof input?.placeLabel === 'string' ? input.placeLabel.trim() : ''
      if (!placeLabel) {
        throw new DataError('请填写一个模糊地标', 'invalid_input', 'placeLabel')
      }
      checkTextField(placeLabel, 30, '地标', 'placeLabel')

      const note = typeof input?.note === 'string' ? input.note.trim() : ''
      checkTextField(note, SIGNAL_NOTE_MAX, '一句话', 'note')

      // V1.3-2：信号一句话与模糊地标云端机审
      const sigModText = [note, placeLabel].filter(Boolean).join('\n')
      const sigModVerdict =
        moderationService && sigModText ? await moderationService.moderateText('signal', sigModText) : null
      if (sigModVerdict?.decision === 'block') {
        throw new DataError('一句话包含违规信息，请修改后重试', 'invalid_input', 'note')
      }

      const slice = validateSlice(input?.slice, 'slice')
      const { lat, lng } = validateLatLng(input?.lat, input?.lng, true)

      if (typeof input?.need !== 'number' || !Number.isInteger(input.need) || input.need < 1 || input.need > 9) {
        throw new DataError('还缺的人数需要是 1–9 的整数', 'invalid_input', 'need')
      }
      if (
        typeof input?.ttlMinutes !== 'number' ||
        !(TTL_MINUTES as readonly number[]).includes(input.ttlMinutes)
      ) {
        throw new DataError('有效期只能是 15/30/60/120 分钟', 'invalid_input', 'ttl')
      }
      const requestedSourcePostId = normalizeSourcePostId(input.sourcePostId)
      const sourcePostId = requestedSourcePostId && isUuid(requestedSourcePostId) ? requestedSourcePostId : null

      const nowMs = now()
      await consumeRateBucket(
        redis,
        `gs:rl:emit:v:${visitorId}`,
        nowMs,
        EMIT_WINDOW_MS,
        EMIT_VISITOR_LIMIT,
        '发得太频繁了，稍后再试',
      )
      if (clientIp) {
        const ipHash = hmacSha256Hex(config.authPepper, `gs-ip-v1:${clientIp}`).slice(0, 16)
        await consumeRateBucket(
          redis,
          `gs:rl:emit:ip:${ipHash}`,
          nowMs,
          EMIT_WINDOW_MS,
          EMIT_IP_LIMIT,
          '发得太频繁了，稍后再试',
        )
      }

      const snapped = snapToGrid(lat, lng, SIGNAL_GRID_METERS)
      const createdAtIso = new Date(nowMs).toISOString()
      const expiresAtIso = new Date(nowMs + (input.ttlMinutes as TtlMinutes) * 60_000).toISOString()
      const signalId = crypto.randomUUID()

      let inserted: SignalRow
      try {
        inserted = await withTransaction(pool, async (client) => {
          const lockedUser = await requireWritableUser(client, visitorId, true)
          if (!lockedUser.age_confirmed_at) {
            throw new DataError('请先确认年满 18 岁', 'forbidden')
          }
          if (lockedUser.status === 'pending_deletion') {
            throw new DataError('账号正在注销冷静期，撤销注销后才能发起信号', 'forbidden')
          }

          await lazyExpireSignals(client, createdAtIso, { visitorId })

          const activeRes = await client.query<{ slice: SliceKey }>(
            `SELECT slice FROM signals WHERE visitor_id = $1 AND status = 'active'`,
            [visitorId],
          )
          if (activeRes.rows.some((r) => r.slice === slice)) {
            throw new DataError(
              `你已有一条进行中的「${sliceNameOf(slice)}」信号，结束它后再发`,
              'conflict',
              'slice',
            )
          }
          if (activeRes.rows.length >= MAX_ACTIVE_SIGNALS) {
            throw new DataError(
              `最多同时进行 ${MAX_ACTIVE_SIGNALS} 条信号，先结束一条再发`,
              'conflict',
              'slice',
            )
          }

          // 若信号由广场帖子转化而来：核验原帖存在且对发起人可见才建立引用并登记 post_conversions，否则降级无引用照发（DATA §27.1）
          let verifiedSourcePostId: string | null = null
          let verifiedSourcePostAuthorId: string | null = null
          if (sourcePostId) {
            const visiblePost = await canViewerSeePost(client, sourcePostId, visitorId)
            if (visiblePost) {
              verifiedSourcePostId = visiblePost.id
              verifiedSourcePostAuthorId = visiblePost.author_id
            }
          }

          const insRes = await client.query<SignalRow>(
            `INSERT INTO signals (
               id, visitor_id, slice, lat_grid, lng_grid, geom,
               place_label, note, need, ttl_minutes, status, is_demo,
               source_post_id, extended_count, expires_at, created_at, city_id
             )
             VALUES (
               $1, $2, $3, $4, $5, ST_SetSRID(ST_MakePoint($5, $4), 4326)::geography,
               $6, $7, $8, $9, 'active', false,
               $10, 0, $11::timestamptz, $12::timestamptz, $13
             )
             RETURNING *`,
            [
              signalId,
              visitorId,
              slice,
              snapped.lat,
              snapped.lng,
              placeLabel,
              note,
              input.need,
              input.ttlMinutes,
              verifiedSourcePostId,
              expiresAtIso,
              createdAtIso,
              // V1.3-4 城市风向 / 大屏城市排行：只存由吸附网格推出的内置城市 id（80km 内无城市为 NULL），读路径零坐标
              nearestCity(snapped.lat, snapped.lng)?.id ?? null,
            ],
          )
          if (sigModVerdict?.decision === 'review' && moderationService) {
            await moderationService.enqueueTask(client, {
              targetType: 'signal',
              targetId: signalId,
              ownerId: visitorId,
              scene: 'signal',
              verdict: sigModVerdict,
              snippet: sigModText,
            })
          }
          if (verifiedSourcePostId) {
            await client.query(
              `INSERT INTO post_conversions (signal_id, post_id, visitor_id, created_at)
               VALUES ($1, $2, $3, $4::timestamptz)
               ON CONFLICT (signal_id) DO NOTHING`,
              [signalId, verifiedSourcePostId, visitorId, createdAtIso],
            )
            await client.query(`UPDATE posts SET signal_count = signal_count + 1 WHERE id = $1`, [
              verifiedSourcePostId,
            ])
            if (funnelService) {
              onCommit(client, () => {
                void funnelService.recordEvent('converts', { slice })
              })
            }
            if (verifiedSourcePostAuthorId) {
              await emitConversionNotification(
                client,
                verifiedSourcePostAuthorId,
                visitorId,
                verifiedSourcePostId,
                signalId,
                createdAtIso,
              )
            }
          }
          if (auditEnqueuer) {
            onCommit(client, () => {
              auditEnqueuer.enqueueAudit({ type: 'signal', id: signalId, contentVersion: 0 })
            })
          }
          return insRes.rows[0]!
        })
      } catch (err) {
        const pgErr = err as { code?: string; constraint?: string }
        if (pgErr?.code === '23505' && pgErr.constraint === 'idx_signals_active_user_slice') {
          throw new DataError(
            `你已有一条进行中的「${sliceNameOf(slice)}」信号，结束它后再发`,
            'conflict',
            'slice',
          )
        }
        throw err
      }

      void markRecommendProfileDirty(redis, visitorId)
      return buildSignalView(inserted, toVisitorPublic(user), {
        responseCount: 0,
        acceptedCount: 0,
        myResponse: null,
        initiatorIsBuddy: false,
      })
    },

    async collapseSignal(visitorId: string, signalId: string): Promise<void> {
      await requireRegisteredUser(pool, visitorId)
      if (!isUuid(signalId)) {
        throw new DataError('信号不存在', 'not_found')
      }
      const nowMs = now()
      const nowIso = new Date(nowMs).toISOString()

      await withTransaction(pool, async (client) => {
        const signal = await lockAndExpireSignal(client, signalId, nowMs)
        if (!signal) {
          throw new DataError('信号不存在', 'not_found')
        }
        if (signal.visitor_id !== visitorId) {
          throw new DataError('只能结束自己发起的信号', 'forbidden')
        }
        if (signal.status !== 'active') {
          throw new DataError('该信号已经结束', 'conflict')
        }
        await client.query(
          `UPDATE signals SET status = 'collapsed', ended_at = $2::timestamptz WHERE id = $1`,
          [signalId, nowIso],
        )
        // V1.2-5：提交后通知当前回应者（pending / accepted）信号已结束
        const responders = await listLiveResponderIds(client, signalId)
        onCommit(client, () => publishRealtime(redis, responders, 'signal', { signalId }))
      })
    },

    async extendSignal(visitorId: string, signalId: string, addMinutes = SIGNAL_EXTEND_MINUTES): Promise<SignalView> {
      if (addMinutes !== SIGNAL_EXTEND_MINUTES) {
        throw new DataError('每次续时固定为 30 分钟', 'invalid_input', 'ttl')
      }
      await requireWritableUser(pool, visitorId)
      if (!isUuid(signalId)) {
        throw new DataError('信号不存在', 'not_found')
      }
      const nowMs = now()
      const nowIso = new Date(nowMs).toISOString()

      const updated = await withTransaction(pool, async (client) => {
        const signal = await lockAndExpireSignal(client, signalId, nowMs)
        if (!signal) {
          throw new DataError('信号不存在', 'not_found')
        }
        if (signal.visitor_id !== visitorId) {
          throw new DataError('只有发起人能为信号续时', 'forbidden')
        }
        if (signal.status !== 'active') {
          throw new DataError('信号已结束，无法续时', 'conflict')
        }
        if (signal.extended_count > 0) {
          throw new DataError('每条信号最多续时 1 次', 'conflict')
        }
        const res = await client.query<SignalRow>(
          `UPDATE signals
           SET expires_at = expires_at + interval '30 minutes',
               extended_count = 1,
               extended_at = $2::timestamptz
           WHERE id = $1
           RETURNING *`,
          [signalId, nowIso],
        )
        const responders = await listLiveResponderIds(client, signalId)
        onCommit(client, () => publishRealtime(redis, responders, 'signal', { signalId }))
        return res.rows[0]!
      })

      return loadSignalView(pool, updated, visitorId)
    },

    async getSignal(viewerId: string, signalId: string): Promise<SignalView | null> {
      if (!isUuid(viewerId) || !isUuid(signalId)) return null
      await lazyExpireSignals(pool, iso(), { signalId })

      const res = await pool.query<SignalRow>(`SELECT * FROM signals WHERE id = $1`, [signalId])
      const signal = res.rows[0]
      if (!signal) return null
      if (signal.visitor_id !== viewerId) {
        if (signal.status === 'removed') return null
        if (await areUsersBlocked(pool, viewerId, signal.visitor_id)) return null
      }
      return loadSignalView(pool, signal, viewerId)
    },

    async listMySignals(visitorId: string): Promise<SignalView[]> {
      const user = await requireActiveUser(pool, visitorId)
      await lazyExpireSignals(pool, iso(), { visitorId })

      const res = await pool.query<
        SignalRow & { response_count: number; accepted_count: number }
      >(
        `SELECT s.*,
                COALESCE(cnt.resp_count, 0)::int AS response_count,
                COALESCE(cnt.acc_count, 0)::int AS accepted_count
         FROM signals s
         LEFT JOIN LATERAL (
           SELECT
             COUNT(*) FILTER (
               WHERE r.status IN ('pending', 'accepted')
                 AND NOT EXISTS (
                   SELECT 1 FROM blocks b
                   WHERE (b.blocker_id = s.visitor_id AND b.blocked_id = r.responder_id)
                      OR (b.blocker_id = r.responder_id AND b.blocked_id = s.visitor_id)
                 )
             ) AS resp_count,
             COUNT(*) FILTER (
               WHERE r.status = 'accepted'
                 AND NOT EXISTS (
                   SELECT 1 FROM blocks b
                   WHERE (b.blocker_id = s.visitor_id AND b.blocked_id = r.responder_id)
                      OR (b.blocker_id = r.responder_id AND b.blocked_id = s.visitor_id)
                 )
             ) AS acc_count
           FROM signal_responses r
           WHERE r.signal_id = s.id
         ) cnt ON true
         WHERE s.visitor_id = $1
         ORDER BY s.created_at DESC`,
        [visitorId],
      )

      const visibleSourcePosts = await resolveVisibleSourcePostIds(
        pool,
        res.rows.map((r) => r.source_post_id),
        visitorId,
      )
      const initiator = toVisitorPublic(user)
      return res.rows.map((row) =>
        buildSignalView(
          row.source_post_id && !visibleSourcePosts.has(row.source_post_id)
            ? { ...row, source_post_id: null }
            : row,
          initiator,
          {
            responseCount: row.response_count,
            acceptedCount: row.accepted_count,
            myResponse: null,
            initiatorIsBuddy: false,
          },
        ),
      )
    },

    async respond(
      visitorId: string,
      signalId: string,
    ): Promise<{ response: Response; created: boolean }> {
      const user = await requireWritableUser(pool, visitorId)
      if (!user.age_confirmed_at) {
        throw new DataError('请先确认年满 18 岁', 'forbidden')
      }
      if (!isUuid(signalId)) {
        throw new DataError('信号不存在', 'not_found')
      }

      const nowMs = now()
      const nowIso = new Date(nowMs).toISOString()

      return withTransaction(pool, async (client) => {
        const signal = await lockAndExpireSignal(client, signalId, nowMs)
        if (!signal) {
          throw new DataError('信号不存在', 'not_found')
        }
        if (signal.visitor_id === visitorId) {
          throw new DataError('不能回应自己发起的信号', 'forbidden')
        }
        if (await areUsersBlocked(client, visitorId, signal.visitor_id)) {
          throw new DataError('双方存在拉黑关系，无法回应', 'forbidden')
        }
        if (signal.status === 'removed') {
          throw new DataError('该信号不可用', 'not_found')
        }
        if (signal.status !== 'active') {
          throw new DataError('该信号已经结束', 'conflict')
        }

        const existingRes = await client.query<SignalResponseRow>(
          `SELECT * FROM signal_responses WHERE signal_id = $1 AND responder_id = $2 FOR UPDATE`,
          [signalId, visitorId],
        )
        const existing = existingRes.rows[0]
        if (existing && (existing.status === 'pending' || existing.status === 'accepted')) {
          return { response: toResponseApi(existing), created: false }
        }

        const acceptedCount = await countAcceptedActive(client, signal.id, signal.visitor_id)
        if (acceptedCount >= signal.need) {
          throw new DataError('人齐了，这条信号不再接受新的回应', 'conflict')
        }

        await consumeRateBucket(
          redis,
          `gs:rl:respond:${visitorId}`,
          nowMs,
          RESPOND_WINDOW_MS,
          RESPOND_VISITOR_LIMIT,
          '回应得太频繁了，稍后再试',
        )

        // V1.2-5：回应状态真正变化（新建或重新激活）才在提交后通知信号发起人
        const initiatorId = signal.visitor_id
        onCommit(client, () => publishRealtime(redis, [initiatorId], 'signal', { signalId }))

        if (existing) {
          const updRes = await client.query<SignalResponseRow>(
            `UPDATE signal_responses
             SET status = 'pending', created_at = $2::timestamptz, updated_at = $2::timestamptz
             WHERE id = $1
             RETURNING *`,
            [existing.id, nowIso],
          )
          return { response: toResponseApi(updRes.rows[0]!), created: false }
        }

        const insRes = await client.query<SignalResponseRow>(
          `INSERT INTO signal_responses (id, signal_id, responder_id, status, created_at, updated_at)
           VALUES ($1, $2, $3, 'pending', $4::timestamptz, $4::timestamptz)
           RETURNING *`,
          [crypto.randomUUID(), signalId, visitorId, nowIso],
        )
        return { response: toResponseApi(insRes.rows[0]!), created: true }
      }).then((res) => {
        void markRecommendProfileDirty(redis, visitorId)
        return res
      })
    },

    async withdrawResponse(visitorId: string, signalId: string): Promise<void> {
      await requireRegisteredUser(pool, visitorId)
      if (!isUuid(signalId)) return
      const nowMs = now()
      const nowIso = new Date(nowMs).toISOString()

      await withTransaction(pool, async (client) => {
        const signal = await lockAndExpireSignal(client, signalId, nowMs)
        if (!signal) return
        const existingRes = await client.query<SignalResponseRow>(
          `SELECT * FROM signal_responses WHERE signal_id = $1 AND responder_id = $2 FOR UPDATE`,
          [signalId, visitorId],
        )
        const existing = existingRes.rows[0]
        if (!existing) return
        if (existing.status === 'accepted') {
          throw new DataError('对方已同意加入，如需退出请前往接头房间', 'conflict')
        }
        if (existing.status === 'pending') {
          await client.query(
            `UPDATE signal_responses SET status = 'withdrawn', updated_at = $2::timestamptz WHERE id = $1`,
            [existing.id, nowIso],
          )
          const initiatorId = signal.visitor_id
          onCommit(client, () => publishRealtime(redis, [initiatorId], 'signal', { signalId }))
        }
      })
    },

    async listResponses(viewerId: string, signalId: string): Promise<ResponseView[]> {
      await requireActiveUser(pool, viewerId)
      if (!isUuid(signalId)) {
        throw new DataError('信号不存在', 'not_found')
      }
      await lazyExpireSignals(pool, iso(), { signalId })

      const sigRes = await pool.query<SignalRow>(`SELECT * FROM signals WHERE id = $1`, [signalId])
      const signal = sigRes.rows[0]
      if (!signal) {
        throw new DataError('信号不存在', 'not_found')
      }
      if (signal.visitor_id !== viewerId) {
        throw new DataError('只有发起人能查看回应列表', 'forbidden')
      }

      type RespJoinRow = SignalResponseRow & {
        u_name: string
        u_avatar_seed: string
        u_avatar_url: string | null
        u_slice_id: string | null
        u_is_demo: boolean
      }
      const res = await pool.query<RespJoinRow>(
        `SELECT r.*, u.name AS u_name, u.avatar_seed AS u_avatar_seed,
                u.avatar_url AS u_avatar_url, u.slice_id AS u_slice_id, u.is_demo AS u_is_demo
         FROM signal_responses r
         JOIN users u ON u.id = r.responder_id
         WHERE r.signal_id = $1
           AND r.status IN ('pending', 'accepted', 'declined')
           AND NOT EXISTS (
             SELECT 1 FROM blocks b
             WHERE (b.blocker_id = $2 AND b.blocked_id = r.responder_id)
                OR (b.blocker_id = r.responder_id AND b.blocked_id = $2)
           )
         ORDER BY r.created_at ASC, r.id ASC`,
        [signalId, signal.visitor_id],
      )

      return res.rows.map((row) => ({
        ...toResponseApi(row),
        responder: toVisitorPublic({
          id: row.responder_id,
          name: row.u_name,
          avatar_seed: row.u_avatar_seed,
          avatar_url: row.u_avatar_url,
          slice_id: row.u_slice_id,
          is_demo: row.u_is_demo,
        }),
      }))
    },

    async accept(visitorId: string, responseId: string): Promise<MeetRoom> {
      await requireWritableUser(pool, visitorId)
      if (!isUuid(responseId)) {
        throw new DataError('回应记录不存在', 'not_found')
      }
      const nowMs = now()
      const nowIso = new Date(nowMs).toISOString()

      return withTransaction(pool, async (client) => {
        // 先无锁定位 signal_id，再严格按 signals -> signal_responses 锁序防死锁
        const probe = await client.query<{ signal_id: string }>(
          `SELECT signal_id FROM signal_responses WHERE id = $1`,
          [responseId],
        )
        const targetSignalId = probe.rows[0]?.signal_id
        if (!targetSignalId) {
          throw new DataError('回应记录不存在', 'not_found')
        }

        const signal = await lockAndExpireSignal(client, targetSignalId, nowMs)
        if (!signal) {
          throw new DataError('信号不存在', 'not_found')
        }
        const respRes = await client.query<SignalResponseRow>(
          `SELECT * FROM signal_responses WHERE id = $1 FOR UPDATE`,
          [responseId],
        )
        const response = respRes.rows[0]
        if (!response) {
          throw new DataError('回应记录不存在', 'not_found')
        }

        if (signal.visitor_id !== visitorId) {
          throw new DataError('只有发起人能处理回应', 'forbidden')
        }
        if (await areUsersBlocked(client, visitorId, response.responder_id)) {
          throw new DataError('双方存在拉黑关系，无法同意加入', 'forbidden')
        }
        if (signal.status !== 'active') {
          throw new DataError('信号已结束，无法再同意加入', 'conflict')
        }
        if (response.status === 'declined') {
          throw new DataError('该回应已被婉拒，无法再同意', 'conflict')
        }
        if (response.status === 'withdrawn' || response.status === 'left') {
          throw new DataError('回应状态已变化，请刷新后再试', 'conflict')
        }

        // 防超员与幂等重放判定：
        // 只有「本就是 accepted 且仍在活跃房间内」才跳过名额检查直接幂等返回房间；
        // 否则（含之前曾被拉黑退房后解除拉黑）必须重新统计 acceptedCount < signal.need 并原子占座。
        const alreadyAccepted = response.status === 'accepted'
        const activeMemberRes = await client.query<{ status: string }>(
          `SELECT m.status
           FROM meet_room_members m
           JOIN meet_rooms mr ON mr.id = m.room_id
           WHERE mr.signal_id = $1 AND m.user_id = $2 AND m.status = 'active'
           LIMIT 1`,
          [signal.id, response.responder_id],
        )
        const isAlreadyActiveInRoom = activeMemberRes.rows.length > 0
        if (!alreadyAccepted || !isAlreadyActiveInRoom) {
          const acceptedCount = await countAcceptedActive(client, signal.id, signal.visitor_id)
          if (acceptedCount >= signal.need) {
            throw new DataError('人已经齐了，无法再同意', 'conflict')
          }
          if (!alreadyAccepted) {
            await client.query(
              `UPDATE signal_responses SET status = 'accepted', updated_at = $2::timestamptz WHERE id = $1`,
              [response.id, nowIso],
            )
          }
        }

        const isGroup = signal.need > 1
        let room: MeetRoomRow
        if (isGroup) {
          const existingGroup = await client.query<MeetRoomRow>(
            `SELECT * FROM meet_rooms WHERE signal_id = $1 AND is_group = true`,
            [signal.id],
          )
          if (existingGroup.rows[0]) {
            room = existingGroup.rows[0]
          } else {
            const ins = await client.query<MeetRoomRow>(
              `INSERT INTO meet_rooms (id, signal_id, initiator_id, responder_id, is_group, slice, place_label, created_at)
               VALUES ($1, $2, $3, NULL, true, $4, $5, $6::timestamptz)
               ON CONFLICT (signal_id) WHERE is_group = true DO NOTHING
               RETURNING *`,
              [crypto.randomUUID(), signal.id, signal.visitor_id, signal.slice, signal.place_label, nowIso],
            )
            if (ins.rows[0]) {
              room = ins.rows[0]
            } else {
              room = (
                await client.query<MeetRoomRow>(
                  `SELECT * FROM meet_rooms WHERE signal_id = $1 AND is_group = true`,
                  [signal.id],
                )
              ).rows[0]!
            }
          }
        } else {
          const existingPair = await client.query<MeetRoomRow>(
            `SELECT * FROM meet_rooms WHERE signal_id = $1 AND responder_id = $2 AND is_group = false`,
            [signal.id, response.responder_id],
          )
          if (existingPair.rows[0]) {
            room = existingPair.rows[0]
          } else {
            const ins = await client.query<MeetRoomRow>(
              `INSERT INTO meet_rooms (id, signal_id, initiator_id, responder_id, is_group, slice, place_label, created_at)
               VALUES ($1, $2, $3, $4, false, $5, $6, $7::timestamptz)
               ON CONFLICT (signal_id, responder_id) WHERE is_group = false DO NOTHING
               RETURNING *`,
              [
                crypto.randomUUID(),
                signal.id,
                signal.visitor_id,
                response.responder_id,
                signal.slice,
                signal.place_label,
                nowIso,
              ],
            )
            if (ins.rows[0]) {
              room = ins.rows[0]
            } else {
              room = (
                await client.query<MeetRoomRow>(
                  `SELECT * FROM meet_rooms WHERE signal_id = $1 AND responder_id = $2 AND is_group = false`,
                  [signal.id, response.responder_id],
                )
              ).rows[0]!
            }
          }
        }

        // 确保发起人与被同意成员均处于 active 成员状态
        await client.query(
          `INSERT INTO meet_room_members (room_id, user_id, role, status, spoke, joined_at)
           VALUES ($1, $2, 'initiator', 'active', false, $3::timestamptz)
           ON CONFLICT (room_id, user_id) DO UPDATE SET status = 'active', left_at = NULL`,
          [room.id, signal.visitor_id, nowIso],
        )
        await client.query(
          `INSERT INTO meet_room_members (room_id, user_id, role, status, spoke, joined_at)
           VALUES ($1, $2, 'responder', 'active', false, $3::timestamptz)
           ON CONFLICT (room_id, user_id) DO UPDATE SET status = 'active', left_at = NULL`,
          [room.id, response.responder_id, nowIso],
        )

        // V1.2-5：提交后通知被接受的回应者与发起人：meet（进房）+ signal（回应列表变化）
        const acceptRecipients = [response.responder_id, signal.visitor_id]
        const acceptedRoomId = room.id
        const acceptedSignalId = signal.id
        onCommit(client, () => {
          publishRealtime(redis, acceptRecipients, 'meet', { roomId: acceptedRoomId })
          publishRealtime(redis, acceptRecipients, 'signal', { signalId: acceptedSignalId })
        })

        return {
          id: room.id,
          signalId: room.signal_id,
          initiatorId: room.initiator_id,
          responderId: response.responder_id,
          createdAt: toIsoRequired(room.created_at),
        }
      })
    },

    async decline(visitorId: string, responseId: string): Promise<Response> {
      await requireWritableUser(pool, visitorId)
      if (!isUuid(responseId)) {
        throw new DataError('回应记录不存在', 'not_found')
      }
      const nowMs = now()
      const nowIso = new Date(nowMs).toISOString()

      return withTransaction(pool, async (client) => {
        const probe = await client.query<{ signal_id: string }>(
          `SELECT signal_id FROM signal_responses WHERE id = $1`,
          [responseId],
        )
        const targetSignalId = probe.rows[0]?.signal_id
        if (!targetSignalId) {
          throw new DataError('回应记录不存在', 'not_found')
        }

        const signal = await lockAndExpireSignal(client, targetSignalId, nowMs)
        if (!signal) {
          throw new DataError('信号不存在', 'not_found')
        }
        const respRes = await client.query<SignalResponseRow>(
          `SELECT * FROM signal_responses WHERE id = $1 FOR UPDATE`,
          [responseId],
        )
        const response = respRes.rows[0]
        if (!response) {
          throw new DataError('回应记录不存在', 'not_found')
        }
        if (signal.visitor_id !== visitorId) {
          throw new DataError('只有发起人能处理回应', 'forbidden')
        }
        if (response.status === 'accepted') {
          throw new DataError('该回应已被同意，无法再婉拒', 'conflict')
        }
        if (response.status === 'declined') {
          return toResponseApi(response)
        }
        const updRes = await client.query<SignalResponseRow>(
          `UPDATE signal_responses SET status = 'declined', updated_at = $2::timestamptz WHERE id = $1 RETURNING *`,
          [response.id, nowIso],
        )
        // V1.2-5：仅通知被婉拒的回应者
        const declinedResponderId = response.responder_id
        const declinedSignalId = signal.id
        onCommit(client, () => publishRealtime(redis, [declinedResponderId], 'signal', { signalId: declinedSignalId }))
        return toResponseApi(updRes.rows[0]!)
      })
    },

    async searchPlaces(
      visitorId: string,
      query: string,
      options?: PlaceSearchOptions,
    ): Promise<PlaceHit[]> {
      await requireActiveUser(pool, visitorId)
      const q = typeof query === 'string' ? query.trim() : ''
      if (q === '') throw new DataError('输入要搜索的地点', 'invalid_input')
      if ([...q].length > PLACE_QUERY_MAX) throw new DataError('搜索词太长了', 'invalid_input')

      const needle = q.toLowerCase()
      const rawCity = typeof options?.city === 'string' ? options.city.trim() : ''
      const cityKey = rawCity ? clipChars(rawCity, PLACE_CITY_MAX).replace(/市$/, '') : ''
      const seen = new Set<string>()
      const preferred: PlaceHit[] = []
      const others: PlaceHit[] = []

      for (const place of PLACES) {
        if (!cityKey && others.length >= PLACE_HITS_MAX) break
        if (!place.name.toLowerCase().includes(needle)) continue
        const { lat, lng } = snapToGrid(place.lat, place.lng, ORIGIN_GRID_METERS)
        const name = clipChars(place.name, PLACE_NAME_MAX)
        const dedupeKey = `${name}|${lat},${lng}`
        if (seen.has(dedupeKey)) continue
        seen.add(dedupeKey)
        const city = CITIES.find((item) => item.id === place.cityId)?.name ?? ''
        const hit: PlaceHit = {
          id: place.id,
          name,
          detail: clipChars(city, PLACE_DETAIL_MAX),
          city: clipChars(city, PLACE_CITY_MAX),
          lat,
          lng,
        }
        if (cityKey && city.replace(/市$/, '') === cityKey) preferred.push(hit)
        else others.push(hit)
      }
      return (cityKey ? [...preferred, ...others] : others).slice(0, PLACE_HITS_MAX)
    },
  }
}

export type SignalService = ReturnType<typeof createSignalService>
export { toIso }
