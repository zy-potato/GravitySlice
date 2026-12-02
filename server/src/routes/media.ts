import type { FastifyInstance, FastifyReply } from 'fastify'
import { z } from 'zod'

import type { ServerConfig } from '../config'
import type { RedisClient } from '../redis/client'
import type { MediaService } from '../services/media.service'
import { parseBody, requireReadSession, requireWriteSession } from './helpers'

const presignSchema = z.object({
  visitorId: z.string().optional(),
  contentType: z.unknown(),
  byteSize: z.unknown(),
  purpose: z.unknown().optional(),
})

const confirmSchema = z.object({
  visitorId: z.string().optional(),
})

const confirmVideoSchema = z.object({
  visitorId: z.string().optional(),
  posterMs: z.unknown().optional(),
  focalX: z.unknown().optional(),
  focalY: z.unknown().optional(),
})

function sendVideoStream(
  reply: FastifyReply,
  res: {
    stream: AsyncIterable<Uint8Array>
    statusCode: 200 | 206
    contentLength: number | undefined
    contentRange: string | undefined
    contentType: string
  },
  cacheControl: string,
) {
  reply
    .status(res.statusCode)
    .header('content-type', res.contentType)
    .header('accept-ranges', 'bytes')
    .header('cache-control', cacheControl)
    .header('x-content-type-options', 'nosniff')
    .header('content-security-policy', "default-src 'none'; sandbox")
  if (res.contentLength !== undefined) reply.header('content-length', String(res.contentLength))
  if (res.contentRange) reply.header('content-range', res.contentRange)
  return reply.send(res.stream)
}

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
      purpose: body.purpose,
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

  // <img> 标签无法携带自定义会话头，公域帖子图读回靠不可预测 UUID + attached 状态把关；配置 S3_CDN_BASE_URL 时 302 卸载下行流量
  app.get('/api/post-images/:id', async (req, reply) => {
    const { id } = req.params as { id: string }
    const query = req.query as { variant?: string }
    const variant = query.variant === 'thumb' ? 'thumb' : 'main'
    const res = await mediaService.getAttachedImageDelivery(id, variant)
    if ('redirectUrl' in res) {
      return reply.status(302).header('cache-control', 'public, max-age=3600').redirect(res.redirectUrl)
    }
    return reply
      .status(200)
      .header('content-type', res.contentType)
      .header('cache-control', 'public, max-age=31536000, immutable')
      .header('x-content-type-options', 'nosniff')
      .header('content-security-policy', "default-src 'none'; sandbox")
      .send(res.buffer)
  })

  // V1.2-6 视频异步直传、入队与状态查询
  app.post('/api/media/video/presign', async (req, reply) => {
    const body = parseBody(presignSchema, req.body ?? {})
    const session = await requireWriteSession(req, reply, authDeps, body.visitorId)
    const result = await mediaService.presignVideoUpload(session.userId, {
      contentType: body.contentType,
      byteSize: body.byteSize,
      purpose: body.purpose,
    })
    return reply.status(200).send(result)
  })

  app.post('/api/media/video/:id/confirm', async (req, reply) => {
    const { id } = req.params as { id: string }
    const body = parseBody(confirmVideoSchema, req.body ?? {})
    const session = await requireWriteSession(req, reply, authDeps, body.visitorId)
    const result = await mediaService.confirmVideoUpload(session.userId, id, {
      posterMs: body.posterMs,
      focalX: body.focalX,
      focalY: body.focalY,
    })
    return reply.status(200).send(result)
  })

  app.get('/api/media/video/:id', async (req, reply) => {
    const { id } = req.params as { id: string }
    const query = req.query as { visitorId?: string }
    const session = await requireReadSession(req, reply, authDeps, query.visitorId)
    const result = await mediaService.getVideoStatus(session.userId, id)
    return reply.status(200).header('cache-control', 'no-store').send(result)
  })

  // 公域帖子视频播放（支持 HTTP Range 206 分片；配置 S3_CDN_BASE_URL 时 302 卸载到 CDN）
  app.get('/api/videos/:id', async (req, reply) => {
    const { id } = req.params as { id: string }
    const res = await mediaService.getAttachedPostVideoDelivery(id, req.headers.range)
    if ('redirectUrl' in res) {
      return reply.status(302).header('cache-control', 'public, max-age=3600').redirect(res.redirectUrl)
    }
    return sendVideoStream(reply, res, 'public, max-age=31536000, immutable')
  })

  app.get('/api/videos/:id/poster', async (req, reply) => {
    const { id } = req.params as { id: string }
    const res = await mediaService.getAttachedPostVideoPosterDelivery(id)
    if ('redirectUrl' in res) {
      return reply.status(302).header('cache-control', 'public, max-age=3600').redirect(res.redirectUrl)
    }
    return reply
      .status(200)
      .header('content-type', res.contentType)
      .header('cache-control', 'public, max-age=31536000, immutable')
      .header('x-content-type-options', 'nosniff')
      .header('content-security-policy', "default-src 'none'; sandbox")
      .send(res.buffer)
  })

  // 私域聊天图片与视频：严格校验登录态 Cookie/Bearer + 会话/房间成员资格 + 双向未拉黑
  app.get('/api/chat-media/:id', async (req, reply) => {
    const { id } = req.params as { id: string }
    const query = req.query as { visitorId?: string; variant?: string }
    const session = await requireReadSession(req, reply, authDeps, query.visitorId)
    const variant = query.variant === 'thumb' ? 'thumb' : 'main'
    const { buffer, contentType } = await mediaService.getAuthorizedChatImageBytes(session.userId, id, variant)
    return reply
      .status(200)
      .header('content-type', contentType)
      .header('cache-control', 'private, max-age=3600')
      .header('x-content-type-options', 'nosniff')
      .header('content-security-policy', "default-src 'none'; sandbox")
      .send(buffer)
  })

  app.get('/api/chat-media/video/:id', async (req, reply) => {
    const { id } = req.params as { id: string }
    const query = req.query as { visitorId?: string }
    const session = await requireReadSession(req, reply, authDeps, query.visitorId)
    const res = await mediaService.getAuthorizedChatVideoStream(session.userId, id, req.headers.range)
    return sendVideoStream(reply, res, 'private, max-age=3600')
  })

  app.get('/api/chat-media/video/:id/poster', async (req, reply) => {
    const { id } = req.params as { id: string }
    const query = req.query as { visitorId?: string }
    const session = await requireReadSession(req, reply, authDeps, query.visitorId)
    const { buffer, contentType } = await mediaService.getAuthorizedChatVideoPoster(session.userId, id)
    return reply
      .status(200)
      .header('content-type', contentType)
      .header('cache-control', 'private, max-age=3600')
      .header('x-content-type-options', 'nosniff')
      .header('content-security-policy', "default-src 'none'; sandbox")
      .send(buffer)
  })
}
