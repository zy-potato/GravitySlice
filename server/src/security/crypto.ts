import crypto from 'node:crypto'
import type { AuthCodePurpose } from '@/data/constants'
import type { AuthProvider } from '@/lib/auth'

export function hmacSha256Hex(secret: string, value: string): string {
  return crypto.createHmac('sha256', secret).update(value, 'utf8').digest('hex')
}

/** 服务端盲索引（DATA §41.3）：绑定服务端 pepper 防 10^10 手机号空间彩虹表穷举 */
export function blindIdentifierHash(authPepper: string, provider: AuthProvider, normalized: string): string {
  return hmacSha256Hex(authPepper, `gs-auth-v2:${provider}:${normalized}`)
}

/** 服务端 OTP 哈希：绑定 purpose / provider / identifierHash，防止跨用途、跨通道复用同一个 6 位码 */
export function otpDigestHash(
  otpPepper: string,
  purpose: AuthCodePurpose,
  provider: AuthProvider,
  identifierHash: string,
  code: string,
): string {
  return hmacSha256Hex(otpPepper, `${purpose}:${provider}:${identifierHash}:${code}`)
}

/** AES-256-GCM 认证加密（格式 v1:<12B ivHex>:<16B tagHex>:<cipherHex>），仅用于存储验证码投递密文并防篡改 */
export function encryptText(encKeyHex: string, plain: string): string {
  const key = Buffer.from(encKeyHex, 'hex')
  if (key.length !== 32) throw new Error('Invalid AES-256-GCM key length')
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv)
  const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return `v1:${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`
}

export function decryptText(encKeyHex: string, cipherText: string): string {
  const parts = cipherText.split(':')
  if (parts.length !== 4 || parts[0] !== 'v1') throw new Error('Invalid ciphertext format')
  const key = Buffer.from(encKeyHex, 'hex')
  if (key.length !== 32) throw new Error('Invalid AES-256-GCM key length')
  const iv = Buffer.from(parts[1]!, 'hex')
  const tag = Buffer.from(parts[2]!, 'hex')
  const data = Buffer.from(parts[3]!, 'hex')
  if (iv.length !== 12 || tag.length !== 16) throw new Error('Invalid ciphertext parameters')
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv)
  decipher.setAuthTag(tag)
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8')
}

export function generateOpaqueToken(): string {
  return crypto.randomBytes(32).toString('base64url')
}

export function generateSixDigitCode(): string {
  return String(crypto.randomInt(0, 1_000_000)).padStart(6, '0')
}

export function sha256HexNode(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex')
}

/** 先分别取定长 SHA-256 再做常数时间比对，避免长度泄露与字符串比对的计时侧信道 */
export function constantTimeEqualStr(a: string, b: string): boolean {
  if (!a || !b) return false
  const da = crypto.createHash('sha256').update(a, 'utf8').digest()
  const db = crypto.createHash('sha256').update(b, 'utf8').digest()
  return crypto.timingSafeEqual(da, db)
}
