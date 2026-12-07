import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { gsEmojiToPlain } from '@/components/gsEmojiText'
import { useReduceMotion } from '@/components/motionPreference'
import { useVisualViewport } from '@/components/useVisualViewport'
import { ChevronLeft, CloudOff, DoorClosed, MoreHorizontal } from 'lucide-react'
import { Drawer } from 'vaul'
import { SheetRoot } from '@/components/SheetRoot'
import { clsx as cx } from 'clsx'
import { toast } from 'sonner'
import { DataError, data, type ChatMessageAttachmentInput, type MeetMessage, type MeetRoomView, type VisitorPublic } from '@/data'
import { chatMessagePreviewText } from '@/lib/gsStickers'
import { persistLocalSession } from '@/app/plaza/localPosts'
import { QUICK_POLL } from '@/app/shell/quickPoll'
import { useRealtime } from '@/app/shell/realtimeWire'
import type { SafetyTarget } from '@/app/shell/SafetyDrawer'
import { useShell } from '@/app/shell/ShellContext'
import { BuddyBadge } from '@/components/BuddyBadge'
import { BuddyPrompt } from '@/components/BuddyPrompt'
import { Button } from '@/components/Button'
import { DemoBadge } from '@/components/DemoBadge'
import { EmptyState } from '@/components/EmptyState'
import { formatClock } from '@/components/format'
import { MeetComposer } from '@/components/MeetComposer'
import { MeetMessageList } from '@/components/MeetMessageList'
import { type SafetyView } from '@/components/SafetySheet'
import { SHEET_POSITION, SHEET_SURFACE } from '@/components/sheet'
import { SliceIcon } from '@/components/SliceIcon'
import { sliceMeta } from '@/components/slices'
import { useNow } from '@/components/useNow'
import { VisitorAvatar } from '@/components/VisitorAvatar'
import { SafetyDrawer } from '@/app/lazySheets'
import { LazySheet } from '@/components/LazySheet'
import { useIdlePreload } from '@/components/lazyLoad'

/** 房间里消息的轮询节奏（DATA §15.3） */
const POLL_MS = 5_000
/** 离底部不超过这么多像素算「在看最新」，新消息来了才跟着滚到底 */
const NEAR_BOTTOM_PX = 120

type RoomState =
  | { status: 'loading' }
  | { status: 'ready'; room: MeetRoomView; messages: MeetMessage[] }
  /** getMeetRoomSnapshot 返回 null：不存在、不是双方、拉黑，一律同一句话（不泄露房间是否存在） */
  | { status: 'missing' }
  /** 首次打开就没取到（站点模式多为网络） */
  | { status: 'error'; reason: string }

type Loaded =
  | { kind: 'room'; room: MeetRoomView; messages: MeetMessage[] }
  | { kind: 'missing' }
  | { kind: 'failed'; reason: string }

/** 非双方、房间不在了：都当作「看不到这间房」 */
function isGone(error: unknown): boolean {
  return error instanceof DataError && (error.code === 'forbidden' || error.code === 'not_found')
}

/** 一次取回房间与消息（DATA §17.7） */
async function loadRoom(visitorId: string, roomId: string): Promise<Loaded> {
  try {
    const snapshot = await data.getMeetRoomSnapshot(visitorId, roomId)
    if (!snapshot) return { kind: 'missing' }
    return { kind: 'room', room: snapshot.room, messages: snapshot.messages }
  } catch (error) {
    if (isGone(error)) return { kind: 'missing' }
    return { kind: 'failed', reason: error instanceof DataError ? error.reason : '网络开小差了，请稍后重试' }
  }
}

function wishErrorText(error: unknown): string {
  if (!(error instanceof DataError)) return '没点上，请稍后重试'
  return error.reason
}

function sendErrorText(error: unknown): string {
  if (!(error instanceof DataError)) return '没发出去，请稍后重试'
  if (error.code === 'conflict') return '信号结束已超过 2 小时，房间只能查看了'
  return error.reason
}

/** 本机时间是否已过只读时刻（DATA §15.3：readOnly 为真，或本机时间已过 readOnlyAt） */
function isReadOnly(room: MeetRoomView, now: number): boolean {
  return room.readOnly || (room.readOnlyAt !== null && now >= Date.parse(room.readOnlyAt))
}

/** 路由入口：换房间或换访客时整页重挂，不把上一间房、上一位访客的消息带过来 */
export function MeetRoomRoute() {
  const { roomId = '' } = useParams()
  const { visitorId } = useShell()
  return <MeetRoomPage key={`${visitorId}/${roomId}`} roomId={roomId} />
}

/**
 * 接头房间 `/meet/:roomId`（DATA §15.3）：约碰面用的临时小屋，只有双方看得到。
 * 头部（返回 + 对方头像代号 + 切片 · 地标 + 演示）→ 消息 → 底部快捷短语与 40 字输入（贴底，留安全区）。
 * 消息每 5 秒轮询一次，页面隐藏时暂停、回到前台补一次；发送成功立即追加，不等轮询。
 * 信号结束满 2 小时只读：输入区换成一行说明，消息照常能看。
 */
function MeetRoomPage({ roomId }: { roomId: string }) {
  useIdlePreload(SafetyDrawer.preload)
  const { visitorId, me, location, refreshMeetRooms } = useShell()
  const navigate = useNavigate()
  const [state, setState] = useState<RoomState>({ status: 'loading' })
  const [safetyTarget, setSafetyTarget] = useState<SafetyTarget | null>(null)
  const [safetyInitialView, setSafetyInitialView] = useState<SafetyView>('menu')
  const [groupSheetOpen, setGroupSheetOpen] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const leavingRef = useRef(false)
  const [sending, setSending] = useState(false)
  const sendingRef = useRef(false)
  const [wishing, setWishing] = useState(false)
  const [wishingTargetId, setWishingTargetId] = useState<string | null>(null)
  const wishingRef = useRef(false)
  /** 请求序号：只认最新一次；发送成功时也领一个，作废在途的旧轮询（免得刚发的那条被旧结果冲掉） */
  const seq = useRef(0)
  /** 轮询失败只提示一次，恢复后再失败才再提示 */
  const pollFailed = useRef(false)
  /** 房间是否已经显示出来：之后的失败只轻提示、保留已有消息，不换成整页错误 */
  const shown = useRef(false)

  const apply = useCallback((ticket: number, result: Loaded) => {
    if (ticket !== seq.current) return
    if (result.kind === 'failed') {
      if (shown.current) {
        if (!pollFailed.current) toast.error(`消息没刷新出来：${result.reason}`, { id: 'meet-poll' })
        pollFailed.current = true
        return
      }
      setState({ status: 'error', reason: result.reason })
      return
    }
    pollFailed.current = false
    shown.current = result.kind === 'room'
    if (result.kind === 'missing') {
      setState({ status: 'missing' })
      return
    }
    setState((prev) =>
      prev.status === 'ready' && sameRoom(prev.room, result.room) && sameMessages(prev.messages, result.messages)
        ? prev
        : { status: 'ready', room: result.room, messages: result.messages },
    )
  }, [])

  const reload = useCallback(async () => {
    const ticket = ++seq.current
    apply(ticket, await loadRoom(visitorId, roomId))
  }, [visitorId, roomId, apply])

  useEffect(() => {
    const ticket = ++seq.current
    void loadRoom(visitorId, roomId).then((result) => apply(ticket, result))
  }, [visitorId, roomId, apply])

  // 5 秒轮询：页面隐藏时跳过，回到前台补一次；看不到这间房之后不再轮询。
  // 演示房间的消息在本机内存里、不走网络，每 1 秒查一次：演示伙伴 1.5–3 秒后的开场白与回话及时出现（DATA §16.3）
  // 实时 meet 事件：只认本房间（resync 时全量拉）；连着时真实房间轮询放宽到 60 秒
  const live = useRealtime('meet', reload, roomId)
  const polling = state.status === 'ready'
  const everyMs = state.status === 'ready' && state.room.isDemo ? QUICK_POLL.roomDemoMs : live ? 60_000 : POLL_MS
  useEffect(() => {
    if (!polling) return
    const timer = setInterval(() => {
      if (!document.hidden) void reload()
    }, everyMs)
    const onVisible = () => {
      if (!document.hidden) void reload()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [polling, everyMs, reload])

  const send = useCallback(
    async (text: string, attachment?: ChatMessageAttachmentInput): Promise<boolean> => {
      if (sendingRef.current) return false
      sendingRef.current = true
      setSending(true)
      try {
        const message = await data.sendMeetMessage(visitorId, roomId, text, attachment)
        seq.current += 1
        // 对方（群聊须发起人）已经说过话，这一句发出去就算碰过面（DATA §18.1）：「下次还约」立刻出现，不等轮询
        setState((prev) => {
          if (prev.status !== 'ready' || prev.messages.some((item) => item.id === message.id)) return prev
          const otherSpoke =
            prev.room.role === 'initiator'
              ? prev.messages.some((item) => item.senderId !== visitorId)
              : prev.messages.some((item) => item.senderId === prev.room.peer.id)
          return {
            ...prev,
            room: prev.room.met || !otherSpoke ? prev.room : { ...prev.room, met: true },
            messages: [...prev.messages, message],
          }
        })
        // 「消息」页的最后一条跟着变
        void refreshMeetRooms()
        return true
      } catch (error) {
        toast.error(sendErrorText(error), { id: 'meet-send' })
        // 已只读、已看不到这间房：重新取房间，界面切到只读或不可见
        const code = error instanceof DataError ? error.code : undefined
        if (code === 'conflict' || code === 'forbidden' || code === 'not_found') void reload()
        return false
      } finally {
        sendingRef.current = false
        setSending(false)
      }
    },
    [visitorId, roomId, refreshMeetRooms, reload],
  )

  /** 「下次还约」（DATA §18.8）：支持 1v1 与群聊指定成员，成功后就地更新并作废旧轮询 */
  const wish = useCallback(
    async (targetVisitorId?: string) => {
      if (wishingRef.current) return
      wishingRef.current = true
      setWishing(true)
      setWishingTargetId(targetVisitorId ?? null)
      try {
        const result = await data.wishBuddy(visitorId, roomId, targetVisitorId)
        void persistLocalSession(visitorId)
        seq.current += 1
        setState((prev) => {
          if (prev.status !== 'ready') return prev
          const resolvedTargetId = targetVisitorId ?? prev.room.peer.id
          const nextBuddyStates = {
            ...(prev.room.memberBuddyStates ?? {}),
            [resolvedTargetId]: { myWish: result.wished, isBuddy: result.isBuddy },
          }
          const updatePrimary = !targetVisitorId || resolvedTargetId === prev.room.peer.id
          return {
            ...prev,
            room: {
              ...prev.room,
              memberBuddyStates: nextBuddyStates,
              ...(updatePrimary ? { myWish: result.wished, isBuddy: result.isBuddy } : {}),
            },
          }
        })
      } catch (error) {
        toast.error(wishErrorText(error), { id: 'meet-buddy' })
        // 还没碰过面、看不到这间房了：重新取房间，界面跟上
        const code = error instanceof DataError ? error.code : undefined
        if (code === 'conflict' || code === 'forbidden' || code === 'not_found') void reload()
      } finally {
        wishingRef.current = false
        setWishing(false)
        setWishingTargetId(null)
      }
    },
    [visitorId, roomId, reload],
  )

  const leave1v1Room = useCallback(async (): Promise<boolean> => {
    if (leavingRef.current) return false
    leavingRef.current = true
    setLeaving(true)
    try {
      await data.leaveMeetRoom(visitorId, roomId)
      void refreshMeetRooms()
      toast('已退出本次接头')
      navigate('/messages?tab=rooms', { replace: true })
      return true
    } catch (error) {
      toast.error(error instanceof DataError ? error.reason : '退出失败，请重试', { id: 'meet-leave' })
      return false
    } finally {
      leavingRef.current = false
      setLeaving(false)
    }
  }, [visitorId, roomId, refreshMeetRooms, navigate])

  const leaveGroup = useCallback(async () => {
    if (leavingRef.current) return
    leavingRef.current = true
    setLeaving(true)
    try {
      await data.leaveMeetRoom(visitorId, roomId)
      setGroupSheetOpen(false)
      void refreshMeetRooms()
      toast('已退出本次接头')
      navigate('/messages?tab=rooms', { replace: true })
    } catch (error) {
      toast.error(error instanceof DataError ? error.reason : '退出失败，请重试', { id: 'meet-leave' })
    } finally {
      leavingRef.current = false
      setLeaving(false)
    }
  }, [visitorId, roomId, refreshMeetRooms, navigate])

  const room = state.status === 'ready' ? state.room : null
  const isGroup = Boolean(room?.isGroup)
  const membersList = useMemo(() => {
    if (!room) return []
    const items = room.members ?? []
    return items.length > 0 ? items : room.isGroup ? [] : [room.peer]
  }, [room])
  const membersById = useMemo(() => {
    const map = new Map<string, VisitorPublic>()
    if (room) {
      for (const m of room.members ?? []) map.set(m.id, m)
      if (!map.has(room.peer.id)) map.set(room.peer.id, room.peer)
    }
    return map
  }, [room])
  const initiatorId = room ? (room.role === 'initiator' ? visitorId : room.peer.id) : null
  const memberCount = room ? (room.memberCount ?? (room.members ? room.members.length + 1 : 2)) : 0
  const groupAvatars = useMemo(() => {
    if (!room || !isGroup) return []
    return (membersList.length > 0 ? membersList : [room.peer]).slice(0, 3)
  }, [room, isGroup, membersList])

  useBuddyToast(room, visitorId)
  // 已经进了房间：「对方同意了 · 去接头」那条提示没用了，收起来（手机上它浮在底部，会盖住「下次还约」）
  const roomSignalId = room?.signalId
  useEffect(() => {
    if (roomSignalId) toast.dismiss(`join-accepted-${roomSignalId}`)
  }, [roomSignalId])

  // V1.4-2 三分法：整页高度绑定可视视口，消息区内部滚动，输入条自然位于 flex 列末尾（不用 fixed / .kb-dock）
  const vv = useVisualViewport(true)

  // 各状态共用同一个头部与 h1（换页时外壳把焦点交给 h1，加载完成后不能换掉这个元素）
  return (
    <div
      className="relative flex h-dvh flex-col overflow-hidden"
      style={
        vv.active
          ? { height: `${vv.height}px`, top: vv.offsetTop > 0 ? `${vv.offsetTop}px` : undefined }
          : undefined
      }
      data-vv-active={vv.active ? 'true' : undefined}
      data-testid="meet-room"
    >
      <RoomHeader>
        {room ? (
          isGroup ? (
            <button
              type="button"
              onClick={() => setGroupSheetOpen(true)}
              data-testid="room-members-trigger"
              aria-label={`查看群聊成员（${memberCount}人）`}
              className="focus-ring flex shrink-0 cursor-pointer items-center rounded-card py-1 pr-1"
            >
              {groupAvatars.map((m, idx) => (
                <VisitorAvatar
                  key={m.id}
                  seed={m.avatarSeed}
                  avatarUrl={m.avatarUrl}
                  size={20}
                  className={cx('ring-2 ring-bg', idx > 0 && '-ml-1.5')}
                />
              ))}
            </button>
          ) : (
            <VisitorAvatar seed={room.peer.avatarSeed} avatarUrl={room.peer.avatarUrl} size={32} />
          )
        ) : state.status === 'loading' ? (
          <span className="size-8 shrink-0 motion-safe:animate-pulse rounded-full bg-subtle" />
        ) : null}
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-2">
            <h1 tabIndex={-1} className="min-w-0 truncate text-base font-semibold outline-none">
              {room ? (
                isGroup ? (
                  `${sliceMeta(room.slice).name}群聊`
                ) : (
                  <>
                    <span className="sr-only">和</span>
                    {room.peer.name}
                    <span className="sr-only">接头</span>
                  </>
                )
              ) : (
                '接头房间'
              )}
            </h1>
            {room && isGroup ? (
              <span
                data-testid="room-member-count"
                className="inline-flex h-5 shrink-0 items-center rounded-full bg-subtle px-2 text-xs leading-none text-text-secondary tnum"
              >
                {memberCount}人
              </span>
            ) : null}
            {room?.isBuddy && !isGroup ? <BuddyBadge /> : null}
            {room?.isDemo ? <DemoBadge /> : null}
          </div>
          {room ? (
            <p className="flex min-w-0 items-center gap-1.5 text-xs text-text-secondary">
              <SliceIcon slice={room.slice} size={16} />
              <span className="shrink-0">{sliceMeta(room.slice).name}</span>
              <span aria-hidden>·</span>
              <span className="truncate">{room.placeLabel}</span>
              {isGroup && membersList.length > 0 ? (
                <>
                  <span aria-hidden>·</span>
                  <span className="truncate">{membersList.map((m) => m.name).join('、')}</span>
                </>
              ) : null}
            </p>
          ) : null}
        </div>
        {room ? (
          <button
            type="button"
            onClick={() => {
              if (isGroup) setGroupSheetOpen(true)
              else {
                setSafetyInitialView('menu')
                setSafetyTarget(roomSafetyTarget(room))
              }
            }}
            aria-label="更多"
            aria-haspopup="dialog"
            data-testid="room-more"
            className="focus-ring -mr-2 flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-card text-text-secondary transition-[transform] duration-press ease-soft active:scale-[0.97]"
          >
            <MoreHorizontal size={20} strokeWidth={1.5} aria-hidden />
          </button>
        ) : null}
      </RoomHeader>
      {room && isGroup ? (
        <GroupRoomSheet
          open={groupSheetOpen}
          onOpenChange={setGroupSheetOpen}
          room={room}
          me={me}
          initiatorId={initiatorId}
          leaving={leaving}
          wishingTargetId={wishingTargetId}
          onWishMember={(memberId) => void wish(memberId)}
          onLeave={() => void leaveGroup()}
          onSelectMemberSafety={(member) => {
            setGroupSheetOpen(false)
            setSafetyInitialView('menu')
            setSafetyTarget({
              kind: 'visitor',
              visitorId: member.id,
              name: member.name,
              avatarSeed: member.avatarSeed,
              avatarUrl: member.avatarUrl,
              isDemo: member.isDemo,
              subtitle: member.id === initiatorId ? '群聊发起人' : '群聊同行成员',
            })
          }}
        />
      ) : null}
      <LazySheet open={safetyTarget !== null}>
        <SafetyDrawer
          open={safetyTarget !== null}
          onOpenChange={(next) => {
            if (!next) setSafetyTarget(null)
          }}
          target={safetyTarget}
          initialView={safetyInitialView}
          onLeaveRoom={
            room && !room.isGroup && room.role === 'responder' && room.signalStatus === 'active'
              ? leave1v1Room
              : undefined
          }
          // 1v1 或群聊里回应方拉黑发起人：离开房间回「消息」；其余情况（发起人拉黑成员、或回应方拉黑同行成员）仍留在群里
          onBlocked={() => {
            const blockedInitiator = room?.role === 'responder' && safetyTarget?.visitorId === initiatorId
            if (room?.isGroup && !blockedInitiator) {
              void reload()
              void refreshMeetRooms()
              return
            }
            navigate('/messages?tab=rooms', { replace: true })
          }}
        />
      </LazySheet>

      {state.status === 'ready' ? (
        <RoomBody
          room={state.room}
          messages={state.messages}
          myId={visitorId}
          membersById={membersById}
          initiatorId={initiatorId}
          sending={sending}
          onSend={send}
          onReportMessage={(msg) => {
            const r = state.room
            const sender = r.isGroup ? (msg.sender ?? membersById.get(msg.senderId)) : r.peer
            const preview = [...gsEmojiToPlain(chatMessagePreviewText(msg)).replace(/\s+/g, ' ').trim()]
              .slice(0, 24)
              .join('')
            setSafetyInitialView('report')
            setSafetyTarget({
              kind: 'meet_message',
              visitorId: msg.senderId,
              meetMessageId: msg.id,
              name: sender?.name ?? r.peer.name,
              avatarSeed: sender?.avatarSeed ?? 'default',
              avatarUrl: sender?.avatarUrl,
              isDemo: Boolean(sender?.isDemo),
              message: preview,
            })
          }}
          wishing={wishing}
          onWish={() => void wish()}
          onRecap={() =>
            navigate('/plaza', {
              // P3：仅传递切片与粗城市，零坐标、零同行人昵称/ID、零房间 ID
              state: { recapFromMeet: { slice: state.room.slice, cityId: location.origin?.city?.id ?? null } },
            })
          }
          keyboardOpen={vv.active}
          viewportHeight={vv.height}
        />
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pt-4" aria-busy={state.status === 'loading'}>
          {state.status === 'loading' ? (
            <MessagesSkeleton />
          ) : state.status === 'missing' ? (
            <Missing />
          ) : (
            <div className="rounded-card bg-surface">
              <EmptyState
                icon={CloudOff}
                title="房间没打开"
                description={state.reason}
                action={
                  <Button variant="secondary" className="px-6" onClick={() => void reload()}>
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

interface RoomBodyProps {
  room: MeetRoomView
  messages: MeetMessage[]
  myId: string
  membersById: ReadonlyMap<string, VisitorPublic>
  initiatorId: string | null
  sending: boolean
  onSend: (text: string, attachment?: ChatMessageAttachmentInput) => Promise<boolean>
  onReportMessage: (message: MeetMessage) => void
  wishing: boolean
  onWish: () => void
  onRecap: () => void
  keyboardOpen: boolean
  viewportHeight: number
}

/** 消息区 + 底部输入区 */
function RoomBody({
  room,
  messages,
  myId,
  membersById,
  initiatorId,
  sending,
  onSend,
  onReportMessage,
  wishing,
  onWish,
  onRecap,
  keyboardOpen,
  viewportHeight,
}: RoomBodyProps) {
  const sliceName = sliceMeta(room.slice).name
  const isGroup = Boolean(room.isGroup)
  const count = room.memberCount ?? (room.members ? room.members.length + 1 : 2)
  const scrollerRef = useRef<HTMLDivElement>(null)
  useStickToBottom(scrollerRef, messages, myId, viewportHeight)
  const announcement = usePeerAnnouncement(messages, myId, (msg) =>
    msg.sender?.name ?? membersById.get(msg.senderId)?.name ?? room.peer.name,
  )

  return (
    <>
      {/* 读屏播报对方的新消息；常驻在页面里，内容变了才会念 */}
      <p role="status" data-testid="meet-announce" className="sr-only">
        {announcement}
      </p>
      <div
        ref={scrollerRef}
        data-testid="meet-scroller"
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pt-4 pb-6"
      >
        <p className="mx-auto max-w-[22rem] pb-2 text-center text-xs text-text-secondary text-pretty">
          {isGroup
            ? `你们约了「${sliceName}」，在「${room.placeLabel}」碰头。这里仅本次同行成员（${count}人）可见，信号结束 2 小时后只能查看。`
            : `你们约了「${sliceName}」，在「${room.placeLabel}」碰头。这里只有你们两个人看得到，信号结束 2 小时后只能查看。`}
        </p>
        {messages.length > 0 ? (
          <MeetMessageList
            messages={messages}
            myId={myId}
            peerName={room.peer.name}
            isGroup={isGroup}
            membersById={membersById}
            initiatorId={initiatorId}
            onReportMessage={onReportMessage}
          />
        ) : (
          <p data-testid="meet-empty" className="pt-6 text-center text-sm text-text-secondary text-pretty">
            还没人说话。点下面的短语，一下就能发出去。
          </p>
        )}
      </div>
      <ComposerArea
        myId={myId}
        room={room}
        sending={sending}
        onSend={onSend}
        wishing={wishing}
        onWish={onWish}
        onRecap={onRecap}
        keyboardOpen={keyboardOpen}
      />
    </>
  )
}

/**
 * 底部输入区：自然位于 flex 列末尾（V1.4-2），手机留安全区与站点标识预留，键盘弹起时收起多余安全区。只读时换成一行说明。
 * 碰过面之后最上面多一行「下次还约」（只读房间也有）。
 * 订阅共享时钟：本机时间一过 readOnlyAt 就切到只读，不等轮询。
 */
function ComposerArea({
  myId,
  room,
  sending,
  onSend,
  wishing,
  onWish,
  onRecap,
  keyboardOpen,
}: Pick<RoomBodyProps, 'myId' | 'room' | 'sending' | 'onSend' | 'wishing' | 'onWish' | 'onRecap' | 'keyboardOpen'>) {
  const now = useNow()
  const readOnly = isReadOnly(room, now)
  const note =
    !readOnly && room.readOnlyAt !== null ? `信号已结束，${formatClock(room.readOnlyAt)} 后这里只能查看` : null
  const showBuddyPrompt = !room.isGroup || (room.members?.length ?? 0) === 1

  return (
    <div
      data-testid="meet-composer-area"
      className={cx(
        'shrink-0 border-t border-line bg-bg px-4 pt-3',
        keyboardOpen ? 'pb-3' : 'pb-[calc(12px+env(safe-area-inset-bottom)+var(--site-badge-reserve))]',
      )}
    >
      {room.met ? (
        <div className="mb-2 flex justify-end">
          <button
            type="button"
            data-testid="meet-post-recap"
            onClick={onRecap}
            className="focus-ring inline-flex min-h-8 cursor-pointer items-center rounded-full bg-subtle px-3 text-xs text-text-secondary transition-[transform,background-color] duration-press ease-soft hover:text-text active:scale-[0.97]"
          >
            发篇返图到广场
          </button>
        </div>
      ) : null}
      {showBuddyPrompt ? (
        <BuddyPrompt
          met={room.met}
          myWish={room.myWish}
          isBuddy={room.isBuddy}
          peerName={room.peer.name}
          busy={wishing}
          onWish={onWish}
        />
      ) : null}
      {readOnly ? (
        <p
          role="status"
          data-testid="meet-readonly"
          className="flex min-h-11 items-center justify-center text-center text-sm text-text-secondary text-pretty"
        >
          信号结束已超过 2 小时，只能查看
        </p>
      ) : (
        <MeetComposer visitorId={myId} sending={sending} onSend={onSend} note={note} />
      )}
    </div>
  )
}

/** 头部：返回 + 内容，固定在 flex 列顶（实底，毛玻璃只许切片栏一处，DESIGN §4） */
function RoomHeader({ children }: { children: ReactNode }) {
  const navigate = useNavigate()
  const location = useLocation()
  // 站内点进来的回上一页；直接打开链接（没有站内上一页）的回「消息」
  const back = () => (location.key === 'default' ? navigate('/messages?tab=rooms') : navigate(-1))
  return (
    <header className="z-20 flex min-h-16 shrink-0 items-center gap-2 border-b border-line bg-bg py-2 pr-4 pl-1 md:pt-4">
      <button
        type="button"
        onClick={back}
        aria-label="返回"
        className="focus-ring flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-card text-text transition-[transform] duration-press ease-soft active:scale-[0.97]"
      >
        <ChevronLeft size={20} strokeWidth={1.5} aria-hidden />
      </button>
      {children}
    </header>
  )
}

function Missing() {
  const navigate = useNavigate()
  return (
    <div className="rounded-card bg-surface" data-testid="meet-missing">
      <EmptyState
        icon={DoorClosed}
        titleClassName="break-keep"
        title="这间接头房间不存在，或者你不在其中"
        description="接头房间只对约好的两个人开放。"
        action={
          <Button variant="secondary" className="px-6" onClick={() => navigate('/')}>
            回到附近
          </Button>
        }
      />
    </div>
  )
}

/** 加载中：左右交替的三条消息占位 */
function MessagesSkeleton() {
  return (
    <div role="status" aria-label="正在打开接头房间" className="flex motion-safe:animate-pulse flex-col gap-3 pt-8">
      <span className="h-10 w-2/5 self-start rounded-card bg-subtle" />
      <span className="h-10 w-1/3 self-end rounded-card bg-subtle" />
      <span className="h-10 w-1/2 self-start rounded-card bg-subtle" />
    </div>
  )
}

/**
 * 新消息出现时滚到底：首次加载直接到底；之后自己发的总是跟到底，对方发的只在本来就看着底部时才跟（往上翻旧消息时不打断）。
 * 内部消息区独立滚动（V1.4-2），整页高度绑定可视视口，软键盘弹起时自动保持最新消息在视野内。
 */
function useStickToBottom(
  scrollerRef: RefObject<HTMLDivElement | null>,
  messages: MeetMessage[],
  myId: string,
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
    const last = messages.at(-1)
    const id = last?.id ?? null
    const first = lastId.current === undefined
    if (lastId.current === id) return
    lastId.current = id
    if (!first && !nearBottom.current && last?.senderId !== myId) return
    el.scrollTo({ top: el.scrollHeight, behavior: first || reduceMotion ? 'auto' : 'smooth' })
  }, [scrollerRef, messages, myId, reduceMotion])

  // 软键盘弹起（含 Android resizes-content）、展开表情/贴纸面板或输入框增高导致消息区收缩时保持贴底（code-v1.4-2 M-2）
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

/**
 * 对方新消息的读屏播报文案：首次加载的历史消息不念，自己发的不念，之后对方每来一条念「代号：内容」。
 * 消息靠轮询出现，没有这句读屏用户不知道对方回了话。
 */
function usePeerAnnouncement(
  messages: MeetMessage[],
  myId: string,
  senderNameOf: (msg: MeetMessage) => string,
): string {
  const [text, setText] = useState('')
  const lastId = useRef<string | null | undefined>(undefined)
  const senderNameRef = useRef(senderNameOf)
  useEffect(() => {
    senderNameRef.current = senderNameOf
  })

  useEffect(() => {
    const last = messages.at(-1)
    const id = last?.id ?? null
    const first = lastId.current === undefined
    if (lastId.current === id) return
    lastId.current = id
    if (first || !last || last.senderId === myId) return
    const next = `${senderNameRef.current(last)}：${gsEmojiToPlain(last.text)}`
    // 对方连续发两条文字完全相同的消息时交替附带零宽空格，确保 role=status 文本变化触发读屏重播（M3-2）
    setText((prev) => (prev === next ? `${next}\u200b` : next))
  }, [messages, myId])

  return text
}

function roomSafetyTarget(room: MeetRoomView): SafetyTarget {
  return {
    kind: 'visitor',
    visitorId: room.peer.id,
    name: room.peer.name,
    avatarSeed: room.peer.avatarSeed,
    avatarUrl: room.peer.avatarUrl,
    isDemo: room.isDemo,
  }
}

function sameBuddyStates(
  a: MeetRoomView['memberBuddyStates'],
  b: MeetRoomView['memberBuddyStates'],
): boolean {
  const keysA = a ? Object.keys(a) : []
  const keysB = b ? Object.keys(b) : []
  if (keysA.length !== keysB.length) return false
  return keysA.every((key) => a?.[key]?.myWish === b?.[key]?.myWish && a?.[key]?.isBuddy === b?.[key]?.isBuddy)
}

function sameRoom(a: MeetRoomView, b: MeetRoomView): boolean {
  const aMembers = a.members ?? []
  const bMembers = b.members ?? []
  return (
    a.readOnly === b.readOnly &&
    a.readOnlyAt === b.readOnlyAt &&
    a.signalStatus === b.signalStatus &&
    a.peer.name === b.peer.name &&
    a.peer.avatarSeed === b.peer.avatarSeed &&
    a.peer.avatarUrl === b.peer.avatarUrl &&
    a.placeLabel === b.placeLabel &&
    a.met === b.met &&
    a.myWish === b.myWish &&
    a.isBuddy === b.isBuddy &&
    Boolean(a.isGroup) === Boolean(b.isGroup) &&
    a.memberCount === b.memberCount &&
    sameBuddyStates(a.memberBuddyStates, b.memberBuddyStates) &&
    aMembers.length === bMembers.length &&
    aMembers.every(
      (m, i) =>
        m.id === bMembers[i]?.id &&
        m.name === bMembers[i]?.name &&
        m.avatarSeed === bMembers[i]?.avatarSeed &&
        m.avatarUrl === bMembers[i]?.avatarUrl,
    )
  )
}

/**
 * 成为搭子的那一刻（isBuddy 由假变真，DATA §18.8）轻提示一次「你和xx成了搭子」。页面打开时已是搭子的不提示。
 * 只在电脑布局弹（顶部居中）；手机上不弹，见下。
 */
function useBuddyToast(room: MeetRoomView | null, visitorId: string) {
  const was = useRef<boolean | null>(null)
  const wasMembers = useRef<Record<string, boolean>>({})
  const isBuddy = room?.isBuddy ?? null
  const peerName = room?.peer.name
  const seed = room?.peer.avatarSeed
  const avatarUrl = room?.peer.avatarUrl
  const id = room?.id
  const members = room?.members
  const memberBuddyStates = room?.memberBuddyStates
  useEffect(() => {
    if (isBuddy === null) return
    const before = was.current
    was.current = isBuddy
    const prevMembers = wasMembers.current
    const nextMembers: Record<string, boolean> = {}
    if (memberBuddyStates) {
      for (const [mid, st] of Object.entries(memberBuddyStates)) {
        nextMembers[mid] = st.isBuddy
      }
    }
    wasMembers.current = nextMembers

    if (before === false && isBuddy && seed !== undefined) {
      void persistLocalSession(visitorId)
      if (window.matchMedia('(min-width: 768px)').matches) {
        toast(`你和${peerName}成了搭子`, {
          id: `buddy-${id}`,
          icon: <VisitorAvatar seed={seed} avatarUrl={avatarUrl} size={20} />,
        })
      }
      return
    }
    if (memberBuddyStates && members) {
      for (const member of members) {
        if (prevMembers[member.id] === false && memberBuddyStates[member.id]?.isBuddy) {
          void persistLocalSession(visitorId)
          if (window.matchMedia('(min-width: 768px)').matches) {
            toast(`你和${member.name}成了搭子`, {
              id: `buddy-${id}-${member.id}`,
              icon: <VisitorAvatar seed={member.avatarSeed} avatarUrl={member.avatarUrl} size={20} />,
            })
          }
          break
        }
      }
    }
  }, [isBuddy, peerName, seed, avatarUrl, id, visitorId, members, memberBuddyStates])
}

function sameMessages(a: readonly MeetMessage[], b: readonly MeetMessage[]): boolean {
  return (
    a.length === b.length &&
    a.every(
      (item, i) => item.id === b[i]?.id && item.sender?.name === b[i]?.sender?.name,
    )
  )
}

interface GroupRoomSheetProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  room: MeetRoomView
  me: { id: string; name: string; avatarSeed: string; avatarUrl?: string | null }
  initiatorId: string | null
  leaving: boolean
  wishingTargetId: string | null
  onWishMember: (memberId: string) => void
  onLeave: () => void
  onSelectMemberSafety: (member: VisitorPublic) => void
}

function GroupRoomSheet({
  open,
  onOpenChange,
  room,
  me,
  initiatorId,
  leaving,
  wishingTargetId,
  onWishMember,
  onLeave,
  onSelectMemberSafety,
}: GroupRoomSheetProps) {
  const members = room.members ?? []
  const count = room.memberCount ?? members.length + 1
  const canLeave = room.role === 'responder' && room.signalStatus === 'active'

  return (
    <SheetRoot open={open} onOpenChange={onOpenChange} shouldScaleBackground={false} autoFocus>
      <Drawer.Portal>
        <Drawer.Overlay className="fixed inset-0 z-40 bg-overlay" />
        <Drawer.Content
          data-testid="group-room-sheet"
          className={cx(SHEET_POSITION, SHEET_SURFACE)}
        >
          <div aria-hidden className="mx-auto mt-2 h-1 w-9 shrink-0 rounded-full bg-line-strong" />
          <header className="px-4 pt-3 pb-3">
            <Drawer.Title asChild>
              <h2 className="text-base font-semibold">群聊成员（{count}人）</h2>
            </Drawer.Title>
            <Drawer.Description className="mt-1 text-xs text-text-secondary">
              {sliceMeta(room.slice).name} · {room.placeLabel}
            </Drawer.Description>
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-[calc(20px+env(safe-area-inset-bottom))]">
            <ul className="divide-y divide-line overflow-hidden rounded-card bg-surface">
              <li className="flex min-h-12 items-center gap-3 px-4 py-2.5">
                <VisitorAvatar seed={me.avatarSeed} avatarUrl={me.avatarUrl} size={32} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-sm font-medium">{me.name}</span>
                    <span className="inline-flex h-4 items-center rounded-full bg-subtle px-1.5 text-[11px] leading-none text-text-secondary">
                      我
                    </span>
                    {room.role === 'initiator' ? (
                      <span className="inline-flex h-4 items-center rounded-full bg-subtle px-1.5 text-[11px] leading-none text-text-secondary">
                        发起人
                      </span>
                    ) : null}
                  </div>
                </div>
              </li>
              {members.map((member) => {
                const buddyState = room.memberBuddyStates?.[member.id]
                const wishingThis = wishingTargetId === member.id
                return (
                  <li
                    key={member.id}
                    data-testid="group-member-row"
                    data-member-id={member.id}
                    className="flex min-h-12 items-center gap-3 px-4 py-2.5"
                  >
                    <VisitorAvatar seed={member.avatarSeed} avatarUrl={member.avatarUrl} size={32} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-sm font-medium">{member.name}</span>
                        {member.id === initiatorId ? (
                          <span className="inline-flex h-4 items-center rounded-full bg-subtle px-1.5 text-[11px] leading-none text-text-secondary">
                            发起人
                          </span>
                        ) : null}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {room.met ? (
                        buddyState?.isBuddy ? (
                          <BuddyBadge />
                        ) : buddyState?.myWish ? (
                          <span
                            data-testid="group-member-wished"
                            className="inline-flex min-h-8 items-center rounded-full bg-subtle px-3 text-xs text-text-secondary"
                          >
                            已点下次还约
                          </span>
                        ) : (
                          <button
                            type="button"
                            data-testid="group-member-wish"
                            disabled={wishingTargetId !== null}
                            onClick={() => onWishMember(member.id)}
                            className="focus-ring inline-flex min-h-8 shrink-0 cursor-pointer items-center rounded-full bg-text px-3 text-xs font-medium text-bg transition-opacity duration-press hover:opacity-90 disabled:pointer-events-none disabled:opacity-50"
                          >
                            {wishingThis ? '记录中…' : '下次还约'}
                          </button>
                        )
                      ) : null}
                      <button
                        type="button"
                        data-testid="group-member-safety"
                        onClick={() => onSelectMemberSafety(member)}
                        className="focus-ring inline-flex min-h-8 shrink-0 cursor-pointer items-center rounded-full bg-subtle px-3 text-xs text-text-secondary hover:text-text"
                      >
                        举报 / 拉黑
                      </button>
                    </div>
                  </li>
                )
              })}
            </ul>
            {canLeave ? (
              <Button
                variant="secondary"
                className="mt-4 w-full text-danger"
                data-testid="group-leave-room"
                disabled={leaving}
                onClick={onLeave}
              >
                {leaving ? '正在退出…' : '退出本次接头'}
              </Button>
            ) : null}
          </div>
        </Drawer.Content>
      </Drawer.Portal>
    </SheetRoot>
  )
}
