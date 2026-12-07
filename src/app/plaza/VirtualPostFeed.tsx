import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from 'react'
import { useWindowVirtualizer, type VirtualItem } from '@tanstack/react-virtual'
import type { PostView, SocialRelation } from '@/data'
import { PostCard, PostFeed } from '@/app/plaza/PostCard'
import { useWideLayout } from '@/app/plaza/postLayout'
import { plazaSession } from '@/app/plaza/plazaSession'
import { VIRTUAL_MIN_ITEMS, useScrollMargin } from '@/components/virtual'

/** 首屏的前几张封面不懒加载（与 PostFeed 一致） */
const EAGER_COVERS = 4
/** 缓冲：可视区上下各多挂几张（瀑布流按「行」计） */
const OVERSCAN = 6
/** 网格列间距 / 行间距（gap-3） */
const GRID_GAP = 12
/** 瀑布流列间距（gap-x-2）：左列右侧、右列左侧各让 4 */
const MASONRY_HALF_GAP = 4

const ASPECT_HEIGHT: Record<PostView['aspect'], number> = { '3:4': 4 / 3, '1:1': 1, '4:3': 3 / 4 }

/** ≥1280 与 768–1023 三列，1024–1279 两列（与 PostFeed 网格断点一致） */
const TWO_COLUMN_QUERY = '(min-width: 1024px) and (max-width: 1279.98px)'
function subscribeColumns(onChange: () => void) {
  const mq = window.matchMedia(TWO_COLUMN_QUERY)
  mq.addEventListener('change', onChange)
  return () => mq.removeEventListener('change', onChange)
}
function useGridColumns(): number {
  return useSyncExternalStore(
    subscribeColumns,
    () => (window.matchMedia(TWO_COLUMN_QUERY).matches ? 2 : 3),
    () => 3,
  )
}

/** 列表宽度：估高要用（封面高 = 列宽 × 比例） */
function useListWidth(ref: RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const update = () => setWidth((prev) => (prev === el.clientWidth ? prev : el.clientWidth))
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [ref])
  return width
}

/** 卡片估高：封面 + 标题两行以内 + 作者行 + 内边距；实测到位后以实测为准 */
function estimateCard(post: PostView, cardWidth: number, grid: boolean): number {
  const coverRatio = grid || (!post.video && post.images.length === 0) ? 4 / 3 : ASPECT_HEIGHT[post.aspect]
  const cover = cardWidth * coverRatio
  // 表情短码按一个字宽估（实测到位后以实测为准）
  const caption = (post.title ?? post.text).replace(/\[gs:[a-z]{2,10}\]/g, '口')
  const lines = grid ? 2 : caption ? Math.min(2, Math.ceil(([...caption].length * 15) / Math.max(1, cardWidth - 24))) : 0
  return Math.round(cover + 8 + lines * 22 + 8 + 20 + 12)
}

interface VirtualFeedProps {
  posts: readonly PostView[]
  freshId?: string | null
  relations?: ReadonlyMap<string, SocialRelation>
  onOpen?: (postId: string) => void
  onToggleLike?: (post: PostView) => void
  onLongPress?: (post: PostView) => void
  showViews?: boolean
  /** 列表身份（筛选 key）：从详情返回时按它取回上次的实测布局，滚动位置能落回原处 */
  layoutKey: string
  /** 是否还有下一页（code-v1.1-7 L-4）：有下一页时 aria-setsize 写 -1 */
  hasMore?: boolean
}

/** 从详情返回的那一次：滚动目标（PlazaPage 用完即清），作为首帧的初始偏移，避免先在顶部渲染一屏再跳 */
function initialOffset(): number {
  return plazaSession.returnTo?.scrollY ?? window.scrollY
}

/** 上次离开时的实测布局（同一筛选、同一视口宽度、同一布局才复用：卡片宽度只由视口决定） */
function restoredMeasurements(layoutKey: string, layout: 'masonry' | 'grid'): VirtualItem[] | undefined {
  const saved = plazaSession.feedLayout
  return saved && saved.key === layoutKey && saved.layout === layout && saved.viewport === window.innerWidth
    ? saved.items
    : undefined
}

/** 离开（卸载）时记下实测布局：回来时直接按它排，滚动位置与卡片位置都和离开前一致 */
function useSaveLayoutOnLeave(take: () => VirtualItem[], layoutKey: string, layout: 'masonry' | 'grid') {
  const latest = useRef({ take, layoutKey, layout })
  useEffect(() => {
    latest.current = { take, layoutKey, layout }
  })
  useEffect(
    () => () => {
      const { take: snapshot, layoutKey: key, layout: kind } = latest.current
      plazaSession.feedLayout = { key, layout: kind, viewport: window.innerWidth, items: snapshot() }
    },
    [],
  )
}

/**
 * 手机双列瀑布流的虚拟版（DATA §40.3）：只挂可视区与上下缓冲区的卡片，两条泳道（lanes=2）按实测高度放进当时最矮的一列。
 * 条目绝对定位，外层 ul 撑出总高；DOM 顺序 = 列表顺序（读屏与 Tab 顺序同排序），li 带 aria-setsize / aria-posinset。
 */
export function VirtualMasonryFeed({ posts, freshId, relations, onOpen, onToggleLike, onLongPress, showViews, layoutKey, hasMore }: VirtualFeedProps) {
  const listRef = useRef<HTMLUListElement>(null)
  const scrollMargin = useScrollMargin(listRef, true)
  const width = useListWidth(listRef)
  const cardWidth = Math.max(120, (width - MASONRY_HALF_GAP * 2) / 2)
  const [restore] = useState(() => restoredMeasurements(layoutKey, 'masonry'))
  const virtualizer = useWindowVirtualizer<HTMLLIElement>({
    count: posts.length,
    estimateSize: (index) => estimateCard(posts[index]!, cardWidth, false) + 8,
    getItemKey: (index) => posts[index]!.id,
    lanes: 2,
    laneAssignmentMode: 'measured',
    overscan: OVERSCAN,
    scrollMargin,
    initialOffset,
    initialMeasurementsCache: restore,
  })
  useSaveLayoutOnLeave(virtualizer.takeSnapshot, layoutKey, 'masonry')
  const items = virtualizer.getVirtualItems()
  return (
    <ul
      ref={listRef}
      data-testid="post-feed"
      data-layout="masonry"
      data-virtual="true"
      className="relative"
      style={{ height: virtualizer.getTotalSize() }}
    >
      {items.map((item) => {
        const post = posts[item.index]!
        return (
          <li
            key={item.key}
            ref={virtualizer.measureElement}
            data-index={item.index}
            aria-setsize={hasMore ? -1 : posts.length}
            aria-posinset={item.index + 1}
            className="absolute top-0 w-1/2 min-w-0"
            style={{
              left: item.lane === 0 ? 0 : '50%',
              paddingLeft: item.lane === 0 ? 0 : MASONRY_HALF_GAP,
              paddingRight: item.lane === 0 ? MASONRY_HALF_GAP : 0,
              transform: `translateY(${item.start - virtualizer.options.scrollMargin}px)`,
            }}
          >
            <div className="pb-2">
              <PostCard
                post={post}
                layout="masonry"
                fresh={post.id === freshId}
                eager={item.index < EAGER_COVERS}
                relation={relations?.get(post.author.id)}
                onOpen={onOpen}
                onToggleLike={onToggleLike}
                onLongPress={onLongPress}
                showViews={showViews}
              />
            </div>
          </li>
        )
      })}
    </ul>
  )
}

/**
 * ≥768 卡片网格的虚拟版（DATA §40.3）：按「行」虚拟化（每行 3 / 2 张），每行第一张的 li 实测行高（网格里同一行等高）。
 * 不用绝对定位：上下用 padding 撑住已卸载的行，网格本身照常排版，列宽、行间距与全量渲染完全一致。
 */
export function VirtualGridFeed({ posts, freshId, relations, onOpen, onToggleLike, onLongPress, showViews, layoutKey, hasMore }: VirtualFeedProps) {
  const listRef = useRef<HTMLUListElement>(null)
  const scrollMargin = useScrollMargin(listRef, true)
  const width = useListWidth(listRef)
  const columns = useGridColumns()
  const rows = Math.ceil(posts.length / columns)
  const cardWidth = Math.max(160, (width - GRID_GAP * (columns - 1)) / columns)
  const [restore] = useState(() => restoredMeasurements(layoutKey, 'grid'))
  const virtualizer = useWindowVirtualizer<HTMLLIElement>({
    count: rows,
    estimateSize: () => estimateCard(posts[0]!, cardWidth, true),
    getItemKey: (row) => `${columns}:${posts[row * columns]!.id}`,
    gap: GRID_GAP,
    overscan: 2,
    scrollMargin,
    initialOffset,
    initialMeasurementsCache: restore,
  })
  useSaveLayoutOnLeave(virtualizer.takeSnapshot, layoutKey, 'grid')
  const virtualRows = virtualizer.getVirtualItems()
  const first = virtualRows[0]
  const last = virtualRows[virtualRows.length - 1]
  const margin = virtualizer.options.scrollMargin
  const cells: ReactNode[] = []
  for (const row of virtualRows) {
    for (let col = 0; col < columns; col++) {
      const index = row.index * columns + col
      const post = posts[index]
      if (!post) break
      cells.push(
        <li
          key={post.id}
          ref={col === 0 ? virtualizer.measureElement : undefined}
          data-index={col === 0 ? row.index : undefined}
          aria-setsize={hasMore ? -1 : posts.length}
          aria-posinset={index + 1}
          className="min-w-0"
        >
          <PostCard
            post={post}
            layout="grid"
            fresh={post.id === freshId}
            eager={index < EAGER_COVERS}
            relation={relations?.get(post.author.id)}
            onOpen={onOpen}
            onToggleLike={onToggleLike}
            onLongPress={onLongPress}
            showViews={showViews}
          />
        </li>,
      )
    }
  }
  return (
    <ul
      ref={listRef}
      data-testid="post-feed"
      data-layout="grid"
      data-virtual="true"
      className="grid grid-cols-3 gap-3 lg:grid-cols-2 xl:grid-cols-3"
      style={{
        paddingTop: first ? first.start - margin : 0,
        paddingBottom: last ? Math.max(0, virtualizer.getTotalSize() - (last.end - margin)) : 0,
      }}
    >
      {cells}
    </ul>
  )
}

/**
 * 广场列表（DATA §40.3）：条目数 ≤ VIRTUAL_MIN_ITEMS 时就是原来的 PostFeed（全量渲染，CSS 瀑布流 / 网格）；
 * 超过才换成虚拟版。手机瀑布流、≥768 网格两种布局各一套，testid 与 data-layout 不变，多一个 data-virtual。
 */
export function PlazaFeedList(props: VirtualFeedProps) {
  const wide = useWideLayout()
  // L-5：同一筛选下跨过 40 条门槛进入虚拟态后锁定，防止删除/拉黑导致 41→40 时整列重挂丢焦点
  const [latchedKey, setLatchedKey] = useState<string | null>(null)
  if (props.posts.length > VIRTUAL_MIN_ITEMS && latchedKey !== props.layoutKey) {
    setLatchedKey(props.layoutKey)
  } else if (latchedKey !== null && latchedKey !== props.layoutKey && props.posts.length <= VIRTUAL_MIN_ITEMS) {
    setLatchedKey(null)
  }
  const useVirtual = props.posts.length > VIRTUAL_MIN_ITEMS || latchedKey === props.layoutKey
  if (!useVirtual) {
    const { layoutKey: _layoutKey, hasMore: _hasMore, ...rest } = props
    return <PostFeed {...rest} />
  }
  return wide ? <VirtualGridFeed {...props} /> : <VirtualMasonryFeed {...props} />
}
