import { clsx as cx } from 'clsx'
import { PULL_REFRESH_SHOW_FROM, PULL_REFRESH_THRESHOLD } from '@/components/usePullToRefresh'

export function PullToRefreshIndicator({
  pullOffset,
  refreshing,
  pullLabel = '下拉刷新',
  releaseLabel = '松手刷新',
  refreshingLabel = '正在刷新…',
  testId,
  className,
}: {
  pullOffset: number
  refreshing: boolean
  pullLabel?: string
  releaseLabel?: string
  refreshingLabel?: string
  testId: string
  className?: string
}) {
  if (pullOffset <= PULL_REFRESH_SHOW_FROM && !refreshing) return null
  return (
    <p
      role="status"
      aria-live="polite"
      data-testid={testId}
      className={cx('mt-2 text-center text-xs text-text-secondary', className)}
    >
      {refreshing ? refreshingLabel : pullOffset >= PULL_REFRESH_THRESHOLD ? releaseLabel : pullLabel}
    </p>
  )
}
