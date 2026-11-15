/**
 * 帖子统一比例 aspect（DATA §21.1，M3.5-2a）：closestPostAspect、seed、restoreLocalPosts。
 * createPost / listPosts / getPost 的 aspect 在 posts.contract.test.ts（内存实现与站点适配器同一组用例）。
 */
import { afterEach, describe, expect, it } from 'vitest'

import {
  DataError,
  POST_ASPECTS,
  POST_ASPECT_DEFAULT,
  closestPostAspect,
  createMemoryStore,
  restoreLocalPosts,
  store as singleton,
  type PostImage,
  type StoredPost,
} from '@/data'

const T0 = Date.UTC(2026, 10, 15, 4, 0, 0)
const img = (width: number, height: number): PostImage => ({ ref: `idb:${width}x${height}`, width, height })

describe('closestPostAspect', () => {
  it('常量：三种比例的顺序与默认值', () => {
    expect(POST_ASPECTS).toEqual(['3:4', '1:1', '4:3'])
    expect(POST_ASPECT_DEFAULT).toBe('3:4')
  })

  it('三种比例的典型值（素材尺寸与常见相机尺寸）', () => {
    expect(closestPostAspect(960, 1280)).toBe('3:4')
    expect(closestPostAspect(1080, 1440)).toBe('3:4')
    expect(closestPostAspect(3024, 4032)).toBe('3:4')
    expect(closestPostAspect(1080, 1080)).toBe('1:1')
    expect(closestPostAspect(500, 500)).toBe('1:1')
    expect(closestPostAspect(1280, 960)).toBe('4:3')
    expect(closestPostAspect(4032, 3024)).toBe('4:3')
    expect(closestPostAspect(1920, 1080)).toBe('4:3')
  })

  it('9:16 竖图归 3:4；极宽归 4:3；极窄归 3:4', () => {
    expect(closestPostAspect(1080, 1920)).toBe('3:4')
    expect(closestPostAspect(1, 4096)).toBe('3:4')
    expect(closestPostAspect(8000, 100)).toBe('4:3')
  })

  it('边界两侧：取对数距离更近的一边', () => {
    // 3:4 与 1:1 的几何中点 ≈ 0.866；4:3 与 1:1 的中点 ≈ 1.1547
    expect(closestPostAspect(860, 1000)).toBe('3:4')
    expect(closestPostAspect(873, 1000)).toBe('1:1')
    expect(closestPostAspect(1150, 1000)).toBe('1:1')
    expect(closestPostAspect(1160, 1000)).toBe('4:3')
  })

  it('相等距离取 POST_ASPECTS 里靠前的：恰在几何中点时 3:4 先于 1:1，1:1 先于 4:3', () => {
    const mid = (a: number, b: number) => Math.sqrt(a * b)
    expect(closestPostAspect(mid(3 / 4, 1) * 1e6, 1e6)).toBe('3:4')
    expect(closestPostAspect(mid(1, 4 / 3) * 1e6, 1e6)).toBe('1:1')
  })

  it('0、负数、NaN、Infinity、非数字：返回 3:4', () => {
    for (const [w, h] of [[0, 100], [100, 0], [0, 0], [-1, 100], [100, -1], [NaN, 100], [100, NaN], [Infinity, 100], [100, Infinity], [-Infinity, -Infinity], [Infinity, Infinity]]) {
      expect(closestPostAspect(w!, h!), `${w}x${h}`).toBe('3:4')
    }
  })
})

describe('seed 的 aspect（内存实现）', () => {
  const fresh = () => {
    const store = createMemoryStore({ now: () => T0 })
    store.seed({ visitors: [{ id: 'a', ageConfirmedAt: new Date(T0).toISOString() }] })
    return store
  }

  it('缺省：有图按第一张，无图 3:4；显式值保留', () => {
    const store = fresh()
    const { posts } = store.seed({
      posts: [
        { id: 's1', visitorId: 'a', images: [img(1280, 960), img(960, 1280)] },
        { id: 's2', visitorId: 'a', images: [img(1080, 1080)] },
        { id: 's3', visitorId: 'a', images: [img(960, 1280)] },
        { id: 's4', visitorId: 'a', text: '文字' },
        { id: 's5', visitorId: 'a', images: [img(960, 1280)], aspect: '4:3' },
        { id: 's6', visitorId: 'a', text: '文字', aspect: '1:1' },
      ],
    })
    expect(posts.map((p) => p.aspect)).toEqual(['4:3', '1:1', '3:4', '3:4', '4:3', '1:1'])
    expect(store.getPost('a', 's5')?.aspect).toBe('4:3')
  })

  it('非法 aspect：invalid_input，文案「内容有误，换一个再试」，不写入', () => {
    const store = fresh()
    for (const bad of ['16:9', '', null, 3, {}]) {
      let err: unknown
      try {
        store.seed({ posts: [{ id: 'bad', visitorId: 'a', text: 'x', aspect: bad as never }] })
      } catch (e) {
        err = e
      }
      expect(err, String(bad)).toBeInstanceOf(DataError)
      expect((err as DataError).code).toBe('invalid_input')
      expect((err as DataError).reason).toBe('内容有误，换一个再试')
    }
    expect(store.getPost('a', 'bad')).toBeNull()
  })
})

describe('restoreLocalPosts 的 aspect（@/data 单例）', () => {
  const made: string[] = []
  const visitor = (id: string) => {
    singleton.ensureVisitor({ id, ageConfirmedAt: new Date().toISOString() })
    made.push(id)
    return id
  }
  afterEach(() => {
    singleton.prune({ visitorIds: made.splice(0) })
  })
  const rec = (over: Partial<StoredPost> & { id: string }): StoredPost => ({
    text: '本机帖', images: [img(1280, 960)], slice: null, cityId: null, placeId: null, createdAt: new Date(T0 - 60_000).toISOString(), ...over,
  })

  it('合规的 aspect 保留（不按图片重算）', () => {
    const me = visitor('asp-me-1')
    const out = restoreLocalPosts(me, [rec({ id: 'asp-1', aspect: '1:1' })])
    expect(out.map((p) => p.aspect)).toEqual(['1:1'])
  })

  it('缺失（旧记录）：不丢记录，有图按第一张重算，无图 3:4', () => {
    const me = visitor('asp-me-2')
    const out = restoreLocalPosts(me, [
      rec({ id: 'asp-2a' }),
      rec({ id: 'asp-2b', images: [img(900, 1600)] }),
      rec({ id: 'asp-2c', images: [], text: '只有字' }),
    ])
    expect(out.map((p) => p.id)).toEqual(['asp-2a', 'asp-2b', 'asp-2c'])
    expect(out.map((p) => p.aspect)).toEqual(['4:3', '3:4', '3:4'])
  })

  it('非法（字符串、数字、null、对象）：不丢记录，按缺省规则重算', () => {
    const me = visitor('asp-me-3')
    const bads = ['16:9', '', 7, null, {}]
    const out = restoreLocalPosts(me, bads.map((b, i) => rec({ id: `asp-3-${i}`, aspect: b as never })))
    expect(out).toHaveLength(bads.length)
    expect(out.every((p) => p.aspect === '4:3')).toBe(true)
    expect(singleton.getPost(me, 'asp-3-0')?.aspect).toBe('4:3')
  })
})
