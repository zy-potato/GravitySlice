import { useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/Button'
import { POST_CATEGORIES } from '@/data/constants'
import {
  AdminApiError,
  type AdminClient,
  type AdminFunnelSummaryView,
  type AdminOpsHealthSnapshot,
} from '../client'
import { RangeSwitch } from '../components/RangeSwitch'

const FUNNEL_RANGES = [
  { key: 7, label: '近 7 天' },
  { key: 14, label: '近 14 天' },
  { key: 30, label: '近 30 天' },
] as const

/** 比率 >100% 说明分子分母口径不同（如分区互动可来自非曝光入口），显示「—」不误导（design-v1.3-4c M-8） */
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

export function OpsFunnelPage({
  client,
  onToast,
}: {
  client: AdminClient
  onToast: (msg: string) => void
}) {
  const [days, setDays] = useState<7 | 14 | 30>(7)
  const [health, setHealth] = useState<AdminOpsHealthSnapshot | null>(null)
  const [funnel, setFunnel] = useState<AdminFunnelSummaryView | null>(null)
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [h, f] = await Promise.all([client.getOpsHealth(), client.getFunnelSummary(days)])
      setHealth(h)
      setFunnel(f)
    } catch (err) {
      onToast(err instanceof AdminApiError ? err.message : '加载运维与漏斗数据失败')
    } finally {
      setLoading(false)
    }
  }, [client, days, onToast])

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
        onToast(err instanceof AdminApiError ? err.message : '加载运维与漏斗数据失败')
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [client, days, onToast])

  return (
    <div className="mx-auto max-w-[920px] space-y-5 p-4 lg:p-6" data-testid="admin-ops-page">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-semibold">运维健康与 R4 脱敏推荐漏斗</h1>
          <p className="mt-0.5 text-xs text-text-secondary">
            实时运行探针与按日聚合匿名漏斗（零坐标、零单用户行为流水）。
          </p>
        </div>
        <Button variant="secondary" onClick={() => void load()} disabled={loading}>
          刷新
        </Button>
      </div>

      {health ? (
        <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-card border border-line bg-surface p-3.5">
            <p className="text-xs text-text-secondary">数据库 / Redis</p>
            <p className="mt-1 text-base font-semibold">
              {health.db.toUpperCase()} / {health.redis.toUpperCase()}
            </p>
          </div>
          <div className="rounded-card border border-line bg-surface p-3.5">
            <p className="text-xs text-text-secondary">对象存储与 CDN</p>
            <p className="mt-1 text-sm font-medium">
              {health.s3Mode} · {health.cdnEnabled ? 'CDN 已开' : '代理模式'}
            </p>
          </div>
          <div className="rounded-card border border-line bg-surface p-3.5">
            <p className="text-xs text-text-secondary">机审 / Sentry / DeepSeek</p>
            <p className="mt-1 text-sm font-medium">
              {health.moderationProvider} · {health.sentryEnabled ? 'Sentry 开' : 'Sentry 关'} ·{' '}
              {health.llmEnabled ? 'LLM 开' : '规则降级'}
            </p>
          </div>
          <div className="rounded-card border border-line bg-surface p-3.5">
            <p className="text-xs text-text-secondary">视频队列 / 实时在线</p>
            <p className="mt-1 text-sm font-medium tnum">
              待转 {health.videoQueue.pendingCount}（{health.videoQueue.workerAlive ? 'Worker 在线' : '未心跳'}）· WS{' '}
              {health.realtime.activeConnections ?? '—'}
            </p>
          </div>
        </section>
      ) : null}

      <section className="rounded-card border border-line bg-surface p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">R4 推荐转化漏斗（曝光 → 点击 → 互动 → 转信号 → 成局）</h2>
          {/* 与数据总览同款区间切换（design-v1.3-4c 低）：选中只铺 subtle 底，强调色不给筛选控件 */}
          <RangeSwitch options={FUNNEL_RANGES} value={days} onChange={setDays} testIdPrefix="admin-funnel-range" />
        </div>

        {funnel ? (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-line text-text-secondary">
                  <th className="py-2 pr-3 font-medium">分组</th>
                  <th className="py-2 pr-3 font-medium">曝光</th>
                  <th className="py-2 pr-3 font-medium">点击（CTR）</th>
                  <th className="py-2 pr-3 font-medium">互动</th>
                  <th className="py-2 pr-3 font-medium">转信号</th>
                  <th className="py-2 font-medium">促成线下局</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line tnum">
                {(
                  [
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
                  ] satisfies FunnelRow[]
                ).map((row) =>
                  row.group ? (
                    <tr key="__by-category" data-testid="admin-funnel-by-category">
                      <th scope="rowgroup" colSpan={6} className="pt-4 pb-1.5 text-left text-xs font-medium text-text-secondary">
                        按分区
                      </th>
                    </tr>
                  ) : (
                  <tr key={row.label}>
                    <td className="py-2.5 pr-3 font-medium text-text">{row.label}</td>
                    <td className="py-2.5 pr-3">{row.data.exposures}</td>
                    <td className="py-2.5 pr-3">
                      {row.data.clicks} ({pct(row.data.ctr)})
                    </td>
                    <td className="py-2.5 pr-3">
                      {row.data.interacts} ({pct(row.data.interactRate)})
                    </td>
                    <td className="py-2.5 pr-3">
                      {row.data.converts} ({pct(row.data.convertRate)})
                    </td>
                    <td className="py-2.5">
                      {row.data.meetups} ({pct(row.data.meetupRate)})
                    </td>
                  </tr>
                  ),
                )}
              </tbody>
            </table>
          </div>
        ) : null}
      </section>
    </div>
  )
}
