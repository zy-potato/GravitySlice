import { useState } from 'react'
import { clsx as cx } from 'clsx'
import { AUTH_CODE_COOLDOWN_SECONDS, type AuthIdentityView } from '@/data'
import { useNow } from '@/components/useNow'

/** 验证码 / 密码表单的共用逻辑（DATA §39.3）；零件在 authFields.tsx */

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

