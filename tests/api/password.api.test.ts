/**
 * V1.3-3 账号密码安全与会话/CSRF 防线真实容器契约测试（PG + Redis）：
 * 1. setPassword：首次设置（set_password）Argon2id 落库 + 安全通知；已设密码走三步改密（旧密码 + 15m/5 次锁 + 错旧密不耗 OTP + 禁同旧密 + change_password OTP + 踢其他设备会话 + 安全通知）；
 * 2. 历史 pbkdf2-sha256$ 兼容经 loginWithPassword 一步直登后自动重哈希升级为 $argon2id$；
 * 3. loginWithPassword 一步直登：防枚举统一 401、30m 窗口指数退避（5/6/7 次锁 5m、8 次锁 15m，含不存在引力号）、成功清零 + 零 PII 安全通知、按 IP 30 次/15m 喷洒锁与注销冷静期自动恢复；
 * 4. 忘记密码 sendAuthCode(reset_password) + resetPassword：引力号/邮箱/手机入口、严格防枚举中立回包、OTP 失败统一 401 field=code、踢出全部会话 + gs:rt:kick 广播 + 安全通知；
 * 5. 会话与 CSRF 防线：写头/Origin/CSRF 校验、Bearer 免 CSRF 通道与 logout 吊销会话；
 * 6. H-1 回归：loginWithPassword 传入 guestVisitorId 强制校验会话归属与 CSRF。
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import {
  AUTH_CODE_COOLDOWN_SECONDS,
  DataError,
  PASSWORD_LOGIN_BACKOFF_WINDOW_MS,
  PASSWORD_LOGIN_LOCK_MS,
  PASSWORD_LOGIN_MAX_FAILURES,
} from '@/data'
import { hashPassword } from '@/lib/password'

import { sha256HexNode } from '../../server/src/security/crypto'
import {
  TEST_ALLOWED_ORIGIN,
  createTestServer,
  type TestHttpClient,
  type TestServerContext,
} from './helpers'

const PW1 = 'Gravity2026!'
const PW2 = 'SecondPass99!'
const PW3 = 'ThirdReset88!'
const MIN = 60_000

async function catchDataError(p: Promise<unknown>): Promise<DataError> {
  try {
    await p
  } catch (err) {
    expect(err).toBeInstanceOf(DataError)
    return err as DataError
  }
  throw new Error('预期 reject DataError')
}

async function setupAccountWithPassword(
  env: TestServerContext,
  email: string,
  password = PW1,
  clientOverride?: TestHttpClient,
) {
  const client = clientOverride ?? env.createClient()
  const api = client.api()
  const guest = await api.ensureVisitor({ ageConfirmedAt: env.isoNow() })
  await api.sendAuthCode({ visitorId: guest.id, provider: 'email', identifier: email, purpose: 'upgrade' })
  const upgraded = await api.upgradeGuestAccount(guest.id, {
    provider: 'email',
    identifier: email,
    code: env.lastOtpFor(email, 'upgrade').code,
  })
  const identityId = upgraded.identities[0]!.id
  env.advance(AUTH_CODE_COOLDOWN_SECONDS * 1000)
  await api.sendAuthCode({ visitorId: upgraded.id, provider: 'email', identityId, purpose: 'set_password' })
  const account = await api.setPassword(upgraded.id, {
    identityId,
    code: env.lastOtpFor(email, 'set_password').code,
    password,
  })
  return { client, api, account, identityId }
}

describe('V1.3-3 密码安全与会话/CSRF 防线（真实 PG + Redis）', () => {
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

  it('1. setPassword：首次设密 Argon2id 落库 + 三步改密（错旧密不耗 OTP / 5 次锁 / 禁同旧密 / 踢其他会话 / 安全通知）', async () => {
    const { client: c1, api: api1, account, identityId } = await setupAccountWithPassword(env, 'pw-kick@example.com', PW1)

    // 首次设密：Argon2id 参数与零明文 + 安全通知
    const row = (await env.pool.query<{ password_hash: string }>('SELECT password_hash FROM users WHERE id = $1', [account.id]))
      .rows[0]!
    expect(row.password_hash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/)
    expect(row.password_hash).not.toContain(PW1)
    expect(account.hasPassword).toBe(true)
    expect(account.passwordUpdatedAt).not.toBeNull()
    expect(JSON.stringify(account)).not.toContain(PW1)
    expect(JSON.stringify(account)).not.toContain('argon2id')

    const notesAfterSet = await api1.listNotifications(account.id, 'system')
    expect(JSON.stringify(notesAfterSet.items)).toContain('你已设置登录密码，后续可使用引力号和密码登录')

    // 第二个客户端通过一步直登登录同一账号（形成第 2 个 Redis 会话）
    const c2 = env.createClient()
    const api2 = c2.api()
    const loginRes = await api2.loginWithPassword({ sliceId: account.sliceId!, password: PW1 })
    expect(loginRes.account.id).toBe(account.id)
    const c2Token = c2.getCookie('gs_session')!
    expect(await env.redis.get(`gs:sess:${sha256HexNode(c2Token)}`)).not.toBeNull()

    // 三步改密：先发 change_password 验证码
    env.advance(AUTH_CODE_COOLDOWN_SECONDS * 1000)
    await api1.sendAuthCode({ visitorId: account.id, provider: 'email', identityId, purpose: 'change_password' })
    const changeOtp = env.lastOtpFor('pw-kick@example.com', 'change_password').code

    // 1a. 缺少旧密码 → 400 field=oldPassword
    const missingOld = await catchDataError(api1.setPassword(account.id, { identityId, code: changeOtp, password: PW2 }))
    expect([missingOld.code, missingOld.field]).toEqual(['invalid_input', 'oldPassword'])

    // 1b. 旧密码错误 → 401 field=oldPassword 且不消耗 change_password OTP
    const wrongOld = await catchDataError(
      api1.setPassword(account.id, { identityId, code: changeOtp, password: PW2, oldPassword: 'WrongOld99!' }),
    )
    expect([wrongOld.code, wrongOld.field, wrongOld.reason]).toEqual(['unauthorized', 'oldPassword', '当前密码错误'])

    // 1c. 新密码与旧密码相同 → 400 field=password（仍不消耗 OTP）
    const samePw = await catchDataError(
      api1.setPassword(account.id, { identityId, code: changeOtp, password: PW1, oldPassword: PW1 }),
    )
    expect([samePw.code, samePw.field]).toEqual(['invalid_input', 'password'])

    // 1d. 用刚才同一枚未被消耗的 changeOtp + 正确旧密码 → 改密成功，保留 c1 踢掉 c2
    const updated = await api1.setPassword(account.id, {
      identityId,
      code: changeOtp,
      password: PW2,
      oldPassword: PW1,
    })
    expect(updated.hasPassword).toBe(true)

    // c1 依然有效，c2 已被 Redis 吊销
    expect(await env.redis.get(`gs:sess:${sha256HexNode(c1.getCookie('gs_session')!)}`)).not.toBeNull()
    expect((await api1.updateProfile(account.id, { bio: 'c1 still alive' })).bio).toBe('c1 still alive')
    expect(await env.redis.get(`gs:sess:${sha256HexNode(c2Token)}`)).toBeNull()
    const c2Err = await catchDataError(api2.updateProfile(account.id, { bio: 'should fail' }))
    expect(c2Err.code).toBe('unauthorized')

    // 站内安全通知已写入
    const notesAfterChange = await api1.listNotifications(account.id, 'system')
    expect(JSON.stringify(notesAfterChange.items)).toContain('你的登录密码已修改，其他设备已退出登录')

    // 1e. 旧密码 5 次失败触发 15 分钟独立锁（field=oldPassword）
    env.advance(AUTH_CODE_COOLDOWN_SECONDS * 1000)
    await api1.sendAuthCode({ visitorId: account.id, provider: 'email', identityId, purpose: 'change_password' })
    const lockOtp = env.lastOtpFor('pw-kick@example.com', 'change_password').code
    for (let i = 0; i < PASSWORD_LOGIN_MAX_FAILURES; i += 1) {
      const err = await catchDataError(
        api1.setPassword(account.id, { identityId, code: lockOtp, password: PW3, oldPassword: 'BadOldPassword1!' }),
      )
      expect([err.code, err.field]).toEqual(['unauthorized', 'oldPassword'])
    }
    const oldLocked = await catchDataError(
      api1.setPassword(account.id, { identityId, code: lockOtp, password: PW3, oldPassword: PW2 }),
    )
    expect([oldLocked.code, oldLocked.field]).toEqual(['rate_limited', 'oldPassword'])
  })

  it('2. 历史 pbkdf2-sha256$ 兼容经 loginWithPassword 一步直登后自动重哈希升级为 $argon2id$', async () => {
    const { api, account } = await setupAccountWithPassword(env, 'legacy-kdf@example.com', PW1)

    const legacyHash = hashPassword('LegacyPass123')
    expect(legacyHash.startsWith('pbkdf2-sha256$10000$')).toBe(true)
    await env.pool.query('UPDATE users SET password_hash = $2 WHERE id = $1', [account.id, legacyHash])

    const loginClient = env.createClient()
    const loginApi = loginClient.api()
    const loggedIn = await loginApi.loginWithPassword({ sliceId: account.sliceId!, password: 'LegacyPass123' })
    expect(loggedIn.account.id).toBe(account.id)
    expect(loggedIn.isNewAccount).toBe(false)

    const upgradedRow = (
      await env.pool.query<{ password_hash: string }>('SELECT password_hash FROM users WHERE id = $1', [account.id])
    ).rows[0]!
    expect(upgradedRow.password_hash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/)
    expect((await api.getAccount(account.id))?.hasPassword).toBe(true)

    // 再次用同一密码直登仍可通过升级后的 Argon2id 哈希
    const again = await env.createClient().api().loginWithPassword({
      sliceId: account.sliceId!,
      password: 'LegacyPass123',
    })
    expect(again.account.id).toBe(account.id)
  })

  it('3. loginWithPassword 防枚举、指数退避锁（5/6/7→5m, 8→15m）、零 PII 安全通知、IP 30 次/15m 喷洒锁与冷静期恢复', async () => {
    const { api: ownerApi, account: withPw, identityId } = await setupAccountWithPassword(env, 'lock-target@example.com', PW1)
    const guestNoPw = env.createClient().api()
    const g = await guestNoPw.ensureVisitor({ ageConfirmedAt: env.isoNow() })
    await guestNoPw.sendAuthCode({ visitorId: g.id, provider: 'email', identifier: 'no-pw@example.com', purpose: 'upgrade' })
    const noPwAcc = await guestNoPw.upgradeGuestAccount(g.id, {
      provider: 'email',
      identifier: 'no-pw@example.com',
      code: env.lastOtpFor('no-pw@example.com', 'upgrade').code,
    })

    const client = env.createClient({ extraHeaders: { 'x-forwarded-for': '203.0.113.1' } })
    const api = client.api()

    // 1. 防枚举统一错误（不存在的号 / 未设密码 / 密码错）
    const eMissing = await catchDataError(api.loginWithPassword({ sliceId: 'GS99887766', password: PW1 }))
    const eNoPw = await catchDataError(api.loginWithPassword({ sliceId: noPwAcc.sliceId!, password: PW1 }))
    const eWrong = await catchDataError(api.loginWithPassword({ sliceId: withPw.sliceId!, password: 'WrongPass1' }))
    expect([eMissing.code, eMissing.field, eMissing.reason]).toEqual(['unauthorized', 'password', '引力号或密码错误'])
    expect([eNoPw.code, eNoPw.field, eNoPw.reason]).toEqual(['unauthorized', 'password', '引力号或密码错误'])
    expect([eWrong.code, eWrong.field, eWrong.reason]).toEqual(['unauthorized', 'password', '引力号或密码错误'])

    // 2. 单号成功清零失败计数 + 写入零 PII 安全通知
    for (let i = 0; i < 3; i += 1) {
      await catchDataError(api.loginWithPassword({ sliceId: withPw.sliceId!, password: 'WrongPass1' }))
    }
    const okBeforeLock = await api.loginWithPassword({ sliceId: withPw.sliceId!, password: PW1 })
    expect(okBeforeLock.account.id).toBe(withPw.id)
    const loginNotes = await api.listNotifications(withPw.id, 'system')
    const notesJson = JSON.stringify(loginNotes.items)
    expect(notesJson).toContain('账号已通过引力号和密码登录，如非本人操作请及时修改密码')
    expect(notesJson).not.toContain('203.0.113.1')
    expect(notesJson).not.toContain('lock-target@example.com')

    // 3. 120 分钟窗口指数退避：5/6/7 次锁 5 分钟、8/9 次锁 15 分钟、≥10 次锁 30 分钟
    for (let i = 0; i < 5; i += 1) {
      expect((await catchDataError(api.loginWithPassword({ sliceId: withPw.sliceId!, password: 'WrongPass1' }))).code).toBe(
        'unauthorized',
      )
    }
    const lock5a = await catchDataError(api.loginWithPassword({ sliceId: withPw.sliceId!, password: PW1 }))
    expect([lock5a.code, lock5a.field]).toEqual(['rate_limited', 'password'])
    expect(lock5a.reason).toContain('5 分钟后再试')

    env.advance(5 * MIN)
    expect((await catchDataError(api.loginWithPassword({ sliceId: withPw.sliceId!, password: 'WrongPass1' }))).code).toBe(
      'unauthorized',
    ) // 第 6 次
    expect((await catchDataError(api.loginWithPassword({ sliceId: withPw.sliceId!, password: PW1 }))).reason).toContain(
      '5 分钟后再试',
    )

    env.advance(5 * MIN)
    expect((await catchDataError(api.loginWithPassword({ sliceId: withPw.sliceId!, password: 'WrongPass1' }))).code).toBe(
      'unauthorized',
    ) // 第 7 次
    expect((await catchDataError(api.loginWithPassword({ sliceId: withPw.sliceId!, password: PW1 }))).reason).toContain(
      '5 分钟后再试',
    )

    env.advance(5 * MIN)
    expect((await catchDataError(api.loginWithPassword({ sliceId: withPw.sliceId!, password: 'WrongPass1' }))).code).toBe(
      'unauthorized',
    ) // 第 8 次 → 15 分钟锁
    const lock15 = await catchDataError(api.loginWithPassword({ sliceId: withPw.sliceId!, password: PW1 }))
    expect([lock15.code, lock15.field]).toEqual(['rate_limited', 'password'])
    expect(lock15.reason).toContain('15 分钟后再试')

    // t=30：旧 30 分钟窗口会让前 5 次滑出而降档；120 分钟窗口内第 9 次仍锁 15 分钟、第 10 次锁 30 分钟
    env.advance(15 * MIN)
    expect((await catchDataError(api.loginWithPassword({ sliceId: withPw.sliceId!, password: 'WrongPass1' }))).code).toBe(
      'unauthorized',
    ) // 第 9 次
    expect((await catchDataError(api.loginWithPassword({ sliceId: withPw.sliceId!, password: PW1 }))).reason).toContain(
      '15 分钟后再试',
    )
    env.advance(15 * MIN)
    expect((await catchDataError(api.loginWithPassword({ sliceId: withPw.sliceId!, password: 'WrongPass1' }))).code).toBe(
      'unauthorized',
    ) // 第 10 次 → 30 分钟锁
    const lock30 = await catchDataError(api.loginWithPassword({ sliceId: withPw.sliceId!, password: PW1 }))
    expect([lock30.code, lock30.field]).toEqual(['rate_limited', 'password'])
    expect(lock30.reason).toContain('30 分钟后再试')

    // 不存在的引力号同样触发 5 次锁（防存在性枚举）
    const ghostClient = env.createClient({ extraHeaders: { 'x-forwarded-for': '203.0.113.2' } }).api()
    for (let i = 0; i < PASSWORD_LOGIN_MAX_FAILURES; i += 1) {
      await catchDataError(ghostClient.loginWithPassword({ sliceId: 'GS99887766', password: PW1 }))
    }
    const ghostLockedErr = await catchDataError(ghostClient.loginWithPassword({ sliceId: 'GS99887766', password: PW1 }))
    expect([ghostLockedErr.code, ghostLockedErr.field]).toEqual(['rate_limited', 'password'])

    // 推进整个 120 分钟窗口：全部失败滑出后解锁
    env.advance(PASSWORD_LOGIN_BACKOFF_WINDOW_MS)
    expect((await api.loginWithPassword({ sliceId: withPw.sliceId!, password: PW1 })).account.id).toBe(withPw.id)

    // 4. 按 IP 跨不同引力号 30 次/15m 喷洒锁
    const sprayApi = env.createClient({ extraHeaders: { 'x-forwarded-for': '203.0.113.55' } }).api()
    const sprayTargets = [
      'GS10001001',
      'GS10001002',
      'GS10001003',
      'GS10001004',
      'GS10001005',
      'GS10001006',
      'GS10001007',
      'GS10001008',
    ]
    let sprayCount = 0
    for (const sid of sprayTargets) {
      for (let attempt = 0; attempt < 4 && sprayCount < 30; attempt += 1) {
        const err = await catchDataError(sprayApi.loginWithPassword({ sliceId: sid, password: 'WrongPass1' }))
        expect(err.code).toBe('unauthorized')
        sprayCount += 1
      }
    }
    // 第 31 次（即使正确密码）被 IP 喷洒锁拦截
    const ipLockedErr = await catchDataError(sprayApi.loginWithPassword({ sliceId: withPw.sliceId!, password: PW1 }))
    expect([ipLockedErr.code, ipLockedErr.field]).toEqual(['rate_limited', 'password'])

    // 其他 IP 不受影响
    const cleanIpApi = env.createClient({ extraHeaders: { 'x-forwarded-for': '198.51.100.88' } }).api()
    expect((await cleanIpApi.loginWithPassword({ sliceId: withPw.sliceId!, password: PW1 })).account.id).toBe(withPw.id)

    // 推进 15 分钟后 IP 喷洒锁释放
    env.advance(PASSWORD_LOGIN_LOCK_MS)
    expect((await sprayApi.loginWithPassword({ sliceId: withPw.sliceId!, password: PW1 })).account.id).toBe(withPw.id)

    // 5. 注销冷静期账号一步直登自动恢复
    env.advance(AUTH_CODE_COOLDOWN_SECONDS * 1000)
    await ownerApi.sendAuthCode({ visitorId: withPw.id, provider: 'email', identityId, purpose: 'delete_account' })
    await ownerApi.requestAccountDeletion(withPw.id, {
      identityId,
      code: env.lastOtpFor('lock-target@example.com', 'delete_account').code,
    })
    const restored = await cleanIpApi.loginWithPassword({ sliceId: withPw.sliceId!, password: PW1 })
    expect(restored.restoredFromDeletion).toBe(true)
    expect(restored.account.status).toBe('active')
    expect(restored.account.deletionScheduledAt).toBeNull()
  })

  it('4. 忘记密码 sendAuthCode(reset_password) + resetPassword：防枚举中立回包、踢全端会话 + gs:rt:kick 与安全通知', async () => {
    const { client: c1, api: api1, account } = await setupAccountWithPassword(env, 'reset-owner@example.com', PW1)
    const c1Token = c1.getCookie('gs_session')!

    // 第二个客户端直登形成第 2 个活跃会话
    const c2 = env.createClient()
    const api2 = c2.api()
    await api2.loginWithPassword({ sliceId: account.sliceId!, password: PW1 })
    const c2Token = c2.getCookie('gs_session')!

    const anonApi = env.createClient().api()

    // 1. 严格防枚举：不存在引力号 / 不存在邮箱 / 真实邮箱 均返回完全相同的中立结构（绝不暴露真实脱敏邮箱）
    const rMissingSlice = await anonApi.sendAuthCode({ account: 'GS88776655', purpose: 'reset_password' })
    const rMissingEmail = await anonApi.sendAuthCode({ account: 'nobody-here@example.com', purpose: 'reset_password' })
    env.advance(AUTH_CODE_COOLDOWN_SECONDS * 1000)
    const rReal = await anonApi.sendAuthCode({ account: account.sliceId!, purpose: 'reset_password' })
    for (const r of [rMissingSlice, rMissingEmail, rReal]) {
      expect(r.cooldownSeconds).toBe(60)
      expect(r.maskedTarget).toBe('已绑定邮箱或手机号')
      expect(typeof r.expiresAt).toBe('string')
      expect(Object.keys(r).sort()).toEqual(['cooldownSeconds', 'expiresAt', 'maskedTarget'])
    }

    // 2. 不存在的账号 & 错误验证码统一 401 field=code
    const errMissing = await catchDataError(
      anonApi.resetPassword({ account: 'GS88776655', code: '123456', password: PW2 }),
    )
    const errWrongOtp = await catchDataError(
      anonApi.resetPassword({ account: account.sliceId!, code: '000000', password: PW2 }),
    )
    expect([errMissing.code, errMissing.field, errMissing.reason]).toEqual(['unauthorized', 'code', '验证码错误或已过期'])
    expect([errWrongOtp.code, errWrongOtp.field, errWrongOtp.reason]).toEqual(['unauthorized', 'code', '验证码错误或已过期'])

    // 3. 监听 gs:rt:kick 频道，校验 resetPassword 踢出全部会话
    const sub = env.redis.duplicate()
    const kicked: string[] = []
    sub.on('message', (_ch, msg) => kicked.push(msg))
    await sub.subscribe(`${env.config.rtChannelPrefix}:kick`)

    try {
      const resetCode = env.lastOtpFor('reset-owner@example.com', 'reset_password').code
      await anonApi.resetPassword({ account: account.sliceId!, code: resetCode, password: PW2 })

      // 两个既有会话均被吊销
      expect(await env.redis.get(`gs:sess:${sha256HexNode(c1Token)}`)).toBeNull()
      expect(await env.redis.get(`gs:sess:${sha256HexNode(c2Token)}`)).toBeNull()
      expect(await env.redis.smembers(`gs:user_sess:${account.id}`)).toEqual([])
      expect((await catchDataError(api1.updateProfile(account.id, { bio: 'dead1' }))).code).toBe('unauthorized')
      expect((await catchDataError(api2.updateProfile(account.id, { bio: 'dead2' }))).code).toBe('unauthorized')

      // 等一小会儿确认 gs:rt:kick 收到踢线广播且不含明文令牌
      await new Promise((r) => setTimeout(r, 80))
      expect(kicked.length).toBeGreaterThanOrEqual(1)
      expect(kicked.join('\n')).not.toContain(c1Token)
      expect(kicked.join('\n')).not.toContain(c2Token)

      // 旧密码失效，新密码直登成功并可见重置安全通知
      expect((await catchDataError(anonApi.loginWithPassword({ sliceId: account.sliceId!, password: PW1 }))).code).toBe(
        'unauthorized',
      )
      const freshClient = env.createClient()
      const freshApi = freshClient.api()
      const relogin = await freshApi.loginWithPassword({ sliceId: account.sliceId!, password: PW2 })
      expect(relogin.account.id).toBe(account.id)
      const notes = await freshApi.listNotifications(account.id, 'system')
      expect(JSON.stringify(notes.items)).toContain('你的登录密码已通过找回密码重置，全部设备已退出，请重新登录')

      // 支持通过邮箱入口重置密码
      env.advance(AUTH_CODE_COOLDOWN_SECONDS * 1000)
      await anonApi.sendAuthCode({ account: 'reset-owner@example.com', purpose: 'reset_password' })
      const emailResetCode = env.lastOtpFor('reset-owner@example.com', 'reset_password').code
      await anonApi.resetPassword({ account: 'reset-owner@example.com', code: emailResetCode, password: PW3 })
      expect((await env.createClient().api().loginWithPassword({ sliceId: account.sliceId!, password: PW3 })).account.id).toBe(
        account.id,
      )
    } finally {
      await sub.unsubscribe()
      sub.disconnect()
    }
  })

  it('5. 会话与 CSRF 防线：写头/Origin/CSRF 校验、Bearer 免 CSRF 通道与 logout 吊销会话', async () => {
    const { client, api, account } = await setupAccountWithPassword(env, 'csrf-sec@example.com', PW1)
    const cookieHeader = client.cookieHeader()
    const csrfToken = client.getCookie('gs_csrf')!
    const sessionToken = client.getCookie('gs_session')!
    expect(csrfToken).toBeTruthy()
    expect(sessionToken).toBeTruthy()

    // 1. 缺 X-GS-Requested-With: fetch -> 403
    const noReqWith = await client.raw('/api/account/profile', {
      method: 'PATCH',
      headers: {
        origin: TEST_ALLOWED_ORIGIN,
        cookie: cookieHeader,
        'x-gs-csrf-token': csrfToken,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ visitorId: account.id, bio: 'bad' }),
    })
    expect(noReqWith.status).toBe(403)
    expect((await noReqWith.json()).error.code).toBe('forbidden')

    // 2. 错误 Origin -> 403
    const badOrigin = await client.raw('/api/account/profile', {
      method: 'PATCH',
      headers: {
        origin: 'https://evil.example',
        'x-gs-requested-with': 'fetch',
        cookie: cookieHeader,
        'x-gs-csrf-token': csrfToken,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ visitorId: account.id, bio: 'bad' }),
    })
    expect(badOrigin.status).toBe(403)

    // 3. 无 Origin 且错误 Referer -> 403
    const badReferer = await client.raw('/api/account/profile', {
      method: 'PATCH',
      headers: {
        referer: 'https://evil.example/phish',
        'x-gs-requested-with': 'fetch',
        cookie: cookieHeader,
        'x-gs-csrf-token': csrfToken,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ visitorId: account.id, bio: 'bad' }),
    })
    expect(badReferer.status).toBe(403)

    // 4. 携带 Cookie 会话但缺失 X-GS-CSRF-Token -> 403
    const noCsrf = await client.raw('/api/account/profile', {
      method: 'PATCH',
      headers: {
        origin: TEST_ALLOWED_ORIGIN,
        'x-gs-requested-with': 'fetch',
        cookie: cookieHeader,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ visitorId: account.id, bio: 'bad' }),
    })
    expect(noCsrf.status).toBe(403)

    // 5. 携带 Cookie 会话但错误 X-GS-CSRF-Token -> 403
    const badCsrf = await client.raw('/api/account/profile', {
      method: 'PATCH',
      headers: {
        origin: TEST_ALLOWED_ORIGIN,
        'x-gs-requested-with': 'fetch',
        cookie: cookieHeader,
        'x-gs-csrf-token': 'tampered-csrf-token',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ visitorId: account.id, bio: 'bad' }),
    })
    expect(badCsrf.status).toBe(403)

    // 6. Authorization: Bearer <token> 通道（无 Cookie、无 X-GS-CSRF-Token）可通过鉴权
    const bearerObservedHeaders: Array<{ cookie: string | null; csrf: string | null; auth: string | null }> = []
    const bareClient = env.createClient({ sendCookies: false })
    const { createHttpApi } = await import('@/data/http')
    const bearerApi = createHttpApi({
      baseUrl: `${env.baseUrl}/api`,
      getBearerToken: () => sessionToken,
      fetch: async (input, init) => {
        const h = new Headers(init?.headers)
        bearerObservedHeaders.push({
          cookie: h.get('cookie'),
          csrf: h.get('x-gs-csrf-token'),
          auth: h.get('authorization'),
        })
        return bareClient.fetch(input, init)
      },
    })

    const updatedByBearer = await bearerApi.updateProfile(account.id, { bio: 'via bearer' })
    expect(updatedByBearer.bio).toBe('via bearer')
    expect(bearerObservedHeaders[0]).toEqual({
      cookie: null,
      csrf: null,
      auth: `Bearer ${sessionToken}`,
    })
    expect((await bearerApi.getAccount(account.id))?.bio).toBe('via bearer')

    // 畸形 Bearer 被拒 401
    const badBearer = await client.raw('/api/account/me', {
      headers: { authorization: 'Bearer non-existent-token' },
    })
    expect(badBearer.status).toBe(401)

    // 7. logout() 立即吊销 Redis 会话，Cookie 与 Bearer 均立即失效
    await api.logout()
    expect(client.getCookie('gs_session')).toBeUndefined()
    expect(client.getCookie('gs_csrf')).toBeUndefined()
    expect(await env.redis.get(`gs:sess:${sha256HexNode(sessionToken)}`)).toBeNull()
    expect(await env.redis.smembers(`gs:user_sess:${account.id}`)).toEqual([])

    const postLogoutCookieRes = await client.raw('/api/account/profile', {
      method: 'PATCH',
      headers: {
        origin: TEST_ALLOWED_ORIGIN,
        'x-gs-requested-with': 'fetch',
        cookie: cookieHeader,
        'x-gs-csrf-token': csrfToken,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ visitorId: account.id, bio: 'after logout' }),
    })
    expect(postLogoutCookieRes.status).toBe(401)

    const postLogoutBearerErr = await catchDataError(bearerApi.updateProfile(account.id, { bio: 'after logout' }))
    expect(postLogoutBearerErr.code).toBe('unauthorized')

    const postLogoutMeRes = await client.raw('/api/account/me', {
      headers: { authorization: `Bearer ${sessionToken}` },
    })
    expect(postLogoutMeRes.status).toBe(401)
  })

  it('6. H-1 回归：loginWithPassword 传入 guestVisitorId 强制校验会话归属与 CSRF', async () => {
    const { account: targetAcc } = await setupAccountWithPassword(env, 'pw-h1@example.com', PW1)

    const guestClient = env.createClient()
    const guestApi = guestClient.api()
    const existingGuest = await guestApi.ensureVisitor({ name: '密码合并游客', ageConfirmedAt: env.isoNow() })
    await env.pool.query('UPDATE users SET bio = $2 WHERE id = $1', [existingGuest.id, '密码合并游客简介'])
    const guestToken = guestClient.getCookie('gs_session')!

    const otherClient = env.createClient()
    const otherApi = otherClient.api()
    await otherApi.ensureVisitor({ name: '其他访客' })

    const anonApi = env.createClient().api()

    // 1. 未登录（mergeGuestData true/false）-> 401 unauthorized
    for (const mergeGuestData of [true, false] as const) {
      const anonErr = await catchDataError(
        anonApi.loginWithPassword({
          sliceId: targetAcc.sliceId!,
          password: PW1,
          guestVisitorId: existingGuest.id,
          mergeGuestData,
        }),
      )
      expect(anonErr.code, `mergeGuestData=${String(mergeGuestData)}`).toBe('unauthorized')
    }

    // 2. 持有他人会话 -> 401 unauthorized
    const otherErr = await catchDataError(
      otherApi.loginWithPassword({
        sliceId: targetAcc.sliceId!,
        password: PW1,
        guestVisitorId: existingGuest.id,
        mergeGuestData: true,
      }),
    )
    expect(otherErr.code).toBe('unauthorized')

    // 3. 持有该游客 Cookie 但缺少 X-GS-CSRF-Token -> 403 forbidden
    const missingCsrfRes = await guestClient.raw('/api/auth/password/login', {
      method: 'POST',
      headers: {
        origin: TEST_ALLOWED_ORIGIN,
        'x-gs-requested-with': 'fetch',
        cookie: guestClient.cookieHeader(),
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        sliceId: targetAcc.sliceId!,
        password: PW1,
        guestVisitorId: existingGuest.id,
        mergeGuestData: true,
      }),
    })
    expect(missingCsrfRes.status).toBe(403)
    expect((await missingCsrfRes.json()).error.code).toBe('forbidden')

    // 原游客与 Redis 会话均完好无损，正式账号未受污染
    const dbGuest = (
      await env.pool.query<{ is_registered: boolean; bio: string }>(
        'SELECT is_registered, bio FROM users WHERE id = $1',
        [existingGuest.id],
      )
    ).rows[0]
    expect(dbGuest).toEqual({ is_registered: false, bio: '密码合并游客简介' })
    expect((await env.pool.query<{ bio: string }>('SELECT bio FROM users WHERE id = $1', [targetAcc.id])).rows[0]!.bio).toBe('')
    expect(await env.redis.get(`gs:sess:${sha256HexNode(guestToken)}`)).not.toBeNull()

    // 4. 正向对照：游客本人持有 Cookie + CSRF 正常完成合并
    const okMerged = await guestApi.loginWithPassword({
      sliceId: targetAcc.sliceId!,
      password: PW1,
      guestVisitorId: existingGuest.id,
      mergeGuestData: true,
    })
    expect(okMerged.migratedFromVisitorId).toBe(existingGuest.id)
    expect(okMerged.account.bio).toBe('密码合并游客简介')
    expect(await env.redis.get(`gs:sess:${sha256HexNode(guestToken)}`)).toBeNull()
  })
})
