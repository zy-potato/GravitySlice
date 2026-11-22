/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * 线上 3 处 500 紧急修复回归单测（2026-11-22）：
 * 1. Qoder 平台单次查询行数上限 1000（fake-site-db 的 MAX_QUERY_ROWS 守卫开启）下：
 *    POST /api/posts/list（latest/hot/slice/cityId/命中 0 行）与 GET /api/me/marks/{liked,favorited} 全 200；
 * 2. 访客 >1000 条标记（1005 条）时 marksOfVisitor 分页拉取生效，不触发 500，且第 2 页标记正确反映在列表视图中；
 * 3. POST /api/post-images 上传极简合法 JPEG（ffd8 ffc0 ... ffda ... ffd9，无 APP0/EXIF）与 WebP 均 201，
 *    可发帖并原样读回；即使库内已有 >1000 条图片记录仍 201；带 EXIF 的 JPEG 仍 400。
 */
import { describe, expect, it } from 'vitest'

import { MAX_QUERY_ROWS } from '../support/fake-site-db'
import { EXIF_SEG, imageHarness, jpeg, webp } from '../support/post-images'

const COORD_RE = /"(?:lat|lng|latitude|longitude|latGrid|lngGrid|lat_grid|lng_grid)"\s*:/

/** 极简合法 JPEG：SOI(ffd8) → SOF0(ffc0) → SOS(ffda) → 熵数据 → EOI(ffd9)，无 APP0、无 EXIF */
function minimalJpeg(w: number, h: number): Uint8Array {
  return new Uint8Array([
    0xff, 0xd8,
    0xff, 0xc0, 0x00, 0x0b, 0x08, (h >> 8) & 0xff, h & 0xff, (w >> 8) & 0xff, w & 0xff, 0x01, 0x01, 0x11, 0x00,
    0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00,
    0x12, 0x34, 0x56,
    0xff, 0xd9,
  ])
}

/** 极简无 APP0 但带 APP1 EXIF 的 JPEG */
function minimalJpegWithExif(w: number, h: number): Uint8Array {
  return new Uint8Array([
    0xff, 0xd8,
    ...EXIF_SEG,
    0xff, 0xc0, 0x00, 0x0b, 0x08, (h >> 8) & 0xff, h & 0xff, (w >> 8) & 0xff, w & 0xff, 0x01, 0x01, 0x11, 0x00,
    0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00,
    0x12, 0x34, 0x56,
    0xff, 0xd9,
  ])
}

describe('线上 500 紧急修复回归（强制 1000 行上限守卫）', () => {
  it('POST /api/posts/list（latest/hot/slice/cityId/0 行过滤）与 GET /api/me/marks/{liked,favorited} 全 200 且无坐标泄露', async () => {
    const h = imageHarness()
    const a = (await h.newVisitor()).identity
    const b = (await h.newVisitor()).identity

    // 确认假库守卫已生效
    const guardCheck = await (h.fake.client as any).from('post_marks').select('post_id').limit(MAX_QUERY_ROWS + 1)
    expect(guardCheck.error?.code).toBe('PGRST_LIMIT')

    const p1Res = await h.raw('POST', '/api/posts', {
      identity: a,
      body: { text: '上海咖啡测试帖', slice: 'coffee', cityId: 'sh' },
    })
    expect(p1Res.status).toBe(201)
    const p1 = await p1Res.json()

    h.advance(1000)
    const p2Res = await h.raw('POST', '/api/posts', {
      identity: a,
      body: { text: '北京饭搭子测试帖', slice: 'meal', cityId: 'bj' },
    })
    expect(p2Res.status).toBe(201)
    const p2 = await p2Res.json()

    expect((await h.raw('POST', `/api/posts/${p1.id}/like`, { identity: b, body: { on: true } })).status).toBe(200)
    expect((await h.raw('POST', `/api/posts/${p2.id}/favorite`, { identity: b, body: { on: true } })).status).toBe(200)

    const queries: Array<[string, Record<string, unknown>, number]> = [
      ['latest 默认', { sort: 'latest' }, 2],
      ['hot 排序', { sort: 'hot' }, 2],
      ['slice 过滤', { slice: 'coffee' }, 1],
      ['cityId 过滤', { cityId: 'sh' }, 1],
      ['组合过滤', { cityId: 'sh', slice: 'coffee', sort: 'hot' }, 1],
      ['命中 0 行（cityId: nope）', { cityId: 'nope' }, 0],
    ]
    for (const [label, body, expectedCount] of queries) {
      const res = await h.raw('POST', '/api/posts/list', { identity: b, body })
      expect(res.status, label).toBe(200)
      const rawText = await res.text()
      expect(rawText, `${label} 不含坐标键`).not.toMatch(COORD_RE)
      const data = JSON.parse(rawText)
      expect(data.items, label).toHaveLength(expectedCount)
    }

    const likedRes = await h.raw('GET', '/api/me/marks/liked', { identity: b })
    expect(likedRes.status).toBe(200)
    const likedText = await likedRes.text()
    expect(likedText).not.toMatch(COORD_RE)
    expect(JSON.parse(likedText).items.map((x: any) => x.post.id)).toEqual([p1.id])

    const favRes = await h.raw('GET', '/api/me/marks/favorited', { identity: b })
    expect(favRes.status).toBe(200)
    const favText = await favRes.text()
    expect(favText).not.toMatch(COORD_RE)
    expect(JSON.parse(favText).items.map((x: any) => x.post.id)).toEqual([p2.id])
  })

  it('访客拥有 1005 条标记时 marksOfVisitor 分页拉取全部生效且不触发 500', async () => {
    const h = imageHarness()
    const author = (await h.newVisitor()).identity
    const viewer = (await h.newVisitor()).identity

    const newestRes = await h.raw('POST', '/api/posts', {
      identity: author,
      body: { text: '落入第 1 页标记的帖子', slice: 'coffee', cityId: 'sh' },
    })
    expect(newestRes.status).toBe(201)
    const newestPost = await newestRes.json()
    h.advance(1000)
    const oldestRes = await h.raw('POST', '/api/posts', {
      identity: author,
      body: { text: '落入第 2 页标记的帖子', slice: 'coffee', cityId: 'sh' },
    })
    expect(oldestRes.status).toBe(201)
    const oldestPost = await oldestRes.json()

    // 构造 1005 条 post_marks：第 1 条对应 newestPost（liked），第 1005 条对应 oldestPost（favorited）
    const baseMs = h.now()
    const markRows = [
      { post_id: newestPost.id, visitor_id: viewer.id, kind: 'liked', created_at: new Date(baseMs + 5_000_000).toISOString() },
      ...Array.from({ length: 1003 }, (_, i) => ({
        post_id: crypto.randomUUID(),
        visitor_id: viewer.id,
        kind: i % 2 === 0 ? 'liked' : 'favorited',
        created_at: new Date(baseMs + (4_000_000 - i * 1000)).toISOString(),
      })),
      { post_id: oldestPost.id, visitor_id: viewer.id, kind: 'favorited', created_at: new Date(baseMs + 1000).toISOString() },
    ]
    const ins = await (h.fake.client as any).from('post_marks').insert(markRows)
    expect(ins.error).toBeNull()
    expect(h.fake.dump('post_marks')).toHaveLength(1005)

    const callsBefore = h.fake.calls.filter((c) => c.table === 'post_marks' && c.op === 'select').length
    const listRes = await h.raw('POST', '/api/posts/list', { identity: viewer, body: { sort: 'latest' } })
    expect(listRes.status).toBe(200)
    const { items } = await listRes.json()
    const markSelects = h.fake.calls.filter((c) => c.table === 'post_marks' && c.op === 'select').length - callsBefore
    expect(markSelects).toBe(2) // range(0, 999) + range(1000, 1999)

    const byId = new Map<string, any>(items.map((p: any) => [p.id, p]))
    expect(byId.get(newestPost.id)?.liked).toBe(true)
    expect(byId.get(oldestPost.id)?.favorited).toBe(true)

    // GET /api/me/marks/liked 与 favorited 同样不触发 500
    const likedRes = await h.raw('GET', '/api/me/marks/liked', { identity: viewer })
    expect(likedRes.status).toBe(200)
    expect((await likedRes.json()).items.map((x: any) => x.post.id)).toContain(newestPost.id)

    const favRes = await h.raw('GET', '/api/me/marks/favorited', { identity: viewer })
    expect(favRes.status).toBe(200)
  })

  it('POST /api/post-images：极简合法 JPEG（无 APP0/EXIF）与 WebP 在 1000 行上限守卫下均 201，发帖并原样读回；带 EXIF 仍 400', async () => {
    const h = imageHarness()
    const u = (await h.newVisitor()).identity

    // 预填 1005 条历史图片元数据，验证 imageByteRows 分页不超过 1000 行上限（IMAGE_SCAN_PAGE + 1 = 1000）
    const seedTime = new Date(h.now() - 5 * 60_000).toISOString()
    const dummyImages = Array.from({ length: 1005 }, () => ({
      id: crypto.randomUUID(),
      uploader_id: u.id,
      content_type: 'image/jpeg',
      width: 10,
      height: 10,
      bytes: 100,
      chunk_bytes: 128 * 1024,
      chunk_count: 1,
      status: 'attached',
      post_id: crypto.randomUUID(),
      created_at: seedTime,
      claimed_at: seedTime,
    }))
    const seedRes = await (h.fake.client as any).from('post_images').insert(dummyImages)
    expect(seedRes.error).toBeNull()

    const minJpeg = minimalJpeg(640, 480)
    expect([...minJpeg.subarray(0, 4)]).toEqual([0xff, 0xd8, 0xff, 0xc0])
    expect([...minJpeg.subarray(minJpeg.length - 2)]).toEqual([0xff, 0xd9])

    const jRes = await h.raw('POST', '/api/post-images', {
      identity: u,
      rawBody: minJpeg as BodyInit,
      contentType: 'image/jpeg',
    })
    expect(jRes.status).toBe(201)
    const jMeta = await jRes.json()
    expect(jMeta).toMatchObject({ width: 640, height: 480 })

    const webpBytes = webp(320, 240)
    const wRes = await h.raw('POST', '/api/post-images', {
      identity: u,
      rawBody: webpBytes as BodyInit,
      contentType: 'image/webp',
    })
    expect(wRes.status).toBe(201)
    const wMeta = await wRes.json()
    expect(wMeta).toMatchObject({ width: 320, height: 240 })

    // 正常发帖认领两张图
    const postRes = await h.raw('POST', '/api/posts', {
      identity: u,
      body: {
        text: '极简 JPEG 与 WebP 发帖验证',
        images: [jMeta, wMeta],
      },
    })
    expect(postRes.status).toBe(201)

    // 不带身份头读回图片，字节与类型完全一致
    const readJ = await h.raw('GET', jMeta.ref, { origin: null })
    expect(readJ.status).toBe(200)
    expect(readJ.headers.get('content-type')).toBe('image/jpeg')
    expect(new Uint8Array(await readJ.arrayBuffer())).toEqual(minJpeg)

    const readW = await h.raw('GET', wMeta.ref, { origin: null })
    expect(readW.status).toBe(200)
    expect(readW.headers.get('content-type')).toBe('image/webp')
    expect(new Uint8Array(await readW.arrayBuffer())).toEqual(webpBytes)

    // 带 EXIF 的 JPEG（含无 APP0 与标准 JFIF 两种）一律 400
    for (const badBytes of [minimalJpegWithExif(100, 100), jpeg(100, 100, { extra: [EXIF_SEG] })]) {
      const badRes = await h.raw('POST', '/api/post-images', {
        identity: u,
        rawBody: badBytes as BodyInit,
        contentType: 'image/jpeg',
      })
      expect(badRes.status).toBe(400)
      expect((await badRes.json()).error).toEqual({
        code: 'invalid_input',
        reason: '图片里带有位置等信息，换一张再试',
      })
    }
  })
})
