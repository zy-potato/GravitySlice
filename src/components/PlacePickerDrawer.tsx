import { useId, useRef, useState, type KeyboardEvent, type ReactNode, type Ref } from 'react'
import { Check, LocateFixed, Search, SearchX, X } from 'lucide-react'
import { Drawer } from 'vaul'
import { clsx as cx } from 'clsx'
import {
  CITIES,
  DEFAULT_PLACE,
  findPlace,
  placeDisplayName,
  placesInCity,
  searchPlaces,
  type Place,
  type PlaceKind,
} from '@/lib/places'
import { SHEET_POSITION, SHEET_SURFACE } from '@/components/sheet'
import { useReturnFocus } from '@/components/useReturnFocus'

export interface PlacePickerDrawerProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** 当前选中的地点 id；浏览器定位时为 null */
  currentPlaceId: string | null
  /** 当前原点所在城市，决定「按城市推荐」默认展开哪个城市 */
  currentCityId: string | null
  /** 最近使用的地点 id（已过滤失效 id，最近的在前） */
  recentPlaceIds: readonly string[]
  locating: boolean
  onPick: (place: Place) => void
  onLocate: () => void
}

const KIND_ORDER: readonly { kind: PlaceKind; label: string }[] = [
  { kind: 'district', label: '商圈' },
  { kind: 'campus', label: '高校' },
  { kind: 'landmark', label: '地标' },
]
const KIND_LABEL: Record<PlaceKind, string> = { district: '商圈', campus: '高校', landmark: '地标' }
/** 「最近使用」最多显示几项，与 gs.recentPlaces 上限一致（DATA §9.5） */
const RECENT_SHOWN_MAX = 5
const CITY_COLUMNS = 4

const rowClass =
  'focus-ring-inset flex min-h-11 w-full cursor-pointer items-center gap-3 px-4 py-3 text-left text-sm transition-[transform] duration-press ease-soft active:scale-[0.99]'

/**
 * 选位置抽屉（DATA §10、DESIGN §8）：顶部搜索；不搜索时依次是 定位｜最近使用（当前地点总在首位）｜按城市推荐。
 * 任一内置地点最多 3 步：打开抽屉 → 点城市 → 点地点（或 打开 → 输入 → 点结果）。
 * 抽屉固定高度（手机 85dvh），内容区单独滚动，搜索框不随列表滚走；键盘弹出时由 vaul 收高。
 */
export function PlacePickerDrawer({
  open,
  onOpenChange,
  currentPlaceId,
  currentCityId,
  recentPlaceIds,
  locating,
  onPick,
  onLocate,
}: PlacePickerDrawerProps) {
  const returnFocus = useReturnFocus(open)
  const locateRef = useRef<HTMLButtonElement>(null)
  // 每次打开都从干净状态开始（清空搜索、城市回到当前原点所在城市）：打开时换一个 key 让主体重挂（渲染期调整，不用 effect）
  const [session, setSession] = useState(0)
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) setSession((n) => n + 1)
  }

  function handleOpenAutoFocus(event: Event) {
    // 触屏上不自动聚焦搜索框，免得一打开就弹出键盘挡住列表；改把焦点放在第一行。桌面直接聚焦搜索框
    if (window.matchMedia('(pointer: coarse)').matches) {
      event.preventDefault()
      locateRef.current?.focus({ preventScroll: true })
    }
  }

  return (
    <Drawer.Root open={open} onOpenChange={onOpenChange} shouldScaleBackground={false} autoFocus>
      <Drawer.Portal>
        <Drawer.Overlay className="fixed inset-0 z-40 bg-overlay" />
        <Drawer.Content
          onOpenAutoFocus={handleOpenAutoFocus}
          onCloseAutoFocus={returnFocus}
          // 进出场动画由 vaul 提供，时长在 index.css 按 DESIGN §6 改写（280ms / 220ms）；实底、对齐中栏见 sheet.ts
          className={cx(SHEET_POSITION, SHEET_SURFACE, 'h-[85dvh] md:h-[min(85dvh,720px)]')}
        >
          <div aria-hidden className="mx-auto mt-2 h-1 w-9 shrink-0 rounded-full bg-line-strong" />

          <header className="shrink-0 px-4 pt-4 pb-3">
            <Drawer.Title className="text-base font-semibold">看哪里的信号</Drawer.Title>
            <Drawer.Description className="mt-1 text-xs text-text-secondary">
              位置只用来找附近的信号，会先模糊到约 200 米，不会显示给任何人。
            </Drawer.Description>
          </header>

          <PlacePickerBody
            key={session}
            currentPlaceId={currentPlaceId}
            currentCityId={currentCityId}
            recentPlaceIds={recentPlaceIds}
            locating={locating}
            onPick={onPick}
            onLocate={onLocate}
            locateRef={locateRef}
          />
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  )
}

export interface PlacePickerBodyProps {
  currentPlaceId: string | null
  currentCityId: string | null
  recentPlaceIds: readonly string[]
  locating: boolean
  onPick: (place: Place) => void
  onLocate: () => void
  /** 触屏打开时由外层把焦点放到「用我现在的位置」（不弹键盘） */
  locateRef?: Ref<HTMLButtonElement>
  /** 「用我现在的位置」是否为当前选中（缺省：没有选中内置地点且不在定位中） */
  locateSelected?: boolean
}

/**
 * 选位置的主体（搜索框 + 定位｜最近使用｜按城市推荐）：选位置抽屉与发起抽屉的「发出位置」共用。
 * 每次挂载都从干净状态开始（抽屉关闭后内容会卸载），城市默认展开当前原点所在城市。
 * 外层负责给出固定高度的 flex 列容器；搜索框不随列表滚动。
 */
export function PlacePickerBody({
  currentPlaceId,
  currentCityId,
  recentPlaceIds,
  locating,
  onPick,
  onLocate,
  locateRef,
  locateSelected = !locating && currentPlaceId === null,
}: PlacePickerBodyProps) {
  const [query, setQuery] = useState('')
  const [cityId, setCityId] = useState(currentCityId ?? DEFAULT_PLACE.cityId)

  const trimmed = query.trim()
  const results = trimmed ? searchPlaces(trimmed) : []
  // 当前选中的内置地点总排在「最近使用」第一位（只用于展示，不写 gs.recentPlaces）：首访没有记录时也能一眼看到现在看的是哪里
  const recentIds =
    currentPlaceId !== null && !recentPlaceIds.includes(currentPlaceId)
      ? [currentPlaceId, ...recentPlaceIds].slice(0, RECENT_SHOWN_MAX)
      : recentPlaceIds

  return (
    <>
          <SearchField
            value={query}
            onChange={setQuery}
            onSubmit={() => {
              const first = results[0]
              if (first) onPick(first)
            }}
          />

          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pt-2 pb-[max(24px,env(safe-area-inset-bottom))]">
            {trimmed ? (
              <SearchResults
                query={trimmed}
                results={results}
                currentPlaceId={currentPlaceId}
                onPick={onPick}
              />
            ) : (
              <div className="flex flex-col gap-6">
                <Block title="定位">
                  <div className="overflow-hidden rounded-card bg-surface">
                    <button
                      ref={locateRef}
                      type="button"
                      aria-current={locateSelected ? 'true' : undefined}
                      className={rowClass}
                      onClick={onLocate}
                      disabled={locating}
                    >
                      <LocateFixed size={18} strokeWidth={1.5} className="shrink-0 text-text-secondary" aria-hidden />
                      <span className="flex-1">用我现在的位置</span>
                      {locating ? <span className="text-xs text-text-secondary">定位中…</span> : null}
                      {locateSelected ? <SelectedMark /> : null}
                    </button>
                  </div>
                </Block>

                {recentIds.length > 0 ? (
                  <Block title="最近使用">
                    <PlaceList
                      places={recentIds.map(findPlace).filter((p): p is Place => p !== undefined)}
                      currentPlaceId={currentPlaceId}
                      onPick={onPick}
                      fullName
                    />
                  </Block>
                ) : null}

                <Block title="按城市推荐">
                  <CityPicker value={cityId} onChange={setCityId} />
                  <CityPlaces cityId={cityId} currentPlaceId={currentPlaceId} onPick={onPick} />
                </Block>
              </div>
            )}
          </div>
    </>
  )
}

function SelectedMark() {
  return <Check size={18} strokeWidth={1.5} className="shrink-0 text-text" aria-hidden />
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  const id = useId()
  return (
    <section aria-labelledby={id}>
      <h3 id={id} className="mb-2 px-4 text-xs text-text-secondary">
        {title}
      </h3>
      {children}
    </section>
  )
}

function SearchField({
  value,
  onChange,
  onSubmit,
}: {
  value: string
  onChange: (value: string) => void
  onSubmit: () => void
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  return (
    <form
      role="search"
      className="shrink-0 px-4 pb-3"
      onSubmit={(event) => {
        event.preventDefault()
        onSubmit()
      }}
    >
      <div className="relative">
        <Search
          size={18}
          strokeWidth={1.5}
          aria-hidden
          className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-text-secondary"
        />
        <input
          ref={inputRef}
          type="search"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          aria-label="搜索地点"
          placeholder="搜商圈、高校、地标或城市"
          enterKeyHint="search"
          autoComplete="off"
          spellCheck={false}
          className={cx(
            'focus-ring h-11 w-full rounded-card bg-subtle pr-11 pl-10 text-base outline-none',
            'placeholder:text-text-secondary [&::-webkit-search-cancel-button]:hidden',
          )}
        />
        {value ? (
          <button
            type="button"
            aria-label="清空搜索"
            onClick={() => {
              onChange('')
              inputRef.current?.focus()
            }}
            className="focus-ring absolute top-0 right-0 flex size-11 cursor-pointer items-center justify-center rounded-card text-text-secondary"
          >
            <X size={18} strokeWidth={1.5} aria-hidden />
          </button>
        ) : null}
      </div>
    </form>
  )
}

function SearchResults({
  query,
  results,
  currentPlaceId,
  onPick,
}: {
  query: string
  results: Place[]
  currentPlaceId: string | null
  onPick: (place: Place) => void
}) {
  return (
    <section aria-label="搜索结果">
      {/* 没结果时这一行只给读屏播报，画面上由下面的空状态卡片说明，不重复两遍 */}
      <p
        aria-live="polite"
        className={cx('mb-2 px-4 text-xs text-text-secondary tnum', results.length === 0 && 'sr-only')}
      >
        {results.length > 0 ? `找到 ${results.length} 个地点` : `没找到「${query}」`}
      </p>
      {results.length > 0 ? (
        <PlaceList places={results} currentPlaceId={currentPlaceId} onPick={onPick} fullName showKind />
      ) : (
        <div className="flex flex-col items-center rounded-card bg-surface px-6 py-8 text-center">
          <SearchX size={20} strokeWidth={1.5} aria-hidden className="text-text-secondary" />
          <p className="mt-3 text-sm font-medium">内置地点里没有这个</p>
          <p className="mt-1 text-xs text-text-secondary text-pretty">
            试试商圈、高校或城市名，比如「五道口」「天河」「成都」。
          </p>
        </div>
      )}
    </section>
  )
}

function PlaceList({
  places,
  currentPlaceId,
  onPick,
  fullName = false,
  showKind = false,
}: {
  places: readonly Place[]
  currentPlaceId: string | null
  onPick: (place: Place) => void
  /** 跨城市的列表（最近使用、搜索结果）显示「城市 · 地点」；城市分组里只显示短名 */
  fullName?: boolean
  showKind?: boolean
}) {
  return (
    <ul className="divide-y divide-line overflow-hidden rounded-card bg-surface">
      {places.map((place) => {
        const selected = place.id === currentPlaceId
        return (
          <li key={place.id}>
            <button
              type="button"
              aria-current={selected ? 'true' : undefined}
              className={rowClass}
              onClick={() => onPick(place)}
            >
              <span className="min-w-0 flex-1">{fullName ? placeDisplayName(place) : place.name}</span>
              {showKind ? <span className="shrink-0 text-xs text-text-secondary">{KIND_LABEL[place.kind]}</span> : null}
              {selected ? <SelectedMark /> : null}
            </button>
          </li>
        )
      })}
    </ul>
  )
}

/**
 * 8 个城市排成 4 列网格（中性分段样式，选中 = 实底 + 描边 + 500 字重，不用强调色）。
 * 单选语义同 RadiusSwitch：radiogroup，只有选中项可 Tab 到；左右走一格、上下走一行，Home/End 跳首尾，选中即切换。
 */
function CityPicker({ value, onChange }: { value: string; onChange: (cityId: string) => void }) {
  const refs = useRef(new Map<string, HTMLButtonElement>())
  const index = Math.max(0, CITIES.findIndex((city) => city.id === value))

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const last = CITIES.length - 1
    const steps: Record<string, number> = {
      ArrowRight: 1,
      ArrowLeft: -1,
      ArrowDown: CITY_COLUMNS,
      ArrowUp: -CITY_COLUMNS,
      Home: -last,
      End: last,
    }
    const step = steps[event.key]
    if (step === undefined) return
    const next = CITIES[Math.min(Math.max(index + step, 0), last)]
    if (!next) return
    event.preventDefault()
    onChange(next.id)
    refs.current.get(next.id)?.focus()
  }

  return (
    <div
      role="radiogroup"
      aria-label="城市"
      onKeyDown={handleKeyDown}
      className="grid grid-cols-4 gap-1 rounded-card bg-subtle p-0.5"
    >
      {CITIES.map((city) => {
        const active = city.id === value
        return (
          <button
            key={city.id}
            ref={(node) => {
              if (node) refs.current.set(city.id, node)
              else refs.current.delete(city.id)
            }}
            type="button"
            role="radio"
            aria-checked={active}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(city.id)}
            className={cx(
              'focus-ring h-11 cursor-pointer rounded-[10px] border text-sm',
              'transition-[transform,background-color,color] duration-press ease-soft active:scale-[0.97]',
              active
                ? 'border-line-strong bg-surface font-medium text-text'
                : 'border-transparent text-text-secondary',
            )}
          >
            {city.name}
          </button>
        )
      })}
    </div>
  )
}

function CityPlaces({
  cityId,
  currentPlaceId,
  onPick,
}: {
  cityId: string
  currentPlaceId: string | null
  onPick: (place: Place) => void
}) {
  const places = placesInCity(cityId)
  return (
    <div className="mt-4 flex flex-col gap-4">
      {KIND_ORDER.map(({ kind, label }) => {
        const group = places.filter((place) => place.kind === kind)
        if (group.length === 0) return null
        return (
          <div key={kind}>
            <h4 className="mb-2 px-4 text-xs text-text-secondary">{label}</h4>
            <PlaceList places={group} currentPlaceId={currentPlaceId} onPick={onPick} />
          </div>
        )
      })}
    </div>
  )
}
