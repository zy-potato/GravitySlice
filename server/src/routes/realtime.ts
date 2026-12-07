/**
 * V1.2-5 实时网关一次性票据（docs/data/v1.2-5-realtime.md §2.1）。
 *
 * 设计说明（LEARNING §2）：
 * 1. 为什么要票据而不是让网关直接读 Cookie：网关与 API 不同源（不同端口/未来不同域名），浏览器 WebSocket 不能自定义
 *    Authorization 头；把长期会话令牌塞进 URL 会进反代访问日志。改为「HTTP 已鉴权 → 换 30s 一次性票据 →
 *    子协议头携带」，即使票据泄露也只能在 30s 内用一次。
 * 2. Redis 只存 sha256(ticket) 作为键（与会话键同策略）：Redis 快照/MONITOR 泄露也拿不到可用票据明文。
 * 3. SET ... PX 30000 NX：TTL 与写入原子完成，不存在「写入成功但没设过期」的永久票据；NX 防极小概率碰撞覆盖。
 * 4. 网关侧 GETDEL 原子核销，保证票据只可使用一次（防重放）。
 * 5. 每会话 30 次/分钟 ZSet 滑窗限流：防止前端重连风暴或脚本刷票据打满 Redis。
 */
import crypto from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import { DataError } from '@/data/errors'

import type { ServerConfig } from '../config'
import type { RedisClient } from '../redis/client'
import { sha256HexNode } from '../security/crypto'
import { consumeRateBucket } from '../services/signal.shared'
import { requireWriteSession } from './helpers'

export const REALTIME_TICKET_TTL_MS = 30_000
const TICKET_RATE_WINDOW_MS = 60_000
const TICKET_RATE_MAX = 30

export const realtimeTicketKey = (ticketHash: string): string => `gs:rt:ticket:${ticketHash}`

export function registerRealtimeRoutes(
  app: FastifyInstance,
  deps: { redis: RedisClient; config: ServerConfig; now: () => number },
): void {
  const { redis, config, now } = deps
  const authDeps = { redis, config }

  app.post('/api/realtime/ticket', async (req, reply) => {
    reply.header('Cache-Control', 'no-store')
    // V1.4-5：requireWriteSession 统一校验正式账号会话（Cookie + CSRF 或 Bearer），游客会话直接 403 auth_required
    const session = await requireWriteSession(req, reply, authDeps)
    await consumeRateBucket(
      redis,
      `gs:rl:rt_ticket:${session.tokenHash}`,
      now(),
      TICKET_RATE_WINDOW_MS,
      TICKET_RATE_MAX,
      '实时连接请求太频繁，请稍后再试',
    )

    const issuedAt = Date.now()
    const value = JSON.stringify({ u: session.userId, s: session.tokenHash, iat: issuedAt })
    for (let attempt = 0; attempt < 2; attempt += 1) {
      // 32 字节 CSPRNG → base64url 43 字符，符合网关 [A-Za-z0-9_-]{40,64} 校验
      const ticket = crypto.randomBytes(32).toString('base64url')
      const ok = await redis.set(realtimeTicketKey(sha256HexNode(ticket)), value, 'PX', REALTIME_TICKET_TTL_MS, 'NX')
      if (ok === 'OK') {
        return reply.status(200).send({
          ticket,
          url: config.realtimePublicUrl,
          expiresAt: new Date(issuedAt + REALTIME_TICKET_TTL_MS).toISOString(),
        })
      }
    }
    throw new DataError('实时连接暂不可用，请稍后重试', 'unavailable')
  })
}
