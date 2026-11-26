import { useRef, type KeyboardEvent, type ReactNode } from 'react'
import { motion } from 'motion/react'
import { clsx as cx } from 'clsx'
import { useReduceMotion } from '@/components/motionPreference'

export interface SegmentedOption<T extends string> {
  value: T
  label: ReactNode
  testId?: string
}

export interface SegmentedProps<T extends string> {
  options: readonly SegmentedOption<T>[]
  value: T
  onChange: (value: T) => void
  /**
   * radio：设置里的单选（外观三段）；tab：切换下方内容（「我发起的」进行中 / 历史信号），
   * 需要给 idOf 与 panelId，按钮成为 tab、下方容器成为 tabpanel。
   */
  kind?: 'radio' | 'tab'
  /** 无可见标题时的读屏名；有可见标题时用 labelledBy */
  ariaLabel?: string
  labelledBy?: string
  idOf?: (value: T) => string
  panelId?: string
  testId?: string
  className?: string
}

/**
 * 分段控件（与 RadiusSwitch 同一外观）：subtle 轨道 + surface 胶囊，胶囊用 x 平移滑到选中段，
 * 不占用强调色。方向键切换并移焦（roving tabindex），Home / End 到首末段。44px 高命中区。
 */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  kind = 'radio',
  ariaLabel,
  labelledBy,
  idOf,
  panelId,
  testId,
  className,
}: SegmentedProps<T>) {
  const reduceMotion = useReduceMotion()
  const refs = useRef(new Map<T, HTMLButtonElement>())
  const index = Math.max(
    0,
    options.findIndex((option) => option.value === value),
  )
  const spring = reduceMotion ? { duration: 0 } : { type: 'spring' as const, duration: 0.3, bounce: 0 }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    let next = -1
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = Math.min(index + 1, options.length - 1)
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = Math.max(index - 1, 0)
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = options.length - 1
    const target = options[next]
    if (!target) return
    event.preventDefault()
    if (target.value !== value) onChange(target.value)
    refs.current.get(target.value)?.focus()
  }

  return (
    <div
      role={kind === 'tab' ? 'tablist' : 'radiogroup'}
      aria-label={ariaLabel}
      aria-labelledby={labelledBy}
      data-testid={testId}
      onKeyDown={handleKeyDown}
      className={cx('relative flex h-11 rounded-card bg-subtle px-0.5', className)}
    >
      <motion.span
        aria-hidden
        initial={false}
        animate={{ x: `${index * 100}%` }}
        transition={spring}
        style={{ width: `calc((100% - 4px) / ${options.length})` }}
        className="absolute top-0.5 bottom-0.5 left-0.5 rounded-[10px] border border-line-strong bg-surface"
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
            id={idOf?.(option.value)}
            type="button"
            role={kind === 'tab' ? 'tab' : 'radio'}
            aria-checked={kind === 'radio' ? active : undefined}
            aria-selected={kind === 'tab' ? active : undefined}
            aria-controls={kind === 'tab' ? panelId : undefined}
            tabIndex={active ? 0 : -1}
            data-testid={option.testId}
            data-active={active || undefined}
            onClick={() => {
              if (!active) onChange(option.value)
            }}
            className={cx(
              'focus-ring relative h-11 min-w-0 flex-1 cursor-pointer rounded-[10px] px-1 text-xs whitespace-nowrap tnum',
              'transition-colors duration-micro',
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
