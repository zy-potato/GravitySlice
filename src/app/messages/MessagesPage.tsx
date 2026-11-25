import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import { BellOff } from 'lucide-react'
import { motion, useReducedMotion } from 'motion/react'
import { clsx as cx } from 'clsx'
import { data, type NotificationFilter, type NotificationSettings } from '@/data'
import { isNotificationFilter, isRoomReadOnly, mutedCount } from '@/app/messages/messagesHelpers'
import { NotificationSettingsSheet } from '@/app/messages/NotificationSettingsSheet'
import { NotificationsPanel, NotificationsSkeleton } from '@/app/messages/NotificationsPanel'
import { RoomsPanel } from '@/app/messages/RoomsPanel'
import { restoreLocalPostsOnce } from '@/app/plaza/localPosts'
import { useShell } from '@/app/shell/ShellContext'
import { roomsOf } from '@/app/shell/useMeetRooms'
import { Button } from '@/components/Button'
import { PageHeader } from '@/components/PageHeader'
import { UnreadBadge } from '@/components/UnreadBadge'
import { formatUnread } from '@/components/unread'
import { useNow } from '@/components/useNow'

type MessagesTab = 'notifications' | 'rooms'

const TABS: readonly { value: MessagesTab; label: string }[] = [
  { value: 'notifications', label: '互动通知' },
  { value: 'rooms', label: '接头房间' },
]

const tabId = (tab: MessagesTab) => `messages-tab-${tab}`
const panelId = (tab: MessagesTab) => `messages-panel-${tab}`

function tabOf(value: string | null): MessagesTab | null {
  return value === 'notifications' || value === 'rooms' ? value : null
}

/**
 * 「消息」`/messages`（DATA §34.7）：顶部分段「互动通知 | 接头房间」（`?tab=notifications|rooms`），
 * 互动通知下再分四个筛选（`&filter=comments|reactions|follows`，缺省全部）。
 * 没带 tab 时：有进行中（未只读）的接头房间就进「接头房间」，否则进「互动通知」；房间还没取到时先给骨架，
 * 定下来之后这次访问不再自己跳。切换用 replace，不在历史里留一串分段。
 * 标题行右侧「免打扰」只在互动通知下出现，打开四个开关的抽屉。
 */
export function MessagesPage() {
  const { visitorId, meetRooms, refreshMeetRooms, refreshNotificationUnread } = useShell()
  const now = useNow()
  const [params, setParams] = useSearchParams()
  const paramTab = tabOf(params.get('tab'))
  const rawFilter = params.get('filter')
  const filter: NotificationFilter = isNotificationFilter(rawFilter) ? rawFilter : 'all'

  // 缺省分段只定一次（DATA §34.7）
  const [autoTab, setAutoTab] = useState<MessagesTab | null>(null)
  if (paramTab === null && autoTab === null && meetRooms.status !== 'loading') {
    setAutoTab(roomsOf(meetRooms).some((room) => !isRoomReadOnly(room, now)) ? 'rooms' : 'notifications')
  }
  const tab = paramTab ?? autoTab

  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settings, setSettings] = useState<NotificationSettings | null>(null)

  useEffect(() => {
    void refreshMeetRooms()
  }, [refreshMeetRooms])

  // 等本机通知恢复完再读免打扰（刷新后直接打开本页时，恢复还在路上）；抽屉开、关时各再读一次
  useEffect(() => {
    let alive = true
    restoreLocalPostsOnce(visitorId)
      .then(() => data.getNotificationSettings(visitorId))
      .then(
        (value) => {
          if (alive) setSettings(value)
        },
        () => undefined,
      )
    return () => {
      alive = false
    }
  }, [visitorId, settingsOpen])

  function selectTab(next: MessagesTab) {
    setParams(next === 'notifications' && filter !== 'all' ? { tab: next, filter } : { tab: next }, { replace: true })
  }

  function selectFilter(next: NotificationFilter) {
    setParams(next === 'all' ? { tab: 'notifications' } : { tab: 'notifications', filter: next }, { replace: true })
  }

  const muted = mutedCount(settings)

  return (
    <div>
      <PageHeader title="消息">
        {tab === 'notifications' ? (
          <Button
            variant="text"
            className="-mr-2 gap-1.5 px-3"
            data-testid="notification-settings-open"
            aria-haspopup="dialog"
            onClick={() => setSettingsOpen(true)}
          >
            <BellOff size={18} strokeWidth={1.5} aria-hidden />
            {muted > 0 ? (
              <>
                免打扰
                <span className="tnum" data-testid="notification-muted-count">
                  {' '}· {muted} 类
                </span>
              </>
            ) : (
              '免打扰'
            )}
          </Button>
        ) : null}
      </PageHeader>
      <div className="px-4 pt-2">
        <SegmentTabs value={tab} onChange={selectTab} />
        <div className="pt-3">
          {tab === null ? (
            <NotificationsSkeleton />
          ) : (
            <div id={panelId(tab)} role="tabpanel" aria-labelledby={tabId(tab)} data-testid={panelId(tab)}>
              {tab === 'notifications' ? (
                <NotificationsPanel filter={filter} onFilterChange={selectFilter} />
              ) : (
                <RoomsPanel now={now} />
              )}
            </div>
          )}
        </div>
      </div>
      <NotificationSettingsSheet
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        visitorId={visitorId}
        settings={settings}
        onSettings={setSettings}
        onSaved={() => void refreshNotificationUnread()}
      />
    </div>
  )
}

/**
 * 顶部分段（WAI-ARIA tablist）：中性滑块胶囊，与广场三流切换同一外观（subtle 底 + surface 滑块 + 1px line-strong），
 * 不占强调色。「互动通知」后跟未读徽标（停在互动通知时它会被标记已读，自然消失）。←/→/Home/End 切换并聚焦。
 * value 为 null（缺省分段还没定）时不画滑块。
 */
function SegmentTabs({ value, onChange }: { value: MessagesTab | null; onChange: (tab: MessagesTab) => void }) {
  const { notificationUnread } = useShell()
  const reduceMotion = useReducedMotion()
  const refs = useRef(new Map<MessagesTab, HTMLButtonElement>())
  const index = value === null ? -1 : TABS.findIndex((tab) => tab.value === value)

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const last = TABS.length - 1
    let next = -1
    if (event.key === 'ArrowRight') next = index >= last ? 0 : index + 1
    else if (event.key === 'ArrowLeft') next = index <= 0 ? last : index - 1
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = last
    const target = TABS[next]
    if (!target) return
    event.preventDefault()
    onChange(target.value)
    refs.current.get(target.value)?.focus()
  }

  return (
    <div
      role="tablist"
      aria-label="消息分类"
      data-testid="messages-tabs"
      onKeyDown={onKeyDown}
      className="relative flex h-11 w-full rounded-card bg-subtle px-0.5"
    >
      {index >= 0 ? (
        <motion.span
          aria-hidden
          initial={false}
          animate={{ x: `${index * 100}%` }}
          transition={reduceMotion ? { duration: 0 } : { type: 'spring', duration: 0.3, bounce: 0 }}
          style={{ width: `calc((100% - 4px) / ${TABS.length})` }}
          className="absolute top-0.5 bottom-0.5 left-0.5 rounded-[10px] border border-line-strong bg-surface"
        />
      ) : null}
      {TABS.map((tab, i) => {
        const active = tab.value === value
        const count = tab.value === 'notifications' && !active ? notificationUnread.total : 0
        return (
          <button
            key={tab.value}
            ref={(node) => {
              if (node) refs.current.set(tab.value, node)
              else refs.current.delete(tab.value)
            }}
            id={tabId(tab.value)}
            type="button"
            role="tab"
            aria-selected={active}
            aria-controls={active ? panelId(tab.value) : undefined}
            // 还没定缺省分段时让第一项可 Tab 到
            tabIndex={active || (value === null && i === 0) ? 0 : -1}
            data-testid={tabId(tab.value)}
            onClick={() => onChange(tab.value)}
            className={cx(
              'focus-ring relative flex h-11 min-w-0 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-[10px] text-sm',
              'transition-colors duration-micro',
              active ? 'font-medium text-text' : 'text-text-secondary hover:text-text',
            )}
          >
            <span className="relative">{tab.label}</span>
            <UnreadBadge count={count} className="relative" testId="messages-tab-unread" />
            {count > 0 ? <span className="sr-only">，{formatUnread(count)} 条未读</span> : null}
          </button>
        )
      })}
    </div>
  )
}
