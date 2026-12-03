import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import {
  ACCOUNT_DELETION_COOLING_MS,
  AUTH_CODE_COOLDOWN_SECONDS,
  AUTH_CODE_HOURLY_LIMIT,
  AUTH_CODE_TTL_MS,
  DataError,
  NICKNAME_CHANGE_WINDOW_MS,
  SLICE_ID_PATTERN,
  hashIdentifier,
  isReservedSliceId,
} from '@/data'
import { sha256Hex } from '@/lib/hash'

import { decryptText, hmacSha256Hex, sha256HexNode } from '../../server/src/security/crypto'
import {
  TEST_ADMIN_TOKEN,
  TEST_AUTH_PEPPER,
  TEST_ENC_KEY_HEX,
  createTestServer,
  waitForMailpitOtp,
  type TestHttpClient,
  type TestServerContext,
} from './helpers'

async function catchDataError(p: Promise<unknown>): Promise<DataError> {
  try {
    await p
  } catch (err) {
    expect(err).toBeInstanceOf(DataError)
    return err as DataError
  }
  throw new Error('预期 reject DataError')
}

async function registerEmailAccount(
  env: TestServerContext,
  email: string,
  opts: { client?: TestHttpClient; nickname?: string } = {},
) {
  const client = opts.client ?? env.createClient()
  const api = client.api()
  const guest = await api.ensureVisitor({ ageConfirmedAt: env.isoNow() })
  await api.sendAuthCode({ visitorId: guest.id, provider: 'email', identifier: email, purpose: 'upgrade' })
  const code = env.lastOtpFor(email.trim().toLowerCase(), 'upgrade').code
  const account = await api.upgradeGuestAccount(guest.id, {
    provider: 'email',
    identifier: email,
    code,
    nickname: opts.nickname,
  })
  return { client, api, account }
}

describe('1. 真实 Mailpit SMTP 邮件收码闭环（无 otpObserver）', () => {
  let env: TestServerContext

  beforeAll(async () => {
    env = await createTestServer({ withOtpObserver: false })
  })

  beforeEach(async () => {
    await env.resetState()
  })

  afterAll(async () => {
    await env.close()
  })

  it('sendAuthCode 响应绝不含 demoCode，通过 Mailpit 收取真邮件验证码完成注册', async () => {
    const rawBodies: string[] = []
    const baseClient = env.createClient()
    const spyFetch: typeof fetch = async (input, init) => {
      const res = await baseClient.fetch(input, init)
      if (String(input).endsWith('/auth/codes')) {
        const cloned = res.clone()
        rawBodies.push(await cloned.text())
      }
      return res
    }
    const api = baseClient.api()
    // 直接驱动 createHttpApi + spyFetch，同时验证原始 HTTP 响应体不含 demoCode
    const { createHttpApi } = await import('@/data/http')
    const trackedApi = createHttpApi({ baseUrl: `${env.baseUrl}/api`, fetch: spyFetch })

    const email = 'Alice.Z@example.com'
    const sendRes = await trackedApi.sendAuthCode({
      provider: 'email',
      identifier: email,
      purpose: 'login_or_register',
    })

    expect('demoCode' in sendRes).toBe(false)
    expect(sendRes.demoCode).toBeUndefined()
    expect(sendRes.maskedTarget).toBe('a***z@example.com')
    expect(sendRes.cooldownSeconds).toBe(AUTH_CODE_COOLDOWN_SECONDS)
    expect(rawBodies).toHaveLength(1)
    expect(rawBodies[0]).not.toContain('demoCode')

    const mail = await waitForMailpitOtp('alice.z@example.com')
    expect(mail.code).toMatch(/^\d{6}$/)
    expect(mail.subject).toContain(mail.code)
    expect(mail.text).toContain(mail.code)

    const auth = await trackedApi.authenticateWithCode({
      provider: 'email',
      identifier: email,
      code: mail.code,
      ageConfirmed: true,
    })

    expect(auth.isNewAccount).toBe(true)
    expect(auth.restoredFromDeletion).toBe(false)
    expect(auth.account.isRegistered).toBe(true)
    expect(auth.account.status).toBe('active')
    expect(auth.account.sliceId).toMatch(SLICE_ID_PATTERN)
    expect(isReservedSliceId(auth.account.sliceId!)).toBe(false)
    expect(auth.account.identities).toHaveLength(1)
    expect(auth.account.identities[0]!.maskedIdentifier).toBe('a***z@example.com')
    expect(JSON.stringify(auth)).not.toContain('alice.z@example.com')

    // 确认无 otpObserver 时手机通道明确拒绝 501
    const phoneErr = await catchDataError(
      api.sendAuthCode({ provider: 'phone', identifier: '13800138000', purpose: 'login_or_register' }),
    )
    expect(phoneErr.code).toBe('not_implemented')
  })
})

describe('2. 账号体系完整契约与数据库/Redis 安全集成', () => {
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

  it('访客创建、查询与代号修改（游客不限频、敏感词拦截、正式账号 30 天 2 次限频与恢复）', async () => {
    const client = env.createClient()
    const api = client.api()

    const v = await api.ensureVisitor({ name: '初来乍到', ageConfirmedAt: env.isoNow() })
    expect(v.name).toBe('初来乍到')
    expect(v.isDemo).toBe(false)
    expect(await api.getVisitor(v.id)).toEqual(v)
    expect(await api.getVisitor('00000000-0000-4000-8000-000000000999')).toBeNull()

    // 幂等复用
    expect(await api.ensureVisitor({ id: v.id })).toEqual(v)

    // V1.3-3：游客改名被拒 403 auth_required（敏感词校验在正式账号改名路径上执行）
    const guestRenameErr = await catchDataError(api.updateVisitorName(v.id, '游客一'))
    expect(guestRenameErr.code).toBe('auth_required')

    await api.sendAuthCode({ visitorId: v.id, provider: 'email', identifier: 'quota@example.com', purpose: 'upgrade' })
    const upgraded = await api.upgradeGuestAccount(v.id, {
      provider: 'email',
      identifier: 'quota@example.com',
      code: env.lastOtpFor('quota@example.com', 'upgrade').code,
      nickname: '正式初始名',
    })
    expect(upgraded.nicknameQuota).toEqual({ limit: 2, remaining: 2, nextAvailableAt: null })

    // 正式账号敏感词拒收（不耗配额）
    const badName = await catchDataError(api.updateVisitorName(v.id, '来赌博吗'))
    expect([badName.code, badName.field]).toEqual(['invalid_input', 'name'])
    expect((await api.getAccount(v.id))?.nicknameQuota.remaining).toBe(2)

    // 改 2 次用尽配额
    await api.updateVisitorName(v.id, '第一次改名')
    expect((await api.getAccount(v.id))?.nicknameQuota.remaining).toBe(1)

    await api.updateVisitorName(v.id, '第二次改名')
    const afterTwo = await api.getAccount(v.id)
    expect(afterTwo?.nicknameQuota.remaining).toBe(0)
    expect(afterTwo?.nicknameQuota.nextAvailableAt).not.toBeNull()

    // 相同名字不耗配额
    expect((await api.updateVisitorName(v.id, '第二次改名')).name).toBe('第二次改名')

    // 第 3 次 429
    const limitErr = await catchDataError(api.updateVisitorName(v.id, '第三次改名'))
    expect([limitErr.code, limitErr.field]).toEqual(['rate_limited', 'name'])

    // 推进 30 天配额恢复
    env.advance(NICKNAME_CHANGE_WINDOW_MS)
    const recovered = await api.updateVisitorName(v.id, '三十天后改名')
    expect(recovered.name).toBe('三十天后改名')
    expect((await api.getAccount(v.id))?.nicknameQuota.remaining).toBe(1)
  })

  it('sendAuthCode 权限守卫、60s 冷却、10 次/h、5 分钟过期、5 次输错作废与并发原子消费', async () => {
    const anonClient = env.createClient()
    const anonApi = anonClient.api()

    // 未登录禁止发受保护用途验证码
    for (const purpose of ['upgrade', 'bind', 'rebind_bind_new', 'rebind_verify_old', 'unbind', 'delete_account'] as const) {
      const err = await catchDataError(
        anonApi.sendAuthCode({ provider: 'email', identifier: 'auth@example.com', purpose }),
      )
      expect(err.code, purpose).toBe('unauthorized')
    }

    // 未开放渠道返回 not_implemented
    const wechatErr = await catchDataError(
      anonApi.sendAuthCode({ provider: 'wechat_mp', identifier: 'openid-1', purpose: 'login_or_register' }),
    )
    expect(wechatErr.code).toBe('not_implemented')

    // 60s 冷却 + 10 次/h 上限
    const target = 'ratelimit@example.com'
    await anonApi.sendAuthCode({ provider: 'email', identifier: target, purpose: 'login_or_register' })
    env.advance((AUTH_CODE_COOLDOWN_SECONDS - 1) * 1000)
    const coolErr = await catchDataError(
      anonApi.sendAuthCode({ provider: 'email', identifier: target, purpose: 'login_or_register' }),
    )
    expect([coolErr.code, coolErr.field]).toEqual(['rate_limited', 'code'])

    for (let i = 1; i < AUTH_CODE_HOURLY_LIMIT; i += 1) {
      env.advance(AUTH_CODE_COOLDOWN_SECONDS * 1000)
      await anonApi.sendAuthCode({ provider: 'email', identifier: target, purpose: 'login_or_register' })
    }
    env.advance(AUTH_CODE_COOLDOWN_SECONDS * 1000)
    const hourlyErr = await catchDataError(
      anonApi.sendAuthCode({ provider: 'email', identifier: target, purpose: 'login_or_register' }),
    )
    expect([hourlyErr.code, hourlyErr.field]).toEqual(['rate_limited', 'code'])

    // 推进 1 小时恢复
    env.advance(60 * 60 * 1000)
    await anonApi.sendAuthCode({ provider: 'email', identifier: target, purpose: 'login_or_register' })

    // 5 分钟过期
    const expiredCode = env.lastOtpFor(target, 'login_or_register').code
    env.advance(AUTH_CODE_TTL_MS)
    const expErr = await catchDataError(
      anonApi.authenticateWithCode({ provider: 'email', identifier: target, code: expiredCode, ageConfirmed: true }),
    )
    expect([expErr.code, expErr.field, expErr.reason]).toEqual(['invalid_input', 'code', '验证码已过期，请重新获取'])

    // 连续 5 次输错后正确码亦作废
    const lockTarget = 'attempts@example.com'
    await anonApi.sendAuthCode({ provider: 'email', identifier: lockTarget, purpose: 'login_or_register' })
    const validCode = env.lastOtpFor(lockTarget, 'login_or_register').code
    const wrongCode = validCode === '000000' ? '111111' : '000000'
    for (let i = 0; i < 5; i += 1) {
      const e = await catchDataError(
        anonApi.authenticateWithCode({ provider: 'email', identifier: lockTarget, code: wrongCode, ageConfirmed: true }),
      )
      expect([e.code, e.field, e.reason]).toEqual(['invalid_input', 'code', '验证码错误，请核对后重试'])
    }
    const lockedErr = await catchDataError(
      anonApi.authenticateWithCode({ provider: 'email', identifier: lockTarget, code: validCode, ageConfirmed: true }),
    )
    expect([lockedErr.code, lockedErr.field, lockedErr.reason]).toEqual(['invalid_input', 'code', '验证码错误次数过多，请重新获取'])

    // 一次性原子消费：Promise.all 并发提交同一个 OTP 仅 1 次成功
    const raceTarget = 'atomic-race@example.com'
    await anonApi.sendAuthCode({ provider: 'email', identifier: raceTarget, purpose: 'login_or_register' })
    const raceCode = env.lastOtpFor(raceTarget, 'login_or_register').code
    const results = await Promise.allSettled(
      Array.from({ length: 6 }, () =>
        env.createClient().api().authenticateWithCode({
          provider: 'email',
          identifier: raceTarget,
          code: raceCode,
          ageConfirmed: true,
        }),
      ),
    )
    const fulfilled = results.filter((r) => r.status === 'fulfilled')
    const rejected = results.filter((r) => r.status === 'rejected')
    expect(fulfilled).toHaveLength(1)
    expect(rejected).toHaveLength(5)
  })

  it('游客原地升级（不耗改名配额、VisitorPublic 兼容）与登录无损合并游客资料并作废旧会话', async () => {
    // 1. 游客原地升级 & VisitorPublic 4 键 / 可选键兼容
    const guestClient = env.createClient()
    const guestApi = guestClient.api()
    const guest = await guestApi.ensureVisitor({ name: '老游客', ageConfirmedAt: env.isoNow() })

    const guestProfileBefore = await guestApi.getUserProfile(guest.id, guest.id)
    expect(Object.keys(guestProfileBefore!.visitor).sort()).toEqual(['avatarSeed', 'id', 'isDemo', 'name'])

    await guestApi.sendAuthCode({
      visitorId: guest.id,
      provider: 'email',
      identifier: 'upgrade@example.com',
      purpose: 'upgrade',
    })
    const upgraded = await guestApi.upgradeGuestAccount(guest.id, {
      provider: 'email',
      identifier: 'upgrade@example.com',
      code: env.lastOtpFor('upgrade@example.com', 'upgrade').code,
      nickname: '升级昵称',
    })
    expect(upgraded.id).toBe(guest.id)
    expect(upgraded.name).toBe('升级昵称')
    expect(upgraded.nicknameQuota.remaining).toBe(2)

    const regProfile = await guestApi.getUserProfile(upgraded.id, upgraded.sliceId!)
    expect(Object.keys(regProfile!.visitor).sort()).toEqual(['avatarSeed', 'id', 'isDemo', 'name', 'sliceId'])
    await guestApi.updateProfile(upgraded.id, { avatarUrl: 'idb:avatar-u1' })
    const withAvatarProfile = await guestApi.getUserProfile(upgraded.id, upgraded.sliceId!)
    expect(Object.keys(withAvatarProfile!.visitor).sort()).toEqual(['avatarSeed', 'avatarUrl', 'id', 'isDemo', 'name', 'sliceId'])

    // 2. authenticateWithCode 合并游客资料与吊销旧游客会话
    const { account: targetAcc } = await registerEmailAccount(env, 'merge-target@example.com')
    expect(targetAcc.bio).toBe('')
    expect(targetAcc.avatarUrl).toBeNull()

    const g2Client = env.createClient()
    const g2Api = g2Client.api()
    const g2 = await g2Api.ensureVisitor({ ageConfirmedAt: env.isoNow() })
    // V1.3-3：新游客不可调用 updateProfile（403 auth_required）；直插历史游客资料验证 mergeGuestTx 向后兼容迁移
    expect((await catchDataError(g2Api.updateProfile(g2.id, { bio: '被拦' }))).code).toBe('auth_required')
    await env.pool.query('UPDATE users SET bio = $2, avatar_url = $3 WHERE id = $1', [g2.id, '合并过来的简介', 'idb:avatar-g2'])

    // 单独客户端持 g2 旧 token 验证合并后被吊销
    const g2Token = g2Client.getCookie('gs_session')!
    const g2OldBearerApi = env.createClient({ sendCookies: false }).api({ getBearerToken: () => g2Token })

    await g2Api.sendAuthCode({ provider: 'email', identifier: 'merge-target@example.com', purpose: 'login_or_register' })
    const merged = await g2Api.authenticateWithCode({
      provider: 'email',
      identifier: 'merge-target@example.com',
      code: env.lastOtpFor('merge-target@example.com', 'login_or_register').code,
      guestVisitorId: g2.id,
      mergeGuestData: true,
    })
    expect(merged.isNewAccount).toBe(false)
    expect(merged.migratedFromVisitorId).toBe(g2.id)
    expect(merged.account.id).toBe(targetAcc.id)
    expect(merged.account.bio).toBe('合并过来的简介')
    expect(merged.account.avatarUrl).toBe('idb:avatar-g2')

    const dbGuest = await env.pool.query('SELECT id FROM users WHERE id = $1', [g2.id])
    expect(dbGuest.rows).toHaveLength(0)

    const oldSessErr = await catchDataError(g2OldBearerApi.updateProfile(g2.id, { bio: 'should fail' }))
    expect(oldSessErr.code).toBe('unauthorized')

    // 3. mergeGuestData: false 不合并也不删游客
    const g3Client = env.createClient()
    const g3Api = g3Client.api()
    const g3 = await g3Api.ensureVisitor({ ageConfirmedAt: env.isoNow() })
    env.advance(AUTH_CODE_COOLDOWN_SECONDS * 1000)
    await g3Api.sendAuthCode({ provider: 'email', identifier: 'merge-target@example.com', purpose: 'login_or_register' })
    const noMerge = await g3Api.authenticateWithCode({
      provider: 'email',
      identifier: 'merge-target@example.com',
      code: env.lastOtpFor('merge-target@example.com', 'login_or_register').code,
      guestVisitorId: g3.id,
      mergeGuestData: false,
    })
    expect(noMerge.migratedFromVisitorId).toBeNull()
    expect((await env.pool.query('SELECT id FROM users WHERE id = $1', [g3.id])).rows).toHaveLength(1)
  })

  it('绑定 / 两步换绑（冲突不伤原绑定）/ 解绑（至少留 1 种）', async () => {
    const { api, account } = await registerEmailAccount(env, 'bind-main@example.com')
    const { account: other } = await registerEmailAccount(env, 'bind-other@example.com')

    // 1. 补绑手机号
    await api.sendAuthCode({
      visitorId: account.id,
      provider: 'phone',
      identifier: '13800138011',
      purpose: 'bind',
    })
    const afterBind = await api.bindIdentity(account.id, {
      provider: 'phone',
      identifier: '13800138011',
      code: env.lastOtpFor('13800138011', 'bind').code,
    })
    expect(afterBind.identities).toHaveLength(2)
    const emailIdentity = afterBind.identities.find((i) => i.provider === 'email')!
    const phoneIdentity = afterBind.identities.find((i) => i.provider === 'phone')!

    // 同类型再次绑定被拒
    const dupTypeErr = await catchDataError(
      api.sendAuthCode({ visitorId: account.id, provider: 'phone', identifier: '13800138012', purpose: 'bind' }),
    )
    expect(dupTypeErr.code).toBe('conflict')

    // 2. 两步换绑邮箱：冲突不伤原绑定
    await api.sendAuthCode({
      visitorId: account.id,
      provider: 'email',
      identityId: emailIdentity.id,
      purpose: 'rebind_verify_old',
    })
    const { rebindTicket } = await api.verifyOldIdentityForRebind(account.id, {
      identityId: emailIdentity.id,
      code: env.lastOtpFor('bind-main@example.com', 'rebind_verify_old').code,
    })

    // 冲突 1：新邮箱与当前相同
    const sameErr = await catchDataError(
      api.sendAuthCode({
        visitorId: account.id,
        provider: 'email',
        identifier: 'bind-main@example.com',
        purpose: 'rebind_bind_new',
      }),
    )
    expect([sameErr.code, sameErr.field]).toEqual(['conflict', 'email'])

    // 冲突 2：新邮箱已被他人占用（含绕过 sendAuthCode 直接提交 confirm）
    const conflictErr = await catchDataError(
      api.rebindIdentity(account.id, {
        identityId: emailIdentity.id,
        rebindTicket,
        newIdentifier: 'bind-other@example.com',
        code: '123456',
      }),
    )
    expect([conflictErr.code, conflictErr.field]).toEqual(['conflict', 'email'])
    expect(other.id).not.toBe(account.id)

    // 冲突 3：错误 ticket
    const badTicketErr = await catchDataError(
      api.rebindIdentity(account.id, {
        identityId: emailIdentity.id,
        rebindTicket: 'wrong-ticket',
        newIdentifier: 'bind-new@example.com',
        code: '123456',
      }),
    )
    expect(badTicketErr.code).toBe('unauthorized')

    // 原绑定丝毫无损
    expect((await api.getAccount(account.id))?.identities.find((i) => i.id === emailIdentity.id)?.maskedIdentifier).toBe(
      'b***n@example.com',
    )

    // 正确完成换绑
    await api.sendAuthCode({
      visitorId: account.id,
      provider: 'email',
      identifier: 'bind-new@example.com',
      purpose: 'rebind_bind_new',
    })
    const afterRebind = await api.rebindIdentity(account.id, {
      identityId: emailIdentity.id,
      rebindTicket,
      newIdentifier: 'bind-new@example.com',
      code: env.lastOtpFor('bind-new@example.com', 'rebind_bind_new').code,
    })
    expect(afterRebind.identities.find((i) => i.id === emailIdentity.id)?.maskedIdentifier).toBe('b***w@example.com')

    // rebindTicket 一次性作废，不可重复使用
    const reusedTicketErr = await catchDataError(
      api.rebindIdentity(account.id, {
        identityId: emailIdentity.id,
        rebindTicket,
        newIdentifier: 'bind-third@example.com',
        code: '123456',
      }),
    )
    expect(reusedTicketErr.code).toBe('unauthorized')

    // 旧邮箱已释放，满 60s 冷却后可注册新号
    env.advance(AUTH_CODE_COOLDOWN_SECONDS * 1000)
    const reuseOld = await registerEmailAccount(env, 'bind-main@example.com')
    expect(reuseOld.account.id).not.toBe(account.id)

    // 3. 解绑：解绑手机号成功；只剩 1 种（邮箱）时禁止解绑
    await api.sendAuthCode({
      visitorId: account.id,
      provider: 'phone',
      identityId: phoneIdentity.id,
      purpose: 'unbind',
    })
    const afterUnbind = await api.unbindIdentity(account.id, {
      identityId: phoneIdentity.id,
      code: env.lastOtpFor('13800138011', 'unbind').code,
    })
    expect(afterUnbind.identities).toHaveLength(1)

    const lastUnbindCodeErr = await catchDataError(
      api.sendAuthCode({ visitorId: account.id, provider: 'email', identityId: emailIdentity.id, purpose: 'unbind' }),
    )
    expect(lastUnbindCodeErr.code).toBe('conflict')
    const lastUnbindErr = await catchDataError(
      api.unbindIdentity(account.id, { identityId: emailIdentity.id, code: '123456' }),
    )
    expect(lastUnbindErr.code).toBe('conflict')
  })

  it('资料修改校验（简介 80 字/敏感词、头像白名单、传 sliceId 被拒）与 PostgreSQL 不可改触发器拦截', async () => {
    const { api, account } = await registerEmailAccount(env, 'profile@example.com')

    // 简介空白换行折叠 + trim
    const ok = await api.updateProfile(account.id, {
      bio: '  第一行\n\n第二行  ',
      avatarUrl: '/api/avatars/11111111-2222-4333-8444-555555555555',
    })
    expect(ok.bio).toBe('第一行 第二行')
    expect(ok.avatarUrl).toBe('/api/avatars/11111111-2222-4333-8444-555555555555')

    // 简介超 80 字
    const longBioErr = await catchDataError(api.updateProfile(account.id, { bio: '字'.repeat(81) }))
    expect([longBioErr.code, longBioErr.field]).toEqual(['invalid_input', 'bio'])

    // 简介敏感词
    const sensBioErr = await catchDataError(api.updateProfile(account.id, { bio: '欢迎赌博' }))
    expect([sensBioErr.code, sensBioErr.field]).toEqual(['invalid_input', 'bio'])

    // 头像白名单拒绝外链与 data/js 协议
    for (const badAvatar of ['https://evil.com/a.png', 'javascript:alert(1)', 'data:image/png;base64,AAAA']) {
      const avErr = await catchDataError(api.updateProfile(account.id, { avatarUrl: badAvatar }))
      expect([avErr.code, avErr.field]).toEqual(['invalid_input', 'avatar'])
    }

    // 传不同于当前的 sliceId 被拒
    const sliceErr = await catchDataError(
      api.updateProfile(account.id, { sliceId: 'GS99999999' } as never),
    )
    expect([sliceErr.code, sliceErr.field]).toEqual(['forbidden', 'sliceId'])

    // 直接用 pg 执行 UPDATE users SET slice_id = ... 验证触发器 trg_users_slice_id_immutable 拦截
    let pgErr: { code?: string; message?: string } | null = null
    try {
      await env.pool.query('UPDATE users SET slice_id = $1 WHERE id = $2', ['GS11223344', account.id])
    } catch (err) {
      pgErr = err as { code?: string; message?: string }
    }
    expect(pgErr).not.toBeNull()
    expect(pgErr?.code).toBe('42501')
    expect(pgErr?.message).toContain('slice_id is immutable')
  })

  it('7 天注销冷静期：拦截修改、重登自动恢复、手动撤销，到期后惰性彻底清理与 Redis 会话吊销', async () => {
    const { client, api, account } = await registerEmailAccount(env, 'delete-flow@example.com')
    const idnId = account.identities[0]!.id

    // 1. 申请注销进入 7 天冷静期
    await api.sendAuthCode({ visitorId: account.id, provider: 'email', identityId: idnId, purpose: 'delete_account' })
    const cooling = await api.requestAccountDeletion(account.id, {
      identityId: idnId,
      code: env.lastOtpFor('delete-flow@example.com', 'delete_account').code,
      reason: '暂时不用了',
    })
    expect(cooling.status).toBe('pending_deletion')
    expect(cooling.deletionScheduledAt).not.toBeNull()

    // 冷静期内拦截改名、改资料、绑换解绑发码、改密
    expect((await catchDataError(api.updateVisitorName(account.id, '冷静改名'))).code).toBe('forbidden')
    expect((await catchDataError(api.updateProfile(account.id, { bio: '冷静改简介' }))).code).toBe('forbidden')
    expect(
      (await catchDataError(api.sendAuthCode({ visitorId: account.id, provider: 'phone', identifier: '13800138088', purpose: 'bind' }))).code,
    ).toBe('conflict')
    expect((await catchDataError(api.setPassword(account.id, { identityId: idnId, code: '123456', password: 'Password1' }))).code).toBe(
      'forbidden',
    )

    // 2. 重登自动恢复
    env.advance(AUTH_CODE_COOLDOWN_SECONDS * 1000)
    await api.sendAuthCode({ provider: 'email', identifier: 'delete-flow@example.com', purpose: 'login_or_register' })
    const restored = await api.authenticateWithCode({
      provider: 'email',
      identifier: 'delete-flow@example.com',
      code: env.lastOtpFor('delete-flow@example.com', 'login_or_register').code,
    })
    expect(restored.restoredFromDeletion).toBe(true)
    expect(restored.account.status).toBe('active')
    expect(restored.account.deletionScheduledAt).toBeNull()

    // 3. 再次申请并主动撤销
    env.advance(AUTH_CODE_COOLDOWN_SECONDS * 1000)
    await api.sendAuthCode({ visitorId: account.id, provider: 'email', identityId: idnId, purpose: 'delete_account' })
    await api.requestAccountDeletion(account.id, {
      identityId: idnId,
      code: env.lastOtpFor('delete-flow@example.com', 'delete_account').code,
    })
    const canceled = await api.cancelAccountDeletion(account.id)
    expect(canceled.status).toBe('active')
    expect((await api.updateProfile(account.id, { bio: '撤销后可改' })).bio).toBe('撤销后可改')

    // 4. 再次申请并推进 7 天触发惰性彻底清理
    env.advance(AUTH_CODE_COOLDOWN_SECONDS * 1000)
    await api.sendAuthCode({ visitorId: account.id, provider: 'email', identityId: idnId, purpose: 'delete_account' })
    await api.requestAccountDeletion(account.id, {
      identityId: idnId,
      code: env.lastOtpFor('delete-flow@example.com', 'delete_account').code,
    })

    const sessionToken = client.getCookie('gs_session')!
    const bearerApi = env.createClient({ sendCookies: false }).api({ getBearerToken: () => sessionToken })
    expect(await env.redis.get(`gs:sess:${sha256HexNode(sessionToken)}`)).not.toBeNull()

    env.advance(ACCOUNT_DELETION_COOLING_MS)

    // 惰性触发清理
    expect(await api.getAccount(account.id)).toBeNull()
    expect(await api.getVisitor(account.id)).toBeNull()

    // Redis 会话与 DB 行全部清理
    expect(await env.redis.get(`gs:sess:${sha256HexNode(sessionToken)}`)).toBeNull()
    expect(await env.redis.smembers(`gs:user_sess:${account.id}`)).toEqual([])
    expect((await catchDataError(bearerApi.updateProfile(account.id, { bio: '已注销' }))).code).toBe('unauthorized')
    expect((await env.pool.query('SELECT id FROM users WHERE id = $1', [account.id])).rows).toHaveLength(0)
    expect((await env.pool.query('SELECT id FROM user_auth_identities WHERE user_id = $1', [account.id])).rows).toHaveLength(0)

    // 凭证释放可重新注册新账号
    const recreated = await registerEmailAccount(env, 'delete-flow@example.com')
    expect(recreated.account.id).not.toBe(account.id)
    expect(recreated.account.sliceId).not.toBe(account.sliceId)
  })

  it('管理员边界（禁公开传 adminReservedSliceId、校验 X-GS-Admin-Token、写审计日志）与数据库零明文盲索引验证', async () => {
    const { api, account } = await registerEmailAccount(env, 'AdminAudit@example.com')

    // 1. 公开接口传 adminReservedSliceId 返回 403 forbidden
    const loginReserveErr = await catchDataError(
      api.authenticateWithCode({
        provider: 'email',
        identifier: 'someone@example.com',
        code: '123456',
        ageConfirmed: true,
        adminReservedSliceId: 'GS88888888',
      }),
    )
    expect([loginReserveErr.code, loginReserveErr.field]).toEqual(['forbidden', 'sliceId'])

    const gClient = env.createClient()
    const gApi = gClient.api()
    const guest = await gApi.ensureVisitor({ ageConfirmedAt: env.isoNow() })
    const upgradeReserveErr = await catchDataError(
      gApi.upgradeGuestAccount(guest.id, {
        provider: 'email',
        identifier: 'someone2@example.com',
        code: '123456',
        adminReservedSliceId: 'GS88888888',
      }),
    )
    expect([upgradeReserveErr.code, upgradeReserveErr.field]).toEqual(['forbidden', 'sliceId'])

    // 2. adminAssignSliceId：无 Token / 错 Token -> 403
    const noTokenErr = await catchDataError(
      api.adminAssignSliceId({ targetVisitorId: account.id, sliceId: 'GS88888888' }),
    )
    expect(noTokenErr.code).toBe('forbidden')

    const wrongAdminApi = env.createClient({ extraHeaders: { 'x-gs-admin-token': 'wrong-token' } }).api()
    const wrongTokenErr = await catchDataError(
      wrongAdminApi.adminAssignSliceId({ targetVisitorId: account.id, sliceId: 'GS88888888' }),
    )
    expect(wrongTokenErr.code).toBe('forbidden')

    // 3. 正确 X-GS-Admin-Token 成功分配预留靓号并写入 admin_audit_logs
    const adminApi = env.createClient({ extraHeaders: { 'x-gs-admin-token': TEST_ADMIN_TOKEN } }).api()
    const assigned = await adminApi.adminAssignSliceId({ targetVisitorId: account.id, sliceId: 'gs88888888' })
    expect(assigned.sliceId).toBe('GS88888888')

    const check = await api.checkSliceIdAvailability('GS88888888')
    expect(check).toMatchObject({ valid: true, normalized: 'GS88888888', reserved: true, available: false })

    const auditRows = await env.pool.query<{
      action: string
      target_user_id: string
      slice_id: string
      meta: { previousSliceId: string | null; reserved: boolean; source: string }
    }>('SELECT action, target_user_id, slice_id, meta FROM admin_audit_logs WHERE target_user_id = $1', [account.id])
    expect(auditRows.rows).toHaveLength(1)
    expect(auditRows.rows[0]).toEqual({
      action: 'assign_slice_id',
      target_user_id: account.id,
      slice_id: 'GS88888888',
      meta: {
        previousSliceId: account.sliceId,
        reserved: true,
        source: 'http',
      },
    })

    // 4. 数据库零明文与 HMAC 盲索引验证
    const usersDump = JSON.stringify((await env.pool.query('SELECT * FROM users')).rows)
    const idnRows = await env.pool.query<{
      provider: 'email'
      identifier_hash: string
      masked_identifier: string
      identifier_enc: string
    }>('SELECT provider, identifier_hash, masked_identifier, identifier_enc FROM user_auth_identities WHERE user_id = $1', [
      account.id,
    ])
    const idnDump = JSON.stringify(idnRows.rows)

    expect(usersDump.toLowerCase()).not.toContain('adminaudit@example.com')
    expect(idnDump.toLowerCase()).not.toContain('adminaudit@example.com')

    expect(idnRows.rows).toHaveLength(1)
    const row = idnRows.rows[0]!
    const normalizedEmail = 'adminaudit@example.com'
    const expectedHmac = hmacSha256Hex(TEST_AUTH_PEPPER, `gs-auth-v2:email:${normalizedEmail}`)
    expect(row.identifier_hash).toBe(expectedHmac)
    expect(row.identifier_hash).not.toBe(sha256Hex(normalizedEmail))
    expect(row.identifier_hash).not.toBe(hashIdentifier('email', normalizedEmail))
    expect(row.identifier_enc).toMatch(/^v1:[0-9a-f]{24}:[0-9a-f]{32}:[0-9a-f]+$/)
    expect(decryptText(TEST_ENC_KEY_HEX, row.identifier_enc)).toBe(normalizedEmail)
  })

  it('H-1 回归：ensureVisitor 与 login-code 合并游客强制校验会话归属与 CSRF，防未授权认领或篡改他人游客', async () => {
    // 1. 准备目标游客（未确认年满 18 岁）与合法正式账号
    const guestClient = env.createClient()
    const guestApi = guestClient.api()
    const existingGuest = await guestApi.ensureVisitor({ name: '原生游客', ageConfirmedAt: null })
    // V1.3-3：直插历史游客简介以保持 H-1 回归断言完整
    await env.pool.query('UPDATE users SET bio = $2 WHERE id = $1', [existingGuest.id, '原生游客简介'])
    const guestToken = guestClient.getCookie('gs_session')!
    expect(guestToken).toBeTruthy()

    const { account: targetAcc } = await registerEmailAccount(env, 'h1-login-target@example.com')

    // 2. ensureVisitor：未登录 & 持有其他访客会话时尝试认领/改写 ageConfirmedAt -> 401
    const anonEnsureErr = await catchDataError(
      env.createClient().api().ensureVisitor({ id: existingGuest.id, ageConfirmedAt: env.isoNow() }),
    )
    expect(anonEnsureErr.code).toBe('unauthorized')

    const otherClient = env.createClient()
    const otherApi = otherClient.api()
    await otherApi.ensureVisitor({ name: '旁观者' })
    const otherEnsureErr = await catchDataError(
      otherApi.ensureVisitor({ id: existingGuest.id, ageConfirmedAt: env.isoNow() }),
    )
    expect(otherEnsureErr.code).toBe('unauthorized')

    // 原游客 age_confirmed_at 与 Redis 会话完好无损
    const dbGuestRow = (
      await env.pool.query<{ age_confirmed_at: Date | null; bio: string }>(
        'SELECT age_confirmed_at, bio FROM users WHERE id = $1',
        [existingGuest.id],
      )
    ).rows[0]!
    expect(dbGuestRow.age_confirmed_at).toBeNull()
    expect(dbGuestRow.bio).toBe('原生游客简介')
    expect(await env.redis.get(`gs:sess:${sha256HexNode(guestToken)}`)).not.toBeNull()

    // 3. login-code 传入 guestVisitorId：未登录（mergeGuestData true/false）& 持有他人会话 -> 401
    env.advance(AUTH_CODE_COOLDOWN_SECONDS * 1000)
    await env.createClient().api().sendAuthCode({
      provider: 'email',
      identifier: 'h1-login-target@example.com',
      purpose: 'login_or_register',
    })
    const otpCode = env.lastOtpFor('h1-login-target@example.com', 'login_or_register').code

    for (const mergeGuestData of [true, false] as const) {
      const anonMergeErr = await catchDataError(
        env.createClient().api().authenticateWithCode({
          provider: 'email',
          identifier: 'h1-login-target@example.com',
          code: otpCode,
          guestVisitorId: existingGuest.id,
          mergeGuestData,
        }),
      )
      expect(anonMergeErr.code, `mergeGuestData=${String(mergeGuestData)}`).toBe('unauthorized')
    }

    const otherMergeErr = await catchDataError(
      otherApi.authenticateWithCode({
        provider: 'email',
        identifier: 'h1-login-target@example.com',
        code: otpCode,
        guestVisitorId: existingGuest.id,
        mergeGuestData: true,
      }),
    )
    expect(otherMergeErr.code).toBe('unauthorized')

    // 4. 持有该游客 Cookie 但缺少 X-GS-CSRF-Token 调 login-code 合并 -> 403 forbidden
    const missingCsrfRes = await guestClient.raw('/api/auth/login-code', {
      method: 'POST',
      headers: {
        origin: 'http://127.0.0.1:5173',
        'x-gs-requested-with': 'fetch',
        cookie: guestClient.cookieHeader(),
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        provider: 'email',
        identifier: 'h1-login-target@example.com',
        code: otpCode,
        guestVisitorId: existingGuest.id,
        mergeGuestData: true,
      }),
    })
    expect(missingCsrfRes.status).toBe(403)
    expect((await missingCsrfRes.json()).error.code).toBe('forbidden')

    // 原游客未被合并或删除，且正式账号未被注入简介
    expect((await env.pool.query('SELECT id FROM users WHERE id = $1', [existingGuest.id])).rows).toHaveLength(1)
    expect((await env.pool.query<{ bio: string }>('SELECT bio FROM users WHERE id = $1', [targetAcc.id])).rows[0]!.bio).toBe('')

    // 正向对照：游客本人持有 Cookie + CSRF 正常完成合并
    const okMerged = await guestApi.authenticateWithCode({
      provider: 'email',
      identifier: 'h1-login-target@example.com',
      code: otpCode,
      guestVisitorId: existingGuest.id,
      mergeGuestData: true,
    })
    expect(okMerged.migratedFromVisitorId).toBe(existingGuest.id)
    expect(okMerged.account.bio).toBe('原生游客简介')
  })
})
