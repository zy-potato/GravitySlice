import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import type { ReportInput, ReportTargetType } from '@/data/constants'

import type { ServerConfig } from '../config'
import type { RedisClient } from '../redis/client'
import type { SafetyService } from '../services/safety.service'
import { parseBody, requireReadSession, requireWriteSession } from './helpers'

const reportSchema = z.object({
  visitorId: z.string().optional(),
  targetType: z.unknown(),
  targetId: z.unknown(),
  reason: z.unknown(),
})

const blockSchema = z.object({
  visitorId: z.string().optional(),
  targetVisitorId: z.unknown(),
})

const buddyWishSchema = z.object({
  visitorId: z.string().optional(),
  targetVisitorId: z.unknown().optional(),
})

export function registerSafetyRoutes(
  app: FastifyInstance,
  deps: {
    safetyService: SafetyService
    redis: RedisClient
    config: ServerConfig
  },
): void {
  const { safetyService, redis, config } = deps
  const authDeps = { redis, config }

  // 1. POST /api/reports
  app.post('/api/reports', async (req, reply) => {
    const body = parseBody(reportSchema, req.body ?? {})
    const session = await requireWriteSession(req, reply, authDeps, body.visitorId)
    const result = await safetyService.report(session.userId, {
      targetType: body.targetType as ReportTargetType,
      targetId: body.targetId as string,
      reason: body.reason as string,
    } satisfies ReportInput)
    return reply.status(result.created ? 201 : 200).send(result.report)
  })

  // 2. POST /api/blocks
  app.post('/api/blocks', async (req, reply) => {
    const body = parseBody(blockSchema, req.body ?? {})
    const session = await requireWriteSession(req, reply, authDeps, body.visitorId)
    const result = await safetyService.block(session.userId, body.targetVisitorId as string)
    return reply.status(result.created ? 201 : 200).send(result.block)
  })

  // 3. DELETE /api/blocks/:targetId
  app.delete('/api/blocks/:targetId', async (req, reply) => {
    const { targetId } = req.params as { targetId: string }
    const query = req.query as { visitorId?: string }
    const session = await requireWriteSession(req, reply, authDeps, query.visitorId)
    await safetyService.unblock(session.userId, targetId)
    return reply.status(204).send()
  })

  // 4. POST /api/rooms/:id/buddy
  app.post('/api/rooms/:id/buddy', async (req, reply) => {
    const { id } = req.params as { id: string }
    const body = parseBody(buddyWishSchema, req.body ?? {})
    const session = await requireWriteSession(req, reply, authDeps, body.visitorId)
    const targetVisitorId = typeof body.targetVisitorId === 'string' ? body.targetVisitorId : undefined
    const state = await safetyService.wishBuddy(session.userId, id, targetVisitorId)
    return reply.status(200).send(state)
  })

  // 5. GET /api/buddies
  app.get('/api/buddies', async (req, reply) => {
    const query = req.query as { visitorId?: string }
    const session = await requireReadSession(req, reply, authDeps, query.visitorId)
    const items = await safetyService.listBuddies(session.userId)
    return reply.status(200).send({ items })
  })

  // 6. DELETE /api/buddies/:peerId
  app.delete('/api/buddies/:peerId', async (req, reply) => {
    const { peerId } = req.params as { peerId: string }
    const query = req.query as { visitorId?: string }
    const session = await requireWriteSession(req, reply, authDeps, query.visitorId)
    await safetyService.removeBuddy(session.userId, peerId)
    return reply.status(204).send()
  })
}
