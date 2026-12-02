import cookie from '@fastify/cookie'
import Fastify, { type FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import { DataError } from '@/data/errors'

import { loadConfig, type ServerConfig } from './config'
import { createPool } from './db/pool'
import { createMailer, type Mailer, type OtpObserver } from './mailer'
import { configureRealtimePublisher } from './realtime/publisher'
import { attachRedisScripts, createRedisClient, type RedisClient } from './redis/client'
import { registerAdminRoutes } from './routes/admin'
import { registerAuthRoutes } from './routes/auth'
import { registerDmRoutes } from './routes/dm'
import { registerHealthRoutes } from './routes/health'
import { registerMediaRoutes } from './routes/media'
import { registerMeetRoutes } from './routes/meet'
import { registerNotificationRoutes } from './routes/notifications'
import { registerPlazaRoutes } from './routes/plaza'
import { registerRealtimeRoutes } from './routes/realtime'
import { registerSafetyRoutes } from './routes/safety'
import { registerSearchRoutes } from './routes/search'
import { registerSignalRoutes } from './routes/signals'
import { registerSocialRoutes } from './routes/social'
import { initPasswordSecurity } from './security/password'
import { createAccountService } from './services/account.service'
import { createAdminService } from './services/admin.service'
import { createCommentService } from './services/comment.service'
import { createDmService } from './services/dm.service'
import { createMeetService } from './services/meet.service'
import { createMediaService } from './services/media.service'
import { createNotificationService } from './services/notification.service'
import { createPlacesService } from './services/places.service'
import { createPlazaService } from './services/plaza.service'
import { createRecommendService } from './services/recommend.service'
import { createSafetyService } from './services/safety.service'
import { createSearchService } from './services/search.service'
import { createSignalService } from './services/signal.service'
import { configureActiveUserClock } from './services/signal.shared'
import { createSocialService } from './services/social.service'
import { startVideoResultConsumer } from './services/video-consumer'
import { createS3Storage, type S3Storage } from './storage/s3'

export interface BuildServerDeps {
  config?: ServerConfig
  pool?: Pool
  redis?: RedisClient
  s3?: S3Storage
  amapFetch?: typeof fetch
  now?: () => number
  mailer?: Mailer
  otpObserver?: OtpObserver
  logger?: boolean
  enableVideoConsumer?: boolean
}

const CODE_TO_STATUS: Record<string, number> = {
  invalid_input: 400,
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  payload_too_large: 413,
  rate_limited: 429,
  internal: 500,
  not_implemented: 501,
  unavailable: 503,
}

export async function buildServer(deps: BuildServerDeps = {}): Promise<FastifyInstance> {
  const config = deps.config ?? loadConfig()
  const ownsPool = !deps.pool
  const ownsRedis = !deps.redis
  const ownsMailer = !deps.mailer && !deps.otpObserver
  const pool = deps.pool ?? createPool(config.databaseUrl)
  const redis = deps.redis ? attachRedisScripts(deps.redis) : createRedisClient(config.redisUrl)
  const ownsS3 = !deps.s3
  const s3 = deps.s3 ?? createS3Storage(config)
  const now = deps.now ?? (() => Date.now())

  await initPasswordSecurity()

  const app = Fastify({
    trustProxy: config.trustProxy,
    logger:
      deps.logger === false
        ? false
        : {
            level: config.logLevel,
            redact: {
              paths: [
                'req.headers.cookie',
                'req.headers.authorization',
                "req.headers['x-gs-csrf-token']",
                "req.headers['x-gs-admin-token']",
                'req.remoteAddress',
                'req.ip',
                '*.remoteAddress',
                '*.ip',
                'req.body.password',
                'req.body.code',
                'req.body.identifier',
                'req.body.newIdentifier',
                'req.body.phone',
                'req.body.email',
                'req.body.loginTicket',
                'req.body.rebindTicket',
                'req.body.token',
                'req.body.note',
                'req.body.reason',
                'req.body.lat',
                'req.body.lng',
                'req.body.origin',
                'req.query.lat',
                'req.query.lng',
                'req.query.q',
                '*.password',
                '*.passwordHash',
                '*.code',
                '*.identifier',
                '*.newIdentifier',
                '*.phone',
                '*.email',
                '*.loginTicket',
                '*.rebindTicket',
                '*.token',
                '*.ticket',
                '*.note',
                '*.reason',
                '*.lat',
                '*.lng',
                '*.origin',
                '*.amapKey',
                '*.uploadUrl',
                '*.s3SecretKey',
                '*.smtpPass',
              ],
              censor: '[REDACTED]',
            },
          },
  })

  await app.register(cookie)

  app.setErrorHandler((error, _req, reply) => {
    if (error instanceof DataError) {
      const code = error.code ?? 'invalid_input'
      const status = CODE_TO_STATUS[code] ?? 400
      return reply.status(status).send({
        error: {
          code,
          reason: error.reason,
          ...(error.field ? { field: error.field } : {}),
        },
      })
    }

    const fastifyErr = error as { statusCode?: number; code?: string }
    if (fastifyErr?.statusCode === 400 || fastifyErr?.code === 'FST_ERR_CTP_INVALID_JSON') {
      return reply.status(400).send({
        error: { code: 'invalid_input', reason: '请求内容无效' },
      })
    }

    app.log.error({ errCode: fastifyErr?.code, statusCode: fastifyErr?.statusCode }, 'Unhandled server error')
    return reply.status(500).send({
      error: { code: 'internal', reason: '服务开小差了，请稍后重试' },
    })
  })

  // V1.2-5：实时事件发布器装配（频道前缀 + 提交后钩子使用的 Redis 句柄）；关闭时解绑
  const unbindRealtime = configureRealtimePublisher({
    redis,
    channelPrefix: config.rtChannelPrefix,
    logger: app.log,
  })
  // V1.2-7：同步写路径处罚校验使用的时钟源
  const unbindClock = configureActiveUserClock(now)

  const mailer = deps.mailer ?? (deps.otpObserver ? undefined : createMailer(config, app.log))
  const adminService = createAdminService({ pool, redis, config, now, s3 })
  const accountService = createAccountService({
    pool,
    redis,
    config,
    now,
    mailer,
    s3,
    otpObserver: deps.otpObserver,
    assertNotBanned: adminService.assertNotBanned,
  })
  const signalService = createSignalService({ pool, redis, config, now })
  const meetService = createMeetService({ pool, redis, now })
  const safetyService = createSafetyService({ pool, redis, s3, now })
  const placesService = createPlacesService({ pool, redis, config, now, fetchImpl: deps.amapFetch, logger: app.log })
  const mediaService = createMediaService({ pool, redis, s3, config, now })
  const videoConsumer =
    deps.enableVideoConsumer === false
      ? null
      : startVideoResultConsumer({
          redisUrl: config.redisUrl,
          streamPrefix: config.vidStreamPrefix,
          mediaService,
          logger: app.log,
        })
  const recommendService = createRecommendService({ pool, redis, config, now })
  const plazaService = createPlazaService({ pool, redis, s3, config, now, recommendService })
  const commentService = createCommentService({ pool, redis, config, now })
  const socialService = createSocialService({ pool, redis, config, now })
  const notificationService = createNotificationService({ pool, config, now })
  const dmService = createDmService({ pool, redis, config, now })
  const searchService = createSearchService({ pool, redis, config, now })

  registerHealthRoutes(app, { pool, redis })
  registerAuthRoutes(app, { accountService, adminService, redis, config, now })
  registerAdminRoutes(app, { adminService, accountService, redis, config, now })
  registerSignalRoutes(app, { signalService, placesService, redis, config })
  registerMeetRoutes(app, { meetService, redis, config })
  registerSafetyRoutes(app, { safetyService, redis, config })
  registerMediaRoutes(app, { mediaService, redis, config })
  registerPlazaRoutes(app, { plazaService, commentService, redis, config })
  registerSocialRoutes(app, { socialService, redis, config })
  registerNotificationRoutes(app, { notificationService, redis, config })
  registerDmRoutes(app, { dmService, redis, config })
  registerSearchRoutes(app, { searchService, redis, config })
  registerRealtimeRoutes(app, { redis, config, now })

  app.addHook('onClose', async () => {
    unbindRealtime()
    unbindClock()
    if (videoConsumer) await videoConsumer.stop().catch(() => undefined)
    if (ownsS3) await s3.close().catch(() => undefined)
    if (ownsMailer && mailer) mailer.close()
    if (ownsRedis) await redis.quit().catch(() => undefined)
    if (ownsPool) await pool.end().catch(() => undefined)
  })

  return app
}
