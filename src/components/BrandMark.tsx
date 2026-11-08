import { clsx as cx } from 'clsx'

/**
 * 品牌标识（方案 A「轨道」，与 design/brand/icon/final 同一几何）：外环 + 中心点用主文字色，卫星点用强调色。
 * 只画图形本身、不画圆角底板——应用图标的底板就是页面底色 --bg，叠在页面上看起来与图标一致。
 * 颜色全部走令牌，深浅色自动切换；viewBox 裁到图形外沿，size 即图形实际大小。
 */
export function BrandMark({ size = 28, className }: { size?: number; className?: string }) {
  return (
    <svg
      viewBox="176 176 672 672"
      width={size}
      height={size}
      aria-hidden
      focusable="false"
      className={cx('shrink-0', className)}
    >
      <path
        d="M805.4 449.6 A300 300 0 1 1 574.4 218.6"
        fill="none"
        stroke="currentColor"
        strokeWidth="64"
        strokeLinecap="round"
      />
      <circle cx="512" cy="512" r="84" fill="currentColor" />
      <circle cx="724.1" cy="299.9" r="58" fill="var(--accent)" />
    </svg>
  )
}

/** 图标 + 「引力切片」字样：首屏与电脑左栏用 */
export function BrandLockup({ className }: { className?: string }) {
  return (
    <span className={cx('inline-flex items-center gap-2 text-text', className)}>
      <BrandMark size={28} />
      <span className="text-base font-semibold">引力切片</span>
    </span>
  )
}
