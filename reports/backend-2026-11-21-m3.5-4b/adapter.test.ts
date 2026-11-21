import { describe, expect, it } from 'vitest'
import { createLocalApi } from '@/data/api'
import { createSiteApi, createSitePostImageUploader } from '@/data/site'
import { DataError, createMemoryStore } from '@/data/store'
import { ensureDemoPosts } from '@/demo/posts'
import { handlerFetch } from '/Users/zy/Personal/引力切片GravitySlice/tests/support/site-impl.ts'
import { harness, jpeg } from './fixtures'

function setup(baseUrl?: string) {
  const h = harness()
  const local = createMemoryStore({ now: h.now })
  let current: string | null = null
  const fetchImpl = handlerFetch(h.handler)
  const opts = { getKey: (id: string) => h.identities.get(id)?.key ?? null, fetch: fetchImpl, baseUrl }
  const api = createSiteApi({ ...opts, getVisitorId: () => current, demo: createLocalApi(local), demoPostMarks: (id) => local.exportPostMarks(id) })
  const upload = createSitePostImageUploader(opts)
  const mk = async () => {
    const identity = h.newIdentity()
    h.identities.set(identity.id, identity)
    current = identity.id
    return (await api.ensureVisitor({ id: identity.id, ageConfirmedAt: new Date(h.now()).toISOString() })).id
  }
  return { h, api, upload, mk, local }
}

describe('站点适配器：帖子', () => {
  it('上传 → 发帖 → 列表第一页合并演示帖；ref 是 baseUrl 下的显示地址，原样能读到；两种形式发帖都认', async () => {
    const { h, api, upload, mk, local } = setup('/functions/v1/app/api')
    const me = await mk()
    ensureDemoPosts({ cityId: 'sh', now: h.now() }, local)
    const img = await upload(me, jpeg(640, 480), 'image/jpeg')
    // 上传器与视图都给显示形式（DATA §29.5、code C-1），不由测试拼前缀
    expect(img.ref).toMatch(/^\/functions\/v1\/app\/api\/post-images\/[0-9a-f-]{36}$/)
    const post = await api.createPost(me, { text: '附近有人吗', images: [img], searchedPlace: { name: '某书店', city: '上海市' } })
    expect(post.images[0]!.ref).toBe(img.ref)
    expect(h.fake.dump('posts')[0]!.images).toEqual([{ ref: img.ref.replace('/functions/v1/app', ''), width: 640, height: 480 }]) // 库里是规范形式
    expect(post).toMatchObject({ cityId: 'sh', placeLabel: '上海 · 某书店', isDemo: false, author: { isDemo: false } })
    const res = await h.raw('GET', post.images[0]!.ref, { origin: null })
    expect(res.status).toBe(200)
    // 规范形式发帖也认
    const img2 = await upload(me, jpeg(640, 480), 'image/jpeg')
    const again = await api.createPost(me, { text: 'b', images: [{ ...img2, ref: img2.ref.replace('/functions/v1/app', '') }] })
    expect(again.images[0]!.ref).toBe(img2.ref)
    expect(again.images).toHaveLength(1)
    const page = await api.listPosts(me, { sort: 'latest' })
    expect(page.items.filter((p) => p.isDemo).length).toBe(local.listPosts(me).items.filter((p) => p.isDemo).length)
    expect(page.items.filter((p) => !p.isDemo).map((p) => p.id).sort()).toEqual([post.id, again.id].sort())
    const sorted = [...page.items].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id))
    expect(page.items.map((p) => p.id)).toEqual(sorted.map((p) => p.id))
    // 演示帖同感走本机、站点帖同感走站点；「我的同感」按时刻合并
    const demoPost = page.items.find((p) => p.isDemo)!
    await api.setPostLike(me, post.id, true)
    h.advance(1000)
    await api.setPostLike(me, demoPost.id, true)
    const liked = await api.listMarkedPosts(me, 'liked')
    expect(liked.map((p) => p.id)).toEqual([demoPost.id, post.id])
    expect(h.fake.dump('post_marks').map((m) => m.post_id)).toEqual([post.id])
    // 举报演示帖不发到站点
    await api.report(me, { targetType: 'post', targetId: demoPost.id, reason: 'x' })
    expect(h.fake.dump('reports')).toHaveLength(0)
    // 站点帖的评论：空列表、发评论 unavailable
    expect(await api.listComments(me, post.id)).toEqual({ threads: [], nextCursor: null, total: 0 })
    const err = await api.createComment(me, { postId: post.id, text: 'hi' }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(DataError)
    expect((err as DataError).code).toBe('unavailable')
    // 删帖
    await api.deletePost(me, post.id)
    expect(await api.getPost(me, post.id)).toBeNull()
  })
  it('上传错误还原成 DataError', async () => {
    const { upload, mk } = setup()
    const me = await mk()
    const big = await upload(me, jpeg(10, 10, { size: 500 * 1024 }), 'image/jpeg').catch((e: unknown) => e as DataError)
    expect(big).toMatchObject({ code: 'payload_too_large' })
    const meta = await upload(me, jpeg(10, 10, { extra: [[0xff, 0xe1, 0, 8, 0x45, 0x78, 0x69, 0x66, 0, 0]] }), 'image/jpeg').catch((e: unknown) => e as DataError)
    expect(meta).toMatchObject({ code: 'invalid_input', reason: '图片里带有位置等信息，换一张再试' })
  })
  it('缺省 baseUrl 时显示形式就是规范形式；举报的 targetId 不是字符串 → invalid_input（C-8）；过期图片带 field images（C-2）', async () => {
    const { h, api, upload, mk } = setup()
    const me = await mk()
    const img = await upload(me, jpeg(10, 10), 'image/jpeg')
    expect(img.ref).toMatch(/^\/api\/post-images\//)
    const bad = await api.report(me, { targetType: 'post', targetId: 42 as unknown as string, reason: 'x' }).catch((e: unknown) => e as DataError)
    expect(bad).toMatchObject({ code: 'invalid_input' })
    h.advance(60 * 60 * 1000 + 1)
    await upload(me, jpeg(10, 10), 'image/jpeg') // 顺手清掉过期的那张
    const expired = await api.createPost(me, { text: 'x', images: [img] }).catch((e: unknown) => e as DataError)
    expect(expired).toMatchObject({ code: 'invalid_input', field: 'images', reason: '图片已过期，请重新添加' })
  })
  it('PlaceHit 带 city', async () => {
    const store = createMemoryStore()
    const v = store.ensureVisitor({})
    expect(store.searchPlaces(v.id, '外滩')[0]).toMatchObject({ name: '外滩', city: '上海' })
  })
})

describe('搜到的地点的城市名（DATA §29.1）', () => {
  it('内存实现：对上内置城市用内置城市名，对不上用高德城市名', () => {
    const store = createMemoryStore()
    const v = store.ensureVisitor({})
    expect(store.createPost(v.id, { text: 'a', searchedPlace: { name: '三里屯太古里', city: '北京市' } }).placeLabel).toBe('北京 · 三里屯太古里')
    expect(store.createPost(v.id, { text: 'b', searchedPlace: { name: '大巴扎', city: '乌鲁木齐市' } }).placeLabel).toBe('乌鲁木齐市 · 大巴扎')
    expect(store.createPost(v.id, { text: 'c', searchedPlace: { name: '某处', city: '' } }).placeLabel).toBe('某处')
  })
})
