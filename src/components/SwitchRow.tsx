import { clsx as cx } from 'clsx'

export interface SwitchRowProps {
  label: string
  checked: boolean
  onChange: (checked: boolean) => void
}

/** 分组列表里的一行开关：整行可点（≥44px），开为中性深色轨道，不占用强调色 */
export function SwitchRow({ label, checked, onChange }: SwitchRowProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="focus-ring-inset flex min-h-11 w-full cursor-pointer items-center gap-3 px-4 py-3 text-left"
    >
      <span className="min-w-0 flex-1 text-sm">{label}</span>
      <span
        aria-hidden
        className={cx(
          'flex h-7 w-12 shrink-0 items-center rounded-full p-0.5 transition-colors duration-micro',
          checked ? 'bg-text' : 'bg-line-strong',
        )}
      >
        <span
          className={cx(
            'size-6 rounded-full transition-transform duration-micro ease-soft',
            checked ? 'translate-x-5 bg-bg' : 'translate-x-0 bg-surface',
          )}
        />
      </span>
    </button>
  )
}
