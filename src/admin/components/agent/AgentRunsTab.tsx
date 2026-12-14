import { useCallback, useEffect, useRef, useState } from 'react'
import { clsx as cx } from 'clsx'
import { ChevronRight, Download, GitCommitHorizontal } from 'lucide-react'
import { Button } from '@/components/Button'
import { AdminApiError, readSessionAdminToken } from '../../client'
import type { AgentAdminClient } from '../../agentClient'
import {
  AGENT_GRAPH_LABELS,
  AGENT_PROPOSAL_KIND_LABELS,
  AGENT_PROPOSAL_STATUS_LABELS,
  AGENT_ROUTE_LABELS,
  AGENT_RUN_STATUS_LABELS,
  AGENT_TARGET_TYPE_LABELS,
  extractVerifiedRunOutput,
  formatDurationMs,
  stripDraftFields,
  sumRunTokens,
  type AgentFinalRoute,
  type AgentGraph,
  type AgentRunDetail,
  type AgentRunStatus,
  type AgentRunSummary,
} from '../../agentLib'
import { formatAdminTime, sanitizeAdminDisplayText, shortId } from '../../lib'
import { formatCount } from '../../overviewLib'
import { EmptyState, ListSkeleton } from '../AdminStates'
import { DetailPanel } from '../DetailPanel'

export interface AgentRunsTabProps {
  client: AgentAdminClient
  refreshToken: number
  selectedRunId: string | null
  onSelectRun: (runId: string | null) => void
  onToast: (msg: string) => void
}

const GRAPH_FILTERS: ReadonlyArray<{ key: 'all' | AgentGraph; label: string }> = [
  { key: 'all', label: '全部图' },
  { key: 'audit', label: '内容审单' },
  { key: 'brief', label: '运营简报' },
  { key: 'ask', label: '运维问答' },
]

const RUN_STATUS_FILTERS: ReadonlyArray<{ key: 'all' | AgentRunStatus; label: string }> = [
  { key: 'all', label: '全部状态' },
  { key: 'queued', label: '排队中' },
  { key: 'running', label: '执行中' },
  { key: 'waiting_human', label: '待人工' },
  { key: 'done', label: '已完成' },
  { key: 'failed', label: '已失败' },
]

const ROUTE_FILTERS: ReadonlyArray<{ key: 'all' | AgentFinalRoute; label: string }> = [
  { key: 'all', label: '全部路由' },
  { key: 'allow', label: '放行' },
  { key: 'escalate', label: '转人工' },
  { key: 'high_risk', label: '高危拦截' },
  { key: 'skipped', label: '已跳过' },
]

/**
 * Agent 运行列表（键集分页）、步骤轨迹与 JSONL 录制导出面板（Stage 3）：
 * - 严格剥离任何中间未核对 `draft` 字段；
 * - 录制下载使用 `X-GS-Admin-Token` 头 fetch → Blob 触发下载并立即 revokeObjectURL（绝不在 URL 传口令）。
 */
export function AgentRunsTab({
  client,
  refreshToken,
  selectedRunId,
  onSelectRun,
  onToast,
}: AgentRunsTabProps) {
  const [graphFilter, setGraphFilter] = useState<'all' | AgentGraph>('all')
  const [statusFilter, setStatusFilter] = useState<'all' | AgentRunStatus>('all')
  const [routeFilter, setRouteFilter] = useState<'all' | AgentFinalRoute>('all')
  const [onlyFailed, setOnlyFailed] = useState(false)
  const [onlyOverflowAllow, setOnlyOverflowAllow] = useState(false)

  const [items, setItems] = useState<AgentRunSummary[]>([])
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const [detail, setDetail] = useState<AgentRunDetail | null>(null)
  const [detailError, setDetailError] = useState<{ runId: string; message: string } | null>(null)
  const [detailRetryTick, setDetailRetryTick] = useState(0)
  const [downloadingId, setDownloadingId] = useState<string | null>(null)

  const reqSeqRef = useRef(0)

  function handleGraphFilterChange(next: 'all' | AgentGraph) {
    if (next === graphFilter) return
    setNextCursor(null)
    setLoading(true)
    setError(null)
    setGraphFilter(next)
  }

  function handleStatusFilterChange(next: 'all' | AgentRunStatus) {
    if (next === statusFilter) return
    setNextCursor(null)
    setLoading(true)
    setError(null)
    setStatusFilter(next)
  }

  function handleRouteFilterChange(next: 'all' | AgentFinalRoute) {
    if (next === routeFilter) return
    setNextCursor(null)
    setLoading(true)
    setError(null)
    setRouteFilter(next)
  }

  function toggleFailedFilter() {
    setNextCursor(null)
    setLoading(true)
    setError(null)
    setOnlyFailed((v) => !v)
  }

  function toggleOverflowFilter() {
    setNextCursor(null)
    setLoading(true)
    setError(null)
    setOnlyOverflowAllow((v) => !v)
  }

  const loadList = useCallback(
    async (opts: { cursor?: string | null; append?: boolean } = {}) => {
      const seq = ++reqSeqRef.current
      if (opts.append) setLoadingMore(true)
      else {
        setLoading(true)
        setError(null)
      }
      try {
        const res = await client.listRuns({
          graph: graphFilter,
          status: statusFilter,
          finalRoute: routeFilter,
          failed: onlyFailed,
          overflowAllow: onlyOverflowAllow,
          cursor: opts.cursor ?? null,
          limit: 20,
        })
        if (seq !== reqSeqRef.current) return
        setItems((prev) => (opts.append ? [...prev, ...res.items] : res.items))
        setNextCursor(res.nextCursor)
      } catch (err) {
        if (seq !== reqSeqRef.current) return
        const msg = err instanceof AdminApiError ? err.message : '加载运行列表失败'
        if (opts.append) onToast(msg)
        else setError(msg)
      } finally {
        if (seq === reqSeqRef.current) {
          setLoading(false)
          setLoadingMore(false)
        }
      }
    },
    [client, graphFilter, statusFilter, routeFilter, onlyFailed, onlyOverflowAllow, onToast],
  )

  useEffect(() => {
    const seq = ++reqSeqRef.current
    client
      .listRuns({
        graph: graphFilter,
        status: statusFilter,
        finalRoute: routeFilter,
        failed: onlyFailed,
        overflowAllow: onlyOverflowAllow,
        cursor: null,
        limit: 20,
      })
      .then((res) => {
        if (seq !== reqSeqRef.current) return
        setItems(res.items)
        setNextCursor(res.nextCursor)
        setError(null)
      })
      .catch((err) => {
        if (seq !== reqSeqRef.current) return
        setError(err instanceof AdminApiError ? err.message : '加载运行列表失败')
      })
      .finally(() => {
        if (seq === reqSeqRef.current) {
          setLoading(false)
          setLoadingMore(false)
        }
      })
  }, [client, graphFilter, statusFilter, routeFilter, onlyFailed, onlyOverflowAllow, refreshToken])

  useEffect(() => {
    if (!selectedRunId) return
    let alive = true
    client
      .getRunDetail(selectedRunId)
      .then((res) => {
        if (alive) {
          setDetail(res)
          setDetailError(null)
        }
      })
      .catch((err) => {
        if (alive) {
          setDetailError({
            runId: selectedRunId,
            message: err instanceof AdminApiError ? err.message : '加载运行详情失败',
          })
        }
      })
    return () => {
      alive = false
    }
  }, [client, selectedRunId, refreshToken, detailRetryTick])

  async function handleDownloadRecording(runId: string) {
    if (downloadingId) return
    setDownloadingId(runId)
    try {
      const { blob, filename } = await client.fetchRunRecording(runId)
      const url = URL.createObjectURL(blob)
      try {
        const a = document.createElement('a')
        a.href = url
        a.download = filename
        a.rel = 'noopener'
        document.body.appendChild(a)
        a.click()
        a.remove()
      } finally {
        window.setTimeout(() => URL.revokeObjectURL(url), 1000)
      }
      onToast(`已开始下载 ${filename}`)
    } catch (err) {
      onToast(err instanceof AdminApiError ? err.message : '录制下载失败')
    } finally {
      setDownloadingId(null)
    }
  }

  const secretToken = readSessionAdminToken()
  const activeDetail = selectedRunId && detail?.id === selectedRunId ? detail : null
  const activeDetailError = selectedRunId && detailError?.runId === selectedRunId ? detailError.message : null
  const isDetailLoading = selectedRunId !== null && activeDetail === null && activeDetailError === null

  return (
    <div className="flex flex-col gap-4 lg:flex-row lg:items-start" data-testid="agent-runs-tab">
      <div className="min-w-0 flex-1 space-y-4">
        {/* 筛选条 */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="按图类型筛选">
            {GRAPH_FILTERS.map((f) => (
              <button
                key={f.key}
                type="button"
                aria-pressed={graphFilter === f.key}
                data-testid={`agent-runs-graph-${f.key}`}
                onClick={() => handleGraphFilterChange(f.key)}
                className={cx(
                  'focus-ring inline-flex min-h-11 cursor-pointer items-center rounded-full px-3.5 text-xs transition-colors duration-micro',
                  graphFilter === f.key
                    ? 'border border-line-strong bg-surface font-medium text-text'
                    : 'bg-subtle text-text-secondary hover:text-text',
                )}
              >
                {f.label}
              </button>
            ))}
          </div>

          <select
            aria-label="按运行状态筛选"
            data-testid="agent-runs-status-filter"
            value={statusFilter}
            onChange={(e) => handleStatusFilterChange(e.target.value as 'all' | AgentRunStatus)}
            className="focus-ring min-h-11 rounded-card border border-line bg-surface px-3 text-base text-text sm:text-xs"
          >
            {RUN_STATUS_FILTERS.map((f) => (
              <option key={f.key} value={f.key}>
                {f.label}
              </option>
            ))}
          </select>

          <select
            aria-label="按最终路由筛选"
            data-testid="agent-runs-route-filter"
            value={routeFilter}
            onChange={(e) => handleRouteFilterChange(e.target.value as 'all' | AgentFinalRoute)}
            className="focus-ring min-h-11 rounded-card border border-line bg-surface px-3 text-base text-text sm:text-xs"
          >
            {ROUTE_FILTERS.map((f) => (
              <option key={f.key} value={f.key}>
                {f.label}
              </option>
            ))}
          </select>

          <button
            type="button"
            aria-pressed={onlyFailed}
            data-testid="agent-runs-failed-toggle"
            onClick={toggleFailedFilter}
            className={cx(
              'focus-ring inline-flex min-h-11 cursor-pointer items-center rounded-full px-3.5 text-xs transition-colors duration-micro',
              onlyFailed
                ? 'border border-line-strong bg-surface font-medium text-text'
                : 'bg-subtle text-text-secondary hover:text-text',
            )}
          >
            仅异常/降级
          </button>

          <button
            type="button"
            aria-pressed={onlyOverflowAllow}
            data-testid="agent-runs-overflow-toggle"
            onClick={toggleOverflowFilter}
            className={cx(
              'focus-ring inline-flex min-h-11 cursor-pointer items-center rounded-full px-3.5 text-xs transition-colors duration-micro',
              onlyOverflowAllow
                ? 'border border-line-strong bg-surface font-medium text-text'
                : 'bg-subtle text-text-secondary hover:text-text',
            )}
          >
            超长截断放行
          </button>
        </div>

        {error ? (
          <div role="alert" className="flex items-center justify-between gap-3 rounded-card border border-line bg-surface px-4 py-3 text-sm">
            <span className="text-danger">{error}</span>
            <Button variant="secondary" onClick={() => void loadList()}>
              重试
            </Button>
          </div>
        ) : loading ? (
          <ListSkeleton label="正在加载 Agent 运行列表…" rows={5} />
        ) : items.length === 0 ? (
          <EmptyState
            testId="agent-runs-empty"
            icon={<GitCommitHorizontal size={20} strokeWidth={1.5} aria-hidden />}
            title="没有符合条件的运行记录"
            hint="调整上方筛选条件，或在「简报与问答」中发起新的运行。"
          />
        ) : (
          <>
            <ul
              data-testid="agent-runs-list"
              className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface"
            >
              {items.map((run) => {
                const active = selectedRunId === run.id
                const totalTokens = sumRunTokens(run.tokens)
                return (
                  <li key={run.id}>
                    <button
                      type="button"
                      aria-current={active ? 'true' : undefined}
                      data-testid={`agent-run-row-${run.id}`}
                      onClick={() => onSelectRun(run.id)}
                      className={cx(
                        'focus-ring-inset flex min-h-11 w-full cursor-pointer items-center justify-between gap-3 px-4 py-3 text-left transition-colors duration-micro',
                        active ? 'bg-subtle' : 'hover:bg-subtle/60',
                      )}
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5 text-xs">
                          <span className="rounded-full border border-line-strong bg-bg px-2 py-0.5 font-medium text-text">
                            {AGENT_GRAPH_LABELS[run.graph] ?? run.graph}
                          </span>
                          <span
                            className={cx(
                              'rounded-full px-2 py-0.5 font-medium',
                              run.status === 'failed'
                                ? 'border border-danger/40 bg-bg text-danger'
                                : 'bg-subtle text-text',
                            )}
                          >
                            {AGENT_RUN_STATUS_LABELS[run.status]}
                          </span>
                          {run.finalRoute ? (
                            <span className="text-text-secondary">
                              {AGENT_ROUTE_LABELS[run.finalRoute] ?? run.finalRoute}
                            </span>
                          ) : null}
                          {run.failed ? (
                            <span className="rounded-full border border-danger/40 bg-bg px-2 py-0.5 text-danger">
                              含模型失败
                            </span>
                          ) : null}
                          <span className="font-medium text-text tnum">{shortId(run.id)}</span>
                        </div>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-text-secondary tnum">
                          <span>节点 {run.currentNode}</span>
                          <span>步数 {run.stepCount}</span>
                          <span>尝试 {run.attempts}</span>
                          {run.targetType && run.targetId ? (
                            <span>
                              {AGENT_TARGET_TYPE_LABELS[run.targetType] ?? run.targetType} {shortId(run.targetId)}
                            </span>
                          ) : null}
                          {totalTokens > 0 ? <span>Token {formatCount(totalTokens)}</span> : null}
                          <span>{formatAdminTime(run.createdAt)}</span>
                        </div>
                      </div>
                      <ChevronRight size={18} strokeWidth={1.5} aria-hidden className="shrink-0 text-text-secondary" />
                    </button>
                  </li>
                )
              })}
            </ul>

            {nextCursor && !loading ? (
              <div className="flex justify-center">
                <Button
                  variant="secondary"
                  data-testid="agent-runs-load-more"
                  disabled={loadingMore || loading}
                  onClick={() => void loadList({ cursor: nextCursor, append: true })}
                >
                  {loadingMore ? '加载中…' : '加载更多运行'}
                </Button>
              </div>
            ) : null}
          </>
        )}
      </div>

      {/* 运行详情与步骤轨迹面板 */}
      <DetailPanel
        open={selectedRunId !== null}
        title="运行详情与步骤轨迹"
        testId="agent-run-detail-panel"
        onClose={() => {
          setDetailError(null)
          onSelectRun(null)
        }}
      >
        {isDetailLoading ? (
          <div className="space-y-3" aria-busy="true">
            <div className="h-6 w-40 rounded-card bg-subtle motion-safe:animate-pulse" />
            <div className="h-28 rounded-card bg-subtle motion-safe:animate-pulse" />
            <div className="h-32 rounded-card bg-subtle motion-safe:animate-pulse" />
          </div>
        ) : activeDetailError ? (
          <div role="alert" className="space-y-3 text-sm">
            <p className="text-danger [overflow-wrap:anywhere]">{activeDetailError}</p>
            <Button
              variant="secondary"
              onClick={() => {
                setDetailError(null)
                setDetailRetryTick((n) => n + 1)
              }}
            >
              重试
            </Button>
          </div>
        ) : activeDetail ? (
          <div className="space-y-4 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <span className="rounded-full border border-line-strong bg-bg px-2.5 py-0.5 font-medium text-text tnum">
                  {AGENT_GRAPH_LABELS[activeDetail.graph] ?? activeDetail.graph}@{activeDetail.graphVersion}
                </span>
                <span className="rounded-full bg-subtle px-2.5 py-0.5 font-medium text-text">
                  {AGENT_RUN_STATUS_LABELS[activeDetail.status]}
                </span>
                {activeDetail.finalRoute ? (
                  <span className="text-text-secondary">
                    路由：{AGENT_ROUTE_LABELS[activeDetail.finalRoute] ?? activeDetail.finalRoute}
                  </span>
                ) : null}
              </div>

              <Button
                variant="secondary"
                data-testid="agent-run-download-recording"
                disabled={downloadingId === activeDetail.id}
                onClick={() => void handleDownloadRecording(activeDetail.id)}
              >
                <Download size={16} strokeWidth={1.5} aria-hidden />
                <span>{downloadingId === activeDetail.id ? '导出中…' : '下载录制 JSONL'}</span>
              </Button>
            </div>

            <dl className="grid grid-cols-2 gap-x-3 gap-y-2 rounded-card border border-line bg-bg p-3.5 text-xs tnum">
              <div className="col-span-2 min-w-0">
                <dt className="text-text-secondary">运行 ID</dt>
                <dd className="mt-0.5 break-all font-medium text-text">{activeDetail.id}</dd>
              </div>
              <div className="min-w-0">
                <dt className="text-text-secondary">当前节点 / 步数</dt>
                <dd className="mt-0.5 text-text [overflow-wrap:anywhere]">
                  {activeDetail.currentNode}（{activeDetail.stepCount} 步）
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="text-text-secondary">尝试 / Token</dt>
                <dd className="mt-0.5 text-text">
                  {activeDetail.attempts} 次 · {formatCount(sumRunTokens(activeDetail.tokens))}
                </dd>
              </div>
              {activeDetail.policyVersion ? (
                <div className="min-w-0">
                  <dt className="text-text-secondary">策略版本</dt>
                  <dd className="mt-0.5 text-text [overflow-wrap:anywhere]">{activeDetail.policyVersion}</dd>
                </div>
              ) : null}
              <div className="min-w-0">
                <dt className="text-text-secondary">创建时间</dt>
                <dd className="mt-0.5 text-text">{formatAdminTime(activeDetail.createdAt)}</dd>
              </div>
            </dl>

            {activeDetail.lastError ? (
              <div className="rounded-card border border-danger/40 bg-bg p-3 text-xs text-danger [overflow-wrap:anywhere]">
                最近错误：{sanitizeAdminDisplayText(activeDetail.lastError, secretToken)}
              </div>
            ) : null}

            {/* 仅展示过核对闸门的 brief / answer，严格禁止展示 draft */}
            {(() => {
              const verifiedBrief = extractVerifiedRunOutput(activeDetail.state, 'brief', secretToken)
              const verifiedAnswer = extractVerifiedRunOutput(activeDetail.state, 'answer', secretToken)
              const block = verifiedBrief ?? verifiedAnswer
              if (!block) return null
              return (
                <div
                  data-testid="agent-run-verified-output"
                  className="space-y-1.5 rounded-card border border-line bg-bg p-3.5"
                >
                  <p className="text-xs font-medium text-text-secondary">
                    已核对最终输出（来源：{block.source}）
                  </p>
                  <p className="whitespace-pre-wrap text-xs leading-relaxed text-text [overflow-wrap:anywhere]">
                    {block.text}
                  </p>
                </div>
              )
            })()}

            {activeDetail.proposals.length > 0 ? (
              <div className="space-y-2">
                <h3 className="text-xs font-medium text-text-secondary tnum">
                  关联提案（{activeDetail.proposals.length}）
                </h3>
                <ul className="space-y-1.5">
                  {activeDetail.proposals.map((p) => (
                    <li
                      key={p.id}
                      className="flex items-center justify-between gap-2 rounded-card border border-line bg-bg px-3 py-2 text-xs"
                    >
                      <span className="font-medium text-text tnum">
                        #{p.slot + 1} {AGENT_PROPOSAL_KIND_LABELS[p.kind]}
                      </span>
                      <span className="text-text-secondary">{AGENT_PROPOSAL_STATUS_LABELS[p.status]}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {/* 步骤轨迹 */}
            <div className="space-y-2" data-testid="agent-run-steps">
              <h3 className="text-xs font-medium text-text-secondary tnum">
                步骤轨迹（共 {activeDetail.steps.length} 步，已剥离未核对中间稿）
              </h3>
              {activeDetail.steps.length === 0 ? (
                <p className="rounded-card bg-subtle px-3 py-2.5 text-xs text-text-secondary">暂无已落盘步骤。</p>
              ) : (
                <ol className="space-y-2">
                  {activeDetail.steps.map((step) => {
                    const safeUpdate = stripDraftFields(step.update, secretToken)
                    return (
                      <li
                        key={step.seq}
                        data-testid={`agent-run-step-${step.seq}`}
                        className="rounded-card border border-line bg-bg p-3 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 tnum">
                          <span className="min-w-0 font-medium text-text [overflow-wrap:anywhere]">
                            #{step.seq} · {step.node}
                          </span>
                          <span className="text-text-secondary [overflow-wrap:anywhere]">
                            {formatDurationMs(step.ms)} · {step.worker}
                          </span>
                        </div>
                        <p className="mt-1 text-text-secondary tnum">{formatAdminTime(step.createdAt)}</p>
                        <details className="mt-1">
                          <summary className="focus-ring -mx-2 inline-flex min-h-11 cursor-pointer items-center rounded-card px-2 text-text-secondary hover:bg-subtle hover:text-text">
                            查看脱敏增量
                          </summary>
                          <pre className="mt-1 max-h-48 overflow-auto rounded-card bg-surface p-2.5 font-mono text-xs leading-relaxed text-text">
                            {JSON.stringify(safeUpdate, null, 2)}
                          </pre>
                        </details>
                      </li>
                    )
                  })}
                </ol>
              )}
            </div>
          </div>
        ) : null}
      </DetailPanel>
    </div>
  )
}
