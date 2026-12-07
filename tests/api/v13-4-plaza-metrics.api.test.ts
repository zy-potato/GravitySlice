/**
 * V1.3-4a 真实容器契约测试（PG + Redis，docs/data/v1.3-4-plaza-search-metrics.md）：
 * 1. 0011 迁移：posts.category / featured_at、signals.city_id、admin_daily_metrics、rec_funnel_daily 新主键；
 * 2. 发帖分区缺省推导与校验（含 meetup 近 30 天碰面资格）、四频道 × 分区筛选、后台加精与审计、加精频道；
 * 3. GET /api/search/trending：热度排序、话题双作者门槛、城市风向 3 人门槛、拉黑过滤、游客可读、零数值、Redis 缓存；
 * 4. GET /api/admin/metrics/overview：HLL 日活、汇总落表、城市级聚合、区间校验与管理员鉴权；
 * 5. code-v1.3-3 收口：M-2 找回密码发码不等 SMTP（慢邮件 800ms 下存在 / 不存在账号耗时差 < 150ms）、
 *    M-1 「不能与引力号相同」不毁验证码、M-3 游客改设置统一 403 auth_required。
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { AUTH_CODE_COOLDOWN_SECONDS, DataError } from '@/data'

import type { Mailer } from '../../server/src/mailer'
import {
  TEST_ADMIN_TOKEN,
  TEST_ALLOWED_ORIGIN,
  createRegisteredClient,
  createTestServer,
  seedLegacyGuestClient,
  type TestServerContext,
} from './helpers'

const SH = { lat: 31.23, lng: 121.47 }

async function catchDataError(p: Promise<unknown>): Promise<DataError> {
  try {
    await p
  } catch (err) {
    expect(err).toBeInstanceOf(DataError)
    return err as DataError
  }
  throw new Error('预期 reject DataError')
}

function adminHeaders(extra: Record<string, string> = {}): Record<string, string> {
  return {
    origin: TEST_ALLOWED_ORIGIN,
    'x-gs-requested-with': 'fetch',
    'x-gs-admin-token': TEST_ADMIN_TOKEN,
    'content-type': 'application/json',
    ...extra,
  }
}

function numbersIn(value: unknown, out: number[] = []): number[] {
  if (typeof value === 'number') out.push(value)
  else if (Array.isArray(value)) value.forEach((v) => numbersIn(v, out))
  else if (value && typeof value === 'object') Object.values(value).forEach((v) => numbersIn(v, out))
  return out
}

async function meet(
  a: Awaited<ReturnType<typeof createRegisteredClient>>,
  b: Awaited<ReturnType<typeof createRegisteredClient>>,
) {
  const sig = await a.api.emitSignal(a.visitorId, {
    slice: 'basketball',
    lat: SH.lat,
    lng: SH.lng,
    placeLabel: '静安寺附近',
    note: '投篮',
    need: 1,
    ttlMinutes: 60,
  })
  const resp = await b.api.respond(b.visitorId, sig.id)
  const room = await a.api.accept(a.visitorId, resp.id)
  await a.api.sendMeetMessage(a.visitorId, room.id, '到了')
  await b.api.sendMeetMessage(b.visitorId, room.id, '我也到了')
  return sig
}

describe('V1.3-4a 广场分区 / 精选 / 热榜 / 数据大屏（真实 PG + Redis）', () => {
  let env: TestServerContext

  beforeAll(async () => {
    env = await createTestServer({ withOtpObserver: true })
  })

  beforeEach(async () => {
    await env.resetState()
  })

  afterAll(async () => {
    await env.close()
  })

  it('1. 0011 迁移：新列、约束、索引与漏斗新主键就位', async () => {
    const cols = await env.pool.query<{ table_name: string; column_name: string }>(
      `SELECT table_name, column_name FROM information_schema.columns
        WHERE (table_name, column_name) IN (('posts','category'),('posts','featured_at'),('signals','city_id'),
              ('user_interest_profiles','category_weights'),('rec_funnel_daily','category'))`,
    )
    expect(cols.rows).toHaveLength(5)
    const idx = await env.pool.query<{ indexname: string }>(
      `SELECT indexname FROM pg_indexes WHERE indexname IN ('idx_posts_category_latest','idx_posts_featured','idx_signals_city_active','idx_admin_daily_metrics_metric_day')`,
    )
    expect(idx.rows).toHaveLength(4)
    const pk = await env.pool.query<{ def: string }>(
      `SELECT pg_get_constraintdef(c.oid) AS def FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid
        WHERE t.relname = 'rec_funnel_daily' AND c.contype = 'p'`,
    )
    expect(pk.rows[0]!.def).toContain('category')
    // 表内零坐标列
    const metricCols = await env.pool.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns WHERE table_name = 'admin_daily_metrics'`,
    )
    expect(metricCols.rows.map((r) => r.column_name).sort()).toEqual(['day', 'dim', 'metric', 'updated_at', 'value'])
  })

  it('2. 发帖分区推导与校验、meetup 资格、分区筛选、后台加精 + 审计 + 精选频道、signals.city_id', async () => {
    const a = await createRegisteredClient(env)
    const b = await createRegisteredClient(env)

    const ball = await a.api.createPost(a.visitorId, { text: '夜场篮球', slice: 'basketball', cityId: 'sh' })
    const study = await a.api.createPost(a.visitorId, { text: '读书笔记', category: 'study', cityId: 'sh' })
    expect([ball.category, study.category]).toEqual(['sports', 'study'])

    const bad = await catchDataError(a.api.createPost(a.visitorId, { text: 'x', category: 'coffee' as never }))
    expect([bad.code, bad.field]).toEqual(['invalid_input', 'category'])
    const noVideo = await catchDataError(a.api.createPost(a.visitorId, { text: 'x', category: 'video' }))
    expect(noVideo.reason).toBe('精选视频分区需要附一段视频')
    const noMeet = await catchDataError(a.api.createPost(a.visitorId, { text: '返图', category: 'meetup' }))
    expect(noMeet.reason).toBe('约局返图需要先完成一次线下碰面')

    const sig = await meet(a, b)
    expect((await a.api.createPost(a.visitorId, { text: '返图', category: 'meetup' })).category).toBe('meetup')
    // signals.city_id 只存内置城市 id
    const cityRow = await env.pool.query<{ city_id: string | null }>('SELECT city_id FROM signals WHERE id = $1', [sig.id])
    expect(cityRow.rows[0]!.city_id).toBe('sh')

    // 编辑改分区
    const edited = await a.api.editPost(a.visitorId, study.id, { category: 'share' })
    expect(edited.category).toBe('share')

    // 分区筛选 × local 频道
    const sports = await b.api.listPosts(b.visitorId, { tab: 'local', cityId: 'sh', category: 'sports' })
    expect(sports.items.map((p) => p.id)).toEqual([ball.id])

    // 后台加精 + 审计 + 精选频道
    const putFeatured = (id: string, featured: boolean, headers = adminHeaders()) =>
      env.createClient().raw(`/api/admin/posts/${id}/featured`, { method: 'PUT', headers, body: JSON.stringify({ featured }) })
    const noToken = await putFeatured(ball.id, true, { origin: TEST_ALLOWED_ORIGIN, 'x-gs-requested-with': 'fetch', 'content-type': 'application/json' })
    expect([401, 403]).toContain(noToken.status)
    const okRes = await putFeatured(ball.id, true)
    expect(okRes.status).toBe(200)
    const body = (await okRes.json()) as { id: string; featuredAt: string | null }
    expect(body.featuredAt).not.toBeNull()
    const featured = await b.api.listPosts(b.visitorId, { tab: 'featured' })
    expect(featured.items.map((p) => [p.id, p.featured])).toEqual([[ball.id, true]])
    const audit = await env.pool.query<{ action: string; meta: { postId: string } }>(
      `SELECT action, meta FROM admin_audit_logs WHERE action LIKE 'post_%feature'`,
    )
    expect(audit.rows).toEqual([{ action: 'post_feature', meta: { postId: ball.id } }])
    expect((await putFeatured(ball.id, false)).status).toBe(200)
    expect((await b.api.listPosts(b.visitorId, { tab: 'featured' })).items).toEqual([])
    expect((await putFeatured('00000000-0000-4000-8000-000000000000', true)).status).toBe(404)

    // 搜索分区筛选
    const found = await b.api.searchPosts(b.visitorId, '篮球', { category: 'sports' })
    expect(found.items.map((p) => p.id)).toEqual([ball.id])
  })

  it('3. 站内热榜：排序、话题双作者门槛、城市风向 3 人门槛、拉黑过滤、游客可读、零数值、Redis 缓存', async () => {
    const a = await createRegisteredClient(env)
    const b = await createRegisteredClient(env)
    const c = await createRegisteredClient(env)
    const d = await createRegisteredClient(env)

    // 3 位不同发起人在上海发 coffee，2 位发 meal（不达门槛）
    for (const u of [a, b, c]) {
      await u.api.emitSignal(u.visitorId, { slice: 'coffee', lat: SH.lat, lng: SH.lng, placeLabel: '楼下', note: '来', need: 2, ttlMinutes: 60 })
    }
    for (const u of [a, d]) {
      await u.api.emitSignal(u.visitorId, { slice: 'meal', lat: SH.lat, lng: SH.lng, placeLabel: '楼下', note: '饭', need: 2, ttlMinutes: 60 })
    }

    const p1 = await a.api.createPost(a.visitorId, { text: '今天 #手冲 #独家' })
    const p2 = await b.api.createPost(b.visitorId, { text: '我也 #手冲' })
    const p3 = await a.api.createPost(a.visitorId, { text: '再来 #独家' })
    await c.api.setPostLike(c.visitorId, p1.id, true)
    await c.api.setPostLike(c.visitorId, p3.id, true)
    await d.api.setPostLike(d.visitorId, p2.id, true)
    await c.api.createComment(c.visitorId, { postId: p2.id, text: '好喝' })
    // 只被收藏的帖子不上榜
    const favOnly = await b.api.createPost(b.visitorId, { text: '只收藏' })
    await c.api.setPostFavorite(c.visitorId, favOnly.id, true)

    const res = await d.api.getSearchTrending(d.visitorId, { cityId: 'sh' })
    expect(res.posts[0]!.id).toBe(p2.id)
    expect(res.posts.map((p) => p.id)).not.toContain(favOnly.id)
    expect(res.posts.slice(0, 3).every((p) => p.badge === 'hot')).toBe(true)
    expect(res.topics.map((t) => t.tag)).toEqual(['手冲'])
    expect(res.citySignals).toEqual({ cityId: 'sh', cityName: expect.any(String), items: [{ slice: 'coffee', trend: 'rising' }] })
    expect(numbersIn(res)).toEqual([])
    expect(JSON.stringify(res)).not.toMatch(/"(lat|lng|lat_grid|lng_grid|geom|heat|cur|prev)"/)
    expect(await env.redis.get('gs:trend:v1:global')).not.toBeNull()
    expect(await env.redis.get('gs:trend:v1:city:sh')).not.toBeNull()

    // 拉黑后对查看者剔除（全局缓存不变，按查看者复核）
    await d.api.block(d.visitorId, b.visitorId)
    const afterBlock = await d.api.getSearchTrending(d.visitorId)
    expect(afterBlock.posts.map((p) => p.id)).not.toContain(p2.id)

    // V1.4-5：城市非法当作未传（正式账号可读）；存量游客调热榜返回 403 auth_required
    const badCityRes = await d.api.getSearchTrending(d.visitorId, { cityId: '31.23,121.47' })
    expect(badCityRes.citySignals).toBeNull()
    expect(badCityRes.posts.length).toBeGreaterThan(0)
    const { api: guestApi, visitorId: guestId } = await seedLegacyGuestClient(env)
    const guestErr = await catchDataError(guestApi.getSearchTrending(guestId, { cityId: '31.23,121.47' }))
    expect(guestErr.code).toBe('auth_required')
  })

  it('4. 数据大屏：HLL 日活、汇总落表、城市级聚合、区间校验与管理员鉴权', async () => {
    const a = await createRegisteredClient(env)
    const b = await createRegisteredClient(env)
    await a.api.createPost(a.visitorId, { text: '运动', slice: 'basketball', cityId: 'sh' })
    await b.api.createPost(b.visitorId, { text: '学习', category: 'study', cityId: 'sh' })
    await a.api.emitSignal(a.visitorId, { slice: 'coffee', lat: SH.lat, lng: SH.lng, placeLabel: '楼下', note: '来', need: 2, ttlMinutes: 60 })

    const get = (range: string, headers = adminHeaders()) =>
      env.createClient().raw(`/api/admin/metrics/overview?range=${range}`, { headers })
    expect([401, 403]).toContain((await get('today', { origin: TEST_ALLOWED_ORIGIN })).status)
    expect((await get('90d')).status).toBe(400)

    const res = await get('today')
    expect(res.status).toBe(200)
    const overview = (await res.json()) as {
      cards: Record<string, number | null>
      series: Array<Record<string, unknown>>
      categoryDistribution: Array<{ category: string; count: number }>
      sliceDistribution: Array<{ slice: string; count: number }>
      cityTop: Array<{ cityId: string; cityName: string; count: number }>
      health: Record<string, number | null>
      timezone: string
    }
    expect(overview.timezone).toBe('Asia/Shanghai')
    expect(overview.cards.postsCreated).toBe(2)
    expect(overview.cards.signalsCreated).toBe(1)
    expect(overview.cards.newRegistered).toBe(2)
    expect(overview.cards.registeredTotal).toBe(2)
    expect(overview.cards.dau).toBeGreaterThanOrEqual(2)
    expect(overview.series).toHaveLength(1)
    expect(overview.categoryDistribution.sort((x, y) => x.category.localeCompare(y.category))).toEqual([
      { category: 'sports', count: 1 },
      { category: 'study', count: 1 },
    ])
    expect(overview.sliceDistribution).toEqual([{ slice: 'coffee', count: 1 }])
    // 只有 2 位活跃作者 < 3：上海并入「其他城市」，防小样本反推个人
    expect(overview.cityTop).toEqual([{ cityId: '_other', cityName: '其他城市', count: 3 }])
    expect(overview.health.requests1h).toBeGreaterThan(0)
    expect(JSON.stringify(overview)).not.toMatch(/"(lat|lng|userId|email|phone)"/)

    const rows = await env.pool.query<{ metric: string }>(
      `SELECT metric FROM admin_daily_metrics WHERE dim = '' ORDER BY metric`,
    )
    expect(rows.rows.map((r) => r.metric)).toEqual(
      expect.arrayContaining(['dau', 'new_registered', 'posts_created', 'registered_total', 'signals_created']),
    )

    const week = (await (await get('7d')).json()) as { series: unknown[] }
    expect(week.series).toHaveLength(7)
  })

  it('5. M-3 / V1.4-5：存量游客改通知 / 隐私 / 私信请求设置统一 403 auth_required', async () => {
    const { api: guestApi, visitorId: guestId } = await seedLegacyGuestClient(env)
    for (const run of [
      () => guestApi.setNotificationSettings(guestId, { comments: false } as never),
      () => guestApi.setPrivacySettings(guestId, { hideFollowLists: true }),
      () => guestApi.setDmRequestPolicy(guestId, 'none'),
    ]) {
      const err = await catchDataError(run())
      expect([err.code, err.reason]).toEqual(['auth_required', '请先登录正式账号'])
    }
    const rows = await env.pool.query('SELECT 1 FROM user_privacy_settings WHERE user_id = $1', [guestId])
    expect(rows.rows).toHaveLength(0)
  })

  it('6. M-1：重置密码与引力号相同时不毁验证码，改用合法密码后同一验证码仍可用', async () => {
    const owner = await createRegisteredClient(env)
    const email = owner.email
    const sliceId = owner.account.sliceId!
    const anon = env.createClient().api()
    await anon.sendAuthCode({ account: email, purpose: 'reset_password' })
    const code = env.lastOtpFor(email, 'reset_password').code
    const same = await catchDataError(anon.resetPassword({ account: email, code, password: sliceId }))
    expect(same.code).toBe('invalid_input')
    await anon.resetPassword({ account: email, code, password: 'ResetOk2026!' })
    const reuse = await catchDataError(anon.resetPassword({ account: email, code, password: 'ResetOk2027!' }))
    expect(reuse.code).toBe('unauthorized')
  })
})

describe('V1.3-4a M-2：找回密码发码不等待 SMTP（慢邮件注入）', () => {
  let env: TestServerContext
  const SLOW_MS = 800
  const slowMailer: Mailer = {
    sendOtpEmail: () => new Promise((resolve) => setTimeout(resolve, SLOW_MS)),
    close: () => undefined,
  }

  beforeAll(async () => {
    env = await createTestServer({ withOtpObserver: true, mailerOverride: slowMailer })
    await env.resetState()
  })

  afterAll(async () => {
    await env.close()
  })

  it('存在与不存在账号的发码耗时中位数差 < 150ms', async () => {
    const owner = await createRegisteredClient(env)
    const anon = env.createClient().api()
    const timeIt = async (account: string) => {
      const t0 = performance.now()
      await anon.sendAuthCode({ account, purpose: 'reset_password' })
      return performance.now() - t0
    }
    const median = (xs: number[]) => [...xs].sort((x, y) => x - y)[Math.floor(xs.length / 2)]!
    const existing: number[] = []
    const missing: number[] = []
    for (let i = 0; i < 4; i += 1) {
      env.advance(AUTH_CODE_COOLDOWN_SECONDS * 1000 + 1000)
      existing.push(await timeIt(owner.email))
      missing.push(await timeIt(`nobody-${i}@gs-test.example.com`))
    }
    expect(Math.abs(median(existing) - median(missing))).toBeLessThan(150)
    expect(median(existing)).toBeLessThan(SLOW_MS)
    // 验证码照常生成（测试观察者同步收到），只是投递在后台进行
    expect(env.lastOtpFor(owner.email, 'reset_password').code).toMatch(/^\d{6}$/)
  })
})
