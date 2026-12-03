/**
 * V1.3-3 账号密码契约单测（docs/data/v1.3-3-auth-guest-slices.md §1，替代 V1.1-6b 的二次验证码密码登录）：
 * ① 引力号 + 密码一步直登 loginWithPassword：120 分钟窗口指数退避锁（5/8/10 次 → 5/15/30 分钟）、
 *    不存在 / 未设密码 / 错密码同一 reason（防枚举）、成功后零 PII 安全通知、游客合并与冷静期恢复；
 * ② 已登录 setPassword：首次设置走 set_password；已设过走三步改密（旧密码 → 新密码 → change_password 验证码），
 *    旧密码错误精准 field=oldPassword 且不消耗验证码、新旧相同被拒、旧密码 15 分钟 5 次锁；
 * ③ 忘记密码 sendAuthCode(reset_password) + resetPassword：引力号 / 邮箱 / 手机三种入口、统一中立回包（防存在性枚举）、
 *    验证码错误统一 401 field=code、通过后才校验「不能与引力号相同」与冷静期、成功后旧密码失效并发安全通知；
 * ④ 生命周期与持久化（彻底注销后哈希清除、导入导出）与红线（零明文 / 零哈希 / 零手机号外泄）。
 */
import { describe, expect, it } from 'vitest'

import {
  ACCOUNT_DELETION_COOLING_MS,
  AUTH_CODE_COOLDOWN_SECONDS,
  DataError,
  PASSWORD_LOGIN_BACKOFF_WINDOW_MS,
  PASSWORD_LOGIN_LOCK_MS,
  PASSWORD_LOGIN_MAX_FAILURES,
  createLocalApi,
  createMemoryStore,
  type AccountView,
  type DataStore,
  type MemoryStoreAccounts,
  type MemoryStoreNotifications,
  type MemoryStorePrune,
  type StoredAccountRecord,
} from '@/data'

const T0 = Date.UTC(2026, 11, 2, 6, 0, 0)
const MIN = 60_000
const PW = 'Gravity2026'
const PW2 = 'Another2027x'
const PW3 = 'Third2028yz'
const WRONG = '引力号或密码错误'
const lockReason = (mins: number) => `密码错误次数过多，请 ${mins} 分钟后再试，或使用验证码登录 / 找回密码`
const LOGIN_NOTICE = '账号已通过引力号和密码登录，如非本人操作请及时修改密码'
const SET_NOTICE = '你已设置登录密码，后续可使用引力号和密码登录'
const CHANGE_NOTICE = '你的登录密码已修改，其他设备已退出登录'
const RESET_NOTICE = '你的登录密码已通过找回密码重置，全部设备已退出，请重新登录'
const NEUTRAL_TARGET = '已绑定邮箱或手机号'

type FullStore = DataStore & MemoryStorePrune & MemoryStoreAccounts & MemoryStoreNotifications

function makeEnv() {
  let t = T0
  const store = createMemoryStore({ now: () => t }) as FullStore
  const advance = (ms: number) => {
    t += ms
  }
  const cool = () => advance(AUTH_CODE_COOLDOWN_SECONDS * 1000)
  const isoNow = () => new Date(t).toISOString()
  const makeGuest = (name?: string) => store.ensureVisitor({ name, ageConfirmedAt: isoNow() })

  function register(phone: string): AccountView {
    const guest = makeGuest()
    const sent = store.sendAuthCode({ visitorId: guest.id, provider: 'phone', identifier: phone, purpose: 'upgrade' })
    return store.upgradeGuestAccount(guest.id, { provider: 'phone', identifier: phone, code: sent.demoCode! })
  }

  /** 发验证码（按是否已设密码自动选 set_password / change_password），返回 demoCode */
  function sendPwCode(acc: AccountView, purpose: 'set_password' | 'change_password', identityId = acc.identities[0]!.id) {
    cool()
    return store.sendAuthCode({
      visitorId: acc.id,
      provider: acc.identities.find((i) => i.id === identityId)!.provider,
      identityId,
      purpose,
    }).demoCode!
  }

  /** 首次设置密码 */
  function setPw(acc: AccountView, password = PW): AccountView {
    const identityId = acc.identities[0]!.id
    return store.setPassword(acc.id, { identityId, code: sendPwCode(acc, 'set_password'), password })
  }

  function registerWithPassword(phone: string, password = PW) {
    const acc = setPw(register(phone), password)
    return { acc, sliceId: acc.sliceId!, identityId: acc.identities[0]!.id }
  }

  const systemTexts = (visitorId: string) =>
    store
      .listNotifications(visitorId, 'system')
      .items.filter((n) => n.kind === 'system')
      .map((n) => JSON.stringify(n))

  return { store, advance, cool, isoNow, makeGuest, register, sendPwCode, setPw, registerWithPassword, systemTexts, now: () => t }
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

describe('0. 契约常量', () => {
  it('失败上限 5、改密旧密码锁 15 分钟、直登退避统计窗口 120 分钟', () => {
    expect(PASSWORD_LOGIN_MAX_FAILURES).toBe(5)
    expect(PASSWORD_LOGIN_LOCK_MS).toBe(15 * MIN)
    // 窗口须 > 第 5→10 次累计锁定 45m + 第 10 次锁定 30m，30 分钟档才串行可达（code-v1.3-3 High）
    expect(PASSWORD_LOGIN_BACKOFF_WINDOW_MS).toBe(120 * MIN)
  })
})

describe('1. loginWithPassword 一步直登', () => {
  it('成功返回 AuthenticateResult（非新号）、清零失败计数、写一条零 PII 安全通知', () => {
    const { store, registerWithPassword, systemTexts } = makeEnv()
    const a = registerWithPassword('13800139001')
    const before = systemTexts(a.acc.id).length
    const res = store.loginWithPassword({ sliceId: a.sliceId.toLowerCase(), password: PW })
    expect(res.account.id).toBe(a.acc.id)
    expect(res.isNewAccount).toBe(false)
    const notes = systemTexts(a.acc.id)
    expect(notes).toHaveLength(before + 1)
    expect(notes.some((n) => n.includes(LOGIN_NOTICE))).toBe(true)
    // 零 PII：通知里没有手机号、引力号以外的凭证、IP / UA
    for (const n of notes) {
      expect(n).not.toContain('13800139001')
      expect(n).not.toMatch(/ip|userAgent|ua"/i)
    }
  })

  it('不存在 / 未设密码 / 错误密码：同一 code、reason、field（防枚举）', () => {
    const { store, register, registerWithPassword } = makeEnv()
    const a = registerWithPassword('13800139002')
    const noPw = register('13800139003')
    const errs = [
      catchDataError(() => store.loginWithPassword({ sliceId: 'GS00000001', password: PW })),
      catchDataError(() => store.loginWithPassword({ sliceId: noPw.sliceId!, password: PW })),
      catchDataError(() => store.loginWithPassword({ sliceId: a.sliceId, password: PW2 })),
    ]
    for (const e of errs) expect([e.code, e.reason, e.field]).toEqual(['unauthorized', WRONG, 'password'])
  })

  it('引力号格式错 → invalid_input field=sliceId，且不计入失败次数', () => {
    const { store, registerWithPassword } = makeEnv()
    const a = registerWithPassword('13800139004')
    for (let i = 0; i < 12; i += 1) {
      const e = catchDataError(() => store.loginWithPassword({ sliceId: 'not-an-id', password: PW }))
      expect([e.code, e.field]).toEqual(['invalid_input', 'sliceId'])
    }
    expect(store.loginWithPassword({ sliceId: a.sliceId, password: PW }).account.id).toBe(a.acc.id)
  })

  it('指数退避（自最近一次失败起算）：第 5–7 次锁 5 分钟、第 8–9 次锁 15 分钟、第 10 次起锁 30 分钟；锁定期内正确密码也拒；滑出 120 分钟窗口后解锁', () => {
    const { store, registerWithPassword, advance } = makeEnv()
    const a = registerWithPassword('13800139005')
    const wrong = () => catchDataError(() => store.loginWithPassword({ sliceId: a.sliceId, password: 'Wrong1234' }))
    const lockedWith = (mins: number) => {
      const e = catchDataError(() => store.loginWithPassword({ sliceId: a.sliceId, password: PW }))
      expect([e.code, e.reason, e.field]).toEqual(['rate_limited', lockReason(mins), 'password'])
    }

    for (let i = 0; i < 5; i += 1) expect(wrong().code).toBe('unauthorized') // t=0：第 1–5 次
    lockedWith(5)
    advance(5 * MIN)
    expect(wrong().code).toBe('unauthorized') // t=5：第 6 次
    lockedWith(5)
    advance(5 * MIN)
    expect(wrong().code).toBe('unauthorized') // t=10：第 7 次
    lockedWith(5)
    advance(5 * MIN)
    expect(wrong().code).toBe('unauthorized') // t=15：第 8 次 → 15 分钟
    lockedWith(15)
    advance(14 * MIN)
    lockedWith(1) // 剩余不足 1 分钟按 1 分钟提示
    advance(1 * MIN)
    // t=30：旧 30 分钟窗口下前 5 次会滑出而降档；120 分钟窗口内仍累计 8 次 → 第 9 次照样锁 15 分钟
    expect(wrong().code).toBe('unauthorized') // 第 9 次
    lockedWith(15)
    advance(15 * MIN)
    expect(wrong().code).toBe('unauthorized') // t=45：第 10 次 → 30 分钟
    lockedWith(30)
    advance(30 * MIN)
    expect(wrong().code).toBe('unauthorized') // t=75：第 11 次仍 30 分钟
    lockedWith(30)
    // 最近一次失败起 120 分钟后全部滑出窗口 → 解锁，正确密码登录成功并清零
    advance(PASSWORD_LOGIN_BACKOFF_WINDOW_MS)
    expect(store.loginWithPassword({ sliceId: a.sliceId, password: PW }).account.id).toBe(a.acc.id)
    for (let i = 0; i < 4; i += 1) expect(wrong().code).toBe('unauthorized')
    expect(store.loginWithPassword({ sliceId: a.sliceId, password: PW }).account.id).toBe(a.acc.id)
  })

  it('不存在的引力号同样计次并锁定（攻击者无法据锁与否判断存在性）', () => {
    const { store } = makeEnv()
    for (let i = 0; i < 5; i += 1) catchDataError(() => store.loginWithPassword({ sliceId: 'GS00000002', password: 'Wrong1234' }))
    const e = catchDataError(() => store.loginWithPassword({ sliceId: 'GS00000002', password: 'Wrong1234' }))
    expect([e.code, e.reason]).toEqual(['rate_limited', lockReason(5)])
  })

  it('游客合并（migratedFromVisitorId）与 mergeGuestData=false', () => {
    const { store, registerWithPassword, makeGuest } = makeEnv()
    const a = registerWithPassword('13800139007')
    const g1 = makeGuest('游客一')
    const merged = store.loginWithPassword({ sliceId: a.sliceId, password: PW, guestVisitorId: g1.id, mergeGuestData: true })
    expect(merged.account.id).toBe(a.acc.id)
    expect(merged.migratedFromVisitorId).toBe(g1.id)
    expect(store.getVisitor(g1.id)).toBeNull()

    const g2 = makeGuest('游客二')
    const kept = store.loginWithPassword({ sliceId: a.sliceId, password: PW, guestVisitorId: g2.id, mergeGuestData: false })
    expect(kept.migratedFromVisitorId ?? null).toBeNull()
    expect(store.getVisitor(g2.id)).not.toBeNull()
  })

  it('冷静期账号密码登录自动恢复（restoredFromDeletion）', () => {
    const { store, registerWithPassword, cool } = makeEnv()
    const a = registerWithPassword('13800139008')
    cool()
    const del = store.sendAuthCode({ visitorId: a.acc.id, provider: 'phone', identityId: a.identityId, purpose: 'delete_account' })
    store.requestAccountDeletion(a.acc.id, { identityId: a.identityId, code: del.demoCode! })
    const res = store.loginWithPassword({ sliceId: a.sliceId, password: PW })
    expect(res.restoredFromDeletion).toBe(true)
    expect(store.getAccount(a.acc.id)?.status).toBe('active')
  })
})

describe('2. setPassword：首次设置与三步改密', () => {
  it('游客 forbidden；发 set_password / change_password 码也要求正式账号', () => {
    const { store, makeGuest } = makeEnv()
    const guest = makeGuest()
    const e1 = catchDataError(() => store.setPassword(guest.id, { identityId: 'x', code: '123456', password: PW }))
    expect([e1.code, e1.reason]).toEqual(['forbidden', '请先升级为正式账号'])
    for (const purpose of ['set_password', 'change_password'] as const) {
      const e = catchDataError(() => store.sendAuthCode({ visitorId: guest.id, provider: 'phone', identityId: 'x', purpose }))
      expect(e.code).toBe('forbidden')
    }
  })

  it('首次设置：走 set_password 验证码、忽略 oldPassword；hasPassword / passwordUpdatedAt 成对；发设置通知', () => {
    const { store, register, sendPwCode, systemTexts } = makeEnv()
    const acc = register('13800139010')
    expect([acc.hasPassword, acc.passwordUpdatedAt]).toEqual([false, null])
    const code = sendPwCode(acc, 'set_password')
    const after = store.setPassword(acc.id, { identityId: acc.identities[0]!.id, code, password: PW, oldPassword: 'ignored' })
    expect(after.hasPassword).toBe(true)
    expect(after.passwordUpdatedAt).not.toBeNull()
    expect(systemTexts(acc.id).some((n) => n.includes(SET_NOTICE))).toBe(true)
    // change_password 用途的验证码不能用于首次设置
    const acc2 = register('13800139011')
    const wrongPurpose = sendPwCode(acc2, 'change_password')
    const e = catchDataError(() => store.setPassword(acc2.id, { identityId: acc2.identities[0]!.id, code: wrongPurpose, password: PW }))
    expect(e.field).toBe('code')
  })

  it('新密码不合法：先于验证码报错，不消耗验证码', () => {
    const { store, register, sendPwCode } = makeEnv()
    const acc = register('13800139012')
    const idn = acc.identities[0]!.id
    const code = sendPwCode(acc, 'set_password')
    for (const bad of ['short1', 'onlyletters', '12345678', 'has space1', acc.sliceId!.toLowerCase()]) {
      const e = catchDataError(() => store.setPassword(acc.id, { identityId: idn, code, password: bad }))
      expect([e.code, e.field]).toEqual(['invalid_input', 'password'])
    }
    expect(store.setPassword(acc.id, { identityId: idn, code, password: PW }).hasPassword).toBe(true)
  })

  it('三步改密：缺旧密码 → field=oldPassword；旧密码错 → 401 field=oldPassword 且不消耗验证码；新旧相同被拒', () => {
    const { store, registerWithPassword, sendPwCode } = makeEnv()
    const a = registerWithPassword('13800139013')
    const code = sendPwCode(a.acc, 'change_password')
    const base = { identityId: a.identityId, code, password: PW2 }

    const missing = catchDataError(() => store.setPassword(a.acc.id, base))
    expect([missing.code, missing.reason, missing.field]).toEqual(['invalid_input', '请输入当前密码', 'oldPassword'])

    const wrongOld = catchDataError(() => store.setPassword(a.acc.id, { ...base, oldPassword: 'NotMine123' }))
    expect([wrongOld.code, wrongOld.reason, wrongOld.field]).toEqual(['unauthorized', '当前密码错误', 'oldPassword'])

    const same = catchDataError(() => store.setPassword(a.acc.id, { ...base, password: PW, oldPassword: PW }))
    expect([same.code, same.reason, same.field]).toEqual(['invalid_input', '新密码不能与当前密码相同', 'password'])

    // 上面三次都没有消耗验证码：同一个码仍可完成改密
    const done = store.setPassword(a.acc.id, { ...base, oldPassword: PW })
    expect(done.hasPassword).toBe(true)
    // 旧密码失效，新密码可直登
    expect(catchDataError(() => store.loginWithPassword({ sliceId: a.sliceId, password: PW })).code).toBe('unauthorized')
    expect(store.loginWithPassword({ sliceId: a.sliceId, password: PW2 }).account.id).toBe(a.acc.id)
  })

  it('改密必须用 change_password 验证码（set_password 码被拒），成功后发改密通知、验证码一次性', () => {
    const { store, registerWithPassword, sendPwCode, systemTexts } = makeEnv()
    const a = registerWithPassword('13800139014')
    const setCode = sendPwCode(a.acc, 'set_password')
    const e = catchDataError(() =>
      store.setPassword(a.acc.id, { identityId: a.identityId, code: setCode, password: PW2, oldPassword: PW }),
    )
    expect(e.field).toBe('code')
    const code = sendPwCode(a.acc, 'change_password')
    store.setPassword(a.acc.id, { identityId: a.identityId, code, password: PW2, oldPassword: PW })
    expect(systemTexts(a.acc.id).some((n) => n.includes(CHANGE_NOTICE))).toBe(true)
    const replay = catchDataError(() =>
      store.setPassword(a.acc.id, { identityId: a.identityId, code, password: PW3, oldPassword: PW2 }),
    )
    expect(replay.field).toBe('code')
  })

  it('旧密码连错 5 次锁 15 分钟（rate_limited field=oldPassword），到期解锁；改密成功清零直登失败计数', () => {
    const { store, registerWithPassword, sendPwCode, advance } = makeEnv()
    const a = registerWithPassword('13800139015')
    const code = sendPwCode(a.acc, 'change_password')
    for (let i = 0; i < PASSWORD_LOGIN_MAX_FAILURES; i += 1) {
      catchDataError(() => store.setPassword(a.acc.id, { identityId: a.identityId, code, password: PW2, oldPassword: `Bad${i}xxxx1` }))
    }
    const locked = catchDataError(() =>
      store.setPassword(a.acc.id, { identityId: a.identityId, code, password: PW2, oldPassword: PW }),
    )
    expect([locked.code, locked.field]).toEqual(['rate_limited', 'oldPassword'])
    advance(PASSWORD_LOGIN_LOCK_MS)
    // 直登先攒 4 次失败，改密成功后应清零
    for (let i = 0; i < 4; i += 1) catchDataError(() => store.loginWithPassword({ sliceId: a.sliceId, password: 'Wrong1234' }))
    const fresh = sendPwCode(a.acc, 'change_password')
    store.setPassword(a.acc.id, { identityId: a.identityId, code: fresh, password: PW2, oldPassword: PW })
    for (let i = 0; i < 4; i += 1) catchDataError(() => store.loginWithPassword({ sliceId: a.sliceId, password: 'Wrong1234' }))
    expect(store.loginWithPassword({ sliceId: a.sliceId, password: PW2 }).account.id).toBe(a.acc.id)
  })

  it('冷静期：setPassword forbidden', () => {
    const { store, registerWithPassword, cool } = makeEnv()
    const a = registerWithPassword('13800139016')
    cool()
    const del = store.sendAuthCode({ visitorId: a.acc.id, provider: 'phone', identityId: a.identityId, purpose: 'delete_account' })
    store.requestAccountDeletion(a.acc.id, { identityId: a.identityId, code: del.demoCode! })
    const e = catchDataError(() => store.setPassword(a.acc.id, { identityId: a.identityId, code: '123456', password: PW2, oldPassword: PW }))
    expect([e.code, e.reason]).toEqual(['forbidden', '账号正在注销冷静期，撤销注销后才能修改密码'])
  })
})

describe('3. 忘记密码：sendAuthCode(reset_password) + resetPassword', () => {
  it('引力号 / 邮箱 / 手机号三种入口；存在与否回包结构一致且不透出真实脱敏目标（防枚举）', () => {
    const { store, registerWithPassword, cool } = makeEnv()
    const a = registerWithPassword('13800139020')
    const shapes: string[] = []
    for (const account of [a.sliceId, a.sliceId.toLowerCase(), '13800139020', 'GS00000009', '13900000000', 'nobody@example.com']) {
      cool()
      const res = store.sendAuthCode({ purpose: 'reset_password', account })
      expect(res.maskedTarget).toBe(NEUTRAL_TARGET)
      expect(res.cooldownSeconds).toBe(AUTH_CODE_COOLDOWN_SECONDS)
      expect(JSON.stringify(res)).not.toContain('138****')
      shapes.push(Object.keys(res).filter((k) => k !== 'demoCode').sort().join(','))
    }
    expect(new Set(shapes).size).toBe(1)
  })

  it('格式都不合法 → invalid_input field=sliceId；同一账号 60 秒冷却', () => {
    const { store, registerWithPassword } = makeEnv()
    const a = registerWithPassword('13800139021')
    for (const bad of ['', '   ', 'abc', '12345']) {
      const e = catchDataError(() => store.sendAuthCode({ purpose: 'reset_password', account: bad }))
      expect([e.code, e.field]).toEqual(['invalid_input', 'sliceId'])
    }
    store.sendAuthCode({ purpose: 'reset_password', account: a.sliceId })
    expect(catchDataError(() => store.sendAuthCode({ purpose: 'reset_password', account: a.sliceId })).code).toBe('rate_limited')
  })

  it('验证码错误 / 账号不存在 / 未发码：统一 401「验证码错误或已过期」field=code', () => {
    const { store, registerWithPassword, register, cool } = makeEnv()
    const a = registerWithPassword('13800139022')
    const noCode = register('13800139023')
    cool()
    store.sendAuthCode({ purpose: 'reset_password', account: a.sliceId })
    const errs = [
      catchDataError(() => store.resetPassword({ account: a.sliceId, code: '000000', password: PW2 })),
      catchDataError(() => store.resetPassword({ account: 'GS00000010', code: '123456', password: PW2 })),
      catchDataError(() => store.resetPassword({ account: noCode.sliceId!, code: '123456', password: PW2 })),
    ]
    for (const e of errs) expect([e.code, e.reason, e.field]).toEqual(['unauthorized', '验证码错误或已过期', 'code'])
    const badFormat = catchDataError(() => store.resetPassword({ account: a.sliceId, code: '12ab', password: PW2 }))
    expect([badFormat.code, badFormat.field]).toEqual(['invalid_input', 'code'])
  })

  it('成功：旧密码失效、新密码可直登、发重置通知、验证码一次性；用手机号入口同样可重置', () => {
    const { store, registerWithPassword, cool, systemTexts } = makeEnv()
    const a = registerWithPassword('13800139024')
    cool()
    const sent = store.sendAuthCode({ purpose: 'reset_password', account: a.sliceId })
    store.resetPassword({ account: a.sliceId.toLowerCase(), code: sent.demoCode!, password: PW2 })
    expect(catchDataError(() => store.loginWithPassword({ sliceId: a.sliceId, password: PW })).code).toBe('unauthorized')
    expect(store.loginWithPassword({ sliceId: a.sliceId, password: PW2 }).account.id).toBe(a.acc.id)
    expect(systemTexts(a.acc.id).some((n) => n.includes(RESET_NOTICE))).toBe(true)
    expect(catchDataError(() => store.resetPassword({ account: a.sliceId, code: sent.demoCode!, password: PW3 })).field).toBe('code')

    cool()
    const viaPhone = store.sendAuthCode({ purpose: 'reset_password', account: '13800139024' })
    store.resetPassword({ account: '13800139024', code: viaPhone.demoCode!, password: PW3 })
    expect(store.loginWithPassword({ sliceId: a.sliceId, password: PW3 }).account.id).toBe(a.acc.id)
  })

  it('新密码与引力号相同：在验证码通过后才报（不借此探测账号），验证码不被消耗', () => {
    const { store, registerWithPassword, cool } = makeEnv()
    const a = registerWithPassword('13800139025')
    cool()
    const sent = store.sendAuthCode({ purpose: 'reset_password', account: a.sliceId })
    const e = catchDataError(() => store.resetPassword({ account: a.sliceId, code: sent.demoCode!, password: a.sliceId.toLowerCase() }))
    expect([e.code, e.field]).toEqual(['invalid_input', 'password'])
    store.resetPassword({ account: a.sliceId, code: sent.demoCode!, password: PW2 })
    expect(store.loginWithPassword({ sliceId: a.sliceId, password: PW2 }).account.id).toBe(a.acc.id)
  })

  it('冷静期账号：验证码通过后提示先登录撤销注销，不改密码', () => {
    const { store, registerWithPassword, cool } = makeEnv()
    const a = registerWithPassword('13800139026')
    cool()
    const del = store.sendAuthCode({ visitorId: a.acc.id, provider: 'phone', identityId: a.identityId, purpose: 'delete_account' })
    store.requestAccountDeletion(a.acc.id, { identityId: a.identityId, code: del.demoCode! })
    cool()
    const sent = store.sendAuthCode({ purpose: 'reset_password', account: a.sliceId })
    const e = catchDataError(() => store.resetPassword({ account: a.sliceId, code: sent.demoCode!, password: PW2 }))
    expect([e.code, e.reason]).toEqual(['forbidden', '账号正在注销冷静期，请先登录后撤销注销'])
  })

  it('重置成功清零直登退避计数', () => {
    const { store, registerWithPassword, cool } = makeEnv()
    const a = registerWithPassword('13800139027')
    for (let i = 0; i < 5; i += 1) catchDataError(() => store.loginWithPassword({ sliceId: a.sliceId, password: 'Wrong1234' }))
    expect(catchDataError(() => store.loginWithPassword({ sliceId: a.sliceId, password: PW })).code).toBe('rate_limited')
    cool()
    const sent = store.sendAuthCode({ purpose: 'reset_password', account: a.sliceId })
    store.resetPassword({ account: a.sliceId, code: sent.demoCode!, password: PW2 })
    expect(store.loginWithPassword({ sliceId: a.sliceId, password: PW2 }).account.id).toBe(a.acc.id)
  })
})

describe('4. 生命周期与持久化', () => {
  it('彻底注销后哈希清除，无法密码登录', () => {
    const { store, registerWithPassword, advance, cool } = makeEnv()
    const a = registerWithPassword('13800139040')
    cool()
    const del = store.sendAuthCode({ visitorId: a.acc.id, provider: 'phone', identityId: a.identityId, purpose: 'delete_account' })
    store.requestAccountDeletion(a.acc.id, { identityId: a.identityId, code: del.demoCode! })
    advance(ACCOUNT_DELETION_COOLING_MS)
    expect(store.getAccount(a.acc.id)).toBeNull()
    const e = catchDataError(() => store.loginWithPassword({ sliceId: a.sliceId, password: PW }))
    expect([e.code, e.reason]).toEqual(['unauthorized', WRONG])
    expect(JSON.stringify(store.exportAccounts())).not.toContain('pbkdf2-sha256')
  })

  it('导出导入保留哈希并可一步直登；脏哈希导入成对置 null', () => {
    const { store, registerWithPassword } = makeEnv()
    const a = registerWithPassword('13800139041')
    const exported = store.exportAccounts()
    expect(exported[0]!.passwordHash).toMatch(/^pbkdf2-sha256\$\d+\$[0-9a-f]{32}\$[0-9a-f]{64}$/)
    const { store: s2 } = makeEnv()
    expect(s2.importAccounts(JSON.parse(JSON.stringify(exported)) as StoredAccountRecord[])).toBe(1)
    expect(s2.loginWithPassword({ sliceId: a.sliceId, password: PW }).account.id).toBe(a.acc.id)

    const { store: s3 } = makeEnv()
    s3.importAccounts([{ ...exported[0]!, passwordHash: 'plain-password-123' } as StoredAccountRecord])
    expect(s3.exportAccounts()[0]).toMatchObject({ passwordHash: null, passwordUpdatedAt: null })
  })
})

describe('5. 红线：零明文、零哈希、零手机号外泄', () => {
  it('所有视图、通知与错误 reason 序列化后不含明文密码、哈希、passwordHash 键与手机号', () => {
    const { store, register, setPw, sendPwCode, cool } = makeEnv()
    const acc = register('13800139050')
    const secret = 'Sup3rSecret!x'
    const secret2 = 'N3wSecret!yz'
    const seen: unknown[] = []
    const errors: DataError[] = []
    const attempt = (fn: () => unknown) => {
      try {
        seen.push(fn())
      } catch (e) {
        errors.push(e as DataError)
      }
    }
    seen.push(setPw(acc, secret))
    attempt(() => store.loginWithPassword({ sliceId: acc.sliceId!, password: secret + 'x' }))
    seen.push(store.loginWithPassword({ sliceId: acc.sliceId!, password: secret }))
    const code = sendPwCode(acc, 'change_password')
    attempt(() => store.setPassword(acc.id, { identityId: acc.identities[0]!.id, code, password: secret2, oldPassword: 'wrongOld1x' }))
    seen.push(store.setPassword(acc.id, { identityId: acc.identities[0]!.id, code, password: secret2, oldPassword: secret }))
    cool()
    seen.push(store.sendAuthCode({ purpose: 'reset_password', account: '13800139050' }))
    attempt(() => store.resetPassword({ account: '13800139050', code: '000000', password: secret }))
    seen.push(store.getAccount(acc.id), store.listNotifications(acc.id, 'all'), store.exportNotifications(acc.id))

    const hash = store.exportAccounts()[0]!.passwordHash!
    const dump = JSON.stringify([seen, errors.map((e) => [e.reason, e.code, e.field, e.message])])
    for (const s of [secret, secret2, hash, 'pbkdf2', 'passwordHash', '13800139050']) expect(dump).not.toContain(s)
    expect(dump).not.toMatch(/"password"\s*:/)
    expect(errors.length).toBeGreaterThanOrEqual(3)
  })

  it('local 适配器（createLocalApi）透传 setPassword / loginWithPassword / resetPassword', async () => {
    let t = T0
    const api = createLocalApi(createMemoryStore({ now: () => t }))
    const guest = await api.ensureVisitor({ ageConfirmedAt: new Date(t).toISOString() })
    const sent = await api.sendAuthCode({ visitorId: guest.id, provider: 'email', identifier: 'api.user@example.com', purpose: 'upgrade' })
    const acc = await api.upgradeGuestAccount(guest.id, { provider: 'email', identifier: 'api.user@example.com', code: sent.demoCode! })
    t += 61_000
    const s2 = await api.sendAuthCode({ visitorId: acc.id, provider: 'email', identityId: acc.identities[0]!.id, purpose: 'set_password' })
    expect((await api.setPassword(acc.id, { identityId: acc.identities[0]!.id, code: s2.demoCode!, password: PW })).hasPassword).toBe(true)
    expect((await api.loginWithPassword({ sliceId: acc.sliceId!, password: PW })).isNewAccount).toBe(false)
    t += 61_000
    const r = await api.sendAuthCode({ purpose: 'reset_password', account: 'api.user@example.com' })
    await api.resetPassword({ account: 'api.user@example.com', code: r.demoCode!, password: PW2 })
    expect((await api.loginWithPassword({ sliceId: acc.sliceId!, password: PW2 })).account.id).toBe(acc.id)
  })
})
