import { clsx as cx } from 'clsx'
import { AlertTriangle, Radio } from 'lucide-react'
import { formatCount } from '../../overviewLib'
import {
  AGENT_GRAPH_LABELS,
  AGENT_MODE_LABELS,
  formatSecondsCompact,
  type AgentBreakerView,
  type AgentHealthView,
} from '../../agentLib'
import type { SseConnectionState } from '../../agentClient'

export interface AgentHealthStripProps {
  health: AgentHealthView | null
  breaker: AgentBreakerView | null
  loading: boolean
  sseState: SseConnectionState
  sseEnabled: boolean
  sseError: string | null
  eventCount: number
  onToggleSse: () => void
  onOpenBreaker: () => void
}

/**
 * Agent 健康指标条与方案 B 熔断/SSE 状态栏（Stage 3）：
 * 克制中性卡片 + 1px 分隔线；异常/熔断以文字 + `--danger` 双通道提示（不只靠颜色），
 * 品牌强调色仅用于实时流「已连接」状态点（DESIGN §1.2）。
 */
export function AgentHealthStrip({
  health,
  breaker,
  loading,
  sseState,
  sseEnabled,
  sseError,
  eventCount,
  onToggleSse,
  onOpenBreaker,
}: AgentHealthStripProps) {
  if (!health && loading) {
    return (
      <div
        className="h-28 rounded-card border border-line bg-surface p-4 motion-safe:animate-pulse"
        aria-busy="true"
        data-testid="agent-health-skeleton"
      />
    )
  }

  const breakerTripped = (breaker?.state ?? health?.breakerState) === 'tripped'
  const sseLabel = !sseEnabled
    ? '实时流已暂停'
    : sseState === 'connected'
      ? '实时流已连接'
      : sseState === 'connecting'
        ? '实时流连接中'
        : sseState === 'reconnecting'
          ? '实时流重连中'
          : sseState === 'error'
            ? sseError || '实时流异常'
            : '实时流已断开'

  return (
    <section
      aria-label="Agent 运行健康指标"
      data-testid="agent-health-strip"
      className="space-y-3 rounded-card border border-line bg-surface p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="font-medium text-text">Agent 健康与接管</span>
          {health ? (
            <>
              <span
                data-testid="agent-health-mode"
                className="rounded-full border border-line-strong bg-bg px-2.5 py-0.5 font-medium text-text"
              >
                {AGENT_MODE_LABELS[health.mode]}
                {health.autoHide ? ' · 自动隐藏开' : ' · 自动隐藏关'}
              </span>
              <span
                data-testid="agent-health-covering"
                className={cx(
                  'rounded-full px-2.5 py-0.5 font-medium',
                  health.covering ? 'bg-subtle text-text' : 'border border-danger/40 bg-bg text-danger',
                )}
              >
                {health.covering ? '接管中' : '未接管（回退本地规则）'}
              </span>
              {health.worker.downgraded ? (
                <span className="rounded-full border border-danger/40 bg-bg px-2.5 py-0.5 text-danger">
                  已降级：{health.worker.downgraded}
                </span>
              ) : null}
            </>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="agent-breaker-pill"
            onClick={onOpenBreaker}
            className={cx(
              'focus-ring inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors duration-micro',
              breakerTripped
                ? 'border-danger bg-bg text-danger hover:bg-subtle'
                : 'border-line-strong bg-bg text-text hover:bg-subtle',
            )}
          >
            {breakerTripped ? <AlertTriangle size={14} strokeWidth={1.5} aria-hidden /> : null}
            <span>熔断：{breakerTripped ? '已触发' : '正常'}</span>
            {breaker ? (
              <span className="text-text-secondary tnum">
                {breaker.window.hides}/{breaker.window.maxHides}
              </span>
            ) : null}
          </button>

          <button
            type="button"
            data-testid="agent-sse-toggle"
            aria-pressed={sseEnabled}
            onClick={onToggleSse}
            className="focus-ring inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full border border-line-strong bg-bg px-3 text-xs text-text transition-colors duration-micro hover:bg-subtle"
          >
            <span
              aria-hidden
              className={cx(
                'inline-block h-2 w-2 rounded-full',
                sseEnabled && sseState === 'connected'
                  ? 'bg-accent'
                  : sseState === 'error'
                    ? 'bg-danger'
                    : 'bg-text-secondary/50',
              )}
            />
            <Radio size={14} strokeWidth={1.5} aria-hidden className="text-text-secondary" />
            <span data-testid="agent-sse-status">{sseLabel}</span>
            {eventCount > 0 ? <span className="text-text-secondary tnum">({eventCount})</span> : null}
          </button>
        </div>
      </div>

      {health ? (
        <dl className="grid grid-cols-2 gap-x-4 gap-y-3 border-t border-line pt-3 sm:grid-cols-3 lg:grid-cols-6">
          <MetricCell
            label="待裁决提案"
            value={formatCount(health.queues.pendingProposals)}
            sub={`高优 ${formatCount(health.queues.pendingHighProposals)}`}
            danger={health.queues.pendingHighProposals > 0}
            testId="agent-metric-pending"
          />
          <MetricCell
            label="运行队列"
            value={`${formatCount(health.queues.queuedRuns)} / ${formatCount(health.queues.runningRuns)}`}
            sub={`等人工 ${formatCount(health.queues.waitingHumanRuns)}`}
          />
          <MetricCell
            label="Worker 心跳"
            value={health.heartbeatAlive ? '在线' : '超期'}
            sub={
              health.heartbeatAgeSeconds !== null
                ? `${formatSecondsCompact(health.heartbeatAgeSeconds)}前（限 ${health.thresholds.heartbeatStaleS}s）`
                : '无心跳记录'
            }
            danger={!health.heartbeatAlive && (health.mode === 'propose' || health.mode === 'enforce')}
          />
          <MetricCell
            label="最老未审积压"
            value={
              health.oldestUnauditedLagSeconds !== null
                ? formatSecondsCompact(health.oldestUnauditedLagSeconds)
                : '0s'
            }
            sub={`上限 ${formatSecondsCompact(health.thresholds.maxLagS)}`}
            danger={
              health.oldestUnauditedLagSeconds !== null &&
              health.oldestUnauditedLagSeconds > health.thresholds.maxLagS
            }
          />
          <MetricCell
            label="24h 运行 / 死信"
            value={`${formatCount(health.metrics24h.totalRuns)} / ${formatCount(health.metrics24h.deadLetterRuns)}`}
            sub={`重试 ${formatCount(health.metrics24h.retryRuns)} · 超长放行 ${formatCount(health.metrics24h.overflowAllowRuns)}`}
            danger={health.metrics24h.deadLetterRuns > 0}
          />
          <MetricCell
            label="24h Token"
            value={formatCount(health.tokens24h.total)}
            sub={
              Object.entries(health.tokens24h.byGraph)
                .map(([g, v]) => `${AGENT_GRAPH_LABELS[g] ?? g} ${formatCount(v.runs)}`)
                .join(' · ') || '暂无消耗'
            }
          />
        </dl>
      ) : null}
    </section>
  )
}

function MetricCell({
  label,
  value,
  sub,
  danger,
  testId,
}: {
  label: string
  value: string
  sub: string
  danger?: boolean
  testId?: string
}) {
  return (
    <div className="min-w-0" data-testid={testId}>
      <dt className="text-xs text-text-secondary">{label}</dt>
      <dd className={cx('mt-0.5 text-sm font-semibold tnum', danger ? 'text-danger' : 'text-text')}>{value}</dd>
      <dd className="mt-0.5 truncate text-xs text-text-secondary tnum" title={sub}>
        {sub}
      </dd>
    </div>
  )
}
