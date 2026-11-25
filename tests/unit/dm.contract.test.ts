/**
 * V1.1-3 文字私信与消息请求梯度契约单测（DATA.md §35.1–§35.4）：
 * 覆盖正式账号准入、梯度规则、频控、隐私策略、忽略/删除/举报/拉黑/注销清理、
 * 未读口径、分页游标、同毫秒删/读边界、本机持久化校验与脏数据剔除、零坐标零凭证守卫及 site.ts 降级。
 */
import { describe, expect, it } from 'vitest'

import {
  ACCOUNT_DELETION_COOLING_MS,
  DM_CONVERSATIONS_LIMIT_MAX,
  DM_CONVERSATIONS_PAGE_SIZE,
  DM_MESSAGES_LIMIT_MAX,
  DM_MESSAGES_PAGE_SIZE,
  DM_NORMAL_RATE_MAX,
  DM_NORMAL_RATE_WINDOW_MS,
  DM_REQUEST_DAILY_PEERS_MAX,
  DM_REQUEST_TEXT_MAX,
  DM_REQUEST_WINDOW_MS,
  DM_TEXT_MAX,
  DataError,
  REPORT_REASON_MAX,
  STORED_DM_CONVERSATIONS_MAX,
  STORED_DM_MESSAGES_PER_CONV_MAX,
  createLocalApi,
  createMemoryStore,
  createSiteApi,
  exportLocalDirectMessages,
  normalizeDmText,
  restoreLocalDirectMessages,
  store as globalStore,
  type AccountView,
  type DataStore,
  type DirectConversationView,
  type DirectMessageView,
  type MemoryStoreAccounts,
  type MemoryStoreDirectMessages,
  type MemoryStorePrune,
  type StoredDirectConversation,
  type StoredDmState,
  type ViewsContainNoCoordinates,
  type ViewsContainNoRawCredentials,
} from '@/data'
import { newId } from '@/lib/id'

const T0 = Date.UTC(2026, 10, 25, 10, 0, 0)
const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR
const ORIGIN = { lat: 31.2304, lng: 121.4737 }

type FullStore = DataStore & MemoryStorePrune & MemoryStoreAccounts & MemoryStoreDirectMessages

const _coordGuard: ViewsContainNoCoordinates = true
const _credGuard: ViewsContainNoRawCredentials = true
void _coordGuard
void _credGuard

function makeEnv(startMs = T0) {
  let t = startMs
  const store = createMemoryStore({ now: () => t }) as FullStore
  const advance = (ms: number) => {
    t += ms
  }
  const isoNow = () => new Date(t).toISOString()
  let phoneSeq = 0
  let guestSeq = 0

  function makeGuest(name?: string) {
    return store.ensureVisitor({
      id: `g${++guestSeq}-${newId().slice(0, 8)}`,
      name,
      ageConfirmedAt: isoNow(),
    })
  }

  function makeFormal(name?: string): AccountView {
    const guest = makeGuest(name)
    const phone = `139${String(1000_0000 + ++phoneSeq).slice(-8)}`
    const sent = store.sendAuthCode({
      visitorId: guest.id,
      provider: 'phone',
      identifier: phone,
      purpose: 'upgrade',
    })
    return store.upgradeGuestAccount(guest.id, {
      provider: 'phone',
      identifier: phone,
      code: sent.demoCode!,
      nickname: name,
    })
  }

  function makeMutual(aId: string, bId: string): void {
    store.followUser(aId, bId)
    store.followUser(bId, aId)
  }

  function makeBuddies(aId: string, bId: string): void {
    const sig = store.emitSignal(aId, {
      slice: 'coffee',
      lat: ORIGIN.lat,
      lng: ORIGIN.lng,
      placeLabel: '楼下咖啡店',
      note: '喝一杯',
      need: 1,
      ttlMinutes: 30,
    })
    const resp = store.respond(bId, sig.id)
    const room = store.accept(aId, resp.id)
    store.sendMeetMessage(aId, room.id, '到了吗')
    store.sendMeetMessage(bId, room.id, '刚到门口')
    store.wishBuddy(aId, room.id)
    const state = store.wishBuddy(bId, room.id)
    expect(state.isBuddy).toBe(true)
    store.collapseSignal(aId, sig.id)
  }

  function startDeletion(acc: AccountView): AccountView {
    const identity = acc.identities[0]!
    const sent = store.sendAuthCode({
      visitorId: acc.id,
      provider: identity.provider,
      identityId: identity.id,
      purpose: 'delete_account',
    })
    return store.requestAccountDeletion(acc.id, {
      identityId: identity.id,
      code: sent.demoCode!,
    })
  }

  return { store, now: () => t, advance, isoNow, makeGuest, makeFormal, makeMutual, makeBuddies, startDeletion }
}

function errOf(fn: () => unknown): DataError {
  try {
    fn()
  } catch (err) {
    expect(err).toBeInstanceOf(DataError)
    return err as DataError
  }
  throw new Error('预期抛出 DataError')
}

async function asyncErrOf(promise: Promise<unknown>): Promise<DataError> {
  try {
    await promise
  } catch (err) {
    expect(err).toBeInstanceOf(DataError)
    return err as DataError
  }
  throw new Error('预期 reject DataError')
}

function keysDeep(value: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(value)) value.forEach((v) => keysDeep(v, out))
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      out.add(k)
      keysDeep(v, out)
    }
  }
  return out
}

const COORD_KEYS = [
  'lat',
  'lng',
  'latGrid',
  'lngGrid',
  'latitude',
  'longitude',
  'lon',
  'coords',
  'coordinate',
  'coordinates',
  'origin',
  'distance',
  'distanceBand',
  'placeLabel',
]
const CREDENTIAL_KEYS = ['phone', 'email', 'identifierHash', 'password', 'token', 'secret', 'demoCode', 'code']

describe('1. 常量与文本规整（DATA §35.1–§35.2）', () => {
  it('契约常量与 normalizeDmText 行为（保留换行、剥离零宽字符、按码点计数、纯表情胶水判空）', () => {
    expect(DM_REQUEST_TEXT_MAX).toBe(200)
    expect(DM_TEXT_MAX).toBe(500)
    expect(DM_REQUEST_DAILY_PEERS_MAX).toBe(20)
    expect(DM_REQUEST_WINDOW_MS).toBe(DAY)
    expect(DM_NORMAL_RATE_MAX).toBe(20)
    expect(DM_NORMAL_RATE_WINDOW_MS).toBe(MIN)
    expect(DM_CONVERSATIONS_PAGE_SIZE).toBe(30)
    expect(DM_CONVERSATIONS_LIMIT_MAX).toBe(100)
    expect(DM_MESSAGES_PAGE_SIZE).toBe(50)
    expect(DM_MESSAGES_LIMIT_MAX).toBe(100)
    expect(STORED_DM_CONVERSATIONS_MAX).toBe(200)
    expect(STORED_DM_MESSAGES_PER_CONV_MAX).toBe(200)

    expect(normalizeDmText('  第一行\u200B\n第二行  ')).toEqual({ text: '第一行\n第二行', length: 7 })
    expect(normalizeDmText('😀😀')).toEqual({ text: '😀😀', length: 2 })
    expect(normalizeDmText('\u200B\uFEFF')).toEqual({ text: '', length: 0 })
    expect(normalizeDmText('\u200D\uFE0F')).toEqual({ text: '', length: 0 })
    expect(normalizeDmText(null)).toEqual({ text: '', length: 0 })
  })
})

describe('2. 正式账号准入与 getDirectPeerState / sendDirectMessage 一致性', () => {
  it('未登记访客调用 DM 接口均抛 unauthorized；非法 targetVisitorId 抛 invalid_input', () => {
    const { store, makeFormal } = makeEnv()
    const a = makeFormal('甲')
    expect(errOf(() => store.getDirectPeerState('ghost', a.id)).code).toBe('unauthorized')
    expect(errOf(() => store.listDirectConversations('ghost', 'inbox')).code).toBe('unauthorized')
    expect(errOf(() => store.getDirectConversation('ghost', 'c1')).code).toBe('unauthorized')
    expect(errOf(() => store.listDirectMessages('ghost', 'c1')).code).toBe('unauthorized')
    expect(errOf(() => store.sendDirectMessage('ghost', a.id, 'hi')).code).toBe('unauthorized')
    expect(errOf(() => store.markDirectConversationRead('ghost', 'c1')).code).toBe('unauthorized')
    expect(errOf(() => store.ignoreDirectRequest('ghost', 'c1')).code).toBe('unauthorized')
    expect(errOf(() => store.deleteDirectConversation('ghost', 'c1')).code).toBe('unauthorized')
    expect(errOf(() => store.getDmUnread('ghost')).code).toBe('unauthorized')
    expect(errOf(() => store.getDmRequestPolicy('ghost')).code).toBe('unauthorized')
    expect(errOf(() => store.setDmRequestPolicy('ghost', 'none')).code).toBe('unauthorized')

    expect(errOf(() => store.getDirectPeerState(a.id, '')).code).toBe('invalid_input')
    expect(errOf(() => store.sendDirectMessage(a.id, '   ', 'hi')).code).toBe('invalid_input')
    expect(errOf(() => store.sendDirectMessage(a.id, null as unknown as string, 'hi')).code).toBe('invalid_input')
  })

  it('游客发 / 游客收 / 演示用户 / 不存在 / 自己发自己 与状态接口严格一致', () => {
    const { store, makeGuest, makeFormal } = makeEnv()
    const guest = makeGuest('游客')
    const formalA = makeFormal('甲')
    const formalB = makeFormal('乙')
    store.seed({ visitors: [{ id: 'demo-dm-peer', name: '演示伙伴', isDemo: true } as never] })

    // 游客发信：guest_self
    const selfGuestState = store.getDirectPeerState(guest.id, formalA.id)
    expect(selfGuestState).toMatchObject({ mode: 'guest_self', maxLength: 0, conversation: null })
    expect(selfGuestState.peer?.id).toBe(formalA.id)
    expect(errOf(() => store.sendDirectMessage(guest.id, formalA.id, '你好')).code).toBe('forbidden')
    expect(store.listDirectConversations(guest.id, 'inbox')).toEqual({ items: [], nextCursor: null })
    expect(store.listDirectConversations(guest.id, 'requests')).toEqual({ items: [], nextCursor: null })
    expect(store.getDmUnread(guest.id)).toEqual({ normal: 0, requests: 0 })
    expect(errOf(() => store.setDmRequestPolicy(guest.id, 'none')).code).toBe('forbidden')

    // 游客收信：guest_peer
    const peerGuestState = store.getDirectPeerState(formalA.id, guest.id)
    expect(peerGuestState).toMatchObject({ mode: 'guest_peer', maxLength: 0, conversation: null })
    expect(peerGuestState.peer?.id).toBe(guest.id)
    expect(errOf(() => store.sendDirectMessage(formalA.id, guest.id, '你好')).code).toBe('forbidden')

    // 演示用户作目标：unavailable / not_found；演示用户作发件人：forbidden
    expect(store.getDirectPeerState(formalA.id, 'demo-dm-peer')).toMatchObject({
      peer: null,
      conversation: null,
      mode: 'unavailable',
      maxLength: 0,
    })
    expect(errOf(() => store.sendDirectMessage(formalA.id, 'demo-dm-peer', '你好')).code).toBe('not_found')
    expect(store.getDirectPeerState('demo-dm-peer', formalA.id).mode).toBe('guest_self')
    expect(errOf(() => store.sendDirectMessage('demo-dm-peer', formalA.id, '你好')).code).toBe('forbidden')

    // 目标不存在
    expect(store.getDirectPeerState(formalA.id, 'missing-user')).toMatchObject({
      peer: null,
      mode: 'unavailable',
      maxLength: 0,
    })
    expect(errOf(() => store.sendDirectMessage(formalA.id, 'missing-user', '你好')).code).toBe('not_found')

    // 自己发自己
    expect(store.getDirectPeerState(formalA.id, formalA.id)).toMatchObject({
      peer: null,
      conversation: null,
      mode: 'unavailable',
      maxLength: 0,
      reason: '不能给自己发私信',
    })
    expect(errOf(() => store.sendDirectMessage(formalA.id, formalA.id, '你好'))).toMatchObject({
      code: 'forbidden',
      reason: '不能给自己发私信',
    })

    // 正常正式账号互为陌生人：mode === 'request', maxLength === 200
    expect(store.getDirectPeerState(formalA.id, formalB.id)).toMatchObject({
      mode: 'request',
      maxLength: DM_REQUEST_TEXT_MAX,
      reason: null,
      conversation: null,
    })
  })

  it('注销冷静期双方均不可发收私信；撤销注销后恢复可用', () => {
    const { store, makeFormal, startDeletion } = makeEnv()
    const a = makeFormal('甲')
    const b = makeFormal('乙')
    const sent = store.sendDirectMessage(a.id, b.id, '你好，约杯咖啡吗')

    // b 进入注销冷静期
    startDeletion(b)
    expect(store.getDirectPeerState(a.id, b.id)).toMatchObject({ peer: null, conversation: null, mode: 'unavailable', maxLength: 0 })
    expect(errOf(() => store.sendDirectMessage(a.id, b.id, '在吗')).code).toBe('not_found')
    expect(store.getDirectConversation(a.id, sent.conversation.id)).toBeNull()
    expect(store.getDmUnread(a.id)).toEqual({ normal: 0, requests: 0 })

    // b 自己在冷静期内：不可发、不可读列表、不可改隐私策略
    expect(store.getDirectPeerState(b.id, a.id)).toMatchObject({ mode: 'unavailable', maxLength: 0, conversation: null })
    expect(errOf(() => store.sendDirectMessage(b.id, a.id, '回信')).code).toBe('forbidden')
    expect(errOf(() => store.setDmRequestPolicy(b.id, 'none')).code).toBe('forbidden')
    expect(store.listDirectConversations(b.id, 'requests').items).toEqual([])
    expect(store.getDmUnread(b.id)).toEqual({ normal: 0, requests: 0 })

    // 撤销注销：原有会话与未读完整恢复
    store.cancelAccountDeletion(b.id)
    expect(store.getDirectPeerState(b.id, a.id)).toMatchObject({ mode: 'normal', maxLength: DM_TEXT_MAX })
    expect(store.getDmUnread(b.id)).toEqual({ normal: 0, requests: 1 })
    expect(store.getDirectConversation(a.id, sent.conversation.id)?.id).toBe(sent.conversation.id)
  })
})

describe('3. 消息请求梯度、内容校验与永久升档（DATA §35.2）', () => {
  it('陌生人 / 单向关注：仅可发 1 条 <=200 字纯文字请求，第 2 条抛 conflict', () => {
    const { store, makeFormal } = makeEnv()
    const a = makeFormal('甲')
    const b = makeFormal('乙')
    // 单向关注仍然受 1 条限制
    store.followUser(a.id, b.id)
    expect(store.getDirectPeerState(a.id, b.id)).toMatchObject({ mode: 'request', maxLength: DM_REQUEST_TEXT_MAX })

    // 校验失败不占位、不建会话
    expect(errOf(() => store.sendDirectMessage(a.id, b.id, '  \n\u200B  ')).code).toBe('invalid_input')
    expect(errOf(() => store.sendDirectMessage(a.id, b.id, '字'.repeat(DM_REQUEST_TEXT_MAX + 1))).code).toBe('invalid_input')
    expect(errOf(() => store.sendDirectMessage(a.id, b.id, '来赌\u200B博吗')).code).toBe('invalid_input')
    expect(errOf(() => store.sendDirectMessage(a.id, b.id, '加我微信 alice_01')).code).toBe('invalid_input')
    expect(errOf(() => store.sendDirectMessage(a.id, b.id, '点 https://example.com 看详情')).code).toBe('invalid_input')
    expect(errOf(() => store.sendDirectMessage(a.id, b.id, '电话 13812345678')).code).toBe('invalid_input')
    expect(store.listDirectConversations(a.id, 'inbox').items).toEqual([])
    expect(store.listDirectConversations(b.id, 'requests').items).toEqual([])

    // 恰好 200 字（含换行）成功发出
    const exact200 = `${'啊'.repeat(100)}\n${'哦'.repeat(99)}`
    const res = store.sendDirectMessage(a.id, b.id, exact200)
    expect(res.conversation.status).toBe('request')
    expect(res.conversation.requestInitiatorId).toBe(a.id)
    expect(res.message.isRequest).toBe(true)
    expect(res.message.text).toBe(exact200)

    // 第 2 条无论内容均被拒 conflict
    expect(store.getDirectPeerState(a.id, b.id)).toMatchObject({
      mode: 'pending_sent',
      maxLength: 0,
      reason: '对方回复后才能继续发送',
    })
    expect(errOf(() => store.sendDirectMessage(a.id, b.id, '再补一句'))).toMatchObject({
      code: 'conflict',
      reason: '对方回复后才能继续发送',
    })
    expect(errOf(() => store.sendDirectMessage(a.id, b.id, '字'.repeat(300))).code).toBe('conflict')

    // 仅收件人单向关注发件人（非互关）同样受 1 条纯文字请求限制
    const c = makeFormal('丙')
    store.followUser(c.id, a.id)
    expect(store.getDirectPeerState(a.id, c.id)).toMatchObject({ mode: 'request', maxLength: DM_REQUEST_TEXT_MAX })
    expect(errOf(() => store.sendDirectMessage(a.id, c.id, 'https://example.com')).code).toBe('invalid_input')
    expect(store.sendDirectMessage(a.id, c.id, '单向关注请求1').message.isRequest).toBe(true)
    expect(errOf(() => store.sendDirectMessage(a.id, c.id, '单向关注请求2')).code).toBe('conflict')
  })

  it('收件人回复 1 条永久升为 normal：可发 <=500 字且不拦链接/联系方式；取关不回退', () => {
    const { store, advance, makeFormal } = makeEnv()
    const a = makeFormal('甲')
    const b = makeFormal('乙')
    store.followUser(a.id, b.id)

    const req = store.sendDirectMessage(a.id, b.id, '下午一起去喝咖啡吗')
    expect(store.getDirectPeerState(b.id, a.id)).toMatchObject({ mode: 'normal', maxLength: DM_TEXT_MAX })

    advance(1000)
    // 收件人回复 >200 字且含链接/手机号/微信，应放行且升为 normal
    const longReplyWithLink = `${'可以的呀，我们在地铁口见面，'.repeat(15)}详情看 https://example.com 或加微信 abc_123，电话 13812345678`
    expect([...longReplyWithLink].length).toBeGreaterThan(DM_REQUEST_TEXT_MAX)
    expect([...longReplyWithLink].length).toBeLessThanOrEqual(DM_TEXT_MAX)

    const rep = store.sendDirectMessage(b.id, a.id, longReplyWithLink)
    expect(rep.conversation.status).toBe('normal')
    expect(rep.message.isRequest).toBe(false)
    expect(store.listDirectConversations(b.id, 'requests').items).toEqual([])
    expect(store.listDirectConversations(b.id, 'inbox').items.map((c) => c.id)).toEqual([req.conversation.id])

    // 之后甲也可自由发 >200 字且带链接；>500 字与敏感词仍拦截
    advance(1000)
    const next = store.sendDirectMessage(a.id, b.id, `好的，位置发你 https://a.com ${'哈'.repeat(250)}`)
    expect(next.conversation.status).toBe('normal')
    expect(next.message.isRequest).toBe(false)
    expect(errOf(() => store.sendDirectMessage(a.id, b.id, '字'.repeat(DM_TEXT_MAX + 1))).code).toBe('invalid_input')
    expect(errOf(() => store.sendDirectMessage(a.id, b.id, '有代开发票需要吗')).code).toBe('invalid_input')

    // 取关后永久保持 normal 不回退
    store.unfollowUser(a.id, b.id)
    expect(store.getDirectPeerState(a.id, b.id)).toMatchObject({ mode: 'normal', maxLength: DM_TEXT_MAX })
    expect(store.sendDirectMessage(a.id, b.id, '取关也还能正常发消息').conversation.status).toBe('normal')
  })

  it('互关与搭子直接 normal 畅聊（含从请求态自动升档，解除关系后不回退）', () => {
    const { store, makeFormal, makeMutual, makeBuddies } = makeEnv()
    const a = makeFormal('甲')
    const b = makeFormal('乙')
    const c = makeFormal('丙')
    const d = makeFormal('丁')

    // 互关直接 normal（无视 policy = 'none'）
    store.setDmRequestPolicy(b.id, 'none')
    makeMutual(a.id, b.id)
    expect(store.getDirectPeerState(a.id, b.id)).toMatchObject({ mode: 'normal', maxLength: DM_TEXT_MAX })
    const m1 = store.sendDirectMessage(a.id, b.id, `互关直接聊 https://example.com ${'喝'.repeat(220)}`)
    expect(m1.conversation.status).toBe('normal')
    expect(m1.message.isRequest).toBe(false)
    // 取关后已有 normal 会话不回退
    store.unfollowUser(a.id, b.id)
    expect(store.sendDirectMessage(a.id, b.id, '取关后继续发').conversation.status).toBe('normal')

    // 搭子直接 normal（无视 policy = 'none'）
    store.setDmRequestPolicy(c.id, 'none')
    makeBuddies(a.id, c.id)
    expect(store.getDirectPeerState(a.id, c.id)).toMatchObject({ mode: 'normal', maxLength: DM_TEXT_MAX })
    const m2 = store.sendDirectMessage(a.id, c.id, '搭子直接发 13812345678')
    expect(m2.conversation.status).toBe('normal')
    // 解除搭子后已建立的 normal 不回退
    store.removeBuddy(a.id, c.id)
    expect(store.getDirectPeerState(a.id, c.id).mode).toBe('normal')

    // 请求态自动升档：先发 1 条请求（且被忽略），后互关 -> 自动升为 normal
    const req = store.sendDirectMessage(a.id, d.id, '先发一条请求')
    store.ignoreDirectRequest(d.id, req.conversation.id)
    expect(store.getDirectPeerState(a.id, d.id).mode).toBe('pending_sent')
    makeMutual(a.id, d.id)
    expect(store.getDirectPeerState(a.id, d.id)).toMatchObject({ mode: 'normal', maxLength: DM_TEXT_MAX })
    const afterFollow = store.sendDirectMessage(a.id, d.id, '互关后自动升档再发')
    expect(afterFollow.conversation.status).toBe('normal')
    expect(store.listDirectConversations(d.id, 'inbox').items.some((x) => x.id === req.conversation.id)).toBe(true)

    // 请求态成为搭子也自动升档
    const e = makeFormal('戊')
    const req2 = store.sendDirectMessage(a.id, e.id, '请求中')
    expect(store.getDirectPeerState(a.id, e.id).mode).toBe('pending_sent')
    makeBuddies(a.id, e.id)
    expect(store.getDirectConversation(a.id, req2.conversation.id)?.status).toBe('normal')
    expect(store.getDirectPeerState(a.id, e.id).mode).toBe('normal')
  })
})

describe('4. 频控与隐私策略（DATA §35.2）', () => {
  it('24h 向 20 个不同陌生人发请求上限；失败请求不占额，满 24h 恢复，互关不受限', () => {
    const { store, advance, makeFormal, makeMutual } = makeEnv()
    const sender = makeFormal('群发测试')
    const peers = Array.from({ length: DM_REQUEST_DAILY_PEERS_MAX + 2 }, (_, i) => makeFormal(`陌生${i}`))

    // 先触发 1 次失败请求（含链接），确认不计入配额
    expect(errOf(() => store.sendDirectMessage(sender.id, peers[0]!.id, 'https://bad.com')).code).toBe('invalid_input')

    for (let i = 0; i < DM_REQUEST_DAILY_PEERS_MAX; i += 1) {
      advance(1000)
      expect(store.sendDirectMessage(sender.id, peers[i]!.id, `你好 ${i}`).message.isRequest).toBe(true)
    }

    // 第 21 个陌生人触发 24h 上限
    const err = errOf(() => store.sendDirectMessage(sender.id, peers[DM_REQUEST_DAILY_PEERS_MAX]!.id, '第21个'))
    expect(err.code).toBe('rate_limited')
    expect(err.reason).toContain('明天再试')

    // 但互关好友首次发正常私信不受陌生人请求配额影响
    const friend = makeFormal('互关友')
    makeMutual(sender.id, friend.id)
    expect(store.sendDirectMessage(sender.id, friend.id, '互关照发').conversation.status).toBe('normal')

    // 推过 24h 滑动窗口后恢复
    advance(DM_REQUEST_WINDOW_MS + 1)
    expect(store.sendDirectMessage(sender.id, peers[DM_REQUEST_DAILY_PEERS_MAX]!.id, '次日第21个').message.isRequest).toBe(true)
  })

  it('normal 每分钟 20 条上限（跨会话统计发件人维度），满 60 秒恢复', () => {
    const { store, advance, makeFormal, makeMutual } = makeEnv()
    const a = makeFormal('甲')
    const b = makeFormal('乙')
    const c = makeFormal('丙')
    makeMutual(a.id, b.id)
    makeMutual(a.id, c.id)

    for (let i = 0; i < DM_NORMAL_RATE_MAX; i += 1) {
      advance(500)
      const target = i % 2 === 0 ? b.id : c.id
      store.sendDirectMessage(a.id, target, `消息 ${i}`)
    }
    const err = errOf(() => store.sendDirectMessage(a.id, b.id, '第21条'))
    expect(err.code).toBe('rate_limited')
    expect(err.reason).toContain('太频繁')

    // 刚过第 1 条的 60s 窗口即恢复 1 条额度
    advance(DM_NORMAL_RATE_WINDOW_MS - DM_NORMAL_RATE_MAX * 500 + 1000)
    expect(store.sendDirectMessage(a.id, b.id, '恢复后第一条').message.text).toBe('恢复后第一条')
  })

  it('dmRequestPolicy 三档（everyone / following / none）对陌生人与互关/搭子的判定', () => {
    const { store, makeFormal, makeMutual, makeBuddies, makeGuest } = makeEnv()
    const target = makeFormal('收件人')
    const stranger = makeFormal('陌生人')
    const followedByTarget = makeFormal('被关注者')
    const mutual = makeFormal('互关者')
    const buddy = makeFormal('搭子')
    const guest = makeGuest('游客')

    expect(store.getDmRequestPolicy(target.id)).toBe('everyone')
    expect(errOf(() => store.setDmRequestPolicy(target.id, 'vip' as never)).code).toBe('invalid_input')
    expect(errOf(() => store.setDmRequestPolicy(guest.id, 'none')).code).toBe('forbidden')

    store.followUser(target.id, followedByTarget.id)
    makeMutual(target.id, mutual.id)
    makeBuddies(target.id, buddy.id)

    // 1. following：仅收件人关注了发件人可发请求，纯陌生人或仅单向关注 target 均被拒
    expect(store.setDmRequestPolicy(target.id, 'following')).toBe('following')
    expect(store.getDmRequestPolicy(target.id)).toBe('following')
    store.followUser(stranger.id, target.id) // stranger 关注 target，但 target 没关注 stranger
    expect(store.getDirectPeerState(stranger.id, target.id)).toMatchObject({
      mode: 'blocked_by_policy',
      maxLength: 0,
      reason: '对方仅接收关注的人发来的消息请求',
    })
    expect(errOf(() => store.sendDirectMessage(stranger.id, target.id, '你好')).code).toBe('forbidden')
    expect(store.getDirectPeerState(followedByTarget.id, target.id)).toMatchObject({ mode: 'request', maxLength: 200 })

    // 2. none：连单向被关注者也拦截，但互关与搭子放行
    expect(store.setDmRequestPolicy(target.id, 'none')).toBe('none')
    expect(store.getDirectPeerState(followedByTarget.id, target.id)).toMatchObject({
      mode: 'blocked_by_policy',
      maxLength: 0,
      reason: '对方已关闭消息请求',
    })
    expect(errOf(() => store.sendDirectMessage(followedByTarget.id, target.id, '你好')).code).toBe('forbidden')
    expect(store.getDirectPeerState(mutual.id, target.id)).toMatchObject({ mode: 'normal', maxLength: 500 })
    expect(store.getDirectPeerState(buddy.id, target.id)).toMatchObject({ mode: 'normal', maxLength: 500 })
    expect(store.sendDirectMessage(mutual.id, target.id, '互关不受限').conversation.status).toBe('normal')
    expect(store.sendDirectMessage(buddy.id, target.id, '搭子不受限').conversation.status).toBe('normal')

    // 3. 切回 everyone 后恢复
    expect(store.setDmRequestPolicy(target.id, 'everyone')).toBe('everyone')
    expect(store.getDirectPeerState(stranger.id, target.id).mode).toBe('request')
    expect(store.sendDirectMessage(stranger.id, target.id, '终于能发了').conversation.status).toBe('request')
  })
})

describe('5. 忽略、删除、举报、拉黑与账号清理（DATA §35.3）', () => {
  it('忽略消息请求：对发件人静默且仍锁 1 条，收件人可回复破冰；权限与幂等校验', () => {
    const { store, advance, makeFormal } = makeEnv()
    const a = makeFormal('甲')
    const b = makeFormal('乙')
    const c = makeFormal('丙')

    const req = store.sendDirectMessage(a.id, b.id, '能认识一下吗')
    const convId = req.conversation.id
    expect(store.getDmUnread(b.id)).toEqual({ normal: 0, requests: 1 })

    // 非法调用：第三方 not_found，发件人自己 conflict
    expect(errOf(() => store.ignoreDirectRequest(c.id, convId)).code).toBe('not_found')
    expect(errOf(() => store.ignoreDirectRequest(a.id, convId)).code).toBe('conflict')

    // 收件人忽略（幂等）
    store.ignoreDirectRequest(b.id, convId)
    store.ignoreDirectRequest(b.id, convId)
    expect(store.listDirectConversations(b.id, 'requests').items).toEqual([])
    expect(store.getDmUnread(b.id)).toEqual({ normal: 0, requests: 0 })

    // 发件人视角完全静默，且依然被锁在 pending_sent
    expect(store.listDirectConversations(a.id, 'inbox').items.map((x) => x.id)).toEqual([convId])
    expect(store.getDirectPeerState(a.id, b.id).mode).toBe('pending_sent')
    expect(errOf(() => store.sendDirectMessage(a.id, b.id, '没回我吗')).code).toBe('conflict')

    // 若收件人之后进入会话主动回复 1 条：清除忽略态并升为 normal
    advance(1000)
    const reply = store.sendDirectMessage(b.id, a.id, '刚才没看，现在有空了')
    expect(reply.conversation.status).toBe('normal')
    expect(store.listDirectConversations(b.id, 'inbox').items.map((x) => x.id)).toEqual([convId])
    expect(store.getDirectPeerState(a.id, b.id).mode).toBe('normal')
    // normal 会话不可忽略
    expect(errOf(() => store.ignoreDirectRequest(b.id, convId)).code).toBe('conflict')
  })

  it('删除待回复请求：发件人删除不重置 1 条锁；收件人删除锁定防重发', () => {
    const { store, makeFormal } = makeEnv()
    const a = makeFormal('甲')
    const b = makeFormal('乙')
    const c = makeFormal('丙')

    // 发件人删除自己的请求：只隐藏自己列表，1 条锁保留
    const req1 = store.sendDirectMessage(a.id, b.id, '请求1')
    store.deleteDirectConversation(a.id, req1.conversation.id)
    store.deleteDirectConversation(a.id, req1.conversation.id) // 幂等
    expect(store.listDirectConversations(a.id, 'inbox').items).toEqual([])
    expect(store.getDirectConversation(a.id, req1.conversation.id)).toBeNull()
    expect(store.listDirectMessages(a.id, req1.conversation.id).items).toEqual([])
    expect(store.getDirectPeerState(a.id, b.id)).toMatchObject({ mode: 'pending_sent', maxLength: 0, conversation: null })
    expect(errOf(() => store.sendDirectMessage(a.id, b.id, '绕过重发')).code).toBe('conflict')
    // 收件人依然能看到
    expect(store.listDirectConversations(b.id, 'requests').items.map((x) => x.id)).toEqual([req1.conversation.id])

    // 收件人删除待回复请求：未读清零、收件人侧隐藏且防重发
    const req2 = store.sendDirectMessage(a.id, c.id, '请求2')
    expect(store.getDmUnread(c.id)).toEqual({ normal: 0, requests: 1 })
    store.deleteDirectConversation(c.id, req2.conversation.id)
    expect(store.getDmUnread(c.id)).toEqual({ normal: 0, requests: 0 })
    expect(store.listDirectConversations(c.id, 'requests').items).toEqual([])
    expect(errOf(() => store.sendDirectMessage(a.id, c.id, '再次发送')).code).toBe('conflict')
  })

  it('normal 会话单向清空历史：对方不受影响，对方再发后重新出现且仅见删除后消息', () => {
    const { store, advance, makeFormal, makeMutual } = makeEnv()
    const a = makeFormal('甲')
    const b = makeFormal('乙')
    makeMutual(a.id, b.id)

    const m1 = store.sendDirectMessage(a.id, b.id, '旧消息1')
    advance(1000)
    const m2 = store.sendDirectMessage(b.id, a.id, '旧消息2')
    const convId = m1.conversation.id

    advance(1000)
    store.deleteDirectConversation(a.id, convId)
    expect(store.listDirectConversations(a.id, 'inbox').items).toEqual([])
    expect(store.getDirectConversation(a.id, convId)).toBeNull()
    expect(store.listDirectMessages(a.id, convId).items).toEqual([])
    expect(store.getDmUnread(a.id)).toEqual({ normal: 0, requests: 0 })
    expect(store.getDirectPeerState(a.id, b.id)).toMatchObject({ mode: 'normal', conversation: null })

    // 乙侧完全不受影响
    expect(store.listDirectMessages(b.id, convId).items.map((m) => m.id)).toEqual([m1.message.id, m2.message.id])

    // 乙再发新消息：甲列表恢复且只看见 m3
    advance(1000)
    const m3 = store.sendDirectMessage(b.id, a.id, '新消息3')
    const restoredConv = store.getDirectConversation(a.id, convId)!
    expect(restoredConv).not.toBeNull()
    expect(restoredConv.unreadCount).toBe(1)
    expect(restoredConv.lastMessage?.id).toBe(m3.message.id)
    expect(store.listDirectMessages(a.id, convId).items.map((m) => m.id)).toEqual([m3.message.id])
    expect(store.listDirectConversations(a.id, 'inbox').items.map((c) => c.id)).toEqual([convId])
  })

  it('report(dm_message)：权限校验、幂等与禁止自举报', () => {
    const { store, advance, makeFormal, makeMutual } = makeEnv()
    const a = makeFormal('甲')
    const b = makeFormal('乙')
    const outsider = makeFormal('路人')
    makeMutual(a.id, b.id)

    const m1 = store.sendDirectMessage(a.id, b.id, '消息一')
    advance(1000)
    const m2 = store.sendDirectMessage(b.id, a.id, '消息二')

    // 自举报禁止
    expect(errOf(() => store.report(a.id, { targetType: 'dm_message', targetId: m1.message.id, reason: '自举' }))).toMatchObject({
      code: 'forbidden',
      reason: '不能举报自己',
    })
    // 非会话参与者 not_found
    expect(errOf(() => store.report(outsider.id, { targetType: 'dm_message', targetId: m1.message.id, reason: '越权' })).code).toBe(
      'not_found',
    )
    // 理由超长校验
    expect(errOf(() => store.report(b.id, { targetType: 'dm_message', targetId: m1.message.id, reason: '字'.repeat(REPORT_REASON_MAX + 1) })).code).toBe(
      'invalid_input',
    )

    // 乙举报甲的消息成功且幂等
    const r1 = store.report(b.id, { targetType: 'dm_message', targetId: m1.message.id, reason: '骚扰' })
    const r2 = store.report(b.id, { targetType: 'dm_message', targetId: m1.message.id, reason: '重复理由' })
    expect(r1.targetType).toBe('dm_message')
    expect(r1.targetId).toBe(m1.message.id)
    expect(r2).toEqual(r1)

    // 删除该消息对自己的可见性后不可举报
    advance(1000)
    store.deleteDirectConversation(a.id, m1.conversation.id)
    expect(errOf(() => store.report(a.id, { targetType: 'dm_message', targetId: m2.message.id, reason: '删后举报' })).code).toBe('not_found')
  })

  it('block 双向彻底清空；purgeDeletedAccount / prune / mergeGuestIntoAccount 清理完整', () => {
    const { store, advance, makeFormal, makeGuest, makeMutual, startDeletion } = makeEnv()
    const a = makeFormal('甲')
    const b = makeFormal('乙')
    makeMutual(a.id, b.id)
    const sent = store.sendDirectMessage(a.id, b.id, '互相拉黑前')
    expect(store.getDmUnread(b.id)).toEqual({ normal: 1, requests: 0 })

    // 拉黑后双向彻底清除
    store.block(b.id, a.id)
    expect(store.listDirectConversations(a.id, 'inbox').items).toEqual([])
    expect(store.listDirectConversations(b.id, 'inbox').items).toEqual([])
    expect(store.getDirectConversation(a.id, sent.conversation.id)).toBeNull()
    expect(store.getDirectConversation(b.id, sent.conversation.id)).toBeNull()
    expect(errOf(() => store.listDirectMessages(a.id, sent.conversation.id)).code).toBe('not_found')
    expect(store.getDmUnread(a.id)).toEqual({ normal: 0, requests: 0 })
    expect(store.getDmUnread(b.id)).toEqual({ normal: 0, requests: 0 })
    expect(store.getDirectPeerState(a.id, b.id).mode).toBe('unavailable')
    expect(errOf(() => store.report(b.id, { targetType: 'dm_message', targetId: sent.message.id, reason: '晚了' })).code).toBe('not_found')
    expect(store.exportDirectMessages().conversations).toEqual([])

    // 注销期满清理：会话、dm_message 举报、policies 一并清除
    const c = makeFormal('注销者')
    const d = makeFormal('同伴')
    store.setDmRequestPolicy(c.id, 'none')
    makeMutual(c.id, d.id)
    const dmToPurge = store.sendDirectMessage(c.id, d.id, '注销前发言')
    store.report(d.id, { targetType: 'dm_message', targetId: dmToPurge.message.id, reason: '举报' })
    startDeletion(c)
    advance(ACCOUNT_DELETION_COOLING_MS + 1000)
    // 触发惰性结算
    expect(store.getAccount(c.id)).toBeNull()
    expect(store.listDirectConversations(d.id, 'inbox').items).toEqual([])
    expect(store.getDmUnread(d.id)).toEqual({ normal: 0, requests: 0 })
    expect(store.exportDirectMessages().policies[c.id]).toBeUndefined()
    expect(store.exportDirectMessages().conversations).toEqual([])

    // prune 不误伤正式账号私信，但可清理非正式访客残留
    const e = makeFormal('保留账号')
    makeMutual(d.id, e.id)
    const kept = store.sendDirectMessage(d.id, e.id, '保留消息')
    store.seed({ visitors: [{ id: 'demo-dm-temp', name: '演示', isDemo: true } as never] })
    store.prune({ visitorIds: ['demo-dm-temp', d.id, e.id] })
    expect(store.getDirectConversation(e.id, kept.conversation.id)?.id).toBe(kept.conversation.id)

    // mergeGuestIntoAccount：安全清理游客侧残留，且若游客拉黑过目标账号的某位好友，合并后一并删除该段私信
    const phone = '13988889999'
    const existing = makeGuest('旧游客')
    const up = store.sendAuthCode({ visitorId: existing.id, provider: 'phone', identifier: phone, purpose: 'upgrade' })
    const targetAcc = store.upgradeGuestAccount(existing.id, { provider: 'phone', identifier: phone, code: up.demoCode! })
    const peerBlockedByGuest = makeFormal('被游客拉黑者')
    const peerSafe = makeFormal('安全好友')
    makeMutual(targetAcc.id, peerBlockedByGuest.id)
    makeMutual(targetAcc.id, peerSafe.id)
    const dmBlocked = store.sendDirectMessage(targetAcc.id, peerBlockedByGuest.id, '即将被拉黑清空')
    const dmSafe = store.sendDirectMessage(targetAcc.id, peerSafe.id, '合并后保留')

    const guest = makeGuest('新游客')
    store.block(guest.id, peerBlockedByGuest.id)
    const login = store.sendAuthCode({ provider: 'phone', identifier: phone, purpose: 'login_or_register' })
    store.authenticateWithCode({
      guestVisitorId: guest.id,
      mergeGuestData: true,
      provider: 'phone',
      identifier: phone,
      code: login.demoCode!,
    })
    expect(store.getDirectConversation(targetAcc.id, dmBlocked.conversation.id)).toBeNull()
    expect(store.getDirectConversation(targetAcc.id, dmSafe.conversation.id)?.id).toBe(dmSafe.conversation.id)
    expect(store.getDmUnread(targetAcc.id)).toEqual({ normal: 0, requests: 0 })
  })
})

describe('6. 未读口径、分页游标与同毫秒删/读边界（DATA §35.4）', () => {
  it('未读口径：normal 与 requests 独立计数，markDirectConversationRead 精确清零单会话', () => {
    const { store, advance, makeFormal, makeMutual } = makeEnv()
    const me = makeFormal('我')
    const friend = makeFormal('好友')
    const stranger1 = makeFormal('陌生1')
    const stranger2 = makeFormal('陌生2')
    makeMutual(me.id, friend.id)

    const cNormal = store.sendDirectMessage(friend.id, me.id, '好友1').conversation.id
    advance(1000)
    store.sendDirectMessage(friend.id, me.id, '好友2')
    advance(1000)
    // 我自己发的请求不计入我未读，但计入对方 requests
    store.sendDirectMessage(me.id, stranger1.id, '我发给陌生1')
    advance(1000)
    const cReq = store.sendDirectMessage(stranger2.id, me.id, '陌生2发给我').conversation.id

    expect(store.getDmUnread(me.id)).toEqual({ normal: 2, requests: 1 })
    expect(store.getDmUnread(stranger1.id)).toEqual({ normal: 0, requests: 1 })

    // 标已读普通会话，requests 不变
    const afterReadNormal = store.markDirectConversationRead(me.id, cNormal)
    expect(afterReadNormal).toEqual({ normal: 0, requests: 1 })
    expect(store.getDirectConversation(me.id, cNormal)?.unreadCount).toBe(0)

    // 标已读请求会话
    expect(store.markDirectConversationRead(me.id, cReq)).toEqual({ normal: 0, requests: 0 })
    // 不可见 / 不存在抛 not_found
    expect(errOf(() => store.markDirectConversationRead(me.id, 'no-such-conv')).code).toBe('not_found')
  })

  it('会话列表与消息列表分页游标（含同毫秒并列、升序消息向前翻页、上限裁剪与非法参数）', () => {
    const { store, advance, makeFormal, makeMutual } = makeEnv()
    const me = makeFormal('我')
    const peers = Array.from({ length: DM_CONVERSATIONS_PAGE_SIZE + 5 }, (_, i) => makeFormal(`友${i}`))
    for (let i = 0; i < peers.length; i += 1) {
      if (i > 0 && i % 15 === 0) advance(DM_NORMAL_RATE_WINDOW_MS + 1000)
      else if (i % 3 === 0) advance(1000) // 故意制造同毫秒 updatedAt 并列
      makeMutual(me.id, peers[i]!.id)
      store.sendDirectMessage(me.id, peers[i]!.id, `会话${i}`)
    }

    const firstConvPage = store.listDirectConversations(me.id, 'inbox')
    expect(firstConvPage.items).toHaveLength(DM_CONVERSATIONS_PAGE_SIZE)
    expect(firstConvPage.nextCursor).not.toBeNull()
    const allConvs: DirectConversationView[] = [...firstConvPage.items]
    let convCursor = firstConvPage.nextCursor
    while (convCursor) {
      const page = store.listDirectConversations(me.id, 'inbox', { cursor: convCursor })
      allConvs.push(...page.items)
      convCursor = page.nextCursor
    }
    expect(allConvs).toHaveLength(peers.length)
    expect(new Set(allConvs.map((c) => c.id)).size).toBe(peers.length)
    for (let i = 1; i < allConvs.length; i += 1) {
      const prev = allConvs[i - 1]!
      const curr = allConvs[i]!
      expect(prev.updatedAt > curr.updatedAt || (prev.updatedAt === curr.updatedAt && prev.id < curr.id)).toBe(true)
    }

    // limit 上限与非法参数
    expect(store.listDirectConversations(me.id, 'inbox', { limit: DM_CONVERSATIONS_LIMIT_MAX + 50 }).items.length).toBe(peers.length)
    expect(errOf(() => store.listDirectConversations(me.id, 'bad' as never)).code).toBe('invalid_input')
    expect(errOf(() => store.listDirectConversations(me.id, 'inbox', { limit: 0 })).code).toBe('invalid_input')
    expect(errOf(() => store.listDirectConversations(me.id, 'inbox', { cursor: '!!bad' })).code).toBe('invalid_input')

    // 消息列表分页（时间升序返回最近一页，nextCursor 向前翻更早一页，绕过每分钟 20 条频控分批发送）
    advance(DM_NORMAL_RATE_WINDOW_MS + 1000)
    const partner = peers[0]!
    const convId = store.getDirectPeerState(me.id, partner.id).conversation!.id
    const totalMsgs = DM_MESSAGES_PAGE_SIZE + 8 // 加上初始 1 条共 59 条
    const sentIds: string[] = [store.listDirectMessages(me.id, convId).items[0]!.id]
    for (let i = 0; i < totalMsgs; i += 1) {
      if (i > 0 && i % 15 === 0) advance(DM_NORMAL_RATE_WINDOW_MS + 1000)
      if (i % 5 !== 0) advance(100) // 保留部分同毫秒连续消息
      const res = store.sendDirectMessage(i % 2 === 0 ? partner.id : me.id, i % 2 === 0 ? me.id : partner.id, `第${i}条`)
      sentIds.push(res.message.id)
    }

    const latestPage = store.listDirectMessages(me.id, convId)
    expect(latestPage.items).toHaveLength(DM_MESSAGES_PAGE_SIZE)
    expect(latestPage.nextCursor).not.toBeNull()
    const earlierPage = store.listDirectMessages(me.id, convId, { cursor: latestPage.nextCursor! })
    expect(earlierPage.nextCursor).toBeNull()
    const timeline: DirectMessageView[] = [...earlierPage.items, ...latestPage.items]
    expect(timeline.map((m) => m.id)).toEqual(sentIds)
    expect(store.listDirectMessages(me.id, convId, { limit: DM_MESSAGES_LIMIT_MAX + 20 }).items.length).toBe(sentIds.length)
    expect(errOf(() => store.listDirectMessages(me.id, convId, { limit: -1 })).code).toBe('invalid_input')
  })

  it('同毫秒删/读边界（seq 守卫）：同毫秒标已读后对方再发算未读；同毫秒删除后对方再发可见', () => {
    const { store, makeFormal, makeMutual } = makeEnv()
    const a = makeFormal('甲')
    const b = makeFormal('乙')
    makeMutual(a.id, b.id)

    // 同毫秒标已读后再发
    const m1 = store.sendDirectMessage(a.id, b.id, '同毫秒1')
    const convId = m1.conversation.id
    expect(store.markDirectConversationRead(b.id, convId)).toEqual({ normal: 0, requests: 0 })
    const m2 = store.sendDirectMessage(a.id, b.id, '同毫秒2')
    expect(m2.message.createdAt).toBe(m1.message.createdAt)
    expect(store.getDmUnread(b.id)).toEqual({ normal: 1, requests: 0 })
    expect(store.getDirectConversation(b.id, convId)?.unreadCount).toBe(1)

    // 同毫秒删除后再发：只见 m3，不见 m1/m2
    store.deleteDirectConversation(b.id, convId)
    expect(store.listDirectMessages(b.id, convId).items).toEqual([])
    const m3 = store.sendDirectMessage(a.id, b.id, '同毫秒3')
    expect(m3.message.createdAt).toBe(m1.message.createdAt)
    expect(store.listDirectMessages(b.id, convId).items.map((m) => m.id)).toEqual([m3.message.id])
    expect(store.getDmUnread(b.id)).toEqual({ normal: 1, requests: 0 })
  })
})

describe('7. 本机持久化校验、脏数据剔除、零坐标零凭证守卫与 site 降级（DATA §35.4）', () => {
  it('exportLocalDirectMessages / restoreLocalDirectMessages 往返一致且逐条剔除脏数据', () => {
    const uid = () => `dm-${newId().slice(0, 8)}`
    const nowIso = new Date().toISOString()
    const makeGlobalFormal = (name: string) => {
      const g = globalStore.ensureVisitor({ id: uid(), name, ageConfirmedAt: nowIso })
      const phone = `137${String(Math.floor(1000_0000 + Math.random() * 8999_9999))}`
      const sent = globalStore.sendAuthCode({ visitorId: g.id, provider: 'phone', identifier: phone, purpose: 'upgrade' })
      return globalStore.upgradeGuestAccount(g.id, { provider: 'phone', identifier: phone, code: sent.demoCode! })
    }

    const a = makeGlobalFormal('持久化甲')
    const b = makeGlobalFormal('持久化乙')
    const blockedPeer = makeGlobalFormal('已拉黑丙')
    const [pairA, pairB] = a.id < b.id ? [a.id, b.id] : [b.id, a.id]
    const [blkA, blkB] = a.id < blockedPeer.id ? [a.id, blockedPeer.id] : [blockedPeer.id, a.id]
    globalStore.block(a.id, blockedPeer.id)

    expect(restoreLocalDirectMessages(null)).toBe(0)
    expect(restoreLocalDirectMessages([])).toBe(0)

    const validConvId = uid()
    const validMsgId = uid()
    const futureIso = new Date(Date.now() + 2 * DAY).toISOString()
    const raw: StoredDmState = {
      policies: {
        [a.id]: 'following',
        [b.id]: 'invalid-policy' as never,
        'demo-fake': 'none',
        'nonexistent-user': 'none',
      },
      conversations: [
        // 合法会话
        {
          id: validConvId,
          aId: pairA,
          bId: pairB,
          status: 'request',
          requestInitiatorId: pairA,
          ignoredByRecipientAt: null,
          deletedBeforeA: null,
          deletedBeforeB: null,
          readAtA: nowIso,
          readAtB: null,
          createdAt: nowIso,
          updatedAt: nowIso,
          messages: [{ id: validMsgId, senderId: pairA, text: '  你好\u200B  ', createdAt: nowIso, isRequest: true }],
        },
        // 脏数据 1：aId >= bId
        {
          id: uid(),
          aId: pairB,
          bId: pairA,
          status: 'normal',
          requestInitiatorId: null,
          ignoredByRecipientAt: null,
          deletedBeforeA: null,
          deletedBeforeB: null,
          readAtA: null,
          readAtB: null,
          createdAt: nowIso,
          updatedAt: nowIso,
          messages: [{ id: uid(), senderId: pairA, text: '逆序', createdAt: nowIso, isRequest: false }],
        },
        // 脏数据 2：demo- 前缀 id
        {
          id: `demo-${uid()}`,
          aId: pairA,
          bId: pairB,
          status: 'normal',
          requestInitiatorId: null,
          ignoredByRecipientAt: null,
          deletedBeforeA: null,
          deletedBeforeB: null,
          readAtA: null,
          readAtB: null,
          createdAt: nowIso,
          updatedAt: nowIso,
          messages: [{ id: uid(), senderId: pairA, text: '假demo', createdAt: nowIso, isRequest: false }],
        },
        // 脏数据 3：已拉黑双方
        {
          id: uid(),
          aId: blkA,
          bId: blkB,
          status: 'normal',
          requestInitiatorId: null,
          ignoredByRecipientAt: null,
          deletedBeforeA: null,
          deletedBeforeB: null,
          readAtA: null,
          readAtB: null,
          createdAt: nowIso,
          updatedAt: nowIso,
          messages: [{ id: uid(), senderId: blkA, text: '拉黑', createdAt: nowIso, isRequest: false }],
        },
        // 脏数据 4：未来时间 + 超长消息 + 请求态含接收方消息
        {
          id: uid(),
          aId: pairA,
          bId: pairB,
          status: 'request',
          requestInitiatorId: pairA,
          ignoredByRecipientAt: null,
          deletedBeforeA: null,
          deletedBeforeB: null,
          readAtA: null,
          readAtB: null,
          createdAt: futureIso,
          updatedAt: futureIso,
          messages: [{ id: uid(), senderId: pairB, text: '字'.repeat(300), createdAt: futureIso, isRequest: true }],
        },
      ],
    }

    const imported = restoreLocalDirectMessages(raw)
    expect(imported).toBe(1)
    expect(globalStore.getDmRequestPolicy(a.id)).toBe('following')
    expect(globalStore.getDmRequestPolicy(b.id)).toBe('everyone')

    const exported = exportLocalDirectMessages()
    const found = exported.conversations.find((c) => c.id === validConvId)
    expect(found).toBeDefined()
    expect(found!.messages.map((m) => m.text)).toEqual(['你好'])
    expect(exported.policies[a.id]).toBe('following')
    expect(exported.policies['demo-fake']).toBeUndefined()

    // 部分消息非法时仅保留合法消息；request 态多条消息仅保留最后 1 条
    const c = makeGlobalFormal('局部清洗丙')
    const [acA, acB] = a.id < c.id ? [a.id, c.id] : [c.id, a.id]
    const partialConvId = uid()
    const tEarlier = new Date(Date.now() - 5000).toISOString()
    const tLater = new Date(Date.now() - 1000).toISOString()
    const partialImported = restoreLocalDirectMessages({
      conversations: [
        {
          id: partialConvId,
          aId: acA,
          bId: acB,
          status: 'request',
          requestInitiatorId: acA,
          ignoredByRecipientAt: null,
          deletedBeforeA: null,
          deletedBeforeB: null,
          readAtA: null,
          readAtB: null,
          createdAt: tEarlier,
          updatedAt: tLater,
          messages: [
            { id: uid(), senderId: acA, text: '第一条旧请求', createdAt: tEarlier, isRequest: true },
            { id: uid(), senderId: acA, text: '', createdAt: tEarlier, isRequest: true }, // 空消息剔除
            { id: uid(), senderId: acA, text: '最后保留请求', createdAt: tLater, isRequest: true },
          ],
        },
      ],
      policies: {},
    })
    expect(partialImported).toBe(1)
    const partialExported = exportLocalDirectMessages().conversations.find((x) => x.id === partialConvId)!
    expect(partialExported.messages.map((m) => m.text)).toEqual(['最后保留请求'])

    // 清理全局 store 中的测试会话，避免影响其他用例
    globalStore.block(a.id, b.id)
    globalStore.block(a.id, c.id)
    expect(exportLocalDirectMessages().conversations.some((x) => x.id === validConvId || x.id === partialConvId)).toBe(false)
  })

  it('store.importDirectMessages 上限裁剪、重复配对剔除与互关自动升档', () => {
    const { store, advance, makeFormal, makeMutual } = makeEnv()
    const hub = makeFormal('中心')
    const peers = Array.from({ length: STORED_DM_CONVERSATIONS_MAX + 5 }, (_, i) => makeFormal(`P${i}`))
    makeMutual(hub.id, peers[0]!.id)

    const convs: StoredDirectConversation[] = peers.map((peer, idx) => {
      const [aId, bId] = hub.id < peer.id ? [hub.id, peer.id] : [peer.id, hub.id]
      advance(10)
      const ts = new Date(T0 + idx * 10).toISOString()
      const msgs =
        idx === 1
          ? Array.from({ length: STORED_DM_MESSAGES_PER_CONV_MAX + 15 }, (_, mi) => ({
              id: `m-${idx}-${mi}`,
              senderId: aId,
              text: `条${mi}`,
              createdAt: new Date(T0 + idx * 10 + mi).toISOString(),
              isRequest: false,
            }))
          : [{ id: `m-${idx}`, senderId: aId, text: '首条', createdAt: ts, isRequest: idx === 0 }]
      return {
        id: `conv-${idx}`,
        aId,
        bId,
        status: idx === 0 ? 'request' : 'normal',
        requestInitiatorId: idx === 0 ? aId : null,
        ignoredByRecipientAt: idx === 0 ? ts : null,
        deletedBeforeA: null,
        deletedBeforeB: null,
        readAtA: null,
        readAtB: null,
        createdAt: ts,
        updatedAt: msgs[msgs.length - 1]!.createdAt,
        messages: msgs,
      }
    })
    // 故意混入重复 pair（应被丢弃），并保证 idx=0 互关会话与 idx=1 超长消息会话不被排在最旧而被裁掉
    const newestTs = new Date(T0 + 5000).toISOString()
    convs[0]!.updatedAt = newestTs
    convs[1]!.updatedAt = newestTs
    convs.push({ ...convs[2]!, id: 'dup-pair-conv' })

    const count = store.importDirectMessages({ conversations: convs, policies: {} })
    expect(count).toBe(STORED_DM_CONVERSATIONS_MAX)
    const exported = store.exportDirectMessages()
    expect(exported.conversations).toHaveLength(STORED_DM_CONVERSATIONS_MAX)
    expect(exported.conversations.some((c) => c.id === 'dup-pair-conv')).toBe(false)
    // 互关的 request 会话导入后自动升为 normal 且清空 ignoredByRecipientAt
    const c0 = exported.conversations.find((c) => c.id === 'conv-0')!
    expect(c0.status).toBe('normal')
    expect(c0.ignoredByRecipientAt).toBeNull()
    // 单会话消息数裁剪至 STORED_DM_MESSAGES_PER_CONV_MAX
    const c1 = exported.conversations.find((c) => c.id === 'conv-1')!
    expect(c1.messages).toHaveLength(STORED_DM_MESSAGES_PER_CONV_MAX)
  })

  it('零坐标与零凭证断言：所有私信视图与导出均不含坐标键、高精度数字与敏感凭证键', () => {
    const { store, makeFormal, makeMutual } = makeEnv()
    const a = makeFormal('甲')
    const b = makeFormal('乙')
    makeMutual(a.id, b.id)
    const sent = store.sendDirectMessage(a.id, b.id, '一起喝咖啡')
    const rep = store.report(b.id, { targetType: 'dm_message', targetId: sent.message.id, reason: '测试' })
    const payload = {
      peerState: store.getDirectPeerState(a.id, b.id),
      convs: store.listDirectConversations(b.id, 'inbox'),
      conv: store.getDirectConversation(b.id, sent.conversation.id),
      msgs: store.listDirectMessages(b.id, sent.conversation.id),
      sent,
      unread: store.getDmUnread(b.id),
      rep,
      exported: store.exportDirectMessages(),
    }
    const keys = keysDeep(payload)
    for (const k of [...COORD_KEYS, ...CREDENTIAL_KEYS]) {
      expect(keys.has(k), `禁止字段 ${k}`).toBe(false)
    }
    expect(JSON.stringify(payload)).not.toMatch(/-?\d{1,3}\.\d{4,}/)
  })

  it('site.ts 降级空实现与写方法 not_implemented（绝不发起网络请求）', async () => {
    const { store, makeFormal } = makeEnv()
    const a = makeFormal('站点甲')
    const b = makeFormal('站点乙')
    let fetchCalls = 0
    const api = createSiteApi({
      getKey: () => 'fake-key',
      getVisitorId: () => a.id,
      demo: createLocalApi(store),
      fetch: (async () => {
        fetchCalls += 1
        return new Response('{}', { status: 500 })
      }) as typeof fetch,
    })

    expect(await api.getDirectPeerState(a.id, b.id)).toEqual({
      peer: null,
      conversation: null,
      mode: 'unavailable',
      maxLength: 0,
      reason: '当前站点模式暂不支持私信',
    })
    expect(await api.listDirectConversations(a.id, 'inbox')).toEqual({ items: [], nextCursor: null })
    expect(await api.getDirectConversation(a.id, 'c1')).toBeNull()
    expect(await api.listDirectMessages(a.id, 'c1')).toEqual({ items: [], nextCursor: null })
    expect(await api.markDirectConversationRead(a.id, 'c1')).toEqual({ normal: 0, requests: 0 })
    expect(await api.getDmUnread(a.id)).toEqual({ normal: 0, requests: 0 })
    expect(await api.getDmRequestPolicy(a.id)).toBe('everyone')

    expect((await asyncErrOf(api.sendDirectMessage(a.id, b.id, '你好'))).code).toBe('not_implemented')
    expect((await asyncErrOf(api.ignoreDirectRequest(a.id, 'c1'))).code).toBe('not_implemented')
    expect((await asyncErrOf(api.deleteDirectConversation(a.id, 'c1'))).code).toBe('not_implemented')
    expect((await asyncErrOf(api.setDmRequestPolicy(a.id, 'none'))).code).toBe('not_implemented')
    expect((await asyncErrOf(api.report(a.id, { targetType: 'dm_message', targetId: 'm1', reason: '骚扰' }))).code).toBe(
      'not_implemented',
    )
    expect(fetchCalls).toBe(0)
  })
})
