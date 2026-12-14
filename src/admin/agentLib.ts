/**
 * V-AgentReviewer 管理后台工作台纯逻辑与脱敏工具（Stage 3）。
 * 零 React / DOM 依赖，便于独立单元测试覆盖：
 * - 查询参数构建（严禁在 URL query 拼接管理口令）；
 * - `fetch` ReadableStream SSE 分帧解析（处理拆包、CRLF、心跳注释与白名单字段投影）；
 * - 管理端防线：剥离中间未核对 `draft` 字段、剥离口令/高精度坐标、校验 brief/ask/备注输入。
 */
import { sanitizeAdminDisplayText, shortId, validateTextLength } from './lib'

export type AgentAuditMode = 'off' | 'shadow' | 'propose' | 'enforce'
export type AgentGraph = 'audit' | 'brief' | 'ask'
export type AgentRunStatus = 'queued' | 'running' | 'waiting_human' | 'done' | 'failed'
export type AgentFinalRoute = 'allow' | 'escalate' | 'high_risk' | 'skipped'
export type AgentProposalKind = 'content_moderation' | 'collection' | 'announcement' | 'ops_ticket'
export type AgentProposalStatus = 'pending' | 'confirmed' | 'dismissed'
export type AgentProposalPriority = 'high' | 'normal'
export type AgentProposalMark = 'false_positive' | 'false_negative'
export type AgentBriefKind = 'daily' | 'anomaly'
export type AgentEventStatus =
  | 'running'
  | 'done'
  | 'waiting_human'
  | 'retry'
  | 'dead_letter'
  | 'skipped'
  | 'abandoned'
  | 'dead_letter_failed'
  | 'unregistered'

export interface AgentProposalSummary {
  id: string
  runId: string
  kind: AgentProposalKind
  slot: number
  priority: AgentProposalPriority
  status: AgentProposalStatus
  payload: unknown
  decidedBy: string | null
  decisionNote: string | null
  mark: AgentProposalMark | null
  createdAt: string
  decidedAt: string | null
  run: {
    graph: string
    graphVersion: string
    status: AgentRunStatus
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
    status: AgentRunStatus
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
    kind: AgentProposalKind
    slot: number
    priority: AgentProposalPriority
    status: AgentProposalStatus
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
  status: AgentRunStatus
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
    kind: AgentProposalKind
    slot: number
    priority: AgentProposalPriority
    status: AgentProposalStatus
    decidedBy: string | null
    decisionNote: string | null
    mark: AgentProposalMark | null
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

export interface AgentHealthView {
  mode: AgentAuditMode
  autoHide: boolean
  heartbeatAlive: boolean
  heartbeatAgeSeconds: number | null
  oldestUnauditedLagSeconds: number | null
  covering: boolean
  breakerState: 'closed' | 'tripped'
  tokens24h: {
    total: number
    byGraph: Record<string, { runs: number; tokens: number }>
  }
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

export interface SafeAgentSseEvent {
  runId: string
  seq: number
  node: string
  status: AgentEventStatus
  ms: number
  ts: string
  route?: string
  error?: string
  graph?: string
  graphVersion?: string
}

export interface ParsedSseFrame {
  event: string
  data: unknown
}

export const AGENT_MODE_LABELS: Readonly<Record<AgentAuditMode, string>> = Object.freeze({
  off: '已关闭',
  shadow: '影子观测',
  propose: '提案模式',
  enforce: '强执模式',
})

export const AGENT_GRAPH_LABELS: Readonly<Record<string, string>> = Object.freeze({
  audit: '内容审单',
  brief: '运营简报',
  ask: '运维问答',
})

export const AGENT_RUN_STATUS_LABELS: Readonly<Record<AgentRunStatus, string>> = Object.freeze({
  queued: '排队中',
  running: '执行中',
  waiting_human: '待人工裁决',
  done: '已完成',
  failed: '已失败',
})

export const AGENT_ROUTE_LABELS: Readonly<Record<string, string>> = Object.freeze({
  allow: '放行',
  escalate: '转人工',
  high_risk: '高危拦截',
  skipped: '已跳过',
})

export const AGENT_PROPOSAL_KIND_LABELS: Readonly<Record<AgentProposalKind, string>> = Object.freeze({
  content_moderation: '内容审核',
  collection: '精选专题',
  announcement: '公告草稿',
  ops_ticket: '运维工单',
})

export const AGENT_PROPOSAL_STATUS_LABELS: Readonly<Record<AgentProposalStatus, string>> = Object.freeze({
  pending: '待裁决',
  confirmed: '已确认',
  dismissed: '已驳回',
})

export const AGENT_EVENT_STATUS_LABELS: Readonly<Record<AgentEventStatus, string>> = Object.freeze({
  running: '执行中',
  done: '完成',
  waiting_human: '等人工',
  retry: '重试',
  dead_letter: '死信',
  skipped: '跳过',
  abandoned: '放弃',
  dead_letter_failed: '死信建卡失败',
  unregistered: '未注册版本',
})

export const AGENT_TARGET_TYPE_LABELS: Readonly<Record<string, string>> = Object.freeze({
  post: '帖子',
  comment: '评论',
  signal: '信号',
})

export const AGENT_MARK_LABELS: Readonly<Record<AgentProposalMark, string>> = Object.freeze({
  false_positive: '误报',
  false_negative: '漏报',
})

export const AGENT_SSE_STATE_LABELS: Readonly<Record<'connecting' | 'connected' | 'reconnecting' | 'closed' | 'error', string>> = Object.freeze({
  connecting: '连接中',
  connected: '已连接',
  reconnecting: '重连中',
  closed: '已断开',
  error: '连接异常',
})

export const MAX_AGENT_DECISION_NOTE_LEN = 500
export const MAX_AGENT_ASK_LEN = 500
export const MAX_AGENT_BRIEF_FOCUS_LEN = 120
export const MAX_AGENT_ASK_DEADLINE_S = 300

function clampLimit(limit?: number): number {
  if (limit === undefined) return 20
  if (!Number.isInteger(limit) || limit < 1) return 1
  if (limit > 50) return 50
  return limit
}

export function buildAgentProposalsPath(params: {
  status?: 'all' | AgentProposalStatus
  kind?: 'all' | AgentProposalKind
  priority?: 'all' | AgentProposalPriority
  runId?: string
  cursor?: string | null
  limit?: number
} = {}): string {
  const sp = new URLSearchParams()
  if (params.status && params.status !== 'all') sp.set('status', params.status)
  if (params.kind && params.kind !== 'all') sp.set('kind', params.kind)
  if (params.priority && params.priority !== 'all') sp.set('priority', params.priority)
  if (params.runId?.trim()) sp.set('runId', params.runId.trim())
  if (params.cursor) sp.set('cursor', params.cursor)
  sp.set('limit', String(clampLimit(params.limit)))
  return `/admin/agent/proposals?${sp.toString()}`
}

export function buildAgentRunsPath(params: {
  graph?: 'all' | AgentGraph
  status?: 'all' | AgentRunStatus
  finalRoute?: 'all' | AgentFinalRoute
  failed?: boolean
  overflowAllow?: boolean
  cursor?: string | null
  limit?: number
} = {}): string {
  const sp = new URLSearchParams()
  if (params.graph && params.graph !== 'all') sp.set('graph', params.graph)
  if (params.status && params.status !== 'all') sp.set('status', params.status)
  if (params.finalRoute && params.finalRoute !== 'all') sp.set('finalRoute', params.finalRoute)
  if (params.failed) sp.set('failed', 'true')
  if (params.overflowAllow) sp.set('overflowAllow', 'true')
  if (params.cursor) sp.set('cursor', params.cursor)
  sp.set('limit', String(clampLimit(params.limit)))
  return `/admin/agent/runs?${sp.toString()}`
}

/**
 * 构建全局 SSE 路径：严格只允许 `graph` 与 `runId` 白名单查询参数，绝不拼接管理口令。
 */
export function buildAgentEventsPath(params: { graph?: 'all' | AgentGraph; runId?: string } = {}): string {
  const sp = new URLSearchParams()
  if (params.graph && params.graph !== 'all') sp.set('graph', params.graph)
  if (params.runId?.trim()) sp.set('runId', params.runId.trim())
  const qs = sp.toString()
  return `/admin/agent/events${qs ? `?${qs}` : ''}`
}

/**
 * 增量解析 SSE 文本流（支持任意分片、CRLF/LF、`: ping` 心跳注释与多行 `data:`）。
 */
export function parseSseChunk(
  prevBuffer: string,
  incoming: string,
): { frames: ParsedSseFrame[]; rest: string } {
  const normalized = (prevBuffer + incoming).replace(/\r\n/g, '\n')
  const frames: ParsedSseFrame[] = []
  let rest = normalized

  let sepIdx = rest.indexOf('\n\n')
  while (sepIdx >= 0) {
    const block = rest.slice(0, sepIdx)
    rest = rest.slice(sepIdx + 2)
    sepIdx = rest.indexOf('\n\n')

    if (!block.trim()) continue
    let eventName = 'message'
    const dataLines: string[] = []
    for (const line of block.split('\n')) {
      if (!line || line.startsWith(':')) continue
      if (line.startsWith('event:')) {
        eventName = line.slice(6).trim() || 'message'
      } else if (line.startsWith('data:')) {
        const raw = line.slice(5)
        dataLines.push(raw.startsWith(' ') ? raw.slice(1) : raw)
      }
    }
    if (dataLines.length === 0) continue
    const rawData = dataLines.join('\n')
    let parsed: unknown = rawData
    try {
      parsed = JSON.parse(rawData)
    } catch {
      // 保留原始文本
    }
    frames.push({ event: eventName, data: parsed })
  }

  return { frames, rest }
}

const VALID_EVENT_STATUSES: ReadonlySet<string> = new Set<AgentEventStatus>([
  'running',
  'done',
  'waiting_human',
  'retry',
  'dead_letter',
  'skipped',
  'abandoned',
  'dead_letter_failed',
  'unregistered',
])

/** 客户端侧二次白名单校验 SSE `run_event` 载荷，防御异常帧或未知字段 */
export function parseSafeSseEvent(raw: unknown, secretToken?: string): SafeAgentSseEvent | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>
  if (typeof r.runId !== 'string' || typeof r.node !== 'string' || typeof r.status !== 'string') return null
  if (!VALID_EVENT_STATUSES.has(r.status)) return null
  if (typeof r.seq !== 'number' || typeof r.ms !== 'number' || typeof r.ts !== 'string') return null

  return {
    runId: sanitizeAdminDisplayText(r.runId, secretToken),
    seq: r.seq,
    node: sanitizeAdminDisplayText(r.node, secretToken),
    status: r.status as AgentEventStatus,
    ms: r.ms,
    ts: r.ts,
    ...(typeof r.route === 'string' ? { route: sanitizeAdminDisplayText(r.route, secretToken) } : {}),
    ...(typeof r.error === 'string' ? { error: sanitizeAdminDisplayText(r.error, secretToken) } : {}),
    ...(typeof r.graph === 'string' ? { graph: sanitizeAdminDisplayText(r.graph, secretToken) } : {}),
    ...(typeof r.graphVersion === 'string' ? { graphVersion: sanitizeAdminDisplayText(r.graphVersion, secretToken) } : {}),
  }
}

/**
 * 前端纵深防线（HOST-INTEGRATION §9）：递归剥离任何 `draft` 字段并对所有字符串做脱敏，
 * 确保即使后端升级或异常回包，管理端也绝不渲染未核对中间稿、坐标或口令。
 */
export function stripDraftFields(value: unknown, secretToken?: string, depth = 0): unknown {
  if (depth > 8) return '[已截断]'
  if (typeof value === 'string') return sanitizeAdminDisplayText(value, secretToken)
  if (value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) {
    return value.map((item) => stripDraftFields(item, secretToken, depth + 1))
  }
  const out: Record<string, unknown> = {}
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    if (key === 'draft') continue
    out[key] = stripDraftFields(val, secretToken, depth + 1)
  }
  return out
}

/** 从运行 state 中只提取经 `output_gate`/`cite_check` 核对后的 `answer` 或 `brief`（绝不读取 `draft`） */
export function extractVerifiedRunOutput(
  state: unknown,
  key: 'answer' | 'brief',
  secretToken?: string,
): { source: string; text: string } | null {
  if (typeof state !== 'object' || state === null || Array.isArray(state)) return null
  const block = (state as Record<string, unknown>)[key]
  if (typeof block !== 'object' || block === null || Array.isArray(block)) return null
  const b = block as Record<string, unknown>
  if (typeof b.source !== 'string' || typeof b.text !== 'string') return null
  return {
    source: sanitizeAdminDisplayText(b.source, secretToken),
    text: sanitizeAdminDisplayText(b.text, secretToken),
  }
}

export interface ProposalDisplayInfo {
  headline: string
  body: string | null
  labels: string[]
  reasons: string[]
  refs: string[]
  targetSummary: string | null
  hidden: boolean
  deadLetterReason: string | null
  mergeRule: string | null
  authorRef: string | null
}

/** 提取提案卡脱敏展示摘要（兼容内容审核卡与运营简报/问答提案卡） */
export function extractProposalDisplay(proposal: AgentProposalSummary, secretToken?: string): ProposalDisplayInfo {
  const clean = (s: unknown): string | null =>
    typeof s === 'string' && s.trim() ? sanitizeAdminDisplayText(s.trim(), secretToken) : null

  const p =
    typeof proposal.payload === 'object' && proposal.payload !== null && !Array.isArray(proposal.payload)
      ? (proposal.payload as Record<string, unknown>)
      : {}

  const labels = Array.isArray(p.labels)
    ? p.labels.filter((x): x is string => typeof x === 'string').map((x) => sanitizeAdminDisplayText(x, secretToken))
    : []
  const reasons = Array.isArray(p.reasons)
    ? p.reasons.filter((x): x is string => typeof x === 'string').map((x) => sanitizeAdminDisplayText(x, secretToken))
    : []
  const refs = Array.isArray(p.refs)
    ? p.refs.filter((x): x is string => typeof x === 'string').map((x) => sanitizeAdminDisplayText(x, secretToken))
    : []

  const deadLetterObj =
    typeof p.deadLetter === 'object' && p.deadLetter !== null && !Array.isArray(p.deadLetter)
      ? (p.deadLetter as Record<string, unknown>)
      : null
  const deadLetterReason = clean(deadLetterObj?.reason) ?? (typeof p.deadLetter === 'string' ? clean(p.deadLetter) : null)

  const targetType = proposal.run.targetType
  const targetId = proposal.run.targetId
  const targetSummary =
    targetType && targetId
      ? `${AGENT_TARGET_TYPE_LABELS[targetType] ?? targetType} ${shortId(targetId)}${proposal.run.contentVersion !== null ? ` · v${proposal.run.contentVersion}` : ''}`
      : null

  if (proposal.kind === 'content_moderation') {
    const snippet = clean(p.sanitizedSnippet)
    const l2Reason = clean(p.l2Reason)
    return {
      headline: snippet ?? l2Reason ?? targetSummary ?? `审单提案 ${shortId(proposal.id)}`,
      body: snippet && l2Reason ? l2Reason : null,
      labels,
      reasons,
      refs,
      targetSummary,
      hidden: p.hidden === true,
      deadLetterReason,
      mergeRule: clean(p.mergeRule),
      authorRef: clean(p.authorRef),
    }
  }

  const title = clean(p.title) ?? `${AGENT_PROPOSAL_KIND_LABELS[proposal.kind]} #${proposal.slot + 1}`
  const body = clean(p.body)
  return {
    headline: title,
    body,
    labels,
    reasons,
    refs,
    targetSummary,
    hidden: false,
    deadLetterReason,
    mergeRule: null,
    authorRef: null,
  }
}

export function sumRunTokens(tokens: Record<string, unknown> | null | undefined): number {
  if (!tokens || typeof tokens !== 'object') return 0
  let total = 0
  for (const val of Object.values(tokens)) {
    if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
      total += val
    }
  }
  return Math.round(total)
}

export function formatDurationMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return '—'
  if (ms < 1000) return `${Math.round(ms)}ms`
  return `${(ms / 1000).toFixed(1)}s`
}

export function formatSecondsCompact(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return '—'
  if (seconds < 60) return `${Math.round(seconds)}s`
  const mins = Math.floor(seconds / 60)
  const rem = Math.round(seconds % 60)
  if (mins < 60) return rem > 0 ? `${mins}分${rem}秒` : `${mins}分`
  const hours = Math.floor(mins / 60)
  const remMins = mins % 60
  return remMins > 0 ? `${hours}时${remMins}分` : `${hours}时`
}

export function validateBriefForm(input: {
  kind: AgentBriefKind
  days: number
  focus: string
}): { ok: true; value: { kind: AgentBriefKind; days: number; focus?: string } } | { ok: false; error: string } {
  if (input.kind !== 'daily' && input.kind !== 'anomaly') {
    return { ok: false, error: '简报类型只能是每日简报或异常归因' }
  }
  if (!Number.isInteger(input.days) || input.days < 1 || input.days > 30) {
    return { ok: false, error: '统计天数需为 1–30 的整数' }
  }
  const focusTrimmed = input.focus.trim()
  if (focusTrimmed.length > 0) {
    if ([...focusTrimmed].length > MAX_AGENT_BRIEF_FOCUS_LEN) {
      return { ok: false, error: `关注重点不能超过 ${MAX_AGENT_BRIEF_FOCUS_LEN} 字` }
    }
    return { ok: true, value: { kind: input.kind, days: input.days, focus: focusTrimmed } }
  }
  return { ok: true, value: { kind: input.kind, days: input.days } }
}

export function validateAskForm(input: {
  question: string
  deadlineSeconds: number
}): { ok: true; value: { question: string; deadlineMs: number } } | { ok: false; error: string } {
  const checked = validateTextLength(input.question, 1, MAX_AGENT_ASK_LEN, '运维问题')
  if (!checked.ok) return checked
  if (!Number.isFinite(input.deadlineSeconds) || input.deadlineSeconds < 10 || input.deadlineSeconds > MAX_AGENT_ASK_DEADLINE_S) {
    return { ok: false, error: `截止时长需在 10–${MAX_AGENT_ASK_DEADLINE_S} 秒之间` }
  }
  return {
    ok: true,
    value: {
      question: checked.value,
      deadlineMs: Math.round(input.deadlineSeconds * 1000),
    },
  }
}

export function validateOptionalNote(raw: string): { ok: true; value: string | undefined } | { ok: false; error: string } {
  const trimmed = raw.trim()
  if (!trimmed) return { ok: true, value: undefined }
  const checked = validateTextLength(trimmed, 1, MAX_AGENT_DECISION_NOTE_LEN, '备注')
  if (!checked.ok) return checked
  return { ok: true, value: checked.value }
}

/** 从 Content-Disposition 安全提取下载文件名，剥离路径穿越字符与前导点 */
export function parseDownloadFilename(headerValue: string | null, runId: string): string {
  const fallback = `agent-run-${runId.replace(/[^A-Za-z0-9._-]/g, '_').replace(/^\.+/, '').slice(0, 64) || 'run'}.jsonl`
  if (!headerValue) return fallback
  const match = /filename="([^"]+)"/i.exec(headerValue)
  const raw = match?.[1]?.trim()
  if (!raw) return fallback
  const safe = raw.replace(/[^A-Za-z0-9._-]/g, '_').replace(/^\.+/, '').slice(0, 96)
  return safe || fallback
}
