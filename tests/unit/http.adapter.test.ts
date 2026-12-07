/**
 * V1.2-2 / V1.2-3 / V1.2-4 HttpApi 适配器单测（DATA §41.4 & v1.2-2~v1.2-4 契约）：
 * 用 mock fetch 验证 90+1 方法暴露、写请求安全头与 CSRF 同步（含 M-2 getCsrfToken 兜底）、Bearer Token、
 * 全量后端化路由映射（账号/信号/S2-S3/广场/图片直传/关注与档案/6类互动通知/私信与防绕过/隐私中心/搜索/P5-P6）、
 * 错误还原、404 not_found 与网络/非 JSON 降级。
 */
import { describe, expect, it, vi } from 'vitest'

import { DataError, createHttpApi, type AccountView, type Visitor } from '@/data'
import { createApiPostImageUploader } from '@/data/http/upload'

const EXPECTED_API_KEYS = [
  'ensureVisitor', 'getVisitor', 'updateVisitorName', 'getNearbySignals', 'emitSignal', 'collapseSignal', 'extendSignal', 'getSignal',
  'listMySignals', 'respond', 'withdrawResponse', 'listResponses', 'accept', 'decline', 'getMeetRoom', 'getMeetRoomById', 'listMyMeetRooms',
  'getMeetRoomSnapshot', 'listMeetMessages', 'sendMeetMessage', 'leaveMeetRoom', 'report', 'block',
  'wishBuddy', 'listBuddies', 'removeBuddy', 'searchPlaces',
  'createPost', 'listPosts', 'getPost', 'deletePost',
  'setPostLike', 'setPostFavorite', 'listMarkedPosts',
  'createComment', 'deleteComment', 'listComments', 'listReplies', 'setCommentLike',
  'getAccount', 'sendAuthCode', 'authenticateWithCode', 'upgradeGuestAccount',
  'bindIdentity', 'verifyOldIdentityForRebind', 'rebindIdentity', 'unbindIdentity',
  'updateProfile', 'checkSliceIdAvailability', 'adminAssignSliceId',
  'requestAccountDeletion', 'cancelAccountDeletion',
  'getUserProfile', 'listUserPosts', 'followUser', 'unfollowUser',
  'listFollows', 'getSocialCounts', 'getSocialRelations',
  'listNotifications', 'getNotificationUnread', 'markNotificationsRead', 'getNotificationSettings', 'setNotificationSettings', 'getCommentContext',
  'getDirectPeerState', 'listDirectConversations', 'getDirectConversation', 'listDirectMessages', 'sendDirectMessage',
  'markDirectConversationRead', 'ignoreDirectRequest', 'deleteDirectConversation', 'getDmUnread', 'getDmRequestPolicy', 'setDmRequestPolicy',
  'unblock', 'listBlockedUsers', 'getPrivacySettings', 'setPrivacySettings', 'searchUsers', 'searchPosts', 'getSearchTrending',
  'editPost', 'recordPostView', 'getMyFootprint', 'submitPostFeedback',
  'setPassword', 'loginWithPassword', 'resetPassword',
  'logout',
].sort()

const SAMPLE_VISITOR: Visitor = {
  id: '3f2b8c1e-5d4a-4b6c-8a9d-0e1f2a3b4c5d',
  name: '微风企鹅',
  avatarSeed: 'ab12cd34',
  ageConfirmedAt: '2026-11-26T00:00:00.000Z',
  isDemo: false,
  createdAt: '2026-11-26T00:00:00.000Z',
}

const SAMPLE_ACCOUNT: AccountView = {
  id: SAMPLE_VISITOR.id,
  isRegistered: true,
  status: 'active',
  sliceId: 'GS20261126',
  name: SAMPLE_VISITOR.name,
  avatarSeed: SAMPLE_VISITOR.avatarSeed,
  avatarUrl: null,
  bio: '测试简介',
  ageConfirmedAt: SAMPLE_VISITOR.ageConfirmedAt,
  createdAt: SAMPLE_VISITOR.createdAt,
  identities: [
    {
      id: 'idn-1',
      provider: 'email',
      maskedIdentifier: 'a***z@example.com',
      verifiedAt: SAMPLE_VISITOR.createdAt,
    },
  ],
  nicknameQuota: { limit: 2, remaining: 2, nextAvailableAt: null },
  deletionRequestedAt: null,
  deletionScheduledAt: null,
  hasPassword: true,
  passwordUpdatedAt: SAMPLE_VISITOR.createdAt,
}

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  const payload = body === undefined ? null : JSON.stringify(body)
  return new Response(payload, {
    status,
    headers: {
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...headers,
    },
  })
}

async function catchDataError(p: Promise<unknown>): Promise<DataError> {
  try {
    await p
  } catch (err) {
    expect(err).toBeInstanceOf(DataError)
    return err as DataError
  }
  throw new Error('预期 reject DataError')
}

describe('createHttpApi 契约与网络行为（DATA §41.4）', () => {
  it('完整暴露 DataApi 90 个方法 + logout()（V1.3-4 新增 getSearchTrending），全部为函数', () => {
    const api = createHttpApi({ fetch: vi.fn<typeof fetch>() })
    expect(Object.keys(api).sort()).toEqual(EXPECTED_API_KEYS)
    expect(EXPECTED_API_KEYS).toHaveLength(91)
    for (const fn of Object.values(api)) {
      expect(typeof fn).toBe('function')
    }
  })

  it('写请求携带 X-GS-Requested-With: fetch、credentials: include，并自动同步与清除 X-GS-CSRF-Token', async () => {
    const calls: { url: string; method: string; headers: Record<string, string>; credentials?: RequestCredentials; body?: string }[] = []
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const headers = (init?.headers ?? {}) as Record<string, string>
      calls.push({
        url: String(input),
        method: init?.method ?? 'GET',
        headers: { ...headers },
        credentials: init?.credentials,
        body: typeof init?.body === 'string' ? init.body : undefined,
      })
      if (calls.length === 1) {
        return jsonResponse(SAMPLE_VISITOR, 200, { 'X-GS-CSRF-Token': 'csrf-token-1' })
      }
      if (calls.length === 2) {
        return jsonResponse(SAMPLE_VISITOR, 200, { 'X-GS-CSRF-Token': 'csrf-token-2' })
      }
      if (calls.length === 3) {
        return jsonResponse(SAMPLE_ACCOUNT, 200)
      }
      if (calls.length === 4) {
        return new Response(null, { status: 204 })
      }
      return jsonResponse(SAMPLE_VISITOR, 200)
    })

    const api = createHttpApi({ baseUrl: '/api/', fetch: fetchMock })

    // 1. 首次写请求：有 X-GS-Requested-With，尚无 X-GS-CSRF-Token；响应同步 csrf-token-1
    await api.ensureVisitor({ name: '访客甲' })
    expect(calls[0]).toMatchObject({
      url: '/api/visitors/ensure',
      method: 'POST',
      credentials: 'include',
    })
    expect(calls[0]!.headers['x-gs-requested-with']).toBe('fetch')
    expect(calls[0]!.headers['x-gs-csrf-token']).toBeUndefined()

    // 2. GET 请求：不带 X-GS-Requested-With 与 X-GS-CSRF-Token，仍携带 credentials: include，并同步新 token
    await api.getVisitor(SAMPLE_VISITOR.id)
    expect(calls[1]).toMatchObject({
      url: `/api/visitors/${SAMPLE_VISITOR.id}`,
      method: 'GET',
      credentials: 'include',
    })
    expect(calls[1]!.headers['x-gs-requested-with']).toBeUndefined()
    expect(calls[1]!.headers['x-gs-csrf-token']).toBeUndefined()

    // 3. 后续写请求：自动携带最新 csrf-token-2
    await api.updateProfile(SAMPLE_VISITOR.id, { bio: '新简介' })
    expect(calls[2]).toMatchObject({
      url: '/api/account/profile',
      method: 'PATCH',
      credentials: 'include',
    })
    expect(calls[2]!.headers['x-gs-requested-with']).toBe('fetch')
    expect(calls[2]!.headers['x-gs-csrf-token']).toBe('csrf-token-2')

    // 4. logout() 带当前 CSRF Token 并清空内存里的 csrfToken
    await api.logout()
    expect(calls[3]).toMatchObject({
      url: '/api/auth/logout',
      method: 'POST',
      credentials: 'include',
    })
    expect(calls[3]!.headers['x-gs-requested-with']).toBe('fetch')
    expect(calls[3]!.headers['x-gs-csrf-token']).toBe('csrf-token-2')

    // 5. logout 后新写请求不再带旧 token
    await api.ensureVisitor({})
    expect(calls[4]!.headers['x-gs-csrf-token']).toBeUndefined()
  })

  it('getBearerToken 返回 token 时携带 Authorization: Bearer <token>，为 null 时不携带', async () => {
    let token: string | null = 'opaque-bearer-token-xyz'
    const authHeaders: Array<string | undefined> = []
    const fetchMock = vi.fn<typeof fetch>(async (_input, init) => {
      const headers = (init?.headers ?? {}) as Record<string, string>
      authHeaders.push(headers.authorization)
      return jsonResponse(SAMPLE_ACCOUNT, 200)
    })

    const api = createHttpApi({
      baseUrl: 'http://127.0.0.1:8787/api',
      getBearerToken: () => token,
      fetch: fetchMock,
    })

    await api.getAccount(SAMPLE_VISITOR.id)
    await api.updateProfile(SAMPLE_VISITOR.id, { bio: 'hi' })
    token = null
    await api.getAccount(SAMPLE_VISITOR.id)

    expect(authHeaders).toEqual([
      'Bearer opaque-bearer-token-xyz',
      'Bearer opaque-bearer-token-xyz',
      undefined,
    ])
  })

  it('已后端化的 20 个接口均映射至正确端点、HTTP 方法与请求体', async () => {
    const seen: { method: string; url: string; body: unknown }[] = []
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      seen.push({
        method: init?.method ?? 'GET',
        url: String(input),
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
      })
      if (String(input).endsWith('/auth/logout')) return new Response(null, { status: 204 })
      return jsonResponse({ ok: true }, 200)
    })
    const api = createHttpApi({ fetch: fetchMock })
    const vid = 'v-1'

    await api.ensureVisitor({ name: 'a' })
    await api.getVisitor('a/b')
    await api.updateVisitorName(vid, '新名')
    await api.getAccount(vid)
    await api.sendAuthCode({ provider: 'email', identifier: 'a@b.com', purpose: 'login_or_register' })
    await api.authenticateWithCode({ provider: 'email', identifier: 'a@b.com', code: '123456', ageConfirmed: true })
    await api.upgradeGuestAccount(vid, { provider: 'email', identifier: 'a@b.com', code: '123456' })
    await api.bindIdentity(vid, { provider: 'phone', identifier: '13800138000', code: '123456' })
    await api.verifyOldIdentityForRebind(vid, { identityId: 'idn-1', code: '123456' })
    await api.rebindIdentity(vid, { identityId: 'idn-1', rebindTicket: 'rt', newIdentifier: 'b@b.com', code: '654321' })
    await api.unbindIdentity(vid, { identityId: 'idn-1', code: '123456' })
    await api.updateProfile(vid, { bio: 'b' })
    await api.checkSliceIdAvailability('gs 12345678')
    await api.adminAssignSliceId({ targetVisitorId: vid, sliceId: 'GS88888888' })
    await api.requestAccountDeletion(vid, { identityId: 'idn-1', code: '123456' })
    await api.cancelAccountDeletion(vid)
    await api.setPassword(vid, { identityId: 'idn-1', code: '123456', password: 'Password1' })
    await api.setPassword(vid, { identityId: 'idn-1', code: '123456', password: 'Password2', oldPassword: 'Password1' })
    await api.loginWithPassword({ sliceId: 'GS20261126', password: 'Password1', guestVisitorId: vid, mergeGuestData: true })
    await api.sendAuthCode({ purpose: 'reset_password', account: 'gs20261126' })
    await api.resetPassword({ account: 'GS20261126', code: '123456', password: 'Password3' })
    await api.logout()

    expect(seen).toEqual([
      { method: 'POST', url: '/api/visitors/ensure', body: { name: 'a' } },
      { method: 'GET', url: '/api/visitors/a%2Fb', body: undefined },
      { method: 'PATCH', url: '/api/visitors/me', body: { visitorId: vid, name: '新名' } },
      { method: 'GET', url: `/api/account/me?visitorId=${vid}`, body: undefined },
      { method: 'POST', url: '/api/auth/codes', body: { provider: 'email', identifier: 'a@b.com', purpose: 'login_or_register' } },
      { method: 'POST', url: '/api/auth/login-code', body: { provider: 'email', identifier: 'a@b.com', code: '123456', ageConfirmed: true } },
      { method: 'POST', url: '/api/auth/upgrade', body: { provider: 'email', identifier: 'a@b.com', code: '123456', visitorId: vid } },
      { method: 'POST', url: '/api/auth/identities/bind', body: { provider: 'phone', identifier: '13800138000', code: '123456', visitorId: vid } },
      { method: 'POST', url: '/api/auth/identities/rebind/verify', body: { identityId: 'idn-1', code: '123456', visitorId: vid } },
      { method: 'POST', url: '/api/auth/identities/rebind/confirm', body: { identityId: 'idn-1', rebindTicket: 'rt', newIdentifier: 'b@b.com', code: '654321', visitorId: vid } },
      { method: 'POST', url: '/api/auth/identities/unbind', body: { identityId: 'idn-1', code: '123456', visitorId: vid } },
      { method: 'PATCH', url: '/api/account/profile', body: { bio: 'b', visitorId: vid } },
      { method: 'GET', url: '/api/slice-id/check?sliceId=gs%2012345678', body: undefined },
      { method: 'POST', url: '/api/admin/slice-id', body: { targetVisitorId: vid, sliceId: 'GS88888888' } },
      { method: 'POST', url: '/api/account/deletion/request', body: { identityId: 'idn-1', code: '123456', visitorId: vid } },
      { method: 'POST', url: '/api/account/deletion/cancel', body: { visitorId: vid } },
      { method: 'POST', url: '/api/auth/password/set', body: { identityId: 'idn-1', code: '123456', password: 'Password1', visitorId: vid } },
      { method: 'POST', url: '/api/auth/password/set', body: { identityId: 'idn-1', code: '123456', password: 'Password2', oldPassword: 'Password1', visitorId: vid } },
      { method: 'POST', url: '/api/auth/password/login', body: { sliceId: 'GS20261126', password: 'Password1', guestVisitorId: vid, mergeGuestData: true } },
      { method: 'POST', url: '/api/auth/codes', body: { purpose: 'reset_password', account: 'gs20261126' } },
      { method: 'POST', url: '/api/auth/password/reset', body: { account: 'GS20261126', code: '123456', password: 'Password3' } },
      { method: 'POST', url: '/api/auth/logout', body: undefined },
    ])
  })

  it('{ error: { code, reason, field } } 完整还原为 DataError（含 field: password 与 401/429）', async () => {
    const responses: Response[] = [
      jsonResponse({ error: { code: 'invalid_input', reason: '密码需为 8–32 位', field: 'password' } }, 400),
      jsonResponse({ error: { code: 'unauthorized', reason: '引力号或密码错误', field: 'password' } }, 401),
      jsonResponse({ error: { code: 'bad_token', reason: '会话已过期' } }, 401),
      jsonResponse({ error: { code: 'rate_limited', reason: '密码错误次数过多，请 15 分钟后再试', field: 'password' } }, 429),
      new Response('Too Many Requests', { status: 429 }),
      jsonResponse({ error: { code: 'conflict', reason: '字段将被忽略', field: 'unknown_field' } }, 409),
    ]
    const fetchMock = vi.fn<typeof fetch>(async () => responses.shift()!)
    const api = createHttpApi({ fetch: fetchMock })

    const e400 = await catchDataError(api.setPassword('v1', { identityId: 'i1', code: '123456', password: 'short' }))
    expect([e400.code, e400.reason, e400.field]).toEqual(['invalid_input', '密码需为 8–32 位', 'password'])

    const e401 = await catchDataError(api.loginWithPassword({ sliceId: 'GS20261126', password: 'wrong' }))
    expect([e401.code, e401.reason, e401.field]).toEqual(['unauthorized', '引力号或密码错误', 'password'])

    const e401Norm = await catchDataError(api.getAccount('v1'))
    expect([e401Norm.code, e401Norm.reason, e401Norm.field]).toEqual(['unauthorized', '会话已过期', undefined])

    const e429 = await catchDataError(api.loginWithPassword({ sliceId: 'GS20261126', password: 'wrong' }))
    expect([e429.code, e429.reason, e429.field]).toEqual(['rate_limited', '密码错误次数过多，请 15 分钟后再试', 'password'])

    const e429Fallback = await catchDataError(api.sendAuthCode({ provider: 'email', identifier: 'a@b.com', purpose: 'login_or_register' }))
    expect([e429Fallback.code, e429Fallback.reason]).toEqual(['rate_limited', '现在人有点多，稍后再试'])

    const e409 = await catchDataError(api.bindIdentity('v1', { provider: 'email', identifier: 'a@b.com', code: '123456' }))
    expect([e409.code, e409.reason, e409.field]).toEqual(['conflict', '字段将被忽略', undefined])
  })

  it('404 + not_found 在 getVisitor/getAccount 返回 null；非 JSON 或网络异常降级为 DataError(network)', async () => {
    const fetchMock = vi.fn<typeof fetch>()
    const api = createHttpApi({
      fetch: fetchMock,
      getVisitorId: () => 'fallback-vid',
      timeoutMs: 30,
    })

    // 1. 404 + not_found -> null
    fetchMock.mockResolvedValueOnce(jsonResponse({ error: { code: 'not_found', reason: '访客不存在' } }, 404))
    expect(await api.getVisitor('missing-id')).toBeNull()

    fetchMock.mockResolvedValueOnce(jsonResponse({ error: { code: 'not_found', reason: '账号不存在' } }, 404))
    expect(await api.getAccount('')).toBeNull()
    expect(fetchMock).toHaveBeenLastCalledWith('/api/account/me?visitorId=fallback-vid', expect.anything())

    // 2. 空 visitorId：getVisitor 直接返 null 不发请求；无 getVisitorId 时 getAccount 亦直接返 null
    const callsBefore = fetchMock.mock.calls.length
    expect(await api.getVisitor('')).toBeNull()
    const apiNoFallback = createHttpApi({ fetch: fetchMock })
    expect(await apiNoFallback.getAccount('')).toBeNull()
    expect(fetchMock.mock.calls.length).toBe(callsBefore)

    // 3. 404 但 code 不是 not_found -> 抛 DataError
    fetchMock.mockResolvedValueOnce(jsonResponse({ error: { code: 'forbidden', reason: '无权访问' } }, 404))
    const e404Forbidden = await catchDataError(api.getVisitor('v1'))
    expect([e404Forbidden.code, e404Forbidden.reason]).toEqual(['forbidden', '无权访问'])

    // 4. 200 非 JSON 响应体 -> DataError(..., 'network')
    fetchMock.mockResolvedValueOnce(new Response('<html>502 Bad Gateway</html>', { status: 200 }))
    const e200BadJson = await catchDataError(api.getVisitor('v1'))
    expect(e200BadJson.code).toBe('network')

    // 5. 502 非 JSON 响应体 -> DataError(..., 'network')
    fetchMock.mockResolvedValueOnce(new Response('Bad Gateway', { status: 502 }))
    const e502 = await catchDataError(api.ensureVisitor({}))
    expect(e502.code).toBe('network')

    // 6. fetch 网络异常 -> DataError(..., 'network')
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    const eNet = await catchDataError(api.ensureVisitor({}))
    expect([eNet.code, eNet.reason]).toEqual(['network', '没能连上，请稍后重试'])

    // 7. Abort 超时 -> DataError(..., 'network')
    fetchMock.mockImplementationOnce(
      (_input, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'))
          })
        }),
    )
    const eTimeout = await catchDataError(api.getVisitor('v1'))
    expect(eTimeout.code).toBe('network')
  })

  it('V1.2-4 社交图谱/足迹/拉黑列表与 404 not_found 兜底路由映射', async () => {
    const seen: { method: string; url: string; body?: unknown }[] = []
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input)
      seen.push({
        method: init?.method ?? 'GET',
        url,
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
      })
      if (url.includes('/users/missing')) {
        return jsonResponse({ error: { code: 'not_found', reason: '用户不存在' } }, 404)
      }
      if ((url.endsWith('/follow') || url.includes('/blocks/')) && init?.method === 'DELETE') {
        return new Response(null, { status: 204 })
      }
      if (url.includes('/follows')) return jsonResponse({ items: [], nextCursor: null, total: 0 }, 200)
      if (url.includes('/social/counts')) return jsonResponse({ followingCount: 1, followerCount: 2, mutualCount: 1, buddyCount: 0 }, 200)
      if (url.includes('/social/relations')) return jsonResponse({ relations: {} }, 200)
      if (url.includes('/blocks')) return jsonResponse({ items: [], nextCursor: null, total: 0 }, 200)
      if (url.includes('/footprint')) {
        return jsonResponse({ totalMeets: 0, monthMeets: 0, slices: [], buddyCount: 0, recent: [], achievements: [] }, 200)
      }
      return jsonResponse({ ok: true }, 200)
    })

    const api = createHttpApi({ fetch: fetchMock })
    expect(await api.getUserProfile(SAMPLE_VISITOR.id, 'missing')).toBeNull()
    await api.getUserProfile(SAMPLE_VISITOR.id, 'GS20261126')
    await api.listUserPosts('v1', 'u2', { cursor: 'c1', limit: 10 })
    await api.followUser('v1', 'u2')
    await api.unfollowUser('v1', 'u2')
    await api.listFollows('v1', 'u2', 'mutual', { cursor: 'c2', limit: 20 })
    await api.getSocialCounts('v1', 'u2')
    await api.getSocialRelations('v1', ['u2', 'u3'])
    await api.listBlockedUsers('v1', { cursor: 'c3', limit: 15 })
    await api.unblock('v1', 'u2')
    await api.getMyFootprint('v1')

    expect(seen.map((s) => `${s.method} ${s.url}`)).toEqual([
      `GET /api/users/missing?visitorId=${SAMPLE_VISITOR.id}`,
      `GET /api/users/GS20261126?visitorId=${SAMPLE_VISITOR.id}`,
      'GET /api/users/u2/posts?visitorId=v1&cursor=c1&limit=10',
      'POST /api/users/u2/follow',
      'DELETE /api/users/u2/follow?visitorId=v1',
      'GET /api/users/u2/follows?visitorId=v1&tab=mutual&cursor=c2&limit=20',
      'GET /api/social/counts?visitorId=v1&targetVisitorId=u2',
      'POST /api/social/relations',
      'GET /api/blocks?visitorId=v1&cursor=c3&limit=15',
      'DELETE /api/blocks/u2?visitorId=v1',
      'GET /api/me/footprint?visitorId=v1',
    ])
    expect(seen[3]!.body).toEqual({ visitorId: 'v1' })
    expect(seen[7]!.body).toEqual({ visitorId: 'v1', targetVisitorIds: ['u2', 'u3'] })
  })

  it('V1.2-4 通知、私信、搜索与 P5/P6 路由映射', async () => {
    const seen: { method: string; url: string; body?: unknown }[] = []
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input)
      seen.push({
        method: init?.method ?? 'GET',
        url,
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
      })
      if (url.includes('/comments/missing/context') || url.includes('/dm/conversations/missing')) {
        return jsonResponse({ error: { code: 'not_found', reason: '不存在' } }, 404)
      }
      if (url.endsWith('/read') && url.includes('/dm/')) return jsonResponse({ normal: 0, requests: 0 }, 200)
      if (url.endsWith('/ignore') || (init?.method === 'DELETE' && url.includes('/dm/'))) {
        return new Response(null, { status: 204 })
      }
      if (url.includes('/notifications/read')) return jsonResponse({ total: 0, comments: 0, reactions: 0, follows: 0, conversions: 0, system: 0 }, 200)
      if (url.includes('/dm/policy')) return jsonResponse({ policy: 'following' }, 200)
      return jsonResponse({ ok: true }, 200)
    })

    const api = createHttpApi({ fetch: fetchMock })
    await api.listNotifications('v1', 'comments', { cursor: 'nc1', limit: 12 })
    await api.getNotificationUnread('v1')
    await api.markNotificationsRead('v1', 'comments', '2026-11-27T12:00:00.000Z')
    await api.getNotificationSettings('v1')
    await api.setNotificationSettings('v1', { reactions: true })
    expect(await api.getCommentContext('v1', 'missing')).toBeNull()
    await api.getDirectPeerState('v1', 'u2')
    await api.listDirectConversations('v1', 'requests', { cursor: 'dc1', limit: 10 })
    expect(await api.getDirectConversation('v1', 'missing')).toBeNull()
    await api.listDirectMessages('v1', 'c1', { cursor: 'dm1', limit: 30 })
    await api.sendDirectMessage('v1', 'u2', '你好呀')
    await api.markDirectConversationRead('v1', 'c1')
    await api.ignoreDirectRequest('v1', 'c1')
    await api.deleteDirectConversation('v1', 'c1')
    await api.getDmUnread('v1')
    expect(await api.getDmRequestPolicy('v1')).toBe('following')
    await api.setDmRequestPolicy('v1', 'following')
    await api.searchUsers('v1', '咖啡', { cursor: 'uc1', limit: 10 })
    await api.searchPosts('v1', '咖啡', { slice: 'coffee', tag: '手冲', sort: 'latest', cursor: 'pc1', limit: 15 })
    await api.listPosts('v1', { tag: '#手冲' })
    await api.createComment('v1', { postId: 'p1', text: '好喝', mentionIds: ['u2', 'u3'] })
    await api.setCommentLike('v1', 'cm1', true)

    expect(seen.map((s) => `${s.method} ${s.url}`)).toEqual([
      'GET /api/notifications?visitorId=v1&filter=comments&cursor=nc1&limit=12',
      'GET /api/notifications/unread?visitorId=v1',
      'POST /api/notifications/read',
      'GET /api/notifications/settings?visitorId=v1',
      'PATCH /api/notifications/settings',
      'GET /api/comments/missing/context?visitorId=v1',
      'GET /api/dm/peers/u2?visitorId=v1',
      'GET /api/dm/conversations?visitorId=v1&box=requests&cursor=dc1&limit=10',
      'GET /api/dm/conversations/missing?visitorId=v1',
      'GET /api/dm/conversations/c1/messages?visitorId=v1&cursor=dm1&limit=30',
      'POST /api/dm/messages',
      'POST /api/dm/conversations/c1/read',
      'POST /api/dm/conversations/c1/ignore',
      'DELETE /api/dm/conversations/c1?visitorId=v1',
      'GET /api/dm/unread?visitorId=v1',
      'GET /api/dm/policy?visitorId=v1',
      'PATCH /api/dm/policy',
      'GET /api/search/users?visitorId=v1&q=%E5%92%96%E5%95%A1&cursor=uc1&limit=10',
      'GET /api/search/posts?visitorId=v1&q=%E5%92%96%E5%95%A1&slice=coffee&tag=%E6%89%8B%E5%86%B2&sort=latest&cursor=pc1&limit=15',
      'GET /api/posts?visitorId=v1&tag=%23%E6%89%8B%E5%86%B2',
      'POST /api/posts/p1/comments',
      'PUT /api/comments/cm1/like',
    ])
    expect(seen[2]!.body).toEqual({ visitorId: 'v1', filter: 'comments', upTo: '2026-11-27T12:00:00.000Z' })
    expect(seen[10]!.body).toEqual({ visitorId: 'v1', targetVisitorId: 'u2', text: '你好呀' })
    expect(seen[20]!.body).toEqual({ visitorId: 'v1', text: '好喝', mentionIds: ['u2', 'u3'] })
    expect(seen[21]!.body).toEqual({ visitorId: 'v1', on: true })
  })

  it('M-2 兜底与 V1.2-2 信号/S2-S3 路由正确映射', async () => {
    const seenHeaders: Record<string, string>[] = []
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      seenHeaders.push({ ...((init?.headers ?? {}) as Record<string, string>) })
      const url = String(input)
      if (url.endsWith('/responses/me?visitorId=v1') || url.endsWith('/leave')) {
        return new Response(null, { status: 204 })
      }
      if (url.endsWith('/signals/s1/extend')) {
        return jsonResponse({ id: 's1', extended: true }, 200)
      }
      if (url.endsWith('/signals/nearby')) {
        return jsonResponse({ items: [] }, 200)
      }
      return jsonResponse({}, 200)
    })

    const api = createHttpApi({ fetch: fetchMock, getCsrfToken: () => 'cookie-csrf-fallback' })
    await api.getNearbySignals('v1', { slice: 'coffee', origin: { lat: 31.2, lng: 121.4 }, radiusMeters: 2000 })
    expect(seenHeaders[0]!['x-gs-csrf-token']).toBe('cookie-csrf-fallback')

    const extended = await api.extendSignal('v1', 's1', 30)
    expect(extended).toMatchObject({ id: 's1', extended: true })
    await api.withdrawResponse('v1', 's1')
    await api.leaveMeetRoom('v1', 'r1')
    await api.wishBuddy('v1', 'r1', 'u2')
    await api.wishBuddy('v1', 'r1')
    expect(fetchMock).toHaveBeenCalledTimes(6)
    const wishWithTargetBody = JSON.parse(String(fetchMock.mock.calls[4]![1]?.body))
    const wishDefaultBody = JSON.parse(String(fetchMock.mock.calls[5]![1]?.body))
    expect(wishWithTargetBody).toEqual({ visitorId: 'v1', targetVisitorId: 'u2' })
    expect(wishDefaultBody).toEqual({ visitorId: 'v1' })
  })

  it('V1.2-3 广场、评论、负反馈与个性化开关路由正确映射', async () => {
    const calls: { url: string; method: string; body?: string }[] = []
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input)
      const method = init?.method ?? 'GET'
      calls.push({ url, method, body: typeof init?.body === 'string' ? init.body : undefined })
      if (url.endsWith('/feedback') || url.endsWith('/view')) {
        return new Response(null, { status: 204 })
      }
      if (url.includes('/privacy/settings')) {
        return jsonResponse({ hideFollowLists: false, hideFromNicknameSearch: false, personalizeEnabled: false }, 200)
      }
      if (url.endsWith('/comments')) {
        return jsonResponse({ threads: [], nextCursor: null, total: 0 }, 200)
      }
      if (url.includes('/posts?')) {
        return jsonResponse({ items: [], nextCursor: null }, 200)
      }
      return jsonResponse({ id: 'p1' }, 200)
    })

    const api = createHttpApi({ fetch: fetchMock })
    await api.listPosts('v1', { tab: 'local', cityId: 'sh', slice: 'coffee', sort: 'hot', cursor: 'cur_1', limit: 15 })
    await api.createPost('v1', { text: '下午好', slice: 'coffee', cityId: 'sh' })
    await api.editPost('v1', 'p1', { text: '改一下' })
    await api.recordPostView('v1', 'p1')
    await api.submitPostFeedback('v1', 'p1', 'not_interested')
    await api.getPrivacySettings('v1')
    await api.setPrivacySettings('v1', { personalizeEnabled: false })

    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      'GET /api/posts?visitorId=v1&tab=local&cityId=sh&slice=coffee&sort=hot&cursor=cur_1&limit=15',
      'POST /api/posts',
      'PATCH /api/posts/p1',
      'POST /api/posts/p1/view',
      'POST /api/posts/p1/feedback',
      'GET /api/privacy/settings?visitorId=v1',
      'PATCH /api/privacy/settings',
    ])
    expect(JSON.parse(calls[4]!.body!)).toEqual({ visitorId: 'v1', reason: 'not_interested' })
    expect(JSON.parse(calls[6]!.body!)).toEqual({ personalizeEnabled: false, visitorId: 'v1' })
  })

  it('createApiPostImageUploader 走 presign -> PUT -> confirm 直传链路并处理 413', async () => {
    const reqs: Array<{ method: string; url: string }> = []
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input)
      const method = init?.method ?? 'GET'
      reqs.push({ method, url })
      if (url.endsWith('/media/presign')) {
        return jsonResponse(
          {
            mediaId: 'm1',
            uploadUrl: 'http://127.0.0.1:9000/gs-media/staging/m1',
            expiresIn: 300,
            requiredHeaders: { 'content-type': 'image/jpeg' },
          },
          200,
        )
      }
      if (url.startsWith('http://127.0.0.1:9000/')) {
        return new Response(null, { status: 200 })
      }
      if (url.endsWith('/media/m1/confirm')) {
        return jsonResponse({ ref: '/api/media/m1', thumbRef: '/api/media/m1?variant=thumb', width: 800, height: 600 }, 200)
      }
      return jsonResponse({}, 404)
    })

    const upload = createApiPostImageUploader({ fetch: fetchMock })
    const result = await upload('v1', new Uint8Array([0xff, 0xd8, 0xff]), 'image/jpeg')
    expect(result).toEqual({ ref: '/api/media/m1', width: 800, height: 600 })
    expect(reqs).toEqual([
      { method: 'POST', url: '/api/media/presign' },
      { method: 'PUT', url: 'http://127.0.0.1:9000/gs-media/staging/m1' },
      { method: 'POST', url: '/api/media/m1/confirm' },
    ])

    const failFetch = vi.fn<typeof fetch>(async (input) => {
      const url = String(input)
      if (url.endsWith('/media/presign')) {
        return jsonResponse({
          mediaId: 'm2',
          uploadUrl: 'http://127.0.0.1:9000/gs-media/staging/m2',
          expiresIn: 300,
          requiredHeaders: { 'content-type': 'image/webp' },
        })
      }
      return new Response(null, { status: 413 })
    })
    const uploadTooBig = createApiPostImageUploader({ fetch: failFetch })
    const err = await catchDataError(uploadTooBig('v1', new Uint8Array([1, 2]), 'image/webp'))
    expect(err.code).toBe('payload_too_large')
  })
})
