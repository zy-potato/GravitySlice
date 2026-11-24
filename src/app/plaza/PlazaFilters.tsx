import { useId, useRef, type KeyboardEvent, type ReactNode } from 'react'
import { ChevronDown, MapPin } from 'lucide-react'
import { motion, useReducedMotion } from 'motion/react'
import { clsx as cx } from 'clsx'
import type { PlazaFeedTab, SliceKey } from '@/data'
import { CITIES, findCity } from '@/lib/places'
import type { PlazaFilters as Filters, PostSort } from '@/app/plaza/plazaSession'
import { SliceIcon } from '@/components/SliceIcon'
import { SLICES } from '@/components/slices'

const FEED_TABS: readonly { value: PlazaFeedTab; label: string; testId: string }[] = [
  { value: 'discover', label: '发现', testId: 'plaza-tab-discover' },
  { value: 'local', label: '同城', testId: 'plaza-tab-local' },
  { value: 'following', label: '关注', testId: 'plaza-tab-following' },
]

const SORTS: readonly { value: PostSort; label: string }[] = [
  { value: 'latest', label: '最新' },
  { value: 'hot', label: '最热' },
]

/**
 * 广场筛选（DATA §20.5、§33.3）：顶部三流切换（发现 / 同城 / 关注）+「同城」下城市与最新/最热 + 话题胶囊。
 * 全部中性色，不占强调色；换任何一项都由调用方重新取列表。
 */
export function PlazaFilters({
  value,
  onChange,
  panelId = 'plaza-feed-panel',
}: {
  value: Filters
  onChange: (next: Partial<Filters>) => void
  panelId?: string
}) {
  return (
    <div className="flex flex-col gap-3">
      <FeedTabBar value={value.tab} panelId={panelId} onChange={(tab) => onChange({ tab })} />
      {value.tab === 'local' ? (
        <div className="flex items-center justify-between gap-3">
          <CitySelect cityId={value.cityId} onChange={(cityId) => onChange({ cityId })} />
          <SortSwitch value={value.sort} onChange={(sort) => onChange({ sort })} />
        </div>
      ) : null}
      <SliceChips value={value.slice} onChange={(slice) => onChange({ slice })} />
    </div>
  )
}

/** 广场视图切换：发现 / 同城 / 关注，WAI-ARIA tablist + 中性滑块胶囊 */
function FeedTabBar({
  value,
  panelId,
  onChange,
}: {
  value: PlazaFeedTab
  panelId: string
  onChange: (tab: PlazaFeedTab) => void
}) {
  const reduceMotion = useReducedMotion()
  const refs = useRef(new Map<PlazaFeedTab, HTMLButtonElement>())
  const index = Math.max(0, FEED_TABS.findIndex((tab) => tab.value === value))

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const last = FEED_TABS.length - 1
    let next = -1
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = index === last ? 0 : index + 1
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = index === 0 ? last : index - 1
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = last
    const target = FEED_TABS[next]
    if (!target) return
    event.preventDefault()
    onChange(target.value)
    refs.current.get(target.value)?.focus()
  }

  return (
    <div
      role="tablist"
      aria-label="广场视图"
      data-testid="plaza-feed-tabs"
      onKeyDown={handleKeyDown}
      className="relative flex h-11 w-full rounded-card bg-subtle px-0.5"
    >
      <motion.span
        aria-hidden
        initial={false}
        animate={{ x: `${index * 100}%` }}
        transition={reduceMotion ? { duration: 0 } : { type: 'spring', duration: 0.3, bounce: 0 }}
        style={{ width: `calc((100% - 4px) / ${FEED_TABS.length})` }}
        className="absolute top-0.5 bottom-0.5 left-0.5 rounded-[10px] border border-line-strong bg-surface"
      />
      {FEED_TABS.map((tab) => {
        const active = tab.value === value
        return (
          <button
            key={tab.value}
            ref={(node) => {
              if (node) refs.current.set(tab.value, node)
              else refs.current.delete(tab.value)
            }}
            id={tab.testId}
            type="button"
            role="tab"
            aria-selected={active}
            aria-controls={panelId}
            tabIndex={active ? 0 : -1}
            data-testid={tab.testId}
            onClick={() => onChange(tab.value)}
            className={cx(
              'focus-ring relative h-11 min-w-0 flex-1 cursor-pointer rounded-[10px] text-sm transition-colors duration-micro',
              active ? 'font-medium text-text' : 'text-text-secondary hover:text-text',
            )}
          >
            <span className="relative">{tab.label}</span>
          </button>
        )
      })}
    </div>
  )
}

/**
 * 城市：外观是中性胶囊（18px MapPin + 城市名 + ChevronDown），上面盖一个透明的原生 select，
 * 点哪里都是它；键盘、读屏、手机系统选择器都按原生控件处理。焦点环画在胶囊上。
 */
function CitySelect({ cityId, onChange }: { cityId: string | null; onChange: (cityId: string | null) => void }) {
  const selectId = useId()
  const label = cityId ? (findCity(cityId)?.name ?? '全部城市') : '全部城市'
  return (
    <label
      className={cx(
        'relative inline-flex h-11 min-w-0 shrink items-center gap-1.5 rounded-full bg-subtle pr-3 pl-3 text-sm font-medium',
        'transition-transform duration-press ease-soft active:scale-[0.97]',
        'has-[select:focus-visible]:ring-2 has-[select:focus-visible]:ring-focus-ring has-[select:focus-visible]:ring-offset-2 has-[select:focus-visible]:ring-offset-bg',
      )}
    >
      <MapPin size={18} strokeWidth={1.5} className="shrink-0 text-text-secondary" aria-hidden />
      <span className="truncate" aria-hidden>
        {label}
      </span>
      <ChevronDown size={18} strokeWidth={1.5} className="shrink-0 text-text-secondary" aria-hidden />
      <select
        id={selectId}
        name="plaza-city"
        aria-label="城市"
        data-testid="plaza-city"
        value={cityId ?? ''}
        onChange={(event) => onChange(event.target.value || null)}
        className="absolute inset-0 size-full cursor-pointer appearance-none opacity-0 outline-none"
      >
        <option value="">全部城市</option>
        {CITIES.map((city) => (
          <option key={city.id} value={city.id}>
            {city.name}
          </option>
        ))}
      </select>
    </label>
  )
}

/** 最新 / 最热：两段控件，外观与半径切换一致（radiogroup + 方向键，选中为中性胶囊） */
function SortSwitch({ value, onChange }: { value: PostSort; onChange: (sort: PostSort) => void }) {
  const reduceMotion = useReducedMotion()
  const refs = useRef(new Map<PostSort, HTMLButtonElement>())
  const index = Math.max(0, SORTS.findIndex((sort) => sort.value === value))

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    let next = -1
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = Math.min(index + 1, SORTS.length - 1)
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = Math.max(index - 1, 0)
    const target = SORTS[next]
    if (!target) return
    event.preventDefault()
    onChange(target.value)
    refs.current.get(target.value)?.focus()
  }

  return (
    <div
      role="radiogroup"
      aria-label="排序"
      data-testid="plaza-sort"
      onKeyDown={handleKeyDown}
      className="relative flex h-11 w-32 shrink-0 rounded-card bg-subtle px-0.5"
    >
      <motion.span
        aria-hidden
        initial={false}
        animate={{ x: `${index * 100}%` }}
        transition={reduceMotion ? { duration: 0 } : { type: 'spring', duration: 0.3, bounce: 0 }}
        style={{ width: `calc((100% - 4px) / ${SORTS.length})` }}
        className="absolute top-0.5 bottom-0.5 left-0.5 rounded-[10px] border border-line-strong bg-surface"
      />
      {SORTS.map((sort) => {
        const active = sort.value === value
        return (
          <button
            key={sort.value}
            ref={(node) => {
              if (node) refs.current.set(sort.value, node)
              else refs.current.delete(sort.value)
            }}
            type="button"
            role="radio"
            aria-checked={active}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(sort.value)}
            className={cx(
              'focus-ring relative h-11 min-w-0 flex-1 cursor-pointer rounded-[10px] text-sm transition-colors duration-micro',
              active ? 'font-medium text-text' : 'text-text-secondary',
            )}
          >
            <span className="relative">{sort.label}</span>
          </button>
        )
      })}
    </div>
  )
}

const SLICE_OPTIONS: readonly (SliceKey | null)[] = [null, ...SLICES.map((slice) => slice.key)]

/**
 * 话题胶囊（radiogroup，←/→ 切换并自动选中，Home/End 跳首尾）：「全部」+ 六个切片。
 * 选中 = surface 底 + `--line-strong` 描边 + 500 字重（同发起抽屉的短语胶囊），不用强调色。
 * 手机一行横向滚动并贴到屏幕边缘；放得下的宽度不滚。
 */
export function SliceChips({
  value,
  onChange,
  allLabel = '全部',
  label = '话题',
  withIcons = false,
  wrap = false,
  testId = 'plaza-slices',
}: {
  value: SliceKey | null
  onChange: (slice: SliceKey | null) => void
  allLabel?: string
  label?: string
  /** 发帖抽屉里带 16px 切片图标；筛选行为了在 600 宽里一行放下，不带 */
  withIcons?: boolean
  /** ≥768 换行而不是横向滚动（发帖抽屉：鼠标用户不用找藏起来的横向滚动） */
  wrap?: boolean
  testId?: string
}) {
  const refs = useRef(new Map<string, HTMLButtonElement>())
  const index = Math.max(0, SLICE_OPTIONS.indexOf(value))

  function select(next: number) {
    const target = SLICE_OPTIONS[next]
    if (target === undefined) return
    onChange(target)
    const node = refs.current.get(target ?? 'all')
    node?.focus()
    node?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const last = SLICE_OPTIONS.length - 1
    const map: Record<string, number> = {
      ArrowRight: index === last ? 0 : index + 1,
      ArrowDown: index === last ? 0 : index + 1,
      ArrowLeft: index === 0 ? last : index - 1,
      ArrowUp: index === 0 ? last : index - 1,
      Home: 0,
      End: last,
    }
    const next = map[event.key]
    if (next === undefined) return
    event.preventDefault()
    select(next)
  }

  return (
    <div
      role="radiogroup"
      aria-label={label}
      data-testid={testId}
      onKeyDown={handleKeyDown}
      className={cx(
        '-mx-4 flex gap-2 overflow-x-auto px-4 py-1 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden',
        wrap && 'md:mx-0 md:flex-wrap md:overflow-visible md:px-0',
      )}
    >
      {SLICE_OPTIONS.map((option) => {
        const active = option === value
        const meta = option ? SLICES.find((slice) => slice.key === option) : null
        return (
          <Chip
            key={option ?? 'all'}
            buttonRef={(node) => {
              if (node) refs.current.set(option ?? 'all', node)
              else refs.current.delete(option ?? 'all')
            }}
            active={active}
            onClick={() => onChange(option)}
            dataSlice={option ?? 'all'}
          >
            {withIcons && option ? <SliceIcon slice={option} size={16} /> : null}
            {meta ? meta.name : allLabel}
          </Chip>
        )
      })}
    </div>
  )
}

function Chip({
  active,
  onClick,
  buttonRef,
  dataSlice,
  children,
}: {
  active: boolean
  onClick: () => void
  buttonRef: (node: HTMLButtonElement | null) => void
  dataSlice: string
  children: ReactNode
}) {
  return (
    <button
      ref={buttonRef}
      type="button"
      role="radio"
      aria-checked={active}
      tabIndex={active ? 0 : -1}
      data-slice={dataSlice}
      onClick={onClick}
      className={cx(
        'focus-ring inline-flex h-11 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-4 text-sm whitespace-nowrap',
        'transition-[transform,background-color,border-color] duration-press ease-soft active:scale-[0.97]',
        active ? 'border-line-strong bg-surface font-medium text-text' : 'border-transparent bg-subtle text-text',
      )}
    >
      {children}
    </button>
  )
}
