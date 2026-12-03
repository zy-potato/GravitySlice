import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { createTestServer, TEST_ALLOWED_ORIGIN, type TestServerContext } from './helpers'

describe('V1.2-7 Argon2id concurrency semaphore (code-v1.2-1 L-3)', () => {
  let ctx: TestServerContext

  beforeAll(async () => {
    ctx = await createTestServer({
      configOverrides: {
        argon2MaxConcurrency: 1,
        argon2MaxQueue: 2,
        argon2QueueTimeoutMs: 5000,
      },
    })
  })

  beforeEach(async () => {
    await ctx.resetState()
  })

  afterAll(async () => {
    await ctx.close()
  })

  it('caps concurrent Argon2id verifications and rejects overflow with 429 without polluting failure window', async () => {
    const sliceId = 'XL12345678'

    // maxConcurrent=1 + maxQueue=2 => 5 并发请求中 3 个执行验密（401），恰 2 个因队列满立即 429
    const responses = await Promise.all(
      Array.from({ length: 5 }, (_, idx) =>
        fetch(`${ctx.baseUrl}/api/auth/password/login`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            origin: TEST_ALLOWED_ORIGIN,
            'x-gs-requested-with': 'fetch',
            'x-forwarded-for': `203.0.113.${50 + idx}`,
          },
          body: JSON.stringify({
            sliceId,
            password: `WrongPass!${idx}`,
          }),
        }),
      ),
    )

    const parsed = await Promise.all(
      responses.map(async (res) => ({
        status: res.status,
        body: (await res.json()) as { error?: { code?: string; reason?: string } },
      })),
    )

    const rateLimited = parsed.filter((r) => r.status === 429)
    const unauthorized = parsed.filter((r) => r.status === 401)

    expect(rateLimited).toHaveLength(2)
    expect(unauthorized).toHaveLength(3)
    for (const item of rateLimited) {
      expect(item.body.error?.code).toBe('rate_limited')
      expect(item.body.error?.reason).toContain('登录的人有点多')
    }

    // 关键不变式：被信号量拒绝的 2 次 429 绝不能计入密码错误滑窗，仅实际验密失败的 3 次入窗
    const sliceFailCount = await ctx.redis.zcard(`gs:rl:pw_slice:${sliceId}`)
    expect(sliceFailCount).toBe(3)
  })
})
