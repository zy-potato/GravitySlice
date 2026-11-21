/**
 * createSiteApi().searchPlaces 的适配器行为（DATA §19.4）：逐条校验、坏条目丢弃、items 形状不对按 network、503 还原成 unavailable。
 * 注入 fetch，不触达任何网络。
 */
import { describe, expect, it } from 'vitest'

import { createLocalApi } from '@/data/api'
import { createSiteApi } from '@/data/site'
import { DataError, createMemoryStore } from '@/data/store'
import { snapToGrid } from '@/lib/grid'

const VID = '11111111-1111-4111-8111-111111111111'

function apiReturning(response: () => Response) {
  const seen: Array<{ url: string; method: string; body: string | undefined }> = []
  const api = createSiteApi({
    getKey: () => 'k'.repeat(43),
    getVisitorId: () => VID,
    demo: createLocalApi(createMemoryStore({ now: () => Date.UTC(2026, 10, 14) })),
    fetch: (async (input: unknown, init?: RequestInit) => {
      seen.push({ url: String(input), method: init?.method ?? 'GET', body: typeof init?.body === 'string' ? init.body : undefined })
      return response()
    }) as typeof fetch,
  })
  return { api, seen }
}
const ok = (body: unknown) => () => new Response(JSON.stringify(body), { status: 200 })
const good = { id: 'p1', name: '人民广场', detail: '上海市黄浦区', lat: 31.2304, lng: 121.4737 }

describe('createSiteApi.searchPlaces', () => {
  it('POST /places/search，搜索词在体里不在 URL；返回合法条目', async () => {
    const { api, seen } = apiReturning(ok({ items: [good] }))
    const hits = await api.searchPlaces(VID, '人民广场 secret')
    expect(hits).toEqual([{ ...good, city: '', ...snapToGrid(good.lat, good.lng, 100) }])
    expect(seen).toHaveLength(1)
    expect(seen[0]!.method).toBe('POST')
    expect(seen[0]!.url).toMatch(/\/places\/search$/)
    expect(seen[0]!.url).not.toContain('secret')
    expect(JSON.parse(seen[0]!.body!)).toEqual({ q: '人民广场 secret' })
  })

  it('坏条目被丢弃：缺 name、空 name、缺 id、detail 非字符串、坐标缺失、非数字、越界、NaN、非对象', async () => {
    const bad: unknown[] = [
      { ...good, name: undefined }, { ...good, name: '' }, { ...good, id: undefined }, { ...good, id: '' },
      { ...good, detail: null }, { ...good, lat: undefined }, { ...good, lng: '121.4' },
      { ...good, lat: 91 }, { ...good, lng: 181 }, { ...good, lat: null }, { ...good, lat: NaN },
      null, 'p1', 42, [],
    ]
    const { api } = apiReturning(ok({ items: [...bad, { ...good, id: 'p2', name: '好的' }] }))
    const hits = await api.searchPlaces(VID, 'x')
    expect(hits.map((h) => h.id)).toEqual(['p2'])
  })

  it('detail 可以是空串（保留）；返回项只留 id/name/detail/lat/lng，多余字段不透传，坐标再吸附到 100m 网格', async () => {
    const { api } = apiReturning(ok({ items: [{ ...good, detail: '', lat: 31.230499, lng: 121.473711, tel: '13800000000', extra: 1 }] }))
    const [hit] = await api.searchPlaces(VID, 'x')
    expect(Object.keys(hit!).sort()).toEqual(['city', 'detail', 'id', 'lat', 'lng', 'name'])
    expect(hit!.detail).toBe('')
    expect(snapToGrid(hit!.lat, hit!.lng, 100)).toEqual({ lat: hit!.lat, lng: hit!.lng })
  })

  it('items 不是数组（缺失、对象、字符串、null）→ DataError code network', async () => {
    for (const body of [{}, { items: {} }, { items: 'x' }, { items: null }, { items: 3 }]) {
      const { api } = apiReturning(ok(body))
      const err = await api.searchPlaces(VID, 'x').catch((e: unknown) => e)
      expect(err).toBeInstanceOf(DataError)
      expect((err as DataError).code).toBe('network')
    }
  })

  it('503 约定形状 → code unavailable，文案原样；非约定形状的 503（网关页）→ network', async () => {
    const reason = '搜索暂时用不了，先从下面的地点里选'
    const a = apiReturning(() => new Response(JSON.stringify({ error: { code: 'unavailable', reason } }), { status: 503 }))
    const err = await a.api.searchPlaces(VID, 'x').catch((e: unknown) => e)
    expect(err).toBeInstanceOf(DataError)
    expect((err as DataError).code).toBe('unavailable')
    expect((err as DataError).reason).toBe(reason)
    const b = apiReturning(() => new Response('<html>Service Unavailable</html>', { status: 503 }))
    const err2 = await b.api.searchPlaces(VID, 'x').catch((e: unknown) => e)
    expect((err2 as DataError).code).toBe('network')
  })
})
