import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Check, ChevronLeft } from 'lucide-react'
import { clsx as cx } from 'clsx'
import { toast } from 'sonner'
import {
  DataError,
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
import type { LegacyGuestInfo } from '@/app/shell/identity'
import { BrandLockup } from '@/components/BrandMark'
import { Button } from '@/components/Button'
import { DemoBadge } from '@/components/DemoBadge'
import { SliceIcon } from '@/components/SliceIcon'
import { SLICES } from '@/components/slices'

/** V1.4-5 D3 编译期开关：仅 local 构建暴露「本机演示账号」一键登录，api 构建经 Tree-Shake 彻底剔除 */
const IS_LOCAL_BUILD = import.meta.env.VITE_DATA_MODE !== 'api'

type LoginStep = 'entry' | 'phone' | 'email' | 'password'

/** 电脑左栏静态聚合示例（纯演示文案，绝不包含任何真实用户或精确坐标，V1.4-UX-ITERATION §5 F3） */
const DEMO_SLICE_EXAMPLES: readonly { slice: SliceKey; title: string; meta: string }[] = [
  { slice: 'coffee', title: '找家安静咖啡馆写半小时代码', meta: '2km 内 · 约 50 分钟 · 缺 1 人' },
  { slice: 'fresh-air', title: '江边吹风散步一圈，走完就散', meta: '1km 内 · 约 35 分钟 · 缺 1 人' },
  { slice: 'badminton', title: '双打三缺一，中等节奏开心出汗', meta: '同城 · 约 1 小时 · 缺 1 人' },
]

export interface LoginPageProps {
  /** V1.4-5 D2：本设备检测到存量未转正游客会话时传入，展示并入提示并在登录/注册时透传 */
  legacyGuest?: LegacyGuestInfo | null
  /** V1.4-6a（收口 code-v1.4-5 M-3）：存量游客会话在停留在登录页期间失效时清除陈旧游客态 */
  onLegacyGuestExpired?: () => void
  /** 退出登录 / 身份失效 / 注销完成等系统说明 */
  notice?: string | null
  /** 场景引导提示（如从受限动作或分享落地进入时的说明） */
  descriptionHint?: string
  /** 管理员选定的预留靓号（可选） */
  reservedSliceId?: string | null
  onClearReservedSliceId?: () => void
  onAuthenticated: (result: AuthenticateResult) => Promise<void> | void
}

/**
 * V1.4-4 / V1.4-5 `/login` 全屏登录页（方案 A · 轨道刻度，DESIGN §20 / V1.4-UX-ITERATION §5 F2–F3）：
 * - 手机（<1024px）：全屏单列，上半屏 1px 轨道标尺 + BrandLockup + 宣言 + 7 切片横带，下半屏沉底操作栈；
 *   点入「手机号 / 邮箱 / 密码登录」切入全屏步进表单（正常文档流、无 fixed 底部栏，告别键盘跳动）。
 * - 电脑（≥1024px）：55% : 45% 全屏左右分栏，左侧 `--bg` 暖灰底 + 轨道几何标尺 + 静态「示例」切片卡 + 隐私底线，
 *   右侧 `--surface` 无框居中登录区，步进表单在右栏原地平滑切换。
 * - V1.4-5 取消游客：彻底移除「先逛逛」；支持 D2 存量游客并入提示与 D3 仅 local 构建一键演示账号登录。
 * - 零闪帧：api 模式首次读 `/api/config/public` 前展示等高骨架占位，避免仅邮箱时闪现手机号按钮。
 */
export function LoginPage({
  legacyGuest = null,
  onLegacyGuestExpired,
  notice = null,
  descriptionHint,
  reservedSliceId = null,
  onClearReservedSliceId,
  onAuthenticated,
}: LoginPageProps) {
  const dataMode = useDataMode()
  const [publicConfig, setPublicConfig] = useState<PublicRuntimeConfig | null>(() => peekPublicConfig(dataMode))
  const [step, setStep] = useState<LoginStep>('entry')
  const [ageConfirmed, setAgeConfirmed] = useState(false)
  const [showAgeHint, setShowAgeHint] = useState(false)
  const [demoLoading, setDemoLoading] = useState(false)
  const [demoError, setDemoError] = useState<string | null>(null)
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

  async function handleLocalDemoLogin() {
    if (!IS_LOCAL_BUILD || dataMode !== 'local' || demoLoading) return
    setDemoError(null)
    if (!ageConfirmed) {
      setShowAgeHint(true)
      ageCheckboxRef.current?.focus()
      return
    }
    setDemoLoading(true)
    try {
      const { loginLocalDemoAccount } = await import('@/app/login/localDemoLogin')
      const result = await loginLocalDemoAccount({
        guestVisitorId: legacyGuest?.id ?? null,
        mergeGuestData: true,
      })
      await onAuthenticated(result)
    } catch (error) {
      setDemoError(error instanceof DataError ? error.reason : '本机演示登录未成功，请重试')
    } finally {
      setDemoLoading(false)
    }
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
      data-context="welcome"
      data-step={effectiveStep}
      className="min-h-dvh w-full bg-bg text-text lg:grid lg:grid-cols-[55%_45%]"
    >
      {/* 电脑端左栏（≥1024px）：居中饱满的轨道刻度 + 品牌叙事 + 静态示例切片卡（零真实坐标/真实用户） */}
      <section
        aria-label="引力切片简介"
        className="relative hidden overflow-hidden border-r border-line bg-bg px-10 py-12 lg:flex lg:items-center lg:justify-center xl:px-16 xl:py-14"
      >
        <OrbitalBackdropDesktop />

        <div className="relative z-10 mx-auto flex h-full max-h-[760px] w-full max-w-[540px] flex-col justify-between">
          <div>
            <BrandLockup size="lg" />
            <p className="mt-8 max-w-[460px] text-2xl font-semibold leading-snug tracking-[-0.02em] text-balance xl:text-[28px]">
              选一件此刻想做的事，
              <br />
              附近刚好有人同行。
            </p>
            <p className="mt-3 max-w-[460px] text-sm leading-relaxed text-text-secondary text-pretty">
              发出一条带有效期的同城信号，同频的人举手回应后进入临时房间约定碰面。
            </p>

            {/* 7 切片主题色胶囊：呼应引力切片七种真实同城场景 */}
            <ul aria-label="七种同城切片" className="mt-6 flex flex-wrap gap-2">
              {SLICES.map((slice) => (
                <li
                  key={slice.key}
                  className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface/90 px-3 py-1 text-xs text-text"
                >
                  <SliceIcon slice={slice.key} size={16} />
                  <span>{slice.name}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="my-8 w-full">
            <div className="mb-2.5 flex items-center justify-between px-1">
              <span className="text-xs font-medium text-text-secondary">附近此刻切片示例</span>
              <span className="rounded-full bg-subtle px-2.5 py-0.5 text-xs text-text-secondary">
                仅展示大概距离
              </span>
            </div>
            <ul
              aria-label="切片信号示例"
              className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface"
            >
              {DEMO_SLICE_EXAMPLES.map((item) => {
                const sliceColor = SLICES.find((s) => s.key === item.slice)?.color ?? 'var(--accent)'
                return (
                  <li key={item.slice} className="flex items-center justify-between gap-3 px-4 py-3.5">
                    <div className="flex min-w-0 items-center gap-3">
                      <span
                        aria-hidden
                        className="flex size-9 shrink-0 items-center justify-center rounded-full"
                        style={{ backgroundColor: `color-mix(in srgb, ${sliceColor} 14%, var(--surface))` }}
                      >
                        <SliceIcon slice={item.slice} size={18} />
                      </span>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-text">{item.title}</p>
                        <p className="mt-0.5 text-xs text-text-secondary tnum">{item.meta}</p>
                      </div>
                    </div>
                    <span className="shrink-0 rounded-full bg-subtle px-2 py-0.5 text-xs text-text-secondary">
                      示例
                    </span>
                  </li>
                )
              })}
            </ul>
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line pt-4 text-xs text-text-secondary">
            <span>信号到期自动消失</span>
            <span aria-hidden>·</span>
            <span>绝不暴露精确坐标</span>
            <span aria-hidden>·</span>
            <span>不做颜值打分与左滑</span>
          </div>
        </div>
      </section>

      {/* 右栏（≥1024px 为带引力切片七色光谱与轨道氛围的居中区；<1024px 为全屏单列主画布） */}
      <div className="relative flex min-h-dvh flex-col overflow-hidden bg-bg lg:min-h-0 lg:items-center lg:justify-center lg:bg-surface lg:p-10 xl:p-14">
        <OrbitalBackdropRightDesktop />
        {effectiveStep === 'entry' ? (
          <>
            {/* 手机端顶部极细轨道标尺（仅入口态） */}
            <OrbitalBackdropMobile />

            <div className="fade-in relative z-10 mx-auto flex w-full max-w-[440px] flex-1 flex-col px-5 pt-6 pb-[calc(env(safe-area-inset-bottom)+var(--site-badge-reserve)+24px)] lg:max-w-[408px] lg:flex-none lg:rounded-[20px] lg:border lg:border-line/80 lg:bg-surface/92 lg:p-8 lg:backdrop-blur-sm">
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

              {/* 电脑端右栏标题区（≥1024px 显示）：顶部七切片色彩点阵呼应品牌色系 */}
              <div className="mb-7 hidden lg:block">
                <div aria-hidden className="mb-4 flex items-center gap-1.5">
                  {SLICES.map((slice) => (
                    <span
                      key={slice.key}
                      className="size-2 rounded-full"
                      style={{ backgroundColor: slice.color }}
                    />
                  ))}
                </div>
                <h2 className="text-xl font-semibold tracking-[-0.015em]">登录或注册</h2>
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

                {legacyGuest ? (
                  <p
                    data-testid="login-legacy-guest-banner"
                    className="mb-4 rounded-card border border-line-strong bg-surface px-4 py-3 text-xs text-text-secondary text-pretty lg:bg-bg"
                  >
                    检测到本设备曾以游客「<span className="font-medium text-text">{legacyGuest.name}</span>
                    」使用。登录或注册正式账号时可选择一并并入历史数据（未并入的游客数据将在 30 天后自动清理）。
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

                  {IS_LOCAL_BUILD && dataMode === 'local' ? (
                    <div className="pt-1">
                      <button
                        type="button"
                        data-testid="login-demo-account"
                        disabled={demoLoading}
                        aria-busy={demoLoading || undefined}
                        onClick={() => void handleLocalDemoLogin()}
                        className="focus-ring flex min-h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-card border border-dashed border-line-strong bg-surface/80 px-4 text-sm text-text transition-[background-color,border-color,transform] duration-press ease-soft hover:border-text/40 hover:bg-subtle active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60 lg:bg-bg"
                      >
                        <DemoBadge />
                        <span>{demoLoading ? '正在进入本机演示账号…' : '本机演示账号一键登录'}</span>
                      </button>
                      {demoError ? (
                        <p role="alert" className="mt-1.5 px-1 text-xs text-danger">
                          {demoError}
                        </p>
                      ) : null}
                    </div>
                  ) : null}
                </div>

                {/* 协议与年满 18 岁勾选：单 label 关联 + 完整无障碍名（design-v1.4-5 L-3） */}
                <div className="mt-4">
                  <div className="flex items-start gap-2.5 text-xs text-text-secondary">
                    <span className="group relative -my-[11px] -ml-[11px] -mr-[11px] inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-card select-none">
                      <input
                        ref={ageCheckboxRef}
                        id={ageCheckboxId}
                        name="age-confirmed"
                        type="checkbox"
                        aria-label="我已年满 18 岁，阅读并同意用户服务协议与隐私政策"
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
                    </span>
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

                {/* 页底次级文字链：V1.4-5 已移除「先逛逛」，保留账号申诉入口 */}
                <footer className="mt-2 flex flex-wrap items-center justify-center gap-x-3 text-xs text-text-secondary">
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
            className="fade-in relative z-10 mx-auto flex w-full max-w-[440px] flex-1 flex-col px-5 pt-4 pb-[calc(env(safe-area-inset-bottom)+var(--site-badge-reserve)+32px)] lg:max-w-[408px] lg:flex-none lg:rounded-[20px] lg:border lg:border-line/80 lg:bg-surface/92 lg:p-8 lg:backdrop-blur-sm"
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
                  context="welcome"
                  visitorId={legacyGuest?.id ?? null}
                  legacyGuest={legacyGuest}
                  onLegacyGuestExpired={onLegacyGuestExpired}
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
                context="welcome"
                provider={effectiveStep}
                publicConfig={publicConfig}
                visitorId={legacyGuest?.id ?? null}
                legacyGuest={legacyGuest}
                onLegacyGuestExpired={onLegacyGuestExpired}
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

/** 方案 A · 轨道刻度：电脑端左栏 1px 极细几何轨道标尺与微弱切片色星点 */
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
      <circle cx="176" cy="240" r="3.5" fill="var(--slice-fresh-air)" opacity="0.65" />
      <circle cx="348" cy="434" r="3.5" fill="var(--slice-badminton)" opacity="0.6" />
      <circle cx="280" cy="280" r="3" fill="var(--text)" opacity="0.28" />
    </svg>
  )
}

/** 电脑端右栏引力切片主题氛围：顶部七切片极细光谱条 + 柔和双色轨道光晕 + 右下角几何轨道弧 */
function OrbitalBackdropRightDesktop() {
  return (
    <>
      <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 hidden h-[3px] lg:flex">
        {SLICES.map((slice) => (
          <span
            key={slice.key}
            className="flex-1 opacity-80"
            style={{ backgroundColor: slice.color }}
          />
        ))}
      </div>
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 hidden select-none lg:block"
        style={{
          backgroundImage: [
            'radial-gradient(520px circle at 88% 12%, color-mix(in srgb, var(--accent) 8%, transparent), transparent 62%)',
            'radial-gradient(460px circle at 14% 92%, color-mix(in srgb, var(--slice-fresh-air) 9%, transparent), transparent 60%)',
          ].join(', '),
        }}
      />
      <svg
        viewBox="0 0 420 420"
        aria-hidden
        focusable="false"
        className="pointer-events-none absolute -right-24 -bottom-24 hidden size-[360px] select-none lg:block"
      >
        <circle cx="210" cy="210" r="180" fill="none" stroke="var(--line)" strokeWidth="1" strokeDasharray="3 7" />
        <path d="M 82 150 A 136 136 0 0 1 312 120" fill="none" stroke="var(--accent)" strokeWidth="1.2" opacity="0.28" />
        <circle cx="210" cy="210" r="88" fill="none" stroke="var(--line)" strokeWidth="1" />
        <circle cx="102" cy="118" r="4" fill="var(--slice-coffee)" opacity="0.7" />
        <circle cx="298" cy="126" r="4.5" fill="var(--accent)" opacity="0.78" />
        <circle cx="130" cy="264" r="3.5" fill="var(--slice-fresh-air)" opacity="0.68" />
      </svg>
    </>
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
