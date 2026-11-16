import { useEffect, useRef, useState } from 'react'
import { ImageOff } from 'lucide-react'
import type { PostAspect, PostVideo } from '@/data'
import { usePostImageSrc, usePostMediaSrc } from '@/app/plaza/localMedia'
import { MediaBadge } from '@/app/plaza/PostCard'
import { ASPECT_CSS, carouselWidth, focalPosition } from '@/app/plaza/postLayout'

/**
 * 详情页的视频（DATA §23.2）：浏览器原生播放器，不自制控件、不自动播放。
 * 容器宽度与同比例的图片轮播一样（carouselWidth），画面按帖子比例 cover 再按焦点摆，与卡片上的封面帧一致；
 * 全屏时浏览器自己按原比例放。本机视频读出来之前先显示封面帧（poster）。
 * 视频取不到（被清掉、换了设备、解码失败）：显示封面帧加一句「视频读不出来了」，不报错；封面帧也没了就是占位图标。
 * 对象地址由 usePostMediaSrc 管：离开详情（卸载）立刻释放。
 */
export function PostVideoPlayer({ video, aspect, label }: { video: PostVideo; aspect: PostAspect; label: string }) {
  const poster = usePostImageSrc(video.posterRef)
  const media = usePostMediaSrc(video.ref, 'video')
  const [failed, setFailed] = useState<string | null>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const broken = media.missing || (media.src !== null && failed === media.src)
  const objectPosition = focalPosition(video.focalX, video.focalY)

  // src 由这个 effect 挂上、离开详情时卸掉，让浏览器马上收回解码器（与离屏视频同一做法）。
  // 不写在 JSX 上：StrictMode 模拟卸载后 React 不会把被删掉的属性补回来
  const src = media.src
  useEffect(() => {
    const el = videoRef.current
    if (!el || !src) return
    el.src = src
    return () => {
      el.removeAttribute('src')
      el.load()
    }
  }, [src, broken])

  return (
    <section
      aria-label={label}
      data-testid="post-video"
      data-aspect={aspect}
      className="relative mx-auto"
      style={{ width: carouselWidth(aspect) }}
    >
      <div className="relative overflow-hidden bg-subtle md:rounded-card" style={{ aspectRatio: ASPECT_CSS[aspect] }}>
        {broken ? (
          <>
            {poster.src && !poster.missing ? (
              <img
                src={poster.src}
                alt=""
                width={video.width}
                height={video.height}
                draggable={false}
                className="block size-full object-cover select-none"
                style={{ objectPosition }}
              />
            ) : (
              <span className="flex size-full items-center justify-center text-text-secondary">
                <ImageOff size={20} strokeWidth={1.5} aria-hidden />
              </span>
            )}
            <MediaBadge className="absolute bottom-3 left-3">
              <span role="status" data-testid="post-video-missing">
                视频读不出来了
              </span>
            </MediaBadge>
          </>
        ) : (
          <video
            ref={videoRef}
            data-testid="post-video-player"
            controls
            playsInline
            preload="metadata"
            poster={poster.src ?? undefined}
            onError={() => setFailed(media.src)}
            className="block size-full object-cover"
            style={{ objectPosition }}
          />
        )}
      </div>
    </section>
  )
}
