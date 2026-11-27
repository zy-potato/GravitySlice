import { useState } from 'react'
import { ImageOff } from 'lucide-react'
import { clsx as cx } from 'clsx'
import type { PostImage } from '@/data'
import { usePostImageSrc } from '@/app/plaza/localMedia'

/**
 * 帖子里的一张图：外层容器负责比例（帖子 aspect）与 `--subtle` 占位底，这里只铺图片（object-fit: cover）。
 * 加载完 200ms 淡入；本机图取不到（被清掉、换了设备）显示 20px ImageOff 占位，不报错。
 */
export function PostPicture({
  image,
  alt,
  eager = false,
  thumb = false,
  objectPosition,
}: {
  image: PostImage
  alt: string
  /** 首屏与详情第一张：不懒加载 */
  eager?: boolean
  /** 列表页传 true：当图片为服务端资源时自动请求 480w 缩略图 ?variant=thumb */
  thumb?: boolean
  /** 视频封面帧按焦点摆（DATA §23.2）；缺省居中 */
  objectPosition?: string
}) {
  const effectiveRef =
    thumb && image.ref.startsWith('/api/post-images/') && !image.ref.includes('?')
      ? `${image.ref}?variant=thumb`
      : image.ref
  const { src, missing } = usePostImageSrc(effectiveRef)
  const [loaded, setLoaded] = useState<string | null>(null)
  const [failed, setFailed] = useState<string | null>(null)

  if (missing || (src !== null && failed === src)) {
    return (
      <span className="flex size-full items-center justify-center text-text-secondary" data-testid="post-image-missing">
        <ImageOff size={20} strokeWidth={1.5} aria-hidden />
        <span className="sr-only">图片不见了</span>
      </span>
    )
  }
  if (src === null) return null
  return (
    <img
      src={src}
      alt={alt}
      width={image.width}
      height={image.height}
      loading={eager ? 'eager' : 'lazy'}
      decoding="async"
      draggable={false}
      onLoad={() => setLoaded(src)}
      onError={() => setFailed(src)}
      style={objectPosition ? { objectPosition } : undefined}
      className={cx(
        // 一律 cover（DATA §21.3）：容器比例由帖子 aspect 定，图片宽高只用于 width / height 属性
        'block size-full object-cover transition-opacity duration-enter ease-soft select-none',
        loaded === src ? 'opacity-100' : 'opacity-0',
      )}
    />
  )
}
