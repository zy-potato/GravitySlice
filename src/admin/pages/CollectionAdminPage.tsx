import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Button } from '@/components/Button'
import { AdminApiError, type AdminClient, type AdminCollectionView } from '../client'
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
    <div className="mx-auto max-w-[920px] p-4 lg:p-6" data-testid="admin-collections-page">
      <h1 className="text-lg font-semibold">广场官方精选专题（P7）</h1>
      <p className="mt-0.5 text-xs text-text-secondary">
        上线后的专题会出现在广场「引力精选」频道顶部，也可通过 <code>/plaza/collections/:slug</code> 访问，零坐标且自动遵循拉黑/隐藏规则。
      </p>

      <div className="mt-4">
        <FeaturePostById client={client} onToast={onToast} />
      </div>

      <form onSubmit={handleCreate} className="mt-4 grid gap-3 rounded-card border border-line bg-surface p-4 sm:grid-cols-2">
        <input
          type="text"
          required
          data-testid="collection-slug-input"
          value={slug}
          onChange={(e) => setSlug(e.target.value)}
          placeholder="标识 slug（如 weekend-sports）"
          className="focus-ring min-h-10 rounded-card border border-line bg-bg px-3 text-sm"
        />
        <input
          type="text"
          required
          data-testid="collection-title-input"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="专题标题（如 周末球局实拍）"
          className="focus-ring min-h-10 rounded-card border border-line bg-bg px-3 text-sm"
        />
        <input
          type="text"
          value={subtitle}
          onChange={(e) => setSubtitle(e.target.value)}
          placeholder="简介（可选，≤120 字）"
          className="focus-ring min-h-10 rounded-card border border-line bg-bg px-3 text-sm sm:col-span-2"
        />
        <div className="flex items-center justify-between sm:col-span-2">
          <label className="flex items-center gap-2 text-xs text-text-secondary">
            <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
            创建后立即上线
          </label>
          <Button type="submit" data-testid="collection-create-btn" disabled={creating}>
            {creating ? '创建中…' : '新建专题'}
          </Button>
        </div>
      </form>

      {loading ? (
        <div className="mt-4 h-24 animate-pulse rounded-card bg-subtle" />
      ) : items.length === 0 ? (
        <div className="mt-4 rounded-card border border-line bg-surface p-6 text-center text-sm text-text-secondary">
          尚未创建官方专题。
        </div>
      ) : (
        <div className="mt-4 space-y-3">
          {items.map((col) => (
            <article key={col.id} className="rounded-card border border-line bg-surface p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-medium text-text">{col.title}</span>
                  <span className="ml-2 text-xs text-text-secondary">/plaza/collections/{col.slug}</span>
                  <span className="ml-2 rounded-full bg-subtle px-2 py-0.5 text-xs text-text-secondary">
                    {col.active ? '已上线' : '已下线'} · {col.postCount} 帖
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <Button variant="secondary" disabled={savingId === col.id} onClick={() => handleToggle(col)}>
                    {col.active ? '下线' : '上线'}
                  </Button>
                  <Button variant="text" disabled={savingId === col.id} onClick={() => handleDelete(col)}>
                    删除
                  </Button>
                </div>
              </div>
              {col.subtitle ? <p className="mt-1 text-xs text-text-secondary">{col.subtitle}</p> : null}

              <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                <textarea
                  rows={2}
                  value={postIdsDraft[col.id] ?? ''}
                  onChange={(e) => setPostIdsDraft((prev) => ({ ...prev, [col.id]: e.target.value }))}
                  placeholder="粘贴帖子 UUID（换行或逗号分隔，按顺序展示，最多 50 篇）"
                  className="focus-ring flex-1 rounded-card border border-line bg-bg px-3 py-2 text-xs font-mono"
                />
                <Button variant="secondary" disabled={savingId === col.id} onClick={() => handleSavePosts(col)}>
                  保存帖子列表
                </Button>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  )
}
