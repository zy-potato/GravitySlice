/**
 * V-AgentReviewer Stage 2 Step 4 真 PostgreSQL 16 宿主端口与云审分工集成测试：
 * 1. ReadonlyToolPort（gs_agent_ro 独立只读池 + idleInTransactionSessionTimeoutMs: 0 + 事务内 SET LOCAL 盐）
 *    覆盖全部 8 个只读工具、私域拒绝、脱敏边界与 AbortSignal 中止；
 * 2. AuditHost.loadTarget / targetStatus / authorSignals（仅公域、零坐标、superseded / expired / deleted）；
 * 3. AuditHost.breakerAndHide 事务原子性（fencing 回滚、评论计数同步）、并发 advisory lock 严格守住 N=5、
 *    10% 占比熔断与人工 reset 后恢复；
 * 4. AuditHost.createProposal 幂等建卡（含死信升 high）与 AbortSignal 触发必抛错（含阻塞 SQL 协议级取消）；
 * 5. AuditHost.execute 人工裁决（confirm / dismiss、superseded / deleted、canUnhide 双通道互防误放行）；
 * 6. BriefHost / AskHost 同 kind 多提案共存（Step2 M-4 slot）与按 approve 选择性执行（announcement / collection / ops_ticket）；
 * 7. 云审只审图片、文本交 Agent 分工（moderateText 零云审调用、硬敏感词永不跳过、agentCovering() 心跳与含 auto_hidden 的 lag 门控）；
 * 8. GraphRuntime + PgRunStore + 真实 AuditHost 端到端 enforce 自动隐藏 → 高优提案 → resume dismiss → 恢复可见闭环。
 */
import crypto from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  auditGraph,
  auditRunId,
  GraphRuntime,
  initialAuditState,
  type AuditState,
  type BriefState,
  type AskState,
  type ReviewTarget,
} from 'aegis-reviewer'

import {
  AGENT_BREAKER_MAX_HIDES,
  createAuditHost,
} from '../../server/src/agent/auditHost'
import { createAskHost, createBriefHost } from '../../server/src/agent/briefAskHost'
import { canUnhideTarget } from '../../server/src/agent/canUnhide'
import {
  agentEnabledSinceKey,
  agentHeartbeatKey,
  createAgentCoveringChecker,
} from '../../server/src/agent/covering'
import { computeAuthorRef } from '../../server/src/agent/pgAbort'
import { PgRunStore, type PgTx } from '../../server/src/agent/pgRunStore'
import {
  createAgentReadonlyPool,
  createReadonlyToolPort,
} from '../../server/src/agent/readonlyTools'
import { createModerationService } from '../../server/src/moderation'
import { createAdminService } from '../../server/src/services/admin.service'
import { createFunnelService } from '../../server/src/services/funnel.service'
import { createMetricsService } from '../../server/src/services/metrics.service'
import { createOpsService } from '../../server/src/services/ops.service'
import { createTrendingService } from '../../server/src/services/trending.service'
import { createS3Storage } from '../../server/src/storage/s3'
import {
  createTestServer,
  TEST_DATABASE_URL,
  type TestPool,
  type TestServerContext,
} from './helpers'

const TEST_SALT = 'gs-agent-step4-host-test-salt-do-not-use-prod'

type AnyPool = TestPool | ReturnType<typeof createAgentReadonlyPool>

function buildRoleUrl(baseUrl: string, role: string, password: string): string {
  const u = new URL(baseUrl)
  u.username = role
  u.password = password
  return u.toString()
}

async function seedUser(
  pool: AnyPool,
  options: { createdAtIso?: string; isDemo?: boolean; sliceId?: string } = {},
): Promise<string> {
  const id = crypto.randomUUID()
  const ts = options.createdAtIso ?? new Date().toISOString()
  const sliceId = options.sliceId ?? `GS${Math.floor(10000000 + Math.random() * 89999999)}`
  await pool.query(
    `INSERT INTO users (id, is_registered, status, slice_id, name, avatar_seed, is_demo, created_at, updated_at)
     VALUES ($1::uuid, true, 'active', $2, '测试用户', 'seed01', $3, $4::timestamptz, $4::timestamptz)`,
    [id, sliceId, options.isDemo ?? false, ts],
  )
  return id
}

async function seedPost(
  pool: AnyPool,
  authorId: string,
  options: {
    title?: string | null
    text?: string
    tags?: string[]
    editCount?: number
    autoHidden?: boolean
    isDemo?: boolean
    createdAtIso?: string
    editedAtIso?: string | null
  } = {},
): Promise<string> {
  const id = crypto.randomUUID()
  const ts = options.createdAtIso ?? new Date().toISOString()
  await pool.query(
    `INSERT INTO posts (
       id, author_id, title, text, aspect, slice, category,
       edit_count, edited_at, auto_hidden, is_demo, created_at
     ) VALUES (
       $1::uuid, $2::uuid, $3, $4, '1:1', 'coffee', 'share',
       $5, $6::timestamptz, $7, $8, $9::timestamptz
     )`,
    [
      id,
      authorId,
      options.title === undefined ? '咖啡打卡' : options.title,
      options.text ?? '周末一起喝手冲咖啡',
      options.editCount ?? 0,
      options.editedAtIso ?? null,
      options.autoHidden ?? false,
      options.isDemo ?? false,
      ts,
    ],
  )
  if (options.tags && options.tags.length > 0) {
    for (let i = 0; i < options.tags.length; i += 1) {
      await pool.query(
        `INSERT INTO post_tags (post_id, tag, position) VALUES ($1::uuid, $2, $3)`,
        [id, options.tags[i]!, i],
      )
    }
  }
  return id
}

async function seedComment(
  pool: AnyPool,
  postId: string,
  authorId: string,
  options: { text?: string; autoHidden?: boolean; createdAtIso?: string } = {},
): Promise<string> {
  const id = crypto.randomUUID()
  const ts = options.createdAtIso ?? new Date().toISOString()
  await pool.query(
    `INSERT INTO post_comments (id, post_id, author_id, text, auto_hidden, created_at)
     VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6::timestamptz)`,
    [id, postId, authorId, options.text ?? '算我一个！', options.autoHidden ?? false, ts],
  )
  await pool.query(
    `UPDATE posts
        SET comment_count = (SELECT COUNT(*)::int FROM post_comments WHERE post_id = $1::uuid AND auto_hidden = false)
      WHERE id = $1::uuid`,
    [postId],
  )
  return id
}

async function seedSignal(
  pool: AnyPool,
  visitorId: string,
  options: {
    note?: string
    placeLabel?: string
    status?: 'active' | 'expired' | 'removed' | 'collapsed'
    isDemo?: boolean
    createdAtIso?: string
    expiresAtIso?: string
  } = {},
): Promise<string> {
  const id = crypto.randomUUID()
  const nowMs = Date.now()
  const created = options.createdAtIso ?? new Date(nowMs).toISOString()
  const expires = options.expiresAtIso ?? new Date(nowMs + 3600_000).toISOString()
  await pool.query(
    `INSERT INTO signals (
       id, visitor_id, slice, lat_grid, lng_grid, geom,
       place_label, note, need, ttl_minutes, status, is_demo,
       extended_count, expires_at, created_at
     ) VALUES (
       $1::uuid, $2::uuid, 'coffee', 31.2304, 121.4737,
       ST_SetSRID(ST_MakePoint(121.4737, 31.2304), 4326)::geography,
       $3, $4, 2, 60, $5, $6, 0, $7::timestamptz, $8::timestamptz
     )`,
    [
      id,
      visitorId,
      options.placeLabel ?? '静安寺附近',
      options.note ?? '下楼喝杯美式',
      options.status ?? 'active',
      options.isDemo ?? false,
      expires,
      created,
    ],
  )
  return id
}

async function createQueuedAuditRun(store: PgRunStore, target: ReviewTarget): Promise<{ runId: string; state: AuditState }> {
  const runId = auditRunId(target)
  const state = initialAuditState(runId, target, { jev: 'test-l1', l2: 'test-l2' })
  await store.create({
    id: runId,
    graph: 'audit',
    graphVersion: 'audit-1',
    startNode: 'sanitize',
    state,
  })
  return { runId, state }
}

describe('V-AgentReviewer Stage 2 Step 4: ReadonlyToolPort, AuditHost, BriefHost, AskHost & Moderation Split', () => {
  let env: TestServerContext
  let roPool: ReturnType<typeof createAgentReadonlyPool>
  let prevRolPassword: string | null = null

  beforeAll(async () => {
    env = await createTestServer({ withOtpObserver: true })
    // 保存并在 afterAll 原样恢复集群级 gs_agent_ro 密码，不破坏本机开发库配置
    const prev = await env.pool.query<{ rolpassword: string | null }>(
      `SELECT rolpassword FROM pg_authid WHERE rolname = 'gs_agent_ro'`,
    )
    prevRolPassword = prev.rows[0]?.rolpassword ?? null
    const tempPass = `ro_s4_${crypto.randomBytes(16).toString('hex')}`
    await env.pool.query(`ALTER ROLE gs_agent_ro WITH PASSWORD '${tempPass}'`)
    roPool = createAgentReadonlyPool(buildRoleUrl(TEST_DATABASE_URL, 'gs_agent_ro', tempPass), { max: 4 })
  })

  afterAll(async () => {
    await roPool?.end()
    if (env?.pool) {
      if (prevRolPassword === null) {
        await env.pool.query(`ALTER ROLE gs_agent_ro WITH PASSWORD NULL`)
      } else {
        await env.pool.query(
          `ALTER ROLE gs_agent_ro WITH ENCRYPTED PASSWORD '${prevRolPassword.replace(/'/g, "''")}'`,
        )
      }
    }
    await env?.close()
  })

  beforeEach(async () => {
    await env.resetState()
    await env.redis.del(
      agentHeartbeatKey(env.config.agentStreamPrefix),
      agentEnabledSinceKey(env.config.agentStreamPrefix),
    )
  })

  function makeConfig(overrides: Partial<typeof env.config> = {}) {
    return {
      ...env.config,
      agentAuthorSalt: TEST_SALT,
      ...overrides,
    }
  }

  function makeTools(configOverrides: Partial<typeof env.config> = {}) {
    const cfg = makeConfig(configOverrides)
    const opsService = createOpsService({ pool: env.pool, redis: env.redis, config: cfg, now: env.now })
    const metricsService = createMetricsService({ pool: env.pool, redis: env.redis, now: env.now, opsService })
    const funnelService = createFunnelService({ pool: env.pool, now: env.now })
    const trendingService = createTrendingService({ pool: env.pool, redis: env.redis, now: env.now })
    const s3 = createS3Storage(cfg)
    const adminService = createAdminService({ pool: env.pool, redis: env.redis, config: cfg, now: env.now, s3 })
    return createReadonlyToolPort({
      pool: env.pool,
      roPool,
      redis: env.redis,
      config: cfg,
      now: env.now,
      metricsService,
      funnelService,
      trendingService,
      opsService,
      adminService,
    })
  }

  it('ReadonlyToolPort: gs_agent_ro 尊重角色级护栏，8 个只读工具脱敏且拦截私域与中止信号', async () => {
    // 1. 验证 createAgentReadonlyPool 显式传 idleInTransactionSessionTimeoutMs: 0，完全尊重 0014_agent.sql 角色级设置
    const roleSettings = await roPool.query<{ u: string; ro: string; st: string; idle: string; lock: string }>(
      `SELECT current_user AS u,
              current_setting('transaction_read_only') AS ro,
              current_setting('statement_timeout') AS st,
              current_setting('idle_in_transaction_session_timeout') AS idle,
              current_setting('lock_timeout') AS lock`,
    )
    expect(roleSettings.rows[0]).toEqual({
      u: 'gs_agent_ro',
      ro: 'on',
      st: '15s',
      idle: '30s',
      lock: '2s',
    })

    // 2. 造公域数据 + 演示数据 + 举报 + 漏斗 + 热度互动
    const nowIso = env.isoNow()
    const authorId = await seedUser(env.pool, {
      createdAtIso: new Date(env.now() - 10 * 24 * 3600_000).toISOString(),
    })
    const reporterId = await seedUser(env.pool)
    const demoAuthorId = await seedUser(env.pool, { isDemo: true })

    const postId = await seedPost(env.pool, authorId, {
      title: '徐汇手冲地图',
      text: '推荐三家安静的社区咖啡馆',
      tags: ['咖啡', '徐汇'],
      createdAtIso: nowIso,
    })
    await seedPost(env.pool, demoAuthorId, { title: '演示帖', text: '不应被抽样', isDemo: true, createdAtIso: nowIso })
    const sigId = await seedSignal(env.pool, authorId, {
      note: '晚上八点打球',
      placeLabel: '世纪公园',
      createdAtIso: nowIso,
      expiresAtIso: new Date(env.now() + 3600_000).toISOString(),
    })

    // 举报记录（actioned 计入 upheld_reports_30d）
    await env.pool.query(
      `INSERT INTO reports (id, reporter_id, target_type, target_id, reason, status, created_at, handled_at)
       VALUES ($1::uuid, $2::uuid, 'post', $3::uuid, 'spam', 'actioned', $4::timestamptz, $4::timestamptz)`,
      [crypto.randomUUID(), reporterId, postId, nowIso],
    )
    // 热度点赞
    await env.pool.query(
      `INSERT INTO post_marks (post_id, user_id, kind, created_at)
       VALUES ($1::uuid, $2::uuid, 'liked', $3::timestamptz)`,
      [postId, reporterId, nowIso],
    )
    // 漏斗数据
    await env.pool.query(
      `INSERT INTO rec_funnel_daily (day, slice, category, recall_source, personalize_enabled, exposures, clicks, interacts, converts, meetups, updated_at)
       VALUES ($1::date, 'coffee', 'none', 'direct', true, 100, 20, 10, 5, 2, $2::timestamptz)`,
      [nowIso.slice(0, 10), nowIso],
    )

    const tools = makeTools({ agentAuditMode: 'propose' })
    const ac = new AbortController()
    const expectedRef = computeAuthorRef(TEST_SALT, authorId)

    // sample_public_content (post)
    const sampledPosts = (await tools.sample_public_content(
      { kind: 'post', since: new Date(env.now() - 3600_000).toISOString(), limit: 10 },
      ac.signal,
    )) as { kind: string; count: number; items: Array<Record<string, unknown>> }
    expect(sampledPosts.kind).toBe('post')
    expect(sampledPosts.count).toBe(1)
    expect(sampledPosts.items[0]!.id).toBe(postId)
    expect(sampledPosts.items[0]!.authorRef).toBe(expectedRef)
    expect(sampledPosts.items[0]).not.toHaveProperty('authorId')
    expect(sampledPosts.items[0]).not.toHaveProperty('author_id')

    // sample_public_content (signal) — 零坐标列、零 visitor_id
    const sampledSignals = (await tools.sample_public_content(
      { kind: 'signal', since: new Date(env.now() - 3600_000).toISOString(), limit: 10 },
      ac.signal,
    )) as { kind: string; count: number; items: Array<Record<string, unknown>> }
    expect(sampledSignals.count).toBe(1)
    expect(sampledSignals.items[0]!.id).toBe(sigId)
    expect(sampledSignals.items[0]!.authorRef).toBe(expectedRef)
    expect(sampledSignals.items[0]).not.toHaveProperty('lat_grid')
    expect(sampledSignals.items[0]).not.toHaveProperty('lng_grid')
    expect(sampledSignals.items[0]).not.toHaveProperty('geom')
    expect(sampledSignals.items[0]).not.toHaveProperty('visitor_id')

    // get_report_target（公域正常、私域拒绝）
    const reportTarget = (await tools.get_report_target({ targetType: 'post', targetId: postId }, ac.signal)) as {
      found: boolean
      authorRef: string
      reportCount: number
      reports: Array<Record<string, unknown>>
    }
    expect(reportTarget.found).toBe(true)
    expect(reportTarget.authorRef).toBe(expectedRef)
    expect(reportTarget.reportCount).toBe(1)
    expect(reportTarget.reports[0]).not.toHaveProperty('reporter_id')

    await expect(
      tools.get_report_target({ targetType: 'dm_message' as never, targetId: postId }, ac.signal),
    ).rejects.toThrow('AGENT_PRIVATE_SCOPE')

    // get_author_compliance
    const compliance = (await tools.get_author_compliance({ authorRef: expectedRef }, ac.signal)) as {
      found: boolean
      accountAgeDays: number
      accountAgeHours: number
      upheldReports30d: number
      rejectedContent30d: number
    }
    expect(compliance.found).toBe(true)
    expect(compliance.accountAgeDays).toBeGreaterThanOrEqual(9)
    expect(compliance.upheldReports30d).toBe(1)
    expect(compliance.rejectedContent30d).toBe(0)

    // get_overview / get_funnel / get_trending / get_ops_health / get_queue_stats
    const overview = (await tools.get_overview({ days: 7 }, ac.signal)) as { days: number; cards: Record<string, unknown> }
    expect(overview.days).toBe(7)
    expect(overview.cards).toBeDefined()

    const funnel = (await tools.get_funnel({ days: 7, slice: 'coffee' }, ac.signal)) as {
      days: number
      slice: string
      totals: { exposures: number; ctr: number }
    }
    expect(funnel.days).toBe(7)
    expect(funnel.slice).toBe('coffee')
    expect(funnel.totals.exposures).toBe(100)
    expect(funnel.totals.ctr).toBe(0.2)

    const trending = (await tools.get_trending({ limit: 5 }, ac.signal)) as {
      items: Array<{ id: string; heat: number }>
    }
    expect(trending.items.some((p) => p.id === postId && p.heat > 0)).toBe(true)

    const opsHealth = (await tools.get_ops_health({}, ac.signal)) as {
      ok: boolean
      agent: { mode: string; covering: boolean; breakerState: string }
    }
    expect(opsHealth.ok).toBe(true)
    expect(opsHealth.agent.mode).toBe('propose')
    expect(opsHealth.agent.breakerState).toBe('closed')

    const queueStats = (await tools.get_queue_stats({}, ac.signal)) as {
      openReports: number
      pendingModerationTasks: number
      pendingAgentProposals: number
    }
    expect(queueStats.openReports).toBe(0)
    expect(queueStats.pendingAgentProposals).toBe(0)

    // 空盐 fail-closed
    const badSaltTools = makeTools({ agentAuthorSalt: '   ' })
    await expect(
      badSaltTools.sample_public_content({ kind: 'post', since: nowIso, limit: 5 }, ac.signal),
    ).rejects.toThrow('GS_AGENT_AUTHOR_SALT')

    // 已中止信号立抛错
    const aborted = new AbortController()
    aborted.abort(new Error('cancelled-by-test'))
    await expect(
      tools.sample_public_content({ kind: 'post', since: nowIso, limit: 5 }, aborted.signal),
    ).rejects.toThrow('cancelled-by-test')
  })

  it('AuditHost.loadTarget / targetStatus / authorSignals：仅公域、准确识别 superseded / expired / deleted', async () => {
    const host = createAuditHost({ roPool, config: makeConfig(), now: env.now })
    const ac = new AbortController()
    const authorId = await seedUser(env.pool, {
      createdAtIso: new Date(env.now() - 48 * 3600_000).toISOString(),
    })
    const postId = await seedPost(env.pool, authorId, {
      title: '夜跑',
      text: '世纪公园 5km',
      tags: ['跑步'],
      editCount: 1,
    })
    const commentId = await seedComment(env.pool, postId, authorId, { text: '我也来' })
    const secondAuthorId = await seedUser(env.pool)
    const expiredSigId = await seedSignal(env.pool, authorId, {
      note: '已过期信号',
      expiresAtIso: new Date(env.now() - 60_000).toISOString(),
    })
    const activeSigId = await seedSignal(env.pool, secondAuthorId, {
      note: '喝咖啡',
      placeLabel: '静安寺',
      expiresAtIso: new Date(env.now() + 600_000).toISOString(),
    })

    // 帖子 v1 正常读取，v0 被识别为 superseded
    const okPost = await host.loadTarget({ type: 'post', id: postId, contentVersion: 1 }, ac.signal)
    expect(okPost).toEqual({
      status: 'ok',
      text: '夜跑\n世纪公园 5km\n#跑步',
      authorRef: computeAuthorRef(TEST_SALT, authorId),
    })
    expect(await host.loadTarget({ type: 'post', id: postId, contentVersion: 0 }, ac.signal)).toEqual({
      status: 'superseded',
    })
    expect(await host.targetStatus({ type: 'post', id: postId, contentVersion: 0 }, ac.signal)).toBe('superseded')
    expect(await host.targetStatus({ type: 'post', id: postId, contentVersion: 1 }, ac.signal)).toBe('live')

    // 评论正常读取；信号区分 active 与 expired
    const okComment = await host.loadTarget({ type: 'comment', id: commentId, contentVersion: 0 }, ac.signal)
    expect(okComment.status).toBe('ok')
    expect(await host.loadTarget({ type: 'signal', id: expiredSigId, contentVersion: 0 }, ac.signal)).toEqual({
      status: 'expired',
    })
    expect(await host.targetStatus({ type: 'signal', id: expiredSigId, contentVersion: 0 }, ac.signal)).toBe('expired')
    const okSig = await host.loadTarget({ type: 'signal', id: activeSigId, contentVersion: 0 }, ac.signal)
    expect(okSig).toEqual({
      status: 'ok',
      text: '喝咖啡\n静安寺',
      authorRef: computeAuthorRef(TEST_SALT, secondAuthorId),
    })

    // 不存在 / 非法 UUID → deleted；私域拒绝
    expect(await host.loadTarget({ type: 'post', id: crypto.randomUUID(), contentVersion: 0 }, ac.signal)).toEqual({
      status: 'deleted',
    })
    await expect(
      host.loadTarget({ type: 'dm_message' as never, id: postId, contentVersion: 0 }, ac.signal),
    ).rejects.toThrow('AGENT_PRIVATE_SCOPE')

    // authorSignals
    const sig = await host.authorSignals(computeAuthorRef(TEST_SALT, authorId), ac.signal)
    expect(sig).not.toBeNull()
    expect(sig!.accountAgeHours).toBeGreaterThanOrEqual(47)
    expect(sig!.upheldReports30d).toBe(0)
    expect(await host.authorSignals(undefined, ac.signal)).toBeNull()
  })

  it('AuditHost.breakerAndHide：fencing 原子回滚、并发 advisory lock 守住 N=5 与 10% 占比熔断及手动 reset', async () => {
    const store = new PgRunStore(env.pool)
    const host = createAuditHost({ roPool, config: makeConfig(), now: env.now })
    const ac = new AbortController()
    const authorId = await seedUser(env.pool)

    // 1. fencing 失败时 auto_hidden 与 hide 事件整体回滚
    const rollbackPostId = await seedPost(env.pool, authorId, { createdAtIso: env.isoNow() })
    const rbRun = await createQueuedAuditRun(store, { type: 'post', id: rollbackPostId, contentVersion: 0 })
    const claimedRb = await store.claim<AuditState>(rbRun.runId, 'w#1', 60_000)
    expect(claimedRb).not.toBeNull()
    // 故意用过期 worker fence 调用 commit，确保副作用随事务一起回滚
    const badCommit = await store.commit(
      { runId: rbRun.runId, worker: 'wrong-worker', expectedSeq: 0, leaseMs: 60_000 },
      async (tx) => {
        const res = await host.breakerAndHide(rbRun.state, tx, ac.signal)
        return {
          result: res,
          checkpoint: {
            node: 'proposal',
            status: 'running',
            state: { ...rbRun.state, ...res },
            step: { node: 'breaker', ms: 5, update: res },
          },
        }
      },
    )
    expect(badCommit.ok).toBe(false)
    const rbPost = await env.pool.query<{ auto_hidden: boolean }>(`SELECT auto_hidden FROM posts WHERE id = $1`, [
      rollbackPostId,
    ])
    expect(rbPost.rows[0]!.auto_hidden).toBe(false)
    const rbEvents = await env.pool.query(`SELECT * FROM agent_breaker_events WHERE run_id = $1`, [rbRun.runId])
    expect(rbEvents.rowCount).toBe(0)

    // 2. 并发 7 路 breakerAndHide：受 pg_advisory_xact_lock 串行保护，严格只有 N=5 成功隐藏，其余 2 路熔断
    const postIds = await Promise.all(
      Array.from({ length: 7 }, () => seedPost(env.pool, authorId, { createdAtIso: env.isoNow() })),
    )
    const runs = await Promise.all(
      postIds.map((id) => createQueuedAuditRun(store, { type: 'post', id, contentVersion: 0 })),
    )
    const claimedRuns = await Promise.all(runs.map((r, i) => store.claim<AuditState>(r.runId, `w#${i}`, 60_000)))

    const outcomes = await Promise.all(
      runs.map((r, i) =>
        store.commit(
          { runId: r.runId, worker: `w#${i}`, expectedSeq: claimedRuns[i]!.stepCount, leaseMs: 60_000 },
          async (tx) => {
            const res = await host.breakerAndHide(r.state, tx, ac.signal)
            return {
              result: res,
              checkpoint: {
                node: 'proposal',
                status: 'running',
                state: { ...r.state, ...res },
                step: { node: 'breaker', ms: 5, update: res },
              },
            }
          },
        ),
      ),
    )

    const passed = outcomes.filter((o) => o.ok && o.result.breaker === 'pass' && o.result.hidden)
    const tripped = outcomes.filter((o) => o.ok && o.result.breaker === 'tripped' && !o.result.hidden)
    expect(passed).toHaveLength(AGENT_BREAKER_MAX_HIDES)
    expect(tripped).toHaveLength(2)

    const hiddenCount = await env.pool.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM posts WHERE id = ANY($1::uuid[]) AND auto_hidden = true`,
      [postIds],
    )
    expect(hiddenCount.rows[0]!.cnt).toBe(AGENT_BREAKER_MAX_HIDES)

    // 2.5 评论 breakerAndHide：同步刷新 posts.comment_count，且 fencing 失败时评论与计数整体回滚
    const comPostId = await seedPost(env.pool, authorId, { createdAtIso: env.isoNow() })
    const comId = await seedComment(env.pool, comPostId, authorId, { text: '评论隐藏测试', createdAtIso: env.isoNow() })
    expect((await env.pool.query<{ comment_count: number }>(`SELECT comment_count FROM posts WHERE id = $1`, [comPostId])).rows[0]!.comment_count).toBe(1)
    const comRun = await createQueuedAuditRun(store, { type: 'comment', id: comId, contentVersion: 0 })
    await store.claim<AuditState>(comRun.runId, 'w#com-rb', 60_000)
    const comBad = await store.commit(
      { runId: comRun.runId, worker: 'wrong-com-worker', expectedSeq: 0, leaseMs: 60_000 },
      async (tx) => {
        const res = await host.breakerAndHide(comRun.state, tx, ac.signal)
        return { result: res, checkpoint: { node: 'proposal', status: 'running', state: comRun.state, step: { node: 'breaker', ms: 1, update: res } } }
      },
    )
    expect(comBad.ok).toBe(false)
    expect((await env.pool.query<{ comment_count: number }>(`SELECT comment_count FROM posts WHERE id = $1`, [comPostId])).rows[0]!.comment_count).toBe(1)

    // 3. 熔断后在 10 分钟窗口内立即人工 reset（M-1 回归）：reset 之前的 5 次 hide 不再导致下一次立刻二次熔断
    await env.pool.query(
      `INSERT INTO agent_breaker_events (id, kind, run_id, actor, created_at)
       VALUES ($1::uuid, 'reset', NULL, 'admin-ops', $2::timestamptz)`,
      [crypto.randomUUID(), new Date(env.now() + 1_000).toISOString()],
    )
    env.advance(2_000)
    const comOk = await store.commit(
      { runId: comRun.runId, worker: 'w#com-rb', expectedSeq: 0, leaseMs: 60_000 },
      async (tx) => {
        const res = await host.breakerAndHide(comRun.state, tx, ac.signal)
        return { result: res, checkpoint: { node: 'proposal', status: 'running', state: comRun.state, step: { node: 'breaker', ms: 1, update: res } } }
      },
    )
    expect(comOk.ok && comOk.result).toEqual({ breaker: 'pass', hidden: true })
    expect((await env.pool.query<{ comment_count: number }>(`SELECT comment_count FROM posts WHERE id = $1`, [comPostId])).rows[0]!.comment_count).toBe(0)

    // 4. 再触发一次熔断并验证跨过 10 分钟窗口仍不会自动恢复，必须再次人工 reset
    await env.pool.query(
      `INSERT INTO agent_breaker_events (id, kind, run_id, actor, created_at)
       VALUES ($1::uuid, 'trip', 'manual-trip-check', 'agent', $2::timestamptz)`,
      [crypto.randomUUID(), env.isoNow()],
    )
    env.advance(11 * 60_000)
    const afterWindowPost = await seedPost(env.pool, authorId, { createdAtIso: env.isoNow() })
    const awRun = await createQueuedAuditRun(store, { type: 'post', id: afterWindowPost, contentVersion: 0 })
    await store.claim<AuditState>(awRun.runId, 'w#aw', 60_000)
    const stillTripped = await store.commit(
      { runId: awRun.runId, worker: 'w#aw', expectedSeq: 0, leaseMs: 60_000 },
      async (tx) => {
        const res = await host.breakerAndHide(awRun.state, tx, ac.signal)
        return {
          result: res,
          checkpoint: { node: 'proposal', status: 'running', state: awRun.state, step: { node: 'breaker', ms: 1, update: res } },
        }
      },
    )
    expect(stillTripped.ok && stillTripped.result).toEqual({ breaker: 'tripped', hidden: false })

    // 人工 reset 后，验证占比上限 X = 10%（含上方 afterWindowPost 共 20 条发布，前 2 条隐藏放行，第 3 条隐藏触发熔断）
    await env.pool.query(
      `INSERT INTO agent_breaker_events (id, kind, run_id, actor, created_at)
       VALUES ($1::uuid, 'reset', NULL, 'admin-ops', $2::timestamptz)`,
      [crypto.randomUUID(), env.isoNow()],
    )
    const batch19 = await Promise.all(
      Array.from({ length: 19 }, () => seedPost(env.pool, authorId, { createdAtIso: env.isoNow() })),
    )
    const ratioResults: Array<{ breaker: string; hidden: boolean }> = []
    for (let i = 0; i < 3; i += 1) {
      const r = await createQueuedAuditRun(store, { type: 'post', id: batch19[i]!, contentVersion: 0 })
      await store.claim<AuditState>(r.runId, `w#r${i}`, 60_000)
      const c = await store.commit(
        { runId: r.runId, worker: `w#r${i}`, expectedSeq: 0, leaseMs: 60_000 },
        async (tx) => {
          const res = await host.breakerAndHide(r.state, tx, ac.signal)
          return {
            result: res,
            checkpoint: { node: 'proposal', status: 'running', state: r.state, step: { node: 'breaker', ms: 1, update: res } },
          }
        },
      )
      expect(c.ok).toBe(true)
      if (c.ok) ratioResults.push(c.result)
    }
    expect(ratioResults).toEqual([
      { breaker: 'pass', hidden: true },
      { breaker: 'pass', hidden: true },
      { breaker: 'tripped', hidden: false },
    ])
  })

  it('AuditHost.createProposal 幂等建卡与 AbortSignal 协议级取消（绝不返回假成功）', async () => {
    const store = new PgRunStore(env.pool)
    const host = createAuditHost({ roPool, config: makeConfig(), now: env.now })
    const authorId = await seedUser(env.pool)
    const postId = await seedPost(env.pool, authorId)
    const { runId, state } = await createQueuedAuditRun(store, { type: 'post', id: postId, contentVersion: 0 })
    await store.claim<AuditState>(runId, 'w#p', 60_000)

    // 1. 同一 runId 连续建卡两次（普通 → 死信高优）保持唯一行并返回同一 proposalId；
    // 同时验证 H-1：snapshot.text 在 UTF-16 第 199-200 位跨 Emoji 代理对时按码位安全截断，PG jsonb 不报 22P02
    const emojiText = `${'a'.repeat(199)}🔥尾随文字`
    const stateWithEmoji: AuditState = {
      ...state,
      snapshot: {
        surface: 'post',
        text: emojiText,
        redactions: { phone: 0, email: 0, id: 0, coord: 0, plate: 0 },
        invisibleChars: 0,
        truncated: false,
      },
    }
    const ac = new AbortController()
    const first = await store.commit(
      { runId, worker: 'w#p', expectedSeq: 0, leaseMs: 60_000 },
      async (tx) => {
        const p1 = await host.createProposal(stateWithEmoji, tx, { priority: 'normal' }, ac.signal)
        const p2 = await host.createProposal(stateWithEmoji, tx, { priority: 'high', deadLetter: 'max_attempts' }, ac.signal)
        return {
          result: { p1, p2 },
          checkpoint: { node: 'await_human', status: 'waiting_human', state: { ...stateWithEmoji, proposalId: p2.proposalId }, step: { node: 'proposal', ms: 1, update: {} } },
        }
      },
    )
    expect(first.ok).toBe(true)
    if (first.ok) {
      expect(first.result.p1.proposalId).toBe(first.result.p2.proposalId)
    }
    const propRows = await env.pool.query<{ priority: string; payload_json: Record<string, unknown> }>(
      `SELECT priority, payload_json FROM agent_proposals WHERE run_id = $1`,
      [runId],
    )
    expect(propRows.rowCount).toBe(1)
    expect(propRows.rows[0]!.priority).toBe('high')
    expect(propRows.rows[0]!.payload_json.deadLetter).toBe('max_attempts')
    expect(propRows.rows[0]!.payload_json.sanitizedSnippet).toBe(`${'a'.repeat(199)}🔥`)

    // 2. signal 已触发时，createProposal 必抛错、绝不返回假成功，事务整体回滚
    const postId2 = await seedPost(env.pool, authorId)
    const run2 = await createQueuedAuditRun(store, { type: 'post', id: postId2, contentVersion: 0 })
    await store.claim<AuditState>(run2.runId, 'w#ab', 60_000)
    const aborted = new AbortController()
    aborted.abort(new Error('deadline-reached'))
    await expect(
      store.commit(
        { runId: run2.runId, worker: 'w#ab', expectedSeq: 0, leaseMs: 60_000 },
        async (tx) => {
          const p = await host.createProposal(run2.state, tx, { priority: 'high', deadLetter: 'timeout' }, aborted.signal)
          return {
            result: p,
            checkpoint: { node: 'END', status: 'failed', state: run2.state, step: { node: 'dead_letter', ms: 1, update: {} } },
          }
        },
      ),
    ).rejects.toThrow('deadline-reached')
    const noProp = await env.pool.query(`SELECT 1 FROM agent_proposals WHERE run_id = $1`, [run2.runId])
    expect(noProp.rowCount).toBe(0)

    // 3. PgTx.query 传入 AbortSignal 协议级打断阻塞 SQL（pg_sleep(5) 在 80ms 内被 pg_cancel_backend 取消）
    const slowRun = await createQueuedAuditRun(store, { type: 'post', id: await seedPost(env.pool, authorId), contentVersion: 0 })
    await store.claim<AuditState>(slowRun.runId, 'w#slow', 60_000)
    const liveAbort = new AbortController()
    const started = performance.now()
    setTimeout(() => liveAbort.abort(new Error('abort-slow-tx')), 80)
    await expect(
      store.commit(
        { runId: slowRun.runId, worker: 'w#slow', expectedSeq: 0, leaseMs: 60_000 },
        async (tx) => {
          await tx.query(`SELECT pg_sleep(5)`, undefined, liveAbort.signal)
          return {
            result: 'should-not-return',
            checkpoint: { node: 'END', status: 'done', state: slowRun.state, step: { node: 'x', ms: 1, update: {} } },
          }
        },
      ),
    ).rejects.toThrow('abort-slow-tx')
    expect(performance.now() - started).toBeLessThan(2000)
  })

  it('AuditHost.execute 人工裁决边界（confirm/dismiss、superseded/deleted）与 canUnhide 双通道互防误放行', async () => {
    const store = new PgRunStore(env.pool)
    const host = createAuditHost({ roPool, config: makeConfig(), now: env.now })
    const modService = createModerationService({ pool: env.pool, config: makeConfig(), now: env.now })
    const ac = new AbortController()
    const authorId = await seedUser(env.pool)

    const runExecute = async (st: AuditState) => {
      await store.create({ id: st.runId, graph: 'audit', graphVersion: 'audit-1', startNode: 'execute', state: st })
      await store.claim<AuditState>(st.runId, 'w#exec', 60_000)
      const c = await store.commit(
        { runId: st.runId, worker: 'w#exec', expectedSeq: 0, leaseMs: 60_000 },
        async (tx) => {
          const { proposalId } = await host.createProposal(st, tx, { priority: 'high' }, ac.signal)
          await host.execute({ ...st, proposalId }, tx, ac.signal)
          return {
            result: proposalId,
            checkpoint: { node: 'END', status: 'done', state: { ...st, proposalId, executed: true }, step: { node: 'execute', ms: 1, update: { executed: true } } },
          }
        },
      )
      expect(c.ok).toBe(true)
      return c.ok ? c.result : ''
    }

    // 1. confirm + live 帖子 -> 置 auto_hidden=true、写系统通知与审计日志；随后云审 approve 同一帖子绝不误恢复（契约 §10）
    const pLive = await seedPost(env.pool, authorId, { autoHidden: false })
    const rLive = auditRunId({ type: 'post', id: pLive, contentVersion: 0 })
    const propLiveId = await runExecute({
      ...initialAuditState(rLive, { type: 'post', id: pLive, contentVersion: 0 }, { jev: 'l1', l2: 'l2' }),
      humanDecision: { decision: 'confirm', by: 'admin-1' },
    })
    expect((await env.pool.query<{ auto_hidden: boolean }>(`SELECT auto_hidden FROM posts WHERE id = $1`, [pLive])).rows[0]!.auto_hidden).toBe(true)
    expect((await env.pool.query<{ status: string }>(`SELECT status FROM agent_proposals WHERE id = $1`, [propLiveId])).rows[0]!.status).toBe('confirmed')
    expect(await canUnhideTarget(env.pool, { type: 'post', id: pLive })).toBe(false)

    // 再给同一帖子建一条云审 pending 任务并 approve：因 Agent 提案已 confirmed，绝不能恢复可见！
    const modTaskId = await modService.enqueueTask(env.pool, {
      targetType: 'post',
      targetId: pLive,
      ownerId: authorId,
      scene: 'post',
      verdict: { decision: 'review', riskLevel: 60, labels: ['ad_contact'], provider: 'local', providerRef: null },
    })
    await modService.decideTask(modTaskId, { decision: 'approve', note: '云审侧放行' })
    expect((await env.pool.query<{ auto_hidden: boolean }>(`SELECT auto_hidden FROM posts WHERE id = $1`, [pLive])).rows[0]!.auto_hidden).toBe(true)

    // 2. confirm + superseded（帖子已编辑到 v1 且可见）-> 不下架新版本！
    const pSup = await seedPost(env.pool, authorId, { editCount: 1, autoHidden: false })
    const rSup = auditRunId({ type: 'post', id: pSup, contentVersion: 0 })
    await runExecute({
      ...initialAuditState(rSup, { type: 'post', id: pSup, contentVersion: 0 }, { jev: 'l1', l2: 'l2' }),
      humanDecision: { decision: 'confirm', by: 'admin-1' },
    })
    expect((await env.pool.query<{ auto_hidden: boolean }>(`SELECT auto_hidden FROM posts WHERE id = $1`, [pSup])).rows[0]!.auto_hidden).toBe(false)

    // 3. confirm + deleted 帖子 -> 安全结束不抛错
    const deletedId = crypto.randomUUID()
    const rDel = auditRunId({ type: 'post', id: deletedId, contentVersion: 0 })
    await runExecute({
      ...initialAuditState(rDel, { type: 'post', id: deletedId, contentVersion: 0 }, { jev: 'l1', l2: 'l2' }),
      humanDecision: { decision: 'confirm', by: 'admin-1' },
    })

    // 4. dismiss + superseded（隐藏帖编辑至 v1，且 v1 已有 pending 提案）-> canUnhide 拦住不恢复！
    const pSupDis = await seedPost(env.pool, authorId, { editCount: 1, autoHidden: true })
    // 先为 v1 建一条 pending 提案
    const rV1 = auditRunId({ type: 'post', id: pSupDis, contentVersion: 1 })
    await store.create({
      id: rV1,
      graph: 'audit',
      graphVersion: 'audit-1',
      startNode: 'proposal',
      state: initialAuditState(rV1, { type: 'post', id: pSupDis, contentVersion: 1 }, { jev: 'l1', l2: 'l2' }),
    })
    await env.pool.query(
      `INSERT INTO agent_proposals (id, run_id, kind, slot, priority, status)
       VALUES ($1::uuid, $2, 'content_moderation', 0, 'normal', 'pending')`,
      [crypto.randomUUID(), rV1],
    )
    const rV0 = auditRunId({ type: 'post', id: pSupDis, contentVersion: 0 })
    await runExecute({
      ...initialAuditState(rV0, { type: 'post', id: pSupDis, contentVersion: 0 }, { jev: 'l1', l2: 'l2' }),
      hidden: true,
      humanDecision: { decision: 'dismiss', by: 'admin-2' },
    })
    expect((await env.pool.query<{ auto_hidden: boolean }>(`SELECT auto_hidden FROM posts WHERE id = $1`, [pSupDis])).rows[0]!.auto_hidden).toBe(true)

    // 5. dismiss + live 隐藏评论（无其他阻断）-> 恢复 auto_hidden=false 并同步刷新 posts.comment_count
    const pHost = await seedPost(env.pool, authorId)
    const cHidden = await seedComment(env.pool, pHost, authorId, { autoHidden: true })
    expect((await env.pool.query<{ comment_count: number }>(`SELECT comment_count FROM posts WHERE id = $1`, [pHost])).rows[0]!.comment_count).toBe(0)
    const rCom = auditRunId({ type: 'comment', id: cHidden, contentVersion: 0 })
    await runExecute({
      ...initialAuditState(rCom, { type: 'comment', id: cHidden, contentVersion: 0 }, { jev: 'l1', l2: 'l2' }),
      hidden: true,
      humanDecision: { decision: 'dismiss', by: 'admin-2' },
    })
    expect((await env.pool.query<{ auto_hidden: boolean }>(`SELECT auto_hidden FROM post_comments WHERE id = $1`, [cHidden])).rows[0]!.auto_hidden).toBe(false)
    expect((await env.pool.query<{ comment_count: number }>(`SELECT comment_count FROM posts WHERE id = $1`, [pHost])).rows[0]!.comment_count).toBe(1)

    // 6. confirm + signal -> status 改为 removed
    const sigId = await seedSignal(env.pool, authorId)
    const rSig = auditRunId({ type: 'signal', id: sigId, contentVersion: 0 })
    await runExecute({
      ...initialAuditState(rSig, { type: 'signal', id: sigId, contentVersion: 0 }, { jev: 'l1', l2: 'l2' }),
      humanDecision: { decision: 'confirm', by: 'admin-3' },
    })
    expect((await env.pool.query<{ status: string }>(`SELECT status FROM signals WHERE id = $1`, [sigId])).rows[0]!.status).toBe('removed')

    // 7. canUnhide 反向阻断（L-4）：存在关联 post_image 待审云审任务或 >=3 条举报时，Agent dismiss 绝不恢复可见
    const pImgBlocked = await seedPost(env.pool, authorId, { autoHidden: true })
    const imgId = crypto.randomUUID()
    await env.pool.query(
      `INSERT INTO post_images (id, uploader_id, post_id, position, status, mime_type, staging_key, object_key, thumb_key, width, height, byte_size, created_at)
       VALUES ($1::uuid, $2::uuid, $3::uuid, 0, 'attached', 'image/webp', 's/m.webp', 'k/m.webp', 'k/t.webp', 100, 100, 123, $4::timestamptz)`,
      [imgId, authorId, pImgBlocked, env.isoNow()],
    )
    await modService.enqueueTask(env.pool, {
      targetType: 'post_image',
      targetId: imgId,
      ownerId: authorId,
      scene: 'post_image',
      verdict: { decision: 'review', riskLevel: 70, labels: ['img_review'], provider: 'tencent', providerRef: null },
    })
    const rImgBlk = auditRunId({ type: 'post', id: pImgBlocked, contentVersion: 0 })
    await runExecute({
      ...initialAuditState(rImgBlk, { type: 'post', id: pImgBlocked, contentVersion: 0 }, { jev: 'l1', l2: 'l2' }),
      hidden: true,
      humanDecision: { decision: 'dismiss', by: 'admin-4' },
    })
    expect((await env.pool.query<{ auto_hidden: boolean }>(`SELECT auto_hidden FROM posts WHERE id = $1`, [pImgBlocked])).rows[0]!.auto_hidden).toBe(true)

    const pRepBlocked = await seedPost(env.pool, authorId, { autoHidden: true })
    for (let i = 0; i < 3; i += 1) {
      const repUid = await seedUser(env.pool)
      await env.pool.query(
        `INSERT INTO reports (id, reporter_id, target_type, target_id, reason, status, created_at)
         VALUES ($1::uuid, $2::uuid, 'post', $3::uuid, 'spam', 'open', $4::timestamptz)`,
        [crypto.randomUUID(), repUid, pRepBlocked, env.isoNow()],
      )
    }
    const rRepBlk = auditRunId({ type: 'post', id: pRepBlocked, contentVersion: 0 })
    await runExecute({
      ...initialAuditState(rRepBlk, { type: 'post', id: pRepBlocked, contentVersion: 0 }, { jev: 'l1', l2: 'l2' }),
      hidden: true,
      humanDecision: { decision: 'dismiss', by: 'admin-4' },
    })
    expect((await env.pool.query<{ auto_hidden: boolean }>(`SELECT auto_hidden FROM posts WHERE id = $1`, [pRepBlocked])).rows[0]!.auto_hidden).toBe(true)
  })

  it('BriefHost & AskHost：支持同 kind 多提案共存（Step2 M-4）与按 approve 选择性执行', async () => {
    const store = new PgRunStore(env.pool)
    const tools = makeTools()
    const briefHost = createBriefHost({ tools, now: env.now })
    const askHost = createAskHost({ tools, now: env.now })
    const ac = new AbortController()
    const authorId = await seedUser(env.pool)

    // 1. BriefHost：单次运行产出 2 条同 kind 的 ops_ticket + 1 条 announcement（slot 0/1/2），且重试幂等
    const briefRunId = crypto.randomUUID()
    const briefState: BriefState = {
      runId: briefRunId,
      goal: { kind: 'daily', days: 7 },
      plan: [],
      cursor: 0,
      results: [],
      replans: 0,
      rewrites: 0,
      proposals: [
        { kind: 'ops_ticket', title: '排查视频队列积压', body: '队列积压偏高 [R1]', refs: ['R1'] },
        { kind: 'ops_ticket', title: '检查实时网关连接', body: '网关指标为空 [R1]', refs: ['R1'] },
        { kind: 'announcement', title: '周末活动维护公告', body: '今晚维护 10 分钟 [R1]', refs: ['R1'] },
      ],
      reasons: [],
      versions: { graph: 'brief-1', prompts: 'p', model: 'deepseek' },
      usage: { promptTokens: 10, completionTokens: 10 },
    }
    await store.create({ id: briefRunId, graph: 'brief', graphVersion: 'brief-1', startNode: 'proposal', state: briefState })
    await store.claim<BriefState>(briefRunId, 'w#b', 60_000)

    const created = await store.commit(
      { runId: briefRunId, worker: 'w#b', expectedSeq: 0, leaseMs: 60_000 },
      async (tx) => {
        const first = await briefHost.createProposals(briefState, tx, ac.signal)
        const second = await briefHost.createProposals(briefState, tx, ac.signal)
        return {
          result: { first: first.proposalIds, second: second.proposalIds },
          checkpoint: {
            node: 'await_human',
            status: 'waiting_human',
            state: { ...briefState, proposalIds: first.proposalIds },
            step: { node: 'proposal', ms: 2, update: { proposalIds: first.proposalIds } },
          },
        }
      },
    )
    expect(created.ok).toBe(true)
    const ids = created.ok ? created.result.first : []
    expect(ids).toHaveLength(3)
    if (created.ok) expect(created.result.second).toEqual(ids)

    // 仅批准第 0 条 ops_ticket 与第 2 条 announcement，驳回第 1 条 ops_ticket
    await store.resume<BriefState>(briefRunId, 'admin-brief', (r) => ({
      state: { ...r.state, humanDecision: { approve: [ids[0]!, ids[2]!], by: 'admin-brief' } },
      node: 'execute',
      update: { humanDecision: { approve: [ids[0]!, ids[2]!], by: 'admin-brief' } },
    }))
    const claimedExec = await store.claim<BriefState>(briefRunId, 'w#b2', 60_000)
    expect(claimedExec).not.toBeNull()
    const execRes = await store.commit(
      { runId: briefRunId, worker: 'w#b2', expectedSeq: claimedExec!.stepCount, leaseMs: 60_000 },
      async (tx) => {
        await briefHost.execute(claimedExec!.state, tx, ac.signal)
        return {
          result: true,
          checkpoint: { node: 'END', status: 'done', state: { ...claimedExec!.state, executed: true }, step: { node: 'execute', ms: 2, update: { executed: true } } },
        }
      },
    )
    expect(execRes.ok).toBe(true)

    const pStatuses = await env.pool.query<{ id: string; status: string }>(
      `SELECT id, status FROM agent_proposals WHERE run_id = $1 ORDER BY slot ASC`,
      [briefRunId],
    )
    expect(pStatuses.rows).toEqual([
      { id: ids[0], status: 'confirmed' },
      { id: ids[1], status: 'dismissed' },
      { id: ids[2], status: 'confirmed' },
    ])
    const ann = await env.pool.query<{ title: string }>(`SELECT title FROM admin_announcements`)
    expect(ann.rows.map((r) => r.title)).toEqual(['周末活动维护公告'])
    const opsLogs = await env.pool.query<{ meta: { proposalId: string } }>(
      `SELECT meta FROM admin_audit_logs WHERE action = 'agent_proposal_ops_ticket'`,
    )
    expect(opsLogs.rows.map((r) => r.meta.proposalId)).toEqual([ids[0]])

    // 2. AskHost：collection 提案仅挂载公开未隐藏帖子，跳过 auto_hidden 帖
    const pubPostId = await seedPost(env.pool, authorId, { title: '优质攻略', autoHidden: false })
    const hidPostId = await seedPost(env.pool, authorId, { title: '隐藏帖', autoHidden: true })
    const askRunId = crypto.randomUUID()
    const askState: AskState = {
      runId: askRunId,
      question: '哪些帖子值得加精',
      createdAt: env.now(),
      deadlineMs: 180_000,
      steps: [],
      rewrites: 0,
      proposals: [
        {
          kind: 'collection',
          title: '本周精选咖啡地图',
          body: `推荐把 \`${pubPostId}\` 和 \`${hidPostId}\` 收入专题 [R1]`,
          refs: ['R1'],
        },
      ],
      reasons: [],
      versions: { graph: 'ask-1', prompts: 'p', model: 'deepseek' },
      usage: { promptTokens: 5, completionTokens: 5 },
    }
    await store.create({ id: askRunId, graph: 'ask', graphVersion: 'ask-1', startNode: 'proposal', state: askState })
    await store.claim<AskState>(askRunId, 'w#a', 60_000)
    const askCreated = await store.commit(
      { runId: askRunId, worker: 'w#a', expectedSeq: 0, leaseMs: 60_000 },
      async (tx) => {
        const res = await askHost.createProposals(askState, tx, ac.signal)
        await askHost.execute(
          { ...askState, proposalIds: res.proposalIds, humanDecision: { approve: res.proposalIds, by: 'admin-ask' } },
          tx,
          ac.signal,
        )
        return {
          result: res.proposalIds,
          checkpoint: { node: 'END', status: 'done', state: { ...askState, executed: true }, step: { node: 'execute', ms: 1, update: {} } },
        }
      },
    )
    expect(askCreated.ok).toBe(true)
    const cols = await env.pool.query<{ id: string; active: boolean; title: string }>(`SELECT id, active, title FROM plaza_collections`)
    expect(cols.rowCount).toBe(1)
    expect(cols.rows[0]!.active).toBe(true)
    const colPosts = await env.pool.query<{ post_id: string }>(
      `SELECT post_id FROM plaza_collection_posts WHERE collection_id = $1`,
      [cols.rows[0]!.id],
    )
    expect(colPosts.rows.map((r) => r.post_id)).toEqual([pubPostId])
  })

  it('云审只审图片、文本交 Agent 分工：moderateText 零云审调用，agentCovering() 精确控制 SUSPECT_PATTERNS', async () => {
    let fetchCalls = 0
    const fakeFetch = (async () => {
      fetchCalls += 1
      return new Response(
        JSON.stringify({ Response: { RequestId: 'req-1', Suggestion: 'Block', Label: 'Porn', Score: 95 } }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )
    }) as typeof fetch

    const cfgPropose = makeConfig({
      moderationProvider: 'tencent',
      moderationAccessKey: 'ak-test',
      moderationSecretKey: 'sk-test',
      agentAuditMode: 'propose',
      agentHeartbeatStaleS: 120,
      agentMaxLagS: 600,
    })
    const isAgentCovering = createAgentCoveringChecker({
      pool: env.pool,
      redis: env.redis,
      config: cfgPropose,
      now: env.now,
    })
    const mod = createModerationService({
      pool: env.pool,
      config: cfgPropose,
      fetchImpl: fakeFetch,
      now: env.now,
      isAgentCovering,
    })

    // 1. 即使配置了腾讯云审 Key，moderateText 绝不发起任何外部云审调用；moderateImage 正常调用云审
    const textRes = await mod.moderateText('post', '周末一起去公园散步')
    expect(textRes.decision).toBe('pass')
    expect(textRes.provider).toBe('local')
    expect(fetchCalls).toBe(0)

    const imgRes = await mod.moderateImage('post_image', Buffer.from([1, 2, 3, 4]))
    expect(imgRes.decision).toBe('block')
    expect(imgRes.provider).toBe('tencent')
    expect(fetchCalls).toBe(1)

    // 2. 无心跳时 agentCovering() = false → 公开域 ad_contact 走本地兜底 review
    expect(await isAgentCovering()).toBe(false)
    expect((await mod.moderateText('post', '加我微信聊合作')).decision).toBe('review')

    // 3. 写入新鲜心跳且无积压 → agentCovering() = true → 公开域跳过 SUSPECT_PATTERNS，私域与硬敏感词不跳过！
    await env.redis.set(agentHeartbeatKey(cfgPropose.agentStreamPrefix), String(env.now()))
    expect(await isAgentCovering()).toBe(true)
    expect((await mod.moderateText('post', '加我微信聊合作')).decision).toBe('pass')
    expect((await mod.moderateText('comment', '点击链接领取 https://example.com/a')).decision).toBe('pass')
    expect((await mod.moderateText('signal', '加我vx约球')).decision).toBe('pass')
    // 私域（dm_message / user_profile）不受 Agent 接管，维持本地 SUSPECT_PATTERNS 兜底
    expect((await mod.moderateText('dm_message', '加我微信聊合作')).decision).toBe('review')
    expect((await mod.moderateText('user_profile', '加我微信聊合作')).decision).toBe('review')
    // 硬敏感词永不跳过
    expect((await mod.moderateText('post', '出售冰毒私聊')).decision).toBe('block')
    expect(fetchCalls).toBe(1) // 全程仍无任何文本云审请求

    // 4. 心跳超期 → agentCovering() = false
    await env.redis.set(agentHeartbeatKey(cfgPropose.agentStreamPrefix), String(env.now() - 180_000))
    expect(await isAgentCovering()).toBe(false)
    expect((await mod.moderateText('post', '加我微信聊合作')).decision).toBe('review')

    // 5. 心跳新鲜但存在超 lag 的未审 auto_hidden 帖子 → agentCovering() = false（验证未审 lag 不按可见性过滤）
    await env.redis.set(agentHeartbeatKey(cfgPropose.agentStreamPrefix), String(env.now()))
    const authorId = await seedUser(env.pool)
    await seedPost(env.pool, authorId, {
      autoHidden: true,
      createdAtIso: new Date(env.now() - 700_000).toISOString(),
    })
    expect(await isAgentCovering()).toBe(false)
    expect((await mod.moderateText('post', '加我微信聊合作')).decision).toBe('review')
  })

  it('端到端 GraphRuntime + PgRunStore + AuditHost：enforce 自动隐藏 → 高优提案 → resume dismiss → 恢复可见', async () => {
    const store = new PgRunStore(env.pool)
    const baseHost = createAuditHost({ roPool, config: makeConfig(), now: env.now })
    const authorId = await seedUser(env.pool, {
      createdAtIso: new Date(env.now() - 10 * 24 * 3600_000).toISOString(),
    })
    const postId = await seedPost(env.pool, authorId, {
      title: '可疑推广',
      text: '兼职日结高薪引流，联系 13800138000',
    })

    const def = auditGraph<PgTx>({
      host: { ...baseHost, mode: () => ({ mode: 'enforce', hideAllowed: true }) },
      l1: {
        async triage() {
          return {
            ok: true as const,
            model: 'test-l1',
            answers: {
              violation: { type: 'choice' as const, choice: 'offsite_lure', confidence: 0.95, probabilities: { safe: 0.05, offsite_lure: 0.95 } },
              severity: { type: 'score' as const, score: 0.95, confidence: 0.95, probabilities: { '3': 0.95 } },
              is_injection: { type: 'noul' as const, noul: 0 },
              needs_human: { type: 'noul' as const, noul: 0.9 },
            },
            decision: {
              route: 'high_risk' as const,
              risk: 0.95,
              severity: 0.95,
              category: 'offsite_lure',
              confidence: 0.95,
              reasons: ['l1_high'],
            },
            usage: { inputTokens: 12, outputTokens: 4 },
            attempts: 1,
            ms: 5,
            inputHash: 'h1',
          }
        },
      },
      l2: {
        maxAttempts: 2,
        worstCaseMs: () => 5_000,
        async review() {
          return {
            ok: true as const,
            model: 'test-l2',
            verdict: { labels: ['offsite_lure' as const], severity: 3 as const, route: 'high_risk' as const, confidence: 0.96, reason: '明确商业导流' },
            usage: { promptTokens: 20, completionTokens: 10 },
            attempts: 1,
            raisedMaxTokens: false,
            ms: 8,
            inputHash: 'h2',
            before: [{ promptTokens: 0, completionTokens: 0 }],
          }
        },
      },
    })

    const runtime = new GraphRuntime<PgTx>(store).register(def)
    const target: ReviewTarget = { type: 'post', id: postId, contentVersion: 0 }
    const runId = auditRunId(target)
    await runtime.start(def, runId, initialAuditState(runId, target, { jev: 'test-l1', l2: 'test-l2' }))

    // 1. 首次 drive：走完 sanitize → rules → jev_triage → merge_first → llm_review → merge_final → breaker → proposal → waiting_human
    expect(await runtime.drive<AuditState>(runId)).toBe('waiting_human')

    // 确认帖子已隐藏、hide 事件已落库、高优提案已创建且不含原始手机号 13800138000
    expect((await env.pool.query<{ auto_hidden: boolean }>(`SELECT auto_hidden FROM posts WHERE id = $1`, [postId])).rows[0]!.auto_hidden).toBe(true)
    const prop = await env.pool.query<{ priority: string; status: string; payload_json: unknown }>(
      `SELECT priority, status, payload_json FROM agent_proposals WHERE run_id = $1`,
      [runId],
    )
    expect(prop.rows[0]!.priority).toBe('high')
    expect(prop.rows[0]!.status).toBe('pending')
    expect(JSON.stringify(prop.rows[0]!.payload_json)).not.toContain('13800138000')
    expect(JSON.stringify(prop.rows[0]!.payload_json)).toContain('[电话]')

    // 2. 管理员 dismiss（仅结构化决定）→ 再次 drive → execute 恢复可见 → done
    expect(await runtime.resume(runId, { decision: 'dismiss', by: 'admin-e2e' }, 'admin-e2e')).toBe('accepted')
    expect(await runtime.drive<AuditState>(runId)).toBe('done')

    expect((await env.pool.query<{ auto_hidden: boolean }>(`SELECT auto_hidden FROM posts WHERE id = $1`, [postId])).rows[0]!.auto_hidden).toBe(false)
    expect((await env.pool.query<{ status: string; mark: string | null }>(`SELECT status, mark FROM agent_proposals WHERE run_id = $1`, [runId])).rows[0]).toEqual({
      status: 'dismissed',
      mark: 'false_positive',
    })
  })
})
