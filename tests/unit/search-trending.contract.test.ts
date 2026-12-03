/**
 * V1.3-4 搜索探索页站内热榜契约（docs/data/v1.3-4-plaza-search-metrics.md §4，local 实现）：
 * - 热度 = 近 24h 新同感 ×1 + 新评论 ×2（+ 新转信号 ×3，api 测试覆盖）× 时间衰减；收藏不计；
 * - 前 3 名 hot、其余 24h 内新帖 new；话题需 ≥2 位不同作者；
 * - 同城信号风向只到城市级，切片需 ≥3 位不同发起人；城市非法当作未传；
 * - 拉黑作者的帖子对查看者剔除；游客可读；独立频控；
 * - 红线：整个返回体不含任何数值（热度、人数、计数都不出接口）、不含坐标字段。
 */
import { describe, expect, it } from 'vitest'

import {
  DataError,
  POST_SEARCH_MINUTE_LIMIT,
  TRENDING_WINDOW_MS,
  createMemoryStore,
  type DataStore,
  type SearchTrending,
} from '@/data'
import { registerVisitor } from '../support/auth-helper'

const T0 = Date.UTC(2026, 11, 3, 4, 0, 0)
const SH = { lat: 31.2304, lng: 121.4737 }

function errOf(fn: () => unknown): DataError {
  try {
    fn()
  } catch (err) {
    expect(err).toBeInstanceOf(DataError)
    return err as DataError
  }
  throw new Error('预期抛出 DataError')
}

/** 递归收集返回体里的所有数值（红线：应为空） */
function numbersIn(value: unknown, out: number[] = []): number[] {
  if (typeof value === 'number') out.push(value)
  else if (Array.isArray(value)) value.forEach((v) => numbersIn(v, out))
  else if (value && typeof value === 'object') Object.values(value).forEach((v) => numbersIn(v, out))
  return out
}

function makeEnv() {
  let t = T0
  const store = createMemoryStore({ now: () => t }) as DataStore
  const iso = () => new Date(t).toISOString()
  const mk = (id: string, registered = true) => {
    const v = store.ensureVisitor({ id, name: id, ageConfirmedAt: iso() })
    if (registered) registerVisitor(store, v.id)
    return v
  }
  return { store, mk, advance: (ms: number) => (t += ms) }
}

describe('1. 热帖排序与标签', () => {
  it('同感 ×1、评论 ×2、收藏不计；前 3 名 hot；无互动帖不上榜', () => {
    const { store, mk } = makeEnv()
    const a = mk('a')
    const b = mk('b')
    const fans = ['f1', 'f2', 'f3'].map((id) => mk(id))
    const liked = store.createPost(a.id, { text: '三个同感' })
    const commented = store.createPost(b.id, { text: '两条评论' })
    const favoredOnly = store.createPost(a.id, { text: '只被收藏' })
    store.createPost(b.id, { text: '无人问津' })
    for (const f of fans) store.setPostLike(f.id, liked.id, true)
    store.createComment(fans[0]!.id, { postId: commented.id, text: '好' })
    store.createComment(fans[1]!.id, { postId: commented.id, text: '赞' })
    for (const f of fans) store.setPostFavorite(f.id, favoredOnly.id, true)

    const res = store.getSearchTrending(a.id)
    // 两条评论（4）> 三个同感（3）
    expect(res.posts.map((p) => p.id)).toEqual([commented.id, liked.id])
    expect(res.posts.every((p) => p.badge === 'hot')).toBe(true)
    expect(res.posts[0]).toMatchObject({ title: null, excerpt: '两条评论', category: 'share', isDemo: false })
  })

  it('24h 之前的互动不计；时间衰减让新互动排在旧互动之前', () => {
    const { store, mk, advance } = makeEnv()
    const a = mk('a')
    const f = mk('f')
    const g = mk('g')
    const old = store.createPost(a.id, { text: '旧帖' })
    store.setPostLike(f.id, old.id, true)
    store.setPostLike(g.id, old.id, true)
    advance(TRENDING_WINDOW_MS + 60_000)
    expect(store.getSearchTrending(a.id).posts).toEqual([])

    const early = store.createPost(a.id, { text: '早' })
    store.setPostLike(f.id, early.id, true)
    advance(10 * 3_600_000)
    const late = store.createPost(a.id, { text: '晚' })
    store.setPostLike(g.id, late.id, true)
    expect(store.getSearchTrending(a.id).posts.map((p) => p.id)).toEqual([late.id, early.id])
  })

  it('话题需至少 2 位不同作者；单人刷的标签不上榜', () => {
    const { store, mk } = makeEnv()
    const a = mk('a')
    const b = mk('b')
    const f = mk('f')
    const p1 = store.createPost(a.id, { text: '今天 #手冲 #独家配方' })
    const p2 = store.createPost(b.id, { text: '也来 #手冲' })
    const p3 = store.createPost(a.id, { text: '再来 #独家配方' })
    for (const p of [p1, p2, p3]) store.setPostLike(f.id, p.id, true)
    const topics = store.getSearchTrending(f.id).topics
    expect(topics.map((t) => t.tag)).toEqual(['手冲'])
    expect(topics[0]!.badge).toBe('hot')
  })

  it('拉黑双向剔除作者帖子；游客可读', () => {
    const { store, mk } = makeEnv()
    const a = mk('a')
    const viewer = mk('viewer')
    const f = mk('f')
    const guest = mk('guest', false)
    const post = store.createPost(a.id, { text: '热帖' })
    store.setPostLike(f.id, post.id, true)
    expect(store.getSearchTrending(guest.id).posts.map((p) => p.id)).toEqual([post.id])
    store.block(a.id, viewer.id)
    expect(store.getSearchTrending(viewer.id).posts).toEqual([])
  })
})

describe('2. 同城信号风向', () => {
  it('只到城市级；切片至少 3 位不同发起人才出现；城市非法时为 null', () => {
    const { store, mk } = makeEnv()
    const viewer = mk('viewer')
    const emit = (id: string, slice: 'coffee' | 'meal') =>
      store.emitSignal(mk(id).id, { slice, lat: SH.lat, lng: SH.lng, placeLabel: '楼下', note: '来', need: 1, ttlMinutes: 60 })
    emit('c1', 'coffee')
    emit('c2', 'coffee')
    emit('c3', 'coffee')
    emit('m1', 'meal')
    emit('m2', 'meal')

    const res = store.getSearchTrending(viewer.id, { cityId: 'sh' })
    expect(res.citySignals).toEqual({ cityId: 'sh', cityName: expect.any(String), items: [{ slice: 'coffee', trend: 'rising' }] })
    expect(store.getSearchTrending(viewer.id, { cityId: '31.23,121.47' }).citySignals).toBeNull()
    expect(store.getSearchTrending(viewer.id).citySignals).toBeNull()
  })
})

describe('3. 红线与频控', () => {
  it('返回体不含任何数值与坐标字段', () => {
    const { store, mk } = makeEnv()
    const a = mk('a')
    const b = mk('b')
    const f = mk('f')
    const p1 = store.createPost(a.id, { text: '#夜跑 打卡' })
    const p2 = store.createPost(b.id, { text: '#夜跑 第二天' })
    store.setPostLike(f.id, p1.id, true)
    store.setPostLike(f.id, p2.id, true)
    for (const id of ['s1', 's2', 's3']) {
      store.emitSignal(mk(id).id, { slice: 'badminton', lat: SH.lat, lng: SH.lng, placeLabel: '馆', note: '打', need: 1, ttlMinutes: 60 })
    }
    const res: SearchTrending = store.getSearchTrending(f.id, { cityId: 'sh' })
    expect(res.posts.length).toBeGreaterThan(0)
    expect(res.topics.length).toBeGreaterThan(0)
    expect(res.citySignals).not.toBeNull()
    expect(numbersIn(res)).toEqual([])
    expect(JSON.stringify(res)).not.toMatch(/"(lat|lng|latGrid|lngGrid|geom|distance|count|heat)"/)
  })

  it('独立频控：每分钟 POST_SEARCH_MINUTE_LIMIT 次，不占用帖子搜索额度', () => {
    const { store, mk, advance } = makeEnv()
    const a = mk('a')
    for (let i = 0; i < POST_SEARCH_MINUTE_LIMIT; i += 1) store.getSearchTrending(a.id)
    expect(errOf(() => store.getSearchTrending(a.id)).code).toBe('rate_limited')
    expect(() => store.searchPosts(a.id, '咖啡')).not.toThrow()
    advance(61_000)
    expect(() => store.getSearchTrending(a.id)).not.toThrow()
  })
})
