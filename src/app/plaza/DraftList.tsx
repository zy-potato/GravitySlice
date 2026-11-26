import { useCallback, useEffect, useRef, useState } from 'react'
import { FilePen, Play, Text as TextIcon } from 'lucide-react'
import { clsx as cx } from 'clsx'
import { toast } from 'sonner'
import { DRAFTS_MAX } from '@/data'
import type { DraftSummary } from '@/app/plaza/draftRecord'
import { deleteDraft, listDrafts, onDraftsChanged, useDraftThumbSrc } from '@/app/plaza/drafts'
import { Button } from '@/components/Button'
import { formatActivityAgo, formatRecordTime } from '@/components/format'
import { SliceIcon } from '@/components/SliceIcon'
import { sliceMeta } from '@/components/slices'
import { useMinuteNow } from '@/components/useNow'

const press = 'transition-transform duration-press ease-soft active:scale-[0.98]'

type ListState =
  | { status: 'loading' }
  | { status: 'unavailable' }
  | { status: 'ready'; items: DraftSummary[] }

/**
 * 草稿列表（DATA §38.4，DESIGN §14.1 草稿箱）：发帖抽屉里的「草稿」视图与「我的 → 草稿箱」共用。
 * 一行 = 44 缩略图（首图 / 视频帧；纯文字放前几个字）+ 标题或正文首行 + 话题 · 多久前改的；右侧「删除」。
 * 点行续写；删除原地展开二次确认（同删帖的做法），焦点先给「先不」。
 */
export function DraftList({
  visitorId,
  onPick,
  emptyHint,
  busyId = null,
  onDeleted,
}: {
  visitorId: string
  onPick: (draftId: string) => void
  /** 删掉一篇之后（发帖抽屉据此解除对正在续写那篇的归属） */
  onDeleted?: (draftId: string) => void
  /** 空状态下的补充说明（抽屉里与我的页说法不同） */
  emptyHint: string
  /** 正在打开的那篇：行上显示「正在打开…」 */
  busyId?: string | null
}) {
  const [state, setState] = useState<ListState>({ status: 'loading' })

  const load = useCallback(() => {
    void listDrafts(visitorId).then((result) =>
      setState(result.available ? { status: 'ready', items: result.items } : { status: 'unavailable' }),
    )
  }, [visitorId])

  useEffect(() => {
    load()
    return onDraftsChanged(load)
  }, [load])

  if (state.status === 'loading') {
    return (
      <div role="status" aria-label="正在读取草稿" data-testid="drafts-skeleton" className="divide-y divide-line overflow-hidden rounded-card bg-surface">
        {[0.6, 0.45].map((width, i) => (
          <div key={i} className="flex motion-safe:animate-pulse items-center gap-3 px-4 py-3">
            <span className="size-11 shrink-0 rounded-card bg-subtle" />
            <span className="flex min-w-0 flex-1 flex-col gap-2">
              <span className="h-3.5 rounded-full bg-subtle" style={{ width: `${width * 100}%` }} />
              <span className="h-3 w-24 rounded-full bg-subtle" />
            </span>
          </div>
        ))}
      </div>
    )
  }

  if (state.status === 'unavailable') {
    return (
      <div className="rounded-card bg-surface px-4 py-4" data-testid="drafts-unavailable">
        <p className="text-sm font-medium">这个浏览器存不了草稿</p>
        <p className="mt-0.5 text-xs text-text-secondary text-pretty">
          无痕窗口或关闭了网站存储时，写到一半的帖子没法留到下次。换个普通窗口试试。
        </p>
      </div>
    )
  }

  if (state.items.length === 0) {
    return (
      <div className="flex items-start gap-3 rounded-card bg-surface px-4 py-4" data-testid="drafts-empty">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-subtle text-text-secondary">
          <FilePen size={16} strokeWidth={1.5} aria-hidden />
        </span>
        <div className="min-w-0">
          <p className="text-sm font-medium">草稿箱是空的</p>
          <p className="mt-0.5 text-xs text-text-secondary text-pretty">{emptyHint}</p>
        </div>
      </div>
    )
  }

  return (
    <>
      <ul data-testid="draft-list" className="divide-y divide-line overflow-hidden rounded-card bg-surface">
        {state.items.map((item) => (
          <DraftRow
            key={item.id}
            visitorId={visitorId}
            item={item}
            busy={busyId === item.id}
            onPick={() => onPick(item.id)}
            onDeleted={onDeleted}
          />
        ))}
      </ul>
      <p className="mt-2 px-4 text-xs text-text-secondary text-pretty tnum" data-testid="drafts-capacity">
        {state.items.length} / {DRAFTS_MAX} 篇，只存在这台设备上，不会自动过期
      </p>
    </>
  )
}

function DraftRow({
  visitorId,
  item,
  busy,
  onPick,
  onDeleted,
}: {
  visitorId: string
  item: DraftSummary
  busy: boolean
  onPick: () => void
  onDeleted?: (draftId: string) => void
}) {
  const now = useMinuteNow()
  const [confirming, setConfirming] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const deleteRef = useRef<HTMLButtonElement>(null)
  const caption = item.caption || (item.hasVideo ? '一段视频' : item.mediaCount > 0 ? `${item.mediaCount} 张图` : '空白草稿')

  useEffect(() => {
    if (confirming) cancelRef.current?.focus({ preventScroll: true })
  }, [confirming])

  async function confirmDelete() {
    if (deleting) return
    setDeleting(true)
    const ok = await deleteDraft(visitorId, item.id)
    if (!ok) {
      setDeleting(false)
      toast.error('没删掉，请稍后重试', { id: 'draft-delete' })
      return
    }
    onDeleted?.(item.id)
    toast('草稿已删除', { id: 'draft-delete' })
  }

  return (
    <li data-testid="draft-row" data-draft-id={item.id} className="px-4 py-3">
      <div className="flex items-center gap-3">
        <button
          type="button"
          data-testid="draft-open"
          onClick={onPick}
          aria-busy={busy || undefined}
          aria-label={`续写：${caption}`}
          className={cx('focus-ring -my-1 flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-card text-left', press)}
        >
          <DraftThumb item={item} />
          <span className="min-w-0 flex-1">
            <span className={cx('block truncate text-sm', item.caption ? 'font-medium text-text' : 'text-text-secondary')}>
              {caption}
            </span>
            <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs text-text-secondary">
              {item.slice ? (
                <>
                  <SliceIcon slice={item.slice} size={16} />
                  <span className="shrink-0">{sliceMeta(item.slice).name}</span>
                  <span aria-hidden>·</span>
                </>
              ) : null}
              {busy ? (
                <span>正在打开…</span>
              ) : (
                <time dateTime={item.updatedAt} title={formatRecordTime(item.updatedAt, now)} className="truncate tnum">
                  {formatActivityAgo(item.updatedAt, now)}改过
                </time>
              )}
            </span>
          </span>
        </button>
        {confirming ? null : (
          <Button
            ref={deleteRef}
            variant="text"
            className="-mr-3 px-3 text-danger!"
            data-testid="draft-delete"
            aria-label={`删除草稿：${caption}`}
            onClick={() => setConfirming(true)}
          >
            删除
          </Button>
        )}
      </div>
      {confirming ? (
        <div className="state-in mt-2 flex flex-wrap items-center justify-end gap-x-2 gap-y-1">
          <p className="min-w-0 flex-1 basis-[12em] text-xs text-text-secondary text-pretty">
            删除这篇草稿？{item.mediaCount > 0 ? '里面的图片、视频也会一起删掉，' : ''}删了找不回来。
          </p>
          <span className="flex shrink-0 gap-2">
            <Button
              ref={cancelRef}
              variant="text"
              data-testid="draft-delete-cancel"
              onClick={() => {
                setConfirming(false)
                requestAnimationFrame(() => deleteRef.current?.focus())
              }}
            >
              先不
            </Button>
            <Button
              variant="danger"
              className="px-5"
              data-testid="draft-delete-confirm"
              aria-disabled={deleting || undefined}
              onClick={() => void confirmDelete()}
            >
              {deleting ? '正在删除…' : '确定删除'}
            </Button>
          </span>
        </div>
      ) : null}
    </li>
  )
}

/** 44×44 缩略图：首图或视频帧（右下角播放标）；纯文字放前四个字，与通知行的帖子缩略图同一做法 */
function DraftThumb({ item }: { item: DraftSummary }) {
  const src = useDraftThumbSrc(item.coverKey)
  const snippet = [...item.caption.trim()].slice(0, 4).join('')
  return (
    <span
      aria-hidden
      className={cx(
        'relative flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-card',
        item.coverKey ? 'bg-subtle' : 'bg-paper text-text',
      )}
    >
      {item.coverKey ? (
        src ? <img src={src} alt="" draggable={false} className="absolute inset-0 size-full object-cover select-none" /> : null
      ) : snippet ? (
        <span className="px-1 text-center text-xs leading-4 font-medium break-all line-clamp-2">{snippet}</span>
      ) : (
        <TextIcon size={18} strokeWidth={1.5} className="text-text-secondary" />
      )}
      {item.hasVideo ? (
        <span className="absolute right-1 bottom-1 flex size-4 items-center justify-center rounded-full bg-black/55 text-white">
          <Play size={8} strokeWidth={0} fill="currentColor" />
        </span>
      ) : null}
    </span>
  )
}
