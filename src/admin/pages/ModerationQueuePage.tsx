import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { clsx as cx } from 'clsx'
import { ShieldCheck } from 'lucide-react'
import { Button } from '@/components/Button'
import { AdminApiError, type AdminClient, type AdminModerationTaskView } from '../client'
import { AdminPageHeader } from '../components/AdminPageHeader'
import { EmptyState, ListSkeleton } from '../components/AdminStates'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { formatAdminTime } from '../lib'

export function ModerationQueuePage({
  client,
  onToast,
}: {
  client: AdminClient
  onToast: (msg: string) => void
}) {
  const [statusFilter, setStatusFilter] = useState<'pending' | 'all'>('pending')
  const [items, setItems] = useState<AdminModerationTaskView[]>([])
  const [pendingCount, setPendingCount] = useState(0)
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [noteById, setNoteById] = useState<Record<string, string>>({})
  const [rejectTarget, setRejectTarget] = useState<AdminModerationTaskView | null>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const filterRefs = useRef<Array<HTMLButtonElement | null>>([])

  const load = useCallback(async () => {
    try {
      const res = await client.listModerationTasks({ status: statusFilter, limit: 30 })
      setItems(res.items)
      setPendingCount(res.pendingCount)
    } catch (err) {
      onToast(err instanceof AdminApiError ? err.message : '加载机审队列失败')
    } finally {
      setLoading(false)
    }
  }, [client, statusFilter, onToast])

  useEffect(() => {
    let alive = true
    client
      .listModerationTasks({ status: statusFilter, limit: 30 })
      .then((res) => {
        if (!alive) return
        setItems(res.items)
        setPendingCount(res.pendingCount)
      })
      .catch((err) => {
        if (!alive) return
        onToast(err instanceof AdminApiError ? err.message : '加载机审队列失败')
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [client, statusFilter, onToast])

  async function handleDecide(taskId: string, decision: 'approve' | 'reject') {
    setBusyId(taskId)
    try {
      await client.decideModerationTask(taskId, { decision, note: noteById[taskId]?.trim() || undefined })
      onToast(decision === 'approve' ? '已放行恢复内容' : '已确认违规下架')
      await load()
    } catch (err) {
      onToast(err instanceof AdminApiError ? err.message : '处置失败')
    } finally {
      setBusyId(null)
    }
  }

  const filters = [
    { key: 'pending', label: '待复审' },
    { key: 'all', label: '全部记录' },
  ] as const

  function handleFilterKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const idx = filters.findIndex((f) => f.key === statusFilter)
    let next = -1
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = (idx + 1) % filters.length
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = (idx - 1 + filters.length) % filters.length
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = filters.length - 1
    if (next < 0) return
    event.preventDefault()
    const picked = filters[next]
    if (!picked) return
    if (picked.key !== statusFilter) {
      setLoading(true)
      setStatusFilter(picked.key)
    }
    filterRefs.current[next]?.focus()
  }

  return (
    <div className="mx-auto max-w-[920px] space-y-5 px-4 py-5 lg:px-6 lg:py-6" data-testid="admin-moderation-page">
      <AdminPageHeader
        headingRef={headingRef}
        title="机审复审队列"
        description={
          <>
            当前待人工复审 <span className="font-medium text-text tnum">{pendingCount}</span> 条，高危优先
          </>
        }
      />

      {/* 与申诉、举报同款筛选胶囊（选中 = 描边 + 表面色，不用强调色；design-v1.3-6b 低 8 补齐方向键与 roving tabindex） */}
      <div className="flex gap-1.5" role="tablist" aria-label="复审状态筛选" onKeyDown={handleFilterKeyDown}>
        {filters.map((t, index) => (
          <button
            key={t.key}
            ref={(el) => {
              filterRefs.current[index] = el
            }}
            type="button"
            role="tab"
            aria-selected={statusFilter === t.key}
            tabIndex={statusFilter === t.key ? 0 : -1}
            data-testid={`moderation-filter-${t.key}`}
            onClick={() => {
              if (statusFilter === t.key) return
              setLoading(true)
              setStatusFilter(t.key)
            }}
            className={cx(
              'focus-ring inline-flex min-h-11 cursor-pointer items-center rounded-full px-3.5 text-xs transition-colors duration-micro',
              statusFilter === t.key
                ? 'border border-line-strong bg-surface font-medium text-text'
                : 'bg-subtle text-text-secondary hover:text-text',
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      {loading ? (
        <ListSkeleton label="正在加载机审队列…" rows={3} />
      ) : items.length === 0 ? (
        <EmptyState
          icon={<ShieldCheck size={20} strokeWidth={1.5} aria-hidden />}
          title={statusFilter === 'pending' ? '没有待复审的机审任务' : '还没有机审记录'}
          hint={statusFilter === 'pending' ? '机审判为可疑的内容会先隐藏，再排到这里等人工确认。' : undefined}
        />
      ) : (
        <div className="space-y-3">
          {items.map((task) => (
            <article
              key={task.id}
              data-testid={`moderation-task-${task.id}`}
              className="rounded-card border border-line bg-surface p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-text-secondary">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full border border-line-strong bg-bg px-2.5 py-0.5 font-medium text-text">
                    {task.targetType}
                  </span>
                  <span className="tnum">风险 {task.riskLevel}</span>
                  <span>来源 {task.provider}</span>
                  {task.labels.map((l) => (
                    <span key={l} className="rounded-full bg-subtle px-2 py-0.5 text-text">
                      {l}
                    </span>
                  ))}
                </div>
                <span className="tnum">{formatAdminTime(task.createdAt)}</span>
              </div>

              <p className="mt-3 rounded-card bg-subtle px-3 py-2 text-sm text-text [overflow-wrap:anywhere]">
                {task.snippet || `目标 ID: ${task.targetId}`}
              </p>

              {task.status === 'pending' ? (
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={noteById[task.id] ?? ''}
                    onChange={(e) => setNoteById((prev) => ({ ...prev, [task.id]: e.target.value }))}
                    placeholder="可选复审备注（最多 200 字）"
                    aria-label="复审备注（可选）"
                    enterKeyHint="done"
                    maxLength={200}
                    className="focus-ring min-h-11 min-w-0 flex-1 basis-56 rounded-card border border-line bg-bg px-3 text-base"
                  />
                  <div className="flex gap-2">
                    <Button
                      variant="secondary"
                      data-testid={`moderation-approve-${task.id}`}
                      disabled={busyId === task.id}
                      onClick={() => handleDecide(task.id, 'approve')}
                    >
                      放行恢复
                    </Button>
                    <Button
                      variant="danger"
                      data-testid={`moderation-reject-${task.id}`}
                      disabled={busyId === task.id}
                      onClick={() => setRejectTarget(task)}
                    >
                      下架
                    </Button>
                  </div>
                </div>
              ) : (
                <p className="mt-3 text-xs text-text-secondary">
                  状态：<span className="font-medium text-text">{task.status === 'approved' ? '已放行' : '已下架'}</span>
                  {task.decisionNote ? ` · 备注：${task.decisionNote}` : ''}
                </p>
              )}
            </article>
          ))}
        </div>
      )}

      <ConfirmDialog
        open={rejectTarget !== null}
        title="确认下架这条内容？"
        description={
          <>
            <p>下架后内容对所有人不可见，处置会记入审计日志。</p>
            {rejectTarget?.snippet ? (
              <p className="line-clamp-2 rounded-card bg-subtle px-3 py-2 text-text [overflow-wrap:anywhere]">{rejectTarget.snippet}</p>
            ) : null}
          </>
        }
        confirmLabel="确认下架"
        busy={rejectTarget !== null && busyId === rejectTarget.id}
        onConfirm={() => {
          if (!rejectTarget) return
          void handleDecide(rejectTarget.id, 'reject').finally(() => {
            setRejectTarget(null)
            // 下架后原行移除，把焦点移到页标题避免落回 body（code-v1.3-6b L-4）
            requestAnimationFrame(() => headingRef.current?.focus({ preventScroll: true }))
          })
        }}
        onCancel={() => setRejectTarget(null)}
      />
    </div>
  )
}
