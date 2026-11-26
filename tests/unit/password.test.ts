/**
 * V1.1-6b 引力号密码纯函数单测（DATA §39.1）：validatePassword / hashPassword / verifyPassword 与 PBKDF2 对照 node:crypto。
 */
import { pbkdf2Sync } from 'node:crypto'
import { describe, expect, it } from 'vitest'

import { DataError } from '@/data/errors'
import { bytesToHex, pbkdf2HmacSha256, utf8Bytes } from '@/lib/hash'
import {
  PASSWORD_HASH_PATTERN,
  PASSWORD_KDF_ITERATIONS,
  PASSWORD_MAX,
  PASSWORD_MIN,
  hashPassword,
  isPasswordHashFormat,
  validatePassword,
  verifyPassword,
} from '@/lib/password'

const MSG_LEN = '密码需为 8–32 位'
const MSG_CHARSET = '密码只能包含字母、数字和英文符号，不能有空格'
const MSG_MIX = '密码需同时包含字母和数字'
const MSG_SAME = '密码不能与引力号相同'

function errOf(raw: string, sliceId?: string | null): DataError | null {
  try {
    validatePassword(raw, sliceId)
  } catch (e) {
    expect(e).toBeInstanceOf(DataError)
    return e as DataError
  }
  return null
}

describe('validatePassword', () => {
  it('常量', () => {
    expect([PASSWORD_MIN, PASSWORD_MAX, PASSWORD_KDF_ITERATIONS]).toEqual([8, 32, 10_000])
  })

  it('长度边界 7 / 8 / 32 / 33', () => {
    const e7 = errOf('abcde12')
    expect([e7?.reason, e7?.code, e7?.field]).toEqual([MSG_LEN, 'invalid_input', 'password'])
    expect(errOf('abcdef12')).toBeNull()
    expect(errOf('a1' + 'x'.repeat(30))).toBeNull()
    expect(errOf('a1' + 'x'.repeat(31))?.reason).toBe(MSG_LEN)
    expect(errOf('')?.reason).toBe(MSG_LEN)
  })

  it('空格（含首尾，不 trim）与非 ASCII 报字符集错误', () => {
    for (const raw of ['abc 1234', ' abcd1234', 'abcd1234 ', 'abc\t1234', '密码abc12345', 'abcd1234é', 'abcd1234😀']) {
      const e = errOf(raw)
      expect([raw, e?.reason, e?.code, e?.field]).toEqual([raw, MSG_CHARSET, 'invalid_input', 'password'])
    }
  })

  it('纯字母 / 纯数字报需同时包含', () => {
    expect(errOf('abcdefgh')?.reason).toBe(MSG_MIX)
    expect(errOf('12345678')?.reason).toBe(MSG_MIX)
    expect(errOf('!!!!!!!!')?.reason).toBe(MSG_MIX)
    expect(errOf('abc!@#$%')?.reason).toBe(MSG_MIX)
    expect(errOf('abc123!@')).toBeNull()
  })

  it('不得等于本人引力号（不区分大小写）；未传 / 空引力号不校验', () => {
    expect(errOf('GS12345678', 'GS12345678')?.reason).toBe(MSG_SAME)
    expect(errOf('gs12345678', 'GS12345678')?.reason).toBe(MSG_SAME)
    expect(errOf('Xl12345678', ' xl12345678 ')?.reason).toBe(MSG_SAME)
    expect(errOf('GS12345678', 'GS12345679')).toBeNull()
    expect(errOf('GS12345678')).toBeNull()
    expect(errOf('GS12345678', null)).toBeNull()
    expect(errOf('GS12345678', '')).toBeNull()
  })

  it('非字符串入参按长度错误处理且只抛 DataError', () => {
    expect(errOf(undefined as unknown as string)?.reason).toBe(MSG_LEN)
    expect(errOf(12345678 as unknown as string)?.reason).toBe(MSG_LEN)
  })
})

describe('hashPassword / verifyPassword', () => {
  const salt = Uint8Array.from({ length: 16 }, (_, i) => i + 1)

  it('格式、随机盐与固定盐可复现', () => {
    const a = hashPassword('abcd1234')
    const b = hashPassword('abcd1234')
    expect(a).toMatch(PASSWORD_HASH_PATTERN)
    expect(a.startsWith(`pbkdf2-sha256$${PASSWORD_KDF_ITERATIONS}$`)).toBe(true)
    expect(a).not.toBe(b)
    expect(a.split('$')[2]).not.toBe(b.split('$')[2])
    expect(hashPassword('abcd1234', salt)).toBe(hashPassword('abcd1234', salt))
    expect(a).not.toContain('abcd1234')
    expect(isPasswordHashFormat(a)).toBe(true)
  })

  it('盐长度错误抛 TypeError', () => {
    expect(() => hashPassword('abcd1234', new Uint8Array(8))).toThrow(TypeError)
  })

  it('已知向量：与 node:crypto pbkdf2Sync 一致', () => {
    const stored = hashPassword('P@ss-w0rd!', salt)
    const [, iter, saltHex, hashHex] = stored.split('$')
    const expected = pbkdf2Sync('P@ss-w0rd!', Buffer.from(salt), Number(iter), 32, 'sha256').toString('hex')
    expect(saltHex).toBe(Buffer.from(salt).toString('hex'))
    expect(hashHex).toBe(expected)
    for (const [pw, s, n, len] of [
      ['password', 'salt', 1, 32],
      ['password', 'salt', 2, 32],
      ['passwordPASSWORDpassword', 'saltSALTsaltSALTsaltSALTsaltSALTsalt', 4096, 40],
    ] as const) {
      const got = bytesToHex(pbkdf2HmacSha256(utf8Bytes(pw), utf8Bytes(s), n, len))
      expect(got).toBe(pbkdf2Sync(pw, s, n, len, 'sha256').toString('hex'))
    }
  })

  it('verifyPassword 正确 / 错误 / 大小写敏感', () => {
    const stored = hashPassword('Abcd1234')
    expect(verifyPassword('Abcd1234', stored)).toBe(true)
    expect(verifyPassword('abcd1234', stored)).toBe(false)
    expect(verifyPassword('Abcd1234 ', stored)).toBe(false)
    expect(verifyPassword('', stored)).toBe(false)
  })

  it('按存储的 iterations 重算，且严格限定 1000–1,000,000 边界（code-v1.1-6b L-1）', () => {
    for (const iterations of [1000, 2000, 1_000_000]) {
      const digest = pbkdf2Sync('Abcd1234', Buffer.from(salt), iterations, 32, 'sha256').toString('hex')
      const custom = `pbkdf2-sha256$${iterations}$${bytesToHex(salt)}$${digest}`
      expect(isPasswordHashFormat(custom), `iter=${iterations}`).toBe(true)
      expect(verifyPassword('Abcd1234', custom), `iter=${iterations}`).toBe(true)
      expect(verifyPassword('Abcd1235', custom), `iter=${iterations}`).toBe(false)
    }
  })

  it('非法格式与越界迭代数一律返回 false，不抛（code-v1.1-6b L-1）', () => {
    const good = hashPassword('Abcd1234')
    const validIter1 = `pbkdf2-sha256$0001$${bytesToHex(salt)}$${pbkdf2Sync('Abcd1234', Buffer.from(salt), 1, 32, 'sha256').toString('hex')}`
    const validIter999 = `pbkdf2-sha256$0999$${bytesToHex(salt)}$${pbkdf2Sync('Abcd1234', Buffer.from(salt), 999, 32, 'sha256').toString('hex')}`
    const bad: unknown[] = [
      '', 'plain', null, undefined, 123, {},
      good.toUpperCase(),
      good.replace('pbkdf2-sha256', 'argon2id'),
      good.slice(0, -1),
      good + '0',
      good.replace(/\$\d+\$/, '$0001$'),
      good.replace(/\$\d+\$/, '$0999$'),
      good.replace(/\$\d+\$/, '$999$'),
      good.replace(/\$\d+\$/, '$1000001$'),
      good.replace(/\$\d+\$/, '$9999999$'),
      good.replace(/\$\d+\$/, '$12345678$'),
      validIter1,
      validIter999,
    ]
    for (const stored of bad) {
      expect(verifyPassword('Abcd1234', stored as string), String(stored)).toBe(false)
      expect(isPasswordHashFormat(stored), String(stored)).toBe(false)
    }
    expect(verifyPassword(undefined as unknown as string, good)).toBe(false)
  })
})
