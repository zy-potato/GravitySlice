import type { ComponentProps } from 'react'
import { clsx as cx } from 'clsx'

export interface InlineButtonProps extends ComponentProps<'button'> {
  /** primary：强调色（同意）；secondary：subtle 填充（想加入、再举手、婉拒） */
  variant?: 'primary' | 'secondary'
  /** 请求中：保持可聚焦（不用 disabled，焦点不会掉到 body），视觉置灰，点击由调用方挡住 */
  busy?: boolean
}

/**
 * 列表行里的胶囊按钮（DESIGN §8 InlineButton）：视觉 32 高、圆角全圆，放进信号行 / 想加入的人一行不把行撑高；
 * 命中区用伪元素上下各扩 6px，达到 44px（DESIGN §4）。按压 scale(0.97)。
 */
export function InlineButton({ variant = 'secondary', busy, className, type = 'button', ...rest }: InlineButtonProps) {
  return (
    <button
      type={type}
      aria-disabled={busy || undefined}
      aria-busy={busy || undefined}
      className={cx(
        'relative inline-flex h-8 min-w-11 shrink-0 cursor-pointer items-center justify-center rounded-full px-4',
        'text-sm font-medium whitespace-nowrap select-none',
        "after:absolute after:inset-x-0 after:-inset-y-1.5 after:content-['']",
        'transition-[transform,opacity] duration-press ease-soft active:scale-[0.97]',
        'aria-disabled:cursor-default aria-disabled:opacity-40 aria-disabled:active:scale-100',
        'focus-ring',
        variant === 'primary' ? 'bg-accent text-on-accent' : 'bg-subtle text-text',
        className,
      )}
      {...rest}
    />
  )
}
