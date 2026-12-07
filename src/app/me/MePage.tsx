import { useEffect, useId, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ChevronRight, CloudOff, Copy, FilePen, Heart, History, Radar, Settings, Star, type LucideIcon } from 'lucide-react'
import { clsx as cx } from 'clsx'
import { toast } from 'sonner'
import { data, type AccountView, type PostMarkKind, type SignalView, type SocialCounts } from '@/data'
import type { AuthDrawerTarget } from '@/app/me/AuthDrawer'
import { DeletionCoolingBanner } from '@/app/me/DeletionCoolingBanner'
import { FootprintSummary } from '@/app/me/FootprintSummary'
import type { MarkedRouteState } from '@/app/me/MarkedPostsPage'
import { setPendingReservedSliceId, usePendingReservedSliceId } from '@/app/me/reservedSliceId'
import { useDraftCount } from '@/app/plaza/drafts'
import { demoPostCityOf } from '@/app/plaza/plazaSession'
import { prepareLocalSocialData } from '@/app/profile/profileHelpers'
import { copyText, userProfilePath } from '@/app/profile/profilePath'
import { useShell } from '@/app/shell/ShellContext'
import { SignalResponders } from '@/app/shell/SignalResponders'
import { responseSummary, responsesFor } from '@/app/shell/useResponses'
import { isLive, signalsOf } from '@/app/shell/useMySignals'
import { Button } from '@/components/Button'
import { GsEmojiText } from '@/components/gsEmojiText'
import { EmptyState } from '@/components/EmptyState'
import { formatRecordTime } from '@/components/format'
import { MySignalCard } from '@/components/MySignalCard'
import { PageHeader } from '@/components/PageHeader'
import { Segmented } from '@/components/Segmented'
import { SignalListSkeleton } from '@/components/SignalListSkeleton'
import { SliceIcon } from '@/components/SliceIcon'
import { sliceMeta } from '@/components/slices'
import { useNow } from '@/components/useNow'
import { VisitorAvatar } from '@/components/VisitorAvatar'
import { AuthDrawer } from '@/app/lazySheets'
import { LazySheet } from '@/components/LazySheet'

const row =
  'focus-ring-inset flex min-h-11 w-full items-center gap-3 px-4 py-3 text-left text-sm transition-[transform,background-color] duration-press ease-soft hover:bg-subtle active:scale-[0.99]'

/**
 * 我的（`/me`，DATA §39.3）：注销冷静期横幅（若有）→ 名片卡（整卡去我的主页；游客显示升级 / 登录引导）
 * → 广场（同感 / 收藏 / 草稿箱）→ 我发起的（进行中 / 历史信号）→ 组局足迹（四个数各自可点）→ 设置入口。
 * 页头右上角齿轮与底部「设置」行同去 `/me/settings`。编辑资料只在「我的主页」里；找人统一在广场搜索。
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
    openLogin,
    socialTick,
    blockTick,
  } = useShell()

  const demoCityId = location.origin ? demoPostCityOf(location.origin.point) : null
  const originPoint = location.origin?.point ?? null
  const [socialCounts, setSocialCounts] = useState<SocialCounts>({
    followingCount: 0,
    followerCount: 0,
    mutualCount: 0,
    buddyCount: 0,
  })
  const [authTarget, setAuthTarget] = useState<AuthDrawerTarget | null>(null)
  const [authOpen, setAuthOpen] = useState(false)
  const pendingReservedSliceId = usePendingReservedSliceId()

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
      <PageHeader title="我的">
        <Link
          to="/me/settings"
          state={{ fromApp: true }}
          aria-label="设置"
          data-testid="me-settings-gear"
          className="focus-ring -mr-2 flex size-11 shrink-0 items-center justify-center rounded-card text-text transition-transform duration-press ease-soft active:scale-[0.97]"
        >
          <Settings size={22} strokeWidth={1.5} aria-hidden />
        </Link>
      </PageHeader>
      <div className="px-4 pt-4 pb-8">
        {account?.status === 'pending_deletion' ? (
          <DeletionCoolingBanner account={account} visitorId={visitorId} onCancelled={applyAccount} />
        ) : null}

        <IdentityCard
          visitorId={visitorId}
          account={account}
          socialCounts={socialCounts}
          pendingReservedSliceId={pendingReservedSliceId}
          onUpgrade={() => openAuth({ mode: 'upgrade' })}
          onLogin={() => openLogin()}
        />

        <PlazaMarksSection />
        <MySignalsSection />
        <FootprintSummary />

        <ul className="mt-8 overflow-hidden rounded-card bg-surface">
          <li>
            <Link to="/me/settings" state={{ fromApp: true }} data-testid="me-settings-entry" className={row}>
              <Settings size={18} strokeWidth={1.5} className="shrink-0 text-text-secondary" aria-hidden />
              <span className="min-w-0 flex-1">设置</span>
              <span className="shrink-0 truncate text-xs text-text-secondary">账号、隐私、提醒、外观</span>
              <ChevronRight size={18} strokeWidth={1.5} className="shrink-0 text-text-secondary" aria-hidden />
            </Link>
          </li>
        </ul>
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
    </div>
  )
}

/**
 * 名片卡：头像 + 昵称 + 引力号（可复制）+ 简介；整块点了去「我的主页」（昵称是一条撑满上半卡的链接，复制按钮叠在其上），
 * 下面三项计数，游客再加升级 / 登录引导，末行「我的主页」。不再有「编辑资料」与点头像编辑（DATA §39.3）。
 */
function IdentityCard({
  visitorId,
  account,
  socialCounts,
  pendingReservedSliceId,
  onUpgrade,
  onLogin,
}: {
  visitorId: string
  account: AccountView | null
  socialCounts: SocialCounts
  pendingReservedSliceId: string | null
  onUpgrade: () => void
  onLogin: () => void
}) {
  const { me } = useShell()
  const isRegistered = Boolean(account?.isRegistered && account.sliceId)
  const bio = account?.bio ?? ''
  const profilePath = userProfilePath({ id: visitorId, sliceId: account?.sliceId })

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
      <div className="relative flex items-start gap-4 px-4 py-4 transition-colors duration-micro has-[[data-card-link]:active]:bg-subtle has-[[data-card-link]:hover]:bg-subtle">
        <VisitorAvatar seed={me.avatarSeed} avatarUrl={me.avatarUrl} size={56} />

        <div className="min-w-0 flex-1">
          {/* 保持 section 内首个 <p> 为昵称，兼容既有身份 E2E 断言 */}
          <p data-testid="me-nickname" className="text-lg font-semibold break-words">
            <Link
              to={profilePath}
              data-card-link
              data-testid="me-card-profile-link"
              aria-label={`${me.name}，打开我的主页`}
              className="outline-none after:absolute after:inset-0 after:rounded-t-card after:content-[''] focus-visible:after:ring-2 focus-visible:after:ring-focus-ring focus-visible:after:ring-inset"
            >
              {me.name}
            </Link>
          </p>

          {isRegistered && account?.sliceId ? (
            <>
              <div className="mt-1 flex flex-wrap items-center gap-1">
                <span data-testid="me-slice-id" className="text-xs text-text-secondary tnum">
                  引力号：{account.sliceId}
                </span>
                <button
                  type="button"
                  data-testid="me-copy-slice-id"
                  aria-label={`复制引力号 ${account.sliceId}`}
                  onClick={() => void handleCopySliceId()}
                  className="focus-ring relative z-[1] -my-2 inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center gap-1 rounded-card px-2 text-xs text-text-secondary transition-[color,transform] duration-press ease-soft hover:text-text active:scale-[0.97]"
                >
                  <Copy size={14} strokeWidth={1.5} aria-hidden />
                  复制
                </button>
              </div>
              <p
                data-testid="me-bio"
                className={cx(
                  'mt-2 [overflow-wrap:anywhere]',
                  bio ? 'text-sm text-text' : 'text-xs text-text-secondary',
                )}
              >
                {bio || '还没有写简介，可以在我的主页里编辑资料'}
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
        <ChevronRight size={18} strokeWidth={1.5} className="mt-1 shrink-0 text-text-secondary" aria-hidden />
      </div>

      <div className="grid grid-cols-3 divide-x divide-line border-t border-line">
        {(
          [
            { tab: 'following', testId: 'me-count-following', label: '关注', count: socialCounts.followingCount },
            { tab: 'followers', testId: 'me-count-followers', label: '粉丝', count: socialCounts.followerCount },
            { tab: 'mutual', testId: 'me-count-mutual', label: '互关', count: socialCounts.mutualCount },
          ] as const
        ).map((item) => (
          <Link
            key={item.tab}
            to={`/me/follows?tab=${item.tab}`}
            data-testid={item.testId}
            className="focus-ring-inset flex min-h-11 flex-col items-center justify-center gap-0.5 px-2 py-2.5 transition-[background-color,transform] duration-press ease-soft hover:bg-subtle active:scale-[0.98]"
          >
            <span className="text-base font-semibold text-text tnum">{item.count}</span>
            <span className="text-xs text-text-secondary">{item.label}</span>
          </Link>
        ))}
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
            <Button type="button" variant="secondary" data-testid="me-upgrade-trigger" onClick={onUpgrade}>
              升级正式账号
            </Button>
            <Button type="button" variant="text" data-testid="me-login-trigger" onClick={onLogin}>
              登录已有账号
            </Button>
          </div>
        </div>
      ) : null}

      <div className="border-t border-line">
        <Link to={profilePath} data-testid="me-open-profile" className={row}>
          <span className="flex-1">我的主页</span>
          <span className="shrink-0 text-xs text-text-secondary">资料、帖子与编辑资料</span>
          <ChevronRight size={18} strokeWidth={1.5} className="shrink-0 text-text-secondary" aria-hidden />
        </Link>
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
              <Link to={to} state={{ fromMe: true } satisfies MarkedRouteState} data-testid={testId} className={row}>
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
            <Link to="/me/drafts" state={{ fromMe: true }} data-testid="me-drafts-entry" className={row}>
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

type SignalsTab = 'live' | 'history'
const SIGNALS_TAB_KEY = 'gs.meSignalsTab'

function readSignalsTab(): SignalsTab {
  try {
    return window.sessionStorage.getItem(SIGNALS_TAB_KEY) === 'history' ? 'history' : 'live'
  } catch {
    return 'live'
  }
}

function writeSignalsTab(tab: SignalsTab) {
  try {
    window.sessionStorage.setItem(SIGNALS_TAB_KEY, tab)
  } catch {
    // 存不下只是下次回来停在「进行中」
  }
}

const ENDED_LABEL: Record<SignalView['status'], string> = {
  active: '已到期',
  collapsed: '已结束',
  expired: '已到期',
  removed: '已被隐藏',
}

/**
 * 我发起的（DATA §39.3）：分段「进行中 N」「历史信号 N」。进行中只列未到期且 active 的；
 * 到期 / 主动结束 / 被隐藏的自动归入历史（useNow 每秒对表，到点不用刷新就移过去）。
 * 分段选择记在 sessionStorage `gs.meSignalsTab`，两段各有空态。
 */
function MySignalsSection() {
  const { mySignals, refreshMySignals, endSignal, extendSignal, openCompose, responses } = useShell()
  const now = useNow()
  const signals = signalsOf(mySignals)
  const live = signals.filter((signal) => isLive(signal, now))
  const history = signals.filter((signal) => !isLive(signal, now))
  const headingRef = useRef<HTMLHeadingElement>(null)
  const [retrying, setRetrying] = useState(false)
  const [tab, setTab] = useState<SignalsTab>(readSignalsTab)
  const uid = useId()
  const panelId = `${uid}-panel`
  const tabId = (value: SignalsTab) => `${uid}-tab-${value}`
  const loading = mySignals.status === 'loading' || (retrying && signals.length === 0)

  function selectTab(next: SignalsTab) {
    setTab(next)
    writeSignalsTab(next)
  }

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
  if (loading) {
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
  } else if (tab === 'live') {
    body =
      live.length === 0 ? (
        <div className="rounded-card bg-surface" data-testid="me-signals-live-empty">
          <EmptyState
            icon={Radar}
            title={history.length > 0 ? '现在没有进行中的信号' : '还没有发起过信号'}
            description="想下楼走走、喝杯咖啡或者打场球，发一条信号，附近想做同一件事的人就能看到。"
            action={
              <Button variant="secondary" className="px-6" onClick={openCompose}>
                发起一个
              </Button>
            }
          />
        </div>
      ) : (
        <ul className="divide-y divide-line overflow-hidden rounded-card bg-surface">
          {live.map((signal) => (
            <li key={signal.id}>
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
                extended={Boolean(signal.extended)}
                onExtend={() => extendSignal(signal.id)}
                onEnd={async () => {
                  const ok = await endSignal(signal.id)
                  if (ok) requestAnimationFrame(() => headingRef.current?.focus({ preventScroll: true }))
                  return ok
                }}
              >
                <SignalResponders signal={signal} />
              </MySignalCard>
            </li>
          ))}
        </ul>
      )
  } else {
    body =
      history.length === 0 ? (
        <div className="flex items-start gap-3 rounded-card bg-surface px-4 py-4" data-testid="me-signals-history-empty">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-subtle text-text-secondary">
            <History size={16} strokeWidth={1.5} aria-hidden />
          </span>
          <div className="min-w-0">
            <p className="text-sm font-medium">还没有历史信号</p>
            <p className="mt-0.5 text-xs text-text-secondary text-pretty">到期、结束或被隐藏的信号会自动放到这里。</p>
          </div>
        </div>
      ) : (
        <ul className="divide-y divide-line overflow-hidden rounded-card bg-surface" data-testid="me-signals-history">
          {history.map((signal) => (
            <li key={signal.id}>
              <PastSignalRow signal={signal} />
            </li>
          ))}
        </ul>
      )
  }

  return (
    <section aria-labelledby="me-signals" className="mt-8">
      <h2 ref={headingRef} id="me-signals" tabIndex={-1} className="mb-2 px-4 text-xs text-text-secondary outline-none">
        我发起的
      </h2>
      <Segmented
        kind="tab"
        labelledBy="me-signals"
        testId="me-signals-tabs"
        value={tab}
        onChange={selectTab}
        idOf={tabId}
        panelId={panelId}
        className="mb-3"
        options={[
          {
            value: 'live',
            testId: 'me-signals-tab-live',
            label: <SegmentCount label="进行中" count={loading ? null : live.length} />,
          },
          {
            value: 'history',
            testId: 'me-signals-tab-history',
            label: <SegmentCount label="历史信号" count={loading ? null : history.length} />,
          },
        ]}
      />
      <div id={panelId} role="tabpanel" aria-labelledby={tabId(tab)} data-testid={`me-signals-panel-${tab}`}>
        {body}
      </div>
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
    <article className="px-4 py-3" data-testid="me-history-signal" data-signal-id={signal.id}>
      <div className="mb-1 flex items-center gap-1.5">
        <SliceIcon slice={signal.slice} size={16} />
        <span className="text-xs text-text-secondary">{meta.name}</span>
        <span className="flex-1" />
        <span className="shrink-0 text-xs text-text-secondary tnum">
          {ENDED_LABEL[signal.status]} · {formatRecordTime(signal.endedAt ?? signal.expiresAt)}
        </span>
      </div>
      <p className="text-sm text-text-secondary [overflow-wrap:anywhere]">
        <GsEmojiText text={signal.note || signal.placeLabel} />
      </p>
      {signal.note ? <p className="mt-0.5 text-xs text-text-secondary [overflow-wrap:anywhere]">{signal.placeLabel}</p> : null}
    </article>
  )
}

/**
 * 分段标签「进行中 N」：加载期间先放一个占位短横（读屏不念），数字到了宽度不跳（design-v1.1-6b L-4）。
 * 文本内容与原来一致（「进行中 2」），既有断言不受影响。
 */
function SegmentCount({ label, count }: { label: string; count: number | null }) {
  return (
    <>
      {label}{' '}
      {count === null ? (
        <span aria-hidden className="inline-block min-w-[1ch] text-text-secondary">
          –
        </span>
      ) : (
        <span className="inline-block min-w-[1ch] tnum">{count}</span>
      )}
    </>
  )
}
