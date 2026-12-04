import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { Link } from 'react-router-dom'
import { Check, ChevronLeft, Hash, X } from 'lucide-react'
import { Drawer } from 'vaul'
import { SheetRoot } from '@/components/SheetRoot'
import { clsx as cx } from 'clsx'
import { toast } from 'sonner'
import {
  AUTH_CODE_COOLDOWN_SECONDS,
  DataError,
  data,
  fetchPublicConfig,
  type AccountView,
  type ActiveAuthProvider,
  type AuthCodePurpose,
  type AuthenticateResult,
  type AuthIdentityView,
  type PublicRuntimeConfig,
} from '@/data'
import { useDataMode } from '@/app/dataMode'
import { PasswordLogin } from '@/app/me/PasswordLogin'
import { restoreLocalPostsOnce } from '@/app/plaza/localPosts'
import { Button } from '@/components/Button'
import { InlineButton } from '@/components/InlineButton'
import { SHEET_POSITION, SHEET_SURFACE } from '@/components/sheet'
import { useNow } from '@/components/useNow'
import { useReturnFocus } from '@/components/useReturnFocus'

const NAME_MAX = 20

export type AuthDrawerTarget =
  | { mode: 'upgrade' }
  | { mode: 'login'; context: 'welcome' | 'guest' }
  | { mode: 'bind'; initialProvider?: ActiveAuthProvider }
  | { mode: 'rebind'; identity: AuthIdentityView }
  | { mode: 'unbind'; identity: AuthIdentityView }

export interface AuthDrawerProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  target: AuthDrawerTarget | null
  /** 当前访客 ID（首屏未进入登录时为 null） */
  visitorId?: string | null
  /** 当前代号（游客升级时作为初始昵称参考） */
  currentName?: string
  /** 首屏已勾选 18 岁状态（welcome 登录模式下同步进抽屉） */
  initialAgeConfirmed?: boolean
  /** 管理员在「预留靓号分配」中选定的待用预留引力号 */
  reservedSliceId?: string | null
  onClearReservedSliceId?: () => void
  /** 可选：附在抽屉说明前的场景提示（如「升级正式账号后才能发私信。」） */
  descriptionHint?: string
  /** upgrade / bind / rebind / unbind 成功回调 */
  onAccountUpdated?: (account: AccountView) => void
  /** login（welcome 或 guest）成功回调 */
  onAuthenticated?: (result: AuthenticateResult) => Promise<void> | void
}

type RebindStep = 'verify_old' | 'bind_new'

/**
 * V1.3-5 发码投递异常：
 * - failed：服务端已生成验证码并占用 60 秒冷却，但短信 / 邮件外发失败（`unavailable`）。超时类失败短信可能仍会到达，
 *   验证码 5 分钟内有效，所以输入框保持可用；
 * - closed：服务端手机号通道未开（`not_implemented`，本地配置缓存过期等边缘情况），引导改用邮箱。
 */
type DeliveryNotice = 'failed' | 'closed'

function providerLabel(provider: ActiveAuthProvider | AuthIdentityView['provider']): string {
  return provider === 'email' ? '邮箱' : '手机号'
}

/** 将 AuthDrawerTarget 序列化为稳定字符串键，避免父组件重渲染传内联对象时误清空表单 */
function targetKeyOf(target: AuthDrawerTarget): string {
  switch (target.mode) {
    case 'upgrade':
      return 'upgrade'
    case 'login':
      return `login:${target.context}`
    case 'bind':
      return `bind:${target.initialProvider ?? ''}`
    case 'rebind':
      return `rebind:${target.identity.id}`
    case 'unbind':
      return `unbind:${target.identity.id}`
  }
}

export function AuthDrawer({
  open,
  onOpenChange,
  target,
  visitorId = null,
  currentName = '',
  initialAgeConfirmed = false,
  reservedSliceId = null,
  onClearReservedSliceId,
  descriptionHint,
  onAccountUpdated,
  onAuthenticated,
}: AuthDrawerProps) {
  const returnFocus = useReturnFocus(open)
  const phoneTabId = useId()
  const emailTabId = useId()
  const panelId = useId()
  const identifierId = useId()
  const identifierErrorId = useId()
  const codeId = useId()
  const codeErrorId = useId()
  const nicknameId = useId()
  const nicknameErrorId = useId()
  const inviteCodeId = useId()
  const inviteCodeErrorId = useId()
  const ageCheckboxId = useId()
  const ageHintId = useId()

  const dataMode = useDataMode()
  const [publicConfig, setPublicConfig] = useState<PublicRuntimeConfig>({
    authProviders: ['phone', 'email'],
    inviteRequired: false,
  })
  const emailOnly = !publicConfig.authProviders.includes('phone')

  const titleRef = useRef<HTMLHeadingElement>(null)
  const phoneTabRef = useRef<HTMLButtonElement>(null)
  const emailTabRef = useRef<HTMLButtonElement>(null)
  const identifierRef = useRef<HTMLInputElement>(null)
  const codeRef = useRef<HTMLInputElement>(null)
  const nicknameRef = useRef<HTMLInputElement>(null)
  const inviteCodeRef = useRef<HTMLInputElement>(null)
  const ageCheckboxRef = useRef<HTMLInputElement>(null)

  const [overrideTarget, setOverrideTarget] = useState<AuthDrawerTarget | null>(null)
  const activeTarget = overrideTarget ?? target

  const [provider, setProvider] = useState<ActiveAuthProvider>('phone')
  const [phoneValue, setPhoneValue] = useState('')
  const [emailValue, setEmailValue] = useState('')
  const [code, setCode] = useState('')
  const [nickname, setNickname] = useState('')
  const [inviteCode, setInviteCode] = useState('')
  const [mergeGuest, setMergeGuest] = useState(true)
  const [ageConfirmed, setAgeConfirmed] = useState(initialAgeConfirmed)

  const [rebindStep, setRebindStep] = useState<RebindStep>('verify_old')
  /** login 模式下的登录方式：验证码（默认）或引力号 + 密码（DATA §39.3） */
  const [loginMethod, setLoginMethod] = useState<'code' | 'password'>('code')
  const [rebindTicket, setRebindTicket] = useState<string | null>(null)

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
  const [nicknameError, setNicknameError] = useState<string | null>(null)
  const [inviteCodeError, setInviteCodeError] = useState<string | null>(null)
  const [ageError, setAgeError] = useState<string | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const [conflictCanLogin, setConflictCanLogin] = useState(false)

  // 打开或切换模式时初始化表单状态（React 19 渲染期同步派生，不在 effect 内 setState）
  const targetKey = target ? targetKeyOf(target) : null
  const [wasOpen, setWasOpen] = useState(false)
  const [prevTargetKey, setPrevTargetKey] = useState<string | null>(null)
  if (open !== wasOpen || (open && targetKey !== prevTargetKey)) {
    setWasOpen(open)
    setPrevTargetKey(targetKey)
    if (open && target) {
      setOverrideTarget(null)
      const initProvider: ActiveAuthProvider =
        target.mode === 'bind' && target.initialProvider
          ? target.initialProvider
          : target.mode === 'rebind' || target.mode === 'unbind'
            ? target.identity.provider === 'email'
              ? 'email'
              : 'phone'
            : 'phone'
      setProvider(initProvider)
      setPhoneValue('')
      setEmailValue('')
      setCode('')
      setNickname(target.mode === 'upgrade' ? currentName : '')
      setInviteCode('')
      setMergeGuest(true)
      setAgeConfirmed(initialAgeConfirmed)
      setRebindStep('verify_old')
      setRebindTicket(null)
      setLoginMethod('code')
      setDemoCode(null)
      setMaskedSentTo(null)
      setCooldownStartedAt(0)
      setCooldownUntil(0)
      setCooldownSec(AUTH_CODE_COOLDOWN_SECONDS)
      setSentOnce(false)
      setDeliveryNotice(null)
      setSending(false)
      setSubmitting(false)
      setIdentifierError(null)
      setCodeError(null)
      setNicknameError(null)
      setInviteCodeError(null)
      setAgeError(null)
      setFormError(null)
      setConflictCanLogin(false)
    }
  }

  useEffect(() => {
    if (!open) return
    toast.dismiss()
    let alive = true
    void fetchPublicConfig(dataMode).then((cfg) => {
      if (!alive) return
      setPublicConfig(cfg)
      if (!cfg.authProviders.includes('phone')) {
        setProvider('email')
      }
    })
    return () => {
      alive = false
    }
  }, [open, dataMode])

  const now = useNow(open && cooldownUntil > 0)
  const effectiveNow = Math.max(now, cooldownStartedAt)
  const secondsLeft =
    cooldownUntil > 0
      ? Math.min(cooldownSec, Math.max(0, Math.ceil((cooldownUntil - effectiveNow) / 1000)))
      : 0

  const mode = activeTarget?.mode ?? 'login'
  const effectiveProvider: ActiveAuthProvider =
    activeTarget?.mode === 'rebind' || activeTarget?.mode === 'unbind'
      ? activeTarget.identity.provider === 'email'
        ? 'email'
        : 'phone'
      : emailOnly
        ? 'email'
        : provider
  const identifier = effectiveProvider === 'phone' ? phoneValue : emailValue
  const showTabs = !emailOnly && (mode === 'upgrade' || mode === 'login' || mode === 'bind')
  const showInviteCode = publicConfig.inviteRequired && (mode === 'upgrade' || mode === 'login')
  const usesExistingIdentity =
    mode === 'unbind' || (mode === 'rebind' && rebindStep === 'verify_old')

  function clearErrors() {
    setIdentifierError(null)
    setCodeError(null)
    setNicknameError(null)
    setInviteCodeError(null)
    setAgeError(null)
    setFormError(null)
    setConflictCanLogin(false)
    setDeliveryNotice(null)
  }

  function switchProvider(next: ActiveAuthProvider) {
    if (next === provider || sending || submitting) return
    setProvider(next)
    setCode('')
    setDemoCode(null)
    setMaskedSentTo(null)
    setCooldownStartedAt(0)
    setCooldownUntil(0)
    setCooldownSec(AUTH_CODE_COOLDOWN_SECONDS)
    setSentOnce(false)
    clearErrors()
  }

  function handleTabKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (sending || submitting) return
    let next: ActiveAuthProvider | null = null
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      next = effectiveProvider === 'phone' ? 'email' : 'phone'
    } else if (event.key === 'Home') {
      next = 'phone'
    } else if (event.key === 'End') {
      next = 'email'
    }
    if (!next) return
    event.preventDefault()
    if (next !== provider) switchProvider(next)
    ;(next === 'phone' ? phoneTabRef : emailTabRef).current?.focus()
  }

  function routeError(err: unknown, fallback: string) {
    if (!(err instanceof DataError)) {
      setFormError(fallback)
      return
    }
    if (mode === 'upgrade' && err.code === 'conflict' && (err.field === 'phone' || err.field === 'email')) {
      setConflictCanLogin(true)
    }
    if (err.field === 'phone' || err.field === 'email') {
      setIdentifierError(err.reason)
      identifierRef.current?.focus()
      return
    }
    if (err.field === 'code') {
      setCodeError(err.reason)
      codeRef.current?.focus()
      return
    }
    if (err.field === 'name') {
      setNicknameError(err.reason)
      nicknameRef.current?.focus()
      return
    }
    if (err.field === 'inviteCode') {
      setInviteCodeError(err.reason)
      inviteCodeRef.current?.focus()
      return
    }
    if (err.reason.includes('18 岁')) {
      setAgeError(err.reason)
      ageCheckboxRef.current?.focus()
      return
    }
    // 换绑第 2 步票据过期：退回第 1 步重新验证原账号
    if (mode === 'rebind' && rebindStep === 'bind_new' && err.code === 'unauthorized') {
      setRebindStep('verify_old')
      setRebindTicket(null)
      setCode('')
      setDemoCode(null)
      setMaskedSentTo(null)
      setCooldownStartedAt(0)
      setCooldownUntil(0)
      setCooldownSec(AUTH_CODE_COOLDOWN_SECONDS)
    }
    setFormError(err.reason)
  }

  function currentPurpose(): AuthCodePurpose {
    if (mode === 'upgrade') return 'upgrade'
    if (mode === 'bind') return 'bind'
    if (mode === 'unbind') return 'unbind'
    if (mode === 'rebind') return rebindStep === 'verify_old' ? 'rebind_verify_old' : 'rebind_bind_new'
    return 'login_or_register'
  }

  async function handleSendCode() {
    if (sending || submitting || secondsLeft > 0 || !activeTarget) return
    clearErrors()
    setSending(true)
    try {
      const purpose = currentPurpose()
      const identityId =
        usesExistingIdentity && (activeTarget.mode === 'rebind' || activeTarget.mode === 'unbind')
          ? activeTarget.identity.id
          : undefined
      const res = await data.sendAuthCode({
        visitorId: visitorId ?? undefined,
        provider: effectiveProvider,
        identifier: usesExistingIdentity ? undefined : identifier,
        identityId,
        purpose,
      })
      const sentAt = Date.now()
      const nextCooldownSec = res.cooldownSeconds || AUTH_CODE_COOLDOWN_SECONDS
      setCooldownSec(nextCooldownSec)
      setCooldownStartedAt(sentAt)
      setCooldownUntil(sentAt + nextCooldownSec * 1000)
      setSentOnce(true)
      setMaskedSentTo(res.maskedTarget)
      setDemoCode(res.demoCode ?? null)
      codeRef.current?.focus()
    } catch (err) {
      if (err instanceof DataError && err.code === 'unavailable') {
        // 服务端先生成验证码、占用冷却再外发；外发失败时同步本地倒计时，避免立刻重试撞上「发送太频繁」
        const failedAt = Date.now()
        setCooldownSec(AUTH_CODE_COOLDOWN_SECONDS)
        setCooldownStartedAt(failedAt)
        setCooldownUntil(failedAt + AUTH_CODE_COOLDOWN_SECONDS * 1000)
        setSentOnce(true)
        setMaskedSentTo(null)
        setDemoCode(null)
        setDeliveryNotice('failed')
        return
      }
      if (err instanceof DataError && err.code === 'not_implemented' && effectiveProvider === 'phone') {
        setDeliveryNotice('closed')
        return
      }
      routeError(err, '验证码发送失败，请稍后重试')
    } finally {
      setSending(false)
    }
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (submitting || sending || !activeTarget) return
    clearErrors()

    if (activeTarget.mode === 'login' && activeTarget.context === 'welcome' && !ageConfirmed) {
      // 已注册老号登录无需重签，但未注册新号需满 18 岁；若后端报「请先确认年满 18 岁」也会精确定位到此勾选框
    }

    setSubmitting(true)
    try {
      if (activeTarget.mode === 'upgrade') {
        if (!visitorId) throw new DataError('身份尚未就绪，请返回重试', 'unauthorized')
        const trimmedName = nickname.trim()
        const account = await data.upgradeGuestAccount(visitorId, {
          provider: effectiveProvider,
          identifier,
          code,
          nickname: trimmedName ? trimmedName : undefined,
          adminReservedSliceId: reservedSliceId ?? undefined,
          ...(inviteCode.trim() ? { inviteCode: inviteCode.trim() } : {}),
        })
        if (reservedSliceId) onClearReservedSliceId?.()
        onAccountUpdated?.(account)
        toast.success(
          account.sliceId ? `升级成功，专属引力号：${account.sliceId}` : '已升级为正式账号',
          { id: 'account-upgraded' },
        )
        onOpenChange(false)
        return
      }

      if (activeTarget.mode === 'login') {
        const isGuestLogin = activeTarget.context === 'guest' && Boolean(visitorId)
        if (isGuestLogin && visitorId && mergeGuest) {
          await restoreLocalPostsOnce(visitorId)
        }
        const result = await data.authenticateWithCode({
          provider: effectiveProvider,
          identifier,
          code,
          ageConfirmed: activeTarget.context === 'welcome' ? ageConfirmed : true,
          guestVisitorId: isGuestLogin && visitorId ? visitorId : undefined,
          mergeGuestData: isGuestLogin ? mergeGuest : undefined,
          adminReservedSliceId: reservedSliceId ?? undefined,
          ...(inviteCode.trim() ? { inviteCode: inviteCode.trim() } : {}),
        })
        if (reservedSliceId) onClearReservedSliceId?.()
        await onAuthenticated?.(result)
        onOpenChange(false)
        return
      }

      if (activeTarget.mode === 'bind') {
        if (!visitorId) throw new DataError('请先登录账号', 'unauthorized')
        const account = await data.bindIdentity(visitorId, {
          provider: effectiveProvider,
          identifier,
          code,
        })
        onAccountUpdated?.(account)
        toast.success(`已绑定${providerLabel(effectiveProvider)}`, { id: 'identity-bound' })
        onOpenChange(false)
        return
      }

      if (activeTarget.mode === 'rebind') {
        if (!visitorId) throw new DataError('请先登录账号', 'unauthorized')
        if (rebindStep === 'verify_old') {
          const verified = await data.verifyOldIdentityForRebind(visitorId, {
            identityId: activeTarget.identity.id,
            code,
          })
          setRebindTicket(verified.rebindTicket)
          setRebindStep('bind_new')
          setCode('')
          setDemoCode(null)
          setMaskedSentTo(null)
          setCooldownStartedAt(0)
          setCooldownUntil(0)
          setCooldownSec(AUTH_CODE_COOLDOWN_SECONDS)
          setSentOnce(false)
          requestAnimationFrame(() => identifierRef.current?.focus())
          return
        }
        if (!rebindTicket) {
          setRebindStep('verify_old')
          setFormError('请先验证当前绑定的账号')
          return
        }
        const account = await data.rebindIdentity(visitorId, {
          identityId: activeTarget.identity.id,
          rebindTicket,
          newIdentifier: identifier,
          code,
        })
        onAccountUpdated?.(account)
        toast.success(`${providerLabel(effectiveProvider)}已更换`, { id: 'identity-rebound' })
        onOpenChange(false)
        return
      }

      if (activeTarget.mode === 'unbind') {
        if (!visitorId) throw new DataError('请先登录账号', 'unauthorized')
        const account = await data.unbindIdentity(visitorId, {
          identityId: activeTarget.identity.id,
          code,
        })
        onAccountUpdated?.(account)
        toast.success(`已解绑${providerLabel(effectiveProvider)}`, { id: 'identity-unbound' })
        onOpenChange(false)
      }
    } catch (err) {
      routeError(err, '操作未成功，请稍后重试')
    } finally {
      setSubmitting(false)
    }
  }

  function switchLoginMethod(next: 'code' | 'password') {
    setLoginMethod(next)
    setCode('')
    setDemoCode(null)
    setMaskedSentTo(null)
    setCooldownStartedAt(0)
    setCooldownUntil(0)
    setCooldownSec(AUTH_CODE_COOLDOWN_SECONDS)
    setSentOnce(false)
    clearErrors()
    // 换回验证码登录：焦点给标题，读屏念出新标题
    if (next === 'code') requestAnimationFrame(() => titleRef.current?.focus({ preventScroll: true }))
  }

  function switchUpgradeToLogin() {
    setOverrideTarget({ mode: 'login', context: 'guest' })
    setCode('')
    setDemoCode(null)
    setMaskedSentTo(null)
    setCooldownStartedAt(0)
    setCooldownUntil(0)
    setCooldownSec(AUTH_CODE_COOLDOWN_SECONDS)
    setSentOnce(false)
    clearErrors()
  }

  const labelText = providerLabel(effectiveProvider)
  const title =
    mode === 'upgrade'
      ? '升级正式账号'
      : mode === 'bind'
        ? `绑定${labelText}`
        : mode === 'rebind'
          ? rebindStep === 'verify_old'
            ? `更换${labelText} · 验证原账号`
            : `更换${labelText} · 绑定新${labelText}`
          : mode === 'unbind'
            ? `解绑${labelText}`
            : '手机号 / 邮箱登录'

  const description =
    mode === 'upgrade'
      ? '验证后立即生成唯一不可改的引力号，当前设备上的信号、搭子与帖子原样保留。'
      : mode === 'bind'
        ? `绑定后可使用该${labelText}接收验证码登录。`
        : mode === 'rebind'
          ? rebindStep === 'verify_old'
            ? `第 1 / 2 步：先向当前已绑定的 ${activeTarget?.mode === 'rebind' ? activeTarget.identity.maskedIdentifier : ''} 发送验证码完成核验。`
            : `第 2 / 2 步：原凭证已通过核验，请输入新的${labelText}并验证。`
          : mode === 'unbind'
            ? `向 ${activeTarget?.mode === 'unbind' ? activeTarget.identity.maskedIdentifier : ''} 发送验证码以确认解绑。`
            : activeTarget?.mode === 'login' && activeTarget.context === 'welcome'
              ? '已注册账号直接登录；未注册的号码或邮箱将自动创建正式账号并分配引力号。'
              : '登录已有正式账号，或用未注册的号码 / 邮箱直接升级。'

  const submitLabel =
    mode === 'upgrade'
      ? submitting
        ? '正在升级…'
        : '完成升级'
      : mode === 'bind'
        ? submitting
          ? '正在绑定…'
          : '确认绑定'
        : mode === 'rebind'
          ? rebindStep === 'verify_old'
            ? submitting
              ? '正在核验…'
              : '下一步'
            : submitting
              ? '正在更换…'
              : '确认更换'
          : mode === 'unbind'
            ? submitting
              ? '正在解绑…'
              : '确认解绑'
            : submitting
              ? '正在验证…'
              : '登录 / 注册'

  /** 只有能切换页签的场景（登录 / 升级 / 绑定）才给「改用邮箱」；换绑、解绑手机号必须验证原号码 */
  const canSwitchToEmail = effectiveProvider === 'phone' && showTabs
  const smsSignName = effectiveProvider === 'phone' ? publicConfig.smsSignName : undefined
  const deliveryNoticeText =
    deliveryNotice === 'closed'
      ? '手机号验证暂未开放，请改用邮箱验证。'
      : deliveryNotice === 'failed'
        ? `${effectiveProvider === 'phone' ? '短信' : '邮件'}暂时没发出去。已经收到验证码可直接填写；没收到可稍后重新获取${canSwitchToEmail ? '，或改用邮箱验证' : ''}。`
        : null

  const nicknameLen = [...nickname.trim()].length
  const showReservedChip = Boolean(reservedSliceId) && (mode === 'upgrade' || mode === 'login')

  return (
    <SheetRoot open={open} onOpenChange={onOpenChange} shouldScaleBackground={false} autoFocus>
      <Drawer.Portal>
        <Drawer.Overlay className="fixed inset-0 z-40 bg-overlay" />
        <Drawer.Content
          onCloseAutoFocus={returnFocus}
          data-testid="auth-drawer"
          data-mode={mode}
          data-login-method={mode === 'login' ? loginMethod : undefined}
          className={cx(SHEET_POSITION, SHEET_SURFACE)}
        >
          <div aria-hidden className="mx-auto mt-2 h-1 w-9 shrink-0 rounded-full bg-line-strong" />
          {activeTarget?.mode === 'login' && loginMethod === 'password' ? (
            <PasswordLogin
              open={open}
              context={activeTarget.context}
              visitorId={visitorId}
              onAuthenticated={onAuthenticated}
              onClose={() => onOpenChange(false)}
              onSwitchToCode={() => switchLoginMethod('code')}
              emailOnly={emailOnly}
            />
          ) : (
            <>
            <header className="flex shrink-0 items-start gap-2 px-4 pt-3 pb-3">
              {mode === 'rebind' && rebindStep === 'bind_new' ? (
                <button
                  type="button"
                  aria-label="返回上一步"
                  disabled={submitting || sending}
                  onClick={() => {
                    setRebindStep('verify_old')
                    setRebindTicket(null)
                    setCode('')
                    setDemoCode(null)
                    setMaskedSentTo(null)
                    setCooldownStartedAt(0)
                    setCooldownUntil(0)
                    setCooldownSec(AUTH_CODE_COOLDOWN_SECONDS)
                    clearErrors()
                    requestAnimationFrame(() => titleRef.current?.focus({ preventScroll: true }))
                  }}
                  className="focus-ring -ml-2 flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-card transition-transform duration-press ease-soft active:scale-[0.97] disabled:opacity-40"
                >
                  <ChevronLeft size={20} strokeWidth={1.5} aria-hidden />
                </button>
              ) : null}
              <div className="min-w-0 flex-1">
                <Drawer.Title asChild>
                  <h2 ref={titleRef} tabIndex={-1} className="text-base font-semibold break-words outline-none">
                    {title}
                  </h2>
                </Drawer.Title>
                <Drawer.Description className="mt-1 text-xs text-text-secondary text-pretty tnum">
                  {descriptionHint ? `${descriptionHint}${description}` : description}
                </Drawer.Description>
              </div>
            </header>

            <form
              onSubmit={(event) => void handleSubmit(event)}
              className="flex min-h-0 flex-1 flex-col"
              noValidate
            >
              <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-1">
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

                {showTabs ? (
                  <div
                    role="tablist"
                    aria-label="验证方式"
                    className="grid grid-cols-2 gap-1 rounded-card bg-subtle p-1"
                  >
                    <button
                      ref={phoneTabRef}
                      id={phoneTabId}
                      type="button"
                      role="tab"
                      aria-selected={effectiveProvider === 'phone'}
                      aria-controls={panelId}
                      tabIndex={effectiveProvider === 'phone' ? 0 : -1}
                      data-testid="auth-tab-phone"
                      onClick={() => switchProvider('phone')}
                      onKeyDown={handleTabKeyDown}
                      className={cx(
                        'focus-ring flex min-h-11 cursor-pointer items-center justify-center rounded-[9px] text-sm transition-colors duration-micro',
                        effectiveProvider === 'phone'
                          ? 'border border-line-strong bg-surface font-medium text-text'
                          : 'text-text-secondary hover:text-text',
                      )}
                    >
                      手机号
                    </button>
                    <button
                      ref={emailTabRef}
                      id={emailTabId}
                      type="button"
                      role="tab"
                      aria-selected={effectiveProvider === 'email'}
                      aria-controls={panelId}
                      tabIndex={effectiveProvider === 'email' ? 0 : -1}
                      data-testid="auth-tab-email"
                      onClick={() => switchProvider('email')}
                      onKeyDown={handleTabKeyDown}
                      className={cx(
                        'focus-ring flex min-h-11 cursor-pointer items-center justify-center rounded-[9px] text-sm transition-colors duration-micro',
                        effectiveProvider === 'email'
                          ? 'border border-line-strong bg-surface font-medium text-text'
                          : 'text-text-secondary hover:text-text',
                      )}
                    >
                      邮箱
                    </button>
                  </div>
                ) : null}

                <div
                  id={panelId}
                  role={showTabs ? 'tabpanel' : undefined}
                  aria-labelledby={showTabs ? (effectiveProvider === 'phone' ? phoneTabId : emailTabId) : undefined}
                  className="space-y-4"
                >
                {usesExistingIdentity ? (
                  <div className="rounded-card bg-surface px-4 py-3">
                    <p className="text-xs text-text-secondary">当前绑定{labelText}</p>
                    <p className="mt-0.5 text-base font-medium tnum">
                      {activeTarget?.mode === 'rebind' || activeTarget?.mode === 'unbind'
                        ? activeTarget.identity.maskedIdentifier
                        : ''}
                    </p>
                  </div>
                ) : (
                  <div>
                    <label htmlFor={identifierId} className="mb-1.5 block px-1 text-xs text-text-secondary">
                      {mode === 'rebind' ? `新${labelText}` : labelText}
                    </label>
                    <input
                      ref={identifierRef}
                      id={identifierId}
                      data-testid="auth-identifier-input"
                      type={effectiveProvider === 'phone' ? 'tel' : 'email'}
                      inputMode={effectiveProvider === 'phone' ? 'tel' : 'email'}
                      autoComplete={effectiveProvider === 'phone' ? 'tel' : 'email'}
                      spellCheck={false}
                      autoCapitalize="none"
                      placeholder={effectiveProvider === 'phone' ? '输入 11 位大陆手机号' : '输入常用邮箱地址'}
                      value={identifier}
                      onChange={(event) => {
                        const val = event.target.value
                        if (effectiveProvider === 'phone') setPhoneValue(val)
                        else setEmailValue(val)
                        if (identifierError) setIdentifierError(null)
                        if (conflictCanLogin) setConflictCanLogin(false)
                      }}
                      aria-invalid={identifierError ? true : undefined}
                      aria-describedby={identifierError ? identifierErrorId : undefined}
                      className={cx(
                        'focus-ring h-11 w-full rounded-card bg-subtle px-3 text-base outline-none transition-[box-shadow] duration-micro tnum',
                        identifierError && 'shadow-[inset_0_0_0_1.5px_var(--danger)] focus-visible:ring-danger!',
                      )}
                    />
                    {identifierError ? (
                      <div className="mt-1.5 px-1">
                        <p id={identifierErrorId} role="alert" className="text-xs text-danger text-pretty">
                          {identifierError}
                        </p>
                        {conflictCanLogin ? (
                          <button
                            type="button"
                            data-testid="auth-switch-to-login"
                            onClick={switchUpgradeToLogin}
                            className="focus-ring mt-1 inline-flex min-h-11 cursor-pointer items-center rounded-card px-2 -ml-2 text-xs font-medium text-text underline underline-offset-4"
                          >
                            切换到登录并合并本机数据
                          </button>
                        ) : null}
                      </div>
                    ) : smsSignName ? (
                      // 个人账号只能用阿里云系统赠送签名，短信抬头不是「引力切片」；发码前就告知，免得用户当成诈骗短信
                      <p data-testid="auth-sms-sign-hint" className="mt-1.5 px-1 text-xs text-text-secondary text-pretty">
                        验证码短信署名为「{smsSignName}」（短信服务商的通用签名），请认准。
                      </p>
                    ) : null}
                  </div>
                )}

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
                      className="mt-2 flex items-center justify-between gap-3 rounded-card border border-line bg-surface px-3 py-2"
                    >
                      <p className="min-w-0 text-xs text-text-secondary text-pretty">{deliveryNoticeText}</p>
                      {canSwitchToEmail ? (
                        <InlineButton
                          type="button"
                          variant="secondary"
                          data-testid="auth-switch-email"
                          onClick={() => {
                            switchProvider('email')
                            requestAnimationFrame(() => identifierRef.current?.focus())
                          }}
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
                      className="mt-2 flex items-center justify-between gap-3 rounded-card border border-line bg-surface px-3 py-2"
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

                {mode === 'upgrade' ? (
                  <div>
                    <div className="mb-1.5 flex items-baseline justify-between px-1">
                      <label htmlFor={nicknameId} className="text-xs text-text-secondary">
                        初始昵称（选填，首次设置不占改名次数）
                      </label>
                      <span
                        aria-hidden
                        className={cx('text-xs tnum', nicknameLen > NAME_MAX ? 'text-danger' : 'text-text-secondary')}
                      >
                        {nicknameLen}/{NAME_MAX}
                      </span>
                    </div>
                    <input
                      ref={nicknameRef}
                      id={nicknameId}
                      data-testid="auth-upgrade-nickname"
                      type="text"
                      autoComplete="off"
                      spellCheck={false}
                      placeholder={currentName ? `留空沿用「${currentName}」` : '1–20 字，不用真名'}
                      value={nickname}
                      onChange={(event) => {
                        setNickname(event.target.value)
                        if (nicknameError) setNicknameError(null)
                      }}
                      aria-invalid={nicknameError ? true : undefined}
                      aria-describedby={nicknameError ? nicknameErrorId : undefined}
                      className={cx(
                        'focus-ring h-11 w-full rounded-card bg-subtle px-3 text-base outline-none transition-[box-shadow] duration-micro',
                        nicknameError && 'shadow-[inset_0_0_0_1.5px_var(--danger)] focus-visible:ring-danger!',
                      )}
                    />
                    {nicknameError ? (
                      <p id={nicknameErrorId} role="alert" className="mt-1.5 px-1 text-xs text-danger text-pretty">
                        {nicknameError}
                      </p>
                    ) : null}
                  </div>
                ) : null}

                {activeTarget?.mode === 'login' && activeTarget.context === 'guest' ? (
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
                        mergeGuest
                          ? 'border-text bg-text text-bg'
                          : 'border-text-secondary bg-surface text-transparent group-hover:border-text',
                      )}
                    >
                      <Check size={14} strokeWidth={2.5} />
                    </span>
                    <span className="text-sm text-pretty">将当前设备上的信号、搭子与帖子合并到登录账号</span>
                  </label>
                ) : null}

                {activeTarget?.mode === 'login' && activeTarget.context === 'welcome' ? (
                  <div>
                    <label className="group relative flex min-h-11 cursor-pointer items-center gap-3 rounded-card bg-surface px-3 py-2.5 select-none">
                      <input
                        ref={ageCheckboxRef}
                        id={ageCheckboxId}
                        type="checkbox"
                        data-testid="auth-age-checkbox"
                        checked={ageConfirmed}
                        onChange={(event) => {
                          setAgeConfirmed(event.target.checked)
                          if (event.target.checked) setAgeError(null)
                        }}
                        aria-invalid={ageError ? true : undefined}
                        aria-describedby={ageError ? ageHintId : undefined}
                        className="peer absolute inset-0 m-0 size-full cursor-pointer appearance-none opacity-0"
                      />
                      <span
                        aria-hidden
                        className={cx(
                          'flex size-[22px] shrink-0 items-center justify-center rounded-full border-[1.5px]',
                          'transition-[background-color,border-color,transform] duration-micro ease-soft group-active:scale-[0.92]',
                          'peer-focus-visible:ring-2 peer-focus-visible:ring-focus-ring peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-surface',
                          ageConfirmed
                            ? 'border-text bg-text text-bg'
                            : ageError
                              ? 'border-danger bg-surface text-transparent'
                              : 'border-text-secondary bg-surface text-transparent group-hover:border-text',
                        )}
                      >
                        <Check size={14} strokeWidth={2.5} />
                      </span>
                      <span className="text-sm">我已年满 18 岁（注册新账号必选）</span>
                    </label>
                    {ageError ? (
                      <p id={ageHintId} role="alert" className="mt-1.5 px-1 text-xs text-danger">
                        {ageError}
                      </p>
                    ) : null}
                  </div>
                ) : null}

                {showInviteCode ? (
                  <div>
                    <label htmlFor={inviteCodeId} className="mb-1.5 block px-1 text-xs text-text-secondary">
                      {mode === 'upgrade' ? '内测邀请码（必填）' : '内测邀请码（新用户注册必填，老用户可留空）'}
                    </label>
                    <input
                      ref={inviteCodeRef}
                      id={inviteCodeId}
                      data-testid="auth-invite-code-input"
                      type="text"
                      autoComplete="off"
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
                        onClick={() => onOpenChange(false)}
                        data-testid="auth-banned-appeal-link"
                        className="ml-2 underline underline-offset-4 text-text"
                      >
                        去提交申诉
                      </Link>
                    ) : null}
                  </p>
                ) : null}

                {mode === 'login' ? (
                  <div className="flex justify-center">
                    <Button
                      type="button"
                      variant="text"
                      data-testid="auth-switch-password"
                      disabled={submitting}
                      onClick={() => switchLoginMethod('password')}
                      className="text-xs"
                    >
                      用引力号和密码登录
                    </Button>
                  </div>
                ) : null}
                </div>
              </div>

              <div className="mt-3 flex shrink-0 items-center justify-between gap-3 border-t border-line px-4 pt-3 pb-[calc(12px+env(safe-area-inset-bottom)+var(--site-badge-reserve))]">
                <Button variant="text" type="button" disabled={submitting} onClick={() => onOpenChange(false)}>
                  取消
                </Button>
                <Button
                  type="submit"
                  variant="primary"
                  data-testid="auth-submit-button"
                  disabled={submitting}
                  className="min-w-[120px] px-6"
                >
                  {submitLabel}
                </Button>
              </div>
            </form>
            </>
          )}
        </Drawer.Content>
      </Drawer.Portal>
    </SheetRoot>
  )
}
