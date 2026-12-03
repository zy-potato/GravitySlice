/**
 * V1.3-3 游客只读 + 分享契约（docs/data/v1.3-3-auth-guest-slices.md §2 权限矩阵、§3 第 7 切片）：
 * - 全部写与互动接口：游客一律 DataError('请先登录正式账号', 'auth_required')，且不留下任何数据；
 * - 只读浏览 / 搜索 / 主页 / 评论列表：照常放行；
 * - 壳层后台轮询（我的信号、房间、搭子、通知、私信未读、足迹、标记帖、黑名单）：放行并返回空集 / 0，不抛错；
 * - recordPostView：静默 no-op（不计数、不抛错）；
 * - 原地升级后同一 visitorId 立即可写；演示访客不受此守卫影响（演示伙伴以演示身份写入）；
 * - 第 7 切片「其他（other）」：可发、可按切片筛、帖子可带 other。
 */
import { describe, expect, it } from 'vitest'

import {
  DataError,
  SLICES,
  createLocalApi,
  createMemoryStore,
  type DataStore,
  type EmitSignalInput,
  type MemoryStoreNotifications,
} from '@/data'
import { registerVisitor } from '../support/auth-helper'

const T0 = Date.UTC(2026, 11, 2, 8, 0, 0)
const ORIGIN = { lat: 31.2304, lng: 121.4737 }
const AUTH_REASON = '请先登录正式账号'

const signalInput = (over: Partial<EmitSignalInput> = {}): EmitSignalInput => ({
  slice: 'coffee',
  lat: ORIGIN.lat,
  lng: ORIGIN.lng,
  placeLabel: '楼下咖啡店',
  note: '来一杯',
  need: 2,
  ttlMinutes: 60,
  ...over,
})

function catchDataError(fn: () => unknown): DataError {
  try {
    fn()
  } catch (err) {
    expect(err).toBeInstanceOf(DataError)
    return err as DataError
  }
  throw new Error('预期抛出 DataError')
}

/** 一个正式账号做好的完整场景：信号（含回应与房间）、帖子与评论；另有一位游客 */
function makeScene() {
  let t = T0
  const store = createMemoryStore({ now: () => t }) as DataStore & MemoryStoreNotifications
  const iso = () => new Date(t).toISOString()
  const owner = store.ensureVisitor({ id: 'owner', name: '发起人', ageConfirmedAt: iso() })
  const peer = store.ensureVisitor({ id: 'peer', name: '回应者', ageConfirmedAt: iso() })
  registerVisitor(store, owner.id)
  registerVisitor(store, peer.id)
  const guest = store.ensureVisitor({ id: 'guest', name: '游客', ageConfirmedAt: iso() })

  const signal = store.emitSignal(owner.id, signalInput())
  const response = store.respond(peer.id, signal.id)
  const room = store.accept(owner.id, response.id)
  store.sendMeetMessage(owner.id, room.id, '到了')
  const post = store.createPost(owner.id, { text: '周末咖啡日记', slice: 'coffee' })
  const comment = store.createComment(peer.id, { postId: post.id, text: '我也想去' })
  return { store, owner, peer, guest, signal, room, post, comment, advance: (ms: number) => (t += ms) }
}

describe('1. 游客写与互动：全部 auth_required，且不留下数据', () => {
  it('信号、回应、接头、搭子、帖子、评论、社交、私信、安全与资料：逐个拒绝', () => {
    const { store, owner, guest, signal, room, post, comment } = makeScene()
    const g = guest.id
    const writes: Array<[string, () => unknown]> = [
      ['emitSignal', () => store.emitSignal(g, signalInput({ slice: 'meal' }))],
      ['collapseSignal', () => store.collapseSignal(g, signal.id)],
      ['extendSignal', () => store.extendSignal(g, signal.id)],
      ['respond', () => store.respond(g, signal.id)],
      ['withdrawResponse', () => store.withdrawResponse(g, signal.id)],
      ['accept', () => store.accept(g, 'any-response')],
      ['decline', () => store.decline(g, 'any-response')],
      ['sendMeetMessage', () => store.sendMeetMessage(g, room.id, '你好')],
      ['leaveMeetRoom', () => store.leaveMeetRoom(g, room.id)],
      ['wishBuddy', () => store.wishBuddy(g, room.id)],
      ['removeBuddy', () => store.removeBuddy(g, owner.id)],
      ['createPost', () => store.createPost(g, { text: '游客发帖', slice: 'other' })],
      ['editPost', () => store.editPost(g, post.id, { text: '改一下' })],
      ['deletePost', () => store.deletePost(g, post.id)],
      ['setPostLike', () => store.setPostLike(g, post.id, true)],
      ['setPostFavorite', () => store.setPostFavorite(g, post.id, true)],
      ['submitPostFeedback', () => store.submitPostFeedback(g, post.id, 'not_interested')],
      ['createComment', () => store.createComment(g, { postId: post.id, text: '游客评论' })],
      ['deleteComment', () => store.deleteComment(g, comment.id)],
      ['setCommentLike', () => store.setCommentLike(g, comment.id, true)],
      ['followUser', () => store.followUser(g, owner.id)],
      ['unfollowUser', () => store.unfollowUser(g, owner.id)],
      ['report', () => store.report(g, { targetType: 'post', targetId: post.id, reason: '其他' })],
      ['block', () => store.block(g, owner.id)],
      ['unblock', () => store.unblock(g, owner.id)],
      ['updateVisitorName', () => store.updateVisitorName(g, '新代号')],
    ]
    for (const [name, call] of writes) {
      const e = catchDataError(call)
      expect([e.code, e.reason], name).toEqual(['auth_required', AUTH_REASON])
    }
    // 不留下任何数据
    expect(store.listMySignals(g)).toEqual([])
    expect(store.getPost(owner.id, post.id)).toMatchObject({ likeCount: 0, commentCount: 1 })
    expect(store.getSocialCounts(owner.id, owner.id).followerCount).toBe(0)
    expect(store.getSignal(owner.id, signal.id)?.responseCount).toBe(1)
    expect(store.getVisitor(g)?.name).toBe('游客')
  })

  it('私信、资料与设置：游客不能私信、不能改资料、不能改通知/隐私/私信请求设置（V1.3-4 收口 M-3，统一 auth_required）', () => {
    const { store, owner, guest } = makeScene()
    const dm = catchDataError(() => store.sendDirectMessage(guest.id, owner.id, '你好'))
    expect([dm.code, dm.reason]).toEqual(['auth_required', AUTH_REASON])
    for (const run of [
      () => store.setNotificationSettings(guest.id, { comments: false } as never),
      () => store.setPrivacySettings(guest.id, { hideFollowLists: true }),
      () => store.setDmRequestPolicy(guest.id, 'none'),
    ]) {
      const err = catchDataError(run)
      expect([err.code, err.reason]).toEqual(['auth_required', AUTH_REASON])
    }
    expect(store.getPrivacySettings(guest.id).hideFollowLists).toBe(false)
    const profile = catchDataError(() => store.updateProfile(guest.id, { bio: '游客简介' }))
    expect([profile.code, profile.reason]).toEqual(['auth_required', AUTH_REASON])
    expect(store.getUserProfile(owner.id, guest.id)?.bio).toBe('')
    expect(store.getDmUnread(owner.id)).toEqual({ normal: 0, requests: 0 })
  })
})

describe('2. 游客只读浏览、搜索与壳层轮询照常', () => {
  it('附近、信号详情、广场、帖子、评论、主页、关注列表、搜索：放行', () => {
    const { store, owner, guest, signal, post, comment } = makeScene()
    const g = guest.id
    expect(store.getNearbySignals(g, { slice: 'coffee', origin: ORIGIN, radiusMeters: 2000 }).map((s) => s.id)).toEqual([signal.id])
    expect(store.getSignal(g, signal.id)?.id).toBe(signal.id)
    expect(store.listPosts(g).items.map((p) => p.id)).toContain(post.id)
    expect(store.getPost(g, post.id)?.id).toBe(post.id)
    expect(store.listComments(g, post.id).threads.map((th) => th.comment.id)).toEqual([comment.id])
    expect(store.getCommentContext(g, comment.id)).not.toBeNull()
    expect(store.getUserProfile(g, owner.id)?.visitor.id).toBe(owner.id)
    expect(store.listUserPosts(g, owner.id).items.map((p) => p.id)).toEqual([post.id])
    expect(store.listFollows(g, owner.id, 'followers').items).toEqual([])
    expect(store.searchPosts(g, '咖啡').items.map((p) => p.id)).toContain(post.id)
    expect(() => store.searchUsers(g, '发起人')).not.toThrow()
    expect(store.getAccount(g)?.isRegistered).toBe(false)
  })

  it('壳层后台轮询：返回空集 / 0，不抛错', () => {
    const { store, guest } = makeScene()
    const g = guest.id
    expect(store.listMySignals(g)).toEqual([])
    expect(store.listMyMeetRooms(g)).toEqual([])
    expect(store.listBuddies(g)).toEqual([])
    expect(store.listNotifications(g, 'all').items).toEqual([])
    expect(store.getNotificationUnread(g).total).toBe(0)
    expect(store.getDmUnread(g)).toEqual({ normal: 0, requests: 0 })
    expect(store.listDirectConversations(g, 'inbox').items).toEqual([])
    expect(store.getMyFootprint(g).totalMeets).toBe(0)
    expect(store.listMarkedPosts(g, 'liked')).toEqual([])
    expect(store.listBlockedUsers(g).items).toEqual([])
  })

  it('recordPostView：游客静默 no-op（不计数、不抛错）；正式账号照常计数', () => {
    const { store, owner, peer, guest, post } = makeScene()
    expect(() => store.recordPostView(guest.id, post.id)).not.toThrow()
    expect(store.getPost(owner.id, post.id)?.viewCount).toBe(0)
    store.recordPostView(peer.id, post.id)
    expect(store.getPost(owner.id, post.id)?.viewCount).toBe(1)
  })

  it('认证流程对游客放行：发 upgrade 验证码、原地升级后同一 id 立即可写', () => {
    const { store, guest, post } = makeScene()
    const sent = store.sendAuthCode({ visitorId: guest.id, provider: 'email', identifier: 'guest.up@example.com', purpose: 'upgrade' })
    const acc = store.upgradeGuestAccount(guest.id, { provider: 'email', identifier: 'guest.up@example.com', code: sent.demoCode! })
    expect(acc.id).toBe(guest.id)
    expect(store.setPostLike(guest.id, post.id, true).liked).toBe(true)
    expect(store.emitSignal(guest.id, signalInput({ slice: 'other' })).slice).toBe('other')
  })
})

describe('3. 演示访客不受正式账号守卫影响（演示伙伴以演示身份写入）', () => {
  it('演示访客可回应、发接头消息、评论', () => {
    const { store, owner, post } = makeScene()
    store.seed({ visitors: [{ id: 'demo-actor', name: '演示伙伴', isDemo: true, ageConfirmedAt: new Date(T0).toISOString() }] })
    const s2 = store.emitSignal(owner.id, signalInput({ slice: 'meal' }))
    const r = store.respond('demo-actor', s2.id)
    const room = store.accept(owner.id, r.id)
    expect(store.sendMeetMessage('demo-actor', room.id, '马上到').roomId).toBe(room.id)
    expect(store.createComment('demo-actor', { postId: post.id, text: '演示评论' }).isDemo).toBe(true)
  })
})

describe('4. 第 7 切片「其他（other）」', () => {
  it('SLICES 末尾为 other / 其他 / 7；可发信号、按切片筛选、帖子可带 other', () => {
    expect(SLICES.map((s) => s.key)).toEqual(['fresh-air', 'coffee', 'meal', 'basketball', 'badminton', 'gaming', 'other'])
    expect(SLICES.at(-1)).toMatchObject({ key: 'other', name: '其他', order: 7 })
    const { store, owner, peer } = makeScene()
    const s = store.emitSignal(owner.id, signalInput({ slice: 'other', note: '一起自习' }))
    expect(s.slice).toBe('other')
    expect(store.getNearbySignals(peer.id, { slice: 'other', origin: ORIGIN, radiusMeters: 2000 }).map((x) => x.id)).toEqual([s.id])
    expect(store.getNearbySignals(peer.id, { slice: 'coffee', origin: ORIGIN, radiusMeters: 2000 }).map((x) => x.id)).not.toContain(s.id)
    const p = store.createPost(owner.id, { text: '看展搭子', slice: 'other' })
    expect(p.slice).toBe('other')
    expect(store.listPosts(peer.id, { slice: 'other' }).items.map((x) => x.id)).toEqual([p.id])
  })

  it('local 适配器同样拒绝游客写（异步 reject 同一 DataError）', async () => {
    const api = createLocalApi(createMemoryStore({ now: () => T0 }))
    const guest = await api.ensureVisitor({ id: 'api-guest', ageConfirmedAt: new Date(T0).toISOString() })
    const err = await api.emitSignal(guest.id, signalInput({ slice: 'other' })).then(
      () => null,
      (e: unknown) => e,
    )
    expect(err).toBeInstanceOf(DataError)
    expect((err as DataError).code).toBe('auth_required')
  })
})
