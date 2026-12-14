/**
 * V-AgentReviewer 管理后台路由与 SSE 实时事件流（Stage 2 Step 6）。
 *
 * 真相源：
 *  - `/Users/zy/Personal/aegis-reviewer/docs/HOST-INTEGRATION.md` §3.3–§3.4、§6、§9–§10
 *  - `/Users/zy/Personal/aegis-reviewer/docs/data/v-agent-reviewer.md` §9.2
 *
 * 安全与协议边界（docs/LEARNING.md §2）：
 * 1. 全量接口（含 SSE）统一走 `createAdminGuard`（`X-GS-Admin-Token` 头常量时间比对 + IP 失败滑窗防猜口令），
 *    严禁在 URL query 传递管理令牌（未带头直接 403，即使带头同时附带 query token 也主动拒绝 400）；
 * 2. 全部写接口统一前置 `assertWriteOriginAndHeader`（`X-GS-Requested-With: fetch` + Origin 白名单）；
 * 3. `POST /api/admin/agent/ask` 与 `POST /api/admin/agent/brief` 使用严格 Schema（`.strict()`），
 *    `ask` 仅接受管理员手写 1–500 字问题，杜绝误传或拼接 UGC 正文绕过 `<ugc>` 定界；
 * 4. SSE 通道先完成鉴权、目标存在性检查与订阅名额占位，再 `reply.hijack()` 发送 `text/event-stream`；
 *    推送帧均经 `AgentEventHub` 白名单投影（零原文/PII/坐标），并在连接关闭或 `app.close()` 时干净回收。
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { DataError } from '@/data/errors'

import type { AgentEventHub, SafeAgentRunEvent } from '../agent/eventBus'
import type { ServerConfig } from '../config'
import type { RedisClient } from '../redis/client'
import { assertWriteOriginAndHeader } from '../security/session'
import type { AgentAdminService } from '../services/agentAdmin.service'
import { createAdminGuard, parseBody } from './helpers'

const SSE_HEARTBEAT_INTERVAL_MS = 20_000
const FORBIDDEN_QUERY_TOKEN_KEYS = new Set(['token', 'admintoken', 'admin_token', 'x-gs-admin-token'])
const VALID_SSE_GRAPHS = new Set(['audit', 'brief', 'ask'])

const decideProposalSchema = z
  .object({
    decision: z.enum(['confirm', 'dismiss']).optional(),
    approve: z.array(z.string()).optional(),
    mark: z.enum(['false_positive', 'false_negative']).optional(),
    note: z.string().optional(),
  })
  .strict()

const resumeRunSchema = z
  .object({
    decision: z.enum(['confirm', 'dismiss']).optional(),
    mark: z.enum(['false_positive', 'false_negative']).optional(),
    approve: z.array(z.string()).optional(),
    note: z.string().optional(),
    notes: z.record(z.string(), z.string()).optional(),
  })
  .strict()

const triggerBriefSchema = z
  .object({
    kind: z.string(),
    days: z.number(),
    focus: z.string().optional(),
  })
  .strict()

const triggerAskSchema = z
  .object({
    question: z.string(),
    deadlineMs: z.number().optional(),
    sessionId: z.string().optional(),
  })
  .strict()

const triggerUnifiedRunSchema = z
  .object({
    graph: z.enum(['brief', 'ask']),
    kind: z.string().optional(),
    days: z.number().optional(),
    focus: z.string().optional(),
    question: z.string().optional(),
    deadlineMs: z.number().optional(),
    sessionId: z.string().optional(),
  })
  .strict()

const resetBreakerSchema = z
  .object({
    note: z.string().optional(),
  })
  .strict()

function assertNoQueryAdminToken(req: FastifyRequest): void {
  const query = req.query
  if (typeof query !== 'object' || query === null) return
  for (const key of Object.keys(query as Record<string, unknown>)) {
    if (FORBIDDEN_QUERY_TOKEN_KEYS.has(key.toLowerCase())) {
      throw new DataError(
        '管理令牌严禁通过 URL 查询参数传递，请使用 X-GS-Admin-Token 请求头',
        'invalid_input',
      )
    }
  }
}

function safeDownloadFilename(runId: string): string {
  const clean = runId.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 64) || 'run'
  return `agent-run-${clean}.jsonl`
}

function formatSseFrame(eventName: string, data: unknown): string {
  return `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`
}

export function registerAgentAdminRoutes(
  app: FastifyInstance,
  deps: {
    agentAdminService: AgentAdminService
    agentEventHub: AgentEventHub
    redis: RedisClient
    config: ServerConfig
    now: () => number
  },
): void {
  const { agentAdminService, agentEventHub, redis, config, now } = deps
  const requireAdmin = createAdminGuard({ redis, config, now })

  /**
   * 建立 SSE 响应流：先占位订阅（超并发上限直接返回 503，不提前 hijack），再写响应头并刷新首帧。
   * `filter` 用于按 `runId` 或 `graph` 过滤事件；所有载荷已由 `AgentEventHub` 白名单脱敏。
   */
  async function openSseStream(
    req: FastifyRequest,
    reply: FastifyReply,
    opts: {
      initialEvent: { name: string; data: unknown }
      filter: (event: SafeAgentRunEvent) => boolean
    },
  ): Promise<void> {
    let closed = false
    let hijacked = false
    let ready = false
    const buffered: SafeAgentRunEvent[] = []
    let unsubscribe: (() => void) | null = null
    let pingTimer: ReturnType<typeof setInterval> | null = null

    const safeWrite = (chunk: string): void => {
      if (closed || !hijacked || reply.raw.writableEnded || reply.raw.destroyed) return
      try {
        reply.raw.write(chunk)
      } catch {
        cleanup()
      }
    }

    const cleanup = (): void => {
      if (closed) return
      closed = true
      req.raw.off('close', cleanup)
      reply.raw.off('close', cleanup)
      reply.raw.off('error', cleanup)
      if (pingTimer) {
        clearInterval(pingTimer)
        pingTimer = null
      }
      const unsub = unsubscribe
      unsubscribe = null
      unsub?.()
      // 仅在已完成 reply.hijack() 后手动结束底层流，避免停机竞态在 Fastify 写 503 前提前关闭流报 ERR_STREAM_WRITE_AFTER_END（收口 High-2）
      if (hijacked && !reply.raw.writableEnded && !reply.raw.destroyed) {
        try {
          reply.raw.end()
        } catch {
          // ignore
        }
      }
    }

    // 在 await subscribe() 之前先挂载断连监听，防止等待共享 Redis 订阅建连期间客户端断开导致永久泄漏并发名额（收口 High-2）
    req.raw.on('close', cleanup)
    reply.raw.on('close', cleanup)
    reply.raw.on('error', cleanup)

    if (req.raw.destroyed || reply.raw.destroyed || reply.raw.writableEnded) {
      cleanup()
      return
    }

    const sub = await agentEventHub.subscribe({
      onEvent(event) {
        if (closed || !opts.filter(event)) return
        if (!ready) {
          if (buffered.length < 100) buffered.push(event)
          return
        }
        safeWrite(formatSseFrame('run_event', event))
      },
      onClose() {
        cleanup()
      },
    })

    if (!sub) {
      cleanup()
      if (req.raw.destroyed || reply.raw.destroyed || reply.raw.writableEnded) return
      throw new DataError('实时事件连接数已达上限，请稍后重试', 'unavailable')
    }
    unsubscribe = sub

    // 订阅返回后二次复核客户端是否在建连窗口内已断连或 hub 已停机
    if (closed || req.raw.destroyed || reply.raw.destroyed || reply.raw.writableEnded) {
      cleanup()
      return
    }

    const reqId = (req as unknown as { _gsReqId?: string })._gsReqId
    try {
      hijacked = true
      reply.hijack()
      reply.raw.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
        'X-Content-Type-Options': 'nosniff',
        ...(reqId ? { 'x-request-id': reqId } : {}),
      })
      if (typeof reply.raw.flushHeaders === 'function') {
        reply.raw.flushHeaders()
      }

      safeWrite(formatSseFrame(opts.initialEvent.name, opts.initialEvent.data))
      ready = true
      for (const item of buffered) {
        safeWrite(formatSseFrame('run_event', item))
      }
      buffered.length = 0
    } catch {
      cleanup()
      return
    }

    if (closed) return

    pingTimer = setInterval(() => {
      safeWrite(': ping\n\n')
    }, SSE_HEARTBEAT_INTERVAL_MS)
    pingTimer.unref()
  }

  // 1. GET /api/admin/agent/health（复用 readAgentHealthSnapshot + HOST-INTEGRATION §10 指标）
  app.get('/api/admin/agent/health', async (req, reply) => {
    await requireAdmin(req)
    assertNoQueryAdminToken(req)
    const snapshot = await agentAdminService.getHealthSnapshot()
    reply.header('Cache-Control', 'no-store')
    return reply.status(200).send(snapshot)
  })

  // 2. GET /api/admin/agent/breaker & POST /api/admin/agent/breaker/reset
  app.get('/api/admin/agent/breaker', async (req, reply) => {
    await requireAdmin(req)
    assertNoQueryAdminToken(req)
    const view = await agentAdminService.getBreakerStatus()
    reply.header('Cache-Control', 'no-store')
    return reply.status(200).send(view)
  })

  app.post('/api/admin/agent/breaker/reset', async (req, reply) => {
    assertWriteOriginAndHeader(req, config)
    await requireAdmin(req)
    assertNoQueryAdminToken(req)
    const body = parseBody(resetBreakerSchema, req.body ?? {})
    const result = await agentAdminService.resetBreaker(body)
    return reply.status(200).send(result)
  })

  // 3. GET /api/admin/agent/proposals & GET /api/admin/agent/proposals/:id & POST /:id/decide
  app.get('/api/admin/agent/proposals', async (req, reply) => {
    await requireAdmin(req)
    assertNoQueryAdminToken(req)
    const query = req.query as {
      status?: string
      kind?: string
      priority?: string
      runId?: string
      cursor?: string
      limit?: string
    }
    const result = await agentAdminService.listProposals({
      status: query.status,
      kind: query.kind,
      priority: query.priority,
      runId: query.runId,
      cursor: query.cursor,
      limit: query.limit,
    })
    reply.header('Cache-Control', 'no-store')
    return reply.status(200).send(result)
  })

  app.get('/api/admin/agent/proposals/:id', async (req, reply) => {
    await requireAdmin(req)
    assertNoQueryAdminToken(req)
    const { id } = req.params as { id: string }
    const detail = await agentAdminService.getProposalDetail(id)
    reply.header('Cache-Control', 'no-store')
    return reply.status(200).send(detail)
  })

  app.post('/api/admin/agent/proposals/:id/decide', async (req, reply) => {
    assertWriteOriginAndHeader(req, config)
    await requireAdmin(req)
    assertNoQueryAdminToken(req)
    const { id } = req.params as { id: string }
    const body = parseBody(decideProposalSchema, req.body)
    const result = await agentAdminService.decideProposal(id, body)
    return reply.status(200).send(result)
  })

  // 4. GET /api/admin/agent/runs（键集分页）& POST /api/admin/agent/runs（统一触发 brief/ask）
  app.get('/api/admin/agent/runs', async (req, reply) => {
    await requireAdmin(req)
    assertNoQueryAdminToken(req)
    const query = req.query as {
      graph?: string
      status?: string
      finalRoute?: string
      targetType?: string
      targetId?: string
      failed?: string
      overflowAllow?: string
      cursor?: string
      limit?: string
    }
    const result = await agentAdminService.listRuns({
      graph: query.graph,
      status: query.status,
      finalRoute: query.finalRoute,
      targetType: query.targetType,
      targetId: query.targetId,
      failed: query.failed,
      overflowAllow: query.overflowAllow,
      cursor: query.cursor,
      limit: query.limit,
    })
    reply.header('Cache-Control', 'no-store')
    return reply.status(200).send(result)
  })

  app.post('/api/admin/agent/runs', async (req, reply) => {
    assertWriteOriginAndHeader(req, config)
    await requireAdmin(req)
    assertNoQueryAdminToken(req)
    const body = parseBody(triggerUnifiedRunSchema, req.body)
    if (body.graph === 'brief') {
      if (body.question !== undefined || body.deadlineMs !== undefined || body.sessionId !== undefined) {
        throw new DataError('请求内容无效', 'invalid_input')
      }
      if (body.kind === undefined || body.days === undefined) {
        throw new DataError('请提供简报 kind 与 days 参数', 'invalid_input')
      }
      const created = await agentAdminService.triggerBrief({
        kind: body.kind,
        days: body.days,
        focus: body.focus,
      })
      return reply.status(202).send(created)
    }

    if (body.kind !== undefined || body.days !== undefined || body.focus !== undefined) {
      throw new DataError('请求内容无效', 'invalid_input')
    }
    if (body.question === undefined) {
      throw new DataError('问题不能为空', 'invalid_input')
    }
    const created = await agentAdminService.triggerAsk({
      question: body.question,
      deadlineMs: body.deadlineMs,
      sessionId: body.sessionId,
    })
    return reply.status(202).send(created)
  })

  // 5. POST /api/admin/agent/brief & POST /api/admin/agent/ask & POST /api/admin/agent/copilot/moderation/:id
  app.post('/api/admin/agent/brief', async (req, reply) => {
    assertWriteOriginAndHeader(req, config)
    await requireAdmin(req)
    assertNoQueryAdminToken(req)
    const body = parseBody(triggerBriefSchema, req.body)
    const created = await agentAdminService.triggerBrief(body)
    return reply.status(202).send(created)
  })

  app.post('/api/admin/agent/ask', async (req, reply) => {
    assertWriteOriginAndHeader(req, config)
    await requireAdmin(req)
    assertNoQueryAdminToken(req)
    const body = parseBody(triggerAskSchema, req.body)
    const created = await agentAdminService.triggerAsk(body)
    return reply.status(202).send(created)
  })

  app.post('/api/admin/agent/copilot/moderation/:id', async (req, reply) => {
    assertWriteOriginAndHeader(req, config)
    await requireAdmin(req)
    assertNoQueryAdminToken(req)
    const { id } = req.params as { id: string }
    const created = await agentAdminService.triggerCopilotModeration(id)
    return reply.status(202).send(created)
  })

  // 6. GET /api/admin/agent/runs/:id & /steps & /recording（JSONL）& POST /:id/resume
  app.get('/api/admin/agent/runs/:id', async (req, reply) => {
    await requireAdmin(req)
    assertNoQueryAdminToken(req)
    const { id } = req.params as { id: string }
    const detail = await agentAdminService.getRunDetail(id)
    reply.header('Cache-Control', 'no-store')
    return reply.status(200).send(detail)
  })

  app.get('/api/admin/agent/runs/:id/steps', async (req, reply) => {
    await requireAdmin(req)
    assertNoQueryAdminToken(req)
    const { id } = req.params as { id: string }
    const steps = await agentAdminService.getRunSteps(id)
    reply.header('Cache-Control', 'no-store')
    return reply.status(200).send(steps)
  })

  app.post('/api/admin/agent/runs/:id/resume', async (req, reply) => {
    assertWriteOriginAndHeader(req, config)
    await requireAdmin(req)
    assertNoQueryAdminToken(req)
    const { id } = req.params as { id: string }
    const body = parseBody(resumeRunSchema, req.body)
    const result = await agentAdminService.resumeRun(id, body)
    return reply.status(200).send(result)
  })

  app.get('/api/admin/agent/runs/:id/recording', async (req, reply) => {
    await requireAdmin(req)
    assertNoQueryAdminToken(req)
    const { id } = req.params as { id: string }
    const exported = await agentAdminService.exportRunRecordingJsonl(id)
    reply.header('Content-Type', 'application/x-ndjson; charset=utf-8')
    reply.header('Content-Disposition', `attachment; filename="${safeDownloadFilename(exported.runId)}"`)
    reply.header('Cache-Control', 'no-store')
    reply.header('X-Content-Type-Options', 'nosniff')
    return reply.status(200).send(exported.jsonl)
  })

  // 7. SSE 实时事件流（全局 /events 与单运行 /runs/:id/stream；严格使用 X-GS-Admin-Token 头鉴权，绝不放 query）
  app.get('/api/admin/agent/events', async (req, reply) => {
    await requireAdmin(req)
    assertNoQueryAdminToken(req)
    const query = req.query as { graph?: string; runId?: string }
    const graphFilter = query.graph?.trim() || undefined
    const runIdFilter = query.runId?.trim() || undefined
    if (graphFilter !== undefined && !VALID_SSE_GRAPHS.has(graphFilter)) {
      throw new DataError('无效的图类型筛选', 'invalid_input')
    }
    await openSseStream(req, reply, {
      initialEvent: {
        name: 'connected',
        data: {
          ok: true,
          ...(graphFilter ? { graph: graphFilter } : {}),
          ...(runIdFilter ? { runId: runIdFilter } : {}),
        },
      },
      filter: (event) => {
        if (runIdFilter && event.runId !== runIdFilter) return false
        // fail-closed：显式指定 graph 筛选时严格要求事件携带匹配的 graph（收口 M-1）
        if (graphFilter && event.graph !== graphFilter) return false
        return true
      },
    })
  })

  app.get('/api/admin/agent/runs/:id/stream', async (req, reply) => {
    await requireAdmin(req)
    assertNoQueryAdminToken(req)
    const { id } = req.params as { id: string }
    const snapshot = await agentAdminService.getRunStreamSnapshot(id)
    if (!snapshot) {
      throw new DataError('运行不存在', 'not_found')
    }
    await openSseStream(req, reply, {
      initialEvent: { name: 'snapshot', data: snapshot },
      filter: (event) => event.runId === snapshot.runId,
    })
  })
}
