/**
 * 演示信号生成契约测试（docs/DATA.md §9.3 分布契约 + 行为契约）。
 *
 * 每个用例新建注入假时钟的独立内存 store，绝不碰 `@/data` 单例；
 * 坐标通过 spy `store.seed` 拿到生成器写入的网格值（store 对外视图不含坐标），
 * 距离按「吸附 200m 的信号点 ↔ 吸附 100m 的查询原点」的 Haversine 计算，与数据层口径一致。
 */
import { describe, expect, it, vi } from 'vitest'

import {
  SLICES,
  TTL_MINUTES,
  type MemoryStorePrune,
  type DataStore,
  type NearbySignal,
  type SeedInput,
  type SeedSignalInput,
  type SliceKey,
} from '@/data/store'
import { clearDemoSignals, generateDemoSignals, seedFromOrigin, type DemoOptions, type DemoResult } from '@/demo'
import { NAME_ADJECTIVES, NAME_ANIMALS, SLICE_PHRASES } from '@/demo/phrases'
import { bandOrder } from '@/lib/distance'
import { snapToGrid } from '@/lib/grid'
import { haversineMeters } from '@/lib/haversine'
import { PLACES, findPlace } from '@/lib/location'
import { containsSensitive } from '@/lib/sensitive'
import { mulberry32 } from '../fixtures/virtual-users'
import { createRegisteredMemoryStore } from '../support/auth-helper'

const T0 = Date.UTC(2026, 10, 7, 4, 0, 0)
/** V1.3-3 起 7 个切片：近距离组每切片 5 条（35），远距离组每切片 2 条（14） */
const NEAR = 5 * SLICES.length
const FAR = 2 * SLICES.length
const MINUTE = 60_000
const VIEWER = 'viewer-real'

/** 近距离组测试：契约 §10.4 近距离组独立于远距离组，这里关掉远距离组 */
function genNear(options: DemoOptions): DemoResult {
  return generateDemoSignals({ farCount: 0, ...options })
}

type TestStore = DataStore & MemoryStorePrune

interface Harness {
  store: TestStore
  clock: { t: number }
  seededSignals: () => SeedSignalInput[]
}

/** 独立 store + 可推进的假时钟 + 记录 seed 写入的信号（含坐标，仅测试可见） */
function harness(): Harness {
  const clock = { t: T0 }
  const store = createRegisteredMemoryStore({ now: () => clock.t })
  store.ensureVisitor({ id: VIEWER, name: '真实观察者' })
  const seedSpy = vi.spyOn(store, 'seed')
  return {
    store,
    clock,
    seededSignals: () =>
      seedSpy.mock.calls.flatMap(([input]: [SeedInput]) => input.signals ?? []),
  }
}

function distanceFromOrigin(origin: { lat: number; lng: number }, s: SeedSignalInput): number {
  const o = snapToGrid(origin.lat, origin.lng, 100)
  const p = snapToGrid(s.lat, s.lng, 200)
  return haversineMeters(o.lat, o.lng, p.lat, p.lng)
}

function nearbyAll(h: Harness, origin: { lat: number; lng: number }, radius: 500 | 2000 | 5000 | 50000) {
  const bySlice = new Map<SliceKey, NearbySignal[]>()
  for (const slice of SLICES) {
    bySlice.set(slice.key, h.store.getNearbySignals(VIEWER, { slice: slice.key, origin, radiusMeters: radius }))
  }
  return bySlice
}

// 联系方式 / 门牌 / 外链 / 二维码：阿拉伯数字一律不出现（覆盖手机号、门牌号、房间号）
const CONTACT_PATTERN = /[0-9０-９@＠]|https?:|www\.|\.com|\.cn|微信|vx|v信|QQ|qq|电话|手机|加我|二维码|扫码|号楼|门牌|单元/

/** 对一个原点做 §9.3 分布契约的逐条断言 */
function assertDistribution(origin: { lat: number; lng: number }, label: string): DemoResult {
  const h = harness()
  const result = genNear({ origin, store: h.store })
  const seeded = h.seededSignals()
  const ctx = `${label} (${origin.lat}, ${origin.lng})`

  // 基本：每切片 5 条，id 与结果一致
  expect(result.count, ctx).toBe(NEAR)
  expect(seeded, ctx).toHaveLength(NEAR)
  expect(new Set(seeded.map((s) => s.id)), ctx).toEqual(new Set(result.signalIds))
  expect(new Set(result.visitorIds).size, ctx).toBe(NEAR)

  // 切片：全覆盖，每切片恰好 count / 切片数
  for (const slice of SLICES) {
    expect(seeded.filter((s) => s.slice === slice.key), `${ctx} ${slice.key}`).toHaveLength(5)
  }

  // 距离：全部 80m–3km；≤500m ≥6 且每切片 ≥1；500m–2km ≥12
  const dist = seeded.map((s) => ({ slice: s.slice, d: distanceFromOrigin(origin, s) }))
  for (const { d } of dist) {
    expect(d, ctx).toBeGreaterThanOrEqual(80)
    expect(d, ctx).toBeLessThanOrEqual(3000)
  }
  const near = dist.filter((x) => x.d <= 500)
  expect(near.length, ctx).toBeGreaterThanOrEqual(6)
  for (const slice of SLICES) {
    expect(near.some((x) => x.slice === slice.key), `${ctx} ≤500m 缺 ${slice.key}`).toBe(true)
  }
  expect(dist.filter((x) => x.d > 500 && x.d <= 2000).length, ctx).toBeGreaterThanOrEqual(12)

  // 写入的就是网格值（生成器不产生精确位置）：再吸附 200m 是不动点
  for (const s of seeded) {
    const g = snapToGrid(s.lat, s.lng, 200)
    expect(g.lat, ctx).toBeCloseTo(s.lat, 9)
    expect(g.lng, ctx).toBeCloseTo(s.lng, 9)
  }

  // 数据层视角交叉验证：500m 每切片 ≥1；5km 每切片恰好 5 条（全部在 3km 内）
  const r500 = nearbyAll(h, origin, 500)
  const r5k = nearbyAll(h, origin, 5000)
  for (const slice of SLICES) {
    expect(r500.get(slice.key)!.length, `${ctx} 500m ${slice.key}`).toBeGreaterThanOrEqual(1)
    expect(r5k.get(slice.key)!, `${ctx} 5km ${slice.key}`).toHaveLength(5)
  }
  const views = [...r5k.values()].flat()
  expect(views).toHaveLength(NEAR)

  for (const v of views) {
    // 剩余时间 5–90 分钟
    const remaining = Date.parse(v.expiresAt) - T0
    expect(remaining, ctx).toBeGreaterThanOrEqual(5 * MINUTE)
    expect(remaining, ctx).toBeLessThanOrEqual(90 * MINUTE)
    // ttl 档位 + createdAt = expiresAt − ttl，且不晚于现在
    expect(TTL_MINUTES, ctx).toContain(v.ttlMinutes)
    expect(Date.parse(v.expiresAt) - Date.parse(v.createdAt), ctx).toBe(v.ttlMinutes * MINUTE)
    expect(Date.parse(v.createdAt), ctx).toBeLessThanOrEqual(T0)
    // 标记：全部演示，发起人是本次生成的演示访客
    expect(v.isDemo, ctx).toBe(true)
    expect(v.status, ctx).toBe('active')
    expect(result.visitorIds, ctx).toContain(v.initiator.id)
    expect(h.store.getVisitor(v.initiator.id), ctx).not.toBeNull()
    expect([...v.initiator.name].length, ctx).toBeLessThanOrEqual(20)
    expect(v.initiator.name, ctx).toMatch(/^.+的.+$/)
    // 文案
    expect([...v.placeLabel].length, ctx).toBeGreaterThanOrEqual(1)
    expect([...v.placeLabel].length, ctx).toBeLessThanOrEqual(30)
    expect([...v.note].length, ctx).toBeLessThanOrEqual(40)
    expect(containsSensitive(v.placeLabel), ctx).toBeNull()
    expect(containsSensitive(v.note), ctx).toBeNull()
    expect(v.placeLabel, ctx).not.toMatch(CONTACT_PATTERN)
    expect(v.note, ctx).not.toMatch(CONTACT_PATTERN)
    expect(v.need, ctx).toBeGreaterThanOrEqual(1)
    expect(v.need, ctx).toBeLessThanOrEqual(9)
    // 隐私：视图无坐标字段
    expect(JSON.stringify(v), ctx).not.toMatch(/"(lat|lng|latGrid|lngGrid|latitude|longitude|origin)"/)
  }
  for (const slice of SLICES) {
    const longOnes = r5k.get(slice.key)!.filter((v) => Date.parse(v.expiresAt) - T0 > 30 * MINUTE)
    expect(longOnes.length, `${ctx} ${slice.key} 无 >30 分钟的信号`).toBeGreaterThanOrEqual(1)
  }
  return result
}

/** 若干确定性随机原点（覆盖南北半球、高纬度与国内常见范围） */
function randomOrigins(n: number): { lat: number; lng: number }[] {
  const rng = mulberry32(20261107)
  return Array.from({ length: n }, () => ({
    lat: Number((-60 + rng() * 120).toFixed(6)),
    lng: Number((-179 + rng() * 358).toFixed(6)),
  }))
}

describe('§9.3 分布契约（count = 5 × 切片数）', () => {
  for (const place of PLACES) {
    it(`PLACES 原点 ${place.name}：原始坐标与 200m 吸附后均满足`, () => {
      assertDistribution({ lat: place.lat, lng: place.lng }, `${place.id} raw`)
      assertDistribution(snapToGrid(place.lat, place.lng, 200), `${place.id} snapped`)
    })
  }

  it('40 个随机原点（吸附前后）均满足', () => {
    for (const [i, origin] of randomOrigins(40).entries()) {
      assertDistribution(origin, `random#${i} raw`)
      assertDistribution(snapToGrid(origin.lat, origin.lng, 200), `random#${i} snapped`)
    }
  })

  it('count=70 时每切片恰好 10 条，距离仍在 80m–3km', () => {
    const h = harness()
    const origin = snapToGrid(31.2304, 121.4737, 200)
    const result = genNear({ origin, store: h.store, count: 70 })
    expect(result.count).toBe(70)
    const seeded = h.seededSignals()
    for (const slice of SLICES) expect(seeded.filter((s) => s.slice === slice.key)).toHaveLength(10)
    for (const s of seeded) {
      const d = distanceFromOrigin(origin, s)
      expect(d).toBeGreaterThanOrEqual(80)
      expect(d).toBeLessThanOrEqual(3000)
    }
  })

  it('count=0 不生成任何数据；非法 count 抛 RangeError', () => {
    const h = harness()
    const origin = snapToGrid(31.2304, 121.4737, 200)
    expect(genNear({ origin, store: h.store, count: 0 })).toEqual({
      visitorIds: [],
      signalIds: [],
      count: 0,
    })
    expect(nearbyAll(h, origin, 5000).get('coffee')).toHaveLength(0)
    expect(() => genNear({ origin, store: h.store, count: -1 })).toThrow(RangeError)
    expect(() => genNear({ origin, store: h.store, count: 2.5 })).toThrow(RangeError)
  })
})

describe('§9.3 文案短语池（静态检查）', () => {
  it('所有短语长度合规、无敏感词、无联系方式/门牌/外链', () => {
    for (const slice of SLICES) {
      const pool = SLICE_PHRASES[slice.key]
      expect(pool.places.length).toBeGreaterThanOrEqual(5)
      expect(pool.notes.length).toBeGreaterThanOrEqual(5)
      for (const text of pool.places) {
        expect([...text].length, text).toBeLessThanOrEqual(30)
        expect(containsSensitive(text), text).toBeNull()
        expect(text, text).not.toMatch(CONTACT_PATTERN)
      }
      for (const text of pool.notes) {
        expect([...text].length, text).toBeLessThanOrEqual(40)
        expect(containsSensitive(text), text).toBeNull()
        expect(text, text).not.toMatch(CONTACT_PATTERN)
      }
      expect(pool.need[0]).toBeGreaterThanOrEqual(1)
      expect(pool.need[1]).toBeLessThanOrEqual(9)
    }
  })

  it('代号组合全部 ≤20 字且无敏感词', () => {
    for (const adj of NAME_ADJECTIVES) {
      for (const animal of NAME_ANIMALS) {
        const name = `${adj}的${animal}`
        expect([...name].length).toBeLessThanOrEqual(20)
        expect(containsSensitive(name)).toBeNull()
      }
    }
  })
})

describe('§9.3 行为契约', () => {
  const origin = snapToGrid(31.2304, 121.4737, 200)
  const snapshot = (h: Harness) =>
    [...nearbyAll(h, origin, 5000).values()]
      .flat()
      .map((v) => ({
        id: v.id,
        slice: v.slice,
        name: v.initiator.name,
        avatarSeed: v.initiator.avatarSeed,
        placeLabel: v.placeLabel,
        note: v.note,
        need: v.need,
        ttlMinutes: v.ttlMinutes,
        expiresAt: v.expiresAt,
        createdAt: v.createdAt,
        distanceBand: v.distanceBand,
      }))

  it('同一 origin 确定性：两个独立 store（同一假时钟）生成完全一致', () => {
    const a = harness()
    const b = harness()
    const ra = genNear({ origin, store: a.store })
    const rb = genNear({ origin, store: b.store })
    expect(rb).toEqual(ra)
    expect(snapshot(b)).toEqual(snapshot(a))
    expect(b.seededSignals()).toEqual(a.seededSignals())
  })

  it('同一 store 重复调用幂等：结果一致、无重复数据', () => {
    const h = harness()
    const first = genNear({ origin, store: h.store })
    const snap1 = snapshot(h)
    const second = genNear({ origin, store: h.store })
    expect(second).toEqual(first)
    expect(snapshot(h)).toEqual(snap1)
    for (const list of nearbyAll(h, origin, 5000).values()) expect(list).toHaveLength(5)
  })

  it('不传 seed 时由 origin 派生；显式 seed 覆盖 origin 派生', () => {
    const a = harness()
    const b = harness()
    const ra = genNear({ origin, store: a.store })
    const rb = genNear({ origin, store: b.store, seed: seedFromOrigin(origin) })
    expect(rb).toEqual(ra)
    const c = harness()
    const rc = genNear({ origin, store: c.store, seed: 42 })
    expect(rc.signalIds).not.toEqual(ra.signalIds)
  })

  it('换 origin 先清后建：旧演示信号与演示访客无残留', () => {
    const h = harness()
    const shanghai = snapToGrid(PLACES[0]!.lat, PLACES[0]!.lng, 200)
    const bj = findPlace('bj-guomao')!
    const beijing = snapToGrid(bj.lat, bj.lng, 200)
    const first = genNear({ origin: shanghai, store: h.store })
    const second = genNear({ origin: beijing, store: h.store })
    expect(second.signalIds.some((id) => first.signalIds.includes(id))).toBe(false)
    for (const id of first.signalIds) expect(h.store.getSignal(VIEWER, id)).toBeNull()
    for (const id of first.visitorIds) expect(h.store.getVisitor(id)).toBeNull()
    for (const list of nearbyAll(h, shanghai, 5000).values()) expect(list).toHaveLength(0)
    for (const list of nearbyAll(h, beijing, 5000).values()) expect(list).toHaveLength(5)
  })

  it('换到相邻 origin（同城 400m 外）也无残留：总数仍为每切片 5 条', () => {
    const h = harness()
    const a = snapToGrid(31.2304, 121.4737, 200)
    const b = snapToGrid(31.2304 + 400 / 111320, 121.4737, 200)
    const first = genNear({ origin: a, store: h.store })
    genNear({ origin: b, store: h.store })
    for (const id of first.signalIds) expect(h.store.getSignal(VIEWER, id)).toBeNull()
    const total = [...nearbyAll(h, b, 5000).values()].reduce((n, list) => n + list.length, 0)
    expect(total).toBe(NEAR)
  })

  it('剩余时间不续期：时钟前进后自然倒计时，超过 90 分钟全部消失', () => {
    const h = harness()
    genNear({ origin, store: h.store })
    const before = snapshot(h)
    h.clock.t = T0 + 10 * MINUTE
    const after = snapshot(h)
    // 已过期的消失，其余 expiresAt 不变
    for (const item of after) {
      expect(before.find((b) => b.id === item.id)?.expiresAt).toBe(item.expiresAt)
    }
    h.clock.t = T0 + 91 * MINUTE
    expect(snapshot(h)).toHaveLength(0)
  })

  it('clearDemoSignals 只删演示数据：真实访客、真实信号、拉黑、举报原样保留', () => {
    const h = harness()
    const { store } = h
    store.ensureVisitor({ id: 'real-a', name: '真实甲', ageConfirmedAt: new Date(T0).toISOString() })
    store.ensureVisitor({ id: 'real-b', name: '真实乙', ageConfirmedAt: new Date(T0).toISOString() })
    store.ensureVisitor({ id: 'real-c', name: '真实丙', ageConfirmedAt: new Date(T0).toISOString() })
    const realSignal = store.emitSignal('real-a', {
      slice: 'coffee',
      lat: origin.lat + 0.001,
      lng: origin.lng,
      placeLabel: '楼下咖啡店',
      note: '真实的一条',
      need: 1,
      ttlMinutes: 60,
    })
    store.block('real-b', 'real-c')
    const realReport = store.report('real-c', { targetType: 'signal', targetId: realSignal.id, reason: '测试' })

    const demo = genNear({ origin, store })
    // 真实访客回应一条演示信号（演示信号被清后该回应随之移除）
    const demoCoffee = demo.signalIds.find((id) => store.getSignal(VIEWER, id)?.slice === 'coffee')!
    store.respond('real-b', demoCoffee)

    clearDemoSignals(store)

    for (const id of demo.signalIds) expect(store.getSignal(VIEWER, id)).toBeNull()
    for (const id of demo.visitorIds) expect(store.getVisitor(id)).toBeNull()
    // 真实数据不动
    for (const id of ['real-a', 'real-b', 'real-c', VIEWER]) expect(store.getVisitor(id)).not.toBeNull()
    const coffee = store.getNearbySignals(VIEWER, { slice: 'coffee', origin, radiusMeters: 5000 })
    expect(coffee.map((s) => s.id)).toEqual([realSignal.id])
    expect(coffee[0]!.isDemo).toBe(false)
    // 拉黑仍生效（双向）：丙的信号观察者能看到，乙看不到
    const cSignal = store.emitSignal('real-c', {
      slice: 'meal',
      lat: origin.lat,
      lng: origin.lng + 0.001,
      placeLabel: '园区食堂门口',
      note: '',
      need: 2,
      ttlMinutes: 30,
    })
    const mealFor = (viewer: string) =>
      store.getNearbySignals(viewer, { slice: 'meal', origin, radiusMeters: 5000 }).map((s) => s.id)
    expect(mealFor(VIEWER)).toEqual([cSignal.id])
    expect(mealFor('real-b')).toEqual([])
    expect(store.block('real-b', 'real-c').createdAt).toBe(new Date(T0).toISOString())
    // 举报仍在：同人重复举报返回原记录
    expect(store.report('real-c', { targetType: 'signal', targetId: realSignal.id, reason: '再报' }).id).toBe(
      realReport.id,
    )
  })

  it('clearDemoSignals 在未生成过的 store 上是空操作；重复清理幂等', () => {
    const h = harness()
    expect(() => clearDemoSignals(h.store)).not.toThrow()
    genNear({ origin, store: h.store })
    clearDemoSignals(h.store)
    expect(() => clearDemoSignals(h.store)).not.toThrow()
    expect(h.store.getVisitor(VIEWER)).not.toBeNull()
  })

  it('不同 store 的演示数据互不影响（清理按 store 隔离）', () => {
    const a = harness()
    const b = harness()
    genNear({ origin, store: a.store })
    genNear({ origin, store: b.store })
    clearDemoSignals(a.store)
    expect(snapshot(a)).toHaveLength(0)
    expect(snapshot(b)).toHaveLength(NEAR)
  })
})

describe('§10.4 远距离组（farCount）', () => {
  const origin = snapToGrid(31.2304, 121.4737, 200)
  const near = (h: Harness) => h.seededSignals().filter((s) => distanceFromOrigin(origin, s) <= 3000)

  it('缺省 farCount = 2 × 切片数：每切片 2 条远距离', () => {
    const h = harness()
    const r = generateDemoSignals({ origin, store: h.store })
    // 实现的 count 只含近距离组（与 backend 报告“含远距离组”不符，见 test 报告已知问题）
    expect(r.count).toBe(NEAR)
    expect(r.signalIds).toHaveLength(NEAR + FAR)
    expect(r.visitorIds).toHaveLength(NEAR + FAR)
    expect(h.seededSignals()).toHaveLength(NEAR + FAR)
    for (const slice of SLICES) {
      const far = h.seededSignals().filter((s) => s.slice === slice.key && distanceFromOrigin(origin, s) > 3000)
      expect(far, slice.key).toHaveLength(2)
    }
  })

  it('每切片一半 5–10km、一半 10–45km（farCount = 2 / 6 × 切片数）', () => {
    for (const farCount of [FAR, 3 * FAR]) {
      const h = harness()
      generateDemoSignals({ origin, store: h.store, farCount })
      const per = farCount / SLICES.length
      for (const slice of SLICES) {
        const ds = h.seededSignals()
          .filter((s) => s.slice === slice.key)
          .map((s) => distanceFromOrigin(origin, s))
          .filter((d) => d > 3000)
        expect(ds, `${slice.key} ${farCount}`).toHaveLength(per)
        expect(ds.filter((d) => d >= 5000 && d < 10000), `${slice.key} 5-10km`).toHaveLength(per / 2)
        expect(ds.filter((d) => d >= 10000 && d <= 45000), `${slice.key} 10km+`).toHaveLength(per / 2)
      }
    }
  })

  it('同城视图（50000）每切片各有 5-10km 与 10km+；小半径看不到远距离组', () => {
    const h = harness()
    generateDemoSignals({ origin, store: h.store })
    for (const slice of SLICES) {
      const list = h.store.getNearbySignals(VIEWER, { slice: slice.key, origin, radiusMeters: 50000 })
      const bands = list.map((v) => v.distanceBand)
      expect(bands, slice.key).toContain('5-10km')
      expect(bands, slice.key).toContain('10km+')
      // 排序：档位非递减
      const orders = bands.map((b) => bandOrder[b])
      expect(orders).toEqual([...orders].sort((a, b) => a - b))
    }
    for (const list of nearbyAll(h, origin, 5000).values()) {
      expect(list).toHaveLength(5)
      for (const v of list) expect(bandOrder[v.distanceBand]).toBeLessThanOrEqual(5)
    }
    const total50 = [...nearbyAll(h, origin, 50000).values()].reduce((n, l) => n + l.length, 0)
    expect(total50).toBe(NEAR + FAR)
  })

  it('远距离演示信号：标记演示、无坐标字段、文案合规', () => {
    const h = harness()
    generateDemoSignals({ origin, store: h.store })
    for (const list of nearbyAll(h, origin, 50000).values()) {
      for (const v of list) {
        expect(v.isDemo).toBe(true)
        expect(JSON.stringify(v)).not.toMatch(/"(lat|lng|latGrid|lngGrid|latitude|longitude|origin)"/)
        expect(containsSensitive(v.note)).toBeNull()
      }
    }
  })

  it('farCount 非切片数的倍数、负数、小数抛 RangeError；0 不生成远距离组', () => {
    for (const farCount of [1, 6, 12, 13, -7, 2.5, Number.NaN]) {
      const h = harness()
      expect(() => generateDemoSignals({ origin, store: h.store, farCount }), String(farCount)).toThrow(RangeError)
    }
    const h = harness()
    const r = generateDemoSignals({ origin, store: h.store, farCount: 0 })
    expect(r.count).toBe(NEAR)
    expect(h.seededSignals()).toHaveLength(NEAR)
  })

  it('farCount 变化不影响近距离组（位置、文案、代号、id 前 NEAR 条）', () => {
    const key = (s: SeedSignalInput) => JSON.stringify([s.id, s.slice, s.lat, s.lng, s.placeLabel, s.note, s.need, s.ttlMinutes])
    const base = harness()
    generateDemoSignals({ origin, store: base.store, farCount: 0 })
    const ref = base.seededSignals().map(key)
    for (const farCount of [7, 14, 70]) {
      const h = harness()
      generateDemoSignals({ origin, store: h.store, farCount })
      expect(near(h).map(key), `farCount=${farCount}`).toEqual(ref)
    }
  })

  it('远距离组 id 唯一，格式沿用 demo-s-*，clearDemoSignals 一并清除', () => {
    const h = harness()
    const r = generateDemoSignals({ origin, store: h.store })
    expect(new Set(r.signalIds).size).toBe(NEAR + FAR)
    for (const id of r.signalIds) expect(id).toMatch(/^demo-s-/)
    clearDemoSignals(h.store)
    for (const id of r.signalIds) expect(h.store.getSignal(VIEWER, id)).toBeNull()
    for (const id of r.visitorIds) expect(h.store.getVisitor(id)).toBeNull()
  })

  it('同 origin 确定性（含远距离组）', () => {
    const a = harness()
    const b = harness()
    expect(generateDemoSignals({ origin, store: a.store })).toEqual(generateDemoSignals({ origin, store: b.store }))
    expect(a.seededSignals()).toEqual(b.seededSignals())
  })
})
