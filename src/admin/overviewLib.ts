/**
 * 后台「数据总览」纯逻辑（V1.3-4c，契约 docs/data/v1.3-4-plaza-search-metrics.md §5.3–§5.4）。
 * 零 DOM / React 依赖：数值格式化、坐标轴取整、折线分段与分布占比，供页面与单测共用。
 * 不引入任何图表库——SVG 由页面按这里算好的几何直接绘制，守住 /admin/ 独占包 < 60KB。
 */

export const OVERVIEW_RANGES = [
  { key: 'today', label: '今天' },
  { key: '7d', label: '近 7 天' },
  { key: '30d', label: '近 30 天' },
] as const

/** 计数：null（HLL 已过期 / 探针失败）显示「—」，其余按中文千分位 */
export function formatCount(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  return Math.round(value).toLocaleString('zh-CN')
}

/**
 * 指标卡用的计数（design-v1.3-4c M-3）：< 10 万照常千分位；≥ 10 万缩写成「万」、≥ 1 亿缩写成「亿」，
 * 保留一位小数并去掉「.0」（123,456 → 12.3万，12,345,678 → 1,234.6万）。千万级数字不再顶到卡片边线。
 */
export function formatCompactCount(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  const n = Math.round(value)
  const abs = Math.abs(n)
  if (abs < 100_000) return n.toLocaleString('zh-CN')
  // 先按一位小数取整再决定单位（code-v1.3-6a L-1）：99,999,500 在「万」下舍入成 10,000.0，此时要升到「亿」，不能显示「10,000万」
  let unit: '万' | '亿' = abs >= 100_000_000 ? '亿' : '万'
  let quotient = roundTenth(n / (unit === '亿' ? 100_000_000 : 10_000))
  if (unit === '万' && Math.abs(quotient) >= 10_000) {
    unit = '亿'
    quotient = roundTenth(n / 100_000_000)
  }
  return `${quotient.toLocaleString('zh-CN', { maximumFractionDigits: 1 })}${unit}`
}

function roundTenth(n: number): number {
  return Math.round(n * 10) / 10
}

/** 比率（0..1）：分母为 0 时契约给 null，显示「—」 */
export function formatRate(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  const pct = value * 100
  if (pct > 0 && pct < 0.1) return '<0.1%'
  return `${pct >= 10 || pct === 0 ? pct.toFixed(0) : pct.toFixed(1)}%`
}

/** '2026-12-03' → '12/3'（坐标轴短标签） */
export function shortDay(day: string): string {
  const m = /^\d{4}-(\d{2})-(\d{2})$/.exec(day)
  if (!m) return day
  return `${Number(m[1])}/${Number(m[2])}`
}

/** 纵轴上限取 1 / 2 / 5 × 10^k 的最小不小于 max 的值；全 0 时为 1，避免除零 */
export function niceMax(max: number): number {
  if (!Number.isFinite(max) || max <= 0) return 1
  const exp = Math.floor(Math.log10(max))
  const base = 10 ** exp
  for (const step of [1, 2, 5, 10]) {
    if (step * base >= max) return step * base
  }
  return 10 * base
}

/**
 * 趋势图纵轴上限（V1.3-6b）：比 niceMax 更贴数据，步进 1 / 1.2 / 1.6 / 2 / 3 / 4 / 5 / 6 / 8 / 10 × 10^k，
 * 避免 560 被顶到 1,000 让折线压成一条平线；≥ 10 时上限总是偶数，中线刻度（上限 ÷ 2）仍是整数。
 * 小于 10 的计数取不小于 max 的偶数（最小 2），全 0 时为 1。
 */
export function axisMax(max: number): number {
  if (!Number.isFinite(max) || max <= 0) return 1
  if (max <= 10) return Math.max(2, Math.ceil(max / 2) * 2)
  const exp = Math.floor(Math.log10(max))
  const base = 10 ** exp
  for (const step of [1, 1.2, 1.6, 2, 3, 4, 5, 6, 8, 10]) {
    const top = Math.round(step * base)
    if (top >= max) return top
  }
  return 10 * base
}

export interface ChartPoint {
  index: number
  x: number
  y: number
  value: number
}

/**
 * 折线几何：按 viewBox 宽高把序列映射成点，并在 null 处断开为多段 path。
 * 单点序列放在水平中点；孤立点（前后都是 null）单独返回，由页面画小圆点。
 */
export function buildLineGeometry(
  values: ReadonlyArray<number | null>,
  width: number,
  height: number,
  max: number,
  /** 纵轴上限；缺省按 niceMax(max)。页面传 axisMax(max)，与刻度、柱图同一口径 */
  axisTop?: number,
): { segments: string[]; points: ChartPoint[]; isolated: ChartPoint[] } {
  const n = values.length
  const top = axisTop !== undefined && axisTop > 0 ? axisTop : niceMax(max)
  const xAt = (i: number) => (n <= 1 ? width / 2 : (i / (n - 1)) * width)
  const yAt = (v: number) => height - (Math.max(0, v) / top) * height
  const points: ChartPoint[] = []
  const segments: string[] = []
  const isolated: ChartPoint[] = []
  let run: ChartPoint[] = []
  const flush = () => {
    if (run.length === 1) isolated.push(run[0]!)
    else if (run.length > 1) {
      segments.push(run.map((p, k) => `${k === 0 ? 'M' : 'L'}${round2(p.x)} ${round2(p.y)}`).join(' '))
    }
    run = []
  }
  values.forEach((v, i) => {
    if (v === null || !Number.isFinite(v)) {
      flush()
      return
    }
    const p = { index: i, x: xAt(i), y: yAt(v), value: v }
    points.push(p)
    run.push(p)
  })
  flush()
  return { segments, points, isolated }
}

/** 柱宽与间距：n 根柱均分宽度，柱占槽位 60%（30 天时自然变细），最少 2 个单位 */
export function barSlot(n: number, width: number): { slot: number; bar: number } {
  const slot = n > 0 ? width / n : width
  return { slot, bar: Math.max(2, slot * 0.6) }
}

export interface DistributionRow<K extends string> {
  key: K
  label: string
  count: number
  /** 相对最大项的比例 0..1，用于条形长度 */
  ratio: number
  /** 占总数比例 0..1 */
  share: number
}

/** 分布条：按数量降序（同数按原顺序），比例相对最大项，占比相对总数 */
export function toDistributionRows<K extends string>(
  items: ReadonlyArray<{ key: K; count: number }>,
  labelOf: (key: K) => string,
): DistributionRow<K>[] {
  const total = items.reduce((acc, it) => acc + Math.max(0, it.count), 0)
  const peak = items.reduce((acc, it) => Math.max(acc, it.count), 0)
  return items
    .map((it, order) => ({ it, order }))
    .sort((a, b) => b.it.count - a.it.count || a.order - b.order)
    .map(({ it }) => ({
      key: it.key,
      label: labelOf(it.key),
      count: it.count,
      ratio: peak > 0 ? it.count / peak : 0,
      share: total > 0 ? it.count / total : 0,
    }))
}

/** 读屏摘要：「近 7 天日活：最高 12，最低 3，最近一天 8」；全无数据时说明 */
export function describeSeries(label: string, values: ReadonlyArray<number | null>): string {
  const nums = values.filter((v): v is number => v !== null && Number.isFinite(v))
  if (nums.length === 0) return `${label}：暂无数据`
  const last = values[values.length - 1]
  return `${label}：最高 ${formatCount(Math.max(...nums))}，最低 ${formatCount(Math.min(...nums))}，最近一天 ${formatCount(last ?? null)}`
}

/** 近 1 小时错误率达到此阈值时健康条标红（只是提示，不触发任何写操作） */
export const ERROR_RATE_WARN = 0.01

function round2(n: number): number {
  return Math.round(n * 100) / 100
}
