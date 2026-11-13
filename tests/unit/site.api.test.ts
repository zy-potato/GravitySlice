/**
 * createSiteApi 专属用例（DATA §13.1、§13.2、§13.6）：请求形状、隐私、错误映射、演示合并、路由、configureData。
 * 契约套件（site.contract.test.ts）已让它与内存实现共跑；这里测适配器自己的行为。
 * 全部注入 fetch，不触达任何网络。
 */
import { describe, expect, it, vi } from 'vitest'

import { createLocalApi, type DataApi } from '@/data/api'
import { configureData, data, localData } from '@/data'
import { createSiteApi } from '@/data/site'
import { DataError, NEARBY_LIMIT, createMemoryStore, type DataStore, type MemoryStorePrune } from '@/data/store'
import { snapToGrid } from '@/lib/grid'
import { newId, newVisitorKey } from '@/lib/id'
import { application } from '../../sites/functions/routes.mjs'
import { createSiteHarness, handlerFetch, type SiteApplication } from '../support/site-impl'

const app = application as SiteApplication
const PRECISE = { lat: 31.23456, lng: 121.47891 }
const sig = (extra = {}) => ({
  slice: 'coffee' as const, lat: PRECISE.lat, lng: PRECISE.lng, placeLabel: '楼下', note: '一起', need: 1, ttlMinutes: 30 as const, ...extra,
})

interface Seen {
  url: string
  method: string
  headers: Record<string, string>
  body: string | undefined
  credentials: RequestCredentials | undefined
}

/** 真实 handler + 记录每次请求 */
function setup(opts: { key?: string | null; demo?: DataApi; timeoutMs?: number } = {}) {
  const h = createSiteHarness({ application: app })
  const identity = h.newIdentity()
  h.identities.set(identity.id, identity)
  const seen: Seen[] = []
  const inner = handlerFetch(h.handler)
  const fetchSpy: typeof fetch = async (input, init) => {
    seen.push({
      url: String(input),
      method: init?.method ?? 'GET',
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
      body: typeof init?.body === 'string' ? init.body : undefined,
      credentials: init?.credentials,
    })
    return inner(input, init)
  }
  const demoStore = createMemoryStore({ now: h.now })
  const demo = opts.demo ?? createLocalApi(demoStore)
  const api = createSiteApi({
    getKey: (id) => (id === identity.id ? (opts.key === undefined ? identity.key : opts.key) : null),
    getVisitorId: () => identity.id,
    demo,
    fetch: fetchSpy,
    timeoutMs: opts.timeoutMs,
  })
  return { h, identity, seen, api, demo, demoStore }
}

/** 固定响应的 fetch */
const stubFetch = (status: number, body: unknown, headers: Record<string, string> = {}): typeof fetch =>
  async () =>
    new Response(typeof body === 'string' ? body : JSON.stringify(body), {
      status,
      headers: { 'content-type': typeof body === 'string' ? 'text/html' : 'application/json', ...headers },
    })

function apiWith(fetchImpl: typeof fetch, timeoutMs?: number) {
  const id = newId()
  const key = newVisitorKey()
  const api = createSiteApi({
    getKey: () => key,
    getVisitorId: () => id,
    demo: localData,
    fetch: fetchImpl,
    timeoutMs,
  })
  return { api, id, key }
}

async function caught(p: Promise<unknown>): Promise<DataError> {
  try {
    await p
  } catch (e) {
    expect(e).toBeInstanceOf(DataError)
    return e as DataError
  }
  throw new Error('预期 reject')
}

describe('请求形状与隐私', () => {
  it('身份头、credentials omit、JSON；路径带 /api 前缀', async () => {
    const { api, identity, seen } = setup()
    await api.ensureVisitor({ id: identity.id })
    await api.listMySignals(identity.id)
    expect(seen).toHaveLength(2)
    for (const r of seen) {
      expect(r.url.startsWith('/api/')).toBe(true)
      expect(r.credentials).toBe('omit')
      expect(r.headers['x-gs-visitor']).toBe(identity.id)
      expect(r.headers['x-gs-key']).toBe(identity.key)
    }
    expect(seen[0]).toMatchObject({ method: 'POST', url: '/api/visitors' })
    expect(seen[1]).toMatchObject({ method: 'GET', url: '/api/me/signals' })
  })

  it('baseUrl 可自定义并去掉尾部斜杠', async () => {
    const calls: string[] = []
    const id = newId()
    const api = createSiteApi({
      baseUrl: '/x/api//', getKey: () => newVisitorKey(), getVisitorId: () => id, demo: localData,
      fetch: async (u) => { calls.push(String(u)); return new Response(JSON.stringify({ items: [] }), { status: 200 }) },
    })
    await api.listMySignals(id)
    expect(calls).toEqual(['/x/api/me/signals'])
  })

  it('发信号：坐标先吸附 200m 再进 POST 体；URL 不含坐标；isDemo 不上传', async () => {
    const { api, identity, seen } = setup()
    await api.ensureVisitor({ id: identity.id, ageConfirmedAt: new Date().toISOString() })
    await api.emitSignal(identity.id, sig({ isDemo: true }))
    const r = seen.find((x) => x.url === '/api/signals' && x.method === 'POST')!
    const body = JSON.parse(r.body!)
    const snapped = snapToGrid(PRECISE.lat, PRECISE.lng, 200)
    expect(body.lat).toBe(snapped.lat)
    expect(body.lng).toBe(snapped.lng)
    expect(body.lat).not.toBe(PRECISE.lat)
    expect(r.body).not.toContain(String(PRECISE.lat))
    expect(r.body).not.toContain(String(PRECISE.lng))
    expect(body).not.toHaveProperty('isDemo')
    expect(Object.keys(body).sort()).toEqual(['lat', 'lng', 'need', 'note', 'placeLabel', 'slice', 'ttlMinutes'])
    expect(r.url).not.toMatch(/\d+\.\d{3,}/)
  })

  it('附近查询：原点吸附 100m，只在 POST 体；半径、切片原样', async () => {
    const { api, identity, seen } = setup()
    await api.ensureVisitor({ id: identity.id })
    await api.getNearbySignals(identity.id, { slice: 'coffee', origin: PRECISE, radiusMeters: 2000 })
    const r = seen.find((x) => x.url === '/api/signals/nearby')!
    const body = JSON.parse(r.body!)
    const snapped = snapToGrid(PRECISE.lat, PRECISE.lng, 100)
    expect(body).toEqual({ slice: 'coffee', lat: snapped.lat, lng: snapped.lng, radius: 2000 })
    expect(r.body).not.toContain(String(PRECISE.lat))
    expect(r.url).toBe('/api/signals/nearby')
  })

  it('所有请求 URL 都不含坐标，也不含密钥；GET 无体', async () => {
    const { api, identity, seen } = setup()
    const v = await api.ensureVisitor({ id: identity.id, ageConfirmedAt: new Date().toISOString() })
    const s = await api.emitSignal(identity.id, sig())
    await api.getNearbySignals(identity.id, { slice: 'coffee', origin: PRECISE, radiusMeters: 500 })
    await api.getSignal(identity.id, s.id)
    await api.listMySignals(identity.id)
    await api.getVisitor(v.id)
    await api.updateVisitorName(identity.id, '改名')
    await api.collapseSignal(identity.id, s.id)
    for (const r of seen) {
      expect(r.url).not.toMatch(/\d+\.\d{3,}/)
      expect(r.url).not.toContain(identity.key)
      expect(r.body ?? '').not.toContain(identity.key)
      if (r.method === 'GET') expect(r.body).toBeUndefined()
    }
  })

  it('响应与返回值里不含坐标或密钥字段', async () => {
    const { api, identity } = setup()
    await api.ensureVisitor({ id: identity.id, ageConfirmedAt: new Date().toISOString() })
    const s = await api.emitSignal(identity.id, sig())
    const all = JSON.stringify([s, await api.listMySignals(identity.id), await api.getNearbySignals(identity.id, { slice: 'coffee', origin: PRECISE, radiusMeters: 500 })])
    expect(all).not.toMatch(/"(lat|lng|latitude|longitude|key|visitorKey|keyHash)"/)
    expect(all).not.toContain(identity.key)
  })

  it('错误信息不含密钥与请求细节', async () => {
    const { api, identity } = setup()
    await api.ensureVisitor({ id: identity.id })
    const e = await caught(api.emitSignal(identity.id, sig())) // 未确认 18 岁
    expect(e.message).not.toContain(identity.key)
    const { api: a2, key } = apiWith(async () => { throw new Error(`boom key=${'x'}`) })
    const e2 = await caught(a2.listMySignals('whoever'))
    expect(e2.message).not.toContain('boom')
    expect(e2.message).not.toContain(key)
  })

  it('缺密钥：不发请求，直接 unauthorized', async () => {
    const { api, identity, seen } = setup({ key: null })
    for (const call of [
      () => api.ensureVisitor({ id: identity.id }),
      () => api.listMySignals(identity.id),
      () => api.emitSignal(identity.id, sig()),
      () => api.getNearbySignals(identity.id, { slice: 'coffee', origin: PRECISE, radiusMeters: 500 }),
    ]) {
      const e = await caught(call())
      expect(e.code).toBe('unauthorized')
    }
    expect(seen).toHaveLength(0)
  })
})

describe('ensureVisitor', () => {
  it('不发 name；非法头像种子不发；成功后把服务端资料同步进 demo', async () => {
    const { api, identity, seen, demo } = setup()
    const v = await api.ensureVisitor({ id: identity.id, name: '自己起的名', avatarSeed: 'BAD', ageConfirmedAt: new Date().toISOString() })
    const body = JSON.parse(seen[0]!.body!)
    expect(body).toEqual({ ageConfirmed: true })
    expect(v.name).not.toBe('自己起的名')
    const local = await demo.getVisitor(v.id)
    expect(local?.name).toBe(v.name)
    expect(local?.avatarSeed).toBe(v.avatarSeed)
  })

  it('合法头像种子会发', async () => {
    const { api, identity, seen } = setup()
    await api.ensureVisitor({ id: identity.id, avatarSeed: 'abcd1234' })
    expect(JSON.parse(seen[0]!.body!)).toEqual({ avatarSeed: 'abcd1234' })
  })

  it('改名后 demo 里的代号同步', async () => {
    const { api, identity, demo } = setup()
    await api.ensureVisitor({ id: identity.id })
    await api.updateVisitorName(identity.id, '新名字')
    expect((await demo.getVisitor(identity.id))?.name).toBe('新名字')
  })

  it('demo 同步失败不影响结果', async () => {
    const broken: DataApi = { ...localData, ensureVisitor: async () => { throw new Error('x') } }
    const { api, identity } = setup({ demo: broken })
    await expect(api.ensureVisitor({ id: identity.id })).resolves.toMatchObject({ id: identity.id })
  })
})

describe('§13.1 错误映射（每行）', () => {
  const err = (code: string, reason: string, field?: string) => ({ error: { code, reason, ...(field ? { field } : {}) } })
  const rows: Array<[string, number, unknown, string, string | undefined]> = [
    ['invalid_input 带 field', 400, err('invalid_input', '一句话不能超过 40 字', 'note'), 'invalid_input', 'note'],
    ['forbidden', 403, err('forbidden', '请先确认年满 18 岁'), 'forbidden', undefined],
    ['not_found（POST 不当 null）', 404, err('not_found', '没找到'), 'not_found', undefined],
    ['conflict 带 field', 409, err('conflict', '同切片已有', 'slice'), 'conflict', 'slice'],
    ['payload_too_large', 413, err('payload_too_large', '太大了'), 'payload_too_large', undefined],
    ['not_implemented', 501, err('not_implemented', '这个功能还没开放'), 'not_implemented', undefined],
    ['internal', 500, err('internal', '服务开小差了，请稍后重试'), 'internal', undefined],
    ['unauthorized（401 + 约定体）', 401, err('unauthorized', '身份校验失败，请重新进入'), 'unauthorized', undefined],
    ['rate_limited（429 + 约定体，用服务端 reason）', 429, err('rate_limited', '操作太频繁了'), 'rate_limited', undefined],
  ]
  for (const [label, status, body, code, field] of rows) {
    it(label, async () => {
      const { api, id } = apiWith(stubFetch(status, body))
      const e = await caught(api.emitSignal(id, sig()))
      expect(e.code).toBe(code)
      expect(e.field).toBe(field)
      expect(e.reason).toBe((body as { error: { reason: string } }).error.reason)
    })
  }

  it('429 非约定形状（平台 sites_rate_limited）→ rate_limited + 「现在人有点多，稍后再试」', async () => {
    for (const body of ['<html>429</html>', { message: 'sites_rate_limited' }, { error: 'sites_rate_limited' }]) {
      const { api, id } = apiWith(stubFetch(429, body))
      const e = await caught(api.listMySignals(id))
      expect(e.code).toBe('rate_limited')
      expect(e.reason).toBe('现在人有点多，稍后再试')
    }
  })

  it('field 只认合法字段名', async () => {
    const { api, id } = apiWith(stubFetch(400, err('invalid_input', '坏了', 'password')))
    expect((await caught(api.emitSignal(id, sig()))).field).toBeUndefined()
  })

  it('fetch 抛错 → network + 「没能连上，请稍后重试」', async () => {
    const { api, id } = apiWith(async () => { throw new TypeError('Failed to fetch') })
    const e = await caught(api.listMySignals(id))
    expect([e.code, e.reason]).toEqual(['network', '没能连上，请稍后重试'])
  })

  it('超时（10 秒，可配）→ network，并中止请求', async () => {
    let aborted = false
    const { api, id } = apiWith(
      (_u, init) => new Promise((_, reject) => {
        init?.signal?.addEventListener('abort', () => { aborted = true; reject(new DOMException('aborted', 'AbortError')) })
      }),
      30,
    )
    const e = await caught(api.listMySignals(id))
    expect(e.code).toBe('network')
    expect(aborted).toBe(true)
  })

  it('默认超时为 10 秒', async () => {
    vi.useFakeTimers()
    try {
      let aborted = false
      const { api, id } = apiWith((_u, init) => new Promise((_, reject) => {
        init?.signal?.addEventListener('abort', () => { aborted = true; reject(new Error('a')) })
      }))
      const p = caught(api.listMySignals(id))
      await vi.advanceTimersByTimeAsync(9_900)
      expect(aborted).toBe(false)
      await vi.advanceTimersByTimeAsync(200)
      expect((await p).code).toBe('network')
    } finally {
      vi.useRealTimers()
    }
  })

  it('200 但不是 JSON → network', async () => {
    const { api, id } = apiWith(stubFetch(200, '<html>ok</html>'))
    expect((await caught(api.listMySignals(id))).code).toBe('network')
  })

  it('非约定形状的 5xx / 网关错误 / 401 / 404 → network，不当身份失效', async () => {
    for (const status of [500, 502, 503, 504, 401, 403, 404]) {
      const { api, id } = apiWith(stubFetch(status, '<html>gateway</html>'))
      const e = await caught(api.getSignal(id, newId()))
      expect(e.code, String(status)).toBe('network')
      expect(e.reason).toBe('没能连上，请稍后重试')
    }
    // JSON 但形状不对的 401 也不是身份失效
    const { api, id } = apiWith(stubFetch(401, { message: 'nope' }))
    expect((await caught(api.listMySignals(id))).code).toBe('network')
  })

  it('404 + not_found → getSignal / getVisitor 返回 null；其他 404 形状不当 null', async () => {
    const nf = err('not_found', '没找到')
    const { api, id } = apiWith(stubFetch(404, nf))
    expect(await api.getSignal(id, newId())).toBeNull()
    expect(await api.getVisitor(newId())).toBeNull()
    const bad = apiWith(stubFetch(404, { message: 'x' }))
    expect((await caught(bad.api.getSignal(bad.id, newId()))).code).toBe('network')
  })
})

describe('getNearbySignals：并入演示、排序、截断', () => {
  const T0 = Date.UTC(2026, 10, 6, 12)
  function seedDemo(store: DataStore & MemoryStorePrune, n: number, base = { lat: 31.2304, lng: 121.4737 }) {
    for (let i = 0; i < n; i += 1) {
      const vid = `demo-v-${i}`
      store.ensureVisitor({ id: vid, name: `演示${i}` })
      store.seed({
        signals: [{
          id: `demo-${i}`, visitorId: vid, slice: 'coffee', lat: base.lat, lng: base.lng, placeLabel: '演示咖啡机',
          note: '', need: 1, ttlMinutes: 120, isDemo: true, createdAt: new Date(T0 - i * 1000).toISOString(),
        }],
      })
    }
  }

  it('站点结果 + 演示：同档真实在前、演示在后；演示数据不上传', async () => {
    const { api, identity, seen, demoStore, h } = setup()
    await api.ensureVisitor({ id: identity.id })
    const other = await h.newVisitor()
    await h.api.emitSignal(other.visitor.id, { slice: 'coffee', lat: 31.2304, lng: 121.4737, placeLabel: '真实咖啡机', note: '', need: 1, ttlMinutes: 60 })
    seedDemo(demoStore, 2)
    const list = await api.getNearbySignals(identity.id, { slice: 'coffee', origin: { lat: 31.2304, lng: 121.4737 }, radiusMeters: 500 })
    expect(list.map((s) => s.isDemo)).toEqual([false, true, true])
    for (const r of seen) expect(r.body ?? '').not.toContain('demo-')
  })

  it('截断到 NEARBY_LIMIT', async () => {
    const { api, identity, demoStore } = setup()
    await api.ensureVisitor({ id: identity.id })
    seedDemo(demoStore, NEARBY_LIMIT + 20)
    const list = await api.getNearbySignals(identity.id, { slice: 'coffee', origin: { lat: 31.2304, lng: 121.4737 }, radiusMeters: 500 })
    expect(list).toHaveLength(NEARBY_LIMIT)
  })

  it('站点请求失败 → 整体 reject，不拿演示数据冒充成功', async () => {
    const id = newId()
    const store = createMemoryStore()
    seedDemo(store, 3)
    const api = createSiteApi({
      getKey: () => newVisitorKey(), getVisitorId: () => id, demo: createLocalApi(store),
      fetch: async () => { throw new Error('down') },
    })
    expect((await caught(api.getNearbySignals(id, { slice: 'coffee', origin: { lat: 31.2304, lng: 121.4737 }, radiusMeters: 500 }))).code).toBe('network')
  })

  it('坐标非法 → invalid_input，不发请求', async () => {
    const { api, identity, seen } = setup()
    const e = await caught(api.getNearbySignals(identity.id, { slice: 'coffee', origin: { lat: 99, lng: 0 }, radiusMeters: 500 }))
    expect(e.code).toBe('invalid_input')
    expect(seen).toHaveLength(0)
    const e2 = await caught(api.emitSignal(identity.id, sig({ lat: Number.NaN })))
    expect([e2.code, e2.field]).toEqual(['invalid_input', 'place'])
    expect(seen).toHaveLength(0)
  })
})

describe('按 id 路由（演示信号走本机，其余走站点）', () => {
  it('getSignal / collapseSignal：演示 id 不发请求；真实 id 走站点', async () => {
    const { api, identity, seen, demoStore, h } = setup()
    await api.ensureVisitor({ id: identity.id, ageConfirmedAt: new Date(h.now()).toISOString() })
    demoStore.ensureVisitor({ id: 'dv', name: '演示人' })
    demoStore.seed({ signals: [{ id: 'demo-sig', visitorId: 'dv', slice: 'coffee', lat: 31.23, lng: 121.47, placeLabel: '演示地标', note: '', need: 1, ttlMinutes: 60, isDemo: true }] })
    seen.length = 0
    expect((await api.getSignal(identity.id, 'demo-sig'))?.isDemo).toBe(true)
    expect(seen).toHaveLength(0)
    const real = await api.emitSignal(identity.id, sig())
    seen.length = 0
    expect((await api.getSignal(identity.id, real.id))?.id).toBe(real.id)
    expect(seen.map((r) => r.url)).toEqual([`/api/signals/${real.id}`])
    await api.collapseSignal(identity.id, real.id)
    expect(seen.at(-1)).toMatchObject({ method: 'POST', url: `/api/signals/${real.id}/collapse` })
  })

  it('listMySignals 只走站点（不含演示）；举报与拉黑（M3-5 前）对站点目标返回 not_implemented，回应不存在的信号 not_found', async () => {
    const { api, identity, demoStore, h } = setup()
    await api.ensureVisitor({ id: identity.id, ageConfirmedAt: new Date(h.now()).toISOString() })
    demoStore.ensureVisitor({ id: 'dv', name: '演示人' })
    expect(await api.listMySignals(identity.id)).toEqual([])
    expect((await caught(api.respond(identity.id, newId()))).code).toBe('not_found')
    expect((await caught(api.report(identity.id, { targetType: 'signal', targetId: newId(), reason: '测试' }))).code).toBe('not_implemented')
    expect((await caught(api.block(identity.id, newId()))).code).toBe('not_implemented')
  })
})

describe('M3-1 回应（DATA §14.1、§14.3）：适配器行为', () => {
  const ORIGIN = { lat: 31.2304, lng: 121.4737 }
  const NEAR = { slice: 'coffee' as const, origin: ORIGIN, radiusMeters: 500 as const }
  const demoSignal = { id: 'demo-sig', visitorId: 'dv', slice: 'coffee' as const, lat: 31.2304, lng: 121.4737, placeLabel: '演示地标', note: '', need: 1, ttlMinutes: 120 as const, isDemo: true }

  it('站点返回的真实信号（附近/详情/我的/发出）在没有回应时 myResponse 为 null、remaining = need', async () => {
    const { api, identity, h } = setup()
    await api.ensureVisitor({ id: identity.id, ageConfirmedAt: new Date(h.now()).toISOString() })
    const other = await h.newVisitor()
    const theirs = await h.api.emitSignal(other.visitor.id, { slice: 'coffee', lat: ORIGIN.lat, lng: ORIGIN.lng, placeLabel: '真实咖啡机', note: '', need: 1, ttlMinutes: 60 })
    const nearby = await api.getNearbySignals(identity.id, NEAR)
    expect(nearby.find((x) => x.id === theirs.id)?.myResponse).toBeNull()
    expect((await api.getSignal(identity.id, theirs.id))?.myResponse).toBeNull()
    const mine = await api.emitSignal(identity.id, sig({ slice: 'meal' }))
    expect(mine.myResponse).toBeNull()
    for (const m of await api.listMySignals(identity.id)) expect(m.myResponse).toBeNull()
  })

  it('演示信号 respond：站点访客不在本机演示库也能成功（先 GET /visitors/:id 补访客），之后 myResponse 为 pending', async () => {
    const { h, identity, seen, demo, demoStore } = setup()
    // 只在服务端注册、已确认 18 岁；本机演示库里没有这位访客
    await h.register(identity, { ageConfirmed: true })
    expect(await demo.getVisitor(identity.id)).toBeNull()
    demoStore.ensureVisitor({ id: 'dv', name: '演示人' })
    demoStore.seed({ signals: [demoSignal] })
    const api = createSiteApi({
      getKey: (id) => (id === identity.id ? identity.key : null),
      getVisitorId: () => identity.id,
      demo,
      fetch: async (input, init) => {
        seen.push({ url: String(input), method: init?.method ?? 'GET', headers: {}, body: undefined, credentials: undefined })
        return handlerFetch(h.handler)(input, init)
      },
    })
    const view0 = await api.getSignal(identity.id, 'demo-sig')
    expect(view0?.isDemo).toBe(true)
    seen.length = 0
    const resp = await api.respond(identity.id, 'demo-sig')
    expect(resp.status).toBe('pending')
    expect(seen.some((r) => r.method === 'GET' && r.url === `/api/visitors/${identity.id}`)).toBe(true)
    expect(seen.every((r) => !r.url.includes('/responses'))).toBe(true) // 没有回应请求发往站点
    expect((await demo.getVisitor(identity.id))?.id).toBe(identity.id)
    expect((await api.getSignal(identity.id, 'demo-sig'))?.myResponse).toBe('pending')
    const nearby = await api.getNearbySignals(identity.id, NEAR)
    expect(nearby.find((x) => x.id === 'demo-sig')?.myResponse).toBe('pending')
    expect(nearby.find((x) => x.id === 'demo-sig')?.isDemo).toBe(true)
  })

  it('回应真实信号走站点（POST /signals/:id/responses），本机演示库不变；myResponse 随站点返回', async () => {
    const { api, identity, h, seen, demo } = setup()
    await api.ensureVisitor({ id: identity.id, ageConfirmedAt: new Date(h.now()).toISOString() })
    const other = await h.newVisitor()
    const theirs = await h.api.emitSignal(other.visitor.id, { slice: 'coffee', lat: ORIGIN.lat, lng: ORIGIN.lng, placeLabel: '真实咖啡机', note: '', need: 1, ttlMinutes: 60 })
    seen.length = 0
    const r = await api.respond(identity.id, theirs.id)
    expect(r.status).toBe('pending')
    expect(seen.map((x) => `${x.method} ${x.url}`)).toEqual([`POST /api/signals/${theirs.id}/responses`])
    expect((await api.getSignal(identity.id, theirs.id))?.myResponse).toBe('pending')
    expect(await demo.listMyMeetRooms(identity.id)).toEqual([])
  })
})

describe('M3-2 接头房间视图（DATA §15.2、§17.6）：演示房间走本机，其余问站点', () => {
  const demoSignal = { id: 'demo-sig', visitorId: 'dv', slice: 'coffee' as const, lat: 31.2304, lng: 121.4737, placeLabel: '演示地标', note: '', need: 1, ttlMinutes: 120 as const, isDemo: true }

  async function withDemoRoom() {
    const ctx = setup()
    await ctx.api.ensureVisitor({ id: ctx.identity.id, ageConfirmedAt: new Date(ctx.h.now()).toISOString() })
    ctx.demoStore.ensureVisitor({ id: 'dv', name: '演示人' })
    ctx.demoStore.seed({ signals: [demoSignal] })
    const resp = await ctx.api.respond(ctx.identity.id, 'demo-sig')
    const room = ctx.demoStore.accept('dv', resp.id) // 演示伙伴 M3-3 才有，这里直接以演示发起人同意
    return { ...ctx, room }
  }

  it('listMyMeetRooms 发 1 次 GET /rooms 并并入本机演示房间；演示房间的 getMeetRoomById 0 次请求', async () => {
    const { api, identity, seen, room } = await withDemoRoom()
    seen.length = 0
    const list = await api.listMyMeetRooms(identity.id)
    expect(list.map((r) => r.id)).toEqual([room.id])
    expect(list[0]).toMatchObject({ role: 'responder', isDemo: true })
    expect(list[0]?.peer.id).toBe('dv')
    expect(seen.map((r) => `${r.method} ${r.url}`)).toEqual(['GET /api/rooms'])
    seen.length = 0
    const one = await api.getMeetRoomById(identity.id, room.id)
    expect(one?.id).toBe(room.id)
    expect(seen).toHaveLength(0)
    // 本机没有的 id 才问站点，404 → null
    expect(await api.getMeetRoomById(identity.id, 'no-such-room')).toBeNull()
    expect(seen.map((r) => `${r.method} ${r.url}`)).toEqual(['GET /api/rooms/no-such-room'])
  })

  it('本机演示库里没有本人 → listMyMeetRooms 只发 1 次 GET /rooms，返回空数组且不抛错', async () => {
    const { api, identity, seen, h } = setup()
    await h.register(identity) // 只在服务端注册；本机演示库里没有本人
    seen.length = 0
    expect(await api.listMyMeetRooms(identity.id)).toEqual([])
    expect(seen.map((r) => `${r.method} ${r.url}`)).toEqual(['GET /api/rooms'])
  })

  it('非演示房间不暴露：本机库里的非 isDemo 房间被过滤', async () => {
    const { api, identity, seen, demoStore, h } = setup()
    await api.ensureVisitor({ id: identity.id, ageConfirmedAt: new Date(h.now()).toISOString() })
    demoStore.ensureVisitor({ id: identity.id, name: '我' })
    demoStore.ensureVisitor({ id: 'other', name: '别人', ageConfirmedAt: new Date(h.now()).toISOString() })
    const s = demoStore.emitSignal('other', { slice: 'coffee', lat: 31.2304, lng: 121.4737, placeLabel: '真实', note: '', need: 1, ttlMinutes: 60 })
    const r = demoStore.accept('other', demoStore.respond(identity.id, s.id).id)
    seen.length = 0
    expect(await api.listMyMeetRooms(identity.id)).toEqual([])
    expect(await api.getMeetRoomById(identity.id, r.id)).toBeNull()
    expect(seen.map((x) => `${x.method} ${x.url}`)).toEqual(['GET /api/rooms'])
  })

  it('演示房间的消息读写也走本机（0 次请求），刷新后（新 api 实例）直接打开房间也路回本机', async () => {
    const { api, identity, seen, demo, h, room } = await withDemoRoom()
    seen.length = 0
    await api.sendMeetMessage(identity.id, room.id, '我到了')
    expect((await api.listMeetMessages(identity.id, room.id)).map((m) => m.text)).toEqual(['我到了'])
    // 新实例：demoRoomIds 为空
    const api2 = createSiteApi({
      getKey: () => identity.key,
      getVisitorId: () => identity.id,
      demo,
      fetch: async (input, init) => {
        seen.push({ url: String(input), method: init?.method ?? 'GET', headers: {}, body: undefined, credentials: undefined })
        return handlerFetch(h.handler)(input, init)
      },
    })
    expect((await api2.listMeetMessages(identity.id, room.id)).map((m) => m.text)).toEqual(['我到了'])
    await api2.sendMeetMessage(identity.id, room.id, '看到你了')
    expect(seen).toHaveLength(0)
  })

  it('先拉黑演示伙伴，再用新 api 实例读写消息：forbidden 且 0 次请求', async () => {
    const { identity, seen, demo, demoStore, h, room } = await withDemoRoom()
    demoStore.block(identity.id, 'dv')
    const api2 = createSiteApi({
      getKey: () => identity.key,
      getVisitorId: () => identity.id,
      demo,
      fetch: async (input, init) => {
        seen.push({ url: String(input), method: init?.method ?? 'GET', headers: {}, body: undefined, credentials: undefined })
        return handlerFetch(h.handler)(input, init)
      },
    })
    seen.length = 0
    expect((await caught(api2.sendMeetMessage(identity.id, room.id, '还在吗'))).code).toBe('forbidden')
    expect((await caught(api2.listMeetMessages(identity.id, room.id))).code).toBe('forbidden')
    expect(seen).toHaveLength(0)
  })

  it('空演示库新建 api 后对旧房间 id 读写消息：not_found；读发 1 次 GET，写只发 GET /rooms/:id 不发 POST（消息正文不出本机）', async () => {
    const { identity, seen, h, room } = await withDemoRoom()
    const api2 = createSiteApi({
      getKey: () => identity.key,
      getVisitorId: () => identity.id,
      demo: createLocalApi(createMemoryStore({ now: h.now })),
      fetch: async (input, init) => {
        seen.push({ url: String(input), method: init?.method ?? 'GET', headers: {}, body: undefined, credentials: undefined })
        return handlerFetch(h.handler)(input, init)
      },
    })
    seen.length = 0
    expect((await caught(api2.listMeetMessages(identity.id, room.id))).code).toBe('not_found')
    expect(seen.map((x) => `${x.method} ${x.url}`)).toEqual([`GET /api/rooms/${room.id}/messages`])
    seen.length = 0
    expect((await caught(api2.sendMeetMessage(identity.id, room.id, '嗨'))).code).toBe('not_found')
    expect(seen.map((x) => `${x.method} ${x.url}`)).toEqual([`GET /api/rooms/${room.id}`])
    expect(seen.some((x) => x.method === 'POST')).toBe(false)
  })

  it('演示房间视图不含坐标字段', async () => {
    const { api, identity, room } = await withDemoRoom()
    const text = JSON.stringify([await api.listMyMeetRooms(identity.id), await api.getMeetRoomById(identity.id, room.id)])
    expect(text).not.toMatch(/"(lat|lng|latitude|longitude|coordinates?)"/)
    expect(text).not.toMatch(/\d+\.\d{4,}/)
  })
})

describe('站点适配器 M3-4：isDemo 强制与演示目标的举报拉黑', () => {
  const peer = { id: 'p1', name: '站点来的人', avatarSeed: 'abcdefgh', isDemo: true } // 站点不该带 true；适配器要压成 false
  const roomView = {
    id: 'room-1', signalId: 'sig-1', role: 'initiator', peer, slice: 'coffee', placeLabel: '楼下', isDemo: true, signalStatus: 'active',
    readOnly: false, readOnlyAt: null, lastMessage: null, lastActivityAt: '2026-11-06T12:00:00.000Z', createdAt: '2026-11-06T12:00:00.000Z',
  }
  const signalView = {
    id: 'sig-1', slice: 'coffee', note: '', placeLabel: '楼下', need: 1, remaining: 1, ttlMinutes: 30, status: 'active',
    createdAt: '2026-11-06T12:00:00.000Z', expiresAt: '2026-11-06T12:30:00.000Z', endedAt: null, isDemo: false,
    responseCount: 0, myResponse: null, initiator: peer,
  }

  it('fromSite：站点返回的发起人、房间对方、回应者 isDemo 一律强制 false', async () => {
    const routes: Record<string, unknown> = {
      '/api/signals/sig-1': signalView,
      '/api/rooms': { items: [roomView] },
      '/api/rooms/room-1': { room: roomView, messages: [] },
      '/api/signals/sig-1/responses': { items: [{ id: 'r1', signalId: 'sig-1', status: 'pending', createdAt: '2026-11-06T12:00:00.000Z', updatedAt: '2026-11-06T12:00:00.000Z', responder: peer }] },
    }
    const { api, id } = apiWith(async (input) => new Response(JSON.stringify(routes[String(input)] ?? { error: { code: 'not_found', reason: '无' } }), { status: routes[String(input)] ? 200 : 404 }))
    expect((await api.getSignal(id, 'sig-1'))?.initiator.isDemo).toBe(false)
    const list = await api.listMyMeetRooms(id)
    expect([list[0]?.isDemo, list[0]?.peer.isDemo]).toEqual([false, false])
    const snap = await api.getMeetRoomSnapshot(id, 'room-1')
    expect([snap?.room.isDemo, snap?.room.peer.isDemo]).toEqual([false, false])
    expect((await api.getMeetRoomById(id, 'room-1'))?.peer.isDemo).toBe(false)
    expect((await api.listResponses(id, 'sig-1'))[0]?.responder.isDemo).toBe(false)
  })

  it('demo- 开头 id 的举报与拉黑只走本机，不发任何请求', async () => {
    const { api, identity, seen, demoStore, h } = setup()
    await api.ensureVisitor({ id: identity.id, ageConfirmedAt: new Date(h.now()).toISOString() })
    demoStore.ensureVisitor({ id: 'demo-v1', name: '演示人' })
    demoStore.seed({ signals: [{ id: 'demo-sig-9', visitorId: 'demo-v1', slice: 'coffee', lat: 31.23, lng: 121.47, placeLabel: '演示地标', note: '', need: 1, ttlMinutes: 60, isDemo: true }] })
    seen.length = 0
    await api.report(identity.id, { targetType: 'signal', targetId: 'demo-sig-9', reason: '测试' })
    await api.report(identity.id, { targetType: 'visitor', targetId: 'demo-v1', reason: '测试' })
    await api.block(identity.id, 'demo-v1')
    expect(seen).toHaveLength(0)
    // demo- 开头但本机没有：照样不发请求（本机报错，而不是发给站点）
    await caught(api.block(identity.id, 'demo-nobody'))
    expect(seen).toHaveLength(0)
  })
})

describe('configureData 切换', () => {
  it('data 是稳定对象，转发给当前实现；缺省 localData', async () => {
    const before = data
    const spy: DataApi = { ...localData, listMySignals: vi.fn(async () => []) }
    try {
      configureData(spy)
      await data.listMySignals('x')
      expect(spy.listMySignals).toHaveBeenCalledTimes(1)
      expect(data).toBe(before)
    } finally {
      configureData(localData)
    }
    const v = await data.ensureVisitor({ id: 'cfg-probe', name: '探针' })
    expect(v.id).toBe('cfg-probe')
    expect(spy.listMySignals).toHaveBeenCalledTimes(1)
  })
})
