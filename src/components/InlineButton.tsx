import type { ComponentProps } from 'react'
import { Link } from 'react-router-dom'
import { clsx as cx } from 'clsx'

type InlineVariant = 'primary' | 'secondary'

export interface InlineButtonProps extends ComponentProps<'button'> {
  /** primary：强调色（同意、去接头）；secondary：subtle 填充（想加入、再举手、婉拒、快捷短语） */
  variant?: InlineVariant
  /** 请求中：保持可聚焦（不用 disabled，焦点不会掉到 body），视觉置灰，点击由调用方挡住 */
  busy?: boolean
}

/** 胶囊外观：视觉 32 高，命中区用伪元素上下各扩 6px 到 44px（DESIGN §4）；按压 scale(0.97) */
function inlineClass(variant: InlineVariant, className: string | undefined): string {
  return cx(
    'relative inline-flex h-8 min-w-11 shrink-0 cursor-pointer items-center justify-center rounded-full px-4',
    'text-sm font-medium whitespace-nowrap select-none',
    "after:absolute after:inset-x-0 after:-inset-y-1.5 after:content-['']",
    'transition-[transform,opacity] duration-press ease-soft active:scale-[0.97]',
    'aria-disabled:cursor-default aria-disabled:opacity-40 aria-disabled:active:scale-100',
    'focus-ring',
    variant === 'primary' ? 'bg-accent text-on-accent' : 'bg-subtle text-text',
    className,
  )
}

/**
 * 列表行里的胶囊按钮（DESIGN §8 InlineButton）：放进信号行 / 想加入的人一行不把行撑高。
 */
export function InlineButton({ variant = 'secondary', busy, className, type = 'button', ...rest }: InlineButtonProps) {
  return (
    <button
      type={type}
      aria-disabled={busy || undefined}
      aria-busy={busy || undefined}
      className={inlineClass(variant, className)}
      {...rest}
    />
  )
}

export interface InlineLinkProps extends ComponentProps<typeof Link> {
  variant?: InlineVariant
}

/** 同一外观的站内链接（「去接头」是去另一页，语义上是链接不是按钮） */
export function InlineLink({ variant = 'secondary', className, ...rest }: InlineLinkProps) {
  return <Link className={inlineClass(variant, className)} {...rest} />
}
