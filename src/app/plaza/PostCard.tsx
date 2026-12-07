import { memo, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Heart, Maximize2, Play } from 'lucide-react'
import { clsx as cx } from 'clsx'
import type { PostImage, PostView, SocialRelation } from '@/data'
import {
  ASPECT_CSS,
  firstLine,
  focalPosition,
  formatDuration,
  postPath,
  spokenDuration,
  useWideLayout,
} from '@/app/plaza/postLayout'
import { CardLikeButton } from '@/app/plaza/PostActions'
import { PostPicture } from '@/app/plaza/PostPicture'
import { TextCover } from '@/app/plaza/TextCover'
import { DemoBadge, QuietTag } from '@/components/DemoBadge'
import { GsEmojiText, gsEmojiToPlain } from '@/components/gsEmojiText'
import { RelationBadges } from '@/components/RelationBadges'
import { MediaViewer, PostQuickMenuSheet } from '@/app/lazySheets'
import { openMediaViewer, snapshotOriginRect } from '@/components/mediaViewerBus'
import { prefersReducedMotion } from '@/components/motionPreference'
import { VisitorAvatar } from '@/components/VisitorAvatar'

/** D1：非媒体区双击判定窗口（ms）与单击延迟导航等待（仅限非媒体区，媒体区零延迟） */
const DOUBLE_TAP_WINDOW_MS = 280
const BODY_SINGLE_TAP_DELAY_MS = 230
/** C1：长按快捷菜单判定时长（ms）与允许手指抖动半径（px） */
const LONG_PRESS_MS = 480
const LONG_PRESS_MOVE_PX = 10

/** 叠在图片上的小标签（演示、张数）：深色半透明实底 + 白字，任何照片上都读得清，不用毛玻璃 */
export function MediaBadge({ className, children, testId }: { className?: string; children: ReactNode; testId?: string }) {
  return (
    <span
      data-testid={testId}
      className={cx(
        'inline-flex h-5 items-center rounded-full bg-black/55 px-2 text-xs leading-none text-white',
        className,
      )}
    >
      {children}
    </span>
  )
}

export type FeedLayout = 'masonry' | 'grid'

/**
 * 帖子卡片（DESIGN §8 广场，卡片统一标准）：整张是去详情的链接，结构固定为
 * 封面 → 标题或正文首行（最多两行）→ 头像代号 + 同感。
 * 同感是盖在底行右端的独立按钮（DATA §25.3，不进详情）：链接里不能嵌按钮，所以链接与按钮是同一个外框里的兄弟，
 * 底行里放一个等宽的隐形占位给按钮让出位置；按压缩放挂在外框上（按链接时整张一起缩，按同感时只缩按钮）。
 * - 封面：有图时是第一张图（masonry 按帖子比例 3:4 / 1:1 / 4:3、grid 统一 3:4，一律 cover）；
 *   视频帖是封面帧（同样按比例 cover，再按焦点摆），右上角是时长，卡片上不播放；
 *   都没有时是固定 3:4 的文字封面（TextCover），和图片卡同宽同高
 * - 封面下那行：有标题显示标题，没有就用正文首行；只有图时这一行在 masonry 里不占位
 * 「演示」固定在封面左上角：图片封面上是深色 MediaBadge，文字封面上是描边 DemoBadge（纸色底上更安静）。
 * 读屏名自己拼（演示、标题或首行前 40 字、作者、张数、同感数），不让长帖整篇念出来；封面本身 aria-hidden。
 */
export const PostCard = memo(function PostCard({
  post,
  layout,
  fresh = false,
  eager = false,
  relation,
  onOpen,
  onToggleLike,
  onLongPress,
  showViews = false,
}: {
  post: PostView
  layout: FeedLayout
  /** 作者在「我的帖子」里看浏览数（DATA §38.5）：只有 viewCount 不为 null（作者本人）时才有数 */
  showViews?: boolean
  /** 刚发出的那一张：挂上时 200ms 淡入放大 */
  fresh?: boolean
  /** 首屏的封面：不懒加载 */
  eager?: boolean
  /** 当前查看者与作者的双层关系（搭子 / 互关） */
  relation?: SocialRelation
  onOpen?: (postId: string) => void
  /** 点同感：不传就只展示数量（没有按钮） */
  onToggleLike?: (post: PostView) => void
  /** C1：长按卡片或键盘菜单键唤起快捷操作菜单 */
  onLongPress?: (post: PostView) => void
}) {
  const navigate = useNavigate()
  const coverRef = useRef<HTMLSpanElement>(null)
  const bodyRef = useRef<HTMLSpanElement>(null)
  // D1：非媒体区双击点赞状态（仅非媒体区启用，媒体区单击零延迟直进详情或看图）
  const lastBodyTapRef = useRef(0)
  const singleTapTimerRef = useRef<number | null>(null)
  const burstTimerRef = useRef<number | null>(null)
  const [burstKey, setBurstKey] = useState(0)
  // C1：长按快捷菜单状态
  const longPressTimerRef = useRef<number | null>(null)
  const longPressOriginRef = useRef<{ x: number; y: number } | null>(null)
  const longPressPointerTypeRef = useRef<string>('mouse')
  const longPressFiredRef = useRef(false)
  const longPressResetTimerRef = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (singleTapTimerRef.current !== null) clearTimeout(singleTapTimerRef.current)
      if (burstTimerRef.current !== null) clearTimeout(burstTimerRef.current)
      if (longPressTimerRef.current !== null) clearTimeout(longPressTimerRef.current)
      if (longPressResetTimerRef.current !== null) clearTimeout(longPressResetTimerRef.current)
    }
  }, [])

  function clearLongPressTimer() {
    if (longPressTimerRef.current !== null) {
      clearTimeout(longPressTimerRef.current)
      longPressTimerRef.current = null
    }
    longPressOriginRef.current = null
  }

  function triggerDoubleLike() {
    if (!onToggleLike) return
    if (!post.liked) onToggleLike(post)
    // design-v1.4-6b M-1：减弱动效下不挂心形圆标（避免静态滞留遮字），由底行 CardLikeButton 实心即时反馈
    if (prefersReducedMotion()) return
    setBurstKey((n) => n + 1)
    if (burstTimerRef.current !== null) clearTimeout(burstTimerRef.current)
    burstTimerRef.current = window.setTimeout(() => {
      burstTimerRef.current = null
      setBurstKey(0)
    }, 520)
  }

  function handlePointerDown(event: PointerEvent<HTMLAnchorElement>) {
    if (!onLongPress) return
    if (event.button !== 0 && event.pointerType === 'mouse') return
    clearLongPressTimer()
    longPressFiredRef.current = false
    longPressPointerTypeRef.current = event.pointerType
    longPressOriginRef.current = { x: event.clientX, y: event.clientY }
    void PostQuickMenuSheet.preload()
    longPressTimerRef.current = window.setTimeout(() => {
      longPressTimerRef.current = null
      longPressOriginRef.current = null
      longPressFiredRef.current = true
      if (singleTapTimerRef.current !== null) {
        clearTimeout(singleTapTimerRef.current)
        singleTapTimerRef.current = null
      }
      if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
        try {
          navigator.vibrate(10)
        } catch {
          // 忽略无权限或不支持震动的环境
        }
      }
      onLongPress(post)
    }, LONG_PRESS_MS)
  }

  function handlePointerMove(event: PointerEvent<HTMLAnchorElement>) {
    const origin = longPressOriginRef.current
    if (!origin) return
    if (Math.hypot(event.clientX - origin.x, event.clientY - origin.y) > LONG_PRESS_MOVE_PX) {
      clearLongPressTimer()
    }
  }

  function handlePointerEnd() {
    clearLongPressTimer()
    if (longPressFiredRef.current) {
      if (longPressResetTimerRef.current !== null) clearTimeout(longPressResetTimerRef.current)
      longPressResetTimerRef.current = window.setTimeout(() => {
        longPressResetTimerRef.current = null
        longPressFiredRef.current = false
      }, 400)
    }
  }

  function handleLinkClick(event: MouseEvent<HTMLAnchorElement>) {
    if (longPressFiredRef.current) {
      event.preventDefault()
      longPressFiredRef.current = false
      return
    }
    // D1：仅在点击落于非媒体区（标题/作者信息区）且普通鼠标/触屏点击时识别双击；
    // 媒体区（封面图/视频/文字封面）、修饰键新开页、键盘回车（detail === 0）保持 0ms 零延迟。
    const inBody = bodyRef.current !== null && bodyRef.current.contains(event.target as Node)
    if (
      onToggleLike &&
      inBody &&
      event.detail > 0 &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.shiftKey &&
      !event.altKey
    ) {
      event.preventDefault()
      const nowMs = Date.now()
      const isDoubleTap = event.detail >= 2 || nowMs - lastBodyTapRef.current <= DOUBLE_TAP_WINDOW_MS
      if (isDoubleTap) {
        lastBodyTapRef.current = 0
        if (singleTapTimerRef.current !== null) {
          clearTimeout(singleTapTimerRef.current)
          singleTapTimerRef.current = null
        }
        triggerDoubleLike()
        return
      }
      lastBodyTapRef.current = nowMs
      if (singleTapTimerRef.current !== null) clearTimeout(singleTapTimerRef.current)
      singleTapTimerRef.current = window.setTimeout(() => {
        singleTapTimerRef.current = null
        lastBodyTapRef.current = 0
        onOpen?.(post.id)
        navigate(postPath(post.id), { state: { fromPlaza: true } })
      }, BODY_SINGLE_TAP_DELAY_MS)
      return
    }
    onOpen?.(post.id)
  }

  function handleLinkKeyDown(event: KeyboardEvent<HTMLAnchorElement>) {
    if (!onLongPress) return
    if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) {
      event.preventDefault()
      void PostQuickMenuSheet.preload()
      onLongPress(post)
    }
  }
  const video = post.video
  // 视频帖的封面帧没有单独记宽高，与视频画面同比例，借视频的宽高给 <img>
  const cover: PostImage | undefined = video
    ? { ref: video.posterRef, width: video.width, height: video.height }
    : post.images[0]
  const caption = post.title ?? firstLine(post.text)
  const grid = layout === 'grid'
  const hasBadges = Boolean(relation && (relation.isBuddy || relation.isMutual))
  const label = [
    post.isDemo ? '演示' : null,
    post.featured ? '引力精选' : null,
    // 截断处的标点去掉，免得后面接分隔符读成「。，」
    [...gsEmojiToPlain(caption)].slice(0, 40).join('').replace(/[，。！？、；：,.!?;:\s]+$/u, '') || (video ? '视频帖子' : '图片帖子'),
    post.author.name,
    relation?.isBuddy ? '搭子' : null,
    relation?.isMutual ? '互关' : null,
    video ? `视频 ${spokenDuration(video.durationMs)}` : null,
    post.images.length > 1 ? `共 ${post.images.length} 张图` : null,
    // 有同感按钮时数量由按钮念，链接里不重复
    !onToggleLike && post.likeCount > 0 ? `${post.likeCount} 人有同感` : null,
    post.nearbyActive && post.slice ? '附近正在约' : null,
    post.editedAt ? '已编辑' : null,
    showViews && post.viewCount !== null ? `${post.viewCount} 次浏览` : null,
  ]
    .filter(Boolean)
    .join('，')
  return (
    <div
      className={cx(
        'relative flex flex-col transition-transform duration-press ease-soft has-[>a:active]:scale-[0.97]',
        grid && 'h-full',
        fresh && 'state-in',
      )}
    >
      <Link
        to={postPath(post.id)}
        state={{ fromPlaza: true }}
        onClick={handleLinkClick}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
        onPointerLeave={clearLongPressTimer}
        onKeyDown={handleLinkKeyDown}
        onContextMenu={(event) => {
          // design-v1.4-6b M-2：触屏长按计时中或刚触发时拦截系统菜单，保留桌面鼠标右键默认行为
          if (longPressFiredRef.current || (longPressTimerRef.current !== null && longPressPointerTypeRef.current !== 'mouse')) {
            event.preventDefault()
          }
        }}
        aria-label={label}
        data-testid="post-card"
        data-post-id={post.id}
        data-demo={post.isDemo ? 'true' : undefined}
        data-mine={post.isMine ? 'true' : undefined}
        className={cx(
          'focus-ring flex flex-col overflow-hidden rounded-card bg-surface',
          grid && 'h-full',
          onLongPress && '[-webkit-touch-callout:none] select-none',
        )}
      >
        {cover ? (
          <span
            ref={coverRef}
            // 比例只看帖子的 aspect（DATA §21.3），不看图片宽高；旧本机帖的原比例图靠 cover 居中裁切。
            // overflow-hidden 不能省：否则带 width/height 的 <img> 会按图片比例把这个 aspect-ratio 盒子撑开
            className="relative block shrink-0 overflow-hidden bg-subtle"
            style={{ aspectRatio: grid ? ASPECT_CSS['3:4'] : ASPECT_CSS[post.aspect] }}
          >
            <PostPicture
              image={cover}
              alt=""
              eager={eager}
              thumb
              objectPosition={video ? focalPosition(video.focalX, video.focalY) : undefined}
            />
            {post.isDemo || post.featured ? (
              <span aria-hidden className="absolute top-2 left-2 flex gap-1">
                {post.isDemo ? <MediaBadge>演示</MediaBadge> : null}
                {/* 后台加精（契约 v1.3-4 §2.2）：与「演示」同款中性小标，不占强调色 */}
                {post.featured ? <MediaBadge testId="post-card-featured">精选</MediaBadge> : null}
              </span>
            ) : null}
            {video ? (
              <MediaBadge className="absolute top-2 right-2 gap-1 pl-1.5 tnum">
                <Play size={10} strokeWidth={0} fill="currentColor" aria-hidden />
                <span aria-hidden data-testid="post-video-duration">
                  {formatDuration(video.durationMs)}
                </span>
              </MediaBadge>
            ) : post.images.length > 1 ? (
              <MediaBadge className="absolute top-2 right-2 tnum">
                <span aria-hidden>{post.images.length}</span>
                <span className="sr-only">共 {post.images.length} 张图</span>
              </MediaBadge>
            ) : null}
          </span>
        ) : (
          <TextCover
            post={post}
            badge={
              post.isDemo || post.featured ? (
                <span aria-hidden className="flex gap-1">
                  {post.isDemo ? <DemoBadge /> : null}
                  {post.featured ? (
                    <QuietTag className="border-line-strong" testId="post-card-featured">精选</QuietTag>
                  ) : null}
                </span>
              ) : null
            }
          />
        )}
        <span
          ref={bodyRef}
          data-testid="post-card-body"
          className={cx('relative flex flex-col px-3 pt-2 pb-3', grid && 'flex-1')}
        >
          {burstKey > 0 ? (
            <span
              key={burstKey}
              aria-hidden
              data-testid="post-card-double-like-burst"
              className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center"
            >
              <span className="motion-safe:double-like-burst motion-reduce:hidden flex size-10 items-center justify-center rounded-full border border-line bg-surface/95 text-text shadow-float">
                <Heart size={20} strokeWidth={1.5} fill="currentColor" aria-hidden />
              </span>
            </span>
          ) : null}
          {caption || grid ? (
            // grid 里固定两行高，同一行的卡片底边对齐
            <span
              data-testid="post-card-caption"
              className={cx('line-clamp-2 text-sm font-medium break-words', grid && 'min-h-11')}
            >
              <GsEmojiText text={caption} />
            </span>
          ) : null}
          <span className={cx('flex flex-col', grid ? 'mt-auto pt-2' : 'mt-2')}>
            {post.tags && post.tags.length > 0 ? (
              // 话题只是一行 13px 次级色文字（DESIGN §8.2：卡片不加底色、角标花样；字号只用五档）
              <span aria-hidden className="mb-1.5 flex min-w-0 gap-x-2 overflow-hidden" data-testid="post-card-tags">
                {post.tags.slice(0, 2).map((tag) => (
                  <span
                    key={tag}
                    data-testid="post-card-tag"
                    className="min-w-0 shrink truncate text-xs text-text-secondary"
                  >
                    #{tag}
                  </span>
                ))}
              </span>
            ) : null}
            {showViews && post.viewCount !== null ? (
              <span aria-hidden className="mb-1.5 text-xs text-text-secondary tnum" data-testid="post-card-views">
                {post.viewCount} 次浏览
              </span>
            ) : null}
            {hasBadges ? (
              <span className="mb-2 flex min-w-0 flex-wrap items-center gap-1">
                <RelationBadges isBuddy={relation?.isBuddy} isMutual={relation?.isMutual} />
              </span>
            ) : null}
            {post.nearbyActive && post.slice ? (
              <span
                data-testid="post-card-nearby-active"
                className="mb-1.5 inline-flex items-center gap-1.5 text-xs text-accent"
              >
                <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-accent motion-safe:animate-pulse" />
                <span>附近正在约</span>
              </span>
            ) : null}
            <span className="flex min-w-0 items-center gap-1.5 text-xs text-text-secondary">
              <VisitorAvatar seed={post.author.avatarSeed} avatarUrl={post.author.avatarUrl} size={20} />
              <span className="min-w-0 flex-1 truncate">
                {post.author.name}
                {/* 已编辑（DATA §38.5）：跟在名字后面的一个低调的词，名字太长时一起截断 */}
                {post.editedAt ? (
                  <span aria-hidden data-testid="post-card-edited">
                    {' '}· 已编辑
                  </span>
                ) : null}
              </span>
              {onToggleLike ? (
                // 给盖在上面的同感按钮让位：与按钮里的心形 + 数量同宽
                <span aria-hidden className="invisible flex shrink-0 items-center gap-1">
                  <span className="size-4" />
                  {post.likeCount > 0 ? <span className="tnum">{post.likeCount}</span> : null}
                </span>
              ) : post.likeCount > 0 ? (
                <span className="flex shrink-0 items-center gap-1" data-testid="post-likes">
                  <Heart size={16} strokeWidth={1.5} aria-hidden />
                  <span className="tnum">{post.likeCount}</span>
                  <span className="sr-only">人有同感</span>
                </span>
              ) : null}
            </span>
          </span>
        </span>
      </Link>
      {cover ? (
        // 卡片媒体全屏预览入口（V1.4-3 F4）：与链接平级（绝不嵌套进 <a>），按与封面完全一致的比例定位在封面右下角；
        // 点卡片主体仍正常进入帖子详情，点右下角预览钮直接打开全屏媒体查看器并从封面原位放大过渡
        <span
          className="pointer-events-none absolute inset-x-0 top-0"
          style={{ aspectRatio: grid ? ASPECT_CSS['3:4'] : ASPECT_CSS[post.aspect] }}
        >
          <button
            type="button"
            data-testid="post-card-media-preview"
            aria-label={
              video
                ? `全屏播放${post.author.name}的视频`
                : post.images.length > 1
                  ? `全屏查看${post.author.name}的 ${post.images.length} 张图片`
                  : `全屏查看${post.author.name}的图片`
            }
            onPointerEnter={() => void MediaViewer.preload()}
            onFocus={() => void MediaViewer.preload()}
            onClick={(event) => {
              const originRect = snapshotOriginRect(coverRef.current)
              const triggerEl = event.currentTarget
              if (video) {
                openMediaViewer({
                  kind: 'video',
                  video,
                  postId: post.id,
                  label: `${post.author.name}的视频，时长 ${spokenDuration(video.durationMs)}`,
                  originRect,
                  triggerEl,
                })
              } else if (post.images.length > 0) {
                openMediaViewer({
                  kind: 'images',
                  images: post.images,
                  initialIndex: 0,
                  postId: post.id,
                  label: `${post.author.name}的图片，共 ${post.images.length} 张`,
                  originRect,
                  triggerEl,
                })
              }
            }}
            className="focus-ring pointer-events-auto absolute right-2 bottom-2 flex size-7 cursor-pointer items-center justify-center rounded-full bg-black/55 text-white transition-[transform,background-color] duration-press ease-soft after:absolute after:-inset-2 after:content-[''] hover:bg-black/75 active:scale-[0.97]"
          >
            <Maximize2 size={14} strokeWidth={1.5} aria-hidden />
          </button>
        </span>
      ) : null}
      {onToggleLike ? (
        // 命中区 44 高，底边与卡片底边齐：心形正好落在底行（底行 20 高、下距 12）的竖直中线上
        <CardLikeButton
          liked={post.liked}
          count={post.likeCount}
          onToggle={() => onToggleLike(post)}
          className="absolute right-0 bottom-0"
        />
      ) : null}
    </div>
  )
})

/** 首屏的前几张封面不懒加载（对最大内容绘制有帮助） */
const EAGER_COVERS = 4

/** 瀑布流的行单位：每个格子按实测高度跨若干行，dense 排布让每张卡落进当时最矮的那一列 */
const ROW_PX = 2

/**
 * 瀑布流：量出每张卡片的实际高度（含下方 8px 间距）后直接写 grid-row-end，不经过 state，首帧绘制前就排好。
 * 整个列表共用一个 ResizeObserver，先读完所有高度再统一写，不让读写交替触发反复重排。
 * 用 offsetHeight（布局尺寸）而不是 getBoundingClientRect：按压缩放和入场放大不该改变占位。
 */
function fitCells(bodies: readonly Element[]) {
  const spans = bodies.map((body) => Math.max(1, Math.ceil((body as HTMLElement).offsetHeight / ROW_PX)))
  bodies.forEach((body, i) => {
    const cell = body.parentElement
    if (cell) cell.style.gridRowEnd = `span ${spans[i]}`
  })
}

function MasonryFeed({ posts, freshId, relations, onOpen, onToggleLike, onLongPress, showViews }: FeedProps) {
  const listRef = useRef<HTMLUListElement>(null)
  useLayoutEffect(() => {
    const list = listRef.current
    if (!list) return
    const bodies = Array.from(list.querySelectorAll(':scope > li > div'))
    fitCells(bodies)
    const observer = new ResizeObserver((entries) => fitCells(entries.map((entry) => entry.target)))
    for (const body of bodies) observer.observe(body)
    return () => observer.disconnect()
  }, [posts])
  return (
    <ul
      ref={listRef}
      data-testid="post-feed"
      data-layout="masonry"
      className="grid grid-flow-row-dense auto-rows-[2px] grid-cols-2 gap-x-2"
    >
      {posts.map((post, i) => (
        <li key={post.id} className="min-w-0">
          <div className="pb-2">
            <PostCard
              post={post}
              layout="masonry"
              fresh={post.id === freshId}
              eager={i < EAGER_COVERS}
              relation={relations?.get(post.author.id)}
              onOpen={onOpen}
              onToggleLike={onToggleLike}
              onLongPress={onLongPress}
              showViews={showViews}
            />
          </div>
        </li>
      ))}
    </ul>
  )
}

interface FeedProps {
  posts: readonly PostView[]
  freshId?: string | null
  relations?: ReadonlyMap<string, SocialRelation>
  /** 传稳定的函数（useCallback）：卡片是 memo 的，开关发帖抽屉时不必整列表重渲染 */
  onOpen?: (postId: string) => void
  /** 同上，也要稳定 */
  onToggleLike?: (post: PostView) => void
  /** C1：长按卡片快捷菜单（传稳定回调） */
  onLongPress?: (post: PostView) => void
  /** 作者自己的主页：卡片上显示浏览数 */
  showViews?: boolean
}

/**
 * 帖子列表（DESIGN §8.1 广场）：
 * - 手机 <768：双列瀑布流（小红书式），列间距 8，DOM 顺序 = 列表顺序（读屏与 Tab 顺序同排序）
 * - ≥768：卡片网格，平板 3 列、电脑 1024–1279 2 列、≥1280 3 列，封面统一 3:4，同一行底边对齐
 */
export function PostFeed({ posts, freshId, relations, onOpen, onToggleLike, onLongPress, showViews }: FeedProps) {
  const wide = useWideLayout()
  if (!wide) {
    return (
      <MasonryFeed
        posts={posts}
        freshId={freshId}
        relations={relations}
        onOpen={onOpen}
        onToggleLike={onToggleLike}
        onLongPress={onLongPress}
        showViews={showViews}
      />
    )
  }
  return (
    <ul data-testid="post-feed" data-layout="grid" className="grid grid-cols-3 gap-3 lg:grid-cols-2 xl:grid-cols-3">
      {posts.map((post, i) => (
        <li key={post.id} className="min-w-0">
          <PostCard
            post={post}
            layout="grid"
            fresh={post.id === freshId}
            eager={i < EAGER_COVERS}
            relation={relations?.get(post.author.id)}
            onOpen={onOpen}
            onToggleLike={onToggleLike}
            onLongPress={onLongPress}
            showViews={showViews}
          />
        </li>
      ))}
    </ul>
  )
}

/** 骨架一律 3:4（最常见的比例），两列用不同的标题长度错开一点，不假装知道真实高度 */
const SKELETON_COLUMNS: readonly (readonly string[])[] = [
  ['w-4/5', 'w-3/5', 'w-2/3'],
  ['w-3/5', 'w-4/5', 'w-1/2'],
]

function SkeletonCard({ line = 'w-4/5' }: { line?: string }) {
  return (
    <div className="overflow-hidden rounded-card bg-surface">
      <div className="aspect-[3/4] bg-subtle" />
      <div className="flex flex-col gap-2 px-3 pt-3 pb-3">
        <span className={cx('h-3 rounded-full bg-subtle', line)} />
        <span className="flex items-center gap-1.5">
          <span className="size-5 rounded-full bg-subtle" />
          <span className="h-3 w-1/3 rounded-full bg-subtle" />
        </span>
      </div>
    </div>
  )
}

/** 加载骨架：与卡片同结构；手机两列错落，≥768 与网格同列数 */
export function PostFeedSkeleton({ label = '正在加载广场' }: { label?: string }) {
  const wide = useWideLayout()
  return (
    <div role="status" aria-label={label} data-testid="post-feed-skeleton" className="motion-safe:animate-pulse">
      {wide ? (
        <div className="grid grid-cols-3 gap-3 lg:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 6 }, (_, i) => (
            <SkeletonCard key={i} />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-2">
          {SKELETON_COLUMNS.map((column, c) => (
            <div key={c} className="flex flex-col gap-2">
              {column.map((line, i) => (
                <SkeletonCard key={i} line={line} />
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
