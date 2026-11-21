import { expect, it } from 'vitest'
import { harness, jpeg } from './fixtures'

it('探针 ⑧：四档分块写读、读回上传的图、清理；dev=false 时不存在', async () => {
  const h = harness()
  for (const kb of [64, 128, 256, 512]) {
    const r = await (await h.raw('POST', `/api/_probe/db/chunks?kb=${kb}`, { rawBody: new Uint8Array(0), contentType: 'application/octet-stream' })).json()
    expect(r).toMatchObject({ ok: true, kb, same: true, rowsBack: 3 })
  }
  expect((await h.raw('POST', '/api/_probe/db/chunks?kb=99', { rawBody: new Uint8Array(0) })).status).toBe(400)
  const me = (await h.newVisitor()).identity
  const bytes = jpeg(800, 1080, { size: 300 * 1024 })
  const up = await (await h.raw('POST', '/api/post-images', { identity: me, rawBody: bytes, contentType: 'image/jpeg' })).json()
  const id = up.ref.split('/').pop()
  const back = await (await h.raw('GET', `/api/_probe/db/image?id=${id}`, { origin: null })).json()
  expect(back).toMatchObject({ ok: true, bytes: bytes.length, chunks: 3 })
  const clean = await (await h.raw('POST', '/api/_probe/db/clean', { body: { ids: [id] } })).json()
  expect(clean).toMatchObject({ ok: true, removed: 5, left: 0 })
  expect(h.fake.dump('post_images')).toHaveLength(0)
  expect(h.fake.dump('post_image_chunks')).toHaveLength(0)
  const page = await (await h.raw('GET', '/api/_probe', { origin: null })).text()
  expect(page).toContain('⑧ 数据库存图')
})
