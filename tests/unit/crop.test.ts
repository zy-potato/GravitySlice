/**
 * 发帖裁剪的纯计算（src/app/plaza/crop.ts，DATA §21.3）：无 React、无 DOM。
 */
import { describe, expect, it } from 'vitest'

import {
  ASPECT_RATIO, CROP_DEFAULT, ZOOM_MAX, ZOOM_MIN, clampCrop, cropBoxStyle, fitSize, isDefaultCrop, outputSize, sameCrop, sourceRect, visibleFraction,
} from '../../src/app/plaza/crop'

const ASPECTS = ['3:4', '1:1', '4:3'] as const
const IMAGES = [
  { w: 300, h: 1200 }, { w: 1200, h: 300 }, { w: 800, h: 600 }, { w: 600, h: 800 }, { w: 500, h: 500 }, { w: 1080, h: 1440 }, { w: 4000, h: 3000 },
]

describe('outputSize', () => {
  it('宽固定 1080，高 1440 / 1080 / 810', () => {
    expect(outputSize('3:4')).toEqual({ width: 1080, height: 1440 })
    expect(outputSize('1:1')).toEqual({ width: 1080, height: 1080 })
    expect(outputSize('4:3')).toEqual({ width: 1080, height: 810 })
  })
})

describe('visibleFraction', () => {
  it('zoom=1 时铺满：长边方向全可见，另一方向按比例', () => {
    expect(visibleFraction(800, 600, '3:4', 1).fw).toBeCloseTo(0.75 / (4 / 3), 10)
    expect(visibleFraction(800, 600, '3:4', 1).fh).toBe(1)
    expect(visibleFraction(600, 800, '4:3', 1).fw).toBe(1)
    expect(visibleFraction(600, 800, '4:3', 1).fh).toBeCloseTo(0.5625, 10) // (3/4)/(4/3)
    expect(visibleFraction(500, 500, '1:1', 1)).toEqual({ fw: 1, fh: 1 })
  })
  it('zoom 越大看到的越少，按倍数反比', () => {
    const a = visibleFraction(800, 600, '1:1', 1)
    const b = visibleFraction(800, 600, '1:1', 2)
    expect(b.fw).toBeCloseTo(a.fw / 2, 10)
    expect(b.fh).toBeCloseTo(a.fh / 2, 10)
  })
})

describe('clampCrop', () => {
  it('zoom 夹到 1–3，非有限数回到 1', () => {
    expect(clampCrop({ zoom: 0.2, cx: 0.5, cy: 0.5 }, 600, 800, '3:4').zoom).toBe(ZOOM_MIN)
    expect(clampCrop({ zoom: 9, cx: 0.5, cy: 0.5 }, 600, 800, '3:4').zoom).toBe(ZOOM_MAX)
    expect(clampCrop({ zoom: Number.NaN, cx: 0.5, cy: 0.5 }, 600, 800, '3:4').zoom).toBe(1)
    expect(clampCrop({ zoom: Infinity, cx: 0.5, cy: 0.5 }, 600, 800, '3:4').zoom).toBe(1)
  })
  it('画框不越过图片边缘（不露底），任意极端中心都落回合法范围', () => {
    for (const { w, h } of IMAGES) {
      for (const aspect of ASPECTS) {
        for (const zoom of [1, 1.7, 3]) {
          for (const [cx, cy] of [[-5, -5], [5, 5], [0, 1], [1, 0], [0.5, 0.5], [Number.NaN, Number.NaN]]) {
            const c = clampCrop({ zoom, cx: cx!, cy: cy! }, w, h, aspect)
            const { fw, fh } = visibleFraction(w, h, aspect, c.zoom)
            expect(c.cx - fw / 2).toBeGreaterThanOrEqual(-1e-9)
            expect(c.cx + fw / 2).toBeLessThanOrEqual(1 + 1e-9)
            expect(c.cy - fh / 2).toBeGreaterThanOrEqual(-1e-9)
            expect(c.cy + fh / 2).toBeLessThanOrEqual(1 + 1e-9)
          }
        }
      }
    }
  })
  it('已合法的值不被改动；幂等', () => {
    const c = { zoom: 2, cx: 0.5, cy: 0.5 }
    expect(clampCrop(c, 800, 600, '1:1')).toEqual(c)
    const wild = clampCrop({ zoom: 2, cx: 9, cy: -9 }, 800, 600, '1:1')
    expect(clampCrop(wild, 800, 600, '1:1')).toEqual(wild)
  })
})

describe('sameCrop / isDefaultCrop', () => {
  it('容差内算同一个，超出容差不同', () => {
    expect(sameCrop(CROP_DEFAULT, { zoom: 1 + 1e-6, cx: 0.5, cy: 0.5 - 1e-6 })).toBe(true)
    expect(sameCrop(CROP_DEFAULT, { zoom: 1.01, cx: 0.5, cy: 0.5 })).toBe(false)
    expect(sameCrop(CROP_DEFAULT, { zoom: 1, cx: 0.51, cy: 0.5 })).toBe(false)
  })
  it('居中铺满是默认；放大或挪动后不是', () => {
    for (const { w, h } of IMAGES) for (const aspect of ASPECTS) {
      expect(isDefaultCrop(CROP_DEFAULT, w, h, aspect)).toBe(true)
      expect(isDefaultCrop({ zoom: 1.5, cx: 0.5, cy: 0.5 }, w, h, aspect)).toBe(false)
    }
    // 800×600 放进 3:4：横向有余量，挪动横向中心就不是默认
    expect(isDefaultCrop({ zoom: 1, cx: 0.4, cy: 0.5 }, 800, 600, '3:4')).toBe(false)
  })
  it('isDefaultCrop 不替调用方夹取：没夹过的越界值不算默认，夹取后才算', () => {
    const wild = { zoom: 1, cx: 0.9, cy: 0.1 }
    expect(isDefaultCrop(wild, 600, 800, '3:4')).toBe(false)
    expect(isDefaultCrop(clampCrop(wild, 600, 800, '3:4'), 600, 800, '3:4')).toBe(true)
  })
})

describe('sourceRect', () => {
  it('三种比例 × 横竖方图 × 多种 zoom：源矩形在图内，宽高比等于帖子比例', () => {
    for (const { w, h } of IMAGES) for (const aspect of ASPECTS) for (const zoom of [1, 2, 3]) {
      const r = sourceRect({ zoom, cx: 0.5, cy: 0.5 }, w, h, aspect)
      expect(r.sx).toBeGreaterThanOrEqual(-1e-6)
      expect(r.sy).toBeGreaterThanOrEqual(-1e-6)
      expect(r.sx + r.sw).toBeLessThanOrEqual(w + 1e-6)
      expect(r.sy + r.sh).toBeLessThanOrEqual(h + 1e-6)
      expect(r.sw / r.sh).toBeCloseTo(ASPECT_RATIO[aspect], 6)
    }
  })
  it('越界的中心也被夹回图内；zoom=1 时长边方向铺满', () => {
    const r = sourceRect({ zoom: 3, cx: 99, cy: -99 }, 1200, 300, '4:3')
    expect(r.sx + r.sw).toBeLessThanOrEqual(1200 + 1e-6)
    expect(r.sy).toBeGreaterThanOrEqual(-1e-6)
    const full = sourceRect(CROP_DEFAULT, 1200, 300, '4:3')
    expect(full.sw).toBeCloseTo(400, 6) // 4:3 取 300 高 → 宽 400
    expect(full.sh).toBeCloseTo(300, 6)
    expect(full.sx).toBeCloseTo(400, 6) // 居中
  })
  it('原图比例等于帖子比例、zoom=1：就是整张图', () => {
    const r = sourceRect(CROP_DEFAULT, 600, 800, '3:4')
    expect(r.sx).toBeCloseTo(0, 6); expect(r.sy).toBeCloseTo(0, 6)
    expect(r.sw).toBeCloseTo(600, 6); expect(r.sh).toBeCloseTo(800, 6)
  })
})

describe('cropBoxStyle', () => {
  const pct = (v: string) => Number.parseFloat(v)
  it('默认铺满：图宽或高恰为 100%，另一方向超出并居中', () => {
    const s = cropBoxStyle(CROP_DEFAULT, 1200, 300, '4:3')
    expect(pct(s.height)).toBeCloseTo(100, 6)
    expect(pct(s.width)).toBeCloseTo(300, 6) // 1200:300 放进 4:3，宽是容器的 3 倍
    expect(pct(s.left)).toBeCloseTo(-100, 6)
    expect(pct(s.top)).toBeCloseTo(0, 6)
  })
  it('任何裁剪下图片都盖满容器（left/top ≤ 0 且 left+width ≥ 100）', () => {
    for (const { w, h } of IMAGES) for (const aspect of ASPECTS) for (const [zoom, cx, cy] of [[1, 0, 0], [2, 1, 1], [3, 0.2, 0.9], [2, 0.5, 0.5]] as const) {
      const s = cropBoxStyle({ zoom, cx, cy }, w, h, aspect)
      expect(pct(s.left)).toBeLessThanOrEqual(1e-6)
      expect(pct(s.top)).toBeLessThanOrEqual(1e-6)
      expect(pct(s.left) + pct(s.width)).toBeGreaterThanOrEqual(100 - 1e-6)
      expect(pct(s.top) + pct(s.height)).toBeGreaterThanOrEqual(100 - 1e-6)
    }
  })
})

describe('fitSize', () => {
  const L = { short: 1440, long: 2160, maxLong: 8192, maxPixels: 16e6 }
  it('参考值', () => {
    expect(fitSize(4000, 3000, L)).toEqual({ width: 2160, height: 1620 })
    expect(fitSize(1080, 20000, L)).toEqual({ width: 442, height: 8192 })
    expect(fitSize(8000, 2000, L)).toEqual({ width: 5760, height: 1440 })
    expect(fitSize(800, 600, L)).toEqual({ width: 800, height: 600 })
  })
  it('只缩不放；长边与面积上限生效；尺寸至少 1', () => {
    for (const [w, h] of [[100, 100], [3000, 100], [9000, 9000], [1, 20000], [5000, 5000]] as const) {
      const r = fitSize(w, h, L)
      expect(r.width).toBeLessThanOrEqual(w)
      expect(r.height).toBeLessThanOrEqual(h)
      expect(Math.max(r.width, r.height)).toBeLessThanOrEqual(8192)
      expect(r.width * r.height).toBeLessThanOrEqual(16e6 * 1.001)
      expect(r.width).toBeGreaterThanOrEqual(1)
      expect(r.height).toBeGreaterThanOrEqual(1)
    }
  })
  it('不给 maxPixels 时不限面积', () => {
    expect(fitSize(4000, 3000, { short: 1440, long: 2160, maxLong: 8192 })).toEqual({ width: 2160, height: 1620 })
  })
})
