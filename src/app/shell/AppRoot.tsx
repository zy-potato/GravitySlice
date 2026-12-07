import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Navigate, useLocation, useNavigate } from 'react-router-dom'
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
  onAuthRequired,
  onUnauthorized,
  retireIdentity,
  useDataMode,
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
import { ComposeActionSheet, ComposeDrawer, PlacePickerDrawer } from '@/app/lazySheets'
import { LazySheet } from '@/components/LazySheet'
import { buildLoginUrl, readLoginHint, readReturnTo, sanitizeReturnTo, type LoginRouteState } from '@/app/login/loginReturn'

const LoginPage = lazy(() => import('@/app/login/LoginPage').then((m) => ({ default: m.LoginPage })))
const footprintPath = (highlight?: AchievementKey | null) =>
  highlight ? `/me/footprint?highlight=${encodeURIComponent(highlight)}` : '/me/footprint'


type Phase =
  | { kind: 'welcome' }
  /** 回访者：等身份幂等重建完成再挂外壳（附近查询要求访客已存在） */
  | { kind: 'restoring' }
  | { kind: 'restore-error'; reason: string }
  | { kind: 'entered'; me: Me; account: AccountView | null; fromWelcome: boolean }

/** 游客被拦下时暂存的意图（见 AppRoot 里的 gate） */
type PendingIntent =
  | { kind: 'compose' }
  | { kind: 'composeFromPost'; post: PostSource }
  | { kind: 'postComposer' }
  | { kind: 'page'; action: () => void | Promise<void>; visitorId: string | null }

function reasonOf(error: unknown, fallback: string): string {
  return error instanceof DataError ? error.reason : fallback
}

/** 登录成功后续接被拦下的动作前，等登录抽屉退场（与抽屉退场动画同长） */
const RESUME_AFTER_MS = 240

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
  /** 游客写拦截的暂存动作（V1.3-3 §4.1；V1.4-4 跳转 `/login` 全屏路由） */
  const [pending, setPending] = useState<PendingIntent | null>(null)
  /** 游客在 `/login` 登录成功后正等待原地续接写动作完成，期间暂缓 `<Navigate>` 抢跑（code-v1.4-4 H-1） */
  const [completingGuestLogin, setCompletingGuestLogin] = useState(false)
  /** 登录 / 升级成功后要续接的意图：在事件回调里从 pending 移过来，提交渲染之后由 effect 执行一次 */
  const [resume, setResume] = useState<{ intent: PendingIntent } | null>(null)

  // 回访者重建身份；若原账号已完成 7 天永久注销则清理身份并回到 Welcome 内联提示，不误调 ensureVisitor
  useEffect(() => {
    if (phase.kind !== 'restoring' || !returning) return
    let cancelled = false
    enterWithFallback(() => restoreVisitor(returning)).then(
      ({ value: restored }) => {
        if (cancelled) return
        setPhase({ kind: 'entered', me: restored.me, account: restored.account, fromWelcome: false })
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
        setPending(null)
        setResume(null)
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
  /** 正式账号（游客只读 + 分享，V1.3-3 §2）；实时连接在原地转正时也据此重建 */
  const isRegistered = Boolean(account?.isRegistered)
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
  const routerLocation = useLocation()
  const { pathname } = routerLocation
  const isLoginRoute = pathname.toLowerCase() === '/login'
  const currentPath = `${routerLocation.pathname}${routerLocation.search}`
  const returnTo = readReturnTo(routerLocation.search, routerLocation.state)
  const routeLoginHint = readLoginHint(routerLocation.state)
  const pathnameRef = useRef(pathname)
  const currentPathRef = useRef(currentPath)
  useEffect(() => {
    pathnameRef.current = pathname
    currentPathRef.current = currentPath
  }, [pathname, currentPath])

  // 从 `/login` 通过浏览器返回离开（未完成登录）时清理暂存的写拦截意图
  const wasLoginRouteRef = useRef(isLoginRoute)
  useEffect(() => {
    if (wasLoginRouteRef.current && !isLoginRoute) {
      setPending(null)
    }
    wasLoginRouteRef.current = isLoginRoute
  }, [isLoginRoute])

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

  const openComposeNow = useCallback(() => {
    toast.dismiss()
    setComposePost(null)
    setComposeOpenedAt(Date.now())
    setComposeOpen(true)
    void refreshMySignals()
  }, [refreshMySignals])

  const composeFromPostNow = useCallback(
    (post: PostSource) => {
      toast.dismiss()
      setComposePost({ id: post.id, title: post.title, text: post.text, slice: post.slice, placeId: post.placeId })
      setComposeOpenedAt(Date.now())
      setComposeOpen(true)
      void refreshMySignals()
    },
    [refreshMySignals],
  )

  /*
   * 游客写拦截（V1.3-3 §4.1）：正式账号直接执行；游客把意图暂存进 pending，打开全局登录抽屉。
   * 登录 / 升级成功后在新身份提交渲染之后再续接（resume 触发的 effect 里跑，此时取到的是新身份下的最新回调）：
   * - 外壳级意图（发起信号 / 转成信号 / 去广场发帖）：存成标签而不是闭包，续接时调用当前最新的回调，换账号也照常续接；
   * - 页面级动作（点赞、评论、关注…）：闭包里还是旧游客 id，只在原地升级（visitorId 不变）时续接；
   *   换成另一个账号就丢弃，免得拿旧身份写入触发全局 401，用户再点一次即可。
   * 用户没登录就关掉抽屉时暂存的意图留着无害：下次拦截会覆盖，只有登录成功才会续接。
   * 这里不用 ref：这些函数经 ShellContext 下发，React Compiler 规则不允许渲染路径上可达的函数读 ref。
   */
  const openLogin = useCallback(
    (opts?: { hint?: string; from?: string }) => {
      const from = opts?.from ?? currentPath
      setPending(null)
      toast.dismiss()
      navigate(buildLoginUrl(from), {
        state: { from: sanitizeReturnTo(from), hint: opts?.hint } satisfies LoginRouteState,
      })
    },
    [currentPath, navigate],
  )

  const gate = useCallback(
    (intent: PendingIntent, hint: string | undefined, run: () => void) => {
      if (isRegistered) {
        run()
        return
      }
      setPending(intent)
      toast.dismiss()
      navigate(buildLoginUrl(currentPath), {
        state: { from: sanitizeReturnTo(currentPath), hint, fromGate: true } satisfies LoginRouteState,
      })
    },
    [isRegistered, currentPath, navigate],
  )
  const requireRegistered = useCallback(
    (action: () => void | Promise<void>, hint?: string) => gate({ kind: 'page', action, visitorId }, hint, () => void action()),
    [gate, visitorId],
  )
  const openCompose = useCallback(
    () => gate({ kind: 'compose' }, '登录后就能发起信号。', openComposeNow),
    [gate, openComposeNow],
  )
  const composeFromPost = useCallback(
    (post: PostSource) => gate({ kind: 'composeFromPost', post }, '登录后就能把帖子转成信号。', () => composeFromPostNow(post)),
    [gate, composeFromPostNow],
  )
  const openPostComposerNow = useCallback(() => {
    toast.dismiss()
    // 「同时发起信号」的置灰以数据层此刻为准；已在广场时替换当前历史项并保留当前查询串，不多压一条
    void refreshMySignals()
    const target = pathname === '/plaza' ? { pathname: '/plaza', search: window.location.search } : '/plaza'
    navigate(target, { state: { openComposer: Date.now() }, replace: pathname === '/plaza' })
  }, [navigate, refreshMySignals, pathname])
  const openPostComposer = useCallback(
    () => gate({ kind: 'postComposer' }, '登录后就能在广场发帖。', openPostComposerNow),
    [gate, openPostComposerNow],
  )
  useEffect(() => {
    if (!resume || !isRegistered || isLoginRoute) return
    const intent = resume.intent
    const timer = setTimeout(() => {
      // 执行前立即清空 resume，防止本会话再次经过 /login 时误重放旧意图（code-v1.4-4 H-2）
      setResume(null)
      switch (intent.kind) {
        case 'compose':
          openComposeNow()
          return
        case 'composeFromPost':
          composeFromPostNow(intent.post)
          return
        case 'postComposer':
          openPostComposerNow()
          return
        case 'page':
          if (intent.visitorId === visitorId) void intent.action()
          return
      }
    }, RESUME_AFTER_MS)
    return () => clearTimeout(timer)
    // 每个 resume 对象只续接一次；其余值取本次提交后的最新值
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resume, isLoginRoute])
  useEffect(
    () =>
      onAuthRequired(() => {
        if (phaseKind.current !== 'entered') return
        if (pathnameRef.current.toLowerCase() === '/login') return
        // 漏网的写入口：数据层已拒绝，这里跳转到全屏 `/login`，不暂存动作
        setPending(null)
        toast.dismiss()
        const from = currentPathRef.current
        navigateRef.current(buildLoginUrl(from), {
          state: { from: sanitizeReturnTo(from), fromGate: true } satisfies LoginRouteState,
        })
      }),
    [],
  )
  const [composeMenuOpen, setComposeMenuOpen] = useState(false)
  const openComposeMenu = useCallback(() => {
    toast.dismiss()
    setComposeMenuOpen(true)
  }, [])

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
      setPending(null)
      setResume(null)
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
      setPending(null)
      setResume(null)
      setWelcomeNotice('已退出当前账号，可以登录其他账号或先逛逛。')
      navigate('/login', { replace: true })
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
            openLogin,
            location,
            radius,
            setRadius,
            slice,
            setSlice,
            openPlacePicker,
            clearRecentPlaces,
            openCompose,
            openComposeMenu,
            openPostComposer,
            isRegistered,
            requireRegistered,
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
      openLogin,
      location,
      radius,
      setRadius,
      slice,
      setSlice,
      openPlacePicker,
      clearRecentPlaces,
      openCompose,
      openComposeMenu,
      openPostComposer,
      isRegistered,
      requireRegistered,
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
      const renewed = identityRenewed.current
      identityRenewed.current = false
      setPhase({ kind: 'entered', me: entered, account: enteredAccount, fromWelcome: true })
      if (isLoginRoute) {
        navigate(returnTo, { replace: true })
      }
      void location.locate()
      const nameText = renewed ? `${IDENTITY_RENEWED_TEXT}：${entered.name}` : `你的随机代号：${entered.name}`
      toast(nameText, {
        id: 'welcome-identity',
        icon: <VisitorAvatar seed={entered.avatarSeed} avatarUrl={entered.avatarUrl} size={20} />,
        style: renewed ? { borderRadius: 'var(--radius-card)' } : undefined,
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
    if (isLoginRoute) {
      navigate(returnTo, { replace: true })
    }
    void location.locate()
    toast(
      result.restoredFromDeletion ? '欢迎回来，已为你自动撤销注销申请' : `已登录：${nextMe.name}`,
      {
        id: 'welcome-identity',
        icon: <VisitorAvatar seed={nextMe.avatarSeed} avatarUrl={nextMe.avatarUrl} size={20} />,
      },
    )
  }

  const handleGuestLoginAuthenticated = useCallback(
    async (result: AuthenticateResult) => {
      const currentPending = pending
      setPending(null)
      // 置位期间暂缓 `<Navigate>` 抢跑，确保原地升级的写动作落库且缓存清掉后再回跳（code-v1.4-4 H-1）
      setCompletingGuestLogin(true)
      try {
        await switchAccountSession(result)
        if (currentPending) {
          if (currentPending.kind === 'page') {
            if (currentPending.visitorId === result.account.id) {
              try {
                await Promise.resolve(currentPending.action())
              } catch {
                // 页面级动作若已失败或原组件已卸载，交由回跳后页面重拉兜底
              }
              resetPlazaSession({ keepFilters: true })
            }
          } else {
            setResume({ intent: currentPending })
          }
        }
        navigate(returnTo, { replace: true })
      } finally {
        setCompletingGuestLogin(false)
      }
    },
    [pending, switchAccountSession, navigate, returnTo],
  )

  const { origin, locating, locate, choosePlace, chooseSearched } = location
  const dataMode = useDataMode()
  const canSearchPlaces = dataMode === 'api'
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
      {shell && isLoginRoute ? (
        isRegistered && !completingGuestLogin ? (
          <Navigate to={returnTo} replace />
        ) : (
          <Suspense fallback={null}>
            <LoginPage
              context="guest"
              visitorId={visitorId}
              descriptionHint={routeLoginHint}
              onCancel={() => {
                setPending(null)
                navigate(returnTo, { replace: true })
              }}
              onAuthenticated={handleGuestLoginAuthenticated}
            />
          </Suspense>
        )
      ) : shell ? (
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
          <LazySheet open={composeMenuOpen}>
            <ComposeActionSheet
              open={composeMenuOpen}
              onOpenChange={setComposeMenuOpen}
              onSignal={openCompose}
              onPost={openPostComposer}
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
          <LoginPage
            context="welcome"
            onGuestEnter={() => void handleEnter()}
            enteringGuest={entering}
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
