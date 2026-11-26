import { lazy, Suspense } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { NearbyPage } from '@/app/nearby/NearbyPage'
import { DraftsPage } from '@/app/me/DraftsPage'
import { FootprintPage } from '@/app/me/FootprintPage'
import { MarkedPostsPage } from '@/app/me/MarkedPostsPage'
import { MePage } from '@/app/me/MePage'
import { PrivacySettingsPage } from '@/app/me/PrivacySettingsPage'
import { MeetRoomRoute } from '@/app/meet/MeetRoomPage'
import { DmRoomRoute } from '@/app/messages/DmRoomPage'
import { MessagesPage } from '@/app/messages/MessagesPage'
import { PlazaPage } from '@/app/plaza/PlazaPage'
import { PostDetailPage } from '@/app/plaza/PostDetailPage'
import { FollowListPage } from '@/app/profile/FollowListPage'
import { UserProfilePage } from '@/app/profile/UserProfilePage'
import { SearchPage } from '@/app/search/SearchPage'
import { AppRoot } from '@/app/shell/AppRoot'
import { ErrorBoundary } from '@/components/ErrorBoundary'

const DesignPage = import.meta.env.DEV
  ? lazy(() => import('@/app/design/DesignPage').then((m) => ({ default: m.DesignPage })))
  : null

/**
 * 路由（PRODUCT §7）：`/` 附近、`/plaza` 广场、`/plaza/:postId` 帖子详情（DATA §20.5）、`/messages` 消息、`/me` 我的、
 * `/meet/:roomId` 接头房间（DATA §15.3）、`/me/liked` 我的同感、`/me/favorites` 我的收藏（DATA §25.3）、
 * `/me/follows` 我的关系列表、`/me/drafts` 草稿箱、`/me/footprint` 组局足迹（DATA §38.4–38.5）、`/search` 统一搜索（DATA §37.4）、`/u/:sliceId` 个人主页、`/u/:sliceId/follows` 关注/粉丝/互关列表（DATA §33）；
 * `/design` 内部规范页仅在开发模式挂载、不进生产包，且不走外壳。
 * 新访客打开四个页面中的任何一页都先看到首屏，进入后停在原本要去的那一页；未知路径不论有没有访客都立即回到 `/`。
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
          {/* 通配跳转放在外壳之外：新访客打开未知路径也立即 replace 回 /，再由首屏判断（K-1） */}
          <Route path="*" element={<Navigate to="/" replace />} />
          <Route element={<AppRoot />}>
            <Route index element={<NearbyPage />} />
            <Route path="plaza" element={<PlazaPage />} />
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
            <Route path="u/:sliceId" element={<UserProfilePage />} />
            <Route path="u/:sliceId/follows" element={<FollowListPage />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </ErrorBoundary>
  )
}
