import { useRef, type KeyboardEvent } from 'react'
import { motion } from 'motion/react'
import { useReduceMotion } from '@/components/motionPreference'
import { clsx as cx } from 'clsx'
import { RADIUS_OPTIONS, type RadiusMeters } from '@/data'
import { formatRadiusOption } from '@/components/format'

export interface RadiusSwitchProps {
  value: RadiusMeters
  onChange: (radius: RadiusMeters) => void
  className?: string
}

/**
 * 四档半径分段控件（500m / 2km / 5km / 同城）：radiogroup 语义，方向键切换；选中态是中性底色胶囊，不占用强调色。
 * 胶囊相对容器用 x 平移定位（四段等宽），只在 value 变化时滑动；页面上方内容增减导致的位移随容器走，不单独动画。
 */
export function RadiusSwitch({ value, onChange, className }: RadiusSwitchProps) {
  const reduceMotion = useReduceMotion()
  const refs = useRef(new Map<RadiusMeters, HTMLButtonElement>())
  const spring = reduceMotion
    ? { duration: 0 }
    : { type: 'spring' as const, duration: 0.3, bounce: 0 }

  const index = Math.max(0, RADIUS_OPTIONS.indexOf(value))

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    let next = -1
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = Math.min(index + 1, RADIUS_OPTIONS.length - 1)
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = Math.max(index - 1, 0)
    const target = RADIUS_OPTIONS[next]
    if (target === undefined) return
    event.preventDefault()
    onChange(target)
    refs.current.get(target)?.focus()
  }

  return (
    <div
      role="radiogroup"
      aria-label="搜索半径"
      onKeyDown={handleKeyDown}
      className={cx('relative flex h-11 rounded-card bg-subtle px-0.5', className)}
    >
      <motion.span
        aria-hidden
        initial={false}
        animate={{ x: `${index * 100}%` }}
        transition={spring}
        style={{ width: `calc((100% - 4px) / ${RADIUS_OPTIONS.length})` }}
        className="absolute top-0.5 bottom-0.5 left-0.5 rounded-[10px] border border-line-strong bg-surface"
      />
      {RADIUS_OPTIONS.map((radius) => {
        const active = radius === value
        return (
          <button
            key={radius}
            ref={(node) => {
              if (node) refs.current.set(radius, node)
              else refs.current.delete(radius)
            }}
            type="button"
            role="radio"
            aria-checked={active}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(radius)}
            className={cx(
              // 按钮本身 44px 高（命中区达标），选中胶囊上下各内缩 2px，外观与 40px 胶囊一致
              'relative h-11 min-w-0 flex-1 cursor-pointer rounded-[10px] px-1 text-xs whitespace-nowrap tnum',
              'transition-colors duration-micro focus-ring',
              active ? 'font-medium text-text' : 'text-text-secondary',
            )}
          >
            <span className="relative">{formatRadiusOption(radius)}</span>
          </button>
        )
      })}
    </div>
  )
}
