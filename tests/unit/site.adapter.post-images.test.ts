/**
 * 站点适配器的图片地址口径（DATA §29.5，2026-11-22）：界面拿到的 ref（站点帖视图与上传器返回值）是
 * `${baseUrl}/post-images/<uuid>`；发帖时规范形式 `/api/post-images/<uuid>` 与显示形式都认。
 * 分别用缺省 baseUrl（'/api'）与 Qoder 网关形式（'/functions/v1/app/api'）。
 */
import { describe, expect, it } from 'vitest'

import { createLocalApi } from '@/data/api'
import { createSiteApi, createSitePostImageUploader } from '@/data/site'
import { createMemoryStore } from '@/data/store'
import { imageHarness, jpeg } from '../support/post-images'
import { handlerFetch } from '../support/site-impl'

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'

function setup(baseUrl?: string) {
  const h = imageHarness()
  const store = createMemoryStore({ now: h.now })
  let current: string | null = null
  const opts = { getKey: (id: string) => h.identities.get(id)?.key ?? null, fetch: handlerFetch(h.handler), baseUrl }
  const api = createSiteApi({ ...opts, getVisitorId: () => current, demo: createLocalApi(store) })
  const upload = createSitePostImageUploader(opts)
  const mk = async () => {
    const identity = h.newIdentity()
    h.identities.set(identity.id, identity)
    current = identity.id
    return (await api.ensureVisitor({ id: identity.id, ageConfirmedAt: new Date(h.now()).toISOString() })).id
  }
  const prefix = baseUrl ?? '/api'
  return { h, api, upload, mk, prefix }
}

for (const baseUrl of [undefined, '/functions/v1/app/api']) {
  describe(`图片 ref 显示形式（baseUrl = ${baseUrl ?? '缺省 /api'}）`, () => {
    it('上传器与站点帖视图（createPost、getPost、listPosts、listMarkedPosts）的 ref 都是 `${baseUrl}/post-images/<uuid>`；图片读得到', async () => {
      const { h, api, upload, mk, prefix } = setup(baseUrl)
      const me = await mk()
      const img = await upload(me, jpeg(640, 480), 'image/jpeg')
      expect(img.ref).toMatch(new RegExp(`^${prefix}/post-images/${UUID}$`))
      const post = await api.createPost(me, { text: '图', images: [img] })
      expect(post.images[0]!.ref).toBe(img.ref)
      expect(post.images[0]).toMatchObject({ width: 640, height: 480 })
      expect((await api.getPost(me, post.id))!.images[0]!.ref).toBe(img.ref)
      expect((await api.listPosts(me)).items.find((p) => p.id === post.id)!.images[0]!.ref).toBe(img.ref)
      await api.setPostFavorite(me, post.id, true)
      expect((await api.listMarkedPosts(me, 'favorited'))[0]!.images[0]!.ref).toBe(img.ref)
      // 显示地址可直接读（Qoder 网关只转发 /functions/v1/app/*，缺省 /api 形式在本地线束里同样可读）
      const path = img.ref.startsWith('/functions') ? img.ref : `/functions/v1/app${img.ref}`
      expect((await h.raw('GET', path, { origin: null })).status).toBe(200)
    })

    it('发帖时规范形式 /api/post-images/<uuid> 与显示形式都认；库里存的是规范形式', async () => {
      const { h, api, upload, mk } = setup(baseUrl)
      const me = await mk()
      const a = await upload(me, jpeg(100, 100), 'image/jpeg')
      const b = await upload(me, jpeg(100, 100), 'image/jpeg')
      const id = (ref: string) => ref.split('/').pop()!
      const canonical = (ref: string) => `/api/post-images/${id(ref)}`
      const p1 = await api.createPost(me, { text: '规范', images: [{ ...a, ref: canonical(a.ref) }] })
      const p2 = await api.createPost(me, { text: '显示', images: [b] })
      expect(p1.images[0]!.ref).toBe(a.ref)
      expect(p2.images[0]!.ref).toBe(b.ref)
      for (const row of h.fake.dump('posts')) {
        for (const image of row.images as Array<{ ref: string }>) expect(image.ref).toMatch(new RegExp(`^/api/post-images/${UUID}$`))
      }
    })

    it('视图里除图片 ref 外不出现 baseUrl 以外的地址；站点帖之外的 ref（演示图）原样不变', async () => {
      const { api, mk } = setup(baseUrl)
      const me = await mk()
      const p = await api.createPost(me, { text: '演示图', images: [{ ref: '/demo/plaza/coffee-1.webp', width: 960, height: 1280 }] })
      expect(p.images[0]!.ref).toBe('/demo/plaza/coffee-1.webp')
    })
  })
}
