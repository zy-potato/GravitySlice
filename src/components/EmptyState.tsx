import type { ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import { clsx as cx } from 'clsx'
import { Button } from '@/components/Button'

export interface EmptyStateProps {
  icon: LucideIcon
  title: string
  description: string
  actionLabel?: string
  onAction?: () => void
  /** 自定义操作区（如次级按钮）；传入时忽略 actionLabel/onAction */
  action?: ReactNode
  /** 标题的附加类名（如 break-keep：中文只在标点处断行） */
  titleClassName?: string
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  actionLabel,
  onAction,
  action,
  titleClassName,
}: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center px-8 py-12 text-center">
      <span className="mb-4 flex size-12 items-center justify-center rounded-full bg-subtle text-text-secondary">
        <Icon size={20} strokeWidth={1.5} aria-hidden />
      </span>
      <p className={cx('text-base font-medium text-balance', titleClassName)}>{title}</p>
      <p className="mt-1 text-sm text-text-secondary text-pretty">{description}</p>
      {action ? (
        <div className="mt-6">{action}</div>
      ) : actionLabel ? (
        <Button className="mt-6 px-6" onClick={onAction}>
          {actionLabel}
        </Button>
      ) : null}
    </div>
  )
}
