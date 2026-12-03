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
