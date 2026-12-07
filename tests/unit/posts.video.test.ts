/**
 * 帖子视频（DATA §23.1，M3.5-2b）：seed、restoreLocalPosts、演示帖。
 * createPost / getPost / listPosts 的视频用例在 posts.contract.test.ts（内存实现与站点适配器同一组）。
 */
import { afterEach, describe, expect, it } from 'vitest'

import {
  DataError,
  POST_VIDEO_MAX_MS,
  POST_VIDEO_TOLERANCE_MS,
  createMemoryStore,
  restoreLocalPosts,
  store as singleton,
  type PostImage,
  type PostVideo,
  type StoredPost,
} from '@/data'
import { ensureDemoPosts } from '@/demo/posts'

const T0 = Date.UTC(2026, 10, 16, 4, 0, 0)
const VID: PostVideo = { ref: 'idb:vid1', posterRef: 'idb:poster1', width: 1080, height: 1920, durationMs: 12_000, focalX: 0.5, focalY: 0.5 }
const IMG: PostImage = { ref: '/demo/plaza/coffee-1.webp', width: 960, height: 1280 }

const errOf = (fn: () => unknown): DataError => {
  try {
    fn()
  } catch (e) {
    expect(e).toBeInstanceOf(DataError)
    return e as DataError
  }
  throw new Error('应当抛错')
}

describe('常量', () => {
  it('上限 60 分钟，容差 1 秒', () => {
    expect(POST_VIDEO_MAX_MS).toBe(3_600_000)
    expect(POST_VIDEO_TOLERANCE_MS).toBe(1_000)
  })
})

describe('seed 的 video（内存实现）', () => {
  const fresh = () => {
    const store = createMemoryStore({ now: () => T0 })
    store.seed({ visitors: [{ id: 'a', ageConfirmedAt: new Date(T0).toISOString() }] })
    return store
  }

  it('合规视频帖写入；focal 缺省补 0.5；aspect 缺省按视频宽高；没给 video 为 null', () => {
    const store = fresh()
    const { focalX: _x, focalY: _y, ...bare } = VID
    const { posts } = store.seed({
      posts: [
        { id: 'v1', visitorId: 'a', video: bare as PostVideo },
        { id: 'v2', visitorId: 'a', video: { ...VID, width: 1920, height: 1080 } },
        { id: 'v3', visitorId: 'a', text: '无视频' },
        { id: 'v4', visitorId: 'a', video: VID, aspect: '1:1' },
      ],
    })
    expect(posts.map((p) => p.video)).toEqual([{ ...VID, focalX: 0.5, focalY: 0.5 }, { ...VID, width: 1920, height: 1080 }, null, VID])
    expect(posts.map((p) => p.aspect)).toEqual(['3:4', '4:3', '3:4', '1:1'])
    expect(store.getPost('a', 'v1')?.video).toEqual({ ...VID, focalX: 0.5, focalY: 0.5 })
  })

  it('坏视频、图片视频并存、超长：invalid_input 且不写入', () => {
    const store = fresh()
    const cases: Array<[unknown, string]> = [
      [{ ...VID, ref: 'data:video/mp4;base64,AA' }, '内容有误，换一个再试'],
      [{ ...VID, posterRef: 'https://x.example/p.jpg' }, '内容有误，换一个再试'],
      [{ ...VID, focalX: 2 }, '内容有误，换一个再试'],
      [{ ...VID, durationMs: 3_601_001 }, '视频最长 60 分钟'],
    ]
    for (const [video, reason] of cases) {
      const e = errOf(() => store.seed({ posts: [{ id: 'bad', visitorId: 'a', video: video as PostVideo }] }))
      expect([e.code, e.reason], JSON.stringify(video)).toEqual(['invalid_input', reason])
    }
    const both = errOf(() => store.seed({ posts: [{ id: 'bad', visitorId: 'a', images: [IMG], video: VID }] }))
    expect([both.code, both.reason]).toEqual(['invalid_input', '图片和视频只能选一种'])
    expect(store.getPost('a', 'bad')).toBeNull()
  })
})

describe('restoreLocalPosts 的 video（@/data 单例）', () => {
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
    text: '', images: [], slice: null, cityId: null, placeId: null, createdAt: new Date(T0 - 60_000).toISOString(), ...over,
  })

  it('合规视频记录恢复：video 与 aspect 保留；只有视频也能恢复', () => {
    const me = visitor('vid-me-1')
    const out = restoreLocalPosts(me, [rec({ id: 'vid-1', video: { ...VID, focalX: 0.2, focalY: 0.8 } }), rec({ id: 'vid-2', video: { ...VID, width: 1920, height: 1080 } })])
    expect(out.map((p) => p.id)).toEqual(['vid-1', 'vid-2'])
    expect(out[0]!.video).toEqual({ ...VID, focalX: 0.2, focalY: 0.8 })
    expect(out.map((p) => p.aspect)).toEqual(['3:4', '4:3'])
    expect(singleton.getPost(me, 'vid-1')?.video?.ref).toBe('idb:vid1')
  })

  it('旧记录没有 video 字段：恢复后 video 为 null；null 与 undefined 同样', () => {
    const me = visitor('vid-me-2')
    const out = restoreLocalPosts(me, [
      rec({ id: 'vid-3', text: '旧帖' }),
      rec({ id: 'vid-4', text: '旧帖', video: null }),
      rec({ id: 'vid-5', text: '旧帖', video: undefined }),
    ])
    expect(out).toHaveLength(3)
    expect(out.every((p) => p.video === null)).toBe(true)
  })

  it('坏 video 整条丢弃，其余不受影响', () => {
    const me = visitor('vid-me-3')
    const bad: unknown[] = [
      { ...VID, ref: 'blob:http://localhost/x' },
      { ...VID, posterRef: 'data:image/png;base64,AA' },
      { ...VID, durationMs: 3_601_001 },
      { ...VID, durationMs: 0 },
      { ...VID, width: 0 },
      { ...VID, focalY: -0.1 },
      'video',
      42,
      [],
    ]
    const records = [
      ...bad.map((v, i) => rec({ id: `vid-bad-${i}`, text: '带坏视频', video: v as PostVideo })),
      rec({ id: 'vid-good', text: '好的', video: VID }),
    ]
    const out = restoreLocalPosts(me, records)
    expect(out.map((p) => p.id)).toEqual(['vid-good'])
    expect(singleton.getPost(me, 'vid-bad-0')).toBeNull()
  })

  it('图片与视频并存的记录整条丢弃', () => {
    const me = visitor('vid-me-4')
    const out = restoreLocalPosts(me, [rec({ id: 'vid-both', images: [IMG], video: VID }), rec({ id: 'vid-img', images: [IMG] })])
    expect(out.map((p) => p.id)).toEqual(['vid-img'])
    expect(out[0]!.video).toBeNull()
  })
})

describe('演示帖', () => {
  it('20 条里只有 4 条视频帖有 video，视图不含坐标字段（视频帖细节见 demo.posts.test.ts）', () => {
    const store = createMemoryStore({ now: () => T0 })
    store.seed({ visitors: [{ id: 'viewer', ageConfirmedAt: new Date(T0).toISOString() }] })
    const { postIds } = ensureDemoPosts({ cityId: 'sh', now: T0 }, store)
    expect(postIds).toHaveLength(20)
    const views = postIds.map((id) => store.getPost('viewer', id))
    expect(views.every((v) => v !== null && v.isDemo)).toBe(true)
    expect(views.filter((v) => v!.video !== null)).toHaveLength(4)
    expect(views.filter((v) => v!.video === null)).toHaveLength(16)
    expect(JSON.stringify(views)).not.toMatch(/"(lat|lng|latitude|longitude)"/)
  })
})
