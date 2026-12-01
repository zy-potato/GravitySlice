import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import type { ChatMessageAttachmentInput, DmBox, DmRequestPolicy } from '@/data/constants'
import { DataError } from '@/data/errors'

import type { ServerConfig } from '../config'
import type { RedisClient } from '../redis/client'
import type { DmService } from '../services/dm.service'
import { parseBody, requireReadSession, requireWriteSession } from './helpers'

const sendDmSchema = z.object({
  visitorId: z.string().optional(),
  targetVisitorId: z.unknown(),
  text: z.unknown(),
  attachment: z.unknown().optional(),
})

const actorOnlySchema = z.object({
  visitorId: z.string().optional(),
})

const dmPolicySchema = z.object({
  visitorId: z.string().optional(),
  policy: z.unknown(),
})

export function registerDmRoutes(
  app: FastifyInstance,
  deps: {
    dmService: DmService
    redis: RedisClient
    config: ServerConfig
  },
): void {
  const { dmService, redis, config } = deps
  const authDeps = { redis, config }

  app.get('/api/dm/peers/:id', async (req, reply) => {
    const { id } = req.params as { id: string }
    const query = req.query as { visitorId?: string }
    const session = await requireReadSession(req, reply, authDeps, query.visitorId)
    const state = await dmService.getDirectPeerState(session.userId, id)
    return reply.status(200).send(state)
  })

  app.get('/api/dm/conversations', async (req, reply) => {
    const query = req.query as { visitorId?: string; box?: string; cursor?: string; limit?: string }
    const session = await requireReadSession(req, reply, authDeps, query.visitorId)
    const limit = query.limit !== undefined ? Number(query.limit) : undefined
    const page = await dmService.listDirectConversations(session.userId, (query.box ?? 'inbox') as DmBox, {
      cursor: query.cursor ?? undefined,
      limit,
    })
    return reply.status(200).send(page)
  })

  app.get('/api/dm/conversations/:id', async (req, reply) => {
    const { id } = req.params as { id: string }
    const query = req.query as { visitorId?: string }
    const session = await requireReadSession(req, reply, authDeps, query.visitorId)
    const conv = await dmService.getDirectConversation(session.userId, id)
    if (!conv) throw new DataError('会话不存在', 'not_found')
    return reply.status(200).send(conv)
  })

  app.get('/api/dm/conversations/:id/messages', async (req, reply) => {
    const { id } = req.params as { id: string }
    const query = req.query as { visitorId?: string; cursor?: string; limit?: string }
    const session = await requireReadSession(req, reply, authDeps, query.visitorId)
    const limit = query.limit !== undefined ? Number(query.limit) : undefined
    const page = await dmService.listDirectMessages(session.userId, id, {
      cursor: query.cursor ?? undefined,
      limit,
    })
    return reply.status(200).send(page)
  })

  app.post('/api/dm/messages', async (req, reply) => {
    const body = parseBody(sendDmSchema, req.body ?? {})
    const session = await requireWriteSession(req, reply, authDeps, body.visitorId)
    const result = await dmService.sendDirectMessage(
      session.userId,
      body.targetVisitorId as string,
      body.text as string,
      body.attachment as ChatMessageAttachmentInput | undefined,
    )
    return reply.status(201).send(result)
  })

  app.post('/api/dm/conversations/:id/read', async (req, reply) => {
    const { id } = req.params as { id: string }
    const body = parseBody(actorOnlySchema, req.body ?? {})
    const session = await requireWriteSession(req, reply, authDeps, body.visitorId)
    const unread = await dmService.markDirectConversationRead(session.userId, id)
    return reply.status(200).send(unread)
  })

  app.post('/api/dm/conversations/:id/ignore', async (req, reply) => {
    const { id } = req.params as { id: string }
    const body = parseBody(actorOnlySchema, req.body ?? {})
    const session = await requireWriteSession(req, reply, authDeps, body.visitorId)
    await dmService.ignoreDirectRequest(session.userId, id)
    return reply.status(204).send()
  })

  app.delete('/api/dm/conversations/:id', async (req, reply) => {
    const { id } = req.params as { id: string }
    const query = req.query as { visitorId?: string }
    const session = await requireWriteSession(req, reply, authDeps, query.visitorId)
    await dmService.deleteDirectConversation(session.userId, id)
    return reply.status(204).send()
  })

  app.get('/api/dm/unread', async (req, reply) => {
    const query = req.query as { visitorId?: string }
    const session = await requireReadSession(req, reply, authDeps, query.visitorId)
    const unread = await dmService.getDmUnread(session.userId)
    return reply.status(200).send(unread)
  })

  app.get('/api/dm/policy', async (req, reply) => {
    const query = req.query as { visitorId?: string }
    const session = await requireReadSession(req, reply, authDeps, query.visitorId)
    const policy = await dmService.getDmRequestPolicy(session.userId)
    return reply.status(200).send({ policy })
  })

  app.patch('/api/dm/policy', async (req, reply) => {
    const body = parseBody(dmPolicySchema, req.body ?? {})
    const session = await requireWriteSession(req, reply, authDeps, body.visitorId)
    const policy = await dmService.setDmRequestPolicy(session.userId, body.policy as DmRequestPolicy)
    return reply.status(200).send({ policy })
  })
}
