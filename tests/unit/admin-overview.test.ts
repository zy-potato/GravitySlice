/**
 * V1.3-4c 后台「数据总览」纯逻辑（契约 §5.3–§5.4）：格式化、坐标轴取整、折线断点与分布占比。
 */
import { describe, expect, it } from 'vitest'

import {
  barSlot,
  buildLineGeometry,
  describeSeries,
  formatCount,
  formatRate,
  niceMax,
  shortDay,
  toDistributionRows,
} from '@/admin/overviewLib'

describe('数值格式化', () => {
  it('计数：null / NaN 显示「—」，其余千分位取整', () => {
    expect(formatCount(null)).toBe('—')
    expect(formatCount(undefined)).toBe('—')
    expect(formatCount(Number.NaN)).toBe('—')
    expect(formatCount(0)).toBe('0')
    expect(formatCount(12345)).toBe('12,345')
  })

  it('比率：分母为 0 的 null 显示「—」，<10% 保留一位小数', () => {
    expect(formatRate(null)).toBe('—')
    expect(formatRate(0)).toBe('0%')
    expect(formatRate(0.0345)).toBe('3.5%')
    expect(formatRate(0.5)).toBe('50%')
    expect(formatRate(0.0000125)).toBe('<0.1%')
    expect(formatRate(1)).toBe('100%')
  })

  it('短日期去前导零，非法输入原样返回', () => {
    expect(shortDay('2026-12-03')).toBe('12/3')
    expect(shortDay('2026-01-20')).toBe('1/20')
    expect(shortDay('bad')).toBe('bad')
  })
})

describe('坐标轴与几何', () => {
  it('niceMax 取 1/2/5×10^k，全 0 时为 1', () => {
    expect(niceMax(0)).toBe(1)
    expect(niceMax(-3)).toBe(1)
    expect(niceMax(1)).toBe(1)
    expect(niceMax(3)).toBe(5)
    expect(niceMax(7)).toBe(10)
    expect(niceMax(12)).toBe(20)
    expect(niceMax(480)).toBe(500)
    expect(niceMax(501)).toBe(1000)
  })

  it('折线在 null 处断开，孤立点单独返回', () => {
    const geo = buildLineGeometry([1, 2, null, 4, null, 5, 5], 600, 100, 5)
    expect(geo.segments).toHaveLength(2)
    expect(geo.isolated.map((p) => p.index)).toEqual([3])
    expect(geo.points).toHaveLength(5)
    // 首点在左缘、末点在右缘；值 5 在顶（y=0），值 0 在底
    expect(geo.points[0]!.x).toBe(0)
    expect(geo.points.at(-1)!.x).toBe(600)
    expect(geo.points.at(-1)!.y).toBe(0)
  })

  it('全 null 序列没有任何几何；单点放在水平中点', () => {
    expect(buildLineGeometry([null, null], 600, 100, 0)).toEqual({ segments: [], points: [], isolated: [] })
    const single = buildLineGeometry([3], 600, 100, 3)
    expect(single.isolated[0]!.x).toBe(300)
  })

  it('柱宽占槽位 60%，最细 2 个单位', () => {
    expect(barSlot(10, 600)).toEqual({ slot: 60, bar: 36 })
    expect(barSlot(1000, 600).bar).toBe(2)
  })
})

describe('分布与读屏摘要', () => {
  it('按数量降序、同数保持原顺序，比例相对最大项、占比相对总数', () => {
    const rows = toDistributionRows(
      [
        { key: 'a', count: 1 },
        { key: 'b', count: 3 },
        { key: 'c', count: 1 },
      ],
      (k) => k.toUpperCase(),
    )
    expect(rows.map((r) => r.key)).toEqual(['b', 'a', 'c'])
    expect(rows[0]).toMatchObject({ label: 'B', ratio: 1, share: 0.6 })
    expect(rows[1]!.ratio).toBeCloseTo(1 / 3)
  })

  it('空分布与全 0 不除零', () => {
    expect(toDistributionRows([], (k: string) => k)).toEqual([])
    const zero = toDistributionRows([{ key: 'x', count: 0 }], (k) => k)
    expect(zero[0]).toMatchObject({ ratio: 0, share: 0 })
  })

  it('读屏摘要给出最高 / 最低 / 最近一天，缺数据时说明', () => {
    expect(describeSeries('近 7 天日活', [3, null, 12, 8])).toBe('近 7 天日活：最高 12，最低 3，最近一天 8')
    expect(describeSeries('日活', [5, null])).toBe('日活：最高 5，最低 5，最近一天 —')
    expect(describeSeries('日活', [null, null])).toBe('日活：暂无数据')
  })
})
