/**
 * V1.2-2 独立后端真实容器契约与并发集成测试：
 * 对接真实 PostgreSQL 16 + PostGIS 3.5 + Redis 7，覆盖：
 * 1. 200m/100m 空间吸附、零坐标外泄、ST_DWithin + GiST 索引命中验证（EXPLAIN）
 * 2. 部分唯一索引与并发 emitSignal / 3 条上限 / 惰性过期
 * 3. Redis ZSet+Lua 防三角定位滑窗限流与 68 内置地点豁免
 * 4. ACID FOR UPDATE 并发防超员（need=1 与 need=2、accept vs decline/withdraw）
 * 5. S1 多人局共享临时房、S2 撤回举手与退出接头释放名额、S3 续时（限 1 次）
 * 6. 3 人举报下架、拉黑联动与解除、单方意愿零泄露与搭子置顶、searchPlaces
 * 7. code-v1.2-1 M-2（跨 visitorId 会话仍下发 CSRF 头）与 M-3（单次票据并发重放拦截）回归
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { DataError, SIGNAL_EXTEND_MINUTES, createHttpApi } from '@/data'
import { snapToGrid } from '@/lib/grid'
import { PLACES } from '@/lib/places'

import { createRegisteredClient, createTestServer, type TestHttpClient, type TestServerContext } from './helpers'

const PRECISE_ORIGIN = { lat: 31.234567, lng: 121.478912 }
const PRECISE_NEAR = { lat: 31.235123, lng: 121.479345 }

async function catchDataError(p: Promise<unknown>): Promise<DataError> {
  try {
    await p
  } catch (err) {
    expect(err).toBeInstanceOf(DataError)
    return err as DataError
  }
  throw new Error('预期 reject DataError')
}

/** V1.3-3：已确认 18 岁的参与者用正式账号（游客只读）；未确认的只能是游客 */
async function createVisitorClient(env: TestServerContext, name: string, ageConfirmed = true) {
  if (ageConfirmed) {
    const { client, api, visitorId } = await createRegisteredClient(env, { nickname: name })
    const visitor = (await api.getVisitor(visitorId))!
    return { client, api, visitor }
  }
  const client = env.createClient()
  const api = client.api()
  const visitor = await api.ensureVisitor({ name, ageConfirmedAt: null })
  return { client, api, visitor }
}

function assertJsonHasNoCoordinates(payload: unknown, rawText: string) {
  const forbiddenKeys = new Set([
    'lat',
    'lng',
    'latGrid',
    'lngGrid',
    'latitude',
    'longitude',
    'coordinate',
    'coordinates',
    'origin',
  ])
  const visit = (node: unknown) => {
    if (Array.isArray(node)) {
      for (const item of node) visit(item)
      return
    }
    if (typeof node === 'object' && node !== null) {
      for (const [k, v] of Object.entries(node)) {
        expect(forbiddenKeys.has(k), `响应含禁止字段 ${k}`).toBe(false)
        visit(v)
      }
    }
  }
  visit(payload)
  expect(rawText).not.toContain('31.234567')
  expect(rawText).not.toContain('121.478912')
  expect(rawText).not.toContain('31.235123')
  expect(rawText).not.toContain('121.479345')
}

describe('V1.2-2 独立后端真实容器契约测试（PG + PostGIS + Redis）', () => {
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

  it('1. PostGIS 空间索引（GiST）、200m/100m 双端吸附与零坐标外泄', async () => {
    const idxRes = await env.pool.query<{ indexname: string; indexdef: string }>(
      `SELECT indexname, indexdef FROM pg_indexes WHERE tablename = 'signals'`,
    )
    const gistIdx = idxRes.rows.find((r) => r.indexname === 'idx_signals_geom_gist')
    expect(gistIdx).toBeDefined()
    expect(gistIdx!.indexdef).toContain('USING gist')
    expect(idxRes.rows.some((r) => r.indexname === 'idx_signals_active_user_slice')).toBe(true)

    const a = await createVisitorClient(env, '甲')
    const b = await createVisitorClient(env, '乙')

    const capturedPayloads: Array<{ parsed: unknown; raw: string }> = []
    const spyFetch: typeof fetch = async (input, init) => {
      const res = await b.client.fetch(input, init)
      const cloned = res.clone()
      const text = await cloned.text()
      if (text) {
        try {
          capturedPayloads.push({ parsed: JSON.parse(text), raw: text })
        } catch {
          // ignore
        }
      }
      return res
    }
    const bSpyApi = createHttpApi({
      baseUrl: `${env.baseUrl}/api`,
      fetch: spyFetch,
      getCsrfToken: () => b.client.getCookie('gs_csrf') ?? null,
    })

    const sig = await a.api.emitSignal(a.visitor.id, {
      slice: 'coffee',
      lat: PRECISE_NEAR.lat,
      lng: PRECISE_NEAR.lng,
      placeLabel: '静安寺地铁口',
      note: '拼一杯美式',
      need: 2,
      ttlMinutes: 60,
    })

    // 核查 PG 落库严格吸附到 200m 网格且 ST_MakePoint(lng, lat) 顺序正确
    const snapped200 = snapToGrid(PRECISE_NEAR.lat, PRECISE_NEAR.lng, 200)
    const dbRow = await env.pool.query<{
      lat_grid: number
      lng_grid: number
      gx: number
      gy: number
    }>(
      `SELECT lat_grid, lng_grid, ST_X(geom::geometry) AS gx, ST_Y(geom::geometry) AS gy FROM signals WHERE id = $1`,
      [sig.id],
    )
    expect(dbRow.rows[0]!.lat_grid).toBeCloseTo(snapped200.lat, 9)
    expect(dbRow.rows[0]!.lng_grid).toBeCloseTo(snapped200.lng, 9)
    expect(dbRow.rows[0]!.gx).toBeCloseTo(snapped200.lng, 9)
    expect(dbRow.rows[0]!.gy).toBeCloseTo(snapped200.lat, 9)

    const nearby = await bSpyApi.getNearbySignals(b.visitor.id, {
      slice: 'coffee',
      origin: PRECISE_ORIGIN,
      radiusMeters: 500,
    })
    expect(nearby.map((s) => s.id)).toEqual([sig.id])
    expect(nearby[0]!.distanceBand).toBe('<100m')

    // 全量检查 API 返回 JSON 无任何坐标字段或原始坐标数字
    for (const cap of capturedPayloads) {
      assertJsonHasNoCoordinates(cap.parsed, cap.raw)
    }

    // 插入足够样本 + ANALYZE（事务内回滚），验证 ST_DWithin 查询自然命中部分 GiST 索引 idx_signals_geom_gist
    const client = await env.pool.connect()
    try {
      await client.query('BEGIN')
      await client.query(
        `WITH u AS (
           INSERT INTO users (id, is_registered, status, name, avatar_seed, is_demo, created_at, updated_at)
           SELECT gen_random_uuid(), false, 'guest', '样本', 'ab12cd34', false, now(), now()
           FROM generate_series(1, 300)
           RETURNING id
         )
         INSERT INTO signals (id, visitor_id, slice, lat_grid, lng_grid, geom, place_label, note, need, ttl_minutes, status, is_demo, extended_count, expires_at, created_at)
         SELECT
           gen_random_uuid(), id, 'coffee',
           30.0 + (row_number() OVER ()) * 0.02,
           120.0 + (row_number() OVER ()) * 0.02,
           ST_SetSRID(ST_MakePoint(120.0 + (row_number() OVER ()) * 0.02, 30.0 + (row_number() OVER ()) * 0.02), 4326)::geography,
           '样本点', '', 1, 60, 'active', false, 0, now() + interval '1 hour', now()
         FROM u`,
      )
      await client.query('ANALYZE signals')
      const snapped100 = snapToGrid(PRECISE_ORIGIN.lat, PRECISE_ORIGIN.lng, 100)
      const explainRes = await client.query<{ 'QUERY PLAN': unknown }>(
        `EXPLAIN (FORMAT JSON)
         SELECT id FROM signals
         WHERE status = 'active'
           AND slice = 'coffee'
           AND ST_DWithin(geom, ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography, 502.5, false)`,
        [snapped100.lng, snapped100.lat],
      )
      const planText = JSON.stringify(explainRes.rows[0]!['QUERY PLAN'])
      expect(planText).toContain('idx_signals_geom_gist')
      await client.query('ROLLBACK')
    } finally {
      client.release()
    }
  })

  it('2. 部分唯一索引防同切片并发发信号、3 条上限与惰性过期', async () => {
    const a = await createVisitorClient(env, '发信号甲')
    const baseInput = {
      lat: PRECISE_ORIGIN.lat,
      lng: PRECISE_ORIGIN.lng,
      placeLabel: '人民广场',
      note: '出来逛逛',
      need: 1,
      ttlMinutes: 15 as const,
    }

    // 同一切片并发 emitSignal：PG 部分唯一索引保证恰 1 成 1 conflict
    const [r1, r2] = await Promise.allSettled([
      a.api.emitSignal(a.visitor.id, { ...baseInput, slice: 'coffee' }),
      a.api.emitSignal(a.visitor.id, { ...baseInput, slice: 'coffee' }),
    ])
    const fulfilled = [r1, r2].filter((r) => r.status === 'fulfilled')
    const rejected = [r1, r2].filter((r): r is PromiseRejectedResult => r.status === 'rejected')
    expect(fulfilled).toHaveLength(1)
    expect(rejected).toHaveLength(1)
    expect((rejected[0]!.reason as DataError).code).toBe('conflict')

    // 最多同时 3 条
    await a.api.emitSignal(a.visitor.id, { ...baseInput, slice: 'meal' })
    await a.api.emitSignal(a.visitor.id, { ...baseInput, slice: 'fresh-air' })
    const fourth = await catchDataError(a.api.emitSignal(a.visitor.id, { ...baseInput, slice: 'gaming' }))
    expect(fourth.code).toBe('conflict')

    // 推进 16 分钟后惰性过期释放同切片与名额
    env.advance(16 * 60_000)
    const renewed = await a.api.emitSignal(a.visitor.id, { ...baseInput, slice: 'coffee' })
    expect(renewed.status).toBe('active')
  })

  it('3. Redis ZSet+Lua 防三角定位滑窗（8 格放行、同格不计、第 9 格 429、68 内置地点豁免）', async () => {
    const viewer = await createVisitorClient(env, '探索者')

    // 8 个不同 100m 格子均放行，且第 1 个格子重复查询不增加计数
    for (let i = 0; i < 8; i += 1) {
      const origin = { lat: 31.200 + i * 0.003, lng: 121.400 }
      await expect(
        viewer.api.getNearbySignals(viewer.visitor.id, { slice: 'coffee', origin, radiusMeters: 2000 }),
      ).resolves.toEqual([])
      // 重复查第 0 格不涨计数
      await expect(
        viewer.api.getNearbySignals(viewer.visitor.id, {
          slice: 'coffee',
          origin: { lat: 31.200, lng: 121.400 },
          radiusMeters: 2000,
        }),
      ).resolves.toEqual([])
    }

    // 第 9 个不同 100m 格子触发 429 rate_limited
    const blockedErr = await catchDataError(
      viewer.api.getNearbySignals(viewer.visitor.id, {
        slice: 'coffee',
        origin: { lat: 31.250, lng: 121.450 },
        radiusMeters: 2000,
      }),
    )
    expect(blockedErr.code).toBe('rate_limited')
    expect(blockedErr.reason).toBe('换位置太频繁了，稍后再试')

    // 68 个内置地点在被限流后依然豁免
    const builtin = PLACES[0]!
    await expect(
      viewer.api.getNearbySignals(viewer.visitor.id, {
        slice: 'coffee',
        origin: { lat: builtin.lat, lng: builtin.lng },
        radiusMeters: 2000,
      }),
    ).resolves.toEqual([])

    // 检查 Redis 中 ZSet 键无任何明文坐标/IP
    const keys = await env.redis.keys('gs:rl:origin:*')
    expect(keys.length).toBeGreaterThan(0)
    for (const k of keys) {
      expect(k).not.toContain('31.2')
      expect(k).not.toContain('127.0.0.1')
      const members = await env.redis.zrange(k, 0, -1)
      for (const m of members) {
        expect(m).toMatch(/^[0-9a-f]{16}$/)
      }
    }

    // 推进 10 分钟后窗口滑出恢复
    env.advance(10 * 60_000 + 1)
    await expect(
      viewer.api.getNearbySignals(viewer.visitor.id, {
        slice: 'coffee',
        origin: { lat: 31.260, lng: 121.460 },
        radiusMeters: 2000,
      }),
    ).resolves.toEqual([])
  })

  it('4. ACID FOR UPDATE 防超员并发（need=1 与 need=2）及 accept vs decline 并发', async () => {
    const owner = await createVisitorClient(env, '球局主')
    const sig1 = await owner.api.emitSignal(owner.visitor.id, {
      slice: 'badminton',
      lat: PRECISE_ORIGIN.lat,
      lng: PRECISE_ORIGIN.lng,
      placeLabel: '静安体育中心',
      note: '单打缺1',
      need: 1,
      ttlMinutes: 60,
    })

    const candidates = await Promise.all(
      ['A', 'B', 'C', 'D', 'E'].map((n) => createVisitorClient(env, `球友${n}`)),
    )
    const resps = await Promise.all(candidates.map((c) => c.api.respond(c.visitor.id, sig1.id)))

    // 5 并发 accept（need=1）：恰 1 成 4 conflict
    const results = await Promise.allSettled(resps.map((r) => owner.api.accept(owner.visitor.id, r.id)))
    const okRooms = results
      .filter((r): r is PromiseFulfilledResult<Awaited<ReturnType<typeof owner.api.accept>>> => r.status === 'fulfilled')
      .map((r) => r.value)
    const conflicts = results.filter((r) => r.status === 'rejected')
    expect(okRooms).toHaveLength(1)
    expect(conflicts).toHaveLength(4)
    expect((await owner.api.getSignal(owner.visitor.id, sig1.id))?.remaining).toBe(0)

    // need=2 时 4 并发 accept：恰 2 成 2 conflict 且共享同一 S1 房间
    const sig2 = await owner.api.emitSignal(owner.visitor.id, {
      slice: 'basketball',
      lat: PRECISE_ORIGIN.lat,
      lng: PRECISE_ORIGIN.lng,
      placeLabel: '室外球场',
      note: '3v3 缺 2',
      need: 2,
      ttlMinutes: 60,
    })
    const resps2 = await Promise.all(candidates.slice(0, 4).map((c) => c.api.respond(c.visitor.id, sig2.id)))
    const results2 = await Promise.allSettled(resps2.map((r) => owner.api.accept(owner.visitor.id, r.id)))
    const okRooms2 = results2
      .filter((r): r is PromiseFulfilledResult<Awaited<ReturnType<typeof owner.api.accept>>> => r.status === 'fulfilled')
      .map((r) => r.value)
    expect(okRooms2).toHaveLength(2)
    expect(okRooms2[0]!.id).toBe(okRooms2[1]!.id)
    expect((await owner.api.getSignal(owner.visitor.id, sig2.id))?.remaining).toBe(0)

    // 同一回应并发 accept + decline：终态严格自洽
    const sig3 = await owner.api.emitSignal(owner.visitor.id, {
      slice: 'meal',
      lat: PRECISE_ORIGIN.lat,
      lng: PRECISE_ORIGIN.lng,
      placeLabel: '牛肉面馆',
      note: '一起吃面',
      need: 1,
      ttlMinutes: 60,
    })
    const resp3 = await candidates[0]!.api.respond(candidates[0]!.visitor.id, sig3.id)
    const [accRes, decRes] = await Promise.allSettled([
      owner.api.accept(owner.visitor.id, resp3.id),
      owner.api.decline(owner.visitor.id, resp3.id),
    ])
    expect([accRes.status, decRes.status].sort()).toEqual(['fulfilled', 'rejected'])
  })

  it('5. S1 多人局共享临时房：三方互通、2h 只读、发起人拉黑移出释放名额、成员互拉黑互隐消息', async () => {
    const owner = await createVisitorClient(env, '房主')
    const p1 = await createVisitorClient(env, '搭子甲')
    const p2 = await createVisitorClient(env, '搭子乙')
    const p3 = await createVisitorClient(env, '搭子丙')

    const sig = await owner.api.emitSignal(owner.visitor.id, {
      slice: 'coffee',
      lat: PRECISE_ORIGIN.lat,
      lng: PRECISE_ORIGIN.lng,
      placeLabel: '共享咖啡桌',
      note: '拼桌自习',
      need: 3,
      ttlMinutes: 60,
    })

    const r1 = await p1.api.respond(p1.visitor.id, sig.id)
    const r2 = await p2.api.respond(p2.visitor.id, sig.id)
    const r3 = await p3.api.respond(p3.visitor.id, sig.id)

    const room1 = await owner.api.accept(owner.visitor.id, r1.id)
    const room2 = await owner.api.accept(owner.visitor.id, r2.id)
    const room3 = await owner.api.accept(owner.visitor.id, r3.id)
    expect(room1.id).toBe(room2.id)
    expect(room2.id).toBe(room3.id)
    expect((await owner.api.getSignal(owner.visitor.id, sig.id))?.remaining).toBe(0)

    const snapOwner = await owner.api.getMeetRoomSnapshot(owner.visitor.id, room1.id)
    expect(snapOwner?.room.isGroup).toBe(true)
    expect(snapOwner?.room.memberCount).toBe(4)
    expect(snapOwner?.room.members).toHaveLength(3)

    await owner.api.sendMeetMessage(owner.visitor.id, room1.id, '我先到占座')
    await p1.api.sendMeetMessage(p1.visitor.id, room1.id, '马上到')
    await p2.api.sendMeetMessage(p2.visitor.id, room1.id, '五分钟')
    await p3.api.sendMeetMessage(p3.visitor.id, room1.id, '带了电脑')

    expect((await p1.api.listMeetMessages(p1.visitor.id, room1.id)).map((m) => m.text)).toEqual([
      '我先到占座',
      '马上到',
      '五分钟',
      '带了电脑',
    ])

    // 非发起人成员 p1 拉黑 p2：不移出房间，但双方互隐消息
    await p1.api.block(p1.visitor.id, p2.visitor.id)
    expect((await p1.api.listMeetMessages(p1.visitor.id, room1.id)).map((m) => m.text)).toEqual([
      '我先到占座',
      '马上到',
      '带了电脑',
    ])
    expect((await p2.api.listMeetMessages(p2.visitor.id, room1.id)).map((m) => m.text)).toEqual([
      '我先到占座',
      '五分钟',
      '带了电脑',
    ])

    // 发起人拉黑 p3：立即移出共享房并释放名额（remaining 0 -> 1）
    await owner.api.block(owner.visitor.id, p3.visitor.id)
    expect(await p3.api.getMeetRoomById(p3.visitor.id, room1.id)).toBeNull()
    expect((await owner.api.getSignal(owner.visitor.id, sig.id))?.remaining).toBe(1)

    // 信号结束 2 小时后转只读
    await owner.api.collapseSignal(owner.visitor.id, sig.id)
    env.advance(2 * 60 * 60_000)
    await expect(p1.api.sendMeetMessage(p1.visitor.id, room1.id, '恰好两小时')).resolves.toBeDefined()
    env.advance(1)
    const roErr = await catchDataError(p1.api.sendMeetMessage(p1.visitor.id, room1.id, '超时了'))
    expect(roErr.code).toBe('conflict')
  })

  it('6. S2 撤回举手与退出接头释放名额 + S3 发起人续时', async () => {
    const owner = await createVisitorClient(env, '局主')
    const p1 = await createVisitorClient(env, '成员1')
    const p2 = await createVisitorClient(env, '成员2')

    const sig = await owner.api.emitSignal(owner.visitor.id, {
      slice: 'fresh-air',
      lat: PRECISE_ORIGIN.lat,
      lng: PRECISE_ORIGIN.lng,
      placeLabel: '世纪公园',
      note: '散步半小时',
      need: 1,
      ttlMinutes: 30,
    })

    // S3：并发两次续时恰 1 成 1 conflict
    const [ext1, ext2] = await Promise.allSettled([
      owner.api.extendSignal(owner.visitor.id, sig.id),
      owner.api.extendSignal(owner.visitor.id, sig.id),
    ])
    const extOk = [ext1, ext2].filter((x) => x.status === 'fulfilled')
    const extFail = [ext1, ext2].filter((x): x is PromiseRejectedResult => x.status === 'rejected')
    expect(extOk).toHaveLength(1)
    expect(extFail).toHaveLength(1)
    expect((extFail[0]!.reason as DataError).code).toBe('conflict')
    const updatedSig = (extOk[0]! as PromiseFulfilledResult<Awaited<ReturnType<typeof owner.api.extendSignal>>>).value
    expect(updatedSig.extended).toBe(true)
    expect(Date.parse(updatedSig.expiresAt) - Date.parse(sig.expiresAt)).toBe(SIGNAL_EXTEND_MINUTES * 60_000)

    // S2a：举手后撤回，再重新举手
    await p1.api.respond(p1.visitor.id, sig.id)
    expect((await p1.api.getSignal(p1.visitor.id, sig.id))?.myResponse).toBe('pending')
    await p1.api.withdrawResponse(p1.visitor.id, sig.id)
    expect((await p1.api.getSignal(p1.visitor.id, sig.id))?.myResponse).toBeNull()

    const resp1 = await p1.api.respond(p1.visitor.id, sig.id)
    const room1 = await owner.api.accept(owner.visitor.id, resp1.id)
    await p1.api.sendMeetMessage(p1.visitor.id, room1.id, 'p1 私密消息')
    expect((await owner.api.getSignal(owner.visitor.id, sig.id))?.remaining).toBe(0)

    // S2b：发起人禁止退出；p1 退出释放名额，p2 补位进新房且看不到 p1 旧消息
    const ownerLeaveErr = await catchDataError(owner.api.leaveMeetRoom(owner.visitor.id, room1.id))
    expect(ownerLeaveErr.code).toBe('forbidden')

    await p1.api.leaveMeetRoom(p1.visitor.id, room1.id)
    expect(await p1.api.getMeetRoomById(p1.visitor.id, room1.id)).toBeNull()
    expect((await owner.api.getSignal(owner.visitor.id, sig.id))?.remaining).toBe(1)

    const resp2 = await p2.api.respond(p2.visitor.id, sig.id)
    const room2 = await owner.api.accept(owner.visitor.id, resp2.id)
    expect(room2.id).not.toBe(room1.id)
    expect(await p2.api.listMeetMessages(p2.visitor.id, room2.id)).toEqual([])
  })

  it('7. 三人举报下架、搭子单方意愿零泄露与置顶、解除拉黑、searchPlaces', async () => {
    const owner = await createVisitorClient(env, '发起人')
    const buddy = await createVisitorClient(env, '搭子候选')
    const viewer = await createVisitorClient(env, '观察者')
    const rep1 = await createVisitorClient(env, '举报1')
    const rep2 = await createVisitorClient(env, '举报2')

    const s1 = await owner.api.emitSignal(owner.visitor.id, {
      slice: 'gaming',
      lat: PRECISE_ORIGIN.lat,
      lng: PRECISE_ORIGIN.lng,
      placeLabel: '网咖',
      note: '开黑两把',
      need: 1,
      ttlMinutes: 60,
    })
    const resp = await buddy.api.respond(buddy.visitor.id, s1.id)
    const room = await owner.api.accept(owner.visitor.id, resp.id)
    await owner.api.sendMeetMessage(owner.visitor.id, room.id, '上号')
    await buddy.api.sendMeetMessage(buddy.visitor.id, room.id, '来了')

    // 单方点意愿：对方视角 isBuddy=false, myWish=false，不泄露
    const wish1 = await owner.api.wishBuddy(owner.visitor.id, room.id)
    expect(wish1).toEqual({ wished: true, isBuddy: false })
    const peerView = await buddy.api.getMeetRoomById(buddy.visitor.id, room.id)
    expect(peerView?.met).toBe(true)
    expect(peerView?.myWish).toBe(false)
    expect(peerView?.isBuddy).toBe(false)

    // 双方点完即成搭子
    const wish2 = await buddy.api.wishBuddy(buddy.visitor.id, room.id)
    expect(wish2).toEqual({ wished: true, isBuddy: true })
    expect((await owner.api.listBuddies(owner.visitor.id)).map((b) => b.peer.id)).toEqual([buddy.visitor.id])

    // 搭子发新信号在附近列表优先排序
    const strangerSig = await viewer.api.emitSignal(viewer.visitor.id, {
      slice: 'meal',
      lat: PRECISE_ORIGIN.lat,
      lng: PRECISE_ORIGIN.lng,
      placeLabel: '近处面馆',
      note: '陌生人信号',
      need: 1,
      ttlMinutes: 60,
    })
    env.advance(1000)
    const buddySig = await owner.api.emitSignal(owner.visitor.id, {
      slice: 'meal',
      lat: PRECISE_ORIGIN.lat,
      lng: PRECISE_ORIGIN.lng,
      placeLabel: '搭子面馆',
      note: '搭子信号',
      need: 1,
      ttlMinutes: 60,
    })
    const nearbyForBuddy = await buddy.api.getNearbySignals(buddy.visitor.id, {
      slice: 'meal',
      origin: PRECISE_ORIGIN,
      radiusMeters: 500,
    })
    expect(nearbyForBuddy.map((s) => s.id)).toEqual([buddySig.id, strangerSig.id])
    expect(nearbyForBuddy[0]!.initiatorIsBuddy).toBe(true)

    // 3 人举报自动 removed
    await buddy.api.report(buddy.visitor.id, { targetType: 'signal', targetId: strangerSig.id, reason: '广告' })
    await rep1.api.report(rep1.visitor.id, { targetType: 'signal', targetId: strangerSig.id, reason: '垃圾' })
    await rep2.api.report(rep2.visitor.id, { targetType: 'signal', targetId: strangerSig.id, reason: '违规' })
    expect(await buddy.api.getSignal(buddy.visitor.id, strangerSig.id)).toBeNull()

    // 拉黑清除搭子并隐藏信号，解除拉黑恢复信号可见但不恢复搭子
    await buddy.api.block(buddy.visitor.id, owner.visitor.id)
    expect(await buddy.api.listBuddies(buddy.visitor.id)).toEqual([])
    expect(await buddy.api.getSignal(buddy.visitor.id, buddySig.id)).toBeNull()
    await buddy.api.unblock(buddy.visitor.id, owner.visitor.id)
    expect((await buddy.api.getSignal(buddy.visitor.id, buddySig.id))?.id).toBe(buddySig.id)
    expect(await buddy.api.listBuddies(buddy.visitor.id)).toEqual([])

    // searchPlaces 返回 100m 吸附内置地点
    const hits = await owner.api.searchPlaces(owner.visitor.id, '人民广场', { city: '上海' })
    expect(hits.length).toBeGreaterThan(0)
    const pSnap = snapToGrid(hits[0]!.lat, hits[0]!.lng, 100)
    expect(hits[0]!.lat).toBeCloseTo(pSnap.lat, 9)
    expect(hits[0]!.lng).toBeCloseTo(pSnap.lng, 9)
  })

  it('8. code-v1.2-1 M-2（GET /account/me 跨 visitorId 仍下发 CSRF）与 M-3（单次票据原子消费防重放）回归', async () => {
    // M-2：已登录用户查非本人 visitorId 时，GET /api/account/me 返回 null 但仍下发 X-GS-CSRF-Token
    const client = env.createClient()
    const api = client.api()
    const guest = await api.ensureVisitor({ ageConfirmedAt: env.isoNow() })
    await api.sendAuthCode({ visitorId: guest.id, provider: 'email', identifier: 'm2m3@example.com', purpose: 'upgrade' })
    const upgCode = env.lastOtpFor('m2m3@example.com', 'upgrade').code
    const acc = await api.upgradeGuestAccount(guest.id, {
      provider: 'email',
      identifier: 'm2m3@example.com',
      code: upgCode,
      nickname: 'M2M3用户',
    })

    const rawRes = await client.fetch(`/api/account/me?visitorId=00000000-0000-4000-8000-000000000099`, {
      method: 'GET',
      credentials: 'include',
    })
    expect(rawRes.status).toBe(200)
    expect(await rawRes.json()).toBeNull()
    expect(rawRes.headers.get('x-gs-csrf-token')).toBeTruthy()

    // M-3：设置密码后发起密码登录，并发重放同一个 loginTicket，仅 1 次成功、另 1 次 401
    await api.sendAuthCode({
      visitorId: acc.id,
      provider: 'email',
      identifier: 'm2m3@example.com',
      purpose: 'set_password',
    })
    const setPwCode = env.lastOtpFor('m2m3@example.com', 'set_password').code
    await api.setPassword(acc.id, {
      identityId: acc.identities[0]!.id,
      code: setPwCode,
      password: 'StrongPassword9!',
    })

    const client2: TestHttpClient = env.createClient()
    const api2 = client2.api()
    const start = await api2.startPasswordLogin({ sliceId: acc.sliceId!, password: 'StrongPassword9!' })
    await api2.sendAuthCode({
      provider: 'email',
      identityId: start.identities[0]!.id,
      purpose: 'password_login',
      loginTicket: start.loginTicket,
    })
    const pwOtp = env.lastOtpFor('m2m3@example.com', 'password_login').code

    // 一次登录消费掉票据后，并发第二次直接拒绝；再测试同票据先通过验证码后仅消费一次
    const [p1, p2] = await Promise.allSettled([
      api2.completePasswordLogin({
        loginTicket: start.loginTicket,
        identityId: start.identities[0]!.id,
        code: pwOtp,
      }),
      api2.completePasswordLogin({
        loginTicket: start.loginTicket,
        identityId: start.identities[0]!.id,
        code: pwOtp,
      }),
    ])
    const okCount = [p1, p2].filter((r) => r.status === 'fulfilled').length
    const failCount = [p1, p2].filter((r) => r.status === 'rejected').length
    expect(okCount).toBe(1)
    expect(failCount).toBe(1)
  })

  it('9. H-1（block→替补→unblock 防超员）与 H-2（并发互点 wishBuddy 不丢搭子、block vs removeBuddy 零死锁）回归', async () => {
    const owner = await createVisitorClient(env, '房主H')
    const p1 = await createVisitorClient(env, '成员1H')
    const p2 = await createVisitorClient(env, '替补2H')

    // H-1：need=1 同意 p1 → 拉黑 p1 → 同意 p2 满员 → 解除拉黑 p1 → remaining 保持 0 且不能重同意 p1
    const sig = await owner.api.emitSignal(owner.visitor.id, {
      slice: 'coffee',
      lat: PRECISE_ORIGIN.lat,
      lng: PRECISE_ORIGIN.lng,
      placeLabel: '转角咖啡',
      note: 'H1回归',
      need: 1,
      ttlMinutes: 60,
    })
    const resp1 = await p1.api.respond(p1.visitor.id, sig.id)
    await owner.api.accept(owner.visitor.id, resp1.id)
    await owner.api.block(owner.visitor.id, p1.visitor.id)
    expect((await owner.api.getSignal(owner.visitor.id, sig.id))?.remaining).toBe(1)

    const resp2 = await p2.api.respond(p2.visitor.id, sig.id)
    await owner.api.accept(owner.visitor.id, resp2.id)
    expect((await owner.api.getSignal(owner.visitor.id, sig.id))?.remaining).toBe(0)

    await owner.api.unblock(owner.visitor.id, p1.visitor.id)
    expect((await owner.api.getSignal(owner.visitor.id, sig.id))?.remaining).toBe(0)
    expect((await p1.api.getSignal(p1.visitor.id, sig.id))?.myResponse).toBeNull()
    const reAcceptErr = await catchDataError(owner.api.accept(owner.visitor.id, resp1.id))
    expect(reAcceptErr.code).toBe('conflict')

    // H-2a：并发互点 wishBuddy 不丢失搭子配对
    const sigBuddy = await owner.api.emitSignal(owner.visitor.id, {
      slice: 'meal',
      lat: PRECISE_ORIGIN.lat,
      lng: PRECISE_ORIGIN.lng,
      placeLabel: '面馆H2',
      note: 'H2并发互点',
      need: 1,
      ttlMinutes: 60,
    })
    const rb = await p1.api.respond(p1.visitor.id, sigBuddy.id)
    const roomB = await owner.api.accept(owner.visitor.id, rb.id)
    await owner.api.sendMeetMessage(owner.visitor.id, roomB.id, '到了')
    await p1.api.sendMeetMessage(p1.visitor.id, roomB.id, '我也到了')

    const [w1, w2] = await Promise.all([
      owner.api.wishBuddy(owner.visitor.id, roomB.id),
      p1.api.wishBuddy(p1.visitor.id, roomB.id),
    ])
    expect(w1.isBuddy || w2.isBuddy).toBe(true)
    expect((await owner.api.listBuddies(owner.visitor.id)).map((b) => b.peer.id)).toEqual([p1.visitor.id])

    // H-2b：并发 block(owner, p1) 与 removeBuddy(p1, owner) 零死锁且终态一致
    await expect(
      Promise.all([
        owner.api.block(owner.visitor.id, p1.visitor.id),
        p1.api.removeBuddy(p1.visitor.id, owner.visitor.id),
      ]),
    ).resolves.toBeDefined()
    expect(await owner.api.listBuddies(owner.visitor.id)).toEqual([])
  })
})
