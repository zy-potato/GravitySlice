import type { KeyboardEvent } from 'react'
import { clsx as cx } from 'clsx'

/**
 * 后台区间切换（数据总览「今天 / 近 7 天 / 近 30 天」与漏斗「近 7 / 14 / 30 天」共用，design-v1.3-4c 低）：
 * 描边外框 + 选中项 subtle 底，不用强调色——强调色只留给真正的主操作。
 * radiogroup + roving tabindex：只有选中项在 Tab 序列里，←/→（↑/↓）循环切换并跟随焦点。按钮高 44。
 */
export function RangeSwitch<T extends string | number>({
  options,
  value,
  onChange,
  label = '统计区间',
  testIdPrefix,
}: {
  options: readonly { readonly key: T; readonly label: string }[]
  value: T
  onChange: (next: T) => void
  label?: string
  testIdPrefix: string
}) {
  function handleKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return
    e.preventDefault()
    const idx = options.findIndex((o) => o.key === value)
    const step = e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 1
    const nextIdx = (idx + step + options.length) % options.length
    const next = options[nextIdx]
    if (!next) return
    onChange(next.key)
    e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]')[nextIdx]?.focus()
  }

  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="inline-flex rounded-card border border-line bg-surface p-0.5"
      onKeyDown={handleKeyDown}
    >
      {options.map((opt) => {
        const selected = value === opt.key
        return (
          <button
            key={opt.key}
            type="button"
            role="radio"
            aria-checked={selected}
            tabIndex={selected ? 0 : -1}
            data-testid={`${testIdPrefix}-${opt.key}`}
            onClick={() => {
              if (!selected) onChange(opt.key)
            }}
            className={cx(
              'focus-ring min-h-11 cursor-pointer rounded-[calc(var(--radius-card)-2px)] px-3 text-xs whitespace-nowrap transition-colors duration-micro',
              selected ? 'bg-subtle font-medium text-text' : 'text-text-secondary hover:text-text',
            )}
          >
            {opt.label}
          </button>
        )
      })}
    </div>
  )
}
