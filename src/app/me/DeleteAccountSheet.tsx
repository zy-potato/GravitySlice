import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { Drawer } from 'vaul'
import { SheetRoot } from '@/components/SheetRoot'
import { clsx as cx } from 'clsx'
import { toast } from 'sonner'
import {
  AUTH_CODE_COOLDOWN_SECONDS,
  DataError,
  data,
  type AccountView,
  type AuthIdentityView,
} from '@/data'
import { Button } from '@/components/Button'
import { InlineButton } from '@/components/InlineButton'
import { SHEET_POSITION, SHEET_SURFACE } from '@/components/sheet'
import { useNow } from '@/components/useNow'
import { useReturnFocus } from '@/components/useReturnFocus'

export interface DeleteAccountSheetProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  visitorId: string
  account: AccountView | null
  onRequested: (account: AccountView) => void
  /** 提交注销成功后抽屉关闭时的焦点目标（如页面顶部冷静期横幅） */
  focusOnRequested?: () => HTMLElement | null
}

function identityChannelLabel(identity: AuthIdentityView): string {
  return identity.provider === 'email' ? '邮箱' : '手机号'
}

export function DeleteAccountSheet({
  open,
  onOpenChange,
  visitorId,
  account,
  onRequested,
  focusOnRequested,
}: DeleteAccountSheetProps) {
  const returnFocus = useReturnFocus(open, focusOnRequested)
  const codeId = useId()
  const codeErrorId = useId()
  const reasonId = useId()
  const codeRef = useRef<HTMLInputElement>(null)
  const requestedRef = useRef(false)

  const identities = account?.identities ?? []
  const [selectedIdentityId, setSelectedIdentityId] = useState<string>('')
  const [code, setCode] = useState('')
  const [reason, setReason] = useState('')
  const [demoCode, setDemoCode] = useState<string | null>(null)
  const [cooldownStartedAt, setCooldownStartedAt] = useState(0)
  const [cooldownUntil, setCooldownUntil] = useState(0)
  const [cooldownSec, setCooldownSec] = useState(AUTH_CODE_COOLDOWN_SECONDS)
  const [sentOnce, setSentOnce] = useState(false)
  const [sending, setSending] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [codeError, setCodeError] = useState<string | null>(null)
  const [formError, setFormError] = useState<string | null>(null)

  const [wasOpen, setWasOpen] = useState(false)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setSelectedIdentityId(identities[0]?.id ?? '')
      setCode('')
      setReason('')
      setDemoCode(null)
      setCooldownStartedAt(0)
      setCooldownUntil(0)
      setCooldownSec(AUTH_CODE_COOLDOWN_SECONDS)
      setSentOnce(false)
      setSending(false)
      setSubmitting(false)
      setCodeError(null)
      setFormError(null)
    }
  }

  useEffect(() => {
    if (open) {
      requestedRef.current = false
      toast.dismiss()
    }
  }, [open])

  const now = useNow(open && cooldownUntil > 0)
  const effectiveNow = Math.max(now, cooldownStartedAt)
  const secondsLeft =
    cooldownUntil > 0
      ? Math.min(cooldownSec, Math.max(0, Math.ceil((cooldownUntil - effectiveNow) / 1000)))
      : 0
  const selectedIdentity = identities.find((item) => item.id === selectedIdentityId) ?? identities[0] ?? null

  async function handleSendCode() {
    if (!selectedIdentity || sending || submitting || secondsLeft > 0) return
    setCodeError(null)
    setFormError(null)
    setSending(true)
    try {
      const res = await data.sendAuthCode({
        visitorId,
        provider: selectedIdentity.provider,
        identityId: selectedIdentity.id,
        purpose: 'delete_account',
      })
      const sentAt = Date.now()
      const nextCooldownSec = res.cooldownSeconds || AUTH_CODE_COOLDOWN_SECONDS
      setCooldownSec(nextCooldownSec)
      setCooldownStartedAt(sentAt)
      setCooldownUntil(sentAt + nextCooldownSec * 1000)
      setSentOnce(true)
      setDemoCode(res.demoCode ?? null)
      codeRef.current?.focus()
    } catch (err) {
      if (err instanceof DataError && err.field === 'code') {
        setCodeError(err.reason)
      } else {
        setFormError(err instanceof DataError ? err.reason : '验证码发送失败，请稍后重试')
      }
    } finally {
      setSending(false)
    }
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (!selectedIdentity || submitting || sending) return
    setCodeError(null)
    setFormError(null)
    setSubmitting(true)
    try {
      const updated = await data.requestAccountDeletion(visitorId, {
        identityId: selectedIdentity.id,
        code,
        reason: reason.trim() || undefined,
      })
      requestedRef.current = true
      onRequested(updated)
      toast.success('已提交注销申请，7 天冷静期内可随时撤销', { id: 'account-deletion-requested' })
      onOpenChange(false)
    } catch (err) {
      if (err instanceof DataError && err.field === 'code') {
        setCodeError(err.reason)
        codeRef.current?.focus()
      } else {
        setFormError(err instanceof DataError ? err.reason : '申请注销未成功，请稍后重试')
      }
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <SheetRoot open={open} onOpenChange={onOpenChange} shouldScaleBackground={false} autoFocus>
      <Drawer.Portal>
        <Drawer.Overlay className="fixed inset-0 z-40 bg-overlay" />
        <Drawer.Content
          onCloseAutoFocus={(event) => returnFocus(event, { preferFallback: requestedRef.current })}
          data-testid="delete-account-sheet"
          className={cx(SHEET_POSITION, SHEET_SURFACE)}
        >
          <div aria-hidden className="mx-auto mt-2 h-1 w-9 shrink-0 rounded-full bg-line-strong" />
          <header className="shrink-0 px-4 pt-3 pb-3">
            <Drawer.Title asChild>
              <h2 className="text-base font-semibold outline-none">申请注销账号</h2>
            </Drawer.Title>
            <Drawer.Description className="mt-1 text-xs text-text-secondary text-pretty">
              提交前请确认以下注销规则，并验证已绑定的登录凭证。
            </Drawer.Description>
          </header>

          <form
            onSubmit={(event) => void handleSubmit(event)}
            className="flex min-h-0 flex-1 flex-col"
            noValidate
          >
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-1">
              <ul
                data-testid="delete-consequences"
                className="space-y-2 rounded-card bg-surface px-4 py-3 text-sm text-pretty"
              >
                <li>1. 提交后进入 7 天冷静期，冷静期内随时可在「我的」页或重新登录撤销申请。</li>
                <li>2. 你当前正在进行中的引力信号将立即结束。</li>
                <li className="font-medium">
                  3. 冷静期满后，专属引力号永久作废不可恢复，绑定的手机号 / 邮箱与公开内容将彻底清除。
                </li>
              </ul>

              {identities.length > 1 ? (
                <div>
                  <p className="mb-1.5 px-1 text-xs text-text-secondary">选择接收验证码的已绑定凭证</p>
                  <div className="grid grid-cols-2 gap-1 rounded-card bg-subtle p-1">
                    {identities.map((identity) => {
                      const active = selectedIdentity?.id === identity.id
                      return (
                        <button
                          key={identity.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => {
                            if (active) return
                            setSelectedIdentityId(identity.id)
                            setCode('')
                            setDemoCode(null)
                            setCooldownStartedAt(0)
                            setCooldownUntil(0)
                            setCooldownSec(AUTH_CODE_COOLDOWN_SECONDS)
                            setSentOnce(false)
                            setCodeError(null)
                            setFormError(null)
                          }}
                          className={cx(
                            'focus-ring flex min-h-11 cursor-pointer items-center justify-center rounded-[9px] px-2 text-xs tnum transition-colors duration-micro',
                            active
                              ? 'border border-line-strong bg-surface font-medium text-text'
                              : 'text-text-secondary hover:text-text',
                          )}
                        >
                          <span className="truncate">{identity.maskedIdentifier}</span>
                        </button>
                      )
                    })}
                  </div>
                </div>
              ) : selectedIdentity ? (
                <div className="rounded-card bg-surface px-4 py-3">
                  <p className="text-xs text-text-secondary">验证已绑定{identityChannelLabel(selectedIdentity)}</p>
                  <p className="mt-0.5 text-base font-medium tnum">{selectedIdentity.maskedIdentifier}</p>
                </div>
              ) : null}

              <div>
                <label htmlFor={codeId} className="mb-1.5 block px-1 text-xs text-text-secondary">
                  6 位数字验证码
                </label>
                <div className="flex items-center gap-2">
                  <input
                    ref={codeRef}
                    id={codeId}
                    data-testid="delete-code-input"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    placeholder="输入 6 位验证码"
                    value={code}
                    onChange={(event) => {
                      setCode(event.target.value.replace(/\D+/g, '').slice(0, 6))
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
                    data-testid="delete-send-code"
                    aria-disabled={sending || secondsLeft > 0 || !selectedIdentity || undefined}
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
                {demoCode ? (
                  <div
                    data-testid="delete-demo-code"
                    role="status"
                    className="mt-2 flex items-center justify-between gap-3 rounded-card border border-line bg-surface px-3 py-2"
                  >
                    <span className="text-xs text-text-secondary">
                      本机演示验证码：<span className="font-semibold text-text tnum">{demoCode}</span>
                    </span>
                    <InlineButton
                      type="button"
                      variant="secondary"
                      data-testid="delete-fill-demo-code"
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

              <div>
                <label htmlFor={reasonId} className="mb-1.5 block px-1 text-xs text-text-secondary">
                  注销原因（选填）
                </label>
                <input
                  id={reasonId}
                  data-testid="delete-reason-input"
                  type="text"
                  maxLength={80}
                  placeholder="可简单说明原因，帮助我们改进"
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  className="focus-ring h-11 w-full rounded-card bg-subtle px-3 text-base outline-none"
                />
              </div>

              {formError ? (
                <p role="alert" className="px-1 text-xs text-danger text-pretty">
                  {formError}
                </p>
              ) : null}
            </div>

            <div className="mt-3 flex shrink-0 items-center justify-between gap-3 border-t border-line px-4 pt-3 pb-[calc(12px+env(safe-area-inset-bottom)+var(--site-badge-reserve))]">
              <Button type="button" variant="text" disabled={submitting} onClick={() => onOpenChange(false)}>
                先不注销
              </Button>
              <Button
                type="submit"
                variant="danger"
                data-testid="delete-confirm-button"
                disabled={submitting || !selectedIdentity}
                className="px-5"
              >
                {submitting ? '正在提交…' : '确认申请注销'}
              </Button>
            </div>
          </form>
        </Drawer.Content>
      </Drawer.Portal>
    </SheetRoot>
  )
}
