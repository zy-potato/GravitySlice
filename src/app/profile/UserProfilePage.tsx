import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import {
  ChevronLeft,
  CloudOff,
  Copy,
  Images,
  Lock,
  MoreHorizontal,
  QrCode,
  Star,
  UserX,
} from 'lucide-react'
import { clsx as cx } from 'clsx'
import { toast } from 'sonner'
import {
  data,
  isValidSliceId,
  normalizeSliceId,
  type PostView,
  type SocialRelation,
  type UserProfileView,
} from '@/data'
import { dmPath, dmPeerPath } from '@/app/messages/messagesHelpers'
import { PostFeed, PostFeedSkeleton } from '@/app/plaza/PostCard'
import { postPath } from '@/app/plaza/postLayout'
import { demoPostCityOf, invalidateFollowingCache, plazaSession, syncDemoPosts } from '@/app/plaza/plazaSession'
import { restoreLocalPostsOnce } from '@/app/plaza/localPosts'
import { usePostToggles, type PostPatch } from '@/app/plaza/usePostToggles'
import { storage } from '@/app/storage'
import { canHistoryBack, errorReason, prepareLocalSocialData } from '@/app/profile/profileHelpers'
import { copyText, userFollowsPath, userProfilePath } from '@/app/profile/profilePath'
import { persistLocalFollows } from '@/app/shell/identity'
import { useShell } from '@/app/shell/ShellContext'
import { Button } from '@/components/Button'
import { DemoBadge } from '@/components/DemoBadge'
import { EmptyState } from '@/components/EmptyState'
import { RelationBadges } from '@/components/RelationBadges'
import { VisitorAvatar } from '@/components/VisitorAvatar'
import { AuthDrawer, PostQuickMenuSheet, ProfileEditSheet, SafetyDrawer, ShareCardSheet } from '@/app/lazySheets'
import { buildProfileShareCard } from '@/lib/shareCard'
import { LazySheet } from '@/components/LazySheet'
import { useIdlePreload } from '@/components/lazyLoad'

type ProfileState =
  | { status: 'loading' }
  | { status: 'error'; reason: string }
  | { status: 'missing' }
  | {
      status: 'ready'
      profile: UserProfileView
      posts: PostView[]
      postsNextCursor: string | null
      loadingMore: boolean
      moreError: string | null
    }

const SLOW_MS = 300
/** 吸顶页头高（h-14） */
const HEADER_PX = 56
const press = 'transition-[transform,background-color,color] duration-press ease-soft active:scale-[0.97]'

function relationNoteOf(relation: SocialRelation): string | null {
  if (relation.isBuddy && relation.isMutual) return '你们已在广场互关 · 也是线下认证过的搭子'
  if (relation.isBuddy) return '你们已线下认证为搭子'
  if (relation.isMutual) return '已在广场互关'
  return null
}

/**
 * 个人主页（`/u/:sliceId`，DATA §33.3 & §33.5）：
 * 支持传入不可改引力号 `sliceId` 或访客 `id`（若已有正式引力号则自动 replace 规范路径）；
 * 展示个人名片、三项社交计数（关注/粉丝/互关）、关注/取关（非本人）或编辑/分享（本人）、公开帖子瀑布流/网格；
 * 拉黑或已注销统一呈现中性不可见态，不泄露原因。
 */
export function UserProfilePage() {
  useIdlePreload(SafetyDrawer.preload)
  const { sliceId: rawHandle = '' } = useParams()
  const {
    visitorId,
    me,
    account,
    location,
    blockTick,
    notifySocialChanged,
    applyAccount,
    switchAccountSession,
    isRegistered,
    requireRegistered,
    openPostComposer,
    composeFromPost,
  } = useShell()
  const navigate = useNavigate()
  const demoCityId = location.origin ? demoPostCityOf(location.origin.point) : null
  const originPoint = location.origin?.point ?? null

  const [state, setState] = useState<ProfileState>({ status: 'loading' })
  const [reloadTick, setReloadTick] = useState(0)
  /** C4：仅本人主页展示吸顶「帖子 / 收藏」双 Tab（他人主页绝不露出收藏） */
  const [profileTab, setProfileTab] = useState<'posts' | 'favorites'>('posts')
  const [favorites, setFavorites] = useState<
    | { status: 'idle' }
    | { status: 'loading' }
    | { status: 'error'; reason: string }
    | { status: 'ready'; items: PostView[] }
  >({ status: 'idle' })
  const [favoritesReloadTick, setFavoritesReloadTick] = useState(0)
  const postsTabRef = useRef<HTMLButtonElement>(null)
  const favoritesTabRef = useRef<HTMLButtonElement>(null)
  /** C1：主页卡片长按快捷菜单 */
  const [quickMenu, setQuickMenu] = useState<{ open: boolean; post: PostView | null }>({ open: false, post: null })
  const [followBusy, setFollowBusy] = useState(false)
  const [dmBusy, setDmBusy] = useState(false)
  const [authOpen, setAuthOpen] = useState(false)
  const [safetyOpen, setSafetyOpen] = useState(false)
  const [editOpen, setEditOpen] = useState(false)
  const [qrOpen, setQrOpen] = useState(false)
  const titleRef = useRef<HTMLHeadingElement>(null)
  /**
   * 页头标题跟随名片（V1.3-6b）：名片里已有大号昵称，页头再写一遍是重复；名片昵称滚出页头下沿后，
   * 页头标题再淡入。h1 始终在 DOM 里（换页焦点与读屏不受影响），只改透明度。
   */
  const [nameEl, setNameEl] = useState<HTMLElement | null>(null)
  const [nameScrolledAway, setNameScrolledAway] = useState(false)
  useEffect(() => {
    if (!nameEl) return
    const io = new IntersectionObserver(
      (entries) => {
        const entry = entries[entries.length - 1]
        if (entry) setNameScrolledAway(!entry.isIntersecting && entry.boundingClientRect.top < HEADER_PX)
      },
      { rootMargin: `-${HEADER_PX}px 0px 0px 0px` },
    )
    io.observe(nameEl)
    return () => io.disconnect()
  }, [nameEl])
  const canonicalSkipRef = useRef<{
    toHandle: string
    visitorId: string
    blockTick: number
    reloadTick: number
  } | null>(null)

  useEffect(() => {
    const trimmedHandle = rawHandle.trim()
    const skip = canonicalSkipRef.current
    if (
      skip &&
      skip.toHandle === trimmedHandle &&
      skip.visitorId === visitorId &&
      skip.blockTick === blockTick &&
      skip.reloadTick === reloadTick
    ) {
      canonicalSkipRef.current = null
      return
    }

    const queryHandle = isValidSliceId(trimmedHandle) ? normalizeSliceId(trimmedHandle) : trimmedHandle
    let alive = true
    const slow = setTimeout(() => {
      if (alive) setState({ status: 'loading' })
    }, SLOW_MS)

    const load = async () => {
      await prepareLocalSocialData(visitorId, originPoint, demoCityId)
      const profile = await data.getUserProfile(visitorId, queryHandle)
      if (!profile) return null
      const postsPage = await data.listUserPosts(visitorId, profile.visitor.id)
      return { profile, postsPage }
    }

    load()
      .then(
        (result) => {
          if (!alive) return
          if (!result) {
            setState({ status: 'missing' })
            return
          }
          const { profile, postsPage } = result
          if (profile.sliceId && trimmedHandle !== profile.sliceId) {
            canonicalSkipRef.current = {
              toHandle: profile.sliceId,
              visitorId,
              blockTick,
              reloadTick,
            }
            navigate(userProfilePath({ id: profile.visitor.id, sliceId: profile.sliceId }), { replace: true })
          }
          setState({
            status: 'ready',
            profile,
            posts: postsPage.items,
            postsNextCursor: postsPage.nextCursor,
            loadingMore: false,
            moreError: null,
          })
        },
        (error: unknown) => {
          if (!alive) return
          setState({ status: 'error', reason: errorReason(error, '网络开小差了，请稍后重试') })
        },
      )
      .finally(() => clearTimeout(slow))

    return () => {
      alive = false
      clearTimeout(slow)
    }
  }, [visitorId, rawHandle, demoCityId, originPoint, blockTick, reloadTick, navigate])

  const patchPost = useCallback((postId: string, patch: PostPatch) => {
    setState((prev) =>
      prev.status === 'ready'
        ? { ...prev, posts: prev.posts.map((item) => (item.id === postId ? patch(item) : item)) }
        : prev,
    )
    setFavorites((prev) =>
      prev.status === 'ready'
        ? { ...prev, items: prev.items.map((item) => (item.id === postId ? patch(item) : item)) }
        : prev,
    )
    if (plazaSession.lastList) {
      plazaSession.lastList = {
        ...plazaSession.lastList,
        items: plazaSession.lastList.items.map((item) => (item.id === postId ? patch(item) : item)),
      }
    }
  }, [])
  const { toggleLike, toggleFavorite } = usePostToggles(visitorId, patchPost)

  const profile = state.status === 'ready' ? state.profile : null
  // code-v1.4-6b M-5：核对当前展示资料即本人且与当前登录 visitorId 一致，防切号首拍误拉收藏
  const isMeProfile = Boolean(profile?.isMe && profile.visitor.id === visitorId)

  // 切到他人主页或换账号时重置为「帖子」Tab 并清空收藏缓存
  useEffect(() => {
    setProfileTab('posts')
    setFavorites({ status: 'idle' })
  }, [rawHandle, visitorId])

  // C4：本人主页切到「收藏」Tab 时按需加载收藏列表（他人主页永不请求）
  useEffect(() => {
    if (!isMeProfile || profileTab !== 'favorites') return
    let alive = true
    setFavorites((prev) => (prev.status === 'ready' ? prev : { status: 'loading' }))
    restoreLocalPostsOnce(visitorId)
      .then(() => {
        syncDemoPosts(demoCityId, storage.getDemoHidden())
        return data.listMarkedPosts(visitorId, 'favorited')
      })
      .then(
        (items) => {
          if (alive) setFavorites({ status: 'ready', items })
        },
        (error: unknown) => {
          if (alive) setFavorites({ status: 'error', reason: errorReason(error, '网络开小差了，请稍后重试') })
        },
      )
    return () => {
      alive = false
    }
  }, [isMeProfile, profileTab, visitorId, demoCityId, blockTick, favoritesReloadTick])

  const handleLongPress = useCallback((post: PostView) => {
    setQuickMenu({ open: true, post })
  }, [])

  const handleQuickShare = useCallback(async (post: PostView) => {
    const url = `${window.location.origin}${postPath(post.id)}`
    const ok = await copyText(url)
    if (ok) toast.success('帖子链接已复制', { id: 'post-quick-share' })
    else toast(url, { id: 'post-quick-share' })
  }, [])

  function handleProfileTabKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'ArrowRight' || event.key === 'End') {
      event.preventDefault()
      setProfileTab('favorites')
      favoritesTabRef.current?.focus()
    } else if (event.key === 'ArrowLeft' || event.key === 'Home') {
      event.preventDefault()
      setProfileTab('posts')
      postsTabRef.current?.focus()
    }
  }
  const profileVisitorId = profile?.visitor.id ?? ''
  const profileRelation = profile?.relation ?? null
  const relationsMap = useMemo(() => {
    if (!profileVisitorId || !profileRelation) return undefined
    return new Map<string, SocialRelation>([[profileVisitorId, profileRelation]])
  }, [profileVisitorId, profileRelation])

  function goBack() {
    if (canHistoryBack()) navigate(-1)
    else navigate('/plaza')
  }

  async function handleCopySliceId() {
    if (!profile?.sliceId) return
    const ok = await copyText(profile.sliceId)
    if (ok) toast.success('已复制引力号', { id: 'profile-copy-slice-id' })
    else toast(`引力号：${profile.sliceId}`, { id: 'profile-copy-slice-id' })
  }

  async function handleShareProfile() {
    if (!profile) return
    const url = `${window.location.origin}${userProfilePath({ id: profile.visitor.id, sliceId: profile.sliceId })}`
    const ok = await copyText(url)
    if (ok) {
      toast.success('主页链接已复制', { id: 'profile-share' })
    } else {
      toast(url, { id: 'profile-share' })
    }
  }

  // 游客先登录；续接只调 followToggleNow，避免闭包里升级前的 isRegistered 二次弹登录（design-v1.3-3 H-1）
  function handleFollowToggle() {
    if (!isRegistered) {
      requireRegistered(() => followToggleNow(), '登录后就能关注 TA。')
      return
    }
    void followToggleNow()
  }

  async function followToggleNow() {
    if (state.status !== 'ready' || followBusy) return
    const target = state.profile
    setFollowBusy(true)
    try {
      const result = target.relation.isFollowing
        ? await data.unfollowUser(visitorId, target.visitor.id)
        : await data.followUser(visitorId, target.visitor.id)
      persistLocalFollows()
      invalidateFollowingCache()
      notifySocialChanged()
      setState((prev) =>
        prev.status === 'ready' && prev.profile.visitor.id === result.targetVisitorId
          ? {
              ...prev,
              profile: {
                ...prev.profile,
                relation: result.relation,
                counts: result.targetCounts,
              },
            }
          : prev,
      )
    } catch (error) {
      toast.error(errorReason(error, '操作未成功，请稍后重试'), { id: 'profile-follow' })
    } finally {
      setFollowBusy(false)
    }
  }

  async function handleOpenDm() {
    if (state.status !== 'ready' || dmBusy) return
    const target = state.profile
    if (target.isMe || target.isDemo || !target.sliceId) return
    if (!account?.isRegistered || !account.sliceId) {
      toast.dismiss()
      setAuthOpen(true)
      return
    }
    if (account.status !== 'active') {
      toast.error('账号处于注销冷静期，撤销注销后才能发私信', { id: 'profile-dm' })
      return
    }
    setDmBusy(true)
    try {
      const peerState = await data.getDirectPeerState(visitorId, target.visitor.id)
      if (peerState.conversation) {
        navigate(dmPath(peerState.conversation.id))
      } else {
        navigate(dmPeerPath(target.visitor.id))
      }
    } catch (error) {
      toast.error(errorReason(error, '暂时打不开私信，请稍后重试'), { id: 'profile-dm' })
    } finally {
      setDmBusy(false)
    }
  }

  async function handleLoadMorePosts() {
    if (state.status !== 'ready' || !state.postsNextCursor || state.loadingMore) return
    const cursor = state.postsNextCursor
    const targetId = state.profile.visitor.id
    setState((prev) => (prev.status === 'ready' ? { ...prev, loadingMore: true, moreError: null } : prev))
    try {
      const page = await data.listUserPosts(visitorId, targetId, { cursor })
      setState((prev) => {
        if (prev.status !== 'ready' || prev.profile.visitor.id !== targetId) return prev
        const seen = new Set(prev.posts.map((p) => p.id))
        const appended = page.items.filter((item) => !seen.has(item.id))
        return {
          ...prev,
          posts: [...prev.posts, ...appended],
          postsNextCursor: page.nextCursor,
          loadingMore: false,
          moreError: null,
        }
      })
    } catch (error) {
      setState((prev) =>
        prev.status === 'ready'
          ? { ...prev, loadingMore: false, moreError: errorReason(error, '没加载出来，请稍后重试') }
          : prev,
      )
    }
  }

  const relationNote = profile && !profile.isMe ? relationNoteOf(profile.relation) : null
  const followsHandle = profile ? (profile.sliceId ?? profile.visitor.id) : ''
  const isSelfGuest = Boolean(profile && profile.isMe && !profile.sliceId)
  const canShowDm = Boolean(profile && !profile.isMe && !profile.isDemo && profile.sliceId)
  const titleShown = state.status !== 'loading' && (!profile || nameScrolledAway)

  return (
    <div data-testid="user-profile" aria-busy={state.status === 'loading'}>
      <header className="sticky top-0 z-20 flex h-14 items-center gap-2 border-b border-line bg-bg pr-2 pl-2">
        <button
          type="button"
          onClick={goBack}
          aria-label="返回"
          data-testid="profile-back"
          className={cx(
            'focus-ring flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-card text-text',
            press,
          )}
        >
          <ChevronLeft size={20} strokeWidth={1.5} aria-hidden />
        </button>
        <h1
          ref={titleRef}
          tabIndex={-1}
          className={cx(
            'min-w-0 flex-1 truncate text-base font-semibold outline-none transition-opacity duration-micro ease-soft',
            titleShown ? 'opacity-100' : 'opacity-0',
          )}
        >
          {profile ? profile.visitor.name : '个人主页'}
        </h1>
        {profile && !profile.isDemo ? (
          <button
            type="button"
            onClick={() => setQrOpen(true)}
            onPointerEnter={() => void ShareCardSheet.preload()}
            aria-label="分享二维码名片"
            aria-haspopup="dialog"
            data-testid="profile-qr-btn"
            className={cx(
              'focus-ring flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-card text-text-secondary hover:text-text',
              press,
            )}
          >
            <QrCode size={20} strokeWidth={1.5} aria-hidden />
          </button>
        ) : null}
        {profile && !profile.isMe ? (
          <button
            type="button"
            onClick={() => requireRegistered(() => setSafetyOpen(true), '登录后就能举报或拉黑。')}
            aria-label="更多"
            aria-haspopup="dialog"
            data-testid="profile-more"
            className={cx(
              'focus-ring flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-card text-text-secondary hover:text-text',
              press,
            )}
          >
            <MoreHorizontal size={20} strokeWidth={1.5} aria-hidden />
          </button>
        ) : null}
      </header>

      {state.status === 'loading' ? (
        <ProfileSkeleton />
      ) : state.status === 'error' ? (
        <div className="px-4 pt-4" data-testid="profile-error">
          <div className="rounded-card bg-surface">
            <EmptyState
              icon={CloudOff}
              title="主页没打开"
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
        </div>
      ) : state.status === 'missing' ? (
        <div className="px-4 pt-4" data-testid="profile-missing">
          <div className="rounded-card bg-surface">
            <EmptyState
              icon={UserX}
              titleClassName="break-keep"
              title="暂时看不到这个主页"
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
        <div className="px-4 pt-4">
          <section aria-label="用户资料" className="overflow-hidden rounded-card bg-surface">
            <div className="p-4">
              <div className="flex items-center gap-4">
                <VisitorAvatar
                  seed={state.profile.visitor.avatarSeed}
                  avatarUrl={state.profile.visitor.avatarUrl}
                  size={72}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                    <p
                      ref={setNameEl}
                      data-testid="profile-name"
                      className="min-w-0 text-lg font-semibold break-words text-balance"
                    >
                      {state.profile.visitor.name}
                    </p>
                    <RelationBadges
                      isBuddy={state.profile.relation.isBuddy}
                      isMutual={state.profile.relation.isMutual}
                    />
                    {state.profile.isDemo ? <DemoBadge /> : null}
                  </div>

                  {state.profile.sliceId ? (
                    <div className="mt-1 flex flex-wrap items-center gap-1">
                      <span data-testid="profile-slice-id" className="text-xs text-text-secondary tnum">
                        引力号：{state.profile.sliceId}
                      </span>
                      <button
                        type="button"
                        data-testid="profile-copy-slice-id"
                        aria-label={`复制引力号 ${state.profile.sliceId}`}
                        onClick={() => void handleCopySliceId()}
                        className="focus-ring -my-3 inline-flex min-h-11 min-w-11 scroll-mt-16 cursor-pointer items-center justify-center gap-1 rounded-card px-2 text-xs text-text-secondary transition-[color,transform] duration-press ease-soft hover:text-text active:scale-[0.97]"
                      >
                        <Copy size={14} strokeWidth={1.5} aria-hidden />
                        复制
                      </button>
                    </div>
                  ) : (
                    <p data-testid="profile-guest-hint" className="mt-1 text-xs text-text-secondary text-pretty">
                      {state.profile.isDemo ? '演示体验账号，暂未分配专属引力号' : '暂未升级正式账号，暂无专属引力号'}
                    </p>
                  )}
                </div>
              </div>

              {/* 简介占满整宽（不缩在头像右侧那一窄列里），手机上一行能多放约 5 个字 */}
              <p
                data-testid="profile-bio"
                className={cx(
                  'mt-4 [overflow-wrap:anywhere]',
                  state.profile.bio ? 'text-sm text-text' : 'text-xs text-text-secondary',
                )}
              >
                {state.profile.bio || (state.profile.isMe ? '还没有写简介，点「编辑资料」写一句' : '还没有写简介')}
              </p>
            </div>

            {state.profile.followListsHidden && !state.profile.isMe ? (
              <>
                <div className="grid grid-cols-3 divide-x divide-line border-t border-line">
                  {(
                    [
                      { testId: 'profile-count-following', label: '关注', count: state.profile.counts.followingCount },
                      { testId: 'profile-count-followers', label: '粉丝', count: state.profile.counts.followerCount },
                      { testId: 'profile-count-mutual', label: '互关', count: state.profile.counts.mutualCount },
                    ] as const
                  ).map((item) => (
                    <div
                      key={item.testId}
                      data-testid={item.testId}
                      className="flex min-h-11 flex-col items-center justify-center gap-0.5 px-2 py-2.5"
                    >
                      <span className="text-base font-semibold text-text tnum">{item.count}</span>
                      <span className="text-xs text-text-secondary">{item.label}</span>
                    </div>
                  ))}
                </div>
                <p
                  data-testid="profile-follows-hidden"
                  className="flex items-center justify-center gap-1.5 border-t border-line px-4 py-2 text-xs text-text-secondary"
                >
                  <Lock size={14} strokeWidth={1.5} className="shrink-0" aria-hidden />
                  <span>对方已隐藏关注和粉丝列表</span>
                </p>
              </>
            ) : (
              <div className="grid grid-cols-4 divide-x divide-line border-t border-line">
                {(
                  [
                    {
                      tab: 'following' as const,
                      testId: 'profile-count-following',
                      label: '关注',
                      count: state.profile.counts.followingCount,
                    },
                    {
                      tab: 'followers' as const,
                      testId: 'profile-count-followers',
                      label: '粉丝',
                      count: state.profile.counts.followerCount,
                    },
                    {
                      tab: 'mutual' as const,
                      testId: 'profile-count-mutual',
                      label: '互关',
                      count: state.profile.counts.mutualCount,
                    },
                  ] as const
                ).map((item) => (
                  <Link
                    key={item.testId}
                    to={userFollowsPath(followsHandle, item.tab, isSelfGuest)}
                    data-testid={item.testId}
                    className="focus-ring-inset flex min-h-11 scroll-mt-16 flex-col items-center justify-center gap-0.5 px-2 py-2.5 transition-[background-color,transform] duration-press ease-soft hover:bg-subtle active:scale-[0.98]"
                  >
                    <span className="text-base font-semibold text-text tnum">{item.count}</span>
                    <span className="text-xs text-text-secondary">{item.label}</span>
                  </Link>
                ))}
                {state.profile.isMe ? (
                  <Link
                    to="/me/footprint/buddies"
                    data-testid="profile-count-buddies"
                    className="focus-ring-inset flex min-h-11 scroll-mt-16 flex-col items-center justify-center gap-0.5 px-2 py-2.5 transition-[background-color,transform] duration-press ease-soft hover:bg-subtle active:scale-[0.98]"
                  >
                    <span className="text-base font-semibold text-text tnum">{state.profile.counts.buddyCount}</span>
                    <span className="text-xs text-text-secondary">搭子</span>
                  </Link>
                ) : (
                  <div
                    data-testid="profile-count-buddies"
                    className="flex min-h-11 flex-col items-center justify-center gap-0.5 px-2 py-2.5"
                  >
                    <span className="text-base font-semibold text-text tnum">{state.profile.counts.buddyCount}</span>
                    <span className="text-xs text-text-secondary">搭子</span>
                  </div>
                )}
              </div>
            )}

            <div className="border-t border-line p-4">
              {state.profile.isMe ? (
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    data-testid="profile-edit-btn"
                    aria-haspopup="dialog"
                    className="flex-1 scroll-mt-16"
                    onClick={() => requireRegistered(() => setEditOpen(true), '登录后就能编辑头像、代号与简介。')}
                  >
                    编辑资料
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    data-testid="profile-share-btn"
                    className="flex-1 scroll-mt-16"
                    onClick={() => void handleShareProfile()}
                  >
                    复制主页链接
                  </Button>
                </div>
              ) : (
                <div>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant={state.profile.relation.isFollowing ? 'secondary' : 'primary'}
                      data-testid="profile-follow-btn"
                      aria-pressed={state.profile.relation.isFollowing}
                      aria-disabled={followBusy || undefined}
                      aria-busy={followBusy || undefined}
                      onClick={() => void handleFollowToggle()}
                      className="flex-1 scroll-mt-16"
                    >
                      {state.profile.relation.isFollowing
                        ? state.profile.relation.isMutual
                          ? '互相关注'
                          : '已关注'
                        : state.profile.relation.isFollower
                          ? '回关'
                          : '关注'}
                    </Button>
                    {canShowDm ? (
                      <Button
                        type="button"
                        variant="secondary"
                        data-testid="profile-dm-btn"
                        aria-disabled={dmBusy || undefined}
                        aria-busy={dmBusy || undefined}
                        onClick={() => void handleOpenDm()}
                        className="flex-1 scroll-mt-16"
                      >
                        私信
                      </Button>
                    ) : null}
                  </div>
                  {relationNote ? (
                    <p
                      data-testid="profile-relation-note"
                      className="mt-3 text-center text-xs text-text-secondary text-pretty"
                    >
                      {relationNote}
                    </p>
                  ) : null}
                </div>
              )}
            </div>
          </section>

          <section
            aria-labelledby={
              state.profile.isMe
                ? profileTab === 'favorites'
                  ? 'profile-tab-favorites'
                  : 'profile-tab-posts'
                : 'profile-posts-heading'
            }
            className="mt-6"
          >
            {state.profile.isMe ? (
              <>
                {/* C4：自己个人主页「帖子 / 收藏」双 Tab 吸顶（实底 bg-bg 紧贴 h-14 页头，中性指示条，零毛玻璃） */}
                <div
                  role="tablist"
                  aria-label="主页内容"
                  data-testid="profile-tabs"
                  onKeyDown={handleProfileTabKeyDown}
                  className="sticky top-14 z-10 -mx-4 mb-3 flex border-b border-line bg-bg px-4"
                >
                  <button
                    ref={postsTabRef}
                    id="profile-tab-posts"
                    type="button"
                    role="tab"
                    aria-selected={profileTab === 'posts'}
                    aria-controls="profile-panel-posts"
                    tabIndex={profileTab === 'posts' ? 0 : -1}
                    data-testid="profile-tab-posts"
                    onClick={() => setProfileTab('posts')}
                    className={cx(
                      'focus-ring relative flex h-11 flex-1 cursor-pointer items-center justify-center gap-1.5 text-sm transition-colors duration-micro',
                      profileTab === 'posts' ? 'font-semibold text-text' : 'text-text-secondary hover:text-text',
                    )}
                  >
                    <span>帖子</span>
                    <span className="text-xs font-normal text-text-secondary tnum" data-testid="profile-post-count">
                      {state.profile.postCount}
                    </span>
                    {profileTab === 'posts' ? (
                      <span aria-hidden className="absolute right-6 bottom-0 left-6 h-0.5 rounded-full bg-text" />
                    ) : null}
                  </button>
                  <button
                    ref={favoritesTabRef}
                    id="profile-tab-favorites"
                    type="button"
                    role="tab"
                    aria-selected={profileTab === 'favorites'}
                    aria-controls="profile-panel-favorites"
                    tabIndex={profileTab === 'favorites' ? 0 : -1}
                    data-testid="profile-tab-favorites"
                    onClick={() => setProfileTab('favorites')}
                    className={cx(
                      'focus-ring relative flex h-11 flex-1 cursor-pointer items-center justify-center gap-1.5 text-sm transition-colors duration-micro',
                      profileTab === 'favorites' ? 'font-semibold text-text' : 'text-text-secondary hover:text-text',
                    )}
                  >
                    <span>收藏</span>
                    {favorites.status === 'ready' && favorites.items.length > 0 ? (
                      <span className="text-xs font-normal text-text-secondary tnum" data-testid="profile-favorites-count">
                        {favorites.items.length}
                      </span>
                    ) : null}
                    {profileTab === 'favorites' ? (
                      <span aria-hidden className="absolute right-6 bottom-0 left-6 h-0.5 rounded-full bg-text" />
                    ) : null}
                  </button>
                </div>

                {profileTab === 'posts' ? (
                  <div id="profile-panel-posts" role="tabpanel" aria-labelledby="profile-tab-posts">
                    {state.posts.length === 0 ? (
                      <div className="rounded-card bg-surface" data-testid="profile-posts-empty">
                        <EmptyState
                          icon={Images}
                          title="还没有公开帖子"
                          description="说说现在在做什么，附近的人能看到。"
                          action={
                            <Button variant="secondary" className="px-6" onClick={openPostComposer}>
                              发第一篇帖子
                            </Button>
                          }
                        />
                      </div>
                    ) : (
                      <>
                        <PostFeed
                          posts={state.posts}
                          relations={relationsMap}
                          onToggleLike={toggleLike}
                          onLongPress={handleLongPress}
                          showViews
                        />
                        {state.postsNextCursor ? (
                          <div className="mt-4">
                            {state.moreError ? (
                              <p role="alert" className="mb-2 text-center text-xs text-text-secondary">
                                {state.moreError}
                              </p>
                            ) : null}
                            <Button
                              type="button"
                              variant="secondary"
                              data-testid="profile-posts-load-more"
                              aria-busy={state.loadingMore || undefined}
                              aria-disabled={state.loadingMore || undefined}
                              onClick={() => void handleLoadMorePosts()}
                              className="w-full scroll-mt-16"
                            >
                              {state.loadingMore ? '正在加载…' : state.moreError ? '重试' : '加载更多帖子'}
                            </Button>
                          </div>
                        ) : null}
                      </>
                    )}
                  </div>
                ) : (
                  <div id="profile-panel-favorites" role="tabpanel" aria-labelledby="profile-tab-favorites" data-testid="profile-favorites-panel">
                    {favorites.status === 'idle' || favorites.status === 'loading' ? (
                      <PostFeedSkeleton label="正在加载收藏" />
                    ) : favorites.status === 'error' ? (
                      <div className="rounded-card bg-surface" data-testid="profile-favorites-error">
                        <EmptyState
                          icon={CloudOff}
                          title="收藏没加载出来"
                          description={favorites.reason}
                          action={
                            <Button
                              variant="secondary"
                              className="px-6"
                              onClick={() => setFavoritesReloadTick((n) => n + 1)}
                            >
                              重试
                            </Button>
                          }
                        />
                      </div>
                    ) : favorites.items.length === 0 ? (
                      <div className="rounded-card bg-surface" data-testid="profile-favorites-empty">
                        <EmptyState
                          icon={Star}
                          title="还没有收藏的帖子"
                          description="收藏夹只有你自己看得到，在广场或帖子里点收藏就会收在这里。"
                          action={
                            <Button variant="secondary" className="px-6" onClick={() => navigate('/plaza')}>
                              去广场逛逛
                            </Button>
                          }
                        />
                      </div>
                    ) : (
                      <PostFeed
                        posts={favorites.items}
                        onToggleLike={toggleLike}
                        onLongPress={handleLongPress}
                      />
                    )}
                  </div>
                )}
              </>
            ) : (
              <>
                {/* 区头与「我的」分组列表同一写法（13px 次级色、左缩 16）；篇数紧跟标题，他人主页绝不展示收藏 */}
                <h2 id="profile-posts-heading" className="mb-2 flex items-baseline gap-2 px-4 text-xs text-text-secondary">
                  <span>公开帖子</span>
                  <span className="tnum">
                    <span data-testid="profile-post-count">{state.profile.postCount}</span>
                    <span className="sr-only"> 篇</span>
                  </span>
                </h2>

                {state.posts.length === 0 ? (
                  <div className="rounded-card bg-surface" data-testid="profile-posts-empty">
                    <EmptyState
                      icon={Images}
                      title="还没有公开帖子"
                      description="对方还没有在广场发过帖子。"
                    />
                  </div>
                ) : (
                  <>
                    <PostFeed
                      posts={state.posts}
                      relations={relationsMap}
                      onToggleLike={toggleLike}
                      onLongPress={handleLongPress}
                    />
                    {state.postsNextCursor ? (
                      <div className="mt-4">
                        {state.moreError ? (
                          <p role="alert" className="mb-2 text-center text-xs text-text-secondary">
                            {state.moreError}
                          </p>
                        ) : null}
                        <Button
                          type="button"
                          variant="secondary"
                          data-testid="profile-posts-load-more"
                          aria-busy={state.loadingMore || undefined}
                          aria-disabled={state.loadingMore || undefined}
                          onClick={() => void handleLoadMorePosts()}
                          className="w-full scroll-mt-16"
                        >
                          {state.loadingMore ? '正在加载…' : state.moreError ? '重试' : '加载更多帖子'}
                        </Button>
                      </div>
                    ) : null}
                  </>
                )}
              </>
            )}
          </section>
        </div>
      )}

      <LazySheet open={quickMenu.open}>
        <PostQuickMenuSheet
          open={quickMenu.open}
          onOpenChange={(open) => setQuickMenu((prev) => ({ ...prev, open }))}
          post={quickMenu.post}
          onToggleLike={(post) => void toggleLike(post)}
          onToggleFavorite={(post) => void toggleFavorite(post)}
          onConvertToSignal={(post) => composeFromPost(post)}
          onShare={(post) => void handleQuickShare(post)}
          onEdit={(post) => navigate(postPath(post.id))}
        />
      </LazySheet>

      <LazySheet open={safetyOpen}>
        <SafetyDrawer
          open={safetyOpen}
          onOpenChange={setSafetyOpen}
          target={
            profile && !profile.isMe
              ? {
                  kind: 'visitor',
                  name: profile.visitor.name,
                  avatarSeed: profile.visitor.avatarSeed,
                  avatarUrl: profile.visitor.avatarUrl,
                  isDemo: profile.isDemo,
                  subtitle: profile.sliceId
                    ? `引力号：${profile.sliceId}`
                    : profile.isDemo
                      ? '演示用户'
                      : '广场用户',
                  visitorId: profile.visitor.id,
                }
              : null
          }
          returnFallback={() => titleRef.current}
          onBlocked={() => {
            if (!profile) return
            if (plazaSession.lastList) {
              plazaSession.lastList = {
                ...plazaSession.lastList,
                items: plazaSession.lastList.items.filter((item) => item.author.id !== profile.visitor.id),
              }
            }
            setState({ status: 'missing' })
          }}
        />
      </LazySheet>

      {/* 本人「编辑资料」就地打开（DATA §39.3）：保存后同步外壳账号并重取主页，名片即时换新 */}
      <LazySheet open={editOpen}>
        <ProfileEditSheet
          open={editOpen}
          onOpenChange={setEditOpen}
          visitorId={visitorId}
          me={me}
          account={account}
          onSaved={(updated) => {
            applyAccount(updated)
            setReloadTick((tick) => tick + 1)
          }}
        />
      </LazySheet>

      <LazySheet open={authOpen}>
        <AuthDrawer
          open={authOpen}
          onOpenChange={setAuthOpen}
          target={{ mode: 'upgrade' }}
          visitorId={visitorId}
          currentName={me.name}
          descriptionHint="升级正式账号后才能发私信。"
          onAccountUpdated={applyAccount}
          onAuthenticated={switchAccountSession}
        />
      </LazySheet>

      <LazySheet open={qrOpen}>
        <ShareCardSheet
          open={qrOpen}
          onOpenChange={setQrOpen}
          payload={
            profile
              ? buildProfileShareCard({
                  origin: window.location.origin,
                  path: userProfilePath({ id: profile.visitor.id, sliceId: profile.sliceId }),
                  name: profile.visitor.name,
                  sliceId: profile.sliceId,
                  bio: profile.bio,
                  avatarUrl: profile.visitor.avatarUrl ?? null,
                })
              : null
          }
        />
      </LazySheet>
    </div>
  )
}

function ProfileSkeleton() {
  return (
    <div role="status" aria-label="正在加载个人主页" data-testid="profile-skeleton" className="px-4 pt-4">
      <div className="motion-safe:animate-pulse overflow-hidden rounded-card bg-surface">
        <div className="p-4">
          <div className="flex items-center gap-4">
            <span className="size-18 shrink-0 rounded-full bg-subtle" />
            <div className="flex flex-1 flex-col gap-2">
              <span className="h-6 w-28 rounded-full bg-subtle" />
              <span className="h-4 w-36 rounded-full bg-subtle" />
            </div>
          </div>
          <span className="mt-4 block h-4 w-4/5 rounded-full bg-subtle" />
        </div>
        <div className="grid grid-cols-3 border-t border-line py-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex flex-col items-center gap-1.5">
              <span className="h-4 w-8 rounded-full bg-subtle" />
              <span className="h-3 w-8 rounded-full bg-subtle" />
            </div>
          ))}
        </div>
        <div className="border-t border-line p-4">
          <span className="block h-11 w-full rounded-card bg-subtle" />
        </div>
      </div>
      <div className="mt-6">
        <PostFeedSkeleton label="正在加载公开帖子" />
      </div>
    </div>
  )
}
