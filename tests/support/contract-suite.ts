/**
 * 数据层契约套件（针对异步 DataApi，docs/DATA.md §11.1）。
 *
 * 对「实现工厂」参数化：内存实现（createLocalApi(createMemoryStore)）与站点实现
 * （routes.mjs + 假数据库 + 站点适配器）跑同一组用例，见 docs/DATA.md §12.5。
 *
 * 套件内只放两种实现都能跑的用例：只通过 DataApi 造数据（ensureVisitor / emitSignal），
 * 不用 seed，不碰 M3 函数（respond/accept/decline/房间/举报/拉黑）。
 * 依赖 seed 或 M3 函数的用例留在 tests/unit/store.contract.test.ts 的「内存实现专属」区。
 *
 * 实现差异由工厂吸收：
 * - 站点实现的访客 id 必须是 UUID、代号由服务端生成、确认时间取服务端时钟，
 *   所以用例一律用 ctx.makeVisitor() 返回的 Visitor（拿 .id / .name），不写死 id 与代号。
 * - 时间只经 ctx.now() / ctx.advance()，两种实现都由工厂注入可控时钟。
 */
import { describe, expect, it } from 'vitest'

import type { DataApi } from '@/data/api'
import { createLocalApi } from '@/data/api'
import {
  DataError,
  MAX_ACTIVE_SIGNALS,
  RADIUS_OPTIONS,
  type DataStore,
  type EmitSignalInput,
  type MemoryStorePrune,
  type RadiusMeters,
  type SliceKey,
  type Visitor,
} from '@/data/store'
import { bandOrder } from '@/lib/distance'
import { snapToGrid } from '@/lib/grid'
import { FIXED_NOW } from '../fixtures/virtual-users'
import { createRegisteredMemoryStore, ensureGuest } from './auth-helper'

export const BASE = { lat: 31.2304, lng: 121.4737 }

/** 一次测试用到的全部环境；每个用例新建一份，互不共享状态 */
export interface ContractCtx {
  api: DataApi
  /** 仅内存实现：同步 store（seed 等）；站点实现为 null */
  store: (DataStore & MemoryStorePrune) | null
  /** 当前时钟（epoch ms） */
  now(): number
  /** 时钟前进 ms */
  advance(ms: number): void
  /** 新建一个已确认年满 18 岁的访客（label 仅用于区分，站点实现不一定用作 id） */
  makeVisitor(label: string): Promise<Visitor>
  /** 新建一个未确认年满 18 岁的访客 */
  makeUnconfirmedVisitor(label: string): Promise<Visitor>
  /** 一个合法但不存在的访客 id */
  unknownVisitorId(): string
  /** 搜地点用的搜索词：some 有 1–10 条；many 命中超过 10 条；none 无结果（M3-6 §19） */
  placeQueries: { some: string; many: string; none: string; dup?: string }
}

export interface ContractImpl {
  name: string
  kind: 'memory' | 'site'
  create(): ContractCtx | Promise<ContractCtx>
}

/** 内存实现工厂：固定时钟 FIXED_NOW，访客 id 直接用 label，代号为「测试访客<label>」 */
export const memoryImpl: ContractImpl = {
  name: '内存实现',
  kind: 'memory',
  create() {
    let t = FIXED_NOW
    const store = createRegisteredMemoryStore({ now: () => t })
    // V1.3-3：已确认 18 岁的访客经 withAutoRegister 升级为正式账号；未确认的只能是游客（正式账号必然已确认 18 岁）
    const make = (label: string, confirmed: boolean) =>
      confirmed
        ? createLocalApi(store).ensureVisitor({ id: label, name: `测试访客${label}`, ageConfirmedAt: new Date(t).toISOString() })
        : Promise.resolve(ensureGuest(store, { id: label, name: `测试访客${label}`, ageConfirmedAt: null }))
    return {
      api: createLocalApi(store),
      store,
      now: () => t,
      advance: (ms) => {
        t += ms
      },
      makeVisitor: (label) => make(label, true),
      makeUnconfirmedVisitor: (label) => make(label, false),
      unknownVisitorId: () => 'ghost',
      placeQueries: { some: '人民广场', many: '大', none: 'zzz不存在的地方' },
    }
  },
}

/** 断言 promise 以 DataError reject，且 reason 为可直接展示的非空中文，返回 reason */
export async function expectRejects(p: Promise<unknown>): Promise<string> {
  let caught: unknown
  try {
    await p
  } catch (e) {
    caught = e
  }
  expect(caught, '预期 reject DataError').toBeInstanceOf(DataError)
  const reason = (caught as DataError).reason
  expect(reason.length).toBeGreaterThan(0)
  expect(/[一-龥]/.test(reason), `reason 应含中文：${reason}`).toBe(true)
  return reason
}

const MIN = 60_000

const sig = (slice: SliceKey, extra: Partial<EmitSignalInput> = {}): EmitSignalInput => ({
  slice, lat: BASE.lat, lng: BASE.lng,
  placeLabel: '楼下', note: '一起', need: 1, ttlMinutes: 30, ...extra,
})

/** 红线字段：任何对外视图都不得出现 */
const COORD_FIELDS = [
  'lat', 'lng', 'latGrid', 'lngGrid', 'latitude', 'longitude', 'coordinate', 'coordinates', 'origin',
] as const

function expectNoCoordKeys(obj: object): void {
  for (const key of Object.keys(obj)) {
    expect(COORD_FIELDS as readonly string[]).not.toContain(key)
  }
}

export function defineContractSuite(impl: ContractImpl): void {
  const test = (title: string, fn: (ctx: ContractCtx) => Promise<void>) =>
    it(title, async () => fn(await impl.create()))

  describe(`${impl.name}：DataApi 契约`, () => {
    describe('2. 过期隔离', () => {
      test('时钟走过 expiresAt 后，active 信号被惰性落为 expired 并从附近消失', async ({ api, advance, makeVisitor }) => {
        const alice = await makeVisitor('alice')
        const viewer = await makeVisitor('viewer')
        const emitted = await api.emitSignal(alice.id, sig('coffee', { placeLabel: '楼下咖啡机', note: '求拼单', ttlMinutes: 15 }))
        expect(await api.getNearbySignals(viewer.id, { slice: 'coffee', origin: BASE, radiusMeters: 500 })).toHaveLength(1)
        advance(15 * MIN + 1000)
        expect(await api.getNearbySignals(viewer.id, { slice: 'coffee', origin: BASE, radiusMeters: 500 })).toHaveLength(0)
        expect((await api.getSignal(viewer.id, emitted.id))?.status).toBe('expired')
        // 过期后仍在本人「我的」里，状态 expired
        const mine = await api.listMySignals(alice.id)
        expect(mine.find((s) => s.id === emitted.id)?.status).toBe('expired')
      })

      test('未到期仍可见：差 1 秒到期时依旧 active', async ({ api, advance, makeVisitor }) => {
        const alice = await makeVisitor('alice')
        const viewer = await makeVisitor('viewer')
        await api.emitSignal(alice.id, sig('coffee', { ttlMinutes: 15 }))
        advance(15 * MIN - 1000)
        expect(await api.getNearbySignals(viewer.id, { slice: 'coffee', origin: BASE, radiusMeters: 500 })).toHaveLength(1)
      })
    })

    describe('3. 排序（发信号造数据）', () => {
      test('同格两条真实信号按 createdAt 降序，远处的排在最后（即使最新）', async ({ api, advance, makeVisitor }) => {
        const viewer = await makeVisitor('viewer')
        const v1 = await makeVisitor('v1')
        const v2 = await makeVisitor('v2')
        const v3 = await makeVisitor('v3')
        const older = await api.emitSignal(v1.id, sig('fresh-air', { ttlMinutes: 120 }))
        advance(20 * MIN)
        const newer = await api.emitSignal(v2.id, sig('fresh-air', { ttlMinutes: 120 }))
        advance(5 * MIN)
        // ~2.2km 外，createdAt 最新也必须排最后
        const far = await api.emitSignal(v3.id, sig('fresh-air', { ttlMinutes: 120, lat: BASE.lat + 0.02 }))
        const results = await api.getNearbySignals(viewer.id, { slice: 'fresh-air', origin: BASE, radiusMeters: 5000 })
        expect(results.map((r) => r.id)).toEqual([newer.id, older.id, far.id])
        const orders = results.map((r) => bandOrder[r.distanceBand])
        expect(orders).toEqual([...orders].sort((x, y) => x - y))
        expect(orders[2]).toBeGreaterThan(orders[0] ?? 0)
      })

      test('不同切片互不混入；自己的信号不进附近', async ({ api, makeVisitor }) => {
        const alice = await makeVisitor('alice')
        const viewer = await makeVisitor('viewer')
        const c = await api.emitSignal(alice.id, sig('coffee'))
        const m = await api.emitSignal(alice.id, sig('meal'))
        const forViewer = await api.getNearbySignals(viewer.id, { slice: 'coffee', origin: BASE, radiusMeters: 500 })
        expect(forViewer.map((s) => s.id)).toEqual([c.id])
        expect((await api.getNearbySignals(viewer.id, { slice: 'meal', origin: BASE, radiusMeters: 500 })).map((s) => s.id)).toEqual([m.id])
        expect(await api.getNearbySignals(alice.id, { slice: 'coffee', origin: BASE, radiusMeters: 500 })).toHaveLength(0)
        expect(await expectRejects(api.getNearbySignals(viewer.id, {
          slice: 'shopping' as SliceKey, origin: BASE, radiusMeters: 500,
        }))).toBe('未知的话题')
      })
    })

    describe('4. 隐私红线（发信号造数据）', () => {
      test('emit / getSignal / listMySignals / getNearbySignals 返回值不含坐标字段', async ({ api, makeVisitor }) => {
        const alice = await makeVisitor('alice')
        const bob = await makeVisitor('bob')
        const emitted = await api.emitSignal(alice.id, sig('meal', { placeLabel: '食堂二楼', note: '求饭搭子', need: 2 }))
        expectNoCoordKeys(emitted)
        expectNoCoordKeys(emitted.initiator)
        const got = await api.getSignal(bob.id, emitted.id)
        expect(got).not.toBeNull()
        if (got) {
          expectNoCoordKeys(got)
          expectNoCoordKeys(got.initiator)
        }
        const mine = await api.listMySignals(alice.id)
        expect(mine).toHaveLength(1)
        for (const m of mine) expectNoCoordKeys(m)
        const nearby = await api.getNearbySignals(bob.id, { slice: 'meal', origin: BASE, radiusMeters: 500 })
        expect(nearby).toHaveLength(1)
        for (const n of nearby) {
          expectNoCoordKeys(n)
          expectNoCoordKeys(n.initiator)
        }
        const json = JSON.stringify({ emitted, got, mine, nearby })
        for (const field of ['latGrid', 'lngGrid', '"lat"', '"lng"']) expect(json).not.toContain(field)
      })

      test('同一 200m 格内的两点：对同一原点距离档一致；视图里没有可还原的位置', async ({ api, makeVisitor }) => {
        const g1 = snapToGrid(BASE.lat, BASE.lng, 200)
        const viewer = await makeVisitor('viewer')
        const s1 = await makeVisitor('s1')
        const s2 = await makeVisitor('s2')
        // 网格交点 ±50m（小于半步长 ~100m）必然回到同一交点
        await api.emitSignal(s1.id, sig('coffee', { lat: g1.lat + 50 / 111320, lng: g1.lng, placeLabel: '咖啡机旁', ttlMinutes: 60 }))
        await api.emitSignal(s2.id, sig('coffee', { lat: g1.lat - 50 / 111320, lng: g1.lng, placeLabel: '便利店门口', ttlMinutes: 60 }))
        const results = await api.getNearbySignals(viewer.id, { slice: 'coffee', origin: BASE, radiusMeters: 500 })
        expect(results).toHaveLength(2)
        expect(results[0]?.distanceBand).toBe(results[1]?.distanceBand)
      })
    })

    describe('5. 多信号（每切片 1 条，共 MAX_ACTIVE_SIGNALS 条）', () => {
      test('不同切片可同时 active，旧信号不被收拢', async ({ api, makeVisitor }) => {
        const alice = await makeVisitor('alice')
        const first = await api.emitSignal(alice.id, sig('coffee'))
        const second = await api.emitSignal(alice.id, sig('meal', { lat: BASE.lat + 0.005 }))
        expect((await api.getSignal(alice.id, first.id))?.status).toBe('active')
        expect((await api.getSignal(alice.id, first.id))?.endedAt).toBeNull()
        expect((await api.getSignal(alice.id, second.id))?.status).toBe('active')
        const mine = await api.listMySignals(alice.id)
        expect(mine.filter((s) => s.status === 'active').map((s) => s.id).sort()).toEqual([first.id, second.id].sort())
        const viewer = await makeVisitor('viewer')
        const nearby = await api.getNearbySignals(viewer.id, { slice: 'coffee', origin: BASE, radiusMeters: 2000 })
        expect(nearby.map((s) => s.id)).toContain(first.id)
      })

      test('MAX_ACTIVE_SIGNALS 常量为 3', async () => {
        expect(MAX_ACTIVE_SIGNALS).toBe(3)
      })

      test('同切片第二条被拒，文案带切片名，且不影响第一条', async ({ api, makeVisitor }) => {
        const alice = await makeVisitor('alice')
        const first = await api.emitSignal(alice.id, sig('basketball'))
        const reason = await expectRejects(api.emitSignal(alice.id, sig('basketball', { note: '再来' })))
        expect(reason).toBe('你已有一条进行中的「篮球」信号，结束它后再发')
        expect((await api.getSignal(alice.id, first.id))?.status).toBe('active')
        expect(await api.listMySignals(alice.id)).toHaveLength(1)
      })

      test('第 4 条被拒（总数上限），前 3 条保持 active', async ({ api, makeVisitor }) => {
        const alice = await makeVisitor('alice')
        const ids: string[] = []
        for (const k of ['coffee', 'meal', 'gaming'] as SliceKey[]) ids.push((await api.emitSignal(alice.id, sig(k))).id)
        const reason = await expectRejects(api.emitSignal(alice.id, sig('badminton')))
        expect(reason).toBe('最多同时进行 3 条信号，先结束一条再发')
        for (const id of ids) expect((await api.getSignal(alice.id, id))?.status).toBe('active')
        expect(await api.listMySignals(alice.id)).toHaveLength(3)
      })

      test('上限按访客独立：别人不受影响', async ({ api, makeVisitor }) => {
        const alice = await makeVisitor('alice')
        const bob = await makeVisitor('bob')
        for (const k of ['coffee', 'meal', 'gaming'] as SliceKey[]) await api.emitSignal(alice.id, sig(k))
        await expect(api.emitSignal(bob.id, sig('coffee'))).resolves.toBeDefined()
      })

      test('手动结束后可再发同切片；结束一条后总数腾出名额', async ({ api, makeVisitor }) => {
        const alice = await makeVisitor('alice')
        const a = await api.emitSignal(alice.id, sig('coffee'))
        await api.emitSignal(alice.id, sig('meal'))
        await api.emitSignal(alice.id, sig('gaming'))
        await api.collapseSignal(alice.id, a.id)
        await expect(api.emitSignal(alice.id, sig('coffee'))).resolves.toBeDefined()
        await expectRejects(api.emitSignal(alice.id, sig('badminton')))
      })

      test('过期后可再发同切片，也腾出总数名额（惰性落过期）', async ({ api, advance, makeVisitor }) => {
        const alice = await makeVisitor('alice')
        const a = await api.emitSignal(alice.id, sig('coffee', { ttlMinutes: 15 }))
        await api.emitSignal(alice.id, sig('meal', { ttlMinutes: 120 }))
        await api.emitSignal(alice.id, sig('gaming', { ttlMinutes: 120 }))
        await expectRejects(api.emitSignal(alice.id, sig('coffee')))
        advance(16 * MIN)
        await expect(api.emitSignal(alice.id, sig('coffee'))).resolves.toBeDefined()
        expect((await api.getSignal(alice.id, a.id))?.status).toBe('expired')
      })

      test('C-4：已有三条进行中，A 到期后再发不同切片的 D 应成功', async ({ api, advance, makeVisitor }) => {
        const alice = await makeVisitor('alice')
        const a = await api.emitSignal(alice.id, sig('coffee', { ttlMinutes: 15 }))
        const b = await api.emitSignal(alice.id, sig('meal', { ttlMinutes: 120 }))
        const c = await api.emitSignal(alice.id, sig('gaming', { ttlMinutes: 120 }))
        expect(await expectRejects(api.emitSignal(alice.id, sig('badminton')))).toBe('最多同时进行 3 条信号，先结束一条再发')
        advance(16 * MIN)
        const d = await api.emitSignal(alice.id, sig('badminton'))
        expect(d.status).toBe('active')
        expect((await api.getSignal(alice.id, a.id))?.status).toBe('expired')
        for (const id of [b.id, c.id, d.id]) expect((await api.getSignal(alice.id, id))?.status).toBe('active')
      })

      test('被拒的 emit 不产生副作用（校验失败与上限失败都不新增信号）', async ({ api, makeVisitor }) => {
        const alice = await makeVisitor('alice')
        await api.emitSignal(alice.id, sig('coffee'))
        await expectRejects(api.emitSignal(alice.id, sig('meal', { placeLabel: '' })))
        await expectRejects(api.emitSignal(alice.id, sig('coffee')))
        expect(await api.listMySignals(alice.id)).toHaveLength(1)
        // 校验失败没有占用名额：meal 仍可正常发
        await expect(api.emitSignal(alice.id, sig('meal'))).resolves.toBeDefined()
      })

      test('collapseSignal 仅本人、仅 active 可结束；结束后 endedAt 有值并从附近消失', async ({ api, makeVisitor }) => {
        const alice = await makeVisitor('alice')
        const bob = await makeVisitor('bob')
        const s = await api.emitSignal(alice.id, sig('gaming', { placeLabel: '宿舍楼下', note: '开黑', need: 3, ttlMinutes: 120 }))
        await expectRejects(api.collapseSignal(bob.id, s.id))
        expect((await api.getSignal(alice.id, s.id))?.status).toBe('active')
        await api.collapseSignal(alice.id, s.id)
        const after = await api.getSignal(alice.id, s.id)
        expect(after?.status).toBe('collapsed')
        expect(after?.endedAt).not.toBeNull()
        await expectRejects(api.collapseSignal(alice.id, s.id))
        expect(await api.getNearbySignals(bob.id, { slice: 'gaming', origin: BASE, radiusMeters: 500 })).toHaveLength(0)
      })

      test('getSignal 对不存在的 id 返回 null', async ({ api, makeVisitor }) => {
        const alice = await makeVisitor('alice')
        expect(await api.getSignal(alice.id, '00000000-0000-4000-8000-000000000000')).toBeNull()
      })
    })

    describe('8. 敏感词与输入校验', () => {
      test('emitSignal 的 note/placeLabel 命中敏感词被拒，reason 可读且含命中词', async ({ api, makeVisitor }) => {
        const alice = await makeVisitor('alice')
        const reason = await expectRejects(
          api.emitSignal(alice.id, sig('gaming', { placeLabel: '网咖黑房区', note: '开黑上分，顺便赌博', need: 2, ttlMinutes: 60 })),
        )
        expect(reason).toContain('敏感词')
        expect(reason).toContain('赌博')
        const reason2 = await expectRejects(api.emitSignal(alice.id, sig('gaming', { placeLabel: '传销窝点楼下', note: '', need: 2 })))
        expect(reason2).toContain('传销')
      })

      test('被敏感词拒绝的 emit 不产生任何信号', async ({ api, makeVisitor }) => {
        const alice = await makeVisitor('alice')
        await expectRejects(api.emitSignal(alice.id, sig('coffee', { placeLabel: '咖啡机旁', note: '色情资源私聊' })))
        expect(await api.listMySignals(alice.id)).toHaveLength(0)
      })
    })

    describe('10. 半径过滤（发信号造数据）', () => {
      test('半径外的信号被排除，半径内的保留', async ({ api, makeVisitor }) => {
        const viewer = await makeVisitor('viewer')
        const nearV = await makeVisitor('near-v')
        const farV = await makeVisitor('far-v')
        const near = await api.emitSignal(nearV.id, sig('coffee', { lat: BASE.lat + 0.001, placeLabel: '近处', ttlMinutes: 60 }))
        const far = await api.emitSignal(farV.id, sig('coffee', { lat: BASE.lat + 0.02, placeLabel: '远处', ttlMinutes: 60 })) // ~2.2km
        const q = async (radiusMeters: RadiusMeters) =>
          (await api.getNearbySignals(viewer.id, { slice: 'coffee', origin: BASE, radiusMeters })).map((s) => s.id)
        expect(await q(500)).toEqual([near.id])
        expect(await q(2000)).not.toContain(far.id)
        expect(await q(5000)).toEqual([near.id, far.id])
      })

      test('非法半径被拒', async ({ api, makeVisitor }) => {
        const viewer = await makeVisitor('viewer')
        const reason = await expectRejects(
          api.getNearbySignals(viewer.id, { slice: 'coffee', origin: BASE, radiusMeters: 1000 as RadiusMeters }),
        )
        expect(reason).toBe('无效的搜索半径')
      })

      test('半径 50000（同城）被接受；RADIUS_OPTIONS 含四档；其他值仍报错', async ({ api, makeVisitor }) => {
        expect([...RADIUS_OPTIONS]).toEqual([500, 2000, 5000, 50000])
        const viewer = await makeVisitor('viewer')
        await expect(api.getNearbySignals(viewer.id, { slice: 'coffee', origin: BASE, radiusMeters: 50000 })).resolves.toEqual([])
        for (const bad of [0, -1, 1000, 49999, 50001, 100000, Number.NaN]) {
          await expectRejects(api.getNearbySignals(viewer.id, { slice: 'coffee', origin: BASE, radiusMeters: bad as RadiusMeters }))
        }
      })

      test('同城半径能看到 5-10km 与 10km+ 的信号，5km 半径看不到', async ({ api, makeVisitor }) => {
        const obs = await makeVisitor('obs')
        const v7 = await makeVisitor('v7')
        const v20 = await makeVisitor('v20')
        const at = (km: number) => sig('coffee', { lat: BASE.lat + km / 111.195, placeLabel: '某处', ttlMinutes: 60 })
        const s7 = await api.emitSignal(v7.id, at(7))
        const s20 = await api.emitSignal(v20.id, at(20))
        const q = (radiusMeters: RadiusMeters) => api.getNearbySignals(obs.id, { slice: 'coffee', origin: BASE, radiusMeters })
        expect(await q(5000)).toHaveLength(0)
        const city = await q(50000)
        expect(city.map((s) => s.id)).toEqual([s7.id, s20.id])
        expect(city.map((s) => s.distanceBand)).toEqual(['5-10km', '10km+'])
        expect(JSON.stringify(city)).not.toMatch(/"(lat|lng|latGrid|lngGrid)"/)
      })
    })

    describe('18 岁确认', () => {
      test('未确认年满 18 岁（只能是游客）：emitSignal 被拒且不产生信号', async ({ api, makeUnconfirmedVisitor }) => {
        const v = await makeUnconfirmedVisitor('minor')
        expect(v.ageConfirmedAt).toBeNull()
        // V1.3-3：正式账号必然已确认 18 岁；未确认的游客先被「请先登录正式账号」拦下
        expect(await expectRejects(api.emitSignal(v.id, sig('coffee')))).toBe('请先登录正式账号')
        expect(await api.listMySignals(v.id)).toHaveLength(0)
      })

      test('确认后（ensureVisitor 带 ageConfirmedAt）即可发信号；确认时间不会被重复调用改写', async ({ api, now, advance, makeUnconfirmedVisitor }) => {
        const v = await makeUnconfirmedVisitor('late')
        const confirmed = await api.ensureVisitor({ id: v.id, ageConfirmedAt: new Date(now()).toISOString() })
        expect(confirmed.ageConfirmedAt).not.toBeNull()
        advance(MIN)
        const again = await api.ensureVisitor({ id: v.id, ageConfirmedAt: new Date(now()).toISOString() })
        expect(again.ageConfirmedAt).toBe(confirmed.ageConfirmedAt)
        await expect(api.emitSignal(v.id, sig('coffee'))).resolves.toBeDefined()
      })
    })

    describe('ensureVisitor / getVisitor', () => {
      test('幂等：同 id 再次调用返回同一个访客（代号、头像、创建时间不变）', async ({ api, makeVisitor }) => {
        const a = await makeVisitor('alice')
        const b = await api.ensureVisitor({ id: a.id })
        expect(b.id).toBe(a.id)
        expect(b.name).toBe(a.name)
        expect(b.avatarSeed).toBe(a.avatarSeed)
        expect(b.createdAt).toBe(a.createdAt)
      })

      test('getVisitor 返回本人，未知 id 返回 null', async ({ api, makeVisitor, unknownVisitorId }) => {
        const a = await makeVisitor('alice')
        expect((await api.getVisitor(a.id))?.id).toBe(a.id)
        expect(await api.getVisitor(unknownVisitorId())).toBeNull()
      })

      test('信号视图里的发起人只有公开字段（无确认时间等私有字段）', async ({ api, makeVisitor }) => {
        const alice = await makeVisitor('alice')
        const bob = await makeVisitor('bob')
        const s = await api.emitSignal(alice.id, sig('coffee'))
        const view = await api.getSignal(bob.id, s.id)
        // 正式账号的公开视图多一个 sliceId（V1.3-3 起写操作都来自正式账号）
        expect(Object.keys(view?.initiator ?? {}).sort()).toEqual(['avatarSeed', 'id', 'isDemo', 'name', 'sliceId'])
      })
    })

    describe('updateVisitorName / 代号校验', () => {
      test('成功后 getVisitor 与信号视图里的名字同步更新，返回值是新 Visitor', async ({ api, makeVisitor }) => {
        const alice = await makeVisitor('alice')
        const viewer = await makeVisitor('viewer')
        const s = await api.emitSignal(alice.id, sig('coffee'))
        const updated = await api.updateVisitorName(alice.id, '  新代号  ')
        expect(updated.name).toBe('新代号')
        expect((await api.getVisitor(alice.id))?.name).toBe('新代号')
        expect((await api.getSignal(alice.id, s.id))?.initiator.name).toBe('新代号')
        expect((await api.getSignal(viewer.id, s.id))?.initiator.name).toBe('新代号')
        const nearby = await api.getNearbySignals(viewer.id, { slice: 'coffee', origin: BASE, radiusMeters: 2000 })
        expect(nearby.find((x) => x.id === s.id)?.initiator.name).toBe('新代号')
      })

      test('只改本人：不影响他人；其余字段（头像、确认时间）不变', async ({ api, makeVisitor }) => {
        const alice = await makeVisitor('alice')
        const bob = await makeVisitor('bob')
        const before = await api.getVisitor(alice.id)
        const after = await api.updateVisitorName(alice.id, '改名')
        expect(after.avatarSeed).toBe(before?.avatarSeed)
        expect(after.ageConfirmedAt).toBe(before?.ageConfirmedAt)
        expect((await api.getVisitor(bob.id))?.name).toBe(bob.name)
      })

      test('不存在的访客被拒', async ({ api, unknownVisitorId }) => {
        await expectRejects(api.updateVisitorName(unknownVisitorId(), '改名'))
      })

      test('同名重复调用结果一致', async ({ api, makeVisitor }) => {
        const alice = await makeVisitor('alice')
        expect(await api.updateVisitorName(alice.id, '同名')).toEqual(await api.updateVisitorName(alice.id, '同名'))
      })

      test('空与纯空白被拒，原名保留', async ({ api, makeVisitor }) => {
        const alice = await makeVisitor('alice')
        expect(await expectRejects(api.updateVisitorName(alice.id, ''))).toBe('代号不能为空')
        expect(await expectRejects(api.updateVisitorName(alice.id, '   '))).toBe('代号不能为空')
        expect((await api.getVisitor(alice.id))?.name).toBe(alice.name)
      })

      test('20 字码点通过，21 字码点被拒（emoji 与 CJK 扩展按码点计）', async ({ api, makeVisitor }) => {
        const alice = await makeVisitor('alice')
        const ok = '😀'.repeat(20)
        expect((await api.updateVisitorName(alice.id, ok)).name).toBe(ok)
        expect(await expectRejects(api.updateVisitorName(alice.id, '😀'.repeat(21)))).toBe('代号不能超过 20 字')
        expect(await expectRejects(api.updateVisitorName(alice.id, '字'.repeat(21)))).toBe('代号不能超过 20 字')
        expect((await api.getVisitor(alice.id))?.name).toBe(ok)
      })

      test('敏感词被拒，文案含命中的词，原名保留', async ({ api, makeVisitor }) => {
        const alice = await makeVisitor('alice')
        expect(await expectRejects(api.updateVisitorName(alice.id, '来赌博吗'))).toBe('代号包含敏感词「赌博」，请修改后重试')
        expect((await api.getVisitor(alice.id))?.name).toBe(alice.name)
      })

      test('非中文代号可用（拉丁、日文、阿拉伯文）', async ({ api, makeVisitor }) => {
        // 正式账号 30 天内最多改 2 次代号：每个名字用一位新访客
        for (const [i, n] of ['Alex the Great', 'さくら', 'مرحبا'].entries()) {
          const alice = await makeVisitor(`alice${i}`)
          expect((await api.updateVisitorName(alice.id, n)).name).toBe(n)
        }
      })
    })
    describe('DataError.code / field（DATA §13.1，两种实现一致）', () => {
      async function caught(p: Promise<unknown>): Promise<DataError> {
        try {
          await p
        } catch (e) {
          expect(e).toBeInstanceOf(DataError)
          return e as DataError
        }
        throw new Error('预期 reject')
      }

      test('同切片已有进行中 → slice + conflict', async ({ api, makeVisitor }) => {
        const v = await makeVisitor('a')
        await api.emitSignal(v.id, sig('coffee'))
        const e = await caught(api.emitSignal(v.id, sig('coffee')))
        expect([e.code, e.field]).toEqual(['conflict', 'slice'])
      })

      test('总数达上限 → slice + conflict', async ({ api, makeVisitor }) => {
        const v = await makeVisitor('a')
        for (const k of ['coffee', 'meal', 'basketball'] as const) await api.emitSignal(v.id, sig(k))
        const e = await caught(api.emitSignal(v.id, sig('badminton')))
        expect([e.code, e.field]).toEqual(['conflict', 'slice'])
      })

      test('一句话（过长、敏感词）→ note + invalid_input', async ({ api, makeVisitor }) => {
        const v = await makeVisitor('a')
        for (const note of ['字'.repeat(41), '来赌博吗']) {
          const e = await caught(api.emitSignal(v.id, sig('coffee', { note })))
          expect([e.code, e.field]).toEqual(['invalid_input', 'note'])
        }
      })

      test('地标（空、过长、敏感词）→ placeLabel + invalid_input', async ({ api, makeVisitor }) => {
        const v = await makeVisitor('a')
        for (const placeLabel of ['   ', '字'.repeat(31), '赌博地点']) {
          const e = await caught(api.emitSignal(v.id, sig('coffee', { placeLabel })))
          expect([e.code, e.field]).toEqual(['invalid_input', 'placeLabel'])
        }
      })

      test('未知切片 → slice；人数 → need；有效期 → ttl；坐标无效 → place（均 invalid_input）', async ({ api, makeVisitor }) => {
        const v = await makeVisitor('a')
        const cases: [Partial<EmitSignalInput>, string][] = [
          [{ slice: 'nope' as SliceKey }, 'slice'],
          [{ need: 0 }, 'need'],
          [{ need: 10 }, 'need'],
          [{ ttlMinutes: 7 as never }, 'ttl'],
          [{ lat: 91 }, 'place'],
          [{ lng: -181 }, 'place'],
        ]
        for (const [extra, field] of cases) {
          const e = await caught(api.emitSignal(v.id, sig('coffee', extra)))
          expect([e.code, e.field], JSON.stringify(extra)).toEqual(['invalid_input', field])
        }
      })

      test('未确认 18 岁（游客）→ auth_required，不带 field', async ({ api, makeUnconfirmedVisitor }) => {
        const v = await makeUnconfirmedVisitor('m')
        const e = await caught(api.emitSignal(v.id, sig('coffee')))
        expect(e.code).toBe('auth_required')
        expect(e.field).toBeUndefined()
      })

      test('emitSignal 以外的拒绝不带 field（改代号）', async ({ api, makeVisitor }) => {
        const v = await makeVisitor('a')
        const e = await caught(api.updateVisitorName(v.id, '  '))
        expect(e.field).toBeUndefined()
      })
    })
    // docs/DATA.md §14（M3-1）、§17（M3-4）：回应流转，两种实现都跑。
    // 拉黑与举报相关用例两种实现都跑（站点自 M3-5 起支持）。
    describe('14. 回应流转（M3-1）', () => {
      const resTest = test
      const blockTest = (title: string, fn: (ctx: ContractCtx) => Promise<void>) =>
        test(title, fn)

      async function errOf(p: Promise<unknown>): Promise<DataError> {
        try {
          await p
        } catch (e) {
          expect(e).toBeInstanceOf(DataError)
          return e as DataError
        }
        throw new Error('预期 reject')
      }

      const NEAR = { slice: 'basketball' as SliceKey, origin: BASE, radiusMeters: 500 as RadiusMeters }

      resTest('myResponse：无记录与发起人本人为 null；pending/accepted/declined 各自反映', async ({ api, makeVisitor }) => {
        const owner = await makeVisitor('owner')
        const b = await makeVisitor('bob')
        const c = await makeVisitor('cat')
        const d = await makeVisitor('dan')
        const sigView = await api.emitSignal(owner.id, sig('basketball', { need: 3 }))
        expect(sigView.myResponse).toBeNull()
        const mineOf = async (viewer: string) => (await api.getNearbySignals(viewer, NEAR)).find((s) => s.id === sigView.id)?.myResponse
        // 无记录
        expect(await mineOf(b.id)).toBeNull()
        expect((await api.getSignal(b.id, sigView.id))?.myResponse).toBeNull()
        const rb = await api.respond(b.id, sigView.id)
        const rc = await api.respond(c.id, sigView.id)
        const rd = await api.respond(d.id, sigView.id)
        expect(await mineOf(b.id)).toBe('pending')
        await api.accept(owner.id, rc.id)
        await api.decline(owner.id, rd.id)
        expect(await mineOf(b.id)).toBe('pending')
        expect(await mineOf(c.id)).toBe('accepted')
        expect(await mineOf(d.id)).toBe('declined')
        expect((await api.getSignal(c.id, sigView.id))?.myResponse).toBe('accepted')
        expect((await api.getSignal(d.id, sigView.id))?.myResponse).toBe('declined')
        // 发起人本人视角恒为 null；listMySignals 恒为 null
        expect((await api.getSignal(owner.id, sigView.id))?.myResponse).toBeNull()
        const mine = await api.listMySignals(owner.id)
        for (const s of mine) expect(s.myResponse).toBeNull()
        expect(rb.status).toBe('pending')
      })

      resTest('myResponse 不泄露他人：别的访客看不到 bob 的回应状态', async ({ api, makeVisitor }) => {
        const owner = await makeVisitor('owner')
        const b = await makeVisitor('bob')
        const other = await makeVisitor('other')
        const sigView = await api.emitSignal(owner.id, sig('basketball'))
        await api.respond(b.id, sigView.id)
        expect((await api.getSignal(other.id, sigView.id))?.myResponse).toBeNull()
        const list = await api.getNearbySignals(other.id, NEAR)
        expect(list.find((s) => s.id === sigView.id)?.myResponse).toBeNull()
        expect(JSON.stringify(list)).not.toContain(b.id)
      })

      resTest('emitSignal 返回的 myResponse 恒为 null', async ({ api, makeVisitor }) => {
        const owner = await makeVisitor('owner')
        const v = await api.emitSignal(owner.id, sig('coffee'))
        expect(v.myResponse).toBeNull()
      })

      resTest('listResponses：createdAt 升序、含 declined；responseCount 不计 declined', async ({ api, advance, makeVisitor }) => {
        const owner = await makeVisitor('owner')
        const a = await makeVisitor('aa')
        const b = await makeVisitor('bb')
        const c = await makeVisitor('cc')
        const s = await api.emitSignal(owner.id, sig('basketball', { need: 3 }))
        const rb = await api.respond(b.id, s.id)
        advance(1000)
        const ra = await api.respond(a.id, s.id)
        advance(1000)
        await api.respond(c.id, s.id)
        const list = await api.listResponses(owner.id, s.id)
        expect(list.map((r) => r.responder.id)).toEqual([b.id, a.id, c.id])
        const times = list.map((r) => r.createdAt)
        expect([...times].sort()).toEqual(times)
        expect((await api.getSignal(owner.id, s.id))?.responseCount).toBe(3)
        await api.decline(owner.id, rb.id)
        const after = await api.listResponses(owner.id, s.id)
        expect(after).toHaveLength(3)
        expect(after.find((r) => r.id === rb.id)?.status).toBe('declined')
        expect((await api.getSignal(owner.id, s.id))?.responseCount).toBe(2)
        expect(ra.status).toBe('pending')
      })

      resTest('listResponses：ResponseView 不含坐标，responder 只有公开四字段', async ({ api, makeVisitor }) => {
        const owner = await makeVisitor('owner')
        const b = await makeVisitor('bob')
        const s = await api.emitSignal(owner.id, sig('basketball'))
        await api.respond(b.id, s.id)
        const [r] = await api.listResponses(owner.id, s.id)
        expectNoCoordKeys(r!)
        expect(Object.keys(r!.responder).sort()).toEqual(['avatarSeed', 'id', 'isDemo', 'name', 'sliceId'])
      })

      blockTest('listResponses 与 responseCount 过滤双向拉黑（任一方向）', async ({ api, makeVisitor }) => {
        const owner = await makeVisitor('owner')
        const b = await makeVisitor('bob')
        const c = await makeVisitor('cat')
        const d = await makeVisitor('dan')
        const s = await api.emitSignal(owner.id, sig('basketball', { need: 3 }))
        await api.respond(b.id, s.id)
        await api.respond(c.id, s.id)
        await api.respond(d.id, s.id)
        await api.block(owner.id, b.id) // 发起人拉黑回应者
        await api.block(c.id, owner.id) // 回应者拉黑发起人
        const list = await api.listResponses(owner.id, s.id)
        expect(list.map((r) => r.responder.id)).toEqual([d.id])
        expect((await api.getSignal(owner.id, s.id))?.responseCount).toBe(1)
      })

      resTest('declined 后再举手：同一记录回 pending，createdAt 更新并排到后面', async ({ api, advance, makeVisitor }) => {
        const owner = await makeVisitor('owner')
        const b = await makeVisitor('bob')
        const c = await makeVisitor('cat')
        const s = await api.emitSignal(owner.id, sig('basketball', { need: 2 }))
        const first = await api.respond(b.id, s.id)
        advance(1000)
        await api.respond(c.id, s.id)
        await api.decline(owner.id, first.id)
        advance(5000)
        const again = await api.respond(b.id, s.id)
        expect(again.id).toBe(first.id)
        expect(again.status).toBe('pending')
        expect(Date.parse(again.createdAt)).toBeGreaterThan(Date.parse(first.createdAt))
        const list = await api.listResponses(owner.id, s.id)
        expect(list.map((r) => r.responder.id)).toEqual([c.id, b.id])
        expect((await api.getSignal(b.id, s.id))?.myResponse).toBe('pending')
        expect((await api.getSignal(owner.id, s.id))?.responseCount).toBe(2)
      })

      resTest('错误 code forbidden：回应自己、非发起人查看/同意/婉拒', async ({ api, makeVisitor }) => {
        const owner = await makeVisitor('owner')
        const b = await makeVisitor('bob')
        const c = await makeVisitor('cat')
        const s = await api.emitSignal(owner.id, sig('basketball', { need: 2 }))
        const self = await errOf(api.respond(owner.id, s.id))
        expect([self.code, self.reason]).toEqual(['forbidden', '不能回应自己发起的信号'])
        const rb = await api.respond(b.id, s.id)
        const view = await errOf(api.listResponses(b.id, s.id))
        expect([view.code, view.reason]).toEqual(['forbidden', '只有发起人能查看回应列表'])
        const acc = await errOf(api.accept(b.id, rb.id))
        expect([acc.code, acc.reason]).toEqual(['forbidden', '只有发起人能处理回应'])
        const dec = await errOf(api.decline(c.id, rb.id))
        expect([dec.code, dec.reason]).toEqual(['forbidden', '只有发起人能处理回应'])
      })

      blockTest('错误 code forbidden：发起人拉黑后对方无法回应', async ({ api, makeVisitor }) => {
        const owner = await makeVisitor('owner')
        const c = await makeVisitor('cat')
        const s = await api.emitSignal(owner.id, sig('basketball', { need: 2 }))
        await api.block(owner.id, c.id)
        const blocked = await errOf(api.respond(c.id, s.id))
        expect([blocked.code, blocked.reason]).toEqual(['forbidden', '双方存在拉黑关系，无法回应'])
      })

      blockTest('错误 code forbidden：同意时双方已拉黑', async ({ api, makeVisitor }) => {
        const owner = await makeVisitor('owner')
        const b = await makeVisitor('bob')
        const s = await api.emitSignal(owner.id, sig('basketball'))
        const rb = await api.respond(b.id, s.id)
        await api.block(b.id, owner.id)
        const e = await errOf(api.accept(owner.id, rb.id))
        expect([e.code, e.reason]).toEqual(['forbidden', '双方存在拉黑关系，无法同意加入'])
      })

      resTest('错误 code conflict：信号已结束、已婉拒不能同意、已同意不能婉拒', async ({ api, advance, makeVisitor }) => {
        const owner = await makeVisitor('owner')
        const b = await makeVisitor('bob')
        const c = await makeVisitor('cat')
        const d = await makeVisitor('dan')
        const s = await api.emitSignal(owner.id, sig('basketball', { need: 3, ttlMinutes: 15 }))
        const rb = await api.respond(b.id, s.id)
        const rc = await api.respond(c.id, s.id)
        const rd = await api.respond(d.id, s.id)
        await api.decline(owner.id, rb.id)
        const declinedAcc = await errOf(api.accept(owner.id, rb.id))
        expect([declinedAcc.code, declinedAcc.reason]).toEqual(['conflict', '该回应已被婉拒，无法再同意'])
        await api.accept(owner.id, rc.id)
        const acceptedDec = await errOf(api.decline(owner.id, rc.id))
        expect([acceptedDec.code, acceptedDec.reason]).toEqual(['conflict', '该回应已被同意，无法再婉拒'])
        // 信号结束（过期）后：回应与同意都 conflict
        advance(15 * MIN + 1000)
        const lateAcc = await errOf(api.accept(owner.id, rd.id))
        expect([lateAcc.code, lateAcc.reason]).toEqual(['conflict', '信号已结束，无法再同意加入'])
        const e = await makeVisitor('eve')
        const lateResp = await errOf(api.respond(e.id, s.id))
        expect([lateResp.code, lateResp.reason]).toEqual(['conflict', '该信号已经结束'])
      })

      resTest('错误 code conflict：发起人主动结束后回应', async ({ api, makeVisitor }) => {
        const owner = await makeVisitor('owner')
        const b = await makeVisitor('bob')
        const s = await api.emitSignal(owner.id, sig('basketball'))
        await api.collapseSignal(owner.id, s.id)
        const e = await errOf(api.respond(b.id, s.id))
        expect([e.code, e.reason]).toEqual(['conflict', '该信号已经结束'])
      })

      resTest('错误 code not_found：信号不存在、回应不存在', async ({ api, makeVisitor }) => {
        const owner = await makeVisitor('owner')
        const b = await makeVisitor('bob')
        const missing = await errOf(api.respond(b.id, 'no-such-signal'))
        expect(missing.code).toBe('not_found')
        const missingList = await errOf(api.listResponses(owner.id, 'no-such-signal'))
        expect(missingList.code).toBe('not_found')
        const missingAcc = await errOf(api.accept(owner.id, 'no-such-response'))
        expect(missingAcc.code).toBe('not_found')
        const missingDec = await errOf(api.decline(owner.id, 'no-such-response'))
        expect(missingDec.code).toBe('not_found')
      })

      blockTest('错误 code not_found：信号被举报下架后回应得「该信号不可用」', async ({ api, makeVisitor }) => {
        const owner = await makeVisitor('owner')
        const b = await makeVisitor('bob')
        // 3 个不同人举报 → removed → 回应得「该信号不可用」
        const s = await api.emitSignal(owner.id, sig('basketball'))
        for (const l of ['r1', 'r2', 'r3']) {
          const r = await makeVisitor(l)
          await api.report(r.id, { targetType: 'signal', targetId: s.id, reason: '测试' })
        }
        const removed = await errOf(api.respond(b.id, s.id))
        expect([removed.code, removed.reason]).toEqual(['not_found', '该信号不可用'])
      })
    })

    // docs/DATA.md §16.1、§16.2（M3-3）、§17：还缺人数与人满规则，两种实现都跑（含拉黑相关）。
    describe('15. 人满规则与演示标记（M3-3）', () => {
      const fullTest = test
      const blockTest = (title: string, fn: (ctx: ContractCtx) => Promise<void>) =>
        test(title, fn)

      async function errOf(p: Promise<unknown>): Promise<DataError> {
        try {
          await p
        } catch (e) {
          expect(e).toBeInstanceOf(DataError)
          return e as DataError
        }
        throw new Error('预期 reject')
      }

      const NEAR = { slice: 'basketball' as SliceKey, origin: BASE, radiusMeters: 500 as RadiusMeters }

      // 两种实现都跑：站点适配器补 remaining = need、真实访客 isDemo 恒为 false
      test('新信号：remaining = need，发起人 isDemo 为 false（emit / getSignal / nearby / listMySignals）', async ({ api, makeVisitor }) => {
        const owner = await makeVisitor('owner')
        const b = await makeVisitor('bob')
        const emitted = await api.emitSignal(owner.id, sig('basketball', { need: 4 }))
        expect(emitted.need).toBe(4)
        expect(emitted.remaining).toBe(4)
        expect(emitted.initiator.isDemo).toBe(false)
        expect((await api.getSignal(b.id, emitted.id))?.remaining).toBe(4)
        const nearby = (await api.getNearbySignals(b.id, NEAR)).find((x) => x.id === emitted.id)
        expect(nearby?.remaining).toBe(4)
        expect(nearby?.initiator.isDemo).toBe(false)
        expect((await api.listMySignals(owner.id))[0]?.remaining).toBe(4)
        expect((await api.getVisitor(b.id))?.isDemo).toBe(false)
      })

      fullTest('remaining = max(0, need − 已同意人数)：pending 不计，need 不改写，各视图一致', async ({ api, makeVisitor }) => {
        const owner = await makeVisitor('owner')
        const b = await makeVisitor('bob')
        const c = await makeVisitor('cat')
        const d = await makeVisitor('dan')
        const s = await api.emitSignal(owner.id, sig('basketball', { need: 2 }))
        const rb = await api.respond(b.id, s.id)
        const rc = await api.respond(c.id, s.id)
        await api.respond(d.id, s.id)
        expect((await api.getSignal(owner.id, s.id))?.remaining).toBe(2) // 三人 pending，不计
        await api.accept(owner.id, rb.id)
        for (const viewer of [owner.id, d.id]) {
          const v = await api.getSignal(viewer, s.id)
          expect([v?.need, v?.remaining]).toEqual([2, 1])
        }
        expect((await api.getNearbySignals(d.id, NEAR)).find((x) => x.id === s.id)?.remaining).toBe(1)
        expect((await api.listMySignals(owner.id))[0]?.remaining).toBe(1)
        await api.accept(owner.id, rc.id)
        const full = await api.getSignal(owner.id, s.id)
        expect([full?.need, full?.remaining, full?.status]).toEqual([2, 0, 'active'])
      })

      fullTest('人齐后：新人举手与被婉拒者再举手 conflict；信号仍 active 且留在附近列表', async ({ api, makeVisitor }) => {
        const owner = await makeVisitor('owner')
        const b = await makeVisitor('bob')
        const c = await makeVisitor('cat')
        const d = await makeVisitor('dan')
        const s = await api.emitSignal(owner.id, sig('basketball', { need: 1 }))
        const rc = await api.respond(c.id, s.id)
        const rd = await api.respond(d.id, s.id)
        await api.decline(owner.id, rd.id)
        await api.accept(owner.id, rc.id)
        const fresh = await errOf(api.respond(b.id, s.id))
        expect([fresh.code, fresh.reason]).toEqual(['conflict', '人齐了，这条信号不再接受新的回应'])
        const redo = await errOf(api.respond(d.id, s.id))
        expect([redo.code, redo.reason]).toEqual(['conflict', '人齐了，这条信号不再接受新的回应'])
        expect((await api.getSignal(d.id, s.id))?.myResponse).toBe('declined') // 失败不改记录
        expect((await api.getSignal(b.id, s.id))?.myResponse).toBeNull()
        const listed = (await api.getNearbySignals(b.id, NEAR)).find((x) => x.id === s.id)
        expect([listed?.status, listed?.remaining]).toEqual(['active', 0])
      })

      fullTest('人齐后：同意别的 pending conflict；已同意重复同意返回原房间；pending 保留且可手动婉拒', async ({ api, makeVisitor }) => {
        const owner = await makeVisitor('owner')
        const b = await makeVisitor('bob')
        const c = await makeVisitor('cat')
        const s = await api.emitSignal(owner.id, sig('basketball', { need: 1 }))
        const rb = await api.respond(b.id, s.id)
        const rc = await api.respond(c.id, s.id)
        const room = await api.accept(owner.id, rb.id)
        const e = await errOf(api.accept(owner.id, rc.id))
        expect([e.code, e.reason]).toEqual(['conflict', '人已经齐了，无法再同意'])
        expect((await api.accept(owner.id, rb.id)).id).toBe(room.id)
        // 剩下的 pending 不自动婉拒
        expect((await api.getSignal(c.id, s.id))?.myResponse).toBe('pending')
        const pendings = (await api.listResponses(owner.id, s.id)).filter((r) => r.status === 'pending')
        expect(pendings.map((r) => r.id)).toEqual([rc.id])
        expect((await api.decline(owner.id, rc.id)).status).toBe('declined')
      })

      fullTest('人齐后：已有 pending/accepted 的回应者再 respond 仍幂等返回原记录', async ({ api, makeVisitor }) => {
        const owner = await makeVisitor('owner')
        const b = await makeVisitor('bob')
        const c = await makeVisitor('cat')
        const s = await api.emitSignal(owner.id, sig('basketball', { need: 1 }))
        const rb = await api.respond(b.id, s.id)
        const rc = await api.respond(c.id, s.id)
        await api.accept(owner.id, rb.id)
        const againB = await api.respond(b.id, s.id)
        const againC = await api.respond(c.id, s.id)
        expect([againB.id, againB.status]).toEqual([rb.id, 'accepted'])
        expect([againC.id, againC.status]).toEqual([rc.id, 'pending'])
      })

      blockTest('拉黑已同意的人：不再计入，remaining 回升并可再接受举手', async ({ api, makeVisitor }) => {
        const owner = await makeVisitor('owner')
        const b = await makeVisitor('bob')
        const c = await makeVisitor('cat')
        const s = await api.emitSignal(owner.id, sig('basketball', { need: 1 }))
        const rb = await api.respond(b.id, s.id)
        await api.accept(owner.id, rb.id)
        expect((await api.getSignal(owner.id, s.id))?.remaining).toBe(0)
        await api.block(owner.id, b.id)
        expect((await api.getSignal(owner.id, s.id))?.remaining).toBe(1)
        const rc = await api.respond(c.id, s.id)
        await api.accept(owner.id, rc.id)
        expect((await api.getSignal(owner.id, s.id))?.remaining).toBe(0)
      })

      blockTest('被拉黑方向相反（已同意者拉黑发起人）同样不再计入', async ({ api, makeVisitor }) => {
        const owner = await makeVisitor('owner')
        const b = await makeVisitor('bob')
        const s = await api.emitSignal(owner.id, sig('basketball', { need: 1 }))
        await api.accept(owner.id, (await api.respond(b.id, s.id)).id)
        await api.block(b.id, owner.id)
        expect((await api.getSignal(owner.id, s.id))?.remaining).toBe(1)
      })
    })

    // docs/DATA.md §15、§17.1、§17.2：接头房间视图、消息、合并读取。两种实现都跑；拉黑相关另在内存实现的 store.rooms 与站点的 site.buddies 里细测。
    describe('16. 接头房间与合并读取（M3-2、M3-4）', () => {
      const HOUR = 60 * MIN
      const ROOM_KEYS = [
        'createdAt', 'id', 'isBuddy', 'isDemo', 'lastActivityAt', 'lastMessage', 'met', 'myWish', 'peer', 'placeLabel', 'readOnly', 'readOnlyAt',
        'role', 'signalId', 'signalStatus', 'slice',
      ]

      async function errOf(p: Promise<unknown>): Promise<DataError> {
        try {
          await p
        } catch (e) {
          expect(e).toBeInstanceOf(DataError)
          return e as DataError
        }
        throw new Error('预期 reject')
      }

      /** owner 发信号，guest 举手，owner 同意 → 房间 */
      async function makeRoom(
        { api, makeVisitor }: ContractCtx,
        ownerLabel = 'owner',
        guestLabel = 'guest',
        extra: Partial<EmitSignalInput> = {},
      ) {
        const owner = await makeVisitor(ownerLabel)
        const guest = await makeVisitor(guestLabel)
        const signal = await api.emitSignal(owner.id, sig('coffee', { need: 3, ttlMinutes: 120, ...extra }))
        const room = await api.accept(owner.id, (await api.respond(guest.id, signal.id)).id)
        return { owner, guest, signal, room }
      }

      test('双方视角：role 与 peer 各自正确，peer 是对方；signalStatus 与 createdAt', async (ctx) => {
        const { api } = ctx
        const { owner, guest, signal, room } = await makeRoom(ctx)
        const a = await api.getMeetRoomById(owner.id, room.id)
        const b = await api.getMeetRoomById(guest.id, room.id)
        expect(a).toMatchObject({ id: room.id, signalId: signal.id, role: 'initiator', slice: 'coffee', isDemo: false, signalStatus: 'active' })
        expect(b).toMatchObject({ id: room.id, signalId: signal.id, role: 'responder' })
        expect(a?.peer.id).toBe(guest.id)
        expect(a?.peer.name).toBe(guest.name)
        expect(b?.peer.id).toBe(owner.id)
        expect(a?.createdAt).toBe(room.createdAt)
        expect(a?.placeLabel).toBe('楼下')
        expect(Object.keys(a!).sort()).toEqual(ROOM_KEYS)
        expect(Object.keys(a!.peer).sort()).toEqual(['avatarSeed', 'id', 'isDemo', 'name', 'sliceId'])
      })

      test('getMeetRoom：双方按信号取到房间；第三人 null', async (ctx) => {
        const { api, makeVisitor } = ctx
        const { owner, guest, signal, room } = await makeRoom(ctx)
        const carol = await makeVisitor('carol')
        expect((await api.getMeetRoom(owner.id, signal.id))?.id).toBe(room.id)
        expect((await api.getMeetRoom(guest.id, signal.id))?.id).toBe(room.id)
        expect(await api.getMeetRoom(carol.id, signal.id)).toBeNull()
      })

      test('发起人在同一信号下有多间房：getMeetRoom 返回最新一间', async (ctx) => {
        const { api, advance, makeVisitor } = ctx
        const owner = await makeVisitor('owner')
        const signal = await api.emitSignal(owner.id, sig('coffee', { need: 3, ttlMinutes: 120 }))
        const rooms = []
        for (const l of ['g1', 'g2', 'g3']) {
          const g = await makeVisitor(l)
          rooms.push(await api.accept(owner.id, (await api.respond(g.id, signal.id)).id))
          advance(1000)
        }
        expect((await api.getMeetRoom(owner.id, signal.id))?.id).toBe(rooms[2]!.id)
        expect((await api.listMyMeetRooms(owner.id)).map((r) => r.id)).toHaveLength(3)
      })

      test('第三人与不存在的房间：getMeetRoomById / getMeetRoomSnapshot 返回 null，不抛错', async (ctx) => {
        const { api, makeVisitor } = ctx
        const { room } = await makeRoom(ctx)
        const carol = await makeVisitor('carol')
        expect(await api.getMeetRoomById(carol.id, room.id)).toBeNull()
        expect(await api.getMeetRoomSnapshot(carol.id, room.id)).toBeNull()
        expect(await api.getMeetRoomById(carol.id, 'no-such-room')).toBeNull()
        expect(await api.getMeetRoomSnapshot(carol.id, 'no-such-room')).toBeNull()
      })

      test('没有消息：lastMessage 为 null，lastActivityAt 为建房时刻；有消息后跟随最后一条', async (ctx) => {
        const { api, advance } = ctx
        const { owner, guest, room } = await makeRoom(ctx)
        const empty = await api.getMeetRoomById(owner.id, room.id)
        expect(empty?.lastMessage).toBeNull()
        expect(empty?.lastActivityAt).toBe(room.createdAt)
        advance(1000)
        await api.sendMeetMessage(guest.id, room.id, '我到了')
        advance(1000)
        const m2 = await api.sendMeetMessage(owner.id, room.id, '看到你了')
        const view = await api.getMeetRoomById(guest.id, room.id)
        expect(view?.lastMessage).toEqual({ senderId: owner.id, text: '看到你了', createdAt: m2.createdAt })
        expect(view?.lastActivityAt).toBe(m2.createdAt)
        expect(Object.keys(view?.lastMessage ?? {}).sort()).toEqual(['createdAt', 'senderId', 'text'])
      })

      test('只读：active 时 readOnlyAt 为 null；collapse 后 readOnlyAt = endedAt + 2h，满 2 小时后才 readOnly', async (ctx) => {
        const { api, advance, now } = ctx
        const { owner, guest, signal, room } = await makeRoom(ctx)
        expect(await api.getMeetRoomById(owner.id, room.id)).toMatchObject({ readOnly: false, readOnlyAt: null })
        advance(10 * MIN)
        await api.collapseSignal(owner.id, signal.id)
        const endedAt = now()
        let view = await api.getMeetRoomById(guest.id, room.id)
        expect(view?.signalStatus).toBe('collapsed')
        expect(view?.readOnlyAt).toBe(new Date(endedAt + 2 * HOUR).toISOString())
        expect(view?.readOnly).toBe(false)
        advance(2 * HOUR - 1000)
        expect((await api.getMeetRoomById(guest.id, room.id))?.readOnly).toBe(false)
        advance(2000)
        view = await api.getMeetRoomById(guest.id, room.id)
        expect(view?.readOnly).toBe(true)
        expect(view?.readOnlyAt).toBe(new Date(endedAt + 2 * HOUR).toISOString())
      })

      test('信号自然过期后房间仍在，进入只读倒计时', async (ctx) => {
        const { api, advance } = ctx
        const { owner, room } = await makeRoom(ctx, 'owner', 'guest', { ttlMinutes: 15 })
        advance(16 * MIN)
        const view = await api.getMeetRoomById(owner.id, room.id)
        expect(view?.signalStatus).toBe('expired')
        expect(view?.readOnly).toBe(false)
        expect(view?.readOnlyAt).not.toBeNull()
        advance(2 * HOUR)
        expect((await api.getMeetRoomById(owner.id, room.id))?.readOnly).toBe(true)
      })

      test('listMyMeetRooms：发起与回应两种身份都列出，第三人看不到；按 lastActivityAt 降序，新消息顶到最前', async (ctx) => {
        const { api, advance, makeVisitor } = ctx
        const alice = await makeVisitor('alice')
        const bob = await makeVisitor('bob')
        const carol = await makeVisitor('carol')
        const dave = await makeVisitor('dave')
        const roomFor = async (owner: Visitor, guest: Visitor, slice: SliceKey) => {
          const s = await api.emitSignal(owner.id, sig(slice, { need: 2, ttlMinutes: 120 }))
          return api.accept(owner.id, (await api.respond(guest.id, s.id)).id)
        }
        const r1 = await roomFor(alice, bob, 'coffee')
        advance(1000)
        const r2 = await roomFor(carol, alice, 'meal')
        advance(1000)
        const r3 = await roomFor(alice, dave, 'gaming')
        expect((await api.listMyMeetRooms(alice.id)).map((x) => x.id)).toEqual([r3.id, r2.id, r1.id])
        expect((await api.listMyMeetRooms(alice.id)).map((x) => x.role)).toEqual(['initiator', 'responder', 'initiator'])
        expect((await api.listMyMeetRooms(bob.id)).map((x) => x.id)).toEqual([r1.id])
        expect((await api.listMyMeetRooms(carol.id)).map((x) => x.id)).toEqual([r2.id])
        advance(1000)
        await api.sendMeetMessage(bob.id, r1.id, '在吗')
        const list = await api.listMyMeetRooms(alice.id)
        expect(list.map((x) => x.id)).toEqual([r1.id, r3.id, r2.id])
        expect(list[0]?.lastMessage?.text).toBe('在吗')
      })

      test('listMyMeetRooms：没有房间为空数组；信号结束超过 2 小时的只读房间仍列出', async (ctx) => {
        const { api, advance, makeVisitor } = ctx
        const lonely = await makeVisitor('lonely')
        expect(await api.listMyMeetRooms(lonely.id)).toEqual([])
        const { owner, signal, room } = await makeRoom(ctx)
        await api.collapseSignal(owner.id, signal.id)
        advance(3 * HOUR)
        const list = await api.listMyMeetRooms(owner.id)
        expect(list.map((x) => x.id)).toEqual([room.id])
        expect(list[0]?.readOnly).toBe(true)
      })

      test('消息：按 createdAt 升序；非双方与不存在的房间同为 not_found「接头房间不存在」', async (ctx) => {
        const { api, advance, makeVisitor } = ctx
        const { owner, guest, room } = await makeRoom(ctx)
        const carol = await makeVisitor('carol')
        await api.sendMeetMessage(guest.id, room.id, '1')
        advance(10)
        await api.sendMeetMessage(owner.id, room.id, '2')
        advance(500)
        await api.sendMeetMessage(guest.id, room.id, '3')
        const list = await api.listMeetMessages(owner.id, room.id)
        expect(list.map((m) => m.text)).toEqual(['1', '2', '3'])
        const times = list.map((m) => m.createdAt)
        expect([...times].sort()).toEqual(times)
        for (const call of [
          () => api.listMeetMessages(carol.id, room.id),
          () => api.sendMeetMessage(carol.id, room.id, '带我'),
          () => api.listMeetMessages(owner.id, 'no-such-room'),
          () => api.sendMeetMessage(owner.id, 'no-such-room', '嗨'),
        ]) {
          const e = await errOf(call())
          expect([e.code, e.reason]).toEqual(['not_found', '接头房间不存在'])
        }
        expect(await api.listMeetMessages(owner.id, room.id)).toHaveLength(3) // 被拒的没写进去
      })

      test('消息校验：空、超长、敏感词 invalid_input；按码点计 40 字；非中文字符正常', async (ctx) => {
        const { api } = ctx
        const { owner, guest, room } = await makeRoom(ctx)
        for (const bad of ['   ', 'x'.repeat(41), '来赌博吧', '😀'.repeat(41)]) {
          expect((await errOf(api.sendMeetMessage(owner.id, room.id, bad))).code).toBe('invalid_input')
        }
        expect((await api.sendMeetMessage(owner.id, room.id, '😀'.repeat(40))).text).toBe('😀'.repeat(40))
        expect((await api.sendMeetMessage(guest.id, room.id, 'On my way — どこ？ مرحبا')).text).toBe('On my way — どこ？ مرحبا')
      })

      test('只读后发消息 conflict；恰好 2 小时整仍可发，多 1 毫秒才只读', async (ctx) => {
        const { api, advance } = ctx
        const { owner, guest, signal, room } = await makeRoom(ctx)
        await api.collapseSignal(owner.id, signal.id)
        advance(2 * HOUR)
        expect((await api.getMeetRoomById(guest.id, room.id))?.readOnly).toBe(false)
        expect((await api.sendMeetMessage(guest.id, room.id, '刚好两小时')).text).toBe('刚好两小时')
        advance(1)
        expect((await api.getMeetRoomById(guest.id, room.id))?.readOnly).toBe(true)
        expect((await errOf(api.sendMeetMessage(guest.id, room.id, '晚了一毫秒'))).code).toBe('conflict')
        expect(await api.listMeetMessages(guest.id, room.id)).toHaveLength(1)
      })

      test('getMeetRoomSnapshot：room 与 getMeetRoomById 相同，messages 与 listMeetMessages 同序同内容', async (ctx) => {
        const { api, advance } = ctx
        const { owner, guest, room } = await makeRoom(ctx)
        expect((await api.getMeetRoomSnapshot(owner.id, room.id))?.messages).toEqual([])
        await api.sendMeetMessage(guest.id, room.id, '我到了')
        advance(10)
        await api.sendMeetMessage(owner.id, room.id, '看到你了')
        advance(10)
        await api.sendMeetMessage(guest.id, room.id, '好')
        for (const who of [owner.id, guest.id]) {
          const snap = await api.getMeetRoomSnapshot(who, room.id)
          expect(snap?.room).toEqual(await api.getMeetRoomById(who, room.id))
          expect(snap?.messages).toEqual(await api.listMeetMessages(who, room.id))
          expect(snap?.messages.map((m) => m.text)).toEqual(['我到了', '看到你了', '好'])
        }
        expect((await api.getMeetRoomSnapshot(owner.id, room.id))?.room.role).toBe('initiator')
        expect((await api.getMeetRoomSnapshot(guest.id, room.id))?.room.role).toBe('responder')
      })

      test('红线：房间视图、快照、消息的全部键（含嵌套）不含坐标，值里不含高精度小数', async (ctx) => {
        const { api } = ctx
        const { owner, guest, room } = await makeRoom(ctx, 'owner', 'guest', { lat: 31.234567891, lng: 121.473712345 })
        await api.sendMeetMessage(guest.id, room.id, '我到了')
        const outputs: unknown[] = [
          await api.getMeetRoomById(owner.id, room.id),
          await api.getMeetRoomSnapshot(owner.id, room.id),
          await api.getMeetRoom(owner.id, room.signalId),
          ...(await api.listMyMeetRooms(guest.id)),
          ...(await api.listMeetMessages(owner.id, room.id)),
        ]
        const collect = (v: unknown, out = new Set<string>()): Set<string> => {
          if (Array.isArray(v)) v.forEach((x) => collect(x, out))
          else if (v && typeof v === 'object') {
            for (const [k, x] of Object.entries(v)) {
              out.add(k)
              collect(x, out)
            }
          }
          return out
        }
        for (const out of outputs) {
          const keys = collect(out)
          for (const bad of COORD_FIELDS) expect(keys.has(bad), `不应出现 ${bad}`).toBe(false)
          expect(JSON.stringify(out)).not.toMatch(/\d+\.\d{4,}/)
        }
      })
    })

    // docs/DATA.md §18（M3-5）：搭子。两种实现跑同一组用例。
    describe('17. 搭子（M3-5）', () => {
      async function errOf(p: Promise<unknown>): Promise<DataError> {
        try {
          await p
        } catch (e) {
          expect(e).toBeInstanceOf(DataError)
          return e as DataError
        }
        throw new Error('预期 reject')
      }

      /** owner 发信号，guest 举手，owner 同意 → 房间（还没人说话） */
      async function makeRoom(ctx: ContractCtx, extra: Partial<EmitSignalInput> = {}) {
        const { api, makeVisitor } = ctx
        const owner = await makeVisitor('owner')
        const guest = await makeVisitor('guest')
        const signal = await api.emitSignal(owner.id, sig('coffee', { need: 3, ttlMinutes: 120, ...extra }))
        const room = await api.accept(owner.id, (await api.respond(guest.id, signal.id)).id)
        return { owner, guest, signal, room }
      }
      /** 双方各说一句 → met */
      async function metRoom(ctx: ContractCtx, extra: Partial<EmitSignalInput> = {}) {
        const out = await makeRoom(ctx, extra)
        await ctx.api.sendMeetMessage(out.owner.id, out.room.id, '我到了')
        ctx.advance(1000)
        await ctx.api.sendMeetMessage(out.guest.id, out.room.id, '马上')
        ctx.advance(1000)
        return out
      }
      const NEAR = { slice: 'coffee' as const, origin: BASE, radiusMeters: 500 as const }
      /** B 能调的全部读接口，序列化后拼起来 */
      async function readAll(ctx: ContractCtx, viewerId: string, roomId: string, signalId: string, ownerId: string): Promise<string> {
        const { api } = ctx
        return JSON.stringify([
          await api.getMeetRoomById(viewerId, roomId),
          await api.getMeetRoomSnapshot(viewerId, roomId),
          await api.getMeetRoom(viewerId, signalId),
          await api.listMyMeetRooms(viewerId),
          await api.listMeetMessages(viewerId, roomId),
          await api.getSignal(viewerId, signalId),
          await api.listMySignals(viewerId),
          await api.getNearbySignals(viewerId, NEAR),
          await api.listBuddies(viewerId),
          await api.getVisitor(ownerId),
        ])
      }

      test('只有一方说过话：met 为 false，wishBuddy 报 conflict「双方都说过话后才能约下次」', async (ctx) => {
        const { api } = ctx
        const { owner, guest, room } = await makeRoom(ctx)
        const e0 = await errOf(api.wishBuddy(owner.id, room.id))
        expect([e0.code, e0.reason]).toEqual(['conflict', '双方都说过话后才能约下次'])
        await api.sendMeetMessage(owner.id, room.id, '我到了')
        for (const who of [owner, guest]) {
          expect(await api.getMeetRoomById(who.id, room.id)).toMatchObject({ met: false, myWish: false, isBuddy: false })
        }
        const e1 = await errOf(api.wishBuddy(guest.id, room.id))
        expect(e1.code).toBe('conflict')
        await api.sendMeetMessage(guest.id, room.id, '好')
        expect((await api.getMeetRoomById(owner.id, room.id))?.met).toBe(true)
        expect((await api.getMeetRoomById(guest.id, room.id))?.met).toBe(true)
      })

      test('不存在的房间、非双方：not_found「接头房间不存在」；不存在的访客报错', async (ctx) => {
        const { api, makeVisitor } = ctx
        const { owner, room } = await metRoom(ctx)
        const stranger = await makeVisitor('stranger')
        const e1 = await errOf(api.wishBuddy(stranger.id, room.id))
        expect([e1.code, e1.reason]).toEqual(['not_found', '接头房间不存在'])
        const e2 = await errOf(api.wishBuddy(owner.id, ctx.unknownVisitorId()))
        expect(e2.code).toBe('not_found')
        await errOf(api.listBuddies(ctx.unknownVisitorId()))
        await errOf(api.removeBuddy(ctx.unknownVisitorId(), owner.id))
      })

      test('互点成立：先点的一方 {wished:true,isBuddy:false}，后点的 {true,true}；重复调用结果一致', async (ctx) => {
        const { api } = ctx
        const { owner, guest, room } = await metRoom(ctx)
        expect(await api.wishBuddy(owner.id, room.id)).toEqual({ wished: true, isBuddy: false })
        expect(await api.wishBuddy(owner.id, room.id)).toEqual({ wished: true, isBuddy: false })
        expect(await api.getMeetRoomById(owner.id, room.id)).toMatchObject({ met: true, myWish: true, isBuddy: false })
        expect(await api.wishBuddy(guest.id, room.id)).toEqual({ wished: true, isBuddy: true })
        expect(await api.wishBuddy(guest.id, room.id)).toEqual({ wished: true, isBuddy: true })
        expect(await api.wishBuddy(owner.id, room.id)).toEqual({ wished: true, isBuddy: true })
        for (const who of [owner, guest]) {
          expect(await api.getMeetRoomById(who.id, room.id)).toMatchObject({ myWish: true, isBuddy: true, met: true })
        }
        const la = await api.listBuddies(owner.id)
        const lb = await api.listBuddies(guest.id)
        expect(la.map((b) => b.peer.id)).toEqual([guest.id])
        expect(lb.map((b) => b.peer.id)).toEqual([owner.id])
        expect(la[0]?.peer.name).toBe(guest.name)
        expect(Number.isNaN(Date.parse(la[0]!.since))).toBe(false)
        expect(Object.keys(la[0]!).sort()).toEqual(['isDemo', 'peer', 'since'])
      })

      test('红线：A 点之前与之后，B 能调的全部读接口结果序列化后完全相同', async (ctx) => {
        const { api } = ctx
        const { owner, guest, signal, room } = await metRoom(ctx)
        const before = await readAll(ctx, guest.id, room.id, signal.id, owner.id)
        expect(await api.wishBuddy(owner.id, room.id)).toEqual({ wished: true, isBuddy: false })
        expect(await readAll(ctx, guest.id, room.id, signal.id, owner.id)).toBe(before)
        // A 再点、A 对不是搭子的人解除（只清自己的意愿）：B 视角仍不变
        await api.wishBuddy(owner.id, room.id)
        expect(await readAll(ctx, guest.id, room.id, signal.id, owner.id)).toBe(before)
        // 反向：B 点之前 A 的视角，与 B 点之后（成立前）无关——B 点即成立，此处只验证形状与「对方没点」时一致
        const first = await api.wishBuddy(guest.id, room.id)
        expect(Object.keys(first).sort()).toEqual(['isBuddy', 'wished'])
      })

      test('红线：对方没点与对方点过，wishBuddy 的返回形状一致（键相同）', async (ctx) => {
        const { api } = ctx
        const a = await metRoom(ctx)
        const r1 = await api.wishBuddy(a.owner.id, a.room.id)
        expect(Object.keys(r1).sort()).toEqual(['isBuddy', 'wished'])
        const r2 = await api.wishBuddy(a.guest.id, a.room.id)
        expect(Object.keys(r2).sort()).toEqual(Object.keys(r1).sort())
      })

      test('解除：双方意愿都清空，之后可重新点；重复解除不报错；不是搭子的解除只清自己的意愿', async (ctx) => {
        const { api, makeVisitor } = ctx
        const { owner, guest, room } = await metRoom(ctx)
        await api.wishBuddy(owner.id, room.id)
        await api.wishBuddy(guest.id, room.id)
        await api.removeBuddy(guest.id, owner.id)
        await api.removeBuddy(guest.id, owner.id)
        expect(await api.listBuddies(owner.id)).toEqual([])
        expect(await api.listBuddies(guest.id)).toEqual([])
        for (const who of [owner, guest]) {
          expect(await api.getMeetRoomById(who.id, room.id)).toMatchObject({ met: true, myWish: false, isBuddy: false })
        }
        expect(await api.wishBuddy(owner.id, room.id)).toEqual({ wished: true, isBuddy: false })
        expect(await api.wishBuddy(guest.id, room.id)).toEqual({ wished: true, isBuddy: true })
        // 不是搭子的人：removeBuddy 不报错
        const other = await makeVisitor('other')
        await api.removeBuddy(owner.id, other.id)
        expect((await api.listBuddies(owner.id)).map((b) => b.peer.id)).toEqual([guest.id])
        // 单方意愿时对方解除：清的是「对方」自己的意愿，不动我的
        await api.removeBuddy(guest.id, owner.id)
        await api.wishBuddy(owner.id, room.id)
        await api.removeBuddy(guest.id, owner.id)
        expect(await api.getMeetRoomById(owner.id, room.id)).toMatchObject({ myWish: true, isBuddy: false })
        expect(await api.wishBuddy(guest.id, room.id)).toEqual({ wished: true, isBuddy: true })
      })

      test('listBuddies：since 降序，一对人只有一条', async (ctx) => {
        const { api } = ctx
        const first = await metRoom(ctx)
        const owner = first.owner
        const guest2 = await ctx.makeVisitor('guest2')
        const sig2 = await api.emitSignal(owner.id, sig('meal', { need: 2, ttlMinutes: 120 }))
        const room2 = await api.accept(owner.id, (await api.respond(guest2.id, sig2.id)).id)
        await api.sendMeetMessage(owner.id, room2.id, '到了')
        ctx.advance(1000)
        await api.sendMeetMessage(guest2.id, room2.id, '好')
        await api.wishBuddy(owner.id, first.room.id)
        await api.wishBuddy(first.guest.id, first.room.id)
        ctx.advance(60_000)
        await api.wishBuddy(owner.id, room2.id)
        await api.wishBuddy(guest2.id, room2.id)
        const list = await api.listBuddies(owner.id)
        expect(list.map((b) => b.peer.id)).toEqual([guest2.id, first.guest.id])
        expect(Date.parse(list[0]!.since)).toBeGreaterThan(Date.parse(list[1]!.since))
      })

      test('拉黑联动：搭子消失、之后 wishBuddy not_found、双方意愿清空', async (ctx) => {
        const { api } = ctx
        const { owner, guest, room } = await metRoom(ctx)
        await api.wishBuddy(owner.id, room.id)
        await api.wishBuddy(guest.id, room.id)
        await api.block(guest.id, owner.id)
        expect(await api.listBuddies(owner.id)).toEqual([])
        expect(await api.listBuddies(guest.id)).toEqual([])
        const e = await errOf(api.wishBuddy(owner.id, room.id))
        expect([e.code, e.reason]).toEqual(['not_found', '接头房间不存在'])
        expect((await errOf(api.wishBuddy(guest.id, room.id))).code).toBe('not_found')
        expect(await api.getMeetRoomById(owner.id, room.id)).toBeNull()
      })

      test('拉黑联动：单方意愿也被清掉（拉黑后无残留意愿）', async (ctx) => {
        const { api } = ctx
        const { owner, guest, room } = await metRoom(ctx)
        await api.wishBuddy(owner.id, room.id)
        await api.block(owner.id, guest.id)
        // 不能再点：房间对双方不可见
        expect((await errOf(api.wishBuddy(guest.id, room.id))).code).toBe('not_found')
        expect(await api.listBuddies(guest.id)).toEqual([])
      })

      test('拉黑联动：已同意者被拉黑后，信号 remaining 回升', async (ctx) => {
        const { api } = ctx
        const { owner, guest, signal, room } = await metRoom(ctx)
        expect((await api.getSignal(owner.id, signal.id))?.remaining).toBe(2)
        await api.wishBuddy(owner.id, room.id)
        await api.wishBuddy(guest.id, room.id)
        await api.block(owner.id, guest.id)
        expect((await api.getSignal(owner.id, signal.id))?.remaining).toBe(3)
        expect(await api.listBuddies(owner.id)).toEqual([])
      })

      test('附近排序：同档里搭子的信号在最前，即使更早发出', async (ctx) => {
        const { api, makeVisitor, advance } = ctx
        const { owner: buddy, guest: me, room } = await metRoom(ctx)
        await api.wishBuddy(buddy.id, room.id)
        await api.wishBuddy(me.id, room.id)
        // 先把搭子的旧信号放掉（metRoom 里的 coffee 信号仍 active，needs 3）
        const stranger = await makeVisitor('stranger')
        const nearStranger = await api.emitSignal(stranger.id, sig('coffee', { ttlMinutes: 120 }))
        advance(5 * MIN)
        const stranger2 = await makeVisitor('stranger2')
        const newest = await api.emitSignal(stranger2.id, sig('coffee', { ttlMinutes: 120 }))
        const list = await api.getNearbySignals(me.id, NEAR)
        const mine = list.find((s) => s.initiator.id === buddy.id)
        expect(mine?.initiatorIsBuddy).toBe(true)
        // 同档：搭子的信号（最早发出）排第一，其余按 createdAt 降序
        expect(list.map((s) => s.id)).toEqual([mine!.id, newest.id, nearStranger.id])
        expect(list.map((s) => s.initiatorIsBuddy)).toEqual([true, false, false])
        // 对非搭子视角：搭子标记为 false
        const viewer = await makeVisitor('viewer')
        expect((await api.getNearbySignals(viewer.id, NEAR)).every((s) => !s.initiatorIsBuddy)).toBe(true)
        expect((await api.getSignal(me.id, mine!.id))?.initiatorIsBuddy).toBe(true)
        expect((await api.getSignal(viewer.id, mine!.id))?.initiatorIsBuddy).toBe(false)
      })

      test('本人的信号 initiatorIsBuddy 恒为 false（listMySignals、getSignal、emitSignal 返回）', async (ctx) => {
        const { api } = ctx
        const { owner, guest, signal, room } = await metRoom(ctx)
        await api.wishBuddy(owner.id, room.id)
        await api.wishBuddy(guest.id, room.id)
        expect((await api.listMySignals(owner.id))[0]?.initiatorIsBuddy).toBe(false)
        expect((await api.getSignal(owner.id, signal.id))?.initiatorIsBuddy).toBe(false)
        const fresh = await api.emitSignal(owner.id, sig('meal'))
        expect(fresh.initiatorIsBuddy).toBe(false)
        // 对方（搭子）视角看得到 true
        expect((await api.getSignal(guest.id, signal.id))?.initiatorIsBuddy).toBe(true)
      })

      test('红线：搭子相关返回值不含坐标键，值里不含高精度小数', async (ctx) => {
        const { api } = ctx
        const { owner, guest, room } = await metRoom(ctx, { lat: 31.234567891, lng: 121.473712345 })
        await api.wishBuddy(owner.id, room.id)
        await api.wishBuddy(guest.id, room.id)
        const outputs: unknown[] = [
          await api.listBuddies(owner.id),
          await api.getMeetRoomById(guest.id, room.id),
          await api.getNearbySignals(guest.id, { ...NEAR, radiusMeters: 2000 }),
          await api.wishBuddy(owner.id, room.id),
        ]
        const keys = new Set<string>()
        const walk = (v: unknown) => {
          if (Array.isArray(v)) v.forEach(walk)
          else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { keys.add(k); walk(x) }
        }
        outputs.forEach(walk)
        for (const bad of COORD_FIELDS) expect(keys.has(bad), `不应出现 ${bad}`).toBe(false)
        expect(JSON.stringify(outputs)).not.toMatch(/\d+\.\d{4,}/)
      })
    })
    describe('19. 搜索地点（M3-6，DATA §19.1）', () => {
      test('空搜索词与纯空白 → invalid_input「输入要搜索的地点」', async ({ api, makeVisitor }) => {
        const v = await makeVisitor('searcher')
        for (const q of ['', '   ', '\u3000\n']) {
          const err = await api.searchPlaces(v.id, q).catch((e: unknown) => e)
          expect(err).toBeInstanceOf(DataError)
          expect((err as DataError).code).toBe('invalid_input')
          expect((err as DataError).reason).toBe('输入要搜索的地点')
        }
      })

      test('超过 40 字 → invalid_input「搜索词太长了」；恰好 40 字可以', async ({ api, makeVisitor, placeQueries }) => {
        const v = await makeVisitor('searcher')
        const err = await api.searchPlaces(v.id, '地'.repeat(41)).catch((e: unknown) => e)
        expect(err).toBeInstanceOf(DataError)
        expect((err as DataError).code).toBe('invalid_input')
        expect((err as DataError).reason).toBe('搜索词太长了')
        expect(Array.isArray(await api.searchPlaces(v.id, '地'.repeat(40)))).toBe(true)
        expect(placeQueries.some.length).toBeGreaterThan(0)
      })

      test('访客不存在 → unauthorized', async ({ api, unknownVisitorId, placeQueries }) => {
        const err = await api.searchPlaces(unknownVisitorId(), placeQueries.some).catch((e: unknown) => e)
        expect(err).toBeInstanceOf(DataError)
        expect((err as DataError).code).toBe('unauthorized')
      })

      test('最多 10 条', async ({ api, makeVisitor, placeQueries }) => {
        const v = await makeVisitor('searcher')
        const hits = await api.searchPlaces(v.id, placeQueries.many)
        expect(hits).toHaveLength(10)
        expect(new Set(hits.map((h) => h.id)).size).toBe(10)
      })

      test('无结果返回 []，不是错误', async ({ api, makeVisitor, placeQueries }) => {
        const v = await makeVisitor('searcher')
        expect(await api.searchPlaces(v.id, placeQueries.none)).toEqual([])
      })

      test('返回项只有 city/id/name/detail/lat/lng（city 为高德 cityname，DATA §29.1），坐标在 100m 网格上，名称不超 40 字、detail 不超 60 字', async ({ api, makeVisitor, placeQueries }) => {
        const v = await makeVisitor('searcher')
        const hits = await api.searchPlaces(v.id, placeQueries.some)
        expect(hits.length).toBeGreaterThan(0)
        for (const h of hits) {
          expect(Object.keys(h).sort()).toEqual(['city', 'detail', 'id', 'lat', 'lng', 'name'])
          expect(typeof h.city).toBe('string')
          expect([...h.city].length).toBeLessThanOrEqual(20)
          expect(h.name.length).toBeGreaterThan(0)
          expect([...h.name].length).toBeLessThanOrEqual(40)
          expect([...h.detail].length).toBeLessThanOrEqual(60)
          expect(snapToGrid(h.lat, h.lng, 100)).toEqual({ lat: h.lat, lng: h.lng })
        }
      })

      // 去重：内存实现的内置地点表里没有同名同坐标的两个地点，去重分支无法经契约触达（dup 缺省），
      // 内存实现的去重由下面的「dup 缺省时跳过」说明；站点实现用假高德返回重复项验证。
      test('名称与吸附后坐标都相同的只留一条（有 dup 搜索词的实现）', async ({ api, makeVisitor, placeQueries }) => {
        if (!placeQueries.dup) return
        const v = await makeVisitor('searcher')
        const hits = await api.searchPlaces(v.id, placeQueries.dup)
        // 5 条上游：两条完全相同 + 一条同名同格（约 1m 偏差，同一 100m 格）→ 合并；同名异格、同格异名各自保留
        expect(hits.map((h) => h.name)).toEqual(['重复点', '重复点', '另一个名字'])
        const keys = hits.map((h) => `${h.name}|${h.lat},${h.lng}`)
        expect(new Set(keys).size).toBe(keys.length)
      })

      test('搜索不改变访客的任何数据：附近信号照常', async ({ api, makeVisitor, placeQueries }) => {
        const v = await makeVisitor('searcher')
        await api.searchPlaces(v.id, placeQueries.some)
        expect(await api.getNearbySignals(v.id, { slice: 'coffee', origin: BASE, radiusMeters: 500 })).toEqual([])
      })
    })
  })
}
