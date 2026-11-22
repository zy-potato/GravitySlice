import type { ComponentProps } from 'react'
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

/** React 19：ref 是普通 prop，随 rest 透传到 <button> */
export interface ButtonProps extends ComponentProps<'button'> {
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
        'aria-disabled:cursor-default aria-disabled:opacity-40 aria-disabled:active:scale-100',
        'aria-busy:cursor-default aria-busy:active:scale-100',
        'focus-ring',
        variantClass[variant],
        className,
      )}
      {...rest}
    />
  )
}
