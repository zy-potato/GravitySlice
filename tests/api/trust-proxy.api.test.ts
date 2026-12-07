import { afterAll, describe, expect, it } from 'vitest'

import { createTestServer, TEST_ALLOWED_ORIGIN, type TestServerContext } from './helpers'

describe('V1.2-7 trustProxy anti-spoofing (code-v1.2-1 M-1)', () => {
  const servers: TestServerContext[] = []

  afterAll(async () => {
    for (const srv of servers) {
      await srv.close()
    }
  })

  it('ignores spoofed X-Forwarded-For and X-Forwarded-Proto when trustProxy is disabled', async () => {
    const ctx = await createTestServer({
      withOtpObserver: true,
      configOverrides: {
        trustProxy: false,
        cookieSecureOverride: undefined,
      },
    })
    servers.push(ctx)
    await ctx.resetState()

    // 1. 伪造 X-Forwarded-Proto: https 不应使明文直连 Cookie 附带 Secure 属性
    const email = 'trust-off@gs-test.example.com'
    await ctx.createClient().api().sendAuthCode({ provider: 'email', identifier: email, purpose: 'login_or_register' })
    const loginRes = await fetch(`${ctx.baseUrl}/api/auth/login-code`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: TEST_ALLOWED_ORIGIN,
        'x-gs-requested-with': 'fetch',
        'x-forwarded-for': '203.0.113.99',
        'x-forwarded-proto': 'https',
      },
      body: JSON.stringify({
        provider: 'email',
        identifier: email,
        code: ctx.lastOtpFor(email, 'login_or_register').code,
        ageConfirmed: true,
      }),
    })
    expect(loginRes.status).toBe(200)
    const setCookies = loginRes.headers.getSetCookie()
    expect(setCookies.length).toBeGreaterThanOrEqual(2)
    for (const cookieStr of setCookies) {
      expect(cookieStr.toLowerCase()).not.toContain('; secure')
    }

    // 2. 轮换伪造 10 个不同 X-Forwarded-For 探测管理员接口：trustProxy=false 下 req.ip 恒为 127.0.0.1，第 10 次触发 429
    const statuses: number[] = []
    for (let i = 1; i <= 10; i += 1) {
      const res = await fetch(`${ctx.baseUrl}/api/admin/stats`, {
        headers: {
          'x-gs-admin-token': `wrong-token-${i}`,
          'x-forwarded-for': `198.51.100.${i}`,
        },
      })
      statuses.push(res.status)
    }
    expect(statuses.slice(0, 9)).toEqual(Array(9).fill(403))
    expect(statuses[9]).toBe(429)
  })

  it('honors rightmost untrusted IP and proto only from trusted loopback proxy', async () => {
    const ctx = await createTestServer({
      withOtpObserver: true,
      configOverrides: {
        trustProxy: 'loopback',
        cookieSecureOverride: undefined,
      },
    })
    servers.push(ctx)
    await ctx.resetState()

    // 1. 经受信 loopback 代理携带 X-Forwarded-Proto: https → req.protocol === 'https' → Cookie 带 Secure
    const email = 'trust-on@gs-test.example.com'
    await ctx.createClient().api().sendAuthCode({ provider: 'email', identifier: email, purpose: 'login_or_register' })
    const loginRes = await fetch(`${ctx.baseUrl}/api/auth/login-code`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: TEST_ALLOWED_ORIGIN,
        'x-gs-requested-with': 'fetch',
        'x-forwarded-for': '203.0.113.10',
        'x-forwarded-proto': 'https',
      },
      body: JSON.stringify({
        provider: 'email',
        identifier: email,
        code: ctx.lastOtpFor(email, 'login_or_register').code,
        ageConfirmed: true,
      }),
    })
    expect(loginRes.status).toBe(200)
    const setCookies = loginRes.headers.getSetCookie()
    expect(setCookies.length).toBeGreaterThanOrEqual(2)
    for (const cookieStr of setCookies) {
      expect(cookieStr.toLowerCase()).toContain('; secure')
    }

    // 2. 同一真实客户端 203.0.113.10 错 9 次；第 10 次攻击者在左侧预置伪造 IP，Fastify 从右向左取首个不受信 IP 仍是 203.0.113.10 → 429
    for (let i = 1; i <= 9; i += 1) {
      const res = await fetch(`${ctx.baseUrl}/api/admin/stats`, {
        headers: {
          'x-gs-admin-token': 'bad',
          'x-forwarded-for': '203.0.113.10',
        },
      })
      expect(res.status).toBe(403)
    }
    const spoofedLeftRes = await fetch(`${ctx.baseUrl}/api/admin/stats`, {
      headers: {
        'x-gs-admin-token': 'bad',
        'x-forwarded-for': '198.51.100.77, 203.0.113.10',
      },
    })
    expect(spoofedLeftRes.status).toBe(429)

    // 3. 另一独立客户端 IP 203.0.113.20 不受 203.0.113.10 限流影响
    const otherIpRes = await fetch(`${ctx.baseUrl}/api/admin/stats`, {
      headers: {
        'x-gs-admin-token': 'bad',
        'x-forwarded-for': '203.0.113.20',
      },
    })
    expect(otherIpRes.status).toBe(403)
  })
})
