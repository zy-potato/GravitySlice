import { snapToGrid } from '@/lib/grid'
import { isAvatarSeed } from '@/lib/id'
import type { DataApi } from './api'
import {
  DataError,
  NEARBY_LIMIT,
  compareNearby,
  normalizeSourcePostId,
  type BuddyState,
  type BuddyView,
  type EmitField,
  type EnsureVisitorInput,
  type MeetMessage,
  type MeetRoom,
  type MeetRoomSnapshot,
  type MeetRoomView,
  type NearbySignal,
  type PlaceHit,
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
  /** 成功时没有响应体（204） */
  empty?: boolean
}

export function createSiteApi(options: SiteApiOptions): DataApi {
  const baseUrl = (options.baseUrl ?? '/api').replace(/\/+$/, '')
  const timeoutMs = options.timeoutMs ?? 10_000
  const { demo, getKey, getVisitorId } = options
  // 不以 options 为 this 调用：浏览器的 fetch 绑到别的对象上会抛 Illegal invocation
  const doFetch: typeof fetch = options.fetch ?? ((input, init) => globalThis.fetch(input, init))

  /** 演示信号上产生的回应、房间留在本机，按 id 记下以便后续按 id 路由回 demo */
  const demoResponseIds = new Set<string>()
  const demoRoomIds = new Set<string>()
  /** 本次会话里站点确认存在、且该访客可见的房间（按访客区分）；消息正文只发往这些房间（DATA §17.6，负责人 2026-11-13） */
  const siteRoomIds = new Set<string>()
  const siteRoomKey = (visitorId: string, roomId: string): string => `${visitorId}:${roomId}`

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
      if (opts.empty) return undefined as T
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

  /** 本机 demo 里有、且不是本人的访客 = 演示人物（只用于读资料：本机有就不问站点） */
  async function isDemoVisitor(visitorId: string): Promise<boolean> {
    if (visitorId === me()) return false
    try {
      return (await demo.getVisitor(visitorId)) !== null
    } catch {
      return false
    }
  }

  /**
   * 写操作（举报、拉黑、解除搭子）的分流：本机 demo 里标了 isDemo 的访客才是演示人物。只看「本机有没有」不够：
   * 真实访客进入时也会同步进本机库（syncDemoVisitor），换过身份后旧身份仍在，会把对真实目标的写操作误留在本机
   */
  async function isDemoPerson(visitorId: string): Promise<boolean> {
    try {
      return (await demo.getVisitor(visitorId))?.isDemo === true
    } catch {
      return false
    }
  }

  /**
   * 本机演示库里有这间房 = 演示房间（站点模式下本机库只有演示信号）。
   * 只看「有没有」，不看「当前能不能看」：拉黑后 getMeetRoomById 返回 null，不能拿它判断；
   * 本机实现的错误码可区分——forbidden（拉黑）是本机有；not_found 是本机没有或本人不是双方（DATA §17.2），
   * 后者只在换过身份后才会出现，这时已登记过的房间仍由 demoRoomIds 认出。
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

  /** 举报、拉黑的目标是演示数据：id 以 demo- 开头（演示数据生成的 id），或在本机演示库里（DATA §17.6） */
  const looksDemo = (id: string): boolean => id.startsWith('demo-')

  /** 站点访客都是真实访客：isDemo 恒为 false，站点表不存这一列（DATA §16.2） */
  const realVisitor = <T extends VisitorPublic>(visitor: T): T => ({ ...visitor, isDemo: false })

  /**
   * 站点返回的信号已带 myResponse、remaining、responseCount、initiatorIsBuddy（DATA §17.5、§18.6）；发起人强制 isDemo: false。
   * 站点信号不带引用（DATA §27.4，M3.5-4c 前）：sourcePostId 一律 null，站点返回什么都不认
   */
  const fromSite = <T extends SignalView>(signal: T): T => ({
    ...signal,
    initiator: realVisitor(signal.initiator),
    sourcePostId: null,
  })

  /** 站点房间的对方是真实访客（DATA §17.6）；met/myWish/isBuddy 用站点值（DATA §18.6） */
  const roomFromSite = (room: MeetRoomView): MeetRoomView => ({ ...room, isDemo: false, peer: realVisitor(room.peer) })

  /** 站点房间：GET /rooms/:id，不存在或非双方 404 → null（DATA §17.5） */
  async function siteSnapshot(visitorId: string, roomId: string): Promise<MeetRoomSnapshot | null> {
    const snapshot = await call<MeetRoomSnapshot | null>('GET', `/rooms/${seg(roomId)}`, { as: visitorId, nullOn404: true })
    if (!snapshot) return null
    siteRoomIds.add(siteRoomKey(visitorId, snapshot.room.id))
    return { room: roomFromSite(snapshot.room), messages: snapshot.messages }
  }

  const byActivity = (a: MeetRoomView, b: MeetRoomView): number =>
    b.lastActivityAt.localeCompare(a.lastActivityAt) || b.createdAt.localeCompare(a.createdAt)

  /** 本机演示库里还没有本人时（进入同步失败、或回访直接进入），从站点取资料补进去；取不到就抛原错误 */
  async function ensureDemoViewer(visitorId: string): Promise<void> {
    if ((await demo.getVisitor(visitorId)) !== null) return
    const visitor = await call<Visitor | null>('GET', `/visitors/${seg(visitorId)}`, { as: visitorId, nullOn404: true })
    if (visitor) await syncDemoVisitor(visitor)
  }

  /** 帖子只在本机：本机 store 不认得这位站点访客时，先从站点补资料，仍不行就按同一 id 在本机建一条 */
  async function ensureLocalAuthor(visitorId: string): Promise<void> {
    if ((await demo.getVisitor(visitorId)) !== null) return
    try {
      await ensureDemoViewer(visitorId)
    } catch {
      // 站点取不到也不挡发帖
    }
    if ((await demo.getVisitor(visitorId)) === null) await demo.ensureVisitor({ id: visitorId })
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
      merged.sort(compareNearby)
      return merged.slice(0, NEARBY_LIMIT)
    },

    async emitSignal(visitorId, input) {
      // 发出位置先吸附 200m 再进请求体；isDemo 不上传（演示数据只在本机）
      if (!validLatLng(input.lat, input.lng)) throw new DataError(REASON.badLocation, 'invalid_input', 'place')
      // 引用只做与本机一致的结构校验，随后丢掉：帖子 id 不进任何站点请求，不登记转换记录（DATA §27.4）
      normalizeSourcePostId(input.sourcePostId)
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

    // ---- 回应与房间：演示信号、回应、房间留在本机；其余走站点（DATA §17.5、§17.6）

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
      const room = await call<MeetRoom>('POST', `/responses/${seg(responseId)}/accept`, { as: visitorId })
      siteRoomIds.add(siteRoomKey(visitorId, room.id))
      return room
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
      const room = await call<MeetRoom | null>('GET', `/signals/${seg(signalId)}/room`, { as: visitorId, nullOn404: true })
      if (room) siteRoomIds.add(siteRoomKey(visitorId, room.id))
      return room
    },

    // 本机库里的房间只认演示的（站点模式下本机库本该只有演示数据）；本机有就不再问站点
    async getMeetRoomById(visitorId, roomId) {
      if (await isDemoRoom(visitorId, roomId)) {
        const room = await demo.getMeetRoomById(visitorId, roomId)
        return room?.isDemo ? room : null
      }
      return (await siteSnapshot(visitorId, roomId))?.room ?? null
    },

    async getMeetRoomSnapshot(visitorId, roomId) {
      if (await isDemoRoom(visitorId, roomId)) {
        const snapshot = await demo.getMeetRoomSnapshot(visitorId, roomId)
        return snapshot?.room.isDemo ? snapshot : null
      }
      return siteSnapshot(visitorId, roomId)
    },

    async listMyMeetRooms(visitorId) {
      const [remote, local] = await Promise.all([
        call<{ items: MeetRoomView[] }>('GET', '/rooms', { as: visitorId }),
        // 本机演示库里还没有本人 → 不可能有演示房间；不为此去站点补资料
        demo
          .getVisitor(visitorId)
          .then((viewer) => (viewer === null ? [] : demo.listMyMeetRooms(visitorId)))
          .catch((): MeetRoomView[] => []),
      ])
      for (const room of remote.items) siteRoomIds.add(siteRoomKey(visitorId, room.id))
      const demoRooms = local.filter((room) => room.isDemo)
      for (const room of demoRooms) demoRoomIds.add(room.id)
      return [...remote.items.map(roomFromSite), ...demoRooms].sort(byActivity)
    },

    // 演示房间的 id 与消息正文不发到站点：只对本机演示库里确认没有的房间发请求（DATA §15.4、§17.6）
    async listMeetMessages(visitorId, roomId) {
      if (await isDemoRoom(visitorId, roomId)) return demo.listMeetMessages(visitorId, roomId)
      return (await call<{ items: MeetMessage[] }>('GET', `/rooms/${seg(roomId)}/messages`, { as: visitorId })).items
    },

    async sendMeetMessage(visitorId, roomId, text) {
      if (await isDemoRoom(visitorId, roomId)) return demo.sendMeetMessage(visitorId, roomId, text)
      // 未确认的房间先 GET 确认，404 就不发 POST：刷新后丢了本机演示库时，演示房间的消息正文也不会出本机
      if (!siteRoomIds.has(siteRoomKey(visitorId, roomId)) && !(await siteSnapshot(visitorId, roomId))) {
        throw new DataError(REASON.roomNotFound, 'not_found')
      }
      return call<MeetMessage>('POST', `/rooms/${seg(roomId)}/messages`, { as: visitorId, body: { text } })
    },

    async report(visitorId, input) {
      // 帖子与评论只在本机（DATA §25.1、§26.1）：举报帖子、评论一律走本机，帖子与评论 id 不发到站点
      if (input.targetType === 'post' || input.targetType === 'comment') {
        await ensureLocalAuthor(visitorId)
        return demo.report(visitorId, input)
      }
      const onDemo =
        looksDemo(input.targetId) ||
        (input.targetType === 'signal'
          ? await isDemoSignal(visitorId, input.targetId)
          : await isDemoPerson(input.targetId))
      if (onDemo) return demo.report(visitorId, input)
      const body = { targetType: input.targetType, targetId: input.targetId, reason: input.reason }
      return call('POST', '/reports', { as: visitorId, body })
    },

    async block(visitorId, targetVisitorId) {
      if (looksDemo(targetVisitorId) || (await isDemoPerson(targetVisitorId))) return demo.block(visitorId, targetVisitorId)
      return call('POST', '/blocks', { as: visitorId, body: { targetVisitorId } })
    },

    // ---- 搭子（DATA §18.7）：演示房间、演示搭子走本机，其余走站点

    async wishBuddy(visitorId, roomId) {
      if (await isDemoRoom(visitorId, roomId)) return demo.wishBuddy(visitorId, roomId)
      return call<BuddyState>('POST', `/rooms/${seg(roomId)}/buddy`, { as: visitorId })
    },

    async listBuddies(visitorId) {
      const [remote, local] = await Promise.all([
        call<{ items: Array<Omit<BuddyView, 'isDemo'>> }>('GET', '/buddies', { as: visitorId }),
        // 本机演示库里还没有本人 → 不可能有演示搭子；本机部分出错只返回站点结果
        demo
          .getVisitor(visitorId)
          .then((viewer) => (viewer === null ? [] : demo.listBuddies(visitorId)))
          .catch((): BuddyView[] => []),
      ])
      const siteBuddies = remote.items.map((buddy) => ({ ...buddy, peer: realVisitor(buddy.peer), isDemo: false }))
      return [...siteBuddies, ...local.filter((buddy) => buddy.isDemo)].sort((a, b) => b.since.localeCompare(a.since))
    },

    async removeBuddy(visitorId, peerId) {
      if (looksDemo(peerId) || (await isDemoPerson(peerId))) {
        // 本机没有本人就不可能有这位演示搭子；幂等，直接返回
        if ((await demo.getVisitor(visitorId)) === null) return
        return demo.removeBuddy(visitorId, peerId)
      }
      await call<undefined>('DELETE', `/buddies/${seg(peerId)}`, { as: visitorId, empty: true })
    },

    // ---- 地点搜索（DATA §19）：直接走站点，不经本机演示库；搜索词只进 POST 体，不进 URL。
    // 站点 503 的响应体是约定形状 { code: 'unavailable' }，经 errorFromResponse 原样还原成 code unavailable
    // ---- 广场帖子（DATA §20，M3.5-1）：全部走本机实现；site 模式的访客先补进本机 store
    async createPost(visitorId, input) {
      await ensureLocalAuthor(visitorId)
      return demo.createPost(visitorId, input)
    },
    async listPosts(viewerId, query) {
      await ensureLocalAuthor(viewerId)
      return demo.listPosts(viewerId, query)
    },
    async getPost(viewerId, postId) {
      await ensureLocalAuthor(viewerId)
      return demo.getPost(viewerId, postId)
    },
    async deletePost(visitorId, postId) {
      await ensureLocalAuthor(visitorId)
      return demo.deletePost(visitorId, postId)
    },
    // 同感与收藏（DATA §25，M3.5-3a）：同样只在本机，M3.5-4 换成站点
    async setPostLike(visitorId, postId, on) {
      await ensureLocalAuthor(visitorId)
      return demo.setPostLike(visitorId, postId, on)
    },
    async setPostFavorite(visitorId, postId, on) {
      await ensureLocalAuthor(visitorId)
      return demo.setPostFavorite(visitorId, postId, on)
    },
    async listMarkedPosts(visitorId, kind) {
      await ensureLocalAuthor(visitorId)
      return demo.listMarkedPosts(visitorId, kind)
    },
    // 评论与回复（DATA §26，M3.5-3b）：同样只在本机，评论与帖子 id 不发到站点，M3.5-4 换成站点
    async createComment(visitorId, input) {
      await ensureLocalAuthor(visitorId)
      return demo.createComment(visitorId, input)
    },
    async deleteComment(visitorId, commentId) {
      await ensureLocalAuthor(visitorId)
      return demo.deleteComment(visitorId, commentId)
    },
    async listComments(visitorId, postId, options) {
      await ensureLocalAuthor(visitorId)
      return demo.listComments(visitorId, postId, options)
    },
    async listReplies(visitorId, commentId, options) {
      await ensureLocalAuthor(visitorId)
      return demo.listReplies(visitorId, commentId, options)
    },

    async searchPlaces(visitorId, query) {
      const { items } = await call<{ items: unknown }>('POST', '/places/search', { as: visitorId, body: { q: query } })
      if (!Array.isArray(items)) throw new DataError(REASON.network, 'network')
      // 逐条校验（code 审查 M3-6 低-4）：坐标会进本机存储当查询原点，形状不对的条目丢弃；再吸附一次 100m 作纵深防御
      const hits: PlaceHit[] = []
      for (const item of items as unknown[]) {
        if (typeof item !== 'object' || item === null) continue
        const { id, name, detail, lat, lng } = item as Record<string, unknown>
        if (typeof id !== 'string' || !id || typeof name !== 'string' || !name || typeof detail !== 'string') continue
        if (typeof lat !== 'number' || typeof lng !== 'number' || !validLatLng(lat, lng)) continue
        hits.push({ id, name, detail, ...snapToGrid(lat, lng, ORIGIN_GRID_METERS) })
      }
      return hits
    },
  }
}
