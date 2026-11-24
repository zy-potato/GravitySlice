/**
 * V1.0-2 基础纯函数单测（DATA.md §32.1、§32.2）：
 * - src/lib/hash.ts：纯 TS SHA-256 标准向量、UTF-8 中文 / emoji / 孤立代理项与 node:crypto 对拍
 * - src/lib/sliceId.ts：格式规整、7 类靓号预留池命中、大样本随机分布与碰撞重试
 * - src/lib/auth.ts：手机号 / 邮箱规整脱敏、确定性哈希、预留渠道 not_implemented
 */
import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'

import { DataError, createMemoryStore } from '@/data/store'
import {
  ACTIVE_AUTH_PROVIDERS,
  AUTH_PROVIDERS,
  hashIdentifier,
  maskEmail,
  maskPhone,
  normalizeEmail,
  normalizePhone,
  type AuthProvider,
} from '@/lib/auth'
import { sha256Hex } from '@/lib/hash'
import {
  SLICE_ID_PATTERN,
  generateRandomSliceId,
  inspectSliceId,
  isReservedSliceId,
  isValidSliceId,
  normalizeSliceId,
  type ReservedSliceIdReason,
} from '@/lib/sliceId'

describe('src/lib/hash.ts — sha256Hex', () => {
  it('FIPS 180-4 标准测试向量完全一致', () => {
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
    expect(sha256Hex('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq')).toBe(
      '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
    )
    expect(sha256Hex('abcdefghbcdefghicdefghijdefghijkefghijklfghijklmghijklmnhijklmnoijklmnopjklmnopqklmnopqrlmnopqrsmnopqrstnopqrstu')).toBe(
      'cf5b16a778af8380036ce59e7b0492370b249b11e8f07a51afac45037afee9d1',
    )
  })

  it('块边界（55/56/63/64/65/128 字节）、中文、emoji 与孤立代理项与 node:crypto UTF-8 哈希一致', () => {
    const samples = [
      'a'.repeat(55),
      'a'.repeat(56),
      'a'.repeat(63),
      'a'.repeat(64),
      'a'.repeat(65),
      'a'.repeat(128),
      '引力切片 GravitySlice',
      'gs-auth-v1:phone:13800138000',
      'gs-auth-v1:email:alice@example.com',
      '咖啡☕️夜跑🏃\u200D♂️🚀😀',
      'café naïve résumé Ω λ',
      '孤立高代理\uD800结尾',
      '孤立低代理\uDC00结尾',
      '\uD800\uD800\uDC00',
    ]
    for (const sample of samples) {
      const expected = createHash('sha256').update(sample, 'utf8').digest('hex')
      const actual = sha256Hex(sample)
      expect(actual, `sample=${JSON.stringify(sample)}`).toBe(expected)
      expect(actual).toMatch(/^[0-9a-f]{64}$/)
    }
  })
})

describe('src/lib/sliceId.ts — 专属引力号与 7 类靓号预留池', () => {
  it('格式校验与大小写规整', () => {
    expect(SLICE_ID_PATTERN.test('XL29471835')).toBe(true)
    expect(SLICE_ID_PATTERN.test('GS73910482')).toBe(true)
    expect(isValidSliceId('XL29471835')).toBe(true)
    expect(isValidSliceId('GS00000000')).toBe(true)
    expect(normalizeSliceId('  xl29471835  ')).toBe('XL29471835')
    expect(normalizeSliceId('\tgs88888888\n')).toBe('GS88888888')
    expect(normalizeSliceId(123 as unknown as string)).toBe('')

    for (const bad of [
      '',
      'xl29471835', // 小写不通过严格 isValidSliceId
      'AB12345678', // 非法前缀
      'XL1234567',  // 7 位数字
      'XL123456789', // 9 位数字
      'GS1234567A', // 含字母
      'XL 12345678',
      '12345678',
      null,
      undefined,
      12345678,
    ]) {
      expect(isValidSliceId(bad), String(bad)).toBe(false)
    }

    const invalid = inspectSliceId('ab12345678')
    expect(invalid).toEqual({
      valid: false,
      normalized: 'AB12345678',
      reserved: false,
      reservedReason: null,
      reservedLabel: null,
    })
  })

  it('全部 7 类预留靓号池精准命中并返回对应 reservedReason 与 reservedLabel', () => {
    const cases: Array<[string, ReservedSliceIdReason, string]> = [
      // 1. 全零
      ['XL00000000', 'all_zero', '全零预留号'],
      ['gs00000000', 'all_zero', '全零预留号'],
      // 2. 极小号段（前 5 位为 0）
      ['XL00000001', 'low_number', '极小号段预留号'],
      ['GS00000999', 'low_number', '极小号段预留号'],
      ['XL00000520', 'low_number', '极小号段预留号'],
      // 3. 整号（后 5 位全 0）
      ['GS10000000', 'round_million', '整号预留号'],
      ['XL52000000', 'round_million', '整号预留号'],
      ['GS12300000', 'round_million', '整号预留号'],
      // 4. 连同豹子（任意连续 >= 5 位相同，或末尾连续 4 位相同）
      ['GS88888888', 'repeating', '连同豹子预留号'],
      ['XL12388888', 'repeating', '连同豹子预留号'],
      ['XL77777123', 'repeating', '连同豹子预留号'],
      ['XL12346666', 'repeating', '连同豹子预留号'],
      ['GS29158888', 'repeating', '连同豹子预留号'],
      // 5. 顺子连号（连续 >= 6 位严格递增或严格递减）
      ['XL01234567', 'sequential', '顺子连号预留号'],
      ['GS12345678', 'sequential', '顺子连号预留号'],
      ['XL00123456', 'sequential', '顺子连号预留号'],
      ['GS99345678', 'sequential', '顺子连号预留号'],
      ['XL87654321', 'sequential', '顺子连号预留号'],
      ['GS98765432', 'sequential', '顺子连号预留号'],
      ['XL54321099', 'sequential', '顺子连号预留号'],
      // 6. 对称规律（AABBCCDD / AAAABBBB / ABABABAB / ABCDABCD / ABCDDCBA）
      ['XL11223344', 'pattern', '对称规律预留号'],
      ['GS33337777', 'pattern', '对称规律预留号'],
      ['XL19191919', 'pattern', '对称规律预留号'],
      ['GS24682468', 'pattern', '对称规律预留号'],
      ['XL13577531', 'pattern', '对称规律预留号'],
      // 7. 纪念连号（含 5201314 或 1314520）
      ['XL52013140', 'auspicious', '纪念连号预留号'],
      ['GS95201314', 'auspicious', '纪念连号预留号'],
      ['XL13145209', 'auspicious', '纪念连号预留号'],
      ['GS81314520', 'auspicious', '纪念连号预留号'],
    ]

    const hitReasons = new Set<ReservedSliceIdReason>()
    for (const [raw, reason, label] of cases) {
      const info = inspectSliceId(raw)
      expect(info.valid, raw).toBe(true)
      expect(info.normalized, raw).toBe(raw.trim().toUpperCase())
      expect(info.reserved, raw).toBe(true)
      expect(info.reservedReason, raw).toBe(reason)
      expect(info.reservedLabel, raw).toBe(label)
      expect(isReservedSliceId(raw), raw).toBe(true)
      hitReasons.add(reason)
    }
    expect(hitReasons.size).toBe(7)
  })

  it('普通号段不被误判为预留（含边界值：00001002、12345000、5 位顺子、前 4 位相同）', () => {
    for (const normal of [
      'XL00001002',
      'GS12345000',
      'XL12345901', // 仅 5 位递增
      'GS88881234', // 仅前 4 位相同，非末尾 4 位也非 5 连同
      'XL29471835',
      'GS73910482',
      'gs61829304',
    ]) {
      const info = inspectSliceId(normal)
      expect(info.valid, normal).toBe(true)
      expect(info.reserved, normal).toBe(false)
      expect(info.reservedReason, normal).toBeNull()
      expect(info.reservedLabel, normal).toBeNull()
      expect(isReservedSliceId(normal), normal).toBe(false)
    }
  })

  it('大样本 generateRandomSliceId（2000 次）：XL 与 GS 均有分布、0 预留号泄漏、无重复', () => {
    const taken = new Set<string>()
    let xlCount = 0
    let gsCount = 0
    for (let i = 0; i < 2000; i += 1) {
      const id = generateRandomSliceId((candidate) => taken.has(candidate))
      expect(SLICE_ID_PATTERN.test(id)).toBe(true)
      expect(isReservedSliceId(id)).toBe(false)
      expect(taken.has(id)).toBe(false)
      taken.add(id)
      if (id.startsWith('XL')) xlCount += 1
      else if (id.startsWith('GS')) gsCount += 1
    }
    expect(taken.size).toBe(2000)
    expect(xlCount).toBeGreaterThan(700)
    expect(gsCount).toBeGreaterThan(700)
  })

  it('generateRandomSliceId 遇到预留号与已占用号自动重试，极端退化时顺序扫描兜底', () => {
    const seq = [
      1, 88_888_888, // GS88888888 → 预留号，跳过
      0, 29_471_835, // XL29471835 → 已占用，跳过
      1, 48_291_037, // GS48291037 → 可用，命中
    ]
    let cursor = 0
    const picked = generateRandomSliceId(
      (id) => id === 'XL29471835',
      () => seq[cursor++] ?? 0,
    )
    expect(picked).toBe('GS48291037')

    // 极端退化：randomInt 永远给全零预留号，走兜底扫描首个未预留且未占用的号
    const fallback = generateRandomSliceId(
      (id) => id === 'XL00001002',
      () => 0,
    )
    expect(fallback).toBe('XL00001003')
    expect(isReservedSliceId(fallback)).toBe(false)
  })
})

describe('src/lib/auth.ts — 凭证规整、脱敏、哈希与预留渠道', () => {
  it('手机号规整与脱敏（含空格/短横线/+86/86 前缀与非法输入拒绝）', () => {
    expect(normalizePhone('13800138000')).toBe('13800138000')
    expect(normalizePhone('  138-0013-8000  ')).toBe('13800138000')
    expect(normalizePhone('+86 139 1234 5678')).toBe('13912345678')
    expect(normalizePhone('86-199-8765-4321')).toBe('19987654321')
    expect(maskPhone('13800138000')).toBe('138****8000')
    expect(maskPhone('+86 138-0013-8000')).toBe('138****8000')
    expect(maskPhone('invalid')).toBe('***')

    for (const bad of [
      '',
      '   ',
      '12800138000', // 第二位非 3-9
      '23800138000', // 首位非 1
      '1380013800',  // 10 位
      '138001380000', // 12 位
      '+113800138000',
      '861380013800', // 12 位带 86
      '1380013800a',
      null as unknown as string,
    ]) {
      expect(normalizePhone(bad), String(bad)).toBeNull()
    }
  })

  it('邮箱规整与脱敏（大小写、长度上限 120、非法格式拒绝）', () => {
    expect(normalizeEmail('  Alice.Bob+1@Example.COM  ')).toBe('alice.bob+1@example.com')
    expect(normalizeEmail('a@b.co')).toBe('a@b.co')
    // 恰好 120 字符合法，121 字符拒绝
    const domain = '@example.com' // 12 chars
    const label60 = 'a'.repeat(60)
    const exact120 = `${label60}@${'b'.repeat(47)}.com` // 60 + 1 + 47 + 4 = 112... let's construct exact 120
    expect(exact120.length).toBeLessThanOrEqual(120)
    expect(normalizeEmail(`${'a'.repeat(64)}@${'b'.repeat(51)}.com`)).toHaveLength(120)
    expect(normalizeEmail(`${'a'.repeat(64)}@${'b'.repeat(52)}.com`)).toBeNull()
    expect(normalizeEmail(`${'a'.repeat(65)}${domain}`)).toBeNull()

    expect(maskEmail('a@example.com')).toBe('a***@example.com')
    expect(maskEmail('ab@example.com')).toBe('a***@example.com')
    expect(maskEmail('Alice@Example.com')).toBe('a***e@example.com')
    expect(maskEmail('not-an-email')).toBe('***')

    for (const bad of [
      '',
      'plain',
      '@example.com',
      'alice@',
      'alice@localhost',
      'alice@example.c', // TLD 仅 1 位
      'alice..bob@example.com',
      '.alice@example.com',
      'alice.@example.com',
      'alice@sub..example.com',
      'alice@-example.com',
      'alice@example-.com',
      'a b@example.com',
      'alice\u0007@example.com',
      'a@b@c.com',
      null as unknown as string,
    ]) {
      expect(normalizeEmail(bad), String(bad)).toBeNull()
    }
  })

  it('hashIdentifier 确定性、渠道隔离且与 sha256Hex 契约一致', () => {
    const h1 = hashIdentifier('phone', '13800138000')
    const h2 = hashIdentifier('phone', '13800138000')
    expect(h1).toBe(h2)
    expect(h1).toBe(sha256Hex('gs-auth-v1:phone:13800138000'))
    expect(h1).toMatch(/^[0-9a-f]{64}$/)
    expect(h1).not.toBe(hashIdentifier('email', '13800138000'))
    expect(h1).not.toBe(hashIdentifier('phone', '13800138001'))
    expect(ACTIVE_AUTH_PROVIDERS).toEqual(['phone', 'email'])
    expect(AUTH_PROVIDERS).toEqual(['phone', 'email', 'wechat_mp', 'wechat_app', 'apple'])
  })

  it('预留渠道 wechat_mp / wechat_app / apple 调用账号接口统一抛 not_implemented', () => {
    const store = createMemoryStore({ now: () => Date.UTC(2026, 10, 24, 6, 0, 0) })
    const guest = store.ensureVisitor({ ageConfirmedAt: new Date(Date.UTC(2026, 10, 24, 6, 0, 0)).toISOString() })
    // 准备一个正式账号测 bindIdentity
    const regGuest = store.ensureVisitor({ ageConfirmedAt: new Date(Date.UTC(2026, 10, 24, 6, 0, 0)).toISOString() })
    const sent = store.sendAuthCode({ visitorId: regGuest.id, provider: 'phone', identifier: '13800138001', purpose: 'upgrade' })
    store.upgradeGuestAccount(regGuest.id, { provider: 'phone', identifier: '13800138001', code: sent.demoCode! })

    const reservedProviders: AuthProvider[] = ['wechat_mp', 'wechat_app', 'apple']
    for (const provider of reservedProviders) {
      const check = (fn: () => unknown) => {
        try {
          fn()
          throw new Error('预期抛 DataError')
        } catch (err) {
          expect(err).toBeInstanceOf(DataError)
          expect((err as DataError).code).toBe('not_implemented')
          expect((err as DataError).reason).toBe('该登录方式将在后续版本开放')
        }
      }
      check(() => store.sendAuthCode({ provider, identifier: 'oid-1', purpose: 'login_or_register' }))
      check(() => store.authenticateWithCode({ provider, identifier: 'oid-1', code: '123456', ageConfirmed: true }))
      check(() => store.upgradeGuestAccount(guest.id, { provider, identifier: 'oid-1', code: '123456' }))
      check(() => store.bindIdentity(regGuest.id, { provider, identifier: 'oid-1', code: '123456' }))
    }
  })
})
