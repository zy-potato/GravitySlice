import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type RefObject,
} from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { GsEmojiText, gsEmojiToPlain } from '@/components/gsEmojiText'
import { useReduceMotion } from '@/components/motionPreference'
import { useVisualViewport } from '@/components/useVisualViewport'
import { useGsEmojiPicker } from '@/components/useGsEmojiPicker'
import { ChevronLeft, CloudOff, Flag, MessageCircleOff, MoreHorizontal } from 'lucide-react'
import { clsx as cx } from 'clsx'
import { toast } from 'sonner'
import {
  DM_REQUEST_TEXT_MAX,
  DM_TEXT_MAX,
  DataError,
  data,
  normalizeDmText,
  type ChatMessageAttachmentInput,
  type DirectConversationView,
  type DirectMessageView,
  type DirectPeerState,
  type VisitorPublic,
} from '@/data'
import { chatMessagePreviewText } from '@/lib/gsStickers'
import { containsLinkOrContact } from '@/lib/dmFilter'
import { commitDmWrite, persistDirectMessages } from '@/app/plaza/localPosts'
import { demoPostCityOf } from '@/app/plaza/plazaSession'
import { canHistoryBack, errorReason, prepareLocalSocialData } from '@/app/profile/profileHelpers'
import { userProfilePath } from '@/app/profile/profilePath'
import { useSocialRelations } from '@/app/profile/useSocialRelations'
import type { SafetyTarget } from '@/app/shell/SafetyDrawer'
import { useRealtime } from '@/app/shell/realtimeWire'
import { useShell } from '@/app/shell/ShellContext'
import { Button } from '@/components/Button'
import { ChatMediaActions } from '@/components/ChatMediaActions'
import { ChatMediaBubble } from '@/components/ChatMediaBubble'
import { DemoBadge } from '@/components/DemoBadge'
import { EmptyState } from '@/components/EmptyState'
import { formatMessageTime } from '@/components/format'
import { RelationBadges } from '@/components/RelationBadges'
import { type SafetyView } from '@/components/SafetySheet'
import { VisitorAvatar } from '@/components/VisitorAvatar'
import { AuthDrawer, SafetyDrawer } from '@/app/lazySheets'
import { LazySheet } from '@/components/LazySheet'
import { useIdlePreload } from '@/components/lazyLoad'

/** 私信对话页轮询节奏（DATA §35.5）：每 5 秒轮询，隐藏时暂停，前台补拉 */
const POLL_MS = 5_000
/** 离底部不超过这么多像素算「在看最新」 */
const NEAR_BOTTOM_PX = 120
/** 同一人连续消息间隔超过 5 分钟再标一次时间 */
const TIME_GAP_MS = 5 * 60_000

type RoomState =
  | { status: 'loading' }
  | {
      status: 'ready'
      peer: VisitorPublic
      conversation: DirectConversationView | null
      peerState: DirectPeerState
      messages: DirectMessageView[]
      nextCursor: string | null
    }
  | { status: 'missing'; reason: string }
  | { status: 'error'; reason: string }

type Loaded =
  | {
      kind: 'ready'
      peer: VisitorPublic
      conversation: DirectConversationView | null
      peerState: DirectPeerState
      messages: DirectMessageView[]
      nextCursor: string | null
    }
  | { kind: 'missing'; reason: string }
  | { kind: 'error'; reason: string }

function mergeMessages(older: DirectMessageView[], fresh: DirectMessageView[]): DirectMessageView[] {
  if (older.length === 0) return fresh
  const map = new Map<string, DirectMessageView>()
  for (const msg of older) map.set(msg.id, msg)
  for (const msg of fresh) map.set(msg.id, msg)
  return [...map.values()].sort(
    (a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  )
}

function sameMessages(a: readonly DirectMessageView[], b: readonly DirectMessageView[]): boolean {
  return a.length === b.length && a.every((item, i) => item.id === b[i]?.id)
}

function sameConversation(a: DirectConversationView | null, b: DirectConversationView | null): boolean {
  if (a === b) return true
  if (!a || !b) return false
  return (
    a.id === b.id &&
    a.status === b.status &&
    a.requestInitiatorId === b.requestInitiatorId &&
    a.unreadCount === b.unreadCount &&
    a.updatedAt === b.updatedAt &&
    a.peer.name === b.peer.name &&
    a.peer.avatarSeed === b.peer.avatarSeed &&
    a.peer.avatarUrl === b.peer.avatarUrl
  )
}

function samePeerState(a: DirectPeerState, b: DirectPeerState): boolean {
  return (
    a.mode === b.mode &&
    a.maxLength === b.maxLength &&
    a.reason === b.reason &&
    a.peer?.name === b.peer?.name &&
    a.peer?.avatarSeed === b.peer?.avatarSeed &&
    a.peer?.avatarUrl === b.peer?.avatarUrl
  )
}

/**
 * 私信对话页路由入口（DATA §35.5）：共用 `/dm/:conversationId` 与 `/dm/peer/:targetId`。
 * 换访客或换目标时重挂组件，避免上一段对话的草稿与消息带过来。
 */
export function DmRoomRoute() {
  const { conversationId, targetId } = useParams()
  const { visitorId } = useShell()
  return (
    <DmRoomPage
      key={`${visitorId}/${conversationId ?? ''}/${targetId ?? ''}`}
      conversationId={conversationId ?? null}
      targetId={targetId ?? null}
    />
  )
}

function DmRoomPage({ conversationId, targetId }: { conversationId: string | null; targetId: string | null }) {
  useIdlePreload(SafetyDrawer.preload)
  const {
    visitorId,
    me,
    location,
    blockTick,
    socialTick,
    applyDmUnread,
    refreshDmUnread,
    applyAccount,
    switchAccountSession,
  } = useShell()
  const navigate = useNavigate()
  const originPoint = location.origin?.point ?? null
  const demoCityId = location.origin ? demoPostCityOf(location.origin.point) : null

  const [state, setState] = useState<RoomState>({ status: 'loading' })
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [olderError, setOlderError] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const sendingRef = useRef(false)
  const [requestBusy, setRequestBusy] = useState(false)
  const [safetyOpen, setSafetyOpen] = useState(false)
  const [safetyInitialView, setSafetyInitialView] = useState<SafetyView>('menu')
  const [authOpen, setAuthOpen] = useState(false)

  const seq = useRef(0)
  const shown = useRef(false)
  const pollFailed = useRef(false)
  const markedMsgIdRef = useRef<string | null>(null)
  const markedConvIdRef = useRef<string | null>(null)
  const titleRef = useRef<HTMLHeadingElement>(null)
  const ignoreOlderStickRef = useRef(false)

  const fetchSnapshot = useCallback(async (): Promise<Loaded> => {
    try {
      await prepareLocalSocialData(visitorId, originPoint, demoCityId)
      if (conversationId) {
        const conv = await data.getDirectConversation(visitorId, conversationId)
        if (!conv) {
          return { kind: 'missing', reason: '对方可能已注销，或者这段私信已被删除。' }
        }
        const [peerState, msgPage] = await Promise.all([
          data.getDirectPeerState(visitorId, conv.peer.id),
          data.listDirectMessages(visitorId, conv.id),
        ])
        if (!peerState.peer || (peerState.mode === 'unavailable' && msgPage.items.length === 0)) {
          return { kind: 'missing', reason: peerState.reason ?? '对方可能已注销，或当前无法查看。' }
        }
        return {
          kind: 'ready',
          peer: peerState.peer,
          conversation: conv,
          peerState,
          messages: msgPage.items,
          nextCursor: msgPage.nextCursor,
        }
      }

      if (!targetId) {
        return { kind: 'missing', reason: '找不到这段私信对话。' }
      }
      const peerState = await data.getDirectPeerState(visitorId, targetId)
      if (!peerState.peer) {
        return { kind: 'missing', reason: peerState.reason ?? '找不到这位用户，暂时无法发私信。' }
      }
      if (peerState.conversation) {
        const msgPage = await data.listDirectMessages(visitorId, peerState.conversation.id)
        return {
          kind: 'ready',
          peer: peerState.peer,
          conversation: peerState.conversation,
          peerState,
          messages: msgPage.items,
          nextCursor: msgPage.nextCursor,
        }
      }
      return {
        kind: 'ready',
        peer: peerState.peer,
        conversation: null,
        peerState,
        messages: [],
        nextCursor: null,
      }
    } catch (error) {
      if (error instanceof DataError && (error.code === 'not_found' || error.code === 'forbidden')) {
        return { kind: 'missing', reason: error.reason }
      }
      return { kind: 'error', reason: errorReason(error, '网络开小差了，请稍后重试') }
    }
  }, [visitorId, conversationId, targetId, originPoint, demoCityId])

  const markReadIfNeeded = useCallback(
    (conv: DirectConversationView | null, messages: readonly DirectMessageView[]) => {
      if (!conv || messages.length === 0) return
      const latest = messages[messages.length - 1]!
      const firstForConv = markedConvIdRef.current !== conv.id
      const hasNewPeerMessage = latest.id !== markedMsgIdRef.current && latest.senderId !== visitorId
      if (!firstForConv && conv.unreadCount <= 0 && !hasNewPeerMessage) return
      markedConvIdRef.current = conv.id
      markedMsgIdRef.current = latest.id
      void data.markDirectConversationRead(visitorId, conv.id).then(
        (unread) => {
          applyDmUnread(unread)
          void persistDirectMessages(visitorId)
        },
        () => undefined,
      )
    },
    [visitorId, applyDmUnread],
  )

  const apply = useCallback(
    (ticket: number, result: Loaded, isPoll: boolean) => {
      if (ticket !== seq.current) return
      if (result.kind === 'error') {
        if (shown.current && isPoll) {
          if (!pollFailed.current) toast.error(`消息没刷新出来：${result.reason}`, { id: 'dm-poll' })
          pollFailed.current = true
          return
        }
        setState({ status: 'error', reason: result.reason })
        return
      }
      pollFailed.current = false
      if (result.kind === 'missing') {
        shown.current = false
        setState({ status: 'missing', reason: result.reason })
        return
      }
      shown.current = true
      setState((prev) => {
        const merged =
          prev.status === 'ready' && prev.conversation?.id === result.conversation?.id
            ? mergeMessages(prev.messages, result.messages)
            : result.messages
        const nextCursor =
          prev.status === 'ready' && prev.conversation?.id === result.conversation?.id && prev.messages.length > result.messages.length
            ? prev.nextCursor
            : result.nextCursor
        if (
          prev.status === 'ready' &&
          prev.peer.id === result.peer.id &&
          sameConversation(prev.conversation, result.conversation) &&
          samePeerState(prev.peerState, result.peerState) &&
          sameMessages(prev.messages, merged) &&
          prev.nextCursor === nextCursor
        ) {
          return prev
        }
        return {
          status: 'ready',
          peer: result.peer,
          conversation: result.conversation,
          peerState: result.peerState,
          messages: merged,
          nextCursor,
        }
      })
      markReadIfNeeded(result.conversation, result.messages)
    },
    [markReadIfNeeded],
  )

  const reload = useCallback(
    async (isPoll = false) => {
      const ticket = ++seq.current
      apply(ticket, await fetchSnapshot(), isPoll)
    },
    [fetchSnapshot, apply],
  )

  useEffect(() => {
    void reload(false)
    return () => {
      seq.current += 1
    }
  }, [reload, blockTick])

  // 实时 dm 事件：只认本会话（还没有会话时任何私信事件都拉一次，可能就是对方刚开的这段）；300ms 合并
  const convId = state.status === 'ready' ? state.conversation?.id : undefined
  const live = useRealtime(
    'dm',
    useCallback(() => reload(true), [reload]),
    convId,
  )

  // 5 秒轮询（连着实时通道时放宽到 60 秒安全网）：页面隐藏暂停，回前台立即补拉
  const polling = state.status === 'ready'
  useEffect(() => {
    if (!polling) return
    const timer = setInterval(() => {
      if (!document.hidden) void reload(true)
    }, live ? 60_000 : POLL_MS)
    const onVisible = () => {
      if (!document.hidden) void reload(true)
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [polling, reload, live])

  const loadOlder = useCallback(async () => {
    if (state.status !== 'ready' || !state.conversation || !state.nextCursor || loadingOlder) return
    setLoadingOlder(true)
    setOlderError(null)
    const convId = state.conversation.id
    const cursor = state.nextCursor
    try {
      const page = await data.listDirectMessages(visitorId, convId, { cursor })
      ignoreOlderStickRef.current = true
      setState((prev) => {
        if (prev.status !== 'ready' || prev.conversation?.id !== convId) return prev
        return {
          ...prev,
          messages: mergeMessages(page.items, prev.messages),
          nextCursor: page.nextCursor,
        }
      })
    } catch (error) {
      setOlderError(errorReason(error, '没加载出来，请稍后重试'))
    } finally {
      setLoadingOlder(false)
    }
  }, [state, visitorId, loadingOlder])

  const send = useCallback(
    async (
      text: string,
      attachment?: ChatMessageAttachmentInput,
    ): Promise<{ ok: true } | { ok: false; error: string }> => {
      if (state.status !== 'ready' || sendingRef.current) return { ok: false, error: '正在发送，请稍候' }
      sendingRef.current = true
      setSending(true)
      const peerId = state.peer.id
      try {
        const result = await data.sendDirectMessage(visitorId, peerId, text, attachment)
        seq.current += 1
        markedConvIdRef.current = result.conversation.id
        markedMsgIdRef.current = result.message.id
        const nextPeerState: DirectPeerState =
          result.conversation.status === 'request' && result.conversation.requestInitiatorId === visitorId
            ? {
                peer: result.conversation.peer,
                conversation: result.conversation,
                mode: 'pending_sent',
                maxLength: 0,
                reason: '对方回复后才能继续发送',
              }
            : {
                peer: result.conversation.peer,
                conversation: result.conversation,
                mode: 'normal',
                maxLength: DM_TEXT_MAX,
                reason: null,
              }
        setState((prev) => {
          if (prev.status !== 'ready') return prev
          const merged = mergeMessages(prev.messages, [result.message])
          return {
            ...prev,
            peer: result.conversation.peer,
            conversation: result.conversation,
            peerState: nextPeerState,
            messages: merged,
          }
        })
        commitDmWrite(visitorId)
        void refreshDmUnread()
        return { ok: true }
      } catch (error) {
        const message = errorReason(error, '没发出去，请稍后重试')
        const code = error instanceof DataError ? error.code : undefined
        if (code === 'conflict' || code === 'forbidden' || code === 'not_found') {
          void reload(false)
        }
        return { ok: false, error: message }
      } finally {
        sendingRef.current = false
        setSending(false)
      }
    },
    [state, visitorId, refreshDmUnread, reload],
  )

  const handleIgnoreRequest = useCallback(async () => {
    if (state.status !== 'ready' || !state.conversation || requestBusy) return
    setRequestBusy(true)
    try {
      await data.ignoreDirectRequest(visitorId, state.conversation.id)
      commitDmWrite(visitorId)
      void refreshDmUnread()
      toast.success('已忽略这条消息请求', { id: 'dm-request-ignore' })
      navigate('/messages?tab=dm', { replace: true })
    } catch (error) {
      toast.error(errorReason(error, '没忽略成功，请稍后重试'), { id: 'dm-request-ignore' })
      setRequestBusy(false)
    }
  }, [state, visitorId, requestBusy, refreshDmUnread, navigate])

  const handleDeleteConversation = useCallback(async (): Promise<boolean> => {
    if (state.status !== 'ready' || !state.conversation) return false
    try {
      await data.deleteDirectConversation(visitorId, state.conversation.id)
      commitDmWrite(visitorId)
      void refreshDmUnread()
      toast.success('已删除这段私信', { id: 'dm-deleted' })
      navigate('/messages?tab=dm', { replace: true })
      return true
    } catch (error) {
      toast.error(errorReason(error, '没删除成功，请稍后重试'), { id: 'dm-deleted', position: 'top-center' })
      return false
    }
  }, [state, visitorId, refreshDmUnread, navigate])

  const peer = state.status === 'ready' ? state.peer : null
  const activeConv = state.status === 'ready' ? state.conversation : null

  const relationIds = useMemo(() => (peer ? [peer.id] : []), [peer])
  const relations = useSocialRelations(visitorId, relationIds, socialTick + blockTick)
  const peerRelation = peer ? relations.get(peer.id) : undefined

  const lastPeerMessage = useMemo(() => {
    if (state.status !== 'ready') return null
    for (let i = state.messages.length - 1; i >= 0; i -= 1) {
      if (state.messages[i]!.senderId === state.peer.id) return state.messages[i]!
    }
    return null
  }, [state])

  const [reportedMessage, setReportedMessage] = useState<DirectMessageView | null>(null)

  const safetyTarget: SafetyTarget | null = useMemo(() => {
    if (!peer) return null
    const targetMsg = reportedMessage ?? lastPeerMessage
    if (targetMsg) {
      const preview = [...gsEmojiToPlain(chatMessagePreviewText(targetMsg)).replace(/\s+/g, ' ').trim()]
        .slice(0, 24)
        .join('')
      return {
        kind: 'dm_message',
        visitorId: peer.id,
        dmMessageId: targetMsg.id,
        name: peer.name,
        avatarSeed: peer.avatarSeed,
        avatarUrl: peer.avatarUrl,
        isDemo: peer.isDemo,
        message: preview,
      }
    }
    return {
      kind: 'visitor',
      visitorId: peer.id,
      name: peer.name,
      avatarSeed: peer.avatarSeed,
      avatarUrl: peer.avatarUrl,
      isDemo: peer.isDemo,
      subtitle: peer.sliceId ? `引力号：${peer.sliceId}` : '私信对方',
    }
  }, [peer, lastPeerMessage, reportedMessage])

  const isIncomingRequest =
    activeConv !== null && activeConv.status === 'request' && activeConv.requestInitiatorId !== visitorId

  function openSafety(view: SafetyView) {
    setReportedMessage(null)
    setSafetyInitialView(view)
    setSafetyOpen(true)
  }

  function openMessageReport(message: DirectMessageView) {
    setReportedMessage(message)
    setSafetyInitialView('report')
    setSafetyOpen(true)
  }

  function goBack() {
    if (canHistoryBack()) navigate(-1)
    else navigate('/messages?tab=dm')
  }

  // V1.4-2 三分法：整页高度绑定可视视口，消息区内部滚动，输入条自然位于 flex 列末尾（不用 fixed / .kb-dock）
  const vv = useVisualViewport(true)

  return (
    <div
      className="relative flex h-dvh flex-col overflow-hidden"
      style={
        vv.active
          ? { height: `${vv.height}px`, top: vv.offsetTop > 0 ? `${vv.offsetTop}px` : undefined }
          : undefined
      }
      data-vv-active={vv.active ? 'true' : undefined}
      data-testid="dm-room"
    >
      <header className="z-20 flex min-h-16 shrink-0 items-center gap-2 border-b border-line bg-bg py-2 pr-2 pl-1 md:pt-4">
        <button
          type="button"
          onClick={goBack}
          aria-label="返回"
          data-testid="dm-back"
          className="focus-ring flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-card text-text transition-[transform] duration-press ease-soft active:scale-[0.97]"
        >
          <ChevronLeft size={20} strokeWidth={1.5} aria-hidden />
        </button>

        <div className="flex min-w-0 flex-1 items-center gap-2">
          {!peer && state.status === 'loading' ? (
            <span className="size-8 shrink-0 motion-safe:animate-pulse rounded-full bg-subtle" />
          ) : null}
          <h1
            ref={titleRef}
            tabIndex={-1}
            className={cx('min-w-0 outline-none', !peer && 'truncate text-base font-semibold')}
          >
            {peer ? (
              <Link
                to={userProfilePath(peer)}
                data-testid="dm-peer-link"
                aria-label={`${peer.name}的个人主页`}
                className="focus-ring inline-flex min-h-11 max-w-full items-center gap-2.5 rounded-card pr-2 transition-[transform] duration-press ease-soft active:scale-[0.98]"
              >
                <VisitorAvatar seed={peer.avatarSeed} avatarUrl={peer.avatarUrl} size={32} />
                <span className="min-w-0 truncate text-base font-semibold text-text">{peer.name}</span>
              </Link>
            ) : (
              '私信'
            )}
          </h1>
          {peer && peerRelation && (peerRelation.isBuddy || peerRelation.isMutual) ? (
            <RelationBadges isBuddy={peerRelation.isBuddy} isMutual={peerRelation.isMutual} />
          ) : null}
          {peer?.isDemo ? <DemoBadge /> : null}
        </div>

        {peer ? (
          <button
            type="button"
            onClick={() => openSafety('menu')}
            aria-label="更多"
            aria-haspopup="dialog"
            data-testid="dm-more"
            className="focus-ring flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-card text-text-secondary transition-[transform] duration-press ease-soft hover:text-text active:scale-[0.97]"
          >
            <MoreHorizontal size={20} strokeWidth={1.5} aria-hidden />
          </button>
        ) : null}
      </header>

      <LazySheet open={safetyOpen}>
        <SafetyDrawer
          open={safetyOpen}
          onOpenChange={(next) => {
            setSafetyOpen(next)
            if (!next) setReportedMessage(null)
          }}
          target={safetyTarget}
          initialView={safetyInitialView}
          isRequest={activeConv?.status === 'request'}
          onDeleteConversation={activeConv ? handleDeleteConversation : undefined}
          onBlocked={() => navigate('/messages?tab=dm', { replace: true })}
        />
      </LazySheet>

      <LazySheet open={authOpen}>
        <AuthDrawer
          open={authOpen}
          onOpenChange={setAuthOpen}
          target={{ mode: 'upgrade' }}
          visitorId={visitorId}
          currentName={me.name}
          onAccountUpdated={(next) => {
            applyAccount(next)
            void reload(false)
          }}
          onAuthenticated={switchAccountSession}
        />
      </LazySheet>

      {state.status === 'ready' ? (
        <>
          {isIncomingRequest ? (
            <div
              data-testid="dm-request-banner"
              className="shrink-0 border-b border-line bg-surface px-4 py-3"
            >
              <p className="text-xs text-text-secondary text-pretty">
                消息请求 · 回复后即可开始正常私信
              </p>
              <div className="mt-2.5 flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  className="h-11 flex-1 px-3"
                  disabled={requestBusy}
                  data-testid="dm-request-ignore"
                  onClick={() => void handleIgnoreRequest()}
                >
                  {requestBusy ? '处理中…' : '忽略'}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  className="h-11 flex-1 px-3"
                  disabled={requestBusy}
                  data-testid="dm-request-delete"
                  onClick={() => openSafety('delete')}
                >
                  删除
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  className="h-11 flex-1 px-3"
                  disabled={requestBusy}
                  data-testid="dm-request-report"
                  onClick={() => openSafety('report')}
                >
                  举报
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  className="h-11 flex-1 px-3 text-danger"
                  disabled={requestBusy}
                  data-testid="dm-request-block"
                  onClick={() => openSafety('block')}
                >
                  拉黑
                </Button>
              </div>
            </div>
          ) : null}

          <DmRoomBody
            peer={state.peer}
            peerState={state.peerState}
            messages={state.messages}
            nextCursor={state.nextCursor}
            loadingOlder={loadingOlder}
            olderError={olderError}
            onLoadOlder={() => void loadOlder()}
            myId={visitorId}
            sending={sending}
            onSend={send}
            onReportMessage={openMessageReport}
            onOpenUpgrade={() => {
              toast.dismiss()
              setAuthOpen(true)
            }}
            ignoreStickRef={ignoreOlderStickRef}
            keyboardOpen={vv.active}
            viewportHeight={vv.height}
          />
        </>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pt-4" aria-busy={state.status === 'loading'}>
          {state.status === 'loading' ? (
            <DmMessagesSkeleton />
          ) : state.status === 'missing' ? (
            <div className="rounded-card bg-surface" data-testid="dm-missing">
              <EmptyState
                icon={MessageCircleOff}
                titleClassName="break-keep"
                title="暂时看不到这段私信"
                description={state.reason}
                action={
                  <Button variant="secondary" className="px-6" onClick={() => navigate('/messages?tab=dm', { replace: true })}>
                    回到私信
                  </Button>
                }
              />
            </div>
          ) : (
            <div className="rounded-card bg-surface" data-testid="dm-room-error">
              <EmptyState
                icon={CloudOff}
                title="私信没打开"
                description={state.reason}
                action={
                  <Button variant="secondary" className="px-6" onClick={() => void reload(false)}>
                    重试
                  </Button>
                }
              />
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function DmRoomBody({
  peer,
  peerState,
  messages,
  nextCursor,
  loadingOlder,
  olderError,
  onLoadOlder,
  myId,
  sending,
  onSend,
  onReportMessage,
  onOpenUpgrade,
  ignoreStickRef,
  keyboardOpen,
  viewportHeight,
}: {
  peer: VisitorPublic
  peerState: DirectPeerState
  messages: DirectMessageView[]
  nextCursor: string | null
  loadingOlder: boolean
  olderError: string | null
  onLoadOlder: () => void
  myId: string
  sending: boolean
  onSend: (text: string, attachment?: ChatMessageAttachmentInput) => Promise<{ ok: true } | { ok: false; error: string }>
  onReportMessage: (message: DirectMessageView) => void
  onOpenUpgrade: () => void
  ignoreStickRef: RefObject<boolean>
  keyboardOpen: boolean
  viewportHeight: number
}) {
  const scrollerRef = useRef<HTMLDivElement>(null)
  useStickToBottom(scrollerRef, messages, myId, ignoreStickRef, viewportHeight)
  const announcement = usePeerAnnouncement(messages, myId, peer.name)

  return (
    <>
      <p role="status" data-testid="dm-announce" className="sr-only">
        {announcement}
      </p>
      <div
        ref={scrollerRef}
        data-testid="dm-scroller"
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pt-4 pb-6"
      >
        {nextCursor ? (
          <div className="mb-3 text-center">
            {olderError ? (
              <p className="mb-1.5 text-xs text-text-secondary text-pretty">{olderError}</p>
            ) : null}
            <Button
              type="button"
              variant="secondary"
              className="px-5"
              data-testid="dm-load-older"
              aria-busy={loadingOlder || undefined}
              aria-disabled={loadingOlder || undefined}
              onClick={onLoadOlder}
            >
              {loadingOlder ? '正在加载…' : olderError ? '重试加载更早消息' : '加载更早消息'}
            </Button>
          </div>
        ) : null}

        {messages.length > 0 ? (
          <DmMessageList messages={messages} myId={myId} peerName={peer.name} onReportMessage={onReportMessage} />
        ) : (
          <p data-testid="dm-empty" className="pt-8 text-center text-sm text-text-secondary text-pretty">
            {peerState.mode === 'request'
              ? '还没有消息。可以给对方发 1 条消息请求，回复后就能正常聊天。'
              : peerState.mode === 'pending_sent'
                ? '没有可见的聊天记录。等待对方回复后才能继续发送。'
                : '还没有消息，打个招呼吧。'}
          </p>
        )}
      </div>

      <DmComposerArea
        visitorId={myId}
        peerState={peerState}
        sending={sending}
        onSend={onSend}
        onOpenUpgrade={onOpenUpgrade}
        keyboardOpen={keyboardOpen}
      />
    </>
  )
}

function DmMessageList({
  messages,
  myId,
  peerName,
  onReportMessage,
}: {
  messages: DirectMessageView[]
  myId: string
  peerName: string
  onReportMessage: (message: DirectMessageView) => void
}) {
  return (
    <ol aria-label="私信消息" data-testid="dm-messages" className="flex flex-col">
      {messages.map((message, i) => {
        const prev = messages[i - 1]
        const mine = message.senderId === myId
        const showTime = !prev || Date.parse(message.createdAt) - Date.parse(prev.createdAt) >= TIME_GAP_MS
        const sameSender = prev !== undefined && prev.senderId === message.senderId && !showTime
        const msgType = message.type ?? 'text'
        const hasRichMedia = msgType !== 'text'
        const showText = message.text.trim().length > 0 || !hasRichMedia
        return (
          <li
            key={message.id}
            data-testid="dm-message"
            data-mine={mine}
            data-request={message.isRequest || undefined}
            className={cx('group flex flex-col', i > 0 && (sameSender ? 'mt-1' : 'mt-3'))}
          >
            {showTime ? (
              <p className="pt-2 pb-3 text-center text-xs text-text-secondary tnum">
                {formatMessageTime(message.createdAt)}
              </p>
            ) : null}
            <div className={cx('flex items-end gap-1.5', mine ? 'justify-end' : 'justify-start')}>
              <div className={cx('flex max-w-[80%] flex-col gap-1', mine ? 'items-end' : 'items-start')}>
                {!showText ? <span className="sr-only">{mine ? '我：' : `${peerName}：`}</span> : null}
                {hasRichMedia ? (
                  <ChatMediaBubble
                    type={msgType}
                    image={message.image}
                    video={message.video}
                    stickerId={message.stickerId}
                    mine={mine}
                    senderLabel={mine ? '我' : peerName}
                  />
                ) : null}
                {showText ? (
                  <p
                    className={cx(
                      'state-in max-w-full rounded-card px-3 py-2 text-base whitespace-pre-wrap [overflow-wrap:anywhere]',
                      mine ? 'origin-right bg-subtle' : 'origin-left border border-line bg-surface',
                    )}
                  >
                    <span className="sr-only">{mine ? '我：' : `${peerName}：`}</span>
                    <GsEmojiText text={message.text} />
                  </p>
                ) : null}
              </div>
              {!mine ? (
                <button
                  type="button"
                  aria-label="举报这条消息"
                  data-testid="dm-message-report"
                  onClick={() => onReportMessage(message)}
                  className="focus-ring relative flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-card text-text-secondary opacity-70 transition-opacity duration-micro after:absolute after:-inset-2 after:content-[''] hover:text-text focus-visible:opacity-100 md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100"
                >
                  <Flag size={13} strokeWidth={1.5} aria-hidden />
                </button>
              ) : null}
            </div>
          </li>
        )
      })}
    </ol>
  )
}

function DmComposerArea({
  visitorId,
  peerState,
  sending,
  onSend,
  onOpenUpgrade,
  keyboardOpen,
}: {
  visitorId: string
  peerState: DirectPeerState
  sending: boolean
  onSend: (text: string, attachment?: ChatMessageAttachmentInput) => Promise<{ ok: true } | { ok: false; error: string }>
  onOpenUpgrade: () => void
  keyboardOpen: boolean
}) {
  return (
    <div
      data-testid="dm-composer-area"
      className={cx(
        'shrink-0 border-t border-line bg-bg px-4 pt-3',
        keyboardOpen ? 'pb-3' : 'pb-[calc(12px+env(safe-area-inset-bottom)+var(--site-badge-reserve))]',
      )}
    >
      {peerState.mode === 'pending_sent' ? (
        <p
          role="status"
          data-testid="dm-pending-locked"
          className="flex min-h-11 items-center justify-center text-center text-sm text-text-secondary text-pretty"
        >
          等待对方回复后才能继续发送
        </p>
      ) : peerState.mode === 'guest_self' ? (
        <div className="flex flex-wrap items-center justify-between gap-2" data-testid="dm-guest-locked">
          <p className="min-w-0 flex-1 text-sm text-text-secondary text-pretty">
            {peerState.reason ?? '升级正式账号后才能发私信'}
          </p>
          <Button type="button" variant="secondary" onClick={onOpenUpgrade}>
            升级正式账号
          </Button>
        </div>
      ) : peerState.mode === 'guest_peer' || peerState.mode === 'blocked_by_policy' || peerState.mode === 'unavailable' ? (
        <p
          role="status"
          data-testid="dm-send-locked"
          className="flex min-h-11 items-center justify-center text-center text-sm text-text-secondary text-pretty"
        >
          {peerState.reason ?? '当前无法发送私信'}
        </p>
      ) : (
        <DmComposer
          visitorId={visitorId}
          mode={peerState.mode}
          maxLength={peerState.maxLength || (peerState.mode === 'request' ? DM_REQUEST_TEXT_MAX : DM_TEXT_MAX)}
          sending={sending}
          onSend={onSend}
        />
      )}
    </div>
  )
}

function DmComposer({
  visitorId,
  mode,
  maxLength,
  sending,
  onSend,
}: {
  visitorId: string
  mode: 'request' | 'normal'
  maxLength: number
  sending: boolean
  onSend: (text: string, attachment?: ChatMessageAttachmentInput) => Promise<{ ok: true } | { ok: false; error: string }>
}) {
  const [draft, setDraft] = useState('')
  const [error, setError] = useState<string | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const countId = useId()
  const errorId = useId()
  const hintId = useId()

  const normalized = normalizeDmText(draft)
  const length = normalized.length
  const overLimit = length > maxLength
  const limitError = overLimit
    ? mode === 'request'
      ? `消息请求最多 ${maxLength} 字`
      : `私信最多 ${maxLength} 字`
    : null
  const displayError = error ?? limitError
  const empty = length === 0
  const sendDisabled = sending || empty || overLimit
  const showFooter = Boolean(displayError) || length > 0

  async function sendAttachment(attachment: ChatMessageAttachmentInput): Promise<boolean> {
    if (sending || mode !== 'normal') return false
    setError(null)
    const result = await onSend('', attachment)
    if (!result.ok) {
      setError(result.error)
      return false
    }
    return true
  }

  const emoji = useGsEmojiPicker({
    targetRef: textareaRef,
    value: draft,
    onChange: (next) => {
      setDraft(next)
      if (error) setError(null)
    },
    fits: (next) => normalizeDmText(next).length <= maxLength,
    limitText: mode === 'request' ? `消息请求最多 ${maxLength} 字` : `私信最多 ${maxLength} 字`,
    disabled: sending,
    onPickSticker:
      mode === 'normal'
        ? (stickerId) => {
            void sendAttachment({ type: 'sticker', stickerId })
          }
        : undefined,
  })
  const describedBy = [mode === 'request' ? hintId : null, showFooter ? countId : null, displayError ? errorId : null]
    .filter(Boolean)
    .join(' ')

  // 自动长高至最多 ~140px
  useLayoutEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(140, Math.max(44, el.scrollHeight))}px`
  }, [draft])

  async function submit(event?: FormEvent) {
    event?.preventDefault()
    if (sending) return
    if (empty) {
      if (draft.length > 0) {
        setError('私信内容不能为空')
        textareaRef.current?.focus({ preventScroll: true })
      }
      return
    }
    if (overLimit) {
      setError(limitError)
      textareaRef.current?.focus({ preventScroll: true })
      return
    }
    if (mode === 'request' && containsLinkOrContact(normalized.text)) {
      setError('消息请求不能包含链接或联系方式')
      textareaRef.current?.focus({ preventScroll: true })
      return
    }

    setError(null)
    const result = await onSend(draft)
    if (result.ok) {
      setDraft('')
      setError(null)
    } else {
      setError(result.error)
      textareaRef.current?.focus({ preventScroll: true })
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey) {
      if (event.nativeEvent.isComposing || event.keyCode === 229) return
      event.preventDefault()
      void submit()
    }
  }

  return (
    <div className="flex flex-col gap-2">
      {mode === 'request' ? (
        <p id={hintId} data-testid="dm-request-hint" className="text-xs text-text-secondary text-pretty">
          陌生人可先发 1 条消息请求（≤200 字，暂不支持链接或联系方式）
        </p>
      ) : null}

      {emoji.panel}
      <form onSubmit={(event) => void submit(event)} className="flex items-end gap-2">
        <div className="flex shrink-0 items-center">
          {emoji.button}
          {mode === 'normal' ? (
            <ChatMediaActions
              visitorId={visitorId}
              disabled={sending}
              onSendAttachment={sendAttachment}
              onError={(msg) => setError(msg)}
            />
          ) : null}
        </div>
        <div className="min-w-0 flex-1">
          <textarea
            ref={textareaRef}
            rows={1}
            value={draft}
            onChange={(event) => {
              setDraft(event.target.value)
              if (error) setError(null)
            }}
            onKeyDown={onKeyDown}
            aria-label={mode === 'request' ? '消息请求' : '私信'}
            aria-invalid={displayError ? true : undefined}
            aria-describedby={describedBy || undefined}
            placeholder={mode === 'request' ? '发一条消息请求' : '说点什么'}
            enterKeyHint="send"
            data-testid="dm-input"
            className={cx(
              'focus-ring block min-h-11 max-h-[140px] w-full resize-none rounded-card bg-subtle px-3 py-2.5 text-base leading-[22px] outline-none placeholder:text-text-secondary',
              'transition-[box-shadow] duration-micro',
              displayError && 'shadow-[inset_0_0_0_1.5px_var(--danger)] focus-visible:ring-text-secondary!',
            )}
          />
        </div>
        <Button
          type="submit"
          variant={sendDisabled && !sending ? 'secondary' : 'primary'}
          aria-disabled={sendDisabled || undefined}
          aria-busy={sending || undefined}
          data-testid="dm-send"
          onMouseDown={(event) => event.preventDefault()}
          className={cx(
            'shrink-0 px-5 aria-disabled:cursor-default aria-disabled:active:scale-100',
            sending ? 'opacity-40' : sendDisabled && 'text-text-secondary',
          )}
        >
          发送
        </Button>
      </form>

      {showFooter ? (
        <div className="flex items-start justify-between gap-3">
          <p
            id={errorId}
            role="alert"
            data-testid="dm-composer-error"
            className="min-w-0 flex-1 text-xs text-danger text-pretty"
          >
            {displayError}
          </p>
          <span
            id={countId}
            data-testid="dm-char-count"
            className={cx(
              'shrink-0 text-xs tnum',
              length === 0 && 'sr-only',
              overLimit ? 'text-danger font-medium' : length >= Math.floor(maxLength * 0.85) ? 'text-text' : 'text-text-secondary',
            )}
          >
            <span aria-hidden>
              {length} / {maxLength}
            </span>
            <span className="sr-only">
              {overLimit ? `已超出 ${length - maxLength} 字，最多 ${maxLength} 字` : `已输入 ${length} 字，最多 ${maxLength} 字`}
            </span>
          </span>
        </div>
      ) : null}
    </div>
  )
}

function DmMessagesSkeleton() {
  return (
    <div role="status" aria-label="正在打开私信" data-testid="dm-room-skeleton" className="flex motion-safe:animate-pulse flex-col gap-3 pt-8">
      <span className="h-10 w-2/5 self-start rounded-card bg-subtle" />
      <span className="h-10 w-1/3 self-end rounded-card bg-subtle" />
      <span className="h-10 w-1/2 self-start rounded-card bg-subtle" />
    </div>
  )
}

function useStickToBottom(
  scrollerRef: RefObject<HTMLDivElement | null>,
  messages: DirectMessageView[],
  myId: string,
  ignoreNextRef: RefObject<boolean>,
  viewportHeight: number,
) {
  const reduceMotion = useReduceMotion()
  const nearBottom = useRef(true)
  const lastId = useRef<string | null | undefined>(undefined)

  useEffect(() => {
    const el = scrollerRef.current
    if (!el) return
    const onScroll = () => {
      nearBottom.current = el.clientHeight + el.scrollTop >= el.scrollHeight - NEAR_BOTTOM_PX
    }
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => el.removeEventListener('scroll', onScroll)
  }, [scrollerRef])

  useLayoutEffect(() => {
    const el = scrollerRef.current
    if (!el) return
    if (ignoreNextRef.current) {
      ignoreNextRef.current = false
      lastId.current = messages.at(-1)?.id ?? null
      return
    }
    const last = messages.at(-1)
    const id = last?.id ?? null
    const first = lastId.current === undefined
    if (lastId.current === id) return
    lastId.current = id
    if (!first && !nearBottom.current && last?.senderId !== myId) return
    el.scrollTo({ top: el.scrollHeight, behavior: first || reduceMotion ? 'auto' : 'smooth' })
  }, [scrollerRef, messages, myId, reduceMotion, ignoreNextRef])

  // 软键盘弹起（含 Android resizes-content）、展开表情/贴纸面板或输入框增高导致内部滚动区尺寸收缩时，
  // 若用户原本看着底部则自动保持紧跟最新一条消息（code-v1.4-2 M-2）
  useEffect(() => {
    const el = scrollerRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    let prevHeight = el.clientHeight
    const observer = new ResizeObserver(() => {
      const nextHeight = el.clientHeight
      if (nextHeight !== prevHeight) {
        prevHeight = nextHeight
        if (nearBottom.current) el.scrollTop = el.scrollHeight
      }
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [scrollerRef])

  useLayoutEffect(() => {
    const el = scrollerRef.current
    if (!el || viewportHeight <= 0 || !nearBottom.current) return
    el.scrollTop = el.scrollHeight
  }, [scrollerRef, viewportHeight])
}

function usePeerAnnouncement(messages: DirectMessageView[], myId: string, peerName: string): string {
  const [text, setText] = useState('')
  const lastId = useRef<string | null | undefined>(undefined)

  useEffect(() => {
    const last = messages.at(-1)
    const id = last?.id ?? null
    const first = lastId.current === undefined
    if (lastId.current === id) return
    lastId.current = id
    if (first || !last || last.senderId === myId) return
    const next = `${peerName}：${gsEmojiToPlain(last.text)}`
    setText((prev) => (prev === next ? `${next}\u200b` : next))
  }, [messages, myId, peerName])

  return text
}
