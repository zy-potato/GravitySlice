import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z, type ZodSchema } from 'zod'
import type { DataErrorField } from '@/data/constants'
import { DataError } from '@/data/errors'

import type { ServerConfig } from '../config'
import type { RedisClient } from '../redis/client'
import {
  ADMIN_TOKEN_HEADER,
  assertCsrfToken,
  assertWriteOriginAndHeader,
  attachSessionCookies,
  clearSessionCookies,
  createSession,
  resolveRequestSession,
  revokeSession,
  type ActiveSession,
} from '../security/session'
import { constantTimeEqualStr } from '../security/crypto'
import type { AccountService } from '../services/account.service'
import type { AdminService } from '../services/admin.service'

const ZOD_ERROR_FIELDS = new Set<string>([
  'slice',
  'note',
  'placeLabel',
  'need',
  'ttl',
  'place',
  'title',
  'text',
  'images',
  'comment',
  'phone',
  'email',
  'code',
  'bio',
  'avatar',
  'sliceId',
  'name',
  'password',
  'oldPassword',
  'inviteCode',
])

function parseBody<T>(schema: ZodSchema<T>, raw: unknown): T {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new DataError('请求内容无效', 'invalid_input')
  }
  const parsed = schema.safeParse(raw)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    const rawField = issue?.path[0]
    const field = typeof rawField === 'string' && ZOD_ERROR_FIELDS.has(rawField) ? (rawField as DataErrorField) : undefined
    throw new DataError('请求内容无效', 'invalid_input', field)
  }
  return parsed.data
}

const updateVisitorNameSchema = z.object({
  visitorId: z.string().optional(),
  name: z.unknown(),
})

const sendAuthCodeSchema = z.object({
  visitorId: z.string().optional(),
  provider: z.unknown().optional(),
  identifier: z.unknown().optional(),
  identityId: z.unknown().optional(),
  account: z.unknown().optional(),
  purpose: z.unknown(),
})

const authenticateWithCodeSchema = z.object({
  provider: z.unknown(),
  identifier: z.unknown(),
  code: z.unknown(),
  ageConfirmed: z.boolean().optional(),
  guestVisitorId: z.string().nullable().optional(),
  mergeGuestData: z.boolean().optional(),
  adminReservedSliceId: z.unknown().optional(),
  inviteCode: z.unknown().optional(),
})

const upgradeGuestSchema = z.object({
  visitorId: z.string().optional(),
  provider: z.unknown(),
  identifier: z.unknown(),
  code: z.unknown(),
  nickname: z.unknown().optional(),
  adminReservedSliceId: z.unknown().optional(),
  inviteCode: z.unknown().optional(),
})

const bindIdentitySchema = z.object({
  visitorId: z.string().optional(),
  provider: z.unknown(),
  identifier: z.unknown(),
  code: z.unknown(),
})

const verifyOldIdentitySchema = z.object({
  visitorId: z.string().optional(),
  identityId: z.unknown(),
  code: z.unknown(),
})

const rebindIdentitySchema = z.object({
  visitorId: z.string().optional(),
  identityId: z.unknown(),
  rebindTicket: z.unknown(),
  newIdentifier: z.unknown(),
  code: z.unknown(),
})

const unbindIdentitySchema = z.object({
  visitorId: z.string().optional(),
  identityId: z.unknown(),
  code: z.unknown(),
})

const updateProfileSchema = z.object({
  visitorId: z.string().optional(),
  name: z.unknown().optional(),
  bio: z.unknown().optional(),
  avatarUrl: z.unknown().optional(),
  avatarSeed: z.unknown().optional(),
  sliceId: z.unknown().optional(),
})

const requestDeletionSchema = z.object({
  visitorId: z.string().optional(),
  identityId: z.unknown(),
  code: z.unknown(),
  reason: z.unknown().optional(),
})

const cancelDeletionSchema = z.object({
  visitorId: z.string().optional(),
})

const setPasswordSchema = z.object({
  visitorId: z.string().optional(),
  identityId: z.unknown(),
  code: z.unknown(),
  password: z.unknown(),
  oldPassword: z.unknown().optional(),
})

const passwordLoginSchema = z.object({
  sliceId: z.unknown(),
  password: z.unknown(),
  guestVisitorId: z.string().nullable().optional(),
  mergeGuestData: z.boolean().optional(),
})

const resetPasswordSchema = z.object({
  account: z.unknown(),
  code: z.unknown(),
  password: z.unknown(),
})

export function registerAuthRoutes(
  app: FastifyInstance,
  deps: {
    accountService: AccountService
    adminService: AdminService
    redis: RedisClient
    config: ServerConfig
    now: () => number
    /** V1.3-5：短信通道是否已创建（SMS_MODE≠off 或测试注入）；与 GS_AUTH_EMAIL_ONLY 共同决定是否对外开放手机号入口 */
    phoneAuthEnabled?: boolean
  },
): void {
  const { accountService, adminService, redis, config, now, phoneAuthEnabled = false } = deps
  const iso = () => new Date(now()).toISOString()

  async function requireAuthSession(
    req: FastifyRequest,
    expectedVisitorId?: string,
    options?: { allowGuest?: boolean },
  ): Promise<ActiveSession> {
    const { session, invalidBearer } = await resolveRequestSession(req, redis)
    if (invalidBearer || !session) {
      throw new DataError('身份校验失败，请重新进入', 'unauthorized')
    }
    if (!options?.allowGuest && !session.isRegistered) {
      throw new DataError('请先登录正式账号', 'auth_required')
    }
    assertCsrfToken(req, session)
    if (expectedVisitorId !== undefined && expectedVisitorId !== session.userId) {
      throw new DataError('身份校验失败，请重新进入', 'unauthorized')
    }
    return session
  }

  async function verifyGuestClaimIfPresent(
    req: FastifyRequest,
    guestVisitorId?: string | null,
  ): Promise<ActiveSession | null> {
    const { session, invalidBearer } = await resolveRequestSession(req, redis)
    if (typeof guestVisitorId === 'string' && guestVisitorId !== '') {
      if (invalidBearer || !session || session.userId !== guestVisitorId) {
        throw new DataError('身份校验失败，请重新进入', 'unauthorized')
      }
      assertCsrfToken(req, session)
    }
    return session
  }

  async function issueSessionForReply(
    req: FastifyRequest,
    reply: FastifyReply,
    userId: string,
    isRegistered: boolean,
  ): Promise<void> {
    await adminService.assertNotBanned(userId)
    const created = await createSession(redis, userId, isRegistered, iso())
    attachSessionCookies(req, reply, config, created.token, created.record.csrfToken)
  }

  // 0. GET /api/config/public（V1.3-1 公开运行配置：仅邮箱登录开关与邀请码开关）
  // V1.3-5 灰度联动：手机号入口 = 未开仅邮箱 && 短信通道已就绪。SMS_MODE=off 时前端不再露出手机号页签，
  // 避免用户填完号码才撞上「通道未开通」。smsSignName 只在真实下发（local_code）时给出：个人账号只能用
  // 阿里云系统赠送签名，短信抬头不是「引力切片」，登录页据此提示用户认准署名；签名本就印在短信里，不属敏感信息。
  const phoneOpen = !config.authEmailOnly && phoneAuthEnabled
  app.get('/api/config/public', async (_req, reply) => {
    reply.header('Cache-Control', 'public, max-age=30')
    return reply.status(200).send({
      authProviders: phoneOpen ? ['phone', 'email'] : ['email'],
      inviteRequired: config.inviteRequired,
      ...(phoneOpen && config.smsMode === 'local_code' && config.aliSmsSignName
        ? { smsSignName: config.aliSmsSignName }
        : {}),
    })
  })

  // 1. POST /api/visitors/ensure（V1.4-5 正式退役：不再新建游客行或签发游客会话，同步关闭 code-v1.3-6b-register M-4）
  app.post('/api/visitors/ensure', async () => {
    throw new DataError('游客访问已关闭，请登录或注册正式账号', 'auth_required')
  })

  // 2. GET /api/visitors/:id（V1.4-5 收口为正式账号会话只读，防止未登录按 UUID 枚举用户）
  app.get('/api/visitors/:id', async (req, reply) => {
    const { id } = req.params as { id: string }
    const { session, invalidBearer } = await resolveRequestSession(req, redis)
    if (invalidBearer || !session) {
      throw new DataError('身份校验失败，请重新进入', 'unauthorized')
    }
    if (!session.isRegistered) {
      throw new DataError('请先登录正式账号', 'auth_required')
    }
    reply.header('X-GS-CSRF-Token', session.csrfToken)
    const visitor = await accountService.getVisitor(id)
    if (!visitor) {
      return reply.status(404).send({ error: { code: 'not_found', reason: '访客不存在' } })
    }
    return reply.status(200).send(visitor)
  })

  // 3. PATCH /api/visitors/me
  app.patch('/api/visitors/me', async (req, reply) => {
    assertWriteOriginAndHeader(req, config)
    const body = parseBody(updateVisitorNameSchema, req.body)
    const session = await requireAuthSession(req, body.visitorId)
    const updated = await accountService.updateVisitorName(session.userId, body.name as string)
    reply.header('X-GS-CSRF-Token', session.csrfToken)
    return reply.status(200).send(updated)
  })

  // 4. GET /api/account/me
  app.get('/api/account/me', async (req, reply) => {
    const query = req.query as { visitorId?: string }
    const queryVisitorId = typeof query.visitorId === 'string' && query.visitorId ? query.visitorId : undefined
    const { session, invalidBearer } = await resolveRequestSession(req, redis)
    if (invalidBearer) {
      throw new DataError('身份校验失败，请重新进入', 'unauthorized')
    }
    if (!session) {
      if (!queryVisitorId) {
        throw new DataError('身份校验失败，请重新进入', 'unauthorized')
      }
      if (req.cookies?.gs_session) {
        clearSessionCookies(req, reply, config)
      }
      return reply.status(200).send(null)
    }
    if (queryVisitorId && queryVisitorId !== session.userId) {
      reply.header('X-GS-CSRF-Token', session.csrfToken)
      return reply.status(200).send(null)
    }
    const account = await accountService.getAccount(session.userId)
    if (!account) {
      await revokeSession(redis, session.tokenHash, session.userId)
      clearSessionCookies(req, reply, config)
      return reply.status(200).send(null)
    }
    reply.header('X-GS-CSRF-Token', session.csrfToken)
    return reply.status(200).send(account)
  })

  // 5. POST /api/auth/codes
  app.post('/api/auth/codes', async (req, reply) => {
    assertWriteOriginAndHeader(req, config)
    const body = parseBody(sendAuthCodeSchema, req.body)
    const purpose = body.purpose

    let authenticatedVisitorId: string | null = null
    if (purpose !== 'login_or_register' && purpose !== 'reset_password') {
      const { session, invalidBearer } = await resolveRequestSession(req, redis)
      if (invalidBearer || !session) {
        const msg =
          purpose === 'upgrade' || purpose === 'bind' || purpose === 'rebind_bind_new'
            ? '请先登录后再操作'
            : '身份校验失败，请重新进入'
        throw new DataError(msg, 'unauthorized')
      }
      // V1.4-5：除存量游客 D2 升级（purpose === 'upgrade'）外，其余账号变更发码均要求正式账号会话
      if (purpose !== 'upgrade' && !session.isRegistered) {
        throw new DataError('请先登录正式账号', 'auth_required')
      }
      assertCsrfToken(req, session)
      authenticatedVisitorId = session.userId
    }

    const res = await accountService.sendAuthCode(body as never, authenticatedVisitorId, req.ip)
    return reply.status(200).send(res)
  })

  // 6. POST /api/auth/login-code
  app.post('/api/auth/login-code', async (req, reply) => {
    assertWriteOriginAndHeader(req, config)
    const body = parseBody(authenticateWithCodeSchema, req.body)
    const session = await verifyGuestClaimIfPresent(req, body.guestVisitorId)
    const result = await accountService.authenticateWithCode(body as never, req.ip)
    if (session) {
      await revokeSession(redis, session.tokenHash, session.userId, { deferKickMs: 800 })
    }
    await issueSessionForReply(req, reply, result.account.id, true)
    return reply.status(200).send(result)
  })

  // 7. POST /api/auth/upgrade（V1.4-5 D2 过渡保留：仅允许存量游客会话原地转正）
  app.post('/api/auth/upgrade', async (req, reply) => {
    assertWriteOriginAndHeader(req, config)
    const body = parseBody(upgradeGuestSchema, req.body)
    const session = await requireAuthSession(req, body.visitorId, { allowGuest: true })
    const account = await accountService.upgradeGuestAccount(session.userId, body as never, req.ip)
    await revokeSession(redis, session.tokenHash, session.userId, { deferKickMs: 800 })
    await issueSessionForReply(req, reply, account.id, true)
    return reply.status(200).send(account)
  })

  // 8. POST /api/auth/identities/bind
  app.post('/api/auth/identities/bind', async (req, reply) => {
    assertWriteOriginAndHeader(req, config)
    const body = parseBody(bindIdentitySchema, req.body)
    const session = await requireAuthSession(req, body.visitorId)
    const account = await accountService.bindIdentity(session.userId, body as never)
    reply.header('X-GS-CSRF-Token', session.csrfToken)
    return reply.status(200).send(account)
  })

  // 9. POST /api/auth/identities/rebind/verify
  app.post('/api/auth/identities/rebind/verify', async (req, reply) => {
    assertWriteOriginAndHeader(req, config)
    const body = parseBody(verifyOldIdentitySchema, req.body)
    const session = await requireAuthSession(req, body.visitorId)
    const result = await accountService.verifyOldIdentityForRebind(session.userId, body as never)
    reply.header('X-GS-CSRF-Token', session.csrfToken)
    return reply.status(200).send(result)
  })

  // 10. POST /api/auth/identities/rebind/confirm
  app.post('/api/auth/identities/rebind/confirm', async (req, reply) => {
    assertWriteOriginAndHeader(req, config)
    const body = parseBody(rebindIdentitySchema, req.body)
    const session = await requireAuthSession(req, body.visitorId)
    const account = await accountService.rebindIdentity(session.userId, body as never)
    reply.header('X-GS-CSRF-Token', session.csrfToken)
    return reply.status(200).send(account)
  })

  // 11. POST /api/auth/identities/unbind
  app.post('/api/auth/identities/unbind', async (req, reply) => {
    assertWriteOriginAndHeader(req, config)
    const body = parseBody(unbindIdentitySchema, req.body)
    const session = await requireAuthSession(req, body.visitorId)
    const account = await accountService.unbindIdentity(session.userId, body as never)
    reply.header('X-GS-CSRF-Token', session.csrfToken)
    return reply.status(200).send(account)
  })

  // 12. PATCH /api/account/profile
  app.patch('/api/account/profile', async (req, reply) => {
    assertWriteOriginAndHeader(req, config)
    const body = parseBody(updateProfileSchema, req.body)
    const session = await requireAuthSession(req, body.visitorId)
    const { visitorId: _ignored, ...patch } = body
    const account = await accountService.updateProfile(session.userId, patch as never)
    reply.header('X-GS-CSRF-Token', session.csrfToken)
    return reply.status(200).send(account)
  })

  // 13. GET /api/slice-id/check（V1.4-5 收口：仅允许管理员 Token 或已登录正式账号查询，防未登录枚举引力号）
  app.get('/api/slice-id/check', async (req, reply) => {
    const rawAdminToken = req.headers[ADMIN_TOKEN_HEADER]
    const isAdmin =
      Boolean(config.adminToken) &&
      typeof rawAdminToken === 'string' &&
      constantTimeEqualStr(rawAdminToken, config.adminToken)
    if (!isAdmin) {
      const { session, invalidBearer } = await resolveRequestSession(req, redis)
      if (invalidBearer || !session) {
        throw new DataError('身份校验失败，请重新进入', 'unauthorized')
      }
      if (!session.isRegistered) {
        throw new DataError('请先登录正式账号', 'auth_required')
      }
      reply.header('X-GS-CSRF-Token', session.csrfToken)
    }
    const query = req.query as { sliceId?: string }
    const result = await accountService.checkSliceIdAvailability(query.sliceId ?? '')
    return reply.status(200).send(result)
  })

  // 15. POST /api/account/deletion/request
  app.post('/api/account/deletion/request', async (req, reply) => {
    assertWriteOriginAndHeader(req, config)
    const body = parseBody(requestDeletionSchema, req.body)
    const session = await requireAuthSession(req, body.visitorId)
    const account = await accountService.requestAccountDeletion(session.userId, body as never)
    reply.header('X-GS-CSRF-Token', session.csrfToken)
    return reply.status(200).send(account)
  })

  // 16. POST /api/account/deletion/cancel
  app.post('/api/account/deletion/cancel', async (req, reply) => {
    assertWriteOriginAndHeader(req, config)
    const body = parseBody(cancelDeletionSchema, req.body ?? {})
    const session = await requireAuthSession(req, body.visitorId)
    const account = await accountService.cancelAccountDeletion(session.userId)
    reply.header('X-GS-CSRF-Token', session.csrfToken)
    return reply.status(200).send(account)
  })

  // 17. POST /api/auth/password/set
  app.post('/api/auth/password/set', async (req, reply) => {
    assertWriteOriginAndHeader(req, config)
    const body = parseBody(setPasswordSchema, req.body)
    const session = await requireAuthSession(req, body.visitorId)
    const account = await accountService.setPassword(session.userId, body as never, session.tokenHash)
    reply.header('X-GS-CSRF-Token', session.csrfToken)
    return reply.status(200).send(account)
  })

  // 18. POST /api/auth/password/login（V1.3-3：引力号 + 密码一步直登）
  app.post('/api/auth/password/login', async (req, reply) => {
    assertWriteOriginAndHeader(req, config)
    const body = parseBody(passwordLoginSchema, req.body)
    const session = await verifyGuestClaimIfPresent(req, body.guestVisitorId)
    const result = await accountService.loginWithPassword(body as never, req.ip)
    if (session) {
      await revokeSession(redis, session.tokenHash, session.userId, { deferKickMs: 800 })
    }
    await issueSessionForReply(req, reply, result.account.id, true)
    return reply.status(200).send(result)
  })

  // 19. POST /api/auth/password/reset（V1.3-3：忘记密码重置，踢出全部旧会话）
  app.post('/api/auth/password/reset', async (req, reply) => {
    assertWriteOriginAndHeader(req, config)
    const body = parseBody(resetPasswordSchema, req.body)
    await accountService.resetPassword(body as never, req.ip)
    return reply.status(204).send()
  })

  // 20. POST /api/auth/logout
  app.post('/api/auth/logout', async (req, reply) => {
    assertWriteOriginAndHeader(req, config)
    const { session } = await resolveRequestSession(req, redis)
    if (session) {
      assertCsrfToken(req, session)
      await revokeSession(redis, session.tokenHash, session.userId)
    }
    clearSessionCookies(req, reply, config)
    return reply.status(204).send()
  })
}
