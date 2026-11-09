export function newId(): string {
  return globalThis.crypto.randomUUID()
}

const B64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'

/** 手写 base64url（无 padding），不依赖 Buffer/btoa，平台无关 */
function toBase64Url(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i]!
    const b1 = bytes[i + 1]
    const b2 = bytes[i + 2]
    out += B64URL[b0 >> 2]
    out += B64URL[((b0 & 3) << 4) | ((b1 ?? 0) >> 4)]
    if (b1 !== undefined) out += B64URL[((b1 & 15) << 2) | ((b2 ?? 0) >> 6)]
    if (b2 !== undefined) out += B64URL[b2 & 63]
  }
  return out
}

/** 访客密钥：32 字节随机数 → base64url，43 字符 */
export function newVisitorKey(): string {
  const bytes = new Uint8Array(32)
  globalThis.crypto.getRandomValues(bytes)
  return toBase64Url(bytes)
}

const SEED_CHARS = 'abcdefghijklmnopqrstuvwxyz0123456789'

/** 头像种子：8 位 [a-z0-9] */
export function newAvatarSeed(): string {
  const bytes = new Uint8Array(8)
  globalThis.crypto.getRandomValues(bytes)
  let out = ''
  for (const b of bytes) out += SEED_CHARS[b % 36]
  return out
}

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const VISITOR_KEY = /^[A-Za-z0-9_-]{43}$/
const AVATAR_SEED = /^[a-z0-9]{8}$/

export function isVisitorId(v: unknown): v is string {
  return typeof v === 'string' && UUID_V4.test(v)
}
export function isVisitorKey(v: unknown): v is string {
  return typeof v === 'string' && VISITOR_KEY.test(v)
}
export function isAvatarSeed(v: unknown): v is string {
  return typeof v === 'string' && AVATAR_SEED.test(v)
}
