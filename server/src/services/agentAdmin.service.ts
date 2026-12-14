/**
 * V-AgentReviewer 管理后台核心服务（Stage 2 Step 6）。
 *
 * 真相源：
 *  - `/Users/zy/Personal/aegis-reviewer/docs/HOST-INTEGRATION.md` §3.3–§3.4、§6、§9–§10
 *  - `/Users/zy/Personal/aegis-reviewer/docs/data/v-agent-reviewer.md` §8、§9.2
 *  - `server/migrations/0014_agent.sql` & `0015_agent_proposals_slot.sql`
 *
 * 核心设计说明（docs/LEARNING.md §2）：
 * 1. 人工裁决两阶段状态机与并发 CAS 防竞态（HOST-INTEGRATION §3.4 & Step4 L-2）：
 *    - `decideProposal` / `resumeRun` 严格先调 `runtime.resume(runId, structuredDecision, operator)` 执行
 *      PG 原子 CAS（`WHERE id = $1 AND status = 'waiting_human' AND step_count = $seen`），仅单一胜者返回
 *      `'accepted'`、其余并发请求直接返回 `409 conflict`（且绝不覆盖胜者的 `decision_note`）；
 *    - 胜者**绝不**在 `execute` 节点执行前提前把 `agent_proposals.status` 置为 `confirmed`/`dismissed`，
 *      仅将自由文本备注写入 `agent_proposals.decision_note`（绝不夹带进 `resume` 决定对象与 `agent_steps.raw_json`），
 *      再调 `enqueuer.xaddRun(runId, graph)` 重投 Redis Stream，由 worker 在 `execute` 副作用事务内原子翻转状态并落盘；
 * 2. 键集游标分页与 PG 微秒精度保真：
 *    - 运行列表走 `idx_agent_runs_created_id (created_at DESC, id DESC)`，待审提案队列走部分索引
 *      `idx_agent_proposals_pending_queue (priority ASC, created_at ASC, id ASC) WHERE status = 'pending'`；
 *    - 游标经 `HMAC-SHA256(authPepper)` 签名并绑定筛选条件作用域，且直接编码 PG `created_at::text`
 *      保留 6 位微秒精度，规避 JS `Date` 毫秒截断导致的同毫秒翻页丢行/重行；
 * 3. `brief` / `ask` 安全输入边界与输出脱敏（HOST-INTEGRATION §3.3 & §9）：
 *    - 建运行前直接调用核心 `initialBriefState` / `initialAskState` 校验（失败统一映射 400）；
 *    - `ask` 仅接受管理员 1–500 字手写问题，严格拒绝额外字段且绝不拼接 UGC 正文；
 *    - 管理端运行详情视图剥离中间未核对的 `draft`（仅展示过 `output_gate`/`cite_check` 后的 `answer`/`brief`）；
 * 4. 录制 JSONL 导出与回放自洽（HOST-INTEGRATION §6）：
 *    - 按 `agent_runs.initial_state_json` 与 `agent_steps`（`seq ASC`，`NULL` 省略 `raw`/`startSeq`）拼装
 *      `format = RECORDING_FORMAT` 的标准 `Recording`，单行 `{ id, recording }` JSONL 输出，可直接喂给 `replayAny`；
 * 5. 方案 B 熔断复位串行化：
 *    - `resetBreaker` 在 PG 事务内获取与 `AuditHost.breakerAndHide` 同一把事务级咨询锁
 *      `pg_advisory_xact_lock(AGENT_BREAKER_LOCK_KEY)`，彻底消除并发熔断与复位竞态；未处于 `tripped` 时返回 409。
 */
import crypto from 'node:crypto'
import type { FastifyBaseLogger } from 'fastify'
import type { Pool } from 'pg'
import {
  ASK_GRAPH,
  BRIEF_GRAPH,
  PUBLIC_TARGET_TYPES,
  RECORDING_FORMAT,
  initialAskState,
  initialBriefState,
  type AskHumanDecision,
  type AuditHumanDecision,
  type BriefGoal,
  type BriefHumanDecision,
  type GraphDef,
  type GraphRuntime,
  type Recording,
  type RunStatus,
  type StepRecord,
} from 'aegis-reviewer'
import { DataError } from '@/data/errors'

import {
  AGENT_BREAKER_LOCK_KEY,
  AGENT_BREAKER_MAX_HIDES,
  AGENT_BREAKER_MAX_RATIO,
  AGENT_BREAKER_MIN_PUBLISHED_FOR_RATIO,
  AGENT_BREAKER_WINDOW_MS,
} from '../agent/auditHost'
import type { AuditEnqueuer } from '../agent/auditEnqueue'
import type { AgentRuntimeBundle } from '../agent/bootstrap'
import { readAgentHealthSnapshot, type AgentHealthSnapshot } from '../agent/covering'
import type { PgTx } from '../agent/pgRunStore'
import type { ServerConfig } from '../config'
import { withTransaction } from '../db/pool'
import type { RedisClient } from '../redis/client'
import { signCursor, verifyCursor } from './plaza.shared'
import { isUuid, toIso, toIsoRequired } from './signal.shared'

const PUBLIC_TARGET_SET: ReadonlySet<string> = new Set(PUBLIC_TARGET_TYPES)
const PROPOSAL_KINDS = new Set(['content_moderation', 'collection', 'announcement', 'ops_ticket'])
const PROPOSAL_STATUSES = new Set(['pending', 'confirmed', 'dismissed'])
const PROPOSAL_PRIORITIES = new Set(['high', 'normal'])
const RUN_GRAPHS = new Set(['audit', 'brief', 'ask'])
const RUN_STATUSES = new Set(['queued', 'running', 'waiting_human', 'done', 'failed'])
const FINAL_ROUTES = new Set(['allow', 'escalate', 'high_risk', 'skipped'])

const DEFAULT_PAGE_LIMIT = 20
const MAX_PAGE_LIMIT = 50
const MAX_DECISION_NOTE_LENGTH = 500
const MAX_RESUME_NOTES_ENTRIES = 20
const TRIGGER_RATE_WINDOW_MS = 60_000
const TRIGGER_RATE_LIMIT = 60
const PG_SQLSTATE_RE = /^[0-9A-Z]{5}$/

function isStorageOrInfraError(err: unknown): boolean {
  if (!(err instanceof Error)) return false
  const code = (err as { code?: unknown }).code
  if (typeof code === 'string') {
    if (PG_SQLSTATE_RE.test(code)) return true
    if (code.startsWith('ECONN') || code === 'ETIMEDOUT' || code === 'EPIPE' || code === 'EHOSTUNREACH') {
      return true
    }
  }
  if (err.name === 'TimeoutError' || err.name === 'DatabaseError') return true
  return false
}

export type ProposalKind = 'content_moderation' | 'collection' | 'announcement' | 'ops_ticket'
export type ProposalStatus = 'pending' | 'confirmed' | 'dismissed'
export type ProposalPriority = 'high' | 'normal'

export interface AgentProposalSummary {
  id: string
  runId: string
  kind: ProposalKind
  slot: number
  priority: ProposalPriority
  status: ProposalStatus
  payload: unknown
  decidedBy: string | null
  decisionNote: string | null
  mark: 'false_positive' | 'false_negative' | null
  createdAt: string
  decidedAt: string | null
  run: {
    graph: string
    graphVersion: string
    status: RunStatus
    targetType: string | null
    targetId: string | null
    contentVersion: number | null
    finalRoute: string | null
  }
}

export interface AgentProposalDetail extends AgentProposalSummary {
  runDetail: {
    id: string
    graph: string
    graphVersion: string
    status: RunStatus
    currentNode: string
    stepCount: number
    attempts: number
    finalRoute: string | null
    failed: boolean
    answer: { source: string; text: string } | null
    brief: { source: string; text: string } | null
    createdAt: string
    updatedAt: string
  }
  siblingProposals: Array<{
    id: string
    kind: ProposalKind
    slot: number
    priority: ProposalPriority
    status: ProposalStatus
    decidedBy: string | null
    decisionNote: string | null
    createdAt: string
    decidedAt: string | null
  }>
}

export interface AgentRunSummary {
  id: string
  graph: string
  graphVersion: string
  status: RunStatus
  currentNode: string
  stepCount: number
  attempts: number
  targetType: string | null
  targetId: string | null
  contentVersion: number | null
  policyVersion: string | null
  thresholdsVersion: string | null
  lexiconVersion: string | null
  models: Record<string, unknown>
  tokens: Record<string, unknown>
  firstRoute: string | null
  finalRoute: string | null
  failed: boolean
  sampled: boolean
  lastError: string | null
  createdAt: string
  updatedAt: string
}

export interface AgentStepView {
  seq: number
  node: string
  worker: string
  ms: number
  update: unknown
  startSeq: number | null
  createdAt: string
}

export interface AgentRunDetail extends AgentRunSummary {
  state: unknown
  interrupt: unknown | null
  steps: AgentStepView[]
  proposals: Array<{
    id: string
    kind: ProposalKind
    slot: number
    priority: ProposalPriority
    status: ProposalStatus
    decidedBy: string | null
    decisionNote: string | null
    mark: 'false_positive' | 'false_negative' | null
    createdAt: string
    decidedAt: string | null
  }>
}

export interface AgentBreakerView {
  state: 'closed' | 'tripped'
  window: {
    windowMinutes: number
    hides: number
    published: number
    maxHides: number
    minPublishedForRatio: number
    maxRatio: number
  }
  lastTripAt: string | null
  lastResetAt: string | null
  lastResetBy: string | null
  recentEvents: Array<{
    id: string
    kind: 'hide' | 'trip' | 'reset'
    runId: string | null
    actor: string
    createdAt: string
  }>
}

export interface AgentAdminHealthView extends AgentHealthSnapshot {
  checkedAt: string
  thresholds: {
    heartbeatStaleS: number
    maxLagS: number
  }
  queues: {
    queuedRuns: number
    runningRuns: number
    waitingHumanRuns: number
    pendingProposals: number
    pendingHighProposals: number
  }
  metrics24h: {
    totalRuns: number
    deadLetterRuns: number
    retryRuns: number
    overflowAllowRuns: number
  }
  worker: {
    embeddedEnabled: boolean
    effectiveMode: string | null
    downgraded: string | null
    registeredGraphs: ReadonlyArray<{ graph: string; graphVersion: string }>
  }
}

export interface AgentAdminServiceDeps {
  pool: Pool
  redis: RedisClient
  config: ServerConfig
  now: () => number
  runtime: Pick<GraphRuntime<PgTx>, 'start' | 'resume' | 'registered'>
  defs: Pick<AgentRuntimeBundle<PgTx>['defs'], 'brief' | 'ask'>
  models: { jev: string; l2: string }
  enqueuer: Pick<AuditEnqueuer, 'xaddRun' | 'enqueueAuditAsync'>
  workerStatus?: {
    embeddedEnabled: boolean
    effectiveMode: string | null
    downgraded: string | null
  }
  logger?: Pick<FastifyBaseLogger, 'info' | 'warn' | 'error'>
}

function parseLimit(raw: string | number | undefined): number {
  if (raw === undefined || raw === '') return DEFAULT_PAGE_LIMIT
  const n = typeof raw === 'number' ? raw : Number(raw)
  if (!Number.isInteger(n) || n < 1 || n > MAX_PAGE_LIMIT) {
    throw new DataError(`limit 必须为 1–${MAX_PAGE_LIMIT} 的整数`, 'invalid_input')
  }
  return n
}

function parseOptionalBool(raw: string | undefined, field: string): boolean | undefined {
  if (raw === undefined || raw === '') return undefined
  if (raw === 'true' || raw === '1') return true
  if (raw === 'false' || raw === '0') return false
  throw new DataError(`${field} 必须为布尔值`, 'invalid_input')
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * 脱敏管理端 State 视图（HOST-INTEGRATION §9）：
 * `ask` 与 `brief` 的中间未核对 `draft` 严禁返回给管理后台界面，只展示经 `output_gate` / `cite_check`
 * 校验后的 `answer` / `brief`。录制导出端点另走独立路径保留原始步骤供 `replayAny` 自洽回放。
 */
function sanitizeStateForAdminView(graph: string, rawState: unknown): unknown {
  if (!isPlainRecord(rawState)) return rawState
  if (graph !== 'ask' && graph !== 'brief') return rawState
  const copy: Record<string, unknown> = { ...rawState }
  delete copy.draft
  return copy
}

function sanitizeStepUpdateForAdminView(graph: string, rawUpdate: unknown): unknown {
  if (!isPlainRecord(rawUpdate)) return rawUpdate
  if (graph !== 'ask' && graph !== 'brief') return rawUpdate
  if (!('draft' in rawUpdate)) return rawUpdate
  const copy: Record<string, unknown> = { ...rawUpdate }
  delete copy.draft
  return copy
}

function extractPublishedTextBlock(
  state: unknown,
  key: 'answer' | 'brief',
): { source: string; text: string } | null {
  if (!isPlainRecord(state)) return null
  const block = state[key]
  if (!isPlainRecord(block)) return null
  if (typeof block.source !== 'string' || typeof block.text !== 'string') return null
  return { source: block.source, text: block.text }
}

function sanitizeDecisionNote(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined
  const trimmed = raw.trim()
  if (trimmed.length === 0) return undefined
  const codePoints = [...trimmed]
  if (codePoints.length > MAX_DECISION_NOTE_LENGTH) {
    throw new DataError(`备注长度不能超过 ${MAX_DECISION_NOTE_LENGTH} 字`, 'invalid_input', 'note')
  }
  return trimmed
}

interface ProposalJoinRow {
  id: string
  run_id: string
  kind: ProposalKind
  slot: number
  priority: ProposalPriority
  payload_json: unknown
  status: ProposalStatus
  decided_by: string | null
  decision_note: string | null
  mark: 'false_positive' | 'false_negative' | null
  created_at: Date | string
  created_at_raw: string
  decided_at: Date | string | null
  run_graph: string
  run_graph_version: string
  run_status: RunStatus
  run_target_type: string | null
  run_target_id: string | null
  run_content_version: number | null
  run_final_route: string | null
}

function mapProposalSummary(row: ProposalJoinRow): AgentProposalSummary {
  return {
    id: row.id,
    runId: row.run_id,
    kind: row.kind,
    slot: Number(row.slot),
    priority: row.priority,
    status: row.status,
    payload: row.payload_json,
    decidedBy: row.decided_by,
    decisionNote: row.decision_note,
    mark: row.mark,
    createdAt: toIsoRequired(row.created_at),
    decidedAt: toIso(row.decided_at),
    run: {
      graph: row.run_graph,
      graphVersion: row.run_graph_version,
      status: row.run_status,
      targetType: row.run_target_type,
      targetId: row.run_target_id,
      contentVersion: row.run_content_version === null ? null : Number(row.run_content_version),
      finalRoute: row.run_final_route,
    },
  }
}

interface RunSummaryRow {
  id: string
  graph: string
  graph_version: string
  status: RunStatus
  current_node: string
  step_count: number
  attempts: number
  target_type: string | null
  target_id: string | null
  content_version: number | null
  policy_version: string | null
  thresholds_version: string | null
  lexicon_version: string | null
  models: unknown
  tokens: unknown
  first_route: string | null
  final_route: string | null
  failed: boolean
  sampled: boolean
  last_error: string | null
  created_at: Date | string
  created_at_raw?: string
  updated_at: Date | string
}

function mapRunSummary(row: RunSummaryRow): AgentRunSummary {
  return {
    id: row.id,
    graph: row.graph,
    graphVersion: row.graph_version,
    status: row.status,
    currentNode: row.current_node,
    stepCount: Number(row.step_count),
    attempts: Number(row.attempts),
    targetType: row.target_type,
    targetId: row.target_id,
    contentVersion: row.content_version === null ? null : Number(row.content_version),
    policyVersion: row.policy_version,
    thresholdsVersion: row.thresholds_version,
    lexiconVersion: row.lexicon_version,
    models: isPlainRecord(row.models) ? row.models : {},
    tokens: isPlainRecord(row.tokens) ? row.tokens : {},
    firstRoute: row.first_route,
    finalRoute: row.final_route,
    failed: Boolean(row.failed),
    sampled: Boolean(row.sampled),
    lastError: row.last_error,
    createdAt: toIsoRequired(row.created_at),
    updatedAt: toIsoRequired(row.updated_at),
  }
}

export function createAgentAdminService(deps: AgentAdminServiceDeps) {
  const { pool, redis, config, now, runtime, defs, models, enqueuer, logger } = deps
  const operator = config.adminOperator || 'admin'

  const assertAgentEnabled = () => {
    if (config.agentAuditMode === 'off') {
      throw new DataError('Agent 功能当前未开启（AGENT_DISABLED）', 'unavailable')
    }
  }

  const checkTriggerRateLimit = async (kind: 'brief' | 'ask' | 'copilot'): Promise<void> => {
    const nowMs = now()
    const key = `${config.agentStreamPrefix}:rl:admin_trigger:${kind}`
    const count = await redis.gsSlidingWindow(
      key,
      String(nowMs),
      String(TRIGGER_RATE_WINDOW_MS),
      String(TRIGGER_RATE_LIMIT),
      'record',
      `${nowMs}:${crypto.randomUUID()}`,
    )
    if (count > TRIGGER_RATE_LIMIT) {
      throw new DataError('触发过于频繁，请稍后再试', 'rate_limited')
    }
  }

  /**
   * 人工裁决核心执行器（供 `decideProposal` 与 `resumeRun` 复用）：
   * 1. 先经 `runtime.resume()` 做原子 CAS（`status='waiting_human' AND step_count=$seen`），
   *    并发竞争下仅胜者返回 `'accepted'`，败者直接 409 不污染 `decision_note`；
   * 2. 胜者只写自由文本 `decision_note`（绝不提前改 `agent_proposals.status`），
   *    再 `xaddRun` 重投 Redis Stream 交由 worker 在 `execute` 事务内原子落盘。
   */
  const resumeWithDecision = async (params: {
    runId: string
    graph: string
    structuredDecision: AuditHumanDecision | BriefHumanDecision | AskHumanDecision
    noteTargets: Array<{ proposalId: string; note: string }>
  }): Promise<{ accepted: true; requeued: boolean }> => {
    let outcome: 'accepted' | 'conflict'
    try {
      outcome = await runtime.resume(params.runId, params.structuredDecision, operator)
    } catch (err) {
      // 收口 M-2：PG/存储/网络等基础设施异常直接向上抛出交由全局 errorHandler 脱敏 500 + Sentry 告警，
      // 绝不误映为 400 或透传底层数据库错误信息
      if (isStorageOrInfraError(err)) throw err
      const msg = err instanceof Error ? err.message : ''
      if (msg.includes('不是人工节点或图版本未注册')) {
        throw new DataError('当前运行版本不受支持或不在等待人工节点', 'conflict')
      }
      if (
        msg.includes('approve 只能列本次运行的提案 id') ||
        msg.includes('人工决定只能是') ||
        msg.includes('mark 取值不对') ||
        msg.includes('缺少处理人')
      ) {
        throw new DataError(msg, 'invalid_input')
      }
      throw err
    }

    if (outcome === 'conflict') {
      throw new DataError('该提案已被处理或运行不在等待人工状态（PROPOSAL_DECIDED）', 'conflict')
    }

    // 仅在 CAS 胜出后写入 decision_note；严禁修改 status / decided_by / decided_at / mark（由 execute 原子写入）
    for (const item of params.noteTargets) {
      await pool.query(
        `UPDATE public.agent_proposals
            SET decision_note = $3
          WHERE id = $1::uuid
            AND run_id = $2`,
        [item.proposalId, params.runId, item.note],
      )
    }

    let requeued = true
    try {
      await enqueuer.xaddRun(params.runId, params.graph)
    } catch (err) {
      requeued = false
      logger?.warn(
        {
          category: 'agent_resume_xadd',
          runId: params.runId,
          graph: params.graph,
          errName: err instanceof Error ? err.name : 'UnknownError',
        },
        'Failed to xadd resumed agent run; fallback sweep will reclaim it',
      )
    }

    return { accepted: true, requeued }
  }

  return {
    // ───────── 1. 提案列表 / 详情 / 人工裁决 ─────────

    async listProposals(params: {
      status?: string
      kind?: string
      priority?: string
      runId?: string
      cursor?: string
      limit?: string | number
    }): Promise<{ items: AgentProposalSummary[]; nextCursor: string | null }> {
      const limit = parseLimit(params.limit)
      const status = params.status?.trim() || undefined
      const kind = params.kind?.trim() || undefined
      const priority = params.priority?.trim() || undefined
      const runId = params.runId?.trim() || undefined

      if (status !== undefined && !PROPOSAL_STATUSES.has(status)) {
        throw new DataError('无效的提案状态筛选', 'invalid_input')
      }
      if (kind !== undefined && !PROPOSAL_KINDS.has(kind)) {
        throw new DataError('无效的提案类型筛选', 'invalid_input')
      }
      if (priority !== undefined && !PROPOSAL_PRIORITIES.has(priority)) {
        throw new DataError('无效的优先级筛选', 'invalid_input')
      }

      const pendingOrder = status === 'pending'
      const filterSig = JSON.stringify([status ?? '', kind ?? '', priority ?? '', runId ?? ''])
      const where: string[] = []
      const values: unknown[] = []

      if (status) {
        values.push(status)
        where.push(`p.status = $${values.length}`)
      }
      if (kind) {
        values.push(kind)
        where.push(`p.kind = $${values.length}`)
      }
      if (priority) {
        values.push(priority)
        where.push(`p.priority = $${values.length}`)
      }
      if (runId) {
        values.push(runId)
        where.push(`p.run_id = $${values.length}`)
      }

      if (params.cursor) {
        const decoded = verifyCursor<{
          sc?: string
          f?: string
          pr?: string
          c?: string
          id?: string
        }>(config.authPepper, params.cursor)
        if (
          !decoded ||
          decoded.sc !== 'agent_proposals' ||
          decoded.f !== filterSig ||
          typeof decoded.c !== 'string' ||
          typeof decoded.id !== 'string' ||
          !isUuid(decoded.id) ||
          (pendingOrder && (typeof decoded.pr !== 'string' || !PROPOSAL_PRIORITIES.has(decoded.pr)))
        ) {
          throw new DataError('分页游标无效，请刷新重试', 'invalid_input')
        }
        if (pendingOrder) {
          // 命中部分索引 idx_agent_proposals_pending_queue (priority ASC, created_at ASC, id ASC)
          // 其中 'high' < 'normal' 自动将高优待审卡置顶，同优先级按先到先审 FIFO 排序
          values.push(decoded.pr, decoded.c, decoded.id)
          const pIdx = values.length - 2
          const cIdx = values.length - 1
          const idIdx = values.length
          where.push(`(p.priority, p.created_at, p.id) > ($${pIdx}, $${cIdx}::timestamptz, $${idIdx}::uuid)`)
        } else {
          values.push(decoded.c, decoded.id)
          const cIdx = values.length - 1
          const idIdx = values.length
          where.push(`(p.created_at, p.id) < ($${cIdx}::timestamptz, $${idIdx}::uuid)`)
        }
      }

      values.push(limit + 1)
      const limitIdx = values.length
      const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''
      const orderSql = pendingOrder
        ? 'ORDER BY p.priority ASC, p.created_at ASC, p.id ASC'
        : 'ORDER BY p.created_at DESC, p.id DESC'

      const res = await pool.query<ProposalJoinRow>(
        `SELECT
           p.id, p.run_id, p.kind, p.slot, p.priority, p.payload_json, p.status,
           p.decided_by, p.decision_note, p.mark,
           p.created_at, p.created_at::text AS created_at_raw, p.decided_at,
           r.graph AS run_graph, r.graph_version AS run_graph_version, r.status AS run_status,
           r.target_type AS run_target_type, r.target_id AS run_target_id,
           r.content_version AS run_content_version, r.final_route AS run_final_route
          FROM public.agent_proposals p
          JOIN public.agent_runs r ON r.id = p.run_id
         ${whereSql}
         ${orderSql}
         LIMIT $${limitIdx}`,
        values,
      )

      const hasMore = res.rows.length > limit
      const pageRows = hasMore ? res.rows.slice(0, limit) : res.rows
      const last = pageRows[pageRows.length - 1]
      const nextCursor =
        hasMore && last
          ? signCursor(config.authPepper, {
              sc: 'agent_proposals',
              f: filterSig,
              ...(pendingOrder ? { pr: last.priority } : {}),
              c: last.created_at_raw,
              id: last.id,
            })
          : null

      return {
        items: pageRows.map(mapProposalSummary),
        nextCursor,
      }
    },

    async getProposalDetail(proposalId: string): Promise<AgentProposalDetail> {
      if (!isUuid(proposalId)) {
        throw new DataError('提案不存在', 'not_found')
      }
      const res = await pool.query<
        ProposalJoinRow & {
          run_current_node: string
          run_step_count: number
          run_attempts: number
          run_failed: boolean
          run_state_json: unknown
          run_created_at: Date | string
          run_updated_at: Date | string
        }
      >(
        `SELECT
           p.id, p.run_id, p.kind, p.slot, p.priority, p.payload_json, p.status,
           p.decided_by, p.decision_note, p.mark,
           p.created_at, p.created_at::text AS created_at_raw, p.decided_at,
           r.graph AS run_graph, r.graph_version AS run_graph_version, r.status AS run_status,
           r.target_type AS run_target_type, r.target_id AS run_target_id,
           r.content_version AS run_content_version, r.final_route AS run_final_route,
           r.current_node AS run_current_node, r.step_count AS run_step_count,
           r.attempts AS run_attempts, r.failed AS run_failed, r.state_json AS run_state_json,
           r.created_at AS run_created_at, r.updated_at AS run_updated_at
          FROM public.agent_proposals p
          JOIN public.agent_runs r ON r.id = p.run_id
         WHERE p.id = $1::uuid
         LIMIT 1`,
        [proposalId],
      )
      const row = res.rows[0]
      if (!row) {
        throw new DataError('提案不存在', 'not_found')
      }

      const siblingsRes = await pool.query<{
        id: string
        kind: ProposalKind
        slot: number
        priority: ProposalPriority
        status: ProposalStatus
        decided_by: string | null
        decision_note: string | null
        created_at: Date | string
        decided_at: Date | string | null
      }>(
        `SELECT id, kind, slot, priority, status, decided_by, decision_note, created_at, decided_at
           FROM public.agent_proposals
          WHERE run_id = $1
          ORDER BY slot ASC, id ASC`,
        [row.run_id],
      )

      return {
        ...mapProposalSummary(row),
        runDetail: {
          id: row.run_id,
          graph: row.run_graph,
          graphVersion: row.run_graph_version,
          status: row.run_status,
          currentNode: row.run_current_node,
          stepCount: Number(row.run_step_count),
          attempts: Number(row.run_attempts),
          finalRoute: row.run_final_route,
          failed: Boolean(row.run_failed),
          // 仅展示过 output_gate / cite_check 的最终 answer / brief，绝不暴露中间 draft（HOST-INTEGRATION §9）
          answer: row.run_graph === 'ask' ? extractPublishedTextBlock(row.run_state_json, 'answer') : null,
          brief: row.run_graph === 'brief' ? extractPublishedTextBlock(row.run_state_json, 'brief') : null,
          createdAt: toIsoRequired(row.run_created_at),
          updatedAt: toIsoRequired(row.run_updated_at),
        },
        siblingProposals: siblingsRes.rows.map((s) => ({
          id: s.id,
          kind: s.kind,
          slot: Number(s.slot),
          priority: s.priority,
          status: s.status,
          decidedBy: s.decided_by,
          decisionNote: s.decision_note,
          createdAt: toIsoRequired(s.created_at),
          decidedAt: toIso(s.decided_at),
        })),
      }
    },

    async decideProposal(
      proposalId: string,
      input: {
        decision?: 'confirm' | 'dismiss'
        approve?: string[]
        mark?: 'false_positive' | 'false_negative'
        note?: string
      },
    ): Promise<{
      proposal: AgentProposalSummary
      runId: string
      runStatus: 'queued'
      accepted: true
      requeued: boolean
    }> {
      if (!isUuid(proposalId)) {
        throw new DataError('提案不存在', 'not_found')
      }
      const cleanNote = sanitizeDecisionNote(input.note)

      const foundRes = await pool.query<{
        id: string
        run_id: string
        graph: string
      }>(
        `SELECT p.id, p.run_id, r.graph
           FROM public.agent_proposals p
           JOIN public.agent_runs r ON r.id = p.run_id
          WHERE p.id = $1::uuid
          LIMIT 1`,
        [proposalId],
      )
      const found = foundRes.rows[0]
      if (!found) {
        throw new DataError('提案不存在', 'not_found')
      }

      let structuredDecision: AuditHumanDecision | BriefHumanDecision | AskHumanDecision
      if (found.graph === 'audit') {
        if (input.approve !== undefined) {
          throw new DataError('内容审核提案请使用 decision（confirm / dismiss）裁决', 'invalid_input')
        }
        if (input.decision !== 'confirm' && input.decision !== 'dismiss') {
          throw new DataError('人工决定只能是 confirm 或 dismiss', 'invalid_input')
        }
        // HOST-INTEGRATION §3.4：只传结构化决定对象，绝不夹带 note 自由文本进 raw_json
        structuredDecision = {
          decision: input.decision,
          by: operator,
          ...(input.mark ? { mark: input.mark } : {}),
        }
      } else if (found.graph === 'brief' || found.graph === 'ask') {
        if (input.mark !== undefined) {
          throw new DataError('运营/问答提案不支持 mark 字段', 'invalid_input')
        }
        let approveIds: string[]
        if (input.approve !== undefined) {
          approveIds = input.approve
        } else if (input.decision === 'confirm') {
          approveIds = [found.id]
        } else if (input.decision === 'dismiss') {
          approveIds = []
        } else {
          throw new DataError('请提供 approve 提案列表或 decision（confirm / dismiss）', 'invalid_input')
        }
        structuredDecision = { approve: approveIds, by: operator }
      } else {
        throw new DataError(`不支持人工裁决的图类型：${found.graph}`, 'invalid_input')
      }

      const { requeued } = await resumeWithDecision({
        runId: found.run_id,
        graph: found.graph,
        structuredDecision,
        noteTargets: cleanNote ? [{ proposalId: found.id, note: cleanNote }] : [],
      })

      const refreshed = await pool.query<ProposalJoinRow>(
        `SELECT
           p.id, p.run_id, p.kind, p.slot, p.priority, p.payload_json, p.status,
           p.decided_by, p.decision_note, p.mark,
           p.created_at, p.created_at::text AS created_at_raw, p.decided_at,
           r.graph AS run_graph, r.graph_version AS run_graph_version, r.status AS run_status,
           r.target_type AS run_target_type, r.target_id AS run_target_id,
           r.content_version AS run_content_version, r.final_route AS run_final_route
          FROM public.agent_proposals p
          JOIN public.agent_runs r ON r.id = p.run_id
         WHERE p.id = $1::uuid
         LIMIT 1`,
        [found.id],
      )
      const proposalRow = refreshed.rows[0]
      if (!proposalRow) {
        throw new DataError('提案不存在', 'not_found')
      }

      return {
        proposal: mapProposalSummary(proposalRow),
        runId: found.run_id,
        runStatus: 'queued',
        accepted: true,
        requeued,
      }
    },

    async resumeRun(
      runId: string,
      input: {
        decision?: 'confirm' | 'dismiss'
        mark?: 'false_positive' | 'false_negative'
        approve?: string[]
        note?: string
        notes?: Record<string, string>
      },
    ): Promise<{ runId: string; runStatus: 'queued'; accepted: true; requeued: boolean }> {
      const trimmedId = runId.trim()
      if (!trimmedId) throw new DataError('运行不存在', 'not_found')

      const runRes = await pool.query<{ id: string; graph: string }>(
        `SELECT id, graph FROM public.agent_runs WHERE id = $1 LIMIT 1`,
        [trimmedId],
      )
      const runRow = runRes.rows[0]
      if (!runRow) throw new DataError('运行不存在', 'not_found')

      const noteTargets: Array<{ proposalId: string; note: string }> = []
      const cleanNote = sanitizeDecisionNote(input.note)

      let structuredDecision: AuditHumanDecision | BriefHumanDecision | AskHumanDecision
      if (runRow.graph === 'audit') {
        if (input.approve !== undefined || input.notes !== undefined) {
          throw new DataError('内容审核运行请使用 decision（confirm / dismiss）与 note 裁决', 'invalid_input')
        }
        if (input.decision !== 'confirm' && input.decision !== 'dismiss') {
          throw new DataError('人工决定只能是 confirm 或 dismiss', 'invalid_input')
        }
        structuredDecision = {
          decision: input.decision,
          by: operator,
          ...(input.mark ? { mark: input.mark } : {}),
        }
        if (cleanNote) {
          const pRes = await pool.query<{ id: string }>(
            `SELECT id FROM public.agent_proposals WHERE run_id = $1 AND kind = 'content_moderation' AND slot = 0 LIMIT 1`,
            [runRow.id],
          )
          if (pRes.rows[0]) noteTargets.push({ proposalId: pRes.rows[0].id, note: cleanNote })
        }
      } else if (runRow.graph === 'brief' || runRow.graph === 'ask') {
        if (input.decision !== undefined || input.mark !== undefined || input.note !== undefined) {
          throw new DataError('运营/问答运行请使用 approve 数组与可选 notes 映射裁决', 'invalid_input')
        }
        if (!Array.isArray(input.approve)) {
          throw new DataError('请提供 approve 提案 id 数组', 'invalid_input')
        }
        structuredDecision = { approve: input.approve, by: operator }
        if (input.notes) {
          const entries = Object.entries(input.notes)
          if (entries.length > MAX_RESUME_NOTES_ENTRIES) {
            throw new DataError(`notes 条目数不能超过 ${MAX_RESUME_NOTES_ENTRIES} 条`, 'invalid_input')
          }
          for (const [pid, rawText] of entries) {
            if (!isUuid(pid)) throw new DataError('notes 中的提案 id 格式无效', 'invalid_input')
            const text = sanitizeDecisionNote(rawText)
            if (text) noteTargets.push({ proposalId: pid, note: text })
          }
        }
      } else {
        throw new DataError(`不支持人工裁决的图类型：${runRow.graph}`, 'invalid_input')
      }

      const { requeued } = await resumeWithDecision({
        runId: runRow.id,
        graph: runRow.graph,
        structuredDecision,
        noteTargets,
      })

      return { runId: runRow.id, runStatus: 'queued', accepted: true, requeued }
    },

    // ───────── 2. 运行列表（键集分页）/ 详情 / 步骤 / 录制 JSONL 导出 ─────────

    async listRuns(params: {
      graph?: string
      status?: string
      finalRoute?: string
      targetType?: string
      targetId?: string
      failed?: string
      overflowAllow?: string
      cursor?: string
      limit?: string | number
    }): Promise<{ items: AgentRunSummary[]; nextCursor: string | null }> {
      const limit = parseLimit(params.limit)
      const graph = params.graph?.trim() || undefined
      const status = params.status?.trim() || undefined
      const finalRoute = params.finalRoute?.trim() || undefined
      const targetType = params.targetType?.trim() || undefined
      const targetId = params.targetId?.trim() || undefined
      const failed = parseOptionalBool(params.failed, 'failed')
      const overflowAllow = parseOptionalBool(params.overflowAllow, 'overflowAllow')

      if (graph !== undefined && !RUN_GRAPHS.has(graph)) {
        throw new DataError('无效的图类型筛选', 'invalid_input')
      }
      if (status !== undefined && !RUN_STATUSES.has(status)) {
        throw new DataError('无效的运行状态筛选', 'invalid_input')
      }
      if (finalRoute !== undefined && !FINAL_ROUTES.has(finalRoute)) {
        throw new DataError('无效的路由筛选', 'invalid_input')
      }
      if (targetType !== undefined && !PUBLIC_TARGET_SET.has(targetType)) {
        throw new DataError('无效的目标类型筛选', 'invalid_input')
      }

      const filterSig = JSON.stringify([
        graph ?? '',
        status ?? '',
        finalRoute ?? '',
        targetType ?? '',
        targetId ?? '',
        failed ?? '',
        overflowAllow ?? '',
      ])
      const where: string[] = []
      const values: unknown[] = []

      if (graph) {
        values.push(graph)
        where.push(`r.graph = $${values.length}`)
      }
      if (status) {
        values.push(status)
        where.push(`r.status = $${values.length}`)
      }
      if (finalRoute) {
        values.push(finalRoute)
        where.push(`r.final_route = $${values.length}`)
      }
      if (targetType) {
        values.push(targetType)
        where.push(`r.target_type = $${values.length}`)
      }
      if (targetId) {
        values.push(targetId)
        where.push(`r.target_id = $${values.length}`)
      }
      if (failed !== undefined) {
        values.push(failed)
        where.push(`r.failed = $${values.length}`)
      }
      if (overflowAllow === true) {
        // HOST-INTEGRATION §10：抽查超长截断后 R10 放行的剩余风险样本（兼容 force: 前缀与 merge.force）
        where.push(`r.final_route = 'allow'`)
        where.push(
          `((r.state_json->'reasons') @> '["force:sig.input_overflow"]'::jsonb OR (r.state_json->'reasons') @> '["sig.input_overflow"]'::jsonb OR (r.state_json->'merge'->'force') @> '["sig.input_overflow"]'::jsonb)`,
        )
      }

      if (params.cursor) {
        const decoded = verifyCursor<{ sc?: string; f?: string; c?: string; id?: string }>(
          config.authPepper,
          params.cursor,
        )
        if (
          !decoded ||
          decoded.sc !== 'agent_runs' ||
          decoded.f !== filterSig ||
          typeof decoded.c !== 'string' ||
          typeof decoded.id !== 'string' ||
          decoded.id.length === 0
        ) {
          throw new DataError('分页游标无效，请刷新重试', 'invalid_input')
        }
        values.push(decoded.c, decoded.id)
        const cIdx = values.length - 1
        const idIdx = values.length
        // 命中 B-tree 索引 idx_agent_runs_created_id (created_at DESC, id DESC)，保留微秒精度零漂移
        where.push(`(r.created_at, r.id) < ($${cIdx}::timestamptz, $${idIdx})`)
      }

      values.push(limit + 1)
      const limitIdx = values.length
      const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''

      const res = await pool.query<RunSummaryRow>(
        `SELECT
           r.id, r.graph, r.graph_version, r.status, r.current_node, r.step_count, r.attempts,
           r.target_type, r.target_id, r.content_version,
           r.policy_version, r.thresholds_version, r.lexicon_version,
           r.models, r.tokens, r.first_route, r.final_route, r.failed, r.sampled, r.last_error,
           r.created_at, r.created_at::text AS created_at_raw, r.updated_at
          FROM public.agent_runs r
         ${whereSql}
         ORDER BY r.created_at DESC, r.id DESC
         LIMIT $${limitIdx}`,
        values,
      )

      const hasMore = res.rows.length > limit
      const pageRows = hasMore ? res.rows.slice(0, limit) : res.rows
      const last = pageRows[pageRows.length - 1]
      const nextCursor =
        hasMore && last && last.created_at_raw
          ? signCursor(config.authPepper, {
              sc: 'agent_runs',
              f: filterSig,
              c: last.created_at_raw,
              id: last.id,
            })
          : null

      return {
        items: pageRows.map(mapRunSummary),
        nextCursor,
      }
    },

    async getRunDetail(runId: string): Promise<AgentRunDetail> {
      const trimmed = runId.trim()
      if (!trimmed) throw new DataError('运行不存在', 'not_found')

      const runRes = await pool.query<
        RunSummaryRow & { state_json: unknown; interrupt_json: unknown | null }
      >(
        `SELECT
           id, graph, graph_version, status, current_node, step_count, attempts,
           target_type, target_id, content_version,
           policy_version, thresholds_version, lexicon_version,
           models, tokens, first_route, final_route, failed, sampled, last_error,
           state_json, interrupt_json, created_at, updated_at
          FROM public.agent_runs
         WHERE id = $1
         LIMIT 1`,
        [trimmed],
      )
      const runRow = runRes.rows[0]
      if (!runRow) throw new DataError('运行不存在', 'not_found')

      const [stepsRes, proposalsRes] = await Promise.all([
        pool.query<{
          seq: number
          node: string
          worker: string
          ms: number
          update_json: unknown
          start_seq: number | null
          created_at: Date | string
        }>(
          `SELECT seq, node, worker, ms, update_json, start_seq, created_at
             FROM public.agent_steps
            WHERE run_id = $1
            ORDER BY seq ASC`,
          [trimmed],
        ),
        pool.query<{
          id: string
          kind: ProposalKind
          slot: number
          priority: ProposalPriority
          status: ProposalStatus
          decided_by: string | null
          decision_note: string | null
          mark: 'false_positive' | 'false_negative' | null
          created_at: Date | string
          decided_at: Date | string | null
        }>(
          `SELECT id, kind, slot, priority, status, decided_by, decision_note, mark, created_at, decided_at
             FROM public.agent_proposals
            WHERE run_id = $1
            ORDER BY slot ASC, id ASC`,
          [trimmed],
        ),
      ])

      return {
        ...mapRunSummary(runRow),
        state: sanitizeStateForAdminView(runRow.graph, runRow.state_json),
        interrupt: runRow.interrupt_json,
        steps: stepsRes.rows.map((s) => ({
          seq: Number(s.seq),
          node: s.node,
          worker: s.worker,
          ms: Number(s.ms),
          update: sanitizeStepUpdateForAdminView(runRow.graph, s.update_json),
          startSeq: s.start_seq === null ? null : Number(s.start_seq),
          createdAt: toIsoRequired(s.created_at),
        })),
        proposals: proposalsRes.rows.map((p) => ({
          id: p.id,
          kind: p.kind,
          slot: Number(p.slot),
          priority: p.priority,
          status: p.status,
          decidedBy: p.decided_by,
          decisionNote: p.decision_note,
          mark: p.mark,
          createdAt: toIsoRequired(p.created_at),
          decidedAt: toIso(p.decided_at),
        })),
      }
    },

    async getRunSteps(runId: string): Promise<{ runId: string; items: AgentStepView[] }> {
      const trimmed = runId.trim()
      if (!trimmed) throw new DataError('运行不存在', 'not_found')
      const runRes = await pool.query<{ id: string; graph: string }>(
        `SELECT id, graph FROM public.agent_runs WHERE id = $1 LIMIT 1`,
        [trimmed],
      )
      const runRow = runRes.rows[0]
      if (!runRow) throw new DataError('运行不存在', 'not_found')
      const stepsRes = await pool.query<{
        seq: number
        node: string
        worker: string
        ms: number
        update_json: unknown
        start_seq: number | null
        created_at: Date | string
      }>(
        `SELECT seq, node, worker, ms, update_json, start_seq, created_at
           FROM public.agent_steps
          WHERE run_id = $1
          ORDER BY seq ASC`,
        [trimmed],
      )
      return {
        runId: runRow.id,
        items: stepsRes.rows.map((s) => ({
          seq: Number(s.seq),
          node: s.node,
          worker: s.worker,
          ms: Number(s.ms),
          update: sanitizeStepUpdateForAdminView(runRow.graph, s.update_json),
          startSeq: s.start_seq === null ? null : Number(s.start_seq),
          createdAt: toIsoRequired(s.created_at),
        })),
      }
    },

    /** 供 SSE `/runs/:id/stream` 建连前校验运行存在并下发零正文初始快照 */
    async getRunStreamSnapshot(runId: string): Promise<{
      runId: string
      graph: string
      graphVersion: string
      status: RunStatus
      currentNode: string
      stepCount: number
      finalRoute: string | null
    } | null> {
      const trimmed = runId.trim()
      if (!trimmed) return null
      const res = await pool.query<{
        id: string
        graph: string
        graph_version: string
        status: RunStatus
        current_node: string
        step_count: number
        final_route: string | null
      }>(
        `SELECT id, graph, graph_version, status, current_node, step_count, final_route
           FROM public.agent_runs
          WHERE id = $1
          LIMIT 1`,
        [trimmed],
      )
      const row = res.rows[0]
      if (!row) return null
      return {
        runId: row.id,
        graph: row.graph,
        graphVersion: row.graph_version,
        status: row.status,
        currentNode: row.current_node,
        stepCount: Number(row.step_count),
        finalRoute: row.final_route,
      }
    },

    /**
     * 导出符合 `HOST-INTEGRATION §6` 的录制 JSONL（单行 `{ id, recording }`，`format = RECORDING_FORMAT`）：
     * 在单条 `REPEATABLE READ READ ONLY` 快照事务内同时读取 `agent_runs` 与 `agent_steps`（并按 `seq <= step_count` 截断），
     * 消除导出运行中记录时 `status` 与步骤列表错位导致的虚假回放差异（收口 M-3）。
     */
    async exportRunRecordingJsonl(runId: string): Promise<{
      runId: string
      jsonl: string
      recording: Recording<unknown>
    }> {
      const trimmed = runId.trim()
      if (!trimmed) throw new DataError('运行不存在', 'not_found')

      const client = await pool.connect()
      let runRow:
        | {
            id: string
            graph: string
            graph_version: string
            status: RunStatus
            step_count: number
            initial_state_json: unknown
          }
        | undefined
      let stepRows: Array<{
        run_id: string
        seq: number
        node: string
        worker: string
        ms: number
        update_json: unknown
        raw_json: unknown | null
        start_seq: number | null
      }> = []

      try {
        await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY')
        const runRes = await client.query<{
          id: string
          graph: string
          graph_version: string
          status: RunStatus
          step_count: number
          initial_state_json: unknown
        }>(
          `SELECT id, graph, graph_version, status, step_count, initial_state_json
             FROM public.agent_runs
            WHERE id = $1
            LIMIT 1`,
          [trimmed],
        )
        runRow = runRes.rows[0]
        if (runRow) {
          const stepsRes = await client.query<{
            run_id: string
            seq: number
            node: string
            worker: string
            ms: number
            update_json: unknown
            raw_json: unknown | null
            start_seq: number | null
          }>(
            `SELECT run_id, seq, node, worker, ms, update_json, raw_json, start_seq
               FROM public.agent_steps
              WHERE run_id = $1
                AND seq <= $2
              ORDER BY seq ASC`,
            [trimmed, Number(runRow.step_count)],
          )
          stepRows = stepsRes.rows
        }
        await client.query('COMMIT')
      } catch (err) {
        await client.query('ROLLBACK').catch(() => undefined)
        throw err
      } finally {
        client.release()
      }

      if (!runRow) throw new DataError('运行不存在', 'not_found')

      const steps: StepRecord[] = stepRows.map((row) => ({
        runId: row.run_id,
        seq: Number(row.seq),
        node: row.node,
        update: row.update_json,
        ...(row.raw_json !== null ? { raw: row.raw_json } : {}),
        worker: row.worker,
        ms: Number(row.ms),
        ...(row.start_seq !== null ? { startSeq: Number(row.start_seq) } : {}),
      }))

      const recording: Recording<unknown> = {
        format: RECORDING_FORMAT,
        runId: runRow.id,
        graph: runRow.graph,
        graphVersion: runRow.graph_version,
        initial: runRow.initial_state_json,
        steps,
        status: runRow.status,
      }

      return {
        runId: runRow.id,
        recording,
        jsonl: `${JSON.stringify({ id: runRow.id, recording })}\n`,
      }
    },

    // ───────── 3. `brief` / `ask` / `copilot` 触发 ─────────

    async triggerBrief(input: {
      kind: string
      days: number
      focus?: string
    }): Promise<{ runId: string; graph: 'brief'; status: 'queued' }> {
      assertAgentEnabled()
      const runId = crypto.randomUUID()
      let initial: ReturnType<typeof initialBriefState>
      try {
        initial = initialBriefState(
          runId,
          {
            kind: input.kind as BriefGoal['kind'],
            days: input.days,
            ...(input.focus !== undefined ? { focus: input.focus } : {}),
          },
          models.l2,
        )
      } catch (err) {
        throw new DataError(err instanceof Error ? err.message : '简报参数无效', 'invalid_input')
      }

      await checkTriggerRateLimit('brief')
      await runtime.start(defs.brief as GraphDef<typeof initial, PgTx>, runId, initial)
      await enqueuer.xaddRun(runId, BRIEF_GRAPH)
      return { runId, graph: 'brief', status: 'queued' }
    },

    async triggerAsk(input: {
      question: string
      deadlineMs?: number
      sessionId?: string
    }): Promise<{ runId: string; sessionId: string; graph: 'ask'; status: 'queued' }> {
      assertAgentEnabled()
      const runId = crypto.randomUUID()
      // HOST-INTEGRATION §9：问题只能是管理员手写 1–500 字文本，直接交 initialAskState 校验并识别替换，绝不拼接 UGC
      let initial: ReturnType<typeof initialAskState>
      try {
        initial = initialAskState(runId, input.question, models.l2, {
          now: now(),
          ...(input.deadlineMs !== undefined ? { deadlineMs: input.deadlineMs } : {}),
        })
      } catch (err) {
        throw new DataError(err instanceof Error ? err.message : '问答参数无效', 'invalid_input')
      }

      // 收口 M-4：先过频控校验再落 agent_sessions，杜绝 429 场景产生无运行关联的孤儿会话行
      await checkTriggerRateLimit('ask')

      let sessionId: string
      if (input.sessionId !== undefined) {
        if (!isUuid(input.sessionId)) {
          throw new DataError('sessionId 格式无效', 'invalid_input')
        }
        const sRes = await pool.query<{ id: string }>(
          `SELECT id FROM public.agent_sessions WHERE id = $1::uuid LIMIT 1`,
          [input.sessionId],
        )
        if (!sRes.rows[0]) {
          throw new DataError('问答会话不存在', 'not_found')
        }
        sessionId = sRes.rows[0].id
      } else {
        sessionId = crypto.randomUUID()
        await pool.query(
          `INSERT INTO public.agent_sessions (id, admin_id, created_at)
           VALUES ($1::uuid, $2, $3::timestamptz)`,
          [sessionId, operator, new Date(now()).toISOString()],
        )
      }

      await runtime.start(defs.ask as GraphDef<typeof initial, PgTx>, runId, initial)
      await enqueuer.xaddRun(runId, ASK_GRAPH)
      return { runId, sessionId, graph: 'ask', status: 'queued' }
    },

    /**
     * 契约 §9.2 `POST /api/admin/agent/copilot/moderation/:id`：
     * 严格公域场景白名单（仅 `post` / `comment` / `signal`），私域对象（`dm_message`/`meet_message`/`chat_image`/`user_profile` 等）
     * 一律返回 `403 AGENT_PRIVATE_SCOPE`。
     */
    async triggerCopilotModeration(id: string): Promise<{ runId: string; graph: 'audit'; status: 'queued' }> {
      if (!isUuid(id)) {
        throw new DataError('审单或举报记录不存在', 'not_found')
      }

      let targetType: string | null = null
      let targetId: string | null = null

      const modRes = await pool.query<{ target_type: string; target_id: string }>(
        `SELECT target_type, target_id::text AS target_id
           FROM public.moderation_tasks
          WHERE id = $1::uuid
          LIMIT 1`,
        [id],
      )
      if (modRes.rows[0]) {
        targetType = modRes.rows[0].target_type
        targetId = modRes.rows[0].target_id
      } else {
        const repRes = await pool.query<{ target_type: string; target_id: string }>(
          `SELECT target_type, target_id::text AS target_id
             FROM public.reports
            WHERE id = $1::uuid
            LIMIT 1`,
          [id],
        )
        if (repRes.rows[0]) {
          targetType = repRes.rows[0].target_type
          targetId = repRes.rows[0].target_id
        }
      }

      if (!targetType || !targetId) {
        throw new DataError('审单或举报记录不存在', 'not_found')
      }
      if (!PUBLIC_TARGET_SET.has(targetType)) {
        throw new DataError(
          'AGENT_PRIVATE_SCOPE: 仅支持对公域帖子、评论或信号发起 Agent 协审',
          'forbidden',
        )
      }

      assertAgentEnabled()
      await checkTriggerRateLimit('copilot')

      let contentVersion = 0
      if (targetType === 'post') {
        const pRes = await pool.query<{ edit_count: number }>(
          `SELECT edit_count FROM public.posts WHERE id = $1::uuid AND is_demo = false LIMIT 1`,
          [targetId],
        )
        if (!pRes.rows[0]) throw new DataError('目标帖子不存在', 'not_found')
        contentVersion = Number(pRes.rows[0].edit_count)
      } else if (targetType === 'comment') {
        const cRes = await pool.query<{ id: string }>(
          `SELECT c.id FROM public.post_comments c JOIN public.posts p ON p.id = c.post_id
            WHERE c.id = $1::uuid AND p.is_demo = false LIMIT 1`,
          [targetId],
        )
        if (!cRes.rows[0]) throw new DataError('目标评论不存在', 'not_found')
      } else {
        const sRes = await pool.query<{ id: string }>(
          `SELECT id FROM public.signals WHERE id = $1::uuid AND is_demo = false LIMIT 1`,
          [targetId],
        )
        if (!sRes.rows[0]) throw new DataError('目标信号不存在', 'not_found')
      }

      const runId = await enqueuer.enqueueAuditAsync({
        type: targetType as 'post' | 'comment' | 'signal',
        id: targetId,
        contentVersion,
      })
      if (!runId) {
        throw new DataError('Agent 功能当前未开启（AGENT_DISABLED）', 'unavailable')
      }
      return { runId, graph: 'audit', status: 'queued' }
    },

    // ───────── 4. 方案 B 熔断状态与手动复位 ─────────

    async getBreakerStatus(): Promise<AgentBreakerView> {
      const nowMs = now()
      const windowStartIso = new Date(nowMs - AGENT_BREAKER_WINDOW_MS).toISOString()

      const [latestStateRes, lastTripRes, lastResetRes, recentRes] = await Promise.all([
        pool.query<{ kind: 'trip' | 'reset'; created_at: Date | string; actor: string }>(
          `SELECT kind, created_at, actor
             FROM public.agent_breaker_events
            WHERE kind IN ('trip', 'reset')
            ORDER BY created_at DESC, id DESC
            LIMIT 1`,
        ),
        pool.query<{ created_at: Date | string }>(
          `SELECT created_at
             FROM public.agent_breaker_events
            WHERE kind = 'trip'
            ORDER BY created_at DESC, id DESC
            LIMIT 1`,
        ),
        pool.query<{ created_at: Date | string; actor: string }>(
          `SELECT created_at, actor
             FROM public.agent_breaker_events
            WHERE kind = 'reset'
            ORDER BY created_at DESC, id DESC
            LIMIT 1`,
        ),
        pool.query<{
          id: string
          kind: 'hide' | 'trip' | 'reset'
          run_id: string | null
          actor: string
          created_at: Date | string
        }>(
          `SELECT id, kind, run_id, actor, created_at
             FROM public.agent_breaker_events
            ORDER BY created_at DESC, id DESC
            LIMIT 20`,
        ),
      ])

      const latestState = latestStateRes.rows[0]
      const state: 'closed' | 'tripped' = latestState?.kind === 'trip' ? 'tripped' : 'closed'
      const lastResetIso = lastResetRes.rows[0] ? toIsoRequired(lastResetRes.rows[0].created_at) : null
      // 与 AuditHost.breakerAndHide 保持完全一致的窗口下界 max(windowStart, lastResetAt)
      const hideWindowStartIso =
        lastResetIso && Date.parse(lastResetIso) > nowMs - AGENT_BREAKER_WINDOW_MS
          ? lastResetIso
          : windowStartIso

      const winRes = await pool.query<{ hides: number; published: number }>(
        `SELECT
           (SELECT COUNT(*)::int FROM public.agent_breaker_events
             WHERE kind = 'hide' AND created_at >= $2::timestamptz) AS hides,
           (
             (SELECT COUNT(*)::int FROM public.posts
               WHERE is_demo = false AND created_at >= $1::timestamptz)
             +
             (SELECT COUNT(*)::int FROM public.post_comments c
               JOIN public.posts p ON p.id = c.post_id
               WHERE p.is_demo = false AND c.created_at >= $1::timestamptz)
           ) AS published`,
        [windowStartIso, hideWindowStartIso],
      )

      return {
        state,
        window: {
          windowMinutes: Math.round(AGENT_BREAKER_WINDOW_MS / 60_000),
          hides: Number(winRes.rows[0]?.hides ?? 0),
          published: Number(winRes.rows[0]?.published ?? 0),
          maxHides: AGENT_BREAKER_MAX_HIDES,
          minPublishedForRatio: AGENT_BREAKER_MIN_PUBLISHED_FOR_RATIO,
          maxRatio: AGENT_BREAKER_MAX_RATIO,
        },
        lastTripAt: lastTripRes.rows[0] ? toIsoRequired(lastTripRes.rows[0].created_at) : null,
        lastResetAt: lastResetIso,
        lastResetBy: lastResetRes.rows[0]?.actor ?? null,
        recentEvents: recentRes.rows.map((r) => ({
          id: r.id,
          kind: r.kind,
          runId: r.run_id,
          actor: r.actor,
          createdAt: toIsoRequired(r.created_at),
        })),
      }
    },

    /**
     * 手动复位方案 B 熔断器（与 `AuditHost.breakerAndHide` 共用同一把 PG 事务级咨询锁 `AGENT_BREAKER_LOCK_KEY`）：
     * 仅在当前处于 `tripped` 时写入 `reset` 事件与审计日志；未熔断时返回 409 conflict。
     */
    async resetBreaker(input: { note?: string } = {}): Promise<{
      state: 'closed'
      resetAt: string
      actor: string
    }> {
      const cleanNote = sanitizeDecisionNote(input.note)

      return withTransaction(pool, async (client) => {
        await client.query(`SELECT pg_advisory_xact_lock($1)`, [AGENT_BREAKER_LOCK_KEY])

        const latestRes = await client.query<{ kind: 'trip' | 'reset'; created_at: Date | string }>(
          `SELECT kind, created_at
             FROM public.agent_breaker_events
            WHERE kind IN ('trip', 'reset')
            ORDER BY created_at DESC, id DESC
            LIMIT 1`,
        )
        const latest = latestRes.rows[0]
        if (latest?.kind !== 'trip') {
          throw new DataError('熔断器当前未处于触发状态，无需复位', 'conflict')
        }

        // 确保 reset 时间戳严格晚于最近一条 trip（消除冻结时钟/同毫秒随机 UUID 破平局的 50% 翻转边界）
        const latestTripMs = Date.parse(toIsoRequired(latest.created_at))
        const effectiveResetMs = Number.isFinite(latestTripMs) ? Math.max(now(), latestTripMs + 1) : now()
        const effectiveResetIso = new Date(effectiveResetMs).toISOString()

        const eventId = crypto.randomUUID()
        await client.query(
          `INSERT INTO public.agent_breaker_events (id, kind, run_id, actor, created_at)
           VALUES ($1::uuid, 'reset', NULL, $2, $3::timestamptz)`,
          [eventId, operator, effectiveResetIso],
        )

        // 后台审计日志仅记结构化脱敏元数据（不含正文/PII）
        await client.query(
          `INSERT INTO public.admin_audit_logs (id, action, target_user_id, slice_id, meta, created_at)
           VALUES ($1::uuid, 'agent_breaker_reset', $2::uuid, '', $3::jsonb, $4::timestamptz)`,
          [
            crypto.randomUUID(),
            eventId,
            JSON.stringify({
              operator,
              breakerEventId: eventId,
              hasNote: Boolean(cleanNote),
            }),
            effectiveResetIso,
          ],
        )

        return {
          state: 'closed' as const,
          resetAt: effectiveResetIso,
          actor: operator,
        }
      })
    },

    // ───────── 5. 健康快照（复用 readAgentHealthSnapshot + HOST-INTEGRATION §10 观测指标） ─────────

    async getHealthSnapshot(): Promise<AgentAdminHealthView> {
      const nowMs = now()
      const checkedAt = new Date(nowMs).toISOString()
      const since24hIso = new Date(nowMs - 24 * 60 * 60_000).toISOString()

      const [base, metricsRes] = await Promise.all([
        readAgentHealthSnapshot({ pool, redis, config, now }),
        pool.query<{
          queued_runs: number
          running_runs: number
          waiting_human_runs: number
          pending_proposals: number
          pending_high_proposals: number
          total_runs_24h: number
          dead_letter_runs_24h: number
          retry_runs_24h: number
          overflow_allow_runs_24h: number
        }>(
          `SELECT
             (SELECT COUNT(*)::int FROM public.agent_runs WHERE status = 'queued') AS queued_runs,
             (SELECT COUNT(*)::int FROM public.agent_runs WHERE status = 'running') AS running_runs,
             (SELECT COUNT(*)::int FROM public.agent_runs WHERE status = 'waiting_human') AS waiting_human_runs,
             (SELECT COUNT(*)::int FROM public.agent_proposals WHERE status = 'pending') AS pending_proposals,
             (SELECT COUNT(*)::int FROM public.agent_proposals WHERE status = 'pending' AND priority = 'high') AS pending_high_proposals,
             (SELECT COUNT(*)::int FROM public.agent_runs WHERE created_at >= $1::timestamptz) AS total_runs_24h,
             (SELECT COUNT(*)::int FROM public.agent_runs WHERE created_at >= $1::timestamptz AND status = 'failed') AS dead_letter_runs_24h,
             (SELECT COUNT(*)::int FROM public.agent_runs WHERE created_at >= $1::timestamptz AND attempts >= 2) AS retry_runs_24h,
             (SELECT COUNT(*)::int FROM public.agent_runs
               WHERE created_at >= $1::timestamptz
                 AND final_route = 'allow'
                 AND (
                   (state_json->'reasons') @> '["force:sig.input_overflow"]'::jsonb
                   OR (state_json->'reasons') @> '["sig.input_overflow"]'::jsonb
                   OR (state_json->'merge'->'force') @> '["sig.input_overflow"]'::jsonb
                 )) AS overflow_allow_runs_24h`,
          [since24hIso],
        ),
      ])

      const m = metricsRes.rows[0]
      return {
        ...base,
        checkedAt,
        thresholds: {
          heartbeatStaleS: config.agentHeartbeatStaleS,
          maxLagS: config.agentMaxLagS,
        },
        queues: {
          queuedRuns: Number(m?.queued_runs ?? 0),
          runningRuns: Number(m?.running_runs ?? 0),
          waitingHumanRuns: Number(m?.waiting_human_runs ?? 0),
          pendingProposals: Number(m?.pending_proposals ?? 0),
          pendingHighProposals: Number(m?.pending_high_proposals ?? 0),
        },
        metrics24h: {
          totalRuns: Number(m?.total_runs_24h ?? 0),
          deadLetterRuns: Number(m?.dead_letter_runs_24h ?? 0),
          retryRuns: Number(m?.retry_runs_24h ?? 0),
          overflowAllowRuns: Number(m?.overflow_allow_runs_24h ?? 0),
        },
        worker: {
          embeddedEnabled: deps.workerStatus?.embeddedEnabled ?? false,
          effectiveMode: deps.workerStatus?.effectiveMode ?? null,
          downgraded: deps.workerStatus?.downgraded ?? null,
          registeredGraphs: runtime.registered(),
        },
      }
    },
  }
}

export type AgentAdminService = ReturnType<typeof createAgentAdminService>
