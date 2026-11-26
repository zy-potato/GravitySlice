import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import type { RedisClient } from '../redis/client'

export function registerHealthRoutes(
  app: FastifyInstance,
  deps: { pool: Pool; redis: RedisClient },
): void {
  app.get('/api/health', async (_req, reply) => {
    try {
      const [dbRes, redisPong] = await Promise.all([
        deps.pool.query<{ postgis: string }>('SELECT PostGIS_Version() AS postgis'),
        deps.redis.ping(),
      ])
      const postgis = dbRes.rows[0]?.postgis ?? ''
      if (redisPong !== 'PONG' || !postgis) {
        return reply.status(503).send({
          ok: false,
          db: postgis ? 'ok' : 'error',
          redis: redisPong === 'PONG' ? 'ok' : 'error',
          postgis,
        })
      }
      return reply.status(200).send({
        ok: true,
        db: 'ok',
        redis: 'ok',
        postgis,
      })
    } catch {
      return reply.status(503).send({
        ok: false,
        db: 'error',
        redis: 'error',
        postgis: '',
      })
    }
  })
}
