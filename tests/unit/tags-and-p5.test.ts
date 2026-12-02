/**
 * V1.2-4 P5（评论点赞 / 作者赞过 / @提到）与 P6（#轻量话题提取与过滤）单元测试。
 */
import { describe, expect, it } from 'vitest'

import { DataError } from '@/data/store'
import { extractPostTags, normalizeTagFilter } from '@/lib/tags'
import { createRegisteredMemoryStore } from '../support/auth-helper'

describe('extractPostTags & normalizeTagFilter（P6）', () => {
  it('按出现顺序提取最多 5 个不区分大小写去重标签，单标签 ≤ 16 码点', () => {
    const tags = extractPostTags(
      '今天去了 #手冲咖啡 #Coffee #coffee #周末-散步_01 #第四 #第五 #第六，还有 #太长了aaaaaaaaaaaaa，标点#末班车。结束',
    )
    expect(tags).toEqual(['手冲咖啡', 'Coffee', '周末-散步_01', '第四', '第五'])
    expect(extractPostTags('##空 # #123 #tag!')).toEqual(['空', '123', 'tag'])
  })

  it('normalizeTagFilter 支持带或不带 #，超长或含空格判为 invalid', () => {
    expect(normalizeTagFilter(undefined)).toEqual({ value: null, valid: true })
    expect(normalizeTagFilter('')).toEqual({ value: null, valid: true })
    expect(normalizeTagFilter('#手冲')).toEqual({ value: '手冲', valid: true })
    expect(normalizeTagFilter('  Coffee ')).toEqual({ value: 'Coffee', valid: true })
    expect(normalizeTagFilter('a b')).toEqual({ value: null, valid: false })
    expect(normalizeTagFilter('字'.repeat(17))).toEqual({ value: null, valid: false })
  })
})

describe('MemoryStore P5 评论赞/@提到 与 P6 话题标签（V1.2-4）', () => {
  it('支持评论点赞、作者赞过标记与删除清理，无赞无提及时维持精确字段集合', () => {
    const t0 = Date.UTC(2026, 10, 27, 10, 0, 0)
    const store = createRegisteredMemoryStore({ now: () => t0 })
    const author = store.ensureVisitor({ name: '作者甲' })
    const fan = store.ensureVisitor({ name: '评论乙' })
    const reader = store.ensureVisitor({ name: '路人丙' })
    const post = store.createPost(author.id, { text: '今天晒晒太阳 #春日散步 #手冲' })
    expect(post.tags).toEqual(['春日散步', '手冲'])

    const c = store.createComment(fan.id, { postId: post.id, text: '同感同感' })
    expect('likeCount' in c).toBe(false)
    expect('authorLiked' in c).toBe(false)

    // 路人点赞
    const afterReader = store.setCommentLike(reader.id, c.id, true)
    expect(afterReader.likeCount).toBe(1)
    expect(afterReader.liked).toBe(true)
    expect(afterReader.authorLiked).toBeUndefined()

    // 帖子作者点赞 → authorLiked = true
    const afterAuthor = store.setCommentLike(author.id, c.id, true)
    expect(afterAuthor.likeCount).toBe(2)
    expect(afterAuthor.liked).toBe(true)
    expect(afterAuthor.authorLiked).toBe(true)

    // 评论本人再读可见 2 赞与 authorLiked
    const page = store.listComments(fan.id, post.id)
    expect(page.threads[0]!.comment.likeCount).toBe(2)
    expect(page.threads[0]!.comment.authorLiked).toBe(true)
    expect(page.threads[0]!.comment.liked).toBeUndefined()

    // 取消赞归零后恢复省略默认字段
    store.setCommentLike(author.id, c.id, false)
    store.setCommentLike(reader.id, c.id, false)
    const afterUnlike = store.listComments(fan.id, post.id).threads[0]!.comment
    expect('likeCount' in afterUnlike).toBe(false)
    expect('authorLiked' in afterUnlike).toBe(false)

    // 删除评论后点赞不可再查
    store.deleteComment(fan.id, c.id)
    expect(() => store.setCommentLike(reader.id, c.id, true)).toThrow(DataError)
  })

  it('评论支持 @ 互关/搭子：拒绝非互关非搭子、发 mention 通知且不与同帖 comment/reply 重复通知', () => {
    let t = Date.UTC(2026, 10, 27, 11, 0, 0)
    const store = createRegisteredMemoryStore({ now: () => t })
    const author = store.ensureVisitor({ name: '发帖者' })
    const mutual = store.ensureVisitor({ name: '互关好友' })
    const stranger = store.ensureVisitor({ name: '陌生人' })

    store.followUser(author.id, mutual.id)
    store.followUser(mutual.id, author.id)

    const post = store.createPost(author.id, { text: '周末探店 #咖啡' })
    // 陌生人静默忽略：不出现在 mentions，也不发 mention 通知
    const ignoredMention = store.createComment(author.id, { postId: post.id, text: '呼叫', mentionIds: [stranger.id] })
    expect(ignoredMention.mentions).toBeUndefined()
    expect(store.listNotifications(stranger.id, 'all').items).toEqual([])

    t += 1000
    const created = store.createComment(author.id, {
      postId: post.id,
      text: '一起去吗',
      mentionIds: [mutual.id],
    })
    expect(created.mentions?.map((m) => m.name)).toEqual(['互关好友'])
    const notifs = store.listNotifications(mutual.id, 'comments')
    expect(notifs.items.some((n) => n.kind === 'mention' && n.comment?.id === created.id)).toBe(true)

    t += 1000
    const mutualPost = store.createPost(mutual.id, { text: '我的帖子' })
    store.createComment(author.id, {
      postId: mutualPost.id,
      text: '来看看',
      mentionIds: [mutual.id],
    })
    const mutualCommentsNotifs = store
      .listNotifications(mutual.id, 'comments')
      .items.filter((n) => n.post?.id === mutualPost.id)
    expect(mutualCommentsNotifs).toHaveLength(1)
    expect(mutualCommentsNotifs[0]!.kind).toBe('comment')
  })

  it('P6 #话题 触发敏感词校验并支持 listPosts / searchPosts 按 tag 筛选', () => {
    const store = createRegisteredMemoryStore({ now: () => Date.UTC(2026, 10, 27, 12, 0, 0) })
    const a = store.ensureVisitor({ name: '探店达人' })
    expect(() => store.createPost(a.id, { text: '好茶 #赌博测试' })).toThrow(DataError)

    const p1 = store.createPost(a.id, { text: '今日冷萃 #手冲咖啡 #周末' })
    const p2 = store.createPost(a.id, { text: '傍晚散步 #落日' })
    expect(store.listPosts(a.id, { tag: '#手冲咖啡' }).items.map((p) => p.id)).toEqual([p1.id])
    expect(store.listPosts(a.id, { tag: '落日' }).items.map((p) => p.id)).toEqual([p2.id])
    expect(store.searchPosts(a.id, '今日', { tag: '#周末' }).items.map((p) => p.id)).toEqual([p1.id])
  })
})
