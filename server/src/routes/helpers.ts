import type { FastifyReply, FastifyRequest } from 'fastify'
import type { ZodSchema } from 'zod'
import type { DataErrorField } from '@/data/constants'
import { DataError } from '@/data/errors'

import type { ServerConfig } from '../config'
import type { RedisClient } from '../redis/client'
import { recordActiveUser } from '../services/metrics.service'
import {
  assertCsrfToken,
  assertWriteOriginAndHeader,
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
