import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Check, ChevronLeft } from 'lucide-react'
import { clsx as cx } from 'clsx'
import { toast } from 'sonner'
import {
  fetchPublicConfig,
  peekPublicConfig,
  type ActiveAuthProvider,
  type AuthenticateResult,
  type PublicRuntimeConfig,
  type SliceKey,
} from '@/data'
import { useDataMode } from '@/app/dataMode'
import { LoginCodeForm } from '@/app/login/LoginCodeForm'
import { PasswordLogin, type AuthSubModalConfig } from '@/app/me/PasswordLogin'
import { BrandLockup } from '@/components/BrandMark'
import { Button } from '@/components/Button'
import { SliceIcon } from '@/components/SliceIcon'
import { SLICES } from '@/components/slices'

type LoginStep = 'entry' | 'phone' | 'email' | 'password'

/** 电脑左栏静态聚合示例（纯演示文案，绝不包含任何真实用户或精确坐标，V1.4-UX-ITERATION §5 F3） */
const DEMO_SLICE_EXAMPLES: readonly { slice: SliceKey; title: string; meta: string }[] = [
  { slice: 'coffee', title: '找家安静咖啡馆写半小时代码', meta: '2km 内 · 约 50 分钟 · 缺 1 人' },
  { slice: 'fresh-air', title: '江边吹风散步一圈，走完就散', meta: '1km 内 · 约 35 分钟 · 缺 1 人' },
  { slice: 'badminton', title: '双打三缺一，中等节奏开心出汗', meta: '同城 · 约 1 小时 · 缺 1 人' },
]

export interface LoginPageProps {
  /** welcome：未进入的新访客 / 退出登录 / 账号注销后；guest：已以游客进入后从站内触发登录 */
  context: 'welcome' | 'guest'
  visitorId?: string | null
  /** 退出登录 / 身份失效 / 注销完成等系统说明 */
  notice?: string | null
  /** 站内游客写拦截传入的场景提示（如「登录后就能给帖子同感。」） */
  descriptionHint?: string
  /** 管理员选定的预留靓号（可选） */
  reservedSliceId?: string | null
  onClearReservedSliceId?: () => void
  /** 本轮（V1.4-4）游客入口降为页底次级文字链「先逛逛」（V1.4-5 删除） */
  onGuestEnter?: () => void
  enteringGuest?: boolean
  /** guest 场景点返回取消登录，回跳原页 */
  onCancel?: () => void
  onAuthenticated: (result: AuthenticateResult) => Promise<void> | void
}

/**
 * V1.4-4 `/login` 全屏登录页（方案 A · 轨道刻度，DESIGN §20 / V1.4-UX-ITERATION §5 F3）：
 * - 手机（<1024px）：全屏单列，上半屏 1px 轨道标尺 + BrandLockup + 宣言 + 7 切片横带，下半屏沉底操作栈；
 *   点入「手机号 / 邮箱 / 密码登录」切入全屏步进表单（正常文档流、无 fixed 底部栏，告别键盘跳动）。
 * - 电脑（≥1024px）：55% : 45% 全屏左右分栏，左侧 `--bg` 暖灰底 + 轨道几何标尺 + 静态「示例」切片卡 + 隐私底线，
 *   右侧 `--surface` 无框居中登录区，步进表单在右栏原地平滑切换。
 * - 零闪帧：api 模式首次读 `/api/config/public` 前展示等高骨架占位，避免仅邮箱时闪现手机号按钮。
 */
export function LoginPage({
  context,
  visitorId = null,
  notice = null,
  descriptionHint,
  reservedSliceId = null,
  onClearReservedSliceId,
  onGuestEnter,
  enteringGuest = false,
  onCancel,
  onAuthenticated,
}: LoginPageProps) {
  const dataMode = useDataMode()
  const [publicConfig, setPublicConfig] = useState<PublicRuntimeConfig | null>(() => peekPublicConfig(dataMode))
  const [step, setStep] = useState<LoginStep>('entry')
  const [ageConfirmed, setAgeConfirmed] = useState(false)
  const [showAgeHint, setShowAgeHint] = useState(false)
  const [subModal, setSubModal] = useState<AuthSubModalConfig | null>(null)

  const ageCheckboxRef = useRef<HTMLInputElement>(null)
  const noticeRef = useRef<HTMLParagraphElement>(null)
  const ageCheckboxId = useId()
  const ageHintId = useId()

  useEffect(() => {
    toast.dismiss()
    let alive = true
    void fetchPublicConfig(dataMode).then((cfg) => {
      if (!alive) return
      setPublicConfig(cfg)
    })
    return () => {
      alive = false
    }
  }, [dataMode])

  useEffect(() => {
    if (notice) noticeRef.current?.focus({ preventScroll: true })
  }, [notice])

  // 公开配置若仅开邮箱且当前停在 phone，则自动切到 email
  const effectiveStep: LoginStep =
    step === 'phone' && publicConfig && !publicConfig.authProviders.includes('phone') ? 'email' : step

  // 密码登录 / 找回密码子视图自动聚焦首个字段：仅当焦点未落在当前表单内控件时聚焦，绝不抢走用户已点中的输入框（同 code-v1.4-2 M-3）
  const stepPanelRef = useRef<HTMLDivElement>(null)
  const focusKey = subModal?.focusKey ?? ''
  const initialFocusRef = subModal?.initialFocusRef
  useEffect(() => {
    if (effectiveStep !== 'password' || !initialFocusRef) return
    const timer = window.setTimeout(() => {
      const active = document.activeElement
      if (active && active !== document.body && stepPanelRef.current?.contains(active)) return
      initialFocusRef.current?.focus({ preventScroll: true })
    }, 180)
    return () => window.clearTimeout(timer)
  }, [effectiveStep, focusKey, initialFocusRef])

  const emailOnly = publicConfig ? !publicConfig.authProviders.includes('phone') : true
  const configReady = publicConfig !== null

  const handleModalConfig = useCallback((cfg: AuthSubModalConfig) => {
    setSubModal(cfg)
  }, [])

  function handleGuestClick() {
    if (enteringGuest || !onGuestEnter) return
    if (!ageConfirmed) {
      setShowAgeHint(true)
      ageCheckboxRef.current?.focus()
      return
    }
    onGuestEnter()
  }

  function handleStepBack() {
    if (effectiveStep === 'password' && subModal?.onBackStep && subModal.onBackStep()) {
      return
    }
    setSubModal(null)
    setStep('entry')
  }

  function enterCodeStep(nextProvider: ActiveAuthProvider) {
    setSubModal(null)
    setStep(nextProvider)
  }

  const stepTitle =
    effectiveStep === 'password'
      ? (subModal?.title ?? '引力号密码登录')
      : effectiveStep === 'email'
        ? '邮箱登录 / 注册'
        : '手机号登录 / 注册'

  const stepDescription =
    effectiveStep === 'password'
      ? (subModal?.description ?? '输入引力号和登录密码直接登录。登录后会在通知里留一条安全提醒。')
      : effectiveStep === 'email'
        ? '未注册的邮箱验证通过后将自动创建账号，并分配唯一不可改引力号。'
        : '未注册的手机号验证通过后将自动创建账号，并分配唯一不可改引力号。'

  const backLabel =
    effectiveStep === 'password' && subModal?.cancelAsBack ? (subModal.cancelLabel ?? '返回') : '返回'
  const backTestId =
    effectiveStep === 'password' && subModal?.cancelTestId ? subModal.cancelTestId : 'login-step-back'

  return (
    <main
      id="main-content"
      data-testid="login-page"
      data-context={context}
      data-step={effectiveStep}
      className="min-h-dvh w-full bg-bg text-text lg:grid lg:grid-cols-[55%_45%]"
    >
      {/* 电脑端左栏（≥1024px）：轨道刻度 + 品牌叙事 + 静态示例切片卡（零真实坐标/真实用户） */}
      <section
        aria-label="引力切片简介"
        className="relative hidden flex-col justify-between overflow-hidden border-r border-line bg-bg p-10 lg:flex xl:p-14"
      >
        <OrbitalBackdropDesktop />

        <div className="relative z-10">
          <BrandLockup size="lg" />
          <p className="mt-8 max-w-[380px] text-xl font-semibold tracking-[-0.015em] text-balance">
            选一件此刻想做的事，
            <br />
            附近刚好有人同行。
          </p>
          <p className="mt-3 max-w-[400px] text-sm text-text-secondary text-pretty">
            发出一条带有效期的同城信号，同频的人举手回应后进入临时房间约定碰面。
          </p>
        </div>

        <div className="relative z-10 my-8 max-w-[460px]">
          <div className="mb-2 flex items-center justify-between px-1">
            <span className="text-xs text-text-secondary">附近此刻切片示例</span>
            <span className="rounded-full bg-subtle px-2.5 py-0.5 text-xs text-text-secondary">
              仅展示大概距离
            </span>
          </div>
          <ul
            aria-label="切片信号示例"
            className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface"
          >
            {DEMO_SLICE_EXAMPLES.map((item) => (
              <li key={item.slice} className="flex items-center justify-between gap-3 px-4 py-3">
                <div className="flex min-w-0 items-center gap-3">
                  <span
                    aria-hidden
                    className="flex size-8 shrink-0 items-center justify-center rounded-full bg-subtle"
                  >
                    <SliceIcon slice={item.slice} size={16} />
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-text">{item.title}</p>
                    <p className="text-xs text-text-secondary tnum">{item.meta}</p>
                  </div>
                </div>
                <span className="shrink-0 rounded-full bg-subtle px-2 py-0.5 text-xs text-text-secondary">
                  示例
                </span>
              </li>
            ))}
          </ul>
        </div>

        <div className="relative z-10 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line pt-4 text-xs text-text-secondary">
          <span>信号到期自动消失</span>
          <span aria-hidden>·</span>
          <span>绝不暴露精确坐标</span>
          <span aria-hidden>·</span>
          <span>不做颜值打分与左滑</span>
        </div>
      </section>

      {/* 右栏（≥1024px 为 --surface 无框居中区；<1024px 为全屏单列主画布） */}
      <div className="relative flex min-h-dvh flex-col overflow-x-clip bg-bg lg:min-h-0 lg:items-center lg:justify-center lg:bg-surface lg:p-10 xl:p-14">
        {effectiveStep === 'entry' ? (
          <>
            {/* 手机端顶部极细轨道标尺（仅入口态） */}
            <OrbitalBackdropMobile />

            <div className="fade-in relative z-10 mx-auto flex w-full max-w-[440px] flex-1 flex-col px-5 pt-6 pb-[calc(env(safe-area-inset-bottom)+var(--site-badge-reserve)+24px)] lg:max-w-[360px] lg:flex-none lg:px-0 lg:py-0">
              {/* guest 场景返回按钮（取消登录回跳原页） */}
              {context === 'guest' && onCancel ? (
                <div className="mb-3 -ml-2 flex items-center">
                  <button
                    type="button"
                    data-testid="login-back-button"
                    onClick={onCancel}
                    className="focus-ring inline-flex min-h-11 cursor-pointer items-center gap-1 rounded-card px-2 text-sm text-text-secondary transition-[color,transform] duration-press ease-soft hover:text-text active:scale-[0.97]"
                  >
                    <ChevronLeft size={18} strokeWidth={1.5} aria-hidden />
                    <span>返回</span>
                  </button>
                </div>
              ) : null}

              {/* 手机端上半屏品牌区（<1024px 显示；≥1024px 由左栏承接） */}
              <header className="pt-3 lg:hidden">
                <BrandLockup size="lg" />
                <p className="mt-6 max-w-[300px] text-lg font-semibold text-balance">
                  选一件此刻想做的事，附近刚好有人同行。
                </p>
                <p className="mt-2 text-sm text-text-secondary text-pretty">
                  限时同城信号 · 仅显大概距离 · 不暴露精确坐标
                </p>

                <ul aria-label="七种同城切片" className="mt-6 flex flex-wrap gap-2">
                  {SLICES.map((slice) => (
                    <li
                      key={slice.key}
                      className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-1.5 text-xs text-text"
                    >
                      <SliceIcon slice={slice.key} size={16} />
                      <span>{slice.name}</span>
                    </li>
                  ))}
                </ul>
              </header>

              {/* 电脑端右栏标题区（≥1024px 显示） */}
              <div className="mb-7 hidden lg:block">
                <h2 className="text-lg font-semibold">
                  {context === 'guest' ? '登录或升级正式账号' : '登录或注册'}
                </h2>
                <p className="mt-1.5 text-sm text-text-secondary text-pretty">
                  未注册账号验证后自动创建，并分配唯一<span className="whitespace-nowrap">引力号。</span>
                </p>
              </div>

              {/* 行动区（手机沉底，电脑自然居中） */}
              <div className="mt-auto border-t border-line pt-6 lg:mt-0 lg:border-t-0 lg:pt-0">
                {notice ? (
                  <p
                    ref={noticeRef}
                    tabIndex={-1}
                    role="alert"
                    data-testid="welcome-notice"
                    className="mb-4 rounded-card border border-line bg-surface px-4 py-3 text-xs text-text-secondary text-pretty outline-none lg:bg-bg"
                  >
                    {notice}
                  </p>
                ) : null}

                {descriptionHint ? (
                  <p
                    data-testid="login-hint"
                    className="mb-4 rounded-card border border-line bg-surface px-4 py-3 text-xs text-text-secondary text-pretty lg:bg-bg"
                  >
                    {descriptionHint}
                  </p>
                ) : null}

                <div className="space-y-3">
                  {!configReady ? (
                    /* 公开配置未落定前渲染等高骨架占位，避免仅邮箱模式闪现手机号按钮（reports/test-v1.3-6b.md） */
                    <div aria-busy="true" aria-label="正在加载登录方式" className="space-y-3">
                      <div className="h-11 w-full rounded-card bg-subtle" />
                      <div className="h-11 w-full rounded-card bg-subtle" />
                    </div>
                  ) : emailOnly ? (
                    <Button
                      type="button"
                      variant="primary"
                      data-testid="login-entry-email"
                      className="w-full"
                      onClick={() => enterCodeStep('email')}
                    >
                      邮箱登录 / 注册
                    </Button>
                  ) : (
                    <>
                      <Button
                        type="button"
                        variant="primary"
                        data-testid="login-entry-phone"
                        className="w-full"
                        onClick={() => enterCodeStep('phone')}
                      >
                        手机号登录 / 注册
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        data-testid="login-entry-email"
                        className="w-full"
                        onClick={() => enterCodeStep('email')}
                      >
                        邮箱登录 / 注册
                      </Button>
                    </>
                  )}

                  <div className="flex justify-center pt-0.5">
                    <Button
                      type="button"
                      variant="text"
                      data-testid="login-entry-password"
                      onClick={() => {
                        setSubModal(null)
                        setStep('password')
                      }}
                    >
                      密码登录
                    </Button>
                  </div>
                </div>

                {/* 协议与年满 18 岁勾选（welcome 场景）：统一 22px 勾选圆 + 44px 热区 + 精确悬挂缩进（design-v1.4-4 M-1/M-2/L-2） */}
                {context === 'welcome' ? (
                  <div className="mt-4">
                    <div className="flex items-start gap-2.5 text-xs text-text-secondary">
                      <label className="group relative -my-[11px] -ml-[11px] -mr-[11px] inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-card select-none">
                        <input
                          ref={ageCheckboxRef}
                          id={ageCheckboxId}
                          name="age-confirmed"
                          type="checkbox"
                          aria-label="我已年满 18 岁"
                          checked={ageConfirmed}
                          onChange={(event) => {
                            setAgeConfirmed(event.target.checked)
                            if (event.target.checked) setShowAgeHint(false)
                          }}
                          aria-invalid={showAgeHint || undefined}
                          aria-describedby={showAgeHint ? ageHintId : undefined}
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
                              : showAgeHint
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
                          data-testid="welcome-terms-link"
                          className="focus-ring rounded-sm whitespace-nowrap text-text underline underline-offset-4 hover:opacity-80"
                        >
                          用户服务协议
                        </Link>
                        {' 与 '}
                        <Link
                          to="/legal/privacy"
                          data-testid="welcome-privacy-link"
                          className="focus-ring rounded-sm whitespace-nowrap text-text underline underline-offset-4 hover:opacity-80"
                        >
                          隐私政策
                        </Link>
                      </span>
                    </div>
                    {showAgeHint ? (
                      <p id={ageHintId} role="alert" className="fade-in mt-1.5 pl-[32px] text-xs text-danger">
                        年满 18 岁才能使用，请先勾选
                      </p>
                    ) : null}
                  </div>
                ) : null}

                {/* 页底次级文字链：本轮游客入口降为「先逛逛」（V1.4-5 删除） */}
                <footer className="mt-2 flex flex-wrap items-center justify-center gap-x-3 text-xs text-text-secondary">
                  {context === 'welcome' && onGuestEnter ? (
                    <>
                      <button
                        type="button"
                        data-testid="login-guest-enter"
                        aria-busy={enteringGuest || undefined}
                        onClick={handleGuestClick}
                        className="focus-ring inline-flex min-h-11 cursor-pointer items-center rounded-card px-2 text-xs text-text-secondary transition-colors duration-micro hover:text-text"
                      >
                        {enteringGuest ? '正在进入…' : '先逛逛'}
                      </button>
                      <span aria-hidden>·</span>
                    </>
                  ) : (
                    <>
                      <Link
                        to="/legal/terms"
                        data-testid="welcome-terms-link"
                        className="focus-ring inline-flex min-h-11 items-center rounded-card px-1 underline underline-offset-4 hover:text-text"
                      >
                        用户服务协议
                      </Link>
                      <span aria-hidden>·</span>
                      <Link
                        to="/legal/privacy"
                        data-testid="welcome-privacy-link"
                        className="focus-ring inline-flex min-h-11 items-center rounded-card px-1 underline underline-offset-4 hover:text-text"
                      >
                        隐私政策
                      </Link>
                      <span aria-hidden>·</span>
                    </>
                  )}
                  <Link
                    to="/appeal"
                    data-testid="welcome-appeal-link"
                    className="focus-ring inline-flex min-h-11 items-center rounded-card px-2 underline underline-offset-4 hover:text-text"
                  >
                    账号申诉
                  </Link>
                </footer>
              </div>
            </div>
          </>
        ) : (
          /* 步进表单态（手机号 / 邮箱 / 引力号密码 / 找回密码）：正常文档流，键盘弹起零抖动 */
          <div
            ref={stepPanelRef}
            className="fade-in mx-auto flex w-full max-w-[440px] flex-1 flex-col px-5 pt-4 pb-[calc(env(safe-area-inset-bottom)+var(--site-badge-reserve)+32px)] lg:max-w-[360px] lg:flex-none lg:px-0 lg:py-0"
          >
            <div className="mb-4 -mx-2 flex min-h-11 items-center justify-between gap-2">
              <button
                type="button"
                data-testid={backTestId}
                onClick={handleStepBack}
                className="focus-ring inline-flex min-h-11 cursor-pointer items-center gap-1 rounded-card px-2 text-sm text-text transition-[color,transform] duration-press ease-soft active:scale-[0.97]"
              >
                <ChevronLeft size={18} strokeWidth={1.5} aria-hidden />
                <span>{backLabel}</span>
              </button>

              {effectiveStep !== 'password' && !emailOnly ? (
                <button
                  type="button"
                  data-testid="login-switch-provider"
                  onClick={() => enterCodeStep(effectiveStep === 'phone' ? 'email' : 'phone')}
                  className="focus-ring inline-flex min-h-11 cursor-pointer items-center rounded-card px-2 text-xs text-text-secondary transition-colors duration-micro hover:text-text"
                >
                  {effectiveStep === 'phone' ? '改用邮箱' : '改用手机号'}
                </button>
              ) : null}
            </div>

            <div className="mb-5">
              {/* 手机端无左栏 BrandLockup h1，此处作本步主标题；电脑端左栏已有 h1，此处为 h2 */}
              <h1 className="text-lg font-semibold lg:hidden">{stepTitle}</h1>
              <h2 className="hidden text-lg font-semibold lg:block">{stepTitle}</h2>
              <p className="mt-1 text-xs text-text-secondary text-pretty">{stepDescription}</p>
            </div>

            {effectiveStep === 'password' ? (
              <div className="space-y-4">
                <PasswordLogin
                  context={context}
                  visitorId={visitorId}
                  emailOnly={emailOnly}
                  onAuthenticated={onAuthenticated}
                  onClose={() => undefined}
                  onSwitchToCode={() => enterCodeStep(emailOnly ? 'email' : 'phone')}
                  onModalConfig={handleModalConfig}
                />
                {subModal ? (
                  <div className="pt-1">
                    <Button
                      type="submit"
                      form={subModal.primaryAction.formId}
                      variant="primary"
                      data-testid={subModal.primaryAction.testId}
                      disabled={subModal.primaryAction.disabled}
                      aria-busy={subModal.primaryAction.busy || undefined}
                      className="w-full"
                    >
                      {subModal.primaryAction.label}
                    </Button>
                  </div>
                ) : null}
              </div>
            ) : publicConfig ? (
              <LoginCodeForm
                key={effectiveStep}
                context={context}
                provider={effectiveStep}
                publicConfig={publicConfig}
                visitorId={visitorId}
                ageConfirmed={ageConfirmed}
                onAgeConfirmedChange={(next) => {
                  setAgeConfirmed(next)
                  if (next) setShowAgeHint(false)
                }}
                reservedSliceId={reservedSliceId}
                onClearReservedSliceId={onClearReservedSliceId}
                onSwitchProvider={emailOnly ? undefined : enterCodeStep}
                onAuthenticated={onAuthenticated}
              />
            ) : (
              <div aria-busy="true" aria-label="正在加载登录表单" className="space-y-4">
                <div className="h-11 w-full rounded-card bg-subtle" />
                <div className="h-11 w-full rounded-card bg-subtle" />
                <div className="h-11 w-full rounded-card bg-subtle" />
              </div>
            )}
          </div>
        )}
      </div>
    </main>
  )
}

/** 方案 A · 轨道刻度：电脑端左栏 1px 极细几何轨道标尺（仅使用设计令牌，零渐变） */
function OrbitalBackdropDesktop() {
  return (
    <svg
      viewBox="0 0 560 560"
      aria-hidden
      focusable="false"
      className="pointer-events-none absolute -top-24 -right-28 size-[480px] select-none"
    >
      <circle cx="280" cy="280" r="240" fill="none" stroke="var(--line)" strokeWidth="1" strokeDasharray="3 6" />
      <path d="M 450 235 A 176 176 0 1 1 325 110" fill="none" stroke="var(--line-strong)" strokeWidth="1.2" />
      <circle cx="280" cy="280" r="108" fill="none" stroke="var(--line)" strokeWidth="1" />
      <circle cx="404" cy="156" r="5" fill="var(--accent)" />
      <circle cx="280" cy="280" r="3" fill="var(--text)" opacity="0.28" />
    </svg>
  )
}

/** 方案 A · 轨道刻度：手机端上半屏 1px 极细开口轨道线（不另加孤立橙点，避免与品牌卫星点重复或误读为红点，design-v1.4-4 M-3） */
function OrbitalBackdropMobile() {
  return (
    <svg
      viewBox="0 0 375 300"
      aria-hidden
      focusable="false"
      className="pointer-events-none absolute top-0 left-0 w-full select-none lg:hidden"
    >
      <path d="M 335 120 A 135 135 0 1 1 230 15" fill="none" stroke="var(--line)" strokeWidth="1.2" />
    </svg>
  )
}
