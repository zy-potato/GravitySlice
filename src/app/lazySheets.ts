import { lazyWithPreload } from '@/components/lazyLoad'
export { ComposeActionSheet, ComposeDrawer, MediaViewer, PlacePickerDrawer, SafetyDrawer } from '@/app/shell/entrySheets'

/**
 * 按需加载的重抽屉（DATA §40.4）：打开时才下载，触发器悬停 / 按下 / 聚焦时可先 preload()。
 * 页面里配合 `LazySheet`（未打开过不挂载、分块失败给刷新提示）使用；类型照常从原模块 `import type`。
 */
export const AuthDrawer = lazyWithPreload(() => import('@/app/me/AuthDrawer').then((m) => m.AuthDrawer))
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
export const PostQuickMenuSheet = lazyWithPreload(() =>
  import('@/app/plaza/PostQuickMenuSheet').then((m) => m.PostQuickMenuSheet),
)
