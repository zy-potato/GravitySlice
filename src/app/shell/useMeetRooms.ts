import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { DataError, data, type MeetRoom, type MeetRoomView } from '@/data'

export type MeetRoomsState =
  | { status: 'loading' }
  | { status: 'ready'; rooms: MeetRoomView[] }
  /** 刷新失败：保留上一次的列表（首次就失败则为空），「消息」页显示原因与「重试」 */
  | { status: 'error'; rooms: MeetRoomView[]; reason: string }

export function roomsOf(state: MeetRoomsState): MeetRoomView[] {
  return state.status === 'loading' ? [] : state.rooms
}

/** 与「我的信号」同一节奏（DATA §15.3） */
const POLL_MS = 15_000

type Loaded = { ok: true; rooms: MeetRoomView[] } | { ok: false; reason: string }

async function load(visitorId: string): Promise<Loaded> {
  try {
    return { ok: true, rooms: await data.listMyMeetRooms(visitorId) }
  } catch (error) {
    return { ok: false, reason: error instanceof DataError ? error.reason : '没加载出来，请稍后重试' }
  }
}

/** 发起方同意后拿到的房间：按 (信号, 回应者) 记下，列表刷新前入口就能用 */
const keyOf = (signalId: string, responderId: string) => `${signalId}\n${responderId}`

/**
 * 「我的房间」（DATA §15.3，listMyMeetRooms，lastActivityAt 降序）：外壳持有一份，「消息」页与各处「去接头」入口共用。
 * 每 15 秒轮询，页面隐藏时跳过、回到前台补一次；请求带序号，只认最新一次的结果。
 * 同意成功后 remember(返回的房间)：入口立刻出现，不等轮询。
 */
export function useMeetRooms(visitorId: string | null, live = false) {
  const [state, setState] = useState<MeetRoomsState>({ status: 'loading' })
  const [remembered, setRemembered] = useState<ReadonlyMap<string, string>>(() => new Map())
  const seq = useRef(0)

  // 换了访客：渲染期清掉上一位的房间（同 useMySignals）
  const [owner, setOwner] = useState(visitorId)
  if (owner !== visitorId) {
    setOwner(visitorId)
    setState({ status: 'loading' })
    setRemembered(new Map())
  }

  const apply = useCallback((ticket: number, result: Loaded) => {
    if (ticket !== seq.current) return
    setState((prev) => {
      if (!result.ok) return { status: 'error', rooms: roomsOf(prev), reason: result.reason }
      // 内容没变就沿用旧对象，外壳 context 不变，入口所在的行不用重渲染
      if (prev.status === 'ready' && sameRooms(prev.rooms, result.rooms)) return prev
      return { status: 'ready', rooms: result.rooms }
    })
  }, [])

  const refresh = useCallback(async () => {
    if (!visitorId) return
    const ticket = ++seq.current
    apply(ticket, await load(visitorId))
  }, [visitorId, apply])

  useEffect(() => {
    if (!visitorId) return
    const ticket = ++seq.current
    void load(visitorId).then((result) => apply(ticket, result))
  }, [visitorId, apply])

  // 访客变化或卸载：作废在途请求（含轮询与手动刷新），上一位访客的结果不再写进状态
  useEffect(
    () => () => {
      seq.current += 1
    },
    [visitorId],
  )

  // 实时通道 open 时轮询放宽到 60 秒安全网（meet 事件由 AppRoot 接到 refresh）
  useEffect(() => {
    if (!visitorId) return
    const timer = setInterval(() => {
      if (!document.hidden) void refresh()
    }, live ? 60_000 : POLL_MS)
    const onVisible = () => {
      if (!document.hidden) void refresh()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [visitorId, refresh, live])

  const remember = useCallback(
    (room: MeetRoom) => {
      setRemembered((prev) => new Map(prev).set(keyOf(room.signalId, room.responderId), room.id))
      void refresh()
    },
    [refresh],
  )

  /**
   * 找「去接头」的房间 id：不传 peerId = 回应方（我在这条信号上的房间）；传 peerId = 发起方与这位回应者的房间。
   * 找不到返回 null，界面不显示入口（站点模式的真实信号在 M3-4 前即如此）
   */
  const findRoom = useCallback(
    (signalId: string, peerId?: string): string | null => {
      for (const room of roomsOf(state)) {
        if (room.signalId !== signalId) continue
        if (
          peerId === undefined
            ? room.role === 'responder'
            : room.role === 'initiator' &&
              (room.peer.id === peerId || Boolean(room.isGroup && room.members?.some((m) => m.id === peerId)))
        ) {
          return room.id
        }
      }
      return peerId === undefined ? null : (remembered.get(keyOf(signalId, peerId)) ?? null)
    },
    [state, remembered],
  )

  return useMemo(() => ({ state, refresh, remember, findRoom }), [state, refresh, remember, findRoom])
}

/** 列表内容是否相同（会变的是最后一条消息、只读、信号状态与群成员变化） */
function sameRooms(a: readonly MeetRoomView[], b: readonly MeetRoomView[]): boolean {
  return (
    a.length === b.length &&
    a.every((room, i) => {
      const other = b[i]
      if (!other) return false
      const aMembers = room.members ?? []
      const bMembers = other.members ?? []
      return (
        room.id === other.id &&
        room.lastActivityAt === other.lastActivityAt &&
        room.lastMessage?.text === other.lastMessage?.text &&
        room.lastMessage?.senderId === other.lastMessage?.senderId &&
        room.lastMessage?.senderName === other.lastMessage?.senderName &&
        room.readOnly === other.readOnly &&
        room.readOnlyAt === other.readOnlyAt &&
        room.signalStatus === other.signalStatus &&
        Boolean(room.isGroup) === Boolean(other.isGroup) &&
        room.memberCount === other.memberCount &&
        aMembers.length === bMembers.length &&
        aMembers.every(
          (m, idx) =>
            m.id === bMembers[idx]?.id &&
            m.name === bMembers[idx]?.name &&
            m.avatarSeed === bMembers[idx]?.avatarSeed &&
            m.avatarUrl === bMembers[idx]?.avatarUrl,
        ) &&
        // 碰面记录、「搭子」徽章与「下次还约」读这三项（DATA §18.8）：解除搭子后只有 isBuddy 变，漏比就不会更新
        room.met === other.met &&
        room.isBuddy === other.isBuddy &&
        room.myWish === other.myWish &&
        room.peer.name === other.peer.name &&
        room.peer.avatarSeed === other.peer.avatarSeed &&
        room.peer.avatarUrl === other.peer.avatarUrl
      )
    })
  )
}
