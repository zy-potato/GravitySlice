import { useCallback, useLayoutEffect, useRef } from 'react'

/**
 * 受控抽屉（没有 Drawer.Trigger）开了 autoFocus 之后，Radix 关闭时找不到触发按钮，焦点会掉到 body。
 * 打开的那一刻记下当时的焦点元素（layout effect 早于抽屉内部的自动聚焦），关闭时还给它。
 * 触发按钮关闭时已不在页面上（例如拉黑后那一行被移除）就交给 fallback 给的兜底目标。
 * 用法：<Drawer.Content onCloseAutoFocus={returnFocus}>
 */
export function useReturnFocus(open: boolean, fallback?: () => HTMLElement | null) {
  const returnTo = useRef<HTMLElement | null>(null)
  const openedPath = useRef<string | null>(null)
  const fallbackRef = useRef(fallback)

  useLayoutEffect(() => {
    fallbackRef.current = fallback
  }, [fallback])

  useLayoutEffect(() => {
    if (!open) return
    const active = document.activeElement
    returnTo.current = active instanceof HTMLElement && active !== document.body ? active : null
    openedPath.current = window.location.pathname
  }, [open])

  return useCallback((event: Event, options?: { preferFallback?: boolean }) => {
    const origin = returnTo.current
    const fromPath = openedPath.current
    returnTo.current = null
    openedPath.current = null
    const backup = options?.preferFallback ? (fallbackRef.current?.() ?? null) : null
    // 打开期间已换页，且没有可用的显式兜底目标：阻止 Radix 把焦点抢回旧触发元素，交由 AppShell 换页 h1 聚焦处理（M1.5-1 R-1 / B-4）
    if (fromPath !== null && window.location.pathname !== fromPath && !(backup && backup.isConnected)) {
      event.preventDefault()
      return
    }
    const target = options?.preferFallback
      ? (backup ?? origin)
      : origin?.isConnected
        ? origin
        : (fallbackRef.current?.() ?? null)
    // 两头都没有（例如在抽屉里换了页面）就交给浏览器默认处理
    if (!target || !target.isConnected) return
    event.preventDefault()
    target.focus({ preventScroll: true })
  }, [])
}
