/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * 站点专属：搜索地点 POST /api/places/search（docs/DATA.md §19.2、§19.4）。
 * 全部用假 fetch 按 URL 分流，不触达高德；契约（两种实现同一组）在 contract-suite 的「19. 搜索地点」。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'

import { snapToGrid } from '@/lib/grid'
import { application } from '../../sites/functions/routes.mjs'
import { gcjToWgs, outOfChina, parseAmapLocation, wgsToGcj } from '../../sites/functions/geo.mjs'
import { createSiteHarness, type SiteApplication, type SiteHarness } from '../support/site-impl'

const app = application as SiteApplication
const KEY = 'fake-amap-key-abcdef0123456789'
const UNAVAILABLE = '搜索暂时用不了，先从下面的地点里选'

const TEXT_OK = '{"status":"1","count":"2","info":"OK","infocode":"10000","pois":[{"id":"B0FFG","name":"人民广场","type":"风景名胜","address":"人民大道","location":"121.475164,31.228816","pname":"上海市","cityname":"上海市","adname":"黄浦区"},{"id":"B0FFI","name":"坏坐标","address":[],"location":[],"pname":[],"cityname":[],"adname":[]}]}'
const TEXT_EMPTY = '{"status":"1","count":"0","info":"OK","infocode":"10000","suggestion":{"keywords":[],"cities":[]},"pois":[]}'
const GEO_HIT = '{"status":"1","count":"1","info":"OK","geocodes":[{"formatted_address":"北京市朝阳区阜通东大街6号","province":"北京市","city":"北京市","district":"朝阳区","street":"阜通东大街","number":"6号","location":"116.482086,39.990496","level":"门牌号"}]}'
const GEO_EMPTY = '{"status":"1","count":"0","info":"OK","geocodes":[]}'

interface Call { url: URL; raw: string; init: RequestInit | undefined }
type Responder = (call: Call) => Response | Promise<Response>

/** 假高德：按路径分流并记录每次请求；/v3/ip 是 health 探测，不计入 calls */
function fakeAmap(handlers: { text?: Responder; geo?: Responder }) {
  const calls: Call[] = []
  const fetchFn = (async (input: unknown, init?: RequestInit) => {
    const raw = String(input)
    const url = new URL(raw)
    if (url.pathname === '/v3/ip') return new Response('{}', { status: 200 })
    const call = { url, raw, init }
    calls.push(call)
    if (url.pathname === '/v3/place/text' && handlers.text) return handlers.text(call)
    if (url.pathname === '/v3/geocode/geo' && handlers.geo) return handlers.geo(call)
    throw new Error(`unexpected upstream ${url.pathname}`)
  }) as unknown as typeof fetch
  return { calls, fetch: fetchFn }
}
const json = (text: string, status = 200) => new Response(text, { status })

async function setup(handlers: Parameters<typeof fakeAmap>[0], opts: { amapKey?: string; dev?: boolean } = {}) {
  const amap = fakeAmap(handlers)
  const h: SiteHarness = createSiteHarness({
    application: app,
    fetch: amap.fetch,
    amapKey: 'amapKey' in opts ? opts.amapKey : KEY,
    dev: opts.dev,
  })
  const v = await h.newVisitor()
  const search = (q: unknown, extra?: Record<string, unknown>) =>
    h.raw('POST', '/api/places/search', { identity: v.identity, body: { q, ...extra } })
  return { h, v, amap, search }
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('搜索地点：关键字与地理编码回退', () => {
  it('关键字成功：坏条目丢弃，1 条，name/detail/坐标正确，只调一次上游', async () => {
    const { amap, search } = await setup({ text: () => json(TEXT_OK) })
    const res = await search('人民广场')
    expect(res.status).toBe(200)
    const { items } = await res.json()
    expect(items).toHaveLength(1)
    const wgs = gcjToWgs(31.228816, 121.475164)
    expect(items[0]).toEqual({
      id: 'p1', name: '人民广场', detail: '上海市黄浦区人民大道', city: '上海市', ...snapToGrid(wgs.lat, wgs.lng, 100),
    })
    expect(amap.calls.map((c) => c.url.pathname)).toEqual(['/v3/place/text']) // 有结果不调地理编码
  })

  it('关键字无结果 → 回退地理编码；命中取门牌名；共 2 次上游', async () => {
    const { amap, search } = await setup({ text: () => json(TEXT_EMPTY), geo: () => json(GEO_HIT) })
    const { items } = await (await search('阜通东大街6号')).json()
    expect(items).toHaveLength(1)
    expect(items[0].name).toBe('阜通东大街6号')
    expect(items[0].detail).toBe('北京市朝阳区阜通东大街6号')
    const wgs = gcjToWgs(39.990496, 116.482086)
    expect({ lat: items[0].lat, lng: items[0].lng }).toEqual(snapToGrid(wgs.lat, wgs.lng, 100))
    expect(amap.calls.map((c) => c.url.pathname)).toEqual(['/v3/place/text', '/v3/geocode/geo'])
  })

  it('关键字全是坏条目也算 0 条，回退地理编码', async () => {
    const onlyBad = '{"status":"1","count":"1","info":"OK","pois":[{"id":"x","name":"坏坐标","location":[]}]}'
    const { amap, search } = await setup({ text: () => json(onlyBad), geo: () => json(GEO_HIT) })
    const { items } = await (await search('阜通东大街6号')).json()
    expect(items).toHaveLength(1)
    expect(amap.calls).toHaveLength(2)
  })

  it('地理编码也为空 → 200 {items: []}，仍只有 2 次上游', async () => {
    const { amap, search } = await setup({ text: () => json(TEXT_EMPTY), geo: () => json(GEO_EMPTY) })
    const res = await search('不存在的地方')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ items: [] })
    expect(amap.calls).toHaveLength(2)
  })

  it('关键字结果超过 10 条：截到 10 条；名称与坐标都相同的去重', async () => {
    const pois = Array.from({ length: 12 }, (_, i) => ({ name: `点${i}`, location: `121.4${i},31.2${i}` }))
    pois.push({ name: '点0', location: '121.40,31.20' }, { name: '点0', location: '121.40,31.20' })
    const { search } = await setup({ text: () => json(JSON.stringify({ status: '1', pois })) })
    const { items } = await (await search('点')).json()
    expect(items).toHaveLength(10)
    expect(new Set(items.map((i: any) => i.name)).size).toBe(10)
    const dup = await setup({ text: () => json(JSON.stringify({ status: '1', pois: [pois[0], pois[0], pois[0]] })) })
    expect((await (await dup.search('点')).json()).items).toHaveLength(1)
  })

  it('过长名称与地址被截断（名 40、detail 60 码点）', async () => {
    const poi = { name: '长'.repeat(80), address: '址'.repeat(90), pname: [], cityname: [], adname: [], location: '121.475164,31.228816' }
    const { search } = await setup({ text: () => json(JSON.stringify({ status: '1', pois: [poi] })) })
    const { items } = await (await search('长')).json()
    expect([...items[0].name]).toHaveLength(40)
    expect([...items[0].detail]).toHaveLength(60)
  })
})

describe('搜索地点：detail 拼接（pname、cityname、adname、address 依次，跳过空项与已包含项）', () => {
  const cases: Array<[string, string[], string]> = [
    ['直辖市省市同名、地址自带区名前缀', ['上海市', '上海市', '黄浦区', '黄浦区人民大道200号'], '上海市黄浦区人民大道200号'],
    ['地址与区名同名（南山）', ['广东省', '深圳市', '南山区', '南山'], '广东省深圳市南山区南山'],
    ['地址与区名完全相同', ['北京市', '北京市', '朝阳区', '朝阳区'], '北京市朝阳区'],
    ['空项（高德的空数组）被跳过', ['', '', '', '某某路'], '某某路'],
  ]
  for (const [title, [pname, cityname, adname, address], expected] of cases) {
    it(`${title} → ${expected}`, async () => {
      const poi = { name: '某地', pname: pname || [], cityname: cityname || [], adname: adname || [], address: address || [], location: '121.475164,31.228816' }
      const { search } = await setup({ text: () => json(JSON.stringify({ status: '1', pois: [poi] })) })
      expect((await (await search('某地')).json()).items[0].detail).toBe(expected)
    })
  }
})

describe('搜索地点：失败统一 503 unavailable', () => {
  const cases: Array<[string, Responder]> = [
    ['status 为 0（INVALID_USER_KEY）', () => json('{"status":"0","info":"INVALID_USER_KEY","infocode":"10001"}')],
    ['配额用完（DAILY_QUERY_OVER_LIMIT）', () => json('{"status":"0","info":"DAILY_QUERY_OVER_LIMIT","infocode":"10003"}')],
    ['HTTP 500', () => json('oops', 500)],
    ['fetch 抛错', () => { throw new Error('network down') }],
    ['响应不是 JSON', () => json('<html>bad gateway</html>')],
    ['响应是 JSON 但不是对象', () => json('null')],
  ]
  for (const [title, responder] of cases) {
    it(`${title} → 503，固定文案，响应体不含上游内容与 Key`, async () => {
      const { search } = await setup({ text: responder })
      const res = await search('人民广场')
      expect(res.status).toBe(503)
      const text = await res.text()
      expect(JSON.parse(text).error).toMatchObject({ code: 'unavailable', reason: UNAVAILABLE })
      expect(text).not.toContain(KEY)
      expect(text).not.toMatch(/INVALID_USER_KEY|DAILY_QUERY|network down|bad gateway|amap/i)
    })
  }

  it('地理编码那一步 Key 类失败同样是 503', async () => {
    const { search } = await setup({ text: () => json(TEXT_EMPTY), geo: () => json('{"status":"0","info":"INVALID_USER_KEY","infocode":"10001"}') })
    const res = await search('某地')
    expect(res.status).toBe(503)
    expect((await res.json()).error.code).toBe('unavailable')
  })

  it('超时：永不返回的 fetch 在 abort 后得到 503（假定时器）', async () => {
    let aborted = false
    let started = false
    const hang: Responder = ({ init }) => new Promise<Response>((_, reject) => {
      started = true
      init?.signal?.addEventListener('abort', () => { aborted = true; reject(new DOMException('aborted', 'AbortError')) })
    })
    const { search } = await setup({ text: hang })
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }) // 注册访客之后再换假定时器
    const pending = search('人民广场')
    while (!started) await new Promise((r) => setImmediate(r)) // 等请求真的发出、定时器已注册
    await vi.advanceTimersByTimeAsync(2900)
    expect(aborted).toBe(false) // 3 秒内不放弃
    await vi.advanceTimersByTimeAsync(300)
    const res = await pending
    expect(aborted).toBe(true)
    expect(res.status).toBe(503)
    expect((await res.json()).error.reason).toBe(UNAVAILABLE)
  })

  it('没配 Key（缺省与空白）→ 503 且不请求上游', async () => {
    for (const amapKey of [undefined, '', '   ']) {
      const { amap, search } = await setup({ text: () => json(TEXT_OK) }, { amapKey })
      const res = await search('人民广场')
      expect(res.status).toBe(503)
      expect((await res.json()).error).toMatchObject({ code: 'unavailable', reason: UNAVAILABLE })
      expect(amap.calls).toHaveLength(0)
    }
  })

  it('校验先于 Key：没配 Key 时空搜索词仍是 400', async () => {
    const { search } = await setup({}, { amapKey: '' })
    const res = await search('  ')
    expect(res.status).toBe(400)
    expect((await res.json()).error).toMatchObject({ code: 'invalid_input', reason: '输入要搜索的地点' })
  })
})

describe('搜索地点：地理编码兜底的失败分类（DATA §19.2 地理编码兜底例外）', () => {
  const KEYWORD_EMPTY = '{"status":"1","count":"0","info":"OK","infocode":"10000","pois":[]}'
  const emptyCases = [
    '{"status":"0","info":"ENGINE_RESPONSE_DATA_ERROR","infocode":"30001"}',
    '{"status":"0","info":"INVALID_PARAMS","infocode":"20000"}',
    '{"status":"0","infocode":"20000"}',
    '{"status":"0","infocode":30001}',
  ]
  for (const geo of emptyCases) {
    it(`地理编码 ${geo} → 200 {items: []}，响应不含 Key 与上游 info`, async () => {
      const { amap, search } = await setup({ text: () => json(KEYWORD_EMPTY), geo: () => json(geo) })
      const res = await search('zxqvjk')
      expect(res.status).toBe(200)
      const text = await res.text()
      expect(JSON.parse(text)).toEqual({ items: [] })
      expect(text).not.toContain(KEY)
      expect(amap.calls.map((c) => c.url.pathname)).toEqual(['/v3/place/text', '/v3/geocode/geo'])
    })
  }

  const failCases: Array<[string, () => Response | Promise<Response>]> = [
    ['DAILY_QUERY_OVER_LIMIT 10003', () => json('{"status":"0","info":"DAILY_QUERY_OVER_LIMIT","infocode":"10003"}')],
    ['INVALID_USER_KEY 10001', () => json('{"status":"0","info":"INVALID_USER_KEY","infocode":"10001"}')],
    ['QUOTA_PLAN_RUN_OUT 40000', () => json('{"status":"0","info":"QUOTA_PLAN_RUN_OUT","infocode":"40000"}')],
    ['缺少 5 位 infocode（status=0 info=X，M3-6 复-低-1）', () => json('{"status":"0","info":"X"}')],
    ['infocode 非 5 位数字（200）', () => json('{"status":"0","infocode":"200"}')],
    ['响应体是 []', () => json('[]')],
    ['响应体不是 JSON', () => json('<html>oops</html>')],
    ['HTTP 500', () => json('x', 500)],
    ['fetch 抛错', () => { throw new Error(`down key=${KEY}`) }],
  ]
  for (const [title, geo] of failCases) {
    it(`地理编码 ${title} → 503 unavailable，响应不含 Key 与上游 info`, async () => {
      const { search } = await setup({ text: () => json(KEYWORD_EMPTY), geo })
      const res = await search('zxqvjk')
      expect(res.status).toBe(503)
      const text = await res.text()
      expect(JSON.parse(text).error).toMatchObject({ code: 'unavailable', reason: UNAVAILABLE })
      expect(text).not.toContain(KEY)
      expect(text).not.toMatch(/DAILY_QUERY|INVALID_USER_KEY|QUOTA_PLAN|oops/)
    })
  }

  it('地理编码超时 → 503（假定时器）', async () => {
    let started = false
    const hang: Responder = ({ init }) => new Promise<Response>((_, reject) => {
      started = true
      init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
    })
    const { search } = await setup({ text: () => json(KEYWORD_EMPTY), geo: hang })
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const pending = search('zxqvjk')
    while (!started) await new Promise((r) => setImmediate(r))
    await vi.advanceTimersByTimeAsync(3100)
    const res = await pending
    expect(res.status).toBe(503)
    expect((await res.json()).error.reason).toBe(UNAVAILABLE)
  })

  it('关键字搜索那一步不变：{"status":"0","infocode":"30001"} 仍是 503，且不调地理编码', async () => {
    const { amap, search } = await setup({ text: () => json('{"status":"0","infocode":"30001"}'), geo: () => json(GEO_HIT) })
    const res = await search('zxqvjk')
    expect(res.status).toBe(503)
    expect((await res.json()).error.code).toBe('unavailable')
    expect(amap.calls.map((c) => c.url.pathname)).toEqual(['/v3/place/text'])
  })
})

describe('搜索地点：请求校验与身份', () => {
  it('无身份头 → 401；错误 Key → 401；不请求上游', async () => {
    const { h, v, amap } = await setup({ text: () => json(TEXT_OK) })
    expect((await h.raw('POST', '/api/places/search', { body: { q: '人民广场' } })).status).toBe(401)
    const wrong = { id: v.identity.id, key: h.newIdentity().key }
    expect((await h.raw('POST', '/api/places/search', { identity: wrong, body: { q: '人民广场' } })).status).toBe(401)
    expect(amap.calls).toHaveLength(0)
  })

  it('空、超长、非字符串的 q → 400 invalid_input，不请求上游', async () => {
    const { search, amap } = await setup({ text: () => json(TEXT_OK) })
    for (const q of ['', ' ', '地'.repeat(41)]) {
      const res = await search(q)
      expect(res.status).toBe(400)
      expect((await res.json()).error.code).toBe('invalid_input')
    }
    for (const q of [null, 123, { a: 1 }, ['x']]) expect((await search(q)).status).toBe(400)
    expect(amap.calls).toHaveLength(0)
  })

  it('搜索词首尾空白去掉后再校验；非中文（英文、日文、emoji）正常透传', async () => {
    const { search, amap } = await setup({ text: () => json(TEXT_OK) })
    for (const q of ['  Starbucks  ', '東京タワー', '☕ café']) expect((await search(q)).status).toBe(200)
    expect(amap.calls.map((c) => c.url.searchParams.get('keywords'))).toEqual(['Starbucks', '東京タワー', '☕ café'])
  })

  it('只允许 POST：GET 与 PUT 不是搜索入口', async () => {
    const { h, v } = await setup({ text: () => json(TEXT_OK) })
    for (const method of ['GET', 'PUT', 'DELETE']) {
      const res = await h.raw(method, '/api/places/search', { identity: v.identity })
      expect([404, 405]).toContain(res.status)
    }
  })

  it('跨域 Origin 的 POST 被拒（与其他写接口一致）', async () => {
    const { h, v, amap } = await setup({ text: () => json(TEXT_OK) })
    const res = await h.raw('POST', '/api/places/search', { identity: v.identity, body: { q: '人民广场' }, origin: 'https://evil.test' })
    expect(res.status).toBe(403)
    expect(amap.calls).toHaveLength(0)
  })
})

describe('搜索地点：隐私与密钥', () => {
  it('上游 URL 只有固定参数、搜索词与 Key；没有访客 id、身份密钥、坐标；不转发任何来访请求头', async () => {
    const { amap, search, v } = await setup({ text: () => json(TEXT_EMPTY), geo: () => json(GEO_EMPTY) })
    await search('阜通东大街6号')
    expect(amap.calls).toHaveLength(2)
    const text = amap.calls[0]!
    const geo = amap.calls[1]!
    expect([...text.url.searchParams.keys()].sort()).toEqual(['extensions', 'key', 'keywords', 'offset', 'output', 'page'])
    expect([...geo.url.searchParams.keys()].sort()).toEqual(['address', 'key', 'output'])
    for (const call of amap.calls) {
      expect(call.url.origin).toBe('https://restapi.amap.com')
      expect(call.url.searchParams.get('key')).toBe(KEY)
      expect(call.url.searchParams.get('output')).toBe('JSON')
      expect(call.raw).not.toContain(v.identity.id)
      expect(call.raw).not.toContain(v.identity.key)
      expect(call.raw).not.toMatch(/lat|lng|location|\d+\.\d{4,}/i)
      expect(call.init?.method).toBe('GET')
      expect(call.init?.body).toBeUndefined()
      const headers = new Headers(call.init?.headers)
      expect([...headers.keys()]).toEqual([]) // 没有从来访请求转来的 x-gs-*、origin、cookie、x-forwarded-for 等
    }
    expect(text.url.searchParams.get('keywords')).toBe('阜通东大街6号')
    expect(text.url.searchParams.get('offset')).toBe('10')
    expect(geo.url.searchParams.get('address')).toBe('阜通东大街6号')
  })

  it('来访请求带的杂项头（cookie、x-forwarded-for、authorization）不会出现在上游请求里', async () => {
    const { h, v, amap } = await setup({ text: () => json(TEXT_OK) })
    await h.raw('POST', '/api/places/search', {
      identity: v.identity, body: { q: '人民广场' },
      headers: { cookie: 'sid=secret', 'x-forwarded-for': '203.0.113.9', authorization: 'Bearer zzz', 'x-real-ip': '203.0.113.9' },
    })
    expect([...new Headers(amap.calls[0]!.init?.headers).keys()]).toEqual([])
    expect(amap.calls[0]!.raw).not.toMatch(/203\.0\.113|secret|zzz/)
  })

  it('站点路由是 POST 体：搜索词不在请求 URL 里；Key 不出现在任何响应与 console 输出里', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}))
    const failing = await setup({ text: () => { throw new Error(`boom https://restapi.amap.com/v3/place/text?key=${KEY}`) } })
    const bodies: string[] = []
    const q = '人民广场-secret-q'
    const res1 = await failing.search(q)
    bodies.push(await res1.text(), JSON.stringify([...res1.headers.entries()]))
    const ok = await setup({ text: () => json(TEXT_OK) })
    const res2 = await ok.search(q)
    bodies.push(await res2.text(), JSON.stringify([...res2.headers.entries()]))
    const apiError = await setup({ text: () => json(`{"status":"0","info":"INVALID_USER_KEY key=${KEY}"}`) })
    const res3 = await apiError.search(q)
    bodies.push(await res3.text())
    const health = await ok.h.raw('GET', '/api/health')
    bodies.push(await health.text())
    for (const b of bodies) expect(b).not.toContain(KEY)
    const logged = JSON.stringify(spies.flatMap((s) => s.mock.calls.map((c) => c.map(String))))
    expect(logged).not.toContain(KEY)
    expect(logged).not.toContain('secret-q') // 不记录搜索词
    for (const call of [...failing.amap.calls, ...ok.amap.calls]) expect(call.raw).not.toContain('gs.test')
    // 站点收到的请求 URL 是固定路径，没有搜索词
    expect(new URL(res1.url || 'https://gs.test/api/places/search').search).toBe('')
  })

  it('返回项不含坐标以外的上游字段（type、tel、adcode、id 原值）', async () => {
    const { search } = await setup({ text: () => json(TEXT_OK) })
    const { items } = await (await search('人民广场')).json()
    expect(Object.keys(items[0]).sort()).toEqual(['city', 'detail', 'id', 'lat', 'lng', 'name'])
    expect(JSON.stringify(items)).not.toMatch(/B0FFG|风景名胜/)
    expect(items[0].lat).toBe(snapToGrid(items[0].lat, items[0].lng, 100).lat)
  })
})

describe('搜索地点：城市偏置 city（DATA §19.2）', () => {
  it('传入 { q: "咖啡", city: "上海" }：/v3/place/text 带 city=上海 与 citylimit=false', async () => {
    const { amap, search } = await setup({ text: () => json(TEXT_OK) })
    const res = await search('咖啡', { city: '上海' })
    expect(res.status).toBe(200)
    expect(amap.calls).toHaveLength(1)
    const textCall = amap.calls[0]!
    expect(textCall.url.pathname).toBe('/v3/place/text')
    expect(textCall.url.searchParams.get('keywords')).toBe('咖啡')
    expect(textCall.url.searchParams.get('city')).toBe('上海')
    expect(textCall.url.searchParams.get('citylimit')).toBe('false')
  })

  it('关键字无结果回退 /v3/geocode/geo：/v3/place/text 带 city+citylimit=false，/v3/geocode/geo 带 city=上海', async () => {
    const { amap, search } = await setup({ text: () => json(TEXT_EMPTY), geo: () => json(GEO_HIT) })
    const res = await search('咖啡', { city: '上海' })
    expect(res.status).toBe(200)
    expect(amap.calls.map((c) => c.url.pathname)).toEqual(['/v3/place/text', '/v3/geocode/geo'])
    const [textCall, geoCall] = amap.calls
    expect(textCall!.url.searchParams.get('city')).toBe('上海')
    expect(textCall!.url.searchParams.get('citylimit')).toBe('false')
    expect(geoCall!.url.searchParams.get('city')).toBe('上海')
    expect(geoCall!.url.searchParams.has('citylimit')).toBe(false)
  })

  it('未传 city 或传空白/非字符串：上游两步均不附带 city 与 citylimit', async () => {
    const cases: Array<Record<string, unknown>> = [
      {},
      { city: undefined },
      { city: '' },
      { city: '   \t  ' },
      { city: null },
      { city: 310000 },
      { city: { name: '上海' } },
      { city: ['上海'] },
    ]
    for (const extra of cases) {
      const { amap, search } = await setup({ text: () => json(TEXT_EMPTY), geo: () => json(GEO_EMPTY) })
      const res = await search('咖啡', extra)
      expect(res.status).toBe(200)
      expect(amap.calls).toHaveLength(2)
      for (const call of amap.calls) {
        expect(call.url.searchParams.has('city')).toBe(false)
        expect(call.url.searchParams.has('citylimit')).toBe(false)
      }
    }
  })

  it('city 首尾去空白且超 20 码点自动截断', async () => {
    const { amap, search } = await setup({ text: () => json(TEXT_EMPTY), geo: () => json(GEO_EMPTY) })
    const longCity = `  ${'城'.repeat(25)}  `
    const res = await search('咖啡', { city: longCity })
    expect(res.status).toBe(200)
    expect(amap.calls).toHaveLength(2)
    expect(amap.calls[0]!.url.searchParams.get('city')).toBe('城'.repeat(20))
    expect(amap.calls[1]!.url.searchParams.get('city')).toBe('城'.repeat(20))
  })

  it('纵深清洗：city 传入坐标串、控制字符或非法符号时忽略偏置，走全国搜索并正常 200', async () => {
    const badCities = ['121.473701,31.230416', '31.23,121.47', '上海\u0000\u001f', '上\r\n海', '--', '   \t\n  ', '123456']
    for (const city of badCities) {
      const { amap, search } = await setup({ text: () => json(TEXT_OK) })
      const res = await search('咖啡', { city })
      expect(res.status, JSON.stringify(city)).toBe(200)
      expect(amap.calls).toHaveLength(1)
      expect(amap.calls[0]!.url.searchParams.has('city'), JSON.stringify(city)).toBe(false)
      expect(amap.calls[0]!.url.searchParams.has('citylimit'), JSON.stringify(city)).toBe(false)
      expect(amap.calls[0]!.raw, JSON.stringify(city)).not.toContain('121.473701')

      // 回退地理编码时同样不带 city
      const fallback = await setup({ text: () => json(TEXT_EMPTY), geo: () => json(GEO_HIT) })
      const res2 = await fallback.search('咖啡', { city })
      expect(res2.status, `geo ${JSON.stringify(city)}`).toBe(200)
      expect(fallback.amap.calls.map((c) => c.url.pathname)).toEqual(['/v3/place/text', '/v3/geocode/geo'])
      for (const call of fallback.amap.calls) {
        expect(call.url.searchParams.has('city')).toBe(false)
        expect(call.url.searchParams.has('citylimit')).toBe(false)
      }
    }
  })

  it('隐私红线：即使请求夹带多余坐标字段，上游 URL 与响应体均不含精确坐标泄露', async () => {
    const { amap, search } = await setup({ text: () => json(TEXT_OK) })
    const res = await search('咖啡', { city: '上海', lat: 31.230416, lng: 121.473701, location: '121.473701,31.230416' })
    expect(res.status).toBe(200)
    const call = amap.calls[0]!
    expect([...call.url.searchParams.keys()].sort()).toEqual(['city', 'citylimit', 'extensions', 'key', 'keywords', 'offset', 'output', 'page'])
    expect(call.raw).not.toMatch(/31\.230416|121\.473701|lat|lng|location/i)
    const rawResp = await res.text()
    expect(rawResp).not.toMatch(/31\.230416|121\.473701|31\.228816|121\.475164/)
    const { items } = JSON.parse(rawResp)
    expect(items).toHaveLength(1)
    expect(snapToGrid(items[0].lat, items[0].lng, 100)).toEqual({ lat: items[0].lat, lng: items[0].lng })
  })
})

describe('/api/health 的 amap.keyConfigured', () => {
  it('dev=true：随是否配 Key 为 true/false；Key 值不出现', async () => {
    const withKey = await setup({}, { dev: true })
    const a = await (await withKey.h.raw('GET', '/api/health')).text()
    expect(JSON.parse(a).amap.keyConfigured).toBe(true)
    expect(a).not.toContain(KEY)
    const noKey = await setup({}, { dev: true, amapKey: '' })
    expect((await (await noKey.h.raw('GET', '/api/health')).json()).amap.keyConfigured).toBe(false)
    const unset = await setup({}, { dev: true, amapKey: undefined })
    expect((await (await unset.h.raw('GET', '/api/health')).json()).amap.keyConfigured).toBe(false)
  })

  it('dev=false：没有 amap 字段，不发探测', async () => {
    const { h, amap } = await setup({}, { dev: false })
    const body = await (await h.raw('GET', '/api/health')).json()
    expect(body).toEqual({ ok: true })
    expect(amap.calls).toHaveLength(0)
  })
})

describe('gcjToWgs / wgsToGcj', () => {
  const metersBetween = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => {
    const dLat = (a.lat - b.lat) * 111320
    const dLng = (a.lng - b.lng) * 111320 * Math.cos((a.lat * Math.PI) / 180)
    return Math.hypot(dLat, dLng)
  }
  const cities = [
    ['上海人民广场', 31.2304, 121.4737], ['北京国贸', 39.9087, 116.4605], ['广州天河', 23.1365, 113.3247],
    ['成都', 30.5728, 104.0668], ['乌鲁木齐', 43.8256, 87.6168], ['哈尔滨', 45.8038, 126.5349], ['海南三亚', 18.2528, 109.512],
  ] as const
  for (const [name, lat, lng] of cities) {
    it(`${name}：WGS→GCJ→WGS 往返误差 < 2m，且 GCJ 确有偏移`, () => {
      const gcj = wgsToGcj(lat, lng)
      expect(metersBetween(gcj, { lat, lng })).toBeGreaterThan(50)
      expect(metersBetween(gcjToWgs(gcj.lat, gcj.lng), { lat, lng })).toBeLessThan(2)
    })
  }
  it('国外坐标原样返回', () => {
    for (const [lat, lng] of [[35.6586, 139.7454 + 5], [51.5007, -0.1246], [40.7484, -73.9857], [-33.8568, 151.2153]]) {
      expect(gcjToWgs(lat, lng)).toEqual({ lat, lng })
      expect(wgsToGcj(lat, lng)).toEqual({ lat, lng })
      expect(outOfChina(lat, lng)).toBe(true)
    }
  })
  it('parseAmapLocation：合法 "lng,lat" 解析，空数组、缺逗号、越界、非数字返回 null', () => {
    expect(parseAmapLocation('121.475164,31.228816')).toEqual({ lat: 31.228816, lng: 121.475164 })
    for (const bad of [[], '', 'abc', '121.4', '121.4,31.2,5', 'x,y', '200,31', '121,95', undefined, null, 5]) {
      expect(parseAmapLocation(bad as never)).toBeNull()
    }
  })
})
