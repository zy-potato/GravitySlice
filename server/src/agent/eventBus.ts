/**
 * V-AgentReviewer SSE 实时事件总线与零原文/PII 白名单投影（Stage 2 Step 6）。
 *
 * 核心设计说明（docs/LEARNING.md §2）：
 * 1. 隐私红线（白名单投影）：
 *    - 无论事件来自进程内嵌入式 worker 还是跨进程 Redis Pub/Sub，进入 SSE 推送前一律经
 *      `projectSafeAgentEvent` 按固定白名单抽取字段（`runId`、`seq`、`node`、`status`、`ms`、
 *      可选 `route` / `error` / `graph` / `graphVersion` + `ts`），严禁透传原文、PII、坐标或未知字段；
 *    - `error` 仅保留核心运行时收敛后的安全错误类名格式（如 `host:Error`、`store:error:40P01`），
 *      防止异常消息误携带 SQL 或正文。
 * 2. 单共享订阅连接 + 本地直推去重（适配 2C2G 节点与独立 worker 部署）：
 *    - 绝不为每个 SSE 客户端新建一条 Redis 连接；整进程懒加载复用 1 条 `subRedis` 订阅
 *      `${agentStreamPrefix}:events`，再在内存扇出给全部在线 SSE 订阅者，并施加并发连接数硬上限；
 *    - 嵌入式 worker 调用 `publish(event)` 时直接扇出本地监听者（0ms 延迟），同时附带 `origin` 令牌
 *      向 Redis Pub/Sub 广播；`subRedis` 收到同 `origin` 消息自动忽略，异 `origin`（独立 `agent-worker.mjs`
 *      或其他 API 实例）实时扇出，兼顾零重复与多进程解耦；
 *    - `close()` 统一断开全部在途 SSE 回调与 `subRedis`，防止优雅停机或测试 `app.close()` 挂起。
 */
import crypto from 'node:crypto'
import type { FastifyBaseLogger } from 'fastify'
import Redis from 'ioredis'
import type { RunEvent } from 'aegis-reviewer'

import type { RedisClient } from '../redis/client'

export const DEFAULT_MAX_SSE_SUBSCRIBERS = 20

const ALLOWED_EVENT_STATUSES: ReadonlySet<RunEvent['status']> = new Set([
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

const SAFE_TOKEN_RE = /^[A-Za-z0-9_.:@/-]{1,96}$/

/** 推送给管理后台 SSE 的严格脱敏事件视图（零原文、零 PII、零坐标） */
export interface SafeAgentRunEvent {
  runId: string
  seq: number
  node: string
  status: RunEvent['status']
  ms: number
  ts: string
  route?: string
  error?: string
  graph?: string
  graphVersion?: string
}

interface WireEventEnvelope {
  origin: string
  event: SafeAgentRunEvent
}

export function agentEventsChannel(streamPrefix: string): string {
  return `${streamPrefix}:events`
}

function sanitizeShortToken(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  if (!trimmed || !SAFE_TOKEN_RE.test(trimmed)) return undefined
  return trimmed
}

/**
 * 严格白名单投影：剔除任何未声明字段，并校验每个字段类型与安全字符集，
 * 作为 SSE 推送前不可绕过的最后一道零原文/零 PII 防线。
 */
export function projectSafeAgentEvent(
  raw: unknown,
  now: () => number = Date.now,
): SafeAgentRunEvent | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>
  const runId = sanitizeShortToken(r.runId)
  const node = sanitizeShortToken(r.node)
  const status = typeof r.status === 'string' ? (r.status as RunEvent['status']) : null
  if (!runId || !node || !status || !ALLOWED_EVENT_STATUSES.has(status)) return null

  const seq = typeof r.seq === 'number' && Number.isInteger(r.seq) && r.seq >= 0 ? r.seq : null
  const ms = typeof r.ms === 'number' && Number.isFinite(r.ms) && r.ms >= 0 ? Math.round(r.ms) : null
  if (seq === null || ms === null) return null

  const ts =
    typeof r.ts === 'string' && Number.isFinite(Date.parse(r.ts))
      ? new Date(Date.parse(r.ts)).toISOString()
      : new Date(now()).toISOString()

  const route = sanitizeShortToken(r.route)
  const error = sanitizeShortToken(r.error)
  const graph = sanitizeShortToken(r.graph)
  const graphVersion = sanitizeShortToken(r.graphVersion)

  return {
    runId,
    seq,
    node,
    status,
    ms,
    ts,
    ...(route ? { route } : {}),
    ...(error ? { error } : {}),
    ...(graph ? { graph } : {}),
    ...(graphVersion ? { graphVersion } : {}),
  }
}

/**
 * 供独立 `agent-worker.ts` 进程向 Redis Pub/Sub 发布脱敏运行时事件（fire-and-forget）。
 */
export function publishAgentEventToRedis(
  redis: Pick<RedisClient, 'publish'>,
  streamPrefix: string,
  event: RunEvent,
  origin: string,
  now: () => number = Date.now,
): void {
  const safe = projectSafeAgentEvent(event, now)
  if (!safe) return
  const envelope: WireEventEnvelope = { origin, event: safe }
  void redis.publish(agentEventsChannel(streamPrefix), JSON.stringify(envelope)).catch(() => undefined)
}

export interface AgentEventSubscriber {
  onEvent: (event: SafeAgentRunEvent) => void
  onClose?: () => void
}

export interface AgentEventHub {
  readonly channel: string
  readonly origin: string
  readonly subscriberCount: number
  /** 进程内发布事件：本地立即扇出并异步广播至 Redis Pub/Sub */
  publish(event: RunEvent): void
  /** 注册 SSE 订阅者（懒连接共享 Redis 订阅通道；超上限返回 null） */
  subscribe(listener: AgentEventSubscriber): Promise<(() => void) | null>
  /** 优雅停机：通知全部在线 SSE 关闭并断开共享 Redis 订阅连接 */
  close(): Promise<void>
}

export interface CreateAgentEventHubDeps {
  redis: Pick<RedisClient, 'publish'>
  redisUrl: string
  streamPrefix: string
  now?: () => number
  maxSubscribers?: number
  logger?: Pick<FastifyBaseLogger, 'warn'>
}

export function createAgentEventHub(deps: CreateAgentEventHubDeps): AgentEventHub {
  const { redis, redisUrl, streamPrefix, logger } = deps
  const now = deps.now ?? Date.now
  const maxSubscribers = Math.max(1, Math.floor(deps.maxSubscribers ?? DEFAULT_MAX_SSE_SUBSCRIBERS))
  const channel = agentEventsChannel(streamPrefix)
  const origin = crypto.randomUUID()

  const listeners = new Set<AgentEventSubscriber>()
  let subRedis: Redis | null = null
  let subConnecting: Promise<void> | null = null
  let closed = false

  const fanOut = (safe: SafeAgentRunEvent): void => {
    for (const sub of [...listeners]) {
      try {
        sub.onEvent(safe)
      } catch {
        // 单个慢/断链 SSE 监听者异常绝不影响其他订阅者或主循环
      }
    }
  }

  const ensureSubscribed = async (): Promise<void> => {
    if (closed) return
    // 收口 High-2：复用既有单连接交由 ioredis 自动重连与重订阅，绝不在 reconnecting/connecting 时新建并覆盖造成句柄泄漏与重复扇出
    if (subRedis && subRedis.status !== 'end') return
    if (subConnecting) return subConnecting

    if (subRedis) {
      const stale = subRedis
      subRedis = null
      stale.disconnect()
    }

    subConnecting = (async () => {
      const client = new Redis(redisUrl, { lazyConnect: true, maxRetriesPerRequest: null })
      client.on('error', () => undefined)
      client.on('message', (msgChannel: string, rawPayload: string) => {
        if (closed || msgChannel !== channel) return
        try {
          const parsed = JSON.parse(rawPayload) as Partial<WireEventEnvelope>
          // 本进程本地已直接扇出，忽略自身回环广播
          if (parsed.origin === origin) return
          const safe = projectSafeAgentEvent(parsed.event, now)
          if (safe) fanOut(safe)
        } catch {
          // 忽略畸形消息
        }
      })

      try {
        await client.connect()
        await client.subscribe(channel)
        if (closed) {
          client.disconnect()
          return
        }
        subRedis = client
      } catch (err) {
        client.disconnect()
        logger?.warn(
          { category: 'agent_sse_sub', errName: err instanceof Error ? err.name : 'UnknownError' },
          'Failed to connect shared Redis Pub/Sub subscriber for agent SSE',
        )
      } finally {
        subConnecting = null
      }
    })()

    return subConnecting
  }

  return {
    channel,
    origin,
    get subscriberCount() {
      return listeners.size
    },

    publish(event: RunEvent): void {
      if (closed) return
      const safe = projectSafeAgentEvent(event, now)
      if (!safe) return
      fanOut(safe)
      const envelope: WireEventEnvelope = { origin, event: safe }
      void redis.publish(channel, JSON.stringify(envelope)).catch(() => undefined)
    },

    async subscribe(listener: AgentEventSubscriber): Promise<(() => void) | null> {
      if (closed) return null
      if (listeners.size >= maxSubscribers) return null
      listeners.add(listener)
      // 懒连接共享 Pub/Sub 通道（失败时仍保留本地直推能力）
      await ensureSubscribed()
      if (closed) {
        listeners.delete(listener)
        return null
      }
      let unsubscribed = false
      return () => {
        if (unsubscribed) return
        unsubscribed = true
        listeners.delete(listener)
      }
    },

    async close(): Promise<void> {
      if (closed) return
      closed = true
      const active = [...listeners]
      listeners.clear()
      for (const sub of active) {
        try {
          sub.onClose?.()
        } catch {
          // ignore
        }
      }
      if (subConnecting) {
        await subConnecting.catch(() => undefined)
      }
      if (subRedis) {
        const client = subRedis
        subRedis = null
        client.disconnect()
      }
    },
  }
}
