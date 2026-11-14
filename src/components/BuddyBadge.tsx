import { clsx as cx } from 'clsx'

/**
 * 「搭子」小徽章（DESIGN §8）：与「演示」同尺寸的胶囊，但用 `--subtle` 实底 + 主文字色、不描边，
 * 两个徽章并排时一眼分得开；仍是中性色，不占强调色。
 */
export function BuddyBadge({ className }: { className?: string }) {
  return (
    <span
      data-testid="buddy-badge"
      className={cx(
        'inline-flex h-5 shrink-0 items-center rounded-full bg-subtle px-2 text-xs leading-none font-medium text-text',
        className,
      )}
    >
      搭子
    </span>
  )
}
