/**
 * V-AgentReviewer 管理后台 HTTP 与 SSE 客户端（Stage 3）。
 *
 * 安全红线：
 * 1. 全量接口（含 SSE 事件流与 JSONL 录制下载）统一通过 `X-GS-Admin-Token` 请求头鉴权，
 *    严禁在 URL query 参数中传递任何管理员口令；
 * 2. SSE 基于原生 `fetch` + `ReadableStream` 实现（不用 `EventSource`），支持 `AbortController` 干净取消与指数退避重连；
 * 3. 所有请求强制 `credentials: 'omit'`、`cache: 'no-store'`、`referrerPolicy: 'no-referrer'`，
 *    错误消息统一经 `sanitizeAdminDisplayText` 剥离口令与高精度坐标。
 */
import { AdminApiError } from './client'
import { sanitizeAdminDisplayText } from './lib'
import {
  buildAgentEventsPath,
  buildAgentProposalsPath,
  buildAgentRunsPath,
  parseDownloadFilename,
  parseSafeSseEvent,
  parseSseChunk,
  type AgentBreakerView,
  type AgentBriefKind,
  type AgentFinalRoute,
  type AgentGraph,
  type AgentHealthView,
  type AgentProposalDetail,
  type AgentProposalKind,
  type AgentProposalMark,
  type AgentProposalPriority,
  type AgentProposalStatus,
  type AgentProposalSummary,
  type AgentRunDetail,
  type AgentRunStatus,
  type AgentRunSummary,
  type AgentStepView,
  type SafeAgentSseEvent,
} from './agentLib'

export type SseConnectionState = 'connecting' | 'connected' | 'reconnecting' | 'closed' | 'error'

export interface SseSubscriptionHandle {
  close(): void
}

export interface AgentStreamSnapshot {
  runId: string
  graph: string
  graphVersion: string
  status: AgentRunStatus
  currentNode: string
  stepCount: number
  finalRoute: string | null
}

export interface AgentAdminClient {
  getHealth(): Promise<AgentHealthView>
  getBreaker(): Promise<AgentBreakerView>
  resetBreaker(note?: string): Promise<{ state: 'closed'; resetAt: string; actor: string }>
  listProposals(params?: {
    status?: 'all' | AgentProposalStatus
    kind?: 'all' | AgentProposalKind
    priority?: 'all' | AgentProposalPriority
    runId?: string
    cursor?: string | null
    limit?: number
  }): Promise<{ items: AgentProposalSummary[]; nextCursor: string | null }>
  getProposalDetail(id: string): Promise<AgentProposalDetail>
  decideProposal(
    id: string,
    input: {
      decision?: 'confirm' | 'dismiss'
      approve?: string[]
      mark?: AgentProposalMark
      note?: string
    },
  ): Promise<{
    proposal: AgentProposalSummary
    runId: string
    runStatus: 'queued'
    accepted: true
    requeued: boolean
  }>
  listRuns(params?: {
    graph?: 'all' | AgentGraph
    status?: 'all' | AgentRunStatus
    finalRoute?: 'all' | AgentFinalRoute
    failed?: boolean
    overflowAllow?: boolean
    cursor?: string | null
    limit?: number
  }): Promise<{ items: AgentRunSummary[]; nextCursor: string | null }>
  getRunDetail(id: string): Promise<AgentRunDetail>
  getRunSteps(id: string): Promise<{ runId: string; items: AgentStepView[] }>
  resumeRun(
    id: string,
    input: {
      decision?: 'confirm' | 'dismiss'
      mark?: AgentProposalMark
      approve?: string[]
      note?: string
      notes?: Record<string, string>
    },
  ): Promise<{ runId: string; runStatus: 'queued'; accepted: true; requeued: boolean }>
  fetchRunRecording(id: string): Promise<{ blob: Blob; filename: string }>
  triggerBrief(input: {
    kind: AgentBriefKind
    days: number
    focus?: string
  }): Promise<{ runId: string; graph: 'brief'; status: 'queued' }>
  triggerAsk(input: {
    question: string
    deadlineMs?: number
    sessionId?: string
  }): Promise<{ runId: string; sessionId: string; graph: 'ask'; status: 'queued' }>
  triggerCopilotModeration(id: string): Promise<{ runId: string; graph: 'audit'; status: 'queued' }>
  subscribeEvents(
    params: { graph?: 'all' | AgentGraph; runId?: string },
    handlers: {
      onStateChange?: (state: SseConnectionState, error?: string) => void
      onEvent: (event: SafeAgentSseEvent) => void
    },
  ): SseSubscriptionHandle
  subscribeRunStream(
    runId: string,
    handlers: {
      onStateChange?: (state: SseConnectionState, error?: string) => void
      onSnapshot?: (snapshot: AgentStreamSnapshot) => void
      onEvent: (event: SafeAgentSseEvent) => void
    },
  ): SseSubscriptionHandle
}

function isPrivateScopeForbidden(code: string | undefined, reason: string | undefined): boolean {
  return code === 'AGENT_PRIVATE_SCOPE' || Boolean(reason && reason.includes('AGENT_PRIVATE_SCOPE'))
}

export function createAgentAdminClient(
  getToken: () => string,
  onUnauthorized?: () => void,
  fetchImpl: typeof fetch = fetch,
): AgentAdminClient {
  async function requestJson<T>(
    path: string,
    options: { method?: 'GET' | 'POST'; body?: unknown } = {},
  ): Promise<T> {
    const method = options.method ?? 'GET'
    const token = getToken().trim()
    const headers: Record<string, string> = {
      accept: 'application/json',
      'x-gs-requested-with': 'fetch',
    }
    if (token) {
      headers['x-gs-admin-token'] = token
    }
    if (options.body !== undefined) {
      headers['content-type'] = 'application/json'
    }

    let res: Response
    try {
      res = await fetchImpl(`/api${path}`, {
        method,
        headers,
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
        credentials: 'omit',
        cache: 'no-store',
        referrerPolicy: 'no-referrer',
      })
    } catch {
      throw new AdminApiError(0, 'network', '没能连上服务，请检查网络后重试')
    }

    let payload: unknown
    try {
      payload = await res.json()
    } catch {
      payload = null
    }

    if (!res.ok) {
      const errObj =
        typeof payload === 'object' && payload !== null && 'error' in payload
          ? (payload as { error?: { code?: string; reason?: string; field?: string } }).error
          : undefined
      const code =
        errObj?.code ??
        (res.status === 429
          ? 'rate_limited'
          : res.status === 409
            ? 'conflict'
            : res.status === 403
              ? 'forbidden'
              : 'unknown')
      const rawReason =
        errObj?.reason ??
        (res.status === 429
          ? '操作太频繁，请稍后再试'
          : res.status === 409
            ? '状态已变化，请刷新后重试'
            : res.status === 403
              ? '口令不对或无权限访问'
              : `请求失败（${res.status}）`)
      const safeMessage = sanitizeAdminDisplayText(rawReason, token)
      if (res.status === 403 && !isPrivateScopeForbidden(errObj?.code, rawReason)) {
        onUnauthorized?.()
      }
      throw new AdminApiError(res.status, code, safeMessage, errObj?.field)
    }

    return payload as T
  }

  function openHeaderSse(
    path: string,
    handlers: {
      onStateChange?: (state: SseConnectionState, error?: string) => void
      onSnapshot?: (snapshot: AgentStreamSnapshot) => void
      onEvent: (event: SafeAgentSseEvent) => void
      autoReconnect?: boolean
    },
  ): SseSubscriptionHandle {
    let closed = false
    let activeController: AbortController | null = null
    let activeReader: ReadableStreamDefaultReader<Uint8Array> | null = null
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null
    let attempt = 0

    const scheduleReconnect = (reason: string) => {
      if (closed) return
      if (handlers.autoReconnect === false) {
        handlers.onStateChange?.('closed', reason)
        return
      }
      attempt += 1
      const delayMs = Math.min(15_000, 1000 * 2 ** Math.min(attempt - 1, 4))
      handlers.onStateChange?.('reconnecting', reason)
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null
        if (!closed) void connect()
      }, delayMs)
    }

    const connect = async () => {
      if (closed) return
      const token = getToken().trim()
      if (!token) {
        handlers.onStateChange?.('error', '缺少管理员口令')
        return
      }
      const controller = new AbortController()
      activeController = controller
      handlers.onStateChange?.(attempt === 0 ? 'connecting' : 'reconnecting')

      try {
        // 严格通过请求头传递 X-GS-Admin-Token，绝不写入 URL query
        const res = await fetchImpl(`/api${path}`, {
          method: 'GET',
          headers: {
            accept: 'text/event-stream',
            'x-gs-admin-token': token,
            'x-gs-requested-with': 'fetch',
          },
          credentials: 'omit',
          cache: 'no-store',
          referrerPolicy: 'no-referrer',
          signal: controller.signal,
        })
        if (closed) return

        if (!res.ok) {
          let errCode: string | undefined
          let rawReason = `实时流连接失败（${res.status}）`
          try {
            const body = (await res.json()) as { error?: { code?: string; reason?: string } }
            errCode = body?.error?.code
            if (body?.error?.reason) {
              rawReason = body.error.reason
            }
          } catch {
            // ignore non-json error body
          }
          if (closed) return
          const errMsg = sanitizeAdminDisplayText(rawReason, token)
          if (res.status === 403) {
            if (!isPrivateScopeForbidden(errCode, rawReason)) {
              onUnauthorized?.()
            }
            handlers.onStateChange?.('error', errMsg)
            return
          }
          if (res.status === 400 || res.status === 404) {
            handlers.onStateChange?.('error', errMsg)
            return
          }
          scheduleReconnect(errMsg)
          return
        }

        const reader = res.body?.getReader()
        if (!reader) {
          scheduleReconnect('浏览器不支持流式响应')
          return
        }
        activeReader = reader

        attempt = 0
        handlers.onStateChange?.('connected')

        const decoder = new TextDecoder()
        let buffer = ''

        try {
          while (!closed) {
            const { done, value } = await reader.read()
            if (closed || done) break
            const chunk = decoder.decode(value, { stream: true })
            const parsed = parseSseChunk(buffer, chunk)
            buffer = parsed.rest
            for (const frame of parsed.frames) {
              if (closed) break
              if (
                frame.event === 'snapshot' &&
                handlers.onSnapshot &&
                typeof frame.data === 'object' &&
                frame.data !== null
              ) {
                handlers.onSnapshot(frame.data as AgentStreamSnapshot)
              } else if (frame.event === 'run_event') {
                const safe = parseSafeSseEvent(frame.data, token)
                if (safe) handlers.onEvent(safe)
              }
            }
          }
        } finally {
          if (activeReader === reader) activeReader = null
          try {
            reader.releaseLock()
          } catch {
            // ignore
          }
        }

        if (!closed) {
          scheduleReconnect('连接已断开，正在重连')
        }
      } catch (err) {
        if (closed) return
        if (err instanceof DOMException && err.name === 'AbortError') return
        scheduleReconnect('网络波动，正在重连')
      }
    }

    void connect()

    return {
      close() {
        if (closed) return
        closed = true
        if (reconnectTimer !== null) {
          clearTimeout(reconnectTimer)
          reconnectTimer = null
        }
        const reader = activeReader
        activeReader = null
        void reader?.cancel().catch(() => undefined)
        activeController?.abort()
        activeController = null
      },
    }
  }

  return {
    getHealth() {
      return requestJson<AgentHealthView>('/admin/agent/health')
    },
    getBreaker() {
      return requestJson<AgentBreakerView>('/admin/agent/breaker')
    },
    resetBreaker(note) {
      return requestJson<{ state: 'closed'; resetAt: string; actor: string }>('/admin/agent/breaker/reset', {
        method: 'POST',
        body: note ? { note } : {},
      })
    },
    listProposals(params = {}) {
      return requestJson<{ items: AgentProposalSummary[]; nextCursor: string | null }>(
        buildAgentProposalsPath(params),
      )
    },
    getProposalDetail(id) {
      return requestJson<AgentProposalDetail>(`/admin/agent/proposals/${encodeURIComponent(id)}`)
    },
    decideProposal(id, input) {
      return requestJson(`/admin/agent/proposals/${encodeURIComponent(id)}/decide`, {
        method: 'POST',
        body: input,
      })
    },
    listRuns(params = {}) {
      return requestJson<{ items: AgentRunSummary[]; nextCursor: string | null }>(buildAgentRunsPath(params))
    },
    getRunDetail(id) {
      return requestJson<AgentRunDetail>(`/admin/agent/runs/${encodeURIComponent(id)}`)
    },
    getRunSteps(id) {
      return requestJson<{ runId: string; items: AgentStepView[] }>(
        `/admin/agent/runs/${encodeURIComponent(id)}/steps`,
      )
    },
    resumeRun(id, input) {
      return requestJson(`/admin/agent/runs/${encodeURIComponent(id)}/resume`, {
        method: 'POST',
        body: input,
      })
    },
    async fetchRunRecording(id) {
      const token = getToken().trim()
      const headers: Record<string, string> = {
        accept: 'application/x-ndjson, text/plain',
        'x-gs-requested-with': 'fetch',
      }
      if (token) headers['x-gs-admin-token'] = token

      let res: Response
      try {
        res = await fetchImpl(`/api/admin/agent/runs/${encodeURIComponent(id)}/recording`, {
          method: 'GET',
          headers,
          credentials: 'omit',
          cache: 'no-store',
          referrerPolicy: 'no-referrer',
        })
      } catch {
        throw new AdminApiError(0, 'network', '录制文件下载失败，请检查网络')
      }

      if (!res.ok) {
        let errCode: string | undefined
        let rawReason = `录制文件不可用（${res.status}）`
        try {
          const body = (await res.json()) as { error?: { code?: string; reason?: string } }
          errCode = body?.error?.code
          if (body?.error?.reason) rawReason = body.error.reason
        } catch {
          // ignore
        }
        if (res.status === 403 && !isPrivateScopeForbidden(errCode, rawReason)) onUnauthorized?.()
        throw new AdminApiError(res.status, errCode ?? 'recording_error', sanitizeAdminDisplayText(rawReason, token))
      }
      const blob = await res.blob()
      const filename = parseDownloadFilename(res.headers.get('content-disposition'), id)
      return { blob, filename }
    },
    triggerBrief(input) {
      return requestJson('/admin/agent/brief', {
        method: 'POST',
        body: input,
      })
    },
    triggerAsk(input) {
      return requestJson('/admin/agent/ask', {
        method: 'POST',
        body: input,
      })
    },
    triggerCopilotModeration(id) {
      return requestJson(`/admin/agent/copilot/moderation/${encodeURIComponent(id)}`, {
        method: 'POST',
        body: {},
      })
    },
    subscribeEvents(params, handlers) {
      return openHeaderSse(buildAgentEventsPath(params), {
        onStateChange: handlers.onStateChange,
        onEvent: handlers.onEvent,
        autoReconnect: true,
      })
    },
    subscribeRunStream(runId, handlers) {
      return openHeaderSse(`/admin/agent/runs/${encodeURIComponent(runId)}/stream`, {
        onStateChange: handlers.onStateChange,
        onSnapshot: handlers.onSnapshot,
        onEvent: handlers.onEvent,
        autoReconnect: false,
      })
    },
  }
}
