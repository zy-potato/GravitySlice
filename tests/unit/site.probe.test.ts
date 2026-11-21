/**
 * 存储探针路由单测（DATA §28.1）：经 routes.mjs 的 dev 分派调用 sites/functions/probe.mjs，
 * 全部使用假数据库、假平台与假存储，不触网、不写任何真实存储。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'

import { application } from '../../sites/functions/routes.mjs'
import { createFakeSiteDb, TestBackendError } from '../support/fake-site-db'
import { LOCATION, mp4WithGps, udtaXyz, metaIso6709, FTYP, box, full, fill, cat, ascii, VIDEO } from '../support/video-samples'

const ORIGIN = 'https://gs.test'
const TOKEN = 'abc123SECRETtoken'
const ENV_VALUE = 'sekret-VALUE-0123456789'

interface Upload {
  path: string
  bytes: Uint8Array
  options: unknown
}

/** 假存储：记录所有写入类调用 */
function fakeStorage(listNames: string[] = [], withDeleteBucket = false) {
  const uploads: Upload[] = []
  const calls: string[] = []
  const signed: string[] = []
  const removed: string[] = []
  const deletedBuckets: string[] = []
  const bucket = {
    createSignedUploadUrl: async (path: string) => {
      calls.push('sign')
      signed.push(path)
      return { data: { signedUrl: `https://cdn.test/up/${path}?token=${TOKEN}`, token: TOKEN }, error: null }
    },
    upload: async (path: string, bytes: Uint8Array, options: unknown) => {
      calls.push('upload')
      uploads.push({ path, bytes: Uint8Array.from(bytes), options })
      return { data: { path }, error: null }
    },
    getPublicUrl: (path: string) => ({ data: { publicUrl: `https://cdn.test/gs-probe/${path}?v=${TOKEN}` } }),
    createSignedUrl: async (path: string) => ({ data: { signedUrl: `https://cdn.test/sign/${path}?token=${TOKEN}` }, error: null }),
    list: async () => ({ data: listNames.map((name) => ({ name, metadata: { size: 1 } })), error: null }),
    remove: async (paths: string[]) => {
      calls.push('remove')
      removed.push(...paths)
      return { data: paths.map((name) => ({ name })), error: null }
    },
  }
  const storage: Record<string, unknown> = { from: (name: string) => (name === 'gs-probe' ? bucket : null) }
  if (withDeleteBucket) {
    storage.deleteBucket = async (name: string) => {
      deletedBuckets.push(name)
      return { data: {}, error: null }
    }
  }
  return { storage, uploads, calls, signed, removed, deletedBuckets }
}

function setup(opts: { dev?: boolean; platform?: Record<string, unknown> | null; storage?: unknown; fetch?: typeof fetch } = {}) {
  const fake = createFakeSiteDb()
  const db = opts.storage
    ? new Proxy(fake.client as object, { get: (t, k) => (k === 'storage' ? opts.storage : Reflect.get(t, k)) })
    : fake.client
  const handler = (application as (d: unknown) => (c: { request: Request }) => Promise<Response>)({
    db,
    BackendError: TestBackendError,
    now: () => 1_000,
    dev: opts.dev ?? true,
    platform: opts.platform ?? null,
    fetch: opts.fetch ?? (async () => new Response('{}')),
  })
  const call = (method: string, path: string, init: { body?: BodyInit | Uint8Array; origin?: string | null; headers?: Record<string, string> } = {}) => {
    const headers = new Headers(init.headers)
    if (init.origin !== null) headers.set('origin', init.origin ?? ORIGIN)
    return handler({ request: new Request(`${ORIGIN}${path}`, { method, headers, body: init.body as BodyInit }) })
  }
  return { call, fake }
}

const snap = async (res: Response) => ({ status: res.status, type: res.headers.get('content-type'), body: await res.text() })

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('dev=false：探针路由不存在', () => {
  const probes: [string, string][] = [
    ['GET', '/api/_probe'],
    ['GET', '/api/_probe/platform'],
    ['POST', '/api/_probe/echo'],
    ['POST', '/api/_probe/scan'],
    ['POST', '/api/_probe/strip'],
    ['POST', '/api/_probe/storage/put?kind=video'],
    ['GET', '/api/_probe/storage/get?path=probe/AAAAAAAAAAAAAAAA.mp4'],
    ['GET', '/api/_probe/storage/list'],
    ['POST', '/api/_probe/storage/remove'],
    ['POST', '/api/_probe/storage/sign-upload?kind=image'],
    ['GET', '/api/_probe/storage/urls?path=probe/AAAAAAAAAAAAAAAA.jpg'],
  ]
  it.each(probes)('%s %s 与未知路由响应相同', async (method, path) => {
    const { call } = setup({ dev: false })
    const unknown = await snap(await call(method, method === 'GET' ? '/api/nope' : '/api/nope', method === 'POST' ? { body: 'x' } : {}))
    const got = await snap(await call(method, path, method === 'POST' ? { body: 'x' } : {}))
    expect(got).toEqual(unknown)
    expect(got.status).toBe(404)
    // 不带 Origin 的 POST 也一样
    if (method === 'POST') {
      const a = await snap(await call('POST', '/api/nope', { body: 'x', origin: null }))
      const b = await snap(await call('POST', path, { body: 'x', origin: null }))
      expect(b).toEqual(a)
    }
  })
  it('即使平台与存储都在，dev=false 也不碰存储', async () => {
    const { storage, calls } = fakeStorage()
    const { call } = setup({ dev: false, storage, platform: { getStorage: () => storage } })
    await call('POST', '/api/_probe/storage/put?kind=video', { body: mp4WithGps().bytes as BodyInit })
    expect(calls).toEqual([])
  })
})

describe('dev=true：路径白名单', () => {
  const bad = [
    'probe/../etc/passwd',
    '../probe/AAAAAAAAAAAAAAAA.mp4',
    'other/AAAAAAAAAAAAAAAA.mp4',
    'probe/short.mp4',
    'probe/AAAAAAAAAAAAAAAA.exe',
    'probe/AAAAAAAAAAAAAAAA.mp4/extra',
    'posts/AAAAAAAAAAAAAAAA.mp4',
    '',
    '%2e%2e/AAAAAAAAAAAAAAAA.mp4',
  ]
  it.each(bad)('越权路径 %j → 400 invalid_path，且不碰存储', async (path) => {
    const { storage, calls } = fakeStorage()
    const { call } = setup({ storage })
    const res = await call('GET', `/api/_probe/storage/get?path=${encodeURIComponent(path)}`)
    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({ ok: false, error: { code: 'invalid_path' } })
    expect(calls).toEqual([])
  })
  it('缺 path 参数同样 400', async () => {
    const { call } = setup()
    expect((await call('GET', '/api/_probe/storage/get')).status).toBe(400)
  })
  it('put 的 kind 只认 image/video', async () => {
    const { call } = setup()
    const res = await call('POST', '/api/_probe/storage/put?kind=document', { body: 'x' })
    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({ error: { code: 'invalid_kind' } })
  })
  it('未知子路由与错误方法走未知路由 404', async () => {
    const { call } = setup()
    expect((await call('GET', '/api/_probe/nothing')).status).toBe(404)
    expect((await call('GET', '/api/_probe/echo')).status).toBe(404)
    expect((await call('GET', '/api/_probe/storage/other')).status).toBe(404)
  })
  it('跨源 POST 被 Origin 校验拦下', async () => {
    const { call } = setup()
    const res = await call('POST', '/api/_probe/echo', { body: 'x', origin: 'https://evil.test' })
    expect(res.status).toBe(403)
  })
})

describe('dev=true：echo、scan、strip', () => {
  it('echo 报字节数与摘要', async () => {
    const { call } = setup()
    const res = await call('POST', '/api/_probe/echo', { body: new Uint8Array(1234).fill(7) })
    const body = (await res.json()) as { ok: boolean; bytes: number; truncated: boolean; sha256: string }
    expect(res.status).toBe(200)
    expect(body).toMatchObject({ ok: true, bytes: 1234, truncated: false })
    expect(body.sha256).toMatch(/^[0-9a-f]{16}$/)
  })

  it('scan 与 strip 不写存储，strip 返回去位置后的同长度字节', async () => {
    const { storage, calls } = fakeStorage()
    const platformCalls: string[] = []
    const { call } = setup({ storage, platform: { getStorage: () => (platformCalls.push('x'), storage) } })
    const input = cat(FTYP(), box('moov', box('mvhd', full(), fill(96)), udtaXyz(), metaIso6709()), box('mdat', VIDEO))

    const scanRes = await call('POST', '/api/_probe/scan', { body: input as BodyInit })
    const scan = (await scanRes.json()) as { ok: boolean; before: { findings: unknown[] }; after: { findings: unknown[] }; sameLength: boolean; bytesBefore: number; bytesAfter: number }
    expect(scanRes.status).toBe(200)
    expect(scan.ok).toBe(true)
    expect(scan.before.findings.length).toBe(2)
    expect(scan.after.findings).toEqual([])
    expect(scan.sameLength).toBe(true)
    expect(scan.bytesBefore).toBe(input.length)

    const stripRes = await call('POST', '/api/_probe/strip', { body: input as BodyInit })
    expect(stripRes.status).toBe(200)
    expect(stripRes.headers.get('x-probe-removed')).toBe('2')
    const out = new Uint8Array(await stripRes.arrayBuffer())
    expect(out.length).toBe(input.length)
    expect(Buffer.from(out).includes(Buffer.from(LOCATION))).toBe(false)

    expect(calls).toEqual([])
    expect(platformCalls).toEqual([])
  })

  it('scan/strip 遇到坏文件：scan 报 ok=false，strip 400 且带中文原因', async () => {
    const { call } = setup()
    const bad = ascii('not a video at all')
    const scan = (await (await call('POST', '/api/_probe/scan', { body: bad })).json()) as { ok: boolean; before: { ok: boolean; error: string } }
    expect(scan.ok).toBe(false)
    expect(scan.before).toMatchObject({ ok: false, error: 'unsupported' })
    const res = await call('POST', '/api/_probe/strip', { body: bad })
    expect(res.status).toBe(400)
    const body = (await res.json()) as { error: { code: string; reason: string } }
    expect(body.error.code).toBe('unsupported')
    expect(body.error.reason).toMatch(/[一-龥]/)
  })

  it('空体 400，不写存储', async () => {
    const { call } = setup()
    expect((await call('POST', '/api/_probe/scan', { body: new Uint8Array(0) })).status).toBe(400)
  })
})

describe('dev=true：storage/put 先去位置再写', () => {
  it('视频写入存储的字节不含位置', async () => {
    const { storage, uploads } = fakeStorage()
    const { call } = setup({ storage })
    const input = cat(FTYP(), box('moov', box('mvhd', full(), fill(96)), udtaXyz()), box('mdat', VIDEO))
    const res = await call('POST', '/api/_probe/storage/put?kind=video', { body: input as BodyInit })
    const body = (await res.json()) as { ok: boolean; path: string; stripped: { removed: unknown[] } }
    expect(body.ok).toBe(true)
    expect(body.path).toMatch(/^probe\/[A-Za-z0-9_-]{16}\.mp4$/)
    expect(body.stripped.removed).toHaveLength(1)
    expect(uploads).toHaveLength(1)
    expect(uploads[0]!.bytes.length).toBe(input.length)
    expect(Buffer.from(uploads[0]!.bytes).includes(Buffer.from(LOCATION))).toBe(false)
    // 响应里的地址查询串不出现（页面复制前才替换；服务端响应允许，但这里确认没把 token 之外的内容当错误输出）
    expect(JSON.stringify(body)).not.toContain(LOCATION)
  })
  it('视频去不了位置 → 400，不写', async () => {
    const { storage, uploads } = fakeStorage()
    const { call } = setup({ storage })
    const res = await call('POST', '/api/_probe/storage/put?kind=video', { body: ascii('garbage garbage') })
    expect(res.status).toBe(400)
    expect(uploads).toEqual([])
  })
  it('带 EXIF 的图片拒收', async () => {
    const { storage, uploads } = fakeStorage()
    const { call } = setup({ storage })
    const jpeg = cat(Uint8Array.of(0xff, 0xd8, 0xff, 0xe1, 0, 12), ascii('Exif'), Uint8Array.of(0, 0), fill(16))
    const res = await call('POST', '/api/_probe/storage/put?kind=image', { body: jpeg as BodyInit })
    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({ error: { code: 'exif' } })
    expect(uploads).toEqual([])
  })
})

describe('dev=true：平台与环境变量', () => {
  it('无平台模块时如实报告', async () => {
    const { call } = setup({ platform: null })
    const plat = (await (await call('GET', '/api/_probe/platform')).json()) as { exports: unknown; note: string }
    expect(plat.exports).toBeNull()
    expect(plat.note).toBe('无平台模块')
    const put = await call('POST', '/api/_probe/storage/put?kind=video', { body: mp4WithGps().bytes as BodyInit })
    const body = (await put.json()) as { ok: boolean; notes: { name: string; note?: string }[] }
    expect(body.ok).toBe(false)
    expect(body.notes).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'platform', note: '无平台模块' }),
      // 假数据库对 db.storage 直接抛错（不在白名单），如实记为 error；真实环境没有该属性时是 note: '不存在'
      expect.objectContaining({ name: 'db.storage' }),
    ]))
  })

  it('平台导出只列名字与类型', async () => {
    const { call } = setup({ platform: { alpha: () => 1, beta: 'secret-string-value', gamma: { k: 1 } } })
    const text = await (await call('GET', '/api/_probe/platform')).text()
    const body = JSON.parse(text) as { exports: { name: string; type: string }[] }
    expect(body.exports).toEqual([
      { name: 'alpha', type: 'function' },
      { name: 'beta', type: 'string' },
      { name: 'gamma', type: 'object' },
    ])
    expect(text).not.toContain('secret-string-value')
  })

  it('环境变量只出名字，响应里没有值', async () => {
    vi.stubGlobal('Deno', {
      version: { deno: '2.0.0', v8: 'x', typescript: 'y' },
      env: { toObject: () => ({ STORAGE_SECRET: ENV_VALUE, BUCKET_NAME: 'bkt-value-xyz', UNRELATED: 'other-value-abc' }) },
    })
    const { call } = setup()
    const text = await (await call('GET', '/api/_probe/platform')).text()
    const body = JSON.parse(text) as { env: { available: boolean; names: string[] } }
    expect(body.env.available).toBe(true)
    expect(body.env.names).toEqual(['BUCKET_NAME', 'STORAGE_SECRET'])
    for (const v of [ENV_VALUE, 'bkt-value-xyz', 'other-value-abc']) expect(text).not.toContain(v)
  })

  it('错误信息去掉查询串与 Bearer、JWT', async () => {
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sigsigsig'
    const platform = {
      getStorage: () => {
        throw new Error(`fail https://x.test/obj?token=${TOKEN}&sig=zzz Bearer ${TOKEN}2 ${jwt}`)
      },
    }
    const { call } = setup({ platform })
    const text = await (await call('GET', '/api/_probe/platform')).text()
    expect(text).toContain('?…')
    expect(text).not.toContain(TOKEN)
    expect(text).not.toContain('sig=zzz')
    expect(text).not.toContain(jwt)
  })

  it('存储写入失败的错误信息同样去查询串，且长度截断', async () => {
    const storage = {
      from: () => ({
        upload: async () => {
          throw new Error(`boom https://x.test/o?token=${TOKEN} ${'x'.repeat(1000)}`)
        },
      }),
    }
    const { call } = setup({ storage })
    const res = await call('POST', '/api/_probe/storage/put?kind=video', { body: mp4WithGps().bytes as BodyInit })
    const text = await res.text()
    expect(text).not.toContain(TOKEN)
    const body = JSON.parse(text) as { attempts: { error?: { message: string } }[] }
    for (const a of body.attempts) if (a.error) expect(a.error.message.length).toBeLessThanOrEqual(300)
  })

  it('探针页自带脚本、不引外部资源', async () => {
    const { call } = setup()
    const res = await call('GET', '/api/_probe')
    expect(res.status).toBe(200)
    expect(res.headers.get('content-security-policy')).toContain("default-src 'none'")
    const html = await res.text()
    expect(html).not.toMatch(/<script[^>]+src=/i)
    expect(html).not.toMatch(/<link[^>]+href=/i)
    expect(html).not.toContain(LOCATION)
  })
})

describe('dev=true：sign-upload 与 urls', () => {
  it('sign-upload 返回 probe/ 路径与签名上传地址，不写对象', async () => {
    const { storage, uploads, signed } = fakeStorage()
    const { call } = setup({ storage })
    const res = await call('POST', '/api/_probe/storage/sign-upload?kind=image')
    const body = (await res.json()) as { ok: boolean; path: string; method: string; contentType: string; uploadUrl: string }
    expect(res.status).toBe(200)
    expect(body.ok).toBe(true)
    expect(body.path).toMatch(/^probe\/[A-Za-z0-9_-]{16}\.jpg$/)
    expect(body.method).toBe('PUT')
    expect(body.contentType).toBe('image/jpeg')
    expect(body.uploadUrl).toContain(body.path)
    expect(signed).toEqual([body.path])
    expect(uploads).toEqual([])
    const v = (await (await call('POST', '/api/_probe/storage/sign-upload?kind=video')).json()) as { path: string }
    expect(v.path).toMatch(/\.mp4$/)
  })
  it('sign-upload 校验 kind、只认 POST', async () => {
    const { storage, signed } = fakeStorage()
    const { call } = setup({ storage })
    for (const q of ['', '?kind=document', '?kind=']) {
      const res = await call('POST', `/api/_probe/storage/sign-upload${q}`)
      expect(res.status).toBe(400)
      expect(await res.json()).toMatchObject({ error: { code: 'invalid_kind' } })
    }
    expect((await call('GET', '/api/_probe/storage/sign-upload?kind=image')).status).toBe(404)
    expect(signed).toEqual([])
  })
  it('sign-upload 无存储时如实报告', async () => {
    const { call } = setup({ platform: null })
    const body = (await (await call('POST', '/api/_probe/storage/sign-upload?kind=image')).json()) as { ok: boolean; notes: { name: string }[] }
    expect(body.ok).toBe(false)
    expect(body.notes).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'platform', note: '无平台模块' })]))
  })
  it('sign-upload 失败信息去查询串', async () => {
    const storage = { from: () => ({ createSignedUploadUrl: async () => { throw new Error(`no https://x.test/o?token=${TOKEN}`) } }) }
    const { call } = setup({ storage })
    const text = await (await call('POST', '/api/_probe/storage/sign-upload?kind=image')).text()
    expect(text).not.toContain(TOKEN)
    expect(JSON.parse(text).ok).toBe(false)
  })
  it('urls 返回公开与签名读地址', async () => {
    const { storage } = fakeStorage()
    const { call } = setup({ storage })
    const path = 'probe/AAAAAAAAAAAAAAAA.jpg'
    const body = (await (await call('GET', `/api/_probe/storage/urls?path=${path}`)).json()) as { ok: boolean; path: string; publicUrl: string; signedUrl: string }
    expect(body).toMatchObject({ ok: true, path })
    expect(body.publicUrl).toContain(path)
    expect(body.signedUrl).toContain(path)
  })
  it.each(['probe/../x', 'other/AAAAAAAAAAAAAAAA.jpg', 'probe/short.jpg', 'probe/AAAAAAAAAAAAAAAA.exe', ''])('urls 越权路径 %j → 400', async (path) => {
    const { storage, calls } = fakeStorage()
    const { call } = setup({ storage })
    const res = await call('GET', `/api/_probe/storage/urls?path=${encodeURIComponent(path)}`)
    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({ error: { code: 'invalid_path' } })
    expect(calls).toEqual([])
  })
  it('urls 无存储 → 502 unavailable；错误方法 404', async () => {
    const { call } = setup({ platform: null })
    const res = await call('GET', '/api/_probe/storage/urls?path=probe/AAAAAAAAAAAAAAAA.jpg')
    expect(res.status).toBe(502)
    expect(await res.json()).toMatchObject({ error: { code: 'unavailable' } })
    expect((await call('POST', '/api/_probe/storage/urls?path=probe/AAAAAAAAAAAAAAAA.jpg')).status).toBe(404)
  })
})

// ---------------------------------------------------------------- 返工回归（code B-1、B-2 与低级建议）

describe('dev=true：有副作用的平台导出不被调用（B-1）', () => {
  it('delete/remove/upload/put/empty 等名字只列名字，不调用；工厂名字才调用', async () => {
    const spies = {
      deleteStorage: vi.fn(() => ({})),
      removeBucket: vi.fn(() => ({})),
      uploadStorageFile: vi.fn(() => ({})),
      putBucketObject: vi.fn(() => ({})),
      emptyBucket: vi.fn(() => ({})),
      clearStorage: vi.fn(() => ({})),
      updateStorageConfig: vi.fn(() => ({})),
      storageHelper: vi.fn(() => ({})),
      getStorage: vi.fn(() => ({ from: () => null })),
    }
    const { call } = setup({ platform: spies })
    const body = (await (await call('GET', '/api/_probe/platform')).json()) as { storageCandidates: { name: string; called?: boolean; skipped?: string }[] }
    for (const name of Object.keys(spies).filter((n) => n !== 'getStorage')) {
      expect(spies[name as keyof typeof spies], name).not.toHaveBeenCalled()
      const item = body.storageCandidates.find((c) => c.name === name)
      expect(item, name).toMatchObject({ called: false })
      expect(item?.skipped).toBeTruthy()
    }
    expect(spies.getStorage).toHaveBeenCalled()
    expect(body.storageCandidates.find((c) => c.name === 'getStorage')).toMatchObject({ called: true })
  })

  it('put / sign-upload / list / remove 的客户端探测同样不调用有副作用的导出', async () => {
    const dangerous = { deleteStorage: vi.fn(() => ({})), removeBucket: vi.fn(() => ({})), emptyStorage: vi.fn(() => ({})) }
    const { storage } = fakeStorage()
    const { call } = setup({ platform: { ...dangerous, createStorageClient: () => storage } })
    await call('POST', '/api/_probe/storage/put?kind=video', { body: mp4WithGps().bytes as BodyInit })
    await call('POST', '/api/_probe/storage/sign-upload?kind=image')
    await call('GET', '/api/_probe/storage/list')
    await call('POST', '/api/_probe/storage/remove')
    for (const [name, spy] of Object.entries(dangerous)) expect(spy, name).not.toHaveBeenCalled()
  })
})

describe('dev=true：8 类密钥形态不出现在响应里（B-2）', () => {
  const JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sigsigsigsig'
  const forms: [string, () => never][] = [
    ['sb_secret_', () => { throw new Error('bad key sb_secret_AbCdEf0123456789xyz') }],
    ['sb_publishable_', () => { throw new Error('bad key sb_publishable_AbCdEf0123456789xyz') }],
    ['AKIA', () => { throw new Error('creds AKIAIOSFODNN7EXAMPLE rejected') }],
    ['ASIA', () => { throw new Error('creds ASIAIOSFODNN7EXAMPLE rejected') }],
    ['apikey 字段', () => { throw new Error('request failed apikey=LEAKapikeyVAL') }],
    ['token 字段（JSON）', () => { throw new Error('body {"token": "LEAKtokenVAL"}') }],
    ['secret 字段', () => { throw new Error('config secret: LEAKsecretVAL') }],
    ['signature 字段', () => { throw new Error('url x signature=LEAKsigVAL&b=1') }],
    ['32 位以上长串', () => { throw new Error('id LEAKlongstring0123456789abcdefABCDEF0123456789') }],
    ['非 Error 对象', () => { throw { message: 'x', request: { headers: { apikey: 'LEAKheaderVAL', authorization: `Bearer ${JWT}` } }, config: { secret: 'LEAKcfgVAL' } } }],
    ['抛字符串', () => { throw `plain string with Authorization: LEAKauthVAL ${JWT}` }],
  ]
  const LEAKS = ['sb_secret_', 'sb_publishable_', 'AKIAIOSFODNN7EXAMPLE', 'ASIAIOSFODNN7EXAMPLE', 'LEAKapikeyVAL', 'LEAKtokenVAL', 'LEAKsecretVAL', 'LEAKsigVAL', 'LEAKlongstring', 'LEAKheaderVAL', 'LEAKcfgVAL', 'LEAKauthVAL', JWT, 'eyJhbGci']
  it.each(forms)('/platform：%s', async (_name, thrower) => {
    const { call } = setup({ platform: { getStorage: thrower } })
    const text = await (await call('GET', '/api/_probe/platform')).text()
    expect(JSON.parse(text).storageCandidates[0].error).toBeTruthy()
    for (const leak of LEAKS) expect(text, leak).not.toContain(leak)
  })
  it.each(forms)('/storage/put：%s', async (_name, thrower) => {
    const storage = { from: () => ({ upload: async () => thrower() }) }
    const { call } = setup({ storage })
    const text = await (await call('POST', '/api/_probe/storage/put?kind=video', { body: mp4WithGps().bytes as BodyInit })).text()
    expect(JSON.parse(text).ok).toBe(false)
    for (const leak of LEAKS) expect(text, leak).not.toContain(leak)
  })
  it('超长错误信息也被截断', async () => {
    const { call } = setup({ platform: { getStorage: () => { throw new Error('x '.repeat(100_000)) } } })
    const body = (await (await call('GET', '/api/_probe/platform')).json()) as { storageCandidates: { error: { message: string } }[] }
    expect(body.storageCandidates[0]!.error.message.length).toBeLessThanOrEqual(300)
  })
})

describe('dev=true：probe/ 对象上限（20 个）', () => {
  const names = (n: number) => Array.from({ length: n }, (_, i) => `${String(i).padStart(16, 'A')}.jpg`)
  it('满 20 个时 put 与 sign-upload 返回 409 too_many，不写不签', async () => {
    const { storage, uploads, signed } = fakeStorage(names(20))
    const { call } = setup({ storage })
    const put = await call('POST', '/api/_probe/storage/put?kind=video', { body: mp4WithGps().bytes as BodyInit })
    expect(put.status).toBe(409)
    expect(await put.json()).toMatchObject({ ok: false, error: { code: 'too_many' } })
    const sign = await call('POST', '/api/_probe/storage/sign-upload?kind=image')
    expect(sign.status).toBe(409)
    expect(await sign.json()).toMatchObject({ error: { code: 'too_many' } })
    expect(uploads).toEqual([])
    expect(signed).toEqual([])
  })
  it('19 个时仍可写与签', async () => {
    const { storage, uploads, signed } = fakeStorage(names(19))
    const { call } = setup({ storage })
    expect((await call('POST', '/api/_probe/storage/put?kind=video', { body: mp4WithGps().bytes as BodyInit })).status).toBe(200)
    expect((await call('POST', '/api/_probe/storage/sign-upload?kind=image')).status).toBe(200)
    expect(uploads).toHaveLength(1)
    expect(signed).toHaveLength(1)
  })
})

describe('dev=true：清理与响应头', () => {
  it('remove 删对象后删桶，返回 bucketDelete', async () => {
    const { storage, removed, deletedBuckets } = fakeStorage(['AAAAAAAAAAAAAAAA.jpg', 'BBBBBBBBBBBBBBBB.mp4', 'notaprobe.txt'], true)
    const { call } = setup({ storage })
    const body = (await (await call('POST', '/api/_probe/storage/remove')).json()) as { ok: boolean; removed: number; bucketDelete: { ok: boolean } }
    expect(body).toMatchObject({ ok: true, removed: 2, bucketDelete: { ok: true } })
    expect(removed.sort()).toEqual(['probe/AAAAAAAAAAAAAAAA.jpg', 'probe/BBBBBBBBBBBBBBBB.mp4'])
    expect(deletedBuckets).toEqual(['gs-probe'])
  })
  it('没有 deleteBucket 时如实报告 missing', async () => {
    const { storage } = fakeStorage(['AAAAAAAAAAAAAAAA.jpg'], false)
    const { call } = setup({ storage })
    const body = (await (await call('POST', '/api/_probe/storage/remove')).json()) as { ok: boolean; bucketDelete: { ok: boolean; error: { name: string } } }
    expect(body.ok).toBe(true)
    expect(body.bucketDelete).toMatchObject({ ok: false, error: { name: 'missing' } })
  })
  it('remove 空桶也尝试删桶', async () => {
    const { storage, deletedBuckets } = fakeStorage([], true)
    const { call } = setup({ storage })
    expect(await (await call('POST', '/api/_probe/storage/remove')).json()).toMatchObject({ ok: true, removed: 0, bucketDelete: { ok: true } })
    expect(deletedBuckets).toEqual(['gs-probe'])
  })

  it('探针的各类响应都带 x-content-type-options: nosniff', async () => {
    const { storage } = fakeStorage(['AAAAAAAAAAAAAAAA.jpg'], true)
    const { call } = setup({ storage })
    const video = cat(FTYP(), box('moov', box('mvhd', full(), fill(96)), udtaXyz()), box('mdat', VIDEO))
    const responses: [string, Response][] = [
      ['page', await call('GET', '/api/_probe')],
      ['platform', await call('GET', '/api/_probe/platform')],
      ['echo', await call('POST', '/api/_probe/echo', { body: 'x' })],
      ['scan', await call('POST', '/api/_probe/scan', { body: video })],
      ['strip', await call('POST', '/api/_probe/strip', { body: video })],
      ['strip 400', await call('POST', '/api/_probe/strip', { body: 'junk junk junk' })],
      ['put', await call('POST', '/api/_probe/storage/put?kind=video', { body: video })],
      ['sign-upload', await call('POST', '/api/_probe/storage/sign-upload?kind=image')],
      ['urls', await call('GET', '/api/_probe/storage/urls?path=probe/AAAAAAAAAAAAAAAA.jpg')],
      ['urls 400', await call('GET', '/api/_probe/storage/urls?path=x')],
      ['list', await call('GET', '/api/_probe/storage/list')],
      ['get 400', await call('GET', '/api/_probe/storage/get?path=x')],
      ['remove', await call('POST', '/api/_probe/storage/remove')],
    ]
    for (const [name, res] of responses) expect(res.headers.get('x-content-type-options'), name).toBe('nosniff')
  })
})

// ---------------------------------------------------------------- B-7 读回按扩展名定类型

describe('dev=true：storage/get 不信存储返回的类型（B-7）', () => {
  const HTML = '<script>alert(1)</script>'
  const cases: [string, string, string, boolean][] = [
    ['jpg', 'probe/AAAAAAAAAAAAAAAA.jpg', 'image/jpeg', false],
    ['mp4', 'probe/AAAAAAAAAAAAAAAA.mp4', 'video/mp4', false],
    ['bin', 'probe/AAAAAAAAAAAAAAAA.bin', 'application/octet-stream', true],
  ]
  const htmlStorage = (withSign: boolean) => ({
    from: () => ({
      download: async () => ({ data: new Blob([HTML], { type: 'text/html' }), error: null }),
      ...(withSign ? { createSignedUrl: async (p: string) => ({ data: { signedUrl: `https://cdn.test/s/${p}?token=${TOKEN}` }, error: null }) } : {}),
    }),
  })
  const expectSafe = (res: Response, type: string, attachment: boolean) => {
    expect(res.headers.get('content-type')).toBe(type)
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    expect(res.headers.get('content-security-policy')).toBe("default-src 'none'; sandbox")
    expect(res.headers.get('content-disposition')).toBe(attachment ? 'attachment' : null)
  }

  it.each(cases)('download 分支：存储说 text/html，%s 仍按扩展名定类型', async (_ext, path, type, attachment) => {
    const { call } = setup({ storage: htmlStorage(false) })
    const res = await call('GET', `/api/_probe/storage/get?path=${path}`)
    expect(res.status).toBe(200)
    expectSafe(res, type, attachment)
    expect(res.headers.get('x-probe-via')).toContain('download')
    expect(await res.text()).toBe(HTML)
  })

  it.each(cases)('download 分支带 Range（无签名地址）：仍 200 并标 ignored，%s', async (_ext, path, type, attachment) => {
    const { call } = setup({ storage: htmlStorage(false) })
    const res = await call('GET', `/api/_probe/storage/get?path=${path}`, { headers: { range: 'bytes=0-3' } })
    expect(res.status).toBe(200)
    expect(res.headers.get('x-probe-range')).toBe('ignored')
    expectSafe(res, type, attachment)
  })

  it.each(cases)('Range 分支：上游 206 + text/html，%s 仍按扩展名定类型并保留 content-range', async (_ext, path, type, attachment) => {
    let sent: { url: string; range: string | null } | null = null
    const upstream: typeof fetch = async (input, init) => {
      sent = { url: String(input), range: new Headers(init?.headers).get('range') }
      return new Response('<scr', {
        status: 206,
        headers: { 'content-type': 'text/html', 'content-range': 'bytes 0-3/25', 'content-length': '4', 'accept-ranges': 'bytes', 'content-disposition': 'inline', 'set-cookie': 'a=b' },
      })
    }
    const { call } = setup({ storage: htmlStorage(true), fetch: upstream })
    const res = await call('GET', `/api/_probe/storage/get?path=${path}`, { headers: { range: 'bytes=0-3' } })
    expect(res.status).toBe(206)
    expect(sent!.range).toBe('bytes=0-3')
    expect(res.headers.get('content-range')).toBe('bytes 0-3/25')
    expect(res.headers.get('content-length')).toBe('4')
    expect(res.headers.get('accept-ranges')).toBe('bytes')
    expect(res.headers.get('x-probe-upstream-status')).toBe('206')
    expect(res.headers.get('set-cookie')).toBeNull()
    expectSafe(res, type, attachment)
  })

  it('Range 分支：上游自带 content-disposition 不被转发（非 bin 不带 attachment）', async () => {
    const upstream: typeof fetch = async () => new Response('x', { status: 206, headers: { 'content-disposition': 'attachment', 'content-range': 'bytes 0-0/1' } })
    const { call } = setup({ storage: htmlStorage(true), fetch: upstream })
    const res = await call('GET', '/api/_probe/storage/get?path=probe/AAAAAAAAAAAAAAAA.jpg', { headers: { range: 'bytes=0-0' } })
    expect(res.headers.get('content-disposition')).toBeNull()
  })
})

// ---------------------------------------------------------------- B-8 探针页的 scrub / redact

describe('dev=true：探针页 scrub/redact（B-8）', () => {
  type Scrub = (v: unknown) => unknown
  const load = async (): Promise<{ redact: (u: string) => string; scrub: Scrub }> => {
    const { call } = setup()
    const html = await (await call('GET', '/api/_probe')).text()
    const from = html.indexOf('function redact(url)')
    const to = html.indexOf('function clock()')
    expect(from).toBeGreaterThan(0)
    expect(to).toBeGreaterThan(from)
    const src = html.slice(from, to)
    // 把 URL_IN_TEXT、SECRET_KEY 两个 var 也带上（它们在 redact 与 scrub 之间）
    return new Function(`${src}; return { redact: redact, scrub: scrub }`)() as { redact: (u: string) => string; scrub: Scrub }
  }

  it('签名地址只剩 origin、段数、扩展名与 ?…', async () => {
    const { redact } = await load()
    expect(redact('https://cdn.test/sign/gs-probe/probe/AAAAAAAAAAAAAAAA.jpg?token=SECRETVAL&x=1')).toBe('https://cdn.test/…(4 段).jpg?…')
    expect(redact('https://cdn.test/a/b.mp4')).toBe('https://cdn.test/…(2 段).mp4')
    expect(redact('https://cdn.test/')).toBe('https://cdn.test/…(0 段)')
    expect(redact('http://cdn.test:8080/x?y')).toBe('http://cdn.test:8080/…(1 段)?…')
  })
  it('路径里的令牌与 userinfo 被去掉', async () => {
    const { redact } = await load()
    const out = redact('https://user:pass@cdn.test/PATHTOKEN123/objects/file.webp?sig=1')
    expect(out).toBe('https://cdn.test/…(3 段).webp?…')
    expect(out).not.toMatch(/PATHTOKEN|user|pass/)
    expect(redact('https://cdn.test/PATHTOKENxyz')).not.toContain('PATHTOKEN')
    expect(redact('not a url')).toBe('not a url')
  })
  it('嵌套字段、数组与错误文本里的地址去敏，token 类字段值换成 …，其余原样', async () => {
    const { scrub } = await load()
    const input = {
      ok: false,
      ms: 12,
      note: '中文说明 unchanged',
      uploadUrl: 'https://cdn.test/up/p.jpg?token=LEAK1',
      token: 'LEAK2',
      nested: { deep: [{ signedUrl: 'https://u:p@cdn.test/LEAK3/a.mp4?sig=LEAK4', Signature: 'LEAK5', apikey: 'LEAK6', api_key: 'LEAK7', Authorization: 'LEAK8', secret: 'LEAK9', password: 'LEAKA', credential: 'LEAKB', sig: 'LEAKC', count: 3 }] },
      error: { message: 'PUT https://cdn.test/o/LEAKD/file.bin?X-Amz-Signature=LEAKE failed, retry https://cdn.test/o2/x.jpg' },
      nothing: null,
      tokenNull: { token: null },
      list: ['https://cdn.test/q/r.mp4?a=b', 'plain'],
    }
    const out = scrub(input) as typeof input
    const text = JSON.stringify(out)
    expect(text).not.toMatch(/LEAK/)
    expect(out.token).toBe('…')
    expect(out.uploadUrl).toBe('https://cdn.test/…(2 段).jpg?…')
    expect(out.error.message).toBe('PUT https://cdn.test/…(3 段).bin?… failed, retry https://cdn.test/…(2 段).jpg')
    expect(out.list).toEqual(['https://cdn.test/…(2 段).mp4?…', 'plain'])
    expect(out.ok).toBe(false)
    expect(out.ms).toBe(12)
    expect(out.note).toBe('中文说明 unchanged')
    expect(out.nothing).toBeNull()
    expect(out.tokenNull).toEqual({ token: null })
    expect(out.nested.deep[0]!.count).toBe(3)
    // 不改入参
    expect(input.token).toBe('LEAK2')
  })
})

// ---------------------------------------------------------------- 第二轮返工（B-2a、B-1a、B-8 幂等）

describe('dev=true：连接串、Basic、cookie 等形态不出现在响应里（B-2a）', () => {
  const forms: [string, string, string[]][] = [
    ['https userinfo', 'fetch failed https://LEAKuser:LEAKpw1@host.test/path', ['LEAKuser', 'LEAKpw1']],
    ['postgres 连接串', 'connect postgres://LEAKdbu:LEAKpw2@db.test:5432/app refused', ['LEAKdbu', 'LEAKpw2']],
    ['Authorization: Basic', 'bad header Authorization: Basic TEAKbasicAAAA', ['TEAKbasicAAAA']],
    ['Basic 单独出现', 'sent Basic TEAKbasicBBBB then failed', ['TEAKbasicBBBB']],
    ['cookie', 'cookie: session=LEAKsess1; other=LEAKother', ['LEAKsess1', 'LEAKother']],
    ['set-cookie', 'set-cookie: sid=LEAKsid; Path=/', ['LEAKsid']],
    ['private_key', 'config private_key=LEAKpk1 loaded', ['LEAKpk1']],
    ['session 字段', 'ctx session: LEAKsess2', ['LEAKsess2']],
    ['passwd / pwd', 'passwd=LEAKpass3 pwd: LEAKpwd4', ['LEAKpass3', 'LEAKpwd4']],
  ]
  const ALL = forms.flatMap(([, , l]) => l)
  const hostKept = (text: string, msg: string) => {
    if (msg.includes('host.test')) expect(text).toContain('host.test')
    if (msg.includes('db.test:5432')) expect(text).toContain('db.test:5432')
  }
  describe.each(forms)('%s', (_n, msg, leaks) => {
    it('/platform', async () => {
      const { call } = setup({ platform: { getStorage: () => { throw new Error(msg) } } })
      const text = await (await call('GET', '/api/_probe/platform')).text()
      for (const l of [...leaks, ...ALL.filter((x) => leaks.includes(x))]) expect(text, l).not.toContain(l)
      hostKept(text, msg)
    })
    it('/storage/put', async () => {
      const storage = { from: () => ({ upload: async () => { throw new Error(msg) } }) }
      const { call } = setup({ storage })
      const text = await (await call('POST', '/api/_probe/storage/put?kind=video', { body: mp4WithGps().bytes as BodyInit })).text()
      for (const l of leaks) expect(text, l).not.toContain(l)
      hostKept(text, msg)
    })
    it('/storage/sign-upload', async () => {
      const storage = { from: () => ({ createSignedUploadUrl: async () => { throw new Error(msg) } }) }
      const { call } = setup({ storage })
      const text = await (await call('POST', '/api/_probe/storage/sign-upload?kind=image')).text()
      expect(JSON.parse(text).ok).toBe(false)
      for (const l of leaks) expect(text, l).not.toContain(l)
      hostKept(text, msg)
    })
  })
})

describe('dev=true：平台导出的调用名单（B-1a）', () => {
  it('init/wipe/flush/erase/truncate 与 qoderStorage 不被调用；storage、getStorageClient 被调用', async () => {
    const mk = () => vi.fn(() => ({ from: () => null }))
    const spies = {
      initStorage: mk(), wipeStorage: mk(), flushStorage: mk(), eraseStorage: mk(), truncateStorage: mk(), qoderStorage: mk(),
      storage: mk(), getStorageClient: mk(),
    }
    const { call } = setup({ platform: spies })
    const body = (await (await call('GET', '/api/_probe/platform')).json()) as { storageCandidates: { name: string; called?: boolean }[] }
    for (const n of ['initStorage', 'wipeStorage', 'flushStorage', 'eraseStorage', 'truncateStorage', 'qoderStorage'] as const) {
      expect(spies[n], n).not.toHaveBeenCalled()
      expect(body.storageCandidates.find((c) => c.name === n)).toMatchObject({ called: false })
    }
    for (const n of ['storage', 'getStorageClient'] as const) {
      expect(spies[n], n).toHaveBeenCalled()
      expect(body.storageCandidates.find((c) => c.name === n)).toMatchObject({ called: true })
    }
  })
  it('put / sign-upload / list / remove 同样不调用', async () => {
    const dangerous = { initStorage: vi.fn(() => ({})), wipeStorage: vi.fn(() => ({})), flushBucket: vi.fn(() => ({})), qoderStorage: vi.fn(() => ({})) }
    const { storage } = fakeStorage()
    const { call } = setup({ platform: { ...dangerous, getStorageClient: () => storage } })
    await call('POST', '/api/_probe/storage/put?kind=video', { body: mp4WithGps().bytes as BodyInit })
    await call('POST', '/api/_probe/storage/sign-upload?kind=image')
    await call('GET', '/api/_probe/storage/list')
    await call('POST', '/api/_probe/storage/remove')
    for (const [n, spy] of Object.entries(dangerous)) expect(spy, n).not.toHaveBeenCalled()
  })
})

describe('dev=true：探针页 scrub 幂等（B-8）', () => {
  it('结果过两次、三次 scrub，地址仍是 …(N 段).ext', async () => {
    const { call } = setup()
    const html = await (await call('GET', '/api/_probe')).text()
    const src = html.slice(html.indexOf('function redact(url)'), html.indexOf('function clock()'))
    const { redact, scrub } = new Function(`${src}; return { redact: redact, scrub: scrub }`)() as { redact: (u: string) => string; scrub: (v: unknown) => unknown }
    const once = redact('https://cdn.test/a/b/c.jpg?token=X')
    expect(once).toBe('https://cdn.test/…(3 段).jpg?…')
    expect(redact(once)).toBe(once)
    expect(redact('https://cdn.test/a.jpg')).toBe('https://cdn.test/…(1 段).jpg')
    expect(redact(redact('https://cdn.test/a.jpg'))).toBe('https://cdn.test/…(1 段).jpg')
    const input = { a: 'PUT https://u:p@cdn.test/t/x.mp4?sig=1 failed', b: [{ url: 'https://cdn.test/q/r.bin' }], token: 'Z' }
    const one = scrub(input)
    expect(scrub(one)).toEqual(one)
    expect(scrub(scrub(one))).toEqual(one)
    expect(JSON.stringify(one)).not.toMatch(/…\(1 段\) 段|段\) 段/)
  })
})
