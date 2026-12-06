import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { clsx as cx } from 'clsx'
import { ShieldAlert } from 'lucide-react'
import { Button } from '@/components/Button'
import { POST_CATEGORIES } from '@/data/constants'
import {
  AdminApiError,
  type AdminClient,
  type AdminMediaItem,
  type AdminReportDetailView,
  type AdminReportGroupItem,
  type AdminStatsView,
} from '../client'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { FeaturePostControl } from '../components/FeaturePostControl'
import { DetailPanel } from '../components/DetailPanel'
import {
  canRemoveReportTarget,
  defaultLevelForKind,
  formatAdminTime,
  formatPenaltyBrief,
  isSingleMessageAuditTarget,
  PENALTY_LEVEL_LABELS,
  REPORT_FILTER_OPTIONS,
  REPORT_TARGET_LABELS,
  sanitizeAdminDisplayText,
  shortId,
  validateTextLength,
  type AdminReportTargetType,
  type PenaltyKind,
  type PenaltyLevel,
  type ReportDecision,
} from '../lib'
import { AdminPageHeader } from '../components/AdminPageHeader'
import { EmptyState, ListSkeleton } from '../components/AdminStates'

export interface ReportQueuePageProps {
  client: AdminClient
  stats: AdminStatsView | null
  onRefreshStats: () => void
  onToast: (msg: string) => void
  onInspectUser: (userIdOrSliceId: string) => void
}

function useAdminBlobUrl(client: AdminClient, mediaUrl: string | undefined): {
  blobUrl: string | null
  loading: boolean
  error: string | null
} {
  const [state, setState] = useState<{ url: string; blobUrl: string | null; error: string | null } | null>(null)

  useEffect(() => {
    if (!mediaUrl) return
    const controller = new AbortController()
    let objectUrl: string | null = null
    let cancelled = false

    client
      .fetchMediaBlob(mediaUrl, controller.signal)
      .then((blob) => {
        if (cancelled) return
        objectUrl = URL.createObjectURL(blob)
        setState({ url: mediaUrl, blobUrl: objectUrl, error: null })
      })
      .catch((err) => {
        if (cancelled || (err instanceof DOMException && err.name === 'AbortError')) return
        setState({
          url: mediaUrl,
          blobUrl: null,
          error: err instanceof Error ? err.message : '媒体加载失败',
        })
      })

    return () => {
      cancelled = true
      controller.abort()
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl)
      }
    }
  }, [client, mediaUrl])

  if (!mediaUrl) return { blobUrl: null, loading: false, error: null }
  if (!state || state.url !== mediaUrl) return { blobUrl: null, loading: true, error: null }
  return { blobUrl: state.blobUrl, loading: false, error: state.error }
}

function AdminImageTile({ client, item }: { client: AdminClient; item: AdminMediaItem }) {
  const [showFull, setShowFull] = useState(false)
  const targetUrl = showFull ? item.url : (item.thumbUrl ?? item.url)
  const { blobUrl, loading, error } = useAdminBlobUrl(client, targetUrl)

  if (error) {
    return (
      <div className="flex h-24 items-center justify-center rounded-card border border-line bg-subtle px-2 text-center text-xs text-text-secondary">
        {error}
      </div>
    )
  }
  if (loading || !blobUrl) {
    return <div className="h-24 rounded-card bg-subtle" aria-label="图片加载中" />
  }
  return (
    <button
      type="button"
      onClick={() => {
        if (item.thumbUrl && item.thumbUrl !== item.url) setShowFull((v) => !v)
      }}
      title={showFull ? '点击切回缩略图' : '点击查看原图'}
      className="focus-ring block overflow-hidden rounded-card border border-line bg-subtle"
    >
      <img
        src={blobUrl}
        alt="被举报图片预览"
        loading="lazy"
        referrerPolicy="no-referrer"
        data-testid="admin-media-image"
        className={cx('w-full object-cover', showFull ? 'max-h-72 object-contain' : 'h-24')}
      />
    </button>
  )
}

function AdminVideoTile({ client, item }: { client: AdminClient; item: AdminMediaItem }) {
  const videoRes = useAdminBlobUrl(client, item.url)
  const posterRes = useAdminBlobUrl(client, item.posterUrl)

  if (videoRes.error) {
    return (
      <div className="rounded-card border border-line bg-subtle p-3 text-xs text-text-secondary">
        视频预览不可用：{videoRes.error}
      </div>
    )
  }
  if (videoRes.loading || !videoRes.blobUrl) {
    return <div className="h-40 rounded-card bg-subtle p-3 text-xs text-text-secondary">视频流加载中…</div>
  }
  return (
    <div className="overflow-hidden rounded-card border border-line bg-subtle">
      <video
        src={videoRes.blobUrl}
        poster={posterRes.blobUrl ?? undefined}
        controls
        playsInline
        preload="metadata"
        data-testid="admin-media-video"
        className="max-h-64 w-full bg-bg"
      />
    </div>
  )
}

function TargetMediaPreview({ client, media }: { client: AdminClient; media: AdminMediaItem[] }) {
  if (media.length === 0) return null
  const images = media.filter((m) => m.kind === 'image').slice(0, 9)
  const videos = media.filter((m) => m.kind === 'video')
  const stickers = media.filter((m) => m.kind === 'sticker')

  return (
    <div className="space-y-2.5" data-testid="report-target-media">
      {images.length > 0 ? (
        <div className="grid grid-cols-3 gap-2">
          {images.map((item) => (
            <AdminImageTile key={item.url} client={client} item={item} />
          ))}
        </div>
      ) : null}
      {videos.map((item) => (
        <AdminVideoTile key={item.url} client={client} item={item} />
      ))}
      {stickers.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          {stickers.map((item) => (
            <div key={item.url} className="rounded-card border border-line bg-subtle p-2">
              <img
                src={item.url}
                alt={item.stickerId ? `贴纸 ${item.stickerId}` : '被举报贴纸'}
                loading="lazy"
                referrerPolicy="no-referrer"
                data-testid="admin-media-sticker"
                className="h-20 w-20 object-contain"
              />
            </div>
          ))}
        </div>
      ) : null}
    </div>
  )
}

function categoryLabel(key: string): string {
  return POST_CATEGORIES.find((c) => c.key === key)?.label ?? key
}

function TargetSnapshotBox({
  client,
  detail,
  onInspectUser,
  onToast,
}: {
  client: AdminClient
  detail: AdminReportDetailView
  onInspectUser: (id: string) => void
  onToast: (msg: string) => void
}) {
  const t = detail.target
  if (!t) {
    return (
      <div className="rounded-card border border-line bg-subtle px-3.5 py-3 text-sm text-text-secondary">
        目标内容已被删除或不存在（ID：{shortId(detail.targetId)}）
      </div>
    )
  }

  const str = (key: string) => (typeof t[key] === 'string' ? sanitizeAdminDisplayText(t[key] as string) : '')
  const bool = (key: string) => Boolean(t[key])

  const ownerName = str('authorName') || str('senderName') || str('name') || '未知用户'
  const ownerSliceId = str('authorSliceId') || str('senderSliceId') || str('sliceId')

  return (
    <div className="space-y-2 rounded-card border border-line bg-bg p-3.5 text-sm" data-testid="report-target-snapshot">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-text-secondary">
          <span className="font-medium text-text">{ownerName}</span>
          {ownerSliceId ? <span className="tnum">({ownerSliceId})</span> : null}
          {str('createdAt') ? <span className="tnum">· {formatAdminTime(str('createdAt'))}</span> : null}
        </div>
        {detail.targetUserId ? (
          <button
            type="button"
            data-testid="report-inspect-target-user"
            onClick={() => onInspectUser(ownerSliceId || detail.targetUserId!)}
            className="focus-ring cursor-pointer rounded-card px-2 py-1 text-xs font-medium text-accent hover:bg-subtle"
          >
            查看该账号
          </button>
        ) : null}
      </div>

      {detail.targetType === 'post' ? (
        <div className="space-y-1">
          {str('title') ? <p className="font-semibold text-text">{str('title')}</p> : null}
          <p className="whitespace-pre-wrap text-text">{str('text') || '（无正文）'}</p>
          <p className="text-xs text-text-secondary">
            {str('placeLabel') ? `地点：${str('placeLabel')} · ` : ''}
            {str('category') ? `分区：${categoryLabel(str('category'))} · ` : ''}
            状态：{bool('autoHidden') ? '已隐藏' : '公开可见'}
          </p>
          <FeaturePostControl
            key={detail.targetId}
            client={client}
            postId={detail.targetId}
            initialFeaturedAt={str('featuredAt') || null}
            hidden={bool('autoHidden')}
            onToast={onToast}
          />
        </div>
      ) : null}

      {detail.targetType === 'comment' ? (
        <div className="space-y-1">
          <p className="whitespace-pre-wrap text-text">{str('text')}</p>
          <p className="text-xs text-text-secondary">状态：{bool('autoHidden') ? '已隐藏' : '公开可见'}</p>
        </div>
      ) : null}

      {detail.targetType === 'signal' ? (
        <div className="space-y-1">
          <p className="font-medium text-text">
            [{str('sliceName') || str('slice')}] {str('placeLabel')}
          </p>
          <p className="whitespace-pre-wrap text-text">{str('note') || '（未填补充说明）'}</p>
          <p className="text-xs text-text-secondary">信号状态：{str('status')}</p>
        </div>
      ) : null}

      {detail.targetType === 'visitor' ? (
        <div className="space-y-1">
          <p className="whitespace-pre-wrap text-text">简介：{str('bio') || '（空）'}</p>
          <p className="text-xs text-text-secondary">账号状态：{str('status')}</p>
        </div>
      ) : null}

      {detail.targetType === 'dm_message' || detail.targetType === 'meet_message' ? (
        <div className="space-y-1">
          <p className="whitespace-pre-wrap text-text" data-testid="report-single-message-text">
            {str('text') || (str('msgType') === 'sticker' ? `[贴纸 ${str('stickerId')}]` : `[${str('msgType')} 媒体消息]`)}
          </p>
        </div>
      ) : null}
    </div>
  )
}

export function ReportQueuePage({
  client,
  stats,
  onRefreshStats,
  onToast,
  onInspectUser,
}: ReportQueuePageProps) {
  const h1Ref = useRef<HTMLHeadingElement>(null)
  const rowRefs = useRef<Array<HTMLButtonElement | null>>([])
  const detailSeqRef = useRef(0)

  const [filter, setFilter] = useState<'all' | AdminReportTargetType>('all')
  const [reloadTick, setReloadTick] = useState(0)
  const [pageState, setPageState] = useState<{
    key: string
    items: AdminReportGroupItem[]
    nextCursor: string | null
    error: string | null
  } | null>(null)
  const [loadingMore, setLoadingMore] = useState(false)
  const [moreError, setMoreError] = useState<string | null>(null)

  const queryKey = `${filter}:${reloadTick}`
  const loading = pageState?.key !== queryKey
  const loadError = pageState?.key === queryKey ? pageState.error : null
  const items = pageState?.key === queryKey ? pageState.items : []
  const nextCursor = pageState?.key === queryKey ? pageState.nextCursor : null

  const [selectedKey, setSelectedKey] = useState<{ targetType: AdminReportTargetType; targetId: string } | null>(null)
  const [detail, setDetail] = useState<AdminReportDetailView | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailError, setDetailError] = useState<string | null>(null)

  // 处置表单状态
  const [decision, setDecision] = useState<ReportDecision>('dismiss')
  const [penaltyKind, setPenaltyKind] = useState<PenaltyKind>('mute')
  const [penaltyLevel, setPenaltyLevel] = useState<PenaltyLevel>(1)
  const [penaltyReason, setPenaltyReason] = useState('')
  const [resolveNote, setResolveNote] = useState('')
  const [resolveError, setResolveError] = useState<string | null>(null)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [resolving, setResolving] = useState(false)

  useEffect(() => {
    h1Ref.current?.focus()
  }, [])

  useEffect(() => {
    let alive = true
    client
      .listReports({ targetType: filter, limit: 20 })
      .then((res) => {
        if (!alive) return
        setPageState({ key: queryKey, items: res.items, nextCursor: res.nextCursor, error: null })
      })
      .catch((err) => {
        if (!alive) return
        setPageState({
          key: queryKey,
          items: [],
          nextCursor: null,
          error: err instanceof Error ? err.message : '加载举报队列失败',
        })
      })
    return () => {
      alive = false
    }
  }, [client, filter, queryKey])

  async function handleLoadMore() {
    if (!nextCursor || loadingMore) return
    setLoadingMore(true)
    setMoreError(null)
    try {
      const res = await client.listReports({ targetType: filter, cursor: nextCursor, limit: 20 })
      setPageState((prev) =>
        prev && prev.key === queryKey
          ? { ...prev, items: [...prev.items, ...res.items], nextCursor: res.nextCursor }
          : prev,
      )
    } catch (err) {
      setMoreError(err instanceof Error ? err.message : '翻页失败，请重试')
    } finally {
      setLoadingMore(false)
    }
  }

  const openReportDetail = useCallback(
    async (targetType: AdminReportTargetType, targetId: string) => {
      const seq = detailSeqRef.current + 1
      detailSeqRef.current = seq
      setSelectedKey({ targetType, targetId })
      setDetail(null)
      setDetailError(null)
      setResolveError(null)
      setDecision('dismiss')
      setPenaltyKind('mute')
      setPenaltyLevel(1)
      setPenaltyReason('')
      setResolveNote('')
      setDetailLoading(true)
      try {
        const d = await client.getReportDetail(targetType, targetId)
        if (detailSeqRef.current !== seq) return
        setDetail(d)
      } catch (err) {
        if (detailSeqRef.current !== seq) return
        setDetailError(err instanceof Error ? err.message : '加载详情失败')
      } finally {
        if (detailSeqRef.current === seq) setDetailLoading(false)
      }
    },
    [client],
  )

  function handleRowKeyDown(event: KeyboardEvent<HTMLButtonElement>, idx: number, item: AdminReportGroupItem) {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      const next = rowRefs.current[Math.min(items.length - 1, idx + 1)]
      next?.focus()
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      const prev = rowRefs.current[Math.max(0, idx - 1)]
      prev?.focus()
    } else if (event.key === 'Enter') {
      event.preventDefault()
      void openReportDetail(item.targetType, item.targetId)
    }
  }

  function handlePrepareResolve(event: FormEvent) {
    event.preventDefault()
    if (!detail) return
    setResolveError(null)
    if (decision === 'remove' && !canRemoveReportTarget(detail.targetType)) {
      setResolveError('该举报类型仅支持驳回或处罚')
      return
    }
    if (decision === 'penalty') {
      const check = validateTextLength(penaltyReason, 10, 500, '处罚理由')
      if (!check.ok) {
        setResolveError(check.error)
        return
      }
    }
    if (resolveNote.trim()) {
      const noteCheck = validateTextLength(resolveNote, 1, 300, '处置备注')
      if (!noteCheck.ok) {
        setResolveError(noteCheck.error)
        return
      }
    }
    setConfirmOpen(true)
  }

  async function executeResolve() {
    if (!detail || resolving) return
    setResolving(true)
    setResolveError(null)
    try {
      await client.resolveReport(detail.targetType, detail.targetId, {
        decision,
        ...(decision === 'penalty'
          ? {
              penalty: {
                kind: penaltyKind,
                level: penaltyLevel,
                reason: penaltyReason.trim(),
              },
            }
          : {}),
        ...(resolveNote.trim() ? { note: resolveNote.trim() } : {}),
      })
      setConfirmOpen(false)
      setPageState((prev) =>
        prev
          ? {
              ...prev,
              items: prev.items.filter(
                (row) => !(row.targetType === detail.targetType && row.targetId === detail.targetId),
              ),
            }
          : prev,
      )
      setSelectedKey(null)
      setDetail(null)
      onRefreshStats()
      onToast('已处置')
    } catch (err) {
      setConfirmOpen(false)
      if (err instanceof AdminApiError && err.status === 409) {
        setResolveError('已有进行中的处罚，请先去用户管理解封后再重新处罚')
      } else {
        setResolveError(err instanceof Error ? err.message : '处置未成功，请重试')
      }
    } finally {
      setResolving(false)
    }
  }

  const statsCells = [
    { id: 'admin-stat-open', label: '待处理举报', value: stats ? `${stats.openTargets}` : '—', sub: stats ? `共 ${stats.openReports} 次` : '' },
    { id: 'admin-stat-appeals', label: '待处理申诉', value: stats ? `${stats.pendingAppeals}` : '—', sub: '' },
    { id: 'admin-stat-penalties', label: '进行中处罚', value: stats ? `${stats.activePenalties}` : '—', sub: '' },
    { id: 'admin-stat-today', label: '今日已处置', value: stats ? `${stats.handledToday}` : '—', sub: '' },
  ]

  return (
    <div className="flex min-h-dvh flex-col lg:flex-row">
      <div className="min-w-0 flex-1 px-4 py-5 lg:px-6 lg:py-6">
        <div className="mb-5">
          <AdminPageHeader headingRef={h1Ref} title="举报队列" description="按被举报目标自动聚合，只处理未结案项；方向键 ↑↓ 切换行，回车打开详情。" />
        </div>

        {/* 顶部四格统计 */}
        <section aria-label="后台概览指标" className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {statsCells.map((cell) => (
            <div
              key={cell.id}
              data-testid={cell.id}
              className="rounded-card border border-line bg-surface px-3.5 py-3"
            >
              <p className="text-xs text-text-secondary">{cell.label}</p>
              <div className="mt-1 flex items-baseline gap-1.5">
                <span className="text-lg font-semibold text-text tnum">{cell.value}</span>
                {cell.sub ? <span className="text-xs text-text-secondary tnum">{cell.sub}</span> : null}
              </div>
            </div>
          ))}
        </section>

        {/* 类型筛选 Tab（design-v1.3-6b 低 8：补方向键与 roving tabindex） */}
        <div
          role="tablist"
          aria-label="举报类型筛选"
          onKeyDown={(event) => {
            const idx = REPORT_FILTER_OPTIONS.findIndex((o) => o.key === filter)
            let next = -1
            if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = (idx + 1) % REPORT_FILTER_OPTIONS.length
            else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp')
              next = (idx - 1 + REPORT_FILTER_OPTIONS.length) % REPORT_FILTER_OPTIONS.length
            else if (event.key === 'Home') next = 0
            else if (event.key === 'End') next = REPORT_FILTER_OPTIONS.length - 1
            if (next < 0) return
            event.preventDefault()
            const picked = REPORT_FILTER_OPTIONS[next]
            if (!picked) return
            setFilter(picked.key)
            const tabs = event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')
            tabs[next]?.focus()
          }}
          className="mb-4 flex flex-wrap gap-1.5"
        >
          {REPORT_FILTER_OPTIONS.map((opt) => {
            const active = filter === opt.key
            return (
              <button
                key={opt.key}
                type="button"
                role="tab"
                aria-selected={active}
                tabIndex={active ? 0 : -1}
                data-testid={`report-filter-${opt.key}`}
                onClick={() => setFilter(opt.key)}
                className={cx(
                  'focus-ring inline-flex min-h-11 cursor-pointer items-center rounded-full px-3.5 text-xs transition-colors duration-micro',
                  active
                    ? 'border border-line-strong bg-surface font-medium text-text'
                    : 'bg-subtle text-text-secondary hover:text-text',
                )}
              >
                {opt.label}
              </button>
            )
          })}
        </div>

        {/* 列表主体 */}
        {loading ? (
          <ListSkeleton label="正在加载举报队列…" />
        ) : loadError ? (
          <div
            role="alert"
            data-testid="report-load-error"
            className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-line bg-surface p-4"
          >
            <p className="text-sm text-danger">{loadError}</p>
            <Button variant="secondary" onClick={() => setReloadTick((t) => t + 1)}>
              重试
            </Button>
          </div>
        ) : items.length === 0 ? (
          <EmptyState testId="report-empty" title="队列是空的" hint="新举报进来后按被举报目标聚合在这里；换个类型筛选看看。" />
        ) : (
          <div className="space-y-3">
            <ul
              data-testid="report-queue-list"
              className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface"
            >
              {items.map((item, idx) => {
                const isSelected =
                  selectedKey?.targetType === item.targetType && selectedKey?.targetId === item.targetId
                return (
                  <li key={`${item.targetType}:${item.targetId}`}>
                    <button
                      ref={(el) => {
                        rowRefs.current[idx] = el
                      }}
                      type="button"
                      data-testid="report-row"
                      data-target-type={item.targetType}
                      data-target-id={item.targetId}
                      onClick={() => void openReportDetail(item.targetType, item.targetId)}
                      onKeyDown={(e) => handleRowKeyDown(e, idx, item)}
                      className={cx(
                        'focus-ring-inset flex min-h-11 w-full cursor-pointer flex-col gap-1 px-4 py-3 text-left transition-colors duration-micro sm:flex-row sm:items-center sm:justify-between',
                        isSelected ? 'bg-subtle' : 'hover:bg-subtle',
                      )}
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span className="shrink-0 rounded-full border border-line-strong bg-bg px-2.5 py-0.5 text-xs font-medium text-text">
                          {REPORT_TARGET_LABELS[item.targetType]}
                        </span>
                        <span className="truncate text-sm text-text">
                          {sanitizeAdminDisplayText(item.preview) || `ID ${shortId(item.targetId)}`}
                        </span>
                      </div>
                      <div className="flex shrink-0 items-center gap-3 text-xs text-text-secondary tnum">
                        <span className="font-medium text-text">被举报 {item.reportCount} 次</span>
                        <span>首报 {formatAdminTime(item.firstAt)}</span>
                      </div>
                    </button>
                  </li>
                )
              })}
            </ul>

            {nextCursor ? (
              <div className="flex flex-col items-center gap-1 pt-1">
                {moreError ? <p className="text-xs text-danger">{moreError}</p> : null}
                <Button
                  variant="secondary"
                  disabled={loadingMore}
                  data-testid="report-load-more"
                  onClick={() => void handleLoadMore()}
                >
                  {loadingMore ? '加载中…' : moreError ? '重试' : '加载更多'}
                </Button>
              </div>
            ) : null}
          </div>
        )}
      </div>

      {/* 右侧 / 底部举报详情与处置面板 */}
      <DetailPanel
        open={selectedKey !== null}
        title={
          selectedKey ? `举报详情 · ${REPORT_TARGET_LABELS[selectedKey.targetType]}` : '举报详情'
        }
        testId="report-detail-panel"
        onClose={() => {
          setSelectedKey(null)
          setDetail(null)
        }}
      >
        {detailLoading ? (
          <p className="text-sm text-text-secondary">正在读取举报快照…</p>
        ) : detailError ? (
          <div role="alert" className="space-y-3">
            <p className="text-sm text-danger">{detailError}</p>
            {selectedKey ? (
              <Button
                variant="secondary"
                onClick={() => void openReportDetail(selectedKey.targetType, selectedKey.targetId)}
              >
                重试
              </Button>
            ) : null}
          </div>
        ) : detail ? (
          <div className="space-y-5">
            {isSingleMessageAuditTarget(detail.targetType) ? (
              <div
                role="note"
                data-testid="report-single-msg-audit-banner"
                className="flex items-start gap-2.5 rounded-card border border-line-strong bg-subtle px-3.5 py-2.5 text-xs text-text"
              >
                <ShieldAlert size={18} strokeWidth={1.5} className="mt-0.5 shrink-0 text-accent" aria-hidden />
                <div>
                  <p className="font-semibold">仅用于处理举报</p>
                  <p className="mt-0.5 text-text-secondary">
                    只展示被举报的那一条消息（不含前后对话上下文），每次查看均自动写入审计日志。
                  </p>
                </div>
              </div>
            ) : null}

            <section className="space-y-2.5">
              <h3 className="text-xs font-medium text-text-secondary">目标内容快照</h3>
              <TargetSnapshotBox client={client} detail={detail} onInspectUser={onInspectUser} onToast={onToast} />
              <TargetMediaPreview client={client} media={detail.media} />
            </section>

            {detail.activePenalty ? (
              <div className="rounded-card border border-line-strong bg-subtle px-3 py-2 text-xs text-danger">
                该目标作者已有进行中处罚：{formatPenaltyBrief(detail.activePenalty)}
              </div>
            ) : null}

            <section className="space-y-2">
              <h3 className="text-xs font-medium text-text-secondary">
                举报人记录（{detail.reporters.length} 条）
              </h3>
              <ul className="divide-y divide-line overflow-hidden rounded-card border border-line bg-bg">
                {detail.reporters.map((rep, i) => (
                  <li key={`${rep.userId}-${i}`} className="px-3.5 py-2.5 text-xs">
                    <div className="flex items-center justify-between text-text-secondary tnum">
                      <span className="font-medium text-text">
                        {rep.name} {rep.sliceId ? `(${rep.sliceId})` : `(${shortId(rep.userId)})`}
                      </span>
                      <span>{formatAdminTime(rep.createdAt)}</span>
                    </div>
                    <p className="mt-1 text-sm text-text">{sanitizeAdminDisplayText(rep.reason)}</p>
                  </li>
                ))}
              </ul>
            </section>

            <form onSubmit={handlePrepareResolve} className="space-y-4 border-t border-line pt-4" noValidate>
              <fieldset className="space-y-2">
                <legend className="text-xs font-medium text-text-secondary">选择处置方式</legend>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <button
                    type="button"
                    data-testid="resolve-choice-dismiss"
                    aria-pressed={decision === 'dismiss'}
                    onClick={() => {
                      setDecision('dismiss')
                      setResolveError(null)
                    }}
                    className={cx(
                      'focus-ring min-h-11 cursor-pointer rounded-card border px-3 text-sm font-medium',
                      decision === 'dismiss'
                        ? 'border-line-strong bg-subtle text-text'
                        : 'border-line bg-bg text-text-secondary hover:text-text',
                    )}
                  >
                    驳回举报
                  </button>

                  {canRemoveReportTarget(detail.targetType) ? (
                    <button
                      type="button"
                      data-testid="resolve-choice-remove"
                      aria-pressed={decision === 'remove'}
                      onClick={() => {
                        setDecision('remove')
                        setResolveError(null)
                      }}
                      className={cx(
                        'focus-ring min-h-11 cursor-pointer rounded-card border px-3 text-sm font-medium',
                        decision === 'remove'
                          ? 'border-line-strong bg-subtle text-text'
                          : 'border-line bg-bg text-text-secondary hover:text-text',
                      )}
                    >
                      隐藏内容
                    </button>
                  ) : null}

                  <button
                    type="button"
                    data-testid="resolve-choice-penalty"
                    aria-pressed={decision === 'penalty'}
                    onClick={() => {
                      setDecision('penalty')
                      setResolveError(null)
                    }}
                    className={cx(
                      'focus-ring min-h-11 cursor-pointer rounded-card border px-3 text-sm font-medium',
                      decision === 'penalty'
                        ? 'border-line-strong bg-subtle text-text'
                        : 'border-line bg-bg text-text-secondary hover:text-text',
                    )}
                  >
                    处罚账号
                  </button>
                </div>
              </fieldset>

              {decision === 'penalty' ? (
                <div className="space-y-3 rounded-card border border-line bg-bg p-3.5" data-testid="resolve-penalty-fields">
                  <div className="grid grid-cols-2 gap-2">
                    {(['mute', 'ban'] as const).map((k) => (
                      <button
                        key={k}
                        type="button"
                        data-testid={`resolve-penalty-kind-${k}`}
                        aria-pressed={penaltyKind === k}
                        onClick={() => {
                          setPenaltyKind(k)
                          setPenaltyLevel(defaultLevelForKind(k))
                        }}
                        className={cx(
                          'focus-ring min-h-11 cursor-pointer rounded-card border px-3 text-sm font-medium',
                          penaltyKind === k
                            ? 'border-line-strong bg-surface text-text'
                            : 'border-line bg-subtle text-text-secondary',
                        )}
                      >
                        {k === 'mute' ? '禁言（限制发言）' : '封禁（全端踢线）'}
                      </button>
                    ))}
                  </div>

                  <div>
                    <label htmlFor="resolve-penalty-level" className="mb-1 block text-xs text-text-secondary">
                      处罚阶梯
                    </label>
                    <select
                      id="resolve-penalty-level"
                      data-testid="resolve-penalty-level"
                      value={penaltyLevel}
                      onChange={(e) => setPenaltyLevel(Number(e.target.value) as PenaltyLevel)}
                      className="focus-ring h-11 w-full rounded-card border border-line bg-surface px-3 text-sm text-text outline-none"
                    >
                      {([1, 2, 3, 4] as const).map((lv) => (
                        <option key={lv} value={lv}>
                          {PENALTY_LEVEL_LABELS[lv]}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label htmlFor="resolve-penalty-reason" className="mb-1 block text-xs text-text-secondary">
                      处罚理由（必填，10–500 字）
                    </label>
                    <textarea
                      id="resolve-penalty-reason"
                      data-testid="resolve-penalty-reason"
                      rows={3}
                      enterKeyHint="enter"
                      maxLength={500}
                      placeholder="写清楚违规事实，便于审计与用户申诉核对"
                      value={penaltyReason}
                      onChange={(e) => setPenaltyReason(e.target.value)}
                      className="focus-ring w-full rounded-card border border-line bg-surface p-3 text-base text-text outline-none"
                    />
                  </div>
                </div>
              ) : null}

              <div>
                <label htmlFor="resolve-note" className="mb-1 block text-xs text-text-secondary">
                  内部备注（选填，≤300 字）
                </label>
                <input
                  id="resolve-note"
                  type="text"
                  data-testid="resolve-note-input"
                  enterKeyHint="done"
                  maxLength={300}
                  placeholder="可选内部处置说明"
                  value={resolveNote}
                  onChange={(e) => setResolveNote(e.target.value)}
                  className="focus-ring h-11 w-full rounded-card bg-subtle px-3 text-base text-text outline-none"
                />
              </div>

              {resolveError ? (
                <p role="alert" data-testid="resolve-inline-error" className="text-xs text-danger">
                  {resolveError}
                </p>
              ) : null}

              <Button
                type="submit"
                variant={decision === 'dismiss' ? 'primary' : 'danger'}
                data-testid="resolve-submit-btn"
                className="w-full"
              >
                {decision === 'dismiss'
                  ? '驳回举报'
                  : decision === 'remove'
                    ? '隐藏该内容'
                    : '处罚并下架'}
              </Button>
            </form>
          </div>
        ) : null}
      </DetailPanel>

      <ConfirmDialog
        open={confirmOpen}
        title={
          decision === 'dismiss'
            ? '确认驳回这组举报？'
            : decision === 'remove'
              ? '确认隐藏下架该内容？'
              : '确认对该账号执行处罚？'
        }
        description={
          decision === 'dismiss'
            ? '驳回后该目标下的未处理举报将标记为已驳回，原内容保持不变。'
            : decision === 'remove'
              ? '确认后内容将立即对其他用户隐藏（活跃信号将结束并释放名额）。'
              : `将执行「${penaltyKind === 'mute' ? '禁言' : '封禁'} · ${PENALTY_LEVEL_LABELS[penaltyLevel]}」，若是封禁将立即吊销全端会话并踢下线。`
        }
        confirmLabel={
          decision === 'dismiss' ? '确认驳回' : decision === 'remove' ? '确认隐藏' : '确认处罚'
        }
        danger={decision !== 'dismiss'}
        busy={resolving}
        onCancel={() => setConfirmOpen(false)}
        onConfirm={() => void executeResolve()}
      />
    </div>
  )
}
