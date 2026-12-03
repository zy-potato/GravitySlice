import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { Check } from 'lucide-react'
import { Drawer } from 'vaul'
import { clsx as cx } from 'clsx'
import { DataError, data, type AuthenticateResult } from '@/data'
import { isValidSliceId, normalizeSliceId } from '@/lib/sliceId'
import { inputClass } from '@/app/me/authCode'
import { PasswordField } from '@/app/me/authFields'
import { ForgotPassword } from '@/app/me/ForgotPassword'
import { restoreLocalPostsOnce } from '@/app/plaza/localPosts'
import { Button } from '@/components/Button'

/**
 * 引力号 + 密码一步直登（V1.3-3，docs/data/v1.3-3-auth-guest-slices.md §1.2，AuthDrawer 的 login 模式里切换进来）：
 * 引力号 + 密码 → loginWithPassword，成功后与验证码登录走同一条 onAuthenticated（switchAccountSession）。
 * 不论成功失败，提交后立即把密码从组件状态里清掉；连续输错被锁时给出「改用验证码 / 找回密码」的下一步。
 * 底部「忘记密码？」切到同抽屉内的 ForgotPassword 视图（同一懒块，首包 0 增量）。
 * 只能登录已有正式账号，不需要再勾 18 岁。
 */
export function PasswordLogin({
  context,
  visitorId,
  onAuthenticated,
  onClose,
  onSwitchToCode,
  emailOnly = false,
}: {
  open: boolean
  /** 站点只开了邮箱验证码（AuthDrawer 同口径）：文案不再提手机号（design-v1.3-3 低 3） */
  emailOnly?: boolean
  context: 'welcome' | 'guest'
  visitorId: string | null
  onAuthenticated?: (result: AuthenticateResult) => Promise<void> | void
  onClose: () => void
  onSwitchToCode: () => void
}) {
  const sliceIdInputId = useId()
  const sliceIdErrorId = useId()
  const noticeId = useId()
  const titleRef = useRef<HTMLHeadingElement>(null)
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
  /** 「引力号或密码错误」/ 被锁：错误下面再给一句下一步（design-v1.1-6b M-1） */
  const [errorHint, setErrorHint] = useState<string | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const formErrorRef = useRef<HTMLParagraphElement>(null)
  const codeLabel = emailOnly ? '邮箱验证码' : '手机号 / 邮箱验证码'
  // 长表单底部的整体错误在 375px 上可能落在折叠线下：出现时滚进视野（design-v1.3-3 低 3）
  useEffect(() => {
    if (formError) formErrorRef.current?.scrollIntoView({ block: 'nearest' })
  }, [formError])
  /** 找回密码成功后回到登录视图时的一句状态说明 */
  const [notice, setNotice] = useState<string | null>(null)

  const isGuestLogin = context === 'guest' && Boolean(visitorId)

  // 切进来时焦点给引力号（AuthDrawer 先把标题换掉，再挂本组件）
  useEffect(() => {
    sliceIdRef.current?.focus({ preventScroll: true })
  }, [])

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
      if (isGuestLogin && visitorId && mergeGuest) await restoreLocalPostsOnce(visitorId)
      const result = await data.loginWithPassword({
        sliceId,
        password: secret,
        guestVisitorId: isGuestLogin ? visitorId : undefined,
        mergeGuestData: isGuestLogin ? mergeGuest : undefined,
      })
      await onAuthenticated?.(result)
      onClose()
    } catch (err) {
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
      requestAnimationFrame(() => (isValidSliceId(normalized) ? passwordRef : sliceIdRef).current?.focus())
      return
    }
    requestAnimationFrame(() => titleRef.current?.focus({ preventScroll: true }))
  }

  if (view === 'forgot') {
    return <ForgotPassword initialAccount={sliceId.trim()} onBack={backFromForgot} onClose={onClose} />
  }

  return (
    <>
      <header className="flex shrink-0 items-start gap-2 px-4 pt-3 pb-3">
        <div className="min-w-0 flex-1">
          <Drawer.Title asChild>
            <h2 ref={titleRef} tabIndex={-1} className="text-base font-semibold break-words outline-none">
              引力号密码登录
            </h2>
          </Drawer.Title>
          <Drawer.Description className="mt-1 text-xs text-text-secondary text-pretty">
            输入引力号和登录密码直接登录。登录后会在通知里留一条安全提醒。
          </Drawer.Description>
        </div>
      </header>

      <form
        onSubmit={(event) => void handleSubmit(event)}
        className="flex min-h-0 flex-1 flex-col"
        noValidate
        data-testid="auth-password-form"
      >
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-1">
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
              <span className="text-sm text-pretty">将当前设备上的信号、搭子与帖子合并到登录账号</span>
            </label>
          ) : null}

          {formError ? (
            <p ref={formErrorRef} role="alert" className="px-1 text-xs text-danger text-pretty">
              {formError}
            </p>
          ) : null}

          <div className="flex flex-wrap items-center justify-center gap-x-2">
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
        </div>

        <div className="mt-3 flex shrink-0 items-center justify-between gap-3 border-t border-line px-4 pt-3 pb-[calc(12px+env(safe-area-inset-bottom)+var(--site-badge-reserve))]">
          <Button variant="text" type="button" disabled={submitting} onClick={onClose}>
            取消
          </Button>
          <Button type="submit" variant="primary" data-testid="auth-submit-button" disabled={submitting} className="min-w-[120px] px-6">
            {submitting ? '正在登录…' : '登录'}
          </Button>
        </div>
      </form>
    </>
  )
}
