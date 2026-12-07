import { lazyWithPreload } from '@/components/lazyLoad'

/**
 * 按需加载的重抽屉（DATA §40.4）：打开时才下载，触发器悬停 / 按下 / 聚焦时可先 preload()。
 * 页面里配合 `LazySheet`（未打开过不挂载、分块失败给刷新提示）使用；类型照常从原模块 `import type`。
 */
export const AuthDrawer = lazyWithPreload(() => import('@/app/me/AuthDrawer').then((m) => m.AuthDrawer))
export const ComposeDrawer = lazyWithPreload(() => import('@/app/shell/ComposeDrawer').then((m) => m.ComposeDrawer))
/** 全局「发起」双选面板（V1.3-3）：发起信号 / 发广场帖子 */
export const ComposeActionSheet = lazyWithPreload(() =>
  import('@/app/shell/ComposeActionSheet').then((m) => m.ComposeActionSheet),
)
export const PlacePickerDrawer = lazyWithPreload(() =>
  import('@/components/PlacePickerDrawer').then((m) => m.PlacePickerDrawer),
)
export const SafetyDrawer = lazyWithPreload(() => import('@/app/shell/SafetyDrawer').then((m) => m.SafetyDrawer))
export const PostComposer = lazyWithPreload(() => import('@/app/plaza/PostComposer').then((m) => m.PostComposer))
export const PostEditSheet = lazyWithPreload(() => import('@/app/plaza/PostEditSheet').then((m) => m.PostEditSheet))
export const OwnPostMoreSheet = lazyWithPreload(() =>
  import('@/app/plaza/PostEditSheet').then((m) => m.OwnPostMoreSheet),
)
export const ProfileEditSheet = lazyWithPreload(() =>
  import('@/app/me/ProfileEditSheet').then((m) => m.ProfileEditSheet),
)
export const NotificationSettingsSheet = lazyWithPreload(() =>
  import('@/app/messages/NotificationSettingsSheet').then((m) => m.NotificationSettingsSheet),
)
export const DeleteAccountSheet = lazyWithPreload(() =>
  import('@/app/me/DeleteAccountSheet').then((m) => m.DeleteAccountSheet),
)
export const AdminSliceIdSheet = lazyWithPreload(() =>
  import('@/app/me/AdminSliceIdSheet').then((m) => m.AdminSliceIdSheet),
)
export const ShareCardSheet = lazyWithPreload(() =>
  import('@/components/ShareCardSheet').then((m) => m.ShareCardSheet),
)
export const MediaViewer = lazyWithPreload(() =>
  import('@/components/MediaViewer').then((m) => m.MediaViewer),
)
