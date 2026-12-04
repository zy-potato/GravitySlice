import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { Check, Hash } from 'lucide-react'
import { Drawer } from 'vaul'
import { SheetRoot } from '@/components/SheetRoot'
import { clsx as cx } from 'clsx'
import { toast } from 'sonner'
import {
  DataError,
  data,
  normalizeSliceId,
  type AccountView,
  type SliceIdCheckResult,
} from '@/data'
import { Button } from '@/components/Button'
import { SHEET_POSITION, SHEET_SURFACE } from '@/components/sheet'
import { useReturnFocus } from '@/components/useReturnFocus'

const CANDIDATE_SLICE_IDS = ['GS88888888', 'XL00000001', 'GS12345678', 'XL52013140'] as const

export interface AdminSliceIdSheetProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  visitorId: string
  account: AccountView | null
  pendingReservedSliceId: string | null
  onAssigned: (account: AccountView) => void
  onUseForUpgrade: (sliceId: string) => void
}

export function AdminSliceIdSheet({
  open,
  onOpenChange,
  visitorId,
  account,
  pendingReservedSliceId,
  onAssigned,
  onUseForUpgrade,
}: AdminSliceIdSheetProps) {
  const returnFocus = useReturnFocus(open)
  const inputId = useId()
  const errorId = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  const seqRef = useRef(0)

  const isRegistered = Boolean(account?.isRegistered)
  const currentSliceId = account?.sliceId ?? null

  const [rawInput, setRawInput] = useState('')
  const [checkState, setCheckState] = useState<{ query: string; result: SliceIdCheckResult } | null>(null)
  const [applying, setApplying] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const [wasOpen, setWasOpen] = useState(false)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setRawInput(pendingReservedSliceId ?? CANDIDATE_SLICE_IDS[0])
      setApplying(false)
      setError(null)
    }
  }

  useEffect(() => {
    if (open) toast.dismiss()
  }, [open])

  const normalized = normalizeSliceId(rawInput)

  useEffect(() => {
    if (!open || !normalized) return
    const ticket = seqRef.current + 1
    seqRef.current = ticket
    let alive = true
    void data.checkSliceIdAvailability(normalized).then(
      (result) => {
        if (alive && seqRef.current === ticket) {
          setCheckState({ query: normalized, result })
        }
      },
      () => undefined,
    )
    return () => {
      alive = false
    }
  }, [open, normalized])

  const check = normalized && checkState?.query === normalized ? checkState.result : null
  const isCurrentMine = Boolean(currentSliceId && check?.normalized === currentSliceId)
  const canApply = Boolean(check?.valid && check.available && !isCurrentMine)

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (applying || !normalized) return
    setError(null)

    const resolved = check ?? (await data.checkSliceIdAvailability(normalized))
    if (resolved !== check) {
      setCheckState({ query: normalized, result: resolved })
    }
    const resolvedIsCurrentMine = Boolean(currentSliceId && resolved.normalized === currentSliceId)

    if (!resolved.valid) {
      setError('引力号格式无效，需为 XL 或 GS 加 8 位数字')
      inputRef.current?.focus()
      return
    }
    if (resolvedIsCurrentMine) {
      setError('当前账号正在使用此引力号')
      inputRef.current?.focus()
      return
    }
    if (!resolved.available) {
      setError('已被其他账号占用，请换一个')
      inputRef.current?.focus()
      return
    }

    if (!isRegistered) {
      onUseForUpgrade(resolved.normalized)
      return
    }

    setApplying(true)
    try {
      const updated = await data.adminAssignSliceId({
        targetVisitorId: visitorId,
        sliceId: resolved.normalized,
      })
      onAssigned(updated)
      toast.success(`已分配专属引力号：${updated.sliceId}`, { id: 'admin-slice-assigned' })
      onOpenChange(false)
    } catch (err) {
      setError(err instanceof DataError ? err.reason : '分配未成功，请稍后重试')
      inputRef.current?.focus()
    } finally {
      setApplying(false)
    }
  }

  return (
    <SheetRoot open={open} onOpenChange={onOpenChange} shouldScaleBackground={false} autoFocus>
      <Drawer.Portal>
        <Drawer.Overlay className="fixed inset-0 z-40 bg-overlay" />
        <Drawer.Content
          onCloseAutoFocus={returnFocus}
          data-testid="admin-slice-id-sheet"
          className={cx(SHEET_POSITION, SHEET_SURFACE)}
        >
          <div aria-hidden className="mx-auto mt-2 h-1 w-9 shrink-0 rounded-full bg-line-strong" />
          <header className="shrink-0 px-4 pt-3 pb-3">
            <Drawer.Title asChild>
              <h2 className="text-base font-semibold outline-none">预留靓号分配（管理员）</h2>
            </Drawer.Title>
            <Drawer.Description className="mt-1 text-xs text-text-secondary text-pretty">
              普通随机发放已屏蔽豹子、顺子、极小号与纪念号等 7 类预留池，可在此检测并指定分配。
            </Drawer.Description>
          </header>

          <form
            onSubmit={(event) => void handleSubmit(event)}
            className="flex min-h-0 flex-1 flex-col"
            noValidate
          >
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-1">
              <div>
                <label htmlFor={inputId} className="mb-1.5 block px-1 text-xs text-text-secondary">
                  输入待检测或分配的引力号（XL / GS + 8 位数字）
                </label>
                <input
                  ref={inputRef}
                  id={inputId}
                  data-testid="admin-slice-id-input"
                  type="text"
                  autoComplete="off"
                  spellCheck={false}
                  autoCapitalize="characters"
                  maxLength={12}
                  placeholder="例如 GS88888888"
                  value={rawInput}
                  onChange={(event) => {
                    setRawInput(event.target.value.toUpperCase())
                    if (error) setError(null)
                  }}
                  aria-invalid={error ? true : undefined}
                  aria-describedby={error ? errorId : undefined}
                  className={cx(
                    'focus-ring h-11 w-full rounded-card bg-subtle px-3 text-base font-medium uppercase outline-none transition-[box-shadow] duration-micro tnum',
                    error && 'shadow-[inset_0_0_0_1.5px_var(--danger)] focus-visible:ring-danger!',
                  )}
                />
                {error ? (
                  <p id={errorId} role="alert" className="mt-1.5 px-1 text-xs text-danger text-pretty">
                    {error}
                  </p>
                ) : null}
              </div>

              <div>
                <p className="mb-2 px-1 text-xs text-text-secondary">典型预留靓号候选</p>
                <div className="flex flex-wrap gap-2">
                  {CANDIDATE_SLICE_IDS.map((candidate) => {
                    const selected = normalized === candidate
                    return (
                      <button
                        key={candidate}
                        type="button"
                        data-testid={`admin-candidate-${candidate}`}
                        aria-pressed={selected}
                        onClick={() => {
                          setRawInput(candidate)
                          if (error) setError(null)
                        }}
                        className={cx(
                          'focus-ring inline-flex h-11 cursor-pointer items-center gap-1.5 rounded-full px-3.5 text-xs tnum transition-[background-color,border-color,transform] duration-press ease-soft active:scale-[0.97]',
                          selected
                            ? 'border border-line-strong bg-surface font-semibold text-text'
                            : 'border border-transparent bg-subtle font-medium text-text-secondary hover:text-text',
                        )}
                      >
                        {selected ? <Check size={14} strokeWidth={2} aria-hidden /> : null}
                        {candidate}
                      </button>
                    )
                  })}
                </div>
              </div>

              {normalized ? (
                <div
                  data-testid="admin-slice-id-status"
                  role="status"
                  className="space-y-2 rounded-card bg-surface px-4 py-3 text-sm"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-base font-semibold tnum">{check?.normalized ?? normalized}</span>
                    {check ? (
                      check.reserved && check.reservedLabel ? (
                        <span
                          data-testid="admin-slice-id-category"
                          className="inline-flex items-center gap-1 rounded-full border border-line-strong bg-subtle px-2.5 py-0.5 text-xs font-medium text-text"
                        >
                          <Hash size={14} strokeWidth={1.5} aria-hidden />
                          {check.reservedLabel}
                        </span>
                      ) : check.valid ? (
                        <span
                          data-testid="admin-slice-id-category"
                          className="inline-flex items-center rounded-full bg-subtle px-2.5 py-0.5 text-xs text-text-secondary"
                        >
                          普通号段
                        </span>
                      ) : null
                    ) : null}
                  </div>
                  {check ? (
                    <div className="space-y-1 text-xs">
                      <p className={check.valid ? 'text-text-secondary' : 'text-danger'}>
                        格式校验：{check.valid ? '有效（XL/GS + 8 位数字）' : '格式不合法，须为 XL 或 GS 加 8 位数字'}
                      </p>
                      {check.valid ? (
                        <p
                          className={
                            isCurrentMine
                              ? 'text-text-secondary'
                              : check.available
                                ? 'font-medium text-text'
                                : 'text-danger'
                          }
                        >
                          占用状态：
                          {isCurrentMine
                            ? '当前账号正在使用此引力号'
                            : !check.available
                              ? '已被其他账号占用'
                              : check.reserved
                                ? '预留池可用（管理员可分配）'
                                : '普通号段可用'}
                        </p>
                      ) : null}
                    </div>
                  ) : (
                    <p className="text-xs text-text-secondary">正在检测…</p>
                  )}
                </div>
              ) : null}
            </div>

            <div className="mt-3 flex shrink-0 items-center justify-between gap-3 border-t border-line px-4 pt-3 pb-[calc(12px+env(safe-area-inset-bottom)+var(--site-badge-reserve))]">
              <Button type="button" variant="text" disabled={applying} onClick={() => onOpenChange(false)}>
                关闭
              </Button>
              <Button
                type="submit"
                variant="primary"
                data-testid="admin-slice-id-apply"
                aria-disabled={!canApply || applying || undefined}
                disabled={applying}
                className="px-5"
              >
                {applying
                  ? '正在分配…'
                  : isRegistered
                    ? '立即分配给当前账号'
                    : '升级时使用此靓号'}
              </Button>
            </div>
          </form>
        </Drawer.Content>
      </Drawer.Portal>
    </SheetRoot>
  )
}
