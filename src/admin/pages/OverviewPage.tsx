import { useEffect, useId, useState, type ReactNode } from 'react'
import { clsx as cx } from 'clsx'
import { RefreshCw } from 'lucide-react'
import { POST_CATEGORIES, SLICES, type PostCategory, type SliceKey } from '@/data/constants'
import { AdminApiError, type AdminClient, type AdminMetricsOverview, type AdminMetricsRange } from '../client'
import {
  barSlot,
  buildLineGeometry,
  describeSeries,
  ERROR_RATE_WARN,
  formatCount,
  formatRate,
  niceMax,
  OVERVIEW_RANGES,
  shortDay,
  toDistributionRows,
  type DistributionRow,
} from '../overviewLib'

const CHART_W = 600
const CHART_H = 160

const sliceName = (key: SliceKey) => SLICES.find((s) => s.key === key)?.name ?? key
const categoryName = (key: PostCategory) => POST_CATEGORIES.find((c) => c.key === key)?.label ?? key

/**
 * 后台默认首页「数据总览」（V1.3-4c，契约 §5.3–§5.4）。
 * - 数据只来自 `GET /api/admin/metrics/overview`（服务端 60s 缓存 + 日聚合表），页面不做任何二次统计请求；
 * - 图表全部自绘 SVG：几何由 overviewLib 计算，坐标轴文字放在 HTML 里，避免 viewBox 拉伸时字形变形；
 * - 只有城市级聚合，零坐标零 PII；切区间时保留旧数据并降低不透明度，避免整页闪白。
 */
export function OverviewPage({ client }: { client: AdminClient }) {
  const [range, setRange] = useState<AdminMetricsRange>('7d')
  const [reloadTick, setReloadTick] = useState(0)
  const [data, setData] = useState<AdminMetricsOverview | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    // 切区间或卸载时作废在途请求：晚到的旧区间结果不会覆盖新区间
    let alive = true
    client
      .getMetricsOverview(range)
      .then((res) => {
        if (alive) setData(res)
      })
      .catch((err: unknown) => {
        if (!alive) return
        // 4xx 直接给服务端原因；其余统一给下一步（design-v1.3-4c M-9）
        setError(
          err instanceof AdminApiError && err.status >= 400 && err.status < 500
            ? err.message
            : '数据总览没加载出来，点重试；一直失败先去「运维与漏斗」看健康状态',
        )
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [client, range, reloadTick])

  function reload(next: AdminMetricsRange = range) {
    setLoading(true)
    setError(null)
    if (next === range) setReloadTick((t) => t + 1)
    else setRange(next)
  }

  const stale = loading && data !== null

  return (
    <div className="mx-auto max-w-[1080px] space-y-5 p-4 lg:p-6" data-testid="admin-overview-page">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold">数据总览</h1>
          <p className="mt-0.5 text-xs text-text-secondary">
            按北京时间自然日汇总，只含城市级聚合
            {data ? (
              <>
                {' · '}
                <span className="tnum">更新于 {formatClock(data.generatedAt)}</span>
              </>
            ) : null}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <RangeSwitch value={range} onChange={reload} />
          <button
            type="button"
            data-testid="admin-overview-refresh"
            onClick={() => reload()}
            disabled={loading}
            aria-label="刷新数据总览"
            className="focus-ring inline-flex size-12 cursor-pointer items-center justify-center rounded-card border border-line text-text-secondary hover:bg-subtle hover:text-text disabled:cursor-default disabled:opacity-50"
          >
            <RefreshCw size={16} strokeWidth={1.5} aria-hidden className={cx(loading && 'motion-safe:animate-spin')} />
          </button>
        </div>
      </header>

      {error ? (
        <div
          role="alert"
          data-testid="admin-overview-error"
          className="flex items-center justify-between gap-3 rounded-card border border-line bg-surface px-4 py-3 text-sm"
        >
          <span className="text-danger">{error}</span>
          <button
            type="button"
            onClick={() => reload()}
            className="focus-ring min-h-11 shrink-0 cursor-pointer rounded-card px-3 text-sm font-medium text-text hover:bg-subtle"
          >
            重试
          </button>
        </div>
      ) : null}

      {data ? (
        <div
          className={cx('space-y-5 transition-opacity duration-micro', stale && 'opacity-60')}
          aria-busy={loading}
          data-range={data.range}
        >
          <MetricCards data={data} />
          <Trends data={data} />
          <section className="grid gap-3 lg:grid-cols-3" aria-label="分布">
            <DistributionCard
              title="信号切片"
              testId="admin-overview-slices"
              rows={toDistributionRows(
                data.sliceDistribution.map((d) => ({ key: d.slice, count: d.count })),
                sliceName,
              )}
              dot={(key) => `var(--slice-${key})`}
            />
            <DistributionCard
              title="广场分区"
              testId="admin-overview-categories"
              rows={toDistributionRows(
                data.categoryDistribution.map((d) => ({ key: d.category, count: d.count })),
                categoryName,
              )}
            />
            <DistributionCard
              title="城市活跃"
              testId="admin-overview-cities"
              note="活跃作者不足 3 人的城市并入「其他城市」"
              rows={toDistributionRows(
                data.cityTop.map((d) => ({ key: d.cityId, count: d.count })),
                (id) => data.cityTop.find((c) => c.cityId === id)?.cityName ?? id,
              )}
            />
          </section>
          <HealthStrip health={data.health} />
        </div>
      ) : !error ? (
        <OverviewSkeleton />
      ) : null}
    </div>
  )
}

function RangeSwitch({ value, onChange }: { value: AdminMetricsRange; onChange: (v: AdminMetricsRange) => void }) {
  return (
    <div
      role="radiogroup"
      aria-label="统计区间"
      className="inline-flex rounded-card border border-line bg-surface p-0.5"
      onKeyDown={(e) => {
        if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return
        e.preventDefault()
        const idx = OVERVIEW_RANGES.findIndex((o) => o.key === value)
        const step = e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 1
        const next = OVERVIEW_RANGES[(idx + step + OVERVIEW_RANGES.length) % OVERVIEW_RANGES.length]!
        onChange(next.key)
        e.currentTarget.querySelector<HTMLButtonElement>(`[data-testid="admin-overview-range-${next.key}"]`)?.focus()
      }}
    >
      {OVERVIEW_RANGES.map((opt) => {
        const selected = value === opt.key
        return (
          <button
            key={opt.key}
            type="button"
            role="radio"
            aria-checked={selected}
            tabIndex={selected ? 0 : -1}
            data-testid={`admin-overview-range-${opt.key}`}
            onClick={() => {
              if (!selected) onChange(opt.key)
            }}
            className={cx(
              'focus-ring min-h-11 cursor-pointer rounded-[calc(var(--radius-card)-2px)] px-3 text-xs transition-colors duration-micro',
              selected ? 'bg-subtle font-medium text-text' : 'text-text-secondary hover:text-text',
            )}
          >
            {opt.label}
          </button>
        )
      })}
    </div>
  )
}

function MetricCards({ data }: { data: AdminMetricsOverview }) {
  const { cards } = data
  const scope = data.range === 'today' ? '今天' : data.range === '7d' ? '近 7 天' : '近 30 天'
  return (
    <div className="grid gap-3 lg:grid-cols-[2fr_3fr]">
      <CardGroup title="用户">
        <Metric label="今日活跃" value={formatCount(cards.dau)} testId="admin-overview-card-dau" />
        <Metric label="近 7 天活跃" value={formatCount(cards.wau)} />
        <Metric label="近 30 天活跃" value={formatCount(cards.mau)} />
        <Metric label="正式账号累计" value={formatCount(cards.registeredTotal)} />
        <Metric label={`${scope}新注册`} value={formatCount(cards.newRegistered)} />
        <Metric label="邀请码核销率" value={formatRate(cards.inviteRedeemRate)} hint="核销次数 ÷ 区间内新建名额" />
      </CardGroup>
      <CardGroup title={`内容与约局 · ${scope}`}>
        <Metric label="发起信号" value={formatCount(cards.signalsCreated)} testId="admin-overview-card-signals" />
        <Metric label="信号成局率" value={formatRate(cards.signalMatchRate)} hint="有回应被同意 ÷ 发起" />
        <Metric label="广场发帖" value={formatCount(cards.postsCreated)} />
        <Metric label="帖子转信号" value={formatCount(cards.postToSignal)} />
      </CardGroup>
    </div>
  )
}

function CardGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-card border border-line bg-surface p-4" aria-label={title}>
      <h2 className="text-xs font-medium text-text-secondary">{title}</h2>
      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-4 sm:grid-cols-3">{children}</dl>
    </section>
  )
}

function Metric({ label, value, hint, testId }: { label: string; value: string; hint?: string; testId?: string }) {
  return (
    <div className="min-w-0">
      <dt className="truncate text-xs text-text-secondary" title={hint}>
        {label}
      </dt>
      <dd className="mt-1 text-lg font-semibold tracking-tight text-text tnum" data-testid={testId}>
        {value}
      </dd>
    </div>
  )
}

function Trends({ data }: { data: AdminMetricsOverview }) {
  if (data.series.length <= 1) {
    return (
      <p className="rounded-card border border-dashed border-line px-4 py-3 text-xs text-text-secondary">
        「今天」只有一天的快照，切到近 7 天或近 30 天可以看趋势。
      </p>
    )
  }
  const days = data.series.map((p) => p.day)
  const scope = data.range === '7d' ? '近 7 天' : '近 30 天'
  const dau = data.series.map((p) => p.dau)
  const signals = data.series.map((p) => p.signalsCreated)
  const matched = data.series.map((p) => p.signalsMatched)
  const posts = data.series.map((p) => p.postsCreated)
  const converted = data.series.map((p) => p.postToSignal)
  const dauPoints = dau.filter((v) => v !== null).length
  const dauMax = dau.reduce<number>((acc, v) => (v !== null && v > acc ? v : acc), 0)
  const signalMax = Math.max(0, ...signals, ...matched)
  const postMax = Math.max(0, ...posts, ...converted)
  return (
    <section className="grid gap-3 lg:grid-cols-3" aria-label="趋势">
      <ChartCard title="日活" legend={[{ label: '日活', tone: 'ink' }]} days={days} max={dauMax}>
        {dauPoints <= 1 ? (
          // HLL 只保留 35 天且从上线后才记录：有效点不足两个时画折线像空图，改一行说明（design-v1.3-4c M-2）
          <p className="flex h-32 items-center justify-center text-center text-xs text-text-secondary" data-testid="admin-overview-dau-sparse">
            {dauPoints === 0
              ? '这段时间还没有日活记录'
              : `日活从 ${shortDay(data.series.find((p) => p.dau !== null)!.day)} 开始记录 · ${formatCount(data.series.find((p) => p.dau !== null)!.dau)}`}
          </p>
        ) : (
          <LineChart values={dau} max={dauMax} ariaLabel={describeSeries(`${scope}日活`, dau)} />
        )}
      </ChartCard>
      <ChartCard
        title="信号"
        legend={[
          { label: '发起', tone: 'muted' },
          { label: '成局', tone: 'accent' },
        ]}
        days={days}
        max={signalMax}
      >
        <PairBarChart
          totals={signals}
          parts={matched}
          max={signalMax}
          ariaLabel={`${describeSeries(`${scope}发起信号`, signals)}；${describeSeries('其中成局', matched)}`}
        />
      </ChartCard>
      <ChartCard
        title="广场"
        legend={[
          { label: '发帖', tone: 'muted' },
          { label: '转信号', tone: 'accent' },
        ]}
        days={days}
        max={postMax}
      >
        <PairBarChart
          totals={posts}
          parts={converted}
          max={postMax}
          ariaLabel={`${describeSeries(`${scope}发帖`, posts)}；${describeSeries('帖子转信号', converted)}`}
        />
      </ChartCard>
    </section>
  )
}

type Tone = 'ink' | 'muted' | 'accent'
const toneSwatch: Record<Tone, string> = {
  ink: 'bg-text',
  muted: 'border border-text-secondary bg-subtle',
  accent: 'bg-accent',
}

function ChartCard({
  title,
  legend,
  days,
  max,
  children,
}: {
  title: string
  legend: Array<{ label: string; tone: Tone }>
  days: string[]
  max: number
  children: ReactNode
}) {
  const ticks = axisDays(days)
  return (
    <div className="rounded-card border border-line bg-surface p-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">{title}</h2>
        <ul className="flex items-center gap-3 text-xs text-text-secondary">
          {legend.map((l) => (
            <li key={l.label} className="flex items-center gap-1.5">
              <span className={cx('inline-block h-2 w-2 rounded-full', toneSwatch[l.tone])} aria-hidden />
              {l.label}
            </li>
          ))}
        </ul>
      </div>
      <div className="mt-3">
        <p className="mb-1 text-xs leading-none text-text-secondary tnum" aria-hidden>
          {max > 0 ? formatCount(niceMax(max)) : '\u00a0'}
        </p>
        {children}
        <div className="mt-1.5 flex justify-between text-xs text-text-secondary tnum" aria-hidden>
          {ticks.map((d, i) => (
            <span key={`${d}-${i}`}>{d}</span>
          ))}
        </div>
      </div>
    </div>
  )
}

/** 横轴只标首 / 中 / 尾三天，30 天时不挤 */
function axisDays(days: string[]): string[] {
  if (days.length <= 3) return days.map(shortDay)
  return [days[0]!, days[Math.floor((days.length - 1) / 2)]!, days[days.length - 1]!].map(shortDay)
}

function LineChart({ values, max, ariaLabel }: { values: Array<number | null>; max: number; ariaLabel: string }) {
  const geo = buildLineGeometry(values, CHART_W, CHART_H, max)
  return (
    <ChartFrame ariaLabel={ariaLabel} empty={geo.points.length === 0}>
      <g className="text-text">
        {geo.segments.map((d, i) => (
          <path
            key={i}
            d={d}
            fill="none"
            stroke="currentColor"
            strokeWidth={1.75}
            strokeLinejoin="round"
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
          />
        ))}
        {geo.isolated.map((p) => (
          <circle key={p.index} cx={p.x} cy={p.y} r={3} fill="currentColor" />
        ))}
      </g>
    </ChartFrame>
  )
}

/** 叠放柱：宽描边空心柱为总量（对底色 ≥3:1，design-v1.3-4c H-2），居中细柱为转化量（成局 / 转信号）；帖子转信号可能来自往日帖子，细柱允许高于宽柱 */
function PairBarChart({
  totals,
  parts,
  max,
  ariaLabel,
}: {
  totals: number[]
  parts: number[]
  max: number
  ariaLabel: string
}) {
  const top = niceMax(max)
  const { slot, bar } = barSlot(totals.length, CHART_W)
  const h = (v: number) => (Math.max(0, v) / top) * CHART_H
  return (
    <ChartFrame ariaLabel={ariaLabel} empty={max === 0}>
      {totals.map((total, i) => {
        const x = i * slot + (slot - bar) / 2
        const part = parts[i] ?? 0
        const inner = Math.max(1.5, bar * 0.45)
        return (
          <g key={i}>
            {total > 0 ? (
              <rect
                x={x}
                y={CHART_H - h(total)}
                width={bar}
                height={h(total)}
                className="fill-subtle stroke-text-secondary"
                strokeWidth={1}
                vectorEffect="non-scaling-stroke"
              />
            ) : null}
            {part > 0 ? (
              <rect
                x={x + (bar - inner) / 2}
                y={CHART_H - h(part)}
                width={inner}
                height={h(part)}
                className="fill-accent"
              />
            ) : null}
          </g>
        )
      })}
    </ChartFrame>
  )
}

function ChartFrame({ ariaLabel, empty, children }: { ariaLabel: string; empty: boolean; children: ReactNode }) {
  const titleId = useId()
  return (
    <div className="relative">
      <svg
        viewBox={`0 0 ${CHART_W} ${CHART_H}`}
        preserveAspectRatio="none"
        role="img"
        aria-labelledby={titleId}
        className="block h-32 w-full overflow-visible"
      >
        <title id={titleId}>{ariaLabel}</title>
        {[0, 0.5, 1].map((t) => (
          <line
            key={t}
            x1={0}
            x2={CHART_W}
            y1={CHART_H * t}
            y2={CHART_H * t}
            className="stroke-line"
            strokeWidth={1}
            vectorEffect="non-scaling-stroke"
          />
        ))}
        {children}
      </svg>
      {empty ? (
        <p className="absolute inset-0 flex items-center justify-center">
          <span className="bg-surface px-2 text-xs text-text-secondary">这段时间还没有数据</span>
        </p>
      ) : null}
    </div>
  )
}

function DistributionCard<K extends string>({
  title,
  rows,
  testId,
  note,
  dot,
}: {
  title: string
  rows: DistributionRow<K>[]
  testId: string
  note?: string
  dot?: (key: K) => string
}) {
  return (
    <section className="rounded-card border border-line bg-surface p-4" data-testid={testId} aria-label={title}>
      <h2 className="text-sm font-semibold">{title}</h2>
      {rows.length === 0 ? (
        <p className="mt-3 text-xs text-text-secondary">这段时间还没有数据</p>
      ) : (
        <ul className="mt-3 space-y-2.5">
          {rows.map((row) => (
            <li key={row.key} className="text-xs">
              <div className="flex items-baseline justify-between gap-2">
                <span className="flex min-w-0 items-center gap-1.5 text-text">
                  {dot ? (
                    <span
                      className="inline-block h-2 w-2 shrink-0 rounded-full"
                      style={{ backgroundColor: dot(row.key) }}
                      aria-hidden
                    />
                  ) : null}
                  <span className="truncate">{row.label}</span>
                </span>
                <span className="shrink-0 text-text-secondary tnum">
                  <span className="font-medium text-text">{formatCount(row.count)}</span> · {formatRate(row.share)}
                </span>
              </div>
              <div className="mt-1 h-1 rounded-full bg-subtle" aria-hidden>
                <div className="h-1 rounded-full bg-line-strong" style={{ width: `${Math.max(2, row.ratio * 100)}%` }} />
              </div>
            </li>
          ))}
        </ul>
      )}
      {note ? <p className="mt-3 text-xs text-text-secondary">{note}</p> : null}
    </section>
  )
}

function HealthStrip({ health }: { health: AdminMetricsOverview['health'] }) {
  const errorHigh = health.errorRate1h !== null && health.errorRate1h >= ERROR_RATE_WARN
  const items: Array<{ label: string; value: string; warn?: boolean }> = [
    { label: '实时连接', value: formatCount(health.activeConnections) },
    { label: '转码积压', value: formatCount(health.videoQueueBacklog) },
    { label: '转码处理中', value: formatCount(health.videoQueuePending) },
    { label: '近 1 小时请求', value: formatCount(health.requests1h) },
    { label: '近 1 小时 5xx', value: formatRate(health.errorRate1h), warn: errorHigh },
  ]
  return (
    <section
      aria-label="运行健康"
      data-testid="admin-overview-health"
      className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-card border border-line bg-surface px-4 py-3"
    >
      <h2 className="text-xs font-medium text-text-secondary">运行健康</h2>
      {items.map((it) => (
        <p key={it.label} className="flex items-baseline gap-1.5 text-xs text-text-secondary">
          {it.label}
          <span className={cx('text-sm font-medium tnum', it.warn ? 'text-danger' : 'text-text')}>{it.value}</span>
        </p>
      ))}
    </section>
  )
}

function OverviewSkeleton() {
  return (
    <div className="space-y-5" aria-busy="true" data-testid="admin-overview-skeleton">
      <p className="sr-only" role="status">
        正在加载数据总览
      </p>
      <div className="grid gap-3 lg:grid-cols-[2fr_3fr]" aria-hidden>
        <div className="h-44 rounded-card bg-subtle motion-safe:animate-pulse" />
        <div className="h-44 rounded-card bg-subtle motion-safe:animate-pulse" />
      </div>
      <div className="grid gap-3 lg:grid-cols-3" aria-hidden>
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-48 rounded-card bg-subtle motion-safe:animate-pulse" />
        ))}
      </div>
    </div>
  )
}

function formatClock(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Shanghai' })
}
