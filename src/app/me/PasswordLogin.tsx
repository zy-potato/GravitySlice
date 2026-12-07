import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { Check } from 'lucide-react'
import { clsx as cx } from 'clsx'
import { DataError, data, type AuthenticateResult } from '@/data'
import { isValidSliceId, normalizeSliceId } from '@/lib/sliceId'
import { inputClass } from '@/app/me/authCode'
import { PasswordField } from '@/app/me/authFields'
import { ForgotPassword, type AuthSubModalConfig } from '@/app/me/ForgotPassword'
import { restoreLocalPostsOnce } from '@/app/plaza/localPosts'
import type { LegacyGuestInfo } from '@/app/shell/identity'
import { Button } from '@/components/Button'

export type { AuthSubModalConfig }

/**
 * 引力号 + 密码一步直登（V1.4-1 迁入 FormModal，挂在 AuthDrawer 的 login 模式内）：
 * 引力号 + 密码 → loginWithPassword，成功后与验证码登录走同一条 onAuthenticated（switchAccountSession）。
 * 不论成功失败，提交后立即把密码从组件状态里清掉；连续输错被锁时给出「改用验证码 / 找回密码」的下一步。
 */
export function PasswordLogin({
  context,
  visitorId,
  legacyGuest = null,
  onLegacyGuestExpired,
  onAuthenticated,
  onClose,
  onSwitchToCode,
  onModalConfig,
  emailOnly = false,
}: {
  /** 站点只开了邮箱验证码（AuthDrawer 同口径）：文案不再提手机号（design-v1.3-3 低 3） */
  emailOnly?: boolean
  context: 'welcome' | 'guest'
  visitorId: string | null
  /** V1.4-5 D2：本设备检测到存量游客会话时传入，登录已有账号时可勾选并入 */
  legacyGuest?: LegacyGuestInfo | null
  /** V1.4-6a（收口 code-v1.4-5 M-3）：存量游客会话失效时通知外层清掉陈旧游客态 */
  onLegacyGuestExpired?: () => void
  onAuthenticated?: (result: AuthenticateResult) => Promise<void> | void
  onClose: () => void
  onSwitchToCode: () => void
  onModalConfig: (config: AuthSubModalConfig) => void
}) {
  const formId = useId()
  const sliceIdInputId = useId()
  const sliceIdErrorId = useId()
  const noticeId = useId()
  const sliceIdRef = useRef<HTMLInputElement>(null)
  const passwordRef = useRef<HTMLInputElement>(null)

  const [view, setView] = useState<'login' | 'forgot'>('login')
  const [sliceId, setSliceId] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [mergeGuest, setMergeGuest] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [sliceIdError, setSliceIdError] = useState<string | null>(null)
  const [passwordError, setPasswordError] = useState<string | null>(null)
  const [errorHint, setErrorHint] = useState<string | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const formErrorRef = useRef<HTMLParagraphElement>(null)
  const codeLabel = emailOnly ? '邮箱验证码' : '手机号 / 邮箱验证码'
  useEffect(() => {
    if (formError) formErrorRef.current?.scrollIntoView({ block: 'nearest' })
  }, [formError])
  /** 找回密码成功后回到登录视图时的一句状态说明 */
  const [notice, setNotice] = useState<string | null>(null)

  const guestIdToMerge = legacyGuest?.id ?? (context === 'guest' ? visitorId : null)
  const isGuestLogin = Boolean(guestIdToMerge)
  const hasSliceId = Boolean(sliceId.trim())
  const canSubmit = Boolean(hasSliceId && password && !submitting)
  const dirty = Boolean(password || (hasSliceId && !notice))

  useLayoutEffect(() => {
    if (view !== 'login') return
    onModalConfig({
      title: '引力号密码登录',
      description: '输入引力号和登录密码直接登录。登录后会在通知里留一条安全提醒。',
      cancelLabel: '取消',
      cancelAsBack: false,
      primaryAction: {
        label: submitting ? '正在登录…' : '登录',
        formId,
        disabled: !canSubmit,
        busy: submitting,
        testId: 'auth-submit-button',
      },
      dirty,
      busy: submitting,
      focusKey: notice ? 'password-reset-done' : 'password-login',
      initialFocusRef: notice && hasSliceId ? passwordRef : sliceIdRef,
    })
  }, [view, onModalConfig, formId, canSubmit, submitting, dirty, notice, hasSliceId])

  function clearErrors() {
    setSliceIdError(null)
    setPasswordError(null)
    setErrorHint(null)
    setFormError(null)
  }

  function routeError(err: unknown) {
    if (!(err instanceof DataError)) {
      setFormError('登录未成功，请稍后重试')
      return
    }
    if (err.field === 'sliceId') {
      setSliceIdError(err.reason)
      sliceIdRef.current?.focus()
      return
    }
    if (err.field === 'password' || err.code === 'unauthorized' || err.code === 'rate_limited') {
      setPasswordError(err.reason)
      setErrorHint(
        err.code === 'rate_limited'
          ? `可以先改用下方的${codeLabel}登录，或点「忘记密码？」重置。`
          : err.code === 'unauthorized'
            ? '忘了密码？点下方「忘记密码？」用绑定的邮箱或手机号重置。'
            : null,
      )
      passwordRef.current?.focus()
      return
    }
    setFormError(err.reason)
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (submitting) return
    clearErrors()
    setNotice(null)
    if (!sliceId.trim()) {
      setSliceIdError('请输入引力号')
      sliceIdRef.current?.focus()
      return
    }
    if (!password) {
      setPasswordError('请输入密码')
      passwordRef.current?.focus()
      return
    }
    // 密码只在这一次调用里使用：先取出、再立即清空状态，不论成功失败都不留在输入框与组件里
    const secret = password
    setPassword('')
    setShowPassword(false)
    setSubmitting(true)
    try {
      if (guestIdToMerge && mergeGuest) await restoreLocalPostsOnce(guestIdToMerge)
      const result = await data.loginWithPassword({
        sliceId,
        password: secret,
        // 收口 code-v1.4-5 M-3：取消勾选并入时不再透传 guestVisitorId，避免过期游客会话阻断密码登录
        guestVisitorId: guestIdToMerge && mergeGuest ? guestIdToMerge : undefined,
        mergeGuestData: isGuestLogin ? mergeGuest : undefined,
      })
      await onAuthenticated?.(result)
      onClose()
    } catch (err) {
      if (
        guestIdToMerge &&
        mergeGuest &&
        err instanceof DataError &&
        err.code === 'unauthorized' &&
        !err.field &&
        err.reason.includes('重新进入')
      ) {
        onLegacyGuestExpired?.()
        setFormError('原游客会话已失效，已自动取消并入，请重新输入密码登录。')
        return
      }
      routeError(err)
    } finally {
      setSubmitting(false)
    }
  }

  function backFromForgot(resetAccount: string | null) {
    setView('login')
    clearErrors()
    setPassword('')
    setShowPassword(false)
    if (resetAccount !== null) {
      // 用引力号找回的，顺手填回引力号；用邮箱 / 手机找回的保持原样（不回显）
      const normalized = normalizeSliceId(resetAccount)
      if (isValidSliceId(normalized)) setSliceId(normalized)
      setNotice('密码已重置，请使用新密码登录')
    }
  }

  if (view === 'forgot') {
    return (
      <ForgotPassword
        initialAccount={sliceId.trim()}
        onBack={backFromForgot}
        onModalConfig={onModalConfig}
      />
    )
  }

  return (
    <form
      id={formId}
      onSubmit={(event) => void handleSubmit(event)}
      className="space-y-4"
      noValidate
      data-testid="auth-password-form"
    >
      {notice ? (
        <p
          id={noticeId}
          role="status"
          data-testid="auth-password-notice"
          className="rounded-card bg-surface px-3 py-2.5 text-sm text-pretty"
        >
          {notice}
        </p>
      ) : null}
      <div>
        <label htmlFor={sliceIdInputId} className="mb-1.5 block px-1 text-xs text-text-secondary">
          引力号
        </label>
        <input
          ref={sliceIdRef}
          id={sliceIdInputId}
          data-testid="auth-password-slice-id"
          type="text"
          name="username"
          autoComplete="username"
          autoCapitalize="characters"
          autoCorrect="off"
          enterKeyHint="next"
          spellCheck={false}
          maxLength={16}
          placeholder="XL 或 GS 加 8 位数字"
          value={sliceId}
          onChange={(event) => {
            setSliceId(event.target.value)
            if (sliceIdError) setSliceIdError(null)
          }}
          aria-invalid={sliceIdError ? true : undefined}
          aria-describedby={sliceIdError ? sliceIdErrorId : undefined}
          className={cx(inputClass(Boolean(sliceIdError)), 'tnum uppercase placeholder:normal-case')}
        />
        {sliceIdError ? (
          <p id={sliceIdErrorId} role="alert" className="mt-1.5 px-1 text-xs text-danger text-pretty">
            {sliceIdError}
          </p>
        ) : null}
      </div>
      <PasswordField
        inputRef={passwordRef}
        label="登录密码"
        testId="auth-password-input"
        toggleTestId="auth-password-toggle"
        autoComplete="current-password"
        enterKeyHint="go"
        value={password}
        onChange={(next) => {
          setPassword(next)
          if (passwordError) setPasswordError(null)
          if (errorHint) setErrorHint(null)
        }}
        visible={showPassword}
        onToggleVisible={() => setShowPassword((v) => !v)}
        error={passwordError}
        errorHint={errorHint}
        hint="还没设过密码？用验证码登录后，在「设置 → 账号与安全」里设置。"
      />
      {isGuestLogin ? (
        <label className="group relative flex min-h-11 cursor-pointer items-center gap-3 rounded-card bg-surface px-3 py-2.5 select-none">
          <input
            type="checkbox"
            data-testid="auth-merge-guest"
            checked={mergeGuest}
            onChange={(event) => setMergeGuest(event.target.checked)}
            className="peer absolute inset-0 m-0 size-full cursor-pointer appearance-none opacity-0"
          />
          <span
            aria-hidden
            className={cx(
              'flex size-[22px] shrink-0 items-center justify-center rounded-full border-[1.5px]',
              'transition-[background-color,border-color,transform] duration-micro ease-soft group-active:scale-[0.92]',
              'peer-focus-visible:ring-2 peer-focus-visible:ring-focus-ring peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-surface',
              mergeGuest ? 'border-text bg-text text-bg' : 'border-text-secondary bg-surface text-transparent group-hover:border-text',
            )}
          >
            <Check size={14} strokeWidth={2.5} />
          </span>
          <span className="text-sm text-pretty">
            {legacyGuest
              ? `并入此前游客「${legacyGuest.name}」的历史数据（未并入数据将在 30 天后清理）`
              : '将当前设备上的信号、搭子与帖子合并到登录账号'}
          </span>
        </label>
      ) : null}

      {formError ? (
        <p ref={formErrorRef} role="alert" className="px-1 text-xs text-danger text-pretty">
          {formError}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center justify-center gap-x-2 pt-1">
        <Button
          type="button"
          variant="text"
          data-testid="auth-forgot-password"
          disabled={submitting}
          onClick={() => {
            clearErrors()
            setNotice(null)
            setPassword('')
            setShowPassword(false)
            setView('forgot')
          }}
          className="text-xs"
        >
          忘记密码？
        </Button>
        <span aria-hidden className="text-xs text-text-secondary">
          ·
        </span>
        <Button
          type="button"
          variant="text"
          data-testid="auth-switch-code"
          disabled={submitting}
          onClick={onSwitchToCode}
          className="text-xs"
        >
          改用{codeLabel}登录
        </Button>
      </div>
    </form>
  )
}
