import { useLayoutEffect, useState, type CSSProperties, type RefObject } from 'react'
import { useVirtualizer, useWindowVirtualizer, type VirtualItem } from '@tanstack/react-virtual'

/**
 * 长列表虚拟滚动门槛（DATA §40.3）：条目数不超过它时照常全量渲染（短列表不引入测高抖动），超过才只挂可视区与缓冲区。
 * 广场、互动通知、评论楼层三处共用。
 */
export const VIRTUAL_MIN_ITEMS = 40

/**
 * 列表顶边到滚动起点的距离（@tanstack/react-virtual 的 scrollMargin）：
 * - 窗口滚动：列表顶边在文档里的 y；
 * - 容器滚动（传 containerSelector：从列表往上找最近的滚动容器）：列表顶边相对滚动容器内容顶边的 y。
 * 列表上方内容（页头、筛选、提示条）高度变化时重量；只在数值变了才更新。
 */
export function useScrollMargin(
  listRef: RefObject<HTMLElement | null>,
  enabled: boolean,
  containerSelector?: string,
): number {
  const [margin, setMargin] = useState(0)
  useLayoutEffect(() => {
    const list = listRef.current
    if (!enabled || !list) return
    const scroller = containerSelector ? list.closest<HTMLElement>(containerSelector) : null
    const update = () => {
      const top = list.getBoundingClientRect().top
      const next = Math.round(
        scroller ? top - scroller.getBoundingClientRect().top + scroller.scrollTop : top + window.scrollY,
      )
      setMargin((prev) => (prev === next ? prev : next))
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(scroller ?? document.body)
    window.addEventListener('resize', update)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', update)
    }
  }, [listRef, enabled, containerSelector])
  return margin
}

export interface VirtualRows {
  /** 虚拟化是否生效（条目数超过门槛） */
  active: boolean
  /** 生效时：要挂载的条目下标（升序）；未生效时为全部 */
  indexes: number[]
  /** 生效时给列表的上下内边距，撑住已卸载的条目（不改条目本身的排版，divide-y、首末圆角照常） */
  style: CSSProperties | undefined
  /** 给每个条目根元素：ref + data-index（实测高度） */
  measure: (node: Element | null) => void
  /** 把某个下标滚进可视区（新条目、楼层定位用）；未生效时为空操作 */
  scrollToIndex: (index: number, align?: 'start' | 'center' | 'end' | 'auto') => void
  /** 已实测条目的高度快照（离开页面时存下，返回时作 initialMeasurements 传回）；未生效时为空数组 */
  snapshot: () => VirtualItem[]
}

/**
 * 单列长列表的虚拟化（DATA §40.3，互动通知、评论楼层）：条目数 > VIRTUAL_MIN_ITEMS 才生效。
 * 用「上下内边距」而不是绝对定位：挂着的条目仍是普通文档流，列表的分隔线、圆角、:first/:last 与原来一致；
 * 条目实测高度（展开回复、行内回复框都会变高）由 ResizeObserver 回报。
 * scrollerSelector 为空时跟随窗口滚动，否则跟随列表外层最近的那个滚动容器（评论右栏）。
 */
export function useVirtualRows({
  count,
  getKey,
  estimate,
  listRef,
  scrollerSelector,
  overscan = 6,
  initialMeasurements,
}: {
  count: number
  getKey: (index: number) => string
  estimate: number
  listRef: RefObject<HTMLElement | null>
  scrollerSelector?: string
  overscan?: number
  /**
   * 返回恢复用：上次离开时 snapshot() 存下的实测高度。不传时没滚过的行按 estimate 估，
   * 估高与实高不同会让虚拟器在行挂上测高后按差值挪动滚动位置，「滚回原处」就差几十像素（通知 70 条桌面端 36px）
   */
  initialMeasurements?: readonly VirtualItem[]
}): VirtualRows {
  const active = count > VIRTUAL_MIN_ITEMS
  const inContainer = Boolean(scrollerSelector)
  const margin = useScrollMargin(listRef, active, scrollerSelector)
  const common = {
    count: active ? count : 0,
    estimateSize: () => estimate,
    getItemKey: (index: number) => getKey(index),
    overscan,
    scrollMargin: margin,
    // 只在虚拟器首次建测量表时读一次；按条目 key 对上高度，列表合并了新条目也不错位
    initialMeasurementsCache: initialMeasurements ? [...initialMeasurements] : undefined,
  }
  const windowRows = useWindowVirtualizer<Element>({ ...common, enabled: active && !inContainer })
  // 不用 React Compiler；虚拟器实例的方法每次渲染现取，不做记忆化
  // eslint-disable-next-line react-hooks/incompatible-library
  const elementRows = useVirtualizer<HTMLElement, Element>({
    ...common,
    getScrollElement: () => (scrollerSelector ? (listRef.current?.closest<HTMLElement>(scrollerSelector) ?? null) : null),
    enabled: active && inContainer,
  })
  const virtualizer = inContainer ? elementRows : windowRows
  if (!active) {
    return {
      active,
      indexes: Array.from({ length: count }, (_, index) => index),
      style: undefined,
      measure: noop,
      scrollToIndex: noop,
      snapshot: () => [],
    }
  }
  const items = virtualizer.getVirtualItems()
  const first = items[0]
  const last = items[items.length - 1]
  const offset = virtualizer.options.scrollMargin
  return {
    active,
    indexes: items.map((item) => item.index),
    style: {
      paddingTop: first ? first.start - offset : 0,
      paddingBottom: last ? Math.max(0, virtualizer.getTotalSize() - (last.end - offset)) : 0,
    },
    measure: virtualizer.measureElement,
    scrollToIndex: (index, align = 'auto') => virtualizer.scrollToIndex(index, { align }),
    snapshot: () => virtualizer.takeSnapshot(),
  }
}

function noop() {}
