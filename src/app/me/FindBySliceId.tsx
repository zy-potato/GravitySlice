import { useId, useRef, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { clsx as cx } from 'clsx'
import { Button } from '@/components/Button'

/** 引力号格式（DATA §34.7）：XL 或 GS + 8 位数字，大小写不敏感 */
const SLICE_ID_PATTERN = /^(XL|GS)\d{8}$/i

/**
 * 「我的」→ 输入引力号找人（DATA §34.7）：只做精确跳转，不做昵称搜索（V1.1-5）。
 * 去首尾空白、转大写后校验，格式不对就地提示（不跳转）；合法则去 /u/<引力号>，找不到由主页的中性空态承接。
 * 输入框里大小写原样保留（不边打边改），只在跳转时规范成大写。
 */
export function FindBySliceId() {
  const navigate = useNavigate()
  const [value, setValue] = useState('')
  const [error, setError] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const inputId = useId()
  const hintId = useId()
  const errorId = useId()

  function submit(event: FormEvent) {
    event.preventDefault()
    const handle = value.trim().toUpperCase()
    if (!handle) {
      setError('先输入一个引力号')
      inputRef.current?.focus()
      return
    }
    if (!SLICE_ID_PATTERN.test(handle)) {
      setError('引力号是 XL 或 GS 加 8 位数字，比如 GS12345678')
      inputRef.current?.focus()
      return
    }
    navigate(`/u/${handle}`)
  }

  return (
    <section aria-labelledby="me-find" className="mt-8">
      <h2 id="me-find" className="mb-2 px-4 text-xs text-text-secondary">
        找人
      </h2>
      <form
        role="search"
        aria-labelledby="me-find"
        noValidate
        onSubmit={submit}
        className="rounded-card bg-surface p-4"
        data-testid="me-find-slice-id"
      >
        <label htmlFor={inputId} className="block text-sm">
          输入引力号找人
        </label>
        <p id={hintId} className="mt-0.5 text-xs text-text-secondary">
          对方在「我的」里能看到自己的引力号。
        </p>
        <div className="mt-3 flex gap-2">
          <input
            ref={inputRef}
            id={inputId}
            type="text"
            inputMode="text"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            enterKeyHint="search"
            maxLength={16}
            placeholder="GS12345678"
            value={value}
            onChange={(event) => {
              setValue(event.target.value)
              if (error) setError(null)
            }}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${hintId} ${errorId}` : hintId}
            data-testid="me-find-slice-id-input"
            className={cx(
              'focus-ring h-11 min-w-0 flex-1 rounded-card bg-subtle px-3 text-base outline-none tnum placeholder:text-text-secondary',
              'transition-[box-shadow] duration-micro',
              error && 'shadow-[inset_0_0_0_1.5px_var(--danger)] focus-visible:ring-line-strong!',
            )}
          />
          <Button type="submit" variant="secondary" data-testid="me-find-slice-id-submit">
            查找
          </Button>
        </div>
        {error ? (
          <p id={errorId} role="alert" className="mt-1.5 text-xs text-danger text-pretty" data-testid="me-find-slice-id-error">
            {error}
          </p>
        ) : null}
      </form>
    </section>
  )
}
