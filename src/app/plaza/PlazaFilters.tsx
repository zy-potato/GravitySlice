import { useId, useRef, type KeyboardEvent, type ReactNode } from 'react'
import { ChevronDown, MapPin } from 'lucide-react'
import { clsx as cx } from 'clsx'
import { POST_CATEGORIES, type PlazaFeedTab, type PostCategory, type SliceKey } from '@/data'
import { CITIES, findCity } from '@/lib/places'
import type { PlazaFilters as Filters, PostSort } from '@/app/plaza/plazaSession'
import { categoryLabel } from '@/app/plaza/categories'
import { SliceIcon } from '@/components/SliceIcon'
import { SLICES } from '@/components/slices'

/** 四列一级频道（契约 v1.3-4 §2.1）：发现 / 关注 / 同城 / 引力精选；同城 Key 沿用 local */
const FEED_TABS: readonly SegmentOption<PlazaFeedTab>[] = [
  { value: 'discover', label: '发现', testId: 'plaza-tab-discover' },
  { value: 'following', label: '关注', testId: 'plaza-tab-following' },
  { value: 'local', label: '同城', testId: 'plaza-tab-local' },
  { value: 'featured', label: '引力精选', testId: 'plaza-tab-featured' },
]

const SORTS: readonly SegmentOption<PostSort>[] = [
  { value: 'latest', label: '最新' },
  { value: 'hot', label: '最热' },
]

/**
 * 广场筛选（DATA §20.5、§33.3；契约 v1.3-4 §1–§2）：顶部四频道 +「同城」下城市与最新/最热 + 内容分区胶囊。
 * 分区胶囊替代原来的六个信号切片筛选（广场与信号解耦）。全部中性色，不占强调色；换任何一项都由调用方重新取列表。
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
      <CategoryChips value={value.category} onChange={(category) => onChange({ category })} wrap />
    </div>
  )
}

/** 广场视图切换：发现 / 关注 / 同城 / 引力精选，WAI-ARIA tablist + 中性滑块胶囊 */
function FeedTabBar({
  value,
  panelId,
  onChange,
}: {
  value: PlazaFeedTab
  panelId: string
  onChange: (tab: PlazaFeedTab) => void
}) {
  return (
    <SegmentedTabs
      options={FEED_TABS}
      value={value}
      panelId={panelId}
      label="广场视图"
      testId="plaza-feed-tabs"
      onChange={onChange}
    />
  )
}

export interface SegmentOption<T extends string> {
  value: T
  label: string
  /** 同时作为按钮 id（tablist 的 aria-labelledby 用它）与 data-testid */
  testId?: string
}

/**
 * 分段切换（tablist）：subtle 底 + surface 滑块 + 1px line-strong，弹簧 0.3s 无回弹，减弱动效下瞬移。
 * ←/→ 循环切换并自动选中，Home/End 跳首尾。广场三流切换与搜索页「综合 / 帖子 / 用户」共用。
 */
export function SegmentedTabs<T extends string>({
  options,
  value,
  panelId,
  label,
  testId,
  onChange,
}: {
  options: readonly SegmentOption<T>[]
  value: T
  panelId: string
  label: string
  testId?: string
  onChange: (value: T) => void
}) {
  const refs = useRef(new Map<T, HTMLButtonElement>())
  const index = Math.max(0, options.findIndex((option) => option.value === value))

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const last = options.length - 1
    let next = -1
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = index === last ? 0 : index + 1
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = index === 0 ? last : index - 1
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = last
    const target = options[next]
    if (!target) return
    event.preventDefault()
    onChange(target.value)
    refs.current.get(target.value)?.focus()
  }

  return (
    <div
      role="tablist"
      aria-label={label}
      data-testid={testId}
      onKeyDown={handleKeyDown}
      className="relative flex h-11 w-full rounded-card bg-subtle px-0.5"
    >
      <span
        aria-hidden
        style={{ width: `calc((100% - 4px) / ${options.length})`, transform: `translateX(${index * 100}%)` }}
        className="absolute top-0.5 bottom-0.5 left-0.5 rounded-[10px] border border-line-strong bg-surface transition-transform duration-300 ease-soft"
      />
      {options.map((option) => {
        const active = option.value === value
        return (
          <button
            key={option.value}
            ref={(node) => {
              if (node) refs.current.set(option.value, node)
              else refs.current.delete(option.value)
            }}
            id={option.testId}
            type="button"
            role="tab"
            aria-selected={active}
            aria-controls={panelId}
            tabIndex={active ? 0 : -1}
            data-testid={option.testId}
            onClick={() => onChange(option.value)}
            className={cx(
              'focus-ring relative h-11 min-w-0 flex-1 cursor-pointer rounded-[10px] text-sm transition-colors duration-micro',
              active ? 'font-medium text-text' : 'text-text-secondary hover:text-text',
            )}
          >
            <span className="relative">{option.label}</span>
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
        className="absolute inset-0 size-full cursor-pointer appearance-none text-base opacity-0 outline-none"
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
  return <SegmentedRadio options={SORTS} value={value} label="排序" testId="plaza-sort" onChange={onChange} />
}

/**
 * 两段单选（radiogroup）：外观同 SegmentedTabs，宽 128（w-32），←/→ 到头停住。
 * 广场「最新 / 最热」与搜索页帖子栏「相关 / 最新」共用。
 */
export function SegmentedRadio<T extends string>({
  options,
  value,
  label,
  testId,
  onChange,
}: {
  options: readonly SegmentOption<T>[]
  value: T
  label: string
  testId?: string
  onChange: (value: T) => void
}) {
  const refs = useRef(new Map<T, HTMLButtonElement>())
  const index = Math.max(0, options.findIndex((option) => option.value === value))

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    let next = -1
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = Math.min(index + 1, options.length - 1)
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = Math.max(index - 1, 0)
    const target = options[next]
    if (!target) return
    event.preventDefault()
    onChange(target.value)
    refs.current.get(target.value)?.focus()
  }

  return (
    <div
      role="radiogroup"
      aria-label={label}
      data-testid={testId}
      onKeyDown={handleKeyDown}
      className="relative flex h-11 w-32 shrink-0 rounded-card bg-subtle px-0.5"
    >
      <span
        aria-hidden
        style={{ width: `calc((100% - 4px) / ${options.length})`, transform: `translateX(${index * 100}%)` }}
        className="absolute top-0.5 bottom-0.5 left-0.5 rounded-[10px] border border-line-strong bg-surface transition-transform duration-300 ease-soft"
      />
      {options.map((option) => {
        const active = option.value === value
        return (
          <button
            key={option.value}
            ref={(node) => {
              if (node) refs.current.set(option.value, node)
              else refs.current.delete(option.value)
            }}
            type="button"
            role="radio"
            aria-checked={active}
            tabIndex={active ? 0 : -1}
            data-testid={option.testId}
            onClick={() => onChange(option.value)}
            className={cx(
              'focus-ring relative h-11 min-w-0 flex-1 cursor-pointer rounded-[10px] text-sm transition-colors duration-micro',
              active ? 'font-medium text-text' : 'text-text-secondary',
            )}
          >
            <span className="relative">{option.label}</span>
          </button>
        )
      })}
    </div>
  )
}

const SLICE_OPTIONS: readonly (SliceKey | null)[] = [null, ...SLICES.map((slice) => slice.key)]

/**
 * 话题胶囊（radiogroup）：「全部」+ 信号切片。发帖抽屉的「信号切片」与旧调用方仍在用；
 * 广场筛选已改用 CategoryChips。键盘与外观见 ChipRadioGroup。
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
  return (
    <ChipRadioGroup
      options={SLICE_OPTIONS}
      value={value}
      onChange={onChange}
      label={label}
      testId={testId}
      wrap={wrap}
      dataAttr="data-slice"
      render={(option) => (
        <>
          {withIcons && option ? <SliceIcon slice={option} size={16} /> : null}
          {option ? (SLICES.find((slice) => slice.key === option)?.name ?? option) : allLabel}
        </>
      )}
    />
  )
}

const CATEGORY_OPTIONS: readonly (PostCategory | null)[] = [null, ...POST_CATEGORIES.map((item) => item.key)]
const CATEGORY_ONLY: readonly PostCategory[] = POST_CATEGORIES.map((item) => item.key)

/**
 * 内容分区胶囊（契约 v1.3-4 §1.1）：广场筛选为「全部」+ 6 个分区；发帖 / 编辑抽屉 `withAll={false}` 只列 6 个分区。
 * 每个按钮带 data-category（「全部」为 all），供 E2E 定位。
 */
export function CategoryChips({
  value,
  onChange,
  withAll = true,
  label = '内容分区',
  wrap = false,
  testId = 'plaza-categories',
}: {
  value: PostCategory | null
  onChange: (category: PostCategory | null) => void
  withAll?: boolean
  label?: string
  wrap?: boolean
  testId?: string
}) {
  return (
    <ChipRadioGroup
      options={withAll ? CATEGORY_OPTIONS : CATEGORY_ONLY}
      value={value}
      onChange={onChange}
      label={label}
      testId={testId}
      wrap={wrap}
      // 筛选行（「全部」+ 6 个分区）在 ≥768 排成等宽格：600 宽一行放下，464 宽 4 + 3 两行，不再剩一个孤零零换到第二行
      grid={wrap && withAll}
      dataAttr="data-category"
      render={(option) => (option ? categoryLabel(option) : '全部')}
    />
  )
}

/**
 * 胶囊单选组（radiogroup，←/→ 循环切换并自动选中，Home/End 跳首尾）。
 * 选中 = surface 底 + `--line-strong` 描边 + 500 字重（同发起抽屉的短语胶囊），不用强调色。
 * 手机一行横向滚动并贴到屏幕边缘；放得下的宽度不滚。没有任何一项选中时（如发帖抽屉还没选分区）第一项可聚焦。
 */
function ChipRadioGroup<T extends string>({
  options,
  value,
  onChange,
  label,
  testId,
  wrap,
  grid = false,
  dataAttr,
  render,
}: {
  options: readonly (T | null)[]
  value: T | null
  onChange: (value: T | null) => void
  label: string
  testId: string
  wrap: boolean
  /** ≥768 等宽格（中栏 568 宽 7 列、1024–1279 的 432 宽 4 列）；手机仍横滑 */
  grid?: boolean
  dataAttr: 'data-slice' | 'data-category'
  render: (option: T | null) => ReactNode
}) {
  const refs = useRef(new Map<string, HTMLButtonElement>())
  const selected = options.indexOf(value)
  const index = Math.max(0, selected)

  function select(next: number) {
    const target = options[next]
    if (target === undefined) return
    onChange(target)
    const node = refs.current.get(target ?? 'all')
    node?.focus()
    node?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const last = options.length - 1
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
        grid
          ? 'md:mx-0 md:grid md:grid-cols-7 md:gap-1.5 md:overflow-visible md:px-0 lg:grid-cols-4 lg:gap-2 xl:grid-cols-7 xl:gap-1.5'
          : wrap && 'md:mx-0 md:flex-wrap md:overflow-visible md:px-0',
      )}
    >
      {options.map((option, i) => {
        const key = option ?? 'all'
        return (
          <Chip
            key={key}
            buttonRef={(node) => {
              if (node) refs.current.set(key, node)
              else refs.current.delete(key)
            }}
            active={i === selected}
            focusable={i === index}
            fill={grid}
            onClick={() => onChange(option)}
            data={{ [dataAttr]: key }}
          >
            {render(option)}
          </Chip>
        )
      })}
    </div>
  )
}

function Chip({
  active,
  focusable,
  fill = false,
  onClick,
  buttonRef,
  data,
  children,
}: {
  active: boolean
  focusable: boolean
  /** 等宽格里：撑满格宽、字居中（四字分区 62px 宽，格宽 ≥ 76） */
  fill?: boolean
  onClick: () => void
  buttonRef: (node: HTMLButtonElement | null) => void
  data: Record<string, string>
  children: ReactNode
}) {
  return (
    <button
      ref={buttonRef}
      type="button"
      role="radio"
      aria-checked={active}
      tabIndex={focusable ? 0 : -1}
      {...data}
      onClick={onClick}
      className={cx(
        'focus-ring inline-flex h-11 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-4 text-sm whitespace-nowrap',
        'transition-[transform,background-color,border-color] duration-press ease-soft active:scale-[0.97]',
        active ? 'border-line-strong bg-surface font-medium text-text' : 'border-transparent bg-subtle text-text',
        fill && 'md:min-w-0 md:justify-center md:px-1',
      )}
    >
      {children}
    </button>
  )
}
