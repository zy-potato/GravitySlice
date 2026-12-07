import { useEffect, useState, type MouseEvent } from 'react'
import { ArrowUp } from 'lucide-react'
import { clsx as cx } from 'clsx'
import { scrollBehavior } from '@/components/motionPreference'

/** 默认滚动超过约 1.8 屏（≈两屏）时出现 */
const DEFAULT_THRESHOLD_SCREENS = 1.8

/**
 * 悬浮「回到顶部」按钮（V1.4-3 F5，DESIGN §3/§4）：
 * - 滚动超过约两屏后出现，中性实底 + 1px 描边 + 全站唯一浮层投影 `shadow-float`，不占品牌强调色；
 * - 手机端贴在右下角「发起」浮钮正上方（12px 间距，零重叠），平板与电脑位于视口右下角；
 * - 点击仅平滑滚动回顶部（减弱动效下瞬移），绝不触发列表重请求，天然兼容 VirtualPostFeed；
 * - 键盘触发回顶后把焦点交回 `#main-content h1`，避免按钮卸载导致焦点落空。
 */
export function BackToTop({
  thresholdScreens = DEFAULT_THRESHOLD_SCREENS,
  label = '回到顶部',
  className,
}: {
  thresholdScreens?: number
  label?: string
  className?: string
}) {
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    let frame = 0
    const check = () => {
      frame = 0
      const threshold = Math.max(400, window.innerHeight * thresholdScreens)
      const next = window.scrollY >= threshold
      setVisible((prev) => (prev === next ? prev : next))
    }
    const schedule = () => {
      if (frame === 0) frame = requestAnimationFrame(check)
    }
    check()
    window.addEventListener('scroll', schedule, { passive: true })
    window.addEventListener('resize', schedule, { passive: true })
    return () => {
      if (frame !== 0) cancelAnimationFrame(frame)
      window.removeEventListener('scroll', schedule)
      window.removeEventListener('resize', schedule)
    }
  }, [thresholdScreens])

  if (!visible) return null

  const onClick = (event: MouseEvent<HTMLButtonElement>) => {
    window.scrollTo({ top: 0, behavior: scrollBehavior() })
    if (event.detail === 0) {
      document.querySelector<HTMLElement>('#main-content h1')?.focus({ preventScroll: true })
    }
  }

  return (
    <button
      type="button"
      data-testid="back-to-top"
      aria-label={label}
      title={label}
      onClick={onClick}
      className={cx(
        'state-in focus-ring fixed right-4 bottom-[calc(var(--tabbar-h)+env(safe-area-inset-bottom)+var(--site-badge-reserve)+76px)] z-30',
        'md:right-6 md:bottom-[calc(env(safe-area-inset-bottom)+var(--site-badge-reserve)+24px)]',
        'flex size-11 cursor-pointer items-center justify-center rounded-full border border-line-strong bg-surface text-text shadow-float',
        'transition-[transform,background-color] duration-press ease-soft hover:bg-subtle active:scale-[0.97]',
        className,
      )}
    >
      <ArrowUp size={20} strokeWidth={1.5} aria-hidden />
    </button>
  )
}
