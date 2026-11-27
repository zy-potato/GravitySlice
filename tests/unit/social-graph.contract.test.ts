/**
 * V1.1-1 个人主页与关注 / 粉丝 / 互关契约单测（DATA.md §33）：
 * 覆盖个人主页大小写/游客/演示兼容与键集契约、关注/回关/取关与频控、三 Tab 列表/排序/分页/viewerId 视角/计数一致性、
 * 互关与搭子严格正交、拉黑双向清零与中性防探测、广场三流（local/discover/following）、
 * 游客升级/合并/7天注销/prune 生命周期、gs.follows 导入导出脏数据防御、隐私键名守卫以及 site.ts 降级适配器行为。
 */
import { describe, expect, it } from 'vitest'

import {
  ACCOUNT_DELETION_COOLING_MS,
  DataError,
  FOLLOWS_LIMIT_MAX,
  FOLLOWS_PAGE_SIZE,
  FOLLOW_HOURLY_LIMIT,
  POSTS_PAGE_SIZE,
  STORED_FOLLOWS_MAX,
  createLocalApi,
  createMemoryStore,
  createSiteApi,
  exportLocalFollows,
  restoreLocalFollows,
  store as globalStore,
  type DataStore,
  type FollowMutationResult,
  type FollowPage,
  type MemoryStoreAccounts,
  type MemoryStoreFollows,
  type MemoryStorePrune,
  type MemoryStoreSession,
  type SocialCounts,
  type SocialRelation,
  type StoredFollowRecord,
  type UserProfileView,
  type ViewsContainNoCoordinates,
  type ViewsContainNoRawCredentials,
} from '@/data'
import { clearDemoPosts, ensureDemoPosts } from '@/demo/posts'
import { newId } from '@/lib/id'
import { CITIES } from '@/lib/places'
import { application } from '../../sites/functions/routes.mjs'
import { createSiteHarness, handlerFetch, type SiteApplication } from '../support/site-impl'

const T0 = Date.UTC(2026, 10, 24, 8, 0, 0)
const ORIGIN = { lat: 31.2304, lng: 121.4737 }
const SH_CITY = CITIES[0]!.id
const BJ_CITY = CITIES[1]!.id
const HZ_CITY = CITIES[2]!.id

type FullStore = DataStore & MemoryStorePrune & MemoryStoreSession & MemoryStoreAccounts & MemoryStoreFollows

// 编译期类型红线守卫确认已包含 §33 全部新增对外视图
const _typeGuardNoCoords: ViewsContainNoCoordinates = true
const _typeGuardNoCreds: ViewsContainNoRawCredentials = true
void _typeGuardNoCoords
void _typeGuardNoCreds

function makeEnv(startMs = T0) {
  let t = startMs
  const store: FullStore = createMemoryStore({ now: () => t })
  const api = createLocalApi(store)
  const advance = (ms: number) => {
    t += ms
  }
  const isoNow = () => new Date(t).toISOString()

  function makeGuest(name?: string, ageConfirmed = true) {
    return store.ensureVisitor({
      name,
      ageConfirmedAt: ageConfirmed ? isoNow() : null,
    })
  }

  function registerWithPhone(phone: string, opts: { nickname?: string; bio?: string; adminReservedSliceId?: string } = {}) {
    const guest = makeGuest(opts.nickname)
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
      nickname: opts.nickname,
      adminReservedSliceId: opts.adminReservedSliceId,
    })
    if (opts.bio !== undefined) {
      return store.updateProfile(account.id, { bio: opts.bio })
    }
    return account
  }

  function makeBuddies(aId: string, bId: string, slice: 'coffee' | 'meal' = 'coffee') {
    const sig = store.emitSignal(aId, {
      slice,
      lat: ORIGIN.lat,
      lng: ORIGIN.lng,
      placeLabel: '楼下咖啡店',
      note: '一起喝一杯',
      need: 1,
      ttlMinutes: 60,
    })
    const resp = store.respond(bId, sig.id)
    const room = store.accept(aId, resp.id)
    store.sendMeetMessage(aId, room.id, '我到了')
    store.sendMeetMessage(bId, room.id, '我也到了')
    store.wishBuddy(aId, room.id)
    const state = store.wishBuddy(bId, room.id)
    expect(state.isBuddy).toBe(true)
    return room
  }

  return { store, api, now: () => t, advance, isoNow, makeGuest, registerWithPhone, makeBuddies }
}

function catchDataError(fn: () => unknown): DataError {
  try {
    fn()
  } catch (err) {
    expect(err).toBeInstanceOf(DataError)
    return err as DataError
  }
  throw new Error('预期抛出 DataError')
}

async function catchAsyncDataError(p: Promise<unknown>): Promise<DataError> {
  try {
    await p
  } catch (err) {
    expect(err).toBeInstanceOf(DataError)
    return err as DataError
  }
  throw new Error('预期 reject DataError')
}

function collectKeysDeep(value: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(value)) {
    for (const item of value) collectKeysDeep(item, out)
  } else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      out.add(k)
      collectKeysDeep(v, out)
    }
  }
  return out
}

const FORBIDDEN_COORD_KEYS = [
  'lat',
  'lng',
  'latGrid',
  'lngGrid',
  'latitude',
  'longitude',
  'coordinate',
  'coordinates',
  'origin',
]
const FORBIDDEN_CREDENTIAL_KEYS = [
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

describe('1. 个人主页查询、大小写兼容、演示/游客支持与键集契约', () => {
  it('/u/:sliceId 大小写不敏感查找（含首尾空白）并返回规范大写 sliceId', () => {
    const { store, makeGuest, registerWithPhone } = makeEnv()
    const viewer = makeGuest('查看者')
    const alice = registerWithPhone('13800138001', { nickname: '阿梨', bio: '喜欢手冲和夜跑' })
    const sliceId = alice.sliceId!
    expect(sliceId).toMatch(/^(XL|GS)\d{8}$/)

    // 小写、混合大小写、带首尾空白均能精准命中，返回规范大写 sliceId
    for (const handle of [sliceId, sliceId.toLowerCase(), `  ${sliceId.slice(0, 2).toLowerCase()}${sliceId.slice(2)}  `]) {
      const profile = store.getUserProfile(viewer.id, handle)
      expect(profile, `handle=${handle}`).not.toBeNull()
      expect(profile!.visitor.id).toBe(alice.id)
      expect(profile!.sliceId).toBe(sliceId)
      expect(profile!.bio).toBe('喜欢手冲和夜跑')
      expect(profile!.isRegistered).toBe(true)
      expect(profile!.isMe).toBe(false)
      expect(profile!.isDemo).toBe(false)
    }

    // 显式测试 XL... 与 GS... 两种前缀的小写查找
    const xlUser = registerWithPhone('13800138009', {
      nickname: 'XL号用户',
      adminReservedSliceId: 'XL29471835',
    })
    const xlProfile = store.getUserProfile(viewer.id, 'xl29471835')
    expect(xlProfile?.visitor.id).toBe(xlUser.id)
    expect(xlProfile?.sliceId).toBe('XL29471835')

    // 预留 GS 靓号同样大小写不敏感
    const bob = registerWithPhone('13800138002', {
      nickname: '靓号用户',
      adminReservedSliceId: 'GS88888888',
    })
    const gsProfile = store.getUserProfile(viewer.id, 'gs88888888')
    expect(gsProfile?.visitor.id).toBe(bob.id)
    expect(gsProfile?.sliceId).toBe('GS88888888')

    // 本人查看自己：isMe === true
    expect(store.getUserProfile(alice.id, sliceId.toLowerCase())?.isMe).toBe(true)
  })

  it('无 sliceId 的未升级游客与演示访客（含 bio）均可按 visitorId 查找；不存在/空串返回 null；未登录 viewerId 抛 unauthorized', () => {
    const { store, makeGuest } = makeEnv()
    const viewer = makeGuest('查看者')
    const guest = makeGuest('普通游客')

    const guestProfile = store.getUserProfile(viewer.id, guest.id)
    expect(guestProfile).not.toBeNull()
    expect(guestProfile!.visitor.id).toBe(guest.id)
    expect(guestProfile!.sliceId).toBeNull()
    expect(guestProfile!.bio).toBe('')
    expect(guestProfile!.isRegistered).toBe(false)
    expect(guestProfile!.isDemo).toBe(false)
    expect(guestProfile!.isMe).toBe(false)

    // SeedVisitorInput.bio 写入内部 AccountState.bio，不挂载到 VisitorPublic
    store.seed({
      visitors: [
        {
          id: 'demo-custom-bio',
          name: '带简介演示人',
          avatarSeed: 'demo1234',
          isDemo: true,
          bio: '  周末常逛胡同咖啡馆\u200B  ',
        },
      ],
    })
    const seededDemo = store.getVisitor('demo-custom-bio')!
    expect(Object.keys(seededDemo).sort()).toEqual(['ageConfirmedAt', 'avatarSeed', 'createdAt', 'id', 'isDemo', 'name'])
    const demoProfile = store.getUserProfile(viewer.id, 'demo-custom-bio')!
    expect(demoProfile.bio).toBe('周末常逛胡同咖啡馆')
    expect(demoProfile.isDemo).toBe(true)
    expect(demoProfile.sliceId).toBeNull()
    expect(Object.keys(demoProfile.visitor).sort()).toEqual(['avatarSeed', 'id', 'isDemo', 'name'])

    // ensureDemoPosts 生成的 12 位作者均带口语化短简介 bio（≤80 字）
    const demoPosts = ensureDemoPosts({ cityId: SH_CITY, now: T0 }, store)
    for (let i = 0; i < 12; i += 1) {
      const authorId = `demo-pv-${SH_CITY}-${i}`
      const p = store.getUserProfile(viewer.id, authorId)
      expect(p, authorId).not.toBeNull()
      expect(p!.isDemo).toBe(true)
      expect([...p!.bio].length).toBeGreaterThan(0)
      expect([...p!.bio].length).toBeLessThanOrEqual(80)
    }
    expect(demoPosts.postIds).toHaveLength(20)

    // handle 不存在 / 空串 / 仅空白 / 不存在引力号 → null
    for (const missing of ['', '   ', 'XL99999999', 'gs00000000', 'no-such-visitor']) {
      expect(store.getUserProfile(viewer.id, missing), `missing=${missing}`).toBeNull()
    }

    // viewerId 不存在 → unauthorized
    const unauth = catchDataError(() => store.getUserProfile('ghost-viewer', guest.id))
    expect(unauth.code).toBe('unauthorized')
    expect(unauth.reason).toBe('身份校验失败，请重新进入')
  })

  it('VisitorPublic 4 键与 PostView 24 键契约未被破坏；listUserPosts 过滤隐藏帖与分页排序正确', () => {
    const { store, advance, makeGuest, registerWithPhone } = makeEnv()
    const viewer = makeGuest('读者')
    const author = makeGuest('发帖游客')
    const regAuthor = registerWithPhone('13800138003', { nickname: '正式作者', bio: '个人简介' })

    const p1 = store.createPost(author.id, { text: '游客第一篇', slice: 'coffee', cityId: SH_CITY })
    advance(1000)
    const p2 = store.createPost(author.id, { text: '游客第二篇', slice: 'meal', cityId: SH_CITY })
    const regPost = store.createPost(regAuthor.id, { text: '正式作者帖子', slice: 'coffee', cityId: SH_CITY })

    // 游客帖子 Author 严格 4 键；PostView 严格 24 键
    expect(Object.keys(p1.author).sort()).toEqual(['avatarSeed', 'id', 'isDemo', 'name'])
    expect(Object.keys(p1).sort()).toEqual([
      'aspect',
      'author',
      'cityId',
      'commentCount',
      'createdAt',
      'editableUntil',
      'editedAt',
      'editsLeft',
      'favorited',
      'id',
      'images',
      'isDemo',
      'isMine',
      'likeCount',
      'liked',
      'meetCount',
      'placeId',
      'placeLabel',
      'signalCount',
      'slice',
      'text',
      'title',
      'video',
      'viewCount',
    ])
    expect(Object.keys(regPost)).toHaveLength(24)
    expect(Object.keys(regPost.author).sort()).toEqual(['avatarSeed', 'id', 'isDemo', 'name', 'sliceId'])

    // 举报隐藏 p2 后，viewer 看到的 postCount 与 listUserPosts 同步减少
    expect(store.getUserProfile(viewer.id, author.id)?.postCount).toBe(2)
    store.report(viewer.id, { targetType: 'post', targetId: p2.id, reason: '其他' })
    expect(store.getUserProfile(viewer.id, author.id)?.postCount).toBe(1)
    const page = store.listUserPosts(viewer.id, author.id)
    expect(page.items.map((item) => item.id)).toEqual([p1.id])
    expect(page.nextCursor).toBeNull()

    // 同刻多帖游标分页 + 默认/上限
    for (let i = 0; i < 3; i += 1) {
      advance(1000)
      store.createPost(regAuthor.id, { text: `批量-${i}`, slice: 'coffee', cityId: SH_CITY })
    }
    const firstPage = store.listUserPosts(viewer.id, regAuthor.id, { limit: 2 })
    expect(firstPage.items).toHaveLength(2)
    expect(firstPage.nextCursor).not.toBeNull()
    const secondPage = store.listUserPosts(viewer.id, regAuthor.id, { cursor: firstPage.nextCursor, limit: 2 })
    expect(secondPage.items).toHaveLength(2)
    expect(secondPage.nextCursor).toBeNull()
    expect(firstPage.items[0]!.text).toBe('批量-2')
    expect(secondPage.items[1]!.id).toBe(regPost.id)

    // 上限不超过 POSTS_PAGE_SIZE (60)
    expect(POSTS_PAGE_SIZE).toBe(60)
    expect(store.listUserPosts(viewer.id, 'no-such-target')).toEqual({ items: [], nextCursor: null })

    // 7 个新增方法对不存在的 viewerId 一律抛 unauthorized
    for (const fn of [
      () => store.getUserProfile('missing-viewer', author.id),
      () => store.listUserPosts('missing-viewer', author.id),
      () => store.followUser('missing-viewer', author.id),
      () => store.unfollowUser('missing-viewer', author.id),
      () => store.listFollows('missing-viewer', author.id, 'following'),
      () => store.getSocialCounts('missing-viewer', author.id),
      () => store.getSocialRelations('missing-viewer', [author.id]),
    ]) {
      expect(catchDataError(fn).code).toBe('unauthorized')
    }
  })
})

describe('2. 关注 / 回关 / 取关、幂等性与每小时 60 次频控', () => {
  it('正常关注、回关成立互关与计数同步、单向取关不波及对方关注边', () => {
    const { store, makeGuest } = makeEnv()
    const a = makeGuest('用户A')
    const b = makeGuest('用户B')

    // A 关注 B
    const f1 = store.followUser(a.id, b.id)
    expect(f1).toEqual<FollowMutationResult>({
      targetVisitorId: b.id,
      relation: { isFollowing: true, isFollower: false, isMutual: false, isBuddy: false },
      viewerCounts: { followingCount: 1, followerCount: 0, mutualCount: 0 },
      targetCounts: { followingCount: 0, followerCount: 1, mutualCount: 0 },
    })

    // B 回关 A → 双方 mutualCount 自增 1
    const f2 = store.followUser(b.id, a.id)
    expect(f2).toEqual<FollowMutationResult>({
      targetVisitorId: a.id,
      relation: { isFollowing: true, isFollower: true, isMutual: true, isBuddy: false },
      viewerCounts: { followingCount: 1, followerCount: 1, mutualCount: 1 },
      targetCounts: { followingCount: 1, followerCount: 1, mutualCount: 1 },
    })
    expect(store.getUserProfile(a.id, b.id)?.relation.isMutual).toBe(true)
    expect(store.getSocialCounts(a.id)).toEqual({ followingCount: 1, followerCount: 1, mutualCount: 1 })

    // A 单向取关 B → B 仍保留对 A 的关注（A 仍有 1 粉丝，B 有 1 关注）
    const u1 = store.unfollowUser(a.id, b.id)
    expect(u1).toEqual<FollowMutationResult>({
      targetVisitorId: b.id,
      relation: { isFollowing: false, isFollower: true, isMutual: false, isBuddy: false },
      viewerCounts: { followingCount: 0, followerCount: 1, mutualCount: 0 },
      targetCounts: { followingCount: 1, followerCount: 0, mutualCount: 0 },
    })
  })

  it('重复 followUser / unfollowUser 幂等；重复关注与取关均不消耗小时频控；第 61 次新关注 rate_limited，满 1 小时恢复', () => {
    const { store, advance, makeGuest } = makeEnv()
    const a = makeGuest('高频用户')
    const targets = Array.from({ length: FOLLOW_HOURLY_LIMIT + 2 }, (_, i) => makeGuest(`目标-${i}`))

    // 关注第 0 号后反复幂等关注，不占配额
    const first = store.followUser(a.id, targets[0]!.id)
    for (let k = 0; k < 20; k += 1) {
      expect(store.followUser(a.id, targets[0]!.id)).toEqual(first)
    }

    // 接着再新关注 59 个不同用户（总计恰好 60 次新关注）均成功
    for (let i = 1; i < FOLLOW_HOURLY_LIMIT; i += 1) {
      store.followUser(a.id, targets[i]!.id)
    }
    expect(store.getSocialCounts(a.id).followingCount).toBe(FOLLOW_HOURLY_LIMIT)

    // 取关也不计入频控（对已关注与未关注对象重复取关都成功）
    store.unfollowUser(a.id, targets[FOLLOW_HOURLY_LIMIT + 1]!.id)
    store.unfollowUser(a.id, targets[FOLLOW_HOURLY_LIMIT + 1]!.id)

    // 对已关注的第 0 号再次重复 followUser 依然幂等成功，不触发频控
    expect(store.followUser(a.id, targets[0]!.id).relation.isFollowing).toBe(true)

    // 第 61 个全新关注目标被单小时上限拦截
    const rateErr = catchDataError(() => store.followUser(a.id, targets[FOLLOW_HOURLY_LIMIT]!.id))
    expect(rateErr.code).toBe('rate_limited')
    expect(rateErr.reason).toBe('关注操作太频繁了，稍后再试')

    // 推进 60 分钟后窗口过期，恢复可关注
    advance(60 * 60 * 1000)
    const recovered = store.followUser(a.id, targets[FOLLOW_HOURLY_LIMIT]!.id)
    expect(recovered.relation.isFollowing).toBe(true)
    expect(recovered.viewerCounts.followingCount).toBe(FOLLOW_HOURLY_LIMIT + 1)
  })

  it('禁止自关注/自取关、注销冷静期内禁止关注、目标不存在与未认证 viewerId 校验', () => {
    const { store, advance, makeGuest, registerWithPhone } = makeEnv()
    const acc = registerWithPhone('13800138010', { nickname: '冷静期测试' })
    const peer = makeGuest('对方')

    // 自关注 / 自取关
    const selfFollow = catchDataError(() => store.followUser(acc.id, acc.id))
    expect(selfFollow.code).toBe('forbidden')
    expect(selfFollow.reason).toBe('不能关注自己')

    const selfUnfollow = catchDataError(() => store.unfollowUser(acc.id, acc.id))
    expect(selfUnfollow.code).toBe('forbidden')
    expect(selfUnfollow.reason).toBe('不能对当前账号执行此操作')

    // 目标不存在（与被拉黑统一口径，防账号枚举）
    const notFound = catchDataError(() => store.followUser(acc.id, 'no-such-user'))
    expect(notFound.code).toBe('forbidden')
    expect(notFound.reason).toBe('暂时无法关注该用户')
    const unfollowMissing = store.unfollowUser(acc.id, 'no-such-user')
    expect(unfollowMissing.targetCounts).toEqual({ followingCount: 0, followerCount: 0, mutualCount: 0 })

    // 申请注销进入 pending_deletion → 禁止关注
    advance(60 * 1000)
    const sent = store.sendAuthCode({
      visitorId: acc.id,
      provider: 'phone',
      identityId: acc.identities[0]!.id,
      purpose: 'delete_account',
    })
    store.requestAccountDeletion(acc.id, {
      identityId: acc.identities[0]!.id,
      code: sent.demoCode!,
    })
    const delErr = catchDataError(() => store.followUser(acc.id, peer.id))
    expect(delErr.code).toBe('forbidden')
    expect(delErr.reason).toBe('账号正在注销冷静期，撤销注销后才能关注他人')

    // 撤销注销后恢复可关注
    store.cancelAccountDeletion(acc.id)
    expect(store.followUser(acc.id, peer.id).relation.isFollowing).toBe(true)
  })
})

describe('3. 三 Tab 列表、排序、游标分页、viewerId 视角与计数一致性', () => {
  it('following/followers/mutual 排序（followedAt DESC, userId ASC；互关取较晚时刻）与游标分页（默认 40 / 上限 100）', () => {
    const { store, advance, makeGuest } = makeEnv()
    const hub = makeGuest('核心用户')
    // 准备 45 个用户且控制 id 字典序，验证同毫秒按 userId 升序 + 默认分页 40
    const peerIds = Array.from({ length: 45 }, (_, i) => `u-${String(i).padStart(2, '0')}`)
    store.seed({
      visitors: peerIds.map((id, i) => ({ id, name: `伙伴${i}`, avatarSeed: `abcd${String(i).padStart(4, '0')}` })),
    })

    // 0..44 中，同一毫秒建 0..4，之后每 1 秒建 1 个；这样 44 最新，0..4 同刻按 id 升序 u-00 < u-01 ...
    for (let i = 0; i < 45; i += 1) {
      if (i >= 5) advance(1000)
      store.followUser(hub.id, peerIds[i]!)
    }

    // 默认分页 40 条
    const page1 = store.listFollows(hub.id, hub.id, 'following')
    expect(page1.total).toBe(45)
    expect(page1.items).toHaveLength(FOLLOWS_PAGE_SIZE)
    expect(page1.nextCursor).not.toBeNull()
    expect(page1.items[0]!.user.id).toBe('u-44')
    const page2 = store.listFollows(hub.id, hub.id, 'following', { cursor: page1.nextCursor })
    expect(page2.total).toBe(45)
    expect(page2.items).toHaveLength(5)
    expect(page2.nextCursor).toBeNull()
    // 最后 5 条是同毫秒插入的 u-00..u-04，应按 userId 升序排列
    expect(page2.items.map((item) => item.user.id)).toEqual(['u-00', 'u-01', 'u-02', 'u-03', 'u-04'])

    // 游标稳定性：第 1 页末条被取关后，凭旧游标拉第 2 页依然不重不漏
    const customPage1 = store.listFollows(hub.id, hub.id, 'following', { limit: 3 })
    const customPivotId = customPage1.items[2]!.user.id
    store.unfollowUser(hub.id, customPivotId)
    const customPage2 = store.listFollows(hub.id, hub.id, 'following', { cursor: customPage1.nextCursor, limit: 3 })
    expect(customPage2.items[0]!.user.id).toBe(page1.items[3]!.user.id)
    store.followUser(hub.id, customPivotId)

    // 验证 mutual 取双方关注时刻的较晚值（laterIso）
    // hub 关注 u-00 在 T0；u-00 后来在 T0 + 100s 回关；hub 关注 u-01 在 T0；u-01 在 T0 + 200s 回关
    advance(60_000)
    store.followUser('u-00', hub.id)
    const u00MutualAt = new Date(T0 + 40 * 1000 + 60_000).toISOString()
    advance(60_000)
    store.followUser('u-01', hub.id)
    const mutualPage = store.listFollows(hub.id, hub.id, 'mutual')
    expect(mutualPage.total).toBe(2)
    expect(mutualPage.items.map((x) => x.user.id)).toEqual(['u-01', 'u-00'])
    expect(mutualPage.items[1]!.followedAt).toBe(u00MutualAt)

    // followers 列表按被关注时间倒序
    const followersPage = store.listFollows(hub.id, hub.id, 'followers')
    expect(followersPage.items.map((x) => x.user.id)).toEqual(['u-01', 'u-00'])

    // limit 上限 FOLLOWS_LIMIT_MAX (100)：造 105 条关注验证 limit=150 截断到 100
    const extraIds = Array.from({ length: 65 }, (_, i) => `extra-${String(i).padStart(3, '0')}`)
    store.seed({
      visitors: extraIds.map((id, i) => ({ id, name: `扩充${i}` })),
      follows: extraIds.map((id, i) => ({
        followerId: hub.id,
        followeeId: id,
        createdAt: new Date(T0 - (i + 1) * 1000).toISOString(),
      })),
    })
    const capped = store.listFollows(hub.id, hub.id, 'following', { limit: 150 })
    expect(capped.total).toBe(110)
    expect(capped.items).toHaveLength(FOLLOWS_LIMIT_MAX)
    expect(capped.nextCursor).not.toBeNull()

    // 非法 tab 与非法 cursor / limit 拒绝
    const badTab = catchDataError(() => store.listFollows(hub.id, hub.id, 'strangers' as never))
    expect(badTab.code).toBe('invalid_input')
    expect(badTab.reason).toBe('无效的列表类型')
    expect(catchDataError(() => store.listFollows(hub.id, hub.id, 'following', { cursor: 'bad-cursor' })).code).toBe('invalid_input')
    expect(catchDataError(() => store.listFollows(hub.id, hub.id, 'following', { limit: Number.NaN })).code).toBe('invalid_input')
  })

  it('relation 严格以 viewerId 视角计算；拉黑/prune 后 counts 与 listFollows.total 100% 一致', () => {
    const { store, makeGuest, makeBuddies } = makeEnv()
    const viewerA = makeGuest('观察者A')
    const targetB = makeGuest('目标B')
    const c = makeGuest('互关C')
    const d = makeGuest('粉丝D')
    const e = makeGuest('被A拉黑E')
    const f = makeGuest('被B拉黑F')

    // B 关注 C、D、E、F；其中 C 与 B 互关
    store.followUser(targetB.id, c.id)
    store.followUser(c.id, targetB.id)
    store.followUser(targetB.id, d.id)
    store.followUser(targetB.id, e.id)
    store.followUser(targetB.id, f.id)

    // 设 viewerA 对列表中各人的不同关系：A 关注 C、A 被 D 关注、A 与 C 成搭子
    store.followUser(viewerA.id, c.id)
    store.followUser(d.id, viewerA.id)
    makeBuddies(viewerA.id, c.id)

    // 拉黑：A 拉黑 E；B 拉黑 F（注意 block(B, F) 会清 B→F；再额外用 seed 构造一条脏的残余关注边验证列表与计数双过滤）
    store.block(viewerA.id, e.id)
    store.block(targetB.id, f.id)

    // 再加上一条指向不在内存的访客 ID 与一条演示访客关注，随后 prune 演示访客
    store.seed({
      visitors: [{ id: 'demo-temp-peer', name: '临时演示人', isDemo: true }],
      follows: [{ followerId: targetB.id, followeeId: 'demo-temp-peer', createdAt: new Date(T0).toISOString() }],
    })
    expect(store.getSocialCounts(viewerA.id, targetB.id).followingCount).toBe(3) // C, D, demo-temp-peer

    // prune 掉 demo-temp-peer：尽管真实用户对 demo-temp-peer 的关注边保留，但 demo-temp-peer 此时不在内存中
    store.prune({ visitorIds: ['demo-temp-peer'] })

    const countsForA = store.getSocialCounts(viewerA.id, targetB.id)
    const followingForA = store.listFollows(viewerA.id, targetB.id, 'following')
    const followersForA = store.listFollows(viewerA.id, targetB.id, 'followers')
    const mutualForA = store.listFollows(viewerA.id, targetB.id, 'mutual')

    expect(countsForA.followingCount).toBe(followingForA.total)
    expect(countsForA.followerCount).toBe(followersForA.total)
    expect(countsForA.mutualCount).toBe(mutualForA.total)
    expect(followingForA.items.map((item) => item.user.id).sort()).toEqual([c.id, d.id].sort())

    // 验证 relation 是以 viewerA 视角而非 targetB 视角：
    const rowC = followingForA.items.find((item) => item.user.id === c.id)!
    expect(rowC.relation).toEqual<SocialRelation>({
      isFollowing: true, // A 关注了 C
      isFollower: false, // C 没有关注 A（虽然 C 关注了 B！）
      isMutual: false,
      isBuddy: true, // A 与 C 是搭子
    })
    const rowD = followingForA.items.find((item) => item.user.id === d.id)!
    expect(rowD.relation).toEqual<SocialRelation>({
      isFollowing: false,
      isFollower: true, // D 关注了 A（虽然 D 没关注 B！）
      isMutual: false,
      isBuddy: false,
    })

    // getSocialRelations 去重、跳过空串、自己/不存在/拉黑返回全 false、上限 100
    const many = Array.from({ length: 120 }, () => newId())
    const relMap = store.getSocialRelations(viewerA.id, ['', viewerA.id, c.id, c.id, d.id, e.id, ...many])
    expect(Object.keys(relMap)).toHaveLength(FOLLOWS_LIMIT_MAX)
    expect(relMap[viewerA.id]).toEqual({ isFollowing: false, isFollower: false, isMutual: false, isBuddy: false })
    expect(relMap['']).toBeUndefined()
    expect(relMap[c.id]).toEqual({ isFollowing: true, isFollower: false, isMutual: false, isBuddy: true })
    expect(relMap[e.id]).toEqual({ isFollowing: false, isFollower: false, isMutual: false, isBuddy: false })
  })
})

describe('4. 双层关系严格正交（互关 vs 搭子）', () => {
  it('removeBuddy 不取消关注与互关；unfollowUser 不解除搭子', () => {
    const { store, makeGuest, makeBuddies } = makeEnv()
    const a = makeGuest('用户A')
    const b = makeGuest('用户B')

    makeBuddies(a.id, b.id)
    store.followUser(a.id, b.id)
    store.followUser(b.id, a.id)

    expect(store.getUserProfile(a.id, b.id)?.relation).toEqual({
      isFollowing: true,
      isFollower: true,
      isMutual: true,
      isBuddy: true,
    })

    // 1. 解除搭子后，关注/互关与三项计数依然保留
    store.removeBuddy(a.id, b.id)
    expect(store.listBuddies(a.id)).toEqual([])
    expect(store.getUserProfile(a.id, b.id)?.relation).toEqual({
      isFollowing: true,
      isFollower: true,
      isMutual: true,
      isBuddy: false,
    })
    expect(store.getSocialCounts(a.id)).toEqual({ followingCount: 1, followerCount: 1, mutualCount: 1 })
    expect(store.listFollows(a.id, a.id, 'mutual').total).toBe(1)

    // 2. 重新成为搭子后，取关对方，搭子关系依然保持
    makeBuddies(a.id, b.id, 'meal')
    store.unfollowUser(a.id, b.id)
    expect(store.getUserProfile(a.id, b.id)?.relation).toEqual({
      isFollowing: false,
      isFollower: true,
      isMutual: false,
      isBuddy: true,
    })
    expect(store.listBuddies(a.id).map((item) => item.peer.id)).toEqual([b.id])
    expect(store.listBuddies(b.id).map((item) => item.peer.id)).toEqual([a.id])
  })
})

describe('5. 拉黑双向清零与防探测', () => {
  it('block(A, B) 双向清除关注/互关/搭子/意愿；双向隐身与中性防探测拦截', () => {
    const { store, makeGuest, makeBuddies, registerWithPhone } = makeEnv()
    const a = registerWithPhone('13800138020', { nickname: '甲' })
    const b = registerWithPhone('13800138021', { nickname: '乙' })
    const c = makeGuest('丙')

    makeBuddies(a.id, b.id)
    store.followUser(a.id, b.id)
    store.followUser(b.id, a.id)
    store.followUser(a.id, c.id)
    store.followUser(c.id, b.id)
    store.createPost(a.id, { text: '甲的公开帖', slice: 'coffee', cityId: SH_CITY })
    store.createPost(b.id, { text: '乙的公开帖', slice: 'coffee', cityId: SH_CITY })

    // A 拉黑 B
    store.block(a.id, b.id)

    // 双向 getUserProfile 返回 null（无论用 visitorId 还是 sliceId）
    expect(store.getUserProfile(a.id, b.id)).toBeNull()
    expect(store.getUserProfile(a.id, b.sliceId!)).toBeNull()
    expect(store.getUserProfile(b.id, a.id)).toBeNull()
    expect(store.getUserProfile(b.id, a.sliceId!)).toBeNull()

    // 双向 listUserPosts 返回空页
    expect(store.listUserPosts(a.id, b.id)).toEqual({ items: [], nextCursor: null })
    expect(store.listUserPosts(b.id, a.id)).toEqual({ items: [], nextCursor: null })

    // 双向搭子清零 & 单方意愿清零
    expect(store.listBuddies(a.id)).toEqual([])
    expect(store.listBuddies(b.id)).toEqual([])

    // 双向关注/粉丝/互关列表清零（同时保留与第三方 C 的关系）
    expect(store.getSocialCounts(a.id)).toEqual({ followingCount: 1, followerCount: 0, mutualCount: 0 })
    expect(store.getSocialCounts(b.id)).toEqual({ followingCount: 0, followerCount: 1, mutualCount: 0 })
    expect(store.getSocialCounts(a.id, b.id)).toEqual({ followingCount: 0, followerCount: 0, mutualCount: 0 })
    expect(store.getSocialCounts(b.id, a.id)).toEqual({ followingCount: 0, followerCount: 0, mutualCount: 0 })
    expect(store.listFollows(a.id, b.id, 'following')).toEqual({ items: [], nextCursor: null, total: 0 })
    expect(store.listFollows(b.id, a.id, 'followers')).toEqual({ items: [], nextCursor: null, total: 0 })
    expect(store.listFollows(a.id, a.id, 'following').items.map((x) => x.user.id)).toEqual([c.id])

    // getSocialRelations 双向全 false
    expect(store.getSocialRelations(a.id, [b.id])).toEqual({
      [b.id]: { isFollowing: false, isFollower: false, isMutual: false, isBuddy: false },
    })
    expect(store.getSocialRelations(b.id, [a.id])).toEqual({
      [a.id]: { isFollowing: false, isFollower: false, isMutual: false, isBuddy: false },
    })

    // 双方尝试 followUser 均被拒绝且文案中性不含「拉黑」
    const errAB = catchDataError(() => store.followUser(a.id, b.id))
    const errBA = catchDataError(() => store.followUser(b.id, a.id))
    for (const err of [errAB, errBA]) {
      expect(err.code).toBe('forbidden')
      expect(err.reason).toBe('暂时无法关注该用户')
      expect(err.reason).not.toContain('拉黑')
    }

    // 广场关注流中互相不可见
    expect(store.listPosts(a.id, { tab: 'following' }).items).toEqual([])
    expect(store.listPosts(b.id, { tab: 'following' }).items).toEqual([])
  })
})

describe('6. 广场三流 listPosts（local / discover / following）', () => {
  it('local 按城市/切片/排序兼容；discover 忽略 cityId 按衰减热度排序并服从显式 sort；following 仅看已关注作者', () => {
    const { store, advance, makeGuest } = makeEnv()
    const viewer = makeGuest('浏览者')
    const alice = makeGuest('上海作者')
    const bob = makeGuest('北京作者')
    const carol = makeGuest('杭州未关注')

    // 建帖子验证三条流的过滤与排序
    store.seed({
      posts: [
        {
          id: 'p-old-high',
          visitorId: bob.id,
          text: '两天前的北京高赞高互动帖',
          slice: 'coffee',
          cityId: BJ_CITY,
          likeCount: 20,
          signalCount: 4, // 20 + 0 + 12 + 1 = 33, age=48h → (50)^0.75 ≈ 18.80 → score ≈ 1.755
          createdAt: new Date(T0 - 48 * 3_600_000).toISOString(),
        },
        {
          id: 'p-fresh-mid',
          visitorId: alice.id,
          text: '刚发的上海多评论转化帖',
          slice: 'coffee',
          cityId: SH_CITY,
          likeCount: 4,
          signalCount: 3, // + 2 comments(×2=4) + 3 signals(×3=9) + 1 = 18, age=0h → 2^0.75 ≈ 1.682 → score ≈ 10.70
          createdAt: new Date(T0).toISOString(),
        },
        {
          id: 'p-hz-other',
          visitorId: carol.id,
          text: '杭州跑步切片',
          slice: 'fresh-air',
          cityId: HZ_CITY,
          likeCount: 50,
          signalCount: 0, // 51 / 2^0.75 ≈ 30.32（全站最高分，但未关注且非 coffee）
          createdAt: new Date(T0).toISOString(),
        },
      ],
    })
    store.createComment(viewer.id, { postId: 'p-fresh-mid', text: '我也想去' })
    advance(1000)
    store.createComment(bob.id, { postId: 'p-fresh-mid', text: '算我一个' })

    // 1) local（默认）：只看指定城市 SH_CITY，兼容既往
    const localDefault = store.listPosts(viewer.id, { cityId: SH_CITY })
    expect(localDefault.items.map((p) => p.id)).toEqual(['p-fresh-mid'])
    const localExplicit = store.listPosts(viewer.id, { tab: 'local', cityId: BJ_CITY })
    expect(localExplicit.items.map((p) => p.id)).toEqual(['p-old-high'])

    // 2) discover：忽略 cityId 聚合三城；默认按综合衰减热度降序
    const discoverAll = store.listPosts(viewer.id, { tab: 'discover', cityId: SH_CITY })
    expect(discoverAll.items.map((p) => p.id)).toEqual(['p-hz-other', 'p-fresh-mid', 'p-old-high'])

    // discover + slice 筛选
    const discoverCoffee = store.listPosts(viewer.id, { tab: 'discover', cityId: SH_CITY, slice: 'coffee' })
    expect(discoverCoffee.items.map((p) => p.id)).toEqual(['p-fresh-mid', 'p-old-high'])

    // discover 显式指定 sort: 'hot' 时按点赞数（50 > 20 > 4），sort: 'latest' 按时间
    const discoverHot = store.listPosts(viewer.id, { tab: 'discover', sort: 'hot' })
    expect(discoverHot.items.map((p) => p.id)).toEqual(['p-hz-other', 'p-old-high', 'p-fresh-mid'])
    const discoverLatest = store.listPosts(viewer.id, { tab: 'discover', sort: 'latest' })
    expect(discoverLatest.items.map((p) => p.id)).toEqual(['p-fresh-mid', 'p-hz-other', 'p-old-high'])

    // 3) following：关注 alice（上海）和 bob（北京），不关注 carol（杭州）
    store.followUser(viewer.id, alice.id)
    store.followUser(viewer.id, bob.id)
    const followingAll = store.listPosts(viewer.id, { tab: 'following', cityId: SH_CITY })
    expect(followingAll.items.map((p) => p.id)).toEqual(['p-fresh-mid', 'p-old-high'])
    // following + sort: 'hot'
    const followingHot = store.listPosts(viewer.id, { tab: 'following', sort: 'hot' })
    expect(followingHot.items.map((p) => p.id)).toEqual(['p-old-high', 'p-fresh-mid'])
    // following + slice 筛选（carol 的 fresh-air 未关注不出现）
    expect(store.listPosts(viewer.id, { tab: 'following', slice: 'fresh-air' }).items).toEqual([])
  })
})

describe('7. 生命周期（升级/合并/注销/prune）、本机持久化、隐私守卫与 site 降级', () => {
  it('游客原地升级保持关注；游客登录合并至已有正式账号（无损迁移、去自关注、保较早时间、拉黑优先）', () => {
    const { store, advance, makeGuest, registerWithPhone } = makeEnv()

    // A) 游客原地升级保持关注与粉丝
    const upgradingGuest = makeGuest('待升级游客')
    const idol = makeGuest('偶像')
    const fan = makeGuest('粉丝')
    store.followUser(upgradingGuest.id, idol.id)
    store.followUser(fan.id, upgradingGuest.id)
    const sentUp = store.sendAuthCode({
      visitorId: upgradingGuest.id,
      provider: 'phone',
      identifier: '13800138030',
      purpose: 'upgrade',
    })
    const upgraded = store.upgradeGuestAccount(upgradingGuest.id, {
      provider: 'phone',
      identifier: '13800138030',
      code: sentUp.demoCode!,
    })
    expect(upgraded.id).toBe(upgradingGuest.id)
    expect(store.getSocialCounts(upgraded.id)).toEqual({ followingCount: 1, followerCount: 1, mutualCount: 0 })

    // B) 游客登录合并至已有正式账号
    const existing = registerWithPhone('13800138031', { nickname: '老正式号' })
    const sharedFollowee = makeGuest('共同关注')
    const guestOnlyFollowee = makeGuest('游客独关')
    const guestOnlyFan = makeGuest('游客独粉')
    const blockedByExisting = makeGuest('被老号拉黑')

    // 老号在 T0 关注 sharedFollowee，并拉黑 blockedByExisting
    store.followUser(existing.id, sharedFollowee.id)
    const earlierSharedAt = new Date(T0).toISOString()
    store.block(existing.id, blockedByExisting.id)

    advance(10_000)
    const guest2 = makeGuest('要合并的游客')
    // 游客关注：老号自己（合并后应剔除自关注）、sharedFollowee（较晚）、guestOnlyFollowee、blockedByExisting（拉黑优先应清除）
    store.followUser(guest2.id, existing.id)
    store.followUser(existing.id, guest2.id)
    store.followUser(guest2.id, sharedFollowee.id)
    store.followUser(guest2.id, guestOnlyFollowee.id)
    store.followUser(guest2.id, blockedByExisting.id)
    store.followUser(guestOnlyFan.id, guest2.id)

    const loginCode = store.sendAuthCode({
      provider: 'phone',
      identifier: '13800138031',
      purpose: 'login_or_register',
    })
    const merged = store.authenticateWithCode({
      guestVisitorId: guest2.id,
      mergeGuestData: true,
      provider: 'phone',
      identifier: '13800138031',
      code: loginCode.demoCode!,
    })
    expect(merged.migratedFromVisitorId).toBe(guest2.id)
    expect(merged.account.id).toBe(existing.id)

    const followingList = store.listFollows(existing.id, existing.id, 'following')
    expect(followingList.items.map((x) => x.user.id).sort()).toEqual([guestOnlyFollowee.id, sharedFollowee.id].sort())
    // 共同关注保留较早的关注时间
    expect(followingList.items.find((x) => x.user.id === sharedFollowee.id)?.followedAt).toBe(earlierSharedAt)
    // 粉丝包含 guestOnlyFan，且不含自关注或拉黑对象
    expect(store.listFollows(existing.id, existing.id, 'followers').items.map((x) => x.user.id)).toEqual([guestOnlyFan.id])
    expect(store.getSocialCounts(existing.id)).toEqual({ followingCount: 2, followerCount: 1, mutualCount: 0 })
  })

  it('7 天注销期满彻底清理关注边与频控；prune 保护真实访客对固定 ID 演示作者的关注', () => {
    const { store, advance, makeGuest, registerWithPhone } = makeEnv()
    const doomed = registerWithPhone('13800138040', { nickname: '将注销' })
    const peer = makeGuest('旁人')

    store.followUser(doomed.id, peer.id)
    store.followUser(peer.id, doomed.id)
    expect(store.getSocialCounts(peer.id)).toEqual({ followingCount: 1, followerCount: 1, mutualCount: 1 })

    const delSend = store.sendAuthCode({
      visitorId: doomed.id,
      provider: 'phone',
      identityId: doomed.identities[0]!.id,
      purpose: 'delete_account',
    })
    store.requestAccountDeletion(doomed.id, {
      identityId: doomed.identities[0]!.id,
      code: delSend.demoCode!,
    })
    advance(ACCOUNT_DELETION_COOLING_MS)

    // 触发惰性结算后，doomed 的所有关注/被关注边与频控被彻底清除
    expect(store.getUserProfile(peer.id, doomed.id)).toBeNull()
    expect(store.getSocialCounts(peer.id)).toEqual({ followingCount: 0, followerCount: 0, mutualCount: 0 })
    expect(store.listFollows(peer.id, peer.id, 'following')).toEqual({ items: [], nextCursor: null, total: 0 })

    // prune 保护真实访客对固定 ID 演示用户的关注
    const demo = ensureDemoPosts({ cityId: SH_CITY, now: T0 + ACCOUNT_DELETION_COOLING_MS }, store)
    const demoAuthorId = `demo-pv-${SH_CITY}-0`
    store.followUser(peer.id, demoAuthorId)
    // 另造一条演示发起人关注（应被 prune 清除）
    store.seed({
      follows: [{ followerId: `demo-pv-${SH_CITY}-1`, followeeId: peer.id, createdAt: new Date(T0).toISOString() }],
    })
    expect(store.getSocialCounts(peer.id)).toEqual({ followingCount: 1, followerCount: 1, mutualCount: 0 })

    // 切城或清理演示帖：demoAuthorId 暂时从内存移除
    clearDemoPosts(store)
    expect(demo.postIds).toHaveLength(20)
    // 清理期间 counts 与 listFollows.total 一致为 0（不暴露不在内存节点）
    expect(store.getSocialCounts(peer.id)).toEqual({ followingCount: 0, followerCount: 0, mutualCount: 0 })
    expect(store.listFollows(peer.id, peer.id, 'following').total).toBe(0)

    // 重建同城演示帖后，真实访客对固定 ID demo-pv-sh-0 的关注自动恢复生效；演示发起人那条不再回来
    ensureDemoPosts({ cityId: SH_CITY, now: T0 + ACCOUNT_DELETION_COOLING_MS }, store)
    expect(store.getSocialCounts(peer.id)).toEqual({ followingCount: 1, followerCount: 0, mutualCount: 0 })
    expect(store.listFollows(peer.id, peer.id, 'following').items.map((x) => x.user.id)).toEqual([demoAuthorId])
  })

  it('exportLocalFollows / restoreLocalFollows 脏数据/自关注/未来时间/超限截断防御与运行时键名隐私守卫', () => {
    const { store, makeGuest } = makeEnv()
    const real = makeGuest('真实人')
    const target = makeGuest('被关人')
    store.followUser(real.id, target.id)

    const exported = store.exportFollows()
    expect(exported).toHaveLength(1)
    expect(Object.keys(exported[0]!).sort()).toEqual(['createdAt', 'followeeId', 'followerId'])

    // 脏数据过滤：非数组、null、demo- 前缀发起人、自关注、未来>24h、非严格ISO、超长ID、重复边
    const validIso = new Date(T0).toISOString()
    const futureBadIso = new Date(T0 + 25 * 60 * 60 * 1000).toISOString()
    const dirty: unknown[] = [
      null,
      'bad',
      [],
      { followerId: '', followeeId: target.id, createdAt: validIso },
      { followerId: 'x'.repeat(65), followeeId: target.id, createdAt: validIso },
      { followerId: real.id, followeeId: real.id, createdAt: validIso }, // 自关注
      { followerId: 'demo-pv-sh-0', followeeId: real.id, createdAt: validIso }, // 演示发起方
      { followerId: real.id, followeeId: target.id, createdAt: '2026-11-24 08:00:00' }, // 非严格 ISO
      { followerId: real.id, followeeId: target.id, createdAt: futureBadIso }, // 超出未来 24h
      { followerId: real.id, followeeId: 'demo-pv-sh-0', createdAt: validIso }, // 合法：目标演示作者尚未建出也接纳
      { followerId: real.id, followeeId: 'demo-pv-sh-0', createdAt: validIso }, // 重复边
    ]

    const { store: s2 } = makeEnv()
    expect(s2.importFollows('not-array' as never)).toBe(0)
    expect(s2.importFollows(dirty as StoredFollowRecord[])).toBe(1)

    // 超出 STORED_FOLLOWS_MAX (1000) 时截断
    const overflow: StoredFollowRecord[] = Array.from({ length: STORED_FOLLOWS_MAX + 50 }, (_, i) => ({
      followerId: real.id,
      followeeId: `target-${i}`,
      createdAt: validIso,
    }))
    const { store: s3 } = makeEnv()
    expect(s3.importFollows(overflow)).toBe(STORED_FOLLOWS_MAX)
    expect(s3.exportFollows()).toHaveLength(STORED_FOLLOWS_MAX)

    // 全局 exportLocalFollows / restoreLocalFollows 防御验证
    expect(restoreLocalFollows('not-an-array')).toBe(0)
    expect(restoreLocalFollows(null)).toBe(0)
    const gUser = globalStore.ensureVisitor({ id: newId(), ageConfirmedAt: new Date().toISOString() })
    const gDemoTarget = `demo-pv-${SH_CITY}-2`
    const nowIso = new Date().toISOString()
    expect(
      restoreLocalFollows([
        { followerId: gUser.id, followeeId: gUser.id, createdAt: nowIso },
        { followerId: 'demo-x', followeeId: gUser.id, createdAt: nowIso },
        { followerId: gUser.id, followeeId: gDemoTarget, createdAt: 'invalid-date' },
        { followerId: gUser.id, followeeId: gDemoTarget, createdAt: new Date(Date.now() + 30 * 60 * 60 * 1000).toISOString() },
        { followerId: gUser.id, followeeId: gDemoTarget, createdAt: nowIso },
      ]),
    ).toBe(1)
    const gExported = exportLocalFollows()
    expect(gExported.some((r) => r.followerId === gUser.id && r.followeeId === gDemoTarget)).toBe(true)
    // 清理全局记录
    globalStore.unfollowUser(gUser.id, gDemoTarget)

    // 运行时深度键名扫描：所有 §33 视图对象绝不含坐标字段或明文凭证字段
    const profileView: UserProfileView = store.getUserProfile(real.id, target.id)!
    const followPage: FollowPage = store.listFollows(real.id, real.id, 'following')
    const mutationRes: FollowMutationResult = store.followUser(real.id, target.id)
    const countsView: SocialCounts = store.getSocialCounts(real.id)
    const relsView = store.getSocialRelations(real.id, [target.id])

    for (const payload of [profileView, followPage, mutationRes, countsView, relsView, exported]) {
      const keys = collectKeysDeep(payload)
      for (const badCoord of FORBIDDEN_COORD_KEYS) expect(keys.has(badCoord), `发现坐标键 ${badCoord}`).toBe(false)
      for (const badCred of FORBIDDEN_CREDENTIAL_KEYS) expect(keys.has(badCred), `发现凭证键 ${badCred}`).toBe(false)
    }
  })

  it('site.ts 降级适配器行为验证（只读主页兼容、写操作 not_implemented、广场 following 空页 / discover 传 cityId: null）', async () => {
    const h = createSiteHarness({ application: application as SiteApplication })
    const alice = await h.newVisitor()
    const bob = await h.newVisitor()
    const seenUrls: Array<{ url: string; body?: string }> = []
    const innerFetch = handlerFetch(h.handler)
    const demoStore = createMemoryStore({ now: h.now })
    const demoApi = createLocalApi(demoStore)

    const siteApi = createSiteApi({
      getKey: (id) => h.identities.get(id)?.key ?? null,
      getVisitorId: () => alice.visitor.id,
      demo: demoApi,
      fetch: async (input, init) => {
        seenUrls.push({ url: String(input), body: typeof init?.body === 'string' ? init.body : undefined })
        return innerFetch(input, init)
      },
    })

    // 1) followUser / unfollowUser 抛 not_implemented
    expect((await catchAsyncDataError(siteApi.followUser(alice.visitor.id, bob.visitor.id))).code).toBe('not_implemented')
    expect((await catchAsyncDataError(siteApi.unfollowUser(alice.visitor.id, bob.visitor.id))).code).toBe('not_implemented')

    // 2) getUserProfile：正式引力号或不存在返回 null；存在访客返回只读视图（counts 全 0、relation 全 false、postCount 0）
    expect(await siteApi.getUserProfile(alice.visitor.id, 'XL12345678')).toBeNull()
    expect(await siteApi.getUserProfile(alice.visitor.id, 'gs88888888')).toBeNull()
    expect(await siteApi.getUserProfile(alice.visitor.id, crypto.randomUUID())).toBeNull()

    const bobProfile = await siteApi.getUserProfile(alice.visitor.id, bob.visitor.id)
    expect(bobProfile).not.toBeNull()
    expect(bobProfile!.visitor.id).toBe(bob.visitor.id)
    expect(bobProfile!.counts).toEqual({ followingCount: 0, followerCount: 0, mutualCount: 0 })
    expect(bobProfile!.relation).toEqual({ isFollowing: false, isFollower: false, isMutual: false, isBuddy: false })
    expect(bobProfile!.postCount).toBe(0)
    expect(bobProfile!.isMe).toBe(false)
    expect((await siteApi.getUserProfile(alice.visitor.id, alice.visitor.id))?.isMe).toBe(true)

    // 3) 只读列表/计数/关系接口降级返回空/全 0
    expect(await siteApi.listUserPosts(alice.visitor.id, bob.visitor.id)).toEqual({ items: [], nextCursor: null })
    expect(await siteApi.listFollows(alice.visitor.id, bob.visitor.id, 'following')).toEqual({
      items: [],
      nextCursor: null,
      total: 0,
    })
    expect(await siteApi.getSocialCounts(alice.visitor.id, bob.visitor.id)).toEqual({
      followingCount: 0,
      followerCount: 0,
      mutualCount: 0,
    })
    expect(await siteApi.getSocialRelations(alice.visitor.id, [bob.visitor.id])).toEqual({})

    // 4) listPosts：following 直接返回空页不发网络请求；discover 传 cityId: null
    seenUrls.length = 0
    expect(await siteApi.listPosts(alice.visitor.id, { tab: 'following', cityId: SH_CITY })).toEqual({
      items: [],
      nextCursor: null,
    })
    expect(seenUrls).toHaveLength(0)

    await siteApi.listPosts(alice.visitor.id, { tab: 'discover', cityId: SH_CITY })
    const listCall = seenUrls.find((item) => item.url.endsWith('/posts/list'))
    expect(listCall).toBeDefined()
    expect(JSON.parse(listCall!.body!)).toMatchObject({ cityId: null })
  })
})
