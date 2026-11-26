# V1.1-7 T1 前端交付：首包瘦身与长列表（frontend-engineer，2026-11-26）

契约：`docs/DATA.md §40`；设计规范：`docs/DESIGN.md §16`（新增）。

## 1. 首包前后对比（gzip，KiB = 1024，口径同 `tests/unit/bundle-budget.test.ts`，NODE_ENV=production）

| 口径 | 起点 | 交付 | 预算 |
| --- | --- | --- | --- |
| 界面 + 框架（首包静态链除 `local-backend-*`） | 379.0（未拆） | **137.8** | < 150 |
| `local-backend-*`（`src/data` + `src/demo`） | 含在上面 | 62.0 | 单独报告 |
| 全口径首包 | 379.0 | **199.8** | < 210 |
| 打开 `/` 首屏实际下载 JS（新访客首屏 / 进入后附近 / 回访刷新） | 379.0 | **199.8**（11 个文件，三种情况相同，首屏不触发任何动态分块） | 参考 |
| CSS | 13.4 | 13.5 | 不设 |

各阶段：路由 + 重抽屉懒加载 219.3 → 草稿 / 头像压缩改动态 import 214.8 → 首屏去 motion 210.0 → 全站去 motion 199.7 → `local-backend` 分组后界面侧 137.8。
测法：`vite build --outDir <scratchpad>`，解析 `index.html` 入口与 modulepreload 并递归静态 import；首屏实际下载用 `vite preview` + Playwright 记录 `.js` 请求。

### 首包静态链分块
| 分块 | gzip |
| --- | --- |
| `index-*`（react-dom 约 62、react-router 约 14、sonner 约 9、lucide 约 8、外壳 + 附近 + 首屏组件） | 123.5 |
| `local-backend-*`（store.ts / index.ts / api.ts + 演示数据） | 62.0 |
| `localPosts` / `react` / `dataMode` / `createLucideIcon` / `localMedia` / `plazaDb` / `jsx-runtime` / `rolldown-runtime` / `plazaSession` | 14.3 |

### 按需分块（节选，gzip KB=1000）
共 74 个 JS 分块。较大的：vaul + radix 共享块 21.2、`PostDetailPage` 17.7、`PostComposer`（含裁剪 / 视频封面编辑）15.0、`MessagesPage` 12.8、`@tanstack/react-virtual` + 虚拟列表共享块 11.0、`AuthDrawer` 7.6、`DmRoomPage` 7.3、`ComposeDrawer`（含 EmitDrawer）7.1、`SettingsPage` 7.0、`SearchPage` 6.9、`PlazaPage` 6.4。

## 2. 做法要点

- **路由懒加载**：`src/app/lazyPages.ts`（除 `/` 与外壳外 16 个页面），`AppShell` 内容列 `ChunkErrorBoundary(resetKey=pathname) > Suspense(PageSkeleton)`；BrowserRouter 默认 startTransition，站内换页旧页留到新页就绪、不出骨架。主导航悬停 / 按下 / 聚焦 `preload()`。
- **重抽屉懒加载**：`src/app/lazySheets.ts` + `LazySheet`（未打开不挂载；打开过常驻；失败底部提示）。覆盖 AuthDrawer×7 处、ComposeDrawer、PlacePickerDrawer、SafetyDrawer×6 处、PostComposer、PostEditSheet / OwnPostMoreSheet、ProfileEditSheet、NotificationSettingsSheet、DeleteAccountSheet、AdminSliceIdSheet。CropEditor / VideoFrameEditor 只被发帖抽屉与编辑资料抽屉引用，随它们的分块按需加载，未再单拆（再拆会让点「裁剪」时多一次等待）。
- **motion 瘦身（等效方案，替代 LazyMotion）**：先按官方类型声明（`framer-motion/dist/index.d.ts` 的 `LazyProps` / `LazyMotion` JSDoc）接了 `LazyMotion features={() => import(...)} strict` + `m`，实测首包仍带约 10KB motion 核心（`m` 依赖 VisualElement 等）。全站 motion 用法只有：分段胶囊 x 平移 ×6、切片指示条 layoutId、入场淡入 ×3、附近页列表 / 置顶卡退场 —— 全部改 CSS：胶囊 `transform` 300ms `--ease-soft`；切片指示条测量后 `transform + width` 350ms（不再需要 domMax）；入场 `state-in` / `fade-in`；退场用 `src/components/useExitList.ts`（保留 160ms、`inert` + 读屏隐藏，替代 `AnimatePresence initial={false}`）。生产包零 motion；减弱动效由 index.css 全局规则（系统偏好 + `<html data-motion>`）统一生效，`useReduceMotion()` 仍用于退场时长、换步淡入的分支。`motion` 依赖仅剩开发页 `/design` 使用，是否移除由负责人定。
- **其它首包减重**：`localPosts.ts` 的草稿迁移 / 清理、`identity.ts` 的头像媒体清理改动态 import（都是异步路径，语义不变），草稿 / 压缩 / 裁剪模块离开首包。
- **`vite.config.ts`**：仅加 `build.rolldownOptions.output.codeSplitting.groups = [{ name: 'local-backend', test: /src[\\/](data|demo)[\\/]/ }]`（DATA §40.4 口径拆分）。

## 3. usePlazaFeed（§40.2）

`src/app/plaza/usePlazaFeed.ts`：`{ items, nextCursor, status, reason, loadingMore, moreError, refreshing, loadMore, refresh, patch }`。第一页请求带 ticket，筛选 / 演示开关 / `epoch`（重试、拉黑、关注变化、发帖）变化等同 refresh，作废在途的第一页与下一页；`loadMore` 无游标 / 在取 / 未就绪时空操作，结果按 id 去重追加；`plazaSession.lastList` 记 `nextCursor`。哨兵 `plaza-feed-sentinel`：`nextCursor === null`（local 恒为）时不挂 IntersectionObserver、不显示任何东西；rootMargin 800px。下拉刷新手势未做（V1.2-3）。

## 4. 虚拟滚动（§40.3）测高与滚动恢复要点

| 列表 | 方案 | 测高 | 返回 / 定位 |
| --- | --- | --- | --- |
| 广场瀑布流（<768） | `useWindowVirtualizer` lanes=2、`laneAssignmentMode:'measured'`，li 绝对定位 + ul 撑高 | 每个 li 实测（含 8px 下距），估高按封面比例 × 列宽 + 标题行数 | 离开时 `takeSnapshot()` 存 `plazaSession.feedLayout`（按筛选 key + 视口宽 + 布局），回来作 `initialMeasurementsCache`，`initialOffset` = 离开时 scrollY；rAF 后 `scrollTo` 并按卡片离开时的视口 top 校正几帧，焦点回卡片 |
| 广场网格（≥768） | 按行虚拟化（3 / 2 列跟断点），上下 padding 撑住，网格照常排版 | 每行首个 li 实测（网格同行等高），gap 12 | 同上 |
| 互动通知 | `useVirtualRows`（窗口滚动，上下 padding） | 每行实测（行内回复框展开自动重测） | 点行时把列表（含翻过的页）、`freshIds`、scrollY 记入模块内存（按访客 + 筛选，用掉即清）；返回先用它渲染、后台合并第一页，rAF 后滚回并把焦点交给该行链接（离屏则 `scrollIntoView center`） |
| 评论楼层 | `useVirtualRows`：手机跟窗口，电脑右栏跟 `comments-scroll` 容器（按 selector 找） | 每组实测（展开回复自动重测） | 楼层直达那一组置顶在第 0 位、始终挂着；新一级评论插第 0 位，若不在 DOM，先把列表顶部带回可见区再等几帧交焦点 |

- 门槛 `VIRTUAL_MIN_ITEMS = 40`（`src/components/virtual.ts`），≤ 40 走原来的全量渲染（`PostFeed` / 原列表），现有 E2E 不受影响。
- 读屏：仍是 `ul > li`，虚拟时 li 带 `aria-setsize` / `aria-posinset`；DOM 顺序 = 列表顺序。
- 实测（Playwright 自测，375×812 WebKit 浅色 + 1280×800 Chromium 深色）：60+ 帖子时瀑布流挂 18 张、网格挂 12 张；50 条通知挂 21–22 行；50 组评论挂 13–22 组；滚到 2500 点进详情再返回，scrollY 与卡片视口 top 完全一致、焦点回卡片；通知返回 scrollY 一致、焦点回该行；楼层直达 `data-target` + 时刻高亮正常；`document.scrollWidth` 等于视口宽（无横滚）；无 pageerror。

## 5. data-testid 新增 / 变更

| testid / 属性 | 位置 | 说明 |
| --- | --- | --- |
| `page-skeleton`（新） | 外壳内容列 Suspense 回退 | `role=status`、`aria-busy` |
| `chunk-error`（新） | 页面分块失败卡片 | 含「刷新重试」 |
| `chunk-error-sheet`（新） | 抽屉分块失败底部提示 | 含「刷新重试」 |
| `plaza-feed-sentinel`（新） | 广场列表底部 | 有下一页时带 `data-has-more` |
| `plaza-feed-loading-more` / `plaza-feed-more-error`（新） | 哨兵内 | 只在取下一页时出现 |
| `slice-indicator`（新） | 切片栏指示条 | 原在选中按钮内，现为 tablist 的直接子元素 |
| `data-virtual`（新属性） | `post-feed` / `notification-list` / `comment-list` | 虚拟化生效时为 `true` |
| `aria-setsize` / `aria-posinset` / `data-index`（新属性） | 虚拟时的 `li`（帖子、`notification-row`、`comment-thread`） | — |
| `notification-filter-*-unread`（变更） | 通知筛选未读 | 现为包裹层（仍 `data-count`）；<768 内含 6px 圆点，≥768 内含数字徽标 |

其余已有 testid 与 `data-*` 不变。

## 6. 顺修

- `/search` 时主导航「广场」为当前项（三种宽度，`AppShell` 的 `useNavActive`；手机标签栏从 NavLink 改为 Link + `aria-current`，样式不变）。
- 「99+」横滚：消息页三段分段在 3 个「99+」下实测不溢出；真正放不下的是「互动通知」五个筛选（V1.1-6 加了「系统」后 375 下 3 个「99+」溢出 41px、「系统」被挤出屏）。改为 <768 用 6px 圆点、≥768 数字；375 实测 scrollWidth = clientWidth = 375。
- 编辑帖子后 `/search` 缓存：详情页 `patchPost` 同步调用新增的 `patchSearchPost`（编辑、同感、收藏、评论数都同步）。

## 7. 自检

- `pnpm typecheck` ✓｜`pnpm lint` ✓（0 error 0 warning；`virtual.ts` 一处 `react-hooks/incompatible-library` 行内豁免并注明原因）｜`pnpm test` 66 文件 2259 过 28 跳（含 `bundle-budget` 3/3）。
- `pnpm dlx impeccable detect src/app src/components` 与 `detect http://localhost:5199/`：0 项。
- 截图（浅 / 深、375 / 1280，均在 scratchpad，未入库）：首屏、附近、广场虚拟列表滚动与返回、通知 50 条与返回、楼层直达、评论到底、懒抽屉（登录 / 发起 / 发帖）、分块失败卡片、筛选未读圆点。
- 未跑 Playwright E2E（按派活约定交 qa）。
