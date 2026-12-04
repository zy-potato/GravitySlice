/**
 * V1.3-6b 后台「数据总览」补充单测（与 tests/unit/admin-overview.test.ts 互补，只覆盖本轮新增 / 修正的口径）：
 * - formatCompactCount 进位升「亿」（code-v1.3-6a L-1）；
 * - axisMax 纵轴上限贴近数据且中线刻度为整数；
 * - buildLineGeometry 可传入显式纵轴上限。
 */
import { describe, expect, it } from 'vitest'

import { axisMax, buildLineGeometry, formatCompactCount } from './overviewLib'

describe('formatCompactCount', () => {
  it('< 10 万照常千分位，null / NaN 为「—」', () => {
    expect(formatCompactCount(null)).toBe('—')
    expect(formatCompactCount(Number.NaN)).toBe('—')
    expect(formatCompactCount(0)).toBe('0')
    expect(formatCompactCount(99_999)).toBe('99,999')
  })

  it('≥ 10 万缩写「万」，≥ 1 亿缩写「亿」，去掉「.0」', () => {
    expect(formatCompactCount(100_000)).toBe('10万')
    expect(formatCompactCount(123_456)).toBe('12.3万')
    expect(formatCompactCount(12_345_678)).toBe('1,234.6万')
    expect(formatCompactCount(100_000_000)).toBe('1亿')
    expect(formatCompactCount(123_456_789)).toBe('1.2亿')
  })

  it('「万」舍入后满 10000 时升到「亿」，不出现「10,000万」（L-1）', () => {
    expect(formatCompactCount(99_994_999)).toBe('9,999.5万')
    expect(formatCompactCount(99_999_499)).toBe('9,999.9万')
    expect(formatCompactCount(99_999_500)).toBe('1亿')
    expect(formatCompactCount(99_999_999)).toBe('1亿')
    for (const n of [99_995_000, 99_999_000, 99_999_950]) {
      expect(formatCompactCount(n)).not.toContain('10,000万')
    }
  })
})

describe('axisMax', () => {
  it('全 0 / 非法为 1；小计数取偶数，最小 2', () => {
    expect(axisMax(0)).toBe(1)
    expect(axisMax(Number.NaN)).toBe(1)
    expect(axisMax(1)).toBe(2)
    expect(axisMax(3)).toBe(4)
    expect(axisMax(10)).toBe(10)
  })

  it('贴近数据：560 → 600、11 → 12、101 → 120、98,000 → 100,000', () => {
    expect(axisMax(560)).toBe(600)
    expect(axisMax(11)).toBe(12)
    expect(axisMax(101)).toBe(120)
    expect(axisMax(98_000)).toBe(100_000)
    expect(axisMax(130_000)).toBe(160_000)
  })

  it('≥ 10 时中线刻度（上限 ÷ 2）总是整数且上限不小于数据', () => {
    for (let max = 1; max <= 5000; max += 7) {
      const top = axisMax(max)
      expect(top).toBeGreaterThanOrEqual(max)
      if (top >= 10) expect(Number.isInteger(top / 2)).toBe(true)
    }
  })
})

describe('buildLineGeometry 显式纵轴上限', () => {
  it('传入 axisTop 时按它映射纵坐标', () => {
    const geo = buildLineGeometry([0, 300, 600], 600, 160, 600, 600)
    expect(geo.points.map((p) => p.y)).toEqual([160, 80, 0])
  })
})
