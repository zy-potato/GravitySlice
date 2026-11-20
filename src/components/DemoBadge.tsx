import type { ReactNode } from 'react'
import { clsx as cx } from 'clsx'

const base = 'inline-flex h-5 shrink-0 items-center rounded-full border px-2 text-xs leading-none text-text-secondary'

/**
 * 「演示」小徽章。quiet：描边降到 `--line`，用在一屏几十条的评论里（DESIGN §8 评论区），每条都有时不抢眼。
 */
export function DemoBadge({ className, quiet = false }: { className?: string; quiet?: boolean }) {
  return <span className={cx(base, quiet ? 'border-line' : 'border-line-strong', className)}>演示</span>
}

/**
 * 与 `DemoBadge quiet` 同款的身份小标：评论里的「作者」「我」（DESIGN §8 评论区）。不缩、不换行，长代号由前面的名字截断让位。
 */
export function QuietTag({ children, className, testId }: { children: ReactNode; className?: string; testId?: string }) {
  return (
    <span className={cx(base, 'border-line', className)} data-testid={testId}>
      {children}
    </span>
  )
}
