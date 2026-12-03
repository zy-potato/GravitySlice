/**
 * V1.3-5 手机号短信登录集成（方案 B：项目生成验证码，经 SmsSender 下发）。
 * 注入假 SmsSender，不真发阿里云；验证码哈希入库 / 错 5 次锁定 / 一次性消费复用邮箱同一条链路。
 * 依赖本机 Postgres + Redis（`pnpm test:e2e:api`），需独占 docker 栈时运行。
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { AUTH_CODE_MAX_ATTEMPTS, DataError } from '@/data'

import type { SmsSender } from '../../server/src/sms'
import { createTestServer, type TestServerContext } from './helpers'

const PHONE = '13800138000'

describe('手机号短信登录（假 SmsSender）', () => {
  let env: TestServerContext
  const sent: Array<{ to: string; code: string; purpose: string }> = []
  let failNext = false
  const smsSender: SmsSender = {
    async sendOtpSms(to, code, purpose) {
      if (failNext) {
        failNext = false
        throw new DataError('验证码发送失败，请稍后重试', 'unavailable')
      }
      sent.push({ to, code, purpose })
    },
  }

  beforeAll(async () => {
    env = await createTestServer({ withOtpObserver: false, smsSender })
  })
  beforeEach(async () => {
    sent.length = 0
    failNext = false
    await env.resetState()
  })
  afterAll(async () => {
    await env.close()
  })

  it('发码经 SmsSender 下发，响应不含验证码；用该码完成注册，且一次性消费', async () => {
    const api = env.createClient().api()
    const res = await api.sendAuthCode({ provider: 'phone', identifier: PHONE, purpose: 'login_or_register' })
    expect(res.demoCode).toBeUndefined()
    expect(res.maskedTarget).toBe('138****8000')
    expect(sent).toHaveLength(1)
    expect(sent[0]!.to).toBe(PHONE)
    expect(sent[0]!.code).toMatch(/^\d{6}$/)

    const auth = await api.authenticateWithCode({
      provider: 'phone',
      identifier: PHONE,
      code: sent[0]!.code,
      ageConfirmed: true,
    })
    expect(auth.isNewAccount).toBe(true)
    expect(auth.account.identities[0]!.maskedIdentifier).toBe('138****8000')
    expect(JSON.stringify(auth)).not.toContain(PHONE)

    await expect(
      api.authenticateWithCode({ provider: 'phone', identifier: PHONE, code: sent[0]!.code, ageConfirmed: true }),
    ).rejects.toBeInstanceOf(DataError)
  })

  it('错码连续 5 次后即使输入正确验证码也被锁定', async () => {
    const api = env.createClient().api()
    await api.sendAuthCode({ provider: 'phone', identifier: PHONE, purpose: 'login_or_register' })
    const good = sent[0]!.code
    const bad = good === '000000' ? '111111' : '000000'
    for (let i = 0; i < AUTH_CODE_MAX_ATTEMPTS; i += 1) {
      await expect(
        api.authenticateWithCode({ provider: 'phone', identifier: PHONE, code: bad, ageConfirmed: true }),
      ).rejects.toBeInstanceOf(DataError)
    }
    await expect(
      api.authenticateWithCode({ provider: 'phone', identifier: PHONE, code: good, ageConfirmed: true }),
    ).rejects.toBeInstanceOf(DataError)
  })

  it('下发失败对外是 unavailable', async () => {
    const api = env.createClient().api()
    failNext = true
    await expect(
      api.sendAuthCode({ provider: 'phone', identifier: PHONE, purpose: 'login_or_register' }),
    ).rejects.toMatchObject({ code: 'unavailable' })
  })
})

describe('V1.3-5 手机号入口灰度联动与短信防轰炸', () => {
  async function publicConfigOf(env: TestServerContext): Promise<Record<string, unknown>> {
    const res = await fetch(`${env.baseUrl}/api/config/public`)
    expect(res.status).toBe(200)
    return (await res.json()) as Record<string, unknown>
  }

  it('短信通道未就绪（SMS_MODE=off、无注入）时公开配置只给邮箱，即使未开仅邮箱', async () => {
    const env = await createTestServer({ configOverrides: { authEmailOnly: false, smsMode: 'off' } })
    try {
      const cfg = await publicConfigOf(env)
      expect(cfg.authProviders).toEqual(['email'])
      expect(cfg).not.toHaveProperty('smsSignName')
    } finally {
      await env.close()
    }
  })

  it('仅邮箱开关优先于短信通道；local_code 时才下发签名，签名之外不暴露任何短信配置', async () => {
    const noop: SmsSender = { async sendOtpSms() {} }
    const closed = await createTestServer({
      smsSender: noop,
      configOverrides: { authEmailOnly: true, smsMode: 'local_code', aliSmsSignName: '测试签名' },
    })
    try {
      const cfg = await publicConfigOf(closed)
      expect(cfg.authProviders).toEqual(['email'])
      expect(cfg).not.toHaveProperty('smsSignName')
    } finally {
      await closed.close()
    }

    const open = await createTestServer({
      smsSender: noop,
      configOverrides: {
        authEmailOnly: false,
        smsMode: 'local_code',
        aliSmsSignName: '测试签名',
        aliSmsTemplateCode: 'TPL_SECRET_SHAPE',
        aliAccessKeyId: 'AK_SHOULD_NOT_LEAK',
      },
    })
    try {
      const cfg = await publicConfigOf(open)
      expect(cfg.authProviders).toEqual(['phone', 'email'])
      expect(cfg.smsSignName).toBe('测试签名')
      const raw = JSON.stringify(cfg)
      expect(raw).not.toContain('AK_SHOULD_NOT_LEAK')
      expect(raw).not.toContain('TPL_SECRET_SHAPE')
    } finally {
      await open.close()
    }
  })

  it('单 IP 每小时手机号发码超限后 429，且不占用目标号码冷却；邮箱不受影响', async () => {
    const sent: string[] = []
    const env = await createTestServer({
      withOtpObserver: false,
      smsSender: { async sendOtpSms(to) { sent.push(to) } },
      configOverrides: { authEmailOnly: false, smsIpHourlyLimit: 3, smsDailyCap: 100 },
    })
    try {
      await env.resetState()
      const api = env.createClient().api()
      for (const phone of ['13800138001', '13800138002', '13800138003']) {
        await api.sendAuthCode({ provider: 'phone', identifier: phone, purpose: 'login_or_register' })
      }
      await expect(
        api.sendAuthCode({ provider: 'phone', identifier: '13800138004', purpose: 'login_or_register' }),
      ).rejects.toMatchObject({ code: 'rate_limited', field: 'code' })
      expect(sent).toHaveLength(3)

      // 被 IP 限住的号码没有被占冷却：放宽 IP 上限后同一号码可立即发码
      env.config.smsIpHourlyLimit = 10
      await api.sendAuthCode({ provider: 'phone', identifier: '13800138004', purpose: 'login_or_register' })
      expect(sent).toEqual(['13800138001', '13800138002', '13800138003', '13800138004'])

      // IP 窗口 1 小时后滑出
      env.config.smsIpHourlyLimit = 4
      env.advance(60 * 60_000 + 1000)
      await api.sendAuthCode({ provider: 'phone', identifier: '13800138005', purpose: 'login_or_register' })

      // 键名不含明文 IP，ZSET 成员不含号码
      const keys = await env.redis.keys('gs:rl:sms_*')
      expect(keys.join(' ')).not.toContain('127.0.0.1')
      for (const key of keys) {
        const members = await env.redis.zrange(key, 0, -1)
        expect(members.join(' ')).not.toMatch(/1380013800\d/)
      }
    } finally {
      await env.close()
    }
  })

  it('全站短信日额度用尽后真实下发前即熔断为 unavailable，24 小时后恢复', async () => {
    const sent: string[] = []
    const env = await createTestServer({
      withOtpObserver: false,
      smsSender: { async sendOtpSms(to) { sent.push(to) } },
      configOverrides: { authEmailOnly: false, smsIpHourlyLimit: 100, smsDailyCap: 2 },
    })
    try {
      await env.resetState()
      const api = env.createClient().api()
      await api.sendAuthCode({ provider: 'phone', identifier: '13900139001', purpose: 'login_or_register' })
      await api.sendAuthCode({ provider: 'phone', identifier: '13900139002', purpose: 'login_or_register' })
      await expect(
        api.sendAuthCode({ provider: 'phone', identifier: '13900139003', purpose: 'login_or_register' }),
      ).rejects.toMatchObject({ code: 'unavailable' })
      expect(sent).toHaveLength(2)

      env.advance(24 * 60 * 60_000 + 1000)
      await api.sendAuthCode({ provider: 'phone', identifier: '13900139004', purpose: 'login_or_register' })
      expect(sent).toHaveLength(3)
    } finally {
      await env.close()
    }
  })

  it('code-v1.3-5 H-1：同一号码交替走登录 / 按号找回 / 按引力号找回，一小时内真实下发不超过 10 条', async () => {
    const sent: Array<{ to: string; code: string }> = []
    const env = await createTestServer({
      withOtpObserver: false,
      smsSender: { async sendOtpSms(to, code) { sent.push({ to, code }) } },
      configOverrides: { authEmailOnly: false },
    })
    try {
      await env.resetState()
      const victim = '13700137000'
      const api = env.createClient().api()
      await api.sendAuthCode({ provider: 'phone', identifier: victim, purpose: 'login_or_register' })
      const auth = await api.authenticateWithCode({ provider: 'phone', identifier: victim, code: sent[0]!.code, ageConfirmed: true })
      const sliceId = auth.account.sliceId!
      expect(sliceId).toBeTruthy()

      const attacker = env.createClient().api()
      const paths = [
        () => attacker.sendAuthCode({ provider: 'phone', identifier: victim, purpose: 'login_or_register' }),
        () => attacker.sendAuthCode({ purpose: 'reset_password', account: victim }),
        () => attacker.sendAuthCode({ purpose: 'reset_password', account: sliceId }),
      ]
      // 18 次 × 61 秒 ≈ 18 分钟（找回密码单 IP 20 次 / 小时之内），每条路径 6 次
      for (let i = 0; i < 18; i += 1) {
        env.advance(61_000)
        await paths[i % 3]!().catch(() => undefined)
        await new Promise((resolve) => setTimeout(resolve, 20)) // 等找回密码的后台投递落地
      }
      const toVictim = sent.filter((item) => item.to === victim)
      expect(toVictim.length).toBeLessThanOrEqual(10)
      expect(toVictim.length).toBeGreaterThanOrEqual(9)
    } finally {
      await env.close()
    }
  })

  it('找回密码提交新密码单 IP 每小时 30 次，超限 429 且先于账号查找', async () => {
    const env = await createTestServer()
    try {
      await env.resetState()
      const api = env.createClient().api()
      for (let i = 0; i < 30; i += 1) {
        await expect(
          api.resetPassword({ account: `nobody${i}@gs-e2e.test`, code: '123456', password: 'ResetOk2026!' }),
        ).rejects.toMatchObject({ code: 'unauthorized', field: 'code' })
      }
      await expect(
        api.resetPassword({ account: 'nobody-final@gs-e2e.test', code: '123456', password: 'ResetOk2026!' }),
      ).rejects.toMatchObject({ code: 'rate_limited', field: 'code' })
      env.advance(60 * 60_000 + 1000)
      await expect(
        api.resetPassword({ account: 'nobody-final@gs-e2e.test', code: '123456', password: 'ResetOk2026!' }),
      ).rejects.toMatchObject({ code: 'unauthorized', field: 'code' })
    } finally {
      await env.close()
    }
  })
})
