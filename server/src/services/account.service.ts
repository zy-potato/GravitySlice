import crypto from 'node:crypto'
import type { Pool, PoolClient } from 'pg'
import {
  ACCOUNT_DELETION_COOLING_MS,
  AUTH_CODE_COOLDOWN_SECONDS,
  AUTH_CODE_HOURLY_LIMIT,
  AUTH_CODE_MAX_ATTEMPTS,
  AUTH_CODE_TTL_MS,
  BIO_MAX,
  NICKNAME_CHANGE_LIMIT,
  NICKNAME_CHANGE_WINDOW_MS,
  PASSWORD_LOGIN_BACKOFF_WINDOW_MS,
  PASSWORD_LOGIN_LOCK_MS,
  PASSWORD_LOGIN_MAX_FAILURES,
  POST_REF_MAX,
  REBIND_TICKET_TTL_MS,
  REPORT_REASON_MAX,
  bareText,
  sensitiveText,
  type AccountStatus,
  type AccountView,
  type AdminAssignSliceIdInput,
  type AuthCodePurpose,
  type AuthIdentityView,
  type AuthenticateResult,
  type AuthenticateWithCodeInput,
  type BindIdentityInput,
  type EnsureVisitorInput,
  type NicknameQuotaView,
  type PasswordLoginInput,
  type RebindIdentityInput,
  type RequestAccountDeletionInput,
  type ResetPasswordInput,
  type SendAuthCodeInput,
  type SendAuthCodeResult,
  type SetPasswordInput,
  type SliceIdCheckResult,
  type UnbindIdentityInput,
  type UpdateProfileInput,
  type UpgradeGuestInput,
  type VerifyOldIdentityInput,
  type VerifyOldIdentityResult,
  type Visitor,
} from '@/data/constants'
import { DataError } from '@/data/errors'
import {
  AUTH_PROVIDERS,
  maskEmail,
  maskPhone,
  normalizeEmail,
  normalizePhone,
  type ActiveAuthProvider,
  type AuthProvider,
} from '@/lib/auth'
import { newAvatarSeed } from '@/lib/id'
import { isValidInviteCodeFormat, normalizeInviteCode } from '@/lib/invite'
import { validatePassword } from '@/lib/password'
import { STRIPPED_CHARS } from '@/lib/searchText'
import { containsSensitive } from '@/lib/sensitive'
import { generateRandomSliceId, inspectSliceId, isValidSliceId, normalizeSliceId } from '@/lib/sliceId'

import type { ServerConfig } from '../config'
import { withTransaction } from '../db/pool'
import type { Mailer, OtpObserver } from '../mailer'
import type { SmsSender } from '../sms'
import type { ModerationService } from '../moderation'
import type { RedisClient } from '../redis/client'
import type { S3Storage } from '../storage/s3'
import {
  blindIdentifierHash,
  decryptText,
  encryptText,
  generateOpaqueToken,
  generateSixDigitCode,
  hmacSha256Hex,
  otpDigestHash,
  sha256HexNode,
} from '../security/crypto'
import { ipBucket } from '../security/ipBucket'
import { createPasswordSemaphore, hashPasswordArgon2, verifyPasswordWithUpgrade } from '../security/password'
import { revokeUserSessions } from '../security/session'
import { emitSystemNotification } from './notification.shared'
import { markRecommendProfileDirty } from './recommend.shared'
import { requireActiveUser } from './signal.shared'

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const IDB_AVATAR_REF = /^idb:avatar-[A-Za-z0-9_-]{1,64}$/
const SITE_AVATAR_REF = /^\/api\/avatars\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const API_AVATAR_REF = /^\/api\/post-images\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i
const AVATAR_SEED_SAFE = /^[A-Za-z0-9_-]{1,64}$/
const PASSWORD_LOGIN_IP_MAX_FAILURES = 30
const INVITE_FAIL_WINDOW_MS = 10 * 60_000
const INVITE_FAIL_LIMIT = 10
/** V1.3-4（收口 code-v1.3-4a M-1 余项）：找回密码「提交新密码」单 IP 每小时上限，限住跨账号撞验证码 */
const RESET_SUBMIT_IP_HOURLY_LIMIT = 30
/** V1.3-5：全站短信日额度键（24 小时滑窗 ZSET；成员只含时间戳 + 随机串，不含号码） */
const SMS_DAILY_BUDGET_KEY = 'gs:rl:sms_daily_budget'
/** V1.3-6b：全站验证码邮件日额度键（同上，成员不含邮箱） */
const EMAIL_DAILY_BUDGET_KEY = 'gs:rl:email_daily_budget'
/** V1.3-6b：日额度用量过 80% 时只告警一次（SET NX，24 小时后可再次告警） */
const DAILY_BUDGET_WARN_RATIO = 0.8
const DAY_MS = 24 * 60 * 60_000
const HOUR_MS = 60 * 60_000
const EMAIL_ONLY_REJECT_REASON = '内测阶段暂仅支持邮箱验证，手机号登录将在备案完成后开放'

const AUTH_CODE_PURPOSES: readonly AuthCodePurpose[] = [
  'login_or_register',
  'upgrade',
  'bind',
  'rebind_verify_old',
  'rebind_bind_new',
  'unbind',
  'delete_account',
  'set_password',
  'change_password',
  'reset_password',
]

const NAME_ADJECTIVES: readonly string[] = [
  '散步', '发呆', '晒太阳', '买咖啡', '夜跑', '投篮',
  '摸鱼', '元气满满', '遛弯', '拉伸', '追风', '看云',
  '哼歌', '蹦跶', '犯困', '充电', '冒雨', '追日落', '打哈欠', '躲进云里',
]
const NAME_ANIMALS: readonly string[] = [
  '企鹅', '柴犬', '橘猫', '柯基', '考拉', '羊驼',
  '海鸥', '刺猬', '松鼠', '仓鼠', '水獭', '火烈鸟',
  '熊猫', '浣熊', '兔子', '狐狸', '猫头鹰', '水豚', '小恐龙', '金毛',
]

function pickRandomName(): string {
  const adj = NAME_ADJECTIVES[crypto.randomInt(0, NAME_ADJECTIVES.length)] ?? '散步'
  const animal = NAME_ANIMALS[crypto.randomInt(0, NAME_ANIMALS.length)] ?? '企鹅'
  return `${adj}的${animal}`
}

interface UserRow {
  id: string
  is_registered: boolean
  status: AccountStatus
  slice_id: string | null
  name: string
  avatar_seed: string
  avatar_url: string | null
  bio: string
  age_confirmed_at: Date | string | null
  is_demo: boolean
  password_hash: string | null
  password_updated_at: Date | string | null
  nickname_changed_at: unknown
  deletion_requested_at: Date | string | null
  deletion_scheduled_at: Date | string | null
  created_at: Date | string
  updated_at: Date | string
}

interface IdentityRow {
  id: string
  user_id: string
  provider: AuthProvider
  identifier_hash: string
  masked_identifier: string
  identifier_enc: string
  verified_at: Date | string
  created_at: Date | string
}

interface RebindTicketData {
  userId: string
  identityId: string
  provider: ActiveAuthProvider
  expiresAtMs: number
}

function toIso(value: Date | string | null | undefined): string | null {
  if (value === null || value === undefined) return null
  if (value instanceof Date) return value.toISOString()
  const ms = Date.parse(value)
  return Number.isNaN(ms) ? null : new Date(ms).toISOString()
}

function parseNicknameChangedAt(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  return raw.filter((item): item is string => typeof item === 'string' && !Number.isNaN(Date.parse(item)))
}

function extractApiAvatarImageId(value: string | null | undefined): string | null {
  if (!value) return null
  const match = API_AVATAR_REF.exec(value)
  return match?.[1] ?? null
}

function isAvatarUrl(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= POST_REF_MAX &&
    (IDB_AVATAR_REF.test(value) || SITE_AVATAR_REF.test(value) || API_AVATAR_REF.test(value))
  )
}

function isActiveAuthProvider(provider: AuthProvider): provider is ActiveAuthProvider {
  return provider === 'phone' || provider === 'email'
}

function requireActiveProvider(provider: unknown): ActiveAuthProvider {
  if (typeof provider !== 'string' || !(AUTH_PROVIDERS as readonly string[]).includes(provider)) {
    throw new DataError('未知的登录方式', 'invalid_input')
  }
  if (!isActiveAuthProvider(provider as AuthProvider)) {
    throw new DataError('该登录方式将在后续版本开放', 'not_implemented')
  }
  return provider as ActiveAuthProvider
}

function checkVisitorName(raw: unknown): string {
  if (typeof raw !== 'string') throw new DataError('代号不能为空', 'invalid_input', 'name')
  const name = raw.replace(STRIPPED_CHARS, '').replace(/\s+/g, ' ').trim()
  if (bareText(name).trim() === '') throw new DataError('代号不能为空', 'invalid_input', 'name')
  if ([...name].length > 20) throw new DataError('代号不能超过 20 字', 'invalid_input', 'name')
  const hit = containsSensitive(sensitiveText(name))
  if (hit) throw new DataError(`代号包含敏感词「${hit}」，请修改后重试`, 'invalid_input', 'name')
  return name
}

function normalizeNicknameField(raw: unknown): string {
  if (typeof raw !== 'string') throw new DataError('昵称不能为空', 'invalid_input', 'name')
  const cleaned = raw.replace(STRIPPED_CHARS, '').replace(/\s+/g, ' ').trim()
  if (bareText(cleaned).trim() === '') throw new DataError('昵称不能为空', 'invalid_input', 'name')
  if ([...cleaned].length > 20) throw new DataError('昵称不能超过 20 字', 'invalid_input', 'name')
  const hit = containsSensitive(sensitiveText(cleaned))
  if (hit) throw new DataError(`昵称包含敏感词「${hit}」，请修改后重试`, 'invalid_input', 'name')
  return cleaned
}

function normalizeBioField(raw: unknown): string {
  if (typeof raw !== 'string') throw new DataError('简介格式无效', 'invalid_input', 'bio')
  const collapsed = raw.replace(STRIPPED_CHARS, '').replace(/\s+/g, ' ').trim()
  const cleaned = bareText(collapsed).trim() === '' ? '' : collapsed
  if ([...cleaned].length > BIO_MAX) throw new DataError(`简介不能超过 ${BIO_MAX} 字`, 'invalid_input', 'bio')
  if (cleaned !== '') {
    const hit = containsSensitive(sensitiveText(cleaned))
    if (hit) throw new DataError(`简介包含敏感词「${hit}」，请修改后重试`, 'invalid_input', 'bio')
  }
  return cleaned
}

function computeNicknameQuota(isRegistered: boolean, changedAt: string[], nowMs: number): NicknameQuotaView {
  if (!isRegistered) {
    return { limit: NICKNAME_CHANGE_LIMIT, remaining: NICKNAME_CHANGE_LIMIT, nextAvailableAt: null }
  }
  const active = changedAt
    .map((ts) => Date.parse(ts))
    .filter((ms) => !Number.isNaN(ms) && ms + NICKNAME_CHANGE_WINDOW_MS > nowMs)
    .sort((a, b) => a - b)
  const remaining = Math.max(0, NICKNAME_CHANGE_LIMIT - active.length)
  if (remaining > 0) {
    return { limit: NICKNAME_CHANGE_LIMIT, remaining, nextAvailableAt: null }
  }
  const earliest = active[active.length - NICKNAME_CHANGE_LIMIT]!
  return {
    limit: NICKNAME_CHANGE_LIMIT,
    remaining: 0,
    nextAvailableAt: new Date(earliest + NICKNAME_CHANGE_WINDOW_MS).toISOString(),
  }
}

function toVisitorView(row: UserRow): Visitor {
  return {
    id: row.id,
    name: row.name,
    avatarSeed: row.avatar_seed,
    ageConfirmedAt: toIso(row.age_confirmed_at),
    isDemo: row.is_demo,
    createdAt: toIso(row.created_at) ?? new Date(0).toISOString(),
  }
}

function toIdentityView(row: IdentityRow): AuthIdentityView {
  return {
    id: row.id,
    provider: row.provider,
    maskedIdentifier: row.masked_identifier,
    verifiedAt: toIso(row.verified_at) ?? new Date(0).toISOString(),
  }
}

function toAccountView(user: UserRow, identities: IdentityRow[], nowMs: number): AccountView {
  const changedAt = parseNicknameChangedAt(user.nickname_changed_at)
  const hasPassword = user.is_registered && typeof user.password_hash === 'string' && user.password_hash.length > 0
  return {
    id: user.id,
    isRegistered: user.is_registered,
    status: user.status,
    sliceId: user.is_registered ? user.slice_id : null,
    name: user.name,
    avatarSeed: user.avatar_seed,
    avatarUrl: user.avatar_url,
    bio: user.bio,
    ageConfirmedAt: toIso(user.age_confirmed_at),
    createdAt: toIso(user.created_at) ?? new Date(0).toISOString(),
    identities: user.is_registered ? identities.map(toIdentityView) : [],
    nicknameQuota: computeNicknameQuota(user.is_registered, changedAt, nowMs),
    deletionRequestedAt: user.status === 'pending_deletion' ? toIso(user.deletion_requested_at) : null,
    deletionScheduledAt: user.status === 'pending_deletion' ? toIso(user.deletion_scheduled_at) : null,
    hasPassword,
    passwordUpdatedAt: hasPassword ? toIso(user.password_updated_at) : null,
  }
}

export interface AccountServiceDeps {
  pool: Pool
  redis: RedisClient
  config: ServerConfig
  now: () => number
  mailer?: Mailer
  /** V1.3-5：短信验证码通道；undefined 表示未开通（SMS_MODE=off），phone 发码保持 not_implemented */
  smsSender?: SmsSender
  s3?: S3Storage
  otpObserver?: OtpObserver
  /** V1.3-1（收口 code-v1.2-7 M-3）：登录前封禁校验回调，阻止被封禁账号合并游客或吊销旧会话 */
  assertNotBanned?: (userId: string) => Promise<void>
  moderationService?: ModerationService
  /** V1.3-4：后台投递失败的脱敏告警（只记用途，不记邮箱 / 验证码 / 账号） */
  logger?: { warn: (obj: Record<string, unknown>, msg: string) => void }
}

export function createAccountService(deps: AccountServiceDeps) {
  const { pool, redis, config, now, mailer, smsSender, s3, otpObserver, assertNotBanned, moderationService, logger } = deps
  const iso = (): string => new Date(now()).toISOString()

  /** V1.3-1 仅邮箱开关守卫：开启后阻断手机号注册/登录/升级/绑定/换绑，不影响既有账号解绑或注销 */
  function assertProviderAllowedForWrite(provider: ActiveAuthProvider): void {
    if (config.authEmailOnly && provider === 'phone') {
      throw new DataError(EMAIL_ONLY_REJECT_REASON, 'forbidden', 'phone')
    }
  }

  /**
   * V1.3-6b 限频用 IP 键：HMAC(authPepper, `${scope}:${ipBucket(ip)}`)。
   * - 不落明文 IP（红线），键与 ZSET 成员里都只有哈希 / 时间戳；
   * - ipBucket 把 IPv6 收敛到 /64、IPv4 原样，所以 IPv4 的键与旧版逐字节一致，上线不重置现有窗口。
   */
  const ipRlHash = (scope: string, ip: string): string => hmacSha256Hex(config.authPepper, `${scope}:${ipBucket(ip)}`)

  /**
   * Redis ZSET 滑动窗口「consume」（Lua 原子：淘汰过期成员 → ZCARD → 未超限才 ZADD）。
   * ok=false 表示已满且本次未写入，调用方据此抛限频错误；并发请求不会因读改写竞态超发。
   */
  async function consumeWindow(key: string, windowMs: number, limit: number): Promise<{ ok: boolean; used: number }> {
    const nowMs = now()
    const used = await redis.gsSlidingWindow(
      key,
      String(nowMs),
      String(windowMs),
      String(limit),
      'consume',
      `${nowMs}:${generateOpaqueToken()}`,
    )
    return { ok: used >= 0, used }
  }

  /** Redis ZSET 滑动窗口只读「check」（淘汰过期成员后返回当前计数，不写入成员） */
  async function checkWindow(key: string, windowMs: number, limit: number): Promise<boolean> {
    const nowMs = now()
    const count = await redis.gsSlidingWindow(key, String(nowMs), String(windowMs), String(limit), 'check', '')
    return count < limit
  }

  /**
   * V1.3-6b（code-v1.3-5 M-2 / code-v1.3-6b H-1）：全站日额度用量过 80% 时提前告警一次，给运营留出
   * 「换付费档 / 查攻击来源」的时间，而不是等熔断后用户收不到码才发现。去重用 SET NX + 24 小时 TTL，
   * 只在越过阈值时才多一次 Redis 往返；告警字段只有通道、用途和计数，不含号码 / 邮箱 / IP。
   */
  async function warnDailyBudgetOnce(channel: 'sms' | 'email', used: number, cap: number, purpose: AuthCodePurpose): Promise<void> {
    if (used < Math.ceil(cap * DAILY_BUDGET_WARN_RATIO)) return
    const first = await redis.set(`gs:rl:${channel}_daily_budget_warned`, '1', 'PX', DAY_MS, 'NX').catch(() => null)
    if (first === 'OK') {
      logger?.warn({ channel, purpose, used, cap }, `${channel}_daily_budget_80pct`)
    }
  }

  /**
   * V1.3-5 / V1.4-6a（收口 code-v1.3-6b-register L-1）防短信轰炸第 ② 层：单 IP 每小时手机号发码上限。
   * 拆成只读 check（先于冲突检查守住防枚举顺序）与真正写/冲突时的 consume，避免用户在 60s 冷却期内连点重发白耗 IP 额度。
   */
  async function checkSmsIpBudget(clientIp: string): Promise<void> {
    const ok = await checkWindow(`gs:rl:sms_ip:${ipRlHash('sms-ip', clientIp)}`, HOUR_MS, config.smsIpHourlyLimit)
    if (!ok) {
      throw new DataError('获取验证码太频繁，请稍后再试或改用邮箱', 'rate_limited', 'code')
    }
  }

  async function assertSmsIpBudget(clientIp: string): Promise<void> {
    const { ok } = await consumeWindow(`gs:rl:sms_ip:${ipRlHash('sms-ip', clientIp)}`, HOUR_MS, config.smsIpHourlyLimit)
    if (!ok) {
      throw new DataError('获取验证码太频繁，请稍后再试或改用邮箱', 'rate_limited', 'code')
    }
  }

  /**
   * V1.3-6b / V1.4-6a（收口 code-v1.3-6b-register H-1 / L-1）防邮件轰炸：单 IP 每小时邮箱发码上限。
   */
  async function checkEmailIpBudget(clientIp: string): Promise<void> {
    const ok = await checkWindow(`gs:rl:email_ip:${ipRlHash('email-ip', clientIp)}`, HOUR_MS, config.emailIpHourlyLimit)
    if (!ok) {
      throw new DataError('获取验证码太频繁，请稍后再试', 'rate_limited', 'code')
    }
  }

  async function assertEmailIpBudget(clientIp: string): Promise<void> {
    const { ok } = await consumeWindow(`gs:rl:email_ip:${ipRlHash('email-ip', clientIp)}`, HOUR_MS, config.emailIpHourlyLimit)
    if (!ok) {
      throw new DataError('获取验证码太频繁，请稍后再试', 'rate_limited', 'code')
    }
  }

  /**
   * V1.4-6a（收口 code-v1.3-6b-register L-2）：在 gsIssueOtp 写冷却键之前先只读检查全站日帽，
   * 已熔断时直接返 unavailable 而不落 60s 冷却，消除「先报通道繁忙、60s 内再点又报发送太频繁」矛盾。
   * 真正外发时 sendSmsWithinBudget / sendEmailWithinBudget 仍保留原子 consume 兜底并发。
   */
  async function checkDailyChannelBudget(provider: ActiveAuthProvider): Promise<void> {
    if (provider === 'phone' && !otpObserver && smsSender) {
      const ok = await checkWindow(SMS_DAILY_BUDGET_KEY, DAY_MS, config.smsDailyCap)
      if (!ok) {
        throw new DataError('短信通道暂时繁忙，请稍后重试或改用邮箱验证', 'unavailable')
      }
    } else if (provider === 'email' && mailer) {
      const ok = await checkWindow(EMAIL_DAILY_BUDGET_KEY, DAY_MS, config.emailDailyCap)
      if (!ok) {
        throw new DataError('邮件通道暂时繁忙，请稍后重试', 'unavailable')
      }
    }
  }

  /**
   * V1.3-6b / V1.4-6a（收口 code-v1.3-6b M-3 & 并发不白占）开放注册防批量：单 IP 24 小时新注册账号上限。
   * 事务前只读 check 拦截满额请求，事务内确认无 raceOwner 冲突后再原子 consume。
   */
  async function checkRegisterIpBudget(clientIp: string): Promise<void> {
    const ok = await checkWindow(`gs:rl:register_ip:${ipRlHash('register-ip', clientIp)}`, DAY_MS, config.registerIpDailyLimit)
    if (!ok) {
      throw new DataError('当前网络今日注册的新账号过多，请明天再试', 'rate_limited')
    }
  }

  async function assertRegisterIpBudget(clientIp: string): Promise<void> {
    const { ok } = await consumeWindow(`gs:rl:register_ip:${ipRlHash('register-ip', clientIp)}`, DAY_MS, config.registerIpDailyLimit)
    if (!ok) {
      throw new DataError('当前网络今日注册的新账号过多，请明天再试', 'rate_limited')
    }
  }

  /**
   * V1.3-5 防短信轰炸第 ③ 层（费用熔断）：每条真实下发前占用全站 24 小时额度，超额统一 unavailable，
   * 前端据此引导改用邮箱。只在真正调用 smsSender 时计数（测试 otpObserver 不占额度）；告警只记用途。
   */
  async function sendSmsWithinBudget(sender: SmsSender, to: string, code: string, purpose: AuthCodePurpose): Promise<void> {
    const nowMs = now()
    // code-v1.3-5 H-1：按「真正收短信的号码」再限一层（60 秒 1 条、1 小时 AUTH_CODE_HOURLY_LIMIT 条）。
    // 号码维度 Lua 的键随入口不同而不同（登录按号码哈希、找回密码按「引力号 / 号码」输入写法），
    // 交替走登录、按号找回、按引力号找回可让同一号码一小时收到 3 倍上限；这里在唯一的外发出口统一收口。
    // 键为 HMAC(authPepper, 号码)，不存明文号码；找回密码走后台投递，超限只会静默丢弃，响应不变。
    const toHash = hmacSha256Hex(config.authPepper, `sms-to:${to}`)
    const member = `${nowMs}:${generateOpaqueToken()}`
    const perMinute = await redis.gsSlidingWindow(`gs:rl:sms_to_min:${toHash}`, String(nowMs), String(60_000), '1', 'consume', member)
    const perHour =
      perMinute < 0
        ? -1
        : await redis.gsSlidingWindow(
            `gs:rl:sms_to_hour:${toHash}`,
            String(nowMs),
            String(HOUR_MS),
            String(AUTH_CODE_HOURLY_LIMIT),
            'consume',
            member,
          )
    if (perHour < 0) {
      logger?.warn({ purpose }, 'sms_recipient_rate_limited')
      throw new DataError('发送太频繁，请稍后再试', 'rate_limited', 'code')
    }
    const budget = await consumeWindow(SMS_DAILY_BUDGET_KEY, DAY_MS, config.smsDailyCap)
    if (!budget.ok) {
      logger?.warn({ purpose }, 'sms_daily_cap_reached')
      throw new DataError('短信通道暂时繁忙，请稍后重试或改用邮箱验证', 'unavailable')
    }
    await warnDailyBudgetOnce('sms', budget.used, config.smsDailyCap, purpose)
    await sender.sendOtpSms(to, code, purpose)
  }

  /**
   * V1.3-6b / V1.4-6a（收口 code-v1.3-6b H-1 & 跨入口按真实收件地址限流）：验证码邮件的唯一外发出口
   * （登录注册、升级、绑定、换绑、设密 / 改密、注销、找回密码后台投递都经这里）。
   * 1. 先按真实收件地址盲索引限 1 小时 AUTH_CODE_HOURLY_LIMIT 条，防三入口（登录/按邮箱找回/按引力号找回）交替 3 倍刷信；
   * 2. 再占用全站 24 小时日帽，超额统一 unavailable。测试 otpObserver 不经此处、不占额度。
   */
  async function sendEmailWithinBudget(sender: Mailer, to: string, code: string, purpose: AuthCodePurpose): Promise<void> {
    const nowMs = now()
    // 按真实收件邮箱盲索引限每小时 AUTH_CODE_HOURLY_LIMIT 封（防三入口交替超额刷信）；
    // 注：不叠加跨用途 60s 硬锁，避免刚完成注册/登录核销 OTP 后立即触发改密/找回密码被误拦（同用途 60s 冷却与单 IP 上限已兜底）。
    const toHash = hmacSha256Hex(config.authPepper, `email-to:${to.trim().toLowerCase()}`)
    const perHour = await redis.gsSlidingWindow(
      `gs:rl:email_to_hour:${toHash}`,
      String(nowMs),
      String(HOUR_MS),
      String(AUTH_CODE_HOURLY_LIMIT),
      'consume',
      `${nowMs}:${generateOpaqueToken()}`,
    )
    if (perHour < 0) {
      logger?.warn({ purpose }, 'email_recipient_rate_limited')
      throw new DataError('发送太频繁，请稍后再试', 'rate_limited', 'code')
    }
    const budget = await consumeWindow(EMAIL_DAILY_BUDGET_KEY, DAY_MS, config.emailDailyCap)
    if (!budget.ok) {
      logger?.warn({ purpose }, 'email_daily_cap_reached')
      throw new DataError('邮件通道暂时繁忙，请稍后重试', 'unavailable')
    }
    await warnDailyBudgetOnce('email', budget.used, config.emailDailyCap, purpose)
    await sender.sendOtpEmail(to, code, purpose)
  }

  /** V1.3-1 邀请码 IP 失败滑窗键（经 HMAC-SHA256 脱敏，不存明文 IP） */
  function inviteFailKey(clientIp: string): string {
    return `gs:rl:invite_fail:${ipRlHash('invite-fail', clientIp)}`
  }

  async function checkInviteRateLimit(clientIp: string): Promise<void> {
    const nowMs = now()
    const current = await redis.gsSlidingWindow(
      inviteFailKey(clientIp),
      String(nowMs),
      String(INVITE_FAIL_WINDOW_MS),
      String(INVITE_FAIL_LIMIT),
      'check',
      '',
    )
    if (current >= INVITE_FAIL_LIMIT) {
      throw new DataError('邀请码尝试过于频繁，请 10 分钟后再试', 'rate_limited', 'inviteCode')
    }
  }

  async function recordInviteFailure(clientIp: string): Promise<never> {
    const nowMs = now()
    const after = await redis.gsSlidingWindow(
      inviteFailKey(clientIp),
      String(nowMs),
      String(INVITE_FAIL_WINDOW_MS),
      String(INVITE_FAIL_LIMIT),
      'record',
      `${nowMs}:${crypto.randomUUID()}`,
    )
    if (after >= INVITE_FAIL_LIMIT) {
      throw new DataError('邀请码尝试过于频繁，请 10 分钟后再试', 'rate_limited', 'inviteCode')
    }
    throw new DataError('邀请码无效或已用完', 'forbidden', 'inviteCode')
  }

  async function parseRequiredInviteCode(raw: unknown, clientIp: string): Promise<string | null> {
    if (!config.inviteRequired) return null
    await checkInviteRateLimit(clientIp)
    const normalized = normalizeInviteCode(raw)
    if (!normalized) {
      throw new DataError('内测阶段需凭邀请码注册', 'forbidden', 'inviteCode')
    }
    if (!isValidInviteCodeFormat(normalized)) {
      await recordInviteFailure(clientIp)
    }
    return normalized
  }

  /**
   * 事务内原子扣减邀请码名额（LEARNING §2）：
   * 依靠单条条件 UPDATE 的 PostgreSQL 行级排他锁与 CHECK (used_count <= max_uses) 约束，
   * 并发注册同一多人码时绝对不会超发；若后续步骤失败，整个注册事务回滚自动归还名额。
   */
  async function redeemInviteCodeInTx(
    client: PoolClient,
    code: string,
    userId: string,
    clientIp: string,
    nowIso: string,
  ): Promise<void> {
    const res = await client.query<{ code: string }>(
      `UPDATE invite_codes
       SET used_count = used_count + 1
       WHERE code = $1
         AND disabled = false
         AND (expires_at IS NULL OR expires_at > $2::timestamptz)
         AND used_count < max_uses
       RETURNING code`,
      [code, nowIso],
    )
    if (res.rows.length === 0) {
      await recordInviteFailure(clientIp)
    }
    await client.query(
      `INSERT INTO invite_code_redemptions (code, user_id, redeemed_at)
       VALUES ($1, $2, $3::timestamptz)
       ON CONFLICT (code, user_id) DO NOTHING`,
      [code, userId, nowIso],
    )
  }

  async function collectUserMediaKeys(queryable: Pool | PoolClient, userId: string): Promise<string[]> {
    // 同一事务连接 PoolClient 上不可并发调用 query()（pg@9 弃用并抛错），顺序执行三次轻索引扫描
    const postImgs = await queryable.query<{ staging_key: string; object_key: string | null; thumb_key: string | null }>(
      `SELECT staging_key, object_key, thumb_key FROM post_images WHERE uploader_id = $1`,
      [userId],
    )
    const chatImgs = await queryable.query<{ staging_key: string; object_key: string | null; thumb_key: string | null }>(
      `SELECT staging_key, object_key, thumb_key FROM chat_images WHERE uploader_id = $1`,
      [userId],
    )
    const vids = await queryable.query<{ staging_key: string; object_key: string | null; poster_key: string | null }>(
      `SELECT staging_key, object_key, poster_key FROM media_videos WHERE uploader_id = $1`,
      [userId],
    )
    const keys: string[] = []
    for (const row of postImgs.rows) {
      if (row.staging_key && !row.staging_key.startsWith('/demo/')) keys.push(row.staging_key)
      if (row.object_key && !row.object_key.startsWith('/demo/')) keys.push(row.object_key)
      if (row.thumb_key && !row.thumb_key.startsWith('/demo/')) keys.push(row.thumb_key)
    }
    for (const row of chatImgs.rows) {
      if (row.staging_key) keys.push(row.staging_key)
      if (row.object_key) keys.push(row.object_key)
      if (row.thumb_key) keys.push(row.thumb_key)
    }
    for (const row of vids.rows) {
      if (row.staging_key) keys.push(row.staging_key)
      if (row.object_key) keys.push(row.object_key)
      if (row.poster_key) keys.push(row.poster_key)
    }
    return keys
  }

  const passwordSemaphore = createPasswordSemaphore(config)

  const identityTargetKey = (provider: ActiveAuthProvider, identifierHash: string): string =>
    `${provider}:${identifierHash}`
  const otpKey = (provider: ActiveAuthProvider, identifierHash: string, purpose: AuthCodePurpose): string =>
    `gs:otp:${provider}:${identifierHash}:${purpose}`
  const otpCoolUnconsumedKey = (targetKey: string): string => `gs:otp_cool_u:${targetKey}`
  const otpCoolPurposeKey = (provider: ActiveAuthProvider, identifierHash: string, purpose: AuthCodePurpose): string =>
    `gs:otp_cool_p:${provider}:${identifierHash}:${purpose}`
  const otpHourlyKey = (targetKey: string): string => `gs:otp_hourly:${targetKey}`
  const pwOtpIdxKey = (userId: string): string => `gs:pw_otp_idx:${userId}`
  const rebindTicketKey = (ticketHash: string): string => `gs:rebind:${ticketHash}`
  const rebindTicketIdxKey = (userId: string, identityId: string): string => `gs:rebind_idx:${userId}:${identityId}`
  const pwSliceFailKey = (sliceId: string): string => `gs:rl:pw_slice:${sliceId}`
  const pwOldFailKey = (userId: string): string => `gs:rl:pw_old:${userId}`
  const pwIpFailKey = (ip: string): string => `gs:rl:pw_ip:${ipRlHash('pw-ip', ip)}`
  const resetOtpHashOf = (accountKey: string): string =>
    hmacSha256Hex(config.authPepper, `reset-otp:${accountKey}`)

  function normalizeTarget(
    provider: ActiveAuthProvider,
    rawIdentifier: unknown,
  ): { normalized: string; identifierHash: string; maskedTarget: string } {
    const raw = typeof rawIdentifier === 'string' ? rawIdentifier : ''
    if (provider === 'phone') {
      const normalized = normalizePhone(raw)
      if (!normalized) throw new DataError('请输入正确的 11 位手机号', 'invalid_input', 'phone')
      return {
        normalized,
        identifierHash: blindIdentifierHash(config.authPepper, 'phone', normalized),
        maskedTarget: maskPhone(normalized),
      }
    }
    const normalized = normalizeEmail(raw)
    if (!normalized) throw new DataError('请输入正确的邮箱地址', 'invalid_input', 'email')
    return {
      normalized,
      identifierHash: blindIdentifierHash(config.authPepper, 'email', normalized),
      maskedTarget: maskEmail(normalized),
    }
  }

  async function settleOverdueDeletions(queryable: Pool | PoolClient = pool): Promise<void> {
    const nowIso = iso()
    const overdue = await queryable.query<{ id: string }>(
      `SELECT id FROM users
       WHERE status = 'pending_deletion'
         AND deletion_scheduled_at IS NOT NULL
         AND deletion_scheduled_at <= $1::timestamptz`,
      [nowIso],
    )
    if (overdue.rows.length === 0) return

    for (const row of overdue.rows) {
      // M-3：级联删除前先收集该用户关联的非演示 post_images 键，删号成功后异步清理 RustFS 对象
      const mediaKeys = await collectUserMediaKeys(queryable, row.id)
      const deleted = await queryable.query<{ id: string }>(
        `DELETE FROM users
         WHERE id = $1
           AND status = 'pending_deletion'
           AND deletion_scheduled_at IS NOT NULL
           AND deletion_scheduled_at <= $2::timestamptz
         RETURNING id`,
        [row.id, nowIso],
      )
      if (deleted.rows.length > 0) {
        await revokeUserSessions(redis, row.id)
        await revokePasswordLoginTickets(row.id)
        if (mediaKeys.length > 0) void s3?.deleteObjects(mediaKeys)
      }
    }
  }

  async function getUserAndIdentities(
    userId: string,
    queryable: Pool | PoolClient = pool,
    forUpdate = false,
  ): Promise<{ user: UserRow; identities: IdentityRow[] } | null> {
    if (!UUID_PATTERN.test(userId)) return null
    const lock = forUpdate ? ' FOR UPDATE' : ''
    const uRes = await queryable.query<UserRow>(
      `SELECT * FROM users WHERE id = $1 AND is_demo = false${lock}`,
      [userId],
    )
    const user = uRes.rows[0]
    if (!user) return null
    const iRes = await queryable.query<IdentityRow>(
      `SELECT * FROM user_auth_identities WHERE user_id = $1 ORDER BY created_at ASC, id ASC`,
      [userId],
    )
    return { user, identities: iRes.rows }
  }

  async function findUserByIdentity(
    provider: ActiveAuthProvider,
    identifierHash: string,
    queryable: Pool | PoolClient = pool,
  ): Promise<{ user: UserRow; identities: IdentityRow[] } | null> {
    const res = await queryable.query<{ user_id: string }>(
      `SELECT i.user_id
       FROM user_auth_identities i
       JOIN users u ON u.id = i.user_id
       WHERE i.provider = $1 AND i.identifier_hash = $2 AND u.is_registered = true AND u.is_demo = false`,
      [provider, identifierHash],
    )
    const ownerId = res.rows[0]?.user_id
    if (!ownerId) return null
    return getUserAndIdentities(ownerId, queryable)
  }

  async function allocateRandomSliceId(client: PoolClient): Promise<string> {
    for (let attempt = 0; attempt < 16; attempt += 1) {
      const candidate = generateRandomSliceId(() => false)
      const exists = await client.query<{ id: string }>('SELECT id FROM users WHERE slice_id = $1', [candidate])
      if (exists.rows.length === 0) return candidate
    }
    throw new DataError('引力号分配繁忙，请稍后重试', 'internal')
  }

  async function revokePasswordLoginTickets(userId: string): Promise<void> {
    const otpKeys = await redis.smembers(pwOtpIdxKey(userId))
    const tx = redis.multi().del(pwOtpIdxKey(userId))
    for (const k of otpKeys) {
      if (k.startsWith('gs:otp:')) tx.del(k)
    }
    await tx.exec()
  }

  async function revokeRebindTicketsForIdentity(userId: string, identityId: string): Promise<void> {
    const idxKey = rebindTicketIdxKey(userId, identityId)
    const oldHash = await redis.get(idxKey)
    const tx = redis.multi().del(idxKey)
    if (oldHash) tx.del(rebindTicketKey(oldHash))
    await tx.exec()
  }

  /**
   * V1.3-3：Redis ZSet 指数退避锁（LEARNING §2）：
   * 120 分钟（2 小时）窗口内累计 5–7 次失败锁 5 分钟、8–9 次锁 15 分钟、≥10 次锁 30 分钟；
   * 窗口大于第 5→10 次累计锁定（45m）+ 第 10 次锁定（30m），确保 30 分钟档串行可达；
   * 每次仅清理过期元素后按最新失败时间计算剩余锁定期，无需额外状态键。
   */
  async function assertPasswordBackoffAllowed(sliceId: string, clientIp: string, nowMs: number): Promise<void> {
    const sliceKey = pwSliceFailKey(sliceId)
    const ipKey = pwIpFailKey(clientIp)
    await redis.zremrangebyscore(sliceKey, '-inf', nowMs - PASSWORD_LOGIN_BACKOFF_WINDOW_MS)
    const [entries, ipFails] = await Promise.all([
      redis.zrangebyscore(sliceKey, nowMs - PASSWORD_LOGIN_BACKOFF_WINDOW_MS, nowMs, 'WITHSCORES'),
      redis.gsSlidingWindow(ipKey, String(nowMs), String(PASSWORD_LOGIN_LOCK_MS), String(PASSWORD_LOGIN_IP_MAX_FAILURES), 'check', ''),
    ])
    if (ipFails >= PASSWORD_LOGIN_IP_MAX_FAILURES) {
      throw new DataError('密码错误次数过多，请 15 分钟后再试，或使用验证码登录 / 找回密码', 'rate_limited', 'password')
    }
    const failCount = Math.floor(entries.length / 2)
    if (failCount >= PASSWORD_LOGIN_MAX_FAILURES) {
      const lockMinutes = failCount >= 10 ? 30 : failCount >= 8 ? 15 : 5
      const lastFailMs = Number(entries[entries.length - 1] ?? 0)
      const remainingMs = lastFailMs + lockMinutes * 60_000 - nowMs
      if (remainingMs > 0) {
        const mins = Math.max(1, Math.ceil(remainingMs / 60_000))
        throw new DataError(
          `密码错误次数过多，请 ${mins} 分钟后再试，或使用验证码登录 / 找回密码`,
          'rate_limited',
          'password',
        )
      }
    }
  }

  async function recordPasswordBackoffFailure(sliceId: string, clientIp: string, nowMs: number): Promise<void> {
    const sliceKey = pwSliceFailKey(sliceId)
    const ipKey = pwIpFailKey(clientIp)
    const member = `${nowMs}:${generateOpaqueToken()}`
    await Promise.all([
      redis
        .multi()
        .zremrangebyscore(sliceKey, '-inf', nowMs - PASSWORD_LOGIN_BACKOFF_WINDOW_MS)
        .zadd(sliceKey, nowMs, member)
        .pexpire(sliceKey, PASSWORD_LOGIN_BACKOFF_WINDOW_MS)
        .exec(),
      redis.gsSlidingWindow(ipKey, String(nowMs), String(PASSWORD_LOGIN_LOCK_MS), String(PASSWORD_LOGIN_IP_MAX_FAILURES), 'record', member),
    ])
  }

  /** V1.3-3：解析忘记密码账号标识（引力号 / 邮箱 / 手机号），严格防存在性枚举 */
  async function resolveResetAccount(rawAccount: unknown): Promise<{
    accountKey: string
    found: { user: UserRow; identities: IdentityRow[] } | null
  }> {
    const raw = typeof rawAccount === 'string' ? rawAccount.trim() : ''
    if (!raw) {
      throw new DataError('请输入引力号、邮箱或手机号', 'invalid_input', 'sliceId')
    }
    const normSlice = normalizeSliceId(raw)
    if (isValidSliceId(normSlice)) {
      const accountKey = `slice:${hmacSha256Hex(config.authPepper, `reset-slice:${normSlice}`)}`
      const res = await pool.query<{ id: string }>(
        `SELECT id FROM users WHERE slice_id = $1 AND is_registered = true AND is_demo = false`,
        [normSlice],
      )
      const userId = res.rows[0]?.id
      const found = userId ? await getUserAndIdentities(userId) : null
      return { accountKey, found }
    }
    const normEmail = normalizeEmail(raw)
    if (normEmail) {
      const identifierHash = blindIdentifierHash(config.authPepper, 'email', normEmail)
      return {
        accountKey: `email:${identifierHash}`,
        found: await findUserByIdentity('email', identifierHash),
      }
    }
    const normPhone = normalizePhone(raw)
    if (normPhone) {
      const identifierHash = blindIdentifierHash(config.authPepper, 'phone', normPhone)
      return {
        accountKey: `phone:${identifierHash}`,
        found: await findUserByIdentity('phone', identifierHash),
      }
    }
    throw new DataError('请输入正确的引力号、邮箱或手机号', 'invalid_input', 'sliceId')
  }

  function validateCodeFormat(rawCode: unknown): string {
    const trimmed = typeof rawCode === 'string' ? rawCode.trim() : ''
    if (!/^\d{6}$/.test(trimmed)) {
      throw new DataError('请输入 6 位数字验证码', 'invalid_input', 'code')
    }
    return trimmed
  }

  async function verifyAndConsumeOtp(
    provider: ActiveAuthProvider,
    identifierHash: string,
    purpose: AuthCodePurpose,
    rawCode: unknown,
    expectedVisitorId = '',
    options: { peek?: boolean } = {},
  ): Promise<void> {
    const trimmed = validateCodeFormat(rawCode)
    const key = otpKey(provider, identifierHash, purpose)
    const targetKey = identityTargetKey(provider, identifierHash)
    const expectedHash = otpDigestHash(config.otpPepper, purpose, provider, identifierHash, trimmed)
    const status = await redis.gsVerifyConsumeOtp(
      key,
      otpCoolUnconsumedKey(targetKey),
      String(now()),
      String(AUTH_CODE_MAX_ATTEMPTS),
      expectedHash,
      expectedVisitorId,
      options.peek ? 'peek' : '',
    )
    if (status === 'OK') return
    if (status === 'EXPIRED') {
      throw new DataError('验证码已过期，请重新获取', 'invalid_input', 'code')
    }
    if (status === 'LOCKED') {
      throw new DataError('验证码错误次数过多，请重新获取', 'invalid_input', 'code')
    }
    throw new DataError('验证码错误，请核对后重试', 'invalid_input', 'code')
  }

  async function dispatchOtp(payload: {
    purpose: AuthCodePurpose
    provider: ActiveAuthProvider
    target: string
    maskedTarget: string
    code: string
    expiresAt: string
  }): Promise<void> {
    if (payload.provider === 'phone') {
      if (otpObserver) {
        await otpObserver(payload)
        return
      }
      // V1.3-5 方案 B：验证码已由本函数上游生成并以哈希入 Redis，这里只负责经阿里云下发
      if (smsSender) {
        await sendSmsWithinBudget(smsSender, payload.target, payload.code, payload.purpose)
        return
      }
      throw new DataError('手机号验证暂未开放，请先使用邮箱验证', 'not_implemented')
    }
    if (otpObserver) {
      await otpObserver(payload)
      if (!mailer) return
    }
    if (mailer) {
      await sendEmailWithinBudget(mailer, payload.target, payload.code, payload.purpose)
      return
    }
    throw new DataError('邮件投递服务暂不可用，请稍后重试', 'unavailable')
  }

  async function mergeGuestTx(
    client: PoolClient,
    guestId: string,
    targetId: string,
  ): Promise<{ guestId: string; orphanMediaKeys: string[] } | null> {
    if (!UUID_PATTERN.test(guestId) || guestId === targetId) return null
    const orderedIds = guestId < targetId ? [guestId, targetId] : [targetId, guestId]
    const locked = await client.query<UserRow>(
      `SELECT * FROM users WHERE id = ANY($1::uuid[]) ORDER BY id ASC FOR UPDATE`,
      [orderedIds],
    )
    const guestRow = locked.rows.find((r) => r.id === guestId)
    const targetRow = locked.rows.find((r) => r.id === targetId)
    if (!guestRow || !targetRow || guestRow.is_demo || guestRow.is_registered) return null

    const nextAgeConfirmedAt = targetRow.age_confirmed_at ?? guestRow.age_confirmed_at
    const nextAvatarUrl = targetRow.avatar_url ?? guestRow.avatar_url
    // 若正式号无自定义头像而继承游客的 RustFS 头像，须先过户 post_images 避免级联 DELETE 误删头像资源
    const inheritedAvatarMediaId = !targetRow.avatar_url ? extractApiAvatarImageId(guestRow.avatar_url) : null
    if (inheritedAvatarMediaId) {
      await client.query(
        `UPDATE post_images SET uploader_id = $1 WHERE id = $2 AND uploader_id = $3 AND post_id IS NULL`,
        [targetId, inheritedAvatarMediaId, guestId],
      )
    }
    const orphanMediaKeys = await collectUserMediaKeys(client, guestId)

    // 迁移游客的关注关系、隐私与通知设置、组局足迹与成就（跳过自关注与双向拉黑）
    await client.query(
      `INSERT INTO follows (follower_id, followee_id, created_at)
       SELECT CASE WHEN f.follower_id = $1 THEN $2 ELSE f.follower_id END AS new_follower,
              CASE WHEN f.followee_id = $1 THEN $2 ELSE f.followee_id END AS new_followee,
              f.created_at
       FROM follows f
       WHERE (f.follower_id = $1 OR f.followee_id = $1)
         AND NOT (f.follower_id = $1 AND f.followee_id = $2)
         AND NOT (f.follower_id = $2 AND f.followee_id = $1)
         AND NOT EXISTS (
           SELECT 1 FROM blocks b
           WHERE (b.blocker_id = $2 AND b.blocked_id = (CASE WHEN f.follower_id = $1 THEN f.followee_id ELSE f.follower_id END))
              OR (b.blocker_id = (CASE WHEN f.follower_id = $1 THEN f.followee_id ELSE f.follower_id END) AND b.blocked_id = $2)
         )
       ON CONFLICT (follower_id, followee_id) DO UPDATE
         SET created_at = LEAST(follows.created_at, EXCLUDED.created_at)`,
      [guestId, targetId],
    )
    await client.query(
      `INSERT INTO user_privacy_settings (user_id, hide_follow_lists, hide_from_nickname_search, personalize_enabled, updated_at)
       SELECT $2, hide_follow_lists, hide_from_nickname_search, personalize_enabled, updated_at
       FROM user_privacy_settings WHERE user_id = $1
       ON CONFLICT (user_id) DO UPDATE
         SET hide_follow_lists = user_privacy_settings.hide_follow_lists OR EXCLUDED.hide_follow_lists,
             hide_from_nickname_search = user_privacy_settings.hide_from_nickname_search OR EXCLUDED.hide_from_nickname_search,
             personalize_enabled = user_privacy_settings.personalize_enabled AND EXCLUDED.personalize_enabled`,
      [guestId, targetId],
    )
    await client.query(
      `INSERT INTO user_notification_settings (user_id, mute_comments, mute_reactions, mute_follows, mute_conversions, mute_system, updated_at)
       SELECT $2, mute_comments, mute_reactions, mute_follows, mute_conversions, mute_system, updated_at
       FROM user_notification_settings WHERE user_id = $1
       ON CONFLICT (user_id) DO NOTHING`,
      [guestId, targetId],
    )
    await client.query(
      `INSERT INTO user_achievements (user_id, key, unlocked_at)
       SELECT $2, key, unlocked_at FROM user_achievements WHERE user_id = $1
       ON CONFLICT (user_id, key) DO UPDATE
         SET unlocked_at = LEAST(user_achievements.unlocked_at, EXCLUDED.unlocked_at)`,
      [guestId, targetId],
    )
    await client.query(
      `INSERT INTO user_meetups (id, room_id, signal_id, slice, a_id, b_id, source_post_id, met_at)
       SELECT gen_random_uuid(),
              um.room_id,
              um.signal_id,
              um.slice,
              LEAST(CASE WHEN um.a_id = $1 THEN $2 ELSE um.a_id END, CASE WHEN um.b_id = $1 THEN $2 ELSE um.b_id END),
              GREATEST(CASE WHEN um.a_id = $1 THEN $2 ELSE um.a_id END, CASE WHEN um.b_id = $1 THEN $2 ELSE um.b_id END),
              um.source_post_id,
              um.met_at
       FROM user_meetups um
       WHERE (um.a_id = $1 OR um.b_id = $1)
         AND (CASE WHEN um.a_id = $1 THEN um.b_id ELSE um.a_id END) <> $2
         AND NOT EXISTS (
           SELECT 1 FROM blocks b
           WHERE (b.blocker_id = $2 AND b.blocked_id = (CASE WHEN um.a_id = $1 THEN um.b_id ELSE um.a_id END))
              OR (b.blocker_id = (CASE WHEN um.a_id = $1 THEN um.b_id ELSE um.a_id END) AND b.blocked_id = $2)
         )
       ON CONFLICT (room_id, a_id, b_id) DO NOTHING`,
      [guestId, targetId],
    )
    await client.query(`DELETE FROM direct_conversations WHERE a_id = $1 OR b_id = $1`, [guestId])

    const nextBio = targetRow.bio || guestRow.bio
    await client.query(
      `UPDATE users
       SET age_confirmed_at = COALESCE($2::timestamptz, age_confirmed_at),
           avatar_url = COALESCE($3, avatar_url),
           bio = $4,
           updated_at = $5::timestamptz
       WHERE id = $1`,
      [targetId, toIso(nextAgeConfirmedAt), nextAvatarUrl, nextBio, iso()],
    )
    await client.query(`DELETE FROM users WHERE id = $1 AND is_registered = false`, [guestId])
    // 合并后若已有互关或搭子且存在待回复私信请求，立即升档为正常会话（code-v1.1-3 L-4 / DATA §36.3）
    await client.query(
      `UPDATE direct_conversations dc
       SET status = 'normal', ignored_by_recipient_at = NULL
       WHERE dc.status = 'request'
         AND (dc.a_id = $1 OR dc.b_id = $1)
         AND (
           EXISTS (SELECT 1 FROM buddies bd WHERE bd.a_id = dc.a_id AND bd.b_id = dc.b_id)
           OR (
             EXISTS (SELECT 1 FROM follows f1 WHERE f1.follower_id = dc.a_id AND f1.followee_id = dc.b_id)
             AND EXISTS (SELECT 1 FROM follows f2 WHERE f2.follower_id = dc.b_id AND f2.followee_id = dc.a_id)
           )
         )`,
      [targetId],
    )
    return { guestId, orphanMediaKeys }
  }

  async function loginExistingAccountTx(
    ownerId: string,
    options: { ageConfirmed?: boolean; guestVisitorId?: string | null; mergeGuestData?: boolean },
  ): Promise<AuthenticateResult> {
    const nowIso = iso()
    let migratedGuestId: string | null = null
    let orphanMediaKeys: string[] = []
    let restoredFromDeletion = false

    const result = await withTransaction(pool, async (client) => {
      const found = await getUserAndIdentities(ownerId, client, true)
      if (!found || !found.user.is_registered) {
        throw new DataError('身份校验失败，请重新进入', 'unauthorized')
      }
      const user = found.user
      if (user.status === 'pending_deletion') {
        restoredFromDeletion = true
        await client.query(
          `UPDATE users
           SET status = 'active',
               deletion_requested_at = NULL,
               deletion_scheduled_at = NULL,
               updated_at = $2::timestamptz
           WHERE id = $1`,
          [user.id, nowIso],
        )
      }
      if (options.ageConfirmed === true && !user.age_confirmed_at) {
        await client.query(
          `UPDATE users SET age_confirmed_at = $2::timestamptz, updated_at = $2::timestamptz WHERE id = $1`,
          [user.id, nowIso],
        )
      }
      const guestId = typeof options.guestVisitorId === 'string' && options.guestVisitorId ? options.guestVisitorId : null
      if (guestId && guestId !== user.id && options.mergeGuestData !== false) {
        const merged = await mergeGuestTx(client, guestId, user.id)
        if (merged) {
          migratedGuestId = merged.guestId
          orphanMediaKeys = merged.orphanMediaKeys
        }
      }
      const refreshed = (await getUserAndIdentities(user.id, client))!
      return {
        account: toAccountView(refreshed.user, refreshed.identities, now()),
        isNewAccount: false,
        restoredFromDeletion,
        migratedFromVisitorId: migratedGuestId,
      }
    })

    if (migratedGuestId) {
      await revokeUserSessions(redis, migratedGuestId)
      void markRecommendProfileDirty(redis, result.account.id)
    }
    if (orphanMediaKeys.length > 0) {
      void s3?.deleteObjects(orphanMediaKeys)
    }
    return result
  }

  return {
    async ensureVisitor(
      input: EnsureVisitorInput = {},
      authenticatedVisitorId: string | null = null,
    ): Promise<{ visitor: Visitor; isRegistered: boolean }> {
      await settleOverdueDeletions()
      if (input.id !== undefined && (typeof input.id !== 'string' || !UUID_PATTERN.test(input.id))) {
        throw new DataError('访客 ID 格式无效', 'invalid_input')
      }

      if (input.id) {
        const existing = await getUserAndIdentities(input.id)
        if (existing) {
          if (!authenticatedVisitorId || authenticatedVisitorId !== existing.user.id) {
            throw new DataError('身份校验失败，请重新进入', 'unauthorized')
          }
          if (input.ageConfirmedAt && !existing.user.age_confirmed_at) {
            const parsedMs = Date.parse(input.ageConfirmedAt)
            if (!Number.isNaN(parsedMs)) {
              const confirmedIso = new Date(parsedMs).toISOString()
              await pool.query(
                `UPDATE users SET age_confirmed_at = $2::timestamptz, updated_at = $3::timestamptz WHERE id = $1`,
                [existing.user.id, confirmedIso, iso()],
              )
              existing.user.age_confirmed_at = confirmedIso
            }
          }
          return { visitor: toVisitorView(existing.user), isRegistered: existing.user.is_registered }
        }
      }

      const id = input.id ?? crypto.randomUUID()
      const given = typeof input.name === 'string' ? input.name.trim() : ''
      const name = given ? checkVisitorName(given) : pickRandomName()
      const avatarSeed =
        typeof input.avatarSeed === 'string' && AVATAR_SEED_SAFE.test(input.avatarSeed)
          ? input.avatarSeed
          : newAvatarSeed()
      let ageConfirmedAt: string | null = null
      if (typeof input.ageConfirmedAt === 'string' && input.ageConfirmedAt.trim() !== '') {
        const ms = Date.parse(input.ageConfirmedAt)
        if (Number.isNaN(ms)) throw new DataError('年龄确认时间无效', 'invalid_input')
        ageConfirmedAt = new Date(ms).toISOString()
      }
      const createdIso = iso()

      const inserted = await pool.query<UserRow>(
        `INSERT INTO users (
           id, is_registered, status, slice_id, name, avatar_seed, avatar_url, bio,
           age_confirmed_at, is_demo, created_at, updated_at
         ) VALUES ($1, false, 'guest', NULL, $2, $3, NULL, '', $4::timestamptz, false, $5::timestamptz, $5::timestamptz)
         ON CONFLICT (id) DO NOTHING
         RETURNING *`,
        [id, name, avatarSeed, ageConfirmedAt, createdIso],
      )
      if (inserted.rows[0]) {
        return { visitor: toVisitorView(inserted.rows[0]), isRegistered: false }
      }
      const raceFound = await getUserAndIdentities(id)
      if (!raceFound) throw new DataError('创建访客失败，请稍后重试', 'internal')
      if (!authenticatedVisitorId || authenticatedVisitorId !== raceFound.user.id) {
        throw new DataError('身份校验失败，请重新进入', 'unauthorized')
      }
      return { visitor: toVisitorView(raceFound.user), isRegistered: raceFound.user.is_registered }
    },

    async getVisitor(visitorId: string, viewerId?: string): Promise<Visitor | null> {
      await settleOverdueDeletions()
      if (viewerId) await requireActiveUser(pool, viewerId)
      const found = await getUserAndIdentities(visitorId)
      return found ? toVisitorView(found.user) : null
    },

    async updateVisitorName(visitorId: string, rawName: string): Promise<Visitor> {
      await settleOverdueDeletions()
      const nowMs = now()
      const nowIso = new Date(nowMs).toISOString()
      const nextName = checkVisitorName(rawName)

      return withTransaction(pool, async (client) => {
        const found = await getUserAndIdentities(visitorId, client, true)
        if (!found) throw new DataError('身份校验失败，请重新进入', 'unauthorized')
        const user = found.user
        if (!user.is_registered) {
          throw new DataError('请先登录正式账号', 'auth_required')
        }
        if (user.status === 'pending_deletion') {
          throw new DataError('账号正在注销冷静期，撤销注销后才能修改资料', 'forbidden')
        }
        const changedAt = parseNicknameChangedAt(user.nickname_changed_at)
        if (nextName !== user.name) {
          if (user.is_registered) {
            const quota = computeNicknameQuota(true, changedAt, nowMs)
            if (quota.remaining <= 0) {
              throw new DataError('昵称 30 天内最多修改 2 次，请稍后再试', 'rate_limited', 'name')
            }
            changedAt.push(nowIso)
          }
          const updated = await client.query<UserRow>(
            `UPDATE users
             SET name = $2, nickname_changed_at = $3::jsonb, updated_at = $4::timestamptz
             WHERE id = $1
             RETURNING *`,
            [user.id, nextName, JSON.stringify(changedAt), nowIso],
          )
          return toVisitorView(updated.rows[0]!)
        }
        return toVisitorView(user)
      })
    },

    async getAccount(visitorId: string): Promise<AccountView | null> {
      await settleOverdueDeletions()
      const found = await getUserAndIdentities(visitorId)
      if (!found) return null
      return toAccountView(found.user, found.identities, now())
    },

    async sendAuthCode(
      input: SendAuthCodeInput,
      authenticatedVisitorId: string | null,
      clientIp = '',
    ): Promise<SendAuthCodeResult> {
      await settleOverdueDeletions()
      if (typeof input !== 'object' || input === null) {
        throw new DataError('请求内容无效', 'invalid_input')
      }
      const purpose = input.purpose
      if (typeof purpose !== 'string' || !(AUTH_CODE_PURPOSES as readonly string[]).includes(purpose)) {
        throw new DataError('验证码用途无效', 'invalid_input')
      }

      // V1.3-3：忘记密码防枚举分支——支持引力号 / 邮箱 / 手机号，IP + 账号哈希双限频，存在与否均返回相同 200 结构
      if (purpose === 'reset_password') {
        const nowMs = now()
        // V1.3-4（code-v1.3-4a Medium 1）：IP 限频先于账号查找——被限频的 429 不再经过「命中账号多查库」的路径，
        // 攻击者无法拿限频响应反复取样存在性时序
        const ipRl = await consumeWindow(`gs:rl:reset_ip:${ipRlHash('reset-ip', clientIp)}`, HOUR_MS, 20)
        if (!ipRl.ok) {
          throw new DataError('发送太频繁，请稍后再试', 'rate_limited', 'code')
        }
        // V1.3-5（code-v1.3-5 H-1）：手机号通道开放时，找回密码同样消耗单 IP 短信额度。无条件消耗（不看账号是否存在、
        // 绑的是邮箱还是手机），限频响应因此与账号状态无关，不构成存在性侧信道
        if (!config.authEmailOnly && smsSender) {
          await assertSmsIpBudget(clientIp)
        }
        // V1.3-6b（code-v1.3-6b H-1）：邮件通道同理，按「配置里有没有邮件通道」无条件消耗单 IP 邮箱额度，
        // 不看账号是否存在、绑的是什么，限频响应与账号状态无关
        if (mailer) {
          await assertEmailIpBudget(clientIp)
        }
        const { accountKey, found } = await resolveResetAccount(input.account)
        const expiresAtMs = nowMs + AUTH_CODE_TTL_MS
        const expiresAt = new Date(expiresAtMs).toISOString()
        const resetHash = resetOtpHashOf(accountKey)

        // 选择目标渠道：authEmailOnly 开启时优先/仅选 email，否则优先 email 其次 phone
        const activeBound = found
          ? found.identities.find((item) => item.provider === 'email') ??
            (!config.authEmailOnly ? found.identities.find((item) => item.provider === 'phone') : undefined)
          : undefined
        const effectiveProvider: ActiveAuthProvider = activeBound && isActiveAuthProvider(activeBound.provider) ? activeBound.provider : 'email'
        const targetKey = `reset:${accountKey}`
        const challengeRedisKey = otpKey(effectiveProvider, resetHash, 'reset_password')
        const code = generateSixDigitCode()
        const codeHash = otpDigestHash(config.otpPepper, 'reset_password', effectiveProvider, resetHash, code)

        const status = await redis.gsIssueOtp(
          otpCoolUnconsumedKey(targetKey),
          otpCoolPurposeKey(effectiveProvider, resetHash, 'reset_password'),
          otpHourlyKey(targetKey),
          found && activeBound ? challengeRedisKey : `gs:otp_noop:${resetHash}`,
          pwOtpIdxKey(found?.user.id || '_'),
          String(nowMs),
          String(AUTH_CODE_COOLDOWN_SECONDS * 1000),
          String(60 * 60 * 1000),
          String(AUTH_CODE_HOURLY_LIMIT),
          String(AUTH_CODE_TTL_MS),
          String(expiresAtMs),
          codeHash,
          found?.user.id || '',
          `${nowMs}:${generateOpaqueToken()}`,
          found && activeBound ? '1' : '0',
          challengeRedisKey,
        )
        if (status === 'RATE_LIMITED') {
          throw new DataError('发送太频繁，请稍后再试', 'rate_limited', 'code')
        }

        // V1.3-4（收口 code-v1.3-3 M-2，上线前必修）：找回密码发码绝不 await 外网投递。
        // 账号存在时若等待 SMTP 握手（百毫秒至秒级），而不存在时立即返回，响应耗时差就成了账号存在性侧信道；
        // 改为先返回统一结构、后台投递，失败只记脱敏告警（不含邮箱、验证码、账号）。
        // otpObserver 只在测试进程注入（进程内同步收集），仍同步调用，保证测试能立刻拿到验证码。
        if (found && activeBound && isActiveAuthProvider(activeBound.provider)) {
          if (activeBound.provider !== 'phone' || otpObserver || smsSender) {
            const plainDeliveryTarget = decryptText(config.encKeyHex, activeBound.identifier_enc)
            const payload = {
              purpose: 'reset_password' as const,
              provider: activeBound.provider,
              target: plainDeliveryTarget,
              maskedTarget: activeBound.masked_identifier,
              code,
              expiresAt,
            }
            if (otpObserver) await otpObserver(payload)
            if (mailer && payload.provider === 'email') {
              void sendEmailWithinBudget(mailer, payload.target, payload.code, payload.purpose).catch(() => {
                logger?.warn({ purpose: 'reset_password' }, 'otp_delivery_failed')
              })
            }
            // 手机号同理后台投递（不 await，避免外网耗时差泄露账号存在性）；已被 otpObserver 接管时不重复外发
            if (smsSender && !otpObserver && payload.provider === 'phone') {
              void sendSmsWithinBudget(smsSender, payload.target, payload.code, payload.purpose).catch(() => {
                logger?.warn({ purpose: 'reset_password' }, 'otp_delivery_failed')
              })
            }
          }
        }

        return {
          maskedTarget: '已绑定邮箱或手机号',
          expiresAt,
          cooldownSeconds: AUTH_CODE_COOLDOWN_SECONDS,
        }
      }

      const provider = requireActiveProvider(input.provider)
      const shouldLimitSmsIp = provider === 'phone' && !config.authEmailOnly && Boolean(smsSender || otpObserver)
      const consumeIpBudget = async () => {
        if (shouldLimitSmsIp) await assertSmsIpBudget(clientIp)
        if (provider === 'email') await assertEmailIpBudget(clientIp)
      }
      // V1.4-6a（收口 code-v1.3-6b-register L-1）：冲突检查前先做只读 check（满额立返 429 守住防枚举）；
      // 命中冲突时消耗 1 次（防借冲突无限探测），命中同目标 60s 冷却时不扣 IP 额度，真正发码成功再扣减。
      if (shouldLimitSmsIp) {
        await checkSmsIpBudget(clientIp)
      }
      if (provider === 'email') {
        await checkEmailIpBudget(clientIp)
      }
      if (
        purpose === 'login_or_register' ||
        purpose === 'upgrade' ||
        purpose === 'bind' ||
        purpose === 'rebind_bind_new'
      ) {
        assertProviderAllowedForWrite(provider)
      }

      let identifierHash: string
      let maskedTarget: string
      let plainDeliveryTarget: string
      let challengeVisitorId = ''

      if (
        purpose === 'rebind_verify_old' ||
        purpose === 'unbind' ||
        purpose === 'delete_account' ||
        purpose === 'set_password' ||
        purpose === 'change_password'
      ) {
        if (!authenticatedVisitorId || !input.visitorId || input.visitorId !== authenticatedVisitorId) {
          throw new DataError('身份校验失败，请重新进入', 'unauthorized')
        }
        const found = await getUserAndIdentities(authenticatedVisitorId)
        if (!found) throw new DataError('身份校验失败，请重新进入', 'unauthorized')
        const { user, identities } = found
        if (!user.is_registered) {
          if (purpose === 'delete_account') {
            throw new DataError('当前为游客身份，无需注销正式账号', 'invalid_input')
          }
          throw new DataError('请先升级为正式账号', 'forbidden')
        }
        if (purpose === 'delete_account' && user.status === 'pending_deletion') {
          throw new DataError('账号已处于注销冷静期', 'conflict')
        }
        if (user.status === 'pending_deletion' && purpose !== 'delete_account') {
          throw new DataError('账号处于注销冷静期，请先撤销注销申请', 'conflict')
        }
        if (purpose === 'change_password' && !user.password_hash) {
          throw new DataError('尚未设置登录密码，请先设置密码', 'conflict')
        }
        let bound: IdentityRow | undefined
        if (typeof input.identityId === 'string' && input.identityId) {
          bound = identities.find((item) => item.id === input.identityId)
          if (bound && bound.provider !== provider) {
            throw new DataError('未找到对应的绑定方式', 'not_found')
          }
        } else if (typeof input.identifier === 'string' && input.identifier) {
          const parsed = normalizeTarget(provider, input.identifier)
          bound = identities.find((item) => item.provider === provider && item.identifier_hash === parsed.identifierHash)
        }
        if (!bound) {
          throw new DataError('未找到对应的绑定方式', 'not_found')
        }
        if (!isActiveAuthProvider(bound.provider)) {
          throw new DataError('该登录方式将在后续版本开放', 'not_implemented')
        }
        if (purpose === 'unbind' && identities.length <= 1) {
          throw new DataError('至少保留一种登录方式，无法解绑', 'conflict')
        }
        identifierHash = bound.identifier_hash
        maskedTarget = bound.masked_identifier
        plainDeliveryTarget = decryptText(config.encKeyHex, bound.identifier_enc)
        challengeVisitorId = user.id
      } else {
        let senderUser: { user: UserRow; identities: IdentityRow[] } | null = null
        if (purpose === 'upgrade' || purpose === 'bind' || purpose === 'rebind_bind_new') {
          if (!authenticatedVisitorId || !input.visitorId || input.visitorId !== authenticatedVisitorId) {
            throw new DataError('请先登录后再操作', 'unauthorized')
          }
          senderUser = await getUserAndIdentities(authenticatedVisitorId)
          if (!senderUser) {
            throw new DataError('请先登录后再操作', 'unauthorized')
          }
          challengeVisitorId = senderUser.user.id
        }

        const parsed = normalizeTarget(provider, input.identifier)
        plainDeliveryTarget = parsed.normalized
        identifierHash = parsed.identifierHash
        maskedTarget = parsed.maskedTarget
        const existingOwner = await findUserByIdentity(provider, identifierHash)

        if (purpose === 'upgrade') {
          if (senderUser!.user.is_registered) {
            throw new DataError('当前已是正式账号', 'conflict')
          }
          if (existingOwner) {
            await consumeIpBudget()
            throw new DataError(
              provider === 'phone'
                ? '该手机号已绑定其他账号，可直接登录并合并本机数据'
                : '该邮箱已绑定其他账号，可直接登录并合并本机数据',
              'conflict',
              provider,
            )
          }
        } else if (purpose === 'bind') {
          if (!senderUser!.user.is_registered) {
            throw new DataError('请先升级为正式账号', 'forbidden')
          }
          if (senderUser!.user.status === 'pending_deletion') {
            throw new DataError('账号处于注销冷静期，请先撤销注销申请', 'conflict')
          }
          if (senderUser!.identities.some((item) => item.provider === provider)) {
            throw new DataError('已绑定该类型登录方式，请使用换绑', 'conflict')
          }
          if (existingOwner) {
            await consumeIpBudget()
            throw new DataError(
              provider === 'phone' ? '该手机号已被其他账号绑定' : '该邮箱已被其他账号绑定',
              'conflict',
              provider,
            )
          }
        } else if (purpose === 'rebind_bind_new') {
          if (!senderUser!.user.is_registered) {
            throw new DataError('请先升级为正式账号', 'forbidden')
          }
          if (senderUser!.user.status === 'pending_deletion') {
            throw new DataError('账号处于注销冷静期，请先撤销注销申请', 'conflict')
          }
          if (existingOwner && existingOwner.user.id === senderUser!.user.id) {
            throw new DataError(
              provider === 'phone' ? '新号码不能与当前绑定相同' : '新邮箱不能与当前绑定相同',
              'conflict',
              provider,
            )
          }
          if (existingOwner) {
            await consumeIpBudget()
            throw new DataError(
              provider === 'phone' ? '该手机号已被其他账号绑定' : '该邮箱已被其他账号绑定',
              'conflict',
              provider,
            )
          }
        }
      }

      if (provider === 'phone' && !otpObserver && !smsSender) {
        throw new DataError('手机号验证暂未开放，请先使用邮箱验证', 'not_implemented')
      }

      // V1.4-6a（收口 code-v1.3-6b-register L-2）：写入 60s 冷却前先只读核对全站日帽，已满直接 unavailable
      await checkDailyChannelBudget(provider)

      const nowMs = now()
      const expiresAtMs = nowMs + AUTH_CODE_TTL_MS
      const expiresAt = new Date(expiresAtMs).toISOString()
      const code = generateSixDigitCode()
      const codeHash = otpDigestHash(config.otpPepper, purpose, provider, identifierHash, code)
      const targetKey = identityTargetKey(provider, identifierHash)
      const challengeRedisKey = otpKey(provider, identifierHash, purpose)

      const otpMember = `${nowMs}:${generateOpaqueToken()}`
      const status = await redis.gsIssueOtp(
        otpCoolUnconsumedKey(targetKey),
        otpCoolPurposeKey(provider, identifierHash, purpose),
        otpHourlyKey(targetKey),
        challengeRedisKey,
        pwOtpIdxKey(challengeVisitorId || '_'),
        String(nowMs),
        String(AUTH_CODE_COOLDOWN_SECONDS * 1000),
        String(60 * 60 * 1000),
        String(AUTH_CODE_HOURLY_LIMIT),
        String(AUTH_CODE_TTL_MS),
        String(expiresAtMs),
        codeHash,
        challengeVisitorId,
        otpMember,
        '0',
        challengeRedisKey,
      )

      if (status === 'RATE_LIMITED') {
        throw new DataError('发送太频繁，请稍后再试', 'rate_limited', 'code')
      }

      // 冷却与目标小时窗均通过后才扣除单 IP 额度（连点重发不白耗额度）；
      // code-v1.4-6a M-1：若并发绕过前置只读 check 致 consumeIpBudget() 拒绝，立即回滚刚写入的冷却、小时窗成员与未下发 OTP
      try {
        await consumeIpBudget()
      } catch (err) {
        await Promise.all([
          redis.del(otpCoolUnconsumedKey(targetKey), otpCoolPurposeKey(provider, identifierHash, purpose), challengeRedisKey),
          redis.zrem(otpHourlyKey(targetKey), otpMember),
        ]).catch(() => undefined)
        throw err
      }

      await dispatchOtp({
        purpose,
        provider,
        target: plainDeliveryTarget,
        maskedTarget,
        code,
        expiresAt,
      })

      return {
        maskedTarget,
        expiresAt,
        cooldownSeconds: AUTH_CODE_COOLDOWN_SECONDS,
      }
    },

    async authenticateWithCode(input: AuthenticateWithCodeInput, clientIp = ''): Promise<AuthenticateResult> {
      await settleOverdueDeletions()
      if (typeof input !== 'object' || input === null) {
        throw new DataError('请求内容无效', 'invalid_input')
      }
      if (input.adminReservedSliceId !== undefined && input.adminReservedSliceId !== null && input.adminReservedSliceId !== '') {
        throw new DataError('无管理员权限', 'forbidden', 'sliceId')
      }
      const provider = requireActiveProvider(input.provider)
      assertProviderAllowedForWrite(provider)
      const { normalized, identifierHash, maskedTarget } = normalizeTarget(provider, input.identifier)
      validateCodeFormat(input.code)

      const existingOwner = await findUserByIdentity(provider, identifierHash)
      if (existingOwner) {
        await verifyAndConsumeOtp(provider, identifierHash, 'login_or_register', input.code)
        // 收口 code-v1.2-7 M-3：封禁校验前置至合并游客与吊销旧会话之前
        if (assertNotBanned) {
          await assertNotBanned(existingOwner.user.id)
        }
        return loginExistingAccountTx(existingOwner.user.id, {
          ageConfirmed: input.ageConfirmed,
          guestVisitorId: input.guestVisitorId,
          mergeGuestData: input.mergeGuestData,
        })
      }

      const guestId = typeof input.guestVisitorId === 'string' && input.guestVisitorId ? input.guestVisitorId : null
      const guestCandidate = guestId && input.mergeGuestData !== false ? await getUserAndIdentities(guestId) : null
      const upgradableGuest =
        guestCandidate && !guestCandidate.user.is_demo && !guestCandidate.user.is_registered ? guestCandidate.user : null

      const isAdult = input.ageConfirmed === true || Boolean(upgradableGuest?.age_confirmed_at)
      if (!isAdult) {
        throw new DataError('请先确认年满 18 岁', 'invalid_input')
      }

      // 先核验 OTP 再核验邀请码，避免在未验证邮箱归属前借邀请码错误探测目标邮箱是否已注册
      await verifyAndConsumeOtp(provider, identifierHash, 'login_or_register', input.code)
      const inviteCode = await parseRequiredInviteCode(input.inviteCode, clientIp)
      // V1.4-6a：事务前只读检查单 IP 日注册额度，确认无并发 raceOwner 后在事务内真正扣减，避免冲突白占额度
      await checkRegisterIpBudget(clientIp)

      const nowIso = iso()
      const encrypted = encryptText(config.encKeyHex, normalized)

      return withTransaction(pool, async (client) => {
        // 并发兜底：事务内复核是否刚被并发请求注册
        const raceOwner = await findUserByIdentity(provider, identifierHash, client)
        if (raceOwner) {
          throw new DataError(
            provider === 'phone' ? '该手机号已被其他账号绑定' : '该邮箱已被其他账号绑定',
            'conflict',
            provider,
          )
        }
        await assertRegisterIpBudget(clientIp)

        const allocatedSliceId = await allocateRandomSliceId(client)
        let targetUserId: string
        let migratedFromVisitorId: string | null = null

        if (upgradableGuest) {
          const lockedGuest = await getUserAndIdentities(upgradableGuest.id, client, true)
          if (lockedGuest && !lockedGuest.user.is_registered) {
            targetUserId = lockedGuest.user.id
            migratedFromVisitorId = lockedGuest.user.id
            await client.query(
              `UPDATE users
               SET is_registered = true,
                   status = 'active',
                   slice_id = $2,
                   age_confirmed_at = COALESCE(age_confirmed_at, $3::timestamptz),
                   deletion_requested_at = NULL,
                   deletion_scheduled_at = NULL,
                   updated_at = $3::timestamptz
               WHERE id = $1`,
              [targetUserId, allocatedSliceId, nowIso],
            )
          } else {
            targetUserId = crypto.randomUUID()
            await client.query(
              `INSERT INTO users (
                 id, is_registered, status, slice_id, name, avatar_seed, avatar_url, bio,
                 age_confirmed_at, is_demo, created_at, updated_at
               ) VALUES ($1, true, 'active', $2, $3, $4, NULL, '', $5::timestamptz, false, $5::timestamptz, $5::timestamptz)`,
              [targetUserId, allocatedSliceId, pickRandomName(), newAvatarSeed(), nowIso],
            )
          }
        } else {
          targetUserId = crypto.randomUUID()
          await client.query(
            `INSERT INTO users (
               id, is_registered, status, slice_id, name, avatar_seed, avatar_url, bio,
               age_confirmed_at, is_demo, created_at, updated_at
             ) VALUES ($1, true, 'active', $2, $3, $4, NULL, '', $5::timestamptz, false, $5::timestamptz, $5::timestamptz)`,
            [targetUserId, allocatedSliceId, pickRandomName(), newAvatarSeed(), nowIso],
          )
        }

        if (inviteCode) {
          await redeemInviteCodeInTx(client, inviteCode, targetUserId, clientIp, nowIso)
        }

        await client.query(
          `INSERT INTO user_auth_identities (
             id, user_id, provider, identifier_hash, masked_identifier, identifier_enc, verified_at, created_at
           ) VALUES ($1, $2, $3, $4, $5, $6, $7::timestamptz, $7::timestamptz)`,
          [crypto.randomUUID(), targetUserId, provider, identifierHash, maskedTarget, encrypted, nowIso],
        )

        const created = (await getUserAndIdentities(targetUserId, client))!
        return {
          account: toAccountView(created.user, created.identities, now()),
          isNewAccount: true,
          restoredFromDeletion: false,
          migratedFromVisitorId,
        }
      })
    },

    async upgradeGuestAccount(visitorId: string, input: UpgradeGuestInput, clientIp = ''): Promise<AccountView> {
      await settleOverdueDeletions()
      if (typeof input !== 'object' || input === null) {
        throw new DataError('请求内容无效', 'invalid_input')
      }
      if (input.adminReservedSliceId !== undefined && input.adminReservedSliceId !== null && input.adminReservedSliceId !== '') {
        throw new DataError('无管理员权限', 'forbidden', 'sliceId')
      }
      const existing = await getUserAndIdentities(visitorId)
      if (!existing) throw new DataError('身份校验失败，请重新进入', 'unauthorized')
      if (existing.user.is_registered) throw new DataError('当前已是正式账号', 'conflict')
      if (!existing.user.age_confirmed_at) throw new DataError('请先确认年满 18 岁', 'forbidden')

      const provider = requireActiveProvider(input.provider)
      assertProviderAllowedForWrite(provider)
      const { normalized, identifierHash, maskedTarget } = normalizeTarget(provider, input.identifier)
      if (await findUserByIdentity(provider, identifierHash)) {
        throw new DataError(
          provider === 'phone'
            ? '该手机号已绑定其他账号，可直接登录并合并本机数据'
            : '该邮箱已绑定其他账号，可直接登录并合并本机数据',
          'conflict',
          provider,
        )
      }
      const nextNickname = input.nickname !== undefined ? normalizeNicknameField(input.nickname) : undefined
      validateCodeFormat(input.code)
      // 游客升级恒为新正式账号，先做格式与限流初检避免误消耗有效 OTP
      const inviteCode = await parseRequiredInviteCode(input.inviteCode, clientIp)
      await verifyAndConsumeOtp(provider, identifierHash, 'upgrade', input.code, visitorId)
      // V1.4-6a：同验证码注册口径——事务前只读初检、确认无并发冲突后再原子扣减
      await checkRegisterIpBudget(clientIp)

      const nowIso = iso()
      const encrypted = encryptText(config.encKeyHex, normalized)
      return withTransaction(pool, async (client) => {
        const locked = await getUserAndIdentities(visitorId, client, true)
        if (!locked) throw new DataError('身份校验失败，请重新进入', 'unauthorized')
        if (locked.user.is_registered) throw new DataError('当前已是正式账号', 'conflict')
        if (await findUserByIdentity(provider, identifierHash, client)) {
          throw new DataError(
            provider === 'phone'
              ? '该手机号已绑定其他账号，可直接登录并合并本机数据'
              : '该邮箱已绑定其他账号，可直接登录并合并本机数据',
            'conflict',
            provider,
          )
        }
        await assertRegisterIpBudget(clientIp)
        if (inviteCode) {
          await redeemInviteCodeInTx(client, inviteCode, visitorId, clientIp, nowIso)
        }
        const allocatedSliceId = await allocateRandomSliceId(client)
        await client.query(
          `UPDATE users
           SET is_registered = true,
               status = 'active',
               slice_id = $2,
               name = COALESCE($3, name),
               deletion_requested_at = NULL,
               deletion_scheduled_at = NULL,
               updated_at = $4::timestamptz
           WHERE id = $1`,
          [visitorId, allocatedSliceId, nextNickname ?? null, nowIso],
        )
        await client.query(
          `INSERT INTO user_auth_identities (
             id, user_id, provider, identifier_hash, masked_identifier, identifier_enc, verified_at, created_at
           ) VALUES ($1, $2, $3, $4, $5, $6, $7::timestamptz, $7::timestamptz)`,
          [crypto.randomUUID(), visitorId, provider, identifierHash, maskedTarget, encrypted, nowIso],
        )
        const updated = (await getUserAndIdentities(visitorId, client))!
        return toAccountView(updated.user, updated.identities, now())
      })
    },

    async bindIdentity(visitorId: string, input: BindIdentityInput): Promise<AccountView> {
      await settleOverdueDeletions()
      if (typeof input !== 'object' || input === null) {
        throw new DataError('请求内容无效', 'invalid_input')
      }
      const current = await getUserAndIdentities(visitorId)
      if (!current) throw new DataError('身份校验失败，请重新进入', 'unauthorized')
      if (!current.user.is_registered) throw new DataError('请先升级为正式账号', 'forbidden')
      if (current.user.status === 'pending_deletion') throw new DataError('账号处于注销冷静期，请先撤销注销申请', 'conflict')

      const provider = requireActiveProvider(input.provider)
      assertProviderAllowedForWrite(provider)
      const { normalized, identifierHash, maskedTarget } = normalizeTarget(provider, input.identifier)
      if (current.identities.some((item) => item.provider === provider)) {
        throw new DataError('已绑定该类型登录方式，请使用换绑', 'conflict')
      }
      if (await findUserByIdentity(provider, identifierHash)) {
        throw new DataError(
          provider === 'phone' ? '该手机号已被其他账号绑定' : '该邮箱已被其他账号绑定',
          'conflict',
          provider,
        )
      }
      validateCodeFormat(input.code)
      await verifyAndConsumeOtp(provider, identifierHash, 'bind', input.code, visitorId)

      const nowIso = iso()
      const encrypted = encryptText(config.encKeyHex, normalized)
      return withTransaction(pool, async (client) => {
        const locked = await getUserAndIdentities(visitorId, client, true)
        if (!locked || !locked.user.is_registered) throw new DataError('请先升级为正式账号', 'forbidden')
        if (locked.identities.some((item) => item.provider === provider)) {
          throw new DataError('已绑定该类型登录方式，请使用换绑', 'conflict')
        }
        if (await findUserByIdentity(provider, identifierHash, client)) {
          throw new DataError(
            provider === 'phone' ? '该手机号已被其他账号绑定' : '该邮箱已被其他账号绑定',
            'conflict',
            provider,
          )
        }
        await client.query(
          `INSERT INTO user_auth_identities (
             id, user_id, provider, identifier_hash, masked_identifier, identifier_enc, verified_at, created_at
           ) VALUES ($1, $2, $3, $4, $5, $6, $7::timestamptz, $7::timestamptz)`,
          [crypto.randomUUID(), visitorId, provider, identifierHash, maskedTarget, encrypted, nowIso],
        )
        const updated = (await getUserAndIdentities(visitorId, client))!
        return toAccountView(updated.user, updated.identities, now())
      })
    },

    async verifyOldIdentityForRebind(visitorId: string, input: VerifyOldIdentityInput): Promise<VerifyOldIdentityResult> {
      await settleOverdueDeletions()
      if (typeof input !== 'object' || input === null) {
        throw new DataError('请求内容无效', 'invalid_input')
      }
      const current = await getUserAndIdentities(visitorId)
      if (!current) throw new DataError('身份校验失败，请重新进入', 'unauthorized')
      if (!current.user.is_registered) throw new DataError('请先升级为正式账号', 'forbidden')
      if (current.user.status === 'pending_deletion') throw new DataError('账号处于注销冷静期，请先撤销注销申请', 'conflict')

      const bound = current.identities.find((item) => item.id === input.identityId)
      if (!bound) throw new DataError('未找到对应的绑定方式', 'not_found')
      if (!isActiveAuthProvider(bound.provider)) {
        throw new DataError('该登录方式将在后续版本开放', 'not_implemented')
      }
      validateCodeFormat(input.code)
      await verifyAndConsumeOtp(bound.provider, bound.identifier_hash, 'rebind_verify_old', input.code, visitorId)

      await revokeRebindTicketsForIdentity(visitorId, bound.id)
      const rebindTicket = generateOpaqueToken()
      const ticketHash = sha256HexNode(rebindTicket)
      const expiresAtMs = now() + REBIND_TICKET_TTL_MS
      const record: RebindTicketData = {
        userId: visitorId,
        identityId: bound.id,
        provider: bound.provider,
        expiresAtMs,
      }
      await redis
        .multi()
        .set(rebindTicketKey(ticketHash), JSON.stringify(record), 'PX', REBIND_TICKET_TTL_MS)
        .set(rebindTicketIdxKey(visitorId, bound.id), ticketHash, 'PX', REBIND_TICKET_TTL_MS)
        .exec()
      return {
        rebindTicket,
        expiresAt: new Date(expiresAtMs).toISOString(),
      }
    },

    async rebindIdentity(visitorId: string, input: RebindIdentityInput): Promise<AccountView> {
      await settleOverdueDeletions()
      if (typeof input !== 'object' || input === null) {
        throw new DataError('请求内容无效', 'invalid_input')
      }
      const current = await getUserAndIdentities(visitorId)
      if (!current) throw new DataError('身份校验失败，请重新进入', 'unauthorized')
      if (!current.user.is_registered) throw new DataError('请先升级为正式账号', 'forbidden')
      if (current.user.status === 'pending_deletion') throw new DataError('账号处于注销冷静期，请先撤销注销申请', 'conflict')

      const bound = current.identities.find((item) => item.id === input.identityId)
      if (!bound) throw new DataError('未找到对应的绑定方式', 'not_found')
      if (!isActiveAuthProvider(bound.provider)) {
        throw new DataError('该登录方式将在后续版本开放', 'not_implemented')
      }

      const rawTicket = typeof input.rebindTicket === 'string' ? input.rebindTicket : ''
      const ticketHash = rawTicket ? sha256HexNode(rawTicket) : ''
      const ticketRaw = ticketHash ? await redis.get(rebindTicketKey(ticketHash)) : null
      let ticketData: RebindTicketData | null = null
      if (ticketRaw) {
        try {
          ticketData = JSON.parse(ticketRaw) as RebindTicketData
        } catch {
          ticketData = null
        }
      }
      if (
        !ticketData ||
        ticketData.userId !== visitorId ||
        ticketData.identityId !== bound.id ||
        now() >= ticketData.expiresAtMs
      ) {
        if (ticketHash && ticketData && now() >= ticketData.expiresAtMs) {
          await redis.del(rebindTicketKey(ticketHash))
        }
        throw new DataError('换绑验证已过期，请重新验证原账号', 'unauthorized')
      }

      const activeProvider: ActiveAuthProvider = bound.provider
      assertProviderAllowedForWrite(activeProvider)
      const { normalized, identifierHash: newHash, maskedTarget: newMasked } = normalizeTarget(
        activeProvider,
        input.newIdentifier,
      )
      if (newHash === bound.identifier_hash) {
        throw new DataError(
          activeProvider === 'phone' ? '新号码不能与当前绑定相同' : '新邮箱不能与当前绑定相同',
          'conflict',
          activeProvider,
        )
      }
      if (await findUserByIdentity(activeProvider, newHash)) {
        throw new DataError(
          activeProvider === 'phone' ? '该手机号已被其他账号绑定' : '该邮箱已被其他账号绑定',
          'conflict',
          activeProvider,
        )
      }
      validateCodeFormat(input.code)
      await verifyAndConsumeOtp(activeProvider, newHash, 'rebind_bind_new', input.code, visitorId)
      const consumedTicket = await redis.del(rebindTicketKey(ticketHash))
      if (consumedTicket !== 1) {
        throw new DataError('换绑验证已过期，请重新验证原账号', 'unauthorized')
      }

      const nowIso = iso()
      const encrypted = encryptText(config.encKeyHex, normalized)
      const result = await withTransaction(pool, async (client) => {
        const locked = await getUserAndIdentities(visitorId, client, true)
        if (!locked) throw new DataError('身份校验失败，请重新进入', 'unauthorized')
        if (await findUserByIdentity(activeProvider, newHash, client)) {
          throw new DataError(
            activeProvider === 'phone' ? '该手机号已被其他账号绑定' : '该邮箱已被其他账号绑定',
            'conflict',
            activeProvider,
          )
        }
        const upd = await client.query<{ id: string }>(
          `UPDATE user_auth_identities
           SET identifier_hash = $2, masked_identifier = $3, identifier_enc = $4, verified_at = $5::timestamptz
           WHERE id = $1 AND user_id = $6 AND identifier_hash = $7
           RETURNING id`,
          [bound.id, newHash, newMasked, encrypted, nowIso, visitorId, bound.identifier_hash],
        )
        if (upd.rows.length === 0) {
          throw new DataError('换绑验证已过期，请重新验证原账号', 'unauthorized')
        }
        const updated = (await getUserAndIdentities(visitorId, client))!
        return toAccountView(updated.user, updated.identities, now())
      })
      await revokeRebindTicketsForIdentity(visitorId, bound.id)
      return result
    },

    async unbindIdentity(visitorId: string, input: UnbindIdentityInput): Promise<AccountView> {
      await settleOverdueDeletions()
      if (typeof input !== 'object' || input === null) {
        throw new DataError('请求内容无效', 'invalid_input')
      }
      const current = await getUserAndIdentities(visitorId)
      if (!current) throw new DataError('身份校验失败，请重新进入', 'unauthorized')
      if (!current.user.is_registered) throw new DataError('请先升级为正式账号', 'forbidden')
      if (current.user.status === 'pending_deletion') throw new DataError('账号处于注销冷静期，请先撤销注销申请', 'conflict')

      const bound = current.identities.find((item) => item.id === input.identityId)
      if (!bound) throw new DataError('未找到对应的绑定方式', 'not_found')
      if (current.identities.length <= 1) {
        throw new DataError('至少保留一种登录方式，无法解绑', 'conflict')
      }
      if (!isActiveAuthProvider(bound.provider)) {
        throw new DataError('该登录方式将在后续版本开放', 'not_implemented')
      }
      validateCodeFormat(input.code)
      await verifyAndConsumeOtp(bound.provider, bound.identifier_hash, 'unbind', input.code, visitorId)

      const view = await withTransaction(pool, async (client) => {
        const locked = await getUserAndIdentities(visitorId, client, true)
        if (!locked) throw new DataError('身份校验失败，请重新进入', 'unauthorized')
        if (locked.identities.length <= 1) {
          throw new DataError('至少保留一种登录方式，无法解绑', 'conflict')
        }
        await client.query(`DELETE FROM user_auth_identities WHERE id = $1 AND user_id = $2`, [bound.id, visitorId])
        const updated = (await getUserAndIdentities(visitorId, client))!
        return toAccountView(updated.user, updated.identities, now())
      })
      await revokeRebindTicketsForIdentity(visitorId, bound.id)
      return view
    },

    async updateProfile(visitorId: string, input: UpdateProfileInput): Promise<AccountView> {
      await settleOverdueDeletions()
      if (typeof input !== 'object' || input === null) {
        throw new DataError('请求内容无效', 'invalid_input')
      }
      const nowMs = now()
      const nowIso = new Date(nowMs).toISOString()

      // V1.3-2：资料昵称/简介云端机审（事务外执行避免长持行锁）
      const profileTextToCheck = [
        typeof input.name === 'string' ? input.name.trim() : '',
        typeof input.bio === 'string' ? input.bio.trim() : '',
      ]
        .filter(Boolean)
        .join('\n')
      const profileVerdict =
        moderationService && profileTextToCheck
          ? await moderationService.moderateText('user_profile', profileTextToCheck)
          : null
      if (profileVerdict?.decision === 'block') {
        throw new DataError('资料包含违规内容，请修改后重试', 'invalid_input', typeof input.name === 'string' ? 'name' : 'bio')
      }

      return withTransaction(pool, async (client) => {
        const found = await getUserAndIdentities(visitorId, client, true)
        if (!found) throw new DataError('身份校验失败，请重新进入', 'unauthorized')
        const { user } = found
        // V1.3-3 §2.2：改资料属于写操作，游客只读（403 auth_required）
        if (!user.is_registered) throw new DataError('请先登录正式账号', 'auth_required')
        if (user.status === 'pending_deletion') {
          throw new DataError('账号正在注销冷静期，撤销注销后才能修改资料', 'forbidden')
        }
        const currentSliceId = user.slice_id ?? null
        if ('sliceId' in input) {
          const rawSlice = (input as { sliceId?: unknown }).sliceId
          if (rawSlice !== undefined && rawSlice !== currentSliceId) {
            throw new DataError('引力号一经生成永久不可修改', 'forbidden', 'sliceId')
          }
        }

        const changedAt = parseNicknameChangedAt(user.nickname_changed_at)
        let nextName = user.name
        if (input.name !== undefined) {
          const checkedName = normalizeNicknameField(input.name)
          if (checkedName !== user.name) {
            if (user.is_registered) {
              const quota = computeNicknameQuota(true, changedAt, nowMs)
              if (quota.remaining <= 0) {
                throw new DataError('昵称 30 天内最多修改 2 次，请稍后再试', 'rate_limited', 'name')
              }
              changedAt.push(nowIso)
            }
            nextName = checkedName
          }
        }

        const nextBio = input.bio !== undefined ? normalizeBioField(input.bio) : user.bio
        if (profileVerdict?.decision === 'review' && moderationService) {
          await moderationService.enqueueTask(client, {
            targetType: 'user_profile',
            targetId: user.id,
            ownerId: user.id,
            scene: 'user_profile',
            verdict: profileVerdict,
            snippet: profileTextToCheck,
          })
        }
        let nextAvatarUrl = user.avatar_url
        if (input.avatarUrl !== undefined) {
          if (input.avatarUrl !== null && !isAvatarUrl(input.avatarUrl)) {
            throw new DataError('头像地址无效，请重新上传', 'invalid_input', 'avatar')
          }
          nextAvatarUrl = input.avatarUrl
        }
        let nextAvatarSeed = user.avatar_seed
        if (input.avatarSeed !== undefined) {
          if (typeof input.avatarSeed !== 'string' || !AVATAR_SEED_SAFE.test(input.avatarSeed)) {
            throw new DataError('头像地址无效，请重新上传', 'invalid_input', 'avatar')
          }
          nextAvatarSeed = input.avatarSeed
        }

        // 若使用 RustFS 预传图作为头像：锁行校验归属并置为 attached（保持 post_id IS NULL，避免孤儿回收且支持跨设备读取）
        const newApiAvatarId = extractApiAvatarImageId(nextAvatarUrl)
        const oldApiAvatarId = extractApiAvatarImageId(user.avatar_url)
        const staleAvatarKeys: string[] = []
        if (newApiAvatarId && newApiAvatarId !== oldApiAvatarId) {
          const imgRes = await client.query<{ uploader_id: string; post_id: string | null; status: string }>(
            `SELECT uploader_id, post_id, status FROM post_images WHERE id = $1 FOR UPDATE`,
            [newApiAvatarId],
          )
          const img = imgRes.rows[0]
          if (!img || img.uploader_id !== user.id || img.post_id !== null || (img.status !== 'ready' && img.status !== 'attached')) {
            throw new DataError('头像已过期，请重新上传', 'invalid_input', 'avatar')
          }
          if (img.status === 'ready') {
            await client.query(`UPDATE post_images SET status = 'attached' WHERE id = $1`, [newApiAvatarId])
          }
        }
        if (oldApiAvatarId && oldApiAvatarId !== newApiAvatarId) {
          const removedRes = await client.query<{ staging_key: string; object_key: string | null; thumb_key: string | null }>(
            `DELETE FROM post_images WHERE id = $1 AND uploader_id = $2 AND post_id IS NULL RETURNING staging_key, object_key, thumb_key`,
            [oldApiAvatarId, user.id],
          )
          for (const row of removedRes.rows) {
            if (row.staging_key && !row.staging_key.startsWith('/demo/')) staleAvatarKeys.push(row.staging_key)
            if (row.object_key && !row.object_key.startsWith('/demo/')) staleAvatarKeys.push(row.object_key)
            if (row.thumb_key && !row.thumb_key.startsWith('/demo/')) staleAvatarKeys.push(row.thumb_key)
          }
        }

        await client.query(
          `UPDATE users
           SET name = $2, bio = $3, avatar_url = $4, avatar_seed = $5, nickname_changed_at = $6::jsonb, updated_at = $7::timestamptz
           WHERE id = $1`,
          [user.id, nextName, nextBio, nextAvatarUrl, nextAvatarSeed, JSON.stringify(changedAt), nowIso],
        )
        const updated = (await getUserAndIdentities(user.id, client))!
        return { account: toAccountView(updated.user, updated.identities, nowMs), staleAvatarKeys }
      }).then((res) => {
        if (res.staleAvatarKeys.length > 0) void s3?.deleteObjects(res.staleAvatarKeys)
        return res.account
      })
    },

    async checkSliceIdAvailability(sliceId: string, viewerId?: string): Promise<SliceIdCheckResult> {
      await settleOverdueDeletions()
      if (viewerId) await requireActiveUser(pool, viewerId)
      const info = inspectSliceId(typeof sliceId === 'string' ? sliceId : '')
      if (!info.valid) {
        return { ...info, available: false }
      }
      const res = await pool.query<{ id: string }>('SELECT id FROM users WHERE slice_id = $1', [info.normalized])
      return { ...info, available: res.rows.length === 0 }
    },

    async adminAssignSliceId(input: AdminAssignSliceIdInput, source = 'http'): Promise<AccountView> {
      await settleOverdueDeletions()
      if (typeof input !== 'object' || input === null) {
        throw new DataError('请求内容无效', 'invalid_input')
      }
      const info = inspectSliceId(input.sliceId)
      if (!info.valid) {
        throw new DataError('引力号格式无效，需为 XL 或 GS 加 8 位数字', 'invalid_input', 'sliceId')
      }
      if (typeof input.targetVisitorId !== 'string' || !UUID_PATTERN.test(input.targetVisitorId)) {
        throw new DataError('目标账号不存在', 'not_found')
      }

      const nowIso = iso()
      return withTransaction(pool, async (client) => {
        const found = await getUserAndIdentities(input.targetVisitorId, client, true)
        if (!found) throw new DataError('目标账号不存在', 'not_found')
        if (!found.user.is_registered) throw new DataError('请先升级为正式账号', 'forbidden')

        const taken = await client.query<{ id: string }>('SELECT id FROM users WHERE slice_id = $1', [info.normalized])
        if (taken.rows[0] && taken.rows[0].id !== found.user.id) {
          throw new DataError('该引力号已被占用', 'conflict', 'sliceId')
        }

        await client.query(`SET LOCAL app.allow_admin_slice_id = 'true'`)
        await client.query(
          `UPDATE users SET slice_id = $2, updated_at = $3::timestamptz WHERE id = $1`,
          [found.user.id, info.normalized, nowIso],
        )
        await client.query(
          `INSERT INTO admin_audit_logs (id, action, target_user_id, slice_id, meta, created_at)
           VALUES ($1, 'assign_slice_id', $2, $3, $4::jsonb, $5::timestamptz)`,
          [
            crypto.randomUUID(),
            found.user.id,
            info.normalized,
            JSON.stringify({ previousSliceId: found.user.slice_id, reserved: info.reserved, source }),
            nowIso,
          ],
        )
        const updated = (await getUserAndIdentities(found.user.id, client))!
        return toAccountView(updated.user, updated.identities, now())
      })
    },

    async requestAccountDeletion(visitorId: string, input: RequestAccountDeletionInput): Promise<AccountView> {
      await settleOverdueDeletions()
      if (typeof input !== 'object' || input === null) {
        throw new DataError('请求内容无效', 'invalid_input')
      }
      if (input.reason !== undefined) {
        if (typeof input.reason !== 'string') throw new DataError('请求内容无效', 'invalid_input')
        if ([...input.reason].length > REPORT_REASON_MAX) {
          throw new DataError(`注销原因不能超过 ${REPORT_REASON_MAX} 字`, 'invalid_input')
        }
      }
      const current = await getUserAndIdentities(visitorId)
      if (!current) throw new DataError('身份校验失败，请重新进入', 'unauthorized')
      if (!current.user.is_registered) throw new DataError('当前为游客身份，无需注销正式账号', 'invalid_input')
      if (current.user.status === 'pending_deletion') throw new DataError('账号已处于注销冷静期', 'conflict')

      const bound = current.identities.find((item) => item.id === input.identityId)
      if (!bound) throw new DataError('未找到对应的绑定方式', 'not_found')
      if (!isActiveAuthProvider(bound.provider)) {
        throw new DataError('该登录方式将在后续版本开放', 'not_implemented')
      }
      validateCodeFormat(input.code)
      await verifyAndConsumeOtp(bound.provider, bound.identifier_hash, 'delete_account', input.code, visitorId)

      const nowMs = now()
      const nowIso = new Date(nowMs).toISOString()
      const scheduledIso = new Date(nowMs + ACCOUNT_DELETION_COOLING_MS).toISOString()
      return withTransaction(pool, async (client) => {
        const locked = await getUserAndIdentities(visitorId, client, true)
        if (!locked) throw new DataError('身份校验失败，请重新进入', 'unauthorized')
        await client.query(
          `UPDATE users
           SET status = 'pending_deletion',
               deletion_requested_at = $2::timestamptz,
               deletion_scheduled_at = $3::timestamptz,
               updated_at = $2::timestamptz
           WHERE id = $1`,
          [visitorId, nowIso, scheduledIso],
        )
        const updated = (await getUserAndIdentities(visitorId, client))!
        return toAccountView(updated.user, updated.identities, nowMs)
      })
    },

    async cancelAccountDeletion(visitorId: string): Promise<AccountView> {
      await settleOverdueDeletions()
      const nowIso = iso()
      return withTransaction(pool, async (client) => {
        const locked = await getUserAndIdentities(visitorId, client, true)
        if (!locked) throw new DataError('身份校验失败，请重新进入', 'unauthorized')
        if (!locked.user.is_registered || locked.user.status !== 'pending_deletion') {
          throw new DataError('当前账号不在注销冷静期', 'conflict')
        }
        await client.query(
          `UPDATE users
           SET status = 'active',
               deletion_requested_at = NULL,
               deletion_scheduled_at = NULL,
               updated_at = $2::timestamptz
           WHERE id = $1`,
          [visitorId, nowIso],
        )
        const updated = (await getUserAndIdentities(visitorId, client))!
        return toAccountView(updated.user, updated.identities, now())
      })
    },

    async setPassword(
      visitorId: string,
      input: SetPasswordInput,
      currentSessionTokenHash?: string,
    ): Promise<AccountView> {
      await settleOverdueDeletions()
      if (typeof input !== 'object' || input === null) {
        throw new DataError('请求内容无效', 'invalid_input')
      }
      const current = await getUserAndIdentities(visitorId)
      if (!current) throw new DataError('身份校验失败，请重新进入', 'unauthorized')
      if (!current.user.is_registered) throw new DataError('请先升级为正式账号', 'forbidden')
      if (current.user.status === 'pending_deletion') {
        throw new DataError('账号正在注销冷静期，撤销注销后才能修改密码', 'forbidden')
      }
      // 1. 先校验新密码规则（不消耗验证码次数）
      validatePassword(input.password, current.user.slice_id)

      const bound =
        typeof input.identityId === 'string'
          ? current.identities.find((item) => item.id === input.identityId)
          : undefined
      if (!bound) throw new DataError('未找到对应的绑定方式', 'not_found')
      if (!isActiveAuthProvider(bound.provider)) {
        throw new DataError('该登录方式将在后续版本开放', 'not_implemented')
      }

      const isChanging = Boolean(current.user.password_hash)
      const nowMs = now()
      if (isChanging) {
        // 2. 已设密码：改密强制核验旧密码 + 独立 15 分钟 5 次防撞锁（失败不消耗 OTP）
        const oldPw = typeof input.oldPassword === 'string' ? input.oldPassword : ''
        if (!oldPw) {
          throw new DataError('请输入当前密码', 'invalid_input', 'oldPassword')
        }
        const oldKey = pwOldFailKey(visitorId)
        const oldFails = await redis.gsSlidingWindow(
          oldKey,
          String(nowMs),
          String(PASSWORD_LOGIN_LOCK_MS),
          String(PASSWORD_LOGIN_MAX_FAILURES),
          'check',
          '',
        )
        if (oldFails >= PASSWORD_LOGIN_MAX_FAILURES) {
          throw new DataError('当前密码错误次数过多，请 15 分钟后再试', 'rate_limited', 'oldPassword')
        }
        const { matched } = await verifyPasswordWithUpgrade(oldPw, current.user.password_hash, passwordSemaphore)
        if (!matched) {
          await redis.gsSlidingWindow(
            oldKey,
            String(nowMs),
            String(PASSWORD_LOGIN_LOCK_MS),
            String(PASSWORD_LOGIN_MAX_FAILURES),
            'record',
            `${nowMs}:${generateOpaqueToken()}`,
          )
          throw new DataError('当前密码错误', 'unauthorized', 'oldPassword')
        }
        if (oldPw === input.password) {
          throw new DataError('新密码不能与当前密码相同', 'invalid_input', 'password')
        }
      }

      // 3. 校验并消耗归属当前账号的 OTP（首次 set_password / 改密 change_password）
      const otpPurpose: AuthCodePurpose = isChanging ? 'change_password' : 'set_password'
      validateCodeFormat(input.code)
      await verifyAndConsumeOtp(bound.provider, bound.identifier_hash, otpPurpose, input.code, visitorId)

      const passwordHash = await hashPasswordArgon2(input.password, passwordSemaphore)
      const nowIso = iso()
      const view = await withTransaction(pool, async (client) => {
        await client.query(
          `UPDATE users
           SET password_hash = $2, password_updated_at = $3::timestamptz, updated_at = $3::timestamptz
           WHERE id = $1`,
          [visitorId, passwordHash, nowIso],
        )
        await emitSystemNotification(
          client,
          visitorId,
          '账号安全提醒',
          isChanging
            ? '你的登录密码已修改，其他设备已退出登录'
            : '你已设置登录密码，后续可使用引力号和密码登录',
          nowIso,
        )
        const updated = (await getUserAndIdentities(visitorId, client))!
        return toAccountView(updated.user, updated.identities, now())
      })

      await revokePasswordLoginTickets(visitorId)
      await redis.del(pwOldFailKey(visitorId))
      if (current.user.slice_id) {
        await redis.del(pwSliceFailKey(current.user.slice_id))
      }
      await revokeUserSessions(redis, visitorId, currentSessionTokenHash)
      return view
    },

    async loginWithPassword(input: PasswordLoginInput, clientIp: string): Promise<AuthenticateResult> {
      await settleOverdueDeletions()
      if (typeof input !== 'object' || input === null) {
        throw new DataError('请求内容无效', 'invalid_input')
      }
      const sliceId = normalizeSliceId(typeof input.sliceId === 'string' ? input.sliceId : '')
      if (!isValidSliceId(sliceId)) {
        throw new DataError('引力号格式无效，需为 XL 或 GS 加 8 位数字', 'invalid_input', 'sliceId')
      }

      const nowMs = now()
      await assertPasswordBackoffAllowed(sliceId, clientIp, nowMs)

      const password = typeof input.password === 'string' ? input.password : ''
      const userRes = await pool.query<UserRow>(
        `SELECT * FROM users WHERE slice_id = $1 AND is_registered = true AND is_demo = false`,
        [sliceId],
      )
      const user = userRes.rows[0]
      const storedHash = user?.password_hash ?? null
      const { matched, needsRehash } = await verifyPasswordWithUpgrade(password, storedHash, passwordSemaphore)

      if (!user || !storedHash || !matched) {
        await recordPasswordBackoffFailure(sliceId, clientIp, nowMs)
        throw new DataError('引力号或密码错误', 'unauthorized', 'password')
      }

      // 封禁校验前置至游客合并与会话变更前（沿用 code-v1.2-7 M-3）
      if (assertNotBanned) {
        await assertNotBanned(user.id)
      }

      if (needsRehash) {
        const upgradedHash = await hashPasswordArgon2(password, passwordSemaphore)
        await pool.query(`UPDATE users SET password_hash = $2 WHERE id = $1`, [user.id, upgradedHash])
      }

      await redis.del(pwSliceFailKey(sliceId))
      const result = await loginExistingAccountTx(user.id, {
        guestVisitorId: input.guestVisitorId,
        mergeGuestData: input.mergeGuestData,
      })
      // 发送零 PII 站内安全提醒（经事务提交触发实时通知推送）
      await withTransaction(pool, async (client) => {
        await emitSystemNotification(
          client,
          user.id,
          '账号安全提醒',
          '账号已通过引力号和密码登录，如非本人操作请及时修改密码',
          iso(),
        )
      })
      return result
    },

    async resetPassword(input: ResetPasswordInput, clientIp = ''): Promise<void> {
      await settleOverdueDeletions()
      if (typeof input !== 'object' || input === null) {
        throw new DataError('请求内容无效', 'invalid_input')
      }
      // V1.3-5（收口 code-v1.3-4c 对 4a M-1 余项建议）：提交新密码也做单 IP 限频，且先于账号查找——
      // 与发码入口同理，被限频的 429 不经过「命中账号多查库」路径，无法拿限频响应取样存在性时序；
      // 同时封住「一个 IP 轮换大量账号、每个账号试满 5 次错码」的跨账号撞码（单账号错 5 次锁定挡不住）。
      const resetIpRl = await consumeWindow(
        `gs:rl:reset_submit_ip:${ipRlHash('reset-submit-ip', clientIp)}`,
        HOUR_MS,
        RESET_SUBMIT_IP_HOURLY_LIMIT,
      )
      if (!resetIpRl.ok) {
        throw new DataError('尝试太频繁，请稍后再试', 'rate_limited', 'code')
      }
      const { accountKey, found } = await resolveResetAccount(input.account)
      const trimmedCode = validateCodeFormat(input.code)
      // 先校验基础密码格式（不含 sliceId，防枚举是否存在账号）
      validatePassword(input.password, null)

      const resetHash = resetOtpHashOf(accountKey)
      if (!found) {
        throw new DataError('验证码错误或已过期', 'unauthorized', 'code')
      }
      const activeBound =
        found.identities.find((item) => item.provider === 'email') ??
        (!config.authEmailOnly ? found.identities.find((item) => item.provider === 'phone') : undefined)
      if (!activeBound || !isActiveAuthProvider(activeBound.provider)) {
        throw new DataError('验证码错误或已过期', 'unauthorized', 'code')
      }

      // V1.3-4（收口 code-v1.3-3 M-1）：三段式「比对不消费 → 业务校验 → 原子消费」。
      // ① peek 比对：错码照常累计尝试次数；只有持有正确验证码的人才能走到 ②，故 ② 的提示不构成账号枚举侧信道；
      // ② 不能与引力号相同、注销冷静期——失败时验证码保持可用，用户改密码即可重试，不必再等 60 秒重发；
      // ③ 普通模式原子消费（DEL），并发下只有一个请求能拿到 OK，其余按「验证码错误或已过期」处理。
      const consumeOrReject = async (peek: boolean): Promise<void> => {
        try {
          await verifyAndConsumeOtp(activeBound.provider as ActiveAuthProvider, resetHash, 'reset_password', trimmedCode, found.user.id, { peek })
        } catch (err) {
          if (err instanceof DataError && err.code === 'rate_limited') throw err
          throw new DataError('验证码错误或已过期', 'unauthorized', 'code')
        }
      }
      await consumeOrReject(true)
      validatePassword(input.password, found.user.slice_id)
      if (found.user.status === 'pending_deletion') {
        throw new DataError('账号正在注销冷静期，请先登录后撤销注销', 'forbidden')
      }
      await consumeOrReject(false)

      const passwordHash = await hashPasswordArgon2(input.password, passwordSemaphore)
      const nowIso = iso()
      await withTransaction(pool, async (client) => {
        await client.query(
          `UPDATE users
           SET password_hash = $2, password_updated_at = $3::timestamptz, updated_at = $3::timestamptz
           WHERE id = $1`,
          [found.user.id, passwordHash, nowIso],
        )
        await emitSystemNotification(
          client,
          found.user.id,
          '账号安全提醒',
          '你的登录密码已通过找回密码重置，全部设备已退出，请重新登录',
          nowIso,
        )
      })

      await revokePasswordLoginTickets(found.user.id)
      await redis.del(pwOldFailKey(found.user.id))
      if (found.user.slice_id) {
        await redis.del(pwSliceFailKey(found.user.slice_id))
      }
      // 重置密码踢出全部旧会话并经 gs:rt:kick 断开在线 WS 连接
      await revokeUserSessions(redis, found.user.id)
    },

    /**
     * V1.4-5 D2 存量游客 30 天自动清理（docs/data/v1.4-5-no-guest.md §3.2）：
     *
     * 设计说明（LEARNING §2）：
     * 1. 仅扫描极窄部分索引 idx_users_guest_cleanup（WHERE is_registered = false AND is_demo = false AND status = 'guest'），
     *    并按单次上限 batchLimit（默认 100）限批，避免 2C2G 节点产生长事务或全表扫描。
     * 2. 逐条事务内以 FOR UPDATE SKIP LOCKED 抢锁后二次核对 is_registered = false AND status = 'guest' 再执行 DELETE，
     *    既避免多实例/并发任务互相阻塞，又绝对防止误删恰好正在并入/转正的存量游客。
     * 3. 事务提交后（onCommit）再异步吊销 Redis 会话并最佳努力删除 S3/RustFS 孤儿媒体对象，避免回滚后对象被误删或长外部 I/O 拖住事务锁。
     */
    async purgeExpiredGuests(batchLimit = 100): Promise<{ deletedCount: number }> {
      const limit = Math.max(1, Math.min(500, Math.floor(batchLimit)))
      const cutoffIso = new Date(now() - config.guestRetentionDays * DAY_MS).toISOString()
      const candidates = await pool.query<{ id: string }>(
        `SELECT id
         FROM users
         WHERE is_registered = false
           AND is_demo = false
           AND status = 'guest'
           AND GREATEST(created_at, updated_at) <= $1::timestamptz
         ORDER BY updated_at ASC
         LIMIT $2`,
        [cutoffIso, limit],
      )
      let deletedCount = 0
      for (const row of candidates.rows) {
        const result = await withTransaction(pool, async (client) => {
          const locked = await client.query<{ id: string }>(
            `SELECT id
             FROM users
             WHERE id = $1
               AND is_registered = false
               AND is_demo = false
               AND status = 'guest'
               AND GREATEST(created_at, updated_at) <= $2::timestamptz
             FOR UPDATE SKIP LOCKED`,
            [row.id, cutoffIso],
          )
          if (locked.rows.length === 0) return null
          const mediaKeys = await collectUserMediaKeys(client, row.id)
          const deleted = await client.query<{ id: string }>(
            `DELETE FROM users
             WHERE id = $1 AND is_registered = false AND is_demo = false AND status = 'guest'
             RETURNING id`,
            [row.id],
          )
          if (deleted.rows.length === 0) return null
          return { userId: row.id, mediaKeys }
        })
        if (result) {
          deletedCount += 1
          await revokeUserSessions(redis, result.userId).catch(() => undefined)
          if (s3 && result.mediaKeys.length > 0) {
            // 收口 code-v1.4-5 L-1：等待 S3 清理收尾并记录脱敏告警，防优雅停机提前关连接残留孤儿对象
            await s3.deleteObjects(result.mediaKeys).catch((err) => {
              logger?.warn(
                { err: err instanceof Error ? err.message : String(err), count: result.mediaKeys.length },
                'Failed to delete purged guest media objects',
              )
            })
          }
        }
      }
      return { deletedCount }
    },
  }
}

export type AccountService = ReturnType<typeof createAccountService>
