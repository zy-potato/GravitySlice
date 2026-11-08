import { clsx as cx } from 'clsx'
import { Button } from '@/components/Button'
import { DemoBadge } from '@/components/DemoBadge'
import { formatCountdown } from '@/components/format'
import type { SliceMeta } from '@/components/slices'
import { useNow } from '@/components/useNow'

export interface SignalCardProps {
  slice: SliceMeta
  message: string
  /** 模糊地标；一句话为空、主句已用地标代替时不传，避免同一地标连着出现两次 */
  landmark?: string
  /** 距离档位文案，如「约 500m」 */
  distance: string
  need: number
  /** ISO 到期时刻；倒计时由共享时钟推导，prop 变化即时生效 */
  expiresAt: string
  demo?: boolean
  /** card：独立卡片；row：放进分组列表的一行（无底色与圆角） */
  variant?: 'card' | 'row'
  /** 是否显示切片名；广场已按切片分 tab，行内不再重复 */
  showSlice?: boolean
  className?: string
  /** 不传则不渲染「想加入」按钮（M1 广场只看不回应） */
  onJoin?: () => void
}

const URGENT_SECONDS = 5 * 60


function Countdown({ expiresAt }: { expiresAt: string }) {
  const now = useNow()
  const seconds = Math.max(0, Math.floor((Date.parse(expiresAt) - now) / 1000))
  if (seconds === 0) {
    return <span className="shrink-0 text-xs text-text-secondary">已到期</span>
  }
  return (
    <span
      className={cx(
        'shrink-0 text-xs tnum',
        seconds < URGENT_SECONDS ? 'font-medium text-text' : 'text-text-secondary',
      )}
    >
      还剩 {formatCountdown(seconds)}
    </span>
  )
}

export function SignalCard({
  slice,
  message,
  landmark,
  distance,
  need,
  expiresAt,
  demo,
  variant = 'card',
  showSlice = true,
  className,
  onJoin,
}: SignalCardProps) {
  return (
    <article
      className={cx('px-4 py-3', variant === 'card' && 'rounded-card bg-surface py-4', className)}
    >
      {showSlice ? (
        <div className="mb-1 flex items-center gap-1.5">
          <span
            aria-hidden
            className="size-1.5 shrink-0 rounded-full"
            style={{ backgroundColor: slice.dot }}
          />
          <span className="text-xs text-text-secondary">{slice.name}</span>
          {demo ? <DemoBadge className="ml-1" /> : null}
          <span className="flex-1" />
          <Countdown expiresAt={expiresAt} />
        </div>
      ) : null}

      <div className="flex items-baseline gap-3">
        <p className="min-w-0 flex-1 text-base [overflow-wrap:anywhere]">{message}</p>
        {showSlice ? null : <Countdown expiresAt={expiresAt} />}
      </div>

      <div className="mt-1 flex items-center gap-3">
        {/* 每项自带前导「·」（.meta-item，见 index.css，不进可访问树）；整行左移一个分隔宽度并用 clip-path 裁掉这 16px，
            换行后位于行首的分隔符不可见。sr-only 的逗号给读屏一个停顿，绝对定位不参与排版 */}
        <p className="-ml-4 flex min-w-0 flex-1 flex-wrap text-xs text-text-secondary tnum [clip-path:inset(0_0_0_16px)]">
          {landmark ? (
            <>
              <span className="meta-item">{landmark}</span>
              <span className="sr-only">，</span>
            </>
          ) : null}
          <span className="meta-item whitespace-nowrap">{distance}</span>
          <span className="sr-only">，</span>
          <span className="meta-item whitespace-nowrap">还缺 {need} 人</span>
        </p>
        {demo && !showSlice ? <DemoBadge /> : null}
      </div>

      {onJoin ? (
        <div className="mt-3 flex justify-end border-t border-line pt-3">
          <Button className="px-5" onClick={onJoin}>
            想加入
          </Button>
        </div>
      ) : null}
    </article>
  )
}
