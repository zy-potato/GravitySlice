/**
 * 广场轻量个性化推荐服务（V1.2-4b 阶段 1 · R1 画像 + R2 四路召回/曝光去重/打散重排）：
 * 设计说明（LEARNING §2）：
 * 1. R1 轻量规则画像（PG + Redis）：
 *    - 仅聚合近 30 天站内切片/#标签/互动（碰面足迹/转信号 > 信号/收藏 > 评论/发帖 > 同感/浏览 + 负反馈降权）
 *      与 CITIES 白名单粗粒度常驻城市，严禁接触精确坐标（lat_grid/lng_grid/geom）与性别/年龄；
 *    - 读路径先查 Redis（gs:rec:profile:v2:<uid>，受 gs:rec:dirty:<uid> 脏标记保护），次查 PG 5 分钟新鲜缓存，最后重算回写。
 * 2. R2 四路召回 + Redis ZSet 曝光去重 + 打散重排：
 *    - 并行召回：同城热门(city_hot)、偏好分区/标签(pref_category，V1.3-4 前为 pref_slice)、一二度关系(social_2hop)、48h 新帖探索(explore_new)，
 *      全部内建 visiblePostWhereSql 与 NOT EXISTS post_feedback 实时过滤拉黑与负反馈；
 *    - 曝光去重通过 Redis ZSet + Lua（gsRecReadSeen / gsRecMarkSeen）维持最近 24h 最多 500 条已曝光集合，
 *      首页优先未曝光，仅不足一页时按最早曝光时间降权补齐；
 *    - 重排后将完整有序 ID 列表存入 Redis 短时快照（gs:rec:feed:<uid>:<sid>，TTL 600s）并签发 v:2 HMAC 游标，
 *      翻页实时回库复核可见性；个人关闭 personalizeEnabled 时不进本服务，严格走全局衰减热度排序。
 */
import crypto from 'node:crypto'
import type { Pool } from 'pg'
import type { PostCategory, SliceKey } from '@/data/constants'
import { DataError } from '@/data/errors'

import type { ServerConfig } from '../config'
import type { RedisClient } from '../redis/client'
import type { FunnelRecallSource, FunnelService } from './funnel.service'
import { loadPostTagsMap, signCursor, verifyCursor, visiblePostWhereSql, type PostViewRow } from './plaza.shared'
import {
  buildInterestProfileFromEvents,
  inferWhitelistCityId,
  PROFILE_PG_FRESH_MS,
  PROFILE_REDIS_PREFIX,
  PROFILE_REDIS_TTL_SEC,
  PROFILE_WINDOW_DAYS,
  REC_EXPLORE_MAX_AGE_MS,
  REC_FEED_REDIS_TTL_SEC,
  REC_SEEN_MAX,
  REC_SEEN_WINDOW_MS,
  rerankCandidates,
  scoreCandidate,
  type ProfileEvent,
  type RecommendCandidate,
  type SocialHopTier,
  type UserInterestProfile,
} from './recommend.shared'

const DAY_MS = 24 * 60 * 60_000
const RECALL_CITY_LIMIT = 60
const RECALL_PREF_LIMIT = 60
const RECALL_SOCIAL_LIMIT = 50
const RECALL_EXPLORE_LIMIT = 40
const RECALL_FALLBACK_LIMIT = 60

/** V1.3-4 升 v3：绑定 category 筛选，旧 v2 游标一律拒绝 */
export type DiscoverPersonalizedCursor = {
  v: 3
  tab: 'discover'
  slice: SliceKey | null
  category: PostCategory | null
  tag: string | null
  personalize: true
  sessionId: string
  offset: number
}

export interface RecommendServiceDeps {
  pool: Pool
  redis: RedisClient
  config: ServerConfig
  now: () => number
  funnelService?: FunnelService
}

function selectPostColumnsSql(viewerParam: string): string {
  return `p.*,
          u.name AS author_name,
          u.avatar_seed AS author_avatar_seed,
          u.avatar_url AS author_avatar_url,
          u.slice_id AS author_slice_id,
          u.is_demo AS author_is_demo,
          u.status AS author_status,
          EXISTS(SELECT 1 FROM post_marks m WHERE m.post_id = p.id AND m.user_id = ${viewerParam} AND m.kind = 'liked') AS viewer_liked,
          EXISTS(SELECT 1 FROM post_marks m WHERE m.post_id = p.id AND m.user_id = ${viewerParam} AND m.kind = 'favorited') AS viewer_favorited`
}

export function createRecommendService(deps: RecommendServiceDeps) {
  const { pool, redis, config, now } = deps

  async function computeAndPersistProfile(userId: string, nowMs: number): Promise<UserInterestProfile> {
    const cutoffIso = new Date(nowMs - PROFILE_WINDOW_DAYS * DAY_MS).toISOString()
    const nowIso = new Date(nowMs).toISOString()

    // 并行提取近 30 天站内切片/标签/城市交互信号（绝不读取任何坐标、性别或年龄字段）
    const [
      meetupsRes,
      convRes,
      sigCreateRes,
      sigRespRes,
      marksRes,
      commentsRes,
      postsRes,
      viewsRes,
      feedbackRes,
    ] = await Promise.all([
      pool.query<{ slice: SliceKey; met_at: Date | string }>(
        `SELECT slice, met_at FROM user_meetups
         WHERE (a_id = $1::uuid OR b_id = $1::uuid) AND met_at > $2::timestamptz`,
        [userId, cutoffIso],
      ),
      pool.query<{ slice: SliceKey | null; category: PostCategory; created_at: Date | string; post_id: string; city_id: string | null }>(
        `SELECT p.slice, p.category, pc.created_at, p.id AS post_id, p.city_id
         FROM post_conversions pc
         JOIN posts p ON p.id = pc.post_id
         WHERE pc.visitor_id = $1::uuid AND pc.created_at > $2::timestamptz`,
        [userId, cutoffIso],
      ),
      pool.query<{ slice: SliceKey; place_label: string; created_at: Date | string }>(
        `SELECT slice, place_label, created_at FROM signals
         WHERE visitor_id = $1::uuid AND created_at > $2::timestamptz`,
        [userId, cutoffIso],
      ),
      pool.query<{ slice: SliceKey; place_label: string; created_at: Date | string }>(
        `SELECT s.slice, s.place_label, sr.created_at
         FROM signal_responses sr
         JOIN signals s ON s.id = sr.signal_id
         WHERE sr.responder_id = $1::uuid AND sr.status <> 'withdrawn' AND sr.created_at > $2::timestamptz`,
        [userId, cutoffIso],
      ),
      pool.query<{ kind: 'liked' | 'favorited'; created_at: Date | string; post_id: string; slice: SliceKey | null; category: PostCategory; city_id: string | null }>(
        `SELECT m.kind, m.created_at, p.id AS post_id, p.slice, p.category, p.city_id
         FROM post_marks m
         JOIN posts p ON p.id = m.post_id
         WHERE m.user_id = $1::uuid AND m.created_at > $2::timestamptz`,
        [userId, cutoffIso],
      ),
      pool.query<{ created_at: Date | string; post_id: string; slice: SliceKey | null; category: PostCategory; city_id: string | null }>(
        `SELECT c.created_at, p.id AS post_id, p.slice, p.category, p.city_id
         FROM post_comments c
         JOIN posts p ON p.id = c.post_id
         WHERE c.author_id = $1::uuid AND c.created_at > $2::timestamptz`,
        [userId, cutoffIso],
      ),
      pool.query<{ post_id: string; slice: SliceKey | null; category: PostCategory; city_id: string | null; created_at: Date | string }>(
        `SELECT id AS post_id, slice, category, city_id, created_at FROM posts
         WHERE author_id = $1::uuid AND created_at > $2::timestamptz`,
        [userId, cutoffIso],
      ),
      pool.query<{ viewed_at: Date | string; post_id: string; slice: SliceKey | null; category: PostCategory; city_id: string | null }>(
        `SELECT pv.viewed_at, p.id AS post_id, p.slice, p.category, p.city_id
         FROM post_views pv
         JOIN posts p ON p.id = pv.post_id
         WHERE pv.viewer_id = $1::uuid AND pv.viewed_at > $2::timestamptz`,
        [userId, cutoffIso],
      ),
      pool.query<{ reason: 'not_interested' | 'less_like_this'; created_at: Date | string; post_id: string; slice: SliceKey | null; category: PostCategory }>(
        `SELECT pf.reason, pf.created_at, p.id AS post_id, p.slice, p.category
         FROM post_feedback pf
         JOIN posts p ON p.id = pf.post_id
         WHERE pf.user_id = $1::uuid AND pf.created_at > $2::timestamptz`,
        [userId, cutoffIso],
      ),
    ])

    const postIds = new Set<string>()
    for (const r of convRes.rows) postIds.add(r.post_id)
    for (const r of marksRes.rows) postIds.add(r.post_id)
    for (const r of commentsRes.rows) postIds.add(r.post_id)
    for (const r of postsRes.rows) postIds.add(r.post_id)
    for (const r of viewsRes.rows) postIds.add(r.post_id)
    for (const r of feedbackRes.rows) postIds.add(r.post_id)

    const tagsMap = await loadPostTagsMap(pool, [...postIds])
    const events: ProfileEvent[] = []

    for (const r of meetupsRes.rows) {
      events.push({ kind: 'meetup', slice: r.slice, atMs: Date.parse(new Date(r.met_at).toISOString()) })
    }
    for (const r of convRes.rows) {
      events.push({
        kind: 'conversion',
        slice: r.slice,
        category: r.category,
        tags: tagsMap.get(r.post_id),
        cityId: r.city_id,
        atMs: Date.parse(new Date(r.created_at).toISOString()),
      })
    }
    for (const r of sigCreateRes.rows) {
      events.push({
        kind: 'signal_create',
        slice: r.slice,
        placeLabel: r.place_label,
        atMs: Date.parse(new Date(r.created_at).toISOString()),
      })
    }
    for (const r of sigRespRes.rows) {
      events.push({
        kind: 'signal_respond',
        slice: r.slice,
        placeLabel: r.place_label,
        atMs: Date.parse(new Date(r.created_at).toISOString()),
      })
    }
    for (const r of marksRes.rows) {
      events.push({
        kind: r.kind === 'favorited' ? 'favorite' : 'like',
        slice: r.slice,
        category: r.category,
        tags: tagsMap.get(r.post_id),
        cityId: r.city_id,
        atMs: Date.parse(new Date(r.created_at).toISOString()),
      })
    }
    for (const r of commentsRes.rows) {
      events.push({
        kind: 'comment',
        slice: r.slice,
        category: r.category,
        tags: tagsMap.get(r.post_id),
        cityId: r.city_id,
        atMs: Date.parse(new Date(r.created_at).toISOString()),
      })
    }
    for (const r of postsRes.rows) {
      events.push({
        kind: 'post_create',
        slice: r.slice,
        category: r.category,
        tags: tagsMap.get(r.post_id),
        cityId: r.city_id,
        atMs: Date.parse(new Date(r.created_at).toISOString()),
      })
    }
    for (const r of viewsRes.rows) {
      events.push({
        kind: 'view',
        slice: r.slice,
        category: r.category,
        tags: tagsMap.get(r.post_id),
        cityId: r.city_id,
        atMs: Date.parse(new Date(r.viewed_at).toISOString()),
      })
    }
    for (const r of feedbackRes.rows) {
      events.push({
        kind: r.reason === 'less_like_this' ? 'feedback_less' : 'feedback_not_interested',
        slice: r.slice,
        category: r.category,
        tags: tagsMap.get(r.post_id),
        atMs: Date.parse(new Date(r.created_at).toISOString()),
      })
    }

    const profile = buildInterestProfileFromEvents(userId, events, nowMs)

    await pool.query(
      `INSERT INTO user_interest_profiles (
         user_id, slice_weights, tag_weights, home_city_id, interaction_count, computed_at, updated_at, category_weights
       )
       VALUES ($1, $2::jsonb, $3::jsonb, $4, $5, $6::timestamptz, $6::timestamptz, $7::jsonb)
       ON CONFLICT (user_id) DO UPDATE
         SET slice_weights = EXCLUDED.slice_weights,
             category_weights = EXCLUDED.category_weights,
             tag_weights = EXCLUDED.tag_weights,
             home_city_id = EXCLUDED.home_city_id,
             interaction_count = EXCLUDED.interaction_count,
             computed_at = EXCLUDED.computed_at,
             updated_at = EXCLUDED.updated_at`,
      [
        userId,
        JSON.stringify(profile.sliceWeights),
        JSON.stringify(profile.tagWeights),
        profile.homeCityId,
        profile.interactionCount,
        nowIso,
        JSON.stringify(profile.categoryWeights),
      ],
    )

    try {
      await Promise.all([
        redis.set(`${PROFILE_REDIS_PREFIX}${userId}`, JSON.stringify(profile), 'EX', PROFILE_REDIS_TTL_SEC),
        redis.del(`gs:rec:dirty:${userId}`),
      ])
    } catch {
      // Redis 缓存写入失败不阻断推荐响应
    }

    return profile
  }

  async function getOrComputeProfile(userId: string, nowMs: number): Promise<UserInterestProfile> {
    try {
      const [dirty, cached] = await Promise.all([
        redis.get(`gs:rec:dirty:${userId}`),
        redis.get(`${PROFILE_REDIS_PREFIX}${userId}`),
      ])
      if (!dirty && cached) {
        const parsed = JSON.parse(cached) as UserInterestProfile
        if (parsed && parsed.userId === userId) return { ...parsed, categoryWeights: parsed.categoryWeights ?? {} }
      }

      if (!dirty) {
        const pgRes = await pool.query<{
          slice_weights: Partial<Record<SliceKey, number>>
          category_weights: Partial<Record<PostCategory, number>> | null
          tag_weights: Record<string, number>
          home_city_id: string | null
          interaction_count: number
          computed_at: Date | string
        }>(
          `SELECT slice_weights, category_weights, tag_weights, home_city_id, interaction_count, computed_at
           FROM user_interest_profiles
           WHERE user_id = $1`,
          [userId],
        )
        const row = pgRes.rows[0]
        if (row) {
          const computedMs = Date.parse(new Date(row.computed_at).toISOString())
          if (nowMs - computedMs < PROFILE_PG_FRESH_MS) {
            const profile: UserInterestProfile = {
              userId,
              sliceWeights: row.slice_weights ?? {},
              categoryWeights: row.category_weights ?? {},
              tagWeights: row.tag_weights ?? {},
              homeCityId: inferWhitelistCityId(row.home_city_id),
              interactionCount: row.interaction_count ?? 0,
              computedAt: new Date(computedMs).toISOString(),
            }
            await redis
              .set(`${PROFILE_REDIS_PREFIX}${userId}`, JSON.stringify(profile), 'EX', PROFILE_REDIS_TTL_SEC)
              .catch(() => undefined)
            return profile
          }
        }
      }
    } catch {
      // 缓存读失败回落 PG 重算
    }

    return computeAndPersistProfile(userId, nowMs)
  }

  async function readSeenMap(userId: string, nowMs: number): Promise<Map<string, number>> {
    const map = new Map<string, number>()
    try {
      const raw = await redis.gsRecReadSeen(
        `gs:rec:seen:${userId}`,
        String(nowMs),
        String(REC_SEEN_WINDOW_MS),
      )
      for (let i = 0; i + 1 < raw.length; i += 2) {
        const id = raw[i]
        const score = Number(raw[i + 1])
        if (id && Number.isFinite(score)) {
          map.set(id, score)
        }
      }
    } catch {
      // Redis 曝光去重不可用时平滑降级为空集
    }
    return map
  }

  async function markSeenIds(userId: string, postIds: readonly string[], nowMs: number): Promise<void> {
    if (postIds.length === 0) return
    try {
      await redis.gsRecMarkSeen(
        `gs:rec:seen:${userId}`,
        String(nowMs),
        String(REC_SEEN_WINDOW_MS),
        String(REC_SEEN_MAX),
        ...postIds,
      )
    } catch {
      // 曝光记录写入失败不阻断列表响应
    }
  }

  async function loadSocialHopMap(viewerId: string): Promise<{
    authorTiers: Map<string, SocialHopTier>
    socialAuthorIds: string[]
  }> {
    const [buddiesRes, followsRes, secondHopRes] = await Promise.all([
      pool.query<{ peer_id: string }>(
        `SELECT CASE WHEN a_id = $1::uuid THEN b_id ELSE a_id END AS peer_id
         FROM buddies WHERE a_id = $1::uuid OR b_id = $1::uuid`,
        [viewerId],
      ),
      pool.query<{ followee_id: string; is_mutual: boolean }>(
        `SELECT f1.followee_id,
                EXISTS(SELECT 1 FROM follows f2 WHERE f2.follower_id = f1.followee_id AND f2.followee_id = $1::uuid) AS is_mutual
         FROM follows f1
         WHERE f1.follower_id = $1::uuid`,
        [viewerId],
      ),
      pool.query<{ target_id: string }>(
        `SELECT DISTINCT f2.followee_id AS target_id
         FROM follows f1
         JOIN follows f2 ON f2.follower_id = f1.followee_id
         WHERE f1.follower_id = $1::uuid
           AND f2.followee_id <> $1::uuid
           AND NOT EXISTS (
             SELECT 1 FROM blocks b
             WHERE (b.blocker_id = $1::uuid AND b.blocked_id = f2.followee_id)
                OR (b.blocker_id = f2.followee_id AND b.blocked_id = $1::uuid)
           )
         LIMIT 80`,
        [viewerId],
      ),
    ])

    const authorTiers = new Map<string, SocialHopTier>()
    for (const r of secondHopRes.rows) {
      authorTiers.set(r.target_id, 'second_degree')
    }
    for (const r of followsRes.rows) {
      authorTiers.set(r.followee_id, r.is_mutual ? 'mutual' : 'following')
    }
    for (const r of buddiesRes.rows) {
      authorTiers.set(r.peer_id, 'buddy')
    }

    return { authorTiers, socialAuthorIds: [...authorTiers.keys()] }
  }

  async function fetchVisiblePostsByOrderedIds(
    viewerId: string,
    orderedIds: readonly string[],
    slice: SliceKey | null,
    category: PostCategory | null,
    tagNorm: string | null,
  ): Promise<PostViewRow[]> {
    if (orderedIds.length === 0) return []
    const params: unknown[] = [viewerId, orderedIds]
    const conds: string[] = [
      `p.id = ANY($2::uuid[])`,
      visiblePostWhereSql('p', '$1::uuid'),
      `NOT EXISTS (SELECT 1 FROM post_feedback pf WHERE pf.user_id = $1::uuid AND pf.post_id = p.id)`,
    ]
    if (slice) {
      params.push(slice)
      conds.push(`p.slice = $${params.length}`)
    }
    if (category) {
      params.push(category)
      conds.push(`p.category = $${params.length}`)
    }
    if (tagNorm) {
      params.push(tagNorm)
      conds.push(`EXISTS (SELECT 1 FROM post_tags pt WHERE pt.post_id = p.id AND lower(pt.tag) = $${params.length})`)
    }
    const res = await pool.query<PostViewRow>(
      `SELECT ${selectPostColumnsSql('$1::uuid')}
       FROM posts p
       JOIN users u ON u.id = p.author_id
       WHERE ${conds.join(' AND ')}`,
      params,
    )
    const byId = new Map(res.rows.map((r) => [r.id, r]))
    const out: PostViewRow[] = []
    for (const id of orderedIds) {
      const row = byId.get(id)
      if (row) out.push(row)
    }
    return out
  }

  return {
    getProfile(viewerId: string): Promise<UserInterestProfile> {
      return getOrComputeProfile(viewerId, now())
    },

    async listDiscoverPersonalized(
      viewerId: string,
      options: {
        slice: SliceKey | null
        category: PostCategory | null
        tagNorm: string | null
        limit: number
        cursor?: string | null
      },
    ): Promise<{ rows: PostViewRow[]; nextCursor: string | null }> {
      const { slice, category, tagNorm, limit, cursor } = options
      const nowMs = now()
      const nowIso = new Date(nowMs).toISOString()

      // 若带游标：先校验 HMAC，再从 Redis 短时快照续取并实时复核可见性
      if (cursor) {
        const decoded = verifyCursor<DiscoverPersonalizedCursor>(config.authPepper, cursor)
        if (
          !decoded ||
          decoded.v !== 3 ||
          decoded.tab !== 'discover' ||
          decoded.personalize !== true ||
          decoded.slice !== slice ||
          (decoded.category ?? null) !== category ||
          (decoded.tag ?? null) !== tagNorm ||
          typeof decoded.sessionId !== 'string' ||
          typeof decoded.offset !== 'number' ||
          !Number.isInteger(decoded.offset) ||
          decoded.offset < 0
        ) {
          throw new DataError('分页参数不正确', 'invalid_input')
        }

        const rawList = await redis.get(`gs:rec:feed:${viewerId}:${decoded.sessionId}`).catch(() => null)
        if (rawList) {
          const snapshotIds = JSON.parse(rawList) as string[]
          const windowIds = snapshotIds.slice(decoded.offset, decoded.offset + limit + 25)
          const visibleRows = await fetchVisiblePostsByOrderedIds(viewerId, windowIds, slice, category, tagNorm)
          const pageRows = visibleRows.slice(0, limit)
          await markSeenIds(
            viewerId,
            pageRows.map((r) => r.id),
            nowMs,
          )
          const lastReturned = pageRows[pageRows.length - 1]
          const lastSnapshotIdx = lastReturned ? snapshotIds.indexOf(lastReturned.id, decoded.offset) : -1
          const nextOffset = lastSnapshotIdx >= 0 ? lastSnapshotIdx + 1 : snapshotIds.length
          const hasMore = pageRows.length === limit && nextOffset < snapshotIds.length
          const nextCursor = hasMore
            ? signCursor(config.authPepper, {
                v: 3,
                tab: 'discover',
                slice,
                category,
                tag: tagNorm,
                personalize: true,
                sessionId: decoded.sessionId,
                offset: nextOffset,
              })
            : null
          return { rows: pageRows, nextCursor }
        }
        // 快照若因超过 10 分钟 TTL 过期，平滑重建新一轮排序首页
      }

      const [profile, seenMap, socialInfo] = await Promise.all([
        getOrComputeProfile(viewerId, nowMs),
        readSeenMap(viewerId, nowMs),
        loadSocialHopMap(viewerId),
      ])

      // V1.3-4：偏好路按内容分区召回（pref_category，命中 idx_posts_category_latest）
      const topCategories = Object.entries(profile.categoryWeights ?? {})
        .filter(([, w]) => typeof w === 'number' && w > 0)
        .sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0))
        .slice(0, 3)
        .map(([k]) => k as PostCategory)

      const topTags = Object.entries(profile.tagWeights)
        .filter(([, w]) => w > 0)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 10)
        .map(([t]) => t)

      const baseFilter = (alias: string, params: unknown[]): string => {
        const conds: string[] = [
          visiblePostWhereSql(alias, '$1::uuid'),
          `NOT EXISTS (SELECT 1 FROM post_feedback pf WHERE pf.user_id = $1::uuid AND pf.post_id = ${alias}.id)`,
        ]
        if (slice) {
          params.push(slice)
          conds.push(`${alias}.slice = $${params.length}`)
        }
        if (category) {
          params.push(category)
          conds.push(`${alias}.category = $${params.length}`)
        }
        if (tagNorm) {
          params.push(tagNorm)
          conds.push(
            `EXISTS (SELECT 1 FROM post_tags pt WHERE pt.post_id = ${alias}.id AND lower(pt.tag) = $${params.length})`,
          )
        }
        return conds.join(' AND ')
      }

      const hotOrderExpr = `(
        (p.like_count + p.comment_count * 2 + p.signal_count * 3 + 1)::double precision
        / POWER(GREATEST(0::double precision, EXTRACT(EPOCH FROM ($2::timestamptz - p.created_at)) / 3600.0) + 2.0, 0.75)
      )`

      // 路 1：同城热门（若用户无常驻城市则查全网热门）
      const cityQuery = (() => {
        const params: unknown[] = [viewerId, nowIso]
        const where = baseFilter('p', params)
        let extra = ''
        if (profile.homeCityId) {
          params.push(profile.homeCityId)
          extra = `AND p.city_id = $${params.length}`
        }
        params.push(RECALL_CITY_LIMIT)
        return pool.query<PostViewRow>(
          `SELECT ${selectPostColumnsSql('$1::uuid')}
           FROM posts p
           JOIN users u ON u.id = p.author_id
           WHERE ${where} ${extra}
           ORDER BY ${hotOrderExpr} DESC, p.created_at DESC, p.id DESC
           LIMIT $${params.length}`,
          params,
        )
      })()

      // 路 2：偏好切片 / 标签池（若无显式偏好则查最近互动帖兜底）
      const prefQuery = (() => {
        const params: unknown[] = [viewerId, nowIso]
        const where = baseFilter('p', params)
        const prefClauses: string[] = []
        if (!category && topCategories.length > 0) {
          params.push(topCategories)
          prefClauses.push(`p.category = ANY($${params.length}::text[])`)
        }
        if (topTags.length > 0) {
          params.push(topTags)
          prefClauses.push(
            `EXISTS (SELECT 1 FROM post_tags pt WHERE pt.post_id = p.id AND lower(pt.tag) = ANY($${params.length}::text[]))`,
          )
        }
        const extra = prefClauses.length > 0 ? `AND (${prefClauses.join(' OR ')})` : ''
        params.push(RECALL_PREF_LIMIT)
        return pool.query<PostViewRow>(
          `SELECT ${selectPostColumnsSql('$1::uuid')}
           FROM posts p
           JOIN users u ON u.id = p.author_id
           WHERE ${where} ${extra}
           ORDER BY ${hotOrderExpr} DESC, p.created_at DESC, p.id DESC
           LIMIT $${params.length}`,
          params,
        )
      })()

      // 路 3：一二度关系池（搭子/互关/关注/一度关注的关注）
      const socialQuery = (() => {
        if (socialInfo.socialAuthorIds.length === 0) {
          return Promise.resolve({ rows: [] as PostViewRow[] })
        }
        const cutoff30d = new Date(nowMs - PROFILE_WINDOW_DAYS * DAY_MS).toISOString()
        const params: unknown[] = [viewerId, socialInfo.socialAuthorIds, cutoff30d]
        const where = baseFilter('p', params)
        params.push(RECALL_SOCIAL_LIMIT)
        return pool.query<PostViewRow>(
          `SELECT ${selectPostColumnsSql('$1::uuid')}
           FROM posts p
           JOIN users u ON u.id = p.author_id
           WHERE ${where}
             AND p.author_id = ANY($2::uuid[])
             AND p.created_at > $3::timestamptz
           ORDER BY p.created_at DESC, p.id DESC
           LIMIT $${params.length}`,
          params,
        )
      })()

      // 路 4：48h 新帖探索池
      const exploreCutoffIso = new Date(nowMs - REC_EXPLORE_MAX_AGE_MS).toISOString()
      const exploreQuery = (() => {
        const params: unknown[] = [viewerId, exploreCutoffIso]
        const where = baseFilter('p', params)
        params.push(RECALL_EXPLORE_LIMIT)
        return pool.query<PostViewRow>(
          `SELECT ${selectPostColumnsSql('$1::uuid')}
           FROM posts p
           JOIN users u ON u.id = p.author_id
           WHERE ${where} AND p.created_at >= $2::timestamptz
           ORDER BY p.created_at DESC, p.id DESC
           LIMIT $${params.length}`,
          params,
        )
      })()

      const [cityRes, prefRes, socialRes, exploreRes] = await Promise.all([
        cityQuery,
        prefQuery,
        socialQuery,
        exploreQuery,
      ])

      const rowMap = new Map<string, PostViewRow>()
      const exploreIdSet = new Set<string>()
      for (const r of exploreRes.rows) {
        exploreIdSet.add(r.id)
        rowMap.set(r.id, r)
      }
      for (const r of [...cityRes.rows, ...prefRes.rows, ...socialRes.rows]) {
        if (!rowMap.has(r.id)) rowMap.set(r.id, r)
      }

      // 若小社区或城市限定后候选不足，补拉全网衰减热门兜底避免漏帖
      if (rowMap.size < Math.max(limit * 2, 40)) {
        const params: unknown[] = [viewerId, nowIso]
        const where = baseFilter('p', params)
        params.push(RECALL_FALLBACK_LIMIT)
        const fallbackRes = await pool.query<PostViewRow>(
          `SELECT ${selectPostColumnsSql('$1::uuid')}
           FROM posts p
           JOIN users u ON u.id = p.author_id
           WHERE ${where}
           ORDER BY ${hotOrderExpr} DESC, p.created_at DESC, p.id DESC
           LIMIT $${params.length}`,
          params,
        )
        for (const r of fallbackRes.rows) {
          if (!rowMap.has(r.id)) rowMap.set(r.id, r)
        }
      }

      const candidateRows = [...rowMap.values()]
      if (candidateRows.length === 0) {
        return { rows: [], nextCursor: null }
      }

      const tagsMap = await loadPostTagsMap(
        pool,
        candidateRows.map((r) => r.id),
      )

      type CandidateWithRow = RecommendCandidate & { row: PostViewRow }
      const scored = candidateRows.map((row) => {
        const createdAtMs = Date.parse(new Date(row.created_at).toISOString())
        const isExplore = exploreIdSet.has(row.id) || nowMs - createdAtMs <= REC_EXPLORE_MAX_AGE_MS
        const cand: CandidateWithRow = {
          id: row.id,
          authorId: row.author_id,
          slice: row.slice,
          category: row.category,
          cityId: row.city_id,
          tags: tagsMap.get(row.id) ?? [],
          likeCount: row.like_count,
          commentCount: row.comment_count,
          signalCount: row.signal_count,
          meetCount: row.meet_count,
          createdAtMs,
          relationTier: socialInfo.authorTiers.get(row.author_id) ?? 'none',
          isExploreCandidate: isExplore,
          seenAtMs: seenMap.get(row.id) ?? null,
          row,
        }
        return {
          item: cand,
          score: scoreCandidate(cand, profile, nowMs),
        }
      })

      const dominantCategory = topCategories[0] ?? null
      const reranked = rerankCandidates(scored, {
        limit,
        hasCategoryFilter: category !== null,
        dominantCategory,
      })

      const pageItems = reranked.slice(0, limit)
      await markSeenIds(
        viewerId,
        pageItems.map((c) => c.id),
        nowMs,
      )

      if (deps.funnelService && pageItems.length > 0) {
        void deps.funnelService.recordBatchExposures(
          pageItems.map((c) => {
            const recallSource: FunnelRecallSource = c.isExploreCandidate
              ? 'explore_new'
              : c.relationTier !== 'none'
                ? 'social_2hop'
                : topCategories.includes(c.category)
                  ? 'pref_category'
                  : 'city_hot'
            return { slice: c.slice, category: c.category, recallSource, personalizeEnabled: true }
          }),
        )
      }

      let nextCursor: string | null = null
      if (reranked.length > limit) {
        const sessionId = crypto.randomUUID().slice(0, 12)
        const orderedIds = reranked.map((c) => c.id)
        try {
          await redis.set(
            `gs:rec:feed:${viewerId}:${sessionId}`,
            JSON.stringify(orderedIds),
            'EX',
            REC_FEED_REDIS_TTL_SEC,
          )
          nextCursor = signCursor(config.authPepper, {
            v: 3,
            tab: 'discover',
            slice,
            category,
            tag: tagNorm,
            personalize: true,
            sessionId,
            offset: limit,
          })
        } catch {
          nextCursor = null
        }
      }

      return {
        rows: pageItems.map((c) => c.row),
        nextCursor,
      }
    },
  }
}

export type RecommendService = ReturnType<typeof createRecommendService>
