import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import type { EmitSignalInput, NearbyQuery, PlaceSearchOptions, RadiusMeters, SliceKey, TtlMinutes } from '@/data/constants'
import { DataError } from '@/data/errors'

import type { ServerConfig } from '../config'
import type { RedisClient } from '../redis/client'
import type { PlacesService } from '../services/places.service'
import type { SignalService } from '../services/signal.service'
import { parseBody, requireReadSession, requireWriteSession } from './helpers'

const nearbySchema = z.object({
  viewerId: z.string().optional(),
  slice: z.unknown(),
  origin: z.object({
    lat: z.unknown(),
    lng: z.unknown(),
  }),
  radiusMeters: z.unknown(),
})

const emitSchema = z.object({
  visitorId: z.string().optional(),
  slice: z.unknown(),
  lat: z.unknown(),
  lng: z.unknown(),
  placeLabel: z.unknown(),
  note: z.unknown(),
  need: z.unknown(),
  ttlMinutes: z.unknown(),
  isDemo: z.boolean().optional(),
  sourcePostId: z.unknown().optional(),
})

const extendSchema = z.object({
  visitorId: z.string().optional(),
  addMinutes: z.unknown().optional(),
})

const actorOnlySchema = z.object({
  visitorId: z.string().optional(),
})

export function registerSignalRoutes(
  app: FastifyInstance,
  deps: {
    signalService: SignalService
    placesService: PlacesService
    redis: RedisClient
    config: ServerConfig
  },
): void {
  const { signalService, placesService, redis, config } = deps
  const authDeps = { redis, config }

  // 1. POST /api/signals/nearby (防止坐标进 URL Query)
  app.post('/api/signals/nearby', async (req, reply) => {
    const body = parseBody(nearbySchema, req.body ?? {})
    const session = await requireWriteSession(req, reply, authDeps, body.viewerId)
    const items = await signalService.getNearbySignals(
      session.userId,
      {
        slice: body.slice as SliceKey,
        origin: {
          lat: body.origin.lat as number,
          lng: body.origin.lng as number,
        },
        radiusMeters: body.radiusMeters as RadiusMeters,
      } satisfies NearbyQuery,
      req.ip,
    )
    return reply.status(200).send({ items })
  })

  // 2. POST /api/signals
  app.post('/api/signals', async (req, reply) => {
    const body = parseBody(emitSchema, req.body ?? {})
    const session = await requireWriteSession(req, reply, authDeps, body.visitorId)
    const signal = await signalService.emitSignal(
      session.userId,
      {
        slice: body.slice as SliceKey,
        lat: body.lat as number,
        lng: body.lng as number,
        placeLabel: body.placeLabel as string,
        note: body.note as string,
        need: body.need as number,
        ttlMinutes: body.ttlMinutes as TtlMinutes,
        sourcePostId: body.sourcePostId as string | null | undefined,
      } satisfies EmitSignalInput,
      req.ip,
    )
    return reply.status(201).send(signal)
  })

  // 3. GET /api/signals/mine
  app.get('/api/signals/mine', async (req, reply) => {
    const query = req.query as { visitorId?: string }
    const session = await requireReadSession(req, reply, authDeps, query.visitorId)
    const items = await signalService.listMySignals(session.userId)
    return reply.status(200).send({ items })
  })

  // 4. GET /api/signals/:id
  app.get('/api/signals/:id', async (req, reply) => {
    const { id } = req.params as { id: string }
    const query = req.query as { visitorId?: string }
    const session = await requireReadSession(req, reply, authDeps, query.visitorId)
    const signal = await signalService.getSignal(session.userId, id)
    if (!signal) {
      throw new DataError('信号不存在', 'not_found')
    }
    return reply.status(200).send(signal)
  })

  // 5. POST /api/signals/:id/collapse
  app.post('/api/signals/:id/collapse', async (req, reply) => {
    const { id } = req.params as { id: string }
    const body = parseBody(actorOnlySchema, req.body ?? {})
    const session = await requireWriteSession(req, reply, authDeps, body.visitorId)
    await signalService.collapseSignal(session.userId, id)
    return reply.status(204).send()
  })

  // 6. POST /api/signals/:id/extend (S3)
  app.post('/api/signals/:id/extend', async (req, reply) => {
    const { id } = req.params as { id: string }
    const body = parseBody(extendSchema, req.body ?? {})
    const session = await requireWriteSession(req, reply, authDeps, body.visitorId)
    const addMinutes = body.addMinutes === undefined ? 30 : (body.addMinutes as 30)
    const signal = await signalService.extendSignal(session.userId, id, addMinutes)
    return reply.status(200).send(signal)
  })

  // 7. POST /api/signals/:id/responses
  app.post('/api/signals/:id/responses', async (req, reply) => {
    const { id } = req.params as { id: string }
    const body = parseBody(actorOnlySchema, req.body ?? {})
    const session = await requireWriteSession(req, reply, authDeps, body.visitorId)
    const result = await signalService.respond(session.userId, id)
    return reply.status(result.created ? 201 : 200).send(result.response)
  })

  // 8. DELETE /api/signals/:id/responses/me (S2a)
  app.delete('/api/signals/:id/responses/me', async (req, reply) => {
    const { id } = req.params as { id: string }
    const query = req.query as { visitorId?: string }
    const session = await requireWriteSession(req, reply, authDeps, query.visitorId)
    await signalService.withdrawResponse(session.userId, id)
    return reply.status(204).send()
  })

  // 9. GET /api/signals/:id/responses
  app.get('/api/signals/:id/responses', async (req, reply) => {
    const { id } = req.params as { id: string }
    const query = req.query as { visitorId?: string }
    const session = await requireReadSession(req, reply, authDeps, query.visitorId)
    const items = await signalService.listResponses(session.userId, id)
    return reply.status(200).send({ items })
  })

  // 10. POST /api/responses/:id/accept
  app.post('/api/responses/:id/accept', async (req, reply) => {
    const { id } = req.params as { id: string }
    const body = parseBody(actorOnlySchema, req.body ?? {})
    const session = await requireWriteSession(req, reply, authDeps, body.visitorId)
    const room = await signalService.accept(session.userId, id)
    return reply.status(200).send(room)
  })

  // 11. POST /api/responses/:id/decline
  app.post('/api/responses/:id/decline', async (req, reply) => {
    const { id } = req.params as { id: string }
    const body = parseBody(actorOnlySchema, req.body ?? {})
    const session = await requireWriteSession(req, reply, authDeps, body.visitorId)
    const response = await signalService.decline(session.userId, id)
    return reply.status(200).send(response)
  })

  // 12. GET /api/places/search
  app.get('/api/places/search', async (req, reply) => {
    const query = req.query as { q?: string; city?: string; visitorId?: string }
    const session = await requireReadSession(req, reply, authDeps, query.visitorId)
    const options: PlaceSearchOptions | undefined =
      typeof query.city === 'string' && query.city !== '' ? { city: query.city } : undefined
    const items = await placesService.searchPlaces(session.userId, query.q ?? '', options)
    return reply.status(200).send({ items })
  })
}
