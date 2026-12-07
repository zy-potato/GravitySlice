import { describe, expect, it } from 'vitest'

import { createMemoryStore, POST_AUTO_HIDE_REPORTS } from '@/data'
import { DEFAULT_PLACE } from '@/lib/location'
import { makeRegisteredVisitor } from '../support/auth-helper'

describe('V1.4-5 D1 单帖只读分享预览（local 内存契约）', () => {
  it('返回最小脱敏视图：含图文与作者昵称，绝不含坐标、authorId、sliceId、点赞/评论/浏览计数', () => {
    const store = createMemoryStore()
    const author = makeRegisteredVisitor(store, { id: 'pub-author-1', name: '林间咖啡' })
    const authorAcc = store.getAccount(author.id)
    const post = store.createPost(author.id, {
      title: '周末手冲分享',
      text: '路过静安喝一杯浅烘耶加雪菲 #咖啡日常 #同城好店',
      slice: 'coffee',
      category: 'city-guide',
      cityId: DEFAULT_PLACE.cityId,
      placeId: DEFAULT_PLACE.id,
    })

    const preview = store.getPublicPostPreview(post.id)
    expect(preview).not.toBeNull()
    expect(preview).toMatchObject({
      id: post.id,
      authorName: '林间咖啡',
      authorAvatarSeed: author.avatarSeed,
      title: '周末手冲分享',
      text: post.text,
      category: 'city-guide',
      slice: 'coffee',
      placeLabel: `上海 · ${DEFAULT_PLACE.name}`,
      isDemo: false,
      tags: ['咖啡日常', '同城好店'],
    })

    // 严守 D1 最小字段白名单：零作者 id / sliceId / 互动计数 / 坐标
    const keys = Object.keys(preview!)
    for (const forbidden of [
      'author',
      'authorId',
      'sliceId',
      'likeCount',
      'liked',
      'favorited',
      'commentCount',
      'signalCount',
      'meetCount',
      'viewCount',
      'nearbyActive',
      'isMine',
      'cityId',
      'placeId',
      'lat',
      'lng',
      'latGrid',
      'lngGrid',
    ]) {
      expect(keys, `PublicPostPreview 不应包含字段 ${forbidden}`).not.toContain(forbidden)
    }
    expect(JSON.stringify(preview)).not.toContain(author.id)
    if (authorAcc?.sliceId) expect(JSON.stringify(preview)).not.toContain(authorAcc.sliceId)
  })

  it('已删除、达到举报自动隐藏阈值或作者处于注销冷静期的帖子均返回 null', () => {
    let clock = Date.parse('2026-12-07T08:00:00.000Z')
    const store = createMemoryStore({ now: () => clock })
    const author = makeRegisteredVisitor(store, { id: 'pub-author-2', name: '发帖人' })
    const post1 = store.createPost(author.id, { text: '会被删除的帖', slice: 'coffee' })
    const post2 = store.createPost(author.id, { text: '会被隐藏的帖', slice: 'coffee' })
    const post3 = store.createPost(author.id, { text: '冷静期测试帖', slice: 'coffee' })

    // 1. 删除后返回 null
    store.deletePost(author.id, post1.id)
    expect(store.getPublicPostPreview(post1.id)).toBeNull()

    // 2. 达到举报自动隐藏阈值后返回 null
    for (let i = 0; i < POST_AUTO_HIDE_REPORTS; i += 1) {
      const reporter = makeRegisteredVisitor(store, { id: `pub-rep-${i}` })
      store.report(reporter.id, { targetType: 'post', targetId: post2.id, reason: '广告或刷屏' })
    }
    expect(store.getPublicPostPreview(post2.id)).toBeNull()

    // 3. 作者进入注销冷静期后返回 null；撤销注销后恢复可见
    const acc = store.getAccount(author.id)!
    const identityId = acc.identities[0]!.id
    const sent = store.sendAuthCode({ visitorId: author.id, provider: 'email', identityId, purpose: 'delete_account' })
    store.requestAccountDeletion(author.id, { identityId, code: sent.demoCode! })
    expect(store.getPublicPostPreview(post3.id)).toBeNull()

    store.cancelAccountDeletion(author.id)
    expect(store.getPublicPostPreview(post3.id)?.id).toBe(post3.id)

    // 4. 不存在的 postId 返回 null
    expect(store.getPublicPostPreview('non-existent-id')).toBeNull()
    clock += 1000
  })

  it('演示帖支持只读预览并保留 isDemo=true', () => {
    const store = createMemoryStore()
    const seeded = store.seed({
      visitors: [{ id: 'demo-author-1', name: '演示旅人', isDemo: true }],
      posts: [{ id: 'demo-post-pub-1', visitorId: 'demo-author-1', text: '演示帖子内容', slice: 'fresh-air', isDemo: true }],
    })
    const preview = store.getPublicPostPreview(seeded.posts[0]!.id)
    expect(preview).toMatchObject({
      id: 'demo-post-pub-1',
      authorName: '演示旅人',
      isDemo: true,
    })
  })
})
