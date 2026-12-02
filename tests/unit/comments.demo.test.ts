/**
 * 演示评论（DATA §26.1「演示评论」）：id 固定、规模、敏感词自检、时间、换城市后真实访客的评论与举报隐藏仍生效。
 */
import { describe, expect, it } from 'vitest'

import { createLocalApi } from '@/data/api'
import { type CommentView } from '@/data/store'
import { clearDemoPosts, ensureDemoPosts } from '@/demo'
import { containsSensitive } from '@/lib/sensitive'
import { createRegisteredMemoryStore } from '../support/auth-helper'

const T0 = Date.UTC(2026, 10, 14, 4, 0, 0)

function setup(now = T0) {
  const store = createRegisteredMemoryStore({ now: () => now })
  const api = createLocalApi(store)
  store.seed({ visitors: [{ id: 'viewer', ageConfirmedAt: new Date(now).toISOString() }, { id: 'me', ageConfirmedAt: new Date(now).toISOString() }] })
  return { store, api }
}

type Api = ReturnType<typeof createLocalApi>
interface Collected { tops: CommentView[]; all: CommentView[]; maxReplies: number; total: number }

async function collect(api: Api, viewer: string, postId: string): Promise<Collected> {
  const tops: CommentView[] = []
  const all: CommentView[] = []
  let cursor: string | undefined
  let total = 0
  let maxReplies = 0
  for (let i = 0; i < 100; i++) {
    const page = await api.listComments(viewer, postId, { cursor, limit: 50 })
    total = page.total
    for (const t of page.threads) {
      tops.push(t.comment)
      all.push(t.comment)
      maxReplies = Math.max(maxReplies, t.replyCount)
      let rc: string | undefined
      for (let j = 0; j < 20; j++) {
        const rp = await api.listReplies(viewer, t.comment.id, { cursor: rc, limit: 50 })
        all.push(...rp.replies)
        if (rp.nextCursor === null) break
        rc = rp.nextCursor
      }
    }
    if (page.nextCursor === null) break
    cursor = page.nextCursor
  }
  return { tops, all, maxReplies, total }
}

for (const city of ['sh', 'bj', 'gz', 'cd'] as const) {
  describe(`演示评论（${city}）`, () => {
    it('热帖 demo-p-<city>-2：一级评论 ≥120、有一条带 ≥25 条回复；demo-p-<city>-8 为 0；其余每条 0–8 条', async () => {
      const { store, api } = setup()
      ensureDemoPosts({ cityId: city, now: T0 }, store)
      const hot = await collect(api, 'viewer', `demo-p-${city}-2`)
      expect(hot.tops.length).toBeGreaterThanOrEqual(120)
      expect(hot.maxReplies).toBeGreaterThanOrEqual(25)
      expect(hot.total).toBe(hot.all.length)
      expect((await api.getPost('viewer', `demo-p-${city}-2`))!.commentCount).toBe(hot.all.length)
      const quiet = await collect(api, 'viewer', `demo-p-${city}-8`)
      expect(quiet.all).toHaveLength(0)
      expect((await api.getPost('viewer', `demo-p-${city}-8`))!.commentCount).toBe(0)
      let withReplyToReply = 0
      for (let i = 0; i < 20; i++) {
        if (i === 2 || i === 8) continue
        const c = await collect(api, 'viewer', `demo-p-${city}-${i}`)
        expect(c.all.length, `帖 ${i}`).toBeLessThanOrEqual(8)
        if (c.all.some((x) => x.replyTo !== null)) withReplyToReply += 1
      }
      // 至少两条帖子带「回复的回复」（热帖那串回复也算）
      if (hot.all.some((x) => x.replyTo !== null)) withReplyToReply += 1
      expect(withReplyToReply).toBeGreaterThanOrEqual(2)
    })

    it('全部带演示标记、作者是演示访客、isMine 假；文案过敏感词自检、长度 1–200、规整后不变；时间在帖子之后、当前之前；回复晚于被回复的', async () => {
      const { store, api } = setup()
      ensureDemoPosts({ cityId: city, now: T0 }, store)
      for (let i = 0; i < 20; i++) {
        const postId = `demo-p-${city}-${i}`
        const post = (await api.getPost('viewer', postId))!
        const c = await collect(api, 'viewer', postId)
        const byId = new Map(c.all.map((x) => [x.id, x]))
        for (const x of c.all) {
          expect(x.isDemo && x.author.isDemo && !x.isMine, x.id).toBe(true)
          expect(x.postId).toBe(postId)
          expect(containsSensitive(x.text), `${x.id} ${x.text}`).toBeNull()
          expect(containsSensitive(x.text.replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]/g, '')), x.id).toBeNull()
          const len = [...x.text].length
          expect(len, x.id).toBeGreaterThanOrEqual(1)
          expect(len, x.id).toBeLessThanOrEqual(200)
          expect(x.text).toBe(x.text.trim())
          expect(x.text).not.toMatch(/\s{2,}|\n/)
          expect(Date.parse(x.createdAt), `${x.id} 晚于帖子`).toBeGreaterThan(Date.parse(post.createdAt))
          expect(Date.parse(x.createdAt), `${x.id} 早于当前`).toBeLessThan(T0)
          if (x.parentId !== null) {
            const parent = byId.get(x.parentId)!
            expect(parent.parentId).toBeNull()
            expect(Date.parse(x.createdAt)).toBeGreaterThanOrEqual(Date.parse(parent.createdAt))
          }
          if (x.replyTo) {
            const target = c.all.find((y) => y.author.id === x.replyTo!.id && y.parentId === x.parentId && Date.parse(y.createdAt) <= Date.parse(x.createdAt))
            expect(target, `${x.id} 的被回复者在同组`).toBeTruthy()
          }
        }
      }
    })

    it('热帖一级评论按时间排好后没有连续两条相同文案', async () => {
      const { store, api } = setup()
      ensureDemoPosts({ cityId: city, now: T0 }, store)
      const hot = await collect(api, 'viewer', `demo-p-${city}-2`)
      for (let i = 1; i < hot.tops.length; i++) expect(hot.tops[i]!.text, `第 ${i} 条`).not.toBe(hot.tops[i - 1]!.text)
    })
  })
}

describe('演示评论：可复现与换城市', () => {
  it('id 固定可复现：两个独立 store、不同时钟生成的 id 集合相同；id 由帖子 id 与序号决定', async () => {
    const a = setup()
    const b = setup(T0 + 5 * 3_600_000)
    ensureDemoPosts({ cityId: 'sh', now: T0 }, a.store)
    ensureDemoPosts({ cityId: 'sh', now: T0 + 5 * 3_600_000 }, b.store)
    for (const postId of ['demo-p-sh-2', 'demo-p-sh-0', 'demo-p-sh-5']) {
      const ids = (await collect(a.api, 'viewer', postId)).all.map((x) => x.id).sort()
      const idsB = (await collect(b.api, 'viewer', postId)).all.map((x) => x.id).sort()
      expect(ids).toEqual(idsB)
      expect(ids.length).toBeGreaterThan(0)
      for (const id of ids) expect(id).toMatch(new RegExp(`^${postId}-c\\d+$`))
      expect(new Set(ids).size).toBe(ids.length)
    }
    // 幂等：同城重复调用不重复造
    const before = (await collect(a.api, 'viewer', 'demo-p-sh-2')).all.length
    ensureDemoPosts({ cityId: 'sh', now: T0 + 1000 }, a.store)
    expect((await collect(a.api, 'viewer', 'demo-p-sh-2')).all.length).toBe(before)
  })

  it('换城市：旧城演示评论随演示帖、演示访客清掉；演示访客的评论不残留', async () => {
    const { store, api } = setup()
    ensureDemoPosts({ cityId: 'sh', now: T0 }, store)
    expect((await collect(api, 'viewer', 'demo-p-sh-2')).all.length).toBeGreaterThan(100)
    clearDemoPosts(store)
    expect(await api.getPost('viewer', 'demo-p-sh-2')).toBeNull()
    await expect(api.listComments('viewer', 'demo-p-sh-2')).rejects.toMatchObject({ code: 'not_found' })
    ensureDemoPosts({ cityId: 'bj', now: T0 }, store)
    expect((await collect(api, 'viewer', 'demo-p-bj-2')).tops.length).toBeGreaterThanOrEqual(120)
  })

  it('换城市再换回：真实访客写的评论与回复、举报隐藏、对演示评论的举报隐藏仍生效', async () => {
    const { store, api } = setup()
    ensureDemoPosts({ cityId: 'sh', now: T0 }, store)
    const postId = 'demo-p-sh-2'
    const threads = (await api.listComments('me', postId, { limit: 3 })).threads
    const demoTop = threads[0]!
    const hiddenId = threads[1]!.comment.id
    const mine = await api.createComment('me', { postId, text: '我在演示帖下说话' })
    const reply = await api.createComment('me', { postId, text: '我回复演示评论', replyToId: demoTop.comment.id })
    await api.report('me', { targetType: 'comment', targetId: hiddenId, reason: 'x' })
    const before = await collect(api, 'me', postId)
    expect(before.all.some((x) => x.id === hiddenId)).toBe(false)
    expect(before.all.some((x) => x.id === mine.id)).toBe(true)

    clearDemoPosts(store)
    ensureDemoPosts({ cityId: 'bj', now: T0 }, store)
    clearDemoPosts(store)
    ensureDemoPosts({ cityId: 'sh', now: T0 }, store)

    const after = await collect(api, 'me', postId)
    const ids = new Set(after.all.map((x) => x.id))
    expect(ids.has(mine.id), '真实评论仍在').toBe(true)
    expect(ids.has(reply.id), '真实回复仍在').toBe(true)
    expect(ids.has(hiddenId), '举报隐藏仍生效').toBe(false)
    expect(after.all.find((x) => x.id === reply.id)).toMatchObject({ parentId: demoTop.comment.id, isMine: true })
    // 别人仍看得到被我举报隐藏的那条
    expect((await collect(api, 'viewer', postId)).all.some((x) => x.id === hiddenId)).toBe(true)
    // 计数与列表一致
    expect((await api.getPost('me', postId))!.commentCount).toBe(after.all.length)
  })
})
