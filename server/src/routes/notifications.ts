import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import type { NotificationFilter, NotificationSettings } from '@/data/constants'
import { DataError } from '@/data/errors'

import type { ServerConfig } from '../config'
import type { RedisClient } from '../redis/client'
import type { NotificationService } from '../services/notification.service'
import { parseBody, requireReadSession, requireWriteSession } from './helpers'

const markReadSchema = z.object({
  visitorId: z.string().optional(),
  filter: z.unknown(),
  upTo: z.string().optional(),
})

const notifSettingsPatchSchema = z.object({
  visitorId: z.string().optional(),
  comments: z.unknown().optional(),
  reactions: z.unknown().optional(),
  follows: z.unknown().optional(),
  conversions: z.unknown().optional(),
  system: z.unknown().optional(),
})

export function registerNotificationRoutes(
  app: FastifyInstance,
  deps: {
    notificationService: NotificationService
    redis: RedisClient
    config: ServerConfig
  },
): void {
  const { notificationService, redis, config } = deps
  const authDeps = { redis, config }

  app.get('/api/notifications', async (req, reply) => {
    const query = req.query as { visitorId?: string; filter?: string; cursor?: string; limit?: string }
    const session = await requireReadSession(req, reply, authDeps, query.visitorId)
    const limit = query.limit !== undefined ? Number(query.limit) : undefined
    const page = await notificationService.listNotifications(
      session.userId,
      (query.filter ?? 'all') as NotificationFilter,
      { cursor: query.cursor ?? undefined, limit },
    )
    return reply.status(200).send(page)
  })

  app.get('/api/notifications/unread', async (req, reply) => {
    const query = req.query as { visitorId?: string }
    const session = await requireReadSession(req, reply, authDeps, query.visitorId)
    const unread = await notificationService.getNotificationUnread(session.userId)
    return reply.status(200).send(unread)
  })

  app.post('/api/notifications/read', async (req, reply) => {
    const body = parseBody(markReadSchema, req.body ?? {})
    const session = await requireWriteSession(req, reply, authDeps, body.visitorId)
    const unread = await notificationService.markNotificationsRead(
      session.userId,
      body.filter as NotificationFilter,
      body.upTo,
    )
    return reply.status(200).send(unread)
  })

  app.get('/api/notifications/settings', async (req, reply) => {
    const query = req.query as { visitorId?: string }
    const session = await requireReadSession(req, reply, authDeps, query.visitorId)
    const settings = await notificationService.getNotificationSettings(session.userId)
    return reply.status(200).send(settings)
  })

  app.patch('/api/notifications/settings', async (req, reply) => {
    const body = parseBody(notifSettingsPatchSchema, req.body ?? {})
    const session = await requireWriteSession(req, reply, authDeps, body.visitorId)
    const { visitorId: _vid, ...patch } = body
    const settings = await notificationService.setNotificationSettings(
      session.userId,
      patch as Partial<NotificationSettings>,
    )
    return reply.status(200).send(settings)
  })

  app.get('/api/comments/:id/context', async (req, reply) => {
    const { id } = req.params as { id: string }
    const query = req.query as { visitorId?: string }
    const session = await requireReadSession(req, reply, authDeps, query.visitorId)
    const ctx = await notificationService.getCommentContext(session.userId, id)
    if (!ctx) throw new DataError('评论不存在', 'not_found')
    return reply.status(200).send(ctx)
  })
}
