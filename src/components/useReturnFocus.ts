import { useCallback, useLayoutEffect, useRef } from 'react'

/**
 * 受控抽屉（没有 Drawer.Trigger）开了 autoFocus 之后，Radix 关闭时找不到触发按钮，焦点会掉到 body。
 * 打开的那一刻记下当时的焦点元素（layout effect 早于抽屉内部的自动聚焦），关闭时还给它。
 * 用法：<Drawer.Content onCloseAutoFocus={returnFocus}>
 */
export function useReturnFocus(open: boolean) {
  const returnTo = useRef<HTMLElement | null>(null)

  useLayoutEffect(() => {
    if (!open) return
    const active = document.activeElement
    returnTo.current = active instanceof HTMLElement && active !== document.body ? active : null
  }, [open])

  return useCallback((event: Event) => {
    const target = returnTo.current
    returnTo.current = null
    // 触发按钮已卸载（例如在抽屉里换了页面）就交给浏览器默认处理
    if (!target || !target.isConnected) return
    event.preventDefault()
    target.focus({ preventScroll: true })
  }, [])
}
