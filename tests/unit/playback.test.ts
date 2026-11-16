/**
 * 播放协调器（src/app/plaza/playback.ts，DATA §24.2「同时只播一个」）。模块级单例，每条用例末尾都注销，互不污染。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'

import { claimPlayback, releasePlayback } from '@/app/plaza/playback'

const media = () => ({}) as HTMLMediaElement

describe('claimPlayback / releasePlayback', () => {
  const live: HTMLMediaElement[] = []
  const make = () => {
    const m = media()
    live.push(m)
    return m
  }
  afterEach(() => {
    for (const m of live.splice(0)) releasePlayback(m)
  })

  it('第一个登记的不会被要求让出', () => {
    const a = make()
    const yieldA = vi.fn()
    claimPlayback(a, yieldA)
    expect(yieldA).not.toHaveBeenCalled()
  })

  it('第二个开始播放时，第一个被要求让出恰好一次；新登记的不被让出', () => {
    const [a, b] = [make(), make()]
    const yieldA = vi.fn()
    const yieldB = vi.fn()
    claimPlayback(a!, yieldA)
    claimPlayback(b!, yieldB)
    expect(yieldA).toHaveBeenCalledTimes(1)
    expect(yieldB).not.toHaveBeenCalled()
  })

  it('同一个重复登记（如暂停后再播）不让出自己，只更新回调', () => {
    const a = make()
    const first = vi.fn()
    const second = vi.fn()
    claimPlayback(a, first)
    claimPlayback(a, second)
    expect(first).not.toHaveBeenCalled()
    const b = make()
    claimPlayback(b, vi.fn())
    expect(first).not.toHaveBeenCalled()
    expect(second).toHaveBeenCalledTimes(1)
  })

  it('已注销的不会再被让出；注销别人的不影响当前持有者', () => {
    const [a, b, c] = [make(), make(), make()]
    const yieldA = vi.fn()
    const yieldB = vi.fn()
    claimPlayback(a!, yieldA)
    releasePlayback(a!)
    claimPlayback(b!, yieldB)
    expect(yieldA).not.toHaveBeenCalled()
    releasePlayback(c!) // 没登记过的：无事发生
    claimPlayback(make(), vi.fn())
    expect(yieldB).toHaveBeenCalledTimes(1)
  })

  it('连续三个登记：前两个各被让出一次', () => {
    const [a, b, c] = [make(), make(), make()]
    const yieldA = vi.fn()
    const yieldB = vi.fn()
    claimPlayback(a!, yieldA)
    claimPlayback(b!, yieldB)
    claimPlayback(c!, vi.fn())
    expect(yieldA).toHaveBeenCalledTimes(1)
    expect(yieldB).toHaveBeenCalledTimes(1)
  })
})
