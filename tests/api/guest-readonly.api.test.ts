/**
 * V1.4-5 取消游客访问 + D1 单帖只读分享 + D2 存量游客并入与 30 天清理 + 第 7 切片「其他」真实容器契约测试：
 * 1. POST /api/visitors/ensure 退役统一返回 403 auth_required（零写库零发 Cookie，关闭 M-4）；
 * 2. 存量游客会话调全部业务读/写/实时票据/专题/访客接口一律 403 auth_required，未登录一律 401 unauthorized；
 * 3. D1 GET /api/public/posts/:id 无会话返回最小脱敏 PublicPostPreview，隐藏/封禁/冷静期 404，按 IP 限频 429；
 * 4. D2 存量游客可通过 GET /api/account/me 探测，并经 login-code / upgrade 并入数据；未并入游客满 30 天经 purgeExpiredGuests 清理；
 * 5. 第 7 切片 'other' 贯通 0010 迁移全部 5 张表。
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { DataError, SLICES, type EmitSignalInput } from '@/data'
import { fetchApiPublicPostPreview } from '@/data/publicPost'

import {
  TEST_ADMIN_TOKEN,
  TEST_ALLOWED_ORIGIN,
  createRegisteredClient,
  createTestServer,
  seedLegacyGuestClient,
  type TestServerContext,
} from './helpers'

const ORIGIN = { lat: 31.2304, lng: 121.4737 }
const AUTH_REASON = '请先登录正式账号'
const DAY_MS = 24 * 60 * 60 * 1000

const signalInput = (over: Partial<EmitSignalInput> = {}): EmitSignalInput => ({
  slice: 'coffee',
  lat: ORIGIN.lat,
  lng: ORIGIN.lng,
  placeLabel: '楼下咖啡店',
  note: '喝一杯',
  need: 2,
  ttlMinutes: 60,
  ...over,
})

async function catchDataError(p: Promise<unknown>): Promise<DataError> {
  try {
    await p
  } catch (err) {
    expect(err).toBeInstanceOf(DataError)
    return err as DataError
  }
  throw new Error('预期 reject DataError')
}

describe('V1.4-5 取消游客访问、D1 分享落地、D2 并入清理与第 7 切片（真实 PG + PostGIS + Redis）', () => {
  let env: TestServerContext

  beforeAll(async () => {
    env = await createTestServer({ withOtpObserver: true })
  })

  beforeEach(async () => {
    await env.resetState()
  })

  afterAll(async () => {
    await env.close()
  })

  it('1. POST /api/visitors/ensure 正式退役返回 403 auth_required，零建库零发 Cookie', async () => {
    const anon = env.createClient()
    const err = await catchDataError(anon.api().ensureVisitor({ name: '试图建游客', ageConfirmedAt: env.isoNow() }))
    expect(err.code).toBe('auth_required')
    expect(anon.getCookie('gs_session')).toBeUndefined()

    const rawRes = await anon.raw('/api/visitors/ensure', {
      method: 'POST',
      headers: {
        origin: TEST_ALLOWED_ORIGIN,
        'x-gs-requested-with': 'fetch',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ name: '原生请求' }),
    })
    expect(rawRes.status).toBe(403)
    const usersCount = await env.pool.query<{ c: string }>('SELECT COUNT(*)::text AS c FROM users')
    expect(Number(usersCount.rows[0]?.c)).toBe(0)
  })

  it('2. 存量游客会话调用全部业务读/写/实时票据/专题接口均 403 auth_required，未登录均 401', async () => {
    const owner = await createRegisteredClient(env, { nickname: '发起人' })
    const peer = await createRegisteredClient(env, { nickname: '回应者' })

    const sig = await owner.api.emitSignal(owner.visitorId, signalInput())
    const resp = await peer.api.respond(peer.visitorId, sig.id)
    const room = await owner.api.accept(owner.visitorId, resp.id)
    await owner.api.sendMeetMessage(owner.visitorId, room.id, '到了')
    const post = await owner.api.createPost(owner.visitorId, { text: '周末咖啡馆', slice: 'coffee' })
    const comment = await peer.api.createComment(peer.visitorId, { postId: post.id, text: '我也想去' })

    // 模拟上线前遗留的存量游客会话
    const { client: guestClient, api: gApi, visitorId: g } = await seedLegacyGuestClient(env, { name: '老设备游客' })

    // D2：存量游客仍可通过 GET /api/account/me 读取自身游客态以便登录页提示并入
    const legacyAcc = await gApi.getAccount(g)
    expect(legacyAcc).toMatchObject({ id: g, isRegistered: false, name: '老设备游客' })

    // 全部业务读 + 写接口统一 403 auth_required
    const blockedCalls: Array<[string, () => Promise<unknown>]> = [
      ['getVisitor', () => gApi.getVisitor(g)],
      ['checkSliceIdAvailability', () => gApi.checkSliceIdAvailability('GS88888888')],
      ['getNearbySignals', () => gApi.getNearbySignals(g, { slice: 'coffee', origin: ORIGIN, radiusMeters: 2000 })],
      ['getSignal', () => gApi.getSignal(g, sig.id)],
      ['listMySignals', () => gApi.listMySignals(g)],
      ['listMyMeetRooms', () => gApi.listMyMeetRooms(g)],
      ['listBuddies', () => gApi.listBuddies(g)],
      ['listPosts', () => gApi.listPosts(g)],
      ['getPost', () => gApi.getPost(g, post.id)],
      ['listComments', () => gApi.listComments(g, post.id)],
      ['getCommentContext', () => gApi.getCommentContext(g, comment.id)],
      ['getUserProfile', () => gApi.getUserProfile(g, owner.visitorId)],
      ['listUserPosts', () => gApi.listUserPosts(g, owner.visitorId)],
      ['listFollows', () => gApi.listFollows(g, owner.visitorId, 'followers')],
      ['searchPosts', () => gApi.searchPosts(g, '咖啡')],
      ['searchUsers', () => gApi.searchUsers(g, '发起人')],
      ['getSearchTrending', () => gApi.getSearchTrending(g)],
      ['listNotifications', () => gApi.listNotifications(g, 'all')],
      ['getNotificationUnread', () => gApi.getNotificationUnread(g)],
      ['getDmUnread', () => gApi.getDmUnread(g)],
      ['listDirectConversations', () => gApi.listDirectConversations(g, 'inbox')],
      ['getMyFootprint', () => gApi.getMyFootprint(g)],
      ['listMarkedPosts', () => gApi.listMarkedPosts(g, 'liked')],
      ['listBlockedUsers', () => gApi.listBlockedUsers(g)],
      ['emitSignal', () => gApi.emitSignal(g, signalInput({ slice: 'meal' }))],
      ['createPost', () => gApi.createPost(g, { text: '游客发帖', slice: 'other' })],
      ['setPostLike', () => gApi.setPostLike(g, post.id, true)],
      ['createComment', () => gApi.createComment(g, { postId: post.id, text: '游客评论' })],
      ['followUser', () => gApi.followUser(g, owner.visitorId)],
      ['sendDirectMessage', () => gApi.sendDirectMessage(g, owner.visitorId, '你好')],
      ['updateVisitorName', () => gApi.updateVisitorName(g, '新代号')],
      ['updateProfile', () => gApi.updateProfile(g, { bio: '游客简介' })],
    ]
    for (const [label, fn] of blockedCalls) {
      const err = await catchDataError(fn())
      expect([err.code, err.reason], label).toEqual(['auth_required', AUTH_REASON])
    }

    // 原始 HTTP：实时票据、专题列表/详情、media 预签名、suggest-signal 对存量游客一律 403 auth_required
    const guestHeaders = {
      origin: TEST_ALLOWED_ORIGIN,
      'x-gs-requested-with': 'fetch',
      cookie: guestClient.cookieHeader(),
      'x-gs-csrf-token': guestClient.getCookie('gs_csrf')!,
      'content-type': 'application/json',
    }
    const rawGuestChecks: Array<[string, string, 'GET' | 'POST', string?]> = [
      ['realtime/ticket', '/api/realtime/ticket', 'POST', '{}'],
      ['plaza/collections', '/api/plaza/collections', 'GET'],
      ['plaza/collections/:slug', '/api/plaza/collections/weekend-coffee', 'GET'],
      ['suggest-signal', `/api/plaza/posts/${post.id}/suggest-signal`, 'POST', '{}'],
      ['media/presign', '/api/media/presign', 'POST', JSON.stringify({ purpose: 'post', contentType: 'image/jpeg', byteSize: 1024 })],
      ['posts/:id/view', `/api/posts/${post.id}/view`, 'POST', '{}'],
    ]
    for (const [label, path, method, body] of rawGuestChecks) {
      const res = await guestClient.raw(path, { method, headers: guestHeaders, ...(body ? { body } : {}) })
      expect(res.status, label).toBe(403)
      const json = (await res.json()) as { error?: { code?: string } }
      expect(json.error?.code, label).toBe('auth_required')
    }

    // 未登录访问业务接口一律 401 unauthorized
    const anon = env.createClient()
    for (const [label, path, method] of [
      ['GET /api/posts', '/api/posts', 'GET'],
      ['GET /api/posts/:id', `/api/posts/${post.id}`, 'GET'],
      ['GET /api/plaza/collections', '/api/plaza/collections', 'GET'],
      ['GET /api/visitors/:id', `/api/visitors/${owner.visitorId}`, 'GET'],
      ['GET /api/slice-id/check', '/api/slice-id/check?sliceId=GS88888888', 'GET'],
      ['POST /api/realtime/ticket', '/api/realtime/ticket', 'POST'],
    ] as const) {
      const res = await anon.raw(path, {
        method,
        headers:
          method === 'POST'
            ? { origin: TEST_ALLOWED_ORIGIN, 'x-gs-requested-with': 'fetch', 'content-type': 'application/json' }
            : {},
        ...(method === 'POST' ? { body: '{}' } : {}),
      })
      expect(res.status, label).toBe(401)
    }

    // 数据库零脏数据
    expect(await owner.api.getPost(owner.visitorId, post.id)).toMatchObject({ likeCount: 0, commentCount: 1, viewCount: 0 })
    expect(await owner.api.getDmUnread(owner.visitorId)).toEqual({ normal: 0, requests: 0 })
  })

  it('3. D1 GET /api/public/posts/:id 无会话返回最小脱敏视图，隐藏/冷静期/封禁统一 404，按 IP 限频 429', async () => {
    const author = await createRegisteredClient(env, { nickname: '分享作者' })
    const post = await author.api.createPost(author.visitorId, {
      title: '周末咖啡探店',
      text: '路过静安寺喝一杯手冲 #咖啡日常',
      slice: 'coffee',
      category: 'city-guide',
    })

    // 1. 无会话可正常拉取，且响应头 private, no-store、字段严格最小化
    const rawRes = await fetch(`${env.baseUrl}/api/public/posts/${post.id}`)
    expect(rawRes.status).toBe(200)
    expect(rawRes.headers.get('cache-control')).toBe('private, no-store')
    const preview = await fetchApiPublicPostPreview(post.id, env.baseUrl)
    expect(preview).toMatchObject({
      id: post.id,
      authorName: '分享作者',
      title: '周末咖啡探店',
      text: '路过静安寺喝一杯手冲 #咖啡日常',
      category: 'city-guide',
      slice: 'coffee',
      tags: ['咖啡日常'],
      isDemo: false,
    })
    const serialized = JSON.stringify(preview)
    expect(serialized).not.toContain(author.visitorId)
    expect(serialized).not.toContain(author.account.sliceId!)
    for (const forbidden of ['likeCount', 'commentCount', 'viewCount', 'authorId', 'sliceId', 'lat', 'lng', 'latGrid']) {
      expect(Object.keys(preview!)).not.toContain(forbidden)
    }

    // 2. 非法 UUID / 不存在均 404
    expect(await fetchApiPublicPostPreview('not-a-uuid', env.baseUrl)).toBeNull()

    // 3. 帖子 auto_hidden=true 时返回 404
    await env.pool.query('UPDATE posts SET auto_hidden = true WHERE id = $1', [post.id])
    expect(await fetchApiPublicPostPreview(post.id, env.baseUrl)).toBeNull()
    await env.pool.query('UPDATE posts SET auto_hidden = false WHERE id = $1', [post.id])
    expect((await fetchApiPublicPostPreview(post.id, env.baseUrl))?.id).toBe(post.id)

    // 4. 作者被封禁时返回 404
    const banRes = await fetch(`${env.baseUrl}/api/admin/penalties`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: TEST_ALLOWED_ORIGIN,
        'x-gs-requested-with': 'fetch',
        'x-gs-admin-token': TEST_ADMIN_TOKEN,
      },
      body: JSON.stringify({ userId: author.visitorId, kind: 'ban', level: 3, reason: '测试 D1 公开预览封禁过滤' }),
    })
    expect(banRes.status).toBe(200)
    expect(await fetchApiPublicPostPreview(post.id, env.baseUrl)).toBeNull()

    // 5. 另一正常作者进入注销冷静期时返回 404
    const author2 = await createRegisteredClient(env, { nickname: '冷静期作者' })
    const post2 = await author2.api.createPost(author2.visitorId, { text: '冷静期帖', slice: 'fresh-air' })
    expect((await fetchApiPublicPostPreview(post2.id, env.baseUrl))?.id).toBe(post2.id)
    const idId = author2.account.identities[0]!.id
    await author2.api.sendAuthCode({ visitorId: author2.visitorId, provider: 'email', identityId: idId, purpose: 'delete_account' })
    await author2.api.requestAccountDeletion(author2.visitorId, {
      identityId: idId,
      code: env.lastOtpFor(author2.email, 'delete_account').code,
    })
    expect(await fetchApiPublicPostPreview(post2.id, env.baseUrl)).toBeNull()
    await author2.api.cancelAccountDeletion(author2.visitorId)
    expect((await fetchApiPublicPostPreview(post2.id, env.baseUrl))?.id).toBe(post2.id)

    // 6. 单 IP 超过 60 次/分钟限频触发 429 rate_limited
    const limiterClient = env.createClient({ extraHeaders: { 'x-forwarded-for': '203.0.113.55' } })
    for (let i = 0; i < 60; i += 1) {
      const r = await limiterClient.fetch(`/api/public/posts/${post2.id}`)
      expect(r.status).toBe(200)
    }
    const over = await limiterClient.fetch(`/api/public/posts/${post2.id}`)
    expect(over.status).toBe(429)
  })

  it('4. D2 存量游客登录/注册并入（mergeGuestTx）与 30 天未并入自动清理（purgeExpiredGuests）', async () => {
    const target = await createRegisteredClient(env, { nickname: '目标老号' })
    const followee = await createRegisteredClient(env, { nickname: '被关注作者' })

    // 存量游客 A：在合并前已关注 followee → 登录 target 时带 guestVisitorId 自动并入关注并删掉游客行
    const { api: guestApiA, visitorId: guestA } = await seedLegacyGuestClient(env, { name: '待并入游客A' })
    await env.pool.query(
      `INSERT INTO follows (follower_id, followee_id, created_at) VALUES ($1, $2, $3::timestamptz)`,
      [guestA, followee.visitorId, env.isoNow()],
    )
    env.advance(61_000)
    await guestApiA.sendAuthCode({ provider: 'email', identifier: target.email, purpose: 'login_or_register' })
    const authRes = await guestApiA.authenticateWithCode({
      provider: 'email',
      identifier: target.email,
      code: env.lastOtpFor(target.email, 'login_or_register').code,
      guestVisitorId: guestA,
      mergeGuestData: true,
    })
    expect(authRes.account.id).toBe(target.visitorId)
    expect(authRes.migratedFromVisitorId).toBe(guestA)
    const guestARow = await env.pool.query('SELECT id FROM users WHERE id = $1', [guestA])
    expect(guestARow.rows.length).toBe(0)
    const followAfter = await env.pool.query(
      'SELECT 1 FROM follows WHERE follower_id = $1 AND followee_id = $2',
      [target.visitorId, followee.visitorId],
    )
    expect(followAfter.rows.length).toBe(1)

    // 存量游客 B（31 天前未并入）与存量游客 C（10 天前未并入）+ 正式用户 target（35 天前创建）
    const nowMs = env.now()
    const oldTs = new Date(nowMs - 31 * DAY_MS).toISOString()
    const recentTs = new Date(nowMs - 10 * DAY_MS).toISOString()
    const { visitorId: expiredGuest, api: expiredGuestApi } = await seedLegacyGuestClient(env, {
      name: '过期游客B',
      createdAt: oldTs,
      updatedAt: oldTs,
    })
    const { visitorId: recentGuest } = await seedLegacyGuestClient(env, {
      name: '未到期游客C',
      createdAt: recentTs,
      updatedAt: recentTs,
    })
    await env.pool.query(`UPDATE users SET created_at = $2::timestamptz, updated_at = $2::timestamptz WHERE id = $1`, [
      target.visitorId,
      new Date(nowMs - 35 * DAY_MS).toISOString(),
    ])

    const purged = await env.purgeExpiredGuests(50)
    expect(purged.deletedCount).toBe(1)

    // B 已被删且 Redis 会话吊销；C（<30d）与正式账号 target 均完好保留
    expect((await env.pool.query('SELECT id FROM users WHERE id = $1', [expiredGuest])).rows.length).toBe(0)
    expect(await expiredGuestApi.getAccount(expiredGuest)).toBeNull()
    expect((await env.pool.query('SELECT id FROM users WHERE id = $1', [recentGuest])).rows.length).toBe(1)
    expect((await env.pool.query('SELECT id FROM users WHERE id = $1', [target.visitorId])).rows.length).toBe(1)
  })

  it('5. 第 7 切片「其他（other）」贯通 0010 迁移全部 5 张表（signals / meet_rooms / posts / user_meetups / rec_funnel_daily）', async () => {
    expect(SLICES.map((s) => s.key)).toEqual(['fresh-air', 'coffee', 'meal', 'basketball', 'badminton', 'gaming', 'other'])

    const owner = await createRegisteredClient(env, { nickname: '其他切片主' })
    const peer = await createRegisteredClient(env, { nickname: '其他搭子' })

    const sig = await owner.api.emitSignal(owner.visitorId, signalInput({ slice: 'other', note: '一起看展自习' }))
    expect(sig.slice).toBe('other')
    expect((await peer.api.getNearbySignals(peer.visitorId, { slice: 'other', origin: ORIGIN, radiusMeters: 2000 })).map((x) => x.id)).toEqual([
      sig.id,
    ])
    expect((await peer.api.getNearbySignals(peer.visitorId, { slice: 'coffee', origin: ORIGIN, radiusMeters: 2000 })).map((x) => x.id)).not.toContain(
      sig.id,
    )

    const resp = await peer.api.respond(peer.visitorId, sig.id)
    const room = await owner.api.accept(owner.visitorId, resp.id)
    const roomRow = await env.pool.query<{ slice: string }>('SELECT slice FROM meet_rooms WHERE id = $1', [room.id])
    expect(roomRow.rows[0]?.slice).toBe('other')
    await owner.api.sendMeetMessage(owner.visitorId, room.id, '到了')
    await peer.api.sendMeetMessage(peer.visitorId, room.id, '我也到了')
    await owner.api.wishBuddy(owner.visitorId, room.id, peer.visitorId)
    await peer.api.wishBuddy(peer.visitorId, room.id, owner.visitorId)
    const meetupRows = await env.pool.query<{ slice: string }>('SELECT slice FROM user_meetups WHERE slice = $1', ['other'])
    expect(meetupRows.rows.length).toBeGreaterThanOrEqual(1)

    const post = await owner.api.createPost(owner.visitorId, { text: '周末逛书店', slice: 'other' })
    expect(post.slice).toBe('other')
    expect((await peer.api.listPosts(peer.visitorId, { slice: 'other' })).items.map((p) => p.id)).toEqual([post.id])

    await env.pool.query(
      `INSERT INTO rec_funnel_daily (day, slice, recall_source, personalize_enabled, exposures, updated_at)
       VALUES ('2026-12-02', 'other', 'city_hot', true, 1, $1)
       ON CONFLICT (day, slice, category, recall_source, personalize_enabled) DO UPDATE SET exposures = rec_funnel_daily.exposures + 1`,
      [env.isoNow()],
    )
    const funnelRow = await env.pool.query<{ slice: string; exposures: string }>(
      `SELECT slice, exposures FROM rec_funnel_daily WHERE day = '2026-12-02' AND slice = 'other' AND recall_source = 'city_hot'`,
    )
    expect(funnelRow.rows[0]?.slice).toBe('other')
    expect(Number(funnelRow.rows[0]?.exposures)).toBeGreaterThanOrEqual(1)
  })
})
