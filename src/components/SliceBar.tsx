import { motion, useReducedMotion } from 'motion/react'
import { clsx as cx } from 'clsx'
import { SLICES, type SliceKey } from '@/components/slices'

export interface SliceBarProps {
  value: SliceKey
  onChange: (key: SliceKey) => void
}

export function SliceBar({ value, onChange }: SliceBarProps) {
  const reduceMotion = useReducedMotion()
  const spring = reduceMotion
    ? { duration: 0 }
    : { type: 'spring' as const, duration: 0.4, bounce: 0.12 }

  return (
    <div
      role="tablist"
      aria-label="切片"
      className="flex gap-1 overflow-x-auto rounded-card bg-glass px-2 pt-1 pb-2 backdrop-blur-xl [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      {SLICES.map((slice) => {
        const active = slice.key === value
        return (
          <button
            key={slice.key}
            role="tab"
            type="button"
            aria-selected={active}
            onClick={() => onChange(slice.key)}
            className={cx(
              'relative flex h-11 min-w-11 shrink-0 cursor-pointer items-center gap-1.5 rounded-[8px] px-3',
              'text-sm whitespace-nowrap transition-colors duration-micro',
              'focus-ring',
              active ? 'font-medium text-text' : 'text-text-secondary',
            )}
          >
            <span
              className="size-1.5 shrink-0 rounded-full"
              style={{ backgroundColor: slice.dot }}
            />
            {slice.name}
            {active ? (
              <motion.span
                layoutId="slice-indicator"
                transition={spring}
                className="absolute inset-x-3 -bottom-[5px] h-[2px] rounded-full bg-accent"
              />
            ) : null}
          </button>
        )
      })}
    </div>
  )
}
