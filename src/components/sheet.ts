/**
 * 底部抽屉的位置与底色（DESIGN §4）：手机全宽（最宽 480，居中）；平板与电脑对齐中间内容列。
 * 偏移由外壳网格推出（src/app/shell/AppShell.tsx），改了列宽要同步改这里的三组数：
 * - 平板：左侧 80px 图标栏，内容列 600 居中于剩余宽度 → 中心 = 50% + 40px
 * - 电脑 1024–1279：容器 1024（左右 16）、列 168 · 464 · 312、间距 24 → 中栏中心 = 50% − 72px
 * - 电脑 ≥1280：容器 1224、列 240 · 600 · 320、间距 32 → 中栏中心 = 50% − 40px
 * 只用 left/width 定位，不碰 transform，vaul 的进出场 translateY 动画不受影响。
 * 底色为实底 --bg：抽屉下面已有遮罩，毛玻璃只会把下层文字搅成重影（毛玻璃只留给切片栏）。
 */
export const SHEET_POSITION = [
  'fixed bottom-0 z-50 flex max-h-[85dvh] flex-col outline-none',
  'inset-x-0 mx-auto w-full max-w-[480px]',
  'md:inset-x-auto md:mx-0 md:max-w-none md:left-[calc(50%-260px)] md:w-[600px]',
  'lg:left-[calc(50%-304px)] lg:w-[464px]',
  'xl:left-[calc(50%-340px)] xl:w-[600px]',
].join(' ')

export const SHEET_SURFACE = 'rounded-t-sheet border-t border-line bg-bg'
