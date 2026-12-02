import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { CloudOff } from 'lucide-react'
import { toast } from 'sonner'
import {
  DataError,
  data,
  type AccountView,
  type AchievementKey,
  type AuthenticateResult,
  type PlaceHit,
  type RadiusMeters,
  type SliceKey,
} from '@/data'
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
import { migrateLocalVisitorData, restoreLocalPostsOnce } from '@/app/plaza/localPosts'
import { resetPlazaSession } from '@/app/plaza/plazaSession'
import { invalidateSearchResults } from '@/app/search/searchSession'
import { originFromPlace, restoreOrigin, useOrigin } from '@/app/nearby/useOrigin'
import { AppShell } from '@/app/shell/AppShell'
import {
  DELETED_ACCOUNT_NOTICE,
  DeletedAccountError,
  activateAccountSession,
  cleanupCompletedAccountDeletion,
  enterAsNewVisitor,
  logoutCurrentIdentity,
  meFromAccount,
  persistLocalAccounts,
  persistLocalFollows,
  readReturningVisitor,
  renameVisitor,
  restoreVisitor,
  type Me,
} from '@/app/shell/identity'
import { hasResponders, revealResponders } from '@/app/shell/reveal'
import type { PostSource } from '@/app/shell/postSignal'
import { ShellContext, type ShellValue } from '@/app/shell/ShellContext'
import { useDmUnread } from '@/app/shell/useDmUnread'
import { useJoinWatch } from '@/app/shell/useJoinWatch'
import { useMeetRooms } from '@/app/shell/useMeetRooms'
import { useMySignals } from '@/app/shell/useMySignals'
import { useNotificationUnread } from '@/app/shell/useNotificationUnread'
import { useResponses } from '@/app/shell/useResponses'
import { AppToaster } from '@/components/AppToaster'
import { BrandMark } from '@/components/BrandMark'
import { Button } from '@/components/Button'
import { EmptyState } from '@/components/EmptyState'
import { VisitorAvatar } from '@/components/VisitorAvatar'
import { ComposeDrawer, PlacePickerDrawer } from '@/app/lazySheets'
import { LazySheet } from '@/components/LazySheet'

const Welcome = lazy(() => import('@/app/home/Welcome').then((m) => ({ default: m.Welcome })))
const footprintPath = (highlight?: AchievementKey | null) =>
  highlight ? `/me/footprint?highlight=${encodeURIComponent(highlight)}` : '/me/footprint'


type Phase =
  | { kind: 'welcome' }
  /** 回访者：等身份幂等重建完成再挂外壳（附近查询要求访客已存在） */
  | { kind: 'restoring' }
  | { kind: 'restore-error'; reason: string }
  | { kind: 'entered'; me: Me; account: AccountView | null; fromWelcome: boolean }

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
 * 定位原点、半径、当前切片、我的信号、账号状态、选位置抽屉与发起抽屉都放在这一层，所有页面与右栏共用。
 */
export function AppRoot() {
  const [returning] = useState(readReturningVisitor)
  const [phase, setPhase] = useState<Phase>(() => (returning ? { kind: 'restoring' } : { kind: 'welcome' }))
  const [entering, setEntering] = useState(false)
  /** 首屏内联说明（身份失效或账号完成注销后回到首屏、进入失败的原因） */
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

  // 回访者重建身份；若原账号已完成 7 天永久注销则清理身份并回到 Welcome 内联提示，不误调 ensureVisitor
  useEffect(() => {
    if (phase.kind !== 'restoring' || !returning) return
    let cancelled = false
    enterWithFallback(() => restoreVisitor(returning)).then(
      ({ value: restored, fellBack }) => {
        if (cancelled) return
        setPhase({ kind: 'entered', me: restored.me, account: restored.account, fromWelcome: false })
        toastFallback(fellBack)
      },
      (error: unknown) => {
        if (cancelled) return
        if (error instanceof DeletedAccountError) {
          retireIdentity()
          toast.dismiss()
          setPhase({ kind: 'welcome' })
          setWelcomeNotice(error.message || DELETED_ACCOUNT_NOTICE)
          return
        }
        if (isUnauthorized(error)) return
        setPhase({ kind: 'restore-error', reason: reasonOf(error, '网络开小差了，请稍后重试') })
      },
    )
    return () => {
      cancelled = true
    }
  }, [phase.kind, returning])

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
        resetPlazaSession()
        identityRenewed.current = true
        phaseKind.current = 'welcome'
        toast.dismiss()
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
  const clearRecentPlaces = useCallback(() => {
    storage.clearRecentPlaces()
    setRecentPlaceIds([])
  }, [])

  const me = phase.kind === 'entered' ? phase.me : null
  const account = phase.kind === 'entered' ? phase.account : null
  const visitorId = me?.id ?? null
  // 自己发过的广场帖子（存在本机 IndexedDB）：访客就绪就开始恢复，广场页取列表前会再等它（DATA §20.2）
  useEffect(() => {
    if (visitorId) void restoreLocalPostsOnce(visitorId)
  }, [visitorId])
  /** 实时通道是否 open（V1.2-5）：open 时外壳各轮询放宽到 60 秒安全网 */
  const [rtLive, setRtLive] = useState(false)
  const {
    state: mySignals,
    refresh: refreshMySignals,
    added: addMySignal,
    end: endMySignal,
    extend: extendMySignal,
  } = useMySignals(visitorId)
  const { state: meetRooms, refresh: refreshMeetRooms, remember: rememberRoom, findRoom: findMeetRoom } = useMeetRooms(visitorId, rtLive)
  const {
    unread: notificationUnread,
    refresh: refreshNotificationUnread,
    apply: applyNotificationUnread,
  } = useNotificationUnread(visitorId, location.origin?.point ?? null, rtLive)
  const {
    unread: dmUnread,
    ready: dmUnreadReady,
    refresh: refreshDmUnread,
    apply: applyDmUnread,
  } = useDmUnread(visitorId, rtLive)
  const navigate = useNavigate()
  const navigateRef = useRef(navigate)
  useEffect(() => {
    navigateRef.current = navigate
  })
  const apiMode = useDataMode() === 'api'
  const isRegistered = Boolean(account)
  const nudgeJoinRef = useRef<() => void>(() => undefined)
  // 外壳后台（V1.2-5 / V1.2-6）：local/site 模式不加载 realtimeWire；成就横幅按需加载，不进首包。
  // 原地游客转正（visitorId 不变但 isRegistered 变 true）也重建实时连接，无缝切到新正式会话。
  // 首屏进入后空闲时顺手预取 GsEmojiText，减少附近 / 右栏首次遇到短码时的闪烁（design-v1.2-5 低 6）
  useEffect(() => {
    if (!visitorId) return
    const started = import('@/app/shell/shellBackground').then(
      (m) =>
        m.startShellBackground(
          visitorId,
          [refreshDmUnread, refreshNotificationUnread, refreshMeetRooms, refreshMySignals, () => nudgeJoinRef.current()],
          setRtLive,
          (key) => navigateRef.current(footprintPath(key)),
          apiMode,
        ),
      () => () => undefined,
    )
    return () => {
      void started.then((stop) => stop(), () => undefined)
    }
  }, [visitorId, isRegistered, refreshDmUnread, refreshNotificationUnread, refreshMeetRooms, refreshMySignals, apiMode])
  const { pathname } = useLocation()
  const pathnameRef = useRef(pathname)
  useEffect(() => {
    pathnameRef.current = pathname
  }, [pathname])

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
  const { watchJoin, announceAccepted, nudgeJoinWatch, settledTick: joinSettledTick } = useJoinWatch(visitorId, {
    refreshMeetRooms,
    findMeetRoom: findMyRoom,
  })
  useEffect(() => {
    nudgeJoinRef.current = nudgeJoinWatch
  }, [nudgeJoinWatch])

  const openCompose = useCallback(() => {
    toast.dismiss()
    setComposePost(null)
    setComposeOpenedAt(Date.now())
    setComposeOpen(true)
    void refreshMySignals()
  }, [refreshMySignals])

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

  const extendSignal = useCallback(
    async (signalId: string) => {
      try {
        await extendMySignal(signalId)
        toast.success('已续时 30 分钟', { id: 'signal-extended' })
        return true
      } catch (error) {
        toast.error(reasonOf(error, '没续时成功，请稍后重试'), { id: 'signal-extended' })
        return false
      }
    },
    [extendMySignal],
  )

  const [blockTick, setBlockTick] = useState(0)
  const [socialTick, setSocialTick] = useState(0)
  const notifySocialChanged = useCallback(() => {
    setSocialTick((tick) => tick + 1)
    // 搜索结果里的互关 / 搭子徽标会过期：作废会话缓存（code-v1.1-5 M-2）
    invalidateSearchResults()
  }, [])
  const notifyBlocked = useCallback(() => {
    setBlockTick((tick) => tick + 1)
    setSocialTick((tick) => tick + 1)
    resetPlazaSession({ keepFilters: true })
    // 被拉黑作者的帖子与用户行不能从搜索缓存里还原（code-v1.1-5 H-1）
    invalidateSearchResults()
    persistLocalFollows()
    void refreshMeetRooms()
    void refreshMySignals()
  }, [refreshMeetRooms, refreshMySignals])

  const applyAccount = useCallback((nextAccount: AccountView) => {
    persistLocalAccounts(nextAccount)
    const nextMe = meFromAccount(nextAccount)
    setPhase((prev) => (prev.kind === 'entered' ? { ...prev, me: nextMe, account: nextAccount } : prev))
  }, [])

  const refreshAccount = useCallback(async () => {
    if (!visitorId) return
    const latest = await data.getAccount(visitorId)
    if (!latest) {
      cleanupCompletedAccountDeletion(visitorId)
      retireIdentity()
      resetPlazaSession()
      toast.dismiss()
      setComposeOpen(false)
      setPickerOpen(false)
      setPhase({ kind: 'welcome' })
      setWelcomeNotice(DELETED_ACCOUNT_NOTICE)
      return
    }
    applyAccount(latest)
  }, [visitorId, applyAccount])

  const switchAccountSession = useCallback(
    async (result: AuthenticateResult) => {
      if (result.migratedFromVisitorId && result.migratedFromVisitorId !== result.account.id) {
        await migrateLocalVisitorData(result.migratedFromVisitorId, result.account.id)
      }
      if (result.account.id !== visitorId) {
        resetPlazaSession()
      }
      const nextMe = activateAccountSession(result.account)
      persistLocalFollows()
      setPhase({ kind: 'entered', me: nextMe, account: result.account, fromWelcome: false })
      setBlockTick((tick) => tick + 1)
      setSocialTick((tick) => tick + 1)
      // 仅原地升级（visitorId 不变）时主动刷新；跨账号切换由 setPhase 变更 visitorId 触发对应 hook 重新加载，避免旧闭包 visitorId 污染缓存
      if (result.account.id === visitorId) {
        void refreshMySignals()
        void refreshMeetRooms()
        void refreshNotificationUnread()
        void refreshDmUnread()
      }
      if (result.restoredFromDeletion) {
        toast.success('欢迎回来，已为你自动撤销注销申请', { id: 'account-authenticated' })
      } else if (result.migratedFromVisitorId && result.migratedFromVisitorId !== result.account.id) {
        toast.success('已登录并合并当前设备数据', { id: 'account-authenticated' })
      } else {
        toast.success(`已登录：${result.account.name}`, { id: 'account-authenticated' })
      }
    },
    [visitorId, refreshMySignals, refreshMeetRooms, refreshNotificationUnread, refreshDmUnread],
  )

  const logoutAccount = useCallback(() => {
    void logoutCurrentIdentity().finally(() => {
      retireIdentity()
      resetPlazaSession()
      toast.dismiss()
      setComposeOpen(false)
      setPickerOpen(false)
      setWelcomeNotice('已退出当前账号。可以重新进入，或点右上角登录其他账号。')
      navigate('/', { replace: true })
      setPhase({ kind: 'welcome' })
    })
  }, [navigate])

  const renameMe = useCallback(
    async (name: string) => {
      if (!visitorId) return
      const renamed = await renameVisitor(visitorId, name)
      setPhase((prev) =>
        prev.kind === 'entered' ? { ...prev, me: renamed.me, account: renamed.account } : prev,
      )
    },
    [visitorId],
  )

  const shell = useMemo<ShellValue | null>(
    () =>
      me
        ? {
            visitorId: me.id,
            me,
            account,
            refreshAccount,
            applyAccount,
            switchAccountSession,
            logoutAccount,
            location,
            radius,
            setRadius,
            slice,
            setSlice,
            openPlacePicker,
            clearRecentPlaces,
            openCompose,
            composeFromPost,
            mySignals,
            refreshMySignals,
            addMySignal,
            endSignal,
            extendSignal,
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
            socialTick,
            notifySocialChanged,
            notificationUnread,
            refreshNotificationUnread,
            applyNotificationUnread,
            dmUnread,
            dmUnreadReady,
            refreshDmUnread,
            applyDmUnread,
          }
        : null,
    [
      me,
      account,
      refreshAccount,
      applyAccount,
      switchAccountSession,
      logoutAccount,
      location,
      radius,
      setRadius,
      slice,
      setSlice,
      openPlacePicker,
      clearRecentPlaces,
      openCompose,
      composeFromPost,
      mySignals,
      refreshMySignals,
      addMySignal,
      endSignal,
      extendSignal,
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
      socialTick,
      notifySocialChanged,
      notificationUnread,
      refreshNotificationUnread,
      applyNotificationUnread,
      dmUnread,
      dmUnreadReady,
      refreshDmUnread,
      applyDmUnread,
    ],
  )

  async function handleEnter() {
    if (entering) return
    setEntering(true)
    setWelcomeNotice(null)
    try {
      const freshIdentity = storage.getVisitorId() === null || storage.getVisitorKey() === null
      let result
      try {
        result = await enterWithFallback(enterAsNewVisitor, { freshIdentity })
      } catch (error) {
        if (!isUnauthorized(error)) throw error
        storage.clearIdentity()
        retireIdentity()
        identityRenewed.current = true
        result = await enterWithFallback(enterAsNewVisitor, { freshIdentity: true })
      }
      const entered = result.value.me
      const enteredAccount = result.value.account
      const renewed = identityRenewed.current && !result.fellBack
      identityRenewed.current = false
      setPhase({ kind: 'entered', me: entered, account: enteredAccount, fromWelcome: true })
      void location.locate()
      const nameText = renewed ? `${IDENTITY_RENEWED_TEXT}：${entered.name}` : `你的随机代号：${entered.name}`
      const fellBack = result.fellBack
      toast(fellBack ? FALLBACK_TOAST[fellBack] : nameText, {
        id: 'welcome-identity',
        icon: <VisitorAvatar seed={entered.avatarSeed} avatarUrl={entered.avatarUrl} size={20} />,
        description: fellBack ? nameText : undefined,
        style: fellBack || renewed ? { borderRadius: 'var(--radius-card)' } : undefined,
        classNames: { description: 'text-xs! text-text-secondary!' },
      })
    } catch (error) {
      setWelcomeNotice(reasonOf(error, '进入失败，请刷新后重试'))
    } finally {
      setEntering(false)
    }
  }

  function handleWelcomeAuthenticated(result: AuthenticateResult) {
    resetPlazaSession()
    const nextMe = activateAccountSession(result.account)
    setWelcomeNotice(null)
    setPhase({ kind: 'entered', me: nextMe, account: result.account, fromWelcome: true })
    void location.locate()
    toast(
      result.restoredFromDeletion ? '欢迎回来，已为你自动撤销注销申请' : `已登录：${nextMe.name}`,
      {
        id: 'welcome-identity',
        icon: <VisitorAvatar seed={nextMe.avatarSeed} avatarUrl={nextMe.avatarUrl} size={20} />,
      },
    )
  }

  const { origin, locating, locate, choosePlace, chooseSearched } = location
  const dataMode = useDataMode()
  const canSearchPlaces = dataMode === 'site' || dataMode === 'api'
  const originCityName = origin?.city?.name
  const searchMore = useMemo(
    () =>
      canSearchPlaces && visitorId
        ? (query: string) => data.searchPlaces(visitorId, query, originCityName ? { city: originCityName } : undefined)
        : undefined,
    [canSearchPlaces, visitorId, originCityName],
  )

  return (
    <>
      {shell ? (
        <ShellContext value={shell}>
          <AppShell focusTitleOnMount={phase.kind === 'entered' && phase.fromWelcome} />
          <LazySheet open={pickerOpen}>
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
          </LazySheet>
          <LazySheet open={composeOpen}>
            <ComposeDrawer
              open={composeOpen}
              openedAt={composeOpenedAt}
              onOpenChange={setComposeOpen}
              recentPlaceIds={recentPlaceIds}
              fromPost={composePost}
            />
          </LazySheet>
        </ShellContext>
      ) : phase.kind === 'welcome' ? (
        <Suspense fallback={null}>
          <Welcome
            onEnter={() => void handleEnter()}
            entering={entering}
            notice={welcomeNotice}
            onAuthenticated={handleWelcomeAuthenticated}
          />
        </Suspense>
      ) : phase.kind === 'restore-error' ? (
        <RestoreError
          reason={phase.reason}
          onRetry={() => setPhase({ kind: 'restoring' })}
          onRestart={() => {
            toast.dismiss()
            setPhase({ kind: 'welcome' })
          }}
        />
      ) : (
        <Restoring />
      )}
      <AppToaster />
    </>
  )
}

const RESTORING_HINT_DELAY_MS = 300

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
