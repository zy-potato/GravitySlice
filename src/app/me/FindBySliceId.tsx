import { useId, useRef, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { SearchX } from 'lucide-react'
import { clsx as cx } from 'clsx'
import { data, type UserSearchHit } from '@/data'
import { demoPostCityOf } from '@/app/plaza/plazaSession'
import { errorReason, prepareLocalSocialData } from '@/app/profile/profileHelpers'
import { UserHitRow } from '@/app/search/UserHitRow'
import { useShell } from '@/app/shell/ShellContext'
import { Button } from '@/components/Button'

/** 引力号格式（DATA §34.7、§36.2）：XL 或 GS + 8 位数字，大小写不敏感 */
const SLICE_ID_PATTERN = /^(XL|GS)\d{8}$/i

interface SearchResultState {
  query: string
  items: UserSearchHit[]
  nextCursor: string | null
  loadingMore: boolean
  moreError: string | null
}

/**
 * 「我的」→ 按昵称或引力号找人（DATA §34.7、§36.4）：
 * - 匹配 `^(XL|GS)\d{8}$` 时直接跳转 `/u/<大写引力号>`，不受昵称搜索隐藏限制；
 * - 否则调 `data.searchUsers` 在卡片内展示匹配列表并支持分页加载与直达个人主页。
 */
export function FindBySliceId() {
  const { visitorId, location } = useShell()
  const navigate = useNavigate()
  const demoCityId = location.origin ? demoPostCityOf(location.origin.point) : null
  const originPoint = location.origin?.point ?? null

  const [value, setValue] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [searching, setSearching] = useState(false)
  const [result, setResult] = useState<SearchResultState | null>(null)
  const seq = useRef(0)

  const inputRef = useRef<HTMLInputElement>(null)
  const inputId = useId()
  const hintId = useId()
  const errorId = useId()

  async function submit(event: FormEvent) {
    event.preventDefault()
    const trimmed = value.trim()
    if (!trimmed) {
      seq.current += 1
      setSearching(false)
      setResult(null)
      setError('先输入昵称或引力号')
      inputRef.current?.focus()
      return
    }
    if (SLICE_ID_PATTERN.test(trimmed)) {
      navigate(`/u/${trimmed.toUpperCase()}`)
      return
    }
    const ticket = ++seq.current
    setError(null)
    setSearching(true)
    try {
      await prepareLocalSocialData(visitorId, originPoint, demoCityId)
      const page = await data.searchUsers(visitorId, trimmed)
      if (ticket !== seq.current) return
      setResult({
        query: trimmed,
        items: page.items,
        nextCursor: page.nextCursor,
        loadingMore: false,
        moreError: null,
      })
    } catch (err) {
      if (ticket !== seq.current) return
      setResult(null)
      setError(errorReason(err, '搜索没成功，请稍后重试'))
      inputRef.current?.focus()
    } finally {
      if (ticket === seq.current) setSearching(false)
    }
  }

  async function loadMore() {
    if (!result || !result.nextCursor || result.loadingMore) return
    const cursor = result.nextCursor
    const query = result.query
    const ticket = seq.current
    setResult((curr) => (curr ? { ...curr, loadingMore: true, moreError: null } : curr))
    try {
      const page = await data.searchUsers(visitorId, query, { cursor })
      if (ticket !== seq.current) return
      setResult((curr) => {
        if (!curr || curr.query !== query) return curr
        const seen = new Set(curr.items.map((item) => item.user.id))
        return {
          ...curr,
          items: [...curr.items, ...page.items.filter((item) => !seen.has(item.user.id))],
          nextCursor: page.nextCursor,
          loadingMore: false,
          moreError: null,
        }
      })
    } catch (err) {
      if (ticket !== seq.current) return
      setResult((curr) =>
        curr && curr.query === query
          ? { ...curr, loadingMore: false, moreError: errorReason(err, '没加载出来，请稍后重试') }
          : curr,
      )
    }
  }

  function clearResults() {
    seq.current += 1
    setSearching(false)
    setValue('')
    setError(null)
    setResult(null)
    inputRef.current?.focus()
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
        onSubmit={(event) => void submit(event)}
        className="overflow-hidden rounded-card bg-surface"
        data-testid="me-find-slice-id"
      >
        <div className="p-4">
          <label htmlFor={inputId} className="block text-sm">
            按昵称或引力号找人
          </label>
          <p id={hintId} className="mt-0.5 text-xs text-text-secondary text-pretty">
            输入完整引力号可直达主页；输入昵称关键词可搜索公开用户。
          </p>
          <div className="mt-3 flex gap-2">
            <input
              ref={inputRef}
              id={inputId}
              type="text"
              inputMode="text"
              autoComplete="off"
              spellCheck={false}
              enterKeyHint="search"
              maxLength={24}
              placeholder="输入昵称或引力号"
              value={value}
              onChange={(event) => {
                seq.current += 1
                setSearching(false)
                setValue(event.target.value)
                if (error) setError(null)
                if (result) setResult(null)
              }}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? `${hintId} ${errorId}` : hintId}
              data-testid="me-find-slice-id-input"
              className={cx(
                'focus-ring h-11 min-w-0 flex-1 rounded-card bg-subtle px-3 text-base outline-none tnum placeholder:text-text-secondary',
                'transition-[box-shadow] duration-micro',
                error && 'shadow-[inset_0_0_0_1.5px_var(--danger)] focus-visible:ring-text-secondary!',
              )}
            />
            <Button
              type="submit"
              variant="secondary"
              aria-disabled={searching || undefined}
              aria-busy={searching || undefined}
              data-testid="me-find-slice-id-submit"
            >
              {searching ? '查找中…' : '查找'}
            </Button>
          </div>
          {error ? (
            <p
              id={errorId}
              role="alert"
              className="mt-1.5 text-xs text-danger text-pretty"
              data-testid="me-find-slice-id-error"
            >
              {error}
            </p>
          ) : null}
        </div>

        {result ? (
          <div className="border-t border-line">
            <div className="flex min-h-11 items-center justify-between gap-2 px-4 py-1.5">
              <p role="status" className="text-xs text-text-secondary tnum">
                {result.items.length === 0 ? '没有找到相关用户' : `找到 ${result.items.length} 位用户`}
              </p>
              <Button
                type="button"
                variant="text"
                data-testid="me-find-clear"
                onClick={clearResults}
                className="-mr-2 h-11 px-3 text-xs"
              >
                清空
              </Button>
            </div>

            {result.items.length === 0 ? (
              <div
                data-testid="me-find-empty"
                className="flex flex-col items-center gap-1.5 border-t border-line px-4 py-6 text-center"
              >
                <span className="flex size-10 items-center justify-center rounded-full bg-subtle text-text-secondary">
                  <SearchX size={20} strokeWidth={1.5} aria-hidden />
                </span>
                <p className="text-xs text-text-secondary text-pretty">可以核对昵称，或改用完整引力号直达</p>
              </div>
            ) : (
              <>
                <ul data-testid="me-find-results" className="divide-y divide-line border-t border-line">
                  {result.items.map((hit, idx) => (
                    <UserHitRow
                      key={hit.user.id}
                      hit={hit}
                      testId="me-find-result-row"
                      roundedBottom={idx === result.items.length - 1 && !result.nextCursor}
                    />
                  ))}
                </ul>
                {result.nextCursor ? (
                  <div className="border-t border-line p-3">
                    {result.moreError ? (
                      <p role="alert" className="mb-2 text-center text-xs text-text-secondary">
                        {result.moreError}
                      </p>
                    ) : null}
                    <Button
                      type="button"
                      variant="secondary"
                      data-testid="me-find-load-more"
                      aria-busy={result.loadingMore || undefined}
                      aria-disabled={result.loadingMore || undefined}
                      onClick={() => void loadMore()}
                      className="w-full"
                    >
                      {result.loadingMore ? '正在加载…' : result.moreError ? '重试' : '加载更多'}
                    </Button>
                  </div>
                ) : null}
              </>
            )}
          </div>
        ) : null}
      </form>
    </section>
  )
}
