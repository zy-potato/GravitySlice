/**
 * R4 脱敏推荐漏斗日聚合埋点服务（V1.3-2，docs/data/v1.3-2-ops-curation.md §4）。
 *
 * 设计要点（LEARNING §2）：
 * 1. 严守隐私红线：仅按 (day, slice, recall_source, personalize_enabled) 累加匿名计数，
 *    绝不落单用户 ID、设备指纹、IP 或任何坐标字段；
 * 2. 写路径使用单条 INSERT ... ON CONFLICT DO UPDATE 原子累加，批量曝光经 UNNEST 一次往返完成，
 *    失败静默吞掉不影响主业务吞吐；
 * 3. 为后台漏斗对比（个性化开 vs 关）及未来 V2.0-4 精排提供北极星（转信号/促成线下局）数据底座。
 */
import type { Pool } from 'pg'
import type { PostCategory, SliceKey } from '@/data/constants'

export type FunnelRecallSource =
  | 'city_hot'
  | 'pref_slice'
  | 'pref_category'
  | 'social_2hop'
  | 'explore_new'
  | 'fallback'
  | 'global'
  | 'direct'

export type FunnelMetricCol = 'exposures' | 'clicks' | 'interacts' | 'converts' | 'meetups'

export interface FunnelTotals {
  exposures: number
  clicks: number
  interacts: number
  converts: number
  meetups: number
  ctr: number
  interactRate: number
  convertRate: number
  meetupRate: number
}

export interface FunnelSummaryView {
  days: number
  totals: FunnelTotals
  byPersonalize: {
    enabled: FunnelTotals
    disabled: FunnelTotals
  }
  daily: Array<{
    day: string
    exposures: number
    clicks: number
    interacts: number
    converts: number
    meetups: number
  }>
  /** V1.3-4 按内容分区分组（'none' = 非帖子来源或 V1.3-4 前的历史行） */
  byCategory: Array<FunnelTotals & { category: PostCategory | 'none' }>
}

function dayString(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10)
}

function normalizeSlice(slice: SliceKey | null | undefined): string {
  return slice ?? 'none'
}

/** V1.3-4：漏斗主维度改为内容分区；新写入行 slice 统一写 'none'（契约 §3） */
function normalizeCategory(category: PostCategory | null | undefined): string {
  return category ?? 'none'
}

/**
 * 漏斗比率口径（design-v1.3-4c 中-8）：四项比率统一以「曝光」为唯一分母。
 * 原先 interact/convert 分母为 clicks||exposures，但信息流卡片可直接点赞/收藏（无 click），
 * 且一次点击可触发多次互动，导致 interacts > clicks 算出 200% 等失真值，且分母在 0 点击时静默切换口径。
 * 现在：ctr = 点击/曝光，interactRate = 互动/曝光，convertRate = 转信号/曝光，meetupRate = 线下局/曝光；
 * 同分母的比率相互可比；极端情况下分子仍可能大于曝光（曝光上报丢失），封顶 1 避免超 100% 失真。
 */
export function computeRates(raw: {
  exposures: number
  clicks: number
  interacts: number
  converts: number
  meetups: number
}): FunnelTotals {
  const safeDiv = (num: number, den: number) => (den > 0 ? Number(Math.min(1, num / den).toFixed(4)) : 0)
  return {
    ...raw,
    ctr: safeDiv(raw.clicks, raw.exposures),
    interactRate: safeDiv(raw.interacts, raw.exposures),
    convertRate: safeDiv(raw.converts, raw.exposures),
    meetupRate: safeDiv(raw.meetups, raw.exposures),
  }
}

export function createFunnelService(deps: { pool: Pool; now: () => number }) {
  const { pool, now } = deps

  return {
    async recordBatchExposures(
      entries: ReadonlyArray<{
        slice: SliceKey | null | undefined
        category?: PostCategory | null
        recallSource: FunnelRecallSource
        personalizeEnabled: boolean
      }>,
    ): Promise<void> {
      if (entries.length === 0) return
      const nowMs = now()
      const day = dayString(nowMs)
      const nowIso = new Date(nowMs).toISOString()

      const buckets = new Map<string, { slice: string; category: string; source: FunnelRecallSource; pers: boolean; count: number }>()
      for (const e of entries) {
        const slice = normalizeSlice(null)
        const category = normalizeCategory(e.category)
        const key = `${category}|${e.recallSource}|${e.personalizeEnabled ? '1' : '0'}`
        const cur = buckets.get(key)
        if (cur) cur.count += 1
        else buckets.set(key, { slice, category, source: e.recallSource, pers: e.personalizeEnabled, count: 1 })
      }

      const slices: string[] = []
      const categories: string[] = []
      const sources: string[] = []
      const persFlags: boolean[] = []
      const counts: number[] = []
      for (const b of buckets.values()) {
        slices.push(b.slice)
        categories.push(b.category)
        sources.push(b.source)
        persFlags.push(b.pers)
        counts.push(b.count)
      }

      // 按主键字典序 (slice, category, source, pers) 排序后批量 UPSERT，保证并发广场请求锁序一致，杜绝 AB-BA 死锁（40P01）
      await pool
        .query(
          `INSERT INTO rec_funnel_daily (day, slice, category, recall_source, personalize_enabled, exposures, updated_at)
           SELECT $1::date, u.slice, u.category, u.source, u.pers, u.cnt, $7::timestamptz
           FROM UNNEST($2::text[], $3::text[], $4::text[], $5::boolean[], $6::bigint[]) AS u(slice, category, source, pers, cnt)
           ORDER BY u.slice, u.category, u.source, u.pers
           ON CONFLICT (day, slice, category, recall_source, personalize_enabled)
           DO UPDATE SET
             exposures = rec_funnel_daily.exposures + EXCLUDED.exposures,
             updated_at = EXCLUDED.updated_at`,
          [day, slices, categories, sources, persFlags, counts, nowIso],
        )
        .catch(() => undefined)
    },

    async recordEvent(
      metric: Exclude<FunnelMetricCol, 'exposures'>,
      input: {
        slice: SliceKey | null | undefined
        category?: PostCategory | null
        recallSource?: FunnelRecallSource
        personalizeEnabled?: boolean
      },
    ): Promise<void> {
      const nowMs = now()
      const day = dayString(nowMs)
      const nowIso = new Date(nowMs).toISOString()
      // V1.3-4：有分区（帖子来源事件）时按分区记、slice 写 'none'；无分区（信号 / 碰面）保留切片维度
      const category = normalizeCategory(input.category)
      const slice = category === 'none' ? normalizeSlice(input.slice) : 'none'
      const source: FunnelRecallSource = input.recallSource ?? 'direct'
      const pers = input.personalizeEnabled ?? true

      // 白名单列名，杜绝任何 SQL 拼接风险
      const col =
        metric === 'clicks'
          ? 'clicks'
          : metric === 'interacts'
            ? 'interacts'
            : metric === 'converts'
              ? 'converts'
              : 'meetups'

      await pool
        .query(
          `INSERT INTO rec_funnel_daily (day, slice, category, recall_source, personalize_enabled, ${col}, updated_at)
           VALUES ($1::date, $2, $6, $3, $4, 1, $5::timestamptz)
           ON CONFLICT (day, slice, category, recall_source, personalize_enabled)
           DO UPDATE SET
             ${col} = rec_funnel_daily.${col} + 1,
             updated_at = EXCLUDED.updated_at`,
          [day, slice, source, pers, nowIso, category],
        )
        .catch(() => undefined)
    },

    async getSummary(
      daysInput?: number,
      options?: { exactDays?: boolean; slice?: string },
    ): Promise<FunnelSummaryView> {
      const days = options?.exactDays
        ? Number.isInteger(daysInput) && daysInput! >= 1 && daysInput! <= 30
          ? daysInput!
          : 7
        : daysInput === 14 || daysInput === 30
          ? daysInput
          : 7
      const startDay = dayString(now() - (days - 1) * 24 * 60 * 60_000)
      const sliceFilter = typeof options?.slice === 'string' && options.slice.trim() ? options.slice.trim() : null
      const whereClause = sliceFilter
        ? `WHERE day >= $1::date AND (slice = $2 OR category = $2)`
        : `WHERE day >= $1::date`
      const queryParams = sliceFilter ? [startDay, sliceFilter] : [startDay]

      const [splitRes, dailyRes, categoryRes] = await Promise.all([
        pool.query<{
          personalize_enabled: boolean
          exposures: string
          clicks: string
          interacts: string
          converts: string
          meetups: string
        }>(
          `SELECT personalize_enabled,
                  COALESCE(SUM(exposures), 0)::text AS exposures,
                  COALESCE(SUM(clicks), 0)::text AS clicks,
                  COALESCE(SUM(interacts), 0)::text AS interacts,
                  COALESCE(SUM(converts), 0)::text AS converts,
                  COALESCE(SUM(meetups), 0)::text AS meetups
           FROM rec_funnel_daily
           ${whereClause}
           GROUP BY personalize_enabled`,
          queryParams,
        ),
        // 显式 day::text 输出 YYYY-MM-DD，避免 pg 驱动按容器本地时区（如 UTC+8）把 DATE 解析为前一天 16:00Z 导致偏移
        pool.query<{
          day: string
          exposures: string
          clicks: string
          interacts: string
          converts: string
          meetups: string
        }>(
          `SELECT day::text AS day,
                  COALESCE(SUM(exposures), 0)::text AS exposures,
                  COALESCE(SUM(clicks), 0)::text AS clicks,
                  COALESCE(SUM(interacts), 0)::text AS interacts,
                  COALESCE(SUM(converts), 0)::text AS converts,
                  COALESCE(SUM(meetups), 0)::text AS meetups
           FROM rec_funnel_daily
           ${whereClause}
           GROUP BY day
           ORDER BY day DESC`,
          queryParams,
        ),
        pool.query<{
          category: string
          exposures: string
          clicks: string
          interacts: string
          converts: string
          meetups: string
        }>(
          `SELECT category,
                  COALESCE(SUM(exposures), 0)::text AS exposures,
                  COALESCE(SUM(clicks), 0)::text AS clicks,
                  COALESCE(SUM(interacts), 0)::text AS interacts,
                  COALESCE(SUM(converts), 0)::text AS converts,
                  COALESCE(SUM(meetups), 0)::text AS meetups
           FROM rec_funnel_daily
           ${whereClause}
           GROUP BY category
           ORDER BY category ASC`,
          queryParams,
        ),
      ])

      const zero = () => ({ exposures: 0, clicks: 0, interacts: 0, converts: 0, meetups: 0 })
      const enabled = zero()
      const disabled = zero()
      for (const r of splitRes.rows) {
        const target = r.personalize_enabled ? enabled : disabled
        target.exposures += Number(r.exposures)
        target.clicks += Number(r.clicks)
        target.interacts += Number(r.interacts)
        target.converts += Number(r.converts)
        target.meetups += Number(r.meetups)
      }
      const totalRaw = {
        exposures: enabled.exposures + disabled.exposures,
        clicks: enabled.clicks + disabled.clicks,
        interacts: enabled.interacts + disabled.interacts,
        converts: enabled.converts + disabled.converts,
        meetups: enabled.meetups + disabled.meetups,
      }

      return {
        days,
        totals: computeRates(totalRaw),
        byPersonalize: {
          enabled: computeRates(enabled),
          disabled: computeRates(disabled),
        },
        daily: dailyRes.rows.map((r) => ({
          day: r.day.slice(0, 10),
          exposures: Number(r.exposures),
          clicks: Number(r.clicks),
          interacts: Number(r.interacts),
          converts: Number(r.converts),
          meetups: Number(r.meetups),
        })),
        byCategory: categoryRes.rows.map((r) => ({
          category: r.category as PostCategory | 'none',
          ...computeRates({
            exposures: Number(r.exposures),
            clicks: Number(r.clicks),
            interacts: Number(r.interacts),
            converts: Number(r.converts),
            meetups: Number(r.meetups),
          }),
        })),
      }
    },
  }
}

export type FunnelService = ReturnType<typeof createFunnelService>
