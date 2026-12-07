# V1.4-6b 独立对抗代码审查报告

- 审查范围：`V1.4-6b` 全部改动（6a M-1~M-4 & L-1~L-2 收口、B1 发帖自动存草稿、B2 评论展开/收起、B3 通用下拉刷新、B4/D2 `@` 提及输入联想与发帖/编辑/草稿、C1 长按快捷菜单、C3 广场新帖提示、C4 个人主页收藏 Tab、D1 非媒体区双击点赞、首包 `entrySheets.ts` 拆包）
- 核查结论：**无「高」严重度阻塞项，允许放行**。6a 遗留 **M-1~M-4 与 L-1~L-2 全部有效收口**；本轮共发现 **5 个「中」**、**2 个「低」**问题，建议择机收口或记入 `docs/STATUS.md` 遗留小项。

---

## 简要核查结论

- **6a 遗留收口（M-1~M-4、L-1~L-2）**：全部通过。`account.service.ts` 在 `consumeIpBudget()` 拒绝后同步清理刚落库的冷却键、OTP Hash 与小时窗成员（`trackPwOtp='0'` 未写索引 Set）；`loadPostMentionsMap` 及 4 处调用点已补齐 `u.status = 'active'` 与生效 `ban` 过滤，`store.ts` 同步过滤 `pending_deletion`；`restoreLocalPosts` + `store.seed` 已完整恢复 `mentionIds`；`PublicPostPreviewPage` 视频/纯文字封面 `md:max-w-[460px]` 外层隔离生效且 D1 公开预览零 `mentions` 泄露；`AppRoot` 依赖恢复 `[]`；双端 `editPost` 已改无序集合比对。
- **隐私与权限边界**：零精确坐标；D1 公开预览（api/local/UI）零 `mentions` 泄露；`PostQuickMenuSheet` 按 `post.isMine` 与 `editableUntil !== null` 严格隔离编辑/不感兴趣/举报拉黑，同感与收藏经 `usePostToggles` 拦截游客；他人主页绝不渲染收藏 Tab（账号切换瞬时边界见 M-5）。
- **首包拆包与资源清理**：`entrySheets.ts` 与 `lazySheets.ts` 单向复用、无循环依赖；`PostCard`、`NearbyPage`、`MessagesPage`、`usePlazaFeed` 定时器与事件监听卸载清理完备。

---

## 问题清单

### 高严重度（阻塞）

无。

---

### 中严重度（非阻塞，建议纳入遗留小项或后续顺手修复）

#### M-1：发帖防抖自动存草稿与发布 / 切草稿 / 恢复 `@` 提及存在异步竞态
- **位置**：`src/app/plaza/PostComposer.tsx:718-785`、`877-904`、`1019-1037`
- **问题**：
  1. 后台 `autoSaveDraft` 正在 `await saveDraft(...)` 期间，若用户点击「发布」，`publish()` 与 `dropPublishedDraft()` 不等待 `savingDraftRef.current` 也未递增代际号；`saveDraft` 晚于 `dropPublishedDraft()` 返回后，会把已发布内容重新落盘为孤儿草稿，并将旧 `result.id` 回写到已清空的 `draftIdRef` / `draftId` / `autoSaveStatus`。此外 L724 用 `if (savingDraftRef.current)` 而非 `while`，三路并发（防抖 + 关抽屉 + 卸载）唤醒后可能二次并入。
  2. `applyLoadedDraft` 用 `record.mentionIds` 立即计算 `savedSig`，但 `mention.selected` 需等异步 `ensureCandidates()` 返回才填充：若期间用户切草稿/点「清空」，`.then` 未校验 `draftIdRef.current === record.id`，会把旧草稿的 `@` 提及串写进新状态；若某被提及人已取消互关/搭子，`signatureOf()` 立即与 `savedSig` 不一致，1.2s 后静默触发覆写草稿。
- **改法**：引入递增 `draftEpochRef`（在 `resetDraft`、`dropPublishedDraft`、`onDraftDeleted`、`applyLoadedDraft` 中自增），`autoSaveDraft` 改用 `while (savingDraftRef.current)` 并在 `await saveDraft` 前后核对 `epoch` 与 `submittingRef`（过期则顺手清理孤儿草稿且不回写状态）；`applyLoadedDraft` 在 `.then` 中核对 `epoch` 后再 `setSelected`，并按最终 `resolved` ID 重算 `savedSig`。

#### M-2：`usePlazaFeed.applyPendingNewPosts` 在 `setPendingNew` 更新器内部调用 `setState` 并产生外部副作用
- **位置**：`src/app/plaza/usePlazaFeed.ts:265-277`
- **问题**：在 `setPendingNew((pending) => { setState(...); plazaSession.lastList = ...; return null })` 中嵌套调用另一 `setState` 并修改模块级 `plazaSession`，违反 React 状态更新器纯函数约束（开发态 StrictMode 会双次执行并可能触发嵌套更新告警）。
- **改法**：维护同步 `pendingNewRef`（`useLayoutEffect` 同步），在 `applyPendingNewPosts` 顶层读取 `const pending = pendingNewRef.current`，顺序执行 `pendingNewRef.current = null`、`setPendingNew(null)`、`setState(...)` 与 `plazaSession.lastList` 更新。

#### M-3：`useMentionPicker` 首次加载失败永久缓存空数组，且并发调用直接返回 `[]`
- **位置**：`src/app/plaza/useMentionPicker.tsx:78-114`
- **问题**：
  1. `catch` 分支写入 `candidatesRef.current = []` 且 `loadedForRef.current = visitorId`，一次网络抖动会导致整个组件生命周期内再也不会重试拉取互关/搭子，始终显示「暂无可 `@` 的互关或搭子」。
  2. `if (loadingRef.current) return candidatesRef.current ?? []` 在加载中并发调用（如打开草稿 `applyLoadedDraft` 与用户立刻键入 `@` 重叠）会立即返回 `[]`，导致草稿 `@` 提及恢复落空。
- **改法**：`catch` 中保持 `candidatesRef.current = null`、`loadedForRef.current = null`（仅 `setCandidates([])` 供本次展示），允许下次唤起重试；用 `inFlightRef = useRef<Promise<VisitorPublic[]> | null>(null)` 复用在途 Promise 替代早退返回 `[]`。

#### M-4：`usePullToRefresh` 同一次手势向下滚动后拖回顶部会瞬时误触发刷新
- **位置**：`src/components/usePullToRefresh.ts:57-64`
- **问题**：手指在 `scrollY === 0` 按下记录 `startYRef`，上滑浏览页面使 `window.scrollY > 0` 时，因 `offsetRef.current === 0`，L61 未调用 `reset()` 清空 `startYRef`；若用户不松手再下滑回到 `scrollY === 0`，`delta` 瞬间为大正值并直接拉满 `PULL_REFRESH_MAX`，松手即误触发刷新。
- **改法**：L60 检测到 `window.scrollY > 0` 时无条件调用 `reset()`（清空 `startYRef.current` 与位移），或直接将 `startYRef.current = null` 移出 `offsetRef.current !== 0` 判断。

#### M-5：`UserProfilePage` 在本人收藏 Tab 下切换登录账号时，首拍会多发一次多余收藏请求
- **位置**：`src/app/profile/UserProfilePage.tsx:239-269`
- **问题**：当前停留在自己主页的「收藏」Tab 时若 `visitorId` 切换为另一账号，该次渲染中 `state.profile` 仍为旧账号（`isMe === true`）且 `profileTab` 仍为 `'favorites'`；L243 重置 effect 与 L249 收藏加载 effect 在同一 commit 执行，导致在旧账号路由上仍向新 `visitorId` 发出一次 `listMarkedPosts` 请求（虽被下一拍 cleanup `alive = false` 丢弃、不泄露 UI，但不符合「他人主页绝不请求」契约）。
- **改法**：L240 将 `isMeProfile` 收紧为 `Boolean(profile?.isMe && profile.visitor.id === visitorId)`，账号切换当拍即同步变为 `false`，彻底阻断多余请求。

---

### 低严重度（非阻塞）

#### L-1：`useComments.without` 在收起态删至预览条数以内未复位 `collapsed`，多页串首点展开无效
- **位置**：`src/app/plaza/useComments.ts:107-116`、`230-236`
- **问题**：多页回复（`replyCursor !== null`）展开后手动收起（`collapsed = true`），若用户删除预览区回复使 `replies.length <= COMMENT_REPLIES_PREVIEW`，`collapsed` 仍为 `true`；下次点击「展开其余 N 条回复」命中 L230 缓存分支只把 `collapsed` 翻回 `false` 而未展示任何新回复，需点击两次才加载下一页。
- **改法**：`without()` 返回时规范化 `collapsed: thread.collapsed && replies.length > COMMENT_REPLIES_PREVIEW`。

#### L-2：`PostCard` 桌面端按住移出卡片未取消长按，`PlazaPage` 新帖读屏播报文案未复位
- **位置**：`src/app/plaza/PostCard.tsx:264-268`、`src/app/plaza/PlazaPage.tsx:108-113`、`191`
- **问题**：
  1. 桌面端鼠标在 `<Link>` 上按下后一帧内快速拖出元素边界继续按住，不触发 `onPointerMove`/`onPointerUp`，480ms 后仍会误弹 `PostQuickMenuSheet`。
  2. 点击「有 N 条新帖」设置 `newPostsNotice` 后未清空，后续切换筛选时 `sr-only` 状态区始终播报旧的「已加载 N 条新帖」而非当前帖数。
- **改法**：`<Link>` 补充 `onPointerLeave={clearLongPressTimer}`；`PlazaPage` 在筛选/刷新变化时（或在播报后短暂延迟）将 `newPostsNotice` 置空。
