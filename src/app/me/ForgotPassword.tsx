import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { ChevronLeft } from 'lucide-react'
import { Drawer } from 'vaul'
import { clsx as cx } from 'clsx'
import { DataError, PASSWORD_MAX, PASSWORD_MIN, data, validatePassword } from '@/data'
import { isValidSliceId, normalizeSliceId } from '@/lib/sliceId'
import { inputClass, useCodeCooldown } from '@/app/me/authCode'
import { CodeField, PasswordField } from '@/app/me/authFields'
import { Button } from '@/components/Button'

const RULE_HINT = `${PASSWORD_MIN}–${PASSWORD_MAX} 位，同时包含字母和数字，可用英文符号，不能有空格，不能和引力号相同`

/** 发码后统一的中立说明：不论账号是否存在、绑没绑定，界面都只说这一句（防账号存在性枚举，契约 §1.4） */
const NEUTRAL_SENT_NOTE = '如果该账号存在并绑定了邮箱或手机号，验证码已发出，5 分钟内有效。'

/**
 * 忘记密码（V1.3-3，docs/data/v1.3-3-auth-guest-slices.md §1.4），挂在 PasswordLogin 里、同属 AuthDrawer 懒块：
 * 引力号 / 邮箱 / 手机号 → 发 reset_password 验证码（统一中立文案）→ 新密码 + 再输一次 → resetPassword。
 * 新密码先在本地按同一规则校验，错了不消耗验证码；成功后回到登录视图并提示「密码已重置，请使用新密码登录」。
 * 本组件卸载即丢弃全部密码状态。
 */
export function ForgotPassword({
  initialAccount,
  onBack,
  onClose,
}: {
  initialAccount: string
  /** 返回登录视图：重置成功时带回 account（用于回填引力号），直接返回为 null */
  onBack: (resetAccount: string | null) => void
  onClose: () => void
}) {
  const accountInputId = useId()
  const accountErrorId = useId()
  const titleRef = useRef<HTMLHeadingElement>(null)
  const accountRef = useRef<HTMLInputElement>(null)
  const codeRef = useRef<HTMLInputElement>(null)
  const passwordRef = useRef<HTMLInputElement>(null)
  const confirmRef = useRef<HTMLInputElement>(null)

  const [account, setAccount] = useState(initialAccount)
  /** 验证码发给了哪个账号：改了账号就作废已发的码 */
  const [sentFor, setSentFor] = useState<string | null>(null)
  const [code, setCode] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [visible, setVisible] = useState(false)
  const [demoCode, setDemoCode] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [accountError, setAccountError] = useState<string | null>(null)
  const [codeError, setCodeError] = useState<string | null>(null)
  const [passwordError, setPasswordError] = useState<string | null>(null)
  const [confirmError, setConfirmError] = useState<string | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const formErrorRef = useRef<HTMLParagraphElement>(null)
  // 长表单底部的整体错误在 375px 上可能落在折叠线下：出现时滚进视野（design-v1.3-3 低 3）
  useEffect(() => {
    if (formError) formErrorRef.current?.scrollIntoView({ block: 'nearest' })
  }, [formError])
  const cooldown = useCodeCooldown(true)

  useEffect(() => {
    titleRef.current?.focus({ preventScroll: true })
  }, [])

  function clearErrors() {
    setAccountError(null)
    setCodeError(null)
    setPasswordError(null)
    setConfirmError(null)
    setFormError(null)
  }

  function routeError(err: unknown, fallback: string) {
    if (!(err instanceof DataError)) {
      setFormError(fallback)
      return
    }
    if (err.field === 'sliceId') {
      setAccountError(err.reason)
      accountRef.current?.focus()
      return
    }
    if (err.field === 'code') {
      setCodeError(err.reason)
      codeRef.current?.focus()
      return
    }
    if (err.field === 'password') {
      setPasswordError(err.reason)
      passwordRef.current?.focus()
      return
    }
    setFormError(err.reason)
  }

  async function handleSend() {
    if (sending || submitting || cooldown.secondsLeft > 0) return
    clearErrors()
    const target = account.trim()
    if (!target) {
      setAccountError('请输入引力号、邮箱或手机号')
      accountRef.current?.focus()
      return
    }
    setSending(true)
    try {
      const res = await data.sendAuthCode({ purpose: 'reset_password', account: target })
      cooldown.start(res.cooldownSeconds)
      setSentFor(target)
      setDemoCode(res.demoCode ?? null)
      codeRef.current?.focus()
    } catch (err) {
      routeError(err, '验证码发送失败，请稍后重试')
    } finally {
      setSending(false)
    }
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (submitting || sending) return
    clearErrors()
    const target = account.trim()
    if (!target) {
      setAccountError('请输入引力号、邮箱或手机号')
      accountRef.current?.focus()
      return
    }
    if (code.length !== 6 || sentFor !== target) {
      setCodeError(sentFor === target ? '请输入 6 位数字验证码' : '先获取验证码')
      codeRef.current?.focus()
      return
    }
    // 先在本地按同一规则校验，错了不消耗验证码；用引力号找回时顺带校验「不能和引力号相同」
    const normalized = normalizeSliceId(target)
    try {
      validatePassword(password, isValidSliceId(normalized) ? normalized : null)
    } catch (err) {
      setPasswordError(err instanceof DataError ? err.reason : '密码格式不对')
      passwordRef.current?.focus()
      return
    }
    if (confirm !== password) {
      setConfirmError('两次输入的密码不一致')
      confirmRef.current?.focus()
      return
    }
    setSubmitting(true)
    try {
      await data.resetPassword({ account: target, code, password })
      setPassword('')
      setConfirm('')
      onBack(target)
    } catch (err) {
      routeError(err, '没重置成功，请稍后重试')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <>
      <header className="flex shrink-0 items-start gap-2 px-4 pt-3 pb-3">
        <button
          type="button"
          aria-label="返回密码登录"
          data-testid="auth-forgot-back"
          disabled={submitting || sending}
          onClick={() => onBack(null)}
          className="focus-ring -mt-2 -ml-2 flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-card transition-transform duration-press ease-soft active:scale-[0.97] disabled:opacity-40"
        >
          <ChevronLeft size={20} strokeWidth={1.5} aria-hidden />
        </button>
        <div className="min-w-0 flex-1">
          <Drawer.Title asChild>
            <h2 ref={titleRef} tabIndex={-1} className="text-base font-semibold break-words outline-none">
              找回登录密码
            </h2>
          </Drawer.Title>
          <Drawer.Description className="mt-1 text-xs text-text-secondary text-pretty">
            输入引力号、邮箱或手机号，验证码会发到这个账号已绑定的邮箱或手机号。重置后全部设备都会退出登录。
          </Drawer.Description>
        </div>
      </header>

      <form
        onSubmit={(event) => void handleSubmit(event)}
        className="flex min-h-0 flex-1 flex-col"
        noValidate
        data-testid="auth-forgot-form"
      >
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-1">
          <div>
            <label htmlFor={accountInputId} className="mb-1.5 block px-1 text-xs text-text-secondary">
              引力号 / 邮箱 / 手机号
            </label>
            <input
              ref={accountRef}
              id={accountInputId}
              data-testid="auth-forgot-account"
              type="text"
              name="username"
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              maxLength={254}
              placeholder="例如 GS12345678"
              value={account}
              onChange={(event) => {
                setAccount(event.target.value)
                if (accountError) setAccountError(null)
              }}
              aria-invalid={accountError ? true : undefined}
              aria-describedby={accountError ? accountErrorId : undefined}
              className={cx(inputClass(Boolean(accountError)), 'tnum')}
            />
            {accountError ? (
              <p id={accountErrorId} role="alert" className="mt-1.5 px-1 text-xs text-danger text-pretty">
                {accountError}
              </p>
            ) : null}
          </div>

          <div>
            <CodeField
              inputRef={codeRef}
              code={code}
              onCode={(next) => {
                setCode(next)
                if (codeError) setCodeError(null)
              }}
              error={codeError}
              sending={sending}
              secondsLeft={cooldown.secondsLeft}
              sentOnce={cooldown.sentOnce}
              maskedSentTo={null}
              // 改了账号：上一个账号的演示码与「已发送」提示不再适用，只留冷却计时（design-v1.3-3 低 2）
              demoCode={sentFor === account.trim() ? demoCode : null}
              onSend={() => void handleSend()}
            />
            {sentFor && sentFor === account.trim() ? (
              <p role="status" data-testid="auth-forgot-sent" className="mt-1.5 px-1 text-xs text-text-secondary text-pretty">
                {NEUTRAL_SENT_NOTE}
              </p>
            ) : null}
          </div>

          <PasswordField
            inputRef={passwordRef}
            label="新密码"
            testId="auth-forgot-new-password"
            toggleTestId="auth-forgot-password-toggle"
            autoComplete="new-password"
            value={password}
            onChange={(next) => {
              setPassword(next)
              if (passwordError) setPasswordError(null)
            }}
            visible={visible}
            onToggleVisible={() => setVisible((v) => !v)}
            error={passwordError}
            hint={RULE_HINT}
          />
          <PasswordField
            inputRef={confirmRef}
            label="再输一次"
            testId="auth-forgot-confirm-password"
            autoComplete="new-password"
            value={confirm}
            onChange={(next) => {
              setConfirm(next)
              if (confirmError) setConfirmError(null)
            }}
            visible={visible}
            error={confirmError}
          />

          {formError ? (
            <p ref={formErrorRef} role="alert" className="px-1 text-xs text-danger text-pretty">
              {formError}
            </p>
          ) : null}
        </div>

        <div className="mt-3 flex shrink-0 items-center justify-between gap-3 border-t border-line px-4 pt-3 pb-[calc(12px+env(safe-area-inset-bottom)+var(--site-badge-reserve))]">
          <Button variant="text" type="button" disabled={submitting} onClick={onClose}>
            取消
          </Button>
          <Button type="submit" variant="primary" data-testid="auth-forgot-submit" disabled={submitting} className="min-w-[120px] px-6">
            {submitting ? '正在重置…' : '重置密码'}
          </Button>
        </div>
      </form>
    </>
  )
}
