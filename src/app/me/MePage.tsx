import { useId, useRef, useState, type FormEvent } from 'react'
import { ChevronRight, CloudOff, Radar } from 'lucide-react'
import { clsx as cx } from 'clsx'
import { toast } from 'sonner'
import { DataError, MAX_ACTIVE_SIGNALS, type SignalView } from '@/data'
import { UpcomingSection } from '@/app/placeholder/PlaceholderPage'
import { useShell } from '@/app/shell/ShellContext'
import { SignalResponders } from '@/app/shell/SignalResponders'
import { responseSummary, responsesFor } from '@/app/shell/useResponses'
import { isLive, signalsOf } from '@/app/shell/useMySignals'
import { Button } from '@/components/Button'
import { EmptyState } from '@/components/EmptyState'
import { formatRecordTime } from '@/components/format'
import { MySignalCard } from '@/components/MySignalCard'
import { PageHeader } from '@/components/PageHeader'
import { SignalListSkeleton } from '@/components/SignalListSkeleton'
import { SliceIcon } from '@/components/SliceIcon'
import { sliceMeta } from '@/components/slices'
import { useNow } from '@/components/useNow'
import { VisitorAvatar } from '@/components/VisitorAvatar'

const NAME_MAX = 20 // DATA §5

/**
 * 我的（`/me`）：身份卡（代号 + 头像 + 改代号）→ 我发起的信号（进行中可结束、历史只读，createdAt 降序）→ 以后会有。
 */
export function MePage() {
  return (
    <div>
      <PageHeader title="我的" />
      <div className="px-4 pt-4">
        <IdentityCard />
        <MySignalsSection />
        <UpcomingSection
          items={[
            { title: '我想加入过的、碰过头的', detail: '碰头上线后会列在这里' },
            { title: '只放你自己的记录', detail: '不做关注和粉丝，别人看不到这一页' },
          ]}
        />
      </div>
    </div>
  )
}

function IdentityCard() {
  const { me } = useShell()
  const [editing, setEditing] = useState(false)
  const editRef = useRef<HTMLButtonElement>(null)

  function closeEditor() {
    setEditing(false)
    // 表单卸载后把焦点还给「改代号」，键盘用户不会掉回页面顶部
    requestAnimationFrame(() => editRef.current?.focus())
  }

  return (
    <section aria-label="我的代号" className="overflow-hidden rounded-card bg-surface">
      <div className="flex items-center gap-4 px-4 py-4">
        <VisitorAvatar seed={me.avatarSeed} size={56} />
        <div className="min-w-0 flex-1">
          <p className="text-lg font-semibold break-words">{me.name}</p>
          <p className="text-xs text-text-secondary text-pretty">进入时随机分配的代号和头像，不用真名</p>
        </div>
      </div>
      <div className="border-t border-line">
        {editing ? (
          <RenameForm current={me.name} onDone={closeEditor} />
        ) : (
          <button
            ref={editRef}
            type="button"
            onClick={() => setEditing(true)}
            className="focus-ring flex min-h-11 w-full cursor-pointer items-center gap-3 px-4 py-3 text-left text-sm transition-[transform] duration-press ease-soft active:scale-[0.99]"
          >
            <span className="flex-1">改代号</span>
            <ChevronRight size={18} strokeWidth={1.5} className="shrink-0 text-text-secondary" aria-hidden />
          </button>
        )}
      </div>
    </section>
  )
}

/** 改代号（DATA §11.2 第 6 步）：数据层校验 1–20 字与敏感词，错误内联显示并留在输入框；Esc 取消 */
function RenameForm({ current, onDone }: { current: string; onDone: () => void }) {
  const { renameMe } = useShell()
  const inputId = useId()
  const errorId = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  const [value, setValue] = useState(current)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const length = [...value.trim()].length

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (saving) return
    const next = value.trim()
    if (next === current) {
      onDone()
      return
    }
    setSaving(true)
    try {
      await renameMe(next)
      toast.success(`代号已改成「${next}」`, { id: 'renamed' })
      onDone()
    } catch (err) {
      setError(err instanceof DataError ? err.reason : '没改成功，请稍后重试')
      setSaving(false)
      inputRef.current?.focus()
    }
  }

  return (
    <form onSubmit={(event) => void handleSubmit(event)} className="px-4 pt-3 pb-4">
      <div className="mb-2 flex items-baseline justify-between px-1">
        <label htmlFor={inputId} className="text-xs text-text-secondary">
          新代号（{NAME_MAX} 字内，不用真名）
        </label>
        <span aria-hidden className={cx('text-xs tnum', length > NAME_MAX ? 'text-danger' : 'text-text-secondary')}>
          {length}/{NAME_MAX}
        </span>
      </div>
      <input
        ref={inputRef}
        id={inputId}
        // 打开即聚焦：用户刚点了「改代号」，就是要输入
        autoFocus
        value={value}
        onChange={(event) => {
          setValue(event.target.value)
          if (error) setError(null)
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault()
            onDone()
          }
        }}
        enterKeyHint="done"
        autoComplete="off"
        spellCheck={false}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        className={cx(
          'focus-ring h-11 w-full rounded-card bg-subtle px-3 text-base outline-none transition-[box-shadow] duration-micro',
          error && 'shadow-[inset_0_0_0_1.5px_var(--danger)] focus-visible:ring-danger!',
        )}
      />
      {error ? (
        <p id={errorId} role="alert" className="mt-2 px-1 text-xs text-danger text-pretty">
          {error}
        </p>
      ) : null}
      <div className="mt-3 flex justify-end gap-2">
        <Button variant="text" onClick={onDone} disabled={saving}>
          取消
        </Button>
        <Button type="submit" className="px-6" disabled={saving}>
          {saving ? '正在保存…' : '保存'}
        </Button>
      </div>
    </form>
  )
}

const ENDED_LABEL: Record<SignalView['status'], string> = {
  active: '已到期',
  collapsed: '已结束',
  expired: '已到期',
  removed: '已被隐藏',
}

/** 我发起的信号：进行中的用可结束的卡片，历史只读；加载、出错、空都有对应状态 */
function MySignalsSection() {
  const { mySignals, refreshMySignals, endSignal, openCompose, responses } = useShell()
  const now = useNow()
  const signals = signalsOf(mySignals)
  const liveCount = signals.filter((signal) => isLive(signal, now)).length
  const headingRef = useRef<HTMLHeadingElement>(null)
  // 站点模式下重试要等一次请求：进行中显示骨架或「正在重试…」，并挡住重复点击
  const [retrying, setRetrying] = useState(false)
  async function retry() {
    if (retrying) return
    // 空列表时按钮会被骨架替换：先把焦点交给「我发起的」，不让它掉到 body
    if (signals.length === 0) headingRef.current?.focus({ preventScroll: true })
    setRetrying(true)
    try {
      await refreshMySignals()
    } finally {
      setRetrying(false)
    }
  }

  let body
  if (mySignals.status === 'loading' || (retrying && signals.length === 0)) {
    body = <SignalListSkeleton />
  } else if (mySignals.status === 'error' && signals.length === 0) {
    body = (
      <div className="rounded-card bg-surface">
        <EmptyState
          icon={CloudOff}
          title="记录没加载出来"
          description={mySignals.reason}
          action={
            <Button variant="secondary" className="px-6" onClick={() => void retry()}>
              重试
            </Button>
          }
        />
      </div>
    )
  } else if (signals.length === 0) {
    body = (
      <div className="rounded-card bg-surface">
        <EmptyState
          icon={Radar}
          title="还没有发起过信号"
          description="想下楼走走、喝杯咖啡或者打场球，发一条信号，附近想做同一件事的人就能看到。"
          action={
            <Button variant="secondary" className="px-6" onClick={openCompose}>
              发起一个
            </Button>
          }
        />
      </div>
    )
  } else {
    body = (
      <ul className="divide-y divide-line overflow-hidden rounded-card bg-surface">
        {signals.map((signal) => (
          <li key={signal.id}>
            {isLive(signal, now) ? (
              <MySignalCard
                variant="row"
                showBadge={false}
                slice={signal.slice}
                note={signal.note}
                placeLabel={signal.placeLabel}
                remaining={signal.remaining}
                expiresAt={signal.expiresAt}
                responseCount={signal.responseCount}
                statusText={responseSummary(responsesFor(responses, signal), signal.responseCount)}
                signalId={signal.id}
                onEnd={async () => {
                  const ok = await endSignal(signal.id)
                  // 卡片换成只读行后，焦点交给分组标题，键盘用户不会掉回页面顶部
                  if (ok) requestAnimationFrame(() => headingRef.current?.focus({ preventScroll: true }))
                  return ok
                }}
              >
                <SignalResponders signal={signal} />
              </MySignalCard>
            ) : (
              <PastSignalRow signal={signal} />
            )}
          </li>
        ))}
      </ul>
    )
  }

  return (
    <section aria-labelledby="me-signals" className="mt-8">
      <div className="mb-2 flex items-baseline justify-between px-4">
        <h2 ref={headingRef} id="me-signals" tabIndex={-1} className="text-xs text-text-secondary outline-none">
          我发起的
        </h2>
        {mySignals.status === 'loading' ? null : (
          <p className="text-xs text-text-secondary tnum">
            进行中 {liveCount} / {MAX_ACTIVE_SIGNALS}
          </p>
        )}
      </div>
      {body}
      {mySignals.status === 'error' && signals.length > 0 ? (
        <div className="mt-1 flex items-center justify-between gap-3 pl-4">
          <p role="alert" className="min-w-0 text-xs text-text-secondary text-pretty">
            {mySignals.reason}
          </p>
          <Button variant="text" disabled={retrying} onClick={() => void retry()}>
            {retrying ? '正在重试…' : '重试'}
          </Button>
        </div>
      ) : null}
    </section>
  )
}

/** 历史信号（已结束 / 已到期 / 已被隐藏）：只读，不放任何按钮。时间是结束时刻（没落库的到期信号取到期时刻） */
function PastSignalRow({ signal }: { signal: SignalView }) {
  const meta = sliceMeta(signal.slice)
  return (
    <article className="px-4 py-3">
      <div className="mb-1 flex items-center gap-1.5">
        <SliceIcon slice={signal.slice} size={16} />
        <span className="text-xs text-text-secondary">{meta.name}</span>
        <span className="flex-1" />
        <span className="shrink-0 text-xs text-text-secondary tnum">
          {ENDED_LABEL[signal.status]} · {formatRecordTime(signal.endedAt ?? signal.expiresAt)}
        </span>
      </div>
      <p className="text-sm text-text-secondary [overflow-wrap:anywhere]">{signal.note || signal.placeLabel}</p>
      {signal.note ? <p className="mt-0.5 text-xs text-text-secondary [overflow-wrap:anywhere]">{signal.placeLabel}</p> : null}
    </article>
  )
}
