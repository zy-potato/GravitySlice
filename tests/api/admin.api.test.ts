import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createApiPostImageUploader } from '@/data/http/upload'

import { createRedisClient } from '../../server/src/redis/client'
import {
  createTestServer,
  TEST_ADMIN_TOKEN,
  TEST_ALLOWED_ORIGIN,
  TEST_REDIS_URL,
  type TestHttpClient,
  type TestServerContext,
} from './helpers'

// 1x1 RGB 合法 PNG 字节（零外部依赖，确保能通过 Sharp 魔数校验与重解码）
const TINY_VALID_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC',
  'base64',
)

function adminHeaders(token: string | null = TEST_ADMIN_TOKEN, extra: Record<string, string> = {}): Record<string, string> {
  return {
    origin: TEST_ALLOWED_ORIGIN,
    'x-gs-requested-with': 'fetch',
    ...(token !== null ? { 'x-gs-admin-token': token } : {}),
    ...extra,
  }
}

async function registerEmailUser(ctx: TestServerContext, email: string) {
  const client = ctx.createClient()
  const api = client.api()
  await api.sendAuthCode({ provider: 'email', identifier: email, purpose: 'login_or_register' })
  const code = ctx.lastOtpFor(email, 'login_or_register').code
  const auth = await api.authenticateWithCode({
    provider: 'email',
    identifier: email,
    code,
    ageConfirmed: true,
  })
  return { client, api, account: auth.account }
}

async function uploadCleanPostImage(
  ctx: TestServerContext,
  client: TestHttpClient,
  visitorId: string,
): Promise<{ ref: string; width: number; height: number; aspect: '1:1' }> {
  const uploader = createApiPostImageUploader({
    baseUrl: `${ctx.baseUrl}/api`,
    fetch: client.fetch,
    getCsrfToken: () => client.getCookie('gs_csrf') ?? null,
  })
  const uploaded = await uploader(visitorId, TINY_VALID_PNG, 'image/png')
  return { ref: uploaded.ref, width: uploaded.width, height: uploaded.height, aspect: '1:1' }
}

describe('V1.2-7a admin API, penalties, appeals, and privacy boundaries', () => {
  let ctx: TestServerContext

  beforeAll(async () => {
    ctx = await createTestServer({ withOtpObserver: true })
  })

  beforeEach(async () => {
    await ctx.resetState()
  })

  afterAll(async () => {
    await ctx.close()
  })

  it('enforces admin token auth and 10/min brute-force sliding window rate limit', async () => {
    // 缺 token -> 403
    const noTokenRes = await fetch(`${ctx.baseUrl}/api/admin/stats`, {
      headers: { 'x-forwarded-for': '203.0.113.101' },
    })
    expect(noTokenRes.status).toBe(403)

    // 再错 8 次 -> 仍 403；第 10 次失败 -> 429
    for (let i = 0; i < 8; i += 1) {
      const r = await fetch(`${ctx.baseUrl}/api/admin/stats`, {
        headers: { 'x-gs-admin-token': 'wrong', 'x-forwarded-for': '203.0.113.101' },
      })
      expect(r.status).toBe(403)
    }
    const tenthRes = await fetch(`${ctx.baseUrl}/api/admin/stats`, {
      headers: { 'x-gs-admin-token': 'wrong', 'x-forwarded-for': '203.0.113.101' },
    })
    expect(tenthRes.status).toBe(429)

    // 锁定期间即使携带正确口令也返回 429
    const blockedValidRes = await fetch(`${ctx.baseUrl}/api/admin/stats`, {
      headers: { 'x-gs-admin-token': TEST_ADMIN_TOKEN, 'x-forwarded-for': '203.0.113.101' },
    })
    expect(blockedValidRes.status).toBe(429)

    // 滑窗过期后恢复 200
    ctx.advance(61_000)
    const okRes = await fetch(`${ctx.baseUrl}/api/admin/stats`, {
      headers: { 'x-gs-admin-token': TEST_ADMIN_TOKEN, 'x-forwarded-for': '203.0.113.101' },
    })
    expect(okRes.status).toBe(200)
    const stats = (await okRes.json()) as { openReports: number; openTargets: number }
    expect(stats.openReports).toBe(0)
    expect(stats.openTargets).toBe(0)
  })

  it('aggregates 6 report types, paginates by keyset cursor, enforces media & single-message audit boundaries, and resolves 3 branches', async () => {
    const userA = await registerEmailUser(ctx, 'admin-a@example.com')
    const userB = await registerEmailUser(ctx, 'admin-b@example.com')
    const userC = await registerEmailUser(ctx, 'admin-c@example.com')

    // 互关让 A 与 B 可发多条私信（便于校验单条审计边界：前后上下文绝不外泄）
    await userA.api.followUser(userA.account.id, userB.account.id)
    await userB.api.followUser(userB.account.id, userA.account.id)

    // 1. A 发信号 + B 举手 + A 同意建接头房 + 发 3 条接头消息（举报中间那条）
    const signal = await userA.api.emitSignal(userA.account.id, {
      slice: 'coffee',
      lat: 31.2304,
      lng: 121.4737,
      placeLabel: '静安咖啡角',
      note: '下午喝一杯美式',
      need: 2,
      ttlMinutes: 60,
    })
    const resp = await userB.api.respond(userB.account.id, signal.id)
    const accepted = await userA.api.accept(userA.account.id, resp.id)
    const roomId = accepted.id
    await userA.api.sendMeetMessage(userA.account.id, roomId, '接头前文绝不能泄露')
    const reportedMeetMsg = await userA.api.sendMeetMessage(userA.account.id, roomId, '这条接头消息被举报')
    await userA.api.sendMeetMessage(userA.account.id, roomId, '接头后文绝不能泄露')

    // 2. A 发带图帖子（被举报）+ 另一条无举报的带图帖子（验证受控媒体反遍历）
    const reportedImg = await uploadCleanPostImage(ctx, userA.client, userA.account.id)
    const reportedPost = await userA.api.createPost(userA.account.id, {
      title: '被举报的帖子标题',
      text: '被举报的帖子正文',
      images: [reportedImg],
      aspect: '1:1',
      slice: 'coffee',
    })
    const cleanImg = await uploadCleanPostImage(ctx, userA.client, userA.account.id)
    await userA.api.createPost(userA.account.id, {
      title: '正常未举报帖子',
      text: '正常内容',
      images: [cleanImg],
      aspect: '1:1',
      slice: 'coffee',
    })

    // 3. A 发评论
    const comment = await userA.api.createComment(userA.account.id, {
      postId: reportedPost.id,
      text: '一条被举报的评论',
    })

    // 4. A 给 B 发 3 条私信（举报中间那条）
    await userA.api.sendDirectMessage(userA.account.id, userB.account.id, '私信前文绝不能泄露')
    const reportedDmRes = await userA.api.sendDirectMessage(userA.account.id, userB.account.id, '这条私信内容被举报')
    const reportedDm = reportedDmRes.message
    await userA.api.sendDirectMessage(userA.account.id, userB.account.id, '私信后文绝不能泄露')

    // 提交 6 类举报（先举报评论再举报所在帖子，避免举报帖子后该帖对 B 自动隐藏；post 由 B 与 C 两人举报验证聚合）
    await userB.api.report(userB.account.id, { targetType: 'comment', targetId: comment.id, reason: '言语不当' })
    await userB.api.report(userB.account.id, { targetType: 'post', targetId: reportedPost.id, reason: '广告推广' })
    await userC.api.report(userC.account.id, { targetType: 'post', targetId: reportedPost.id, reason: '虚假宣传' })
    await userB.api.report(userB.account.id, { targetType: 'signal', targetId: signal.id, reason: '信息不实' })
    await userB.api.report(userB.account.id, { targetType: 'visitor', targetId: userA.account.id, reason: '冒充他人' })
    await userB.api.report(userB.account.id, { targetType: 'dm_message', targetId: reportedDm.id, reason: '骚扰私信' })
    await userB.api.report(userB.account.id, { targetType: 'meet_message', targetId: reportedMeetMsg.id, reason: '接头违规发言' })

    // stats 核对：7 条 openReports，聚合为 6 个 openTargets
    const statsRes = await fetch(`${ctx.baseUrl}/api/admin/stats`, { headers: adminHeaders() })
    expect(statsRes.status).toBe(200)
    const stats = (await statsRes.json()) as { openReports: number; openTargets: number }
    expect(stats.openReports).toBe(7)
    expect(stats.openTargets).toBe(6)

    // 键集分页遍历全部 6 个目标（limit=2）
    const seenKeys = new Set<string>()
    let cursor: string | null = null
    let pages = 0
    do {
      const url = cursor
        ? `${ctx.baseUrl}/api/admin/reports?limit=2&cursor=${encodeURIComponent(cursor)}`
        : `${ctx.baseUrl}/api/admin/reports?limit=2`
      const pageRes = await fetch(url, { headers: adminHeaders() })
      expect(pageRes.status).toBe(200)
      const page = (await pageRes.json()) as {
        items: Array<{ targetType: string; targetId: string; reportCount: number; preview: string }>
        nextCursor: string | null
      }
      pages += 1
      for (const item of page.items) {
        const key = `${item.targetType}:${item.targetId}`
        expect(seenKeys.has(key)).toBe(false)
        seenKeys.add(key)
        if (item.targetType === 'post') expect(item.reportCount).toBe(2)
        // D9：列表预览不泄露私信/接头原文
        if (item.targetType === 'dm_message' || item.targetType === 'meet_message') {
          expect(item.preview).not.toContain('被举报')
        }
      }
      cursor = page.nextCursor
    } while (cursor)
    expect(pages).toBe(3)
    expect(seenKeys.size).toBe(6)

    // signal 详情零坐标检查
    const sigDetailRes = await fetch(`${ctx.baseUrl}/api/admin/reports/signal/${signal.id}`, { headers: adminHeaders() })
    expect(sigDetailRes.status).toBe(200)
    const sigDetailText = await sigDetailRes.text()
    expect(sigDetailText).not.toContain('lat_grid')
    expect(sigDetailText).not.toContain('lng_grid')
    expect(sigDetailText).not.toContain('geom')
    expect(sigDetailText).not.toContain('31.23')

    // post 详情媒体与受控读取 + 未举报媒体 404 反遍历
    const postDetailRes = await fetch(`${ctx.baseUrl}/api/admin/reports/post/${reportedPost.id}`, { headers: adminHeaders() })
    expect(postDetailRes.status).toBe(200)
    const postDetail = (await postDetailRes.json()) as {
      media: Array<{ kind: string; url: string; thumbUrl?: string }>
      target: { category?: unknown; featuredAt?: unknown } | null
    }
    // V1.3-4c：帖子快照带分区与加精状态，供后台「加精 / 取消加精」入口使用
    expect(typeof postDetail.target?.category).toBe('string')
    expect(postDetail.target?.featuredAt).toBeNull()
    expect(postDetail.media).toHaveLength(1)
    expect(postDetail.media[0]?.kind).toBe('image')

    const reportedMediaRes = await fetch(`${ctx.baseUrl}${postDetail.media[0]!.url}`, { headers: adminHeaders() })
    expect(reportedMediaRes.status).toBe(200)
    expect(reportedMediaRes.headers.get('content-type')).toBe('image/webp')
    expect(reportedMediaRes.headers.get('cache-control')).toBe('no-store')

    const cleanImgId = cleanImg.ref.split('/').pop()!
    const unlinkedMediaRes = await fetch(`${ctx.baseUrl}/api/admin/media/post-image/${cleanImgId}`, {
      headers: adminHeaders(),
    })
    expect(unlinkedMediaRes.status).toBe(404)

    // dm_message & meet_message 单条边界 + view_report_target 审计
    const dmDetailRes = await fetch(`${ctx.baseUrl}/api/admin/reports/dm_message/${reportedDm.id}`, {
      headers: adminHeaders(),
    })
    expect(dmDetailRes.status).toBe(200)
    const dmDetailText = await dmDetailRes.text()
    expect(dmDetailText).toContain('这条私信内容被举报')
    expect(dmDetailText).toContain('仅用于处理举报')
    expect(dmDetailText).not.toContain('私信前文绝不能泄露')
    expect(dmDetailText).not.toContain('私信后文绝不能泄露')

    const meetDetailRes = await fetch(`${ctx.baseUrl}/api/admin/reports/meet_message/${reportedMeetMsg.id}`, {
      headers: adminHeaders(),
    })
    expect(meetDetailRes.status).toBe(200)
    const meetDetailText = await meetDetailRes.text()
    expect(meetDetailText).toContain('这条接头消息被举报')
    expect(meetDetailText).toContain('仅用于处理举报')
    expect(meetDetailText).not.toContain('接头前文绝不能泄露')
    expect(meetDetailText).not.toContain('接头后文绝不能泄露')

    const viewAudits = await ctx.pool.query<{ action: string; meta: Record<string, unknown> }>(
      `SELECT action, meta FROM admin_audit_logs WHERE action = 'view_report_target' ORDER BY created_at ASC`,
    )
    expect(viewAudits.rows).toHaveLength(2)
    expect(JSON.stringify(viewAudits.rows)).not.toContain('这条私信内容被举报')
    expect(JSON.stringify(viewAudits.rows)).not.toContain('这条接头消息被举报')

    // D3：dm_message 不支持 remove，返回 400
    const badRemoveRes = await fetch(`${ctx.baseUrl}/api/admin/reports/dm_message/${reportedDm.id}/resolve`, {
      method: 'POST',
      headers: adminHeaders(TEST_ADMIN_TOKEN, { 'content-type': 'application/json' }),
      body: JSON.stringify({ decision: 'remove' }),
    })
    expect(badRemoveRes.status).toBe(400)

    // 分支 1：dismiss comment
    const dismissRes = await fetch(`${ctx.baseUrl}/api/admin/reports/comment/${comment.id}/resolve`, {
      method: 'POST',
      headers: adminHeaders(TEST_ADMIN_TOKEN, { 'content-type': 'application/json' }),
      body: JSON.stringify({ decision: 'dismiss', note: '正常交流' }),
    })
    expect(dismissRes.status).toBe(200)
    const commentRow = await ctx.pool.query<{ auto_hidden: boolean }>(`SELECT auto_hidden FROM post_comments WHERE id = $1`, [
      comment.id,
    ])
    expect(commentRow.rows[0]?.auto_hidden).toBe(false)

    // 分支 2：remove post（一次性处置 2 条聚合举报并置 auto_hidden=true）
    const removePostRes = await fetch(`${ctx.baseUrl}/api/admin/reports/post/${reportedPost.id}/resolve`, {
      method: 'POST',
      headers: adminHeaders(TEST_ADMIN_TOKEN, { 'content-type': 'application/json' }),
      body: JSON.stringify({ decision: 'remove' }),
    })
    expect(removePostRes.status).toBe(200)
    const removePostBody = (await removePostRes.json()) as { reportIds: string[]; hidden: boolean }
    expect(removePostBody.reportIds).toHaveLength(2)
    expect(removePostBody.hidden).toBe(true)
    const postRow = await ctx.pool.query<{ auto_hidden: boolean }>(`SELECT auto_hidden FROM posts WHERE id = $1`, [
      reportedPost.id,
    ])
    expect(postRow.rows[0]?.auto_hidden).toBe(true)

    // 分支 2b：remove signal（置 status='removed'）
    const removeSigRes = await fetch(`${ctx.baseUrl}/api/admin/reports/signal/${signal.id}/resolve`, {
      method: 'POST',
      headers: adminHeaders(TEST_ADMIN_TOKEN, { 'content-type': 'application/json' }),
      body: JSON.stringify({ decision: 'remove' }),
    })
    expect(removeSigRes.status).toBe(200)
    const sigRow = await ctx.pool.query<{ status: string }>(`SELECT status FROM signals WHERE id = $1`, [signal.id])
    expect(sigRow.rows[0]?.status).toBe('removed')

    // 分支 3：penalty (mute 24h) on dm_message -> A 被禁言无法发新帖，且不能叠加第二条 active 处罚 (409)
    const penaltyRes = await fetch(`${ctx.baseUrl}/api/admin/reports/dm_message/${reportedDm.id}/resolve`, {
      method: 'POST',
      headers: adminHeaders(TEST_ADMIN_TOKEN, { 'content-type': 'application/json' }),
      body: JSON.stringify({
        decision: 'penalty',
        penalty: { kind: 'mute', level: 1, reason: '在私信中持续骚扰他人，处以禁言 24 小时' },
      }),
    })
    expect(penaltyRes.status).toBe(200)
    const penaltyData = (await penaltyRes.json()) as { penaltyId: string; hidden: boolean }
    expect(penaltyData.penaltyId).toBeTruthy()
    expect(penaltyData.hidden).toBe(false)

    // A 尝试发帖 -> 403 禁言拦截
    await expect(
      userA.api.createPost(userA.account.id, {
        title: '禁言中发帖',
        text: '应该被拦截',
        images: [],
        aspect: '1:1',
        slice: 'coffee',
      }),
    ).rejects.toMatchObject({ code: 'forbidden' })

    // 并发/重复处罚 -> 409 conflict
    const dupPenaltyRes = await fetch(`${ctx.baseUrl}/api/admin/penalties`, {
      method: 'POST',
      headers: adminHeaders(TEST_ADMIN_TOKEN, { 'content-type': 'application/json' }),
      body: JSON.stringify({
        userId: userA.account.id,
        kind: 'mute',
        level: 2,
        reason: '重复开罚单应该被唯一索引拦截并返回冲突',
      }),
    })
    expect(dupPenaltyRes.status).toBe(409)

    // 推进时钟 24h+1s -> 惰性过期后 A 恢复发帖能力
    ctx.advance(24 * 60 * 60_000 + 1000)
    const afterExpirePost = await userA.api.createPost(userA.account.id, {
      title: '解禁后发帖',
      text: '已过 24 小时自动解禁',
      images: [],
      aspect: '1:1',
      slice: 'coffee',
    })
    expect(afterExpirePost.id).toBeTruthy()
  })

  it('handles force logout, ban with onCommit kick & login block, constant-202 public appeals, approve auto-lift, and slice-id assignment', async () => {
    const userA = await registerEmailUser(ctx, 'ban-target@example.com')
    const sliceId = userA.account.sliceId!

    // 订阅 gs:rt:test:kick 验证强制下线与封禁踢线广播
    const sub = createRedisClient(TEST_REDIS_URL)
    const kickPayloads: Array<{ v: number; u?: string; s?: string }> = []
    await sub.subscribe(`${ctx.config.rtChannelPrefix}:kick`)
    sub.on('message', (_ch: string, msg: string) => {
      try {
        kickPayloads.push(JSON.parse(msg) as { v: number; u?: string; s?: string })
      } catch {
        // ignore
      }
    })

    try {
      // 1. 按引力号查用户详情，确保零明文凭据与零密码哈希
      const userDetailRes = await fetch(`${ctx.baseUrl}/api/admin/users/${sliceId}`, { headers: adminHeaders() })
      expect(userDetailRes.status).toBe(200)
      const userDetailText = await userDetailRes.text()
      expect(userDetailText).not.toContain('password_hash')
      expect(userDetailText).not.toContain('identifier_enc')
      expect(userDetailText).not.toContain('identifier_hash')
      const userDetail = JSON.parse(userDetailText) as {
        user: { id: string; sliceId: string; maskedIdentities: Array<{ maskedIdentifier: string }> }
      }
      expect(userDetail.user.id).toBe(userA.account.id)
      expect(userDetail.user.maskedIdentities.length).toBeGreaterThanOrEqual(1)

      // 2. 强制下线：吊销会话 + 发 kick，但不创建 admin_penalties
      const logoutRes = await fetch(`${ctx.baseUrl}/api/admin/users/${userA.account.id}/logout`, {
        method: 'POST',
        headers: adminHeaders(TEST_ADMIN_TOKEN, { 'content-type': 'application/json' }),
        body: JSON.stringify({}),
      })
      expect(logoutRes.status).toBe(200)
      const logoutBody = (await logoutRes.json()) as { ok: true; revoked: number }
      expect(logoutBody.ok).toBe(true)
      expect(logoutBody.revoked).toBeGreaterThanOrEqual(1)

      await new Promise((r) => setTimeout(r, 80))
      expect(kickPayloads.some((p) => p.u === userA.account.id)).toBe(true)

      // 旧会话已失效（401）
      const meAfterForceLogout = await userA.client.fetch('/api/account/me')
      expect(meAfterForceLogout.status).toBe(401)
      const penCountAfterLogout = await ctx.pool.query<{ c: number }>(`SELECT count(*)::int AS c FROM admin_penalties`)
      expect(penCountAfterLogout.rows[0]?.c).toBe(0)

      // A 重新登录建立新会话，准备测试封禁
      ctx.advance(65_000)
      await userA.api.sendAuthCode({ provider: 'email', identifier: 'ban-target@example.com', purpose: 'login_or_register' })
      const reloginCode = ctx.lastOtpFor('ban-target@example.com', 'login_or_register').code
      await userA.api.authenticateWithCode({
        provider: 'email',
        identifier: 'ban-target@example.com',
        code: reloginCode,
        ageConfirmed: true,
      })

      // 3. 封禁 30 天 -> 写 gs:ban:<uid> + 踢线 + 现有会话 401 + 重新登录 403
      kickPayloads.length = 0
      const banRes = await fetch(`${ctx.baseUrl}/api/admin/penalties`, {
        method: 'POST',
        headers: adminHeaders(TEST_ADMIN_TOKEN, { 'content-type': 'application/json' }),
        body: JSON.stringify({
          userId: userA.account.id,
          kind: 'ban',
          level: 3,
          reason: '严重违反社区安全公约，予以封禁 30 天处理',
        }),
      })
      expect(banRes.status).toBe(200)
      const banPenalty = (await banRes.json()) as { id: string; status: string; kind: string }
      expect(banPenalty.status).toBe('active')
      expect(banPenalty.kind).toBe('ban')

      await new Promise((r) => setTimeout(r, 80))
      expect(kickPayloads.some((p) => p.u === userA.account.id)).toBe(true)
      expect(await ctx.redis.get(`gs:ban:${userA.account.id}`)).toBe(banPenalty.id)

      // 现有会话已 401
      const meAfterBan = await userA.client.fetch('/api/account/me')
      expect(meAfterBan.status).toBe(401)

      // 尝试验证码重新登录 -> issueSessionForReply 拦截返回 403 + 申诉提示
      ctx.advance(65_000)
      const retryClient = ctx.createClient()
      const retryApi = retryClient.api()
      await retryApi.sendAuthCode({ provider: 'email', identifier: 'ban-target@example.com', purpose: 'login_or_register' })
      const blockedCode = ctx.lastOtpFor('ban-target@example.com', 'login_or_register').code
      await expect(
        retryApi.authenticateWithCode({
          provider: 'email',
          identifier: 'ban-target@example.com',
          code: blockedCode,
          ageConfirmed: true,
        }),
      ).rejects.toMatchObject({ code: 'forbidden' })

      // 4. 用户无会话申诉 POST /api/appeals（恒 202，防枚举，3 次/天 IP 限流）
      const fakeAppealRes = await fetch(`${ctx.baseUrl}/api/appeals`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: TEST_ALLOWED_ORIGIN,
          'x-gs-requested-with': 'fetch',
          'x-forwarded-for': '203.0.113.200',
        },
        body: JSON.stringify({
          sliceId: 'XL99999999',
          reason: '测试不存在账号的申诉请求，不应暴露状态',
        }),
      })
      expect(fakeAppealRes.status).toBe(202)

      const realAppealRes = await fetch(`${ctx.baseUrl}/api/appeals`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: TEST_ALLOWED_ORIGIN,
          'x-gs-requested-with': 'fetch',
          'x-forwarded-for': '203.0.113.200',
        },
        body: JSON.stringify({
          sliceId,
          reason: '账号当时系误操作，已认真阅读公约申请解封',
        }),
      })
      expect(realAppealRes.status).toBe(202)

      const dupAppealRes = await fetch(`${ctx.baseUrl}/api/appeals`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: TEST_ALLOWED_ORIGIN,
          'x-gs-requested-with': 'fetch',
          'x-forwarded-for': '203.0.113.200',
        },
        body: JSON.stringify({
          sliceId,
          reason: '再次提交同样应被静默去重且不报错暴露状态',
        }),
      })
      expect(dupAppealRes.status).toBe(202)

      // 同 IP 第 4 次 -> 429
      const fourthAppealRes = await fetch(`${ctx.baseUrl}/api/appeals`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: TEST_ALLOWED_ORIGIN,
          'x-gs-requested-with': 'fetch',
          'x-forwarded-for': '203.0.113.200',
        },
        body: JSON.stringify({
          sliceId,
          reason: '第四次申诉应当命中每日 3 次 IP 限流规则',
        }),
      })
      expect(fourthAppealRes.status).toBe(429)

      // 5. 管理员查看申诉队列并 approve -> 自动 lift 处罚 + 清 gs:ban:<uid> -> 用户恢复登录
      const appealsRes = await fetch(`${ctx.baseUrl}/api/admin/appeals?status=pending`, { headers: adminHeaders() })
      expect(appealsRes.status).toBe(200)
      const appealsList = (await appealsRes.json()) as { items: Array<{ id: string; penaltyId: string }> }
      expect(appealsList.items).toHaveLength(1)
      const appealId = appealsList.items[0]!.id

      const approveRes = await fetch(`${ctx.baseUrl}/api/admin/appeals/${appealId}/decide`, {
        method: 'POST',
        headers: adminHeaders(TEST_ADMIN_TOKEN, { 'content-type': 'application/json' }),
        body: JSON.stringify({ decision: 'approve', note: '核实申诉通过，予以解封' }),
      })
      expect(approveRes.status).toBe(200)
      const decided = (await approveRes.json()) as { appeal: { status: string }; penalty: { status: string } }
      expect(decided.appeal.status).toBe('approved')
      expect(decided.penalty.status).toBe('lifted')

      await new Promise((r) => setTimeout(r, 50))
      expect(await ctx.redis.get(`gs:ban:${userA.account.id}`)).toBeNull()

      // 解封后可正常重新登录
      const reloginClient = ctx.createClient()
      const reloginApi = reloginClient.api()
      ctx.advance(65_000)
      await reloginApi.sendAuthCode({ provider: 'email', identifier: 'ban-target@example.com', purpose: 'login_or_register' })
      const okCode = ctx.lastOtpFor('ban-target@example.com', 'login_or_register').code
      const okAuth = await reloginApi.authenticateWithCode({
        provider: 'email',
        identifier: 'ban-target@example.com',
        code: okCode,
        ageConfirmed: true,
      })
      expect(okAuth.account.id).toBe(userA.account.id)

      // 6. 直接处罚 + 直接解封 + 列表核验
      const ban2Res = await fetch(`${ctx.baseUrl}/api/admin/penalties`, {
        method: 'POST',
        headers: adminHeaders(TEST_ADMIN_TOKEN, { 'content-type': 'application/json' }),
        body: JSON.stringify({
          userId: userA.account.id,
          kind: 'mute',
          level: 1,
          reason: '二次测试直接手动解封流程与历史查询接口',
        }),
      })
      expect(ban2Res.status).toBe(200)
      const ban2 = (await ban2Res.json()) as { id: string }

      const liftRes = await fetch(`${ctx.baseUrl}/api/admin/penalties/${ban2.id}/lift`, {
        method: 'POST',
        headers: adminHeaders(TEST_ADMIN_TOKEN, { 'content-type': 'application/json' }),
        body: JSON.stringify({ note: '人工复核提前解除' }),
      })
      expect(liftRes.status).toBe(200)
      const lifted = (await liftRes.json()) as { status: string; liftReason: string }
      expect(lifted.status).toBe('lifted')
      expect(lifted.liftReason).toBe('人工复核提前解除')

      const listAllPenRes = await fetch(`${ctx.baseUrl}/api/admin/penalties?userId=${userA.account.id}&status=all`, {
        headers: adminHeaders(),
      })
      expect(listAllPenRes.status).toBe(200)
      const listAllPen = (await listAllPenRes.json()) as { items: Array<{ id: string }> }
      expect(listAllPen.items).toHaveLength(2)

      // 7. 迁入 routes/admin.ts 的靓号指派 POST /api/admin/slice-id
      const assignRes = await fetch(`${ctx.baseUrl}/api/admin/slice-id`, {
        method: 'POST',
        headers: adminHeaders(TEST_ADMIN_TOKEN, { 'content-type': 'application/json' }),
        body: JSON.stringify({ targetVisitorId: userA.account.id, sliceId: 'GS00000888' }),
      })
      expect(assignRes.status).toBe(200)
      const assigned = (await assignRes.json()) as { sliceId: string }
      expect(assigned.sliceId).toBe('GS00000888')
    } finally {
      await sub.quit()
    }
  })

  it('allows read & self-delete paths while blocking write paths for muted users (code-v1.2-7 H-1) and syncs comment_count on comment hide (M-1)', async () => {
    const userA = await registerEmailUser(ctx, 'mute-a@example.com')
    const userB = await registerEmailUser(ctx, 'mute-b@example.com')

    const post = await userA.api.createPost(userA.account.id, {
      text: '被禁言前发布的测试帖',
      aspect: '1:1',
    })
    const cmt = await userB.api.createComment(userB.account.id, {
      postId: post.id,
      text: '待隐藏的测试评论',
    })
    expect((await userA.api.getPost(userA.account.id, post.id))?.commentCount).toBe(1)

    // 举报评论并执行 remove -> comment_count 应同步归 0（M-1）
    await userA.api.report(userA.account.id, {
      targetType: 'comment',
      targetId: cmt.id,
      reason: '测试隐藏评论后计数同步',
    })
    const hideCmtRes = await fetch(`${ctx.baseUrl}/api/admin/reports/comment/${cmt.id}/resolve`, {
      method: 'POST',
      headers: adminHeaders(TEST_ADMIN_TOKEN, { 'content-type': 'application/json' }),
      body: JSON.stringify({ decision: 'remove' }),
    })
    expect(hideCmtRes.status).toBe(200)
    expect((await userA.api.getPost(userA.account.id, post.id))?.commentCount).toBe(0)

    // 对 A 执行禁言（mute 1 级 24h）
    const muteRes = await fetch(`${ctx.baseUrl}/api/admin/penalties`, {
      method: 'POST',
      headers: adminHeaders(TEST_ADMIN_TOKEN, { 'content-type': 'application/json' }),
      body: JSON.stringify({
        userId: userA.account.id,
        kind: 'mute',
        level: 1,
        reason: '禁言读写边界验证：只拦写路径，放行只读与自删',
      }),
    })
    expect(muteRes.status).toBe(200)

    // 1. 禁言期间所有只读接口正常放行（200）
    const postsPage = await userA.api.listPosts(userA.account.id, { tab: 'discover' })
    expect(postsPage.items.some((p) => p.id === post.id)).toBe(true)
    const nearby = await userA.api.getNearbySignals(userA.account.id, {
      slice: 'coffee',
      origin: { lat: 31.2304, lng: 121.4737 },
      radiusMeters: 2000,
    })
    expect(Array.isArray(nearby)).toBe(true)
    const convs = await userA.api.listDirectConversations(userA.account.id, 'inbox')
    expect(Array.isArray(convs.items)).toBe(true)
    const notifs = await userA.api.listNotifications(userA.account.id, 'all')
    expect(Array.isArray(notifs.items)).toBe(true)
    const profile = await userA.api.getUserProfile(userA.account.id, userB.account.id)
    expect(profile?.visitor.id).toBe(userB.account.id)

    // 2. 禁言期间所有业务写路径一律 403 forbidden
    await expect(userA.api.createPost(userA.account.id, { text: '禁言期发帖应失败', aspect: '1:1' })).rejects.toThrow(
      /禁言/,
    )
    await expect(
      userA.api.emitSignal(userA.account.id, {
        slice: 'coffee',
        lat: 31.2304,
        lng: 121.4737,
        placeLabel: '人民广场',
        note: '禁言期发信号应失败',
        need: 1,
        ttlMinutes: 30,
      }),
    ).rejects.toThrow(/禁言/)
    await expect(userA.api.sendDirectMessage(userA.account.id, userB.account.id, '禁言期私信应失败')).rejects.toThrow(
      /禁言/,
    )
    await expect(userA.api.followUser(userA.account.id, userB.account.id)).rejects.toThrow(/禁言/)

    // 3. 禁言期间仍允许主动删除自己的帖子（自清理放行）
    await userA.api.deletePost(userA.account.id, post.id)
    expect(await userA.api.getPost(userA.account.id, post.id)).toBeNull()
  })
})
