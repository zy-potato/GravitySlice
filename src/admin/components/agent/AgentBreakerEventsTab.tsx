import { useState } from 'react'
import { clsx as cx } from 'clsx'
import { AlertTriangle, Pause, Play, Radio, RotateCcw, Trash2 } from 'lucide-react'
import { Button } from '@/components/Button'
import { AdminApiError } from '../../client'
import type { AgentAdminClient, SseConnectionState } from '../../agentClient'
import {
  AGENT_EVENT_STATUS_LABELS,
  AGENT_GRAPH_LABELS,
  AGENT_ROUTE_LABELS,
  AGENT_SSE_STATE_LABELS,
  MAX_AGENT_DECISION_NOTE_LEN,
  formatDurationMs,
  validateOptionalNote,
  type AgentBreakerView,
  type AgentGraph,
  type SafeAgentSseEvent,
} from '../../agentLib'
import { formatAdminTime, shortId } from '../../lib'
import { formatCount } from '../../overviewLib'
import { ConfirmDialog } from '../ConfirmDialog'

export interface AgentBreakerEventsTabProps {
  client: AgentAdminClient
  breaker: AgentBreakerView | null
  breakerLoading: boolean
  sseState: SseConnectionState
  sseEnabled: boolean
  sseError: string | null
  sseGraphFilter: 'all' | AgentGraph
  events: Array<SafeAgentSseEvent & { _key?: number }>
  onSseGraphChange: (graph: 'all' | AgentGraph) => void
  onToggleSse: () => void
  onClearEvents: () => void
  onInspectRun: (runId: string) => void
  onRefreshBreaker: () => Promise<void>
  onToast: (msg: string) => void
}

const BREAKER_EVENT_LABELS: Readonly<Record<'hide' | 'trip' | 'reset', string>> = Object.freeze({
  hide: '方案 B 暂隐',
  trip: '触发熔断',
  reset: '人工复位',
})

const SSE_GRAPH_FILTERS: ReadonlyArray<{ key: 'all' | AgentGraph; label: string }> = [
  { key: 'all', label: '全部事件' },
  { key: 'audit', label: '内容审单' },
  { key: 'brief', label: '运营简报' },
  { key: 'ask', label: '运维问答' },
]

/**
 * 方案 B 自动隐藏熔断状态/复位与 SSE 实时事件流面板（Stage 3）：
 * - 熔断复位受 PG 事务级咨询锁保护，未熔断时禁用且妥善处理 409 冲突；
 * - SSE 通过 `fetch` ReadableStream + `X-GS-Admin-Token` 头接收白名单投影事件（零正文/PII/坐标）。
 */
export function AgentBreakerEventsTab({
  client,
  breaker,
  breakerLoading,
  sseState,
  sseEnabled,
  sseError,
  sseGraphFilter,
  events,
  onSseGraphChange,
  onToggleSse,
  onClearEvents,
  onInspectRun,
  onRefreshBreaker,
  onToast,
}: AgentBreakerEventsTabProps) {
  const [resetNote, setResetNote] = useState('')
  const [noteError, setNoteError] = useState<string | null>(null)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [resetting, setResetting] = useState(false)

  const tripped = breaker?.state === 'tripped'
  const noteLen = [...resetNote.trim()].length

  function requestReset() {
    const checked = validateOptionalNote(resetNote)
    if (!checked.ok) {
      setNoteError(checked.error)
      return
    }
    setNoteError(null)
    setConfirmOpen(true)
  }

  async function executeReset() {
    if (resetting) return
    const checked = validateOptionalNote(resetNote)
    if (!checked.ok) {
      setNoteError(checked.error)
      setConfirmOpen(false)
      return
    }
    setResetting(true)
    try {
      await client.resetBreaker(checked.value)
      setConfirmOpen(false)
      setResetNote('')
      onToast('方案 B 熔断器已手动复位，窗口计数已重新起算')
      await onRefreshBreaker()
    } catch (err) {
      setConfirmOpen(false)
      if (err instanceof AdminApiError && err.status === 409) {
        onToast('熔断器当前已处于正常状态，无需重复复位')
        await onRefreshBreaker()
      } else {
        onToast(err instanceof AdminApiError ? err.message : '复位熔断器失败')
      }
    } finally {
      setResetting(false)
    }
  }

  return (
    <div className="grid gap-4 lg:grid-cols-2" data-testid="agent-breaker-events-tab">
      {/* 左侧：方案 B 熔断器状态与手动复位 */}
      <section
        aria-labelledby="agent-breaker-heading"
        data-testid="agent-breaker-section"
        className="space-y-4 rounded-card border border-line bg-surface p-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertTriangle
              size={18}
              strokeWidth={1.5}
              aria-hidden
              className={tripped ? 'text-danger' : 'text-text-secondary'}
            />
            <h2 id="agent-breaker-heading" className="text-base font-semibold text-text">
              方案 B 自动隐藏熔断器
            </h2>
          </div>
          {breaker ? (
            <span
              data-testid="agent-breaker-state-badge"
              className={cx(
                'rounded-full px-2.5 py-0.5 text-xs font-medium',
                tripped
                  ? 'border border-danger bg-bg text-danger'
                  : 'border border-line-strong bg-bg text-text',
              )}
            >
              {tripped ? '已熔断（暂停自动隐藏）' : '正常运行（闭合）'}
            </span>
          ) : null}
        </div>

        <p className="text-xs text-text-secondary">
          近 10 分钟内自动隐藏达到上限或占比超阈值时自动熔断，熔断期间高危内容仍建高优提案但不自动隐藏；确认原因后可人工复位。
        </p>

        {breakerLoading && !breaker ? (
          <div className="h-28 rounded-card bg-subtle motion-safe:animate-pulse" aria-busy="true" />
        ) : breaker ? (
          <>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-3 rounded-card border border-line bg-bg p-3.5 text-xs tnum">
              <div className="min-w-0">
                <dt className="text-text-secondary">窗口内暂隐 / 上限</dt>
                <dd className={cx('mt-0.5 text-sm font-semibold', tripped ? 'text-danger' : 'text-text')}>
                  {formatCount(breaker.window.hides)} / {formatCount(breaker.window.maxHides)}
                </dd>
                <dd className="text-text-secondary">滑动窗口 {breaker.window.windowMinutes} 分钟</dd>
              </div>
              <div className="min-w-0">
                <dt className="text-text-secondary">窗口内新发公域内容</dt>
                <dd className="mt-0.5 text-sm font-semibold text-text">
                  {formatCount(breaker.window.published)}
                </dd>
                <dd className="text-text-secondary">
                  比例阈值 {Math.round(breaker.window.maxRatio * 100)}%（满 {breaker.window.minPublishedForRatio} 条生效）
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="text-text-secondary">最近触发熔断</dt>
                <dd className="mt-0.5 text-text">{formatAdminTime(breaker.lastTripAt)}</dd>
              </div>
              <div className="min-w-0">
                <dt className="text-text-secondary">最近人工复位</dt>
                <dd className="mt-0.5 text-text [overflow-wrap:anywhere]">
                  {formatAdminTime(breaker.lastResetAt)}
                  {breaker.lastResetBy ? ` · ${breaker.lastResetBy}` : ''}
                </dd>
              </div>
            </dl>

            {/* 手动复位操作区 */}
            <div className="space-y-2.5 rounded-card border border-line bg-bg p-3.5">
              <div className="flex items-center justify-between text-xs text-text-secondary">
                <label htmlFor="agent-breaker-reset-note">复位审计备注（可选）</label>
                <span className={cx('tnum', noteLen > MAX_AGENT_DECISION_NOTE_LEN && 'text-danger')}>
                  {noteLen}/{MAX_AGENT_DECISION_NOTE_LEN}
                </span>
              </div>
              <input
                id="agent-breaker-reset-note"
                data-testid="agent-breaker-reset-note"
                type="text"
                disabled={!tripped || resetting}
                aria-invalid={Boolean(noteError)}
                value={resetNote}
                onChange={(e) => {
                  setResetNote(e.target.value)
                  if (noteError) setNoteError(null)
                }}
                placeholder={tripped ? '记录排查结论，复位后将写入审计日志' : '当前未触发熔断，无需复位'}
                className="focus-ring h-11 w-full rounded-card border border-line bg-surface px-3 text-base text-text disabled:opacity-50"
              />
              {noteError ? (
                <p role="alert" className="text-xs text-danger">
                  {noteError}
                </p>
              ) : null}
              <Button
                variant={tripped ? 'primary' : 'secondary'}
                data-testid="agent-breaker-reset-btn"
                disabled={!tripped || resetting}
                onClick={requestReset}
                className="w-full"
              >
                <RotateCcw size={16} strokeWidth={1.5} aria-hidden />
                <span>{tripped ? '手动复位熔断器' : '当前无需复位'}</span>
              </Button>
            </div>

            {/* 最近熔断事件 */}
            <div className="space-y-2">
              <h3 className="text-xs font-medium text-text-secondary tnum">
                最近熔断日志（{breaker.recentEvents.length}）
              </h3>
              {breaker.recentEvents.length === 0 ? (
                <p className="rounded-card bg-subtle px-3 py-2.5 text-xs text-text-secondary">暂无熔断或暂隐事件。</p>
              ) : (
                <ul
                  data-testid="agent-breaker-events-list"
                  className="max-h-60 divide-y divide-line overflow-y-auto rounded-card border border-line bg-bg text-xs"
                >
                  {breaker.recentEvents.map((ev) => (
                    <li key={ev.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-1">
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <span
                          className={cx(
                            'rounded-full px-2 py-0.5 font-medium',
                            ev.kind === 'trip'
                              ? 'border border-danger/40 bg-surface text-danger'
                              : 'bg-subtle text-text',
                          )}
                        >
                          {BREAKER_EVENT_LABELS[ev.kind]}
                        </span>
                        <span className="text-text-secondary [overflow-wrap:anywhere]">{ev.actor}</span>
                        {ev.runId ? (
                          <button
                            type="button"
                            onClick={() => onInspectRun(ev.runId!)}
                            className="focus-ring -mx-2 inline-flex min-h-11 cursor-pointer items-center rounded-card px-2 text-text underline underline-offset-2 tnum hover:bg-subtle"
                          >
                            {shortId(ev.runId)}
                          </button>
                        ) : null}
                      </div>
                      <span className="text-text-secondary tnum">{formatAdminTime(ev.createdAt)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </>
        ) : null}
      </section>

      {/* 右侧：SSE 实时事件流 */}
      <section
        aria-labelledby="agent-sse-feed-heading"
        data-testid="agent-sse-feed-section"
        className="flex flex-col space-y-3 rounded-card border border-line bg-surface p-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Radio size={18} strokeWidth={1.5} aria-hidden className="text-text-secondary" />
            <h2 id="agent-sse-feed-heading" className="text-base font-semibold text-text">
              SSE 实时事件流
            </h2>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              aria-pressed={sseEnabled}
              data-testid="agent-sse-feed-toggle"
              onClick={onToggleSse}
              className="focus-ring inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-card border border-line bg-bg px-3 text-xs font-medium text-text hover:bg-subtle"
            >
              {sseEnabled ? <Pause size={14} strokeWidth={1.5} aria-hidden /> : <Play size={14} strokeWidth={1.5} aria-hidden />}
              <span>{sseEnabled ? '暂停订阅' : '恢复订阅'}</span>
            </button>
            <button
              type="button"
              data-testid="agent-sse-feed-clear"
              onClick={onClearEvents}
              disabled={events.length === 0}
              aria-label="清空事件列表"
              className="focus-ring inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-card border border-line bg-bg text-text-secondary hover:bg-subtle hover:text-text disabled:opacity-40"
            >
              <Trash2 size={16} strokeWidth={1.5} aria-hidden />
            </button>
          </div>
        </div>

        <p className="text-xs text-text-secondary">
          仅接收经请求头鉴权与白名单脱敏的运行步骤状态，不含任何内容原文、个人资料或坐标信息。
        </p>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="实时事件图筛选">
            {SSE_GRAPH_FILTERS.map((f) => (
              <button
                key={f.key}
                type="button"
                aria-pressed={sseGraphFilter === f.key}
                data-testid={`agent-sse-graph-${f.key}`}
                onClick={() => onSseGraphChange(f.key)}
                className={cx(
                  'focus-ring inline-flex min-h-11 cursor-pointer items-center rounded-full px-3 text-xs transition-colors duration-micro',
                  sseGraphFilter === f.key
                    ? 'border border-line-strong bg-bg font-medium text-text'
                    : 'bg-subtle text-text-secondary hover:text-text',
                )}
              >
                {f.label}
              </button>
            ))}
          </div>
          <span className="text-xs text-text-secondary [overflow-wrap:anywhere]">
            状态：{!sseEnabled ? '已暂停' : sseError || AGENT_SSE_STATE_LABELS[sseState]}
          </span>
        </div>

        {events.length === 0 ? (
          <div
            data-testid="agent-sse-feed-empty"
            className="flex flex-1 flex-col items-center justify-center rounded-card border border-line bg-bg px-4 py-10 text-center text-xs text-text-secondary"
          >
            <p className="text-sm text-text">等待实时运行事件…</p>
            <p className="mt-1">触发简报、问答或有新内容进入审单流水线时，步骤事件会在此实时滚动出现。</p>
          </div>
        ) : (
          <ul
            data-testid="agent-sse-feed-list"
            className="max-h-[420px] divide-y divide-line overflow-y-auto rounded-card border border-line bg-bg text-xs"
          >
            {events.map((ev) => (
              <li
                key={ev._key ?? `${ev.runId}-${ev.seq}-${ev.ts}`}
                data-testid="agent-sse-event-item"
                className="space-y-0.5 px-3 py-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 tnum">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {ev.graph ? (
                      <span className="rounded-full border border-line-strong bg-surface px-2 py-0.5 font-medium text-text">
                        {AGENT_GRAPH_LABELS[ev.graph] ?? ev.graph}
                      </span>
                    ) : null}
                    <span
                      className={cx(
                        'rounded-full px-2 py-0.5 font-medium',
                        ev.status === 'dead_letter' || ev.status === 'dead_letter_failed'
                          ? 'border border-danger/40 bg-surface text-danger'
                          : 'bg-subtle text-text',
                      )}
                    >
                      {AGENT_EVENT_STATUS_LABELS[ev.status]}
                    </span>
                    <span className="font-medium text-text [overflow-wrap:anywhere]">
                      #{ev.seq} {ev.node}
                    </span>
                    {ev.route ? (
                      <span className="text-text-secondary">→ {AGENT_ROUTE_LABELS[ev.route] ?? ev.route}</span>
                    ) : null}
                  </div>
                  <span className="text-text-secondary">{formatDurationMs(ev.ms)}</span>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-text-secondary tnum">
                  <button
                    type="button"
                    onClick={() => onInspectRun(ev.runId)}
                    className="focus-ring -mx-2 inline-flex min-h-11 cursor-pointer items-center rounded-card px-2 text-text underline underline-offset-2 hover:bg-subtle"
                  >
                    运行 {shortId(ev.runId)}
                  </button>
                  <span>{formatAdminTime(ev.ts)}</span>
                </div>
                {ev.error ? <p className="text-danger [overflow-wrap:anywhere]">错误：{ev.error}</p> : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      <ConfirmDialog
        open={confirmOpen}
        title="确认手动复位方案 B 熔断器？"
        description={
          <p>
            复位后将立即恢复高危内容自动暂隐能力，并重新起算 10 分钟窗口计数，本次复位会记入后台审计日志。
          </p>
        }
        confirmLabel="确认复位"
        danger={false}
        busy={resetting}
        onConfirm={() => void executeReset()}
        onCancel={() => setConfirmOpen(false)}
      />
    </div>
  )
}
