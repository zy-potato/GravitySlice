import { useEffect, useState } from 'react'
import { Clock } from 'lucide-react'
import { clsx as cx } from 'clsx'
import { Button } from '@/components/Button'
import { DemoBadge } from '@/components/DemoBadge'
import type { SliceMeta } from '@/components/slices'

export interface SignalCardProps {
  slice: SliceMeta
  message: string
  landmark: string
  distance: string
  need: number
  /** 剩余秒数，仅展示用 */
  remaining: number
  demo?: boolean
  className?: string
  onJoin?: () => void
}

function formatCountdown(totalSeconds: number) {
  const m = Math.floor(totalSeconds / 60)
  const s = totalSeconds % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

export function SignalCard({
  slice,
  message,
  landmark,
  distance,
  need,
  remaining,
  demo,
  className,
  onJoin,
}: SignalCardProps) {
  const [seconds, setSeconds] = useState(remaining)

  useEffect(() => {
    const timer = setInterval(() => setSeconds((s) => (s > 0 ? s - 1 : 0)), 1000)
    return () => clearInterval(timer)
  }, [])

  return (
    <article className={cx('rounded-card bg-surface p-4', className)}>
      <div className="flex items-center gap-1.5">
        <span className="size-1.5 rounded-full" style={{ backgroundColor: slice.dot }} />
        <span className="text-xs text-text-secondary">{slice.name}</span>
        <span className="flex-1" />
        {demo ? <DemoBadge /> : null}
      </div>

      <p className="mt-2 text-base">{message}</p>

      <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-text-secondary tnum">
        <span>{landmark}</span>
        <span aria-hidden>·</span>
        <span>{distance}</span>
        <span aria-hidden>·</span>
        <span>缺 {need} 人</span>
      </div>

      <div className="mt-3 flex items-center justify-between border-t border-line pt-3">
        <span className="flex h-11 items-center gap-1.5 text-xs text-text-secondary tnum">
          <Clock size={18} strokeWidth={1.5} />
          剩余 {formatCountdown(seconds)}
        </span>
        <Button className="px-5" onClick={onJoin}>
          想加入
        </Button>
      </div>
    </article>
  )
}
