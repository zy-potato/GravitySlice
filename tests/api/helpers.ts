import crypto from 'node:crypto'
import { createHttpApi, type HttpApiOptions, type HttpDataApi } from '@/data/http'
import type { AccountView, Visitor } from '@/data'

import type { DecisionClient, ReviewClient, RunEvent } from 'aegis-reviewer'

import { buildServer } from '../../server/src/app'
import type { AuditEnqueuer } from '../../server/src/agent/auditEnqueue'
import type { AgentAlertMeta } from '../../server/src/agent/auditWorker'
import { loadConfig, type ServerConfig } from '../../server/src/config'
import { runMigrations } from '../../server/src/db/migrate'
import { createPool } from '../../server/src/db/pool'
import { createMailer, type Mailer, type OtpDispatchPayload, type OtpObserver } from '../../server/src/mailer'
import { createSession } from '../../server/src/security/session'
import { createAccountService } from '../../server/src/services/account.service'
import type { SmsSender } from '../../server/src/sms'
import { createRedisClient } from '../../server/src/redis/client'

export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? 'postgresql://gravityslice:gravityslice@127.0.0.1:5432/gravityslice_test'
export const TEST_REDIS_URL = process.env.TEST_REDIS_URL ?? 'redis://127.0.0.1:6379/1'
export const MAILPIT_BASE_URL = (process.env.MAILPIT_URL ?? 'http://127.0.0.1:8025').replace(/\/+$/, '')
export const TEST_ALLOWED_ORIGIN = 'http://127.0.0.1:5173'
export const TEST_ADMIN_TOKEN = 'test-admin-secret-token-v1-2-1'
export const TEST_AUTH_PEPPER = 'test-auth-pepper-v1-2-1-secret-32bytes'
export const TEST_OTP_PEPPER = 'test-otp-pepper-v1-2-1-secret-32bytes'
export const TEST_ENC_KEY_HEX = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'

export type TestPool = ReturnType<typeof createPool>
export type TestRedis = ReturnType<typeof createRedisClient>

export interface HttpClientOptions {
  /** 缺省注入白名单 Origin；传 null 表示不自动注入 */
  origin?: string | null
  /** 缺省 true；false 时不自动携带 Cookie */
  sendCookies?: boolean
  /** 附加默认请求头（如 X-GS-Admin-Token / X-Forwarded-For） */
  extraHeaders?: Record<string, string>
}

export interface TestHttpClient {
  readonly baseUrl: string
  readonly cookies: Map<string, string>
  getCookie(name: string): string | undefined
  cookieHeader(): string
  clearCookies(): void
  fetch: typeof fetch
  api(options?: Omit<HttpApiOptions, 'baseUrl' | 'fetch'>): HttpDataApi
  raw(path: string, init?: RequestInit): Promise<Response>
}

function parseAndApplySetCookies(headers: Headers, jar: Map<string, string>): void {
  const rawList = typeof headers.getSetCookie === 'function' ? headers.getSetCookie() : []
  for (const raw of rawList) {
    const parts = raw.split(';').map((s) => s.trim())
    const pair = parts[0]
    if (!pair) continue
    const eqIdx = pair.indexOf('=')
    if (eqIdx <= 0) continue
    const name = pair.slice(0, eqIdx).trim()
    const value = pair.slice(eqIdx + 1).trim()
    let expired = value === ''
    for (const attr of parts.slice(1)) {
      const lower = attr.toLowerCase()
      if (lower.startsWith('max-age=')) {
        const secs = Number(lower.slice('max-age='.length))
        if (!Number.isNaN(secs) && secs <= 0) expired = true
      } else if (lower.startsWith('expires=')) {
        const ms = Date.parse(attr.slice('expires='.length))
        if (!Number.isNaN(ms) && ms <= Date.now()) expired = true
      }
    }
    if (expired) jar.delete(name)
    else jar.set(name, value)
  }
}

export function createHttpClient(baseUrl: string, options: HttpClientOptions = {}): TestHttpClient {
  const normalizedBase = baseUrl.replace(/\/+$/, '')
  const cookies = new Map<string, string>()

  const wrappedFetch: typeof fetch = async (input, init) => {
    const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    const targetUrl = rawUrl.startsWith('http://') || rawUrl.startsWith('https://')
      ? rawUrl
      : `${normalizedBase}${rawUrl.startsWith('/') ? '' : '/'}${rawUrl}`

    const headers = new Headers(init?.headers)
    if (options.origin !== null && !headers.has('origin')) {
      headers.set('origin', options.origin ?? TEST_ALLOWED_ORIGIN)
    }
    if (options.extraHeaders) {
      for (const [k, v] of Object.entries(options.extraHeaders)) {
        if (!headers.has(k)) headers.set(k, v)
      }
    }
    if (options.sendCookies !== false && init?.credentials !== 'omit' && cookies.size > 0 && !headers.has('cookie')) {
      headers.set('cookie', [...cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; '))
    }

    const res = await globalThis.fetch(targetUrl, { ...init, headers })
    parseAndApplySetCookies(res.headers, cookies)
    return res
  }

  return {
    baseUrl: normalizedBase,
    cookies,
    getCookie(name: string) {
      return cookies.get(name)
    },
    cookieHeader() {
      return [...cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; ')
    },
    clearCookies() {
      cookies.clear()
    },
    fetch: wrappedFetch,
    api(apiOptions = {}) {
      return createHttpApi({
        baseUrl: `${normalizedBase}/api`,
        fetch: wrappedFetch,
        ...apiOptions,
      })
    },
    raw(path: string, init: RequestInit = {}) {
      const targetUrl = `${normalizedBase}${path.startsWith('/') ? '' : '/'}${path}`
      return globalThis.fetch(targetUrl, init)
    },
  }
}

export async function clearMailpitMessages(): Promise<void> {
  const res = await globalThis.fetch(`${MAILPIT_BASE_URL}/api/v1/messages`, { method: 'DELETE' })
  if (!res.ok) {
    throw new Error(`Mailpit clear failed: HTTP ${res.status}`)
  }
}

interface MailpitListResponse {
  messages?: Array<{
    ID: string
    Subject?: string
    Snippet?: string
    Created?: string
    To?: Array<{ Address?: string }>
  }>
}

interface MailpitMessageResponse {
  ID: string
  Subject?: string
  Text?: string
  HTML?: string
  To?: Array<{ Address?: string }>
}

export async function waitForMailpitOtp(
  recipientEmail: string,
  options: { timeoutMs?: number; excludeIds?: ReadonlySet<string> } = {},
): Promise<{ id: string; code: string; subject: string; text: string }> {
  const target = recipientEmail.trim().toLowerCase()
  const timeoutMs = options.timeoutMs ?? 8_000
  const deadline = Date.now() + timeoutMs

  while (Date.now() < deadline) {
    const listRes = await globalThis.fetch(`${MAILPIT_BASE_URL}/api/v1/messages?limit=50`)
    if (listRes.ok) {
      const data = (await listRes.json()) as MailpitListResponse
      const matched = (data.messages ?? []).find((msg) => {
        if (options.excludeIds?.has(msg.ID)) return false
        return (msg.To ?? []).some((to) => to.Address?.trim().toLowerCase() === target)
      })
      if (matched) {
        const detailRes = await globalThis.fetch(`${MAILPIT_BASE_URL}/api/v1/message/${encodeURIComponent(matched.ID)}`)
        if (detailRes.ok) {
          const detail = (await detailRes.json()) as MailpitMessageResponse
          const subject = detail.Subject ?? ''
          const text = detail.Text ?? ''
          const match = /验证码[：:]\s*(\d{6})/.exec(subject) ?? /\b(\d{6})\b/.exec(text) ?? /\b(\d{6})\b/.exec(subject)
          if (match?.[1]) {
            return { id: detail.ID, code: match[1], subject, text }
          }
        }
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 60))
  }

  throw new Error(`Timed out waiting for Mailpit OTP email to ${target}`)
}

export interface TestServerContext {
  pool: TestPool
  redis: TestRedis
  config: ServerConfig
  baseUrl: string
  now: () => number
  setNow: (ms: number) => void
  advance: (ms: number) => void
  isoNow: () => string
  otps: OtpDispatchPayload[]
  lastOtpFor: (target: string, purpose?: string) => OtpDispatchPayload
  createClient: (options?: HttpClientOptions) => TestHttpClient
  purgeExpiredGuests: (batchLimit?: number) => Promise<{ deletedCount: number }>
  resetState: () => Promise<void>
  close: () => Promise<void>
}

export async function createTestServer(
  options: {
    withOtpObserver?: boolean
    amapKey?: string
    amapFetch?: typeof fetch
    moderationFetch?: typeof fetch
    llmFetch?: typeof fetch
    sentryFetch?: typeof fetch
    configOverrides?: Partial<ServerConfig>
    /** V1.3-4：大屏定时汇总缺省关闭，用例通过管理接口按需触发 */
    enableMetricsRollup?: boolean
    /** V1.4-5：存量游客定时清理缺省关闭，用例通过 env.purgeExpiredGuests() 显式触发 */
    enableGuestCleanup?: boolean
    /** V1.3-4：替换真实 Mailpit 投递（如注入慢邮件测发码时序侧信道） */
    mailerOverride?: Mailer
    /** V1.3-5：注入假短信通道，测试手机号发码 / 登录闭环（不真发阿里云） */
    smsSender?: SmsSender
    /** V-AgentReviewer Stage 2 Step 5：API 测试默认关闭后台 worker，专项测试显式开启 */
    enableAgentWorker?: boolean
    auditEnqueuer?: AuditEnqueuer
    agentL1?: DecisionClient
    agentL2?: ReviewClient
    agentOnAlert?: (message: string, meta: AgentAlertMeta) => void
    agentOnEvent?: (event: RunEvent) => void
  } = {},
): Promise<TestServerContext> {
  const config = loadConfig({
    nodeEnv: 'test',
    databaseUrl: TEST_DATABASE_URL,
    redisUrl: TEST_REDIS_URL,
    authPepper: TEST_AUTH_PEPPER,
    otpPepper: TEST_OTP_PEPPER,
    encKeyHex: TEST_ENC_KEY_HEX,
    adminToken: TEST_ADMIN_TOKEN,
    allowedOrigins: new Set([TEST_ALLOWED_ORIGIN, 'http://localhost:5173']),
    smtpHost: '127.0.0.1',
    smtpPort: 1025,
    smtpFrom: 'no-reply@gravityslice.local',
    s3Endpoint: process.env.S3_ENDPOINT ?? 'http://127.0.0.1:9000',
    s3PublicEndpoint: process.env.S3_PUBLIC_ENDPOINT ?? 'http://127.0.0.1:9000',
    s3Bucket: process.env.S3_BUCKET ?? 'gs-media-test',
    amapKey: options.amapKey ?? '',
    cookieSecureOverride: false,
    // V1.3-5：测试进程所有请求同一 IP（127.0.0.1），放宽短信 IP / 日额度；专门的限频用例通过 configOverrides 收紧
    smsIpHourlyLimit: 10_000,
    smsDailyCap: 10_000,
    // V1.3-6b：邮箱单 IP / 全站日额度与单 IP 每日注册上限同理放宽（生产缺省 20 / 90 / 10）
    emailIpHourlyLimit: 10_000,
    emailDailyCap: 10_000,
    registerIpDailyLimit: 10_000,
    ...options.configOverrides,
  })

  const pool = createPool(config.databaseUrl)
  const redis = createRedisClient(config.redisUrl)
  await runMigrations(pool)

  let nowMs = Date.now()
  const now = () => nowMs
  const otps: OtpDispatchPayload[] = []
  const mailer = createMailer(config)
  const otpObserver: OtpObserver | undefined = options.withOtpObserver
    ? (payload) => {
        otps.push(payload)
      }
    : undefined

  const app = await buildServer({
    pool,
    redis,
    amapFetch: options.amapFetch,
    moderationFetch: options.moderationFetch,
    llmFetch: options.llmFetch,
    sentryFetch: options.sentryFetch,
    now,
    config,
    mailer,
    otpObserver,
    smsSender: options.smsSender,
    logger: false,
    enableMetricsRollup: options.enableMetricsRollup ?? false,
    enableGuestCleanup: options.enableGuestCleanup ?? false,
    enableAgentWorker: options.enableAgentWorker ?? false,
    auditEnqueuer: options.auditEnqueuer,
    agentL1: options.agentL1,
    agentL2: options.agentL2,
    agentOnAlert: options.agentOnAlert,
    agentOnEvent: options.agentOnEvent,
    ...(options.mailerOverride ? { mailer: options.mailerOverride } : {}),
  })

  const cleanupAccountService = createAccountService({ pool, redis, config, now })

  const address = await app.listen({ host: '127.0.0.1', port: 0 })

  return {
    pool,
    redis,
    config,
    baseUrl: address,
    now,
    setNow(ms: number) {
      nowMs = ms
    },
    advance(ms: number) {
      nowMs += ms
    },
    isoNow() {
      return new Date(nowMs).toISOString()
    },
    otps,
    lastOtpFor(target: string, purpose?: string) {
      for (let i = otps.length - 1; i >= 0; i -= 1) {
        const item = otps[i]!
        if (item.target === target && (!purpose || item.purpose === purpose)) {
          return item
        }
      }
      throw new Error(`No OTP recorded for target=${target} purpose=${purpose ?? '*'}`)
    },
    createClient(clientOptions?: HttpClientOptions) {
      return createHttpClient(address, clientOptions)
    },
    purgeExpiredGuests(batchLimit = 100) {
      return cleanupAccountService.purgeExpiredGuests(batchLimit)
    },
    async resetState() {
      nowMs = Date.now()
      otps.length = 0
      await pool.query(
        `TRUNCATE
          users,
          user_auth_identities,
          admin_audit_logs,
          signals,
          signal_responses,
          meet_rooms,
          meet_room_members,
          meet_messages,
          blocks,
          reports,
          buddy_wishes,
          buddies,
          posts,
          post_images,
          post_marks,
          post_comments,
          post_comment_likes,
          comment_mentions,
          post_mentions,
          post_tags,
          post_conversions,
          post_meetups,
          post_views,
          post_feedback,
          follows,
          notifications,
          notification_actors,
          notification_dedupe,
          user_notification_settings,
          direct_conversations,
          direct_messages,
          dm_request_quota,
          user_dm_policies,
          user_meetups,
          user_achievements,
          user_privacy_settings,
          user_interest_profiles,
          media_videos,
          chat_images,
          admin_penalties,
          admin_appeals,
          invite_codes,
          invite_code_redemptions,
          admin_announcements,
          moderation_tasks,
          rec_funnel_daily,
          plaza_collections,
          plaza_collection_posts,
          admin_daily_metrics,
          agent_runs,
          agent_steps,
          agent_proposals,
          agent_sessions,
          agent_breaker_events
         CASCADE`,
      )
      await redis.flushdb()
      await clearMailpitMessages()
    },
    async close() {
      await app.close()
      mailer.close()
      await redis.quit()
      await pool.end()
    },
  }
}

let registeredSeq = 0

/**
 * V1.4-5 API 测试登录底座（docs/data/v1.4-5-no-guest.md §1）：取消游客后直接走正式注册链路。
 * 走公开接口：sendAuthCode('login_or_register') → 从 otpObserver 取码 → authenticateWithCode({ ageConfirmed: true })，
 * 若指定 nickname 再调 updateProfile 更新昵称。
 */
export async function createRegisteredClient(
  env: TestServerContext,
  opts: { email?: string; nickname?: string; client?: TestHttpClient; clientOptions?: HttpClientOptions } = {},
): Promise<{ client: TestHttpClient; api: HttpDataApi; account: AccountView; visitorId: string; email: string }> {
  const client = opts.client ?? env.createClient(opts.clientOptions)
  const api = client.api()
  const email = (opts.email ?? `reg-${Date.now().toString(36)}-${(registeredSeq += 1)}@gs-test.example.com`).toLowerCase()
  await api.sendAuthCode({ provider: 'email', identifier: email, purpose: 'login_or_register' })
  const code = env.lastOtpFor(email, 'login_or_register').code
  const auth = await api.authenticateWithCode({ provider: 'email', identifier: email, code, ageConfirmed: true })
  let account = auth.account
  if (opts.nickname && opts.nickname !== account.name) {
    account = await api.updateProfile(account.id, { name: opts.nickname })
  }
  return { client, api, account, visitorId: account.id, email }
}

/**
 * V1.4-5 D2 测试专用夹具：直写 DB 插入存量未转正游客行并签发 isRegistered=false 的旧 Redis 会话，
 * 仅用于模拟 V1.4-5 上线前已存在的老设备游客，验证 403 业务拦截、登录并入（mergeGuestTx）与 30 天定时清理。
 */
export async function seedLegacyGuestClient(
  env: TestServerContext,
  opts: {
    id?: string
    name?: string
    avatarSeed?: string
    ageConfirmedAt?: string | null
    createdAt?: string
    updatedAt?: string
    client?: TestHttpClient
    clientOptions?: HttpClientOptions
  } = {},
): Promise<{ client: TestHttpClient; api: HttpDataApi; guest: Visitor; visitorId: string }> {
  const id = opts.id ?? crypto.randomUUID()
  const name = opts.name ?? '存量游客'
  const avatarSeed = opts.avatarSeed ?? `seed-${id.slice(0, 8)}`
  const createdAt = opts.createdAt ?? env.isoNow()
  const updatedAt = opts.updatedAt ?? createdAt
  const ageConfirmedAt = opts.ageConfirmedAt === undefined ? env.isoNow() : opts.ageConfirmedAt

  await env.pool.query(
    `INSERT INTO users (
       id, is_registered, status, slice_id, name, avatar_seed, avatar_url, bio,
       age_confirmed_at, is_demo, created_at, updated_at
     ) VALUES ($1, false, 'guest', NULL, $2, $3, NULL, '', $4::timestamptz, false, $5::timestamptz, $6::timestamptz)`,
    [id, name, avatarSeed, ageConfirmedAt, createdAt, updatedAt],
  )
  const created = await createSession(env.redis, id, false, createdAt)
  const client = opts.client ?? env.createClient(opts.clientOptions)
  client.cookies.set('gs_session', created.token)
  client.cookies.set('gs_csrf', created.record.csrfToken)
  const api = client.api()
  // 经 D2 允许的 GET /api/account/me 预热 HttpApi 内存中的 CSRF 令牌缓存
  await api.getAccount(id)
  return {
    client,
    api,
    visitorId: id,
    guest: {
      id,
      name,
      avatarSeed,
      ageConfirmedAt,
      isDemo: false,
      createdAt,
    },
  }
}
