/**
 * V1.1-4 隐私与安全中心与用户昵称搜索契约单测（DATA.md §36）：
 * 覆盖解除拉黑与黑名单分页、隐私设置读写/校验/导入导出/生命周期清理、
 * 隐藏关注/粉丝列表与防探测、用户昵称/引力号搜索与频控/排序/分页、
 * 遗留数据层回归（L-2 importNotifications 过滤拉黑与 conversion 豁免；L-4 DM isRequest 校验与合并升档）、
 * 红线守卫以及 site.ts 安全降级与零 localStorage 访问。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  ACCOUNT_DELETION_COOLING_MS,
  BLOCKED_USERS_LIMIT_MAX,
  BLOCKED_USERS_PAGE_SIZE,
  DataError,
  USER_SEARCH_LIMIT_MAX,
  USER_SEARCH_MINUTE_LIMIT,
  USER_SEARCH_PAGE_SIZE,
  USER_SEARCH_QUERY_MAX,
  USER_SEARCH_WINDOW_MS,
  createLocalApi,
  createMemoryStore,
  createSiteApi,
  exportLocalDirectMessages,
  exportLocalPrivacySettings,
  restoreLocalDirectMessages,
  restoreLocalNotifications,
  restoreLocalPrivacySettings,
  store as globalStore,
  type AccountView,
  type BlockedUserPage,
  type DataStore,
  type FollowPage,
  type MemoryStoreAccounts,
  type MemoryStoreDirectMessages,
  type MemoryStoreNotifications,
  type MemoryStorePrivacy,
  type MemoryStorePrune,
  type PrivacySettings,
  type StoredDirectConversation,
  type StoredDmState,
  type StoredNotificationState,
  type UserProfileView,
  type UserSearchPage,
  type ViewsContainNoCoordinates,
  type ViewsContainNoRawCredentials,
} from '@/data'
import { newId } from '@/lib/id'
import { application } from '../../sites/functions/routes.mjs'
import { createSiteHarness, handlerFetch, type SiteApplication } from '../support/site-impl'

const T0 = Date.UTC(2026, 10, 25, 12, 0, 0)
const ORIGIN = { lat: 31.2304, lng: 121.4737 }

type FullStore = DataStore &
  MemoryStorePrune &
  MemoryStoreAccounts &
  MemoryStoreNotifications &
  MemoryStoreDirectMessages &
  MemoryStorePrivacy

const _coordGuard: ViewsContainNoCoordinates = true
const _credGuard: ViewsContainNoRawCredentials = true
void _coordGuard
void _credGuard

function makeEnv(startMs = T0) {
  let t = startMs
  const store = createMemoryStore({ now: () => t }) as FullStore
  const advance = (ms: number) => {
    t += ms
  }
  const isoNow = () => new Date(t).toISOString()
  let phoneSeq = 0
  let guestSeq = 0

  function makeGuest(name?: string, id?: string) {
    return store.ensureVisitor({
      id: id ?? `g${++guestSeq}-${newId().slice(0, 8)}`,
      name,
      ageConfirmedAt: isoNow(),
    })
  }

  function makeFormal(
    name?: string,
    opts: { bio?: string; adminReservedSliceId?: string; id?: string } = {},
  ): AccountView {
    const guest = makeGuest(name, opts.id)
    const phone = `138${String(1000_0000 + ++phoneSeq).slice(-8)}`
    const sent = store.sendAuthCode({
      visitorId: guest.id,
      provider: 'phone',
      identifier: phone,
      purpose: 'upgrade',
    })
    const account = store.upgradeGuestAccount(guest.id, {
      provider: 'phone',
      identifier: phone,
      code: sent.demoCode!,
      nickname: name,
      adminReservedSliceId: opts.adminReservedSliceId,
    })
    if (opts.bio !== undefined) {
      return store.updateProfile(account.id, { bio: opts.bio })
    }
    return account
  }

  function makeBuddies(aId: string, bId: string) {
    const sig = store.emitSignal(aId, {
      slice: 'coffee',
      lat: ORIGIN.lat,
      lng: ORIGIN.lng,
      placeLabel: '楼下咖啡店',
      note: '喝一杯',
      need: 1,
      ttlMinutes: 30,
    })
    const resp = store.respond(bId, sig.id)
    const room = store.accept(aId, resp.id)
    store.sendMeetMessage(aId, room.id, '到了吗')
    store.sendMeetMessage(bId, room.id, '刚到门口')
    store.wishBuddy(aId, room.id)
    const state = store.wishBuddy(bId, room.id)
    expect(state.isBuddy).toBe(true)
    store.collapseSignal(aId, sig.id)
    return room
  }

  function startDeletion(acc: AccountView): AccountView {
    const identity = acc.identities[0]!
    const sent = store.sendAuthCode({
      visitorId: acc.id,
      provider: identity.provider,
      identityId: identity.id,
      purpose: 'delete_account',
    })
    return store.requestAccountDeletion(acc.id, {
      identityId: identity.id,
      code: sent.demoCode!,
    })
  }

  return { store, now: () => t, advance, isoNow, makeGuest, makeFormal, makeBuddies, startDeletion }
}

function errOf(fn: () => unknown): DataError {
  try {
    fn()
  } catch (err) {
    expect(err).toBeInstanceOf(DataError)
    return err as DataError
  }
  throw new Error('预期抛出 DataError')
}

async function asyncErrOf(promise: Promise<unknown>): Promise<DataError> {
  try {
    await promise
  } catch (err) {
    expect(err).toBeInstanceOf(DataError)
    return err as DataError
  }
  throw new Error('预期 reject DataError')
}

function keysDeep(value: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(value)) value.forEach((v) => keysDeep(v, out))
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      out.add(k)
      keysDeep(v, out)
    }
  }
  return out
}

const COORD_KEYS = [
  'lat',
  'lng',
  'latGrid',
  'lngGrid',
  'latitude',
  'longitude',
  'lon',
  'coords',
  'coordinate',
  'coordinates',
  'origin',
  'distance',
  'distanceBand',
  'placeLabel',
]
const CREDENTIAL_KEYS = [
  'phone',
  'email',
  'identifier',
  'identifierHash',
  'rawIdentifier',
  'password',
  'token',
  'secret',
  'demoCode',
  'code',
  'visitorKey',
]

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('1. §36.1 契约常量', () => {
  it('导出常量符合 DATA §36.1 约定', () => {
    expect(BLOCKED_USERS_PAGE_SIZE).toBe(30)
    expect(BLOCKED_USERS_LIMIT_MAX).toBe(100)
    expect(USER_SEARCH_QUERY_MAX).toBe(20)
    expect(USER_SEARCH_PAGE_SIZE).toBe(20)
    expect(USER_SEARCH_LIMIT_MAX).toBe(50)
    expect(USER_SEARCH_MINUTE_LIMIT).toBe(20)
    expect(USER_SEARCH_WINDOW_MS).toBe(60_000)
  })
})

describe('2. 解除拉黑与黑名单（unblock / listBlockedUsers）', () => {
  it('unblock 权限校验、非法参数拒绝与幂等性', () => {
    const { store, advance, makeGuest, makeFormal, startDeletion } = makeEnv()
    const a = makeGuest('甲')
    const b = makeGuest('乙')

    expect(errOf(() => store.unblock('ghost', b.id)).code).toBe('unauthorized')

    // 冷静期到期后触发惰性清理 → unauthorized
    const doomed = makeFormal('待注销')
    startDeletion(doomed)
    advance(ACCOUNT_DELETION_COOLING_MS)
    expect(errOf(() => store.unblock(doomed.id, b.id)).code).toBe('unauthorized')

    for (const bad of ['', '   ', null, undefined, 123]) {
      const err = errOf(() => store.unblock(a.id, bad as unknown as string))
      expect(err.code).toBe('invalid_input')
      expect(err.reason).toBe('用户标识有误')
    }

    // 未拉黑时解除 & 重复解除均幂等不抛错
    expect(() => store.unblock(a.id, b.id)).not.toThrow()
    store.block(a.id, b.id)
    expect(store.listBlockedUsers(a.id).total).toBe(1)
    expect(() => store.unblock(a.id, b.id)).not.toThrow()
    expect(() => store.unblock(a.id, b.id)).not.toThrow()
    expect(store.listBlockedUsers(a.id).total).toBe(0)
  })

  it('仅删除单向拉黑不动对方拉黑；双方解除后可见性恢复且已清空的关系/私信/旧通知绝不自动恢复', () => {
    const { store, advance, makeFormal, makeBuddies } = makeEnv()
    const a = makeFormal('甲', { bio: '甲的简介' })
    const b = makeFormal('乙', { bio: '乙的简介' })

    // 建立互关、搭子、帖子、信号、私信、互动通知
    store.followUser(a.id, b.id)
    store.followUser(b.id, a.id)
    makeBuddies(a.id, b.id)
    const postB = store.createPost(b.id, { text: '乙发的帖子' })
    store.setPostLike(a.id, postB.id, true)
    store.createComment(a.id, { postId: postB.id, text: '甲的评论' })
    const sigB = store.emitSignal(b.id, {
      slice: 'coffee',
      lat: ORIGIN.lat,
      lng: ORIGIN.lng,
      placeLabel: '静安寺',
      note: '喝一杯',
      need: 1,
      ttlMinutes: 60,
    })
    const dm = store.sendDirectMessage(a.id, b.id, '互关私信')

    expect(store.listNotifications(b.id, 'all').items.length).toBeGreaterThan(0)
    expect(store.listNotifications(a.id, 'all').items.length).toBeGreaterThan(0)

    // 双方互相拉黑
    store.block(a.id, b.id)
    advance(1000)
    store.block(b.id, a.id)

    expect(store.listBlockedUsers(a.id).items.map((x) => x.user.id)).toEqual([b.id])
    expect(store.listBlockedUsers(b.id).items.map((x) => x.user.id)).toEqual([a.id])

    // 甲单向解除对乙的拉黑 → 乙对甲的拉黑仍保留，可见性仍受阻
    store.unblock(a.id, b.id)
    expect(store.listBlockedUsers(a.id)).toEqual({ items: [], nextCursor: null, total: 0 })
    expect(store.listBlockedUsers(b.id).items.map((x) => x.user.id)).toEqual([a.id])
    expect(store.getUserProfile(a.id, b.id)).toBeNull()
    expect(store.getPost(a.id, postB.id)).toBeNull()
    expect(store.getSignal(a.id, sigB.id)).toBeNull()
    expect(store.getDirectPeerState(a.id, b.id).mode).toBe('unavailable')

    // 乙也解除对甲的拉黑 → 主页/帖子/信号可见性与可私信状态恢复
    store.unblock(b.id, a.id)
    expect(store.listBlockedUsers(b.id)).toEqual({ items: [], nextCursor: null, total: 0 })
    expect(store.getUserProfile(a.id, b.id)?.visitor.id).toBe(b.id)
    expect(store.getPost(a.id, postB.id)?.id).toBe(postB.id)
    expect(store.listUserPosts(a.id, b.id).items.map((p) => p.id)).toEqual([postB.id])
    expect(store.getSignal(a.id, sigB.id)?.id).toBe(sigB.id)
    expect(
      store
        .getNearbySignals(a.id, { slice: 'coffee', origin: ORIGIN, radiusMeters: 2000 })
        .some((s) => s.id === sigB.id),
    ).toBe(true)
    expect(store.getDirectPeerState(a.id, b.id).mode).toBe('request')

    // 但此前已清零的关注/粉丝/互关/搭子/私信/历史通知绝不自动恢复
    expect(store.getSocialCounts(a.id)).toEqual({ followingCount: 0, followerCount: 0, mutualCount: 0 })
    expect(store.getSocialCounts(b.id)).toEqual({ followingCount: 0, followerCount: 0, mutualCount: 0 })
    expect(store.getSocialRelations(a.id, [b.id])[b.id]).toEqual({
      isFollowing: false,
      isFollower: false,
      isMutual: false,
      isBuddy: false,
    })
    expect(store.listBuddies(a.id)).toEqual([])
    expect(store.listBuddies(b.id)).toEqual([])
    expect(store.getDirectConversation(a.id, dm.conversation.id)).toBeNull()
    expect(store.getDirectConversation(b.id, dm.conversation.id)).toBeNull()
    expect(store.listDirectConversations(a.id, 'inbox')).toEqual({ items: [], nextCursor: null })
    expect(store.listDirectConversations(b.id, 'inbox')).toEqual({ items: [], nextCursor: null })
    // 互约搭子会产生 first-buddy 成就通知，拉黑不撤成就（DATA §38.2）：只断言非成就通知清零
    expect(store.listNotifications(a.id, 'all').items.filter((n) => n.kind !== 'achievement')).toEqual([])
    expect(store.listNotifications(b.id, 'all').items.filter((n) => n.kind !== 'achievement')).toEqual([])
  })

  it('listBlockedUsers 仅含本人拉黑、按 blockedAt DESC + blockedId ASC 游标分页、拒绝非法分页参数并支持被 prune 演示访客兜底解除', () => {
    const { store, advance, makeGuest, makeFormal } = makeEnv()
    const me = makeGuest('本人')
    const blocker = makeGuest('拉黑我的人')
    expect(errOf(() => store.listBlockedUsers('ghost')).code).toBe('unauthorized')

    // 别人拉黑我，绝不出现在我的黑名单里
    store.block(blocker.id, me.id)
    expect(store.listBlockedUsers(me.id)).toEqual({ items: [], nextCursor: null, total: 0 })

    // 构造同毫秒 tie-break 与不同时间戳的拉黑记录
    const uB = makeGuest('B', 'u-b')
    const uA = makeGuest('A', 'u-a')
    const uNewest = makeFormal('最新正式', { bio: '已注销前简介', id: 'u-z' })
    store.block(me.id, uB.id)
    store.block(me.id, uA.id) // 与 uB 同毫秒，blockedId ASC → u-a 在 u-b 前
    advance(1000)
    store.block(me.id, uNewest.id) // 更新时间，排第一

    const p1 = store.listBlockedUsers(me.id, { limit: 2 })
    expect(p1.total).toBe(3)
    expect(p1.items.map((x) => x.user.id)).toEqual([uNewest.id, uA.id])
    expect(p1.items[0]).toMatchObject({ bio: '已注销前简介', isRegistered: true })
    expect(p1.nextCursor).not.toBeNull()

    // 游标指向的 u-a 已被解除后，下一页仍能顺畅接上 u-b
    store.unblock(me.id, uA.id)
    const p2 = store.listBlockedUsers(me.id, { cursor: p1.nextCursor, limit: 2 })
    expect(p2.total).toBe(2)
    expect(p2.items.map((x) => x.user.id)).toEqual([uB.id])
    expect(p2.nextCursor).toBeNull()

    // 清空再测 35 条默认分页（30）与 limit 上限钳制（100）
    store.unblock(me.id, uNewest.id)
    store.unblock(me.id, uB.id)
    const many = Array.from({ length: BLOCKED_USERS_PAGE_SIZE + 5 }, (_, i) =>
      makeGuest(`批量${i}`, `bulk-${String(i).padStart(2, '0')}`),
    )
    for (const u of many) {
      advance(10)
      store.block(me.id, u.id)
    }
    const defaultPage = store.listBlockedUsers(me.id)
    expect(defaultPage.items).toHaveLength(BLOCKED_USERS_PAGE_SIZE)
    expect(defaultPage.total).toBe(BLOCKED_USERS_PAGE_SIZE + 5)
    expect(defaultPage.nextCursor).not.toBeNull()
    const restPage = store.listBlockedUsers(me.id, { cursor: defaultPage.nextCursor })
    expect(restPage.items).toHaveLength(5)
    expect(restPage.nextCursor).toBeNull()
    const seenIds = [...defaultPage.items, ...restPage.items].map((x) => x.user.id)
    expect(new Set(seenIds).size).toBe(BLOCKED_USERS_PAGE_SIZE + 5)
    expect(store.listBlockedUsers(me.id, { limit: 999 }).items).toHaveLength(BLOCKED_USERS_PAGE_SIZE + 5)

    // 非法分页参数拒绝
    for (const badOpts of [
      { cursor: 'bad-cursor' },
      { cursor: 123 as unknown as string },
      { limit: Number.NaN },
      { limit: Number.POSITIVE_INFINITY },
      { limit: '2' as unknown as number },
    ]) {
      expect(errOf(() => store.listBlockedUsers(me.id, badOpts)).code).toBe('invalid_input')
    }

    // 被 prune 的演示访客通过 fallbackPublic 保留可解除行
    store.seed({ visitors: [{ id: 'demo-pruned-1', name: '演示路人', avatarSeed: 'demoabcd', isDemo: true }] })
    advance(1000)
    store.block(me.id, 'demo-pruned-1')
    store.prune({ visitorIds: ['demo-pruned-1'] })
    expect(store.getVisitor('demo-pruned-1')).toBeNull()

    const afterPrune = store.listBlockedUsers(me.id, { limit: 1 })
    expect(afterPrune.items[0]).toMatchObject({
      user: {
        id: 'demo-pruned-1',
        name: '未知访客',
        avatarSeed: 'demo-pruned-1',
        isDemo: false,
      },
      bio: '',
      isRegistered: false,
    })
    store.unblock(me.id, 'demo-pruned-1')
    expect(store.listBlockedUsers(me.id, { limit: 1 }).items[0]?.user.id).not.toBe('demo-pruned-1')
  })
})

describe('3. 隐私设置（getPrivacySettings / setPrivacySettings / 持久化 / 生命周期）', () => {
  it('默认全 false、真实正式账号与非演示游客均可修改、演示访客与冷静期 forbidden、补丁校验与局部更新', () => {
    const { store, makeGuest, makeFormal, startDeletion } = makeEnv()
    const guest = makeGuest('非演示游客')
    const formal = makeFormal('正式用户')
    store.seed({ visitors: [{ id: 'demo-priv-1', name: '演示用户', isDemo: true } as never] })

    expect(errOf(() => store.getPrivacySettings('ghost')).code).toBe('unauthorized')
    expect(errOf(() => store.setPrivacySettings('ghost', { hideFollowLists: true })).code).toBe('unauthorized')

    // 默认全 false 且返回拷贝不被外部篡改影响
    const initial = store.getPrivacySettings(guest.id)
    expect(initial).toEqual({ hideFollowLists: false, hideFromNicknameSearch: false })
    initial.hideFollowLists = true
    expect(store.getPrivacySettings(guest.id)).toEqual({ hideFollowLists: false, hideFromNicknameSearch: false })

    // 演示访客 forbidden
    expect(errOf(() => store.setPrivacySettings('demo-priv-1', { hideFollowLists: true })).code).toBe('forbidden')

    // 非演示游客允许设置且局部更新保留另一字段
    expect(store.setPrivacySettings(guest.id, { hideFollowLists: true })).toEqual({
      hideFollowLists: true,
      hideFromNicknameSearch: false,
    })
    expect(store.setPrivacySettings(guest.id, { hideFromNicknameSearch: true })).toEqual({
      hideFollowLists: true,
      hideFromNicknameSearch: true,
    })
    expect(store.setPrivacySettings(guest.id, {})).toEqual({
      hideFollowLists: true,
      hideFromNicknameSearch: true,
    })
    expect(store.setPrivacySettings(guest.id, { hideFollowLists: false })).toEqual({
      hideFollowLists: false,
      hideFromNicknameSearch: true,
    })

    // 真实正式账号允许设置
    expect(store.setPrivacySettings(formal.id, { hideFollowLists: true })).toEqual({
      hideFollowLists: true,
      hideFromNicknameSearch: false,
    })

    // 非法 patch（非对象 / 数组 / 多余键 / 非布尔值）均抛 invalid_input 且不改原值
    for (const bad of [
      null,
      [],
      'str',
      123,
      { extra: true },
      { hideFollowLists: false, extra: true },
      { hideFollowLists: 'true' },
      { hideFromNicknameSearch: 1 },
      { hideFollowLists: undefined },
    ]) {
      const err = errOf(() => store.setPrivacySettings(formal.id, bad as never))
      expect(err.code).toBe('invalid_input')
      expect(err.reason).toBe('无效的隐私设置')
    }
    expect(store.getPrivacySettings(formal.id)).toEqual({
      hideFollowLists: true,
      hideFromNicknameSearch: false,
    })

    // 注销冷静期 forbidden，撤销后恢复可改
    startDeletion(formal)
    expect(errOf(() => store.setPrivacySettings(formal.id, { hideFollowLists: false })).code).toBe('forbidden')
    store.cancelAccountDeletion(formal.id)
    expect(store.setPrivacySettings(formal.id, { hideFromNicknameSearch: true })).toEqual({
      hideFollowLists: true,
      hideFromNicknameSearch: true,
    })
  })

  it('exportPrivacySettings / importPrivacySettings 与全局 exportLocalPrivacySettings / restoreLocalPrivacySettings 校验', () => {
    const { store, makeGuest } = makeEnv()
    const real = makeGuest('真实游客')
    store.seed({ visitors: [{ id: 'demo-priv-exp', name: '演示', isDemo: true } as never] })

    // 内存 store 导出/导入
    expect(store.exportPrivacySettings('missing')).toEqual({ hideFollowLists: false, hideFromNicknameSearch: false })
    expect(store.exportPrivacySettings('demo-priv-exp')).toEqual({ hideFollowLists: false, hideFromNicknameSearch: false })
    expect(store.importPrivacySettings('missing', { hideFollowLists: true })).toBe(false)
    expect(store.importPrivacySettings('demo-priv-exp', { hideFollowLists: true })).toBe(false)
    expect(store.importPrivacySettings(real.id, null)).toBe(false)
    expect(store.importPrivacySettings(real.id, ['hideFollowLists'])).toBe(false)

    // 非法键值被忽略、合法布尔键值生效
    expect(
      store.importPrivacySettings(real.id, {
        hideFollowLists: true,
        hideFromNicknameSearch: 'yes',
        unknownKey: true,
      }),
    ).toBe(true)
    expect(store.exportPrivacySettings(real.id)).toEqual({
      hideFollowLists: true,
      hideFromNicknameSearch: false,
    })
    expect(store.importPrivacySettings(real.id, { hideFromNicknameSearch: true })).toBe(true)
    expect(store.getPrivacySettings(real.id)).toEqual({
      hideFollowLists: true,
      hideFromNicknameSearch: true,
    })

    // 全局 exportLocalPrivacySettings / restoreLocalPrivacySettings
    const gId = `priv-local-${newId()}`
    const gDemoId = `demo-priv-local-${newId().slice(0, 6)}`
    globalStore.ensureVisitor({ id: gId, name: '全局本地游客', ageConfirmedAt: new Date().toISOString() })
    globalStore.seed({ visitors: [{ id: gDemoId, name: '全局演示', isDemo: true } as never] })
    try {
      expect(exportLocalPrivacySettings('non-existent-visitor')).toEqual({
        hideFollowLists: false,
        hideFromNicknameSearch: false,
      })
      expect(restoreLocalPrivacySettings('non-existent-visitor', { hideFollowLists: true })).toBe(false)
      expect(restoreLocalPrivacySettings(123 as unknown as string, { hideFollowLists: true })).toBe(false)
      expect(restoreLocalPrivacySettings(gDemoId, { hideFollowLists: true })).toBe(false)
      expect(restoreLocalPrivacySettings(gId, null)).toBe(false)
      expect(restoreLocalPrivacySettings(gId, [])).toBe(false)

      expect(
        restoreLocalPrivacySettings(gId, {
          hideFollowLists: true,
          hideFromNicknameSearch: 123,
          evil: true,
        }),
      ).toBe(true)
      expect(exportLocalPrivacySettings(gId)).toEqual({
        hideFollowLists: true,
        hideFromNicknameSearch: false,
      })
      expect(globalStore.getPrivacySettings(gId)).toEqual({
        hideFollowLists: true,
        hideFromNicknameSearch: false,
      })
    } finally {
      globalStore.prune({ visitorIds: [gId, gDemoId] })
    }
  })

  it('mergeGuestIntoAccount 逻辑或继承隐私设置与清理游客；purgeDeletedAccount 与 prune 清理隐私与搜索频控', () => {
    const { store, advance, makeGuest, makeFormal, startDeletion } = makeEnv()

    // 1) mergeGuestIntoAccount：target(false, true) || guest(true, false) => (true, true)
    const target = makeGuest('目标未升')
    const phone = '13900008888'
    const s1 = store.sendAuthCode({ visitorId: target.id, provider: 'phone', identifier: phone, purpose: 'upgrade' })
    const registered = store.upgradeGuestAccount(target.id, {
      provider: 'phone',
      identifier: phone,
      code: s1.demoCode!,
    })
    store.setPrivacySettings(registered.id, { hideFollowLists: false, hideFromNicknameSearch: true })

    const guest = makeGuest('待合并游客')
    store.setPrivacySettings(guest.id, { hideFollowLists: true, hideFromNicknameSearch: false })
    for (let i = 0; i < USER_SEARCH_MINUTE_LIMIT; i += 1) {
      store.searchUsers(guest.id, '目标')
    }
    expect(errOf(() => store.searchUsers(guest.id, '目标')).code).toBe('rate_limited')

    const s2 = store.sendAuthCode({ provider: 'phone', identifier: phone, purpose: 'login_or_register' })
    const authRes = store.authenticateWithCode({
      provider: 'phone',
      identifier: phone,
      code: s2.demoCode!,
      guestVisitorId: guest.id,
      mergeGuestData: true,
    })
    expect(authRes.migratedFromVisitorId).toBe(guest.id)
    expect(store.getPrivacySettings(registered.id)).toEqual({
      hideFollowLists: true,
      hideFromNicknameSearch: true,
    })
    // 目标账号自己的搜索频控未受游客影响，且游客旧 id 重建后隐私与频控全归零
    expect(() => store.searchUsers(registered.id, '目标')).not.toThrow()
    expect(store.getVisitor(guest.id)).toBeNull()
    store.ensureVisitor({ id: guest.id, name: '同ID重建游客', ageConfirmedAt: new Date().toISOString() })
    expect(store.getPrivacySettings(guest.id)).toEqual({ hideFollowLists: false, hideFromNicknameSearch: false })
    expect(() => store.searchUsers(guest.id, '目标')).not.toThrow()

    // 2) purgeDeletedAccount 清理 privacySettings 与 userSearchRateEvents
    const doomed = makeFormal('注销清理者')
    store.setPrivacySettings(doomed.id, { hideFollowLists: true, hideFromNicknameSearch: true })
    for (let i = 0; i < USER_SEARCH_MINUTE_LIMIT; i += 1) {
      store.searchUsers(doomed.id, '目标')
    }
    startDeletion(doomed)
    advance(ACCOUNT_DELETION_COOLING_MS)
    // 触发惰性清理
    expect(store.getVisitor(doomed.id)).toBeNull()
    store.ensureVisitor({ id: doomed.id, name: '注销后同ID', ageConfirmedAt: new Date().toISOString() })
    expect(store.getPrivacySettings(doomed.id)).toEqual({ hideFollowLists: false, hideFromNicknameSearch: false })
    expect(() => store.searchUsers(doomed.id, '目标')).not.toThrow()

    // 3) prune 清理非正式访客的 privacySettings 与 userSearchRateEvents
    const prunedGuest = makeGuest('被清理游客')
    store.setPrivacySettings(prunedGuest.id, { hideFollowLists: true, hideFromNicknameSearch: true })
    for (let i = 0; i < USER_SEARCH_MINUTE_LIMIT; i += 1) {
      store.searchUsers(prunedGuest.id, '目标')
    }
    store.prune({ visitorIds: [prunedGuest.id] })
    store.ensureVisitor({ id: prunedGuest.id, name: '清理后同ID', ageConfirmedAt: new Date().toISOString() })
    expect(store.getPrivacySettings(prunedGuest.id)).toEqual({ hideFollowLists: false, hideFromNicknameSearch: false })
    expect(() => store.searchUsers(prunedGuest.id, '目标')).not.toThrow()
  })

  it('H-1 回归：刷新恢复游客 G 后合并登录已有账号 T，保留逻辑或隐私设置并清除 gs.privacy.<G>', async () => {
    const mem = new Map<string, string>()
    const fakeStorage = {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => {
        mem.set(k, v)
      },
      removeItem: (k: string) => {
        mem.delete(k)
      },
    }
    vi.stubGlobal('localStorage', fakeStorage)
    vi.stubGlobal('window', { localStorage: fakeStorage })

    // 预置本机已存在的正式账号 T（落盘 gs.accounts + gs.privacy.<T>）
    const seedStore = createMemoryStore({ now: () => T0 }) as FullStore
    const tId = newId()
    const phoneT = '13900007777'
    seedStore.ensureVisitor({ id: tId, name: '老账号T', ageConfirmedAt: new Date(T0).toISOString() })
    const sentUpgrade = seedStore.sendAuthCode({
      visitorId: tId,
      provider: 'phone',
      identifier: phoneT,
      purpose: 'upgrade',
    })
    seedStore.upgradeGuestAccount(tId, {
      provider: 'phone',
      identifier: phoneT,
      code: sentUpgrade.demoCode!,
      nickname: '老账号T',
    })
    mem.set('gs.accounts', JSON.stringify(seedStore.exportAccounts()))
    mem.set(
      `gs.privacy.${tId}`,
      JSON.stringify({ hideFollowLists: false, hideFromNicknameSearch: true } satisfies PrivacySettings),
    )

    // 模拟刷新页面：重置模块缓存并重新导入数据层与 localPosts
    vi.resetModules()
    try {
      const freshData = await import('@/data')
      const localPosts = await import('@/app/plaza/localPosts')

      const gId = newId()
      freshData.store.ensureVisitor({ id: gId, name: '合并游客G', ageConfirmedAt: new Date(T0).toISOString() })
      await localPosts.restoreLocalPostsOnce(gId)

      // 游客 G 开启 hideFollowLists 并落盘 gs.privacy.<G>
      freshData.store.setPrivacySettings(gId, { hideFollowLists: true })
      await localPosts.persistPrivacySettings(gId)
      expect(mem.get(`gs.privacy.${gId}`)).toBe(
        JSON.stringify({ hideFollowLists: true, hideFromNicknameSearch: false }),
      )

      // 游客 G 合并登录正式账号 T + migrateLocalVisitorData(G, T)
      const sentLogin = freshData.store.sendAuthCode({
        provider: 'phone',
        identifier: phoneT,
        purpose: 'login_or_register',
      })
      const authRes = freshData.store.authenticateWithCode({
        provider: 'phone',
        identifier: phoneT,
        code: sentLogin.demoCode!,
        guestVisitorId: gId,
        mergeGuestData: true,
      })
      expect(authRes.account.id).toBe(tId)
      expect(authRes.migratedFromVisitorId).toBe(gId)

      await localPosts.migrateLocalVisitorData(gId, tId)

      const expectedMerged: PrivacySettings = {
        hideFollowLists: true,
        hideFromNicknameSearch: true,
      }
      expect(freshData.store.getPrivacySettings(tId)).toEqual(expectedMerged)
      expect(JSON.parse(mem.get(`gs.privacy.${tId}`) ?? 'null')).toEqual(expectedMerged)
      expect(mem.has(`gs.privacy.${gId}`)).toBe(false)
    } finally {
      vi.resetModules()
    }
  })
})

describe('4. 隐藏关注/粉丝列表（hideFollowLists 联动与防探测）', () => {
  it('开启 hideFollowLists 后：本人不受限、他人主页保留真实计数且 followListsHidden=true、listFollows 返回 hidden:true', () => {
    const { store, makeFormal, makeGuest } = makeEnv()
    const target = makeFormal('隐私主播', { adminReservedSliceId: 'XL10203040' })
    const viewer = makeGuest('路人')
    const peer1 = makeGuest('互关一')
    const peer2 = makeGuest('粉丝二')

    store.followUser(target.id, peer1.id)
    store.followUser(peer1.id, target.id)
    store.followUser(peer2.id, target.id)

    store.setPrivacySettings(target.id, { hideFollowLists: true })

    // 本人查看：followListsHidden 恒 false，listFollows 正常返回且不带 hidden
    const selfProfile = store.getUserProfile(target.id, target.id)!
    expect(selfProfile.isMe).toBe(true)
    expect(selfProfile.followListsHidden).toBe(false)
    expect(selfProfile.counts).toEqual({ followingCount: 1, followerCount: 2, mutualCount: 1 })
    const selfFollowing = store.listFollows(target.id, target.id, 'following')
    expect(selfFollowing.total).toBe(1)
    expect(selfFollowing.items.map((i) => i.user.id)).toEqual([peer1.id])
    expect('hidden' in selfFollowing).toBe(false)

    // 他人查看主页（visitorId 与 sliceId 均如此）：followListsHidden === true，但三项 counts 仍返回真实数值
    for (const handle of [target.id, 'xl10203040']) {
      const otherProfile = store.getUserProfile(viewer.id, handle)!
      expect(otherProfile.isMe).toBe(false)
      expect(otherProfile.followListsHidden).toBe(true)
      expect(otherProfile.counts).toEqual({ followingCount: 1, followerCount: 2, mutualCount: 1 })
    }

    // 他人调 listFollows 三 tab 均返回 hidden: true 的空页
    for (const tab of ['following', 'followers', 'mutual'] as const) {
      expect(store.listFollows(viewer.id, target.id, tab)).toEqual({
        items: [],
        nextCursor: null,
        total: 0,
        hidden: true,
      })
    }

    // 关闭隐藏后恢复正常
    store.setPrivacySettings(target.id, { hideFollowLists: false })
    expect(store.getUserProfile(viewer.id, target.id)?.followListsHidden).toBe(false)
    const reopened = store.listFollows(viewer.id, target.id, 'followers')
    expect(reopened.total).toBe(2)
    expect(reopened.items).toHaveLength(2)
    expect('hidden' in reopened).toBe(false)
  })

  it('防探测：双向拉黑或目标不存在时 listFollows 返回空页且绝不设置 hidden 字段', () => {
    const { store, makeGuest } = makeEnv()
    const target = makeGuest('开启隐藏者')
    const blockerViewer = makeGuest('拉黑对方者')
    const blockedViewer = makeGuest('被对方拉黑者')
    const fan = makeGuest('普通粉丝')

    store.followUser(fan.id, target.id)
    store.setPrivacySettings(target.id, { hideFollowLists: true })

    store.block(blockerViewer.id, target.id)
    store.block(target.id, blockedViewer.id)

    for (const viewer of [blockerViewer.id, blockedViewer.id]) {
      expect(store.getUserProfile(viewer, target.id)).toBeNull()
      for (const tab of ['following', 'followers', 'mutual'] as const) {
        const page = store.listFollows(viewer, target.id, tab)
        expect(page).toEqual({ items: [], nextCursor: null, total: 0 })
        expect('hidden' in page).toBe(false)
      }
    }

    // 目标不存在同样不设 hidden
    const missingPage = store.listFollows(fan.id, 'non-existent-target', 'following')
    expect(missingPage).toEqual({ items: [], nextCursor: null, total: 0 })
    expect('hidden' in missingPage).toBe(false)
  })
})

describe('5. 用户搜索（searchUsers）', () => {
  it('权限、STRIPPED_CHARS 剥离、长度限制（不消耗频控）与 20 次/分钟滚动窗口频控', () => {
    const { store, advance, makeGuest, makeFormal } = makeEnv()
    const viewer = makeGuest('搜索者')
    const otherViewer = makeGuest('另一搜索者')
    makeFormal('  阿梨  ')

    expect(errOf(() => store.searchUsers('ghost', '阿梨')).code).toBe('unauthorized')

    // 空串 / 纯空白 / 仅零宽或表情胶水 / 非字符串 → invalid_input
    for (const bad of ['', '   \n\t  ', '\u200B\u200C\uFEFF', '\u200D\uFE0F', null, 123]) {
      const err = errOf(() => store.searchUsers(viewer.id, bad as unknown as string))
      expect(err.code).toBe('invalid_input')
      expect(err.reason).toBe('请输入昵称或引力号')
    }

    // 超 20 字（按 Unicode 码点计）→ invalid_input
    const overErr = errOf(() => store.searchUsers(viewer.id, '😀'.repeat(USER_SEARCH_QUERY_MAX + 1)))
    expect(overErr.code).toBe('invalid_input')
    expect(overErr.reason).toBe(`搜索词最多 ${USER_SEARCH_QUERY_MAX} 字`)
    expect(errOf(() => store.searchUsers(viewer.id, '字'.repeat(USER_SEARCH_QUERY_MAX + 1))).code).toBe('invalid_input')

    // 连续 25 次 invalid_input（及非法分页参数）绝不消耗频控额度
    for (let i = 0; i < 25; i += 1) {
      expect(errOf(() => store.searchUsers(viewer.id, '')).code).toBe('invalid_input')
      expect(errOf(() => store.searchUsers(viewer.id, '字'.repeat(21))).code).toBe('invalid_input')
      expect(errOf(() => store.searchUsers(viewer.id, '阿梨', { cursor: 'bad' })).code).toBe('invalid_input')
    }

    // 恰好 20 个 emoji 码点允许搜索，且 60s 内第 1..20 次全部成功
    expect(() => store.searchUsers(viewer.id, '😀'.repeat(USER_SEARCH_QUERY_MAX))).not.toThrow()
    // 第 2..20 次
    for (let i = 1; i < USER_SEARCH_MINUTE_LIMIT; i += 1) {
      advance(1000)
      const page = store.searchUsers(viewer.id, ' \u200B阿\uFEFF梨 ')
      expect(page.items).toHaveLength(1)
    }

    // 第 21 次（距第 1 次经过 19 秒 < 60 秒）触发 rate_limited
    const rateErr = errOf(() => store.searchUsers(viewer.id, '阿梨'))
    expect(rateErr.code).toBe('rate_limited')
    expect(rateErr.reason).toBe('搜索太频繁了，稍后再试')

    // 不影响其他用户
    expect(() => store.searchUsers(otherViewer.id, '阿梨')).not.toThrow()

    // 推进到第 1 次恰好满 60 秒（T0 + 60_000ms），最早那条滚出窗口 → 恢复可搜 1 次，紧接再搜再次 rate_limited
    advance(USER_SEARCH_WINDOW_MS - 19 * 1000)
    expect(() => store.searchUsers(viewer.id, '阿梨')).not.toThrow()
    expect(errOf(() => store.searchUsers(viewer.id, '阿梨')).code).toBe('rate_limited')
  })

  it('引力号精确匹配无视 hideFromNicknameSearch；昵称匹配受 hideFromNicknameSearch 隐藏；排除本人/双向拉黑/冷静期/已删', () => {
    const { store, advance, makeGuest, makeFormal, makeBuddies, startDeletion } = makeEnv()
    const viewer = makeFormal('本人大王', { adminReservedSliceId: 'XL11112222' })
    const hiddenFormal = makeFormal('隐身大王', {
      bio: '只有引力号能找到我',
      adminReservedSliceId: 'GS88889999',
    })
    const visibleFormal = makeFormal('AliceCoffee', {
      bio: '公开可搜',
      adminReservedSliceId: 'XL33334444',
    })
    const guestFakeSlice = makeGuest('GS88889999') // 游客同名伪装引力号不应被引力号精确搜索命中
    const blockedByMe = makeFormal('拉黑对象', { adminReservedSliceId: 'XL55556666' })
    const blockedMe = makeFormal('拉黑我对象', { adminReservedSliceId: 'XL77778888' })
    const coolingUser = makeFormal('冷静期大王', { adminReservedSliceId: 'XL99990000' })
    const purgedUser = makeFormal('已删大王', { adminReservedSliceId: 'XL12340000' })

    store.setPrivacySettings(hiddenFormal.id, { hideFromNicknameSearch: true })
    store.followUser(viewer.id, hiddenFormal.id)
    makeBuddies(viewer.id, visibleFormal.id)

    store.block(viewer.id, blockedByMe.id)
    store.block(blockedMe.id, viewer.id)
    startDeletion(coolingUser)
    startDeletion(purgedUser)
    advance(ACCOUNT_DELETION_COOLING_MS) // purgedUser 到期被清除（冷静期 7 天）；coolingUser 重建或用单独时钟测冷静期

    // 测冷静期：另建一个刚发起注销的账号
    const activeCooling = makeFormal('刚注销冷静期', { adminReservedSliceId: 'GS66667777' })
    startDeletion(activeCooling)

    // 1) 引力号大小写不敏感精确匹配，且无视 hideFromNicknameSearch
    const bySlice = store.searchUsers(viewer.id, '  \u200Bgs88889999 ')
    expect(bySlice.items).toHaveLength(1)
    expect(bySlice.items[0]).toEqual({
      user: {
        id: hiddenFormal.id,
        name: '隐身大王',
        avatarSeed: hiddenFormal.avatarSeed,
        isDemo: false,
        sliceId: 'GS88889999',
      },
      bio: '只有引力号能找到我',
      isRegistered: true,
      relation: { isFollowing: true, isFollower: false, isMutual: false, isBuddy: false },
    })
    expect(bySlice.items.some((x) => x.user.id === guestFakeSlice.id)).toBe(false)

    // 2) 引力号模式仍排除本人、双向拉黑、冷静期、已删
    expect(store.searchUsers(viewer.id, 'xl11112222').items).toEqual([])
    expect(store.searchUsers(viewer.id, 'xl55556666').items).toEqual([])
    expect(store.searchUsers(viewer.id, 'xl77778888').items).toEqual([])
    expect(store.searchUsers(viewer.id, 'gs66667777').items).toEqual([])
    expect(store.searchUsers(viewer.id, 'xl12340000').items).toEqual([])

    // 3) 昵称不区分大小写子串匹配，隐藏用户/本人/拉黑/冷静期/已删均被排除
    const aliceHit = store.searchUsers(viewer.id, 'cOfFeE')
    expect(aliceHit.items).toHaveLength(1)
    expect(aliceHit.items[0]?.user.id).toBe(visibleFormal.id)
    expect(aliceHit.items[0]?.relation).toEqual({
      isFollowing: false,
      isFollower: false,
      isMutual: false,
      isBuddy: true,
    })

    const kingHits = store.searchUsers(viewer.id, '大王')
    expect(kingHits.items).toEqual([])
  })

  it('排序契约（精确 > 前缀 > 子串 > 非演示 > 正式账号 > createdAt DESC, id ASC）与游标翻页不重不漏', () => {
    const { store, advance, makeGuest, makeFormal } = makeEnv()
    const viewer = makeGuest('搜索者')

    // 构造各档位候选人（同毫秒与不同毫秒均覆盖）
    const exactFormalOlder = makeFormal('星辰', { id: 'z-exact-older' })
    const exactGuest = makeGuest('星辰', 'exact-guest')
    store.seed({ visitors: [{ id: 'demo-exact', name: '星辰', isDemo: true } as never] })
    advance(1000)
    // 同 createdAt 毫秒，id ASC：'a-exact-tie' < 'b-exact-tie'
    const exactFormalTieB = makeFormal('星辰', { id: 'b-exact-tie' })
    const exactFormalTieA = makeFormal('星辰', { id: 'a-exact-tie' })

    advance(1000)
    const prefixFormal = makeFormal('星辰咖啡', { id: 'prefix-formal' })
    const prefixGuest = makeGuest('星辰大海', 'prefix-guest')
    store.seed({ visitors: [{ id: 'demo-prefix', name: '星辰夜跑', isDemo: true } as never] })

    advance(1000)
    const subFormal = makeFormal('小星辰', { id: 'sub-formal' })
    const subGuest = makeGuest('看星辰的人', 'sub-guest')
    store.seed({ visitors: [{ id: 'demo-sub', name: '老星辰馆', isDemo: true } as never] })

    const expectedOrder = [
      exactFormalTieA.id, // rank 0, non-demo, formal, newer, id ASC
      exactFormalTieB.id, // rank 0, non-demo, formal, newer, id ASC
      exactFormalOlder.id, // rank 0, non-demo, formal, older
      exactGuest.id, // rank 0, non-demo, guest
      'demo-exact', // rank 0, demo
      prefixFormal.id, // rank 1, non-demo, formal
      prefixGuest.id, // rank 1, non-demo, guest
      'demo-prefix', // rank 1, demo
      subFormal.id, // rank 2, non-demo, formal
      subGuest.id, // rank 2, non-demo, guest
      'demo-sub', // rank 2, demo
    ]

    const full = store.searchUsers(viewer.id, '星辰', { limit: 50 })
    expect(full.nextCursor).toBeNull()
    expect(full.items.map((x) => x.user.id)).toEqual(expectedOrder)

    // 以 limit=3 游标翻页验证不重不漏
    const walked: string[] = []
    let cursor: string | null = null
    do {
      const page = store.searchUsers(viewer.id, '星辰', { cursor, limit: 3 })
      walked.push(...page.items.map((x) => x.user.id))
      cursor = page.nextCursor
    } while (cursor !== null)
    expect(walked).toEqual(expectedOrder)
    expect(new Set(walked).size).toBe(expectedOrder.length)

    // 默认分页 20 与 limit 上限 50 校验
    const batch = Array.from({ length: USER_SEARCH_LIMIT_MAX + 5 }, (_, i) => {
      advance(10)
      return makeGuest(`批量搜索_${i}`, `search-batch-${String(i).padStart(2, '0')}`)
    })
    const defaultPage = store.searchUsers(viewer.id, '批量搜索')
    expect(defaultPage.items).toHaveLength(USER_SEARCH_PAGE_SIZE)
    expect(defaultPage.nextCursor).not.toBeNull()

    const cappedPage = store.searchUsers(viewer.id, '批量搜索', { limit: 999 })
    expect(cappedPage.items).toHaveLength(USER_SEARCH_LIMIT_MAX)
    expect(cappedPage.nextCursor).not.toBeNull()
    const tailPage = store.searchUsers(viewer.id, '批量搜索', { cursor: cappedPage.nextCursor, limit: 999 })
    expect(tailPage.items).toHaveLength(5)
    expect(tailPage.nextCursor).toBeNull()
    expect(new Set([...cappedPage.items, ...tailPage.items].map((x) => x.user.id)).size).toBe(batch.length)

    // 非法游标 / limit 拒绝
    for (const badCursor of ['bad', '9.0.0.1000.id', '0.2.0.1000.id', 123 as unknown as string]) {
      expect(errOf(() => store.searchUsers(viewer.id, '星辰', { cursor: badCursor })).code).toBe('invalid_input')
    }
    for (const badLimit of [Number.NaN, '10' as unknown as number]) {
      expect(errOf(() => store.searchUsers(viewer.id, '星辰', { limit: badLimit })).code).toBe('invalid_input')
    }
  })
})

describe('6. 遗留数据层回归（code-v1.1-2 L-2 & code-v1.1-3 L-4）', () => {
  it('L-2：importNotifications 过滤已拉黑 actorIds、移空丢弃，同时 conversion 通知豁免', () => {
    const { store, makeGuest } = makeEnv()
    const recipient = makeGuest('收件人')
    const blockedByMe = makeGuest('我拉黑的')
    const blockedMe = makeGuest('拉黑我的')
    const goodActor = makeGuest('正常人')

    const post = store.createPost(recipient.id, { text: '我的咖啡日记', slice: 'coffee' })
    const { signals: seededSignals } = store.seed({
      signals: [
        {
          id: 'sig-conv-l2',
          visitorId: blockedByMe.id,
          slice: 'coffee',
          lat: ORIGIN.lat,
          lng: ORIGIN.lng,
          placeLabel: '静安寺',
          note: '同款',
          need: 1,
          ttlMinutes: 30,
          sourcePostId: post.id,
          isDemo: false,
        },
      ],
    })
    const sig = seededSignals[0]!

    // 双向各自建立拉黑关系（block 会清掉已有通知，测导入阶段拦截）
    store.block(recipient.id, blockedByMe.id)
    store.block(blockedMe.id, recipient.id)

    const ts = new Date(T0).toISOString()
    const state: StoredNotificationState = {
      settings: { comments: false, reactions: false, follows: false, conversions: false, system: false },
      items: [
        {
          id: 'n-mixed-like',
          kind: 'like',
          actorIds: [blockedByMe.id, goodActor.id, blockedMe.id],
          postId: post.id,
          commentId: null,
          replyTargetId: null,
          signalId: null,
          read: false,
          createdAt: ts,
          updatedAt: ts,
        },
        {
          id: 'n-all-blocked-like',
          kind: 'like',
          actorIds: [blockedByMe.id, blockedMe.id],
          postId: post.id,
          commentId: null,
          replyTargetId: null,
          signalId: null,
          read: false,
          createdAt: ts,
          updatedAt: ts,
        },
        {
          id: 'n-blocked-follow',
          kind: 'follow',
          actorIds: [blockedMe.id],
          postId: null,
          commentId: null,
          replyTargetId: null,
          signalId: null,
          read: false,
          createdAt: ts,
          updatedAt: ts,
        },
        {
          id: 'n-conversion-exempt',
          kind: 'conversion',
          actorIds: [blockedByMe.id],
          postId: post.id,
          commentId: null,
          replyTargetId: null,
          signalId: sig.id,
          read: false,
          createdAt: ts,
          updatedAt: ts,
        },
      ],
    }

    const imported = store.importNotifications(recipient.id, state)
    expect(imported).toBe(2)

    const exported = store.exportNotifications(recipient.id)
    expect(exported.items.map((x) => x.id).sort()).toEqual(['n-conversion-exempt', 'n-mixed-like'])
    expect(exported.items.find((x) => x.id === 'n-mixed-like')?.actorIds).toEqual([goodActor.id])

    const listed = store.listNotifications(recipient.id, 'all').items
    expect(listed.map((x) => x.id).sort()).toEqual(['n-conversion-exempt', 'n-mixed-like'])
    const convNotif = listed.find((x) => x.id === 'n-conversion-exempt')!
    expect(convNotif.actors).toEqual([])
    expect(convNotif.actorCount).toBe(0)
    expect(convNotif.signal).toEqual({ slice: 'coffee', status: 'active' })

    // 即使后续解除拉黑，导入阶段已移空丢弃的通知绝不会复活
    store.unblock(recipient.id, blockedByMe.id)
    expect(store.listNotifications(recipient.id, 'all').items.some((x) => x.id === 'n-all-blocked-like')).toBe(false)

    // 同步覆盖全局 restoreLocalNotifications 入口过滤
    const gRecId = `notif-rec-${newId()}`
    const gBadId = `notif-bad-${newId()}`
    const gGoodId = `notif-good-${newId()}`
    const nowIso = new Date().toISOString()
    globalStore.ensureVisitor({ id: gRecId, name: '收', ageConfirmedAt: nowIso })
    globalStore.ensureVisitor({ id: gBadId, name: '坏', ageConfirmedAt: nowIso })
    globalStore.ensureVisitor({ id: gGoodId, name: '好', ageConfirmedAt: nowIso })
    globalStore.block(gRecId, gBadId)
    try {
      expect(
        restoreLocalNotifications(gRecId, {
          items: [
            {
              id: 'global-drop-follow',
              kind: 'follow',
              actorIds: [gBadId],
              postId: null,
              commentId: null,
              replyTargetId: null,
              signalId: null,
              read: false,
              createdAt: nowIso,
              updatedAt: nowIso,
            },
            {
              id: 'global-keep-follow',
              kind: 'follow',
              actorIds: [gGoodId],
              postId: null,
              commentId: null,
              replyTargetId: null,
              signalId: null,
              read: false,
              createdAt: nowIso,
              updatedAt: nowIso,
            },
          ],
          settings: { comments: false, reactions: false, follows: false, conversions: false, system: false },
        }),
      ).toBe(true)
      expect(globalStore.exportNotifications(gRecId).items.map((i) => i.id)).toEqual(['global-keep-follow'])
    } finally {
      globalStore.prune({ visitorIds: [gRecId, gBadId, gGoodId] })
    }
  })

  it('L-4(1)：importDirectMessages 与 restoreLocalDirectMessages 对 status === request 拒绝 isRequest !== true', () => {
    const { store, makeFormal } = makeEnv()
    const a = makeFormal('甲')
    const b = makeFormal('乙')
    const [aId, bId] = a.id < b.id ? [a.id, b.id] : [b.id, a.id]
    const ts = new Date(T0).toISOString()

    // 1) store.importDirectMessages：唯一消息 isRequest=false → 整条会话拒绝
    const badOnlyState: StoredDmState = {
      conversations: [
        {
          id: 'bad-req-only',
          aId,
          bId,
          status: 'request',
          requestInitiatorId: aId,
          ignoredByRecipientAt: null,
          deletedBeforeA: null,
          deletedBeforeB: null,
          readAtA: null,
          readAtB: null,
          createdAt: ts,
          updatedAt: ts,
          messages: [{ id: 'bad-msg-1', senderId: aId, text: '伪装非请求', createdAt: ts, isRequest: false }],
        },
      ],
      policies: {},
    }
    expect(store.importDirectMessages(badOnlyState)).toBe(0)
    expect(store.exportDirectMessages().conversations).toEqual([])

    // 2) 混杂 isRequest=false 与 isRequest=true → 仅保留 isRequest=true
    const mixedState: StoredDmState = {
      conversations: [
        {
          id: 'mixed-req-conv',
          aId,
          bId,
          status: 'request',
          requestInitiatorId: aId,
          ignoredByRecipientAt: null,
          deletedBeforeA: null,
          deletedBeforeB: null,
          readAtA: null,
          readAtB: null,
          createdAt: ts,
          updatedAt: ts,
          messages: [
            { id: 'bad-msg-2', senderId: aId, text: '应被过滤的伪装消息', createdAt: ts, isRequest: false },
            { id: 'good-msg-2', senderId: aId, text: '合法请求消息', createdAt: ts, isRequest: true },
          ],
        },
      ],
      policies: {},
    }
    expect(store.importDirectMessages(mixedState)).toBe(1)
    const saved = store.exportDirectMessages().conversations.find((c) => c.id === 'mixed-req-conv')!
    expect(saved.messages.map((m) => m.id)).toEqual(['good-msg-2'])

    // 3) 全局 restoreLocalDirectMessages 同样拒绝 request 会话中的 isRequest !== true
    const g1 = globalStore.ensureVisitor({ id: `dm-l4-1-${newId()}`, ageConfirmedAt: new Date().toISOString() })
    const g2 = globalStore.ensureVisitor({ id: `dm-l4-2-${newId()}`, ageConfirmedAt: new Date().toISOString() })
    const ph1 = `137${String(Math.floor(10_000_000 + Math.random() * 89_999_999))}`
    const ph2 = `136${String(Math.floor(10_000_000 + Math.random() * 89_999_999))}`
    const c1 = globalStore.sendAuthCode({ visitorId: g1.id, provider: 'phone', identifier: ph1, purpose: 'upgrade' })
    const c2 = globalStore.sendAuthCode({ visitorId: g2.id, provider: 'phone', identifier: ph2, purpose: 'upgrade' })
    const fa = globalStore.upgradeGuestAccount(g1.id, { provider: 'phone', identifier: ph1, code: c1.demoCode! })
    const fb = globalStore.upgradeGuestAccount(g2.id, { provider: 'phone', identifier: ph2, code: c2.demoCode! })
    const [gaId, gbId] = fa.id < fb.id ? [fa.id, fb.id] : [fb.id, fa.id]
    const nowIso = new Date().toISOString()
    const badGlobalConvId = `g-bad-req-${newId()}`
    const goodGlobalConvId = `g-good-req-${newId()}`

    try {
      expect(
        restoreLocalDirectMessages({
          conversations: [
            {
              id: badGlobalConvId,
              aId: gaId,
              bId: gbId,
              status: 'request',
              requestInitiatorId: gaId,
              ignoredByRecipientAt: null,
              deletedBeforeA: null,
              deletedBeforeB: null,
              readAtA: null,
              readAtB: null,
              createdAt: nowIso,
              updatedAt: nowIso,
              messages: [
                {
                  id: `gm-bad-${newId()}`,
                  senderId: gaId,
                  text: '超200字或非请求'.repeat(20),
                  createdAt: nowIso,
                  isRequest: false,
                },
              ],
            } satisfies StoredDirectConversation,
          ],
          policies: {},
        }),
      ).toBe(0)
      expect(exportLocalDirectMessages().conversations.some((c) => c.id === badGlobalConvId)).toBe(false)

      expect(
        restoreLocalDirectMessages({
          conversations: [
            {
              id: goodGlobalConvId,
              aId: gaId,
              bId: gbId,
              status: 'request',
              requestInitiatorId: gaId,
              ignoredByRecipientAt: null,
              deletedBeforeA: null,
              deletedBeforeB: null,
              readAtA: null,
              readAtB: null,
              createdAt: nowIso,
              updatedAt: nowIso,
              messages: [
                { id: `gm-bad2-${newId()}`, senderId: gaId, text: '非请求应跳过', createdAt: nowIso, isRequest: false },
                { id: `gm-good-${newId()}`, senderId: gaId, text: '合法请求', createdAt: nowIso, isRequest: true },
              ],
            } satisfies StoredDirectConversation,
          ],
          policies: {},
        }),
      ).toBe(1)
      const gSaved = exportLocalDirectMessages().conversations.find((c) => c.id === goodGlobalConvId)!
      expect(gSaved.messages.map((m) => m.text)).toEqual(['合法请求'])
    } finally {
      globalStore.block(fa.id, fb.id)
    }
  })

  it('L-4(3)：mergeGuestIntoAccount 合并关注与搭子后自动对互关/搭子会话调用 promoteTrustedDmBetween', () => {
    const { store, advance, makeGuest, makeFormal, makeBuddies } = makeEnv()

    // 场景 1：合并后形成互关 → 已有的（甚至被忽略的）request 私信会话自动升为 normal
    const phoneA = '13911112222'
    const guestSeedA = makeGuest('甲壳')
    const sA = store.sendAuthCode({ visitorId: guestSeedA.id, provider: 'phone', identifier: phoneA, purpose: 'upgrade' })
    const formalA = store.upgradeGuestAccount(guestSeedA.id, {
      provider: 'phone',
      identifier: phoneA,
      code: sA.demoCode!,
      nickname: '正式甲',
    })
    const peerB = makeFormal('正式乙')

    // 乙关注甲，并向甲发送一条私信请求（甲暂忽略）
    store.followUser(peerB.id, formalA.id)
    const dmAB = store.sendDirectMessage(peerB.id, formalA.id, '你好呀')
    store.ignoreDirectRequest(formalA.id, dmAB.conversation.id)
    expect(store.getDirectConversation(peerB.id, dmAB.conversation.id)?.status).toBe('request')

    // 游客 G1 关注了乙；G1 登录合并进甲 → 甲与乙形成互关，自动升档
    const guest1 = makeGuest('游客一')
    store.followUser(guest1.id, peerB.id)
    const loginCode1 = store.sendAuthCode({ provider: 'phone', identifier: phoneA, purpose: 'login_or_register' })
    store.authenticateWithCode({
      provider: 'phone',
      identifier: phoneA,
      code: loginCode1.demoCode!,
      guestVisitorId: guest1.id,
      mergeGuestData: true,
    })

    expect(store.getSocialRelations(formalA.id, [peerB.id])[peerB.id]?.isMutual).toBe(true)
    expect(store.getDirectConversation(formalA.id, dmAB.conversation.id)?.status).toBe('normal')
    expect(store.getDirectPeerState(formalA.id, peerB.id).mode).toBe('normal')
    expect(
      store.exportDirectMessages().conversations.find((c) => c.id === dmAB.conversation.id)?.ignoredByRecipientAt,
    ).toBeNull()

    // 场景 2：合并后形成搭子 → 已有的 request 私信会话自动升为 normal
    const peerC = makeFormal('正式丙')
    const dmAC = store.sendDirectMessage(formalA.id, peerC.id, '申请认识')
    expect(dmAC.conversation.status).toBe('request')

    const guest2 = makeGuest('游客二')
    makeBuddies(guest2.id, peerC.id)
    advance(2 * 60_000)
    const loginCode2 = store.sendAuthCode({ provider: 'phone', identifier: phoneA, purpose: 'login_or_register' })
    store.authenticateWithCode({
      provider: 'phone',
      identifier: phoneA,
      code: loginCode2.demoCode!,
      guestVisitorId: guest2.id,
      mergeGuestData: true,
    })

    expect(store.getSocialRelations(formalA.id, [peerC.id])[peerC.id]?.isBuddy).toBe(true)
    expect(store.getDirectConversation(formalA.id, dmAC.conversation.id)?.status).toBe('normal')
    expect(store.getDirectPeerState(formalA.id, peerC.id).mode).toBe('normal')
  })
})

describe('7. 红线守卫与 site.ts 安全降级', () => {
  it('所有 §36 返回视图与导出对象不含坐标字段、高精度浮点与原始凭证字段', () => {
    const { store, makeFormal } = makeEnv()
    const a = makeFormal('甲', { bio: '甲简介', adminReservedSliceId: 'XL22334455' })
    const b = makeFormal('乙', { bio: '乙简介', adminReservedSliceId: 'GS66778899' })
    const c = makeFormal('丙', { bio: '丙简介' })

    store.followUser(a.id, b.id)
    store.block(a.id, c.id)
    store.setPrivacySettings(a.id, { hideFollowLists: true, hideFromNicknameSearch: false })
    store.setPrivacySettings(b.id, { hideFollowLists: true, hideFromNicknameSearch: false })

    const payloads = {
      blockedPage: store.listBlockedUsers(a.id) satisfies BlockedUserPage,
      privacy: store.getPrivacySettings(a.id) satisfies PrivacySettings,
      exportedPrivacy: store.exportPrivacySettings(a.id) satisfies PrivacySettings,
      searchByName: store.searchUsers(a.id, '乙') satisfies UserSearchPage,
      searchBySlice: store.searchUsers(a.id, 'gs66778899') satisfies UserSearchPage,
      profileHidden: store.getUserProfile(a.id, b.id) as UserProfileView,
      followsHidden: store.listFollows(a.id, b.id, 'followers') satisfies FollowPage,
    }

    const keys = keysDeep(payloads)
    for (const k of [...COORD_KEYS, ...CREDENTIAL_KEYS]) {
      expect(keys.has(k), `禁止字段 ${k}`).toBe(false)
    }
    expect(JSON.stringify(payloads)).not.toMatch(/-?\d{1,3}\.\d{4,}/)
  })

  it('createSiteApi 5 个新方法与 getUserProfile.followListsHidden 降级行为及零 localStorage 访问', async () => {
    const h = createSiteHarness({ application: application as SiteApplication })
    const alice = await h.newVisitor()
    const bob = await h.newVisitor()

    let storageCalls = 0
    const trackedStorage = {
      getItem: () => {
        storageCalls += 1
        throw new Error('site 模式禁止读 localStorage')
      },
      setItem: () => {
        storageCalls += 1
        throw new Error('site 模式禁止写 localStorage')
      },
      removeItem: () => {
        storageCalls += 1
        throw new Error('site 模式禁止删 localStorage')
      },
    }
    vi.stubGlobal('localStorage', trackedStorage)
    vi.stubGlobal('window', { localStorage: trackedStorage })

    let fetchCalls = 0
    const innerFetch = handlerFetch(h.handler)
    const siteApi = createSiteApi({
      getKey: (id) => h.identities.get(id)?.key ?? null,
      getVisitorId: () => alice.visitor.id,
      demo: createLocalApi(createMemoryStore({ now: h.now })),
      fetch: (async (input, init) => {
        fetchCalls += 1
        return innerFetch(input, init)
      }) as typeof fetch,
    })

    // 1) 读接口安全降级且零网络请求
    expect(await siteApi.listBlockedUsers(alice.visitor.id)).toEqual({ items: [], nextCursor: null, total: 0 })
    expect(await siteApi.getPrivacySettings(alice.visitor.id)).toEqual({
      hideFollowLists: false,
      hideFromNicknameSearch: false,
    })
    expect(await siteApi.searchUsers(alice.visitor.id, '乙')).toEqual({ items: [], nextCursor: null })

    // 2) 写接口抛 not_implemented 且零网络请求
    const unblockErr = await asyncErrOf(siteApi.unblock(alice.visitor.id, bob.visitor.id))
    expect(unblockErr.code).toBe('not_implemented')
    expect(unblockErr.reason).toBe('当前站点模式暂不支持此隐私设置')

    const setErr = await asyncErrOf(siteApi.setPrivacySettings(alice.visitor.id, { hideFollowLists: true }))
    expect(setErr.code).toBe('not_implemented')
    expect(setErr.reason).toBe('当前站点模式暂不支持此隐私设置')

    expect(fetchCalls).toBe(0)

    // 3) getUserProfile 返回 followListsHidden: false
    const bobProfile = await siteApi.getUserProfile(alice.visitor.id, bob.visitor.id)
    expect(bobProfile?.followListsHidden).toBe(false)

    // 4) 全程零 localStorage 访问
    expect(storageCalls).toBe(0)
  })
})
