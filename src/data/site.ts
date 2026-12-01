import { snapToGrid } from '@/lib/grid'
import { isAvatarSeed } from '@/lib/id'
import { inspectSliceId, isValidSliceId, normalizeSliceId } from '@/lib/sliceId'
import type { DataApi } from './api'
import {
  ACHIEVEMENT_KEYS,
  DataError,
  NEARBY_LIMIT,
  NICKNAME_CHANGE_LIMIT,
  PLACE_CITY_MAX,
  POSTS_PAGE_SIZE,
  compareNearby,
  normalizePostText,
  normalizeSourcePostId,
  type AccountView,
  type BlockedUserPage,
  type BuddyState,
  type BuddyView,
  type CommentContext,
  type CommentPage,
  type CommentThread,
  type CommentView,
  type CreatePostInput,
  type DataErrorField,
  type DirectConversationPage,
  type DirectConversationView,
  type DirectMessagePage,
  type DirectPeerState,
  type DmRequestPolicy,
  type DmUnread,
  type EnsureVisitorInput,
  type FootprintView,
  type MeetMessage,
  type MeetRoom,
  type MeetRoomSnapshot,
  type MeetRoomView,
  type NearbySignal,
  type NotificationPage,
  type NotificationSettings,
  type NotificationUnread,
  type PageOptions,
  type PlaceHit,
  type PostImage,
  type PostSearchPage,
  type PostView,
  type PrivacySettings,
  type ReplyPage,
  type Response as SignalResponse,
  type SearchedPlace,
  type StoredPostMarks,
  type ResponseView,
  type SignalView,
  type UserProfileView,
  type UserSearchPage,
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
  /**
   * 本机演示帖上本人同感、收藏的时刻（DATA §25.2 的 exportLocalPostMarks），「我的同感 / 收藏」合并排序用；
   * 不给时演示帖排在站点帖之后
   */
  demoPostMarks?: (visitorId: string) => StoredPostMarks
  /** 识别已恢复到本机的演示帖评论，避免刷新后删除/举报/展开演示帖评论误发往站点（DATA §30） */
  hasDemoComment?: (visitorId: string, commentId: string) => boolean
}

const SIGNAL_GRID_METERS = 200
const ORIGIN_GRID_METERS = 100

const REASON = {
  unauthorized: '身份校验失败，请重新进入',
  rateLimited: '现在人有点多，稍后再试',
  network: '没能连上，请稍后重试',
  badLocation: '定位坐标无效，请重新定位或手动选择地标',
  roomNotFound: '接头房间不存在',
  postInvalid: '内容有误，换一个再试',
}

/** 站点图片引用的规范前缀（DATA §29.1） */
const SITE_IMAGE_PREFIX = '/api/post-images/'
const SITE_IMAGE_UUID = /^\/api\/post-images\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/

/** 规范 ref → 显示地址 `${baseUrl}/post-images/<uuid>`（DATA §29.5）；不是站点图片的（演示图等）原样返回 */
function siteImageDisplayRef(ref: string, baseUrl: string): string {
  const match = typeof ref === 'string' ? SITE_IMAGE_UUID.exec(ref) : null
  return match ? `${baseUrl}/post-images/${match[1]}` : ref
}

/** 帖子排序（与内存实现一致）：最新 = createdAt 降序再按 id；最热 = likeCount 降序再按最新 */
const byLatestPost = (a: PostView, b: PostView): number => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id)
const byHotPost = (a: PostView, b: PostView): number => b.likeCount - a.likeCount || byLatestPost(a, b)

/** 站点错误体里认的 field：发信号的各字段、发帖的标题正文、地点与图片（DATA §29.1、code C-2）、评论、账号字段（DATA §32.3） */
const ERROR_FIELDS: readonly string[] = [
  'slice',
  'note',
  'placeLabel',
  'need',
  'ttl',
  'place',
  'title',
  'text',
  'images',
  'comment',
  'phone',
  'email',
  'code',
  'bio',
  'avatar',
  'sliceId',
  'name',
] satisfies DataErrorField[]

interface ErrorBody {
  code: string
  reason: string
  field?: DataErrorField
}

/** 约定形状 { error: { code, reason, field? } }；其余一律视为不认识 */
function errorBodyOf(parsed: unknown): ErrorBody | null {
  if (typeof parsed !== 'object' || parsed === null) return null
  const error = (parsed as { error?: unknown }).error
  if (typeof error !== 'object' || error === null) return null
  const { code, reason, field } = error as { code?: unknown; reason?: unknown; field?: unknown }
  if (typeof code !== 'string' || !code || typeof reason !== 'string' || !reason) return null
  return typeof field === 'string' && ERROR_FIELDS.includes(field) ? { code, reason, field: field as DataErrorField } : { code, reason }
}

/** 按状态码与响应体还原 DataError（DATA §13.1 映射表） */
function errorFromResponse(status: number, parsed: unknown): DataError {
  const body = errorBodyOf(parsed)
  if (status === 429) return new DataError(body?.reason ?? REASON.rateLimited, 'rate_limited', body?.field)
  // 非约定形状（平台网关页、HTML 错误页等）不当成身份失效，免得反复清身份
  if (!body) return new DataError(REASON.network, 'network')
  if (status === 401) return new DataError(body.reason, 'unauthorized')
  return new DataError(body.reason, body.code, body.field)
}

function validLatLng(lat: number, lng: number): boolean {
  return Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180
}

const PLACE_CITY_PATTERN = /^[\p{L} ·-]+$/u

function hasControlChar(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i)
    if (code <= 0x1f || code === 0x7f) return true
  }
  return false
}

/** 地点搜索的可选粗粒度城市偏置（DATA §19.1）：纵深清洗，拒收控制字符与数字/逗号/经纬度串，不合法返回 '' */
function sanitizePlaceCity(value: unknown): string {
  if (typeof value !== 'string') return ''
  const trimmed = value.trim()
  if (!trimmed || hasControlChar(trimmed)) return ''
  const normalized = [...normalizePostText({ title: trimmed }).title].slice(0, PLACE_CITY_MAX).join('')
  if (!normalized || !PLACE_CITY_PATTERN.test(normalized) || !/\p{L}/u.test(normalized)) return ''
  return normalized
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

  /** 演示信号上产生的回应、房间、演示帖评论留在本机，按 id 记下以便后续按 id 路由回 demo */
  const demoResponseIds = new Set<string>()
  const demoRoomIds = new Set<string>()
  const demoCommentIds = new Set<string>()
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
  const looksDemo = (id: unknown): boolean => typeof id === 'string' && id.startsWith('demo-')
  const isDemoComment = (visitorId: string, commentId: unknown): boolean =>
    typeof commentId === 'string' &&
    (looksDemo(commentId) || demoCommentIds.has(commentId) || Boolean(options.hasDemoComment?.(visitorId, commentId)))

  /** 站点访客都是真实访客：isDemo 恒为 false，站点表不存这一列（DATA §16.2） */
  const realVisitor = <T extends VisitorPublic>(visitor: T): T => ({ ...visitor, isDemo: false })

  /**
   * 站点返回的信号已带 myResponse、remaining、responseCount、initiatorIsBuddy、sourcePostId（DATA §17.5、§18.6、§30）；
   * 发起人强制 isDemo: false
   */
  const fromSite = <T extends SignalView>(signal: T): T => ({
    ...signal,
    initiator: realVisitor(signal.initiator),
    sourcePostId: typeof signal.sourcePostId === 'string' ? signal.sourcePostId : null,
  })

  /** 站点评论视图：作者与 replyTo 强制 isDemo: false */
  const fromSiteComment = (comment: CommentView): CommentView => ({
    ...comment,
    author: realVisitor(comment.author),
    replyTo: comment.replyTo ? realVisitor(comment.replyTo) : null,
    isDemo: false,
  })

  const fromSiteThread = (thread: CommentThread): CommentThread => ({
    comment: fromSiteComment(thread.comment),
    replies: (Array.isArray(thread.replies) ? thread.replies : []).map(fromSiteComment),
    replyCount: typeof thread.replyCount === 'number' ? thread.replyCount : 0,
  })

  /** 评论/回复分页参数拼成查询串；类型不对与内存实现同口径报 invalid_input「分页参数不正确」 */
  function commentPageQuery(pageOptions?: PageOptions): string {
    const opts = typeof pageOptions === 'object' && pageOptions !== null ? pageOptions : {}
    const params = new URLSearchParams()
    if (opts.cursor !== undefined && opts.cursor !== null) {
      if (typeof opts.cursor !== 'string') throw new DataError('分页参数不正确', 'invalid_input')
      params.set('cursor', opts.cursor)
    }
    if (opts.limit !== undefined && opts.limit !== null) {
      if (typeof opts.limit !== 'number' || !Number.isFinite(opts.limit)) throw new DataError('分页参数不正确', 'invalid_input')
      params.set('limit', String(Math.floor(opts.limit)))
    }
    const qs = params.toString()
    return qs ? `?${qs}` : ''
  }

  /**
   * 站点图片的显示地址（DATA §29.5，负责人 2026-11-22 定）：库里与站点响应里的 ref 是规范形式 '/api/post-images/<uuid>'，
   * 但 Qoder 网关只转发 baseUrl 之下的路径（'/api/*' 直接 404，2026-11-12 实测），所以给界面的视图一律换成
   * `${baseUrl}/post-images/<uuid>`，界面原样作 <img src>、不再换算；baseUrl 缺省 '/api' 时不变。
   * 发帖时两种形式都认，发往站点前换回规范形式
   */
  const imageSrcPrefix = `${baseUrl}/post-images/`
  const displayRef = (ref: string): string => siteImageDisplayRef(ref, baseUrl)
  const canonicalRef = (ref: unknown): unknown =>
    typeof ref === 'string' && imageSrcPrefix !== SITE_IMAGE_PREFIX && ref.startsWith(imageSrcPrefix)
      ? `${SITE_IMAGE_PREFIX}${ref.slice(imageSrcPrefix.length)}`
      : ref

  /** 站点帖子：作者是真实访客；视频在 site 模式不上传（恒 null）；commentCount、signalCount 来自站点（DATA §30） */
  const fromSitePost = (post: PostView): PostView => ({
    ...post,
    author: realVisitor(post.author),
    images: (Array.isArray(post.images) ? post.images : []).map((image) => ({ ...image, ref: displayRef(image.ref) })),
    video: null,
    isDemo: false,
    commentCount: typeof post.commentCount === 'number' ? post.commentCount : 0,
    signalCount: typeof post.signalCount === 'number' ? post.signalCount : 0,
    // V1.1-6（DATA §38.2）：站点模式不提供编辑与浏览数，恒为降级值
    editedAt: null,
    editableUntil: null,
    editsLeft: null,
    viewCount: null,
    meetCount: 0,
  })

  /** 发帖请求体：只挑契约里的字段；搜到的地点只发名字与城市（多出的字段丢弃，不发坐标） */
  function postBody(input: CreatePostInput): Record<string, unknown> {
    const raw = (input ?? {}) as CreatePostInput
    const images = Array.isArray(raw.images)
      ? raw.images.map((image) => ({ ref: canonicalRef(image?.ref), width: image?.width, height: image?.height }))
      : raw.images
    const searched = raw.searchedPlace
    const searchedPlace =
      searched && typeof searched === 'object' ? { name: (searched as SearchedPlace).name, city: (searched as SearchedPlace).city } : searched
    return {
      title: raw.title,
      text: raw.text,
      images,
      video: raw.video,
      slice: raw.slice,
      cityId: raw.cityId,
      placeId: raw.placeId,
      aspect: raw.aspect,
      searchedPlace,
    }
  }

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

  const SITE_ACCOUNT_UNAVAILABLE = '当前站点模式暂未开放账号服务，请使用本机模式或等待独立后端接入'
  const rejectSiteAccountWrite = (): never => {
    throw new DataError(SITE_ACCOUNT_UNAVAILABLE, 'not_implemented')
  }
  const toSiteGuestAccount = (visitor: Visitor): AccountView => ({
    id: visitor.id,
    isRegistered: false,
    status: 'guest',
    sliceId: null,
    name: visitor.name,
    avatarSeed: visitor.avatarSeed,
    avatarUrl: null,
    bio: '',
    ageConfirmedAt: visitor.ageConfirmedAt,
    createdAt: visitor.createdAt,
    identities: [],
    nicknameQuota: {
      limit: NICKNAME_CHANGE_LIMIT,
      remaining: NICKNAME_CHANGE_LIMIT,
      nextAvailableAt: null,
    },
    deletionRequestedAt: null,
    deletionScheduledAt: null,
    hasPassword: false,
    passwordUpdatedAt: null,
  })

  const api: DataApi = {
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
      // 引用做结构校验（DATA §27.1、§30）：演示帖 id 不发往站点，站点帖 id 随信号发出并登记转换计数
      const sourcePostId = normalizeSourcePostId(input.sourcePostId)
      const at = snapToGrid(input.lat, input.lng, SIGNAL_GRID_METERS)
      const body: Record<string, unknown> = {
        slice: input.slice,
        lat: at.lat,
        lng: at.lng,
        placeLabel: input.placeLabel,
        note: input.note,
        need: input.need,
        ttlMinutes: input.ttlMinutes,
      }
      if (sourcePostId && !looksDemo(sourcePostId)) body.sourcePostId = sourcePostId
      return fromSite(await call<SignalView>('POST', '/signals', { as: visitorId, body }))
    },

    async collapseSignal(visitorId, signalId) {
      if (await isDemoSignal(visitorId, signalId)) return demo.collapseSignal(visitorId, signalId)
      await call<{ ok: true }>('POST', `/signals/${seg(signalId)}/collapse`, { as: visitorId })
    },

    async extendSignal(visitorId, signalId, addMinutes) {
      if (await isDemoSignal(visitorId, signalId)) return demo.extendSignal(visitorId, signalId, addMinutes)
      throw new DataError('当前站点模式暂不支持信号续时', 'not_implemented')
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

    async withdrawResponse(visitorId, signalId) {
      if (await isDemoSignal(visitorId, signalId)) return demo.withdrawResponse(visitorId, signalId)
      throw new DataError('当前站点模式暂不支持撤回举手', 'not_implemented')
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

    async sendMeetMessage(visitorId, roomId, text, attachment) {
      if (attachment) {
        throw new DataError('比赛站点基线暂不支持媒体/贴纸消息', 'not_implemented')
      }
      if (await isDemoRoom(visitorId, roomId)) return demo.sendMeetMessage(visitorId, roomId, text)
      // 未确认的房间先 GET 确认，404 就不发 POST：刷新后丢了本机演示库时，演示房间的消息正文也不会出本机
      if (!siteRoomIds.has(siteRoomKey(visitorId, roomId)) && !(await siteSnapshot(visitorId, roomId))) {
        throw new DataError(REASON.roomNotFound, 'not_found')
      }
      return call<MeetMessage>('POST', `/rooms/${seg(roomId)}/messages`, { as: visitorId, body: { text } })
    },

    async leaveMeetRoom(visitorId, roomId) {
      if (await isDemoRoom(visitorId, roomId)) return demo.leaveMeetRoom(visitorId, roomId)
      throw new DataError('当前站点模式暂不支持退出接头', 'not_implemented')
    },

    async report(visitorId, input) {
      // 目标 id 不是字符串：按输入无效拒绝，不往下走（code C-8）
      if (typeof (input as { targetId?: unknown } | null)?.targetId !== 'string') {
        throw new DataError('请求内容无效', 'invalid_input')
      }
      if ((input as { targetType?: unknown } | null)?.targetType === 'dm_message') {
        throw new DataError('当前站点模式暂不支持私信', 'not_implemented')
      }
      // 演示帖与演示帖上的评论只在本机（DATA §26.1、§29.2、§30）：举报它们走本机，id 不发到站点；站点帖与站点评论走站点
      if (
        (input.targetType === 'post' && looksDemo(input.targetId)) ||
        (input.targetType === 'comment' && isDemoComment(visitorId, input.targetId))
      ) {
        await ensureLocalAuthor(visitorId)
        return demo.report(visitorId, input)
      }
      const onDemo =
        looksDemo(input.targetId) ||
        (input.targetType === 'signal'
          ? await isDemoSignal(visitorId, input.targetId)
          : await isDemoPerson(input.targetId))
      if (onDemo) {
        await ensureLocalAuthor(visitorId)
        return demo.report(visitorId, input)
      }
      const body = { targetType: input.targetType, targetId: input.targetId, reason: input.reason }
      return call('POST', '/reports', { as: visitorId, body })
    },

    async block(visitorId, targetVisitorId) {
      if (looksDemo(targetVisitorId) || (await isDemoPerson(targetVisitorId))) {
        await ensureLocalAuthor(visitorId)
        return demo.block(visitorId, targetVisitorId)
      }
      return call('POST', '/blocks', { as: visitorId, body: { targetVisitorId } })
    },

    // ---- 搭子（DATA §18.7）：演示房间、演示搭子走本机，其余走站点

    async wishBuddy(visitorId, roomId, targetVisitorId) {
      if (await isDemoRoom(visitorId, roomId)) return demo.wishBuddy(visitorId, roomId, targetVisitorId)
      return call<BuddyState>('POST', `/rooms/${seg(roomId)}/buddy`, {
        as: visitorId,
        ...(targetVisitorId ? { body: { targetVisitorId } } : {}),
      })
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

    // ---- 广场帖子（DATA §29.2）：站点帖走站点；演示帖只在本机生成，演示帖上的同感、收藏、举报继续走本机。
    // 演示帖的 id 以 demo- 开头，站点帖是 UUID，按 id 分流

    async createPost(visitorId, input) {
      return fromSitePost(await call<PostView>('POST', '/posts', { as: visitorId, body: postBody(input) }))
    },

    async listPosts(viewerId, query = {}) {
      if (query.tab === 'following') return { items: [], nextCursor: null }
      const sort = query.sort ?? 'latest'
      const cursor = query.cursor ?? null
      const cityId = query.tab === 'discover' ? null : (query.cityId ?? null)
      const body = { cityId, slice: query.slice ?? null, sort, cursor }
      // 演示帖只出现在第一页：与站点第一页按同一排序合并；之后的页只有站点帖，游标用站点的
      const [page, demos] = await Promise.all([
        call<{ items: PostView[]; nextCursor: string | null }>('POST', '/posts/list', { as: viewerId, body }),
        cursor !== null
          ? Promise.resolve([] as PostView[])
          : ensureLocalAuthor(viewerId)
              .then(() => demo.listPosts(viewerId, { ...query, cityId, cursor: null }))
              .then((local) => local.items.filter((post) => post.isDemo))
              .catch((): PostView[] => []),
      ])
      const items = [...page.items.map(fromSitePost), ...demos].sort(sort === 'hot' ? byHotPost : byLatestPost)
      return { items, nextCursor: typeof page.nextCursor === 'string' ? page.nextCursor : null }
    },

    async getPost(viewerId, postId) {
      if (looksDemo(postId)) {
        await ensureLocalAuthor(viewerId)
        return demo.getPost(viewerId, postId)
      }
      const post = await call<PostView | null>('GET', `/posts/${seg(postId)}`, { as: viewerId, nullOn404: true })
      return post && fromSitePost(post)
    },

    async deletePost(visitorId, postId) {
      if (looksDemo(postId)) {
        await ensureLocalAuthor(visitorId)
        return demo.deletePost(visitorId, postId)
      }
      await call<undefined>('DELETE', `/posts/${seg(postId)}`, { as: visitorId, empty: true })
    },

    async setPostLike(visitorId, postId, on) {
      if (looksDemo(postId)) {
        await ensureLocalAuthor(visitorId)
        return demo.setPostLike(visitorId, postId, on)
      }
      return fromSitePost(await call<PostView>('POST', `/posts/${seg(postId)}/like`, { as: visitorId, body: { on } }))
    },

    async setPostFavorite(visitorId, postId, on) {
      if (looksDemo(postId)) {
        await ensureLocalAuthor(visitorId)
        return demo.setPostFavorite(visitorId, postId, on)
      }
      return fromSitePost(await call<PostView>('POST', `/posts/${seg(postId)}/favorite`, { as: visitorId, body: { on } }))
    },

    async listMarkedPosts(visitorId, kind) {
      if (kind !== 'liked' && kind !== 'favorited') throw new DataError(REASON.postInvalid, 'invalid_input')
      const [remote, local] = await Promise.all([
        call<{ items: Array<{ at: string; post: PostView }> }>('GET', `/me/marks/${kind}`, { as: visitorId }),
        ensureLocalAuthor(visitorId)
          .then(() => demo.listMarkedPosts(visitorId, kind))
          .then((list) => list.filter((post) => post.isDemo))
          .catch((): PostView[] => []),
      ])
      // 按点的时刻合并：演示帖的时刻来自本机保留的标记（options.demoPostMarks）；拿不到时排在站点帖之后、保持本机顺序
      const demoAt = new Map<string, string>()
      try {
        for (const mark of options.demoPostMarks?.(visitorId)[kind] ?? []) demoAt.set(mark.postId, mark.at)
      } catch {
        // 没有时刻就按缺省顺序
      }
      const merged = [
        ...remote.items.map((item) => ({ at: typeof item.at === 'string' ? item.at : '', post: fromSitePost(item.post) })),
        ...local.map((post) => ({ at: demoAt.get(post.id) ?? '', post })),
      ]
      merged.sort((a, b) => b.at.localeCompare(a.at))
      return merged.slice(0, POSTS_PAGE_SIZE).map((item) => item.post)
    },

    // 评论与回复（DATA §26、§30）：演示帖的评论走本机，站点帖的评论走站点
    async createComment(visitorId, input) {
      if (typeof input !== 'object' || input === null) throw new DataError('帖子不存在', 'not_found')
      const postId = typeof input.postId === 'string' ? input.postId : ''
      if (looksDemo(postId)) {
        await ensureLocalAuthor(visitorId)
        const created = await demo.createComment(visitorId, input)
        demoCommentIds.add(created.id)
        return created
      }
      const body: Record<string, unknown> = { text: input.text }
      if (input.replyToId !== undefined) body.replyToId = input.replyToId
      return fromSiteComment(await call<CommentView>('POST', `/posts/${seg(postId || '_')}/comments`, { as: visitorId, body }))
    },
    async deleteComment(visitorId, commentId) {
      if (isDemoComment(visitorId, commentId)) {
        await ensureLocalAuthor(visitorId)
        return demo.deleteComment(visitorId, commentId)
      }
      const id = typeof commentId === 'string' && commentId ? commentId : '_'
      await call<undefined>('DELETE', `/comments/${seg(id)}`, { as: visitorId, empty: true })
    },
    async listComments(visitorId, postId, pageOptions) {
      if (typeof postId === 'string' && looksDemo(postId)) {
        await ensureLocalAuthor(visitorId)
        const page = await demo.listComments(visitorId, postId, pageOptions)
        for (const thread of page.threads) {
          demoCommentIds.add(thread.comment.id)
          for (const reply of thread.replies) demoCommentIds.add(reply.id)
        }
        return page
      }
      const id = typeof postId === 'string' && postId ? postId : '_'
      const page = await call<CommentPage>('GET', `/posts/${seg(id)}/comments${commentPageQuery(pageOptions)}`, { as: visitorId })
      return {
        threads: (Array.isArray(page.threads) ? page.threads : []).map(fromSiteThread),
        nextCursor: typeof page.nextCursor === 'string' ? page.nextCursor : null,
        total: typeof page.total === 'number' ? page.total : 0,
      }
    },
    async listReplies(visitorId, commentId, pageOptions) {
      if (isDemoComment(visitorId, commentId)) {
        await ensureLocalAuthor(visitorId)
        const page = await demo.listReplies(visitorId, commentId, pageOptions)
        for (const reply of page.replies) demoCommentIds.add(reply.id)
        return page
      }
      const id = typeof commentId === 'string' && commentId ? commentId : '_'
      const page = await call<ReplyPage>('GET', `/comments/${seg(id)}/replies${commentPageQuery(pageOptions)}`, { as: visitorId })
      return {
        replies: (Array.isArray(page.replies) ? page.replies : []).map(fromSiteComment),
        nextCursor: typeof page.nextCursor === 'string' ? page.nextCursor : null,
      }
    },

    async setCommentLike() {
      throw new DataError('当前站点模式暂不支持评论点赞', 'not_implemented')
    },

    // ---- 地点搜索（DATA §19）：直接走站点，不经本机演示库；搜索词与可选粗粒度城市名只进 POST 体，不进 URL，绝不传坐标。
    // 站点 503 的响应体是约定形状 { code: 'unavailable' }，经 errorFromResponse 原样还原成 code unavailable
    async searchPlaces(visitorId, query, options) {
      const body: { q: string; city?: string } = { q: query }
      const city = sanitizePlaceCity(options?.city)
      if (city) body.city = city
      const { items } = await call<{ items: unknown }>('POST', '/places/search', { as: visitorId, body })
      if (!Array.isArray(items)) throw new DataError(REASON.network, 'network')
      // 逐条校验（code 审查 M3-6 低-4）：坐标会进本机存储当查询原点，形状不对的条目丢弃；再吸附一次 100m 作纵深防御
      const hits: PlaceHit[] = []
      for (const item of items as unknown[]) {
        if (typeof item !== 'object' || item === null) continue
        const { id, name, detail, city, lat, lng } = item as Record<string, unknown>
        if (typeof id !== 'string' || !id || typeof name !== 'string' || !name || typeof detail !== 'string') continue
        if (typeof lat !== 'number' || typeof lng !== 'number' || !validLatLng(lat, lng)) continue
        // 城市名（DATA §29.1）：不是字符串按 ''，超长截断
        const cityName = typeof city === 'string' ? [...city].slice(0, PLACE_CITY_MAX).join('') : ''
        hits.push({ id, name, detail, city: cityName, ...snapToGrid(lat, lng, ORIGIN_GRID_METERS) })
      }
      return hits
    },

    // ---- 账号体系与引力号（DATA §32）：比赛版站点只读降级兼容，仅 updateProfile 改代号降级走 updateVisitorName
    async getAccount(visitorId) {
      const visitor = await api.getVisitor(visitorId)
      if (!visitor || visitor.isDemo) return null
      return toSiteGuestAccount(visitor)
    },

    async sendAuthCode() {
      return rejectSiteAccountWrite()
    },

    async authenticateWithCode() {
      return rejectSiteAccountWrite()
    },

    async upgradeGuestAccount() {
      return rejectSiteAccountWrite()
    },

    async bindIdentity() {
      return rejectSiteAccountWrite()
    },

    async verifyOldIdentityForRebind() {
      return rejectSiteAccountWrite()
    },

    async rebindIdentity() {
      return rejectSiteAccountWrite()
    },

    async unbindIdentity() {
      return rejectSiteAccountWrite()
    },

    async updateProfile(visitorId, input) {
      if (typeof input !== 'object' || input === null) {
        throw new DataError('请求内容无效', 'invalid_input')
      }
      if ((input as Record<string, unknown>).sliceId !== undefined) {
        throw new DataError('引力号一经生成永久不可修改', 'forbidden', 'sliceId')
      }
      if (input.bio !== undefined || input.avatarUrl !== undefined || input.avatarSeed !== undefined) {
        return rejectSiteAccountWrite()
      }
      if (input.name !== undefined) {
        const visitor = await api.updateVisitorName(visitorId, input.name)
        return toSiteGuestAccount(visitor)
      }
      const account = await api.getAccount(visitorId)
      if (!account) throw new DataError('访客不存在', 'not_found')
      return account
    },

    async checkSliceIdAvailability(sliceId) {
      const info = inspectSliceId(sliceId)
      return { ...info, available: info.valid }
    },

    async adminAssignSliceId() {
      throw new DataError('无管理员权限', 'forbidden')
    },

    async requestAccountDeletion() {
      return rejectSiteAccountWrite()
    },

    async cancelAccountDeletion() {
      return rejectSiteAccountWrite()
    },

    // ---- 引力号密码登录（DATA §39.2）：站点模式一律 not_implemented，getAccount 恒 hasPassword=false
    async setPassword() {
      return rejectSiteAccountWrite()
    },

    async startPasswordLogin() {
      return rejectSiteAccountWrite()
    },

    async completePasswordLogin() {
      return rejectSiteAccountWrite()
    },

    // ---- 个人主页与关注 / 粉丝 / 互关（DATA §33.5）：历史比赛版站点只读降级兼容
    async getUserProfile(viewerId, handle): Promise<UserProfileView | null> {
      const trimmed = typeof handle === 'string' ? handle.trim() : ''
      if (!trimmed || isValidSliceId(normalizeSliceId(trimmed))) return null
      const visitor = await api.getVisitor(trimmed)
      if (!visitor) return null
      return {
        visitor: {
          id: visitor.id,
          name: visitor.name,
          avatarSeed: visitor.avatarSeed,
          isDemo: visitor.isDemo,
        },
        sliceId: null,
        bio: '',
        isRegistered: false,
        isMe: visitor.id === viewerId,
        isDemo: visitor.isDemo,
        followListsHidden: false,
        counts: { followingCount: 0, followerCount: 0, mutualCount: 0 },
        relation: { isFollowing: false, isFollower: false, isMutual: false, isBuddy: false },
        postCount: 0,
        createdAt: visitor.createdAt,
      }
    },

    async listUserPosts() {
      return { items: [], nextCursor: null }
    },

    async followUser() {
      throw new DataError('当前站点模式暂未开放关注服务，请使用本机模式或等待独立后端接入', 'not_implemented')
    },

    async unfollowUser() {
      throw new DataError('当前站点模式暂未开放关注服务，请使用本机模式或等待独立后端接入', 'not_implemented')
    },

    async listFollows() {
      return { items: [], nextCursor: null, total: 0 }
    },

    async getSocialCounts() {
      return { followingCount: 0, followerCount: 0, mutualCount: 0 }
    },

    async getSocialRelations() {
      return {}
    },

    // ---- 互动通知（DATA §34.4）：站点模式不提供真实通知，只做空实现；设置不持久化，恒为默认
    async listNotifications(): Promise<NotificationPage> {
      return { items: [], nextCursor: null }
    },

    async getNotificationUnread(): Promise<NotificationUnread> {
      return { total: 0, comments: 0, reactions: 0, follows: 0, conversions: 0, system: 0 }
    },

    async markNotificationsRead(): Promise<NotificationUnread> {
      return { total: 0, comments: 0, reactions: 0, follows: 0, conversions: 0, system: 0 }
    },

    async getNotificationSettings(): Promise<NotificationSettings> {
      return { comments: false, reactions: false, follows: false, conversions: false, system: false }
    },

    async setNotificationSettings(): Promise<NotificationSettings> {
      return { comments: false, reactions: false, follows: false, conversions: false, system: false }
    },

    async getCommentContext(): Promise<CommentContext | null> {
      return null
    },

    // ---- 文字私信与消息请求梯度（DATA §35.4）：站点模式降级空实现，绝不读写 localStorage
    async getDirectPeerState(): Promise<DirectPeerState> {
      return { peer: null, conversation: null, mode: 'unavailable', maxLength: 0, reason: '当前站点模式暂不支持私信' }
    },

    async listDirectConversations(): Promise<DirectConversationPage> {
      return { items: [], nextCursor: null }
    },

    async getDirectConversation(): Promise<DirectConversationView | null> {
      return null
    },

    async listDirectMessages(): Promise<DirectMessagePage> {
      return { items: [], nextCursor: null }
    },

    async sendDirectMessage() {
      throw new DataError('当前站点模式暂不支持私信', 'not_implemented')
    },

    async markDirectConversationRead(): Promise<DmUnread> {
      return { normal: 0, requests: 0 }
    },

    async ignoreDirectRequest() {
      throw new DataError('当前站点模式暂不支持私信', 'not_implemented')
    },

    async deleteDirectConversation() {
      throw new DataError('当前站点模式暂不支持私信', 'not_implemented')
    },

    async getDmUnread(): Promise<DmUnread> {
      return { normal: 0, requests: 0 }
    },

    async getDmRequestPolicy(): Promise<DmRequestPolicy> {
      return 'everyone'
    },

    async setDmRequestPolicy() {
      throw new DataError('当前站点模式暂不支持私信', 'not_implemented')
    },

    // ---- 隐私与安全中心与用户昵称搜索（DATA §36.3）：站点模式安全降级，绝不读写 localStorage
    async unblock() {
      throw new DataError('当前站点模式暂不支持此隐私设置', 'not_implemented')
    },

    async listBlockedUsers(): Promise<BlockedUserPage> {
      return { items: [], nextCursor: null, total: 0 }
    },

    async getPrivacySettings(): Promise<PrivacySettings> {
      return { hideFollowLists: false, hideFromNicknameSearch: false }
    },

    async setPrivacySettings() {
      throw new DataError('当前站点模式暂不支持此隐私设置', 'not_implemented')
    },

    async searchUsers(): Promise<UserSearchPage> {
      return { items: [], nextCursor: null }
    },

    // 帖子搜索（DATA §37.2）：站点模式只做空结果降级，不发请求、不读写 localStorage
    async searchPosts(): Promise<PostSearchPage> {
      return { items: [], nextCursor: null }
    },

    // 限时编辑、浏览数与组局足迹（DATA §38.2）：站点模式降级，不发请求、不读写 localStorage
    async editPost(): Promise<PostView> {
      throw new DataError('当前站点模式暂不支持编辑帖子', 'not_implemented')
    },

    async recordPostView(): Promise<void> {
      // 静默返回
    },

    async getMyFootprint(): Promise<FootprintView> {
      return {
        totalMeets: 0,
        monthMeets: 0,
        slices: [],
        buddyCount: 0,
        recent: [],
        achievements: ACHIEVEMENT_KEYS.map((key) => ({ key, unlockedAt: null, isDemo: false })),
      }
    },

    async submitPostFeedback() {
      throw new DataError('当前站点模式暂不支持此操作', 'not_implemented')
    },
  }
  return api
}

export interface SitePostImageUploaderOptions {
  /** 缺省 '/api'；与 createSiteApi 的 baseUrl 相同 */
  baseUrl?: string
  getKey: (visitorId: string) => string | null
  fetch?: typeof fetch
  /** 缺省 60000：上传实测约 55KB/s（DATA §28.4），300KB 一张要 5–6 秒 */
  timeoutMs?: number
}

/** 上传的图片：原始字节与类型（只收 WebP、JPEG） */
export type SitePostImageBody = Blob | ArrayBuffer | Uint8Array

export type SitePostImageUploader = (
  visitorId: string,
  body: SitePostImageBody,
  contentType: 'image/webp' | 'image/jpeg',
) => Promise<PostImage>

/**
 * site 模式逐张上传帖子图片（DATA §29.3、§29.5）：POST {baseUrl}/post-images，请求体是图片原始字节。
 * 成功返回 { ref: `${baseUrl}/post-images/<uuid>`, width, height }（显示形式，原样作 <img src> 并放进 createPost 的 images）；宽高是服务端读出的。
 * 失败以 DataError reject：413 → payload_too_large，400 → invalid_input（含「图片里带有位置等信息」），
 * 503 → unavailable（「图片空间已满」），429 → rate_limited，连不上或超时 → network
 */
export function createSitePostImageUploader(options: SitePostImageUploaderOptions): SitePostImageUploader {
  const baseUrl = (options.baseUrl ?? '/api').replace(/\/+$/, '')
  const timeoutMs = options.timeoutMs ?? 60_000
  const doFetch: typeof fetch = options.fetch ?? ((input, init) => globalThis.fetch(input, init))

  return async (visitorId, body, contentType) => {
    const key = visitorId ? options.getKey(visitorId) : null
    if (!visitorId || !key) throw new DataError(REASON.unauthorized, 'unauthorized')
    if (contentType !== 'image/webp' && contentType !== 'image/jpeg') throw new DataError('图片格式不支持，换一张再试', 'invalid_input')
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    let status: number
    let text: string
    try {
      const res = await doFetch(`${baseUrl}/post-images`, {
        method: 'POST',
        headers: { accept: 'application/json', 'content-type': contentType, 'x-gs-visitor': visitorId, 'x-gs-key': key },
        body: body as BodyInit,
        credentials: 'omit',
        cache: 'no-store',
        signal: controller.signal,
      })
      status = res.status
      text = await res.text()
    } catch {
      throw new DataError(REASON.network, 'network')
    } finally {
      clearTimeout(timer)
    }
    let parsed: unknown
    try {
      parsed = text ? JSON.parse(text) : undefined
    } catch {
      parsed = undefined
    }
    if (status !== 201) throw errorFromResponse(status, parsed)
    const { ref, width, height } = (parsed ?? {}) as { ref?: unknown; width?: unknown; height?: unknown }
    const side = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 4096
    if (typeof ref !== 'string' || !SITE_IMAGE_UUID.test(ref) || !side(width) || !side(height)) {
      throw new DataError(REASON.network, 'network')
    }
    // 给显示形式（DATA §29.5）：界面原样作预览与 createPost 的 images，适配器发帖时换回规范形式
    return { ref: siteImageDisplayRef(ref, baseUrl), width, height }
  }
}
