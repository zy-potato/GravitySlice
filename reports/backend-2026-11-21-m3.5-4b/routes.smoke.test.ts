import { describe, expect, it } from 'vitest'
import { EXIF_SEG, T0, XMP_SEG, harness, jpeg, webp, webpChunk } from './fixtures'

const DAY = 86400000

async function setup(opts: Parameters<typeof harness>[0] = {}) {
  const h = harness(opts)
  const a = await h.newVisitor()
  const b = await h.newVisitor()
  const upload = (who: { id: string; key: string }, bytes: Uint8Array, type = 'image/jpeg') =>
    h.raw('POST', '/api/post-images', { identity: who, rawBody: bytes, contentType: type })
  const post = (who: { id: string; key: string }, body: unknown) => h.raw('POST', '/api/posts', { identity: who, body })
  return { h, a: a.identity, b: b.identity, upload, post }
}

describe('图片上传检查', () => {
  it('合法 JPEG / WebP 收下，宽高取自文件头', async () => {
    const { a, upload } = await setup()
    const r1 = await upload(a, jpeg(1080, 1440))
    expect(r1.status).toBe(201)
    const b1 = await r1.json()
    expect(b1).toMatchObject({ width: 1080, height: 1440 })
    expect(b1.ref).toMatch(/^\/api\/post-images\/[0-9a-f-]{36}$/)
    const r2 = await upload(a, webp(800, 600), 'image/webp')
    expect(await r2.json()).toMatchObject({ width: 800, height: 600 })
    const r3 = await upload(a, webp(1080, 810, { vp8xFlags: 0x10, extra: [webpChunk('ALPH', [0, 1, 2])] }), 'image/webp')
    expect(r3.status).toBe(201)
  })
  it('EXIF / XMP / 尾巴 / COM / MPF → 400 位置信息', async () => {
    const { a, upload } = await setup()
    const meta = '图片里带有位置等信息，换一张再试'
    const cases: Array<[Uint8Array, string]> = [
      [jpeg(100, 100, { extra: [EXIF_SEG] }), 'image/jpeg'],
      [jpeg(100, 100, { extra: [XMP_SEG] }), 'image/jpeg'],
      [jpeg(100, 100, { tail: [0x45, 0x78, 0x69, 0x66, 0, 0] }), 'image/jpeg'],
      [jpeg(100, 100, { extra: [[0xff, 0xfe, 0, 4, 0x61, 0x62]] }), 'image/jpeg'],
      [jpeg(100, 100, { extra: [[0xff, 0xe2, 0, 6, 0x4d, 0x50, 0x46, 0]] }), 'image/jpeg'],
      [webp(100, 100, { extra: [webpChunk('EXIF', [1, 2, 3, 4])] }), 'image/webp'],
      [webp(100, 100, { extra: [webpChunk('XMP ', [1, 2, 3, 4])] }), 'image/webp'],
      [webp(100, 100, { vp8xFlags: 0x08 }), 'image/webp'],
      [webp(100, 100, { tail: [0x45, 0x58, 0x49, 0x46] }), 'image/webp'],
    ]
    for (const [bytes, type] of cases) {
      const res = await upload(a, bytes, type)
      expect(res.status, type).toBe(400)
      expect((await res.json()).error.reason).toBe(meta)
    }
    // APP0 只收 JFIF（code A-1）：JFXX 内嵌带 Exif 的缩略图、非 JFIF 的 APP0、JFIF 后面夹带内容 → 拒；JFIF 带长度对得上的 RGB 缩略图 → 收
    const app0 = (payload: number[]) => [0xff, 0xe0, (payload.length + 2) >> 8, (payload.length + 2) & 255, ...payload]
    const thumb = jpeg(8, 8, { extra: [EXIF_SEG], size: 200 })
    const rejected = [
      app0([0x4a, 0x46, 0x58, 0x58, 0, 0x10, ...thumb]),
      app0([0x41, 0x56, 0x49, 0x31, 0, 1, 2, 3]),
      app0([0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0x3c, 0x78, 0x3a, 0x78, 0x6d, 0x70]),
    ]
    for (const seg of rejected) {
      const res = await upload(a, jpeg(100, 100, { extra: [seg] }))
      expect(res.status).toBe(400)
      expect((await res.json()).error.reason).toBe(meta)
    }
    const rgbThumb = app0([0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 2, 2, ...Array(12).fill(7)])
    expect((await upload(a, jpeg(100, 100, { extra: [rgbThumb] }))).status).toBe(201)
    // 尾巴全 0 收
    expect((await upload(a, jpeg(100, 100, { tail: [0, 0, 0] }))).status).toBe(201)
  })
  it('类型不符、不支持、读不出、过大、没身份', async () => {
    const { h, a, upload } = await setup()
    expect((await upload(a, jpeg(10, 10), 'image/webp')).status).toBe(400)
    expect((await upload(a, jpeg(10, 10), 'image/png')).status).toBe(400)
    expect((await upload(a, jpeg(5000, 10))).status).toBe(400)
    expect((await upload(a, webp(10, 10, { extra: [webpChunk('ANIM', [0, 0, 0, 0, 0, 0])] }), 'image/webp')).status).toBe(400)
    const big = await upload(a, jpeg(100, 100, { size: 400 * 1024 + 10 }))
    expect(big.status).toBe(413)
    expect((await upload(a, jpeg(100, 100, { size: 400 * 1024 }))).status).toBe(201)
    expect((await h.raw('POST', '/api/post-images', { rawBody: jpeg(10, 10), contentType: 'image/jpeg' })).status).toBe(401)
    expect((await h.raw('POST', '/api/post-images', { identity: a, rawBody: jpeg(10, 10), contentType: 'image/jpeg', origin: 'https://evil.test' })).status).toBe(403)
  })
})

describe('发帖、读图、删帖', () => {
  it('分块写库，挂上帖子后才能读，删帖后 404 且行清空', async () => {
    const { h, a, b, upload, post } = await setup({ imageChunkBytes: 1000 })
    const bytes = jpeg(300, 400, { size: 3500 })
    const up = await (await upload(a, bytes)).json()
    const id = up.ref.split('/').pop()
    expect(h.fake.dump('post_image_chunks').filter((c) => c.image_id === id)).toHaveLength(4)
    expect((await h.raw('GET', up.ref, { origin: null })).status).toBe(404) // 还没挂到帖子上
    // 别人不能认领
    expect((await post(b, { text: 'x', images: [{ ref: up.ref, width: 1, height: 1 }] })).status).toBe(400)
    const res = await post(a, { text: '你好', images: [{ ref: up.ref, width: 1, height: 1 }] })
    expect(res.status).toBe(201)
    const view = await res.json()
    expect(view.images[0]).toEqual({ ref: up.ref, width: 300, height: 400 }) // 宽高以服务端为准
    expect(view.aspect).toBe('3:4')
    // 同一张图不能再用
    expect((await post(a, { text: 'again', images: [{ ref: up.ref, width: 1, height: 1 }] })).status).toBe(400)
    const got = await h.raw('GET', up.ref, { origin: null })
    expect(got.status).toBe(200)
    expect(got.headers.get('content-type')).toBe('image/jpeg')
    expect(got.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')
    expect(got.headers.get('x-content-type-options')).toBe('nosniff')
    expect(new Uint8Array(await got.arrayBuffer())).toEqual(bytes)
    // 带 functions 前缀也能读
    expect((await h.raw('GET', `/functions/v1/app${up.ref}`, { origin: null })).status).toBe(200)
    expect((await h.raw('DELETE', `/api/posts/${view.id}`, { identity: b })).status).toBe(404)
    expect((await h.raw('DELETE', `/api/posts/${view.id}`, { identity: a })).status).toBe(204)
    expect((await h.raw('GET', up.ref, { origin: null })).status).toBe(404)
    expect(h.fake.dump('post_images')).toHaveLength(0)
    expect(h.fake.dump('post_image_chunks')).toHaveLength(0)
    expect(h.fake.dump('posts')).toHaveLength(0)
  })
  it('pending/ready 超过 1 小时顺手清掉', async () => {
    const { h, a, upload, post } = await setup()
    const up = await (await upload(a, jpeg(10, 10))).json()
    h.advance(60 * 60 * 1000 + 1)
    await upload(a, jpeg(10, 10))
    expect(h.fake.dump('post_images').map((r) => r.id)).not.toContain(up.ref.split('/').pop())
    const expired = await post(a, { text: 'x', images: [{ ref: up.ref, width: 10, height: 10 }] })
    expect(expired.status).toBe(400)
    expect((await expired.json()).error).toEqual({ code: 'invalid_input', reason: '图片已过期，请重新添加', field: 'images' })
  })
  it('每日 5 帖（北京时间自然日），删帖不退额度；第二天恢复', async () => {
    const { h, a, post } = await setup()
    const ids: string[] = []
    for (let i = 0; i < 5; i++) ids.push((await (await post(a, { text: `p${i}` })).json()).id)
    await h.raw('DELETE', `/api/posts/${ids[0]}`, { identity: a })
    const r = await post(a, { text: 'p6' })
    expect(r.status).toBe(429)
    expect((await r.json()).error.reason).toBe('今天发得够多了，明天再来')
    h.advance(12 * 60 * 60 * 1000) // 北京 24:00 → 次日
    expect((await post(a, { text: 'next day' })).status).toBe(201)
  })
  it('全站上限：满了 503，纯文字不受影响', async () => {
    const { a, b, upload, post } = await setup({ imageTotalLimit: 5000 })
    expect((await upload(a, jpeg(10, 10, { size: 3000 }))).status).toBe(201)
    expect((await upload(a, jpeg(10, 10, { size: 3000 }))).status).toBe(201) // 3000 < 5000，放行后超出一张
    const full = await upload(b, jpeg(10, 10, { size: 100 }))
    expect(full.status).toBe(503)
    expect((await full.json()).error).toEqual({ code: 'unavailable', reason: '图片空间已满，先发纯文字吧' })
    expect((await post(b, { text: 'just text' })).status).toBe(201)
  })
  it('视频、idb 引用、searchedPlace 与 placeId 同给 → 400；搜到的地点只存名字城市', async () => {
    const { h, a, post } = await setup()
    expect((await post(a, { text: 'v', video: { ref: 'idb:x' } })).status).toBe(400)
    expect((await post(a, { text: 'v', images: [{ ref: 'idb:abc', width: 1, height: 1 }] })).status).toBe(400)
    expect((await post(a, { text: 'v', placeId: 'sh-bund', searchedPlace: { name: 'x', city: '' } })).status).toBe(400)
    const s = await (await post(a, { text: 'v', searchedPlace: { name: ' 某咖啡​店 ', city: '上海市', lat: 31, lng: 121 } })).json()
    expect(s).toMatchObject({ cityId: 'sh', placeId: null, placeLabel: '上海 · 某咖啡店' })
    // 坐标不进库：没有坐标列，也没有哪一列的值是传进来的 31 / 121
    for (const row of h.fake.dump('posts')) {
      expect(Object.keys(row).some((k) => /lat|lng/.test(k))).toBe(false)
      expect(Object.values(row).some((v) => v === 31 || v === 121)).toBe(false)
    }
    const n = await (await post(a, { text: 'v', searchedPlace: { name: '乌鲁木齐某处', city: '乌鲁木齐市' } })).json()
    expect(n).toMatchObject({ cityId: null, placeLabel: '乌鲁木齐市 · 乌鲁木齐某处' })
    const bad = await post(a, { text: 'v', searchedPlace: { name: '赌场门口', city: '' } })
    expect(await bad.json()).toEqual({ error: { code: 'invalid_input', reason: '地点包含敏感词「赌场」，请换一个', field: 'place' } })
    const demo = await (await post(a, { text: 'v', images: [{ ref: '/demo/plaza/coffee-1.webp', width: 1080, height: 1080 }] })).json()
    expect(demo.aspect).toBe('1:1')
  })
})

describe('列表、同感、可见性', () => {
  it('同一毫秒 130 帖 + 不同时刻，最新与最热都不重不漏', async () => {
    const h = harness()
    const people = []
    for (let i = 0; i < 30; i++) people.push((await h.newVisitor()).identity)
    const all: string[] = []
    for (let i = 0; i < 150; i++) {
      if (i % 40 === 39) h.advance(1)
      const who = people[Math.floor(i / 5)]!
      all.push((await (await h.raw('POST', '/api/posts', { identity: who, body: { text: `t${i}` } })).json()).id)
    }
    // 点同感制造并列
    for (let i = 0; i < 60; i++) {
      const pid = all[i % 25]!
      await h.raw('POST', `/api/posts/${pid}/like`, { identity: people[i % 30]!, body: { on: true } })
    }
    for (const sort of ['latest', 'hot']) {
      const seen: string[] = []
      let cursor = null
      const viewer = people[0]!
      for (let n = 0; n < 10; n++) {
        const page = await (await h.raw('POST', '/api/posts/list', { identity: viewer, body: { sort, cursor } })).json()
        seen.push(...page.items.map((p: { id: string }) => p.id))
        cursor = page.nextCursor
        if (!cursor) break
      }
      expect(new Set(seen).size, sort).toBe(150)
      expect(seen.length, sort).toBe(150)
      // 与全量排序一致
      const rows = h.fake.dump('posts')
      const ms = (r: Record<string, unknown>) => Date.parse(String(r.created_at))
      const latest = (a: Record<string, unknown>, b: Record<string, unknown>) => ms(b) - ms(a) || (String(a.id) < String(b.id) ? -1 : 1)
      const order = rows.sort(sort === 'hot' ? (a, b) => Number(b.like_count) - Number(a.like_count) || latest(a, b) : latest).map((r) => r.id)
      expect(seen).toEqual(order)
    }
  })
  it('同感计数、只反映本人；收藏不影响计数；举报 3 人隐藏、作者仍可见；拉黑双向', async () => {
    const h = harness()
    const [a, b, c, d] = await Promise.all([h.newVisitor(), h.newVisitor(), h.newVisitor(), h.newVisitor()]).then((v) => v.map((x) => x.identity))
    const p = await (await h.raw('POST', '/api/posts', { identity: a!, body: { text: 'hello' } })).json()
    const like = async (who: typeof a, on: boolean) => (await h.raw('POST', `/api/posts/${p.id}/like`, { identity: who, body: { on } })).json()
    expect((await like(b, true)).likeCount).toBe(1)
    expect((await like(b, true)).likeCount).toBe(1)
    const vc = await like(c, true)
    expect(vc).toMatchObject({ likeCount: 2, liked: true })
    const fav = await (await h.raw('POST', `/api/posts/${p.id}/favorite`, { identity: d!, body: { on: true } })).json()
    expect(fav).toMatchObject({ likeCount: 2, liked: false, favorited: true })
    const marks = await (await h.raw('GET', '/api/me/marks/favorited', { identity: d! })).json()
    expect(marks.items.map((i: { post: { id: string } }) => i.post.id)).toEqual([p.id])
    for (const who of [b, c, d]) expect((await h.raw('POST', '/api/reports', { identity: who!, body: { targetType: 'post', targetId: p.id, reason: 'x' } })).status).toBe(201)
    expect((await h.raw('GET', `/api/posts/${p.id}`, { identity: a! })).status).toBe(200)
    const e = (await h.newVisitor()).identity
    expect((await h.raw('GET', `/api/posts/${p.id}`, { identity: e })).status).toBe(404)
    expect((await h.raw('POST', '/api/reports', { identity: a!, body: { targetType: 'post', targetId: p.id, reason: 'x' } })).status).toBe(403)
    const q = await (await h.raw('POST', '/api/posts', { identity: a!, body: { text: 'second' } })).json()
    await h.raw('POST', '/api/blocks', { identity: e, body: { targetVisitorId: a!.id } })
    expect((await h.raw('GET', `/api/posts/${q.id}`, { identity: e })).status).toBe(404)
    const list = await (await h.raw('POST', '/api/posts/list', { identity: a!, body: {} })).json()
    expect(list.items.map((x: { id: string }) => x.id)).toEqual([q.id, p.id].sort()) // 同一毫秒按 id 升序
  })
})
