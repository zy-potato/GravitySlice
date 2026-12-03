/**
 * V1.3-3 游客只读边界 + 第 7 切片「其他（other）」真实容器契约测试（PG + PostGIS + Redis）：
 * 1. 游客调用全部写与互动接口一律返回 403 auth_required「请先登录正式账号」，且数据库零残留；
 * 2. 游客只读浏览、搜索、壳层后台轮询放行返回 200（空集 / 0），recordPostView 静默 204 no-op；
 * 3. 游客原地升级（upgradeGuestAccount）放行且升级后同一 visitorId 立即可写；
 * 4. 第 7 切片 'other' 贯通 0010 迁移全部 5 张表（signals / meet_rooms / posts / user_meetups / rec_funnel_daily）。
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { DataError, SLICES, type EmitSignalInput } from '@/data'

import {
  TEST_ALLOWED_ORIGIN,
  createRegisteredClient,
  createTestServer,
  type TestServerContext,
} from './helpers'

const ORIGIN = { lat: 31.2304, lng: 121.4737 }
const AUTH_REASON = '请先登录正式账号'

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

describe('V1.3-3 游客只读边界与第 7 切片「其他」（真实 PG + PostGIS + Redis）', () => {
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

  it('1. 游客全部写与互动接口统一 403 auth_required，且零脏数据；含 suggest-signal 与 media 预签名', async () => {
    const owner = await createRegisteredClient(env, { nickname: '发起人' })
    const peer = await createRegisteredClient(env, { nickname: '回应者' })

    const sig = await owner.api.emitSignal(owner.visitorId, signalInput())
    const resp = await peer.api.respond(peer.visitorId, sig.id)
    const room = await owner.api.accept(owner.visitorId, resp.id)
    await owner.api.sendMeetMessage(owner.visitorId, room.id, '到了')
    const post = await owner.api.createPost(owner.visitorId, { text: '周末咖啡馆', slice: 'coffee' })
    const comment = await peer.api.createComment(peer.visitorId, { postId: post.id, text: '我也想去' })

    // 创建游客会话
    const guestClient = env.createClient()
    const gApi = guestClient.api()
    const guest = await gApi.ensureVisitor({ name: '路过游客', ageConfirmedAt: env.isoNow() })
    const g = guest.id

    const writes: Array<[string, () => Promise<unknown>]> = [
      ['emitSignal', () => gApi.emitSignal(g, signalInput({ slice: 'meal' }))],
      ['collapseSignal', () => gApi.collapseSignal(g, sig.id)],
      ['extendSignal', () => gApi.extendSignal(g, sig.id)],
      ['respond', () => gApi.respond(g, sig.id)],
      ['withdrawResponse', () => gApi.withdrawResponse(g, sig.id)],
      ['accept', () => gApi.accept(g, resp.id)],
      ['decline', () => gApi.decline(g, resp.id)],
      ['sendMeetMessage', () => gApi.sendMeetMessage(g, room.id, '你好')],
      ['leaveMeetRoom', () => gApi.leaveMeetRoom(g, room.id)],
      ['wishBuddy', () => gApi.wishBuddy(g, room.id)],
      ['removeBuddy', () => gApi.removeBuddy(g, owner.visitorId)],
      ['createPost', () => gApi.createPost(g, { text: '游客发帖', slice: 'other' })],
      ['editPost', () => gApi.editPost(g, post.id, { text: '改一下' })],
      ['deletePost', () => gApi.deletePost(g, post.id)],
      ['setPostLike', () => gApi.setPostLike(g, post.id, true)],
      ['setPostFavorite', () => gApi.setPostFavorite(g, post.id, true)],
      ['submitPostFeedback', () => gApi.submitPostFeedback(g, post.id, 'not_interested')],
      ['createComment', () => gApi.createComment(g, { postId: post.id, text: '游客评论' })],
      ['deleteComment', () => gApi.deleteComment(g, comment.id)],
      ['setCommentLike', () => gApi.setCommentLike(g, comment.id, true)],
      ['followUser', () => gApi.followUser(g, owner.visitorId)],
      ['unfollowUser', () => gApi.unfollowUser(g, owner.visitorId)],
      ['sendDirectMessage', () => gApi.sendDirectMessage(g, owner.visitorId, '你好')],
      ['report', () => gApi.report(g, { targetType: 'post', targetId: post.id, reason: '其他' })],
      ['block', () => gApi.block(g, owner.visitorId)],
      ['unblock', () => gApi.unblock(g, owner.visitorId)],
      ['updateVisitorName', () => gApi.updateVisitorName(g, '新代号')],
      ['updateProfile', () => gApi.updateProfile(g, { bio: '游客简介' })],
    ]

    for (const [name, fn] of writes) {
      const err = await catchDataError(fn())
      expect([err.code, err.reason], name).toEqual(['auth_required', AUTH_REASON])
    }

    // 校验原始 HTTP 状态码 403 + 覆盖 suggest-signal 与媒体上传预签名路由
    const writeHeaders = {
      origin: TEST_ALLOWED_ORIGIN,
      'x-gs-requested-with': 'fetch',
      cookie: guestClient.cookieHeader(),
      'x-gs-csrf-token': guestClient.getCookie('gs_csrf')!,
      'content-type': 'application/json',
    }
    const rawChecks: Array<[string, string, Record<string, unknown>]> = [
      ['suggest-signal', `/api/plaza/posts/${post.id}/suggest-signal`, {}],
      ['media/presign', '/api/media/presign', { purpose: 'post', contentType: 'image/jpeg', sizeBytes: 1024 }],
      ['media/video/presign', '/api/media/video/presign', { purpose: 'post', contentType: 'video/mp4', sizeBytes: 4096 }],
    ]
    for (const [label, path, body] of rawChecks) {
      const res = await guestClient.raw(path, {
        method: 'POST',
        headers: writeHeaders,
        body: JSON.stringify(body),
      })
      expect(res.status, label).toBe(403)
      const json = (await res.json()) as { error?: { code?: string; reason?: string } }
      expect(json.error?.code, label).toBe('auth_required')
      expect(json.error?.reason, label).toBe(AUTH_REASON)
    }

    // 数据库零残留校验
    expect(await gApi.listMySignals(g)).toEqual([])
    expect(await owner.api.getPost(owner.visitorId, post.id)).toMatchObject({ likeCount: 0, commentCount: 1, viewCount: 0 })
    expect((await owner.api.getSocialCounts(owner.visitorId, owner.visitorId)).followerCount).toBe(0)
    expect((await owner.api.getSignal(owner.visitorId, sig.id))?.responseCount).toBe(1)
    expect((await gApi.getVisitor(g))?.name).toBe('路过游客')
    expect(await owner.api.getDmUnread(owner.visitorId)).toEqual({ normal: 0, requests: 0 })
  })

  it('2. 游客只读浏览、搜索、壳层轮询均 200 放行；recordPostView 静默 204 no-op；升级后立即可写', async () => {
    const owner = await createRegisteredClient(env, { nickname: '广场作者' })
    const peer = await createRegisteredClient(env, { nickname: '评论者' })

    const sig = await owner.api.emitSignal(owner.visitorId, signalInput())
    const post = await owner.api.createPost(owner.visitorId, { title: '手冲日记', text: '周末来喝咖啡', slice: 'coffee' })
    const comment = await peer.api.createComment(peer.visitorId, { postId: post.id, text: '好赞' })

    const guestClient = env.createClient()
    const gApi = guestClient.api()
    const guest = await gApi.ensureVisitor({ name: '看客', ageConfirmedAt: env.isoNow() })
    const g = guest.id

    // 只读浏览与搜索放行
    expect((await gApi.getNearbySignals(g, { slice: 'coffee', origin: ORIGIN, radiusMeters: 2000 })).map((s) => s.id)).toEqual([
      sig.id,
    ])
    expect((await gApi.getSignal(g, sig.id))?.id).toBe(sig.id)
    expect((await gApi.listPosts(g)).items.map((p) => p.id)).toContain(post.id)
    expect((await gApi.getPost(g, post.id))?.id).toBe(post.id)
    expect((await gApi.listComments(g, post.id)).threads.map((th) => th.comment.id)).toEqual([comment.id])
    expect(await gApi.getCommentContext(g, comment.id)).not.toBeNull()
    expect((await gApi.getUserProfile(g, owner.visitorId))?.visitor.id).toBe(owner.visitorId)
    expect((await gApi.listUserPosts(g, owner.visitorId)).items.map((p) => p.id)).toEqual([post.id])
    expect((await gApi.listFollows(g, owner.visitorId, 'followers')).items).toEqual([])
    expect((await gApi.searchPosts(g, '咖啡')).items.map((p) => p.id)).toContain(post.id)
    expect((await gApi.searchUsers(g, '广场作者')).items.map((u) => u.user.id)).toContain(owner.visitorId)
    expect((await gApi.getAccount(g))?.isRegistered).toBe(false)

    // 壳层后台轮询返回空集 / 0，不抛 403
    expect(await gApi.listMySignals(g)).toEqual([])
    expect(await gApi.listMyMeetRooms(g)).toEqual([])
    expect(await gApi.listBuddies(g)).toEqual([])
    expect((await gApi.listNotifications(g, 'all')).items).toEqual([])
    expect((await gApi.getNotificationUnread(g)).total).toBe(0)
    expect(await gApi.getDmUnread(g)).toEqual({ normal: 0, requests: 0 })
    expect((await gApi.listDirectConversations(g, 'inbox')).items).toEqual([])
    expect((await gApi.getMyFootprint(g)).totalMeets).toBe(0)
    expect(await gApi.listMarkedPosts(g, 'liked')).toEqual([])
    expect((await gApi.listBlockedUsers(g)).items).toEqual([])

    // recordPostView：游客静默 204 no-op，不计数、不抛错；正式账号照常计数
    const viewRes = await guestClient.raw(`/api/posts/${post.id}/view`, {
      method: 'POST',
      headers: {
        origin: TEST_ALLOWED_ORIGIN,
        'x-gs-requested-with': 'fetch',
        cookie: guestClient.cookieHeader(),
        'x-gs-csrf-token': guestClient.getCookie('gs_csrf')!,
      },
    })
    expect(viewRes.status).toBe(204)
    expect((await owner.api.getPost(owner.visitorId, post.id))?.viewCount).toBe(0)
    await peer.api.recordPostView(peer.visitorId, post.id)
    expect((await owner.api.getPost(owner.visitorId, post.id))?.viewCount).toBe(1)

    // 游客原地升级后，同一 visitorId 立即可写
    await gApi.sendAuthCode({ visitorId: g, provider: 'email', identifier: 'guest-upgrade@example.com', purpose: 'upgrade' })
    const upgraded = await gApi.upgradeGuestAccount(g, {
      provider: 'email',
      identifier: 'guest-upgrade@example.com',
      code: env.lastOtpFor('guest-upgrade@example.com', 'upgrade').code,
    })
    expect(upgraded.id).toBe(g)
    expect((await gApi.setPostLike(g, post.id, true)).liked).toBe(true)
    expect((await gApi.emitSignal(g, signalInput({ slice: 'other', note: '升级后第一条' }))).slice).toBe('other')
  })

  it('3. 第 7 切片「其他（other）」贯通 0010 迁移全部 5 张表（signals / meet_rooms / posts / user_meetups / rec_funnel_daily）', async () => {
    expect(SLICES.map((s) => s.key)).toEqual(['fresh-air', 'coffee', 'meal', 'basketball', 'badminton', 'gaming', 'other'])

    const owner = await createRegisteredClient(env, { nickname: '其他切片主' })
    const peer = await createRegisteredClient(env, { nickname: '其他搭子' })

    // signals + meet_rooms + user_meetups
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

    // posts
    const post = await owner.api.createPost(owner.visitorId, { text: '周末逛书店', slice: 'other' })
    expect(post.slice).toBe('other')
    expect((await peer.api.listPosts(peer.visitorId, { slice: 'other' })).items.map((p) => p.id)).toEqual([post.id])

    // rec_funnel_daily CHECK 约束纳入 'other'（V1.3-4 起主键含 category，缺省 'none'）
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
