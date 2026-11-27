import type { FastifyInstance } from 'fastify'
import type { PostSearchSort, SliceKey } from '@/data/constants'

import type { ServerConfig } from '../config'
import type { RedisClient } from '../redis/client'
import type { SearchService } from '../services/search.service'
import { requireReadSession } from './helpers'

export function registerSearchRoutes(
  app: FastifyInstance,
  deps: {
    searchService: SearchService
    redis: RedisClient
    config: ServerConfig
  },
): void {
  const { searchService, redis, config } = deps
  const authDeps = { redis, config }

  app.get('/api/search/users', async (req, reply) => {
    const query = req.query as { visitorId?: string; q?: string; cursor?: string; limit?: string }
    const session = await requireReadSession(req, reply, authDeps, query.visitorId)
    const limit = query.limit !== undefined ? Number(query.limit) : undefined
    const page = await searchService.searchUsers(session.userId, query.q ?? '', {
      cursor: query.cursor ?? undefined,
      limit,
    })
    return reply.status(200).send(page)
  })

  app.get('/api/search/posts', async (req, reply) => {
    const query = req.query as {
      visitorId?: string
      q?: string
      slice?: string
      tag?: string
      sort?: string
      cursor?: string
      limit?: string
    }
    const session = await requireReadSession(req, reply, authDeps, query.visitorId)
    const limit = query.limit !== undefined ? Number(query.limit) : undefined
    const page = await searchService.searchPosts(session.userId, query.q ?? '', {
      slice: (query.slice as SliceKey | undefined) ?? undefined,
      tag: query.tag ?? undefined,
      sort: (query.sort as PostSearchSort | undefined) ?? undefined,
      cursor: query.cursor ?? undefined,
      limit,
    })
    return reply.status(200).send(page)
  })
}
