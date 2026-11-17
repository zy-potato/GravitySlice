import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { ChevronLeft, CloudOff, FileQuestion, MapPin } from 'lucide-react'
import { toast } from 'sonner'
import { clsx as cx } from 'clsx'
import { DataError, data, type PostView } from '@/data'
import { storage } from '@/app/storage'
import { persistPostMarks, removeLocalPost, restoreLocalPostsOnce } from '@/app/plaza/localPosts'
import { PostActionBar } from '@/app/plaza/PostActions'
import { PostCarousel } from '@/app/plaza/PostCarousel'
import { carouselWidth, firstLine, postPath, spokenDuration } from '@/app/plaza/postLayout'
import { plazaSession, syncDemoPosts } from '@/app/plaza/plazaSession'
import { TextCover } from '@/app/plaza/TextCover'
import { PostVideoPlayer } from '@/app/plaza/PostVideoPlayer'
import { usePostToggles, type PostPatch } from '@/app/plaza/usePostToggles'
import { SafetyDrawer, type SafetyTarget } from '@/app/shell/SafetyDrawer'
import { useShell } from '@/app/shell/ShellContext'
import { Button } from '@/components/Button'
import { DemoBadge } from '@/components/DemoBadge'
import { EmptyState } from '@/components/EmptyState'
import { formatActivityAgo, formatRecordTime } from '@/components/format'
import { SliceIcon } from '@/components/SliceIcon'
import { sliceMeta } from '@/components/slices'
import { useNow } from '@/components/useNow'
import { VisitorAvatar } from '@/components/VisitorAvatar'

type Detail =
  | { status: 'loading' }
  | { status: 'error'; reason: string }
  | { status: 'missing' }
  | { status: 'ready'; post: PostView }

function reasonOf(error: unknown, fallback: string): string {
  return error instanceof DataError ? error.reason : fallback
}

const press = 'transition-transform duration-press ease-soft active:scale-[0.97]'

/** 会话里记着的广场列表：按帖子改（同感、收藏）或去掉（举报、拉黑），回到广场时不闪回旧状态 */
function patchSessionList(change: (items: PostView[]) => PostView[]) {
  if (plazaSession.lastList) plazaSession.lastList = { ...plazaSession.lastList, items: change(plazaSession.lastList.items) }
}

/**
 * 帖子详情（`/plaza/:postId`，DATA §20.5）：普通页面而不是覆盖层，地址能直接打开和分享；
 * 从广场点进来，返回键回到列表原来的位置（plazaSession.returnTo）。
 * 图片轮播（视频帖是自制播放器；都没有时是同尺寸的文字封面）→ 标题 → 正文 → 话题、地点、时间 → 操作条（同感、收藏、分享、更多，DATA §25.3）
 * 自己的帖子在元信息下面、操作条之上有「删除」（原地二次确认）。操作条始终是页面最后一个元素、贴在视口底部：
 * 手机上外壳在这页收起标签栏与「发起」；≥768 也贴底，范围只在中间这一栏，滚到底回到元信息下面。
 */
export function PostDetailPage() {
  const { postId = '' } = useParams()
  const { visitorId, location } = useShell()
  const originCityId = location.origin?.city?.id ?? null
  const navigate = useNavigate()
  const routeState = useLocation().state as { fromPlaza?: boolean } | null
  const [detail, setDetail] = useState<Detail>({ status: 'loading' })
  const [reloadTick, setReloadTick] = useState(0)

  // 刚发完就点进自己的帖子：收起「帖子发好了」，不盖住轮播右上角的页码
  useEffect(() => {
    toast.dismiss('post-published')
  }, [])

  useEffect(() => {
    let alive = true
    restoreLocalPostsOnce(visitorId)
      .then(() => {
        syncDemoPosts(originCityId, storage.getDemoHidden())
        return data.getPost(visitorId, postId)
      })
      .then(
        (post) => {
          if (alive) setDetail(post ? { status: 'ready', post } : { status: 'missing' })
        },
        (error: unknown) => {
          if (alive) setDetail({ status: 'error', reason: reasonOf(error, '网络开小差了，请稍后重试') })
        },
      )
    return () => {
      alive = false
    }
  }, [visitorId, postId, originCityId, reloadTick])

  function goBack() {
    // 站内点进来的回上一页（列表还在原处）；直接打开链接的回广场
    if (routeState?.fromPlaza) navigate(-1)
    else navigate('/plaza')
  }

  /** 举报或拉黑之后：这篇对本人已不可见，退回来的地方（广场或「我的」列表），直接打开链接的回广场 */
  function leave() {
    if (routeState?.fromPlaza) navigate(-1)
    else navigate('/plaza', { replace: true })
  }

  const patchPost = useCallback((id: string, patch: PostPatch) => {
    setDetail((prev) => (prev.status === 'ready' && prev.post.id === id ? { ...prev, post: patch(prev.post) } : prev))
    patchSessionList((items) => items.map((item) => (item.id === id ? patch(item) : item)))
  }, [])

  const post = detail.status === 'ready' ? detail.post : null

  return (
    <article
      data-testid="post-detail"
      data-post-id={postId}
      aria-busy={detail.status === 'loading'}
      // 手机上这页没有标签栏与「发起」，贴底的是操作条（自带安全区）：整页至少一屏高，内容短时操作条也落在底部。
      // 加载、出错时没有操作条，底部留一点空
      className={cx(
        'flex min-h-dvh flex-col md:block md:min-h-0',
        detail.status !== 'ready' && 'pb-[calc(24px+env(safe-area-inset-bottom)+var(--site-badge-reserve))] md:pb-0',
      )}
    >
      <header className="sticky top-0 z-20 flex h-14 items-center gap-2 border-b border-line bg-bg pr-4 pl-2">
        <button
          type="button"
          onClick={goBack}
          aria-label="返回广场"
          data-testid="post-back"
          className={cx(
            'focus-ring flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-card text-text',
            press,
          )}
        >
          <ChevronLeft size={20} strokeWidth={1.5} aria-hidden />
        </button>
        {post ? <VisitorAvatar seed={post.author.avatarSeed} size={32} /> : null}
        <h1 tabIndex={-1} className="min-w-0 truncate text-base font-semibold outline-none">
          {post ? (
            <>
              {post.author.name}
              <span className="sr-only">的帖子</span>
            </>
          ) : (
            '帖子'
          )}
        </h1>
        {post?.isDemo ? <DemoBadge /> : null}
      </header>

      {detail.status === 'loading' ? (
        <DetailSkeleton />
      ) : detail.status === 'error' ? (
        <div className="px-4 pt-4">
          <div className="rounded-card bg-surface">
            <EmptyState
              icon={CloudOff}
              title="帖子没打开"
              description={detail.reason}
              action={
                <Button
                  variant="secondary"
                  className="px-6"
                  onClick={() => {
                    setDetail({ status: 'loading' })
                    setReloadTick((tick) => tick + 1)
                  }}
                >
                  重试
                </Button>
              }
            />
          </div>
        </div>
      ) : detail.status === 'missing' ? (
        <div className="px-4 pt-4" data-testid="post-missing">
          <div className="rounded-card bg-surface">
            <EmptyState
              icon={FileQuestion}
              titleClassName="break-keep"
              title="这篇帖子不在了"
              description="可能已经被删除，或者它只存在发帖人自己的设备上。"
              action={
                <Button variant="secondary" className="px-6" onClick={() => navigate('/plaza', { replace: true })}>
                  回到广场
                </Button>
              }
            />
          </div>
        </div>
      ) : (
        <PostBody
          post={detail.post}
          onPatch={patchPost}
          onDeleted={() => navigate('/plaza', { replace: true })}
          onGone={leave}
        />
      )}
    </article>
  )
}

/** 发帖时间：「刚刚 / n 分钟前 / n 小时前 / 11月8日」，悬停看完整时刻；只有这一小块跟着共享时钟刷新 */
function PostTime({ iso }: { iso: string }) {
  const now = useNow()
  return (
    <time dateTime={iso} title={formatRecordTime(iso, now)} className="tnum">
      {formatActivityAgo(iso, now)}
    </time>
  )
}

function PostBody({
  post,
  onPatch,
  onDeleted,
  onGone,
}: {
  post: PostView
  onPatch: (postId: string, patch: PostPatch) => void
  onDeleted: () => void
  /** 举报或拉黑成功：这篇对本人不再可见 */
  onGone: () => void
}) {
  const { visitorId } = useShell()
  const { toggleLike, toggleFavorite } = usePostToggles(visitorId, onPatch)
  const [safetyOpen, setSafetyOpen] = useState(false)
  /** 剪贴板用不了时给出的地址，可手动复制 */
  const [manualUrl, setManualUrl] = useState<string | null>(null)
  const shareRef = useRef<HTMLButtonElement>(null)
  const caption = post.title ?? firstLine(post.text)
  const target: SafetyTarget = {
    kind: 'post',
    name: post.author.name,
    avatarSeed: post.author.avatarSeed,
    isDemo: post.isDemo,
    message: caption ? [...caption].slice(0, 24).join('') : undefined,
    visitorId: post.author.id,
    postId: post.id,
  }

  async function share() {
    const url = `${window.location.origin}${postPath(post.id)}`
    try {
      // 有 navigator.share 也不调，统一复制（DATA §25.3）；不安全的上下文里 clipboard 不存在，同样走下面的手动复制
      await navigator.clipboard.writeText(url)
      setManualUrl(null)
      toast.success('链接已复制', {
        id: 'post-share',
        // 自己发的帖子只在本机：别人打开是「这篇帖子不在了」，先说清楚
        description: post.isMine ? '这条帖子只存在这台设备上，别人暂时打不开' : undefined,
        style: post.isMine ? { borderRadius: 'var(--radius-card)' } : undefined,
        classNames: { description: 'text-xs! text-text-secondary!' },
      })
    } catch {
      setManualUrl(url)
    }
  }

  return (
    <>
      <div className="md:px-4 md:pt-4">
        {post.video ? (
          <PostVideoPlayer
            key={post.id}
            video={post.video}
            aspect={post.aspect}
            label={`${post.author.name}的视频，时长 ${spokenDuration(post.video.durationMs)}`}
          />
        ) : post.images.length > 0 ? (
          <PostCarousel
            images={post.images}
            aspect={post.aspect}
            label={`${post.author.name}的图片，共 ${post.images.length} 张`}
          />
        ) : (
          // 文字帖：同尺寸的文字封面，宽度规则与 3:4 轮播一致；字在下面的标题与正文里都有，封面不进读屏
          <TextCover post={post} className="mx-auto md:rounded-card" style={{ width: carouselWidth('3:4') }} />
        )}
      </div>

      <div className="px-4 pt-4">
        {post.title ? (
          <h2 data-testid="post-title" className="text-lg font-semibold break-words text-pretty">
            {post.title}
          </h2>
        ) : null}
        {post.text ? (
          <p data-testid="post-text" className={cx('text-base break-words whitespace-pre-wrap', post.title && 'mt-2')}>
            {post.text}
          </p>
        ) : null}

        <p className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-text-secondary" data-testid="post-meta">
          {post.slice ? (
            <span className="inline-flex items-center gap-1">
              <SliceIcon slice={post.slice} size={16} />
              {sliceMeta(post.slice).name}
            </span>
          ) : null}
          {post.placeLabel ? (
            <span className="inline-flex min-w-0 items-center gap-1">
              <MapPin size={16} strokeWidth={1.5} className="shrink-0" aria-hidden />
              <span className="min-w-0 break-words">{post.placeLabel}</span>
            </span>
          ) : null}
          <PostTime iso={post.createdAt} />
        </p>
        {post.isMine ? <DeleteSection post={post} onDeleted={onDeleted} /> : null}
      </div>

      {/* 手机：内容短时把操作条推到底 */}
      <div aria-hidden className="flex-1 md:hidden" />

      <PostActionBar
        liked={post.liked}
        likeCount={post.likeCount}
        favorited={post.favorited}
        onLike={() => void toggleLike(post)}
        onFavorite={() => void toggleFavorite(post)}
        onShare={() => void share()}
        onMore={post.isMine ? undefined : () => setSafetyOpen(true)}
        shareRef={shareRef}
        className={cx(
          // 贴底一条，实底 + 顶部分隔线，底部让出安全区与站点标识，第一个图标与正文左边对齐。
          // sticky 的范围是 article：≥768 只贴在中间这一栏里，滚到底回到元信息下面，不盖正文末尾
          'sticky bottom-0 z-20 mt-4 border-t border-line bg-bg px-1 pt-1 pb-[calc(4px+env(safe-area-inset-bottom)+var(--site-badge-reserve))]',
          'md:pb-[calc(4px+var(--site-badge-reserve))]',
        )}
      >
        {manualUrl ? (
          <ManualCopy
            url={manualUrl}
            isMine={post.isMine}
            onClose={() => {
              setManualUrl(null)
              requestAnimationFrame(() => shareRef.current?.focus())
            }}
          />
        ) : null}
      </PostActionBar>

      <SafetyDrawer
        open={safetyOpen}
        onOpenChange={setSafetyOpen}
        target={target}
        onReported={() => {
          patchSessionList((items) => items.filter((item) => item.id !== post.id))
          onGone()
        }}
        onBlocked={() => {
          patchSessionList((items) => items.filter((item) => item.author.id !== post.author.id))
          onGone()
        }}
      />
    </>
  )
}

/** 剪贴板用不了（不安全的上下文、浏览器拒绝）：把地址放进只读输入框，聚焦即全选，手动复制 */
function ManualCopy({ url, isMine, onClose }: { url: string; isMine: boolean; onClose: () => void }) {
  const inputRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [url])
  return (
    <div className="state-in px-3 pt-2 pb-1" data-testid="post-share-manual">
      <label htmlFor="post-share-url" className="block text-xs text-text-secondary text-pretty">
        没能自动复制，长按或全选下面的地址复制
      </label>
      {isMine ? (
        <p className="mt-1 text-xs text-text-secondary text-pretty" data-testid="post-share-local-note">
          这条帖子只存在这台设备上，别人暂时打不开
        </p>
      ) : null}
      <div className="mt-1 flex items-center gap-2">
        <input
          ref={inputRef}
          id="post-share-url"
          readOnly
          value={url}
          onFocus={(event) => event.currentTarget.select()}
          className="focus-ring h-11 min-w-0 flex-1 rounded-card bg-subtle px-3 text-sm outline-none"
        />
        <Button variant="text" onClick={onClose}>
          好了
        </Button>
      </div>
    </div>
  )
}

/**
 * 自己的帖子：点「删除」原地展开二次确认（同「结束」信号的样式），焦点移到「先不」。
 * 这一段在贴底的操作条正上方：展开后变高的部分会落到操作条后面，所以展开时把整段滚到操作条之上（scroll-mb 让出操作条的高度）
 */
function DeleteSection({ post, onDeleted }: { post: PostView; onDeleted: () => void }) {
  const { visitorId } = useShell()
  const [confirming, setConfirming] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const deleteRef = useRef<HTMLButtonElement>(null)
  const sectionRef = useRef<HTMLElement>(null)

  useEffect(() => {
    if (!confirming) return
    cancelRef.current?.focus({ preventScroll: true })
    sectionRef.current?.scrollIntoView({ block: 'nearest' })
  }, [confirming])

  async function confirmDelete() {
    if (deleting) return
    setDeleting(true)
    try {
      await data.deletePost(visitorId, post.id)
      // 数据层连带删了这篇的同感、收藏记录（DATA §25.1）：本机保留的那份跟着更新
      void persistPostMarks(visitorId)
      const cleared = await removeLocalPost(post)
      if (plazaSession.lastList) {
        plazaSession.lastList = {
          ...plazaSession.lastList,
          items: plazaSession.lastList.items.filter((item) => item.id !== post.id),
        }
      }
      plazaSession.returnTo = null
      toast(cleared ? '帖子已删除' : '帖子已删除，但这台设备上的副本没清掉，刷新后可能还会出现', { id: 'post-deleted' })
      onDeleted()
    } catch (error) {
      toast.error(reasonOf(error, '没删掉，请稍后重试'), { id: 'post-deleted' })
      setDeleting(false)
    }
  }

  return (
    <section
      ref={sectionRef}
      aria-label="我的帖子"
      // 操作条 53 + 安全区 + 站点标识，再留 16
      className="mt-3 scroll-mb-[calc(69px+env(safe-area-inset-bottom)+var(--site-badge-reserve))]"
      data-testid="post-owner"
    >
      {confirming ? (
        <div className="state-in">
          <p className="text-xs text-text-secondary text-pretty">删除这篇帖子？{post.video ? '视频' : '图片'}也会从这台设备上删掉，删了找不回来。</p>
          <div className="mt-2 flex justify-end gap-2">
            <Button
              ref={cancelRef}
              variant="text"
              onClick={() => {
                setConfirming(false)
                requestAnimationFrame(() => deleteRef.current?.focus())
              }}
            >
              先不
            </Button>
            <Button
              variant="danger"
              className="px-6"
              data-testid="post-delete-confirm"
              aria-disabled={deleting || undefined}
              onClick={() => void confirmDelete()}
            >
              {deleting ? '正在删除…' : '确定删除'}
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex items-center justify-between gap-3">
          <p className="text-xs text-text-secondary">这篇是你发的，只存在这台设备上。</p>
          <Button
            ref={deleteRef}
            variant="text"
            className="text-danger!"
            data-testid="post-delete"
            onClick={() => setConfirming(true)}
          >
            删除
          </Button>
        </div>
      )}
    </section>
  )
}

function DetailSkeleton() {
  return (
    <div role="status" aria-label="正在打开帖子" className="animate-pulse">
      <div className="md:px-4 md:pt-4">
        <div className="mx-auto aspect-[3/4] bg-subtle md:rounded-card" style={{ width: carouselWidth('3:4') }} />
      </div>
      <div className="flex flex-col gap-2 px-4 pt-4">
        <span className="h-4 w-4/5 rounded-full bg-subtle" />
        <span className="h-4 w-3/5 rounded-full bg-subtle" />
        <span className="mt-2 h-3 w-1/3 rounded-full bg-subtle" />
      </div>
    </div>
  )
}
