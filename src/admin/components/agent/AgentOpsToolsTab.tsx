import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { clsx as cx } from 'clsx'
import { FileCheck2, FileText, MessageSquare } from 'lucide-react'
import { Button } from '@/components/Button'
import { AdminApiError, readSessionAdminToken } from '../../client'
import type { AgentAdminClient, SseSubscriptionHandle } from '../../agentClient'
import {
  AGENT_EVENT_STATUS_LABELS,
  AGENT_GRAPH_LABELS,
  AGENT_PROPOSAL_KIND_LABELS,
  AGENT_PROPOSAL_STATUS_LABELS,
  AGENT_RUN_STATUS_LABELS,
  MAX_AGENT_ASK_LEN,
  MAX_AGENT_BRIEF_FOCUS_LEN,
  extractVerifiedRunOutput,
  formatDurationMs,
  validateAskForm,
  validateBriefForm,
  type AgentBriefKind,
  type AgentRunDetail,
  type AgentRunSummary,
  type SafeAgentSseEvent,
} from '../../agentLib'
import { formatAdminTime, shortId } from '../../lib'
import { EmptyState } from '../AdminStates'
import { RangeSwitch } from '../RangeSwitch'

export interface AgentOpsToolsTabProps {
  client: AgentAdminClient
  refreshToken: number
  onToast: (msg: string) => void
  onMutated: () => void
  onInspectRun: (runId: string) => void
  onJumpProposals: () => void
}

const BRIEF_KIND_OPTIONS = [
  { key: 'daily', label: '每日简报' },
  { key: 'anomaly', label: '异常归因' },
] as const

const BRIEF_DAY_PRESETS = [1, 7, 14, 30] as const

const ASK_DEADLINE_OPTIONS = [
  { key: 60, label: '60s' },
  { key: 180, label: '180s' },
  { key: 300, label: '300s' },
] as const

interface TrackedRunState {
  runId: string
  graph: 'brief' | 'ask'
  detail: AgentRunDetail | null
  liveEvents: SafeAgentSseEvent[]
  loading: boolean
  error: string | null
}

/**
 * 运营简报（brief）与运维问答（ask）触发和核对结果展示面板（Stage 3）：
 * - `ask` 严守 HOST-INTEGRATION §9：仅限管理员手写 1–500 字问题，明示禁止粘贴 UGC 正文；
 * - 触发后经单运行 SSE（Header 鉴权）实时追踪进度，完成/等人工时拉取运行详情；
 * - 结果区只渲染经 `output_gate` / `cite_check` 核对后的 `brief` / `answer`，严禁展示 `draft`。
 */
export function AgentOpsToolsTab({
  client,
  refreshToken,
  onToast,
  onMutated,
  onInspectRun,
  onJumpProposals,
}: AgentOpsToolsTabProps) {
  // Brief 表单状态
  const [briefKind, setBriefKind] = useState<AgentBriefKind>('daily')
  const [briefDays, setBriefDays] = useState<number>(7)
  const [briefFocus, setBriefFocus] = useState('')
  const [briefError, setBriefError] = useState<string | null>(null)
  const [briefBusy, setBriefBusy] = useState(false)

  // Ask 表单状态
  const [askQuestion, setAskQuestion] = useState('')
  const [askDeadlineS, setAskDeadlineS] = useState<number>(180)
  const [askSessionId, setAskSessionId] = useState<string | null>(null)
  const [askError, setAskError] = useState<string | null>(null)
  const [askBusy, setAskBusy] = useState(false)

  // 当前追踪的 brief / ask 运行
  const [tracked, setTracked] = useState<TrackedRunState | null>(null)
  const streamRef = useRef<SseSubscriptionHandle | null>(null)
  const activeRunIdRef = useRef<string | null>(null)

  // 近期 brief / ask 历史
  const [recentRuns, setRecentRuns] = useState<AgentRunSummary[]>([])
  const [recentLoading, setRecentLoading] = useState(true)

  const loadRecent = useCallback(async () => {
    setRecentLoading(true)
    try {
      const [briefRes, askRes] = await Promise.all([
        client.listRuns({ graph: 'brief', limit: 6 }),
        client.listRuns({ graph: 'ask', limit: 6 }),
      ])
      const merged = [...briefRes.items, ...askRes.items]
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
        .slice(0, 10)
      setRecentRuns(merged)
    } catch {
      // 忽略静默列表加载错误
    } finally {
      setRecentLoading(false)
    }
  }, [client])

  useEffect(() => {
    void loadRecent()
  }, [loadRecent, refreshToken])

  useEffect(() => {
    return () => {
      streamRef.current?.close()
      streamRef.current = null
    }
  }, [])

  const trackRun = useCallback(
    (runId: string, graph: 'brief' | 'ask') => {
      streamRef.current?.close()
      streamRef.current = null
      activeRunIdRef.current = runId

      setTracked({
        runId,
        graph,
        detail: null,
        liveEvents: [],
        loading: true,
        error: null,
      })

      let mutatedOnce = false
      let localHandle: SseSubscriptionHandle | null = null

      const refreshDetail = async () => {
        try {
          const detail = await client.getRunDetail(runId)
          if (activeRunIdRef.current !== runId) return
          setTracked((prev) =>
            prev && prev.runId === runId ? { ...prev, detail, loading: false, error: null } : prev,
          )
          if (detail.status === 'done' || detail.status === 'waiting_human' || detail.status === 'failed') {
            if (localHandle && streamRef.current === localHandle) {
              localHandle.close()
              streamRef.current = null
            }
            if (!mutatedOnce) {
              mutatedOnce = true
              onMutated()
              void loadRecent()
            }
          }
        } catch (err) {
          if (activeRunIdRef.current !== runId) return
          setTracked((prev) =>
            prev && prev.runId === runId
              ? { ...prev, loading: false, error: err instanceof AdminApiError ? err.message : '读取运行结果失败' }
              : prev,
          )
        }
      }

      void refreshDetail()

      localHandle = client.subscribeRunStream(runId, {
        onStateChange(state) {
          if (activeRunIdRef.current !== runId) return
          // 单运行流断连或异常时自动补拉一次最新运行详情，避免页面永久停在「执行中…」
          if (state === 'closed' || state === 'error') {
            void refreshDetail()
          }
        },
        onSnapshot(snapshot) {
          if (activeRunIdRef.current !== runId) return
          if (
            snapshot.status === 'done' ||
            snapshot.status === 'waiting_human' ||
            snapshot.status === 'failed'
          ) {
            void refreshDetail()
          }
        },
        onEvent(event) {
          if (activeRunIdRef.current !== runId) return
          setTracked((prev) =>
            prev && prev.runId === runId
              ? { ...prev, liveEvents: [...prev.liveEvents.slice(-19), event] }
              : prev,
          )
          if (
            event.status === 'done' ||
            event.status === 'waiting_human' ||
            event.status === 'dead_letter' ||
            event.status === 'skipped'
          ) {
            void refreshDetail()
          }
        },
      })
      streamRef.current = localHandle
    },
    [client, loadRecent, onMutated],
  )

  async function handleTriggerBrief(event: FormEvent) {
    event.preventDefault()
    if (briefBusy) return
    const checked = validateBriefForm({ kind: briefKind, days: briefDays, focus: briefFocus })
    if (!checked.ok) {
      setBriefError(checked.error)
      return
    }
    setBriefError(null)
    setBriefBusy(true)
    try {
      const created = await client.triggerBrief(checked.value)
      onToast(`简报任务已入队（${shortId(created.runId)}）`)
      trackRun(created.runId, 'brief')
    } catch (err) {
      const msg = err instanceof AdminApiError ? err.message : '触发简报失败'
      setBriefError(msg)
      onToast(msg)
    } finally {
      setBriefBusy(false)
    }
  }

  async function handleTriggerAsk(event: FormEvent) {
    event.preventDefault()
    if (askBusy) return
    const checked = validateAskForm({ question: askQuestion, deadlineSeconds: askDeadlineS })
    if (!checked.ok) {
      setAskError(checked.error)
      return
    }
    setAskError(null)
    setAskBusy(true)
    try {
      const created = await client.triggerAsk({
        question: checked.value.question,
        deadlineMs: checked.value.deadlineMs,
        ...(askSessionId ? { sessionId: askSessionId } : {}),
      })
      setAskSessionId(created.sessionId)
      onToast(`运维问答已入队（${shortId(created.runId)}）`)
      trackRun(created.runId, 'ask')
    } catch (err) {
      const msg = err instanceof AdminApiError ? err.message : '发起运维问答失败'
      setAskError(msg)
      onToast(msg)
    } finally {
      setAskBusy(false)
    }
  }

  const secretToken = readSessionAdminToken()
  const askCodePoints = [...askQuestion.trim()].length
  const briefFocusLen = [...briefFocus.trim()].length
  const verifiedOutput = tracked?.detail
    ? extractVerifiedRunOutput(tracked.detail.state, tracked.graph === 'brief' ? 'brief' : 'answer', secretToken)
    : null

  return (
    <div className="space-y-5" data-testid="agent-ops-tools-tab">
      <div className="grid gap-4 lg:grid-cols-2">
        {/* 运营简报卡片 */}
        <section
          aria-labelledby="agent-brief-heading"
          className="flex flex-col rounded-card border border-line bg-surface p-4"
        >
          <div className="flex items-center gap-2">
            <FileText size={18} strokeWidth={1.5} aria-hidden className="text-text-secondary" />
            <h2 id="agent-brief-heading" className="text-base font-semibold text-text">
              运营简报（brief）
            </h2>
          </div>
          <p className="mt-1 text-xs text-text-secondary">
            只读聚合指标与队列水位，经数值引用核对后输出正式简报与待人工批准的运维提案。
          </p>

          <form onSubmit={handleTriggerBrief} className="mt-4 flex flex-1 flex-col space-y-3" noValidate>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-text-secondary">简报类型</span>
              <RangeSwitch
                label="简报类型"
                options={BRIEF_KIND_OPTIONS}
                value={briefKind}
                onChange={setBriefKind}
                testIdPrefix="agent-brief-kind"
              />
            </div>

            <div>
              <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-xs text-text-secondary">
                <label htmlFor="agent-brief-days">统计天数（1–30 天）</label>
                <div className="flex flex-wrap gap-1.5" role="group" aria-label="快捷统计天数">
                  {BRIEF_DAY_PRESETS.map((d) => (
                    <button
                      key={d}
                      type="button"
                      aria-pressed={briefDays === d}
                      data-testid={`agent-brief-days-preset-${d}`}
                      onClick={() => setBriefDays(d)}
                      className={cx(
                        'focus-ring inline-flex min-h-11 cursor-pointer items-center rounded-full px-3 text-xs tnum transition-colors duration-micro',
                        briefDays === d
                          ? 'border border-line-strong bg-bg font-medium text-text'
                          : 'bg-subtle text-text-secondary hover:text-text',
                      )}
                    >
                      {d}天
                    </button>
                  ))}
                </div>
              </div>
              <input
                id="agent-brief-days"
                data-testid="agent-brief-days-input"
                type="number"
                min={1}
                max={30}
                value={briefDays}
                aria-invalid={Boolean(briefError)}
                onChange={(e) => {
                  setBriefDays(Number(e.target.value))
                  if (briefError) setBriefError(null)
                }}
                className="focus-ring h-11 w-full rounded-card border border-line bg-bg px-3 text-base text-text tnum"
              />
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between text-xs text-text-secondary">
                <label htmlFor="agent-brief-focus">关注重点（可选）</label>
                <span className={cx('tnum', briefFocusLen > MAX_AGENT_BRIEF_FOCUS_LEN && 'text-danger')}>
                  {briefFocusLen}/{MAX_AGENT_BRIEF_FOCUS_LEN}
                </span>
              </div>
              <input
                id="agent-brief-focus"
                data-testid="agent-brief-focus-input"
                type="text"
                value={briefFocus}
                aria-invalid={Boolean(briefError)}
                onChange={(e) => {
                  setBriefFocus(e.target.value)
                  if (briefError) setBriefError(null)
                }}
                placeholder="例如：关注近 7 天举报队列与高优提案趋势"
                className="focus-ring h-11 w-full rounded-card border border-line bg-bg px-3 text-base text-text"
              />
            </div>

            {briefError ? (
              <p role="alert" data-testid="agent-brief-error" className="text-xs text-danger">
                {briefError}
              </p>
            ) : null}

            <div className="mt-auto pt-1">
              <Button
                type="submit"
                variant="primary"
                data-testid="agent-brief-submit"
                disabled={briefBusy}
                className="w-full"
              >
                {briefBusy ? '提交中…' : '生成运营简报'}
              </Button>
            </div>
          </form>
        </section>

        {/* 运维问答卡片 */}
        <section
          aria-labelledby="agent-ask-heading"
          className="flex flex-col rounded-card border border-line bg-surface p-4"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <MessageSquare size={18} strokeWidth={1.5} aria-hidden className="text-text-secondary" />
              <h2 id="agent-ask-heading" className="text-base font-semibold text-text">
                运维问答（ask）
              </h2>
            </div>
            {askSessionId ? (
              <button
                type="button"
                data-testid="agent-ask-new-session"
                onClick={() => setAskSessionId(null)}
                className="focus-ring inline-flex min-h-11 cursor-pointer items-center rounded-card px-3 text-xs text-text-secondary hover:bg-subtle hover:text-text"
              >
                新会话（当前 {shortId(askSessionId)}）
              </button>
            ) : null}
          </div>
          <p className="mt-1 rounded-card border border-line bg-bg px-3 py-2 text-xs text-text-secondary">
            安全约定：仅限管理员手写问题（1–500 字），请勿粘贴用户 UGC 原文；如需排查具体内容，请只填写目标 ID。
          </p>

          <form onSubmit={handleTriggerAsk} className="mt-3 flex flex-1 flex-col space-y-3" noValidate>
            <div>
              <div className="mb-1 flex items-center justify-between text-xs text-text-secondary">
                <label htmlFor="agent-ask-question">管理员手写问题</label>
                <span className={cx('tnum', askCodePoints > MAX_AGENT_ASK_LEN && 'text-danger')}>
                  {askCodePoints}/{MAX_AGENT_ASK_LEN}
                </span>
              </div>
              <textarea
                id="agent-ask-question"
                data-testid="agent-ask-question-input"
                rows={4}
                value={askQuestion}
                onChange={(e) => {
                  setAskQuestion(e.target.value)
                  if (askError) setAskError(null)
                }}
                aria-invalid={Boolean(askError)}
                placeholder="例如：汇总当前待审队列水位与近 24 小时异常原因"
                className="focus-ring w-full rounded-card border border-line bg-bg px-3 py-2 text-base text-text"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-text-secondary">截止时长上限</span>
              <RangeSwitch
                label="问答截止时长"
                options={ASK_DEADLINE_OPTIONS}
                value={askDeadlineS}
                onChange={setAskDeadlineS}
                testIdPrefix="agent-ask-deadline"
              />
            </div>

            {askError ? (
              <p role="alert" data-testid="agent-ask-error" className="text-xs text-danger">
                {askError}
              </p>
            ) : null}

            <div className="mt-auto pt-1">
              <Button
                type="submit"
                variant="primary"
                data-testid="agent-ask-submit"
                disabled={askBusy || askCodePoints === 0}
                className="w-full"
              >
                {askBusy ? '提交中…' : '发起运维问答'}
              </Button>
            </div>
          </form>
        </section>
      </div>

      {/* 实时追踪与核对结果卡片 */}
      {tracked ? (
        <section
          aria-label="最近触发的运行结果"
          data-testid="agent-ops-result-card"
          className="space-y-3 rounded-card border border-line bg-surface p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <FileCheck2 size={18} strokeWidth={1.5} aria-hidden className="text-text-secondary" />
              <span className="text-sm font-semibold text-text">
                {AGENT_GRAPH_LABELS[tracked.graph]}结果
              </span>
              <span className="rounded-full border border-line-strong bg-bg px-2.5 py-0.5 font-medium text-text tnum">
                {shortId(tracked.runId)}
              </span>
              {tracked.detail ? (
                <span
                  data-testid="agent-ops-result-status"
                  className="rounded-full bg-subtle px-2.5 py-0.5 font-medium text-text"
                >
                  {AGENT_RUN_STATUS_LABELS[tracked.detail.status]}
                </span>
              ) : (
                <span className="rounded-full bg-subtle px-2.5 py-0.5 text-text-secondary">执行中…</span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="secondary"
                data-testid="agent-ops-result-refresh"
                onClick={() => trackRun(tracked.runId, tracked.graph)}
              >
                刷新结果
              </Button>
              <Button
                variant="secondary"
                data-testid="agent-ops-result-inspect-run"
                onClick={() => onInspectRun(tracked.runId)}
              >
                查看运行轨迹
              </Button>
              {tracked.detail && tracked.detail.proposals.some((p) => p.status === 'pending') ? (
                <Button variant="secondary" onClick={onJumpProposals}>
                  <span className="tnum">
                    去审批提案（{tracked.detail.proposals.filter((p) => p.status === 'pending').length}）
                  </span>
                </Button>
              ) : null}
            </div>
          </div>

          {tracked.error ? (
            <p role="alert" className="text-xs text-danger">
              {tracked.error}
            </p>
          ) : null}

          {verifiedOutput ? (
            <div
              data-testid="agent-ops-verified-output"
              className="space-y-1.5 rounded-card border border-line bg-bg p-3.5"
            >
              <p className="text-xs font-medium text-text-secondary">
                已过核对闸门（来源：{verifiedOutput.source}；绝不展示未核对中间稿）
              </p>
              <p className="whitespace-pre-wrap text-sm leading-relaxed text-text [overflow-wrap:anywhere]">
                {verifiedOutput.text}
              </p>
            </div>
          ) : (
            <p className="rounded-card bg-subtle px-3.5 py-3 text-xs text-text-secondary">
              {tracked.detail?.status === 'failed'
                ? '运行已失败，请点击右侧「查看运行轨迹」排查步骤与死信原因。'
                : '正在按只读工具计划取数并执行核对闸门，完成后将自动展示核对后的正式文本…'}
            </p>
          )}

          {tracked.detail && tracked.detail.proposals.length > 0 ? (
            <div className="space-y-1.5">
              <p className="text-xs font-medium text-text-secondary">本次生成的待审提案</p>
              <ul className="flex flex-wrap gap-2">
                {tracked.detail.proposals.map((p) => (
                  <li
                    key={p.id}
                    className="rounded-full border border-line-strong bg-bg px-3 py-1 text-xs text-text tnum"
                  >
                    #{p.slot + 1} {AGENT_PROPOSAL_KIND_LABELS[p.kind]} · {AGENT_PROPOSAL_STATUS_LABELS[p.status]}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {tracked.liveEvents.length > 0 ? (
            <div className="space-y-1 border-t border-line pt-2.5">
              <p className="text-xs text-text-secondary">实时步骤事件</p>
              <div className="flex flex-wrap gap-1.5 text-xs tnum">
                {tracked.liveEvents.slice(-6).map((ev, i) => (
                  <span key={`${ev.runId}-${ev.seq}-${i}`} className="rounded-full bg-subtle px-2.5 py-0.5 text-text">
                    #{ev.seq} {ev.node} · {AGENT_EVENT_STATUS_LABELS[ev.status]} ({formatDurationMs(ev.ms)})
                  </span>
                ))}
              </div>
            </div>
          ) : null}
        </section>
      ) : null}

      {/* 最近简报与问答记录 */}
      <section aria-labelledby="agent-ops-recent-heading" className="space-y-2.5">
        <h2 id="agent-ops-recent-heading" className="text-sm font-semibold text-text">
          近期简报与问答记录
        </h2>
        {recentLoading ? (
          <div className="h-24 rounded-card border border-line bg-surface motion-safe:animate-pulse" aria-busy="true" />
        ) : recentRuns.length === 0 ? (
          <EmptyState title="暂无简报或问答历史" hint="在上方提交一次简报或运维问答后，记录会自动出现在这里。" />
        ) : (
          <ul className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">
            {recentRuns.map((run) => (
              <li key={run.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full border border-line-strong bg-bg px-2 py-0.5 font-medium text-text">
                    {AGENT_GRAPH_LABELS[run.graph] ?? run.graph}
                  </span>
                  <span className="rounded-full bg-subtle px-2 py-0.5 text-text-secondary">
                    {AGENT_RUN_STATUS_LABELS[run.status]}
                  </span>
                  <span className="text-text tnum">{shortId(run.id)}</span>
                  <span className="text-text-secondary tnum">{formatAdminTime(run.createdAt)}</span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => trackRun(run.id, run.graph === 'brief' ? 'brief' : 'ask')}
                    className="focus-ring min-h-11 cursor-pointer rounded-card px-2.5 text-xs font-medium text-text hover:bg-subtle"
                  >
                    查看结果
                  </button>
                  <button
                    type="button"
                    onClick={() => onInspectRun(run.id)}
                    className="focus-ring min-h-11 cursor-pointer rounded-card px-2.5 text-xs text-text-secondary hover:bg-subtle hover:text-text"
                  >
                    步骤轨迹
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
