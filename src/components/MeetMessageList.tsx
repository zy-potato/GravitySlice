import { memo } from 'react'
import { clsx as cx } from 'clsx'
import type { MeetMessage, VisitorPublic } from '@/data'
import { GsEmojiText } from '@/components/gsEmojiText'
import { formatMessageTime } from '@/components/format'
import { VisitorAvatar } from '@/components/VisitorAvatar'

export interface MeetMessageListProps {
  /** createdAt 升序（DATA §15.2） */
  messages: MeetMessage[]
  myId: string
  peerName: string
  /** S1 多人共享群聊：非本人消息展示发送者头像与昵称，区分不同成员 */
  isGroup?: boolean
  membersById?: ReadonlyMap<string, VisitorPublic>
  initiatorId?: string | null
}

/** 与上一条隔了这么久才再标一次时间 */
const TIME_GAP_MS = 5 * 60_000

/**
 * 接头房间的消息（DATA §15.3 / S1 共享群聊）：
 * 自己的靠右、subtle 底；对方的靠左、surface 底 + 1px 描边。
 * 群聊中不同成员的发言在每组首条左侧展示 28px 头像与昵称（发起人附带微标），连续发言对齐缩进，绝不混淆对话方。
 * 第一条与隔了 5 分钟以上的一条上方标时间（13px 居中）。
 */
export const MeetMessageList = memo(function MeetMessageList({
  messages,
  myId,
  peerName,
  isGroup = false,
  membersById,
  initiatorId = null,
}: MeetMessageListProps) {
  return (
    <ol aria-label="消息" data-testid="meet-messages" className="flex flex-col">
      {messages.map((message, i) => {
        const prev = messages[i - 1]
        const mine = message.senderId === myId
        const showTime = !prev || Date.parse(message.createdAt) - Date.parse(prev.createdAt) >= TIME_GAP_MS
        const sameSender = prev !== undefined && prev.senderId === message.senderId && !showTime
        const sender = !mine && isGroup ? (message.sender ?? membersById?.get(message.senderId)) : undefined
        const senderName = mine ? '我' : (sender?.name ?? (isGroup ? '同行成员' : peerName))
        const isInitiator = isGroup && Boolean(initiatorId && message.senderId === initiatorId)

        return (
          <li
            key={message.id}
            data-testid="meet-message"
            data-mine={mine}
            data-sender-id={message.senderId}
            className={cx('flex flex-col', i > 0 && (sameSender ? 'mt-1' : 'mt-3'))}
          >
            {showTime ? (
              <p className="pt-2 pb-3 text-center text-xs text-text-secondary tnum">
                {formatMessageTime(message.createdAt)}
              </p>
            ) : null}
            {isGroup && !mine ? (
              <div className="flex items-start gap-2">
                {!sameSender ? (
                  <VisitorAvatar
                    seed={sender?.avatarSeed ?? 'default'}
                    avatarUrl={sender?.avatarUrl}
                    size={32}
                    className="mt-0.5 shrink-0"
                  />
                ) : (
                  <span className="w-8 shrink-0" aria-hidden />
                )}
                <div className="flex min-w-0 flex-1 flex-col items-start">
                  {!sameSender ? (
                    <div className="mb-1 flex items-center gap-1.5">
                      <span
                        data-testid="meet-message-sender"
                        className="truncate text-xs font-medium text-text-secondary"
                      >
                        {senderName}
                      </span>
                      {isInitiator ? (
                        <span className="inline-flex h-4 items-center rounded-full bg-subtle px-1.5 text-[10px] leading-none text-text-secondary">
                          发起人
                        </span>
                      ) : null}
                    </div>
                  ) : null}
                  <p className="state-in max-w-[80%] origin-left rounded-card border border-line bg-surface px-3 py-2 text-base [overflow-wrap:anywhere]">
                    <span className="sr-only">{senderName}：</span>
                    <GsEmojiText text={message.text} />
                  </p>
                </div>
              </div>
            ) : (
              <p
                className={cx(
                  'state-in max-w-[80%] rounded-card px-3 py-2 text-base [overflow-wrap:anywhere]',
                  mine ? 'origin-right self-end bg-subtle' : 'origin-left self-start border border-line bg-surface',
                )}
              >
                <span className="sr-only">{mine ? '我：' : `${senderName}：`}</span>
                <GsEmojiText text={message.text} />
              </p>
            )}
          </li>
        )
      })}
    </ol>
  )
})
