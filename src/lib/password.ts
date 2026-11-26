/**
 * 引力号登录密码（DATA §39.1）：校验、PBKDF2-HMAC-SHA256 哈希与常量时间比对。
 * 平台无关：只用 src/lib/hash.ts 的纯 TS SHA-256 与 globalThis.crypto.getRandomValues，不碰 window / DOM。
 * 任何错误信息、日志都不得包含明文密码或哈希。
 */
import { DataError } from '@/data/errors'

import { bytesToHex, pbkdf2HmacSha256, utf8Bytes } from './hash'

export const PASSWORD_MIN = 8
export const PASSWORD_MAX = 32
/** local 内存实现的迭代次数；V1.2 服务端改 argon2id，按前缀识别并在登录成功后重哈希 */
export const PASSWORD_KDF_ITERATIONS = 10_000

const PREFIX = 'pbkdf2-sha256'
const SALT_BYTES = 16
const HASH_BYTES = 32
/** 存储格式（与 DATA §39.2 本机恢复校验正则一致，迭代次数限定 1000–1,000,000） */
export const PASSWORD_HASH_PATTERN = /^pbkdf2-sha256\$([1-9]\d{3,5}|1000000)\$[0-9a-f]{32}\$[0-9a-f]{64}$/
const PARSE_PATTERN = /^pbkdf2-sha256\$([1-9]\d{3,5}|1000000)\$([0-9a-f]{32})\$([0-9a-f]{64})$/

const VISIBLE_ASCII = /^[\x21-\x7e]+$/
const HAS_LETTER = /[A-Za-z]/
const HAS_DIGIT = /[0-9]/

/**
 * 不 trim；长度 8–32；仅可见 ASCII（0x21–0x7E，不含空格）；必须同时含字母与数字；不得等于本人引力号（不区分大小写）。
 * 失败抛 DataError(reason, 'invalid_input', 'password')。
 */
export function validatePassword(raw: string, sliceId?: string | null): void {
  if (typeof raw !== 'string') {
    throw new DataError('密码需为 8–32 位', 'invalid_input', 'password')
  }
  const length = [...raw].length
  if (length < PASSWORD_MIN || length > PASSWORD_MAX) {
    throw new DataError('密码需为 8–32 位', 'invalid_input', 'password')
  }
  if (!VISIBLE_ASCII.test(raw)) {
    throw new DataError('密码只能包含字母、数字和英文符号，不能有空格', 'invalid_input', 'password')
  }
  if (!HAS_LETTER.test(raw) || !HAS_DIGIT.test(raw)) {
    throw new DataError('密码需同时包含字母和数字', 'invalid_input', 'password')
  }
  if (typeof sliceId === 'string' && sliceId.trim() !== '' && raw.toUpperCase() === sliceId.trim().toUpperCase()) {
    throw new DataError('密码不能与引力号相同', 'invalid_input', 'password')
  }
}

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2)
  for (let i = 0; i < out.length; i += 1) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16)
  return out
}

function derive(password: string, salt: Uint8Array, iterations: number): Uint8Array {
  return pbkdf2HmacSha256(utf8Bytes(password), salt, iterations, HASH_BYTES)
}

/**
 * PBKDF2-HMAC-SHA256，16 字节随机盐，32 字节输出；
 * 返回 `pbkdf2-sha256$<iterations>$<saltHex>$<hashHex>`。salt 仅供测试固定，须为 16 字节。
 */
export function hashPassword(password: string, salt?: Uint8Array): string {
  if (typeof password !== 'string') throw new TypeError('password must be a string')
  let saltBytes: Uint8Array
  if (salt === undefined) {
    const generated = new Uint8Array(SALT_BYTES)
    globalThis.crypto.getRandomValues(generated)
    saltBytes = generated
  } else {
    if (!(salt instanceof Uint8Array) || salt.length !== SALT_BYTES) {
      throw new TypeError(`salt must be ${SALT_BYTES} bytes`)
    }
    saltBytes = salt
  }
  const hash = derive(password, saltBytes, PASSWORD_KDF_ITERATIONS)
  return `${PREFIX}$${PASSWORD_KDF_ITERATIONS}$${bytesToHex(saltBytes)}$${bytesToHex(hash)}`
}

/** 是否为合法的存储格式（本机恢复校验用） */
export function isPasswordHashFormat(value: unknown): value is string {
  return typeof value === 'string' && PASSWORD_HASH_PATTERN.test(value)
}

/** 常量时间比较两段等长字节；长度不同直接 false（长度本身不是秘密） */
function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i += 1) diff |= a[i]! ^ b[i]!
  return diff === 0
}

/** 解析存储串，按其 iterations 重算并常量时间比较；格式非法或密码不是字符串返回 false（不抛） */
export function verifyPassword(password: string, stored: string): boolean {
  if (typeof stored !== 'string') return false
  const match = PARSE_PATTERN.exec(stored)
  if (!match) return false
  const iterations = Number(match[1])
  if (!Number.isSafeInteger(iterations) || iterations < 1000 || iterations > 1_000_000) return false
  if (typeof password !== 'string') return false
  const expected = hexToBytes(match[3]!)
  const actual = derive(password, hexToBytes(match[2]!), iterations)
  return constantTimeEqual(actual, expected)
}
