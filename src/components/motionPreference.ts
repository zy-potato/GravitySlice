import { useSyncExternalStore } from 'react'

/**
 * 减弱动效（DATA §39.3 设置 ⑤）：全站唯一的判断口径。
 * 设备级偏好 `gs.settings.motion`（'system' | 'reduce'，不随账号）写到 `<html data-motion="reduce">`；
 * CSS（index.css 的 [data-motion='reduce'] 规则与 motion-safe 变体）、motion 库（AppRoot 的 MotionConfig）
 * 与代码里所有「要不要平滑滚动 / 要不要动」的判断都走这里，不再各自 matchMedia。
 * 首帧前由 index.html 的内联脚本先应用一次，避免刷新时先动后停。
 */
export type MotionPreference = 'system' | 'reduce'

export const MOTION_PREFERENCE_KEY = 'gs.settings.motion'
const QUERY = '(prefers-reduced-motion: reduce)'

const listeners = new Set<() => void>()

function readPreference(): MotionPreference {
  try {
    return window.localStorage.getItem(MOTION_PREFERENCE_KEY) === 'reduce' ? 'reduce' : 'system'
  } catch {
    return 'system'
  }
}

let preference: MotionPreference = typeof window === 'undefined' ? 'system' : readPreference()

function mediaQuery(): MediaQueryList | null {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(QUERY) : null
}

function applyAttribute(next: MotionPreference) {
  if (typeof document === 'undefined') return
  if (next === 'reduce') document.documentElement.setAttribute('data-motion', 'reduce')
  else document.documentElement.removeAttribute('data-motion')
}

function emit() {
  listeners.forEach((listener) => listener())
}

export function getMotionPreference(): MotionPreference {
  return preference
}

/** 设置页切换：立即生效（写属性、通知订阅者），存不下时只是这次会话有效 */
export function setMotionPreference(next: MotionPreference) {
  preference = next
  try {
    if (next === 'reduce') window.localStorage.setItem(MOTION_PREFERENCE_KEY, 'reduce')
    else window.localStorage.removeItem(MOTION_PREFERENCE_KEY)
  } catch {
    // 存储不可用：本次会话仍生效
  }
  applyAttribute(next)
  emit()
}

/** 系统层面是否要求减弱动效（与本机设置无关），设置页用来写「系统已开启」 */
export function systemPrefersReducedMotion(): boolean {
  return mediaQuery()?.matches ?? false
}

/** 此刻是否该减弱动效：本机设置「始终减弱」或系统要求减弱 */
export function prefersReducedMotion(): boolean {
  return preference === 'reduce' || systemPrefersReducedMotion()
}

/** scrollTo / scrollIntoView 的 behavior：减弱动效时瞬移 */
export function scrollBehavior(): ScrollBehavior {
  return prefersReducedMotion() ? 'auto' : 'smooth'
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  const query = mediaQuery()
  query?.addEventListener('change', listener)
  return () => {
    listeners.delete(listener)
    query?.removeEventListener('change', listener)
  }
}

/** 组件里用：设置切换或系统偏好变化时重新渲染 */
export function useReduceMotion(): boolean {
  return useSyncExternalStore(subscribe, prefersReducedMotion, () => false)
}

/** 设置页用：本机偏好本身（不混入系统值） */
export function useMotionPreference(): MotionPreference {
  return useSyncExternalStore(subscribe, getMotionPreference, () => 'system')
}

/** 启动时调用一次：与 index.html 内联脚本对齐（脚本失败或被拦时兜底） */
export function initMotionPreference() {
  preference = readPreference()
  applyAttribute(preference)
}
