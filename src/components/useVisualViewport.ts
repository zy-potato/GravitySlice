import { useEffect, useState } from 'react'

/** 可视视口比布局视口矮过这么多才算软键盘弹起：地址栏伸缩约 50–80px，iPad 外接键盘栏约 55px，软键盘 ≥ 200px */
const KEYBOARD_MIN_PX = 120

export interface VisualViewportState {
  /** 软键盘弹起且布局视口未同步收缩（如 iOS Safari / 微信内置浏览器） */
  active: boolean
  /** 当前可视视口高度（px），仅 active 为 true 时用于覆盖 100dvh */
  height: number
  /** 可视视口相对布局视口顶部的偏移（px，iOS 聚焦平移时 > 0） */
  offsetTop: number
  /** 布局视口底边到可视视口底边的距离（px，用于贴键盘定位 fixed 输入条） */
  bottomGap: number
}

const INACTIVE: VisualViewportState = {
  active: false,
  height: 0,
  offsetTop: 0,
  bottomGap: 0,
}

function readVisualViewport(): VisualViewportState {
  if (typeof window === 'undefined') return INACTIVE
  const vv = window.visualViewport
  if (!vv) return INACTIVE
  // 双指缩放时可视视口同样变矮，不算软键盘
  if (vv.scale >= 1.05) return INACTIVE
  const delta = window.innerHeight - vv.height
  if (delta <= KEYBOARD_MIN_PX) return INACTIVE
  const height = Math.round(vv.height)
  const offsetTop = Math.max(0, Math.round(vv.offsetTop))
  const bottomGap = Math.max(0, Math.round(window.innerHeight - vv.offsetTop - vv.height))
  return { active: true, height, offsetTop, bottomGap }
}

function sameState(a: VisualViewportState, b: VisualViewportState): boolean {
  return (
    a.active === b.active &&
    a.height === b.height &&
    a.offsetTop === b.offsetTop &&
    a.bottomGap === b.bottomGap
  )
}

/**
 * 订阅 window.visualViewport（V1.4-2 三分法·短输入与会话页专用）：
 * - 仅用于：私信 / 接头房间整页高度绑定可视视口、帖子评论「遮罩 + 贴键盘输入条」定位；
 * - Android Chrome 在 viewport interactive-widget=resizes-content 下布局视口同步收缩，delta ≈ 0、active 为 false，
 *   由原生 100dvh / bottom: 0 直接贴合键盘；
 * - iOS Safari / 微信忽略 resizes-content，此时 active 为 true，返回精确的 height / offsetTop / bottomGap；
 * - 不再给 <html> 挂全局 data-keyboard 或操控任何底部抽屉。
 */
export function useVisualViewport(enabled: boolean): VisualViewportState {
  const [state, setState] = useState<VisualViewportState>(INACTIVE)

  useEffect(() => {
    if (!enabled || typeof window === 'undefined' || !window.visualViewport) return
    const vv = window.visualViewport
    let frame = 0

    const update = () => {
      frame = 0
      const next = readVisualViewport()
      setState((prev) => (sameState(prev, next) ? prev : next))
    }

    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update)
    }

    vv.addEventListener('resize', schedule)
    vv.addEventListener('scroll', schedule)
    window.addEventListener('resize', schedule)
    schedule()

    return () => {
      vv.removeEventListener('resize', schedule)
      vv.removeEventListener('scroll', schedule)
      window.removeEventListener('resize', schedule)
      if (frame) cancelAnimationFrame(frame)
      setState(INACTIVE)
    }
  }, [enabled])

  return enabled ? state : INACTIVE
}

/**
 * 页面级把目标滚进可见区：先滚一次（电脑与平板无软键盘），
 * 键盘弹起导致可视视口变化后再补滚一次。帖子详情「回复某条评论」用。
 */
export function afterViewportSettles(run: () => void): void {
  run()
  if (typeof window === 'undefined' || !window.visualViewport) return
  const vv = window.visualViewport
  vv.addEventListener('resize', run, { once: true })
  window.setTimeout(() => vv.removeEventListener('resize', run), 800)
}
