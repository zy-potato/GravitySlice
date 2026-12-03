import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { ChevronLeft, CloudOff, Lock, UserCheck, UserPlus, UserX, Users } from 'lucide-react'
import { clsx as cx } from 'clsx'
import { toast } from 'sonner'
import {
  data,
  isValidSliceId,
  normalizeSliceId,
  type FollowItemView,
  type FollowTab,
  type SocialCounts,
  type UserProfileView,
} from '@/data'
import { demoPostCityOf, invalidateFollowingCache } from '@/app/plaza/plazaSession'
import { FollowPillButton } from '@/app/profile/FollowPillButton'
import { canHistoryBack, errorReason, prepareLocalSocialData } from '@/app/profile/profileHelpers'
import { userFollowsPath, userProfilePath } from '@/app/profile/profilePath'
import { persistLocalFollows } from '@/app/shell/identity'
import { useShell } from '@/app/shell/ShellContext'
import { Button } from '@/components/Button'
import { DemoBadge } from '@/components/DemoBadge'
import { EmptyState } from '@/components/EmptyState'
import { RelationBadges } from '@/components/RelationBadges'
import { VisitorAvatar } from '@/components/VisitorAvatar'

const TABS: readonly { value: FollowTab; label: string; testId: string }[] = [
  { value: 'following', label: '关注', testId: 'follows-tab-following' },
  { value: 'followers', label: '粉丝', testId: 'follows-tab-followers' },
  { value: 'mutual', label: '互关', testId: 'follows-tab-mutual' },
]

type ListState =
  | { status: 'loading' }
  | { status: 'error'; reason: string }
  | { status: 'missing' }
  | {
      status: 'ready'
      tab: FollowTab
      profile: UserProfileView
      counts: SocialCounts
      items: FollowItemView[]
      nextCursor: string | null
      hidden: boolean
      loadingMore: boolean
      moreError: string | null
    }

const SLOW_MS = 300
const press = 'transition-[transform,background-color,color] duration-press ease-soft active:scale-[0.97]'

function parseTab(raw: string | null): FollowTab {
  if (raw === 'followers' || raw === 'mutual') return raw
  return 'following'
}

function countOfTab(counts: SocialCounts, tab: FollowTab): number {
  if (tab === 'following') return counts.followingCount
  if (tab === 'followers') return counts.followerCount
  return counts.mutualCount
}

/**
 * 关注 / 粉丝 / 互关列表页（`/u/:sliceId/follows` 与 `/me/follows`，DATA §33.3 & §33.5）：
 * 吸顶页头 + 三 Tab 中性指示栏（支持方向键与 Home/End 键盘导航，同步 `?tab=`）+ 列表项就地关注/回关/取关。
 */
export function FollowListPage({ selfMode = false }: { selfMode?: boolean }) {
  const { sliceId: rawHandle = '' } = useParams()
  const [searchParams, setSearchParams] = useSearchParams()
  const activeTab = parseTab(searchParams.get('tab'))
  const { visitorId, location, blockTick, notifySocialChanged, isRegistered, requireRegistered } = useShell()
  const navigate = useNavigate()
  const demoCityId = location.origin ? demoPostCityOf(location.origin.point) : null
  const originPoint = location.origin?.point ?? null

  const baseId = useId()
  const panelId = `${baseId}-panel`
  const tabId = (tab: FollowTab) => `${baseId}-tab-${tab}`
  const tabRefs = useRef(new Map<FollowTab, HTMLButtonElement>())

  const [state, setState] = useState<ListState>({ status: 'loading' })
  const [reloadTick, setReloadTick] = useState(0)
  const [busyIds, setBusyIds] = useState<ReadonlySet<string>>(() => new Set())
  const canonicalRedirectRef = useRef<{
    viewerId: string
    handle: string
    tab: FollowTab
    blockTick: number
    reloadTick: number
  } | null>(null)

  const trimmedRaw = rawHandle.trim()
  const normalizedSlice = normalizeSliceId(trimmedRaw)
  const queryHandle = !selfMode && isValidSliceId(normalizedSlice) ? normalizedSlice : trimmedRaw
  const effectiveHandle = selfMode ? visitorId : queryHandle

  useEffect(() => {
    const redirected = canonicalRedirectRef.current
    if (
      redirected &&
      redirected.viewerId === visitorId &&
      redirected.handle === trimmedRaw &&
      redirected.tab === activeTab &&
      redirected.blockTick === blockTick &&
      redirected.reloadTick === reloadTick
    ) {
      canonicalRedirectRef.current = null
      return
    }
    canonicalRedirectRef.current = null

    let alive = true
    const tab = activeTab
    const slow = setTimeout(() => {
      if (alive) setState({ status: 'loading' })
    }, SLOW_MS)

    const load = async () => {
      await prepareLocalSocialData(visitorId, originPoint, demoCityId)
      const profile = await data.getUserProfile(visitorId, effectiveHandle)
      if (!profile) return null
      const page = await data.listFollows(visitorId, profile.visitor.id, tab)
      return { profile, page }
    }

    load()
      .then(
        (result) => {
          if (!alive) return
          if (!result) {
            setState({ status: 'missing' })
            return
          }
          const { profile, page } = result
          if (!selfMode && profile.sliceId && trimmedRaw !== profile.sliceId) {
            canonicalRedirectRef.current = {
              viewerId: visitorId,
              handle: profile.sliceId,
              tab,
              blockTick,
              reloadTick,
            }
            navigate(userFollowsPath(profile.sliceId, tab), { replace: true })
          }
          setState({
            status: 'ready',
            tab,
            profile,
            counts: profile.counts,
            items: page.items,
            nextCursor: page.nextCursor,
            hidden: Boolean(page.hidden) || (!profile.isMe && profile.followListsHidden),
            loadingMore: false,
            moreError: null,
          })
        },
        (error: unknown) => {
          if (!alive) return
          setState({ status: 'error', reason: errorReason(error) })
        },
      )
      .finally(() => clearTimeout(slow))

    return () => {
      alive = false
      clearTimeout(slow)
    }
  }, [
    visitorId,
    effectiveHandle,
    trimmedRaw,
    selfMode,
    activeTab,
    demoCityId,
    originPoint,
    blockTick,
    reloadTick,
    navigate,
  ])

  function selectTab(nextTab: FollowTab) {
    if (nextTab === activeTab) return
    setSearchParams({ tab: nextTab }, { replace: true })
  }

  function handleTabKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const index = TABS.findIndex((t) => t.value === activeTab)
    const last = TABS.length - 1
    let nextIndex = -1
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      nextIndex = index === last ? 0 : index + 1
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      nextIndex = index === 0 ? last : index - 1
    } else if (event.key === 'Home') {
      nextIndex = 0
    } else if (event.key === 'End') {
      nextIndex = last
    }
    const target = TABS[nextIndex]
    if (!target) return
    event.preventDefault()
    selectTab(target.value)
    tabRefs.current.get(target.value)?.focus()
  }

  function goBack() {
    if (canHistoryBack()) {
      navigate(-1)
      return
    }
    if (selfMode) {
      navigate('/me')
      return
    }
    if (state.status === 'ready') {
      navigate(userProfilePath({ id: state.profile.visitor.id, sliceId: state.profile.sliceId }))
      return
    }
    navigate('/plaza')
  }

  // 游客先登录；续接只调 toggleFollowItemNow，避免闭包里升级前的 isRegistered 二次弹登录（design-v1.3-3 H-1）
  function handleToggleFollow(item: FollowItemView) {
    if (!isRegistered) {
      requireRegistered(() => void toggleFollowItemNow(item), '登录后就能关注。')
      return
    }
    void toggleFollowItemNow(item)
  }

  async function toggleFollowItemNow(item: FollowItemView) {
    const targetId = item.user.id
    if (busyIds.has(targetId) || state.status !== 'ready') return
    setBusyIds((prev) => new Set(prev).add(targetId))
    try {
      const result = item.relation.isFollowing
        ? await data.unfollowUser(visitorId, targetId)
        : await data.followUser(visitorId, targetId)
      persistLocalFollows()
      invalidateFollowingCache()
      notifySocialChanged()
      setState((prev) => {
        if (prev.status !== 'ready') return prev
        return {
          ...prev,
          counts: prev.profile.isMe ? result.viewerCounts : prev.counts,
          items: prev.items.map((row) =>
            row.user.id === targetId ? { ...row, relation: result.relation } : row,
          ),
        }
      })
    } catch (error) {
      toast.error(errorReason(error, '操作未成功，请稍后重试'), { id: 'follow-row-action' })
    } finally {
      setBusyIds((prev) => {
        const next = new Set(prev)
        next.delete(targetId)
        return next
      })
    }
  }

  async function handleLoadMore() {
    if (state.status !== 'ready' || state.tab !== activeTab || !state.nextCursor || state.loadingMore) return
    const cursor = state.nextCursor
    const targetId = state.profile.visitor.id
    const tab = state.tab
    setState((prev) =>
      prev.status === 'ready' && prev.tab === tab ? { ...prev, loadingMore: true, moreError: null } : prev,
    )
    try {
      const page = await data.listFollows(visitorId, targetId, tab, { cursor })
      setState((prev) => {
        if (prev.status !== 'ready' || prev.profile.visitor.id !== targetId || prev.tab !== tab) return prev
        const seen = new Set(prev.items.map((item) => item.user.id))
        const appended = page.items.filter((item) => !seen.has(item.user.id))
        return {
          ...prev,
          items: [...prev.items, ...appended],
          nextCursor: page.nextCursor,
          loadingMore: false,
          moreError: null,
        }
      })
    } catch (error) {
      setState((prev) =>
        prev.status === 'ready' && prev.profile.visitor.id === targetId && prev.tab === tab
          ? { ...prev, loadingMore: false, moreError: errorReason(error, '没加载出来，请稍后重试') }
          : prev,
      )
    }
  }

  const profile = state.status === 'ready' ? state.profile : null
  const isMe = selfMode || Boolean(profile?.isMe)
  const titleText = isMe ? '我的关系' : (profile?.visitor.name ?? '关注列表')
  const counts = state.status === 'ready' ? state.counts : null

  return (
    <div data-testid="follows-page" aria-busy={state.status === 'loading'}>
      <header className="sticky top-0 z-20 flex h-14 items-center gap-2 border-b border-line bg-bg pr-4 pl-2">
        <button
          type="button"
          onClick={goBack}
          aria-label="返回"
          data-testid="follows-back"
          className={cx(
            'focus-ring flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-card text-text',
            press,
          )}
        >
          <ChevronLeft size={20} strokeWidth={1.5} aria-hidden />
        </button>
        <h1 tabIndex={-1} className="min-w-0 flex-1 truncate text-base font-semibold outline-none">
          {titleText}
        </h1>
      </header>

      {state.status === 'missing' ? (
        <div className="px-4 pt-4" data-testid="follows-missing">
          <div className="rounded-card bg-surface">
            <EmptyState
              icon={UserX}
              titleClassName="break-keep"
              title="暂时看不到这个列表"
              description="这个用户可能已注销，或者当前内容不可查看。"
              action={
                <Button variant="secondary" className="px-6" onClick={() => navigate('/plaza', { replace: true })}>
                  回到广场
                </Button>
              }
            />
          </div>
        </div>
      ) : (
        <>
          <div
            role="tablist"
            aria-label="关系列表"
            data-testid="follows-tabs"
            onKeyDown={handleTabKeyDown}
            className="flex border-b border-line bg-bg px-2 pt-1"
          >
            {TABS.map((tab) => {
              const active = tab.value === activeTab
              const count = counts ? countOfTab(counts, tab.value) : null
              return (
                <button
                  key={tab.value}
                  ref={(node) => {
                    if (node) tabRefs.current.set(tab.value, node)
                    else tabRefs.current.delete(tab.value)
                  }}
                  id={tabId(tab.value)}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  aria-controls={panelId}
                  tabIndex={active ? 0 : -1}
                  data-testid={tab.testId}
                  onClick={() => selectTab(tab.value)}
                  className={cx(
                    'focus-ring relative flex h-11 flex-1 scroll-mt-16 cursor-pointer items-center justify-center gap-1.5 rounded-card px-2 text-sm transition-colors duration-micro',
                    active ? 'font-medium text-text' : 'text-text-secondary hover:text-text',
                  )}
                >
                  <span>{tab.label}</span>
                  {count !== null ? <span className="text-xs tnum">{count}</span> : null}
                  {active ? (
                    <span aria-hidden className="absolute right-4 bottom-0 left-4 h-0.5 rounded-full bg-text" />
                  ) : null}
                </button>
              )
            })}
          </div>

          <div
            id={panelId}
            role="tabpanel"
            aria-labelledby={tabId(activeTab)}
            className="px-4 pt-4"
          >
            {state.status === 'loading' ? (
              <FollowListSkeleton />
            ) : state.status === 'error' ? (
              <div className="rounded-card bg-surface" data-testid="follows-error">
                <EmptyState
                  icon={CloudOff}
                  title="列表没加载出来"
                  description={state.reason}
                  action={
                    <Button
                      variant="secondary"
                      className="px-6"
                      onClick={() => {
                        setState({ status: 'loading' })
                        setReloadTick((tick) => tick + 1)
                      }}
                    >
                      重试
                    </Button>
                  }
                />
              </div>
            ) : state.hidden ? (
              <div className="rounded-card bg-surface" data-testid="follows-hidden">
                <EmptyState
                  icon={Lock}
                  title="对方已隐藏关注和粉丝列表"
                  description="对方设置了隐私保护，暂不公开具体名单。"
                  action={
                    <Button
                      variant="secondary"
                      className="px-6"
                      onClick={() =>
                        navigate(userProfilePath({ id: state.profile.visitor.id, sliceId: state.profile.sliceId }))
                      }
                    >
                      返回主页
                    </Button>
                  }
                />
              </div>
            ) : state.items.length === 0 ? (
              <FollowEmptyState tab={activeTab} isMe={isMe} onGoPlaza={() => navigate('/plaza')} />
            ) : (
              <>
                <ul
                  data-testid="follows-list"
                  className="divide-y divide-line overflow-hidden rounded-card bg-surface"
                >
                  {state.items.map((item) => {
                    const isSelfRow = item.user.id === visitorId
                    const subline = item.user.sliceId
                      ? item.bio
                        ? `${item.user.sliceId} · ${item.bio}`
                        : `引力号：${item.user.sliceId}`
                      : item.bio || '未设简介'
                    return (
                      <li
                        key={item.user.id}
                        data-testid="follow-row"
                        data-visitor-id={item.user.id}
                        className="flex min-h-14 items-center gap-3 px-4 py-3"
                      >
                        <Link
                          to={userProfilePath(item.user)}
                          data-testid="follow-row-link"
                          className="focus-ring flex min-h-11 min-w-0 flex-1 scroll-mt-16 items-center gap-3 rounded-card transition-transform duration-press ease-soft active:scale-[0.99]"
                        >
                          <VisitorAvatar
                            seed={item.user.avatarSeed}
                            avatarUrl={item.user.avatarUrl}
                            size={40}
                          />
                          <span className="min-w-0 flex-1">
                            <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1">
                              <span className="min-w-[3.5em] max-w-full text-sm font-medium text-text">
                                <span className="block truncate">{item.user.name}</span>
                              </span>
                              <RelationBadges
                                isBuddy={item.relation.isBuddy}
                                isMutual={item.relation.isMutual}
                              />
                              {item.user.isDemo ? <DemoBadge /> : null}
                            </span>
                            <span
                              className={cx(
                                'mt-0.5 block truncate text-xs text-text-secondary',
                                item.user.sliceId && 'tnum',
                              )}
                            >
                              {subline}
                            </span>
                          </span>
                        </Link>
                        {!isSelfRow ? (
                          <FollowPillButton
                            testId="follow-row-action"
                            className="scroll-mt-16"
                            relation={item.relation}
                            busy={busyIds.has(item.user.id)}
                            targetName={item.user.name}
                            onClick={() => void handleToggleFollow(item)}
                          />
                        ) : null}
                      </li>
                    )
                  })}
                </ul>
                {state.nextCursor ? (
                  <div className="mt-4">
                    {state.moreError ? (
                      <p role="alert" className="mb-2 text-center text-xs text-text-secondary">
                        {state.moreError}
                      </p>
                    ) : null}
                    <Button
                      type="button"
                      variant="secondary"
                      data-testid="follows-load-more"
                      aria-busy={state.loadingMore || undefined}
                      aria-disabled={state.loadingMore || undefined}
                      onClick={() => void handleLoadMore()}
                      className="w-full scroll-mt-16"
                    >
                      {state.loadingMore ? '正在加载…' : state.moreError ? '重试' : '加载更多'}
                    </Button>
                  </div>
                ) : null}
              </>
            )}
          </div>
        </>
      )}
    </div>
  )
}

function FollowEmptyState({
  tab,
  isMe,
  onGoPlaza,
}: {
  tab: FollowTab
  isMe: boolean
  onGoPlaza: () => void
}) {
  const config =
    tab === 'following'
      ? {
          icon: UserPlus,
          title: isMe ? '还没有关注任何人' : '还没有关注别人',
          description: isMe
            ? '在广场看到喜欢的内容，点进主页就能关注对方。'
            : '去广场逛逛，看看大家在分享什么。',
        }
      : tab === 'followers'
        ? {
            icon: Users,
            title: '还没有粉丝',
            description: isMe ? '在广场分享几条生活切片，同频的人会关注你。' : '目前还没有人关注这位用户。',
          }
        : {
            icon: UserCheck,
            title: '还没有互关',
            description: '你关注了对方、对方也回关你之后，会出现在这里。',
          }

  return (
    <div className="rounded-card bg-surface" data-testid="follows-empty">
      <EmptyState
        icon={config.icon}
        title={config.title}
        description={config.description}
        action={
          isMe && tab === 'following' ? (
            <Button variant="secondary" className="px-6" onClick={onGoPlaza}>
              去广场看看
            </Button>
          ) : undefined
        }
      />
    </div>
  )
}

function FollowListSkeleton() {
  return (
    <div
      role="status"
      aria-label="正在加载关系列表"
      data-testid="follows-skeleton"
      className="divide-y divide-line overflow-hidden rounded-card bg-surface"
    >
      {[0, 1, 2].map((i) => (
        <div key={i} className="flex motion-safe:animate-pulse items-center gap-3 px-4 py-3">
          <span className="size-10 shrink-0 rounded-full bg-subtle" />
          <div className="flex flex-1 flex-col gap-2">
            <span className="h-3.5 w-24 rounded-full bg-subtle" />
            <span className="h-3 w-40 rounded-full bg-subtle" />
          </div>
          <span className="h-8 w-16 shrink-0 rounded-full bg-subtle" />
        </div>
      ))}
    </div>
  )
}
