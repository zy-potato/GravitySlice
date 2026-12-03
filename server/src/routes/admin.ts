/**
 * V1.2-7 管理后台与无会话申诉路由（docs/data/v1.2-7-admin.md §4）。
 */
import crypto from 'node:crypto'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { DataError } from '@/data/errors'

import type { ServerConfig } from '../config'
import type { ModerationService } from '../moderation'
import type { RedisClient } from '../redis/client'
import { hmacSha256Hex } from '../security/crypto'
import { assertWriteOriginAndHeader, requireAdminToken } from '../security/session'
import type { AccountService } from '../services/account.service'
import type { AdminService } from '../services/admin.service'
import type { CollectionsService } from '../services/collections.service'
import type { FunnelService } from '../services/funnel.service'
import type { MetricsService } from '../services/metrics.service'
import type { OpsService } from '../services/ops.service'
import { parseBody } from './helpers'

const ADMIN_FAIL_WINDOW_MS = 60_000
const ADMIN_FAIL_LIMIT = 10

const resolveReportSchema = z.object({
  decision: z.enum(['dismiss', 'remove', 'penalty']),
  penalty: z
    .object({
      kind: z.enum(['mute', 'ban']),
      level: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
      reason: z.string(),
    })
    .optional(),
  note: z.string().optional(),
})

const createPenaltySchema = z.object({
  userId: z.string(),
  kind: z.enum(['mute', 'ban']),
  level: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
  reason: z.string(),
  sourceReportId: z.string().optional(),
  note: z.string().optional(),
})

const liftPenaltySchema = z.object({
  note: z.string(),
})

const decideAppealSchema = z.object({
  decision: z.enum(['approve', 'reject']),
  note: z.string().optional(),
})

const adminAssignSliceIdSchema = z.object({
  targetVisitorId: z.unknown(),
  sliceId: z.unknown(),
})

const publicAppealSchema = z.object({
  sliceId: z.string(),
  reason: z.string(),
})

const profileResetSchema = z.object({
  resetNickname: z.boolean().optional(),
  resetBio: z.boolean().optional(),
  resetAvatar: z.boolean().optional(),
  reason: z.string(),
})

const createAnnouncementSchema = z.object({
  title: z.string(),
  body: z.string(),
  startsAt: z.string().optional(),
  endsAt: z.string().nullable().optional(),
})

const updateAnnouncementSchema = z.object({
  title: z.string().optional(),
  body: z.string().optional(),
  startsAt: z.string().optional(),
  endsAt: z.string().nullable().optional(),
  active: z.boolean().optional(),
})

const createInvitesSchema = z.object({
  code: z.string().optional(),
  count: z.number().int().optional(),
  maxUses: z.number().int().optional(),
  label: z.string().optional(),
  expiresInDays: z.number().int().nullable().optional(),
})

export function registerAdminRoutes(
  app: FastifyInstance,
  deps: {
    adminService: AdminService
    accountService: AccountService
    moderationService: ModerationService
    funnelService: FunnelService
    metricsService: MetricsService
    collectionsService: CollectionsService
    opsService: OpsService
    redis: RedisClient
    config: ServerConfig
    now: () => number
  },
): void {
  const { adminService, accountService, redis, config, now } = deps

  /**
   * 管理员鉴权 + IP 失败滑窗防猜口令（10 次 / 60s → 429）。
   * IP 取自受 trustProxy 保护的 req.ip，键名经 HMAC(authPepper) 脱敏不存明文 IP。
   */
  async function requireAdmin(req: FastifyRequest): Promise<void> {
    const nowMs = now()
    const ipHash = hmacSha256Hex(config.authPepper, `admin-fail:${req.ip || 'unknown'}`)
    const failKey = `gs:rl:admin_fail:${ipHash}`

    const currentFails = await redis.gsSlidingWindow(
      failKey,
      String(nowMs),
      String(ADMIN_FAIL_WINDOW_MS),
      String(ADMIN_FAIL_LIMIT),
      'check',
      '',
    )
    if (currentFails >= ADMIN_FAIL_LIMIT) {
      throw new DataError('试得太频繁，请稍后再试', 'rate_limited')
    }

    try {
      requireAdminToken(req, config)
    } catch (err) {
      const afterFails = await redis.gsSlidingWindow(
        failKey,
        String(nowMs),
        String(ADMIN_FAIL_WINDOW_MS),
        String(ADMIN_FAIL_LIMIT),
        'record',
        `${nowMs}:${crypto.randomUUID()}`,
      )
      if (afterFails >= ADMIN_FAIL_LIMIT) {
        throw new DataError('试得太频繁，请稍后再试', 'rate_limited')
      }
      throw err
    }
  }

  // 1. GET /api/admin/stats
  app.get('/api/admin/stats', async (req, reply) => {
    await requireAdmin(req)
    const stats = await adminService.getStats()
    reply.header('Cache-Control', 'no-store')
    return reply.status(200).send(stats)
  })

  // 2. GET /api/admin/reports
  app.get('/api/admin/reports', async (req, reply) => {
    await requireAdmin(req)
    const query = req.query as { targetType?: string; cursor?: string; limit?: string }
    const data = await adminService.listReports({
      targetType: query.targetType,
      cursor: query.cursor,
      limit: query.limit,
    })
    reply.header('Cache-Control', 'no-store')
    return reply.status(200).send(data)
  })

  // 3. GET /api/admin/reports/:targetType/:targetId
  app.get('/api/admin/reports/:targetType/:targetId', async (req, reply) => {
    await requireAdmin(req)
    const { targetType, targetId } = req.params as { targetType: string; targetId: string }
    const detail = await adminService.getReportDetail(targetType, targetId)
    reply.header('Cache-Control', 'no-store')
    return reply.status(200).send(detail)
  })

  // 4. GET /api/admin/media/:source/:id（仅允许读取被现存举报引用的媒体）
  app.get('/api/admin/media/:source/:id', async (req, reply) => {
    await requireAdmin(req)
    const { source, id } = req.params as { source: string; id: string }
    const query = req.query as { variant?: string }
    const rangeHeader = typeof req.headers.range === 'string' ? req.headers.range : undefined
    const media = await adminService.getReportedMedia(source, id, {
      variant: query.variant,
      rangeHeader,
    })
    reply.header('Cache-Control', 'no-store')
    reply.header('X-Content-Type-Options', 'nosniff')
    if (media.kind === 'buffer') {
      reply.header('Content-Type', media.contentType)
      return reply.status(200).send(media.buffer)
    }
    reply.header('Content-Type', media.contentType)
    reply.header('Accept-Ranges', 'bytes')
    if (media.contentLength !== undefined) reply.header('Content-Length', String(media.contentLength))
    if (media.contentRange) reply.header('Content-Range', media.contentRange)
    return reply.status(media.statusCode).send(media.stream)
  })

  // 5. POST /api/admin/reports/:targetType/:targetId/resolve
  app.post('/api/admin/reports/:targetType/:targetId/resolve', async (req, reply) => {
    assertWriteOriginAndHeader(req, config)
    await requireAdmin(req)
    const { targetType, targetId } = req.params as { targetType: string; targetId: string }
    const body = parseBody(resolveReportSchema, req.body)
    const result = await adminService.resolveReport(targetType, targetId, body)
    return reply.status(200).send(result)
  })

  // 6. GET /api/admin/users/:id（支持 UUID 或引力号）
  app.get('/api/admin/users/:id', async (req, reply) => {
    await requireAdmin(req)
    const { id } = req.params as { id: string }
    const detail = await adminService.getUserDetail(id)
    reply.header('Cache-Control', 'no-store')
    return reply.status(200).send(detail)
  })

  // 7. POST /api/admin/users/:id/logout（强制下线：吊销全部会话 + 踢线，不建处罚）
  app.post('/api/admin/users/:id/logout', async (req, reply) => {
    assertWriteOriginAndHeader(req, config)
    await requireAdmin(req)
    const { id } = req.params as { id: string }
    const result = await adminService.forceLogoutUser(id)
    return reply.status(200).send(result)
  })

  // 8. GET /api/admin/penalties
  app.get('/api/admin/penalties', async (req, reply) => {
    await requireAdmin(req)
    const query = req.query as { userId?: string; status?: string; cursor?: string; limit?: string }
    const data = await adminService.listPenalties({
      userId: query.userId,
      status: query.status,
      cursor: query.cursor,
      limit: query.limit,
    })
    reply.header('Cache-Control', 'no-store')
    return reply.status(200).send(data)
  })

  // 9. POST /api/admin/penalties
  app.post('/api/admin/penalties', async (req, reply) => {
    assertWriteOriginAndHeader(req, config)
    await requireAdmin(req)
    const body = parseBody(createPenaltySchema, req.body)
    const created = await adminService.createPenalty(body)
    return reply.status(200).send(created)
  })

  // 10. POST /api/admin/penalties/:id/lift
  app.post('/api/admin/penalties/:id/lift', async (req, reply) => {
    assertWriteOriginAndHeader(req, config)
    await requireAdmin(req)
    const { id } = req.params as { id: string }
    const body = parseBody(liftPenaltySchema, req.body)
    const lifted = await adminService.liftPenalty(id, body)
    return reply.status(200).send(lifted)
  })

  // 11. GET /api/admin/appeals
  app.get('/api/admin/appeals', async (req, reply) => {
    await requireAdmin(req)
    const query = req.query as { status?: string; cursor?: string; limit?: string }
    const data = await adminService.listAppeals({
      status: query.status,
      cursor: query.cursor,
      limit: query.limit,
    })
    reply.header('Cache-Control', 'no-store')
    return reply.status(200).send(data)
  })

  // 12. POST /api/admin/appeals/:id/decide
  app.post('/api/admin/appeals/:id/decide', async (req, reply) => {
    assertWriteOriginAndHeader(req, config)
    await requireAdmin(req)
    const { id } = req.params as { id: string }
    const body = parseBody(decideAppealSchema, req.body)
    const result = await adminService.decideAppeal(id, body)
    return reply.status(200).send(result)
  })

  // 13. POST /api/admin/slice-id（由 routes/auth.ts 迁入，路径与契约不变，统一受管理员失败限流保护）
  app.post('/api/admin/slice-id', async (req, reply) => {
    assertWriteOriginAndHeader(req, config)
    await requireAdmin(req)
    const body = parseBody(adminAssignSliceIdSchema, req.body)
    const account = await accountService.adminAssignSliceId(body as never, 'http')
    return reply.status(200).send(account)
  })

  // 14. POST /api/appeals（用户端公开无会话申诉，恒 202 { ok: true }，防账号与封禁状态枚举）
  app.post('/api/appeals', async (req, reply) => {
    assertWriteOriginAndHeader(req, config)
    const body = parseBody(publicAppealSchema, req.body)
    const result = await adminService.submitPublicAppeal(body, req.ip)
    return reply.status(202).send(result)
  })

  // 15. GET /api/announcements/active（V1.3-1 零扇出公开公告横幅）
  app.get('/api/announcements/active', async (_req, reply) => {
    const announcement = await adminService.getActiveAnnouncement()
    reply.header('Cache-Control', 'public, max-age=30')
    return reply.status(200).send({ announcement })
  })

  // 16. POST /api/admin/users/:id/profile-reset（V1.3-1 违规资料重置）
  app.post('/api/admin/users/:id/profile-reset', async (req, reply) => {
    assertWriteOriginAndHeader(req, config)
    await requireAdmin(req)
    const { id } = req.params as { id: string }
    const body = parseBody(profileResetSchema, req.body)
    const result = await adminService.profileResetUser(id, body)
    return reply.status(200).send(result)
  })

  // 17. GET / POST / PATCH /api/admin/announcements（V1.3-1 公告管理）
  app.get('/api/admin/announcements', async (req, reply) => {
    await requireAdmin(req)
    const result = await adminService.listAnnouncements()
    reply.header('Cache-Control', 'no-store')
    return reply.status(200).send(result)
  })

  app.post('/api/admin/announcements', async (req, reply) => {
    assertWriteOriginAndHeader(req, config)
    await requireAdmin(req)
    const body = parseBody(createAnnouncementSchema, req.body)
    const created = await adminService.createAnnouncement(body)
    return reply.status(201).send(created)
  })

  app.patch('/api/admin/announcements/:id', async (req, reply) => {
    assertWriteOriginAndHeader(req, config)
    await requireAdmin(req)
    const { id } = req.params as { id: string }
    const body = parseBody(updateAnnouncementSchema, req.body)
    const updated = await adminService.updateAnnouncement(id, body)
    return reply.status(200).send(updated)
  })

  // 18. GET / POST /api/admin/invites & POST /api/admin/invites/:code/disable（V1.3-1 内测邀请码管理）
  app.get('/api/admin/invites', async (req, reply) => {
    await requireAdmin(req)
    const result = await adminService.listInvites()
    reply.header('Cache-Control', 'no-store')
    return reply.status(200).send(result)
  })

  app.post('/api/admin/invites', async (req, reply) => {
    assertWriteOriginAndHeader(req, config)
    await requireAdmin(req)
    const body = parseBody(createInvitesSchema, req.body ?? {})
    const created = await adminService.createInvites(body)
    return reply.status(201).send(created)
  })

  app.post('/api/admin/invites/:code/disable', async (req, reply) => {
    assertWriteOriginAndHeader(req, config)
    await requireAdmin(req)
    const { code } = req.params as { code: string }
    const updated = await adminService.disableInvite(code)
    return reply.status(200).send(updated)
  })

  // 19. V1.3-2 机审复审队列（GET / POST decide）
  app.get('/api/admin/moderation/tasks', async (req, reply) => {
    await requireAdmin(req)
    const query = req.query as { status?: string; limit?: string }
    const result = await deps.moderationService.listTasks({
      status: query.status,
      limit: query.limit ? Number(query.limit) : undefined,
    })
    reply.header('Cache-Control', 'no-store')
    return reply.status(200).send(result)
  })

  app.post('/api/admin/moderation/tasks/:id/decide', async (req, reply) => {
    assertWriteOriginAndHeader(req, config)
    await requireAdmin(req)
    const { id } = req.params as { id: string }
    const body = parseBody(decideAppealSchema, req.body)
    const result = await deps.moderationService.decideTask(id, body)
    return reply.status(200).send(result)
  })

  // 20. V1.3-2 运维健康快照 & R4 脱敏推荐漏斗
  app.get('/api/admin/ops/health', async (req, reply) => {
    await requireAdmin(req)
    const snapshot = await deps.opsService.getHealthSnapshot()
    reply.header('Cache-Control', 'no-store')
    return reply.status(200).send(snapshot)
  })

  app.get('/api/admin/funnel', async (req, reply) => {
    await requireAdmin(req)
    const query = req.query as { days?: string }
    const summary = await deps.funnelService.getSummary(query.days ? Number(query.days) : 7)
    reply.header('Cache-Control', 'no-store')
    return reply.status(200).send(summary)
  })

  // 22. V1.3-4 数据总览大屏（契约 §5.3）与引力精选加精（契约 §2.2）
  app.get('/api/admin/metrics/overview', async (req, reply) => {
    await requireAdmin(req)
    const query = req.query as { range?: string }
    const overview = await deps.metricsService.getOverview(query.range ?? '7d')
    reply.header('Cache-Control', 'no-store')
    return reply.status(200).send(overview)
  })

  const featureSchema = z.object({ featured: z.boolean() })
  app.put('/api/admin/posts/:id/featured', async (req, reply) => {
    assertWriteOriginAndHeader(req, config)
    await requireAdmin(req)
    const { id } = req.params as { id: string }
    const body = parseBody(featureSchema, req.body)
    const result = await deps.metricsService.setPostFeatured(id, body.featured)
    return reply.status(200).send(result)
  })

  // 21. V1.3-2 P7 广场官方精选专题管理
  const createCollectionSchema = z.object({
    slug: z.string(),
    title: z.string(),
    subtitle: z.string().optional(),
    coverUrl: z.string().nullable().optional(),
    sortOrder: z.number().int().optional(),
    active: z.boolean().optional(),
  })
  const updateCollectionSchema = z.object({
    title: z.string().optional(),
    subtitle: z.string().optional(),
    coverUrl: z.string().nullable().optional(),
    sortOrder: z.number().int().optional(),
    active: z.boolean().optional(),
  })
  const setCollectionPostsSchema = z.object({
    postIds: z.array(z.string()),
  })

  app.get('/api/admin/collections', async (req, reply) => {
    await requireAdmin(req)
    const items = await deps.collectionsService.listAllAdminCollections()
    reply.header('Cache-Control', 'no-store')
    return reply.status(200).send({ items })
  })

  app.post('/api/admin/collections', async (req, reply) => {
    assertWriteOriginAndHeader(req, config)
    await requireAdmin(req)
    const body = parseBody(createCollectionSchema, req.body)
    const created = await deps.collectionsService.createCollection(body)
    return reply.status(201).send(created)
  })

  app.patch('/api/admin/collections/:id', async (req, reply) => {
    assertWriteOriginAndHeader(req, config)
    await requireAdmin(req)
    const { id } = req.params as { id: string }
    const body = parseBody(updateCollectionSchema, req.body)
    const updated = await deps.collectionsService.updateCollection(id, body)
    return reply.status(200).send(updated)
  })

  app.put('/api/admin/collections/:id/posts', async (req, reply) => {
    assertWriteOriginAndHeader(req, config)
    await requireAdmin(req)
    const { id } = req.params as { id: string }
    const body = parseBody(setCollectionPostsSchema, req.body)
    const result = await deps.collectionsService.setCollectionPosts(id, body.postIds)
    return reply.status(200).send(result)
  })

  app.delete('/api/admin/collections/:id', async (req, reply) => {
    assertWriteOriginAndHeader(req, config)
    await requireAdmin(req)
    const { id } = req.params as { id: string }
    await deps.collectionsService.deleteCollection(id)
    return reply.status(204).send()
  })
}
