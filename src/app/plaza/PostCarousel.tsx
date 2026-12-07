import { useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react'
import { ChevronLeft, ChevronRight, Maximize2 } from 'lucide-react'
import { useReduceMotion } from '@/components/motionPreference'
import { clsx as cx } from 'clsx'
import type { PostAspect, PostImage } from '@/data'
import { MediaViewer } from '@/app/lazySheets'
import { MediaBadge } from '@/app/plaza/PostCard'
import { ASPECT_CSS, carouselWidth } from '@/app/plaza/postLayout'
import { PostPicture } from '@/app/plaza/PostPicture'
import { openMediaViewer, snapshotOriginRect } from '@/components/mediaViewerBus'

/**
 * 详情页图片轮播（DATA §20.5）：原生横向滚动 + scroll-snap，手势、惯性、回弹都交给浏览器。
 * - 容器比例 = 帖子比例（DATA §21.3），每张一律 cover，不出现黑边或留白底；旧本机帖的原比例图居中裁切
 * - 高度不超过视口：限宽（宽 ≤ min(72dvh, 760px) × 比例）并居中，而不是在框里留边
 * - 键盘：轮播本身可聚焦，←/→ 翻页；有鼠标的设备两侧有翻页按钮
 * - 页码：右上角「2/4」+ 图下圆点；读屏由一个 sr-only 状态播报「第 2 / 4 张」
 */
export function PostCarousel({
  images,
  aspect,
  label,
  postId,
}: {
  images: readonly PostImage[]
  aspect: PostAspect
  label: string
  postId?: string
}) {
  const reduceMotion = useReduceMotion()
  const scroller = useRef<HTMLDivElement>(null)
  const tapStartRef = useRef<{ x: number; y: number } | null>(null)
  const [index, setIndex] = useState(0)
  const count = images.length
  const first = images[0]
  if (!first) return null

  function openViewer(triggerEl: HTMLElement | null) {
    openMediaViewer({
      kind: 'images',
      images,
      initialIndex: index,
      label,
      postId,
      originRect: snapshotOriginRect(scroller.current),
      triggerEl,
    })
  }

  function go(next: number) {
    const el = scroller.current
    if (!el) return
    const target = Math.max(0, Math.min(count - 1, next))
    el.scrollTo({ left: target * el.clientWidth, behavior: reduceMotion ? 'auto' : 'smooth' })
  }

  function onScroll() {
    const el = scroller.current
    if (!el || el.clientWidth === 0) return
    const next = Math.round(el.scrollLeft / el.clientWidth)
    if (next !== index) setIndex(Math.max(0, Math.min(count - 1, next)))
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'ArrowRight') go(index + 1)
    else if (event.key === 'ArrowLeft') go(index - 1)
    else if (event.key === 'Home') go(0)
    else if (event.key === 'End') go(count - 1)
    else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      openViewer(event.currentTarget)
      return
    }
    else return
    event.preventDefault()
  }

  function onScrollerPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button > 0) return
    void MediaViewer.preload()
    tapStartRef.current = { x: event.clientX, y: event.clientY }
  }

  function onScrollerClick(event: MouseEvent<HTMLDivElement>) {
    const start = tapStartRef.current
    tapStartRef.current = null
    if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 8) return
    openViewer(event.currentTarget)
  }

  const multi = count > 1
  const navButton =
    'focus-ring absolute top-1/2 hidden size-11 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full bg-black/45 text-white transition-[opacity,transform] duration-micro ease-soft active:scale-[0.97] [@media(hover:hover)]:flex'

  return (
    <section
      aria-roledescription="轮播"
      aria-label={label}
      data-testid="post-carousel"
      data-aspect={aspect}
      className="relative mx-auto"
      style={{ width: carouselWidth(aspect) }}
    >
      <div className="relative overflow-hidden bg-subtle md:rounded-card">
        <div
          ref={scroller}
          // 通用 div 起不了名字，给个 group 角色，读屏才会念出「左右方向键翻页」
          role="group"
          tabIndex={0}
          aria-label={multi ? `图片，共 ${count} 张，左右方向键翻页，回车全屏查看` : '图片，回车全屏查看'}
          onScroll={multi ? onScroll : undefined}
          onKeyDown={onKeyDown}
          onPointerEnter={() => void MediaViewer.preload()}
          onPointerDown={onScrollerPointerDown}
          onClick={onScrollerClick}
          className={cx(
            'flex w-full cursor-zoom-in snap-x snap-mandatory overflow-x-auto overscroll-x-contain outline-none',
            '[-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden',
            'focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-inset',
          )}
          style={{ aspectRatio: ASPECT_CSS[aspect] }}
        >
          {images.map((image, i) => (
            <div
              key={`${image.ref}-${i}`}
              role="group"
              aria-roledescription="图片"
              aria-label={`第 ${i + 1} / ${count} 张`}
              data-testid="post-slide"
              className="h-full w-full shrink-0 snap-center snap-always"
            >
              <PostPicture image={image} alt={`图片 ${i + 1} / ${count}`} eager={i === 0} />
            </div>
          ))}
        </div>
        {multi ? (
          <>
            <MediaBadge className="pointer-events-none absolute top-3 right-3 tnum">
              <span aria-hidden data-testid="post-carousel-page">
                {index + 1}/{count}
              </span>
            </MediaBadge>
            <button
              type="button"
              aria-label="上一张"
              tabIndex={-1}
              onClick={() => go(index - 1)}
              className={cx(navButton, 'left-3', index === 0 && 'pointer-events-none opacity-0!')}
            >
              <ChevronLeft size={20} strokeWidth={1.5} aria-hidden />
            </button>
            <button
              type="button"
              aria-label="下一张"
              tabIndex={-1}
              onClick={() => go(index + 1)}
              className={cx(navButton, 'right-3', index === count - 1 && 'pointer-events-none opacity-0!')}
            >
              <ChevronRight size={20} strokeWidth={1.5} aria-hidden />
            </button>
          </>
        ) : null}
        <button
          type="button"
          data-testid="post-carousel-expand"
          aria-label="全屏查看图片"
          onPointerEnter={() => void MediaViewer.preload()}
          onFocus={() => void MediaViewer.preload()}
          onClick={(event) => openViewer(event.currentTarget)}
          className="focus-ring absolute right-3 bottom-3 flex size-9 cursor-pointer items-center justify-center rounded-full bg-black/55 text-white transition-[transform,background-color] duration-press ease-soft after:absolute after:-inset-1 after:content-[''] hover:bg-black/75 active:scale-[0.97]"
        >
          <Maximize2 size={16} strokeWidth={1.5} aria-hidden />
        </button>
      </div>
      {multi ? (
        <>
          <div aria-hidden className="mt-3 flex justify-center gap-1.5">
            {images.map((image, i) => (
              <span
                key={`${image.ref}-${i}`}
                className={cx(
                  'size-1.5 rounded-full transition-colors duration-micro',
                  i === index ? 'bg-text' : 'bg-line-strong',
                )}
              />
            ))}
          </div>
          <p role="status" className="sr-only">
            第 {index + 1} / {count} 张
          </p>
        </>
      ) : null}
    </section>
  )
}
