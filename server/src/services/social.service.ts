/**
 * 社交图谱、个人主页、黑名单查看与创作者足迹服务（V1.2-4，DATA §33 / §36 / §38）：
 * - followUser 统一目标不存在与双向拉黑为 403「暂时无法关注该用户」（收口 code-v1.1-1 P2-2 防探测）；
 * - 全部关注写事务遵循 users(id ASC) FOR UPDATE 全局锁序，并在互关成立时自动升档私信请求；
 * - listFollows / listUserPosts / listBlockedUsers 均采用 HMAC-SHA256 签名键集游标分页。
 */
import type { Pool } from 'pg'
import {
  ACHIEVEMENT_KEYS,
  BLOCKED_USERS_LIMIT_MAX,
  BLOCKED_USERS_PAGE_SIZE,
  FOLLOW_HOURLY_LIMIT,
  FOLLOWS_LIMIT_MAX,
  FOLLOWS_PAGE_SIZE,
  FOOTPRINT_MONTH_OFFSET_MINUTES,
  FOOTPRINT_RECENT_MAX,
  POSTS_PAGE_SIZE,
  SLICES,
  normalizeSliceId,
  type AchievementKey,
  type AchievementView,
  type BlockedUserPage,
  type BlockedUserView,
  type FollowItemView,
  type FollowMutationResult,
  type FollowPage,
  type FollowTab,
  type FootprintItem,
  type FootprintView,
  type PageOptions,
  type PostPage,
  type SliceKey,
  type SocialCounts,
  type SocialRelation,
  type UserProfileView,
} from '@/data/constants'
import { DataError } from '@/data/errors'

import type { ServerConfig } from '../config'
import { withTransaction } from '../db/pool'
import type { RedisClient } from '../redis/client'
import { emitFollowNotification } from './notification.shared'
import { markRecommendProfileDirty } from './recommend.shared'
import {
  buildPostView,
  loadPostImagesMap,
  loadPostMentionsMap,
  loadPostTagsMap,
  loadPostVideosMap,
  signCursor,
  verifyCursor,
  visiblePostWhereSql,
  type PostViewRow,
} from './plaza.shared'
import {
  areUsersBlocked,
  consumeRateBucket,
  isUuid,
  orderedBuddyPair,
  requireActiveUser,
  requireRegisteredUser,
  requireWritableUser,
  toIsoRequired,
  toVisitorPublic,
} from './signal.shared'
import {
  computeSocialCounts,
  computeSocialRelationsMap,
  EMPTY_COUNTS,
  EMPTY_RELATION,
  promoteTrustedDmBetween,
} from './social.shared'

const FOLLOW_HOURLY_WINDOW_MS = 60 * 60_000
const SLICE_ID_RE = /^(XL|GS)\d{8}$/i

function utc8MonthIndex(ms: number): number {
  const d = new Date(ms + FOOTPRINT_MONTH_OFFSET_MINUTES * 60_000)
  return d.getUTCFullYear() * 12 + d.getUTCMonth()
}

function clampPageLimit(raw: unknown, fallback: number, max: number): number {
  if (raw === undefined || raw === null) return fallback
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 1) {
    throw new DataError('分页参数不正确', 'invalid_input')
  }
  return Math.min(max, Math.floor(raw))
}

export interface SocialServiceDeps {
  pool: Pool
  redis: RedisClient
  config: ServerConfig
  now: () => number
}

export function createSocialService(deps: SocialServiceDeps) {
  const { pool, redis, config, now } = deps

  return {
    async getUserProfile(viewerId: string, handle: string): Promise<UserProfileView | null> {
      await requireActiveUser(pool, viewerId)
      if (typeof handle !== 'string') return null
      const trimmed = handle.trim()
      if (!trimmed) return null

      let targetRow: {
        id: string
        name: string
        avatar_seed: string
        avatar_url: string | null
        slice_id: string | null
        bio: string
        is_registered: boolean
        is_demo: boolean
        status: 'guest' | 'active' | 'pending_deletion'
        created_at: Date | string
      } | undefined

      if (SLICE_ID_RE.test(trimmed)) {
        const upper = normalizeSliceId(trimmed)
        const res = await pool.query<NonNullable<typeof targetRow>>(
          `SELECT id, name, avatar_seed, avatar_url, slice_id, bio, is_registered, is_demo, status, created_at
           FROM users WHERE slice_id = $1 LIMIT 1`,
          [upper],
        )
        targetRow = res.rows[0]
      } else if (isUuid(trimmed)) {
        const res = await pool.query<NonNullable<typeof targetRow>>(
          `SELECT id, name, avatar_seed, avatar_url, slice_id, bio, is_registered, is_demo, status, created_at
           FROM users WHERE id = $1 LIMIT 1`,
          [trimmed],
        )
        targetRow = res.rows[0]
      }

      if (!targetRow) return null
      if (await areUsersBlocked(pool, viewerId, targetRow.id)) return null

      const isMe = targetRow.id === viewerId
      const [privRes, postCntRes, counts, relMap] = await Promise.all([
        isMe
          ? Promise.resolve({ rows: [] as Array<{ hide_follow_lists: boolean }> })
          : pool.query<{ hide_follow_lists: boolean }>(
              `SELECT hide_follow_lists FROM user_privacy_settings WHERE user_id = $1`,
              [targetRow.id],
            ),
        pool.query<{ cnt: number }>(
          `SELECT COUNT(*)::int AS cnt FROM posts p
           WHERE p.author_id = $1 AND ${visiblePostWhereSql('p', '$2::uuid')}`,
          [targetRow.id, viewerId],
        ),
        computeSocialCounts(pool, viewerId, targetRow.id),
        computeSocialRelationsMap(pool, viewerId, [targetRow.id]),
      ])

      return {
        visitor: toVisitorPublic(targetRow),
        sliceId: targetRow.is_registered ? targetRow.slice_id : null,
        bio: targetRow.bio,
        isRegistered: Boolean(targetRow.is_registered),
        isMe,
        isDemo: Boolean(targetRow.is_demo),
        followListsHidden: !isMe && privRes.rows[0]?.hide_follow_lists === true,
        counts,
        relation: relMap[targetRow.id] ?? { ...EMPTY_RELATION },
        postCount: postCntRes.rows[0]?.cnt ?? 0,
        createdAt: toIsoRequired(targetRow.created_at),
      }
    },

    async listUserPosts(viewerId: string, targetVisitorId: string, options: PageOptions = {}): Promise<PostPage> {
      await requireActiveUser(pool, viewerId)
      if (!isUuid(targetVisitorId) || (await areUsersBlocked(pool, viewerId, targetVisitorId))) {
        return { items: [], nextCursor: null }
      }
      const targetExists = await pool.query<{ ok: number }>(`SELECT 1 AS ok FROM users WHERE id = $1`, [targetVisitorId])
      if (targetExists.rows.length === 0) return { items: [], nextCursor: null }

      const limit = clampPageLimit(options.limit, POSTS_PAGE_SIZE, POSTS_PAGE_SIZE)
      let cursorTs: string | null = null
      let cursorId: string | null = null
      if (options.cursor) {
        const decoded = verifyCursor<{ v: 1; kind: 'user_posts'; targetId: string; createdAt: string; id: string }>(
          config.authPepper,
          options.cursor,
        )
        if (!decoded || decoded.kind !== 'user_posts' || decoded.targetId !== targetVisitorId || !isUuid(decoded.id)) {
          throw new DataError('分页参数不正确', 'invalid_input')
        }
        cursorTs = decoded.createdAt
        cursorId = decoded.id
      }

      const params: unknown[] = [viewerId, targetVisitorId]
      let cursorCond = ''
      if (cursorTs && cursorId) {
        params.push(cursorTs, cursorId)
        cursorCond = `AND (p.created_at < $3::timestamptz OR (p.created_at = $3::timestamptz AND p.id > $4::uuid))`
      }
      params.push(limit + 1)

      const res = await pool.query<PostViewRow>(
        `SELECT p.*,
                u.name AS author_name, u.avatar_seed AS author_avatar_seed,
                u.avatar_url AS author_avatar_url, u.slice_id AS author_slice_id,
                u.is_demo AS author_is_demo, u.status AS author_status,
                EXISTS(SELECT 1 FROM post_marks m WHERE m.post_id = p.id AND m.user_id = $1::uuid AND m.kind = 'liked') AS viewer_liked,
                EXISTS(SELECT 1 FROM post_marks m WHERE m.post_id = p.id AND m.user_id = $1::uuid AND m.kind = 'favorited') AS viewer_favorited
         FROM posts p
         JOIN users u ON u.id = p.author_id
         WHERE p.author_id = $2::uuid
           AND ${visiblePostWhereSql('p', '$1::uuid')}
           ${cursorCond}
         ORDER BY p.created_at DESC, p.id ASC
         LIMIT $${params.length}`,
        params,
      )

      const hasMore = res.rows.length > limit
      const pageRows = hasMore ? res.rows.slice(0, limit) : res.rows
      const postIds = pageRows.map((r) => r.id)
      const nowMs = now()
      const nowIso = new Date(nowMs).toISOString()
      const [imagesMap, videosMap, tagsMap, mentionsMap] = await Promise.all([
        loadPostImagesMap(pool, postIds),
        loadPostVideosMap(pool, postIds),
        loadPostTagsMap(pool, postIds),
        loadPostMentionsMap(pool, postIds, viewerId, nowIso),
      ])
      const items = pageRows.map((row) =>
        buildPostView(
          row,
          imagesMap.get(row.id) ?? [],
          viewerId,
          nowMs,
          undefined,
          tagsMap.get(row.id),
          videosMap.get(row.id) ?? null,
          mentionsMap.get(row.id),
        ),
      )
      const last = pageRows[pageRows.length - 1]
      const nextCursor =
        hasMore && last
          ? signCursor(config.authPepper, {
              v: 1,
              kind: 'user_posts',
              targetId: targetVisitorId,
              createdAt: toIsoRequired(last.created_at),
              id: last.id,
            })
          : null
      return { items, nextCursor }
    },

    async followUser(viewerId: string, targetVisitorId: string): Promise<FollowMutationResult> {
      const user = await requireWritableUser(pool, viewerId)
      if (user.status === 'pending_deletion') {
        throw new DataError('账号正在注销冷静期，撤销注销后才能关注他人', 'forbidden')
      }
      if (targetVisitorId === viewerId) {
        throw new DataError('不能关注自己', 'forbidden')
      }
      // code-v1.1-1 P2-2：目标不存在与拉黑统一返回同一防探测口径
      if (!isUuid(targetVisitorId)) {
        throw new DataError('暂时无法关注该用户', 'forbidden')
      }

      const nowMs = now()
      const nowIso = new Date(nowMs).toISOString()

      return withTransaction(pool, async (client) => {
        // 全局锁序：按 users.id 升序加行锁串行化双向关注、拉黑与私信升档
        const [aId, bId] = orderedBuddyPair(viewerId, targetVisitorId)
        const locked = await client.query<{ id: string }>(
          `SELECT id FROM users WHERE id = ANY($1::uuid[]) ORDER BY id ASC FOR UPDATE`,
          [[aId, bId]],
        )
        if (!locked.rows.some((r) => r.id === targetVisitorId)) {
          throw new DataError('暂时无法关注该用户', 'forbidden')
        }
        if (await areUsersBlocked(client, viewerId, targetVisitorId)) {
          throw new DataError('暂时无法关注该用户', 'forbidden')
        }

        const existing = await client.query<{ created_at: Date }>(
          `SELECT created_at FROM follows WHERE follower_id = $1 AND followee_id = $2`,
          [viewerId, targetVisitorId],
        )
        if (existing.rows.length === 0) {
          await consumeRateBucket(
            redis,
            `gs:rl:follow:${viewerId}`,
            nowMs,
            FOLLOW_HOURLY_WINDOW_MS,
            FOLLOW_HOURLY_LIMIT,
            '关注操作太频繁了，稍后再试',
          )
          const ins = await client.query<{ follower_id: string }>(
            `INSERT INTO follows (follower_id, followee_id, created_at)
             VALUES ($1, $2, $3::timestamptz)
             ON CONFLICT (follower_id, followee_id) DO NOTHING
             RETURNING follower_id`,
            [viewerId, targetVisitorId, nowIso],
          )
          if (ins.rows.length > 0) {
            await emitFollowNotification(client, targetVisitorId, viewerId, nowIso)
          }
        }

        await promoteTrustedDmBetween(client, viewerId, targetVisitorId)

        const [relMap, viewerCounts, targetCounts] = await Promise.all([
          computeSocialRelationsMap(client, viewerId, [targetVisitorId]),
          computeSocialCounts(client, viewerId, viewerId),
          computeSocialCounts(client, viewerId, targetVisitorId),
        ])
        return {
          targetVisitorId,
          relation: relMap[targetVisitorId] ?? { ...EMPTY_RELATION },
          viewerCounts,
          targetCounts,
        }
      }).then((res) => {
        void markRecommendProfileDirty(redis, viewerId)
        return res
      })
    },

    async unfollowUser(viewerId: string, targetVisitorId: string): Promise<FollowMutationResult> {
      await requireRegisteredUser(pool, viewerId)
      if (targetVisitorId === viewerId) {
        throw new DataError('不能对当前账号执行此操作', 'forbidden')
      }
      const safeTargetId = typeof targetVisitorId === 'string' ? targetVisitorId : ''
      if (isUuid(safeTargetId)) {
        await pool.query(`DELETE FROM follows WHERE follower_id = $1 AND followee_id = $2`, [viewerId, safeTargetId])
        void markRecommendProfileDirty(redis, viewerId)
      }
      const relMap: Record<string, SocialRelation> = isUuid(safeTargetId)
        ? await computeSocialRelationsMap(pool, viewerId, [safeTargetId])
        : {}
      const [viewerCounts, targetCounts] = await Promise.all([
        computeSocialCounts(pool, viewerId, viewerId),
        isUuid(safeTargetId) ? computeSocialCounts(pool, viewerId, safeTargetId) : Promise.resolve({ ...EMPTY_COUNTS }),
      ])
      return {
        targetVisitorId: safeTargetId,
        relation: relMap[safeTargetId] ?? { ...EMPTY_RELATION },
        viewerCounts,
        targetCounts,
      }
    },

    async listFollows(
      viewerId: string,
      targetVisitorId: string,
      tab: FollowTab,
      options: PageOptions = {},
    ): Promise<FollowPage> {
      await requireActiveUser(pool, viewerId)
      if (tab !== 'following' && tab !== 'followers' && tab !== 'mutual') {
        throw new DataError('无效的列表类型', 'invalid_input')
      }
      if (!isUuid(targetVisitorId) || (await areUsersBlocked(pool, viewerId, targetVisitorId))) {
        return { items: [], nextCursor: null, total: 0 }
      }
      const targetExists = await pool.query<{ ok: number }>(`SELECT 1 AS ok FROM users WHERE id = $1`, [targetVisitorId])
      if (targetExists.rows.length === 0) return { items: [], nextCursor: null, total: 0 }

      if (targetVisitorId !== viewerId) {
        const priv = await pool.query<{ hide_follow_lists: boolean }>(
          `SELECT hide_follow_lists FROM user_privacy_settings WHERE user_id = $1`,
          [targetVisitorId],
        )
        if (priv.rows[0]?.hide_follow_lists === true) {
          return { items: [], nextCursor: null, total: 0, hidden: true }
        }
      }

      const limit = clampPageLimit(options.limit, FOLLOWS_PAGE_SIZE, FOLLOWS_LIMIT_MAX)
      let cursorTs: string | null = null
      let cursorId: string | null = null
      if (options.cursor) {
        const decoded = verifyCursor<{
          v: 1
          kind: 'follows'
          targetId: string
          tab: FollowTab
          followedAt: string
          id: string
        }>(config.authPepper, options.cursor)
        if (
          !decoded ||
          decoded.kind !== 'follows' ||
          decoded.targetId !== targetVisitorId ||
          decoded.tab !== tab ||
          !isUuid(decoded.id)
        ) {
          throw new DataError('分页参数不正确', 'invalid_input')
        }
        cursorTs = decoded.followedAt
        cursorId = decoded.id
      }

      const baseEdgeCte =
        tab === 'following'
          ? `SELECT f.followee_id AS peer_id, f.created_at AS followed_at
             FROM follows f
             WHERE f.follower_id = $2::uuid`
          : tab === 'followers'
            ? `SELECT f.follower_id AS peer_id, f.created_at AS followed_at
               FROM follows f
               WHERE f.followee_id = $2::uuid`
            : `SELECT f1.followee_id AS peer_id, GREATEST(f1.created_at, f2.created_at) AS followed_at
               FROM follows f1
               JOIN follows f2 ON f2.follower_id = f1.followee_id AND f2.followee_id = $2::uuid
               WHERE f1.follower_id = $2::uuid`

      const visibleCte = `
        WITH edges AS (${baseEdgeCte}),
        visible_edges AS (
          SELECT e.peer_id, e.followed_at,
                 u.name, u.avatar_seed, u.avatar_url, u.slice_id, u.is_demo, u.bio, u.is_registered
          FROM edges e
          JOIN users u ON u.id = e.peer_id
          WHERE NOT EXISTS (
            SELECT 1 FROM blocks b
            WHERE (b.blocker_id = $1::uuid AND b.blocked_id = e.peer_id)
               OR (b.blocker_id = e.peer_id AND b.blocked_id = $1::uuid)
               OR (b.blocker_id = $2::uuid AND b.blocked_id = e.peer_id)
               OR (b.blocker_id = e.peer_id AND b.blocked_id = $2::uuid)
          )
        )`

      const params: unknown[] = [viewerId, targetVisitorId]
      let cursorCond = ''
      if (cursorTs && cursorId) {
        params.push(cursorTs, cursorId)
        cursorCond = `WHERE (ve.followed_at < $3::timestamptz OR (ve.followed_at = $3::timestamptz AND ve.peer_id > $4::uuid))`
      }
      params.push(limit + 1)

      const [countRes, pageRes] = await Promise.all([
        pool.query<{ total: number }>(`${visibleCte} SELECT COUNT(*)::int AS total FROM visible_edges`, [
          viewerId,
          targetVisitorId,
        ]),
        pool.query<{
          peer_id: string
          followed_at: Date | string
          name: string
          avatar_seed: string
          avatar_url: string | null
          slice_id: string | null
          is_demo: boolean
          bio: string
          is_registered: boolean
        }>(
          `${visibleCte}
           SELECT * FROM visible_edges ve
           ${cursorCond}
           ORDER BY ve.followed_at DESC, ve.peer_id ASC
           LIMIT $${params.length}`,
          params,
        ),
      ])

      const total = countRes.rows[0]?.total ?? 0
      const hasMore = pageRes.rows.length > limit
      const rows = hasMore ? pageRes.rows.slice(0, limit) : pageRes.rows
      const relMap = await computeSocialRelationsMap(
        pool,
        viewerId,
        rows.map((r) => r.peer_id),
      )

      const items: FollowItemView[] = rows.map((row) => ({
        user: toVisitorPublic({
          id: row.peer_id,
          name: row.name,
          avatar_seed: row.avatar_seed,
          avatar_url: row.avatar_url,
          slice_id: row.slice_id,
          is_demo: row.is_demo,
        }),
        bio: row.bio,
        isRegistered: Boolean(row.is_registered),
        followedAt: toIsoRequired(row.followed_at),
        relation: relMap[row.peer_id] ?? { ...EMPTY_RELATION },
      }))

      const last = rows[rows.length - 1]
      const nextCursor =
        hasMore && last
          ? signCursor(config.authPepper, {
              v: 1,
              kind: 'follows',
              targetId: targetVisitorId,
              tab,
              followedAt: toIsoRequired(last.followed_at),
              id: last.peer_id,
            })
          : null

      return { items, nextCursor, total }
    },

    async getSocialCounts(viewerId: string, targetVisitorId?: string): Promise<SocialCounts> {
      await requireActiveUser(pool, viewerId)
      const targetId = targetVisitorId ?? viewerId
      return computeSocialCounts(pool, viewerId, targetId)
    },

    async getSocialRelations(
      viewerId: string,
      targetVisitorIds: string[],
    ): Promise<Record<string, SocialRelation>> {
      await requireActiveUser(pool, viewerId)
      if (!Array.isArray(targetVisitorIds)) return {}
      return computeSocialRelationsMap(pool, viewerId, targetVisitorIds.slice(0, FOLLOWS_LIMIT_MAX))
    },

    async listBlockedUsers(viewerId: string, options: PageOptions = {}): Promise<BlockedUserPage> {
      await requireActiveUser(pool, viewerId)
      const limit = clampPageLimit(options.limit, BLOCKED_USERS_PAGE_SIZE, BLOCKED_USERS_LIMIT_MAX)
      let cursorTs: string | null = null
      let cursorId: string | null = null
      if (options.cursor) {
        const decoded = verifyCursor<{ v: 1; kind: 'blocks'; blockedAt: string; id: string }>(
          config.authPepper,
          options.cursor,
        )
        if (!decoded || decoded.kind !== 'blocks' || !isUuid(decoded.id)) {
          throw new DataError('分页参数不正确', 'invalid_input')
        }
        cursorTs = decoded.blockedAt
        cursorId = decoded.id
      }

      const params: unknown[] = [viewerId]
      let cursorCond = ''
      if (cursorTs && cursorId) {
        params.push(cursorTs, cursorId)
        cursorCond = `AND (b.created_at < $2::timestamptz OR (b.created_at = $2::timestamptz AND b.blocked_id > $3::uuid))`
      }
      params.push(limit + 1)

      const [totalRes, listRes] = await Promise.all([
        pool.query<{ total: number }>(
          `SELECT COUNT(*)::int AS total FROM blocks b JOIN users u ON u.id = b.blocked_id WHERE b.blocker_id = $1`,
          [viewerId],
        ),
        pool.query<{
          blocked_id: string
          created_at: Date | string
          name: string
          avatar_seed: string
          avatar_url: string | null
          slice_id: string | null
          is_demo: boolean
          bio: string
          is_registered: boolean
        }>(
          `SELECT b.blocked_id, b.created_at,
                  u.name, u.avatar_seed, u.avatar_url, u.slice_id, u.is_demo, u.bio, u.is_registered
           FROM blocks b
           JOIN users u ON u.id = b.blocked_id
           WHERE b.blocker_id = $1
             ${cursorCond}
           ORDER BY b.created_at DESC, b.blocked_id ASC
           LIMIT $${params.length}`,
          params,
        ),
      ])

      const hasMore = listRes.rows.length > limit
      const rows = hasMore ? listRes.rows.slice(0, limit) : listRes.rows
      const items: BlockedUserView[] = rows.map((row) => ({
        user: toVisitorPublic({
          id: row.blocked_id,
          name: row.name,
          avatar_seed: row.avatar_seed,
          avatar_url: row.avatar_url,
          slice_id: row.slice_id,
          is_demo: row.is_demo,
        }),
        bio: row.bio,
        isRegistered: Boolean(row.is_registered),
        blockedAt: toIsoRequired(row.created_at),
      }))
      const last = rows[rows.length - 1]
      const nextCursor =
        hasMore && last
          ? signCursor(config.authPepper, {
              v: 1,
              kind: 'blocks',
              blockedAt: toIsoRequired(last.created_at),
              id: last.blocked_id,
            })
          : null

      return { items, nextCursor, total: totalRes.rows[0]?.total ?? 0 }
    },

    async getMyFootprint(visitorId: string): Promise<FootprintView> {
      await requireActiveUser(pool, visitorId)
      const [meetupsRes, buddiesRes, achRes] = await Promise.all([
        pool.query<{
          id: string
          slice: SliceKey
          met_at: Date | string
          peer_id: string
          peer_name: string | null
          peer_avatar_seed: string | null
          peer_avatar_url: string | null
          peer_slice_id: string | null
          peer_is_demo: boolean | null
          peer_status: string | null
          is_buddy: boolean
        }>(
          `SELECT m.id, m.slice, m.met_at,
                  CASE WHEN m.a_id = $1 THEN m.b_id ELSE m.a_id END AS peer_id,
                  u.name AS peer_name, u.avatar_seed AS peer_avatar_seed,
                  u.avatar_url AS peer_avatar_url, u.slice_id AS peer_slice_id,
                  u.is_demo AS peer_is_demo, u.status AS peer_status,
                  EXISTS(
                    SELECT 1 FROM buddies bd
                    WHERE bd.a_id = m.a_id AND bd.b_id = m.b_id
                  ) AS is_buddy
           FROM user_meetups m
           LEFT JOIN users u ON u.id = (CASE WHEN m.a_id = $1 THEN m.b_id ELSE m.a_id END)
           WHERE (m.a_id = $1 OR m.b_id = $1)
             AND NOT EXISTS (
               SELECT 1 FROM blocks b
               WHERE (b.blocker_id = $1 AND b.blocked_id = (CASE WHEN m.a_id = $1 THEN m.b_id ELSE m.a_id END))
                  OR (b.blocker_id = (CASE WHEN m.a_id = $1 THEN m.b_id ELSE m.a_id END) AND b.blocked_id = $1)
             )
           ORDER BY m.met_at DESC, m.id ASC`,
          [visitorId],
        ),
        pool.query<{ cnt: number }>(
          `SELECT COUNT(*)::int AS cnt FROM buddies bd
           WHERE (bd.a_id = $1 OR bd.b_id = $1)
             AND NOT EXISTS (
               SELECT 1 FROM blocks b
               WHERE (b.blocker_id = $1 AND b.blocked_id = (CASE WHEN bd.a_id = $1 THEN bd.b_id ELSE bd.a_id END))
                  OR (b.blocker_id = (CASE WHEN bd.a_id = $1 THEN bd.b_id ELSE bd.a_id END) AND b.blocked_id = $1)
             )`,
          [visitorId],
        ),
        pool.query<{ key: AchievementKey; unlocked_at: Date | string }>(
          `SELECT key, unlocked_at FROM user_achievements WHERE user_id = $1`,
          [visitorId],
        ),
      ])

      const curMonth = utc8MonthIndex(now())
      let monthMeets = 0
      const sliceSet = new Set<SliceKey>()
      for (const row of meetupsRes.rows) {
        sliceSet.add(row.slice)
        const metMs = Date.parse(toIsoRequired(row.met_at))
        if (utc8MonthIndex(metMs) === curMonth) monthMeets += 1
      }
      const slices = SLICES.map((s) => s.key).filter((k) => sliceSet.has(k))
      const recent: FootprintItem[] = meetupsRes.rows.slice(0, FOOTPRINT_RECENT_MAX).map((row) => ({
        id: row.id,
        slice: row.slice,
        metAt: toIsoRequired(row.met_at),
        peer:
          row.peer_name && row.peer_avatar_seed && row.peer_status !== 'pending_deletion'
            ? toVisitorPublic({
                id: row.peer_id,
                name: row.peer_name,
                avatar_seed: row.peer_avatar_seed,
                avatar_url: row.peer_avatar_url,
                slice_id: row.peer_slice_id,
                is_demo: Boolean(row.peer_is_demo),
              })
            : null,
        isBuddy: Boolean(row.is_buddy),
        isDemo: false,
      }))

      const achMap = new Map(achRes.rows.map((r) => [r.key, toIsoRequired(r.unlocked_at)]))
      const achievements: AchievementView[] = ACHIEVEMENT_KEYS.map((key) => ({
        key,
        unlockedAt: achMap.get(key) ?? null,
        isDemo: false,
      }))

      return {
        totalMeets: meetupsRes.rows.length,
        monthMeets,
        slices,
        buddyCount: buddiesRes.rows[0]?.cnt ?? 0,
        recent,
        achievements,
      }
    },
  }
}

export type SocialService = ReturnType<typeof createSocialService>
