import { useState, type FormEvent } from 'react'
import { Search } from 'lucide-react'
import { Button } from '@/components/Button'
import type { AdminUserDetailView } from '../client'
import {
  formatAdminTime,
  formatPenaltyBrief,
  shortId,
  USER_STATUS_LABELS,
} from '../lib'

export interface UserPickerSearchProps {
  initialQuery?: string
  loading: boolean
  error: string | null
  onSearch: (query: string) => void
}

export function UserPickerSearch({ initialQuery = '', loading, error, onSearch }: UserPickerSearchProps) {
  const [query, setQuery] = useState(initialQuery)
  const [prevInitial, setPrevInitial] = useState(initialQuery)
  if (initialQuery !== prevInitial) {
    setPrevInitial(initialQuery)
    setQuery(initialQuery)
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault()
    const trimmed = query.trim()
    if (!trimmed || loading) return
    onSearch(trimmed)
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-2" noValidate>
      <div className="flex gap-2">
        <div className="relative min-w-0 flex-1">
          <Search
            size={18}
            strokeWidth={1.5}
            aria-hidden
            className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-text-secondary"
          />
          <input
            type="search"
            aria-label="输入引力号或用户 ID 搜索"
            data-testid="user-search-input"
            autoComplete="off"
            enterKeyHint="search"
            spellCheck={false}
            placeholder="输入引力号（如 XL12345678）或用户 UUID"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="focus-ring h-11 w-full rounded-card bg-subtle pr-3 pl-9 text-base text-text outline-none tnum"
          />
        </div>
        <Button
          type="submit"
          variant="primary"
          disabled={!query.trim() || loading}
          data-testid="user-search-submit"
        >
          {loading ? '查询中…' : '查询'}
        </Button>
      </div>
      {error ? (
        <p role="alert" data-testid="user-search-error" className="px-1 text-xs text-danger">
          {error}
        </p>
      ) : null}
    </form>
  )
}

export function UserSummaryCard({
  detail,
  actions,
}: {
  detail: AdminUserDetailView
  actions?: React.ReactNode
}) {
  const { user, activePenalty, openReportsOnUser } = detail
  return (
    <section
      aria-label="账号摘要"
      data-testid="admin-user-card"
      className="space-y-3 rounded-card border border-line bg-surface p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-base font-semibold text-text" data-testid="admin-user-name">
              {user.name}
            </span>
            <span
              data-testid="admin-user-slice-id"
              className="rounded-full bg-subtle px-2.5 py-0.5 text-xs font-medium text-text tnum"
            >
              {user.sliceId ?? '未分配引力号'}
            </span>
            <span className="rounded-full border border-line px-2.5 py-0.5 text-xs text-text-secondary">
              {USER_STATUS_LABELS[user.status]}
            </span>
          </div>
          <p className="text-xs text-text-secondary tnum">
            用户 ID：{user.id}（{shortId(user.id)}）· 创建于 {formatAdminTime(user.createdAt)}
          </p>
          {user.maskedIdentities.length > 0 ? (
            <p className="text-xs text-text-secondary tnum" data-testid="admin-user-identities">
              绑定方式：
              {user.maskedIdentities.map((idItem) => `${idItem.provider}:${idItem.maskedIdentifier}`).join(' · ')}
            </p>
          ) : (
            <p className="text-xs text-text-secondary">尚未绑定手机或邮箱</p>
          )}
          {openReportsOnUser > 0 ? (
            <p className="text-xs text-danger tnum">当前针对该账号的未处理举报：{openReportsOnUser} 条</p>
          ) : null}
        </div>
        {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
      </div>

      {activePenalty ? (
        <div
          data-testid="user-active-penalty"
          className="rounded-card border border-line-strong bg-subtle px-3 py-2.5 text-xs"
        >
          <p className="font-medium text-danger">
            当前处罚：{formatPenaltyBrief(activePenalty)}
            {activePenalty.endsAt ? ` · 到期 ${formatAdminTime(activePenalty.endsAt)}` : ' · 永久生效'}
          </p>
          <p className="mt-1 text-text-secondary">理由：{activePenalty.reason}</p>
        </div>
      ) : (
        <p data-testid="user-no-active-penalty" className="text-xs text-text-secondary">
          没有进行中的处罚
        </p>
      )}
    </section>
  )
}
