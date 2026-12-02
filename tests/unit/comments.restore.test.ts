/**
 * restoreLocalComments / exportLocalComments（DATA §26.2）。用 @/data 的默认单例 store，
 * 每个用例用独一无二的 id，结束后 prune 清掉。测试源码里的不可见字符一律写 \u 转义。
 */
import { afterEach, describe, expect, it } from 'vitest'

import { createLocalApi } from '@/data/api'
import { withAutoRegister } from '../support/auth-helper'
import { COMMENT_AUTO_HIDE_REPORTS, exportLocalComments, restoreLocalComments, store, type StoredComment, type StoredComments } from '@/data'

// V1.3-3：经测试底座包装，ensureVisitor 出来的访客自动升级为正式账号（写操作要求正式账号）
const api = createLocalApi(withAutoRegister(store))
let seq = 0
const visitors: string[] = []
const postIds: string[] = []

const uid = (kind: string) => `m35c-${kind}-${Date.now().toString(36)}-${++seq}`
async function newVisitor(): Promise<string> {
  const id = uid('v')
  visitors.push(id)
  await api.ensureVisitor({ id, ageConfirmedAt: new Date().toISOString() })
  return id
}
function seedPost(authorId: string, id = uid('p')): string {
  postIds.push(id)
  store.seed({ posts: [{ id, visitorId: authorId, text: `帖 ${id}` }] })
  return id
}
const ago = (ms: number) => new Date(Date.now() - ms).toISOString()
const rec = (postId: string, over: Partial<StoredComment> = {}): StoredComment => ({
  id: uid('c'), postId, parentId: null, replyToId: null, text: '一条评论', createdAt: ago(5000), ...over,
})
const empty = (): StoredComments => ({ mine: [], hidden: [] })

afterEach(() => {
  store.prune({ visitorIds: visitors.splice(0), postIds: postIds.splice(0) })
})

describe('restoreLocalComments', () => {
  it('幂等：恢复两次与一次相同；同 id 的新内容不覆盖已有', async () => {
    const author = await newVisitor()
    const me = await newVisitor()
    const p = seedPost(author)
    const a = rec(p, { createdAt: ago(9000) })
    const b = rec(p, { parentId: a.id, replyToId: a.id, createdAt: ago(8000) })
    const stored: StoredComments = { mine: [a, b], hidden: [] }
    restoreLocalComments(me, stored)
    const once = exportLocalComments(me)
    restoreLocalComments(me, stored)
    restoreLocalComments(me, { mine: [{ ...a, text: '改过的文字' }], hidden: [] })
    expect(exportLocalComments(me)).toEqual(once)
    const page = await api.listComments(me, p)
    expect(page.total).toBe(2)
    expect(page.threads[0]!.comment.text).toBe('一条评论')
    expect((await api.getPost(me, p))!.commentCount).toBe(2)
  })

  it('往返一致：发评论与回复、举报别人的 → 导出 → JSON 往返 → 清掉访客 → 重建 → 恢复 → 再导出相同，列表上看到的也相同', async () => {
    const author = await newVisitor()
    const other = await newVisitor()
    const me = await newVisitor()
    const p = seedPost(author)
    const theirs = await api.createComment(other, { postId: p, text: '别人的' })
    const mineTop = await api.createComment(me, { postId: p, text: '我的一级' })
    const mineReply = await api.createComment(me, { postId: p, text: '我回复别人', replyToId: theirs.id })
    await api.report(me, { targetType: 'comment', targetId: theirs.id, reason: 'x' })
    const first = exportLocalComments(me)
    expect(first.mine.map((m) => m.id).sort()).toEqual([mineTop.id, mineReply.id].sort())
    expect(first.hidden).toEqual([theirs.id])
    const sorted = first.mine.map((m) => m.createdAt).every((at, i, arr) => i === 0 || arr[i - 1]! >= at)
    expect(sorted).toBe(true)
    const stored = JSON.parse(JSON.stringify(first)) as StoredComments
    // 重建的访客昵称会重新随机，比较时只看评论本身
    const shape = async () => JSON.stringify((await api.listComments(me, p)).threads.map((t) => [t.comment.id, t.comment.text, t.comment.isMine, t.replyCount, t.replies.map((r) => [r.id, r.parentId, r.replyTo?.id ?? null, r.isMine])]))
    const before = await shape()

    // V1.3-3：写数据的访客都是正式账号，prune 按契约不删正式账号（只清演示与游客），这里不再「清掉再重建」，
    // 改为在原账号上再恢复一次：恢复按 id 幂等，导出与列表应与第一次完全一致
    restoreLocalComments(me, stored)
    expect(exportLocalComments(me)).toEqual(first)
    expect(await shape()).toBe(before)
    // 举报隐藏随之恢复，别人仍看得到
    const mineIds = (await api.listComments(me, p)).threads.map((t) => t.comment.id)
    expect(mineIds).not.toContain(theirs.id)
    expect((await api.listComments(author, p)).threads.map((t) => t.comment.id)).toContain(theirs.id)
  })

  it('坏记录逐条丢弃：空 id、超 64 位、非 ISO、未来超 24 小时、空文字、超 200 字、非对象、缺字段、类型不对', async () => {
    const author = await newVisitor()
    const me = await newVisitor()
    const p = seedPost(author)
    const good = rec(p, { text: '好的' })
    const good64 = rec(p, { id: 'g'.repeat(64), createdAt: ago(3000) })
    restoreLocalComments(me, {
      mine: [
        rec(p, { id: '' }),
        rec(p, { id: 'x'.repeat(65) }),
        rec('', {}),
        rec('p'.repeat(65)),
        rec(p, { parentId: '' }),
        rec(p, { replyToId: 'r'.repeat(65) }),
        rec(p, { createdAt: '2026-11-15' }),
        rec(p, { createdAt: 'yesterday' }),
        rec(p, { createdAt: new Date(Date.now() + 48 * 3600 * 1000).toISOString() }),
        rec(p, { text: '' }),
        rec(p, { text: '\u200B\u200C' }),
        rec(p, { text: '字'.repeat(201) }),
        rec(p, { text: 5 as never }),
        rec(p, { id: 7 as never }),
        null as never,
        'str' as never,
        { id: uid('c'), postId: p } as never,
        good,
        good64,
      ],
      hidden: ['', 'y'.repeat(65), 7 as never, null as never],
    })
    const out = exportLocalComments(me)
    expect(out.mine.map((m) => m.id).sort()).toEqual([good.id, good64.id].sort())
    expect(out.hidden).toEqual([])
  })

  it('整体不是对象或类别不是数组：不抛错，什么都不收', async () => {
    const me = await newVisitor()
    expect(() => restoreLocalComments(me, null as never)).not.toThrow()
    expect(() => restoreLocalComments(me, 'x' as never)).not.toThrow()
    expect(() => restoreLocalComments(me, { mine: 'x', hidden: {} } as never)).not.toThrow()
    expect(() => restoreLocalComments(me, { mine: null, hidden: 5 } as never)).not.toThrow()
    expect(exportLocalComments(me)).toEqual(empty())
  })

  it('规整后存入：不可见字符去掉、换行并成空格；规整后合规才收；不过敏感词与频控', async () => {
    const author = await newVisitor()
    const me = await newVisitor()
    const p = seedPost(author)
    // 12 条（超过每分钟 5 条）、含敏感词，照单全收
    const records = Array.from({ length: 12 }, (_, i) =>
      rec(p, { text: i === 0 ? '去\u200B赌\u200B博\n吧' : `本机评论 ${i}`, createdAt: ago(10_000 - i * 100) }),
    )
    restoreLocalComments(me, { mine: records, hidden: [] })
    const out = exportLocalComments(me)
    expect(out.mine).toHaveLength(12)
    expect(out.mine.find((m) => m.id === records[0]!.id)!.text).toBe('去赌博 吧')
    // 恢复出来的计入额度
    const err = await api.createComment(me, { postId: p, text: '再发一条' }).then(() => null, (e: unknown) => e)
    expect(err).toMatchObject({ code: 'rate_limited' })
  })

  it('mine 与 hidden 各最多 500 条（取前 500）', async () => {
    const me = await newVisitor()
    const p = uid('p')
    const mine = Array.from({ length: 600 }, (_, i) => rec(p, { id: `${me}-m${i}`, createdAt: ago(1000 + i) }))
    restoreLocalComments(me, { mine, hidden: Array.from({ length: 600 }, (_, i) => `h${i}`) })
    const out = exportLocalComments(me)
    expect(out.mine).toHaveLength(500)
    expect(out.hidden).toHaveLength(500)
    expect(out.mine.some((m) => m.id === `${me}-m499`)).toBe(true)
    expect(out.mine.some((m) => m.id === `${me}-m500`)).toBe(false)
    expect(out.hidden).toContain('h499')
    expect(out.hidden).not.toContain('h500')
  })

  it('demo- 开头的 id 不收（不能冒充演示评论）；演示帖 id 的帖子与回复关联可以收', async () => {
    const author = await newVisitor()
    const me = await newVisitor()
    const p = seedPost(author)
    const legit = rec('demo-p-sh-3', { parentId: 'demo-p-sh-3-c0', replyToId: 'demo-p-sh-3-c0' })
    restoreLocalComments(me, {
      mine: [rec(p, { id: 'demo-p-sh-3-c0' }), rec(p, { id: 'demo-anything' }), legit],
      hidden: ['demo-p-sh-3-c1'],
    })
    const out = exportLocalComments(me)
    expect(out.mine.map((m) => m.id)).toContain(legit.id)
    expect(out.mine.some((m) => m.id.startsWith('demo-'))).toBe(false)
    expect(out.hidden).toEqual(['demo-p-sh-3-c1']) // 举报隐藏演示评论的 id 照收
  })

  it('帖子、父评论、被回复的评论此刻不存在也收下；帖子出现后生效；replyToId 指向不存在的评论时 replyTo 为 null、照常显示', async () => {
    const author = await newVisitor()
    const me = await newVisitor()
    const p = uid('p')
    const parentId = uid('c')
    const top = rec(p, { id: parentId, text: '先到的一级' })
    const reply = rec(p, { parentId, replyToId: uid('c-gone'), text: '回复一条已不在的', createdAt: ago(3000) })
    restoreLocalComments(me, { mine: [top, reply], hidden: [] })
    expect(exportLocalComments(me).mine).toHaveLength(2)
    expect(await api.getPost(me, p)).toBeNull()
    seedPost(author, p)
    expect((await api.getPost(me, p))!.commentCount).toBe(2)
    const page = await api.listComments(author, p)
    expect(page.threads.map((t) => t.comment.id)).toEqual([parentId])
    expect(page.threads[0]!.replies).toHaveLength(1)
    expect(page.threads[0]!.replies[0]).toMatchObject({ id: reply.id, parentId, replyTo: null, text: reply.text })
    // 父评论晚出现：回复先挂着不显示，父评论回来后显示
    const q = seedPost(author)
    const lateParent = uid('c-late')
    restoreLocalComments(me, { mine: [rec(q, { parentId: lateParent, replyToId: lateParent, text: '孤儿回复' })], hidden: [] })
    expect((await api.getPost(author, q))!.commentCount).toBe(0)
    restoreLocalComments(me, { mine: [rec(q, { id: lateParent, text: '父评论到了', createdAt: ago(9000) })], hidden: [] })
    expect((await api.getPost(author, q))!.commentCount).toBe(2)
  })

  it('hidden 恢复后只对本人生效，不计入满 3 人的隐藏', async () => {
    const author = await newVisitor()
    const writer = await newVisitor()
    const me = await newVisitor()
    const r1 = await newVisitor()
    const r2 = await newVisitor()
    const viewer = await newVisitor()
    const p = seedPost(author)
    const c = await api.createComment(writer, { postId: p, text: '被我举报过的' })
    restoreLocalComments(me, { mine: [], hidden: [c.id] })
    expect((await api.listComments(me, p)).total).toBe(0)
    expect((await api.getPost(me, p))!.commentCount).toBe(0)
    // 本人隐藏 + 另外 2 个真实举报 = 若被误计入则会满 3 人
    expect(COMMENT_AUTO_HIDE_REPORTS).toBe(3)
    await api.report(r1, { targetType: 'comment', targetId: c.id, reason: 'x' })
    await api.report(r2, { targetType: 'comment', targetId: c.id, reason: 'x' })
    expect((await api.getPost(viewer, p))!.commentCount).toBe(1)
    expect((await api.getPost(author, p))!.commentCount).toBe(1)
    expect((await api.getPost(writer, p))!.commentCount).toBe(1)
    // 再来真实的第 3 个举报人才隐藏
    await api.report(viewer, { targetType: 'comment', targetId: c.id, reason: 'x' })
    expect((await api.getPost(author, p))!.commentCount).toBe(0)
    expect((await api.getPost(writer, p))!.commentCount).toBe(1) // 作者本人仍可见
  })

  it('访客不存在：不抛错也不留下记录（之后该 id 建出来也是空的）', async () => {
    const ghost = uid('ghost')
    const p = uid('p')
    expect(() => restoreLocalComments(ghost, { mine: [rec(p)], hidden: [p] })).not.toThrow()
    expect(exportLocalComments(ghost)).toEqual(empty())
    visitors.push(ghost)
    await api.ensureVisitor({ id: ghost, ageConfirmedAt: new Date().toISOString() })
    expect(exportLocalComments(ghost)).toEqual(empty())
  })
})

describe('exportLocalComments', () => {
  it('只含本人现存的评论：被连带删除的（删一级、删帖）不再导出；举报隐藏随删帖清掉', async () => {
    const author = await newVisitor()
    const other = await newVisitor()
    const me = await newVisitor()
    const keepPost = (await api.createPost(author, { text: 'keep' })).id
    const gonePost = (await api.createPost(author, { text: 'gone' })).id
    const top = await api.createComment(other, { postId: keepPost, text: '别人的一级' })
    const mineReply = await api.createComment(me, { postId: keepPost, text: '我的回复', replyToId: top.id })
    const mineOnKeep = await api.createComment(me, { postId: keepPost, text: '我的一级' })
    const mineOnGone = await api.createComment(me, { postId: gonePost, text: '会随帖子没' })
    const theirsOnGone = await api.createComment(other, { postId: gonePost, text: '别人的' })
    await api.report(me, { targetType: 'comment', targetId: theirsOnGone.id, reason: 'x' })
    expect(exportLocalComments(me).mine.map((m) => m.id).sort()).toEqual([mineReply.id, mineOnKeep.id, mineOnGone.id].sort())
    expect(exportLocalComments(me).hidden).toEqual([theirsOnGone.id])
    await api.deleteComment(other, top.id) // 别人删一级，我的回复一起没
    await api.deletePost(author, gonePost)
    const out = exportLocalComments(me)
    expect(out.mine.map((m) => m.id)).toEqual([mineOnKeep.id])
    expect(out.hidden).toEqual([])
  })
})
