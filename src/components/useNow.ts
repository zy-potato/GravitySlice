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
 * 这里 30 秒才走一次，同样只有一个 setInterval。
 */
const minuteListeners = new Set<() => void>()
let minuteTimer: ReturnType<typeof setInterval> | null = null
let minuteNow = Date.now()

function subscribeMinute(listener: () => void) {
  minuteListeners.add(listener)
  if (minuteTimer === null) {
    minuteNow = Date.now()
    minuteTimer = setInterval(() => {
      minuteNow = Date.now()
      minuteListeners.forEach((l) => l())
    }, 30_000)
  }
  return () => {
    minuteListeners.delete(listener)
    if (minuteListeners.size === 0 && minuteTimer !== null) {
      clearInterval(minuteTimer)
      minuteTimer = null
    }
  }
}

function getMinuteSnapshot() {
  return minuteNow
}

export function useMinuteNow(): number {
  return useSyncExternalStore(subscribeMinute, getMinuteSnapshot, getMinuteSnapshot)
}
