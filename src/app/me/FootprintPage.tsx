import { useEffect, useRef } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { ChevronRight, CloudOff, MapPinCheck } from 'lucide-react'
import { clsx as cx } from 'clsx'
import {
  ACHIEVEMENT_KEYS,
  FOOTPRINT_RECENT_MAX,
  SLICES,
  type AchievementKey,
  type AchievementView,
  type FootprintItem,
  type FootprintView,
} from '@/data'
import { ACHIEVEMENT_META, FOOTPRINT_STAT_PATH } from '@/app/me/achievements'
import { useFootprint } from '@/app/me/useFootprint'
import { useShell } from '@/app/shell/ShellContext'
import { BackHeader } from '@/components/BackHeader'
import { BuddyBadge } from '@/components/BuddyBadge'
import { Button } from '@/components/Button'
import { DemoBadge } from '@/components/DemoBadge'
import { EmptyState } from '@/components/EmptyState'
import { formatMeetDay } from '@/components/format'
import { SliceIcon } from '@/components/SliceIcon'
import { sliceMeta } from '@/components/slices'
import { useMoment } from '@/components/useMoment'
import { useNow } from '@/components/useNow'
import { scrollBehavior } from '@/components/motionPreference'
import { VisitorAvatar } from '@/components/VisitorAvatar'

function isAchievementKey(value: string | null): value is AchievementKey {
  return value !== null && (ACHIEVEMENT_KEYS as readonly string[]).includes(value)
}

/**
 * 组局足迹（`/me/footprint`，DATA §38.5，DESIGN §14.3 组局足迹）：只给本人看。
 * 四个数（本月 / 累计 / 切片 k/6 / 搭子）→ 六个切片点亮 → 六枚成就（已解锁 / 未解锁两态）→ 最近碰面（取代原「碰面记录」）。
 * 不做进度条、排名、积分，也不出现「连续」。从成就通知点进来带 ?highlight=<key>：那一枚滚进视野并高亮约 2 秒。
 */
export function FootprintPage() {
  const { openCompose } = useShell()
  const navigate = useNavigate()
  const routeState = useLocation().state as { fromMe?: boolean; fromApp?: boolean } | null
  const fromMe = routeState?.fromMe === true || routeState?.fromApp === true
  const highlightParam = useSearchParams()[0].get('highlight')
  const highlight = isAchievementKey(highlightParam) ? highlightParam : null
  const { state, reload } = useFootprint()
  const now = useNow()

  return (
    <div data-testid="footprint-page">
      <BackHeader
        title="组局足迹"
        backLabel="返回我的"
        backTestId="footprint-back"
        onBack={() => (fromMe ? navigate(-1) : navigate('/me'))}
      />
      <div className="px-4 pt-3 pb-8" aria-busy={state.status === 'loading'}>
        <p className="mb-4 text-xs text-text-secondary text-pretty">
          线下碰过的面都记在这里，只有你自己看得到。和演示伙伴的碰面带「演示」，刷新后不算。
        </p>
        {state.status === 'loading' ? (
          <FootprintSkeleton />
        ) : state.status === 'error' ? (
          <div className="rounded-card bg-surface" data-testid="footprint-error">
            <EmptyState
              icon={CloudOff}
              title="足迹没加载出来"
              description={state.reason}
              action={
                <Button
                  variant="secondary"
                  className="px-6"
                  onClick={() => {
                    reload()
                  }}
                >
                  重试
                </Button>
              }
            />
          </div>
        ) : (
          <>
            <FootprintStats view={state.view} />
            <SliceStrip lit={state.view.slices} />
            <Achievements items={state.view.achievements} highlight={highlight} now={now} />
            <RecentMeets view={state.view} now={now} onCompose={openCompose} />
          </>
        )}
      </div>
    </div>
  )
}

/**
 * 四个数：本月 / 累计 / 切片 / 搭子。数字 22 半粗等宽，标签 13 次级色；手机一行四格。
 * 每格是一条链接，进对应钻取页（DATA §39.3）；数值 testid 不变，链接另带 `-link` 后缀。
 */
export function FootprintStats({ view, className }: { view: FootprintView; className?: string }) {
  const cells = [
    { key: 'month', label: '本月组局', value: String(view.monthMeets), unit: '次', testId: 'footprint-month' },
    { key: 'total', label: '累计组局', value: String(view.totalMeets), unit: '次', testId: 'footprint-total' },
    { key: 'slices', label: '切片', value: `${view.slices.length}/${SLICES.length}`, unit: '', testId: 'footprint-slices' },
    { key: 'buddies', label: '搭子', value: String(view.buddyCount), unit: '位', testId: 'footprint-buddies' },
  ] as const
  return (
    <ul className={cx('grid grid-cols-4 divide-x divide-line overflow-hidden rounded-card bg-surface', className)} data-testid="footprint-stats">
      {cells.map((cell) => (
        <li key={cell.key} className="min-w-0">
          <Link
            to={FOOTPRINT_STAT_PATH[cell.key]}
            state={{ fromApp: true }}
            data-testid={`${cell.testId}-link`}
            aria-label={`${cell.label} ${cell.value}${cell.unit}，查看明细`}
            className="focus-ring-inset flex h-full min-h-16 min-w-0 flex-col items-center justify-center gap-0.5 px-1 py-3 transition-[background-color,transform] duration-press ease-soft hover:bg-subtle active:scale-[0.98]"
          >
            <span className="text-lg font-semibold text-text tnum" data-testid={cell.testId}>
              {cell.value}
            </span>
            {/* 标签后一个 12px 箭头：四格都能点，和纯展示的统计格区分开（design-v1.1-6b M-2） */}
            <span className="inline-flex items-center gap-0.5 text-xs whitespace-nowrap text-text-secondary">
              {cell.label}
              <ChevronRight size={12} strokeWidth={1.5} className="shrink-0" aria-hidden />
            </span>
          </Link>
        </li>
      ))}
    </ul>
  )
}

/** 六个切片：碰面过的点亮（切片自己的颜色 + 主文字色名字），没碰过的线条与名字都退到次级色 */
function SliceStrip({ lit }: { lit: FootprintView['slices'] }) {
  const on = new Set(lit)
  return (
    <section aria-labelledby="footprint-slices-title" className="mt-6">
      <h2 id="footprint-slices-title" className="mb-2 flex items-baseline justify-between px-4 text-xs text-text-secondary">
        <span>碰面过的切片</span>
        <span className="tnum">
          {lit.length} / {SLICES.length}
        </span>
      </h2>
      <ul className="grid grid-cols-4 gap-y-3 rounded-card bg-surface px-1 py-3 sm:grid-cols-7" data-testid="footprint-slice-strip">
        {SLICES.map((slice) => {
          const active = on.has(slice.key)
          return (
            <li
              key={slice.key}
              data-testid="footprint-slice"
              data-slice={slice.key}
              data-lit={active || undefined}
              className="flex min-w-0 flex-col items-center gap-1.5"
            >
              <span
                className={cx(
                  'flex size-9 items-center justify-center rounded-full',
                  active ? 'bg-subtle' : 'border border-dashed border-line-strong',
                )}
              >
                {active ? (
                  <SliceIcon slice={slice.key} size={18} />
                ) : (
                  // 没点亮：同一个图形，换成次级色，不靠透明度（对比度够读）
                  <span className="text-text-secondary [&_svg]:text-current!">
                    <SliceIcon slice={slice.key} size={18} />
                  </span>
                )}
              </span>
              <span className={cx('max-w-full truncate text-xs', active ? 'text-text' : 'text-text-secondary')}>
                {sliceMeta(slice.key).name}
                <span className="sr-only">{active ? '，碰面过' : '，还没碰面过'}</span>
              </span>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

function Achievements({
  items,
  highlight,
  now,
}: {
  items: readonly AchievementView[]
  highlight: AchievementKey | null
  now: number
}) {
  const unlocked = items.filter((item) => item.unlockedAt !== null).length
  return (
    <section aria-labelledby="footprint-achievements-title" className="mt-6">
      <h2 id="footprint-achievements-title" className="mb-2 flex items-baseline justify-between px-4 text-xs text-text-secondary">
        <span>成就</span>
        <span className="tnum">已解锁 {unlocked} / {items.length}</span>
      </h2>
      <ul className="grid grid-cols-2 gap-2 md:grid-cols-3" data-testid="footprint-achievements">
        {items.map((item) => (
          <AchievementCell key={item.key} item={item} highlight={highlight === item.key} now={now} />
        ))}
      </ul>
    </section>
  )
}

/**
 * 一枚成就：40 圆底图标 + 名字 + 一句说明 + 哪天解锁。已解锁：图标主文字色、圆底 subtle；未解锁：虚线圈、次级色，写「未解锁」。
 * 高亮（从成就通知点进来）：整格铺一层 --subtle 底、描一圈 --line-strong，停约 1.6 秒后淡出；减弱动效下静态出现与消失。
 */
function AchievementCell({ item, highlight, now }: { item: AchievementView; highlight: boolean; now: number }) {
  const meta = ACHIEVEMENT_META[item.key]
  const Icon = meta.icon
  const done = item.unlockedAt !== null
  const lit = useMoment(highlight, { atMount: true })
  const ref = useRef<HTMLLIElement>(null)

  useEffect(() => {
    if (!highlight) return
    const frame = requestAnimationFrame(() => {
      ref.current?.scrollIntoView({ block: 'center', behavior: scrollBehavior() })
    })
    return () => cancelAnimationFrame(frame)
  }, [highlight])

  return (
    <li
      ref={ref}
      data-testid="footprint-achievement"
      data-key={item.key}
      data-unlocked={done || undefined}
      data-demo={item.isDemo || undefined}
      data-highlight={lit || undefined}
      className={cx(
        'flex min-w-0 flex-col rounded-card px-3 py-3 ring-inset',
        'transition-[background-color,box-shadow] ease-soft',
        lit ? 'bg-subtle ring-1 ring-line-strong duration-enter' : 'bg-surface ring-0 duration-exit',
      )}
    >
      <span className="flex items-start justify-between gap-2">
        <span
          className={cx(
            'flex size-10 shrink-0 items-center justify-center rounded-full',
            done ? 'bg-subtle text-text' : 'border border-dashed border-line-strong text-text-secondary',
          )}
        >
          <Icon size={20} strokeWidth={1.5} aria-hidden />
        </span>
        {item.isDemo && done ? <DemoBadge /> : null}
      </span>
      <span className={cx('mt-2 text-sm font-medium', done ? 'text-text' : 'text-text-secondary')}>{meta.name}</span>
      <span className="mt-0.5 text-xs text-text-secondary text-pretty">{meta.detail}</span>
      <span className="mt-auto pt-2 text-xs text-text-secondary tnum" data-testid="footprint-achievement-state">
        {done && item.unlockedAt ? `${formatMeetDay(item.unlockedAt, now)}解锁` : '未解锁'}
      </span>
    </li>
  )
}

/** 最近碰面（取代原「碰面记录」，DATA §38 负责人细化 ①）：和谁、哪个切片、哪天；不显示地标 */
function RecentMeets({ view, now, onCompose }: { view: FootprintView; now: number; onCompose: () => void }) {
  return (
    <section aria-labelledby="footprint-recent-title" className="mt-6">
      <h2 id="footprint-recent-title" className="mb-2 px-4 text-xs text-text-secondary">
        最近碰面
      </h2>
      {view.recent.length === 0 ? (
        <div className="rounded-card bg-surface" data-testid="meet-records-empty">
          <EmptyState
            icon={MapPinCheck}
            title="还没有碰过面"
            titleClassName="break-keep"
            description="发一条信号，或在附近回应别人的；对方同意后进接头房间，你们两个都说过话，就算碰过一次面。"
            action={
              <Button variant="secondary" className="px-6" onClick={onCompose}>
                发起一个
              </Button>
            }
          />
        </div>
      ) : (
        <>
          <MeetRows items={view.recent} now={now} />
          {view.totalMeets > view.recent.length ? <RecentCapNote /> : null}
        </>
      )}
    </section>
  )
}

/** 碰面行列表：32 头像 + 名字 +「搭子」「演示」+ 切片图标与名 + 哪天；不显示地标。足迹页与钻取页共用 */
export function MeetRows({ items, now }: { items: readonly FootprintItem[]; now: number }) {
  return (
    <ul className="divide-y divide-line overflow-hidden rounded-card bg-surface" data-testid="meet-records">
      {items.map((item) => (
        <li key={item.id} className="flex min-h-11 items-center gap-3 px-4 py-3" data-testid="meet-record" data-demo={item.isDemo || undefined}>
          {item.peer ? (
            <VisitorAvatar seed={item.peer.avatarSeed} avatarUrl={item.peer.avatarUrl} size={32} />
          ) : (
            <span aria-hidden className="size-8 shrink-0 rounded-full bg-subtle" />
          )}
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 items-center gap-2">
              <p className={cx('min-w-0 truncate text-sm', item.peer ? 'font-medium' : 'text-text-secondary')}>
                {item.peer ? item.peer.name : '已不可见的用户'}
              </p>
              {item.isBuddy ? <BuddyBadge /> : null}
              {item.isDemo ? <DemoBadge /> : null}
            </div>
            <p className="flex min-w-0 items-center gap-1.5 text-xs text-text-secondary">
              <SliceIcon slice={item.slice} size={16} />
              <span className="shrink-0">{sliceMeta(item.slice).name}</span>
            </p>
          </div>
          <span className="shrink-0 text-xs text-text-secondary tnum">{formatMeetDay(item.metAt, now)}</span>
        </li>
      ))}
    </ul>
  )
}

/** 足迹只带回最近 FOOTPRINT_RECENT_MAX 次（DATA §38.1）：超出时在列表下方注明 */
export function RecentCapNote() {
  return (
    <p className="mt-2 px-4 text-xs text-text-secondary tnum" data-testid="footprint-recent-cap">
      只显示最近 {FOOTPRINT_RECENT_MAX} 次
    </p>
  )
}

function FootprintSkeleton() {
  return (
    <div role="status" aria-label="正在加载组局足迹" className="motion-safe:animate-pulse" data-testid="footprint-skeleton">
      <div className="h-[72px] rounded-card bg-surface" />
      <div className="mt-6 h-[86px] rounded-card bg-surface" />
      <div className="mt-6 grid grid-cols-2 gap-2 md:grid-cols-3">
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="h-[136px] rounded-card bg-surface" />
        ))}
      </div>
    </div>
  )
}
