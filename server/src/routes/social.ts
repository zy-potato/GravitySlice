import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import type { FollowTab } from '@/data/constants'
import { DataError } from '@/data/errors'

import type { ServerConfig } from '../config'
import type { RedisClient } from '../redis/client'
import type { SocialService } from '../services/social.service'
import { parseBody, requireReadSession, requireWriteSession } from './helpers'

const actorOnlySchema = z.object({
  visitorId: z.string().optional(),
})

const relationsSchema = z.object({
  visitorId: z.string().optional(),
  targetVisitorIds: z.unknown(),
})

export function registerSocialRoutes(
  app: FastifyInstance,
  deps: {
    socialService: SocialService
    redis: RedisClient
    config: ServerConfig
  },
): void {
  const { socialService, redis, config } = deps
  const authDeps = { redis, config }

  app.get('/api/users/:handle', async (req, reply) => {
    const { handle } = req.params as { handle: string }
    const query = req.query as { visitorId?: string }
    const session = await requireReadSession(req, reply, authDeps, query.visitorId)
    const profile = await socialService.getUserProfile(session.userId, handle)
    if (!profile) throw new DataError('用户不存在', 'not_found')
    return reply.status(200).send(profile)
  })

  app.get('/api/users/:id/posts', async (req, reply) => {
    const { id } = req.params as { id: string }
    const query = req.query as { visitorId?: string; cursor?: string; limit?: string }
    const session = await requireReadSession(req, reply, authDeps, query.visitorId)
    const limit = query.limit !== undefined ? Number(query.limit) : undefined
    const page = await socialService.listUserPosts(session.userId, id, {
      cursor: query.cursor ?? undefined,
      limit,
    })
    return reply.status(200).send(page)
  })

  app.post('/api/users/:id/follow', async (req, reply) => {
    const { id } = req.params as { id: string }
    const body = parseBody(actorOnlySchema, req.body ?? {})
    const session = await requireWriteSession(req, reply, authDeps, body.visitorId)
    const result = await socialService.followUser(session.userId, id)
    return reply.status(200).send(result)
  })

  app.delete('/api/users/:id/follow', async (req, reply) => {
    const { id } = req.params as { id: string }
    const query = req.query as { visitorId?: string }
    const session = await requireWriteSession(req, reply, authDeps, query.visitorId)
    const result = await socialService.unfollowUser(session.userId, id)
    return reply.status(200).send(result)
  })

  app.get('/api/users/:id/follows', async (req, reply) => {
    const { id } = req.params as { id: string }
    const query = req.query as { visitorId?: string; tab?: string; cursor?: string; limit?: string }
    const session = await requireReadSession(req, reply, authDeps, query.visitorId)
    const limit = query.limit !== undefined ? Number(query.limit) : undefined
    const page = await socialService.listFollows(session.userId, id, query.tab as FollowTab, {
      cursor: query.cursor ?? undefined,
      limit,
    })
    return reply.status(200).send(page)
  })

  app.get('/api/social/counts', async (req, reply) => {
    const query = req.query as { visitorId?: string; targetVisitorId?: string }
    const session = await requireReadSession(req, reply, authDeps, query.visitorId)
    const counts = await socialService.getSocialCounts(session.userId, query.targetVisitorId)
    return reply.status(200).send(counts)
  })

  app.post('/api/social/relations', async (req, reply) => {
    const body = parseBody(relationsSchema, req.body ?? {})
    const session = await requireWriteSession(req, reply, authDeps, body.visitorId)
    const relations = await socialService.getSocialRelations(
      session.userId,
      Array.isArray(body.targetVisitorIds) ? (body.targetVisitorIds as string[]) : [],
    )
    return reply.status(200).send({ relations })
  })

  app.get('/api/blocks', async (req, reply) => {
    const query = req.query as { visitorId?: string; cursor?: string; limit?: string }
    const session = await requireReadSession(req, reply, authDeps, query.visitorId)
    const limit = query.limit !== undefined ? Number(query.limit) : undefined
    const page = await socialService.listBlockedUsers(session.userId, {
      cursor: query.cursor ?? undefined,
      limit,
    })
    return reply.status(200).send(page)
  })

  app.get('/api/me/footprint', async (req, reply) => {
    const query = req.query as { visitorId?: string }
    const session = await requireReadSession(req, reply, authDeps, query.visitorId)
    const footprint = await socialService.getMyFootprint(session.userId)
    return reply.status(200).send(footprint)
  })
}
