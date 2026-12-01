import type { FastifyReply, FastifyRequest } from 'fastify'
import { DataError } from '@/data/errors'

import type { ServerConfig } from '../config'
import { publishRealtimeKick } from '../realtime/publisher'
import type { RedisClient } from '../redis/client'
import { constantTimeEqualStr, generateOpaqueToken, sha256HexNode } from './crypto'

export const SESSION_COOKIE_NAME = 'gs_session'
export const CSRF_COOKIE_NAME = 'gs_csrf'
export const CSRF_HEADER_NAME = 'x-gs-csrf-token'
export const REQUESTED_WITH_HEADER = 'x-gs-requested-with'
export const ADMIN_TOKEN_HEADER = 'x-gs-admin-token'
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000
export const SESSION_TTL_SECONDS = Math.floor(SESSION_TTL_MS / 1000)

export interface SessionRecord {
  userId: string
  csrfToken: string
  isRegistered: boolean
  createdAt: string
}

export interface ActiveSession extends SessionRecord {
  tokenHash: string
  via: 'cookie' | 'bearer'
}

// Redis 不透明 Session 键设计：
// 1. 选不透明 Session 而非无状态 JWT，确保封禁、改密、注销与互踢时毫秒级全局失效；
// 2. Redis 键仅使用 sha256(token) 作为摘要后缀，避免 Redis 快照泄露时被直接重放明文令牌；
// 3. 维护 gs:user_sess:<userId> 反向 Set 索引，支撑改密/注销时按用户 O(M) 批量吊销全端会话。
const sessionKey = (tokenHash: string): string => `gs:sess:${tokenHash}`
const userSessionsKey = (userId: string): string => `gs:user_sess:${userId}`

/** 签发不透明会话：MULTI 流水线原子写入会话主体与用户反向索引 Set 并统一 TTL */
export async function createSession(
  redis: RedisClient,
  userId: string,
  isRegistered: boolean,
  nowIso: string,
): Promise<{ token: string; tokenHash: string; record: SessionRecord }> {
  const token = generateOpaqueToken()
  const tokenHash = sha256HexNode(token)
  const record: SessionRecord = {
    userId,
    csrfToken: generateOpaqueToken(),
    isRegistered,
    createdAt: nowIso,
  }
  await redis
    .multi()
    .set(sessionKey(tokenHash), JSON.stringify(record), 'PX', SESSION_TTL_MS)
    .sadd(userSessionsKey(userId), tokenHash)
    .pexpire(userSessionsKey(userId), SESSION_TTL_MS)
    .exec()
  return { token, tokenHash, record }
}

export async function getSessionByToken(redis: RedisClient, token: string): Promise<SessionRecord & { tokenHash: string } | null> {
  if (!token) return null
  const tokenHash = sha256HexNode(token)
  const raw = await redis.get(sessionKey(tokenHash))
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as Partial<SessionRecord>
    if (
      typeof parsed.userId !== 'string' ||
      typeof parsed.csrfToken !== 'string' ||
      typeof parsed.isRegistered !== 'boolean' ||
      typeof parsed.createdAt !== 'string'
    ) {
      return null
    }
    return {
      tokenHash,
      userId: parsed.userId,
      csrfToken: parsed.csrfToken,
      isRegistered: parsed.isRegistered,
      createdAt: parsed.createdAt,
    }
  } catch {
    return null
  }
}

export async function revokeSession(
  redis: RedisClient,
  tokenHash: string,
  userId?: string,
  options?: { deferKickMs?: number },
): Promise<void> {
  const tx = redis.multi().del(sessionKey(tokenHash))
  if (userId) tx.srem(userSessionsKey(userId), tokenHash)
  await tx.exec()
  // V1.2-5：会话已删除后通知实时网关以 4001 关闭该会话的长连接（只发 sha256 摘要，不发明文令牌）；
  // 会话轮换（游客转正/登录）时，Redis 会话立即删除，但踢线延迟数百毫秒待 Set-Cookie 响应先抵达浏览器，避免 WS 4001 抢跑触发旧 Cookie 401 轮询
  const deferMs = options?.deferKickMs ?? 0
  if (deferMs > 0) {
    setTimeout(() => publishRealtimeKick(redis, { sessionHash: tokenHash }), deferMs).unref()
  } else {
    publishRealtimeKick(redis, { sessionHash: tokenHash })
  }
}

export async function revokeUserSessions(
  redis: RedisClient,
  userId: string,
  exceptTokenHash?: string,
): Promise<number> {
  const hashes = await redis.smembers(userSessionsKey(userId))
  const revoked: string[] = []
  if (hashes.length > 0) {
    const tx = redis.multi()
    for (const hash of hashes) {
      if (exceptTokenHash && hash === exceptTokenHash) continue
      tx.del(sessionKey(hash))
      tx.srem(userSessionsKey(userId), hash)
      revoked.push(hash)
    }
    if (revoked.length > 0) {
      await tx.exec()
    }
  }
  // V1.2-5/7：全端吊销（注销 / 游客转正 / 封禁 / 强制下线）按用户踢线（即使 Redis 会话为空也广播 kick，兜底残留 WS 连接）；
  // 保留当前端（改密）时逐会话踢，避免误踢正在操作的这一端
  if (!exceptTokenHash) publishRealtimeKick(redis, { userId })
  else for (const hash of revoked) publishRealtimeKick(redis, { sessionHash: hash })
  return revoked.length
}

function isSecureRequest(req: FastifyRequest, config: ServerConfig): boolean {
  if (config.cookieSecureOverride !== undefined) return config.cookieSecureOverride
  // V1.2-7（收口 code-v1.2-1 M-1）：不再手工读取 x-forwarded-proto，统一依赖受 trustProxy 校验后的 req.protocol
  return req.protocol === 'https'
}

export function attachSessionCookies(
  req: FastifyRequest,
  reply: FastifyReply,
  config: ServerConfig,
  token: string,
  csrfToken: string,
): void {
  const secure = isSecureRequest(req, config)
  reply.setCookie(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_TTL_SECONDS,
    secure,
  })
  reply.setCookie(CSRF_COOKIE_NAME, csrfToken, {
    httpOnly: false,
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_TTL_SECONDS,
    secure,
  })
  reply.header('X-GS-CSRF-Token', csrfToken)
}

export function clearSessionCookies(req: FastifyRequest, reply: FastifyReply, config: ServerConfig): void {
  const secure = isSecureRequest(req, config)
  reply.clearCookie(SESSION_COOKIE_NAME, { path: '/', sameSite: 'lax', httpOnly: true, secure })
  reply.clearCookie(CSRF_COOKIE_NAME, { path: '/', sameSite: 'lax', httpOnly: false, secure })
}

/** 双端鉴权解析：优先认 Authorization: Bearer（为 V2.0 原生 App / 小程序预留），其次读 HttpOnly Cookie */
export async function resolveRequestSession(
  req: FastifyRequest,
  redis: RedisClient,
): Promise<{ session: ActiveSession | null; invalidBearer: boolean }> {
  const authHeader = req.headers.authorization
  if (typeof authHeader === 'string' && authHeader.trim() !== '') {
    const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim())
    if (!match?.[1]) {
      return { session: null, invalidBearer: true }
    }
    const found = await getSessionByToken(redis, match[1].trim())
    if (!found) return { session: null, invalidBearer: true }
    return { session: { ...found, via: 'bearer' }, invalidBearer: false }
  }
  const cookieToken = req.cookies?.[SESSION_COOKIE_NAME]
  if (typeof cookieToken === 'string' && cookieToken.length > 0) {
    const found = await getSessionByToken(redis, cookieToken)
    if (found) return { session: { ...found, via: 'cookie' }, invalidBearer: false }
  }
  return { session: null, invalidBearer: false }
}

function originOfHeader(raw: string | undefined): string | null {
  if (!raw) return null
  try {
    return new URL(raw).origin
  } catch {
    return null
  }
}

/** 校验写请求防线（DATA §41.3）：X-GS-Requested-With: fetch + Origin/Referer 白名单 */
export function assertWriteOriginAndHeader(req: FastifyRequest, config: ServerConfig): void {
  const reqWith = req.headers[REQUESTED_WITH_HEADER]
  if (reqWith !== 'fetch') {
    throw new DataError('请求来源未通过安全校验', 'forbidden')
  }
  const rawOrigin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined
  const rawReferer = typeof req.headers.referer === 'string' ? req.headers.referer : undefined
  if (rawOrigin !== undefined) {
    const origin = originOfHeader(rawOrigin)
    if (!origin || !config.allowedOrigins.has(origin)) {
      throw new DataError('请求来源未通过安全校验', 'forbidden')
    }
  } else if (rawReferer !== undefined) {
    const refOrigin = originOfHeader(rawReferer)
    if (!refOrigin || !config.allowedOrigins.has(refOrigin)) {
      throw new DataError('请求来源未通过安全校验', 'forbidden')
    }
  }
}

/** Cookie 会话额外校验双提交 CSRF 令牌（Bearer 头部免疫 CSRF 故直接放行） */
export function assertCsrfToken(req: FastifyRequest, session: ActiveSession): void {
  if (session.via === 'bearer') return
  const headerToken = req.headers[CSRF_HEADER_NAME]
  if (typeof headerToken !== 'string' || !constantTimeEqualStr(headerToken, session.csrfToken)) {
    throw new DataError('安全校验失效，请刷新页面重试', 'forbidden')
  }
}

export function requireAdminToken(req: FastifyRequest, config: ServerConfig): void {
  const token = req.headers[ADMIN_TOKEN_HEADER]
  if (!config.adminToken || typeof token !== 'string' || !constantTimeEqualStr(token, config.adminToken)) {
    throw new DataError('无管理员权限', 'forbidden')
  }
}
