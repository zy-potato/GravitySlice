import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { Button } from '@/components/Button'
import { AdminApiError, type AdminClient, type AdminCollectionView } from '../client'
import { AdminPageHeader } from '../components/AdminPageHeader'
import { EmptyState, ListSkeleton } from '../components/AdminStates'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { FeaturePostById } from '../components/FeaturePostControl'

export function CollectionAdminPage({
  client,
  onToast,
}: {
  client: AdminClient
  onToast: (msg: string) => void
}) {
  const [items, setItems] = useState<AdminCollectionView[]>([])
  const [loading, setLoading] = useState(true)
  const [slug, setSlug] = useState('')
  const [title, setTitle] = useState('')
  const [subtitle, setSubtitle] = useState('')
  const [active, setActive] = useState(true)
  const [creating, setCreating] = useState(false)
  const [postIdsDraft, setPostIdsDraft] = useState<Record<string, string>>({})
  const [savingId, setSavingId] = useState<string | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<AdminCollectionView | null>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)

  const load = useCallback(async () => {
    try {
      const res = await client.listCollections()
      setItems(res.items)
      const drafts: Record<string, string> = {}
      for (const item of res.items) drafts[item.id] = item.postIds.join('\n')
      setPostIdsDraft(drafts)
    } catch (err) {
      onToast(err instanceof AdminApiError ? err.message : '加载专题失败')
    } finally {
      setLoading(false)
    }
  }, [client, onToast])

  useEffect(() => {
    let alive = true
    client
      .listCollections()
      .then((res) => {
        if (!alive) return
        setItems(res.items)
        const drafts: Record<string, string> = {}
        for (const item of res.items) drafts[item.id] = item.postIds.join('\n')
        setPostIdsDraft(drafts)
      })
      .catch((err) => {
        if (!alive) return
        onToast(err instanceof AdminApiError ? err.message : '加载专题失败')
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [client, onToast])

  async function handleCreate(e: FormEvent) {
    e.preventDefault()
    if (creating) return
    setCreating(true)
    try {
      await client.createCollection({
        slug: slug.trim(),
        title: title.trim(),
        subtitle: subtitle.trim(),
        active,
      })
      setSlug('')
      setTitle('')
      setSubtitle('')
      onToast('官方精选专题已创建')
      await load()
    } catch (err) {
      onToast(err instanceof AdminApiError ? err.message : '创建失败')
    } finally {
      setCreating(false)
    }
  }

  async function handleToggle(col: AdminCollectionView) {
    setSavingId(col.id)
    try {
      await client.updateCollection(col.id, { active: !col.active })
      onToast(!col.active ? '专题已上线' : '专题已下线')
      await load()
    } catch (err) {
      onToast(err instanceof AdminApiError ? err.message : '更新失败')
    } finally {
      setSavingId(null)
    }
  }

  async function handleSavePosts(col: AdminCollectionView) {
    setSavingId(col.id)
    try {
      const raw = postIdsDraft[col.id] ?? ''
      const ids = raw
        .split(/[\s,]+/)
        .map((s) => s.trim())
        .filter(Boolean)
      await client.setCollectionPosts(col.id, ids)
      onToast(`已更新「${col.title}」收录 ${ids.length} 篇帖子`)
      await load()
    } catch (err) {
      onToast(err instanceof AdminApiError ? err.message : '保存帖子列表失败')
    } finally {
      setSavingId(null)
    }
  }

  async function handleDelete(col: AdminCollectionView) {
    setSavingId(col.id)
    try {
      await client.deleteCollection(col.id)
      onToast(`已删除专题「${col.title}」`)
      await load()
    } catch (err) {
      onToast(err instanceof AdminApiError ? err.message : '删除失败')
    } finally {
      setSavingId(null)
    }
  }

  return (
    <div className="mx-auto max-w-[920px] px-4 py-5 lg:px-6 lg:py-6" data-testid="admin-collections-page">
      <AdminPageHeader
        headingRef={headingRef}
        title="广场官方精选专题（P7）"
        description={
          <>
            上线后的专题会出现在广场「引力精选」频道顶部，也可通过 <code className="tnum">/plaza/collections/:slug</code>{' '}
            访问，零坐标且自动遵循拉黑/隐藏规则。
          </>
        }
      />

      <div className="mt-5">
        <FeaturePostById client={client} onToast={onToast} />
      </div>

      <form onSubmit={handleCreate} className="mt-4 grid gap-3 rounded-card border border-line bg-surface p-4 sm:grid-cols-2">
        <h2 className="text-sm font-semibold sm:col-span-2">新建专题</h2>
        <input
          type="text"
          required
          data-testid="collection-slug-input"
          enterKeyHint="next"
          value={slug}
          onChange={(e) => setSlug(e.target.value)}
          placeholder="标识 slug（如 weekend-sports）"
          aria-label="专题标识 slug"
          className="focus-ring min-h-11 rounded-card border border-line bg-bg px-3 text-base"
        />
        <input
          type="text"
          required
          data-testid="collection-title-input"
          enterKeyHint="next"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="专题标题（如 周末球局实拍）"
          aria-label="专题标题"
          className="focus-ring min-h-11 rounded-card border border-line bg-bg px-3 text-base"
        />
        <input
          type="text"
          enterKeyHint="done"
          value={subtitle}
          onChange={(e) => setSubtitle(e.target.value)}
          placeholder="简介（可选，≤120 字）"
          aria-label="专题简介（可选）"
          className="focus-ring min-h-11 rounded-card border border-line bg-bg px-3 text-base sm:col-span-2"
        />
        <div className="flex items-center justify-between sm:col-span-2">
          <label className="flex min-h-11 cursor-pointer items-center gap-2 text-xs text-text-secondary">
            <input
              type="checkbox"
              checked={active}
              onChange={(e) => setActive(e.target.checked)}
              className="focus-ring size-4 cursor-pointer accent-[var(--text)]"
            />
            创建后立即上线
          </label>
          <Button type="submit" data-testid="collection-create-btn" disabled={creating}>
            {creating ? '创建中…' : '新建专题'}
          </Button>
        </div>
      </form>

      {loading ? (
        <div className="mt-4">
          <ListSkeleton label="正在加载专题…" rows={2} />
        </div>
      ) : items.length === 0 ? (
        <div className="mt-4">
          <EmptyState title="还没有官方专题" hint="在上面填好标识和标题，新建第一个专题。" />
        </div>
      ) : (
        <div className="mt-4 space-y-3">
          {items.map((col) => (
            <article key={col.id} className="rounded-card border border-line bg-surface p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="font-medium text-text">{col.title}</span>
                    <span
                      className={
                        col.active
                          ? 'rounded-full border border-line-strong bg-surface px-2 py-0.5 text-xs font-medium text-text tnum'
                          : 'rounded-full bg-subtle px-2 py-0.5 text-xs text-text-secondary tnum'
                      }
                    >
                      {col.active ? '已上线' : '已下线'} · {col.postCount} 帖
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs text-text-secondary [overflow-wrap:anywhere]">/plaza/collections/{col.slug}</p>
                </div>
                <div className="flex items-center gap-2">
                  <Button variant="secondary" disabled={savingId === col.id} onClick={() => handleToggle(col)}>
                    {col.active ? '下线' : '上线'}
                  </Button>
                  <Button variant="text" data-testid={`collection-delete-${col.slug}`} disabled={savingId === col.id} onClick={() => setDeleteTarget(col)}>
                    删除
                  </Button>
                </div>
              </div>
              {col.subtitle ? <p className="mt-1 text-xs text-text-secondary">{col.subtitle}</p> : null}

              <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                <textarea
                  rows={2}
                  enterKeyHint="enter"
                  value={postIdsDraft[col.id] ?? ''}
                  onChange={(e) => setPostIdsDraft((prev) => ({ ...prev, [col.id]: e.target.value }))}
                  placeholder="粘贴帖子 UUID（换行或逗号分隔，按顺序展示，最多 50 篇）"
                  aria-label={`「${col.title}」收录的帖子 UUID`}
                  className="focus-ring flex-1 rounded-card border border-line bg-bg px-3 py-2 text-base font-mono"
                />
                <Button variant="secondary" disabled={savingId === col.id} onClick={() => handleSavePosts(col)}>
                  保存帖子列表
                </Button>
              </div>
            </article>
          ))}
        </div>
      )}

      <ConfirmDialog
        open={deleteTarget !== null}
        title={deleteTarget ? `删除专题「${deleteTarget.title}」？` : '删除专题？'}
        description={<p>专题会从广场「引力精选」频道撤下，收录的帖子本身不受影响。删除后不能恢复。</p>}
        confirmLabel="删除专题"
        busy={deleteTarget !== null && savingId === deleteTarget.id}
        onConfirm={() => {
          if (!deleteTarget) return
          void handleDelete(deleteTarget).finally(() => {
            setDeleteTarget(null)
            // 删除后专题卡移除，把焦点移到页标题避免落回 body（code-v1.3-6b L-4）
            requestAnimationFrame(() => headingRef.current?.focus({ preventScroll: true }))
          })
        }}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  )
}
