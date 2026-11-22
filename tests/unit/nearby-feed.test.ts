/**
 * createNearbyFeed（src/app/nearby/nearbyFeed.ts，M4-1c）：
 * - 后台轮询连续失败只调一次 onError（保留旧列表），某次成功后再失败会重新触发
 * - 切查询超过 STALE_MS（300ms）切出骨架后，请求在骨架刚出现 50ms 时返回，仍保底停留够 MIN_SKELETON_MS（300ms）才 emit('ready')
 * - 等待保底期间发起了新查询（新 ticket）或停止轮询，旧结果不会覆盖
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NearbySignal, SliceKey } from '@/data'

const getNearbySignals = vi.fn()
const syncDemo = vi.fn<(...args: unknown[]) => Promise<void>>(async () => {})

vi.mock('@/data', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/data')>()
  return {
    ...actual,
    data: {
      ...actual.data,
      getNearbySignals: (...args: unknown[]) => getNearbySignals(...args),
    },
  }
})

vi.mock('@/app/nearby/demoSync', () => ({
  syncDemo: (...args: unknown[]) => syncDemo(...args),
}))

import { DataError } from '@/data'
import { createNearbyFeed, type FeedParams } from '@/app/nearby/nearbyFeed'

const POLL_MS = 15_000
const STALE_MS = 300
const MIN_SKELETON_MS = 300

const ORIGIN = { lat: 31.23, lng: 121.47 }

const makeParams = (slice: SliceKey = 'coffee'): FeedParams => ({
  visitorId: 'visitor-1',
  origin: ORIGIN,
  slice,
  radius: 2000,
  demoHidden: false,
})

const makeSignal = (id: string, slice: SliceKey = 'coffee'): NearbySignal => ({
  id,
  slice,
  initiator: { id: `owner-${id}`, name: '路人甲', avatarSeed: 'abcdefgh', isDemo: false },
  placeLabel: '楼下咖啡机',
  note: `信号 ${id}`,
  need: 2,
  remaining: 2,
  ttlMinutes: 60,
  status: 'active',
  isDemo: false,
  responseCount: 0,
  myResponse: null,
  initiatorIsBuddy: false,
  expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
  endedAt: null,
  createdAt: new Date().toISOString(),
  sourcePostId: null,
  distanceBand: '~500m',
})

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('window', { location: { search: '' } })
  vi.stubGlobal('document', {
    hidden: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  })
  getNearbySignals.mockReset()
  syncDemo.mockClear()
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('createNearbyFeed：后台轮询失败去重与复位', () => {
  it('连续失败只调一次 onError 且保留旧列表，成功一次后再失败重新触发', async () => {
    const onError = vi.fn()
    const initial = [makeSignal('s-1', 'coffee')]
    const refreshed = [makeSignal('s-2', 'coffee')]
    getNearbySignals.mockResolvedValueOnce(initial)

    const feed = createNearbyFeed(onError)
    const stop = feed.start()
    feed.update(makeParams('coffee'))
    await vi.advanceTimersByTimeAsync(0)

    expect(feed.getSnapshot()).toMatchObject({ status: 'ready', signals: initial })
    expect(onError).not.toHaveBeenCalled()

    // 第 1 次后台轮询失败：触发 onError，旧列表保留
    getNearbySignals.mockRejectedValueOnce(new DataError('网络开小差了'))
    await vi.advanceTimersByTimeAsync(POLL_MS)
    expect(onError).toHaveBeenCalledTimes(1)
    expect(onError).toHaveBeenLastCalledWith('网络开小差了')
    expect(feed.getSnapshot()).toMatchObject({ status: 'ready', signals: initial })

    // 第 2 次连续失败：不再重复调 onError
    getNearbySignals.mockRejectedValueOnce(new DataError('还是连不上'))
    await vi.advanceTimersByTimeAsync(POLL_MS)
    expect(onError).toHaveBeenCalledTimes(1)
    expect(feed.getSnapshot()).toMatchObject({ status: 'ready', signals: initial })

    // 第 3 次轮询成功：复位 pollFailed 并更新列表
    getNearbySignals.mockResolvedValueOnce(refreshed)
    await vi.advanceTimersByTimeAsync(POLL_MS)
    expect(onError).toHaveBeenCalledTimes(1)
    expect(feed.getSnapshot()).toMatchObject({ status: 'ready', signals: refreshed })

    // 第 4 次再次失败：重新触发 onError
    getNearbySignals.mockRejectedValueOnce(new DataError('又断开了'))
    await vi.advanceTimersByTimeAsync(POLL_MS)
    expect(onError).toHaveBeenCalledTimes(2)
    expect(onError).toHaveBeenLastCalledWith('又断开了')
    expect(feed.getSnapshot()).toMatchObject({ status: 'ready', signals: refreshed })

    stop()
  })
})

describe('createNearbyFeed：骨架保底停留时间与旧结果丢弃', () => {
  it('切查询超过 300ms 切出骨架，请求在骨架出现 50ms 返回时保底停留够 300ms 才 emit(ready)', async () => {
    const onError = vi.fn()
    const coffee = [makeSignal('c-1', 'coffee')]
    const meal = [makeSignal('m-1', 'meal')]
    getNearbySignals.mockResolvedValueOnce(coffee)

    const feed = createNearbyFeed(onError)
    const listener = vi.fn()
    feed.subscribe(listener)
    const stop = feed.start()

    feed.update(makeParams('coffee'))
    await vi.advanceTimersByTimeAsync(0)
    expect(feed.getSnapshot()).toMatchObject({ status: 'ready', signals: coffee })
    listener.mockClear()

    // 切到 meal，请求挂起
    const reqMeal = deferred<NearbySignal[]>()
    getNearbySignals.mockReturnValueOnce(reqMeal.promise)
    feed.update(makeParams('meal'))

    // 299ms 仍保留旧列表，不切骨架
    await vi.advanceTimersByTimeAsync(STALE_MS - 1)
    expect(feed.getSnapshot()).toMatchObject({ status: 'ready', signals: coffee })

    // 到 300ms（STALE_MS）切出骨架
    await vi.advanceTimersByTimeAsync(1)
    expect(feed.getSnapshot()).toEqual({ status: 'loading' })
    expect(listener).toHaveBeenCalledTimes(1)

    // 骨架刚出现 50ms 时请求返回：应继续停留在骨架
    await vi.advanceTimersByTimeAsync(50)
    reqMeal.resolve(meal)
    await vi.advanceTimersByTimeAsync(0)
    expect(feed.getSnapshot()).toEqual({ status: 'loading' })
    expect(listener).toHaveBeenCalledTimes(1)

    // 再过 249ms（骨架累计 299ms）：仍未切出结果
    await vi.advanceTimersByTimeAsync(MIN_SKELETON_MS - 50 - 1)
    expect(feed.getSnapshot()).toEqual({ status: 'loading' })
    expect(listener).toHaveBeenCalledTimes(1)

    // 满 300ms（MIN_SKELETON_MS）：emit('ready')
    await vi.advanceTimersByTimeAsync(1)
    expect(feed.getSnapshot()).toMatchObject({ status: 'ready', signals: meal })
    expect(listener).toHaveBeenCalledTimes(2)

    stop()
  })

  it('骨架保底等待期间发起了新查询（新 ticket），旧结果不会覆盖', async () => {
    const coffee = [makeSignal('c-1', 'coffee')]
    const meal = [makeSignal('m-1', 'meal')]
    const basketball = [makeSignal('b-1', 'basketball')]
    getNearbySignals.mockResolvedValueOnce(coffee)

    const feed = createNearbyFeed(vi.fn())
    const stop = feed.start()
    feed.update(makeParams('coffee'))
    await vi.advanceTimersByTimeAsync(0)

    const reqMeal = deferred<NearbySignal[]>()
    getNearbySignals.mockReturnValueOnce(reqMeal.promise)
    feed.update(makeParams('meal'))
    const mealTicket = feed.currentTicket()

    await vi.advanceTimersByTimeAsync(STALE_MS)
    expect(feed.getSnapshot()).toEqual({ status: 'loading' })

    // 骨架出现 50ms 时 meal 返回，进入 250ms 的保底等待
    await vi.advanceTimersByTimeAsync(50)
    reqMeal.resolve(meal)
    await vi.advanceTimersByTimeAsync(0)
    expect(feed.getSnapshot()).toEqual({ status: 'loading' })

    // 等待期间再切到 basketball（领取新 ticket）
    const reqBasketball = deferred<NearbySignal[]>()
    getNearbySignals.mockReturnValueOnce(reqBasketball.promise)
    await vi.advanceTimersByTimeAsync(50)
    feed.update(makeParams('basketball'))
    const basketballTicket = feed.currentTicket()
    expect(basketballTicket).toBeGreaterThan(mealTicket)

    // 走过原本 meal 的保底计时点：旧结果不得落盘
    await vi.advanceTimersByTimeAsync(MIN_SKELETON_MS)
    expect(feed.getSnapshot()).toEqual({ status: 'loading' })

    // 新查询返回后落盘的应是 basketball 的结果
    reqBasketball.resolve(basketball)
    await vi.advanceTimersByTimeAsync(0)
    expect(feed.getSnapshot()).toMatchObject({ status: 'ready', signals: basketball, ticket: basketballTicket })

    stop()
  })

  it('骨架保底等待期间停止轮询（卸载），旧结果不会覆盖', async () => {
    const coffee = [makeSignal('c-1', 'coffee')]
    const meal = [makeSignal('m-1', 'meal')]
    getNearbySignals.mockResolvedValueOnce(coffee)

    const feed = createNearbyFeed(vi.fn())
    const listener = vi.fn()
    feed.subscribe(listener)
    const stop = feed.start()
    feed.update(makeParams('coffee'))
    await vi.advanceTimersByTimeAsync(0)

    const reqMeal = deferred<NearbySignal[]>()
    getNearbySignals.mockReturnValueOnce(reqMeal.promise)
    feed.update(makeParams('meal'))

    await vi.advanceTimersByTimeAsync(STALE_MS)
    expect(feed.getSnapshot()).toEqual({ status: 'loading' })
    listener.mockClear()

    // 骨架出现 50ms 返回，随后停止轮询
    await vi.advanceTimersByTimeAsync(50)
    reqMeal.resolve(meal)
    await vi.advanceTimersByTimeAsync(0)
    stop()

    // 推进远超 MIN_SKELETON_MS：状态不被覆盖，也不再通知订阅者
    await vi.advanceTimersByTimeAsync(MIN_SKELETON_MS * 3)
    expect(feed.getSnapshot()).toEqual({ status: 'loading' })
    expect(listener).not.toHaveBeenCalled()
  })
})
