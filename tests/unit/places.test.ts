/**
 * 同城与自选位置：地点表、搜索、最近城市、最近使用（docs/DATA.md §10.2）。
 */
import { describe, expect, it } from 'vitest'

import {
  CITIES,
  DEFAULT_PLACE,
  PLACES,
  findCity,
  findPlace,
  nearestCity,
  placeDisplayName,
  placesInCity,
  pushRecentPlace,
  searchPlaces,
} from '@/lib/places'
import { createMemoryStore } from '@/data/store'
import { snapToGrid } from '@/lib/grid'

describe('CITIES / PLACES', () => {
  it('8 城，顺序固定：北京 上海 广州 深圳 杭州 成都 武汉 南京', () => {
    expect(CITIES.map((c) => c.name)).toEqual(['北京', '上海', '广州', '深圳', '杭州', '成都', '武汉', '南京'])
    expect(CITIES.map((c) => c.id)).toEqual(['bj', 'sh', 'gz', 'sz', 'hz', 'cd', 'wh', 'nj'])
  })

  it('每城 8–12 个地点；id 全局唯一；cityId 都存在；kind 合法', () => {
    for (const c of CITIES) {
      const n = placesInCity(c.id).length
      expect(n, c.name).toBeGreaterThanOrEqual(8)
      expect(n, c.name).toBeLessThanOrEqual(12)
    }
    expect(new Set(PLACES.map((p) => p.id)).size).toBe(PLACES.length)
    for (const p of PLACES) {
      expect(findCity(p.cityId), p.id).toBeDefined()
      expect(['district', 'campus', 'landmark']).toContain(p.kind)
      expect(p.name.length).toBeGreaterThan(0)
      expect(p.name).not.toMatch(/·/)
    }
    expect(placesInCity('nope')).toEqual([])
  })

  it('M1 的 6 个 id 仍在，DEFAULT_PLACE 是首项', () => {
    for (const id of [
      'sh-peoples-square', 'sh-lujiazui', 'bj-guomao', 'bj-zhongguancun', 'sz-civic-center', 'gz-tianhe-sports',
    ]) {
      expect(findPlace(id), id).toBeDefined()
    }
    expect(DEFAULT_PLACE.id).toBe('sh-peoples-square')
    expect(PLACES[0]).toBe(DEFAULT_PLACE)
  })

  it('每个地点坐标落在所属城市中心 60km 内（公开商圈中心，不是住宅）', async () => {
    const { haversineMeters } = await import('@/lib/haversine')
    for (const p of PLACES) {
      const c = findCity(p.cityId)!
      expect(haversineMeters(p.lat, p.lng, c.lat, c.lng), p.id).toBeLessThan(60_000)
    }
  })

  it('placeDisplayName = 城市 · 短名', () => {
    expect(placeDisplayName(DEFAULT_PLACE)).toBe('上海 · 人民广场')
    expect(placeDisplayName(findPlace('bj-guomao')!)).toMatch(/^北京 · .+/)
  })
})

describe('searchPlaces', () => {
  it('「中关村」「天河」「五道口」各至少命中 1 个', () => {
    expect(searchPlaces('中关村').length).toBeGreaterThanOrEqual(1)
    expect(searchPlaces('天河').length).toBeGreaterThanOrEqual(1)
    expect(searchPlaces('五道口').length).toBeGreaterThanOrEqual(1)
    expect(searchPlaces('中关村').map((p) => p.id)).toContain('bj-zhongguancun')
  })

  it('搜城市名返回该城全部地点（limit 内）', () => {
    const r = searchPlaces('成都', 100)
    const all = placesInCity('cd')
    expect(r.map((p) => p.id).sort()).toEqual(all.map((p) => p.id).sort())
    expect(r.every((p) => p.cityId === 'cd')).toBe(true)
  })

  it('空串、纯空白返回 []；无匹配返回 []', () => {
    expect(searchPlaces('')).toEqual([])
    expect(searchPlaces('   ')).toEqual([])
    expect(searchPlaces('zzzz不存在的地方')).toEqual([])
  })

  it('去首尾空格、忽略大小写', () => {
    expect(searchPlaces('  中关村  ').map((p) => p.id)).toEqual(searchPlaces('中关村').map((p) => p.id))
    const hit = PLACES.find((p) => /[a-z]/i.test(p.name) || p.aliases?.some((a) => /[a-z]/i.test(a)))
    if (hit) {
      const text = /[a-z]/i.test(hit.name) ? hit.name : hit.aliases!.find((a) => /[a-z]/i.test(a))!
      expect(searchPlaces(text.toUpperCase()).map((p) => p.id)).toContain(hit.id)
      expect(searchPlaces(text.toLowerCase()).map((p) => p.id)).toContain(hit.id)
    }
  })

  it('排序：完全相等 > 前缀 > 包含；同级按表内顺序', () => {
    const exact = PLACES[5]!
    expect(searchPlaces(exact.name)[0]!.id).toBe(exact.id)
    // 找一个有前缀与包含两种命中的 2 字查询来验证前缀优先
    const q = exact.name.slice(0, 2)
    const rank = (p: (typeof PLACES)[number]) => {
      const texts = [p.name, ...(p.aliases ?? []), findCity(p.cityId)!.name].map((t) => t.toLowerCase())
      const lq = q.toLowerCase()
      return Math.min(...texts.map((t) => (t === lq ? 0 : t.startsWith(lq) ? 1 : t.includes(lq) ? 2 : 9)))
    }
    const ranks = searchPlaces(q, 100).map(rank)
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b))
    const idx = (id: string) => PLACES.findIndex((p) => p.id === id)
    const results = searchPlaces(q, 100)
    for (let i = 1; i < results.length; i++) {
      if (ranks[i] === ranks[i - 1]) expect(idx(results[i]!.id)).toBeGreaterThan(idx(results[i - 1]!.id))
    }
  })

  it('limit：缺省 20，可调，0 返回 []', () => {
    expect(searchPlaces('北京', 100).length).toBeGreaterThan(5)
    expect(searchPlaces('北京', 3)).toHaveLength(3)
    expect(searchPlaces('北京', 0)).toEqual([])
    expect(searchPlaces('区').length).toBeLessThanOrEqual(20)
  })

  it('特殊字符与 emoji 不抛错（正则元字符按字面匹配）', () => {
    for (const q of ['.*', '(', '[a-', '\\', '😀', '%', "'; drop table--", 'a'.repeat(500)]) {
      expect(() => searchPlaces(q)).not.toThrow()
    }
    expect(searchPlaces('.*')).toEqual([])
  })

  it('createMemoryStore.searchPlaces：传入 city 同城优先排序且不丢弃其他城市结果', () => {
    const store = createMemoryStore()
    const v = store.ensureVisitor({ ageConfirmedAt: new Date().toISOString() })

    const shHits = store.searchPlaces(v.id, '大学', { city: '上海' })
    expect(shHits.length).toBeGreaterThan(1)
    expect(shHits[0]!.city).toBe('上海')
    expect(shHits.some((h) => h.city !== '上海')).toBe(true)
    // 同城条目连续排在最前，之后是其他城市
    const firstNonSh = shHits.findIndex((h) => h.city !== '上海')
    expect(firstNonSh).toBeGreaterThan(0)
    expect(shHits.slice(firstNonSh).every((h) => h.city !== '上海')).toBe(true)

    // 换北京偏置（原本上海复旦在表前，应被北京高校反超且仍保留上海/外城结果）
    const bjHits = store.searchPlaces(v.id, '大学', { city: '北京' })
    expect(bjHits.length).toBeGreaterThan(2)
    expect(bjHits[0]!.city).toBe('北京')
    expect(bjHits.some((h) => h.city === '上海')).toBe(true)
    const firstNonBj = bjHits.findIndex((h) => h.city !== '北京')
    expect(firstNonBj).toBeGreaterThan(0)
    expect(bjHits.slice(firstNonBj).every((h) => h.city !== '北京')).toBe(true)
  })
})

describe('nearestCity', () => {
  it('城市中心与 80km 内返回该城', () => {
    for (const c of CITIES) expect(nearestCity(c.lat, c.lng)?.id).toBe(c.id)
    // 上海 +0.3°纬度 ≈ 33km
    expect(nearestCity(31.53, 121.47)?.id).toBe('sh')
  })

  it('80km 外返回 undefined（默认）；maxKm 可调', () => {
    // 上海正北约 0.9° ≈ 100km，且远离其他城市（南京 ~270km）
    expect(nearestCity(32.13, 121.47)).toBeUndefined()
    expect(nearestCity(32.13, 121.47, 150)?.id).toBe('sh')
    expect(nearestCity(31.2304, 121.4737, 0)?.id).toBe('sh')
    expect(nearestCity(0, 0)).toBeUndefined()
  })

  it('取最近而非第一个：广州与深圳之间点归最近者', () => {
    expect(nearestCity(23.0, 113.4, 100)?.id).toBe('gz')
    expect(nearestCity(22.7, 113.95, 100)?.id).toBe('sz')
  })

  it('吸附后的地点原点能解析到所属城市', () => {
    for (const p of PLACES) {
      const g = snapToGrid(p.lat, p.lng, 200)
      expect(nearestCity(g.lat, g.lng)?.id, p.id).toBe(p.cityId)
    }
  })
})

describe('pushRecentPlace', () => {
  it('置前、去重、不修改入参', () => {
    const input = Object.freeze(['a', 'b', 'c']) as readonly string[]
    expect(pushRecentPlace(input, 'd')).toEqual(['d', 'a', 'b', 'c'])
    expect(pushRecentPlace(input, 'c')).toEqual(['c', 'a', 'b'])
    expect(pushRecentPlace(input, 'a')).toEqual(['a', 'b', 'c'])
    expect(pushRecentPlace([], 'x')).toEqual(['x'])
    expect(input).toEqual(['a', 'b', 'c'])
  })

  it('默认截断到 5，max 可调', () => {
    let r: string[] = []
    for (const id of ['1', '2', '3', '4', '5', '6', '7']) r = pushRecentPlace(r, id)
    expect(r).toEqual(['7', '6', '5', '4', '3'])
    expect(pushRecentPlace(['a', 'b', 'c'], 'd', 2)).toEqual(['d', 'a'])
    expect(pushRecentPlace(['a', 'b'], 'c', 0)).toEqual([])
  })
})

describe('隐私：地点视图不含个人坐标', () => {
  it('地点/城市只含公开中心点字段；搜索结果不含用户位置字段', () => {
    const allowed = new Set(['id', 'cityId', 'name', 'kind', 'aliases', 'lat', 'lng'])
    for (const p of PLACES) for (const k of Object.keys(p)) expect(allowed.has(k), `${p.id}.${k}`).toBe(true)
    // 地点名/别名里不出现门牌、住宅小区
    for (const p of PLACES) {
      expect([p.name, ...(p.aliases ?? [])].join('|'), p.id).not.toMatch(/[0-9]+号|小区|家园|公寓|花园$/)
    }
  })
})
