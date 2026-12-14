import { useCallback, useEffect, useRef, useState } from 'react'
import { clsx as cx } from 'clsx'
import { CheckCircle2, ChevronRight, ShieldCheck } from 'lucide-react'
import { Button } from '@/components/Button'
import { AdminApiError, readSessionAdminToken } from '../../client'
import type { AgentAdminClient } from '../../agentClient'
import {
  AGENT_GRAPH_LABELS,
  AGENT_MARK_LABELS,
  AGENT_PROPOSAL_KIND_LABELS,
  AGENT_PROPOSAL_STATUS_LABELS,
  AGENT_ROUTE_LABELS,
  AGENT_RUN_STATUS_LABELS,
  MAX_AGENT_DECISION_NOTE_LEN,
  extractProposalDisplay,
  validateOptionalNote,
  type AgentProposalDetail,
  type AgentProposalKind,
  type AgentProposalMark,
  type AgentProposalPriority,
  type AgentProposalStatus,
  type AgentProposalSummary,
} from '../../agentLib'
import { formatAdminTime, sanitizeAdminDisplayText, shortId } from '../../lib'
import { EmptyState, ListSkeleton } from '../AdminStates'
import { ConfirmDialog } from '../ConfirmDialog'
import { DetailPanel } from '../DetailPanel'

export interface AgentProposalsTabProps {
  client: AgentAdminClient
  refreshToken: number
  onToast: (msg: string) => void
  onMutated: () => void
  onInspectRun: (runId: string) => void
}

type PendingAction =
  | { kind: 'single'; proposalId: string; decision: 'confirm' | 'dismiss' }
  | { kind: 'batch'; proposalId: string; approveIds: string[] }

const STATUS_FILTERS: ReadonlyArray<{ key: 'all' | AgentProposalStatus; label: string }> = [
  { key: 'pending', label: '待裁决' },
  { key: 'confirmed', label: '已确认' },
  { key: 'dismissed', label: '已驳回' },
  { key: 'all', label: '全部' },
]

const KIND_FILTERS: ReadonlyArray<{ key: 'all' | AgentProposalKind; label: string }> = [
  { key: 'all', label: '全部类型' },
  { key: 'content_moderation', label: '内容审核' },
  { key: 'ops_ticket', label: '运维工单' },
  { key: 'announcement', label: '公告草稿' },
  { key: 'collection', label: '精选专题' },
]

const PRIORITY_FILTERS: ReadonlyArray<{ key: 'all' | AgentProposalPriority; label: string }> = [
  { key: 'all', label: '全部优先级' },
  { key: 'high', label: '仅高优' },
  { key: 'normal', label: '普通' },
]

/**
 * Agent 提案审核队列与人工裁决详情面板（Stage 3）：
 * - 待裁决列表默认走后端高优置顶索引 `(priority ASC, created_at ASC, id ASC)` + HMAC 键集翻页；
 * - 支持 `audit` 提案 `confirm`/`dismiss` + 可选 `mark`（误报/漏报）+ 备注，
 *   以及 `brief`/`ask` 多提案选择性批准（`approve[]`）或单条批准/驳回；
 * - 409 并发冲突清晰提示并自动刷新，绝不展示未核对 `draft`。
 */
export function AgentProposalsTab({
  client,
  refreshToken,
  onToast,
  onMutated,
  onInspectRun,
}: AgentProposalsTabProps) {
  const [statusFilter, setStatusFilter] = useState<'all' | AgentProposalStatus>('pending')
  const [kindFilter, setKindFilter] = useState<'all' | AgentProposalKind>('all')
  const [priorityFilter, setPriorityFilter] = useState<'all' | AgentProposalPriority>('all')

  const [items, setItems] = useState<AgentProposalSummary[]>([])
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [detail, setDetail] = useState<AgentProposalDetail | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailError, setDetailError] = useState<string | null>(null)

  const [note, setNote] = useState('')
  const [noteError, setNoteError] = useState<string | null>(null)
  const [mark, setMark] = useState<'' | AgentProposalMark>('')
  const [approvedIds, setApprovedIds] = useState<string[]>([])
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null)
  const [submitting, setSubmitting] = useState(false)

  const reqSeqRef = useRef(0)
  const detailSeqRef = useRef(0)
  const lastRefreshTokenRef = useRef(refreshToken)

  function handleStatusFilterChange(next: 'all' | AgentProposalStatus) {
    if (next === statusFilter) return
    setNextCursor(null)
    setLoading(true)
    setError(null)
    setStatusFilter(next)
  }

  function handleKindFilterChange(next: 'all' | AgentProposalKind) {
    if (next === kindFilter) return
    setNextCursor(null)
    setLoading(true)
    setError(null)
    setKindFilter(next)
  }

  function handlePriorityFilterChange(next: 'all' | AgentProposalPriority) {
    if (next === priorityFilter) return
    setNextCursor(null)
    setLoading(true)
    setError(null)
    setPriorityFilter(next)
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
        const res = await client.listProposals({
          status: statusFilter,
          kind: kindFilter,
          priority: priorityFilter,
          cursor: opts.cursor ?? null,
          limit: 20,
        })
        if (seq !== reqSeqRef.current) return
        setItems((prev) => (opts.append ? [...prev, ...res.items] : res.items))
        setNextCursor(res.nextCursor)
      } catch (err) {
        if (seq !== reqSeqRef.current) return
        const msg = err instanceof AdminApiError ? err.message : '加载提案队列失败'
        if (opts.append) onToast(msg)
        else setError(msg)
      } finally {
        if (seq === reqSeqRef.current) {
          setLoading(false)
          setLoadingMore(false)
        }
      }
    },
    [client, statusFilter, kindFilter, priorityFilter, onToast],
  )

  useEffect(() => {
    const seq = ++reqSeqRef.current
    client
      .listProposals({
        status: statusFilter,
        kind: kindFilter,
        priority: priorityFilter,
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
        setError(err instanceof AdminApiError ? err.message : '加载提案队列失败')
      })
      .finally(() => {
        if (seq === reqSeqRef.current) {
          setLoading(false)
          setLoadingMore(false)
        }
      })
  }, [client, statusFilter, kindFilter, priorityFilter, refreshToken])

  const loadDetail = useCallback(
    async (id: string, opts: { resetForm?: boolean } = { resetForm: true }) => {
      const seq = ++detailSeqRef.current
      if (opts.resetForm) {
        setDetailLoading(true)
        setDetailError(null)
      }
      try {
        const res = await client.getProposalDetail(id)
        if (seq !== detailSeqRef.current) return
        setDetail(res)
        setDetailError(null)
        if (opts.resetForm) {
          setNote('')
          setNoteError(null)
          setMark('')
          const pendingSiblings = res.siblingProposals.filter((s) => s.status === 'pending').map((s) => s.id)
          setApprovedIds(pendingSiblings.length > 0 ? [res.id] : [])
        }
      } catch (err) {
        if (seq !== detailSeqRef.current) return
        if (opts.resetForm) {
          setDetailError(err instanceof AdminApiError ? err.message : '加载提案详情失败')
        }
      } finally {
        if (seq === detailSeqRef.current) setDetailLoading(false)
      }
    },
    [client],
  )

  useEffect(() => {
    if (refreshToken === lastRefreshTokenRef.current) return
    lastRefreshTokenRef.current = refreshToken
    if (!selectedId) return
    const seq = ++detailSeqRef.current
    client
      .getProposalDetail(selectedId)
      .then((res) => {
        if (seq !== detailSeqRef.current) return
        setDetail(res)
        setDetailError(null)
      })
      .catch(() => undefined)
  }, [client, selectedId, refreshToken])

  function openDetail(id: string) {
    setSelectedId(id)
    setDetail(null)
    setPendingAction(null)
    void loadDetail(id, { resetForm: true })
  }

  function closeDetail() {
    detailSeqRef.current += 1
    setSelectedId(null)
    setDetail(null)
    setDetailError(null)
    setDetailLoading(false)
    setPendingAction(null)
  }

  function requestDecision(action: PendingAction) {
    const checked = validateOptionalNote(note)
    if (!checked.ok) {
      setNoteError(checked.error)
      return
    }
    setNoteError(null)
    setPendingAction(action)
  }

  async function executeDecision() {
    if (!detail || !pendingAction || submitting) return
    if (detail.id !== pendingAction.proposalId) {
      setPendingAction(null)
      return
    }
    const checkedNote = validateOptionalNote(note)
    if (!checkedNote.ok) {
      setNoteError(checkedNote.error)
      setPendingAction(null)
      return
    }

    const targetProposalId = detail.id
    setSubmitting(true)
    try {
      const isAudit = detail.runDetail.graph === 'audit'
      if (pendingAction.kind === 'batch') {
        await client.decideProposal(targetProposalId, {
          approve: pendingAction.approveIds,
          ...(checkedNote.value ? { note: checkedNote.value } : {}),
        })
        onToast(
          pendingAction.approveIds.length > 0
            ? `已提交批准（${pendingAction.approveIds.length} 条），等待执行`
            : '已提交全部驳回，等待执行',
        )
      } else {
        await client.decideProposal(targetProposalId, {
          decision: pendingAction.decision,
          ...(isAudit && mark ? { mark } : {}),
          ...(checkedNote.value ? { note: checkedNote.value } : {}),
        })
        onToast(
          pendingAction.decision === 'confirm'
            ? '已提交确认裁决，正在排队执行'
            : '已提交驳回裁决，正在排队执行',
        )
      }
      setPendingAction(null)
      onMutated()
      await Promise.all([loadList(), loadDetail(targetProposalId, { resetForm: false })])
    } catch (err) {
      setPendingAction(null)
      if (err instanceof AdminApiError && err.status === 409) {
        onToast('该提案已被其他操作处理或状态已变化，已为你刷新')
        await Promise.all([loadList(), loadDetail(targetProposalId, { resetForm: false })])
      } else {
        onToast(err instanceof AdminApiError ? err.message : '提交裁决失败')
      }
    } finally {
      setSubmitting(false)
    }
  }

  const canDecide =
    detail !== null && detail.status === 'pending' && detail.runDetail.status === 'waiting_human'
  const multiSiblingPending =
    detail !== null &&
    (detail.runDetail.graph === 'brief' || detail.runDetail.graph === 'ask') &&
    detail.siblingProposals.filter((s) => s.status === 'pending').length > 1

  const secretToken = readSessionAdminToken()
  const noteCodePoints = [...note.trim()].length

  return (
    <div className="flex flex-col gap-4 lg:flex-row lg:items-start" data-testid="agent-proposals-tab">
      <div className="min-w-0 flex-1 space-y-4">
        {/* 筛选条 */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="提案状态筛选">
            {STATUS_FILTERS.map((f) => (
              <button
                key={f.key}
                type="button"
                aria-pressed={statusFilter === f.key}
                data-testid={`agent-proposal-status-${f.key}`}
                onClick={() => handleStatusFilterChange(f.key)}
                className={cx(
                  'focus-ring inline-flex min-h-11 cursor-pointer items-center rounded-full px-3.5 text-xs transition-colors duration-micro',
                  statusFilter === f.key
                    ? 'border border-line-strong bg-surface font-medium text-text'
                    : 'bg-subtle text-text-secondary hover:text-text',
                )}
              >
                {f.label}
              </button>
            ))}
          </div>

          <select
            aria-label="按提案类型筛选"
            data-testid="agent-proposal-kind-filter"
            value={kindFilter}
            onChange={(e) => handleKindFilterChange(e.target.value as 'all' | AgentProposalKind)}
            className="focus-ring min-h-11 rounded-card border border-line bg-surface px-3 text-base text-text sm:text-xs"
          >
            {KIND_FILTERS.map((f) => (
              <option key={f.key} value={f.key}>
                {f.label}
              </option>
            ))}
          </select>

          <select
            aria-label="按优先级筛选"
            data-testid="agent-proposal-priority-filter"
            value={priorityFilter}
            onChange={(e) => handlePriorityFilterChange(e.target.value as 'all' | AgentProposalPriority)}
            className="focus-ring min-h-11 rounded-card border border-line bg-surface px-3 text-base text-text sm:text-xs"
          >
            {PRIORITY_FILTERS.map((f) => (
              <option key={f.key} value={f.key}>
                {f.label}
              </option>
            ))}
          </select>
        </div>

        {error ? (
          <div
            role="alert"
            data-testid="agent-proposals-error"
            className="flex items-center justify-between gap-3 rounded-card border border-line bg-surface px-4 py-3 text-sm"
          >
            <span className="text-danger">{error}</span>
            <Button variant="secondary" onClick={() => void loadList()}>
              重试
            </Button>
          </div>
        ) : loading ? (
          <ListSkeleton label="正在加载 Agent 提案队列…" rows={4} />
        ) : items.length === 0 ? (
          <EmptyState
            testId="agent-proposals-empty"
            icon={<ShieldCheck size={20} strokeWidth={1.5} aria-hidden />}
            title={statusFilter === 'pending' ? '当前没有待人工裁决的提案' : '没有符合条件的提案记录'}
            hint="高优提案（含方案 B 自动隐藏与死信兜底卡）会自动置顶排在队列最前面。"
          />
        ) : (
          <>
            <ul
              data-testid="agent-proposals-list"
              className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface"
            >
              {items.map((item) => {
                const info = extractProposalDisplay(item, secretToken)
                const active = selectedId === item.id
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      aria-current={active ? 'true' : undefined}
                      data-testid={`agent-proposal-row-${item.id}`}
                      data-priority={item.priority}
                      data-status={item.status}
                      onClick={() => openDetail(item.id)}
                      className={cx(
                        'focus-ring-inset flex min-h-11 w-full cursor-pointer items-center justify-between gap-3 px-4 py-3.5 text-left transition-colors duration-micro',
                        active ? 'bg-subtle' : 'hover:bg-subtle/60',
                      )}
                    >
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-1.5 text-xs">
                          {item.priority === 'high' ? (
                            <span
                              data-testid="agent-proposal-high-badge"
                              className="rounded-full border border-danger px-2 py-0.5 font-medium text-danger"
                            >
                              高优置顶
                            </span>
                          ) : null}
                          <span className="rounded-full border border-line-strong bg-bg px-2 py-0.5 font-medium text-text">
                            {AGENT_PROPOSAL_KIND_LABELS[item.kind]}
                          </span>
                          <span className="rounded-full bg-subtle px-2 py-0.5 text-text-secondary">
                            {AGENT_PROPOSAL_STATUS_LABELS[item.status]}
                          </span>
                          {item.run.finalRoute ? (
                            <span className="text-text-secondary">
                              {AGENT_ROUTE_LABELS[item.run.finalRoute] ?? item.run.finalRoute}
                            </span>
                          ) : null}
                          {info.hidden ? (
                            <span className="rounded-full border border-danger/40 bg-bg px-2 py-0.5 text-danger">
                              已暂隐
                            </span>
                          ) : null}
                          {info.deadLetterReason ? (
                            <span className="rounded-full border border-danger/40 bg-bg px-2 py-0.5 text-danger">
                              死信兜底
                            </span>
                          ) : null}
                        </div>

                        <p className="line-clamp-2 text-sm font-medium text-text [overflow-wrap:anywhere]">
                          {info.headline}
                        </p>

                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-text-secondary tnum">
                          <span>{AGENT_GRAPH_LABELS[item.run.graph] ?? item.run.graph}</span>
                          {info.targetSummary ? <span>{info.targetSummary}</span> : null}
                          <span>运行 {shortId(item.runId)}</span>
                          <span>{formatAdminTime(item.createdAt)}</span>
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
                  data-testid="agent-proposals-load-more"
                  disabled={loadingMore || loading}
                  onClick={() => void loadList({ cursor: nextCursor, append: true })}
                >
                  {loadingMore ? '加载中…' : '加载更多提案'}
                </Button>
              </div>
            ) : null}
          </>
        )}
      </div>

      {/* 提案详情与人工裁决面板 */}
      <DetailPanel
        open={selectedId !== null}
        title="提案详情与裁决"
        testId="agent-proposal-detail-panel"
        onClose={closeDetail}
      >
        {detailLoading ? (
          <div className="space-y-3" aria-busy="true">
            <div className="h-5 w-36 rounded-card bg-subtle motion-safe:animate-pulse" />
            <div className="h-24 rounded-card bg-subtle motion-safe:animate-pulse" />
            <div className="h-24 rounded-card bg-subtle motion-safe:animate-pulse" />
          </div>
        ) : detailError ? (
          <div role="alert" className="space-y-3 text-sm">
            <p className="text-danger">{detailError}</p>
            {selectedId ? (
              <Button variant="secondary" onClick={() => void loadDetail(selectedId)}>
                重试
              </Button>
            ) : null}
          </div>
        ) : detail ? (
          <div className="space-y-4 text-sm">
            {(() => {
              const info = extractProposalDisplay(detail, secretToken)
              return (
                <>
                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    {detail.priority === 'high' ? (
                      <span className="rounded-full border border-danger px-2.5 py-0.5 font-medium text-danger">
                        高优置顶
                      </span>
                    ) : null}
                    <span className="rounded-full border border-line-strong bg-bg px-2.5 py-0.5 font-medium text-text">
                      {AGENT_PROPOSAL_KIND_LABELS[detail.kind]}
                    </span>
                    <span
                      data-testid="agent-proposal-detail-status"
                      className="rounded-full bg-subtle px-2.5 py-0.5 font-medium text-text"
                    >
                      {AGENT_PROPOSAL_STATUS_LABELS[detail.status]}
                    </span>
                    <span className="rounded-full bg-subtle px-2.5 py-0.5 text-text-secondary">
                      运行：{AGENT_RUN_STATUS_LABELS[detail.runDetail.status]}
                    </span>
                  </div>

                  <div className="space-y-2 rounded-card border border-line bg-bg p-3.5">
                    <p className="text-xs font-medium text-text-secondary">脱敏提案摘要（零原文落库 / 零坐标）</p>
                    <p className="text-sm font-medium text-text [overflow-wrap:anywhere]">{info.headline}</p>
                    {info.body ? (
                      <p className="text-xs leading-relaxed text-text-secondary [overflow-wrap:anywhere]">
                        {info.body}
                      </p>
                    ) : null}
                    {info.labels.length > 0 ? (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {info.labels.map((label) => (
                          <span
                            key={label}
                            className="rounded-full border border-line-strong bg-surface px-2 py-0.5 text-xs text-text"
                          >
                            {label}
                          </span>
                        ))}
                      </div>
                    ) : null}
                    {info.reasons.length > 0 ? (
                      <p className="text-xs text-text-secondary [overflow-wrap:anywhere]">
                        规则轨迹：{info.reasons.join(' · ')}
                      </p>
                    ) : null}
                    {info.refs.length > 0 ? (
                      <p className="text-xs text-text-secondary [overflow-wrap:anywhere]">
                        数据引用：{info.refs.join(', ')}
                      </p>
                    ) : null}
                    {info.deadLetterReason ? (
                      <p className="text-xs text-danger [overflow-wrap:anywhere]">死信原因：{info.deadLetterReason}</p>
                    ) : null}
                  </div>

                  {/* 仅展示过 output_gate / cite_check 的最终简报/回答，绝不展示 draft */}
                  {detail.runDetail.brief ? (
                    <div
                      data-testid="agent-proposal-verified-brief"
                      className="space-y-1.5 rounded-card border border-line bg-bg p-3.5"
                    >
                      <p className="text-xs font-medium text-text-secondary">
                        已核对简报正文（来源：{sanitizeAdminDisplayText(detail.runDetail.brief.source, secretToken)}）
                      </p>
                      <p className="whitespace-pre-wrap text-xs leading-relaxed text-text [overflow-wrap:anywhere]">
                        {sanitizeAdminDisplayText(detail.runDetail.brief.text, secretToken)}
                      </p>
                    </div>
                  ) : null}

                  {detail.runDetail.answer ? (
                    <div
                      data-testid="agent-proposal-verified-answer"
                      className="space-y-1.5 rounded-card border border-line bg-bg p-3.5"
                    >
                      <p className="text-xs font-medium text-text-secondary">
                        已核对运维回答（来源：{sanitizeAdminDisplayText(detail.runDetail.answer.source, secretToken)}）
                      </p>
                      <p className="whitespace-pre-wrap text-xs leading-relaxed text-text [overflow-wrap:anywhere]">
                        {sanitizeAdminDisplayText(detail.runDetail.answer.text, secretToken)}
                      </p>
                    </div>
                  ) : null}

                  <dl className="grid grid-cols-2 gap-x-3 gap-y-2 rounded-card border border-line bg-bg p-3.5 text-xs">
                    <div className="min-w-0">
                      <dt className="text-text-secondary">提案 ID</dt>
                      <dd className="mt-0.5 font-medium text-text tnum [overflow-wrap:anywhere]">{shortId(detail.id)}</dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="text-text-secondary">所属运行</dt>
                      <dd>
                        <button
                          type="button"
                          data-testid="agent-proposal-jump-run"
                          onClick={() => onInspectRun(detail.runId)}
                          className="focus-ring -mx-2 inline-flex min-h-11 cursor-pointer items-center rounded-card px-2 text-xs font-medium text-text underline underline-offset-2 tnum hover:bg-subtle"
                        >
                          {shortId(detail.runId)}（看轨迹）
                        </button>
                      </dd>
                    </div>
                    {info.targetSummary ? (
                      <div className="min-w-0">
                        <dt className="text-text-secondary">公域对象</dt>
                        <dd className="mt-0.5 font-medium text-text tnum [overflow-wrap:anywhere]">{info.targetSummary}</dd>
                      </div>
                    ) : null}
                    {info.authorRef ? (
                      <div className="min-w-0">
                        <dt className="text-text-secondary">脱敏作者代号</dt>
                        <dd className="mt-0.5 font-medium text-text tnum [overflow-wrap:anywhere]">{info.authorRef}</dd>
                      </div>
                    ) : null}
                    <div className="min-w-0">
                      <dt className="text-text-secondary">创建时间</dt>
                      <dd className="mt-0.5 text-text tnum">{formatAdminTime(detail.createdAt)}</dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="text-text-secondary">图版本</dt>
                      <dd className="mt-0.5 text-text tnum [overflow-wrap:anywhere]">
                        {detail.runDetail.graph}@{detail.runDetail.graphVersion}
                      </dd>
                    </div>
                  </dl>

                  {/* 同一运行的多提案勾选（brief / ask 常见） */}
                  {multiSiblingPending ? (
                    <div className="space-y-2 rounded-card border border-line bg-bg p-3.5">
                      <p className="text-xs font-medium text-text tnum">
                        同运行共 {detail.siblingProposals.length} 条提案（勾选要批准执行的项）
                      </p>
                      <ul className="space-y-2">
                        {detail.siblingProposals.map((sib) => {
                          const checked = approvedIds.includes(sib.id)
                          return (
                            <li key={sib.id}>
                              <label className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-card border border-line bg-surface px-3 py-2 text-xs">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  disabled={sib.status !== 'pending'}
                                  onChange={(e) => {
                                    setApprovedIds((prev) =>
                                      e.target.checked
                                        ? [...new Set([...prev, sib.id])]
                                        : prev.filter((x) => x !== sib.id),
                                    )
                                  }}
                                  className="focus-ring h-4 w-4 accent-text"
                                />
                                <span className="font-medium text-text tnum">
                                  #{sib.slot + 1} {AGENT_PROPOSAL_KIND_LABELS[sib.kind]}
                                </span>
                                <span className="ml-auto text-text-secondary">
                                  {AGENT_PROPOSAL_STATUS_LABELS[sib.status]}
                                </span>
                              </label>
                            </li>
                          )
                        })}
                      </ul>
                    </div>
                  ) : null}

                  {/* 人工裁决表单 */}
                  {canDecide ? (
                    <div className="space-y-3 rounded-card border border-line bg-bg p-3.5" data-testid="agent-proposal-decision-box">
                      <p className="text-xs font-medium text-text">人工裁决（仅此触发执行，Agent 永不自动删帖封号）</p>

                      {detail.runDetail.graph === 'audit' ? (
                        <div>
                          <label htmlFor="agent-decision-mark" className="mb-1 block text-xs text-text-secondary">
                            评测回流标记（可选）
                          </label>
                          <select
                            id="agent-decision-mark"
                            data-testid="agent-decision-mark"
                            value={mark}
                            onChange={(e) => setMark(e.target.value as '' | AgentProposalMark)}
                            className="focus-ring min-h-11 w-full rounded-card border border-line bg-surface px-3 text-base text-text sm:text-sm"
                          >
                            <option value="">不标记</option>
                            <option value="false_positive">误报</option>
                            <option value="false_negative">漏报</option>
                          </select>
                        </div>
                      ) : null}

                      <div>
                        <div className="mb-1 flex items-center justify-between text-xs text-text-secondary">
                          <label htmlFor="agent-decision-note">裁决备注（可选，仅记录审计备注，不入模型轨迹）</label>
                          <span className={cx('tnum', noteCodePoints > MAX_AGENT_DECISION_NOTE_LEN && 'text-danger')}>
                            {noteCodePoints}/{MAX_AGENT_DECISION_NOTE_LEN}
                          </span>
                        </div>
                        <textarea
                          id="agent-decision-note"
                          data-testid="agent-decision-note"
                          rows={2}
                          value={note}
                          onChange={(e) => {
                            setNote(e.target.value)
                            if (noteError) setNoteError(null)
                          }}
                          aria-invalid={Boolean(noteError)}
                          placeholder="写明判断依据或人工复核记录（最多 500 字）"
                          className="focus-ring w-full rounded-card border border-line bg-surface px-3 py-2 text-base text-text"
                        />
                        {noteError ? (
                          <p role="alert" className="mt-1 text-xs text-danger">
                            {noteError}
                          </p>
                        ) : null}
                      </div>

                      {multiSiblingPending ? (
                        <div className="flex flex-wrap gap-2">
                          <Button
                            variant="primary"
                            data-testid="agent-decision-approve-selected"
                            disabled={submitting || approvedIds.length === 0}
                            onClick={() =>
                              requestDecision({ kind: 'batch', proposalId: detail.id, approveIds: approvedIds })
                            }
                          >
                            <span className="tnum">批准所选（{approvedIds.length}）</span>
                          </Button>
                          <Button
                            variant="secondary"
                            data-testid="agent-decision-dismiss-all"
                            disabled={submitting}
                            onClick={() => requestDecision({ kind: 'batch', proposalId: detail.id, approveIds: [] })}
                          >
                            全部驳回
                          </Button>
                        </div>
                      ) : (
                        <div className="flex flex-wrap gap-2">
                          <Button
                            variant={detail.runDetail.graph === 'audit' ? 'danger' : 'primary'}
                            data-testid="agent-decision-confirm"
                            disabled={submitting}
                            onClick={() =>
                              requestDecision({ kind: 'single', proposalId: detail.id, decision: 'confirm' })
                            }
                          >
                            {detail.runDetail.graph === 'audit' ? '确认违规并执行' : '批准执行'}
                          </Button>
                          <Button
                            variant="secondary"
                            data-testid="agent-decision-dismiss"
                            disabled={submitting}
                            onClick={() =>
                              requestDecision({ kind: 'single', proposalId: detail.id, decision: 'dismiss' })
                            }
                          >
                            驳回提案
                          </Button>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div
                      data-testid="agent-proposal-decided-banner"
                      className="flex items-start gap-2 rounded-card border border-line bg-bg p-3.5 text-xs text-text-secondary"
                    >
                      <CheckCircle2 size={16} strokeWidth={1.5} aria-hidden className="mt-0.5 shrink-0 text-text" />
                      <div className="min-w-0 space-y-1">
                        <p className="font-medium text-text">
                          {detail.status === 'pending'
                            ? '裁决已提交，正在等待后台完成执行'
                            : `已完成裁决：${AGENT_PROPOSAL_STATUS_LABELS[detail.status]}`}
                        </p>
                        {detail.decidedBy ? (
                          <p className="[overflow-wrap:anywhere]">
                            操作人：{sanitizeAdminDisplayText(detail.decidedBy, secretToken)}
                          </p>
                        ) : null}
                        {detail.mark ? <p>评测标记：{AGENT_MARK_LABELS[detail.mark] ?? detail.mark}</p> : null}
                        {detail.decisionNote ? (
                          <p className="[overflow-wrap:anywhere]">
                            备注：{sanitizeAdminDisplayText(detail.decisionNote, secretToken)}
                          </p>
                        ) : null}
                        {detail.decidedAt ? <p className="tnum">时间：{formatAdminTime(detail.decidedAt)}</p> : null}
                      </div>
                    </div>
                  )}
                </>
              )
            })()}
          </div>
        ) : null}
      </DetailPanel>

      <ConfirmDialog
        open={pendingAction !== null}
        title={
          pendingAction?.kind === 'batch'
            ? pendingAction.approveIds.length > 0
              ? `确认批准所选的 ${pendingAction.approveIds.length} 条提案？`
              : '确认全部驳回本运行的提案？'
            : pendingAction?.decision === 'confirm'
              ? detail?.runDetail.graph === 'audit'
                ? '确认违规并执行处置？'
                : '确认批准并执行该提案？'
              : '确认驳回这条提案？'
        }
        description={<p>提交后将交由后台完成最终执行并写入审计记录，确认后不可重复提交。</p>}
        confirmLabel={
          pendingAction?.kind === 'single' && pendingAction.decision === 'dismiss'
            ? '确认驳回'
            : pendingAction?.kind === 'batch' && pendingAction.approveIds.length === 0
              ? '确认全部驳回'
              : '确认提交'
        }
        danger={
          pendingAction?.kind === 'single' &&
          pendingAction.decision === 'confirm' &&
          detail?.runDetail.graph === 'audit'
        }
        busy={submitting}
        onConfirm={() => void executeDecision()}
        onCancel={() => setPendingAction(null)}
      />
    </div>
  )
}
