/**
 * 零依赖轻量 Sentry Envelope HTTP 上报器与深度隐私脱敏器（V1.3-2，docs/data/v1.3-2-ops-curation.md §3）。
 *
 * 设计要点（LEARNING §2）：
 * 1. 不引入重型 @sentry/node 依赖（避免 2C2G 容器常驻内存膨胀与 monkey-patch 风险），
 *    仅在配置 GS_SENTRY_DSN 时按标准 Sentry Envelope 协议异步非阻塞上报；
 * 2. 强制 beforeSend 级深度脱敏：递归清除坐标/经纬度/手机号/邮箱/Cookie/Authorization/密钥字段与正文特征；
 * 3. 内置滑动令牌桶（每分钟最多 20 条），防止异常风暴打满 2C2G 网络与事件循环。
 */
import crypto from 'node:crypto'
import type { FastifyBaseLogger } from 'fastify'

import type { ServerConfig } from '../config'

export interface ParsedSentryDsn {
  endpointUrl: string
  publicKey: string
  projectId: string
  host: string
}

const SENSITIVE_KEY_RE =
  /(^|[_-])(lat|lng|latitude|longitude|origin|coords?|cookie|authorization|password|pass|secret|token|ticket|phone|email|identifier|dsn|api_?key|llm_?api_?key|access_?key|secret_?key|smtp_?pass|client_?ip|salt|author_?salt|agent_?author_?salt|database_?url|ro_?database_?url|agent_?ro_?database_?url|decision_?(?:api_?)?key|jev_?key|connection_?string)($|[_-])|(?:apiKey|secretKey|accessKey|databaseUrl|connectionString|authorSalt|decisionKey|jevKey)$/i

const COORD_RE = /\b-?\d{1,3}\.\d{4,}\b/g
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g
const PHONE_RE = /(?<!\d)1[3-9]\d{9}(?!\d)/g
const AUTH_SCHEME_RE = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi
const COOKIE_HDR_RE = /\b(Cookie|Set-Cookie)\s*:\s*[^\r\n;]+/gi
const SESSION_KV_RE = /\b(gs_session|gs_csrf|access_token|ticket)=[^\s&;,'"}\]]+/gi
const CONN_CRED_RE = /\b(postgres(?:ql)?|rediss?|amqps?|https?):\/\/[^:\s/@]+:[^@\s/]+@/gi
const URL_QUERY_RE = /(\?[A-Za-z0-9_.-]+=[^\s#'"}\]]+)/g

export function parseSentryDsn(raw: string): ParsedSentryDsn | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  try {
    const u = new URL(trimmed)
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null
    const publicKey = u.username.trim()
    const pathParts = u.pathname.split('/').filter(Boolean)
    const projectId = pathParts.pop() ?? ''
    if (!publicKey || !projectId || !/^\d+$/.test(projectId)) return null
    const basePath = pathParts.length > 0 ? `/${pathParts.join('/')}` : ''
    const endpointUrl = `${u.protocol}//${u.host}${basePath}/api/${projectId}/envelope/`
    return { endpointUrl, publicKey, projectId, host: u.host }
  } catch {
    return null
  }
}

export function scrubSensitiveText(input: string, maxLen = 500): string {
  return input
    .replace(AUTH_SCHEME_RE, '$1 [REDACTED]')
    .replace(COOKIE_HDR_RE, '$1: [REDACTED]')
    .replace(SESSION_KV_RE, '$1=[REDACTED]')
    .replace(CONN_CRED_RE, '$1://[REDACTED]@')
    .replace(URL_QUERY_RE, '?[REDACTED_QUERY]')
    .replace(EMAIL_RE, '[REDACTED_EMAIL]')
    .replace(PHONE_RE, '[REDACTED_PHONE]')
    .replace(COORD_RE, '[REDACTED_COORD]')
    .slice(0, maxLen)
}

export function scrubTelemetryRecord(input: unknown, depth = 0): unknown {
  if (input === null || input === undefined) return input
  if (typeof input === 'string') return scrubSensitiveText(input)
  if (typeof input === 'number' || typeof input === 'boolean') return input
  if (depth > 4) return '[TRUNCATED]'
  if (Array.isArray(input)) return input.slice(0, 20).map((item) => scrubTelemetryRecord(item, depth + 1))
  if (typeof input === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      if (SENSITIVE_KEY_RE.test(k)) {
        out[k] = '[REDACTED]'
      } else {
        out[k] = scrubTelemetryRecord(v, depth + 1)
      }
    }
    return out
  }
  return undefined
}

export function stripQueryFromRoute(raw: string | undefined): string {
  if (!raw) return '/'
  const clean = raw.split('?')[0]?.split('#')[0]?.trim() || '/'
  return scrubSensitiveText(clean, 120)
}

export interface SentryReporterDeps {
  config: ServerConfig
  logger?: FastifyBaseLogger
  fetchImpl?: typeof fetch
  now?: () => number
}

const MAX_EVENTS_PER_MINUTE = 20

export function createSentryReporter(deps: SentryReporterDeps) {
  const parsed = parseSentryDsn(deps.config.sentryDsn)
  const fetchFn = deps.fetchImpl ?? fetch
  const now = deps.now ?? (() => Date.now())
  // 服务端 500 与前端上报使用独立滑动令牌桶，防止客户端异常风暴饿死后端告警
  const serverTimestamps: number[] = []
  const clientTimestamps: number[] = []

  function allowEmit(bucket: number[]): boolean {
    const nowMs = now()
    while (bucket.length > 0 && nowMs - bucket[0]! > 60_000) {
      bucket.shift()
    }
    if (bucket.length >= MAX_EVENTS_PER_MINUTE) return false
    bucket.push(nowMs)
    return true
  }

  async function sendEnvelope(event: Record<string, unknown>, bucket: number[]): Promise<boolean> {
    if (!parsed) return false
    if (!allowEmit(bucket)) return false

    const eventId = crypto.randomUUID().replace(/-/g, '')
    const sentAt = new Date(now()).toISOString()
    const payload = {
      event_id: eventId,
      timestamp: Math.floor(now() / 1000),
      platform: 'node',
      environment: deps.config.sentryEnv,
      release: deps.config.sentryRelease,
      ...event,
    }
    const sanitized = scrubTelemetryRecord(payload)
    const headerLine = JSON.stringify({ event_id: eventId, sent_at: sentAt, dsn: deps.config.sentryDsn })
    const itemHeader = JSON.stringify({ type: 'event' })
    const body = `${headerLine}\n${itemHeader}\n${JSON.stringify(sanitized)}\n`

    try {
      const res = await fetchFn(parsed.endpointUrl, {
        method: 'POST',
        headers: {
          'content-type': 'application/x-sentry-envelope',
          'x-sentry-auth': `Sentry sentry_version=7, sentry_key=${parsed.publicKey}, sentry_client=gravityslice/1.1.0`,
        },
        body,
        signal: AbortSignal.timeout(2500),
      })
      return res.ok
    } catch {
      deps.logger?.debug({ sentryHost: parsed.host }, 'Sentry envelope delivery failed')
      return false
    }
  }

  return {
    enabled: Boolean(parsed),

    captureServerError(err: unknown, context: { reqId?: string; method?: string; route?: string; statusCode?: number }): void {
      if (!parsed) return
      const e = err instanceof Error ? err : new Error(typeof err === 'string' ? err : 'Unknown server error')
      const event = {
        level: 'error',
        message: scrubSensitiveText(e.message || 'Unhandled server error', 300),
        tags: {
          source: 'server',
          method: context.method ?? 'UNKNOWN',
          route: stripQueryFromRoute(context.route),
          statusCode: String(context.statusCode ?? 500),
        },
        extra: {
          reqId: context.reqId,
          errName: e.name,
          stackTop: e.stack ? scrubSensitiveText(e.stack, 1000) : undefined,
        },
      }
      void sendEnvelope(event, serverTimestamps)
    },

    async captureClientError(input: {
      message: string
      stack?: string
      route?: string
      release?: string
      kind?: 'error' | 'unhandledrejection'
    }): Promise<boolean> {
      const cleanMessage = scrubSensitiveText(input.message, 300)
      const cleanRoute = stripQueryFromRoute(input.route)
      const cleanStack = input.stack ? scrubSensitiveText(input.stack, 1000) : undefined
      const cleanRelease = input.release ? scrubSensitiveText(input.release, 64) : deps.config.sentryRelease
      deps.logger?.warn(
        {
          telemetry: 'client_error',
          kind: input.kind ?? 'error',
          route: cleanRoute,
          release: cleanRelease,
          message: cleanMessage,
        },
        'Client error reported',
      )
      if (!parsed) return false
      return sendEnvelope(
        {
          level: 'error',
          platform: 'javascript',
          message: cleanMessage,
          release: cleanRelease,
          tags: {
            source: 'web',
            kind: input.kind ?? 'error',
            route: cleanRoute,
          },
          extra: cleanStack ? { stackTop: cleanStack } : undefined,
        },
        clientTimestamps,
      )
    },
  }
}

export type SentryReporter = ReturnType<typeof createSentryReporter>
