import { memo, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { ChevronDown, CloudOff, MapPin, Radar } from 'lucide-react'
import { toast } from 'sonner'
import type { NearbySignal, RadiusMeters, SliceKey } from '@/data'
import { DEFAULT_PLACE, PLACES } from '@/lib/location'
import { storage } from '@/app/storage'
import { createNearbyFeed, type FeedState } from '@/app/plaza/nearbyFeed'
import type { useOrigin } from '@/app/plaza/useOrigin'
import { Button } from '@/components/Button'
import { DemoBanner } from '@/components/DemoBanner'
import { EmptyState } from '@/components/EmptyState'
import { formatDistanceBand, formatRadius } from '@/components/format'
import { LocateNoticeBar } from '@/components/LocateNoticeBar'
import { PlacePickerDrawer } from '@/components/PlacePickerDrawer'
import { RadiusSwitch } from '@/components/RadiusSwitch'
import { SignalCard } from '@/components/SignalCard'
import { SignalListSkeleton } from '@/components/SignalListSkeleton'
import { SliceBar } from '@/components/SliceBar'
import { sliceMeta, sliceTabId } from '@/components/slices'
import { SwitchRow } from '@/components/SwitchRow'
import { useNow } from '@/components/useNow'

const PANEL_ID = 'plaza-panel'

export interface PlazaPageProps {
  visitorId: string
  location: ReturnType<typeof useOrigin>
  /** 刚从首屏点「进入」：原按钮已卸载、焦点掉到 body，挂载后把焦点接到标题上，读屏会念出新页面 */
  focusTitleOnMount?: boolean
}

export function PlazaPage({ visitorId, location, focusTitleOnMount }: PlazaPageProps) {
  const { origin, locating, notice, locate, choosePlace } = location
  const [slice, setSlice] = useState<SliceKey>(storage.getSlice)
  const [radius, setRadius] = useState<RadiusMeters>(storage.getRadius)
  const [demoHidden, setDemoHidden] = useState(storage.getDemoHidden)
  const [bannerClosed, setBannerClosed] = useState(storage.getDemoBannerClosed)
  const [pickerOpen, setPickerOpen] = useState(false)

  const [feed] = useState(() => createNearbyFeed((reason) => toast.error(reason, { id: 'nearby-error' })))
  const feedState = useSyncExternalStore(feed.subscribe, feed.getSnapshot)
  const originLat = origin?.point.lat
  const originLng = origin?.point.lng

  const titleRef = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    if (focusTitleOnMount && document.activeElement === document.body) {
      titleRef.current?.focus({ preventScroll: true })
    }
  }, [focusTitleOnMount])
  useEffect(() => feed.start(), [feed])
  useEffect(() => {
    const point = originLat === undefined || originLng === undefined ? null : { lat: originLat, lng: originLng }
    feed.update({ visitorId, origin: point, slice, radius, demoHidden })
  }, [feed, visitorId, originLat, originLng, slice, radius, demoHidden])

  function changeSlice(next: SliceKey) {
    setSlice(next)
    storage.setSlice(next)
  }

  function changeRadius(next: RadiusMeters) {
    setRadius(next)
    storage.setRadius(next)
  }

  function changeDemoShown(shown: boolean) {
    setDemoHidden(!shown)
    storage.setDemoHidden(!shown)
  }

  function closeBanner() {
    setBannerClosed(true)
    storage.setDemoBannerClosed(true)
  }

  const locationLabel = locating ? '正在定位…' : (origin?.label ?? '正在定位…')

  return (
    <main className="mx-auto min-h-dvh w-full max-w-[480px] pb-[calc(env(safe-area-inset-bottom)+80px)]">
      <header className="flex items-center justify-between gap-3 px-4 pt-4 pb-2">
        <h1 ref={titleRef} tabIndex={-1} className="shrink-0 text-lg font-semibold outline-none">
          引力切片
        </h1>
        <button
          type="button"
          onClick={() => setPickerOpen(true)}
          aria-label={`当前位置：${locationLabel}，点按更换`}
          className="focus-ring -mr-2 flex h-11 min-w-0 cursor-pointer items-center gap-1 rounded-card px-2 text-sm text-text-secondary transition-[transform] duration-press ease-soft active:scale-[0.97]"
        >
          <MapPin size={18} strokeWidth={1.5} className="shrink-0" aria-hidden />
          <span className="truncate">{locationLabel}</span>
          <ChevronDown size={18} strokeWidth={1.5} className="shrink-0" aria-hidden />
        </button>
      </header>

      <SliceBar
        value={slice}
        onChange={changeSlice}
        panelId={PANEL_ID}
        className="sticky top-0 z-30 border-b border-line px-2"
      />

      <div className="space-y-3 px-4 pt-4">
        {bannerClosed ? null : <DemoBanner onClose={closeBanner} />}
        {locating && !origin ? (
          <LocateNoticeBar
            kind="pending"
            fallbackLabel={DEFAULT_PLACE.name}
            onPickPlace={() => setPickerOpen(true)}
          />
        ) : notice && origin ? (
          <LocateNoticeBar
            kind={notice.kind}
            fallbackLabel={origin.label}
            onPickPlace={() => setPickerOpen(true)}
            onRetry={notice.kind === 'unavailable' ? () => void locate() : undefined}
          />
        ) : null}
      </div>

      <LiveFeed
        state={feedState}
        slice={slice}
        radius={radius}
        demoHidden={demoHidden}
        onRadiusChange={changeRadius}
        onRetry={feed.refresh}
        onShowDemo={() => changeDemoShown(true)}
      />

      <section className="mt-8 px-4">
        <div className="overflow-hidden rounded-card bg-surface">
          <SwitchRow label="显示演示信号" checked={!demoHidden} onChange={changeDemoShown} />
        </div>
        <p className="mt-2 px-4 text-xs text-text-secondary text-pretty">
          演示信号只在这台设备上生成，别人看不到。
        </p>
      </section>

      <PlacePickerDrawer
        open={pickerOpen}
        onOpenChange={setPickerOpen}
        places={PLACES}
        currentPlaceId={origin && !locating ? origin.placeId : null}
        locating={locating}
        onPick={(place) => {
          choosePlace(place)
          setPickerOpen(false)
        }}
        onLocate={() => {
          setPickerOpen(false)
          void locate()
        }}
      />
    </main>
  )
}

interface LiveFeedProps {
  state: FeedState
  slice: SliceKey
  radius: RadiusMeters
  demoHidden: boolean
  onRadiusChange: (radius: RadiusMeters) => void
  onRetry: () => void
  onShowDemo: () => void
}

/**
 * 计数行 + 列表面板。订阅共享时钟：倒计时归零的信号立即从展示层移除（数据层仍按惰性过期，下次查询落库），
 * 当前切片因此变空就进入空状态。时钟每秒只让本组件重渲染，行组件靠 memo 跳过。
 */
function LiveFeed({ state, slice, radius, demoHidden, onRadiusChange, onRetry, onShowDemo }: LiveFeedProps) {
  const now = useNow()
  const reduceMotion = useReducedMotion()
  const live = useMemo<FeedState>(() => {
    if (state.status !== 'ready') return state
    const signals = state.signals.filter((signal) => Date.parse(signal.expiresAt) > now)
    return signals.length === state.signals.length ? state : { ...state, signals }
  }, [state, now])
  const count = live.status === 'ready' ? live.signals.length : null

  return (
    <>
      <div className="flex items-center justify-between gap-3 px-4 pt-6 pb-2">
        <p aria-live="polite" className="min-w-0 pl-4 text-xs text-text-secondary tnum">
          {formatRadius(radius)} 内{count === null ? '' : ` · ${count} 条`}
        </p>
        <RadiusSwitch value={radius} onChange={onRadiusChange} className="w-[184px] shrink-0" />
      </div>

      <section
        id={PANEL_ID}
        role="tabpanel"
        aria-labelledby={sliceTabId(slice)}
        aria-busy={live.status === 'loading'}
        className="px-4"
      >
        {/* 按结果所属查询分 key：换切片/半径/原点时整体重挂（淡入、不播行退场），同一查询内只有到期的行淡出 */}
        <motion.div
          key={live.status === 'ready' ? live.queryKey : live.status}
          initial={{ opacity: reduceMotion ? 1 : 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.16, ease: [0.23, 1, 0.32, 1] }}
        >
          <FeedBody
            state={live}
            slice={slice}
            radius={radius}
            demoHidden={demoHidden}
            onRetry={onRetry}
            onWiden={() => onRadiusChange(5000)}
            onShowDemo={onShowDemo}
          />
        </motion.div>
      </section>
    </>
  )
}

interface FeedBodyProps {
  state: FeedState
  slice: SliceKey
  radius: RadiusMeters
  demoHidden: boolean
  onRetry: () => void
  onWiden: () => void
  onShowDemo: () => void
}

function FeedBody({ state, slice, radius, demoHidden, onRetry, onWiden, onShowDemo }: FeedBodyProps) {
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

  if (state.signals.length === 0) {
    const sliceName = sliceMeta(slice).name
    if (demoHidden) {
      return (
        <div className="rounded-card bg-surface">
          <EmptyState
            icon={Radar}
            title={`附近还没有真实的「${sliceName}」信号`}
            description="演示信号已隐藏。打开它，看看信号在广场上是什么样子。"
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
          title={`${formatRadius(radius)} 内还没人发「${sliceName}」`}
          description={radius < 5000 ? '换个话题看看，或者把范围放大一些。' : '换个话题看看，或者晚点再来。'}
          action={
            radius < 5000 ? (
              <Button variant="secondary" className="px-6" onClick={onWiden}>
                扩大到 5km
              </Button>
            ) : undefined
          }
        />
      </div>
    )
  }

  return <SignalList signals={state.signals} />
}

function SignalList({ signals }: { signals: NearbySignal[] }) {
  const reduceMotion = useReducedMotion()
  return (
    <ul className="divide-y divide-line overflow-hidden rounded-card bg-surface">
      <AnimatePresence initial={false}>
        {signals.map((signal) => (
          <motion.li
            key={signal.id}
            exit={{ opacity: 0 }}
            transition={{ duration: reduceMotion ? 0 : 0.16, ease: [0.23, 1, 0.32, 1] }}
          >
            <SignalRow signal={signal} />
          </motion.li>
        ))}
      </AnimatePresence>
    </ul>
  )
}

const SignalRow = memo(function SignalRow({ signal }: { signal: NearbySignal }) {
  return (
    <SignalCard
      variant="row"
      showSlice={false}
      slice={sliceMeta(signal.slice)}
      message={signal.note || signal.placeLabel}
      landmark={signal.note ? signal.placeLabel : undefined}
      distance={formatDistanceBand(signal.distanceBand)}
      need={signal.need}
      expiresAt={signal.expiresAt}
      demo={signal.isDemo}
    />
  )
})
