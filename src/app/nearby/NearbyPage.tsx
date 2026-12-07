import { memo, Suspense, useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent, type RefObject } from 'react'
import { useReduceMotion } from '@/components/motionPreference'
import { useExitList } from '@/components/useExitList'
import { ChevronDown, CloudOff, MapPin, Radar, Search, SearchX, X } from 'lucide-react'
import { toast } from 'sonner'
import { DataError, data, type NearbySignal, type RadiusMeters, type ResponseStatus, type SliceKey } from '@/data'
import { DEFAULT_PLACE } from '@/lib/location'
import { placeDisplayName } from '@/lib/places'
import { matchesAllTerms, normalizeSearchQuery, searchTerms } from '@/lib/searchText'
import { clsx as cx } from 'clsx'
import { storage } from '@/app/storage'
import { persistLocalSession, restoreLocalPostsOnce } from '@/app/plaza/localPosts'
import { syncDemoPostsForNearby } from '@/app/plaza/plazaSession'
import { isLive, signalsOf } from '@/app/shell/useMySignals'
import { createNearbyFeed, type FeedState, type NearbyFeed } from '@/app/nearby/nearbyFeed'
import { PINNED_TITLE_ID, locationLabelOf, meetPath, scopeLabelOf, useShell } from '@/app/shell/ShellContext'
import { useTabReselect } from '@/app/shell/tabReselect'
import type { SafetyTarget } from '@/app/shell/SafetyDrawer'
import { BackToTop } from '@/components/BackToTop'
import { Button } from '@/components/Button'
import { EmptyState } from '@/components/EmptyState'
import { CITY_RADIUS, formatDistanceBand, formatRadius } from '@/components/format'
import { LocateNoticeBar } from '@/components/LocateNoticeBar'
import { PageHeader } from '@/components/PageHeader'
import { PullToRefreshIndicator } from '@/components/PullToRefreshIndicator'
import { usePullToRefresh } from '@/components/usePullToRefresh'
import { RadiusSwitch } from '@/components/RadiusSwitch'
import { SignalCard } from '@/components/SignalCard'
import { SignalListSkeleton } from '@/components/SignalListSkeleton'
import { SliceBar } from '@/components/SliceBar'
import { sliceMeta, sliceTabId } from '@/components/slices'
import { useNow } from '@/components/useNow'
import { VisitorAvatar } from '@/components/VisitorAvatar'
import { SafetyDrawer } from '@/app/shell/entrySheets'
import { LazySheet } from '@/components/LazySheet'
import { ChunkErrorBoundary } from '@/components/ChunkErrorBoundary'
import { lazyWithPreload, useIdlePreload } from '@/components/lazyLoad'

const postPath = (id: string) => `/plaza/${encodeURIComponent(id)}`

/**
 * api 构建期常量（Vite 静态替换）：为 true 时演示开关、演示提示条整段在构建期剔除，不进 api 首包（契约 v1.3-4 §7.4）。
 * 数据模式在构建时就已固定（dataMode.ts 同口径），这里不再经 useDataMode 订阅。
 */
const API_BUILD = import.meta.env.VITE_DATA_MODE === 'api'
/** 本机演示专用的小组件：api 构建里不可达，按需加载 */
const DemoBanner = lazyWithPreload(() => import('@/components/DemoBanner').then((m) => m.DemoBanner))
const SwitchRow = lazyWithPreload(() => import('@/components/SwitchRow').then((m) => m.SwitchRow))
/** 置顶「我发起的」卡片：只有自己有进行中信号才用到，独立懒块并在空闲时预取（§7.4） */
const PinnedSignalCard = lazyWithPreload(() => import('@/app/nearby/PinnedSignalCard').then((m) => m.PinnedSignalCard))

const PANEL_ID = 'nearby-panel'
const PENDING_HINT_DELAY_MS = 800
const focusPanel = () => document.getElementById(PANEL_ID)

/** 「想加入」成功后的本地状态：在 after 号及更早的查询结果上生效，之后发出的查询以数据层为准（DATA §14.5） */
interface JoinMark {
  status: ResponseStatus | null
  after: number
}

/** 回应方：「想加入」失败的轻提示（DATA §14.3 / §14.5） */
function respondErrorText(error: unknown): string {
  if (!(error instanceof DataError)) return '没举上手，请稍后重试'
  switch (error.code) {
    case 'not_implemented':
      return '这条信号暂时还不能回应'
    case 'conflict':
      // 已结束或人齐了（DATA §16.1）：数据层的原因本身就是大白话
      return error.reason
    case 'not_found':
      return '这条信号已经不在了'
    default:
      return error.reason
  }
}

/** 列表里这条信号上「我的回应」：本地刚举手的状态优先，直到有更新的查询结果 */
function myResponseOf(signal: NearbySignal, marks: ReadonlyMap<string, JoinMark>, ticket: number): ResponseStatus | null {
  const mark = marks.get(signal.id)
  return mark && ticket <= mark.after ? mark.status : signal.myResponse
}

/** 附近页查询前等本机恢复的上限（code 审查 S-3） */
const RESTORE_WAIT_MS = 500

/** 等 promise 完成，最多等 ms 毫秒；返回是否因超时放行。先完成的一方收掉定时器。promise 自身不会失败（restoreLocalPostsOnce 吞掉错误） */
function waitAtMost(promise: Promise<void>, ms: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const done = promise.then(() => false)
  const timeout = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(true), ms)
  })
  return Promise.race([done, timeout]).finally(() => clearTimeout(timer))
}

/**
 * 附近（`/`，原「引力广场」）：切片栏 + 半径 + 附近信号列表。
 * 原点与半径来自外壳（ShellContext），与电脑右栏的位置卡共用同一份；选位置抽屉也由外壳持有。
 * 电脑宽度下右栏已有位置卡和演示说明，这里的位置按钮与顶部演示提示条只在 <1024 显示。
 */
export function NearbyPage() {
  useIdlePreload(SafetyDrawer.preload)
  useIdlePreload(PinnedSignalCard.preload)
  const { visitorId, location, radius, setRadius, slice, setSlice, openPlacePicker } = useShell()
  const { origin, locating, notice, locate } = location
  const isFallback = false
  const isApi = API_BUILD
  const [demoHidden, setDemoHidden] = useState(storage.getDemoHidden)
  const effectiveDemoHidden = isApi ? false : demoHidden
  const [bannerClosed, setBannerClosed] = useState(storage.getDemoBannerClosed)
  // 档内关键词筛选（DATA §37.3）：只在组件状态里，不落盘、不进搜索历史、不进地址；离开页面即丢弃
  const [filterOpen, setFilterOpen] = useState(false)
  const [filterText, setFilterText] = useState('')

  // 查询前先等本机帖子记录恢复，再按原点城市顺带建演示帖（DATA §27.3）：引用演示帖的信号读得到原帖。
  // 恢复最多等约 500ms（code 审查 S-3）：IndexedDB 卡住时第一屏信号不被拖住，先照常查询；
  // 若超时放行，在恢复真正完成时立刻补刷一次（同一 id 只补一次且卸载后不触发），缩短「来自一篇帖子」修正延迟。过期结果仍由 feed 的 ticket / active 检查丢弃
  const [{ feed, setMounted }] = useState(() => {
    let mounted = false
    const refreshedIds = new Set<string>()
    const instance = createNearbyFeed(
      (reason) => toast.error(reason, { id: 'nearby-error' }),
      async ({ visitorId: id, origin: point, demoHidden: hidden }) => {
        const restoring = restoreLocalPostsOnce(id)
        const timedOut = await waitAtMost(restoring, RESTORE_WAIT_MS)
        syncDemoPostsForNearby(point, hidden)
        if (timedOut && !refreshedIds.has(id)) {
          refreshedIds.add(id)
          void restoring.then(() => {
            if (mounted) instance.refresh()
          })
        }
      },
    )
    return {
      feed: instance,
      setMounted: (next: boolean) => {
        mounted = next
      },
    }
  })
  const feedState = useSyncExternalStore(feed.subscribe, feed.getSnapshot)
  useTabReselect('nearby', feed.refresh)
  // B3：复用顶部下拉刷新至「附近信号」
  const [pullRefreshing, setPullRefreshing] = useState(false)
  const pullTimerRef = useRef<number | null>(null)
  useEffect(
    () => () => {
      if (pullTimerRef.current !== null) clearTimeout(pullTimerRef.current)
    },
    [],
  )
  const handlePullRefresh = useCallback(() => {
    setPullRefreshing(true)
    feed.refresh()
    if (pullTimerRef.current !== null) clearTimeout(pullTimerRef.current)
    pullTimerRef.current = window.setTimeout(() => {
      pullTimerRef.current = null
      setPullRefreshing(false)
    }, 500)
  }, [feed])
  const pull = usePullToRefresh({ onRefresh: handlePullRefresh, refreshing: pullRefreshing })
  const { marks, joining, join, withdrawing, withdraw, announcement } = useJoin(visitorId, feed, feedState)
  const freshBuddy = useBuddySignalAlerts(feedState)
  const { joinSettledTick, blockTick, requireRegistered } = useShell()
  const [safety, setSafety] = useState<{ open: boolean; target: SafetyTarget | null }>({ open: false, target: null })
  const openSafety = useCallback(
    (signal: NearbySignal) => {
      // 举报 / 拉黑要正式账号（V1.3-3 §2）
      requireRegistered(() => setSafety({ open: true, target: signalSafetyTarget(signal) }), '登录后就能举报或拉黑。')
    },
    [requireRegistered],
  )
  const originLat = origin?.point.lat
  const originLng = origin?.point.lng

  // N-1：已授权的设备定位也要几百毫秒，那时并没有权限弹窗；等约 800ms 还没拿到原点才显示「浏览器在问…」
  const awaitingFirstFix = locating && !origin
  const [pendingHint, setPendingHint] = useState(false)
  useEffect(() => {
    if (!awaitingFirstFix) return
    const timer = setTimeout(() => setPendingHint(true), PENDING_HINT_DELAY_MS)
    return () => {
      clearTimeout(timer)
      setPendingHint(false)
    }
  }, [awaitingFirstFix])

  useEffect(() => {
    setMounted(true)
    const stop = feed.start()
    return () => {
      setMounted(false)
      stop()
    }
  }, [feed, setMounted])
  // 外壳的回应快查有了结果（同意 / 婉拒 / 信号没了）：补查一次列表，行内状态跟上（DATA §16.4）
  useEffect(() => {
    if (joinSettledTick > 0) feed.refresh()
  }, [feed, joinSettledTick])
  // 拉黑成功（DATA §18.10）：重查一次，对方的信号立即消失
  useEffect(() => {
    if (blockTick > 0) feed.refresh()
  }, [feed, blockTick])
  useEffect(() => {
    const point = originLat === undefined || originLng === undefined ? null : { lat: originLat, lng: originLng }
    feed.update({ visitorId, origin: point, slice, radius, demoHidden: effectiveDemoHidden })
  }, [feed, visitorId, originLat, originLng, slice, radius, effectiveDemoHidden])

  function changeDemoShown(shown: boolean) {
    setDemoHidden(!shown)
    storage.setDemoHidden(!shown)
  }

  function closeBanner() {
    setBannerClosed(true)
    storage.setDemoBannerClosed(true)
  }

  const locationLabel = locationLabelOf(location)
  const showDemoBanner = !bannerClosed && !isFallback && !isApi
  const locateBar = awaitingFirstFix ? (
    pendingHint ? (
      <LocateNoticeBar kind="pending" fallbackLabel={placeDisplayName(DEFAULT_PLACE)} onPickPlace={openPlacePicker} />
    ) : null
  ) : notice && origin ? (
    <LocateNoticeBar
      kind={notice.kind}
      fallbackLabel={origin.label}
      onPickPlace={openPlacePicker}
      onRetry={notice.kind === 'unavailable' ? () => void locate() : undefined}
    />
  ) : null

  return (
    <div {...pull.bind}>
      <PageHeader title="附近">
        <button
          type="button"
          onClick={openPlacePicker}
          aria-label={`当前位置：${locationLabel}，点按更换`}
          className="focus-ring -mr-2 flex h-11 min-w-0 cursor-pointer items-center gap-1 rounded-card px-2 text-sm text-text-secondary transition-[transform] duration-press ease-soft active:scale-[0.97] lg:hidden"
        >
          <MapPin size={18} strokeWidth={1.5} className="shrink-0" aria-hidden />
          <span className="truncate">{locationLabel}</span>
          <ChevronDown size={18} strokeWidth={1.5} className="shrink-0" aria-hidden />
        </button>
      </PageHeader>

      <SliceBar
        value={slice}
        onChange={setSlice}
        panelId={PANEL_ID}
        className="sticky top-0 z-20 border-b border-line px-2"
      />

      <PullToRefreshIndicator
        pullOffset={pull.pullOffset}
        refreshing={pullRefreshing}
        pullLabel="下拉刷新附近信号"
        releaseLabel="松手刷新"
        refreshingLabel="正在刷新附近信号…"
        testId="nearby-refresh-indicator"
      />

      {/* 电脑宽度下演示提示条隐藏（右栏有演示说明）；退回本机演示时 <1024 外壳顶部已有 LocalOnlyNote，不再叠 DemoBanner（M2-4 A-2）。
          两项都不展示时不渲染外层容器，免得切片栏下方留出 16px 死空白（A-2） */}
      {showDemoBanner || locateBar ? (
        <div className="flex flex-col gap-3 px-4 pt-4 lg:pt-0">
          {showDemoBanner ? (
            <div className="lg:hidden">
              <Suspense fallback={null}>
                <DemoBanner onClose={closeBanner} />
              </Suspense>
            </div>
          ) : null}
          {locateBar ? <div className="lg:mt-4">{locateBar}</div> : null}
        </div>
      ) : null}

      <MyPinnedSignal slice={slice} />

      <LiveFeed
        state={feedState}
        slice={slice}
        radius={radius}
        scope={scopeLabelOf(radius, location)}
        demoHidden={effectiveDemoHidden}
        onRadiusChange={setRadius}
        filterOpen={filterOpen}
        filterText={filterText}
        onFilterOpenChange={(open) => {
          setFilterOpen(open)
          if (!open) setFilterText('')
        }}
        onFilterTextChange={setFilterText}
        onRetry={feed.retry}
        onShowDemo={() => changeDemoShown(true)}
        marks={marks}
        joining={joining}
        withdrawing={withdrawing}
        onJoin={join}
        onWithdraw={withdraw}
        fresh={freshBuddy}
        onMore={openSafety}
      />
      {/* 关闭时保留 target，抽屉退场动画里内容不跳空 */}
      <LazySheet open={safety.open}>
        <SafetyDrawer
          open={safety.open}
          onOpenChange={(open) => setSafety((prev) => ({ ...prev, open }))}
          target={safety.target}
          // 拉黑后那一行连同「更多」按钮一起移除：焦点交给列表面板
          returnFallback={focusPanel}
        />
      </LazySheet>

      {/* 等待中的回应有了结果：同意由轻提示播报（sonner 自带读屏通知），婉拒只在这里告诉读屏，不弹提示 */}
      <p className="sr-only" aria-live="polite">
        {announcement}
      </p>

      {isApi ? null : (
        <section className="mt-8 px-4">
          <div className="overflow-hidden rounded-card bg-surface">
            <Suspense fallback={<div className="min-h-12" />}>
              <SwitchRow label="显示演示信号" checked={!demoHidden} onChange={changeDemoShown} />
            </Suspense>
          </div>
          <p className="mt-2 px-4 text-xs text-text-secondary text-pretty lg:hidden">
            演示信号只在这台设备上生成，别人看不到。
          </p>
        </section>
      )}
      <BackToTop />
    </div>
  )
}

/**
 * 我在当前切片上进行中的信号（DATA §11.3）：自己的信号不在 getNearbySignals 里，用 listMySignals 取，
 * 置顶在列表之上（不进 #nearby-panel，计数只算别人的）。每切片至多 1 条；倒计时归零即隐藏。
 */
function MyPinnedSignal({ slice }: { slice: SliceKey }) {
  const { mySignals } = useShell()
  const now = useNow()
  const reduceMotion = useReduceMotion()
  const mine = signalsOf(mySignals).find((signal) => signal.slice === slice && isLive(signal, now))
  // 首屏不带 motion（DATA §40.4）：入场用 CSS state-in（打开页面时已在的不播），退场淡出 160ms 后再移除
  const [initialId] = useState(() => mine?.id ?? null)
  const pinned = useMemo(() => (mine ? [mine] : NO_SIGNALS), [mine])
  const entries = useExitList(pinned, signalKey, reduceMotion ? 0 : EXIT_MS)

  return (
    <>
      {entries.map(({ key, item, exiting }) => (
        <section
          key={key}
          aria-labelledby={exiting ? undefined : PINNED_TITLE_ID}
          aria-hidden={exiting || undefined}
          inert={exiting}
          className={cx(
            'px-4 pt-6 transition-opacity duration-exit ease-soft',
            key !== initialId && !exiting && 'state-in',
            exiting && 'opacity-0',
          )}
        >
          {exiting ? null : (
            <h2 id={PINNED_TITLE_ID} tabIndex={-1} className="sr-only">
              我发起的「{sliceMeta(slice).name}」信号
            </h2>
          )}
          {/* 分块未到时先留出卡片高度，避免下方列表跳动 */}
          {/* 分块失败（发版后旧标签页、离线）只降级这一张卡片，不把整个附近页换成「刷新重试」（code-v1.3-4b 中 1） */}
          <ChunkErrorBoundary variant="inline" label="我发起的信号">
            <Suspense fallback={<div className="h-44 rounded-card bg-surface" aria-hidden />}>
              <PinnedSignalCard item={item} />
            </Suspense>
          </ChunkErrorBoundary>
        </section>
      ))}
    </>
  )
}

interface LiveFeedProps {
  state: FeedState
  slice: SliceKey
  radius: RadiusMeters
  /** 范围展示名：「2km 内」或「同城 · 上海」 */
  scope: string
  demoHidden: boolean
  onRadiusChange: (radius: RadiusMeters) => void
  /** 档内筛选是否展开、筛选词（原样，匹配前规范化） */
  filterOpen: boolean
  filterText: string
  onFilterOpenChange: (open: boolean) => void
  onFilterTextChange: (text: string) => void
  onRetry: () => void
  onShowDemo: () => void
  marks: ReadonlyMap<string, JoinMark>
  joining: ReadonlySet<string>
  withdrawing: ReadonlySet<string>
  onJoin: (signal: NearbySignal) => void
  onWithdraw: (signal: NearbySignal) => void
  /** 首次加载之后新出现的搭子信号 id */
  fresh: ReadonlySet<string>
  onMore: (signal: NearbySignal) => void
}

/**
 * 计数行 + 列表面板。订阅共享时钟：倒计时归零的信号立即从展示层移除（数据层仍按惰性过期，下次查询落库），
 * 当前切片因此变空就进入空状态。时钟每秒只让本组件重渲染，行组件靠 memo 跳过。
 * 档内筛选（DATA §37.3）：只在这一次查询已返回的列表里按一句话（note）筛，不改原点 / 半径 / 切片、不发新查询；
 * 轮询刷新、换切片或半径后对新列表重新套用同一个词。
 */
function LiveFeed({
  state,
  slice,
  radius,
  scope,
  demoHidden,
  onRadiusChange,
  filterOpen,
  filterText,
  onFilterOpenChange,
  onFilterTextChange,
  onRetry,
  onShowDemo,
  marks,
  joining,
  withdrawing,
  onJoin,
  onWithdraw,
  fresh,
  onMore,
}: LiveFeedProps) {
  const now = useNow()
  const reduceMotion = useReduceMotion()
  const live = useMemo<FeedState>(() => {
    if (state.status !== 'ready') return state
    const signals = state.signals.filter((signal) => Date.parse(signal.expiresAt) > now)
    return signals.length === state.signals.length ? state : { ...state, signals }
  }, [state, now])
  const terms = useMemo(() => searchTerms(normalizeSearchQuery(filterText)), [filterText])
  const filtered = useMemo<FeedState>(() => {
    if (live.status !== 'ready' || terms.length === 0) return live
    const signals = live.signals.filter((signal) => matchesAllTerms(signal.note, terms))
    return signals.length === live.signals.length ? live : { ...live, signals }
  }, [live, terms])
  const count = live.status === 'ready' ? live.signals.length : null
  const matched = filtered.status === 'ready' ? filtered.signals.length : null
  const filtering = terms.length > 0
  const filterToggleRef = useRef<HTMLButtonElement>(null)
  /** 读屏播报的计数（design-v1.1-5 L-1）：可见文字随打随变，播报约 400ms 防抖，不必每敲一个字念一遍 */
  const countText = `${scope}${count === null ? '' : filtering && matched !== null ? ` · 匹配 ${matched} 条（共 ${count} 条）` : ` · ${count} 条`}`
  const spokenCount = useDebouncedValue(countText, filtering ? 400 : 0)

  return (
    <>
      {/* 手机：半径切换整行在上、计数作为列表的组标题在下；≥640 两者同一行（计数左、切换右） */}
      <div className="flex flex-col gap-2 px-4 pt-6 pb-2 sm:flex-row-reverse sm:items-center sm:justify-between sm:gap-3">
        <RadiusSwitch value={radius} onChange={onRadiusChange} className="w-full shrink-0 sm:w-[232px]" />
        <div className="flex min-w-0 items-center justify-between gap-2 sm:flex-1">
          <p aria-hidden data-testid="nearby-count" className="min-w-0 pl-4 text-xs text-text-secondary tnum">
            {countText}
          </p>
          <p className="sr-only" aria-live="polite" data-testid="nearby-count-live">
            {spokenCount}
          </p>
          <Button
            ref={filterToggleRef}
            variant="text"
            aria-expanded={filterOpen}
            aria-controls={filterOpen ? NEARBY_FILTER_ID : undefined}
            data-testid="nearby-filter-toggle"
            onClick={() => onFilterOpenChange(!filterOpen)}
            className={cx('-mr-1 gap-1 px-3 text-xs', filterOpen && 'text-text')}
          >
            {filterOpen ? (
              '取消'
            ) : (
              <>
                <Search size={18} strokeWidth={1.5} aria-hidden />
                筛选
              </>
            )}
          </Button>
        </div>
      </div>
      {filterOpen ? (
        <NearbyFilterInput
          value={filterText}
          onChange={onFilterTextChange}
          onCancel={() => onFilterOpenChange(false)}
          returnFocusRef={filterToggleRef}
        />
      ) : null}

      <section
        id={PANEL_ID}
        role="tabpanel"
        aria-labelledby={sliceTabId(slice)}
        aria-busy={live.status === 'loading'}
        // 可用脚本聚焦：拉黑后那一行没了，焦点落到这里（读屏念出所在切片的面板）
        tabIndex={-1}
        className="px-4 outline-none"
      >
        {/* 按结果所属查询分 key：换切片/半径/原点时整体重挂（淡入、不播行退场），同一查询内只有到期的行淡出 */}
        <div key={live.status === 'ready' ? live.queryKey : live.status} className={reduceMotion ? undefined : 'fade-in'}>
          <FeedBody
            state={filtered}
            totalCount={count ?? 0}
            filtering={filtering}
            onClearFilter={() => onFilterTextChange('')}
            slice={slice}
            radius={radius}
            demoHidden={demoHidden}
            onRetry={onRetry}
            onWiden={() => onRadiusChange(radius < 5000 ? 5000 : CITY_RADIUS)}
            onShowDemo={onShowDemo}
            marks={marks}
            joining={joining}
            withdrawing={withdrawing}
            onJoin={onJoin}
            onWithdraw={onWithdraw}
            fresh={fresh}
            onMore={onMore}
          />
        </div>
      </section>
    </>
  )
}

const NEARBY_FILTER_ID = 'nearby-filter'

/**
 * 档内筛选输入框：44 高 subtle 底、17px（iOS 不缩放），左侧 18px 放大镜、右侧有字时清除钮。
 * 随打随筛（纯前端、不发请求）；Esc 收起并清空，焦点回到「筛选」。
 */
function NearbyFilterInput({
  value,
  onChange,
  onCancel,
  returnFocusRef,
}: {
  value: string
  onChange: (text: string) => void
  onCancel: () => void
  /** Esc 收起后焦点回到「筛选」按钮（code-v1.1-5 L-5：用 ref，不查 DOM） */
  returnFocusRef: RefObject<HTMLButtonElement | null>
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const hintId = useId()
  useEffect(() => {
    inputRef.current?.focus({ preventScroll: true })
  }, [])

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== 'Escape') return
    event.preventDefault()
    onCancel()
    requestAnimationFrame(() => returnFocusRef.current?.focus({ preventScroll: true }))
  }

  return (
    <div id={NEARBY_FILTER_ID} className="fade-in px-4 pb-2">
      <div className="relative">
        <Search
          size={18}
          strokeWidth={1.5}
          aria-hidden
          className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-text-secondary"
        />
        <input
          ref={inputRef}
          type="search"
          inputMode="search"
          enterKeyHint="done"
          autoComplete="off"
          spellCheck={false}
          maxLength={20}
          aria-label="筛选当前列表里的信号"
          aria-describedby={hintId}
          placeholder="按一句话筛选，如 拼单"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={onKeyDown}
          data-testid="nearby-filter-input"
          className="focus-ring h-11 w-full rounded-card bg-subtle pr-11 pl-10 text-base outline-none placeholder:text-text-secondary [&::-webkit-search-cancel-button]:appearance-none [&::-webkit-search-decoration]:appearance-none"
        />
        {value ? (
          <button
            type="button"
            aria-label="清除筛选词"
            data-testid="nearby-filter-clear"
            onClick={() => {
              onChange('')
              inputRef.current?.focus()
            }}
            className="focus-ring absolute top-0 right-0 flex size-11 cursor-pointer items-center justify-center rounded-card text-text-secondary transition-colors duration-micro hover:text-text"
          >
            <X size={18} strokeWidth={1.5} aria-hidden />
          </button>
        ) : null}
      </div>
      <p id={hintId} className="sr-only">
        只在当前范围已经加载出来的信号里，按一句话筛选；不会搜更远的地方。
      </p>
    </div>
  )
}

interface FeedBodyProps {
  state: FeedState
  /** 筛选前（已去掉到期）的条数：筛选后为空但这里不为空时，给「没有匹配」的空态 */
  totalCount: number
  filtering: boolean
  onClearFilter: () => void
  slice: SliceKey
  radius: RadiusMeters
  demoHidden: boolean
  onRetry: () => void
  onWiden: () => void
  onShowDemo: () => void
  marks: ReadonlyMap<string, JoinMark>
  joining: ReadonlySet<string>
  withdrawing: ReadonlySet<string>
  onJoin: (signal: NearbySignal) => void
  onWithdraw: (signal: NearbySignal) => void
  fresh: ReadonlySet<string>
  onMore: (signal: NearbySignal) => void
}

function FeedBody({
  state,
  totalCount,
  filtering,
  onClearFilter,
  slice,
  radius,
  demoHidden,
  onRetry,
  onWiden,
  onShowDemo,
  marks,
  joining,
  withdrawing,
  onJoin,
  onWithdraw,
  fresh,
  onMore,
}: FeedBodyProps) {
  const { openCompose } = useShell()
  if (state.status === 'loading') return <SignalListSkeleton />

  if (state.status === 'error') {
    return (
      <div className="rounded-card bg-surface">
        <EmptyState
          icon={CloudOff}
          title="附近的信号没加载出来"
          description={state.reason}
          action={
            <Button variant="secondary" className="px-6" onClick={onRetry}>
              重试
            </Button>
          }
        />
      </div>
    )
  }

  if (state.signals.length === 0 && filtering && totalCount > 0) {
    return (
      <div className="rounded-card bg-surface" data-testid="nearby-filter-empty">
        <EmptyState
          icon={SearchX}
          titleClassName="break-keep"
          title="当前范围内没有匹配的信号"
          description="筛选只看已经加载出来的这些信号。换个词，或者清除筛选看看全部。"
          action={
            <div className="flex flex-col items-center gap-2">
              <Button variant="secondary" className="px-6" data-testid="nearby-filter-reset" onClick={onClearFilter}>
                清除筛选
              </Button>
              <Button variant="text" className="px-6" onClick={openCompose}>
                发起一个
              </Button>
            </div>
          }
        />
      </div>
    )
  }

  if (state.signals.length === 0) {
    const sliceName = sliceMeta(slice).name
    if (demoHidden) {
      return (
        <div className="rounded-card bg-surface">
          <EmptyState
            icon={Radar}
            title={`附近还没有真实的「${sliceName}」信号`}
            description="演示信号已隐藏。打开它，看看附近的信号是什么样子。"
            action={
              <Button variant="secondary" className="px-6" onClick={onShowDemo}>
                显示演示信号
              </Button>
            }
          />
        </div>
      )
    }
    return (
      <div className="rounded-card bg-surface">
        <EmptyState
          icon={Radar}
          title={radius === CITY_RADIUS ? `同城还没人发「${sliceName}」` : `${formatRadius(radius)} 内还没人发「${sliceName}」`}
          description={
            radius < CITY_RADIUS
              ? '把范围放大一些，或者自己发一条，附近想做同一件事的人就能看到。'
              : '自己发一条，同城想做同一件事的人就能看到。'
          }
          action={
            <div className="flex flex-col items-center gap-2">
              {radius < CITY_RADIUS ? (
                <Button variant="secondary" className="px-6" onClick={onWiden}>
                  {radius < 5000 ? '扩大到 5km' : '扩大到同城'}
                </Button>
              ) : null}
              <Button variant={radius < CITY_RADIUS ? 'text' : 'secondary'} className="px-6" onClick={openCompose}>
                发起一个
              </Button>
            </div>
          }
        />
      </div>
    )
  }

  return (
    <SignalList
      signals={state.signals}
      ticket={state.ticket}
      marks={marks}
      joining={joining}
      withdrawing={withdrawing}
      onJoin={onJoin}
      onWithdraw={onWithdraw}
      fresh={fresh}
      onMore={onMore}
    />
  )
}

/** 退场淡出时长：与 --transition-duration-exit 一致 */
const EXIT_MS = 160
const NO_SIGNALS: never[] = []
const signalKey = (signal: { id: string }) => signal.id

interface SignalListProps {
  signals: NearbySignal[]
  ticket: number
  marks: ReadonlyMap<string, JoinMark>
  joining: ReadonlySet<string>
  withdrawing: ReadonlySet<string>
  onJoin: (signal: NearbySignal) => void
  onWithdraw: (signal: NearbySignal) => void
  fresh: ReadonlySet<string>
  onMore: (signal: NearbySignal) => void
}

function SignalList({ signals, ticket, marks, joining, withdrawing, onJoin, onWithdraw, fresh, onMore }: SignalListProps) {
  const reduceMotion = useReduceMotion()
  const { findMeetRoom, refreshMeetRooms, visitorId } = useShell()
  // 到期的行淡出 160ms 再移除（替代 AnimatePresence，DATA §40.4）
  const entries = useExitList(signals, signalKey, reduceMotion ? 0 : EXIT_MS)
  const responses = signals.map((signal) => myResponseOf(signal, marks, ticket))
  const roomIds = signals.map((signal, i) => (responses[i] === 'accepted' ? findMeetRoom(signal.id) : null))

  // 列表先看到「对方已同意」、房间列表还没轮询到：补拉一次房间，入口尽快出现（每条信号只补一次，
  // 站点模式真实信号本来就没有房间，不会反复请求）
  const asked = useRef(new Set<string>())
  const missing = signals
    .filter((_, i) => responses[i] === 'accepted' && roomIds[i] === null)
    .map((signal) => signal.id)
    .join('|')
  useEffect(() => {
    if (!missing) return
    const fresh = missing.split('|').filter((id) => !asked.current.has(id))
    if (fresh.length === 0) return
    for (const id of fresh) asked.current.add(id)
    void refreshMeetRooms()
  }, [missing, refreshMeetRooms])

  return (
    <ul className="divide-y divide-line overflow-hidden rounded-card bg-surface">
      {entries.map(({ key, item: signal, exiting }) => {
        const response = myResponseOf(signal, marks, ticket)
        return (
          <li
            key={key}
            aria-hidden={exiting || undefined}
            inert={exiting}
            className={cx('transition-opacity duration-exit ease-soft', exiting && 'opacity-0')}
          >
            <SignalRow
              signal={signal}
              myResponse={response}
              joining={joining.has(signal.id)}
              withdrawing={withdrawing.has(signal.id)}
              onJoin={onJoin}
              onWithdraw={onWithdraw}
              roomId={response === 'accepted' ? findMeetRoom(signal.id) : null}
              fresh={fresh.has(signal.id)}
              // 附近列表本来不含本人的信号；保险起见本人的不给「更多」
              onMore={signal.initiator.id === visitorId ? undefined : onMore}
            />
          </li>
        )
      })}
    </ul>
  )
}

interface SignalRowProps {
  signal: NearbySignal
  myResponse: ResponseStatus | null
  joining: boolean
  withdrawing: boolean
  onJoin: (signal: NearbySignal) => void
  onWithdraw: (signal: NearbySignal) => void
  /** 对方已同意后的接头房间（DATA §15.3）；找不到为 null，不显示入口 */
  roomId: string | null
  /** 首次加载之后新出现的搭子信号：挂上时高亮一次 */
  fresh: boolean
  /** 「更多」（举报、拉黑）；本人的信号不传 */
  onMore?: (signal: NearbySignal) => void
}

const SignalRow = memo(function SignalRow({
  signal,
  myResponse,
  joining,
  withdrawing,
  onJoin,
  onWithdraw,
  roomId,
  fresh,
  onMore,
}: SignalRowProps) {
  return (
    <SignalCard
      meetHref={roomId ? meetPath(roomId) : null}
      variant="row"
      showSlice={false}
      signalId={signal.id}
      myResponse={myResponse}
      joining={joining}
      withdrawing={withdrawing}
      onJoin={() => onJoin(signal)}
      onWithdraw={() => onWithdraw(signal)}
      slice={sliceMeta(signal.slice)}
      message={signal.note || signal.placeLabel}
      landmark={signal.note ? signal.placeLabel : undefined}
      distance={formatDistanceBand(signal.distanceBand)}
      remaining={signal.remaining}
      expiresAt={signal.expiresAt}
      demo={signal.isDemo}
      buddy={signal.initiatorIsBuddy ? signal.initiator : null}
      sourceHref={signal.sourcePostId ? postPath(signal.sourcePostId) : null}
      fresh={fresh}
      onMore={onMore ? () => onMore(signal) : undefined}
    />
  )
})

function signalSafetyTarget(signal: NearbySignal): SafetyTarget {
  return {
    kind: 'signal',
    signalId: signal.id,
    visitorId: signal.initiator.id,
    name: signal.initiator.name,
    avatarSeed: signal.initiator.avatarSeed,
    avatarUrl: signal.initiator.avatarUrl,
    isDemo: signal.isDemo,
    sliceName: sliceMeta(signal.slice).name,
    message: signal.note || signal.placeLabel,
  }
}

/**
 * 搭子发了新信号（DATA §18.8）：同一查询首次加载之后的轮询里，新出现、发起人是搭子的信号，轻提示一次
 * 「你的搭子xx发了「篮球」信号」并让那一行高亮。换切片 / 半径 / 原点后的第一批结果只当底数，不提示；
 * 同一条信号只提示一次（换回来再出现也不再提示）。排序以数据层为准，这里不挪位置。
 */
function useBuddySignalAlerts(state: FeedState): ReadonlySet<string> {
  const base = useRef<{ queryKey: string | null; ids: Set<string> }>({ queryKey: null, ids: new Set() })
  const announced = useRef(new Set<string>())
  const [fresh, setFresh] = useState<ReadonlySet<string>>(() => new Set())

  useEffect(() => {
    if (state.status !== 'ready') return
    const seen = base.current
    if (seen.queryKey !== state.queryKey) {
      base.current = { queryKey: state.queryKey, ids: new Set(state.signals.map((signal) => signal.id)) }
      return
    }
    const arrived = state.signals.filter(
      (signal) => signal.initiatorIsBuddy && !seen.ids.has(signal.id) && !announced.current.has(signal.id),
    )
    for (const signal of state.signals) seen.ids.add(signal.id)
    const first = arrived[0]
    if (!first) return
    for (const signal of arrived) announced.current.add(signal.id)
    const sliceName = sliceMeta(first.slice).name
    toast(
      arrived.length === 1
        ? `你的搭子${first.initiator.name}发了「${sliceName}」信号`
        : `${arrived.length} 个搭子发了「${sliceName}」信号`,
      {
        id: `buddy-signal-${first.id}`,
        icon: <VisitorAvatar seed={first.initiator.avatarSeed} avatarUrl={first.initiator.avatarUrl} size={20} />,
        // 带代号可能折成两行：用卡片圆角，不用胶囊（同「xx想加入你的…」）
        style: { borderRadius: 'var(--radius-card)' },
      },
    )
    setFresh(new Set(arrived.map((signal) => signal.id)))
  }, [state])

  return fresh
}

/**
 * 回应方「想加入」（DATA §14.5、§16.4）：点了立刻显示「等对方同意」，请求中挡住重复点击；成功后记下本地状态并补查一次，
 * 等待中的交给外壳快查（演示信号每秒、真实信号每 5 秒，最多 30 秒），附近列表的 15 秒轮询兜底；
 * 失败按 code 轻提示并退回原状态（结束、人齐了、不存在时顺手刷新列表）。
 * 等待中的回应有了结果：同意由外壳轻提示「对方同意了」+「去接头」（快查与兜底谁先看到都只提示一次），
 * 婉拒只给读屏一句话，行内都会显示新状态。
 */
function useJoin(visitorId: string, feed: NearbyFeed, feedState: FeedState) {
  const { watchJoin, announceAccepted, isRegistered, requireRegistered } = useShell()
  const [marks, setMarks] = useState<ReadonlyMap<string, JoinMark>>(() => new Map())
  const [joining, setJoining] = useState<ReadonlySet<string>>(() => new Set())
  const [withdrawing, setWithdrawing] = useState<ReadonlySet<string>>(() => new Set())
  const inFlight = useRef(new Set<string>())
  const withdrawInFlight = useRef(new Set<string>())
  const [announcement, setAnnouncement] = useState('')
  /** 每条信号上次看到的「我的回应」：只有从「等待中」变成同意 / 婉拒才提示 */
  const seen = useRef(new Map<string, ResponseStatus | null>())
  const marksRef = useRef(marks)
  useEffect(() => {
    marksRef.current = marks
  }, [marks])

  useEffect(() => {
    if (feedState.status !== 'ready') return
    for (const signal of feedState.signals) {
      const now = myResponseOf(signal, marksRef.current, feedState.ticket)
      const before = seen.current.get(signal.id)
      seen.current.set(signal.id, now)
      if (before !== 'pending') continue
      if (now === 'accepted') announceAccepted(signal)
      else if (now === 'declined') setAnnouncement(`${signal.initiator.name}这次没同意，可以再举手`)
    }
  }, [feedState, announceAccepted])

  const joinNow = useCallback(
    async (signal: NearbySignal) => {
      if (inFlight.current.has(signal.id)) return
      inFlight.current.add(signal.id)
      setJoining(new Set(inFlight.current))
      const before = seen.current.get(signal.id) ?? signal.myResponse
      seen.current.set(signal.id, 'pending')
      try {
        const response = await data.respond(visitorId, signal.id)
        void persistLocalSession(visitorId)
        setMarks((prev) => new Map(prev).set(signal.id, { status: response.status, after: feed.currentTicket() }))
        seen.current.set(signal.id, response.status)
        feed.refresh()
        if (response.status === 'pending') watchJoin(signal)
      } catch (error) {
        seen.current.set(signal.id, before)
        toast.error(respondErrorText(error), { id: 'respond-error' })
        const code = error instanceof DataError ? error.code : undefined
        if (code === 'conflict' || code === 'not_found') feed.refresh()
      } finally {
        inFlight.current.delete(signal.id)
        setJoining(new Set(inFlight.current))
      }
    },
    [visitorId, feed, watchJoin],
  )
  /** 游客举手先拉起登录抽屉（V1.3-3 §2），原地升级后自动续接这次举手 */
  const join = useCallback(
    (signal: NearbySignal) => {
      if (isRegistered) return joinNow(signal)
      requireRegistered(() => joinNow(signal), '登录后就能回应这条信号。')
    },
    [isRegistered, requireRegistered, joinNow],
  )

  const withdraw = useCallback(
    async (signal: NearbySignal) => {
      if (withdrawInFlight.current.has(signal.id)) return
      withdrawInFlight.current.add(signal.id)
      setWithdrawing(new Set(withdrawInFlight.current))
      try {
        await data.withdrawResponse(visitorId, signal.id)
        void persistLocalSession(visitorId)
        setMarks((prev) => {
          const next = new Map(prev)
          next.set(signal.id, { status: null, after: feed.currentTicket() })
          return next
        })
        seen.current.set(signal.id, null)
        toast.success('已撤回加入申请', { id: 'respond-withdraw' })
        feed.refresh()
      } catch (error) {
        toast.error(respondErrorText(error), { id: 'respond-withdraw' })
        const code = error instanceof DataError ? error.code : undefined
        if (code === 'conflict' || code === 'not_found') feed.refresh()
      } finally {
        withdrawInFlight.current.delete(signal.id)
        setWithdrawing(new Set(withdrawInFlight.current))
      }
    },
    [visitorId, feed],
  )

  return { marks, joining, join, withdrawing, withdraw, announcement }
}

/** 值稳定 delay 毫秒后才跟上：只用于读屏播报，不影响可见文字 */
function useDebouncedValue<T>(value: T, delay: number): T {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delay)
    return () => clearTimeout(timer)
  }, [value, delay])
  return settled
}
