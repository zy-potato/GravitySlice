/**
 * startQuickPoll 语义（src/app/shell/quickPoll.ts，DATA §16.4）：onEnd 只调一次、停止后不再查、
 * 上限与隐藏暂停、tick 抛错当作「还没结果」。假定时器 + 假 document，不装任何 DOM 库。
 *
 * 没覆盖到的部分：useJoinWatch 这个 hook（真实信号同时最多 2 条、新的挤掉最早的、演示信号不受限、
 * 停止后在途结果不更新状态）——不引入 React 测试依赖就无法在单测里渲染它，
 * 并发上限由 E2E（tests/e2e/demo-partner.spec.ts「快查并发上限」）间接覆盖；
 * 「在途结果丢弃」没有直接用例，只有代码审阅。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { QUICK_POLL, startQuickPoll } from '../../src/app/shell/quickPoll'

type Listener = () => void
let hidden = false
let listeners: Listener[] = []

beforeEach(() => {
  vi.useFakeTimers()
  hidden = false
  listeners = []
  vi.stubGlobal('document', {
    get hidden() {
      return hidden
    },
    addEventListener: (_: string, fn: Listener) => listeners.push(fn),
    removeEventListener: (_: string, fn: Listener) => {
      listeners = listeners.filter((l) => l !== fn)
    },
  })
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const showAgain = () => {
  hidden = false
  for (const l of [...listeners]) l()
}

describe('QUICK_POLL 常量', () => {
  it('与 §16.4 一致', () => {
    expect(QUICK_POLL.respondDemoMs).toBe(1000)
    expect(QUICK_POLL.respondRealMs).toBe(5000)
    expect(QUICK_POLL.respondMaxMs).toBe(30_000)
    expect(QUICK_POLL.respondRealMaxConcurrent).toBe(2)
    expect(QUICK_POLL.emitMs).toBe(1000)
    expect(QUICK_POLL.emitMaxMs).toBe(20_000)
  })
})

describe('startQuickPoll', () => {
  it('每隔 intervalMs 查一次；tick 返回 true 即停并调 onEnd 一次', async () => {
    const results = [false, false, true]
    const tick = vi.fn(async () => results.shift() ?? true)
    const onEnd = vi.fn()
    startQuickPoll({ intervalMs: 1000, maxMs: 30_000, tick, onEnd })
    await vi.advanceTimersByTimeAsync(999)
    expect(tick).toHaveBeenCalledTimes(0)
    await vi.advanceTimersByTimeAsync(1)
    expect(tick).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(2000)
    expect(tick).toHaveBeenCalledTimes(3)
    expect(onEnd).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(tick).toHaveBeenCalledTimes(3)
    expect(listeners).toHaveLength(0) // visibilitychange 监听已摘掉
  })

  it('到 maxMs 上限停：次数 = maxMs / intervalMs，onEnd 一次', async () => {
    const tick = vi.fn(async () => false)
    const onEnd = vi.fn()
    startQuickPoll({ intervalMs: 5000, maxMs: 30_000, tick, onEnd })
    await vi.advanceTimersByTimeAsync(120_000)
    expect(tick).toHaveBeenCalledTimes(6)
    expect(onEnd).toHaveBeenCalledTimes(1)
  })

  it('被外面停掉：不再查，onEnd 调一次，重复 stop 幂等', async () => {
    const tick = vi.fn(async () => false)
    const onEnd = vi.fn()
    const stop = startQuickPoll({ intervalMs: 1000, maxMs: 30_000, tick, onEnd })
    await vi.advanceTimersByTimeAsync(2500)
    expect(tick).toHaveBeenCalledTimes(2)
    stop()
    stop()
    await vi.advanceTimersByTimeAsync(20_000)
    expect(tick).toHaveBeenCalledTimes(2)
    expect(onEnd).toHaveBeenCalledTimes(1)
  })

  it('在途的查询在停止后回来：不再排下一次，onEnd 仍只调一次', async () => {
    let release!: (v: boolean) => void
    const tick = vi.fn(() => new Promise<boolean>((resolve) => { release = resolve }))
    const onEnd = vi.fn()
    const stop = startQuickPoll({ intervalMs: 1000, maxMs: 30_000, tick, onEnd })
    await vi.advanceTimersByTimeAsync(1000)
    expect(tick).toHaveBeenCalledTimes(1)
    stop()
    expect(onEnd).toHaveBeenCalledTimes(1)
    release(false)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(tick).toHaveBeenCalledTimes(1)
    expect(onEnd).toHaveBeenCalledTimes(1)
  })

  it('上一次没查完不叠请求', async () => {
    let release!: (v: boolean) => void
    const tick = vi.fn(() => new Promise<boolean>((resolve) => { release = resolve }))
    startQuickPoll({ intervalMs: 1000, maxMs: 30_000, tick })
    await vi.advanceTimersByTimeAsync(5000)
    expect(tick).toHaveBeenCalledTimes(1)
    release(false)
    await vi.advanceTimersByTimeAsync(1000)
    expect(tick).toHaveBeenCalledTimes(2)
  })

  it('tick 抛错当作还没结果，接着查', async () => {
    const tick = vi.fn(async () => {
      throw new Error('网络')
    })
    const onEnd = vi.fn()
    startQuickPoll({ intervalMs: 1000, maxMs: 3000, tick, onEnd })
    await vi.advanceTimersByTimeAsync(10_000)
    expect(tick).toHaveBeenCalledTimes(3)
    expect(onEnd).toHaveBeenCalledTimes(1)
  })

  it('页面隐藏时暂停（不查、不计时），回到前台重新计一个间隔', async () => {
    const tick = vi.fn(async () => false)
    startQuickPoll({ intervalMs: 1000, maxMs: 30_000, tick })
    await vi.advanceTimersByTimeAsync(1000)
    expect(tick).toHaveBeenCalledTimes(1)
    hidden = true
    await vi.advanceTimersByTimeAsync(10_000)
    expect(tick).toHaveBeenCalledTimes(1)
    showAgain()
    await vi.advanceTimersByTimeAsync(999)
    expect(tick).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(tick).toHaveBeenCalledTimes(2)
  })

  it('不传 onEnd 也能正常结束', async () => {
    const tick = vi.fn(async () => true)
    startQuickPoll({ intervalMs: 1000, maxMs: 30_000, tick })
    await vi.advanceTimersByTimeAsync(2000)
    expect(tick).toHaveBeenCalledTimes(1)
  })
})
