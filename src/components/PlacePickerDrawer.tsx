import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode, type Ref } from 'react'
import { Check, CloudOff, Loader, LocateFixed, Search, SearchX, X } from 'lucide-react'
import { Drawer } from 'vaul'
import { SheetRoot } from '@/components/SheetRoot'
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
import { DataError, PLACE_QUERY_MAX, type PlaceHit } from '@/data'
import { Button } from '@/components/Button'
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
  /** 「用我现在的位置」是否带对勾（原点来自浏览器定位）；缺省按 currentPlaceId 为 null 推断 */
  locateSelected?: boolean
  onPick: (place: Place) => void
  onLocate: () => void
  /** 搜索更多地点（仅 site 模式且已有访客身份时传入，DATA §19.3）；不传则界面与 local 模式一致 */
  searchMore?: (query: string) => Promise<PlaceHit[]>
  onPickHit?: (hit: PlaceHit) => void
  /** 原点是搜索到的地点时的名字：在「最近使用」首位只展示、带对勾，不写存储 */
  currentSearchedLabel?: string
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
  locateSelected,
  onPick,
  onLocate,
  searchMore,
  onPickHit,
  currentSearchedLabel,
}: PlacePickerDrawerProps) {
  const returnFocus = useReturnFocus(open)
  const locateRef = useRef<HTMLButtonElement>(null)
  // 每次打开都从干净状态开始（清空搜索、城市回到当前原点所在城市）：打开时换一个 key 让主体重挂（渲染期调整，不用 effect）
  const [session, setSession] = useState(0)
  const [wasOpen, setWasOpen] = useState(false)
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
    <SheetRoot open={open} onOpenChange={onOpenChange} shouldScaleBackground={false} autoFocus>
      <Drawer.Portal>
        <Drawer.Overlay className="fixed inset-0 z-40 bg-overlay" />
        <Drawer.Content
          onOpenAutoFocus={handleOpenAutoFocus}
          onCloseAutoFocus={returnFocus}
          // 进出场动画由 vaul 提供，时长在 index.css 按 DESIGN §6 改写（280ms / 220ms）；实底、对齐中栏见 sheet.ts
          className={cx(SHEET_POSITION, SHEET_SURFACE, 'kb-sheet-inset-max h-[85dvh] md:h-[min(85dvh,720px)]')}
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
            locateSelected={locateSelected}
            onPick={onPick}
            onLocate={onLocate}
            locateRef={locateRef}
            searchMore={searchMore}
            onPickHit={onPickHit}
            currentSearchedLabel={currentSearchedLabel}
          />
        </Drawer.Content>
      </Drawer.Portal>
    </SheetRoot>
  )
}

export interface PlacePickerBodyProps {
  currentPlaceId: string | null
  currentCityId: string | null
  recentPlaceIds: readonly string[]
  locating?: boolean
  onPick: (place: Place) => void
  /** 不传则没有「定位」一组（发帖地点只要名字，用不上定位，DATA §29.5） */
  onLocate?: () => void
  /** 触屏打开时由外层把焦点放到「用我现在的位置」（不弹键盘） */
  locateRef?: Ref<HTMLButtonElement>
  /** 「用我现在的位置」是否为当前选中（缺省：没有选中内置地点且不在定位中） */
  locateSelected?: boolean
  /**
   * 搜索更多地点（DATA §19.3）：仅 site 模式且已有访客身份时由外层传入，与 onPickHit 成对出现。
   * 不传时界面与 local 模式完全一致（回车选第一条内置结果，没有「搜索更多地点」）。
   */
  searchMore?: (query: string) => Promise<PlaceHit[]>
  onPickHit?: (hit: PlaceHit) => void
  /**
   * 当前原点（或发出位置）是搜索到的地点时的名字：在「最近使用」首位放一行只展示、带对勾的地点，
   * 与内置地点「临时排在首位」同一规则；不写 gs.recentPlaces，不算搜索历史
   */
  currentSearchedLabel?: string
}

/** 失败提示需要记住的字段：重试进行中（loading.retryOf）原样保留，避免不可重试错误闪现按钮或反复翻转 role=alert（B-2） */
interface SearchFailureMeta {
  reason: string
  retryable: boolean
  focused: boolean
  attempt: number
}

/**
 * 「搜索更多地点」最近一次请求的状态；query 是发出那次请求时的搜索词，改了搜索词就不再展示它。
 * loading.retryOf：从失败态再次搜索或点「重试」时沿用上次失败元信息，提示条在请求期间不消失、不翻转图标与播报属性。
 */
type Remote =
  | { status: 'idle' }
  | { status: 'loading'; query: string; retryOf?: SearchFailureMeta }
  | { status: 'done'; query: string; hits: PlaceHit[] }
  | ({ status: 'error'; query: string } & SearchFailureMeta)

const SEARCH_FAILED = '搜索暂时用不了，先从下面的地点里选'
const SEARCH_EMPTY = '没找到这个地点，换个说法试试'

function isCoarsePointer() {
  return window.matchMedia('(pointer: coarse)').matches
}

/**
 * 选位置的主体（搜索框 + 定位｜最近使用｜按城市推荐）：选位置抽屉与发起抽屉的「发出位置」共用。
 * 每次挂载都从干净状态开始（抽屉关闭后内容会卸载），城市默认展开当前原点所在城市。
 * 外层负责给出固定高度的 flex 列容器；搜索框不随列表滚动。
 * site 模式（传了 searchMore）：内置结果照常边输边筛，下方多一行「搜索更多地点」，点它或回车才发一次请求。
 * 发帖抽屉的「搜索更多地点」视图也用它（DATA §29.5）：不传 onLocate，没有「定位」一组。
 */
export function PlacePickerBody({
  currentPlaceId,
  currentCityId,
  recentPlaceIds,
  locating = false,
  onPick,
  onLocate,
  locateRef,
  locateSelected = !locating && currentPlaceId === null,
  searchMore,
  onPickHit,
  currentSearchedLabel,
}: PlacePickerBodyProps) {
  const [query, setQuery] = useState('')
  const [cityId, setCityId] = useState(currentCityId ?? DEFAULT_PLACE.cityId)
  const [remote, setRemote] = useState<Remote>({ status: 'idle' })
  /** 每发一次搜索加一；回来的结果不是最新一次的就丢掉（新搜索发出后丢弃旧请求的结果，卸载时同样作废） */
  const requestRef = useRef(0)
  /** 每次搜索失败递增：桌面回车连续遇到相同失败原因时奇偶交替附带零宽空格，确保 role=alert 重新播报（M3-6） */
  const failAttemptRef = useRef(0)
  /** 结果回来后：follow = 把焦点交给结果标题 / 失败提示（点的那一行会被结果替换；触屏回车后收起了键盘）；否则只滚入可见区 */
  const revealRef = useRef<{ follow: boolean } | null>(null)
  const moreTitleRef = useRef<HTMLHeadingElement>(null)
  const noticeRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const requests = requestRef
    return () => {
      requests.current += 1
    }
  }, [])

  const trimmed = query.trim()
  const results = trimmed ? searchPlaces(trimmed) : []
  const canSearchMore = searchMore !== undefined && onPickHit !== undefined
  const current = remote.status !== 'idle' && remote.query === trimmed ? remote : null
  /** 超过上限：不发请求，在「搜索更多地点」那一行里直接说明（不用点一次才知道） */
  const tooLong = [...trimmed].length > PLACE_QUERY_MAX
  const remoteEmpty = current?.status === 'done' && current.hits.length === 0
  /** 失败提示（重试期间仍显示，保留上次的 retryable / focused / attempt，可重试时按钮转「正在重试…」） */
  const failure =
    current?.status === 'error'
      ? {
          reason: current.reason,
          retryable: current.retryable,
          retrying: false,
          focused: current.focused,
          attempt: current.attempt,
        }
      : current?.status === 'loading' && current.retryOf !== undefined
        ? { ...current.retryOf, retrying: true }
        : null

  useEffect(() => {
    const reveal = revealRef.current
    if (!reveal || current?.status === 'loading') return
    revealRef.current = null
    const target = current?.status === 'error' ? noticeRef.current : moreTitleRef.current
    if (!target) return
    if (reveal.follow) target.focus()
    else target.scrollIntoView({ block: 'nearest' })
  })

  async function runSearch(follow: boolean) {
    if (!searchMore || !trimmed || tooLong) return
    // 同一个词正在搜或已经有结果：不重复请求
    if (current && current.status !== 'error') return
    const q = trimmed
    const id = ++requestRef.current
    setRemote({
      status: 'loading',
      query: q,
      retryOf:
        current?.status === 'error'
          ? {
              reason: current.reason,
              retryable: current.retryable,
              focused: current.focused,
              attempt: current.attempt,
            }
          : undefined,
    })
    let next: Remote
    try {
      next = { status: 'done', query: q, hits: await searchMore(q) }
    } catch (error) {
      // 文案以数据层为准（站点不可用时为「搜索暂时用不了，先从下面的地点里选」）；搜索词不合法时重试也没用
      const reason = error instanceof DataError ? error.reason : SEARCH_FAILED
      const retryable = !(error instanceof DataError && error.code === 'invalid_input')
      // focused：失败提示会接到焦点，由聚焦念出，不再用 role=alert 重复播报
      next = { status: 'error', query: q, reason, retryable, focused: follow, attempt: ++failAttemptRef.current }
    }
    if (id !== requestRef.current) return
    revealRef.current = { follow }
    setRemote(next)
  }

  function handleSubmit() {
    if (!canSearchMore) {
      const first = results[0]
      if (first) onPick(first)
      return
    }
    // 触屏上回车（键盘上的「搜索」）先收起键盘，让结果露出来；结果回来后焦点交给结果标题
    const touch = isCoarsePointer()
    if (touch && document.activeElement instanceof HTMLElement) document.activeElement.blur()
    void runSearch(touch)
  }

  // 当前选中的内置地点总排在「最近使用」第一位（只用于展示，不写 gs.recentPlaces）：首访没有记录时也能一眼看到现在看的是哪里
  const recentIds =
    currentPlaceId !== null && !recentPlaceIds.includes(currentPlaceId)
      ? [currentPlaceId, ...recentPlaceIds].slice(0, RECENT_SHOWN_MAX)
      : recentPlaceIds

  const browse = (
    <div className="flex flex-col gap-6">
      {onLocate ? (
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
      ) : null}

      {currentSearchedLabel || recentIds.length > 0 ? (
        <Block title="最近使用">
          <PlaceList
            places={recentIds.map(findPlace).filter((p): p is Place => p !== undefined)}
            currentPlaceId={currentPlaceId}
            onPick={onPick}
            fullName
            currentSearchedLabel={currentSearchedLabel}
          />
        </Block>
      ) : null}

      <Block title="按城市推荐">
        <CityPicker value={cityId} onChange={setCityId} />
        <CityPlaces cityId={cityId} currentPlaceId={currentPlaceId} onPick={onPick} />
      </Block>
    </div>
  )

  return (
    <>
      <SearchField
        value={query}
        onChange={setQuery}
        onSubmit={handleSubmit}
        placeholder={canSearchMore ? '搜地点、地址或城市' : '搜商圈、高校、地标或城市'}
      />

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pt-2 pb-[max(24px,env(safe-area-inset-bottom))]">
        {!trimmed ? (
          browse
        ) : !canSearchMore ? (
          <SearchResults query={trimmed} results={results} currentPlaceId={currentPlaceId} onPick={onPick} />
        ) : (
          <div className="flex flex-col gap-6">
            {failure ? (
              <SearchNotice
                ref={noticeRef}
                reason={failure.reason}
                retrying={failure.retrying}
                announce={!failure.focused}
                attempt={failure.attempt}
                onRetry={failure.retryable ? () => void runSearch(true) : undefined}
              />
            ) : null}
            {/* 内置结果照常边输边筛；没有内置结果时不放空状态卡片，下一步就是「搜索更多地点」 */}
            <SearchResults
              query={trimmed}
              results={results}
              currentPlaceId={currentPlaceId}
              onPick={onPick}
              emptyHint={false}
            />
            <MorePlaces
              query={trimmed}
              state={current}
              hideBody={failure !== null}
              titleRef={moreTitleRef}
              afterBuiltin={results.length > 0}
              tooLong={tooLong}
              onSearch={() => void runSearch(true)}
              onPickHit={(hit) => onPickHit?.(hit)}
            />
            {/* 搜索失败或没结果、且内置地点里也没有：把定位 / 最近使用 / 按城市推荐放出来，「从下面的地点里选」有东西可选 */}
            {(failure || remoteEmpty) && results.length === 0 ? browse : null}
          </div>
        )}
      </div>
    </>
  )
}

/** 搜索失败的一行提示（DATA §19.3：内置地点仍可选）：与定位提示条同规格，不用危险色，这是状态说明不是字段错误 */
function SearchNotice({
  ref,
  reason,
  retrying,
  announce,
  attempt,
  onRetry,
}: {
  ref: Ref<HTMLDivElement>
  reason: string
  retrying: boolean
  /** 不移交焦点时（桌面回车）由 role=alert 播报；移交焦点时由聚焦念出，免得念两遍 */
  announce: boolean
  /** 失败次数：奇偶交替附带零宽空格，避免桌面连续回车遇到相同原因时 role=alert 静默 */
  attempt: number
  /** 只有可重试的失败（站点或网络）才有；不可重试的（搜索词不合法）不用断网图标 */
  onRetry?: () => void
}) {
  const Icon = onRetry ? CloudOff : SearchX
  const displayReason = announce && attempt % 2 === 0 ? `${reason}\u200b` : reason
  return (
    <div
      ref={ref}
      tabIndex={-1}
      role={announce ? 'alert' : undefined}
      data-testid="place-search-error"
      className="flex items-center gap-1 rounded-card border border-line bg-surface py-1 pr-1 pl-4 outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
    >
      <Icon size={18} strokeWidth={1.5} className="mr-2 shrink-0 text-text-secondary" aria-hidden />
      <p className="min-w-0 flex-1 py-2 text-xs text-text-secondary text-pretty">{displayReason}</p>
      {onRetry ? (
        <Button
          variant="plain"
          className="px-3 aria-disabled:opacity-40"
          aria-disabled={retrying || undefined}
          aria-busy={retrying || undefined}
          data-testid="place-search-retry"
          onClick={retrying ? undefined : onRetry}
        >
          {retrying ? '正在重试…' : '重试'}
        </Button>
      ) : null}
    </div>
  )
}

/**
 * 「更多地点」（DATA §19.3）：搜索前是一行「搜索更多地点」，点它才发请求；请求中同一行转「正在搜索…」（同一个按钮，焦点不掉）；
 * 回来后换成结果（名称 + 省市区地址，不显示坐标）或「没找到」。读屏由 role=status 念搜索中与结果数。
 */
function MorePlaces({
  query,
  state,
  hideBody,
  titleRef,
  afterBuiltin,
  tooLong,
  onSearch,
  onPickHit,
}: {
  query: string
  state: Exclude<Remote, { status: 'idle' }> | null
  /** 失败提示显示期间只留读屏播报，结果区不出现 */
  hideBody: boolean
  titleRef: Ref<HTMLHeadingElement>
  /** 上面有内置结果：标题写「更多地点」；没有时直接说明内置地点里没有 */
  afterBuiltin: boolean
  /** 搜索词超过上限：那一行直接说明，点了也不发请求 */
  tooLong: boolean
  onSearch: () => void
  onPickHit: (hit: PlaceHit) => void
}) {
  const titleId = useId()
  const done = state?.status === 'done' ? state : null
  const loading = state?.status === 'loading'
  const status = loading
    ? '正在搜索更多地点…'
    : done
      ? done.hits.length > 0
        ? `找到 ${done.hits.length} 个地点`
        : SEARCH_EMPTY
      : ''
  // 没有内置结果时标题一直说明「内置里没有」（搜索也没结果时同样保留），有搜索结果才改成「更多地点」
  const title = afterBuiltin || (done && done.hits.length > 0) ? '更多地点' : `内置地点里没有「${query}」`
  const inert = loading || tooLong

  return (
    // 失败提示显示期间整块移出版面（只留读屏播报），不在提示与下面的地点之间多空一截
    <section
      aria-labelledby={hideBody ? undefined : titleId}
      className={hideBody ? 'sr-only' : undefined}
      data-testid="place-search-more-section"
    >
      <p role="status" className="sr-only" data-testid="place-search-status">
        {status}
      </p>
      {hideBody ? null : (
        <>
          <h3
            id={titleId}
            ref={titleRef}
            tabIndex={-1}
            className="mb-2 truncate rounded-sm px-4 text-xs text-text-secondary outline-none tnum focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            {title}
            {done && done.hits.length > 0 ? ` · ${done.hits.length} 个` : null}
          </h3>
          {done ? (
            done.hits.length > 0 ? (
              <ul className="divide-y divide-line overflow-hidden rounded-card bg-surface state-in" data-testid="place-hits">
                {done.hits.map((hit) => (
                  <li key={hit.id}>
                    <button
                      type="button"
                      data-testid="place-hit"
                      className={rowClass}
                      onClick={() => onPickHit(hit)}
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block break-words text-pretty">{hit.name}</span>
                        {hit.detail ? (
                          // 两行截断：同名连锁店靠地址后半段区分
                          <span className="mt-0.5 line-clamp-2 text-xs text-text-secondary">{hit.detail}</span>
                        ) : null}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <div
                className="flex flex-col items-center rounded-card bg-surface px-6 py-6 text-center state-in"
                data-testid="place-search-empty"
              >
                <SearchX size={20} strokeWidth={1.5} aria-hidden className="text-text-secondary" />
                <p className="mt-3 text-sm font-medium text-balance">{SEARCH_EMPTY}</p>
                {afterBuiltin ? null : (
                  <p className="mt-1 text-xs text-text-secondary text-balance">也可以从下面的地点里选</p>
                )}
              </div>
            )
          ) : (
            <div className="overflow-hidden rounded-card bg-surface">
              <button
                type="button"
                data-testid="place-search-more"
                aria-disabled={inert || undefined}
                aria-busy={loading || undefined}
                data-too-long={tooLong || undefined}
                onClick={inert ? undefined : onSearch}
                className={cx(rowClass, inert && 'cursor-default active:scale-100')}
              >
                {loading ? (
                  <Loader
                    size={18}
                    strokeWidth={1.5}
                    aria-hidden
                    className="shrink-0 animate-spin text-text-secondary [animation-duration:1.2s]"
                  />
                ) : (
                  <Search size={18} strokeWidth={1.5} aria-hidden className="shrink-0 text-text-secondary" />
                )}
                <span className={cx(tooLong ? 'min-w-0 flex-1' : 'shrink-0', inert && 'text-text-secondary')}>
                  {loading ? '正在搜索…' : tooLong ? `最多 ${PLACE_QUERY_MAX} 个字，删短一点再搜` : '搜索更多地点'}
                </span>
                {/* 没有内置结果时标题里已有搜索词，这里不再重复 */}
                {afterBuiltin && !tooLong ? (
                  <span className="min-w-0 flex-1 truncate text-right text-xs text-text-secondary">「{query}」</span>
                ) : null}
              </button>
            </div>
          )}
        </>
      )}
    </section>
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
  placeholder,
}: {
  value: string
  onChange: (value: string) => void
  onSubmit: () => void
  placeholder: string
}) {
  const inputId = useId()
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
          id={inputId}
          name="place-search"
          type="search"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          aria-label="搜索地点"
          placeholder={placeholder}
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
  emptyHint = true,
}: {
  query: string
  results: Place[]
  currentPlaceId: string | null
  onPick: (place: Place) => void
  /** 没结果时是否显示空状态卡片；site 模式下不显示（下一步是「搜索更多地点」），只给读屏播报 */
  emptyHint?: boolean
}) {
  return (
    // site 模式下没有内置结果时整块移出版面（只留读屏播报），不在「更多地点」上方空出一截间距
    <section aria-label="搜索结果" className={!emptyHint && results.length === 0 ? 'sr-only' : undefined}>
      {/* 没结果时这一行只给读屏播报，画面上由下面的空状态卡片说明，不重复两遍 */}
      <p
        aria-live="polite"
        className={cx('mb-2 px-4 text-xs text-text-secondary tnum', results.length === 0 && 'sr-only')}
      >
        {results.length > 0 ? `找到 ${results.length} 个地点` : emptyHint ? `没找到「${query}」` : `内置地点里没有「${query}」`}
      </p>
      {results.length > 0 ? (
        <PlaceList places={results} currentPlaceId={currentPlaceId} onPick={onPick} fullName showKind />
      ) : !emptyHint ? null : (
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
  currentSearchedLabel,
}: {
  places: readonly Place[]
  currentPlaceId: string | null
  onPick: (place: Place) => void
  /** 跨城市的列表（最近使用、搜索结果）显示「城市 · 地点」；城市分组里只显示短名 */
  fullName?: boolean
  showKind?: boolean
  /** 「最近使用」首位：当前原点是搜索到的地点时的名字，只展示、带对勾（已经是当前位置，没有可做的操作） */
  currentSearchedLabel?: string
}) {
  return (
    <ul className="divide-y divide-line overflow-hidden rounded-card bg-surface">
      {currentSearchedLabel ? (
        <li
          aria-current="true"
          data-testid="place-current-searched"
          className="flex min-h-11 items-center gap-3 px-4 py-3 text-sm"
        >
          <span className="min-w-0 flex-1 break-words">{currentSearchedLabel}</span>
          <SelectedMark />
          <span className="sr-only">，当前位置</span>
        </li>
      ) : null}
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
