/**
 * M4-1b 专项单测：
 * 1. 本机会话持久化（DATA §31）：exportLocalSession / restoreLocalSession / resumeDemoPartner
 * 2. 3a / 3b / 3c / M3-3 内存层遗留（L-8 / L-5 / L-4 / 3b L-2 / 3b L-4 / 3c L-9）
 * 3. 站点侧加固（M3-6 低-1 / M2-3 claim 异常防护 / M3-5 房间查库并行化）
 */
import { afterEach, describe, expect, it, vi } from 'vitest'

import { createLocalApi, type DataApi } from '@/data/api'
import {
  COMMENT_HOURLY_LIMIT,
  COMMENT_MINUTE_LIMIT,
  POST_AUTO_HIDE_REPORTS,
  createMemoryStore,
  exportLocalSession,
  restoreLocalComments,
  restoreLocalPostConversions,
  restoreLocalPostMarks,
  restoreLocalSession,
  signalDraftFromPost,
  store as globalStore,
  type StoredLocalResponse,
  type StoredLocalSession,
  type StoredLocalSignal,
} from '@/data'
import { DEMO_PARTNER_DELAYS, generateDemoSignals, withDemoPartner } from '@/demo'
import { DEMO_PARTNER_OPENERS } from '@/demo/phrases'
import { snapToGrid } from '@/lib/grid'
import { outOfChina } from '../../sites/functions/geo.mjs'
import { application } from '../../sites/functions/routes.mjs'
import { createSiteHarness, type SiteApplication } from '../support/site-impl'

const BASE = { lat: 31.2304, lng: 121.4737 }
const PRECISE = { lat: 31.23456, lng: 121.47891 }
const T0 = Date.UTC(2026, 10, 22, 4, 0, 0)
const MIN = 60_000
const HOUR = 60 * MIN

const globalApi = createLocalApi(globalStore)
let seq = 0
const globalVisitors: string[] = []
const globalSignals: string[] = []
const globalPosts: string[] = []

const uid = (kind: string) => `m41b-${kind}-${Date.now().toString(36)}-${++seq}`

async function newGlobalVisitor(): Promise<string> {
  const id = uid('v')
  globalVisitors.push(id)
  await globalApi.ensureVisitor({ id, ageConfirmedAt: new Date().toISOString() })
  return id
}

function trackGlobalSignal(id: string): string {
  globalSignals.push(id)
  return id
}

afterEach(() => {
  vi.restoreAllMocks()
  for (const v of globalVisitors) {
    if (globalStore.getVisitor(v) !== null) {
      for (const s of globalStore.listMySignals(v)) globalSignals.push(s.id)
    }
  }
  globalStore.prune({
    visitorIds: globalVisitors.splice(0),
    signalIds: globalSignals.splice(0),
    postIds: globalPosts.splice(0),
  })
})

function makeStoredSignal(overrides: Partial<StoredLocalSignal> = {}): StoredLocalSignal {
  const now = Date.now()
  const snapped = snapToGrid(BASE.lat, BASE.lng, 200)
  return {
    id: trackGlobalSignal(uid('sig')),
    slice: 'coffee',
    lat: snapped.lat,
    lng: snapped.lng,
    placeLabel: '楼下咖啡馆',
    note: '来一杯美式',
    need: 1,
    ttlMinutes: 30,
    sourcePostId: null,
    status: 'active',
    createdAt: new Date(now - 2 * MIN).toISOString(),
    expiresAt: new Date(now + 28 * MIN).toISOString(),
    endedAt: null,
    ...overrides,
  }
}

function makeStoredResponse(signalId: string, overrides: Partial<StoredLocalResponse> = {}): StoredLocalResponse {
  return {
    id: uid('resp'),
    signalId,
    status: 'pending',
    createdAt: new Date(Date.now() - MIN).toISOString(),
    ...overrides,
  }
}

interface ScheduledTask {
  fn: () => void
  delay: number
  cancelled: boolean
  done: boolean
}

function fakeScheduler() {
  const tasks: ScheduledTask[] = []
  const schedule = (fn: () => void, delay: number) => {
    const task: ScheduledTask = { fn, delay, cancelled: false, done: false }
    tasks.push(task)
    return () => {
      task.cancelled = true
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

const inRange = (n: number, [min, max]: readonly [number, number]) => n >= min && n <= max

describe('1. 本机会话持久化（DATA §31）', () => {
  it('exportLocalSession / restoreLocalSession 往返：非演示信号（200m 吸附）、回应、拉黑、搭子与意愿完整恢复', async () => {
    const me = await newGlobalVisitor()
    const otherOwner = await newGlobalVisitor()
    const peerBuddy = await newGlobalVisitor()
    const peerWish = await newGlobalVisitor()
    const peerBlocked = await newGlobalVisitor()

    // 1) 本人非演示信号（使用非网格精确坐标，验证导出已 200m 吸附）
    const mySig = await globalApi.emitSignal(me, {
      slice: 'coffee',
      lat: PRECISE.lat,
      lng: PRECISE.lng,
      placeLabel: '大堂门口',
      note: '一起喝美式',
      need: 2,
      ttlMinutes: 60,
    })
    trackGlobalSignal(mySig.id)

    // 演示信号挂在 me 名下时导出应排除
    const demoSigId = trackGlobalSignal(`demo-${uid('s')}`)
    globalStore.seed({
      signals: [
        { id: demoSigId, visitorId: me, slice: 'meal', lat: BASE.lat, lng: BASE.lng, placeLabel: '食堂', note: '演示', need: 1, ttlMinutes: 30, isDemo: true },
      ],
    })

    // 2) 本人对他人的回应
    const otherSig = await globalApi.emitSignal(otherOwner, {
      slice: 'fresh-air',
      lat: BASE.lat,
      lng: BASE.lng,
      placeLabel: '中庭',
      note: '放风',
      need: 1,
      ttlMinutes: 30,
    })
    trackGlobalSignal(otherSig.id)
    const myResp = await globalApi.respond(me, otherSig.id)

    // 3) 搭子（双方互相 wish）
    const buddySig = await globalApi.emitSignal(peerBuddy, {
      slice: 'gaming',
      lat: BASE.lat,
      lng: BASE.lng,
      placeLabel: '网咖',
      note: '开黑',
      need: 1,
      ttlMinutes: 30,
    })
    trackGlobalSignal(buddySig.id)
    const buddyResp = await globalApi.respond(me, buddySig.id)
    const buddyRoom = await globalApi.accept(peerBuddy, buddyResp.id)
    await globalApi.sendMeetMessage(me, buddyRoom.id, '来啦')
    await globalApi.sendMeetMessage(peerBuddy, buddyRoom.id, '等你')
    await globalApi.wishBuddy(me, buddyRoom.id)
    await globalApi.wishBuddy(peerBuddy, buddyRoom.id)

    // 4) 单方意愿（仅 me wish）
    const wishSig = await globalApi.emitSignal(peerWish, {
      slice: 'badminton',
      lat: BASE.lat,
      lng: BASE.lng,
      placeLabel: '球馆',
      note: '打球',
      need: 1,
      ttlMinutes: 30,
    })
    trackGlobalSignal(wishSig.id)
    const wishResp = await globalApi.respond(me, wishSig.id)
    const wishRoom = await globalApi.accept(peerWish, wishResp.id)
    await globalApi.sendMeetMessage(me, wishRoom.id, '打完啦')
    await globalApi.sendMeetMessage(peerWish, wishRoom.id, '下次继续')
    await globalApi.wishBuddy(me, wishRoom.id)

    // 5) 拉黑（同时让 peerBlocked 发一条信号，验证恢复后 me 看不到该信号）
    const blockedSig = await globalApi.emitSignal(peerBlocked, {
      slice: 'basketball',
      lat: BASE.lat,
      lng: BASE.lng,
      placeLabel: '球场',
      note: '打球',
      need: 1,
      ttlMinutes: 30,
    })
    trackGlobalSignal(blockedSig.id)
    await globalApi.block(me, peerBlocked)

    const exported = exportLocalSession(me)
    expect(exported.signals.map((s) => s.id)).toEqual([mySig.id])
    const snapped = snapToGrid(PRECISE.lat, PRECISE.lng, 200)
    expect(exported.signals[0]!.lat).toBe(snapped.lat)
    expect(exported.signals[0]!.lng).toBe(snapped.lng)
    expect(exported.signals[0]!.lat).not.toBe(PRECISE.lat)
    expect(exported.signals[0]!.lng).not.toBe(PRECISE.lng)
    expect(exported.responses.map((r) => r.id)).toContain(myResp.id)
    expect(exported.blockedIds).toEqual([peerBlocked])
    expect(exported.buddyIds).toEqual([peerBuddy])
    expect(exported.wishedIds).toContain(peerWish)
    expect(exported.wishedIds).toContain(peerBuddy)

    // 模拟刷新：清掉 me 与本人信号，重建 me 并恢复
    const stored = JSON.parse(JSON.stringify(exported)) as StoredLocalSession
    globalStore.prune({ visitorIds: [me], signalIds: [mySig.id, demoSigId] })
    expect(globalStore.getVisitor(me)).toBeNull()
    await globalApi.ensureVisitor({ id: me, ageConfirmedAt: new Date().toISOString() })

    expect(restoreLocalSession(me, stored)).toBe(true)

    const mySignalsAfter = await globalApi.listMySignals(me)
    expect(mySignalsAfter.map((s) => s.id)).toEqual([mySig.id])
    expect(mySignalsAfter[0]).toMatchObject({ slice: 'coffee', placeLabel: '大堂门口', note: '一起喝美式', need: 2, status: 'active' })
    expect((await globalApi.getSignal(me, otherSig.id))?.myResponse).toBe('pending')
    expect(await globalApi.getSignal(me, blockedSig.id)).toBeNull()
    expect((await globalApi.listBuddies(me)).map((b) => b.peer.id)).toEqual([peerBuddy])

    const reExported = exportLocalSession(me)
    expect(reExported.signals).toEqual(exported.signals)
    expect(reExported.responses).toEqual(exported.responses)
    expect(reExported.blockedIds).toEqual(exported.blockedIds)
    expect(reExported.buddyIds).toEqual(exported.buddyIds)
    expect(new Set(reExported.wishedIds)).toEqual(new Set(exported.wishedIds))
  })

  it('demo- 信号/回应 id 被拒；单条坏记录只丢那条不影响其余；访客不存在返回 false；重复恢复幂等', async () => {
    const ghost = uid('ghost')
    const validSig = makeStoredSignal({ note: '合法信号' })
    const validResp = makeStoredResponse(uid('other-sig'))
    expect(restoreLocalSession(ghost, { signals: [validSig], responses: [validResp], blockedIds: [], buddyIds: [], wishedIds: [] })).toBe(false)
    expect(exportLocalSession(ghost)).toEqual({ signals: [], responses: [], blockedIds: [], buddyIds: [], wishedIds: [] })

    const me = await newGlobalVisitor()
    const targetSigId = uid('target-sig')
    const future48h = new Date(Date.now() + 48 * HOUR).toISOString()
    const nowIso = new Date().toISOString()
    const pastIso = new Date(Date.now() - 5 * MIN).toISOString()

    const payload = {
      signals: [
        // demo- 前缀被拒
        makeStoredSignal({ id: 'demo-forged-signal' }),
        // 缺字段 / 非对象
        null,
        { id: uid('bad-missing') },
        // 非 ISO 时间
        makeStoredSignal({ id: uid('bad-iso1'), createdAt: '2026-11-22' }),
        makeStoredSignal({ id: uid('bad-iso2'), expiresAt: 'tomorrow' }),
        // 未来 > 24h
        makeStoredSignal({ id: uid('bad-future-c'), createdAt: future48h, expiresAt: future48h }),
        makeStoredSignal({ id: uid('bad-future-e'), createdAt: nowIso, expiresAt: future48h }),
        // expiresAt < createdAt
        makeStoredSignal({ id: uid('bad-order'), createdAt: nowIso, expiresAt: pastIso }),
        // 非法 slice / ttl / need / 坐标
        makeStoredSignal({ id: uid('bad-slice'), slice: 'shopping' as never }),
        makeStoredSignal({ id: uid('bad-ttl'), ttlMinutes: 45 as never }),
        makeStoredSignal({ id: uid('bad-need0'), need: 0 }),
        makeStoredSignal({ id: uid('bad-need10'), need: 10 }),
        makeStoredSignal({ id: uid('bad-needf'), need: 1.5 }),
        makeStoredSignal({ id: uid('bad-lat'), lat: 91 }),
        makeStoredSignal({ id: uid('bad-lng'), lng: -181 }),
        makeStoredSignal({ id: uid('bad-nan'), lat: Number.NaN }),
        // 合法记录
        validSig,
      ],
      responses: [
        makeStoredResponse(uid('s1'), { id: 'demo-forged-resp' }),
        null,
        { id: uid('bad-r-missing') },
        makeStoredResponse(uid('s2'), { createdAt: '2026-11-22' }),
        makeStoredResponse(uid('s3'), { createdAt: future48h }),
        makeStoredResponse(uid('s4'), { status: 'unknown' as never }),
        makeStoredResponse(targetSigId, { id: validResp.id, status: 'pending' }),
      ],
      blockedIds: ['', 'x'.repeat(65), me, 'peer-b1'],
      buddyIds: [me, 'peer-b1', 'peer-buddy1'], // peer-b1 在拉黑列表里，导入时拉黑优先
      wishedIds: [me, 'peer-b1', 'peer-wish1'],
    }

    expect(restoreLocalSession(me, payload)).toBe(true)
    const once = exportLocalSession(me)
    expect(once.signals.map((s) => s.id)).toEqual([validSig.id])
    expect(once.responses.map((r) => r.id)).toEqual([validResp.id])
    expect(once.blockedIds).toEqual(['peer-b1'])
    expect(once.buddyIds).toEqual(['peer-buddy1'])
    expect(once.wishedIds).toContain('peer-wish1')
    expect(once.wishedIds).not.toContain('peer-b1')

    // 重复恢复幂等：同 id 改写 note 不覆盖已有，计数不叠加
    expect(
      restoreLocalSession(me, {
        signals: [{ ...validSig, note: '试图覆盖' }],
        responses: [{ ...validResp, status: 'accepted' }],
        blockedIds: ['peer-b1'],
        buddyIds: ['peer-buddy1'],
        wishedIds: ['peer-wish1'],
      }),
    ).toBe(true)
    const twice = exportLocalSession(me)
    expect(twice).toEqual(once)
    expect(twice.signals[0]!.note).toBe('合法信号')
    expect(twice.responses[0]!.status).toBe('pending')
  })

  it('篡改为非网格精确坐标恢复时会被 snapToGrid(·,·,200) 重新吸附，导出为 200m 不动点', async () => {
    const me = await newGlobalVisitor()
    const tampered = makeStoredSignal({ lat: PRECISE.lat, lng: PRECISE.lng })
    expect(restoreLocalSession(me, { signals: [tampered], responses: [], blockedIds: [], buddyIds: [], wishedIds: [] })).toBe(true)

    const out = exportLocalSession(me)
    expect(out.signals).toHaveLength(1)
    const expected = snapToGrid(PRECISE.lat, PRECISE.lng, 200)
    expect(out.signals[0]!.lat).toBe(expected.lat)
    expect(out.signals[0]!.lng).toBe(expected.lng)
    expect(snapToGrid(out.signals[0]!.lat, out.signals[0]!.lng, 200)).toEqual({
      lat: out.signals[0]!.lat,
      lng: out.signals[0]!.lng,
    })
  })

  it('resumeDemoPartner(visitorId)：恢复未到期无人回应本人信号与 pending 演示回应后触发演示伙伴，且 once 去重', () => {
    const t = T0
    const memStore = createMemoryStore({ now: () => t })
    const sched = fakeScheduler()
    const base: DataApi = createLocalApi(memStore)
    const api = withDemoPartner(base, { store: memStore, schedule: sched.schedule })
    const demo = generateDemoSignals({ origin: BASE, store: memStore })
    memStore.ensureVisitor({ id: 'me', name: '我', ageConfirmedAt: new Date(t).toISOString() })

    const snapped = snapToGrid(BASE.lat, BASE.lng, 200)
    const mySigId = 'restored-sig-1'
    const myRespId = 'restored-resp-1'
    const demoSignalId = demo.signalIds[0]!

    // 直接 importSession 模拟刷新后恢复（未走 api.emitSignal / api.respond）
    memStore.importSession('me', {
      signals: [
        {
          id: mySigId,
          slice: 'coffee',
          lat: snapped.lat,
          lng: snapped.lng,
          placeLabel: '楼下',
          note: '恢复的信号',
          need: 1,
          ttlMinutes: 60,
          sourcePostId: null,
          status: 'active',
          createdAt: new Date(t - MIN).toISOString(),
          expiresAt: new Date(t + 59 * MIN).toISOString(),
          endedAt: null,
        },
      ],
      responses: [
        {
          id: myRespId,
          signalId: demoSignalId,
          status: 'pending',
          createdAt: new Date(t - MIN).toISOString(),
        },
      ],
      blockedIds: [],
      buddyIds: [],
      wishedIds: [],
    })

    expect(sched.live()).toHaveLength(0)

    // 首次 resume：应为本人信号排 1 个 respond 任务，为 pending 演示回应排 1 个 accept 任务
    api.resumeDemoPartner('me')
    expect(sched.live()).toHaveLength(2)
    const delays = sched.live().map((task) => task.delay).sort((a, b) => a - b)
    expect(inRange(delays[0]!, DEMO_PARTNER_DELAYS.acceptMs)).toBe(true)
    expect(inRange(delays[1]!, DEMO_PARTNER_DELAYS.respondMs)).toBe(true)

    // 再次调用 resumeDemoPartner：once 去重，不重复排任务
    api.resumeDemoPartner('me')
    expect(sched.live()).toHaveLength(2)

    // 第一轮 flush：演示伙伴回应本人信号 + 演示发起人同意 pending 回应（并排开场白）
    sched.flush()
    const mySignalResponses = memStore.listResponses('me', mySigId)
    expect(mySignalResponses).toHaveLength(1)
    expect(mySignalResponses[0]?.responder.isDemo).toBe(true)

    const rooms = memStore.listMyMeetRooms('me')
    expect(rooms).toHaveLength(1)
    expect(rooms[0]?.signalId).toBe(demoSignalId)
    expect(sched.live()).toHaveLength(1)
    expect(inRange(sched.live()[0]!.delay, DEMO_PARTNER_DELAYS.messageMs)).toBe(true)

    // 第二轮 flush：演示发起人发出开场白
    sched.flush()
    const messages = memStore.listMeetMessages('me', rooms[0]!.id)
    expect(messages).toHaveLength(1)
    expect(messages[0]?.senderId).toBe(rooms[0]!.peer.id)
    expect(DEMO_PARTNER_OPENERS).toContain(messages[0]?.text)

    // 全部完成后再调用 resumeDemoPartner：不再排任何新任务
    api.resumeDemoPartner('me')
    expect(sched.live()).toHaveLength(0)
    api.disposeDemoPartner()
  })

  it('C-1 回归：restoreLocalSession 强制活跃信号每切片 ≤1 且总数 ≤3，不影响已结束历史信号', async () => {
    const me = await newGlobalVisitor()
    const now = Date.now()
    const coffee1 = makeStoredSignal({ slice: 'coffee', note: '咖啡1' })
    const coffee2 = makeStoredSignal({ slice: 'coffee', note: '咖啡2-重复切片' })
    const meal1 = makeStoredSignal({ slice: 'meal', note: '饭搭子1' })
    const gaming1 = makeStoredSignal({ slice: 'gaming', note: '开黑1' })
    const badminton1 = makeStoredSignal({ slice: 'badminton', note: '羽毛球4-超总上限' })
    const coffeeCollapsed = makeStoredSignal({
      slice: 'coffee',
      note: '咖啡-已结束历史',
      status: 'collapsed',
      createdAt: new Date(now - 20 * MIN).toISOString(),
      expiresAt: new Date(now + 10 * MIN).toISOString(),
      endedAt: new Date(now - 10 * MIN).toISOString(),
    })
    const freshExpired = makeStoredSignal({
      slice: 'fresh-air',
      note: '放风-已到期历史',
      status: 'expired',
      createdAt: new Date(now - 50 * MIN).toISOString(),
      expiresAt: new Date(now - 20 * MIN).toISOString(),
      endedAt: new Date(now - 20 * MIN).toISOString(),
    })

    expect(
      restoreLocalSession(me, {
        signals: [coffee1, coffee2, meal1, gaming1, badminton1, coffeeCollapsed, freshExpired],
        responses: [],
        blockedIds: [],
        buddyIds: [],
        wishedIds: [],
      }),
    ).toBe(true)

    const all = await globalApi.listMySignals(me)
    const active = all.filter((s) => s.status === 'active')
    const inactive = all.filter((s) => s.status !== 'active')

    expect(active).toHaveLength(3)
    expect(new Set(active.map((s) => s.slice)).size).toBe(active.length)
    expect(active.map((s) => s.id).sort()).toEqual([coffee1.id, meal1.id, gaming1.id].sort())
    expect(all.map((s) => s.id)).not.toContain(coffee2.id)
    expect(all.map((s) => s.id)).not.toContain(badminton1.id)
    expect(inactive.map((s) => s.id).sort()).toEqual([coffeeCollapsed.id, freshExpired.id].sort())

    // 若访客内存里已有 1 条 active 信号，再次恢复时同样合并计数：总 active 不超过 3、同切片不重复
    const me2 = await newGlobalVisitor()
    const existing = await globalApi.emitSignal(me2, {
      slice: 'coffee',
      lat: BASE.lat,
      lng: BASE.lng,
      placeLabel: '楼下',
      note: '已有咖啡',
      need: 1,
      ttlMinutes: 30,
    })
    trackGlobalSignal(existing.id)
    const dupCoffee = makeStoredSignal({ slice: 'coffee', note: '重复咖啡' })
    const s2 = makeStoredSignal({ slice: 'meal', note: '第二条' })
    const s3 = makeStoredSignal({ slice: 'gaming', note: '第三条' })
    const s4 = makeStoredSignal({ slice: 'badminton', note: '第四条超限' })

    expect(restoreLocalSession(me2, { signals: [dupCoffee, s2, s3, s4], responses: [], blockedIds: [], buddyIds: [], wishedIds: [] })).toBe(true)
    const active2 = (await globalApi.listMySignals(me2)).filter((s) => s.status === 'active')
    expect(active2).toHaveLength(3)
    expect(new Set(active2.map((s) => s.slice)).size).toBe(3)
    expect(active2.map((s) => s.id).sort()).toEqual([existing.id, s2.id, s3.id].sort())
  })

  it('C-3 回归：恢复 accepted 演示回应但无房间时，resumeDemoPartner 自动补建房间且重复调用幂等', async () => {
    const t = T0
    const memStore = createMemoryStore({ now: () => t })
    const sched = fakeScheduler()
    const base: DataApi = createLocalApi(memStore)
    const api = withDemoPartner(base, { store: memStore, schedule: sched.schedule })
    const demo = generateDemoSignals({ origin: BASE, store: memStore })
    memStore.ensureVisitor({ id: 'me', name: '我', ageConfirmedAt: new Date(t).toISOString() })

    const demoSignalId = demo.signalIds[0]!
    memStore.importSession('me', {
      signals: [],
      responses: [
        {
          id: 'restored-accepted-resp-1',
          signalId: demoSignalId,
          status: 'accepted',
          createdAt: new Date(t - MIN).toISOString(),
        },
      ],
      blockedIds: [],
      buddyIds: [],
      wishedIds: [],
    })

    // 恢复前内存里尚无房间
    expect(await api.getMeetRoom('me', demoSignalId)).toBeNull()
    expect(await api.listMyMeetRooms('me')).toEqual([])

    // 首次 resume：自动补建房间并排演示开场白
    api.resumeDemoPartner('me')
    const room1 = await api.getMeetRoom('me', demoSignalId)
    expect(room1).not.toBeNull()
    expect(room1?.signalId).toBe(demoSignalId)

    const list1 = await api.listMyMeetRooms('me')
    expect(list1).toHaveLength(1)
    expect(list1[0]?.id).toBe(room1?.id)
    expect(list1[0]?.peer.isDemo).toBe(true)
    expect(sched.live()).toHaveLength(1)
    expect(inRange(sched.live()[0]!.delay, DEMO_PARTNER_DELAYS.messageMs)).toBe(true)

    // 重复调用 resumeDemoPartner：幂等，不新建第二间房，也不重复排开场白
    api.resumeDemoPartner('me')
    const list2 = await api.listMyMeetRooms('me')
    expect(list2).toHaveLength(1)
    expect(list2[0]?.id).toBe(room1?.id)
    expect((await api.getMeetRoom('me', demoSignalId))?.id).toBe(room1?.id)
    expect(sched.live()).toHaveLength(1)

    // flush 后演示伙伴发出开场白
    sched.flush()
    const msgs = await api.listMeetMessages('me', room1!.id)
    expect(msgs).toHaveLength(1)
    expect(msgs[0]?.senderId).toBe(list1[0]!.peer.id)
    expect(DEMO_PARTNER_OPENERS).toContain(msgs[0]?.text)
    api.disposeDemoPartner()
  })
})

describe('2. 3a / 3b / 3c / M3-3 内存层遗留', () => {
  it('3a L-8：restoreLocalPostMarks / restoreLocalComments / restoreLocalPostConversions 对存在访客一律返回 true，不存在返回 false', async () => {
    const me = await newGlobalVisitor()
    const ghost = uid('ghost')

    // 存在的访客：空、全不合规、甚至非对象输入都返回 true
    expect(restoreLocalPostMarks(me, { liked: [], favorited: [], hidden: [] })).toBe(true)
    expect(restoreLocalPostMarks(me, { liked: [{ postId: '', at: 'bad' }], favorited: [null as never], hidden: [''] })).toBe(true)
    expect(restoreLocalPostMarks(me, null as never)).toBe(true)

    expect(restoreLocalComments(me, { mine: [], hidden: [] })).toBe(true)
    expect(restoreLocalComments(me, { mine: [{ id: '' } as never], hidden: [''] })).toBe(true)
    expect(restoreLocalComments(me, null as never)).toBe(true)

    expect(restoreLocalPostConversions(me, [])).toBe(true)
    expect(restoreLocalPostConversions(me, [{ postId: '', signalId: '', at: 'bad' }])).toBe(true)
    expect(restoreLocalPostConversions(me, null as never)).toBe(true)

    // 不存在的访客：即使输入合法也一律返回 false
    const nowIso = new Date().toISOString()
    expect(restoreLocalPostMarks(ghost, { liked: [{ postId: 'p1', at: nowIso }], favorited: [], hidden: ['p2'] })).toBe(false)
    expect(restoreLocalComments(ghost, { mine: [], hidden: [] })).toBe(false)
    expect(restoreLocalPostConversions(ghost, [{ postId: 'p1', signalId: 's1', at: nowIso }])).toBe(false)
  })

  it('3a L-5：exportPostMarks 的 hidden 倒序导出（最新举报在前），且导入再导出顺序保持', () => {
    const mem = createMemoryStore({ now: () => T0 })
    mem.ensureVisitor({ id: 'author', ageConfirmedAt: new Date(T0).toISOString() })
    mem.ensureVisitor({ id: 'me', ageConfirmedAt: new Date(T0).toISOString() })
    const p1 = mem.createPost('author', { text: '帖一' }).id
    const p2 = mem.createPost('author', { text: '帖二' }).id
    const p3 = mem.createPost('author', { text: '帖三' }).id

    mem.report('me', { targetType: 'post', targetId: p1, reason: '广告' })
    mem.report('me', { targetType: 'post', targetId: p2, reason: '广告' })
    mem.report('me', { targetType: 'post', targetId: p3, reason: '广告' })

    const exported = mem.exportPostMarks('me')
    expect(exported.hidden).toEqual([p3, p2, p1])

    // 逆序恢复到新访客后再导出，依然保持最新举报在前
    mem.ensureVisitor({ id: 'me2', ageConfirmedAt: new Date(T0).toISOString() })
    mem.importPostMarks('me2', exported)
    expect(mem.exportPostMarks('me2').hidden).toEqual([p3, p2, p1])
  })

  it('3a L-4：连续举报帖子满 3 人自动隐藏、删帖、prune 后 postReporters 计数准确', () => {
    const mem = createMemoryStore({ now: () => T0 })
    const mkV = (id: string) => {
      mem.ensureVisitor({ id, ageConfirmedAt: new Date(T0).toISOString() })
      return id
    }
    const author = mkV('author')
    const viewer = mkV('viewer')
    const [r1, r2, r3, r4] = [mkV('r1'), mkV('r2'), mkV('r3'), mkV('r4')]

    // 1) 连续 3 人举报自动隐藏
    expect(POST_AUTO_HIDE_REPORTS).toBe(3)
    const p1 = mem.createPost(author, { text: '将被 3 人举报' }).id
    mem.report(r1, { targetType: 'post', targetId: p1, reason: 'spam' })
    expect(mem.getPost(viewer, p1)).not.toBeNull()
    mem.report(r2, { targetType: 'post', targetId: p1, reason: 'spam' })
    expect(mem.getPost(viewer, p1)).not.toBeNull()
    mem.report(r3, { targetType: 'post', targetId: p1, reason: 'spam' })
    expect(mem.getPost(viewer, p1)).toBeNull()

    // 2) prune 删掉一位举报人后计数同步减少
    const p2 = mem.createPost(author, { text: 'prune 后减计数' }).id
    mem.report(r1, { targetType: 'post', targetId: p2, reason: 'spam' })
    mem.report(r2, { targetType: 'post', targetId: p2, reason: 'spam' })
    mem.prune({ visitorIds: [r1] }) // 剩余 1 人
    mem.report(r3, { targetType: 'post', targetId: p2, reason: 'spam' }) // 变为 2 人，未隐藏
    expect(mem.getPost(viewer, p2)).not.toBeNull()
    mem.report(r4, { targetType: 'post', targetId: p2, reason: 'spam' }) // 变为 3 人，自动隐藏
    expect(mem.getPost(viewer, p2)).toBeNull()

    // 3) deletePost 清除该帖举报计数：同 id 帖子重建后从 0 重新计数
    const p3 = mem.createPost(author, { text: '将被删除' }).id
    mem.report(r2, { targetType: 'post', targetId: p3, reason: 'spam' })
    mem.report(r3, { targetType: 'post', targetId: p3, reason: 'spam' })
    mem.deletePost(author, p3)
    mem.seed({ posts: [{ id: p3, visitorId: author, text: '同 id 重建' }] })
    mem.report(r4, { targetType: 'post', targetId: p3, reason: 'spam' }) // 若未清零会立刻变 3 隐藏
    expect(mem.getPost(viewer, p3)).not.toBeNull()
  })

  it('3b L-2：未来时间戳评论不计入当前 1 分钟 / 1 小时频控', () => {
    let t = T0
    const mem = createMemoryStore({ now: () => t })
    mem.ensureVisitor({ id: 'author', ageConfirmedAt: new Date(t).toISOString() })
    mem.ensureVisitor({ id: 'me', ageConfirmedAt: new Date(t).toISOString() })
    const postId = mem.createPost('author', { text: '测试评论频控' }).id

    // 恢复超过每小时上限（也超过每分钟上限）的未来时间戳评论（+10 分钟，推进 2 分钟后仍落在未来）
    const futureComments = Array.from({ length: COMMENT_HOURLY_LIMIT + 2 }, (_, i) => ({
      id: `future-c-${i}`,
      postId,
      parentId: null,
      replyToId: null,
      text: `未来评论 ${i}`,
      createdAt: new Date(t + 10 * MIN + i * 1000).toISOString(),
    }))
    mem.importComments('me', { mine: futureComments, hidden: [] })

    // 当前时刻仍拥有完整的 1 分钟额度（COMMENT_MINUTE_LIMIT 条都能发成功）
    for (let i = 0; i < COMMENT_MINUTE_LIMIT; i += 1) {
      expect(() => mem.createComment('me', { postId, text: `现在 ${i}` })).not.toThrow()
    }
    // 第 COMMENT_MINUTE_LIMIT + 1 条才触发每分钟频控
    expect(() => mem.createComment('me', { postId, text: '超限' })).toThrow(/评论得太勤了/)
    t += 2 * MIN
    // 过 2 分钟后（仍早于未来评论或仅统计过去 1 小时内 <= nowMs 的评论），1 小时额度也未被未来评论占满
    expect(() => mem.createComment('me', { postId, text: '两分钟后继续发' })).not.toThrow()
  })

  it('3b L-4：exportComments 跳过父评论在现存非演示帖中已不存在的孤儿回复，但保留未加载/演示帖的挂起回复', () => {
    const mem = createMemoryStore({ now: () => T0 })
    mem.ensureVisitor({ id: 'author', ageConfirmedAt: new Date(T0).toISOString() })
    mem.ensureVisitor({ id: 'me', ageConfirmedAt: new Date(T0).toISOString() })
    const realPostId = mem.createPost('author', { text: '真实帖子' }).id
    const demoPostId = 'demo-post-keep'
    mem.seed({ posts: [{ id: demoPostId, visitorId: 'author', text: '演示帖子', isDemo: true }] })
    const unloadedPostId = 'post-not-loaded-yet'

    const validParent = mem.createComment('me', { postId: realPostId, text: '一级评论' })
    const validReply = mem.createComment('me', { postId: realPostId, text: '正常回复', replyToId: validParent.id })

    // 导入 3 条父评论缺失的回复：分别落在现存非演示帖、现存演示帖、尚未加载的帖
    const ts = new Date(T0 - MIN).toISOString()
    mem.importComments('me', {
      mine: [
        { id: 'orphan-real', postId: realPostId, parentId: 'missing-parent', replyToId: 'missing-parent', text: '孤儿', createdAt: ts },
        { id: 'pending-demo', postId: demoPostId, parentId: 'demo-parent', replyToId: 'demo-parent', text: '演示挂起', createdAt: ts },
        { id: 'pending-unloaded', postId: unloadedPostId, parentId: 'later-parent', replyToId: 'later-parent', text: '未加载挂起', createdAt: ts },
      ],
      hidden: [],
    })

    const exportedIds = mem.exportComments('me').mine.map((c) => c.id)
    expect(exportedIds).not.toContain('orphan-real')
    expect(exportedIds).toContain(validParent.id)
    expect(exportedIds).toContain(validReply.id)
    expect(exportedIds).toContain('pending-demo')
    expect(exportedIds).toContain('pending-unloaded')
  })

  it('3c L-9：signalDraftFromPost 截短落在 😀\\u200D- 处时末尾不残留孤立 \\u200D', () => {
    // 37 个 'a' + '😀' (38) + '\u200D' (39) + '-' (40) + '尾' (41 → 触发截短)
    const textWithDash = `${'a'.repeat(37)}😀\u200D-尾`
    const draft1 = signalDraftFromPost({ title: null, text: textWithDash, slice: 'coffee', placeId: null })
    expect(draft1.note).toBe(`${'a'.repeat(37)}😀`)
    expect(draft1.note.endsWith('\u200D')).toBe(false)
    expect(draft1.note.endsWith('-')).toBe(false)

    // 截短恰好落在 😀\u200D 处（38 个 'a' + '😀' + '\u200D' + '尾'）
    const textDirectZwj = `${'a'.repeat(38)}😀\u200D尾`
    const draft2 = signalDraftFromPost({ title: null, text: textDirectZwj, slice: 'coffee', placeId: null })
    expect(draft2.note).toBe(`${'a'.repeat(38)}😀`)
    expect(draft2.note.endsWith('\u200D')).toBe(false)
  })
})

describe('3. 站点侧加固（M3-6、M2-3、M3-5）', () => {
  const app = application as SiteApplication

  it('M3-6 低-1：outOfChina 对首尔/大阪/新加坡/曼谷/河内返回 true（searchPlaces 直接吸附 100m 不做 GCJ 反算），对国内城市返回 false', async () => {
    const overseas: Array<[string, number, number]> = [
      ['首尔', 37.5665, 126.978],
      ['大阪', 34.6937, 135.5023],
      ['新加坡', 1.3521, 103.8198],
      ['曼谷', 13.7563, 100.5018],
      ['河内', 21.0285, 105.8542],
    ]
    for (const [city, lat, lng] of overseas) {
      expect(outOfChina(lat, lng), `${city} 应判为境外`).toBe(true)
    }

    const domestic: Array<[string, number, number]> = [
      ['北京', 39.9042, 116.4074],
      ['上海', 31.2304, 121.4737],
      ['广州', 23.1291, 113.2644],
      ['深圳', 22.5431, 114.0579],
      ['成都', 30.5728, 104.0668],
      ['拉萨', 29.65, 91.1],
      ['台北', 25.033, 121.5654],
    ]
    for (const [city, lat, lng] of domestic) {
      expect(outOfChina(lat, lng), `${city} 应判为境内`).toBe(false)
    }

    // 验证 /api/places/search 对境外坐标原样吸附 100m，不做 GCJ 反算
    const pois = overseas.map(([city, lat, lng], idx) => ({
      id: `ov-${idx}`,
      name: city,
      address: `${city}中心`,
      pname: [],
      cityname: city,
      adname: [],
      location: `${lng},${lat}`,
    }))
    const fakeFetch = (async (input: unknown) => {
      const url = new URL(String(input))
      if (url.pathname === '/v3/place/text') {
        return new Response(JSON.stringify({ status: '1', info: 'OK', infocode: '10000', pois }), { status: 200 })
      }
      return new Response('{}', { status: 200 })
    }) as unknown as typeof fetch

    const h = createSiteHarness({ application: app, fetch: fakeFetch, amapKey: 'fake-key-for-m41b' })
    const { identity } = await h.newVisitor()
    const res = await h.raw('POST', '/api/places/search', { identity, body: { q: '境外' } })
    expect(res.status).toBe(200)
    const { items } = (await res.json()) as { items: Array<{ name: string; lat: number; lng: number }> }
    expect(items).toHaveLength(overseas.length)
    for (let i = 0; i < overseas.length; i += 1) {
      const [city, lat, lng] = overseas[i]!
      const expected = snapToGrid(lat, lng, 100)
      expect(items[i], `${city} 应原样吸附 100m`).toMatchObject({ name: city, lat: expected.lat, lng: expected.lng })
    }
  })

  it('M2-3 claim() 异常防护：origin 桶（keepOnOver: true）复核读库抛错时不撤销刚写入的行；emit 桶则正常撤销', async () => {
    const h = createSiteHarness({ application: app })
    const { identity } = await h.newVisitor()

    // 预热 ip_salt 进程缓存（用非内置地点触发一次正常的 origin 记录）
    const warm = await h.raw('POST', '/api/signals/nearby', {
      identity,
      body: { slice: 'coffee', lat: 10.5, lng: 100.5, radius: 500 },
    })
    expect(warm.status).toBe(200)
    expect(h.fake.dump('rate_events').filter((r) => r.bucket === 'origin')).toHaveLength(1)

    // 换一个非内置地点：
    // 调用序：1 visitors.select(auth)、2 rate_events.select(预检)、3 rate_events.insert(claim 写入)、
    // 4 rate_events.delete(清过期)、5 rate_events.select(claim 复核读库 → 注入失败)
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      h.fake.afterCall(3, () => {
        h.fake.failWhen({ table: 'rate_events', op: 'select' }, { code: 'XX000', message: 'recheck read failed' })
      })
      const failedOrigin = await h.raw('POST', '/api/signals/nearby', {
        identity,
        body: { slice: 'coffee', lat: 10.6, lng: 100.6, radius: 500 },
      })
      expect(failedOrigin.status).toBe(500)
    } finally {
      errSpy.mockRestore()
    }
    // 关键断言：刚写入的 origin 行保留在库里（从 1 变 2），未被 release() 撤销
    expect(h.fake.dump('rate_events').filter((r) => r.bucket === 'origin')).toHaveLength(2)

    // 对照：普通桶（emit，keepOnOver: false）在复核读库抛错时刚写入的行会被撤销
    const h2 = createSiteHarness({ application: app })
    const v2 = await h2.newVisitor()
    const errSpy2 = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      // emit 路径调用序：1 auth(visitors.select)、2 预检(rate_events.select)、3 claim(rate_events.insert)
      const emitBody = { slice: 'coffee', lat: BASE.lat, lng: BASE.lng, placeLabel: '楼下', note: '一起', need: 1, ttlMinutes: 30 }
      h2.fake.afterCall(3, () => {
        h2.fake.failWhen({ table: 'rate_events', op: 'select' }, { code: 'XX000', message: 'emit recheck failed' })
      })
      const failedEmit = await h2.raw('POST', '/api/signals', { identity: v2.identity, body: emitBody })
      expect(failedEmit.status).toBe(500)
    } finally {
      errSpy2.mockRestore()
    }
    expect(h2.fake.dump('rate_events').filter((r) => r.bucket === 'emit')).toHaveLength(0)
  })

  it('M3-5 房间查库并行化：roomSnapshot 与 sendMessage 在正常与拉黑场景下行为完全不变', async () => {
    const h = createSiteHarness({ application: app })
    const host = await h.newVisitor()
    const guest = await h.newVisitor()

    const sigRes = await h.raw('POST', '/api/signals', {
      identity: host.identity,
      body: { slice: 'coffee', lat: BASE.lat, lng: BASE.lng, placeLabel: '一楼', note: '喝杯咖啡', need: 1, ttlMinutes: 60 },
    })
    expect(sigRes.status).toBe(201)
    const sig = (await sigRes.json()) as { id: string }

    const respRes = await h.raw('POST', `/api/signals/${sig.id}/responses`, { identity: guest.identity, body: {} })
    expect(respRes.status).toBe(201)
    const resp = (await respRes.json()) as { id: string }

    const accRes = await h.raw('POST', `/api/responses/${resp.id}/accept`, { identity: host.identity, body: {} })
    expect(accRes.status).toBe(200)
    const room = (await accRes.json()) as { id: string }

    // 正常读取房间快照
    const snap1 = await h.raw('GET', `/api/rooms/${room.id}`, { identity: host.identity })
    expect(snap1.status).toBe(200)
    const body1 = (await snap1.json()) as { room: { id: string; met: boolean; peer: { id: string } }; messages: unknown[] }
    expect(body1.room.id).toBe(room.id)
    expect(body1.room.peer.id).toBe(guest.visitor.id)
    expect(body1.room.met).toBe(false)
    expect(body1.messages).toEqual([])

    // 双方正常发消息
    const msg1 = await h.raw('POST', `/api/rooms/${room.id}/messages`, { identity: host.identity, body: { text: '我到门口了' } })
    expect(msg1.status).toBe(201)
    const msg2 = await h.raw('POST', `/api/rooms/${room.id}/messages`, { identity: guest.identity, body: { text: '马上下来' } })
    expect(msg2.status).toBe(201)

    const snap2 = await h.raw('GET', `/api/rooms/${room.id}`, { identity: guest.identity })
    expect(snap2.status).toBe(200)
    const body2 = (await snap2.json()) as { room: { met: boolean }; messages: Array<{ text: string }> }
    expect(body2.room.met).toBe(true)
    expect(body2.messages.map((m) => m.text)).toEqual(['我到门口了', '马上下来'])

    const msgCountBeforeBlock = h.fake.dump('room_messages').length
    expect(msgCountBeforeBlock).toBe(2)

    // 拉黑后：roomSnapshot 双方一律 404，sendMessage 双方一律 403 且不写入新消息
    const blk = await h.raw('POST', '/api/blocks', { identity: host.identity, body: { targetVisitorId: guest.visitor.id } })
    expect(blk.status).toBe(201)

    for (const who of [host.identity, guest.identity]) {
      const blockedSnap = await h.raw('GET', `/api/rooms/${room.id}`, { identity: who })
      expect(blockedSnap.status).toBe(404)
      expect((await blockedSnap.json()).error.code).toBe('not_found')

      const blockedSend = await h.raw('POST', `/api/rooms/${room.id}/messages`, { identity: who, body: { text: '发不出去' } })
      expect(blockedSend.status).toBe(403)
      expect((await blockedSend.json()).error).toMatchObject({ code: 'forbidden', reason: '双方已拉黑，无法继续发消息' })
    }
    expect(h.fake.dump('room_messages')).toHaveLength(msgCountBeforeBlock)
  })
})
