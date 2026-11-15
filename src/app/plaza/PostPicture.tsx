import { useState } from 'react'
import { ImageOff } from 'lucide-react'
import { clsx as cx } from 'clsx'
import type { PostImage } from '@/data'
import { usePostImageSrc } from '@/app/plaza/localMedia'

/**
 * 帖子里的一张图：外层容器负责比例与 `--subtle` 占位底，这里只铺图片。
 * 加载完 200ms 淡入；本机图取不到（被清掉、换了设备）显示 20px ImageOff 占位，不报错。
 */
export function PostPicture({
  image,
  alt,
  fit = 'cover',
  eager = false,
}: {
  image: PostImage
  alt: string
  fit?: 'cover' | 'contain'
  /** 首屏与详情第一张：不懒加载 */
  eager?: boolean
}) {
  const { src, missing } = usePostImageSrc(image.ref)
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
      className={cx(
        'block size-full transition-opacity duration-enter ease-soft select-none',
        fit === 'cover' ? 'object-cover' : 'object-contain',
        loaded === src ? 'opacity-100' : 'opacity-0',
      )}
    />
  )
}
