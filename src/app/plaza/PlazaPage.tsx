import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { clsx as cx } from 'clsx'
import { ArrowUp, CloudOff, ImagePlus, Images, RefreshCw, Search, Sparkles, Users } from 'lucide-react'
import { toast } from 'sonner'
import {
  DataError,
  MAX_ACTIVE_SIGNALS,
  data,
  fetchPlazaCollections,
  type PlazaCollectionView,
  type PostView,
  type SliceKey,
} from '@/data'
import { snapToGrid } from '@/lib/grid'
import { findCity } from '@/lib/places'
import { storage } from '@/app/storage'
import { useDataMode } from '@/app/dataMode'
import { persistLocalSession, persistPostConversions } from '@/app/plaza/localPosts'
import { categoryLabel } from '@/app/plaza/categories'
import { PlazaFilters } from '@/app/plaza/PlazaFilters'
import { PostFeedSkeleton } from '@/app/plaza/PostCard'
import { PlazaFeedList } from '@/app/plaza/VirtualPostFeed'
import {
  demoPostCityOf,
  listKey,
  plazaSession,
  type PlazaFilters as Filters,
} from '@/app/plaza/plazaSession'
import { usePlazaFeed, type PlazaFeed } from '@/app/plaza/usePlazaFeed'
import { usePostToggles, type PostPatch } from '@/app/plaza/usePostToggles'
import { useSocialRelations } from '@/app/profile/useSocialRelations'
import { copyText } from '@/app/profile/profilePath'
import { firstLine, postPath } from '@/app/plaza/postLayout'
import { noteOf, planSignalFromPost, sliceGateOf } from '@/app/shell/postSignal'
import type { SafetyTarget } from '@/app/shell/SafetyDrawer'
import { useShell } from '@/app/shell/ShellContext'
import { useTabReselect } from '@/app/shell/tabReselect'
import { signalsOf } from '@/app/shell/useMySignals'
import { BackToTop } from '@/components/BackToTop'
import { Button } from '@/components/Button'
import { EmptyState } from '@/components/EmptyState'
import { scrollBehavior } from '@/components/motionPreference'
import { PageHeader } from '@/components/PageHeader'
import { PullToRefreshIndicator } from '@/components/PullToRefreshIndicator'
import { usePullToRefresh } from '@/components/usePullToRefresh'
import { SwitchRow } from '@/components/SwitchRow'
import { ACTION_TOAST_STYLE } from '@/components/toast-styles'
import { PostComposer, PostQuickMenuSheet, SafetyDrawer } from '@/app/lazySheets'
import { LazySheet } from '@/components/LazySheet'

/** 仅开发环境：?simulate=signal-fail 用于测试补发信号，生产构建恒为 null（?simulate=error 见 usePlazaFeed） */
function readSimulate(): string | null {
  if (!import.meta.env.DEV) return null
  return new URLSearchParams(window.location.search).get('simulate')
}

function reasonOf(error: unknown): string {
  return error instanceof DataError ? error.reason : '网络开小差了，请稍后重试'
}

/** 从详情返回时等虚拟列表挂上目标卡片的最多帧数 */
const RETURN_FOCUS_FRAMES = 10
/** 找到卡片后再校正位置的帧数 */
const RETURN_SETTLE_FRAMES = 4

function cardOf(postId: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-testid="post-card"][data-post-id="${CSS.escape(postId)}"]`)
}

/**
 * 广场（`/plaza`，DATA §20.5）：图文帖子列表。手机双列瀑布流、≥768 卡片网格（PostFeed）；
 * 四频道（发现 / 关注 / 同城 / 引力精选）+ 城市 / 最新最热 + 内容分区筛选（契约 v1.3-4 §1–§2）；「发帖」在标题行右侧（中性按钮，和外壳的「发起」信号分开，见 DESIGN §8.1）。
 * local 模式帖子与图片只在本机；site 模式帖子在站点上，演示帖仍只在本机生成（DATA §29.2）。
 */
export function PlazaPage() {
  const {
    visitorId,
    location,
    mySignals,
    addMySignal,
    setSlice,
    composeFromPost,
    openPostComposer,
    blockTick,
    socialTick,
  } = useShell()
  const navigate = useNavigate()
  const originCityId = location.origin?.city?.id ?? null
  /** 演示帖按哪个城市建：与附近页同一套规则（demoPostCityOf），不用上面这个筛选缺省值 */
  const demoCityId = location.origin ? demoPostCityOf(location.origin.point) : null

  const [filters, setFilters] = useState<Filters>(
    () => plazaSession.filters ?? { tab: 'local', cityId: originCityId, category: null, sort: 'latest' },
  )
  const [cityTouched, setCityTouched] = useState(plazaSession.cityTouched)
  // 城市默认跟着原点走（原点晚到、或在别处换了位置）；用户自己选过城市就不再跟
  const [seenOriginCity, setSeenOriginCity] = useState(originCityId)
  if (seenOriginCity !== originCityId) {
    setSeenOriginCity(originCityId)
    if (!cityTouched) setFilters((prev) => ({ ...prev, cityId: originCityId }))
  }
  useEffect(() => {
    plazaSession.filters = filters
    plazaSession.cityTouched = cityTouched
  }, [filters, cityTouched])

  const isApi = useDataMode() === 'api'
  const [collections, setCollections] = useState<PlazaCollectionView[]>([])
  // P7 专题条只在「引力精选」频道顶部出现：第一次切到精选才取，取到后本次挂载内复用（code-v1.3-4b 低 4）
  const wantCollections = isApi && filters.tab === 'featured'
  const [collectionsAsked, setCollectionsAsked] = useState(false)
  if (wantCollections && !collectionsAsked) setCollectionsAsked(true)
  useEffect(() => {
    if (!isApi || !collectionsAsked) return
    let alive = true
    void fetchPlazaCollections('api').then((items) => {
      if (alive) setCollections(items)
    })
    return () => {
      alive = false
    }
  }, [isApi, collectionsAsked])
  const [demoHidden, setDemoHidden] = useState(storage.getDemoHidden)
  const effectiveDemoHidden = isApi ? false : demoHidden
  const [reloadTick, setReloadTick] = useState(0)
  // 列表、翻页与刷新（DATA §40.2）：拉黑 / 关注变化 / 刚发了帖都会作废当前列表并重取第一页
  const feed = usePlazaFeed({
    visitorId,
    filters,
    demoHidden: effectiveDemoHidden,
    demoCityId,
    epoch: `${reloadTick}|${blockTick}|${socialTick}`,
  })
  // 在顶部再点底栏 / 侧栏「广场」触发刷新；滚远时由 AppShell 平滑回顶不重请求（V1.4-3 F5）
  useTabReselect('plaza', feed.refresh)
  const [freshId, setFreshId] = useState<string | null>(null)
  const [composeOpen, setComposeOpen] = useState(false)
  /** 打开发帖抽屉的时刻：「同时发起信号」按它判断哪些信号还在进行中（同发起抽屉，不订阅秒级时钟） */
  const [composeOpenedAt, setComposeOpenedAt] = useState(0)
  /**
   * 从「我的 → 草稿箱」点一篇续写（DATA §38.4）：带着 { openDraft } 来到广场，进页即打开发帖抽屉并读进那一篇。
   * 用渲染期对比路由 state 接住（不在 effect 里 setState），读完把 state 清掉，刷新或返回不会再打开一次。
   */
  const routeLocation = useLocation()
  const routeState = routeLocation.state as {
    openDraft?: unknown
    recapFromMeet?: { slice?: SliceKey; cityId?: string | null }
    /** 外壳「发起 → 发广场帖子」的一次性触发器（V1.3-3）：值为点下的时刻 */
    openComposer?: unknown
  } | null
  const routeDraft = routeState?.openDraft
  const routeRecap = routeState?.recapFromMeet
  const [draftToLoad, setDraftToLoad] = useState<string | null>(null)
  const [recapToLoad, setRecapToLoad] = useState<{ slice: SliceKey; cityId: string | null } | null>(null)
  const [seenRouteKey, setSeenRouteKey] = useState<string | null>(null)
  const routeOpenComposer = typeof routeState?.openComposer === 'number' ? routeState.openComposer : null
  if (routeOpenComposer !== null && seenRouteKey !== routeLocation.key) {
    setSeenRouteKey(routeLocation.key)
    setComposeOpenedAt(routeOpenComposer)
    setComposeOpen(true)
  }
  if ((typeof routeDraft === 'string' || routeRecap?.slice) && seenRouteKey !== routeLocation.key) {
    setSeenRouteKey(routeLocation.key)
    if (typeof routeDraft === 'string') setDraftToLoad(routeDraft)
    if (routeRecap?.slice) {
      setRecapToLoad({ slice: routeRecap.slice, cityId: routeRecap.cityId ?? null })
    }
    setComposeOpen(true)
  }
  const { pathname: routePath, search: routeSearch } = routeLocation
  const onDraftLoaded = useCallback(() => {
    setDraftToLoad(null)
    navigate({ pathname: routePath, search: routeSearch }, { replace: true, state: null })
  }, [navigate, routePath, routeSearch])
  const onRecapApplied = useCallback(() => {
    setRecapToLoad(null)
    navigate({ pathname: routePath, search: routeSearch }, { replace: true, state: null })
  }, [navigate, routePath, routeSearch])
  // 「发广场帖子」触发器用过即清：刷新或返回不会再打开一次（保留当前查询串）
  useEffect(() => {
    if (routeOpenComposer === null) return
    navigate({ pathname: routePath, search: routeSearch || window.location.search }, { replace: true, state: null })
  }, [routeOpenComposer, navigate, routePath, routeSearch])
  // B3：抽象复用的顶部下拉换新手势（仅 scrollY === 0 下拉 >= 56px 触发 refresh()）
  const pull = usePullToRefresh({ onRefresh: feed.refresh, refreshing: feed.refreshing })
  /** C1：长按帖子快捷菜单目标与举报/拉黑抽屉 */
  const [quickMenu, setQuickMenu] = useState<{ open: boolean; post: PostView | null }>({ open: false, post: null })
  const [safety, setSafety] = useState<{ open: boolean; target: SafetyTarget | null }>({ open: false, target: null })
  /** C3：点击「N 条新帖」胶囊后的读屏播报 */
  const [newPostsNotice, setNewPostsNotice] = useState('')
  /** 发布成功后关抽屉，焦点交给新帖子的卡片 */
  const focusAfterPublish = useRef<string | null>(null)

  const feedItems = feed.items
  const authorIds = useMemo(() => feedItems.map((item) => item.author.id), [feedItems])
  const relations = useSocialRelations(visitorId, authorIds, socialTick + blockTick)

  // 从详情回来：滚回原来的位置，焦点回到点开的那张卡片（等外壳「换页回顶部」之后再做）
  const ready = feed.status === 'ready'
  useEffect(() => {
    if (!ready || !plazaSession.returnTo) return
    const frame = requestAnimationFrame(() => {
      const target = plazaSession.returnTo
      plazaSession.returnTo = null
      if (!target) return
      window.scrollTo(0, target.scrollY)
      // 长列表是虚拟的（DATA §40.3）：滚过去之后那张卡片要等下一帧才挂上，最多再等几帧
      // 瀑布流两条泳道互不影响，虚拟器按实测修正滚动时可能差几十像素：再按卡片离开时在视口里的位置校正几帧
      let tries = 0
      let settle = 0
      const focusCard = () => {
        const card = cardOf(target.postId)
        if (!card) {
          if (++tries < RETURN_FOCUS_FRAMES) retry = requestAnimationFrame(focusCard)
          return
        }
        if (settle === 0) card.focus({ preventScroll: true })
        const drift = target.cardTop === undefined ? 0 : card.getBoundingClientRect().top - target.cardTop
        if (Math.abs(drift) > 1) window.scrollBy(0, drift)
        if (++settle < RETURN_SETTLE_FRAMES) retry = requestAnimationFrame(focusCard)
      }
      focusCard()
    })
    let retry = 0
    return () => {
      cancelAnimationFrame(frame)
      cancelAnimationFrame(retry)
    }
  }, [ready])

  const updateFilters = useCallback((next: Partial<Filters>) => {
    if ('cityId' in next) setCityTouched(true)
    setFreshId(null)
    setNewPostsNotice('')
    setFilters((prev) => ({ ...prev, ...next }))
  }, [])

  function changeDemoShown(shown: boolean) {
    setDemoHidden(!shown)
    storage.setDemoHidden(!shown)
  }

  const rememberOpened = useCallback((postId: string) => {
    plazaSession.returnTo = { postId, scrollY: window.scrollY, cardTop: cardOf(postId)?.getBoundingClientRect().top }
  }, [])

  // 卡片上点同感（DATA §25.3）：改当前列表，也改会话里记着的那份，从详情回来不闪回旧数
  const { patch: patchFeed } = feed
  const patchPost = useCallback(
    (postId: string, patch: PostPatch) => patchFeed((items) => items.map((item) => (item.id === postId ? patch(item) : item))),
    [patchFeed],
  )
  const { toggleLike, toggleFavorite } = usePostToggles(visitorId, patchPost)

  const handleLongPress = useCallback((post: PostView) => {
    setQuickMenu({ open: true, post })
  }, [])

  const handleQuickShare = useCallback(async (post: PostView) => {
    const url = `${window.location.origin}${postPath(post.id)}`
    const ok = await copyText(url)
    if (ok) toast.success('帖子链接已复制', { id: 'post-quick-share' })
    else toast(url, { id: 'post-quick-share' })
  }, [])

  const handleQuickNotInterested = useCallback(
    async (post: PostView) => {
      try {
        await data.submitPostFeedback(visitorId, post.id, 'not_interested')
        patchFeed((items) => items.filter((item) => item.id !== post.id))
        toast('已减少此类推荐', { id: 'post-feedback' })
      } catch (error) {
        toast.error(reasonOf(error), { id: 'post-feedback' })
      }
    },
    [visitorId, patchFeed],
  )

  const handleQuickSafety = useCallback((post: PostView) => {
    const summary = post.title || firstLine(post.text) || `${post.author.name}的帖子`
    setSafety({
      open: true,
      target: {
        kind: 'post',
        name: post.author.name,
        avatarSeed: post.author.avatarSeed,
        avatarUrl: post.author.avatarUrl,
        isDemo: post.isDemo,
        message: [...summary].slice(0, 24).join('') + ([...summary].length > 24 ? '…' : ''),
        visitorId: post.author.id,
        postId: post.id,
      },
    })
  }, [])

  const handleApplyNewPosts = useCallback(() => {
    const count = feed.pendingNewCount
    feed.applyPendingNewPosts()
    window.scrollTo({ top: 0, behavior: scrollBehavior() })
    if (count > 0) setNewPostsNotice(`已加载 ${count} 条新帖`)
    // design-v1.4-6b 低-2：新帖胶囊点击后卸载，将键盘焦点交回主标题避免落回 body
    requestAnimationFrame(() => {
      document.querySelector<HTMLElement>('#main-content h1')?.focus({ preventScroll: true })
    })
  }, [feed])

  /**
   * 「同时发起信号」（DATA §27.5）：帖子已经发出去了，再按这篇发信号（发起人是作者；地点是帖子附的内置地点，没附用当前发出位置）。
   * 两个都成功：轻提示「帖子和信号都发出了」+「去看看」（不自动跳转）；信号没发出：帖子照发，轻提示原因 +「去发起」（按该帖预填的抽屉）
   */
  async function emitAlong(post: PostView, slice: SliceKey, savedLocally: boolean) {
    const plan = planSignalFromPost(post, location.origin)
    const point = snapToGrid(plan.place.point.lat, plan.place.point.lng, 200)
    const localNote = savedLocally ? undefined : '帖子这台设备没存下来，刷新后就没了'
    try {
      if (readSimulate() === 'signal-fail') throw new DataError('网络开小差了，请稍后重试')
      const signal = await data.emitSignal(visitorId, {
        slice,
        lat: point.lat,
        lng: point.lng,
        placeLabel: plan.placeLabel,
        note: noteOf(plan.note, slice),
        need: 1,
        ttlMinutes: 30,
        sourcePostId: post.id,
      })
      addMySignal(signal)
      void persistLocalSession(visitorId)
      void persistPostConversions(visitorId)
      toast('帖子和信号都发出了', {
        id: 'post-published',
        description: localNote,
        duration: 2500,
        style: { ...ACTION_TOAST_STYLE, ...(localNote ? { borderRadius: 'var(--radius-card)' } : null) },
        classNames: { description: 'text-xs! text-text-secondary!' },
        action: {
          label: '去看看',
          onClick: () => {
            setSlice(slice)
            navigate('/')
          },
        },
      })
    } catch (error) {
      toast(`帖子已发出，信号没发出：${reasonOf(error)}`, {
        id: 'post-published',
        description: localNote,
        duration: 2500,
        // 原因长，多半折成两行：用卡片圆角
        style: { ...ACTION_TOAST_STYLE, borderRadius: 'var(--radius-card)' },
        classNames: { description: 'text-xs! text-text-secondary!' },
        action: { label: '去发起', onClick: () => composeFromPost(post) },
      })
    }
  }

  function handlePublished(
    post: PostView,
    { savedLocally, withSignal }: { savedLocally: boolean; withSignal: boolean },
  ) {
    // 自己的帖子要马上看得到：关注流 / 引力精选自动切回同城（自己不在自己的关注列表里、新帖还没被加精），筛选挡住它就放宽，排序回到最新，回到顶部
    const next: Filters = { ...filters, sort: 'latest' }
    if (next.tab === 'following' || next.tab === 'featured') {
      next.tab = 'local'
    }
    if (next.cityId !== null && post.cityId !== next.cityId) {
      next.cityId = post.cityId
      setCityTouched(true)
    }
    if (next.category !== null && post.category !== next.category) next.category = null
    setFilters(next)
    setFreshId(post.id)
    setReloadTick((tick) => tick + 1)
    focusAfterPublish.current = post.id
    setComposeOpen(false)
    window.scrollTo(0, 0)
    if (withSignal && post.slice) {
      void emitAlong(post, post.slice, savedLocally)
      return
    }
    toast(savedLocally ? '帖子发好了' : '帖子发好了，但这台设备没存下来，刷新后就没了', { id: 'post-published' })
  }

  const scopeName = [
    filters.tab === 'local' && filters.cityId ? findCity(filters.cityId)?.name : null,
    filters.category ? `「${categoryLabel(filters.category)}」` : null,
  ]
    .filter(Boolean)
    .join('的')

  return (
    <div {...pull.bind}>
      <PageHeader title="广场">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => feed.refresh()}
            aria-label="刷新广场"
            data-testid="plaza-refresh-btn"
            className="focus-ring flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-card text-text-secondary transition-[transform,background-color] duration-press ease-soft hover:bg-subtle hover:text-text active:scale-[0.97]"
          >
            <RefreshCw size={18} strokeWidth={1.5} className={cx(feed.refreshing && 'animate-spin')} aria-hidden />
          </button>
          {/* 搜索入口（DATA §37.4）：只有图标的中性按钮，读屏名「搜索帖子和用户」 */}
          <Link
            to="/search"
            aria-label="搜索帖子和用户"
            data-testid="plaza-search-entry"
            className="focus-ring flex size-11 shrink-0 items-center justify-center rounded-card text-text transition-[transform,background-color] duration-press ease-soft hover:bg-subtle active:scale-[0.97]"
          >
            <Search size={20} strokeWidth={1.5} aria-hidden />
          </Link>
          <Button
            variant="secondary"
            className="gap-1.5 px-4"
            data-testid="plaza-compose"
            onClick={openPostComposer}
            onPointerEnter={() => void PostComposer.preload()}
            onFocus={() => void PostComposer.preload()}
          >
            <ImagePlus size={18} strokeWidth={1.5} aria-hidden />
            发帖
          </Button>
        </div>
      </PageHeader>

      <div className="px-4 pt-2">
        {/* site 模式的帖子在站点上（DATA §29.2），不再说明「只存在这台设备上」 */}
        <p data-testid="plaza-intro" className="mb-4 text-xs text-text-secondary text-pretty">
          附近的人在分享什么。看到想一起做的，<span className="whitespace-nowrap">点进去「转成信号」。</span>
        </p>

        <PlazaFilters value={filters} panelId="plaza-feed-panel" onChange={updateFilters} />

        {/* 引力精选频道顶部复用 P7 专题条（契约 v1.3-4 §2.2） */}
        {filters.tab === 'featured' && collections.length > 0 ? (
          <nav
            aria-label="官方精选专题"
            data-testid="plaza-collections-strip"
            className="mt-2.5 flex items-center gap-2 overflow-x-auto pb-0.5"
          >
            {collections.map((col) => (
              <Link
                key={col.id}
                to={`/plaza/collections/${col.slug}`}
                data-testid={`plaza-collection-chip-${col.slug}`}
                className="focus-ring inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border border-line bg-surface px-3 text-xs font-medium text-text hover:bg-subtle"
              >
                <span>{col.title}</span>
                {col.postCount > 0 ? (
                  <span className="text-xs font-normal text-text-secondary tnum">{col.postCount}</span>
                ) : null}
              </Link>
            ))}
          </nav>
        ) : null}

        <PullToRefreshIndicator
          pullOffset={pull.pullOffset}
          refreshing={feed.refreshing}
          pullLabel="下拉换新"
          releaseLabel="松手换一批"
          refreshingLabel="正在刷新广场…"
          testId="plaza-refresh-indicator"
        />

        {/* C3：有新帖时顶部居中悬浮「有 N 条新帖」胶囊（中性高对比 + 唯一浮层投影 shadow-float，不占强调色） */}
        {feed.pendingNewCount > 0 ? (
          <div className="pointer-events-none sticky top-3 z-20 mt-2 flex justify-center">
            <button
              type="button"
              data-testid="plaza-new-posts-pill"
              onClick={handleApplyNewPosts}
              className="focus-ring pointer-events-auto relative inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full bg-text px-4 text-xs font-medium text-bg shadow-float transition-transform duration-press ease-soft after:absolute after:inset-x-0 after:-inset-y-1 after:content-[''] active:scale-[0.97] state-in"
            >
              <ArrowUp size={14} strokeWidth={1.5} aria-hidden />
              <span className="tnum">有 {feed.pendingNewCount} 条新帖</span>
            </button>
          </div>
        ) : null}

        <p role="status" className="sr-only">
          {newPostsNotice || (feed.status === 'ready' ? (feed.items.length > 0 ? `共 ${feed.items.length} 篇帖子` : '没有帖子') : '')}
        </p>
        <div
          id="plaza-feed-panel"
          role="tabpanel"
          aria-labelledby={`plaza-tab-${filters.tab}`}
          className="mt-3"
          aria-busy={feed.status === 'loading'}
        >
          {feed.status === 'loading' ? (
            <PostFeedSkeleton />
          ) : feed.status === 'error' ? (
            <div className="rounded-card bg-surface" data-testid="plaza-error">
              <EmptyState
                icon={CloudOff}
                title="广场没加载出来"
                description={feed.reason}
                action={
                  <Button
                    variant="secondary"
                    className="px-6"
                    onClick={feed.refresh}
                  >
                    重试
                  </Button>
                }
              />
            </div>
          ) : feed.items.length === 0 ? (
            filters.tab === 'following' ? (
              <div className="rounded-card bg-surface" data-testid="plaza-following-empty">
                <EmptyState
                  icon={Users}
                  titleClassName="break-keep"
                  title={
                    filters.category
                      ? `关注的人在「${categoryLabel(filters.category)}」还没有帖子`
                      : '关注流还是空的'
                  }
                  description={
                    filters.category
                      ? '试试看关注的人的全部分区，或去「发现」看看大家在分享什么。'
                      : '去「发现」或「同城」逛逛，关注感兴趣的人，对方的新帖子会出现在这里。'
                  }
                  action={
                    <div className="flex flex-col items-center gap-2">
                      {filters.category ? (
                        <Button
                          variant="secondary"
                          className="px-6"
                          onClick={() => updateFilters({ category: null })}
                        >
                          看全部分区
                        </Button>
                      ) : null}
                      <Button
                        variant={filters.category ? 'text' : 'secondary'}
                        className="px-6"
                        data-testid="plaza-go-discover"
                        onClick={() => updateFilters({ tab: 'discover', category: null })}
                      >
                        去发现看看
                      </Button>
                    </div>
                  }
                />
              </div>
            ) : filters.tab === 'featured' && !effectiveDemoHidden ? (
              <div className="rounded-card bg-surface" data-testid="plaza-featured-empty">
                <EmptyState
                  icon={Sparkles}
                  titleClassName="break-keep"
                  title={filters.category ? `「${categoryLabel(filters.category)}」还没有精选` : '精选还在路上'}
                  description="引力精选由运营从广场里挑出来，挑到好内容就会出现在这里。先去「发现」逛逛。"
                  action={
                    <div className="flex flex-col items-center gap-2">
                      {filters.category ? (
                        <Button variant="secondary" className="px-6" onClick={() => updateFilters({ category: null })}>
                          看全部分区
                        </Button>
                      ) : null}
                      <Button
                        variant={filters.category ? 'text' : 'secondary'}
                        className="px-6"
                        onClick={() => updateFilters({ tab: 'discover', category: null })}
                      >
                        去发现看看
                      </Button>
                    </div>
                  }
                />
              </div>
            ) : (
              <div className="rounded-card bg-surface" data-testid="plaza-empty">
                <EmptyState
                  icon={Images}
                  titleClassName="break-keep"
                  title={effectiveDemoHidden ? '还没有真实的帖子' : scopeName ? `${scopeName}还没有帖子` : '广场还是空的'}
                  description={
                    effectiveDemoHidden
                      ? '演示帖子已隐藏。打开它看看广场长什么样，或者自己发第一篇。'
                      : scopeName
                        ? filters.tab === 'local'
                          ? '换个城市或分区看看，或者自己发第一篇。'
                          : '换个分区看看，或者自己发第一篇。'
                        : '发第一篇，说说现在在做什么。'
                  }
                  action={
                    <div className="flex flex-col items-center gap-2">
                      {effectiveDemoHidden ? (
                        <Button variant="secondary" className="px-6" onClick={() => changeDemoShown(true)}>
                          显示演示帖子
                        </Button>
                      ) : scopeName ? (
                        <Button
                          variant="secondary"
                          className="px-6"
                          onClick={() =>
                            updateFilters(filters.tab === 'local' ? { cityId: null, category: null } : { category: null })
                          }
                        >
                          {filters.tab === 'local' ? '看全部城市和分区' : '看全部分区'}
                        </Button>
                      ) : null}
                      <Button
                        variant={effectiveDemoHidden || scopeName ? 'text' : 'secondary'}
                        className="px-6"
                        onClick={openPostComposer}
                      >
                        发一篇
                      </Button>
                    </div>
                  }
                />
              </div>
            )
          ) : (
            <PlazaFeedList
              layoutKey={listKey(filters, effectiveDemoHidden, visitorId)}
              posts={feed.items}
              freshId={freshId}
              relations={relations}
              onOpen={rememberOpened}
              onToggleLike={toggleLike}
              onLongPress={handleLongPress}
              hasMore={feed.nextCursor !== null}
            />
          )}
          {feed.status === 'ready' && feed.items.length > 0 ? <FeedSentinel feed={feed} /> : null}
        </div>
      </div>

      {isApi ? null : (
        <section className="mt-8 px-4">
          <div className="overflow-hidden rounded-card bg-surface">
            <SwitchRow label="显示演示帖子" checked={!demoHidden} onChange={changeDemoShown} />
          </div>
          <p className="mt-2 px-4 text-xs text-text-secondary text-pretty">
            演示帖子只在这台设备上生成，别人看不到。和附近页的「显示演示信号」是同一个开关。
          </p>
        </section>
      )}

      <BackToTop />

      <LazySheet open={quickMenu.open}>
        <PostQuickMenuSheet
          open={quickMenu.open}
          onOpenChange={(open) => setQuickMenu((prev) => ({ ...prev, open }))}
          post={quickMenu.post}
          onToggleLike={(post) => void toggleLike(post)}
          onToggleFavorite={(post) => void toggleFavorite(post)}
          onConvertToSignal={(post) => composeFromPost(post)}
          onShare={(post) => void handleQuickShare(post)}
          onNotInterested={(post) => void handleQuickNotInterested(post)}
          onSafety={handleQuickSafety}
          onEdit={(post) => navigate(postPath(post.id))}
        />
      </LazySheet>

      <LazySheet open={safety.open}>
        <SafetyDrawer
          open={safety.open}
          onOpenChange={(open) => setSafety((prev) => ({ ...prev, open }))}
          target={safety.target}
          onReported={() => {
            const targetId = safety.target?.kind === 'post' ? safety.target.postId : null
            if (targetId) patchFeed((items) => items.filter((item) => item.id !== targetId))
          }}
        />
      </LazySheet>

      <LazySheet open={composeOpen}>
        <PostComposer
          draftToLoad={draftToLoad}
          onDraftLoaded={onDraftLoaded}
          recapFromMeet={recapToLoad}
          onRecapApplied={onRecapApplied}
          open={composeOpen}
          onOpenChange={setComposeOpen}
          visitorId={visitorId}
          defaultCityId={originCityId}
          onPublished={handlePublished}
          signalGate={(key) => sliceGateOf(key, signalsOf(mySignals), composeOpenedAt, MAX_ACTIVE_SIGNALS)}
          signalPreview={(draft) => {
            const plan = planSignalFromPost({ id: '', ...draft }, location.origin)
            return { note: noteOf(plan.note, draft.slice), placeLabel: plan.placeLabel }
          }}
          closeFocusTarget={() => {
            const id = focusAfterPublish.current
            focusAfterPublish.current = null
            return id ? cardOf(id) : null
          }}
        />
      </LazySheet>
    </div>
  )
}

/** 提前多少开始取下一页：哨兵离视口底边还有约一屏时 */
const SENTINEL_MARGIN = '800px 0px'

/**
 * 列表底部哨兵（DATA §40.2）：进入视口（含提前量）即 loadMore()。local 下 nextCursor 恒为 null，
 * 不挂观察器、不发请求、不显示「加载更多」；只有取下一页时才出现一行状态 / 失败重试。
 */
function FeedSentinel({ feed }: { feed: PlazaFeed }) {
  const ref = useRef<HTMLDivElement>(null)
  const { nextCursor, loadMore, loadingMore, moreError } = feed
  useEffect(() => {
    const el = ref.current
    if (!el || nextCursor === null || moreError) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) loadMore()
      },
      { rootMargin: SENTINEL_MARGIN },
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [nextCursor, loadMore, moreError])
  return (
    <div data-testid="plaza-feed-sentinel" data-has-more={nextCursor !== null || undefined}>
      <div ref={ref} aria-hidden className="h-px" />
      {loadingMore ? (
        <p role="status" className="py-4 text-center text-xs text-text-secondary" data-testid="plaza-feed-loading-more">
          正在加载更多…
        </p>
      ) : moreError ? (
        <div className="flex min-h-11 items-center justify-between gap-3 px-4 py-2" data-testid="plaza-feed-more-error">
          <p role="alert" className="min-w-0 text-xs text-text-secondary text-pretty">
            更多帖子没加载出来：{moreError}
          </p>
          <Button variant="text" className="-mr-4" onClick={loadMore}>
            重试
          </Button>
        </div>
      ) : null}
    </div>
  )
}
