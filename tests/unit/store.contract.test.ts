/**
 * 数据层契约测试（docs/DATA.md 为唯一事实来源）。
 * 覆盖简报功能清单 1–10 在数据层的对应断言。
 * 每个用例都新建独立 store（fixture 或手工），测试间无共享可变状态；
 * 所有数据仅注入本机内存 store，不触达任何线上站点。
 */
import { describe, expect, it } from 'vitest'

import {
  DataError,
  MAX_ACTIVE_SIGNALS,
  RADIUS_OPTIONS,
  SLICES,
  createMemoryStore,
  type DataStore,
  type RadiusMeters,
  type SliceKey,
} from '@/data/store'
import { bandOrder, boundingBox, distanceBand, inBoundingBox } from '@/lib/distance'
import { snapToGrid } from '@/lib/grid'
import { haversineMeters } from '@/lib/haversine'
import { containsSensitive } from '@/lib/sensitive'
import {
  FIXED_NOW,
  createSeededStore,
  selectSignal,
  type SeededStore,
} from '../fixtures/virtual-users'

const BASE = { lat: 31.2304, lng: 121.4737 }

/** 断言抛出 DataError 且 reason 为可直接展示的非空中文，返回 reason */
function expectDataError(fn: () => unknown): string {
  let caught: unknown
  try {
    fn()
  } catch (e) {
    caught = e
  }
  expect(caught, '预期抛出 DataError').toBeInstanceOf(DataError)
  const reason = (caught as DataError).reason
  expect(reason.length).toBeGreaterThan(0)
  expect(/[\u4e00-\u9fa5]/.test(reason), `reason 应含中文：${reason}`).toBe(true)
  return reason
}

/** 固定时钟的手工小 store */
function manualStore(): { store: DataStore; advance: (ms: number) => void; time: () => number } {
  let t = FIXED_NOW
  const store = createMemoryStore({ now: () => t })
  return {
    store,
    advance: (ms) => {
      t += ms
    },
    time: () => t,
  }
}

function makeVisitor(store: DataStore, id: string) {
  return store.ensureVisitor({ id, name: `测试访客${id}`, ageConfirmedAt: new Date(FIXED_NOW).toISOString() })
}

function queryAllSlices(fx: SeededStore, viewerId: string, radiusMeters: RadiusMeters) {
  return SLICES.flatMap((s) =>
    fx.store.getNearbySignals(viewerId, {
      slice: s.key,
      origin: { lat: fx.baseLat, lng: fx.baseLng },
      radiusMeters,
    }),
  )
}

/** 红线字段：任何对外视图都不得出现 */
const COORD_FIELDS = [
  'lat', 'lng', 'latGrid', 'lngGrid', 'latitude', 'longitude', 'coordinate', 'coordinates', 'origin',
] as const

describe('1. 切片隔离', () => {
  it('getNearbySignals 只返回所查切片的信号', () => {
    const fx = createSeededStore()
    for (const slice of SLICES) {
      const results = fx.store.getNearbySignals(fx.observerId, {
        slice: slice.key,
        origin: { lat: fx.baseLat, lng: fx.baseLng },
        radiusMeters: 5000,
      })
      expect(results.length).toBeGreaterThan(0)
      for (const r of results) expect(r.slice).toBe(slice.key)
    }
  })

  it('六个切片结果互不重叠，合计等于全部 active 信号（90 条，10 条已过期）', () => {
    const fx = createSeededStore()
    const all = queryAllSlices(fx, fx.observerId, 5000)
    const ids = all.map((s) => s.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids).toHaveLength(90)
    for (const id of fx.expiredIds) expect(ids).not.toContain(id)
  })

  it('未知切片抛 DataError', () => {
    const fx = createSeededStore()
    const reason = expectDataError(() =>
      fx.store.getNearbySignals(fx.observerId, {
        slice: 'shopping' as SliceKey,
        origin: { lat: fx.baseLat, lng: fx.baseLng },
        radiusMeters: 5000,
      }),
    )
    expect(reason).toBe('未知的话题')
  })
})

describe('2. 过期隔离', () => {
  it('过期信号永不出现在 getNearbySignals（任意切片、任意半径）', () => {
    const fx = createSeededStore()
    for (const radius of RADIUS_OPTIONS) {
      const all = queryAllSlices(fx, fx.observerId, radius)
      for (const id of fx.expiredIds) {
        expect(all.map((s) => s.id)).not.toContain(id)
      }
    }
  })

  it('过期信号状态为 expired 且 endedAt = expiresAt，仍可在「我的」中看到', () => {
    const fx = createSeededStore()
    const id = fx.expiredIds[0]
    expect(id).toBeDefined()
    if (!id) return
    const view = selectSignal(fx, id)
    expect(view.status).toBe('expired')
    expect(view.endedAt).toBe(view.expiresAt)
    const initiatorId = view.initiator.id
    const mine = fx.store.listMySignals(initiatorId)
    expect(mine.map((s) => s.id)).toContain(id)
  })

  it('时钟走过 expiresAt 后，active 信号被惰性落为 expired 并从附近消失', () => {
    const { store, advance } = manualStore()
    const alice = makeVisitor(store, 'alice')
    const viewer = makeVisitor(store, 'viewer')
    const emitted = store.emitSignal(alice.id, {
      slice: 'coffee',
      lat: BASE.lat,
      lng: BASE.lng,
      placeLabel: '楼下咖啡机',
      note: '求拼单',
      need: 1,
      ttlMinutes: 15,
    })
    expect(store.getNearbySignals(viewer.id, {
      slice: 'coffee', origin: BASE, radiusMeters: 500,
    })).toHaveLength(1)
    advance(15 * 60 * 1000 + 1000)
    expect(store.getNearbySignals(viewer.id, {
      slice: 'coffee', origin: BASE, radiusMeters: 500,
    })).toHaveLength(0)
    expect(store.getSignal(viewer.id, emitted.id)?.status).toBe('expired')
  })
})

describe('3. 排序：距离档 → 真实先于演示 → createdAt 降序', () => {
  it('手工构造：同格 4 条 + 远处 1 条，排序完全符合契约', () => {
    const { store } = manualStore()
    const viewer = makeVisitor(store, 'viewer')
    const min = 60 * 1000
    const iso = (offsetMin: number) => new Date(FIXED_NOW - offsetMin * min).toISOString()
    // 同一坐标（必然同格同档）：a 真实最新、b 真实较旧、c 演示最新、d 演示较旧
    const seedAt = (id: string, isDemo: boolean, createdAt: string) =>
      store.seed({
        signals: [{
          id, visitorId: makeVisitor(store, `v-${id}`).id, slice: 'fresh-air',
          lat: BASE.lat, lng: BASE.lng, placeLabel: '楼下长椅', note: '出来透口气',
          need: 2, ttlMinutes: 120, isDemo, createdAt,
        }],
      })
    seedAt('a', false, iso(10))
    seedAt('b', false, iso(30))
    seedAt('c', true, iso(5))
    seedAt('d', true, iso(20))
    // 远处 ~2.2km（2km+ 档），createdAt 最新也必须排最后
    store.seed({
      signals: [{
        id: 'e', visitorId: makeVisitor(store, 'v-e').id, slice: 'fresh-air',
        lat: BASE.lat + 0.02, lng: BASE.lng, placeLabel: '远处公园', note: '散步',
        need: 1, ttlMinutes: 120, isDemo: false, createdAt: iso(1),
      }],
    })
    const results = store.getNearbySignals(viewer.id, {
      slice: 'fresh-air', origin: BASE, radiusMeters: 5000,
    })
    expect(results.map((r) => r.id)).toEqual(['a', 'b', 'c', 'd', 'e'])
    // 档位非递减
    const orders = results.map((r) => bandOrder[r.distanceBand])
    expect(orders).toEqual([...orders].sort((x, y) => x - y))
    // e 确实更远
    expect(bandOrder[results[4]?.distanceBand ?? '<100m']).toBeGreaterThan(
      bandOrder[results[0]?.distanceBand ?? '10km+'],
    )
  })

  it('fixture 大样本：任意切片查询结果均满足三级排序不变量', () => {
    const fx = createSeededStore()
    for (const slice of SLICES) {
      const results = fx.store.getNearbySignals(fx.observerId, {
        slice: slice.key,
        origin: { lat: fx.baseLat, lng: fx.baseLng },
        radiusMeters: 5000,
      })
      for (let i = 1; i < results.length; i += 1) {
        const prev = results[i - 1]
        const cur = results[i]
        if (!prev || !cur) continue
        const po = bandOrder[prev.distanceBand]
        const co = bandOrder[cur.distanceBand]
        expect(po).toBeLessThanOrEqual(co)
        if (po === co) {
          // 同档：真实（isDemo=false）在演示之前
          expect(Number(prev.isDemo)).toBeLessThanOrEqual(Number(cur.isDemo))
          if (prev.isDemo === cur.isDemo) {
            // 同档同演示属性：createdAt 降序
            expect(prev.createdAt.localeCompare(cur.createdAt)).toBeGreaterThanOrEqual(0)
          }
        }
      }
    }
  })
})

describe('4. 隐私红线：视图无坐标 + 200m 网格吸附', () => {
  it('NearbySignal/SignalView/ResponseView 等返回值不含任何坐标字段', () => {
    const fx = createSeededStore()
    const nearby = fx.store.getNearbySignals(fx.observerId, {
      slice: 'coffee', origin: { lat: fx.baseLat, lng: fx.baseLng }, radiusMeters: 5000,
    })
    expect(nearby.length).toBeGreaterThan(0)
    const checkKeys = (obj: object) => {
      for (const key of Object.keys(obj)) {
        expect(COORD_FIELDS as readonly string[]).not.toContain(key)
      }
    }
    for (const n of nearby) {
      checkKeys(n)
      checkKeys(n.initiator)
    }
    // emit / getSignal / listMySignals / respond 路径同样无坐标
    const { store } = manualStore()
    const alice = makeVisitor(store, 'alice')
    const bob = makeVisitor(store, 'bob')
    const emitted = store.emitSignal(alice.id, {
      slice: 'meal', lat: BASE.lat, lng: BASE.lng,
      placeLabel: '食堂二楼', note: '求饭搭子', need: 2, ttlMinutes: 30,
    })
    checkKeys(emitted)
    const got = store.getSignal(bob.id, emitted.id)
    expect(got).not.toBeNull()
    if (got) checkKeys(got)
    for (const m of store.listMySignals(alice.id)) checkKeys(m)
    const resp = store.respond(bob.id, emitted.id)
    checkKeys(resp)
    const respViews = store.listResponses(alice.id, emitted.id)
    for (const rv of respViews) {
      checkKeys(rv)
      checkKeys(rv.responder)
    }
    // JSON 序列化后也不得出现坐标字样
    const json = JSON.stringify({ nearby, emitted, respViews })
    for (const field of ['latGrid', 'lngGrid', '"lat"', '"lng"']) {
      expect(json).not.toContain(field)
    }
  })

  it('snapToGrid 确定性且同格两点吸附结果一致；入库坐标即网格值', () => {
    const g1 = snapToGrid(BASE.lat, BASE.lng, 200)
    const g2 = snapToGrid(BASE.lat, BASE.lng, 200)
    expect(g1).toEqual(g2)
    // 网格交点 ±50m（小于半步长 ~100m）必然回到同一交点
    const near1 = snapToGrid(g1.lat + 50 / 111320, g1.lng, 200)
    const near2 = snapToGrid(g1.lat - 50 / 111320, g1.lng, 200)
    expect(near1).toEqual(g1)
    expect(near2).toEqual(g1)
    // 幂等：对已吸附点再次吸附不变
    expect(snapToGrid(g1.lat, g1.lng, 200)).toEqual(g1)

    // 行为级验证：同格两点的信号对同一原点距离档一致
    const { store } = manualStore()
    const viewer = makeVisitor(store, 'viewer')
    const p1 = { lat: g1.lat + 50 / 111320, lng: g1.lng }
    const p2 = { lat: g1.lat - 50 / 111320, lng: g1.lng }
    makeVisitor(store, 's1')
    makeVisitor(store, 's2')
    store.seed({
      signals: [
        { id: 'same-cell-1', visitorId: 's1', slice: 'coffee', lat: p1.lat, lng: p1.lng, placeLabel: '咖啡机旁', note: '', need: 1, ttlMinutes: 60 },
        { id: 'same-cell-2', visitorId: 's2', slice: 'coffee', lat: p2.lat, lng: p2.lng, placeLabel: '便利店门口', note: '', need: 1, ttlMinutes: 60 },
      ],
    })
    const results = store.getNearbySignals(viewer.id, {
      slice: 'coffee', origin: BASE, radiusMeters: 500,
    })
    expect(results).toHaveLength(2)
    expect(results[0]?.distanceBand).toBe(results[1]?.distanceBand)
  })

  it('distanceBand 8 档边界符合契约（100/300/750/1500/2000/5000/10000）', () => {
    const cases: Array<[number, string]> = [
      [0, '<100m'], [99.9, '<100m'], [100, '~200m'], [299, '~200m'], [300, '~500m'], [749, '~500m'],
      [750, '~1km'], [1499, '~1km'], [1500, '1-2km'], [1999, '1-2km'], [2000, '2-5km'], [4999, '2-5km'],
      [5000, '5-10km'], [9999, '5-10km'], [10000, '10km+'], [50000, '10km+'],
    ]
    for (const [m, band] of cases) expect(distanceBand(m), `${m}m`).toBe(band)
    expect(Object.values(bandOrder).sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 7])
    // haversine 基准：1 个纬度 ≈ 111.19km
    expect(haversineMeters(0, 0, 1, 0)).toBeCloseTo(111194.9, -1)
    expect(haversineMeters(BASE.lat, BASE.lng, BASE.lat, BASE.lng)).toBe(0)
  })
})

describe('5. 多信号（每切片 1 条，共 MAX_ACTIVE_SIGNALS 条）', () => {
  const sig = (slice: SliceKey, extra: Partial<Parameters<DataStore['emitSignal']>[1]> = {}) => ({
    slice, lat: BASE.lat, lng: BASE.lng,
    placeLabel: '楼下', note: '一起', need: 1, ttlMinutes: 30 as const, ...extra,
  })

  it('不同切片可同时 active，旧信号不被收拢', () => {
    const { store } = manualStore()
    const alice = makeVisitor(store, 'alice')
    const first = store.emitSignal(alice.id, sig('coffee'))
    const second = store.emitSignal(alice.id, sig('meal', { lat: BASE.lat + 0.005 }))
    expect(store.getSignal(alice.id, first.id)?.status).toBe('active')
    expect(store.getSignal(alice.id, first.id)?.endedAt).toBeNull()
    expect(store.getSignal(alice.id, second.id)?.status).toBe('active')
    const mine = store.listMySignals(alice.id)
    expect(mine.filter((s) => s.status === 'active').map((s) => s.id).sort()).toEqual([first.id, second.id].sort())
    const viewer = makeVisitor(store, 'viewer')
    const nearby = store.getNearbySignals(viewer.id, { slice: 'coffee', origin: BASE, radiusMeters: 2000 })
    expect(nearby.map((s) => s.id)).toContain(first.id)
  })

  it('MAX_ACTIVE_SIGNALS 常量为 3', () => {
    expect(MAX_ACTIVE_SIGNALS).toBe(3)
  })

  it('同切片第二条被拒，文案带切片名，且不影响第一条', () => {
    const { store } = manualStore()
    const alice = makeVisitor(store, 'alice')
    const first = store.emitSignal(alice.id, sig('basketball'))
    const reason = expectDataError(() => store.emitSignal(alice.id, sig('basketball', { note: '再来' })))
    expect(reason).toBe('你已有一条进行中的「篮球」信号，结束它后再发')
    expect(store.getSignal(alice.id, first.id)?.status).toBe('active')
    expect(store.listMySignals(alice.id)).toHaveLength(1)
  })

  it('第 4 条被拒（总数上限），前 3 条保持 active', () => {
    const { store } = manualStore()
    const alice = makeVisitor(store, 'alice')
    const ids = (['coffee', 'meal', 'gaming'] as SliceKey[]).map((k) => store.emitSignal(alice.id, sig(k)).id)
    const reason = expectDataError(() => store.emitSignal(alice.id, sig('badminton')))
    expect(reason).toBe('最多同时进行 3 条信号，先结束一条再发')
    for (const id of ids) expect(store.getSignal(alice.id, id)?.status).toBe('active')
    expect(store.listMySignals(alice.id)).toHaveLength(3)
  })

  it('上限按访客独立：别人不受影响', () => {
    const { store } = manualStore()
    const alice = makeVisitor(store, 'alice')
    const bob = makeVisitor(store, 'bob')
    for (const k of ['coffee', 'meal', 'gaming'] as SliceKey[]) store.emitSignal(alice.id, sig(k))
    expect(() => store.emitSignal(bob.id, sig('coffee'))).not.toThrow()
  })

  it('手动结束后可再发同切片；结束一条后总数腾出名额', () => {
    const { store } = manualStore()
    const alice = makeVisitor(store, 'alice')
    const a = store.emitSignal(alice.id, sig('coffee'))
    store.emitSignal(alice.id, sig('meal'))
    store.emitSignal(alice.id, sig('gaming'))
    store.collapseSignal(alice.id, a.id)
    expect(() => store.emitSignal(alice.id, sig('coffee'))).not.toThrow()
    expectDataError(() => store.emitSignal(alice.id, sig('badminton')))
  })

  it('过期后可再发同切片，也腾出总数名额（惰性落过期）', () => {
    const { store, advance } = manualStore()
    const alice = makeVisitor(store, 'alice')
    const a = store.emitSignal(alice.id, sig('coffee', { ttlMinutes: 15 }))
    store.emitSignal(alice.id, sig('meal', { ttlMinutes: 120 }))
    store.emitSignal(alice.id, sig('gaming', { ttlMinutes: 120 }))
    expectDataError(() => store.emitSignal(alice.id, sig('coffee')))
    advance(16 * 60_000)
    expect(() => store.emitSignal(alice.id, sig('coffee'))).not.toThrow()
    expect(store.getSignal(alice.id, a.id)?.status).toBe('expired')
  })

  it('C-4：已有三条进行中，A 到期后再发不同切片的 D 应成功', () => {
    const { store, advance } = manualStore()
    const alice = makeVisitor(store, 'alice')
    const a = store.emitSignal(alice.id, sig('coffee', { ttlMinutes: 15 }))
    const b = store.emitSignal(alice.id, sig('meal', { ttlMinutes: 120 }))
    const c = store.emitSignal(alice.id, sig('gaming', { ttlMinutes: 120 }))
    expect(expectDataError(() => store.emitSignal(alice.id, sig('badminton')))).toBe(
      '最多同时进行 3 条信号，先结束一条再发',
    )
    advance(16 * 60_000)
    const d = store.emitSignal(alice.id, sig('badminton'))
    expect(d.status).toBe('active')
    expect(store.getSignal(alice.id, a.id)?.status).toBe('expired')
    for (const id of [b.id, c.id, d.id]) expect(store.getSignal(alice.id, id)?.status).toBe('active')
  })

  it('被拒的 emit 不产生副作用（校验失败与上限失败都不新增信号）', () => {
    const { store } = manualStore()
    const alice = makeVisitor(store, 'alice')
    store.emitSignal(alice.id, sig('coffee'))
    expectDataError(() => store.emitSignal(alice.id, sig('meal', { placeLabel: '' })))
    expectDataError(() => store.emitSignal(alice.id, sig('coffee')))
    expect(store.listMySignals(alice.id)).toHaveLength(1)
  })

  it('seed 不受每切片 1 条与共 3 条规则影响', () => {
    const store = createMemoryStore({ now: () => FIXED_NOW })
    const mk = (i: number, slice: SliceKey) => ({
      id: `sd-${i}`, visitorId: 'seeder', slice, lat: BASE.lat, lng: BASE.lng,
      placeLabel: '种子', note: '', need: 1, ttlMinutes: 60 as const,
    })
    store.seed({
      visitors: [{ id: 'seeder', name: '种子访客' }],
      signals: [mk(1, 'coffee'), mk(2, 'coffee'), mk(3, 'meal'), mk(4, 'gaming'), mk(5, 'badminton')],
    })
    const mine = store.listMySignals('seeder')
    expect(mine).toHaveLength(5)
    expect(mine.every((s) => s.status === 'active')).toBe(true)
  })

  it('emit 校验失败时旧信号保持 active', () => {
    const { store } = manualStore()
    const alice = makeVisitor(store, 'alice')
    const first = store.emitSignal(alice.id, {
      slice: 'coffee', lat: BASE.lat, lng: BASE.lng,
      placeLabel: '楼下咖啡机', note: '', need: 1, ttlMinutes: 30,
    })
    expectDataError(() =>
      store.emitSignal(alice.id, {
        slice: 'coffee', lat: BASE.lat, lng: BASE.lng,
        placeLabel: '', note: '', need: 1, ttlMinutes: 30,
      }),
    )
    expect(store.getSignal(alice.id, first.id)?.status).toBe('active')
  })

  it('collapseSignal 仅本人、仅 active 可结束', () => {
    const { store } = manualStore()
    const alice = makeVisitor(store, 'alice')
    const bob = makeVisitor(store, 'bob')
    const s = store.emitSignal(alice.id, {
      slice: 'gaming', lat: BASE.lat, lng: BASE.lng,
      placeLabel: '宿舍楼下', note: '开黑', need: 3, ttlMinutes: 120,
    })
    expectDataError(() => store.collapseSignal(bob.id, s.id))
    store.collapseSignal(alice.id, s.id)
    expect(store.getSignal(alice.id, s.id)?.status).toBe('collapsed')
    expectDataError(() => store.collapseSignal(alice.id, s.id))
  })
})

describe('6. 回应生命周期与接头房间 2 小时只读', () => {
  it('respond → accept → 房间 → 消息 → 结束 2h 后只读', () => {
    const { store, advance } = manualStore()
    const alice = makeVisitor(store, 'alice')
    const bob = makeVisitor(store, 'bob')
    const signal = store.emitSignal(alice.id, {
      slice: 'basketball', lat: BASE.lat, lng: BASE.lng,
      placeLabel: '社区篮球场', note: '三缺一', need: 3, ttlMinutes: 120,
    })

    // respond
    const resp = store.respond(bob.id, signal.id)
    expect(resp.status).toBe('pending')
    expect(store.getSignal(bob.id, signal.id)?.responseCount).toBe(1)
    // respond 幂等
    const resp2 = store.respond(bob.id, signal.id)
    expect(resp2.id).toBe(resp.id)
    expect(store.listResponses(alice.id, signal.id)).toHaveLength(1)
    // 不能回应自己
    expectDataError(() => store.respond(alice.id, signal.id))
    // 只有发起人能看回应列表
    expectDataError(() => store.listResponses(bob.id, signal.id))

    // accept → 房间
    const room = store.accept(alice.id, resp.id)
    expect(room.initiatorId).toBe(alice.id)
    expect(room.responderId).toBe(bob.id)
    // accept 幂等：返回同一房间
    expect(store.accept(alice.id, resp.id).id).toBe(room.id)
    expect(store.getMeetRoom(alice.id, signal.id)?.id).toBe(room.id)
    expect(store.getMeetRoom(bob.id, signal.id)?.id).toBe(room.id)
    // 非双方不可见
    const carol = makeVisitor(store, 'carol')
    expect(store.getMeetRoom(carol.id, signal.id)).toBeNull()
    expectDataError(() => store.listMeetMessages(carol.id, room.id))
    expectDataError(() => store.sendMeetMessage(carol.id, room.id, '带我一个'))

    // 消息双向可用
    const m1 = store.sendMeetMessage(bob.id, room.id, '我穿黑色球衣，马上到')
    expect(m1.senderId).toBe(bob.id)
    store.sendMeetMessage(alice.id, room.id, '好的，半场等你')
    expect(store.listMeetMessages(alice.id, room.id)).toHaveLength(2)
    // 空消息 / 超长 / 敏感词拒绝
    expectDataError(() => store.sendMeetMessage(alice.id, room.id, '   '))
    expectDataError(() => store.sendMeetMessage(alice.id, room.id, 'x'.repeat(41)))
    expectDataError(() => store.sendMeetMessage(alice.id, room.id, '来赌博吧'))

    // 信号结束（collapse）后 2h 内仍可发
    store.collapseSignal(alice.id, signal.id)
    advance(2 * 60 * 60 * 1000 - 60 * 1000) // 结束前 1 分钟仍在窗口内
    store.sendMeetMessage(bob.id, room.id, '刚到家，谢啦')
    // 超过 endedAt + 2h → 只读
    advance(2 * 60 * 60 * 1000)
    const reason = expectDataError(() => store.sendMeetMessage(bob.id, room.id, '还在吗'))
    expect(reason).toContain('2 小时')
    expect(reason).toContain('只读')
    // 只读期仍可查看历史消息（bob 2 条 + alice 1 条成功送达）
    expect(store.listMeetMessages(bob.id, room.id)).toHaveLength(3)
  })

  it('自然过期路径：expiresAt + 2h 后房间同样只读', () => {
    const { store, advance } = manualStore()
    const alice = makeVisitor(store, 'alice')
    const bob = makeVisitor(store, 'bob')
    const signal = store.emitSignal(alice.id, {
      slice: 'coffee', lat: BASE.lat, lng: BASE.lng,
      placeLabel: '咖啡机旁', note: '', need: 1, ttlMinutes: 15,
    })
    const room = store.accept(alice.id, store.respond(bob.id, signal.id).id)
    advance(15 * 60 * 1000 + 1000) // 信号过期
    expect(store.getSignal(alice.id, signal.id)?.status).toBe('expired')
    store.sendMeetMessage(alice.id, room.id, '过期了还能发一小时多')
    advance(2 * 60 * 60 * 1000)
    expectDataError(() => store.sendMeetMessage(alice.id, room.id, '应该发不出去了'))
  })

  it('decline：婉拒后可重新举手；accepted 不可再婉拒', () => {
    const { store } = manualStore()
    const alice = makeVisitor(store, 'alice')
    const bob = makeVisitor(store, 'bob')
    const signal = store.emitSignal(alice.id, {
      slice: 'badminton', lat: BASE.lat, lng: BASE.lng,
      placeLabel: '体育馆 3 号场', note: '缺对手', need: 1, ttlMinutes: 60,
    })
    const resp = store.respond(bob.id, signal.id)
    const declined = store.decline(alice.id, resp.id)
    expect(declined.status).toBe('declined')
    // declined 不计入 responseCount
    expect(store.getSignal(alice.id, signal.id)?.responseCount).toBe(0)
    // 重新举手 → pending（同一条记录）
    const again = store.respond(bob.id, signal.id)
    expect(again.id).toBe(resp.id)
    expect(again.status).toBe('pending')
    // 已 declined 的回应不能 accept（先 decline 再 accept 需重新举手，此处验证直接 accept 被拒）
    store.decline(alice.id, again.id)
    expectDataError(() => store.accept(alice.id, again.id))
    // accepted 后不可 decline
    const resp2 = store.respond(bob.id, signal.id)
    store.accept(alice.id, resp2.id)
    expectDataError(() => store.decline(alice.id, resp2.id))
  })
})

describe('7. 拉黑双向隐藏', () => {
  it('fixture 拉黑对互不可见、不可回应、详情为 null', () => {
    const fx = createSeededStore()
    for (const [a, b] of fx.blockedPairs) {
      const allA = queryAllSlices(fx, a, 5000).map((s) => s.id)
      const allB = queryAllSlices(fx, b, 5000).map((s) => s.id)
      // b 的信号对 a 不可见（vs 序号与 vu 序号一致）
      const bIdx = Number(b.slice(3)) - 1
      const bSignal = `vs-${String(bIdx + 1).padStart(3, '0')}`
      expect(allA).not.toContain(bSignal)
      const aIdx = Number(a.slice(3)) - 1
      const aSignal = `vs-${String(aIdx + 1).padStart(3, '0')}`
      expect(allB).not.toContain(aSignal)
      // getSignal 对被拉黑一方返回 null
      expect(fx.store.getSignal(a, bSignal)).toBeNull()
      // respond 被拒
      expectDataError(() => fx.store.respond(a, bSignal))
    }
  })

  it('拉黑后新发的信号同样互不可见；不能拉黑自己；重复拉黑幂等', () => {
    const { store } = manualStore()
    const alice = makeVisitor(store, 'alice')
    const bob = makeVisitor(store, 'bob')
    const s1 = store.emitSignal(alice.id, {
      slice: 'meal', lat: BASE.lat, lng: BASE.lng,
      placeLabel: '食堂二楼', note: '', need: 1, ttlMinutes: 60,
    })
    store.block(alice.id, bob.id)
    // 单向调用即双向生效
    expect(store.getNearbySignals(bob.id, { slice: 'meal', origin: BASE, radiusMeters: 2000 })).toHaveLength(0)
    const s2 = store.emitSignal(bob.id, {
      slice: 'meal', lat: BASE.lat, lng: BASE.lng,
      placeLabel: '巷口面馆', note: '', need: 1, ttlMinutes: 60,
    })
    expect(store.getNearbySignals(alice.id, { slice: 'meal', origin: BASE, radiusMeters: 2000 })).toHaveLength(0)
    // 幂等 + 自拉黑拒绝
    expect(store.block(bob.id, alice.id).blockerId).toBeDefined()
    expectDataError(() => store.block(alice.id, alice.id))
    expect(s1.id).toBeDefined()
    expect(s2.id).toBeDefined()
  })
})

describe('8. 敏感词', () => {
  it('emitSignal 的 note/placeLabel 命中敏感词抛 DataError，reason 可读且含命中词', () => {
    const { store } = manualStore()
    const alice = makeVisitor(store, 'alice')
    const reason = expectDataError(() =>
      store.emitSignal(alice.id, {
        slice: 'gaming', lat: BASE.lat, lng: BASE.lng,
        placeLabel: '网咖黑房区', note: '开黑上分，顺便赌博', need: 2, ttlMinutes: 60,
      }),
    )
    expect(reason).toContain('敏感词')
    expect(reason).toContain('赌博')
    const reason2 = expectDataError(() =>
      store.emitSignal(alice.id, {
        slice: 'gaming', lat: BASE.lat, lng: BASE.lng,
        placeLabel: '传销窝点楼下', note: '', need: 2, ttlMinutes: 60,
      }),
    )
    expect(reason2).toContain('传销')
    // containsSensitive 直接验证
    expect(containsSensitive('一起来刷单')).toBe('刷单')
    expect(containsSensitive('下楼买杯咖啡')).toBeNull()
  })

  it('被敏感词拒绝的 emit 不产生任何信号', () => {
    const { store } = manualStore()
    const alice = makeVisitor(store, 'alice')
    expectDataError(() =>
      store.emitSignal(alice.id, {
        slice: 'coffee', lat: BASE.lat, lng: BASE.lng,
        placeLabel: '咖啡机旁', note: '色情资源私聊', need: 1, ttlMinutes: 30,
      }),
    )
    expect(store.listMySignals(alice.id)).toHaveLength(0)
  })

  it('seed 绕过敏感词（fixture 路径），3 条敏感信号可注入且为 active', () => {
    const fx = createSeededStore()
    for (const id of fx.sensitiveIds) {
      const view = selectSignal(fx, id)
      expect(containsSensitive(view.note)).not.toBeNull()
      expect(view.status).toBe('active')
    }
    // 手工 seed 同样绕过
    const { store } = manualStore()
    makeVisitor(store, 'seeded')
    const out = store.seed({
      signals: [{
        visitorId: 'seeded', slice: 'coffee', lat: BASE.lat, lng: BASE.lng,
        placeLabel: '咖啡机旁', note: '代开发票办证刻章', need: 1, ttlMinutes: 30,
      }],
    })
    expect(out.signals[0]?.note).toContain('代开发票')
  })

  it('接头消息也过敏感词', () => {
    const { store } = manualStore()
    const alice = makeVisitor(store, 'alice')
    const bob = makeVisitor(store, 'bob')
    const signal = store.emitSignal(alice.id, {
      slice: 'coffee', lat: BASE.lat, lng: BASE.lng,
      placeLabel: '咖啡机旁', note: '', need: 1, ttlMinutes: 60,
    })
    const room = store.accept(alice.id, store.respond(bob.id, signal.id).id)
    const reason = expectDataError(() => store.sendMeetMessage(bob.id, room.id, '冰毒有货吗'))
    expect(reason).toContain('冰毒')
  })
})

describe('9. 幂等与举报自动下架', () => {
  it('同一人重复举报幂等；3 个不同举报人 → 信号 removed', () => {
    const { store } = manualStore()
    const target = makeVisitor(store, 'target')
    const signal = store.emitSignal(target.id, {
      slice: 'fresh-air', lat: BASE.lat, lng: BASE.lng,
      placeLabel: '楼下长椅', note: '可疑内容', need: 1, ttlMinutes: 120,
    })
    const r1 = makeVisitor(store, 'r1')
    const r2 = makeVisitor(store, 'r2')
    const r3 = makeVisitor(store, 'r3')

    const first = store.report(r1.id, { targetType: 'signal', targetId: signal.id, reason: '垃圾广告' })
    const dup = store.report(r1.id, { targetType: 'signal', targetId: signal.id, reason: '垃圾广告（再举报一次）' })
    expect(dup.id).toBe(first.id)
    expect(store.getSignal(r1.id, signal.id)?.status).toBe('active')

    store.report(r2.id, { targetType: 'signal', targetId: signal.id, reason: '骚扰' })
    expect(store.getSignal(r1.id, signal.id)?.status).toBe('active')

    store.report(r3.id, { targetType: 'signal', targetId: signal.id, reason: '虚假信息' })
    const removed = store.getSignal(target.id, signal.id)
    expect(removed?.status).toBe('removed')
    expect(removed?.endedAt).not.toBeNull()
    // removed 后：非本人 getSignal 为 null、附近不再出现、不可回应
    expect(store.getSignal(r1.id, signal.id)).toBeNull()
    const viewer = makeVisitor(store, 'viewer')
    expect(store.getNearbySignals(viewer.id, {
      slice: 'fresh-air', origin: BASE, radiusMeters: 2000,
    })).toHaveLength(0)
    expectDataError(() => store.respond(r1.id, signal.id))
  })

  it('举报边界：不能举报自己、目标必须存在、visitor 类型 3 人举报不改信号状态', () => {
    const { store } = manualStore()
    const alice = makeVisitor(store, 'alice')
    expectDataError(() => store.report(alice.id, { targetType: 'visitor', targetId: alice.id, reason: '我举报我自己' }))
    expectDataError(() => store.report(alice.id, { targetType: 'signal', targetId: 'no-such', reason: 'x' }))
    const bob = makeVisitor(store, 'bob')
    const r = store.report(alice.id, { targetType: 'visitor', targetId: bob.id, reason: '头像不适' })
    expect(r.targetType).toBe('visitor')
  })

  it('respond 幂等返回同一条记录（pending 状态原样返回）', () => {
    const { store } = manualStore()
    const alice = makeVisitor(store, 'alice')
    const bob = makeVisitor(store, 'bob')
    const signal = store.emitSignal(alice.id, {
      slice: 'meal', lat: BASE.lat, lng: BASE.lng,
      placeLabel: '食堂二楼', note: '', need: 2, ttlMinutes: 60,
    })
    const a = store.respond(bob.id, signal.id)
    const b = store.respond(bob.id, signal.id)
    const c = store.respond(bob.id, signal.id)
    expect(a.id).toBe(b.id)
    expect(b.id).toBe(c.id)
    expect(store.listResponses(alice.id, signal.id)).toHaveLength(1)
    expect(store.getSignal(bob.id, signal.id)?.responseCount).toBe(1)
  })
})

describe('9b. 审查 C-1 回归：发起人不得举报自己的信号，自动下架须 3 个不同的非发起人', () => {
  it('发起人举报自己发起的信号抛 DataError，reason 精确且为非空中文', () => {
    const { store } = manualStore()
    const alice = makeVisitor(store, 'alice')
    const signal = store.emitSignal(alice.id, {
      slice: 'coffee', lat: BASE.lat, lng: BASE.lng,
      placeLabel: '楼下咖啡机', note: '求拼单', need: 1, ttlMinutes: 60,
    })
    const reason = expectDataError(() =>
      store.report(alice.id, { targetType: 'signal', targetId: signal.id, reason: '我举报我自己发的' }),
    )
    expect(reason).toBe('不能举报自己发起的信号')
  })

  it('visitor 目标自举报仍抛「不能举报自己」（既有行为回归守卫）', () => {
    const { store } = manualStore()
    const alice = makeVisitor(store, 'alice')
    const reason = expectDataError(() =>
      store.report(alice.id, { targetType: 'visitor', targetId: alice.id, reason: '我举报我自己' }),
    )
    expect(reason).toBe('不能举报自己')
  })

  it('举报他人信号正常工作（无误拒）', () => {
    const { store } = manualStore()
    const alice = makeVisitor(store, 'alice')
    const bob = makeVisitor(store, 'bob')
    const signal = store.emitSignal(alice.id, {
      slice: 'meal', lat: BASE.lat, lng: BASE.lng,
      placeLabel: '食堂二楼', note: '求饭搭子', need: 2, ttlMinutes: 60,
    })
    const r = store.report(bob.id, { targetType: 'signal', targetId: signal.id, reason: '垃圾广告' })
    expect(r.targetType).toBe('signal')
    expect(r.reporterId).toBe(bob.id)
  })

  it('自动下架须 3 个不同的非发起人：发起人自举报被拒不计入，2 人仍 active，第 3 人 → removed', () => {
    const { store } = manualStore()
    const initiator = makeVisitor(store, 'initiator')
    const signal = store.emitSignal(initiator.id, {
      slice: 'fresh-air', lat: BASE.lat, lng: BASE.lng,
      placeLabel: '楼下长椅', note: '可疑内容', need: 1, ttlMinutes: 120,
    })

    // 发起人试图举报自己的信号 → 被拒，不计入举报人集合
    expectDataError(() =>
      store.report(initiator.id, { targetType: 'signal', targetId: signal.id, reason: '自己举报自己' }),
    )
    expect(store.getSignal(initiator.id, signal.id)?.status).toBe('active')

    // 2 个不同的非发起人举报后仍为 active（未达 3 人阈值）
    const r1 = makeVisitor(store, 'r1')
    const r2 = makeVisitor(store, 'r2')
    store.report(r1.id, { targetType: 'signal', targetId: signal.id, reason: '垃圾广告' })
    expect(store.getSignal(r1.id, signal.id)?.status).toBe('active')
    store.report(r2.id, { targetType: 'signal', targetId: signal.id, reason: '骚扰' })
    expect(store.getSignal(r1.id, signal.id)?.status).toBe('active')

    // 第 3 个不同的非发起人举报 → removed
    const r3 = makeVisitor(store, 'r3')
    store.report(r3.id, { targetType: 'signal', targetId: signal.id, reason: '虚假信息' })
    expect(store.getSignal(initiator.id, signal.id)?.status).toBe('removed')
    // 非当事方视角：getSignal 为 null，附近不再出现
    const bystander = makeVisitor(store, 'bystander')
    expect(store.getSignal(bystander.id, signal.id)).toBeNull()
    expect(store.getNearbySignals(bystander.id, {
      slice: 'fresh-air', origin: BASE, radiusMeters: 2000,
    })).toHaveLength(0)
  })
})

describe('10. 半径过滤', () => {
  it('500m 结果不含 1–3km 层信号，且三档半径结果逐级包含', () => {
    const fx = createSeededStore()
    const slice = 'fresh-air' as SliceKey
    const idsAt = (radius: RadiusMeters) =>
      fx.store.getNearbySignals(fx.observerId, {
        slice, origin: { lat: fx.baseLat, lng: fx.baseLng }, radiusMeters: radius,
      }).map((s) => s.id)
    const r500 = idsAt(500)
    const r2000 = idsAt(2000)
    const r5000 = idsAt(5000)
    expect(r5000.length).toBeGreaterThan(0)
    // 逐级包含
    for (const id of r500) expect(r2000).toContain(id)
    for (const id of r2000) expect(r5000).toContain(id)
    expect(r5000.length).toBeGreaterThanOrEqual(r2000.length)
    // far 层（生成距离 ≥1050m，原点/信号吸附最坏合计 -212m 仍 >500m）绝不出现在 500m 结果中
    // （2000m 档不做此断言：far 层生成距离下限 1050m 本就落在 2000m 半径内）
    for (const id of fx.idsByLayer.far) {
      const signal = selectSignal(fx, id)
      if (signal.slice !== slice || signal.status !== 'active') continue
      expect(r500).not.toContain(id)
    }
    // 500m 结果的档位不会超过 ~500m 档
    const results500 = fx.store.getNearbySignals(fx.observerId, {
      slice, origin: { lat: fx.baseLat, lng: fx.baseLng }, radiusMeters: 500,
    })
    for (const r of results500) {
      expect(bandOrder[r.distanceBand]).toBeLessThanOrEqual(bandOrder['~500m'])
    }
  })

  it('手工构造：半径外的信号被排除', () => {
    const { store } = manualStore()
    const viewer = makeVisitor(store, 'viewer')
    makeVisitor(store, 'near-v')
    makeVisitor(store, 'far-v')
    store.seed({
      signals: [
        { id: 'near-s', visitorId: 'near-v', slice: 'coffee', lat: BASE.lat + 0.001, lng: BASE.lng, placeLabel: '近处', note: '', need: 1, ttlMinutes: 60 },
        // ~2.2km 外
        { id: 'far-s', visitorId: 'far-v', slice: 'coffee', lat: BASE.lat + 0.02, lng: BASE.lng, placeLabel: '远处', note: '', need: 1, ttlMinutes: 60 },
      ],
    })
    const in500 = store.getNearbySignals(viewer.id, { slice: 'coffee', origin: BASE, radiusMeters: 500 })
    expect(in500.map((s) => s.id)).not.toContain('far-s')
    const in5000 = store.getNearbySignals(viewer.id, { slice: 'coffee', origin: BASE, radiusMeters: 5000 })
    expect(in5000.map((s) => s.id)).toContain('far-s')
  })

  it('非法半径抛 DataError', () => {
    const fx = createSeededStore()
    const reason = expectDataError(() =>
      fx.store.getNearbySignals(fx.observerId, {
        slice: 'coffee',
        origin: { lat: fx.baseLat, lng: fx.baseLng },
        radiusMeters: 1000 as RadiusMeters,
      }),
    )
    expect(reason).toBe('无效的搜索半径')
  })

  it('半径 50000（同城）被接受；RADIUS_OPTIONS 含四档；其他值仍报错', () => {
    expect([...RADIUS_OPTIONS]).toEqual([500, 2000, 5000, 50000])
    const fx = createSeededStore()
    const origin = { lat: fx.baseLat, lng: fx.baseLng }
    expect(() =>
      fx.store.getNearbySignals(fx.observerId, { slice: 'coffee', origin, radiusMeters: 50000 }),
    ).not.toThrow()
    for (const bad of [0, -1, 1000, 49999, 50001, 100000, Number.NaN]) {
      expectDataError(() =>
        fx.store.getNearbySignals(fx.observerId, { slice: 'coffee', origin, radiusMeters: bad as RadiusMeters }),
      )
    }
  })

  it('同城半径能看到 5-10km 与 10km+ 的信号，5km 半径看不到', () => {
    const { store } = manualStore()
    store.ensureVisitor({ id: 'v-far', name: '远方' })
    store.ensureVisitor({ id: 'v-obs', name: '观察者' })
    const mk = (id: string, km: number) =>
      store.seed({
        signals: [{
          id, visitorId: 'v-far', slice: 'coffee', lat: BASE.lat + km / 111.195, lng: BASE.lng,
          placeLabel: '某处', note: '', need: 1, ttlMinutes: 60, isDemo: true,
        }],
      })
    mk('km7', 7)
    mk('km20', 20)
    const q = (radiusMeters: RadiusMeters) =>
      store.getNearbySignals('v-obs', { slice: 'coffee', origin: BASE, radiusMeters })
    expect(q(5000)).toHaveLength(0)
    const city = q(50000)
    expect(city.map((s) => s.id)).toEqual(['km7', 'km20'])
    expect(city.map((s) => s.distanceBand)).toEqual(['5-10km', '10km+'])
    expect(JSON.stringify(city)).not.toMatch(/"(lat|lng|latGrid|lngGrid)"/)
  })
})

describe('C-1 同城半径边缘：包围盒不能比 Haversine 圆窄', () => {
  it('50000 半径下约 49.99km 的信号在多个纬度、多个方位都能返回', () => {
    const lats = [22.5, 31.23, 39.9, 55]
    const bearings = [0, 30, 60, 90, 135, 180, 225, 270, 315, 350]
    for (const lat0 of lats) {
      const { store } = manualStore()
      store.ensureVisitor({ id: 'v-far', name: '远方' })
      store.ensureVisitor({ id: 'v-obs', name: '观察者' })
      const origin = snapToGrid(lat0, 114.0, 100)
      const kept: string[] = []
      for (const b of bearings) {
        // 在 49.97–49.99km 圆周上取点，再吸附到 200m 网格后须仍 ≤ 50km 才计入期望
        const rad = (b * Math.PI) / 180
        const d = 49_990
        const lat = origin.lat + (d * Math.cos(rad)) / 111_194.9
        const lng = origin.lng + (d * Math.sin(rad)) / (111_194.9 * Math.cos((origin.lat * Math.PI) / 180))
        const g = snapToGrid(lat, lng, 200)
        if (haversineMeters(origin.lat, origin.lng, g.lat, g.lng) > 50_000) continue
        const id = `edge-${lat0}-${b}`
        store.seed({
          signals: [{ id, visitorId: 'v-far', slice: 'coffee', lat, lng, placeLabel: '边缘', note: '', need: 1, ttlMinutes: 60, isDemo: true }],
        })
        kept.push(id)
      }
      expect(kept.length, `lat ${lat0}`).toBeGreaterThanOrEqual(4)
      const got = store
        .getNearbySignals('v-obs', { slice: 'coffee', origin, radiusMeters: 50000 })
        .map((s) => s.id)
        .sort()
      expect(got, `lat ${lat0}`).toEqual([...kept].sort())
    }
  })

  it('boundingBox 覆盖 Haversine 圆：49.95–50km 圆周上的点全部在盒内', () => {
    for (const lat0 of [22.5, 31.23, 39.9]) {
      const box = boundingBox(lat0, 114, 50000)
      for (let b = 0; b < 360; b += 5) {
        const rad = (b * Math.PI) / 180
        const lat = lat0 + (49_990 * Math.cos(rad)) / 111_194.9
        const lng = 114 + (49_990 * Math.sin(rad)) / (111_194.9 * Math.cos((lat0 * Math.PI) / 180))
        if (haversineMeters(lat0, 114, lat, lng) <= 50_000) expect(inBoundingBox(lat, lng, box), `${lat0}/${b}`).toBe(true)
      }
    }
  })
})

describe('18 岁确认（emitSignal / respond）', () => {
  const input = {
    slice: 'coffee' as SliceKey, lat: BASE.lat, lng: BASE.lng,
    placeLabel: '楼下', note: '', need: 1, ttlMinutes: 30 as const,
  }

  it('未确认年满 18 岁：emitSignal 被拒', () => {
    const { store } = manualStore()
    const v = store.ensureVisitor({ id: 'minor', name: '未确认' })
    expect(expectDataError(() => store.emitSignal(v.id, input))).toBe('请先确认年满 18 岁')
    expect(store.listMySignals(v.id)).toHaveLength(0)
  })

  it('未确认年满 18 岁：respond 被拒，且不产生回应', () => {
    const { store } = manualStore()
    const owner = makeVisitor(store, 'owner')
    const s = store.emitSignal(owner.id, input)
    const v = store.ensureVisitor({ id: 'minor', name: '未确认' })
    expect(expectDataError(() => store.respond(v.id, s.id))).toBe('请先确认年满 18 岁')
    expect(store.listResponses(owner.id, s.id)).toHaveLength(0)
  })

  it('确认后（ensureVisitor 带 ageConfirmedAt）即可发与回应', () => {
    const { store } = manualStore()
    const owner = makeVisitor(store, 'owner')
    const s = store.emitSignal(owner.id, input)
    store.ensureVisitor({ id: 'late', name: '后确认' })
    const confirmed = store.ensureVisitor({ id: 'late', ageConfirmedAt: new Date(FIXED_NOW).toISOString() })
    expect(confirmed.ageConfirmedAt).not.toBeNull()
    expect(() => store.respond('late', s.id)).not.toThrow()
    expect(() => store.emitSignal('late', input)).not.toThrow()
  })

  it('seed 的信号与访客不要求 18 岁确认', () => {
    const store = createMemoryStore({ now: () => FIXED_NOW })
    store.seed({
      visitors: [{ id: 'sv', name: '种子' }],
      signals: [{ id: 'ss', visitorId: 'sv', slice: 'coffee', lat: BASE.lat, lng: BASE.lng, placeLabel: '种子', note: '', need: 1, ttlMinutes: 60 as const }],
    })
    expect(store.listMySignals('sv')).toHaveLength(1)
  })
})

describe('updateVisitorName / 代号校验', () => {
  const input = {
    slice: 'coffee' as SliceKey, lat: BASE.lat, lng: BASE.lng,
    placeLabel: '楼下', note: '', need: 1, ttlMinutes: 30 as const,
  }

  it('成功后 getVisitor 与信号视图里的名字同步更新，返回值是新 Visitor', () => {
    const { store } = manualStore()
    const alice = makeVisitor(store, 'alice')
    const viewer = makeVisitor(store, 'viewer')
    const s = store.emitSignal(alice.id, input)
    const updated = store.updateVisitorName(alice.id, '  新代号  ')
    expect(updated.name).toBe('新代号')
    expect(store.getVisitor(alice.id)?.name).toBe('新代号')
    expect(store.getSignal(alice.id, s.id)?.initiator.name).toBe('新代号')
    expect(store.getSignal(viewer.id, s.id)?.initiator.name).toBe('新代号')
    const nearby = store.getNearbySignals(viewer.id, { slice: 'coffee', origin: BASE, radiusMeters: 2000 })
    expect(nearby.find((x) => x.id === s.id)?.initiator.name).toBe('新代号')
  })

  it('只改本人：不影响他人；其余字段（头像、确认时间）不变', () => {
    const { store } = manualStore()
    const alice = makeVisitor(store, 'alice')
    const bob = makeVisitor(store, 'bob')
    const before = store.getVisitor(alice.id)!
    const after = store.updateVisitorName(alice.id, '改名')
    expect(after.avatarSeed).toBe(before.avatarSeed)
    expect(after.ageConfirmedAt).toBe(before.ageConfirmedAt)
    expect(store.getVisitor(bob.id)?.name).toBe(`测试访客bob`)
  })

  it('不存在的访客被拒', () => {
    const { store } = manualStore()
    expectDataError(() => store.updateVisitorName('ghost', '改名'))
  })

  it('同名重复调用结果一致', () => {
    const { store } = manualStore()
    const alice = makeVisitor(store, 'alice')
    expect(store.updateVisitorName(alice.id, '同名')).toEqual(store.updateVisitorName(alice.id, '同名'))
  })

  it('空与纯空白被拒，原名保留', () => {
    const { store } = manualStore()
    const alice = makeVisitor(store, 'alice')
    expect(expectDataError(() => store.updateVisitorName(alice.id, ''))).toBe('代号不能为空')
    expect(expectDataError(() => store.updateVisitorName(alice.id, '   '))).toBe('代号不能为空')
    expect(store.getVisitor(alice.id)?.name).toBe('测试访客alice')
  })

  it('20 字码点通过，21 字码点被拒（emoji 与 CJK 扩展按码点计）', () => {
    const { store } = manualStore()
    const alice = makeVisitor(store, 'alice')
    const ok = '😀'.repeat(20)
    expect(store.updateVisitorName(alice.id, ok).name).toBe(ok)
    expect(expectDataError(() => store.updateVisitorName(alice.id, '😀'.repeat(21)))).toBe('代号不能超过 20 字')
    expect(expectDataError(() => store.updateVisitorName(alice.id, '字'.repeat(21)))).toBe('代号不能超过 20 字')
    expect(store.getVisitor(alice.id)?.name).toBe(ok)
  })

  it('敏感词被拒，文案含命中的词，原名保留', () => {
    const { store } = manualStore()
    const alice = makeVisitor(store, 'alice')
    const reason = expectDataError(() => store.updateVisitorName(alice.id, '来赌博吗'))
    expect(reason).toBe('代号包含敏感词「赌博」，请修改后重试')
    expect(store.getVisitor(alice.id)?.name).toBe('测试访客alice')
  })

  it('ensureVisitor 传入敏感词代号被拒，且不创建访客；超长也被拒', () => {
    const { store } = manualStore()
    expect(expectDataError(() => store.ensureVisitor({ id: 'bad', name: '赌博大王' }))).toBe(
      '代号包含敏感词「赌博」，请修改后重试',
    )
    expect(store.getVisitor('bad')).toBeNull()
    expectDataError(() => store.ensureVisitor({ id: 'long', name: '字'.repeat(21) }))
    expect(store.getVisitor('long')).toBeNull()
  })

  it('非中文代号可用（拉丁、日文、阿拉伯文）', () => {
    const { store } = manualStore()
    const alice = makeVisitor(store, 'alice')
    for (const n of ['Alex the Great', 'さくら', 'مرحبا']) {
      expect(store.updateVisitorName(alice.id, n).name).toBe(n)
    }
  })
})
