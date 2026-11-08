/**
 * 定位工具测试（docs/DATA.md §9.1）：requestLocation 各分支 + PLACES / DEFAULT_PLACE / findPlace。
 * 用假 navigator（vi.stubGlobal）+ fake timers，不依赖真实浏览器。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'

import { requestLocation } from '@/lib/geolocation'
import { DEFAULT_PLACE, PLACES, findPlace } from '@/lib/location'
import { CITIES, findCity } from '@/lib/places'

type GetCurrentPosition = (
  success: PositionCallback,
  error?: PositionErrorCallback | null,
  options?: PositionOptions,
) => void

interface FakeGeo {
  success?: PositionCallback
  error?: PositionErrorCallback | null
  options?: PositionOptions
  calls: number
}

/** 安装假 navigator.geolocation；impl 缺省为「挂起」（记下回调，由测试手动触发） */
function stubGeo(impl?: GetCurrentPosition): FakeGeo {
  const geo: FakeGeo = { calls: 0 }
  vi.stubGlobal('navigator', {
    geolocation: {
      getCurrentPosition: ((success, error, options) => {
        geo.calls += 1
        geo.success = success
        geo.error = error
        geo.options = options
        impl?.(success, error, options)
      }) satisfies GetCurrentPosition,
    },
  })
  return geo
}

const position = (lat: number, lng: number, accuracy = 25) =>
  ({ coords: { latitude: lat, longitude: lng, accuracy } }) as GeolocationPosition
const positionError = (code: number) => ({ code, message: 'x' }) as GeolocationPositionError

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('requestLocation 即时结果', () => {
  it('node 环境（navigator 无 geolocation）→ unavailable，带可展示中文', async () => {
    const result = await requestLocation()
    expect(result.status).toBe('unavailable')
    if (result.status === 'unavailable') {
      expect(result.message).toMatch(/[一-龥]/)
      expect(result.timedOut).toBeUndefined()
    }
  })

  it('navigator 不存在 → unavailable', async () => {
    vi.stubGlobal('navigator', undefined)
    expect((await requestLocation()).status).toBe('unavailable')
  })

  it('getCurrentPosition 不是函数 → unavailable', async () => {
    vi.stubGlobal('navigator', { geolocation: {} })
    expect((await requestLocation()).status).toBe('unavailable')
  })

  it('granted → 原样返回精确坐标与精度（由调用方负责吸附）', async () => {
    stubGeo((ok) => ok(position(31.23456, 121.47891, 30)))
    expect(await requestLocation()).toEqual({ status: 'granted', lat: 31.23456, lng: 121.47891, accuracyMeters: 30 })
  })

  it('granted 但精度非有限数 → accuracyMeters 记 0', async () => {
    stubGeo((ok) => ok(position(31.2, 121.4, Number.NaN)))
    expect(await requestLocation()).toEqual({ status: 'granted', lat: 31.2, lng: 121.4, accuracyMeters: 0 })
  })

  it('granted 但坐标非有限数 → unavailable', async () => {
    stubGeo((ok) => ok(position(Number.NaN, 121.4)))
    expect((await requestLocation()).status).toBe('unavailable')
  })

  it('denied（code 1）→ { status: denied }', async () => {
    stubGeo((_ok, err) => err?.(positionError(1)))
    expect(await requestLocation()).toEqual({ status: 'denied' })
  })

  it('POSITION_UNAVAILABLE（code 2）→ unavailable，不带 timedOut', async () => {
    stubGeo((_ok, err) => err?.(positionError(2)))
    const result = await requestLocation()
    expect(result).toEqual({ status: 'unavailable', message: expect.stringMatching(/[一-龥]/) })
  })

  it('浏览器 TIMEOUT（code 3）→ unavailable，不带 timedOut（只有外层兜底才带）', async () => {
    stubGeo((_ok, err) => err?.(positionError(3)))
    const result = await requestLocation()
    expect(result.status).toBe('unavailable')
    expect('timedOut' in result).toBe(false)
  })

  it('同步抛错（如被策略禁用）→ unavailable，不 reject', async () => {
    stubGeo(() => {
      throw new Error('blocked by permissions policy')
    })
    await expect(requestLocation()).resolves.toMatchObject({ status: 'unavailable' })
  })

  it('传给浏览器的选项：不传 onLateResult 时 timeout = timeoutMs（缺省 4000）', async () => {
    const geo = stubGeo((ok) => ok(position(1, 1)))
    await requestLocation()
    expect(geo.options).toMatchObject({ enableHighAccuracy: false, timeout: 4000 })
    await requestLocation({ timeoutMs: 2500 })
    expect(geo.options?.timeout).toBe(2500)
  })
})

describe('requestLocation 超时兜底与迟到结果', () => {
  it('挂起 → 恰好在 timeoutMs（缺省 4000）resolve unavailable + timedOut', async () => {
    vi.useFakeTimers()
    stubGeo()
    let settled = false
    const p = requestLocation().then((r) => {
      settled = true
      return r
    })
    await vi.advanceTimersByTimeAsync(3999)
    expect(settled).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(await p).toEqual({ status: 'unavailable', message: expect.any(String), timedOut: true })
    // 未传 onLateResult：不保留任何计时器
    expect(vi.getTimerCount()).toBe(0)
  })

  it('未传 onLateResult：超时后迟到的 granted 被忽略且不抛错', async () => {
    vi.useFakeTimers()
    const geo = stubGeo()
    const p = requestLocation({ timeoutMs: 4000 })
    await vi.advanceTimersByTimeAsync(4000)
    expect((await p).status).toBe('unavailable')
    expect(() => geo.success?.(position(31.2, 121.4))).not.toThrow()
    expect(() => geo.error?.(positionError(1))).not.toThrow()
  })

  it('传 onLateResult 时浏览器 timeout 放宽到覆盖迟到窗口', async () => {
    vi.useFakeTimers()
    const geo = stubGeo()
    void requestLocation({ timeoutMs: 4000, onLateResult: () => {} })
    expect(geo.options?.timeout).toBe(30_000)
    void requestLocation({ timeoutMs: 4000, onLateResult: () => {}, lateWindowMs: 12_000 })
    expect(geo.options?.timeout).toBe(12_000)
    await vi.runAllTimersAsync()
  })

  it('迟到 granted（窗口内）→ onLateResult 恰好一次，且在 promise resolve 之后', async () => {
    vi.useFakeTimers()
    const geo = stubGeo()
    const order: string[] = []
    const late = vi.fn(() => order.push('late'))
    const p = requestLocation({ timeoutMs: 4000, onLateResult: late }).then((r) => {
      order.push('resolved')
      return r
    })
    await vi.advanceTimersByTimeAsync(4000)
    expect((await p).status).toBe('unavailable')
    expect(late).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(6000)
    geo.success?.(position(31.23456, 121.47891, 20))
    geo.success?.(position(31.3, 121.5, 20))
    geo.error?.(positionError(1))
    expect(late).toHaveBeenCalledTimes(1)
    expect(late).toHaveBeenCalledWith({ status: 'granted', lat: 31.23456, lng: 121.47891, accuracyMeters: 20 })
    expect(order).toEqual(['resolved', 'late'])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('迟到 denied（窗口内）→ onLateResult({ status: denied }) 恰好一次', async () => {
    vi.useFakeTimers()
    const geo = stubGeo()
    const late = vi.fn()
    const p = requestLocation({ timeoutMs: 4000, onLateResult: late, lateWindowMs: 20_000 })
    await vi.advanceTimersByTimeAsync(4000)
    await p
    await vi.advanceTimersByTimeAsync(10_000)
    geo.error?.(positionError(1))
    geo.success?.(position(31.2, 121.4))
    expect(late).toHaveBeenCalledTimes(1)
    expect(late).toHaveBeenCalledWith({ status: 'denied' })
    expect(vi.getTimerCount()).toBe(0)
  })

  it('迟到 unavailable（code 2/3）被忽略，并关闭窗口（之后的 granted 也不再回调）', async () => {
    vi.useFakeTimers()
    const geo = stubGeo()
    const late = vi.fn()
    const p = requestLocation({ timeoutMs: 4000, onLateResult: late })
    await vi.advanceTimersByTimeAsync(4000)
    await p
    geo.error?.(positionError(2))
    geo.success?.(position(31.2, 121.4))
    expect(late).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('窗口外（lateWindowMs 从调用时刻起算）的迟到结果被忽略，计时器清空', async () => {
    vi.useFakeTimers()
    const geo = stubGeo()
    const late = vi.fn()
    const p = requestLocation({ timeoutMs: 4000, onLateResult: late, lateWindowMs: 30_000 })
    await vi.advanceTimersByTimeAsync(4000)
    await p
    expect(vi.getTimerCount()).toBe(1)
    await vi.advanceTimersByTimeAsync(25_999)
    expect(vi.getTimerCount()).toBe(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(vi.getTimerCount()).toBe(0)
    geo.success?.(position(31.2, 121.4))
    expect(late).not.toHaveBeenCalled()
  })

  it('窗口边界内最后一刻（29.999s）的迟到结果仍会回调', async () => {
    vi.useFakeTimers()
    const geo = stubGeo()
    const late = vi.fn()
    const p = requestLocation({ timeoutMs: 4000, onLateResult: late })
    await vi.advanceTimersByTimeAsync(4000)
    await p
    await vi.advanceTimersByTimeAsync(25_999)
    geo.success?.(position(31.2, 121.4))
    expect(late).toHaveBeenCalledTimes(1)
  })

  it('lateWindowMs ≤ timeoutMs 时没有迟到窗口', async () => {
    vi.useFakeTimers()
    const geo = stubGeo()
    const late = vi.fn()
    const p = requestLocation({ timeoutMs: 4000, onLateResult: late, lateWindowMs: 4000 })
    await vi.advanceTimersByTimeAsync(4000)
    await p
    expect(vi.getTimerCount()).toBe(0)
    geo.success?.(position(31.2, 121.4))
    expect(late).not.toHaveBeenCalled()
  })

  it('按时 granted 不触发迟到回调，计时器全部清理', async () => {
    vi.useFakeTimers()
    const geo = stubGeo()
    const late = vi.fn()
    const p = requestLocation({ timeoutMs: 4000, onLateResult: late })
    await vi.advanceTimersByTimeAsync(1000)
    geo.success?.(position(31.2, 121.4))
    expect((await p).status).toBe('granted')
    geo.success?.(position(31.3, 121.5))
    await vi.advanceTimersByTimeAsync(60_000)
    expect(late).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('按时 denied 不触发迟到回调', async () => {
    vi.useFakeTimers()
    const geo = stubGeo()
    const late = vi.fn()
    const p = requestLocation({ timeoutMs: 4000, onLateResult: late })
    geo.error?.(positionError(1))
    expect(await p).toEqual({ status: 'denied' })
    geo.success?.(position(31.3, 121.5))
    await vi.advanceTimersByTimeAsync(60_000)
    expect(late).not.toHaveBeenCalled()
  })

  it('同步抛错 + onLateResult：立即 unavailable，不留计时器、不回调', async () => {
    vi.useFakeTimers()
    stubGeo(() => {
      throw new Error('blocked')
    })
    const late = vi.fn()
    expect((await requestLocation({ onLateResult: late })).status).toBe('unavailable')
    await vi.advanceTimersByTimeAsync(60_000)
    expect(late).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('PLACES / DEFAULT_PLACE / findPlace', () => {
  it('DEFAULT_PLACE 是上海人民广场，且是 PLACES 首项', () => {
    expect(DEFAULT_PLACE).toMatchObject({ id: 'sh-peoples-square', lat: 31.2304, lng: 121.4737 })
    expect(PLACES[0]).toBe(DEFAULT_PLACE)
  })

  it('地点表：id 唯一、覆盖四个一线城市、短名不带城市前缀、坐标有效', () => {
    expect(PLACES.length).toBeGreaterThanOrEqual(6)
    expect(new Set(PLACES.map((p) => p.id)).size).toBe(PLACES.length)
    const cityNames = new Set(PLACES.map((p) => findCity(p.cityId)?.name))
    for (const city of ['上海', '北京', '深圳', '广州']) expect(cityNames.has(city)).toBe(true)
    for (const p of PLACES) {
      expect(p.lat).toBeGreaterThan(18)
      expect(p.lat).toBeLessThan(54)
      expect(p.lng).toBeGreaterThan(73)
      expect(p.lng).toBeLessThan(136)
      expect(p.name.length).toBeGreaterThan(0)
      expect(p.name).not.toContain('·')
      for (const c of CITIES) expect(p.name.startsWith(`${c.name} `)).toBe(false)
    }
  })

  it('findPlace 按 id 找回，未知 id 返回 undefined', () => {
    for (const p of PLACES) expect(findPlace(p.id)).toBe(p)
    expect(findPlace('nope')).toBeUndefined()
    expect(findPlace('')).toBeUndefined()
  })
})
