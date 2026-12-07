# Code Review — V1.4-3 媒体查看器与回到顶部

- **审查结论**：**可合并**（复审通过：阻塞项 H-1 及中/低项 M-1、M-2、L-1 均已闭环；仅保留 1 项低优先级体验小项 L-2 记入后续遗留）
- **审查范围**：`MediaViewer.tsx`、`mediaViewerBus.ts`、`mediaPreference.ts`、`focusTrap.ts`、`BackToTop.tsx`、`tabReselect.ts`、`lazySheets.ts`、`AppShell.tsx`、`FormModal.tsx`、`PostCard.tsx`、`PostCarousel.tsx`、`PostVideoPlayer.tsx`、`PostDetailPage.tsx`、`PlazaPage.tsx`、`NearbyPage.tsx`、`SearchPage.tsx`、`MessagesPage.tsx`、`NotificationsPanel.tsx`、`CommentComposer.tsx`、`DmRoomPage.tsx`、`MeetRoomPage.tsx`、`PostComposer.tsx`、`PostEditSheet.tsx`、`PlazaFilters.tsx` 及相关单测/E2E 用例

## 核查通过项摘要

- **懒加载与首包隔离**：`MediaViewer` 仅通过 `src/app/lazySheets.ts:37-39` 动态导入并由 `AppShell.tsx:143-158` 按需挂载，无静态引用混入首包。
- **隐私与媒体边界**：静音偏好键 `gs.settings.videoMuted` 仅存 `'1' | '0'`，已登记入 `tests/e2e/helpers.ts:411` `assertPrivacy` 白名单，零坐标零凭证；查看器仅消费已发布去元数据帖子媒体，视频卸载释放 `src` 并调用 `el.pause()` + `releasePlayback(el)` + `el.load()`。
- **F5 回到顶部与再点当前 Tab**：`BackToTop.tsx` 使用 `rAF` 节流与 `passive` 监听并完整清理；点击仅 `window.scrollTo` 不重请求，兼容 `VirtualPostFeed`，键盘触发回顶将焦点交回 `#main-content h1`；`AppShell.tsx:130-140` 仅拦截一级根路由（子路由 `/plaza/:id`、`/search` 等照常导航）。
- **V1.4-2 遗留闭环**：
  - `code-v1.4-2` M-1（`CommentComposer` Escape 逐层收起 + `CommentInputOverlay` 复用 `focusTrap.ts`）、M-2（`DmRoomPage` / `MeetRoomPage` `ResizeObserver` 贴底与卸载断开）、M-3（`PostComposer` 子视图仅在焦点落回 `body` 时聚焦 `titleRef`）、L-1（`PostEditSheet` 正文字数去重）、L-2（`AppShell` 会话页不叠 `LocalOnlyNote`）全部闭环。
  - `design-v1.4-2` 中 1（透明 `<select>` 补 `text-base`）、中 2（私信占位词精简防 375px 折行）、低 1（`@` 按钮静默透明底与焦点闭环）均已落实。

## Blocking Issues（高）

- 无（初审阻塞项 **H-1** 已于复审闭环）。

## 复审闭环记录（2026-12-07）

- **已关闭（高）H-1**：`src/components/MediaViewer.tsx:189, 238` 在 `requestClose` 与 history effect 清理调用 `scheduleViewerBack()` 前均已补 `readViewerToken(window.history.state) === token` 守卫，路由切换卸载查看器不再触发误回弹；`tests/e2e/v143-media-top.spec.ts:119-128` 已补路由跳转不回弹回归用例。
- **已关闭（中）M-1**：`src/components/mediaViewerBus.ts:36-59` 为每次打开生成单调递增 `id`，`src/app/shell/AppShell.tsx:155` 传入 `<MediaViewer key={snapshot.id} />`；`MediaViewer.tsx:153-156, 221, 255-257` 推栈改读 `indexRef.current` 且 `replaceState` 增加 `ownsCurrentEntry` 守卫；`tests/unit/media-viewer-pref.test.ts:60-72` 已补单调 `id` 断言。
- **已关闭（中）M-2**：`src/components/MediaViewer.tsx:917, 928-956, 1060-1067` 移除 `setTimeout(..., 0)`，改为 `alive` 卸载守卫 + `programmaticMutedRef` 单次消费比对，消除 WebKit `volumechange` 事件队列竞态与卸载后残留回调。
- **已关闭（低）L-1**：`src/components/MediaViewer.tsx:446-452` 切图渲染期重置不再清空 `smooth`，保留横向轨道滑入过渡。

## Non-blocking Issues（中 / 低）

- **（低）L-2：「消息」页处于私信子标签（`tab=dm`）时再点「消息」Tab 不刷新私信会话列表**（`src/app/messages/MessagesPage.tsx:77-81`、`src/app/messages/DmListPanel.tsx`）：
  - `NotificationsPanel` 订阅了 `useTabReselect('messages', ...)` 并挂有 `<BackToTop />`，`DmListPanel` 未订阅，在顶部再点「消息」Tab 仅刷新未读计数而不会重拉会话列表。
  - 建议：后续在 `DmListPanel` 补充 `useTabReselect('messages', ...)` 刷新第一页。
