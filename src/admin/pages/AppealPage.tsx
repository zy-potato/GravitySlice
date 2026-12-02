import { useEffect, useRef, useState, type FormEvent } from 'react'
import { clsx as cx } from 'clsx'
import { Inbox } from 'lucide-react'
import { Button } from '@/components/Button'
import type { AdminAppealView, AdminClient } from '../client'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { DetailPanel } from '../components/DetailPanel'
import {
  APPEAL_STATUS_LABELS,
  formatAdminTime,
  formatPenaltyBrief,
  sanitizeAdminDisplayText,
  shortId,
  validateTextLength,
} from '../lib'

export interface AppealPageProps {
  client: AdminClient
  onRefreshStats: () => void
  onToast: (msg: string) => void
  onInspectUser: (userIdOrSliceId: string) => void
}

export function AppealPage({ client, onRefreshStats, onToast, onInspectUser }: AppealPageProps) {
  const h1Ref = useRef<HTMLHeadingElement>(null)

  const [statusFilter, setStatusFilter] = useState<'pending' | 'all'>('pending')
  const [reloadTick, setReloadTick] = useState(0)
  const [listState, setListState] = useState<{
    key: string
    items: AdminAppealView[]
    error: string | null
  } | null>(null)

  const queryKey = `${statusFilter}:${reloadTick}`
  const loading = listState?.key !== queryKey
  const loadError = listState?.key === queryKey ? listState.error : null
  const items = listState?.key === queryKey ? listState.items : []

  const [selected, setSelected] = useState<AdminAppealView | null>(null)
  const [decision, setDecision] = useState<'approve' | 'reject'>('approve')
  const [note, setNote] = useState('')
  const [decideError, setDecideError] = useState<string | null>(null)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    h1Ref.current?.focus()
  }, [])

  useEffect(() => {
    let alive = true
    client
      .listAppeals({ status: statusFilter, limit: 20 })
      .then((res) => {
        if (alive) setListState({ key: queryKey, items: res.items, error: null })
      })
      .catch((err) => {
        if (alive) {
          setListState({
            key: queryKey,
            items: [],
            error: err instanceof Error ? err.message : '加载申诉列表失败',
          })
        }
      })
    return () => {
      alive = false
    }
  }, [client, statusFilter, queryKey])

  function handlePrepareDecide(event: FormEvent) {
    event.preventDefault()
    setDecideError(null)
    if (note.trim()) {
      const check = validateTextLength(note, 1, 300, '裁决备注')
      if (!check.ok) {
        setDecideError(check.error)
        return
      }
    }
    setConfirmOpen(true)
  }

  async function executeDecide() {
    if (!selected || submitting) return
    setSubmitting(true)
    setDecideError(null)
    try {
      await client.decideAppeal(selected.id, {
        decision,
        ...(note.trim() ? { note: note.trim() } : {}),
      })
      setConfirmOpen(false)
      setSelected(null)
      setReloadTick((t) => t + 1)
      onRefreshStats()
      onToast(decision === 'approve' ? '申诉已通过并自动解封' : '已驳回申诉')
    } catch (err) {
      setConfirmOpen(false)
      setDecideError(err instanceof Error ? err.message : '处理申诉失败')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="flex min-h-dvh flex-col lg:flex-row">
      <div className="min-w-0 flex-1 px-4 py-5 lg:px-6 lg:py-6">
        <header className="mb-5">
          <h1 ref={h1Ref} tabIndex={-1} className="text-xl font-semibold outline-none">
            申诉处理
          </h1>
          <p className="mt-1 text-xs text-text-secondary">
            审核被禁言或封禁用户的申诉请求；选择「通过」将在同一事务内自动解封原处罚。
          </p>
        </header>

        <div className="mb-4 flex gap-1.5" role="tablist" aria-label="申诉状态筛选">
          {([
            { key: 'pending', label: '待处理' },
            { key: 'all', label: '全部记录' },
          ] as const).map((t) => (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={statusFilter === t.key}
              data-testid={`appeal-filter-${t.key}`}
              onClick={() => setStatusFilter(t.key)}
              className={cx(
                'focus-ring inline-flex min-h-11 cursor-pointer items-center rounded-full px-3.5 text-xs',
                statusFilter === t.key
                  ? 'border border-line-strong bg-surface font-medium text-text'
                  : 'bg-subtle text-text-secondary',
              )}
            >
              {t.label}
            </button>
          ))}
        </div>

        {loading ? (
          <div className="rounded-card border border-line bg-surface p-6 text-sm text-text-secondary">
            正在加载申诉列表…
          </div>
        ) : loadError ? (
          <div role="alert" className="flex items-center justify-between rounded-card border border-line bg-surface p-4">
            <p className="text-sm text-danger">{loadError}</p>
            <Button variant="secondary" onClick={() => setReloadTick((t) => t + 1)}>
              重试
            </Button>
          </div>
        ) : items.length === 0 ? (
          <div
            data-testid="appeal-empty"
            className="flex flex-col items-center justify-center rounded-card border border-line bg-surface py-12 text-center"
          >
            <Inbox size={20} strokeWidth={1.5} className="text-text-secondary" aria-hidden />
            <p className="mt-2 text-sm text-text-secondary">没有待处理的申诉</p>
          </div>
        ) : (
          <ul
            data-testid="appeal-list"
            className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface"
          >
            {items.map((item) => {
              const isSelected = selected?.id === item.id
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    data-testid="appeal-row"
                    data-appeal-id={item.id}
                    onClick={() => {
                      setSelected(item)
                      setDecision('approve')
                      setNote('')
                      setDecideError(null)
                    }}
                    className={cx(
                      'focus-ring-inset flex min-h-11 w-full cursor-pointer flex-col gap-1 px-4 py-3 text-left sm:flex-row sm:items-center sm:justify-between',
                      isSelected ? 'bg-subtle' : 'hover:bg-subtle',
                    )}
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-medium text-text">{item.user.name}</span>
                        <span className="text-xs text-text-secondary tnum">
                          ({item.user.sliceId ?? shortId(item.user.id)})
                        </span>
                        <span className="rounded-full bg-subtle px-2 py-0.5 text-xs text-text-secondary">
                          {APPEAL_STATUS_LABELS[item.status]}
                        </span>
                      </div>
                      <p className="truncate text-xs text-text-secondary">
                        申诉：{sanitizeAdminDisplayText(item.reason)}
                      </p>
                    </div>
                    <div className="shrink-0 text-xs text-text-secondary tnum">
                      <span>{formatPenaltyBrief(item.penalty)}</span> · <span>{formatAdminTime(item.createdAt)}</span>
                    </div>
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </div>

      <DetailPanel
        open={selected !== null}
        title="申诉详情与裁决"
        testId="appeal-detail-panel"
        onClose={() => setSelected(null)}
      >
        {selected ? (
          <div className="space-y-5">
            <section className="space-y-1.5 rounded-card border border-line bg-bg p-3.5 text-sm">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-text">
                  {selected.user.name}{' '}
                  <span className="text-xs font-normal text-text-secondary tnum">
                    ({selected.user.sliceId ?? shortId(selected.user.id)})
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => onInspectUser(selected.user.sliceId ?? selected.user.id)}
                  className="focus-ring cursor-pointer rounded-card px-2 py-1 text-xs font-medium text-accent hover:bg-subtle"
                >
                  查看账号
                </button>
              </div>
              <p className="text-xs text-text-secondary tnum">提交于 {formatAdminTime(selected.createdAt)}</p>
            </section>

            <section className="space-y-1.5">
              <h3 className="text-xs font-medium text-text-secondary">用户申诉理由</h3>
              <div
                data-testid="appeal-detail-reason"
                className="rounded-card border border-line bg-bg p-3.5 text-sm whitespace-pre-wrap text-text"
              >
                {sanitizeAdminDisplayText(selected.reason)}
              </div>
            </section>

            <section className="space-y-1.5">
              <h3 className="text-xs font-medium text-text-secondary">原处罚记录</h3>
              <div className="space-y-1 rounded-card border border-line bg-bg p-3.5 text-xs">
                <p className="font-medium text-text">{formatPenaltyBrief(selected.penalty)}</p>
                <p className="text-text-secondary">原处罚理由：{selected.penalty.reason}</p>
                <p className="text-text-secondary tnum">开始时间：{formatAdminTime(selected.penalty.startsAt)}</p>
              </div>
            </section>

            {selected.status === 'pending' ? (
              <form onSubmit={handlePrepareDecide} className="space-y-4 border-t border-line pt-4" noValidate>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    data-testid="appeal-choice-approve"
                    aria-pressed={decision === 'approve'}
                    onClick={() => setDecision('approve')}
                    className={cx(
                      'focus-ring min-h-11 cursor-pointer rounded-card border px-3 text-sm font-medium',
                      decision === 'approve'
                        ? 'border-line-strong bg-subtle text-text'
                        : 'border-line bg-bg text-text-secondary',
                    )}
                  >
                    通过（自动解封）
                  </button>
                  <button
                    type="button"
                    data-testid="appeal-choice-reject"
                    aria-pressed={decision === 'reject'}
                    onClick={() => setDecision('reject')}
                    className={cx(
                      'focus-ring min-h-11 cursor-pointer rounded-card border px-3 text-sm font-medium',
                      decision === 'reject'
                        ? 'border-line-strong bg-subtle text-text'
                        : 'border-line bg-bg text-text-secondary',
                    )}
                  >
                    驳回申诉
                  </button>
                </div>

                <div>
                  <label htmlFor="appeal-decision-note" className="mb-1 block text-xs text-text-secondary">
                    裁决备注（选填，≤300 字）
                  </label>
                  <input
                    id="appeal-decision-note"
                    type="text"
                    data-testid="appeal-note-input"
                    maxLength={300}
                    placeholder="填写核实说明"
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    className="focus-ring h-11 w-full rounded-card bg-subtle px-3 text-sm text-text outline-none"
                  />
                </div>

                {decideError ? (
                  <p role="alert" data-testid="appeal-inline-error" className="text-xs text-danger">
                    {decideError}
                  </p>
                ) : null}

                <Button
                  type="submit"
                  variant={decision === 'approve' ? 'primary' : 'danger'}
                  data-testid="appeal-decide-submit"
                  className="w-full"
                >
                  {decision === 'approve' ? '通过申诉并解封' : '驳回该申诉'}
                </Button>
              </form>
            ) : (
              <div className="rounded-card bg-subtle px-3.5 py-2.5 text-xs text-text-secondary">
                裁决结果：{APPEAL_STATUS_LABELS[selected.status]}
                {selected.decisionNote ? ` · 备注：${selected.decisionNote}` : ''}
              </div>
            )}
          </div>
        ) : null}
      </DetailPanel>

      <ConfirmDialog
        open={confirmOpen}
        title={decision === 'approve' ? '确认通过申诉并解封账号？' : '确认驳回该条申诉？'}
        description={
          decision === 'approve'
            ? '通过后将在同一数据库事务内把原处罚标记为已解封，并立即清除 Redis 封禁拦截缓存。'
            : '驳回后原处罚继续生效，该次处罚不再接受重复待审申诉。'
        }
        confirmLabel={decision === 'approve' ? '确认通过并解封' : '确认驳回'}
        danger={decision === 'reject'}
        busy={submitting}
        onCancel={() => setConfirmOpen(false)}
        onConfirm={() => void executeDecide()}
      />
    </div>
  )
}
