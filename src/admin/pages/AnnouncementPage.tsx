import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Button } from '@/components/Button'
import type { AdminAnnouncementView, AdminClient } from '../client'
import { formatAdminTime } from '../lib'
import { AdminPageHeader } from '../components/AdminPageHeader'

export interface AnnouncementPageProps {
  client: AdminClient
  onToast: (msg: string) => void
}

export function AnnouncementPage({ client, onToast }: AnnouncementPageProps) {
  const h1Ref = useRef<HTMLHeadingElement>(null)
  const [reloadTick, setReloadTick] = useState(0)
  const [listState, setListState] = useState<{ tick: number; items: AdminAnnouncementView[] } | null>(null)
  const loading = listState?.tick !== reloadTick
  const items = listState?.items ?? []
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [endsInDays, setEndsInDays] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    h1Ref.current?.focus()
  }, [])

  useEffect(() => {
    let alive = true
    client
      .listAnnouncements()
      .then((res) => {
        if (alive) setListState({ tick: reloadTick, items: res.items })
      })
      .catch((err) => {
        if (alive) {
          setError(err instanceof Error ? err.message : '公告列表加载失败')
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
    const cleanTitle = title.trim()
    const cleanBody = body.trim()
    if (!cleanTitle || cleanTitle.length > 60) {
      setError('公告标题需在 1–60 字之间')
      return
    }
    if (!cleanBody || cleanBody.length > 500) {
      setError('公告正文需在 1–500 字之间')
      return
    }
    let endsAt: string | null = null
    if (endsInDays.trim()) {
      const days = Number(endsInDays.trim())
      if (!Number.isInteger(days) || days < 1 || days > 365) {
        setError('持续天数需为 1–365 的整数，或留空表示长期生效')
        return
      }
      endsAt = new Date(Date.now() + days * 24 * 60 * 60_000).toISOString()
    }
    setSubmitting(true)
    setError(null)
    try {
      await client.createAnnouncement({ title: cleanTitle, body: cleanBody, endsAt })
      setTitle('')
      setBody('')
      setEndsInDays('')
      onToast('公告已发布')
      setReloadTick((t) => t + 1)
    } catch (err) {
      setError(err instanceof Error ? err.message : '发布失败')
    } finally {
      setSubmitting(false)
    }
  }

  async function handleToggleActive(item: AdminAnnouncementView) {
    try {
      await client.updateAnnouncement(item.id, { active: !item.active })
      onToast(item.active ? '公告已下线' : '公告已重新启用')
      setReloadTick((t) => t + 1)
    } catch (err) {
      setError(err instanceof Error ? err.message : '更新失败')
    }
  }

  return (
    <div className="mx-auto max-w-[920px] space-y-6 px-4 py-5 lg:px-6 lg:py-6">
      <AdminPageHeader headingRef={h1Ref} title="公告横幅" description="零扇出单条生效公告：发布后主站外壳顶部展示最新一条生效公告，用户关闭后仅记录在本机。" />

      <form
        onSubmit={(e) => void handleCreate(e)}
        data-testid="admin-announcement-form"
        className="space-y-4 rounded-card border border-line bg-surface p-4"
        noValidate
      >
        <h2 className="text-sm font-semibold">发布新公告</h2>
        <div>
          <label htmlFor="ann-title" className="mb-1 block text-xs text-text-secondary">
            标题（1–60 字）
          </label>
          <input
            id="ann-title"
            data-testid="admin-ann-title"
            type="text"
            enterKeyHint="next"
            maxLength={60}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="例如：种子内测开启欢迎反馈"
            className="focus-ring h-11 w-full rounded-card bg-subtle px-3 text-base text-text outline-none"
          />
        </div>
        <div>
          <label htmlFor="ann-body" className="mb-1 block text-xs text-text-secondary">
            正文（1–500 字）
          </label>
          <textarea
            id="ann-body"
            data-testid="admin-ann-body"
            rows={3}
            enterKeyHint="enter"
            maxLength={500}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="简明说明内测安排、维护时段或反馈方式"
            className="focus-ring w-full resize-none rounded-card bg-subtle p-3 text-base text-text outline-none"
          />
        </div>
        <div>
          <label htmlFor="ann-days" className="mb-1 block text-xs text-text-secondary">
            持续天数（选填，留空则手动下线前一直有效）
          </label>
          <input
            id="ann-days"
            data-testid="admin-ann-days"
            type="number"
            inputMode="numeric"
            enterKeyHint="done"
            min={1}
            max={365}
            value={endsInDays}
            onChange={(e) => setEndsInDays(e.target.value)}
            placeholder="例如 7"
            className="focus-ring h-11 w-40 rounded-card bg-subtle px-3 text-base text-text outline-none tnum"
          />
        </div>
        {error ? (
          <p role="alert" data-testid="admin-ann-error" className="text-xs text-danger">
            {error}
          </p>
        ) : null}
        <Button type="submit" disabled={submitting} data-testid="admin-ann-submit">
          {submitting ? '发布中…' : '发布公告'}
        </Button>
      </form>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold">历史公告（最近 50 条）</h2>
        {loading ? (
          <p className="text-xs text-text-secondary">正在加载…</p>
        ) : items.length === 0 ? (
          <p className="rounded-card border border-line bg-surface p-4 text-xs text-text-secondary">暂无公告。</p>
        ) : (
          <ul
            data-testid="admin-announcements-list"
            className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface"
          >
            {items.map((item) => (
              <li key={item.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-medium text-text">{item.title}</span>
                    <span className="rounded-full border border-line px-2 py-0.5 text-xs text-text-secondary">
                      {item.active ? '生效中' : '已下线'}
                    </span>
                  </div>
                  <p className="text-xs text-text-secondary whitespace-pre-wrap">{item.body}</p>
                  <p className="text-xs text-text-secondary tnum">
                    发布：{formatAdminTime(item.createdAt)}
                    {item.endsAt ? ` · 截止：${formatAdminTime(item.endsAt)}` : ' · 长期'}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  data-testid={`admin-ann-toggle-${item.id}`}
                  onClick={() => void handleToggleActive(item)}
                  className="shrink-0"
                >
                  {item.active ? '下线' : '重新启用'}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
