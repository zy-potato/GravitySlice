import { useEffect, useId, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { clsx as cx } from 'clsx'
import { RefreshCw } from 'lucide-react'
import { POST_CATEGORIES, SLICES, type PostCategory, type SliceKey } from '@/data/constants'
import { AdminApiError, type AdminClient, type AdminMetricsOverview, type AdminMetricsRange } from '../client'
import { AdminPageHeader, AdminRefreshButton } from '../components/AdminPageHeader'
import { RangeSwitch } from '../components/RangeSwitch'
import {
  axisMax,
  barSlot,
  buildLineGeometry,
  describeSeries,
  ERROR_RATE_WARN,
  formatCompactCount,
  formatCount,
  formatRate,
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
 * 后台默认首页「数据总览」（V1.3-4c，契约 §5.3–§5.4；V1.3-6b 第④批精修）。
 * - 数据只来自 `GET /api/admin/metrics/overview`（服务端 60s 缓存 + 日聚合表），页面不做任何二次统计请求；
 * - 图表全部自绘 SVG：几何由 overviewLib 计算，坐标轴文字与数据点标记放在 HTML 里，避免 viewBox 拉伸时字形、圆点变形；
 * - 趋势图可悬停 / 触摸拖动 / 键盘方向键逐日读数，读数显示在图例里（不弹浮层，375 宽也不出界）；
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
    <div className="mx-auto max-w-[1080px] space-y-4 px-4 py-5 lg:space-y-5 lg:px-6 lg:py-6" data-testid="admin-overview-page">
      <AdminPageHeader
        title="数据总览"
        description={
          <>
            按北京时间自然日汇总，只含城市级聚合
            {data ? (
              <>
                {' · '}
                <span className="tnum">更新于 {formatClock(data.generatedAt)}</span>
              </>
            ) : null}
          </>
        }
        actions={
          <>
            <RangeSwitch options={OVERVIEW_RANGES} value={range} onChange={reload} testIdPrefix="admin-overview-range" />
            <AdminRefreshButton
              testId="admin-overview-refresh"
              label="刷新数据总览"
              busy={loading}
              onClick={() => reload()}
              icon={<RefreshCw size={18} strokeWidth={1.5} aria-hidden className={cx(loading && 'motion-safe:animate-spin')} />}
            />
          </>
        }
      />

      {error ? (
        <div
          role="alert"
          data-testid="admin-overview-error"
          className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-card border border-line bg-surface py-2 pr-2 pl-4 text-sm"
        >
          <span className="min-w-0 text-danger">{error}</span>
          <button
            type="button"
            onClick={() => reload()}
            className="focus-ring min-h-11 shrink-0 cursor-pointer rounded-card bg-subtle px-4 text-sm font-medium text-text transition-[opacity,transform] duration-press ease-soft hover:opacity-85 active:scale-[0.97]"
          >
            重试
          </button>
        </div>
      ) : null}

      {data ? (
        <div
          className={cx('space-y-4 transition-opacity duration-micro lg:space-y-5', stale && 'opacity-60')}
          aria-busy={loading}
          data-range={data.range}
        >
          <MetricCards data={data} />
          <Trends data={data} />
          <section className="grid gap-3 md:grid-cols-2 lg:grid-cols-3" aria-label="分布">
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

function scopeLabel(range: AdminMetricsRange): string {
  return range === 'today' ? '今天' : range === '7d' ? '近 7 天' : '近 30 天'
}

/**
 * 指标卡（V1.3-6b）：左「用户」3 列 × 2 行（活跃一行、账号一行），右「内容与约局」2 列 × 2 行（每行「数量 · 它的转化」成对），
 * 电脑宽度两卡行高对齐、不留孤列；手机都是 2 列。比率口径写在卡片底部脚注，触屏也看得到。
 */
function MetricCards({ data }: { data: AdminMetricsOverview }) {
  const { cards } = data
  const scope = scopeLabel(data.range)
  return (
    <div className="grid gap-3 lg:grid-cols-[3fr_2fr]">
      <CardGroup title="用户" cols="sm:grid-cols-3" footnote="核销率 = 核销次数 ÷ 区间内新建名额">
        <Metric label="今日活跃" value={cards.dau} testId="admin-overview-card-dau" />
        <Metric label="近 7 天活跃" value={cards.wau} />
        <Metric label="近 30 天活跃" value={cards.mau} />
        <Metric label="正式账号累计" value={cards.registeredTotal} />
        <Metric label={`${scope}新注册`} value={cards.newRegistered} />
        <RateMetric label="邀请码核销率" value={cards.inviteRedeemRate} />
      </CardGroup>
      <CardGroup title={`内容与约局 · ${scope}`} cols="sm:grid-cols-2" footnote="成局率 = 有回应被同意 ÷ 发起">
        <Metric label="发起信号" value={cards.signalsCreated} testId="admin-overview-card-signals" />
        <RateMetric label="信号成局率" value={cards.signalMatchRate} />
        <Metric label="广场发帖" value={cards.postsCreated} />
        <Metric label="帖子转信号" value={cards.postToSignal} />
      </CardGroup>
    </div>
  )
}

function CardGroup({
  title,
  cols,
  footnote,
  children,
}: {
  title: string
  cols: string
  /** 比率口径：写在卡片底部（触屏也看得到），不塞进格子里，两张卡的行高才能对齐 */
  footnote: string
  children: ReactNode
}) {
  const headingId = useId()
  return (
    <section className="flex flex-col rounded-card border border-line bg-surface p-4" aria-labelledby={headingId}>
      <h2 id={headingId} className="text-xs font-medium text-text-secondary">
        {title}
      </h2>
      <dl className={cx('mt-3 grid grid-cols-2 gap-x-4 gap-y-4', cols)}>{children}</dl>
      <p className="mt-auto pt-4 text-xs text-text-secondary">{footnote}</p>
    </section>
  )
}

/**
 * 计数指标（code-v1.3-6a L-2）：≥ 10 万时屏幕上显示「12.3万」（aria-hidden），
 * 完整数「123,456」放在带 testId 的 sr-only 节点里——读屏念完整数，testId 节点 textContent 始终是纯数字；悬停 title 也给完整数。
 */
function Metric({ label, value, testId }: { label: string; value: number | null; testId?: string }) {
  const exact = formatCount(value)
  const shown = formatCompactCount(value)
  const abbreviated = shown !== exact
  return (
    <div className="min-w-0">
      <dt className="truncate text-xs text-text-secondary">{label}</dt>
      <dd className="mt-1 truncate text-lg font-semibold tracking-tight text-text tnum" title={abbreviated ? exact : undefined}>
        {abbreviated ? <span aria-hidden>{shown}</span> : null}
        <span data-testid={testId} className={abbreviated ? 'sr-only' : undefined}>
          {exact}
        </span>
      </dd>
    </div>
  )
}

function RateMetric({ label, value }: { label: string; value: number | null }) {
  return (
    <div className="min-w-0">
      <dt className="truncate text-xs text-text-secondary">{label}</dt>
      <dd className="mt-1 text-lg font-semibold tracking-tight text-text tnum">{formatRate(value)}</dd>
    </div>
  )
}

function Trends({ data }: { data: AdminMetricsOverview }) {
  if (data.series.length <= 1) {
    return (
      <p className="rounded-card border border-line bg-surface px-4 py-3 text-xs text-text-secondary">
        「今天」只有一天的快照，切到近 7 天或近 30 天可以看趋势。
      </p>
    )
  }
  const days = data.series.map((p) => p.day)
  const scope = scopeLabel(data.range)
  const dau = data.series.map((p) => p.dau)
  const signals = data.series.map((p) => p.signalsCreated)
  const matched = data.series.map((p) => p.signalsMatched)
  const posts = data.series.map((p) => p.postsCreated)
  const converted = data.series.map((p) => p.postToSignal)
  const firstDau = data.series.find((p) => p.dau !== null)
  const dauPoints = dau.filter((v) => v !== null).length
  return (
    <section className="grid gap-3 md:grid-cols-2 lg:grid-cols-3" aria-label="趋势">
      <TrendCard
        key={`dau-${data.range}`}
        title="日活"
        kind="line"
        days={days}
        series={[{ label: '日活', tone: 'ink', values: dau }]}
        ariaLabel={describeSeries(`${scope}日活`, dau)}
        // HLL 只保留 35 天且从上线后才记录：有效点不足两个时画折线像空图，改一行说明（design-v1.3-4c M-2）
        note={
          dauPoints === 0
            ? '这段时间还没有日活记录'
            : dauPoints === 1 && firstDau
              ? `日活从 ${shortDay(firstDau.day)} 开始记录 · ${formatCount(firstDau.dau)}`
              : null
        }
        noteTestId="admin-overview-dau-sparse"
      />
      <TrendCard
        key={`signals-${data.range}`}
        title="信号"
        kind="bars"
        days={days}
        series={[
          { label: '发起', tone: 'muted', values: signals },
          { label: '成局', tone: 'accent', values: matched },
        ]}
        ariaLabel={`${describeSeries(`${scope}发起信号`, signals)}；${describeSeries('其中成局', matched)}`}
      />
      <TrendCard
        key={`posts-${data.range}`}
        title="广场"
        kind="bars"
        days={days}
        series={[
          { label: '发帖', tone: 'muted', values: posts },
          { label: '转信号', tone: 'accent', values: converted },
        ]}
        ariaLabel={`${describeSeries(`${scope}发帖`, posts)}；${describeSeries('帖子转信号', converted)}`}
      />
    </section>
  )
}

type Tone = 'ink' | 'muted' | 'accent'
const toneSwatch: Record<Tone, string> = {
  ink: 'h-0.5 w-3 rounded-full bg-text',
  muted: 'size-2 rounded-[2px] border border-text-secondary bg-subtle',
  accent: 'size-2 rounded-[2px] bg-accent',
}

interface SeriesDef {
  label: string
  tone: Tone
  values: ReadonlyArray<number | null>
}

/** 纵轴刻度文字：≥ 1 万写成「1.6万」，刻度列固定 40px 不被大数撑宽 */
function formatTick(n: number): string {
  if (n >= 10_000) return `${(n / 10_000).toLocaleString('zh-CN', { maximumFractionDigits: 1 })}万`
  return formatCount(n)
}

/** 横轴只标首 / 中 / 尾三天，30 天时不挤；位置与柱心 / 折点对齐 */
function axisTicks(n: number): number[] {
  if (n <= 3) return Array.from({ length: n }, (_, i) => i)
  return [0, Math.floor((n - 1) / 2), n - 1]
}

/**
 * 趋势卡：标题 + 日期读数 → 图例兼读数（色块 · 名称 · 当日值）→ 纵轴刻度 + 绘图区 → 横轴日期。
 * 读数默认是最近一个有数据的日子；鼠标悬停 / 手指横向拖动 / 聚焦后 ←→ Home End 换日，Esc 或移开回到最近一天。
 * 键盘换日时用 aria-live 念出读数；SVG 本身是 role=img，title 给整段摘要。
 */
function TrendCard({
  title,
  kind,
  days,
  series,
  ariaLabel,
  note,
  noteTestId,
}: {
  title: string
  kind: 'line' | 'bars'
  days: string[]
  series: SeriesDef[]
  ariaLabel: string
  note?: string | null
  noteTestId?: string
}) {
  const [active, setActive] = useState<number | null>(null)
  const [announce, setAnnounce] = useState('')
  const n = days.length
  const max = Math.max(0, ...series.flatMap((s) => s.values.map((v) => (v !== null && Number.isFinite(v) ? v : 0))))
  const top = axisMax(max)
  const hasAny = series.some((s) => s.values.some((v) => v !== null && Number.isFinite(v)))
  const empty = kind === 'bars' ? max === 0 : !hasAny
  const interactive = !note && !empty
  const latest = lastIndexWithData(series, n)
  const shown = active ?? latest
  const ticks = top >= 2 ? [top, top / 2, 0] : [top, 0]

  function readout(i: number): string {
    return `${shortDay(days[i]!)}，${series.map((s) => `${s.label} ${formatCount(s.values[i] ?? null)}`).join('，')}`
  }

  function moveTo(i: number, speak: boolean) {
    const next = Math.min(n - 1, Math.max(0, i))
    setActive(next)
    if (speak) setAnnounce(readout(next))
  }

  function indexFromPointer(e: PointerEvent<HTMLDivElement>): number {
    const rect = e.currentTarget.getBoundingClientRect()
    const r = rect.width > 0 ? (e.clientX - rect.left) / rect.width : 0
    return kind === 'line' ? Math.round(r * (n - 1)) : Math.floor(r * n)
  }

  function handleKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const from = active ?? latest ?? n - 1
    if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') moveTo(from - 1, true)
    else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') moveTo(from + 1, true)
    else if (e.key === 'Home') moveTo(0, true)
    else if (e.key === 'End') moveTo(n - 1, true)
    else if (e.key === 'Escape' && active !== null) {
      setActive(null)
      setAnnounce('')
    } else return
    e.preventDefault()
  }

  const xPct = (i: number) => (kind === 'line' ? (n <= 1 ? 50 : (i / (n - 1)) * 100) : ((i + 0.5) / n) * 100)

  return (
    <div className="flex min-w-0 flex-col rounded-card border border-line bg-surface p-4">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold">{title}</h2>
        {interactive && shown !== null ? (
          <p className="text-xs text-text-secondary tnum" aria-hidden>
            {shortDay(days[shown]!)}
            {active === null ? ' · 最近一天' : ''}
          </p>
        ) : null}
      </div>
      <ul className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-text-secondary" aria-hidden>
        {series.map((s) => (
          <li key={s.label} className="flex items-center gap-1.5">
            <span className={cx('inline-block shrink-0', toneSwatch[s.tone])} />
            {s.label}
            {interactive && shown !== null ? (
              <span className="font-medium text-text tnum">{formatCount(s.values[shown] ?? null)}</span>
            ) : null}
          </li>
        ))}
      </ul>

      <div className="mt-auto grid grid-cols-[40px_minmax(0,1fr)] gap-x-2 pt-4">
        <div className="relative h-32 text-right text-xs leading-none text-text-secondary tnum" aria-hidden>
          {interactive
            ? ticks.map((t) => (
                <span key={t} className="absolute right-0 -translate-y-1/2" style={{ top: `${(1 - t / top) * 100}%` }}>
                  {formatTick(t)}
                </span>
              ))
            : null}
        </div>
        <div
          data-chart-plot
          role={interactive ? 'group' : undefined}
          aria-label={interactive ? `${title}逐日读数，用左右方向键切换日期` : undefined}
          tabIndex={interactive ? 0 : undefined}
          onKeyDown={interactive ? handleKeyDown : undefined}
          onFocus={() => {
            if (interactive && active === null && latest !== null) moveTo(latest, true)
          }}
          onBlur={() => {
            setActive(null)
            setAnnounce('')
          }}
          onPointerMove={interactive ? (e) => moveTo(indexFromPointer(e), false) : undefined}
          onPointerDown={interactive ? (e) => moveTo(indexFromPointer(e), false) : undefined}
          onPointerLeave={(e) => {
            // 只有鼠标移出才回到最近一天：触屏抬手也会触发 pointerleave，抬手后保留刚拖到的读数（design-v1.3-6b 中）；
            // 键盘正在逐日读数（focus-visible）时鼠标移出也不打断
            if (e.pointerType === 'mouse' && !e.currentTarget.matches(':focus-visible')) setActive(null)
          }}
          className={cx('relative h-32 rounded-[2px]', interactive && 'focus-ring cursor-crosshair touch-pan-y')}
        >
          {note ? (
            <p
              className="flex h-full items-center justify-center border-y border-line px-2 text-center text-xs text-text-secondary"
              data-testid={noteTestId}
            >
              {note}
            </p>
          ) : (
            <ChartSvg ariaLabel={ariaLabel}>
              {kind === 'line' ? (
                <LineMarks values={series[0]!.values} top={top} active={active} />
              ) : (
                <BarMarks totals={series[0]!.values} parts={series[1]?.values ?? []} top={top} active={active} />
              )}
            </ChartSvg>
          )}
          {kind === 'line' && !note ? <LineDots values={series[0]!.values} top={top} active={active} /> : null}
          {empty && !note ? (
            <p className="absolute inset-0 flex items-center justify-center">
              <span className="bg-surface px-2 text-xs text-text-secondary">这段时间还没有数据</span>
            </p>
          ) : null}
        </div>
        <span aria-hidden />
        <div className="relative mt-2 h-5 text-xs text-text-secondary tnum" aria-hidden>
          {axisTicks(n).map((i, k, arr) => (
            <span
              key={i}
              className={cx(
                'absolute top-0 whitespace-nowrap',
                k === 0 ? 'left-0' : k === arr.length - 1 ? 'right-0' : '-translate-x-1/2',
              )}
              style={k > 0 && k < arr.length - 1 ? { left: `${xPct(i)}%` } : undefined}
            >
              {shortDay(days[i]!)}
            </span>
          ))}
        </div>
      </div>
      <p className="sr-only" aria-live="polite">
        {announce}
      </p>
    </div>
  )
}

function lastIndexWithData(series: SeriesDef[], n: number): number | null {
  for (let i = n - 1; i >= 0; i--) {
    if (series.some((s) => s.values[i] !== null && s.values[i] !== undefined)) return i
  }
  return null
}

function ChartSvg({ ariaLabel, children }: { ariaLabel: string; children: ReactNode }) {
  const titleId = useId()
  return (
    <svg
      viewBox={`0 0 ${CHART_W} ${CHART_H}`}
      preserveAspectRatio="none"
      role="img"
      aria-labelledby={titleId}
      className="block h-full w-full overflow-visible"
    >
      <title id={titleId}>{ariaLabel}</title>
      {[0, 0.5, 1].map((t) => (
        <line
          key={t}
          x1={0}
          x2={CHART_W}
          y1={CHART_H * t}
          y2={CHART_H * t}
          className={t === 1 ? 'stroke-line-strong' : 'stroke-line'}
          strokeWidth={1}
          vectorEffect="non-scaling-stroke"
        />
      ))}
      {children}
    </svg>
  )
}

function LineMarks({ values, top, active }: { values: ReadonlyArray<number | null>; top: number; active: number | null }) {
  const geo = buildLineGeometry(values, CHART_W, CHART_H, top, top)
  const n = values.length
  const guideX = active === null ? null : n <= 1 ? CHART_W / 2 : (active / (n - 1)) * CHART_W
  return (
    <g>
      {guideX !== null ? (
        <line
          x1={guideX}
          x2={guideX}
          y1={0}
          y2={CHART_H}
          className="stroke-text-secondary"
          strokeWidth={1}
          strokeDasharray="3 3"
          vectorEffect="non-scaling-stroke"
        />
      ) : null}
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
      </g>
    </g>
  )
}

/** 折线上的圆点画在 HTML 层：SVG 拉伸（preserveAspectRatio=none）会把圆压成椭圆 */
function LineDots({ values, top, active }: { values: ReadonlyArray<number | null>; top: number; active: number | null }) {
  const geo = buildLineGeometry(values, CHART_W, CHART_H, top, top)
  const activePoint = active === null ? undefined : geo.points.find((p) => p.index === active)
  return (
    <div className="pointer-events-none absolute inset-0" aria-hidden>
      {geo.isolated.map((p) => (
        <span
          key={p.index}
          className="absolute size-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-text"
          style={{ left: `${(p.x / CHART_W) * 100}%`, top: `${(p.y / CHART_H) * 100}%` }}
        />
      ))}
      {activePoint ? (
        <span
          className="absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-text bg-surface"
          style={{ left: `${(activePoint.x / CHART_W) * 100}%`, top: `${(activePoint.y / CHART_H) * 100}%` }}
        />
      ) : null}
    </div>
  )
}

/**
 * 叠放柱：宽描边空心柱为总量（对底色 ≥3:1，design-v1.3-4c H-2），居中实心细柱为转化量（成局 / 转信号，DESIGN §1.2 后台图表例外）；
 * 帖子转信号可能来自往日帖子，细柱允许高于宽柱。读数时其余日子降到 35% 不透明，当前日一眼可辨（不只靠颜色）。
 */
function BarMarks({
  totals,
  parts,
  top,
  active,
}: {
  totals: ReadonlyArray<number | null>
  parts: ReadonlyArray<number | null>
  top: number
  active: number | null
}) {
  const { slot, bar } = barSlot(totals.length, CHART_W)
  const h = (v: number) => (Math.max(0, v) / top) * CHART_H
  const inner = Math.max(1.5, bar * 0.45)
  return (
    <g>
      {totals.map((rawTotal, i) => {
        const total = rawTotal ?? 0
        const part = parts[i] ?? 0
        const x = i * slot + (slot - bar) / 2
        return (
          <g key={i} opacity={active !== null && active !== i ? 0.35 : 1}>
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
              <rect x={x + (bar - inner) / 2} y={CHART_H - h(part)} width={inner} height={h(part)} className="fill-accent" />
            ) : null}
          </g>
        )
      })}
    </g>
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
    <section className="flex flex-col rounded-card border border-line bg-surface p-4" data-testid={testId} aria-label={title}>
      <h2 className="text-sm font-semibold">{title}</h2>
      {rows.length === 0 ? (
        <p className="flex min-h-24 flex-1 items-center justify-center text-xs text-text-secondary">这段时间还没有数据</p>
      ) : (
        <ul className="mt-3 space-y-3">
          {rows.map((row) => (
            <li key={row.key} className="text-xs">
              <div className="flex items-baseline justify-between gap-2">
                <span className="flex min-w-0 items-center gap-2 text-text">
                  {dot ? (
                    <span
                      className="inline-block size-1.5 shrink-0 rounded-full"
                      style={{ backgroundColor: dot(row.key) }}
                      aria-hidden
                    />
                  ) : null}
                  <span className="truncate">{row.label}</span>
                </span>
                <span className="shrink-0 text-text-secondary tnum">
                  <span className="font-medium text-text">{formatCount(row.count)}</span>
                  <span className="ml-2 inline-block min-w-[4.5ch] text-right">{formatRate(row.share)}</span>
                </span>
              </div>
              <div className="mt-1.5 h-1 rounded-full bg-subtle" aria-hidden>
                <div className="h-1 rounded-full bg-text-secondary/70" style={{ width: `${Math.max(2, row.ratio * 100)}%` }} />
              </div>
            </li>
          ))}
        </ul>
      )}
      {note ? <p className="mt-auto pt-3 text-xs text-text-secondary">{note}</p> : null}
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
      aria-labelledby="admin-overview-health-title"
      data-testid="admin-overview-health"
      className="rounded-card border border-line bg-surface p-4"
    >
      <h2 id="admin-overview-health-title" className="text-xs font-medium text-text-secondary">
        运行健康
      </h2>
      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3 lg:grid-cols-5">
        {items.map((it) => (
          <div key={it.label} className="min-w-0">
            <dt className="truncate text-xs text-text-secondary">{it.label}</dt>
            <dd className={cx('mt-0.5 text-base font-semibold tnum', it.warn ? 'text-danger' : 'text-text')}>
              {it.value}
              {it.warn ? <span className="ml-1.5 text-xs font-medium">偏高</span> : null}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  )
}

function OverviewSkeleton() {
  return (
    <div className="space-y-4 lg:space-y-5" aria-busy="true" data-testid="admin-overview-skeleton">
      <p className="sr-only" role="status">
        正在加载数据总览
      </p>
      <div className="grid gap-3 lg:grid-cols-[3fr_2fr]" aria-hidden>
        <div className="h-44 rounded-card bg-subtle motion-safe:animate-pulse" />
        <div className="h-44 rounded-card bg-subtle motion-safe:animate-pulse" />
      </div>
      <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3" aria-hidden>
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-60 rounded-card bg-subtle motion-safe:animate-pulse" />
        ))}
      </div>
      <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3" aria-hidden>
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-56 rounded-card bg-subtle motion-safe:animate-pulse" />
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
