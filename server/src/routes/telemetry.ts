/**
 * 前端异常同域脱敏上报端点（V1.3-2，docs/data/v1.3-2-ops-curation.md §3）：
 * 避免主站引入 30KB @sentry/browser 击穿 150KB 首包预算，同时规避国内网络直连 sentry.io 失败问题。
 */
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'

import type { ServerConfig } from '../config'
import type { SentryReporter } from '../observability/sentry'
import type { RedisClient } from '../redis/client'
import { assertWriteOriginAndHeader } from '../security/session'
import { consumeRateBucket } from '../services/signal.shared'
import { parseBody } from './helpers'

const clientErrorSchema = z.object({
  message: z.string().trim().min(1).max(300),
  stack: z.string().max(1200).optional(),
  route: z.string().max(120).optional(),
  release: z.string().max(64).optional(),
  kind: z.enum(['error', 'unhandledrejection']).optional(),
})

export function registerTelemetryRoutes(
  app: FastifyInstance,
  deps: { redis: RedisClient; sentry: SentryReporter; config: ServerConfig; now: () => number },
): void {
  app.post('/api/telemetry/client-error', async (req, reply) => {
    assertWriteOriginAndHeader(req, deps.config)
    const body = parseBody(clientErrorSchema, req.body ?? {})
    const ipKey = (req.ip || 'unknown').replace(/[^a-zA-Z0-9.:_-]/g, '').slice(0, 64)
    await consumeRateBucket(
      deps.redis,
      `gs:rl:client-err:${ipKey}`,
      deps.now(),
      60_000,
      10,
      '错误上报过于频繁',
    )
    void deps.sentry.captureClientError(body)
    return reply.status(204).send()
  })
}
