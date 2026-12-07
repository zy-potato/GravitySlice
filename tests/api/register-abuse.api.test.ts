/**
 * V1.3-6b 开放注册防刷（收口 reviews/code-v1.3-6b-register.md H-1、M-1 代码层、M-2、M-3、L-3）。
 * - 邮箱发码单 IP 每小时上限：先于冲突检查（已注册 / 未注册地址回包一致），IPv6 按 /64 分桶；
 * - 验证码邮件全站 24 小时熔断：唯一外发出口（含找回密码后台投递），过 80% 只告警一次；
 * - 单 IP 每日新注册上限：OTP 校验之后才消耗，验证码注册与游客升级共用；
 * - 邀请码关闭时带格式错误的 inviteCode 仍可注册，且不写 invite_fail 限流键。
 * 注入假 Mailer 精确计数真实外发（otpObserver 照常收码，不占额度）。依赖本机 Postgres + Redis。
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import type { DataError } from '@/data'

import { loadConfig } from '../../server/src/config'
import type { Mailer } from '../../server/src/mailer'
import { ipBucket } from '../../server/src/security/ipBucket'
import type { SmsSender } from '../../server/src/sms'
import { createRegisteredClient, createTestServer, seedLegacyGuestClient, type TestServerContext } from './helpers'

async function catchDataError(p: Promise<unknown>): Promise<DataError> {
  try {
    await p
  } catch (err) {
    return err as DataError
  }
  throw new Error('expected rejection')
}

const viaIp = (env: TestServerContext, ip: string) => env.createClient({ extraHeaders: { 'x-forwarded-for': ip } })
const settle = () => new Promise((resolve) => setTimeout(resolve, 30))

describe('ipBucket', () => {
  it('IPv4 原样、IPv4 映射还原、IPv6 取 /64、空值 unknown', () => {
    expect(ipBucket('198.51.100.7')).toBe('198.51.100.7')
    expect(ipBucket('::ffff:198.51.100.7')).toBe('198.51.100.7')
    expect(ipBucket('::ffff:c633:6407')).toBe('198.51.100.7')
    expect(ipBucket('2001:db8:1:2::a')).toBe('2001:db8:1:2::/64')
    expect(ipBucket('2001:0DB8:0001:0002:ffff:eeee:dddd:cccc')).toBe('2001:db8:1:2::/64')
    expect(ipBucket('[2001:db8:1:2::1]')).toBe('2001:db8:1:2::/64')
    expect(ipBucket('fe80::1%eth0')).toBe('fe80:0:0:0::/64')
    expect(ipBucket('2001:db8:1:3::a')).not.toBe(ipBucket('2001:db8:1:2::a'))
    expect(ipBucket('')).toBe('unknown')
    expect(ipBucket(undefined)).toBe('unknown')
  })

  it('生产缺省：邮箱 20/小时/IP、邮件日帽 90、注册 10/日/IP、短信日帽 200', () => {
    const keys = ['GS_EMAIL_IP_HOURLY_LIMIT', 'GS_EMAIL_DAILY_CAP', 'GS_REGISTER_IP_DAILY_LIMIT', 'GS_SMS_DAILY_CAP']
    const saved = keys.map((k) => [k, process.env[k]] as const)
    for (const k of keys) delete process.env[k]
    try {
      const cfg = loadConfig({ nodeEnv: 'test' })
      expect([cfg.emailIpHourlyLimit, cfg.emailDailyCap, cfg.registerIpDailyLimit, cfg.smsDailyCap]).toEqual([20, 90, 10, 200])
    } finally {
      for (const [k, v] of saved) if (v !== undefined) process.env[k] = v
    }
  })
})

describe('V1.3-6b 邮箱发码与注册防刷', () => {
  let env: TestServerContext
  const mailed: Array<{ to: string; purpose: string }> = []
  const mailer: Mailer = {
    async sendOtpEmail(to, _code, purpose) {
      mailed.push({ to, purpose })
    },
    close() {},
  }

  beforeAll(async () => {
    env = await createTestServer({ withOtpObserver: true, mailerOverride: mailer, configOverrides: { inviteRequired: false } })
  })
  beforeEach(async () => {
    mailed.length = 0
    env.config.emailIpHourlyLimit = 10_000
    env.config.emailDailyCap = 10_000
    env.config.registerIpDailyLimit = 10_000
    env.config.inviteRequired = false
    await env.resetState()
  })
  afterAll(async () => {
    await env.close()
  })

  it('H-1：单 IP 邮箱发码超限 429，且先于冲突检查（已注册 / 未注册地址回包一致），其他 IP 不受影响，1 小时后滑出', async () => {
    const owner = await createRegisteredClient(env, {
      email: 'owner-6b@gs-test.example.com',
      clientOptions: { extraHeaders: { 'x-forwarded-for': '198.51.100.10' } },
    })
    env.config.emailIpHourlyLimit = 3

    const { api: attacker, visitorId: guestId } = await seedLegacyGuestClient(env, {
      client: viaIp(env, '203.0.113.7'),
    })
    // 额度内：已注册地址走 upgrade 会得到冲突提示（占 1 次）
    const conflict = await catchDataError(
      attacker.sendAuthCode({ visitorId: guestId, provider: 'email', identifier: owner.email, purpose: 'upgrade' }),
    )
    expect(conflict.code).toBe('conflict')
    await attacker.sendAuthCode({ provider: 'email', identifier: 'x1-6b@gs-test.example.com', purpose: 'login_or_register' })
    await attacker.sendAuthCode({ provider: 'email', identifier: 'x2-6b@gs-test.example.com', purpose: 'login_or_register' })

    // 超额后：已注册与未注册地址回包完全一致，冲突提示不再可用于探测
    const registered = await catchDataError(
      attacker.sendAuthCode({ visitorId: guestId, provider: 'email', identifier: owner.email, purpose: 'upgrade' }),
    )
    const unregistered = await catchDataError(
      attacker.sendAuthCode({ visitorId: guestId, provider: 'email', identifier: 'nobody-6b@gs-test.example.com', purpose: 'upgrade' }),
    )
    expect([registered.code, registered.field, registered.message]).toEqual(['rate_limited', 'code', '获取验证码太频繁，请稍后再试'])
    expect([unregistered.code, unregistered.field, unregistered.message]).toEqual([registered.code, registered.field, registered.message])
    const third = await catchDataError(
      attacker.sendAuthCode({ provider: 'email', identifier: 'x3-6b@gs-test.example.com', purpose: 'login_or_register' }),
    )
    expect(third.code).toBe('rate_limited')
    expect(mailed.filter((m) => m.to.startsWith('x')).map((m) => m.to)).toEqual([
      'x1-6b@gs-test.example.com',
      'x2-6b@gs-test.example.com',
    ])

    // 找回密码同样消耗邮箱 IP 额度（无条件，不看账号是否存在）
    const reset = await catchDataError(attacker.sendAuthCode({ purpose: 'reset_password', account: owner.email }))
    expect(reset.code).toBe('rate_limited')

    // 其他 IP 独立计数；被 IP 限住的地址没有被占冷却
    await viaIp(env, '203.0.113.8').api().sendAuthCode({ provider: 'email', identifier: 'x3-6b@gs-test.example.com', purpose: 'login_or_register' })

    // 键名与 ZSET 成员不含明文 IP / 邮箱
    const keys = await env.redis.keys('gs:rl:email_*')
    expect(keys.length).toBeGreaterThan(0)
    for (const key of keys) {
      expect(key).not.toMatch(/203\.0\.113|198\.51\.100|@/)
      if ((await env.redis.type(key)) === 'zset') {
        expect((await env.redis.zrange(key, 0, -1)).join(' ')).not.toMatch(/203\.0\.113|@/)
      }
    }

    env.advance(60 * 60_000 + 1000)
    await attacker.sendAuthCode({ provider: 'email', identifier: 'x4-6b@gs-test.example.com', purpose: 'login_or_register' })
  })

  it('M-1：同一 IPv6 /64 共用一个桶，IPv4 映射地址与 IPv4 共用一个桶', async () => {
    env.config.emailIpHourlyLimit = 2
    const send = (ip: string, email: string) =>
      viaIp(env, ip).api().sendAuthCode({ provider: 'email', identifier: email, purpose: 'login_or_register' })

    await send('2001:db8:1:2::a', 'v6a@gs-test.example.com')
    await send('2001:db8:1:2:ffff:eeee:dddd:b', 'v6b@gs-test.example.com')
    expect((await catchDataError(send('2001:db8:1:2::c', 'v6c@gs-test.example.com'))).code).toBe('rate_limited')
    await send('2001:db8:1:3::a', 'v6c@gs-test.example.com')

    await send('198.51.100.20', 'v4a@gs-test.example.com')
    await send('::ffff:198.51.100.20', 'v4b@gs-test.example.com')
    expect((await catchDataError(send('198.51.100.20', 'v4c@gs-test.example.com'))).code).toBe('rate_limited')
  })

  it('H-1：全站验证码邮件日帽（含找回密码后台投递）超额 unavailable，过 80% 告警标记只写一次，24 小时后恢复', async () => {
    env.config.emailDailyCap = 3
    const owner = await createRegisteredClient(env, { email: 'cap-owner-6b@gs-test.example.com' }) // 第 1 封
    expect(await env.redis.exists('gs:rl:email_daily_budget_warned')).toBe(0)
    const api = env.createClient().api()
    await api.sendAuthCode({ provider: 'email', identifier: 'cap1-6b@gs-test.example.com', purpose: 'login_or_register' }) // 第 2 封
    expect(await env.redis.exists('gs:rl:email_daily_budget_warned')).toBe(0)
    await api.sendAuthCode({ purpose: 'reset_password', account: owner.email }) // 第 3 封（后台投递）
    await settle()
    expect(mailed).toHaveLength(3)
    expect(await env.redis.exists('gs:rl:email_daily_budget_warned')).toBe(1)

    const capped = await catchDataError(
      api.sendAuthCode({ provider: 'email', identifier: 'cap2-6b@gs-test.example.com', purpose: 'login_or_register' }),
    )
    expect([capped.code, capped.message]).toEqual(['unavailable', '邮件通道暂时繁忙，请稍后重试'])
    // 找回密码在熔断后仍返回统一结构（不泄露存在性），但不再真实外发
    env.advance(61_000)
    const resetRes = await api.sendAuthCode({ purpose: 'reset_password', account: owner.email })
    expect(resetRes.maskedTarget).toBe('已绑定邮箱或手机号')
    await settle()
    expect(mailed).toHaveLength(3)

    env.advance(24 * 60 * 60_000 + 1000)
    await api.sendAuthCode({ provider: 'email', identifier: 'cap3-6b@gs-test.example.com', purpose: 'login_or_register' })
    expect(mailed).toHaveLength(4)
  })

  it('M-3：单 IP 每日新注册上限在 OTP 校验之后才消耗；老用户登录不受影响；游客升级共用额度', async () => {
    env.config.registerIpDailyLimit = 2
    const ip = '203.0.113.30'
    const register = async (email: string) => {
      const api = viaIp(env, ip).api()
      await api.sendAuthCode({ provider: 'email', identifier: email, purpose: 'login_or_register' })
      return api.authenticateWithCode({
        provider: 'email',
        identifier: email,
        code: env.lastOtpFor(email, 'login_or_register').code,
        ageConfirmed: true,
      })
    }
    expect((await register('r1-6b@gs-test.example.com')).isNewAccount).toBe(true)
    expect((await register('r2-6b@gs-test.example.com')).isNewAccount).toBe(true)

    // 错码：先报验证码错误而不是注册超限（不把注册额度变成存在性侧信道）
    const probe = viaIp(env, ip).api()
    await probe.sendAuthCode({ provider: 'email', identifier: 'r3-6b@gs-test.example.com', purpose: 'login_or_register' })
    const realCode = env.lastOtpFor('r3-6b@gs-test.example.com', 'login_or_register').code
    const wrong = await catchDataError(
      probe.authenticateWithCode({
        provider: 'email',
        identifier: 'r3-6b@gs-test.example.com',
        code: realCode === '000000' ? '111111' : '000000',
        ageConfirmed: true,
      }),
    )
    expect([wrong.code, wrong.field]).toEqual(['invalid_input', 'code'])
    const over = await catchDataError(
      probe.authenticateWithCode({ provider: 'email', identifier: 'r3-6b@gs-test.example.com', code: realCode, ageConfirmed: true }),
    )
    expect([over.code, over.message]).toEqual(['rate_limited', '当前网络今日注册的新账号过多，请明天再试'])
    const created = await env.pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM users WHERE is_registered = true`)
    expect(created.rows[0]?.n).toBe(2)

    // 老用户从同一 IP 登录不占也不受注册额度限制（先等同用途发码冷却过去）
    env.advance(61_000)
    expect((await register('r1-6b@gs-test.example.com')).isNewAccount).toBe(false)

    // 游客升级与验证码注册共用同一 IP 额度
    const upgradeIp = '203.0.113.31'
    env.config.registerIpDailyLimit = 1
    await createRegisteredClient(env, { clientOptions: { extraHeaders: { 'x-forwarded-for': upgradeIp } } })
    const blocked = await catchDataError(
      createRegisteredClient(env, { clientOptions: { extraHeaders: { 'x-forwarded-for': upgradeIp } } }),
    )
    expect(blocked.code).toBe('rate_limited')

    // 24 小时后滑出
    env.config.registerIpDailyLimit = 2
    env.advance(24 * 60 * 60_000 + 1000)
    expect((await register('r4-6b@gs-test.example.com')).isNewAccount).toBe(true)
  })

  it('L-3：邀请码关闭时带格式错误的 inviteCode 仍能注册，且不写 invite_fail 限流键', async () => {
    const api = env.createClient().api()
    const email = 'loose-invite-6b@gs-test.example.com'
    await api.sendAuthCode({ provider: 'email', identifier: email, purpose: 'login_or_register' })
    const auth = await api.authenticateWithCode({
      provider: 'email',
      identifier: email,
      code: env.lastOtpFor(email, 'login_or_register').code,
      ageConfirmed: true,
      inviteCode: '!!not-a-code!!',
    })
    expect(auth.isNewAccount).toBe(true)
    expect(await env.redis.keys('gs:rl:invite_fail:*')).toEqual([])
  })
})

describe('V1.3-6b 短信日帽 80% 告警（M-2）', () => {
  let env: TestServerContext
  const sent: string[] = []
  const smsSender: SmsSender = {
    async sendOtpSms(to) {
      sent.push(to)
    },
  }

  beforeAll(async () => {
    env = await createTestServer({ withOtpObserver: false, smsSender, configOverrides: { authEmailOnly: false, smsDailyCap: 5 } })
  })
  afterAll(async () => {
    await env.close()
  })

  it('用量达到 80% 时只写一次告警标记，不影响继续下发直到日帽', async () => {
    await env.resetState()
    const api = env.createClient().api()
    for (const phone of ['13600136001', '13600136002', '13600136003']) {
      await api.sendAuthCode({ provider: 'phone', identifier: phone, purpose: 'login_or_register' })
    }
    expect(await env.redis.exists('gs:rl:sms_daily_budget_warned')).toBe(0)
    await api.sendAuthCode({ provider: 'phone', identifier: '13600136004', purpose: 'login_or_register' })
    expect(await env.redis.exists('gs:rl:sms_daily_budget_warned')).toBe(1)
    const ttl = await env.redis.pttl('gs:rl:sms_daily_budget_warned')
    await api.sendAuthCode({ provider: 'phone', identifier: '13600136005', purpose: 'login_or_register' })
    expect(await env.redis.pttl('gs:rl:sms_daily_budget_warned')).toBeLessThanOrEqual(ttl)
    const capped = await catchDataError(api.sendAuthCode({ provider: 'phone', identifier: '13600136006', purpose: 'login_or_register' }))
    expect(capped.code).toBe('unavailable')
    expect(sent).toHaveLength(5)
  })
})
