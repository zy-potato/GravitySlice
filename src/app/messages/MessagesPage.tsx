import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { CloudOff, MessageCircle } from 'lucide-react'
import type { MeetRoomView } from '@/data'
import { meetPath, useShell } from '@/app/shell/ShellContext'
import { roomsOf } from '@/app/shell/useMeetRooms'
import { Button } from '@/components/Button'
import { EmptyState } from '@/components/EmptyState'
import { MeetRoomRow } from '@/components/MeetRoomRow'
import { PageHeader } from '@/components/PageHeader'
import { useNow } from '@/components/useNow'

function isReadOnly(room: MeetRoomView, now: number): boolean {
  return room.readOnly || (room.readOnlyAt !== null && now >= Date.parse(room.readOnlyAt))
}

/**
 * 「消息」`/messages`（DATA §15.3）：我参与的接头房间，最近有动静的在前。数据来自外壳的「我的房间」（15 秒轮询），
 * 打开本页时补拉一次。不做未读数。加载 = 骨架；失败且没有旧列表 = 空态 +「重试」；有旧列表时保留列表，下方一行原因 +「重试」。
 */
export function MessagesPage() {
  const { meetRooms, refreshMeetRooms, visitorId } = useShell()
  const navigate = useNavigate()
  const now = useNow()
  const [retrying, setRetrying] = useState(false)
  const rooms = roomsOf(meetRooms)

  useEffect(() => {
    void refreshMeetRooms()
  }, [refreshMeetRooms])

  async function retry() {
    if (retrying) return
    setRetrying(true)
    await refreshMeetRooms()
    setRetrying(false)
  }

  let body
  if (meetRooms.status === 'loading' || (retrying && rooms.length === 0)) {
    body = <RoomsSkeleton />
  } else if (rooms.length === 0) {
    body =
      meetRooms.status === 'error' ? (
        <div className="rounded-card bg-surface">
          <EmptyState
            icon={CloudOff}
            title="接头房间没加载出来"
            description={meetRooms.reason}
            action={
              <Button variant="secondary" className="px-6" onClick={() => void retry()}>
                重试
              </Button>
            }
          />
        </div>
      ) : (
        <div className="rounded-card bg-surface" data-testid="meet-rooms-empty">
          <EmptyState
            icon={MessageCircle}
            title="还没有接头房间"
            description="你想加入的信号被同意了，或者你同意了别人，这里就会多一间临时房间，用来说清在哪儿见。"
            action={
              <Button variant="secondary" className="px-6" onClick={() => navigate('/')}>
                去看附近的信号
              </Button>
            }
          />
        </div>
      )
  } else {
    body = (
      <>
        <ul aria-label="接头房间" className="divide-y divide-line overflow-hidden rounded-card bg-surface">
          {rooms.map((room) => (
            <li key={room.id}>
              <MeetRoomRow
                room={room}
                myId={visitorId}
                href={meetPath(room.id)}
                readOnly={isReadOnly(room, now)}
                now={now}
              />
            </li>
          ))}
        </ul>
        {meetRooms.status === 'error' ? (
          <div className="mt-2 flex min-h-11 items-center justify-between gap-3 px-4">
            <p role="alert" className="min-w-0 text-xs text-text-secondary text-pretty">
              没刷新出来：{meetRooms.reason}
            </p>
            <Button
              variant="text"
              className="-mr-4"
              aria-disabled={retrying || undefined}
              aria-busy={retrying || undefined}
              onClick={() => void retry()}
            >
              {retrying ? '正在重试…' : '重试'}
            </Button>
          </div>
        ) : null}
      </>
    )
  }

  return (
    <div>
      <PageHeader title="消息" />
      <div className="px-4 pt-4">
        {body}
        <p className="mt-2 px-4 text-xs text-text-secondary text-pretty">
          房间只有你们两个人看得到，信号结束 2 小时后只能查看。
        </p>
      </div>
    </div>
  )
}

/** 与房间行同高同结构的占位 */
function RoomsSkeleton() {
  return (
    <div role="status" aria-label="正在加载接头房间" className="divide-y divide-line overflow-hidden rounded-card bg-surface">
      {[0, 1].map((i) => (
        <div key={i} className="flex animate-pulse items-start gap-3 px-4 py-3">
          <span className="mt-0.5 size-8 shrink-0 rounded-full bg-subtle" />
          <span className="flex min-w-0 flex-1 flex-col gap-2 py-0.5">
            <span className="h-4 w-1/3 rounded-full bg-subtle" />
            <span className="h-3 w-1/2 rounded-full bg-subtle" />
            <span className="h-4 w-3/4 rounded-full bg-subtle" />
          </span>
        </div>
      ))}
    </div>
  )
}
