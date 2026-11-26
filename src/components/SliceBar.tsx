import { useRef, type KeyboardEvent } from 'react'
import { motion } from 'motion/react'
import { useReduceMotion } from '@/components/motionPreference'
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

export function SliceBar({ value, onChange, panelId, className }: SliceBarProps) {
  const reduceMotion = useReduceMotion()
  const tabRefs = useRef(new Map<SliceKey, HTMLButtonElement>())
  const spring = reduceMotion
    ? { duration: 0 }
    : { type: 'spring' as const, duration: 0.4, bounce: 0.12 }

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
        'flex gap-1 overflow-x-auto bg-glass px-2 pt-1 pb-2 backdrop-blur-xl lg:gap-0 xl:gap-1',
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
              'relative flex h-11 min-w-11 shrink-0 cursor-pointer items-center gap-1.5 rounded-[8px] px-3 lg:gap-1 lg:px-1.5 xl:gap-1.5 xl:px-3',
              'text-sm whitespace-nowrap transition-colors duration-micro',
              'focus-ring',
              active ? 'font-medium text-text' : 'text-text-secondary',
            )}
          >
            <SliceIcon slice={slice.key} size={18} />
            {slice.name}
            {active ? (
              <motion.span
                layoutId="slice-indicator"
                layoutDependency={value}
                transition={spring}
                className="absolute inset-x-3 -bottom-[5px] h-[2px] rounded-full bg-accent lg:inset-x-1.5 xl:inset-x-3"
              />
            ) : null}
          </button>
        )
      })}
    </div>
  )
}
