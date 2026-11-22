import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { CloudOff } from 'lucide-react'
import { toast } from 'sonner'
import { DataError, data, type PlaceHit, type RadiusMeters, type SliceKey } from '@/data'
import { DEFAULT_PLACE } from '@/lib/location'
import { pushRecentPlace } from '@/lib/places'
import {
  enterWithFallback,
  isUnauthorized,
  onUnauthorized,
  retireIdentity,
  useDataMode,
  type FallbackReason,
} from '@/app/dataMode'
import { RECENT_PLACES_MAX, storage } from '@/app/storage'
import { Welcome } from '@/app/home/Welcome'
import { restoreLocalPostsOnce } from '@/app/plaza/localPosts'
import { originFromPlace, restoreOrigin, useOrigin } from '@/app/nearby/useOrigin'
import { AppShell } from '@/app/shell/AppShell'
import { ComposeDrawer } from '@/app/shell/ComposeDrawer'
import { enterAsNewVisitor, readReturningVisitor, renameVisitor, restoreVisitor, type Me } from '@/app/shell/identity'
import { hasResponders, revealResponders } from '@/app/shell/reveal'
import type { PostSource } from '@/app/shell/postSignal'
import { ShellContext, type ShellValue } from '@/app/shell/ShellContext'
import { useJoinWatch } from '@/app/shell/useJoinWatch'
import { useMeetRooms } from '@/app/shell/useMeetRooms'
import { useMySignals } from '@/app/shell/useMySignals'
import { useResponses } from '@/app/shell/useResponses'
import { AppToaster } from '@/components/AppToaster'
import { BrandMark } from '@/components/BrandMark'
import { Button } from '@/components/Button'
import { EmptyState } from '@/components/EmptyState'
import { PlacePickerDrawer } from '@/components/PlacePickerDrawer'
import { VisitorAvatar } from '@/components/VisitorAvatar'

type Phase =
  | { kind: 'welcome' }
  /** 回访者：等 ensureVisitor 幂等重建完成再挂外壳（附近查询要求访客已存在） */
  | { kind: 'restoring' }
  | { kind: 'restore-error'; reason: string }
  | { kind: 'entered'; me: Me; fromWelcome: boolean }

function reasonOf(error: unknown, fallback: string): string {
  return error instanceof DataError ? error.reason : fallback
}

/** 退回本机演示后的一次性轻提示（DATA §13.4）；常驻说明见 LocalOnlyNote */
const FALLBACK_TOAST: Record<FallbackReason, string> = {
  busy: '现在人多，先带你看演示',
  offline: '没能连上，先带你看演示',
}

function toastFallback(reason: FallbackReason | null) {
  if (reason) toast(FALLBACK_TOAST[reason], { id: 'data-fallback' })
}

/** 身份失效换新身份后，进入时的轻提示（DATA §11.2 第 5 步） */
const IDENTITY_RENEWED_TEXT = '身份已失效，已为你换一个新代号'

/**
 * 应用根：新访客只看到首屏（不显示导航）；进入后才挂外壳（DATA §11.2）。
 * 定位原点、半径、当前切片、我的信号、选位置抽屉与发起抽屉都放在这一层，所有页面与右栏共用。
 */
export function AppRoot() {
  const [returning] = useState(readReturningVisitor)
  const [phase, setPhase] = useState<Phase>(() => (returning ? { kind: 'restoring' } : { kind: 'welcome' }))
  const [entering, setEntering] = useState(false)
  /** 首屏内联说明（身份失效被送回首屏、进入失败的原因） */
  const [welcomeNotice, setWelcomeNotice] = useState<string | null>(null)
  // 回访者沿用上次原点（无记忆则默认地标），不自动弹定位；新访客等点「进入」再请求定位
  const location = useOrigin(() => (returning ? (restoreOrigin() ?? originFromPlace(DEFAULT_PLACE)) : null))
  const [radius, setRadiusState] = useState<RadiusMeters>(storage.getRadius)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [recentPlaceIds, setRecentPlaceIds] = useState(storage.getRecentPlaces)
  const [composeOpen, setComposeOpen] = useState(false)
  /** 打开发起抽屉的时刻：抽屉按它判断哪些信号还在进行中，不订阅秒级时钟（code D-1） */
  const [composeOpenedAt, setComposeOpenedAt] = useState(0)
  /** 「转成信号」时按哪篇帖子预填；普通「发起」为 null */
  const [composePost, setComposePost] = useState<PostSource | null>(null)
  const [slice, setSliceState] = useState<SliceKey>(storage.getSlice)

  // 回访者重建身份；卸载或重试时丢弃过期结果（StrictMode 下第一次的结果被忽略，ensureVisitor 本身幂等）。
  // 站点连不上 / 被限流 → 退回本机演示再进（enterWithFallback）；身份失效由下面的 onUnauthorized 统一处理
  useEffect(() => {
    if (phase.kind !== 'restoring' || !returning) return
    let cancelled = false
    enterWithFallback(() => restoreVisitor(returning)).then(
      ({ value: me, fellBack }) => {
        if (cancelled) return
        setPhase({ kind: 'entered', me, fromWelcome: false })
        toastFallback(fellBack)
      },
      (error: unknown) => {
        if (cancelled || isUnauthorized(error)) return
        setPhase({ kind: 'restore-error', reason: reasonOf(error, '网络开小差了，请稍后重试') })
      },
    )
    return () => {
      cancelled = true
    }
  }, [phase.kind, returning])

  // 身份失效（任何调用 401，DATA §11.2 第 5 步）：清本机身份、收起抽屉、回到首屏；下次进入用全新身份并轻提示。
  // 同一时刻可能有好几个请求一起 401，处理是幂等的。
  // 首屏阶段什么都不做（code C-1）：点「进入」时的 401 由 handleEnter 自己换新身份，其余只可能是旧身份迟到的 401。
  // 只清本页正在用的那个身份：存储里已是别的 id（另一个标签页换过身份）就不动它，回首屏后再进入会沿用那一个
  const phaseKind = useRef(phase.kind)
  const activeId = useRef<string | null>(returning?.id ?? null)
  useEffect(() => {
    phaseKind.current = phase.kind
    activeId.current = phase.kind === 'entered' ? phase.me.id : phase.kind === 'welcome' ? null : (returning?.id ?? null)
  }, [phase, returning])
  const identityRenewed = useRef(false)
  useEffect(
    () =>
      onUnauthorized(() => {
        if (phaseKind.current === 'welcome') return
        if (storage.getVisitorId() === activeId.current) storage.clearIdentity()
        retireIdentity()
        identityRenewed.current = true
        phaseKind.current = 'welcome'
        setComposeOpen(false)
        setPickerOpen(false)
        setPhase({ kind: 'welcome' })
        setWelcomeNotice('这台设备上的身份已失效。重新进入就好，会换一个新代号。')
      }),
    [],
  )

  const setRadius = useCallback((next: RadiusMeters) => {
    setRadiusState(next)
    storage.setRadius(next)
  }, [])
  const setSlice = useCallback((next: SliceKey) => {
    setSliceState(next)
    storage.setSlice(next)
  }, [])
  const openPlacePicker = useCallback(() => setPickerOpen(true), [])

  const me = phase.kind === 'entered' ? phase.me : null
  const visitorId = me?.id ?? null
  // 自己发过的广场帖子（存在本机 IndexedDB）：访客就绪就开始恢复，广场页取列表前会再等它（DATA §20.2）
  useEffect(() => {
    if (visitorId) void restoreLocalPostsOnce(visitorId)
  }, [visitorId])
  const { state: mySignals, refresh: refreshMySignals, added: addMySignal, end: endMySignal } = useMySignals(visitorId)
  const { state: meetRooms, refresh: refreshMeetRooms, remember: rememberRoom, findRoom: findMeetRoom } = useMeetRooms(visitorId)
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const pathnameRef = useRef(pathname)
  useEffect(() => {
    pathnameRef.current = pathname
  }, [pathname])
  /** 轻提示「去看看」：当前页上有这张卡片（附近页置顶或「我的」页）就地滚过去；否则切到它的切片、回附近页 */
  const showResponders = useCallback(
    (signalId: string, signalSlice: SliceKey) => {
      if (!hasResponders(signalId)) {
        setSlice(signalSlice)
        if (pathnameRef.current !== '/') navigate('/')
      }
      revealResponders(signalId)
    },
    [setSlice, navigate],
  )
  const { responses, retryResponses, actOnResponse, freshResponses, revealTick } = useResponses(
    visitorId,
    mySignals,
    refreshMySignals,
    rememberRoom,
    showResponders,
  )
  const findMyRoom = useCallback((signalId: string) => findMeetRoom(signalId), [findMeetRoom])
  const { watchJoin, announceAccepted, settledTick: joinSettledTick } = useJoinWatch(visitorId, {
    refreshMeetRooms,
    findMeetRoom: findMyRoom,
  })

  // 打开发起抽屉时顺手刷新一次，第 ① 步标出的「进行中」以数据层为准（到期的已落为 expired）
  // 收起还挂着的轻提示：手机上它浮在底部，会盖住抽屉里的提示与按钮
  const openCompose = useCallback(() => {
    toast.dismiss()
    setComposePost(null)
    setComposeOpenedAt(Date.now())
    setComposeOpen(true)
    void refreshMySignals()
  }, [refreshMySignals])

  // 「转成信号」：同一个抽屉，按帖子预填（DATA §27.5）；只留预填用得到的字段
  const composeFromPost = useCallback(
    (post: PostSource) => {
      toast.dismiss()
      setComposePost({ id: post.id, title: post.title, text: post.text, slice: post.slice, placeId: post.placeId })
      setComposeOpenedAt(Date.now())
      setComposeOpen(true)
      void refreshMySignals()
    },
    [refreshMySignals],
  )

  const endSignal = useCallback(
    async (signalId: string) => {
      try {
        await endMySignal(signalId)
        toast.success('这条信号已结束', { id: 'signal-ended' })
        return true
      } catch (error) {
        toast.error(reasonOf(error, '没结束成功，请稍后重试'), { id: 'signal-ended' })
        return false
      }
    },
    [endMySignal],
  )

  const [blockTick, setBlockTick] = useState(0)
  const notifyBlocked = useCallback(() => {
    setBlockTick((tick) => tick + 1)
    void refreshMeetRooms()
    // 被拉黑的人举过的手不再算数：「想加入的人」随「我的信号」一起重取
    void refreshMySignals()
  }, [refreshMeetRooms, refreshMySignals])

  const renameMe = useCallback(
    async (name: string) => {
      if (!visitorId) return
      const renamed = await renameVisitor(visitorId, name)
      setPhase((prev) => (prev.kind === 'entered' ? { ...prev, me: renamed } : prev))
    },
    [visitorId],
  )

  const shell = useMemo<ShellValue | null>(
    () =>
      me
        ? {
            visitorId: me.id,
            me,
            location,
            radius,
            setRadius,
            slice,
            setSlice,
            openPlacePicker,
            openCompose,
            composeFromPost,
            mySignals,
            refreshMySignals,
            addMySignal,
            endSignal,
            responses,
            retryResponses,
            actOnResponse,
            freshResponses,
            revealTick,
            watchJoin,
            announceAccepted,
            joinSettledTick,
            renameMe,
            meetRooms,
            refreshMeetRooms,
            findMeetRoom,
            blockTick,
            notifyBlocked,
          }
        : null,
    [
      me,
      location,
      radius,
      setRadius,
      slice,
      setSlice,
      openPlacePicker,
      openCompose,
      composeFromPost,
      mySignals,
      refreshMySignals,
      addMySignal,
      endSignal,
      responses,
      retryResponses,
      actOnResponse,
      freshResponses,
      revealTick,
      watchJoin,
      announceAccepted,
      joinSettledTick,
      renameMe,
      meetRooms,
      refreshMeetRooms,
      findMeetRoom,
      blockTick,
      notifyBlocked,
    ],
  )

  async function handleEnter() {
    if (entering) return
    setEntering(true)
    setWelcomeNotice(null)
    try {
      // 本机没有可复用的 id 与密钥时，这次进入用的就是全新身份（判定与 enterAsNewVisitor 一致）
      const freshIdentity = storage.getVisitorId() === null || storage.getVisitorKey() === null
      let result
      try {
        result = await enterWithFallback(enterAsNewVisitor, { freshIdentity })
      } catch (error) {
        if (!isUnauthorized(error)) throw error
        // 本机留着的 id 与密钥站点不认：清掉，用全新身份再进一次；仍被拒就是部署问题，退回本机演示，不再重试（code C-2）
        storage.clearIdentity()
        retireIdentity()
        identityRenewed.current = true
        result = await enterWithFallback(enterAsNewVisitor, { freshIdentity: true })
      }
      const entered = result.value
      // 退回本机演示时不说「身份已失效」：那多半是部署问题，照常报代号
      const renewed = identityRenewed.current && !result.fellBack
      identityRenewed.current = false
      setPhase({ kind: 'entered', me: entered, fromWelcome: true })
      void location.locate()
      // 一次性轻提示：告诉新访客系统给了他什么代号和头像（「我的」页与电脑左栏随后一直可见）
      const nameText = renewed ? `${IDENTITY_RENEWED_TEXT}：${entered.name}` : `你的随机代号：${entered.name}`
      const fellBack = result.fellBack
      toast(fellBack ? FALLBACK_TOAST[fellBack] : nameText, {
        id: 'welcome-identity',
        icon: <VisitorAvatar seed={entered.avatarSeed} size={20} />,
        // 退回本机时只发一条：首行退回原因、次行代号，不和另一条提示叠在一起（design A-1）
        description: fellBack ? nameText : undefined,
        // 两行或拼接新代号后必折两行时，胶囊会变成大圆头，改用卡片圆角（A-3）
        style: fellBack || renewed ? { borderRadius: 'var(--radius-card)' } : undefined,
        classNames: { description: 'text-xs! text-text-secondary!' },
      })
    } catch (error) {
      setWelcomeNotice(reasonOf(error, '进入失败，请刷新后重试'))
    } finally {
      setEntering(false)
    }
  }

  const { origin, locating, locate, choosePlace, chooseSearched } = location
  // 搜索更多地点只在 site 模式、已有访客身份时提供（DATA §19.3）；local 与退回本机演示时界面不变
  const siteMode = useDataMode() === 'site'
  const originCityName = origin?.city?.name
  const searchMore = useMemo(
    () =>
      siteMode && visitorId
        ? (query: string) => data.searchPlaces(visitorId, query, originCityName ? { city: originCityName } : undefined)
        : undefined,
    [siteMode, visitorId, originCityName],
  )

  return (
    <>
      {shell ? (
        <ShellContext value={shell}>
          <AppShell focusTitleOnMount={phase.kind === 'entered' && phase.fromWelcome} />
          <PlacePickerDrawer
            open={pickerOpen}
            onOpenChange={setPickerOpen}
            currentPlaceId={origin && !locating ? origin.placeId : null}
            currentCityId={origin?.city?.id ?? null}
            recentPlaceIds={recentPlaceIds}
            locating={locating}
            locateSelected={!locating && origin?.source === 'located'}
            currentSearchedLabel={origin?.source === 'search' ? origin.label : undefined}
            searchMore={searchMore}
            onPickHit={(hit: PlaceHit) => {
              // 搜索到的地点不记进「最近使用」（DATA §19 不做搜索历史）
              chooseSearched(hit)
              setPickerOpen(false)
            }}
            onPick={(place) => {
              choosePlace(place)
              const next = pushRecentPlace(recentPlaceIds, place.id, RECENT_PLACES_MAX)
              setRecentPlaceIds(next)
              storage.setRecentPlaces(next)
              setPickerOpen(false)
            }}
            onLocate={() => {
              setPickerOpen(false)
              void locate()
            }}
          />
          <ComposeDrawer
            open={composeOpen}
            openedAt={composeOpenedAt}
            onOpenChange={setComposeOpen}
            recentPlaceIds={recentPlaceIds}
            fromPost={composePost}
          />
        </ShellContext>
      ) : phase.kind === 'welcome' ? (
        <Welcome onEnter={() => void handleEnter()} entering={entering} notice={welcomeNotice} />
      ) : phase.kind === 'restore-error' ? (
        <RestoreError
          reason={phase.reason}
          onRetry={() => setPhase({ kind: 'restoring' })}
          onRestart={() => setPhase({ kind: 'welcome' })}
        />
      ) : (
        <Restoring />
      )}
      <AppToaster />
    </>
  )
}

const RESTORING_HINT_DELAY_MS = 300

/**
 * 回访者重建身份中（站点模式要等一次请求，最长约 10 秒）：约 300ms 后才显示品牌标识与「正在进入…」，
 * local 模式几乎同步完成，不会闪一下。
 */
function Restoring() {
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setVisible(true), RESTORING_HINT_DELAY_MS)
    return () => clearTimeout(timer)
  }, [])
  return (
    <main aria-busy className="mx-auto flex min-h-dvh w-full max-w-[480px] flex-col items-center justify-center gap-4 px-4">
      {visible ? (
        <>
          <BrandMark size={44} className="text-text" />
          <p role="status" className="text-sm text-text-secondary">
            正在进入…
          </p>
        </>
      ) : null}
    </main>
  )
}

/** 回访者身份没能重建（站点模式下多为网络问题）：可重试，或回到首屏重新进入 */
function RestoreError({ reason, onRetry, onRestart }: { reason: string; onRetry: () => void; onRestart: () => void }) {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-[480px] flex-col justify-center px-4">
      <div className="rounded-card bg-surface">
        <EmptyState
          icon={CloudOff}
          title="没能连上"
          description={reason}
          action={
            <div className="flex flex-col items-center gap-2">
              <Button variant="secondary" className="px-6" onClick={onRetry}>
                重试
              </Button>
              <Button variant="text" className="px-6" onClick={onRestart}>
                回到首页
              </Button>
            </div>
          }
        />
      </div>
    </main>
  )
}
