import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ChevronRight, LockKeyhole } from 'lucide-react'
import { Drawer } from 'vaul'
import { SheetRoot } from '@/components/SheetRoot'
import { clsx as cx } from 'clsx'
import { toast } from 'sonner'
import { DataError, PASSWORD_MAX, PASSWORD_MIN, data, validatePassword, type AccountView } from '@/data'
import { useCodeCooldown } from '@/app/me/authCode'
import { CodeField, IdentityPicker, PasswordField } from '@/app/me/authFields'
import { Button } from '@/components/Button'
import { formatMeetDay } from '@/components/format'
import { SHEET_POSITION, SHEET_SURFACE } from '@/components/sheet'
import { useReturnFocus } from '@/components/useReturnFocus'

const RULE_HINT = `${PASSWORD_MIN}–${PASSWORD_MAX} 位，同时包含字母和数字，可用英文符号，不能有空格，不能和引力号相同`

/**
 * 设置 → 账号与安全 →「登录密码」（DATA §39.3 ①）：未设置 / 已设置 · 哪天更新 → 设置或修改抽屉。
 * 只有正式账号才显示这一行。
 */
export function PasswordRow({ account, onUpdated }: { account: AccountView; onUpdated: (account: AccountView) => void }) {
  const [open, setOpen] = useState(false)
  const state = account.hasPassword
    ? account.passwordUpdatedAt
      ? `已设置 · ${formatMeetDay(account.passwordUpdatedAt)}更新`
      : '已设置'
    : '未设置'
  return (
    <li>
      <button
        type="button"
        data-testid="settings-password-row"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        className="focus-ring-inset flex min-h-12 w-full cursor-pointer items-center gap-3 px-4 py-3 text-left text-sm transition-[transform,background-color] duration-press ease-soft hover:bg-subtle active:scale-[0.99]"
      >
        <LockKeyhole size={18} strokeWidth={1.5} className="shrink-0 text-text-secondary" aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="block">登录密码</span>
          <span className="block text-xs text-text-secondary">引力号 + 密码登录</span>
        </span>
        <span className="shrink-0 text-xs text-text-secondary tnum" data-testid="settings-password-state">
          {state}
        </span>
        <ChevronRight size={18} strokeWidth={1.5} className="shrink-0 text-text-secondary" aria-hidden />
      </button>
      <PasswordSheet open={open} onOpenChange={setOpen} account={account} onUpdated={onUpdated} />
    </li>
  )
}

/**
 * 设置 / 修改登录密码抽屉（V1.3-3，docs/data/v1.3-3-auth-guest-slices.md §1.3）：
 * - 首次设置：新密码 + 确认 → 选已绑定方式发 set_password 验证码；
 * - 已设过（三步改密）：当前密码 → 新密码 + 确认 → 选已绑定方式发 change_password 验证码。
 *   服务端先核旧密码、错了不消耗验证码；旧密码错误精准聚焦到「当前密码」一栏。
 * 提交前先在本地按同一规则校验（含新旧不能相同），不浪费验证码；抽屉关掉即清空全部密码。
 * 隐藏的 username 字段让密码管理器把新密码记在引力号名下。
 */
function PasswordSheet({
  open,
  onOpenChange,
  account,
  onUpdated,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  account: AccountView
  onUpdated: (account: AccountView) => void
}) {
  const returnFocus = useReturnFocus(open)
  const codeRef = useRef<HTMLInputElement>(null)
  const oldPasswordRef = useRef<HTMLInputElement>(null)
  const passwordRef = useRef<HTMLInputElement>(null)
  const confirmRef = useRef<HTMLInputElement>(null)
  const identities = account.identities
  const editing = account.hasPassword

  const [identityId, setIdentityId] = useState('')
  const [code, setCode] = useState('')
  const [oldPassword, setOldPassword] = useState('')
  const [oldVisible, setOldVisible] = useState(false)
  const [oldPasswordError, setOldPasswordError] = useState<string | null>(null)
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [visible, setVisible] = useState(false)
  const [demoCode, setDemoCode] = useState<string | null>(null)
  const [maskedSentTo, setMaskedSentTo] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [codeError, setCodeError] = useState<string | null>(null)
  const [passwordError, setPasswordError] = useState<string | null>(null)
  const [confirmError, setConfirmError] = useState<string | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const formErrorRef = useRef<HTMLParagraphElement>(null)
  // 长表单底部的整体错误在 375px 上可能落在折叠线下：出现时滚进视野（design-v1.3-3 低 3）
  useEffect(() => {
    if (formError) formErrorRef.current?.scrollIntoView({ block: 'nearest' })
  }, [formError])
  const cooldown = useCodeCooldown(open)

  const [wasOpen, setWasOpen] = useState(false)
  if (open !== wasOpen) {
    setWasOpen(open)
    // 开和关都清一遍：关掉后不在内存里留密码
    setIdentityId(identities[0]?.id ?? '')
    setCode('')
    setOldPassword('')
    setOldVisible(false)
    setOldPasswordError(null)
    setPassword('')
    setConfirm('')
    setVisible(false)
    setDemoCode(null)
    setMaskedSentTo(null)
    setSending(false)
    setSubmitting(false)
    setCodeError(null)
    setPasswordError(null)
    setConfirmError(null)
    setFormError(null)
    cooldown.reset()
  }

  useEffect(() => {
    if (open) toast.dismiss()
  }, [open])

  const identity = identities.find((item) => item.id === identityId) ?? identities[0] ?? null

  function clearErrors() {
    setOldPasswordError(null)
    setCodeError(null)
    setPasswordError(null)
    setConfirmError(null)
    setFormError(null)
  }

  async function handleSend() {
    if (!identity || sending || submitting || cooldown.secondsLeft > 0) return
    clearErrors()
    setSending(true)
    try {
      const res = await data.sendAuthCode({
        visitorId: account.id,
        provider: identity.provider,
        identityId: identity.id,
        purpose: editing ? 'change_password' : 'set_password',
      })
      cooldown.start(res.cooldownSeconds)
      setMaskedSentTo(res.maskedTarget)
      setDemoCode(res.demoCode ?? null)
      codeRef.current?.focus()
    } catch (err) {
      if (err instanceof DataError && err.field === 'code') setCodeError(err.reason)
      else setFormError(err instanceof DataError ? err.reason : '验证码发送失败，请稍后重试')
    } finally {
      setSending(false)
    }
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (!identity || submitting || sending) return
    clearErrors()
    // 先在本地按同一规则校验，错了不消耗验证码
    if (editing && !oldPassword) {
      setOldPasswordError('请输入当前密码')
      oldPasswordRef.current?.focus()
      return
    }
    try {
      validatePassword(password, account.sliceId)
    } catch (err) {
      setPasswordError(err instanceof DataError ? err.reason : '密码格式不对')
      passwordRef.current?.focus()
      return
    }
    if (editing && oldPassword === password) {
      setPasswordError('新密码不能与当前密码相同')
      passwordRef.current?.focus()
      return
    }
    if (confirm !== password) {
      setConfirmError('两次输入的密码不一致')
      confirmRef.current?.focus()
      return
    }
    if (code.length !== 6) {
      setCodeError(cooldown.sentOnce ? '请输入 6 位数字验证码' : '先获取验证码')
      codeRef.current?.focus()
      return
    }
    setSubmitting(true)
    try {
      const updated = await data.setPassword(account.id, {
        identityId: identity.id,
        code,
        password,
        ...(editing ? { oldPassword } : {}),
      })
      onUpdated(updated)
      toast.success(editing ? '登录密码已修改，其他设备已退出登录' : '登录密码已设置', { id: 'password-saved' })
      onOpenChange(false)
    } catch (err) {
      if (err instanceof DataError && err.field === 'oldPassword') {
        setOldPasswordError(err.reason)
        // 被锁或输错：这次输的旧密码不再保留
        setOldPassword('')
        setOldVisible(false)
        oldPasswordRef.current?.focus()
      } else if (err instanceof DataError && err.field === 'password') {
        setPasswordError(err.reason)
        passwordRef.current?.focus()
      } else if (err instanceof DataError && err.field === 'code') {
        setCodeError(err.reason)
        codeRef.current?.focus()
      } else {
        setFormError(err instanceof DataError ? err.reason : '没保存成功，请稍后重试')
      }
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <SheetRoot open={open} onOpenChange={onOpenChange} shouldScaleBackground={false} autoFocus>
      <Drawer.Portal>
        <Drawer.Overlay className="fixed inset-0 z-40 bg-overlay" />
        <Drawer.Content onCloseAutoFocus={returnFocus} data-testid="password-sheet" className={cx(SHEET_POSITION, SHEET_SURFACE)}>
          <div aria-hidden className="mx-auto mt-2 h-1 w-9 shrink-0 rounded-full bg-line-strong" />
          <header className="shrink-0 px-4 pt-3 pb-3">
            <Drawer.Title className="text-base font-semibold">{editing ? '修改登录密码' : '设置登录密码'}</Drawer.Title>
            <Drawer.Description className="mt-1 text-xs text-text-secondary text-pretty">
              {editing
                ? '先输入当前密码，再设新密码，最后用绑定的手机号或邮箱验证。修改后其他设备会退出登录。'
                : '设置后可以直接用引力号 + 密码登录；设置时需要用绑定的手机号或邮箱验证一次。'}
            </Drawer.Description>
          </header>

          <form onSubmit={(event) => void handleSubmit(event)} className="flex min-h-0 flex-1 flex-col" noValidate>
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-2 scroll-pt-9 scroll-pb-4">
              {/* 让密码管理器把新密码记在引力号名下。不用 hidden：部分密码管理器会跳过 display:none 的字段（design-v1.1-6b L-7） */}
              <input
                type="text"
                name="username"
                autoComplete="username"
                value={account.sliceId ?? ''}
                readOnly
                tabIndex={-1}
                aria-hidden
                className="sr-only"
              />

              {editing ? (
                <PasswordField
                  inputRef={oldPasswordRef}
                  label="当前密码"
                  testId="password-old"
                  toggleTestId="password-old-visibility-toggle"
                  autoComplete="current-password"
                  value={oldPassword}
                  onChange={(next) => {
                    setOldPassword(next)
                    if (oldPasswordError) setOldPasswordError(null)
                  }}
                  visible={oldVisible}
                  onToggleVisible={() => setOldVisible((v) => !v)}
                  error={oldPasswordError}
                />
              ) : null}
              <PasswordField
                inputRef={passwordRef}
                label={editing ? '新密码' : '登录密码'}
                testId="password-new-input"
                toggleTestId="password-visibility-toggle"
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
                testId="password-confirm-input"
                autoComplete="new-password"
                value={confirm}
                onChange={(next) => {
                  setConfirm(next)
                  if (confirmError) setConfirmError(null)
                }}
                visible={visible}
                error={confirmError}
              />

              {identities.length > 0 ? (
                <IdentityPicker
                  identities={identities}
                  value={identity?.id ?? ''}
                  disabled={sending || submitting}
                  label="验证码发到"
                  onChange={(next) => {
                    if (next === identityId) return
                    setIdentityId(next)
                    setCode('')
                    setDemoCode(null)
                    setMaskedSentTo(null)
                    cooldown.reset()
                    setCodeError(null)
                  }}
                />
              ) : null}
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

              {formError ? (
                <p ref={formErrorRef} role="alert" className="px-1 text-xs text-danger text-pretty">
                  {formError}
                </p>
              ) : null}
            </div>

            <div className="mt-3 flex shrink-0 items-center justify-between gap-3 border-t border-line px-4 pt-3 pb-[calc(12px+env(safe-area-inset-bottom)+var(--site-badge-reserve))]">
              <Button variant="text" type="button" disabled={submitting} onClick={() => onOpenChange(false)}>
                取消
              </Button>
              <Button type="submit" variant="primary" data-testid="password-submit" disabled={submitting} className="min-w-[120px] px-6">
                {submitting ? '正在保存…' : '保存密码'}
              </Button>
            </div>
          </form>
        </Drawer.Content>
      </Drawer.Portal>
    </SheetRoot>
  )
}
