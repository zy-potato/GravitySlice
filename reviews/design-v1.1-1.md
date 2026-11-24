# 设计与交互审查报告：V1.1-1（个人主页、关注图谱与双层关系标识）

- **审查日期**：2026-11-24
- **审查范围**：V1.1-1 全部前端界面与令牌对齐实现
  - 规范与样式：`docs/DESIGN.md`（全篇及 `§11`）、`docs/DATA.md §33`、`src/styles/index.css`
  - 公共组件：`src/components/RelationBadges.tsx`、`src/components/BuddyBadge.tsx`、`src/components/DemoBadge.tsx`、`src/components/SafetySheet.tsx`、`src/components/AppToaster.tsx`
  - 个人主页与关系列表：`src/app/profile/UserProfilePage.tsx`、`src/app/profile/FollowListPage.tsx`、`src/app/profile/FollowPillButton.tsx`、`src/app/profile/profilePath.ts`
  - 广场与帖子详情：`src/app/plaza/PlazaFilters.tsx`、`src/app/plaza/PlazaPage.tsx`、`src/app/plaza/PostCard.tsx`、`src/app/plaza/PostDetailPage.tsx`、`src/app/plaza/PostComments.tsx`
  - 我的与路由外壳：`src/app/me/MePage.tsx`、`src/app/me/BuddySections.tsx`、`src/app/App.tsx`
- **实测环境**：
  - 静态扫描：`pnpm --offline dlx impeccable detect` 扫描上述全部界面与样式文件 + PCRE2 令牌/图标静态全量校验
  - 真实浏览器多视口实测（Playwright Chromium，独立端口 `5179`，用完已释放并清理临时截图）：`375×812`（移动）、`1024×768`（窄栏桌面）、`1280×800`（标准桌面），浅色（`light`）与深色（`[data-theme="dark"]`）覆盖，涵盖双正式账号长昵称/长简介 +「搭子 + 互关」并发、广场三流、关注三 Tab 键盘漫游、个人主页、帖子详情（含 320px 右栏评论回复）、我的页面及中性不可见/空态，并完成逐帧截图目视核验与 DOM 边界/热区/焦点环实测。
- **审查结论**：**可合并**（首轮 1 项 P0、2 项 P1、3 项 P2 已于第二轮独立复审全部闭环）

---

## 一、总体评价与亮点

本次 V1.1-1 的信息架构与视觉克制整体延续了比赛版定型的生活工具调性：

1. **中性色主导与唯一强调色克制**：全站 90%+ 面积保持 `--bg` / `--surface` / `--subtle` 中性层次。广场三流切换条（`发现 / 同城 / 关注`）、关注三 Tab、个人主页「已关注 / 互相关注」态以及列表/详情作者条的 `FollowPillButton`（未关注 `bg-text text-bg` 高对比中性实底、已关注 `--subtle` 次级文字胶囊）均不占用 `--accent`；个人主页仅在查看他人主页且未关注时将单一焦点按钮「关注 / 回关」设为 `primary`（`--accent`），全站品牌强调焦点未被动稀释。
2. **双层关系语义与视觉分层清晰**：`BuddyBadge`（线下认证「搭子」，`--subtle` 实底 + 500 字重主文字色 + 无描边）与 `MutualBadge`（线上「互关」，`1px --line-strong` 描边 + 次级文字色）在个人主页、关注列表、广场卡片独立关系行、帖子详情作者条与评论区并排展示时，主次层级一眼可辨；两者在数据与界面操作上正交解耦，拉黑后个人主页与列表立即切换为中性 `EmptyState`（零「拉黑」提示词）。
3. **跨页边界态与零横向溢出**：`profile-missing`、`follows-empty`、`plaza-following-empty` 文案大白话且带明确引导操作；`ProfileSkeleton` 与 `FollowListSkeleton` 结构对称且具备 300ms 防闪屏延迟；第二轮复审实测 `375×812`、`1024×768`、`1280×800` 全部页面文档级 `scrollWidth === innerWidth`（零整页横向溢出），嵌套交互 DOM 检查（`a a` / `a button` / `button a`）为 0，全页可交互触控热区均达 ≥ 44×44px。
4. **令牌与图标规范严谨**：V1.1-1 新增界面零硬编码十六进制颜色、零 `transition-all`、零 emoji 当图标、全部使用 `lucide-react` `strokeWidth={1.5}`，数字/引力号/三项计数全部启用 `tnum`；`impeccable detect` 在全部 18 个 TSX 目标文件与二轮修改的 9 个 TSX 文件中均为 0 告警（仅基线 `src/styles/index.css:6` 的 `Geist` 字体提示）。

---

## 二、首轮问题复审与闭环记录

| 编号 | 级别 | 问题摘要 | 修复方式与二轮实测核验结果 | 状态 |
| --- | --- | --- | --- | --- |
| **F-1** | **P0** | `PostCard` 底行在同时展示「搭子 + 互关」时，`375×812` 下作者代号被挤压至 `0px` 且徽章与 `CardLikeButton` 重叠（`1280×800` 下代号亦被压至 `3.5px`） | `src/app/plaza/PostCard.tsx:153-176` 将 `RelationBadges` 移至 `caption` 下方、作者底行之上的独立关系行（`grid` 模式外包 `mt-auto pt-2` 保持同行底边对齐），底行恢复纯净 `20px 头像 + 代号(truncate) + 同感占位`。二轮 Playwright 在 `375×812` / `1280×800` 浅深色实测 `cardIssues: []`，截图目视代号与双徽章均清晰完整、零碰撞 | **已闭环** |
| **F-2** | **P1** | `FollowListPage` 顶部 `follows-tabs` 紧贴 `sticky top-0 z-20` 页头，键盘聚焦 Tab 时 `focus-ring` 上沿被页头完整裁切；长列表反向 Tab 易被遮挡 | `src/app/profile/FollowListPage.tsx:331` 为 `follows-tabs` 增加 `pt-1`，并为 Tab、行链接、`FollowPillButton`、分页按钮及 `UserProfilePage.tsx` 控件补充 `scroll-mt-16`。二轮实测 `tabTop: 60 > headerBottom: 56`，`1280×800` 深色截图目视确认橙色焦点环四边完整可见 | **已闭环** |
| **F-3** | **P1** | `PostDetailPage` 无引力号作者条 `<Link>` 仅 `36px` 高；`PostComments` 头像独立 `<Link>` 带 `aria-hidden` + `tabIndex={-1}` 且仅 `20/32px`，`comment-author-link` 高仅 `20px` | `src/app/plaza/PostDetailPage.tsx:699` 增加 `min-h-11 py-1`；`src/app/plaza/PostComments.tsx:116-128` 移除头像独立 `<Link>`，为 `comment-author-link` 添加 `relative inline-flex min-w-[3.5em]` 与 `after:-inset-y-3`（不含 `overflow-hidden`，内层 `span.truncate`）。二轮实测演示帖 `authorLinkH: 44px`、`comment-author-link` `hitH: 44px`，全量 `smallTargets: []` | **已闭环** |
| **F-4** | **P2** | `PlazaFilters` 三流 `plaza-feed-tabs` 缺 `aria-controls` 与 `role="tabpanel"` 语义关联 | `src/app/plaza/PlazaFilters.tsx:29, 102-106` 与 `src/app/plaza/PlazaPage.tsx:303, 308-314` 补齐 `aria-controls="plaza-feed-panel"` 与 `role="tabpanel"` / `aria-labelledby`。二轮实测全部 3 枚 Tab 均绑定 `plaza-feed-panel`（`tabpanelCount: 1`） | **已闭环** |
| **F-5** | **P2** | 极端四标叠加在 `375px` 关系行与 `312px` 桌面右栏回复中代号可读余量极窄 | `src/app/profile/FollowListPage.tsx:427-430` 与 `src/app/plaza/PostComments.tsx:118-128` 作者名行启用 `flex-wrap gap-x-1.5 gap-y-1` 且名称 `min-w-[3.5em] max-w-full`。二轮实测 `375×812`、`1024×768`、`1280×800` 均自然换行、完整代号清晰且零水平溢出 | **已闭环** |
| **F-6** | **P2** | 宽屏 `AppToaster` 在 `/follows` 页沿用 `88px` 顶距微幅压住 `follows-tabs` 下沿 | `src/components/AppToaster.tsx:37` 将 `/u/:sliceId/follows` 与 `/me/follows` 设为 `112px` 顶距（置前匹配），并同步更新 `docs/DESIGN.md §11.1` | **已闭环** |

---

## 三、审查清单核对总表（第二轮复审）

| 审查维度 | 核对结果 | 实测依据与说明 |
| --- | --- | --- |
| 视觉克制、令牌与图标规范 | **通过** | 90%+ 中性色；`--accent` 仅用于个人主页单一主关注态；`FollowPillButton` 与广场三流全中性；`tnum` 全覆盖；全量 `lucide-react strokeWidth={1.5}`，无 emoji；`impeccable detect` 全目标 TSX 文件 0 告警 |
| 双层关系标识层次（`搭子` vs `互关`） | **通过** | `BuddyBadge`（`--subtle` 实底）与 `MutualBadge`（`--line-strong` 描边）层级分明；`PostCard` 独立关系行、个人主页、关注列表、帖子详情作者条与评论区均清晰可辨且零遮挡 |
| 焦点环（`focus-ring` / `focus-ring-inset`） | **通过** | 个人主页/「我的」三项计数格与入口、`FollowListPage` `follows-tabs`（四边完整不被页头裁切）与行内控件、`plaza-feed-tabs` 焦点环全部正常可见；`scroll-mt-16` 防吸顶遮挡 |
| 键盘 `tablist` 与读屏语义 | **通过** | `plaza-feed-tabs` 与 `follows-tabs` 漫游 `tabIndex` + `ArrowLeft`/`ArrowRight`/`Home`/`End` + `aria-controls` + `role="tabpanel"` 均实测通过 |
| 44×44px 触控热区与嵌套交互 | **通过** | 全量界面 `smallTargets: []`（`PostDetailPage` 无引力号作者条 `44px`、`PostComments` `comment-author-link` 扩展热区 `44px`、`FollowPillButton` 扩展 `44px`）；嵌套交互 DOM 检查为 `0` |
| 375×812 / 1024×768 / 1280×800 浅深色与边界态 | **通过** | 浅色与深色（`[data-theme="dark"]`）对比度清晰；全视口文档级 `scrollWidth === innerWidth`；`profile-missing`、`follows-empty`、`plaza-following-empty`、骨架屏、宽屏 `AppToaster` 偏移及长代号折行均达标 |
| 动效克制与减弱动效降级 | **通过** | `FeedTabBar` 弹簧 300ms 且支持 `useReducedMotion()`；按压 140ms `--ease-soft`；无 `transition-all` |
