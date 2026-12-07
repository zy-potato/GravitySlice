import { lazyWithPreload } from '@/components/lazyLoad'

/**
 * 首屏（AppRoot / NearbyPage）直接引用的按需抽屉：
 * 与其余仅由懒路由页面使用的重抽屉拆开，避免未打开的页面分块预加载清单进入 api 首包（守住 < 150KB gzip）。
 */
export const ComposeDrawer = lazyWithPreload(() => import('@/app/shell/ComposeDrawer').then((m) => m.ComposeDrawer))
/** 全局「发起」双选面板（V1.3-3）：发起信号 / 发广场帖子 */
export const ComposeActionSheet = lazyWithPreload(() =>
  import('@/app/shell/ComposeActionSheet').then((m) => m.ComposeActionSheet),
)
export const PlacePickerDrawer = lazyWithPreload(() =>
  import('@/components/PlacePickerDrawer').then((m) => m.PlacePickerDrawer),
)
export const SafetyDrawer = lazyWithPreload(() => import('@/app/shell/SafetyDrawer').then((m) => m.SafetyDrawer))
export const MediaViewer = lazyWithPreload(() => import('@/components/MediaViewer').then((m) => m.MediaViewer))
