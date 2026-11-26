/**
 * 服务端环境变量配置（DATA §41.1、§41.3）。
 * 严禁读取 .env 文件；只读 process.env，本机开发提供安全非生产缺省值。
 */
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
  smtpFrom: string
  logLevel: string
  cookieSecureOverride?: boolean
}

const DEV_AUTH_PEPPER = 'dev-local-auth-pepper-change-in-production-32bytes'
const DEV_OTP_PEPPER = 'dev-local-otp-pepper-change-in-production-32bytes'
const DEV_ENC_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
const DEFAULT_ORIGINS = 'http://localhost:5173,http://127.0.0.1:5173,http://localhost:5199,http://127.0.0.1:5199'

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
    allowedOrigins: overrides.allowedOrigins ?? parseOrigins(process.env.GS_ALLOWED_ORIGINS ?? DEFAULT_ORIGINS),
    smtpHost: overrides.smtpHost ?? process.env.SMTP_HOST ?? '127.0.0.1',
    smtpPort: overrides.smtpPort ?? (Number.isInteger(smtpPortRaw) && smtpPortRaw > 0 ? smtpPortRaw : 1025),
    smtpFrom: overrides.smtpFrom ?? process.env.SMTP_FROM ?? 'no-reply@gravityslice.local',
    logLevel: overrides.logLevel ?? process.env.LOG_LEVEL ?? 'info',
    cookieSecureOverride,
  }
}
