import { useCallback, useLayoutEffect, useRef } from 'react'

/**
 * 受控抽屉（没有 Drawer.Trigger）开了 autoFocus 之后，Radix 关闭时找不到触发按钮，焦点会掉到 body。
 * 打开的那一刻记下当时的焦点元素（layout effect 早于抽屉内部的自动聚焦），关闭时还给它。
 * 触发按钮关闭时已不在页面上（例如拉黑后那一行被移除）就交给 fallback 给的兜底目标。
 * 用法：<Drawer.Content onCloseAutoFocus={returnFocus}>
 */
export function useReturnFocus(open: boolean, fallback?: () => HTMLElement | null) {
  const returnTo = useRef<HTMLElement | null>(null)
  const fallbackRef = useRef(fallback)

  useLayoutEffect(() => {
    fallbackRef.current = fallback
  }, [fallback])

  useLayoutEffect(() => {
    if (!open) return
    const active = document.activeElement
    returnTo.current = active instanceof HTMLElement && active !== document.body ? active : null
  }, [open])

  return useCallback((event: Event, options?: { preferFallback?: boolean }) => {
    const origin = returnTo.current
    returnTo.current = null
    const backup = () => fallbackRef.current?.() ?? null
    const target = options?.preferFallback ? (backup() ?? origin) : origin?.isConnected ? origin : backup()
    // 两头都没有（例如在抽屉里换了页面）就交给浏览器默认处理
    if (!target || !target.isConnected) return
    event.preventDefault()
    target.focus({ preventScroll: true })
  }, [])
}
