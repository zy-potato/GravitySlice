/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * 站点回应与接头专属用例（docs/DATA.md §17.3–§17.5）：无事务下的四个交错用例、非双方 404、
 * 两个频控桶、列表缓存自愈。全部走 routes.mjs + 假数据库，不触达任何网络。
 */
import { describe, expect, it } from 'vitest'

import { application } from '../../sites/functions/routes.mjs'
import { createSiteHarness, type Identity, type SiteApplication, type SiteHarness } from '../support/site-impl'

const app = application as SiteApplication
const mk = (): SiteHarness => createSiteHarness({ application: app })

const BASE = { lat: 31.2304, lng: 121.4737 }
const MIN = 60_000
const body = async (res: Response): Promise<any> => res.json()
const SWEEP = 30

const emitAs = (h: SiteHarness, identity: Identity, slice = 'coffee', extra: Record<string, unknown> = {}) =>
  h.raw('POST', '/api/signals', {
    identity,
    body: { slice, lat: BASE.lat, lng: BASE.lng, placeLabel: '楼下', note: '', need: 1, ttlMinutes: 120, ...extra },
  })
const respondAs = (h: SiteHarness, identity: Identity, signalId: string) =>
  h.raw('POST', `/api/signals/${signalId}/responses`, { identity, body: {} })
const acceptAs = (h: SiteHarness, identity: Identity, responseId: string) =>
  h.raw('POST', `/api/responses/${responseId}/accept`, { identity, body: {} })
const declineAs = (h: SiteHarness, identity: Identity, responseId: string) =>
  h.raw('POST', `/api/responses/${responseId}/decline`, { identity, body: {} })

/** owner 发 need 个人的信号，guests 个访客各举一次手 */
async function setup(need: number, guests: number) {
  const h = mk()
  const owner = await h.newVisitor()
  const signal = await body(await emitAs(h, owner.identity, 'coffee', { need }))
  const gs = []
  const responses: any[] = []
  for (let i = 0; i < guests; i += 1) {
    const g = await h.newVisitor()
    gs.push(g)
    responses.push(await body(await respondAs(h, g.identity, signal.id)))
  }
  return { h, owner, signal, guests: gs, responses }
}

/** 第一个请求 A 的第 k 次数据库调用之后，插入完整的第二个请求 B；A 没跑到第 k 次时 B 在 A 之后补跑 */
async function interleave(h: SiteHarness, k: number, a: () => Promise<Response>, b: () => Promise<Response>) {
  let resB: Response | undefined
  h.fake.afterCall(k, async () => {
    resB = await b()
  })
  const resA = await a()
  resB ??= await b()
  return [resA, resB] as const
}

describe('§17.4 交错：两个不同回应的 accept（need=1）', () => {
  for (let k = 1; k <= SWEEP; k += 1) {
    it(`A 的第 ${k} 次数据库调用后插入 B：一成一 409，房间 1、占位 1、remaining 0`, async () => {
      const { h, owner, signal, responses } = await setup(1, 2)
      const [a, b] = await interleave(h, k, () => acceptAs(h, owner.identity, responses[0].id), () => acceptAs(h, owner.identity, responses[1].id))
      expect([a.status, b.status].sort()).toEqual([200, 409])
      expect(h.fake.dump('rooms')).toHaveLength(1)
      expect(h.fake.dump('accept_slots')).toHaveLength(1)
      expect(h.fake.dump('responses').filter((r) => r.status === 'accepted')).toHaveLength(1)
      const view = await body(await h.raw('GET', `/api/signals/${signal.id}`, { identity: owner.identity }))
      expect([view.need, view.remaining]).toEqual([1, 0])
    })
  }
})

describe('§17.4 交错：同一访客两次 respond', () => {
  for (let k = 1; k <= SWEEP; k += 1) {
    it(`A 的第 ${k} 次数据库调用后插入 B：201 与 200，回应 1 条，respond 频控事件 1 条`, async () => {
      const { h, signal } = await setup(2, 0)
      const g = await h.newVisitor()
      const [a, b] = await interleave(h, k, () => respondAs(h, g.identity, signal.id), () => respondAs(h, g.identity, signal.id))
      expect([a.status, b.status].sort()).toEqual([200, 201])
      expect((await body(a)).id).toBe((await body(b)).id)
      expect(h.fake.dump('responses')).toHaveLength(1)
      expect(h.fake.dump('rate_events').filter((e) => e.bucket === 'respond')).toHaveLength(1)
    })
  }
})

describe('§17.4 交错：同一回应的 accept 与 decline', () => {
  for (const order of ['accept 先', 'decline 先'] as const) {
    for (let k = 1; k <= SWEEP; k += 1) {
      it(`${order}，对方在其第 ${k} 次数据库调用后插入：终态自洽`, async () => {
        const { h, owner, signal, responses } = await setup(1, 1)
        const rid = responses[0].id
        const doAccept = () => acceptAs(h, owner.identity, rid)
        const doDecline = () => declineAs(h, owner.identity, rid)
        const [first, second] = order === 'accept 先' ? [doAccept, doDecline] : [doDecline, doAccept]
        const [r1, r2] = await interleave(h, k, first, second)
        const [accRes, decRes] = order === 'accept 先' ? [r1, r2] : [r2, r1]
        const row = h.fake.dump('responses')[0]!
        const slots = h.fake.dump('accept_slots')
        const rooms = h.fake.dump('rooms')
        if (row.status === 'accepted') {
          expect(slots).toHaveLength(1)
          expect(rooms).toHaveLength(1)
          expect(accRes.status).toBe(200)
          expect(decRes.status).toBe(409)
        } else {
          expect(row.status).toBe('declined')
          expect(slots).toHaveLength(0)
          expect(rooms).toHaveLength(0)
          expect(decRes.status).toBe(200)
          expect(accRes.status).toBe(409)
        }
        const view = await body(await h.raw('GET', `/api/signals/${signal.id}`, { identity: owner.identity }))
        expect(view.remaining).toBe(slots.length === 1 ? 0 : 1)
      })
    }
  }
})

describe('§17.4 交错：同一回应两次 accept', () => {
  for (let k = 1; k <= SWEEP; k += 1) {
    it(`A 的第 ${k} 次数据库调用后插入 B：都 200、同一房间，房间 1、占位 1`, async () => {
      const { h, owner, responses } = await setup(2, 1)
      const rid = responses[0].id
      const [a, b] = await interleave(h, k, () => acceptAs(h, owner.identity, rid), () => acceptAs(h, owner.identity, rid))
      expect([a.status, b.status]).toEqual([200, 200])
      expect((await body(a)).id).toBe((await body(b)).id)
      expect(h.fake.dump('rooms')).toHaveLength(1)
      expect(h.fake.dump('accept_slots')).toHaveLength(1)
    })
  }
})

describe('§17.5 非双方统一 404', () => {
  it('/rooms/:id、/rooms/:id/messages（GET、POST）、/signals/:id/room 对第三人与房间不存在都是 404 not_found', async () => {
    const { h, owner, signal, responses } = await setup(2, 1)
    const room = await body(await acceptAs(h, owner.identity, responses[0].id))
    const carol = await h.newVisitor()
    const unknown = '00000000-0000-4000-8000-000000000000'
    const calls: Array<[string, string, unknown?]> = [
      ['GET', `/api/rooms/${room.id}`],
      ['GET', `/api/rooms/${room.id}/messages`],
      ['POST', `/api/rooms/${room.id}/messages`, { text: '带我' }],
      ['GET', `/api/signals/${signal.id}/room`],
    ]
    for (const [method, path, payload] of calls) {
      const res = await h.raw(method, path, { identity: carol.identity, body: payload })
      expect(res.status, `${method} ${path}`).toBe(404)
      expect((await body(res)).error.code).toBe('not_found')
    }
    for (const path of [`/api/rooms/${unknown}`, `/api/rooms/${unknown}/messages`, '/api/rooms/not-a-uuid']) {
      expect((await h.raw('GET', path, { identity: carol.identity })).status, path).toBe(404)
    }
    expect((await h.raw('POST', `/api/rooms/${unknown}/messages`, { identity: carol.identity, body: { text: '嗨' } })).status).toBe(404)
    // 被拒的没有写进房间
    expect(h.fake.dump('room_messages')).toHaveLength(0)
    // 第三人与不存在的房间看到的错误体一致
    const a = await body(await h.raw('GET', `/api/rooms/${room.id}`, { identity: carol.identity }))
    const b = await body(await h.raw('GET', `/api/rooms/${unknown}`, { identity: carol.identity }))
    expect(a).toEqual(b)
  })

  it('双方可读，且房间视图与快照不含坐标字段', async () => {
    const { h, owner, guests, responses } = await setup(2, 1)
    const room = await body(await acceptAs(h, owner.identity, responses[0].id))
    for (const who of [owner, guests[0]!]) {
      const text = await (await h.raw('GET', `/api/rooms/${room.id}`, { identity: who.identity })).text()
      expect(text).not.toMatch(/"(lat|lng|latGrid|lngGrid|latitude|longitude|coordinates?)"/)
      expect(text).not.toMatch(/\d+\.\d{4,}/)
    }
  })
})

describe('§17.5 频控', () => {
  it('respond 桶：10 分钟内第 31 次 429，被拒不计数；窗口过去后恢复', async () => {
    const h = mk()
    const owners = []
    for (let i = 0; i < 11; i += 1) owners.push(await h.newVisitor())
    const signalIds: string[] = []
    for (const o of owners) {
      for (const slice of ['coffee', 'meal', 'gaming']) {
        const res = await emitAs(h, o.identity, slice, { need: 2 })
        expect(res.status).toBe(201)
        signalIds.push((await body(res)).id)
      }
    }
    expect(signalIds.length).toBeGreaterThanOrEqual(32)
    const guest = await h.newVisitor()
    const countEvents = () => h.fake.dump('rate_events').filter((e) => e.bucket === 'respond').length
    for (let i = 0; i < 30; i += 1) expect((await respondAs(h, guest.identity, signalIds[i]!)).status, `第 ${i + 1} 次`).toBe(201)
    expect(countEvents()).toBe(30)
    const rejected = await respondAs(h, guest.identity, signalIds[30]!)
    expect(rejected.status).toBe(429)
    expect((await body(rejected)).error.reason).toBe('回应得太频繁了，稍后再试')
    expect(countEvents()).toBe(30)
    expect(h.fake.dump('responses')).toHaveLength(30)
    // 另一个访客不受影响
    const other = await h.newVisitor()
    expect((await respondAs(h, other.identity, signalIds[0]!)).status).toBe(201)
    h.advance(10 * MIN + 1)
    expect((await respondAs(h, guest.identity, signalIds[30]!)).status).toBe(201)
  })

  it('message 桶：1 分钟内第 21 条 429，被拒不计数、不写消息；窗口过去后恢复', async () => {
    const { h, owner, guests, responses } = await setup(2, 1)
    const room = await body(await acceptAs(h, owner.identity, responses[0].id))
    const guest = guests[0]!
    const send = (text: string) => h.raw('POST', `/api/rooms/${room.id}/messages`, { identity: guest.identity, body: { text } })
    const events = () => h.fake.dump('rate_events').filter((e) => e.bucket === 'message').length
    for (let i = 1; i <= 20; i += 1) expect((await send(`第${i}条`)).status, `第 ${i} 条`).toBe(201)
    const rejected = await send('第21条')
    expect(rejected.status).toBe(429)
    expect((await body(rejected)).error.reason).toBe('发得太快了，稍等一下')
    expect(events()).toBe(20)
    expect(h.fake.dump('room_messages')).toHaveLength(20)
    // 对方（另一个访客键）不受影响
    expect((await h.raw('POST', `/api/rooms/${room.id}/messages`, { identity: owner.identity, body: { text: '收到' } })).status).toBe(201)
    h.advance(MIN + 1)
    expect((await send('恢复了')).status).toBe(201)
  })

  it('信号结束满 2 小时发消息 409；2 小时内仍可发', async () => {
    const { h, owner, signal, guests, responses } = await setup(2, 1)
    const room = await body(await acceptAs(h, owner.identity, responses[0].id))
    await h.raw('POST', `/api/signals/${signal.id}/collapse`, { identity: owner.identity, body: {} })
    const send = () => h.raw('POST', `/api/rooms/${room.id}/messages`, { identity: guests[0]!.identity, body: { text: '嗨' } })
    h.advance(2 * 60 * MIN - 1000)
    expect((await send()).status).toBe(201)
    h.advance(2000)
    expect((await send()).status).toBe(409)
  })
})

describe('§17.3 列表缓存自愈', () => {
  it('把 response_count / accepted_count 改坏后，getSignal 返回权威值并纠正库', async () => {
    const { h, owner, signal, guests, responses } = await setup(3, 3)
    await acceptAs(h, owner.identity, responses[0].id)
    await declineAs(h, owner.identity, responses[1].id)
    await (h.fake.client as any).from('signals').update({ response_count: 99, accepted_count: 7 }).eq('id', signal.id)
    const view = await body(await h.raw('GET', `/api/signals/${signal.id}`, { identity: guests[2]!.identity }))
    expect(view.responseCount).toBe(2) // pending + accepted，不计 declined
    expect(view.remaining).toBe(2)
    const row = h.fake.dump('signals')[0]!
    expect([row.response_count, row.accepted_count]).toEqual([2, 1])
  })
})

// ---- 审查 M3-4 中-1：decline/accept 的占位回滚与「再举手」交错（DATA §17.4，raise_id）
function raiseInvariant(h: SiteHarness, need: number, label: string) {
  const responses = h.fake.dump('responses')
  const slots = h.fake.dump('accept_slots')
  const rooms = h.fake.dump('rooms')
  const accepted = responses.filter((r) => r.status === 'accepted')
  expect(accepted.length, `${label} accepted 数 ≤ need`).toBeLessThanOrEqual(need)
  expect(slots.length, `${label} 占位数 ≤ need`).toBeLessThanOrEqual(need)
  for (const a of accepted) {
    const slot = slots.find((s) => s.response_id === a.id)
    expect(slot, `${label} accepted 必须有占位`).toBeDefined()
    expect(slot?.raise_id, `${label} 占位与回应同一轮举手`).toBe(a.raise_id)
    expect(rooms.filter((r) => r.response_id === a.id), `${label} accepted 恰有一间房`).toHaveLength(1)
  }
}

describe('§17.4 交错（raise_id）：婉拒、回滚与再举手', () => {
  const SWEEP_K = 25

  for (let k = 1; k <= SWEEP_K; k += 1) {
    it(`a. 婉拒 R1 的第 ${k} 次数据库调用后插入「R1 重新举手 + 发起人同意 R1」；之后同意 R2（need=1）不超员`, async () => {
      const { h, owner, guests, signal, responses } = await setup(1, 2)
      const [g1, g2] = guests
      const r1 = responses[0].id
      const r2 = responses[1].id
      h.fake.afterCall(k, async () => {
        await respondAs(h, g1!.identity, signal.id)
        await acceptAs(h, owner.identity, r1)
      })
      await declineAs(h, owner.identity, r1)
      raiseInvariant(h, 1, `a/${k} 之后`)
      const r1Row = h.fake.dump('responses').find((r) => r.id === r1)!
      const second = await acceptAs(h, owner.identity, r2)
      if (r1Row.status === 'accepted') expect(second.status, `a/${k}：R1 已同意，R2 必须 409`).toBe(409)
      raiseInvariant(h, 1, `a/${k} 同意 R2 后`)
      expect(g2).toBeDefined()
    })
  }

  for (let k = 1; k <= SWEEP_K; k += 1) {
    it(`b. 同意 R1 的第 ${k} 次数据库调用后插入「婉拒 + 重新举手 + 再同意」；之后同意 R2（need=1）不超员`, async () => {
      const { h, owner, guests, signal, responses } = await setup(1, 2)
      const r1 = responses[0].id
      const r2 = responses[1].id
      h.fake.afterCall(k, async () => {
        await declineAs(h, owner.identity, r1)
        await respondAs(h, guests[0]!.identity, signal.id)
        await acceptAs(h, owner.identity, r1)
      })
      await acceptAs(h, owner.identity, r1)
      raiseInvariant(h, 1, `b/${k} 之后`)
      const r1Row = h.fake.dump('responses').find((r) => r.id === r1)!
      const second = await acceptAs(h, owner.identity, r2)
      if (r1Row.status === 'accepted') expect(second.status, `b/${k}：R1 已同意，R2 必须 409`).toBe(409)
      raiseInvariant(h, 1, `b/${k} 同意 R2 后`)
    })
  }

  // 三方：同意 R1（A1）进行中，婉拒（D）与重新举手各在不同的数据库调用之后插入；终态不得出现「accepted 但没有占位」
  for (let k1 = 1; k1 <= 12; k1 += 1) {
    for (let gap = 0; gap <= 12; gap += 1) {
      it(`c. 三方：同意 R1 的第 ${k1} 次调用后婉拒，再过 ${gap} 次调用后重新举手`, async () => {
        const { h, owner, guests, signal, responses } = await setup(1, 2)
        const r1 = responses[0].id
        const r2 = responses[1].id
        h.fake.afterCall(k1, async () => {
          await declineAs(h, owner.identity, r1)
        })
        h.fake.afterCall(k1 + gap, async () => {
          await respondAs(h, guests[0]!.identity, signal.id)
        })
        await acceptAs(h, owner.identity, r1)
        // 重新举手没触发（A 先结束）时补上，覆盖「全部发生在后」的次序
        await respondAs(h, guests[0]!.identity, signal.id)
        raiseInvariant(h, 1, `c/${k1}+${gap}`)
        await acceptAs(h, owner.identity, r2)
        raiseInvariant(h, 1, `c/${k1}+${gap} 同意 R2 后`)
      })
    }
  }
})
