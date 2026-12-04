import type { ReactNode } from 'react'
import { Inbox } from 'lucide-react'

/**
 * 后台列表通用状态（V1.3-6b 第④批）：各队列页的加载骨架与空状态长得一样。
 * 骨架只在 motion-safe 下闪烁；读屏只念一句「正在加载…」。
 */
export function ListSkeleton({ label, rows = 4 }: { label: string; rows?: number }) {
  return (
    <div aria-busy="true">
      <p className="sr-only" role="status">
        {label}
      </p>
      <ul className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface" aria-hidden>
        {Array.from({ length: rows }, (_, i) => (
          <li key={i} className="flex items-center gap-3 px-4 py-3.5">
            <span className="h-5 w-12 shrink-0 rounded-full bg-subtle motion-safe:animate-pulse" />
            <span className="h-3.5 flex-1 rounded-full bg-subtle motion-safe:animate-pulse" style={{ maxWidth: `${70 - i * 9}%` }} />
            <span className="ml-auto hidden h-3.5 w-28 rounded-full bg-subtle motion-safe:animate-pulse sm:block" />
          </li>
        ))}
      </ul>
    </div>
  )
}

export function EmptyState({
  title,
  hint,
  testId,
  icon,
}: {
  title: string
  hint?: ReactNode
  testId?: string
  icon?: ReactNode
}) {
  return (
    <div
      data-testid={testId}
      className="flex flex-col items-center justify-center rounded-card border border-line bg-surface px-6 py-12 text-center"
    >
      <span className="text-text-secondary">{icon ?? <Inbox size={20} strokeWidth={1.5} aria-hidden />}</span>
      <p className="mt-2 text-sm text-text">{title}</p>
      {hint ? <p className="mt-1 max-w-sm text-xs text-text-secondary">{hint}</p> : null}
    </div>
  )
}
