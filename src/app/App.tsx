import { lazy, Suspense } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { NearbyPage } from '@/app/nearby/NearbyPage'
import {
  AboutPage,
  AppealPage,
  CollectionDetailPage,
  DmRoomRoute,
  DraftsPage,
  FollowListPage,
  FootprintDetailPage,
  FootprintPage,
  LegalDocPage,
  MarkedPostsPage,
  MeetRoomRoute,
  MePage,
  MessagesPage,
  PlazaPage,
  PostDetailPage,
  PrivacySettingsPage,
  SearchPage,
  SettingsPage,
  UserProfilePage,
} from '@/app/lazyPages'
import { initThemePreference } from '@/app/settings/theme'
import { AppRoot } from '@/app/shell/AppRoot'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import { initMotionPreference } from '@/components/motionPreference'

// 「设置 → 外观 / 减弱动效」：index.html 内联脚本已在首帧前应用，这里再对齐一次内存值（脚本被拦时兜底）
initThemePreference()
initMotionPreference()

const DesignPage = import.meta.env.DEV
  ? lazy(() => import('@/app/design/DesignPage').then((m) => ({ default: m.DesignPage })))
  : null

/**
 * 路由（PRODUCT §7）：`/` 附近、`/plaza` 广场、`/plaza/:postId` 帖子详情（DATA §20.5）、`/messages` 消息、`/me` 我的、
 * `/meet/:roomId` 接头房间（DATA §15.3）、`/me/liked` 我的同感、`/me/favorites` 我的收藏（DATA §25.3）、
 * `/me/follows` 我的关系列表、`/me/drafts` 草稿箱、`/me/footprint` 组局足迹及其四个钻取页 `/me/footprint/{month,all,slices,buddies}`（DATA §38.4–38.5、§39.3）、`/me/settings` 设置与 `/me/settings/about` 关于（DATA §39.3）、`/search` 统一搜索（DATA §37.4）、`/u/:sliceId` 个人主页、`/u/:sliceId/follows` 关注/粉丝/互关列表（DATA §33）；
 * `/design` 内部规范页仅在开发模式挂载、不进生产包，且不走外壳。
 * 新访客打开四个页面中的任何一页都先看到首屏，进入后停在原本要去的那一页；未知路径不论有没有访客都立即回到 `/`。
 * 首包（DATA §40.4）：只含外壳与首屏 `/`；其余页面在 `lazyPages` 里按需加载，Suspense 回退与分块失败兜底放在外壳的内容列里。
 * 生产代码不再使用 motion 库：入场、退场与指示条一律 CSS（DESIGN §16.3），减弱动效由 index.css 全局规则与 <html data-motion> 统一生效。
 */
export function App() {
  return (
    <ErrorBoundary>
      <BrowserRouter>
        <Routes>
          {DesignPage && (
            <Route
              path="/design"
              element={
                <Suspense fallback={null}>
                  <DesignPage />
                </Suspense>
              }
            />
          )}
          {/* V1.3-1 独立合规页与无会话申诉页：置于 AppRoot 之外，未进入首屏与被封禁用户均可直达 */}
          <Route
            path="/legal/terms"
            element={
              <Suspense fallback={null}>
                <LegalDocPage doc="terms" />
              </Suspense>
            }
          />
          <Route
            path="/legal/privacy"
            element={
              <Suspense fallback={null}>
                <LegalDocPage doc="privacy" />
              </Suspense>
            }
          />
          <Route
            path="/appeal"
            element={
              <Suspense fallback={null}>
                <AppealPage />
              </Suspense>
            }
          />
          {/* 通配跳转放在外壳之外：新访客打开未知路径也立即 replace 回 /，再由首屏判断（K-1） */}
          <Route path="*" element={<Navigate to="/" replace />} />
          <Route element={<AppRoot />}>
            <Route path="login" element={null} />
            <Route index element={<NearbyPage />} />
            <Route path="plaza" element={<PlazaPage />} />
            <Route path="plaza/collections/:slug" element={<CollectionDetailPage />} />
            <Route path="plaza/:postId" element={<PostDetailPage />} />
            <Route path="search" element={<SearchPage />} />
            <Route path="messages" element={<MessagesPage />} />
            <Route path="dm/peer/:targetId" element={<DmRoomRoute />} />
            <Route path="dm/:conversationId" element={<DmRoomRoute />} />
            <Route path="meet/:roomId" element={<MeetRoomRoute />} />
            <Route path="me" element={<MePage />} />
            <Route path="me/liked" element={<MarkedPostsPage key="liked" kind="liked" />} />
            <Route path="me/favorites" element={<MarkedPostsPage key="favorited" kind="favorited" />} />
            <Route path="me/follows" element={<FollowListPage selfMode />} />
            <Route path="me/privacy" element={<PrivacySettingsPage />} />
            <Route path="me/drafts" element={<DraftsPage />} />
            <Route path="me/footprint" element={<FootprintPage />} />
            <Route path="me/footprint/month" element={<FootprintDetailPage key="month" view="month" />} />
            <Route path="me/footprint/all" element={<FootprintDetailPage key="all" view="all" />} />
            <Route path="me/footprint/slices" element={<FootprintDetailPage key="slices" view="slices" />} />
            <Route path="me/footprint/buddies" element={<FootprintDetailPage key="buddies" view="buddies" />} />
            <Route path="me/settings" element={<SettingsPage />} />
            <Route path="me/settings/about" element={<AboutPage />} />
            <Route path="u/:sliceId" element={<UserProfilePage />} />
            <Route path="u/:sliceId/follows" element={<FollowListPage />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </ErrorBoundary>
  )
}
