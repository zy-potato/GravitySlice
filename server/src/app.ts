import cookie from '@fastify/cookie'
import crypto from 'node:crypto'
import Fastify, { type FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import type { DecisionClient, ReviewClient, RunEvent } from 'aegis-reviewer'
import { DataError } from '@/data/errors'

import { loadConfig, type ServerConfig } from './config'
import { createPool } from './db/pool'
import { createSmsSender, type SmsSender } from './sms'
import { createMailer, type Mailer, type OtpObserver } from './mailer'
import { createAuditEnqueuer, type AuditEnqueuer } from './agent/auditEnqueue'
import type { AgentAlertMeta, AgentWorkerHandle } from './agent/auditWorker'
import { agentEnvFromConfig, createAgentControlPlaneRuntime, resolveAgentModelNames } from './agent/bootstrap'
import { createAgentCoveringChecker } from './agent/covering'
import { createAgentEventHub } from './agent/eventBus'
import { PgRunStore, type PgTx } from './agent/pgRunStore'
import { assembleAgentWorker } from './agent/wiring'
import { createModerationService } from './moderation'
import { createSentryReporter } from './observability/sentry'
import { configureRealtimePublisher } from './realtime/publisher'
import { attachRedisScripts, createRedisClient, type RedisClient } from './redis/client'
import { registerAdminRoutes } from './routes/admin'
import { registerAgentAdminRoutes } from './routes/agentAdmin'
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
import { registerTelemetryRoutes } from './routes/telemetry'
import { initPasswordSecurity } from './security/password'
import { createAccountService } from './services/account.service'
import { createAdminService } from './services/admin.service'
import { createAgentAdminService } from './services/agentAdmin.service'
import { createCollectionsService } from './services/collections.service'
import { createCommentService } from './services/comment.service'
import { createDmService } from './services/dm.service'
import { createFunnelService } from './services/funnel.service'
import { createMeetService } from './services/meet.service'
import { createMediaService } from './services/media.service'
import { createNotificationService } from './services/notification.service'
import { createOpsService } from './services/ops.service'
import { createPlacesService } from './services/places.service'
import { createPlazaService } from './services/plaza.service'
import { createRecommendService } from './services/recommend.service'
import { createSafetyService } from './services/safety.service'
import { createSearchService } from './services/search.service'
import { createTrendingService } from './services/trending.service'
import { createMetricsService, recordResponse } from './services/metrics.service'
import { createSignalService } from './services/signal.service'
import { configureActiveUserClock } from './services/signal.shared'
import { createSocialService } from './services/social.service'
import { createSuggestSignalService } from './services/suggestSignal.service'
import { startVideoResultConsumer } from './services/video-consumer'
import { createS3Storage, type S3Storage } from './storage/s3'

export interface BuildServerDeps {
  config?: ServerConfig
  pool?: Pool
  redis?: RedisClient
  s3?: S3Storage
  amapFetch?: typeof fetch
  moderationFetch?: typeof fetch
  llmFetch?: typeof fetch
  sentryFetch?: typeof fetch
  now?: () => number
  mailer?: Mailer
  /** V1.3-5：测试可注入假短信通道；缺省按 config.smsMode 创建 */
  smsSender?: SmsSender
  otpObserver?: OtpObserver
  logger?: boolean
  enableVideoConsumer?: boolean
  /** V1.3-4 大屏 5 分钟定时汇总；API 测试关闭，改由用例显式触发 */
  enableMetricsRollup?: boolean
  /** V1.4-5 D2 存量游客 30 天到期定时清理；API 测试关闭，改由用例显式触发 */
  enableGuestCleanup?: boolean
  /** V-AgentReviewer Stage 2 Step 5：是否随 api 启动 Redis Streams 消费组 worker；缺省按 config.agentWorkerEnabled && mode !== 'off' */
  enableAgentWorker?: boolean
  /** 可选覆盖发布链路投递器（测试用） */
  auditEnqueuer?: AuditEnqueuer
  /** 可选覆盖 Agent Worker 的 L1 / L2 客户端与告警/事件回调（测试或 Step 6 SSE 订阅用） */
  agentL1?: DecisionClient
  agentL2?: ReviewClient
  agentOnAlert?: (message: string, meta: AgentAlertMeta) => void
  agentOnEvent?: (event: RunEvent) => void
}

const CODE_TO_STATUS: Record<string, number> = {
  invalid_input: 400,
  unauthorized: 401,
  forbidden: 403,
  auth_required: 403,
  not_found: 404,
  conflict: 409,
  payload_too_large: 413,
  rate_limited: 429,
  internal: 500,
  not_implemented: 501,
  unavailable: 503,
}

/**
 * Pino 日志脱敏路径（零凭据、零坐标、零密钥、零 Agent 盐与只读连接串）。
 * 导出供 API 测试用真实 Pino 实例校验脱敏效果。
 */
export const PINO_REDACT_PATHS: readonly string[] = [
  'req.headers.cookie',
  'req.headers.authorization',
  "req.headers['x-gs-csrf-token']",
  "req.headers['x-gs-admin-token']",
  'req.remoteAddress',
  'req.ip',
  '*.remoteAddress',
  '*.ip',
  'req.body.password',
  'req.body.oldPassword',
  'req.body.account',
  'req.body.code',
  'req.body.identifier',
  'req.body.newIdentifier',
  'req.body.phone',
  'req.body.email',
  'req.body.loginTicket',
  'req.body.rebindTicket',
  'req.body.token',
  'req.body.note',
  'req.body.notes',
  'req.body.reason',
  'req.body.question',
  'req.body.focus',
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
  '*.notes',
  '*.decisionNote',
  '*.decision_note',
  '*.reason',
  '*.lat',
  '*.lng',
  '*.origin',
  '*.amapKey',
  '*.uploadUrl',
  '*.s3SecretKey',
  '*.smtpPass',
  '*.aliAccessKeyId',
  '*.aliAccessKeySecret',
  '*.sentryDsn',
  '*.moderationAccessKey',
  '*.moderationSecretKey',
  'llmApiKey',
  '*.llmApiKey',
  '*.*.llmApiKey',
  'apiKey',
  '*.apiKey',
  '*.*.apiKey',
  'connectionString',
  '*.connectionString',
  '*.*.connectionString',
  '*.headers.authorization',
  "*.headers['x-api-key']",
  '*.*.headers.authorization',
  "*.*.headers['x-api-key']",
  'databaseUrl',
  '*.databaseUrl',
  '*.*.databaseUrl',
  'agentRoDatabaseUrl',
  '*.agentRoDatabaseUrl',
  '*.*.agentRoDatabaseUrl',
  'roDatabaseUrl',
  '*.roDatabaseUrl',
  '*.*.roDatabaseUrl',
  'agentAuthorSalt',
  '*.agentAuthorSalt',
  '*.*.agentAuthorSalt',
  'authorSalt',
  '*.authorSalt',
  '*.*.authorSalt',
  'salt',
  '*.salt',
  '*.*.salt',
  'decisionApiKey',
  '*.decisionApiKey',
  '*.*.decisionApiKey',
  'decisionKey',
  '*.decisionKey',
  '*.*.decisionKey',
  'jevKey',
  '*.jevKey',
  '*.*.jevKey',
  'GS_DECISION_KEY',
  '*.GS_DECISION_KEY',
  '*.*.GS_DECISION_KEY',
  'GS_JEV_KEY',
  '*.GS_JEV_KEY',
  '*.*.GS_JEV_KEY',
  'GS_LLM_API_KEY',
  '*.GS_LLM_API_KEY',
  '*.*.GS_LLM_API_KEY',
  'GS_AGENT_AUTHOR_SALT',
  '*.GS_AGENT_AUTHOR_SALT',
  '*.*.GS_AGENT_AUTHOR_SALT',
  'GS_AGENT_RO_DATABASE_URL',
  '*.GS_AGENT_RO_DATABASE_URL',
  '*.*.GS_AGENT_RO_DATABASE_URL',
  'DATABASE_URL',
  '*.DATABASE_URL',
  '*.*.DATABASE_URL',
]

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
              paths: [...PINO_REDACT_PATHS],
              censor: '[REDACTED]',
            },
          },
  })

  await app.register(cookie)

  const sentry = createSentryReporter({ config, logger: app.log, fetchImpl: deps.sentryFetch, now })

  // V1.3-2 可观测性：统一请求 ID（x-request-id）与脱敏慢请求耗时日志（绝不记录 query 参数/坐标/凭证）
  app.addHook('onRequest', async (req, reply) => {
    const incoming = typeof req.headers['x-request-id'] === 'string' ? req.headers['x-request-id'].trim() : ''
    const reqId = incoming && /^[a-zA-Z0-9._-]{4,64}$/.test(incoming) ? incoming : crypto.randomUUID().slice(0, 16)
    reply.header('x-request-id', reqId)
    ;(req as unknown as { _gsStartMs?: number; _gsReqId?: string })._gsStartMs = Date.now()
    ;(req as unknown as { _gsReqId?: string })._gsReqId = reqId
  })

  app.addHook('onResponse', async (req, reply) => {
    const meta = req as unknown as { _gsStartMs?: number; _gsReqId?: string }
    const durationMs = meta._gsStartMs ? Date.now() - meta._gsStartMs : 0
    const route = req.routeOptions?.url || req.url.split('?')[0] || '/'
    // V1.3-4 大屏近 1h 请求量与 5xx 率（分钟桶，fire-and-forget）
    recordResponse(redis, reply.statusCode, Date.now())
    if (durationMs >= config.slowRequestMs) {
      app.log.warn(
        { reqId: meta._gsReqId, method: req.method, route, statusCode: reply.statusCode, durationMs },
        'Slow HTTP request',
      )
    }
  })

  app.setErrorHandler((error, req, reply) => {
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

    const reqId = (req as unknown as { _gsReqId?: string })._gsReqId
    const route = req.routeOptions?.url || req.url.split('?')[0] || '/'
    app.log.error({ reqId, method: req.method, route, errCode: fastifyErr?.code, statusCode: fastifyErr?.statusCode }, 'Unhandled server error')
    sentry.captureServerError(error, { reqId, method: req.method, route, statusCode: fastifyErr?.statusCode ?? 500 })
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
  const smsSender = deps.smsSender ?? createSmsSender(config, app.log)
  const isAgentCovering = createAgentCoveringChecker({
    pool,
    redis,
    config,
    now,
    logger: app.log,
    cacheTtlMs: 5_000,
    probeTimeoutMs: 2_000,
  })
  const moderationService = createModerationService({
    pool,
    config,
    fetchImpl: deps.moderationFetch,
    logger: app.log,
    now,
    isAgentCovering,
  })
  const funnelService = createFunnelService({ pool, now })
  const collectionsService = createCollectionsService({ pool, config, now })
  const suggestSignalService = createSuggestSignalService({ pool, redis, config, fetchImpl: deps.llmFetch, logger: app.log, now })
  const opsService = createOpsService({ pool, redis, config, now })
  const adminService = createAdminService({ pool, redis, config, now, s3 })
  const metricsService = createMetricsService({ pool, redis, now, opsService })
  const trendingService = createTrendingService({ pool, redis, now })

  // V-AgentReviewer Stage 2 Step 6：进程级 SSE 脱敏事件总线（单共享 Redis Pub/Sub 连接 + 零原文白名单投影）
  const agentEventHub = createAgentEventHub({
    redis,
    redisUrl: config.redisUrl,
    streamPrefix: config.agentStreamPrefix,
    now,
    logger: app.log,
  })

  // V-AgentReviewer Stage 2 Step 5：按 HOST-INTEGRATION §5 顺序启动嵌入式 worker（含 assertResumable 发版守卫）
  const shouldStartAgentWorker =
    deps.enableAgentWorker ?? (config.agentWorkerEnabled && config.agentAuditMode !== 'off')
  let agentWorker: AgentWorkerHandle | null = null
  if (shouldStartAgentWorker) {
    try {
      agentWorker = await assembleAgentWorker({
        pool,
        redis,
        config,
        now,
        metricsService,
        funnelService,
        trendingService,
        opsService,
        adminService,
        l1: deps.agentL1,
        l2: deps.agentL2,
        onAlert: deps.agentOnAlert,
        onEvent: (event) => {
          agentEventHub.publish(event)
          deps.agentOnEvent?.(event)
        },
        logger: app.log,
      })
    } catch (err) {
      await agentEventHub.close().catch(() => undefined)
      unbindRealtime()
      unbindClock()
      if (ownsS3) await s3.close().catch(() => undefined)
      if (ownsMailer && mailer) mailer.close()
      if (ownsRedis) await redis.quit().catch(() => undefined)
      if (ownsPool) await pool.end().catch(() => undefined)
      throw err
    }
  }

  const sharedAgentStore = new PgRunStore(pool)
  const auditEnqueuer: AuditEnqueuer =
    deps.auditEnqueuer ??
    agentWorker?.enqueuer ??
    createAuditEnqueuer({
      mode: config.agentAuditMode,
      redis,
      streamPrefix: config.agentStreamPrefix,
      models: resolveAgentModelNames(agentEnvFromConfig(config)),
      ...(config.agentAuditMode !== 'off' ? { store: sharedAgentStore } : {}),
      logger: app.log,
    })

  // V-AgentReviewer Stage 2 Step 6：管理后台服务（嵌入式 worker 复用其 runtime；独立 worker 模式走轻量控制面 runtime）
  const agentControlPlane = agentWorker
    ? {
        runtime: agentWorker.runtime,
        defs: agentWorker.defs,
        models: agentWorker.models,
      }
    : createAgentControlPlaneRuntime<PgTx>(sharedAgentStore, agentEnvFromConfig(config))
  const agentAdminService = createAgentAdminService({
    pool,
    redis,
    config,
    now,
    runtime: agentControlPlane.runtime,
    defs: agentControlPlane.defs,
    models: agentControlPlane.models,
    enqueuer: auditEnqueuer,
    workerStatus: {
      embeddedEnabled: Boolean(agentWorker),
      effectiveMode: agentWorker?.mode.mode ?? null,
      downgraded: agentWorker?.mode.downgraded ?? null,
    },
    logger: app.log,
  })

  if (deps.enableMetricsRollup !== false) metricsService.start()
  const accountService = createAccountService({
    pool,
    redis,
    config,
    now,
    mailer,
    smsSender,
    s3,
    otpObserver: deps.otpObserver,
    assertNotBanned: adminService.assertNotBanned,
    moderationService,
    logger: app.log,
  })
  const signalService = createSignalService({
    pool,
    redis,
    config,
    now,
    moderationService,
    funnelService,
    auditEnqueuer,
  })
  const meetService = createMeetService({ pool, redis, now, funnelService })
  const safetyService = createSafetyService({ pool, redis, s3, now })
  const placesService = createPlacesService({ pool, redis, config, now, fetchImpl: deps.amapFetch, logger: app.log })
  const mediaService = createMediaService({ pool, redis, s3, config, now, moderationService })
  const videoConsumer =
    deps.enableVideoConsumer === false
      ? null
      : startVideoResultConsumer({
          redisUrl: config.redisUrl,
          streamPrefix: config.vidStreamPrefix,
          mediaService,
          logger: app.log,
        })
  const recommendService = createRecommendService({ pool, redis, config, now, funnelService })
  const plazaService = createPlazaService({
    pool,
    redis,
    s3,
    config,
    now,
    recommendService,
    moderationService,
    funnelService,
    auditEnqueuer,
  })
  const commentService = createCommentService({
    pool,
    redis,
    config,
    now,
    moderationService,
    funnelService,
    auditEnqueuer,
  })
  const socialService = createSocialService({ pool, redis, config, now })
  const notificationService = createNotificationService({ pool, config, now })
  const dmService = createDmService({ pool, redis, config, now, moderationService })
  const searchService = createSearchService({ pool, redis, config, now })

  registerHealthRoutes(app, { pool, redis })
  registerTelemetryRoutes(app, { redis, sentry, config, now })
  registerAuthRoutes(app, { accountService, adminService, redis, config, now, phoneAuthEnabled: Boolean(smsSender) })
  registerAdminRoutes(app, {
    adminService,
    accountService,
    moderationService,
    funnelService,
    collectionsService,
    opsService,
    metricsService,
    redis,
    config,
    now,
  })
  registerAgentAdminRoutes(app, {
    agentAdminService,
    agentEventHub,
    redis,
    config,
    now,
  })
  registerSignalRoutes(app, { signalService, placesService, redis, config })
  registerMeetRoutes(app, { meetService, redis, config })
  registerSafetyRoutes(app, { safetyService, redis, config })
  registerMediaRoutes(app, { mediaService, redis, config })
  registerPlazaRoutes(app, { plazaService, commentService, collectionsService, suggestSignalService, redis, config, now })
  registerSocialRoutes(app, { socialService, redis, config })
  registerNotificationRoutes(app, { notificationService, redis, config })
  registerDmRoutes(app, { dmService, redis, config })
  registerSearchRoutes(app, { searchService, trendingService, redis, config })
  registerRealtimeRoutes(app, { redis, config, now })

  // V1.4-5 D2：每小时执行一次存量未并入游客 30 天到期清理（Redis SET NX PX 分布式锁多实例互斥，异常静默不拖垮服务）
  const GUEST_CLEANUP_LOCK_KEY = 'gs:lock:guest_cleanup'
  const GUEST_CLEANUP_LOCK_MS = 5 * 60_000
  const GUEST_CLEANUP_INTERVAL_MS = 60 * 60_000
  let guestCleanupTimer: ReturnType<typeof setInterval> | null = null
  if (deps.enableGuestCleanup !== false) {
    const runGuestCleanupOnce = async () => {
      // V1.4-6a（收口 code-v1.4-5 M-2）：CSPRNG 令牌 + Lua 原子 compare-and-del 释放，杜绝超时后误删新锁
      const lockToken = crypto.randomUUID()
      const acquired = await redis
        .set(GUEST_CLEANUP_LOCK_KEY, lockToken, 'PX', GUEST_CLEANUP_LOCK_MS, 'NX')
        .catch(() => null)
      if (acquired !== 'OK') return
      try {
        const { deletedCount } = await accountService.purgeExpiredGuests(100)
        if (deletedCount > 0) {
          app.log.info({ deletedCount, retentionDays: config.guestRetentionDays }, 'Purged expired legacy guest accounts')
        }
      } catch (err) {
        app.log.warn({ err: err instanceof Error ? err.message : String(err) }, 'Expired guest cleanup tick failed')
      } finally {
        await redis.gsReleaseLock(GUEST_CLEANUP_LOCK_KEY, lockToken).catch(() => undefined)
      }
    }
    guestCleanupTimer = setInterval(() => {
      void runGuestCleanupOnce()
    }, GUEST_CLEANUP_INTERVAL_MS)
    guestCleanupTimer.unref()
  }

  // V-AgentReviewer Stage 2 Step 6（收口 High-1）：必须在 preClose（server.close() 之前）主动断开全部
  // hijacked SSE 长连接与共享 Pub/Sub，防止 Fastify 5 onClose 永远等不到在线 SSE 结束而死锁 SIGTERM
  app.addHook('preClose', async () => {
    await agentEventHub.close().catch(() => undefined)
  })

  app.addHook('onClose', async () => {
    if (guestCleanupTimer) clearInterval(guestCleanupTimer)
    metricsService.stop()
    unbindRealtime()
    unbindClock()
    if (agentWorker) await agentWorker.stop().catch(() => undefined)
    await agentEventHub.close().catch(() => undefined)
    await auditEnqueuer.flush().catch(() => undefined)
    if (videoConsumer) await videoConsumer.stop().catch(() => undefined)
    if (ownsS3) await s3.close().catch(() => undefined)
    if (ownsMailer && mailer) mailer.close()
    if (ownsRedis) await redis.quit().catch(() => undefined)
    if (ownsPool) await pool.end().catch(() => undefined)
  })

  return app
}
