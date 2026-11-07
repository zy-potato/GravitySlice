import type { LucideIcon } from 'lucide-react'
import { Button } from '@/components/Button'

export interface EmptyStateProps {
  icon: LucideIcon
  title: string
  description: string
  actionLabel?: string
  onAction?: () => void
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  actionLabel,
  onAction,
}: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center px-8 py-12 text-center">
      <span className="mb-4 flex size-12 items-center justify-center rounded-full bg-subtle text-text-secondary">
        <Icon size={20} strokeWidth={1.5} />
      </span>
      <p className="text-base font-medium">{title}</p>
      <p className="mt-1 text-sm text-text-secondary">{description}</p>
      {actionLabel ? (
        <Button className="mt-6 px-6" onClick={onAction}>
          {actionLabel}
        </Button>
      ) : null}
    </div>
  )
}
