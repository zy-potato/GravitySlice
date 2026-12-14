/**
 * 广场核心服务（V1.2-3）：发帖、HMAC 签名键集游标分页（P1）、限时编辑、24h 浏览去重、
 * 同感/收藏、负反馈与个性化开关（P2）、城市同切片「附近正在约」模糊联动（P4）。
 */
import crypto from 'node:crypto'
import type { Pool } from 'pg'
import {
  MEETUP_CATEGORY_WINDOW_MS,
  PLAZA_FEED_TABS,
  isPostCategory,
  type PostCategory,
  POST_EDIT_MAX,
  POST_EDIT_WINDOW_MS,
  POST_FEEDBACK_REASONS,
  POST_TEXT_MAX,
  POST_TITLE_MAX,
  POSTS_PAGE_SIZE,
  SLICES,
  closestPostAspect,
  normalizePostText,
  sensitiveText,
  type CreatePostInput,
  type EditPostInput,
  type PlazaFeedTab,
  type PostFeedbackReason,
  type PostMarkKind,
  type PostPage,
  type PostQuery,
  type PostView,
  type PublicPostPreview,
  type PrivacySettings,
  type PrivacySettingsPatch,
  type SliceKey,
} from '@/data/constants'
import { DataError } from '@/data/errors'
import { CITIES } from '@/lib/places'
import { containsSensitive } from '@/lib/sensitive'
import { extractPostTags, normalizeTagFilter } from '@/lib/tags'

import type { AuditEnqueuer } from '../agent/auditEnqueue'
import type { ServerConfig } from '../config'
import { onCommit, withTransaction } from '../db/pool'
import type { ModerationService } from '../moderation'
import type { RedisClient } from '../redis/client'
import type { S3Storage } from '../storage/s3'
import type { FunnelService } from './funnel.service'
import { emitPostMentionNotification, emitReactionNotification } from './notification.shared'
import { markRecommendProfileDirty } from './recommend.shared'
import type { RecommendService } from './recommend.service'
import {
  API_POSTS_PAGE_DEFAULT,
  buildPostView,
  canViewerSeePost,
  cleanupOrphanImages,
  countVisibleCommentsForPost,
  filterAllowedPostMentions,
  loadPostImagesMap,
  loadPostMentionsMap,
  loadPostTagsMap,
  loadPostVideosMap,
  normalizePostMentionIds,
  POST_HOURLY_LIMIT,
  POST_HOURLY_WINDOW_MS,
  POST_INVALID,
  signCursor,
  syncPostTags,
  validateCreatePostInput,
  verifyCursor,
  visiblePostWhereSql,
  type PostImageRow,
  type PostRow,
  type PostViewRow,
} from './plaza.shared'
import {
  consumeRateBucket,
  isUuid,
  type Queryable,
  lazyExpireSignals,
  requireActiveUser,
  requireRegisteredUser,
  requireWritableUser,
  toIso,
  toIsoRequired,
} from './signal.shared'

const MARK_WINDOW_MS = 10 * 60_000
const MARK_LIMIT = 120
const VIEW_DEDUPE_MS = 24 * 60 * 60_000
const NEARBY_ACTIVE_RADIUS_METERS = 50_000

const CITY_MAP = new Map(CITIES.map((c) => [c.id, c]))

/** V1.3-4 游标升级为 v2（新增 category 与 featured 分支）；v1 游标一律拒绝，前端丢弃游标重拉第一页（契约 §2.3） */
type FeedCursorPayload =
  | { v: 2; tab: 'local' | 'following'; cityId: string | null; slice: SliceKey | null; category: PostCategory | null; tag?: string | null; sort: 'latest' | 'hot'; createdAt: string; id: string; likes?: number }
  | { v: 2; tab: 'discover'; cityId: null; slice: SliceKey | null; category: PostCategory | null; tag?: string | null; sort: 'discover'; personalize: boolean; anchorMs: number; scoreBp: number; createdAt: string; id: string }
  | { v: 2; tab: 'featured'; cityId: null; slice: SliceKey | null; category: PostCategory | null; tag?: string | null; featuredAt: string; id: string }

export interface PlazaServiceDeps {
  pool: Pool
  redis: RedisClient
  s3: S3Storage
  config: ServerConfig
  now: () => number
  recommendService: RecommendService
  moderationService?: ModerationService
  funnelService?: FunnelService
  auditEnqueuer?: AuditEnqueuer
}

export function createPlazaService(deps: PlazaServiceDeps) {
  const { pool, redis, s3, config, now, recommendService, moderationService, funnelService, auditEnqueuer } = deps
  const iso = () => new Date(now()).toISOString()

  /**
   * V1.3-4 约局返图资格（契约 §1.3）：作者近 30 天在 user_meetups 中至少出现一次（a_id / b_id 各走一条
   * (x_id, met_at DESC) 索引的范围扫描，EXISTS 命中首行即停）。只判定有 / 无，不把记录带进帖子。
   */
  async function requireMeetupCategory(client: Queryable, userId: string, nowMs: number): Promise<void> {
    const since = new Date(nowMs - MEETUP_CATEGORY_WINDOW_MS).toISOString()
    const res = await client.query<{ ok: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM user_meetups WHERE a_id = $1 AND met_at >= $2::timestamptz)
           OR EXISTS (SELECT 1 FROM user_meetups WHERE b_id = $1 AND met_at >= $2::timestamptz) AS ok`,
      [userId, since],
    )
    if (!res.rows[0]?.ok) throw new DataError('约局返图需要先完成一次线下碰面', 'invalid_input', 'category')
  }

  /**
   * P4 批量计算「附近正在约」：按 (cityId, slice) 去重后 1 次 PostGIS 查询，
   * 仅返回模糊布尔状态（同城 50km 内存在非本人且未拉黑的活跃信号），绝不外泄距离/数量/坐标。
   */
  async function loadNearbyActiveMap(
    viewerId: string,
    rows: readonly PostViewRow[],
    fallbackCityId: string | null,
    nowIso: string,
  ): Promise<Set<string>> {
    const pairs: Array<{ key: string; cityId: string; slice: SliceKey; lat: number; lng: number }> = []
    const seen = new Set<string>()
    for (const row of rows) {
      if (!row.slice) continue
      const cid = row.city_id ?? fallbackCityId
      if (!cid) continue
      const city = CITY_MAP.get(cid)
      if (!city) continue
      const key = `${cid}:${row.slice}`
      if (seen.has(key)) continue
      seen.add(key)
      pairs.push({ key, cityId: cid, slice: row.slice, lat: city.lat, lng: city.lng })
    }
    const activeKeys = new Set<string>()
    if (pairs.length === 0) return activeKeys

    await lazyExpireSignals(pool, nowIso)
    const keys = pairs.map((p) => p.key)
    const slices = pairs.map((p) => p.slice)
    const lngs = pairs.map((p) => p.lng)
    const lats = pairs.map((p) => p.lat)

    const res = await pool.query<{ pair_key: string }>(
      `SELECT DISTINCT q.pair_key
       FROM UNNEST($1::text[], $2::text[], $3::double precision[], $4::double precision[])
         AS q(pair_key, slice, lng, lat)
       WHERE EXISTS (
         SELECT 1 FROM signals s
         WHERE s.status = 'active'
           AND s.slice = q.slice
           AND s.visitor_id <> $5::uuid
           AND s.expires_at > $6::timestamptz
           AND NOT EXISTS (
             SELECT 1 FROM blocks b
             WHERE (b.blocker_id = $5::uuid AND b.blocked_id = s.visitor_id)
                OR (b.blocker_id = s.visitor_id AND b.blocked_id = $5::uuid)
           )
           AND ST_DWithin(
             s.geom,
             ST_SetSRID(ST_MakePoint(q.lng, q.lat), 4326)::geography,
             $7,
             false
           )
       )`,
      [keys, slices, lngs, lats, viewerId, nowIso, NEARBY_ACTIVE_RADIUS_METERS],
    )
    for (const r of res.rows) activeKeys.add(r.pair_key)
    return activeKeys
  }

  async function hydratePostViews(
    viewerId: string,
    rows: PostViewRow[],
    fallbackCityId: string | null = null,
  ): Promise<PostView[]> {
    if (rows.length === 0) return []
    const nowMs = now()
    const nowIso = new Date(nowMs).toISOString()
    const postIds = rows.map((r) => r.id)
    const [imagesMap, videosMap, tagsMap, mentionsMap, nearbyActiveSet] = await Promise.all([
      loadPostImagesMap(pool, postIds),
      loadPostVideosMap(pool, postIds),
      loadPostTagsMap(pool, postIds),
      loadPostMentionsMap(pool, postIds, viewerId, nowIso),
      loadNearbyActiveMap(viewerId, rows, fallbackCityId, nowIso),
    ])
    return rows.map((row) => {
      const cid = row.city_id ?? fallbackCityId
      const isNearbyActive = Boolean(row.slice && cid && nearbyActiveSet.has(`${cid}:${row.slice}`))
      return buildPostView(
        row,
        imagesMap.get(row.id) ?? [],
        viewerId,
        nowMs,
        isNearbyActive,
        tagsMap.get(row.id),
        videosMap.get(row.id) ?? null,
        mentionsMap.get(row.id),
      )
    })
  }

  async function loadSinglePostView(viewerId: string, postId: string): Promise<PostView | null> {
    if (!isUuid(viewerId) || !isUuid(postId)) return null
    const res = await pool.query<PostViewRow>(
      `SELECT p.*,
              u.name AS author_name,
              u.avatar_seed AS author_avatar_seed,
              u.avatar_url AS author_avatar_url,
              u.slice_id AS author_slice_id,
              u.is_demo AS author_is_demo,
              u.status AS author_status,
              EXISTS(SELECT 1 FROM post_marks m WHERE m.post_id = p.id AND m.user_id = $2::uuid AND m.kind = 'liked') AS viewer_liked,
              EXISTS(SELECT 1 FROM post_marks m WHERE m.post_id = p.id AND m.user_id = $2::uuid AND m.kind = 'favorited') AS viewer_favorited
       FROM posts p
       JOIN users u ON u.id = p.author_id
       WHERE p.id = $1 AND ${visiblePostWhereSql('p', '$2::uuid')}`,
      [postId, viewerId],
    )
    const row = res.rows[0]
    if (!row) return null
    row.visible_comment_count = await countVisibleCommentsForPost(pool, row.id, viewerId)
    const views = await hydratePostViews(viewerId, [row])
    return views[0] ?? null
  }

  async function readPrivacyRow(viewerId: string): Promise<PrivacySettings> {
    const res = await pool.query<{
      hide_follow_lists: boolean
      hide_from_nickname_search: boolean
      personalize_enabled: boolean
    }>(
      `SELECT hide_follow_lists, hide_from_nickname_search, personalize_enabled
       FROM user_privacy_settings
       WHERE user_id = $1`,
      [viewerId],
    )
    const row = res.rows[0]
    return {
      hideFollowLists: row?.hide_follow_lists === true,
      hideFromNicknameSearch: row?.hide_from_nickname_search === true,
      personalizeEnabled: row ? row.personalize_enabled : true,
    }
  }

  return {
    async createPost(visitorId: string, input: CreatePostInput): Promise<PostView> {
      const user = await requireWritableUser(pool, visitorId)
      if (user.status === 'pending_deletion') {
        throw new DataError('账号正在注销冷静期，撤销注销后才能发帖', 'forbidden')
      }

      const payload = validateCreatePostInput(input)
      const candidateMentionIds = normalizePostMentionIds(input.mentionIds, visitorId)
      const nowMs = now()
      const nowIso = new Date(nowMs).toISOString()

      // V1.3-2：云端/规则图文机审（block 同步拦截；review 置 auto_hidden=true 并进复审队列）
      const combinedPostText = [payload.title ?? '', payload.text, ...payload.tags].filter(Boolean).join('\n')
      const modVerdict = moderationService ? await moderationService.moderateText('post', combinedPostText) : null
      if (modVerdict?.decision === 'block') {
        throw new DataError('内容包含违规信息，请修改后重试', 'invalid_input', 'text')
      }
      const reviewHidden = modVerdict?.decision === 'review'

      await consumeRateBucket(
        redis,
        `gs:rl:post:${visitorId}`,
        nowMs,
        POST_HOURLY_WINDOW_MS,
        POST_HOURLY_LIMIT,
        '一小时内最多发 10 篇，晚点再发',
      )

      const postId = crypto.randomUUID()
      const { orphanKeys } = await withTransaction(pool, async (client) => {
        const orphans = await cleanupOrphanImages(client, nowMs)

        // 认领预传图片：按 id 升序加行锁 FOR UPDATE 校验归属与 ready 状态，防止并发重复认领同一图
        const claimedImages = new Map<string, PostImageRow>()
        if (payload.apiImageIds.length > 0) {
          const sortedIds = [...payload.apiImageIds].sort()
          const imgRes = await client.query<PostImageRow>(
            `SELECT * FROM post_images WHERE id = ANY($1::uuid[]) ORDER BY id ASC FOR UPDATE`,
            [sortedIds],
          )
          for (const row of imgRes.rows) {
            if (row.uploader_id !== visitorId || row.status !== 'ready') {
              throw new DataError('图片已过期，请重新添加', 'invalid_input', 'images')
            }
            claimedImages.set(row.id, row)
          }
          if (claimedImages.size !== payload.apiImageIds.length) {
            throw new DataError('图片已过期，请重新添加', 'invalid_input', 'images')
          }
        }

        let resolvedAspect = payload.aspect
        if (payload.video) {
          const vidRes = await client.query<{
            id: string
            uploader_id: string
            purpose: string
            post_id: string | null
            status: string
            width: number
            height: number
          }>(
            `SELECT id, uploader_id, purpose, post_id, status, width, height
             FROM media_videos WHERE id = $1 FOR UPDATE`,
            [payload.video.apiVideoId],
          )
          const vRow = vidRes.rows[0]
          if (!vRow || vRow.uploader_id !== visitorId || vRow.purpose !== 'post' || vRow.status !== 'ready' || vRow.post_id) {
            throw new DataError('视频还没准备好或已过期，请重选', 'invalid_input', 'video')
          }
          if (input.aspect === undefined) {
            resolvedAspect = closestPostAspect(vRow.width, vRow.height)
          }
        }

        if (payload.category === 'meetup') await requireMeetupCategory(client, visitorId, nowMs)

        await client.query(
          `INSERT INTO posts (
             id, author_id, title, text, aspect, slice,
             city_id, place_id, searched_place_name, searched_place_city, place_label,
             auto_hidden, created_at, category
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::timestamptz, $14)`,
          [
            postId,
            visitorId,
            payload.title,
            payload.text,
            resolvedAspect,
            payload.slice,
            payload.cityId,
            payload.placeId,
            payload.searchedPlaceName,
            payload.searchedPlaceCity,
            payload.placeLabel,
            reviewHidden,
            nowIso,
            payload.category,
          ],
        )

        if (reviewHidden && moderationService && modVerdict) {
          await moderationService.enqueueTask(client, {
            targetType: 'post',
            targetId: postId,
            ownerId: visitorId,
            scene: 'post',
            verdict: modVerdict,
            snippet: combinedPostText,
          })
        }

        if (payload.video) {
          await client.query(
            `UPDATE media_videos
             SET status = 'attached', post_id = $2, focal_x = $3, focal_y = $4
             WHERE id = $1`,
            [payload.video.apiVideoId, postId, payload.video.focalX, payload.video.focalY],
          )
        }

        for (let idx = 0; idx < payload.images.length; idx += 1) {
          const img = payload.images[idx]!
          if (img.apiImageId) {
            await client.query(
              `UPDATE post_images
               SET status = 'attached', post_id = $2, position = $3
               WHERE id = $1`,
              [img.apiImageId, postId, idx],
            )
          } else {
            // 演示静态路径（仅当测试/脚本显式传入演示图 ref 时支持）
            await client.query(
              `INSERT INTO post_images (id, uploader_id, post_id, position, status, mime_type, staging_key, object_key, width, height, created_at, confirmed_at)
               VALUES ($1, $2, $3, $4, 'attached', 'image/webp', $5, $5, $6, $7, $8::timestamptz, $8::timestamptz)`,
              [crypto.randomUUID(), visitorId, postId, idx, img.ref, img.width, img.height, nowIso],
            )
          }
        }

        await syncPostTags(client, postId, payload.tags)

        // V1.4-6 D2：事务内校验并落库发帖正文 @ 提及（仅互关/搭子且非封禁/非拉黑）；机审待复审隐藏帖暂不发通知
        const allowedMentionIds = await filterAllowedPostMentions(client, visitorId, candidateMentionIds, nowIso)
        for (const mid of allowedMentionIds) {
          await client.query(
            `INSERT INTO post_mentions (post_id, mentioned_user_id, created_at)
             VALUES ($1, $2, $3::timestamptz)
             ON CONFLICT (post_id, mentioned_user_id) DO NOTHING`,
            [postId, mid, nowIso],
          )
          if (!reviewHidden) {
            await emitPostMentionNotification(client, mid, visitorId, postId, nowIso)
          }
        }

        if (auditEnqueuer) {
          onCommit(client, () => {
            auditEnqueuer.enqueueAudit({ type: 'post', id: postId, contentVersion: 0 })
          })
        }

        return { orphanKeys: orphans }
      })

      if (orphanKeys.length > 0) {
        void s3.deleteObjects(orphanKeys)
      }
      void markRecommendProfileDirty(redis, visitorId)

      const created = await loadSinglePostView(visitorId, postId)
      if (!created) throw new DataError('发帖失败，请重试', 'internal')
      return created
    },

    async listPosts(viewerId: string, query: PostQuery = {}): Promise<PostPage> {
      await requireActiveUser(pool, viewerId)
      const tab: PlazaFeedTab = query.tab ?? 'local'
      if (!(PLAZA_FEED_TABS as readonly string[]).includes(tab)) {
        throw new DataError('分页参数不正确', 'invalid_input')
      }
      const sortRaw = query.sort ?? 'latest'
      if (sortRaw !== 'latest' && sortRaw !== 'hot') {
        throw new DataError('分页参数不正确', 'invalid_input')
      }
      const cityId = tab === 'local' && typeof query.cityId === 'string' && query.cityId !== '' ? query.cityId : null
      if (cityId && !CITY_MAP.has(cityId)) {
        throw new DataError('分页参数不正确', 'invalid_input')
      }
      const sliceRaw = query.slice as unknown
      const slice = typeof sliceRaw === 'string' && sliceRaw !== '' ? (sliceRaw as SliceKey) : null
      if (slice && !SLICES.some((s) => s.key === slice)) {
        throw new DataError('分页参数不正确', 'invalid_input')
      }
      const categoryRaw = query.category as unknown
      const category = typeof categoryRaw === 'string' && categoryRaw !== '' ? categoryRaw : null
      if (category !== null && !isPostCategory(category)) {
        throw new DataError('内容分区无效', 'invalid_input', 'category')
      }
      const tagCheck = normalizeTagFilter(query.tag)
      if (!tagCheck.valid) {
        throw new DataError('分页参数不正确', 'invalid_input')
      }
      const tagNorm = tagCheck.value?.toLowerCase() ?? null
      const limit =
        typeof query.limit === 'number' && Number.isInteger(query.limit)
          ? Math.min(Math.max(query.limit, 1), POSTS_PAGE_SIZE)
          : API_POSTS_PAGE_DEFAULT

      // 发现流读取 P2 个性化推荐总开关；关闭后严格回退全局衰减热度排序
      const privacy = tab === 'discover' ? await readPrivacyRow(viewerId) : null
      const personalize = tab === 'discover' ? privacy?.personalizeEnabled !== false : false

      if (tab === 'discover' && personalize) {
        const { rows: recRows, nextCursor } = await recommendService.listDiscoverPersonalized(viewerId, {
          slice,
          category,
          tagNorm,
          limit,
          cursor: query.cursor,
        })
        const items = await hydratePostViews(viewerId, recRows, null)
        return { items, nextCursor }
      }

      let decodedCursor: FeedCursorPayload | null = null
      if (query.cursor) {
        decodedCursor = verifyCursor<FeedCursorPayload>(config.authPepper, query.cursor)
        if (!decodedCursor || decodedCursor.v !== 2) {
          throw new DataError('分页参数不正确', 'invalid_input')
        }
        if ((decodedCursor.tag ?? null) !== tagNorm || (decodedCursor.category ?? null) !== category) {
          throw new DataError('分页参数不正确', 'invalid_input')
        }
        if (tab === 'featured') {
          if (
            decodedCursor.tab !== 'featured' ||
            decodedCursor.slice !== slice ||
            typeof decodedCursor.featuredAt !== 'string' ||
            Number.isNaN(Date.parse(decodedCursor.featuredAt))
          ) {
            throw new DataError('分页参数不正确', 'invalid_input')
          }
        } else if (tab === 'discover') {
          if (
            decodedCursor.tab !== 'discover' ||
            decodedCursor.slice !== slice ||
            decodedCursor.personalize !== personalize ||
            typeof decodedCursor.anchorMs !== 'number' ||
            typeof decodedCursor.scoreBp !== 'number'
          ) {
            throw new DataError('分页参数不正确', 'invalid_input')
          }
        } else {
          if (
            decodedCursor.tab === 'discover' ||
            decodedCursor.tab === 'featured' ||
            decodedCursor.tab !== tab ||
            decodedCursor.cityId !== cityId ||
            decodedCursor.slice !== slice ||
            decodedCursor.sort !== sortRaw
          ) {
            throw new DataError('分页参数不正确', 'invalid_input')
          }
        }
      }

      const baseVisible = `${visiblePostWhereSql('p', '$1::uuid')}
        AND NOT EXISTS (
          SELECT 1 FROM post_feedback pf
          WHERE pf.user_id = $1::uuid AND pf.post_id = p.id
        )`

      if (tab === 'discover') {
        // personalizeEnabled=false 分支：不读取任何用户偏好与曝光集合，严格按全局衰减热度键集分页
        const discoverCursor = decodedCursor && decodedCursor.tab === 'discover' ? decodedCursor : null
        const anchorMs = discoverCursor ? discoverCursor.anchorMs : now()
        const anchorIso = new Date(anchorMs).toISOString()

        const params: unknown[] = [viewerId, anchorIso]
        const conds: string[] = [baseVisible]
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

        const scoreExpr = `FLOOR((
          (p.like_count + p.comment_count * 2 + p.signal_count * 3 + 1)::double precision
          / POWER(GREATEST(0::double precision, EXTRACT(EPOCH FROM ($2::timestamptz - p.created_at)) / 3600.0) + 2.0, 0.75)
        ) * 10000.0)::bigint`

        let cursorCond = ''
        if (discoverCursor) {
          params.push(discoverCursor.scoreBp, discoverCursor.createdAt, discoverCursor.id)
          const pScore = params.length - 2
          const pTs = params.length - 1
          const pId = params.length
          cursorCond = `AND (t.score_bp, t.created_at, t.id) < ($${pScore}::bigint, $${pTs}::timestamptz, $${pId}::uuid)`
        }

        params.push(limit + 1)
        const limitParam = params.length

        const sql = `
          WITH scored AS (
            SELECT p.*,
                   ${scoreExpr} AS score_bp,
                   u.name AS author_name,
                   u.avatar_seed AS author_avatar_seed,
                   u.avatar_url AS author_avatar_url,
                   u.slice_id AS author_slice_id,
                   u.is_demo AS author_is_demo,
                   u.status AS author_status,
                   EXISTS(SELECT 1 FROM post_marks m WHERE m.post_id = p.id AND m.user_id = $1::uuid AND m.kind = 'liked') AS viewer_liked,
                   EXISTS(SELECT 1 FROM post_marks m WHERE m.post_id = p.id AND m.user_id = $1::uuid AND m.kind = 'favorited') AS viewer_favorited
            FROM posts p
            JOIN users u ON u.id = p.author_id
            WHERE ${conds.join(' AND ')}
          )
          SELECT t.*
          FROM scored t
          WHERE true ${cursorCond}
          ORDER BY t.score_bp DESC, t.created_at DESC, t.id DESC
          LIMIT $${limitParam}
        `
        const res = await pool.query<PostViewRow & { score_bp: string }>(sql, params)
        const hasMore = res.rows.length > limit
        const pageRows = hasMore ? res.rows.slice(0, limit) : res.rows
        const items = await hydratePostViews(viewerId, pageRows, null)
        if (funnelService && items.length > 0) {
          void funnelService.recordBatchExposures(
            items.map((item) => ({ slice: item.slice, category: item.category, recallSource: 'global', personalizeEnabled: false })),
          )
        }
        const last = pageRows[pageRows.length - 1]
        const nextCursor =
          hasMore && last
            ? signCursor(config.authPepper, {
                v: 2,
                tab: 'discover',
                cityId: null,
                slice,
                category,
                tag: tagNorm,
                sort: 'discover',
                personalize,
                anchorMs,
                scoreBp: Number(last.score_bp),
                createdAt: new Date(last.created_at).toISOString(),
                id: last.id,
              })
            : null
        return { items, nextCursor }
      }

      if (tab === 'featured') {
        // 引力精选（契约 §2.2）：(featured_at DESC, id DESC) 严格键集，命中部分索引 idx_posts_featured；
        // 不做个性化、不进曝光去重；可见性与其他频道同一套 visiblePostWhereSql（拉黑双向 / 冷静期 / 封禁 / 隐藏）
        const params: unknown[] = [viewerId]
        const conds: string[] = [baseVisible, 'p.featured_at IS NOT NULL']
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
        if (decodedCursor && decodedCursor.tab === 'featured') {
          params.push(decodedCursor.featuredAt, decodedCursor.id)
          conds.push(`(p.featured_at, p.id) < ($${params.length - 1}::timestamptz, $${params.length}::uuid)`)
        }
        params.push(limit + 1)
        const res = await pool.query<PostViewRow>(
          `SELECT p.*,
                  u.name AS author_name,
                  u.avatar_seed AS author_avatar_seed,
                  u.avatar_url AS author_avatar_url,
                  u.slice_id AS author_slice_id,
                  u.is_demo AS author_is_demo,
                  u.status AS author_status,
                  EXISTS(SELECT 1 FROM post_marks m WHERE m.post_id = p.id AND m.user_id = $1::uuid AND m.kind = 'liked') AS viewer_liked,
                  EXISTS(SELECT 1 FROM post_marks m WHERE m.post_id = p.id AND m.user_id = $1::uuid AND m.kind = 'favorited') AS viewer_favorited
           FROM posts p
           JOIN users u ON u.id = p.author_id
           WHERE ${conds.join(' AND ')}
           ORDER BY p.featured_at DESC, p.id DESC
           LIMIT $${params.length}`,
          params,
        )
        const hasMore = res.rows.length > limit
        const pageRows = hasMore ? res.rows.slice(0, limit) : res.rows
        const items = await hydratePostViews(viewerId, pageRows, null)
        const last = pageRows[pageRows.length - 1]
        const nextCursor =
          hasMore && last && last.featured_at
            ? signCursor(config.authPepper, {
                v: 2,
                tab: 'featured',
                cityId: null,
                slice,
                category,
                tag: tagNorm,
                featuredAt: new Date(last.featured_at).toISOString(),
                id: last.id,
              })
            : null
        return { items, nextCursor }
      }

      // local 与 following（关注流）均走严格键集游标，直接命中 idx_posts_latest / idx_posts_hot / idx_posts_city_latest
      const params: unknown[] = [viewerId]
      const conds: string[] = [baseVisible]
      if (tab === 'following') {
        conds.push(`EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = $1::uuid AND f.followee_id = p.author_id)`)
      }
      if (cityId) {
        params.push(cityId)
        conds.push(`p.city_id = $${params.length}`)
      }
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

      if (decodedCursor && (decodedCursor.tab === 'local' || decodedCursor.tab === 'following')) {
        if (sortRaw === 'hot') {
          if (typeof decodedCursor.likes !== 'number') {
            throw new DataError('分页参数不正确', 'invalid_input')
          }
          params.push(decodedCursor.likes, decodedCursor.createdAt, decodedCursor.id)
          const pLikes = params.length - 2
          const pTs = params.length - 1
          const pId = params.length
          conds.push(`(p.like_count, p.created_at, p.id) < ($${pLikes}::int, $${pTs}::timestamptz, $${pId}::uuid)`)
        } else {
          params.push(decodedCursor.createdAt, decodedCursor.id)
          const pTs = params.length - 1
          const pId = params.length
          conds.push(`(p.created_at, p.id) < ($${pTs}::timestamptz, $${pId}::uuid)`)
        }
      }

      params.push(limit + 1)
      const limitParam = params.length
      const orderBy =
        sortRaw === 'hot'
          ? 'p.like_count DESC, p.created_at DESC, p.id DESC'
          : 'p.created_at DESC, p.id DESC'

      const sql = `
        SELECT p.*,
               u.name AS author_name,
               u.avatar_seed AS author_avatar_seed,
               u.avatar_url AS author_avatar_url,
               u.slice_id AS author_slice_id,
               u.is_demo AS author_is_demo,
               u.status AS author_status,
               EXISTS(SELECT 1 FROM post_marks m WHERE m.post_id = p.id AND m.user_id = $1::uuid AND m.kind = 'liked') AS viewer_liked,
               EXISTS(SELECT 1 FROM post_marks m WHERE m.post_id = p.id AND m.user_id = $1::uuid AND m.kind = 'favorited') AS viewer_favorited
        FROM posts p
        JOIN users u ON u.id = p.author_id
        WHERE ${conds.join(' AND ')}
        ORDER BY ${orderBy}
        LIMIT $${limitParam}
      `
      const res = await pool.query<PostViewRow>(sql, params)
      const hasMore = res.rows.length > limit
      const pageRows = hasMore ? res.rows.slice(0, limit) : res.rows
      const items = await hydratePostViews(viewerId, pageRows, cityId)
      const last = pageRows[pageRows.length - 1]
      const nextCursor =
        hasMore && last
          ? signCursor(config.authPepper, {
              v: 2,
              tab,
              cityId,
              slice,
              category,
              tag: tagNorm,
              sort: sortRaw,
              createdAt: new Date(last.created_at).toISOString(),
              id: last.id,
              ...(sortRaw === 'hot' ? { likes: last.like_count } : {}),
            })
          : null

      return { items, nextCursor }
    },

    async getPost(viewerId: string, postId: string): Promise<PostView | null> {
      await requireActiveUser(pool, viewerId)
      return loadSinglePostView(viewerId, postId)
    },

    /**
     * V1.4-5 D1 单帖只读分享落地视图（无会话可访问）：
     * - 严格只返 PublicPostPreview 最小字段（无坐标、无 authorId/sliceId、无评论/点赞/收藏/浏览计数）；
     * - 仅放行未隐藏且作者为正常活跃正式账号（非冷静期、未处于生效封禁）的帖子，其余一律返回 null（外层 404 防状态枚举）。
     */
    async getPublicPostPreview(postId: string): Promise<PublicPostPreview | null> {
      if (!isUuid(postId)) return null
      const nowIso = new Date(now()).toISOString()
      const res = await pool.query<{
        id: string
        title: string | null
        text: string
        aspect: PostRow['aspect']
        slice: PostRow['slice']
        category: PostRow['category']
        place_label: string | null
        is_demo: boolean
        created_at: Date | string
        edited_at: Date | string | null
        author_name: string
        author_avatar_seed: string
        author_avatar_url: string | null
      }>(
        `SELECT p.id, p.title, p.text, p.aspect, p.slice, p.category, p.place_label, p.is_demo, p.created_at, p.edited_at,
                u.name AS author_name,
                u.avatar_seed AS author_avatar_seed,
                u.avatar_url AS author_avatar_url
         FROM posts p
         JOIN users u ON u.id = p.author_id
         WHERE p.id = $1
           AND p.auto_hidden = false
           AND u.is_registered = true
           AND u.is_demo = false
           AND u.status = 'active'
           AND NOT EXISTS (
             SELECT 1 FROM admin_penalties ap
             WHERE ap.user_id = u.id
               AND ap.status = 'active'
               AND ap.kind = 'ban'
               AND (ap.ends_at IS NULL OR ap.ends_at > $2::timestamptz)
           )`,
        [postId, nowIso],
      )
      const row = res.rows[0]
      if (!row) return null
      const [imagesMap, videosMap, tagsMap] = await Promise.all([
        loadPostImagesMap(pool, [row.id]),
        loadPostVideosMap(pool, [row.id]),
        loadPostTagsMap(pool, [row.id]),
      ])
      const tags = tagsMap.get(row.id)
      return {
        id: row.id,
        authorName: row.author_name,
        authorAvatarSeed: row.author_avatar_seed,
        authorAvatarUrl: row.author_avatar_url ?? null,
        title: row.title,
        text: row.text,
        images: imagesMap.get(row.id) ?? [],
        video: videosMap.get(row.id) ?? null,
        category: row.category,
        slice: row.slice,
        placeLabel: row.place_label,
        aspect: row.aspect,
        ...(tags && tags.length > 0 ? { tags } : {}),
        isDemo: row.is_demo,
        createdAt: toIsoRequired(row.created_at),
        editedAt: toIso(row.edited_at),
      }
    },

    async deletePost(visitorId: string, postId: string): Promise<void> {
      await requireRegisteredUser(pool, visitorId)
      if (!isUuid(postId)) {
        throw new DataError('帖子不存在', 'not_found')
      }

      const deletedS3Keys = await withTransaction(pool, async (client) => {
        const pRes = await client.query<PostRow>(`SELECT * FROM posts WHERE id = $1 FOR UPDATE`, [postId])
        const post = pRes.rows[0]
        if (!post || post.author_id !== visitorId || post.is_demo) {
          throw new DataError('帖子不存在', 'not_found')
        }
        const imgs = await client.query<{ staging_key: string; object_key: string | null; thumb_key: string | null }>(
          `SELECT staging_key, object_key, thumb_key FROM post_images WHERE post_id = $1`,
          [postId],
        )
        const vids = await client.query<{ staging_key: string; object_key: string | null; poster_key: string | null }>(
          `SELECT staging_key, object_key, poster_key FROM media_videos WHERE post_id = $1`,
          [postId],
        )
        // 清理相关举报记录（reports 为多态 target_type+target_id 无外键，需手动清理）
        await client.query(`DELETE FROM reports WHERE target_type = 'post' AND target_id = $1`, [postId])
        await client.query(
          `DELETE FROM reports
           WHERE target_type = 'comment'
             AND target_id IN (SELECT id FROM post_comments WHERE post_id = $1)`,
          [postId],
        )
        // 解除信号外键引用（保留已发出信号，sourcePostId 随即读为 null）
        await client.query(`UPDATE signals SET source_post_id = NULL WHERE source_post_id = $1`, [postId])
        await client.query(`DELETE FROM posts WHERE id = $1`, [postId])

        const keys: string[] = []
        for (const img of imgs.rows) {
          if (img.staging_key && !img.staging_key.startsWith('/demo/')) keys.push(img.staging_key)
          if (img.object_key && !img.object_key.startsWith('/demo/')) keys.push(img.object_key)
          if (img.thumb_key && !img.thumb_key.startsWith('/demo/')) keys.push(img.thumb_key)
        }
        for (const vid of vids.rows) {
          if (vid.staging_key) keys.push(vid.staging_key)
          if (vid.object_key) keys.push(vid.object_key)
          if (vid.poster_key) keys.push(vid.poster_key)
        }
        return keys
      })

      if (deletedS3Keys.length > 0) {
        void s3.deleteObjects(deletedS3Keys)
      }
    },

    async editPost(viewerId: string, postId: string, patch: EditPostInput): Promise<PostView> {
      const user = await requireWritableUser(pool, viewerId)
      if (!isUuid(postId)) {
        throw new DataError('帖子不存在或已删除', 'not_found')
      }
      if (typeof patch !== 'object' || patch === null || Array.isArray(patch)) {
        throw new DataError('编辑内容不正确', 'invalid_input')
      }
      for (const k of Object.keys(patch)) {
        if (k !== 'title' && k !== 'text' && k !== 'slice' && k !== 'category' && k !== 'mentionIds') {
          throw new DataError('编辑内容不正确', 'invalid_input')
        }
      }
      const hasMentions = patch.mentionIds !== undefined
      const candidateMentionIds = hasMentions ? normalizePostMentionIds(patch.mentionIds, viewerId) : []
      if (patch.title !== undefined && patch.title !== null && typeof patch.title !== 'string') {
        throw new DataError('编辑内容不正确', 'invalid_input')
      }
      if (patch.text !== undefined && typeof patch.text !== 'string') {
        throw new DataError('编辑内容不正确', 'invalid_input')
      }
      if (
        patch.slice !== undefined &&
        patch.slice !== null &&
        (typeof patch.slice !== 'string' || !SLICES.some((s) => s.key === patch.slice))
      ) {
        throw new DataError('编辑内容不正确', 'invalid_input')
      }
      if (patch.category !== undefined && !isPostCategory(patch.category)) {
        throw new DataError('内容分区无效', 'invalid_input', 'category')
      }

      const nowMs = now()
      const nowIso = new Date(nowMs).toISOString()

      await withTransaction(pool, async (client) => {
        const pRes = await client.query<PostRow>(`SELECT * FROM posts WHERE id = $1 FOR UPDATE`, [postId])
        const post = pRes.rows[0]
        if (!post) {
          throw new DataError('帖子不存在或已删除', 'not_found')
        }
        if (post.author_id !== viewerId || post.is_demo || (user.status !== 'guest' && user.status !== 'active')) {
          throw new DataError('只能编辑自己的帖子', 'forbidden')
        }
        const createdMs = Date.parse(new Date(post.created_at).toISOString())
        if (nowMs >= createdMs + POST_EDIT_WINDOW_MS) {
          throw new DataError('发布超过 24 小时，不能再编辑', 'conflict')
        }
        if (post.edit_count >= POST_EDIT_MAX) {
          throw new DataError(`最多编辑 ${POST_EDIT_MAX} 次`, 'conflict')
        }

        const rawTitle = patch.title === undefined ? post.title : patch.title
        const rawText = patch.text === undefined ? post.text : patch.text
        const nextSlice = patch.slice === undefined ? post.slice : patch.slice
        const normalized = normalizePostText({ title: rawTitle, text: rawText })
        const nextTitle = normalized.title || null

        if (normalized.titleLength > POST_TITLE_MAX) {
          throw new DataError(`标题最多 ${POST_TITLE_MAX} 字`, 'invalid_input', 'title')
        }
        if (normalized.textLength > POST_TEXT_MAX) {
          throw new DataError(`最多 ${POST_TEXT_MAX} 字`, 'invalid_input', 'text')
        }
        const hasMediaRes = await client.query<{ ok: number }>(
          `SELECT 1 AS ok FROM post_images WHERE post_id = $1 AND status = 'attached'
           UNION ALL
           SELECT 1 AS ok FROM media_videos WHERE post_id = $1 AND status = 'attached'
           LIMIT 1`,
          [postId],
        )
        if (!nextTitle && !normalized.text && hasMediaRes.rows.length === 0) {
          throw new DataError('写点什么，或者加一张图', 'invalid_input')
        }

        // V1.3-4 分区（契约 §1.2）：改成 video 须真有已挂载视频；改成 meetup 才查碰面资格，原本就是 meetup 不追溯
        const nextCategory: PostCategory = patch.category === undefined ? post.category : patch.category
        if (nextCategory !== post.category) {
          if (nextCategory === 'video') {
            const vidRes = await client.query(
              `SELECT 1 FROM media_videos WHERE post_id = $1 AND status = 'attached' LIMIT 1`,
              [postId],
            )
            if (vidRes.rows.length === 0) {
              throw new DataError('精选视频分区需要附一段视频', 'invalid_input', 'category')
            }
          }
          if (nextCategory === 'meetup') await requireMeetupCategory(client, viewerId, nowMs)
        }

        // V1.4-6 D2：解析新 @ 列表并与现存 post_mentions 比对是否发生实质变化
        let nextMentionIds: string[] | null = null
        let mentionsChanged = false
        if (hasMentions) {
          nextMentionIds = await filterAllowedPostMentions(client, viewerId, candidateMentionIds, nowIso)
          const curRes = await client.query<{ mentioned_user_id: string }>(
            `SELECT mentioned_user_id FROM post_mentions WHERE post_id = $1 ORDER BY created_at ASC, mentioned_user_id ASC`,
            [postId],
          )
          const curSet = new Set(curRes.rows.map((r) => r.mentioned_user_id))
          mentionsChanged =
            curSet.size !== nextMentionIds.length || nextMentionIds.some((id) => !curSet.has(id))
        }

        // 无实质变更直接幂等返回，不计编辑次数、不更新 edited_at
        if (
          nextTitle === post.title &&
          normalized.text === post.text &&
          nextSlice === post.slice &&
          nextCategory === post.category &&
          !mentionsChanged
        ) {
          return
        }

        if (nextTitle && nextTitle !== post.title) {
          const hit = containsSensitive(sensitiveText(nextTitle))
          if (hit) throw new DataError(`标题包含敏感词「${hit}」，请修改后重试`, 'invalid_input', 'title')
        }
        if (normalized.text && normalized.text !== post.text) {
          const hit = containsSensitive(sensitiveText(normalized.text))
          if (hit) throw new DataError(`正文包含敏感词「${hit}」，请修改后重试`, 'invalid_input', 'text')
          for (const tag of extractPostTags(normalized.text)) {
            const th = containsSensitive(sensitiveText(tag))
            if (th) throw new DataError(`话题标签包含敏感词「${th}」，请修改后重试`, 'invalid_input', 'text')
          }
        }

        const editRes = await client.query<{ edit_count: number }>(
          `UPDATE posts
           SET title = $2, text = $3, slice = $4, category = $6, edit_count = edit_count + 1, edited_at = $5::timestamptz
           WHERE id = $1
           RETURNING edit_count`,
          [postId, nextTitle, normalized.text, nextSlice, nowIso, nextCategory],
        )
        const nextEditCount = Number(editRes.rows[0]?.edit_count ?? post.edit_count + 1)
        if (normalized.text !== post.text) {
          await syncPostTags(client, postId, extractPostTags(normalized.text))
        }
        if (mentionsChanged && nextMentionIds !== null) {
          await client.query(`DELETE FROM post_mentions WHERE post_id = $1`, [postId])
          for (const mid of nextMentionIds) {
            await client.query(
              `INSERT INTO post_mentions (post_id, mentioned_user_id, created_at)
               VALUES ($1, $2, $3::timestamptz)
               ON CONFLICT (post_id, mentioned_user_id) DO NOTHING`,
              [postId, mid, nowIso],
            )
            if (!post.auto_hidden) {
              await emitPostMentionNotification(client, mid, viewerId, postId, nowIso)
            }
          }
        }
        if (auditEnqueuer) {
          onCommit(client, () => {
            auditEnqueuer.enqueueAudit({ type: 'post', id: postId, contentVersion: nextEditCount })
          })
        }
      })

      void markRecommendProfileDirty(redis, viewerId)
      const updated = await loadSinglePostView(viewerId, postId)
      if (!updated) throw new DataError('帖子不存在或已删除', 'not_found')
      return updated
    },

    async recordPostView(viewerId: string, postId: string, source?: 'discover' | 'other'): Promise<void> {
      const viewer = await requireActiveUser(pool, viewerId)
      if (!viewer.is_registered) return
      if (!isUuid(postId)) return
      const nowMs = now()
      const nowIso = new Date(nowMs).toISOString()
      const cutoffIso = new Date(nowMs - VIEW_DEDUPE_MS).toISOString()

      const recordedSlice = await withTransaction(pool, async (client) => {
        const post = await canViewerSeePost(client, postId, viewerId)
        if (!post || post.author_id === viewerId) return null

        // 单条原子 UPSERT 判断 24h 去重：仅首次插入或距离上次浏览超过 24h 时才计入 view_count
        const res = await client.query<{ viewed_at: Date }>(
          `INSERT INTO post_views (viewer_id, post_id, viewed_at)
           VALUES ($1, $2, $3::timestamptz)
           ON CONFLICT (viewer_id, post_id) DO UPDATE
             SET viewed_at = EXCLUDED.viewed_at
             WHERE post_views.viewed_at <= $4::timestamptz
           RETURNING viewed_at`,
          [viewerId, postId, nowIso, cutoffIso],
        )
        if (res.rows.length > 0) {
          await client.query(`UPDATE posts SET view_count = view_count + 1 WHERE id = $1`, [postId])
          return { slice: post.slice, category: post.category }
        }
        return null
      })
      if (recordedSlice) {
        void markRecommendProfileDirty(redis, viewerId)
        if (funnelService) {
          void funnelService.recordEvent('clicks', {
            slice: recordedSlice.slice,
            category: recordedSlice.category,
            recallSource: source === 'discover' ? 'global' : 'direct',
          })
        }
      }
    },

    async setPostMark(
      visitorId: string,
      postId: string,
      kind: PostMarkKind,
      on: boolean,
    ): Promise<PostView> {
      await requireWritableUser(pool, visitorId)
      if (typeof on !== 'boolean' || (kind !== 'liked' && kind !== 'favorited')) {
        throw new DataError(POST_INVALID, 'invalid_input')
      }
      if (!isUuid(postId)) {
        throw new DataError('帖子不存在', 'not_found')
      }
      const nowMs = now()
      const nowIso = new Date(nowMs).toISOString()

      await withTransaction(pool, async (client) => {
        // 先锁住帖子行再校验可见性（code-v1.2-3 L-3），防止并发删帖导致 post_marks 触发 23503 外键报错
        const pLock = await client.query<{ id: string }>(`SELECT id FROM posts WHERE id = $1 FOR UPDATE`, [postId])
        if (!pLock.rows[0]) throw new DataError('帖子不存在', 'not_found')
        const visible = await canViewerSeePost(client, postId, visitorId)
        if (!visible) throw new DataError('帖子不存在', 'not_found')

        const existing = await client.query<{ created_at: Date }>(
          `SELECT created_at FROM post_marks WHERE post_id = $1 AND user_id = $2 AND kind = $3`,
          [postId, visitorId, kind],
        )
        const has = existing.rows.length > 0
        if (has === on) return

        await consumeRateBucket(
          redis,
          `gs:rl:mark:${visitorId}`,
          nowMs,
          MARK_WINDOW_MS,
          MARK_LIMIT,
          '操作太频繁了，稍后再试',
        )

        if (on) {
          const ins = await client.query<{ post_id: string }>(
            `INSERT INTO post_marks (post_id, user_id, kind, created_at)
             VALUES ($1, $2, $3, $4::timestamptz)
             ON CONFLICT (post_id, user_id, kind) DO NOTHING
             RETURNING post_id`,
            [postId, visitorId, kind, nowIso],
          )
          if (ins.rows.length > 0 && funnelService) {
            onCommit(client, () => {
              void funnelService.recordEvent('interacts', { slice: visible.slice, category: visible.category })
            })
          }
          if (ins.rows.length > 0) {
            await emitReactionNotification(
              client,
              visible.author_id,
              visitorId,
              postId,
              kind === 'liked' ? 'like' : 'favorite',
              nowIso,
            )
          }
        } else {
          await client.query(
            `DELETE FROM post_marks WHERE post_id = $1 AND user_id = $2 AND kind = $3`,
            [postId, visitorId, kind],
          )
        }

        if (kind === 'liked') {
          await client.query(
            `UPDATE posts
             SET like_count = (SELECT COUNT(*)::int FROM post_marks WHERE post_id = $1 AND kind = 'liked')
             WHERE id = $1`,
            [postId],
          )
        }
      })

      void markRecommendProfileDirty(redis, visitorId)
      const view = await loadSinglePostView(visitorId, postId)
      if (!view) throw new DataError('帖子不存在', 'not_found')
      return view
    },

    async listMarkedPosts(visitorId: string, kind: PostMarkKind): Promise<PostView[]> {
      await requireActiveUser(pool, visitorId)
      if (kind !== 'liked' && kind !== 'favorited') {
        throw new DataError(POST_INVALID, 'invalid_input')
      }
      const res = await pool.query<PostViewRow>(
        `SELECT p.*,
                u.name AS author_name,
                u.avatar_seed AS author_avatar_seed,
                u.avatar_url AS author_avatar_url,
                u.slice_id AS author_slice_id,
                u.is_demo AS author_is_demo,
                u.status AS author_status,
                EXISTS(SELECT 1 FROM post_marks ml WHERE ml.post_id = p.id AND ml.user_id = $1::uuid AND ml.kind = 'liked') AS viewer_liked,
                EXISTS(SELECT 1 FROM post_marks mf WHERE mf.post_id = p.id AND mf.user_id = $1::uuid AND mf.kind = 'favorited') AS viewer_favorited
         FROM post_marks m
         JOIN posts p ON p.id = m.post_id
         JOIN users u ON u.id = p.author_id
         WHERE m.user_id = $1::uuid
           AND m.kind = $2
           AND ${visiblePostWhereSql('p', '$1::uuid')}
         ORDER BY m.created_at DESC, p.id DESC
         LIMIT $3`,
        [visitorId, kind, POSTS_PAGE_SIZE],
      )
      return hydratePostViews(visitorId, res.rows)
    },

    async submitPostFeedback(visitorId: string, postId: string, reason: PostFeedbackReason): Promise<void> {
      await requireRegisteredUser(pool, visitorId)
      if (!POST_FEEDBACK_REASONS.includes(reason)) {
        throw new DataError(POST_INVALID, 'invalid_input')
      }
      if (!isUuid(postId)) {
        throw new DataError('帖子不存在', 'not_found')
      }
      const visible = await canViewerSeePost(pool, postId, visitorId)
      if (!visible) {
        throw new DataError('帖子不存在', 'not_found')
      }
      await pool.query(
        `INSERT INTO post_feedback (user_id, post_id, reason, created_at)
         VALUES ($1, $2, $3, $4::timestamptz)
         ON CONFLICT (user_id, post_id) DO UPDATE
           SET reason = EXCLUDED.reason, created_at = EXCLUDED.created_at`,
        [visitorId, postId, reason, iso()],
      )
      void markRecommendProfileDirty(redis, visitorId)
    },

    async getPrivacySettings(viewerId: string): Promise<PrivacySettings> {
      await requireActiveUser(pool, viewerId)
      return readPrivacyRow(viewerId)
    },

    async setPrivacySettings(viewerId: string, patch: PrivacySettingsPatch): Promise<PrivacySettings> {
      // V1.3-4 收口 code-v1.3-3 M-3：游客改设置统一 403 auth_required
      const user = await requireRegisteredUser(pool, viewerId)
      if (user.status === 'pending_deletion') {
        throw new DataError('账号正在注销冷静期，撤销注销后才能修改设置', 'forbidden')
      }
      if (typeof patch !== 'object' || patch === null || Array.isArray(patch)) {
        throw new DataError('无效的隐私设置', 'invalid_input')
      }
      const allowedKeys = new Set(['hideFollowLists', 'hideFromNicknameSearch', 'personalizeEnabled'])
      for (const [key, val] of Object.entries(patch as Record<string, unknown>)) {
        if (!allowedKeys.has(key) || typeof val !== 'boolean') {
          throw new DataError('无效的隐私设置', 'invalid_input')
        }
      }

      const nowIso = iso()
      return withTransaction(pool, async (client) => {
        const curRes = await client.query<{
          hide_follow_lists: boolean
          hide_from_nickname_search: boolean
          personalize_enabled: boolean
        }>(
          `SELECT hide_follow_lists, hide_from_nickname_search, personalize_enabled
           FROM user_privacy_settings WHERE user_id = $1 FOR UPDATE`,
          [viewerId],
        )
        const cur = curRes.rows[0]
        const next: PrivacySettings = {
          hideFollowLists: patch.hideFollowLists ?? cur?.hide_follow_lists ?? false,
          hideFromNicknameSearch: patch.hideFromNicknameSearch ?? cur?.hide_from_nickname_search ?? false,
          personalizeEnabled: patch.personalizeEnabled ?? cur?.personalize_enabled ?? true,
        }
        await client.query(
          `INSERT INTO user_privacy_settings (
             user_id, hide_follow_lists, hide_from_nickname_search, personalize_enabled, updated_at
           )
           VALUES ($1, $2, $3, $4, $5::timestamptz)
           ON CONFLICT (user_id) DO UPDATE
             SET hide_follow_lists = EXCLUDED.hide_follow_lists,
                 hide_from_nickname_search = EXCLUDED.hide_from_nickname_search,
                 personalize_enabled = EXCLUDED.personalize_enabled,
                 updated_at = EXCLUDED.updated_at`,
          [
            viewerId,
            next.hideFollowLists,
            next.hideFromNicknameSearch,
            next.personalizeEnabled ?? true,
            nowIso,
          ],
        )
        return next
      }).then((next) => {
        void markRecommendProfileDirty(redis, viewerId)
        return next
      })
    },
  }
}

export type PlazaService = ReturnType<typeof createPlazaService>
