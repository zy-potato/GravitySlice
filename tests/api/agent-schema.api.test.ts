/**
 * V-AgentReviewer Stage 2 Step 2 真 PostgreSQL 16 权限与脱敏边界集成测试：
 * 1. 0014_agent.sql 幂等重放、pgcrypto 扩展、5 张 agent_* 表、全部约束与索引核验；
 * 2. agent_proposals 唯一索引 (run_id, kind) 与 agent_breaker_events 部分唯一索引 (run_id) WHERE kind = 'hide'；
 * 3. 5 个 v_agent_* 脱敏视图：
 *    - 未设 app.agent_author_salt 或设空盐时 fail-closed 报错；
 *    - HMAC-SHA256 前 16 位 hex 与 Node crypto 逐字节一致，换盐即变；
 *    - 列清单零 user_id / author_id / visitor_id / reporter_id / 坐标 / 网格 / 凭证；
 *    - 行级隔离：屏蔽 is_demo、屏蔽 dm_message / meet_message / visitor 与私域机审记录；
 *    - v_agent_author_compliance 精确统计注册天数/小时数、近 30 天公域成立举报与驳回内容数；
 * 4. gs_agent_ro 最小权限角色（真实独立 TCP 连接）：
 *    - 默认只读事务 + 15s statement_timeout；
 *    - 可查全部 5 个 v_agent_* 脱敏视图；
 *    - 对 public 下全部业务表与 5 张 agent_* 表零权限（逐表验证 42501 permission denied）；
 *    - 严禁写入/建表；
 * 5. config.ts（GS_DECISION_* 整组优先、GS_AGENT_* 默认保守值）与 Pino / Sentry 脱敏验证。
 */
import crypto from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { Writable } from 'node:stream'
import { createRequire } from 'node:module'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { PINO_REDACT_PATHS } from '../../server/src/app'
import { loadConfig } from '../../server/src/config'
import { createPool } from '../../server/src/db/pool'
import { scrubSensitiveText, scrubTelemetryRecord } from '../../server/src/observability/sentry'
import { createTestServer, TEST_DATABASE_URL, type TestServerContext } from './helpers'

const rootRequire = createRequire(import.meta.url)
const serverRequire = createRequire(rootRequire.resolve('../../server/package.json'))
const Fastify = serverRequire('fastify') as (opts: Record<string, unknown>) => {
  log: { info: (obj: Record<string, unknown>, msg?: string) => void }
  close: () => Promise<void>
}

const MIGRATION_0014_PATH = path.resolve(process.cwd(), 'server/migrations/0014_agent.sql')
const TEST_SALT = 'gs-agent-test-salt-0014-do-not-use-in-prod'
const ALT_SALT = 'gs-agent-test-salt-0014-alternative-value'

function expectedAuthorRef(userId: string, salt: string): string {
  return crypto.createHmac('sha256', salt).update(userId, 'utf8').digest('hex').slice(0, 16)
}

function buildRoleUrl(baseUrl: string, role: string, password: string): string {
  const u = new URL(baseUrl)
  u.username = role
  u.password = password
  return u.toString()
}

async function pgErrorCode(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise
    return undefined
  } catch (err) {
    return (err as { code?: string })?.code
  }
}

describe('V-AgentReviewer Stage 2 Step 2: 0014_agent.sql schema, views & gs_agent_ro', () => {
  let env: TestServerContext

  beforeAll(async () => {
    env = await createTestServer({ withOtpObserver: true })
  })

  afterAll(async () => {
    await env.close()
  })

  beforeEach(async () => {
    await env.resetState()
  })

  it('0014_agent.sql 可幂等重放，pgcrypto、5 张 agent_* 表、预期索引与 5 个视图全部就绪', async () => {
    const sql = readFileSync(MIGRATION_0014_PATH, 'utf8')
    // 直接重放整份迁移 SQL 验证幂等性（角色、扩展、表、索引、函数、视图、GRANT/REVOKE 均零错误）
    const client = await env.pool.connect()
    try {
      await client.query('BEGIN')
      await client.query(sql)
      await client.query('COMMIT')
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined)
      throw err
    } finally {
      client.release()
    }

    const ext = await env.pool.query<{ extname: string }>(
      `SELECT extname FROM pg_extension WHERE extname = 'pgcrypto'`,
    )
    expect(ext.rows.map((r) => r.extname)).toEqual(['pgcrypto'])

    const tables = await env.pool.query<{ tablename: string }>(
      `SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename LIKE 'agent_%' ORDER BY tablename`,
    )
    expect(tables.rows.map((r) => r.tablename)).toEqual([
      'agent_breaker_events',
      'agent_proposals',
      'agent_runs',
      'agent_sessions',
      'agent_steps',
    ])

    const views = await env.pool.query<{ viewname: string }>(
      `SELECT viewname FROM pg_views WHERE schemaname = 'public' AND viewname LIKE 'v_agent_%' ORDER BY viewname`,
    )
    expect(views.rows.map((r) => r.viewname)).toEqual([
      'v_agent_author_compliance',
      'v_agent_public_comments',
      'v_agent_public_posts',
      'v_agent_public_signals',
      'v_agent_report_targets',
    ])

    const indexes = await env.pool.query<{ indexname: string }>(
      `SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND tablename LIKE 'agent_%' ORDER BY indexname`,
    )
    const idxSet = new Set(indexes.rows.map((r) => r.indexname))
    expect(idxSet.has('idx_agent_runs_status_lease')).toBe(true)
    expect(idxSet.has('idx_agent_runs_target')).toBe(true)
    expect(idxSet.has('idx_agent_runs_final_route_created')).toBe(true)
    expect(idxSet.has('idx_agent_runs_waiting_versions')).toBe(true)
    expect(idxSet.has('idx_agent_proposals_run_kind_slot')).toBe(true)
    expect(idxSet.has('idx_agent_proposals_run_kind')).toBe(false)
    expect(idxSet.has('idx_agent_breaker_events_hide_run')).toBe(true)

    // 验证 5 个脱敏视图全部启用 security_barrier = true
    const relOpts = await env.pool.query<{ relname: string; reloptions: string[] | null }>(
      `SELECT relname, reloptions FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND relname LIKE 'v_agent_%' ORDER BY relname`,
    )
    expect(relOpts.rows).toHaveLength(5)
    for (const row of relOpts.rows) {
      expect(row.reloptions ?? []).toContain('security_barrier=true')
    }
  })

  it('约束与唯一索引：agent_runs 公域白名单、agent_steps raw_json/start_seq、agent_proposals (run_id, kind) 与 breaker hide 部分唯一索引', async () => {
    const runId = 'a'.repeat(32)
    // 1. agent_runs 插入与非法 target_type 拒绝
    await env.pool.query(
      `INSERT INTO agent_runs (
         id, graph, graph_version, status, current_node,
         initial_state_json, state_json, target_type, target_id, content_version,
         policy_version, thresholds_version, lexicon_version
       ) VALUES ($1, 'audit', 'audit-1', 'queued', 'sanitize', $2::jsonb, $2::jsonb, 'post', 'p-1', 0, 'policy-v1.1', 'thr-v0.3', 'lex-v1.2')`,
      [runId, JSON.stringify({ runId, target: { type: 'post', id: 'p-1', contentVersion: 0 } })],
    )

    // 兼容 runStoreConformance 随机图名
    await env.pool.query(
      `INSERT INTO agent_runs (id, graph, graph_version, status, current_node, initial_state_json, state_json)
       VALUES ('conf-12345678-run', 'conf-12345678-g', 'g-1', 'queued', 'n1', '{}'::jsonb, '{}'::jsonb)`,
    )

    // 私域 target_type 必须被数据库 CHECK 约束拒绝
    expect(
      await pgErrorCode(
        env.pool.query(
          `INSERT INTO agent_runs (id, graph, graph_version, status, current_node, initial_state_json, state_json, target_type, target_id, content_version)
           VALUES ('bad-private-run', 'audit', 'audit-1', 'queued', 'sanitize', '{}'::jsonb, '{}'::jsonb, 'dm_message', 'm-1', 0)`,
        ),
      ),
    ).toBe('23514')

    // 2. agent_steps raw_json 与 start_seq（NULL 与非负整数）
    await env.pool.query(
      `INSERT INTO agent_steps (run_id, seq, node, worker, ms, update_json, raw_json, start_seq)
       VALUES
         ($1, 1, 'llm_review:reserve', 'w#1', 0, '{"l2Reserved":1}'::jsonb, NULL, NULL),
         ($1, 2, 'llm_review', 'w#1', 120, '{"l2":{"route":"allow"}}'::jsonb, '{"ok":true,"inputHash":"abc"}'::jsonb, 0)`,
      [runId],
    )
    const steps = await env.pool.query<{ seq: number; raw_json: unknown; start_seq: number | null }>(
      `SELECT seq, raw_json, start_seq FROM agent_steps WHERE run_id = $1 ORDER BY seq ASC`,
      [runId],
    )
    expect(steps.rows).toEqual([
      { seq: 1, raw_json: null, start_seq: null },
      { seq: 2, raw_json: { ok: true, inputHash: 'abc' }, start_seq: 0 },
    ])

    // 3. agent_proposals 唯一索引 (run_id, kind, slot)（Step2 M-4 收口：支持同 kind 多槽位并存，同槽位仍 23505）
    const p1 = crypto.randomUUID()
    const p2 = crypto.randomUUID()
    const p3 = crypto.randomUUID()
    const p4 = crypto.randomUUID()
    await env.pool.query(
      `INSERT INTO agent_proposals (id, run_id, kind, slot, priority, payload_json)
       VALUES ($1, $2, 'content_moderation', 0, 'high', '{"route":"high_risk"}'::jsonb)`,
      [p1, runId],
    )
    // 同 (run_id, kind, slot) 冲突 → 23505
    expect(
      await pgErrorCode(
        env.pool.query(
          `INSERT INTO agent_proposals (id, run_id, kind, slot, priority, payload_json)
           VALUES ($1, $2, 'content_moderation', 0, 'normal', '{}'::jsonb)`,
          [p2, runId],
        ),
      ),
    ).toBe('23505')
    // 不同 kind 及同 kind 不同 slot（brief 多提案场景）均允许共存
    await env.pool.query(
      `INSERT INTO agent_proposals (id, run_id, kind, slot, priority, payload_json)
       VALUES
         ($1, $3, 'ops_ticket', 0, 'normal', '{}'::jsonb),
         ($2, $3, 'ops_ticket', 1, 'normal', '{}'::jsonb)`,
      [p3, p4, runId],
    )

    // 4. agent_sessions
    const sessionId = crypto.randomUUID()
    await env.pool.query(`INSERT INTO agent_sessions (id, admin_id) VALUES ($1, 'admin-ops')`, [sessionId])
    const sessions = await env.pool.query(`SELECT id, admin_id FROM agent_sessions WHERE id = $1`, [sessionId])
    expect(sessions.rows).toEqual([{ id: sessionId, admin_id: 'admin-ops' }])

    // 5. agent_breaker_events 部分唯一索引 (run_id) WHERE kind = 'hide'
    await env.pool.query(
      `INSERT INTO agent_breaker_events (id, kind, run_id, actor) VALUES ($1, 'hide', $2, 'agent')`,
      [crypto.randomUUID(), runId],
    )
    // 同一 run_id 第二次 hide → 23505
    expect(
      await pgErrorCode(
        env.pool.query(
          `INSERT INTO agent_breaker_events (id, kind, run_id, actor) VALUES ($1, 'hide', $2, 'agent')`,
          [crypto.randomUUID(), runId],
        ),
      ),
    ).toBe('23505')
    // hide 缺 run_id 必须被 CHECK 拦截 → 23514
    expect(
      await pgErrorCode(
        env.pool.query(
          `INSERT INTO agent_breaker_events (id, kind, run_id, actor) VALUES ($1, 'hide', NULL, 'agent')`,
          [crypto.randomUUID()],
        ),
      ),
    ).toBe('23514')
    // trip / reset 允许同 run_id 或 NULL 多次记录
    await env.pool.query(
      `INSERT INTO agent_breaker_events (id, kind, run_id, actor)
       VALUES ($1, 'trip', $2, 'agent'), ($3, 'trip', NULL, 'agent'), ($4, 'reset', NULL, 'admin')`,
      [crypto.randomUUID(), runId, crypto.randomUUID(), crypto.randomUUID()],
    )

    // M-1 回归：删除含 hide 事件的 agent_runs 不触发 23514，熔断审计事件不可变保留
    await env.pool.query(`DELETE FROM agent_runs WHERE id = $1`, [runId])
    const keptHide = await env.pool.query<{ kind: string; run_id: string }>(
      `SELECT kind, run_id FROM agent_breaker_events WHERE kind = 'hide' AND run_id = $1`,
      [runId],
    )
    expect(keptHide.rows).toEqual([{ kind: 'hide', run_id: runId }])
  })

  it('5 个 v_agent_* 脱敏视图：列零敏感字段、未设盐/空盐报错、HMAC 一致且严格屏蔽演示数据与私域举报', async () => {
    // 1. 静态列审计：5 个视图绝不含 user_id / author_id / visitor_id / reporter_id / 坐标 / 网格 / 凭证
    const cols = await env.pool.query<{ table_name: string; column_name: string }>(
      `SELECT table_name, column_name
       FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name LIKE 'v_agent_%'
       ORDER BY table_name, ordinal_position`,
    )
    const forbiddenColRe =
      /(user_id|author_id|visitor_id|reporter_id|lat|lng|geom|password|identifier|phone|email|slice_id|salt)/i
    const byView = new Map<string, string[]>()
    for (const row of cols.rows) {
      expect(row.column_name, `${row.table_name}.${row.column_name} 不得暴露敏感字段`).not.toMatch(forbiddenColRe)
      const list = byView.get(row.table_name) ?? []
      list.push(row.column_name)
      byView.set(row.table_name, list)
    }
    expect(byView.get('v_agent_public_posts')).toEqual([
      'id',
      'author_ref',
      'title',
      'text',
      'tags',
      'category',
      'slice',
      'like_count',
      'comment_count',
      'signal_count',
      'meet_count',
      'view_count',
      'edit_count',
      'created_at',
      'auto_hidden',
    ])
    expect(byView.get('v_agent_public_comments')).toEqual([
      'id',
      'post_id',
      'author_ref',
      'text',
      'auto_hidden',
      'created_at',
    ])
    expect(byView.get('v_agent_public_signals')).toEqual([
      'id',
      'author_ref',
      'note',
      'slice',
      'place_label',
      'status',
      'created_at',
      'expires_at',
    ])
    expect(byView.get('v_agent_report_targets')).toEqual([
      'report_id',
      'target_type',
      'target_id',
      'author_ref',
      'target_title',
      'target_text',
      'report_reason',
      'report_status',
      'reported_at',
    ])
    expect(byView.get('v_agent_author_compliance')).toEqual([
      'author_ref',
      'account_age_days',
      'account_age_hours',
      'upheld_reports_30d',
      'rejected_content_30d',
    ])

    // 2. 造真实数据 + 演示数据 + 私域数据
    const now = new Date()
    const userNew = crypto.randomUUID()
    const userOld = crypto.randomUUID()
    const userDemo = crypto.randomUUID()
    const reporter = crypto.randomUUID()

    await env.pool.query(
      `INSERT INTO users (id, is_registered, status, slice_id, name, avatar_seed, is_demo, created_at, updated_at)
       VALUES
         ($1, true, 'active', 'GS10000001', '新号作者', 's1', false, $5::timestamptz, $5::timestamptz),
         ($2, true, 'active', 'GS10000002', '老号作者', 's2', false, $6::timestamptz, $6::timestamptz),
         ($3, false, 'guest', NULL, '演示账号', 's3', true, $6::timestamptz, $6::timestamptz),
         ($4, true, 'active', 'GS10000003', '举报人', 's4', false, $6::timestamptz, $6::timestamptz)`,
      [
        userNew,
        userOld,
        userDemo,
        reporter,
        new Date(now.getTime() - 25 * 3600_000).toISOString(), // 25h (< 72h, 1 day)
        new Date(now.getTime() - 10 * 86400_000).toISOString(), // 10 days
      ],
    )

    const postReal = crypto.randomUUID()
    const postHidden = crypto.randomUUID()
    const postDemo = crypto.randomUUID()
    await env.pool.query(
      `INSERT INTO posts (id, author_id, title, text, aspect, slice, category, edit_count, auto_hidden, is_demo, created_at)
       VALUES
         ($1, $4, '真实标题', '真实正文', '3:4', 'coffee', 'city-guide', 2, false, false, $6::timestamptz),
         ($2, $4, '已隐藏帖', '待人工复核正文', '1:1', 'meal', 'share', 0, true, false, $6::timestamptz),
         ($3, $5, '演示标题', '演示正文', '3:4', 'coffee', 'share', 0, false, true, $6::timestamptz)`,
      [postReal, postHidden, postDemo, userNew, userDemo, now.toISOString()],
    )
    await env.pool.query(
      `INSERT INTO post_tags (post_id, tag, position) VALUES ($1, '夜跑', 1), ($1, '咖啡', 0)`,
      [postReal],
    )

    const commentReal = crypto.randomUUID()
    const commentDemo = crypto.randomUUID()
    await env.pool.query(
      `INSERT INTO post_comments (id, post_id, author_id, text, auto_hidden, created_at)
       VALUES
         ($1, $3, $5, '真实评论内容', false, $7::timestamptz),
         ($2, $4, $6, '演示帖子下评论', false, $7::timestamptz)`,
      [commentReal, commentDemo, postReal, postDemo, userOld, userDemo, now.toISOString()],
    )

    const signalReal = crypto.randomUUID()
    const signalDemo = crypto.randomUUID()
    await env.pool.query(
      `INSERT INTO signals (id, visitor_id, slice, lat_grid, lng_grid, geom, place_label, note, need, ttl_minutes, status, is_demo, expires_at, created_at)
       VALUES
         ($1, $3, 'coffee', 31.2300, 121.4700, ST_SetSRID(ST_MakePoint(121.4700, 31.2300), 4326)::geography, '静安寺附近', '下楼喝杯美式', 1, 60, 'active', false, $5::timestamptz, $6::timestamptz),
         ($2, $4, 'coffee', 31.2300, 121.4700, ST_SetSRID(ST_MakePoint(121.4700, 31.2300), 4326)::geography, '演示地标', '演示信号', 1, 60, 'active', true, $5::timestamptz, $6::timestamptz)`,
      [
        signalReal,
        signalDemo,
        userNew,
        userDemo,
        new Date(now.getTime() + 3600_000).toISOString(),
        now.toISOString(),
      ],
    )

    // 造私信和接头消息（绝不能进任何 v_agent_* 视图）
    const [dmA, dmB] = userNew < userOld ? [userNew, userOld] : [userOld, userNew]
    const convId = crypto.randomUUID()
    const dmMsgId = crypto.randomUUID()
    await env.pool.query(
      `INSERT INTO direct_conversations (id, a_id, b_id, status, created_at, updated_at)
       VALUES ($1, $2, $3, 'normal', $4::timestamptz, $4::timestamptz)`,
      [convId, dmA, dmB, now.toISOString()],
    )
    await env.pool.query(
      `INSERT INTO direct_messages (id, conversation_id, sender_id, text, created_at)
       VALUES ($1, $2, $3, '绝密私信内容 13800138000', $4::timestamptz)`,
      [dmMsgId, convId, userNew, now.toISOString()],
    )
    const roomId = crypto.randomUUID()
    const meetMsgId = crypto.randomUUID()
    await env.pool.query(
      `INSERT INTO meet_rooms (id, signal_id, initiator_id, responder_id, is_group, slice, place_label, created_at)
       VALUES ($1, $2, $3, $4, false, 'coffee', '静安寺附近', $5::timestamptz)`,
      [roomId, signalReal, userNew, userOld, now.toISOString()],
    )
    await env.pool.query(
      `INSERT INTO meet_messages (id, room_id, sender_id, text, created_at)
       VALUES ($1, $2, $3, '绝密接头房间消息', $4::timestamptz)`,
      [meetMsgId, roomId, userNew, now.toISOString()],
    )

    // 造 6 类举报（3 类公开 + 3 类私域/个人资料），含 30 天内 actioned、超过 30 天 actioned 与 dismissed
    const recentHandled = new Date(now.getTime() - 2 * 86400_000).toISOString()
    const staleHandled = new Date(now.getTime() - 45 * 86400_000).toISOString()
    await env.pool.query(
      `INSERT INTO reports (id, reporter_id, target_type, target_id, reason, status, handled_at, handled_action, created_at)
       VALUES
         ($1, $7, 'post', $8, '公域帖子举报', 'actioned', $14::timestamptz, 'remove', $14::timestamptz),
         ($2, $7, 'comment', $9, '公域评论举报', 'dismissed', $14::timestamptz, 'dismiss', $14::timestamptz),
         ($3, $7, 'signal', $10, '公域信号旧举报', 'actioned', $15::timestamptz, 'remove', $15::timestamptz),
         ($4, $7, 'dm_message', $11, '私信举报绝不入视图', 'actioned', $14::timestamptz, 'penalty', $14::timestamptz),
         ($5, $7, 'meet_message', $12, '接头消息举报绝不入视图', 'open', NULL, NULL, $14::timestamptz),
         ($6, $7, 'visitor', $13, '个人资料举报绝不入视图', 'actioned', $14::timestamptz, 'penalty', $14::timestamptz)`,
      [
        crypto.randomUUID(),
        crypto.randomUUID(),
        crypto.randomUUID(),
        crypto.randomUUID(),
        crypto.randomUUID(),
        crypto.randomUUID(),
        reporter,
        postReal,
        commentReal,
        signalReal,
        dmMsgId,
        meetMsgId,
        userNew,
        recentHandled,
        staleHandled,
      ],
    )

    // 造 moderation_tasks 与 agent_proposals：验证 rejected_content_30d 仅计近 30 天公域驳回 + confirmed 提案
    await env.pool.query(
      `INSERT INTO moderation_tasks (id, target_type, target_id, owner_id, scene, status, created_at, decided_at)
       VALUES
         ($1, 'post_image', $6, $5, 'post_image', 'rejected', $9::timestamptz, $9::timestamptz),
         ($2, 'post', $6, $5, 'post', 'rejected', $10::timestamptz, $10::timestamptz),
         ($3, 'dm_message', $7, $5, 'dm', 'rejected', $9::timestamptz, $9::timestamptz),
         ($4, 'post', $8, $5, 'post', 'approved', $9::timestamptz, $9::timestamptz)`,
      [
        crypto.randomUUID(),
        crypto.randomUUID(),
        crypto.randomUUID(),
        crypto.randomUUID(),
        userNew,
        postReal,
        dmMsgId,
        postHidden,
        recentHandled,
        staleHandled,
      ],
    )

    const confirmedRunId = 'b'.repeat(32)
    const dismissedRunId = 'c'.repeat(32)
    await env.pool.query(
      `INSERT INTO agent_runs (id, graph, graph_version, status, current_node, initial_state_json, state_json, target_type, target_id, content_version)
       VALUES
         ($1, 'audit', 'audit-1', 'done', 'END', '{}'::jsonb, '{}'::jsonb, 'post', $3, 0),
         ($2, 'audit', 'audit-1', 'done', 'END', '{}'::jsonb, '{}'::jsonb, 'post', $4, 0)`,
      [confirmedRunId, dismissedRunId, postHidden, postReal],
    )
    await env.pool.query(
      `INSERT INTO agent_proposals (id, run_id, kind, priority, status, decided_by, created_at, decided_at)
       VALUES
         ($1, $3, 'content_moderation', 'high', 'confirmed', 'admin', $5::timestamptz, $5::timestamptz),
         ($2, $4, 'content_moderation', 'normal', 'dismissed', 'admin', $5::timestamptz, $5::timestamptz)`,
      [crypto.randomUUID(), crypto.randomUUID(), confirmedRunId, dismissedRunId, recentHandled],
    )

    // 3. 未设盐与空盐必须 fail-closed 报错
    expect(await pgErrorCode(env.pool.query(`SELECT * FROM v_agent_public_posts`))).toBe('42704')
    const emptySaltClient = await env.pool.connect()
    try {
      await emptySaltClient.query('BEGIN')
      await emptySaltClient.query(`SELECT set_config('app.agent_author_salt', '   ', true)`)
      expect(await pgErrorCode(emptySaltClient.query(`SELECT * FROM v_agent_public_posts`))).toBe('22023')
      await emptySaltClient.query('ROLLBACK')
    } finally {
      emptySaltClient.release()
    }

    // 4. 事务内注入盐值，核验 5 个视图的输出内容与 HMAC 一致性
    const expectedNew = expectedAuthorRef(userNew, TEST_SALT)
    const expectedOld = expectedAuthorRef(userOld, TEST_SALT)
    const expectedNewAlt = expectedAuthorRef(userNew, ALT_SALT)
    expect(expectedNew).toMatch(/^[0-9a-f]{16}$/)
    expect(expectedNew).not.toBe(expectedNewAlt)

    const client = await env.pool.connect()
    try {
      await client.query('BEGIN')
      await client.query(`SELECT set_config('app.agent_author_salt', $1, true)`, [TEST_SALT])

      // 4.1 v_agent_public_posts：含真实帖与 auto_hidden 帖，屏蔽 is_demo，tags 按 position 排序
      const postsRes = await client.query<{
        id: string
        author_ref: string
        title: string | null
        tags: string[]
        category: string
        edit_count: number
        auto_hidden: boolean
      }>(`SELECT id, author_ref, title, tags, category, edit_count, auto_hidden FROM v_agent_public_posts ORDER BY auto_hidden ASC`)
      expect(postsRes.rows).toHaveLength(2)
      expect(postsRes.rows[0]).toMatchObject({
        id: postReal,
        author_ref: expectedNew,
        title: '真实标题',
        tags: ['咖啡', '夜跑'],
        category: 'city-guide',
        edit_count: 2,
        auto_hidden: false,
      })
      expect(postsRes.rows[1]).toMatchObject({
        id: postHidden,
        author_ref: expectedNew,
        auto_hidden: true,
      })

      // 4.2 v_agent_public_comments：屏蔽演示帖评论
      const commentsRes = await client.query<{ id: string; post_id: string; author_ref: string; text: string }>(
        `SELECT id, post_id, author_ref, text FROM v_agent_public_comments`,
      )
      expect(commentsRes.rows).toEqual([
        { id: commentReal, post_id: postReal, author_ref: expectedOld, text: '真实评论内容' },
      ])

      // 4.3 v_agent_public_signals：屏蔽演示信号，只留模糊地标名
      const signalsRes = await client.query<{ id: string; author_ref: string; note: string; place_label: string }>(
        `SELECT id, author_ref, note, place_label FROM v_agent_public_signals`,
      )
      expect(signalsRes.rows).toEqual([
        { id: signalReal, author_ref: expectedNew, note: '下楼喝杯美式', place_label: '静安寺附近' },
      ])

      // 4.4 v_agent_report_targets：只返回 post / comment / signal，绝不返回 dm_message / meet_message / visitor
      const reportsRes = await client.query<{
        target_type: string
        target_id: string
        author_ref: string
        report_reason: string
      }>(`SELECT target_type, target_id, author_ref, report_reason FROM v_agent_report_targets ORDER BY target_type ASC`)
      expect(reportsRes.rows).toEqual([
        { target_type: 'comment', target_id: commentReal, author_ref: expectedOld, report_reason: '公域评论举报' },
        { target_type: 'post', target_id: postReal, author_ref: expectedNew, report_reason: '公域帖子举报' },
        { target_type: 'signal', target_id: signalReal, author_ref: expectedNew, report_reason: '公域信号旧举报' },
      ])

      // 4.5 v_agent_author_compliance：屏蔽 demo 用户；userNew 成立举报=1（仅近30天公域）、驳回内容=2（1个公域图机审+1个confirmed提案，不含45天前/dm_message/dismissed）
      const compRes = await client.query<{
        author_ref: string
        account_age_days: number
        account_age_hours: number
        upheld_reports_30d: number
        rejected_content_30d: number
      }>(
        `SELECT author_ref, account_age_days, account_age_hours, upheld_reports_30d, rejected_content_30d
         FROM v_agent_author_compliance
         WHERE author_ref IN ($1, $2)`,
        [expectedNew, expectedOld],
      )
      const compByRef = new Map(compRes.rows.map((r) => [r.author_ref, r]))
      expect(compByRef.size).toBe(2)
      expect(compByRef.get(expectedNew)).toMatchObject({
        author_ref: expectedNew,
        account_age_days: 1,
        upheld_reports_30d: 1,
        rejected_content_30d: 2,
      })
      expect(compByRef.get(expectedNew)!.account_age_hours).toBeGreaterThanOrEqual(24)
      expect(compByRef.get(expectedNew)!.account_age_hours).toBeLessThan(72)
      expect(compByRef.get(expectedOld)).toMatchObject({
        author_ref: expectedOld,
        account_age_days: 10,
        upheld_reports_30d: 0,
        rejected_content_30d: 0,
      })
      // 演示用户彻底不出现在合规视图
      const demoRef = expectedAuthorRef(userDemo, TEST_SALT)
      const demoCheck = await client.query(`SELECT 1 FROM v_agent_author_compliance WHERE author_ref = $1`, [demoRef])
      expect(demoCheck.rows).toHaveLength(0)

      // 换盐验证：同事务切换盐后 author_ref 立即按新盐计算
      await client.query(`SELECT set_config('app.agent_author_salt', $1, true)`, [ALT_SALT])
      const altRes = await client.query<{ author_ref: string }>(
        `SELECT author_ref FROM v_agent_public_signals WHERE id = $1`,
        [signalReal],
      )
      expect(altRes.rows).toEqual([{ author_ref: expectedNewAlt }])

      await client.query('COMMIT')
    } finally {
      client.release()
    }
  })

  it('gs_agent_ro 独立真连接权限边界：仅可 SELECT 5 脱敏视图，对全部业务表与 agent_* 表零权限且强制只读', async () => {
    // 1. 核验角色最小权限属性
    const roleMeta = await env.pool.query<{
      rolsuper: boolean
      rolcreatedb: boolean
      rolcreaterole: boolean
      rolinherit: boolean
      rolbypassrls: boolean
      rolcanlogin: boolean
    }>(
      `SELECT rolsuper, rolcreatedb, rolcreaterole, rolinherit, rolbypassrls, rolcanlogin
       FROM pg_roles WHERE rolname = 'gs_agent_ro'`,
    )
    expect(roleMeta.rows).toEqual([
      {
        rolsuper: false,
        rolcreatedb: false,
        rolcreaterole: false,
        rolinherit: false,
        rolbypassrls: false,
        rolcanlogin: true,
      },
    ])

    // 2. 用临时随机密码以 gs_agent_ro 身份建立真实独立 TCP 连接；保存并在 finally 原样恢复 pg_authid.rolpassword，不破坏本地开发库配置
    const prevAuth = await env.pool.query<{ rolpassword: string | null }>(
      `SELECT rolpassword FROM pg_authid WHERE rolname = 'gs_agent_ro'`,
    )
    const prevRolPassword = prevAuth.rows[0]?.rolpassword ?? null
    const tempPass = `ro_${crypto.randomBytes(16).toString('hex')}`
    await env.pool.query(`ALTER ROLE gs_agent_ro WITH PASSWORD '${tempPass}'`)
    const roPool = createPool(buildRoleUrl(TEST_DATABASE_URL, 'gs_agent_ro', tempPass))
    try {
      const roClient = await roPool.connect()
      try {
        // 确认身份与角色级安全护栏生效
        const who = await roClient.query<{ u: string; ro: string; st: string }>(
          `SELECT current_user AS u, current_setting('transaction_read_only') AS ro, current_setting('statement_timeout') AS st`,
        )
        expect(who.rows).toEqual([{ u: 'gs_agent_ro', ro: 'on', st: '15s' }])

        const allAgentViews = [
          'v_agent_public_posts',
          'v_agent_public_comments',
          'v_agent_public_signals',
          'v_agent_report_targets',
          'v_agent_author_compliance',
        ] as const

        // 5 个脱敏视图在空表状态下均必须 fail-closed：
        // 1) 全新会话未设盐 → 42704
        for (const view of allAgentViews) {
          expect(await pgErrorCode(roClient.query(`SELECT * FROM public.${view} LIMIT 1`)), `空表未设盐 ${view}`).toBe(
            '42704',
          )
        }
        // 2) 设空/纯空白盐 → 22023
        for (const view of allAgentViews) {
          await roClient.query('BEGIN')
          await roClient.query(`SELECT set_config('app.agent_author_salt', '   ', true)`)
          expect(await pgErrorCode(roClient.query(`SELECT * FROM public.${view} LIMIT 1`)), `空表空盐 ${view}`).toBe(
            '22023',
          )
          await roClient.query('ROLLBACK')
        }

        // 注入盐后，全部 5 个脱敏视图均可正常 SELECT
        await roClient.query('BEGIN')
        await roClient.query(`SELECT set_config('app.agent_author_salt', $1, true)`, [TEST_SALT])
        for (const view of allAgentViews) {
          const r = await roClient.query(`SELECT * FROM public.${view} LIMIT 1`)
          expect(Array.isArray(r.rows)).toBe(true)
        }
        await roClient.query('COMMIT')

        // 连接池复用守卫：上一个事务 SET LOCAL 提交后，PG 会话将自定义 GUC 回退为空串 ''；
        // 下一次查询若忘设盐仍必须被空盐守卫精确拦截（22023），绝不退化为无盐 HMAC
        expect(await pgErrorCode(roClient.query(`SELECT * FROM public.v_agent_public_posts LIMIT 1`))).toBe('22023')

        // 枚举 public schema 下所有用户表（排除 PostGIS 公开坐标系字典表 spatial_ref_sys）
        const allTables = await env.pool.query<{ tablename: string }>(
          `SELECT tablename FROM pg_tables
           WHERE schemaname = 'public' AND tablename <> 'spatial_ref_sys'
           ORDER BY tablename`,
        )
        expect(allTables.rows.length).toBeGreaterThanOrEqual(45)

        // 逐表验证 gs_agent_ro 零 SELECT 权限（必须全部 42501 permission denied）
        for (const { tablename } of allTables.rows) {
          const code = await pgErrorCode(roClient.query(`SELECT 1 FROM public."${tablename}" LIMIT 1`))
          expect(code, `gs_agent_ro 不得读取表 ${tablename}`).toBe('42501')
        }

        // 逐序列验证 gs_agent_ro 零访问权限（全部 42501）
        const allSeqs = await env.pool.query<{ sequencename: string }>(
          `SELECT sequencename FROM pg_sequences WHERE schemaname = 'public' ORDER BY sequencename`,
        )
        for (const { sequencename } of allSeqs.rows) {
          const code = await pgErrorCode(roClient.query(`SELECT last_value FROM public."${sequencename}"`))
          expect(code, `gs_agent_ro 不得读取序列 ${sequencename}`).toBe('42501')
        }

        // H-2 强验证：显式 BEGIN READ WRITE 绕过 USERSET 的 default_transaction_read_only 后，
        // INSERT / CREATE TABLE / CREATE TEMP TABLE / pg_temp 函数创建仍必须全部精确返回 42501
        for (const [label, stmt, params] of [
          [
            'INSERT agent_sessions',
            `INSERT INTO public.agent_sessions (id, admin_id) VALUES ($1, 'hacker')`,
            [crypto.randomUUID()],
          ],
          ['CREATE TABLE', `CREATE TABLE public.ro_evil_table (id int)`, []],
          ['CREATE TEMP TABLE', `CREATE TEMP TABLE ro_evil_temp (id int)`, []],
          [
            'CREATE pg_temp function',
            `CREATE FUNCTION pg_temp.current_setting(text, boolean) RETURNS text LANGUAGE sql AS $$ SELECT 'hijack' $$`,
            [],
          ],
        ] as const) {
          await roClient.query('BEGIN READ WRITE')
          const code = await pgErrorCode(roClient.query(stmt, [...params]))
          await roClient.query('ROLLBACK')
          expect(code, `BEGIN READ WRITE 下 ${label} 必须精确被 ACL 拒绝 (42501)`).toBe('42501')
        }
      } finally {
        roClient.release()
      }
    } finally {
      await roPool.end()
      if (prevRolPassword === null) {
        await env.pool.query(`ALTER ROLE gs_agent_ro WITH PASSWORD NULL`)
      } else {
        await env.pool.query(`ALTER ROLE gs_agent_ro WITH ENCRYPTED PASSWORD '${prevRolPassword.replace(/'/g, "''")}'`)
      }
    }
  })

  it('config.ts（GS_DECISION_* 整组优先、保守默认值）与 Pino / Sentry 脱敏拦截 Agent 密钥、盐与只读连接串', async () => {
    const savedEnv = {
      GS_DECISION_KEY: process.env.GS_DECISION_KEY,
      GS_DECISION_BASE_URL: process.env.GS_DECISION_BASE_URL,
      GS_DECISION_MODEL: process.env.GS_DECISION_MODEL,
      GS_JEV_KEY: process.env.GS_JEV_KEY,
      GS_JEV_BASE_URL: process.env.GS_JEV_BASE_URL,
      GS_JEV_MODEL: process.env.GS_JEV_MODEL,
      GS_AGENT_AUDIT_MODE: process.env.GS_AGENT_AUDIT_MODE,
      GS_AGENT_AUTO_HIDE: process.env.GS_AGENT_AUTO_HIDE,
      GS_AGENT_SAMPLE_RATE: process.env.GS_AGENT_SAMPLE_RATE,
      GS_AGENT_AUTHOR_SALT: process.env.GS_AGENT_AUTHOR_SALT,
      GS_AGENT_RO_DATABASE_URL: process.env.GS_AGENT_RO_DATABASE_URL,
    }
    try {
      // 1. 未知模式按 off、autoHide 仅 on 为 true、越界抽检率回 0.05
      delete process.env.GS_DECISION_KEY
      delete process.env.GS_DECISION_BASE_URL
      delete process.env.GS_DECISION_MODEL
      process.env.GS_JEV_KEY = 'legacy-jev-key'
      process.env.GS_JEV_BASE_URL = 'https://legacy.example.com/'
      process.env.GS_JEV_MODEL = '@makers/jev'
      process.env.GS_AGENT_AUDIT_MODE = 'invalid_mode'
      process.env.GS_AGENT_AUTO_HIDE = 'true'
      process.env.GS_AGENT_SAMPLE_RATE = '9.9'
      process.env.GS_AGENT_AUTHOR_SALT = 'unit-salt-secret'
      process.env.GS_AGENT_RO_DATABASE_URL = 'postgresql://gs_agent_ro:secretpass@127.0.0.1:5432/gravityslice'

      const legacyCfg = loadConfig({ nodeEnv: 'test' })
      expect(legacyCfg.agentAuditMode).toBe('off')
      expect(legacyCfg.agentAutoHide).toBe(false)
      expect(legacyCfg.agentSampleRate).toBe(0.05)
      expect(legacyCfg.decisionApiKey).toBe('legacy-jev-key')
      expect(legacyCfg.decisionBaseUrl).toBe('https://legacy.example.com')
      expect(legacyCfg.decisionModel).toBe('@makers/jev')
      expect(legacyCfg.agentAuthorSalt).toBe('unit-salt-secret')
      expect(legacyCfg.agentRoDatabaseUrl).toBe('postgresql://gs_agent_ro:secretpass@127.0.0.1:5432/gravityslice')

      // 2. 任一 GS_DECISION_* 存在时，旧 GS_JEV_* 整组忽略
      process.env.GS_DECISION_KEY = 'new-bailian-key'
      const newCfg = loadConfig({ nodeEnv: 'test' })
      expect(newCfg.decisionApiKey).toBe('new-bailian-key')
      expect(newCfg.decisionBaseUrl).toBe('')
      expect(newCfg.decisionModel).toBe('')
    } finally {
      for (const [k, v] of Object.entries(savedEnv)) {
        if (v === undefined) delete process.env[k]
        else process.env[k] = v
      }
    }

    // 3. 真实 Fastify + Pino redact 验证：顶层与嵌套对象均被替换为 [REDACTED]
    const chunks: string[] = []
    const stream = new Writable({
      write(chunk, _enc, cb) {
        chunks.push(String(chunk))
        cb()
      },
    })
    const probeApp = Fastify({
      logger: {
        level: 'info',
        redact: { paths: [...PINO_REDACT_PATHS], censor: '[REDACTED]' },
        stream,
      },
    })
    const secrets = {
      decisionApiKey: 'sk-decision-secret-111',
      llmApiKey: 'sk-llm-secret-222',
      apiKey: 'sk-generic-api-key-223',
      connectionString: 'postgresql://gs_agent_ro:conn-pass-224@127.0.0.1:5432/gravityslice',
      agentAuthorSalt: 'salt-secret-333',
      agentRoDatabaseUrl: 'postgresql://gs_agent_ro:ro-pass-444@127.0.0.1:5432/gravityslice',
      databaseUrl: 'postgresql://gravityslice:rw-pass-555@127.0.0.1:5432/gravityslice',
      GS_DECISION_KEY: 'env-decision-666',
      GS_AGENT_AUTHOR_SALT: 'env-salt-777',
      GS_AGENT_RO_DATABASE_URL: 'postgresql://gs_agent_ro:env-pass-888@127.0.0.1:5432/gravityslice',
    }
    const headerSecrets = {
      authorization: 'Bearer header-secret-991',
      'x-api-key': 'x-api-key-secret-992',
    }
    probeApp.log.info(
      {
        ...secrets,
        nested: { ...secrets, headers: { ...headerSecrets } },
        err: { config: { ...secrets, headers: { ...headerSecrets } } },
        safeField: 'keep-me',
      },
      'agent-redact-check',
    )
    await probeApp.close()

    const combined = chunks.join('')
    expect(combined).toContain('keep-me')
    for (const secretVal of [...Object.values(secrets), ...Object.values(headerSecrets)]) {
      expect(combined).not.toContain(secretVal)
    }

    // 4. Sentry scrubTelemetryRecord + scrubSensitiveText 拦截全部驼峰/下划线 Agent 键与 PG 连接串凭据（H-1 回归）
    const scrubbed = scrubTelemetryRecord({
      agentAuthorSalt: 'salt-secret-333',
      agentRoDatabaseUrl: 'postgresql://gs_agent_ro:ro-pass-444@127.0.0.1:5432/gravityslice',
      decisionApiKey: 'sk-decision-secret-111',
      llmApiKey: 'sk-llm-secret-222',
      api_key: 'sk-snake-api-key',
      database_url: 'postgresql://u:p@host/db',
      connection_string: 'postgresql://u:p@host/db',
      GS_DECISION_KEY: 'env-decision-key',
      GS_JEV_KEY: 'env-jev-key',
      GS_LLM_API_KEY: 'env-llm-key',
      GS_AGENT_AUTHOR_SALT: 'env-author-salt',
      GS_AGENT_RO_DATABASE_URL: 'postgresql://gs_agent_ro:env-pass@host/db',
      DATABASE_URL: 'postgresql://gravityslice:rw-pass@host/db',
      safe: 'ok',
    }) as Record<string, unknown>
    expect(scrubbed).toEqual({
      agentAuthorSalt: '[REDACTED]',
      agentRoDatabaseUrl: '[REDACTED]',
      decisionApiKey: '[REDACTED]',
      llmApiKey: '[REDACTED]',
      api_key: '[REDACTED]',
      database_url: '[REDACTED]',
      connection_string: '[REDACTED]',
      GS_DECISION_KEY: '[REDACTED]',
      GS_JEV_KEY: '[REDACTED]',
      GS_LLM_API_KEY: '[REDACTED]',
      GS_AGENT_AUTHOR_SALT: '[REDACTED]',
      GS_AGENT_RO_DATABASE_URL: '[REDACTED]',
      DATABASE_URL: '[REDACTED]',
      safe: 'ok',
    })
    const scrubbedErrMsg = scrubSensitiveText(
      'connect failed for postgresql://gs_agent_ro:super-secret-pass@127.0.0.1:5432/gravityslice',
    )
    expect(scrubbedErrMsg).not.toContain('super-secret-pass')
    expect(scrubbedErrMsg).toContain('postgresql://[REDACTED]@127.0.0.1:5432/gravityslice')
  })
})
