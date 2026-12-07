/**
 * V1.4-6a 契约单测（docs/data/v1.4-6-polish-and-mentions.md）：
 * - C2：个人主页「搭子数」计算口径、双向拉黑剔除、他人开启 hideFollowLists 归零防探测；
 * - D2：发帖正文 `@` 提及仅限互关/搭子、上限截断、发帖与 24h 编辑通知去重、读时拉黑过滤、D1 分享预览零泄露。
 */
import { describe, expect, it } from 'vitest'

import { POST_MENTIONS_MAX, createMemoryStore, type DataError } from '@/data'

function makeEnv() {
  let clock = Date.parse('2026-12-07T10:00:00.000Z')
  const store = createMemoryStore({ now: () => clock })
  const advance = (ms: number) => {
    clock += ms
  }

  let seq = 1
  const makeRegistered = (name: string) => {
    const email = `u${seq++}@v146a.example.com`
    const sent = store.sendAuthCode({ provider: 'email', identifier: email, purpose: 'login_or_register' })
    const res = store.authenticateWithCode({
      provider: 'email',
      identifier: email,
      code: sent.demoCode!,
      ageConfirmed: true,
    })
    store.updateVisitorName(res.account.id, name)
    return res.account
  }

  const makeBuddies = (aId: string, bId: string) => {
    const sig = store.emitSignal(aId, {
      slice: 'coffee',
      note: '一起喝杯咖啡',
      need: 1,
      ttlMinutes: 60,
      lat: 31.2304,
      lng: 121.4737,
      placeLabel: '上海 · 人民广场',
    })
    const resp = store.respond(bId, sig.id)
    store.accept(aId, resp.id)
    const room = store.getMeetRoom(aId, sig.id)!
    store.sendMeetMessage(aId, room.id, '到了')
    store.sendMeetMessage(bId, room.id, '我也到了')
    store.wishBuddy(aId, room.id)
    store.wishBuddy(bId, room.id)
    store.collapseSignal(aId, sig.id)
  }

  return { store, advance, makeRegistered, makeBuddies }
}

describe('V1.4-6a C2：个人主页搭子数与隐私边界', () => {
  it('本人主页返回真实搭子数；他人未隐藏可见、开启 hideFollowLists 后他人看到 0 防探测，拉黑双向清零', () => {
    const { store, makeRegistered, makeBuddies } = makeEnv()
    const a = makeRegistered('甲')
    const b = makeRegistered('乙')
    const c = makeRegistered('丙')

    expect(store.getUserProfile(a.id, a.sliceId!)?.counts.buddyCount).toBe(0)

    makeBuddies(a.id, b.id)
    expect(store.getUserProfile(a.id, a.sliceId!)?.counts.buddyCount).toBe(1)
    expect(store.getUserProfile(c.id, a.sliceId!)?.counts.buddyCount).toBe(1)
    expect(store.getSocialCounts(c.id, a.id).buddyCount).toBe(1)

    // 甲开启「隐藏关注与粉丝列表」后，丙看不到甲的搭子数（服务端恒返回 0），甲本人仍看到 1
    store.setPrivacySettings(a.id, { hideFollowLists: true })
    const profileSeenByC = store.getUserProfile(c.id, a.sliceId!)
    expect(profileSeenByC?.followListsHidden).toBe(true)
    expect(profileSeenByC?.counts.buddyCount).toBe(0)
    expect(store.getSocialCounts(c.id, a.id).buddyCount).toBe(0)
    expect(store.getUserProfile(a.id, a.sliceId!)?.counts.buddyCount).toBe(1)
    expect(store.getSocialCounts(a.id).buddyCount).toBe(1)

    // 关闭隐藏后恢复可见；拉黑乙后搭子双向清零
    store.setPrivacySettings(a.id, { hideFollowLists: false })
    expect(store.getUserProfile(c.id, a.sliceId!)?.counts.buddyCount).toBe(1)
    store.block(a.id, b.id)
    expect(store.getUserProfile(a.id, a.sliceId!)?.counts.buddyCount).toBe(0)
    expect(store.getUserProfile(c.id, a.sliceId!)?.counts.buddyCount).toBe(0)
  })
})

describe('V1.4-6a D2：发帖正文 @ 提及与通知去重', () => {
  it('仅允许 @ 互关或搭子，静默过滤陌生人/自己/冷静期用户并按上限截断；非数组抛 invalid_input', () => {
    const { store, makeRegistered, makeBuddies } = makeEnv()
    const author = makeRegistered('作者')
    const mutual = makeRegistered('互关友')
    const buddy = makeRegistered('线下搭子')
    const stranger = makeRegistered('陌生人')
    const extraMutuals = Array.from({ length: POST_MENTIONS_MAX }, (_, i) => makeRegistered(`友${i + 1}`))

    store.followUser(author.id, mutual.id)
    store.followUser(mutual.id, author.id)
    makeBuddies(author.id, buddy.id)
    for (const u of extraMutuals) {
      store.followUser(author.id, u.id)
      store.followUser(u.id, author.id)
    }

    // 非数组格式报错
    expect(() =>
      store.createPost(author.id, { text: '测试非法提及', mentionIds: 'bad' as unknown as string[] }),
    ).toThrowError()
    try {
      store.createPost(author.id, { text: '测试非法提及', mentionIds: 'bad' as unknown as string[] })
    } catch (err) {
      expect((err as DataError).code).toBe('invalid_input')
    }

    // 传入 自己 + 陌生人 + 重复 + 超过 POST_MENTIONS_MAX
    const post = store.createPost(author.id, {
      text: '周末一起去打球',
      mentionIds: [author.id, stranger.id, mutual.id, mutual.id, buddy.id, ...extraMutuals.map((u) => u.id)],
    })
    expect(post.mentions?.map((m) => m.id)).toEqual([
      mutual.id,
      buddy.id,
      extraMutuals[0]!.id,
      extraMutuals[1]!.id,
      extraMutuals[2]!.id,
    ])
    expect(post.mentions).toHaveLength(POST_MENTIONS_MAX)

    // 互关与搭子收到 kind='mention' 且 comment=null 的帖子提及通知；陌生人零通知
    const mutualNotifs = store.listNotifications(mutual.id, 'comments').items
    expect(mutualNotifs).toHaveLength(1)
    expect(mutualNotifs[0]!.kind).toBe('mention')
    expect(mutualNotifs[0]!.comment).toBeNull()
    expect(mutualNotifs[0]!.post?.id).toBe(post.id)
    expect(mutualNotifs[0]!.actors[0]?.id).toBe(author.id)
    expect(store.getNotificationUnread(mutual.id).comments).toBe(1)

    const buddyNotifs = store.listNotifications(buddy.id, 'comments').items
    expect(buddyNotifs).toHaveLength(1)
    expect(buddyNotifs[0]!.comment).toBeNull()

    expect(store.listNotifications(stranger.id, 'all').items).toHaveLength(0)

    // exportStoredPost 保留 mentionIds
    expect(store.exportStoredPost(post.id)?.mentionIds).toEqual(post.mentions?.map((m) => m.id))
  })

  it('24h 编辑支持更新 mentionIds、新增补发一次通知且删改重加不重复刷屏；拉黑后读时剔除', () => {
    const { store, advance, makeRegistered } = makeEnv()
    const author = makeRegistered('作者')
    const u1 = makeRegistered('友1')
    const u2 = makeRegistered('友2')
    const viewer = makeRegistered('看客')

    for (const u of [u1, u2]) {
      store.followUser(author.id, u.id)
      store.followUser(u.id, author.id)
    }

    const post = store.createPost(author.id, { text: '初始内容', mentionIds: [u1.id] })
    expect(store.listNotifications(u1.id, 'comments').items).toHaveLength(1)

    // 不传 mentionIds 编辑文本：保留原提及
    advance(1000)
    const edited1 = store.editPost(author.id, post.id, { text: '修改了正文' })
    expect(edited1.mentions?.map((m) => m.id)).toEqual([u1.id])
    expect(edited1.editsLeft).toBe(4)

    // 传入与现有完全一致的 mentionIds：幂等返回不计编辑次数
    const noop = store.editPost(author.id, post.id, { mentionIds: [u1.id] })
    expect(noop.editsLeft).toBe(4)

    // 移除 u1、新增 u2：u2 收到 1 条通知
    advance(1000)
    const edited2 = store.editPost(author.id, post.id, { mentionIds: [u2.id] })
    expect(edited2.mentions?.map((m) => m.id)).toEqual([u2.id])
    expect(edited2.editsLeft).toBe(3)
    expect(store.listNotifications(u2.id, 'comments').items).toHaveLength(1)

    // 再把 u1 加回来：不重复给 u1 发第二条帖子提及通知
    advance(1000)
    const edited3 = store.editPost(author.id, post.id, { mentionIds: [u1.id, u2.id] })
    expect(edited3.mentions?.map((m) => m.id)).toEqual([u1.id, u2.id])
    expect(store.listNotifications(u1.id, 'comments').items).toHaveLength(1)

    // 看客拉黑 u1 后，看客看到的 post.mentions 自动过滤掉 u1，仅见 u2
    store.block(viewer.id, u1.id)
    expect(store.getPost(viewer.id, post.id)?.mentions?.map((m) => m.id)).toEqual([u2.id])
  })

  it('D1 未登录单帖分享预览绝不返回 mentions 字段', () => {
    const { store, makeRegistered } = makeEnv()
    const a = makeRegistered('分享作者')
    const b = makeRegistered('被提及互关')
    store.followUser(a.id, b.id)
    store.followUser(b.id, a.id)
    const post = store.createPost(a.id, { text: '带提及的分享帖', mentionIds: [b.id] })
    expect(post.mentions?.map((m) => m.id)).toEqual([b.id])

    const preview = store.getPublicPostPreview(post.id)
    expect(preview).not.toBeNull()
    expect('mentions' in (preview as unknown as Record<string, unknown>)).toBe(false)
  })
})
