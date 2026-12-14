import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createApiPostImageUploader } from '@/data/http/upload'

import {
  createTestServer,
  TEST_ADMIN_TOKEN,
  TEST_ALLOWED_ORIGIN,
  type TestHttpClient,
  type TestServerContext,
} from './helpers'

const TINY_VALID_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC',
  'base64',
)

function adminHeaders(extra: Record<string, string> = {}): Record<string, string> {
  return {
    origin: TEST_ALLOWED_ORIGIN,
    'x-gs-requested-with': 'fetch',
    'x-gs-admin-token': TEST_ADMIN_TOKEN,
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

async function uploadCleanPostImage(ctx: TestServerContext, client: TestHttpClient, visitorId: string) {
  const uploader = createApiPostImageUploader({
    baseUrl: `${ctx.baseUrl}/api`,
    fetch: client.fetch,
    getCsrfToken: () => client.getCookie('gs_csrf') ?? null,
  })
  const uploaded = await uploader(visitorId, TINY_VALID_PNG, 'image/png')
  return { ref: uploaded.ref, width: uploaded.width, height: uploaded.height, aspect: '1:1' as const }
}

describe('V1.3-2 CDN offload, cloud moderation, observability, R4 funnel, P7 collections & DeepSeek suggest-signal', () => {
  let ctx: TestServerContext
  let moderationHandler: (url: string, init?: RequestInit) => Promise<Response>
  let llmHandler: (url: string, init?: RequestInit) => Promise<Response>
  const sentryPayloads: string[] = []

  beforeAll(async () => {
    moderationHandler = async () =>
      new Response(JSON.stringify({ Code: 200, Data: { Result: [] } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    llmHandler = async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  slice: 'coffee',
                  note: '刚看到这条帖子，晚上一起去喝杯手冲坐坐',
                  areaHint: '静安寺附近',
                  durationMin: 90,
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )

    ctx = await createTestServer({
      withOtpObserver: true,
      configOverrides: {
        s3CdnBaseUrl: 'https://cdn.gravityslice.test',
        moderationProvider: 'aliyun',
        moderationAccessKey: 'ak-test',
        moderationSecretKey: 'sk-test',
        moderationFailMode: 'review',
        sentryDsn: 'https://pub@sentry.example.test/12345',
        llmApiKey: 'ds-test-key',
        llmBaseUrl: 'https://api.deepseek.com',
        llmModel: 'deepseek-chat',
      },
      moderationFetch: (async (input, init) => moderationHandler(String(input), init)) as typeof fetch,
      llmFetch: (async (input, init) => llmHandler(String(input), init)) as typeof fetch,
      sentryFetch: (async (_input, init) => {
        sentryPayloads.push(String(init?.body ?? ''))
        return new Response('', { status: 200 })
      }) as typeof fetch,
    })
  })

  beforeEach(async () => {
    await ctx.resetState()
    sentryPayloads.length = 0
    moderationHandler = async () =>
      new Response(JSON.stringify({ Code: 200, Data: { Result: [] } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
  })

  afterAll(async () => {
    await ctx.close()
  })

  it('redirects public attached post images to CDN 302 while keeping private chat images strictly proxied', async () => {
    const alice = await registerEmailUser(ctx, 'cdn-alice@example.com')
    const bob = await registerEmailUser(ctx, 'cdn-bob@example.com')

    // 1. 公域帖子附带图片 -> GET /api/post-images/:id 返回 302 到 CDN
    const img = await uploadCleanPostImage(ctx, alice.client, alice.account.id)
    const post = await alice.api.createPost(alice.account.id, {
      slice: 'coffee',
      title: 'CDN 测试帖',
      text: '验证公域图片走 302 卸载到 CDN #手冲',
      images: [img],
    })
    const mediaId = post.images[0]!.ref.split('/').pop()!
    const publicRes = await fetch(`${ctx.baseUrl}/api/post-images/${mediaId}`, { redirect: 'manual' })
    expect(publicRes.status).toBe(302)
    expect(publicRes.headers.get('location')).toMatch(/^https:\/\/cdn\.gravityslice\.test\/posts\//)

    // 2. 私域聊天图片 -> GET /api/chat-media/:id 严格代理返回 200 且严禁 302 外泄
    await alice.api.followUser(alice.account.id, bob.account.id)
    await bob.api.followUser(bob.account.id, alice.account.id)
    const writeHeaders = {
      origin: TEST_ALLOWED_ORIGIN,
      'x-gs-requested-with': 'fetch',
      'content-type': 'application/json',
      'x-gs-csrf-token': alice.client.getCookie('gs_csrf') ?? '',
    }
    const presignRes = await alice.client.fetch(`${ctx.baseUrl}/api/media/presign`, {
      method: 'POST',
      headers: writeHeaders,
      body: JSON.stringify({ contentType: 'image/png', byteSize: TINY_VALID_PNG.length, purpose: 'chat' }),
    })
    expect(presignRes.status).toBe(200)
    const presign = (await presignRes.json()) as { mediaId: string; uploadUrl: string }
    const putRes = await fetch(presign.uploadUrl, {
      method: 'PUT',
      headers: { 'content-type': 'image/png' },
      body: TINY_VALID_PNG,
    })
    expect(putRes.ok).toBe(true)
    const confirmRes = await alice.client.fetch(`${ctx.baseUrl}/api/media/${presign.mediaId}/confirm`, {
      method: 'POST',
      headers: writeHeaders,
      body: JSON.stringify({}),
    })
    expect(confirmRes.status).toBe(200)
    const confirmed = (await confirmRes.json()) as { ref: string; width: number; height: number }
    await alice.api.sendDirectMessage(alice.account.id, bob.account.id, '', {
      type: 'image',
      image: { ref: confirmed.ref, width: confirmed.width, height: confirmed.height },
    })

    const chatImgRes = await alice.client.fetch(`${ctx.baseUrl}/api/chat-media/${presign.mediaId}`, {
      redirect: 'manual',
    })
    expect(chatImgRes.status).toBe(200)
    expect(chatImgRes.headers.get('location')).toBeNull()
    expect(chatImgRes.headers.get('content-type')).toContain('image/webp')
  })

  it('handles cloud image moderation block/review/fail-open, local text fallback, and admin approve/reject lifecycle with audit logs & system notification', async () => {
    const alice = await registerEmailUser(ctx, 'mod-alice@example.com')
    const bob = await registerEmailUser(ctx, 'mod-bob@example.com')

    // 1. 契约 §5.1：云审仅审图片，文本不再发云审请求；阿里云图片机审返回 RiskLevel=high -> 直接 400 拒绝
    let cloudCalls = 0
    moderationHandler = async () => {
      cloudCalls += 1
      return new Response(
        JSON.stringify({ Code: 200, Data: { RiskLevel: 'high', Result: [{ Label: 'contraband', Confidence: 95 }] } }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )
    }
    const cleanTextPost = await alice.api.createPost(alice.account.id, {
      slice: 'fresh-air',
      title: '纯文本发帖',
      text: '云审只审图片，纯文本发帖不触发云端请求',
    })
    expect(cleanTextPost.id).toBeTruthy()
    expect(cloudCalls).toBe(0)

    await expect(uploadCleanPostImage(ctx, alice.client, alice.account.id)).rejects.toThrow()
    expect(cloudCalls).toBe(1)

    // 2. 阿里云图片机审 503 + failMode=review -> 优雅降级进人工复审队列（post_image）
    moderationHandler = async () => new Response('upstream error', { status: 503 })
    const revImg = await uploadCleanPostImage(ctx, alice.client, alice.account.id)
    const revMediaId = revImg.ref.split('/').pop()!
    expect(revMediaId).toBeTruthy()

    // 本地兜底 SUSPECT_PATTERNS（当前测试默认 GS_AGENT_AUDIT_MODE=off，agentCovering=false）进复审队列并先隐藏
    const reviewPost = await alice.api.createPost(alice.account.id, {
      slice: 'fresh-air',
      title: '需要复审的帖',
      text: '加我微信聊合作细节 #散步',
    })

    // 公开广场对他人不应展示（auto_hidden = true）
    const hiddenFeed = await bob.api.listPosts(bob.account.id, { sort: 'latest' })
    expect(hiddenFeed.items.some((p) => p.id === reviewPost.id)).toBe(false)

    // 管理端读取复审队列（包含图片 503 降级任务与本地规则复审任务）并 approve 放行帖子
    const listRes = await fetch(`${ctx.baseUrl}/api/admin/moderation/tasks?status=pending`, {
      headers: adminHeaders(),
    })
    expect(listRes.status).toBe(200)
    const listBody = (await listRes.json()) as { items: Array<{ id: string; targetType: string; targetId: string; status: string }> }
    expect(listBody.items.some((t) => t.targetType === 'post_image' && t.targetId === revMediaId)).toBe(true)
    const task = listBody.items.find((t) => t.targetId === reviewPost.id)
    expect(task).toBeDefined()

    const approveRes = await fetch(`${ctx.baseUrl}/api/admin/moderation/tasks/${task!.id}/decide`, {
      method: 'POST',
      headers: adminHeaders({ 'content-type': 'application/json' }),
      body: JSON.stringify({ decision: 'approve', note: '误报放行' }),
    })
    expect(approveRes.status).toBe(200)

    const restoredFeed = await bob.api.listPosts(bob.account.id, { sort: 'latest' })
    expect(restoredFeed.items.some((p) => p.id === reviewPost.id)).toBe(true)

    // 3. 第二篇进复审队列后管理端 reject 下架 -> 写审计日志并给作者发 system 通知
    const rejectPost = await alice.api.createPost(alice.account.id, {
      slice: 'meal',
      title: '复审驳回测试',
      text: '点击链接领取今日福利 https://promo.example.com/offer',
    })
    const listRes2 = await fetch(`${ctx.baseUrl}/api/admin/moderation/tasks?status=pending`, {
      headers: adminHeaders(),
    })
    const listBody2 = (await listRes2.json()) as { items: Array<{ id: string; targetId: string }> }
    const task2 = listBody2.items.find((t) => t.targetId === rejectPost.id)!
    expect(task2).toBeDefined()

    const rejectRes = await fetch(`${ctx.baseUrl}/api/admin/moderation/tasks/${task2.id}/decide`, {
      method: 'POST',
      headers: adminHeaders({ 'content-type': 'application/json' }),
      body: JSON.stringify({ decision: 'reject', note: '确认为引流广告' }),
    })
    expect(rejectRes.status).toBe(200)

    const notifs = await alice.api.listNotifications(alice.account.id, 'all')
    expect(notifs.items.some((n) => n.kind === 'system' && n.system?.body?.includes('引流广告'))).toBe(true)

    const auditRows = await ctx.pool.query<{ action: string }>(
      `SELECT action FROM admin_audit_logs WHERE action IN ('moderation_approved', 'moderation_rejected')`,
    )
    expect(auditRows.rows.map((r) => r.action).sort()).toEqual(['moderation_approved', 'moderation_rejected'])
  })

  it('tracks x-request-id, scrubs client telemetry into Sentry with rate limiting, and exposes ops health', async () => {
    const res = await fetch(`${ctx.baseUrl}/api/health`, {
      headers: { 'x-request-id': 'trace-abc-123' },
    })
    expect(res.status).toBe(200)
    expect(res.headers.get('x-request-id')).toBe('trace-abc-123')

    const telRes = await fetch(`${ctx.baseUrl}/api/telemetry/client-error`, {
      method: 'POST',
      headers: {
        origin: TEST_ALLOWED_ORIGIN,
        'x-gs-requested-with': 'fetch',
        'content-type': 'application/json',
        'x-forwarded-for': '198.51.100.22',
      },
      body: JSON.stringify({
        message: 'Render failed for user@secret.cn phone 13800138000 near 31.23041,121.47370',
        stack: 'Error: boom\n  at Component (/src/a.tsx:10)',
        route: '/plaza?token=secret123',
        release: '1.3.2',
      }),
    })
    expect(telRes.status).toBe(204)
    expect(sentryPayloads.length).toBe(1)
    expect(sentryPayloads[0]).not.toContain('user@secret.cn')
    expect(sentryPayloads[0]).not.toContain('13800138000')
    expect(sentryPayloads[0]).not.toContain('31.23041')
    expect(sentryPayloads[0]).not.toContain('token=secret123')

    const opsRes = await fetch(`${ctx.baseUrl}/api/admin/ops/health`, {
      headers: adminHeaders(),
    })
    expect(opsRes.status).toBe(200)
    const ops = (await opsRes.json()) as {
      ok: boolean
      db: 'ok' | 'error'
      redis: 'ok' | 'error'
      moderationProvider: string
      sentryEnabled: boolean
      llmEnabled: boolean
      cdnEnabled: boolean
      queues: { pendingModeration: number }
    }
    expect(ops.ok).toBe(true)
    expect(ops.db).toBe('ok')
    expect(ops.redis).toBe('ok')
    expect(ops.moderationProvider).toBe('aliyun')
    expect(ops.sentryEnabled).toBe(true)
    expect(ops.llmEnabled).toBe(true)
    expect(ops.cdnEnabled).toBe(true)
    expect(ops.queues.pendingModeration).toBe(0)
    expect(JSON.stringify(ops)).not.toContain('ds-test-key')
    expect(JSON.stringify(ops)).not.toContain('sk-test')
  })

  it('aggregates R4 anonymized recommendation funnel without storing any PII', async () => {
    const author = await registerEmailUser(ctx, 'funnel-author@example.com')
    const viewer = await registerEmailUser(ctx, 'funnel-viewer@example.com')

    const post = await author.api.createPost(author.account.id, {
      slice: 'coffee',
      title: '周末咖啡馆推荐',
      text: '安福路附近安静好坐，适合聊天看书 #咖啡 #静安',
    })

    // 1. 推荐流曝光（discover tab 默认启用 R2 推荐）
    await viewer.api.listPosts(viewer.account.id, { tab: 'discover', sort: 'hot' })
    // 2. 详情点击曝光（POST /api/posts/:id/view）
    const viewRes = await viewer.client.fetch(`${ctx.baseUrl}/api/posts/${post.id}/view`, {
      method: 'POST',
      headers: {
        origin: TEST_ALLOWED_ORIGIN,
        'x-gs-requested-with': 'fetch',
        'content-type': 'application/json',
        'x-gs-csrf-token': viewer.client.getCookie('gs_csrf') ?? '',
      },
      body: JSON.stringify({ visitorId: viewer.account.id, source: 'discover' }),
    })
    expect(viewRes.status).toBe(204)
    // 3. 互动（同感）
    await viewer.api.setPostLike(viewer.account.id, post.id, true)
    // 4. 转信号
    await viewer.api.emitSignal(viewer.account.id, {
      slice: 'coffee',
      lat: 31.215,
      lng: 121.445,
      placeLabel: '安福路附近',
      note: '同去喝杯手冲',
      need: 2,
      ttlMinutes: 60,
      sourcePostId: post.id,
    })

    // 异步无阻塞埋点等待落库
    await expect
      .poll(async () => {
        const res = await fetch(`${ctx.baseUrl}/api/admin/funnel?days=7`, { headers: adminHeaders() })
        expect(res.status).toBe(200)
        const f = (await res.json()) as {
          totals: { exposures: number; clicks: number; interacts: number; converts: number }
        }
        return (
          f.totals.exposures >= 1 &&
          f.totals.clicks >= 1 &&
          f.totals.interacts >= 1 &&
          f.totals.converts >= 1
        )
      })
      .toBe(true)

    // 确认表结构零个人标识列
    const cols = await ctx.pool.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns WHERE table_name = 'rec_funnel_daily'`,
    )
    const names = cols.rows.map((r) => r.column_name)
    expect(names).not.toContain('user_id')
    expect(names).not.toContain('ip')
    expect(names).not.toContain('lat')
    expect(names).not.toContain('lng')
  })

  it('supports P7 official curated plaza collections with block/hidden isolation', async () => {
    const authorA = await registerEmailUser(ctx, 'col-a@example.com')
    const authorB = await registerEmailUser(ctx, 'col-b@example.com')
    const viewer = await registerEmailUser(ctx, 'col-viewer@example.com')

    const postA = await authorA.api.createPost(authorA.account.id, {
      slice: 'fresh-air',
      title: '秋季梧桐路线',
      text: '复兴西路一路走到武康大楼 #散步',
    })
    const postB = await authorB.api.createPost(authorB.account.id, {
      slice: 'coffee',
      title: '小众烘焙店',
      text: '浅烘豆子很香 #咖啡',
    })

    // 管理端创建专题并收录两篇帖子
    const createRes = await fetch(`${ctx.baseUrl}/api/admin/collections`, {
      method: 'POST',
      headers: adminHeaders({ 'content-type': 'application/json' }),
      body: JSON.stringify({
        slug: 'autumn-walk',
        title: '秋日城市切片',
        subtitle: '精选周末好去处',
        sortOrder: 1,
        active: true,
      }),
    })
    expect(createRes.status).toBe(201)
    const created = (await createRes.json()) as { id: string; slug: string }

    const putPostsRes = await fetch(`${ctx.baseUrl}/api/admin/collections/${created.id}/posts`, {
      method: 'PUT',
      headers: adminHeaders({ 'content-type': 'application/json' }),
      body: JSON.stringify({ postIds: [postB.id, postA.id] }),
    })
    expect(putPostsRes.status).toBe(200)

    // V1.4-5：专题列表收口至正式账号会话（未登录返回 401，已登录返回正常列表）
    expect((await fetch(`${ctx.baseUrl}/api/plaza/collections`)).status).toBe(401)
    const pubListRes = await viewer.client.fetch(`${ctx.baseUrl}/api/plaza/collections`)
    expect(pubListRes.status).toBe(200)
    const pubList = (await pubListRes.json()) as { items: Array<{ slug: string; postCount: number }> }
    expect(pubList.items).toHaveLength(1)
    expect(pubList.items[0]).toMatchObject({ slug: 'autumn-walk', postCount: 2 })

    // viewer 拉黑 authorB 后访问专题详情，只看到 postA，严禁泄露被拉黑作者的 postB
    await viewer.api.block(viewer.account.id, authorB.account.id)
    const detailRes = await viewer.client.fetch(`${ctx.baseUrl}/api/plaza/collections/autumn-walk`)
    expect(detailRes.status).toBe(200)
    const detail = (await detailRes.json()) as { items: Array<{ id: string }> }
    expect(detail.items.map((p) => p.id)).toEqual([postA.id])
  })

  it('calls DeepSeek suggest-signal with zero PII and degrades cleanly to fallback on error', async () => {
    const author = await registerEmailUser(ctx, 'llm-author@example.com')
    const viewer = await registerEmailUser(ctx, 'llm-viewer@example.com')
    const post = await author.api.createPost(author.account.id, {
      slice: 'coffee',
      title: '静安寺宝藏手冲',
      text: '窗边位置很舒服，周六下午阳光特别好 #手冲 #静安',
    })

    let capturedUrl = ''
    let capturedBody = ''
    llmHandler = async (url, init) => {
      capturedUrl = url
      capturedBody = String(init?.body ?? '')
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  slice: 'coffee',
                  note: '周末去静安寺喝杯手冲晒太阳，想一起坐坐的来',
                  need: 2,
                  ttlMinutes: 120,
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )
    }

    const llmHeaders = {
      origin: TEST_ALLOWED_ORIGIN,
      'x-gs-requested-with': 'fetch',
      'content-type': 'application/json',
      'x-gs-csrf-token': viewer.client.getCookie('gs_csrf') ?? '',
    }
    const okRes = await viewer.client.fetch(`${ctx.baseUrl}/api/plaza/posts/${post.id}/suggest-signal`, {
      method: 'POST',
      headers: llmHeaders,
      body: JSON.stringify({}),
    })
    expect(okRes.status).toBe(200)
    const okJson = (await okRes.json()) as { source: string; slice: string; note: string; need: number; ttlMinutes: number }
    expect(okJson.source).toBe('deepseek')
    expect(okJson.slice).toBe('coffee')
    expect(okJson.need).toBe(2)
    expect(okJson.ttlMinutes).toBe(120)
    expect(capturedUrl).toBe('https://api.deepseek.com/chat/completions')
    // 严格校验发往 DeepSeek 的请求体不含任何个人邮箱/用户 ID/坐标
    expect(capturedBody).not.toContain('llm-author@example.com')
    expect(capturedBody).not.toContain('llm-viewer@example.com')
    expect(capturedBody).not.toContain(author.account.id)
    expect(capturedBody).not.toContain(viewer.account.id)

    // 上游失败时自动降级为规则模板（source: 'fallback'），绝不 500
    llmHandler = async () => new Response('rate limited', { status: 429 })
    const fbRes = await viewer.client.fetch(`${ctx.baseUrl}/api/plaza/posts/${post.id}/suggest-signal`, {
      method: 'POST',
      headers: llmHeaders,
      body: JSON.stringify({}),
    })
    expect(fbRes.status).toBe(200)
    const fbJson = (await fbRes.json()) as { source: string; slice: string; note: string }
    expect(fbJson.source).toBe('fallback')
    expect(fbJson.slice).toBe('coffee')
    expect(fbJson.note.length).toBeGreaterThan(0)
  })
})
