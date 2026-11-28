/**
 * V1.2-5 实时长连接客户端（docs/data/v1.2-5-realtime.md §4）：纯 TS、零 DOM，供 Web 与 V2.0 RN 复用。
 *
 * - 推送只是加速：收到瘦事件后由各钩子调用既有 HTTP 接口拉增量，事件内容从不直接改界面状态。
 * - 票据经 POST /api/realtime/ticket 换取，放进 Sec-WebSocket-Protocol（gs.v1, tk.<ticket>），不进 URL。
 * - 重连：指数退避 1s→30s ±20% 抖动；4001 / 票据 401 不重连；1008 直接最长退避；重连成功派发 resync。
 * - 首包：本文件只通过 loadRealtimeClient() 的 import() 动态加载，不进入 api 首包。
 */
import { DataError } from './errors'
import { getSharedHttpRequester, type HttpRequester } from './http/client'

export type RealtimeEventType = 'dm' | 'notify' | 'meet' | 'signal'
export interface RealtimeRef {
  convId?: string
  roomId?: string
  signalId?: string
}
export interface RealtimeEvent {
  type: RealtimeEventType
  ref: RealtimeRef
}
export interface RealtimeEventMeta {
  /** true：断线重连后的合成事件，订阅方应做一次全量拉取 */
  resync: boolean
}
export type RealtimeStatus = 'idle' | 'connecting' | 'open' | 'reconnecting' | 'closed' | 'unavailable'
export type RealtimeListener = (e: RealtimeEvent, meta: RealtimeEventMeta) => void

export interface RealtimeClient {
  /** 登录态就绪后调用；内部先 POST /api/realtime/ticket，再按返回 url 建连 */
  start(): void
  /** 退出登录 / 卸载时调用；停止重连并关闭连接 */
  stop(): void
  /** 页面回到前台或网络恢复时调用：处于退避等待中则立即重连 */
  resume(): void
  status(): RealtimeStatus
  onStatus(cb: (s: RealtimeStatus) => void): () => void
  on(type: RealtimeEventType | '*', cb: RealtimeListener): () => void
}

export interface RealtimeTicket {
  ticket: string
  url: string
  expiresAt: string
}

/** 最小 WebSocket 形状：浏览器 WebSocket 与 RN WebSocket 都满足 */
export interface RealtimeSocket {
  onopen: ((ev: unknown) => void) | null
  onmessage: ((ev: { data: unknown }) => void) | null
  onclose: ((ev: { code: number }) => void) | null
  onerror: ((ev: unknown) => void) | null
  send(data: string): void
  close(code?: number, reason?: string): void
}
export type RealtimeSocketFactory = (url: string, protocols: string[]) => RealtimeSocket

export interface RealtimeClientOptions {
  requestTicket: () => Promise<RealtimeTicket>
  /** 缺省取 globalThis.WebSocket；传 null 或运行环境没有 WebSocket → status 'unavailable' */
  socketFactory?: RealtimeSocketFactory | null
  /** 抖动随机源，测试注入 */
  random?: () => number
  /** 当前毫秒时间，测试注入 */
  now?: () => number
}

const EVENT_TYPES: readonly RealtimeEventType[] = ['dm', 'notify', 'meet', 'signal']
const REF_KEYS = ['convId', 'roomId', 'signalId'] as const
export const REALTIME_BACKOFF_BASE_MS = 1_000
export const REALTIME_BACKOFF_MAX_MS = 30_000
const CLOSE_SESSION_INVALID = 4001
const CLOSE_POLICY = 1008
const CLOSE_REPLACED = 4009
const DEFAULT_HEARTBEAT_S = 25

function defaultSocketFactory(): RealtimeSocketFactory | null {
  const Ctor = (globalThis as { WebSocket?: new (url: string, protocols?: string[]) => RealtimeSocket }).WebSocket
  return typeof Ctor === 'function' ? (url, protocols) => new Ctor(url, protocols) : null
}

function parseEvent(raw: unknown): RealtimeEvent | 'hello' | null {
  if (typeof raw !== 'string' || raw.length > 4096) return null
  let msg: unknown
  try {
    msg = JSON.parse(raw)
  } catch {
    return null
  }
  if (typeof msg !== 'object' || msg === null) return null
  const { t, type, ref } = msg as { t?: unknown; type?: unknown; ref?: unknown }
  if (t === 'hello') return 'hello'
  if (t !== 'evt' || !EVENT_TYPES.includes(type as RealtimeEventType)) return null
  const out: RealtimeRef = {}
  if (typeof ref === 'object' && ref !== null) {
    for (const key of REF_KEYS) {
      const val = (ref as Record<string, unknown>)[key]
      if (typeof val === 'string' && val.length <= 64) out[key] = val
    }
  }
  return { type: type as RealtimeEventType, ref: out }
}

export function createRealtimeClient(options: RealtimeClientOptions): RealtimeClient {
  const factory = options.socketFactory === undefined ? defaultSocketFactory() : options.socketFactory
  const random = options.random ?? Math.random
  const now = options.now ?? Date.now
  const listeners = new Map<RealtimeEventType | '*', Set<RealtimeListener>>()
  const statusListeners = new Set<(s: RealtimeStatus) => void>()

  let state: RealtimeStatus = factory ? 'idle' : 'unavailable'
  let running = false
  /** 每次 start/stop/重连自增：异步回调（票据、socket 事件）比对世代号，丢弃过期回调，防止旧连接复活 */
  let generation = 0
  let attempt = 0
  let everOpened = false
  let socket: RealtimeSocket | null = null
  let retryTimer: ReturnType<typeof setTimeout> | null = null
  /** 4009 被同用户更新的连接挤下线后「停泊」：不自动重连（防 >5 标签页互挤循环），仅 resume() 时再试一次 */
  let parked = false
  let heartbeat: ReturnType<typeof setInterval> | null = null
  let lastRx = 0

  const setStatus = (next: RealtimeStatus) => {
    if (next === state) return
    state = next
    for (const cb of [...statusListeners]) {
      try {
        cb(next)
      } catch {
        // 订阅方异常不影响连接状态机
      }
    }
  }

  const emit = (cbs: Set<RealtimeListener> | undefined, e: RealtimeEvent, meta: RealtimeEventMeta) => {
    if (!cbs) return
    for (const cb of [...cbs]) {
      try {
        cb(e, meta)
      } catch {
        // 单个钩子出错不影响其他订阅方
      }
    }
  }

  const dispatch = (e: RealtimeEvent) => {
    emit(listeners.get(e.type), e, { resync: false })
    emit(listeners.get('*'), e, { resync: false })
  }

  const dispatchResync = () => {
    for (const [type, cbs] of listeners) {
      emit(cbs, { type: type === '*' ? 'notify' : type, ref: {} }, { resync: true })
    }
  }

  const stopHeartbeat = () => {
    if (heartbeat !== null) clearInterval(heartbeat)
    heartbeat = null
  }

  const dropSocket = (code?: number) => {
    stopHeartbeat()
    const s = socket
    socket = null
    if (!s) return
    s.onopen = s.onmessage = s.onclose = s.onerror = null
    try {
      s.close(code)
    } catch {
      // 已关闭的 socket 再 close 可能抛错，忽略
    }
  }

  const halt = () => {
    running = false
    parked = false
    generation += 1
    if (retryTimer !== null) clearTimeout(retryTimer)
    retryTimer = null
    dropSocket(1000)
    setStatus('closed')
  }

  const scheduleReconnect = (longest = false) => {
    dropSocket()
    if (!running) return
    const base = longest
      ? REALTIME_BACKOFF_MAX_MS
      : Math.min(REALTIME_BACKOFF_MAX_MS, REALTIME_BACKOFF_BASE_MS * 2 ** attempt)
    attempt += 1
    const delay = Math.round(base * (0.8 + random() * 0.4))
    setStatus('reconnecting')
    retryTimer = setTimeout(() => {
      retryTimer = null
      void connect()
    }, delay)
  }

  const startHeartbeat = (seconds: number) => {
    stopHeartbeat()
    const periodMs = Math.max(5, seconds) * 1000
    heartbeat = setInterval(() => {
      // 两个心跳周期 + 5s 内没收到任何帧（含 pong）→ 半开僵尸连接（如切换网络），主动断开重连
      if (now() - lastRx > periodMs * 2 + 5000) {
        scheduleReconnect()
        return
      }
      try {
        socket?.send('{"t":"ping"}')
      } catch {
        scheduleReconnect()
      }
    }, periodMs)
  }

  async function connect(): Promise<void> {
    if (!running || !factory) return
    const gen = ++generation
    setStatus(everOpened || attempt > 0 ? 'reconnecting' : 'connecting')

    let ticket: RealtimeTicket
    try {
      ticket = await options.requestTicket()
    } catch (err) {
      if (gen !== generation) return
      // 票据接口 401 视同 4001：会话已失效，等待重新登录后再 start()
      if (err instanceof DataError && err.code === 'unauthorized') halt()
      else scheduleReconnect()
      return
    }
    if (gen !== generation || !running) return

    let s: RealtimeSocket
    try {
      s = factory(ticket.url, ['gs.v1', `tk.${ticket.ticket}`])
    } catch {
      scheduleReconnect()
      return
    }
    socket = s
    s.onopen = () => {
      if (gen !== generation) return
      attempt = 0
      lastRx = now()
      startHeartbeat(DEFAULT_HEARTBEAT_S)
      setStatus('open')
      if (everOpened) dispatchResync()
      everOpened = true
    }
    s.onmessage = (ev) => {
      if (gen !== generation) return
      lastRx = now()
      const parsed = parseEvent(ev.data)
      if (parsed !== null && parsed !== 'hello') dispatch(parsed)
    }
    s.onerror = () => {
      // 浏览器随后必触发 onclose，由 onclose 统一处理重连
    }
    s.onclose = (ev) => {
      if (gen !== generation) return
      socket = null
      stopHeartbeat()
      if (!running) {
        setStatus('closed')
      } else if (ev.code === CLOSE_SESSION_INVALID) {
        halt()
      } else if (ev.code === CLOSE_REPLACED) {
        // 本端已被更新的标签页/设备挤下线：回落轮询，不进入退避重连，否则多于上限的标签页会无限轮流互挤
        parked = true
        setStatus('closed')
      } else {
        scheduleReconnect(ev.code === CLOSE_POLICY)
      }
    }
  }

  return {
    start() {
      if (!factory) {
        setStatus('unavailable')
        return
      }
      if (running) return
      running = true
      attempt = 0
      void connect()
    },
    stop() {
      if (!factory) return
      halt()
    },
    resume() {
      if (!running || (retryTimer === null && !parked)) return
      if (retryTimer !== null) clearTimeout(retryTimer)
      retryTimer = null
      parked = false
      void connect()
    },
    status: () => state,
    onStatus(cb) {
      statusListeners.add(cb)
      return () => {
        statusListeners.delete(cb)
      }
    },
    on(type, cb) {
      let set = listeners.get(type)
      if (!set) listeners.set(type, (set = new Set()))
      set.add(cb)
      return () => {
        set.delete(cb)
        if (set.size === 0) listeners.delete(type)
      }
    },
  }
}

/** 经共享 HttpApi 请求内核换取一次性票据（复用 Cookie / CSRF / Bearer 与统一错误映射） */
export async function requestRealtimeTicket(requester: HttpRequester): Promise<RealtimeTicket> {
  const res = await requester.call<Partial<RealtimeTicket>>('POST', '/realtime/ticket')
  if (typeof res?.ticket !== 'string' || typeof res.url !== 'string' || typeof res.expiresAt !== 'string') {
    throw new DataError('实时连接暂不可用', 'network')
  }
  return { ticket: res.ticket, url: res.url, expiresAt: res.expiresAt }
}

let apiClient: RealtimeClient | null = null

/** api 模式单例：首次调用时创建，绑定最近一次 createHttpApi 的请求内核 */
export function getApiRealtimeClient(): RealtimeClient {
  apiClient ??= createRealtimeClient({
    requestTicket: () => {
      const requester = getSharedHttpRequester()
      if (!requester) return Promise.reject(new DataError('数据层尚未初始化', 'internal'))
      return requestRealtimeTicket(requester)
    },
  })
  return apiClient
}
