import { describe, expect, it } from 'vitest'
import { computeRates } from '../../server/src/services/funnel.service'

describe('漏斗比率统一以曝光为分母（design-v1.3-4c 中-8）', () => {
  it('信息流直接互动（无点击）不再除以 0 点击回落或超 100%', () => {
    const r = computeRates({ exposures: 100, clicks: 0, interacts: 20, converts: 5, meetups: 1 })
    expect(r.interactRate).toBe(0.2)
    expect(r.convertRate).toBe(0.05)
    expect(r.meetupRate).toBe(0.01)
  })
  it('1 次点击触发多次互动时 interacts > clicks 仍 ≤ 100%', () => {
    const r = computeRates({ exposures: 100, clicks: 10, interacts: 20, converts: 0, meetups: 0 })
    expect(r.ctr).toBe(0.1)
    expect(r.interactRate).toBe(0.2)
  })
  it('分子异常大于曝光时封顶 1，零曝光返回 0', () => {
    expect(computeRates({ exposures: 10, clicks: 0, interacts: 30, converts: 0, meetups: 0 }).interactRate).toBe(1)
    expect(computeRates({ exposures: 0, clicks: 0, interacts: 3, converts: 0, meetups: 0 }).interactRate).toBe(0)
  })
})
