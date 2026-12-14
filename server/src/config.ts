/**
 * 服务端环境变量配置（DATA §41.1、§41.3、v1.2-3-plaza.md）。
 * 严禁读取 .env 文件；只读 process.env，本机开发提供安全非生产缺省值。
 */
export type SmsMode = 'off' | 'mock' | 'local_code'
export type AgentAuditMode = 'off' | 'shadow' | 'propose' | 'enforce'

export interface ServerConfig {
  nodeEnv: string
  host: string
  port: number
  databaseUrl: string
  redisUrl: string
  authPepper: string
  otpPepper: string
  encKeyHex: string
  adminToken: string
  allowedOrigins: Set<string>
  smtpHost: string
  smtpPort: number
  /** V1.3-1：465 TLS 直连时为 true；未显式配置时按 smtpPort === 465 自动推断 */
  smtpSecure: boolean
  smtpUser: string
  smtpPass: string
  smtpFrom: string
  /** V1.3-1：SMTP 建连与收发超时毫秒，防止外部发信慢响应拖死 Fastify worker */
  smtpTimeoutMs: number
  /**
   * V1.3-5：短信验证码通道模式。
   * off=未开通（默认，保持 not_implemented）；mock=仅开发用，脱敏日志输出验证码、不外发；
   * local_code=方案 B，项目自己生成验证码，仅借阿里云号码认证下发（核验仍走本地哈希 + 风控）。
   * 方案 A（aliyun_verify，阿里托管生成与核验）尚未接线，配置会被拒绝。
   */
  smsMode: SmsMode
  aliAccessKeyId: string
  aliAccessKeySecret: string
  /** 号码认证服务控制台“系统赠送签名”，个人开发者不能自定义 */
  aliSmsSignName: string
  /** 号码认证服务控制台“系统赠送模板”编号 */
  aliSmsTemplateCode: string
  /** 模板里验证码变量名，默认 code；以控制台模板为准 */
  aliSmsCodeParam: string
  /** 模板里的有效期变量名（分钟）；模板没有该变量则留空 */
  aliSmsMinParam: string
  /** 可选：号码认证“认证方案名”，不填走默认方案 */
  aliSmsSchemeName: string
  aliSmsEndpoint: string
  smsTimeoutMs: number
  /** V1.3-5 防短信轰炸：单 IP 每小时手机号发码上限（GS_SMS_IP_HOURLY_LIMIT，默认 10） */
  smsIpHourlyLimit: number
  /** V1.3-5 费用熔断：全站 24 小时滑窗真实下发短信总量上限（GS_SMS_DAILY_CAP，V1.3-6b 起默认 200；超出后手机号发码返回 unavailable，用量过 80% 打一次 warn） */
  smsDailyCap: number
  /** V1.3-6b 防邮件轰炸：单 IP（IPv6 按 /64）每小时邮箱发码上限（GS_EMAIL_IP_HOURLY_LIMIT，默认 20；先于冲突检查） */
  emailIpHourlyLimit: number
  /** V1.3-6b 配额熔断：全站 24 小时滑窗真实外发验证码邮件上限（GS_EMAIL_DAILY_CAP，默认 90，对应 Resend 免费层 100 封/日留余量） */
  emailDailyCap: number
  /** V1.3-6b 开放注册防批量：单 IP（IPv6 按 /64）24 小时新注册账号上限（GS_REGISTER_IP_DAILY_LIMIT，默认 10） */
  registerIpDailyLimit: number
  /** V1.3-1：香港种子内测仅允许邮箱验证开关（开启后拒绝 phone OTP/登录/升级/绑定） */
  authEmailOnly: boolean
  /** V1.3-1：新账号注册与游客升级强制要求有效内测邀请码开关（老用户登录免填） */
  inviteRequired: boolean
  /** V1.4-5 D2：未并入存量游客保留天数（GS_GUEST_RETENTION_DAYS，默认 30 天，到期后定时分批清理） */
  guestRetentionDays: number
  s3Endpoint: string
  s3PublicEndpoint: string
  s3Bucket: string
  s3Region: string
  s3AccessKey: string
  s3SecretKey: string
  /** V1.3-2：本机 RustFS/R2 为 true；阿里云 OSS / 腾讯云 COS 强制 Virtual-Hosted Style 设 false */
  s3ForcePathStyle: boolean
  /** V1.3-2：云端最小权限 RAM/CAM 子账号设 true，跳过冷启动 HeadBucket/CreateBucket/PutBucketCors */
  s3SkipBucketInit: boolean
  /** V1.3-2：可选公域 CDN 基址（如 https://cdn.gravityslice.cn），仅用于公域已挂载帖子媒体 302 卸载 */
  s3CdnBaseUrl: string
  amapKey: string
  logLevel: string
  cookieSecureOverride?: boolean
  /** V1.2-5：浏览器连接 C++ 实时网关的公开地址（票据响应里下发） */
  realtimePublicUrl: string
  /** V1.2-5：Pub/Sub 频道前缀，须与网关 GS_RT_CHANNEL_PREFIX 一致；test:api 默认 gs:rt:test（Pub/Sub 不分 DB） */
  rtChannelPrefix: string
  /** V1.2-6：C++20 异步视频 Worker Redis Stream 前缀（test:api 默认 gs:vid:test） */
  vidStreamPrefix: string
  /** V1.2-6：二期贴纸基础路径（默认 /stickers，可切 CDN） */
  stickerBaseUrl: string
  /** V1.2-7：Fastify 受信反代配置（收口 code-v1.2-1 M-1）；默认 loopback, linklocal, uniquelocal */
  trustProxy: boolean | string | string[]
  /** V1.2-7：Argon2id 并发信号量上限（2C2G 默认 2，峰值 38MiB） */
  argon2MaxConcurrency: number
  /** V1.2-7：Argon2id FIFO 排队上限（默认 16，超限立即 429） */
  argon2MaxQueue: number
  /** V1.2-7：Argon2id 排队超时毫秒（默认 3000，超时 429） */
  argon2QueueTimeoutMs: number
  /** V1.2-7：后台操作人标识（写入 admin_penalties.operator 与审计日志 meta） */
  adminOperator: string
  /** V1.3-2：云端图文机审 Provider（默认 local 兜底；支持 aliyun / tencent） */
  moderationProvider: 'local' | 'aliyun' | 'tencent'
  /** V1.3-2：云端机审超时/故障时的容错策略：review（进人工复审队列）| block（直接拦截） */
  moderationFailMode: 'review' | 'block'
  /** V1.3-2：云端机审单次 HTTP 超时毫秒 */
  moderationTimeoutMs: number
  moderationAccessKey: string
  moderationSecretKey: string
  moderationEndpoint: string
  moderationRegion: string
  /** V1.3-2：Sentry DSN（留空关闭，配置后启用原生轻量 Envelope 脱敏上报） */
  sentryDsn: string
  sentryEnv: string
  sentryRelease: string
  /** V1.3-2：慢请求日志告警阈值毫秒 */
  slowRequestMs: number
  /** V1.3-2：可选内网 C++ 实时网关 /metrics 地址（仅后台运维健康检查拉取在线连接数） */
  realtimeInternalMetricsUrl: string
  /** V1.3-2：大模型辅助帖子转信号配置（默认 DeepSeek OpenAI-compatible，留空自动降级本地规则） */
  llmApiKey: string
  llmBaseUrl: string
  llmModel: string
  llmTimeoutMs: number
  /** V-AgentReviewer Stage 2：Agent 审核模式与运行参数（HOST-INTEGRATION §5；缺省全关，零破坏性） */
  agentAuditMode: AgentAuditMode
  agentAutoHide: boolean
  agentSampleRate: number
  agentJevConcurrency: number
  agentL2TimeoutMs: number
  agentHeartbeatStaleS: number
  agentMaxLagS: number
  /** Redis Streams 前缀（test 默认 gs:agent:test 与开发库隔离） */
  agentStreamPrefix: string
  /** 是否在 api 进程内随主服务启动 Agent worker（GS_AGENT_WORKER_ENABLED，默认 true；独立部署 worker 时设 false） */
  agentWorkerEnabled: boolean
  /** 计算脱敏视图 author_ref 的 HMAC-SHA256 盐（仅存环境变量、按事务注入 PG，严禁落库或进日志） */
  agentAuthorSalt: string
  /** 只读角色 gs_agent_ro 连接串（仅允许 SELECT 5 个 v_agent_* 脱敏视图，对业务表零权限） */
  agentRoDatabaseUrl: string
  /** L1 决策模型配置（GS_DECISION_* 整组优先，任一新变量存在时旧 GS_JEV_* 整组忽略） */
  decisionApiKey: string
  decisionBaseUrl: string
  decisionModel: string
}

const DEV_AUTH_PEPPER = 'dev-local-auth-pepper-change-in-production-32bytes'
const DEV_OTP_PEPPER = 'dev-local-otp-pepper-change-in-production-32bytes'
const DEV_ENC_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
const DEFAULT_ORIGINS = 'http://localhost:5173,http://127.0.0.1:5173,http://localhost:5199,http://127.0.0.1:5199'
const DEFAULT_TRUST_PROXY = 'loopback, linklocal, uniquelocal'

/**
 * 解析 GS_TRUST_PROXY：支持 'false'/'true'/逗号分隔 proxy-addr CIDR 或预设列表（loopback/linklocal/uniquelocal）。
 * 收口 code-v1.2-1 M-1 与 code-v1.2-7 L-3，避免无条件 trustProxy: true 被公网直连伪造 X-Forwarded-For / X-Forwarded-Proto。
 */
export function parseTrustProxy(raw: string | undefined): boolean | string | string[] {
  const trimmed = raw?.trim()
  if (!trimmed) return ['loopback', 'linklocal', 'uniquelocal']
  const lower = trimmed.toLowerCase()
  if (lower === 'false' || lower === '0') return false
  if (lower === 'true') return true
  const parts = trimmed
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
  if (parts.length === 0) return false
  return parts.length === 1 ? parts[0]! : parts
}

function parseBoolEnv(raw: string | undefined, fallback: boolean): boolean {
  if (raw === undefined || raw.trim() === '') return fallback
  const lower = raw.trim().toLowerCase()
  if (lower === 'true' || lower === '1' || lower === 'yes') return true
  if (lower === 'false' || lower === '0' || lower === 'no') return false
  return fallback
}

/** 浏览器来源是否全部是本机回环（localhost / 127.0.0.1 / [::1]） */
function onlyLoopbackOrigins(origins: Set<string>): boolean {
  if (origins.size === 0) return false
  for (const origin of origins) {
    let host: string
    try {
      host = new URL(origin).hostname
    } catch {
      return false
    }
    if (host !== 'localhost' && host !== '127.0.0.1' && host !== '[::1]') return false
  }
  return true
}

function parseSmsMode(raw: string | undefined, nodeEnv: string, allowedOrigins: Set<string>): SmsMode {
  const v = (raw ?? '').trim().toLowerCase()
  if (v === '' || v === 'off') return 'off'
  if (v === 'mock') {
    // mock 会把验证码写进日志，对公网可用的部署绝不允许。本机 Docker 栈也跑 NODE_ENV=production（贴近线上），
    // 所以 production 下只在「浏览器来源全是本机回环」时放行——公网域名（如 https://gravityslice.cn）一律拒绝启动。
    if (nodeEnv === 'production' && !onlyLoopbackOrigins(allowedOrigins)) {
      throw new Error('SMS_MODE=mock is only allowed when GS_ALLOWED_ORIGINS are all loopback (localhost/127.0.0.1)')
    }
    return 'mock'
  }
  if (v === 'local_code') return 'local_code'
  if (v === 'aliyun_verify') {
    throw new Error('SMS_MODE=aliyun_verify (方案 A) 尚未接线，请先使用 local_code，详见 docs/data/v1.3-5-sms-login.md')
  }
  throw new Error(`Unknown SMS_MODE: ${v}`)
}

function parseIntEnv(raw: string | undefined, fallback: number, min: number): number {
  if (raw === undefined || raw.trim() === '') return fallback
  const n = Number(raw.trim())
  if (!Number.isInteger(n) || n < min) return fallback
  return n
}

function parseAgentAuditMode(raw: string | undefined): AgentAuditMode {
  const v = (raw ?? '').trim().toLowerCase()
  if (v === 'shadow' || v === 'propose' || v === 'enforce') return v
  return 'off'
}

function parseRateEnv(raw: string | undefined, fallback: number): number {
  const trimmed = raw?.trim()
  if (!trimmed) return fallback
  const n = Number(trimmed)
  return Number.isFinite(n) && n >= 0 && n <= 1 ? n : fallback
}

function readDecisionGroup(env: NodeJS.ProcessEnv): { apiKey: string; baseUrl: string; model: string } {
  // 与 aegis-reviewer/src/providers/env.ts 口径一致：任一 GS_DECISION_* 存在时旧 GS_JEV_* 整组忽略，
  // 防止新 Key 混配 shell 中残留的旧地址（例如百炼 Key 发往 EdgeOne）。
  for (const prefix of ['GS_DECISION', 'GS_JEV'] as const) {
    const apiKey = env[`${prefix}_KEY`]?.trim() ?? ''
    const baseUrl = (env[`${prefix}_BASE_URL`]?.trim() ?? '').replace(/\/+$/, '')
    const model = env[`${prefix}_MODEL`]?.trim() ?? ''
    if (apiKey || baseUrl || model) return { apiKey, baseUrl, model }
  }
  return { apiKey: '', baseUrl: '', model: '' }
}

function parseOrigins(raw: string): Set<string> {
  const out = new Set<string>()
  for (const part of raw.split(',')) {
    const trimmed = part.trim()
    if (!trimmed) continue
    try {
      out.add(new URL(trimmed).origin)
    } catch {
      out.add(trimmed)
    }
  }
  return out
}

function readSecret(name: string, devFallback: string, nodeEnv: string): string {
  const val = process.env[name]?.trim()
  if (val) return val
  if (nodeEnv === 'production') {
    throw new Error(`Missing required environment variable in production: ${name}`)
  }
  return devFallback
}

export function loadConfig(overrides: Partial<ServerConfig> = {}): ServerConfig {
  const nodeEnv = overrides.nodeEnv ?? process.env.NODE_ENV ?? 'development'
  const encKeyHex = overrides.encKeyHex ?? readSecret('GS_ENC_KEY', DEV_ENC_KEY, nodeEnv)
  if (!/^[0-9a-fA-F]{64}$/.test(encKeyHex)) {
    throw new Error('GS_ENC_KEY must be a 64-character hex string (32 bytes)')
  }

  const portRaw = Number(process.env.PORT ?? 8787)
  const smtpPortRaw = Number(process.env.SMTP_PORT ?? 1025)
  const cookieOverrideRaw = process.env.GS_COOKIE_SECURE
  const cookieSecureOverride =
    overrides.cookieSecureOverride !== undefined
      ? overrides.cookieSecureOverride
      : cookieOverrideRaw === 'true'
        ? true
        : cookieOverrideRaw === 'false'
          ? false
          : undefined

  const s3Endpoint = (overrides.s3Endpoint ?? process.env.S3_ENDPOINT?.trim() ?? 'http://127.0.0.1:9000').replace(
    /\/+$/,
    '',
  )
  const s3PublicEndpoint = (
    overrides.s3PublicEndpoint ??
    process.env.S3_PUBLIC_ENDPOINT?.trim() ??
    s3Endpoint
  ).replace(/\/+$/, '')

  const allowedOrigins = overrides.allowedOrigins ?? parseOrigins(process.env.GS_ALLOWED_ORIGINS ?? DEFAULT_ORIGINS)
  const decisionGroup = readDecisionGroup(process.env)

  return {
    nodeEnv,
    host: overrides.host ?? process.env.HOST ?? '0.0.0.0',
    port: overrides.port ?? (Number.isInteger(portRaw) && portRaw > 0 ? portRaw : 8787),
    databaseUrl:
      overrides.databaseUrl ??
      process.env.DATABASE_URL ??
      'postgresql://gravityslice:gravityslice@127.0.0.1:5432/gravityslice',
    redisUrl: overrides.redisUrl ?? process.env.REDIS_URL ?? 'redis://127.0.0.1:6379/0',
    authPepper: overrides.authPepper ?? readSecret('GS_AUTH_PEPPER', DEV_AUTH_PEPPER, nodeEnv),
    otpPepper: overrides.otpPepper ?? readSecret('GS_OTP_PEPPER', DEV_OTP_PEPPER, nodeEnv),
    encKeyHex,
    adminToken: overrides.adminToken ?? process.env.GS_ADMIN_TOKEN?.trim() ?? '',
    allowedOrigins,
    smtpHost: overrides.smtpHost ?? process.env.SMTP_HOST ?? '127.0.0.1',
    smtpPort: overrides.smtpPort ?? (Number.isInteger(smtpPortRaw) && smtpPortRaw > 0 ? smtpPortRaw : 1025),
    smtpSecure:
      overrides.smtpSecure !== undefined
        ? overrides.smtpSecure
        : parseBoolEnv(
            process.env.SMTP_SECURE,
            (overrides.smtpPort ?? (Number.isInteger(smtpPortRaw) && smtpPortRaw > 0 ? smtpPortRaw : 1025)) === 465,
          ),
    smtpUser: overrides.smtpUser ?? process.env.SMTP_USER?.trim() ?? '',
    smtpPass: overrides.smtpPass ?? process.env.SMTP_PASS ?? '',
    smtpFrom: overrides.smtpFrom ?? process.env.SMTP_FROM ?? 'no-reply@gravityslice.local',
    smtpTimeoutMs: overrides.smtpTimeoutMs ?? parseIntEnv(process.env.SMTP_TIMEOUT_MS, 10_000, 1000),
    smsMode: overrides.smsMode ?? parseSmsMode(process.env.SMS_MODE, nodeEnv, allowedOrigins),
    aliAccessKeyId: overrides.aliAccessKeyId ?? process.env.ALIBABA_CLOUD_ACCESS_KEY_ID?.trim() ?? '',
    aliAccessKeySecret: overrides.aliAccessKeySecret ?? process.env.ALIBABA_CLOUD_ACCESS_KEY_SECRET?.trim() ?? '',
    aliSmsSignName: overrides.aliSmsSignName ?? process.env.ALI_SMS_SIGN_NAME?.trim() ?? '',
    aliSmsTemplateCode: overrides.aliSmsTemplateCode ?? process.env.ALI_SMS_TEMPLATE_CODE?.trim() ?? '',
    aliSmsCodeParam: overrides.aliSmsCodeParam ?? (process.env.ALI_SMS_CODE_PARAM_NAME?.trim() || 'code'),
    aliSmsMinParam: overrides.aliSmsMinParam ?? process.env.ALI_SMS_MIN_PARAM_NAME?.trim() ?? '',
    aliSmsSchemeName: overrides.aliSmsSchemeName ?? process.env.ALI_SMS_SCHEME_NAME?.trim() ?? '',
    aliSmsEndpoint: overrides.aliSmsEndpoint ?? (process.env.ALI_SMS_ENDPOINT?.trim() || 'dypnsapi.aliyuncs.com'),
    smsTimeoutMs: overrides.smsTimeoutMs ?? parseIntEnv(process.env.SMS_TIMEOUT_MS, 10_000, 1000),
    smsIpHourlyLimit: overrides.smsIpHourlyLimit ?? parseIntEnv(process.env.GS_SMS_IP_HOURLY_LIMIT, 10, 1),
    smsDailyCap: overrides.smsDailyCap ?? parseIntEnv(process.env.GS_SMS_DAILY_CAP, 200, 1),
    emailIpHourlyLimit: overrides.emailIpHourlyLimit ?? parseIntEnv(process.env.GS_EMAIL_IP_HOURLY_LIMIT, 20, 1),
    emailDailyCap: overrides.emailDailyCap ?? parseIntEnv(process.env.GS_EMAIL_DAILY_CAP, 90, 1),
    registerIpDailyLimit: overrides.registerIpDailyLimit ?? parseIntEnv(process.env.GS_REGISTER_IP_DAILY_LIMIT, 10, 1),
    authEmailOnly:
      overrides.authEmailOnly !== undefined
        ? overrides.authEmailOnly
        : parseBoolEnv(process.env.GS_AUTH_EMAIL_ONLY, false),
    inviteRequired:
      overrides.inviteRequired !== undefined
        ? overrides.inviteRequired
        : parseBoolEnv(process.env.GS_INVITE_REQUIRED, false),
    guestRetentionDays: Math.min(
      365,
      overrides.guestRetentionDays ?? parseIntEnv(process.env.GS_GUEST_RETENTION_DAYS, 30, 1),
    ),
    s3Endpoint,
    s3PublicEndpoint,
    s3Bucket: overrides.s3Bucket ?? process.env.S3_BUCKET?.trim() ?? 'gs-media',
    s3Region: overrides.s3Region ?? process.env.S3_REGION?.trim() ?? 'us-east-1',
    s3AccessKey: overrides.s3AccessKey ?? readSecret('GS_S3_ACCESS_KEY', 'gravityslice', nodeEnv),
    s3SecretKey: overrides.s3SecretKey ?? readSecret('GS_S3_SECRET_KEY', 'gravityslice123', nodeEnv),
    s3ForcePathStyle:
      overrides.s3ForcePathStyle !== undefined
        ? overrides.s3ForcePathStyle
        : parseBoolEnv(process.env.S3_FORCE_PATH_STYLE, true),
    s3SkipBucketInit:
      overrides.s3SkipBucketInit !== undefined
        ? overrides.s3SkipBucketInit
        : parseBoolEnv(process.env.S3_SKIP_BUCKET_INIT, false),
    s3CdnBaseUrl: (overrides.s3CdnBaseUrl ?? process.env.S3_CDN_BASE_URL?.trim() ?? '').replace(/\/+$/, ''),
    amapKey: overrides.amapKey ?? process.env.AMAP_KEY?.trim() ?? '',
    logLevel: overrides.logLevel ?? process.env.LOG_LEVEL ?? 'info',
    cookieSecureOverride,
    realtimePublicUrl:
      overrides.realtimePublicUrl ?? (process.env.GS_REALTIME_PUBLIC_URL?.trim() || 'ws://127.0.0.1:8788/rt'),
    rtChannelPrefix:
      overrides.rtChannelPrefix ?? (process.env.GS_RT_CHANNEL_PREFIX?.trim() || (nodeEnv === 'test' ? 'gs:rt:test' : 'gs:rt')),
    vidStreamPrefix:
      overrides.vidStreamPrefix ?? (process.env.GS_VID_STREAM_PREFIX?.trim() || (nodeEnv === 'test' ? 'gs:vid:test' : 'gs:vid')),
    stickerBaseUrl: overrides.stickerBaseUrl ?? (process.env.GS_STICKER_BASE_URL?.trim() || '/stickers'),
    trustProxy:
      overrides.trustProxy !== undefined
        ? overrides.trustProxy
        : parseTrustProxy(process.env.GS_TRUST_PROXY ?? DEFAULT_TRUST_PROXY),
    argon2MaxConcurrency:
      overrides.argon2MaxConcurrency ?? parseIntEnv(process.env.GS_ARGON2_MAX_CONCURRENCY, 2, 1),
    argon2MaxQueue: overrides.argon2MaxQueue ?? parseIntEnv(process.env.GS_ARGON2_MAX_QUEUE, 16, 0),
    argon2QueueTimeoutMs:
      overrides.argon2QueueTimeoutMs ?? parseIntEnv(process.env.GS_ARGON2_QUEUE_TIMEOUT_MS, 3000, 50),
    adminOperator: overrides.adminOperator ?? (process.env.GS_ADMIN_OPERATOR?.trim() || 'admin'),
    moderationProvider: (() => {
      const raw = (overrides.moderationProvider ?? process.env.GS_MODERATION_PROVIDER?.trim() ?? 'local').toLowerCase()
      return raw === 'aliyun' || raw === 'tencent' ? raw : 'local'
    })(),
    moderationFailMode: (() => {
      const raw = (overrides.moderationFailMode ?? process.env.GS_MODERATION_FAIL_MODE?.trim() ?? 'review').toLowerCase()
      return raw === 'block' ? 'block' : 'review'
    })(),
    moderationTimeoutMs:
      overrides.moderationTimeoutMs ?? parseIntEnv(process.env.GS_MODERATION_TIMEOUT_MS, 2500, 500),
    moderationAccessKey: overrides.moderationAccessKey ?? process.env.GS_MODERATION_ACCESS_KEY?.trim() ?? '',
    moderationSecretKey: overrides.moderationSecretKey ?? process.env.GS_MODERATION_SECRET_KEY?.trim() ?? '',
    moderationEndpoint: (overrides.moderationEndpoint ?? process.env.GS_MODERATION_ENDPOINT?.trim() ?? '').replace(/\/+$/, ''),
    moderationRegion: overrides.moderationRegion ?? process.env.GS_MODERATION_REGION?.trim() ?? '',
    sentryDsn: overrides.sentryDsn ?? process.env.GS_SENTRY_DSN?.trim() ?? '',
    sentryEnv: overrides.sentryEnv ?? (process.env.GS_SENTRY_ENV?.trim() || nodeEnv),
    sentryRelease: overrides.sentryRelease ?? (process.env.GS_SENTRY_RELEASE?.trim() || '1.1.0'),
    slowRequestMs: overrides.slowRequestMs ?? parseIntEnv(process.env.GS_SLOW_REQUEST_MS, 500, 50),
    realtimeInternalMetricsUrl:
      overrides.realtimeInternalMetricsUrl ?? process.env.GS_RT_INTERNAL_METRICS_URL?.trim() ?? '',
    llmApiKey: overrides.llmApiKey ?? process.env.GS_LLM_API_KEY?.trim() ?? '',
    llmBaseUrl: (overrides.llmBaseUrl ?? (process.env.GS_LLM_BASE_URL?.trim() || 'https://api.deepseek.com')).replace(
      /\/+$/,
      '',
    ),
    llmModel: overrides.llmModel ?? (process.env.GS_LLM_MODEL?.trim() || 'deepseek-flash'),
    llmTimeoutMs: overrides.llmTimeoutMs ?? parseIntEnv(process.env.GS_LLM_TIMEOUT_MS, 6000, 1000),
    agentAuditMode: overrides.agentAuditMode ?? parseAgentAuditMode(process.env.GS_AGENT_AUDIT_MODE),
    agentAutoHide:
      overrides.agentAutoHide !== undefined
        ? overrides.agentAutoHide
        : (process.env.GS_AGENT_AUTO_HIDE?.trim().toLowerCase() ?? '') === 'on',
    agentSampleRate: overrides.agentSampleRate ?? parseRateEnv(process.env.GS_AGENT_SAMPLE_RATE, 0.05),
    agentJevConcurrency: overrides.agentJevConcurrency ?? parseIntEnv(process.env.GS_AGENT_JEV_CONCURRENCY, 1, 1),
    agentL2TimeoutMs: overrides.agentL2TimeoutMs ?? parseIntEnv(process.env.GS_AGENT_L2_TIMEOUT_MS, 30_000, 1000),
    agentHeartbeatStaleS: overrides.agentHeartbeatStaleS ?? parseIntEnv(process.env.GS_AGENT_HEARTBEAT_STALE_S, 120, 10),
    agentMaxLagS: overrides.agentMaxLagS ?? parseIntEnv(process.env.GS_AGENT_MAX_LAG_S, 600, 30),
    agentStreamPrefix:
      overrides.agentStreamPrefix ??
      (process.env.GS_AGENT_STREAM_PREFIX?.trim() || (nodeEnv === 'test' ? 'gs:agent:test' : 'gs:agent')),
    agentWorkerEnabled:
      overrides.agentWorkerEnabled !== undefined
        ? overrides.agentWorkerEnabled
        : parseBoolEnv(process.env.GS_AGENT_WORKER_ENABLED, true),
    agentAuthorSalt: overrides.agentAuthorSalt ?? process.env.GS_AGENT_AUTHOR_SALT?.trim() ?? '',
    agentRoDatabaseUrl: overrides.agentRoDatabaseUrl ?? process.env.GS_AGENT_RO_DATABASE_URL?.trim() ?? '',
    decisionApiKey: overrides.decisionApiKey ?? decisionGroup.apiKey,
    decisionBaseUrl: (overrides.decisionBaseUrl ?? decisionGroup.baseUrl).replace(/\/+$/, ''),
    decisionModel: overrides.decisionModel ?? decisionGroup.model,
  }
}
