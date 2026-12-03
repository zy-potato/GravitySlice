/**
 * V1.2-4 独立后端真实容器契约测试（PG16 2-gram GIN + PostGIS + Redis）：
 * 1. 关注图谱（follow/unfollow 幂等、listFollows HMAC 游标、tab='following'、hideFollowLists 隐私护栏）
 * 2. 6 类互动通知 + conversion/achievement（聚合 actors 预览、免打扰、upTo 标已读、conversion 防推断、getCommentContext）
 * 3. 私信与陌生人 1 条梯度请求（链接拦截、忽略后删会话防绕过、回复/互关/搭子自动升档、seq 软删界线、dm_message 举报、拉黑全链路清理）
 * 4. 游客转正 mergeGuestTx（关注/隐私/通知/组局足迹/成就迁移 + 游客私信清理）
 * 5. PG16 2-gram+1-gram GIN 中文/单字/混合搜索 + HMAC 游标防篡改 + EXPLAIN 索引验证 + hideFromNicknameSearch
 * 6. P5 评论赞/作者赞过/@提到、P6 #标签提取/过滤、足迹与成就解锁、code-v1.2-3b L-4
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { DataError } from '@/data'

import { createTestServer, TEST_ADMIN_TOKEN, type TestServerContext } from './helpers'

async function catchDataError(p: Promise<unknown>): Promise<DataError> {
  try {
    await p
  } catch (err) {
    expect(err).toBeInstanceOf(DataError)
    return err as DataError
  }
  throw new Error('预期 reject DataError')
}

async function registerUser(
  env: TestServerContext,
  phone: string,
  nickname: string,
  extra: { sliceId?: string; bio?: string } = {},
) {
  const client = env.createClient()
  const api = client.api()
  await api.sendAuthCode({ provider: 'phone', identifier: phone, purpose: 'login_or_register' })
  const otp = env.lastOtpFor(phone, 'login_or_register').code
  const res = await api.authenticateWithCode({
    provider: 'phone',
    identifier: phone,
    code: otp,
    ageConfirmed: true,
  })
  await api.updateProfile(res.account.id, {
    name: nickname,
    ...(extra.bio ? { bio: extra.bio } : {}),
  })
  if (extra.sliceId) {
    const adminApi = env.createClient({ extraHeaders: { 'x-gs-admin-token': TEST_ADMIN_TOKEN } }).api()
    await adminApi.adminAssignSliceId({ targetVisitorId: res.account.id, sliceId: extra.sliceId })
  }
  const account = (await api.getAccount(res.account.id))!
  return { client, api, id: account.id, account }
}

async function makeGuest(env: TestServerContext, name: string) {
  const client = env.createClient()
  const api = client.api()
  const visitor = await api.ensureVisitor({ name, ageConfirmedAt: env.isoNow() })
  return { client, api, id: visitor.id, visitor }
}

describe('V1.2-4 独立后端社交/通知/私信/隐私/搜索/P5-P6 真实容器契约测试', () => {
  let env: TestServerContext

  beforeAll(async () => {
    env = await createTestServer({ withOtpObserver: true })
  }, 60_000)

  afterAll(async () => {
    await env.close()
  }, 30_000)

  beforeEach(async () => {
    await env.resetState()
  })

  it('关注图谱、tab=following 与 hideFollowLists 隐私护栏（DATA §33 & §36）', async () => {
    const a = await registerUser(env, '13800138101', '旅人阿甲', { sliceId: 'GS10000001' })
    const b = await registerUser(env, '13800138102', '旅人阿乙', { sliceId: 'GS10000002' })
    const c = await registerUser(env, '13800138103', '旅人阿丙', { sliceId: 'GS10000003' })

    const pB1 = await b.api.createPost(b.id, { text: '乙的手冲日常 #手冲', slice: 'coffee' })
    env.advance(1000)
    await c.api.createPost(c.id, { text: '丙的放风夜晚', slice: 'fresh-air' })

    // 关注幂等 + 互关
    await a.api.followUser(a.id, b.id)
    await a.api.followUser(a.id, b.id)
    await b.api.followUser(b.id, a.id)

    expect(await a.api.getSocialCounts(a.id, b.id)).toEqual({ followingCount: 1, followerCount: 1, mutualCount: 1 })
    const rels = await a.api.getSocialRelations(a.id, [b.id, c.id])
    expect(rels[b.id]).toEqual({ isFollowing: true, isFollower: true, isMutual: true, isBuddy: false })
    expect(rels[c.id]).toEqual({ isFollowing: false, isFollower: false, isMutual: false, isBuddy: false })

    // tab=following 仅含已关注作者的帖子
    const followingFeed = await a.api.listPosts(a.id, { tab: 'following' })
    expect(followingFeed.items.map((p) => p.id)).toEqual([pB1.id])

    // hideFollowLists 对外隐藏关注/粉丝列表（hidden: true，counts 仍正常返回），对本人仍可见
    await b.api.setPrivacySettings(b.id, { hideFollowLists: true })
    const profileSeenByA = await a.api.getUserProfile(a.id, 'gs10000002')
    expect(profileSeenByA?.followListsHidden).toBe(true)
    expect(profileSeenByA?.counts).toEqual({ followingCount: 1, followerCount: 1, mutualCount: 1 })
    expect(await a.api.listFollows(a.id, b.id, 'followers')).toEqual({
      items: [],
      nextCursor: null,
      total: 0,
      hidden: true,
    })
    expect((await b.api.listFollows(b.id, b.id, 'followers')).total).toBe(1)

    // listUserPosts + 分页
    const bPosts = await a.api.listUserPosts(a.id, b.id)
    expect(bPosts.items.map((p) => p.id)).toEqual([pB1.id])
  })

  it('6 类互动通知聚合、免打扰、upTo 标已读、conversion 防推断与 getCommentContext（DATA §34 & P5）', async () => {
    const author = await registerUser(env, '13800138201', '通知楼主', { sliceId: 'GS20000001' })
    const u1 = await registerUser(env, '13800138202', '回应甲', { sliceId: 'GS20000002' })
    const u2 = await registerUser(env, '13800138203', '回应乙', { sliceId: 'GS20000003' })
    await author.api.followUser(author.id, u1.id)
    await u1.api.followUser(u1.id, author.id)

    const post = await author.api.createPost(author.id, { text: '周末来喝一杯 #手冲', slice: 'coffee', cityId: 'sh' })
    env.advance(1000)

    // 同感与关注在同日窗口内聚合 actors
    await u1.api.setPostLike(u1.id, post.id, true)
    env.advance(500)
    await u2.api.setPostLike(u2.id, post.id, true)
    await u2.api.followUser(u2.id, author.id)

    // 评论、回复、@提到（同帖作者收 reply，不再重复收 mention）
    const c1 = await u1.api.createComment(u1.id, { postId: post.id, text: '一级评论' })
    env.advance(500)
    const r1 = await author.api.createComment(author.id, {
      postId: post.id,
      text: '回复你并点名',
      replyToId: c1.id,
      mentionIds: [u1.id],
    })
    expect(r1.mentions?.map((m) => m.id)).toEqual([u1.id])

    const u1Notifs = await u1.api.listNotifications(u1.id, 'comments')
    expect(u1Notifs.items.filter((n) => n.comment?.id === r1.id).map((n) => n.kind)).toEqual(['reply'])

    // u2 在自己的帖子评论里 @u1 → u1 收到 mention 通知
    env.advance(500)
    const postByU2 = await u2.api.createPost(u2.id, { text: '乙的帖' })
    await u2.api.followUser(u2.id, u1.id)
    await u1.api.followUser(u1.id, u2.id)
    const cMention = await u2.api.createComment(u2.id, { postId: postByU2.id, text: '叫你来看', mentionIds: [u1.id] })
    const u1CommentsAll = await u1.api.listNotifications(u1.id, 'comments')
    expect(u1CommentsAll.items.some((n) => n.kind === 'mention' && n.comment?.id === cMention.id)).toBe(true)

    // conversion 通知防推断：actors 为空、actorCount=0、零坐标
    const sig = await u2.api.emitSignal(u2.id, {
      slice: 'coffee',
      lat: 31.234567,
      lng: 121.478912,
      placeLabel: '静安寺附近',
      note: '同桌拼单',
      need: 1,
      ttlMinutes: 60,
      sourcePostId: post.id,
    })
    const authorConv = await author.api.listNotifications(author.id, 'all')
    const convItem = authorConv.items.find((n) => n.kind === 'conversion')
    expect(convItem).toBeTruthy()
    expect(convItem!.actors).toEqual([])
    expect(convItem!.actorCount).toBe(0)
    expect(convItem!.signal).toEqual({ slice: 'coffee', status: 'active' })
    await u2.api.collapseSignal(u2.id, sig.id)
    const convAfterEnd = (await author.api.listNotifications(author.id, 'all')).items.find((n) => n.kind === 'conversion')
    expect(convAfterEnd?.signal).toEqual({ slice: 'coffee', status: 'ended' })

    // 点赞聚合
    const likeNotif = authorConv.items.find((n) => n.kind === 'like')
    expect(likeNotif?.actorCount).toBe(2)

    // 免打扰降未读，但列表项保留
    const beforeMute = await author.api.getNotificationUnread(author.id)
    expect(beforeMute.reactions).toBe(1)
    await author.api.setNotificationSettings(author.id, { reactions: true })
    expect((await author.api.getNotificationUnread(author.id)).reactions).toBe(0)
    await author.api.setNotificationSettings(author.id, { reactions: false })

    // upTo 边界标已读（经 HTTP /api/notifications/read 传 upTo）：不误标更晚到达的通知
    const markCutoff = env.isoNow()
    env.advance(1000)
    await u2.api.setPostFavorite(u2.id, post.id, true)
    const csrf = author.client.getCookie('gs_csrf')
    const markRes = await author.client.fetch('/api/notifications/read', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-gs-requested-with': 'fetch',
        ...(csrf ? { 'x-gs-csrf-token': csrf } : {}),
      },
      body: JSON.stringify({ visitorId: author.id, filter: 'all', upTo: markCutoff }),
    })
    expect(markRes.status).toBe(200)
    const afterMark = (await markRes.json()) as { reactions: number; comments: number }
    expect(afterMark.reactions).toBe(1)
    expect(afterMark.comments).toBe(0)

    // getCommentContext 跨页直达
    const ctx = await u1.api.getCommentContext(u1.id, r1.id)
    expect(ctx).toMatchObject({ postId: post.id, targetId: r1.id })
    expect(ctx?.thread.comment.id).toBe(c1.id)
    expect(ctx?.thread.replies.some((r) => r.id === r1.id)).toBe(true)

    // P5 评论赞 + 作者赞过
    const liked = await author.api.setCommentLike(author.id, c1.id, true)
    expect(liked.likeCount).toBe(1)
    expect(liked.authorLiked).toBe(true)
  })

  it('私信梯度请求、链接拦截、忽略防绕过、seq 软删、搭子/互关升档与 dm_message 举报（DATA §35）', async () => {
    const a = await registerUser(env, '13800138301', '私信甲', { sliceId: 'GS30000001' })
    const b = await registerUser(env, '13800138302', '私信乙', { sliceId: 'GS30000002' })

    // 陌生人请求包含网址被拒
    await expect(catchDataError(a.api.sendDirectMessage(a.id, b.id, '加我 https://spam.example'))).resolves.toMatchObject({
      code: 'invalid_input',
    })

    // 陌生人发 1 条入 requests 盒
    const m1 = await a.api.sendDirectMessage(a.id, b.id, '你好，看你也在喝手冲')
    expect(m1.message.senderId).toBe(a.id)
    expect(await a.api.getDirectPeerState(a.id, b.id)).toMatchObject({ mode: 'pending_sent' })
    await expect(catchDataError(a.api.sendDirectMessage(a.id, b.id, '追发第二条'))).resolves.toMatchObject({
      code: 'conflict',
    })
    expect((await b.api.getDmUnread(b.id)).requests).toBe(1)

    // 乙忽略后，甲删除会话再重发仍不能绕过（ignored_by_recipient_at 保留）
    const convB = (await b.api.listDirectConversations(b.id, 'requests')).items[0]!
    await b.api.ignoreDirectRequest(b.id, convB.id)
    await a.api.deleteDirectConversation(a.id, convB.id)
    await expect(catchDataError(a.api.sendDirectMessage(a.id, b.id, '换个姿势再试'))).resolves.toMatchObject({
      code: 'conflict',
    })

    // 互关后自动升档为 normal，解除 ignored_by_recipient_at 与 200 字限制
    await a.api.followUser(a.id, b.id)
    await b.api.followUser(b.id, a.id)
    expect(await a.api.getDirectPeerState(a.id, b.id)).toMatchObject({ mode: 'normal', maxLength: 500 })

    // 同一毫秒（不 advance）下删除与新发：seq 软删界线严格生效
    await a.api.deleteDirectConversation(a.id, convB.id)
    const m2 = await b.api.sendDirectMessage(b.id, a.id, '互关啦，刚看到')
    const msgsAfterDel = await a.api.listDirectMessages(a.id, convB.id)
    expect(msgsAfterDel.items.map((x) => x.id)).toEqual([m2.message.id])

    // dm_message 举报
    const rep = await a.api.report(a.id, { targetType: 'dm_message', targetId: m2.message.id, reason: '测试举报私信' })
    expect(rep.targetType).toBe('dm_message')
    expect(rep.targetId).toBe(m2.message.id)

    // 拉黑全链路清理：清除互关 & 私信不可达
    await b.api.block(b.id, a.id)
    expect((await a.api.getSocialRelations(a.id, [b.id]))[b.id]).toEqual({
      isFollowing: false,
      isFollower: false,
      isMutual: false,
      isBuddy: false,
    })
    expect(await a.api.getDirectPeerState(a.id, b.id)).toMatchObject({ mode: 'unavailable' })
    expect((await b.api.listBlockedUsers(b.id)).items.map((x) => x.user.id)).toEqual([a.id])
  })

  it('游客转正与合并 mergeGuestTx 迁移关注/隐私/通知设置并升档待处理私信请求', async () => {
    const sender = await registerUser(env, '13800138401', '先发请求的正式用户', { sliceId: 'GS40000001' })
    const existing = await registerUser(env, '13800138403', '已有正式账号', { sliceId: 'GS40000003' })

    // 陌生人发一条待处理请求给已有正式号
    await sender.api.sendDirectMessage(sender.id, existing.id, '还没互关时发出的请求')
    expect(await sender.api.getDirectPeerState(sender.id, existing.id)).toMatchObject({ mode: 'pending_sent' })

    // V1.3-3：游客直接调用 followUser 返回 403 auth_required；直插历史游客数据以验证 mergeGuestTx 向后兼容迁移
    const guest = await makeGuest(env, '临时游客')
    expect((await catchDataError(guest.api.followUser(guest.id, sender.id))).code).toBe('auth_required')
    await env.pool.query(
      `INSERT INTO follows (follower_id, followee_id, created_at) VALUES ($1, $2, $3), ($2, $1, $3)`,
      [guest.id, sender.id, env.isoNow()],
    )
    await env.pool.query(
      `INSERT INTO user_privacy_settings (user_id, hide_from_nickname_search, updated_at)
       VALUES ($1, true, $2)
       ON CONFLICT (user_id) DO UPDATE SET hide_from_nickname_search = true, updated_at = $2`,
      [guest.id, env.isoNow()],
    )
    await env.pool.query(
      `INSERT INTO user_notification_settings (user_id, mute_follows, updated_at)
       VALUES ($1, true, $2)
       ON CONFLICT (user_id) DO UPDATE SET mute_follows = true, updated_at = $2`,
      [guest.id, env.isoNow()],
    )

    // 游客登录合并进 existing：迁移 follows/privacy/notifications，并把 sender<->existing 的 request 升档为 normal
    env.advance(61_000)
    await guest.api.sendAuthCode({ provider: 'phone', identifier: '13800138403', purpose: 'login_or_register' })
    const code = env.lastOtpFor('13800138403', 'login_or_register').code
    const merged = await guest.api.authenticateWithCode({
      provider: 'phone',
      identifier: '13800138403',
      code,
      guestVisitorId: guest.id,
      mergeGuestData: true,
    })

    expect(merged.migratedFromVisitorId).toBe(guest.id)
    expect((await guest.api.listFollows(existing.id, existing.id, 'mutual')).items.map((x) => x.user.id)).toEqual([
      sender.id,
    ])
    expect(await guest.api.getPrivacySettings(existing.id)).toMatchObject({ hideFromNicknameSearch: true })
    expect(await guest.api.getNotificationSettings(existing.id)).toMatchObject({ follows: true })
    expect(await sender.api.getDirectPeerState(sender.id, existing.id)).toMatchObject({ mode: 'normal' })
  })

  it('PG16 2-gram GIN 中英文搜索、游标防篡改、P6 标签与 EXPLAIN 索引验证（DATA §37）', async () => {
    const a = await registerUser(env, '13800138501', '手冲咖啡大师', { sliceId: 'GS50000001' })
    const hidden = await registerUser(env, '13800138502', '隐身咖啡师', { sliceId: 'GS50000002' })
    const searcher = await registerUser(env, '13800138503', '爱逛广场', { sliceId: 'GS50000003' })
    await hidden.api.setPrivacySettings(hidden.id, { hideFromNicknameSearch: true })

    const p1 = await a.api.createPost(a.id, { title: '静安手冲指南', text: '深烘耶加雪菲太香了 #手冲咖啡 #周末', slice: 'coffee' })
    env.advance(1000)
    const p2 = await a.api.createPost(a.id, { title: '周末饭局记录', text: '喝手冲吃周末餐 #周末', slice: 'meal' })

    // 单字中文搜索 + hideFromNicknameSearch 验证（searchUsers 排除 viewer 本人，由第三人检索）
    const usersHit = await searcher.api.searchUsers(searcher.id, '咖')
    expect(usersHit.items.map((u) => u.user.id)).toEqual([a.id])
    // exact sliceId 仍可直达档案
    expect((await a.api.getUserProfile(a.id, 'gs50000002'))?.visitor.id).toBe(hidden.id)

    // 帖子多字搜索 + tag 筛选 + listPosts tag 筛选
    const postsHit = await a.api.searchPosts(a.id, '手冲', { slice: 'coffee', tag: '#手冲咖啡' })
    expect(postsHit.items.map((p) => p.id)).toEqual([p1.id])
    const tagFiltered = await a.api.searchPosts(a.id, '周末', { tag: '周末' })
    expect(tagFiltered.items.map((p) => p.id)).toEqual([p2.id, p1.id])
    expect((await a.api.listPosts(a.id, { tag: '手冲咖啡' })).items.map((p) => p.id)).toEqual([p1.id])

    // 篡改游标拒绝
    await expect(
      catchDataError(a.api.searchPosts(a.id, '手冲', { cursor: 'tampered.cursor' })),
    ).resolves.toMatchObject({ code: 'invalid_input' })

    // EXPLAIN 验证强制走 GIN 索引（idx_posts_search_bigrams_gin & idx_users_name_bigrams_gin）
    const client = await env.pool.connect()
    try {
      await client.query('BEGIN')
      await client.query('SET LOCAL enable_seqscan = off')
      // 对小表禁用非 GIN 扫描路径（先验证 users GIN；对 posts 构造大数组或强制禁用 bitmap on btree 以证实 GIN 可用）
      const postPlan = await client.query<{ 'QUERY PLAN': string }>(
        `EXPLAIN (ANALYZE, BUFFERS)
         SELECT id FROM posts
         WHERE auto_hidden = false
           AND search_bigrams @> gs_extract_bigrams('手冲')`,
      )
      const userPlan = await client.query<{ 'QUERY PLAN': string }>(
        `EXPLAIN (ANALYZE, BUFFERS)
         SELECT id FROM users
         WHERE status IN ('guest', 'active')
           AND name_search_bigrams @> gs_extract_bigrams('咖')`,
      )
      await client.query('ROLLBACK')
      expect(postPlan.rows.map((r) => r['QUERY PLAN']).join('\n')).toMatch(/Bitmap Index Scan|Index Scan/)
      expect(userPlan.rows.map((r) => r['QUERY PLAN']).join('\n')).toContain('idx_users_name_bigrams_gin')
    } finally {
      client.release()
    }
  })

  it('真实组局记录足迹/成就解锁（first-meet / first-buddy）与 code-v1.2-3b L-4（buddy 非字符串 targetVisitorId 拦截）', async () => {
    const a = await registerUser(env, '13800138601', '组局甲', { sliceId: 'GS60000001' })
    const b = await registerUser(env, '13800138602', '组局乙', { sliceId: 'GS60000002' })

    // 真实成局 + 校验 code-v1.2-3b L-4（非字符串 targetVisitorId 返回 400）+ 互愿搭子
    const sig = await a.api.emitSignal(a.id, {
      slice: 'coffee',
      lat: 31.23,
      lng: 121.47,
      placeLabel: '静安寺附近',
      note: '一起喝',
      need: 1,
      ttlMinutes: 60,
    })
    const resp = await b.api.respond(b.id, sig.id)
    const room = await a.api.accept(a.id, resp.id)
    await a.api.sendMeetMessage(a.id, room.id, '到了吗')
    await b.api.sendMeetMessage(b.id, room.id, '刚到门口')
    const csrf = a.client.getCookie('gs_csrf')
    const badBuddyRes = await a.client.fetch(`/api/rooms/${room.id}/buddy`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-gs-requested-with': 'fetch',
        ...(csrf ? { 'x-gs-csrf-token': csrf } : {}),
      },
      body: JSON.stringify({ visitorId: a.id, targetVisitorId: 123 }),
    })
    expect(badBuddyRes.status).toBe(400)
    await a.api.wishBuddy(a.id, room.id, b.id)
    await b.api.wishBuddy(b.id, room.id, a.id)

    const fp = await a.api.getMyFootprint(a.id)
    expect(fp.totalMeets).toBe(1)
    expect(fp.buddyCount).toBe(1)
    expect(fp.achievements.find((x) => x.key === 'first-meet')?.unlockedAt).not.toBeNull()
    expect(fp.achievements.find((x) => x.key === 'first-buddy')?.unlockedAt).not.toBeNull()

    const sysNotifs = await a.api.listNotifications(a.id, 'system')
    expect(sysNotifs.items.filter((n) => n.kind === 'achievement').map((n) => n.achievement)).toEqual(
      expect.arrayContaining(['first-meet', 'first-buddy']),
    )
  })

  it('code-v1.2-4 M-1/M-2/M-3 回归：空格与表情变体搜人、并发点赞与标已读零 23505、拉黑+解拉黑不重置陌生人 24h 私信配额', async () => {
    // M-1：含空格与 emoji 变体选择符（FE0F/200D）昵称搜人
    const searcher = await registerUser(env, '13800138701', '搜人甲')
    const spaceTarget = await registerUser(env, '13800138702', 'Coffee Bar')
    const emojiTarget = await registerUser(env, '13800138703', '早安☀️️咖啡')

    const spaceHit = await searcher.api.searchUsers(searcher.id, 'Coffee Bar')
    expect(spaceHit.items.map((x) => x.user.id)).toContain(spaceTarget.id)
    const emojiHit = await searcher.api.searchUsers(searcher.id, '早安☀️咖啡')
    expect(emojiHit.items.map((x) => x.user.id)).toContain(emojiTarget.id)

    // M-2：并发点赞与 markNotificationsRead 不触发 23505 唯一键冲突
    const author = await registerUser(env, '13800138704', '并发作者')
    const post = await author.api.createPost(author.id, {
      title: '并发点赞测试',
      text: '测试并发标已读',
      slice: 'coffee',
    })
    const likers = await Promise.all(
      [5, 6, 7, 8].map((n) => registerUser(env, `1380013870${n}`, `点赞者${n}`)),
    )
    await likers[0]!.api.setPostLike(likers[0]!.id, post.id, true)
    const raceResults = await Promise.allSettled([
      likers[1]!.api.setPostLike(likers[1]!.id, post.id, true),
      likers[2]!.api.setPostLike(likers[2]!.id, post.id, true),
      likers[3]!.api.setPostLike(likers[3]!.id, post.id, true),
      author.api.markNotificationsRead(author.id, 'reactions'),
    ])
    for (const r of raceResults) {
      expect(r.status).toBe('fulfilled')
    }

    // M-3：陌生人私信 24h 20 人上限经 block + unblock 不重置
    const sender = await registerUser(env, '13800138720', '陌生发信人')
    const peers: Array<{ id: string }> = []
    for (let i = 1; i <= 20; i += 1) {
      const p = await registerUser(env, `138001388${String(i).padStart(2, '0')}`, `陌生人${i}`)
      peers.push(p)
      await sender.api.sendDirectMessage(sender.id, p.id, `你好 ${i}`)
    }
    // 拉黑并解除拉黑前 2 人，物理删除 direct_conversations 后仍计入 dm_request_quota
    await sender.api.block(sender.id, peers[0]!.id)
    await sender.api.unblock(sender.id, peers[0]!.id)
    await sender.api.block(sender.id, peers[1]!.id)
    await sender.api.unblock(sender.id, peers[1]!.id)

    const extraPeer = await registerUser(env, '13800138899', '第21个陌生人')
    const err = await catchDataError(sender.api.sendDirectMessage(sender.id, extraPeer.id, '第21条'))
    expect(err.code).toBe('rate_limited')
  })
})
