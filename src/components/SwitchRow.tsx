import { useId, type ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import { clsx as cx } from 'clsx'

export interface SwitchRowProps {
  label: string
  checked: boolean
  onChange: (checked: boolean) => void
  /** 标题下一行 13px 次级色说明（置灰原因、开了之后的摘要）；读屏经 aria-describedby 连带念 */
  hint?: ReactNode
  /**
   * 置灰：aria-disabled（仍可聚焦，读屏能听到原因），轨道降到 40%，点了没反应；显示为关。
   * 不用 disabled：焦点不掉、Tab 走得到，置灰的原因才有人听得到
   */
  disabled?: boolean
  /** 置灰时点按的反馈（如游客点开关拉起登录引导）；不给则置灰行点了没反应 */
  onDisabledPress?: () => void
  testId?: string
  /** 左侧 18px 次级色图标：放在设置页这类每行都有图标的分组里时给，与其余行对齐（DESIGN §15.4） */
  icon?: LucideIcon
}

/** 分组列表里的一行开关：整行可点（≥44px），开为中性深色轨道，不占用强调色 */
export function SwitchRow({
  label,
  checked,
  onChange,
  hint,
  disabled = false,
  onDisabledPress,
  testId,
  icon: Icon,
}: SwitchRowProps) {
  const hintId = useId()
  const on = checked && !disabled
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-disabled={disabled || undefined}
      aria-describedby={hint ? hintId : undefined}
      data-testid={testId}
      onClick={() => {
        if (!disabled) onChange(!checked)
        else onDisabledPress?.()
      }}
      className={cx(
        'focus-ring-inset flex min-h-11 w-full items-center gap-3 px-4 py-3 text-left',
        disabled && !onDisabledPress ? 'cursor-default' : 'cursor-pointer',
      )}
    >
      {Icon ? <Icon size={18} strokeWidth={1.5} className="shrink-0 text-text-secondary" aria-hidden /> : null}
      <span className="min-w-0 flex-1">
        <span className="block text-sm">{label}</span>
        {hint ? (
          <span id={hintId} className="mt-0.5 block text-xs text-text-secondary text-pretty">
            {hint}
          </span>
        ) : null}
      </span>
      <span
        aria-hidden
        className={cx(
          'flex h-7 w-12 shrink-0 items-center rounded-full p-0.5 transition-[background-color,opacity] duration-micro',
          on ? 'bg-text' : 'bg-line-strong',
          disabled && 'opacity-40',
        )}
      >
        <span
          className={cx(
            'size-6 rounded-full transition-transform duration-micro ease-soft',
            on ? 'translate-x-5 bg-bg' : 'translate-x-0 bg-surface',
          )}
        />
      </span>
    </button>
  )
}
