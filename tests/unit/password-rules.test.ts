import { describe, expect, it } from 'vitest'
import { evaluatePasswordRules } from '@/app/me/authCode'

describe('evaluatePasswordRules（V1.4-1 F7 密码实时校验）', () => {
  it('空密码全部未通过且不标违背', () => {
    const res = evaluatePasswordRules('', { sliceId: 'GS12345678' })
    expect(res.allPassed).toBe(false)
    expect(res.rules.every((r) => !r.passed && !r.violated)).toBe(true)
  })

  it('长度不足、缺字母或数字、超长都能精准标出对应规则', () => {
    const shortRes = evaluatePasswordRules('abc1')
    expect(shortRes.allPassed).toBe(false)
    expect(shortRes.rules.find((r) => r.id === 'length')?.passed).toBe(false)
    expect(shortRes.rules.find((r) => r.id === 'letterAndDigit')?.passed).toBe(true)
    expect(shortRes.rules.find((r) => r.id === 'asciiNoSpace')?.passed).toBe(true)

    const lettersOnly = evaluatePasswordRules('abcdefghij')
    expect(lettersOnly.allPassed).toBe(false)
    expect(lettersOnly.rules.find((r) => r.id === 'length')?.passed).toBe(true)
    expect(lettersOnly.rules.find((r) => r.id === 'letterAndDigit')?.passed).toBe(false)

    const tooLong = evaluatePasswordRules('a1'.repeat(17))
    expect(tooLong.allPassed).toBe(false)
    expect(tooLong.rules.find((r) => r.id === 'length')).toMatchObject({ passed: false, violated: true })
  })

  it('包含空格或非 ASCII 字符立即标记 asciiNoSpace 违背', () => {
    const withSpace = evaluatePasswordRules('abc 12345678')
    expect(withSpace.allPassed).toBe(false)
    expect(withSpace.rules.find((r) => r.id === 'asciiNoSpace')).toMatchObject({ passed: false, violated: true })

    const withChinese = evaluatePasswordRules('abc12345引力')
    expect(withChinese.allPassed).toBe(false)
    expect(withChinese.rules.find((r) => r.id === 'asciiNoSpace')).toMatchObject({ passed: false, violated: true })
  })

  it('与引力号相同（不区分大小写）立即标记 notSliceId 违背', () => {
    const same = evaluatePasswordRules('gs12345678', { sliceId: 'GS12345678' })
    expect(same.allPassed).toBe(false)
    expect(same.rules.find((r) => r.id === 'notSliceId')).toMatchObject({ passed: false, violated: true })

    const diff = evaluatePasswordRules('Gravity2026!', { sliceId: 'GS12345678' })
    expect(diff.allPassed).toBe(true)
    expect(diff.rules.find((r) => r.id === 'notSliceId')).toMatchObject({ passed: true, violated: false })
  })

  it('修改密码模式下与当前密码相同立即标记 notSameAsOld 违背', () => {
    const same = evaluatePasswordRules('Gravity2026!', {
      sliceId: 'GS12345678',
      oldPassword: 'Gravity2026!',
      requireDiffFromOld: true,
    })
    expect(same.allPassed).toBe(false)
    expect(same.rules.find((r) => r.id === 'notSameAsOld')).toMatchObject({ passed: false, violated: true })

    const diff = evaluatePasswordRules('Slice2027go', {
      sliceId: 'GS12345678',
      oldPassword: 'Gravity2026!',
      requireDiffFromOld: true,
    })
    expect(diff.allPassed).toBe(true)
    expect(diff.rules.find((r) => r.id === 'notSameAsOld')).toMatchObject({ passed: true, violated: false })
  })
})
