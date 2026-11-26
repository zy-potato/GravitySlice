import { useEffect, useState } from 'react'
import { clsx as cx } from 'clsx'

/** 低于这个时长的分块加载不显示骨架：缓存命中或网速快时不闪一下（DESIGN §16.1） */
const SKELETON_DELAY_MS = 120

/**
 * 懒加载页面的 Suspense 回退（DESIGN §16.1）：与各页自己的加载骨架同一套结构——
 * 28px 标题行 + 一组 iOS 分组列表行；二级页（带返回键的吸顶条）用 variant="sub"。
 * 先留 120ms 空白再淡入，避免快速加载时一闪；减弱动效下不呼吸。
 */
export function PageSkeleton({ variant = 'top', rows = 5 }: { variant?: 'top' | 'sub'; rows?: number }) {
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setVisible(true), SKELETON_DELAY_MS)
    return () => clearTimeout(timer)
  }, [])
  return (
    <div
      role="status"
      aria-busy
      aria-label="正在加载"
      data-testid="page-skeleton"
      className={cx('transition-opacity duration-enter ease-soft', visible ? 'opacity-100' : 'opacity-0')}
    >
      {variant === 'top' ? (
        <div className="flex h-[60px] items-center px-4 pt-4 pb-2 md:h-[68px] md:pt-6">
          <span className="h-7 w-24 rounded-full bg-subtle motion-safe:animate-pulse" />
        </div>
      ) : (
        <div className="flex h-14 items-center gap-3 border-b border-line px-4">
          <span className="size-6 rounded-full bg-subtle" />
          <span className="h-4 w-28 rounded-full bg-subtle motion-safe:animate-pulse" />
        </div>
      )}
      <div className="px-4 pt-2">
        <div className="divide-y divide-line overflow-hidden rounded-card bg-surface">
          {Array.from({ length: rows }, (_, i) => (
            <div key={i} className="flex min-h-14 items-center gap-3 px-4 py-3">
              <span className="size-8 shrink-0 rounded-full bg-subtle" />
              <span className="flex min-w-0 flex-1 flex-col gap-2">
                <span className="h-4 w-3/5 rounded-full bg-subtle motion-safe:animate-pulse" />
                <span className="h-3 w-2/5 rounded-full bg-subtle motion-safe:animate-pulse" />
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
