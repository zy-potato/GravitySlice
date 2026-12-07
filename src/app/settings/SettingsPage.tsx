import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ChevronRight, Eraser, FilePen, Gauge, Info, LogOut, Shield, UserX } from 'lucide-react'
import { toast } from 'sonner'
import { useDataMode } from '@/app/dataMode'
import { AccountSecuritySection } from '@/app/me/AccountSecuritySection'
import type { AuthDrawerTarget } from '@/app/me/AuthDrawer'
import { DeletionCoolingBanner } from '@/app/me/DeletionCoolingBanner'
import { setPendingReservedSliceId, usePendingReservedSliceId } from '@/app/me/reservedSliceId'
import { SystemNotifySection } from '@/app/me/SystemNotifySection'
import { useDraftCount } from '@/app/plaza/drafts'
import { canHistoryBack } from '@/app/profile/profileHelpers'
import { PasswordRow } from '@/app/settings/PasswordRow'
import { setThemePreference, useThemePreference, type ThemePreference } from '@/app/settings/theme'
import { useShell } from '@/app/shell/ShellContext'
import { storage } from '@/app/storage'
import { BackHeader } from '@/components/BackHeader'
import { Button } from '@/components/Button'
import {
  scrollBehavior,
  setMotionPreference,
  systemPrefersReducedMotion,
  useMotionPreference,
  useReduceMotion,
} from '@/components/motionPreference'
import { Segmented } from '@/components/Segmented'
import { SwitchRow } from '@/components/SwitchRow'
import { AdminSliceIdSheet, AuthDrawer, DeleteAccountSheet } from '@/app/lazySheets'
import { LazySheet } from '@/components/LazySheet'

const row =
  'focus-ring-inset flex min-h-12 w-full cursor-pointer items-center gap-3 px-4 py-3 text-left text-sm transition-[transform,background-color] duration-press ease-soft hover:bg-subtle active:scale-[0.99]'
const chevron = <ChevronRight size={18} strokeWidth={1.5} className="shrink-0 text-text-secondary" aria-hidden />

const THEME_OPTIONS = [
  { value: 'system', label: '跟随系统', testId: 'settings-theme-system' },
  { value: 'light', label: '浅色', testId: 'settings-theme-light' },
  { value: 'dark', label: '深色', testId: 'settings-theme-dark' },
] as const satisfies readonly { value: ThemePreference; label: string; testId: string }[]

/**
 * 设置（`/me/settings`，DATA §39.3）：iOS 设置页式分组，自上而下
 * ① 账号与安全 ② 隐私 ③ 提醒 ④ 外观 ⑤ 减弱动效 ⑥ 本机数据 ⑦ 关于与社区公约 ⑧ 退出登录 / 注销账号。
 * 冷静期横幅放在页顶：注销申请提交成功、抽屉收起后焦点交给它并滚回顶部。
 */
export function SettingsPage() {
  const navigate = useNavigate()
  const {
    visitorId,
    me,
    account,
    refreshAccount,
    applyAccount,
    switchAccountSession,
    logoutAccount,
    openLogin,
    refreshMySignals,
  } = useShell()
  const apiMode = useDataMode() === 'api'
  const isRegistered = Boolean(account?.isRegistered)
  const pendingReservedSliceId = usePendingReservedSliceId()
  const [authTarget, setAuthTarget] = useState<AuthDrawerTarget | null>(null)
  const [authOpen, setAuthOpen] = useState(false)
  const [adminSliceOpen, setAdminSliceOpen] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const bannerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    void refreshAccount().catch(() => undefined)
  }, [refreshAccount])

  function openAuth(target: AuthDrawerTarget) {
    if (target.mode === 'login') {
      openLogin()
      return
    }
    setAuthTarget(target)
    setAuthOpen(true)
  }

  return (
    <div data-testid="settings-page">
      <BackHeader
        title="设置"
        backLabel="返回我的"
        backTestId="settings-back"
        onBack={() => (canHistoryBack() ? navigate(-1) : navigate('/me'))}
      />
      <div className="px-4 pt-4 pb-8">
        {account?.status === 'pending_deletion' ? (
          <DeletionCoolingBanner bannerRef={bannerRef} account={account} visitorId={visitorId} onCancelled={applyAccount} />
        ) : null}

        <AccountSecuritySection
          account={account}
          pendingReservedSliceId={pendingReservedSliceId}
          onOpenAuth={openAuth}
          onOpenAdminSliceId={() => setAdminSliceOpen(true)}
          passwordRow={isRegistered && account ? <PasswordRow account={account} onUpdated={applyAccount} /> : null}
        />

        <Group id="settings-privacy" title="隐私">
          <li>
            <Link to="/me/privacy" data-testid="me-privacy-entry" className={row}>
              <Shield size={18} strokeWidth={1.5} className="shrink-0 text-text-secondary" aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="block">隐私与安全</span>
                <span className="block text-xs text-text-secondary">黑名单、私信请求、列表与搜索隐私</span>
              </span>
              {chevron}
            </Link>
          </li>
        </Group>

        <SystemNotifySection />

        <AppearanceGroup />
        <MotionGroup />
        <LocalDataGroup />

        <Group id="settings-about" title="关于">
          <li>
            <Link to="/me/settings/about" data-testid="settings-about-entry" className={row}>
              <Info size={18} strokeWidth={1.5} className="shrink-0 text-text-secondary" aria-hidden />
              <span className="flex-1">关于与社区公约</span>
              {chevron}
            </Link>
          </li>
        </Group>

        {isRegistered ? (
          <ul className="mt-8 divide-y divide-line overflow-hidden rounded-card bg-surface">
            <li>
              <button type="button" data-testid="security-logout-button" onClick={logoutAccount} className={row}>
                <LogOut size={18} strokeWidth={1.5} className="shrink-0 text-text-secondary" aria-hidden />
                <span className="flex-1">退出登录</span>
                <span className="shrink-0 text-xs text-text-secondary">
                  {apiMode ? '退出后可通过登录找回' : '保留本机账号，可随时找回'}
                </span>
              </button>
            </li>
            <li>
              <button
                type="button"
                data-testid="security-delete-account-trigger"
                onClick={() => setDeleteOpen(true)}
                className={row}
              >
                <UserX size={18} strokeWidth={1.5} className="shrink-0 text-text-secondary" aria-hidden />
                {/* 主文字色：这是一行可点的入口，危险程度交给抽屉里的确认去表达（design-v1.1-6b L-8） */}
                <span className="flex-1">注销账号</span>
                <span className="shrink-0 text-xs text-text-secondary">
                  {account?.status === 'pending_deletion' ? '冷静期中' : '7 天冷静期'}
                </span>
                {chevron}
              </button>
            </li>
          </ul>
        ) : null}
      </div>

      <LazySheet open={authOpen}>
        <AuthDrawer
          open={authOpen}
          onOpenChange={setAuthOpen}
          target={authTarget}
          visitorId={visitorId}
          currentName={me.name}
          reservedSliceId={pendingReservedSliceId}
          onClearReservedSliceId={() => setPendingReservedSliceId(null)}
          onAccountUpdated={applyAccount}
          onAuthenticated={switchAccountSession}
        />
      </LazySheet>

      <LazySheet open={adminSliceOpen}>
        <AdminSliceIdSheet
          open={adminSliceOpen}
          onOpenChange={setAdminSliceOpen}
          visitorId={visitorId}
          account={account}
          pendingReservedSliceId={pendingReservedSliceId}
          onAssigned={applyAccount}
          onUseForUpgrade={(sliceId) => {
            setPendingReservedSliceId(sliceId)
            setAdminSliceOpen(false)
            requestAnimationFrame(() => openAuth({ mode: 'upgrade' }))
          }}
        />
      </LazySheet>

      <LazySheet open={deleteOpen}>
        <DeleteAccountSheet
          open={deleteOpen}
          onOpenChange={setDeleteOpen}
          visitorId={visitorId}
          account={account}
          focusOnRequested={() => bannerRef.current}
          onRequested={(updated) => {
            applyAccount(updated)
            void refreshMySignals()
            window.scrollTo({ top: 0, behavior: scrollBehavior() })
          }}
        />
      </LazySheet>
    </div>
  )
}

function Group({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section aria-labelledby={id} className="mt-8" data-testid={id}>
      <h2 id={id} className="mb-2 px-4 text-xs text-text-secondary">
        {title}
      </h2>
      <ul className="divide-y divide-line overflow-hidden rounded-card bg-surface">{children}</ul>
    </section>
  )
}

/** ④ 外观：跟随系统 / 浅色 / 深色，点了立即生效（写 <html data-theme> 与 theme-color） */
function AppearanceGroup() {
  const theme = useThemePreference()
  return (
    <section aria-labelledby="settings-appearance" className="mt-8" data-testid="settings-appearance">
      <h2 id="settings-appearance" className="mb-2 px-4 text-xs text-text-secondary">
        外观
      </h2>
      <div className="rounded-card bg-surface p-2">
        <Segmented labelledBy="settings-appearance" value={theme} onChange={setThemePreference} options={THEME_OPTIONS} />
      </div>
      <p className="mt-2 px-4 text-xs text-text-secondary text-pretty">只对这台设备生效。</p>
    </section>
  )
}

/** ⑤ 减弱动效：关 = 跟随系统；开 = 始终减弱（页面切换、抽屉、高亮都改成淡入淡出或直接出现） */
function MotionGroup() {
  const preference = useMotionPreference()
  // 订阅系统偏好变化，说明文字随之更新
  useReduceMotion()
  const systemReduces = systemPrefersReducedMotion()
  return (
    <section aria-labelledby="settings-motion" className="mt-8" data-testid="settings-motion">
      <h2 id="settings-motion" className="mb-2 px-4 text-xs text-text-secondary">
        动效
      </h2>
      <div className="overflow-hidden rounded-card bg-surface">
        <SwitchRow
          label="减弱动效"
          icon={Gauge}
          testId="settings-motion-reduce"
          checked={preference === 'reduce'}
          onChange={(next) => setMotionPreference(next ? 'reduce' : 'system')}
          hint={
            preference === 'reduce'
              ? '已始终减弱：抽屉、切换和高亮都改为直接出现或淡入淡出'
              : systemReduces
                ? '关着时跟随系统；你的系统已开启减弱动态效果'
                : '关着时跟随系统设置；打开后始终减少移动和缩放动画'
          }
        />
      </div>
    </section>
  )
}

/** ⑥ 本机数据：清除搜索历史与最近地点（原地二次确认）；草稿箱篇数与入口 */
function LocalDataGroup() {
  const { visitorId, clearRecentPlaces } = useShell()
  const drafts = useDraftCount(visitorId)
  const [confirming, setConfirming] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const focusNext = useRef<'cancel' | 'trigger' | null>(null)

  useEffect(() => {
    const target = focusNext.current
    if (!target) return
    focusNext.current = null
    ;(target === 'cancel' ? cancelRef : triggerRef).current?.focus()
  }, [confirming])

  function clear() {
    storage.clearSearchHistory(visitorId)
    clearRecentPlaces()
    focusNext.current = 'trigger'
    setConfirming(false)
    toast.success('已清除搜索历史与最近地点', { id: 'settings-cleared' })
  }

  return (
    <section aria-labelledby="settings-local" className="mt-8" data-testid="settings-local">
      <h2 id="settings-local" className="mb-2 px-4 text-xs text-text-secondary">
        本机数据
      </h2>
      <ul className="divide-y divide-line overflow-hidden rounded-card bg-surface">
        <li>
          {confirming ? (
            <div className="state-in px-4 py-3" data-testid="settings-clear-local-confirm-panel">
              <p className="text-sm">清除搜索历史与最近地点？</p>
              <p className="mt-0.5 text-xs text-text-secondary text-pretty">
                搜索页的历史记录和选过的最近地点会清掉；草稿、帖子和账号都不受影响。
              </p>
              <div className="mt-2 flex justify-end gap-2">
                <Button
                  ref={cancelRef}
                  variant="text"
                  onClick={() => {
                    focusNext.current = 'trigger'
                    setConfirming(false)
                  }}
                >
                  先不
                </Button>
                <Button variant="danger" data-testid="settings-clear-local-confirm" onClick={clear}>
                  清除
                </Button>
              </div>
            </div>
          ) : (
            <button
              ref={triggerRef}
              type="button"
              data-testid="settings-clear-local"
              onClick={() => {
                focusNext.current = 'cancel'
                setConfirming(true)
              }}
              className={row}
            >
              <Eraser size={18} strokeWidth={1.5} className="shrink-0 text-text-secondary" aria-hidden />
              <span className="flex-1">清除搜索历史与最近地点</span>
            </button>
          )}
        </li>
        {drafts.available ? (
          <li>
            <Link to="/me/drafts" state={{ fromMe: true }} data-testid="settings-drafts-entry" className={row}>
              <FilePen size={18} strokeWidth={1.5} className="shrink-0 text-text-secondary" aria-hidden />
              <span className="flex-1">草稿箱</span>
              <span className="shrink-0 text-xs text-text-secondary tnum">{drafts.count} 篇</span>
              {chevron}
            </Link>
          </li>
        ) : null}
      </ul>
      <p className="mt-2 px-4 text-xs text-text-secondary text-pretty">这些只存在这台设备上，不会上传。</p>
    </section>
  )
}
