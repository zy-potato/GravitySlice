import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ChevronLeft, ChevronRight, CloudOff, Inbox, MessageCircle, Trash2 } from 'lucide-react'
import { clsx as cx } from 'clsx'
import { toast } from 'sonner'
import {
  DataError,
  data,
  type DirectConversationPage,
  type DirectConversationView,
  type DmBox,
  type SocialRelation,
} from '@/data'
import type { AuthDrawerTarget } from '@/app/me/AuthDrawer'
import { dmPath } from '@/app/messages/messagesHelpers'
import { commitDmWrite } from '@/app/plaza/localPosts'
import { demoPostCityOf } from '@/app/plaza/plazaSession'
import { prepareLocalSocialData } from '@/app/profile/profileHelpers'
import { useSocialRelations } from '@/app/profile/useSocialRelations'
import { useRealtime } from '@/app/shell/realtimeWire'
import { useShell } from '@/app/shell/ShellContext'
import { useTabReselect } from '@/app/shell/tabReselect'
import { Button } from '@/components/Button'
import { DemoBadge, QuietTag } from '@/components/DemoBadge'
import { EmptyState } from '@/components/EmptyState'
import { formatActivityAgo, formatRecordTime } from '@/components/format'
import { InlineButton } from '@/components/InlineButton'
import { RelationBadges } from '@/components/RelationBadges'
import { UnreadBadge } from '@/components/UnreadBadge'
import { useMinuteNow } from '@/components/useNow'
import { VisitorAvatar } from '@/components/VisitorAvatar'
import { gsEmojiToPlain } from '@/components/gsEmojiText'
import { chatMessagePreviewText } from '@/lib/gsStickers'
import { AuthDrawer } from '@/app/lazySheets'
import { LazySheet } from '@/components/LazySheet'

const press = 'transition-[transform,background-color,color] duration-press ease-soft active:scale-[0.97]'

/** 确认删除行的按钮（视觉 32 高胶囊，伪元素扩至 44px 触控热区） */
const pill = cx(
  'focus-ring relative inline-flex h-8 min-w-11 cursor-pointer items-center justify-center rounded-full px-4 text-sm font-medium',
  "after:absolute after:inset-x-0 after:-inset-y-1.5 after:content-['']",
  'transition-[transform,opacity] duration-press ease-soft active:scale-[0.97]',
)

function reasonOf(error: unknown, fallback: string): string {
  return error instanceof DataError ? error.reason : fallback
}

type ListState =
  | { status: 'loading' }
  | { status: 'ready'; items: DirectConversationView[]; nextCursor: string | null }
  | { status: 'error'; items: DirectConversationView[]; nextCursor: string | null; reason: string }

function itemsOf(state: ListState): DirectConversationView[] {
  return state.status === 'loading' ? [] : state.items
}

function mergeFirstPage(fresh: DirectConversationView[], prev: DirectConversationView[]): DirectConversationView[] {
  const ids = new Set(fresh.map((item) => item.id))
  return [...fresh, ...prev.filter((item) => !ids.has(item.id))]
}

function formatSnippet(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

/**
 * 「私信」列表面板（DATA §35.5）：
 * - 游客态：内联引导升级正式账号（打开 AuthDrawer，不跳离）
 * - 收件箱（box=inbox）：顶部「消息请求」入口行 + 正常会话与我发出的待回复请求
 * - 请求箱（box=requests）：返回收件箱 + 收到的陌生人消息请求（支持忽略与删除）
 */
export function DmListPanel({
  box,
  onBoxChange,
}: {
  box: DmBox
  onBoxChange: (box: DmBox) => void
}) {
  const {
    visitorId,
    me,
    account,
    location,
    dmUnread,
    refreshDmUnread,
    applyAccount,
    switchAccountSession,
    openLogin,
    socialTick,
    blockTick,
  } = useShell()
  const navigate = useNavigate()
  const originPoint = location.origin?.point ?? null
  const demoCityId = location.origin ? demoPostCityOf(location.origin.point) : null

  const isRegistered = Boolean(account?.isRegistered && account.sliceId)
  const isCooling = Boolean(account?.isRegistered && account.status === 'pending_deletion')
  const isActiveFormal = isRegistered && account?.status === 'active'

  const [authOpen, setAuthOpen] = useState(false)
  const [authTarget, setAuthTarget] = useState<AuthDrawerTarget | null>(null)

  const [list, setList] = useState<ListState>({ status: 'loading' })
  const [moreState, setMoreState] = useState<{ status: 'idle' | 'loading' | 'error'; reason?: string }>({
    status: 'idle',
  })
  const [retrying, setRetrying] = useState(false)
  const seq = useRef(0)

  const [ownerKey, setOwnerKey] = useState(`${visitorId}/${box}`)
  const currentKey = `${visitorId}/${box}`
  if (ownerKey !== currentKey) {
    setOwnerKey(currentKey)
    setList({ status: 'loading' })
    setMoreState({ status: 'idle' })
  }

  type Loaded =
    | { ticket: number; mode: 'replace' | 'merge'; ok: true; page: DirectConversationPage }
    | { ticket: number; mode: 'replace' | 'merge'; ok: false; reason: string }

  const fetchFirst = useCallback(
    async (mode: 'replace' | 'merge'): Promise<Loaded> => {
      const ticket = ++seq.current
      try {
        await prepareLocalSocialData(visitorId, originPoint, demoCityId)
        const page = await data.listDirectConversations(visitorId, box)
        return { ticket, mode, ok: true, page }
      } catch (error) {
        return { ticket, mode, ok: false, reason: reasonOf(error, '网络开小差了，请稍后重试') }
      }
    },
    [visitorId, box, originPoint, demoCityId],
  )

  const settle = useCallback((result: Loaded) => {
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
    setList((prev) =>
      mode === 'merge' && prev.status !== 'loading'
        ? page.nextCursor
          ? { status: 'ready', items: mergeFirstPage(page.items, prev.items), nextCursor: prev.nextCursor }
          : { status: 'ready', items: page.items, nextCursor: null }
        : { status: 'ready', items: page.items, nextCursor: page.nextCursor },
    )
  }, [])

  const load = useCallback((mode: 'replace' | 'merge') => fetchFirst(mode).then(settle), [fetchFirst, settle])

  useEffect(() => {
    if (!isActiveFormal) return
    void load('replace')
  }, [isActiveFormal, load, blockTick])

  useEffect(
    () => () => {
      seq.current += 1
    },
    [],
  )

  // 外壳未读变化或关系变化时静默合并刷新
  const latestRef = useRef({ load, ready: false })
  useLayoutEffect(() => {
    latestRef.current = { load, ready: list.status === 'ready' }
  })
  // 实时 dm 事件：列表静默合并刷新（未读数不变的新消息也能顶上来，如对方连发、我在别处回复）
  useRealtime(
    'dm',
    useCallback(() => {
      if (isActiveFormal && latestRef.current.ready) void latestRef.current.load('merge')
    }, [isActiveFormal]),
  )
  // 顶部再点「消息」Tab：静默合并刷新私信会话列表（收口 code-v1.4-3 L-2）
  useTabReselect(
    'messages',
    useCallback(() => {
      if (isActiveFormal && latestRef.current.ready) void latestRef.current.load('merge')
    }, [isActiveFormal]),
  )
  const unreadKey = `${dmUnread.normal}:${dmUnread.requests}:${socialTick}`
  const prevUnreadKey = useRef(unreadKey)
  useEffect(() => {
    if (prevUnreadKey.current === unreadKey) return
    prevUnreadKey.current = unreadKey
    if (isActiveFormal && latestRef.current.ready) {
      void latestRef.current.load('merge')
    }
  }, [unreadKey, isActiveFormal])

  const items = itemsOf(list)
  const peerIds = useMemo(() => items.map((item) => item.peer.id), [items])
  const relations = useSocialRelations(visitorId, peerIds, socialTick + blockTick)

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
      const page = await data.listDirectConversations(visitorId, box, { cursor })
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

  const handleIgnore = useCallback(
    async (conv: DirectConversationView): Promise<boolean> => {
      try {
        await data.ignoreDirectRequest(visitorId, conv.id)
        commitDmWrite(visitorId)
        void refreshDmUnread()
        setList((prev) =>
          prev.status === 'loading'
            ? prev
            : { ...prev, items: prev.items.filter((item) => item.id !== conv.id) },
        )
        toast.success('已忽略这条消息请求', { id: 'dm-ignored' })
        return true
      } catch (error) {
        toast.error(reasonOf(error, '没忽略成功，请稍后重试'), { id: 'dm-ignored' })
        return false
      }
    },
    [visitorId, refreshDmUnread],
  )

  const handleDelete = useCallback(
    async (conv: DirectConversationView): Promise<boolean> => {
      try {
        await data.deleteDirectConversation(visitorId, conv.id)
        commitDmWrite(visitorId)
        void refreshDmUnread()
        setList((prev) =>
          prev.status === 'loading'
            ? prev
            : { ...prev, items: prev.items.filter((item) => item.id !== conv.id) },
        )
        toast.success('已删除这段私信', { id: 'dm-deleted' })
        return true
      } catch (error) {
        toast.error(reasonOf(error, '没删除成功，请稍后重试'), { id: 'dm-deleted' })
        return false
      }
    },
    [visitorId, refreshDmUnread],
  )

  if (!isRegistered) {
    return (
      <div data-testid="dm-panel">
        <div className="rounded-card bg-surface" data-testid="dm-guest-card">
          <EmptyState
            icon={MessageCircle}
            title="升级正式账号即可收发私信"
            description="绑定手机号或邮箱获得专属引力号后，就能和广场上的用户一对一聊天。"
            action={
              <div className="flex flex-col items-center gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  className="px-6"
                  data-testid="dm-guest-upgrade"
                  onClick={() => {
                    toast.dismiss()
                    setAuthTarget({ mode: 'upgrade' })
                    setAuthOpen(true)
                  }}
                >
                  升级正式账号
                </Button>
                <Button
                  type="button"
                  variant="text"
                  data-testid="dm-guest-login"
                  onClick={() => openLogin()}
                >
                  登录已有账号
                </Button>
              </div>
            }
          />
        </div>
        <LazySheet open={authOpen}>
          <AuthDrawer
            open={authOpen}
            onOpenChange={setAuthOpen}
            target={authTarget}
            visitorId={visitorId}
            currentName={me.name}
            onAccountUpdated={applyAccount}
            onAuthenticated={switchAccountSession}
          />
        </LazySheet>
      </div>
    )
  }

  if (isCooling) {
    return (
      <div data-testid="dm-panel">
        <div className="rounded-card bg-surface" data-testid="dm-cooling-card">
          <EmptyState
            icon={MessageCircle}
            title="账号正在注销冷静期"
            description="撤销注销申请后，就可以继续收发私信。"
            action={
              <Button type="button" variant="secondary" className="px-6" onClick={() => navigate('/me')}>
                去「我的」撤销
              </Button>
            }
          />
        </div>
      </div>
    )
  }

  let body
  if (list.status === 'loading' || (retrying && items.length === 0)) {
    body = <DmListSkeleton />
  } else if (items.length === 0) {
    if (list.status === 'error') {
      body = (
        <div className="rounded-card bg-surface" data-testid="dm-error">
          <EmptyState
            icon={CloudOff}
            title={box === 'requests' ? '消息请求没加载出来' : '私信没加载出来'}
            description={list.reason}
            action={
              <Button variant="secondary" className="px-6" onClick={() => void retry()}>
                重试
              </Button>
            }
          />
        </div>
      )
    } else if (box === 'requests') {
      body = (
        <div className="rounded-card bg-surface" data-testid="dm-requests-empty">
          <EmptyState
            icon={Inbox}
            title="暂无消息请求"
            description="没有待处理的陌生人消息请求。"
            action={
              <Button variant="secondary" className="px-6" onClick={() => onBoxChange('inbox')}>
                返回私信
              </Button>
            }
          />
        </div>
      )
    } else {
      body = (
        <div className="rounded-card bg-surface" data-testid="dm-inbox-empty">
          <EmptyState
            icon={MessageCircle}
            title="还没有私信"
            description="在广场看到想认识的人，去对方主页点「私信」，就能发一句打个招呼。"
            action={
              <Button variant="secondary" className="px-6" onClick={() => navigate('/plaza')}>
                去广场看看
              </Button>
            }
          />
        </div>
      )
    }
  } else {
    body = (
      <>
        <ul
          aria-label={box === 'requests' ? '消息请求列表' : '私信列表'}
          data-testid="dm-conversation-list"
          className="divide-y divide-line overflow-hidden rounded-card bg-surface"
        >
          {items.map((conv) => (
            <DmConversationRow
              key={conv.id}
              conv={conv}
              myId={visitorId}
              box={box}
              relation={relations.get(conv.peer.id)}
              onIgnore={handleIgnore}
              onDelete={handleDelete}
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
              <p className="mb-2 text-center text-xs text-text-secondary text-pretty" data-testid="dm-more-error">
                更多私信没加载出来：{moreState.reason}
              </p>
            ) : null}
            <Button
              variant="secondary"
              className="w-full aria-disabled:cursor-default aria-disabled:active:scale-100"
              data-testid="dm-more"
              aria-busy={moreState.status === 'loading' || undefined}
              aria-disabled={moreState.status === 'loading' || undefined}
              onClick={() => void loadMore()}
            >
              {moreState.status === 'loading' ? '正在加载…' : moreState.status === 'error' ? '重试' : '加载更多'}
            </Button>
          </div>
        ) : null}
      </>
    )
  }

  return (
    <div data-testid="dm-panel" data-box={box}>
      {box === 'inbox' ? (
        <div className="mb-3 overflow-hidden rounded-card bg-surface">
          <button
            type="button"
            data-testid="dm-requests-entry"
            onClick={() => onBoxChange('requests')}
            className={cx(
              'focus-ring-inset flex min-h-12 w-full cursor-pointer items-center gap-3 px-4 py-2.5 text-left',
              press,
            )}
          >
            <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-subtle text-text-secondary">
              <Inbox size={20} strokeWidth={1.5} aria-hidden />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium text-text">消息请求</span>
              <span className="block text-xs text-text-secondary">
                {dmUnread.requests > 0 ? '陌生人发来的待回复消息' : '查看陌生人发来的请求'}
              </span>
            </span>
            {dmUnread.requests > 0 ? (
              <span
                data-testid="dm-requests-count"
                className="inline-flex h-5 shrink-0 items-center rounded-full bg-subtle px-2 text-xs font-medium text-text tnum"
              >
                {dmUnread.requests} 条请求
              </span>
            ) : null}
            <ChevronRight size={18} strokeWidth={1.5} className="shrink-0 text-text-secondary" aria-hidden />
          </button>
        </div>
      ) : (
        <div className="mb-3">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              data-testid="dm-requests-back"
              onClick={() => onBoxChange('inbox')}
              className={cx(
                'focus-ring -ml-2 inline-flex min-h-11 cursor-pointer items-center gap-1 rounded-card px-2 text-sm font-medium text-text',
                press,
              )}
            >
              <ChevronLeft size={20} strokeWidth={1.5} aria-hidden />
              返回私信
            </button>
            <span className="text-xs text-text-secondary">消息请求</span>
          </div>
          <p className="mt-1 px-1 text-xs text-text-secondary text-pretty">
            陌生人发来的消息请求不计入主导航红点。回复后自动移入私信列表，也可以直接忽略或删除。
          </p>
        </div>
      )}

      <div aria-busy={list.status === 'loading'}>{body}</div>
    </div>
  )
}

function DmConversationRow({
  conv,
  myId,
  box,
  relation,
  onIgnore,
  onDelete,
}: {
  conv: DirectConversationView
  myId: string
  box: DmBox
  relation?: SocialRelation
  onIgnore: (conv: DirectConversationView) => Promise<boolean>
  onDelete: (conv: DirectConversationView) => Promise<boolean>
}) {
  const now = useMinuteNow()
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [busy, setBusy] = useState<'ignore' | 'delete' | null>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const deleteTriggerRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (confirmDelete) cancelRef.current?.focus({ preventScroll: true })
  }, [confirmDelete])

  const isPendingSent = conv.status === 'request' && conv.requestInitiatorId === myId
  const lastText = conv.lastMessage
    ? `${conv.lastMessage.senderId === myId ? '我：' : ''}${formatSnippet(gsEmojiToPlain(chatMessagePreviewText(conv.lastMessage)))}`
    : ''

  async function doIgnore() {
    if (busy) return
    setBusy('ignore')
    const ok = await onIgnore(conv)
    if (!ok) setBusy(null)
  }

  async function doDelete() {
    if (busy) return
    setBusy('delete')
    const ok = await onDelete(conv)
    if (!ok) setBusy(null)
  }

  return (
    <li
      data-testid="dm-conversation-row"
      data-conversation-id={conv.id}
      data-status={conv.status}
      className="group/row relative px-4 py-3"
    >
      <div className="flex items-start gap-3">
        <VisitorAvatar seed={conv.peer.avatarSeed} avatarUrl={conv.peer.avatarUrl} size={40} />
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1">
            <Link
              to={dmPath(conv.id)}
              data-testid="dm-conversation-link"
              className={cx(
                'min-w-[3.5em] max-w-full truncate text-sm font-medium text-text outline-none',
                "after:absolute after:inset-0 after:content-[''] after:transition-[background-color] after:duration-press",
                'group-first/row:after:rounded-t-card group-last/row:after:rounded-b-card',
                'active:after:bg-subtle',
                'focus-visible:after:ring-2 focus-visible:after:ring-focus-ring focus-visible:after:ring-inset',
              )}
            >
              {conv.peer.name}
            </Link>
            {relation && (relation.isBuddy || relation.isMutual) ? (
              <RelationBadges isBuddy={relation.isBuddy} isMutual={relation.isMutual} />
            ) : null}
            {conv.peer.isDemo ? <DemoBadge quiet /> : null}
            {isPendingSent ? <QuietTag testId="dm-pending-tag">待回复</QuietTag> : null}
            <time
              dateTime={conv.updatedAt}
              title={formatRecordTime(conv.updatedAt, now)}
              className="ml-auto shrink-0 text-xs text-text-secondary tnum"
            >
              {formatActivityAgo(conv.updatedAt, now)}
            </time>
          </div>

          <div className="mt-1 flex items-center gap-2">
            <p className="min-w-0 flex-1 truncate text-xs text-text-secondary" data-testid="dm-row-preview">
              {lastText || '暂无消息'}
            </p>
            <UnreadBadge count={conv.unreadCount} testId="dm-row-unread" />
            {box === 'inbox' && !confirmDelete ? (
              <button
                ref={deleteTriggerRef}
                type="button"
                data-testid="dm-row-delete"
                aria-label={`删除与${conv.peer.name}的私信`}
                onClick={() => setConfirmDelete(true)}
                className={cx(
                  'focus-ring relative z-10 -my-2 -mr-2 flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-card text-text-secondary hover:text-text',
                  press,
                )}
              >
                <Trash2 size={18} strokeWidth={1.5} aria-hidden />
              </button>
            ) : null}
          </div>

          {box === 'requests' && !confirmDelete ? (
            <div className="relative z-10 mt-2.5 flex items-center justify-end gap-2">
              <InlineButton
                variant="secondary"
                busy={busy !== null}
                data-testid="dm-row-ignore"
                onClick={() => void doIgnore()}
              >
                {busy === 'ignore' ? '正在忽略…' : '忽略'}
              </InlineButton>
              <InlineButton
                ref={deleteTriggerRef}
                variant="secondary"
                busy={busy !== null}
                data-testid="dm-row-delete"
                onClick={() => setConfirmDelete(true)}
              >
                删除
              </InlineButton>
            </div>
          ) : null}

          {confirmDelete ? (
            <div
              className="state-in relative z-10 mt-2 rounded-card bg-subtle px-3 py-2"
              data-testid="dm-row-delete-confirm-box"
            >
              <p className="text-xs text-text-secondary text-pretty">
                {box === 'requests'
                  ? '删除并忽略这条消息请求？'
                  : '删除这段私信？只清空你这边的记录，对方不受影响。'}
              </p>
              <div className="mt-1.5 flex justify-end gap-2">
                <button
                  ref={cancelRef}
                  type="button"
                  disabled={busy !== null}
                  onClick={() => {
                    setConfirmDelete(false)
                    requestAnimationFrame(() => deleteTriggerRef.current?.focus())
                  }}
                  className={cx(pill, 'text-text-secondary hover:text-text')}
                >
                  先不
                </button>
                <button
                  type="button"
                  data-testid="dm-row-delete-confirm"
                  aria-disabled={busy !== null || undefined}
                  onClick={() => void doDelete()}
                  className={cx(pill, 'bg-danger text-on-danger aria-disabled:cursor-default aria-disabled:opacity-40')}
                >
                  {busy === 'delete' ? '正在删除…' : '确定删除'}
                </button>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </li>
  )
}

export function DmListSkeleton() {
  return (
    <div
      role="status"
      aria-label="正在加载私信"
      data-testid="dm-skeleton"
      className="divide-y divide-line overflow-hidden rounded-card bg-surface"
    >
      {[0.58, 0.72, 0.46].map((width, i) => (
        <div key={i} className="flex motion-safe:animate-pulse items-start gap-3 px-4 py-3">
          <span className="size-10 shrink-0 rounded-full bg-subtle" />
          <span className="flex min-w-0 flex-1 flex-col gap-2 py-0.5">
            <span className="h-4 w-28 rounded-full bg-subtle" />
            <span className="h-3 rounded-full bg-subtle" style={{ width: `${width * 100}%` }} />
          </span>
        </div>
      ))}
    </div>
  )
}
