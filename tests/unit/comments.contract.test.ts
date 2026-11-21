/**
 * M3.5-3b 评论与回复契约（DATA §26.1）：内存实现与站点适配器（评论走本机）同一组用例。
 * 测试源码里的不可见字符一律写 \u 转义。
 */
import { describe, expect, it } from 'vitest'

import {
  COMMENTS_LIMIT_MAX,
  COMMENT_HOURLY_LIMIT,
  COMMENT_MINUTE_LIMIT,
  COMMENT_REPLIES_PREVIEW,
  COMMENT_TEXT_MAX,
  normalizeCommentText,
  type CommentView,
  type MemoryStoreComments,
} from '@/data/store'
import { IMPLS, T0, errOf, type Ctx } from '../support/posts-impl'

const MIN = 60_000
const iso = (ms: number) => new Date(ms).toISOString()

const asComments = (ctx: Ctx) => ctx.store as unknown as MemoryStoreComments
const FORBIDDEN_KEYS = /report|hidden|hide|reporter|removed|举报|隐藏/i
const COORD_KEYS = ['lat', 'lng', 'latitude', 'longitude', 'lon', 'coords', 'location', 'position', 'geo', 'x', 'y', 'cellLat', 'cellLng']

function keysDeep(value: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(value)) value.forEach((v) => keysDeep(v, out))
  else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) { out.add(k); keysDeep(v, out) }
  return out
}

/** 翻完一帖的全部一级评论（逐页），返回所有页的线程 */
async function allThreads(ctx: Ctx, viewer: string, postId: string, limit?: number) {
  const threads: Awaited<ReturnType<Ctx['api']['listComments']>>['threads'] = []
  let cursor: string | undefined
  for (let i = 0; i < 200; i++) {
    const page = await ctx.api.listComments(viewer, postId, { cursor, limit })
    threads.push(...page.threads)
    if (page.nextCursor === null) return { threads, total: page.total }
    cursor = page.nextCursor
  }
  throw new Error('翻页没有终点')
}

async function allReplies(ctx: Ctx, viewer: string, topId: string, limit?: number): Promise<CommentView[]> {
  const out: CommentView[] = []
  let cursor: string | undefined
  for (let i = 0; i < 200; i++) {
    const page = await ctx.api.listReplies(viewer, topId, { cursor, limit })
    out.push(...page.replies)
    if (page.nextCursor === null) return out
    cursor = page.nextCursor
  }
  throw new Error('翻页没有终点')
}

/**
 * 对一位查看者核对「计数 = 实际能翻到的条数」：commentCount、total、各组 replyCount 之和加一级数、翻完所有页拿到的条数四者相同；
 * 预览是该组回复的前缀；没有重复。返回该查看者能看到的全部评论 id（帖子不可见时返回 null）
 */
async function audit(ctx: Ctx, viewer: string, postId: string, limit = 50): Promise<Set<string> | null> {
  const post = await ctx.api.getPost(viewer, postId)
  if (post === null) {
    expect(await errOf(ctx.api.listComments(viewer, postId))).toMatchObject({ code: 'not_found' })
    return null
  }
  const { threads, total } = await allThreads(ctx, viewer, postId, limit)
  const ids: string[] = []
  let replySum = 0
  for (const thread of threads) {
    ids.push(thread.comment.id)
    expect(thread.comment.parentId).toBeNull()
    const replies = await allReplies(ctx, viewer, thread.comment.id, limit)
    expect(replies.length, `回复总数 ${thread.comment.id}`).toBe(thread.replyCount)
    expect(thread.replies.map((r) => r.id)).toEqual(replies.slice(0, COMMENT_REPLIES_PREVIEW).map((r) => r.id))
    for (const r of replies) expect(r.parentId).toBe(thread.comment.id)
    replySum += thread.replyCount
    ids.push(...replies.map((r) => r.id))
  }
  expect(new Set(ids).size, '不重复').toBe(ids.length)
  expect(post.commentCount, 'commentCount').toBe(ids.length)
  expect(total, 'total').toBe(ids.length)
  expect(threads.length + replySum, '一级数加回复数').toBe(ids.length)
  return new Set(ids)
}

// M3.5-4c 起站点帖的评论与回复也走站点（DATA §30）：内存实现与站点适配器跑同一组评论契约
for (const impl of IMPLS) {
  describe(`${impl.name}：评论与回复契约（DATA §26.1、§30）`, () => {
    /** 一帖、一位作者、若干访客 */
    async function setup(n = 6) {
      const ctx = impl.create()
      const author = await ctx.mk()
      const people: string[] = []
      for (let i = 0; i < n; i++) people.push(await ctx.mk())
      const post = await ctx.api.createPost(author, { text: '帖子' })
      return { ctx, api: ctx.api, author, people, post, postId: post.id }
    }

    /** 批量造评论（内存走 store.seed，站点直接写入假数据库 post_comments，供翻页用例用） */
    async function seedComments(
      ctx: Ctx,
      postId: string,
      rows: Array<{ id: string; visitorId: string; parentId?: string | null; text: string; createdAt: string }>,
    ) {
      if (ctx.kind === 'memory') {
        ctx.store.seed({ comments: rows.map((r) => ({ ...r, postId })) })
        return
      }
      const client = ctx.h!.fake.client as { from: (t: string) => { insert: (v: unknown) => Promise<unknown>; update: (v: unknown) => { eq: (c: string, val: unknown) => Promise<unknown> } } }
      for (const r of rows) {
        await client.from('post_comments').insert({
          id: r.id,
          post_id: postId,
          author_id: r.visitorId,
          parent_id: r.parentId ?? null,
          reply_to_id: null,
          text: r.text,
          auto_hidden: false,
          created_at: r.createdAt,
        })
      }
      const total = ctx.h!.fake.dump('post_comments').filter((r) => r.post_id === postId).length
      await client.from('posts').update({ comment_count: total }).eq('id', postId)
    }

    describe('回复归组', () => {
      it('一级评论 parentId/replyTo 为 null；回复一级评论挂在它下面；回复某条回复仍挂在同一条一级评论下并带 replyTo', async () => {
        const { ctx, api, author, people: [b, c, d], postId } = await setup()
        const top = await api.createComment(b!, { postId, text: '一级' })
        expect(top).toMatchObject({ postId, parentId: null, replyTo: null, text: '一级', isMine: true, isDemo: false })
        expect(top.author.id).toBe(b)
        ctx.advance(1000)
        const r1 = await api.createComment(c!, { postId, text: '回复一级', replyToId: top.id })
        expect(r1).toMatchObject({ parentId: top.id, replyTo: null, isMine: true })
        ctx.advance(1000)
        const r2 = await api.createComment(d!, { postId, text: '回复回复', replyToId: r1.id })
        expect(r2.parentId).toBe(top.id)
        expect(r2.replyTo?.id).toBe(c)
        ctx.advance(1000)
        const r3 = await api.createComment(b!, { postId, text: '回复自己的回复链', replyToId: r2.id })
        expect(r3.parentId).toBe(top.id)
        expect(r3.replyTo?.id).toBe(d)
        // 帖子作者可以评论自己的帖子、回复自己的评论
        const own = await api.createComment(author, { postId, text: '作者自评' })
        const ownReply = await api.createComment(author, { postId, text: '自己回自己', replyToId: own.id })
        expect(ownReply).toMatchObject({ parentId: own.id, replyTo: null })
        // 列表里的归组与查看者视角
        const page = await api.listComments(c!, postId)
        const thread = page.threads.find((t) => t.comment.id === top.id)!
        expect(thread.replyCount).toBe(3)
        expect(thread.replies.map((r) => r.id)).toEqual([r1.id, r2.id, r3.id])
        expect(thread.replies[0]).toMatchObject({ isMine: true })
        expect(thread.replies[1]).toMatchObject({ isMine: false, replyTo: expect.objectContaining({ id: c }) })
        // 置空与 undefined 都按一级评论
        const viaNull = await api.createComment(c!, { postId, text: 'null 也行', replyToId: null })
        expect(viaNull.parentId).toBeNull()
      })

      it('回复目标不属于这条帖子、不存在或对调用者不可见：not_found「评论不存在」', async () => {
        const { ctx, api, author, people: [b, c, d], postId } = await setup()
        const otherPost = await api.createPost(author, { text: '另一帖' })
        const foreign = await api.createComment(b!, { postId: otherPost.id, text: '别帖的评论' })
        const top = await api.createComment(b!, { postId, text: '本帖' })
        const reply = await api.createComment(c!, { postId, text: '回复', replyToId: top.id })
        // 别的帖子的评论、不存在的 id
        for (const replyToId of [foreign.id, 'nope']) {
          expect(await errOf(api.createComment(d!, { postId, text: 'x', replyToId }))).toMatchObject({ code: 'not_found', reason: '评论不存在' })
        }
        // 不可见：d 举报了 top，之后 d 看不到 top；也看不到 top 下的回复
        await api.report(d!, { targetType: 'comment', targetId: top.id, reason: 'x' })
        for (const replyToId of [top.id, reply.id]) {
          expect(await errOf(api.createComment(d!, { postId, text: 'x', replyToId }))).toMatchObject({ code: 'not_found', reason: '评论不存在' })
        }
        void ctx
        // 帖子不可见：not_found「帖子不存在」，且先于回复目标
        expect(await errOf(api.createComment(d!, { postId: 'ghost-post', text: 'x', replyToId: 'nope' }))).toMatchObject({ code: 'not_found', reason: '帖子不存在' })
      })

      it('校验顺序：帖子 → 回复目标 → 文本（空文本遇上错的回复目标先报 not_found）', async () => {
        const { api, people: [b], postId } = await setup()
        expect(await errOf(api.createComment(b!, { postId, text: '', replyToId: 'nope' }))).toMatchObject({ code: 'not_found', reason: '评论不存在' })
        expect(await errOf(api.createComment(b!, { postId: 'nope', text: '' }))).toMatchObject({ code: 'not_found', reason: '帖子不存在' })
        expect(await errOf(api.createComment(b!, { postId, text: '' }))).toMatchObject({ code: 'invalid_input', field: 'comment' })
      })

      it.skipIf(impl.name !== '内存实现')('访客不存在：unauthorized', async () => {
        const { api, postId } = await setup(1)
        expect(await errOf(api.createComment('ghost-visitor', { postId, text: 'x' }))).toMatchObject({ code: 'unauthorized' })
      })
    })

    describe('可见性与计数一致', () => {
      it('举报、满 3 人、拉黑、父评论不可见：每位访客的 commentCount、total、replyCount 之和与翻完的条数一致', async () => {
        const { ctx, api, author, people, postId } = await setup(6)
        const [b, c, d, e, f, g] = people as [string, string, string, string, string, string]
        const tick = () => ctx.advance(1000)
        const t1 = await api.createComment(b, { postId, text: 't1' }); tick()
        const r1 = await api.createComment(c, { postId, text: 'r1', replyToId: t1.id }); tick()
        const r2 = await api.createComment(d, { postId, text: 'r2', replyToId: r1.id }); tick()
        const r3 = await api.createComment(b, { postId, text: 'r3', replyToId: t1.id }); tick()
        const t2 = await api.createComment(c, { postId, text: 't2' }); tick()
        const r4 = await api.createComment(e, { postId, text: 'r4', replyToId: t2.id }); tick()
        const t3 = await api.createComment(author, { postId, text: 't3' })
        const everyone = [author, b, c, d, e, f, g]
        const all = [t1, r1, r2, r3, t2, r4, t3].map((x) => x.id)
        const idsOf = async (viewer: string) => audit(ctx, viewer, postId, 3)

        for (const v of everyone) expect(await idsOf(v), `初始 ${v}`).toEqual(new Set(all))

        // 举报：f 举报 t1 → f 看不到 t1 与它下面所有回复；别人照旧（作者 b 也照旧）
        await api.report(f, { targetType: 'comment', targetId: t1.id, reason: '广告' })
        expect(await idsOf(f)).toEqual(new Set([t2.id, r4.id, t3.id]))
        for (const v of everyone.filter((x) => x !== f)) expect(await idsOf(v)).toEqual(new Set(all))

        // 举报一条回复：g 举报 r1 → g 看不到 r1；r2（回复 r1）仍在，但 replyTo 不再透出 r1 的作者
        await api.report(g, { targetType: 'comment', targetId: r1.id, reason: '广告' })
        expect(await idsOf(g)).toEqual(new Set(all.filter((id) => id !== r1.id)))
        const gThread = (await api.listComments(g, postId)).threads.find((t) => t.comment.id === t1.id)!
        const gR2 = (await allReplies(ctx, g, t1.id)).find((r) => r.id === r2.id)!
        expect(gR2.replyTo).toBeNull()
        expect(gThread.replyCount).toBe(2)
        expect((await allReplies(ctx, d, t1.id)).find((r) => r.id === r2.id)!.replyTo?.id).toBe(c)

        // 满 3 个不同举报人：对旁人隐藏，作者仍可见；2 人时都还可见
        await api.report(author, { targetType: 'comment', targetId: t2.id, reason: 'x' })
        await api.report(d, { targetType: 'comment', targetId: t2.id, reason: 'x' })
        await api.report(d, { targetType: 'comment', targetId: t2.id, reason: 'x' }) // 同一人重复不凑数
        expect(await idsOf(b)).toContain(t2.id)
        await api.report(g, { targetType: 'comment', targetId: t2.id, reason: 'x' })
        for (const v of [b, e, f]) {
          const ids = (await idsOf(v))!
          expect(ids.has(t2.id), `旁人 ${v} 看不到 t2`).toBe(false)
          expect(ids.has(r4.id), `t2 不可见则 r4 不可见 ${v}`).toBe(false)
        }
        const authorSees = (await idsOf(c))!
        expect(authorSees.has(t2.id) && authorSees.has(r4.id)).toBe(true)
        // r4 的作者 e 也被牵连看不到（父评论不可见），但 e 自己的帖子视角不变
        expect((await api.getPost(e, postId))!.commentCount).toBe((await idsOf(e))!.size)

        // 拉黑（任一方向）：b 拉黑 d → b 看不到 d 的 r2；d 也看不到 b 的评论及其下所有
        await ctx.block(b, d)
        expect((await idsOf(b))!.has(r2.id)).toBe(false)
        const dIds = (await idsOf(d))!
        for (const id of [t1.id, r1.id, r2.id, r3.id]) expect(dIds.has(id), `d 看不到 ${id}`).toBe(false)
        // 其余访客不受影响，且每个人的计数仍与翻到的条数一致（audit 内已断言）
        for (const v of everyone) await idsOf(v)
      })

      it('任何视图里没有举报数、是否被隐藏、谁举报过的字段', async () => {
        const { api, author, people: [b, c, d], postId } = await setup()
        const top = await api.createComment(b!, { postId, text: 'x' })
        await api.createComment(c!, { postId, text: 'y', replyToId: top.id })
        await api.report(d!, { targetType: 'comment', targetId: top.id, reason: 'x' })
        const views = [
          await api.getPost(author, postId),
          await api.listComments(author, postId),
          await api.listComments(d!, postId),
          await api.listReplies(author, top.id),
        ]
        for (const view of views) for (const key of keysDeep(view)) expect(key, `出现字段 ${key}`).not.toMatch(FORBIDDEN_KEYS)
        expect(JSON.stringify(views)).not.toMatch(/已隐藏|举报/)
        expect(Object.keys(top).sort()).toEqual(['author', 'createdAt', 'id', 'isDemo', 'isMine', 'parentId', 'postId', 'replyTo', 'text'])
      })

      it('帖子不可见（被拉黑、被举报隐藏）：评论读写全部 not_found「帖子不存在」，评论本身 not_found「评论不存在」', async () => {
        const { ctx, api, author, people: [b, c], postId } = await setup()
        const top = await api.createComment(b!, { postId, text: 'x' })
        await ctx.block(c!, author)
        expect(await errOf(api.listComments(c!, postId))).toMatchObject({ code: 'not_found', reason: '帖子不存在' })
        expect(await errOf(api.createComment(c!, { postId, text: 'x' }))).toMatchObject({ code: 'not_found', reason: '帖子不存在' })
        expect(await errOf(api.listReplies(c!, top.id))).toMatchObject({ code: 'not_found', reason: '评论不存在' })
        expect(await errOf(api.report(c!, { targetType: 'comment', targetId: top.id, reason: 'x' }))).toMatchObject({ code: 'not_found', reason: '举报目标不存在' })
        expect(await errOf(api.deleteComment(c!, top.id))).toMatchObject({ code: 'not_found', reason: '评论不存在' })
      })

      it('举报评论：本人已举报返回原记录；自己的评论 forbidden「不能举报自己的评论」；不存在 not_found「举报目标不存在」', async () => {
        const { api, people: [b, c], postId } = await setup()
        const top = await api.createComment(b!, { postId, text: 'x' })
        const first = await api.report(c!, { targetType: 'comment', targetId: top.id, reason: '广告' })
        expect(first).toMatchObject({ reporterId: c, targetType: 'comment', targetId: top.id })
        const again = await api.report(c!, { targetType: 'comment', targetId: top.id, reason: '广告' })
        expect(again.id).toBe(first.id)
        expect(await errOf(api.report(b!, { targetType: 'comment', targetId: top.id, reason: 'x' }))).toMatchObject({ code: 'forbidden', reason: '不能举报自己的评论' })
        expect(await errOf(api.report(c!, { targetType: 'comment', targetId: 'nope', reason: 'x' }))).toMatchObject({ code: 'not_found', reason: '举报目标不存在' })
      })
    })

    describe('删除', () => {
      it('只能删自己的：别人的看得到 forbidden「只能删除自己的评论」（含帖子作者）；看不到或不存在 not_found「评论不存在」', async () => {
        const { api, author, people: [b, c, d], postId } = await setup()
        const top = await api.createComment(b!, { postId, text: 'x' })
        expect(await errOf(api.deleteComment(c!, top.id))).toMatchObject({ code: 'forbidden', reason: '只能删除自己的评论' })
        expect(await errOf(api.deleteComment(author, top.id))).toMatchObject({ code: 'forbidden', reason: '只能删除自己的评论' })
        await api.report(d!, { targetType: 'comment', targetId: top.id, reason: 'x' })
        expect(await errOf(api.deleteComment(d!, top.id))).toMatchObject({ code: 'not_found', reason: '评论不存在' })
        expect(await errOf(api.deleteComment(c!, 'nope'))).toMatchObject({ code: 'not_found', reason: '评论不存在' })
        // 没被删
        expect((await api.getPost(c!, postId))!.commentCount).toBe(1)
        await api.deleteComment(b!, top.id)
        expect((await api.getPost(c!, postId))!.commentCount).toBe(0)
        // 已不存在 → not_found（非幂等）
        expect(await errOf(api.deleteComment(b!, top.id))).toMatchObject({ code: 'not_found', reason: '评论不存在' })
      })

      it('删一级评论连带删它下面的全部回复（含别人的）；删回复只删它自己；其余组与计数不受影响', async () => {
        const { ctx, api, people: [b, c, d], postId } = await setup()
        const keep = await api.createComment(d!, { postId, text: '留下' })
        ctx.advance(1000)
        const top = await api.createComment(b!, { postId, text: '一级' })
        ctx.advance(1000)
        const r1 = await api.createComment(c!, { postId, text: 'r1', replyToId: top.id })
        ctx.advance(1000)
        const r2 = await api.createComment(d!, { postId, text: 'r2', replyToId: r1.id })
        ctx.advance(1000)
        await api.deleteComment(c!, r1.id) // 删回复：只删这一条
        expect(await audit(ctx, b!, postId)).toEqual(new Set([keep.id, top.id, r2.id]))
        expect((await allReplies(ctx, b!, top.id)).find((r) => r.id === r2.id)!.replyTo).toBeNull() // 被回复的已不在
        await api.deleteComment(b!, top.id)
        expect(await audit(ctx, b!, postId)).toEqual(new Set([keep.id]))
        expect(await errOf(api.deleteComment(d!, r2.id))).toMatchObject({ code: 'not_found' })
        expect(await errOf(api.listReplies(b!, top.id))).toMatchObject({ code: 'not_found', reason: '评论不存在' })
        // 内存实现专属：别人的回复也不再导出；站点：假库里只剩 keep
        if (impl.kind === 'memory') {
          expect(asComments(ctx).exportComments(d!).mine.map((m) => m.id)).toEqual([keep.id])
        } else {
          expect(ctx.h!.fake.dump('post_comments').map((r) => r.id)).toEqual([keep.id])
        }
      })

      it('删帖连带删评论与评论举报记录；其他帖子的评论不动', async () => {
        const { ctx, api, author, people: [b, c, d], postId } = await setup()
        const other = await api.createPost(author, { text: '另一帖' })
        const top = await api.createComment(b!, { postId, text: 'x' })
        await api.createComment(c!, { postId, text: 'y', replyToId: top.id })
        const kept = await api.createComment(b!, { postId: other.id, text: '别帖' })
        await api.report(d!, { targetType: 'comment', targetId: top.id, reason: 'x' })
        await api.deletePost(author, postId)
        expect(await errOf(api.listComments(b!, postId))).toMatchObject({ code: 'not_found' })
        expect(await errOf(api.deleteComment(b!, top.id))).toMatchObject({ code: 'not_found' })
        expect(await errOf(api.report(c!, { targetType: 'comment', targetId: top.id, reason: 'x' }))).toMatchObject({ code: 'not_found' })
        if (impl.kind === 'memory') {
          const out = asComments(ctx).exportComments(b!)
          expect(out.mine.map((m) => m.id)).toEqual([kept.id])
          expect(asComments(ctx).exportComments(c!)).toEqual({ mine: [], hidden: [] })
          expect(asComments(ctx).exportComments(d!).hidden).toEqual([])
        } else {
          expect(ctx.h!.fake.dump('post_comments').map((r) => r.id)).toEqual([kept.id])
          expect(ctx.h!.fake.dump('reports').filter((r) => r.target_type === 'comment')).toEqual([])
        }
        expect(await audit(ctx, d!, other.id)).toEqual(new Set([kept.id]))
      })
    })

    describe('游标翻页', () => {
      /** 在一帖下 seed n 条一级评论（含同刻并列），返回按「新的在前、同刻按 id」排好的 id 与作者 */
      async function seedTops(n: number) {
        const s = await setup(4)
        const authors = s.people
        const rows = Array.from({ length: n }, (_, i) => ({
          id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
          visitorId: authors[i % authors.length]!,
          // 第 10、11 条同刻，检验同刻按 id
          createdAt: iso(T0 + 1000 + (i === 11 ? 10 : i) * 1000),
        }))
        await seedComments(s.ctx, s.postId, rows.map((r) => ({ ...r, text: `评论 ${r.id}` })))
        s.ctx.advance(10 * 60_000)
        const order = [...rows].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || (a.id < b.id ? -1 : 1))
        return { ...s, rows, order }
      }

      it('一级评论 27 条按 limit 7 逐页翻完：新的在前，同刻按 id，不重不漏；total 在每页都相同', async () => {
        const { ctx, people, postId, order } = await seedTops(27)
        const seen: string[] = []
        let cursor: string | undefined
        const totals = new Set<number>()
        let pages = 0
        for (;;) {
          const page = await ctx.api.listComments(people[0]!, postId, { cursor, limit: 7 })
          seen.push(...page.threads.map((t) => t.comment.id))
          totals.add(page.total)
          pages += 1
          if (page.nextCursor === null) break
          expect(page.threads).toHaveLength(7)
          cursor = page.nextCursor
        }
        expect(seen).toEqual(order.map((r) => r.id))
        expect(pages).toBe(4)
        expect([...totals]).toEqual([27])
        // 默认页大小 20
        expect((await ctx.api.listComments(people[0]!, postId)).threads).toHaveLength(20)
      })

      it('翻页中途：有人新发评论、删掉游标那条、删掉一条还没翻到的，后面的页不重不漏', async () => {
        const { ctx, api, people, postId, order, rows } = await seedTops(27)
        const viewer = people[0]!
        const first = await api.listComments(viewer, postId, { limit: 7 })
        const seen = first.threads.map((t) => t.comment.id)
        expect(seen).toEqual(order.slice(0, 7).map((r) => r.id))
        const authorOf = (id: string) => rows.find((r) => r.id === id)!.visitorId
        const cursorItem = seen[6]!
        const unseen = order[15]!.id
        await api.deleteComment(authorOf(cursorItem), cursorItem)
        await api.deleteComment(authorOf(unseen), unseen)
        const fresh = await api.createComment(people[1]!, { postId, text: '翻页中新发的' })
        const rest: string[] = []
        let cursor = first.nextCursor
        while (cursor !== null) {
          const page = await api.listComments(viewer, postId, { cursor, limit: 7 })
          rest.push(...page.threads.map((t) => t.comment.id))
          cursor = page.nextCursor
        }
        expect(rest).toEqual(order.slice(7).map((r) => r.id).filter((id) => id !== unseen))
        expect(rest).not.toContain(fresh.id) // 新的在最前，已越过游标
        expect(new Set([...seen, ...rest]).size).toBe(seen.length + rest.length)
        // 翻完后重新核对一遍
        expect(await audit(ctx, viewer, postId, 7)).toEqual(new Set([fresh.id, ...order.map((r) => r.id).filter((id) => id !== cursorItem && id !== unseen)]))
      })

      it('回复同理：listReplies 升序翻完不重不漏；中途删游标那条、删未翻到的、新增回复都不重不漏；预览是前 3 条', async () => {
        const { ctx, api, people, postId } = await setup(4)
        const top = await api.createComment(people[0]!, { postId, text: '一级' })
        const rows = Array.from({ length: 26 }, (_, i) => ({
          id: `00000000-0000-4000-8001-${String(i).padStart(12, '0')}`,
          visitorId: people[(i % 3) + 1]!,
          parentId: top.id,
          createdAt: iso(T0 + 1000 + (i === 5 ? 4 : i) * 1000), // 第 4、5 条同刻
        }))
        await seedComments(ctx, postId, rows.map((r) => ({ ...r, text: `回复 ${r.id}` })))
        ctx.advance(10 * 60_000)
        const order = [...rows].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || (a.id < b.id ? -1 : 1))
        const viewer = people[1]!
        const thread = (await api.listComments(viewer, postId)).threads[0]!
        expect(thread.replyCount).toBe(26)
        expect(thread.replies.map((r) => r.id)).toEqual(order.slice(0, 3).map((r) => r.id))
        expect((await api.listReplies(viewer, top.id)).replies).toHaveLength(20) // 默认 20
        const page1 = await api.listReplies(viewer, top.id, { limit: 6 })
        const seen = page1.replies.map((r) => r.id)
        expect(seen).toEqual(order.slice(0, 6).map((r) => r.id))
        const authorOf = (id: string) => rows.find((r) => r.id === id)!.visitorId
        const cursorItem = seen[5]!
        const unseen = order[12]!.id
        await api.deleteComment(authorOf(cursorItem), cursorItem)
        await api.deleteComment(authorOf(unseen), unseen)
        ctx.advance(1000)
        const fresh = await api.createComment(people[3]!, { postId, text: '新回复', replyToId: top.id })
        const rest: string[] = []
        let cursor = page1.nextCursor
        while (cursor !== null) {
          const page = await api.listReplies(viewer, top.id, { cursor, limit: 6 })
          rest.push(...page.replies.map((r) => r.id))
          cursor = page.nextCursor
        }
        expect(rest).toEqual([...order.slice(6).map((r) => r.id).filter((id) => id !== unseen), fresh.id])
        expect(await audit(ctx, viewer, postId, 6)).not.toBeNull()
      })

      it('非法游标 invalid_input「分页参数不正确」；null 游标与 null replyToId 都接受', async () => {
        const { ctx, api, people, postId } = await seedTops(3)
        const top = (await api.listComments(people[0]!, postId)).threads[0]!.comment
        for (const cursor of ['', 'abc', '12345', 'x.y', '-1.a', '1e3.a', `${'1'.repeat(16)}.a`, `1.${'a'.repeat(65)}`, 'a'.repeat(101), '1.\u0000'.slice(0, 2)]) {
          for (const call of [() => api.listComments(people[0]!, postId, { cursor }), () => api.listReplies(people[0]!, top.id, { cursor })]) {
            expect(await errOf(call()), JSON.stringify(cursor)).toMatchObject({ code: 'invalid_input', reason: '分页参数不正确' })
          }
        }
        expect(await errOf(api.listComments(people[0]!, postId, { cursor: 123 as never }))).toMatchObject({ code: 'invalid_input' })
        expect((await api.listComments(people[0]!, postId, { cursor: null })).threads).toHaveLength(3)
        expect((await api.listReplies(people[0]!, top.id, { cursor: null })).replies).toEqual([])
        void ctx
      })

      it(`limit 夹在 1–${COMMENTS_LIMIT_MAX}（0、负数、小数、超大）；listReplies 同样`, async () => {
        const { ctx, api, people, postId, order } = await seedTops(60)
        const v = people[0]!
        const lens = async (limit: number) => (await api.listComments(v, postId, { limit })).threads.length
        expect(await lens(1)).toBe(1)
        expect(await lens(0)).toBe(1)
        expect(await lens(-5)).toBe(1)
        expect(await lens(2.9)).toBe(2)
        expect(await lens(50)).toBe(50)
        expect(await lens(51)).toBe(50)
        expect(await lens(100000)).toBe(50)
        const topId = order[0]!.id
        await seedComments(
          ctx,
          postId,
          Array.from({ length: 60 }, (_, i) => ({
            id: `00000000-0000-4000-8002-${String(i).padStart(12, '0')}`,
            visitorId: people[1]!,
            parentId: topId,
            text: `r${i}`,
            createdAt: iso(T0 + 1000 + i),
          })),
        )
        const rl = async (limit: number) => (await api.listReplies(v, topId, { limit })).replies.length
        expect(await rl(0)).toBe(1)
        expect(await rl(-1)).toBe(1)
        expect(await rl(51)).toBe(50)
        expect(await rl(9999)).toBe(50)
        expect(COMMENTS_LIMIT_MAX).toBe(50)
      })

      it('listReplies 只接一级评论：传回复的 id 与不存在一样 not_found「评论不存在」', async () => {
        const { api, people: [b, c], postId } = await setup()
        const top = await api.createComment(b!, { postId, text: 'x' })
        const reply = await api.createComment(c!, { postId, text: 'y', replyToId: top.id })
        expect(await errOf(api.listReplies(b!, reply.id))).toMatchObject({ code: 'not_found', reason: '评论不存在' })
        expect(await errOf(api.listReplies(b!, 'nope'))).toMatchObject({ code: 'not_found', reason: '评论不存在' })
      })
    })

    describe('规整与校验', () => {
      it('normalizeCommentText：去不可见与双向控制字符、空白与换行并成一个空格、去首尾、按码点数字数', () => {
        expect(normalizeCommentText('  你好\n\n世界\t\t！  ')).toEqual({ text: '你好 世界 ！', length: 7 })
        expect(normalizeCommentText('a\u200Bb\u200Ec\u202Ed\uFEFFe\u2060f')).toEqual({ text: 'abcdef', length: 6 })
        expect(normalizeCommentText('\u200B\u200C\uFEFF')).toEqual({ text: '', length: 0 })
        expect(normalizeCommentText('   \n\t ')).toEqual({ text: '', length: 0 })
        expect(normalizeCommentText('\u200D\uFE0F')).toEqual({ text: '', length: 0 }) // 只剩表情胶水字符按空
        expect(normalizeCommentText('😀😀').length).toBe(2) // 按码点
        expect(normalizeCommentText(null)).toEqual({ text: '', length: 0 })
        expect(normalizeCommentText(42)).toEqual({ text: '', length: 0 })
        expect(normalizeCommentText('Ünïcödé テスト العربية 😀').text).toBe('Ünïcödé テスト العربية 😀')
      })

      it('空、只含不可见字符：invalid_input「评论不能为空」field=comment', async () => {
        const { api, people: [b], postId } = await setup()
        for (const text of ['', '   ', '\n\t\n', '\u200B\u200C\u200D\u2060\uFEFF', '\u202E\u202C', '\u200D\uFE0F']) {
          expect(await errOf(api.createComment(b!, { postId, text })), JSON.stringify(text)).toMatchObject({ code: 'invalid_input', field: 'comment', reason: '评论不能为空' })
        }
        expect(await errOf(api.createComment(b!, { postId, text: undefined as never }))).toMatchObject({ code: 'invalid_input', field: 'comment', reason: '评论不能为空' })
        expect((await api.getPost(b!, postId))!.commentCount).toBe(0)
      })

      it(`${COMMENT_TEXT_MAX} 字通过、${COMMENT_TEXT_MAX + 1} 字 invalid_input「最多 ${COMMENT_TEXT_MAX} 字」；不可见字符不占字数；按码点数`, async () => {
        const { ctx, api, people: [b, c, d], postId } = await setup()
        const ok = await api.createComment(b!, { postId, text: '字'.repeat(COMMENT_TEXT_MAX) })
        expect([...ok.text]).toHaveLength(COMMENT_TEXT_MAX)
        const over = await errOf(api.createComment(b!, { postId, text: '字'.repeat(COMMENT_TEXT_MAX + 1) }))
        expect(over).toMatchObject({ code: 'invalid_input', field: 'comment', reason: `最多 ${COMMENT_TEXT_MAX} 字` })
        // 200 个字符中间夹零宽字符：规整后仍是 200，通过，且存下来的不含零宽
        const zw = await api.createComment(c!, { postId, text: '字\u200B'.repeat(COMMENT_TEXT_MAX) })
        expect(zw.text).toBe('字'.repeat(COMMENT_TEXT_MAX))
        // 200 个表情（每个 2 个 UTF-16 单元）按 200 字
        const emoji = await api.createComment(d!, { postId, text: '😀'.repeat(COMMENT_TEXT_MAX) })
        expect([...emoji.text]).toHaveLength(COMMENT_TEXT_MAX)
        expect(await errOf(api.createComment(d!, { postId, text: '😀'.repeat(COMMENT_TEXT_MAX + 1) }))).toMatchObject({ reason: `最多 ${COMMENT_TEXT_MAX} 字` })
        void ctx
      })

      it('换行并成空格、连续空白并一个、首尾去掉；非中文字符、表情与组合表情原样保留', async () => {
        const { ctx, api, people: [b], postId } = await setup()
        const a = await api.createComment(b!, { postId, text: '  第一行\n第二行\r\n\r\n\t第三行   末尾  ' })
        expect(a.text).toBe('第一行 第二行 第三行 末尾')
        ctx.advance(1000)
        const mixed = 'Привет 🙂 こんにちは مرحبا 👨\u200D👩\u200D👧 🇨🇳'
        const m = await api.createComment(b!, { postId, text: mixed })
        expect(m.text).toBe(mixed) // 表情用的零宽连接符与旗帜保留
        // 列表里读到的与返回的一致
        const listed = (await api.listComments(b!, postId)).threads.map((t) => t.comment.text)
        expect(listed).toEqual([mixed, '第一行 第二行 第三行 末尾'])
      })

      it('敏感词：invalid_input、field=comment、文案带词；零宽、双向控制字符、表情胶水拆开的照样拦；没发出去', async () => {
        const { api, people: [b], postId } = await setup()
        expect(await errOf(api.createComment(b!, { postId, text: '来一起赌博吧' }))).toMatchObject({
          code: 'invalid_input', field: 'comment', reason: '评论包含敏感词「赌博」，请修改后重试',
        })
        for (const split of ['赌\u200B博', '赌\u200D\u2060博', '赌\u202E博', '赌\uFEFF博', '赌\u200C\u200E博', '赌\u200D博', '赌\uFE0F博', '赌 博', '赌\n博', '赌\u2800博', '赌\u0301博', '赌\u17B4博']) {
          expect(await errOf(api.createComment(b!, { postId, text: `去${split}吧` })), JSON.stringify(split)).toMatchObject({
            code: 'invalid_input', field: 'comment', reason: '评论包含敏感词「赌博」，请修改后重试',
          })
        }
        expect((await api.getPost(b!, postId))!.commentCount).toBe(0)
      })

      it('错误的 field 只在 invalid_input 与 rate_limited 上；not_found、forbidden 不带 field', async () => {
        const { ctx, api, people: [b, c], postId } = await setup()
        const top = await api.createComment(b!, { postId, text: 'x' })
        const errs = [
          await errOf(api.createComment(b!, { postId: 'nope', text: 'x' })),
          await errOf(api.createComment(b!, { postId, text: 'x', replyToId: 'nope' })),
          await errOf(api.deleteComment(c!, top.id)),
          await errOf(api.deleteComment(c!, 'nope')),
          await errOf(api.listComments(c!, 'nope')),
          await errOf(api.listReplies(c!, 'nope')),
        ]
        for (const e of errs) expect(e.field, `${e.code}/${e.reason}`).toBeUndefined()
        const bad = [
          await errOf(api.createComment(b!, { postId, text: '' })),
          await errOf(api.createComment(b!, { postId, text: '赌博' })),
          await errOf(api.createComment(b!, { postId, text: '长'.repeat(201) })),
        ]
        for (const e of bad) expect(e).toMatchObject({ code: 'invalid_input', field: 'comment' })
        const page = await errOf(api.listComments(c!, postId, { cursor: 'abc' }))
        expect(page.code).toBe('invalid_input')
        expect(page.field).toBeUndefined()
        void ctx
      })
    })

    describe('频控（假时钟）', () => {
      it(`1 分钟内第 ${COMMENT_MINUTE_LIMIT + 1} 条 rate_limited「评论得太勤了，过一会儿再说」field=comment；别的访客不受影响；滑出窗口后放行`, async () => {
        const { ctx, api, people: [b, c], postId } = await setup()
        for (let i = 0; i < COMMENT_MINUTE_LIMIT; i++) {
          await api.createComment(b!, { postId, text: `c${i}` })
          ctx.advance(5000)
        }
        const err = await errOf(api.createComment(b!, { postId, text: '第六条' }))
        expect(err).toMatchObject({ code: 'rate_limited', field: 'comment', reason: '评论得太勤了，过一会儿再说' })
        expect((await api.getPost(b!, postId))!.commentCount).toBe(COMMENT_MINUTE_LIMIT)
        await api.createComment(c!, { postId, text: '别人可以' })
        // 回复同样计入
        expect(await errOf(api.createComment(b!, { postId, text: 'r', replyToId: (await api.listComments(b!, postId)).threads[0]!.comment.id }))).toMatchObject({ code: 'rate_limited' })
        ctx.advance(MIN) // 最早一条已满 1 分钟以上
        expect((await api.createComment(b!, { postId, text: '又可以了' })).text).toBe('又可以了')
      })

      it(`1 小时内第 ${COMMENT_HOURLY_LIMIT + 1} 条 rate_limited；满 1 小时后放行`, async () => {
        const { ctx, api, people: [b], postId } = await setup()
        // 每 61 秒一批 5 条，共 6 批 = 30 条，始终不触发分钟限制
        for (let batch = 0; batch < COMMENT_HOURLY_LIMIT / COMMENT_MINUTE_LIMIT; batch++) {
          for (let i = 0; i < COMMENT_MINUTE_LIMIT; i++) await api.createComment(b!, { postId, text: `b${batch}-${i}` })
          ctx.advance(61_000)
        }
        expect((await api.getPost(b!, postId))!.commentCount).toBe(COMMENT_HOURLY_LIMIT)
        expect(await errOf(api.createComment(b!, { postId, text: '第三十一条' }))).toMatchObject({
          code: 'rate_limited', field: 'comment', reason: '评论得太勤了，过一会儿再说',
        })
        ctx.advance(30 * MIN)
        expect(await errOf(api.createComment(b!, { postId, text: '还没满一小时' }))).toMatchObject({ code: 'rate_limited' })
        ctx.advance(30 * MIN) // 最早一批已满 1 小时
        expect((await api.createComment(b!, { postId, text: '放行' })).text).toBe('放行')
      })

      it.skipIf(impl.kind === 'site')('seed 不受限但计入额度', async () => {
        const { ctx, api, people: [b], postId } = await setup()
        ctx.store.seed({ comments: Array.from({ length: COMMENT_MINUTE_LIMIT + 3 }, (_, i) => ({ postId, visitorId: b!, text: `s${i}`, createdAt: iso(T0 - i * 1000) })) })
        expect(await errOf(api.createComment(b!, { postId, text: 'x' }))).toMatchObject({ code: 'rate_limited' })
      })
    })

    describe('红线：不含坐标字段', () => {
      it('CommentView、CommentThread、CommentPage、ReplyPage 与 PostView 里没有坐标字段，键集合固定', async () => {
        const { api, author, people: [b, c], postId } = await setup()
        const top = await api.createComment(b!, { postId, text: '一级' })
        const reply = await api.createComment(c!, { postId, text: '回复', replyToId: top.id })
        const page = await api.listComments(author, postId)
        const replies = await api.listReplies(author, top.id)
        for (const value of [top, reply, page, replies, await api.getPost(author, postId)]) {
          const keys = keysDeep(value)
          for (const k of COORD_KEYS) expect(keys.has(k), `出现字段 ${k}`).toBe(false)
        }
        expect(Object.keys(page).sort()).toEqual(['nextCursor', 'threads', 'total'])
        expect(Object.keys(page.threads[0]!).sort()).toEqual(['comment', 'replies', 'replyCount'])
        expect(Object.keys(replies).sort()).toEqual(['nextCursor', 'replies'])
        expect(Object.keys(reply.author).sort()).toEqual(['avatarSeed', 'id', 'isDemo', 'name'])
        expect(Object.keys(reply.replyTo ?? { avatarSeed: 1, id: 1, isDemo: 1, name: 1 }).sort()).toEqual(['avatarSeed', 'id', 'isDemo', 'name'])
        const deep = await api.createComment(author, { postId, text: '再回', replyToId: reply.id })
        expect(Object.keys(deep.replyTo!).sort()).toEqual(['avatarSeed', 'id', 'isDemo', 'name'])
      })
    })
  })
}

describe('站点适配器：站点帖与演示帖评论分流（DATA §30）', () => {
  const site = IMPLS.find((i) => i.kind === 'site')!
  const seedDemoPost = (ctx: Ctx) => {
    ctx.store.seed({ visitors: [{ id: 'demo-author', name: '演示作者', isDemo: true, ageConfirmedAt: iso(T0) }] })
    ctx.store.seed({ posts: [{ id: 'demo-cp', visitorId: 'demo-author', text: '演示帖', isDemo: true }] })
  }

  it('站点帖的评论走站点 /posts/:id/comments 与 /comments/:id，不进本机 store', async () => {
    const ctx = site.create()
    const a = await ctx.mk()
    const b = await ctx.mk()
    const p = await ctx.api.createPost(a, { text: '站点帖' })
    ctx.calls!.length = 0
    const c = await ctx.api.createComment(b, { postId: p.id, text: '来自站点访客' })
    expect(c).toMatchObject({ postId: p.id, parentId: null, isMine: true, isDemo: false })
    expect((await ctx.api.getPost(a, p.id))?.commentCount).toBe(1)
    expect(ctx.h!.fake.dump('post_comments').map((r) => r.id)).toEqual([c.id])
    expect(ctx.store.exportComments(b).mine).toEqual([])
    expect(ctx.calls!.some((x) => x.method === 'POST' && new RegExp(`/posts/${p.id}/comments$`).test(x.url))).toBe(true)
    await ctx.api.deleteComment(b, c.id)
    expect((await ctx.api.getPost(a, p.id))?.commentCount).toBe(0)
    expect(ctx.h!.fake.dump('post_comments')).toEqual([])
  })

  it('演示帖的评论、回复、举报与删除照旧走本机，不发任何评论/举报请求到站点', async () => {
    const ctx = site.create()
    const me = await ctx.mk()
    seedDemoPost(ctx)
    ctx.store.seed({
      comments: [{ id: 'demo-c-1', postId: 'demo-cp', visitorId: 'demo-author', text: '演示评论', createdAt: iso(T0) }],
    })
    ctx.calls!.length = 0
    const c = await ctx.api.createComment(me, { postId: 'demo-cp', text: '给演示帖的评论' })
    expect(c).toMatchObject({ postId: 'demo-cp', parentId: null, isMine: true })
    const r = await ctx.api.createComment(me, { postId: 'demo-cp', text: '演示回复', replyToId: c.id })
    expect(r.parentId).toBe(c.id)
    const page = await ctx.api.listComments(me, 'demo-cp')
    expect(page.total).toBe(3)
    const replies = await ctx.api.listReplies(me, c.id)
    expect(replies.replies.map((x) => x.id)).toEqual([r.id])
    await ctx.api.report(me, { targetType: 'comment', targetId: 'demo-c-1', reason: '广告' })
    await ctx.api.deleteComment(me, c.id)
    expect((await ctx.api.listComments(me, 'demo-cp')).total).toBe(0)
    expect(ctx.calls!.filter((x) => /comment|report/i.test(x.url))).toEqual([])
    expect(ctx.h!.fake.dump('post_comments')).toEqual([])
    expect(ctx.h!.fake.dump('reports')).toEqual([])
  })
})
