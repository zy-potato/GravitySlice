import { useEffect, useState, type ReactNode } from 'react'
import { clsx as cx } from 'clsx'
import { RefreshCw } from 'lucide-react'
import { POST_CATEGORIES } from '@/data/constants'
import {
  AdminApiError,
  type AdminClient,
  type AdminFunnelSummaryView,
  type AdminOpsHealthSnapshot,
} from '../client'
import { AdminPageHeader, AdminRefreshButton } from '../components/AdminPageHeader'
import { RangeSwitch } from '../components/RangeSwitch'
import { formatCount } from '../overviewLib'

const FUNNEL_RANGES = [
  { key: 7, label: '近 7 天' },
  { key: 14, label: '近 14 天' },
  { key: 30, label: '近 30 天' },
] as const

/** 后端比率统一以曝光为分母并封顶 1；此处仍兜底 >100% 显示「—」不误导（design-v1.3-4c M-8） */
function pct(v: number): string {
  if (!Number.isFinite(v) || v > 1) return '—'
  return `${(v * 100).toFixed(1)}%`
}

/** 漏斗按分区的行名：信号转化与碰面事件没有分区，统一记为 none（契约 §9 §3） */
function funnelCategoryLabel(key: string): string {
  if (key === 'none') return '信号与碰面（无分区）'
  return POST_CATEGORIES.find((c) => c.key === key)?.label ?? key
}

type FunnelRow = { label: string; data: AdminFunnelSummaryView['totals']; group?: boolean }

/**
 * 运维健康与推荐漏斗（V1.3-2；V1.3-6b 第④批精修）：
 * 加载 = 骨架；失败 = 内联错误 + 重试（已有数据时保留旧数据，只在上方提示）；表格数字右对齐、千分位、比率另起一行，
 * 手机宽度表格在卡片内横向滚动（首列吸附），页面本身不横向溢出。
 */
export function OpsFunnelPage({
  client,
}: {
  client: AdminClient
  /** 保留签名与 AdminApp 一致；加载失败改为页内错误 + 重试，不再用 toast */
  onToast?: (msg: string) => void
}) {
  const [days, setDays] = useState<7 | 14 | 30>(7)
  const [reloadTick, setReloadTick] = useState(0)
  const [health, setHealth] = useState<AdminOpsHealthSnapshot | null>(null)
  const [funnel, setFunnel] = useState<AdminFunnelSummaryView | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    Promise.all([client.getOpsHealth(), client.getFunnelSummary(days)])
      .then(([h, f]) => {
        if (!alive) return
        setHealth(h)
        setFunnel(f)
      })
      .catch((err) => {
        if (!alive) return
        setError(err instanceof AdminApiError ? err.message : '运维与漏斗数据没加载出来，点重试')
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [client, days, reloadTick])

  function reload(nextDays: 7 | 14 | 30 = days) {
    setLoading(true)
    setError(null)
    if (nextDays === days) setReloadTick((t) => t + 1)
    else setDays(nextDays)
  }

  const stale = loading && (health !== null || funnel !== null)

  return (
    <div className="mx-auto max-w-[1080px] space-y-4 px-4 py-5 lg:space-y-5 lg:px-6 lg:py-6" data-testid="admin-ops-page">
      <AdminPageHeader
        title="运维健康与 R4 脱敏推荐漏斗"
        description="实时运行探针与按日聚合匿名漏斗（零坐标、零单用户行为流水）。"
        actions={
          <AdminRefreshButton
            label="刷新运维与漏斗"
            busy={loading}
            onClick={() => reload()}
            icon={<RefreshCw size={18} strokeWidth={1.5} aria-hidden className={cx(loading && 'motion-safe:animate-spin')} />}
          />
        }
      />

      {error ? (
        <div
          role="alert"
          data-testid="admin-ops-error"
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

      <div className={cx('space-y-4 transition-opacity duration-micro lg:space-y-5', stale && 'opacity-60')} aria-busy={loading}>
        {health ? (
          <section
            aria-labelledby="admin-ops-health-title"
            className="rounded-card border border-line bg-surface p-4"
          >
            <h2 id="admin-ops-health-title" className="text-xs font-medium text-text-secondary">
              运行探针
            </h2>
            <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-4 lg:grid-cols-4">
              <HealthCell label="数据库 / Redis">
                <StatusWord ok={health.db === 'ok'} /> <span className="text-text-secondary">/</span>{' '}
                <StatusWord ok={health.redis === 'ok'} />
              </HealthCell>
              <HealthCell label="对象存储与 CDN">
                {health.s3Mode} · {health.cdnEnabled ? 'CDN 已开' : '代理模式'}
              </HealthCell>
              <HealthCell label="机审 / Sentry / LLM">
                {health.moderationProvider} · {health.sentryEnabled ? 'Sentry 开' : 'Sentry 关'} ·{' '}
                {health.llmEnabled ? 'LLM 开' : '规则降级'}
              </HealthCell>
              <HealthCell label="视频队列 / 实时连接">
                <span className="tnum">待转 {formatCount(health.videoQueue.pendingCount)}</span>
                {health.videoQueue.workerAlive ? (
                  ' · Worker 在线'
                ) : (
                  <span className="text-danger"> · Worker 未心跳</span>
                )}
                <span className="tnum"> · WS {formatCount(health.realtime.activeConnections)}</span>
              </HealthCell>
            </dl>
          </section>
        ) : loading && !error ? (
          <div className="h-32 rounded-card bg-subtle motion-safe:animate-pulse lg:h-24" aria-hidden />
        ) : null}

        <section className="rounded-card border border-line bg-surface" aria-labelledby="admin-funnel-title">
          <div className="flex flex-wrap items-center justify-between gap-3 p-4 pb-3">
            <div className="min-w-0">
              <h2 id="admin-funnel-title" className="text-sm font-semibold">
                R4 推荐转化漏斗
              </h2>
              <p className="mt-0.5 text-xs text-text-secondary">曝光 → 点击 → 互动 → 转信号 → 成局，数字下方是相对上一步的转化率</p>
            </div>
            {/* 与数据总览同款区间切换（design-v1.3-4c 低）：选中只铺 subtle 底，强调色不给筛选控件 */}
            <RangeSwitch options={FUNNEL_RANGES} value={days} onChange={(d) => reload(d)} testIdPrefix="admin-funnel-range" />
          </div>

          {funnel ? (
            <FunnelTable funnel={funnel} />
          ) : loading && !error ? (
            <div className="space-y-2 px-4 pb-4" aria-busy="true">
              <p className="sr-only" role="status">
                正在加载漏斗
              </p>
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="h-10 rounded-card bg-subtle motion-safe:animate-pulse" aria-hidden />
              ))}
            </div>
          ) : (
            <p className="px-4 pb-4 text-xs text-text-secondary">漏斗数据暂时读不到，点上方重试。</p>
          )}
        </section>
      </div>
    </div>
  )
}

function HealthCell({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-text-secondary">{label}</dt>
      <dd className="mt-1 text-sm font-medium [overflow-wrap:anywhere] text-text">{children}</dd>
    </div>
  )
}

/** 探针状态：正常 / 异常用文字说，异常再加危险色（不只靠颜色） */
function StatusWord({ ok }: { ok: boolean }) {
  return <span className={ok ? 'text-text' : 'text-danger'}>{ok ? '正常' : '异常'}</span>
}

function FunnelTable({ funnel }: { funnel: AdminFunnelSummaryView }) {
  const rows: FunnelRow[] = [
    { label: '全量汇总', data: funnel.totals },
    { label: '个性化开启', data: funnel.byPersonalize.enabled },
    { label: '个性化关闭', data: funnel.byPersonalize.disabled },
    ...(funnel.byCategory && funnel.byCategory.length > 0
      ? [
          { label: '按分区', data: funnel.totals, group: true },
          ...[...funnel.byCategory]
            .sort(
              (a, b) =>
                (POST_CATEGORIES.find((c) => c.key === a.category)?.order ?? 99) -
                (POST_CATEGORIES.find((c) => c.key === b.category)?.order ?? 99),
            )
            .map((row) => ({ label: funnelCategoryLabel(row.category), data: row })),
        ]
      : []),
  ]
  const headCell = 'py-2 pr-4 text-right font-medium whitespace-nowrap'
  return (
    // 可横向滚动的区域要能被键盘聚焦后用方向键滚动（design-v1.3-6b 中）；焦点环用内收 outline，画在表格内容之上、不被卡片边裁掉
    <div
      tabIndex={0}
      role="region"
      aria-label="漏斗明细表，可横向滚动"
      className="overflow-x-auto rounded-b-card border-t border-line focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring"
    >
      <table className="w-full min-w-[600px] text-xs">
        <caption className="px-4 py-2 text-left text-xs text-text-secondary">
          口径：括号内百分比均以「曝光」为分母（点击率、互动率、转信号率、促成线下局率），同列可横向对比；个别数据异常超 100% 时显示「—」。
        </caption>
        <thead>
          <tr className="border-b border-line text-text-secondary">
            <th scope="col" className="sticky left-0 bg-surface py-2 pr-4 pl-4 text-left font-medium">
              分组
            </th>
            <th scope="col" className={headCell}>曝光</th>
            <th scope="col" className={headCell}>点击</th>
            <th scope="col" className={headCell}>互动</th>
            <th scope="col" className={headCell}>转信号</th>
            <th scope="col" className={cx(headCell, 'pr-4')}>促成线下局</th>
          </tr>
        </thead>
        <tbody className="tnum">
          {rows.map((row) =>
            row.group ? (
              <tr key="__by-category" data-testid="admin-funnel-by-category" className="border-t border-line">
                <th
                  scope="rowgroup"
                  colSpan={6}
                  className="sticky left-0 bg-surface pt-4 pb-1.5 pl-4 text-left text-xs font-medium text-text-secondary"
                >
                  按分区
                </th>
              </tr>
            ) : (
              <tr key={row.label} className="border-t border-line first:border-t-0">
                <th scope="row" className="sticky left-0 bg-surface py-2.5 pr-4 pl-4 text-left align-top font-medium whitespace-nowrap text-text">
                  {row.label}
                </th>
                <NumCell value={row.data.exposures} />
                <NumCell value={row.data.clicks} rate={pct(row.data.ctr)} />
                <NumCell value={row.data.interacts} rate={pct(row.data.interactRate)} />
                <NumCell value={row.data.converts} rate={pct(row.data.convertRate)} />
                <NumCell value={row.data.meetups} rate={pct(row.data.meetupRate)} />
              </tr>
            ),
          )}
        </tbody>
      </table>
    </div>
  )
}

function NumCell({ value, rate }: { value: number; rate?: string }) {
  return (
    <td className="py-2.5 pr-4 text-right align-top whitespace-nowrap">
      <span className="font-medium text-text">{formatCount(value)}</span>
      {rate ? <span className="block text-text-secondary">{rate}</span> : null}
    </td>
  )
}
