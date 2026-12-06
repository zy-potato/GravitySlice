import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { clsx as cx } from 'clsx'
import { Button } from '@/components/Button'
import {
  AdminApiError,
  type AdminClient,
  type AdminPenaltyView,
  type AdminUserDetailView,
} from '../client'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { UserPickerSearch, UserSummaryCard } from '../components/UserPicker'
import {
  defaultLevelForKind,
  formatAdminTime,
  formatPenaltyBrief,
  PENALTY_LEVEL_LABELS,
  shortId,
  validateTextLength,
  type PenaltyKind,
  type PenaltyLevel,
} from '../lib'
import { AdminPageHeader } from '../components/AdminPageHeader'

export interface UserPageProps {
  client: AdminClient
  initialLookup?: string
  onRefreshStats: () => void
  onToast: (msg: string) => void
}

type PendingConfirm =
  | { type: 'create_penalty' }
  | { type: 'lift_penalty'; penaltyId: string }
  | { type: 'force_logout' }
  | { type: 'profile_reset' }

export function UserPage({ client, initialLookup = '', onRefreshStats, onToast }: UserPageProps) {
  const h1Ref = useRef<HTMLHeadingElement>(null)

  const [lookupLoading, setLookupLoading] = useState(false)
  const [lookupError, setLookupError] = useState<string | null>(null)
  const [userDetail, setUserDetail] = useState<AdminUserDetailView | null>(null)

  // 新建处罚表单
  const [kind, setKind] = useState<PenaltyKind>('mute')
  const [level, setLevel] = useState<PenaltyLevel>(1)
  const [reason, setReason] = useState('')
  const [actionError, setActionError] = useState<string | null>(null)

  // 解封备注
  const [liftNote, setLiftNote] = useState('')

  // V1.3-1 违规资料重置表单
  const [resetNickname, setResetNickname] = useState(false)
  const [resetBio, setResetBio] = useState(false)
  const [resetAvatar, setResetAvatar] = useState(false)
  const [resetReason, setResetReason] = useState('')

  // 全局处罚列表（进行中 / 历史）
  const [listTab, setListTab] = useState<'active' | 'all'>('active')
  const [listTick, setListTick] = useState(0)
  const [penaltyListState, setPenaltyListState] = useState<{
    key: string
    items: AdminPenaltyView[]
  } | null>(null)
  const penaltyListKey = `${listTab}:${listTick}`
  const listLoading = penaltyListState?.key !== penaltyListKey
  const penalties = penaltyListState?.key === penaltyListKey ? penaltyListState.items : []

  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirm | null>(null)
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    h1Ref.current?.focus()
  }, [])

  useEffect(() => {
    let alive = true
    client
      .listPenalties({ status: listTab, limit: 20 })
      .then((res) => {
        if (alive) setPenaltyListState({ key: penaltyListKey, items: res.items })
      })
      .catch(() => {
        if (alive) setPenaltyListState({ key: penaltyListKey, items: [] })
      })
    return () => {
      alive = false
    }
  }, [client, listTab, penaltyListKey])

  const searchUser = useCallback(
    async (query: string) => {
      setLookupLoading(true)
      setLookupError(null)
      setActionError(null)
      try {
        const detail = await client.getUserDetail(query)
        setUserDetail(detail)
        setReason('')
        setLiftNote('')
      } catch (err) {
        setUserDetail(null)
        if (err instanceof AdminApiError && err.status === 404) {
          setLookupError('没找到这个账号')
        } else {
          setLookupError(err instanceof Error ? err.message : '查询账号失败')
        }
      } finally {
        setLookupLoading(false)
      }
    },
    [client],
  )

  useEffect(() => {
    const seed = initialLookup.trim()
    if (!seed) return
    let alive = true
    client
      .getUserDetail(seed)
      .then((detail) => {
        if (!alive) return
        setLookupError(null)
        setUserDetail(detail)
        setReason('')
        setLiftNote('')
      })
      .catch((err) => {
        if (!alive) return
        setUserDetail(null)
        setLookupError(err instanceof AdminApiError && err.status === 404 ? '没找到这个账号' : '查询账号失败')
      })
    return () => {
      alive = false
    }
  }, [initialLookup, client])

  function handlePrepareCreatePenalty(event: FormEvent) {
    event.preventDefault()
    setActionError(null)
    const check = validateTextLength(reason, 10, 500, '处罚理由')
    if (!check.ok) {
      setActionError(check.error)
      return
    }
    setPendingConfirm({ type: 'create_penalty' })
  }

  function handlePrepareLift(event: FormEvent, penaltyId: string) {
    event.preventDefault()
    setActionError(null)
    const check = validateTextLength(liftNote, 1, 300, '解封备注')
    if (!check.ok) {
      setActionError(check.error)
      return
    }
    setPendingConfirm({ type: 'lift_penalty', penaltyId })
  }

  async function executeConfirmedAction() {
    if (!pendingConfirm || !userDetail || submitting) return
    setSubmitting(true)
    setActionError(null)
    try {
      if (pendingConfirm.type === 'create_penalty') {
        await client.createPenalty({
          userId: userDetail.user.id,
          kind,
          level,
          reason: reason.trim(),
        })
        setPendingConfirm(null)
        await searchUser(userDetail.user.id)
        setListTick((t) => t + 1)
        onRefreshStats()
        onToast('已执行处罚')
      } else if (pendingConfirm.type === 'lift_penalty') {
        await client.liftPenalty(pendingConfirm.penaltyId, liftNote.trim())
        setPendingConfirm(null)
        await searchUser(userDetail.user.id)
        setListTick((t) => t + 1)
        onRefreshStats()
        onToast('已解封')
      } else if (pendingConfirm.type === 'force_logout') {
        const res = await client.forceLogoutUser(userDetail.user.id)
        setPendingConfirm(null)
        onToast(`已强制下线（吊销 ${res.revoked} 个会话）`)
      } else if (pendingConfirm.type === 'profile_reset') {
        const res = await client.profileResetUser(userDetail.user.id, {
          resetNickname,
          resetBio,
          resetAvatar,
          reason: resetReason.trim(),
        })
        setPendingConfirm(null)
        setResetNickname(false)
        setResetBio(false)
        setResetAvatar(false)
        setResetReason('')
        await searchUser(userDetail.user.id)
        onToast(`已重置资料（${res.resetFields.join('、')}）`)
      }
    } catch (err) {
      setPendingConfirm(null)
      setActionError(err instanceof Error ? err.message : '操作未成功，请重试')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="mx-auto max-w-[920px] space-y-6 px-4 py-5 lg:px-6 lg:py-6">
      <AdminPageHeader headingRef={h1Ref} title="用户管理" description="通过引力号或用户 ID 查询状态、执行阶梯禁言/封禁、解封或单独强制下线。" />

      <UserPickerSearch
        initialQuery={initialLookup}
        loading={lookupLoading}
        error={lookupError}
        onSearch={(q) => void searchUser(q)}
      />

      {userDetail ? (
        <div className="space-y-4">
          <UserSummaryCard
            detail={userDetail}
            actions={
              <Button
                variant="danger"
                data-testid="user-force-logout-btn"
                onClick={() => {
                  setActionError(null)
                  setPendingConfirm({ type: 'force_logout' })
                }}
              >
                强制下线
              </Button>
            }
          />

          {/* V1.3-1 违规资料重置面板（不改密码/凭证/引力号） */}
          <form
            onSubmit={(e) => {
              e.preventDefault()
              if (!resetNickname && !resetBio && !resetAvatar) {
                setActionError('请至少选择一项需要重置的资料字段')
                return
              }
              const trimmed = resetReason.trim()
              if (trimmed.length < 2 || trimmed.length > 200) {
                setActionError('重置原因需在 2–200 字之间')
                return
              }
              setActionError(null)
              setPendingConfirm({ type: 'profile_reset' })
            }}
            data-testid="user-profile-reset-form"
            className="space-y-3 rounded-card border border-line bg-surface p-4"
            noValidate
          >
            <div>
              <h2 className="text-sm font-semibold text-text">重置违规资料</h2>
              <p className="mt-0.5 text-xs text-text-secondary">
                仅将勾选的昵称/简介/头像恢复默认并发送系统通知，绝不修改密码、登录凭证或引力号。
              </p>
            </div>
            <div className="flex flex-wrap gap-4 text-sm">
              <label className="inline-flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  data-testid="reset-nickname-checkbox"
                  checked={resetNickname}
                  onChange={(e) => setResetNickname(e.target.checked)}
                />
                <span>重置昵称</span>
              </label>
              <label className="inline-flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  data-testid="reset-bio-checkbox"
                  checked={resetBio}
                  onChange={(e) => setResetBio(e.target.checked)}
                />
                <span>清空简介</span>
              </label>
              <label className="inline-flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  data-testid="reset-avatar-checkbox"
                  checked={resetAvatar}
                  onChange={(e) => setResetAvatar(e.target.checked)}
                />
                <span>清除头像</span>
              </label>
            </div>
            <div>
              <label htmlFor="user-reset-reason" className="mb-1 block text-xs text-text-secondary">
                重置原因（必填，2–200 字）
              </label>
              <input
                id="user-reset-reason"
                type="text"
                data-testid="user-reset-reason-input"
                enterKeyHint="done"
                maxLength={200}
                placeholder="例如：昵称含引流广告"
                value={resetReason}
                onChange={(e) => setResetReason(e.target.value)}
                className="focus-ring h-11 w-full rounded-card bg-subtle px-3 text-base text-text outline-none"
              />
            </div>
            <Button type="submit" variant="secondary" data-testid="user-profile-reset-submit">
              重置所选资料
            </Button>
          </form>

          {/* 处罚或解封面板 */}
          {userDetail.activePenalty ? (
            <form
              onSubmit={(e) => handlePrepareLift(e, userDetail.activePenalty!.id)}
              data-testid="user-lift-form"
              className="space-y-3 rounded-card border border-line bg-surface p-4"
              noValidate
            >
              <h2 className="text-sm font-semibold text-text">解除当前处罚</h2>
              <div>
                <label htmlFor="user-lift-note" className="mb-1 block text-xs text-text-secondary">
                  解封备注（必填，1–300 字）
                </label>
                <input
                  id="user-lift-note"
                  type="text"
                  data-testid="user-lift-note-input"
                  enterKeyHint="done"
                  maxLength={300}
                  placeholder="说明解封原因，将记入审计日志"
                  value={liftNote}
                  onChange={(e) => setLiftNote(e.target.value)}
                  className="focus-ring h-11 w-full rounded-card bg-subtle px-3 text-base text-text outline-none"
                />
              </div>
              {actionError ? (
                <p role="alert" data-testid="user-action-error" className="text-xs text-danger">
                  {actionError}
                </p>
              ) : null}
              <Button type="submit" variant="danger" data-testid="user-lift-submit">
                解封该账号
              </Button>
            </form>
          ) : (
            <form
              onSubmit={handlePrepareCreatePenalty}
              data-testid="user-create-penalty-form"
              className="space-y-4 rounded-card border border-line bg-surface p-4"
              noValidate
            >
              <h2 className="text-sm font-semibold text-text">新建处罚</h2>
              <div className="grid grid-cols-2 gap-2">
                {(['mute', 'ban'] as const).map((k) => (
                  <button
                    key={k}
                    type="button"
                    data-testid={`user-penalty-kind-${k}`}
                    aria-pressed={kind === k}
                    onClick={() => {
                      setKind(k)
                      setLevel(defaultLevelForKind(k))
                    }}
                    className={cx(
                      'focus-ring min-h-11 cursor-pointer rounded-card border px-3 text-sm font-medium',
                      kind === k
                        ? 'border-line-strong bg-subtle text-text'
                        : 'border-line bg-bg text-text-secondary hover:text-text',
                    )}
                  >
                    {k === 'mute' ? '禁言（限制写操作）' : '封禁（吊销会话 + 踢线）'}
                  </button>
                ))}
              </div>

              <div>
                <label htmlFor="user-penalty-level" className="mb-1 block text-xs text-text-secondary">
                  处罚级别
                </label>
                <select
                  id="user-penalty-level"
                  data-testid="user-penalty-level"
                  value={level}
                  onChange={(e) => setLevel(Number(e.target.value) as PenaltyLevel)}
                  className="focus-ring h-11 w-full rounded-card border border-line bg-bg px-3 text-base text-text outline-none"
                >
                  {([1, 2, 3, 4] as const).map((lv) => (
                    <option key={lv} value={lv}>
                      {PENALTY_LEVEL_LABELS[lv]}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="user-penalty-reason" className="mb-1 block text-xs text-text-secondary">
                  处罚理由（必填，10–500 字）
                </label>
                <textarea
                  id="user-penalty-reason"
                  data-testid="user-penalty-reason"
                  rows={3}
                  enterKeyHint="enter"
                  maxLength={500}
                  placeholder="填写违规事实与依据（至少 10 字）"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  className="focus-ring w-full rounded-card border border-line bg-bg p-3 text-base text-text outline-none"
                />
              </div>

              {actionError ? (
                <p role="alert" data-testid="user-action-error" className="text-xs text-danger">
                  {actionError}
                </p>
              ) : null}

              <Button type="submit" variant="danger" data-testid="user-penalty-submit">
                执行处罚
              </Button>
            </form>
          )}

          {/* 该账号历史处罚 */}
          {userDetail.penalties.length > 0 ? (
            <section className="space-y-2">
              <h2 className="px-1 text-xs font-medium text-text-secondary">该账号近期处罚记录</h2>
              <ul className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">
                {userDetail.penalties.map((p) => (
                  <li key={p.id} className="px-4 py-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2 tnum">
                      <span className="font-medium text-text">{formatPenaltyBrief(p)}</span>
                      <span className="text-text-secondary">{formatAdminTime(p.createdAt)}</span>
                    </div>
                    <p className="mt-1 text-text-secondary">理由：{p.reason}</p>
                    {p.liftReason ? <p className="mt-0.5 text-text-secondary">解封说明：{p.liftReason}</p> : null}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      ) : null}

      {/* 全站进行中 / 历史处罚列表 */}
      <section className="space-y-3 pt-2">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-text">全站处罚台账</h2>
          <div className="flex gap-1.5" role="tablist" aria-label="处罚台账筛选">
            {([
              { key: 'active', label: '进行中' },
              { key: 'all', label: '历史记录' },
            ] as const).map((t) => (
              <button
                key={t.key}
                type="button"
                role="tab"
                aria-selected={listTab === t.key}
                data-testid={`penalties-tab-${t.key}`}
                onClick={() => setListTab(t.key)}
                className={cx(
                  'focus-ring inline-flex min-h-11 cursor-pointer items-center rounded-full px-3 text-xs',
                  listTab === t.key
                    ? 'border border-line-strong bg-surface font-medium text-text'
                    : 'bg-subtle text-text-secondary',
                )}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        {listLoading ? (
          <p className="text-xs text-text-secondary">正在加载处罚列表…</p>
        ) : penalties.length === 0 ? (
          <div className="rounded-card border border-line bg-surface p-6 text-center text-sm text-text-secondary">
            没有进行中的处罚
          </div>
        ) : (
          <ul
            data-testid="penalties-list"
            className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface"
          >
            {penalties.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  onClick={() => void searchUser(p.userSliceId || p.userId)}
                  className="focus-ring-inset flex min-h-11 w-full cursor-pointer flex-col gap-1 px-4 py-3 text-left hover:bg-subtle sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <span className="text-sm font-medium text-text">
                      {p.userName ?? shortId(p.userId)}{' '}
                      {p.userSliceId ? <span className="text-xs text-text-secondary tnum">({p.userSliceId})</span> : null}
                    </span>
                    <p className="truncate text-xs text-text-secondary">{p.reason}</p>
                  </div>
                  <div className="shrink-0 text-xs text-text-secondary tnum">
                    <span className="font-medium text-text">{formatPenaltyBrief(p)}</span> · {formatAdminTime(p.createdAt)}
                  </div>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <ConfirmDialog
        open={pendingConfirm !== null}
        title={
          pendingConfirm?.type === 'create_penalty'
            ? '确认对该账号执行处罚？'
            : pendingConfirm?.type === 'lift_penalty'
              ? '确认解除当前处罚？'
              : pendingConfirm?.type === 'profile_reset'
                ? '确认重置该账号的违规资料？'
                : '确认强制该账号全端下线？'
        }
        description={
          pendingConfirm?.type === 'create_penalty'
            ? `将对「${userDetail?.user.name ?? ''}」执行 ${kind === 'mute' ? '禁言' : '封禁'}（${PENALTY_LEVEL_LABELS[level]}）。`
            : pendingConfirm?.type === 'lift_penalty'
              ? '解封后该账号立即恢复正常权限，封禁缓存将同步移除。'
              : pendingConfirm?.type === 'profile_reset'
                ? '所选资料将立即恢复为默认安全状态，旧自定义头像文件将被清理，并向用户发送系统通知。'
                : '将立即吊销该账号全部 Redis 会话并向实时网关广播 4001 踢线，不会写入处罚记录。'
        }
        confirmLabel={
          pendingConfirm?.type === 'create_penalty'
            ? '确认处罚'
            : pendingConfirm?.type === 'lift_penalty'
              ? '确认解封'
              : pendingConfirm?.type === 'profile_reset'
                ? '确认重置'
                : '确认强制下线'
        }
        danger
        busy={submitting}
        onCancel={() => setPendingConfirm(null)}
        onConfirm={() => void executeConfirmedAction()}
      />
    </div>
  )
}
