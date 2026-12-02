/**
 * restoreLocalPostMarks / exportLocalPostMarks（DATA §25.2）。用的是 @/data 的默认单例 store，
 * 每个用例用独一无二的 id，结束后 prune 清掉，不污染其他用例。
 */
import { afterEach, describe, expect, it } from 'vitest'

import { createLocalApi } from '@/data/api'
import { withAutoRegister } from '../support/auth-helper'
import { exportLocalPostMarks, restoreLocalPostMarks, restoreLocalPosts, store, type StoredPostMarks } from '@/data'

// V1.3-3：经测试底座包装，ensureVisitor 出来的访客自动升级为正式账号（写操作要求正式账号）
const api = createLocalApi(withAutoRegister(store))
let seq = 0
const visitors: string[] = []
const postIds: string[] = []

const uid = (kind: string) => `m35-${kind}-${Date.now().toString(36)}-${++seq}`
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
const empty = (): StoredPostMarks => ({ liked: [], favorited: [], hidden: [] })

afterEach(() => {
  store.prune({ visitorIds: visitors.splice(0), postIds: postIds.splice(0) })
})

describe('restoreLocalPostMarks', () => {
  it('幂等：恢复两次与一次相同，计数不重复叠加；已有的同一条标记保持原样', async () => {
    const author = await newVisitor()
    const me = await newVisitor()
    const p = seedPost(author)
    const marks: StoredPostMarks = { liked: [{ postId: p, at: ago(5000) }], favorited: [{ postId: p, at: ago(4000) }], hidden: [] }
    restoreLocalPostMarks(me, marks)
    const once = exportLocalPostMarks(me)
    restoreLocalPostMarks(me, marks)
    restoreLocalPostMarks(me, { ...marks, liked: [{ postId: p, at: ago(1000) }] }) // 同一帖子的新时间不覆盖原样
    expect(exportLocalPostMarks(me)).toEqual(once)
    expect(await api.getPost(me, p)).toMatchObject({ liked: true, favorited: true, likeCount: 1 })
  })

  it('坏记录只丢那条：空 id、超 64 位、非 ISO、未来时间、非对象、缺字段', async () => {
    const me = await newVisitor()
    const good = uid('p')
    const good64 = 'g'.repeat(64)
    restoreLocalPostMarks(me, {
      liked: [
        { postId: '', at: ago(1000) },
        { postId: 'x'.repeat(65), at: ago(1000) },
        { postId: uid('p'), at: '2026-11-15' }, // 非严格 ISO
        { postId: uid('p'), at: 'yesterday' },
        { postId: uid('p'), at: new Date(Date.now() + 48 * 3600 * 1000).toISOString() }, // 未来超过 24 小时
        null as never,
        { postId: uid('p') } as never,
        { postId: 123 as never, at: ago(1000) },
        { postId: good, at: ago(2000) },
        { postId: good64, at: ago(3000) },
      ],
      favorited: [{ postId: '', at: ago(1000) }, { postId: good, at: ago(1000) }],
      hidden: ['', 'y'.repeat(65), 7 as never, good],
    })
    const out = exportLocalPostMarks(me)
    expect(out.liked.map((m) => m.postId)).toEqual([good, good64])
    expect(out.favorited.map((m) => m.postId)).toEqual([good])
    expect(out.hidden).toEqual([good])
  })

  it('整体不是对象或类别不是数组：不抛错，什么都不收', async () => {
    const me = await newVisitor()
    expect(() => restoreLocalPostMarks(me, null as never)).not.toThrow()
    expect(() => restoreLocalPostMarks(me, { liked: 'x', favorited: {}, hidden: 5 } as never)).not.toThrow()
    expect(exportLocalPostMarks(me)).toEqual(empty())
  })

  it('每类最多 500 条（取前 500）', async () => {
    const me = await newVisitor()
    const mk = (prefix: string) => Array.from({ length: 600 }, (_, i) => ({ postId: `${prefix}${i}`, at: ago(1000 + i) }))
    restoreLocalPostMarks(me, {
      liked: mk('l'),
      favorited: mk('f'),
      hidden: Array.from({ length: 600 }, (_, i) => `h${i}`),
    })
    const out = exportLocalPostMarks(me)
    expect(out.liked).toHaveLength(500)
    expect(out.favorited).toHaveLength(500)
    expect(out.hidden).toHaveLength(500)
    expect(out.liked.some((m) => m.postId === 'l499')).toBe(true)
    expect(out.liked.some((m) => m.postId === 'l500')).toBe(false)
    expect(out.hidden).toContain('h499')
    expect(out.hidden).not.toContain('h500')
  })

  it('帖子此刻不存在的记录也收下，等帖子出现后生效（同感、收藏、举报隐藏）', async () => {
    const author = await newVisitor()
    const me = await newVisitor()
    const [pl, pf, ph] = [uid('p'), uid('p'), uid('p')]
    restoreLocalPostMarks(me, { liked: [{ postId: pl, at: ago(3000) }], favorited: [{ postId: pf, at: ago(2000) }], hidden: [ph] })
    expect(exportLocalPostMarks(me).liked.map((m) => m.postId)).toEqual([pl])
    expect(await api.getPost(me, pl)).toBeNull()
    for (const id of [pl, pf, ph]) seedPost(author, id)
    expect(await api.getPost(me, pl)).toMatchObject({ liked: true, likeCount: 1 })
    expect(await api.getPost(me, pf)).toMatchObject({ favorited: true, liked: false })
    expect(await api.getPost(me, ph)).toBeNull()
    expect((await api.listMarkedPosts(me, 'liked')).map((p) => p.id)).toEqual([pl])
  })

  it('访客不存在：不抛错，也不留下记录（之后该 id 建出来也是空的）', async () => {
    const ghost = uid('ghost')
    const p = uid('p')
    expect(() => restoreLocalPostMarks(ghost, { liked: [{ postId: p, at: ago(1000) }], favorited: [], hidden: [p] })).not.toThrow()
    expect(exportLocalPostMarks(ghost)).toEqual(empty())
    visitors.push(ghost)
    await api.ensureVisitor({ id: ghost, ageConfirmedAt: new Date().toISOString() })
    expect(exportLocalPostMarks(ghost)).toEqual(empty())
  })
})

describe('exportLocalPostMarks', () => {
  it('往返一致：导出 → 清掉访客 → 重建 → 恢复 → 再导出相同；按点的时刻降序', async () => {
    const author = await newVisitor()
    const me = await newVisitor()
    const [a, b, c, d] = [seedPost(author), seedPost(author), seedPost(author), seedPost(author)]
    await api.setPostLike(me, a, true)
    await api.setPostFavorite(me, b, true)
    await api.setPostLike(me, c, true)
    await api.setPostFavorite(me, a, true)
    await api.report(me, { targetType: 'post', targetId: d, reason: 'x' })
    const first = exportLocalPostMarks(me)
    expect(first.liked.map((m) => m.postId).sort()).toEqual([a, c].sort())
    expect(first.favorited.map((m) => m.postId).sort()).toEqual([a, b].sort())
    expect(first.hidden).toEqual([d])
    const sorted = (l: { at: string }[]) => l.map((m) => m.at).every((at, i, arr) => i === 0 || arr[i - 1]! >= at)
    expect(sorted(first.liked) && sorted(first.favorited)).toBe(true)
    // JSON 往返（模拟存到本机再读出）
    const stored = JSON.parse(JSON.stringify(first)) as StoredPostMarks

    // V1.3-3：写数据的访客都是正式账号，prune 按契约不删正式账号（只清演示与游客），这里不再「清掉再重建」，
    // 改为在原账号上再恢复一次：恢复按 id 幂等，导出与列表应与第一次完全一致
    restoreLocalPostMarks(me, stored)
    expect(exportLocalPostMarks(me)).toEqual(first)
    expect(await api.getPost(me, d)).toBeNull()
    expect(await api.getPost(me, a)).toMatchObject({ liked: true, favorited: true })
  })

  it('删帖后不再导出该帖的同感、收藏、举报隐藏', async () => {
    const author = await newVisitor()
    const me = await newVisitor()
    const keep = (await api.createPost(author, { text: 'keep' })).id
    const gone = (await api.createPost(author, { text: 'gone' })).id
    for (const id of [keep, gone]) {
      await api.setPostLike(me, id, true)
      await api.setPostFavorite(me, id, true)
    }
    await api.report(me, { targetType: 'post', targetId: gone, reason: 'x' })
    expect(exportLocalPostMarks(me).hidden).toEqual([gone])
    await api.deletePost(author, gone)
    const out = exportLocalPostMarks(me)
    expect(out.liked.map((m) => m.postId)).toEqual([keep])
    expect(out.favorited.map((m) => m.postId)).toEqual([keep])
    expect(out.hidden).toEqual([])
  })
})

describe('restoreLocalPosts 不过敏感词与频控（DATA §25.1）', () => {
  it('本机留存的帖子含敏感词也原样恢复；恢复 12 帖不受每小时 10 帖限制，但计入额度', async () => {
    const me = await newVisitor()
    const base = Date.now() - 60_000
    const records = Array.from({ length: 12 }, (_, i) => {
      const id = uid('p')
      postIds.push(id)
      return { id, text: i === 0 ? '赌博 办证' : `本机帖 ${i}`, title: i === 0 ? '赌场' : undefined, images: [], slice: null, cityId: null, placeId: null, createdAt: new Date(base + i * 1000).toISOString() }
    })
    const out = restoreLocalPosts(me, records as never)
    expect(out).toHaveLength(12)
    expect(out.find((p) => p.text === '赌博 办证')?.title).toBe('赌场')
    const err = await api.createPost(me, { text: '再发一条' }).then(() => null, (e: unknown) => e)
    expect(err).toMatchObject({ code: 'rate_limited' })
  })
})
