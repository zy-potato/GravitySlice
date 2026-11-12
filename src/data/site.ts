import { bandOrder } from '@/lib/distance'
import { snapToGrid } from '@/lib/grid'
import { isAvatarSeed } from '@/lib/id'
import type { DataApi } from './api'
import {
  DataError,
  NEARBY_LIMIT,
  type EmitField,
  type EnsureVisitorInput,
  type MeetRoom,
  type NearbySignal,
  type Response as SignalResponse,
  type ResponseView,
  type SignalView,
  type Visitor,
  type VisitorPublic,
} from './store'

/**
 * 站点模式实现（DATA §13.2）：经 §11.4 的 /api 接口读写，附近列表并入本机演示信号。
 * 平台无关：只用 globalThis.fetch 与 AbortController，不碰 window、存储、构建变量。
 */
export interface SiteApiOptions {
  /** 缺省 '/api' */
  baseUrl?: string
  /** 取访客密钥（调用方从本机存储读）；返回 null 时不发请求，直接以 unauthorized 拒绝 */
  getKey: (visitorId: string) => string | null
  /** 给签名里没有访客 id 的方法取当前访客 */
  getVisitorId: () => string | null
  /** 本机演示数据来源（local api）；演示数据不上传 */
  demo: DataApi
  /** 测试注入 */
  fetch?: typeof fetch
  /** 缺省 10000 */
  timeoutMs?: number
}

const SIGNAL_GRID_METERS = 200
const ORIGIN_GRID_METERS = 100

const REASON = {
  unauthorized: '身份校验失败，请重新进入',
  rateLimited: '现在人有点多，稍后再试',
  network: '没能连上，请稍后重试',
  badLocation: '定位坐标无效，请重新定位或手动选择地标',
  roomNotFound: '接头房间不存在',
}

const EMIT_FIELDS: readonly string[] = ['slice', 'note', 'placeLabel', 'need', 'ttl', 'place'] satisfies EmitField[]

interface ErrorBody {
  code: string
  reason: string
  field?: EmitField
}

/** 约定形状 { error: { code, reason, field? } }；其余一律视为不认识 */
function errorBodyOf(parsed: unknown): ErrorBody | null {
  if (typeof parsed !== 'object' || parsed === null) return null
  const error = (parsed as { error?: unknown }).error
  if (typeof error !== 'object' || error === null) return null
  const { code, reason, field } = error as { code?: unknown; reason?: unknown; field?: unknown }
  if (typeof code !== 'string' || !code || typeof reason !== 'string' || !reason) return null
  return typeof field === 'string' && EMIT_FIELDS.includes(field) ? { code, reason, field: field as EmitField } : { code, reason }
}

/** 按状态码与响应体还原 DataError（DATA §13.1 映射表） */
function errorFromResponse(status: number, parsed: unknown): DataError {
  const body = errorBodyOf(parsed)
  if (status === 429) return new DataError(body?.reason ?? REASON.rateLimited, 'rate_limited')
  // 非约定形状（平台网关页、HTML 错误页等）不当成身份失效，免得反复清身份
  if (!body) return new DataError(REASON.network, 'network')
  if (status === 401) return new DataError(body.reason, 'unauthorized')
  return new DataError(body.reason, body.code, body.field)
}

function validLatLng(lat: number, lng: number): boolean {
  return Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180
}

interface CallOptions {
  /** 身份头用哪个访客 */
  as: string | null
  body?: unknown
  /** 404 时 resolve null（只用于「不存在即 null」的读接口） */
  nullOn404?: boolean
}

export function createSiteApi(options: SiteApiOptions): DataApi {
  const baseUrl = (options.baseUrl ?? '/api').replace(/\/+$/, '')
  const timeoutMs = options.timeoutMs ?? 10_000
  const { demo, getKey, getVisitorId } = options
  // 不以 options 为 this 调用：浏览器的 fetch 绑到别的对象上会抛 Illegal invocation
  const doFetch: typeof fetch = options.fetch ?? ((input, init) => globalThis.fetch(input, init))

  /** M3 前置：演示信号上产生的回应、房间留在本机，按 id 记下以便后续按 id 路由回 demo */
  const demoResponseIds = new Set<string>()
  const demoRoomIds = new Set<string>()

  async function call<T>(method: string, path: string, opts: CallOptions): Promise<T> {
    const visitorId = opts.as
    const key = visitorId ? getKey(visitorId) : null
    if (!visitorId || !key) throw new DataError(REASON.unauthorized, 'unauthorized')

    const headers: Record<string, string> = {
      accept: 'application/json',
      'x-gs-visitor': visitorId,
      'x-gs-key': key,
    }
    let body: string | undefined
    if (opts.body !== undefined) {
      headers['content-type'] = 'application/json'
      body = JSON.stringify(opts.body)
    }

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    let status: number
    let ok: boolean
    let text: string
    try {
      const res = await doFetch(`${baseUrl}${path}`, {
        method,
        headers,
        body,
        credentials: 'omit',
        cache: 'no-store',
        signal: controller.signal,
      })
      status = res.status
      ok = res.ok
      text = await res.text()
    } catch {
      // fetch 抛错或超时；不带原始错误，免得请求细节进日志或界面
      throw new DataError(REASON.network, 'network')
    } finally {
      clearTimeout(timer)
    }

    let parsed: unknown = undefined
    if (text) {
      try {
        parsed = JSON.parse(text)
      } catch {
        parsed = undefined
      }
    }
    if (ok) {
      if (parsed === undefined) throw new DataError(REASON.network, 'network')
      return parsed as T
    }
    if (status === 404 && opts.nullOn404 && errorBodyOf(parsed)?.code === 'not_found') return null as T
    throw errorFromResponse(status, parsed)
  }

  const me = (): string | null => getVisitorId()
  const seg = (id: string): string => encodeURIComponent(id)

  async function isDemoSignal(viewerId: string, signalId: string): Promise<boolean> {
    try {
      return (await demo.getSignal(viewerId, signalId))?.isDemo === true
    } catch {
      return false
    }
  }

  /** 本机 demo 里有、且不是本人的访客 = 演示人物 */
  async function isDemoVisitor(visitorId: string): Promise<boolean> {
    if (visitorId === me()) return false
    try {
      return (await demo.getVisitor(visitorId)) !== null
    } catch {
      return false
    }
  }

  /**
   * 本机演示库里有这间房 = 演示房间（站点模式下本机库只有演示信号）。
   * 只看「有没有」，不看「当前能不能看」：拉黑后 getMeetRoomById 返回 null，不能拿它判断；
   * 本机实现的错误码可区分——not_found 是本机没有，forbidden（拉黑或非双方）是本机有。
   */
  async function isDemoRoom(visitorId: string, roomId: string): Promise<boolean> {
    if (demoRoomIds.has(roomId)) return true
    try {
      await demo.listMeetMessages(visitorId, roomId)
    } catch (e) {
      if (!(e instanceof DataError) || e.code !== 'forbidden') return false
    }
    demoRoomIds.add(roomId)
    return true
  }

  /**
   * M3-4 前站点没有房间路由，真实信号也不产生房间：本机演示库里找不到的房间一律按不存在处理，不发请求。
   * 这样演示库丢失（刷新后内存库为空，M4-1 才持久化）时，演示房间的 id 与消息正文也不会发到站点。
   * M3-4 接入 /rooms/:id/messages 时，站点分支只能对「确认不是演示房间」的 id 打开。
   */
  function roomNotFound(): DataError {
    return new DataError(REASON.roomNotFound, 'not_found')
  }

  /** 站点访客都是真实访客：isDemo 恒为 false，站点表不存这一列（DATA §16.2） */
  const realVisitor = <T extends VisitorPublic>(visitor: T): T => ({ ...visitor, isDemo: false })

  /**
   * 站点真实信号 M3-4 前没有 myResponse、remaining 字段：分别补 null（DATA §14.1）与 need（§16.1）；
   * 发起人补 isDemo: false。
   */
  const fromSite = <T extends SignalView>(signal: T): T => ({
    ...signal,
    initiator: realVisitor(signal.initiator),
    remaining: signal.remaining ?? signal.need,
    myResponse: signal.myResponse ?? null,
  })

  /** 本机演示库里还没有本人时（进入同步失败、或回访直接进入），从站点取资料补进去；取不到就抛原错误 */
  async function ensureDemoViewer(visitorId: string): Promise<void> {
    if ((await demo.getVisitor(visitorId)) !== null) return
    const visitor = await call<Visitor | null>('GET', `/visitors/${seg(visitorId)}`, { as: visitorId, nullOn404: true })
    if (visitor) await syncDemoVisitor(visitor)
  }

  /** 把服务端的本人资料同步进 demo（演示信号查询与演示伙伴要用）；失败不影响结果 */
  async function syncDemoVisitor(visitor: Visitor): Promise<void> {
    try {
      const local = await demo.ensureVisitor({
        id: visitor.id,
        name: visitor.name,
        avatarSeed: visitor.avatarSeed,
        ageConfirmedAt: visitor.ageConfirmedAt,
      })
      if (local.name !== visitor.name) await demo.updateVisitorName(visitor.id, visitor.name)
    } catch {
      // 演示数据只是锦上添花
    }
  }

  return {
    async ensureVisitor(input: EnsureVisitorInput = {}) {
      const id = input.id ?? me()
      // 不发 name（服务端生成），只发合法的 avatarSeed 与 ageConfirmed（DATA §11.2 第 4 步）
      const body: { avatarSeed?: string; ageConfirmed?: boolean } = {}
      if (isAvatarSeed(input.avatarSeed)) body.avatarSeed = input.avatarSeed
      if (input.ageConfirmedAt) body.ageConfirmed = true
      const visitor = realVisitor(await call<Visitor>('POST', '/visitors', { as: id, body }))
      await syncDemoVisitor(visitor)
      return visitor
    },

    async getVisitor(visitorId) {
      if (await isDemoVisitor(visitorId)) return demo.getVisitor(visitorId)
      const visitor = await call<Visitor | null>('GET', `/visitors/${seg(visitorId)}`, { as: me(), nullOn404: true })
      return visitor && realVisitor(visitor)
    },

    async updateVisitorName(visitorId, name) {
      const visitor = realVisitor(await call<Visitor>('PATCH', '/visitors/me', { as: visitorId, body: { name } }))
      await syncDemoVisitor(visitor)
      return visitor
    },

    async getNearbySignals(viewerId, query) {
      const { lat, lng } = query.origin
      if (!validLatLng(lat, lng)) throw new DataError(REASON.badLocation, 'invalid_input')
      // 原点先吸附 100m，精确坐标不出本机；坐标只进 POST 体
      const origin = snapToGrid(lat, lng, ORIGIN_GRID_METERS)
      const snapped = { ...query, origin }
      const [remote, local] = await Promise.all([
        call<{ items: NearbySignal[] }>('POST', '/signals/nearby', {
          as: viewerId,
          body: { slice: query.slice, lat: origin.lat, lng: origin.lng, radius: query.radiusMeters },
        }),
        ensureDemoViewer(viewerId)
          .then(() => demo.getNearbySignals(viewerId, snapped))
          .catch((): NearbySignal[] => []),
      ])
      const merged = [...remote.items.map(fromSite), ...local.filter((signal) => signal.isDemo)]
      merged.sort(
        (a, b) =>
          bandOrder[a.distanceBand] - bandOrder[b.distanceBand] ||
          Number(a.isDemo) - Number(b.isDemo) ||
          b.createdAt.localeCompare(a.createdAt),
      )
      return merged.slice(0, NEARBY_LIMIT)
    },

    async emitSignal(visitorId, input) {
      // 发出位置先吸附 200m 再进请求体；isDemo 不上传（演示数据只在本机）
      if (!validLatLng(input.lat, input.lng)) throw new DataError(REASON.badLocation, 'invalid_input', 'place')
      const at = snapToGrid(input.lat, input.lng, SIGNAL_GRID_METERS)
      const body = {
        slice: input.slice,
        lat: at.lat,
        lng: at.lng,
        placeLabel: input.placeLabel,
        note: input.note,
        need: input.need,
        ttlMinutes: input.ttlMinutes,
      }
      return fromSite(await call<SignalView>('POST', '/signals', { as: visitorId, body }))
    },

    async collapseSignal(visitorId, signalId) {
      if (await isDemoSignal(visitorId, signalId)) return demo.collapseSignal(visitorId, signalId)
      await call<{ ok: true }>('POST', `/signals/${seg(signalId)}/collapse`, { as: visitorId })
    },

    async getSignal(viewerId, signalId) {
      try {
        const local = await demo.getSignal(viewerId, signalId)
        if (local?.isDemo) return local
      } catch {
        // 本机查不到就问站点
      }
      const remote = await call<SignalView | null>('GET', `/signals/${seg(signalId)}`, { as: viewerId, nullOn404: true })
      return remote && fromSite(remote)
    },

    async listMySignals(visitorId) {
      return (await call<{ items: SignalView[] }>('GET', '/me/signals', { as: visitorId })).items.map(fromSite)
    },

    // ---- M3：站点侧按 §11.4 发请求（现阶段服务端回 501 → not_implemented）；演示信号留在本机

    async respond(visitorId, signalId) {
      if (await isDemoSignal(visitorId, signalId)) {
        await ensureDemoViewer(visitorId)
        const response = await demo.respond(visitorId, signalId)
        demoResponseIds.add(response.id)
        return response
      }
      return call<SignalResponse>('POST', `/signals/${seg(signalId)}/responses`, { as: visitorId })
    },

    async listResponses(viewerId, signalId) {
      if (await isDemoSignal(viewerId, signalId)) {
        const list = await demo.listResponses(viewerId, signalId)
        for (const response of list) demoResponseIds.add(response.id)
        return list
      }
      const { items } = await call<{ items: ResponseView[] }>('GET', `/signals/${seg(signalId)}/responses`, { as: viewerId })
      return items.map((response) => ({ ...response, responder: realVisitor(response.responder) }))
    },

    async accept(visitorId, responseId) {
      if (demoResponseIds.has(responseId)) {
        const room = await demo.accept(visitorId, responseId)
        demoRoomIds.add(room.id)
        return room
      }
      return call<MeetRoom>('POST', `/responses/${seg(responseId)}/accept`, { as: visitorId })
    },

    async decline(visitorId, responseId) {
      if (demoResponseIds.has(responseId)) return demo.decline(visitorId, responseId)
      return call<SignalResponse>('POST', `/responses/${seg(responseId)}/decline`, { as: visitorId })
    },

    async getMeetRoom(visitorId, signalId) {
      if (await isDemoSignal(visitorId, signalId)) {
        const room = await demo.getMeetRoom(visitorId, signalId)
        if (room) demoRoomIds.add(room.id)
        return room
      }
      return call<MeetRoom | null>('GET', `/signals/${seg(signalId)}/room`, { as: visitorId, nullOn404: true })
    },

    // M3-4 前只返回本机演示库里的房间（访客回应演示信号产生的），不发网络请求（DATA §15.2）
    async getMeetRoomById(visitorId, roomId) {
      const room = await demo.getMeetRoomById(visitorId, roomId)
      if (!room?.isDemo) return null
      demoRoomIds.add(room.id)
      return room
    },

    async listMyMeetRooms(visitorId) {
      // 本机演示库里还没有本人 → 不可能有演示房间；不为此去站点补资料
      if ((await demo.getVisitor(visitorId)) === null) return []
      const rooms = (await demo.listMyMeetRooms(visitorId)).filter((room) => room.isDemo)
      for (const room of rooms) demoRoomIds.add(room.id)
      return rooms
    },

    async listMeetMessages(visitorId, roomId) {
      if (await isDemoRoom(visitorId, roomId)) return demo.listMeetMessages(visitorId, roomId)
      throw roomNotFound()
    },

    async sendMeetMessage(visitorId, roomId, text) {
      if (await isDemoRoom(visitorId, roomId)) return demo.sendMeetMessage(visitorId, roomId, text)
      throw roomNotFound()
    },

    async report(visitorId, input) {
      const onDemo =
        input.targetType === 'signal'
          ? await isDemoSignal(visitorId, input.targetId)
          : await isDemoVisitor(input.targetId)
      if (onDemo) return demo.report(visitorId, input)
      const body = { targetType: input.targetType, targetId: input.targetId, reason: input.reason }
      return call('POST', '/reports', { as: visitorId, body })
    },

    async block(visitorId, targetVisitorId) {
      if (await isDemoVisitor(targetVisitorId)) return demo.block(visitorId, targetVisitorId)
      return call('POST', '/blocks', { as: visitorId, body: { targetVisitorId } })
    },
  }
}
