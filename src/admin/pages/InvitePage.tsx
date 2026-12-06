import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Button } from '@/components/Button'
import type { AdminClient, AdminInviteCodeView } from '../client'
import { formatAdminTime } from '../lib'
import { AdminPageHeader } from '../components/AdminPageHeader'

export interface InvitePageProps {
  client: AdminClient
  onToast: (msg: string) => void
}

export function InvitePage({ client, onToast }: InvitePageProps) {
  const h1Ref = useRef<HTMLHeadingElement>(null)
  const [reloadTick, setReloadTick] = useState(0)
  const [listState, setListState] = useState<{ tick: number; items: AdminInviteCodeView[] } | null>(null)
  const loading = listState?.tick !== reloadTick
  const items = listState?.items ?? []
  const [customCode, setCustomCode] = useState('')
  const [count, setCount] = useState('1')
  const [maxUses, setMaxUses] = useState('1')
  const [expiresInDays, setExpiresInDays] = useState('30')
  const [label, setLabel] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    h1Ref.current?.focus()
  }, [])

  useEffect(() => {
    let alive = true
    client
      .listInvites()
      .then((res) => {
        if (alive) setListState({ tick: reloadTick, items: res.items })
      })
      .catch((err) => {
        if (alive) {
          setError(err instanceof Error ? err.message : '邀请码列表加载失败')
          setListState((prev) => ({ tick: reloadTick, items: prev?.items ?? [] }))
        }
      })
    return () => {
      alive = false
    }
  }, [client, reloadTick])

  async function handleCreate(e: FormEvent) {
    e.preventDefault()
    if (submitting) return
    setSubmitting(true)
    setError(null)
    try {
      const parsedCount = Number(count) || 1
      const parsedMaxUses = Number(maxUses) || 1
      const parsedDays = expiresInDays.trim() ? Number(expiresInDays.trim()) : null
      const res = await client.createInvites({
        ...(customCode.trim() ? { code: customCode.trim() } : { count: parsedCount }),
        maxUses: parsedMaxUses,
        label: label.trim(),
        expiresInDays: parsedDays,
      })
      setCustomCode('')
      setLabel('')
      onToast(`已生成 ${res.items.length} 个邀请码`)
      setReloadTick((t) => t + 1)
    } catch (err) {
      setError(err instanceof Error ? err.message : '生成失败')
    } finally {
      setSubmitting(false)
    }
  }

  async function handleDisable(code: string) {
    try {
      await client.disableInvite(code)
      onToast(`已停用 ${code}`)
      setReloadTick((t) => t + 1)
    } catch (err) {
      setError(err instanceof Error ? err.message : '停用失败')
    }
  }

  async function handleCopy(code: string) {
    try {
      await navigator.clipboard.writeText(code)
      onToast(`已复制 ${code}`)
    } catch {
      onToast(code)
    }
  }

  return (
    <div className="mx-auto max-w-[920px] space-y-6 px-4 py-5 lg:px-6 lg:py-6">
      <AdminPageHeader headingRef={h1Ref} title="内测邀请码" description="支持单次个人码或多人种子群通用码（如 maxUses=50）；仅新注册与游客升级校验，老用户登录免填。" />

      <form
        onSubmit={(e) => void handleCreate(e)}
        data-testid="admin-invite-form"
        className="space-y-4 rounded-card border border-line bg-surface p-4"
        noValidate
      >
        <h2 className="text-sm font-semibold">生成邀请码</h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label htmlFor="inv-custom" className="mb-1 block text-xs text-text-secondary">
              自定义码（选填，留空随机）
            </label>
            <input
              id="inv-custom"
              data-testid="admin-invite-custom"
              type="text"
              enterKeyHint="next"
              value={customCode}
              onChange={(e) => setCustomCode(e.target.value.toUpperCase())}
              placeholder="如 SEED-HK-2026"
              className="focus-ring h-11 w-full rounded-card bg-subtle px-3 text-base text-text outline-none tnum"
            />
          </div>
          <div>
            <label htmlFor="inv-count" className="mb-1 block text-xs text-text-secondary">
              批量数量（1–20）
            </label>
            <input
              id="inv-count"
              data-testid="admin-invite-count"
              type="number"
              inputMode="numeric"
              enterKeyHint="next"
              min={1}
              max={20}
              disabled={Boolean(customCode.trim())}
              value={count}
              onChange={(e) => setCount(e.target.value)}
              className="focus-ring h-11 w-full rounded-card bg-subtle px-3 text-base text-text outline-none tnum disabled:opacity-50"
            />
          </div>
          <div>
            <label htmlFor="inv-max" className="mb-1 block text-xs text-text-secondary">
              可用人数（1–1000）
            </label>
            <input
              id="inv-max"
              data-testid="admin-invite-max-uses"
              type="number"
              inputMode="numeric"
              enterKeyHint="next"
              min={1}
              max={1000}
              value={maxUses}
              onChange={(e) => setMaxUses(e.target.value)}
              className="focus-ring h-11 w-full rounded-card bg-subtle px-3 text-base text-text outline-none tnum"
            />
          </div>
          <div>
            <label htmlFor="inv-days" className="mb-1 block text-xs text-text-secondary">
              有效天数（留空不过期）
            </label>
            <input
              id="inv-days"
              data-testid="admin-invite-days"
              type="number"
              inputMode="numeric"
              enterKeyHint="next"
              min={1}
              max={365}
              value={expiresInDays}
              onChange={(e) => setExpiresInDays(e.target.value)}
              className="focus-ring h-11 w-full rounded-card bg-subtle px-3 text-base text-text outline-none tnum"
            />
          </div>
        </div>
        <div>
          <label htmlFor="inv-label" className="mb-1 block text-xs text-text-secondary">
            备注（选填，例如「香港种子 1 群」）
          </label>
          <input
            id="inv-label"
            data-testid="admin-invite-label"
            type="text"
            enterKeyHint="done"
            maxLength={40}
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="批次或渠道说明"
            className="focus-ring h-11 w-full rounded-card bg-subtle px-3 text-base text-text outline-none"
          />
        </div>
        {error ? (
          <p role="alert" data-testid="admin-invite-error" className="text-xs text-danger">
            {error}
          </p>
        ) : null}
        <Button type="submit" disabled={submitting} data-testid="admin-invite-submit">
          {submitting ? '生成中…' : '生成邀请码'}
        </Button>
      </form>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold">邀请码列表（最近 100 条）</h2>
        {loading ? (
          <p className="text-xs text-text-secondary">正在加载…</p>
        ) : items.length === 0 ? (
          <p className="rounded-card border border-line bg-surface p-4 text-xs text-text-secondary">暂无邀请码。</p>
        ) : (
          <ul
            data-testid="admin-invites-list"
            className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface"
          >
            {items.map((item) => {
              const exhausted = item.usedCount >= item.maxUses
              return (
                <li key={item.code} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <code className="font-mono text-sm font-semibold text-text tnum">{item.code}</code>
                      <span className="rounded-full border border-line px-2 py-0.5 text-xs text-text-secondary tnum">
                        {item.usedCount} / {item.maxUses}
                      </span>
                      {item.disabled ? (
                        <span className="text-xs text-danger">已停用</span>
                      ) : exhausted ? (
                        <span className="text-xs text-text-secondary">已用完</span>
                      ) : (
                        <span className="text-xs text-text-secondary">可用</span>
                      )}
                      {item.label ? <span className="text-xs text-text-secondary">· {item.label}</span> : null}
                    </div>
                    <p className="text-xs text-text-secondary tnum">
                      创建：{formatAdminTime(item.createdAt)}
                      {item.expiresAt ? ` · 过期：${formatAdminTime(item.expiresAt)}` : ' · 永不过期'}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <Button type="button" variant="secondary" onClick={() => void handleCopy(item.code)}>
                      复制
                    </Button>
                    {!item.disabled ? (
                      <Button
                        type="button"
                        variant="danger"
                        data-testid={`admin-invite-disable-${item.code}`}
                        onClick={() => void handleDisable(item.code)}
                      >
                        停用
                      </Button>
                    ) : null}
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </section>
    </div>
  )
}
