import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { ChevronLeft, CloudOff, FileQuestion, MapPin } from 'lucide-react'
import { toast } from 'sonner'
import { clsx as cx } from 'clsx'
import { DataError, data, type PostView } from '@/data'
import { storage } from '@/app/storage'
import { removeLocalPost, restoreLocalPostsOnce } from '@/app/plaza/localPosts'
import { PostCarousel } from '@/app/plaza/PostCarousel'
import { carouselWidth, spokenDuration } from '@/app/plaza/postLayout'
import { plazaSession, syncDemoPosts } from '@/app/plaza/plazaSession'
import { TextCover } from '@/app/plaza/TextCover'
import { PostVideoPlayer } from '@/app/plaza/PostVideoPlayer'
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

/**
 * 帖子详情（`/plaza/:postId`，DATA §20.5）：普通页面而不是覆盖层，地址能直接打开和分享；
 * 从广场点进来，返回键回到列表原来的位置（plazaSession.returnTo）。
 * 图片轮播（视频帖是原生播放器；都没有时是同尺寸的文字封面）→ 标题 → 正文 → 话题、地点、时间 → 自己的帖子底部有「删除」（原地二次确认）。本轮没有任何互动按钮。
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

  const post = detail.status === 'ready' ? detail.post : null

  return (
    <article
      data-testid="post-detail"
      data-post-id={postId}
      aria-busy={detail.status === 'loading'}
      // 手机上底部留出「发起」浮钮的位置（48 + 间距 + 安全区余量），自己帖子的「删除」不被压住
      className="pb-24 md:pb-0"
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
        <PostBody post={detail.post} onDeleted={() => navigate('/plaza', { replace: true })} />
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

function PostBody({ post, onDeleted }: { post: PostView; onDeleted: () => void }) {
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
          {post.likeCount > 0 ? <span className="tnum">{post.likeCount} 人有同感</span> : null}
        </p>

        {post.isMine ? <DeleteSection post={post} onDeleted={onDeleted} /> : null}
      </div>
    </>
  )
}

/** 自己的帖子：点「删除」原地展开二次确认（同「结束」信号的样式），焦点移到「先不」 */
function DeleteSection({ post, onDeleted }: { post: PostView; onDeleted: () => void }) {
  const { visitorId } = useShell()
  const [confirming, setConfirming] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const deleteRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (confirming) cancelRef.current?.focus()
  }, [confirming])

  async function confirmDelete() {
    if (deleting) return
    setDeleting(true)
    try {
      await data.deletePost(visitorId, post.id)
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
    <section aria-label="我的帖子" className="mt-6 border-t border-line pt-3" data-testid="post-owner">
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
