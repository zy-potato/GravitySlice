/**
 * M3.5-4c 站点评论、回复与转信号专属测试（DATA §30）：
 * - 直接打 routes.mjs HTTP 接口：未认证 401 先于 404、HTTP 状态码与 error.field、作者在父评论自动隐藏时仍可删自己回复（3b S-2）
 * - 删帖连带清 post_comments / comment reports / post_conversions 而保留信号
 * - 漂移计数自愈（posts.comment_count / posts.signal_count 与明细行不一致时读取修正）
 * - 并发与交错调度下 commentCount / signalCount 收敛到精确行数
 */
import { describe, expect, it } from 'vitest'

import { application } from '../../sites/functions/routes.mjs'
import { BASE } from '../support/contract-suite'
import { createSiteHarness, type SiteApplication } from '../support/site-impl'

const T0 = Date.UTC(2026, 10, 22, 4, 0, 0)

function harness() {
  return createSiteHarness({ application: application as SiteApplication, startMs: T0 })
}

describe('站点评论与转信号 HTTP 细节（DATA §30）', () => {
  it('所有评论路由未带身份头一律 401（先于 404），不泄露资源存在性', async () => {
    const h = harness()
    const { visitor } = await h.newVisitor()
    const post = await h.api.createPost(visitor.id, { text: '帖子' })
    const comment = await h.api.createComment(visitor.id, { postId: post.id, text: '评论' })
    const checks: Array<[string, string, unknown?]> = [
      ['POST', `/api/posts/${post.id}/comments`, { text: 'x' }],
      ['GET', `/api/posts/${post.id}/comments`],
      ['DELETE', `/api/comments/${comment.id}`],
      ['GET', `/api/comments/${comment.id}/replies`],
      ['POST', '/api/posts/not-a-uuid/comments', { text: 'x' }],
      ['DELETE', '/api/comments/not-a-uuid'],
    ]
    for (const [method, path, body] of checks) {
      const res = await h.raw(method, path, { identity: null, body })
      expect(res.status, `${method} ${path}`).toBe(401)
      expect(await res.json()).toMatchObject({ error: { code: 'unauthorized' } })
    }
  })

  it('HTTP 429 频控响应携带 error.field="comment"；201 创建 / 204 删除', async () => {
    const h = harness()
    const { identity, visitor } = await h.newVisitor()
    const post = await h.api.createPost(visitor.id, { text: '帖子' })
    let lastId = ''
    for (let i = 0; i < 5; i += 1) {
      const res = await h.raw('POST', `/api/posts/${post.id}/comments`, { identity, body: { text: `c${i}` } })
      expect(res.status).toBe(201)
      lastId = ((await res.json()) as { id: string }).id
    }
    const over = await h.raw('POST', `/api/posts/${post.id}/comments`, { identity, body: { text: '第六条' } })
    expect(over.status).toBe(429)
    expect(await over.json()).toEqual({
      error: { code: 'rate_limited', reason: '评论得太勤了，过一会儿再说', field: 'comment' },
    })
    const del = await h.raw('DELETE', `/api/comments/${lastId}`, { identity })
    expect(del.status).toBe(204)
  })

  it('父评论满 3 人自动隐藏后，回复作者仍可删除自己的回复（3b S-2）', async () => {
    const h = harness()
    const a = await h.newVisitor()
    const b = await h.newVisitor()
    const c = await h.newVisitor()
    const post = await h.api.createPost(a.visitor.id, { text: '帖子' })
    const top = await h.api.createComment(b.visitor.id, { postId: post.id, text: '一级' })
    const reply = await h.api.createComment(c.visitor.id, { postId: post.id, text: '我的回复', replyToId: top.id })
    for (let i = 0; i < 3; i += 1) {
      const reporter = await h.newVisitor()
      await h.api.report(reporter.visitor.id, { targetType: 'comment', targetId: top.id, reason: '广告' })
    }
    // c 已看不到 top 和自己的 reply，但仍可直接删除自己的回复
    expect((await h.api.listComments(c.visitor.id, post.id)).total).toBe(0)
    await h.api.deleteComment(c.visitor.id, reply.id)
    expect(h.fake.dump('post_comments').map((r) => r.id)).toEqual([top.id])
    // 作者 b 仍看得到 top，但 reply 已没了
    const bView = await h.api.listComments(b.visitor.id, post.id)
    expect(bView.total).toBe(1)
    expect(bView.threads[0]!.replyCount).toBe(0)
  })

  it('删帖连带清 post_comments、评论 reports 与 post_conversions；已发出的信号照在且 sourcePostId 读成 null', async () => {
    const h = harness()
    const a = await h.newVisitor()
    const b = await h.newVisitor()
    const c = await h.newVisitor()
    const post = await h.api.createPost(a.visitor.id, { text: '会被删的帖', slice: 'coffee' })
    const top = await h.api.createComment(b.visitor.id, { postId: post.id, text: '一级' })
    const reply = await h.api.createComment(c.visitor.id, { postId: post.id, text: '回复', replyToId: top.id })
    await h.api.report(a.visitor.id, { targetType: 'comment', targetId: reply.id, reason: '垃圾' })
    const sig = await h.api.emitSignal(b.visitor.id, {
      slice: 'coffee', lat: BASE.lat, lng: BASE.lng, placeLabel: '楼下', note: '来一杯', need: 1, ttlMinutes: 30, sourcePostId: post.id,
    })
    expect((await h.api.getPost(a.visitor.id, post.id))?.signalCount).toBe(1)
    expect(h.fake.dump('post_conversions')).toHaveLength(1)

    await h.api.deletePost(a.visitor.id, post.id)
    expect(h.fake.dump('post_comments')).toEqual([])
    expect(h.fake.dump('post_conversions')).toEqual([])
    expect(h.fake.dump('reports').filter((r) => r.target_type === 'comment')).toEqual([])
    const sigAfter = await h.api.getSignal(c.visitor.id, sig.id)
    expect(sigAfter).not.toBeNull()
    expect(sigAfter?.status).toBe('active')
    expect(sigAfter?.sourcePostId).toBeNull()
  })

  it('漂移计数自愈：库里 comment_count / signal_count 失真时，读取自动纠正回权威行数', async () => {
    const h = harness()
    const a = await h.newVisitor()
    const b = await h.newVisitor()
    const post = await h.api.createPost(a.visitor.id, { text: '帖子', slice: 'coffee' })
    await h.api.createComment(b.visitor.id, { postId: post.id, text: '第一条' })
    await h.api.emitSignal(b.visitor.id, {
      slice: 'coffee', lat: BASE.lat, lng: BASE.lng, placeLabel: '楼下', note: '来一杯', need: 1, ttlMinutes: 30, sourcePostId: post.id,
    })
    // 人为改坏缓存计数，模拟无事务中途崩溃
    const client = h.fake.client as { from: (t: string) => { update: (v: unknown) => { eq: (c: string, val: unknown) => Promise<unknown> } } }
    await client.from('posts').update({ comment_count: 99, signal_count: 77 }).eq('id', post.id)

    const got = await h.api.getPost(a.visitor.id, post.id)
    expect(got?.commentCount).toBe(1)
    expect(got?.signalCount).toBe(1)
    const row = h.fake.dump('posts').find((r) => r.id === post.id)!
    expect(row.comment_count).toBe(1)
    expect(row.signal_count).toBe(1)
  })

  it('并发发评论、删评论与并发转信号：commentCount 与 signalCount 最终精确收敛', async () => {
    const h = harness()
    const author = await h.newVisitor()
    const post = await h.api.createPost(author.visitor.id, { text: '热帖', slice: 'coffee' })
    const users = await Promise.all(Array.from({ length: 8 }, () => h.newVisitor()))

    // 8 人并发各发 1 条评论
    const created = await Promise.all(
      users.map((u, i) => h.api.createComment(u.visitor.id, { postId: post.id, text: `并发评论 ${i}` })),
    )
    expect(h.fake.dump('post_comments')).toHaveLength(8)
    expect((await h.api.getPost(author.visitor.id, post.id))?.commentCount).toBe(8)

    // 前 3 人删评论，同时后 3 人各补发 1 条回复
    await Promise.all([
      ...created.slice(0, 3).map((c, i) => h.api.deleteComment(users[i]!.visitor.id, c.id)),
      ...users.slice(5).map((u, i) => h.api.createComment(u.visitor.id, { postId: post.id, text: `并发回复 ${i}`, replyToId: created[3]!.id })),
    ])
    const expectedComments = h.fake.dump('post_comments').length
    expect(expectedComments).toBe(8)
    expect((await h.api.getPost(author.visitor.id, post.id))?.commentCount).toBe(expectedComments)
    expect(h.fake.dump('posts').find((r) => r.id === post.id)?.comment_count).toBe(expectedComments)

    // 6 人并发从同一篇帖子转成信号
    await Promise.all(
      users.slice(0, 6).map((u, i) =>
        h.api.emitSignal(u.visitor.id, {
          slice: 'coffee', lat: BASE.lat, lng: BASE.lng, placeLabel: '楼下', note: `一起 ${i}`, need: 1, ttlMinutes: 30, sourcePostId: post.id,
        }),
      ),
    )
    expect(h.fake.dump('post_conversions')).toHaveLength(6)
    expect((await h.api.getPost(author.visitor.id, post.id))?.signalCount).toBe(6)
    expect(h.fake.dump('posts').find((r) => r.id === post.id)?.signal_count).toBe(6)
  })
})
