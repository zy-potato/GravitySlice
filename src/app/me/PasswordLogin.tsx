import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { Check, ChevronLeft } from 'lucide-react'
import { Drawer } from 'vaul'
import { clsx as cx } from 'clsx'
import { DataError, data, type AuthenticateResult, type AuthIdentityView } from '@/data'
import { inputClass, useCodeCooldown } from '@/app/me/authCode'
import { CodeField, IdentityPicker, PasswordField } from '@/app/me/authFields'
import { restoreLocalPostsOnce } from '@/app/plaza/localPosts'
import { Button } from '@/components/Button'

interface Ticket {
  loginTicket: string
  identities: AuthIdentityView[]
}

/**
 * 引力号密码登录（DATA §39.3，AuthDrawer 的 login 模式里切换进来）：
 * 第 1 步 引力号 + 密码 → startPasswordLogin（不登录、不改状态）；
 * 第 2 步 选一个已绑定的方式 → 发 password_login 验证码 → completePasswordLogin，成功后与验证码登录走同一条 switchAccountSession。
 * 票据过期回到第 1 步：保留引力号、清空密码。密码通过后立即从内存里清掉，不留在组件状态里。
 * 只能登录已有正式账号，不需要再勾 18 岁。
 */
export function PasswordLogin({
  open,
  context,
  visitorId,
  onAuthenticated,
  onClose,
  onSwitchToCode,
}: {
  open: boolean
  context: 'welcome' | 'guest'
  visitorId: string | null
  onAuthenticated?: (result: AuthenticateResult) => Promise<void> | void
  onClose: () => void
  onSwitchToCode: () => void
}) {
  const sliceIdInputId = useId()
  const sliceIdErrorId = useId()
  const titleRef = useRef<HTMLHeadingElement>(null)
  const sliceIdRef = useRef<HTMLInputElement>(null)
  const passwordRef = useRef<HTMLInputElement>(null)
  const codeRef = useRef<HTMLInputElement>(null)

  const [sliceId, setSliceId] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [ticket, setTicket] = useState<Ticket | null>(null)
  const [identityId, setIdentityId] = useState('')
  const [code, setCode] = useState('')
  const [mergeGuest, setMergeGuest] = useState(true)
  const [demoCode, setDemoCode] = useState<string | null>(null)
  const [maskedSentTo, setMaskedSentTo] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [sliceIdError, setSliceIdError] = useState<string | null>(null)
  const [passwordError, setPasswordError] = useState<string | null>(null)
  /** 第 1 步「引力号或密码错误」：错误下面再给一句下一步（design-v1.1-6b M-1） */
  const [wrongPassword, setWrongPassword] = useState(false)
  const [codeError, setCodeError] = useState<string | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const cooldown = useCodeCooldown(open)

  const step = ticket ? 2 : 1
  const isGuestLogin = context === 'guest' && Boolean(visitorId)

  // 切进来时焦点给引力号（AuthDrawer 先把标题换掉，再挂本组件）
  useEffect(() => {
    sliceIdRef.current?.focus({ preventScroll: true })
  }, [])

  function clearErrors() {
    setSliceIdError(null)
    setPasswordError(null)
    setWrongPassword(false)
    setCodeError(null)
    setFormError(null)
  }

  /** 回到第 1 步：保留引力号，清空密码与第 2 步的一切 */
  function backToStepOne(reason: string | null) {
    setTicket(null)
    setIdentityId('')
    setPassword('')
    setCode('')
    setDemoCode(null)
    setMaskedSentTo(null)
    cooldown.reset()
    clearErrors()
    if (reason) setPasswordError(reason)
    requestAnimationFrame(() => passwordRef.current?.focus())
  }

  async function handleStart() {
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
    const result = await data.startPasswordLogin({ sliceId, password })
    // 密码已通过：立即从状态里清掉
    setPassword('')
    setShowPassword(false)
    setTicket({ loginTicket: result.loginTicket, identities: result.identities })
    setIdentityId(result.identities[0]?.id ?? '')
    requestAnimationFrame(() => titleRef.current?.focus({ preventScroll: true }))
  }

  async function handleSend() {
    if (!ticket || sending || submitting || cooldown.secondsLeft > 0) return
    const identity = ticket.identities.find((item) => item.id === identityId)
    if (!identity) return
    clearErrors()
    setSending(true)
    try {
      const res = await data.sendAuthCode({
        purpose: 'password_login',
        provider: identity.provider,
        identityId: identity.id,
        loginTicket: ticket.loginTicket,
      })
      cooldown.start(res.cooldownSeconds)
      setMaskedSentTo(res.maskedTarget)
      setDemoCode(res.demoCode ?? null)
      codeRef.current?.focus()
    } catch (err) {
      routeError(err, '验证码发送失败，请稍后重试')
    } finally {
      setSending(false)
    }
  }

  async function handleComplete() {
    if (!ticket) return
    if (code.length !== 6) {
      setCodeError('请输入 6 位数字验证码')
      codeRef.current?.focus()
      return
    }
    if (isGuestLogin && visitorId && mergeGuest) await restoreLocalPostsOnce(visitorId)
    const result = await data.completePasswordLogin({
      loginTicket: ticket.loginTicket,
      identityId,
      code,
      guestVisitorId: isGuestLogin ? visitorId : undefined,
      mergeGuestData: isGuestLogin ? mergeGuest : undefined,
    })
    await onAuthenticated?.(result)
    onClose()
  }

  function routeError(err: unknown, fallback: string) {
    if (!(err instanceof DataError)) {
      setFormError(fallback)
      return
    }
    if (err.field === 'sliceId') {
      setSliceIdError(err.reason)
      sliceIdRef.current?.focus()
      return
    }
    if (step === 2 && err.code === 'unauthorized' && err.field !== 'code') {
      // 票据失效 / 过期：回第 1 步，保留引力号、清空密码
      backToStepOne(err.reason)
      return
    }
    if (err.field === 'password') {
      setPasswordError(err.reason)
      setWrongPassword(err.code === 'unauthorized')
      // 被锁定后这次输的密码已经没法再用：清掉，不留在输入框与状态里（code-v1.1-6b L-6）
      if (err.code === 'rate_limited') {
        setPassword('')
        setShowPassword(false)
      }
      passwordRef.current?.focus()
      return
    }
    if (err.field === 'code') {
      setCodeError(err.reason)
      codeRef.current?.focus()
      return
    }
    setFormError(err.reason)
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (submitting || sending) return
    clearErrors()
    setSubmitting(true)
    try {
      if (step === 1) await handleStart()
      else await handleComplete()
    } catch (err) {
      routeError(err, step === 1 ? '登录未成功，请稍后重试' : '验证未成功，请稍后重试')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <>
      <header className="flex shrink-0 items-start gap-2 px-4 pt-3 pb-3">
        {step === 2 ? (
          <button
            type="button"
            aria-label="返回上一步"
            data-testid="auth-password-back"
            disabled={submitting || sending}
            onClick={() => backToStepOne(null)}
            className="focus-ring -mt-2 -ml-2 flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-card transition-transform duration-press ease-soft active:scale-[0.97] disabled:opacity-40"
          >
            <ChevronLeft size={20} strokeWidth={1.5} aria-hidden />
          </button>
        ) : null}
        <div className="min-w-0 flex-1">
          <Drawer.Title asChild>
            <h2 ref={titleRef} tabIndex={-1} className="text-base font-semibold break-words outline-none">
              {step === 1 ? '引力号密码登录' : '引力号密码登录 · 验证本人'}
            </h2>
          </Drawer.Title>
          <Drawer.Description className="mt-1 text-xs text-text-secondary text-pretty tnum">
            {step === 1
              ? '第 1 / 2 步：输入引力号和登录密码。密码正确后，还要向你绑定的手机号或邮箱发一次验证码。'
              : '第 2 / 2 步：密码正确。选一个已绑定的方式接收验证码，填对就登录。'}
          </Drawer.Description>
        </div>
      </header>

      <form
        onSubmit={(event) => void handleSubmit(event)}
        className="flex min-h-0 flex-1 flex-col"
        noValidate
        data-testid="auth-password-form"
        data-step={step}
      >
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-1">
          {step === 1 ? (
            <>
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
                  if (wrongPassword) setWrongPassword(false)
                }}
                visible={showPassword}
                onToggleVisible={() => setShowPassword((v) => !v)}
                error={passwordError}
                errorHint={wrongPassword ? '忘了密码？可以改用下方的手机号 / 邮箱验证码登录。' : null}
                hint="还没设过密码？用验证码登录后，在「设置 → 账号与安全」里设置。"
              />
            </>
          ) : ticket ? (
            <>
              <p className="rounded-card bg-surface px-4 py-3 text-sm tnum">
                <span className="text-text-secondary">引力号 </span>
                {sliceId.trim().toUpperCase()}
              </p>
              <IdentityPicker
                identities={ticket.identities}
                value={identityId}
                disabled={sending || submitting}
                onChange={(next) => {
                  if (next === identityId) return
                  setIdentityId(next)
                  setCode('')
                  setDemoCode(null)
                  setMaskedSentTo(null)
                  cooldown.reset()
                  clearErrors()
                }}
              />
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
                maskedSentTo={maskedSentTo}
                demoCode={demoCode}
                onSend={() => void handleSend()}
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
            </>
          ) : null}

          {formError ? (
            <p role="alert" className="px-1 text-xs text-danger text-pretty">
              {formError}
            </p>
          ) : null}

          <div className="flex justify-center">
            <Button
              type="button"
              variant="text"
              data-testid="auth-switch-code"
              disabled={submitting}
              onClick={onSwitchToCode}
              className="text-xs"
            >
              改用手机号 / 邮箱验证码登录
            </Button>
          </div>
        </div>

        <div className="mt-3 flex shrink-0 items-center justify-between gap-3 border-t border-line px-4 pt-3 pb-[calc(12px+env(safe-area-inset-bottom)+var(--site-badge-reserve))]">
          <Button variant="text" type="button" disabled={submitting} onClick={onClose}>
            取消
          </Button>
          <Button type="submit" variant="primary" data-testid="auth-submit-button" disabled={submitting} className="min-w-[120px] px-6">
            {step === 1 ? (submitting ? '正在验证…' : '下一步') : submitting ? '正在登录…' : '登录'}
          </Button>
        </div>
      </form>
    </>
  )
}
