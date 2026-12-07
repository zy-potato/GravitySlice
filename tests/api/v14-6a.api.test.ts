/**
 * V1.4-6a 真容器 API 集成测试（PostgreSQL 16 + PostGIS + Redis + RustFS）：
 * - A1 M-1：作者被封禁或进入注销冷静期后，附着于帖子的图片读回返回 404（头像仍 200）；
 * - A1 M-2：Redis Lua 分布式锁 gsReleaseLock 原子比对释放（错令牌不删、对令牌原子删除）；
 * - A1 M-4 / L-3：封禁账号残留旧会话被 DB 层 requireActiveUser 拦截（visitors/:id、slice-id/check、collections*）；
 * - C5：60s 同目标冷却重发不扣 IP 额度（L-1）、日帽已满不写 60s 冷却（L-2）、跨入口真实收件箱每小时上限；
 * - C2：个人主页搭子数与 hideFollowLists 联动归零；
 * - D2：发帖正文 @ 提及落库 0013、编辑增删不重复发通知、D1 公开预览绝不含 mentions。
 */
import crypto from 'node:crypto'
import { createRequire } from 'node:module'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { AUTH_CODE_HOURLY_LIMIT, type DataError } from '@/data'
import { createApiPostImageUploader } from '@/data/http/upload'

import type { Mailer } from '../../server/src/mailer'
import { createRegisteredClient, createTestServer, type TestServerContext } from './helpers'

interface SharpPipeline {
  jpeg(): SharpPipeline
  toBuffer(): Promise<Buffer>
}
type SharpFn = (input: {
  create: { width: number; height: number; channels: 3; background: { r: number; g: number; b: number } }
}) => SharpPipeline

const rootRequire = createRequire(import.meta.url)
const serverRequire = createRequire(rootRequire.resolve('../../server/package.json'))
const sharp = serverRequire('sharp') as SharpFn

async function catchDataError(p: Promise<unknown>): Promise<DataError> {
  try {
    await p
  } catch (err) {
    return err as DataError
  }
  throw new Error('expected rejection')
}

async function makeTinyJpeg(): Promise<Buffer> {
  return sharp({
    create: { width: 64, height: 64, channels: 3, background: { r: 230, g: 120, b: 60 } },
  })
    .jpeg()
    .toBuffer()
}

function makeUploader(env: TestServerContext, client: ReturnType<TestServerContext['createClient']>) {
  return createApiPostImageUploader({
    baseUrl: `${env.baseUrl}/api`,
    fetch: client.fetch,
    getCsrfToken: () => client.getCookie('gs_csrf') ?? null,
  })
}

describe('V1.4-6a 后端安全收口、搭子数与发帖 @ 提及（真容器）', () => {
  let env: TestServerContext
  const mailed: Array<{ to: string; purpose: string }> = []
  const mailer: Mailer = {
    async sendOtpEmail(to, _code, purpose) {
      mailed.push({ to, purpose })
    },
    close() {},
  }

  beforeAll(async () => {
    env = await createTestServer({
      withOtpObserver: true,
      mailerOverride: mailer,
      configOverrides: { inviteRequired: false },
    })
  })

  beforeEach(async () => {
    mailed.length = 0
    env.config.emailIpHourlyLimit = 10_000
    env.config.emailDailyCap = 10_000
    env.config.registerIpDailyLimit = 10_000
    await env.resetState()
  })

  afterAll(async () => {
    await env.close()
  })

  it('A1 M-2：gsReleaseLock 原子比对释放，错误令牌绝不误删他人新锁', async () => {
    const key = 'gs:lock:test_atomic_v146a'
    const tokenA = crypto.randomUUID()
    const tokenB = crypto.randomUUID()
    expect(await env.redis.set(key, tokenA, 'PX', 30_000, 'NX')).toBe('OK')
    expect(await env.redis.gsReleaseLock(key, tokenB)).toBe(0)
    expect(await env.redis.get(key)).toBe(tokenA)
    expect(await env.redis.gsReleaseLock(key, tokenA)).toBe(1)
    expect(await env.redis.get(key)).toBeNull()
  })

  it('A1 M-1 + M-4：封禁/冷静期作者的帖子图片返 404（头像仍 200），残留旧会话读接口受 DB 层 requireActiveUser 拦截', async () => {
    const author = await createRegisteredClient(env, { email: 'm1-author@v146a.example.com' })
    const uploader = makeUploader(env, author.client)
    const jpeg = await makeTinyJpeg()

    // 1. 头像（通过 updateProfile 认领为 attached，post_id IS NULL）
    const avatarRes = await uploader(author.visitorId, jpeg, 'image/jpeg')
    await author.api.updateProfile(author.visitorId, { avatarUrl: avatarRes.ref })
    const avatarId = avatarRes.ref.replace('/api/post-images/', '')

    // 2. 帖子图片（附着到帖子）
    const postImgRes = await uploader(author.visitorId, jpeg, 'image/jpeg')
    const postImgId = postImgRes.ref.replace('/api/post-images/', '')
    await author.api.createPost(author.visitorId, {
      text: '封禁前发布的带图帖',
      images: [{ ref: postImgRes.ref, width: postImgRes.width, height: postImgRes.height }],
    })

    // 3. 封禁前两张图均 200
    expect((await fetch(`${env.baseUrl}/api/post-images/${postImgId}`)).status).toBe(200)
    expect((await fetch(`${env.baseUrl}/api/post-images/${avatarId}`)).status).toBe(200)

    // 4. 在不删 Redis 会话的情况下直接写入生效中 ban 处罚（模拟 Redis 吊销瞬时失败漂移）
    const nowIso = env.isoNow()
    await env.pool.query(
      `INSERT INTO admin_penalties (id, user_id, kind, level, status, reason, operator, starts_at, ends_at, created_at, updated_at)
       VALUES ($1, $2, 'ban', 4, 'active', '测试封禁', 'test', $3::timestamptz, NULL, $3::timestamptz, $3::timestamptz)`,
      [crypto.randomUUID(), author.visitorId, nowIso],
    )

    // M-1：帖子图片立返 404，头像仍 200
    expect((await fetch(`${env.baseUrl}/api/post-images/${postImgId}`)).status).toBe(404)
    expect((await fetch(`${env.baseUrl}/api/post-images/${avatarId}`)).status).toBe(200)

    // M-4：即使旧 Redis 会话未吊销，以下 4 处读接口均被 DB 层 requireActiveUser 拒绝（403）
    const vRes = await author.client.fetch(`${env.baseUrl}/api/visitors/${author.visitorId}`)
    expect(vRes.status).toBe(403)
    const sRes = await author.client.fetch(`${env.baseUrl}/api/slice-id/check?sliceId=GS99998888`)
    expect(sRes.status).toBe(403)
    const cListRes = await author.client.fetch(`${env.baseUrl}/api/plaza/collections`)
    expect(cListRes.status).toBe(403)
    const cDetailRes = await author.client.fetch(`${env.baseUrl}/api/plaza/collections/test-slug`)
    expect(cDetailRes.status).toBe(403)

    // 管理员 Token 调 /api/slice-id/check 照常放行
    const adminCheck = await fetch(`${env.baseUrl}/api/slice-id/check?sliceId=GS99998888`, {
      headers: { 'x-gs-admin-token': env.config.adminToken },
    })
    expect(adminCheck.status).toBe(200)

    // 撤销 ban，切到注销冷静期（pending_deletion）：M-1 同样隐藏帖子图片
    await env.pool.query(`UPDATE admin_penalties SET status = 'lifted' WHERE user_id = $1`, [author.visitorId])
    expect((await fetch(`${env.baseUrl}/api/post-images/${postImgId}`)).status).toBe(200)
    await env.pool.query(`UPDATE users SET status = 'pending_deletion' WHERE id = $1`, [author.visitorId])
    expect((await fetch(`${env.baseUrl}/api/post-images/${postImgId}`)).status).toBe(404)
  })

  it('C5：冷却期内重发不耗 IP 额度（L-1）、日帽满不写冷却（L-2）、跨入口真实收件箱每小时封顶', async () => {
    const ip = '198.51.100.88'
    const api = env.createClient({ extraHeaders: { 'x-forwarded-for': ip } }).api()

    // L-1：IP 上限 2，同一邮箱 60s 内连点 3 次，后两次触发目标冷却不消耗 IP 额度，换另一个新邮箱仍能发第 2 条
    env.config.emailIpHourlyLimit = 2
    await api.sendAuthCode({ provider: 'email', identifier: 'l1-a@v146a.example.com', purpose: 'login_or_register' })
    expect(
      (await catchDataError(api.sendAuthCode({ provider: 'email', identifier: 'l1-a@v146a.example.com', purpose: 'login_or_register' }))).code,
    ).toBe('rate_limited')
    expect(
      (await catchDataError(api.sendAuthCode({ provider: 'email', identifier: 'l1-a@v146a.example.com', purpose: 'login_or_register' }))).code,
    ).toBe('rate_limited')
    await api.sendAuthCode({ provider: 'email', identifier: 'l1-b@v146a.example.com', purpose: 'login_or_register' })
    expect(
      (await catchDataError(api.sendAuthCode({ provider: 'email', identifier: 'l1-c@v146a.example.com', purpose: 'login_or_register' }))).code,
    ).toBe('rate_limited')

    // L-2：日帽满后直接返回 unavailable 且不写入 60s 冷却键，连点两次提示一致为 unavailable
    env.config.emailIpHourlyLimit = 100
    env.config.emailDailyCap = 2 // 上面已经发了 2 封
    const e1 = await catchDataError(
      api.sendAuthCode({ provider: 'email', identifier: 'l2-cap@v146a.example.com', purpose: 'login_or_register' }),
    )
    const e2 = await catchDataError(
      api.sendAuthCode({ provider: 'email', identifier: 'l2-cap@v146a.example.com', purpose: 'login_or_register' }),
    )
    expect([e1.code, e2.code]).toEqual(['unavailable', 'unavailable'])
    // 放宽日帽后该地址无需等 60s 冷却即可立即发码
    env.config.emailDailyCap = 100
    await api.sendAuthCode({ provider: 'email', identifier: 'l2-cap@v146a.example.com', purpose: 'login_or_register' })

    // 跨入口真实收件箱每小时上限：同一邮箱交替走 login_or_register 与 reset_password(sliceId/email)，真实外发不超过 AUTH_CODE_HOURLY_LIMIT
    const targetEmail = 'multi-entry@v146a.example.com'
    const owner = await createRegisteredClient(env, { email: targetEmail })
    const sentBefore = mailed.filter((m) => m.to === targetEmail).length
    expect(sentBefore).toBe(1)

    for (let i = 0; i < AUTH_CODE_HOURLY_LIMIT + 3; i += 1) {
      env.advance(61_000)
      const mode = i % 3
      if (mode === 0) {
        await api.sendAuthCode({ provider: 'email', identifier: targetEmail, purpose: 'login_or_register' }).catch(() => undefined)
      } else if (mode === 1) {
        await api.sendAuthCode({ purpose: 'reset_password', account: owner.account.sliceId! })
      } else {
        await api.sendAuthCode({ purpose: 'reset_password', account: targetEmail })
      }
    }
    await new Promise((r) => setTimeout(r, 40))
    const totalMailedToTarget = mailed.filter((m) => m.to === targetEmail).length
    expect(totalMailedToTarget).toBeLessThanOrEqual(AUTH_CODE_HOURLY_LIMIT)
  })

  it('C2 + D2：搭子数随 hideFollowLists 隐藏；发帖 @ 提及落库、编辑通知去重、D1 预览零泄露', async () => {
    const a = await createRegisteredClient(env, { email: 'c2-a@v146a.example.com' })
    const b = await createRegisteredClient(env, { email: 'c2-b@v146a.example.com' })
    const c = await createRegisteredClient(env, { email: 'c2-c@v146a.example.com' })
    const stranger = await createRegisteredClient(env, { email: 'c2-stranger@v146a.example.com' })

    // A 与 B 互关，A 与 C 认证为搭子
    await a.api.followUser(a.visitorId, b.visitorId)
    await b.api.followUser(b.visitorId, a.visitorId)

    const sig = await a.api.emitSignal(a.visitorId, {
      slice: 'coffee',
      note: '喝杯冰美式',
      need: 1,
      ttlMinutes: 60,
      lat: 31.2304,
      lng: 121.4737,
      placeLabel: '上海 · 人民广场',
    })
    const resp = await c.api.respond(c.visitorId, sig.id)
    await a.api.accept(a.visitorId, resp.id)
    const room = (await a.api.getMeetRoom(a.visitorId, sig.id))!
    await a.api.sendMeetMessage(a.visitorId, room.id, '到了')
    await c.api.sendMeetMessage(c.visitorId, room.id, '马上')
    await a.api.wishBuddy(a.visitorId, room.id)
    await c.api.wishBuddy(c.visitorId, room.id)

    // C2：搭子数统计与隐私开关
    expect((await a.api.getUserProfile(a.visitorId, a.account.sliceId!))?.counts.buddyCount).toBe(1)
    expect((await b.api.getUserProfile(b.visitorId, a.account.sliceId!))?.counts.buddyCount).toBe(1)
    await a.api.setPrivacySettings(a.visitorId, { hideFollowLists: true })
    expect((await b.api.getUserProfile(b.visitorId, a.account.sliceId!))?.counts.buddyCount).toBe(0)
    expect((await b.api.getSocialCounts(b.visitorId, a.visitorId)).buddyCount).toBe(0)
    expect((await a.api.getUserProfile(a.visitorId, a.account.sliceId!))?.counts.buddyCount).toBe(1)

    // D2：发帖 @ 互关 B + 搭子 C + 陌生人（陌生人被静默过滤）
    const post = await a.api.createPost(a.visitorId, {
      text: '周末一起出来玩',
      mentionIds: [b.visitorId, c.visitorId, stranger.visitorId, a.visitorId],
    })
    expect((post.mentions?.map((m) => m.id) ?? []).sort()).toEqual([b.visitorId, c.visitorId].sort())

    // B 与 C 收到 kind='mention' 且 comment=null 通知，陌生人无通知
    const bNotifs = await b.api.listNotifications(b.visitorId, 'comments')
    expect(bNotifs.items).toHaveLength(1)
    expect(bNotifs.items[0]!.kind).toBe('mention')
    expect(bNotifs.items[0]!.comment).toBeNull()
    expect(bNotifs.items[0]!.post?.id).toBe(post.id)

    const cNotifs = await c.api.listNotifications(c.visitorId, 'comments')
    expect(cNotifs.items).toHaveLength(1)
    expect(cNotifs.items[0]!.comment).toBeNull()
    expect((await stranger.api.listNotifications(stranger.visitorId, 'all')).items).toHaveLength(0)

    // 编辑移除 B 再加回 B：不重复发送第二条通知
    await a.api.editPost(a.visitorId, post.id, { mentionIds: [c.visitorId] })
    expect((await a.api.getPost(a.visitorId, post.id))?.mentions?.map((m) => m.id)).toEqual([c.visitorId])
    await a.api.editPost(a.visitorId, post.id, { mentionIds: [b.visitorId, c.visitorId] })
    expect(((await a.api.getPost(a.visitorId, post.id))?.mentions?.map((m) => m.id) ?? []).sort()).toEqual(
      [b.visitorId, c.visitorId].sort(),
    )
    expect((await b.api.listNotifications(b.visitorId, 'comments')).items).toHaveLength(1)

    // D1 未登录单帖公开预览绝不返回 mentions
    const pubRes = await fetch(`${env.baseUrl}/api/public/posts/${post.id}`)
    expect(pubRes.status).toBe(200)
    const pubJson = (await pubRes.json()) as Record<string, unknown>
    expect('mentions' in pubJson).toBe(false)

    // code-v1.4-6a L-2：以不同顺序提交相同 mentionIds 集合不消耗编辑次数
    const beforeSame = (await a.api.getPost(a.visitorId, post.id))!
    const afterSame = await a.api.editPost(a.visitorId, post.id, { mentionIds: [c.visitorId, b.visitorId] })
    expect(afterSame.editsLeft).toBe(beforeSame.editsLeft)
    expect(afterSame.editedAt).toBe(beforeSame.editedAt)

    // code-v1.4-6a M-2：被提及人被封禁或进入注销冷静期后，读时不再暴露于 post.mentions
    const banNow = env.isoNow()
    await env.pool.query(
      `INSERT INTO admin_penalties (id, user_id, kind, level, status, reason, operator, starts_at, ends_at, created_at, updated_at)
       VALUES ($1, $2, 'ban', 4, 'active', '测试封禁被提及人', 'test', $3::timestamptz, NULL, $3::timestamptz, $3::timestamptz)`,
      [crypto.randomUUID(), b.visitorId, banNow],
    )
    expect((await a.api.getPost(a.visitorId, post.id))?.mentions?.map((m) => m.id)).toEqual([c.visitorId])

    await env.pool.query(`UPDATE users SET status = 'pending_deletion' WHERE id = $1`, [c.visitorId])
    expect((await a.api.getPost(a.visitorId, post.id))?.mentions).toBeUndefined()
  })
})
