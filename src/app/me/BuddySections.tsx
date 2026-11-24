import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { CloudOff, Handshake, MapPinCheck } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { toast } from 'sonner'
import { DataError, type BuddyView, type MeetRoomView } from '@/data'
import { buddiesOf, useBuddies } from '@/app/me/useBuddies'
import { userProfilePath } from '@/app/profile/profilePath'
import { useSocialRelations } from '@/app/profile/useSocialRelations'
import { useShell } from '@/app/shell/ShellContext'
import { roomsOf } from '@/app/shell/useMeetRooms'
import { BuddyBadge } from '@/components/BuddyBadge'
import { Button } from '@/components/Button'
import { DemoBadge } from '@/components/DemoBadge'
import { formatMeetDay } from '@/components/format'
import { InlineButton } from '@/components/InlineButton'
import { MutualBadge } from '@/components/RelationBadges'
import { SliceIcon } from '@/components/SliceIcon'
import { sliceMeta } from '@/components/slices'
import { useNow } from '@/components/useNow'
import { VisitorAvatar } from '@/components/VisitorAvatar'

/** 碰过面的房间（DATA §18.8：碰面记录与碰面次数都只算 met 的房间），按房间建立时刻降序 */
function metRooms(rooms: readonly MeetRoomView[]): MeetRoomView[] {
  return rooms.filter((room) => room.met).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
}

interface MeetStat {
  count: number
  /** 最近一次（metRooms 已降序，第一间就是） */
  latest: MeetRoomView
}

function statsByPeer(rooms: readonly MeetRoomView[]): ReadonlyMap<string, MeetStat> {
  const stats = new Map<string, MeetStat>()
  for (const room of rooms) {
    const stat = stats.get(room.peer.id)
    if (stat) stat.count += 1
    else stats.set(room.peer.id, { count: 1, latest: room })
  }
  return stats
}

/**
 * 「我的」页的「搭子」与「碰面记录」（DATA §18.8）。碰面次数、最近一次都由外壳「我的房间」里 met 的房间算，
 * 不另调接口；打开本页时补拉一次房间。碰面记录只写和谁、哪个切片、哪天，不显示地标。
 */
export function BuddySections() {
  const { refreshMeetRooms } = useShell()
  useEffect(() => {
    void refreshMeetRooms()
  }, [refreshMeetRooms])
  return (
    <>
      <BuddiesSection />
      <MeetRecordsSection />
    </>
  )
}

function BuddiesSection() {
  const { visitorId, location, meetRooms, blockTick, socialTick, refreshMeetRooms } = useShell()
  const { state, refresh, remove } = useBuddies(visitorId, blockTick, location.origin?.point)
  const buddies = buddiesOf(state)
  const buddyIds = useMemo(() => buddies.map((buddy) => buddy.peer.id), [buddies])
  const relations = useSocialRelations(visitorId, buddyIds, socialTick + blockTick)
  const stats = useMemo(() => statsByPeer(metRooms(roomsOf(meetRooms))), [meetRooms])
  const headingRef = useRef<HTMLHeadingElement>(null)
  const [retrying, setRetrying] = useState(false)

  async function retry() {
    if (retrying) return
    setRetrying(true)
    await refresh()
    setRetrying(false)
  }

  async function removeBuddy(buddy: BuddyView): Promise<boolean> {
    try {
      await remove(buddy.peer.id)
      // 碰面记录的「搭子」徽章读的是房间里的 isBuddy：重取房间，徽章跟着撤掉
      void refreshMeetRooms()
      toast.success(`已解除和${buddy.peer.name}的搭子`, { id: 'buddy-removed' })
      // 这一行没了：焦点交给分组标题，键盘用户不会掉回页面顶部
      requestAnimationFrame(() => headingRef.current?.focus({ preventScroll: true }))
      return true
    } catch (error) {
      toast.error(error instanceof DataError ? error.reason : '没解除成功，请稍后重试', { id: 'buddy-removed' })
      return false
    }
  }

  let body
  if (state.status === 'loading' || (retrying && buddies.length === 0)) {
    body = <RowsSkeleton label="正在加载搭子" />
  } else if (state.status === 'error' && buddies.length === 0) {
    body = <LoadFailed reason={state.reason} retrying={retrying} onRetry={() => void retry()} />
  } else if (buddies.length === 0) {
    body = (
      <Hint
        icon={Handshake}
        testId="buddies-empty"
        title="还没有搭子"
        detail="在接头房间里你们都说过话之后，可以点「下次还约」。两个人都点了，就成了搭子，以后对方发的信号会排在附近前面。"
      />
    )
  } else {
    body = (
      <ul className="divide-y divide-line overflow-hidden rounded-card bg-surface" data-testid="buddy-list">
        {buddies.map((buddy) => (
          <BuddyRow
            key={buddy.peer.id}
            buddy={buddy}
            stat={stats.get(buddy.peer.id) ?? null}
            isMutual={relations.get(buddy.peer.id)?.isMutual ?? false}
            onRemove={() => removeBuddy(buddy)}
          />
        ))}
      </ul>
    )
  }

  return (
    <section aria-labelledby="me-buddies" className="mt-8">
      <div className="mb-2 flex items-baseline justify-between px-4">
        <h2 ref={headingRef} id="me-buddies" tabIndex={-1} className="text-xs text-text-secondary outline-none">
          搭子
        </h2>
        {buddies.length > 0 ? <p className="text-xs text-text-secondary tnum">{buddies.length} 位</p> : null}
      </div>
      {body}
      {state.status === 'error' && buddies.length > 0 ? (
        <RetryLine reason={state.reason} retrying={retrying} onRetry={() => void retry()} />
      ) : null}
    </section>
  )
}

interface BuddyRowProps {
  buddy: BuddyView
  stat: MeetStat | null
  isMutual?: boolean
  /** 解除：成功后这一行由列表移除；返回是否成功 */
  onRemove: () => Promise<boolean>
}

/**
 * 一位搭子：32px 头像 + 代号 +（兼互关时「互关」）+「演示」；第二行碰面次数与最近一次（切片图标 + 名称 · 哪天），
 * 房间列表里还没有碰面记录时写「哪天成为搭子」。右侧「解除」，点了原地展开二次确认（同「结束」信号的做法）。
 */
function BuddyRow({ buddy, stat, isMutual = false, onRemove }: BuddyRowProps) {
  const now = useNow()
  const [confirming, setConfirming] = useState(false)
  const [removing, setRemoving] = useState(false)
  const removeRef = useRef<HTMLButtonElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const focusNext = useRef<'cancel' | 'remove' | null>(null)
  const { peer } = buddy

  useEffect(() => {
    const target = focusNext.current
    if (!target) return
    focusNext.current = null
    ;(target === 'cancel' ? cancelRef : removeRef).current?.focus()
  }, [confirming])

  async function confirmRemove() {
    if (removing) return
    setRemoving(true)
    const ok = await onRemove()
    if (!ok) {
      setRemoving(false)
      focusNext.current = 'remove'
      setConfirming(false)
    }
  }

  return (
    <li className="px-4 py-3" data-testid="buddy-row" data-peer-id={peer.id}>
      <div className="flex min-h-11 items-center gap-3">
        <Link
          to={userProfilePath(peer)}
          data-testid="buddy-profile-link"
          className="focus-ring flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-card text-left transition-transform duration-press ease-soft active:scale-[0.99]"
        >
          <VisitorAvatar seed={peer.avatarSeed} avatarUrl={peer.avatarUrl} size={32} />
          <span className="min-w-0 flex-1">
            <span className="flex min-w-0 items-center gap-2">
              <span className="min-w-0 truncate text-sm font-medium">{peer.name}</span>
              {isMutual ? <MutualBadge /> : null}
              {buddy.isDemo ? <DemoBadge /> : null}
            </span>
            {stat ? (
              // 每项自带前导「·」（.meta-item，同 SignalCard 元信息行）：整行左移 16px 并裁掉，折行后行首的分隔符不可见
              <span
                className="-ml-4 flex min-w-0 flex-wrap items-center text-xs text-text-secondary tnum [clip-path:inset(0_0_0_16px)]"
                data-testid="buddy-stat"
              >
                <span className="meta-item whitespace-nowrap">碰面 {stat.count} 次</span>
                <span className="sr-only">，</span>
                <span className="meta-item inline-flex items-center gap-1 whitespace-nowrap">
                  最近
                  <SliceIcon slice={stat.latest.slice} size={16} />
                  {sliceMeta(stat.latest.slice).name}
                </span>
                <span className="sr-only">，</span>
                <span className="meta-item whitespace-nowrap">{formatMeetDay(stat.latest.createdAt, now)}</span>
              </span>
            ) : (
              <span className="block text-xs text-text-secondary" data-testid="buddy-stat">
                {formatMeetDay(buddy.since, now)}成为搭子
              </span>
            )}
          </span>
        </Link>
        {confirming ? null : (
          <InlineButton
            ref={removeRef}
            data-testid="buddy-remove"
            aria-label={`解除和${peer.name}的搭子`}
            onClick={() => {
              focusNext.current = 'cancel'
              setConfirming(true)
            }}
          >
            解除
          </InlineButton>
        )}
      </div>
      {confirming ? (
        <div className="state-in mt-2 pl-11">
          <p className="text-xs text-text-secondary text-pretty">
            解除后，{peer.name}的信号不再排在前面。以后再碰面，还能重新约。
          </p>
          <div className="mt-2 flex justify-end gap-2">
            <Button
              ref={cancelRef}
              variant="text"
              disabled={removing}
              onClick={() => {
                focusNext.current = 'remove'
                setConfirming(false)
              }}
            >
              先不
            </Button>
            <Button variant="danger" disabled={removing} data-testid="buddy-remove-confirm" onClick={() => void confirmRemove()}>
              {removing ? '正在解除…' : '确定解除'}
            </Button>
          </div>
        </div>
      ) : null}
    </li>
  )
}

/** 碰面记录：和谁、哪个切片、哪天（不显示地标），最近的在前 */
function MeetRecordsSection() {
  const { meetRooms, refreshMeetRooms } = useShell()
  const now = useNow()
  const rooms = useMemo(() => metRooms(roomsOf(meetRooms)), [meetRooms])
  const [retrying, setRetrying] = useState(false)

  async function retry() {
    if (retrying) return
    setRetrying(true)
    await refreshMeetRooms()
    setRetrying(false)
  }

  let body
  if (meetRooms.status === 'loading' || (retrying && rooms.length === 0)) {
    body = <RowsSkeleton label="正在加载碰面记录" />
  } else if (meetRooms.status === 'error' && rooms.length === 0) {
    body = <LoadFailed reason={meetRooms.reason} retrying={retrying} onRetry={() => void retry()} />
  } else if (rooms.length === 0) {
    body = (
      <Hint
        icon={MapPinCheck}
        testId="meet-records-empty"
        title="还没有碰面记录"
        detail="约上之后，在接头房间里你们两个都说过话，就会记在这里。"
      />
    )
  } else {
    body = (
      <ul className="divide-y divide-line overflow-hidden rounded-card bg-surface" data-testid="meet-records">
        {rooms.map((room) => (
          <li key={room.id} className="flex min-h-11 items-center gap-3 px-4 py-3" data-testid="meet-record">
            <VisitorAvatar seed={room.peer.avatarSeed} avatarUrl={room.peer.avatarUrl} size={32} />
            <div className="min-w-0 flex-1">
              <div className="flex min-w-0 items-center gap-2">
                <p className="min-w-0 truncate text-sm font-medium">{room.peer.name}</p>
                {room.isBuddy ? <BuddyBadge /> : null}
                {room.isDemo ? <DemoBadge /> : null}
              </div>
              <p className="flex min-w-0 items-center gap-1.5 text-xs text-text-secondary">
                <SliceIcon slice={room.slice} size={16} />
                <span className="shrink-0">{sliceMeta(room.slice).name}</span>
              </p>
            </div>
            <span className="shrink-0 text-xs text-text-secondary tnum">{formatMeetDay(room.createdAt, now)}</span>
          </li>
        ))}
      </ul>
    )
  }

  return (
    <section aria-labelledby="me-meets" className="mt-8">
      <h2 id="me-meets" className="mb-2 px-4 text-xs text-text-secondary">
        碰面记录
      </h2>
      {body}
      {meetRooms.status === 'error' && rooms.length > 0 ? (
        <RetryLine reason={meetRooms.reason} retrying={retrying} onRetry={() => void retry()} />
      ) : null}
      <p className="mt-2 px-4 text-xs text-text-secondary text-pretty">搭子和碰面记录只有你自己看得到。</p>
    </section>
  )
}

/** 空状态（紧凑版）：两块空状态叠在「我发起的」下面，用整块 EmptyState 会把页面撑得太长 */
function Hint({ icon: Icon, title, detail, testId }: { icon: LucideIcon; title: string; detail: string; testId: string }) {
  return (
    <div className="flex items-start gap-3 rounded-card bg-surface px-4 py-4" data-testid={testId}>
      <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-subtle text-text-secondary">
        <Icon size={16} strokeWidth={1.5} aria-hidden />
      </span>
      <div className="min-w-0">
        <p className="text-sm font-medium">{title}</p>
        <p className="mt-0.5 text-xs text-text-secondary text-pretty">{detail}</p>
      </div>
    </div>
  )
}

function LoadFailed({ reason, retrying, onRetry }: { reason: string; retrying: boolean; onRetry: () => void }) {
  return (
    <div className="flex items-center gap-3 rounded-card bg-surface py-2 pr-2 pl-4">
      <CloudOff size={16} strokeWidth={1.5} className="shrink-0 text-text-secondary" aria-hidden />
      <p role="alert" className="min-w-0 flex-1 text-xs text-text-secondary text-pretty">
        没加载出来：{reason}
      </p>
      <Button variant="text" disabled={retrying} onClick={onRetry}>
        {retrying ? '正在重试…' : '重试'}
      </Button>
    </div>
  )
}

function RetryLine({ reason, retrying, onRetry }: { reason: string; retrying: boolean; onRetry: () => void }) {
  return (
    <div className="mt-1 flex items-center justify-between gap-3 pl-4">
      <p role="alert" className="min-w-0 text-xs text-text-secondary text-pretty">
        {reason}
      </p>
      <Button variant="text" disabled={retrying} onClick={onRetry}>
        {retrying ? '正在重试…' : '重试'}
      </Button>
    </div>
  )
}

/** 加载中：两行与真实行同结构的占位（头像圆 + 两条） */
function RowsSkeleton({ label }: { label: string }) {
  return (
    <div role="status" aria-label={label} className="divide-y divide-line overflow-hidden rounded-card bg-surface">
      {[0, 1].map((i) => (
        <div key={i} className="flex animate-pulse items-center gap-3 px-4 py-3">
          <span className="size-8 shrink-0 rounded-full bg-subtle" />
          <span className="flex flex-1 flex-col gap-2">
            <span className="h-3.5 w-24 rounded-full bg-subtle" />
            <span className="h-3 w-40 rounded-full bg-subtle" />
          </span>
        </div>
      ))}
    </div>
  )
}
