import { clsx as cx } from 'clsx'

export function DemoBadge({ className }: { className?: string }) {
  return (
    <span
      className={cx(
        'inline-flex h-5 shrink-0 items-center rounded-full border border-line-strong px-2 text-xs leading-none text-text-secondary',
        className,
      )}
    >
      演示
    </span>
  )
}
