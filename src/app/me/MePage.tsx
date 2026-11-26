import { useEffect, useRef, useState, type RefObject } from 'react'
import { Link } from 'react-router-dom'
import { AlertCircle, ChevronRight, CloudOff, Copy, FilePen, Heart, Radar, Star, type LucideIcon } from 'lucide-react'
import { clsx as cx } from 'clsx'
import { toast } from 'sonner'
import { DataError, MAX_ACTIVE_SIGNALS, data, type AccountView, type PostMarkKind, type SignalView, type SocialCounts } from '@/data'
import { AccountSecuritySection } from '@/app/me/AccountSecuritySection'
import { AdminSliceIdSheet } from '@/app/me/AdminSliceIdSheet'
import { AuthDrawer, type AuthDrawerTarget } from '@/app/me/AuthDrawer'
import { BuddySections } from '@/app/me/BuddySections'
import { DeleteAccountSheet } from '@/app/me/DeleteAccountSheet'
import { FindBySliceId } from '@/app/me/FindBySliceId'
import { FootprintSummary } from '@/app/me/FootprintSummary'
import { SystemNotifySection } from '@/app/me/SystemNotifySection'
import { useDraftCount } from '@/app/plaza/drafts'
import type { MarkedRouteState } from '@/app/me/MarkedPostsPage'
import { ProfileEditSheet } from '@/app/me/ProfileEditSheet'
import { demoPostCityOf } from '@/app/plaza/plazaSession'
import { prepareLocalSocialData } from '@/app/profile/profileHelpers'
import { copyText, userProfilePath } from '@/app/profile/profilePath'
import { useShell } from '@/app/shell/ShellContext'
import { SignalResponders } from '@/app/shell/SignalResponders'
import { responseSummary, responsesFor } from '@/app/shell/useResponses'
import { isLive, signalsOf } from '@/app/shell/useMySignals'
import { Button } from '@/components/Button'
import { EmptyState } from '@/components/EmptyState'
import { formatRecordTime } from '@/components/format'
import { MySignalCard } from '@/components/MySignalCard'
import { PageHeader } from '@/components/PageHeader'
import { SignalListSkeleton } from '@/components/SignalListSkeleton'
import { SliceIcon } from '@/components/SliceIcon'
import { sliceMeta } from '@/components/slices'
import { useNow } from '@/components/useNow'
import { VisitorAvatar } from '@/components/VisitorAvatar'

function formatScheduledDeletion(iso: string | null): string {
  if (!iso) return '7 天后'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '7 天后'
  const month = date.getMonth() + 1
  const day = date.getDate()
  const hh = String(date.getHours()).padStart(2, '0')
  const mm = String(date.getMinutes()).padStart(2, '0')
  return `${month}月${day}日 ${hh}:${mm}`
}

/**
 * 我的（`/me`）：注销冷静期横幅（若有）→ 个人名片卡（头像、昵称、不可改引力号、简介、三项社交计数、主页入口、升级引导、编辑资料）
 * → 广场同感/收藏/草稿箱 → 我发起的信号 → 搭子 → 组局足迹（取代原碰面记录）→ 提醒（系统通知横幅）→ 账号与安全。
 */
export function MePage() {
  const {
    visitorId,
    me,
    account,
    location,
    refreshAccount,
    applyAccount,
    switchAccountSession,
    logoutAccount,
    refreshMySignals,
    socialTick,
    blockTick,
  } = useShell()

  const demoCityId = location.origin ? demoPostCityOf(location.origin.point) : null
  const originPoint = location.origin?.point ?? null
  const [socialCounts, setSocialCounts] = useState<SocialCounts>({
    followingCount: 0,
    followerCount: 0,
    mutualCount: 0,
  })
  const [profileOpen, setProfileOpen] = useState(false)
  const [authTarget, setAuthTarget] = useState<AuthDrawerTarget | null>(null)
  const [authOpen, setAuthOpen] = useState(false)
  const [adminSliceOpen, setAdminSliceOpen] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [pendingReservedSliceId, setPendingReservedSliceId] = useState<string | null>(null)
  const deletionBannerRef = useRef<HTMLDivElement>(null)

  // 每次进入「我的」页顺手同步一次账号视图（含冷静期到期检查与改名额度刷新）
  useEffect(() => {
    void refreshAccount().catch(() => undefined)
  }, [refreshAccount])

  // 同步当前账号的关注 / 粉丝 / 互关三项计数（DATA §33.3）
  useEffect(() => {
    let alive = true
    prepareLocalSocialData(visitorId, originPoint, demoCityId)
      .then(() => data.getSocialCounts(visitorId))
      .then(
        (counts) => {
          if (alive) setSocialCounts(counts)
        },
        () => undefined,
      )
    return () => {
      alive = false
    }
  }, [visitorId, demoCityId, originPoint, socialTick, blockTick])

  function openAuth(target: AuthDrawerTarget) {
    setAuthTarget(target)
    setAuthOpen(true)
  }

  return (
    <div>
      <PageHeader title="我的" />
      <div className="px-4 pt-4">
        {account?.status === 'pending_deletion' ? (
          <DeletionCoolingBanner
            bannerRef={deletionBannerRef}
            account={account}
            visitorId={visitorId}
            onCancelled={applyAccount}
          />
        ) : null}

        <IdentityCard
          visitorId={visitorId}
          account={account}
          socialCounts={socialCounts}
          pendingReservedSliceId={pendingReservedSliceId}
          onEditProfile={() => setProfileOpen(true)}
          onUpgrade={() => openAuth({ mode: 'upgrade' })}
          onLogin={() => openAuth({ mode: 'login', context: 'guest' })}
        />

        <FindBySliceId />
        <PlazaMarksSection />
        <MySignalsSection />
        <BuddySections />
        <FootprintSummary />
        <SystemNotifySection />

        <AccountSecuritySection
          account={account}
          pendingReservedSliceId={pendingReservedSliceId}
          onOpenAuth={openAuth}
          onOpenAdminSliceId={() => setAdminSliceOpen(true)}
          onLogout={logoutAccount}
          onOpenDeleteAccount={() => setDeleteOpen(true)}
        />
      </div>

      <ProfileEditSheet
        open={profileOpen}
        onOpenChange={setProfileOpen}
        visitorId={visitorId}
        me={me}
        account={account}
        onSaved={applyAccount}
      />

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

      <DeleteAccountSheet
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        visitorId={visitorId}
        account={account}
        focusOnRequested={() => deletionBannerRef.current}
        onRequested={(updated) => {
          applyAccount(updated)
          void refreshMySignals()
          const behavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
          window.scrollTo({ top: 0, behavior })
        }}
      />
    </div>
  )
}

function DeletionCoolingBanner({
  bannerRef,
  account,
  visitorId,
  onCancelled,
}: {
  bannerRef: RefObject<HTMLDivElement | null>
  account: AccountView
  visitorId: string
  onCancelled: (account: AccountView) => void
}) {
  const [cancelling, setCancelling] = useState(false)

  async function handleCancel() {
    if (cancelling) return
    setCancelling(true)
    try {
      const updated = await data.cancelAccountDeletion(visitorId)
      onCancelled(updated)
      toast.success('已撤销注销申请，账号恢复正常', { id: 'deletion-cancelled' })
    } catch (err) {
      toast.error(err instanceof DataError ? err.reason : '撤销未成功，请稍后重试', {
        id: 'deletion-cancelled',
      })
    } finally {
      setCancelling(false)
    }
  }

  return (
    <div
      ref={bannerRef}
      tabIndex={-1}
      data-testid="me-deletion-banner"
      role="status"
      className="focus-ring mb-3 rounded-card border border-line-strong bg-surface px-4 py-3 outline-none"
    >
      <div className="flex items-start gap-2.5">
        <AlertCircle size={18} strokeWidth={1.5} className="mt-0.5 shrink-0 text-text" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">账号处于注销冷静期</p>
          <p className="mt-0.5 text-xs text-text-secondary text-pretty tnum">
            预计于 {formatScheduledDeletion(account.deletionScheduledAt)} 永久注销并作废引力号。在此之前可随时撤销。
          </p>
          <div className="mt-2.5">
            <Button
              type="button"
              variant="secondary"
              data-testid="me-cancel-deletion"
              disabled={cancelling}
              onClick={() => void handleCancel()}
              className="px-4"
            >
              {cancelling ? '正在撤销…' : '撤销注销申请'}
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}

function IdentityCard({
  visitorId,
  account,
  socialCounts,
  pendingReservedSliceId,
  onEditProfile,
  onUpgrade,
  onLogin,
}: {
  visitorId: string
  account: AccountView | null
  socialCounts: SocialCounts
  pendingReservedSliceId: string | null
  onEditProfile: () => void
  onUpgrade: () => void
  onLogin: () => void
}) {
  const { me } = useShell()
  const isRegistered = Boolean(account?.isRegistered && account.sliceId)
  const bio = account?.bio ?? ''

  async function handleCopySliceId() {
    if (!account?.sliceId) return
    const ok = await copyText(account.sliceId)
    if (ok) {
      toast.success('已复制引力号', { id: 'copy-slice-id' })
    } else {
      toast(`引力号：${account.sliceId}`, { id: 'copy-slice-id' })
    }
  }

  return (
    <section aria-label="我的代号" className="overflow-hidden rounded-card bg-surface">
      <div className="flex items-start gap-4 px-4 py-4">
        <button
          type="button"
          data-testid="me-avatar-button"
          aria-label="更换头像与编辑资料"
          onClick={onEditProfile}
          className="focus-ring relative flex size-14 shrink-0 cursor-pointer items-center justify-center rounded-full transition-transform duration-press ease-soft active:scale-[0.97]"
        >
          <VisitorAvatar seed={me.avatarSeed} avatarUrl={me.avatarUrl} size={56} />
        </button>

        <div className="min-w-0 flex-1">
          {/* 保持 section 内首个 <p> 为昵称，兼容既有身份 E2E 断言 */}
          <p data-testid="me-nickname" className="text-lg font-semibold break-words">
            {me.name}
          </p>

          {isRegistered && account?.sliceId ? (
            <>
              <div className="mt-1 flex flex-wrap items-center gap-1.5">
                <span data-testid="me-slice-id" className="text-xs text-text-secondary tnum">
                  引力号：{account.sliceId}
                </span>
                <button
                  type="button"
                  data-testid="me-copy-slice-id"
                  aria-label={`复制引力号 ${account.sliceId}`}
                  onClick={() => void handleCopySliceId()}
                  className="focus-ring -my-2 inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center gap-1 rounded-card px-2 text-xs text-text-secondary transition-[color,transform] duration-press ease-soft hover:text-text active:scale-[0.97]"
                >
                  <Copy size={14} strokeWidth={1.5} aria-hidden />
                  复制
                </button>
              </div>
              <p
                data-testid="me-bio"
                className={cx(
                  'mt-1.5 [overflow-wrap:anywhere]',
                  bio ? 'text-sm text-text' : 'text-xs text-text-secondary',
                )}
              >
                {bio || '还没有写简介，点下方编辑资料简单介绍一下自己'}
              </p>
            </>
          ) : (
            <p
              data-testid={bio ? 'me-bio' : undefined}
              className={cx(
                'mt-0.5 text-pretty [overflow-wrap:anywhere]',
                bio ? 'text-sm text-text' : 'text-xs text-text-secondary',
              )}
            >
              {bio || '进入时随机分配的代号和头像，不用真名'}
            </p>
          )}
        </div>
      </div>

      <div className="grid grid-cols-3 divide-x divide-line border-t border-line">
        <Link
          to="/me/follows?tab=following"
          data-testid="me-count-following"
          className="focus-ring-inset flex min-h-11 flex-col items-center justify-center gap-0.5 px-2 py-2.5 transition-[background-color,transform] duration-press ease-soft hover:bg-subtle active:scale-[0.98]"
        >
          <span className="text-base font-semibold text-text tnum">{socialCounts.followingCount}</span>
          <span className="text-xs text-text-secondary">关注</span>
        </Link>
        <Link
          to="/me/follows?tab=followers"
          data-testid="me-count-followers"
          className="focus-ring-inset flex min-h-11 flex-col items-center justify-center gap-0.5 px-2 py-2.5 transition-[background-color,transform] duration-press ease-soft hover:bg-subtle active:scale-[0.98]"
        >
          <span className="text-base font-semibold text-text tnum">{socialCounts.followerCount}</span>
          <span className="text-xs text-text-secondary">粉丝</span>
        </Link>
        <Link
          to="/me/follows?tab=mutual"
          data-testid="me-count-mutual"
          className="focus-ring-inset flex min-h-11 flex-col items-center justify-center gap-0.5 px-2 py-2.5 transition-[background-color,transform] duration-press ease-soft hover:bg-subtle active:scale-[0.98]"
        >
          <span className="text-base font-semibold text-text tnum">{socialCounts.mutualCount}</span>
          <span className="text-xs text-text-secondary">互关</span>
        </Link>
      </div>

      {!isRegistered ? (
        <div className="border-t border-line px-4 py-3.5">
          <p className="text-sm font-medium">升级正式账号，领取专属引力号</p>
          <p className="mt-0.5 text-xs text-text-secondary text-pretty">
            当前为本机游客身份。绑定手机号或邮箱后，信号、搭子与广场内容全部无损保留。
            {pendingReservedSliceId ? (
              <>
                （已选预留靓号：<span className="tnum">{pendingReservedSliceId}</span>）
              </>
            ) : null}
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              data-testid="me-upgrade-trigger"
              onClick={onUpgrade}
            >
              升级正式账号
            </Button>
            <Button
              type="button"
              variant="text"
              data-testid="me-login-trigger"
              onClick={onLogin}
            >
              登录已有账号
            </Button>
          </div>
        </div>
      ) : null}

      <div className="border-t border-line">
        <Link
          to={userProfilePath({ id: visitorId, sliceId: account?.sliceId })}
          data-testid="me-open-profile"
          className="focus-ring-inset flex min-h-11 w-full items-center gap-3 px-4 py-3 text-left text-sm transition-[transform,background-color] duration-press ease-soft hover:bg-subtle active:scale-[0.99]"
        >
          <span className="flex-1">我的主页</span>
          <span className="shrink-0 text-xs text-text-secondary">公开资料与帖子</span>
          <ChevronRight size={18} strokeWidth={1.5} className="shrink-0 text-text-secondary" aria-hidden />
        </Link>
      </div>

      <div className="border-t border-line">
        <button
          type="button"
          data-testid="me-edit-profile"
          onClick={onEditProfile}
          className="focus-ring-inset flex min-h-11 w-full cursor-pointer items-center gap-3 px-4 py-3 text-left text-sm transition-[transform,background-color] duration-press ease-soft hover:bg-subtle active:scale-[0.99]"
        >
          <span className="flex-1">编辑资料</span>
          <span className="shrink-0 text-xs text-text-secondary">头像、昵称、简介</span>
          <ChevronRight size={18} strokeWidth={1.5} className="shrink-0 text-text-secondary" aria-hidden />
        </button>
      </div>
    </section>
  )
}

const MARK_ENTRIES: readonly { kind: PostMarkKind; to: string; label: string; icon: LucideIcon; testId: string }[] = [
  { kind: 'liked', to: '/me/liked', label: '我的同感', icon: Heart, testId: 'me-liked-entry' },
  { kind: 'favorited', to: '/me/favorites', label: '我的收藏', icon: Star, testId: 'me-favorites-entry' },
]

function PlazaMarksSection() {
  const { visitorId, location, blockTick } = useShell()
  const demoCityId = location.origin ? demoPostCityOf(location.origin.point) : null
  const originPoint = location.origin?.point ?? null
  const [counts, setCounts] = useState<Partial<Record<PostMarkKind, number>>>({})
  const drafts = useDraftCount(visitorId)

  useEffect(() => {
    let alive = true
    prepareLocalSocialData(visitorId, originPoint, demoCityId)
      .then(() => Promise.all([data.listMarkedPosts(visitorId, 'liked'), data.listMarkedPosts(visitorId, 'favorited')]))
      .then(
        ([liked, favorited]) => {
          if (alive) setCounts({ liked: liked.length, favorited: favorited.length })
        },
        () => undefined,
      )
    return () => {
      alive = false
    }
  }, [visitorId, originPoint, demoCityId, blockTick])

  return (
    <section aria-labelledby="me-plaza" className="mt-8">
      <h2 id="me-plaza" className="mb-2 px-4 text-xs text-text-secondary">
        广场
      </h2>
      <ul className="divide-y divide-line overflow-hidden rounded-card bg-surface">
        {MARK_ENTRIES.map(({ kind, to, label, icon: Icon, testId }) => {
          const count = counts[kind]
          return (
            <li key={kind}>
              <Link
                to={to}
                state={{ fromMe: true } satisfies MarkedRouteState}
                data-testid={testId}
                className="focus-ring-inset flex min-h-11 w-full items-center gap-3 px-4 py-3 text-sm transition-[transform] duration-press ease-soft active:scale-[0.99]"
              >
                <Icon size={18} strokeWidth={1.5} className="shrink-0 text-text-secondary" aria-hidden />
                <span className="flex-1">{label}</span>
                {count ? (
                  <span className="shrink-0 text-text-secondary tnum">
                    {count}
                    <span className="sr-only"> 篇</span>
                  </span>
                ) : null}
                <ChevronRight size={18} strokeWidth={1.5} className="shrink-0 text-text-secondary" aria-hidden />
              </Link>
            </li>
          )
        })}
        {/* 草稿箱（DATA §38.4）：本机库用不了时不提供，入口隐藏（发帖抽屉里有一句说明） */}
        {drafts.available ? (
          <li>
            <Link
              to="/me/drafts"
              state={{ fromMe: true }}
              data-testid="me-drafts-entry"
              className="focus-ring-inset flex min-h-11 w-full items-center gap-3 px-4 py-3 text-sm transition-[transform] duration-press ease-soft active:scale-[0.99]"
            >
              <FilePen size={18} strokeWidth={1.5} className="shrink-0 text-text-secondary" aria-hidden />
              <span className="flex-1">草稿箱</span>
              {drafts.count ? (
                <span className="shrink-0 text-text-secondary tnum">
                  {drafts.count}
                  <span className="sr-only"> 篇</span>
                </span>
              ) : null}
              <ChevronRight size={18} strokeWidth={1.5} className="shrink-0 text-text-secondary" aria-hidden />
            </Link>
          </li>
        ) : null}
      </ul>
    </section>
  )
}

const ENDED_LABEL: Record<SignalView['status'], string> = {
  active: '已到期',
  collapsed: '已结束',
  expired: '已到期',
  removed: '已被隐藏',
}

function MySignalsSection() {
  const { mySignals, refreshMySignals, endSignal, openCompose, responses } = useShell()
  const now = useNow()
  const signals = signalsOf(mySignals)
  const liveCount = signals.filter((signal) => isLive(signal, now)).length
  const headingRef = useRef<HTMLHeadingElement>(null)
  const [retrying, setRetrying] = useState(false)

  async function retry() {
    if (retrying) return
    if (signals.length === 0) headingRef.current?.focus({ preventScroll: true })
    setRetrying(true)
    try {
      await refreshMySignals()
    } finally {
      setRetrying(false)
    }
  }

  let body
  if (mySignals.status === 'loading' || (retrying && signals.length === 0)) {
    body = <SignalListSkeleton />
  } else if (mySignals.status === 'error' && signals.length === 0) {
    body = (
      <div className="rounded-card bg-surface">
        <EmptyState
          icon={CloudOff}
          title="记录没加载出来"
          description={mySignals.reason}
          action={
            <Button variant="secondary" className="px-6" onClick={() => void retry()}>
              重试
            </Button>
          }
        />
      </div>
    )
  } else if (signals.length === 0) {
    body = (
      <div className="rounded-card bg-surface">
        <EmptyState
          icon={Radar}
          title="还没有发起过信号"
          description="想下楼走走、喝杯咖啡或者打场球，发一条信号，附近想做同一件事的人就能看到。"
          action={
            <Button variant="secondary" className="px-6" onClick={openCompose}>
              发起一个
            </Button>
          }
        />
      </div>
    )
  } else {
    body = (
      <ul className="divide-y divide-line overflow-hidden rounded-card bg-surface">
        {signals.map((signal) => (
          <li key={signal.id}>
            {isLive(signal, now) ? (
              <MySignalCard
                variant="row"
                showBadge={false}
                slice={signal.slice}
                note={signal.note}
                placeLabel={signal.placeLabel}
                remaining={signal.remaining}
                expiresAt={signal.expiresAt}
                responseCount={signal.responseCount}
                statusText={responseSummary(responsesFor(responses, signal), signal.responseCount)}
                signalId={signal.id}
                onEnd={async () => {
                  const ok = await endSignal(signal.id)
                  if (ok) requestAnimationFrame(() => headingRef.current?.focus({ preventScroll: true }))
                  return ok
                }}
              >
                <SignalResponders signal={signal} />
              </MySignalCard>
            ) : (
              <PastSignalRow signal={signal} />
            )}
          </li>
        ))}
      </ul>
    )
  }

  return (
    <section aria-labelledby="me-signals" className="mt-8">
      <div className="mb-2 flex items-baseline justify-between px-4">
        <h2 ref={headingRef} id="me-signals" tabIndex={-1} className="text-xs text-text-secondary outline-none">
          我发起的
        </h2>
        {mySignals.status === 'loading' ? null : (
          <p className="text-xs text-text-secondary tnum">
            进行中 {liveCount} / {MAX_ACTIVE_SIGNALS}
          </p>
        )}
      </div>
      {body}
      {mySignals.status === 'error' && signals.length > 0 ? (
        <div className="mt-1 flex items-center justify-between gap-3 pl-4">
          <p role="alert" className="min-w-0 text-xs text-text-secondary text-pretty">
            {mySignals.reason}
          </p>
          <Button
            variant="text"
            aria-disabled={retrying || undefined}
            aria-busy={retrying || undefined}
            onClick={() => void retry()}
          >
            {retrying ? '正在重试…' : '重试'}
          </Button>
        </div>
      ) : null}
    </section>
  )
}

function PastSignalRow({ signal }: { signal: SignalView }) {
  const meta = sliceMeta(signal.slice)
  return (
    <article className="px-4 py-3">
      <div className="mb-1 flex items-center gap-1.5">
        <SliceIcon slice={signal.slice} size={16} />
        <span className="text-xs text-text-secondary">{meta.name}</span>
        <span className="flex-1" />
        <span className="shrink-0 text-xs text-text-secondary tnum">
          {ENDED_LABEL[signal.status]} · {formatRecordTime(signal.endedAt ?? signal.expiresAt)}
        </span>
      </div>
      <p className="text-sm text-text-secondary [overflow-wrap:anywhere]">{signal.note || signal.placeLabel}</p>
      {signal.note ? <p className="mt-0.5 text-xs text-text-secondary [overflow-wrap:anywhere]">{signal.placeLabel}</p> : null}
    </article>
  )
}
