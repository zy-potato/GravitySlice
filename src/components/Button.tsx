import type { ButtonHTMLAttributes } from 'react'
import { clsx as cx } from 'clsx'

type ButtonVariant = 'primary' | 'secondary' | 'text' | 'plain' | 'danger'

const variantClass: Record<ButtonVariant, string> = {
  primary: 'bg-accent text-on-accent',
  secondary: 'bg-subtle text-text',
  text: 'text-text-secondary bg-transparent',
  /** 无底色、主文字色：条内的主要操作 */
  plain: 'text-text bg-transparent',
  danger: 'bg-danger text-on-danger',
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant
}

export function Button({ variant = 'primary', className, type = 'button', ...rest }: ButtonProps) {
  return (
    <button
      type={type}
      className={cx(
        'inline-flex h-11 min-w-11 shrink-0 cursor-pointer items-center justify-center rounded-card px-4',
        'text-sm font-medium select-none',
        'transition-[transform,opacity] duration-press ease-soft active:scale-[0.97]',
        'disabled:pointer-events-none disabled:opacity-40',
        'focus-ring',
        variantClass[variant],
        className,
      )}
      {...rest}
    />
  )
}
