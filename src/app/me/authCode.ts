import { useState } from 'react'
import { clsx as cx } from 'clsx'
import { AUTH_CODE_COOLDOWN_SECONDS, PASSWORD_MAX, PASSWORD_MIN, type AuthIdentityView } from '@/data'
import { useNow } from '@/components/useNow'

/** 验证码 / 密码表单的共用逻辑（DATA §39.3 / V1.4-1 F7）；零件在 authFields.tsx */

const VISIBLE_ASCII = /^[\x21-\x7e]+$/
const HAS_LETTER = /[A-Za-z]/
const HAS_DIGIT = /[0-9]/

export interface PasswordRuleItem {
  id: 'length' | 'letterAndDigit' | 'asciiNoSpace' | 'notSliceId' | 'notSameAsOld'
  label: string
  passed: boolean
  /** 用户已明确触犯该规则（如含空格、超长、与引力号/旧密码相同），输入过程中即标红 */
  violated: boolean
}

export interface PasswordRuleEval {
  rules: PasswordRuleItem[]
  allPassed: boolean
}

/** 实时校验密码规则（与 src/lib/password.ts 口径完全一致，V1.4-1 F7） */
export function evaluatePasswordRules(
  password: string,
  options?: {
    sliceId?: string | null
    oldPassword?: string | null
    requireDiffFromOld?: boolean
  },
): PasswordRuleEval {
  const len = [...password].length
  const hasValue = password.length > 0
  const rules: PasswordRuleItem[] = [
    {
      id: 'length',
      label: `${PASSWORD_MIN}–${PASSWORD_MAX} 位字符`,
      passed: len >= PASSWORD_MIN && len <= PASSWORD_MAX,
      violated: len > PASSWORD_MAX,
    },
    {
      id: 'letterAndDigit',
      label: '同时包含字母和数字',
      passed: HAS_LETTER.test(password) && HAS_DIGIT.test(password),
      violated: false,
    },
    {
      id: 'asciiNoSpace',
      label: '不含空格，仅字母、数字与英文符号',
      passed: hasValue && VISIBLE_ASCII.test(password),
      violated: hasValue && !VISIBLE_ASCII.test(password),
    },
  ]

  const trimmedSlice = options?.sliceId?.trim() ?? ''
  if (trimmedSlice) {
    const sameAsSlice = hasValue && password.toUpperCase() === trimmedSlice.toUpperCase()
    rules.push({
      id: 'notSliceId',
      label: '不能与引力号相同',
      passed: hasValue && !sameAsSlice,
      violated: sameAsSlice,
    })
  }

  if (options?.requireDiffFromOld) {
    const oldPw = options.oldPassword ?? ''
    const sameAsOld = hasValue && oldPw.length > 0 && password === oldPw
    rules.push({
      id: 'notSameAsOld',
      label: '不能与当前密码相同',
      passed: hasValue && !sameAsOld,
      violated: sameAsOld,
    })
  }

  return {
    rules,
    allPassed: rules.every((rule) => rule.passed),
  }
}

export const inputClass = (error: boolean) =>
  cx(
    'focus-ring h-11 w-full min-w-0 rounded-card bg-subtle px-3 text-base outline-none transition-[box-shadow] duration-micro',
    error && 'shadow-[inset_0_0_0_1.5px_var(--danger)] focus-visible:ring-danger!',
  )

export function providerLabel(provider: AuthIdentityView['provider']): string {
  return provider === 'email' ? '邮箱' : '手机号'
}

/** 发码冷却：start(秒) 起表，secondsLeft 每秒更新；reset 回到「获取验证码」 */
export function useCodeCooldown(active: boolean) {
  const [startedAt, setStartedAt] = useState(0)
  const [until, setUntil] = useState(0)
  const [total, setTotal] = useState(AUTH_CODE_COOLDOWN_SECONDS)
  const [sentOnce, setSentOnce] = useState(false)
  const now = useNow(active && until > 0)
  const effectiveNow = Math.max(now, startedAt)
  const secondsLeft = until > 0 ? Math.min(total, Math.max(0, Math.ceil((until - effectiveNow) / 1000))) : 0
  return {
    secondsLeft,
    sentOnce,
    start(seconds: number) {
      const at = Date.now()
      const sec = seconds || AUTH_CODE_COOLDOWN_SECONDS
      setTotal(sec)
      setStartedAt(at)
      setUntil(at + sec * 1000)
      setSentOnce(true)
    },
    reset() {
      setStartedAt(0)
      setUntil(0)
      setTotal(AUTH_CODE_COOLDOWN_SECONDS)
      setSentOnce(false)
    },
  }
}

