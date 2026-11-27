/**
 * 站点实现的契约工厂与测试线束（docs/DATA.md §12.1、§12.5、§12.6）。
 *
 * createSiteHarness：把 sites/functions/routes.mjs 的 application 接到假数据库与可控时钟上，
 *   提供原始请求入口 raw()（站点专属用例用）和一个走 HTTP 的 DataApi 适配器 api（契约套件用）。
 * createSiteImpl：把线束包成 ContractImpl，与内存实现跑同一组 defineContractSuite。
 *
 * 适配器只是测试用的最小 DataApi（M2-4 的 src/data createSiteApi 落地后，可改为用它并注入 fetch → handler）。
 * 约定：请求同源（https://gs.test，带 Origin）、路径前缀 /api、身份头 X-GS-Visitor / X-GS-Key；
 * 失败体 {error:{code,reason,field?}} 还原成 DataError(reason, code, field)。
 * createSiteApiImpl 另用真实的 src/data createSiteApi（注入 fetch → handler）跑同一组契约套件（M2-4）。
 */
import { createLocalApi, type DataApi } from '@/data/api'
import { createSiteApi } from '@/data/site'
import { inspectSliceId, isValidSliceId, normalizeSliceId } from '@/lib/sliceId'
import {
  ACHIEVEMENT_KEYS,
  DataError,
  NICKNAME_CHANGE_LIMIT,
  createMemoryStore,
  type BlockedUserPage,
  type EmitField,
  type EmitSignalInput,
  type EnsureVisitorInput,
  type FootprintView,
  type NearbyQuery,
  type PrivacySettings,
  type UserProfileView,
  type PostSearchPage,
  type UserSearchPage,
  type Visitor,
} from '@/data/store'
import type { ContractCtx, ContractImpl } from './contract-suite'
import { TestBackendError, createFakeSiteDb, type FakeSiteDb } from './fake-site-db'

export const SITE_ORIGIN = 'https://gs.test'

export interface SiteHandlerContext {
  request: Request
}
export type SiteHandler = (ctx: SiteHandlerContext) => Promise<Response>

export interface SiteApplicationDeps {
  db: unknown
  BackendError: new (code: string, status?: number) => Error
  now: () => number
  randomBytes?: (n: number) => Uint8Array
  dev: boolean
  fetch?: typeof fetch
  amapKey?: string
  imageChunkBytes?: number
  imageTotalLimit?: number
}
export type SiteApplication = (deps: SiteApplicationDeps) => SiteHandler

export interface Identity {
  id: string
  key: string
}

export interface RawOptions {
  identity?: Identity | null
  headers?: Record<string, string>
  /** JSON 体；与 rawBody 二选一 */
  body?: unknown
  rawBody?: BodyInit
  /** 缺省同源 Origin；传 null 表示不带 Origin */
  origin?: string | null
  /** 缺省 application/json（有体时） */
  contentType?: string | null
  base?: string
}

export interface SiteHarness {
  fake: FakeSiteDb
  handler: SiteHandler
  now(): number
  advance(ms: number): void
  newIdentity(): Identity
  raw(method: string, path: string, opts?: RawOptions): Promise<Response>
  /** 注册并返回服务端 Visitor */
  register(identity: Identity, opts?: { ageConfirmed?: boolean; avatarSeed?: string }): Promise<Visitor>
  /** 注册一个新访客（已确认 18 岁，默认） */
  newVisitor(ageConfirmed?: boolean): Promise<{ identity: Identity; visitor: Visitor }>
  api: DataApi
  identities: Map<string, Identity>
}

export interface HarnessOptions {
  application: SiteApplication
  fake?: FakeSiteDb
  /** 缺省固定为 2026-11-06T12:00:00Z，与内存实现的 FIXED_NOW 一致 */
  startMs?: number
  dev?: boolean
  /** 覆盖传给 application 的 db（测 db 抛异常用） */
  db?: unknown
  randomBytes?: (n: number) => Uint8Array
  /** health 的高德探测用；缺省为不触网的假实现（记录在 amapProbes） */
  fetch?: typeof fetch
  /** 高德 Key（假值）；缺省不配，searchPlaces 返回 503 */
  amapKey?: string
  /** 图片分块大小（原始字节）与全站图片字节上限，测多块与 503 用 */
  imageChunkBytes?: number
  imageTotalLimit?: number
}

/** 假的外网 fetch：测试里绝不能真的请求高德 */
export const noNetworkFetch: typeof fetch = async () => new Response('{}', { status: 200 })

const SITE_PLACE_QUERIES = { some: '人民广场', many: '大', none: 'zzz不存在的地方', dup: '重复' }
export const FAKE_AMAP_KEY = 'test-amap-key-0000000000000000'

/**
 * 契约套件用的假高德：关键字「大」返回 14 个不同的 POI（测最多 10 条），含「不存在」返回空，其余返回 2 条；
 * 地理编码一律为空。记录所有请求 URL，绝不触网。
 */
export function createContractAmapFetch(): typeof fetch {
  return (async (input: unknown) => {
    const url = new URL(String(input))
    const ok = (extra: object) => new Response(JSON.stringify({ status: '1', info: 'OK', infocode: '10000', ...extra }), { status: 200 })
    if (url.pathname === '/v3/geocode/geo') return ok({ count: '0', geocodes: [] })
    const kw = url.searchParams.get('keywords') ?? ''
    if (kw === '重复') {
      // 名称与吸附后坐标都相同的只留一条；名称相同但坐标不同、坐标相同但名称不同的各自保留
      const poi = (name: string, location: string) => ({ id: name + location, name, address: '', pname: [], cityname: [], adname: [], location })
      return ok({
        count: '5',
        pois: [
          poi('重复点', '121.475164,31.228816'), poi('重复点', '121.475164,31.228816'), poi('重复点', '121.475170,31.228820'),
          poi('重复点', '121.575164,31.328816'), poi('另一个名字', '121.475164,31.228816'),
        ],
      })
    }
    const n = kw === '大' ? 14 : kw.includes('不存在') ? 0 : 2
    const pois = Array.from({ length: n }, (_, i) => ({
      id: `B${i}`, name: `${kw}地点${i + 1}`, address: '某路1号', pname: '上海市', cityname: '上海市', adname: '黄浦区',
      location: `${(121.4 + i * 0.01).toFixed(6)},${(31.2 + i * 0.01).toFixed(6)}`,
    }))
    return ok({ count: String(n), pois })
  }) as unknown as typeof fetch
}

const START = Date.UTC(2026, 10, 6, 12, 0, 0)

function b64url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64url')
}

export function createSiteHarness(options: HarnessOptions): SiteHarness {
  const fake = options.fake ?? createFakeSiteDb()
  let t = options.startMs ?? START
  const handler = options.application({
    db: options.db ?? fake.client,
    BackendError: TestBackendError,
    now: () => t,
    randomBytes: options.randomBytes,
    dev: options.dev ?? true,
    fetch: options.fetch ?? noNetworkFetch,
    amapKey: options.amapKey,
    imageChunkBytes: options.imageChunkBytes,
    imageTotalLimit: options.imageTotalLimit,
  })
  const identities = new Map<string, Identity>()

  const newIdentity = (): Identity => ({
    id: crypto.randomUUID(),
    key: b64url(crypto.getRandomValues(new Uint8Array(32))),
  })

  async function raw(method: string, path: string, opts: RawOptions = {}): Promise<Response> {
    const headers = new Headers(opts.headers)
    if (opts.identity) {
      headers.set('x-gs-visitor', opts.identity.id)
      headers.set('x-gs-key', opts.identity.key)
    }
    const origin = opts.origin === undefined ? SITE_ORIGIN : opts.origin
    if (origin !== null) headers.set('origin', origin)
    let body: BodyInit | undefined
    if (opts.rawBody !== undefined) body = opts.rawBody
    else if (opts.body !== undefined) body = JSON.stringify(opts.body)
    if (body !== undefined && opts.contentType !== null && !headers.has('content-type')) {
      headers.set('content-type', opts.contentType ?? 'application/json')
    }
    const init: RequestInit & { duplex?: 'half' } = { method, headers, body }
    if (body instanceof ReadableStream) init.duplex = 'half'
    const request = new Request(`${opts.base ?? SITE_ORIGIN}${path}`, init)
    return handler({ request })
  }

  async function register(identity: Identity, opts: { ageConfirmed?: boolean; avatarSeed?: string } = {}): Promise<Visitor> {
    identities.set(identity.id, identity)
    const body: Record<string, unknown> = {}
    if (opts.ageConfirmed !== undefined) body.ageConfirmed = opts.ageConfirmed
    if (opts.avatarSeed !== undefined) body.avatarSeed = opts.avatarSeed
    const res = await raw('POST', '/api/visitors', { identity, body })
    return (await unwrap(res)) as Visitor
  }

  async function newVisitor(ageConfirmed = true) {
    const identity = newIdentity()
    const visitor = await register(identity, ageConfirmed ? { ageConfirmed: true } : {})
    return { identity, visitor }
  }

  async function unwrap(res: Response): Promise<unknown> {
    const text = await res.text()
    const parsed = ((): unknown => {
      try {
        return text ? JSON.parse(text) : null
      } catch {
        return null
      }
    })()
    if (!res.ok) {
      const err = (parsed as { error?: { code?: string; reason?: string; field?: EmitField } } | null)?.error
      throw new DataError(err?.reason ?? `请求失败（${res.status}）`, err?.code, err?.field)
    }
    return parsed
  }

  const need = (id: string): Identity => {
    const identity = identities.get(id)
    if (!identity) throw new DataError('身份校验失败，请重新进入', 'unauthorized')
    return identity
  }

  /** 与 src/data createSiteApi 一致（DATA §16.1、§16.2、§30）：站点返回补 remaining = need，发起人与访客补 isDemo: false */
  const asSignal = (raw: unknown): never => {
    const sv = raw as { need: number; remaining?: number; initiator: object; myResponse?: unknown; sourcePostId?: unknown }
    return {
      ...sv,
      remaining: sv.remaining ?? sv.need,
      myResponse: sv.myResponse ?? null,
      sourcePostId: typeof sv.sourcePostId === 'string' ? sv.sourcePostId : null,
      initiator: { ...sv.initiator, isDemo: false },
    } as never
  }
  const asPost = (raw: unknown): never => {
    const pv = raw as { author: object }
    // V1.1-6（DATA §38.2）：站点帖子 5 个新视图字段恒为降级值
    return { ...pv, isDemo: false, author: { ...pv.author, isDemo: false }, editedAt: null, editableUntil: null, editsLeft: null, viewCount: null, meetCount: 0 } as never
  }
  const asComment = (raw: unknown): never => {
    const cv = raw as { author: object; replyTo?: object | null }
    return {
      ...cv,
      isDemo: false,
      author: { ...cv.author, isDemo: false },
      replyTo: cv.replyTo ? { ...cv.replyTo, isDemo: false } : null,
    } as never
  }
  const asVisitor = (raw: unknown): Visitor => ({ ...(raw as Visitor), isDemo: false })

  const asRoom = (raw: unknown): never => {
    const room = raw as { peer: object }
    return { ...room, isDemo: false, peer: { ...room.peer, isDemo: false } } as never
  }
  const snapshot = async (visitorId: string, roomId: string): Promise<{ room: never; messages: never[] } | null> => {
    const res = await raw('GET', `/api/rooms/${roomId}`, { identity: need(visitorId) })
    if (res.status === 404) return null
    const out = (await unwrap(res)) as { room: object; messages: never[] }
    return { room: asRoom(out.room), messages: out.messages }
  }

  const SITE_ACCOUNT_UNAVAILABLE = '当前站点模式暂未开放账号服务，请使用本机模式或等待独立后端接入'
  const rejectSiteAccountWrite = (): never => {
    throw new DataError(SITE_ACCOUNT_UNAVAILABLE, 'not_implemented')
  }
  const toSiteGuestAccount = (visitor: Visitor) => ({
    id: visitor.id,
    isRegistered: false,
    status: 'guest' as const,
    sliceId: null,
    name: visitor.name,
    avatarSeed: visitor.avatarSeed,
    avatarUrl: null,
    bio: '',
    ageConfirmedAt: visitor.ageConfirmedAt,
    createdAt: visitor.createdAt,
    identities: [],
    nicknameQuota: { limit: NICKNAME_CHANGE_LIMIT, remaining: NICKNAME_CHANGE_LIMIT, nextAvailableAt: null },
    deletionRequestedAt: null,
    deletionScheduledAt: null,
    hasPassword: false,
    passwordUpdatedAt: null,
  })

  const api: DataApi = {
    async ensureVisitor(input: EnsureVisitorInput = {}) {
      const identity = input.id ? need(input.id) : newIdentity()
      identities.set(identity.id, identity)
      const body: Record<string, unknown> = {}
      if (input.avatarSeed) body.avatarSeed = input.avatarSeed
      if (input.ageConfirmedAt) body.ageConfirmed = true
      return asVisitor(await unwrap(await raw('POST', '/api/visitors', { identity, body })))
    },
    async getVisitor(visitorId) {
      const asSelf = identities.get(visitorId)
      const viewer = asSelf ?? identities.values().next().value
      if (!viewer) throw new DataError('身份校验失败，请重新进入')
      const res = await raw('GET', `/api/visitors/${visitorId}`, { identity: viewer })
      if (res.status === 404) return null
      return asVisitor(await unwrap(res))
    },
    async updateVisitorName(visitorId, name) {
      return asVisitor(await unwrap(await raw('PATCH', '/api/visitors/me', { identity: need(visitorId), body: { name } })))
    },
    async getNearbySignals(viewerId, query: NearbyQuery) {
      const body = { slice: query.slice, lat: query.origin.lat, lng: query.origin.lng, radius: query.radiusMeters }
      const out = (await unwrap(await raw('POST', '/api/signals/nearby', { identity: need(viewerId), body }))) as { items: never[] }
      return out.items.map(asSignal)
    },
    async emitSignal(visitorId, input: EmitSignalInput) {
      const { isDemo: _ignored, ...body } = input
      return asSignal(await unwrap(await raw('POST', '/api/signals', { identity: need(visitorId), body })))
    },
    async collapseSignal(visitorId, signalId) {
      await unwrap(await raw('POST', `/api/signals/${signalId}/collapse`, { identity: need(visitorId), body: {} }))
    },
    async extendSignal() {
      throw new DataError('当前站点模式暂不支持信号续时', 'not_implemented')
    },
    async getSignal(viewerId, signalId) {
      const res = await raw('GET', `/api/signals/${signalId}`, { identity: need(viewerId) })
      if (res.status === 404) return null
      return asSignal(await unwrap(res))
    },
    async listMySignals(visitorId) {
      const out = (await unwrap(await raw('GET', '/api/me/signals', { identity: need(visitorId) }))) as { items: never[] }
      return out.items.map(asSignal)
    },
    async respond(visitorId, signalId) {
      return (await unwrap(await raw('POST', `/api/signals/${signalId}/responses`, { identity: need(visitorId), body: {} }))) as never
    },
    async withdrawResponse() {
      throw new DataError('当前站点模式暂不支持撤回举手', 'not_implemented')
    },
    async listResponses(viewerId, signalId) {
      const out = (await unwrap(await raw('GET', `/api/signals/${signalId}/responses`, { identity: need(viewerId) }))) as {
        items: Array<{ responder: object }>
      }
      return out.items.map((r) => ({ ...r, responder: { ...r.responder, isDemo: false } })) as never
    },
    async accept(visitorId, responseId) {
      return (await unwrap(await raw('POST', `/api/responses/${responseId}/accept`, { identity: need(visitorId), body: {} }))) as never
    },
    async decline(visitorId, responseId) {
      return (await unwrap(await raw('POST', `/api/responses/${responseId}/decline`, { identity: need(visitorId), body: {} }))) as never
    },
    async getMeetRoom(visitorId, signalId) {
      const res = await raw('GET', `/api/signals/${signalId}/room`, { identity: need(visitorId) })
      if (res.status === 404) return null
      return (await unwrap(res)) as never
    },
    async getMeetRoomById(visitorId, roomId) {
      return (await snapshot(visitorId, roomId))?.room ?? null
    },
    getMeetRoomSnapshot: (visitorId, roomId) => snapshot(visitorId, roomId),
    async listMyMeetRooms(visitorId) {
      const out = (await unwrap(await raw('GET', '/api/rooms', { identity: need(visitorId) }))) as { items: Array<{ peer: object }> }
      return out.items.map(asRoom) as never
    },
    async listMeetMessages(visitorId, roomId) {
      const out = (await unwrap(await raw('GET', `/api/rooms/${roomId}/messages`, { identity: need(visitorId) }))) as { items: never[] }
      return out.items
    },
    async sendMeetMessage(visitorId, roomId, text) {
      return (await unwrap(await raw('POST', `/api/rooms/${roomId}/messages`, { identity: need(visitorId), body: { text } }))) as never
    },
    async leaveMeetRoom() {
      throw new DataError('当前站点模式暂不支持退出接头', 'not_implemented')
    },
    async report(visitorId, input) {
      return (await unwrap(await raw('POST', '/api/reports', { identity: need(visitorId), body: input }))) as never
    },
    async block(visitorId, targetVisitorId) {
      return (await unwrap(await raw('POST', '/api/blocks', { identity: need(visitorId), body: { targetVisitorId } }))) as never
    },
    async wishBuddy(visitorId, roomId) {
      return (await unwrap(await raw('POST', `/api/rooms/${roomId}/buddy`, { identity: need(visitorId), body: {} }))) as never
    },
    async listBuddies(visitorId) {
      const out = (await unwrap(await raw('GET', '/api/buddies', { identity: need(visitorId) }))) as { items: Array<{ peer: object }> }
      return out.items.map((b) => ({ ...b, isDemo: false, peer: { ...b.peer, isDemo: false } })) as never
    },
    async removeBuddy(visitorId, peerId) {
      await unwrap(await raw('DELETE', `/api/buddies/${peerId}`, { identity: need(visitorId) }))
    },
    async searchPlaces(visitorId, query, options) {
      const body: { q: string; city?: string } = { q: query }
      if (options?.city !== undefined) body.city = options.city
      const out = (await unwrap(await raw('POST', '/api/places/search', { identity: need(visitorId), body }))) as { items: never[] }
      return out.items
    },
    // 帖子走站点（DATA §29）：服务端视图不带 isDemo，补 author.isDemo / isDemo: false
    async createPost(visitorId, input) {
      const { video: _v, ...body } = input as unknown as Record<string, unknown>
      void _v
      return asPost(await unwrap(await raw('POST', '/api/posts', { identity: need(visitorId), body: input.video ? input : body })))
    },
    async listPosts(visitorId, query = {}) {
      const out = (await unwrap(await raw('POST', '/api/posts/list', { identity: need(visitorId), body: query }))) as { items: unknown[]; nextCursor: string | null }
      return { items: out.items.map(asPost), nextCursor: out.nextCursor }
    },
    async getPost(visitorId, postId) {
      const res = await raw('GET', `/api/posts/${postId}`, { identity: need(visitorId) })
      if (res.status === 404) return null
      return asPost(await unwrap(res))
    },
    async deletePost(visitorId, postId) {
      await unwrap(await raw('DELETE', `/api/posts/${postId}`, { identity: need(visitorId) }))
    },
    async setPostLike(visitorId, postId, on) {
      return asPost(await unwrap(await raw('POST', `/api/posts/${postId}/like`, { identity: need(visitorId), body: { on } })))
    },
    async setPostFavorite(visitorId, postId, on) {
      return asPost(await unwrap(await raw('POST', `/api/posts/${postId}/favorite`, { identity: need(visitorId), body: { on } })))
    },
    async listMarkedPosts(visitorId, kind) {
      const out = (await unwrap(await raw('GET', `/api/me/marks/${kind}`, { identity: need(visitorId) }))) as { items: Array<{ post: unknown }> }
      return out.items.map((i) => asPost(i.post))
    },
    async createComment(visitorId, input) {
      const body: Record<string, unknown> = { text: input.text }
      if (input.replyToId !== undefined) body.replyToId = input.replyToId
      return asComment(await unwrap(await raw('POST', `/api/posts/${encodeURIComponent(input.postId || '_')}/comments`, { identity: need(visitorId), body })))
    },
    async deleteComment(visitorId, commentId) {
      await unwrap(await raw('DELETE', `/api/comments/${encodeURIComponent(commentId || '_')}`, { identity: need(visitorId) }))
    },
    async listComments(visitorId, postId, opts = {}) {
      const qs = new URLSearchParams()
      if (opts.cursor !== undefined && opts.cursor !== null) qs.set('cursor', String(opts.cursor))
      if (opts.limit !== undefined && opts.limit !== null) qs.set('limit', String(opts.limit))
      const q = qs.toString() ? `?${qs}` : ''
      const out = (await unwrap(await raw('GET', `/api/posts/${encodeURIComponent(postId || '_')}/comments${q}`, { identity: need(visitorId) }))) as {
        threads: Array<{ comment: unknown; replies: unknown[]; replyCount: number }>
        nextCursor: string | null
        total: number
      }
      return {
        threads: out.threads.map((t) => ({ comment: asComment(t.comment), replies: t.replies.map(asComment), replyCount: t.replyCount })),
        nextCursor: out.nextCursor,
        total: out.total,
      }
    },
    async listReplies(visitorId, commentId, opts = {}) {
      const qs = new URLSearchParams()
      if (opts.cursor !== undefined && opts.cursor !== null) qs.set('cursor', String(opts.cursor))
      if (opts.limit !== undefined && opts.limit !== null) qs.set('limit', String(opts.limit))
      const q = qs.toString() ? `?${qs}` : ''
      const out = (await unwrap(await raw('GET', `/api/comments/${encodeURIComponent(commentId || '_')}/replies${q}`, { identity: need(visitorId) }))) as {
        replies: unknown[]
        nextCursor: string | null
      }
      return { replies: out.replies.map(asComment), nextCursor: out.nextCursor }
    },
    async setCommentLike() {
      throw new DataError('当前站点模式暂不支持评论点赞', 'not_implemented')
    },

    // ---- 账号体系与引力号（DATA §32）：与 src/data/site.ts 对齐——getAccount 降级 guest、
    // updateProfile 仅改代号降级走 updateVisitorName、checkSliceIdAvailability 返回 available: info.valid、
    // adminAssignSliceId forbidden、其余写接口 not_implemented
    async getAccount(visitorId) {
      const visitor = await api.getVisitor(visitorId)
      if (!visitor || visitor.isDemo) return null
      return toSiteGuestAccount(visitor)
    },
    async sendAuthCode() { return rejectSiteAccountWrite() },
    async authenticateWithCode() { return rejectSiteAccountWrite() },
    async upgradeGuestAccount() { return rejectSiteAccountWrite() },
    async bindIdentity() { return rejectSiteAccountWrite() },
    async verifyOldIdentityForRebind() { return rejectSiteAccountWrite() },
    async rebindIdentity() { return rejectSiteAccountWrite() },
    async unbindIdentity() { return rejectSiteAccountWrite() },
    async setPassword() { return rejectSiteAccountWrite() },
    async startPasswordLogin() { return rejectSiteAccountWrite() },
    async completePasswordLogin() { return rejectSiteAccountWrite() },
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
    async requestAccountDeletion() { return rejectSiteAccountWrite() },
    async cancelAccountDeletion() { return rejectSiteAccountWrite() },

    // ---- 个人主页与关注 / 粉丝 / 互关（DATA §33.5）：与 src/data/site.ts 对齐只读降级兼容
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
    async listUserPosts() { return { items: [], nextCursor: null } },
    async followUser() {
      throw new DataError('当前站点模式暂未开放关注服务，请使用本机模式或等待独立后端接入', 'not_implemented')
    },
    async unfollowUser() {
      throw new DataError('当前站点模式暂未开放关注服务，请使用本机模式或等待独立后端接入', 'not_implemented')
    },
    async listFollows() { return { items: [], nextCursor: null, total: 0 } },
    async getSocialCounts() { return { followingCount: 0, followerCount: 0, mutualCount: 0 } },
    async getSocialRelations() { return {} },

    // ---- 互动通知（DATA §34.4）：与 src/data/site.ts 对齐的空实现
    async listNotifications() { return { items: [], nextCursor: null } },
    async getNotificationUnread() { return { total: 0, comments: 0, reactions: 0, follows: 0, conversions: 0, system: 0 } },
    async markNotificationsRead() { return { total: 0, comments: 0, reactions: 0, follows: 0, conversions: 0, system: 0 } },
    async getNotificationSettings() { return { comments: false, reactions: false, follows: false, conversions: false, system: false } },
    async setNotificationSettings() { return { comments: false, reactions: false, follows: false, conversions: false, system: false } },
    async getCommentContext() { return null },

    // ---- 文字私信与消息请求梯度（DATA §35.4）：与 src/data/site.ts 对齐的降级空实现
    async getDirectPeerState() {
      return { peer: null, conversation: null, mode: 'unavailable', maxLength: 0, reason: '当前站点模式暂不支持私信' }
    },
    async listDirectConversations() { return { items: [], nextCursor: null } },
    async getDirectConversation() { return null },
    async listDirectMessages() { return { items: [], nextCursor: null } },
    async sendDirectMessage() {
      throw new DataError('当前站点模式暂不支持私信', 'not_implemented')
    },
    async markDirectConversationRead() { return { normal: 0, requests: 0 } },
    async ignoreDirectRequest() {
      throw new DataError('当前站点模式暂不支持私信', 'not_implemented')
    },
    async deleteDirectConversation() {
      throw new DataError('当前站点模式暂不支持私信', 'not_implemented')
    },
    async getDmUnread() { return { normal: 0, requests: 0 } },
    async getDmRequestPolicy() { return 'everyone' },
    async setDmRequestPolicy() {
      throw new DataError('当前站点模式暂不支持私信', 'not_implemented')
    },

    // ---- 隐私与安全中心与用户昵称搜索（DATA §36.3）：与 src/data/site.ts 对齐的降级空实现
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
    async searchPosts(): Promise<PostSearchPage> {
      return { items: [], nextCursor: null }
    },
    // ---- 限时编辑、浏览数与组局足迹（DATA §38.2）：与 src/data/site.ts 对齐的降级实现
    async editPost() {
      throw new DataError('当前站点模式暂不支持编辑帖子', 'not_implemented')
    },
    async recordPostView() { /* 静默返回 */ },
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

  return {
    fake, handler, now: () => t, advance: (ms) => { t += ms },
    newIdentity, raw, register, newVisitor, api, identities,
  }
}

/** 把 handler 包成 fetch：补同源 Origin（Node 不会自动带），其余原样转给 handler */
export function handlerFetch(handler: SiteHandler, origin = SITE_ORIGIN): typeof fetch {
  return async (input, init) => {
    const headers = new Headers(init?.headers)
    if (init?.method && init.method !== 'GET' && !headers.has('origin')) headers.set('origin', origin)
    const url = String(input).startsWith('http') ? String(input) : `${origin}${String(input)}`
    const request = new Request(url, { ...init, headers })
    return handler({ request })
  }
}

export interface SiteImplOptions {
  application: SiteApplication
}

/** 站点实现的契约工厂：访客 id 为 UUID、代号由服务端生成、时钟共用线束 */
export function createSiteImpl(options: SiteImplOptions): ContractImpl {
  return {
    name: '站点实现（routes.mjs + 假数据库）',
    kind: 'site',
    create(): ContractCtx {
      const h = createSiteHarness({ application: options.application, fetch: createContractAmapFetch(), amapKey: FAKE_AMAP_KEY })
      const make = async (confirmed: boolean) => {
        const identity = h.newIdentity()
        h.identities.set(identity.id, identity)
        return h.api.ensureVisitor({
          id: identity.id,
          ageConfirmedAt: confirmed ? new Date(h.now()).toISOString() : null,
        })
      }
      return {
        api: h.api,
        store: null,
        now: h.now,
        advance: h.advance,
        makeVisitor: () => make(true),
        makeUnconfirmedVisitor: () => make(false),
        unknownVisitorId: () => crypto.randomUUID(),
        placeQueries: SITE_PLACE_QUERIES,
      }
    },
  }
}

/** 契约工厂：真实 createSiteApi（src/data/site.ts）经 fetch 注入接到 routes.mjs + 假数据库 */
export function createSiteApiImpl(options: SiteImplOptions): ContractImpl {
  return {
    name: '站点适配器（createSiteApi + routes.mjs + 假数据库）',
    kind: 'site',
    create(): ContractCtx {
      const h = createSiteHarness({ application: options.application, fetch: createContractAmapFetch(), amapKey: FAKE_AMAP_KEY })
      let current: string | null = null
      const api = createSiteApi({
        getKey: (id) => h.identities.get(id)?.key ?? null,
        getVisitorId: () => current,
        demo: createLocalApi(createMemoryStore({ now: h.now })),
        fetch: handlerFetch(h.handler),
      })
      const make = async (confirmed: boolean) => {
        const identity = h.newIdentity()
        h.identities.set(identity.id, identity)
        current = identity.id
        return api.ensureVisitor({
          id: identity.id,
          ageConfirmedAt: confirmed ? new Date(h.now()).toISOString() : null,
        })
      }
      return {
        api,
        store: null,
        now: h.now,
        advance: h.advance,
        makeVisitor: () => make(true),
        makeUnconfirmedVisitor: () => make(false),
        unknownVisitorId: () => crypto.randomUUID(),
        placeQueries: SITE_PLACE_QUERIES,
      }
    },
  }
}
