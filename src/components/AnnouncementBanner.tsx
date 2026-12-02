import { useEffect, useState } from 'react'
import { ChevronDown, ChevronUp, Megaphone, X } from 'lucide-react'
import { useDataMode } from '@/app/dataMode'
import { fetchActiveAnnouncement, type PublicAnnouncementView } from '@/data'

const DISMISSED_KEY = 'gs.dismissedAnnouncements'

function readDismissed(): Set<string> {
  try {
    const raw = window.localStorage.getItem(DISMISSED_KEY)
    if (!raw) return new Set()
    const parsed = JSON.parse(raw) as unknown
    return Array.isArray(parsed) ? new Set(parsed.filter((x): x is string => typeof x === 'string').slice(0, 50)) : new Set()
  } catch {
    return new Set()
  }
}

function writeDismissed(id: string): void {
  try {
    const cur = readDismissed()
    cur.add(id)
    window.localStorage.setItem(DISMISSED_KEY, JSON.stringify([...cur].slice(-50)))
  } catch {
    // 隐私模式或存储受限时忽略
  }
}

/**
 * V1.3-1 顶部零扇出公告横幅（仅 api 模式懒加载展示，已关闭 ID 存本机 localStorage）。
 */
export function AnnouncementBanner() {
  const mode = useDataMode()
  const [item, setItem] = useState<PublicAnnouncementView | null>(null)
  const [expanded, setExpanded] = useState(false)

  useEffect(() => {
    if (mode !== 'api') return
    let alive = true
    void fetchActiveAnnouncement('api').then((res) => {
      if (!alive || !res) return
      if (readDismissed().has(res.id)) return
      setItem(res)
    })
    return () => {
      alive = false
    }
  }, [mode])

  if (!item) return null

  return (
    <aside
      aria-label="社区公告"
      data-testid="announcement-banner"
      className="mx-4 mt-3 rounded-card border border-line bg-surface px-3.5 py-2.5 text-xs text-text"
    >
      <div className="flex items-start gap-2.5">
        <Megaphone size={15} strokeWidth={1.5} className="mt-0.5 shrink-0 text-text-secondary" aria-hidden />
        <button
          type="button"
          data-testid="announcement-toggle"
          onClick={() => setExpanded((v) => !v)}
          className="focus-ring flex min-w-0 flex-1 cursor-pointer items-center justify-between gap-2 rounded text-left"
        >
          <span className="truncate font-medium">{item.title}</span>
          {expanded ? (
            <ChevronUp size={15} strokeWidth={1.5} className="shrink-0 text-text-secondary" aria-hidden />
          ) : (
            <ChevronDown size={15} strokeWidth={1.5} className="shrink-0 text-text-secondary" aria-hidden />
          )}
        </button>
        <button
          type="button"
          aria-label="关闭公告"
          data-testid="announcement-dismiss"
          onClick={() => {
            writeDismissed(item.id)
            setItem(null)
          }}
          className="focus-ring -mr-1 flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-full text-text-secondary hover:bg-subtle hover:text-text"
        >
          <X size={14} strokeWidth={1.5} />
        </button>
      </div>
      {expanded ? (
        <p data-testid="announcement-body" className="mt-2 pl-6 leading-relaxed whitespace-pre-wrap text-text-secondary">
          {item.body}
        </p>
      ) : null}
    </aside>
  )
}
