/**
 * V1.3-4 搜索探索页站内热榜（docs/data/v1.3-4-plaza-search-metrics.md §4）
 *
 * 设计说明（LEARNING §2）：
 * 1. 热度 = 近 24h「新同感 ×1 + 新评论 ×2 + 新转信号 ×3」× 时间衰减 1/(1 + 小时龄/12)，三张事件表各走
 *    created_at 范围索引（0011：idx_post_marks_liked_created / idx_post_comments_created_at /
 *    idx_post_conversions_created_at），UNION ALL 后按 post_id 聚合，只扫 24h 窗口内的事件行，不扫 posts 全表。
 * 2. Redis 两级缓存：全局候选（帖子前 30 + 话题前 10）与城市风向分键缓存 300s；另存 1h 的旧值副本。
 *    缓存失效时用 SET NX PX 单飞锁只放一个请求回源，其余请求读旧值，避免热点 key 过期瞬间的缓存击穿打满 2C2G 业务库。
 * 3. 隐私：接口不出任何数值（热度、人数、帖子数都只在服务端内部用于排序）；话题要求 ≥2 位不同作者，
 *    城市切片要求 ≥3 位不同发起人，防止从榜单反推个人行为；城市只用 signals.city_id，全程零坐标。
 * 4. 缓存的是与查看者无关的全局候选，响应前再按查看者用 visiblePostWhereSql 复核（拉黑双向、本人举报、隐藏），
 *    兼顾缓存命中率与个体可见性正确。
 */
import crypto from 'node:crypto'
import type { Pool } from 'pg'
import {
  POST_SEARCH_MINUTE_LIMIT,
  POST_SEARCH_WINDOW_MS,
  SLICES,
  TRENDING_CITY_MIN_INITIATORS,
  TRENDING_CITY_SLICES_MAX,
  TRENDING_CITY_WINDOW_MS,
  TRENDING_EXCERPT_MAX,
  TRENDING_POSTS_MAX,
  TRENDING_TOPIC_MIN_AUTHORS,
  TRENDING_TOPICS_MAX,
  TRENDING_WINDOW_MS,
  type CitySliceTrend,
  type PostCategory,
  type SearchTrending,
  type SearchTrendingInput,
  type SliceKey,
  type TrendingBadge,
  type TrendingPost,
  type TrendingTopic,
} from '@/data/constants'
import { CITIES } from '@/lib/places'

import type { RedisClient } from '../redis/client'
import { visiblePostWhereSql } from './plaza.shared'
import { consumeRateBucket, requireActiveUser } from './signal.shared'

const CACHE_TTL_SEC = 300
const STALE_TTL_SEC = 3600
const LOCK_TTL_MS = 10_000
/** 全局候选多取一些，按查看者剔除拉黑 / 举报后仍能凑满 10 条 */
const GLOBAL_CANDIDATES = 30
const KEY_GLOBAL = 'gs:trend:v1:global'
const keyCity = (cityId: string) => `gs:trend:v1:city:${cityId}`

interface CachedPost {
  id: string
  title: string | null
  excerpt: string
  category: PostCategory
  badge: TrendingBadge
  heat: number
}

interface GlobalTrending {
  topics: TrendingTopic[]
  posts: CachedPost[]
  generatedAt: string
}

type CityTrending = { cityId: string; cityName: string; items: CitySliceTrend[] } | null

function clipChars(text: string, max: number): string {
  const chars = [...text]
  return chars.length > max ? chars.slice(0, max).join('') : text
}

function sliceOrder(key: SliceKey): number {
  return SLICES.find((item) => item.key === key)?.order ?? 99
}

export function createTrendingService(deps: { pool: Pool; redis: RedisClient; now: () => number }) {
  const { pool, redis, now } = deps

  /**
   * 带单飞锁的缓存读取：命中直接返回；未命中时抢锁回源，抢不到读旧值，旧值也没有才直接算
   * （直接算只发生在冷启动首个窗口，最多与持锁者并发一次）
   */
  async function cached<T>(key: string, compute: () => Promise<T>): Promise<T> {
    const hit = await redis.get(key).catch(() => null)
    if (hit) return JSON.parse(hit) as T
    const lockKey = `${key}:lock`
    const lockToken = crypto.randomUUID()
    const locked = await redis.set(lockKey, lockToken, 'PX', LOCK_TTL_MS, 'NX').catch(() => null)
    if (locked !== 'OK') {
      const stale = await redis.get(`${key}:stale`).catch(() => null)
      if (stale) return JSON.parse(stale) as T
      return compute()
    }
    try {
      const value = await compute()
      const raw = JSON.stringify(value)
      await Promise.all([
        redis.set(key, raw, 'EX', CACHE_TTL_SEC),
        redis.set(`${key}:stale`, raw, 'EX', STALE_TTL_SEC),
      ]).catch(() => undefined)
      return value
    } finally {
      await redis.gsReleaseLock(lockKey, lockToken).catch(() => undefined)
    }
  }

  async function computeGlobal(nowMs: number): Promise<GlobalTrending> {
    const nowIso = new Date(nowMs).toISOString()
    const sinceIso = new Date(nowMs - TRENDING_WINDOW_MS).toISOString()
    // 事件 CTE：三张表各自按 created_at 范围走索引；衰减在聚合前逐事件计算
    const heatCte = `
      WITH ev AS (
        SELECT m.post_id, 1.0::double precision AS w, m.created_at
        FROM post_marks m
        WHERE m.kind = 'liked' AND m.created_at >= $1::timestamptz AND m.created_at <= $2::timestamptz
        UNION ALL
        SELECT c.post_id, 2.0::double precision, c.created_at
        FROM post_comments c
        WHERE c.created_at >= $1::timestamptz AND c.created_at <= $2::timestamptz
        UNION ALL
        SELECT pc.post_id, 3.0::double precision, pc.created_at
        FROM post_conversions pc
        WHERE pc.created_at >= $1::timestamptz AND pc.created_at <= $2::timestamptz
      ),
      heat AS (
        SELECT ev.post_id,
               SUM(ev.w / (1.0 + EXTRACT(EPOCH FROM ($2::timestamptz - ev.created_at)) / 3600.0 / 12.0)) AS heat
        FROM ev
        GROUP BY ev.post_id
      ),
      eligible AS (
        SELECT p.id, p.author_id, p.title, p.text, p.category, p.created_at, h.heat
        FROM heat h
        JOIN posts p ON p.id = h.post_id
        JOIN users u ON u.id = p.author_id
        WHERE p.auto_hidden = false
          AND p.is_demo = false
          AND u.status IN ('guest', 'active')
          AND NOT EXISTS (
            SELECT 1 FROM admin_penalties ap
            WHERE ap.user_id = p.author_id AND ap.status = 'active' AND ap.kind = 'ban'
          )
      )`

    const [postsRes, topicsRes] = await Promise.all([
      pool.query<{
        id: string
        title: string | null
        text: string
        category: PostCategory
        created_at: Date | string
        heat: number | string
      }>(
        `${heatCte}
         SELECT id, title, text, category, created_at, ROUND(heat::numeric, 2)::float8 AS heat
         FROM eligible
         ORDER BY heat DESC, created_at DESC, id ASC
         LIMIT $3`,
        [sinceIso, nowIso, GLOBAL_CANDIDATES],
      ),
      pool.query<{ tag: string; first_seen: Date | string }>(
        `${heatCte},
         tagged AS (
           SELECT lower(pt.tag) AS tag_key, min(pt.tag) AS tag, SUM(e.heat) AS heat,
                  count(DISTINCT e.author_id) AS authors
           FROM eligible e
           JOIN post_tags pt ON pt.post_id = e.id
           GROUP BY lower(pt.tag)
         )
         SELECT t.tag,
                (SELECT min(p2.created_at) FROM post_tags pt2 JOIN posts p2 ON p2.id = pt2.post_id
                 WHERE lower(pt2.tag) = t.tag_key) AS first_seen
         FROM tagged t
         WHERE t.authors >= $3
         ORDER BY t.heat DESC, t.tag_key ASC
         LIMIT $4`,
        [sinceIso, nowIso, TRENDING_TOPIC_MIN_AUTHORS, TRENDING_TOPICS_MAX],
      ),
    ])

    const isNew = (at: Date | string) => Date.parse(new Date(at).toISOString()) >= nowMs - TRENDING_WINDOW_MS
    const badgeOf = (rank: number, fresh: boolean): TrendingBadge => (rank < 3 ? 'hot' : fresh ? 'new' : null)
    return {
      posts: postsRes.rows.map((row, rank) => ({
        id: row.id,
        title: row.title,
        excerpt: clipChars(row.text.replace(/\s+/g, ' ').trim(), TRENDING_EXCERPT_MAX),
        category: row.category,
        badge: badgeOf(rank, isNew(row.created_at)),
        heat: Number(row.heat ?? 0),
      })),
      topics: topicsRes.rows.map((row, rank) => ({ tag: row.tag, badge: badgeOf(rank, isNew(row.first_seen)) })),
      generatedAt: nowIso,
    }
  }

  async function computeCity(cityId: string, cityName: string, nowMs: number): Promise<CityTrending> {
    const nowIso = new Date(nowMs).toISOString()
    const curStart = new Date(nowMs - TRENDING_CITY_WINDOW_MS).toISOString()
    const prevStart = new Date(nowMs - 2 * TRENDING_CITY_WINDOW_MS).toISOString()
    // 只统计去重发起人数，结果在服务端内部用于门槛与排序，绝不出接口
    const res = await pool.query<{ slice: SliceKey; cur: number; prev: number }>(
      `SELECT slice,
              count(DISTINCT visitor_id) FILTER (
                WHERE created_at >= $2::timestamptz AND status = 'active' AND expires_at > $4::timestamptz
              )::int AS cur,
              count(DISTINCT visitor_id) FILTER (WHERE created_at < $2::timestamptz)::int AS prev
       FROM signals
       WHERE city_id = $1 AND is_demo = false
         AND created_at >= $3::timestamptz AND created_at <= $4::timestamptz
       GROUP BY slice`,
      [cityId, curStart, prevStart, nowIso],
    )
    const items = res.rows
      .filter((row) => row.cur >= TRENDING_CITY_MIN_INITIATORS)
      .sort((a, b) => b.cur - a.cur || sliceOrder(a.slice) - sliceOrder(b.slice))
      .slice(0, TRENDING_CITY_SLICES_MAX)
      .map((row): CitySliceTrend => ({
        slice: row.slice,
        trend: row.prev === 0 || row.cur >= row.prev * 1.3 ? 'rising' : 'steady',
      }))
    return items.length > 0 ? { cityId, cityName, items } : null
  }

  return {
    async getSearchTrending(viewerId: string, input: SearchTrendingInput = {}): Promise<SearchTrending> {
      await requireActiveUser(pool, viewerId)
      const nowMs = now()
      await consumeRateBucket(
        redis,
        `gs:rl:trend:${viewerId}`,
        nowMs,
        POST_SEARCH_WINDOW_MS,
        POST_SEARCH_MINUTE_LIMIT,
        '刷新太频繁了，稍后再试',
      )
      const rawCity = typeof input === 'object' && input !== null ? input.cityId : null
      // 只认内置城市 id；其他任何值（含坐标形态字符串）一律当作未传
      const city = typeof rawCity === 'string' ? CITIES.find((item) => item.id === rawCity) : undefined

      const [global, citySignals] = await Promise.all([
        cached(KEY_GLOBAL, () => computeGlobal(nowMs)),
        city ? cached(keyCity(city.id), () => computeCity(city.id, city.name, nowMs)) : Promise.resolve(null),
      ])

      // 按查看者复核可见性（拉黑双向、本人举报、刚被隐藏）后截到 10 条
      const ids = global.posts.map((post) => post.id)
      let visible = new Set<string>()
      if (ids.length > 0) {
        const res = await pool.query<{ id: string }>(
          `SELECT p.id FROM posts p WHERE p.id = ANY($2::uuid[]) AND ${visiblePostWhereSql('p', '$1::uuid')}`,
          [viewerId, ids],
        )
        visible = new Set(res.rows.map((row) => row.id))
      }
      const posts: TrendingPost[] = global.posts
        .filter((post) => visible.has(post.id))
        .slice(0, TRENDING_POSTS_MAX)
        .map(({ heat: _heat, ...post }) => ({ ...post, isDemo: false }))

      return { topics: global.topics, posts, citySignals, generatedAt: global.generatedAt }
    },

    /** Agent 只读工具 `get_trending({ limit })` 使用：返回公开非隐藏热榜（含 id/标题/热度，零作者标识与坐标） */
    async getPublicTrendingForAgent(limitInput: number): Promise<{
      items: Array<{ id: string; title: string | null; excerpt: string; category: PostCategory; heat: number; badge: TrendingBadge }>
      topics: Array<{ tag: string; badge: TrendingBadge }>
      generatedAt: string
    }> {
      const limit = Number.isInteger(limitInput) && limitInput >= 1 && limitInput <= 20 ? limitInput : 10
      const nowMs = now()
      const global = await cached(KEY_GLOBAL, () => computeGlobal(nowMs))
      return {
        items: global.posts.slice(0, limit).map((p) => ({
          id: p.id,
          title: p.title,
          excerpt: p.excerpt,
          category: p.category,
          heat: typeof p.heat === 'number' && Number.isFinite(p.heat) ? p.heat : 0,
          badge: p.badge,
        })),
        topics: global.topics,
        generatedAt: global.generatedAt,
      }
    },
  }
}

export type TrendingService = ReturnType<typeof createTrendingService>
