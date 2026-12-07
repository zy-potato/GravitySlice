/**
 * M4-1d 广场模块 UI 精修关键回归单测：
 * - useMinuteNow（src/components/useNow.ts）：
 *   (a) 无订阅者经过 >30s 后，首帧 getMinuteSnapshot 直接返回最新时间，不返回旧时间；
 *   (b) document.hidden = true 触发 visibilitychange 后停表、时间推进不通知订阅者，恢复可见后立即刷新并通知订阅者；
 *   (c) 有活跃订阅者时后台停表 >30s 期间重渲染或新组件挂载再次调用 useMinuteNow()，快照保持不变（无静默改写/撕裂），恢复可见后才刷新并通知。
 * - posterMaxMs（src/app/plaza/video.ts）：
 *   62_000ms（超 60 秒容差视频）封顶为 POST_VIDEO_MAX_MS - 100（59_900ms）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { POST_VIDEO_MAX_MS } from '@/data'
import { posterMaxMs } from '@/app/plaza/video'

type StoreSubscribe = (listener: () => void) => () => void

let capturedSubscribe: StoreSubscribe | null = null
let capturedGetSnapshot: (() => number) | null = null

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>()
  return {
    ...actual,
    useSyncExternalStore: (subscribe: StoreSubscribe, getSnapshot: () => number) => {
      capturedSubscribe = subscribe
      capturedGetSnapshot = getSnapshot
      return getSnapshot()
    },
  }
})

function makeFakeDocument() {
  const listeners = new Map<string, Set<() => void>>()
  const doc = {
    hidden: false,
    visibilityState: 'visible' as 'visible' | 'hidden',
    addEventListener: vi.fn((type: string, cb: () => void) => {
      let set = listeners.get(type)
      if (!set) {
        set = new Set()
        listeners.set(type, set)
      }
      set.add(cb)
    }),
    removeEventListener: vi.fn((type: string, cb: () => void) => {
      listeners.get(type)?.delete(cb)
    }),
    setHidden(hidden: boolean) {
      doc.hidden = hidden
      doc.visibilityState = hidden ? 'hidden' : 'visible'
      for (const cb of listeners.get('visibilitychange') ?? []) cb()
    },
  }
  return doc
}

describe('useMinuteNow（M4-1d 分钟级共享时钟）', () => {
  const T0 = 1_700_000_000_000
  let fakeDoc: ReturnType<typeof makeFakeDocument>

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(T0)
    vi.resetModules()
    capturedSubscribe = null
    capturedGetSnapshot = null
    fakeDoc = makeFakeDocument()
    vi.stubGlobal('document', fakeDoc)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('无订阅者经过 >30s 后，首帧 getMinuteSnapshot 直接返回最新时间，不返回旧时间', async () => {
    const { useMinuteNow } = await import('@/components/useNow')

    // 模块在 T0 初始化且无人订阅；推进 45 秒后首次读取快照
    vi.advanceTimersByTime(45_000)
    const firstFrame = useMinuteNow()
    expect(firstFrame).toBe(T0 + 45_000)
    expect(capturedGetSnapshot?.()).toBe(T0 + 45_000)

    // 有订阅者后再全部退订（停表），再经过 >30s，下一次无订阅者首帧同样返回最新时间
    const listener = vi.fn()
    const unsubscribe = capturedSubscribe!(listener)
    vi.advanceTimersByTime(30_000)
    expect(listener).toHaveBeenCalledTimes(1)
    expect(capturedGetSnapshot!()).toBe(T0 + 75_000)

    unsubscribe()
    vi.advanceTimersByTime(65_000)
    expect(listener).toHaveBeenCalledTimes(1)
    expect(useMinuteNow()).toBe(T0 + 140_000)
  })

  it('document.hidden = true 触发 visibilitychange 后停表不通知，恢复可见后立即刷新并通知订阅者', async () => {
    const { useMinuteNow } = await import('@/components/useNow')

    expect(useMinuteNow()).toBe(T0)
    const listener = vi.fn()
    const unsubscribe = capturedSubscribe!(listener)
    expect(fakeDoc.addEventListener).toHaveBeenCalledWith('visibilitychange', expect.any(Function))

    // 前台正常每 30s 走一次
    vi.advanceTimersByTime(30_000)
    expect(listener).toHaveBeenCalledTimes(1)
    expect(capturedGetSnapshot!()).toBe(T0 + 30_000)

    // 切到后台：停表，推进 2 分钟不再触发订阅者
    fakeDoc.setHidden(true)
    vi.advanceTimersByTime(120_000)
    expect(listener).toHaveBeenCalledTimes(1)

    // 恢复可见：立即刷新 minuteNow 并通知订阅者
    fakeDoc.setHidden(false)
    expect(listener).toHaveBeenCalledTimes(2)
    expect(capturedGetSnapshot!()).toBe(T0 + 150_000)

    // 恢复后 30s 定时器重新生效
    vi.advanceTimersByTime(30_000)
    expect(listener).toHaveBeenCalledTimes(3)
    expect(capturedGetSnapshot!()).toBe(T0 + 180_000)

    // 全部退订后停表并解绑 visibilitychange
    unsubscribe()
    expect(fakeDoc.removeEventListener).toHaveBeenCalledWith('visibilitychange', expect.any(Function))
    vi.advanceTimersByTime(60_000)
    expect(listener).toHaveBeenCalledTimes(3)
  })

  it('有活跃订阅者时后台停表 >30s 期间重渲染或新挂载调用 useMinuteNow() 不撕裂，恢复可见后才刷新并通知', async () => {
    const { useMinuteNow } = await import('@/components/useNow')

    const initial = useMinuteNow()
    expect(initial).toBe(T0)
    const listenerA = vi.fn()
    const unsubA = capturedSubscribe!(listenerA)

    // 前台先推进一拍，确认基准快照
    vi.advanceTimersByTime(30_000)
    const beforeHide = T0 + 30_000
    expect(listenerA).toHaveBeenCalledTimes(1)
    expect(useMinuteNow()).toBe(beforeHide)

    // 切后台停表，再推进 60 秒（超过 30 秒周期）
    fakeDoc.setHidden(true)
    vi.advanceTimersByTime(60_000)
    expect(listenerA).toHaveBeenCalledTimes(1)

    // 当前组件重渲染再次调用 useMinuteNow()：快照保持停表前的值，不静默改写
    expect(useMinuteNow()).toBe(beforeHide)
    expect(capturedGetSnapshot!()).toBe(beforeHide)
    expect(listenerA).toHaveBeenCalledTimes(1)

    // 后台期间新组件挂载并订阅：首帧快照与既有订阅者完全一致（无撕裂）
    expect(useMinuteNow()).toBe(beforeHide)
    const listenerB = vi.fn()
    const unsubB = capturedSubscribe!(listenerB)
    expect(capturedGetSnapshot!()).toBe(beforeHide)
    expect(listenerA).toHaveBeenCalledTimes(1)
    expect(listenerB).not.toHaveBeenCalled()

    // 恢复可见并派发 visibilitychange：立即刷新到最新时间并同步通知所有订阅者
    fakeDoc.setHidden(false)
    const afterShow = T0 + 90_000
    expect(listenerA).toHaveBeenCalledTimes(2)
    expect(listenerB).toHaveBeenCalledTimes(1)
    expect(useMinuteNow()).toBe(afterShow)
    expect(capturedGetSnapshot!()).toBe(afterShow)

    unsubA()
    unsubB()
  })
})

describe('posterMaxMs（M4-1d 视频封面滑杆上限封顶）', () => {
  it('超过 60 分钟容差视频封顶为 POST_VIDEO_MAX_MS - 100（3_599_900ms）', () => {
    expect(POST_VIDEO_MAX_MS).toBe(3_600_000)
    expect(posterMaxMs(3_602_000)).toBe(POST_VIDEO_MAX_MS - 100)
    expect(posterMaxMs(3_602_000)).toBe(3_599_900)
    expect(posterMaxMs(3_601_000)).toBe(3_599_900)
    expect(posterMaxMs(3_600_000)).toBe(3_599_900)
  })

  it('60 分钟以内按 durationMs - 100，极短视频不小于 0', () => {
    expect(posterMaxMs(20_000)).toBe(19_900)
    expect(posterMaxMs(75_000)).toBe(74_900)
    expect(posterMaxMs(100)).toBe(0)
    expect(posterMaxMs(50)).toBe(0)
    expect(posterMaxMs(0)).toBe(0)
  })
})
