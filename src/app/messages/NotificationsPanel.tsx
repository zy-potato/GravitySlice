import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { useNavigate, useNavigationType } from 'react-router-dom'
import { Award, Bell, CloudOff, Heart, MessageSquare, UserPlus, type LucideIcon } from 'lucide-react'
import { toast } from 'sonner'
import { clsx as cx } from 'clsx'
import {
  DataError,
  NOTIFICATION_FILTERS,
  data,
  type NotificationFilter,
  type NotificationPage,
  type NotificationView,
  type SocialRelation,
} from '@/data'
import { footprintPath } from '@/app/me/achievements'
import { NotificationRow } from '@/app/messages/NotificationRow'
import { invalidateFollowingCache } from '@/app/plaza/plazaSession'
import { persistLocalFollows } from '@/app/shell/identity'
import { useShell } from '@/app/shell/ShellContext'
import { useTabReselect } from '@/app/shell/tabReselect'
import { prepareNotificationReads, unreadOf } from '@/app/shell/useNotificationUnread'
import { BackToTop } from '@/components/BackToTop'
import { Button } from '@/components/Button'
import { useVirtualRows } from '@/components/virtual'
import { EmptyState } from '@/components/EmptyState'
import { UnreadBadge } from '@/components/UnreadBadge'
import { formatUnread } from '@/components/unread'
import type { VirtualItem } from '@tanstack/react-virtual'

const FILTER_LABEL: Record<NotificationFilter, string> = {
  all: '全部',
  comments: '评论与回复',
  reactions: '同感与收藏',
  follows: '新增关注',
  system: '系统',
}

const EMPTY: Record<NotificationFilter, { icon: LucideIcon; title: string; description: string }> = {
  all: {
    icon: Bell,
    title: '还没有新动静',
    description: '有人关注你、同感或收藏你的帖子、评论或回复你，都会出现在这里。',
  },
  comments: {
    icon: MessageSquare,
    title: '还没有评论和回复',
    description: '别人评论你的帖子、回复你的评论时，会出现在这里，可以直接回一句。',
  },
  reactions: {
    icon: Heart,
    title: '还没有同感和收藏',
    description: '有人同感或收藏你的帖子，会在这里告诉你。',
  },
  follows: {
    icon: UserPlus,
    title: '还没有人关注你',
    description: '在广场发帖、在评论里聊上几句，喜欢的人会来关注你。',
  },
  system: {
    icon: Award,
    title: '还没有系统通知',
    description: '第一次碰面、结成搭子这些时刻解锁成就，会在这里告诉你。',
  },
}

function reasonOf(error: unknown, fallback: string): string {
  return error instanceof DataError ? error.reason : fallback
}

type ListState =
  | { status: 'loading' }
  | { status: 'ready'; items: NotificationView[]; nextCursor: string | null }
  /** 首次就失败：items 为空；刷新失败：保留旧列表 */
  | { status: 'error'; items: NotificationView[]; nextCursor: string | null; reason: string }

function itemsOf(state: ListState): NotificationView[] {
  return state.status === 'loading' ? [] : state.items
}

/** 新的第一页 + 之前已经翻到的（去重）：聚合通知更新时间后排到前面 */
function mergeFirstPage(fresh: NotificationView[], prev: NotificationView[]): NotificationView[] {
  const ids = new Set(fresh.map((item) => item.id))
  return [...fresh, ...prev.filter((item) => !ids.has(item.id))]
}

/**
 * 从通知点进去（楼层直达、帖子、主页）时记下的列表与位置（只在内存，刷新即清，DATA §40.3）：
 * 返回「消息 → 互动通知」时列表先按它还原（含翻过的页），滚回原处、焦点回到那一行，再在后台合并第一页。
 * 按访客 id 记，换身份不会串号；用掉即清。
 * 只用于「紧接着返回」（code-v1.1-7 H-1）：必须是浏览器返回（POP）、离开不超过 RETURN_TTL_MS、
 * 且这期间没有拉黑过任何人（外壳 blockTick 未变）——否则丢弃快照、重新取第一页（replace），
 * 被拉黑用户的通知不会经快照 + merge 残留在列表里。
 */
const notificationsReturn: {
  current: {
    visitorId: string
    /** 拍快照时外壳的拉黑版本号：返回时不一致即作废 */
    blockTick: number
    /** 拍快照的时刻（ms） */
    savedAt: number
    filter: NotificationFilter
    items: NotificationView[]
    nextCursor: string | null
    freshIds: string[]
    scrollY: number
    itemId: string
    /** 离开时虚拟列表已实测的行高：返回时原样带回，未挂载的行不再按估高排，滚回原处才对得上 */
    measurements: VirtualItem[]
  } | null
} = { current: null }

/** 返回快照的有效期：离开超过 30 秒再回来按全新进入处理 */
const RETURN_TTL_MS = 30_000

/** 通知行估高（头像 44 + 上下 12）：实测到位后以实测为准 */
const ROW_ESTIMATE = 88
/** 返回时等虚拟列表挂上目标行的最多帧数 */
const RETURN_FOCUS_FRAMES = 10

const tabId = (filter: NotificationFilter) => `notification-filter-${filter}`
const PANEL_ID = 'notification-list-panel'

/**
 * 「互动通知」（DATA §34.7、§38.5）：五个筛选（tablist，带未读数）+ 列表。
 * 进入某个筛选：先取第一页（行上的「新」以取到时的已读状态为准，这次访问内不消失）→ 再 markNotificationsRead(该筛选)，
 * 外壳红点立刻跟着清；离开不回滚。停在这页时外壳轮询发现该筛选又有未读，就补拉第一页并再次标记已读。
 * 状态：加载 = 同结构骨架；空 = 按筛选的 EmptyState；首次失败 = 空态 +「重试」；刷新失败保留列表，下方一行原因 +「重试」。
 */
export function NotificationsPanel({
  filter,
  onFilterChange,
}: {
  filter: NotificationFilter
  onFilterChange: (filter: NotificationFilter) => void
}) {
  const {
    visitorId,
    location,
    notificationUnread,
    applyNotificationUnread,
    notifySocialChanged,
    socialTick,
    blockTick,
  } = useShell()
  const originPoint = location.origin?.point ?? null
  const navigate = useNavigate()
  // 从通知点进去再返回：先用记下的列表（DATA §40.3），用掉即清
  const navigationType = useNavigationType()
  const [restored] = useState(() => {
    const saved = notificationsReturn.current
    notificationsReturn.current = null
    return saved &&
      navigationType === 'POP' &&
      saved.visitorId === visitorId &&
      saved.filter === filter &&
      saved.blockTick === blockTick &&
      Date.now() - saved.savedAt <= RETURN_TTL_MS
      ? saved
      : null
  })
  const [list, setList] = useState<ListState>(() =>
    restored ? { status: 'ready', items: restored.items, nextCursor: restored.nextCursor } : { status: 'loading' },
  )
  const [moreState, setMoreState] = useState<{ status: 'idle' | 'loading' | 'error'; reason?: string }>({
    status: 'idle',
  })
  /** 这次访问里取到时还是未读的通知：一直标着「新」，直到离开这页 */
  const [freshIds, setFreshIds] = useState<ReadonlySet<string>>(() => new Set(restored?.freshIds))
  const [retrying, setRetrying] = useState(false)
  /** 这次访问里行内回复过的通知 */
  const [repliedIds, setRepliedIds] = useState<ReadonlySet<string>>(() => new Set())
  const markReplied = useCallback((itemId: string) => {
    setRepliedIds((prev) => new Set(prev).add(itemId))
  }, [])
  const seq = useRef(0)

  // 换筛选：渲染期清掉上一个筛选的列表（不在 effect 里 setState）
  const [owner, setOwner] = useState(filter)
  if (owner !== filter) {
    setOwner(filter)
    setList({ status: 'loading' })
    setMoreState({ status: 'idle' })
  }

  type Loaded =
    | { ticket: number; mode: 'replace' | 'merge'; ok: true; page: NotificationPage }
    | { ticket: number; mode: 'replace' | 'merge'; ok: false; reason: string }

  /** 取第一页（不碰状态）：结果交给 settle；请求带序号，只认最新一次 */
  const fetchFirst = useCallback(
    async (mode: 'replace' | 'merge'): Promise<Loaded> => {
      const ticket = ++seq.current
      try {
        await prepareNotificationReads(visitorId, originPoint)
        return { ticket, mode, ok: true, page: await data.listNotifications(visitorId, filter) }
      } catch (error) {
        return { ticket, mode, ok: false, reason: reasonOf(error, '网络开小差了，请稍后重试') }
      }
    },
    [visitorId, filter, originPoint],
  )

  const settle = useCallback(
    (result: Loaded) => {
      if (result.ticket !== seq.current) return
      if (!result.ok) {
        setList((prev) => ({
          status: 'error',
          items: itemsOf(prev),
          nextCursor: prev.status === 'loading' ? null : prev.nextCursor,
          reason: result.reason,
        }))
        return
      }
      const { page, mode } = result
      setFreshIds((prev) => {
        const unread = page.items.filter((item) => !item.read && !prev.has(item.id))
        if (unread.length === 0) return prev
        const next = new Set(prev)
        for (const item of unread) next.add(item.id)
        return next
      })
      setList((prev) =>
        mode === 'merge' && prev.status !== 'loading'
          ? { status: 'ready', items: mergeFirstPage(page.items, prev.items), nextCursor: prev.nextCursor }
          : { status: 'ready', items: page.items, nextCursor: page.nextCursor },
      )
      // 进入即标记已读（DATA §34.7 / code-v1.1-2 L-4）：透传列表首条 updatedAt 作为 upTo，防并发新通知被误标已读
      const upTo = page.items[0]?.updatedAt
      data.markNotificationsRead(visitorId, filter, upTo).then(applyNotificationUnread, () => undefined)
    },
    [visitorId, filter, applyNotificationUnread],
  )

  const load = useCallback((mode: 'replace' | 'merge') => fetchFirst(mode).then(settle), [fetchFirst, settle])
  useTabReselect('messages', () => {
    void load('replace')
  })

  // 进入、换筛选、拉黑之后（可见发起人会变）重取第一页；从通知返回时合并第一页，保留翻过的页
  const firstMode = useRef<'replace' | 'merge'>(restored ? 'merge' : 'replace')
  useEffect(() => {
    const mode = firstMode.current
    firstMode.current = 'replace'
    void fetchFirst(mode).then(settle)
  }, [fetchFirst, settle, blockTick])

  // 返回后滚回原处、焦点回到点开的那一行（等外壳「换页回顶部」之后再做；虚拟列表要等那一行挂上）
  useEffect(() => {
    if (!restored) return
    let retry = 0
    const frame = requestAnimationFrame(() => {
      window.scrollTo(0, restored.scrollY)
      let tries = 0
      const focusRow = () => {
        const row = document.querySelector<HTMLElement>(
          `[data-testid="notification-row"][data-notification-id="${CSS.escape(restored.itemId)}"]`,
        )
        if (!row) {
          if (++tries < RETURN_FOCUS_FRAMES) retry = requestAnimationFrame(focusRow)
          return
        }
        const rect = row.getBoundingClientRect()
        if (rect.bottom < 0 || rect.top > window.innerHeight) row.scrollIntoView({ block: 'center' })
        row.querySelector<HTMLElement>('[data-testid="notification-link"]')?.focus({ preventScroll: true })
      }
      focusRow()
    })
    return () => {
      cancelAnimationFrame(frame)
      cancelAnimationFrame(retry)
    }
  }, [restored])

  useEffect(
    () => () => {
      seq.current += 1
    },
    [],
  )

  // 停在这页时又来了这个筛选下的新通知：补拉第一页、再标记已读。只看未读数变化，列表状态从 ref 读
  const pending = unreadOf(notificationUnread, filter)
  const latest = useRef({ load, ready: false })
  useLayoutEffect(() => {
    latest.current = { load, ready: list.status === 'ready' }
  })
  useEffect(() => {
    if (pending > 0 && latest.current.ready) void latest.current.load('merge')
  }, [pending])

  // 别处关注 / 取关之后：行上的回关按钮跟着变（合并第一页即可，不清列表）
  const lastSocial = useRef(socialTick)
  useEffect(() => {
    if (lastSocial.current === socialTick) return
    lastSocial.current = socialTick
    void load('merge')
  }, [socialTick, load])

  async function retry() {
    if (retrying) return
    setRetrying(true)
    await load(list.status === 'error' && list.items.length > 0 ? 'merge' : 'replace')
    setRetrying(false)
  }

  async function loadMore() {
    if (list.status === 'loading' || !list.nextCursor || moreState.status === 'loading') return
    const cursor = list.nextCursor
    const ticket = seq.current
    setMoreState({ status: 'loading' })
    try {
      const page = await data.listNotifications(visitorId, filter, { cursor })
      if (ticket !== seq.current) return
      setList((prev) => {
        if (prev.status === 'loading') return prev
        const ids = new Set(prev.items.map((item) => item.id))
        return {
          status: 'ready',
          items: [...prev.items, ...page.items.filter((item) => !ids.has(item.id))],
          nextCursor: page.nextCursor,
        }
      })
      setMoreState({ status: 'idle' })
    } catch (error) {
      if (ticket !== seq.current) return
      setMoreState({ status: 'error', reason: reasonOf(error, '网络开小差了，请稍后重试') })
    }
  }

  const setRelation = useCallback((itemId: string, relation: SocialRelation) => {
    setList((prev) =>
      prev.status === 'loading'
        ? prev
        : { ...prev, items: prev.items.map((item) => (item.id === itemId ? { ...item, relation } : item)) },
    )
  }, [])

  const follow = useCallback(
    async (item: NotificationView): Promise<SocialRelation | null> => {
      const actor = item.actors[0]
      if (!actor) return null
      try {
        const result = await data.followUser(visitorId, actor.id)
        persistLocalFollows()
        invalidateFollowingCache()
        // 先就地更新这一行，再通知全站（socialTick 会触发一次合并刷新）
        lastSocial.current += 1
        notifySocialChanged()
        return result.relation
      } catch (error) {
        toast.error(reasonOf(error, '没关注上，请稍后重试'), { id: 'notification-follow' })
        return null
      }
    },
    [visitorId, notifySocialChanged],
  )

  const items = itemsOf(list)
  const listRef = useRef<HTMLUListElement>(null)
  // 长列表虚拟滚动（DATA §40.3）：> 40 条才生效，只挂可视区与缓冲区的行
  const rows = useVirtualRows({
    count: items.length,
    getKey: (index) => items[index]!.id,
    estimate: ROW_ESTIMATE,
    listRef,
    initialMeasurements: restored?.measurements,
  })
  const listState = useRef({ list, freshIds, snapshot: rows.snapshot })
  useLayoutEffect(() => {
    listState.current = { list, freshIds, snapshot: rows.snapshot }
  })
  const rememberOpened = useCallback(
    (itemId: string) => {
      const { list: current, freshIds: fresh, snapshot } = listState.current
      if (current.status === 'loading') return
      notificationsReturn.current = {
        visitorId,
        blockTick,
        savedAt: Date.now(),
        filter,
        items: current.items,
        nextCursor: current.nextCursor,
        freshIds: [...fresh],
        scrollY: window.scrollY,
        itemId,
        measurements: snapshot(),
      }
    },
    [visitorId, filter, blockTick],
  )
  let body
  if (list.status === 'loading' || (retrying && items.length === 0)) {
    body = <NotificationsSkeleton />
  } else if (items.length === 0) {
    if (list.status === 'error') {
      body = (
        <div className="rounded-card bg-surface" data-testid="notifications-error">
          <EmptyState
            icon={CloudOff}
            title="通知没加载出来"
            description={list.reason}
            action={
              <Button variant="secondary" className="px-6" onClick={() => void retry()}>
                重试
              </Button>
            }
          />
        </div>
      )
    } else {
      const empty = EMPTY[filter]
      body = (
        <div className="rounded-card bg-surface" data-testid="notifications-empty" data-filter={filter}>
          <EmptyState
            icon={empty.icon}
            title={empty.title}
            description={empty.description}
            titleClassName="break-keep"
            action={
              filter === 'system' ? (
                <Button variant="secondary" className="px-6" onClick={() => navigate(footprintPath())}>
                  看看组局足迹
                </Button>
              ) : (
                <Button variant="secondary" className="px-6" onClick={() => navigate('/plaza')}>
                  去广场发一篇
                </Button>
              )
            }
          />
        </div>
      )
    }
  } else {
    body = (
      <>
        <ul
          ref={listRef}
          aria-labelledby={tabId(filter)}
          data-testid="notification-list"
          data-virtual={rows.active || undefined}
          className="divide-y divide-line overflow-hidden rounded-card bg-surface"
          style={rows.style}
        >
          {rows.indexes.map((index) => items[index]!).map((item, i) => (
            <NotificationRow
              key={item.id}
              virtualIndex={rows.active ? rows.indexes[i] : undefined}
              virtualSize={rows.active ? items.length : undefined}
              measureRef={rows.active ? rows.measure : undefined}
              onOpen={rememberOpened}
              item={item}
              visitorId={visitorId}
              fresh={freshIds.has(item.id)}
              onRelation={setRelation}
              onFollow={follow}
              replied={repliedIds.has(item.id)}
              onReplied={markReplied}
            />
          ))}
        </ul>
        {list.status === 'error' ? (
          <div className="mt-2 flex min-h-11 items-center justify-between gap-3 px-4">
            <p role="alert" className="min-w-0 text-xs text-text-secondary text-pretty">
              没刷新出来：{list.reason}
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
        {list.nextCursor ? (
          <div className="pt-3">
            {moreState.status === 'error' ? (
              <p className="mb-2 text-center text-xs text-text-secondary text-pretty" data-testid="notifications-more-error">
                更多通知没加载出来：{moreState.reason}
              </p>
            ) : null}
            <Button
              variant="secondary"
              className="w-full aria-disabled:cursor-default aria-disabled:active:scale-100"
              data-testid="notifications-more"
              aria-busy={moreState.status === 'loading' || undefined}
              aria-disabled={moreState.status === 'loading' || undefined}
              onClick={() => void loadMore()}
            >
              {moreState.status === 'loading' ? '正在加载…' : moreState.status === 'error' ? '重试' : '加载更多'}
            </Button>
          </div>
        ) : (
          <p className="py-4 text-center text-xs text-text-secondary" data-testid="notifications-end">
            最近 90 天的通知都在这里了
          </p>
        )}
      </>
    )
  }

  return (
    <div data-testid="notifications-panel">
      <FilterTabs value={filter} onChange={onFilterChange} />
      <div id={PANEL_ID} role="tabpanel" aria-labelledby={tabId(filter)} className="pt-3" aria-busy={list.status === 'loading'}>
        {body}
      </div>
      <BackToTop />
    </div>
  )
}

/**
 * 五个筛选（WAI-ARIA tablist，DATA §34.7、§38.5）：下划线式，按字宽分配（「评论与回复」比「全部」宽），每项 44 高；
 * 有未读时标签后跟一个中性徽标。←/→/Home/End 切换并聚焦，只有当前项在 Tab 序列里。
 */
function FilterTabs({ value, onChange }: { value: NotificationFilter; onChange: (filter: NotificationFilter) => void }) {
  const { notificationUnread } = useShell()
  const refs = useRef(new Map<NotificationFilter, HTMLButtonElement>())
  const index = Math.max(0, NOTIFICATION_FILTERS.indexOf(value))
  const listRef = useRef<HTMLDivElement>(null)
  const moreRight = useMoreToTheRight(listRef)

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const last = NOTIFICATION_FILTERS.length - 1
    let next = -1
    if (event.key === 'ArrowRight') next = index === last ? 0 : index + 1
    else if (event.key === 'ArrowLeft') next = index === 0 ? last : index - 1
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = last
    const target = NOTIFICATION_FILTERS[next]
    if (!target) return
    event.preventDefault()
    onChange(target)
    refs.current.get(target)?.focus()
  }

  return (
    <div
      role="tablist"
      aria-label="通知类型"
      data-testid="notification-filters"
      ref={listRef}
      onKeyDown={onKeyDown}
      data-more={moreRight || undefined}
      className={cx(
        '-mx-4 flex overflow-x-auto border-b border-line px-1 [-ms-overflow-style:none] [scrollbar-width:none] md:mx-0 md:px-0 [&::-webkit-scrollbar]:hidden',
        // 放不下（320 宽带未读点等）时右缘 24px 渐隐，提示还能往右滑；滑到底就去掉（design-v1.1-6 L-8）
        moreRight && '[mask-image:linear-gradient(to_right,#000_calc(100%-24px),transparent)]',
      )}
    >
      {NOTIFICATION_FILTERS.map((filter) => {
        const active = filter === value
        // 当前筛选进入即已读，不再显示自己的数
        const count = active ? 0 : unreadOf(notificationUnread, filter)
        return (
          <button
            key={filter}
            ref={(node) => {
              if (node) refs.current.set(filter, node)
              else refs.current.delete(filter)
            }}
            id={tabId(filter)}
            type="button"
            role="tab"
            aria-selected={active}
            aria-controls={PANEL_ID}
            tabIndex={active ? 0 : -1}
            data-testid={`notification-filter-${filter}`}
            onClick={() => onChange(filter)}
            className={cx(
              // 375 宽三个未选中项同时带两位数徽标也放得下：左右各 4、字与徽标间 2（design-v1.1-3 L-5①）
              'focus-ring-inset relative flex h-11 flex-auto shrink-0 cursor-pointer items-center justify-center gap-0.5 rounded-card px-1 text-sm whitespace-nowrap',
              'transition-colors duration-micro',
              active ? 'font-medium text-text' : 'text-text-secondary hover:text-text',
            )}
          >
            {FILTER_LABEL[filter]}
            {/* 未读：手机（<768）五个筛选放不下数字徽标（3 个「99+」就要横滚、「系统」被挤出屏），改 6px 主文字色圆点；
                ≥768 照常显示数字。具体数由读屏念（下面的 sr-only），总数在「互动通知」分段与导航上 */}
            {count > 0 ? (
              <span
                aria-hidden
                data-testid={`notification-filter-${filter}-unread`}
                data-count={count}
                className="inline-flex shrink-0 items-center"
              >
                <span className="ml-0.5 size-1.5 rounded-full bg-text md:hidden" />
                <UnreadBadge count={count} className="px-1! max-md:hidden" />
              </span>
            ) : null}
            {count > 0 ? <span className="sr-only">，{formatUnread(count)} 条未读</span> : null}
            {active ? <span aria-hidden className="absolute right-1 bottom-0 left-1 h-0.5 rounded-full bg-text" /> : null}
          </button>
        )
      })}
    </div>
  )
}

/** 横向滚动容器右边还有没露出来的内容：放得下或已滑到底时为 false */
function useMoreToTheRight(ref: { current: HTMLElement | null }): boolean {
  const [more, setMore] = useState(false)
  useLayoutEffect(() => {
    const node = ref.current
    if (!node) return
    const update = () => setMore(node.scrollLeft + node.clientWidth < node.scrollWidth - 1)
    update()
    node.addEventListener('scroll', update, { passive: true })
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update)
    observer?.observe(node)
    for (const child of Array.from(node.children)) observer?.observe(child)
    return () => {
      node.removeEventListener('scroll', update)
      observer?.disconnect()
    }
  }, [ref])
  return more
}

/** 与通知行同高同结构的占位 */
export function NotificationsSkeleton() {
  return (
    <div
      role="status"
      aria-label="正在加载通知"
      data-testid="notifications-skeleton"
      className="divide-y divide-line overflow-hidden rounded-card bg-surface"
    >
      {[0.62, 0.48, 0.7].map((width, i) => (
        <div key={i} className="flex motion-safe:animate-pulse items-start gap-3 px-4 py-3">
          <span className="size-11 shrink-0 rounded-full bg-subtle" />
          <span className="flex min-w-0 flex-1 flex-col gap-2 py-1">
            <span className="h-4 rounded-full bg-subtle" style={{ width: `${width * 100}%` }} />
            <span className="h-3 w-16 rounded-full bg-subtle" />
          </span>
          <span className="size-11 shrink-0 rounded-card bg-subtle" />
        </div>
      ))}
    </div>
  )
}
