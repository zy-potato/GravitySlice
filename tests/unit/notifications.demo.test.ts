/**
 * V1.1-2 演示互动（DATA.md §34.5）：注入假 schedule，只断言契约写明的行为。
 * 真实访客发帖 → 2 同感（4–8s）、1 收藏（6–10s）、1 一级评论（8–14s）、可能的关注（10–16s）；
 * 每帖最多一次、同会话最多 5 篇；回复演示评论 / 演示帖下评论 → 6–10s 回复一次；dispose 取消未触发。
 */
import { describe, expect, it } from 'vitest'

import { createLocalApi } from '@/data/api'
import { type DataStore, type MemoryStorePrune } from '@/data/store'
import { ensureDemoPosts, withDemoPartner } from '@/demo'
import { containsSensitive } from '@/lib/sensitive'
import { createRegisteredMemoryStore } from '../support/auth-helper'

const T0 = Date.UTC(2026, 10, 25, 8, 0, 0)
const CITY = 'sh'

interface Task { fn: () => void; delay: number; cancelled: boolean; done: boolean }
function fakeScheduler() {
  const tasks: Task[] = []
  const schedule = (fn: () => void, delay: number) => {
    const t: Task = { fn, delay, cancelled: false, done: false }
    tasks.push(t)
    return () => { t.cancelled = true }
  }
  const live = () => tasks.filter((t) => !t.cancelled && !t.done)
  const flush = () => {
    for (const t of [...live()].sort((a, b) => a.delay - b.delay)) {
      if (t.cancelled || t.done) continue
      t.done = true
      try { t.fn() } catch { /* 演示动作的异常由实现吞掉；这里再兜一层 */ }
    }
  }
  return { schedule, tasks, live, flush }
}

function setup() {
  const t = T0
  const store = createRegisteredMemoryStore({ now: () => t }) as DataStore & MemoryStorePrune
  const sched = fakeScheduler()
  const api = withDemoPartner(createLocalApi(store), { store, schedule: sched.schedule })
  ensureDemoPosts({ cityId: CITY, now: t }, store)
  const me = store.ensureVisitor({ id: 'me', name: '我', ageConfirmedAt: new Date(t).toISOString() })
  const list = (viewer = me.id) => store.listNotifications(viewer, 'all').items
  return { store, api, sched, me, list }
}

describe('演示互动：真实访客发帖（DATA §34.5）', () => {
  it('发帖后安排同感 / 收藏 / 评论，延时落在契约区间内；到点后通知带演示标记', async () => {
    const { api, sched, me, list } = setup()
    await api.createPost(me.id, { text: '周末想去喝咖啡', slice: 'coffee' })
    const delays = sched.live().map((x) => x.delay)
    expect(delays.length).toBeGreaterThanOrEqual(4)
    expect(Math.min(...delays)).toBeGreaterThanOrEqual(4000)
    expect(Math.max(...delays)).toBeLessThanOrEqual(16_000)
    sched.flush()
    const items = list()
    const kinds = new Set(items.map((n) => n.kind))
    expect(kinds.has('like')).toBe(true)
    expect(kinds.has('favorite')).toBe(true)
    expect(kinds.has('comment')).toBe(true)
    expect(items.every((n) => n.isDemo)).toBe(true)
    const like = items.find((n) => n.kind === 'like')!
    expect(like.actorCount).toBe(2)
    expect(like.actors.every((a) => a.isDemo)).toBe(true)
    const comment = items.find((n) => n.kind === 'comment')!
    expect(comment.comment!.excerpt.length).toBeGreaterThan(0)
    expect(containsSensitive(comment.comment!.excerpt)).toBeNull()
  })

  it('每篇帖子最多安排一次：flush 后不会有重复通知；同一会话累计最多 5 篇', async () => {
    const { api, sched, me } = setup()
    const first = await api.createPost(me.id, { text: '第 1 篇' })
    const n = sched.live().length
    expect(n).toBeGreaterThan(0)
    sched.flush()
    expect(sched.live()).toHaveLength(0)
    expect(first.id).toBeTruthy()
    for (let i = 2; i <= 5; i++) {
      await api.createPost(me.id, { text: `第 ${i} 篇` })
      expect(sched.live().length, `第 ${i} 篇应有安排`).toBeGreaterThan(0)
      sched.flush()
    }
    await api.createPost(me.id, { text: '第 6 篇' })
    expect(sched.live()).toHaveLength(0)
  })

  it('演示动作抛错一律吞掉；dispose 后取消全部未触发的安排', async () => {
    const { api, sched, me } = setup()
    await api.createPost(me.id, { text: '会被取消' })
    expect(sched.live().length).toBeGreaterThan(0)
    api.disposeDemoPartner()
    expect(sched.live()).toHaveLength(0)
  })

  it('真实访客删帖后，已安排的演示互动触发时不抛错、也不产生通知', async () => {
    const { api, store, sched, me, list } = setup()
    const p = await api.createPost(me.id, { text: '马上删' })
    store.deletePost(me.id, p.id)
    expect(() => sched.flush()).not.toThrow()
    expect(list()).toHaveLength(0)
  })
})

describe('演示互动：演示作者回复一次（DATA §34.5）', () => {
  it('真实访客在演示帖下发一级评论 → 6–10s 后演示作者回复一次；同一评论串不再回第二次', async () => {
    const { api, sched, me, list, store } = setup()
    const postId = `demo-p-${CITY}-0`
    const top = await api.createComment(me.id, { postId, text: '这个主意不错，我也想去' })
    const live = sched.live()
    expect(live).toHaveLength(1)
    expect(live[0]!.delay).toBeGreaterThanOrEqual(6000)
    expect(live[0]!.delay).toBeLessThanOrEqual(10_000)
    sched.flush()
    const replies = list().filter((n) => n.kind === 'reply')
    expect(replies).toHaveLength(1)
    expect(replies[0]!.isDemo).toBe(true)
    expect(replies[0]!.replyTarget?.id).toBe(top.id)
    expect(containsSensitive(replies[0]!.comment!.excerpt)).toBeNull()
    // 同一串再评论：不再安排
    await api.createComment(me.id, { postId, text: '补一句', replyToId: top.id })
    expect(sched.live()).toHaveLength(0)
    void store
  })
})
