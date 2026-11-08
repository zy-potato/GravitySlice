/**
 * 界面格式化纯函数（src/components/format.ts，设计审查 A-4 的倒计时分档）。
 * 纯函数、不依赖 React/DOM，可在 node 下直接测边界。
 */
import { describe, expect, it } from 'vitest'

import { formatCountdown, formatDistanceBand, formatRadius } from '@/components/format'

describe('formatCountdown（<10 分钟 m:ss；10–59 分钟「N 分钟」向上取整；≥1 小时「H 小时 M 分」/「H 小时」）', () => {
  it.each([
    [0, '0:00'],
    [-5, '0:00'],
    [1.9, '0:01'],
    [59, '0:59'],
    [60, '1:00'],
    [299, '4:59'],
    [599, '9:59'],
    [600, '10 分钟'],
    [601, '11 分钟'],
    [1799, '30 分钟'],
    [3540, '59 分钟'],
    [3541, '1 小时'],
    [3600, '1 小时'],
    [3601, '1 小时 1 分'],
    [5700, '1 小时 35 分'],
    [7200, '2 小时'],
    [7199, '2 小时'],
  ])('%s 秒 → %s', (seconds, expected) => {
    expect(formatCountdown(seconds)).toBe(expected)
  })

  it('在 0–2 小时内逐秒单调：显示的分钟数不随时间增加而变大', () => {
    const toMinutes = (text: string): number => {
      const mss = /^(\d):(\d\d)$/.exec(text)
      if (mss) return Number(mss[1]) + Number(mss[2]) / 60
      const min = /^(\d+) 分钟$/.exec(text)
      if (min) return Number(min[1])
      const hm = /^(\d+) 小时(?: (\d+) 分)?$/.exec(text)
      if (hm) return Number(hm[1]) * 60 + Number(hm[2] ?? 0)
      throw new Error(`未知格式 ${text}`)
    }
    let prev = -1
    for (let s = 0; s <= 7200; s += 1) {
      const value = toMinutes(formatCountdown(s))
      expect(value).toBeGreaterThanOrEqual(prev)
      prev = value
    }
  })
})

describe('formatDistanceBand / formatRadius', () => {
  it('八个档位都有中文文案', () => {
    expect(formatDistanceBand('<100m')).toBe('100m 内')
    expect(formatDistanceBand('~200m')).toBe('约 200m')
    expect(formatDistanceBand('~500m')).toBe('约 500m')
    expect(formatDistanceBand('~1km')).toBe('约 1km')
    expect(formatDistanceBand('1-2km')).toBe('1–2km')
    expect(formatDistanceBand('2-5km')).toBe('2–5km')
    expect(formatDistanceBand('5-10km')).toBe('5–10km')
    expect(formatDistanceBand('10km+')).toBe('10km 外')
    for (const band of ['<100m', '~200m', '~500m', '~1km', '1-2km', '2-5km', '5-10km', '10km+'] as const) {
      expect(formatDistanceBand(band), band).toBeTruthy()
    }
  })

  it('半径 500/2000/5000', () => {
    expect(formatRadius(500)).toBe('500m')
    expect(formatRadius(2000)).toBe('2km')
    expect(formatRadius(5000)).toBe('5km')
  })
})
