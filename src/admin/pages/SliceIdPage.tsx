import { useEffect, useRef, useState, type FormEvent } from 'react'
import { clsx as cx } from 'clsx'
import { Check, Hash } from 'lucide-react'
import { Button } from '@/components/Button'
import {
  AdminApiError,
  type AdminClient,
  type AdminSliceIdCheckView,
  type AdminUserDetailView,
} from '../client'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { UserPickerSearch, UserSummaryCard } from '../components/UserPicker'
import { inspectSliceId, normalizeSliceId } from '../lib'

const PRESET_CANDIDATES = ['GS88888888', 'XL00000001', 'GS12345678', 'XL52013140'] as const

export interface SliceIdPageProps {
  client: AdminClient
  onToast: (msg: string) => void
}

export function SliceIdPage({ client, onToast }: SliceIdPageProps) {
  const h1Ref = useRef<HTMLHeadingElement>(null)
  const checkSeqRef = useRef(0)

  const [lookupLoading, setLookupLoading] = useState(false)
  const [lookupError, setLookupError] = useState<string | null>(null)
  const [targetUser, setTargetUser] = useState<AdminUserDetailView | null>(null)

  const [candidateRaw, setCandidateRaw] = useState<string>(PRESET_CANDIDATES[0])
  const [serverCheck, setServerCheck] = useState<{ query: string; result: AdminSliceIdCheckView } | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [assigning, setAssigning] = useState(false)
  const [assignedSuccess, setAssignedSuccess] = useState<{
    userId: string
    oldSliceId: string | null
    newSliceId: string
  } | null>(null)

  useEffect(() => {
    h1Ref.current?.focus()
  }, [])

  const normalized = normalizeSliceId(candidateRaw)
  const localInspection = inspectSliceId(normalized)

  useEffect(() => {
    if (!localInspection.valid) return
    const seq = checkSeqRef.current + 1
    checkSeqRef.current = seq
    let alive = true
    client
      .checkSliceId(normalized)
      .then((res) => {
        if (alive && checkSeqRef.current === seq) {
          setServerCheck({ query: normalized, result: res })
        }
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [client, normalized, localInspection.valid])

  const checkResult = localInspection.valid && serverCheck?.query === normalized ? serverCheck.result : null

  async function handleSearchUser(query: string) {
    setLookupLoading(true)
    setLookupError(null)
    setFormError(null)
    setAssignedSuccess(null)
    try {
      const detail = await client.getUserDetail(query)
      setTargetUser(detail)
    } catch (err) {
      setTargetUser(null)
      if (err instanceof AdminApiError && err.status === 404) {
        setLookupError('没找到这个账号')
      } else {
        setLookupError(err instanceof Error ? err.message : '查询账号失败')
      }
    } finally {
      setLookupLoading(false)
    }
  }

  async function handlePrepareAssign(event: FormEvent) {
    event.preventDefault()
    if (!targetUser) return
    setFormError(null)

    if (!targetUser.user.isRegistered) {
      setFormError('目标账号尚未转正（访客账号不能直接指派引力号）')
      return
    }
    if (!localInspection.valid) {
      setFormError('引力号格式不对，需为 XL 或 GS 加 8 位数字')
      return
    }
    if (targetUser.user.sliceId === normalized) {
      setFormError('该账号当前已经在使用这个引力号')
      return
    }

    let latest = checkResult
    if (!latest) {
      try {
        latest = await client.checkSliceId(normalized)
        setServerCheck({ query: normalized, result: latest })
      } catch (err) {
        setFormError(err instanceof Error ? err.message : '检查引力号可用性失败')
        return
      }
    }
    if (!latest.available) {
      setFormError('这个引力号已被其他账号占用，请换一个')
      return
    }
    setConfirmOpen(true)
  }

  async function executeAssign() {
    if (!targetUser || assigning) return
    const previousSliceId = targetUser.user.sliceId
    setAssigning(true)
    setFormError(null)
    try {
      const updated = await client.assignSliceId({
        targetVisitorId: targetUser.user.id,
        sliceId: normalized,
      })
      setConfirmOpen(false)
      setAssignedSuccess({
        userId: updated.id,
        oldSliceId: previousSliceId,
        newSliceId: updated.sliceId ?? normalized,
      })
      const refreshed = await client.getUserDetail(updated.id)
      setTargetUser(refreshed)
      onToast(`已指派引力号 ${updated.sliceId ?? normalized}`)
    } catch (err) {
      setConfirmOpen(false)
      setFormError(err instanceof Error ? err.message : '指派引力号失败')
    } finally {
      setAssigning(false)
    }
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6 px-4 py-5 lg:px-6 lg:py-6">
      <header>
        <h1 ref={h1Ref} tabIndex={-1} className="text-xl font-semibold outline-none">
          靓号指派
        </h1>
        <p className="mt-1 text-xs text-text-secondary">
          为已转正的正式账号分配 7 类预留靓号池或指定引力号，变更由受控数据库会话变量放行并记入审计日志。
        </p>
      </header>

      <UserPickerSearch
        loading={lookupLoading}
        error={lookupError}
        onSearch={(q) => void handleSearchUser(q)}
      />

      {targetUser ? (
        <div className="space-y-4">
          <UserSummaryCard detail={targetUser} />

          {!targetUser.user.isRegistered ? (
            <div
              role="alert"
              data-testid="slice-id-guest-warning"
              className="rounded-card border border-line bg-surface p-4 text-sm text-danger"
            >
              该账号还是未绑定手机或邮箱的访客账号，需转正为正式账号后才能指派引力号。
            </div>
          ) : (
            <form
              onSubmit={(e) => void handlePrepareAssign(e)}
              data-testid="slice-id-assign-form"
              className="space-y-4 rounded-card border border-line bg-surface p-4"
              noValidate
            >
              <div>
                <label htmlFor="slice-id-candidate" className="mb-1.5 block text-xs text-text-secondary">
                  候选引力号（XL 或 GS + 8 位数字）
                </label>
                <input
                  id="slice-id-candidate"
                  type="text"
                  data-testid="slice-id-candidate-input"
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={12}
                  placeholder="例如 GS88888888"
                  value={candidateRaw}
                  onChange={(e) => {
                    setCandidateRaw(e.target.value.toUpperCase())
                    if (formError) setFormError(null)
                  }}
                  className="focus-ring h-11 w-full rounded-card bg-subtle px-3 text-base font-medium uppercase text-text outline-none tnum"
                />
              </div>

              <div className="flex flex-wrap gap-2">
                {PRESET_CANDIDATES.map((c) => {
                  const selected = normalized === c
                  return (
                    <button
                      key={c}
                      type="button"
                      data-testid={`slice-id-preset-${c}`}
                      aria-pressed={selected}
                      onClick={() => {
                        setCandidateRaw(c)
                        setFormError(null)
                      }}
                      className={cx(
                        'focus-ring inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-full px-3.5 text-xs tnum',
                        selected
                          ? 'border border-line-strong bg-bg font-semibold text-text'
                          : 'bg-subtle text-text-secondary hover:text-text',
                      )}
                    >
                      {selected ? <Check size={14} strokeWidth={2} aria-hidden /> : null}
                      {c}
                    </button>
                  )
                })}
              </div>

              {normalized ? (
                <div
                  data-testid="slice-id-check-status"
                  className="space-y-1 rounded-card border border-line bg-bg px-3.5 py-3 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-text tnum">{normalized}</span>
                    {localInspection.reserved && localInspection.reservedLabel ? (
                      <span className="inline-flex items-center gap-1 rounded-full border border-line-strong bg-subtle px-2.5 py-0.5 text-text">
                        <Hash size={14} strokeWidth={1.5} aria-hidden />
                        {localInspection.reservedLabel}
                      </span>
                    ) : localInspection.valid ? (
                      <span className="rounded-full bg-subtle px-2.5 py-0.5 text-text-secondary">普通号段</span>
                    ) : null}
                  </div>
                  {!localInspection.valid ? (
                    <p className="text-danger">格式无效：必须以 XL 或 GS 开头并跟 8 位数字</p>
                  ) : checkResult ? (
                    <p className={checkResult.available ? 'font-medium text-text' : 'text-danger'}>
                      {targetUser.user.sliceId === normalized
                        ? '当前目标账号已在使用该号码'
                        : checkResult.available
                          ? localInspection.reserved
                            ? '预留靓号未被占用，可指派'
                            : '普通号段未被占用，可指派'
                          : '该引力号已被其他账号占用'}
                    </p>
                  ) : (
                    <p className="text-text-secondary">正在检查占用状态…</p>
                  )}
                </div>
              ) : null}

              {formError ? (
                <p role="alert" data-testid="slice-id-form-error" className="text-xs text-danger">
                  {formError}
                </p>
              ) : null}

              <Button type="submit" variant="danger" data-testid="slice-id-assign-submit">
                指派该引力号
              </Button>
            </form>
          )}
        </div>
      ) : null}

      {assignedSuccess ? (
        <section
          role="status"
          data-testid="slice-id-success-card"
          className="space-y-1 rounded-card border border-line-strong bg-surface p-4 text-sm"
        >
          <p className="font-semibold text-text">指派完成 · 已写入审计</p>
          <p className="text-xs text-text-secondary tnum">
            原引力号：{assignedSuccess.oldSliceId ?? '无'} → 新引力号：{assignedSuccess.newSliceId}
          </p>
        </section>
      ) : null}

      <ConfirmDialog
        open={confirmOpen}
        title="确认指派新的引力号？"
        description={`将账号「${targetUser?.user.name ?? ''}」的引力号由「${targetUser?.user.sliceId ?? '无'}」变更为「${normalized}」，本次操作将记录到管理员审计日志。`}
        confirmLabel="确认指派"
        danger
        busy={assigning}
        onCancel={() => setConfirmOpen(false)}
        onConfirm={() => void executeAssign()}
      />
    </div>
  )
}
