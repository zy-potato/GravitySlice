import type { FastifyInstance } from 'fastify'
import { z } from 'zod'

import type { ServerConfig } from '../config'
import type { RedisClient } from '../redis/client'
import type { MediaService } from '../services/media.service'
import { parseBody, requireWriteSession } from './helpers'

const presignSchema = z.object({
  visitorId: z.string().optional(),
  contentType: z.unknown(),
  byteSize: z.unknown(),
})

const confirmSchema = z.object({
  visitorId: z.string().optional(),
})

export function registerMediaRoutes(
  app: FastifyInstance,
  deps: {
    mediaService: MediaService
    redis: RedisClient
    config: ServerConfig
  },
): void {
  const { mediaService, redis, config } = deps
  const authDeps = { redis, config }

  app.post('/api/media/presign', async (req, reply) => {
    const body = parseBody(presignSchema, req.body ?? {})
    const session = await requireWriteSession(req, reply, authDeps, body.visitorId)
    const result = await mediaService.presignImageUpload(session.userId, {
      contentType: body.contentType,
      byteSize: body.byteSize,
    })
    return reply.status(200).send(result)
  })

  app.post('/api/media/:id/confirm', async (req, reply) => {
    const { id } = req.params as { id: string }
    const body = parseBody(confirmSchema, req.body ?? {})
    const session = await requireWriteSession(req, reply, authDeps, body.visitorId)
    const result = await mediaService.confirmImageUpload(session.userId, id)
    return reply.status(200).send(result)
  })

  // <img> 标签无法携带自定义会话头，因此读回接口免鉴权，仅靠不可预测 UUID + attached 状态把关
  app.get('/api/post-images/:id', async (req, reply) => {
    const { id } = req.params as { id: string }
    const query = req.query as { variant?: string }
    const variant = query.variant === 'thumb' ? 'thumb' : 'main'
    const { buffer, contentType } = await mediaService.getAttachedImageBytes(id, variant)
    return reply
      .status(200)
      .header('content-type', contentType)
      .header('cache-control', 'public, max-age=31536000, immutable')
      .header('x-content-type-options', 'nosniff')
      .header('content-security-policy', "default-src 'none'; sandbox")
      .send(buffer)
  })
}
