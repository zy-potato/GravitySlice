/**
 * V1.3-5：公开运行配置解析——api 模式读不到配置时只开邮箱（手机号依赖服务端短信通道），
 * 短信签名只在手机号入口开放时透出，且做长度裁剪。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'

import { fetchPublicConfig, peekPublicConfig, resetPublicConfigCache } from '@/data/publicConfig'

function mockFetch(impl: () => Promise<Response>) {
  vi.stubGlobal('fetch', vi.fn(impl))
}

describe('fetchPublicConfig（V1.3-5 手机号灰度联动）', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    resetPublicConfigCache()
  })

  it('local 模式保持全开缺省，不发请求', async () => {
    const spy = vi.fn()
    vi.stubGlobal('fetch', spy)
    await expect(fetchPublicConfig('local')).resolves.toEqual({ authProviders: ['phone', 'email'], inviteRequired: false })
    expect(spy).not.toHaveBeenCalled()
  })

  it('api 模式网络失败或非 2xx 时回退为仅邮箱', async () => {
    mockFetch(() => Promise.reject(new TypeError('offline')))
    await expect(fetchPublicConfig('api')).resolves.toEqual({ authProviders: ['email'], inviteRequired: false })
    resetPublicConfigCache()
    mockFetch(() => Promise.resolve(new Response('oops', { status: 503 })))
    await expect(fetchPublicConfig('api')).resolves.toEqual({ authProviders: ['email'], inviteRequired: false })
  })

  it('手机号开放时透出裁剪后的短信签名；仅邮箱时丢弃签名', async () => {
    mockFetch(() =>
      Promise.resolve(
        Response.json({ authProviders: ['phone', 'email'], inviteRequired: true, smsSignName: `  ${'签'.repeat(30)}  ` }),
      ),
    )
    const open = await fetchPublicConfig('api')
    expect(open.authProviders).toEqual(['phone', 'email'])
    expect(open.smsSignName).toBe('签'.repeat(20))

    resetPublicConfigCache()
    mockFetch(() => Promise.resolve(Response.json({ authProviders: ['email'], inviteRequired: false, smsSignName: '不该出现' })))
    const closed = await fetchPublicConfig('api')
    expect(closed).toEqual({ authProviders: ['email'], inviteRequired: false })
  })

  it('成功拉取后短时失败沿用缓存', async () => {
    mockFetch(() => Promise.resolve(Response.json({ authProviders: ['phone', 'email'], inviteRequired: false })))
    await fetchPublicConfig('api')
    mockFetch(() => Promise.resolve(new Response('', { status: 502 })))
    await expect(fetchPublicConfig('api')).resolves.toMatchObject({ authProviders: ['phone', 'email'] })
  })

  it('V1.4-4 peekPublicConfig：local 同步返回缺省，api 冷启动返回 null 防闪帧、拉取后命中缓存且并发请求去重', async () => {
    expect(peekPublicConfig('local')).toEqual({ authProviders: ['phone', 'email'], inviteRequired: false })
    expect(peekPublicConfig('api')).toBeNull()

    let calls = 0
    mockFetch(async () => {
      calls += 1
      return Response.json({ authProviders: ['email'], inviteRequired: false })
    })
    const [a, b] = await Promise.all([fetchPublicConfig('api'), fetchPublicConfig('api')])
    expect(calls).toBe(1)
    expect(a).toEqual({ authProviders: ['email'], inviteRequired: false })
    expect(b).toEqual(a)
    expect(peekPublicConfig('api')).toEqual({ authProviders: ['email'], inviteRequired: false })
  })
})
