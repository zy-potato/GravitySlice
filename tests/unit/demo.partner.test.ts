/**
 * 演示伙伴单测（DATA §16.3、§16.5）：注入假调度与假时钟，不碰真实定时器与 @/data 单例。
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import { createLocalApi, type DataApi } from '@/data/api'
import { createSiteApi } from '@/data/site'
import { createMemoryStore, type DataStore, type EmitSignalInput, type MemoryStorePrune } from '@/data/store'
import { DEMO_PARTNER_DELAYS, DEMO_PARTNER_MAX_REPLIES, clearDemoSignals, generateDemoSignals, withDemoPartner } from '@/demo'
import { DEMO_PARTNER_OPENERS, DEMO_PARTNER_REPLIES } from '@/demo/phrases'
import { containsSensitive } from '@/lib/sensitive'
import { application } from '../../sites/functions/routes.mjs'
import { createSiteHarness, handlerFetch, type SiteApplication } from '../support/site-impl'

const BASE = { lat: 31.2304, lng: 121.4737 }
const T0 = Date.UTC(2026, 10, 12, 4, 0, 0)
const MIN = 60_000

interface Task {
  fn: () => void
  delay: number
  cancelled: boolean
  done: boolean
}

/** 假调度：只记录，flush 时按延时升序执行当前排队的任务（执行中新排的留到下一次 flush） */
function fakeScheduler() {
  const tasks: Task[] = []
  const schedule = (fn: () => void, delay: number) => {
    const t: Task = { fn, delay, cancelled: false, done: false }
    tasks.push(t)
    return () => {
      t.cancelled = true
    }
  }
  const live = () => tasks.filter((t) => !t.cancelled && !t.done)
  const flush = () => {
    for (const t of [...live()].sort((a, b) => a.delay - b.delay)) {
      if (t.cancelled || t.done) continue
      t.done = true
      t.fn()
    }
  }
  return { schedule, tasks, live, flush }
}

type Store = DataStore & MemoryStorePrune

function setup(opts: { random?: () => number; demo?: boolean } = {}) {
  let t = T0
  const store: Store = createMemoryStore({ now: () => t })
  const sched = fakeScheduler()
  const base: DataApi = createLocalApi(store)
  const api = withDemoPartner(base, { store, schedule: sched.schedule, random: opts.random })
  const demo = opts.demo === false ? null : generateDemoSignals({ origin: BASE, store })
  api.ensureVisitor({ id: 'me', name: '我', ageConfirmedAt: new Date(t).toISOString() })
  const emitInput = (extra: Partial<EmitSignalInput> = {}): EmitSignalInput => ({
    slice: 'coffee', lat: BASE.lat, lng: BASE.lng, placeLabel: '楼下', note: '', need: 3, ttlMinutes: 120, ...extra,
  })
  return { store, api, sched, demo, advance: (ms: number) => { t += ms }, emitInput }
}

const inRange = (n: number, [min, max]: readonly [number, number]) => n >= min && n <= max

describe('演示伙伴：四种触发', () => {
  it('访客回应演示信号 → acceptMs 后演示发起人同意；再 messageMs 后在房间说开场白', async () => {
    const { api, store, sched, demo } = setup()
    const signalId = demo!.signalIds[0]!
    const r = await api.respond('me', signalId)
    expect(r.status).toBe('pending')
    expect(sched.live()).toHaveLength(1)
    expect(inRange(sched.live()[0]!.delay, DEMO_PARTNER_DELAYS.acceptMs)).toBe(true)
    sched.flush()
    const rooms = store.listMyMeetRooms('me')
    expect(rooms).toHaveLength(1)
    expect(rooms[0]?.peer.isDemo).toBe(true)
    expect(store.listResponses(rooms[0]!.peer.id, signalId)[0]?.status).toBe('accepted')
    expect(sched.live()).toHaveLength(1)
    expect(inRange(sched.live()[0]!.delay, DEMO_PARTNER_DELAYS.messageMs)).toBe(true)
    sched.flush()
    const messages = store.listMeetMessages('me', rooms[0]!.id)
    expect(messages).toHaveLength(1)
    expect(messages[0]?.senderId).toBe(rooms[0]!.peer.id)
    expect(DEMO_PARTNER_OPENERS).toContain(messages[0]?.text)
  })

  it('访客发出本机非演示信号 → respondMs 后一位演示访客回应，只回应一次', async () => {
    const { api, store, sched } = setup()
    const s = await api.emitSignal('me', setup().emitInput())
    expect(sched.live()).toHaveLength(1)
    expect(inRange(sched.live()[0]!.delay, DEMO_PARTNER_DELAYS.respondMs)).toBe(true)
    sched.flush()
    const list = store.listResponses('me', s.id)
    expect(list).toHaveLength(1)
    expect(list[0]?.responder.isDemo).toBe(true)
    expect(list[0]?.status).toBe('pending')
    sched.flush()
    expect(sched.live()).toHaveLength(0)
    expect(store.listResponses('me', s.id)).toHaveLength(1)
  })

  it('访客同意演示访客的回应 → messageMs 后该演示访客说开场白', async () => {
    const { api, store, sched, emitInput } = setup()
    const s = await api.emitSignal('me', emitInput())
    sched.flush() // 演示访客回应
    const [resp] = store.listResponses('me', s.id)
    const room = await api.accept('me', resp!.id)
    expect(sched.live()).toHaveLength(1)
    expect(inRange(sched.live()[0]!.delay, DEMO_PARTNER_DELAYS.messageMs)).toBe(true)
    sched.flush()
    const messages = store.listMeetMessages('me', room.id)
    expect(messages).toHaveLength(1)
    expect(messages[0]?.senderId).toBe(resp!.responder.id)
    expect(DEMO_PARTNER_OPENERS).toContain(messages[0]?.text)
  })

  it('访客在对方是演示访客的房间发消息 → messageMs 后对方回一句', async () => {
    const { api, store, sched, emitInput } = setup()
    const s = await api.emitSignal('me', emitInput())
    sched.flush()
    const room = await api.accept('me', store.listResponses('me', s.id)[0]!.id)
    sched.flush() // 开场白
    await api.sendMeetMessage('me', room.id, '我到了')
    expect(sched.live()).toHaveLength(1)
    expect(inRange(sched.live()[0]!.delay, DEMO_PARTNER_DELAYS.messageMs)).toBe(true)
    sched.flush()
    const texts = store.listMeetMessages('me', room.id)
    expect(texts).toHaveLength(3)
    expect(DEMO_PARTNER_REPLIES).toContain(texts[2]?.text)
    expect(texts[2]?.senderId).not.toBe('me')
  })

  it('房间里对方是真实访客：发消息不触发演示伙伴', async () => {
    const { api, store, sched, emitInput } = setup()
    api.ensureVisitor({ id: 'real', ageConfirmedAt: new Date(T0).toISOString() })
    const s = await api.emitSignal('me', emitInput())
    sched.flush() // 清掉演示回应的任务
    const before = sched.tasks.length
    const r = await api.respond('real', s.id)
    const room = await api.accept('me', r.id)
    await api.sendMeetMessage('me', room.id, '你好')
    expect(sched.tasks.length).toBe(before)
    expect(store.listMeetMessages('me', room.id)).toHaveLength(1)
  })
})

describe('演示伙伴：延时范围与回复上限', () => {
  it.each([
    ['random=0 取下限', 0],
    ['random→1 取上限', 0.999999999],
  ])('延时落在 DEMO_PARTNER_DELAYS 内（%s）', async (_n, rnd) => {
    const { api, store, sched, demo, emitInput } = setup({ random: () => rnd })
    const delays: [readonly [number, number], number][] = []
    await api.respond('me', demo!.signalIds[0]!)
    delays.push([DEMO_PARTNER_DELAYS.acceptMs, sched.live()[0]!.delay])
    sched.flush()
    delays.push([DEMO_PARTNER_DELAYS.messageMs, sched.live()[0]!.delay])
    sched.flush()
    await api.emitSignal('me', emitInput())
    delays.push([DEMO_PARTNER_DELAYS.respondMs, sched.live()[0]!.delay])
    for (const [range, d] of delays) {
      expect(inRange(d, range), `${d} 应在 ${range.join('–')} 内`).toBe(true)
      expect(Number.isInteger(d)).toBe(true)
    }
    if (rnd === 0) expect(delays.map((x) => x[1])).toEqual([2500, 1500, 6000])
    expect(store).toBeDefined()
  })

  it('DEMO_PARTNER_DELAYS 数值与 §16.3 一致，回复上限为 3', () => {
    expect(DEMO_PARTNER_DELAYS.acceptMs).toEqual([2500, 4000])
    expect(DEMO_PARTNER_DELAYS.respondMs).toEqual([6000, 9000])
    expect(DEMO_PARTNER_DELAYS.messageMs).toEqual([1500, 3000])
    expect(DEMO_PARTNER_MAX_REPLIES).toBe(3)
  })

  it('每间房最多回 3 句：访客连发 6 条，演示伙伴共回 3 句，之后不再安排', async () => {
    const { api, store, sched, emitInput } = setup()
    const s = await api.emitSignal('me', emitInput())
    sched.flush()
    const room = await api.accept('me', store.listResponses('me', s.id)[0]!.id)
    sched.flush() // 开场白
    const peerId = store.getMeetRoomById('me', room.id)!.peer.id
    for (let i = 0; i < 6; i += 1) {
      await api.sendMeetMessage('me', room.id, `第${i + 1}条`)
      sched.flush()
    }
    const fromPeer = store.listMeetMessages('me', room.id).filter((m) => m.senderId === peerId)
    expect(fromPeer).toHaveLength(1 + DEMO_PARTNER_MAX_REPLIES) // 开场白不计入回复句数
    expect(sched.live()).toHaveLength(0)
  })

  it('访客连发（不等回复）也不超过 3 句', async () => {
    const { api, store, sched, emitInput } = setup()
    const s = await api.emitSignal('me', emitInput())
    sched.flush()
    const room = await api.accept('me', store.listResponses('me', s.id)[0]!.id)
    sched.flush()
    const peerId = store.getMeetRoomById('me', room.id)!.peer.id
    for (let i = 0; i < 6; i += 1) await api.sendMeetMessage('me', room.id, `连发${i}`)
    expect(sched.live().length).toBeLessThanOrEqual(DEMO_PARTNER_MAX_REPLIES)
    sched.flush()
    expect(store.listMeetMessages('me', room.id).filter((m) => m.senderId === peerId)).toHaveLength(1 + DEMO_PARTNER_MAX_REPLIES)
  })

  it('开场白每间房只说一次：重复同意、重复回应都不再安排', async () => {
    const { api, store, sched, demo } = setup()
    const signalId = demo!.signalIds[0]!
    await api.respond('me', signalId)
    await api.respond('me', signalId) // 幂等再次回应，同一条回应只安排一次
    expect(sched.live()).toHaveLength(1)
    sched.flush()
    sched.flush() // 开场白
    const room = store.listMyMeetRooms('me')[0]!
    expect(store.listMeetMessages('me', room.id)).toHaveLength(1)
    await api.respond('me', signalId) // 已 accepted，原样返回
    await api.accept(room.peer.id, store.listResponses(room.peer.id, signalId)[0]!.id)
    sched.flush()
    expect(store.listMeetMessages('me', room.id)).toHaveLength(1)
  })

  it('回复句子取自 DEMO_PARTNER_REPLIES，同一间房依次往下说不重样', async () => {
    const { api, store, sched, emitInput } = setup()
    const s = await api.emitSignal('me', emitInput())
    sched.flush()
    const room = await api.accept('me', store.listResponses('me', s.id)[0]!.id)
    sched.flush()
    for (let i = 0; i < 3; i += 1) {
      await api.sendMeetMessage('me', room.id, `话${i}`)
      sched.flush()
    }
    const peerId = store.getMeetRoomById('me', room.id)!.peer.id
    const replies = store.listMeetMessages('me', room.id).filter((m) => m.senderId === peerId).slice(1).map((m) => m.text)
    expect(new Set(replies).size).toBe(3)
    for (const r of replies) expect(DEMO_PARTNER_REPLIES).toContain(r)
  })
})

describe('演示伙伴：出错与取消', () => {
  it('到点时信号已过期：动作吞掉错误，不抛、不重试、不建房', async () => {
    const { api, store, sched, demo, advance } = setup()
    await api.respond('me', demo!.signalIds[0]!)
    advance(3 * 60 * MIN) // 演示信号最长 120 分钟
    expect(() => sched.flush()).not.toThrow()
    expect(store.listMyMeetRooms('me')).toHaveLength(0)
    expect(sched.live()).toHaveLength(0)
  })

  it('人齐了（演示信号被别人占满）：同意失败被吞掉', async () => {
    const { api, store, sched, demo } = setup()
    const signalId = demo!.signalIds[0]!
    const owner = store.getSignal('me', signalId)!.initiator.id
    const need = store.getSignal('me', signalId)!.need
    // 用真实访客把名额占满
    for (let i = 0; i < need; i += 1) {
      const id = `fill${i}`
      store.ensureVisitor({ id, ageConfirmedAt: new Date(T0).toISOString() })
      store.accept(owner, store.respond(id, signalId).id)
    }
    expect(store.getSignal('me', signalId)?.remaining).toBe(0)
    await expect(api.respond('me', signalId)).rejects.toMatchObject({ code: 'conflict' })
    expect(sched.live()).toHaveLength(0) // 失败的调用不安排动作
  })

  it('被拉黑的演示访客回应时换下一位；全部被拉黑则放弃且不抛', async () => {
    const { api, store, sched, demo, emitInput } = setup()
    const near = demo!.visitorIds.slice(0, 30)
    for (const id of near.slice(0, 29)) await api.block('me', id)
    const s = await api.emitSignal('me', emitInput())
    expect(() => sched.flush()).not.toThrow()
    const list = store.listResponses('me', s.id)
    expect(list).toHaveLength(1)
    expect(list[0]?.responder.id).toBe(near[29])
    // 最后一位也拉黑：新信号的回应动作放弃，不抛
    await api.block('me', near[29]!)
    await api.emitSignal('me', emitInput({ slice: 'meal' }))
    expect(() => sched.flush()).not.toThrow()
  })

  it('clearDemoSignals 后，尚未触发的动作全部取消', async () => {
    const { api, store, sched, demo, emitInput } = setup()
    await api.respond('me', demo!.signalIds[0]!)
    await api.emitSignal('me', emitInput())
    expect(sched.live()).toHaveLength(2)
    clearDemoSignals(store)
    expect(sched.live()).toHaveLength(0)
    expect(() => sched.flush()).not.toThrow()
    expect(store.listMyMeetRooms('me')).toHaveLength(0)
  })

  it('disposeDemoPartner 后，未触发的动作取消，后续调用照常转发但不再安排', async () => {
    const { api, store, sched, demo, emitInput } = setup()
    await api.respond('me', demo!.signalIds[0]!)
    expect(sched.live()).toHaveLength(1)
    api.disposeDemoPartner()
    expect(sched.live()).toHaveLength(0)
    const s = await api.emitSignal('me', emitInput())
    expect(s.id).toBeTruthy()
    expect(store.getSignal('me', s.id)).not.toBeNull()
    await api.respond('me', demo!.signalIds[1]!)
    expect(sched.live()).toHaveLength(0)
    api.disposeDemoPartner() // 重复调用安全
  })

  it('取消后用同一原点重新生成演示数据，可以再次安排', async () => {
    const { api, store, sched, demo } = setup()
    await api.respond('me', demo!.signalIds[0]!)
    clearDemoSignals(store)
    const again = generateDemoSignals({ origin: BASE, store })
    api.ensureVisitor({ id: 'me' })
    await api.respond('me', again.signalIds[0]!)
    expect(sched.live()).toHaveLength(1)
  })

  it('访客自己的调用结果原样返回：失败的 respond 照常抛给调用方', async () => {
    const { api } = setup()
    await expect(api.respond('me', 'no-such-signal')).rejects.toMatchObject({ code: 'not_found' })
  })
})

describe('演示伙伴：没有演示访客', () => {
  it('从未生成演示数据：emitSignal 后什么都不安排', async () => {
    const { api, sched, emitInput } = setup({ demo: false })
    await api.emitSignal('me', emitInput())
    expect(sched.tasks).toHaveLength(0)
  })

  it('演示数据被清空后：emitSignal 后什么都不安排', async () => {
    const { api, store, sched, emitInput } = setup()
    clearDemoSignals(store)
    await api.emitSignal('me', emitInput())
    expect(sched.tasks).toHaveLength(0)
  })

  it('只有真实访客的房间：同意与发消息都不安排', async () => {
    const { api, sched, emitInput } = setup({ demo: false })
    api.ensureVisitor({ id: 'real', ageConfirmedAt: new Date(T0).toISOString() })
    const s = await api.emitSignal('me', emitInput())
    const room = await api.accept('me', (await api.respond('real', s.id)).id)
    await api.sendMeetMessage('me', room.id, '你好')
    expect(sched.tasks).toHaveLength(0)
  })
})

describe('演示伙伴：站点模式装配（DATA §16.3）', () => {
  function siteSetup() {
    const h = createSiteHarness({ application: application as SiteApplication })
    const identity = h.newIdentity()
    h.identities.set(identity.id, identity)
    const sched = fakeScheduler()
    const store: Store = createMemoryStore({ now: h.now })
    const partner = withDemoPartner(createLocalApi(store), { store, schedule: sched.schedule })
    const seen: { url: string; body: string }[] = []
    const inner = handlerFetch(h.handler)
    const api = createSiteApi({
      getKey: (id) => (id === identity.id ? identity.key : null),
      getVisitorId: () => identity.id,
      demo: partner,
      fetch: async (input, init) => {
        seen.push({ url: String(input), body: typeof init?.body === 'string' ? init.body : '' })
        return inner(input, init)
      },
    })
    return { h, identity, sched, store, api, seen }
  }

  it('访客在站点发的真实信号：演示伙伴不回应，也不向站点发任何演示数据', async () => {
    const { api, identity, sched, store, seen } = siteSetup()
    const demo = generateDemoSignals({ origin: BASE, store })
    const me = await api.ensureVisitor({ id: identity.id, ageConfirmedAt: new Date(T0).toISOString() })
    const s = await api.emitSignal(me.id, {
      slice: 'coffee', lat: BASE.lat, lng: BASE.lng, placeLabel: '楼下', note: '', need: 2, ttlMinutes: 60,
    })
    expect(sched.tasks).toHaveLength(0) // 没有为真实信号安排任何回应
    sched.flush()
    expect(s.initiator.isDemo).toBe(false)
    expect(seen.length).toBeGreaterThan(0)
    for (const r of seen) {
      expect(r.url).not.toContain('demo-')
      expect(r.body).not.toContain('demo-')
      expect(r.body).not.toContain('isDemo')
    }
    // 站点库里不应出现演示访客 / 演示信号
    for (const v of demo.visitorIds) expect(h2(seen, v)).toBe(false)
  })

  it('回应演示信号仍走本机演示伙伴：同意与房间照常出现', async () => {
    const { api, identity, sched, store } = siteSetup()
    const demo = generateDemoSignals({ origin: BASE, store })
    const me = await api.ensureVisitor({ id: identity.id, ageConfirmedAt: new Date(T0).toISOString() })
    const before = sched.tasks.length
    await api.respond(me.id, demo.signalIds[0]!)
    expect(sched.tasks.length).toBeGreaterThan(before)
    sched.flush()
    const rooms = await api.listMyMeetRooms(me.id)
    expect(rooms).toHaveLength(1)
    expect(rooms[0]?.isDemo).toBe(true)
  })
})

function h2(seen: { url: string; body: string }[], id: string): boolean {
  return seen.some((r) => r.url.includes(id) || r.body.includes(id))
}

describe('短语与平台无关', () => {
  it('开场与回复短语：每句 ≤40 字、不含敏感词、不含联系方式', () => {
    for (const text of [...DEMO_PARTNER_OPENERS, ...DEMO_PARTNER_REPLIES]) {
      expect(text.length).toBeGreaterThan(0)
      expect([...text].length).toBeLessThanOrEqual(40)
      expect(containsSensitive(text)).toBeFalsy()
      expect(text).not.toMatch(/\d{5,}|@|微信|vx|v信|qq|电话|手机号/i)
    }
  })

  it('src/demo 下文件不出现 window / document / react 引用', () => {
    const dir = join(process.cwd(), 'src/demo')
    const files = readdirSync(dir).filter((f) => f.endsWith('.ts') || f.endsWith('.tsx'))
    expect(files.length).toBeGreaterThan(0)
    for (const f of files) {
      // 去掉注释再查：注释里可以写「不引用 window」
      const code = readFileSync(join(dir, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')
      expect(code, `${f} 不应引用 window`).not.toMatch(/\bwindow\b/)
      expect(code, `${f} 不应引用 document`).not.toMatch(/\bdocument\b/)
      expect(code, `${f} 不应 import react`).not.toMatch(/from\s+['"]react(-dom)?(\/[^'"]*)?['"]/)
    }
  })
})

describe('演示伙伴：下次还约（DATA §18.3）', () => {
  /** 访客回应演示信号 → 演示同意并说开场白 → 访客回一句（met）；清掉已排队的任务 */
  async function metDemoRoom() {
    const ctx = setup()
    const { api, sched, demo, store } = ctx
    await api.respond('me', demo!.signalIds[0]!)
    sched.flush() // 同意
    sched.flush() // 开场白
    const room = store.listMyMeetRooms('me')[0]!
    await api.sendMeetMessage('me', room.id, '好呀')
    sched.flush() // 对方回一句
    return { ...ctx, room }
  }

  it('访客点后，buddyMs 范围内伙伴也点；执行后成为搭子，列表里带演示标记', async () => {
    const { api, store, sched, room } = await metDemoRoom()
    expect(store.getMeetRoomById('me', room.id)?.met).toBe(true)
    expect(sched.live()).toHaveLength(0)
    expect(await api.wishBuddy('me', room.id)).toEqual({ wished: true, isBuddy: false })
    expect(sched.live()).toHaveLength(1)
    expect(inRange(sched.live()[0]!.delay, DEMO_PARTNER_DELAYS.buddyMs)).toBe(true)
    expect(DEMO_PARTNER_DELAYS.buddyMs).toEqual([1500, 2500])
    expect(store.getMeetRoomById('me', room.id)).toMatchObject({ myWish: true, isBuddy: false })
    sched.flush()
    expect(store.getMeetRoomById('me', room.id)).toMatchObject({ myWish: true, isBuddy: true })
    const list = await api.listBuddies('me')
    expect(list).toHaveLength(1)
    expect([list[0]!.isDemo, list[0]!.peer.isDemo]).toEqual([true, true])
    expect(list[0]!.peer.id).toBe(room.peer.id)
  })

  it('只安排一次：重复点不重复安排；伙伴自己不先点、不在访客没点时动作', async () => {
    const { api, sched, room } = await metDemoRoom()
    await api.wishBuddy('me', room.id)
    await api.wishBuddy('me', room.id)
    await api.wishBuddy('me', room.id)
    expect(sched.live()).toHaveLength(1)
    sched.flush()
    expect(sched.live()).toHaveLength(0)
    // 已是搭子再点：不再安排
    await api.wishBuddy('me', room.id)
    expect(sched.live()).toHaveLength(0)
  })

  it('访客没点之前，伙伴不会先点（房间里收发消息都不触发 wish）', async () => {
    const { api, store, sched, room } = await metDemoRoom()
    await api.sendMeetMessage('me', room.id, '再聊一句')
    sched.flush()
    expect(store.getMeetRoomById('me', room.id)).toMatchObject({ myWish: false, isBuddy: false })
    expect(store.listBuddies('me')).toEqual([])
  })

  it('访客解除搭子后再点，伙伴会再点一次（动作执行后放开）', async () => {
    const { api, store, sched, room } = await metDemoRoom()
    await api.wishBuddy('me', room.id)
    sched.flush()
    await api.removeBuddy('me', room.peer.id)
    expect(store.listBuddies('me')).toEqual([])
    expect(sched.live()).toHaveLength(0) // 伙伴不主动解除也不主动点
    expect(await api.wishBuddy('me', room.id)).toEqual({ wished: true, isBuddy: false })
    expect(sched.live()).toHaveLength(1)
    sched.flush()
    expect(store.listBuddies('me')).toHaveLength(1)
  })

  it('点了还没执行就清空演示数据：任务取消，不抛，搭子关系与意愿随演示访客一并清掉', async () => {
    const { api, store, sched, room } = await metDemoRoom()
    await api.wishBuddy('me', room.id)
    expect(sched.live()).toHaveLength(1)
    clearDemoSignals(store)
    expect(sched.live()).toHaveLength(0)
    expect(() => sched.flush()).not.toThrow()
    expect(await api.listBuddies('me')).toEqual([])
  })

  it('成为搭子之后清空演示数据：搭子关系连带删除，没有悬空记录', async () => {
    const { api, store, sched, room } = await metDemoRoom()
    await api.wishBuddy('me', room.id)
    sched.flush()
    expect(store.listBuddies('me')).toHaveLength(1)
    clearDemoSignals(store)
    expect(store.listBuddies('me')).toEqual([])
    // 重新生成演示数据后，可以重新建立（旧意愿不残留）
    const again = generateDemoSignals({ origin: BASE, store })
    await api.respond('me', again.signalIds[0]!)
    sched.flush(); sched.flush()
    const room2 = store.listMyMeetRooms('me').find((r) => !r.readOnly)!
    await api.sendMeetMessage('me', room2.id, '嗨')
    sched.flush()
    expect(await api.wishBuddy('me', room2.id)).toEqual({ wished: true, isBuddy: false })
  })

  it('disposeDemoPartner 后点「下次还约」：照常转发，不再安排', async () => {
    const { api, sched, room } = await metDemoRoom()
    api.disposeDemoPartner()
    expect(await api.wishBuddy('me', room.id)).toEqual({ wished: true, isBuddy: false })
    expect(sched.live()).toHaveLength(0)
  })

  it('演示搭子的信号在附近同档置顶并带 initiatorIsBuddy', async () => {
    const { api, sched, room, store } = await metDemoRoom()
    await api.wishBuddy('me', room.id)
    sched.flush()
    const list = await api.getNearbySignals('me', { slice: room.slice, origin: BASE, radiusMeters: 5000 })
    const mine = list.find((s) => s.initiator.id === room.peer.id)
    expect(mine).toBeDefined()
    const sameBand = list.filter((s) => s.distanceBand === mine!.distanceBand)
    expect(sameBand[0]!.id).toBe(mine!.id)
    expect(mine!.initiatorIsBuddy).toBe(true)
    // 其余信号都不是搭子
    expect(list.filter((s) => s.initiatorIsBuddy).every((s) => s.initiator.id === room.peer.id)).toBe(true)
    expect(store.getMeetRoomById('me', room.id)?.isBuddy).toBe(true)
  })
})
