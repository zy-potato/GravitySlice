import { useCallback, useRef, useState, type TouchEvent } from 'react'

/** 下拉刷新触发阈值（视觉位移 px，阻尼 0.45 后约手势下拉 124px） */
export const PULL_REFRESH_THRESHOLD = 56
/** 下拉最大位移（px） */
export const PULL_REFRESH_MAX = 72
/** 超过该位移后展示提示条（px） */
export const PULL_REFRESH_SHOW_FROM = 12

export interface UsePullToRefreshOptions {
  onRefresh: () => void
  refreshing?: boolean
  disabled?: boolean
}

export interface PullToRefreshBinding {
  onTouchStart: (event: TouchEvent<HTMLElement>) => void
  onTouchMove: (event: TouchEvent<HTMLElement>) => void
  onTouchEnd: () => void
  onTouchCancel: () => void
}

/**
 * 顶部下拉刷新手势 Hook（V1.4-6 B3：从广场抽象复用至附近信号、消息/通知）：
 * - 仅在页面处于顶部（scrollY <= 0）时激活；
 * - 下拉再推回顶部时归零位移，避免松手误触发刷新（code-v1.2-3 L-6）；
 * - 支持 onTouchCancel 兜底复位，防止系统手势打断后卡在下拉态。
 */
export function usePullToRefresh({
  onRefresh,
  refreshing = false,
  disabled = false,
}: UsePullToRefreshOptions): {
  pullOffset: number
  bind: PullToRefreshBinding
} {
  const startYRef = useRef<number | null>(null)
  const offsetRef = useRef(0)
  const [pullOffset, setPullOffset] = useState(0)

  const reset = useCallback(() => {
    startYRef.current = null
    offsetRef.current = 0
    setPullOffset(0)
  }, [])

  const onTouchStart = useCallback(
    (event: TouchEvent<HTMLElement>) => {
      if (disabled || refreshing) return
      if (window.scrollY <= 0 && event.touches[0]) {
        startYRef.current = event.touches[0].clientY
      }
    },
    [disabled, refreshing],
  )

  const onTouchMove = useCallback(
    (event: TouchEvent<HTMLElement>) => {
      if (disabled || startYRef.current === null || !event.touches[0]) return
      if (window.scrollY > 0) {
        // code-v1.4-6b M-4：页面已发生向下滚动即无条件复位，防同一次手势下滑后再拖回顶部瞬间误触发刷新
        reset()
        return
      }
      const delta = event.touches[0].clientY - startYRef.current
      if (delta > 0) {
        const clamped = Math.min(PULL_REFRESH_MAX, Math.round(delta * 0.45))
        if (clamped !== offsetRef.current) {
          offsetRef.current = clamped
          setPullOffset(clamped)
        }
      } else if (offsetRef.current !== 0) {
        offsetRef.current = 0
        setPullOffset(0)
      }
    },
    [disabled, reset],
  )

  const onTouchEnd = useCallback(() => {
    const shouldRefresh = !disabled && !refreshing && startYRef.current !== null && offsetRef.current >= PULL_REFRESH_THRESHOLD
    reset()
    if (shouldRefresh) onRefresh()
  }, [disabled, refreshing, onRefresh, reset])

  return {
    pullOffset,
    bind: {
      onTouchStart,
      onTouchMove,
      onTouchEnd,
      onTouchCancel: reset,
    },
  }
}
