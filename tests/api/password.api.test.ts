import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import {
  AUTH_CODE_COOLDOWN_SECONDS,
  DataError,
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

describe('密码安全与会话/CSRF 防线（真实 PG + Redis）', () => {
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

  it('setPassword：Argon2id 落库、踢掉其他客户端旧会话、作废未用 password_login OTP 与旧票据', async () => {
    const { client: c1, api: api1, account, identityId } = await setupAccountWithPassword(env, 'pw-kick@example.com', PW1)

    // 验证 Argon2id 参数与零明文
    const row = (await env.pool.query<{ password_hash: string }>('SELECT password_hash FROM users WHERE id = $1', [account.id]))
      .rows[0]!
    expect(row.password_hash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/)
    expect(row.password_hash).not.toContain(PW1)
    expect(account.hasPassword).toBe(true)
    expect(account.passwordUpdatedAt).not.toBeNull()
    expect(JSON.stringify(account)).not.toContain(PW1)
    expect(JSON.stringify(account)).not.toContain('argon2id')

    // 第二个客户端登录同一账号（形成第 2 个 Redis 会话）
    const c2 = env.createClient()
    const api2 = c2.api()
    env.advance(AUTH_CODE_COOLDOWN_SECONDS * 1000)
    await api2.sendAuthCode({ provider: 'email', identifier: 'pw-kick@example.com', purpose: 'login_or_register' })
    await api2.authenticateWithCode({
      provider: 'email',
      identifier: 'pw-kick@example.com',
      code: env.lastOtpFor('pw-kick@example.com', 'login_or_register').code,
    })
    const c2Token = c2.getCookie('gs_session')!
    expect(await env.redis.get(`gs:sess:${sha256HexNode(c2Token)}`)).not.toBeNull()
    expect((await api2.getAccount(account.id))?.id).toBe(account.id)

    // 先起一张旧的 password_login 票据并发出 password_login OTP
    const c3 = env.createClient()
    const api3 = c3.api()
    const started = await api3.startPasswordLogin({ sliceId: account.sliceId!, password: PW1 })
    env.advance(AUTH_CODE_COOLDOWN_SECONDS * 1000)
    await api3.sendAuthCode({
      provider: 'email',
      identityId,
      purpose: 'password_login',
      loginTicket: started.loginTicket,
    })
    const oldLoginOtp = env.lastOtpFor('pw-kick@example.com', 'password_login').code
    expect(await env.redis.get(`gs:pw_ticket:${sha256HexNode(started.loginTicket)}`)).not.toBeNull()

    // c1 改密：应保留 c1 自己会话，踢掉 c2，并作废 started.loginTicket 与 oldLoginOtp
    env.advance(AUTH_CODE_COOLDOWN_SECONDS * 1000)
    await api1.sendAuthCode({ visitorId: account.id, provider: 'email', identityId, purpose: 'set_password' })
    const updated = await api1.setPassword(account.id, {
      identityId,
      code: env.lastOtpFor('pw-kick@example.com', 'set_password').code,
      password: PW2,
    })
    expect(updated.hasPassword).toBe(true)

    // c1 依然有效
    expect(await env.redis.get(`gs:sess:${sha256HexNode(c1.getCookie('gs_session')!)}`)).not.toBeNull()
    expect((await api1.updateProfile(account.id, { bio: 'c1 still alive' })).bio).toBe('c1 still alive')

    // c2 会话已被 Redis 吊销
    expect(await env.redis.get(`gs:sess:${sha256HexNode(c2Token)}`)).toBeNull()
    const c2Err = await catchDataError(api2.updateProfile(account.id, { bio: 'should fail' }))
    expect(c2Err.code).toBe('unauthorized')

    // 旧票据与未用 password_login OTP 均已清理作废
    expect(await env.redis.get(`gs:pw_ticket:${sha256HexNode(started.loginTicket)}`)).toBeNull()
    const ticketErr = await catchDataError(
      api3.completePasswordLogin({ loginTicket: started.loginTicket, identityId, code: oldLoginOtp }),
    )
    expect(ticketErr.code).toBe('unauthorized')

    const resendTicketErr = await catchDataError(
      api3.sendAuthCode({ provider: 'email', identityId, purpose: 'password_login', loginTicket: started.loginTicket }),
    )
    expect(resendTicketErr.code).toBe('unauthorized')
  })

  it('历史 pbkdf2-sha256$ 兼容登录后自动重哈希升级为 $argon2id$', async () => {
    const { api, account, identityId } = await setupAccountWithPassword(env, 'legacy-kdf@example.com', PW1)

    const legacyHash = hashPassword('LegacyPass123')
    expect(legacyHash.startsWith('pbkdf2-sha256$10000$')).toBe(true)
    await env.pool.query('UPDATE users SET password_hash = $2 WHERE id = $1', [account.id, legacyHash])

    // 1. 历史密码能通过 startPasswordLogin，且 DB 自动升级为 argon2id
    const loginClient = env.createClient()
    const loginApi = loginClient.api()
    const step1 = await loginApi.startPasswordLogin({ sliceId: account.sliceId!, password: 'LegacyPass123' })
    expect(step1.loginTicket).toBeTruthy()

    const upgradedRow = (
      await env.pool.query<{ password_hash: string }>('SELECT password_hash FROM users WHERE id = $1', [account.id])
    ).rows[0]!
    expect(upgradedRow.password_hash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/)

    // 2. 完成第二步验证码登录，且再次用同密码登录仍可通过升级后的 Argon2id 哈希
    env.advance(AUTH_CODE_COOLDOWN_SECONDS * 1000)
    await loginApi.sendAuthCode({
      provider: 'email',
      identityId,
      purpose: 'password_login',
      loginTicket: step1.loginTicket,
    })
    const completed = await loginApi.completePasswordLogin({
      loginTicket: step1.loginTicket,
      identityId,
      code: env.lastOtpFor('legacy-kdf@example.com', 'password_login').code,
    })
    expect(completed.account.id).toBe(account.id)
    expect((await api.getAccount(account.id))?.hasPassword).toBe(true)

    const step1Again = await env.createClient().api().startPasswordLogin({
      sliceId: account.sliceId!,
      password: 'LegacyPass123',
    })
    expect(step1Again.loginTicket).toBeTruthy()
  })

  it('startPasswordLogin 防枚举、单号 5 次/15m 锁（含不存在的号）、成功清零、按 IP 20 次/15m 喷洒锁与冷静期恢复', async () => {
    // 准备 1 个已设密码账号 + 1 个未设密码账号
    const { api: ownerApi, account: withPw, identityId } = await setupAccountWithPassword(env, 'lock-target@example.com', PW1)
    const guestNoPw = await env.createClient().api()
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
    const eMissing = await catchDataError(api.startPasswordLogin({ sliceId: 'GS99887766', password: PW1 }))
    const eNoPw = await catchDataError(api.startPasswordLogin({ sliceId: noPwAcc.sliceId!, password: PW1 }))
    const eWrong = await catchDataError(api.startPasswordLogin({ sliceId: withPw.sliceId!, password: 'WrongPass1' }))
    expect([eMissing.code, eMissing.field, eMissing.reason]).toEqual(['unauthorized', 'password', '引力号或密码错误'])
    expect([eNoPw.code, eNoPw.field, eNoPw.reason]).toEqual(['unauthorized', 'password', '引力号或密码错误'])
    expect([eWrong.code, eWrong.field, eWrong.reason]).toEqual(['unauthorized', 'password', '引力号或密码错误'])

    // 2. 单号成功清零失败计数：先再错 3 次（累计 4 次），第 5 次输对 -> 成功并清零；再错 4 次仍不锁
    for (let i = 0; i < 3; i += 1) {
      await catchDataError(api.startPasswordLogin({ sliceId: withPw.sliceId!, password: 'WrongPass1' }))
    }
    const okBeforeLock = await api.startPasswordLogin({ sliceId: withPw.sliceId!, password: PW1 })
    expect(okBeforeLock.loginTicket).toBeTruthy()
    for (let i = 0; i < 4; i += 1) {
      await catchDataError(api.startPasswordLogin({ sliceId: withPw.sliceId!, password: 'WrongPass1' }))
    }

    // 第 5 次再错 -> 触发单引力号 15 分钟锁（即使第 6 次输对密码也拦截）
    await catchDataError(api.startPasswordLogin({ sliceId: withPw.sliceId!, password: 'WrongPass1' }))
    const lockedErr = await catchDataError(api.startPasswordLogin({ sliceId: withPw.sliceId!, password: PW1 }))
    expect([lockedErr.code, lockedErr.field]).toEqual(['rate_limited', 'password'])

    // 不存在的引力号同样触发 5 次/15m 锁
    for (let i = 0; i < PASSWORD_LOGIN_MAX_FAILURES - 1; i += 1) {
      await catchDataError(api.startPasswordLogin({ sliceId: 'GS99887766', password: PW1 }))
    }
    const ghostLockedErr = await catchDataError(api.startPasswordLogin({ sliceId: 'GS99887766', password: PW1 }))
    expect([ghostLockedErr.code, ghostLockedErr.field]).toEqual(['rate_limited', 'password'])

    // 推进 15 分钟解锁
    env.advance(PASSWORD_LOGIN_LOCK_MS)
    expect((await api.startPasswordLogin({ sliceId: withPw.sliceId!, password: PW1 })).loginTicket).toBeTruthy()

    // 3. 按 IP 跨不同引力号 20 次/15m 喷洒锁（code-v1.1-6b M-1）
    const sprayIpClient = env.createClient({ extraHeaders: { 'x-forwarded-for': '203.0.113.55' } })
    const sprayApi = sprayIpClient.api()
    const sprayTargets = ['GS10001001', 'GS10001002', 'GS10001003', 'GS10001004', 'GS10001005']
    for (const sid of sprayTargets) {
      for (let attempt = 0; attempt < 4; attempt += 1) {
        const err = await catchDataError(sprayApi.startPasswordLogin({ sliceId: sid, password: 'WrongPass1' }))
        expect(err.code).toBe('unauthorized')
      }
    }
    // 同 IP 对从未输错的合法账号（正确密码）发起第 21 次请求 -> 被 IP 喷洒锁拦截
    const ipLockedErr = await catchDataError(sprayApi.startPasswordLogin({ sliceId: withPw.sliceId!, password: PW1 }))
    expect([ipLockedErr.code, ipLockedErr.field]).toEqual(['rate_limited', 'password'])

    // 其他 IP 不受影响，用正确密码可正常通过
    const cleanIpApi = env.createClient({ extraHeaders: { 'x-forwarded-for': '198.51.100.88' } }).api()
    const cleanStep1 = await cleanIpApi.startPasswordLogin({ sliceId: withPw.sliceId!, password: PW1 })
    expect(cleanStep1.loginTicket).toBeTruthy()

    // 推进 15 分钟后原 IP 喷洒锁释放
    env.advance(PASSWORD_LOGIN_LOCK_MS)
    expect((await sprayApi.startPasswordLogin({ sliceId: withPw.sliceId!, password: PW1 })).loginTicket).toBeTruthy()

    // 4. 注销冷静期账号通过密码登录自动恢复
    env.advance(AUTH_CODE_COOLDOWN_SECONDS * 1000)
    await ownerApi.sendAuthCode({ visitorId: withPw.id, provider: 'email', identityId, purpose: 'delete_account' })
    await ownerApi.requestAccountDeletion(withPw.id, {
      identityId,
      code: env.lastOtpFor('lock-target@example.com', 'delete_account').code,
    })
    const coolingStep1 = await cleanIpApi.startPasswordLogin({ sliceId: withPw.sliceId!, password: PW1 })
    env.advance(AUTH_CODE_COOLDOWN_SECONDS * 1000)
    await cleanIpApi.sendAuthCode({
      provider: 'email',
      identityId,
      purpose: 'password_login',
      loginTicket: coolingStep1.loginTicket,
    })
    const restored = await cleanIpApi.completePasswordLogin({
      loginTicket: coolingStep1.loginTicket,
      identityId,
      code: env.lastOtpFor('lock-target@example.com', 'password_login').code,
    })
    expect(restored.restoredFromDeletion).toBe(true)
    expect(restored.account.status).toBe('active')
    expect(restored.account.deletionScheduledAt).toBeNull()
  })

  it('会话与 CSRF 防线：写头/Origin/CSRF 校验、Bearer 免 CSRF 通道与 logout 吊销会话', async () => {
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

    // 旧 Cookie 与旧 Bearer 均被拒绝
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

  it('H-1 回归：completePasswordLogin 传入 guestVisitorId 强制校验会话归属与 CSRF', async () => {
    const { account: targetAcc, identityId } = await setupAccountWithPassword(env, 'pw-h1@example.com', PW1)

    const guestClient = env.createClient()
    const guestApi = guestClient.api()
    const existingGuest = await guestApi.ensureVisitor({ name: '密码合并游客', ageConfirmedAt: env.isoNow() })
    await guestApi.updateProfile(existingGuest.id, { bio: '密码合并游客简介' })
    const guestToken = guestClient.getCookie('gs_session')!

    const otherClient = env.createClient()
    const otherApi = otherClient.api()
    await otherApi.ensureVisitor({ name: '其他访客' })

    const anonClient = env.createClient()
    const anonApi = anonClient.api()
    const step1 = await anonApi.startPasswordLogin({ sliceId: targetAcc.sliceId!, password: PW1 })
    env.advance(AUTH_CODE_COOLDOWN_SECONDS * 1000)
    await anonApi.sendAuthCode({
      provider: 'email',
      identityId,
      purpose: 'password_login',
      loginTicket: step1.loginTicket,
    })
    const otpCode = env.lastOtpFor('pw-h1@example.com', 'password_login').code

    // 1. 未登录（mergeGuestData true/false）-> 401 unauthorized
    for (const mergeGuestData of [true, false] as const) {
      const anonErr = await catchDataError(
        anonApi.completePasswordLogin({
          loginTicket: step1.loginTicket,
          identityId,
          code: otpCode,
          guestVisitorId: existingGuest.id,
          mergeGuestData,
        }),
      )
      expect(anonErr.code, `mergeGuestData=${String(mergeGuestData)}`).toBe('unauthorized')
    }

    // 2. 持有他人会话 -> 401 unauthorized
    const otherErr = await catchDataError(
      otherApi.completePasswordLogin({
        loginTicket: step1.loginTicket,
        identityId,
        code: otpCode,
        guestVisitorId: existingGuest.id,
        mergeGuestData: true,
      }),
    )
    expect(otherErr.code).toBe('unauthorized')

    // 3. 持有该游客 Cookie 但缺少 X-GS-CSRF-Token -> 403 forbidden
    const missingCsrfRes = await guestClient.raw('/api/auth/password/complete', {
      method: 'POST',
      headers: {
        origin: TEST_ALLOWED_ORIGIN,
        'x-gs-requested-with': 'fetch',
        cookie: guestClient.cookieHeader(),
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        loginTicket: step1.loginTicket,
        identityId,
        code: otpCode,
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
    const okMerged = await guestApi.completePasswordLogin({
      loginTicket: step1.loginTicket,
      identityId,
      code: otpCode,
      guestVisitorId: existingGuest.id,
      mergeGuestData: true,
    })
    expect(okMerged.migratedFromVisitorId).toBe(existingGuest.id)
    expect(okMerged.account.bio).toBe('密码合并游客简介')
    expect(await env.redis.get(`gs:sess:${sha256HexNode(guestToken)}`)).toBeNull()
  })
})
