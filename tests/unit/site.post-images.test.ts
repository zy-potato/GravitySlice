/**
 * 站点帖子图片（DATA §29.3）：上传检查、认领、读取、清理、额度。直接调 routes.mjs + 带帖子四表的假数据库。
 * 图片字节由 tests/support/post-images.ts 手写生成（不含真实照片）。
 */
import { describe, expect, it } from 'vitest'

import { stripJpegMetadata } from '@/app/plaza/compress'
import { EXIF_SEG, XMP_SEG, app1, imageHarness, jpeg, webp, webpChunk } from '../support/post-images'

const HOUR = 60 * 60 * 1000
const META = '图片里带有位置等信息，换一张再试'
const TYPE = '图片格式不支持，换一张再试'
const UNREADABLE = '图片读不出来，换一张再试'

type Who = { id: string; key: string }

async function setup(opts: Parameters<typeof imageHarness>[0] = {}) {
  const h = imageHarness(opts)
  const a = (await h.newVisitor()).identity
  const b = (await h.newVisitor()).identity
  const upload = (who: Who | null, bytes: Uint8Array, type: string | null = 'image/jpeg', extra: Record<string, string> = {}) =>
    h.raw('POST', '/api/post-images', { identity: who ?? undefined, rawBody: bytes as BodyInit, contentType: type, headers: extra })
  const post = (who: Who, body: unknown) => h.raw('POST', '/api/posts', { identity: who, body })
  const get = (ref: string) => h.raw('GET', ref, { origin: null })
  const idOf = (ref: string) => ref.split('/').pop()!
  const ok = async (who: Who, bytes: Uint8Array, type = 'image/jpeg') => {
    const res = await upload(who, bytes, type)
    expect(res.status).toBe(201)
    return (await res.json()) as { ref: string; width: number; height: number }
  }
  return { h, a, b, upload, post, get, idOf, ok }
}

const reasonOf = async (res: Response) => (await res.json()).error as { code: string; reason: string }

describe('上传：类型与宽高', () => {
  it('合法 JPEG / WebP：201，返回规范 ref 与服务端读出的宽高', async () => {
    const { a, upload } = await setup()
    const j = await upload(a, jpeg(1080, 1440))
    expect(j.status).toBe(201)
    expect(await j.json()).toMatchObject({ width: 1080, height: 1440, ref: expect.stringMatching(/^\/api\/post-images\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/) })
    const w = await upload(a, webp(800, 600), 'image/webp')
    expect(await w.json()).toMatchObject({ width: 800, height: 600 })
    // VP8X + ALPH（透明通道）是合法的
    expect((await upload(a, webp(640, 480, { vp8xFlags: 0x10, extra: [webpChunk('ALPH', [0, 1, 2])] }), 'image/webp')).status).toBe(201)
  })

  it('content-type 与文件头不符（JPEG 当 WebP、WebP 当 JPEG）：400「图片格式不支持」', async () => {
    const { a, upload } = await setup()
    for (const [bytes, type] of [[jpeg(10, 10), 'image/webp'], [webp(10, 10), 'image/jpeg']] as const) {
      const res = await upload(a, bytes, type)
      expect(res.status).toBe(400)
      expect(await reasonOf(res)).toEqual({ code: 'invalid_input', reason: TYPE })
    }
  })

  it('content-type 不在白名单（png、gif、json、缺失）：400', async () => {
    const { a, upload } = await setup()
    for (const type of ['image/png', 'image/gif', 'application/json', 'text/plain', null]) {
      const res = await upload(a, jpeg(10, 10), type)
      expect(res.status, String(type)).toBe(400)
      expect((await reasonOf(res)).code).toBe('invalid_input')
    }
    // 带参数的合法类型（大小写、charset 后缀）按白名单认
    expect((await upload(a, jpeg(10, 10), 'IMAGE/JPEG')).status).toBe(201)
  })

  it('文件头不是图片（随机字节、空体、PNG 头）：400', async () => {
    const { a, upload } = await setup()
    for (const bytes of [new Uint8Array(0), new Uint8Array(64).fill(7), new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0, 0, 0, 0, 0])]) {
      const res = await upload(a, bytes, 'image/jpeg')
      expect(res.status).toBe(400)
    }
    expect((await upload(a, new Uint8Array(64).fill(7), 'image/webp')).status).toBe(400)
  })

  it('宽高读不出（截断、没有 SOF、宽高为 0）→ 400「图片读不出来」', async () => {
    const { a, upload } = await setup()
    const full = jpeg(100, 100)
    const truncated = full.subarray(0, 24) // 只剩 SOI + APP0 的一部分
    const cases: Array<[Uint8Array, string]> = [
      [truncated, 'image/jpeg'],
      [new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), 'image/jpeg'], // 没有 SOF
      [jpeg(0, 100), 'image/jpeg'],
      [jpeg(100, 0), 'image/jpeg'],
      [new Uint8Array([...new TextEncoder().encode('RIFF'), 4, 0, 0, 0, ...new TextEncoder().encode('WEBP')]), 'image/webp'], // 没有图像块
    ]
    for (const [bytes, type] of cases) {
      const res = await upload(a, bytes, type)
      expect(res.status, `${type} ${bytes.length}`).toBe(400)
      expect((await reasonOf(res)).reason).toBe(UNREADABLE)
    }
  })

  it('宽高上限 4096：4096 通过，4097 拒收；任何一边都算', async () => {
    const { a, upload } = await setup()
    expect((await upload(a, jpeg(4096, 4096))).status).toBe(201)
    expect((await upload(a, jpeg(4097, 100))).status).toBe(400)
    expect((await upload(a, jpeg(100, 4097))).status).toBe(400)
    expect((await upload(a, webp(4097, 100), 'image/webp')).status).toBe(400)
  })

  it('动图 WebP（ANIM/ANMF、VP8X 动画位）：400「格式不支持」', async () => {
    const { a, upload } = await setup()
    for (const bytes of [
      webp(10, 10, { extra: [webpChunk('ANIM', [0, 0, 0, 0, 0, 0])] }),
      webp(10, 10, { vp8xFlags: 0x02, extra: [webpChunk('ANMF', [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])] }),
    ]) {
      const res = await upload(a, bytes, 'image/webp')
      expect(res.status).toBe(400)
      expect((await reasonOf(res)).reason).toBe(TYPE)
    }
  })
})

describe('上传：EXIF / XMP 元数据一律拒收', () => {
  it('JPEG：APP1 Exif、APP1 XMP、扩展 XMP、任意 APP1 → 400 位置信息', async () => {
    const { a, upload } = await setup()
    const extXmp = app1([...new TextEncoder().encode('http://ns.adobe.com/xmp/extension/'), 0, 1, 2, 3])
    const bare = app1([1, 2, 3, 4])
    for (const seg of [EXIF_SEG, XMP_SEG, extXmp, bare]) {
      const res = await upload(a, jpeg(100, 100, { extra: [seg] }))
      expect(res.status).toBe(400)
      expect(await reasonOf(res)).toEqual({ code: 'invalid_input', reason: META })
    }
  })

  it('JPEG：Exif 夹在 DQT 之后（不在紧跟 APP0 的位置）也拒收', async () => {
    const { a, upload } = await setup()
    const dqt = [0xff, 0xdb, 0, 5, 0, 1, 2]
    const res = await upload(a, jpeg(100, 100, { extra: [dqt, EXIF_SEG] }))
    expect(res.status).toBe(400)
    expect((await reasonOf(res)).reason).toBe(META)
  })

  it('JPEG：COM 注释、非 ICC 的 APP2（MPF）、APP13（IPTC）→ 拒收；ICC_PROFILE 的 APP2 放行', async () => {
    const { a, upload } = await setup()
    const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0))
    const seg = (marker: number, payload: number[]) => [0xff, marker, (payload.length + 2) >> 8, (payload.length + 2) & 255, ...payload]
    for (const extra of [seg(0xfe, ascii('gps')), seg(0xe2, ascii('MPF\0abcd')), seg(0xed, ascii('Photoshop 3.0\0'))]) {
      expect((await upload(a, jpeg(50, 50, { extra: [extra] }))).status).toBe(400)
    }
    expect((await upload(a, jpeg(50, 50, { extra: [seg(0xe2, [...ascii('ICC_PROFILE'), 0, 1, 1, 9, 9])] }))).status).toBe(201)
  })

  it('前端 stripJpegMetadata：清除 WebKit canvas 导出的 APP1 Exif 与 APP13 Photoshop 后通过服务端检查', async () => {
    const { a, upload } = await setup()
    const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0))
    const seg = (marker: number, payload: number[]) => [0xff, marker, (payload.length + 2) >> 8, (payload.length + 2) & 255, ...payload]
    const webkitLike = jpeg(120, 90, {
      extra: [EXIF_SEG, seg(0xed, ascii('Photoshop 3.0\x008BIM\x04\x04'))],
    })
    expect((await upload(a, webkitLike)).status).toBe(400)
    const cleaned = stripJpegMetadata(webkitLike)
    const res = await upload(a, cleaned)
    expect(res.status).toBe(201)
    expect(await res.json()).toMatchObject({ width: 120, height: 90 })
  })

  it('JPEG（A-1）：JFXX 缩略图 APP0、AVI1 等非 JFIF 的 APP0、JFIF 后夹带内容（段长对不上）→ 拒收；纯 JFIF 与带原始 RGB 缩略图的 JFIF 放行', async () => {
    const { a, upload } = await setup()
    const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0))
    const app0 = (payload: number[]) => [0xff, 0xe0, (payload.length + 2) >> 8, (payload.length + 2) & 255, ...payload]
    const jfif = (thumbW: number, thumbH: number, extra: number[] = []) =>
      app0([...ascii('JFIF'), 0, 1, 1, 0, 0, 1, 0, 1, thumbW, thumbH, ...extra])
    // JFXX：扩展缩略图，可以内嵌一张带 Exif 的 JPEG
    const jfxx = app0([...ascii('JFXX'), 0, 0x10, 0xff, 0xd8, 0xff, 0xe1, 0, 8, ...ascii('Exif'), 0, 0, 0xff, 0xd9])
    const avi1 = app0([...ascii('AVI1'), 0, 0, 0, 0, 0])
    const xmpAfterJfif = jfif(0, 0, ascii('<x:xmpmeta xmlns:x="adobe:ns:meta/"/>'))
    const wrongThumbLen = jfif(2, 2, [1, 2, 3]) // 声明 2×2 需要 12 字节，只给 3
    for (const seg of [jfxx, avi1, xmpAfterJfif, wrongThumbLen]) {
      const res = await upload(a, jpeg(100, 100, { extra: [seg] }))
      expect(res.status).toBe(400)
      expect((await reasonOf(res)).reason).toBe(META)
    }
    expect((await upload(a, jpeg(100, 100, { extra: [jfif(2, 1, [1, 2, 3, 4, 5, 6])] }))).status).toBe(201) // 2×1 RGB = 6 字节
    expect((await upload(a, jpeg(100, 100, { extra: [jfif(0, 0)] }))).status).toBe(201)
  })

  it('JPEG：EOI 之后的尾巴里追加 Exif / XMP → 拒收；全 0 填充放行', async () => {
    const { a, upload } = await setup()
    const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0))
    expect((await upload(a, jpeg(100, 100, { tail: [...ascii('Exif'), 0, 0, 1, 2] }))).status).toBe(400)
    expect((await upload(a, jpeg(100, 100, { tail: [...ascii('<x:xmpmeta xmlns:x="adobe:ns:meta/">')] }))).status).toBe(400)
    expect((await upload(a, jpeg(100, 100, { tail: [0, 0, 0, 0] }))).status).toBe(201)
  })

  it('WebP：EXIF 块、XMP 块、VP8X 标志位声明的 EXIF/XMP → 拒收', async () => {
    const { a, upload } = await setup()
    const cases = [
      webp(100, 100, { extra: [webpChunk('EXIF', [1, 2, 3, 4])] }),
      webp(100, 100, { extra: [webpChunk('XMP ', [1, 2, 3, 4])] }),
      webp(100, 100, { vp8xFlags: 0x08 }), // EXIF 位
      webp(100, 100, { vp8xFlags: 0x04 }), // XMP 位
      webp(100, 100, { vp8xFlags: 0x0c, extra: [webpChunk('EXIF', [1]), webpChunk('XMP ', [1])] }),
    ]
    for (const bytes of cases) {
      const res = await upload(a, bytes, 'image/webp')
      expect(res.status).toBe(400)
      expect((await reasonOf(res)).reason).toBe(META)
    }
  })

  it('WebP：位于文件尾部（图像块之后）的 EXIF / XMP 块，与 RIFF 之后追加的字节 → 拒收；尾部全 0 放行', async () => {
    const { a, upload } = await setup()
    const tailExif = webp(100, 100, { tail: [...new TextEncoder().encode('EXIF'), 4, 0, 0, 0, 1, 2, 3, 4] })
    const tailXmp = webp(100, 100, { tail: [...new TextEncoder().encode('XMP '), 4, 0, 0, 0, 1, 2, 3, 4] })
    for (const bytes of [tailExif, tailXmp]) {
      const res = await upload(a, bytes, 'image/webp')
      expect(res.status).toBe(400)
      expect((await reasonOf(res)).reason).toBe(META)
    }
    expect((await upload(a, webp(100, 100, { tail: [0, 0, 0, 0] }), 'image/webp')).status).toBe(201)
  })

  it('被拒的图片不留任何行（图片、分块表都为空）', async () => {
    const { h, a, upload } = await setup()
    await upload(a, jpeg(100, 100, { extra: [EXIF_SEG] }))
    await upload(a, jpeg(10, 10), 'image/webp')
    expect(h.fake.dump('post_images')).toEqual([])
    expect(h.fake.dump('post_image_chunks')).toEqual([])
  })
})

describe('上传：大小、身份、来源', () => {
  it('400KB 恰好通过；多 1 字节 → 413 payload_too_large（content-length 与流式计数都拦）', async () => {
    const { h, a, upload } = await setup()
    expect((await upload(a, jpeg(100, 100, { size: 400 * 1024 }))).status).toBe(201)
    const big = await upload(a, jpeg(100, 100, { size: 400 * 1024 + 1 }))
    expect(big.status).toBe(413)
    expect((await reasonOf(big)).code).toBe('payload_too_large')
    // 谎报小 content-length、实际体超限：流式读取同样拦下
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        const chunk = new Uint8Array(100 * 1024).fill(1)
        for (let i = 0; i < 5; i++) c.enqueue(chunk)
        c.close()
      },
    })
    const res = await h.raw('POST', '/api/post-images', { identity: a, rawBody: stream, contentType: 'image/jpeg' })
    expect(res.status).toBe(413)
    expect(h.fake.dump('post_images')).toHaveLength(1) // 只有第一张成功的
  })

  it('没有身份头 401；Origin 不同源 403；GET 以外的方法不通', async () => {
    const { h, a, upload } = await setup()
    expect((await upload(null, jpeg(10, 10))).status).toBe(401)
    const cross = await h.raw('POST', '/api/post-images', { identity: a, rawBody: jpeg(10, 10) as BodyInit, contentType: 'image/jpeg', origin: 'https://evil.test' })
    expect(cross.status).toBe(403)
    expect(h.fake.dump('post_images')).toEqual([])
  })

  it('传图每小时 60 张：第 61 张 429「传图太频繁了，稍后再试」，别人不受影响，过 1 小时恢复', async () => {
    const { h, a, b, upload } = await setup()
    const small = jpeg(10, 10, { size: 300 })
    for (let i = 0; i < 60; i++) expect((await upload(a, small)).status).toBe(201)
    const over = await upload(a, small)
    expect(over.status).toBe(429)
    expect(await reasonOf(over)).toEqual({ code: 'rate_limited', reason: '传图太频繁了，稍后再试' })
    expect((await upload(b, small)).status).toBe(201)
    h.advance(HOUR + 1000)
    expect((await upload(a, small)).status).toBe(201)
  })
})

describe('认领：发帖带图', () => {
  it('本人上传、已完成、未被用过的图可以用；宽高以服务端读出的为准；图片分多块', async () => {
    const { h, a, post, ok, idOf } = await setup({ imageChunkBytes: 1000 })
    const up = await ok(a, jpeg(300, 400, { size: 3500 }))
    expect(h.fake.dump('post_image_chunks').filter((c) => c.image_id === idOf(up.ref))).toHaveLength(4)
    const res = await post(a, { text: '带图', images: [{ ref: up.ref, width: 1, height: 1 }] })
    expect(res.status).toBe(201)
    const view = await res.json()
    expect(view.images).toEqual([{ ref: up.ref, width: 300, height: 400 }])
    expect(view.aspect).toBe('3:4')
    expect(h.fake.dump('post_images')[0]).toMatchObject({ status: 'attached', post_id: view.id })
  })

  it('非本人的图：400，图片仍可被本人使用，帖子没写入', async () => {
    const { h, a, b, post, ok } = await setup()
    const up = await ok(a, jpeg(100, 100))
    const res = await post(b, { text: 'x', images: [{ ref: up.ref, width: 1, height: 1 }] })
    expect(res.status).toBe(400)
    expect(h.fake.dump('posts')).toEqual([])
    expect(h.fake.dump('post_images')[0]!.status).toBe('ready')
    expect((await post(a, { text: 'x', images: [{ ref: up.ref, width: 1, height: 1 }] })).status).toBe(201)
  })

  it('未完成（pending，分块没写完）的图不能认领', async () => {
    const { h, a, post, upload } = await setup()
    // 第一块写入失败，清理也失败：留下一条 pending 行
    h.fake.failWhen({ table: 'post_image_chunks', op: 'insert' }, { status: 500 }, 1)
    h.fake.failWhen({ table: 'post_image_chunks', op: 'delete' }, { status: 500 }, 1)
    const res = await upload(a, jpeg(100, 100))
    expect(res.status).toBeGreaterThanOrEqual(500)
    const rows = h.fake.dump('post_images')
    expect(rows).toHaveLength(1)
    expect(rows[0]!.status).toBe('pending')
    const ref = `/api/post-images/${rows[0]!.id}`
    const claim = await post(a, { text: 'x', images: [{ ref, width: 10, height: 10 }] })
    expect(claim.status).toBe(400)
    expect(h.fake.dump('posts')).toEqual([])
    expect(h.fake.dump('post_images')[0]!.status).toBe('pending')
  })

  it('已被别的帖子用过的图（claimed / attached）不能再用；删掉原帖后图也没了', async () => {
    const { h, a, b, post, ok } = await setup()
    const up = await ok(a, jpeg(100, 100))
    const first = await (await post(a, { text: '一', images: [{ ref: up.ref, width: 1, height: 1 }] })).json()
    for (const who of [a, b]) {
      const again = await post(who, { text: '二', images: [{ ref: up.ref, width: 1, height: 1 }] })
      expect(again.status).toBe(400)
    }
    expect(h.fake.dump('posts')).toHaveLength(1)
    await h.raw('DELETE', `/api/posts/${first.id}`, { identity: a })
    expect((await post(a, { text: '三', images: [{ ref: up.ref, width: 1, height: 1 }] })).status).toBe(400)
  })

  it('同一帖子重复引用同一张图、不存在的 uuid、格式不对的引用、第三方与 data:/blob:/idb: 全部拒收', async () => {
    const { a, post, ok } = await setup()
    const up = await ok(a, jpeg(100, 100))
    const bad = [
      [{ ref: up.ref, width: 1, height: 1 }, { ref: up.ref, width: 1, height: 1 }],
      [{ ref: '/api/post-images/00000000-0000-4000-8000-000000000000', width: 1, height: 1 }],
      [{ ref: '/api/post-images/not-a-uuid', width: 1, height: 1 }],
      [{ ref: `${up.ref}/x`, width: 1, height: 1 }],
      [{ ref: `${up.ref.toUpperCase()}`, width: 1, height: 1 }],
      [{ ref: 'https://evil.test/a.jpg', width: 1, height: 1 }],
      [{ ref: `https://evil.test${up.ref}`, width: 1, height: 1 }],
      [{ ref: 'data:image/png;base64,AAAA', width: 1, height: 1 }],
      [{ ref: 'blob:https://gs.test/abc', width: 1, height: 1 }],
      [{ ref: 'idb:abc', width: 1, height: 1 }],
    ]
    for (const images of bad) {
      const res = await post(a, { text: 'x', images })
      expect(res.status, JSON.stringify(images)).toBe(400)
    }
    // 以上全部失败后，那张图仍然能被正常使用
    expect((await post(a, { text: 'x', images: [{ ref: up.ref, width: 1, height: 1 }] })).status).toBe(201)
  })

  it('站点帖不收内置演示图以外的本地引用，但收 /demo/plaza/ 演示图', async () => {
    const { post, a } = await setup()
    const res = await post(a, { text: 'x', images: [{ ref: '/demo/plaza/coffee-1.webp', width: 1080, height: 1080 }] })
    expect(res.status).toBe(201)
    expect((await res.json()).aspect).toBe('1:1')
  })
})

describe('清理：超过 1 小时的 pending / ready 图', () => {
  it('ready 但没被认领超过 1 小时：下一次上传时被清掉，之后不能认领；不足 1 小时的保留', async () => {
    const { h, a, post, upload, ok, idOf } = await setup()
    const stale = await ok(a, jpeg(10, 10))
    h.advance(30 * 60 * 1000)
    const fresh = await ok(a, jpeg(10, 10))
    h.advance(30 * 60 * 1000 + 1) // stale 已满 1 小时多 1 毫秒，fresh 只有 30 分钟
    await upload(a, jpeg(10, 10))
    const ids = h.fake.dump('post_images').map((r) => r.id)
    expect(ids).not.toContain(idOf(stale.ref))
    expect(ids).toContain(idOf(fresh.ref))
    expect(h.fake.dump('post_image_chunks').some((c) => c.image_id === idOf(stale.ref))).toBe(false)
    const staleRes = await post(a, { text: 'x', images: [{ ref: stale.ref, width: 1, height: 1 }] })
    expect(staleRes.status).toBe(400)
    expect(await reasonOf(staleRes)).toEqual({ code: 'invalid_input', field: 'images', reason: '图片已过期，请重新添加' })
    expect((await post(a, { text: 'x', images: [{ ref: fresh.ref, width: 1, height: 1 }] })).status).toBe(201)
  })

  it('发帖时也顺手清理；卡在 pending 的图 1 小时后被删；已挂帖子的图不受影响', async () => {
    const { h, a, b, post, upload, ok, idOf } = await setup()
    const kept = await ok(a, jpeg(10, 10))
    await post(a, { text: '带图', images: [{ ref: kept.ref, width: 1, height: 1 }] })
    h.fake.failWhen({ table: 'post_image_chunks', op: 'insert' }, { status: 500 }, 1)
    h.fake.failWhen({ table: 'post_image_chunks', op: 'delete' }, { status: 500 }, 1) // 上传失败后的清理也失败一次，留下 pending
    await upload(b, jpeg(10, 10))
    const stuck = h.fake.dump('post_images').find((r) => r.status === 'pending')!
    expect(stuck).toBeDefined()
    h.advance(HOUR + 1)
    await post(b, { text: '触发清理' })
    const left = h.fake.dump('post_images').map((r) => r.id)
    expect(left).not.toContain(stuck.id)
    expect(left).toContain(idOf(kept.ref))
  })
})

describe('读取 GET /api/post-images/:id', () => {
  it('未挂帖子（ready）、不存在、格式不对：一律 404，文案相同，不需要身份头', async () => {
    const { a, ok, get } = await setup()
    const up = await ok(a, jpeg(10, 10))
    const bodies: unknown[] = []
    for (const ref of [up.ref, '/api/post-images/00000000-0000-4000-8000-000000000000', '/api/post-images/not-a-uuid']) {
      const res = await get(ref)
      expect(res.status, ref).toBe(404)
      bodies.push(await res.json())
    }
    expect(new Set(bodies.map((b) => JSON.stringify(b))).size).toBe(1)
  })

  it('挂到帖子后 200：字节一致、content-type、cache-control immutable、nosniff；WebP 也一样', async () => {
    const { a, post, ok, get } = await setup({ imageChunkBytes: 700 })
    const jBytes = jpeg(120, 90, { size: 2000 })
    const wBytes = webp(120, 90, { size: 1500 })
    const j = await ok(a, jBytes)
    const w = await ok(a, wBytes, 'image/webp')
    await post(a, { text: '图', images: [{ ref: j.ref, width: 1, height: 1 }, { ref: w.ref, width: 1, height: 1 }] })
    const rj = await get(j.ref)
    expect(rj.status).toBe(200)
    expect(rj.headers.get('content-type')).toBe('image/jpeg')
    expect(rj.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')
    expect(rj.headers.get('x-content-type-options')).toBe('nosniff')
    expect(new Uint8Array(await rj.arrayBuffer())).toEqual(jBytes)
    const rw = await get(w.ref)
    expect(rw.headers.get('content-type')).toBe('image/webp')
    expect(rw.headers.get('x-content-type-options')).toBe('nosniff')
    expect(new Uint8Array(await rw.arrayBuffer())).toEqual(wBytes)
  })

  it('带 Qoder 网关前缀 /functions/v1/app 也能读；读图不带 Origin、不带身份头', async () => {
    const { a, post, ok, get } = await setup()
    const up = await ok(a, jpeg(10, 10))
    await post(a, { text: 'x', images: [{ ref: up.ref, width: 1, height: 1 }] })
    expect((await get(`/functions/v1/app${up.ref}`)).status).toBe(200)
  })

  it('分块缺失 / 序号错 → 404，不吐半张图', async () => {
    const { h, a, post, ok, get, idOf } = await setup({ imageChunkBytes: 500 })
    const up = await ok(a, jpeg(10, 10, { size: 1800 }))
    await post(a, { text: 'x', images: [{ ref: up.ref, width: 1, height: 1 }] })
    expect((await get(up.ref)).status).toBe(200)
    // 破坏：直接通过假库客户端删掉一块
    const db = h.fake.client as { from: (t: string) => { delete: () => { eq: (c: string, v: unknown) => { eq: (c: string, v: unknown) => Promise<unknown> } } } }
    await db.from('app.post_image_chunks').delete().eq('image_id', idOf(up.ref)).eq('seq', 1)
    expect((await get(up.ref)).status).toBe(404)
  })

  it('举报隐藏（3 人）的帖子，图片仍可按 id 读到（DATA §29.3 登记项）', async () => {
    const { h, a, post, ok, get } = await setup()
    const up = await ok(a, jpeg(10, 10))
    const p = await (await post(a, { text: 'x', images: [{ ref: up.ref, width: 1, height: 1 }] })).json()
    for (let i = 0; i < 3; i++) {
      const r = (await h.newVisitor()).identity
      await h.raw('POST', '/api/reports', { identity: r, body: { targetType: 'post', targetId: p.id, reason: 'x' } })
    }
    expect((await get(up.ref)).status).toBe(200)
  })
})

describe('删帖连带删图与分块', () => {
  it('删帖后图片 404，post_images 与 post_image_chunks 里没有它的行；别人的帖子与图片不受影响', async () => {
    const { h, a, b, post, ok, get, idOf } = await setup({ imageChunkBytes: 500 })
    const mine = await ok(a, jpeg(10, 10, { size: 1800 }))
    const other = await ok(b, jpeg(10, 10, { size: 1800 }))
    const pa = await (await post(a, { text: 'a', images: [{ ref: mine.ref, width: 1, height: 1 }] })).json()
    await post(b, { text: 'b', images: [{ ref: other.ref, width: 1, height: 1 }] })
    expect(h.fake.dump('post_image_chunks').filter((c) => c.image_id === idOf(mine.ref))).toHaveLength(4)
    expect((await h.raw('DELETE', `/api/posts/${pa.id}`, { identity: b })).status).toBe(404) // 别人删不了
    expect((await h.raw('DELETE', `/api/posts/${pa.id}`, { identity: a })).status).toBe(204)
    expect((await get(mine.ref)).status).toBe(404)
    expect(h.fake.dump('post_images').map((r) => r.id)).toEqual([idOf(other.ref)])
    expect(h.fake.dump('post_image_chunks').every((c) => c.image_id === idOf(other.ref))).toBe(true)
    expect((await get(other.ref)).status).toBe(200)
  })
})

describe('额度', () => {
  it('每日 5 帖（含纯文字）：第 6 帖 429「今天发得够多了，明天再来」；删帖不退；北京时间次日 0 点恢复；别人不受影响', async () => {
    const { h, a, b, post } = await setup()
    const ids: string[] = []
    for (let i = 0; i < 5; i++) ids.push((await (await post(a, { text: `p${i}` })).json()).id)
    const sixth = await post(a, { text: 'p6' })
    expect(sixth.status).toBe(429)
    expect(await reasonOf(sixth)).toEqual({ code: 'rate_limited', reason: '今天发得够多了，明天再来' })
    await h.raw('DELETE', `/api/posts/${ids[0]}`, { identity: a })
    expect((await post(a, { text: 'p7' })).status).toBe(429)
    expect((await post(b, { text: 'b' })).status).toBe(201)
    h.advance(12 * HOUR) // 起点北京 12:00 → 次日 0:00
    expect((await post(a, { text: 'next day' })).status).toBe(201)
  })

  it('每日额度按北京自然日，不是滚动 24 小时：23:59 发 5 帖，00:01 又能发', async () => {
    const { h, a, post } = await setup({ startMs: Date.UTC(2026, 10, 21, 15, 50, 0) }) // 北京 23:50
    for (let i = 0; i < 5; i++) expect((await post(a, { text: `p${i}` })).status).toBe(201)
    expect((await post(a, { text: 'x' })).status).toBe(429)
    h.advance(11 * 60 * 1000) // 北京 00:01
    expect((await post(a, { text: 'after midnight' })).status).toBe(201)
  })

  it('被拒的发帖（敏感词、图片归属不对）不占每日额度', async () => {
    const { a, b, post, ok } = await setup()
    const foreign = await ok(b, jpeg(10, 10))
    for (let i = 0; i < 6; i++) {
      expect((await post(a, { text: '赌博' })).status).toBe(400)
      expect((await post(a, { text: 'x', images: [{ ref: foreign.ref, width: 1, height: 1 }] })).status).toBe(400)
    }
    for (let i = 0; i < 5; i++) expect((await post(a, { text: `p${i}` })).status).toBe(201)
  })

  it('全站图片字节软上限：满了上传 503 unavailable「图片空间已满，先发纯文字吧」；纯文字帖不受影响；最多超出一张', async () => {
    const { h, a, b, upload, post } = await setup({ imageTotalLimit: 5000 })
    expect((await upload(a, jpeg(10, 10, { size: 3000 }))).status).toBe(201)
    expect((await upload(a, jpeg(10, 10, { size: 3000 }))).status).toBe(201) // 此前总量 3000 < 5000，放行，总量 6000
    const full = await upload(b, jpeg(10, 10, { size: 100 }))
    expect(full.status).toBe(503)
    expect(await reasonOf(full)).toEqual({ code: 'unavailable', reason: '图片空间已满，先发纯文字吧' })
    expect(h.fake.dump('post_images')).toHaveLength(2) // 被拒的那行已删
    expect((await post(b, { text: '只发文字' })).status).toBe(201)
  })

  it('删帖腾出空间后可以再传', async () => {
    const { a, upload, post, ok, h } = await setup({ imageTotalLimit: 4000 })
    const up = await ok(a, jpeg(10, 10, { size: 3000 }))
    await ok(a, jpeg(10, 10, { size: 3000 }))
    expect((await upload(a, jpeg(10, 10, { size: 100 }))).status).toBe(503)
    const p = await (await post(a, { text: 'x', images: [{ ref: up.ref, width: 1, height: 1 }] })).json()
    await h.raw('DELETE', `/api/posts/${p.id}`, { identity: a })
    // 还剩一张 3000 < 4000：放行
    expect((await upload(a, jpeg(10, 10, { size: 100 }))).status).toBe(201)
  })
})
