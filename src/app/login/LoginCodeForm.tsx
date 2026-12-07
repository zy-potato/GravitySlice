import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { Check, Hash, X } from 'lucide-react'
import { clsx as cx } from 'clsx'
import {
  AUTH_CODE_COOLDOWN_SECONDS,
  DataError,
  data,
  type ActiveAuthProvider,
  type AuthenticateResult,
  type PublicRuntimeConfig,
} from '@/data'
import { restoreLocalPostsOnce } from '@/app/plaza/localPosts'
import type { LegacyGuestInfo } from '@/app/shell/identity'
import { Button } from '@/components/Button'
import { InlineButton } from '@/components/InlineButton'
import { useNow } from '@/components/useNow'

type DeliveryNotice = 'failed' | 'closed'

export interface LoginCodeFormProps {
  context?: 'welcome' | 'guest'
  provider: ActiveAuthProvider
  publicConfig: PublicRuntimeConfig
  visitorId?: string | null
  /** V1.4-5 D2：本设备检测到存量游客会话时传入，供登录/注册时一并并入历史数据 */
  legacyGuest?: LegacyGuestInfo | null
  /** V1.4-6a（收口 code-v1.4-5 M-3）：存量游客会话在停留在登录页期间失效时回调，清掉陈旧游客态 */
  onLegacyGuestExpired?: () => void
  ageConfirmed: boolean
  onAgeConfirmedChange: (checked: boolean) => void
  reservedSliceId?: string | null
  onClearReservedSliceId?: () => void
  onSwitchProvider?: (next: ActiveAuthProvider) => void
  onAuthenticated?: (result: AuthenticateResult) => Promise<void> | void
}

/**
 * `/login` 验证码登录 / 注册步进表单（V1.4-4，遵循移动端输入三分法）：
 * - 正常文档流布局，无底部 fixed 按钮、无 JS 键盘偏移计算；
 * - 17px (`text-base`) 输入框 + `tel`/`email` + `one-time-code`；
 * - 组件卸载即清空账号与验证码草稿，不在内存滞留。
 */
export function LoginCodeForm({
  context = 'welcome',
  provider,
  publicConfig,
  visitorId = null,
  legacyGuest = null,
  onLegacyGuestExpired,
  ageConfirmed,
  onAgeConfirmedChange,
  reservedSliceId = null,
  onClearReservedSliceId,
  onSwitchProvider,
  onAuthenticated,
}: LoginCodeFormProps) {
  const identifierId = useId()
  const identifierErrorId = useId()
  const codeId = useId()
  const codeErrorId = useId()
  const inviteCodeId = useId()
  const inviteCodeErrorId = useId()
  const ageCheckboxId = useId()
  const ageHintId = useId()

  const formRef = useRef<HTMLFormElement>(null)
  const identifierRef = useRef<HTMLInputElement>(null)
  const codeRef = useRef<HTMLInputElement>(null)
  const inviteCodeRef = useRef<HTMLInputElement>(null)
  const ageCheckboxRef = useRef<HTMLInputElement>(null)

  const [identifier, setIdentifier] = useState('')
  const [code, setCode] = useState('')
  const [inviteCode, setInviteCode] = useState('')
  const [mergeGuest, setMergeGuest] = useState(true)

  const [demoCode, setDemoCode] = useState<string | null>(null)
  const [maskedSentTo, setMaskedSentTo] = useState<string | null>(null)
  const [cooldownStartedAt, setCooldownStartedAt] = useState(0)
  const [cooldownUntil, setCooldownUntil] = useState(0)
  const [cooldownSec, setCooldownSec] = useState(AUTH_CODE_COOLDOWN_SECONDS)
  const [sentOnce, setSentOnce] = useState(false)
  const [deliveryNotice, setDeliveryNotice] = useState<DeliveryNotice | null>(null)

  const [sending, setSending] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  const [identifierError, setIdentifierError] = useState<string | null>(null)
  const [codeError, setCodeError] = useState<string | null>(null)
  const [inviteCodeError, setInviteCodeError] = useState<string | null>(null)
  const [ageError, setAgeError] = useState<string | null>(null)
  const [formError, setFormError] = useState<string | null>(null)

  // 切入步骤动画结束后再自动聚焦首个字段：若用户已聚焦表单内控件则不抢焦点（同 code-v1.4-2 M-3）
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const active = document.activeElement
      if (active && active !== document.body && formRef.current?.contains(active)) return
      identifierRef.current?.focus({ preventScroll: true })
    }, 180)
    return () => window.clearTimeout(timer)
  }, [provider])

  const now = useNow(cooldownUntil > 0)
  const effectiveNow = Math.max(now, cooldownStartedAt)
  const secondsLeft =
    cooldownUntil > 0
      ? Math.min(cooldownSec, Math.max(0, Math.ceil((cooldownUntil - effectiveNow) / 1000)))
      : 0

  const isPhone = provider === 'phone'
  const labelText = isPhone ? '手机号' : '邮箱'
  const canSwitchToEmail = isPhone && Boolean(onSwitchProvider) && publicConfig.authProviders.includes('email')
  const smsSignName = isPhone ? publicConfig.smsSignName : undefined
  const showInviteCode = publicConfig.inviteRequired
  const showReservedChip = Boolean(reservedSliceId)
  const guestIdToMerge = legacyGuest?.id ?? (context === 'guest' ? visitorId : null)
  const hasMergeableGuest = Boolean(guestIdToMerge)

  const deliveryNoticeText =
    deliveryNotice === 'closed'
      ? '手机号验证暂未开放，请改用邮箱验证。'
      : deliveryNotice === 'failed'
        ? `${isPhone ? '短信' : '邮件'}暂时没发出去。已经收到验证码可直接填写；没收到可稍后重新获取${canSwitchToEmail ? '，或改用邮箱验证' : ''}。`
        : null

  const canSubmit = Boolean(identifier.trim()) && code.length === 6 && !submitting && !sending

  function clearErrors() {
    setIdentifierError(null)
    setCodeError(null)
    setInviteCodeError(null)
    setAgeError(null)
    setFormError(null)
  }

  function routeError(error: unknown, fallback: string) {
    if (!(error instanceof DataError)) {
      setFormError(fallback)
      return
    }
    if (error.field === 'phone' || error.field === 'email') {
      setIdentifierError(error.reason)
      identifierRef.current?.focus()
      return
    }
    if (error.field === 'code') {
      setCodeError(error.reason)
      codeRef.current?.focus()
      return
    }
    if (error.field === 'inviteCode') {
      setInviteCodeError(error.reason)
      inviteCodeRef.current?.focus()
      return
    }
    if (error.reason.includes('18 岁')) {
      setAgeError(error.reason)
      ageCheckboxRef.current?.focus()
      return
    }
    setFormError(error.reason)
  }

  async function handleSendCode() {
    if (sending || submitting || secondsLeft > 0) return
    clearErrors()
    setDeliveryNotice(null)
    const trimmed = identifier.trim()
    if (!trimmed) {
      setIdentifierError(isPhone ? '请输入手机号' : '请输入邮箱地址')
      identifierRef.current?.focus()
      return
    }
    setSending(true)
    try {
      const result = await data.sendAuthCode({
        visitorId: guestIdToMerge ?? undefined,
        provider,
        identifier: trimmed,
        purpose: 'login_or_register',
      })
      const started = Date.now()
      const sec = result.cooldownSeconds || AUTH_CODE_COOLDOWN_SECONDS
      setCooldownSec(sec)
      setCooldownStartedAt(started)
      setCooldownUntil(started + sec * 1000)
      setSentOnce(true)
      setDemoCode(result.demoCode ?? null)
      setMaskedSentTo(result.maskedTarget)
      codeRef.current?.focus()
    } catch (error) {
      if (error instanceof DataError && error.code === 'unavailable') {
        const started = Date.now()
        setCooldownSec(AUTH_CODE_COOLDOWN_SECONDS)
        setCooldownStartedAt(started)
        setCooldownUntil(started + AUTH_CODE_COOLDOWN_SECONDS * 1000)
        setSentOnce(true)
        setDeliveryNotice('failed')
        codeRef.current?.focus()
      } else if (error instanceof DataError && error.code === 'not_implemented' && isPhone) {
        setDeliveryNotice('closed')
      } else {
        routeError(error, '发送验证码失败，请稍后重试')
      }
    } finally {
      setSending(false)
    }
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (submitting || sending) return
    clearErrors()
    const trimmed = identifier.trim()
    if (!trimmed) {
      setIdentifierError(isPhone ? '请输入手机号' : '请输入邮箱地址')
      identifierRef.current?.focus()
      return
    }
    if (!/^\d{6}$/.test(code)) {
      setCodeError('请输入 6 位数字验证码')
      codeRef.current?.focus()
      return
    }
    setSubmitting(true)
    try {
      if (guestIdToMerge && mergeGuest) {
        await restoreLocalPostsOnce(guestIdToMerge)
      }
      const result = await data.authenticateWithCode({
        provider,
        identifier: trimmed,
        code,
        ageConfirmed: context === 'welcome' ? ageConfirmed : true,
        // 收口 code-v1.4-5 M-3：取消勾选并入时不再透传 guestVisitorId，避免过期游客会话导致反复 401
        guestVisitorId: guestIdToMerge && mergeGuest ? guestIdToMerge : undefined,
        mergeGuestData: hasMergeableGuest ? mergeGuest : undefined,
        adminReservedSliceId: reservedSliceId ?? undefined,
        ...(showInviteCode && inviteCode.trim() ? { inviteCode: inviteCode.trim() } : {}),
      })
      if (reservedSliceId && onClearReservedSliceId) onClearReservedSliceId()
      // 验证通过即刻清空本地验证码草稿，不滞留至异步会话切换完成（code-v1.4-4 L-2）
      setCode('')
      setDemoCode(null)
      await onAuthenticated?.(result)
    } catch (error) {
      if (guestIdToMerge && mergeGuest && error instanceof DataError && error.code === 'unauthorized' && !error.field) {
        onLegacyGuestExpired?.()
        setFormError('原游客会话已失效，已自动取消并入，请重新点击登录。')
        return
      }
      routeError(error, '验证未通过，请检查验证码后重试')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <form ref={formRef} onSubmit={(event) => void handleSubmit(event)} className="space-y-4" noValidate data-testid="login-code-form">
      {showReservedChip ? (
        <div
          data-testid="auth-reserved-slice-id"
          className="flex items-center justify-between gap-2 rounded-card border border-line-strong bg-surface px-3 py-2"
        >
          <div className="flex min-w-0 items-center gap-2 text-xs">
            <Hash size={16} strokeWidth={1.5} className="shrink-0 text-text-secondary" aria-hidden />
            <span className="truncate">
              已选预留引力号：<span className="font-semibold tnum">{reservedSliceId}</span>
            </span>
          </div>
          {onClearReservedSliceId ? (
            <button
              type="button"
              aria-label="取消预留靓号，恢复随机分配"
              data-testid="auth-clear-reserved-slice-id"
              onClick={onClearReservedSliceId}
              className="focus-ring -my-2 -mr-2 flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-card text-text-secondary hover:text-text"
            >
              <X size={16} strokeWidth={1.5} aria-hidden />
            </button>
          ) : null}
        </div>
      ) : null}

      <div>
        <label htmlFor={identifierId} className="mb-1.5 block px-1 text-xs text-text-secondary">
          {labelText}
        </label>
        <input
          ref={identifierRef}
          id={identifierId}
          data-testid="auth-identifier-input"
          type={isPhone ? 'tel' : 'email'}
          inputMode={isPhone ? 'tel' : 'email'}
          autoComplete={isPhone ? 'tel' : 'email'}
          enterKeyHint="next"
          spellCheck={false}
          autoCapitalize="none"
          placeholder={isPhone ? '输入 11 位大陆手机号' : '输入常用邮箱地址'}
          value={identifier}
          onChange={(event) => {
            setIdentifier(event.target.value)
            if (identifierError) setIdentifierError(null)
          }}
          aria-invalid={identifierError ? true : undefined}
          aria-describedby={identifierError ? identifierErrorId : undefined}
          className={cx(
            'focus-ring h-11 w-full rounded-card bg-subtle px-3 text-base outline-none transition-[box-shadow] duration-micro tnum',
            identifierError && 'shadow-[inset_0_0_0_1.5px_var(--danger)] focus-visible:ring-danger!',
          )}
        />
        {identifierError ? (
          <p id={identifierErrorId} role="alert" className="mt-1.5 px-1 text-xs text-danger text-pretty">
            {identifierError}
          </p>
        ) : smsSignName ? (
          <p data-testid="auth-sms-sign-hint" className="mt-1.5 px-1 text-xs text-text-secondary text-pretty">
            验证码短信署名为「{smsSignName}」（短信服务商的通用签名），请认准。
          </p>
        ) : null}
      </div>

      <div>
        <div className="mb-1.5 flex items-baseline justify-between gap-2 px-1">
          <label htmlFor={codeId} className="shrink-0 text-xs text-text-secondary">
            6 位数字验证码
          </label>
          {maskedSentTo ? (
            <span className="min-w-0 truncate text-xs text-text-secondary tnum">已发至 {maskedSentTo}</span>
          ) : null}
        </div>
        <div className="flex items-center gap-2">
          <input
            ref={codeRef}
            id={codeId}
            data-testid="auth-code-input"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            enterKeyHint={showInviteCode ? 'next' : 'done'}
            maxLength={6}
            placeholder="输入 6 位验证码"
            value={code}
            onChange={(event) => {
              const digits = event.target.value.replace(/\D+/g, '').slice(0, 6)
              setCode(digits)
              if (codeError) setCodeError(null)
            }}
            aria-invalid={codeError ? true : undefined}
            aria-describedby={codeError ? codeErrorId : undefined}
            className={cx(
              'focus-ring h-11 min-w-0 flex-1 rounded-card bg-subtle px-3 text-base outline-none transition-[box-shadow] duration-micro tnum',
              codeError && 'shadow-[inset_0_0_0_1.5px_var(--danger)] focus-visible:ring-danger!',
            )}
          />
          <Button
            type="button"
            variant="secondary"
            data-testid="auth-send-code"
            aria-disabled={sending || secondsLeft > 0 || undefined}
            aria-busy={sending || undefined}
            onClick={() => void handleSendCode()}
            className="min-w-[112px] px-3 tnum"
          >
            {sending
              ? '发送中…'
              : secondsLeft > 0
                ? `${secondsLeft}s 后重发`
                : sentOnce
                  ? '重新获取'
                  : '获取验证码'}
          </Button>
        </div>
        {codeError ? (
          <p id={codeErrorId} role="alert" className="mt-1.5 px-1 text-xs text-danger text-pretty">
            {codeError}
          </p>
        ) : null}
        {deliveryNoticeText ? (
          <div
            data-testid="auth-delivery-notice"
            data-kind={deliveryNotice ?? undefined}
            role="alert"
            className="mt-2 flex items-center justify-between gap-3 rounded-card border border-line bg-surface px-3 py-2 lg:bg-bg"
          >
            <p className="min-w-0 text-xs text-text-secondary text-pretty">{deliveryNoticeText}</p>
            {canSwitchToEmail ? (
              <InlineButton
                type="button"
                variant="secondary"
                data-testid="auth-switch-email"
                onClick={() => onSwitchProvider?.('email')}
              >
                改用邮箱
              </InlineButton>
            ) : null}
          </div>
        ) : null}
        {demoCode ? (
          <div
            data-testid="auth-demo-code"
            role="status"
            className="mt-2 flex items-center justify-between gap-3 rounded-card border border-line bg-surface px-3 py-2 lg:bg-bg"
          >
            <span className="text-xs text-text-secondary">
              本机演示验证码：<span className="font-semibold text-text tnum">{demoCode}</span>
            </span>
            <InlineButton
              type="button"
              variant="secondary"
              data-testid="auth-fill-demo-code"
              onClick={() => {
                setCode(demoCode)
                setCodeError(null)
              }}
            >
              填入
            </InlineButton>
          </div>
        ) : null}
      </div>

      {hasMergeableGuest ? (
        <label className="group relative flex min-h-11 cursor-pointer items-center gap-3 rounded-card border border-line bg-surface px-3 py-2.5 select-none lg:bg-bg">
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
              'peer-focus-visible:ring-2 peer-focus-visible:ring-focus-ring peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-surface lg:peer-focus-visible:ring-offset-bg',
              mergeGuest
                ? 'border-text bg-text text-bg'
                : 'border-text-secondary bg-surface text-transparent group-hover:border-text',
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

      {context === 'welcome' ? (
        <div className="pt-1">
          <div className="flex items-start gap-2.5 text-xs text-text-secondary">
            <label className="group relative -my-[11px] -ml-[11px] -mr-[11px] inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-card select-none">
              <input
                ref={ageCheckboxRef}
                id={ageCheckboxId}
                type="checkbox"
                aria-label="我已年满 18 岁"
                data-testid="auth-age-checkbox"
                checked={ageConfirmed}
                onChange={(event) => {
                  onAgeConfirmedChange(event.target.checked)
                  if (event.target.checked) setAgeError(null)
                }}
                aria-invalid={ageError ? true : undefined}
                aria-describedby={ageError ? ageHintId : undefined}
                className="peer absolute inset-0 m-0 size-full cursor-pointer appearance-none opacity-0"
              />
              <span
                aria-hidden
                className={cx(
                  'pointer-events-none flex size-[22px] items-center justify-center rounded-full border-[1.5px]',
                  'transition-[background-color,border-color,transform] duration-micro ease-soft group-active:scale-[0.92]',
                  'peer-focus-visible:ring-2 peer-focus-visible:ring-focus-ring peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-bg lg:peer-focus-visible:ring-offset-surface',
                  ageConfirmed
                    ? 'border-text bg-text text-bg'
                    : ageError
                      ? 'border-danger bg-transparent text-transparent'
                      : 'border-text-secondary bg-transparent text-transparent group-hover:border-text',
                )}
              >
                <Check size={14} strokeWidth={2.5} />
              </span>
            </label>
            <span className="min-w-0 leading-[22px] text-pretty">
              <label htmlFor={ageCheckboxId} className="cursor-pointer select-none">
                我已年满 18 岁，阅读并同意{' '}
              </label>
              <Link
                to="/legal/terms"
                className="focus-ring rounded-sm whitespace-nowrap text-text underline underline-offset-4 hover:opacity-80"
              >
                用户服务协议
              </Link>
              {' 与 '}
              <Link
                to="/legal/privacy"
                className="focus-ring rounded-sm whitespace-nowrap text-text underline underline-offset-4 hover:opacity-80"
              >
                隐私政策
              </Link>
            </span>
          </div>
          {ageError ? (
            <p id={ageHintId} role="alert" className="mt-1.5 pl-[32px] text-xs text-danger">
              {ageError}
            </p>
          ) : null}
        </div>
      ) : null}

      {showInviteCode ? (
        <div>
          <label htmlFor={inviteCodeId} className="mb-1.5 block px-1 text-xs text-text-secondary">
            内测邀请码（新用户注册必填，老用户可留空）
          </label>
          <input
            ref={inviteCodeRef}
            id={inviteCodeId}
            data-testid="auth-invite-code-input"
            type="text"
            autoComplete="off"
            enterKeyHint="done"
            spellCheck={false}
            placeholder="例如 GS-XXXX-XXXX"
            value={inviteCode}
            onChange={(event) => {
              setInviteCode(event.target.value.toUpperCase())
              if (inviteCodeError) setInviteCodeError(null)
            }}
            aria-invalid={inviteCodeError ? true : undefined}
            aria-describedby={inviteCodeError ? inviteCodeErrorId : undefined}
            className={cx(
              'focus-ring h-11 w-full rounded-card bg-subtle px-3 text-base outline-none transition-[box-shadow] duration-micro tnum',
              inviteCodeError && 'shadow-[inset_0_0_0_1.5px_var(--danger)] focus-visible:ring-danger!',
            )}
          />
          {inviteCodeError ? (
            <p id={inviteCodeErrorId} role="alert" className="mt-1.5 px-1 text-xs text-danger text-pretty">
              {inviteCodeError}
            </p>
          ) : null}
        </div>
      ) : null}

      {formError ? (
        <p role="alert" className="px-1 text-xs text-danger text-pretty">
          {formError}
          {formError.includes('封禁') ? (
            <Link
              to="/appeal"
              data-testid="auth-banned-appeal-link"
              className="focus-ring ml-2 rounded-sm text-text underline underline-offset-4"
            >
              去提交申诉
            </Link>
          ) : null}
        </p>
      ) : null}

      <div className="pt-1">
        <Button
          type="submit"
          variant="primary"
          data-testid="auth-submit-button"
          disabled={!canSubmit}
          aria-busy={submitting || undefined}
          className="w-full"
        >
          {submitting ? '正在验证…' : '登录 / 注册'}
        </Button>
      </div>
    </form>
  )
}
