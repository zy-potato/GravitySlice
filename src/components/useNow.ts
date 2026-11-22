import { useSyncExternalStore } from 'react'

/**
 * 全页共享的秒级时钟：无论多少张卡片订阅，只有一个 setInterval；
 * 最后一个订阅者离开时自动停表。倒计时只用于展示，过期以数据层为准（DATA §0.2）。
 */
const listeners = new Set<() => void>()
let timer: ReturnType<typeof setInterval> | null = null
let now = Date.now()

function subscribe(listener: () => void) {
  listeners.add(listener)
  if (timer === null) {
    now = Date.now()
    timer = setInterval(() => {
      now = Date.now()
      listeners.forEach((l) => l())
    }, 1000)
  }
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0 && timer !== null) {
      clearInterval(timer)
      timer = null
    }
  }
}

function getSnapshot() {
  return now
}

function noopSubscribe() {
  return () => {}
}

export function useNow(enabled = true): number {
  return useSyncExternalStore(enabled ? subscribe : noopSubscribe, getSnapshot, getSnapshot)
}

/**
 * 分钟级共享时钟：「刚刚 / n 分钟前」这类相对时间用它。一屏上百条评论各订阅秒表会每秒重渲染上百次，
 * 这里 30 秒才走一次，同样只有一个 setInterval；页面切到后台停表，回到前台立刻刷新并恢复。
 */
const MINUTE_INTERVAL_MS = 30_000
const minuteListeners = new Set<() => void>()
let minuteTimer: ReturnType<typeof setInterval> | null = null
let minuteNow = Date.now()
let minuteVisibilityBound = false

function startMinuteTimer() {
  if (minuteTimer !== null) return
  minuteTimer = setInterval(() => {
    minuteNow = Date.now()
    minuteListeners.forEach((l) => l())
  }, MINUTE_INTERVAL_MS)
}

function stopMinuteTimer() {
  if (minuteTimer === null) return
  clearInterval(minuteTimer)
  minuteTimer = null
}

function onMinuteVisibilityChange() {
  if (typeof document === 'undefined') return
  if (document.visibilityState === 'hidden') {
    stopMinuteTimer()
    return
  }
  minuteNow = Date.now()
  minuteListeners.forEach((l) => l())
  if (minuteListeners.size > 0) startMinuteTimer()
}

function subscribeMinute(listener: () => void) {
  const first = minuteListeners.size === 0
  minuteListeners.add(listener)
  if (first) {
    if (typeof document !== 'undefined' && !minuteVisibilityBound) {
      document.addEventListener('visibilitychange', onMinuteVisibilityChange)
      minuteVisibilityBound = true
    }
    if (typeof document === 'undefined' || document.visibilityState !== 'hidden') {
      if (Date.now() - minuteNow >= MINUTE_INTERVAL_MS) minuteNow = Date.now()
      startMinuteTimer()
    }
  }
  return () => {
    minuteListeners.delete(listener)
    if (minuteListeners.size === 0) {
      stopMinuteTimer()
      if (typeof document !== 'undefined' && minuteVisibilityBound) {
        document.removeEventListener('visibilitychange', onMinuteVisibilityChange)
        minuteVisibilityBound = false
      }
    }
  }
}

function getMinuteSnapshot() {
  if (minuteListeners.size === 0 && Date.now() - minuteNow >= MINUTE_INTERVAL_MS) {
    minuteNow = Date.now()
  }
  return minuteNow
}

export function useMinuteNow(): number {
  return useSyncExternalStore(subscribeMinute, getMinuteSnapshot, getMinuteSnapshot)
}
