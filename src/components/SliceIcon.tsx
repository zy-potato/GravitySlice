import { clsx as cx } from 'clsx'
import { SLICE_ICON_PATHS, SLICE_ICON_STROKE, SLICE_ICON_VIEWBOX } from '@/components/slice-icons'
import { sliceMeta, type SliceKey } from '@/components/slices'

/**
 * 切片图标：自绘线条（数据在 slice-icons.ts），颜色取该切片的主题令牌。
 * 纯装饰——旁边总有切片名，所以对读屏隐藏。尺寸只用 16（行内元信息）/ 18（切片栏）/ 20（列表行）。
 */
export function SliceIcon({
  slice,
  size = 16,
  className,
}: {
  slice: SliceKey
  size?: 16 | 18 | 20
  className?: string
}) {
  return (
    <svg
      viewBox={SLICE_ICON_VIEWBOX}
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={SLICE_ICON_STROKE}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      focusable="false"
      className={cx('shrink-0', className)}
      style={{ color: sliceMeta(slice).color }}
    >
      {SLICE_ICON_PATHS[slice].map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  )
}
