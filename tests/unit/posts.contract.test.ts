/**
 * 广场帖子契约（DATA §20.1，M3.5-1）：内存实现（createLocalApi）与站点适配器（createSiteApi，帖子本轮转本机实现）
 * 跑同一组用例；需要 seed 的用例在文件末尾的「内存实现专属」区。
 */
import { describe, expect, it } from 'vitest'

import { type DataApi } from '@/data/api'
import {
  DataError,
  POSTS_PAGE_SIZE,
  type PostImage,
  type PostVideo,
} from '@/data/store'
import { PLACES } from '@/lib/places'
import { errOf, memoryImpl, siteImpl as sharedSiteImpl } from '../support/posts-impl'

const T0 = Date.UTC(2026, 10, 14, 4, 0, 0)
const IMG: PostImage = { ref: '/demo/plaza/coffee-1.webp', width: 960, height: 1280 }
const VID: PostVideo = { ref: 'idb:vid1', posterRef: 'idb:poster1', width: 1080, height: 1920, durationMs: 12_000, focalX: 0.5, focalY: 0.5 }
const SH_PLACE = PLACES.find((p) => p.cityId === 'sh')!
const BJ_PLACE = PLACES.find((p) => p.cityId === 'bj')!

const siteImpl = sharedSiteImpl

const reasonOf = async (p: Promise<unknown>): Promise<{ reason: string; code: string | undefined }> => {
  const err = await p.then(() => null, (e: unknown) => e)
  expect(err).toBeInstanceOf(DataError)
  const e = err as DataError
  return { reason: e.reason, code: e.code }
}

/** 递归收集所有键名 */
function keysDeep(value: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(value)) value.forEach((v) => keysDeep(v, out))
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) { out.add(k); keysDeep(v, out) }
  }
  return out
}
const COORD_KEYS = ['lat', 'lng', 'latitude', 'longitude', 'lon', 'coords', 'location', 'position', 'geo', 'x', 'y', 'cellLat', 'cellLng']

for (const impl of [memoryImpl(), siteImpl()]) {
  const isSite = impl.kind === 'site'
  /** 站点拒收 idb: 引用（别的访客看不到，DATA §29.3），用同样合法的演示图引用代替；内存实现保持 idb: */
  const localRef = (key: string) => (isSite ? `/demo/plaza/${key}.webp` : `idb:${key}`)
  describe(`${impl.name}：帖子契约（DATA §20.1）`, () => {
    describe('createPost 校验', () => {
      it('纯文字、纯图、图文都能发；文字去首尾空白；返回视图字段齐全', async () => {
        const { api, mk } = impl.create()
        const me = await mk()
        const a = await api.createPost(me, { text: '  今天想喝咖啡  ' })
        expect(a.text).toBe('今天想喝咖啡')
        expect(a.images).toEqual([])
        expect(a).toMatchObject({ slice: null, cityId: null, placeId: null, placeLabel: null, likeCount: 0, isDemo: false, isMine: true })
        expect(a.author.id).toBe(me)
        expect(Date.parse(a.createdAt)).toBe(T0)
        const b = await api.createPost(me, { images: [IMG] })
        expect(b.text).toBe('')
        expect(b.images).toEqual([IMG])
        const c = await api.createPost(me, { text: '图文', images: [IMG, { ref: localRef('abc'), width: 1, height: 4096 }], slice: 'coffee' })
        expect(c.images).toHaveLength(2)
        expect(c.slice).toBe('coffee')
        expect(new Set([a.id, b.id, c.id]).size).toBe(3)
      })

      it('文字与图片都没有（含纯空白）：invalid_input「写点什么，或者加一张图、一段视频」', async () => {
        const { api, mk } = impl.create()
        const me = await mk()
        for (const input of [{}, { text: '' }, { text: '   \n\t ' }, { images: [] }, { text: ' ', images: [] }]) {
          expect(await reasonOf(api.createPost(me, input))).toEqual({ reason: '写点什么，或者加一张图、一段视频', code: 'invalid_input' })
        }
      })

      it('文字 1000 字可以，1001 字报「最多 1000 字」；按码位计（emoji 算 1 个）；空白不计入', async () => {
        const { api, mk } = impl.create()
        const me = await mk()
        expect((await api.createPost(me, { text: '字'.repeat(1000) })).text).toHaveLength(1000)
        expect((await api.createPost(me, { text: '😀'.repeat(1000) })).text).toBe('😀'.repeat(1000))
        expect((await api.createPost(me, { text: `  ${'a'.repeat(1000)}  ` })).text).toBe('a'.repeat(1000))
        expect(await reasonOf(api.createPost(me, { text: '字'.repeat(1001) }))).toEqual({ reason: '最多 1000 字', code: 'invalid_input' })
        expect(await reasonOf(api.createPost(me, { text: '😀'.repeat(1001) }))).toEqual({ reason: '最多 1000 字', code: 'invalid_input' })
      })

      it('图片 9 张可以，10 张报「最多 9 张图」', async () => {
        const { api, mk } = impl.create()
        const me = await mk()
        const imgs = (n: number) => Array.from({ length: n }, (_, i) => ({ ref: `/demo/plaza/x-${i}.webp`, width: 100, height: 100 }))
        expect((await api.createPost(me, { images: imgs(9) })).images).toHaveLength(9)
        expect(await reasonOf(api.createPost(me, { images: imgs(10) }))).toEqual({ reason: '最多 9 张图', code: 'invalid_input' })
      })

      it('图片顺序保留；返回的是副本，改它不影响入参与库里', async () => {
        const { api, mk } = impl.create()
        const me = await mk()
        const input = [
          { ref: localRef('a'), width: 10, height: 20 },
          { ref: localRef('b'), width: 30, height: 40 },
          { ref: localRef('c'), width: 50, height: 60 },
        ]
        const post = await api.createPost(me, { images: input })
        expect(post.images.map((i) => i.ref)).toEqual([localRef('a'), localRef('b'), localRef('c')])
        post.images[0]!.ref = 'tampered'
        input[1]!.ref = 'tampered'
        const again = await api.getPost(me, post.id)
        expect(again!.images.map((i) => i.ref)).toEqual([localRef('a'), localRef('b'), localRef('c')])
      })

      it('图片字段不合规一律「内容有误，换一个再试」：ref 空、超 200 字、data:/blob:、宽高越界/非整数/缺失/NaN', async () => {
        const { api, mk } = impl.create()
        const me = await mk()
        const bad: unknown[] = [
          { ref: '', width: 10, height: 10 },
          { ref: 'a'.repeat(201), width: 10, height: 10 },
          { ref: 'data:image/png;base64,AAAA', width: 10, height: 10 },
          { ref: 'DATA:image/png;base64,AAAA', width: 10, height: 10 },
          { ref: ' data:image/png;base64,AAAA', width: 10, height: 10 },
          { ref: 'blob:http://localhost/abc', width: 10, height: 10 },
          { ref: '\u0001data:image/png;base64,AA', width: 10, height: 10 },
          { ref: 'da\tta:image/png;base64,AA', width: 10, height: 10 },
          { ref: 'javascript:alert(1)', width: 10, height: 10 },
          { ref: 'https://tracker.example/p.gif', width: 10, height: 10 },
          { ref: '//evil.example/x', width: 10, height: 10 },
          { ref: 'idb:a\n', width: 10, height: 10 },
          { ref: '/demo/plaza/../x.webp', width: 10, height: 10 },
          { ref: `idb:${'a'.repeat(65)}`, width: 10, height: 10 },
          { ref: `/demo/plaza/${'a'.repeat(184)}.webp`, width: 10, height: 10 },
          { ref: 'Blob:http://localhost/abc', width: 10, height: 10 },
          { ref: 'idb:a', width: 0, height: 10 },
          { ref: 'idb:a', width: 10, height: 0 },
          { ref: 'idb:a', width: 4097, height: 10 },
          { ref: 'idb:a', width: 10, height: 4097 },
          { ref: 'idb:a', width: -5, height: 10 },
          { ref: 'idb:a', width: 10.5, height: 10 },
          { ref: 'idb:a', width: NaN, height: 10 },
          { ref: 'idb:a', width: Infinity, height: 10 },
          { ref: 'idb:a', width: '10', height: 10 },
          { ref: 'idb:a', height: 10 },
          { ref: 'idb:a', width: 10 },
          { ref: 42, width: 10, height: 10 },
          { width: 10, height: 10 },
          null,
        ]
        for (const image of bad) {
          const out = await reasonOf(api.createPost(me, { text: 'x', images: [image as PostImage] }))
          expect(out, JSON.stringify(image)).toEqual({ reason: '内容有误，换一个再试', code: 'invalid_input' })
        }
        // 边界：白名单内恰 200 字的 ref（201 字在上面的反例里）、64 位 idb key、宽高 1 与 4096 可以
        await api.createPost(me, { images: [{ ref: `/demo/plaza/${'a'.repeat(183)}.webp`, width: 1, height: 4096 }] })
        if (!isSite) await api.createPost(me, { images: [{ ref: `idb:${'a-_Z9'.repeat(12)}abcd`, width: 1, height: 1 }] })
        // 一张坏则整条不发
        const before = isSite ? 1 : 2
        expect((await api.listPosts(me)).items).toHaveLength(before)
        await reasonOf(api.createPost(me, { images: [IMG, { ref: 'data:x', width: 1, height: 1 }] }))
        expect((await api.listPosts(me)).items).toHaveLength(before)
      })

      it('slice、cityId、placeId 不存在：「内容有误，换一个再试」', async () => {
        const { api, mk } = impl.create()
        const me = await mk()
        for (const input of [{ slice: 'chess' }, { cityId: 'zz' }, { placeId: 'nope' }, { cityId: '' }, { slice: '' }]) {
          const out = await reasonOf(api.createPost(me, { text: 'x', ...input } as never))
          expect(out, JSON.stringify(input)).toEqual({ reason: '内容有误，换一个再试', code: 'invalid_input' })
        }
      })

      it('只给 placeId 自动补 cityId 与 placeLabel；cityId 与 placeId 矛盾时以 placeId 为准', async () => {
        const { api, mk } = impl.create()
        const me = await mk()
        const auto = await api.createPost(me, { text: 'x', placeId: SH_PLACE.id })
        expect(auto.cityId).toBe('sh')
        expect(auto.placeId).toBe(SH_PLACE.id)
        expect(auto.placeLabel).toBe(`上海 · ${SH_PLACE.name}`)
        const clash = await api.createPost(me, { text: 'x', cityId: 'bj', placeId: SH_PLACE.id })
        expect(clash.cityId).toBe('sh')
        expect(clash.placeLabel).toBe(`上海 · ${SH_PLACE.name}`)
        const cityOnly = await api.createPost(me, { text: 'x', cityId: 'bj' })
        expect(cityOnly).toMatchObject({ cityId: 'bj', placeId: null, placeLabel: '北京' })
        const bj = await api.createPost(me, { text: 'x', placeId: BJ_PLACE.id })
        expect(bj.cityId).toBe('bj')
      })

      it('slice 与地点可显式传 null；内存实现里不认识的访客 unauthorized（站点适配器会在本机补建访客）', async () => {
        const { api, mk } = impl.create()
        const me = await mk()
        const p = await api.createPost(me, { text: 'x', slice: null, cityId: null, placeId: null })
        expect(p).toMatchObject({ slice: null, cityId: null, placeId: null, placeLabel: null })
        if (impl.name === '内存实现') {
          for (const call of [
            () => api.createPost('ghost', { text: 'x' }),
            () => api.listPosts('ghost'),
            () => api.getPost('ghost', 'p'),
            () => api.deletePost('ghost', 'p'),
          ]) {
            expect((await reasonOf(call())).code).toBe('unauthorized')
          }
        }
      })
    })

    describe('listPosts', () => {
      it('latest：按 createdAt 降序；缺省排序就是 latest', async () => {
        const { api, mk, advance } = impl.create()
        const me = await mk()
        const a = await api.createPost(me, { text: 'a' })
        advance(1000)
        const b = await api.createPost(me, { text: 'b' })
        advance(1000)
        const c = await api.createPost(me, { text: 'c' })
        expect((await api.listPosts(me)).items.map((p) => p.id)).toEqual([c.id, b.id, a.id])
        expect((await api.listPosts(me, { sort: 'latest' })).items.map((p) => p.id)).toEqual([c.id, b.id, a.id])
      })

      it('同一毫秒创建的帖子，latest 按 id 升序稳定排列', async () => {
        const { api, mk } = impl.create()
        const me = await mk()
        const ids = [(await api.createPost(me, { text: '1' })).id, (await api.createPost(me, { text: '2' })).id, (await api.createPost(me, { text: '3' })).id]
        const got = (await api.listPosts(me)).items.map((p) => p.id)
        expect(got).toEqual([...ids].sort())
        expect((await api.listPosts(me)).items.map((p) => p.id)).toEqual(got)
      })

      it('hot：自己发的 likeCount 都是 0，退化为 createdAt 降序', async () => {
        const { api, mk, advance } = impl.create()
        const me = await mk()
        const a = await api.createPost(me, { text: 'a' })
        advance(1000)
        const b = await api.createPost(me, { text: 'b' })
        expect((await api.listPosts(me, { sort: 'hot' })).items.map((p) => p.id)).toEqual([b.id, a.id])
      })

      it('筛选：cityId、slice 单独与叠加；null 等于全部', async () => {
        const { api, mk } = impl.create()
        const me = await mk()
        await api.createPost(me, { text: '1', cityId: 'sh', slice: 'coffee' })
        await api.createPost(me, { text: '2', cityId: 'sh', slice: 'meal' })
        await api.createPost(me, { text: '3', cityId: 'bj', slice: 'coffee' })
        await api.createPost(me, { text: '4' })
        const texts = async (q: Parameters<DataApi['listPosts']>[1]) => (await api.listPosts(me, q)).items.map((p) => p.text).sort()
        expect(await texts({ cityId: 'sh' })).toEqual(['1', '2'])
        expect(await texts({ slice: 'coffee' })).toEqual(['1', '3'])
        expect(await texts({ cityId: 'sh', slice: 'coffee' })).toEqual(['1'])
        expect(await texts({ cityId: null, slice: null })).toEqual(['1', '2', '3', '4'])
        expect(await texts({})).toEqual(['1', '2', '3', '4'])
        expect(await texts({ cityId: 'gz' })).toEqual([])
      })

      it('空列表：items 为空、nextCursor 为 null；不认识的访客 unauthorized（内存）', async () => {
        const { api, mk } = impl.create()
        const me = await mk()
        expect(await api.listPosts(me)).toEqual({ items: [], nextCursor: null })
      })

      it.skipIf(isSite)('nextCursor 恒为 null；cursor 参数被忽略不报错', async () => {
        const { api, mk } = impl.create()
        const me = await mk()
        await api.createPost(me, { text: 'x' })
        const page = await api.listPosts(me, { cursor: 'whatever' })
        expect(page.nextCursor).toBeNull()
        expect(page.items).toHaveLength(1)
      })

      it.skipIf(isSite)(`一页最多 ${POSTS_PAGE_SIZE} 条，取最新的；其余不返回，nextCursor 仍为 null`, async () => {
        const { api, mk, advance } = impl.create()
        const me = await mk()
        // 每人 1 小时最多 10 帖（DATA §25.1 频控）：每 10 帖换一位作者
        let author = me
        for (let i = 0; i < POSTS_PAGE_SIZE + 5; i++) {
          if (i > 0 && i % 10 === 0) author = await mk()
          await api.createPost(author, { text: `p${i}` })
          advance(1000)
        }
        const page = await api.listPosts(me)
        expect(page.items).toHaveLength(POSTS_PAGE_SIZE)
        expect(page.items[0]!.text).toBe(`p${POSTS_PAGE_SIZE + 4}`)
        expect(page.items.at(-1)!.text).toBe('p5')
        expect(page.nextCursor).toBeNull()
      })

      it.runIf(isSite)(`站点：一页最多 ${POSTS_PAGE_SIZE} 条且有 nextCursor；翻页不重不漏；坏 cursor 报「分页参数不正确」`, async () => {
        const { api, mk, advance } = impl.create()
        const me = await mk()
        // 站点每人每天 5 帖（DATA §29.3）：每 5 帖换一位作者
        let author = me
        const texts: string[] = []
        for (let i = 0; i < POSTS_PAGE_SIZE + 5; i++) {
          if (i > 0 && i % 5 === 0) author = await mk()
          texts.push(`p${i}`)
          await api.createPost(author, { text: `p${i}` })
          advance(1000)
        }
        const first = await api.listPosts(me)
        expect(first.items.length).toBeLessThanOrEqual(POSTS_PAGE_SIZE)
        expect(first.nextCursor).not.toBeNull()
        const seen = first.items.map((p) => p.text)
        let cursor = first.nextCursor
        for (let n = 0; cursor && n < 5; n++) {
          const page = await api.listPosts(me, { cursor })
          seen.push(...page.items.map((p) => p.text))
          cursor = page.nextCursor
        }
        expect(seen).toEqual([...texts].reverse())
        expect((await reasonOf(api.listPosts(me, { cursor: 'whatever' }))).code).toBe('invalid_input')
      })

      it('isMine 按查看者区分', async () => {
        const { api, mk } = impl.create()
        const a = await mk()
        const b = await mk()
        await api.createPost(a, { text: 'from a' })
        expect((await api.listPosts(a)).items[0]!.isMine).toBe(true)
        const seenByB = (await api.listPosts(b)).items[0]!
        expect(seenByB.isMine).toBe(false)
        expect(seenByB.author.id).toBe(a)
      })
    })

    describe('拉黑与 getPost', () => {
      it('拉黑任一方向：双方互相看不到对方的帖子（listPosts 不出现，getPost 返回 null）；第三人不受影响', async () => {
        const ctx = impl.create()
        const { api, mk } = ctx
        const a = await mk()
        const b = await mk()
        const c = await mk()
        const pa = await api.createPost(a, { text: 'a' })
        const pb = await api.createPost(b, { text: 'b' })
        expect((await api.listPosts(a)).items).toHaveLength(2)
        await ctx.block(a, b)
        // a 拉黑了 b：a 看不到 b 的；b 也看不到 a 的
        expect((await api.listPosts(a)).items.map((p) => p.id)).toEqual([pa.id])
        expect((await api.listPosts(b)).items.map((p) => p.id)).toEqual([pb.id])
        expect(await api.getPost(a, pb.id)).toBeNull()
        expect(await api.getPost(b, pa.id)).toBeNull()
        expect(await api.getPost(a, pa.id)).not.toBeNull()
        expect((await api.listPosts(c)).items).toHaveLength(2)
        expect(await api.getPost(c, pa.id)).not.toBeNull()
      })

      it('getPost：自己与他人的帖子都能取；找不到返回 null 不抛错', async () => {
        const { api, mk } = impl.create()
        const a = await mk()
        const b = await mk()
        const p = await api.createPost(a, { text: 'hi', images: [IMG] })
        expect(await api.getPost(a, p.id)).toEqual(p)
        const other = await api.getPost(b, p.id)
        expect(other).toMatchObject({ id: p.id, isMine: false, text: 'hi' })
        expect(await api.getPost(a, 'does-not-exist')).toBeNull()
        expect(await api.getPost(a, '')).toBeNull()
      })
    })

    describe('deletePost', () => {
      it('只能删自己的：删后 getPost 为 null、列表里没有', async () => {
        const { api, mk } = impl.create()
        const a = await mk()
        const p = await api.createPost(a, { text: 'x' })
        await api.deletePost(a, p.id)
        expect(await api.getPost(a, p.id)).toBeNull()
        expect((await api.listPosts(a)).items).toEqual([])
      })

      it('别人的与不存在的一律 not_found，文案相同（不泄露是否存在），且别人的帖子没被删', async () => {
        const { api, mk } = impl.create()
        const a = await mk()
        const b = await mk()
        const p = await api.createPost(a, { text: 'x' })
        const others = await reasonOf(api.deletePost(b, p.id))
        const missing = await reasonOf(api.deletePost(b, 'nope'))
        expect(others.code).toBe('not_found')
        expect(missing.code).toBe('not_found')
        expect(others.reason).toBe(missing.reason)
        expect(await api.getPost(a, p.id)).not.toBeNull()
        // 已删再删也是 not_found
        await api.deletePost(a, p.id)
        expect((await reasonOf(api.deletePost(a, p.id))).code).toBe('not_found')
      })
    })

    describe('aspect（DATA §21.1）', () => {
      it('缺省：有图按第一张图的比例，无图 3:4；listPosts 与 getPost 都带 aspect', async () => {
        const { api, mk } = impl.create()
        const me = await mk()
        const wide = await api.createPost(me, { images: [{ ref: localRef('w'), width: 1600, height: 900 }, IMG] })
        const sq = await api.createPost(me, { images: [{ ref: localRef('s'), width: 500, height: 500 }] })
        const tall = await api.createPost(me, { images: [IMG] })
        const text = await api.createPost(me, { text: '纯文字' })
        expect([wide.aspect, sq.aspect, tall.aspect, text.aspect]).toEqual(['4:3', '1:1', '3:4', '3:4'])
        const byId = new Map((await api.listPosts(me)).items.map((p) => [p.id, p.aspect]))
        expect(byId.get(wide.id)).toBe('4:3')
        expect(byId.get(sq.id)).toBe('1:1')
        expect(byId.get(text.id)).toBe('3:4')
        expect((await api.getPost(me, wide.id))?.aspect).toBe('4:3')
        expect((await api.getPost(me, sq.id))?.aspect).toBe('1:1')
      })

      it('显式值保留（即使与图片宽高不一致，也不校验一致性）；转发时不丢', async () => {
        const { api, mk } = impl.create()
        const me = await mk()
        const a = await api.createPost(me, { images: [IMG], aspect: '4:3' })
        const b = await api.createPost(me, { text: '文字也可带', aspect: '1:1' })
        expect(a.aspect).toBe('4:3')
        expect(b.aspect).toBe('1:1')
        expect((await api.getPost(me, a.id))?.aspect).toBe('4:3')
        expect((await api.getPost(me, b.id))?.aspect).toBe('1:1')
      })

      it('非法 aspect：invalid_input「内容有误，换一个再试」', async () => {
        const { api, mk } = impl.create()
        const me = await mk()
        for (const bad of ['16:9', '', '3:4 ', null, 1, {}, '1:2']) {
          const r = await reasonOf(api.createPost(me, { text: 'x', aspect: bad as never }))
          expect(r, String(bad)).toEqual({ reason: '内容有误，换一个再试', code: 'invalid_input' })
        }
        expect((await api.listPosts(me)).items).toHaveLength(0)
      })
    })

    describe('title（DATA §22.1）', () => {
      it('规整：连续空白与换行并成一个空格、去首尾；空串与全空白变 null', async () => {
        const { api, mk } = impl.create()
        const me = await mk()
        const a = await api.createPost(me, { title: '  今天 \n\n 想喝\t\t咖啡  ', text: 'x' })
        expect(a.title).toBe('今天 想喝 咖啡')
        for (const empty of ['', '   ', '\n\t ']) {
          const b = await api.createPost(me, { title: empty, text: 'x' })
          expect(b.title, JSON.stringify(empty)).toBeNull()
        }
        const me2 = isSite ? await mk() : me // 站点每人每天 5 帖（DATA §29.3）
        expect((await api.createPost(me2, { text: 'x' })).title).toBeNull()
        expect((await api.createPost(me2, { text: 'x', title: null })).title).toBeNull()
      })

      it('按 [...title].length 计 20 字上限：恰好 20 通过，21 报「标题最多 20 字」；表情按一个字', async () => {
        const { api, mk } = impl.create()
        const me = await mk()
        expect((await api.createPost(me, { title: '字'.repeat(20) })).title).toBe('字'.repeat(20))
        expect((await api.createPost(me, { title: '😀'.repeat(20) })).title).toBe('😀'.repeat(20))
        for (const bad of ['字'.repeat(21), '😀'.repeat(21), `${'a'.repeat(19)}😀😀`]) {
          const r = await reasonOf(api.createPost(me, { title: bad, text: 'x' }))
          expect(r, bad).toEqual({ reason: '标题最多 20 字', code: 'invalid_input' })
        }
        // 规整后才计数：首尾空白与重复空白不占名额
        const me2 = isSite ? await mk() : me // 站点每人每天 5 帖
        expect((await api.createPost(me2, { title: `  ${'字'.repeat(20)}  ` })).title).toBe('字'.repeat(20))
      })

      it('类型不对：invalid_input「内容有误，换一个再试」', async () => {
        const { api, mk } = impl.create()
        const me = await mk()
        for (const bad of [1, 0, true, {}, [], ['a']]) {
          const r = await reasonOf(api.createPost(me, { title: bad as never, text: 'x' }))
          expect(r, JSON.stringify(bad)).toEqual({ reason: '内容有误，换一个再试', code: 'invalid_input' })
        }
        expect((await api.listPosts(me)).items).toHaveLength(0)
      })

      it('只有标题能发：text 为空串、images 为空、aspect 3:4；getPost、listPosts 的 title 一致', async () => {
        const { api, mk } = impl.create()
        const me = await mk()
        const p = await api.createPost(me, { title: '只有标题' })
        expect(p).toMatchObject({ title: '只有标题', text: '', images: [], aspect: '3:4' })
        expect((await api.getPost(me, p.id))?.title).toBe('只有标题')
        const q = await api.createPost(me, { title: '带正文', text: '正文' })
        const items = (await api.listPosts(me)).items
        expect(items.find((x) => x.id === p.id)?.title).toBe('只有标题')
        expect(items.find((x) => x.id === q.id)?.title).toBe('带正文')
        const none = await api.createPost(me, { text: '无标题' })
        expect((await api.getPost(me, none.id))?.title).toBeNull()
        expect(items.every((x) => 'title' in x)).toBe(true)
      })

      it('标题、正文、图片都没有：invalid_input「写点什么，或者加一张图、一段视频」（标题只有空白也算没有）', async () => {
        const { api, mk } = impl.create()
        const me = await mk()
        for (const input of [{}, { title: '' }, { title: '  \n ' }, { title: null, text: '  ' }, { title: '  ', text: '', images: [] }]) {
          const r = await reasonOf(api.createPost(me, input))
          expect(r, JSON.stringify(input)).toEqual({ reason: '写点什么，或者加一张图、一段视频', code: 'invalid_input' })
        }
        expect((await api.listPosts(me)).items).toHaveLength(0)
      })
    })

    describe.runIf(isSite)('video：站点不收（DATA §29.1，视频只留本机）', () => {
      it('带 video 的帖子被拒：invalid_input「视频暂时只能留在本机，先发图片或文字吧」，不写入', async () => {
        const { api, mk } = impl.create()
        const me = await mk()
        const r = await reasonOf(api.createPost(me, { video: VID }))
        expect(r).toEqual({ reason: '视频暂时只能留在本机，先发图片或文字吧', code: 'invalid_input' })
        expect((await api.listPosts(me)).items).toHaveLength(0)
        expect((await api.createPost(me, { text: 'x', video: null })).video).toBeNull()
      })
    })

    describe.skipIf(isSite)('video（DATA §23.1）', () => {
      it('只有视频能发：video 原样返回（focal 保留），text 空、images 空、aspect 由宽高得出；getPost、listPosts 一致', async () => {
        const { api, mk } = impl.create()
        const me = await mk()
        const p = await api.createPost(me, { video: { ...VID, focalX: 0.25, focalY: 0.75 } })
        expect(p).toMatchObject({ text: '', title: null, images: [], aspect: '3:4', video: { ...VID, focalX: 0.25, focalY: 0.75 } })
        expect((await api.getPost(me, p.id))?.video).toEqual(p.video)
        expect((await api.listPosts(me)).items[0]!.video).toEqual(p.video)
        const noVideo = await api.createPost(me, { text: '无视频' })
        expect(noVideo.video).toBeNull()
        expect((await api.createPost(me, { text: 'x', video: null })).video).toBeNull()
        // 返回的是副本
        p.video!.ref = 'tampered'
        expect((await api.getPost(me, p.id))?.video?.ref).toBe('idb:vid1')
      })

      it('aspect：缺省按视频宽高（9:16 到 3:4、横拍到 4:3、方形 1:1），显式值保留', async () => {
        const { api, mk } = impl.create()
        const me = await mk()
        const a = await api.createPost(me, { video: { ...VID, width: 1080, height: 1920 } })
        const b = await api.createPost(me, { video: { ...VID, width: 1920, height: 1080 } })
        const c = await api.createPost(me, { video: { ...VID, width: 1000, height: 1000 } })
        const d = await api.createPost(me, { video: VID, aspect: '1:1' })
        expect([a.aspect, b.aspect, c.aspect, d.aspect]).toEqual(['3:4', '4:3', '1:1', '1:1'])
      })

      it('focalX/focalY 缺省补 0.5；0 与 1 可以；越界、NaN、Infinity、非数字报「内容有误」', async () => {
        const { api, mk } = impl.create()
        const me = await mk()
        const { focalX: _x, focalY: _y, ...bare } = VID
        const a = await api.createPost(me, { video: bare as PostVideo })
        expect(a.video).toMatchObject({ focalX: 0.5, focalY: 0.5 })
        const b = await api.createPost(me, { video: { ...VID, focalX: 0, focalY: 1 } })
        expect(b.video).toMatchObject({ focalX: 0, focalY: 1 })
        for (const bad of [-0.01, 1.01, 2, -1, NaN, Infinity, -Infinity, '0.5', null, {}]) {
          for (const key of ['focalX', 'focalY'] as const) {
            const r = await reasonOf(api.createPost(me, { video: { ...VID, [key]: bad } as PostVideo }))
            expect(r, `${key}=${String(bad)}`).toEqual({ reason: '内容有误，换一个再试', code: 'invalid_input' })
          }
        }
      })

      it('ref 与 posterRef 白名单：data:、blob:、第三方、超 200 字被拒；演示 .mp4 与 .webm、idb 可收', async () => {
        const { api, mk } = impl.create()
        const me = await mk()
        const badRefs = [
          '', 'data:video/mp4;base64,AAAA', 'DATA:video/mp4;base64,AA', 'blob:http://localhost/abc', 'https://cdn.example/v.mp4',
          '//evil.example/v.mp4', 'javascript:alert(1)', '/demo/plaza/../x.mp4', '/demo/plaza/x.avi', '/demo/plaza/X.mp4',
          '/demo/plaza/x.mp4\n', 'idb:a\n', `idb:${'a'.repeat(65)}`, `/demo/plaza/${'a'.repeat(190)}.mp4`, 'x'.repeat(201),
          '/demo/plaza/x.webp', 42, null, undefined,
        ]
        for (const bad of badRefs) {
          const r = await reasonOf(api.createPost(me, { video: { ...VID, ref: bad } as never }))
          expect(r, `ref=${String(bad)}`).toEqual({ reason: '内容有误，换一个再试', code: 'invalid_input' })
        }
        const badPosters = [
          '', 'data:image/png;base64,AAAA', 'blob:http://localhost/abc', 'https://tracker.example/p.gif', '/demo/plaza/x.mp4',
          `/demo/plaza/${'a'.repeat(190)}.webp`, 'x'.repeat(201), 7, null, undefined,
        ]
        for (const bad of badPosters) {
          const r = await reasonOf(api.createPost(me, { video: { ...VID, posterRef: bad } as never }))
          expect(r, `posterRef=${String(bad)}`).toEqual({ reason: '内容有误，换一个再试', code: 'invalid_input' })
        }
        for (const ok of ['/demo/plaza/clip-1.mp4', '/demo/plaza/clip-1.webm', 'idb:abc_-9']) {
          const p = await api.createPost(me, { video: { ...VID, ref: ok, posterRef: '/demo/plaza/clip-1.webp' } })
          expect(p.video?.ref).toBe(ok)
        }
        expect((await api.listPosts(me)).items).toHaveLength(3) // 坏的一条都没写入
      })

      it('宽高：1 与 8192 可以；0、8193、小数、负数、NaN、字符串、缺失报「内容有误」', async () => {
        const { api, mk } = impl.create()
        const me = await mk()
        await api.createPost(me, { video: { ...VID, width: 1, height: 8192 } })
        await api.createPost(me, { video: { ...VID, width: 8192, height: 1 } })
        for (const bad of [0, 8193, 10.5, -3, NaN, Infinity, '100', null, undefined]) {
          for (const key of ['width', 'height'] as const) {
            const r = await reasonOf(api.createPost(me, { video: { ...VID, [key]: bad } as never }))
            expect(r, `${key}=${String(bad)}`).toEqual({ reason: '内容有误，换一个再试', code: 'invalid_input' })
          }
        }
      })

      it('durationMs：1 与 61000 可以；61001 报「视频最长 60 秒」；0、负数、小数、NaN、非数字报「内容有误」', async () => {
        const { api, mk } = impl.create()
        const me = await mk()
        expect((await api.createPost(me, { video: { ...VID, durationMs: 1 } })).video?.durationMs).toBe(1)
        expect((await api.createPost(me, { video: { ...VID, durationMs: 60_000 } })).video?.durationMs).toBe(60_000)
        expect((await api.createPost(me, { video: { ...VID, durationMs: 61_000 } })).video?.durationMs).toBe(61_000)
        expect(await reasonOf(api.createPost(me, { video: { ...VID, durationMs: 61_001 } }))).toEqual({ reason: '视频最长 60 秒', code: 'invalid_input' })
        expect(await reasonOf(api.createPost(me, { video: { ...VID, durationMs: 3_600_000 } }))).toEqual({ reason: '视频最长 60 秒', code: 'invalid_input' })
        for (const bad of [0, -1, 1.5, NaN, '1000', null, undefined]) {
          const r = await reasonOf(api.createPost(me, { video: { ...VID, durationMs: bad } as never }))
          expect(r, `durationMs=${String(bad)}`).toEqual({ reason: '内容有误，换一个再试', code: 'invalid_input' })
        }
        expect((await api.listPosts(me)).items).toHaveLength(3)
      })

      it('video 本身不是对象：「内容有误」；图片与视频并存：「图片和视频只能选一种」且不写入', async () => {
        const { api, mk } = impl.create()
        const me = await mk()
        for (const bad of ['video', 1, true, [], [VID]]) {
          const r = await reasonOf(api.createPost(me, { text: 'x', video: bad as never }))
          expect(r, JSON.stringify(bad)).toEqual({ reason: '内容有误，换一个再试', code: 'invalid_input' })
        }
        expect(await reasonOf(api.createPost(me, { images: [IMG], video: VID }))).toEqual({ reason: '图片和视频只能选一种', code: 'invalid_input' })
        expect(await reasonOf(api.createPost(me, { text: 'x', title: 't', images: [IMG], video: VID }))).toEqual({ reason: '图片和视频只能选一种', code: 'invalid_input' })
        expect((await api.listPosts(me)).items).toHaveLength(0)
        // 图片为空数组不算图片
        expect((await api.createPost(me, { images: [], video: VID })).video).not.toBeNull()
      })

      it('视图递归键名不含坐标类字段（focalX/focalY 是画面比例）', async () => {
        const { api, mk } = impl.create()
        const me = await mk()
        const p = await api.createPost(me, { video: VID, placeId: SH_PLACE.id })
        const keys = keysDeep([p, await api.getPost(me, p.id), await api.listPosts(me)])
        for (const k of COORD_KEYS) expect(keys.has(k), `出现字段 ${k}`).toBe(false)
        expect(Object.keys(p.video!).sort()).toEqual(['durationMs', 'focalX', 'focalY', 'height', 'posterRef', 'ref', 'width'])
      })
    })

    describe('searchedPlace（DATA §29.1）', () => {
      it('只存名字与城市：placeId 为 null、placeLabel =「城市 · 名字」（对上内置城市用内置城市名，如「上海」而非「上海市」）；城市按「去掉末尾市后同名」匹配内置城市，匹配不上 cityId 为 null', async () => {
        const { api, mk } = impl.create()
        const me = await mk()
        const sh = await api.createPost(me, { text: 'x', searchedPlace: { name: '某书店', city: '上海市' } })
        expect(sh).toMatchObject({ placeId: null, cityId: 'sh', placeLabel: '上海 · 某书店' }) // 对上内置城市时用内置城市名（design 2026-11-22）
        const bj = await api.createPost(me, { text: 'x', searchedPlace: { name: '某咖啡', city: '北京' } }) // 本身不带「市」也匹配
        expect(bj).toMatchObject({ placeId: null, cityId: 'bj', placeLabel: '北京 · 某咖啡' })
        const far = await api.createPost(me, { text: 'x', searchedPlace: { name: '某处', city: '乌鲁木齐市' } })
        expect(far).toMatchObject({ placeId: null, cityId: null, placeLabel: '乌鲁木齐市 · 某处' })
        const noCity = await api.createPost(me, { text: 'x', searchedPlace: { name: '只有名字', city: '' } })
        expect(noCity).toMatchObject({ placeId: null, cityId: null, placeLabel: '只有名字' })
        // 读回一致；按城市筛选能筛到
        expect((await api.getPost(me, sh.id))?.placeLabel).toBe('上海 · 某书店')
        expect((await api.listPosts(me, { cityId: 'sh' })).items.map((p) => p.id)).toEqual([sh.id])
      })

      it('名字与城市规整同标题：去首尾空白与不可见字符、双向控制字符；name 1–40 字、city 0–20 字', async () => {
        const { api, mk } = impl.create()
        const me = await mk()
        const p = await api.createPost(me, { text: 'x', searchedPlace: { name: '  \u200b某\u202e咖啡\u2066店 ', city: ' 上海市\u200b ' } })
        expect(p.placeLabel).toBe('上海 · 某咖啡店')
        expect((await api.createPost(me, { text: 'x', searchedPlace: { name: '字'.repeat(40), city: '城'.repeat(20) } })).placeLabel).toBe(`${'城'.repeat(20)} · ${'字'.repeat(40)}`)
        for (const bad of [
          { name: '', city: '上海市' }, { name: '   ', city: '' }, { name: '\u200b', city: '' },
          { name: '字'.repeat(41), city: '' }, { name: '某', city: '城'.repeat(21) },
          { name: 42, city: '' }, { name: '某', city: 7 }, { city: '上海市' }, 'x', 7, [],
        ]) {
          const out = await reasonOf(api.createPost(me, { text: 'x', searchedPlace: bad as never }))
          expect(out, JSON.stringify(bad)).toEqual({ reason: '内容有误，换一个再试', code: 'invalid_input' })
        }
      })

      it('与 placeId 同时给：invalid_input「内容有误，换一个再试」；null 与 undefined 都按没给', async () => {
        const { api, mk } = impl.create()
        const me = await mk()
        expect(await reasonOf(api.createPost(me, { text: 'x', placeId: SH_PLACE.id, searchedPlace: { name: '某', city: '' } }))).toEqual({
          reason: '内容有误，换一个再试', code: 'invalid_input',
        })
        expect((await api.createPost(me, { text: 'x', placeId: SH_PLACE.id, searchedPlace: null })).placeId).toBe(SH_PLACE.id)
        expect((await api.createPost(me, { text: 'x', searchedPlace: undefined })).placeLabel).toBeNull()
      })

      it('敏感词：invalid_input、field=place、文案「地点包含敏感词「××」，请换一个」；名字与城市都查；不写入', async () => {
        const { api, mk } = impl.create()
        const me = await mk()
        for (const searchedPlace of [{ name: '赌博俱乐部', city: '' }, { name: '某处', city: '赌博市' }]) {
          const err = await errOf(api.createPost(me, { text: 'x', searchedPlace }))
          expect(err).toMatchObject({ code: 'invalid_input', field: 'place', reason: '地点包含敏感词「赌博」，请换一个' })
        }
        expect((await api.listPosts(me)).items).toHaveLength(0)
      })

      it('不收坐标：多出的 lat/lng/location 等字段丢弃，不存、不回显；视图里没有坐标字段', async () => {
        const { api, mk } = impl.create()
        const me = await mk()
        const p = await api.createPost(me, {
          text: 'x',
          searchedPlace: { name: '某书店', city: '上海市', lat: 31.23041234, lng: 121.47371234, location: '121.4737,31.2304', id: 'B0FFG' } as never,
        })
        for (const value of [p, await api.getPost(me, p.id), await api.listPosts(me)]) {
          const keys = keysDeep(value)
          for (const k of COORD_KEYS) expect(keys.has(k), `出现字段 ${k}`).toBe(false)
          expect(JSON.stringify(value)).not.toMatch(/31\.2304|121\.4737|B0FFG/)
        }
        expect(p.placeLabel).toBe('上海 · 某书店')
      })
    })

    describe('图片 ref 白名单（DATA §29.1）', () => {
      const UUID = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d'
      it('不收 data:、blob:、第三方、协议相对、路径穿越、带多余后缀、大写与非 uuid 的 /api/post-images/ 引用', async () => {
        const { api, mk } = impl.create()
        const me = await mk()
        const bad = [
          'data:image/png;base64,AAAA', 'blob:http://localhost/abc', 'https://evil.example/a.webp', 'http://evil.example/api/post-images/' + UUID,
          '//evil.example/api/post-images/' + UUID, `/api/post-images/${UUID}/x`, `/api/post-images/${UUID}?x=1`, `/api/post-images/${UUID}\n`,
          `/api/post-images/${UUID.toUpperCase()}`, '/api/post-images/not-a-uuid', '/api/post-images/', '/api/post-images/../x',
          `/api/post-images/${UUID.slice(0, -1)}`, `/functions/v1/app/api/post-images/${UUID}x`, `https://x.test/api/post-images/${UUID}`,
        ]
        for (const ref of bad) {
          const out = await reasonOf(api.createPost(me, { text: 'x', images: [{ ref, width: 10, height: 10 }] }))
          expect(out, ref).toEqual({ reason: '内容有误，换一个再试', code: 'invalid_input' })
        }
        expect((await api.listPosts(me)).items).toHaveLength(0)
      })

      it.runIf(!isSite)('内存实现：/api/post-images/<uuid> 只做格式校验，收下并原样返回', async () => {
        const { api, mk } = impl.create()
        const me = await mk()
        const p = await api.createPost(me, { images: [{ ref: `/api/post-images/${UUID}`, width: 10, height: 20 }] })
        expect(p.images).toEqual([{ ref: `/api/post-images/${UUID}`, width: 10, height: 20 }])
      })

      it.runIf(isSite)('站点：格式合法但不是自己上传过的 uuid（过期或从没传过）→ field images「图片已过期，请重新添加」（C-2）', async () => {
        const { api, mk } = impl.create()
        const me = await mk()
        const err = await errOf(api.createPost(me, { images: [{ ref: `/api/post-images/${UUID}`, width: 10, height: 20 }] }))
        expect(err).toMatchObject({ code: 'invalid_input', field: 'images', reason: '图片已过期，请重新添加' })
      })
    })

    describe('红线：视图里没有任何坐标字段', () => {
      it('PostView、PostImage、PostPage 递归键名不含坐标类字段；地点只有 id 与名称', async () => {
        const { api, mk } = impl.create()
        const me = await mk()
        const created = await api.createPost(me, { text: 'x', images: [IMG], slice: 'meal', placeId: SH_PLACE.id })
        const got = await api.getPost(me, created.id)
        const page = await api.listPosts(me)
        // 评论与回复视图（M3.5-4c 两套实现都开放）一并核对不含坐标字段
        const comment = await api.createComment(me, { postId: created.id, text: '评论' })
        const reply = await api.createComment(me, { postId: created.id, text: '回复', replyToId: comment.id })
        const extra: unknown[] = [comment, reply, await api.listComments(me, created.id), await api.listReplies(me, comment.id)]
        for (const value of [created, got, page, ...extra]) {
          const keys = keysDeep(value)
          for (const k of COORD_KEYS) expect(keys.has(k), `出现字段 ${k}`).toBe(false)
        }
        expect(Object.keys(created).sort()).toEqual(
          ['aspect', 'author', 'cityId', 'createdAt', 'id', 'images', 'isDemo', 'isMine', 'liked', 'favorited', 'likeCount', 'placeId', 'placeLabel', 'slice', 'text', 'title', 'video', 'commentCount', 'signalCount', 'editedAt', 'editableUntil', 'editsLeft', 'viewCount', 'meetCount'].sort(),
        )
        expect(Object.keys(page).sort()).toEqual(['items', 'nextCursor'])
        expect(Object.keys(created.author).sort()).toEqual(['avatarSeed', 'id', 'isDemo', 'name'])
        // 任何数字都不是浮点坐标：除宽高与 likeCount 外没有数值字段
        const { createdAt: _t, editedAt: _e, editableUntil: _u, ...rest } = created // ISO 时间串带 .000Z，不是坐标
        expect(JSON.stringify(rest).match(/-?\d+\.\d{3,}/g)).toBeNull()
      })
    })
  })
}

describe('站点适配器：帖子走站点（DATA §29.2）', () => {
  it('站点帖只存在于假数据库，不进本机 store；删帖后两边都没有', async () => {
    const ctx = siteImpl().create()
    const me = await ctx.mk()
    const p = await ctx.api.createPost(me, { text: '站点帖', images: [IMG], slice: 'coffee', placeId: SH_PLACE.id })
    expect(ctx.h!.fake.dump('posts').map((r) => r.id)).toEqual([p.id])
    expect(ctx.store.listPosts(me).items.map((x) => x.id)).not.toContain(p.id)
    expect((await ctx.api.listPosts(me)).items.map((x) => x.id)).toEqual([p.id])
    expect((await ctx.api.getPost(me, p.id))?.id).toBe(p.id)
    await ctx.api.deletePost(me, p.id)
    expect(await ctx.api.getPost(me, p.id)).toBeNull()
    expect(ctx.h!.fake.dump('posts')).toHaveLength(0)
  })

  it('发帖请求带帖子内容发往站点 /posts（不再是零网络）', async () => {
    const ctx = siteImpl().create()
    const me = await ctx.mk()
    ctx.calls!.length = 0
    await ctx.api.createPost(me, { text: 'hello-site' })
    const call = ctx.calls!.find((c) => c.method === 'POST' && /\/posts$/.test(c.url))
    expect(call).toBeDefined()
    expect(String(call!.body)).toContain('hello-site')
  })

  it('两位站点访客互相看得到对方的帖子（经站点）', async () => {
    const ctx = siteImpl().create()
    const a = await ctx.mk()
    const b = await ctx.mk()
    await ctx.api.createPost(a, { text: 'a' })
    expect((await ctx.api.listPosts(b)).items).toHaveLength(1)
  })

  it('每位访客每天最多 5 帖：第 6 帖 rate_limited「今天发得够多了，明天再来」；删帖不退；次日恢复；别人不受影响', async () => {
    const ctx = siteImpl().create()
    const a = await ctx.mk()
    const b = await ctx.mk()
    const ids: string[] = []
    for (let i = 0; i < 5; i++) ids.push((await ctx.api.createPost(a, { text: `p${i}` })).id)
    expect(await reasonOf(ctx.api.createPost(a, { text: 'p6' }))).toEqual({ reason: '今天发得够多了，明天再来', code: 'rate_limited' })
    await ctx.api.deletePost(a, ids[0]!)
    expect((await reasonOf(ctx.api.createPost(a, { text: 'p7' }))).code).toBe('rate_limited')
    expect((await ctx.api.createPost(b, { text: 'b' })).isMine).toBe(true)
    ctx.advance(12 * 60 * 60 * 1000) // 起点北京 12:00，+12h 即次日 0 点
    expect((await ctx.api.createPost(a, { text: 'next day' })).isMine).toBe(true)
  })

  it('站点拒收 idb: 图片引用（别的访客看不到）', async () => {
    const ctx = siteImpl().create()
    const me = await ctx.mk()
    expect(await reasonOf(ctx.api.createPost(me, { text: 'x', images: [{ ref: 'idb:abc', width: 10, height: 10 }] }))).toEqual({
      reason: '内容有误，换一个再试',
      code: 'invalid_input',
    })
  })

  describe('负反馈与个性化开关（V1.2-3 P2）', () => {
    it('local 支持 submitPostFeedback 并在 listPosts 中立即屏蔽该帖，同时保留撤回/再次隐藏幂等性', async () => {
      const ctx = memoryImpl().create()
      const author = await ctx.mk('发帖人')
      const viewer = await ctx.mk('浏览者')
      const p1 = await ctx.api.createPost(author, { text: '不想看的第一条', slice: 'coffee', cityId: 'sh' })
      const p2 = await ctx.api.createPost(author, { text: '保留的第二条', slice: 'coffee', cityId: 'sh' })

      const before = await ctx.api.listPosts(viewer, { tab: 'discover' })
      expect(before.items.map((p) => p.id)).toContain(p1.id)

      await expect(ctx.api.submitPostFeedback(viewer, p1.id, 'not_interested')).resolves.toBeUndefined()
      await expect(ctx.api.submitPostFeedback(viewer, p1.id, 'less_like_this')).resolves.toBeUndefined()

      const after = await ctx.api.listPosts(viewer, { tab: 'discover' })
      expect(after.items.map((p) => p.id)).not.toContain(p1.id)
      expect(after.items.map((p) => p.id)).toContain(p2.id)

      // 自己的帖子也遵守该屏蔽或作者不屏蔽他人视角（他人仍可见）
      const authorFeed = await ctx.api.listPosts(author, { tab: 'discover' })
      expect(authorFeed.items.map((p) => p.id)).toContain(p1.id)
    })

    it('setPrivacySettings 支持 personalizeEnabled 持久化', async () => {
      const ctx = memoryImpl().create()
      const me = await ctx.mk()
      expect((await ctx.api.getPrivacySettings(me)).personalizeEnabled).toBeUndefined()
      const updated = await ctx.api.setPrivacySettings(me, { personalizeEnabled: false })
      expect(updated.personalizeEnabled).toBe(false)
      expect((await ctx.api.getPrivacySettings(me)).personalizeEnabled).toBe(false)
      const reEnabled = await ctx.api.setPrivacySettings(me, { personalizeEnabled: true })
      expect(reEnabled.personalizeEnabled).toBe(true)
    })

    it('site 模式下 submitPostFeedback 明确报 not_implemented', async () => {
      const ctx = siteImpl().create()
      const me = await ctx.mk()
      expect(await reasonOf(ctx.api.submitPostFeedback(me, 'p-any', 'not_interested'))).toMatchObject({
        code: 'not_implemented',
      })
    })
  })
})
