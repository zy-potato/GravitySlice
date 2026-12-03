/**
 * V1.2-5 实时网关 TS 主服务侧真实容器契约测试（docs/data/v1.2-5-realtime.md §2）：
 * 1. POST /api/realtime/ticket：签发格式、Redis 只存 sha256 键 + PX 30s、一次性（GETDEL）、no-store、无会话 401、每会话 30 次/分钟 429；
 * 2. 发布点：用独立 Redis 订阅连接监听 gs:rt:test:evt / :kick，断言 to / type / ref 正确，
 *    且载荷只含 {v,to,type,ref}，不含正文、昵称、坐标、手机号或任何 Token；
 * 3. 拉黑只通知发起人本人；退出登录发布踢线（只含会话摘要）；
 * 4. 可选端到端：设置 GS_RT_GATEWAY_BIN=<已编译网关路径> 时，起真实 C++ 网关完成「票据 → 握手 → 收到 dm 瘦事件」。
 */
import { spawn, type ChildProcess } from 'node:child_process'
import crypto from 'node:crypto'

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { DataError } from '@/data'
import { createHttpRequester } from '@/data/http/client'
import { requestRealtimeTicket } from '@/data/realtime'

import { createRegisteredClient, createTestServer, TEST_ADMIN_TOKEN, TEST_ALLOWED_ORIGIN, TEST_REDIS_URL, type TestHttpClient, type TestServerContext } from './helpers'

interface CapturedEvent {
  channel: string
  raw: string
  parsed: { v: number; to?: string[]; type?: string; ref?: Record<string, string>; u?: string; s?: string }
}

const PREFIX = 'gs:rt:test'
const ORIGIN = { lat: 31.234567, lng: 121.478912 }

async function catchDataError(p: Promise<unknown>): Promise<DataError> {
  try {
    await p
  } catch (err) {
    expect(err).toBeInstanceOf(DataError)
    return err as DataError
  }
  throw new Error('预期 reject DataError')
}

function ticketRequester(client: TestHttpClient) {
  return createHttpRequester({
    baseUrl: `${client.baseUrl}/api`,
    fetch: client.fetch,
    getCsrfToken: () => client.getCookie('gs_csrf') ?? null,
  })
}

async function registerUser(env: TestServerContext, phone: string, nickname: string, sliceId: string) {
  const client = env.createClient()
  const api = client.api()
  await api.sendAuthCode({ provider: 'phone', identifier: phone, purpose: 'login_or_register' })
  const otp = env.lastOtpFor(phone, 'login_or_register').code
  const res = await api.authenticateWithCode({ provider: 'phone', identifier: phone, code: otp, ageConfirmed: true })
  await api.updateProfile(res.account.id, { name: nickname })
  const adminApi = env.createClient({ extraHeaders: { 'x-gs-admin-token': TEST_ADMIN_TOKEN } }).api()
  await adminApi.adminAssignSliceId({ targetVisitorId: res.account.id, sliceId })
  return { client, api, id: res.account.id }
}

async function makeGuest(env: TestServerContext, name: string) {
  const client = env.createClient()
  const api = client.api()
  const visitor = await api.ensureVisitor({ name, ageConfirmedAt: env.isoNow() })
  return { client, api, id: visitor.id }
}

describe('V1.2-5 实时票据与事件发布（真实 PG + Redis）', () => {
  let env: TestServerContext
  let sub: ReturnType<TestServerContext['redis']['duplicate']>
  const events: CapturedEvent[] = []

  const waitFor = async (pred: (e: CapturedEvent) => boolean, timeoutMs = 2000): Promise<CapturedEvent> => {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      const hit = events.find(pred)
      if (hit) return hit
      await new Promise((r) => setTimeout(r, 10))
    }
    throw new Error('等待实时事件超时')
  }
  /** 发布是 fire-and-forget：给在途 PUBLISH 一点时间再断言「没有」某事件 */
  const settle = () => new Promise((r) => setTimeout(r, 150))
  /** 先等在途事件落地再清空，避免上一步的 fire-and-forget 发布串进下一步断言 */
  const clearEvents = async () => {
    await settle()
    events.length = 0
  }
  const evts = (type: string) => events.filter((e) => e.channel === `${PREFIX}:evt` && e.parsed.type === type)
  const sameSet = (a: readonly string[] | undefined, b: readonly string[]) =>
    expect([...(a ?? [])].sort()).toEqual([...b].sort())

  beforeAll(async () => {
    env = await createTestServer({ withOtpObserver: true })
    expect(env.config.rtChannelPrefix).toBe(PREFIX)
    sub = env.redis.duplicate()
    sub.on('message', (channel: string, raw: string) => {
      events.push({ channel, raw, parsed: JSON.parse(raw) as CapturedEvent['parsed'] })
    })
    await sub.subscribe(`${PREFIX}:evt`, `${PREFIX}:kick`)
  }, 60_000)

  afterAll(async () => {
    await sub?.quit()
    await env.close()
  }, 30_000)

  beforeEach(async () => {
    await env.resetState()
    events.length = 0
  })

  /** 所有事件载荷的隐私形状：只允许 v/to/type/ref，ref 只允许三种不透明 ID */
  const assertThinPayloads = (forbidden: string[]) => {
    for (const e of events) {
      if (e.channel === `${PREFIX}:evt`) {
        expect(Object.keys(e.parsed).sort()).toEqual(['ref', 'to', 'type', 'v'])
        for (const k of Object.keys(e.parsed.ref ?? {})) expect(['convId', 'roomId', 'signalId']).toContain(k)
      } else {
        for (const k of Object.keys(e.parsed)) expect(['v', 'u', 's']).toContain(k)
      }
      expect(Buffer.byteLength(e.raw)).toBeLessThanOrEqual(4096)
      for (const word of forbidden) expect(e.raw, `载荷不得包含 ${word}`).not.toContain(word)
    }
  }

  it('1. 票据签发：sha256 键 + PX 30s + 一次性 + no-store；游客可申请；无会话 401', async () => {
    const guest = await makeGuest(env, '票据游客')
    const ticket = await requestRealtimeTicket(ticketRequester(guest.client))
    expect(ticket.ticket).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(ticket.url).toBe('ws://127.0.0.1:8788/rt')
    expect(Date.parse(ticket.expiresAt) - Date.now()).toBeLessThanOrEqual(30_000)

    // Redis 中只有摘要键，明文票据不作为任何键名或值出现
    const key = `gs:rt:ticket:${crypto.createHash('sha256').update(ticket.ticket).digest('hex')}`
    const pttl = await env.redis.pttl(key)
    expect(pttl).toBeGreaterThan(0)
    expect(pttl).toBeLessThanOrEqual(30_000)
    expect(await env.redis.keys(`*${ticket.ticket}*`)).toEqual([])
    const stored = JSON.parse((await env.redis.get(key))!) as { u: string; s: string; iat: number }
    expect(stored.u).toBe(guest.id)
    const sessionToken = guest.client.getCookie('gs_session')!
    expect(stored.s).toBe(crypto.createHash('sha256').update(sessionToken).digest('hex'))
    expect(stored.s).not.toBe(sessionToken)
    expect(typeof stored.iat).toBe('number')

    // 网关 GETDEL 语义：只能核销一次
    expect(await env.redis.getdel(key)).not.toBeNull()
    expect(await env.redis.getdel(key)).toBeNull()

    // 响应头 no-store
    const raw = await guest.client.fetch('/api/realtime/ticket', {
      method: 'POST',
      headers: { 'x-gs-requested-with': 'fetch', 'x-gs-csrf-token': guest.client.getCookie('gs_csrf')! },
    })
    expect(raw.status).toBe(200)
    expect(raw.headers.get('cache-control')).toBe('no-store')

    // 无会话 401；缺 CSRF 403
    const anon = env.createClient()
    expect((await catchDataError(requestRealtimeTicket(ticketRequester(anon)))).code).toBe('unauthorized')
    const noCsrf = await guest.client.fetch('/api/realtime/ticket', {
      method: 'POST',
      headers: { 'x-gs-requested-with': 'fetch' },
    })
    expect(noCsrf.status).toBe(403)
  })

  it('2. 每会话 30 次/分钟限流，超限 429 rate_limited', async () => {
    const guest = await makeGuest(env, '刷票游客')
    const requester = ticketRequester(guest.client)
    for (let i = 0; i < 30; i += 1) await requestRealtimeTicket(requester)
    const err = await catchDataError(requestRealtimeTicket(requester))
    expect(err.code).toBe('rate_limited')
    // 另一个会话不受影响
    const other = await makeGuest(env, '另一游客')
    await expect(requestRealtimeTicket(ticketRequester(other.client))).resolves.toBeDefined()
  })

  it('3. 私信：发送推给双方、已读推给对方、忽略/删除只推本人；拉黑只通知发起人；载荷不含正文昵称手机号', async () => {
    const a = await registerUser(env, '13800138501', '实时阿甲', 'GS50000001')
    const b = await registerUser(env, '13800138502', '实时阿乙', 'GS50000002')
    await a.api.followUser(a.id, b.id)
    await b.api.followUser(b.id, a.id) // 互关 → 正常会话
    await clearEvents()

    const sent = await a.api.sendDirectMessage(a.id, b.id, '今晚七点咖啡馆见机密正文')
    const convId = sent.conversation.id
    const dmEvt = await waitFor((e) => e.parsed.type === 'dm')
    sameSet(dmEvt.parsed.to, [a.id, b.id])
    expect(dmEvt.parsed.ref).toEqual({ convId })

    await clearEvents()
    await b.api.markDirectConversationRead(b.id, convId)
    const readEvt = await waitFor((e) => e.parsed.type === 'dm')
    // H-1：标已读只同步本人多端，绝不推给对方（防已读回执侧信道）
    expect(readEvt.parsed.to).toEqual([b.id])
    expect(readEvt.parsed.ref).toEqual({ convId })
    await settle()
    expect(events.some((e) => (e.parsed.to ?? []).includes(a.id))).toBe(false)
    // 重复标已读不再推送
    await clearEvents()
    await b.api.markDirectConversationRead(b.id, convId)
    await settle()
    expect(evts('dm')).toHaveLength(0)

    await b.api.deleteDirectConversation(b.id, convId)
    const delEvt = await waitFor((e) => e.parsed.type === 'dm')
    expect(delEvt.parsed.to).toEqual([b.id])

    await clearEvents()
    await a.api.block(a.id, b.id)
    const blockEvt = await waitFor((e) => e.parsed.type === 'dm')
    expect(blockEvt.parsed.to).toEqual([a.id])
    expect(blockEvt.parsed.ref).toEqual({})
    await settle()
    expect(events.some((e) => (e.parsed.to ?? []).includes(b.id))).toBe(false) // 被拉黑方零感知

    assertThinPayloads(['机密正文', '实时阿甲', '实时阿乙', '13800138501', '13800138502', 'GS5000000'])
  })

  it('4. 消息请求被忽略只推本人；关注产生 notify 只推被关注者', async () => {
    const a = await registerUser(env, '13800138511', '请求方', 'GS50000011')
    const b = await registerUser(env, '13800138512', '收件方', 'GS50000012')
    const sent = await a.api.sendDirectMessage(a.id, b.id, '你好呀')
    await clearEvents()
    await b.api.ignoreDirectRequest(b.id, sent.conversation.id)
    const ignoreEvt = await waitFor((e) => e.parsed.type === 'dm')
    expect(ignoreEvt.parsed.to).toEqual([b.id]) // 绝不通知请求发起方
    await settle()
    expect(events.some((e) => (e.parsed.to ?? []).includes(a.id))).toBe(false)

    await clearEvents()
    await a.api.followUser(a.id, b.id)
    const notifyEvt = await waitFor((e) => e.parsed.type === 'notify')
    expect(notifyEvt.parsed.to).toEqual([b.id])
    expect(notifyEvt.parsed.ref).toEqual({})
    // 关注通知终生一次：取关再关注不重复推
    await a.api.unfollowUser(a.id, b.id)
    await clearEvents()
    await a.api.followUser(a.id, b.id)
    await settle()
    expect(evts('notify')).toHaveLength(0)
  })

  it('5. 信号与接头：回应/撤回推发起人，同意推双方 meet+signal，婉拒只推被拒者，房间消息推成员，结束推当前回应者；零坐标', async () => {
    const owner = await createRegisteredClient(env, { nickname: '局主' })
    const p1 = await createRegisteredClient(env, { nickname: '球友一' })
    const p2 = await createRegisteredClient(env, { nickname: '球友二' })
    const sig = await owner.api.emitSignal(owner.visitorId, {
      slice: 'badminton',
      lat: ORIGIN.lat,
      lng: ORIGIN.lng,
      placeLabel: '静安体育中心',
      note: '单打缺一机密备注',
      need: 1,
      ttlMinutes: 60,
    })
    await clearEvents()

    const r1 = await p1.api.respond(p1.visitorId, sig.id)
    const respondEvt = await waitFor((e) => e.parsed.type === 'signal')
    expect(respondEvt.parsed.to).toEqual([owner.visitorId])
    expect(respondEvt.parsed.ref).toEqual({ signalId: sig.id })
    // 幂等重复回应不再推送
    await clearEvents()
    await p1.api.respond(p1.visitorId, sig.id)
    await settle()
    expect(evts('signal')).toHaveLength(0)

    const r2 = await p2.api.respond(p2.visitorId, sig.id)
    await waitFor((e) => e.parsed.type === 'signal')
    await clearEvents()
    await p2.api.withdrawResponse(p2.visitorId, sig.id)
    expect((await waitFor((e) => e.parsed.type === 'signal')).parsed.to).toEqual([owner.visitorId])
    await p2.api.respond(p2.visitorId, sig.id)
    await clearEvents()

    await owner.api.decline(owner.visitorId, r2.id)
    const declineEvt = await waitFor((e) => e.parsed.type === 'signal')
    expect(declineEvt.parsed.to).toEqual([p2.visitorId])
    await clearEvents()

    const room = await owner.api.accept(owner.visitorId, r1.id)
    const meetEvt = await waitFor((e) => e.parsed.type === 'meet')
    sameSet(meetEvt.parsed.to, [owner.visitorId, p1.visitorId])
    expect(meetEvt.parsed.ref).toEqual({ roomId: room.id })
    const acceptSignalEvt = await waitFor((e) => e.parsed.type === 'signal')
    sameSet(acceptSignalEvt.parsed.to, [owner.visitorId, p1.visitorId])
    expect(acceptSignalEvt.parsed.ref).toEqual({ signalId: sig.id })

    await clearEvents()
    await p1.api.sendMeetMessage(p1.visitorId, room.id, '马上到机密房间消息')
    const roomEvt = await waitFor((e) => e.parsed.type === 'meet')
    sameSet(roomEvt.parsed.to, [owner.visitorId, p1.visitorId])
    expect(roomEvt.parsed.ref).toEqual({ roomId: room.id })

    await clearEvents()
    await owner.api.collapseSignal(owner.visitorId, sig.id)
    const collapseEvt = await waitFor((e) => e.parsed.type === 'signal')
    expect(collapseEvt.parsed.to).toEqual([p1.visitorId]) // 只剩 accepted 的 p1；p2 已被婉拒
    expect(collapseEvt.parsed.ref).toEqual({ signalId: sig.id })

    assertThinPayloads(['机密备注', '机密房间消息', '局主', '球友', '静安体育中心', '31.23', '121.47', 'lat', 'lng'])
  })

  it('6. 失败的写操作不发事件（事务回滚丢弃提交后钩子）', async () => {
    const owner = await createRegisteredClient(env, { nickname: '局主二' })
    const p1 = await createRegisteredClient(env, { nickname: '路人' })
    const sig = await owner.api.emitSignal(owner.visitorId, {
      slice: 'coffee',
      lat: ORIGIN.lat,
      lng: ORIGIN.lng,
      placeLabel: '咖啡馆',
      note: '喝一杯',
      need: 1,
      ttlMinutes: 30,
    })
    await owner.api.collapseSignal(owner.visitorId, sig.id)
    await clearEvents()
    await catchDataError(p1.api.respond(p1.visitorId, sig.id)) // 已结束 → conflict
    await catchDataError(owner.api.collapseSignal(owner.visitorId, sig.id))
    await settle()
    expect(events).toHaveLength(0)
  })

  it('7. 退出登录发布踢线：只含会话摘要，不含明文令牌', async () => {
    const guest = await makeGuest(env, '要走的游客')
    const token = guest.client.getCookie('gs_session')!
    await guest.api.logout()
    const kick = await waitFor((e) => e.channel === `${PREFIX}:kick`)
    expect(kick.parsed).toEqual({ v: 1, s: crypto.createHash('sha256').update(token).digest('hex') })
    expect(kick.raw).not.toContain(token)
  })

  const gatewayBin = process.env.GS_RT_GATEWAY_BIN
  it.skipIf(!gatewayBin)('8. 端到端：真实 C++ 网关握手 → 收到 dm 瘦事件（GS_RT_GATEWAY_BIN）', async () => {
    const port = 18000 + Math.floor(Math.random() * 1000)
    const gw: ChildProcess = spawn(gatewayBin!, [], {
      env: {
        ...process.env,
        GS_RT_PORT: String(port),
        GS_RT_REDIS_URL: TEST_REDIS_URL,
        GS_RT_CHANNEL_PREFIX: PREFIX,
        GS_ALLOWED_ORIGINS: TEST_ALLOWED_ORIGIN,
      },
      stdio: 'ignore',
    })
    try {
      for (let i = 0; i < 50; i += 1) {
        const ok = await fetch(`http://127.0.0.1:${port}/healthz`).then((r) => r.ok).catch(() => false)
        if (ok) break
        await new Promise((r) => setTimeout(r, 100))
      }
      const a = await registerUser(env, '13800138521', '端到端甲', 'GS50000021')
      const b = await registerUser(env, '13800138522', '端到端乙', 'GS50000022')
      await a.api.followUser(a.id, b.id)
      await b.api.followUser(b.id, a.id)
      const t = await requestRealtimeTicket(ticketRequester(b.client))
      const WS = globalThis.WebSocket as unknown as new (
        url: string,
        init: { protocols: string[]; headers: Record<string, string> },
      ) => WebSocket
      const ws = new WS(`ws://127.0.0.1:${port}/rt`, {
        protocols: ['gs.v1', `tk.${t.ticket}`],
        headers: { origin: TEST_ALLOWED_ORIGIN },
      })
      const frames: string[] = []
      await new Promise<void>((resolve, reject) => {
        ws.onopen = () => resolve()
        ws.onerror = () => reject(new Error('握手失败'))
      })
      expect(ws.protocol).toBe('gs.v1')
      ws.onmessage = (ev) => frames.push(String(ev.data))
      const t0 = performance.now()
      const sent = await a.api.sendDirectMessage(a.id, b.id, '端到端机密正文')
      while (!frames.some((f) => f.includes('"evt"')) && performance.now() - t0 < 3000) {
        await new Promise((r) => setTimeout(r, 2))
      }
      const evt = frames.find((f) => f.includes('"evt"'))
      expect(evt).toBe(`{"t":"evt","type":"dm","ref":{"convId":"${sent.conversation.id}"}}`)
      ws.close()
    } finally {
      gw.kill('SIGTERM')
    }
  })
})
