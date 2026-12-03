import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { clsx as cx } from 'clsx'
import { SliceIcon } from '@/components/SliceIcon'
import { SLICES, sliceTabId, type SliceKey } from '@/components/slices'

export interface SliceBarProps {
  value: SliceKey
  onChange: (key: SliceKey) => void
  /** 受控面板的 id，用于 aria-controls */
  panelId?: string
  className?: string
}

/** 指示条相对 tablist 的位置：左右与按钮内边距对齐（12 / ≥1024 为 6 / ≥1280 为 12），竖向在按钮底边下 3px */
interface IndicatorBox {
  x: number
  width: number
  top: number
}

function measure(tab: HTMLButtonElement): IndicatorBox {
  const inset = Number.parseFloat(getComputedStyle(tab).paddingLeft) || 0
  return { x: tab.offsetLeft + inset, width: Math.max(0, tab.offsetWidth - inset * 2), top: tab.offsetTop + tab.offsetHeight + 3 }
}

/**
 * 切片栏：WAI-ARIA tabs。选中项下方 2px 强调色指示条在切片之间滑动（350ms ease-soft）。
 * 首屏不带 motion（DATA §40.4）：不用 layoutId，量出选中按钮在 tablist 里的位置后用 CSS transform / width 过渡；
 * 宽度断点变化、字体到位时用 ResizeObserver 重量。减弱动效下由全局规则压成瞬时。
 */
export function SliceBar({ value, onChange, panelId, className }: SliceBarProps) {
  const tabRefs = useRef(new Map<SliceKey, HTMLButtonElement>())
  const [box, setBox] = useState<IndicatorBox | null>(null)
  useLayoutEffect(() => {
    const tab = tabRefs.current.get(value)
    if (!tab) return
    const update = () =>
      setBox((prev) => {
        const next = measure(tab)
        return prev && prev.x === next.x && prev.width === next.width && prev.top === next.top ? prev : next
      })
    update()
    const observer = new ResizeObserver(update)
    observer.observe(tab)
    if (tab.parentElement) observer.observe(tab.parentElement)
    return () => observer.disconnect()
  }, [value])

  function select(key: SliceKey) {
    onChange(key)
    const tab = tabRefs.current.get(key)
    tab?.focus()
    tab?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }

  // WAI-ARIA tabs：左右方向键切换（循环），Home/End 跳首尾，自动激活
  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const index = SLICES.findIndex((s) => s.key === value)
    let next = -1
    if (event.key === 'ArrowRight') next = (index + 1) % SLICES.length
    else if (event.key === 'ArrowLeft') next = (index - 1 + SLICES.length) % SLICES.length
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = SLICES.length - 1
    const target = SLICES[next]
    if (!target) return
    event.preventDefault()
    select(target.key)
  }

  return (
    <div
      role="tablist"
      aria-label="话题"
      onKeyDown={handleKeyDown}
      className={cx(
        'relative flex gap-1 overflow-x-auto bg-glass px-2 pt-1 pb-2 backdrop-blur-xl lg:gap-0 lg:px-1 xl:gap-0.5 xl:px-1.5',
        '[-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden',
        className,
      )}
    >
      {SLICES.map((slice) => {
        const active = slice.key === value
        return (
          <button
            key={slice.key}
            ref={(node) => {
              if (node) tabRefs.current.set(slice.key, node)
              else tabRefs.current.delete(slice.key)
            }}
            id={sliceTabId(slice.key)}
            role="tab"
            type="button"
            aria-selected={active}
            aria-controls={panelId}
            tabIndex={active ? 0 : -1}
            onClick={() => select(slice.key)}
            className={cx(
              'relative flex h-11 min-w-11 shrink-0 cursor-pointer items-center gap-1.5 rounded-[8px] px-3 lg:min-w-0 lg:gap-0.5 lg:px-1 lg:text-xs xl:min-w-11 xl:gap-1 xl:px-2 xl:text-sm',
              'text-sm whitespace-nowrap transition-colors duration-micro',
              'focus-ring',
              active ? 'font-medium text-text' : 'text-text-secondary',
            )}
          >
            <SliceIcon slice={slice.key} size={18} />
            {slice.name}
          </button>
        )
      })}
      {box ? (
        <span
          aria-hidden
          data-testid="slice-indicator"
          style={{ top: box.top, width: box.width, transform: `translateX(${box.x}px)` }}
          className="pointer-events-none absolute left-0 h-[2px] rounded-full bg-accent transition-[transform,width] duration-[350ms] ease-soft"
        />
      ) : null}
    </div>
  )
}
