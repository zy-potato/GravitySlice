import { clsx as cx } from 'clsx'
import { formatUnread } from '@/components/unread'

/**
 * 未读数徽标（DESIGN §8 `UnreadBadge`，V1.1-2）：中性高对比实底（`--text` 底、`--bg` 字），不占强调色——
 * 强调色全站只给「发起」等主操作，红点用它会和主按钮抢眼。20 高胶囊、13/500 等宽数字，0 不渲染。
 * overlay：叠在导航图标右上角时加一圈 2px 页面底色描边，与图标线条分开。
 * 纯视觉，对读屏隐藏：所在链接 / 按钮自己用 sr-only 念「n 条未读」。
 */
export function UnreadBadge({
  count,
  overlay = false,
  className,
  testId,
}: {
  count: number
  overlay?: boolean
  className?: string
  testId?: string
}) {
  if (count <= 0) return null
  return (
    <span
      aria-hidden
      data-testid={testId}
      data-count={count}
      className={cx(
        'inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-text px-1.5 text-xs leading-none font-medium text-bg tnum',
        overlay && 'ring-2 ring-bg',
        className,
      )}
    >
      {formatUnread(count)}
    </span>
  )
}
