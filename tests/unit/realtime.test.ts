/**
 * V1.2-5 实时客户端单测（docs/data/v1.2-5-realtime.md §4）：
 * 假 WebSocket 工厂 + fake timers 覆盖握手子协议、事件派发与过滤、指数退避与抖动、4001 / 票据 401 不重连、
 * 1008 最长退避、resume 立即重连、重连成功 resync 合成事件、工厂不可用 → unavailable，以及 local 模式返回 null。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { DataError, loadRealtimeClient } from '@/data'
import {
  createRealtimeClient,
  REALTIME_BACKOFF_MAX_MS,
  type RealtimeClientOptions,
  type RealtimeEvent,
  type RealtimeEventMeta,
  type RealtimeSocket,
  type RealtimeStatus,
  type RealtimeTicket,
} from '@/data/realtime'

class FakeSocket implements RealtimeSocket {
  onopen: ((ev: unknown) => void) | null = null
  onmessage: ((ev: { data: unknown }) => void) | null = null
  onclose: ((ev: { code: number }) => void) | null = null
  onerror: ((ev: unknown) => void) | null = null
  sent: string[] = []
  closedWith: number | undefined | null = null
  constructor(
    readonly url: string,
    readonly protocols: string[],
  ) {}
  send(data: string) {
    this.sent.push(data)
  }
  close(code?: number) {
    this.closedWith = code
  }
  // 测试驱动
  open() {
    this.onopen?.({})
    this.onmessage?.({ data: '{"t":"hello","v":1,"hb":25}' })
  }
  message(data: unknown) {
    this.onmessage?.({ data: typeof data === 'string' ? data : JSON.stringify(data) })
  }
  serverClose(code: number) {
    this.onclose?.({ code })
  }
}

const CONV = '22222222-2222-4222-8222-222222222222'
let tickets = 0
const ticket = (): RealtimeTicket => ({
  ticket: `t${String(++tickets).padStart(42, 'x')}`,
  url: 'ws://127.0.0.1:8788/rt',
  expiresAt: new Date(Date.now() + 30_000).toISOString(),
})

function setup(overrides: Partial<RealtimeClientOptions> = {}) {
  const sockets: FakeSocket[] = []
  const requestTicket = vi.fn(async () => ticket())
  const statuses: RealtimeStatus[] = []
  const client = createRealtimeClient({
    requestTicket,
    socketFactory: (url, protocols) => {
      const s = new FakeSocket(url, protocols)
      sockets.push(s)
      return s
    },
    random: () => 0.5, // 抖动系数 = 1.0，退避时长可精确断言
    ...overrides,
  })
  client.onStatus((s) => statuses.push(s))
  return { client, sockets, requestTicket, statuses }
}

/** 让票据 Promise 与 connect() 的 await 链跑完 */
const flush = async () => {
  for (let i = 0; i < 5; i += 1) await Promise.resolve()
}

describe('实时客户端 createRealtimeClient（契约 §4）', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('start → 票据 → 子协议 gs.v1 + tk.<ticket> 建连，票据不进 URL', async () => {
    const { client, sockets, requestTicket, statuses } = setup()
    expect(client.status()).toBe('idle')
    client.start()
    await flush()
    expect(requestTicket).toHaveBeenCalledTimes(1)
    expect(sockets).toHaveLength(1)
    const [s] = sockets
    expect(s!.url).toBe('ws://127.0.0.1:8788/rt')
    expect(s!.url).not.toContain('tk.')
    expect(s!.protocols[0]).toBe('gs.v1')
    expect(s!.protocols[1]).toMatch(/^tk\.t/)
    s!.open()
    expect(client.status()).toBe('open')
    expect(statuses).toEqual(['connecting', 'open'])
    client.start() // 重复 start 幂等
    await flush()
    expect(sockets).toHaveLength(1)
  })

  it('按类型派发事件，* 订阅收全部；非法帧与未知类型丢弃；ref 只保留白名单字段', async () => {
    const { client, sockets } = setup()
    const dm: Array<[RealtimeEvent, RealtimeEventMeta]> = []
    const all: RealtimeEvent[] = []
    const off = client.on('dm', (e, meta) => dm.push([e, meta]))
    client.on('*', (e) => all.push(e))
    client.start()
    await flush()
    sockets[0]!.open()
    sockets[0]!.message({ t: 'evt', type: 'dm', ref: { convId: CONV, text: '正文' } })
    sockets[0]!.message({ t: 'evt', type: 'notify', ref: {} })
    sockets[0]!.message({ t: 'evt', type: 'chat', ref: {} })
    sockets[0]!.message('not json')
    expect(dm).toEqual([[{ type: 'dm', ref: { convId: CONV } }, { resync: false }]])
    expect(all.map((e) => e.type)).toEqual(['dm', 'notify'])
    off()
    sockets[0]!.message({ t: 'evt', type: 'dm', ref: {} })
    expect(dm).toHaveLength(1)
  })

  it('断线指数退避 1s → 2s → 4s，成功后归零；重连成功向每个订阅派发一次 resync', async () => {
    const { client, sockets, requestTicket } = setup()
    const got: Array<[string, RealtimeEventMeta]> = []
    client.on('meet', (e, m) => got.push([e.type, m]))
    client.on('*', (e, m) => got.push([`*:${e.type}`, m]))
    client.start()
    await flush()
    sockets[0]!.open()
    expect(got).toEqual([]) // 首次连接不派发 resync

    sockets[0]!.serverClose(1006)
    expect(client.status()).toBe('reconnecting')
    await vi.advanceTimersByTimeAsync(999)
    expect(requestTicket).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(requestTicket).toHaveBeenCalledTimes(2)
    sockets[1]!.serverClose(1006) // 握手失败 → 2s
    await vi.advanceTimersByTimeAsync(1999)
    expect(requestTicket).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1)
    expect(requestTicket).toHaveBeenCalledTimes(3)
    sockets[2]!.serverClose(1001) // 网关停机 → 4s
    await vi.advanceTimersByTimeAsync(4000)
    expect(requestTicket).toHaveBeenCalledTimes(4)

    sockets[3]!.open()
    expect(client.status()).toBe('open')
    expect(got).toEqual([
      ['meet', { resync: true }],
      ['*:notify', { resync: true }],
    ])
    sockets[3]!.serverClose(1006) // 成功后退避归零 → 1s
    await vi.advanceTimersByTimeAsync(1000)
    expect(requestTicket).toHaveBeenCalledTimes(5)
  })

  it('退避封顶 30s 且带 ±20% 抖动', async () => {
    let r = 0
    const { client, sockets, requestTicket } = setup({ random: () => r })
    client.start()
    await flush()
    for (let i = 0; i < 8; i += 1) {
      sockets.at(-1)!.serverClose(1006)
      await vi.advanceTimersByTimeAsync(REALTIME_BACKOFF_MAX_MS * 1.2)
    }
    const calls = requestTicket.mock.calls.length
    r = 0 // 抖动下限 0.8
    sockets.at(-1)!.serverClose(1006)
    await vi.advanceTimersByTimeAsync(REALTIME_BACKOFF_MAX_MS * 0.8 - 1)
    expect(requestTicket).toHaveBeenCalledTimes(calls)
    await vi.advanceTimersByTimeAsync(1)
    expect(requestTicket).toHaveBeenCalledTimes(calls + 1)
  })

  it('4001 会话失效：不重连，状态 closed；重新 start 才再连', async () => {
    const { client, sockets, requestTicket } = setup()
    client.start()
    await flush()
    sockets[0]!.open()
    sockets[0]!.serverClose(4001)
    expect(client.status()).toBe('closed')
    await vi.advanceTimersByTimeAsync(120_000)
    expect(requestTicket).toHaveBeenCalledTimes(1)
    client.start()
    await flush()
    expect(requestTicket).toHaveBeenCalledTimes(2)
  })

  it('4009 被挤下线：不自动重连（防多标签页互挤循环），状态 closed；resume 时只再试一次', async () => {
    const { client, sockets, requestTicket } = setup()
    client.start()
    await flush()
    sockets[0]!.open()
    sockets[0]!.serverClose(4009)
    expect(client.status()).toBe('closed')
    await vi.advanceTimersByTimeAsync(120_000)
    expect(requestTicket).toHaveBeenCalledTimes(1)

    client.resume() // 回到前台：再试一次
    await flush()
    expect(requestTicket).toHaveBeenCalledTimes(2)
    sockets[1]!.open()
    expect(client.status()).toBe('open')

    sockets[1]!.serverClose(4009) // 再次被挤：继续停泊，不进入退避循环
    await vi.advanceTimersByTimeAsync(120_000)
    expect(requestTicket).toHaveBeenCalledTimes(2)
    client.resume()
    client.resume() // 重复 resume 不会并发多连
    await flush()
    expect(requestTicket).toHaveBeenCalledTimes(3)

    client.stop()
    client.resume() // stop 之后 resume 无效
    await flush()
    expect(requestTicket).toHaveBeenCalledTimes(3)
  })

  it('票据接口 401 视同 4001；429 / 网络错误按退避重试', async () => {
    const unauthorized = setup({
      requestTicket: vi.fn(async () => {
        throw new DataError('身份校验失败，请重新进入', 'unauthorized')
      }),
    })
    unauthorized.client.start()
    await flush()
    expect(unauthorized.client.status()).toBe('closed')
    await vi.advanceTimersByTimeAsync(60_000)
    expect(unauthorized.sockets).toHaveLength(0)

    let fail = true
    const limited = setup({
      requestTicket: vi.fn(async () => {
        if (fail) throw new DataError('太频繁', 'rate_limited')
        return ticket()
      }),
    })
    limited.client.start()
    await flush()
    expect(limited.client.status()).toBe('reconnecting')
    fail = false
    await vi.advanceTimersByTimeAsync(1000)
    expect(limited.sockets).toHaveLength(1)
  })

  it('1008 协议违规直接最长退避', async () => {
    const { client, sockets, requestTicket } = setup()
    client.start()
    await flush()
    sockets[0]!.open()
    sockets[0]!.serverClose(1008)
    await vi.advanceTimersByTimeAsync(REALTIME_BACKOFF_MAX_MS - 1)
    expect(requestTicket).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(requestTicket).toHaveBeenCalledTimes(2)
  })

  it('resume 在退避等待中立即重连；stop 后不再重连且关闭连接', async () => {
    const { client, sockets, requestTicket } = setup()
    client.start()
    await flush()
    sockets[0]!.open()
    sockets[0]!.serverClose(1006)
    client.resume()
    await flush()
    expect(requestTicket).toHaveBeenCalledTimes(2)
    sockets[1]!.open()
    client.stop()
    expect(client.status()).toBe('closed')
    expect(sockets[1]!.closedWith).toBe(1000)
    await vi.advanceTimersByTimeAsync(120_000)
    expect(requestTicket).toHaveBeenCalledTimes(2)
  })

  it('stop 发生在票据请求途中：迟到的票据不会建连', async () => {
    let resolve!: (t: RealtimeTicket) => void
    const { client, sockets } = setup({ requestTicket: () => new Promise((r) => (resolve = r)) })
    client.start()
    await flush()
    client.stop()
    resolve(ticket())
    await flush()
    expect(sockets).toHaveLength(0)
    expect(client.status()).toBe('closed')
  })

  it('心跳：定期发送 {"t":"ping"}；长时间无任何帧判僵尸连接并重连', async () => {
    let nowMs = 0
    const { client, sockets, requestTicket } = setup({ now: () => nowMs })
    client.start()
    await flush()
    sockets[0]!.open()
    nowMs += 25_000
    await vi.advanceTimersByTimeAsync(25_000)
    expect(sockets[0]!.sent).toEqual(['{"t":"ping"}'])
    sockets[0]!.message({ t: 'pong' })
    nowMs += 60_000
    await vi.advanceTimersByTimeAsync(50_000)
    expect(client.status()).toBe('reconnecting')
    await vi.advanceTimersByTimeAsync(1000)
    expect(requestTicket).toHaveBeenCalledTimes(2)
  })

  it('运行环境没有 WebSocket → unavailable，start 不请求票据', async () => {
    const { client, requestTicket } = setup({ socketFactory: null })
    expect(client.status()).toBe('unavailable')
    client.start()
    await flush()
    expect(requestTicket).not.toHaveBeenCalled()
    expect(client.status()).toBe('unavailable')
  })

  it('local / site 模式 loadRealtimeClient() 返回 null（契约 §1.4）', async () => {
    await expect(loadRealtimeClient()).resolves.toBeNull()
  })
})
