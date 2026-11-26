/**
 * 独立后端 HTTP 适配器（DATA §41.4）：对接 Fastify + PostgreSQL + Redis 服务端。
 * 平台无关：仅使用 globalThis.fetch 与 AbortController，绝不引用 window / document / localStorage / indexedDB。
 */
import {
  ACHIEVEMENT_KEYS,
  normalizeSliceId,
  type AccountView,
  type AuthenticateResult,
  type BlockedUserPage,
  type BuddyView,
  type CommentContext,
  type CommentPage,
  type DataApi,
  type DataErrorField,
  type DirectConversationPage,
  type DirectConversationView,
  type DirectMessagePage,
  type DirectPeerState,
  type DmRequestPolicy,
  type DmUnread,
  type FootprintView,
  type MeetMessage,
  type MeetRoom,
  type MeetRoomSnapshot,
  type MeetRoomView,
  type NearbySignal,
  type NotificationPage,
  type NotificationSettings,
  type NotificationUnread,
  type PostPage,
  type PostSearchPage,
  type PostView,
  type PrivacySettings,
  type ReplyPage,
  type ResponseView,
  type SendAuthCodeResult,
  type SignalView,
  type SliceIdCheckResult,
  type SocialCounts,
  type SocialRelation,
  type StartPasswordLoginResult,
  type UserProfileView,
  type UserSearchPage,
  type VerifyOldIdentityResult,
  type Visitor,
} from './constants'
import { DataError } from './errors'

export interface HttpApiOptions {
  /** 缺省 '/api' */
  baseUrl?: string
  /** 可选读取当前本机访客 ID */
  getVisitorId?: () => string | null
  /** 可选读取 Bearer Token（为 V2.0 原生端/测试预留） */
  getBearerToken?: () => string | null
  /** 测试注入 */
  fetch?: typeof fetch
  /** 请求超时毫秒，缺省 10000 */
  timeoutMs?: number
}

export interface HttpDataApi extends DataApi {
  logout(): Promise<void>
}

const REASON = {
  rateLimited: '现在人有点多，稍后再试',
  network: '没能连上，请稍后重试',
  notImplemented: '该功能将在后续独立后端阶段接入',
}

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
  'password',
] satisfies DataErrorField[]

interface ErrorBody {
  code: string
  reason: string
  field?: DataErrorField
}

function errorBodyOf(parsed: unknown): ErrorBody | null {
  if (typeof parsed !== 'object' || parsed === null) return null
  const error = (parsed as { error?: unknown }).error
  if (typeof error !== 'object' || error === null) return null
  const { code, reason, field } = error as { code?: unknown; reason?: unknown; field?: unknown }
  if (typeof code !== 'string' || !code || typeof reason !== 'string' || !reason) return null
  return typeof field === 'string' && ERROR_FIELDS.includes(field) ? { code, reason, field: field as DataErrorField } : { code, reason }
}

function errorFromResponse(status: number, parsed: unknown): DataError {
  const body = errorBodyOf(parsed)
  if (status === 429) return new DataError(body?.reason ?? REASON.rateLimited, 'rate_limited', body?.field)
  if (!body) return new DataError(REASON.network, 'network')
  if (status === 401) return new DataError(body.reason, 'unauthorized', body.field)
  return new DataError(body.reason, body.code, body.field)
}

function notImplemented(): never {
  throw new DataError(REASON.notImplemented, 'not_implemented')
}

interface CallOptions {
  body?: unknown
  nullOn404?: boolean
  empty?: boolean
}

export function createHttpApi(options: HttpApiOptions = {}): HttpDataApi {
  const baseUrl = (options.baseUrl ?? '/api').replace(/\/+$/, '')
  const timeoutMs = options.timeoutMs ?? 10_000
  // 不以 options 为 this 调用，避免部分运行时报错 Illegal invocation
  const doFetch: typeof fetch = options.fetch ?? ((input, init) => globalThis.fetch(input, init))
  let csrfToken: string | null = null

  function syncCsrfFromResponse(res: Response, parsed: unknown): void {
    const headerToken = res.headers?.get?.('x-gs-csrf-token')
    if (typeof headerToken === 'string' && headerToken.length > 0) {
      csrfToken = headerToken
      return
    }
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
      const bodyToken = (parsed as { csrfToken?: unknown }).csrfToken
      if (typeof bodyToken === 'string' && bodyToken.length > 0) {
        csrfToken = bodyToken
      }
    }
  }

  async function call<T>(method: string, path: string, opts: CallOptions = {}): Promise<T> {
    const headers: Record<string, string> = {
      accept: 'application/json',
    }
    const bearer = options.getBearerToken?.()
    if (typeof bearer === 'string' && bearer.length > 0) {
      headers.authorization = `Bearer ${bearer}`
    }
    if (method !== 'GET' && method !== 'HEAD') {
      headers['x-gs-requested-with'] = 'fetch'
      if (csrfToken) headers['x-gs-csrf-token'] = csrfToken
    }
    let body: string | undefined
    if (opts.body !== undefined) {
      headers['content-type'] = 'application/json'
      body = JSON.stringify(opts.body)
    }

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    let res: Response
    let text: string
    try {
      res = await doFetch(`${baseUrl}${path}`, {
        method,
        headers,
        body,
        credentials: 'include',
        cache: 'no-store',
        signal: controller.signal,
      })
      text = await res.text()
    } catch {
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
    syncCsrfFromResponse(res, parsed)

    if (res.ok) {
      if (opts.empty) return undefined as T
      if (parsed === undefined) throw new DataError(REASON.network, 'network')
      return parsed as T
    }
    if (res.status === 404 && opts.nullOn404 && errorBodyOf(parsed)?.code === 'not_found') {
      return null as T
    }
    throw errorFromResponse(res.status, parsed)
  }

  const seg = (id: string): string => encodeURIComponent(id)

  async function fetchAccount(visitorId: string): Promise<AccountView | null> {
    const targetId = typeof visitorId === 'string' && visitorId ? visitorId : options.getVisitorId?.()
    if (!targetId) return null
    return call<AccountView | null>('GET', `/account/me?visitorId=${seg(targetId)}`, { nullOn404: true })
  }

  return {
    // ---- 访客 / 账号 / 密码（V1.2-1 完整对接 DATA §41.4）
    async ensureVisitor(input = {}) {
      return call<Visitor>('POST', '/visitors/ensure', { body: input })
    },

    async getVisitor(visitorId) {
      if (typeof visitorId !== 'string' || !visitorId) return null
      return call<Visitor | null>('GET', `/visitors/${seg(visitorId)}`, { nullOn404: true })
    },

    async updateVisitorName(visitorId, name) {
      return call<Visitor>('PATCH', '/visitors/me', { body: { visitorId, name } })
    },

    getAccount: fetchAccount,

    async sendAuthCode(input) {
      return call<SendAuthCodeResult>('POST', '/auth/codes', { body: input })
    },

    async authenticateWithCode(input) {
      return call<AuthenticateResult>('POST', '/auth/login-code', { body: input })
    },

    async upgradeGuestAccount(visitorId, input) {
      return call<AccountView>('POST', '/auth/upgrade', { body: { ...input, visitorId } })
    },

    async bindIdentity(visitorId, input) {
      return call<AccountView>('POST', '/auth/identities/bind', { body: { ...input, visitorId } })
    },

    async verifyOldIdentityForRebind(visitorId, input) {
      return call<VerifyOldIdentityResult>('POST', '/auth/identities/rebind/verify', { body: { ...input, visitorId } })
    },

    async rebindIdentity(visitorId, input) {
      return call<AccountView>('POST', '/auth/identities/rebind/confirm', { body: { ...input, visitorId } })
    },

    async unbindIdentity(visitorId, input) {
      return call<AccountView>('POST', '/auth/identities/unbind', { body: { ...input, visitorId } })
    },

    async updateProfile(visitorId, input) {
      return call<AccountView>('PATCH', '/account/profile', { body: { ...input, visitorId } })
    },

    async checkSliceIdAvailability(sliceId) {
      const raw = typeof sliceId === 'string' ? sliceId : ''
      return call<SliceIdCheckResult>('GET', `/slice-id/check?sliceId=${seg(raw)}`)
    },

    async adminAssignSliceId(input) {
      return call<AccountView>('POST', '/admin/slice-id', { body: input })
    },

    async requestAccountDeletion(visitorId, input) {
      return call<AccountView>('POST', '/account/deletion/request', { body: { ...input, visitorId } })
    },

    async cancelAccountDeletion(visitorId) {
      return call<AccountView>('POST', '/account/deletion/cancel', { body: { visitorId } })
    },

    async setPassword(visitorId, input) {
      return call<AccountView>('POST', '/auth/password/set', { body: { ...input, visitorId } })
    },

    async startPasswordLogin(input) {
      return call<StartPasswordLoginResult>('POST', '/auth/password/start', { body: input })
    },

    async completePasswordLogin(input) {
      return call<AuthenticateResult>('POST', '/auth/password/complete', { body: input })
    },

    async logout() {
      try {
        await call<undefined>('POST', '/auth/logout', { empty: true })
      } finally {
        csrfToken = null
      }
    },

    // ---- 其余读接口：V1.2-1 暂未上后端，返回类型安全空态/默认值
    async getNearbySignals(): Promise<NearbySignal[]> {
      return []
    },
    async getSignal(): Promise<SignalView | null> {
      return null
    },
    async listMySignals(): Promise<SignalView[]> {
      return []
    },
    async listResponses(): Promise<ResponseView[]> {
      return []
    },
    async getMeetRoom(): Promise<MeetRoom | null> {
      return null
    },
    async getMeetRoomById(): Promise<MeetRoomView | null> {
      return null
    },
    async listMyMeetRooms(): Promise<MeetRoomView[]> {
      return []
    },
    async getMeetRoomSnapshot(): Promise<MeetRoomSnapshot | null> {
      return null
    },
    async listMeetMessages(): Promise<MeetMessage[]> {
      return []
    },
    async listBuddies(): Promise<BuddyView[]> {
      return []
    },
    async searchPlaces() {
      return []
    },
    async listPosts(): Promise<PostPage> {
      return { items: [], nextCursor: null }
    },
    async getPost(): Promise<PostView | null> {
      return null
    },
    async listMarkedPosts(): Promise<PostView[]> {
      return []
    },
    async listComments(): Promise<CommentPage> {
      return { threads: [], nextCursor: null, total: 0 }
    },
    async listReplies(): Promise<ReplyPage> {
      return { replies: [], nextCursor: null }
    },
    async getUserProfile(viewerId, handle): Promise<UserProfileView | null> {
      const trimmed = typeof handle === 'string' ? handle.trim() : ''
      if (!trimmed) return null
      const acc = await fetchAccount(viewerId).catch(() => null)
      if (!acc) return null
      const matchesSelf = acc.id === trimmed || (acc.sliceId !== null && acc.sliceId === normalizeSliceId(trimmed))
      if (!matchesSelf) return null
      return {
        visitor: {
          id: acc.id,
          name: acc.name,
          avatarSeed: acc.avatarSeed,
          isDemo: false,
          ...(acc.sliceId ? { sliceId: acc.sliceId } : {}),
          ...(acc.avatarUrl ? { avatarUrl: acc.avatarUrl } : {}),
        },
        sliceId: acc.sliceId,
        bio: acc.bio,
        isRegistered: acc.isRegistered,
        isMe: true,
        isDemo: false,
        followListsHidden: false,
        counts: { followingCount: 0, followerCount: 0, mutualCount: 0 },
        relation: { isFollowing: false, isFollower: false, isMutual: false, isBuddy: false },
        postCount: 0,
        createdAt: acc.createdAt,
      }
    },
    async listUserPosts(): Promise<PostPage> {
      return { items: [], nextCursor: null }
    },
    async listFollows() {
      return { items: [], nextCursor: null, total: 0 }
    },
    async getSocialCounts(): Promise<SocialCounts> {
      return { followingCount: 0, followerCount: 0, mutualCount: 0 }
    },
    async getSocialRelations(): Promise<Record<string, SocialRelation>> {
      return {}
    },
    async listNotifications(): Promise<NotificationPage> {
      return { items: [], nextCursor: null }
    },
    async getNotificationUnread(): Promise<NotificationUnread> {
      return { total: 0, comments: 0, reactions: 0, follows: 0, conversions: 0, system: 0 }
    },
    async getNotificationSettings(): Promise<NotificationSettings> {
      return { comments: false, reactions: false, follows: false, conversions: false, system: false }
    },
    async getCommentContext(): Promise<CommentContext | null> {
      return null
    },
    async getDirectPeerState(): Promise<DirectPeerState> {
      return { peer: null, conversation: null, mode: 'unavailable', maxLength: 0, reason: REASON.notImplemented }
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
    async getDmUnread(): Promise<DmUnread> {
      return { normal: 0, requests: 0 }
    },
    async getDmRequestPolicy(): Promise<DmRequestPolicy> {
      return 'everyone'
    },
    async listBlockedUsers(): Promise<BlockedUserPage> {
      return { items: [], nextCursor: null, total: 0 }
    },
    async getPrivacySettings(): Promise<PrivacySettings> {
      return { hideFollowLists: false, hideFromNicknameSearch: false }
    },
    async searchUsers(): Promise<UserSearchPage> {
      return { items: [], nextCursor: null }
    },
    async searchPosts(): Promise<PostSearchPage> {
      return { items: [], nextCursor: null }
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

    // ---- 其余写接口：V1.2-1 暂未上后端，统一抛 not_implemented
    async emitSignal() {
      return notImplemented()
    },
    async collapseSignal() {
      return notImplemented()
    },
    async respond() {
      return notImplemented()
    },
    async accept() {
      return notImplemented()
    },
    async decline() {
      return notImplemented()
    },
    async sendMeetMessage() {
      return notImplemented()
    },
    async report() {
      return notImplemented()
    },
    async block() {
      return notImplemented()
    },
    async wishBuddy() {
      return notImplemented()
    },
    async removeBuddy() {
      return notImplemented()
    },
    async createPost() {
      return notImplemented()
    },
    async deletePost() {
      return notImplemented()
    },
    async setPostLike() {
      return notImplemented()
    },
    async setPostFavorite() {
      return notImplemented()
    },
    async createComment() {
      return notImplemented()
    },
    async deleteComment() {
      return notImplemented()
    },
    async followUser() {
      return notImplemented()
    },
    async unfollowUser() {
      return notImplemented()
    },
    async markNotificationsRead() {
      return notImplemented()
    },
    async setNotificationSettings() {
      return notImplemented()
    },
    async sendDirectMessage() {
      return notImplemented()
    },
    async markDirectConversationRead() {
      return notImplemented()
    },
    async ignoreDirectRequest() {
      return notImplemented()
    },
    async deleteDirectConversation() {
      return notImplemented()
    },
    async setDmRequestPolicy() {
      return notImplemented()
    },
    async unblock() {
      return notImplemented()
    },
    async setPrivacySettings() {
      return notImplemented()
    },
    async editPost() {
      return notImplemented()
    },
    async recordPostView() {
      return notImplemented()
    },
  }
}
