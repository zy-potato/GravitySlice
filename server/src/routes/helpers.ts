import crypto from 'node:crypto'
import type { FastifyReply, FastifyRequest } from 'fastify'
import type { ZodSchema } from 'zod'
import type { DataErrorField } from '@/data/constants'
import { DataError } from '@/data/errors'

import type { ServerConfig } from '../config'
import type { RedisClient } from '../redis/client'
import { hmacSha256Hex } from '../security/crypto'
import { recordActiveUser } from '../services/metrics.service'
import {
  assertCsrfToken,
  assertWriteOriginAndHeader,
  requireAdminToken,
  resolveRequestSession,
  type ActiveSession,
} from '../security/session'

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
  'reason',
  'userId',
  'decision',
  'kind',
  'level',
])

export function parseBody<T>(schema: ZodSchema<T>, raw: unknown): T {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new DataError('请求内容无效', 'invalid_input')
  }
  const parsed = schema.safeParse(raw)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    const rawField = issue?.path[0]
    const field =
      typeof rawField === 'string' && ZOD_ERROR_FIELDS.has(rawField)
        ? (rawField as DataErrorField)
        : undefined
    throw new DataError('请求内容无效', 'invalid_input', field)
  }
  return parsed.data
}

export interface RouteAuthDeps {
  redis: RedisClient
  config: ServerConfig
}

export async function requireReadSession(
  req: FastifyRequest,
  reply: FastifyReply,
  deps: RouteAuthDeps,
  expectedVisitorId?: string,
): Promise<ActiveSession> {
  const { session, invalidBearer } = await resolveRequestSession(req, deps.redis)
  if (invalidBearer || !session) {
    throw new DataError('身份校验失败，请重新进入', 'unauthorized')
  }
  // V1.4-5：取消游客访问，所有业务读接口统一要求正式账号会话（存量游客仅可走 GET /api/account/me 与登录并入接口）
  if (!session.isRegistered) {
    throw new DataError('请先登录正式账号', 'auth_required')
  }
  if (expectedVisitorId !== undefined && expectedVisitorId !== '' && expectedVisitorId !== session.userId) {
    throw new DataError('身份校验失败，请重新进入', 'unauthorized')
  }
  reply.header('X-GS-CSRF-Token', session.csrfToken)
  // V1.3-4 大屏日活：已鉴权请求打点 HyperLogLog（HMAC 后入集合，fire-and-forget）
  recordActiveUser(deps.redis, deps.config.authPepper, session.userId, session.isRegistered, Date.now())
  return session
}

export async function requireWriteSession(
  req: FastifyRequest,
  reply: FastifyReply,
  deps: RouteAuthDeps,
  expectedVisitorId?: string,
): Promise<ActiveSession> {
  assertWriteOriginAndHeader(req, deps.config)
  const { session, invalidBearer } = await resolveRequestSession(req, deps.redis)
  if (invalidBearer || !session) {
    throw new DataError('身份校验失败，请重新进入', 'unauthorized')
  }
  // V1.4-5：取消游客访问，所有业务写接口与实时票据统一要求正式账号会话
  if (!session.isRegistered) {
    throw new DataError('请先登录正式账号', 'auth_required')
  }
  assertCsrfToken(req, session)
  if (expectedVisitorId !== undefined && expectedVisitorId !== '' && expectedVisitorId !== session.userId) {
    throw new DataError('身份校验失败，请重新进入', 'unauthorized')
  }
  reply.header('X-GS-CSRF-Token', session.csrfToken)
  recordActiveUser(deps.redis, deps.config.authPepper, session.userId, session.isRegistered, Date.now())
  return session
}

const ADMIN_FAIL_WINDOW_MS = 60_000
const ADMIN_FAIL_LIMIT = 10

/**
 * 复用管理后台鉴权 + IP 失败滑窗防猜口令（10 次 / 60s → 429）。
 * 底层调用 `requireAdminToken`（SHA-256 + `crypto.timingSafeEqual` 常量时间比对 `X-GS-Admin-Token` 头，
 * 绝不读取 URL query）；IP 取自受 `trustProxy` 保护的 `req.ip`，键名经 HMAC(authPepper) 脱敏。
 */
export function createAdminGuard(deps: {
  redis: RedisClient
  config: ServerConfig
  now: () => number
}): (req: FastifyRequest) => Promise<void> {
  const { redis, config, now } = deps
  return async function requireAdmin(req: FastifyRequest): Promise<void> {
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
}
