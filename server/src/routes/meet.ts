import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import type { ChatMessageAttachmentInput } from '@/data/constants'
import { DataError } from '@/data/errors'

import type { ServerConfig } from '../config'
import type { RedisClient } from '../redis/client'
import type { MeetService } from '../services/meet.service'
import { parseBody, requireReadSession, requireWriteSession } from './helpers'

const sendMessageSchema = z.object({
  visitorId: z.string().optional(),
  text: z.unknown(),
  attachment: z.unknown().optional(),
})

const actorOnlySchema = z.object({
  visitorId: z.string().optional(),
})

export function registerMeetRoutes(
  app: FastifyInstance,
  deps: {
    meetService: MeetService
    redis: RedisClient
    config: ServerConfig
  },
): void {
  const { meetService, redis, config } = deps
  const authDeps = { redis, config }

  // 1. GET /api/signals/:id/room
  app.get('/api/signals/:id/room', async (req, reply) => {
    const { id } = req.params as { id: string }
    const query = req.query as { visitorId?: string }
    const session = await requireReadSession(req, reply, authDeps, query.visitorId)
    const room = await meetService.getMeetRoom(session.userId, id)
    if (!room) {
      throw new DataError('接头房间不存在', 'not_found')
    }
    return reply.status(200).send(room)
  })

  // 2. GET /api/rooms
  app.get('/api/rooms', async (req, reply) => {
    const query = req.query as { visitorId?: string }
    const session = await requireReadSession(req, reply, authDeps, query.visitorId)
    const items = await meetService.listMyMeetRooms(session.userId)
    return reply.status(200).send({ items })
  })

  // 3. GET /api/rooms/:id
  app.get('/api/rooms/:id', async (req, reply) => {
    const { id } = req.params as { id: string }
    const query = req.query as { visitorId?: string }
    const session = await requireReadSession(req, reply, authDeps, query.visitorId)
    const snapshot = await meetService.getMeetRoomSnapshot(session.userId, id)
    if (!snapshot) {
      throw new DataError('接头房间不存在', 'not_found')
    }
    return reply.status(200).send(snapshot)
  })

  // 4. GET /api/rooms/:id/messages
  app.get('/api/rooms/:id/messages', async (req, reply) => {
    const { id } = req.params as { id: string }
    const query = req.query as { visitorId?: string }
    const session = await requireReadSession(req, reply, authDeps, query.visitorId)
    const items = await meetService.listMeetMessages(session.userId, id)
    return reply.status(200).send({ items })
  })

  // 5. POST /api/rooms/:id/messages
  app.post('/api/rooms/:id/messages', async (req, reply) => {
    const { id } = req.params as { id: string }
    const body = parseBody(sendMessageSchema, req.body ?? {})
    const session = await requireWriteSession(req, reply, authDeps, body.visitorId)
    const message = await meetService.sendMeetMessage(
      session.userId,
      id,
      body.text,
      body.attachment as ChatMessageAttachmentInput | undefined,
    )
    return reply.status(201).send(message)
  })

  // 6. POST /api/rooms/:id/leave (S2b)
  app.post('/api/rooms/:id/leave', async (req, reply) => {
    const { id } = req.params as { id: string }
    const body = parseBody(actorOnlySchema, req.body ?? {})
    const session = await requireWriteSession(req, reply, authDeps, body.visitorId)
    await meetService.leaveMeetRoom(session.userId, id)
    return reply.status(204).send()
  })
}
