/**
 * V1.0-2 账号体系与不可改专属引力号契约单测（DATA.md §32）：
 * 覆盖验证码风控与过期、游客原地无损升级、登录合并游客资产、绑定/两步换绑/解绑、
 * 资料更新与引力号不可改铁律、管理员预留靓号与 site 适配器降级、7 天注销冷静期与到期清理、
 * 本机账号导出/恢复（含脏数据过滤与零明文隐私）以及 store.prune 正式账号保护。
 */
import { describe, expect, it } from 'vitest'

import {
  ACCOUNT_DELETION_COOLING_MS,
  AUTH_CODE_COOLDOWN_SECONDS,
  AUTH_CODE_HOURLY_LIMIT,
  AUTH_CODE_MAX_ATTEMPTS,
  AUTH_CODE_TTL_MS,
  BIO_MAX,
  DataError,
  MAX_ACTIVE_SIGNALS,
  NICKNAME_CHANGE_LIMIT,
  NICKNAME_CHANGE_WINDOW_MS,
  REBIND_TICKET_TTL_MS,
  createLocalApi,
  createMemoryStore,
  createSiteApi,
  exportLocalAccounts,
  restoreLocalAccounts,
  store as globalStore,
  type AccountView,
  type DataStore,
  type MemoryStoreAccounts,
  type MemoryStorePrune,
  type MemoryStoreSession,
  type StoredAccountRecord,
} from '@/data'
import { SLICE_ID_PATTERN, isReservedSliceId } from '@/lib/sliceId'
import { newId, newVisitorKey } from '@/lib/id'
import { CITIES } from '@/lib/places'
import { application } from '../../sites/functions/routes.mjs'
import { createSiteHarness, handlerFetch, type SiteApplication } from '../support/site-impl'

const T0 = Date.UTC(2026, 10, 24, 6, 0, 0)
const ORIGIN = { lat: 31.2304, lng: 121.4737 }
const CITY_ID = CITIES[0]!.id

type FullStore = DataStore & MemoryStorePrune & MemoryStoreSession & MemoryStoreAccounts

function makeEnv(startMs = T0) {
  let t = startMs
  const store: FullStore = createMemoryStore({ now: () => t })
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

  function registerWithPhone(phone: string, opts: { nickname?: string; adminReservedSliceId?: string } = {}): AccountView {
    const guest = makeGuest()
    const sent = store.sendAuthCode({
      visitorId: guest.id,
      provider: 'phone',
      identifier: phone,
      purpose: 'upgrade',
    })
    return store.upgradeGuestAccount(guest.id, {
      provider: 'phone',
      identifier: phone,
      code: sent.demoCode!,
      nickname: opts.nickname,
      adminReservedSliceId: opts.adminReservedSliceId,
    })
  }

  return { store, now: () => t, advance, isoNow, makeGuest, registerWithPhone }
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

describe('1. 验证码风控、过期、输错与一次性消费', () => {
  it('60 秒冷却、每小时 10 次上限（满 1 小时恢复）', () => {
    const { store, advance } = makeEnv()
    const phone = '13800138000'

    const first = store.sendAuthCode({ provider: 'phone', identifier: phone, purpose: 'login_or_register' })
    expect(first.maskedTarget).toBe('138****8000')
    expect(first.cooldownSeconds).toBe(AUTH_CODE_COOLDOWN_SECONDS)
    expect(first.demoCode).toMatch(/^\d{6}$/)

    // 59 秒仍在冷却期
    advance((AUTH_CODE_COOLDOWN_SECONDS - 1) * 1000)
    const coolingErr = catchDataError(() =>
      store.sendAuthCode({ provider: 'phone', identifier: phone, purpose: 'login_or_register' }),
    )
    expect(coolingErr.code).toBe('rate_limited')
    expect(coolingErr.field).toBe('code')

    // 满 60 秒可再次发送，总共发送到第 10 次都成功
    for (let i = 1; i < AUTH_CODE_HOURLY_LIMIT; i += 1) {
      advance(AUTH_CODE_COOLDOWN_SECONDS * 1000)
      const res = store.sendAuthCode({ provider: 'phone', identifier: phone, purpose: 'login_or_register' })
      expect(res.demoCode).toMatch(/^\d{6}$/)
    }

    // 再过 60 秒（仍在 1 小时窗口内），第 11 次触发每小时上限
    advance(AUTH_CODE_COOLDOWN_SECONDS * 1000)
    const hourlyErr = catchDataError(() =>
      store.sendAuthCode({ provider: 'phone', identifier: phone, purpose: 'login_or_register' }),
    )
    expect(hourlyErr.code).toBe('rate_limited')
    expect(hourlyErr.field).toBe('code')

    // 推进到首次发送后满 1 小时，窗口释放恢复发送
    advance(60 * 60 * 1000)
    const recovered = store.sendAuthCode({ provider: 'phone', identifier: phone, purpose: 'login_or_register' })
    expect(recovered.demoCode).toMatch(/^\d{6}$/)
  })

  it('5 分钟过期、连续 5 次输错作废、一次性消费不可重用', () => {
    const { store, advance } = makeEnv()

    // 5 分钟过期
    const sentExpire = store.sendAuthCode({ provider: 'phone', identifier: '13800138001', purpose: 'login_or_register' })
    advance(AUTH_CODE_TTL_MS)
    const expErr = catchDataError(() =>
      store.authenticateWithCode({
        provider: 'phone',
        identifier: '13800138001',
        code: sentExpire.demoCode!,
        ageConfirmed: true,
      }),
    )
    expect(expErr.code).toBe('invalid_input')
    expect(expErr.field).toBe('code')
    expect(expErr.reason).toBe('验证码已过期，请重新获取')

    // 连续 5 次输错后，即使第 6 次输入正确验证码也被拒
    const sentWrong = store.sendAuthCode({ provider: 'phone', identifier: '13800138002', purpose: 'login_or_register' })
    const wrongCode = sentWrong.demoCode === '000000' ? '111111' : '000000'
    for (let i = 0; i < AUTH_CODE_MAX_ATTEMPTS; i += 1) {
      const err = catchDataError(() =>
        store.authenticateWithCode({
          provider: 'phone',
          identifier: '13800138002',
          code: wrongCode,
          ageConfirmed: true,
        }),
      )
      expect(err.code).toBe('invalid_input')
      expect(err.field).toBe('code')
      expect(err.reason).toBe('验证码错误，请核对后重试')
    }
    const lockedErr = catchDataError(() =>
      store.authenticateWithCode({
        provider: 'phone',
        identifier: '13800138002',
        code: sentWrong.demoCode!,
        ageConfirmed: true,
      }),
    )
    expect(lockedErr.code).toBe('invalid_input')
    expect(lockedErr.field).toBe('code')
    expect(lockedErr.reason).toBe('验证码错误次数过多，请重新获取')

    // 一次性消费不可重用
    const sentOnce = store.sendAuthCode({ provider: 'email', identifier: 'once@example.com', purpose: 'login_or_register' })
    const auth = store.authenticateWithCode({
      provider: 'email',
      identifier: 'once@example.com',
      code: sentOnce.demoCode!,
      ageConfirmed: true,
    })
    expect(auth.isNewAccount).toBe(true)
    const reuseErr = catchDataError(() =>
      store.authenticateWithCode({
        provider: 'email',
        identifier: 'once@example.com',
        code: sentOnce.demoCode!,
        ageConfirmed: true,
      }),
    )
    expect(reuseErr.code).toBe('invalid_input')
    expect(reuseErr.field).toBe('code')
    expect(reuseErr.reason).toBe('验证码错误，请核对后重试')
  })

  it('非法手机号/邮箱与非 6 位数字验证码返回精准 field', () => {
    const { store } = makeEnv()
    const badPhone = catchDataError(() =>
      store.sendAuthCode({ provider: 'phone', identifier: '12345', purpose: 'login_or_register' }),
    )
    expect([badPhone.code, badPhone.field, badPhone.reason]).toEqual(['invalid_input', 'phone', '请输入正确的 11 位手机号'])

    const badEmail = catchDataError(() =>
      store.sendAuthCode({ provider: 'email', identifier: 'bad-email', purpose: 'login_or_register' }),
    )
    expect([badEmail.code, badEmail.field, badEmail.reason]).toEqual(['invalid_input', 'email', '请输入正确的邮箱地址'])

    const badCode = catchDataError(() =>
      store.authenticateWithCode({ provider: 'phone', identifier: '13800138009', code: '12ab', ageConfirmed: true }),
    )
    expect([badCode.code, badCode.field, badCode.reason]).toEqual(['invalid_input', 'code', '请输入 6 位数字验证码'])

    // upgrade / bind / rebind_bind_new 必须带有效 visitorId，不传或空串抛 unauthorized
    for (const purpose of ['upgrade', 'bind', 'rebind_bind_new'] as const) {
      const missingErr = catchDataError(() =>
        store.sendAuthCode({ provider: 'phone', identifier: '13800138088', purpose }),
      )
      expect(missingErr.code, `${purpose} 无 visitorId`).toBe('unauthorized')
      const emptyErr = catchDataError(() =>
        store.sendAuthCode({ visitorId: '', provider: 'phone', identifier: '13800138088', purpose }),
      )
      expect(emptyErr.code, `${purpose} 空 visitorId`).toBe('unauthorized')
    }
  })
})

describe('2. 游客原地无损升级（upgradeGuestAccount）与 VisitorPublic 4 键兼容', () => {
  it('升级前 VisitorPublic 严格 4 键；升级后全量资产 0 丢失、初始昵称不耗配额、VisitorPublic 挂载 sliceId', () => {
    const { store, makeGuest } = makeEnv()
    const guest = makeGuest('初始游客')
    const peer = makeGuest('路人甲')
    const blockedPeer = makeGuest('拉黑对象')

    // 1. 信号 + 回应 + 接头房间与消息 + 搭子
    const guestSignal = store.emitSignal(guest.id, {
      slice: 'coffee',
      lat: ORIGIN.lat,
      lng: ORIGIN.lng,
      placeLabel: '星巴克门口',
      note: '喝杯拿铁',
      need: 2,
      ttlMinutes: 60,
    })
    // 升级前：VisitorPublic 严格 4 键（不含 sliceId / avatarUrl）
    expect(Object.keys(guestSignal.initiator).sort()).toEqual(['avatarSeed', 'id', 'isDemo', 'name'])

    const peerResp = store.respond(peer.id, guestSignal.id)
    const room = store.accept(guest.id, peerResp.id)
    store.sendMeetMessage(guest.id, room.id, '我穿黑外套')
    store.sendMeetMessage(peer.id, room.id, '马上到')
    store.wishBuddy(guest.id, room.id)
    const buddyState = store.wishBuddy(peer.id, room.id)
    expect(buddyState.isBuddy).toBe(true)

    // 游客回应他人信号
    const peerSignal = store.emitSignal(peer.id, {
      slice: 'meal',
      lat: ORIGIN.lat,
      lng: ORIGIN.lng,
      placeLabel: '拉面店',
      note: '吃午饭',
      need: 1,
      ttlMinutes: 60,
    })
    store.respond(guest.id, peerSignal.id)

    // 2. 广场帖子、同感、收藏、评论、转信号、拉黑
    const guestPost = store.createPost(guest.id, {
      text: '今天天很蓝',
      images: [],
      slice: 'fresh-air',
      cityId: CITY_ID,
    })
    expect(Object.keys(guestPost.author).sort()).toEqual(['avatarSeed', 'id', 'isDemo', 'name'])

    const peerPost = store.createPost(peer.id, {
      text: '推荐这家咖啡',
      images: [],
      slice: 'coffee',
      cityId: CITY_ID,
    })
    store.setPostLike(guest.id, peerPost.id, true)
    store.setPostFavorite(guest.id, peerPost.id, true)
    const comment = store.createComment(guest.id, { postId: peerPost.id, text: '我也常去' })
    const convertedSignal = store.emitSignal(guest.id, {
      slice: 'badminton',
      lat: ORIGIN.lat,
      lng: ORIGIN.lng,
      placeLabel: '公园',
      note: '从帖子转的信号',
      need: 1,
      ttlMinutes: 30,
      sourcePostId: peerPost.id,
    })
    store.block(guest.id, blockedPeer.id)

    // 升级前 getAccount 返回 guest
    const beforeAcc = store.getAccount(guest.id)
    expect(beforeAcc?.isRegistered).toBe(false)
    expect(beforeAcc?.status).toBe('guest')
    expect(beforeAcc?.sliceId).toBeNull()

    // 执行原地升级（附带初始昵称）
    const sent = store.sendAuthCode({
      visitorId: guest.id,
      provider: 'phone',
      identifier: '13800138111',
      purpose: 'upgrade',
    })
    const upgraded = store.upgradeGuestAccount(guest.id, {
      provider: 'phone',
      identifier: '13800138111',
      code: sent.demoCode!,
      nickname: '正式阿鲸',
    })

    expect(upgraded.id).toBe(guest.id)
    expect(upgraded.isRegistered).toBe(true)
    expect(upgraded.status).toBe('active')
    expect(upgraded.name).toBe('正式阿鲸')
    expect(upgraded.sliceId).toMatch(SLICE_ID_PATTERN)
    expect(isReservedSliceId(upgraded.sliceId!)).toBe(false)
    expect(upgraded.identities).toHaveLength(1)
    expect(upgraded.identities[0]?.maskedIdentifier).toBe('138****8111')
    // 初始昵称不耗 30 天 2 次配额
    expect(upgraded.nicknameQuota).toEqual({
      limit: NICKNAME_CHANGE_LIMIT,
      remaining: NICKNAME_CHANGE_LIMIT,
      nextAvailableAt: null,
    })

    // 升级后全部资产 0 丢失，且对外公共视图透出 sliceId
    const mySignals = store.listMySignals(guest.id)
    expect(mySignals.map((s) => s.id).sort()).toEqual([guestSignal.id, convertedSignal.id].sort())
    expect(mySignals.find((s) => s.id === guestSignal.id)?.initiator.sliceId).toBe(upgraded.sliceId)
    expect(mySignals.find((s) => s.id === convertedSignal.id)?.sourcePostId).toBe(peerPost.id)
    expect(store.getSignal(guest.id, peerSignal.id)?.myResponse).toBe('pending')

    const snap = store.getMeetRoomSnapshot(guest.id, room.id)
    expect(snap?.messages).toHaveLength(2)
    expect(store.listBuddies(guest.id).map((b) => b.peer.id)).toEqual([peer.id])
    expect(store.listBuddies(peer.id)[0]?.peer.sliceId).toBe(upgraded.sliceId)

    const fetchedPost = store.getPost(guest.id, guestPost.id)
    expect(fetchedPost?.author.sliceId).toBe(upgraded.sliceId)
    expect(store.listMarkedPosts(guest.id, 'liked').map((p) => p.id)).toEqual([peerPost.id])
    expect(store.listMarkedPosts(guest.id, 'favorited').map((p) => p.id)).toEqual([peerPost.id])
    expect(store.listComments(guest.id, peerPost.id).threads[0]?.comment.id).toBe(comment.id)
    expect(store.getPost(peer.id, peerPost.id)?.signalCount).toBe(1)

    // 拉黑关系仍在：无法看到被拉黑人的信号
    const blockedSig = store.emitSignal(blockedPeer.id, {
      slice: 'coffee',
      lat: ORIGIN.lat,
      lng: ORIGIN.lng,
      placeLabel: '角落',
      note: '看不到',
      need: 1,
      ttlMinutes: 30,
    })
    expect(store.getSignal(guest.id, blockedSig.id)).toBeNull()

    // 重复升级被拒
    const dupUpgrade = catchDataError(() =>
      store.sendAuthCode({ visitorId: guest.id, provider: 'email', identifier: 'dup@example.com', purpose: 'upgrade' }),
    )
    expect(dupUpgrade.code).toBe('conflict')
    expect(dupUpgrade.reason).toBe('当前已是正式账号')

    // 另一个游客尝试用已占用的手机号升级 → conflict + 提示登录合并
    const guest2 = makeGuest()
    const conflictErr = catchDataError(() =>
      store.sendAuthCode({ visitorId: guest2.id, provider: 'phone', identifier: '13800138111', purpose: 'upgrade' }),
    )
    expect(conflictErr.code).toBe('conflict')
    expect(conflictErr.field).toBe('phone')
    expect(conflictErr.reason).toBe('该手机号已绑定其他账号，可直接登录并合并本机数据')
  })
})

describe('3. 登录已有账号无损合并游客资产（authenticateWithCode + guestVisitorId）', () => {
  it('信号冲突/超上限自动 collapse 保留历史，帖子/同感收藏去重与 likeCount 准确，评论/房间/搭子/拉黑归并且清理旧游客空壳', () => {
    const { store, advance, makeGuest, registerWithPhone } = makeEnv()

    // 已有正式账号 A（2 条进行中信号：coffee、meal）
    const accA = registerWithPhone('13800138222', { nickname: '老用户A' })
    const peer1 = makeGuest('好友1')
    const peer2 = makeGuest('好友2')
    const sharedPost = store.createPost(peer1.id, {
      text: '大家都喜欢的帖子',
      images: [],
      slice: 'coffee',
      cityId: CITY_ID,
    })
    const guestOnlyLikedPost = store.createPost(peer1.id, {
      text: '游客单独同感的帖子',
      images: [],
      slice: 'badminton',
      cityId: CITY_ID,
    })

    store.emitSignal(accA.id, {
      slice: 'coffee',
      lat: ORIGIN.lat,
      lng: ORIGIN.lng,
      placeLabel: 'A 的咖啡',
      note: 'A coffee',
      need: 1,
      ttlMinutes: 60,
    })
    store.emitSignal(accA.id, {
      slice: 'meal',
      lat: ORIGIN.lat,
      lng: ORIGIN.lng,
      placeLabel: 'A 的午饭',
      note: 'A meal',
      need: 1,
      ttlMinutes: 60,
    })
    store.setPostLike(accA.id, sharedPost.id, true)
    store.setPostFavorite(accA.id, sharedPost.id, true)

    // 游客 G：1 条已结束历史信号 + 3 条活跃信号（coffee 同切片冲突、fresh-air 新切片、basketball 超 3 条上限）
    const guest = makeGuest('游客G')
    const gSigHistory = store.emitSignal(guest.id, {
      slice: 'badminton',
      lat: ORIGIN.lat,
      lng: ORIGIN.lng,
      placeLabel: 'G 的历史',
      note: 'G old',
      need: 1,
      ttlMinutes: 30,
    })
    store.collapseSignal(guest.id, gSigHistory.id)
    advance(1000)
    const gSigCoffee = store.emitSignal(guest.id, {
      slice: 'coffee',
      lat: ORIGIN.lat,
      lng: ORIGIN.lng,
      placeLabel: 'G 的咖啡冲突',
      note: 'G coffee',
      need: 1,
      ttlMinutes: 60,
    })
    advance(1000)
    const gSigFresh = store.emitSignal(guest.id, {
      slice: 'fresh-air',
      lat: ORIGIN.lat,
      lng: ORIGIN.lng,
      placeLabel: 'G 的透气',
      note: 'G fresh',
      need: 1,
      ttlMinutes: 60,
    })
    advance(1000)
    const gSigBall = store.emitSignal(guest.id, {
      slice: 'basketball',
      lat: ORIGIN.lat,
      lng: ORIGIN.lng,
      placeLabel: 'G 的打球',
      note: 'G ball',
      need: 1,
      ttlMinutes: 60,
    })

    // 游客的帖子、同感/收藏（其中 sharedPost 与 A 重复！）、评论、房间、搭子
    const guestPost = store.createPost(guest.id, {
      text: '游客发的一篇帖子',
      images: [],
      slice: 'gaming',
      cityId: CITY_ID,
    })
    store.setPostLike(guest.id, sharedPost.id, true)
    store.setPostFavorite(guest.id, sharedPost.id, true)
    store.setPostLike(guest.id, guestOnlyLikedPost.id, true)
    expect(store.getPost(peer1.id, sharedPost.id)?.likeCount).toBe(2)

    const guestComment = store.createComment(guest.id, { postId: sharedPost.id, text: '游客评论' })

    // 游客和 peer2 建接头房间并互为搭子
    const resp2 = store.respond(peer2.id, gSigFresh.id)
    const room2 = store.accept(guest.id, resp2.id)
    store.sendMeetMessage(guest.id, room2.id, '你好')
    store.sendMeetMessage(peer2.id, room2.id, '你好呀')
    store.wishBuddy(guest.id, room2.id)
    store.wishBuddy(peer2.id, room2.id)

    // 用已有账号 A 的手机号登录并合并 guestVisitorId
    advance(AUTH_CODE_COOLDOWN_SECONDS * 1000)
    const sent = store.sendAuthCode({ provider: 'phone', identifier: '13800138222', purpose: 'login_or_register' })
    const result = store.authenticateWithCode({
      provider: 'phone',
      identifier: '13800138222',
      code: sent.demoCode!,
      guestVisitorId: guest.id,
      mergeGuestData: true,
    })

    expect(result.isNewAccount).toBe(false)
    expect(result.account.id).toBe(accA.id)
    expect(result.account.sliceId).toBe(accA.sliceId)
    expect(result.migratedFromVisitorId).toBe(guest.id)

    // 1. 信号归并：总计 2 + 4 = 6 条无丢失；进行中恰好 3 条（不超过 MAX_ACTIVE_SIGNALS 且无同切片冲突），其余游客冲突/超限活跃信号自动 collapse
    const allSignals = store.listMySignals(accA.id)
    expect(allSignals).toHaveLength(6)
    const activeSignals = allSignals.filter((s) => s.status === 'active')
    expect(activeSignals).toHaveLength(MAX_ACTIVE_SIGNALS)
    expect(new Set(activeSignals.map((s) => s.slice)).size).toBe(MAX_ACTIVE_SIGNALS)
    expect(allSignals.find((s) => s.id === gSigCoffee.id)?.status).toBe('collapsed')
    // gSigBall 创建时间晚于 gSigFresh（按 createdAt 降序合并，gSigBall 成为第 3 条活跃，gSigFresh 被 collapse；两者必为一 active 一 collapsed）
    const freshStatus = allSignals.find((s) => s.id === gSigFresh.id)?.status
    const ballStatus = allSignals.find((s) => s.id === gSigBall.id)?.status
    expect([freshStatus, ballStatus].sort()).toEqual(['active', 'collapsed'])

    // 2. 帖子迁移
    const migratedPost = store.getPost(accA.id, guestPost.id)
    expect(migratedPost?.author.id).toBe(accA.id)
    expect(migratedPost?.author.sliceId).toBe(accA.sliceId)

    // 3. 同感/收藏去重且 likeCount 精确回落为 1（不再重复计 A 和 G）
    expect(store.getPost(peer1.id, sharedPost.id)?.likeCount).toBe(1)
    expect(store.listMarkedPosts(accA.id, 'liked').map((p) => p.id).sort()).toEqual(
      [sharedPost.id, guestOnlyLikedPost.id].sort(),
    )
    expect(store.listMarkedPosts(accA.id, 'favorited').map((p) => p.id)).toEqual([sharedPost.id])

    // 4. 评论、房间消息、搭子迁移
    const comments = store.listComments(accA.id, sharedPost.id)
    expect(comments.threads.find((t) => t.comment.id === guestComment.id)?.comment.author.id).toBe(accA.id)
    expect(store.getMeetRoomSnapshot(accA.id, room2.id)?.messages).toHaveLength(2)
    expect(store.listBuddies(accA.id).map((b) => b.peer.id)).toEqual([peer2.id])

    // 5. 旧游客空壳已彻底清理
    expect(store.getVisitor(guest.id)).toBeNull()
    expect(store.getAccount(guest.id)).toBeNull()
  })

  it('mergeGuestData: false 不合并游客资产（已有号登录 & 新注册分支均保留游客独立）；未注册凭证无 18 岁确认被拒', () => {
    const { store, advance, makeGuest, registerWithPhone } = makeEnv()
    const accA = registerWithPhone('13800138223')
    const guest = makeGuest('保留游客')
    const guestPost = store.createPost(guest.id, { text: '不合并的帖子', images: [], slice: 'coffee', cityId: CITY_ID })

    advance(AUTH_CODE_COOLDOWN_SECONDS * 1000)
    const sent = store.sendAuthCode({ provider: 'phone', identifier: '13800138223', purpose: 'login_or_register' })
    const res = store.authenticateWithCode({
      provider: 'phone',
      identifier: '13800138223',
      code: sent.demoCode!,
      guestVisitorId: guest.id,
      mergeGuestData: false,
    })
    expect(res.account.id).toBe(accA.id)
    expect(res.migratedFromVisitorId).toBeNull()
    expect(store.getVisitor(guest.id)).not.toBeNull()

    // 新注册分支显式传 mergeGuestData: false：不原地升级游客，创建全新独立正式号，原游客与帖子保持原样
    const sentBrandNew = store.sendAuthCode({
      provider: 'phone',
      identifier: '13800138229',
      purpose: 'login_or_register',
    })
    const brandNew = store.authenticateWithCode({
      provider: 'phone',
      identifier: '13800138229',
      code: sentBrandNew.demoCode!,
      ageConfirmed: true,
      guestVisitorId: guest.id,
      mergeGuestData: false,
    })
    expect(brandNew.isNewAccount).toBe(true)
    expect(brandNew.account.id).not.toBe(guest.id)
    expect(brandNew.migratedFromVisitorId).toBeNull()
    expect(store.getVisitor(guest.id)).not.toBeNull()
    expect(store.getAccount(guest.id)?.isRegistered).toBe(false)
    expect(store.getPost(guest.id, guestPost.id)?.author.id).toBe(guest.id)

    // 新凭证未确认 18 岁被拒
    const sentNew = store.sendAuthCode({ provider: 'email', identifier: 'new@example.com', purpose: 'login_or_register' })
    const ageErr = catchDataError(() =>
      store.authenticateWithCode({
        provider: 'email',
        identifier: 'new@example.com',
        code: sentNew.demoCode!,
        ageConfirmed: false,
      }),
    )
    expect(ageErr.code).toBe('invalid_input')
    expect(ageErr.reason).toBe('请先确认年满 18 岁')
  })

  it('游客合并时正向与反向帖子/评论/信号自举报均被彻底清除（不计入 3 人自动隐藏）', () => {
    const { store, advance, makeGuest, registerWithPhone } = makeEnv()
    const accA = registerWithPhone('13800138231', { nickname: '正式号A' })
    const guest = makeGuest('游客G')
    const r1 = makeGuest('路人1')
    const r2 = makeGuest('路人2')
    const host = makeGuest('第三方楼主')
    const hostPost = store.createPost(host.id, { text: '第三方帖子', images: [], slice: 'coffee', cityId: CITY_ID })

    const postA = store.createPost(accA.id, { text: 'A 的帖子', images: [], slice: 'coffee', cityId: CITY_ID })
    const postG = store.createPost(guest.id, { text: 'G 的帖子', images: [], slice: 'coffee', cityId: CITY_ID })
    const commentA = store.createComment(accA.id, { postId: hostPost.id, text: 'A 写的评论' })
    const commentG = store.createComment(guest.id, { postId: hostPost.id, text: 'G 写的评论' })
    const sigA = store.emitSignal(accA.id, {
      slice: 'coffee',
      lat: ORIGIN.lat,
      lng: ORIGIN.lng,
      placeLabel: 'A 的点',
      note: 'A 信号',
      need: 1,
      ttlMinutes: 60,
    })
    const sigG = store.emitSignal(guest.id, {
      slice: 'meal',
      lat: ORIGIN.lat,
      lng: ORIGIN.lng,
      placeLabel: 'G 的点',
      note: 'G 信号',
      need: 1,
      ttlMinutes: 60,
    })

    // 正向举报（游客 G 举报正式号 A 的帖子/评论/信号）+ 反向举报（正式号 A 举报游客 G 的帖子/评论/信号）
    store.report(guest.id, { targetType: 'post', targetId: postA.id, reason: '正向举报帖' })
    store.report(guest.id, { targetType: 'comment', targetId: commentA.id, reason: '正向举报评' })
    store.report(guest.id, { targetType: 'signal', targetId: sigA.id, reason: '正向举报信' })
    store.report(accA.id, { targetType: 'post', targetId: postG.id, reason: '反向举报帖' })
    store.report(accA.id, { targetType: 'comment', targetId: commentG.id, reason: '反向举报评' })
    store.report(accA.id, { targetType: 'signal', targetId: sigG.id, reason: '反向举报信' })

    // 合并游客 G 到正式号 A
    advance(AUTH_CODE_COOLDOWN_SECONDS * 1000)
    const sent = store.sendAuthCode({ provider: 'phone', identifier: '13800138231', purpose: 'login_or_register' })
    store.authenticateWithCode({
      provider: 'phone',
      identifier: '13800138231',
      code: sent.demoCode!,
      guestVisitorId: guest.id,
      mergeGuestData: true,
    })

    // 合并后 A 本人可正常看到两篇帖子与两条评论（此前反向隐藏已清除）
    expect(store.getPost(accA.id, postA.id)).not.toBeNull()
    expect(store.getPost(accA.id, postG.id)).not.toBeNull()
    expect(store.listComments(accA.id, hostPost.id).total).toBe(2)

    // 仅 2 名第三方举报不应触发 3 人自动隐藏（证明正向与反向自举报已全部彻底清除）
    for (const reporter of [r1, r2]) {
      store.report(reporter.id, { targetType: 'post', targetId: postA.id, reason: '测试' })
      store.report(reporter.id, { targetType: 'post', targetId: postG.id, reason: '测试' })
      store.report(reporter.id, { targetType: 'comment', targetId: commentA.id, reason: '测试' })
      store.report(reporter.id, { targetType: 'comment', targetId: commentG.id, reason: '测试' })
      store.report(reporter.id, { targetType: 'signal', targetId: sigA.id, reason: '测试' })
      store.report(reporter.id, { targetType: 'signal', targetId: sigG.id, reason: '测试' })
    }
    const viewer = makeGuest('旁观者')
    expect(store.getPost(viewer.id, postA.id)).not.toBeNull()
    expect(store.getPost(viewer.id, postG.id)).not.toBeNull()
    expect(store.listComments(viewer.id, hostPost.id).total).toBe(2)
    expect(store.getSignal(viewer.id, sigA.id)?.status).toBe('active')
    expect(store.getSignal(viewer.id, sigG.id)?.status).toBe('active')
  })
})

describe('4. 绑定、两步换绑与解绑（含冲突回滚与票据过期）', () => {
  it('手机补绑邮箱 → 两步换绑手机（含冲突回滚、票据过期） → 双凭证解绑与单凭证拦截', () => {
    const { store, advance, makeGuest, registerWithPhone } = makeEnv()
    const acc = registerWithPhone('13800138300')
    const otherAcc = registerWithPhone('13800138399')
    const guest = makeGuest()

    // 游客不能绑定
    const guestBindErr = catchDataError(() =>
      store.sendAuthCode({ visitorId: guest.id, provider: 'email', identifier: 'g@example.com', purpose: 'bind' }),
    )
    expect(guestBindErr.code).toBe('forbidden')

    // 已有手机时再绑手机 → conflict
    const dupProviderErr = catchDataError(() =>
      store.sendAuthCode({ visitorId: acc.id, provider: 'phone', identifier: '13800138301', purpose: 'bind' }),
    )
    expect(dupProviderErr.code).toBe('conflict')
    expect(dupProviderErr.reason).toBe('已绑定该类型登录方式，请使用换绑')

    // 正常补绑邮箱
    const bindSend = store.sendAuthCode({
      visitorId: acc.id,
      provider: 'email',
      identifier: 'Alice@Example.com',
      purpose: 'bind',
    })
    const bound = store.bindIdentity(acc.id, {
      provider: 'email',
      identifier: 'alice@example.com',
      code: bindSend.demoCode!,
    })
    expect(bound.identities).toHaveLength(2)
    const phoneIdent = bound.identities.find((i) => i.provider === 'phone')!
    const emailIdent = bound.identities.find((i) => i.provider === 'email')!
    expect(emailIdent.maskedIdentifier).toBe('a***e@example.com')

    // 换绑第 1 步：验证原手机获取票据
    advance(AUTH_CODE_COOLDOWN_SECONDS * 1000)
    const oldSend = store.sendAuthCode({
      visitorId: acc.id,
      provider: 'phone',
      identityId: phoneIdent.id,
      purpose: 'rebind_verify_old',
    })
    const verified1 = store.verifyOldIdentityForRebind(acc.id, {
      identityId: phoneIdent.id,
      code: oldSend.demoCode!,
    })
    expect(verified1.rebindTicket).toBeTruthy()

    // 换绑第 2 步：若新号码已被 otherAcc 占用 → conflict，不伤原绑定
    const conflictNew = catchDataError(() =>
      store.rebindIdentity(acc.id, {
        identityId: phoneIdent.id,
        rebindTicket: verified1.rebindTicket,
        newIdentifier: '13800138399',
        code: '123456',
      }),
    )
    expect(conflictNew.code).toBe('conflict')
    expect(conflictNew.field).toBe('phone')
    expect(store.getAccount(acc.id)?.identities.find((i) => i.id === phoneIdent.id)?.maskedIdentifier).toBe('138****8300')
    expect(otherAcc.identities[0]?.maskedIdentifier).toBe('138****8399')

    // 推进满 10 分钟票据过期 → unauthorized
    advance(REBIND_TICKET_TTL_MS)
    const expiredTicketErr = catchDataError(() =>
      store.rebindIdentity(acc.id, {
        identityId: phoneIdent.id,
        rebindTicket: verified1.rebindTicket,
        newIdentifier: '13800138302',
        code: '123456',
      }),
    )
    expect(expiredTicketErr.code).toBe('unauthorized')
    expect(expiredTicketErr.reason).toBe('换绑验证已过期，请重新验证原账号')

    // 重新走完整两步换绑到 13800138302
    const oldSend2 = store.sendAuthCode({
      visitorId: acc.id,
      provider: 'phone',
      identityId: phoneIdent.id,
      purpose: 'rebind_verify_old',
    })
    const verified2 = store.verifyOldIdentityForRebind(acc.id, {
      identityId: phoneIdent.id,
      code: oldSend2.demoCode!,
    })
    const newSend = store.sendAuthCode({
      visitorId: acc.id,
      provider: 'phone',
      identifier: '13800138302',
      purpose: 'rebind_bind_new',
    })
    const rebound = store.rebindIdentity(acc.id, {
      identityId: phoneIdent.id,
      rebindTicket: verified2.rebindTicket,
      newIdentifier: '13800138302',
      code: newSend.demoCode!,
    })
    expect(rebound.identities.find((i) => i.provider === 'phone')?.maskedIdentifier).toBe('138****8302')
    expect(rebound.sliceId).toBe(acc.sliceId)

    // 原号码已释放：可重新注册新号
    const freedSend = store.sendAuthCode({ provider: 'phone', identifier: '13800138300', purpose: 'login_or_register' })
    const freedAuth = store.authenticateWithCode({
      provider: 'phone',
      identifier: '13800138300',
      code: freedSend.demoCode!,
      ageConfirmed: true,
    })
    expect(freedAuth.isNewAccount).toBe(true)
    expect(freedAuth.account.id).not.toBe(acc.id)

    // 双凭证时解绑邮箱成功
    advance(AUTH_CODE_COOLDOWN_SECONDS * 1000)
    const unbindSend = store.sendAuthCode({
      visitorId: acc.id,
      provider: 'email',
      identityId: emailIdent.id,
      purpose: 'unbind',
    })
    const unbound = store.unbindIdentity(acc.id, {
      identityId: emailIdent.id,
      code: unbindSend.demoCode!,
    })
    expect(unbound.identities).toHaveLength(1)
    expect(unbound.identities[0]?.provider).toBe('phone')

    // 仅剩单凭证：发送解绑验证码与直接调 unbindIdentity 均被 conflict 拦截
    const lastSendErr = catchDataError(() =>
      store.sendAuthCode({
        visitorId: acc.id,
        provider: 'phone',
        identityId: phoneIdent.id,
        purpose: 'unbind',
      }),
    )
    expect(lastSendErr.code).toBe('conflict')
    expect(lastSendErr.reason).toBe('至少保留一种登录方式，无法解绑')

    const lastUnbindErr = catchDataError(() =>
      store.unbindIdentity(acc.id, { identityId: phoneIdent.id, code: '123456' }),
    )
    expect(lastUnbindErr.code).toBe('conflict')
    expect(lastUnbindErr.reason).toBe('至少保留一种登录方式，无法解绑')
  })
})

describe('5. 资料更新（头像白名单、简介校验、昵称 30 天 2 次）与引力号不可改铁律', () => {
  it('头像白名单、简介 80 字与敏感词、引力号不可改铁律', () => {
    const { store, registerWithPhone } = makeEnv()
    const acc = registerWithPhone('13800138400', { nickname: '资料用户' })

    // 合法头像：idb:avatar-*、/api/avatars/<uuid>、null
    const idbAvatar = `idb:avatar-${newId()}`
    const u1 = store.updateProfile(acc.id, { avatarUrl: idbAvatar })
    expect(u1.avatarUrl).toBe(idbAvatar)

    const apiAvatar = `/api/avatars/${newId()}`
    const u2 = store.updateProfile(acc.id, { avatarUrl: apiAvatar })
    expect(u2.avatarUrl).toBe(apiAvatar)

    const u3 = store.updateProfile(acc.id, { avatarUrl: null })
    expect(u3.avatarUrl).toBeNull()

    // 非法头像被拒
    for (const badAvatar of [
      'https://evil.example.com/a.png',
      'http://localhost/avatar.jpg',
      'data:image/png;base64,iVBORw0KGgo=',
      'javascript:alert(1)',
      'idb:post-image-123',
      '/api/post-images/3f2b8c1e-5d4a-4b6c-8a9d-0e1f2a3b4c5d',
      '../etc/passwd',
    ]) {
      const err = catchDataError(() => store.updateProfile(acc.id, { avatarUrl: badAvatar }))
      expect(err.code, badAvatar).toBe('invalid_input')
      expect(err.field, badAvatar).toBe('avatar')
      expect(err.reason, badAvatar).toBe('头像地址无效，请重新上传')
    }

    // 简介：80 字恰好通过（换行折叠为空格），81 字与敏感词被拒
    const bio80 = '文'.repeat(BIO_MAX)
    expect(store.updateProfile(acc.id, { bio: `  ${bio80}  ` }).bio).toBe(bio80)
    expect(store.updateProfile(acc.id, { bio: '第一行\n\n第二行' }).bio).toBe('第一行 第二行')

    const bioOver = catchDataError(() => store.updateProfile(acc.id, { bio: '文'.repeat(BIO_MAX + 1) }))
    expect([bioOver.code, bioOver.field, bioOver.reason]).toEqual(['invalid_input', 'bio', '简介不能超过 80 字'])

    const bioSensitive = catchDataError(() => store.updateProfile(acc.id, { bio: '一起去赌博' }))
    expect([bioSensitive.code, bioSensitive.field, bioSensitive.reason]).toEqual([
      'invalid_input',
      'bio',
      '简介包含敏感词「赌博」，请修改后重试',
    ])

    // 引力号不可改铁律：传入任何不同于当前的 sliceId 必抛 forbidden
    const sliceErr = catchDataError(() =>
      store.updateProfile(acc.id, { sliceId: 'GS99887766' } as unknown as { name?: string }),
    )
    expect(sliceErr.code).toBe('forbidden')
    expect(sliceErr.field).toBe('sliceId')
    expect(sliceErr.reason).toBe('引力号一经生成永久不可修改')
    expect(store.getAccount(acc.id)?.sliceId).toBe(acc.sliceId)
  })

  it('正式账号昵称 30 天最多改 2 次（推进满 30 天恢复），同名不耗配额，updateVisitorName 同步受限', () => {
    const { store, advance, registerWithPhone } = makeEnv()
    const acc = registerWithPhone('13800138401', { nickname: '最初昵称' })

    // 传同名不消耗次数
    const same = store.updateProfile(acc.id, { name: '最初昵称' })
    expect(same.nicknameQuota.remaining).toBe(2)

    // 第 1 次改名
    const c1 = store.updateProfile(acc.id, { name: '一改昵称' })
    expect(c1.nicknameQuota.remaining).toBe(1)
    expect(c1.nicknameQuota.nextAvailableAt).toBeNull()

    // 10 天后第 2 次改名（通过 updateVisitorName 验证同步受限）
    advance(10 * 24 * 60 * 60 * 1000)
    store.updateVisitorName(acc.id, '二改昵称')
    const after2 = store.getAccount(acc.id)!
    expect(after2.nicknameQuota.remaining).toBe(0)
    expect(after2.nicknameQuota.nextAvailableAt).not.toBeNull()

    // 第 3 次改名被限频拦截（updateProfile 和 updateVisitorName 都拦）
    const err3 = catchDataError(() => store.updateProfile(acc.id, { name: '三改昵称' }))
    expect([err3.code, err3.field, err3.reason]).toEqual([
      'rate_limited',
      'name',
      '昵称 30 天内最多修改 2 次，请稍后再试',
    ])
    const err3b = catchDataError(() => store.updateVisitorName(acc.id, '三改代号'))
    expect(err3b.code).toBe('rate_limited')

    // 再推进 20 天（距离第 1 次改名满 30 天），释放 1 次配额
    advance(NICKNAME_CHANGE_WINDOW_MS - 10 * 24 * 60 * 60 * 1000)
    const recovered = store.updateProfile(acc.id, { name: '满月新名' })
    expect(recovered.name).toBe('满月新名')
    expect(recovered.nicknameQuota.remaining).toBe(0)
  })
})

describe('6. 管理员预留靓号入口与 site 适配器降级兼容', () => {
  it('checkSliceIdAvailability 与 adminAssignSliceId 可分配预留靓号并拦截重复占用', () => {
    const { store, registerWithPhone } = makeEnv()
    const acc1 = registerWithPhone('13800138501')
    const acc2 = registerWithPhone('13800138502')

    // 预留号检验：未占用时 available 与 reserved 正交，均为 true
    const checkReserved = store.checkSliceIdAvailability('gs88888888')
    expect(checkReserved).toMatchObject({
      valid: true,
      normalized: 'GS88888888',
      reserved: true,
      reservedReason: 'repeating',
      reservedLabel: '连同豹子预留号',
      available: true,
    })

    // 普通可用号检验
    const checkNormal = store.checkSliceIdAvailability('XL29471835')
    expect(checkNormal).toMatchObject({ valid: true, reserved: false, available: true })

    // 管理员给 acc1 分配预留靓号 GS88888888
    const oldSlice = acc1.sliceId!
    const assigned1 = store.adminAssignSliceId({ targetVisitorId: acc1.id, sliceId: 'gs88888888' })
    expect(assigned1.sliceId).toBe('GS88888888')
    // 被占用后 available 变为 false
    expect(store.checkSliceIdAvailability('GS88888888')).toMatchObject({
      valid: true,
      reserved: true,
      available: false,
    })
    // 原来的随机号被释放为可用
    expect(store.checkSliceIdAvailability(oldSlice).available).toBe(true)

    // 管理员给 acc2 分配已被 acc1 占用的 GS88888888 → conflict
    const dupErr = catchDataError(() =>
      store.adminAssignSliceId({ targetVisitorId: acc2.id, sliceId: 'GS88888888' }),
    )
    expect([dupErr.code, dupErr.field, dupErr.reason]).toEqual(['conflict', 'sliceId', '该引力号已被占用'])

    // 给 acc2 分配另一个预留靓号 XL00000001 成功
    const assigned2 = store.adminAssignSliceId({ targetVisitorId: acc2.id, sliceId: 'XL00000001' })
    expect(assigned2.sliceId).toBe('XL00000001')

    // 非法格式抛 invalid_input
    const badFormat = catchDataError(() =>
      store.adminAssignSliceId({ targetVisitorId: acc2.id, sliceId: 'ZZ12345678' }),
    )
    expect([badFormat.code, badFormat.field]).toEqual(['invalid_input', 'sliceId'])
  })

  it('site 适配器：getAccount 降级 guest、checkSliceIdAvailability 本地校验、adminAssignSliceId 抛 forbidden、其余写方法抛 not_implemented', async () => {
    const h = createSiteHarness({ application: application as SiteApplication })
    const identity = h.newIdentity()
    h.identities.set(identity.id, identity)
    const siteApi = createSiteApi({
      getKey: () => identity.key,
      getVisitorId: () => identity.id,
      demo: createLocalApi(createMemoryStore({ now: h.now })),
      fetch: handlerFetch(h.handler),
    })

    const v = await siteApi.ensureVisitor({ id: identity.id, ageConfirmedAt: new Date(h.now()).toISOString() })
    const acc = await siteApi.getAccount(v.id)
    expect(acc).toMatchObject({
      id: v.id,
      isRegistered: false,
      status: 'guest',
      sliceId: null,
      identities: [],
    })

    const checkRes = await siteApi.checkSliceIdAvailability('GS88888888')
    expect(checkRes).toMatchObject({
      valid: true,
      normalized: 'GS88888888',
      reserved: true,
      reservedLabel: '连同豹子预留号',
      available: true,
    })

    // site 适配器 updateProfile：仅改代号降级走 updateVisitorName 成功；空 patch 返回当前视图；改简介/头像抛 not_implemented；改 sliceId 抛 forbidden
    const renamedSite = await siteApi.updateProfile(v.id, { name: '站点改代号' })
    expect(renamedSite.name).toBe('站点改代号')
    expect(renamedSite.isRegistered).toBe(false)
    const noopSite = await siteApi.updateProfile(v.id, {})
    expect(noopSite.name).toBe('站点改代号')
    const bioErr = await catchAsyncDataError(siteApi.updateProfile(v.id, { bio: 'hello' }))
    expect(bioErr.code).toBe('not_implemented')
    const sliceErr = await catchAsyncDataError(
      siteApi.updateProfile(v.id, { sliceId: 'GS88888888' } as unknown as { name?: string }),
    )
    expect([sliceErr.code, sliceErr.field]).toEqual(['forbidden', 'sliceId'])

    const adminErr = await catchAsyncDataError(
      siteApi.adminAssignSliceId({ targetVisitorId: v.id, sliceId: 'GS88888888' }),
    )
    expect([adminErr.code, adminErr.reason]).toEqual(['forbidden', '无管理员权限'])

    for (const call of [
      () => siteApi.sendAuthCode({ provider: 'phone', identifier: '13800138000', purpose: 'login_or_register' }),
      () => siteApi.authenticateWithCode({ provider: 'phone', identifier: '13800138000', code: '123456', ageConfirmed: true }),
      () => siteApi.upgradeGuestAccount(v.id, { provider: 'phone', identifier: '13800138000', code: '123456' }),
      () => siteApi.bindIdentity(v.id, { provider: 'email', identifier: 'a@b.com', code: '123456' }),
      () => siteApi.verifyOldIdentityForRebind(v.id, { identityId: 'i1', code: '123456' }),
      () => siteApi.rebindIdentity(v.id, { identityId: 'i1', rebindTicket: 't1', newIdentifier: 'a@b.com', code: '123456' }),
      () => siteApi.unbindIdentity(v.id, { identityId: 'i1', code: '123456' }),
      () => siteApi.requestAccountDeletion(v.id, { identityId: 'i1', code: '123456' }),
      () => siteApi.cancelAccountDeletion(v.id),
    ]) {
      const err = await catchAsyncDataError(call())
      expect(err.code).toBe('not_implemented')
    }
  })
})

describe('7. 7 天注销冷静期、撤销/重登恢复与到期彻底清理', () => {
  it('申请注销自动收起进行中信号 → 撤销恢复 → 再注销重登恢复 → 满 7 天彻底清理并释放凭证', () => {
    const { store, advance, makeGuest, registerWithPhone } = makeEnv()
    const acc = registerWithPhone('13800138600', { nickname: '待注销用户' })
    const peer = makeGuest('搭子伙伴')
    const phoneIdent = acc.identities[0]!

    // 准备进行中信号、房间、搭子、帖子、评论
    const liveSig = store.emitSignal(acc.id, {
      slice: 'coffee',
      lat: ORIGIN.lat,
      lng: ORIGIN.lng,
      placeLabel: '咖啡店',
      note: '马上收起',
      need: 1,
      ttlMinutes: 120,
    })
    const resp = store.respond(peer.id, liveSig.id)
    const room = store.accept(acc.id, resp.id)
    store.sendMeetMessage(acc.id, room.id, '你好')
    store.sendMeetMessage(peer.id, room.id, '收到')
    store.wishBuddy(acc.id, room.id)
    store.wishBuddy(peer.id, room.id)
    const myPost = store.createPost(acc.id, { text: '我的帖子', images: [], slice: 'coffee', cityId: CITY_ID })
    const peerPost = store.createPost(peer.id, { text: '别人帖子', images: [], slice: 'coffee', cityId: CITY_ID })
    store.createComment(acc.id, { postId: peerPost.id, text: '我的评论' })

    // 申请注销
    advance(AUTH_CODE_COOLDOWN_SECONDS * 1000)
    const delSend1 = store.sendAuthCode({
      visitorId: acc.id,
      provider: 'phone',
      identityId: phoneIdent.id,
      purpose: 'delete_account',
    })
    const pending = store.requestAccountDeletion(acc.id, {
      identityId: phoneIdent.id,
      code: delSend1.demoCode!,
      reason: '暂时不用了',
    })
    expect(pending.status).toBe('pending_deletion')
    expect(pending.deletionRequestedAt).not.toBeNull()
    expect(pending.deletionScheduledAt).not.toBeNull()
    // 原进行中信号立即被 collapse
    expect(store.getSignal(acc.id, liveSig.id)?.status).toBe('collapsed')

    // 冷静期内拦截 emitSignal、updateProfile、updateVisitorName（均抛 forbidden）
    expect(
      catchDataError(() =>
        store.emitSignal(acc.id, {
          slice: 'meal',
          lat: ORIGIN.lat,
          lng: ORIGIN.lng,
          placeLabel: '餐厅',
          note: '冷静期发信号',
          need: 1,
          ttlMinutes: 30,
        }),
      ).code,
    ).toBe('forbidden')
    expect(catchDataError(() => store.updateProfile(acc.id, { bio: '冷静期改简介' })).code).toBe('forbidden')
    expect(catchDataError(() => store.updateVisitorName(acc.id, '冷静期改代号')).code).toBe('forbidden')

    // 冷静期内手动撤销恢复 active
    const cancelled = store.cancelAccountDeletion(acc.id)
    expect(cancelled.status).toBe('active')
    expect(cancelled.deletionRequestedAt).toBeNull()
    expect(cancelled.deletionScheduledAt).toBeNull()

    // 再次申请注销，冷静期内重新验证码登录自动恢复 active（restoredFromDeletion: true）
    advance(AUTH_CODE_COOLDOWN_SECONDS * 1000)
    const delSend2 = store.sendAuthCode({
      visitorId: acc.id,
      provider: 'phone',
      identityId: phoneIdent.id,
      purpose: 'delete_account',
    })
    store.requestAccountDeletion(acc.id, { identityId: phoneIdent.id, code: delSend2.demoCode! })
    advance(2 * 24 * 60 * 60 * 1000) // 第 2 天
    const loginSend = store.sendAuthCode({ provider: 'phone', identifier: '13800138600', purpose: 'login_or_register' })
    const restored = store.authenticateWithCode({
      provider: 'phone',
      identifier: '13800138600',
      code: loginSend.demoCode!,
    })
    expect(restored.restoredFromDeletion).toBe(true)
    expect(restored.account.status).toBe('active')
    expect(restored.account.id).toBe(acc.id)

    // 第三次申请注销并推进满 7 天
    advance(AUTH_CODE_COOLDOWN_SECONDS * 1000)
    const delSend3 = store.sendAuthCode({
      visitorId: acc.id,
      provider: 'phone',
      identityId: phoneIdent.id,
      purpose: 'delete_account',
    })
    store.requestAccountDeletion(acc.id, { identityId: phoneIdent.id, code: delSend3.demoCode! })
    advance(ACCOUNT_DELETION_COOLING_MS)

    // 惰性彻底清理
    expect(store.getAccount(acc.id)).toBeNull()
    expect(store.getVisitor(acc.id)).toBeNull()
    expect(store.getPost(peer.id, myPost.id)).toBeNull()
    expect(store.listComments(peer.id, peerPost.id).total).toBe(0)
    expect(store.listBuddies(peer.id)).toEqual([])
    expect(store.getMeetRoomById(peer.id, room.id)).toBeNull()

    // 手机号已释放，可重新注册全新账号（全新 visitorId 与 sliceId）
    const freshSend = store.sendAuthCode({ provider: 'phone', identifier: '13800138600', purpose: 'login_or_register' })
    const freshAuth = store.authenticateWithCode({
      provider: 'phone',
      identifier: '13800138600',
      code: freshSend.demoCode!,
      ageConfirmed: true,
    })
    expect(freshAuth.isNewAccount).toBe(true)
    expect(freshAuth.account.id).not.toBe(acc.id)
    expect(freshAuth.account.sliceId).toMatch(SLICE_ID_PATTERN)
  })
})

describe('8. 账号导出/恢复（exportLocalAccounts / restoreLocalAccounts）与 store.prune 保护', () => {
  it('exportAccounts / importAccounts 往返一致、脏记录过滤、JSON 零明文敏感信息、store.prune 不误伤正式账号', () => {
    const { store: s1, registerWithPhone } = makeEnv()
    const acc = registerWithPhone('13800138777', { nickname: '持久用户' })
    const bindSend = s1.sendAuthCode({
      visitorId: acc.id,
      provider: 'email',
      identifier: 'persist@example.com',
      purpose: 'bind',
    })
    s1.bindIdentity(acc.id, { provider: 'email', identifier: 'persist@example.com', code: bindSend.demoCode! })
    const avatarUrl = `idb:avatar-${newId()}`
    s1.updateProfile(acc.id, { name: '持久改名一次', bio: '喜欢咖啡和散步', avatarUrl })

    const exported = s1.exportAccounts()
    expect(exported).toHaveLength(1)

    // JSON 零明文手机号/邮箱/坐标/验证码
    const serialized = JSON.stringify(exported)
    expect(serialized).not.toContain('13800138777')
    expect(serialized).not.toContain('persist@example.com')
    expect(serialized).not.toMatch(/"(lat|lng|latitude|longitude|coordinates|demoCode|code|phone|email)":/)

    // 混入多条脏记录导入新 store：脏记录全被丢弃，合法记录完整还原
    const { store: s2 } = makeEnv()
    const dirty: unknown[] = [
      null,
      'broken',
      { ...exported[0]!, id: 'demo-fake' }, // demo 前缀
      { ...exported[0]!, id: newId(), sliceId: 'BAD123' }, // 非法 sliceId
      { ...exported[0]!, id: newId(), avatarUrl: 'https://evil.com/x.png' }, // 非白名单头像
      {
        ...exported[0]!,
        id: newId(),
        sliceId: 'XL29471835',
        identities: [{ ...exported[0]!.identities[0]!, maskedIdentifier: '13800138777' }], // 未脱敏手机
      },
      {
        ...exported[0]!,
        id: newId(),
        sliceId: 'XL29471836',
        identities: [{ ...exported[0]!.identities[0]!, identifierHash: 'not-a-sha256' }], // 非法哈希
      },
      {
        ...exported[0]!,
        id: newId(),
        sliceId: 'XL29471837',
        status: 'pending_deletion',
        deletionRequestedAt: new Date(T0 - 10 * 24 * 60 * 60 * 1000).toISOString(),
        deletionScheduledAt: new Date(T0 - 1000).toISOString(), // 已过注销结算时刻
      },
      exported[0]!,
    ]

    const count = s2.importAccounts(dirty as StoredAccountRecord[])
    expect(count).toBe(1)

    const restored = s2.getAccount(acc.id)!
    expect(restored.isRegistered).toBe(true)
    expect(restored.sliceId).toBe(acc.sliceId)
    expect(restored.name).toBe('持久改名一次')
    expect(restored.bio).toBe('喜欢咖啡和散步')
    expect(restored.avatarUrl).toBe(avatarUrl)
    expect(restored.identities).toHaveLength(2)
    expect(restored.nicknameQuota.remaining).toBe(1)

    // store.prune 清理演示访客时绝不误删正式账号
    const demoVisitor = s2.ensureVisitor({ id: 'demo-prune-target', name: '演示人' })
    s2.seed({
      visitors: [{ id: 'demo-seed-v', name: '演示种子人', avatarSeed: 'abcd1234', isDemo: true }],
    })
    s2.prune({ visitorIds: [acc.id, demoVisitor.id, 'demo-seed-v'] })
    expect(s2.getVisitor('demo-seed-v')).toBeNull()
    expect(s2.getAccount(acc.id)?.sliceId).toBe(acc.sliceId)
    expect(s2.getVisitor(acc.id)?.name).toBe('持久改名一次')
  })

  it('全局 exportLocalAccounts / restoreLocalAccounts 非数组兜底返回 0，合法记录正常往返', () => {
    expect(restoreLocalAccounts('not-an-array')).toBe(0)
    expect(restoreLocalAccounts(null)).toBe(0)

    const guest = globalStore.ensureVisitor({
      id: newId(),
      ageConfirmedAt: new Date().toISOString(),
    })
    const phone = `139${String(Math.floor(1000_0000 + Math.random() * 8999_9999))}`
    const sent = globalStore.sendAuthCode({
      visitorId: guest.id,
      provider: 'phone',
      identifier: phone,
      purpose: 'upgrade',
    })
    const acc = globalStore.upgradeGuestAccount(guest.id, {
      provider: 'phone',
      identifier: phone,
      code: sent.demoCode!,
    })
    const exported = exportLocalAccounts()
    const found = exported.find((item) => item.id === acc.id)
    expect(found).toBeDefined()
    expect(found?.sliceId).toBe(acc.sliceId)
    expect(restoreLocalAccounts([found!])).toBe(1)

    // 清理全局 store，避免污染其他单测（保留未注册态以外不留多余账号）
    const delSend = globalStore.sendAuthCode({
      visitorId: acc.id,
      provider: 'phone',
      identityId: acc.identities[0]!.id,
      purpose: 'delete_account',
    })
    globalStore.requestAccountDeletion(acc.id, {
      identityId: acc.identities[0]!.id,
      code: delSend.demoCode!,
    })
    globalStore.cancelAccountDeletion(acc.id)
    expect(newVisitorKey()).toMatch(/^[A-Za-z0-9_-]{43}$/)
  })
})
