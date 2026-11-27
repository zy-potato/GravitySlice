import { memo, useEffect, useState } from 'react'
import { clsx as cx } from 'clsx'
import { AVATAR_CENTER, AVATAR_STROKE, AVATAR_VIEWBOX, avatarSpec } from '@/components/avatar'
import { sliceMeta } from '@/components/slices'

export type AvatarSize = 20 | 32 | 40 | 56 | 72

/**
 * 访客与账号头像（DESIGN §5.3）：
 * - 未设置自定义头像（avatarUrl 为空）时：按 avatarSeed 确定性绘制几何 SVG 图形（底 = 色调与 surface 16% 混合，前景 = 色调本色）。
 * - 设置了自定义头像时：通过 usePostImageSrc 解析本机 IndexedDB（idb:avatar-*）或远端地址，渲染圆形 object-cover 图片；
 *   加载完成前、本机文件缺失（missing）或加载失败时平滑回退到几何 SVG 头像，绝不闪白或出现破图图标。
 * 纯装饰——旁边总有代号/昵称，对读屏隐藏。尺寸五档：20 / 32 / 40 / 56 / 72。
 */
export const VisitorAvatar = memo(function VisitorAvatar({
  seed,
  avatarUrl,
  size = 32,
  className,
}: {
  seed: string
  avatarUrl?: string | null
  size?: AvatarSize
  className?: string
}) {
  if (!avatarUrl) {
    return <GeometricAvatar seed={seed} size={size} className={className} />
  }
  return <CustomAvatar avatarUrl={avatarUrl} seed={seed} size={size} className={className} />
})

function GeometricAvatar({
  seed,
  size,
  className,
}: {
  seed: string
  size: AvatarSize
  className?: string
}) {
  const { tone, shape, rotate } = avatarSpec(seed)
  const color = sliceMeta(tone).color
  return (
    <svg
      viewBox={AVATAR_VIEWBOX}
      width={size}
      height={size}
      aria-hidden
      focusable="false"
      className={cx('shrink-0', className)}
      style={{ color }}
    >
      <circle
        cx={AVATAR_CENTER}
        cy={AVATAR_CENTER}
        r={AVATAR_CENTER}
        style={{ fill: `color-mix(in srgb, ${color} 16%, var(--surface))` }}
      />
      <g
        transform={rotate ? `rotate(${rotate} ${AVATAR_CENTER} ${AVATAR_CENTER})` : undefined}
        fill="currentColor"
        stroke="currentColor"
        strokeWidth={AVATAR_STROKE}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {shape.map((p, i) =>
          p.kind === 'dot' ? (
            <circle key={i} cx={p.cx} cy={p.cy} r={p.r} stroke="none" />
          ) : p.kind === 'fill' ? (
            <path key={i} d={p.d} stroke="none" />
          ) : (
            <path key={i} d={p.d} fill="none" strokeWidth={p.width} />
          ),
        )}
      </g>
    </svg>
  )
}

function CustomAvatar({
  avatarUrl,
  seed,
  size,
  className,
}: {
  avatarUrl: string
  seed: string
  size: AvatarSize
  className?: string
}) {
  const isIdb = avatarUrl.startsWith('idb:')
  const [resolved, setResolved] = useState<{ ref: string; src: string | null } | null>(null)
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null)
  const [failedSrc, setFailedSrc] = useState<string | null>(null)

  useEffect(() => {
    if (!isIdb) return
    let alive = true
    let releaseFn: ((ref: string) => void) | null = null
    void import('@/app/plaza/localMedia').then((mod) => {
      if (!alive) return
      releaseFn = mod.releaseLocalImage
      const cached = mod.cachedLocalImage(avatarUrl)
      if (cached) setResolved({ ref: avatarUrl, src: cached })
      void mod.acquireLocalImage(avatarUrl).then((url) => {
        if (alive) setResolved({ ref: avatarUrl, src: url })
      })
    })
    return () => {
      alive = false
      releaseFn?.(avatarUrl)
    }
  }, [avatarUrl, isIdb])

  const src = isIdb ? (resolved?.ref === avatarUrl ? resolved.src : null) : avatarUrl
  const missing = isIdb && resolved?.ref === avatarUrl && resolved.src === null
  const showImg = Boolean(src) && !missing && failedSrc !== src
  const ready = showImg && loadedSrc === src

  return (
    <span
      aria-hidden
      style={{ width: size, height: size }}
      className={cx('relative inline-flex shrink-0 overflow-hidden rounded-full', className)}
    >
      {!ready ? <GeometricAvatar seed={seed} size={size} /> : null}
      {showImg ? (
        <img
          ref={(node) => {
            if (node && node.complete && node.naturalWidth > 0 && loadedSrc !== src) {
              setLoadedSrc(src)
            }
          }}
          src={src!}
          alt=""
          width={size}
          height={size}
          draggable={false}
          data-avatar-custom={ready ? 'true' : undefined}
          onLoad={() => setLoadedSrc(src)}
          onError={() => setFailedSrc(src)}
          className={cx(
            'size-full rounded-full object-cover select-none',
            ready ? 'opacity-100' : 'pointer-events-none absolute inset-0 opacity-0',
          )}
        />
      ) : null}
    </span>
  )
}
