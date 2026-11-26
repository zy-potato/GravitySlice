/**
 * V1.1-6b 引力号密码登录契约单测（DATA §39.2，账号口径 §32）：
 * setPassword / startPasswordLogin / sendAuthCode(password_login) / completePasswordLogin、
 * 锁定与解锁、票据单次与作废、冷静期、游客合并、生命周期与零明文红线、site 适配器降级。
 */
import { describe, expect, it } from 'vitest'

import {
  ACCOUNT_DELETION_COOLING_MS,
  AUTH_CODE_COOLDOWN_SECONDS,
  DataError,
  PASSWORD_LOGIN_LOCK_MS,
  PASSWORD_LOGIN_MAX_FAILURES,
  PASSWORD_LOGIN_TICKET_TTL_MS,
  createLocalApi,
  createMemoryStore,
  createSiteApi,
  type AccountView,
  type DataStore,
  type MemoryStoreAccounts,
  type MemoryStorePrune,
  type MemoryStoreSession,
  type StoredAccountRecord,
} from '@/data'
import { CITIES } from '@/lib/places'
import { application } from '../../sites/functions/routes.mjs'
import { createSiteHarness, handlerFetch, type SiteApplication } from '../support/site-impl'

const T0 = Date.UTC(2026, 10, 26, 6, 0, 0)
const CITY_ID = CITIES[0]!.id
const PW = 'Gravity2026'
const PW2 = 'Another2027x'
const EXPIRED = '登录验证已过期，请重新输入密码'
const WRONG = '引力号或密码错误'
const LOCKED = '密码错误次数过多，请 15 分钟后再试，或改用验证码登录'

type FullStore = DataStore & MemoryStorePrune & MemoryStoreSession & MemoryStoreAccounts

function makeEnv() {
  let t = T0
  const store: FullStore = createMemoryStore({ now: () => t })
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

  /** 发 set_password 验证码并设置密码，返回更新后的视图 */
  function setPw(acc: AccountView, password = PW, identityId = acc.identities[0]!.id): AccountView {
    cool()
    const sent = store.sendAuthCode({
      visitorId: acc.id,
      provider: acc.identities.find((i) => i.id === identityId)!.provider,
      identityId,
      purpose: 'set_password',
    })
    return store.setPassword(acc.id, { identityId, code: sent.demoCode!, password })
  }

  /** 第二步：对票据发验证码，返回 demoCode */
  function sendLoginCode(ticket: string, identityId: string, provider: 'phone' | 'email' = 'phone') {
    cool()
    return store.sendAuthCode({ provider, identityId, purpose: 'password_login', loginTicket: ticket }).demoCode!
  }

  /** 注册 + 设密码（一站式） */
  function registerWithPassword(phone: string, password = PW) {
    const acc = register(phone)
    const withPw = setPw(acc, password)
    return { acc: withPw, sliceId: withPw.sliceId!, identityId: withPw.identities[0]!.id }
  }

  return { store, advance, cool, isoNow, makeGuest, register, setPw, sendLoginCode, registerWithPassword, now: () => t }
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

describe('1. setPassword', () => {
  it('游客 forbidden；发码也要求正式账号', () => {
    const { store, makeGuest } = makeEnv()
    const guest = makeGuest()
    const e1 = catchDataError(() => store.setPassword(guest.id, { identityId: 'x', code: '123456', password: PW }))
    expect([e1.code, e1.reason]).toEqual(['forbidden', '请先升级为正式账号'])
    const e2 = catchDataError(() =>
      store.sendAuthCode({ visitorId: guest.id, provider: 'phone', identityId: 'x', purpose: 'set_password' }),
    )
    expect(e2.code).toBe('forbidden')
  })

  it('冷静期：setPassword forbidden，发码 conflict', () => {
    const { store, register, cool } = makeEnv()
    const acc = register('13800139001')
    const idn = acc.identities[0]!.id
    cool()
    const del = store.sendAuthCode({ visitorId: acc.id, provider: 'phone', identityId: idn, purpose: 'delete_account' })
    store.requestAccountDeletion(acc.id, { identityId: idn, code: del.demoCode! })
    const e1 = catchDataError(() => store.setPassword(acc.id, { identityId: idn, code: '123456', password: PW }))
    expect([e1.code, e1.reason]).toEqual(['forbidden', '账号正在注销冷静期，撤销注销后才能修改密码'])
    cool()
    const e2 = catchDataError(() =>
      store.sendAuthCode({ visitorId: acc.id, provider: 'phone', identityId: idn, purpose: 'set_password' }),
    )
    expect(e2.code).toBe('conflict')
  })

  it('密码不合法不扣验证码；验证码错误；错误验证码不泄露密码问题', () => {
    const { store, register, cool } = makeEnv()
    const acc = register('13800139002')
    const idn = acc.identities[0]!.id
    cool()
    const sent = store.sendAuthCode({ visitorId: acc.id, provider: 'phone', identityId: idn, purpose: 'set_password' })
    // 6 次不合法密码：若扣验证码次数（上限 5）则之后正确码也会被锁
    for (let i = 0; i < 6; i += 1) {
      const e = catchDataError(() => store.setPassword(acc.id, { identityId: idn, code: sent.demoCode!, password: 'short1' }))
      expect([e.code, e.field]).toEqual(['invalid_input', 'password'])
    }
    // 引力号作密码
    const same = catchDataError(() =>
      store.setPassword(acc.id, { identityId: idn, code: sent.demoCode!, password: acc.sliceId!.toLowerCase() }),
    )
    expect([same.code, same.field, same.reason]).toEqual(['invalid_input', 'password', '密码不能与引力号相同'])
    // 验证码错误
    const wrong = sent.demoCode === '000000' ? '111111' : '000000'
    const e = catchDataError(() => store.setPassword(acc.id, { identityId: idn, code: wrong, password: PW }))
    expect([e.code, e.field]).toEqual(['invalid_input', 'code'])
    expect(store.getAccount(acc.id)?.hasPassword).toBe(false)
    // 正确验证码仍可用
    const ok = store.setPassword(acc.id, { identityId: idn, code: sent.demoCode!, password: PW })
    expect(ok.hasPassword).toBe(true)
  })

  it('未知 identityId not_found；验证码一次性', () => {
    const { store, register, setPw } = makeEnv()
    const acc = register('13800139003')
    const e = catchDataError(() => store.setPassword(acc.id, { identityId: 'nope', code: '123456', password: PW }))
    expect(e.code).toBe('not_found')
    const done = setPw(acc)
    expect(done.hasPassword).toBe(true)
    const replay = catchDataError(() =>
      store.setPassword(acc.id, { identityId: acc.identities[0]!.id, code: '123456', password: PW2 }),
    )
    expect(replay.field).toBe('code')
  })

  it('成功后 AccountView.hasPassword / passwordUpdatedAt；未设置为 false / null', () => {
    const { store, register, setPw, isoNow } = makeEnv()
    const acc = register('13800139004')
    expect(acc.hasPassword).toBe(false)
    expect(acc.passwordUpdatedAt).toBeNull()
    const after = setPw(acc)
    expect(after.hasPassword).toBe(true)
    expect(after.passwordUpdatedAt).toBe(isoNow())
    expect(store.getAccount(acc.id)).toMatchObject({ hasPassword: true, passwordUpdatedAt: isoNow() })
    expect(Object.keys(after)).not.toContain('passwordHash')
  })

  it('修改密码：旧密码失效，旧票据作废，失败计数清零', () => {
    const { store, registerWithPassword, setPw, advance } = makeEnv()
    const { acc, sliceId } = registerWithPassword('13800139005')
    const { loginTicket } = store.startPasswordLogin({ sliceId, password: PW })
    // 输错 4 次累计失败（第 5 次会锁）
    for (let i = 0; i < PASSWORD_LOGIN_MAX_FAILURES - 1; i += 1) {
      catchDataError(() => store.startPasswordLogin({ sliceId, password: 'Wrong1234' }))
    }
    advance(1000)
    setPw(acc, PW2)
    // 旧票据作废
    const e = catchDataError(() =>
      store.sendAuthCode({ provider: 'phone', identityId: acc.identities[0]!.id, purpose: 'password_login', loginTicket }),
    )
    expect([e.code, e.reason]).toEqual(['unauthorized', EXPIRED])
    // 旧密码失效、新密码有效
    expect(catchDataError(() => store.startPasswordLogin({ sliceId, password: PW })).reason).toBe(WRONG)
    // 失败计数已被 setPassword 清零，但上一行又计 1 次；新密码仍可登录
    expect(store.startPasswordLogin({ sliceId, password: PW2 }).loginTicket).toBeTruthy()
  })
})

describe('2. startPasswordLogin', () => {
  it('引力号格式错不计次（连试 10 次仍不锁）', () => {
    const { store, registerWithPassword } = makeEnv()
    const { sliceId } = registerWithPassword('13800139010')
    for (let i = 0; i < 10; i += 1) {
      const e = catchDataError(() => store.startPasswordLogin({ sliceId: 'BAD', password: PW }))
      expect([e.code, e.field, e.reason]).toEqual(['invalid_input', 'sliceId', '引力号格式无效，需为 XL 或 GS 加 8 位数字'])
    }
    expect(store.startPasswordLogin({ sliceId, password: PW }).loginTicket).toBeTruthy()
  })

  it('不存在 / 未设密码 / 错误密码同一 reason 与 code；注册号规整（小写、空格）后可登录', () => {
    const { store, registerWithPassword, register } = makeEnv()
    const { sliceId } = registerWithPassword('13800139011')
    const noPw = register('13800139012')
    const errs = [
      catchDataError(() => store.startPasswordLogin({ sliceId: 'GS00000001', password: PW })),
      catchDataError(() => store.startPasswordLogin({ sliceId: noPw.sliceId!, password: PW })),
      catchDataError(() => store.startPasswordLogin({ sliceId, password: 'Wrong1234' })),
    ]
    for (const e of errs) expect([e.code, e.field, e.reason]).toEqual(['unauthorized', 'password', WRONG])
    expect(store.startPasswordLogin({ sliceId: ` ${sliceId.toLowerCase()} `, password: PW }).loginTicket).toBeTruthy()
  })

  it('连错 5 次锁定（含不存在的号），锁定期内正确密码也拒；满 15 分钟解锁', () => {
    const { store, registerWithPassword, advance } = makeEnv()
    const { sliceId } = registerWithPassword('13800139013')
    for (let i = 0; i < PASSWORD_LOGIN_MAX_FAILURES; i += 1) {
      expect(catchDataError(() => store.startPasswordLogin({ sliceId, password: 'Wrong1234' })).reason).toBe(WRONG)
    }
    const locked = catchDataError(() => store.startPasswordLogin({ sliceId, password: PW }))
    expect([locked.code, locked.field, locked.reason]).toEqual(['rate_limited', 'password', LOCKED])
    advance(PASSWORD_LOGIN_LOCK_MS - 1000)
    expect(catchDataError(() => store.startPasswordLogin({ sliceId, password: PW })).code).toBe('rate_limited')
    advance(1000)
    expect(store.startPasswordLogin({ sliceId, password: PW }).loginTicket).toBeTruthy()

    // 不存在的号同样锁定（防枚举）
    const ghost = 'XL99999999'
    for (let i = 0; i < PASSWORD_LOGIN_MAX_FAILURES; i += 1) {
      expect(catchDataError(() => store.startPasswordLogin({ sliceId: ghost, password: PW })).reason).toBe(WRONG)
    }
    expect(catchDataError(() => store.startPasswordLogin({ sliceId: ghost, password: PW })).code).toBe('rate_limited')
    advance(PASSWORD_LOGIN_LOCK_MS)
    expect(catchDataError(() => store.startPasswordLogin({ sliceId: ghost, password: PW })).code).toBe('unauthorized')
  })

  it('成功清零计数；返回脱敏 identities；不改账号状态', () => {
    const { store, registerWithPassword, cool, now } = makeEnv()
    const { acc, sliceId } = registerWithPassword('13800139014')
    // 绑定邮箱，使有两个绑定
    cool()
    const b = store.sendAuthCode({ visitorId: acc.id, provider: 'email', identifier: 'pw.user@example.com', purpose: 'bind' })
    store.bindIdentity(acc.id, { provider: 'email', identifier: 'pw.user@example.com', code: b.demoCode! })
    const before = JSON.stringify(store.getAccount(acc.id))

    for (let i = 0; i < PASSWORD_LOGIN_MAX_FAILURES - 1; i += 1) {
      catchDataError(() => store.startPasswordLogin({ sliceId, password: 'Wrong1234' }))
    }
    const issuedAt = now()
    const res = store.startPasswordLogin({ sliceId, password: PW })
    expect(res.ticketExpiresAt).toBe(new Date(issuedAt + PASSWORD_LOGIN_TICKET_TTL_MS).toISOString())
    // 计数已清零：再连错 4 次仍未锁
    for (let i = 0; i < PASSWORD_LOGIN_MAX_FAILURES - 1; i += 1) {
      expect(catchDataError(() => store.startPasswordLogin({ sliceId, password: 'Wrong1234' })).code).toBe('unauthorized')
    }

    expect(Object.keys(res).sort()).toEqual(['identities', 'loginTicket', 'ticketExpiresAt'])
    expect(res.identities).toHaveLength(2)
    for (const item of res.identities) {
      expect(Object.keys(item).sort()).toEqual(['id', 'maskedIdentifier', 'provider', 'verifiedAt'])
    }
    const text = JSON.stringify(res.identities)
    expect(text).not.toContain('13800139014')
    expect(text).not.toContain('pw.user@example.com')
    expect(JSON.stringify(store.getAccount(acc.id))).toBe(before)
  })

  it('票据 10 分钟过期', () => {
    const { store, registerWithPassword, advance } = makeEnv()
    const { sliceId, identityId } = registerWithPassword('13800139015')
    const { loginTicket } = store.startPasswordLogin({ sliceId, password: PW })
    advance(PASSWORD_LOGIN_TICKET_TTL_MS)
    const e = catchDataError(() =>
      store.sendAuthCode({ provider: 'phone', identityId, purpose: 'password_login', loginTicket }),
    )
    expect([e.code, e.reason]).toEqual(['unauthorized', EXPIRED])
  })
})

describe('3. sendAuthCode(password_login)', () => {
  it('票据无效 / 缺失 / 过期 / identityId 不属于票据账号 → 统一过期提示', () => {
    const { store, registerWithPassword, advance } = makeEnv()
    const a = registerWithPassword('13800139020')
    const b = registerWithPassword('13800139021', PW2)
    const { loginTicket } = store.startPasswordLogin({ sliceId: a.sliceId, password: PW })

    const cases: Array<() => unknown> = [
      () => store.sendAuthCode({ provider: 'phone', identityId: a.identityId, purpose: 'password_login' }),
      () => store.sendAuthCode({ provider: 'phone', identityId: a.identityId, purpose: 'password_login', loginTicket: 'bogus' }),
      () => store.sendAuthCode({ provider: 'phone', identityId: b.identityId, purpose: 'password_login', loginTicket }),
      () => store.sendAuthCode({ provider: 'phone', identityId: 'nope', purpose: 'password_login', loginTicket }),
      () => store.sendAuthCode({ provider: 'phone', purpose: 'password_login', loginTicket }),
    ]
    for (const call of cases) {
      const e = catchDataError(call)
      expect([e.code, e.reason]).toEqual(['unauthorized', EXPIRED])
    }
    // provider 与绑定不一致 → not_found
    expect(
      catchDataError(() =>
        store.sendAuthCode({ provider: 'email', identityId: a.identityId, purpose: 'password_login', loginTicket }),
      ).code,
    ).toBe('not_found')
    // 过期
    advance(PASSWORD_LOGIN_TICKET_TTL_MS + 1)
    expect(
      catchDataError(() =>
        store.sendAuthCode({ provider: 'phone', identityId: a.identityId, purpose: 'password_login', loginTicket }),
      ).reason,
    ).toBe(EXPIRED)
  })

  it('发码成功：local 返回 demoCode，目标脱敏，冷却口径不变', () => {
    const { store, registerWithPassword } = makeEnv()
    const a = registerWithPassword('13800139022')
    const { loginTicket } = store.startPasswordLogin({ sliceId: a.sliceId, password: PW })
    const r = store.sendAuthCode({ provider: 'phone', identityId: a.identityId, purpose: 'password_login', loginTicket })
    expect(r.demoCode).toMatch(/^\d{6}$/)
    expect(r.maskedTarget).toBe('138****9022')
    expect(r.cooldownSeconds).toBe(AUTH_CODE_COOLDOWN_SECONDS)
    const again = catchDataError(() =>
      store.sendAuthCode({ provider: 'phone', identityId: a.identityId, purpose: 'password_login', loginTicket }),
    )
    expect([again.code, again.field]).toEqual(['rate_limited', 'code'])
  })
})

describe('4. completePasswordLogin', () => {
  it('成功返回 AuthenticateResult（isNewAccount=false），票据单次（重放失败）', () => {
    const { store, registerWithPassword, sendLoginCode } = makeEnv()
    const a = registerWithPassword('13800139030')
    const { loginTicket } = store.startPasswordLogin({ sliceId: a.sliceId, password: PW })
    const code = sendLoginCode(loginTicket, a.identityId)
    const res = store.completePasswordLogin({ loginTicket, identityId: a.identityId, code })
    expect(res).toMatchObject({
      isNewAccount: false,
      restoredFromDeletion: false,
      migratedFromVisitorId: null,
    })
    expect(res.account.id).toBe(a.acc.id)
    expect(res.account.hasPassword).toBe(true)
    // 重放：票据与验证码都已消费
    const replay = catchDataError(() => store.completePasswordLogin({ loginTicket, identityId: a.identityId, code }))
    expect([replay.code, replay.reason]).toEqual(['unauthorized', EXPIRED])
  })

  it('同号再过第一步作废旧票据', () => {
    const { store, registerWithPassword, sendLoginCode } = makeEnv()
    const a = registerWithPassword('13800139031')
    const t1 = store.startPasswordLogin({ sliceId: a.sliceId, password: PW }).loginTicket
    const t2 = store.startPasswordLogin({ sliceId: a.sliceId, password: PW }).loginTicket
    expect(t2).not.toBe(t1)
    expect(
      catchDataError(() => store.completePasswordLogin({ loginTicket: t1, identityId: a.identityId, code: '123456' })).reason,
    ).toBe(EXPIRED)
    const code = sendLoginCode(t2, a.identityId)
    expect(store.completePasswordLogin({ loginTicket: t2, identityId: a.identityId, code }).account.id).toBe(a.acc.id)
  })

  it('验证码错误不作废票据；格式不对提示 6 位；用尽 5 次后需重新发码', () => {
    const { store, registerWithPassword, sendLoginCode } = makeEnv()
    const a = registerWithPassword('13800139032')
    const { loginTicket } = store.startPasswordLogin({ sliceId: a.sliceId, password: PW })
    const code = sendLoginCode(loginTicket, a.identityId)
    const wrong = code === '000000' ? '111111' : '000000'
    const bad = catchDataError(() => store.completePasswordLogin({ loginTicket, identityId: a.identityId, code: 'abc' }))
    expect([bad.code, bad.field]).toEqual(['invalid_input', 'code'])
    const e = catchDataError(() => store.completePasswordLogin({ loginTicket, identityId: a.identityId, code: wrong }))
    expect([e.code, e.field, e.reason]).toEqual(['invalid_input', 'code', '验证码错误，请核对后重试'])
    expect(store.completePasswordLogin({ loginTicket, identityId: a.identityId, code }).account.id).toBe(a.acc.id)

    // 5 次输错后，正确码也被拒，票据仍有效，可重新发码后成功
    const t2 = store.startPasswordLogin({ sliceId: a.sliceId, password: PW }).loginTicket
    const c2 = sendLoginCode(t2, a.identityId)
    const w2 = c2 === '000000' ? '111111' : '000000'
    for (let i = 0; i < 5; i += 1) {
      catchDataError(() => store.completePasswordLogin({ loginTicket: t2, identityId: a.identityId, code: w2 }))
    }
    expect(
      catchDataError(() => store.completePasswordLogin({ loginTicket: t2, identityId: a.identityId, code: c2 })).reason,
    ).toBe('验证码错误次数过多，请重新获取')
    const c3 = sendLoginCode(t2, a.identityId)
    expect(store.completePasswordLogin({ loginTicket: t2, identityId: a.identityId, code: c3 }).account.id).toBe(a.acc.id)
  })

  it('identityId 不属于票据账号 → 统一过期提示；用别人的验证码也无法完成', () => {
    const { store, registerWithPassword, sendLoginCode } = makeEnv()
    const a = registerWithPassword('13800139033')
    const b = registerWithPassword('13800139034', PW2)
    const ta = store.startPasswordLogin({ sliceId: a.sliceId, password: PW }).loginTicket
    const tb = store.startPasswordLogin({ sliceId: b.sliceId, password: PW2 }).loginTicket
    const codeB = sendLoginCode(tb, b.identityId)
    const e = catchDataError(() => store.completePasswordLogin({ loginTicket: ta, identityId: b.identityId, code: codeB }))
    expect([e.code, e.reason]).toEqual(['unauthorized', EXPIRED])
    // 对 a 的票据用 a 的绑定但 b 的验证码：验证码不匹配
    const e2 = catchDataError(() => store.completePasswordLogin({ loginTicket: ta, identityId: a.identityId, code: codeB }))
    expect(e2.field).toBe('code')
  })

  it('冷静期账号密码登录自动恢复（restoredFromDeletion）', () => {
    const { store, registerWithPassword, sendLoginCode, cool } = makeEnv()
    const a = registerWithPassword('13800139035')
    cool()
    const del = store.sendAuthCode({ visitorId: a.acc.id, provider: 'phone', identityId: a.identityId, purpose: 'delete_account' })
    expect(store.requestAccountDeletion(a.acc.id, { identityId: a.identityId, code: del.demoCode! }).status).toBe('pending_deletion')
    const { loginTicket } = store.startPasswordLogin({ sliceId: a.sliceId, password: PW })
    const code = sendLoginCode(loginTicket, a.identityId)
    const res = store.completePasswordLogin({ loginTicket, identityId: a.identityId, code })
    expect(res.restoredFromDeletion).toBe(true)
    expect(res.account.status).toBe('active')
    expect(res.account.hasPassword).toBe(true)
  })

  it('游客合并（migratedFromVisitorId）与 mergeGuestData=false', () => {
    const { store, registerWithPassword, sendLoginCode, makeGuest } = makeEnv()
    const a = registerWithPassword('13800139036')
    const guest = makeGuest('登录前游客')
    store.createPost(guest.id, { text: '游客帖', images: [], slice: 'coffee', cityId: CITY_ID })

    const t1 = store.startPasswordLogin({ sliceId: a.sliceId, password: PW }).loginTicket
    const c1 = sendLoginCode(t1, a.identityId)
    const kept = store.completePasswordLogin({ loginTicket: t1, identityId: a.identityId, code: c1, guestVisitorId: guest.id, mergeGuestData: false })
    expect(kept.migratedFromVisitorId).toBeNull()
    expect(store.getVisitor(guest.id)).not.toBeNull()

    const t2 = store.startPasswordLogin({ sliceId: a.sliceId, password: PW }).loginTicket
    const c2 = sendLoginCode(t2, a.identityId)
    const merged = store.completePasswordLogin({ loginTicket: t2, identityId: a.identityId, code: c2, guestVisitorId: guest.id })
    expect(merged.migratedFromVisitorId).toBe(guest.id)
    expect(merged.account.id).toBe(a.acc.id)
    expect(store.getVisitor(guest.id)).toBeNull()
    expect(store.listUserPosts(a.acc.id, a.acc.id).items.map((p) => p.text)).toContain('游客帖')
  })
})

describe('5. 生命周期与持久化', () => {
  it('彻底注销后哈希清除，无法密码登录；手机号重新注册的新号无密码', () => {
    const { store, registerWithPassword, advance, cool } = makeEnv()
    const a = registerWithPassword('13800139040')
    cool()
    const del = store.sendAuthCode({ visitorId: a.acc.id, provider: 'phone', identityId: a.identityId, purpose: 'delete_account' })
    store.requestAccountDeletion(a.acc.id, { identityId: a.identityId, code: del.demoCode! })
    advance(ACCOUNT_DELETION_COOLING_MS)
    expect(store.getAccount(a.acc.id)).toBeNull()
    const e = catchDataError(() => store.startPasswordLogin({ sliceId: a.sliceId, password: PW }))
    expect([e.code, e.reason]).toEqual(['unauthorized', WRONG])
    expect(JSON.stringify(store.exportAccounts())).not.toContain('pbkdf2-sha256')
  })

  it('导出导入保留哈希并可密码登录；hasPassword 成对', () => {
    const { store, registerWithPassword } = makeEnv()
    const a = registerWithPassword('13800139041')
    const exported = store.exportAccounts()
    expect(exported[0]!.passwordHash).toMatch(/^pbkdf2-sha256\$\d+\$[0-9a-f]{32}\$[0-9a-f]{64}$/)
    expect(exported[0]!.passwordUpdatedAt).not.toBeNull()

    const { store: s2, sendLoginCode: send2 } = makeEnv()
    expect(s2.importAccounts(JSON.parse(JSON.stringify(exported)) as StoredAccountRecord[])).toBe(1)
    expect(s2.getAccount(a.acc.id)).toMatchObject({ hasPassword: true, passwordUpdatedAt: exported[0]!.passwordUpdatedAt })
    const { loginTicket } = s2.startPasswordLogin({ sliceId: a.sliceId, password: PW })
    const code = send2(loginTicket, a.identityId)
    expect(s2.completePasswordLogin({ loginTicket, identityId: a.identityId, code }).account.id).toBe(a.acc.id)
  })

  it('导入：旧记录缺键、脏哈希、非 ISO 时间 → 两字段成对置 null，不丢整条记录', () => {
    const { store, registerWithPassword } = makeEnv()
    registerWithPassword('13800139042')
    const good = store.exportAccounts()[0]!
    const variants: Array<Record<string, unknown>> = [
      (() => {
        const { passwordHash: _h, passwordUpdatedAt: _u, ...legacy } = good
        return legacy
      })(),
      { ...good, passwordHash: 'plain-password-123' },
      { ...good, passwordHash: good.passwordHash!.replace('pbkdf2-sha256', 'md5') },
      { ...good, passwordUpdatedAt: '昨天' },
      { ...good, passwordUpdatedAt: '2026-11-26' },
      { ...good, passwordUpdatedAt: null },
      { ...good, passwordHash: 12345 },
    ]
    for (const rec of variants) {
      const { store: s2 } = makeEnv()
      expect(s2.importAccounts([rec as unknown as StoredAccountRecord])).toBe(1)
      const view = s2.getAccount(good.id)!
      expect([view.hasPassword, view.passwordUpdatedAt]).toEqual([false, null])
      expect(s2.exportAccounts()[0]).toMatchObject({ passwordHash: null, passwordUpdatedAt: null })
    }
  })

  it('游客记录带哈希导入也置 null', () => {
    const { store, registerWithPassword } = makeEnv()
    registerWithPassword('13800139043')
    const good = store.exportAccounts()[0]!
    const { store: s2 } = makeEnv()
    const fake = { ...good, isRegistered: false, status: 'guest', sliceId: null, identities: [] } as unknown as StoredAccountRecord
    s2.importAccounts([fake])
    for (const rec of s2.exportAccounts()) expect(rec.passwordHash).toBeNull()
  })
})

describe('6. 红线：零明文、零哈希外泄；site 降级', () => {
  it('所有视图与错误 reason 序列化后不含明文密码、passwordHash 键与哈希串', () => {
    const { store, register, setPw, sendLoginCode } = makeEnv()
    const acc = register('13800139050')
    const secret = 'Sup3rSecret!x'
    const seen: unknown[] = []
    const errors: DataError[] = []
    const attempt = (fn: () => unknown) => {
      try {
        seen.push(fn())
      } catch (e) {
        errors.push(e as DataError)
      }
    }
    attempt(() => store.setPassword(acc.id, { identityId: acc.identities[0]!.id, code: '123456', password: secret }))
    const after = setPw(acc, secret)
    seen.push(after)
    attempt(() => store.startPasswordLogin({ sliceId: acc.sliceId!, password: secret + 'x' }))
    const start = store.startPasswordLogin({ sliceId: acc.sliceId!, password: secret })
    seen.push(start)
    attempt(() => store.sendAuthCode({ provider: 'phone', identityId: acc.identities[0]!.id, purpose: 'password_login', loginTicket: 'x' }))
    const code = sendLoginCode(start.loginTicket, acc.identities[0]!.id)
    const done = store.completePasswordLogin({ loginTicket: start.loginTicket, identityId: acc.identities[0]!.id, code })
    seen.push(done, store.getAccount(acc.id))
    attempt(() => store.setPassword(acc.id, { identityId: acc.identities[0]!.id, code: '123456', password: 'short' }))

    const hash = store.exportAccounts()[0]!.passwordHash!
    const dump = JSON.stringify([seen, errors.map((e) => [e.reason, e.code, e.field, e.message])])
    expect(dump).not.toContain(secret)
    expect(dump).not.toContain(hash)
    expect(dump).not.toContain('pbkdf2')
    expect(dump).not.toContain('passwordHash')
    expect(dump).not.toMatch(/"password"\s*:/)
    expect(dump).not.toContain('13800139050')
    expect(errors.length).toBeGreaterThanOrEqual(3)
  })

  it('local 适配器（createLocalApi）透传三个方法', async () => {
    let t = T0
    const api = createLocalApi(createMemoryStore({ now: () => t }))
    const guest = await api.ensureVisitor({ ageConfirmedAt: new Date(t).toISOString() })
    const sent = await api.sendAuthCode({ visitorId: guest.id, provider: 'email', identifier: 'api.user@example.com', purpose: 'upgrade' })
    const acc = await api.upgradeGuestAccount(guest.id, { provider: 'email', identifier: 'api.user@example.com', code: sent.demoCode! })
    t += 61_000
    const s2 = await api.sendAuthCode({ visitorId: acc.id, provider: 'email', identityId: acc.identities[0]!.id, purpose: 'set_password' })
    const withPw = await api.setPassword(acc.id, { identityId: acc.identities[0]!.id, code: s2.demoCode!, password: PW })
    expect(withPw.hasPassword).toBe(true)
    const start = await api.startPasswordLogin({ sliceId: acc.sliceId!, password: PW })
    t += 61_000
    const s3 = await api.sendAuthCode({ provider: 'email', identityId: acc.identities[0]!.id, purpose: 'password_login', loginTicket: start.loginTicket })
    const done = await api.completePasswordLogin({ loginTicket: start.loginTicket, identityId: acc.identities[0]!.id, code: s3.demoCode! })
    expect(done.isNewAccount).toBe(false)
  })

  it('site 适配器：三个方法 not_implemented，getAccount 恒 hasPassword=false / null', async () => {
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
    expect(acc).toMatchObject({ hasPassword: false, passwordUpdatedAt: null })
    for (const call of [
      () => siteApi.setPassword(v.id, { identityId: 'i1', code: '123456', password: PW }),
      () => siteApi.startPasswordLogin({ sliceId: 'GS12345678', password: PW }),
      () => siteApi.completePasswordLogin({ loginTicket: 't', identityId: 'i1', code: '123456' }),
    ]) {
      expect((await catchAsyncDataError(call())).code).toBe('not_implemented')
    }
  })
})
