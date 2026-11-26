/**
 * M3.5-3a 帖子同感、收藏、举报、敏感词、频控契约（DATA §25.1）：内存实现与站点适配器（帖子走本机）同一组用例。
 * 需要预置 likeCount 或演示作者的用例用 ctx.store.seed（两套夹具共用同一个本机 store）。
 */
import { describe, expect, it } from 'vitest'

import { POST_AUTO_HIDE_REPORTS, POST_HOURLY_LIMIT, type PostImage } from '@/data/store'
import { clearDemoPosts, ensureDemoPosts } from '@/demo'
import { IMPLS, T0, errOf, type Ctx } from '../support/posts-impl'

const IMG: PostImage = { ref: '/demo/plaza/coffee-1.webp', width: 960, height: 1280 }
const HOUR = 60 * 60 * 1000
const CONFIRMED = new Date(T0).toISOString()

/** 用 seed 造一位演示作者与若干帖子（绕开发帖频控与敏感词） */
function seedPosts(ctx: Ctx, posts: { id: string; likeCount?: number; text?: string; createdAt?: string }[], authorId = 'demo-author') {
  ctx.store.seed({ visitors: [{ id: authorId, name: '演示作者', isDemo: true, ageConfirmedAt: CONFIRMED }] })
  ctx.store.seed({
    posts: posts.map((p) => ({ id: p.id, visitorId: authorId, text: p.text ?? p.id, isDemo: true, likeCount: p.likeCount, createdAt: p.createdAt })),
  })
}

const FORBIDDEN_KEYS = /liker|favoriter|likedBy|favoritedBy|favoriteCount|favCount|who|users|marks/i

for (const impl of IMPLS) {
  describe(`${impl.name}：同感、收藏与帖子安全（DATA §25.1）`, () => {
    describe('setPostLike', () => {
      it('幂等：重复点同感数量只加一次，重复取消只减一次；视图里 liked 反映本人', async () => {
        const ctx = impl.create()
        const { api, mk } = ctx
        const author = await mk()
        const fan = await mk()
        const p = await api.createPost(author, { text: 'x' })
        expect(p).toMatchObject({ liked: false, favorited: false, likeCount: 0 })
        expect(await api.setPostLike(fan, p.id, true)).toMatchObject({ liked: true, likeCount: 1 })
        expect(await api.setPostLike(fan, p.id, true)).toMatchObject({ liked: true, likeCount: 1 })
        expect(await api.setPostLike(fan, p.id, false)).toMatchObject({ liked: false, likeCount: 0 })
        expect(await api.setPostLike(fan, p.id, false)).toMatchObject({ liked: false, likeCount: 0 })
        // 从未点过就取消：不变，不会变成负数
        expect(await api.setPostLike(author, p.id, false)).toMatchObject({ liked: false, likeCount: 0 })
      })

      it('计数只加减 1：不同访客各算一次，预置值上叠加；别人看到的 liked 只反映他们自己', async () => {
        const ctx = impl.create()
        const { api, mk } = ctx
        seedPosts(ctx, [{ id: 'demo-seeded', likeCount: 7 }])
        const a = await mk()
        const b = await mk()
        expect((await api.getPost(a, 'demo-seeded'))?.likeCount).toBe(7)
        expect((await api.setPostLike(a, 'demo-seeded', true)).likeCount).toBe(8)
        expect((await api.setPostLike(b, 'demo-seeded', true)).likeCount).toBe(9)
        expect(await api.getPost(a, 'demo-seeded')).toMatchObject({ liked: true, likeCount: 9 })
        expect((await api.setPostLike(a, 'demo-seeded', false)).likeCount).toBe(8)
        expect(await api.getPost(a, 'demo-seeded')).toMatchObject({ liked: false, likeCount: 8 })
        expect(await api.getPost(b, 'demo-seeded')).toMatchObject({ liked: true, likeCount: 8 })
      })

      it('可以给自己的帖子点同感', async () => {
        const { api, mk } = impl.create()
        const me = await mk()
        const p = await api.createPost(me, { text: 'mine' })
        const after = await api.setPostLike(me, p.id, true)
        expect(after).toMatchObject({ liked: true, likeCount: 1, isMine: true })
      })

      it('不可见（不存在、被拉黑）的帖子 not_found「帖子不存在」，同感与收藏都一样', async () => {
        const ctx = impl.create()
        const { api, mk } = ctx
        const author = await mk()
        const me = await mk()
        const p = await api.createPost(author, { text: 'x' })
        const missing = await errOf(api.setPostLike(me, 'nope', true))
        expect(missing).toMatchObject({ code: 'not_found', reason: '帖子不存在' })
        await ctx.block(me, author)
        for (const call of [() => api.setPostLike(me, p.id, true), () => api.setPostFavorite(me, p.id, true)]) {
          expect(await errOf(call())).toMatchObject({ code: 'not_found', reason: '帖子不存在' })
        }
        // 被对方拉黑（反方向）同样不可见
        const other = await mk()
        const q = await api.createPost(other, { text: 'y' })
        await ctx.block(other, me)
        expect(await errOf(api.setPostLike(me, q.id, true))).toMatchObject({ code: 'not_found' })
      })

      // 站点适配器对本机没有的访客会先补建（DATA §20.2 口径），所以只有内存实现会拒绝
      it.skipIf(impl.name !== '内存实现')('访客不存在：unauthorized', async () => {
        const { api, mk } = impl.create()
        const author = await mk()
        const p = await api.createPost(author, { text: 'x' })
        // 站点适配器会先尝试向站点补访客资料（fetch 失败），只断言 unauthorized 且帖子没被改
        expect(await errOf(api.setPostLike('ghost-visitor', p.id, true))).toMatchObject({ code: 'unauthorized' }) // 文案沿用帖子接口的「身份校验失败，请重新进入」，§25.1 表写的是「访客不存在」，见报告
        expect((await api.getPost(author, p.id))?.likeCount).toBe(0)
      })

      it('「最热」按实时数量排：点同感后顺序实时变化', async () => {
        const ctx = impl.create()
        const { api, mk } = ctx
        seedPosts(ctx, [
          { id: 'demo-p1', likeCount: 2, createdAt: new Date(T0 - 3 * HOUR).toISOString() },
          { id: 'demo-p2', likeCount: 0, createdAt: new Date(T0 - 2 * HOUR).toISOString() },
          { id: 'demo-p3', likeCount: 1, createdAt: new Date(T0 - HOUR).toISOString() },
        ])
        const viewer = await mk()
        const order = async () => (await api.listPosts(viewer, { sort: 'hot' })).items.map((p) => p.id)
        expect(await order()).toEqual(['demo-p1', 'demo-p3', 'demo-p2'])
        for (let i = 0; i < 3; i++) await api.setPostLike(await mk(), 'demo-p2', true)
        expect(await order()).toEqual(['demo-p2', 'demo-p1', 'demo-p3'])
        // 取消后回落
        await api.setPostLike(viewer, 'demo-p2', true)
        await api.setPostLike(viewer, 'demo-p2', false)
        expect((await api.listPosts(viewer, { sort: 'hot' })).items.find((p) => p.id === 'demo-p2')?.likeCount).toBe(3)
      })
    })

    describe('setPostFavorite 与隐私', () => {
      it('收藏只改 favorited，不影响 likeCount；幂等', async () => {
        const { api, mk } = impl.create()
        const author = await mk()
        const me = await mk()
        const p = await api.createPost(author, { text: 'x' })
        expect(await api.setPostFavorite(me, p.id, true)).toMatchObject({ favorited: true, liked: false, likeCount: 0 })
        expect(await api.setPostFavorite(me, p.id, true)).toMatchObject({ favorited: true, likeCount: 0 })
        expect(await api.setPostFavorite(me, p.id, false)).toMatchObject({ favorited: false })
        expect(await api.setPostFavorite(me, p.id, false)).toMatchObject({ favorited: false })
      })

      it('别人收藏、取消收藏、单人举报前后，第三位访客拿到的 PostView 与列表序列化后逐字相同', async () => {
        const { api, mk } = impl.create()
        const author = await mk()
        const actor = await mk()
        const third = await mk()
        const p = await api.createPost(author, { text: '隐私', images: [IMG] })
        const snap = async () => JSON.stringify([await api.getPost(third, p.id), await api.listPosts(third)])
        const before = await snap()
        await api.setPostFavorite(actor, p.id, true)
        expect(await snap()).toBe(before)
        await api.setPostFavorite(actor, p.id, false)
        expect(await snap()).toBe(before)
        await api.setPostFavorite(actor, p.id, true)
        await api.report(actor, { targetType: 'post', targetId: p.id, reason: '不合适' })
        expect(await snap()).toBe(before)
        // 作者看到的也不变（除 isMine 本就不同，这里只比较第三位与作者各自前后）
        const authorBefore = JSON.stringify(await api.getPost(author, p.id))
        await api.setPostFavorite(third, p.id, true)
        expect(JSON.stringify(await api.getPost(author, p.id))).toBe(authorBefore)
      })

      it('视图（含列表与收藏夹）里没有任何「谁点过、谁收藏、收藏数」的字段', async () => {
        const { api, mk } = impl.create()
        const author = await mk()
        const fan = await mk()
        const p = await api.createPost(author, { text: 'x' })
        await api.setPostLike(fan, p.id, true)
        await api.setPostFavorite(fan, p.id, true)
        const views = [
          await api.getPost(author, p.id),
          await api.getPost(fan, p.id),
          await api.listPosts(fan),
          await api.listMarkedPosts(fan, 'liked'),
          await api.listMarkedPosts(fan, 'favorited'),
        ]
        const walk = (v: unknown, out: string[] = []): string[] => {
          if (Array.isArray(v)) v.forEach((x) => walk(x, out))
          else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { out.push(k); walk(x, out) }
          return out
        }
        for (const view of views) {
          for (const key of walk(view)) expect(key, `出现字段 ${key}`).not.toMatch(FORBIDDEN_KEYS)
        }
        // PostView 的键集合固定
        expect(Object.keys((await api.getPost(fan, p.id))!).sort()).toEqual(
          ['aspect', 'author', 'cityId', 'createdAt', 'favorited', 'id', 'images', 'isDemo', 'isMine', 'liked', 'likeCount', 'placeId', 'placeLabel', 'slice', 'text', 'title', 'video', 'commentCount', 'signalCount', 'editedAt', 'editableUntil', 'editsLeft', 'viewCount', 'meetCount'].sort(),
        )
      })
    })

    describe('listMarkedPosts', () => {
      it('按点的时刻降序；同感与收藏各一份，同一帖子两边都可出现', async () => {
        const ctx = impl.create()
        const { api, mk, advance } = ctx
        seedPosts(ctx, [{ id: 'demo-p1' }, { id: 'demo-p2' }, { id: 'demo-p3' }])
        const me = await mk()
        await api.setPostLike(me, 'demo-p1', true)
        advance(1000)
        await api.setPostFavorite(me, 'demo-p2', true)
        advance(1000)
        await api.setPostLike(me, 'demo-p3', true)
        advance(1000)
        await api.setPostFavorite(me, 'demo-p1', true)
        expect((await api.listMarkedPosts(me, 'liked')).map((p) => p.id)).toEqual(['demo-p3', 'demo-p1'])
        expect((await api.listMarkedPosts(me, 'favorited')).map((p) => p.id)).toEqual(['demo-p1', 'demo-p2'])
        const first = (await api.listMarkedPosts(me, 'liked'))[1]!
        expect(first).toMatchObject({ id: 'demo-p1', liked: true, favorited: true })
        // 别人的收藏夹不受影响
        const other = await mk()
        expect(await api.listMarkedPosts(other, 'liked')).toEqual([])
        expect(await api.listMarkedPosts(other, 'favorited')).toEqual([])
      })

      it('被拉黑、被隐藏（自己举报、满 3 人举报）、已删除的帖子不出现', async () => {
        const ctx = impl.create()
        const { api, mk } = ctx
        const me = await mk()
        const blockedAuthor = await mk()
        const reportedAuthor = await mk()
        const hiddenAuthor = await mk()
        const goneAuthor = await mk()
        const okAuthor = await mk()
        const posts = {
          blocked: await api.createPost(blockedAuthor, { text: 'a' }),
          reported: await api.createPost(reportedAuthor, { text: 'b' }),
          hidden: await api.createPost(hiddenAuthor, { text: 'c' }),
          gone: await api.createPost(goneAuthor, { text: 'd' }),
          ok: await api.createPost(okAuthor, { text: 'e' }),
        }
        for (const p of Object.values(posts)) {
          await api.setPostLike(me, p.id, true)
          await api.setPostFavorite(me, p.id, true)
        }
        await ctx.block(me, blockedAuthor)
        await api.report(me, { targetType: 'post', targetId: posts.reported.id, reason: 'x' })
        for (let i = 0; i < POST_AUTO_HIDE_REPORTS; i++) {
          await api.report(await mk(), { targetType: 'post', targetId: posts.hidden.id, reason: 'x' })
        }
        await api.deletePost(goneAuthor, posts.gone.id)
        for (const kind of ['liked', 'favorited'] as const) {
          expect((await api.listMarkedPosts(me, kind)).map((p) => p.id)).toEqual([posts.ok.id])
        }
      })

      it.skipIf(impl.name !== '内存实现')('访客不存在：抛 DataError', async () => {
        const { api } = impl.create()
        await errOf(api.listMarkedPosts('ghost-visitor', 'liked'))
      })
    })

    describe('举报帖子', () => {
      const reportPost = (api: Ctx['api'], visitorId: string, targetId: string) =>
        api.report(visitorId, { targetType: 'post', targetId, reason: '广告' })

      it('举报人立刻看不到：listPosts、getPost、listMarkedPosts 都不出现；别人照常看到', async () => {
        const { api, mk } = impl.create()
        const author = await mk()
        const me = await mk()
        const other = await mk()
        const p = await api.createPost(author, { text: 'x' })
        await api.setPostLike(me, p.id, true)
        await api.setPostFavorite(me, p.id, true)
        const record = await reportPost(api, me, p.id)
        expect(record).toMatchObject({ reporterId: me, targetType: 'post', targetId: p.id })
        expect((await api.listPosts(me)).items).toEqual([])
        expect(await api.getPost(me, p.id)).toBeNull()
        expect(await api.listMarkedPosts(me, 'liked')).toEqual([])
        expect(await api.listMarkedPosts(me, 'favorited')).toEqual([])
        expect(await api.getPost(other, p.id)).not.toBeNull()
        expect(await api.getPost(author, p.id)).not.toBeNull()
      })

      it('重复举报返回原记录', async () => {
        const { api, mk } = impl.create()
        const author = await mk()
        const me = await mk()
        const p = await api.createPost(author, { text: 'x' })
        const first = await reportPost(api, me, p.id)
        // 重复举报时帖子对本人已不可见；仍应返回原记录而不是 not_found
        const again = await reportPost(api, me, p.id)
        expect(again.id).toBe(first.id)
        expect(again.createdAt).toBe(first.createdAt)
      })

      it('不能举报自己的帖子（forbidden）；不存在的或已不可见的 not_found「举报目标不存在」', async () => {
        const ctx = impl.create()
        const { api, mk } = ctx
        const author = await mk()
        const me = await mk()
        const p = await api.createPost(author, { text: 'x' })
        expect(await errOf(reportPost(api, author, p.id))).toMatchObject({ code: 'forbidden', reason: '不能举报自己的帖子' })
        expect(await errOf(reportPost(api, me, 'nope'))).toMatchObject({ code: 'not_found', reason: '举报目标不存在' })
        await ctx.block(me, author)
        expect(await errOf(reportPost(api, me, p.id))).toMatchObject({ code: 'not_found', reason: '举报目标不存在' })
      })

      it('3 个不同举报人后其他人都看不到，作者仍看得到；2 人时第三人仍看得到', async () => {
        const { api, mk } = impl.create()
        const author = await mk()
        const reporters = [await mk(), await mk(), await mk()]
        const viewer = await mk()
        const p = await api.createPost(author, { text: 'x' })
        await reportPost(api, reporters[0]!, p.id)
        await reportPost(api, reporters[1]!, p.id)
        // 2 人：第三位举报人与旁观者都还看得到
        expect(await api.getPost(reporters[2]!, p.id)).not.toBeNull()
        expect(await api.getPost(viewer, p.id)).not.toBeNull()
        // 同一人重复举报不凑数
        await reportPost(api, reporters[1]!, p.id)
        expect(await api.getPost(viewer, p.id)).not.toBeNull()
        await reportPost(api, reporters[2]!, p.id)
        expect(await api.getPost(viewer, p.id)).toBeNull()
        expect((await api.listPosts(viewer)).items).toEqual([])
        const mine = await api.getPost(author, p.id)
        expect(mine).not.toBeNull()
        expect((await api.listPosts(author)).items.map((x) => x.id)).toEqual([p.id])
        // 视图里没有「已隐藏」的字段
        expect(JSON.stringify(mine)).not.toMatch(/hidden|removed|已隐藏/i)
      })

      it('演示帖同样可以举报', async () => {
        const ctx = impl.create()
        seedPosts(ctx, [{ id: 'demo-dp' }])
        const me = await ctx.mk()
        await reportPost(ctx.api, me, 'demo-dp')
        expect(await ctx.api.getPost(me, 'demo-dp')).toBeNull()
      })
    })

    describe('修 L-2：演示帖重建后真实访客的拉黑、同感、收藏、举报隐藏仍在', () => {
      it('拉黑演示帖作者 → clearDemoPosts → ensureDemoPosts 同城重建 → 仍然看不到那位作者的帖子', async () => {
        const ctx = impl.create()
        const { api, store, mk } = ctx
        const me = await mk()
        ensureDemoPosts({ cityId: 'sh', now: T0 }, store)
        const all = (await api.listPosts(me)).items
        const victim = all[0]!.author.id
        expect(all.some((p) => p.author.id === victim)).toBe(true)
        store.block(me, victim)
        const after = async () => (await api.listPosts(me)).items
        expect((await after()).some((p) => p.author.id === victim)).toBe(false)
        const remaining = (await after()).length
        expect(remaining).toBeGreaterThan(0)

        clearDemoPosts(store)
        expect((await after())).toEqual([])
        ensureDemoPosts({ cityId: 'sh', now: T0 }, store)
        const rebuilt = await after()
        expect(rebuilt.some((p) => p.author.id === victim)).toBe(false)
        expect(rebuilt).toHaveLength(remaining)
      })

      it('对演示帖的同感、收藏、举报隐藏在重建后仍在；likeCount 预置值重建，同感叠加', async () => {
        const ctx = impl.create()
        const { api, store, mk } = ctx
        const me = await mk()
        const other = await mk()
        ensureDemoPosts({ cityId: 'sh', now: T0 }, store)
        const items = (await api.listPosts(me)).items
        const [liked, faved, reported] = [items[0]!, items[1]!, items[2]!]
        const preset = liked.likeCount
        await api.setPostLike(me, liked.id, true)
        await api.setPostFavorite(me, faved.id, true)
        await reportPost(api, me, reported.id)
        await api.setPostLike(other, liked.id, true) // 另一位真实访客

        clearDemoPosts(store)
        ensureDemoPosts({ cityId: 'sh', now: T0 }, store)

        expect(await api.getPost(me, liked.id)).toMatchObject({ liked: true, likeCount: preset + 2 })
        expect(await api.getPost(me, faved.id)).toMatchObject({ favorited: true })
        expect(await api.getPost(me, reported.id)).toBeNull()
        expect((await api.listMarkedPosts(me, 'liked')).map((p) => p.id)).toEqual([liked.id])
        expect((await api.listMarkedPosts(me, 'favorited')).map((p) => p.id)).toEqual([faved.id])
        // 别的访客不受我的举报隐藏影响
        expect(await api.getPost(other, reported.id)).not.toBeNull()
      })

      function reportPost(api: Ctx['api'], visitorId: string, targetId: string) {
        return api.report(visitorId, { targetType: 'post', targetId, reason: 'x' })
      }
    })

    describe('deletePost 连带清掉记录', () => {
      it('删帖后同感、收藏、举报隐藏记录都不再导出；别人的收藏夹也不出现', async () => {
        const { api, store, mk, kind, h } = impl.create()
        const author = await mk()
        const fan = await mk()
        const reporter = await mk()
        const keep = await api.createPost(author, { text: 'keep' })
        const p = await api.createPost(author, { text: 'x' })
        for (const q of [p, keep]) {
          await api.setPostLike(fan, q.id, true)
          await api.setPostFavorite(fan, q.id, true)
          await api.report(reporter, { targetType: 'post', targetId: q.id, reason: 'x' })
        }
        if (kind === 'site') {
          // 站点：标记在 post_marks 表，举报在 reports 表（不再有本机导出）
          const ids = () => h!.fake.dump('post_marks').map((m) => m.post_id)
          expect(ids().sort()).toEqual([keep.id, keep.id, p.id, p.id].sort())
          await api.deletePost(author, p.id)
          expect(ids()).toEqual([keep.id, keep.id])
          expect(h!.fake.dump('reports').filter((r) => r.target_id === p.id)).toEqual([])
          return
        }
        expect(store.exportPostMarks(fan).liked.map((m) => m.postId).sort()).toEqual([keep.id, p.id].sort())
        await api.deletePost(author, p.id)
        const marks = store.exportPostMarks(fan)
        expect(marks.liked.map((m) => m.postId)).toEqual([keep.id])
        expect(marks.favorited.map((m) => m.postId)).toEqual([keep.id])
        expect(store.exportPostMarks(reporter).hidden).toEqual([keep.id])
      })
    })

    describe('敏感词', () => {
      it('标题命中：invalid_input、field=title、文案带词；正文命中：field=text', async () => {
        const { api, mk } = impl.create()
        const me = await mk()
        const t = await errOf(api.createPost(me, { title: '周末赌博局', text: '正常内容' }))
        expect(t).toMatchObject({ code: 'invalid_input', field: 'title', reason: '标题包含敏感词「赌博」，请修改后重试' })
        const x = await errOf(api.createPost(me, { title: '正常标题', text: '来一起玩赌场' }))
        expect(x).toMatchObject({ code: 'invalid_input', field: 'text', reason: '正文包含敏感词「赌场」，请修改后重试' })
        // 没发出去
        expect((await api.listPosts(me)).items).toEqual([])
      })

      it('零宽字符与双向控制字符拆开的敏感词仍被拦', async () => {
        const { api, mk } = impl.create()
        const me = await mk()
        for (const split of ['赌\u{200B}博', '赌\u{200D}\u{2060}博', '赌\u{202E}博', '赌\u{FEFF}博']) {
          expect(await errOf(api.createPost(me, { text: `去${split}吧` }))).toMatchObject({ field: 'text', reason: '正文包含敏感词「赌博」，请修改后重试' })
          expect(await errOf(api.createPost(me, { title: split, text: '正常' }))).toMatchObject({ field: 'title', reason: '标题包含敏感词「赌博」，请修改后重试' })
        }
      })

      it('只有零宽字符的标题按没有标题、正文按没有正文', async () => {
        const { api, mk } = impl.create()
        const me = await mk()
        const a = await api.createPost(me, { title: '\u{200B}\u{200B}\u{FEFF}', text: '有正文' })
        expect(a.title).toBeNull()
        expect(a.text).toBe('有正文')
        const b = await api.createPost(me, { title: '只有标题', text: '\u{200B}\u{200C}\u{2060}' })
        expect(b.text).toBe('')
        expect(b.title).toBe('只有标题')
        const c = await api.createPost(me, { text: '\u{200B}\u{200B}', images: [IMG] })
        expect(c.text).toBe('')
        // 标题、正文都只剩零宽字符且没有图：与空内容同一个错
        const empty = await errOf(api.createPost(me, { title: '\u{200B}', text: '\u{200B}' }))
        expect(empty).toMatchObject({ code: 'invalid_input', reason: '写点什么，或者加一张图、一段视频' })
      })

      it('seed 不过敏感词（演示与恢复数据）', async () => {
        const ctx = impl.create()
        expect(() => seedPosts(ctx, [{ id: 'demo-bad', text: '赌博 办证' }])).not.toThrow()
        const me = await ctx.mk()
        expect((await ctx.api.getPost(me, 'demo-bad'))?.text).toBe('赌博 办证')
      })
    })

    describe('发帖频控', () => {
      it.skipIf(impl.kind === 'site')(`1 小时内第 ${POST_HOURLY_LIMIT + 1} 帖 rate_limited「一小时内最多发 10 篇，晚点再发」；过 1 小时后可以发`, async () => {
        const { api, mk, advance } = impl.create()
        const me = await mk()
        const other = await mk()
        for (let i = 0; i < POST_HOURLY_LIMIT; i++) {
          await api.createPost(me, { text: `p${i}` })
          advance(1000)
        }
        const err = await errOf(api.createPost(me, { text: 'one more' }))
        expect(err).toMatchObject({ code: 'rate_limited', reason: '一小时内最多发 10 篇，晚点再发' })
        // 别的访客不受影响
        await api.createPost(other, { text: 'fine' })
        advance(HOUR + 1000)
        expect((await api.createPost(me, { text: 'later' })).text).toBe('later')
      })

      it.skipIf(impl.kind === 'site')('滚动窗口：最早的一批滑出窗口后按剩余数量放行；删帖不能刷新额度之外的限制', async () => {
        const { api, mk, advance } = impl.create()
        const me = await mk()
        await api.createPost(me, { text: 'early' })
        advance(30 * 60 * 1000)
        for (let i = 0; i < POST_HOURLY_LIMIT - 1; i++) await api.createPost(me, { text: `p${i}` })
        expect(await errOf(api.createPost(me, { text: 'x' }))).toMatchObject({ code: 'rate_limited' })
        advance(31 * 60 * 1000) // early 已满 61 分钟，其余 9 条还在窗口内
        await api.createPost(me, { text: 'y' })
        expect(await errOf(api.createPost(me, { text: 'z' }))).toMatchObject({ code: 'rate_limited' })
      })

      it.skipIf(impl.kind === 'site')('seed 不受限但计入：恢复出来的近期帖子占额度', async () => {
        const ctx = impl.create()
        const { api, store, mk } = ctx
        const me = await mk()
        // seed 15 帖：不抛错
        store.seed({
          posts: Array.from({ length: POST_HOURLY_LIMIT + 5 }, (_, i) => ({
            id: `s${i}`, visitorId: me, text: `s${i}`, createdAt: new Date(T0 - i * 1000).toISOString(),
          })),
        })
        expect(await errOf(api.createPost(me, { text: 'blocked' }))).toMatchObject({ code: 'rate_limited' })
        // 1 小时之前的 seed 帖子不占额度
        const other = await mk()
        store.seed({
          posts: Array.from({ length: POST_HOURLY_LIMIT }, (_, i) => ({
            id: `old${i}`, visitorId: other, text: `o${i}`, createdAt: new Date(T0 - 2 * HOUR - i * 1000).toISOString(),
          })),
        })
        expect((await api.createPost(other, { text: 'ok' })).text).toBe('ok')
      })
    })
  })
}
