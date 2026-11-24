/**
 * 登录凭证规整、脱敏与单向标识哈希（DATA.md §32.2）。
 * 平台无关：纯 TypeScript，不依赖 DOM / React / Node API。
 */
import { sha256Hex } from './hash'

export type AuthProvider = 'phone' | 'email' | 'wechat_mp' | 'wechat_app' | 'apple'
export type ActiveAuthProvider = 'phone' | 'email'

export const AUTH_PROVIDERS: readonly AuthProvider[] = ['phone', 'email', 'wechat_mp', 'wechat_app', 'apple']
export const ACTIVE_AUTH_PROVIDERS: readonly ActiveAuthProvider[] = ['phone', 'email']

const CN_MAINLAND_PHONE = /^1[3-9]\d{9}$/
const EMAIL_MAX_LENGTH = 120
const EMAIL_LOCAL_PATTERN = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/
const EMAIL_LABEL_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/
const EMAIL_TLD_PATTERN = /^[a-z]{2,63}$/

/**
 * 规整中国大陆 11 位手机号：去首尾空白与内部空格/短横线，允许可选前缀 +86 或 86（带分隔符）。
 * 不合法返回 null。
 */
export function normalizePhone(raw: string): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  let compact = trimmed.replace(/[ \t-]+/g, '')
  if (compact.startsWith('+86')) {
    compact = compact.slice(3)
  } else if (compact.startsWith('86') && compact.length === 13) {
    compact = compact.slice(2)
  }
  return CN_MAINLAND_PHONE.test(compact) ? compact : null
}

/** 手机号脱敏：138****8000 */
export function maskPhone(normalized: string): string {
  const clean = normalizePhone(normalized) ?? (typeof normalized === 'string' ? normalized.trim() : '')
  if (clean.length === 11) {
    return `${clean.slice(0, 3)}****${clean.slice(7)}`
  }
  return '***'
}

/**
 * 规整邮箱：去首尾空白并转小写，长度 <= 120，无控制字符/空白，不含连续 '..'，
 * 满足 local@domain.tld（域名每段合法且顶级域至少 2 个字母）。不合法返回 null。
 */
export function normalizeEmail(raw: string): string | null {
  if (typeof raw !== 'string') return null
  const email = raw.trim().toLowerCase()
  if (!email || email.length > EMAIL_MAX_LENGTH) return null
  for (let i = 0; i < email.length; i += 1) {
    const code = email.charCodeAt(i)
    if (code <= 0x20 || code === 0x7f) return null
  }
  if (email.includes('..')) return null

  const atIndex = email.indexOf('@')
  if (atIndex <= 0 || atIndex !== email.lastIndexOf('@')) return null

  const local = email.slice(0, atIndex)
  const domain = email.slice(atIndex + 1)

  if (local.length < 1 || local.length > 64) return null
  if (local.startsWith('.') || local.endsWith('.')) return null
  if (!EMAIL_LOCAL_PATTERN.test(local)) return null

  const labels = domain.split('.')
  if (labels.length < 2) return null
  for (const label of labels) {
    if (!EMAIL_LABEL_PATTERN.test(label)) return null
  }
  const tld = labels[labels.length - 1]!
  if (!EMAIL_TLD_PATTERN.test(tld)) return null

  return email
}

/** 邮箱脱敏：local <= 2 为 a***@domain，否则 a***z@domain */
export function maskEmail(normalized: string): string {
  const clean = normalizeEmail(normalized) ?? (typeof normalized === 'string' ? normalized.trim().toLowerCase() : '')
  const atIndex = clean.indexOf('@')
  if (atIndex <= 0) return '***'
  const local = clean.slice(0, atIndex)
  const domain = clean.slice(atIndex + 1)
  if (!domain) return '***'
  return local.length <= 2
    ? `${local[0]}***@${domain}`
    : `${local[0]}***${local[local.length - 1]}@${domain}`
}

/** 确定性单向凭证哈希：sha256Hex(`gs-auth-v1:${provider}:${normalized}`) */
export function hashIdentifier(provider: AuthProvider, normalized: string): string {
  return sha256Hex(`gs-auth-v1:${provider}:${normalized}`)
}
