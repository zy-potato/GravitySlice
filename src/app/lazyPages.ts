import { lazyWithPreload } from '@/components/lazyLoad'

/**
 * 按需加载的路由页面（DATA §40.4）：首屏 `/`（附近）与外壳不在这里，其余页面各自成块。
 * 外壳导航在悬停 / 按下 / 聚焦时调 `preload()`，点进去时分块多半已到。
 */
export const PlazaPage = lazyWithPreload(() => import('@/app/plaza/PlazaPage').then((m) => m.PlazaPage))
export const CollectionDetailPage = lazyWithPreload(() =>
  import('@/app/plaza/CollectionDetailPage').then((m) => m.CollectionDetailPage),
)
export const PostDetailPage = lazyWithPreload(() => import('@/app/plaza/PostDetailPage').then((m) => m.PostDetailPage))
export const PublicPostPreviewPage = lazyWithPreload(() =>
  import('@/app/plaza/PublicPostPreviewPage').then((m) => m.PublicPostPreviewPage),
)
export const SearchPage = lazyWithPreload(() => import('@/app/search/SearchPage').then((m) => m.SearchPage))
export const MessagesPage = lazyWithPreload(() => import('@/app/messages/MessagesPage').then((m) => m.MessagesPage))
export const DmRoomRoute = lazyWithPreload(() => import('@/app/messages/DmRoomPage').then((m) => m.DmRoomRoute))
export const MeetRoomRoute = lazyWithPreload(() => import('@/app/meet/MeetRoomPage').then((m) => m.MeetRoomRoute))
export const MePage = lazyWithPreload(() => import('@/app/me/MePage').then((m) => m.MePage))
export const MarkedPostsPage = lazyWithPreload(() => import('@/app/me/MarkedPostsPage').then((m) => m.MarkedPostsPage))
export const PrivacySettingsPage = lazyWithPreload(() =>
  import('@/app/me/PrivacySettingsPage').then((m) => m.PrivacySettingsPage),
)
export const DraftsPage = lazyWithPreload(() => import('@/app/me/DraftsPage').then((m) => m.DraftsPage))
export const FootprintPage = lazyWithPreload(() => import('@/app/me/FootprintPage').then((m) => m.FootprintPage))
export const FootprintDetailPage = lazyWithPreload(() =>
  import('@/app/me/FootprintDetailPage').then((m) => m.FootprintDetailPage),
)
export const SettingsPage = lazyWithPreload(() => import('@/app/settings/SettingsPage').then((m) => m.SettingsPage))
export const AboutPage = lazyWithPreload(() => import('@/app/settings/AboutPage').then((m) => m.AboutPage))
export const UserProfilePage = lazyWithPreload(() =>
  import('@/app/profile/UserProfilePage').then((m) => m.UserProfilePage),
)
export const FollowListPage = lazyWithPreload(() => import('@/app/profile/FollowListPage').then((m) => m.FollowListPage))
export const LegalDocPage = lazyWithPreload(() => import('@/app/legal/LegalDocPage').then((m) => m.LegalDocPage))
export const AppealPage = lazyWithPreload(() => import('@/app/legal/AppealPage').then((m) => m.AppealPage))

/** 主导航四项对应的页面分块（附近已在首包里） */
export const NAV_PRELOAD: Readonly<Record<string, () => Promise<unknown>>> = {
  '/plaza': PlazaPage.preload,
  '/messages': MessagesPage.preload,
  '/me': MePage.preload,
}
