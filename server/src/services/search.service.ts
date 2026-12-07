/**
 * 用户与广场帖子搜索服务（V1.2-4，DATA §36.2 / §37.2 + P6 + code-v1.1-5 M-1）：
 * 设计说明（LEARNING §2）：
 * 1. PG 16 原生 2-gram + 1-gram GIN 倒排检索：
 *    - 长度 >= 2 的词仅提 2-gram（不放高频单字），长度 = 1 的词提 1-gram，利用 search_bigrams @> $queryGrams 走 GIN 粗筛，
 *      再用 strpos(search_body_norm, term) > 0 做全词 AND 精确复核，语义与 src/lib/searchText.ts 100% 等价；
 * 2. 防绕过频控（code-v1.1-5 M-1）：
 *    - 仅首页（cursor 缺省）消耗 60s 20 次 Redis 滑动窗口频控；
 *    - 游标经 HMAC-SHA256 签名并绑定规整后的查询键（terms + slice + tag + sort / user query），
 *      客户端篡改游标或伪造非首页游标跳过首页扣次一律返回 400。
 */
import type { Pool } from 'pg'
import {
  POST_SEARCH_LIMIT_MAX,
  POST_SEARCH_MINUTE_LIMIT,
  POST_SEARCH_PAGE_SIZE,
  POST_SEARCH_QUERY_MAX,
  POST_SEARCH_WINDOW_MS,
  SLICES,
  USER_SEARCH_LIMIT_MAX,
  USER_SEARCH_MINUTE_LIMIT,
  USER_SEARCH_PAGE_SIZE,
  USER_SEARCH_QUERY_MAX,
  USER_SEARCH_WINDOW_MS,
  bareText,
  isPostCategory,
  normalizeSliceId,
  type PostCategory,
  type PageOptions,
  type PostSearchOptions,
  type PostSearchPage,
  type PostSearchSort,
  type SliceKey,
  type UserSearchHit,
  type UserSearchPage,
} from '@/data/constants'
import { DataError } from '@/data/errors'
import { sha256Hex } from '@/lib/hash'
import { normalizeSearchQuery, searchTerms, STRIPPED_CHARS } from '@/lib/searchText'
import { normalizeTagFilter } from '@/lib/tags'

import type { ServerConfig } from '../config'
import type { RedisClient } from '../redis/client'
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
import { consumeRateBucket, isUuid, requireActiveUser, toIsoRequired, toVisitorPublic } from './signal.shared'
import { computeSocialRelationsMap, EMPTY_RELATION } from './social.shared'

const SLICE_ID_SEARCH_RE = /^(XL|GS)\d{8}$/i

type UserSearchCursor = {
  v: 1
  kind: 'search_users'
  qDigest: string
  rank: number
  demoRank: number
  regRank: number
  createdAt: string
  id: string
}

type PostSearchCursor = {
  v: 1
  kind: 'search_posts'
  qDigest: string
  rank: number
  createdAt: string
  id: string
}

/** 提取与 PG gs_extract_bigrams 对齐的查询端 token：>=2 字词仅提 2-gram，单字词提 1-gram */
function extractQueryBigrams(terms: readonly string[]): string[] {
  const out = new Set<string>()
  for (const term of terms) {
    const chars = [...term]
    if (chars.length === 0) continue
    if (chars.length === 1) {
      out.add(chars[0]!)
      continue
    }
    for (let i = 0; i < chars.length - 1; i += 1) {
      out.add(chars[i]! + chars[i + 1]!)
    }
  }
  return [...out]
}

function clampSearchLimit(raw: unknown, fallback: number, max: number): number {
  if (raw === undefined || raw === null) return fallback
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 1) {
    throw new DataError('分页参数不正确', 'invalid_input')
  }
  return Math.min(max, Math.floor(raw))
}

export interface SearchServiceDeps {
  pool: Pool
  redis: RedisClient
  config: ServerConfig
  now: () => number
}

export function createSearchService(deps: SearchServiceDeps) {
  const { pool, redis, config, now } = deps

  return {
    async searchUsers(viewerId: string, query: string, options: PageOptions = {}): Promise<UserSearchPage> {
      await requireActiveUser(pool, viewerId)
      if (typeof query !== 'string') {
        throw new DataError('请输入昵称或引力号', 'invalid_input')
      }
      const cleaned = query.replace(STRIPPED_CHARS, '').replace(/\s+/g, ' ').trim()
      if (cleaned === '' || bareText(cleaned).trim() === '') {
        throw new DataError('请输入昵称或引力号', 'invalid_input')
      }
      if ([...cleaned].length > USER_SEARCH_QUERY_MAX) {
        throw new DataError(`搜索词最多 ${USER_SEARCH_QUERY_MAX} 字`, 'invalid_input')
      }

      const needle = bareText(cleaned).replace(/\s+/g, ' ').trim().toLowerCase()
      const qDigest = sha256Hex(`gs-u-search-v1:${needle}`).slice(0, 20)
      let decodedCursor: UserSearchCursor | null = null
      if (options.cursor) {
        const decoded = verifyCursor<UserSearchCursor>(config.authPepper, options.cursor)
        if (!decoded || decoded.kind !== 'search_users' || decoded.qDigest !== qDigest || !isUuid(decoded.id)) {
          throw new DataError('分页参数不正确', 'invalid_input')
        }
        decodedCursor = decoded
      }
      const limit = clampSearchLimit(options.limit, USER_SEARCH_PAGE_SIZE, USER_SEARCH_LIMIT_MAX)

      if (!decodedCursor) {
        await consumeRateBucket(
          redis,
          `gs:rl:suser:${viewerId}`,
          now(),
          USER_SEARCH_WINDOW_MS,
          USER_SEARCH_MINUTE_LIMIT,
          '搜索太频繁了，稍后再试',
        )
      }

      type UserHitRow = {
        id: string
        name: string
        avatar_seed: string
        avatar_url: string | null
        slice_id: string | null
        is_demo: boolean
        bio: string
        is_registered: boolean
        created_at: Date | string
        rank: number
        demo_rank: number
        reg_rank: number
      }

      let rows: UserHitRow[] = []
      if (SLICE_ID_SEARCH_RE.test(cleaned)) {
        // 引力号精确查找不受 hideFromNicknameSearch 限制（DATA §36.2）
        if (!decodedCursor) {
          const upper = normalizeSliceId(cleaned)
          const res = await pool.query<UserHitRow>(
            `SELECT u.id, u.name, u.avatar_seed, u.avatar_url, u.slice_id, u.is_demo,
                    u.bio, u.is_registered, u.created_at,
                    0 AS rank, 0 AS demo_rank, 0 AS reg_rank
             FROM users u
             WHERE u.slice_id = $1
               AND u.id <> $2::uuid
               AND u.is_demo = false
               AND u.is_registered = true
               AND u.status = 'active'
               AND NOT EXISTS (
                 SELECT 1 FROM blocks b
                 WHERE (b.blocker_id = $2::uuid AND b.blocked_id = u.id)
                    OR (b.blocker_id = u.id AND b.blocked_id = $2::uuid)
               )
             LIMIT 1`,
            [upper, viewerId],
          )
          rows = res.rows
        }
      } else {
        // M-1：与 PG gs_extract_bigrams 口径对齐——先去表情连接符与变体选择符并按空格分段提取 bigram，避免生成含空格伪 token
        const segments = needle.split(' ').filter(Boolean)
        const queryGrams = extractQueryBigrams(segments)
        const params: unknown[] = [viewerId, needle, queryGrams]
        // 注意：created_at 降序而 rank/demo_rank/reg_rank/id 升序，键集分页在 CTE 内按显式行值比较实现全序无遗漏
        let keysetCond = ''
        if (decodedCursor) {
          params.push(
            decodedCursor.rank,
            decodedCursor.demoRank,
            decodedCursor.regRank,
            decodedCursor.createdAt,
            decodedCursor.id,
          )
          keysetCond = `AND (
               t.rank > $4::int
               OR (t.rank = $4::int AND t.demo_rank > $5::int)
               OR (t.rank = $4::int AND t.demo_rank = $5::int AND t.reg_rank > $6::int)
               OR (t.rank = $4::int AND t.demo_rank = $5::int AND t.reg_rank = $6::int AND t.created_at < $7::timestamptz)
               OR (t.rank = $4::int AND t.demo_rank = $5::int AND t.reg_rank = $6::int AND t.created_at = $7::timestamptz AND t.id > $8::uuid)
             )`
        }
        params.push(limit + 1)

        const res = await pool.query<UserHitRow>(
          `WITH matched AS (
             SELECT u.id, u.name, u.avatar_seed, u.avatar_url, u.slice_id, u.is_demo,
                    u.bio, u.is_registered, u.created_at,
                    CASE
                      WHEN u.name_search_norm = $2 THEN 0
                      WHEN left(u.name_search_norm, char_length($2)) = $2 THEN 1
                      ELSE 2
                    END AS rank,
                    CASE WHEN u.is_demo THEN 1 ELSE 0 END AS demo_rank,
                    CASE WHEN u.is_registered THEN 0 ELSE 1 END AS reg_rank
             FROM users u
             LEFT JOIN user_privacy_settings ups ON ups.user_id = u.id
             WHERE u.id <> $1::uuid
               AND u.status IN ('guest', 'active')
               AND COALESCE(ups.hide_from_nickname_search, false) = false
               AND u.name_search_bigrams @> $3::text[]
               AND strpos(u.name_search_norm, $2) > 0
               AND NOT EXISTS (
                 SELECT 1 FROM blocks b
                 WHERE (b.blocker_id = $1::uuid AND b.blocked_id = u.id)
                    OR (b.blocker_id = u.id AND b.blocked_id = $1::uuid)
               )
           )
           SELECT t.*
           FROM matched t
           WHERE true ${keysetCond}
           ORDER BY t.rank ASC, t.demo_rank ASC, t.reg_rank ASC, t.created_at DESC, t.id ASC
           LIMIT $${params.length}`,
          params,
        )
        rows = res.rows
      }

      const hasMore = rows.length > limit
      const pageRows = hasMore ? rows.slice(0, limit) : rows
      const relMap = await computeSocialRelationsMap(
        pool,
        viewerId,
        pageRows.map((r) => r.id),
      )

      const items: UserSearchHit[] = pageRows.map((row) => ({
        user: toVisitorPublic(row),
        bio: row.bio,
        isRegistered: Boolean(row.is_registered),
        relation: relMap[row.id] ?? { ...EMPTY_RELATION },
      }))
      const last = pageRows[pageRows.length - 1]
      const nextCursor =
        hasMore && last
          ? signCursor(config.authPepper, {
              v: 1,
              kind: 'search_users',
              qDigest,
              rank: last.rank,
              demoRank: last.demo_rank,
              regRank: last.reg_rank,
              createdAt: toIsoRequired(last.created_at),
              id: last.id,
            })
          : null

      return { items, nextCursor }
    },

    async searchPosts(
      viewerId: string,
      query: string,
      options: PostSearchOptions = {},
    ): Promise<PostSearchPage> {
      await requireActiveUser(pool, viewerId)
      if (typeof query !== 'string') {
        throw new DataError('请输入关键词', 'invalid_input')
      }
      const normalized = normalizeSearchQuery(query)
      if (normalized === '' || bareText(normalized).trim() === '') {
        throw new DataError('请输入关键词', 'invalid_input')
      }
      if ([...normalized].length > POST_SEARCH_QUERY_MAX) {
        throw new DataError(`搜索词最多 ${POST_SEARCH_QUERY_MAX} 字`, 'invalid_input')
      }
      const opts: PostSearchOptions = typeof options === 'object' && options !== null ? options : {}
      const rawSlice: unknown = opts.slice
      if (rawSlice !== undefined && rawSlice !== null && !SLICES.some((s) => s.key === rawSlice)) {
        throw new DataError('无效的搜索条件', 'invalid_input')
      }
      const slice = (rawSlice ?? null) as SliceKey | null
      const rawCategory: unknown = opts.category
      if (rawCategory !== undefined && rawCategory !== null && rawCategory !== '' && !isPostCategory(rawCategory)) {
        throw new DataError('无效的搜索条件', 'invalid_input')
      }
      const category = rawCategory === undefined || rawCategory === null || rawCategory === '' ? null : (rawCategory as PostCategory)
      const rawSort: unknown = opts.sort
      if (rawSort !== undefined && rawSort !== 'relevance' && rawSort !== 'latest') {
        throw new DataError('无效的搜索条件', 'invalid_input')
      }
      const sort: PostSearchSort = rawSort === 'latest' ? 'latest' : 'relevance'
      const tagCheck = normalizeTagFilter(opts.tag)
      if (!tagCheck.valid) {
        throw new DataError('无效的搜索条件', 'invalid_input')
      }
      const tag = tagCheck.value
      const terms = searchTerms(normalized)
      if (terms.length === 0) throw new DataError('请输入关键词', 'invalid_input')

      // 游标绑定摘要（code-v1.1-5 M-1）：防篡改条件或绕过首页扣次
      const qDigest = sha256Hex(
        `gs-p-search-v3\u0000${terms.join('\u0001')}\u0000${slice ?? ''}\u0000${tag?.toLowerCase() ?? ''}\u0000${sort}\u0000${category ?? ''}`,
      ).slice(0, 20)

      let decodedCursor: PostSearchCursor | null = null
      if (opts.cursor) {
        const decoded = verifyCursor<PostSearchCursor>(config.authPepper, opts.cursor)
        if (!decoded || decoded.kind !== 'search_posts' || decoded.qDigest !== qDigest || !isUuid(decoded.id)) {
          throw new DataError('搜索条件已变化，请重新搜索', 'invalid_input')
        }
        decodedCursor = decoded
      }
      const limit = clampSearchLimit(opts.limit, POST_SEARCH_PAGE_SIZE, POST_SEARCH_LIMIT_MAX)

      if (!decodedCursor) {
        await consumeRateBucket(
          redis,
          `gs:rl:spost:${viewerId}`,
          now(),
          POST_SEARCH_WINDOW_MS,
          POST_SEARCH_MINUTE_LIMIT,
          '搜索太频繁了，稍后再试',
        )
      }

      const queryGrams = extractQueryBigrams(terms)
      const params: unknown[] = [viewerId, queryGrams, terms]
      const conds: string[] = [
        visiblePostWhereSql('p', '$1::uuid'),
        `NOT EXISTS (SELECT 1 FROM post_feedback pf WHERE pf.user_id = $1::uuid AND pf.post_id = p.id)`,
        `(p.author_id = $1::uuid OR u.status IN ('guest', 'active'))`,
        `p.search_bigrams @> $2::text[]`,
        // GIN 粗筛后对全部词做 AND 精确子串校验，与 searchText.matchesAllTerms 100% 对齐
        `NOT EXISTS (SELECT 1 FROM unnest($3::text[]) AS t(term) WHERE strpos(p.search_body_norm, t.term) = 0)`,
      ]
      if (category) {
        params.push(category)
        conds.push(`p.category = $${params.length}`)
      }
      if (slice) {
        params.push(slice)
        conds.push(`p.slice = $${params.length}`)
      }
      if (tag) {
        params.push(tag.toLowerCase())
        conds.push(
          `EXISTS (SELECT 1 FROM post_tags pt WHERE pt.post_id = p.id AND lower(pt.tag) = $${params.length})`,
        )
      }

      const rankExpr =
        sort === 'latest'
          ? '0'
          : `CASE
               WHEN NOT EXISTS (SELECT 1 FROM unnest($3::text[]) AS t(term) WHERE strpos(p.search_title_norm, t.term) = 0) THEN 0
               WHEN EXISTS (SELECT 1 FROM unnest($3::text[]) AS t(term) WHERE strpos(p.search_title_norm, t.term) > 0) THEN 1
               ELSE 2
             END`

      let keysetCond = ''
      if (decodedCursor) {
        params.push(decodedCursor.rank, decodedCursor.createdAt, decodedCursor.id)
        const pRank = params.length - 2
        const pTs = params.length - 1
        const pId = params.length
        keysetCond = `AND (
          t.rank > $${pRank}::int
          OR (t.rank = $${pRank}::int AND t.created_at < $${pTs}::timestamptz)
          OR (t.rank = $${pRank}::int AND t.created_at = $${pTs}::timestamptz AND t.id > $${pId}::uuid)
        )`
      }
      params.push(limit + 1)

      const res = await pool.query<PostViewRow & { rank: number }>(
        `WITH matched AS (
           SELECT p.*,
                  ${rankExpr} AS rank,
                  u.name AS author_name, u.avatar_seed AS author_avatar_seed,
                  u.avatar_url AS author_avatar_url, u.slice_id AS author_slice_id,
                  u.is_demo AS author_is_demo, u.status AS author_status,
                  EXISTS(SELECT 1 FROM post_marks m WHERE m.post_id = p.id AND m.user_id = $1::uuid AND m.kind = 'liked') AS viewer_liked,
                  EXISTS(SELECT 1 FROM post_marks m WHERE m.post_id = p.id AND m.user_id = $1::uuid AND m.kind = 'favorited') AS viewer_favorited
           FROM posts p
           JOIN users u ON u.id = p.author_id
           WHERE ${conds.join(' AND ')}
         )
         SELECT t.*
         FROM matched t
         WHERE true ${keysetCond}
         ORDER BY t.rank ASC, t.created_at DESC, t.id ASC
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
              kind: 'search_posts',
              qDigest,
              rank: last.rank,
              createdAt: toIsoRequired(last.created_at),
              id: last.id,
            })
          : null

      return { items, nextCursor }
    },
  }
}

export type SearchService = ReturnType<typeof createSearchService>
