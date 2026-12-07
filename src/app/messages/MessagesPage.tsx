import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Bell, BellOff } from 'lucide-react'
import { clsx as cx } from 'clsx'
import { data, type DmBox, type NotificationFilter, type NotificationSettings } from '@/data'
import { DmListPanel } from '@/app/messages/DmListPanel'
import { isNotificationFilter, isRoomReadOnly, mutedCount } from '@/app/messages/messagesHelpers'
import { NotificationsPanel, NotificationsSkeleton } from '@/app/messages/NotificationsPanel'
import { RoomsPanel } from '@/app/messages/RoomsPanel'
import { restoreLocalPostsOnce } from '@/app/plaza/localPosts'
import { useShell } from '@/app/shell/ShellContext'
import { emitTabReselect, useTabReselect } from '@/app/shell/tabReselect'
import { roomsOf } from '@/app/shell/useMeetRooms'
import { Button } from '@/components/Button'
import { PageHeader } from '@/components/PageHeader'
import { PullToRefreshIndicator } from '@/components/PullToRefreshIndicator'
import { usePullToRefresh } from '@/components/usePullToRefresh'
import { UnreadBadge } from '@/components/UnreadBadge'
import { formatUnread } from '@/components/unread'
import { useNow } from '@/components/useNow'
import { NotificationSettingsSheet } from '@/app/lazySheets'
import { LazySheet } from '@/components/LazySheet'

type MessagesTab = 'dm' | 'notifications' | 'rooms'

const TABS: readonly { value: MessagesTab; label: string }[] = [
  { value: 'dm', label: '私信' },
  { value: 'notifications', label: '互动通知' },
  { value: 'rooms', label: '接头房间' },
]

const tabId = (tab: MessagesTab) => `messages-tab-${tab}`
const panelId = (tab: MessagesTab) => `messages-panel-${tab}`

function tabOf(value: string | null): MessagesTab | null {
  return value === 'dm' || value === 'notifications' || value === 'rooms' ? value : null
}

function boxOf(value: string | null): DmBox {
  return value === 'requests' ? 'requests' : 'inbox'
}

/**
 * 「消息」`/messages`（DATA §34.7、§35.5）：顶部分段「私信 | 互动通知 | 接头房间」（`?tab=dm|notifications|rooms`），
 * 互动通知下分四个筛选（`&filter=comments|reactions|follows`），私信下支持收件箱与消息请求（`&box=requests`）。
 * 无 `?tab` 时：有进行中（未只读）接头房间 → `rooms`；否则若 `dmUnread.normal > 0` → `dm`；否则 → `notifications`；
 * 等待房间与私信未读首次定下之后本次访问不再自动跳。切换用 replace。
 * 标题行右侧「免打扰」只在互动通知下出现，无开启项用 Bell、有开启项用 BellOff（design L-1）。
 */
export function MessagesPage() {
  const { visitorId, meetRooms, dmUnread, dmUnreadReady, refreshMeetRooms, refreshNotificationUnread, refreshDmUnread, requireRegistered } = useShell()
  const now = useNow()
  const [params, setParams] = useSearchParams()
  const paramTab = tabOf(params.get('tab'))
  const rawFilter = params.get('filter')
  const filter: NotificationFilter = isNotificationFilter(rawFilter) ? rawFilter : 'all'
  const box: DmBox = boxOf(params.get('box'))

  // 缺省分段只定一次（DATA §35.5）
  const [autoTab, setAutoTab] = useState<MessagesTab | null>(null)
  if (paramTab === null && autoTab === null && meetRooms.status !== 'loading' && dmUnreadReady) {
    if (roomsOf(meetRooms).some((room) => !isRoomReadOnly(room, now))) {
      setAutoTab('rooms')
    } else if (dmUnread.normal > 0) {
      setAutoTab('dm')
    } else {
      setAutoTab('notifications')
    }
  }
  const tab = paramTab ?? autoTab

  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settings, setSettings] = useState<NotificationSettings | null>(null)

  useEffect(() => {
    void refreshMeetRooms()
  }, [refreshMeetRooms])

  useTabReselect('messages', () => {
    void refreshMeetRooms()
    void refreshNotificationUnread()
    void refreshDmUnread()
  })

  // B3：复用顶部下拉刷新至「消息 / 通知」（同步刷新私信会话、互动通知与接头房间）
  const [pullRefreshing, setPullRefreshing] = useState(false)
  const pullTimerRef = useRef<number | null>(null)
  useEffect(
    () => () => {
      if (pullTimerRef.current !== null) clearTimeout(pullTimerRef.current)
    },
    [],
  )
  const handlePullRefresh = useCallback(() => {
    setPullRefreshing(true)
    emitTabReselect('messages')
    if (pullTimerRef.current !== null) clearTimeout(pullTimerRef.current)
    pullTimerRef.current = window.setTimeout(() => {
      pullTimerRef.current = null
      setPullRefreshing(false)
    }, 500)
  }, [])
  const pull = usePullToRefresh({ onRefresh: handlePullRefresh, refreshing: pullRefreshing })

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
    if (next === 'notifications' && filter !== 'all') {
      setParams({ tab: next, filter }, { replace: true })
    } else {
      setParams({ tab: next }, { replace: true })
    }
  }

  function selectFilter(next: NotificationFilter) {
    setParams(next === 'all' ? { tab: 'notifications' } : { tab: 'notifications', filter: next }, { replace: true })
  }

  function selectBox(next: DmBox) {
    setParams(next === 'requests' ? { tab: 'dm', box: 'requests' } : { tab: 'dm' }, { replace: true })
  }

  const muted = mutedCount(settings)

  return (
    <div {...pull.bind}>
      <PageHeader title="消息">
        {tab === 'notifications' ? (
          <Button
            variant="text"
            className="-mr-2 gap-1.5 px-3"
            data-testid="notification-settings-open"
            aria-haspopup="dialog"
            // 游客没有通知可设（契约 v1.3-4 §7.3）：直接拉起登录引导，不先打开抽屉再被 403 拒绝
            onClick={() => requireRegistered(() => setSettingsOpen(true), '登录后就能设置免打扰。')}
          >
            {muted > 0 ? <BellOff size={18} strokeWidth={1.5} aria-hidden /> : <Bell size={18} strokeWidth={1.5} aria-hidden />}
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
        <PullToRefreshIndicator
          pullOffset={pull.pullOffset}
          refreshing={pullRefreshing}
          pullLabel="下拉刷新消息"
          releaseLabel="松手刷新"
          refreshingLabel="正在刷新消息…"
          testId="messages-refresh-indicator"
        />
        <div className="pt-3">
          {tab === null ? (
            <NotificationsSkeleton />
          ) : (
            <div id={panelId(tab)} role="tabpanel" aria-labelledby={tabId(tab)} data-testid={panelId(tab)}>
              {tab === 'dm' ? (
                <DmListPanel box={box} onBoxChange={selectBox} />
              ) : tab === 'notifications' ? (
                <NotificationsPanel filter={filter} onFilterChange={selectFilter} />
              ) : (
                <RoomsPanel now={now} />
              )}
            </div>
          )}
        </div>
      </div>
      <LazySheet open={settingsOpen}>
        <NotificationSettingsSheet
          open={settingsOpen}
          onOpenChange={setSettingsOpen}
          visitorId={visitorId}
          settings={settings}
          onSettings={setSettings}
          onSaved={() => void refreshNotificationUnread()}
        />
      </LazySheet>
    </div>
  )
}

/**
 * 顶部分段（WAI-ARIA tablist）：中性滑块胶囊，与广场三流切换同一外观（subtle 底 + surface 滑块 + 1px line-strong），
 * 不占强调色。「私信」显示 dmUnread.normal（不含消息请求）；「互动通知」未激活时显示 notificationUnread.total。
 * 在 375px 宽度下三项加徽标均不裁切；←/→/Home/End 切换并聚焦。
 */
function SegmentTabs({ value, onChange }: { value: MessagesTab | null; onChange: (tab: MessagesTab) => void }) {
  const { notificationUnread, dmUnread } = useShell()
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
        <span
          aria-hidden
          style={{ width: `calc((100% - 4px) / ${TABS.length})`, transform: `translateX(${index * 100}%)` }}
          className="absolute top-0.5 bottom-0.5 left-0.5 rounded-[10px] border border-line-strong bg-surface transition-transform duration-300 ease-soft"
        />
      ) : null}
      {TABS.map((tab, i) => {
        const active = tab.value === value
        const count =
          tab.value === 'dm'
            ? dmUnread.normal
            : tab.value === 'notifications' && !active
              ? notificationUnread.total
              : 0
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
            tabIndex={active || (value === null && i === 0) ? 0 : -1}
            data-testid={tabId(tab.value)}
            onClick={() => onChange(tab.value)}
            className={cx(
              'focus-ring relative flex h-11 min-w-0 flex-1 cursor-pointer items-center justify-center gap-1 rounded-[10px] px-1.5 text-sm whitespace-nowrap',
              'transition-colors duration-micro',
              active ? 'font-medium text-text' : 'text-text-secondary hover:text-text',
            )}
          >
            <span className="relative">{tab.label}</span>
            <UnreadBadge
              count={count}
              className="relative"
              testId={tab.value === 'dm' ? 'messages-tab-dm-unread' : 'messages-tab-unread'}
            />
            {count > 0 ? <span className="sr-only">，{formatUnread(count)} 条未读</span> : null}
          </button>
        )
      })}
    </div>
  )
}
