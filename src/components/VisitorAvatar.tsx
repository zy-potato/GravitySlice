import { memo } from 'react'
import { clsx as cx } from 'clsx'
import { AVATAR_CENTER, AVATAR_STROKE, AVATAR_VIEWBOX, avatarSpec } from '@/components/avatar'
import { sliceMeta } from '@/components/slices'

export type AvatarSize = 20 | 32 | 56

/**
 * 访客头像（DESIGN §5.3）：按 avatarSeed 确定性绘制的几何图形，几何数据在 avatar.ts。
 * 底 = 色调与 surface 按 16% 混合，前景 = 色调本色；颜色全走主题令牌，深浅色自动切换。
 * 纯装饰——旁边总有代号，所以对读屏隐藏。尺寸三档：20（导航）、32（左栏身份条）、56（「我的」身份卡）。
 */
export const VisitorAvatar = memo(function VisitorAvatar({
  seed,
  size = 32,
  className,
}: {
  seed: string
  size?: AvatarSize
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
})
