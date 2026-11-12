import { memo } from 'react'
import { clsx as cx } from 'clsx'
import type { MeetMessage } from '@/data'
import { formatMessageTime } from '@/components/format'

export interface MeetMessageListProps {
  /** createdAt 升序（DATA §15.2） */
  messages: MeetMessage[]
  myId: string
  peerName: string
}

/** 与上一条隔了这么久才再标一次时间 */
const TIME_GAP_MS = 5 * 60_000

/**
 * 接头房间的消息（DATA §15.3）：不是聊天软件，只做最朴素的区分——自己的靠右、subtle 底；对方的靠左、surface 底 + 1px 描边。
 * 没有气泡尾巴、已读、表情。第一条与隔了 5 分钟以上的一条上方标时间（13px 居中）。
 * 同一人连着说的话间距 4，换人 12。新消息挂上即 200ms 淡入（state-in，从自己那一侧放大），减弱动效下不动。
 */
export const MeetMessageList = memo(function MeetMessageList({ messages, myId, peerName }: MeetMessageListProps) {
  return (
    <ol aria-label="消息" data-testid="meet-messages" className="flex flex-col">
      {messages.map((message, i) => {
        const prev = messages[i - 1]
        const mine = message.senderId === myId
        const showTime = !prev || Date.parse(message.createdAt) - Date.parse(prev.createdAt) >= TIME_GAP_MS
        const sameSender = prev !== undefined && prev.senderId === message.senderId && !showTime
        return (
          <li
            key={message.id}
            data-testid="meet-message"
            data-mine={mine}
            className={cx('flex flex-col', i > 0 && (sameSender ? 'mt-1' : 'mt-3'))}
          >
            {showTime ? (
              <p className="pt-2 pb-3 text-center text-xs text-text-secondary tnum">
                {formatMessageTime(message.createdAt)}
              </p>
            ) : null}
            <p
              className={cx(
                'state-in max-w-[80%] rounded-card px-3 py-2 text-base [overflow-wrap:anywhere]',
                mine ? 'origin-right self-end bg-subtle' : 'origin-left self-start border border-line bg-surface',
              )}
            >
              <span className="sr-only">{mine ? '我：' : `${peerName}：`}</span>
              {message.text}
            </p>
          </li>
        )
      })}
    </ol>
  )
})
