import type { FastifyInstance } from 'fastify'
import type { PostCategory, PostSearchSort, SliceKey } from '@/data/constants'

import type { ServerConfig } from '../config'
import type { RedisClient } from '../redis/client'
import type { SearchService } from '../services/search.service'
import type { TrendingService } from '../services/trending.service'
import { requireReadSession } from './helpers'

export function registerSearchRoutes(
  app: FastifyInstance,
  deps: {
    searchService: SearchService
    trendingService: TrendingService
    redis: RedisClient
    config: ServerConfig
  },
): void {
  const { searchService, trendingService, redis, config } = deps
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
      category?: string
      tag?: string
      sort?: string
      cursor?: string
      limit?: string
    }
    const session = await requireReadSession(req, reply, authDeps, query.visitorId)
    const limit = query.limit !== undefined ? Number(query.limit) : undefined
    const page = await searchService.searchPosts(session.userId, query.q ?? '', {
      slice: (query.slice as SliceKey | undefined) ?? undefined,
      category: (query.category as PostCategory | undefined) ?? undefined,
      tag: query.tag ?? undefined,
      sort: (query.sort as PostSearchSort | undefined) ?? undefined,
      cursor: query.cursor ?? undefined,
      limit,
    })
    return reply.status(200).send(page)
  })

  // V1.3-4 搜索探索页站内热榜（契约 §4.4）：游客可读；只接受内置城市 id，不接受任何坐标
  app.get('/api/search/trending', async (req, reply) => {
    const query = req.query as { visitorId?: string; city?: string }
    const session = await requireReadSession(req, reply, authDeps, query.visitorId)
    const result = await trendingService.getSearchTrending(session.userId, { cityId: query.city ?? null })
    return reply.status(200).send(result)
  })
}
