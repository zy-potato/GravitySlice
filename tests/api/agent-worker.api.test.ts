/**
 * V-AgentReviewer Stage 2 Step 5 真 PostgreSQL 16 + Redis 7 集成测试：
 * 1. 发布链路非阻塞投递与 `GS_AGENT_AUDIT_MODE=off` 拦截（发帖/编辑/评论/发信号、edit_count 版本推进、幂等 auditRunId、零正文载荷）；
 * 2. 消费者动作表（consumerAction）、告警节流（alertThrottle）、并发上限（<= 2 * GS_AGENT_JEV_CONCURRENCY）与版本分拣（partitionReclaimable）；
 * 3. 真 Redis Streams 消费组 worker 端到端闭环（done / not_runnable / retry 先 XADD 后 XACK / 并发背压）；
 * 4. PEL 认领（XAUTOCLAIM min-idle >= leaseMs）：dead_letter_failed 即时告警 + abandoned 不 ACK 租约过期后接管重试、
 *    unregistered 未注册版本 <3 次不 ACK 留 PEL、满 3 次 ACK 防 PEL 膨胀 + 按版本节流告警 + 跨版本 worker 接管；
 * 5. 启动发版守卫（assertResumable）与缺 Key 降级告警（及心跳 mode=shadow 使 agentCovering() fail-closed）；
 * 6. 心跳 `gs:agent:heartbeat` 与 5 分钟兜底扫描（显式含 `auto_hidden = true` 帖/评、enabled_since 边界、
 *    listReclaimable 版本分拣与 Redis 分布式锁互斥）。
 */
import crypto from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  AUDIT_GRAPH,
  AUDIT_GRAPH_VERSION,
  END,
  GraphRuntime,
  auditGraph,
  auditRunId,
  initialAuditState,
  type AuditState,
  type DecisionClient,
  type GraphDef,
  type ReviewClient,
  type RunEvent,
} from 'aegis-reviewer'

import {
  AGENT_AUDIT_GROUP,
  agentAuditStreamKey,
  createAuditEnqueuer,
} from '../../server/src/agent/auditEnqueue'
import { createAuditHost } from '../../server/src/agent/auditHost'
import {
  UNREGISTERED_MAX_DELIVERIES,
  alertThrottle,
  consumerAction,
  partitionReclaimable,
  resolveWorkerConcurrency,
  startAgentWorker,
  type AgentAlertMeta,
  type AgentWorkerHandle,
} from '../../server/src/agent/auditWorker'
import { createAskHost, createBriefHost } from '../../server/src/agent/briefAskHost'
import {
  agentEnabledSinceKey,
  agentHeartbeatKey,
  createAgentCoveringChecker,
} from '../../server/src/agent/covering'
import { PgRunStore, type PgTx } from '../../server/src/agent/pgRunStore'
import {
  createAgentReadonlyPool,
  createReadonlyToolPort,
} from '../../server/src/agent/readonlyTools'
import { createAdminService } from '../../server/src/services/admin.service'
import { createFunnelService } from '../../server/src/services/funnel.service'
import { createMetricsService } from '../../server/src/services/metrics.service'
import { createOpsService } from '../../server/src/services/ops.service'
import { createTrendingService } from '../../server/src/services/trending.service'
import { createS3Storage } from '../../server/src/storage/s3'
import {
  TEST_DATABASE_URL,
  createRegisteredClient,
  createTestServer,
  type TestPool,
  type TestServerContext,
} from './helpers'

const TEST_SALT = 'gs-agent-step5-worker-test-salt-do-not-use-prod'
const TEST_RO_PASSWORD = 'gs_agent_ro_test_pass'

function buildRoleUrl(baseUrl: string, role: string, password: string): string {
  const u = new URL(baseUrl)
  u.username = role
  u.password = password
  return u.toString()
}

function fakeAllowL1(): DecisionClient {
  return {
    model: 'fake-jev-v1',
    async triage() {
      return {
        ok: true as const,
        decision: {
          route: 'allow' as const,
          risk: 0.02,
          severity: 0.02,
          category: 'safe',
          confidence: 0.98,
          reasons: [],
        },
        answers: {},
        model: 'fake-jev-v1',
        usage: { inputTokens: 12, outputTokens: 4 },
        attempts: 1,
        ms: 5,
        inputHash: 'fake_l1_hash',
      }
    },
  } as unknown as DecisionClient
}

function fakeAllowL2(): ReviewClient {
  return {
    model: 'fake-l2-v1',
    maxAttempts: 2,
    worstCaseMs: () => 5_000,
    async review() {
      return {
        ok: true as const,
        verdict: {
          labels: [],
          severity: 0 as const,
          route: 'allow' as const,
          confidence: 0.99,
          reason: '正常内容',
        },
        model: 'fake-l2-v1',
        usage: { promptTokens: 20, completionTokens: 8 },
        attempts: 1,
        raisedMaxTokens: false,
        ms: 8,
        inputHash: 'fake_l2_hash',
        before: [{ promptTokens: 0, completionTokens: 0 }],
      }
    },
  } as unknown as ReviewClient
}

async function waitFor<T>(
  fn: () => Promise<T | null | undefined | false>,
  timeoutMs = 5_000,
  intervalMs = 25,
): Promise<T> {
  const deadline = Date.now() + timeoutMs
  let lastErr: unknown
  while (Date.now() < deadline) {
    try {
      const val = await fn()
      if (val) return val
    } catch (err) {
      lastErr = err
    }
    await new Promise((r) => setTimeout(r, intervalMs))
  }
  if (lastErr) throw lastErr
  throw new Error(`Timed out after ${timeoutMs}ms waiting for condition`)
}

async function readPendingInfo(
  redis: TestServerContext['redis'],
  streamKey: string,
  groupName = AGENT_AUDIT_GROUP,
): Promise<Array<{ id: string; consumer: string; idleMs: number; deliveries: number }>> {
  const raw = (await redis.call('XPENDING', streamKey, groupName, '-', '+', '100')) as Array<
    [string, string, number, number]
  >
  if (!Array.isArray(raw)) return []
  return raw.map((row) => ({
    id: String(row[0]),
    consumer: String(row[1]),
    idleMs: Number(row[2]),
    deliveries: Number(row[3]),
  }))
}

async function seedUser(pool: TestPool, createdAtIso?: string): Promise<string> {
  const id = crypto.randomUUID()
  const ts = createdAtIso ?? new Date().toISOString()
  const sliceId = `GS${Math.floor(10000000 + Math.random() * 89999999)}`
  await pool.query(
    `INSERT INTO users (id, is_registered, status, slice_id, name, avatar_seed, is_demo, created_at, updated_at)
     VALUES ($1::uuid, true, 'active', $2, '测试用户', 'seed05', false, $3::timestamptz, $3::timestamptz)`,
    [id, sliceId, ts],
  )
  return id
}

async function seedPost(
  pool: TestPool,
  authorId: string,
  opts: { text?: string; editCount?: number; autoHidden?: boolean; createdAtIso?: string; editedAtIso?: string | null } = {},
): Promise<string> {
  const id = crypto.randomUUID()
  const ts = opts.createdAtIso ?? new Date().toISOString()
  await pool.query(
    `INSERT INTO posts (id, author_id, title, text, aspect, slice, category, auto_hidden, edit_count, edited_at, is_demo, created_at)
     VALUES ($1::uuid, $2::uuid, '测试标题', $3, '1:1', 'coffee', 'share', $4, $5, $6::timestamptz, false, $7::timestamptz)`,
    [
      id,
      authorId,
      opts.text ?? '周末咖啡交流',
      opts.autoHidden ?? false,
      opts.editCount ?? 0,
      opts.editedAtIso ?? null,
      ts,
    ],
  )
  return id
}

async function seedComment(
  pool: TestPool,
  postId: string,
  authorId: string,
  opts: { text?: string; autoHidden?: boolean; createdAtIso?: string } = {},
): Promise<string> {
  const id = crypto.randomUUID()
  const ts = opts.createdAtIso ?? new Date().toISOString()
  await pool.query(
    `INSERT INTO post_comments (id, post_id, author_id, text, auto_hidden, created_at)
     VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6::timestamptz)`,
    [id, postId, authorId, opts.text ?? '看起来不错', opts.autoHidden ?? false, ts],
  )
  return id
}

async function seedSignal(
  pool: TestPool,
  visitorId: string,
  opts: { note?: string; createdAtIso?: string; expiresAtIso?: string } = {},
): Promise<string> {
  const id = crypto.randomUUID()
  const createdAt = opts.createdAtIso ?? new Date().toISOString()
  const expiresAt = opts.expiresAtIso ?? new Date(Date.now() + 60 * 60_000).toISOString()
  await pool.query(
    `INSERT INTO signals (
       id, visitor_id, slice, lat_grid, lng_grid, geom,
       place_label, note, need, ttl_minutes, status, is_demo,
       extended_count, expires_at, created_at
     )
     VALUES (
       $1::uuid, $2::uuid, 'coffee', 31.23, 121.47,
       ST_SetSRID(ST_MakePoint(121.47, 31.23), 4326)::geography,
       '静安寺附近', $3, 2, 60, 'active', false,
       0, $4::timestamptz, $5::timestamptz
     )`,
    [id, visitorId, opts.note ?? '下楼喝杯美式', expiresAt, createdAt],
  )
  return id
}

describe('V-AgentReviewer Stage 2 Step 5: publish enqueue, Redis Streams worker, PEL, heartbeat & sweep', () => {
  let env: TestServerContext
  let roPool: ReturnType<typeof createAgentReadonlyPool>
  let roUrl: string

  const buildHostsFor = (cfg: TestServerContext['config']) => {
    const s3 = createS3Storage(cfg)
    const funnelService = createFunnelService({ pool: env.pool, now: env.now })
    const opsService = createOpsService({ pool: env.pool, redis: env.redis, config: cfg, now: env.now })
    const adminService = createAdminService({ pool: env.pool, redis: env.redis, config: cfg, now: env.now, s3 })
    const metricsService = createMetricsService({ pool: env.pool, redis: env.redis, now: env.now, opsService })
    const trendingService = createTrendingService({ pool: env.pool, redis: env.redis, now: env.now })
    const tools = createReadonlyToolPort({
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
    return {
      s3,
      hosts: {
        audit: createAuditHost({ roPool, config: cfg, now: env.now }),
        brief: createBriefHost({ tools, now: env.now }),
        ask: createAskHost({ tools, now: env.now }),
      },
    }
  }

  beforeAll(async () => {
    env = await createTestServer({
      withOtpObserver: true,
      configOverrides: {
        agentAuditMode: 'shadow',
        agentAuthorSalt: TEST_SALT,
      },
    })
    // 为测试库 gs_agent_ro 赋予本测试固定口令，便于创建独立只读连接池
    await env.pool.query(`ALTER ROLE gs_agent_ro WITH LOGIN PASSWORD '${TEST_RO_PASSWORD}'`)
    roUrl = buildRoleUrl(TEST_DATABASE_URL, 'gs_agent_ro', TEST_RO_PASSWORD)
    roPool = createAgentReadonlyPool(roUrl, { max: 4 })
  })

  afterAll(async () => {
    await roPool.end()
    await env.close()
  })

  beforeEach(async () => {
    await env.resetState()
  })

  it('1. pure rules: consumerAction table, alertThrottle, resolveWorkerConcurrency & partitionReclaimable', () => {
    // 动作表全覆盖（HOST-INTEGRATION §4.2）
    expect(consumerAction('done')).toEqual({ ack: true, requeue: false })
    expect(consumerAction('waiting_human')).toEqual({ ack: true, requeue: false })
    expect(consumerAction('dead_letter')).toEqual({ ack: true, requeue: false })
    expect(consumerAction('not_runnable')).toEqual({ ack: true, requeue: false })
    expect(consumerAction('retry')).toEqual({ ack: true, requeue: true })
    expect(consumerAction('abandoned')).toEqual({ ack: false, requeue: false })
    expect(consumerAction('lease_lost')).toEqual({ ack: false, requeue: false })

    // unregistered 投递次数 < 3 不 ACK，>= 3 后 ACK
    expect(UNREGISTERED_MAX_DELIVERIES).toBe(3)
    expect(consumerAction('unregistered', 1)).toEqual({ ack: false, requeue: false })
    expect(consumerAction('unregistered', 2)).toEqual({ ack: false, requeue: false })
    expect(consumerAction('unregistered', 3)).toEqual({ ack: true, requeue: false })
    expect(consumerAction('unregistered', 4)).toEqual({ ack: true, requeue: false })

    // 消费并发 <= 2 * GS_AGENT_JEV_CONCURRENCY
    expect(resolveWorkerConcurrency(1)).toBe(2)
    expect(resolveWorkerConcurrency(1, 99)).toBe(2)
    expect(resolveWorkerConcurrency(2, 3)).toBe(3)
    expect(resolveWorkerConcurrency(2, 10)).toBe(4)
    expect(resolveWorkerConcurrency(1, 0)).toBe(1)

    // 告警节流：unregistered 按版本聚合，dead_letter_failed 逐条即时告警
    let clock = 1_000_000
    const throttle = alertThrottle(5 * 60_000, () => clock)
    const mkUnreg = (runId: string, graphVersion: string): RunEvent => ({
      runId,
      seq: 0,
      node: 'sanitize',
      status: 'unregistered',
      ms: 0,
      graph: 'audit',
      graphVersion,
    })
    const m1 = throttle(mkUnreg('r1', 'audit-2'))
    expect(m1).toContain('unregistered version=audit@audit-2')
    expect(throttle(mkUnreg('r2', 'audit-2'))).toBeUndefined()
    expect(throttle(mkUnreg('r3', 'audit-2'))).toBeUndefined()
    // 另一版本独立告警
    expect(throttle(mkUnreg('r4', 'audit-3'))).toContain('unregistered version=audit@audit-3')
    // dead_letter_failed 不节流，每条都报
    const dl1 = throttle({ runId: 'd1', seq: 1, node: 'dead_letter', status: 'dead_letter_failed', ms: 5, error: 'host:Error' })
    const dl2 = throttle({ runId: 'd2', seq: 1, node: 'dead_letter', status: 'dead_letter_failed', ms: 5, error: 'store:error:40P01' })
    expect(dl1).toContain('dead_letter_failed run=d1 error=host:Error')
    expect(dl2).toContain('dead_letter_failed run=d2 error=store:error:40P01')
    // 超过 5 分钟窗口后重新告警并附带上一窗口压下次数 2
    clock += 5 * 60_000 + 1
    const mNext = throttle(mkUnreg('r5', 'audit-2'))
    expect(mNext).toContain('上个窗口另有 2 次')

    // partitionReclaimable 分拣
    const part = partitionReclaimable(
      [
        { id: 'a1', graph: 'audit', graphVersion: 'audit-1' },
        { id: 'a2', graph: 'audit', graphVersion: 'audit-2' },
        { id: 'a3', graph: 'audit', graphVersion: 'audit-2' },
        { id: 'b1', graph: 'brief', graphVersion: 'brief-1' },
      ],
      [
        { graph: 'audit', graphVersion: 'audit-1' },
        { graph: 'brief', graphVersion: 'brief-1' },
      ],
    )
    expect(part.requeue).toEqual(['a1', 'b1'])
    expect([...part.unknown.entries()]).toEqual([['audit@audit-2', 2]])
  })

  it('2. publish/edit paths: post, editPost, comment, signal enqueue idempotently with zero-content stream payload; off mode skips', async () => {
    const streamKey = agentAuditStreamKey(env.config.agentStreamPrefix)
    const { api, visitorId } = await createRegisteredClient(env, { nickname: '发帖测试员' })

    // 2.1 发帖 → contentVersion = 0
    const post = await api.createPost(visitorId, {
      title: '静安寺喝咖啡',
      text: '今天天气不错，顺路买杯拿铁，不留联系方式',
      slice: 'coffee',
      category: 'share',
    })
    const postRunV0 = auditRunId({ type: 'post', id: post.id, contentVersion: 0 })

    // 2.2 无实质变更编辑 → 不递增 edit_count，不建新运行
    await api.editPost(visitorId, post.id, { title: '静安寺喝咖啡', text: '今天天气不错，顺路买杯拿铁，不留联系方式' })

    // 2.3 实质编辑 → contentVersion = 1
    await api.editPost(visitorId, post.id, { text: '更新正文：改成去公园散步' })
    const postRunV1 = auditRunId({ type: 'post', id: post.id, contentVersion: 1 })

    // 2.4 评论 → contentVersion = 0
    const comment = await api.createComment(visitorId, { postId: post.id, text: '我也想去散步' })
    const commentRun = auditRunId({ type: 'comment', id: comment.id, contentVersion: 0 })

    // 2.5 发信号 → contentVersion = 0
    const signal = await api.emitSignal(visitorId, {
      slice: 'coffee',
      lat: 31.2304,
      lng: 121.4737,
      placeLabel: '上海市 · 静安寺地铁站',
      note: '晚上七点一起喝咖啡',
      need: 2,
      ttlMinutes: 60,
    })
    const signalRun = auditRunId({ type: 'signal', id: signal.id, contentVersion: 0 })

    // 等待全部非阻塞 onCommit 投递落库并 XADD
    await waitFor(async () => {
      const len = await env.redis.xlen(streamKey)
      return len >= 4 ? len : false
    })

    const runsRes = await env.pool.query<{ id: string; target_type: string; target_id: string; content_version: number }>(
      `SELECT id, target_type, target_id, content_version FROM agent_runs ORDER BY created_at ASC`,
    )
    const runIds = new Set(runsRes.rows.map((r) => r.id))
    expect(runIds).toEqual(new Set([postRunV0, postRunV1, commentRun, signalRun]))
    expect(runsRes.rows.find((r) => r.id === postRunV1)?.content_version).toBe(1)

    // 校验 Redis Stream 条目零正文、零坐标、零 PII
    const entries = (await env.redis.xrange(streamKey, '-', '+')) as Array<[string, string[]]>
    expect(entries.length).toBe(4)
    const rawSerialized = JSON.stringify(entries)
    expect(rawSerialized).not.toContain('拿铁')
    expect(rawSerialized).not.toContain('散步')
    expect(rawSerialized).not.toContain('31.23')
    expect(rawSerialized).not.toContain('121.47')
    const streamRunIds = new Set(
      entries.map(([, flat]) => {
        const idx = flat.indexOf('run_id')
        return idx >= 0 ? flat[idx + 1] : ''
      }),
    )
    expect(streamRunIds).toEqual(new Set([postRunV0, postRunV1, commentRun, signalRun]))

    // 2.6 重复投递同一目标版本：auditRunId 幂等（agent_runs 仍 1 行，Stream 照常 XADD）
    const enqueuer = createAuditEnqueuer({
      mode: 'shadow',
      redis: env.redis,
      streamPrefix: env.config.agentStreamPrefix,
      models: { jev: 'fake-jev-v1', l2: 'fake-l2-v1' },
      store: new PgRunStore(env.pool),
    })
    const dupRunId = await enqueuer.enqueueAuditAsync({ type: 'post', id: post.id, contentVersion: 1 })
    expect(dupRunId).toBe(postRunV1)
    const countAfterDup = await env.pool.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM agent_runs WHERE id = $1`,
      [postRunV1],
    )
    expect(countAfterDup.rows[0]?.cnt).toBe(1)
    expect(await env.redis.xlen(streamKey)).toBe(5)

    // 2.7 GS_AGENT_AUDIT_MODE=off：完全不建运行、不 XADD
    const offEnv = await createTestServer({
      withOtpObserver: true,
      configOverrides: {
        agentAuditMode: 'off',
        agentStreamPrefix: 'gs:agent:test:off',
      },
    })
    try {
      const offStream = agentAuditStreamKey(offEnv.config.agentStreamPrefix)
      const { api: offApi, visitorId: offVisitorId } = await createRegisteredClient(offEnv, { nickname: '关闭模式测试员' })
      const p = await offApi.createPost(offVisitorId, { title: '关停态测试', text: '不应该建运行', slice: 'coffee', category: 'share' })
      await offApi.editPost(offVisitorId, p.id, { text: '编辑后也不该建运行' })
      await offApi.createComment(offVisitorId, { postId: p.id, text: '评论也不建运行' })
      await offApi.emitSignal(offVisitorId, {
        slice: 'coffee',
        lat: 31.23,
        lng: 121.47,
        placeLabel: '上海市 · 人民广场',
        note: '信号也不建运行',
        need: 1,
        ttlMinutes: 60,
      })
      await new Promise((r) => setTimeout(r, 150))
      const offRuns = await offEnv.pool.query<{ cnt: number }>(
        `SELECT COUNT(*)::int AS cnt FROM agent_runs WHERE target_id = $1`,
        [p.id],
      )
      expect(offRuns.rows[0]?.cnt).toBe(0)
      expect(await offEnv.redis.xlen(offStream)).toBe(0)
    } finally {
      await offEnv.close()
    }

    // 2.8 非阻塞容错：即使投递端 Redis XADD 抛错，发帖请求仍正常返回 201 且不崩溃
    const failingEnqueuer = createAuditEnqueuer({
      mode: 'shadow',
      redis: {
        async xadd() {
          throw new Error('simulated_redis_down')
        },
      } as unknown as TestServerContext['redis'],
      streamPrefix: 'gs:agent:test:fail',
      models: { jev: 'fake-jev-v1', l2: 'fake-l2-v1' },
      store: new PgRunStore(env.pool),
    })
    const failEnv = await createTestServer({
      withOtpObserver: true,
      configOverrides: { agentAuditMode: 'shadow', agentStreamPrefix: 'gs:agent:test:fail' },
      auditEnqueuer: failingEnqueuer,
    })
    try {
      const { api: failApi, visitorId: failVisitorId } = await createRegisteredClient(failEnv, { nickname: '容错测试员' })
      const created = await failApi.createPost(failVisitorId, { text: 'Redis 故障时仍可正常发帖', slice: 'coffee', category: 'share' })
      expect(created.id).toBeTruthy()
      await failingEnqueuer.flush()
    } finally {
      await failEnv.close()
    }
  })

  it('3. Redis Streams worker end-to-end: consumes audit run to done, handles duplicate not_runnable, retry (XADD->XACK), and enforces concurrency <= 2 * jevConcurrency', async () => {
    const streamKey = agentAuditStreamKey(env.config.agentStreamPrefix)
    const cfg = {
      ...env.config,
      agentAuditMode: 'shadow' as const,
      agentAuthorSalt: TEST_SALT,
      agentRoDatabaseUrl: roUrl,
      agentJevConcurrency: 1,
    }
    const { s3, hosts } = buildHostsFor(cfg)
    const store = new PgRunStore(env.pool)
    let worker: AgentWorkerHandle | null = null

    try {
      const userId = await seedUser(env.pool)
      const postId = await seedPost(env.pool, userId, { text: '周末在公园打羽毛球，欢迎来玩' })

      worker = await startAgentWorker({
        pool: env.pool,
        store,
        redis: env.redis,
        config: cfg,
        hosts,
        l1: fakeAllowL1(),
        l2: fakeAllowL2(),
        now: env.now,
        leaseMs: 5_000,
        blockMs: 100,
        heartbeatIntervalMs: 0,
        sweepIntervalMs: 0,
        concurrency: 99, // 故意传超大值，校验硬封顶 <= 2 * jevConcurrency(=1) = 2
      })
      expect(worker.concurrency).toBe(2)

      // 3.1 正常投递 → 消费 → done → XACK（PEL 清零）
      const runId = await worker.enqueuer.enqueueAuditAsync({ type: 'post', id: postId, contentVersion: 0 })
      expect(runId).toBeTruthy()
      await waitFor(async () => {
        const rec = await store.debugRead<AuditState>(runId!)
        return rec?.status === 'done' ? rec : false
      })
      await waitFor(async () => ((await readPendingInfo(env.redis, streamKey)).length === 0 ? true : false))

      // 3.2 重复 XADD 已完成 runId → not_runnable → XACK（PEL 仍为 0）
      await worker.enqueuer.xaddRun(runId!)
      await waitFor(async () => ((await readPendingInfo(env.redis, streamKey)).length === 0 ? true : false))

      await worker.stop()
      worker = null

      // 3.3 自定义图验证 retry（先 XADD 后 XACK）与消费并发硬上限 <= 2
      let retryAttempts = 0
      const retryGraph: GraphDef<{ n: number }, PgTx> = {
        name: 'retry_test',
        version: 'rt-1',
        start: 'work',
        maxSteps: 8,
        wallClockMs: 10_000,
        maxAttempts: 3,
        nodes: {
          work: {
            async run(s) {
              retryAttempts += 1
              if (retryAttempts === 1) throw new Error('transient_boom')
              return { update: { n: s.n + 1 } }
            },
          },
        },
        human: {},
        edges: { work: END },
        async deadLetter() {
          return {}
        },
      }

      let activeNow = 0
      let maxConcurrent = 0
      const slowGraph: GraphDef<{ idx: number }, PgTx> = {
        name: 'slow_test',
        version: 'sl-1',
        start: 'wait',
        maxSteps: 8,
        wallClockMs: 10_000,
        maxAttempts: 3,
        nodes: {
          wait: {
            async run(s) {
              activeNow += 1
              if (activeNow > maxConcurrent) maxConcurrent = activeNow
              try {
                await new Promise((r) => setTimeout(r, 120))
                return { update: { idx: s.idx } }
              } finally {
                activeNow -= 1
              }
            },
          },
        },
        human: {},
        edges: { wait: END },
        async deadLetter() {
          return {}
        },
      }

      const customRuntime = new GraphRuntime<PgTx>(store, { leaseMs: 5_000 })
        .register(retryGraph)
        .register(slowGraph)
      const auditDef = auditGraph<PgTx>({
        host: { ...hosts.audit, mode: () => ({ mode: 'shadow', hideAllowed: false }) },
        l1: fakeAllowL1(),
        l2: fakeAllowL2(),
      })
      customRuntime.register(auditDef)

      const customWorker = await startAgentWorker({
        pool: env.pool,
        store,
        redis: env.redis,
        config: cfg,
        bundle: {
          config: { mode: 'shadow', autoHide: false, sampleRate: 0.05, jevConcurrency: 1, heartbeatStaleS: 120, maxLagS: 600 },
          mode: { mode: 'shadow', hideAllowed: false },
          l1: fakeAllowL1(),
          l2: fakeAllowL2(),
          limiter: {} as never,
          runtime: customRuntime,
          defs: { audit: auditDef, brief: {} as never, ask: {} as never },
          registered: customRuntime.registered(),
        },
        now: env.now,
        leaseMs: 5_000,
        blockMs: 50,
        heartbeatIntervalMs: 0,
        sweepIntervalMs: 0,
        concurrency: 2,
      })

      try {
        const retryRunId = `retry_${crypto.randomUUID().slice(0, 8)}`
        await customRuntime.start(retryGraph, retryRunId, { n: 0 })
        await customWorker.enqueuer.xaddRun(retryRunId, 'retry_test')

        await waitFor(async () => {
          const rec = await store.debugRead<{ n: number }>(retryRunId)
          return rec?.status === 'done' ? rec : false
        })
        const doneRetry = await store.debugRead<{ n: number }>(retryRunId)
        expect(doneRetry?.attempts).toBe(1)
        expect(doneRetry?.state.n).toBe(1)

        // 并发压 4 条慢消息：同时在途永远 <= 2（= 2 * jevConcurrency）
        const slowIds = Array.from({ length: 4 }, (_, i) => `slow_${i}_${crypto.randomUUID().slice(0, 6)}`)
        for (let i = 0; i < slowIds.length; i += 1) {
          await customRuntime.start(slowGraph, slowIds[i]!, { idx: i })
          await customWorker.enqueuer.xaddRun(slowIds[i]!, 'slow_test')
        }
        await waitFor(async () => {
          const recs = await Promise.all(slowIds.map((id) => store.debugRead(id)))
          return recs.every((r) => r?.status === 'done') ? true : false
        })
        expect(maxConcurrent).toBeLessThanOrEqual(2)
        expect(maxConcurrent).toBeGreaterThanOrEqual(2)
        await waitFor(async () => ((await readPendingInfo(env.redis, streamKey)).length === 0 ? true : false))
      } finally {
        await customWorker.stop()
      }
    } finally {
      if (worker) await worker.stop()
      await s3.close()
    }
  })

  it('4. PEL reclaim & unregistered cap=3 ACK + throttled alerts + dead_letter_failed immediate alert & abandoned recovery', async () => {
    const streamKey = agentAuditStreamKey(env.config.agentStreamPrefix)
    const cfg = {
      ...env.config,
      agentAuditMode: 'shadow' as const,
      agentAuthorSalt: TEST_SALT,
      agentRoDatabaseUrl: roUrl,
    }
    const { s3, hosts } = buildHostsFor(cfg)
    const store = new PgRunStore(env.pool)

    const alerts: Array<{ msg: string; meta: AgentAlertMeta }> = []
    let deadLetterFailOnce = true
    const dlGraph: GraphDef<{ dlOk?: boolean }, PgTx> = {
      name: 'dl_test',
      version: 'dl-1',
      start: 'boom',
      maxSteps: 8,
      wallClockMs: 5_000,
      maxAttempts: 1, // 第 1 次失败即进死信
      nodes: {
        boom: {
          async run() {
            throw new Error('always_fail')
          },
        },
      },
      human: {},
      edges: { boom: END },
      async deadLetter() {
        if (deadLetterFailOnce) {
          deadLetterFailOnce = false
          throw new Error('proposal_insert_failed')
        }
        return { dlOk: true }
      },
    }

    const toAlert = alertThrottle(5 * 60_000, env.now)
    const rt = new GraphRuntime<PgTx>(store, {
      leaseMs: 120,
      graceMs: 120,
      onEvent(e) {
        const m = toAlert(e)
        if (m) {
          alerts.push({
            msg: m,
            meta: { kind: e.status === 'dead_letter_failed' ? 'dead_letter_failed' : 'unregistered', event: e },
          })
        }
      },
    }).register(dlGraph)
    const auditDef = auditGraph<PgTx>({
      host: { ...hosts.audit, mode: () => ({ mode: 'shadow', hideAllowed: false }) },
      l1: fakeAllowL1(),
      l2: fakeAllowL2(),
    })
    rt.register(auditDef)

    // 先不启自动循环中的 reclaim（设为很长），由测试精确驱动 reclaimPendingOnce() 验证第 1/2/3 次投递
    const worker = await startAgentWorker({
      pool: env.pool,
      store,
      redis: env.redis,
      config: cfg,
      bundle: {
        config: { mode: 'shadow', autoHide: false, sampleRate: 0.05, jevConcurrency: 1, heartbeatStaleS: 120, maxLagS: 600 },
        mode: { mode: 'shadow', hideAllowed: false },
        l1: fakeAllowL1(),
        l2: fakeAllowL2(),
        limiter: {} as never,
        runtime: rt,
        defs: { audit: auditDef, brief: {} as never, ask: {} as never },
        registered: rt.registered(),
      },
      now: env.now,
      leaseMs: 120,
      claimIdleMs: 120,
      reclaimIntervalMs: 60_000,
      blockMs: 50,
      heartbeatIntervalMs: 0,
      sweepIntervalMs: 0,
    })

    try {
      // 4.1 unregistered 版本：第 1 次与第 2 次不 ACK（留 PEL），第 3 次达上限 ACK，PG 行仍保持 queued 且 attempts=0，告警节流仅 1 条
      const unregRunId = `unreg_${crypto.randomUUID().slice(0, 8)}`
      await store.create({
        id: unregRunId,
        graph: AUDIT_GRAPH,
        graphVersion: 'audit-99',
        startNode: 'sanitize',
        state: initialAuditState(unregRunId, { type: 'post', id: crypto.randomUUID(), contentVersion: 0 }, { jev: 'j', l2: 'l' }),
      })
      await worker.enqueuer.xaddRun(unregRunId)

      // Delivery 1：XREADGROUP > 消费后不 ACK，times_delivered = 1
      await waitFor(async () => {
        const p = await readPendingInfo(env.redis, streamKey)
        return p.length === 1 && alerts.some((a) => a.meta.kind === 'unregistered') ? p : false
      })
      let pending = await readPendingInfo(env.redis, streamKey)
      expect(pending).toHaveLength(1)
      expect(pending[0]?.deliveries).toBe(1)
      expect(alerts.filter((a) => a.meta.kind === 'unregistered')).toHaveLength(1)

      // Delivery 2：过 claimIdleMs 后 XAUTOCLAIM → times_delivered = 2 < 3，仍不 ACK，告警在窗口内被节流压下
      await new Promise((r) => setTimeout(r, 160))
      expect(await worker.reclaimPendingOnce()).toBe(1)
      pending = await readPendingInfo(env.redis, streamKey)
      expect(pending).toHaveLength(1)
      expect(pending[0]?.deliveries).toBe(2)
      expect(alerts.filter((a) => a.meta.kind === 'unregistered')).toHaveLength(1)

      // Delivery 3：再过 claimIdleMs 后 XAUTOCLAIM → times_delivered = 3 >= UNREGISTERED_MAX_DELIVERIES → XACK 清空 PEL！
      await new Promise((r) => setTimeout(r, 160))
      expect(await worker.reclaimPendingOnce()).toBe(1)
      pending = await readPendingInfo(env.redis, streamKey)
      expect(pending).toHaveLength(0)

      // PG 行不丢：仍为 queued 且 attempts = 0（relinquish 不计 attempts）
      const unregRec = await store.debugRead(unregRunId)
      expect(unregRec?.status).toBe('queued')
      expect(unregRec?.attempts).toBe(0)

      // 4.2 dead_letter_failed（即时告警）+ abandoned 不 ACK → 租约过期后 PEL 认领重跑死信成功 → XACK
      const dlRunId = `dl_${crypto.randomUUID().slice(0, 8)}`
      await rt.start(dlGraph, dlRunId, {})
      await worker.enqueuer.xaddRun(dlRunId, 'dl_test')

      await waitFor(async () => (alerts.some((a) => a.meta.kind === 'dead_letter_failed') ? true : false))
      const dlAlerts = alerts.filter((a) => a.meta.kind === 'dead_letter_failed')
      expect(dlAlerts).toHaveLength(1)
      expect(dlAlerts[0]?.msg).toContain(`dead_letter_failed run=${dlRunId} error=host:Error`)
      // abandoned 绝不可 ACK：必须留在 PEL
      pending = await readPendingInfo(env.redis, streamKey)
      expect(pending).toHaveLength(1)

      // 等待租约（120ms）与 claimIdleMs（120ms）均过期后，XAUTOCLAIM 接管重跑死信并成功 ACK
      await new Promise((r) => setTimeout(r, 180))
      expect(await worker.reclaimPendingOnce()).toBe(1)

      const dlDone = await store.debugRead<{ dlOk?: boolean }>(dlRunId)
      expect(dlDone?.status).toBe('failed')
      expect(dlDone?.state.dlOk).toBe(true)
      expect(await readPendingInfo(env.redis, streamKey)).toHaveLength(0)

      // 4.3 滚动发版跨版本交接：Worker A（只认识 audit-1）不 ACK 第 1 次投递 → Worker B（注册了 audit-99）经 XAUTOCLAIM 接管完成
      const handoffId = `handoff_${crypto.randomUUID().slice(0, 8)}`
      const v99Graph: GraphDef<{ ok?: boolean }, PgTx> = {
        name: AUDIT_GRAPH,
        version: 'audit-99',
        start: 'done_step',
        maxSteps: 4,
        wallClockMs: 5_000,
        maxAttempts: 3,
        nodes: {
          done_step: {
            async run() {
              return { update: { ok: true } }
            },
          },
        },
        human: {},
        edges: { done_step: END },
        async deadLetter() {
          return {}
        },
      }
      await store.create({
        id: handoffId,
        graph: AUDIT_GRAPH,
        graphVersion: 'audit-99',
        startNode: 'done_step',
        state: {},
      })
      await worker.enqueuer.xaddRun(handoffId)
      await waitFor(async () => ((await readPendingInfo(env.redis, streamKey)).length === 1 ? true : false))

      const rtB = new GraphRuntime<PgTx>(store, { leaseMs: 120, graceMs: 120 }).register(v99Graph)
      const workerB = await startAgentWorker({
        pool: env.pool,
        store,
        redis: env.redis,
        config: cfg,
        bundle: {
          config: { mode: 'shadow', autoHide: false, sampleRate: 0.05, jevConcurrency: 1, heartbeatStaleS: 120, maxLagS: 600 },
          mode: { mode: 'shadow', hideAllowed: false },
          l1: fakeAllowL1(),
          l2: fakeAllowL2(),
          limiter: {} as never,
          runtime: rtB,
          defs: { audit: auditDef, brief: {} as never, ask: {} as never },
          registered: rtB.registered(),
        },
        now: env.now,
        leaseMs: 120,
        claimIdleMs: 120,
        reclaimIntervalMs: 60_000,
        heartbeatIntervalMs: 0,
        sweepIntervalMs: 0,
        autoStartLoop: false,
      })
      try {
        await new Promise((r) => setTimeout(r, 160))
        expect(await workerB.reclaimPendingOnce()).toBe(1)
        const recB = await store.debugRead<{ ok?: boolean }>(handoffId)
        expect(recB?.status).toBe('done')
        expect(recB?.state.ok).toBe(true)
        expect(await readPendingInfo(env.redis, streamKey)).toHaveLength(0)
      } finally {
        await workerB.stop()
      }
    } finally {
      await worker.stop()
      await s3.close()
    }
  })

  it('5. startup assertResumable guard, missing-key downgrade alert & heartbeat covering fail-closed', async () => {
    const cfg = {
      ...env.config,
      agentAuditMode: 'enforce' as const,
      agentAutoHide: true,
      agentAuthorSalt: TEST_SALT,
      agentRoDatabaseUrl: roUrl,
      decisionApiKey: '', // 缺 L1 Key → 应降级 shadow 并告警
      llmApiKey: 'test-llm-key',
    }
    const { s3, hosts } = buildHostsFor(cfg)
    const store = new PgRunStore(env.pool)

    try {
      // 5.1 发版守卫：存在未注册图版本的 waiting_human 运行时拒绝启动
      const orphanId = `orphan_wh_${crypto.randomUUID().slice(0, 8)}`
      await env.pool.query(
        `INSERT INTO agent_runs (id, graph, graph_version, status, current_node, step_count, attempts, initial_state_json, state_json)
         VALUES ($1, 'audit', 'audit-legacy-0', 'waiting_human', 'await_human', 3, 0, '{}'::jsonb, '{}'::jsonb)`,
        [orphanId],
      )
      await expect(
        startAgentWorker({
          pool: env.pool,
          store,
          redis: env.redis,
          config: cfg,
          hosts,
          now: env.now,
          heartbeatIntervalMs: 0,
          sweepIntervalMs: 0,
          autoStartLoop: false,
        }),
      ).rejects.toThrow(/未注册的图版本/)

      // 清理孤儿运行后，验证缺 Key 启动降级为 shadow + 告警 + 心跳写入 mode=shadow → agentCovering() fail-closed
      await env.pool.query(`DELETE FROM agent_runs WHERE id = $1`, [orphanId])
      const alerts: Array<{ msg: string; meta: AgentAlertMeta }> = []
      const worker = await startAgentWorker({
        pool: env.pool,
        store,
        redis: env.redis,
        config: cfg,
        hosts,
        now: env.now,
        heartbeatIntervalMs: 0,
        sweepIntervalMs: 0,
        autoStartLoop: false,
        onAlert(msg, meta) {
          alerts.push({ msg, meta })
        },
      })
      try {
        expect(worker.mode.mode).toBe('shadow')
        expect(worker.mode.hideAllowed).toBe(false)
        expect(worker.mode.downgraded).toBe('missing_decision_key')
        expect(alerts.some((a) => a.meta.kind === 'downgraded')).toBe(true)

        const hbRaw = await env.redis.get(agentHeartbeatKey(cfg.agentStreamPrefix))
        expect(hbRaw).toBeTruthy()
        const hb = JSON.parse(hbRaw!) as { ts: number; mode: string }
        expect(hb.mode).toBe('shadow')
        expect(hb.ts).toBe(env.now())

        // 即使配置写的是 enforce，心跳报告实际降级为 shadow → agentCovering() 必须 fail-closed 返回 false
        const isCovering = createAgentCoveringChecker({
          pool: env.pool,
          redis: env.redis,
          config: cfg,
          now: env.now,
        })
        expect(await isCovering()).toBe(false)
      } finally {
        await worker.stop()
      }

      // 5.2 补齐双 Key 后启动为 enforce → 心跳写 mode=enforce → agentCovering() 返回 true
      const fullCfg = { ...cfg, decisionApiKey: 'test-decision-key' }
      const workerFull = await startAgentWorker({
        pool: env.pool,
        store,
        redis: env.redis,
        config: fullCfg,
        hosts,
        l1: fakeAllowL1(),
        l2: fakeAllowL2(),
        now: env.now,
        heartbeatIntervalMs: 0,
        sweepIntervalMs: 0,
        autoStartLoop: false,
      })
      try {
        expect(workerFull.mode.mode).toBe('enforce')
        expect(workerFull.mode.hideAllowed).toBe(true)
        const isCovering = createAgentCoveringChecker({
          pool: env.pool,
          redis: env.redis,
          config: fullCfg,
          now: env.now,
        })
        expect(await isCovering()).toBe(true)
      } finally {
        await workerFull.stop()
      }
    } finally {
      await s3.close()
    }
  })

  it('6. fallback sweep: includes auto_hidden posts/comments, respects enabled_since, partitions reclaimable versions & guards with Redis lock', async () => {
    const streamKey = agentAuditStreamKey(env.config.agentStreamPrefix)
    const cfg = {
      ...env.config,
      agentAuditMode: 'shadow' as const,
      agentAuthorSalt: TEST_SALT,
      agentRoDatabaseUrl: roUrl,
    }
    const { s3, hosts } = buildHostsFor(cfg)
    const store = new PgRunStore(env.pool)
    const alerts: Array<{ msg: string; meta: AgentAlertMeta }> = []

    const baseNow = env.now()
    const enabledSinceIso = new Date(baseNow - 10 * 60_000).toISOString()
    const beforeEnabledIso = new Date(baseNow - 20 * 60_000).toISOString()
    const afterEnabledIso = new Date(baseNow - 5 * 60_000).toISOString()

    // 预置 enabled_since，验证启动 NX 不会覆盖前移
    await env.redis.set(agentEnabledSinceKey(cfg.agentStreamPrefix), enabledSinceIso)

    const worker = await startAgentWorker({
      pool: env.pool,
      store,
      redis: env.redis,
      config: cfg,
      hosts,
      l1: fakeAllowL1(),
      l2: fakeAllowL2(),
      now: env.now,
      heartbeatIntervalMs: 0,
      sweepIntervalMs: 0,
      autoStartLoop: false, // 关闭消费循环以便精确核验兜底扫描写入 Stream 的条目
      onAlert(msg, meta) {
        alerts.push({ msg, meta })
      },
    })

    try {
      // 验证 NX 未覆写已有 enabled_since
      expect(await env.redis.get(agentEnabledSinceKey(cfg.agentStreamPrefix))).toBe(enabledSinceIso)

      const userId = await seedUser(env.pool, beforeEnabledIso)
      // A1. 启用前历史帖：不应被扫
      const oldPostId = await seedPost(env.pool, userId, { createdAtIso: beforeEnabledIso })
      // A2. 启用后正常公开帖：应被扫
      const visiblePostId = await seedPost(env.pool, userId, { createdAtIso: afterEnabledIso })
      // A3. 启用后 auto_hidden = true 帖：必须被扫（HOST-INTEGRATION §4.2 不按可见性过滤）
      const hiddenPostId = await seedPost(env.pool, userId, { autoHidden: true, createdAtIso: afterEnabledIso })
      // A4. 启用后 auto_hidden = true 评论：必须被扫
      const hiddenCommentId = await seedComment(env.pool, visiblePostId, userId, {
        autoHidden: true,
        createdAtIso: afterEnabledIso,
      })
      // A5. 启用后活跃信号：应被扫
      const activeSignalId = await seedSignal(env.pool, userId, {
        createdAtIso: afterEnabledIso,
        expiresAtIso: new Date(baseNow + 30 * 60_000).toISOString(),
      })
      // A6. 已有 done 运行的帖：不应被扫
      const auditedPostId = await seedPost(env.pool, userId, { createdAtIso: afterEnabledIso })
      const auditedRunId = auditRunId({ type: 'post', id: auditedPostId, contentVersion: 0 })
      await env.pool.query(
        `INSERT INTO agent_runs (id, graph, graph_version, status, current_node, step_count, attempts, initial_state_json, state_json, target_type, target_id, content_version)
         VALUES ($1, $2, $3, 'done', 'END', 4, 0, '{}'::jsonb, '{}'::jsonb, 'post', $4, 0)`,
        [auditedRunId, AUDIT_GRAPH, AUDIT_GRAPH_VERSION, auditedPostId],
      )
      // A7. 启用后帖但已存在未注册图版本运行（audit@audit-99）：内容扫描与可回收扫描都必须跳过，不 XADD，且去重计 1 次
      const unregPostId = await seedPost(env.pool, userId, { createdAtIso: afterEnabledIso })
      const unregPostRunId = `unreg_post_${crypto.randomUUID().slice(0, 8)}`
      await env.pool.query(
        `INSERT INTO agent_runs (id, graph, graph_version, status, current_node, step_count, attempts, initial_state_json, state_json, target_type, target_id, content_version)
         VALUES ($1, 'audit', 'audit-99', 'queued', 'sanitize', 0, 0, '{}'::jsonb, '{}'::jsonb, 'post', $2, 0)`,
        [unregPostRunId, unregPostId],
      )
      // B1. 已隐藏且租约过期的 running 运行（即使对应目标不在内容扫描中，也要被 listReclaimable 重投）
      const expiredReclaimId = `reclaim_hidden_${crypto.randomUUID().slice(0, 8)}`
      await env.pool.query(
        `INSERT INTO agent_runs (id, graph, graph_version, status, current_node, step_count, attempts, initial_state_json, state_json, lease_owner, lease_until)
         VALUES ($1, $2, $3, 'running', 'proposal', 5, 1, '{}'::jsonb, '{"hidden":true}'::jsonb, 'dead-worker#1', to_timestamp(0))`,
        [expiredReclaimId, AUDIT_GRAPH, AUDIT_GRAPH_VERSION],
      )
      // B2. 另一条孤立未注册版本可回收运行（audit@audit-99）→ 与 A7 合并计数为 2
      const unregReclaimId = `unreg_reclaim_${crypto.randomUUID().slice(0, 8)}`
      await env.pool.query(
        `INSERT INTO agent_runs (id, graph, graph_version, status, current_node, step_count, attempts, initial_state_json, state_json)
         VALUES ($1, 'audit', 'audit-99', 'queued', 'sanitize', 0, 0, '{}'::jsonb, '{}'::jsonb)`,
        [unregReclaimId],
      )

      // 分布式锁互斥：外部持锁时跳过本次扫描
      const sweepLockKey = `${cfg.agentStreamPrefix}:lock:sweep`
      await env.redis.set(sweepLockKey, 'other-holder', 'PX', 30_000)
      const lockedReport = await worker.runFallbackSweepOnce()
      expect(lockedReport.skippedDueToLock).toBe(true)
      expect(await env.redis.xlen(streamKey)).toBe(0)
      await env.redis.del(sweepLockKey)

      // 正式执行一次兜底扫描
      const report = await worker.runFallbackSweepOnce()
      expect(report.skippedDueToLock).toBe(false)
      expect(report.enqueuedUnauditedPosts).toBe(2) // visiblePostId + hiddenPostId
      expect(report.enqueuedUnauditedComments).toBe(1) // hiddenCommentId
      expect(report.enqueuedUnauditedSignals).toBe(1) // activeSignalId
      expect(report.requeuedReclaimable).toBe(1) // expiredReclaimId
      expect(report.skippedUnknownVersions).toEqual({ 'audit@audit-99': 2 })

      // 校验 Stream 精确包含 5 条预期 runId，不含历史帖、已完成帖、未注册版本
      const entries = (await env.redis.xrange(streamKey, '-', '+')) as Array<[string, string[]]>
      const streamRunIds = new Set(
        entries.map(([, flat]) => {
          const idx = flat.indexOf('run_id')
          return idx >= 0 ? flat[idx + 1] : ''
        }),
      )
      expect(streamRunIds).toEqual(
        new Set([
          auditRunId({ type: 'post', id: visiblePostId, contentVersion: 0 }),
          auditRunId({ type: 'post', id: hiddenPostId, contentVersion: 0 }),
          auditRunId({ type: 'comment', id: hiddenCommentId, contentVersion: 0 }),
          auditRunId({ type: 'signal', id: activeSignalId, contentVersion: 0 }),
          expiredReclaimId,
        ]),
      )
      expect(streamRunIds.has(auditRunId({ type: 'post', id: oldPostId, contentVersion: 0 }))).toBe(false)
      expect(streamRunIds.has(auditedRunId)).toBe(false)
      expect(streamRunIds.has(unregPostRunId)).toBe(false)
      expect(streamRunIds.has(unregReclaimId)).toBe(false)

      // 未注册版本按版本汇总成唯一 1 条告警，带精确去重数量 2
      const sweepAlerts = alerts.filter((a) => a.meta.kind === 'sweep_unregistered')
      expect(sweepAlerts).toHaveLength(1)
      expect(sweepAlerts[0]?.meta.version).toBe('audit@audit-99')
      expect(sweepAlerts[0]?.meta.count).toBe(2)
    } finally {
      await worker.stop()
      await s3.close()
    }
  })

  it('7. embedded worker in buildServer: HTTP createPost -> Redis Stream -> auditGraph done + heartbeat + clean shutdown', async () => {
    const embeddedPrefix = 'gs:agent:test:embedded'
    const events: RunEvent[] = []
    const embeddedEnv = await createTestServer({
      withOtpObserver: true,
      enableAgentWorker: true,
      agentL1: fakeAllowL1(),
      agentL2: fakeAllowL2(),
      agentOnEvent: (e) => events.push(e),
      configOverrides: {
        agentAuditMode: 'shadow',
        agentStreamPrefix: embeddedPrefix,
        agentAuthorSalt: TEST_SALT,
        agentRoDatabaseUrl: roUrl,
      },
    })

    try {
      const hb = await embeddedEnv.redis.get(agentHeartbeatKey(embeddedPrefix))
      expect(hb).toBeTruthy()

      const { api, visitorId } = await createRegisteredClient(embeddedEnv, { nickname: '内嵌闭环测试员' })
      const post = await api.createPost(visitorId, {
        title: '内嵌 worker 测试帖',
        text: '周末一起去徐汇滨江跑步，轻松休闲',
        slice: 'coffee',
        category: 'share',
      })
      const runId = auditRunId({ type: 'post', id: post.id, contentVersion: 0 })

      await waitFor(async () => {
        const res = await embeddedEnv.pool.query<{ status: string; final_route: string | null }>(
          `SELECT status, final_route FROM agent_runs WHERE id = $1`,
          [runId],
        )
        return res.rows[0]?.status === 'done' ? res.rows[0] : false
      })

      await waitFor(async () =>
        (await readPendingInfo(embeddedEnv.redis, agentAuditStreamKey(embeddedPrefix))).length === 0 ? true : false,
      )
      expect(events.some((e) => e.runId === runId && e.status === 'done')).toBe(true)
    } finally {
      await embeddedEnv.close()
    }
  })

  it('8. H-1 regression: unregistered backlog exceeding sweepBatchLimit never starves current-version unaudited posts or reclaimable runs, and reports exact count', async () => {
    const streamKey = agentAuditStreamKey(env.config.agentStreamPrefix)
    const cfg = {
      ...env.config,
      agentAuditMode: 'shadow' as const,
      agentAuthorSalt: TEST_SALT,
      agentRoDatabaseUrl: roUrl,
    }
    const { s3, hosts } = buildHostsFor(cfg)
    const store = new PgRunStore(env.pool)
    const alerts: Array<{ msg: string; meta: AgentAlertMeta }> = []

    const baseNow = env.now()
    const userId = await seedUser(env.pool, new Date(baseNow - 30 * 60_000).toISOString())
    await env.redis.set(
      agentEnabledSinceKey(cfg.agentStreamPrefix),
      new Date(baseNow - 20 * 60_000).toISOString(),
    )

    // 3 条更早的未注册版本 queued 运行（大于 sweepBatchLimit = 2）
    const unregIds: string[] = []
    for (let i = 0; i < 3; i += 1) {
      const ts = new Date(baseNow - (15 - i) * 60_000).toISOString()
      const pId = await seedPost(env.pool, userId, { createdAtIso: ts })
      const runId = `h1_unreg_${i}_${crypto.randomUUID().slice(0, 6)}`
      unregIds.push(runId)
      await env.pool.query(
        `INSERT INTO agent_runs (id, graph, graph_version, status, current_node, step_count, attempts, initial_state_json, state_json, target_type, target_id, content_version, created_at)
         VALUES ($1, 'audit', 'audit-99', 'queued', 'sanitize', 0, 0, '{}'::jsonb, '{}'::jsonb, 'post', $2, 0, $3::timestamptz)`,
        [runId, pId, ts],
      )
    }

    // 1 条更晚的现行版本漏投帖 + 1 条更晚的现行版本可回收过期 running 运行
    const newerTs = new Date(baseNow - 2 * 60_000).toISOString()
    const newerPostId = await seedPost(env.pool, userId, { autoHidden: true, createdAtIso: newerTs })
    const newerReclaimId = `h1_reclaim_${crypto.randomUUID().slice(0, 8)}`
    await env.pool.query(
      `INSERT INTO agent_runs (id, graph, graph_version, status, current_node, step_count, attempts, initial_state_json, state_json, lease_owner, lease_until, created_at)
       VALUES ($1, $2, $3, 'running', 'proposal', 4, 1, '{}'::jsonb, '{"hidden":true}'::jsonb, 'dead#1', to_timestamp(0), $4::timestamptz)`,
      [newerReclaimId, AUDIT_GRAPH, AUDIT_GRAPH_VERSION, newerTs],
    )

    const worker = await startAgentWorker({
      pool: env.pool,
      store,
      redis: env.redis,
      config: cfg,
      hosts,
      l1: fakeAllowL1(),
      l2: fakeAllowL2(),
      now: env.now,
      sweepBatchLimit: 2, // 故意小于未注册版本积压数 3
      heartbeatIntervalMs: 0,
      sweepIntervalMs: 0,
      autoStartLoop: false,
      onAlert(msg, meta) {
        alerts.push({ msg, meta })
      },
    })

    try {
      const report = await worker.runFallbackSweepOnce()
      expect(report.enqueuedUnauditedPosts).toBe(1)
      expect(report.requeuedReclaimable).toBe(1)
      // 精确计数为 3，不被 sweepBatchLimit=2 截断
      expect(report.skippedUnknownVersions).toEqual({ 'audit@audit-99': 3 })

      const entries = (await env.redis.xrange(streamKey, '-', '+')) as Array<[string, string[]]>
      const streamRunIds = new Set(
        entries.map(([, flat]) => {
          const idx = flat.indexOf('run_id')
          return idx >= 0 ? flat[idx + 1] : ''
        }),
      )
      expect(streamRunIds).toEqual(
        new Set([auditRunId({ type: 'post', id: newerPostId, contentVersion: 0 }), newerReclaimId]),
      )
      for (const uid of unregIds) expect(streamRunIds.has(uid)).toBe(false)

      const sweepAlerts = alerts.filter((a) => a.meta.kind === 'sweep_unregistered')
      expect(sweepAlerts).toHaveLength(1)
      expect(sweepAlerts[0]?.meta.count).toBe(3)
    } finally {
      await worker.stop()
      await s3.close()
    }
  })
})
