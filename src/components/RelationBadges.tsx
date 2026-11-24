import { clsx as cx } from 'clsx'
import { BuddyBadge } from '@/components/BuddyBadge'

/**
 * 「互关」小徽章（V1.1-1，DATA §33.1）：克制的中性描边胶囊，与 DemoBadge 同高，
 * 用于表示双方已在广场双向关注（线上内容关系，与线下认证「搭子」严格分层不混淆）。
 */
export function MutualBadge({ className }: { className?: string }) {
  return (
    <span
      data-testid="mutual-badge"
      className={cx(
        'inline-flex h-5 shrink-0 items-center rounded-full border border-line-strong px-2 text-xs leading-none text-text-secondary',
        className,
      )}
    >
      互关
    </span>
  )
}

/**
 * 双层关系标识（DATA §33.1）：先渲染线下高信任 BuddyBadge（「搭子」），再渲染线上 MutualBadge（「互关」）。
 * 两者兼有则并排展示，清晰区分。
 */
export function RelationBadges({
  isBuddy = false,
  isMutual = false,
  className,
}: {
  isBuddy?: boolean
  isMutual?: boolean
  className?: string
}) {
  if (!isBuddy && !isMutual) return null
  return (
    <span className={cx('inline-flex shrink-0 items-center gap-1', className)}>
      {isBuddy ? <BuddyBadge /> : null}
      {isMutual ? <MutualBadge /> : null}
    </span>
  )
}
