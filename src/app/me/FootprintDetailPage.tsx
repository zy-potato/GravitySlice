import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { CalendarDays, ChevronRight, CloudOff, MapPinCheck, X } from 'lucide-react'
import { clsx as cx } from 'clsx'
import { FOOTPRINT_RECENT_MAX, SLICES, type FootprintView, type SliceKey } from '@/data'
import { BuddySections } from '@/app/me/BuddySections'
import { MeetRows, RecentCapNote } from '@/app/me/FootprintPage'
import { useFootprint } from '@/app/me/useFootprint'
import { useShell } from '@/app/shell/ShellContext'
import { BackHeader } from '@/components/BackHeader'
import { Button } from '@/components/Button'
import { EmptyState } from '@/components/EmptyState'
import { SliceIcon } from '@/components/SliceIcon'
import { sliceMeta } from '@/components/slices'
import { useNow } from '@/components/useNow'

export type FootprintDetailView = 'month' | 'all' | 'slices' | 'buddies'

const TITLE: Record<FootprintDetailView, string> = {
  month: '本月组局',
  all: '全部组局',
  slices: '碰面过的切片',
  buddies: '我的搭子',
}

const UTC8_MS = 8 * 60 * 60 * 1000

function isSliceKey(value: string): value is SliceKey {
  return SLICES.some((item) => item.key === value)
}

/** 自然月按 UTC+8 算（与 getMyFootprint 的 monthMeets 同口径，DATA §38.1） */
function monthKeyUtc8(ms: number): string {
  return new Date(ms + UTC8_MS).toISOString().slice(0, 7)
}

const press = 'transition-[transform,background-color] duration-press ease-soft active:scale-[0.99]'

/**
 * 组局足迹的四个钻取页（DATA §39.3）：本月碰面、全部碰面（`?slice=` 只看一个切片）、六个切片各自次数、搭子。
 * 数据都取 getMyFootprint（recent 最多 50 条），不新增接口；超出时页尾注明「只显示最近 50 次」。
 * 搭子页整体搬自原「我的」搭子区块（BuddySections）。
 */
export function FootprintDetailPage({ view }: { view: FootprintDetailView }) {
  const navigate = useNavigate()
  const fromApp = (useLocation().state as { fromApp?: boolean } | null)?.fromApp === true
  const [params] = useSearchParams()
  const sliceParam = params.get('slice')
  const slice: SliceKey | null = view === 'all' && sliceParam && isSliceKey(sliceParam) ? sliceParam : null
  const title = slice ? `${TITLE.all} · ${sliceMeta(slice).name}` : TITLE[view]

  return (
    <div data-testid={`footprint-${view}-page`}>
      <BackHeader
        title={title}
        backLabel="返回组局足迹"
        backTestId="footprint-detail-back"
        onBack={() => (fromApp ? navigate(-1) : navigate('/me/footprint'))}
      />
      <div className="px-4 pt-3 pb-8">
        {view === 'buddies' ? (
          <>
            <p className="mb-4 text-xs text-text-secondary text-pretty">
              在接头房间里碰过面、两个人都点了「下次还约」，就成了搭子。只有你自己看得到这份名单。
            </p>
            <BuddySections />
          </>
        ) : (
          <MeetDetail view={view} slice={slice} />
        )}
      </div>
    </div>
  )
}

function MeetDetail({ view, slice }: { view: Exclude<FootprintDetailView, 'buddies'>; slice: SliceKey | null }) {
  const { state, reload } = useFootprint()
  const now = useNow()

  if (state.status === 'loading') return <DetailSkeleton rows={view === 'slices' ? 6 : 3} />
  if (state.status === 'error') {
    return (
      <div className="rounded-card bg-surface" data-testid="footprint-error">
        <EmptyState
          icon={CloudOff}
          title="足迹没加载出来"
          description={state.reason}
          action={
            <Button variant="secondary" className="px-6" onClick={reload}>
              重试
            </Button>
          }
        />
      </div>
    )
  }
  if (view === 'slices') return <SliceCounts view={state.view} />
  if (view === 'month') return <MonthMeets view={state.view} now={now} />
  return <AllMeets view={state.view} now={now} slice={slice} />
}

function MonthMeets({ view, now }: { view: FootprintView; now: number }) {
  const current = monthKeyUtc8(now)
  const items = view.recent.filter((item) => monthKeyUtc8(Date.parse(item.metAt)) === current)
  return (
    <>
      <p className="mb-4 text-xs text-text-secondary text-pretty tnum">
        这个月碰面 {view.monthMeets} 次（按北京时间的自然月算）。
      </p>
      {items.length === 0 ? (
        <NoMeets icon={CalendarDays} title="这个月还没有碰过面" />
      ) : (
        <>
          <MeetRows items={items} now={now} />
          {view.monthMeets > items.length ? <RecentCapNote /> : null}
        </>
      )}
    </>
  )
}

function AllMeets({ view, now, slice }: { view: FootprintView; now: number; slice: SliceKey | null }) {
  const items = slice ? view.recent.filter((item) => item.slice === slice) : view.recent
  const capped = view.totalMeets > view.recent.length
  return (
    <>
      {slice ? (
        <div className="mb-4 flex items-center justify-between gap-3">
          <p className="flex min-w-0 items-center gap-1.5 text-xs text-text-secondary">
            <SliceIcon slice={slice} size={16} />
            <span className="min-w-0 truncate">只看「{sliceMeta(slice).name}」</span>
          </p>
          <Link
            to="/me/footprint/all"
            replace
            state={{ fromApp: true }}
            data-testid="footprint-all-clear-slice"
            className={cx(
              'focus-ring -my-2 inline-flex min-h-11 shrink-0 items-center gap-1 rounded-card px-2 text-xs text-text-secondary hover:text-text',
              press,
            )}
          >
            <X size={14} strokeWidth={1.5} aria-hidden />
            看全部
          </Link>
        </div>
      ) : (
        <p className="mb-4 text-xs text-text-secondary text-pretty tnum">一共碰面 {view.totalMeets} 次，新的在前。</p>
      )}
      {items.length === 0 ? (
        <NoMeets
          icon={MapPinCheck}
          title={slice ? `还没在「${sliceMeta(slice).name}」碰过面` : '还没有碰过面'}
        />
      ) : (
        <>
          <MeetRows items={items} now={now} />
          {capped ? <RecentCapNote /> : null}
        </>
      )}
    </>
  )
}

/** 六个切片各自的次数：碰过的整行可点，进「全部组局」只看这个切片；没碰过的行置灰不可点 */
function SliceCounts({ view }: { view: FootprintView }) {
  const counts = new Map<SliceKey, number>()
  for (const item of view.recent) counts.set(item.slice, (counts.get(item.slice) ?? 0) + 1)
  const lit = new Set(view.slices)
  const capped = view.totalMeets > view.recent.length

  return (
    <>
      <p className="mb-4 text-xs text-text-secondary text-pretty tnum">
        {view.slices.length === 0
          ? '还没在任何切片里碰过面，碰过之后点那个切片就能看每一次。'
          : `已在 ${view.slices.length} / ${SLICES.length} 个切片里碰过面。点一个切片，看在那里碰过的每一次。`}
      </p>
      <ul className="divide-y divide-line overflow-hidden rounded-card bg-surface" data-testid="footprint-slice-counts">
        {SLICES.map(({ key }) => {
          const count = counts.get(key) ?? 0
          const met = lit.has(key) || count > 0
          const name = sliceMeta(key).name
          return (
            <li key={key} data-testid="footprint-slice-count" data-slice={key} data-lit={met || undefined}>
              {met ? (
                <Link
                  to={`/me/footprint/all?slice=${encodeURIComponent(key)}`}
                  state={{ fromApp: true }}
                  className={cx('focus-ring-inset flex min-h-12 w-full items-center gap-3 px-4 py-3 text-sm hover:bg-subtle', press)}
                >
                  <SliceIcon slice={key} size={20} />
                  <span className="min-w-0 flex-1">{name}</span>
                  <span className="shrink-0 text-xs text-text-secondary tnum">{count} 次</span>
                  <ChevronRight size={18} strokeWidth={1.5} className="shrink-0 text-text-secondary" aria-hidden />
                </Link>
              ) : (
                <div className="flex min-h-12 items-center gap-3 px-4 py-3 text-sm text-text-secondary">
                  <span className="text-text-secondary [&_svg]:text-current!">
                    <SliceIcon slice={key} size={20} />
                  </span>
                  <span className="min-w-0 flex-1">{name}</span>
                  <span className="shrink-0 text-xs">还没碰过</span>
                </div>
              )}
            </li>
          )
        })}
      </ul>
      {capped ? (
        <p className="mt-2 px-4 text-xs text-text-secondary tnum" data-testid="footprint-recent-cap">
          次数按最近 {FOOTPRINT_RECENT_MAX} 次统计
        </p>
      ) : null}
    </>
  )
}

function NoMeets({ icon, title }: { icon: typeof MapPinCheck; title: string }) {
  const { openCompose } = useShell()
  return (
    <div className="rounded-card bg-surface" data-testid="footprint-detail-empty">
      <EmptyState
        icon={icon}
        title={title}
        titleClassName="break-keep"
        description="发一条信号，或在附近回应别人的；对方同意后进接头房间，你们两个都说过话，就算碰过一次面。"
        action={
          <Button variant="secondary" className="px-6" onClick={openCompose}>
            发起一个
          </Button>
        }
      />
    </div>
  )
}

function DetailSkeleton({ rows }: { rows: number }) {
  return (
    <div role="status" aria-label="正在加载组局足迹" data-testid="footprint-skeleton">
      <div className="mb-4 h-5 w-48 motion-safe:animate-pulse rounded-full bg-surface" />
      <div className="divide-y divide-line overflow-hidden rounded-card bg-surface">
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className="flex motion-safe:animate-pulse items-center gap-3 px-4 py-3">
            <span className="size-8 shrink-0 rounded-full bg-subtle" />
            <span className="flex flex-1 flex-col gap-2">
              <span className="h-3.5 w-24 rounded-full bg-subtle" />
              <span className="h-3 w-32 rounded-full bg-subtle" />
            </span>
          </div>
        ))}
      </div>
    </div>
  )
}
