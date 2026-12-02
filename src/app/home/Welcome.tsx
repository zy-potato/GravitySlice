import { useEffect, useId, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Check } from 'lucide-react'
import { clsx as cx } from 'clsx'
import type { AuthenticateResult } from '@/data'
import type { AuthDrawerTarget } from '@/app/me/AuthDrawer'
import { BrandLockup } from '@/components/BrandMark'
import { Button } from '@/components/Button'
import { HowToPlay } from '@/components/HowToPlay'
import { AuthDrawer } from '@/app/lazySheets'
import { LazySheet } from '@/components/LazySheet'

const WELCOME_LOGIN_TARGET: AuthDrawerTarget = { mode: 'login', context: 'welcome' } as const

/**
 * 首屏（新访客）：品牌 + 一句话 + 怎么玩 +「我已年满 18 岁」+「进入」（DATA §11.2 第 1 步）。
 * 未勾选点「进入」不进入：勾选框旁出现内联提示，焦点移到勾选框；按钮始终可点（不置灰），键盘与读屏都能走通。
 * 顶部右侧提供克制的文字入口「账号登录」，既支持未进入前直接登录/注册，又保持首屏底部几何与手机端轻提示区彻底错开。
 */
export function Welcome({
  onEnter,
  entering,
  notice = null,
  onAuthenticated,
}: {
  onEnter: () => void
  entering: boolean
  /** 进入相关的说明（身份失效或账号完成注销后回到首屏、进入失败原因）：内联在勾选框上方 */
  notice?: string | null
  onAuthenticated?: (result: AuthenticateResult) => Promise<void> | void
}) {
  const [confirmed, setConfirmed] = useState(false)
  const [showHint, setShowHint] = useState(false)
  const [authOpen, setAuthOpen] = useState(false)
  const checkboxRef = useRef<HTMLInputElement>(null)
  const noticeRef = useRef<HTMLParagraphElement>(null)
  const checkboxId = useId()
  const hintId = useId()

  useEffect(() => {
    if (notice) noticeRef.current?.focus({ preventScroll: true })
  }, [notice])

  // 首屏不带 motion（DATA §40.4）：入场用 CSS state-in（200ms 淡入 + 从 0.96 放大），减弱动效下由全局规则压成瞬时
  function handleEnter() {
    if (entering) return
    if (!confirmed) {
      setShowHint(true)
      checkboxRef.current?.focus()
      return
    }
    onEnter()
  }

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-[480px] flex-col px-4 pt-16 pb-[calc(env(safe-area-inset-bottom)+var(--site-badge-reserve)+64px)] sm:justify-center sm:pt-12">
      <div className="state-in flex flex-1 flex-col sm:flex-none">
        <header>
          <div className="flex items-start justify-between gap-2">
            <BrandLockup size="lg" />
            <button
              type="button"
              data-testid="welcome-login-trigger"
              onClick={() => setAuthOpen(true)}
              onPointerEnter={() => void AuthDrawer.preload()}
              onFocus={() => void AuthDrawer.preload()}
              className="focus-ring -mr-2 inline-flex min-h-11 shrink-0 cursor-pointer items-center rounded-card px-2 text-sm text-text-secondary transition-[color,transform] duration-press ease-soft hover:text-text active:scale-[0.97]"
            >
              账号登录
            </button>
          </div>
          <p className="mt-6 text-base text-text-secondary">
            选一件此刻想做的事，附近想做同一件事的人会回应你。
          </p>
        </header>

        <section aria-labelledby="how-to-play" className="mt-10">
          <h2 id="how-to-play" className="mb-2 px-4 text-xs text-text-secondary">
            怎么玩
          </h2>
          <HowToPlay />
          <p className="mt-4 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-xs text-text-secondary">
            <Link to="/legal/terms" data-testid="welcome-terms-link" className="underline underline-offset-4 hover:text-text">
              用户服务协议
            </Link>
            <span aria-hidden>·</span>
            <Link to="/legal/privacy" data-testid="welcome-privacy-link" className="underline underline-offset-4 hover:text-text">
              隐私政策
            </Link>
            <span aria-hidden>·</span>
            <Link to="/appeal" data-testid="welcome-appeal-link" className="underline underline-offset-4 hover:text-text">
              账号申诉
            </Link>
          </p>
        </section>

        <div className="mt-auto pt-10 sm:mt-10 sm:pt-0">
          {notice ? (
            <p
              ref={noticeRef}
              tabIndex={-1}
              role="alert"
              data-testid="welcome-notice"
              className="mb-4 rounded-card border border-line bg-surface px-4 py-3 text-xs text-text-secondary text-pretty outline-none"
            >
              {notice}
            </p>
          ) : null}
          <div className="mb-3 flex flex-wrap items-center gap-x-3">
            <label className="group relative -ml-1 inline-flex min-h-11 cursor-pointer items-center gap-3 rounded-card pr-3 pl-1 select-none">
              {/* 原生勾选框铺满整行、透明：点哪里都是它，键盘、读屏与自动化测试都按原生控件处理 */}
              <input
                ref={checkboxRef}
                id={checkboxId}
                name="age-confirmed"
                type="checkbox"
                checked={confirmed}
                onChange={(event) => {
                  setConfirmed(event.target.checked)
                  if (event.target.checked) setShowHint(false)
                }}
                aria-invalid={showHint || undefined}
                aria-describedby={showHint ? hintId : undefined}
                className="peer absolute inset-0 m-0 size-full cursor-pointer appearance-none opacity-0"
              />
              <span
                aria-hidden
                className={cx(
                  'flex size-[22px] shrink-0 items-center justify-center rounded-full border-[1.5px]',
                  'transition-[background-color,border-color,transform] duration-micro ease-soft group-active:scale-[0.92]',
                  'peer-focus-visible:ring-2 peer-focus-visible:ring-focus-ring peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-bg',
                  confirmed
                    ? 'border-text bg-text text-bg'
                    : showHint
                      ? 'border-danger bg-surface text-transparent'
                      : 'border-text-secondary bg-surface text-transparent group-hover:border-text',
                )}
              >
                <Check size={14} strokeWidth={2.5} />
              </span>
              <span className="text-sm">我已年满 18 岁</span>
            </label>
            {showHint ? (
              <p
                id={hintId}
                className="fade-in text-xs text-danger"
              >
                年满 18 岁才能使用，请先勾选
              </p>
            ) : null}
          </div>
          {/* 进行中不置灰（站点模式要等一次请求）：只换文字，重复点击由 entering 挡住 */}
          <Button className="w-full" onClick={handleEnter} aria-busy={entering || undefined}>
            {entering ? '正在进入…' : '进入'}
          </Button>
          <p className="mt-3 text-center text-xs text-text-secondary text-pretty">
            不用注册。进入后会问一次定位，不给也能看。
          </p>
        </div>
      </div>

      <LazySheet open={authOpen}>
        <AuthDrawer
          open={authOpen}
          onOpenChange={setAuthOpen}
          target={WELCOME_LOGIN_TARGET}
          initialAgeConfirmed={confirmed}
          onAuthenticated={onAuthenticated}
        />
      </LazySheet>
    </main>
  )
}
