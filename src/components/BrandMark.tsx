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

/**
 * 品牌锁定组合（DESIGN §5.1）：图标在左，右侧两行字——「引力切片」为主名，英文副标「GravitySlice」在下。
 * 副标层级明显低于主名：次级文字色、400 字重、字号约为主名一半（17→13，28→15），不加粗、不上强调色。
 * - md：电脑左栏，图标 28 + 17/600 主名（168px 窄栏放不下同一行，所以叠放）
 * - lg：首屏，图标 44 + 28/600 主名，主名渲染为页面 h1（副标不进 h1，读屏只念「引力切片」）
 * 手机顶栏与平板图标栏不用本组件：手机只显示中文页面标题，平板只放图标。
 */
export function BrandLockup({ size = 'md', className }: { size?: 'md' | 'lg'; className?: string }) {
  const lg = size === 'lg'
  const Name = lg ? 'h1' : 'span'
  return (
    <span className={cx('inline-flex items-center text-text', lg ? 'gap-3' : 'gap-2', className)}>
      <BrandMark size={lg ? 44 : 28} />
      <span className="flex flex-col">
        <Name className={lg ? 'text-xl font-semibold' : 'text-base leading-[22px] font-semibold'}>
          引力切片
        </Name>
        <span
          lang="en"
          className={cx(
            'font-normal tracking-[0.01em] text-text-secondary',
            lg ? '-mt-1 text-sm leading-5' : 'text-xs leading-4',
          )}
        >
          GravitySlice
        </span>
      </span>
    </span>
  )
}
