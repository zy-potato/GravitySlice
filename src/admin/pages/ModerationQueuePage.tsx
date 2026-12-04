import { useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/Button'
import { AdminApiError, type AdminClient, type AdminModerationTaskView } from '../client'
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

  return (
    <div className="mx-auto max-w-[920px] p-4 lg:p-6" data-testid="admin-moderation-page">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold">机审复审队列</h1>
          <p className="mt-0.5 text-xs text-text-secondary">
            当前待人工复审：<span className="font-medium text-text tnum">{pendingCount}</span> 条（高危优先）
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant={statusFilter === 'pending' ? 'primary' : 'secondary'}
            onClick={() => setStatusFilter('pending')}
          >
            待复审
          </Button>
          <Button
            variant={statusFilter === 'all' ? 'primary' : 'secondary'}
            onClick={() => setStatusFilter('all')}
          >
            全部记录
          </Button>
        </div>
      </div>

      {loading ? (
        <div className="mt-4 space-y-2">
          <div className="h-24 animate-pulse rounded-card bg-subtle" />
          <div className="h-24 animate-pulse rounded-card bg-subtle" />
        </div>
      ) : items.length === 0 ? (
        <div className="mt-6 rounded-card border border-line bg-surface p-8 text-center text-sm text-text-secondary">
          暂无{statusFilter === 'pending' ? '待复审' : ''}机审任务。
        </div>
      ) : (
        <div className="mt-4 space-y-3">
          {items.map((task) => (
            <article
              key={task.id}
              data-testid={`moderation-task-${task.id}`}
              className="rounded-card border border-line bg-surface p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-text-secondary">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full border border-line-strong bg-subtle px-2 py-0.5 font-medium text-text">
                    {task.targetType}
                  </span>
                  <span className="tnum">风险 {task.riskLevel}</span>
                  <span>来源 {task.provider}</span>
                  {task.labels.map((l) => (
                    <span key={l} className="rounded bg-subtle px-1.5 py-0.5 text-text">
                      {l}
                    </span>
                  ))}
                </div>
                <span className="tnum">{formatAdminTime(task.createdAt)}</span>
              </div>

              <p className="mt-2 rounded-card bg-subtle px-3 py-2 text-sm text-text [overflow-wrap:anywhere]">
                {task.snippet || `目标 ID: ${task.targetId}`}
              </p>

              {task.status === 'pending' ? (
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={noteById[task.id] ?? ''}
                    onChange={(e) => setNoteById((prev) => ({ ...prev, [task.id]: e.target.value }))}
                    placeholder="可选复审备注（最多 200 字）"
                    className="focus-ring min-h-11 flex-1 rounded-card border border-line bg-bg px-3 text-sm"
                  />
                  <Button
                    variant="secondary"
                    data-testid={`moderation-approve-${task.id}`}
                    disabled={busyId === task.id}
                    onClick={() => handleDecide(task.id, 'approve')}
                  >
                    放行恢复
                  </Button>
                  <Button
                    variant="primary"
                    data-testid={`moderation-reject-${task.id}`}
                    disabled={busyId === task.id}
                    onClick={() => handleDecide(task.id, 'reject')}
                  >
                    确认下架
                  </Button>
                </div>
              ) : (
                <p className="mt-2 text-xs text-text-secondary">
                  状态：{task.status === 'approved' ? '已放行' : '已下架'}
                  {task.decisionNote ? ` · 备注：${task.decisionNote}` : ''}
                </p>
              )}
            </article>
          ))}
        </div>
      )}
    </div>
  )
}
