import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type RefObject } from 'react'
import { clsx as cx } from 'clsx'
import { DataError, data, validatePassword } from '@/data'
import { isValidSliceId, normalizeSliceId } from '@/lib/sliceId'
import { evaluatePasswordRules, inputClass, useCodeCooldown } from '@/app/me/authCode'
import { CodeField, PasswordField, PasswordRulesChecklist } from '@/app/me/authFields'
import type { FormModalPrimaryAction } from '@/components/FormModal'

/** 发码后统一的中立说明：不论账号是否存在、绑没绑定，界面都只说这一句（防账号存在性枚举，契约 §1.4） */
const NEUTRAL_SENT_NOTE = '如果该账号存在并绑定了邮箱或手机号，验证码已发出，5 分钟内有效。'

export interface AuthSubModalConfig {
  title: string
  description: string
  cancelLabel?: string
  cancelAsBack?: boolean
  cancelTestId?: string
  onBackStep?: () => boolean
  primaryAction: FormModalPrimaryAction
  dirty: boolean
  busy: boolean
  focusKey: string
  initialFocusRef?: RefObject<HTMLElement | null>
}

/**
 * 忘记密码（V1.4-1 迁入 FormModal，保留防枚举中立提示并补齐密码实时校验）：
 * 引力号 / 邮箱 / 手机号 → 发 reset_password 验证码（统一中立文案）→ 新密码（规则实时打勾）+ 再输一次（即时比对）→ resetPassword。
 * 成功后回到登录视图并提示「密码已重置，请使用新密码登录」。本组件卸载即丢弃全部密码状态。
 */
export function ForgotPassword({
  initialAccount,
  onBack,
  onModalConfig,
}: {
  initialAccount: string
  /** 返回登录视图：重置成功时带回 account（用于回填引力号），直接返回为 null */
  onBack: (resetAccount: string | null) => void
  onModalConfig: (config: AuthSubModalConfig) => void
}) {
  const formId = useId()
  const accountInputId = useId()
  const accountErrorId = useId()
  const accountRef = useRef<HTMLInputElement>(null)
  const codeRef = useRef<HTMLInputElement>(null)
  const passwordRef = useRef<HTMLInputElement>(null)
  const confirmRef = useRef<HTMLInputElement>(null)

  const [account, setAccount] = useState(initialAccount)
  /** 验证码发给了哪个账号：改了账号就作废已发的码 */
  const [sentFor, setSentFor] = useState<string | null>(null)
  const [code, setCode] = useState('')
  const [password, setPassword] = useState('')
  const [passwordTouched, setPasswordTouched] = useState(false)
  const [confirm, setConfirm] = useState('')
  const [confirmBlurred, setConfirmBlurred] = useState(false)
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
  useEffect(() => {
    if (formError) formErrorRef.current?.scrollIntoView({ block: 'nearest' })
  }, [formError])
  const cooldown = useCodeCooldown(true)

  const trimmedAccount = account.trim()
  const normalizedTarget = normalizeSliceId(trimmedAccount)
  const ruleEval = evaluatePasswordRules(password, {
    sliceId: isValidSliceId(normalizedTarget) ? normalizedTarget : null,
  })
  const confirmReady = confirm.length > 0 && (confirm.length >= password.length || confirmBlurred)
  const confirmMatches = password.length > 0 && confirm === password
  const liveConfirmError = confirmError ?? (confirmReady && !confirmMatches ? '两次输入的密码不一致' : null)
  const confirmSuccess = confirmMatches && !liveConfirmError ? '两次密码一致' : null

  const canSubmit =
    Boolean(trimmedAccount) &&
    sentFor === trimmedAccount &&
    code.length === 6 &&
    ruleEval.allPassed &&
    confirmMatches &&
    !submitting &&
    !sending
  const dirty = Boolean(code || password || confirm || trimmedAccount !== initialAccount.trim())

  const onBackRef = useRef(onBack)
  const busyRef = useRef(submitting || sending)
  useLayoutEffect(() => {
    onBackRef.current = onBack
    busyRef.current = submitting || sending
  })

  useLayoutEffect(() => {
    onModalConfig({
      title: '找回登录密码',
      description: '输入引力号、邮箱或手机号，验证码会发到这个账号已绑定的邮箱或手机号。重置后全部设备都会退出登录。',
      cancelLabel: '返回密码登录',
      cancelAsBack: true,
      cancelTestId: 'auth-forgot-back',
      onBackStep: () => {
        if (busyRef.current) return true
        onBackRef.current(null)
        return true
      },
      primaryAction: {
        label: submitting ? '正在重置…' : '重置密码',
        formId,
        disabled: !canSubmit,
        busy: submitting,
        testId: 'auth-forgot-submit',
      },
      dirty,
      busy: submitting || sending,
      focusKey: 'forgot',
      initialFocusRef: accountRef,
    })
  }, [onModalConfig, formId, canSubmit, submitting, sending, dirty])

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
    <form
      id={formId}
      onSubmit={(event) => void handleSubmit(event)}
      className="space-y-4"
      noValidate
      data-testid="auth-forgot-form"
    >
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
          enterKeyHint="next"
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
          enterKeyHint="next"
          onSend={() => void handleSend()}
        />
        {sentFor && sentFor === account.trim() ? (
          <p role="status" data-testid="auth-forgot-sent" className="mt-1.5 px-1 text-xs text-text-secondary text-pretty">
            {NEUTRAL_SENT_NOTE}
          </p>
        ) : null}
      </div>

      <div>
        <PasswordField
          inputRef={passwordRef}
          label="新密码"
          testId="auth-forgot-new-password"
          toggleTestId="auth-forgot-password-toggle"
          autoComplete="new-password"
          enterKeyHint="next"
          value={password}
          onChange={(next) => {
            setPassword(next)
            if (passwordError) setPasswordError(null)
            if (confirmError) setConfirmError(null)
          }}
          onBlur={() => {
            if (password.length > 0) setPasswordTouched(true)
          }}
          visible={visible}
          onToggleVisible={() => setVisible((v) => !v)}
          error={passwordError}
        />
        <PasswordRulesChecklist rules={ruleEval.rules} hasInput={password.length > 0} touched={passwordTouched} />
      </div>

      <PasswordField
        inputRef={confirmRef}
        label="再输一次"
        testId="auth-forgot-confirm-password"
        autoComplete="new-password"
        enterKeyHint="done"
        value={confirm}
        onChange={(next) => {
          setConfirm(next)
          if (confirmError) setConfirmError(null)
          if (next.length === 0) setConfirmBlurred(false)
        }}
        onBlur={() => {
          if (confirm.length > 0) setConfirmBlurred(true)
        }}
        visible={visible}
        error={liveConfirmError}
        successNote={confirmSuccess}
        successTestId="password-confirm-match"
      />

      {formError ? (
        <p ref={formErrorRef} role="alert" className="px-1 text-xs text-danger text-pretty">
          {formError}
        </p>
      ) : null}
    </form>
  )
}
