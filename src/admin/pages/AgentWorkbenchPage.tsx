import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { clsx as cx } from 'clsx'
import { RefreshCw } from 'lucide-react'
import { AdminApiError, readSessionAdminToken } from '../client'
import { createAgentAdminClient, type SseConnectionState } from '../agentClient'
import type { AgentBreakerView, AgentGraph, AgentHealthView, SafeAgentSseEvent } from '../agentLib'
import { AdminPageHeader, AdminRefreshButton } from '../components/AdminPageHeader'
import { AgentBreakerEventsTab } from '../components/agent/AgentBreakerEventsTab'
import { AgentHealthStrip } from '../components/agent/AgentHealthStrip'
import { AgentOpsToolsTab } from '../components/agent/AgentOpsToolsTab'
import { AgentProposalsTab } from '../components/agent/AgentProposalsTab'
import { AgentRunsTab } from '../components/agent/AgentRunsTab'

type WorkbenchSubTab = 'proposals' | 'ops-tools' | 'runs' | 'breaker'

const SUB_TABS: ReadonlyArray<{ key: WorkbenchSubTab; label: string }> = [
  { key: 'proposals', label: '提案审单' },
  { key: 'ops-tools', label: '简报与问答' },
  { key: 'runs', label: '运行与轨迹' },
  { key: 'breaker', label: '熔断与实时流' },
]

const MAX_EVENT_BUFFER = 60

export interface AgentWorkbenchPageProps {
  onToast: (msg: string) => void
  onUnauthorized: () => void
}

/**
 * V-AgentReviewer 独立管理工作台（Stage 3）：
 * - 懒加载模块，主站首包 0B 增量；
 * - 统一通过 `X-GS-Admin-Token` 头访问 `/api/admin/agent/*`（含 `fetch` ReadableStream SSE 与 JSONL 下载）；
 * - 绝不展示未核对 `draft`、绝不泄露原文/坐标/PII。
 */
export function AgentWorkbenchPage({ onToast, onUnauthorized }: AgentWorkbenchPageProps) {
  const client = useMemo(
    () => createAgentAdminClient(readSessionAdminToken, onUnauthorized),
    [onUnauthorized],
  )

  const [subTab, setSubTab] = useState<WorkbenchSubTab>('proposals')
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null)

  const [health, setHealth] = useState<AgentHealthView | null>(null)
  const [breaker, setBreaker] = useState<AgentBreakerView | null>(null)
  const [metaLoading, setMetaLoading] = useState(true)
  const [metaError, setMetaError] = useState<string | null>(null)
  const [refreshToken, setRefreshToken] = useState(0)

  const [sseEnabled, setSseEnabled] = useState(true)
  const [sseGraphFilter, setSseGraphFilter] = useState<'all' | AgentGraph>('all')
  const [sseState, setSseState] = useState<SseConnectionState>('connecting')
  const [sseError, setSseError] = useState<string | null>(null)
  const [events, setEvents] = useState<Array<SafeAgentSseEvent & { _key: number }>>([])
  const eventKeyRef = useRef(0)

  const tabRefs = useRef<Array<HTMLButtonElement | null>>([])
  const debouncedRefreshRef = useRef<number | null>(null)

  const loadMeta = useCallback(async () => {
    setMetaLoading(true)
    setMetaError(null)
    try {
      const [h, b] = await Promise.all([client.getHealth(), client.getBreaker()])
      setHealth(h)
      setBreaker(b)
    } catch (err) {
      setMetaError(err instanceof AdminApiError ? err.message : '加载 Agent 健康与熔断状态失败')
    } finally {
      setMetaLoading(false)
    }
  }, [client])

  useEffect(() => {
    let alive = true
    Promise.all([client.getHealth(), client.getBreaker()])
      .then(([h, b]) => {
        if (!alive) return
        setHealth(h)
        setBreaker(b)
        setMetaError(null)
      })
      .catch((err) => {
        if (!alive) return
        setMetaError(err instanceof AdminApiError ? err.message : '加载 Agent 健康与熔断状态失败')
      })
      .finally(() => {
        if (alive) setMetaLoading(false)
      })
    return () => {
      alive = false
    }
  }, [client])

  const scheduleAutoRefresh = useCallback(() => {
    if (debouncedRefreshRef.current !== null) return
    debouncedRefreshRef.current = window.setTimeout(() => {
      debouncedRefreshRef.current = null
      void loadMeta()
      setRefreshToken((n) => n + 1)
    }, 350)
  }, [loadMeta])

  useEffect(() => {
    return () => {
      if (debouncedRefreshRef.current !== null) {
        window.clearTimeout(debouncedRefreshRef.current)
        debouncedRefreshRef.current = null
      }
    }
  }, [])

  // SSE 实时事件流订阅（严格经 X-GS-Admin-Token 请求头 + fetch ReadableStream）
  useEffect(() => {
    if (!sseEnabled) return
    const handle = client.subscribeEvents(
      { graph: sseGraphFilter },
      {
        onStateChange(nextState, err) {
          setSseState(nextState)
          setSseError(err ?? null)
        },
        onEvent(event) {
          const nextKey = ++eventKeyRef.current
          setEvents((prev) => [{ ...event, _key: nextKey }, ...prev].slice(0, MAX_EVENT_BUFFER))
          if (
            event.status === 'done' ||
            event.status === 'waiting_human' ||
            event.status === 'dead_letter' ||
            event.status === 'dead_letter_failed'
          ) {
            scheduleAutoRefresh()
          }
        },
      },
    )
    return () => {
      handle.close()
    }
  }, [client, sseEnabled, sseGraphFilter, scheduleAutoRefresh])

  const effectiveSseState: SseConnectionState = sseEnabled ? sseState : 'closed'
  const effectiveSseError: string | null = sseEnabled ? sseError : null

  function handleManualRefresh() {
    void loadMeta()
    setRefreshToken((n) => n + 1)
  }

  function handleInspectRun(runId: string) {
    setSelectedRunId(runId)
    setSubTab('runs')
  }

  function handleSubTabKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const idx = SUB_TABS.findIndex((t) => t.key === subTab)
    let next = -1
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = (idx + 1) % SUB_TABS.length
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = (idx - 1 + SUB_TABS.length) % SUB_TABS.length
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = SUB_TABS.length - 1
    if (next < 0) return
    event.preventDefault()
    const picked = SUB_TABS[next]
    if (!picked) return
    setSubTab(picked.key)
    tabRefs.current[next]?.focus()
  }

  return (
    <div
      className="mx-auto max-w-[1160px] space-y-4 px-4 py-5 lg:space-y-5 lg:px-6 lg:py-6"
      data-testid="admin-agent-page"
    >
      <AdminPageHeader
        title="Agent 审核与运维"
        description="公域内容审单提案队列、只读运营简报与运维问答、运行轨迹回放导出、方案 B 熔断与实时事件流。"
        actions={
          <AdminRefreshButton
            label="刷新 Agent 工作台"
            testId="agent-workbench-refresh"
            busy={metaLoading}
            onClick={handleManualRefresh}
            icon={
              <RefreshCw
                size={18}
                strokeWidth={1.5}
                aria-hidden
                className={cx(metaLoading && 'motion-safe:animate-spin')}
              />
            }
          />
        }
      />

      {metaError ? (
        <div
          role="alert"
          data-testid="agent-meta-error"
          className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-line bg-surface px-4 py-2.5 text-sm"
        >
          <span className="text-danger">{metaError}</span>
          <button
            type="button"
            onClick={() => void loadMeta()}
            className="focus-ring min-h-11 cursor-pointer rounded-card bg-subtle px-4 text-sm font-medium text-text hover:opacity-85"
          >
            重试
          </button>
        </div>
      ) : null}

      <AgentHealthStrip
        health={health}
        breaker={breaker}
        loading={metaLoading}
        sseState={effectiveSseState}
        sseEnabled={sseEnabled}
        sseError={effectiveSseError}
        eventCount={events.length}
        onToggleSse={() => setSseEnabled((v) => !v)}
        onOpenBreaker={() => setSubTab('breaker')}
      />

      {/* 子标签页（中性选中态，roving tabindex + 方向键，零强调色） */}
      <div
        role="tablist"
        aria-label="Agent 工作台子分区"
        onKeyDown={handleSubTabKeyDown}
        className="flex gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none]"
      >
        {SUB_TABS.map((tab, index) => {
          const selected = subTab === tab.key
          const badge =
            tab.key === 'proposals' && health && health.queues.pendingProposals > 0
              ? health.queues.pendingProposals
              : tab.key === 'breaker' && breaker?.state === 'tripped'
                ? '熔断'
                : null
          return (
            <button
              key={tab.key}
              ref={(el) => {
                tabRefs.current[index] = el
              }}
              id={`agent-subtab-${tab.key}`}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={`agent-tabpanel-${tab.key}`}
              tabIndex={selected ? 0 : -1}
              data-testid={`agent-subtab-${tab.key}`}
              onClick={() => setSubTab(tab.key)}
              className={cx(
                'focus-ring-inset inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-2 rounded-card px-4 text-sm transition-colors duration-micro',
                selected
                  ? 'border border-line-strong bg-surface font-medium text-text'
                  : 'bg-subtle text-text-secondary hover:text-text',
              )}
            >
              <span>{tab.label}</span>
              {badge !== null ? (
                <span
                  className={cx(
                    'rounded-full px-2 py-0.5 text-xs font-medium tnum',
                    badge === '熔断'
                      ? 'border border-danger text-danger'
                      : 'border border-line-strong bg-bg text-text',
                  )}
                >
                  {badge}
                </span>
              ) : null}
            </button>
          )
        })}
      </div>

      <div
        id={`agent-tabpanel-${subTab}`}
        role="tabpanel"
        aria-labelledby={`agent-subtab-${subTab}`}
      >
        {subTab === 'proposals' ? (
          <AgentProposalsTab
            client={client}
            refreshToken={refreshToken}
            onToast={onToast}
            onMutated={() => void loadMeta()}
            onInspectRun={handleInspectRun}
          />
        ) : null}

        {subTab === 'ops-tools' ? (
          <AgentOpsToolsTab
            client={client}
            refreshToken={refreshToken}
            onToast={onToast}
            onMutated={() => {
              void loadMeta()
              setRefreshToken((n) => n + 1)
            }}
            onInspectRun={handleInspectRun}
            onJumpProposals={() => setSubTab('proposals')}
          />
        ) : null}

        {subTab === 'runs' ? (
          <AgentRunsTab
            client={client}
            refreshToken={refreshToken}
            selectedRunId={selectedRunId}
            onSelectRun={setSelectedRunId}
            onToast={onToast}
          />
        ) : null}

        {subTab === 'breaker' ? (
          <AgentBreakerEventsTab
            client={client}
            breaker={breaker}
            breakerLoading={metaLoading}
            sseState={effectiveSseState}
            sseEnabled={sseEnabled}
            sseError={effectiveSseError}
            sseGraphFilter={sseGraphFilter}
            events={events}
            onSseGraphChange={setSseGraphFilter}
            onToggleSse={() => setSseEnabled((v) => !v)}
            onClearEvents={() => setEvents([])}
            onInspectRun={handleInspectRun}
            onRefreshBreaker={loadMeta}
            onToast={onToast}
          />
        ) : null}
      </div>
    </div>
  )
}
