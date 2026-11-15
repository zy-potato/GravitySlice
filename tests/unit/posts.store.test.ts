/**
 * 帖子的 seed、restoreLocalPosts、prune（DATA §20.2，M3.5-1）。restoreLocalPosts 用的是 @/data 的默认单例，
 * 每个用例用独一无二的 id 并在结束后 prune 清掉，不污染其他用例。
 */
import { afterEach, describe, expect, it } from 'vitest'

import { DataError, createMemoryStore, store as singleton, restoreLocalPosts, type PostImage, type StoredPost } from '@/data'
import { PLACES } from '@/lib/places'

const T0 = Date.UTC(2026, 10, 14, 4, 0, 0)
const IMG: PostImage = { ref: 'idb:k1', width: 800, height: 600 }
const SH_PLACE = PLACES.find((p) => p.cityId === 'sh')!

const stored = (over: Partial<StoredPost> & { id: string }): StoredPost => ({
  text: '本机帖', images: [IMG], slice: null, cityId: null, placeId: null, createdAt: new Date(T0 - 60_000).toISOString(), ...over,
})

describe('seed 的 posts（内存实现）', () => {
  const fresh = () => {
    const store = createMemoryStore({ now: () => T0 })
    store.seed({ visitors: [{ id: 'a', ageConfirmedAt: new Date(T0).toISOString() }, { id: 'b', ageConfirmedAt: new Date(T0).toISOString() }] })
    return store
  }

  it('写入并返回视图；可指定 id、likeCount、isDemo、createdAt；placeId 自动补 cityId', () => {
    const store = fresh()
    const res = store.seed({
      posts: [{ id: 'p1', visitorId: 'a', text: 'hi', images: [IMG], slice: 'meal', placeId: SH_PLACE.id, likeCount: 42, isDemo: true, createdAt: '2026-11-13T00:00:00.000Z' }],
    })
    expect(res.posts).toHaveLength(1)
    expect(res.posts[0]).toMatchObject({ id: 'p1', likeCount: 42, isDemo: true, cityId: 'sh', createdAt: '2026-11-13T00:00:00.000Z' })
    expect(store.getPost('b', 'p1')).toMatchObject({ id: 'p1', isMine: false })
    expect(store.getPost('a', 'p1')).toMatchObject({ isMine: true })
  })

  it('缺省值：isDemo 假、likeCount 0、createdAt 取当前时钟、id 自动生成', () => {
    const store = fresh()
    const [post] = store.seed({ posts: [{ visitorId: 'a', text: 'x' }] }).posts
    expect(post).toMatchObject({ isDemo: false, likeCount: 0, createdAt: new Date(T0).toISOString() })
    expect(post!.id).toBeTruthy()
  })

  it('同 id 已存在则跳过（不覆盖），但仍出现在返回里，便于幂等恢复', () => {
    const store = fresh()
    store.seed({ posts: [{ id: 'p1', visitorId: 'a', text: '原文' }] })
    const res = store.seed({ posts: [{ id: 'p1', visitorId: 'a', text: '改过的' }] })
    expect(res.posts.map((p) => p.text)).toEqual(['原文'])
    expect(store.listPosts('a').items).toHaveLength(1)
  })

  it('保留结构校验：坏图、坏切片、坏地点、空内容、作者不存在、坏点赞数、坏时间都抛 DataError，且不留坏帖', () => {
    const store = fresh()
    const bad = [
      { visitorId: 'a', text: 'x', images: [{ ref: 'data:x', width: 1, height: 1 }] },
      { visitorId: 'a', text: 'x', slice: 'chess' as never },
      { visitorId: 'a', text: 'x', placeId: 'nope' },
      { visitorId: 'a' },
      { visitorId: 'ghost', text: 'x' },
      { visitorId: 'a', text: 'x', likeCount: -1 },
      { visitorId: 'a', text: 'x', likeCount: 1.5 },
      { visitorId: 'a', text: 'x', createdAt: 'not-a-date' },
    ]
    for (const post of bad) {
      expect(() => store.seed({ posts: [post] }), JSON.stringify(post)).toThrow(DataError)
    }
    expect(store.listPosts('a').items).toEqual([])
  })

  it('seed 不频控：同一访客连续塞 30 条都行', () => {
    const store = fresh()
    store.seed({ posts: Array.from({ length: 30 }, (_, i) => ({ id: `p${i}`, visitorId: 'a', text: `第 ${i} 条` })) })
    expect(store.listPosts('a').items).toHaveLength(30)
  })
})

describe('prune 的 postIds 与按访客连带删', () => {
  it('postIds 只删指定帖子；visitorIds 连带删该访客的全部帖子；两者可叠加；不认识的 id 忽略', () => {
    const store = createMemoryStore({ now: () => T0 })
    store.seed({
      visitors: [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
      posts: [
        { id: 'a1', visitorId: 'a', text: '1' }, { id: 'a2', visitorId: 'a', text: '2' },
        { id: 'b1', visitorId: 'b', text: '3' }, { id: 'c1', visitorId: 'c', text: '4' },
      ],
    })
    const ids = () => store.listPosts('c').items.map((p) => p.id).sort()
    store.prune({ postIds: ['a1', 'nope'] })
    expect(ids()).toEqual(['a2', 'b1', 'c1'])
    store.prune({ visitorIds: ['b'] })
    expect(ids()).toEqual(['a2', 'c1'])
    store.prune({ visitorIds: ['a'], postIds: ['c1'] })
    expect(ids()).toEqual([])
    store.prune({})
    expect(store.getPost('c', 'a2')).toBeNull()
  })
})

describe('restoreLocalPosts（@/data 单例）', () => {
  const made: string[] = []
  const visitor = (id: string) => {
    singleton.ensureVisitor({ id, ageConfirmedAt: new Date().toISOString() })
    made.push(id)
    return id
  }
  afterEach(() => {
    singleton.prune({ visitorIds: made.splice(0) })
  })

  it('访客不存在返回 []，且不写入任何东西', () => {
    expect(restoreLocalPosts('rl-ghost', [stored({ id: 'rl-g1' })])).toEqual([])
    visitor('rl-ghost')
    expect(singleton.getPost('rl-ghost', 'rl-g1')).toBeNull()
  })

  it('恢复自己的记录：保留 id、文字、图片、切片、地点、createdAt；isMine 真、isDemo 假、likeCount 0', () => {
    const me = visitor('rl-me-1')
    const out = restoreLocalPosts(me, [
      stored({ id: 'rl-1', text: '第一条', slice: 'coffee', cityId: 'bj', createdAt: '2026-11-12T10:00:00.000Z' }),
      stored({ id: 'rl-2', text: '带地点', placeId: SH_PLACE.id }),
    ])
    expect(out.map((p) => p.id)).toEqual(['rl-1', 'rl-2'])
    expect(out[0]).toMatchObject({ text: '第一条', slice: 'coffee', cityId: 'bj', isMine: true, isDemo: false, likeCount: 0, createdAt: '2026-11-12T10:00:00.000Z' })
    expect(out[0]!.images).toEqual([IMG])
    expect(out[1]).toMatchObject({ cityId: 'sh', placeId: SH_PLACE.id })
    expect(singleton.getPost(me, 'rl-1')?.text).toBe('第一条')
  })

  it('丢弃 isDemo 记录与别人的记录，其余照收', () => {
    const me = visitor('rl-me-2')
    const other = visitor('rl-other-2')
    const out = restoreLocalPosts(me, [
      { ...stored({ id: 'rl-demo' }), isDemo: true } as StoredPost,
      { ...stored({ id: 'rl-theirs' }), visitorId: other } as StoredPost,
      stored({ id: 'rl-ok' }),
    ])
    expect(out.map((p) => p.id)).toEqual(['rl-ok'])
    expect(singleton.getPost(me, 'rl-demo')).toBeNull()
    expect(singleton.getPost(me, 'rl-theirs')).toBeNull()
  })

  it('记录里夹带 likeCount 也恢复成 0、isDemo 假（不能借记录冒充演示帖或刷点赞）', () => {
    const me = visitor('rl-me-3')
    const [post] = restoreLocalPosts(me, [{ ...stored({ id: 'rl-x' }), likeCount: 999 } as StoredPost])
    expect(post).toMatchObject({ isDemo: false, likeCount: 0 })
  })

  it('单条不合规只丢那条：坏图、坏尺寸、空内容、坏切片、非对象', () => {
    const me = visitor('rl-me-4')
    const out = restoreLocalPosts(me, [
      stored({ id: 'rl-b1', images: [{ ref: 'data:x', width: 1, height: 1 }] }),
      stored({ id: 'rl-b2', images: [{ ref: 'idb:z', width: 0, height: 1 }] }),
      stored({ id: 'rl-b3', text: '', images: [] }),
      stored({ id: 'rl-b4', slice: 'chess' as never }),
      null as never,
      'str' as never,
      stored({ id: 'rl-good' }),
    ])
    expect(out.map((p) => p.id)).toEqual(['rl-good'])
  })

  it('重复调用幂等：不产生重复条目、返回同样的帖子', () => {
    const me = visitor('rl-me-5')
    const records = [stored({ id: 'rl-i1' }), stored({ id: 'rl-i2', text: '另一条' })]
    const first = restoreLocalPosts(me, records)
    const second = restoreLocalPosts(me, records)
    expect(second).toEqual(first)
    expect(singleton.listPosts(me).items.filter((p) => p.id.startsWith('rl-i'))).toHaveLength(2)
  })

  it('id、createdAt 不合规的记录丢掉，同批合规的照常恢复', () => {
    const me = visitor('rl-me-8')
    const future = new Date(Date.now() + 3 * 86_400_000).toISOString()
    const out = restoreLocalPosts(me, [
      stored({ id: '' }),
      stored({ id: 42 as never }),
      stored({ id: 'demo-p-x' }),
      stored({ id: 'x'.repeat(65) }),
      stored({ id: 'rl-c1', createdAt: '2026' }),
      stored({ id: 'rl-c2', createdAt: future }),
      stored({ id: 'rl-c3', createdAt: 42 as never }),
      stored({ id: 'rl-c4', createdAt: '2026-11-12 10:00:00' }),
      stored({ id: 'x'.repeat(64) }),
      stored({ id: 'rl-near', createdAt: new Date(Date.now() + 3_600_000).toISOString() }),
      stored({ id: 'rl-ok' }),
    ])
    expect(out.map((p) => p.id).sort()).toEqual(['x'.repeat(64), 'rl-near', 'rl-ok'].sort())
  })

  it('title（DATA §22.1）：旧记录无 title 为 null；坏标题按 null 不丢整条；只有标题的记录能恢复；合规标题保留并规整', () => {
    const me = visitor('rl-me-t')
    const out = restoreLocalPosts(me, [
      stored({ id: 'rl-t1' }),
      stored({ id: 'rl-t2', title: 1 as never }),
      stored({ id: 'rl-t3', title: '字'.repeat(21) }),
      stored({ id: 'rl-t4', title: {} as never }),
      stored({ id: 'rl-t5', title: '只有标题', text: '', images: [] }),
      stored({ id: 'rl-t6', title: '  有  标题 ' }),
      stored({ id: 'rl-t7', title: '   ' }),
    ])
    const byId = Object.fromEntries(out.map((p) => [p.id, p]))
    expect(out.map((p) => p.id)).toEqual(['rl-t1', 'rl-t2', 'rl-t3', 'rl-t4', 'rl-t5', 'rl-t6', 'rl-t7'])
    expect(byId['rl-t1']!.title).toBeNull()
    expect(byId['rl-t2']!.title).toBeNull()
    expect(byId['rl-t3']!.title).toBeNull()
    expect(byId['rl-t4']!.title).toBeNull()
    expect(byId['rl-t5']).toMatchObject({ title: '只有标题', text: '', images: [], aspect: '3:4' })
    expect(byId['rl-t6']!.title).toBe('有 标题')
    expect(byId['rl-t7']!.title).toBeNull()
    expect(singleton.getPost(me, 'rl-t5')?.title).toBe('只有标题')
  })

  it('坏标题且没有正文与图片：这条才丢（三者都没有）', () => {
    const me = visitor('rl-me-t2')
    const out = restoreLocalPosts(me, [stored({ id: 'rl-u1', title: 1 as never, text: '', images: [] }), stored({ id: 'rl-u2', title: '好', text: '', images: [] })])
    expect(out.map((p) => p.id)).toEqual(['rl-u2'])
  })

  it('空数组返回 []', () => {
    expect(restoreLocalPosts(visitor('rl-me-7'), [])).toEqual([])
  })
})
