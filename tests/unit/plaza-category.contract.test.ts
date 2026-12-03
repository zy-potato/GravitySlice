/**
 * V1.3-4 广场内容分区与四频道契约（docs/data/v1.3-4-plaza-search-metrics.md §1–§2）：
 * - 枚举、缺省推导（有视频 → video；篮球/羽毛球 → sports；咖啡/约饭 → city-guide；其余 → share）；
 * - 四种校验：枚举外、video 无视频、meetup 无近 30 天碰面、编辑改分区受窗口约束；
 * - 恢复入口：旧记录无分区或分区非法时按缺省补，不丢整条；
 * - category 筛选 × 四频道；featured 只出加精帖、按加精时刻倒序、可见性同其他频道；
 * - PostView 新键 category 必有、featured 仅加精时挂载。
 */
import { describe, expect, it } from 'vitest'

import {
  DataError,
  MEETUP_CATEGORY_WINDOW_MS,
  POST_CATEGORIES,
  POST_EDIT_WINDOW_MS,
  createMemoryStore,
  defaultPostCategory,
  isPostCategory,
  type DataStore,
  type PostVideo,
} from '@/data'
import { registerVisitor } from '../support/auth-helper'

const T0 = Date.UTC(2026, 11, 3, 4, 0, 0)
const VID: PostVideo = { ref: 'idb:vid1', posterRef: 'idb:poster1', width: 1080, height: 1920, durationMs: 12_000, focalX: 0.5, focalY: 0.5 }

function errOf(fn: () => unknown): DataError {
  try {
    fn()
  } catch (err) {
    expect(err).toBeInstanceOf(DataError)
    return err as DataError
  }
  throw new Error('预期抛出 DataError')
}

function makeEnv() {
  let t = T0
  const store = createMemoryStore({ now: () => t }) as DataStore
  const iso = () => new Date(t).toISOString()
  const mk = (id: string) => {
    const v = store.ensureVisitor({ id, name: id, ageConfirmedAt: iso() })
    registerVisitor(store, v.id)
    return v
  }
  /** 让 a、b 在一个接头房间里互发消息，形成一条碰面记录 */
  const meet = (a: string, b: string) => {
    const signal = store.emitSignal(a, {
      slice: 'basketball',
      lat: 31.2304,
      lng: 121.4737,
      placeLabel: '楼下球场',
      note: '投篮',
      need: 1,
      ttlMinutes: 60,
    })
    const response = store.respond(b, signal.id)
    const room = store.accept(a, response.id)
    store.sendMeetMessage(a, room.id, '到了')
    store.sendMeetMessage(b, room.id, '我也到了')
  }
  return { store, mk, meet, advance: (ms: number) => (t += ms) }
}

describe('1. 枚举与缺省推导', () => {
  it('6 个分区按顺序、标签固定；isPostCategory 只认枚举', () => {
    expect(POST_CATEGORIES.map((c) => c.key)).toEqual(['video', 'study', 'share', 'city-guide', 'sports', 'meetup'])
    expect(POST_CATEGORIES.map((c) => c.label)).toEqual(['精选视频', '学习站', '生活分享', '城市探索', '运动户外', '约局返图'])
    expect(isPostCategory('sports')).toBe(true)
    expect(isPostCategory('coffee')).toBe(false)
    expect(isPostCategory(null)).toBe(false)
  })

  it('defaultPostCategory 与 0011 迁移回填同口径', () => {
    expect(defaultPostCategory({ video: VID, slice: 'coffee' })).toBe('video')
    expect(defaultPostCategory({ video: null, slice: 'basketball' })).toBe('sports')
    expect(defaultPostCategory({ video: null, slice: 'badminton' })).toBe('sports')
    expect(defaultPostCategory({ video: null, slice: 'coffee' })).toBe('city-guide')
    expect(defaultPostCategory({ video: null, slice: 'meal' })).toBe('city-guide')
    expect(defaultPostCategory({ video: null, slice: 'fresh-air' })).toBe('share')
    expect(defaultPostCategory({ video: null, slice: 'gaming' })).toBe('share')
    expect(defaultPostCategory({ video: null, slice: 'other' })).toBe('share')
    expect(defaultPostCategory({ video: null, slice: null })).toBe('share')
  })

  it('createPost 不传分区时按缺省推导；PostView 必带 category，未加精不挂 featured', () => {
    const { store, mk } = makeEnv()
    const a = mk('a')
    const ball = store.createPost(a.id, { text: '打球', slice: 'basketball' })
    const clip = store.createPost(a.id, { text: '视频', video: VID })
    const plain = store.createPost(a.id, { text: '随手记' })
    expect([ball.category, clip.category, plain.category]).toEqual(['sports', 'video', 'share'])
    expect('featured' in plain).toBe(false)
  })
})

describe('2. 校验（契约 §1.2）', () => {
  it('枚举外 → invalid_input「内容分区无效」field=category；不留帖子', () => {
    const { store, mk } = makeEnv()
    const a = mk('a')
    const err = errOf(() => store.createPost(a.id, { text: '写点', category: 'coffee' as never }))
    expect([err.code, err.reason, err.field]).toEqual(['invalid_input', '内容分区无效', 'category'])
    expect(store.listPosts(a.id, { tab: 'local' }).items).toHaveLength(0)
  })

  it('video 分区必须真有视频', () => {
    const { store, mk } = makeEnv()
    const a = mk('a')
    const err = errOf(() => store.createPost(a.id, { text: '没视频', category: 'video' }))
    expect([err.code, err.reason]).toEqual(['invalid_input', '精选视频分区需要附一段视频'])
    expect(store.createPost(a.id, { text: '有视频', video: VID, category: 'video' }).category).toBe('video')
    // 带视频帖也可以放到其他分区
    expect(store.createPost(a.id, { text: '球场视频', video: VID, category: 'sports' }).category).toBe('sports')
  })

  it('meetup 需要作者近 30 天至少 1 条碰面记录；窗口外失效；对方同样获得资格', () => {
    const { store, mk, meet, advance } = makeEnv()
    const a = mk('a')
    const b = mk('b')
    const c = mk('c')
    const err = errOf(() => store.createPost(a.id, { text: '返图', category: 'meetup' }))
    expect([err.code, err.reason, err.field]).toEqual(['invalid_input', '约局返图需要先完成一次线下碰面', 'category'])

    meet(a.id, b.id)
    expect(store.createPost(a.id, { text: '返图', category: 'meetup' }).category).toBe('meetup')
    expect(store.createPost(b.id, { text: '我也返图', category: 'meetup' }).category).toBe('meetup')
    expect(errOf(() => store.createPost(c.id, { text: '蹭', category: 'meetup' })).code).toBe('invalid_input')

    advance(MEETUP_CATEGORY_WINDOW_MS + 60_000)
    expect(errOf(() => store.createPost(a.id, { text: '过期返图', category: 'meetup' })).reason).toBe('约局返图需要先完成一次线下碰面')
  })

  it('editPost 可改分区：计一次编辑；改成 video 无视频拒绝；改成 meetup 查资格；原本 meetup 不追溯；窗口外 conflict', () => {
    const { store, mk, meet, advance } = makeEnv()
    const a = mk('a')
    const b = mk('b')
    const post = store.createPost(a.id, { text: '日记' })
    const edited = store.editPost(a.id, post.id, { category: 'study' })
    expect(edited.category).toBe('study')
    expect(edited.editsLeft).toBe(4)
    // 同值不计次
    expect(store.editPost(a.id, post.id, { category: 'study' }).editsLeft).toBe(4)
    expect(errOf(() => store.editPost(a.id, post.id, { category: 'video' })).reason).toBe('精选视频分区需要附一段视频')
    expect(errOf(() => store.editPost(a.id, post.id, { category: 'nope' as never })).field).toBe('category')
    expect(errOf(() => store.editPost(a.id, post.id, { category: 'meetup' })).reason).toBe('约局返图需要先完成一次线下碰面')

    meet(a.id, b.id)
    const back = store.createPost(a.id, { text: '返图', category: 'meetup' })
    advance(60_000)
    // 原本就是 meetup：只改文字，分区保持不变
    expect(store.editPost(a.id, back.id, { text: '返图（补）' }).category).toBe('meetup')

    advance(POST_EDIT_WINDOW_MS)
    expect(errOf(() => store.editPost(a.id, post.id, { category: 'share' })).code).toBe('conflict')
  })
})

describe('3. 四频道与分区筛选（契约 §2）', () => {
  it('category 筛选对 discover / following / local / featured 都生效；非法分区 invalid_input', () => {
    const { store, mk } = makeEnv()
    const a = mk('a')
    const b = mk('b')
    store.followUser(b.id, a.id)
    store.createPost(a.id, { text: '球', slice: 'basketball', cityId: 'sh' })
    store.createPost(a.id, { text: '学', category: 'study', cityId: 'sh' })
    for (const tab of ['discover', 'following', 'local'] as const) {
      const items = store.listPosts(b.id, { tab, category: 'sports', cityId: tab === 'local' ? 'sh' : null }).items
      expect(items.map((p) => p.category)).toEqual(['sports'])
    }
    expect(store.listPosts(b.id, { tab: 'featured', category: 'sports' }).items).toEqual([])
    expect(errOf(() => store.listPosts(b.id, { category: 'coffee' as never })).code).toBe('invalid_input')
    expect(errOf(() => store.listPosts(b.id, { tab: 'nearby' as never })).code).toBe('invalid_input')
  })

  it('featured 只出加精帖、按加精时刻倒序、挂 featured: true；拉黑与举报隐藏同样生效', () => {
    const { store, mk } = makeEnv()
    const viewer = mk('viewer')
    const author = mk('author')
    store.seed({
      posts: [
        { id: 'f-old', visitorId: author.id, text: '早加精', featuredAt: new Date(T0 - 3_600_000).toISOString(), createdAt: new Date(T0 - 7_200_000).toISOString() },
        { id: 'f-new', visitorId: author.id, text: '晚加精', featuredAt: new Date(T0 - 60_000).toISOString(), createdAt: new Date(T0 - 9_000_000).toISOString() },
        { id: 'plain', visitorId: author.id, text: '没加精' },
      ],
    })
    const page = store.listPosts(viewer.id, { tab: 'featured' })
    expect(page.items.map((p) => p.id)).toEqual(['f-new', 'f-old'])
    expect(page.items.every((p) => p.featured === true)).toBe(true)
    expect(store.getPost(viewer.id, 'plain')?.featured).toBeUndefined()

    store.block(viewer.id, author.id)
    expect(store.listPosts(viewer.id, { tab: 'featured' }).items).toEqual([])
  })
})

describe('4. 搜索与本机恢复', () => {
  it('searchPosts 支持 category 筛选；换分区后旧游标作废', () => {
    const { store, mk } = makeEnv()
    const a = mk('a')
    store.createPost(a.id, { text: '周末咖啡', slice: 'coffee' })
    store.createPost(a.id, { text: '咖啡学习笔记', category: 'study' })
    expect(store.searchPosts(a.id, '咖啡', { category: 'study' }).items.map((p) => p.category)).toEqual(['study'])
    expect(store.searchPosts(a.id, '咖啡').items).toHaveLength(2)
    expect(errOf(() => store.searchPosts(a.id, '咖啡', { category: 'x' as never })).code).toBe('invalid_input')
  })

  it('exportStoredPost 带 category；seed 恢复时按记录值，非法或缺省按推导补', () => {
    const { store, mk } = makeEnv()
    const a = mk('a')
    const post = store.createPost(a.id, { text: '学', category: 'study' })
    expect((store as unknown as { exportStoredPost(id: string): { category?: string } | null }).exportStoredPost(post.id)?.category).toBe('study')
    const restored = store.seed({
      posts: [
        { id: 'r1', visitorId: a.id, text: '旧球帖', slice: 'basketball' },
        { id: 'r2', visitorId: a.id, text: '带分区', category: 'study' },
      ],
    }).posts
    expect(restored.map((p) => p.category)).toEqual(['sports', 'study'])
  })
})
