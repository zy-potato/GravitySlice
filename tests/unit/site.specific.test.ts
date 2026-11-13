/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * 站点专属用例（docs/DATA.md §12.5 末条、§12.4）：身份、Origin、体积、频控、隐私、500、M3 占位、并发交错。
 * 全部走 routes.mjs + 假数据库（tests/support/fake-site-db.ts），不触达任何网络。
 */
import { describe, expect, it, vi } from 'vitest'

import { PLACES } from '@/lib/places'
import { SLICES } from '@/data/store'
import { application } from '../../sites/functions/routes.mjs'
import { createSiteHarness, type Identity, type SiteApplication, type SiteHarness } from '../support/site-impl'
import { createFakeSiteDb } from '../support/fake-site-db'

const app = application as SiteApplication
const mk = (opts: Partial<Parameters<typeof createSiteHarness>[0]> = {}): SiteHarness =>
  createSiteHarness({ application: app, ...opts })

const BASE = { lat: 31.2304, lng: 121.4737 }
const MIN = 60_000
const HOUR = 60 * MIN
const UNKNOWN_SIGNAL = '00000000-0000-4000-8000-000000000000'
const body = async (res: Response): Promise<any> => res.json()
const emitBody = (slice = 'coffee', extra: Record<string, unknown> = {}) => ({
  slice, lat: BASE.lat, lng: BASE.lng, placeLabel: '楼下', note: '一起', need: 1, ttlMinutes: 30, ...extra,
})
const emitAs = (h: SiteHarness, identity: Identity, slice = 'coffee', extra: Record<string, unknown> = {}) =>
  h.raw('POST', '/api/signals', { identity, body: emitBody(slice, extra) })
const nearbyAs = (h: SiteHarness, identity: Identity, lat: number, lng: number, slice = 'coffee', radius = 500) =>
  h.raw('POST', '/api/signals/nearby', { identity, body: { slice, lat, lng, radius } })

const UNAUTH_REASON = '身份校验失败，请重新进入'
const INTERNAL_REASON = '服务开小差了，请稍后重试'

describe('身份：缺失或不对一律 401，且不泄露接口细节', () => {
  const protectedCalls: Array<[string, string, unknown?]> = [
    ['GET', '/api/visitors/me'],
    ['PATCH', '/api/visitors/me', { name: '新代号' }],
    ['POST', '/api/signals/nearby', { slice: 'coffee', lat: 31.2, lng: 121.4, radius: 500 }],
    ['POST', '/api/signals', emitBody()],
    ['GET', `/api/signals/${UNKNOWN_SIGNAL}`],
    ['POST', `/api/signals/${UNKNOWN_SIGNAL}/collapse`, {}],
    ['GET', '/api/me/signals'],
    ['POST', `/api/signals/${UNKNOWN_SIGNAL}/responses`, {}],
  ]

  it('无头、格式不合法、密钥不对、访客不存在、密钥过短：所有受保护接口 401 + 固定文案', async () => {
    const h = mk()
    const { identity } = await h.newVisitor()
    const wrongKey: Identity = { id: identity.id, key: h.newIdentity().key }
    const stranger = h.newIdentity()
    const cases: Array<[string, Identity | null, Record<string, string>?]> = [
      ['无身份头', null],
      ['访客 id 不是 UUID', { id: 'alice', key: identity.key }],
      ['密钥过短', { id: identity.id, key: 'short' }],
      ['id 对密钥不对', wrongKey],
      ['未注册的访客', stranger],
      ['只有 id 没有密钥', null, { 'x-gs-visitor': identity.id }],
    ]
    for (const [method, path, payload] of protectedCalls) {
      for (const [label, who, extra] of cases) {
        const res = await h.raw(method, path, { identity: who, headers: extra, body: payload })
        expect(res.status, `${method} ${path} / ${label}`).toBe(401)
        expect(await body(res)).toEqual({ error: { code: 'unauthorized', reason: UNAUTH_REASON } })
      }
    }
  })

  it('注册：缺头或格式错 401；已存在但密钥不对 401，且不覆盖原访客', async () => {
    const h = mk()
    expect((await h.raw('POST', '/api/visitors', { body: {} })).status).toBe(401)
    expect((await h.raw('POST', '/api/visitors', { identity: { id: 'x', key: 'y' }, body: {} })).status).toBe(401)
    const { identity, visitor } = await h.newVisitor()
    const hijack: Identity = { id: identity.id, key: h.newIdentity().key }
    const res = await h.raw('POST', '/api/visitors', { identity: hijack, body: { ageConfirmed: true, avatarSeed: 'zzzzzzzz' } })
    expect(res.status).toBe(401)
    expect((await h.api.getVisitor(visitor.id))?.avatarSeed).toBe(visitor.avatarSeed)
  })

  it('响应与错误体里不出现访客密钥', async () => {
    const h = mk()
    const { identity } = await h.newVisitor()
    const texts: string[] = []
    for (const res of [
      await h.raw('GET', '/api/visitors/me', { identity }),
      await emitAs(h, identity),
      await h.raw('GET', '/api/me/signals', { identity }),
      await h.raw('GET', '/api/visitors/me', { identity: { id: identity.id, key: h.newIdentity().key } }),
    ]) texts.push(await res.text())
    for (const t of texts) expect(t).not.toContain(identity.key)
  })

  it('未登录探测未知路径得 404（不暴露接口表）；已登录未知路径同样 404', async () => {
    const h = mk()
    const { identity } = await h.newVisitor()
    const anon = await h.raw('GET', '/api/nope')
    expect(anon.status).toBe(404)
    const authed = await h.raw('GET', '/api/nope', { identity })
    expect(authed.status).toBe(404)
    expect((await body(authed)).error.code).toBe('not_found')
    // 路径对但方法不对
    expect((await h.raw('DELETE', '/api/signals', { identity })).status).toBe(404)
  })

  it('/api/health 免身份、GET 不带 Origin 放行；dev 才返回 trustedIp（取不到可信 IP 时为 false）', async () => {
    const dev = mk({ dev: true })
    const res = await dev.raw('GET', '/api/health', { origin: null })
    expect(res.status).toBe(200)
    expect(await body(res)).toEqual({ ok: true, trustedIp: false, originOk: null }) // 无 Origin 时无从判断
    expect(await body(await dev.raw('GET', '/api/health'))).toEqual({ ok: true, trustedIp: false, originOk: true })
    expect((await dev.raw('GET', '/api/health', { origin: 'https://evil.test' })).status).toBe(403) // 跨域连 health 也拒
    const prod = mk({ dev: false })
    expect(await body(await prod.raw('GET', '/api/health'))).toEqual({ ok: true })
  })

  it('路径前缀兼容：/functions/v1/app/api/... 与 /app/api/...；非 /api 路径抛 BackendError(not_found, 404)', async () => {
    const h = mk()
    expect((await h.raw('GET', '/functions/v1/app/api/health')).status).toBe(200)
    expect((await h.raw('GET', '/app/api/health')).status).toBe(200)
    await expect(h.raw('GET', '/other')).rejects.toMatchObject({ code: 'not_found', status: 404 })
  })

  it('他人只返回公开字段；不存在或非 UUID 的 id 为 404', async () => {
    const h = mk()
    const a = await h.newVisitor()
    const b = await h.newVisitor()
    const other = await body(await h.raw('GET', `/api/visitors/${b.visitor.id}`, { identity: a.identity }))
    expect(Object.keys(other).sort()).toEqual(['avatarSeed', 'id', 'name'])
    const self = await body(await h.raw('GET', '/api/visitors/me', { identity: a.identity }))
    expect(Object.keys(self).sort()).toEqual(['ageConfirmedAt', 'avatarSeed', 'createdAt', 'id', 'name'])
    expect((await h.raw('GET', `/api/visitors/${crypto.randomUUID()}`, { identity: a.identity })).status).toBe(404)
    expect((await h.raw('GET', '/api/visitors/not-a-uuid', { identity: a.identity })).status).toBe(404)
  })
})

describe('Origin（同源检查）', () => {
  it('非 GET 缺 Origin 403；GET 缺 Origin 放行', async () => {
    const h = mk()
    const { identity } = await h.newVisitor()
    expect((await h.raw('POST', '/api/signals', { identity, body: emitBody(), origin: null })).status).toBe(403)
    expect((await h.raw('PATCH', '/api/visitors/me', { identity, body: { name: '甲' }, origin: null })).status).toBe(403)
    expect((await h.raw('GET', '/api/me/signals', { identity, origin: null })).status).toBe(200)
    expect(await h.fake.dump('signals')).toHaveLength(0)
  })

  it('跨域 Origin 一律 403（GET 与 POST）；响应不带任何 CORS 允许头', async () => {
    const h = mk()
    const { identity } = await h.newVisitor()
    for (const origin of ['https://evil.test', 'https://gs.test:8443', 'https://sub.gs.test', 'https://gs.test.evil.test', 'null', 'not a url']) {
      const post = await h.raw('POST', '/api/signals', { identity, body: emitBody(), origin })
      expect(post.status, origin).toBe(403)
      const get = await h.raw('GET', '/api/me/signals', { identity, origin })
      expect(get.status, origin).toBe(403)
      for (const name of get.headers.keys()) expect(name).not.toMatch(/^access-control-/)
    }
    const ok = await h.raw('GET', '/api/me/signals', { identity })
    for (const name of ok.headers.keys()) expect(name).not.toMatch(/^access-control-/)
  })

  it('如实记录：只比主机名加端口，不比协议、不分大小写（http/https 同主机都放行）', async () => {
    const h = mk()
    const { identity } = await h.newVisitor()
    for (const origin of ['http://gs.test', 'https://GS.TEST', 'https://gs.test:443']) {
      expect((await h.raw('GET', '/api/me/signals', { identity, origin })).status, origin).toBe(200)
    }
    expect((await h.raw('GET', '/api/me/signals', { identity, origin: 'https://gs.test:8443' })).status).toBe(403)
  })

  it('403 优先于身份校验和 M3 占位（跨域请求探测不到任何接口信息）', async () => {
    const h = mk()
    const res = await h.raw('POST', `/api/signals/${UNKNOWN_SIGNAL}/responses`, { origin: 'https://evil.test', body: {} })
    expect(res.status).toBe(403)
  })

  it('如实记录：Host / X-Forwarded-Host 被信任为本站来源（浏览器无法伪造 Host，也不能设置自定义头而不触发预检）', async () => {
    const h = mk()
    const { identity } = await h.newVisitor()
    // 跨站页面的浏览器请求：Origin=evil，Host 是真实站点 → 403
    const browserCrossSite = await h.raw('POST', '/api/signals', {
      identity, body: emitBody(), origin: 'https://evil.test', headers: { host: 'gs.test' },
    })
    expect(browserCrossSite.status).toBe(403)
    // 非浏览器客户端把 Host 设成 Origin 同值：服务端放行（Origin 本就可被非浏览器随意伪造，同源检查只防浏览器跨站）
    const forgedHost = await h.raw('POST', '/api/signals', {
      identity, body: emitBody('meal'), origin: 'https://evil.test', headers: { host: 'evil.test' },
    })
    const forgedForwarded = await h.raw('POST', '/api/signals', {
      identity, body: emitBody('gaming'), origin: 'https://evil.test', headers: { 'x-forwarded-host': 'evil.test' },
    })
    // 记录实际行为（见交接）：二者均被放行
    expect([forgedHost.status, forgedForwarded.status]).toEqual([201, 201])
    // X-Forwarded-Proto 不再参与判定（只比主机名加端口）：协议不符也放行
    const protoMismatch = await h.raw('GET', '/api/me/signals', {
      identity, origin: 'http://evil.test', headers: { 'x-forwarded-host': 'evil.test', 'x-forwarded-proto': 'https' },
    })
    expect(protoMismatch.status).toBe(200)
    // http 请求地址 + X-Forwarded-Proto: https + 同主机 https Origin 通过；异主机 403
    const viaGateway = (origin: string) =>
      h.raw('GET', '/api/me/signals', { identity, base: 'http://gs.test', origin, headers: { 'x-forwarded-proto': 'https' } })
    expect((await viaGateway('https://gs.test')).status).toBe(200)
    expect((await viaGateway('https://other.test')).status).toBe(403)
  })
})

describe('请求体：体积与格式', () => {
  it('声明长度超 8KB → 413（不读体）', async () => {
    const h = mk()
    const { identity } = await h.newVisitor()
    const res = await h.raw('POST', '/api/signals', {
      identity, rawBody: JSON.stringify(emitBody()), headers: { 'content-length': '9000' },
    })
    expect(res.status).toBe(413)
    expect((await body(res)).error.code).toBe('payload_too_large')
  })

  it('不声明长度的超大体（字符串与流）→ 413；恰好小于上限的合法体通过', async () => {
    const h = mk()
    const { identity } = await h.newVisitor()
    const big = JSON.stringify(emitBody('coffee', { note: 'a'.repeat(9000) }))
    expect((await h.raw('POST', '/api/signals', { identity, rawBody: big })).status).toBe(413)
    const stream = new ReadableStream({
      start(c) {
        for (let i = 0; i < 10; i += 1) c.enqueue(new TextEncoder().encode('x'.repeat(1000)))
        c.close()
      },
    })
    expect((await h.raw('POST', '/api/signals', { identity, rawBody: stream })).status).toBe(413)
    // 注册接口同样受限
    const reg = await h.raw('POST', '/api/visitors', { identity: h.newIdentity(), rawBody: 'x'.repeat(9000) })
    expect(reg.status).toBe(413)
    expect(h.fake.dump('visitors').length).toBe(1)
    expect(h.fake.dump('signals')).toHaveLength(0)
    // 大于业务上限但小于 8KB：走业务校验（400），不是 413
    const medium = await emitAs(h, identity, 'coffee', { note: 'a'.repeat(5000) })
    expect(medium.status).toBe(400)
  })

  it('非 JSON 类型、坏 JSON、数组体、缺体 → 400，且不产生副作用', async () => {
    const h = mk()
    const { identity } = await h.newVisitor()
    const bad = [
      await h.raw('POST', '/api/signals', { identity, rawBody: JSON.stringify(emitBody()), contentType: 'text/plain' }),
      await h.raw('POST', '/api/signals', { identity, rawBody: '{not json' }),
      await h.raw('POST', '/api/signals', { identity, rawBody: '[1,2,3]' }),
      await h.raw('POST', '/api/signals', { identity, rawBody: '"str"' }),
      await h.raw('POST', '/api/signals', { identity }),
    ]
    for (const r of bad) {
      expect(r.status).toBe(400)
      expect((await body(r)).error.code).toBe('invalid_input')
    }
    expect(h.fake.dump('signals')).toHaveLength(0)
    expect(h.fake.dump('signal_slots')).toHaveLength(0)
  })

  it('发信号字段非法一律 400 且不占名额', async () => {
    const h = mk()
    const { identity } = await h.newVisitor()
    const cases: Array<Record<string, unknown>> = [
      { slice: 'shopping' }, { slice: 5 }, { lat: 91 }, { lat: '31.2' }, { lng: 181 }, { lat: null },
      { need: 0 }, { need: 10 }, { need: 1.5 }, { need: '1' }, { ttlMinutes: 45 }, { ttlMinutes: '30' },
      { placeLabel: '   ' }, { placeLabel: 123 }, { placeLabel: '字'.repeat(31) }, { note: 5 }, { note: '字'.repeat(41) },
    ]
    for (const extra of cases) {
      const res = await emitAs(h, identity, 'coffee', extra)
      expect(res.status, JSON.stringify(extra)).toBe(400)
    }
    expect(h.fake.dump('signals')).toHaveLength(0)
    expect(h.fake.dump('signal_slots')).toHaveLength(0)
    expect((await emitAs(h, identity)).status).toBe(201)
  })

  it('未确认年满 18 岁发信号 403', async () => {
    const h = mk()
    const { identity } = await h.newVisitor(false)
    const res = await emitAs(h, identity)
    expect(res.status).toBe(403)
    expect((await body(res)).error.reason).toBe('请先确认年满 18 岁')
  })

  it('枚举全集：6 个切片、4 档有效期、4 档半径都接受，其余拒绝（与 src/data 常量一致）', async () => {
    const h = mk()
    for (const s of SLICES) {
      const v = await h.newVisitor()
      expect((await emitAs(h, v.identity, s.key)).status, s.key).toBe(201)
      const second = await emitAs(h, v.identity, s.key)
      expect((await body(second)).error.reason).toBe(`你已有一条进行中的「${s.name}」信号，结束它后再发`)
    }
    for (const ttl of [15, 30, 60, 120]) {
      const v = await h.newVisitor()
      expect((await emitAs(h, v.identity, 'coffee', { ttlMinutes: ttl })).status, String(ttl)).toBe(201)
    }
    const viewer = await h.newVisitor()
    for (const r of [500, 2000, 5000, 50000]) expect((await nearbyAs(h, viewer.identity, BASE.lat, BASE.lng, 'coffee', r)).status).toBe(200)
    for (const r of [0, 1000, 49999, 100000]) expect((await nearbyAs(h, viewer.identity, BASE.lat, BASE.lng, 'coffee', r)).status).toBe(400)
  })
})

describe('频控', () => {
  it('visitor 桶：全站 1 小时内第 301 个新访客 429；已存在的访客幂等重进不计；1 小时后恢复', async () => {
    const h = mk()
    const first = h.newIdentity()
    await h.register(first)
    for (let i = 1; i < 300; i += 1) await h.register(h.newIdentity())
    expect(h.fake.dump('visitors')).toHaveLength(300)
    const over = await h.raw('POST', '/api/visitors', { identity: h.newIdentity(), body: {} })
    expect(over.status).toBe(429)
    expect(await body(over)).toEqual({ error: { code: 'rate_limited', reason: '进入太频繁了，稍后再试' } })
    expect(h.fake.dump('visitors')).toHaveLength(300)
    // 已有访客重进不受影响
    expect((await h.raw('POST', '/api/visitors', { identity: first, body: {} })).status).toBe(200)
    h.advance(HOUR + 1000)
    expect((await h.raw('POST', '/api/visitors', { identity: h.newIdentity(), body: {} })).status).toBe(201)
  }, 30_000)

  it('emit 桶：同一访客 1 小时内第 11 次发信号 429，不留信号与占位；1 小时后恢复', async () => {
    const h = mk()
    const { identity, visitor } = await h.newVisitor()
    for (let i = 0; i < 10; i += 1) {
      const res = await emitAs(h, identity)
      expect(res.status, `第 ${i + 1} 次`).toBe(201)
      const id = (await body(res)).id
      expect((await h.raw('POST', `/api/signals/${id}/collapse`, { identity, body: {} })).status).toBe(200)
    }
    const over = await emitAs(h, identity)
    expect(over.status).toBe(429)
    expect(await body(over)).toEqual({ error: { code: 'rate_limited', reason: '发得太频繁了，稍后再试' } })
    expect(h.fake.dump('signals')).toHaveLength(10)
    expect(h.fake.dump('signal_slots')).toHaveLength(0)
    // 别的访客不受影响
    expect((await emitAs(h, (await h.newVisitor()).identity)).status).toBe(201)
    h.advance(HOUR + 1000)
    expect((await emitAs(h, identity)).status).toBe(201)
    expect(visitor.id).toBe(identity.id)
  })

  it('origin 桶：10 分钟内第 9 个不同原点格 429；同格重复不计；10 分钟后恢复；只存哈希不存坐标', async () => {
    const h = mk()
    const { identity } = await h.newVisitor()
    const at = (i: number) => nearbyAs(h, identity, 10 + i * 0.01, 100 + 0.0123, 'coffee', 500)
    for (let i = 0; i < 8; i += 1) expect((await at(i)).status, `格 ${i + 1}`).toBe(200)
    expect((await at(0)).status).toBe(200) // 同格重复
    const over = await at(8)
    expect(over.status).toBe(429)
    expect(await body(over)).toEqual({ error: { code: 'rate_limited', reason: '换位置太频繁了，稍后再试' } })
    const rows = h.fake.dump('rate_events').filter((r) => r.bucket === 'origin')
    expect(rows).toHaveLength(8) // 同格重复与被拒的都不写
    for (const r of rows) expect(String(r.cell)).toMatch(/^[0-9a-f]{16}$/)
    h.advance(10 * MIN + 1000)
    expect((await at(8)).status).toBe(200)
  })

  it('origin 桶：同 100m 格内的微小偏移视为同一格（不增加计数）', async () => {
    const h = mk()
    const { identity } = await h.newVisitor()
    for (let i = 0; i < 20; i += 1) {
      const res = await nearbyAs(h, identity, 10.0 + i * 0.000002, 100.0 + i * 0.000002)
      expect(res.status).toBe(200)
    }
    expect(h.fake.dump('rate_events').filter((r) => r.bucket === 'origin')).toHaveLength(1)
  })

  it('内置地点（68 个）不计频控、不写 rate_events，也不触发盐的生成', async () => {
    const h = mk()
    const { identity } = await h.newVisitor()
    expect(PLACES.length).toBe(68)
    for (const p of PLACES) {
      const res = await nearbyAs(h, identity, p.lat, p.lng)
      expect(res.status, p.id).toBe(200)
    }
    expect(h.fake.dump('rate_events').filter((r) => r.bucket === 'origin')).toHaveLength(0)
    expect(h.fake.dump('settings')).toHaveLength(0)
    // 自选点（不在地点表）才计数：偏离地点 1km
    const p0 = PLACES[0]!
    expect((await nearbyAs(h, identity, p0.lat + 0.01, p0.lng)).status).toBe(200)
    expect(h.fake.dump('rate_events').filter((r) => r.bucket === 'origin')).toHaveLength(1)
  })

  it('请求体里的 placeId / isBuiltin 之类声明被忽略（不能借此绕过频控）', async () => {
    const h = mk()
    const { identity } = await h.newVisitor()
    for (let i = 0; i < 8; i += 1) {
      const res = await h.raw('POST', '/api/signals/nearby', {
        identity, body: { slice: 'coffee', lat: 10 + i * 0.01, lng: 100, radius: 500, placeId: 'sh-peoples-square', builtin: true },
      })
      expect(res.status).toBe(200)
    }
    const over = await h.raw('POST', '/api/signals/nearby', {
      identity, body: { slice: 'coffee', lat: 11, lng: 100, radius: 500, placeId: 'sh-peoples-square', builtin: true },
    })
    expect(over.status).toBe(429)
  })

  it('rename 桶：24 小时内第 6 次改代号 429，同名重复不计，24 小时后恢复', async () => {
    const h = mk()
    const { identity } = await h.newVisitor()
    const rename = (name: string) => h.raw('PATCH', '/api/visitors/me', { identity, body: { name } })
    for (let i = 1; i <= 5; i += 1) expect((await rename(`代号${i}`)).status).toBe(200)
    expect((await rename('代号5')).status).toBe(200) // 与当前同名：不计次数
    const over = await rename('代号6')
    expect(over.status).toBe(429)
    expect(await body(over)).toEqual({ error: { code: 'rate_limited', reason: '改得太频繁了，明天再试' } })
    expect((await body(await h.raw('GET', '/api/visitors/me', { identity }))).name).toBe('代号5')
    h.advance(23 * HOUR)
    expect((await rename('代号6')).status).toBe(429)
    h.advance(HOUR + 1000)
    expect((await rename('代号6')).status).toBe(200)
  })

  it('rename 桶的行保留 24 小时，其余桶 1 小时后被写入时顺手清掉', async () => {
    const h = mk()
    const { identity } = await h.newVisitor()
    await h.raw('PATCH', '/api/visitors/me', { identity, body: { name: '甲' } })
    await emitAs(h, identity)
    h.advance(2 * HOUR)
    await h.raw('PATCH', '/api/visitors/me', { identity, body: { name: '乙' } })
    await emitAs(h, identity, 'meal')
    const rows = h.fake.dump('rate_events')
    expect(rows.filter((r) => r.bucket === 'rename')).toHaveLength(2)
    expect(rows.filter((r) => r.bucket === 'emit')).toHaveLength(1)
  })

  it('并发绕过：7 个并发改名只成 5 个；20 个并发新原点格只成 8 个（先写事件、重读、超限撤销自己那行）', async () => {
    const h = mk()
    const { identity } = await h.newVisitor()
    const renames = await Promise.all(
      Array.from({ length: 7 }, (_, i) => h.raw('PATCH', '/api/visitors/me', { identity, body: { name: `并发${i}` } })),
    )
    expect(renames.filter((r) => r.status === 200)).toHaveLength(5)
    expect(renames.filter((r) => r.status === 429)).toHaveLength(2)
    expect(h.fake.dump('rate_events').filter((r) => r.bucket === 'rename')).toHaveLength(5)

    const nearby = await Promise.all(
      Array.from({ length: 20 }, (_, i) => nearbyAs(h, identity, 20 + i * 0.01, 100.5)),
    )
    expect(nearby.filter((r) => r.status === 200)).toHaveLength(8)
    expect(nearby.filter((r) => r.status === 429)).toHaveLength(12)
    expect(h.fake.dump('rate_events').filter((r) => r.bucket === 'origin')).toHaveLength(8)
  })

  it('失败的请求不消耗额度：被 409 拒绝的 emit、插入失败的 emit 都不留 emit 事件', async () => {
    const h = mk()
    const { identity } = await h.newVisitor()
    expect((await emitAs(h, identity)).status).toBe(201)
    for (let i = 0; i < 15; i += 1) expect((await emitAs(h, identity)).status).toBe(409)
    expect(h.fake.dump('rate_events').filter((r) => r.bucket === 'emit')).toHaveLength(1)
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      h.fake.failWhen({ table: 'signals', op: 'insert' })
      expect((await emitAs(h, identity, 'meal')).status).toBe(500)
    } finally {
      spy.mockRestore()
    }
    expect(h.fake.dump('rate_events').filter((r) => r.bucket === 'emit')).toHaveLength(1)
    expect(h.fake.dump('signal_slots')).toHaveLength(1)
  })

  describe('origin 桶 R-2：复核超限不撤销自己那行，预判含已出现过的格', () => {
    const cell = (i: number) => ({ lat: 40 + i * 0.01, lng: 100.5 })
    const q = (h: SiteHarness, id: Identity, i: number) => nearbyAs(h, id, cell(i).lat, cell(i).lng)
    const distinctCells = (h: SiteHarness) =>
      new Set(h.fake.dump('rate_events').filter((r) => r.bucket === 'origin').map((r) => r.cell)).size

    it('顺序 7 格后并发 3 个新格 c + 3 个新格 d，再各查一次：拿到 200 的不同格数不超过 8', async () => {
      const h = mk()
      const { identity } = await h.newVisitor()
      const okCells = new Set<number>()
      for (let i = 0; i < 7; i += 1) {
        expect((await q(h, identity, i)).status).toBe(200)
        okCells.add(i)
      }
      const newCells = [7, 8, 9, 10, 11, 12]
      const first = await Promise.all(newCells.map((i) => q(h, identity, i)))
      first.forEach((r, k) => r.status === 200 && okCells.add(newCells[k]!))
      for (const i of newCells) if ((await q(h, identity, i)).status === 200) okCells.add(i)
      expect(okCells.size).toBeLessThanOrEqual(8)
    })

    it('库里不同格数超过 8 后（模拟并发超发留下的行），已出现过的格也 429；窗口过去后恢复', async () => {
      const h = mk()
      const { identity } = await h.newVisitor()
      for (let i = 0; i < 7; i += 1) await q(h, identity, i)
      // 实测：本线束下的并发（锁步交错）不会让库里超过 8 格；这里直接补 3 行，构造并发超发后的库状态
      const db = h.fake.client as { from(t: string): any }
      for (let k = 0; k < 3; k += 1) {
        await db.from('rate_events').insert({
          id: crypto.randomUUID(), bucket: 'origin', key: `v:${identity.id}`, cell: `ffffffffffffff0${k}`, at: new Date(h.now()).toISOString(),
        })
      }
      expect(distinctCells(h)).toBe(10)
      for (const i of [0, 3, 6]) expect((await q(h, identity, i)).status, `已出现过的格 ${i}`).toBe(429)
      expect(distinctCells(h)).toBe(10) // 拒绝不写行
      h.advance(10 * MIN + 1000)
      expect((await q(h, identity, 0)).status).toBe(200)
    })

    it('顺序场景不被误伤：8 格都 200，第 9 个新格 429 且不写行，之后前 8 格任一仍 200', async () => {
      const h = mk()
      const { identity } = await h.newVisitor()
      for (let i = 0; i < 8; i += 1) expect((await q(h, identity, i)).status).toBe(200)
      expect((await q(h, identity, 8)).status).toBe(429)
      expect(distinctCells(h)).toBe(8)
      for (const i of [0, 4, 7]) expect((await q(h, identity, i)).status, `格 ${i}`).toBe(200)
      expect(distinctCells(h)).toBe(8)
    })
  })

  it('清理按桶进行：别的访客写入时，前一访客超期的频控行也被删', async () => {
    const h = mk()
    const a = await h.newVisitor()
    const b = await h.newVisitor()
    await emitAs(h, a.identity)
    await nearbyAs(h, a.identity, 30.5, 100.5)
    const keyA = `v:${a.visitor.id}`
    expect(h.fake.dump('rate_events').some((r) => r.key === keyA)).toBe(true)
    h.advance(HOUR + 1000)
    await emitAs(h, b.identity)
    await nearbyAs(h, b.identity, 30.5, 100.5)
    expect(h.fake.dump('rate_events').some((r) => r.key === keyA && (r.bucket === 'emit' || r.bucket === 'origin'))).toBe(false)
  })

  it('并发 4 个同切片 emit：emit 桶行数等于 201 的个数', async () => {
    const h = mk()
    const { identity } = await h.newVisitor()
    const rs = await Promise.all(Array.from({ length: 4 }, () => emitAs(h, identity)))
    const ok = rs.filter((r) => r.status === 201).length
    expect(ok).toBe(1)
    expect(h.fake.dump('rate_events').filter((r) => r.bucket === 'emit')).toHaveLength(ok)
  })

  it('同一 id 并发注册：visitor 桶与 all 键的行数等于 201 的个数', async () => {
    const h = mk()
    const identity = h.newIdentity()
    const rs = await Promise.all(Array.from({ length: 4 }, () => h.raw('POST', '/api/visitors', { identity, body: {} })))
    const created = rs.filter((r) => r.status === 201).length
    expect(created).toBe(1)
    expect(h.fake.dump('visitors')).toHaveLength(1)
    const rows = h.fake.dump('rate_events').filter((r) => r.bucket === 'visitor' && r.key === 'all')
    expect(rows).toHaveLength(created)
  })

  it('频控键里没有明文 IP：带各种 IP 头也不进库（TRUSTED_IP_HEADER 缺省为 null）', async () => {
    const h = mk()
    const { identity } = await h.newVisitor()
    const headers = { 'x-forwarded-for': '203.0.113.7, 198.51.100.9', 'x-real-ip': '203.0.113.7', 'cf-connecting-ip': '203.0.113.7' }
    await h.raw('POST', '/api/signals/nearby', { identity, headers, body: { slice: 'coffee', lat: 10.5, lng: 100.5, radius: 500 } })
    await emitAs(h, identity)
    const dump = JSON.stringify(['visitors', 'signals', 'signal_slots', 'rate_events', 'settings', 'responses', 'accept_slots', 'rooms', 'room_messages'].map((t) => h.fake.dump(t)))
    expect(dump).not.toContain('203.0.113')
    expect(dump).not.toContain('198.51.100')
    expect(h.fake.dump('rate_events').every((r) => String(r.key).startsWith('v:') || r.key === 'all')).toBe(true)
  })
})

describe('不信任客户端声明', () => {
  it('忽略请求体里的 isDemo 与 visitorId；操作者取自身份头', async () => {
    const h = mk()
    const a = await h.newVisitor()
    const b = await h.newVisitor()
    const res = await emitAs(h, a.identity, 'coffee', { isDemo: true, visitorId: b.visitor.id, initiator: { id: b.visitor.id } })
    expect(res.status).toBe(201)
    const view = await body(res)
    expect(view.isDemo).toBe(false)
    expect(view.initiator.id).toBe(a.visitor.id)
    expect(h.fake.dump('signals')[0]?.visitor_id).toBe(a.visitor.id)
    // 对别人也不是演示
    const seen = await body(await nearbyAs(h, b.identity, BASE.lat, BASE.lng))
    expect(seen.items).toHaveLength(1)
    expect(seen.items[0].isDemo).toBe(false)
    // 请求体或查询串里的 visitorId 不能让别人替我操作 / 读取
    const mine = await body(await h.raw('GET', `/api/me/signals?visitorId=${a.visitor.id}`, { identity: b.identity }))
    expect(mine.items).toHaveLength(0)
    const collapse = await h.raw('POST', `/api/signals/${view.id}/collapse`, { identity: b.identity, body: { visitorId: a.visitor.id } })
    expect(collapse.status).toBe(403)
    expect((await body(await h.raw('GET', `/api/signals/${view.id}`, { identity: a.identity }))).status).toBe('active')
  })

  it('注册忽略请求体 name / id：代号服务端生成；ageConfirmed 只能从无到有，时间取服务端时钟', async () => {
    const h = mk()
    const identity = h.newIdentity()
    const res = await h.raw('POST', '/api/visitors', {
      identity, body: { name: '黑客', id: crypto.randomUUID(), ageConfirmedAt: '1999-01-01T00:00:00Z', ageConfirmed: true },
    })
    expect(res.status).toBe(201)
    const v = await body(res)
    expect(v.id).toBe(identity.id)
    expect(v.name).not.toBe('黑客')
    expect(v.ageConfirmedAt).toBe(new Date(h.now()).toISOString())
    h.advance(MIN)
    const again = await body(await h.raw('POST', '/api/visitors', { identity, body: { ageConfirmed: false } }))
    expect(again.ageConfirmedAt).toBe(v.ageConfirmedAt)
    const bad = await h.raw('POST', '/api/visitors', { identity, body: { avatarSeed: 'BAD SEED' } })
    expect(bad.status).toBe(400)
    const badType = await h.raw('POST', '/api/visitors', { identity, body: { ageConfirmed: 'yes' } })
    expect(badType.status).toBe(400)
  })

  it('不能结束别人的信号（403）；不能看别人 removed 的信号；不存在 404', async () => {
    const h = mk()
    const a = await h.newVisitor()
    const b = await h.newVisitor()
    const id = (await body(await emitAs(h, a.identity))).id
    expect((await h.raw('POST', `/api/signals/${id}/collapse`, { identity: b.identity, body: {} })).status).toBe(403)
    expect((await h.raw('POST', `/api/signals/${UNKNOWN_SIGNAL}/collapse`, { identity: a.identity, body: {} })).status).toBe(404)
    expect((await h.raw('GET', '/api/signals/not-a-uuid', { identity: a.identity })).status).toBe(404)
    // removed（M3 举报下架）对非本人 404，对本人仍可见
    await (h.fake.client as any).from('signals').update({ status: 'removed' }).eq('id', id)
    expect((await h.raw('GET', `/api/signals/${id}`, { identity: b.identity })).status).toBe(404)
    expect((await h.raw('GET', `/api/signals/${id}`, { identity: a.identity })).status).toBe(200)
    const gone = await body(await nearbyAs(h, b.identity, BASE.lat, BASE.lng))
    expect(gone.items).toHaveLength(0)
  })
})

describe('隐私：响应与全部表不含原始坐标 / IP / 密钥明文', () => {
  const PRECISE = { lat: 31.230412345, lng: 121.473712345 }

  it('发信号 + 查附近 + 读取 + 改名 + 结束之后，各表与每个响应都干净', async () => {
    const h = mk()
    const a = await h.newVisitor()
    const b = await h.newVisitor()
    const texts: string[] = []
    const take = async (res: Response) => {
      const t = await res.text()
      texts.push(t)
      return t ? JSON.parse(t) : null
    }
    const emitted = await take(await emitAs(h, a.identity, 'coffee', { lat: PRECISE.lat, lng: PRECISE.lng }))
    await take(await nearbyAs(h, b.identity, PRECISE.lat + 0.0003, PRECISE.lng + 0.0003, 'coffee', 5000))
    await take(await h.raw('GET', `/api/signals/${emitted.id}`, { identity: b.identity }))
    await take(await h.raw('GET', '/api/me/signals', { identity: a.identity }))
    await take(await h.raw('GET', '/api/visitors/me', { identity: a.identity }))
    await take(await h.raw('GET', `/api/visitors/${a.visitor.id}`, { identity: b.identity }))
    await take(await h.raw('PATCH', '/api/visitors/me', { identity: a.identity, body: { name: '新代号' } }))
    // 回应 → 同意 → 房间 → 消息：各接口的响应与新表里都不能出现坐标
    const resp = await take(await h.raw('POST', `/api/signals/${emitted.id}/responses`, { identity: b.identity, body: {} }))
    await take(await h.raw('GET', `/api/signals/${emitted.id}/responses`, { identity: a.identity }))
    const room = await take(await h.raw('POST', `/api/responses/${resp.id}/accept`, { identity: a.identity, body: {} }))
    await take(await h.raw('GET', `/api/signals/${emitted.id}/room`, { identity: b.identity }))
    await take(await h.raw('GET', '/api/rooms', { identity: a.identity }))
    await take(await h.raw('GET', `/api/rooms/${room.id}`, { identity: b.identity }))
    await take(await h.raw('POST', `/api/rooms/${room.id}/messages`, { identity: b.identity, body: { text: '我到了' } }))
    await take(await h.raw('GET', `/api/rooms/${room.id}/messages`, { identity: a.identity }))
    await take(await h.raw('GET', `/api/signals/${emitted.id}`, { identity: b.identity }))
    await take(await h.raw('POST', `/api/signals/${emitted.id}/collapse`, { identity: a.identity, body: {} }))
    await take(await h.raw('GET', '/api/health'))
    await take(await h.raw('GET', '/api/nope', { identity: a.identity }))

    const all = texts.join('\n')
    const dumps = ['visitors', 'signals', 'signal_slots', 'rate_events', 'settings', 'responses', 'accept_slots', 'rooms', 'room_messages'].map((t) => JSON.stringify(h.fake.dump(t))).join('\n')
    const forbiddenValues = ['31.2304', '121.4737', '31.23041', '121.47371', String(PRECISE.lat), String(PRECISE.lng)]
    for (const v of forbiddenValues) {
      expect(all, `响应含 ${v}`).not.toContain(v)
      expect(dumps, `库含 ${v}`).not.toContain(v)
    }
    for (const secret of [a.identity.key, b.identity.key]) {
      expect(all).not.toContain(secret)
      expect(dumps).not.toContain(secret)
    }
    // 响应：无坐标 / 密钥 / 哈希字段名
    for (const field of ['"lat"', '"lng"', 'latGrid', 'lngGrid', 'lat_grid', 'lng_grid', 'key_hash', 'keyHash', '"cell"', 'latitude', 'longitude']) {
      expect(all, field).not.toContain(field)
    }
    // 库：signals 只有整数格号，没有任何浮点坐标列；key_hash 是 SHA-256 十六进制
    const sig = h.fake.dump('signals')[0] as Record<string, unknown>
    expect(Number.isInteger(sig.lat_grid)).toBe(true)
    expect(Number.isInteger(sig.lng_grid)).toBe(true)
    expect(Object.keys(sig).filter((k) => /lat|lng/.test(k)).sort()).toEqual(['lat_grid', 'lng_grid'])
    for (const v of h.fake.dump('visitors')) expect(String(v.key_hash)).toMatch(/^[0-9a-f]{64}$/)
    // 新表只有身份、状态、文字与时间：任何一列名都不含坐标
    for (const t of ['responses', 'accept_slots', 'rooms', 'room_messages']) {
      const rows = h.fake.dump(t)
      expect(rows.length, t).toBeGreaterThan(0)
      for (const row of rows) expect(Object.keys(row).filter((k) => /lat|lng|coord|ip|key/i.test(k)), t).toEqual([])
    }
    // 视图里的发起人只有公开字段
    expect(Object.keys(emitted.initiator).sort()).toEqual(['avatarSeed', 'id', 'name'])
    expect(Object.keys(emitted).sort()).toEqual([
      'createdAt', 'distanceBand', 'endedAt', 'expiresAt', 'id', 'initiator', 'isDemo', 'myResponse', 'need', 'note', 'placeLabel',
      'remaining', 'responseCount', 'slice', 'status', 'ttlMinutes',
    ].filter((k) => k !== 'distanceBand'))
  })

  it('入库格号还原的坐标离输入不超过 ~150m（200m 网格）', async () => {
    const h = mk()
    const a = await h.newVisitor()
    await emitAs(h, a.identity, 'coffee', { lat: PRECISE.lat, lng: PRECISE.lng })
    const { gridCoord, haversineMeters } = await import('../../sites/functions/geo.mjs')
    const row = h.fake.dump('signals')[0] as Record<string, number>
    const at = gridCoord(row.lat_grid, row.lng_grid, 200)
    expect(haversineMeters(PRECISE.lat, PRECISE.lng, at.lat, at.lng)).toBeLessThanOrEqual(200 * Math.SQRT1_2 + 5)
  })
})

describe('500：不泄露异常信息', () => {
  const clean = (text: string) => {
    for (const leak of ['secret', '10.0.0.5', 'stack', 'boom', ' at ', '.mjs']) expect(text).not.toContain(leak)
  }

  it('数据库返回 error：500 + 固定文案', async () => {
    const h = mk()
    const { identity } = await h.newVisitor()
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      h.fake.failWhen({ table: 'signals', op: 'select' }, { code: 'XX000', message: 'secret-db-host 10.0.0.5 stack at x.mjs' })
      const res = await h.raw('GET', `/api/signals/${UNKNOWN_SIGNAL}`, { identity })
      expect(res.status).toBe(500)
      const text = await res.text()
      expect(JSON.parse(text)).toEqual({ error: { code: 'internal', reason: INTERNAL_REASON } })
      clean(text)
      clean(JSON.stringify(spy.mock.calls))
    } finally {
      spy.mockRestore()
    }
  })

  it('数据库抛异常：500 + 固定文案，日志不含异常 message', async () => {
    const throwing = { from() { throw new Error('boom secret 10.0.0.5') } }
    const h = mk({ db: throwing })
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const res = await h.raw('GET', '/api/visitors/me', { identity: h.newIdentity() })
      expect(res.status).toBe(500)
      const text = await res.text()
      expect(JSON.parse(text)).toEqual({ error: { code: 'internal', reason: INTERNAL_REASON } })
      clean(text)
      clean(JSON.stringify(spy.mock.calls))
      expect(spy).toHaveBeenCalled()
    } finally {
      spy.mockRestore()
    }
  })

  it('注册时插入失败 → 500，不留半条访客', async () => {
    const h = mk()
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      h.fake.failWhen({ table: 'visitors', op: 'insert' }, { message: 'secret' })
      const res = await h.raw('POST', '/api/visitors', { identity: h.newIdentity(), body: {} })
      expect(res.status).toBe(500)
      expect((await body(res)).error.reason).toBe(INTERNAL_REASON)
      expect(h.fake.dump('visitors')).toHaveLength(0)
    } finally {
      spy.mockRestore()
    }
  })
})

describe('M3-5 路由占位：先过 Origin 与身份，再 501（只剩举报与拉黑）', () => {
  const routes: Array<[string, string]> = [
    ['POST', '/api/reports'],
    ['POST', '/api/blocks'],
  ]

  it('无身份 401、身份正确 501 {code: not_implemented}', async () => {
    const h = mk()
    const { identity } = await h.newVisitor()
    for (const [method, path] of routes) {
      const payload = method === 'GET' ? undefined : {}
      const anon = await h.raw(method, path, { body: payload })
      expect(anon.status, `${method} ${path} 匿名`).toBe(401)
      const ok = await h.raw(method, path, { identity, body: payload })
      expect(ok.status, `${method} ${path}`).toBe(501)
      expect((await body(ok)).error.code).toBe('not_implemented')
    }
  })
})

describe('并发交错（DATA §12.4：只靠两个 UNIQUE 保证上限）', () => {
  const slotInvariant = (h: SiteHarness, label = '') => {
    const slots = h.fake.dump('signal_slots')
    const signals = h.fake.dump('signals')
    const active = signals.filter((s) => s.status === 'active')
    expect(slots.length, `${label} 占位数`).toBeLessThanOrEqual(3)
    for (const slot of slots) {
      const sig = signals.find((s) => s.id === slot.signal_id)
      expect(sig?.status, `${label} 占位 ${String(slot.slice)} 对应信号应 active`).toBe('active')
    }
    for (const s of active) {
      expect(slots.some((slot) => slot.signal_id === s.id), `${label} active 信号 ${String(s.slice)} 应有占位`).toBe(true)
    }
    const byVisitorSlice = new Set(active.map((s) => `${String(s.visitor_id)}/${String(s.slice)}`))
    expect(byVisitorSlice.size, `${label} 每切片至多 1 条`).toBe(active.length)
  }

  it('同一访客同切片两个 emit，B 在 A 读占位之后、插入占位之前抢先完成：只成 1 条', async () => {
    const h = mk()
    const { identity } = await h.newVisitor()
    let resB: Response | undefined
    // A 的调用序号：1 校验身份、2 读频控、3 读本人占位；B 在第 3 次之后插入
    h.fake.afterCall(3, async () => {
      resB = await emitAs(h, identity)
    })
    const resA = await emitAs(h, identity)
    expect(resB?.status).toBe(201)
    expect(resA.status).toBe(409)
    expect((await body(resA)).error.reason).toBe('你已有一条进行中的「咖啡」信号，结束它后再发')
    expect(h.fake.dump('signals')).toHaveLength(1)
    expect(h.fake.dump('signal_slots')).toHaveLength(1)
    slotInvariant(h)
  })

  it('同一访客同切片同时发 2 条（自然交错）：一成一败', async () => {
    const h = mk()
    const { identity } = await h.newVisitor()
    const results = await Promise.all([emitAs(h, identity), emitAs(h, identity)])
    expect(results.map((r) => r.status).sort()).toEqual([201, 409])
    expect(h.fake.dump('signals')).toHaveLength(1)
    slotInvariant(h)
  })

  it('不同切片并发 4 条（自然交错）：最多 3 条成功，第 4 条 409 上限', async () => {
    const h = mk()
    const { identity } = await h.newVisitor()
    const slices = ['coffee', 'meal', 'gaming', 'badminton']
    const results = await Promise.all(slices.map((s) => emitAs(h, identity, s)))
    const statuses = results.map((r) => r.status).sort()
    expect(statuses).toEqual([201, 201, 201, 409])
    const failed = results.find((r) => r.status === 409)!
    expect((await body(failed)).error.reason).toBe('最多同时进行 3 条信号，先结束一条再发')
    expect(h.fake.dump('signals')).toHaveLength(3)
    expect(h.fake.dump('signal_slots').map((s) => s.slot_no).sort()).toEqual([1, 2, 3])
    slotInvariant(h)
  })

  it('不同切片 4 条：A 读占位后，其余 3 条抢先占满，A 收到上限 409（定向交错）', async () => {
    const h = mk()
    const { identity } = await h.newVisitor()
    h.fake.afterCall(3, async () => {
      for (const s of ['meal', 'gaming', 'badminton']) expect((await emitAs(h, identity, s)).status).toBe(201)
    })
    const resA = await emitAs(h, identity, 'coffee')
    expect(resA.status).toBe(409)
    expect((await body(resA)).error.reason).toBe('最多同时进行 3 条信号，先结束一条再发')
    expect(h.fake.dump('signals')).toHaveLength(3)
    slotInvariant(h)
  })

  it('emit 与 collapse 在每个可能的交错点：占位都不泄漏、不超发', async () => {
    for (let k = 1; k <= 5; k += 1) {
      const h = mk()
      const { identity } = await h.newVisitor()
      const first = await body(await emitAs(h, identity))
      let resEmit: Response | undefined
      h.fake.afterCall(k, async () => {
        resEmit = await emitAs(h, identity)
      })
      const resCollapse = await h.raw('POST', `/api/signals/${first.id}/collapse`, { identity, body: {} })
      expect(resCollapse.status, `k=${k} collapse`).toBe(200)
      if (resEmit) expect([201, 409], `k=${k} emit`).toContain(resEmit.status)
      slotInvariant(h, `k=${k}`)
      // 稳态：再发一次同切片（若还没有）应成功，说明没有泄漏的占位挡路
      const mine = (await body(await h.raw('GET', '/api/me/signals', { identity }))).items as Array<{ status: string }>
      if (!mine.some((s) => s.status === 'active')) expect((await emitAs(h, identity)).status, `k=${k} 稳态`).toBe(201)
    }
  })

  it('插入信号失败：占位被释放，可立刻重发', async () => {
    const h = mk()
    const { identity } = await h.newVisitor()
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      h.fake.failWhen({ table: 'signals', op: 'insert' })
      const res = await emitAs(h, identity)
      expect(res.status).toBe(500)
      expect(h.fake.dump('signals')).toHaveLength(0)
      expect(h.fake.dump('signal_slots')).toHaveLength(0)
      expect((await emitAs(h, identity)).status).toBe(201)
      slotInvariant(h)
    } finally {
      spy.mockRestore()
    }
  })

  it('插入信号失败且释放占位也失败：占位多占到期为止（不超发），到期后自动释放', async () => {
    const h = mk()
    const { identity } = await h.newVisitor()
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      h.fake.failWhen({ table: 'signals', op: 'insert' })
      h.fake.failWhen({ table: 'signal_slots', op: 'delete' })
      expect((await emitAs(h, identity)).status).toBe(500)
      expect(h.fake.dump('signal_slots')).toHaveLength(1)
      // 占位仍在：同切片暂时发不了，其他切片不受影响
      expect((await emitAs(h, identity)).status).toBe(409)
      expect((await emitAs(h, identity, 'meal')).status).toBe(201)
      // 到期（30 分钟）后对账清掉遗留占位
      h.advance(31 * MIN)
      expect((await emitAs(h, identity)).status).toBe(201)
    } finally {
      spy.mockRestore()
    }
  })

  it('并发注册同一访客：一个 201 一个 200，只有一行；密钥不同的抢注得 401', async () => {
    const h = mk()
    const identity = h.newIdentity()
    const same = await Promise.all([
      h.raw('POST', '/api/visitors', { identity, body: { ageConfirmed: true } }),
      h.raw('POST', '/api/visitors', { identity, body: { ageConfirmed: true } }),
    ])
    expect(same.map((r) => r.status).sort()).toEqual([200, 201])
    expect(h.fake.dump('visitors')).toHaveLength(1)
    expect(h.fake.dump('rate_events').filter((r) => r.bucket === 'visitor')).toHaveLength(1) // 只有成功的 201 计入全站键

    const h2 = mk()
    const id = crypto.randomUUID()
    const k1 = h2.newIdentity().key
    const k2 = h2.newIdentity().key
    const rival = await Promise.all([
      h2.raw('POST', '/api/visitors', { identity: { id, key: k1 }, body: {} }),
      h2.raw('POST', '/api/visitors', { identity: { id, key: k2 }, body: {} }),
    ])
    expect(rival.map((r) => r.status).sort()).toEqual([201, 401])
    expect(h2.fake.dump('visitors')).toHaveLength(1)
  })

  it('盐首次生成的并发（两个函数实例共用一个库）：只有一份盐，两边算出的格哈希一致', async () => {
    const fake = createFakeSiteDb()
    const h1 = mk({ fake })
    const h2 = mk({ fake }) // 另一个实例：进程内盐缓存是空的
    const a = await h1.newVisitor()
    const b = await h1.newVisitor()
    let resB: Response | undefined
    // A：1 校验身份、2 读盐（读到空）；此时 B 在另一个实例里完整跑完并写入盐，A 随后插入冲突，应改用库里的盐
    fake.afterCall(2, async () => {
      resB = await nearbyAs(h2, b.identity, 10.5, 100.5)
    })
    const resA = await nearbyAs(h1, a.identity, 10.5, 100.5)
    expect([resA.status, resB?.status]).toEqual([200, 200])
    const salts = fake.dump('settings').filter((s) => s.key === 'ip_salt')
    expect(salts).toHaveLength(1)
    expect(String(salts[0]?.value)).toMatch(/^[0-9a-f]{64}$/)
    const cells = fake.dump('rate_events').filter((r) => r.bucket === 'origin').map((r) => r.cell)
    expect(cells).toHaveLength(2)
    expect(new Set(cells).size).toBe(1)
  })

  it('过期：到期信号读取时折算为 expired，占位在下次 emit 时对账释放（满 3 条也能再发）', async () => {
    const h = mk()
    const { identity } = await h.newVisitor()
    await emitAs(h, identity, 'coffee', { ttlMinutes: 15 })
    await emitAs(h, identity, 'meal', { ttlMinutes: 120 })
    await emitAs(h, identity, 'gaming', { ttlMinutes: 120 })
    expect((await emitAs(h, identity, 'badminton')).status).toBe(409)
    h.advance(16 * MIN)
    const mine = (await body(await h.raw('GET', '/api/me/signals', { identity }))).items as Array<{ slice: string; status: string }>
    expect(mine.find((s) => s.slice === 'coffee')?.status).toBe('expired')
    expect((await emitAs(h, identity, 'badminton')).status).toBe(201)
    slotInvariant(h)
  })
})

describe('白名单与数据库调用', () => {
  it('完整走一遍所有接口：假数据库没有因白名单外的操作而抛错', async () => {
    const fake = createFakeSiteDb()
    const h = mk({ fake })
    const a = await h.newVisitor()
    const b = await h.newVisitor()
    const s = await body(await emitAs(h, a.identity))
    await nearbyAs(h, b.identity, BASE.lat, BASE.lng)
    await h.raw('GET', `/api/signals/${s.id}`, { identity: b.identity })
    await h.raw('PATCH', '/api/visitors/me', { identity: a.identity, body: { name: '甲乙' } })
    await h.raw('POST', `/api/signals/${s.id}/collapse`, { identity: a.identity, body: {} })
    await h.raw('GET', '/api/me/signals', { identity: a.identity })
    expect(fake.callCount).toBeGreaterThan(20)
    const ops = new Set(fake.calls.map((c) => c.op))
    expect([...ops].sort()).toEqual(['delete', 'insert', 'select', 'update'])
  })
})
