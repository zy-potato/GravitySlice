import { memo, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { ChevronDown, CloudOff, MapPin, Radar } from 'lucide-react'
import { toast } from 'sonner'
import { DataError, data, type NearbySignal, type RadiusMeters, type ResponseStatus, type SliceKey } from '@/data'
import { DEFAULT_PLACE } from '@/lib/location'
import { placeDisplayName } from '@/lib/places'
import { storage } from '@/app/storage'
import { isLive, signalsOf } from '@/app/shell/useMySignals'
import { createNearbyFeed, type FeedState, type NearbyFeed } from '@/app/nearby/nearbyFeed'
import { PINNED_TITLE_ID, locationLabelOf, meetPath, scopeLabelOf, useShell } from '@/app/shell/ShellContext'
import { SignalResponders } from '@/app/shell/SignalResponders'
import { responseSummary, responsesFor } from '@/app/shell/useResponses'
import { Button } from '@/components/Button'
import { DemoBanner } from '@/components/DemoBanner'
import { EmptyState } from '@/components/EmptyState'
import { CITY_RADIUS, formatDistanceBand, formatRadius } from '@/components/format'
import { LocateNoticeBar } from '@/components/LocateNoticeBar'
import { MySignalCard } from '@/components/MySignalCard'
import { PageHeader } from '@/components/PageHeader'
import { RadiusSwitch } from '@/components/RadiusSwitch'
import { SignalCard } from '@/components/SignalCard'
import { SignalListSkeleton } from '@/components/SignalListSkeleton'
import { SliceBar } from '@/components/SliceBar'
import { sliceMeta, sliceTabId } from '@/components/slices'
import { SwitchRow } from '@/components/SwitchRow'
import { useNow } from '@/components/useNow'

const PANEL_ID = 'nearby-panel'
const PENDING_HINT_DELAY_MS = 800

/** 「想加入」成功后的本地状态：在 after 号及更早的查询结果上生效，之后发出的查询以数据层为准（DATA §14.5） */
interface JoinMark {
  status: ResponseStatus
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

/**
 * 附近（`/`，原「引力广场」）：切片栏 + 半径 + 附近信号列表。
 * 原点与半径来自外壳（ShellContext），与电脑右栏的位置卡共用同一份；选位置抽屉也由外壳持有。
 * 电脑宽度下右栏已有位置卡和演示说明，这里的位置按钮与顶部演示提示条只在 <1024 显示。
 */
export function NearbyPage() {
  const { visitorId, location, radius, setRadius, slice, setSlice, openPlacePicker } = useShell()
  const { origin, locating, notice, locate } = location
  const [demoHidden, setDemoHidden] = useState(storage.getDemoHidden)
  const [bannerClosed, setBannerClosed] = useState(storage.getDemoBannerClosed)

  const [feed] = useState(() => createNearbyFeed((reason) => toast.error(reason, { id: 'nearby-error' })))
  const feedState = useSyncExternalStore(feed.subscribe, feed.getSnapshot)
  const { marks, joining, join, announcement } = useJoin(visitorId, feed, feedState)
  const { joinSettledTick } = useShell()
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

  useEffect(() => feed.start(), [feed])
  // 外壳的回应快查有了结果（同意 / 婉拒 / 信号没了）：补查一次列表，行内状态跟上（DATA §16.4）
  useEffect(() => {
    if (joinSettledTick > 0) feed.refresh()
  }, [feed, joinSettledTick])
  useEffect(() => {
    const point = originLat === undefined || originLng === undefined ? null : { lat: originLat, lng: originLng }
    feed.update({ visitorId, origin: point, slice, radius, demoHidden })
  }, [feed, visitorId, originLat, originLng, slice, radius, demoHidden])

  function changeDemoShown(shown: boolean) {
    setDemoHidden(!shown)
    storage.setDemoHidden(!shown)
  }

  function closeBanner() {
    setBannerClosed(true)
    storage.setDemoBannerClosed(true)
  }

  const locationLabel = locationLabelOf(location)

  return (
    <div>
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

      {/* 电脑宽度下演示提示条隐藏（右栏有演示说明），容器去掉顶部留白，免得切片栏下空出一截 */}
      <div className="flex flex-col gap-3 px-4 pt-4 lg:pt-0">
        {bannerClosed ? null : (
          <div className="lg:hidden">
            <DemoBanner onClose={closeBanner} />
          </div>
        )}
        {awaitingFirstFix ? (
          pendingHint ? (
            <div className="lg:mt-4">
              <LocateNoticeBar kind="pending" fallbackLabel={placeDisplayName(DEFAULT_PLACE)} onPickPlace={openPlacePicker} />
            </div>
          ) : null
        ) : notice && origin ? (
          <div className="lg:mt-4">
            <LocateNoticeBar
              kind={notice.kind}
              fallbackLabel={origin.label}
              onPickPlace={openPlacePicker}
              onRetry={notice.kind === 'unavailable' ? () => void locate() : undefined}
            />
          </div>
        ) : null}
      </div>

      <MyPinnedSignal slice={slice} />

      <LiveFeed
        state={feedState}
        slice={slice}
        radius={radius}
        scope={scopeLabelOf(radius, location)}
        demoHidden={demoHidden}
        onRadiusChange={setRadius}
        onRetry={feed.retry}
        onShowDemo={() => changeDemoShown(true)}
        marks={marks}
        joining={joining}
        onJoin={join}
      />

      {/* 等待中的回应有了结果：同意由轻提示播报（sonner 自带读屏通知），婉拒只在这里告诉读屏，不弹提示 */}
      <p className="sr-only" aria-live="polite">
        {announcement}
      </p>

      <section className="mt-8 px-4">
        <div className="overflow-hidden rounded-card bg-surface">
          <SwitchRow label="显示演示信号" checked={!demoHidden} onChange={changeDemoShown} />
        </div>
        <p className="mt-2 px-4 text-xs text-text-secondary text-pretty lg:hidden">
          演示信号只在这台设备上生成，别人看不到。
        </p>
      </section>
    </div>
  )
}

/**
 * 我在当前切片上进行中的信号（DATA §11.3）：自己的信号不在 getNearbySignals 里，用 listMySignals 取，
 * 置顶在列表之上（不进 #nearby-panel，计数只算别人的）。每切片至多 1 条；倒计时归零即隐藏。
 */
function MyPinnedSignal({ slice }: { slice: SliceKey }) {
  const { mySignals, endSignal, responses } = useShell()
  const now = useNow()
  const reduceMotion = useReducedMotion()
  const mine = signalsOf(mySignals).find((signal) => signal.slice === slice && isLive(signal, now))

  return (
    <AnimatePresence initial={false}>
      {mine ? (
        <motion.section
          key={mine.id}
          aria-labelledby={PINNED_TITLE_ID}
          initial={{ opacity: 0, scale: reduceMotion ? 1 : 0.96 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, transition: { duration: 0.16 } }}
          transition={{ duration: 0.2, ease: [0.23, 1, 0.32, 1] }}
          className="px-4 pt-6"
        >
          <h2 id={PINNED_TITLE_ID} tabIndex={-1} className="sr-only">
            我发起的「{sliceMeta(slice).name}」信号
          </h2>
          <MySignalCard
            slice={mine.slice}
            note={mine.note}
            placeLabel={mine.placeLabel}
            remaining={mine.remaining}
            expiresAt={mine.expiresAt}
            responseCount={mine.responseCount}
            statusText={responseSummary(responsesFor(responses, mine), mine.responseCount)}
            showSlice={false}
            signalId={mine.id}
            onEnd={() => endSignal(mine.id)}
          >
            <SignalResponders signal={mine} />
          </MySignalCard>
        </motion.section>
      ) : null}
    </AnimatePresence>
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
  onRetry: () => void
  onShowDemo: () => void
  marks: ReadonlyMap<string, JoinMark>
  joining: ReadonlySet<string>
  onJoin: (signal: NearbySignal) => void
}

/**
 * 计数行 + 列表面板。订阅共享时钟：倒计时归零的信号立即从展示层移除（数据层仍按惰性过期，下次查询落库），
 * 当前切片因此变空就进入空状态。时钟每秒只让本组件重渲染，行组件靠 memo 跳过。
 */
function LiveFeed({
  state,
  slice,
  radius,
  scope,
  demoHidden,
  onRadiusChange,
  onRetry,
  onShowDemo,
  marks,
  joining,
  onJoin,
}: LiveFeedProps) {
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
      {/* 手机：半径切换整行在上、计数作为列表的组标题在下；≥640 两者同一行（计数左、切换右） */}
      <div className="flex flex-col gap-2 px-4 pt-6 pb-2 sm:flex-row-reverse sm:items-center sm:justify-between sm:gap-3">
        <RadiusSwitch value={radius} onChange={onRadiusChange} className="w-full shrink-0 sm:w-[232px]" />
        <p aria-live="polite" className="min-w-0 pl-4 text-xs text-text-secondary tnum">
          {scope}
          {count === null ? '' : ` · ${count} 条`}
        </p>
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
            onWiden={() => onRadiusChange(radius < 5000 ? 5000 : CITY_RADIUS)}
            onShowDemo={onShowDemo}
            marks={marks}
            joining={joining}
            onJoin={onJoin}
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
  marks: ReadonlyMap<string, JoinMark>
  joining: ReadonlySet<string>
  onJoin: (signal: NearbySignal) => void
}

function FeedBody({ state, slice, radius, demoHidden, onRetry, onWiden, onShowDemo, marks, joining, onJoin }: FeedBodyProps) {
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

  return <SignalList signals={state.signals} ticket={state.ticket} marks={marks} joining={joining} onJoin={onJoin} />
}

interface SignalListProps {
  signals: NearbySignal[]
  ticket: number
  marks: ReadonlyMap<string, JoinMark>
  joining: ReadonlySet<string>
  onJoin: (signal: NearbySignal) => void
}

function SignalList({ signals, ticket, marks, joining, onJoin }: SignalListProps) {
  const reduceMotion = useReducedMotion()
  const { findMeetRoom, refreshMeetRooms } = useShell()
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
      <AnimatePresence initial={false}>
        {signals.map((signal, i) => (
          <motion.li
            key={signal.id}
            exit={{ opacity: 0 }}
            transition={{ duration: reduceMotion ? 0 : 0.16, ease: [0.23, 1, 0.32, 1] }}
          >
            <SignalRow
              signal={signal}
              myResponse={responses[i] ?? null}
              joining={joining.has(signal.id)}
              onJoin={onJoin}
              roomId={roomIds[i] ?? null}
            />
          </motion.li>
        ))}
      </AnimatePresence>
    </ul>
  )
}

interface SignalRowProps {
  signal: NearbySignal
  myResponse: ResponseStatus | null
  joining: boolean
  onJoin: (signal: NearbySignal) => void
  /** 对方已同意后的接头房间（DATA §15.3）；找不到为 null，不显示入口 */
  roomId: string | null
}

const SignalRow = memo(function SignalRow({ signal, myResponse, joining, onJoin, roomId }: SignalRowProps) {
  return (
    <SignalCard
      meetHref={roomId ? meetPath(roomId) : null}
      variant="row"
      showSlice={false}
      signalId={signal.id}
      myResponse={myResponse}
      joining={joining}
      onJoin={() => onJoin(signal)}
      slice={sliceMeta(signal.slice)}
      message={signal.note || signal.placeLabel}
      landmark={signal.note ? signal.placeLabel : undefined}
      distance={formatDistanceBand(signal.distanceBand)}
      remaining={signal.remaining}
      expiresAt={signal.expiresAt}
      demo={signal.isDemo}
    />
  )
})

/**
 * 回应方「想加入」（DATA §14.5、§16.4）：点了立刻显示「等对方同意」，请求中挡住重复点击；成功后记下本地状态并补查一次，
 * 等待中的交给外壳快查（演示信号每秒、真实信号每 5 秒，最多 30 秒），附近列表的 15 秒轮询兜底；
 * 失败按 code 轻提示并退回原状态（结束、人齐了、不存在时顺手刷新列表）。
 * 等待中的回应有了结果：同意由外壳轻提示「对方同意了」+「去接头」（快查与兜底谁先看到都只提示一次），
 * 婉拒只给读屏一句话，行内都会显示新状态。
 */
function useJoin(visitorId: string, feed: NearbyFeed, feedState: FeedState) {
  const { watchJoin, announceAccepted } = useShell()
  const [marks, setMarks] = useState<ReadonlyMap<string, JoinMark>>(() => new Map())
  const [joining, setJoining] = useState<ReadonlySet<string>>(() => new Set())
  const inFlight = useRef(new Set<string>())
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

  const join = useCallback(
    async (signal: NearbySignal) => {
      if (inFlight.current.has(signal.id)) return
      inFlight.current.add(signal.id)
      setJoining(new Set(inFlight.current))
      const before = seen.current.get(signal.id) ?? signal.myResponse
      seen.current.set(signal.id, 'pending')
      try {
        const response = await data.respond(visitorId, signal.id)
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

  return { marks, joining, join, announcement }
}
