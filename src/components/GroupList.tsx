import type { ReactNode } from 'react'
import { ChevronRight } from 'lucide-react'
import { clsx as cx } from 'clsx'

export interface GroupListProps {
  title?: string
  children: ReactNode
  className?: string
}

export function GroupList({ title, children, className }: GroupListProps) {
  return (
    <section className={className}>
      {title ? <h3 className="mb-2 px-4 text-xs text-text-secondary">{title}</h3> : null}
      <div className="divide-y divide-line overflow-hidden rounded-card bg-surface">
        {children}
      </div>
    </section>
  )
}

export interface GroupListItemProps {
  leading?: ReactNode
  label: string
  value?: ReactNode
  chevron?: boolean
  onClick?: () => void
}

export function GroupListItem({ leading, label, value, chevron, onClick }: GroupListItemProps) {
  const body = (
    <>
      {leading}
      <span className="min-w-0 flex-1 truncate text-sm">{label}</span>
      {value ? <span className="shrink-0 text-sm text-text-secondary">{value}</span> : null}
      {chevron ? (
        <ChevronRight size={18} strokeWidth={1.5} className="shrink-0 text-text-secondary" />
      ) : null}
    </>
  )
  const baseClass = 'flex min-h-11 w-full items-center gap-3 px-4 py-3 text-left'

  // 不可点击时渲染 div：视觉一致，但不进入 Tab 序列（避免惰性焦点陷阱）
  if (!onClick) {
    return <div className={baseClass}>{body}</div>
  }

  return (
    <button
      type="button"
      onClick={onClick}
      className={cx(
        baseClass,
        'cursor-pointer transition-[transform] duration-press ease-soft active:scale-[0.99]',
        'focus-ring',
      )}
    >
      {body}
    </button>
  )
}
