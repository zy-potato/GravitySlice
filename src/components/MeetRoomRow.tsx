import { Link } from 'react-router-dom'
import { ChevronRight } from 'lucide-react'
import { clsx as cx } from 'clsx'
import type { MeetRoomView } from '@/data'
import { DemoBadge } from '@/components/DemoBadge'
import { formatActivityAgo } from '@/components/format'
import { SliceIcon } from '@/components/SliceIcon'
import { sliceMeta } from '@/components/slices'
import { VisitorAvatar } from '@/components/VisitorAvatar'

export interface MeetRoomRowProps {
  room: MeetRoomView
  myId: string
  href: string
  /** 本机时间已过只读时刻（或 room.readOnly）：标「已结束」 */
  readOnly: boolean
  now: number
}

/**
 * 「消息」页的一间接头房间（DATA §15.3）：整行是链接。
 * 32px 对方头像 + 代号（15/500）+ 演示 / 已结束标 + 右侧相对时间；下一行切片图标 + 名称 · 地标（13px 次级）；
 * 再下一行最后一条消息（自己说的前面加「我：」，没有则「还没人说话」）。不做未读数。
 */
export function MeetRoomRow({ room, myId, href, readOnly, now }: MeetRoomRowProps) {
  const last = room.lastMessage
  const slice = sliceMeta(room.slice)
  return (
    <Link
      to={href}
      data-testid="meet-room-row"
      data-room-id={room.id}
      data-readonly={readOnly}
      className="focus-ring-inset flex min-h-11 items-start gap-3 px-4 py-3 transition-[transform,background-color] duration-press ease-soft hover:bg-subtle active:scale-[0.99]"
    >
      <VisitorAvatar
        seed={room.peer.avatarSeed}
        avatarUrl={room.peer.avatarUrl}
        size={32}
        className={cx('mt-0.5', readOnly && 'opacity-50')}
      />
      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 items-center gap-2">
          <span className={cx('min-w-0 truncate text-sm font-medium', readOnly && 'text-text-secondary')}>
            {room.peer.name}
          </span>
          {room.isDemo ? <DemoBadge /> : null}
          {readOnly ? (
            <span className="inline-flex h-5 shrink-0 items-center rounded-full bg-subtle px-2 text-xs leading-none text-text-secondary">
              已结束
            </span>
          ) : null}
          <span className="flex-1" />
          <span className="shrink-0 text-xs text-text-secondary tnum">{formatActivityAgo(room.lastActivityAt, now)}</span>
        </span>
        <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs text-text-secondary">
          <SliceIcon slice={room.slice} size={16} />
          <span className="shrink-0">{slice.name}</span>
          <span aria-hidden>·</span>
          <span className="truncate">{room.placeLabel}</span>
        </span>
        <span
          className={cx('mt-1 block truncate text-sm', last && !readOnly ? 'text-text' : 'text-text-secondary')}
          data-testid="meet-room-last"
        >
          {last ? `${last.senderId === myId ? '我：' : ''}${last.text}` : '还没人说话'}
        </span>
      </span>
      <ChevronRight size={18} strokeWidth={1.5} className="mt-1.5 shrink-0 text-text-secondary" aria-hidden />
    </Link>
  )
}
