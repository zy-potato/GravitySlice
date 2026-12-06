import { useId, useRef, type KeyboardEvent, type Ref } from 'react'
import { Check, Eye, EyeOff, Mail, Smartphone, X } from 'lucide-react'
import { clsx as cx } from 'clsx'
import type { AuthIdentityView } from '@/data'
import { inputClass, providerLabel, type PasswordRuleItem } from '@/app/me/authCode'
import { Button } from '@/components/Button'
import { InlineButton } from '@/components/InlineButton'

/**
 * 验证码与密码表单的共用零件（引力号密码登录、设置登录密码、找回密码共用，DATA §39.3 / V1.4-1 F7）。
 * 外观与全屏表单一致：44 高 subtle 输入框、17px 字号（text-base 防止 iOS 自动放大）、出错 1.5px 危险色内描边。
 */

/**
 * 密码规则实时清单（V1.4-1 F7）：逐条打勾，违背规则时即时红字提示，严格只用语义中性色与危险色。
 */
export function PasswordRulesChecklist({
  rules,
  hasInput,
  touched = false,
}: {
  rules: readonly PasswordRuleItem[]
  hasInput: boolean
  /** 失焦后未通过的渐进规则（如长度不足、缺字母/数字）也标为危险色 */
  touched?: boolean
}) {
  return (
    <ul
      data-testid="password-rules"
      aria-label="密码规则"
      className="mt-2 space-y-1 px-1 text-xs"
    >
      {rules.map((rule) => {
        const isError = rule.violated || (touched && hasInput && !rule.passed)
        return (
          <li
            key={rule.id}
            data-testid={`password-rule-${rule.id}`}
            data-passed={rule.passed ? 'true' : 'false'}
            className={cx(
              'flex items-center gap-1.5 transition-colors duration-micro',
              rule.passed ? 'font-medium text-text' : isError ? 'text-danger' : 'text-text-secondary',
            )}
          >
            {rule.passed ? (
              <Check size={14} strokeWidth={2} className="shrink-0" aria-hidden />
            ) : isError ? (
              <X size={14} strokeWidth={2} className="shrink-0" aria-hidden />
            ) : (
              <span aria-hidden className="mx-[4px] inline-block size-1.5 shrink-0 rounded-full bg-current opacity-50" />
            )}
            <span>{rule.label}</span>
          </li>
        )
      })}
    </ul>
  )
}

/**
 * 选一个已绑定的方式接收验证码：只有一个时写成一句「验证码发到 138****8000」，
 * 两个时是单选组（方向键切换）。只显示脱敏串，绝不显示明文。
 */
export function IdentityPicker({
  identities,
  value,
  onChange,
  disabled = false,
  label = '验证码发到',
}: {
  identities: readonly AuthIdentityView[]
  value: string
  onChange: (identityId: string) => void
  disabled?: boolean
  label?: string
}) {
  const labelId = useId()
  const refs = useRef(new Map<string, HTMLButtonElement>())

  if (identities.length === 1) {
    const only = identities[0]!
    return (
      <div className="rounded-card bg-surface px-4 py-3" data-testid="auth-identity-single">
        <p className="text-xs text-text-secondary">{label}已绑定的{providerLabel(only.provider)}</p>
        <p className="mt-0.5 text-base font-medium tnum">{only.maskedIdentifier}</p>
      </div>
    )
  }

  const index = Math.max(
    0,
    identities.findIndex((item) => item.id === value),
  )

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (disabled) return
    let next = -1
    if (event.key === 'ArrowDown' || event.key === 'ArrowRight') next = Math.min(index + 1, identities.length - 1)
    else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') next = Math.max(index - 1, 0)
    const target = identities[next]
    if (!target) return
    event.preventDefault()
    onChange(target.id)
    refs.current.get(target.id)?.focus()
  }

  return (
    <div>
      <p id={labelId} className="mb-1.5 px-1 text-xs text-text-secondary">
        {label}
      </p>
      <div
        role="radiogroup"
        aria-labelledby={labelId}
        onKeyDown={handleKeyDown}
        className="divide-y divide-line overflow-hidden rounded-card bg-surface"
      >
        {identities.map((identity) => {
          const selected = identity.id === value
          const Icon = identity.provider === 'email' ? Mail : Smartphone
          return (
            <button
              key={identity.id}
              ref={(node) => {
                if (node) refs.current.set(identity.id, node)
                else refs.current.delete(identity.id)
              }}
              type="button"
              role="radio"
              aria-checked={selected}
              aria-disabled={disabled || undefined}
              tabIndex={selected ? 0 : -1}
              data-testid="auth-identity-option"
              data-provider={identity.provider}
              onClick={() => {
                if (!disabled) onChange(identity.id)
              }}
              className="focus-ring-inset flex min-h-12 w-full cursor-pointer items-center gap-3 px-4 py-2.5 text-left transition-[background-color] duration-micro hover:bg-subtle"
            >
              <Icon size={18} strokeWidth={1.5} className="shrink-0 text-text-secondary" aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="block text-xs text-text-secondary">{providerLabel(identity.provider)}</span>
                <span className={cx('block truncate text-sm tnum', selected && 'font-medium')}>{identity.maskedIdentifier}</span>
              </span>
              <span
                aria-hidden
                className={cx(
                  'flex size-[22px] shrink-0 items-center justify-center rounded-full transition-colors duration-micro',
                  selected ? 'bg-text' : 'border border-line-strong',
                )}
              >
                {selected ? <span className="size-2 rounded-full bg-bg" /> : null}
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}

/** 6 位验证码输入 + 发码按钮（冷却倒计时 + 本地前置校验置灰）+ 本机演示验证码「填入」 */
export function CodeField({
  inputRef,
  code,
  onCode,
  error,
  sending,
  secondsLeft,
  sentOnce,
  maskedSentTo,
  demoCode,
  onSend,
  sendDisabled = false,
  sendDisabledHint,
  enterKeyHint = 'done',
}: {
  inputRef?: Ref<HTMLInputElement>
  code: string
  onCode: (code: string) => void
  error: string | null
  sending: boolean
  secondsLeft: number
  sentOnce: boolean
  maskedSentTo: string | null
  demoCode: string | null
  onSend: () => void
  /** 前置本地校验未通过时置灰发码按钮，避免先发码后报错（V1.4-1 F7） */
  sendDisabled?: boolean
  sendDisabledHint?: string | null
  enterKeyHint?: 'done' | 'next' | 'go' | 'send'
}) {
  const id = useId()
  const errorId = useId()
  const hintId = useId()
  const describedBy = [error ? errorId : null, sendDisabled && sendDisabledHint ? hintId : null].filter(Boolean).join(' ') || undefined
  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between gap-2 px-1">
        <label htmlFor={id} className="shrink-0 text-xs text-text-secondary">
          6 位数字验证码
        </label>
        {maskedSentTo ? (
          <span className="min-w-0 truncate text-xs text-text-secondary tnum">已发至 {maskedSentTo}</span>
        ) : null}
      </div>
      <div className="flex items-center gap-2">
        <input
          ref={inputRef}
          id={id}
          data-testid="auth-code-input"
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          enterKeyHint={enterKeyHint}
          maxLength={6}
          placeholder="输入 6 位验证码"
          value={code}
          onChange={(event) => onCode(event.target.value.replace(/\D+/g, '').slice(0, 6))}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          className={cx(inputClass(Boolean(error)), 'flex-1 tnum')}
        />
        <Button
          type="button"
          variant="secondary"
          data-testid="auth-send-code"
          disabled={sendDisabled}
          aria-disabled={sendDisabled || sending || secondsLeft > 0 || undefined}
          aria-busy={sending || undefined}
          onClick={() => {
            if (!sendDisabled) onSend()
          }}
          className="min-w-[112px] px-3 tnum"
        >
          {sending ? '发送中…' : secondsLeft > 0 ? `${secondsLeft}s 后重发` : sentOnce ? '重新获取' : '获取验证码'}
        </Button>
      </div>
      {sendDisabled && sendDisabledHint && !error ? (
        <p id={hintId} data-testid="password-send-hint" className="mt-1.5 px-1 text-xs text-text-secondary text-pretty">
          {sendDisabledHint}
        </p>
      ) : null}
      {error ? (
        <p id={errorId} role="alert" className="mt-1.5 px-1 text-xs text-danger text-pretty">
          {error}
        </p>
      ) : null}
      {demoCode ? (
        <div
          data-testid="auth-demo-code"
          role="status"
          className="mt-2 flex items-center justify-between gap-3 rounded-card border border-line bg-surface px-3 py-2"
        >
          <span className="text-xs text-text-secondary">
            本机演示验证码：<span className="font-semibold text-text tnum">{demoCode}</span>
          </span>
          <InlineButton type="button" variant="secondary" data-testid="auth-fill-demo-code" onClick={() => onCode(demoCode)}>
            填入
          </InlineButton>
        </div>
      ) : null}
    </div>
  )
}

/**
 * 密码输入：右侧 44 方的显示 / 隐藏切换（aria-pressed）。autoComplete 由调用方给：
 * 登录用 current-password，设置用 new-password。不 trim、不限制粘贴。
 */
export function PasswordField({
  inputRef,
  label,
  value,
  onChange,
  onBlur,
  autoComplete,
  enterKeyHint = 'next',
  visible,
  onToggleVisible,
  error,
  hint,
  errorHint,
  successNote,
  successTestId,
  testId,
  toggleTestId,
  placeholder,
}: {
  inputRef?: Ref<HTMLInputElement>
  label: string
  value: string
  onChange: (value: string) => void
  onBlur?: () => void
  autoComplete: 'current-password' | 'new-password'
  enterKeyHint?: 'next' | 'done' | 'go' | 'send'
  visible: boolean
  /** 不给就不显示切换按钮（确认密码一栏跟随上一栏的显示状态） */
  onToggleVisible?: () => void
  error: string | null
  hint?: string
  /** 出错时接在错误下面的一行次级色说明（告诉人下一步能怎么办）；没有错误时不显示 */
  errorHint?: string | null
  /** 实时校验通过时的简短正向反馈（如「两次密码一致」） */
  successNote?: string | null
  successTestId?: string
  testId: string
  toggleTestId?: string
  placeholder?: string
}) {
  const id = useId()
  const errorId = useId()
  const hintId = useId()
  const errorHintId = useId()
  const successId = useId()
  const showErrorHint = Boolean(error && errorHint)
  const showSuccess = Boolean(!error && successNote)
  const describedBy =
    [
      error ? errorId : null,
      showErrorHint ? errorHintId : null,
      showSuccess ? successId : null,
      hint && !error && !showSuccess ? hintId : null,
    ]
      .filter(Boolean)
      .join(' ') || undefined
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block px-1 text-xs text-text-secondary">
        {label}
      </label>
      <div className="relative">
        <input
          ref={inputRef}
          id={id}
          data-testid={testId}
          type={visible ? 'text' : 'password'}
          autoComplete={autoComplete}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint={enterKeyHint}
          maxLength={64}
          placeholder={placeholder}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onBlur={onBlur}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          className={cx(inputClass(Boolean(error)), onToggleVisible && 'pr-12')}
        />
        {onToggleVisible ? (
          <button
            type="button"
            data-testid={toggleTestId}
            aria-label="显示密码"
            aria-pressed={visible}
            aria-controls={id}
            onClick={onToggleVisible}
            className="focus-ring absolute top-0 right-0 flex size-11 cursor-pointer items-center justify-center rounded-card text-text-secondary transition-[color,transform] duration-press ease-soft hover:text-text active:scale-[0.97]"
          >
            {visible ? <EyeOff size={18} strokeWidth={1.5} aria-hidden /> : <Eye size={18} strokeWidth={1.5} aria-hidden />}
          </button>
        ) : null}
      </div>
      {error ? (
        <p id={errorId} role="alert" className="mt-1.5 px-1 text-xs text-danger text-pretty">
          {error}
        </p>
      ) : null}
      {showErrorHint ? (
        <p id={errorHintId} className="mt-1 px-1 text-xs text-text-secondary text-pretty">
          {errorHint}
        </p>
      ) : null}
      {showSuccess ? (
        <p id={successId} role="status" data-testid={successTestId} className="mt-1.5 flex items-center gap-1 px-1 text-xs font-medium text-text">
          <Check size={14} strokeWidth={2} className="shrink-0" aria-hidden />
          <span>{successNote}</span>
        </p>
      ) : null}
      {hint && !error && !showSuccess ? (
        <p id={hintId} className="mt-1.5 px-1 text-xs text-text-secondary text-pretty">
          {hint}
        </p>
      ) : null}
    </div>
  )
}
