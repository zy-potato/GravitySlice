import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { ChevronRight, LockKeyhole } from 'lucide-react'
import { toast } from 'sonner'
import { DataError, data, validatePassword, type AccountView } from '@/data'
import { evaluatePasswordRules, useCodeCooldown } from '@/app/me/authCode'
import { CodeField, IdentityPicker, PasswordField, PasswordRulesChecklist } from '@/app/me/authFields'
import { FormModal } from '@/components/FormModal'
import { formatMeetDay } from '@/components/format'

/**
 * 设置 → 账号与安全 →「登录密码」（DATA §39.3 ①）：未设置 / 已设置 · 哪天更新 → 全屏设置或修改页。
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
 * 设置 / 修改登录密码（V1.4-1 F7，FormModal 全屏化 + 实时校验）：
 * - 首次设置：新密码（规则实时打勾）→ 确认密码（即时比对）→ 本地全通过后解锁「获取验证码」→ 填码保存；
 * - 已设过（三步改密）：当前密码 → 新密码（含不能与当前密码相同）→ 确认密码 → 验证保存。
 * 关掉后立即清空全部密码状态；隐藏的 username 字段让密码管理器把新密码记在引力号名下。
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
  const formId = useId()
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
  const [passwordTouched, setPasswordTouched] = useState(false)
  const [confirm, setConfirm] = useState('')
  const [confirmBlurred, setConfirmBlurred] = useState(false)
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
    setPasswordTouched(false)
    setConfirm('')
    setConfirmBlurred(false)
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

  // F7 实时校验：规则逐条打勾、确认框长度达到新密码或失焦时即比对、本地全通过前「获取验证码」置灰
  const ruleEval = evaluatePasswordRules(password, {
    sliceId: account.sliceId,
    oldPassword,
    requireDiffFromOld: editing,
  })
  const confirmReady = confirm.length > 0 && (confirm.length >= password.length || confirmBlurred)
  const confirmMatches = password.length > 0 && confirm === password
  const liveConfirmError = confirmError ?? (confirmReady && !confirmMatches ? '两次输入的密码不一致' : null)
  const confirmSuccess = confirmMatches && !liveConfirmError ? '两次密码一致' : null
  const localValid = (!editing || oldPassword.length > 0) && ruleEval.allPassed && confirmMatches
  const canSubmit = Boolean(identity) && localValid && code.length === 6 && !submitting && !sending
  const dirty = Boolean(oldPassword || password || confirm || code)

  function clearErrors() {
    setOldPasswordError(null)
    setCodeError(null)
    setPasswordError(null)
    setConfirmError(null)
    setFormError(null)
  }

  async function handleSend() {
    if (!identity || !localValid || sending || submitting || cooldown.secondsLeft > 0) return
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
    <FormModal
      open={open}
      onClose={() => onOpenChange(false)}
      title={editing ? '修改登录密码' : '设置登录密码'}
      description={
        editing
          ? '先输入当前密码，再设新密码，校验通过后获取验证码完成修改。修改后其他设备会退出登录。'
          : '设置后可以直接用引力号 + 密码登录；设置时需要用绑定的手机号或邮箱验证一次。'
      }
      primaryAction={{
        label: submitting ? '正在保存…' : '保存密码',
        formId,
        disabled: !canSubmit,
        busy: submitting,
        testId: 'password-submit',
      }}
      dirty={dirty}
      busy={submitting}
      discardConfirm={{
        title: '放弃未保存的密码设置？',
        description: '离开后已输入的密码与验证码将被清空。',
      }}
      initialFocusRef={editing ? oldPasswordRef : passwordRef}
      testId="password-sheet"
    >
      <form id={formId} onSubmit={(event) => void handleSubmit(event)} className="space-y-4" noValidate>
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
            enterKeyHint="next"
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

        <div>
          <PasswordField
            inputRef={passwordRef}
            label={editing ? '新密码' : '登录密码'}
            testId="password-new-input"
            toggleTestId="password-visibility-toggle"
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
          testId="password-confirm-input"
          autoComplete="new-password"
          enterKeyHint="next"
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
          sendDisabled={!localValid || !identity}
          sendDisabledHint={
            editing
              ? '请先填写当前密码并完成新密码校验，通过后即可获取验证码'
              : '请先满足上方密码规则并确认两次密码一致，通过后即可获取验证码'
          }
          enterKeyHint="done"
          onSend={() => void handleSend()}
        />

        {formError ? (
          <p ref={formErrorRef} role="alert" className="px-1 text-xs text-danger text-pretty">
            {formError}
          </p>
        ) : null}
      </form>
    </FormModal>
  )
}
