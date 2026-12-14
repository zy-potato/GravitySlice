/**
 * V1.3-4 后台「数据总览」大屏（docs/data/v1.3-4-plaza-search-metrics.md §5）
 *
 * 设计说明（LEARNING §2）：
 * 1. 日活用 Redis HyperLogLog：PFADD 的元素是 HMAC(userId)，HLL 只保留 16KB 的概率寄存器、标准误差约 0.81%，
 *    既不可逆出用户、也不落任何单人行为流水；WAU / MAU 用 PFCOUNT 多键并集实时求，不需要额外的去重表。
 *    进程内再挡一层「当日已记过」小集合，同一用户一天只打一次 PFADD，避免每个请求都多一次 Redis 往返。
 * 2. 请求量 / 5xx 用分钟桶 INCR + 2h TTL，近 1h 错误率 = 60 个桶求和之比，O(60) 次 MGET 内完成。
 * 3. 汇总写入长格式窄表 admin_daily_metrics(day, metric, dim)：先删当日非 HLL 行再 UNNEST 批量 UPSERT（同一事务），
 *    计数下降（删帖）也能正确反映；Redis SET NX PX 汇总锁保证多实例只跑一份，进程内 5 分钟一次 + 大屏读时按需补算今天。
 * 4. 所有自然日按 Asia/Shanghai（UTC+8）切分；城市只到城市级，当日去重活跃作者 < 3 的城市并入 '_other'，防小城反推个人。
 */
import crypto from 'node:crypto'
import type { Pool } from 'pg'
import {
  POST_CATEGORIES,
  SLICES,
  type PostCategory,
  type SliceKey,
} from '@/data/constants'
import { DataError } from '@/data/errors'
import { CITIES } from '@/lib/places'

import { withTransaction } from '../db/pool'
import type { RedisClient } from '../redis/client'
import { hmacSha256Hex } from '../security/crypto'
import type { OpsService } from './ops.service'
import { isUuid } from './signal.shared'

const DAY_MS = 24 * 60 * 60_000
const TZ_OFFSET_MS = 8 * 60 * 60_000
const HLL_TTL_SEC = 35 * 24 * 60 * 60
const MINUTE_TTL_SEC = 2 * 60 * 60
const ROLLUP_INTERVAL_MS = 5 * 60_000
const ROLLUP_LOCK_KEY = 'gs:lock:metrics_rollup'
const ROLLUP_LOCK_MS = 120_000
const OVERVIEW_CACHE_SEC = 60
const TODAY_FRESH_MS = 60_000
const BACKFILL_DAYS = 30
const CITY_MIN_AUTHORS = 3
const CITY_TOP = 10

export const ADMIN_METRIC_KEYS = [
  'dau',
  'dau_registered',
  'registered_total',
  'new_registered',
  'invite_redeemed',
  'signals_created',
  'signals_matched',
  'posts_created',
  'post_to_signal',
  'signals_by_slice',
  'posts_by_category',
  'city_activity',
] as const
export type AdminMetricKey = (typeof ADMIN_METRIC_KEYS)[number]

export type AdminMetricsRange = 'today' | '7d' | '30d'

export interface AdminMetricsOverview {
  range: AdminMetricsRange
  timezone: 'Asia/Shanghai'
  generatedAt: string
  cards: {
    dau: number | null
    wau: number | null
    mau: number | null
    registeredTotal: number
    newRegistered: number
    inviteRedeemRate: number | null
    signalsCreated: number
    signalMatchRate: number | null
    postsCreated: number
    postToSignal: number
  }
  series: Array<{
    day: string
    dau: number | null
    newRegistered: number
    signalsCreated: number
    signalsMatched: number
    postsCreated: number
    postToSignal: number
  }>
  sliceDistribution: Array<{ slice: SliceKey; count: number }>
  categoryDistribution: Array<{ category: PostCategory; count: number }>
  cityTop: Array<{ cityId: string; cityName: string; count: number }>
  health: {
    activeConnections: number | null
    videoQueueBacklog: number | null
    videoQueuePending: number | null
    requests1h: number | null
    errorRate1h: number | null
  }
}

/** UTC+8 自然日 'YYYY-MM-DD' */
export function metricsDayOf(ms: number): string {
  return new Date(ms + TZ_OFFSET_MS).toISOString().slice(0, 10)
}

/** 自然日的 [start, end) UTC 时刻 */
function dayBounds(day: string): { startIso: string; endIso: string; startMs: number } {
  const startMs = Date.parse(`${day}T00:00:00.000Z`) - TZ_OFFSET_MS
  return { startIso: new Date(startMs).toISOString(), endIso: new Date(startMs + DAY_MS).toISOString(), startMs }
}

const dauKey = (day: string) => `gs:m:dau:${day}`
const dauRegKey = (day: string) => `gs:m:dau_reg:${day}`
const minuteOf = (ms: number) => Math.floor(ms / 60_000)
const reqKey = (minute: number) => `gs:m:req:${minute}`
const errKey = (minute: number) => `gs:m:5xx:${minute}`

// 进程内「今天已记过」去重：只省 Redis 往返，正确性由 HLL 自身幂等保证
const seenToday = { day: '', ids: new Set<string>() }
const SEEN_MAX = 50_000

/** 已鉴权请求打点日活（fire-and-forget；Redis 异常静默，绝不影响业务请求） */
export function recordActiveUser(redis: RedisClient, pepper: string, userId: string, isRegistered: boolean, nowMs: number): void {
  const day = metricsDayOf(nowMs)
  if (seenToday.day !== day) {
    seenToday.day = day
    seenToday.ids.clear()
  }
  const seenKey = `${isRegistered ? 'r' : 'g'}:${userId}`
  if (seenToday.ids.has(seenKey)) return
  if (seenToday.ids.size < SEEN_MAX) seenToday.ids.add(seenKey)
  const member = hmacSha256Hex(pepper, `dau:${userId}`).slice(0, 32)
  const pipe = redis.multi().pfadd(dauKey(day), member).expire(dauKey(day), HLL_TTL_SEC)
  if (isRegistered) pipe.pfadd(dauRegKey(day), member).expire(dauRegKey(day), HLL_TTL_SEC)
  void pipe.exec().catch(() => undefined)
}

/** 每个响应打点请求量与 5xx（fire-and-forget） */
export function recordResponse(redis: RedisClient, statusCode: number, nowMs: number): void {
  const minute = minuteOf(nowMs)
  const pipe = redis.multi().incr(reqKey(minute)).expire(reqKey(minute), MINUTE_TTL_SEC)
  if (statusCode >= 500) pipe.incr(errKey(minute)).expire(errKey(minute), MINUTE_TTL_SEC)
  void pipe.exec().catch(() => undefined)
}

interface DayRow {
  metric: AdminMetricKey
  dim: string
  value: number
}

export function createMetricsService(deps: {
  pool: Pool
  redis: RedisClient
  now: () => number
  opsService: OpsService
}) {
  const { pool, redis, now, opsService } = deps
  let timer: ReturnType<typeof setInterval> | null = null

  /**
   * registered_total 免全表扫（code-v1.3-4a M-3）：
   * 优先「前一日快照 + 当日 new_registered」O(1) 增量递推；仅当前一日快照缺失（首日 / 冷启动）时
   * 才做一次锚点全量计数，其后连续日全部走递推。回填按时间升序执行（见 runRollup），
   * 30 天启动补算由 30 次全表扫降为至多 1 次，之后每 5 分钟 0 次。
   * 取舍：增量口径不回溯已注销/降级账号造成的微小漂移，这类漂移在下一次锚点（快照缺失重建）时校正。
   */
  async function resolveRegisteredTotal(day: string, newRegistered: number, endIso: string): Promise<number> {
    const prev = await pool.query<{ value: string }>(
      `SELECT value::text AS value FROM admin_daily_metrics
        WHERE day = ($1::date - 1) AND metric = 'registered_total' AND dim = ''`,
      [day],
    )
    if (prev.rows[0]) return Number(prev.rows[0].value) + newRegistered
    const anchor = await pool.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM users u
        WHERE u.is_registered = true AND u.is_demo = false
          AND EXISTS (SELECT 1 FROM user_auth_identities i WHERE i.user_id = u.id AND i.created_at < $1::timestamptz)`,
      [endIso],
    )
    return anchor.rows[0]!.n
  }

  async function computeDay(day: string): Promise<DayRow[]> {
    const { startIso, endIso } = dayBounds(day)
    // 一次往返取齐标量指标；每个子查询都只按 created_at / redeemed_at 范围走 0011 新增的时间索引
    const scalar = await pool.query<{
      new_registered: number
      invite_redeemed: number
      signals_created: number
      signals_matched: number
      posts_created: number
      post_to_signal: number
    }>(
      `SELECT
         (SELECT count(DISTINCT i.user_id)::int
            FROM user_auth_identities i JOIN users u ON u.id = i.user_id
           WHERE i.created_at >= $1::timestamptz AND i.created_at < $2::timestamptz
             AND u.is_registered = true AND u.is_demo = false
             AND NOT EXISTS (SELECT 1 FROM user_auth_identities j WHERE j.user_id = i.user_id AND j.created_at < $1::timestamptz)
         ) AS new_registered,
         (SELECT count(*)::int FROM invite_code_redemptions
           WHERE redeemed_at >= $1::timestamptz AND redeemed_at < $2::timestamptz) AS invite_redeemed,
         (SELECT count(*)::int FROM signals
           WHERE created_at >= $1::timestamptz AND created_at < $2::timestamptz AND is_demo = false) AS signals_created,
         (SELECT count(*)::int FROM signals s
           WHERE s.created_at >= $1::timestamptz AND s.created_at < $2::timestamptz AND s.is_demo = false
             AND EXISTS (SELECT 1 FROM signal_responses r WHERE r.signal_id = s.id AND r.status IN ('accepted', 'left'))
         ) AS signals_matched,
         (SELECT count(*)::int FROM posts
           WHERE created_at >= $1::timestamptz AND created_at < $2::timestamptz AND is_demo = false) AS posts_created,
         (SELECT count(*)::int FROM post_conversions
           WHERE created_at >= $1::timestamptz AND created_at < $2::timestamptz) AS post_to_signal`,
      [startIso, endIso],
    )
    const [slicesRes, categoriesRes, citiesRes] = await Promise.all([
      pool.query<{ slice: string; n: number }>(
        `SELECT slice, count(*)::int AS n FROM signals
          WHERE created_at >= $1::timestamptz AND created_at < $2::timestamptz AND is_demo = false
          GROUP BY slice`,
        [startIso, endIso],
      ),
      pool.query<{ category: string; n: number }>(
        `SELECT category, count(*)::int AS n FROM posts
          WHERE created_at >= $1::timestamptz AND created_at < $2::timestamptz AND is_demo = false
          GROUP BY category`,
        [startIso, endIso],
      ),
      pool.query<{ city_id: string; n: number; authors: number }>(
        `WITH acts AS (
           SELECT city_id, visitor_id AS uid FROM signals
            WHERE created_at >= $1::timestamptz AND created_at < $2::timestamptz AND is_demo = false AND city_id IS NOT NULL
           UNION ALL
           SELECT city_id, author_id FROM posts
            WHERE created_at >= $1::timestamptz AND created_at < $2::timestamptz AND is_demo = false AND city_id IS NOT NULL
         )
         SELECT city_id, count(*)::int AS n, count(DISTINCT uid)::int AS authors FROM acts GROUP BY city_id`,
        [startIso, endIso],
      ),
    ])

    const s = scalar.rows[0]!
    const registeredTotal = await resolveRegisteredTotal(day, s.new_registered, endIso)
    const rows: DayRow[] = [
      { metric: 'new_registered', dim: '', value: s.new_registered },
      { metric: 'registered_total', dim: '', value: registeredTotal },
      { metric: 'invite_redeemed', dim: '', value: s.invite_redeemed },
      { metric: 'signals_created', dim: '', value: s.signals_created },
      { metric: 'signals_matched', dim: '', value: s.signals_matched },
      { metric: 'posts_created', dim: '', value: s.posts_created },
      { metric: 'post_to_signal', dim: '', value: s.post_to_signal },
    ]
    for (const r of slicesRes.rows) rows.push({ metric: 'signals_by_slice', dim: r.slice, value: r.n })
    for (const r of categoriesRes.rows) rows.push({ metric: 'posts_by_category', dim: r.category, value: r.n })
    let other = 0
    for (const r of citiesRes.rows) {
      if (r.authors < CITY_MIN_AUTHORS) other += r.n
      else rows.push({ metric: 'city_activity', dim: r.city_id, value: r.n })
    }
    if (other > 0) rows.push({ metric: 'city_activity', dim: '_other', value: other })

    // HLL 只在键还在（35 天内）时写快照；过期的历史日保留原有 dau 行不动
    const [dauExists, dau, dauReg] = await Promise.all([
      redis.exists(dauKey(day)),
      redis.pfcount(dauKey(day)),
      redis.pfcount(dauRegKey(day)),
    ]).catch(() => [0, 0, 0] as const)
    if (dauExists) {
      rows.push({ metric: 'dau', dim: '', value: dau }, { metric: 'dau_registered', dim: '', value: dauReg })
    }
    return rows
  }

  async function rollupDay(day: string): Promise<void> {
    const rows = await computeDay(day)
    const nowIso = new Date(now()).toISOString()
    await withTransaction(pool, async (client) => {
      // 同一天的汇总串行化（code-v1.3-4a M-2）：按需补算与定时汇总 / 多实例可能同时重写同一天，
      // 事务级咨询锁在提交或回滚时自动释放；再配合下方按 (metric, dim) 排序插入，杜绝 40P01 死锁
      await client.query(`SELECT pg_advisory_xact_lock(hashtext('gs:metrics:' || $1::text))`, [day])
      // 删当日非 HLL 行后整批重写：计数下降（删帖 / 维度消失）也能正确反映
      await client.query(
        `DELETE FROM admin_daily_metrics WHERE day = $1::date AND metric NOT IN ('dau', 'dau_registered')`,
        [day],
      )
      await client.query(
        `INSERT INTO admin_daily_metrics (day, metric, dim, value, updated_at)
         SELECT $1::date, u.metric, u.dim, u.value, $5::timestamptz
         FROM UNNEST($2::text[], $3::text[], $4::bigint[]) AS u(metric, dim, value)
         ORDER BY u.metric, u.dim
         ON CONFLICT (day, metric, dim) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at`,
        [day, rows.map((r) => r.metric), rows.map((r) => r.dim), rows.map((r) => r.value), nowIso],
      )
    })
    await redis.set(`gs:m:rollup_at:${day}`, String(now()), 'EX', 2 * 24 * 60 * 60).catch(() => undefined)
  }

  /** 汇总一轮：今天 + 昨天必算，再补最近 30 天缺失的日子；SET NX PX 保证多实例只跑一份 */
  async function runRollup(): Promise<boolean> {
    const token = crypto.randomUUID()
    const locked = await redis.set(ROLLUP_LOCK_KEY, token, 'PX', ROLLUP_LOCK_MS, 'NX').catch(() => null)
    if (locked !== 'OK') return false
    try {
      const nowMs = now()
      const today = metricsDayOf(nowMs)
      const yesterday = metricsDayOf(nowMs - DAY_MS)
      const firstDay = metricsDayOf(nowMs - (BACKFILL_DAYS - 1) * DAY_MS)
      const present = await pool.query<{ day: string }>(
        `SELECT DISTINCT day::text AS day FROM admin_daily_metrics WHERE metric = 'posts_created' AND day >= $1::date`,
        [firstDay],
      )
      const have = new Set(present.rows.map((r) => r.day))
      // 先按时间升序补历史缺失日，再算昨天、今天，使 registered_total 能逐日增量递推
      for (let i = BACKFILL_DAYS - 1; i >= 2; i -= 1) {
        const day = metricsDayOf(nowMs - i * DAY_MS)
        if (!have.has(day)) await rollupDay(day)
      }
      await rollupDay(yesterday)
      await rollupDay(today)
      return true
    } finally {
      // Lua 原子比对释放，防止超时后误删他人新拿到的锁（收口 code-v1.4-5 M-2 / code-v1.3-4a L-2）
      await redis.gsReleaseLock(ROLLUP_LOCK_KEY, token).catch(() => undefined)
    }
  }

  async function ensureTodayFresh(): Promise<void> {
    const today = metricsDayOf(now())
    const last = Number((await redis.get(`gs:m:rollup_at:${today}`).catch(() => null)) ?? 0)
    if (now() - last < TODAY_FRESH_MS) return
    await rollupDay(today)
  }

  async function readHealth(nowMs: number): Promise<AdminMetricsOverview['health']> {
    const minutes = Array.from({ length: 60 }, (_, i) => minuteOf(nowMs) - i)
    const [snapshot, reqs, errs] = await Promise.all([
      opsService.getHealthSnapshot().catch(() => null),
      redis.mget(...minutes.map(reqKey)).catch(() => null),
      redis.mget(...minutes.map(errKey)).catch(() => null),
    ])
    const sum = (vals: (string | null)[] | null) => (vals ? vals.reduce((acc, v) => acc + Number(v ?? 0), 0) : null)
    const requests = sum(reqs)
    const errors = sum(errs)
    return {
      activeConnections: snapshot?.realtime.activeConnections ?? null,
      videoQueueBacklog: snapshot ? snapshot.videoQueue.jobsLen : null,
      videoQueuePending: snapshot ? snapshot.videoQueue.pendingCount : null,
      requests1h: requests,
      errorRate1h: requests && errors !== null ? Number((errors / requests).toFixed(4)) : requests === 0 ? 0 : null,
    }
  }

  async function buildOverviewDays(range: AdminMetricsRange, days: number): Promise<AdminMetricsOverview> {
    const nowMs = now()
    const dayList = Array.from({ length: days }, (_, i) => metricsDayOf(nowMs - (days - 1 - i) * DAY_MS))
    const first = dayList[0]!
    const last = dayList[dayList.length - 1]!
    const res = await pool.query<{ day: string; metric: AdminMetricKey; dim: string; value: string }>(
      `SELECT day::text AS day, metric, dim, value::text AS value
         FROM admin_daily_metrics
        WHERE day >= $1::date AND day <= $2::date`,
      [first, last],
    )
    const byDay = new Map<string, Map<string, number>>()
    const dist = { slice: new Map<string, number>(), category: new Map<string, number>(), city: new Map<string, number>() }
    for (const row of res.rows) {
      const value = Number(row.value)
      if (!byDay.has(row.day)) byDay.set(row.day, new Map())
      if (row.dim === '') byDay.get(row.day)!.set(row.metric, value)
      else if (row.metric === 'signals_by_slice') dist.slice.set(row.dim, (dist.slice.get(row.dim) ?? 0) + value)
      else if (row.metric === 'posts_by_category') dist.category.set(row.dim, (dist.category.get(row.dim) ?? 0) + value)
      else if (row.metric === 'city_activity') dist.city.set(row.dim, (dist.city.get(row.dim) ?? 0) + value)
    }
    const get = (day: string, metric: AdminMetricKey) => byDay.get(day)?.get(metric)
    const series = dayList.map((day) => ({
      day,
      dau: get(day, 'dau') ?? null,
      newRegistered: get(day, 'new_registered') ?? 0,
      signalsCreated: get(day, 'signals_created') ?? 0,
      signalsMatched: get(day, 'signals_matched') ?? 0,
      postsCreated: get(day, 'posts_created') ?? 0,
      postToSignal: get(day, 'post_to_signal') ?? 0,
    }))
    const total = (pick: (p: (typeof series)[number]) => number) => series.reduce((acc, p) => acc + pick(p), 0)
    const signalsCreated = total((p) => p.signalsCreated)
    const signalsMatched = total((p) => p.signalsMatched)

    // WAU / MAU：只对「当下」实时求 HLL 并集；30 个键里已过期的自然缺席
    const unionCount = async (n: number): Promise<number | null> => {
      const keys = Array.from({ length: n }, (_, i) => dauKey(metricsDayOf(nowMs - i * DAY_MS)))
      return redis.pfcount(...keys).catch(() => null)
    }
    const todayDau = await redis
      .exists(dauKey(last))
      .then((exists) => (exists ? redis.pfcount(dauKey(last)) : null))
      .catch(() => null)
    const [wau, mau] = await Promise.all([unionCount(7), unionCount(30)])

    // 邀请转化：区间内核销次数 ÷ 区间内新建邀请码的总名额
    const startIso = dayBounds(first).startIso
    const endIso = dayBounds(last).endIso
    const inviteRes = await pool.query<{ capacity: number }>(
      `SELECT COALESCE(SUM(max_uses), 0)::int AS capacity FROM invite_codes
        WHERE created_at >= $1::timestamptz AND created_at < $2::timestamptz`,
      [startIso, endIso],
    )
    const capacity = inviteRes.rows[0]?.capacity ?? 0
    const redeemed = dayList.reduce((acc, day) => acc + (get(day, 'invite_redeemed') ?? 0), 0)

    const cityName = (id: string) => (id === '_other' ? '其他城市' : (CITIES.find((c) => c.id === id)?.name ?? id))
    const cityEntries = [...dist.city.entries()]
    const named = cityEntries.filter(([id]) => id !== '_other').sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    const otherCount = (dist.city.get('_other') ?? 0) + named.slice(CITY_TOP).reduce((acc, [, n]) => acc + n, 0)
    const cityTop = named.slice(0, CITY_TOP).map(([cityId, count]) => ({ cityId, cityName: cityName(cityId), count }))
    if (otherCount > 0) cityTop.push({ cityId: '_other', cityName: cityName('_other'), count: otherCount })

    return {
      range,
      timezone: 'Asia/Shanghai',
      generatedAt: new Date(nowMs).toISOString(),
      cards: {
        dau: todayDau,
        wau,
        mau,
        registeredTotal: get(last, 'registered_total') ?? 0,
        newRegistered: total((p) => p.newRegistered),
        inviteRedeemRate: capacity > 0 ? Number((redeemed / capacity).toFixed(4)) : null,
        signalsCreated,
        signalMatchRate: signalsCreated > 0 ? Number((signalsMatched / signalsCreated).toFixed(4)) : null,
        postsCreated: total((p) => p.postsCreated),
        postToSignal: total((p) => p.postToSignal),
      },
      series,
      sliceDistribution: SLICES.map((s) => ({ slice: s.key, count: dist.slice.get(s.key) ?? 0 })).filter((x) => x.count > 0),
      categoryDistribution: POST_CATEGORIES.map((c) => ({ category: c.key, count: dist.category.get(c.key) ?? 0 })).filter(
        (x) => x.count > 0,
      ),
      cityTop,
      health: await readHealth(nowMs),
    }
  }

  return {
    runRollup,
    rollupDay,

    /** 进程内定时汇总（unref，不阻止进程退出）；启动时先跑一轮补齐缺失日 */
    start(): void {
      if (timer) return
      void runRollup().catch(() => undefined)
      timer = setInterval(() => {
        void runRollup().catch(() => undefined)
      }, ROLLUP_INTERVAL_MS)
      timer.unref?.()
    },

    stop(): void {
      if (timer) clearInterval(timer)
      timer = null
    },

    async getOverview(rangeRaw: unknown): Promise<AdminMetricsOverview> {
      if (rangeRaw !== 'today' && rangeRaw !== '7d' && rangeRaw !== '30d') {
        throw new DataError('统计区间无效', 'invalid_input')
      }
      const range: AdminMetricsRange = rangeRaw
      const cacheKey = `gs:m:overview:${range}`
      const cachedRaw = await redis.get(cacheKey).catch(() => null)
      if (cachedRaw) return JSON.parse(cachedRaw) as AdminMetricsOverview
      await ensureTodayFresh()
      const days = range === 'today' ? 1 : range === '7d' ? 7 : 30
      const overview = await buildOverviewDays(range, days)
      await redis.set(cacheKey, JSON.stringify(overview), 'EX', OVERVIEW_CACHE_SEC).catch(() => undefined)
      return overview
    },

    /** 只读工具 `get_overview({ days })` 使用：支持任意 1–30 天聚合窗口，1/7/30 复用既有缓存 */
    async getOverviewForDays(daysInput: number): Promise<AdminMetricsOverview & { days: number }> {
      const days = Number.isInteger(daysInput) && daysInput >= 1 && daysInput <= 30 ? daysInput : 7
      if (days === 1) return { ...(await this.getOverview('today')), days }
      if (days === 7) return { ...(await this.getOverview('7d')), days }
      if (days === 30) return { ...(await this.getOverview('30d')), days }
      await ensureTodayFresh()
      const overview = await buildOverviewDays(days <= 7 ? '7d' : '30d', days)
      return { ...overview, days }
    },

    /** 后台加精 / 取消加精（契约 §2.2）：写审计日志；帖子不存在、已删除或已隐藏 → 404 */
    async setPostFeatured(postId: string, featured: boolean): Promise<{ id: string; featuredAt: string | null }> {
      if (!isUuid(postId)) throw new DataError('帖子不存在或已删除', 'not_found')
      const nowIso = new Date(now()).toISOString()
      return withTransaction(pool, async (client) => {
        const res = await client.query<{ id: string; author_id: string; featured_at: Date | string | null; slice_id: string | null }>(
          `UPDATE posts p
              SET featured_at = CASE WHEN $2::boolean THEN COALESCE(p.featured_at, $3::timestamptz) ELSE NULL END
             FROM users u
            WHERE p.id = $1 AND u.id = p.author_id AND p.auto_hidden = false
           RETURNING p.id, p.author_id, p.featured_at, u.slice_id`,
          [postId, featured, nowIso],
        )
        const row = res.rows[0]
        if (!row) throw new DataError('帖子不存在或已删除', 'not_found')
        await client.query(
          `INSERT INTO admin_audit_logs (id, action, target_user_id, slice_id, meta, created_at)
           VALUES ($1, $2, $3, $4, $5::jsonb, $6::timestamptz)`,
          [
            crypto.randomUUID(),
            featured ? 'post_feature' : 'post_unfeature',
            row.author_id,
            row.slice_id ?? '',
            JSON.stringify({ postId }),
            nowIso,
          ],
        )
        return { id: row.id, featuredAt: row.featured_at ? new Date(row.featured_at).toISOString() : null }
      })
    },

    /** 测试与运维脚本用：当前 UTC+8 自然日 */
    dayOf: metricsDayOf,
  }
}

export type MetricsService = ReturnType<typeof createMetricsService>
