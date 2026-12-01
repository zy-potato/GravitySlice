/**
 * V1.2-5 实时事件发布（docs/data/v1.2-5-realtime.md §2.2–§2.3）。
 *
 * 设计说明（LEARNING §2）：
 * 1. 选 Redis Pub/Sub 而非 Stream：推送只是「加速」，丢失由前端轮询在一个周期内补齐（§1.3），
 *    不需要 Stream 的持久化/消费组/ACK；Pub/Sub 零存储、O(订阅者) 扇出，网关多实例时每实例收全量再本地过滤。
 * 2. 瘦事件：载荷只含不透明 ID（convId/roomId/signalId）与接收者 userId，绝不含正文、昵称、坐标、联系方式或 Token；
 *    权限与拉黑判定仍由客户端收到事件后调用的 HTTP 接口负责，推送通道本身不承载任何可越权读取的数据。
 * 3. 事务提交后发布（onCommit 钩子 / withTransaction 返回之后）：若在事务内发布，客户端可能在 COMMIT 前就拉取，
 *    读到旧快照并误以为「没有新消息」；回滚的事务也绝不能对外发事件。
 * 4. fire-and-forget：Redis 抖动只记 warn，绝不抛出、绝不拖慢或改变主请求结果。
 * 5. Pub/Sub 不分 Redis DB：频道前缀可配，test:api 用 gs:rt:test，避免测试事件串进本机开发网关。
 */
import type { PoolClient } from 'pg'

import { onCommit } from '../db/pool'
import type { RedisClient } from '../redis/client'

export type RealtimeEventType = 'dm' | 'notify' | 'meet' | 'signal'

export interface RealtimeRef {
  convId?: string
  roomId?: string
  signalId?: string
}

export interface RealtimeLogger {
  warn: (obj: Record<string, unknown>, msg: string) => void
}

/** 单条事件接收者上限：超出分批发布，与网关解析上限一致 */
export const REALTIME_MAX_RECIPIENTS = 64
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const HEX64_RE = /^[0-9a-f]{64}$/i
const REF_KEYS = ['convId', 'roomId', 'signalId'] as const

let channelPrefix = 'gs:rt'
let boundRedis: RedisClient | null = null
let logger: RealtimeLogger | null = null

/**
 * 由 buildServer 装配：频道前缀来自配置；boundRedis 供事务内 queueRealtime（通知类辅助函数拿不到 redis）在提交后发布。
 * 返回解绑函数，供 app onClose 调用，避免测试反复建服后指向已关闭的连接。
 */
export function configureRealtimePublisher(options: {
  redis: RedisClient
  channelPrefix: string
  logger?: RealtimeLogger
}): () => void {
  channelPrefix = options.channelPrefix
  boundRedis = options.redis
  logger = options.logger ?? null
  const redis = options.redis
  return () => {
    if (boundRedis === redis) {
      boundRedis = null
      logger = null
    }
  }
}

export function realtimeChannel(kind: 'evt' | 'kick'): string {
  return `${channelPrefix}:${kind}`
}

function warn(type: string, recipients: number): void {
  try {
    // 只记事件类型与接收人数，不记任何 ID / 载荷
    logger?.warn({ realtimeType: type, recipients }, 'realtime publish failed')
  } catch {
    // 日志失败也不能影响主流程
  }
}

function cleanRef(ref: RealtimeRef | undefined): RealtimeRef {
  const out: RealtimeRef = {}
  if (!ref) return out
  for (const key of REF_KEYS) {
    const val = ref[key]
    if (typeof val === 'string' && UUID_RE.test(val)) out[key] = val
  }
  return out
}

/** 发布瘦事件：去重去空、按 64 人分批；fire-and-forget，任何异常只记 warn */
export function publishRealtime(
  redis: RedisClient,
  to: readonly string[],
  type: RealtimeEventType,
  ref?: RealtimeRef,
): void {
  try {
    const recipients = [...new Set(to.filter((id) => typeof id === 'string' && UUID_RE.test(id)))]
    if (recipients.length === 0) return
    const cleanedRef = cleanRef(ref)
    const channel = realtimeChannel('evt')
    for (let i = 0; i < recipients.length; i += REALTIME_MAX_RECIPIENTS) {
      const payload = JSON.stringify({
        v: 1,
        to: recipients.slice(i, i + REALTIME_MAX_RECIPIENTS),
        type,
        ref: cleanedRef,
      })
      void redis.publish(channel, payload).catch(() => warn(type, recipients.length))
    }
  } catch {
    warn(type, to.length)
  }
}

/** 踢线：退出登录 / 改密 / 注销吊销会话后通知网关以 4001 关闭对应连接 */
export function publishRealtimeKick(redis: RedisClient, target: { userId?: string; sessionHash?: string }): void {
  try {
    const payload: { v: 1; u?: string; s?: string } = { v: 1 }
    if (target.userId && UUID_RE.test(target.userId)) payload.u = target.userId
    if (target.sessionHash && HEX64_RE.test(target.sessionHash)) payload.s = target.sessionHash
    if (!payload.u && !payload.s) return
    void redis.publish(realtimeChannel('kick'), JSON.stringify(payload)).catch(() => warn('kick', 1))
  } catch {
    warn('kick', 1)
  }
}

/**
 * 事务内登记「提交后发布」：只有 COMMIT 成功才真正 PUBLISH，ROLLBACK 时静默丢弃。
 * 供拿不到 redis 句柄的共享辅助函数（如 notification.shared 的 emit*）使用。
 */
export function queueRealtime(
  client: PoolClient,
  to: readonly string[],
  type: RealtimeEventType,
  ref?: RealtimeRef,
): void {
  onCommit(client, () => {
    if (boundRedis) publishRealtime(boundRedis, to, type, ref)
  })
}

/**
 * V1.2-7：事务提交后触发踢线广播（仅在 COMMIT 成功时向 gs:rt:kick 发布 { u } / { s }，回滚自动丢弃）。
 */
export function queueRealtimeKick(
  client: PoolClient,
  target: { userId?: string; sessionHash?: string },
): void {
  onCommit(client, () => {
    if (boundRedis) publishRealtimeKick(boundRedis, target)
  })
}
