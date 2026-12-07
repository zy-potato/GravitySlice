# V1.4-3 设计审查报告（媒体查看器 F4 + 回到顶部与再点当前 Tab F5 + V1.4-2 遗留收口）

- **审查日期**：2026-12-07
- **审查对象**：`V1.4-3`（`MediaViewer` 全屏图文/视频查看器、`BackToTop` 与再点当前 Tab、以及 `design-v1.4-2` 遗留项收口）
- **结论**：**可合并**（无高优阻塞项；记录 1 项中优、2 项低优供下轮顺手打磨）

## 1. 审查依据

- 规范基线：`docs/DESIGN.md`（§1–§6、§18、§19）、`docs/V1.4-UX-ITERATION.md`（F4 / F5）、`reviews/design-v1.4-2.md`。
- 核心代码：`MediaViewer.tsx`、`BackToTop.tsx`、`PostCard.tsx`、`PostCarousel.tsx`、`PostVideoPlayer.tsx`、`CommentComposer.tsx`、`PostDetailPage.tsx`、`PlazaFilters.tsx`、`PostComposer.tsx`、`DmRoomPage.tsx`、`AppShell.tsx`、`src/styles/index.css`。
- 实机视觉：逐一核验 `test-results/run-34450/` 下 375px 手机与 1280px 电脑共 8 张渲染 PNG 截图（广场卡片预览钮、全屏图片查看器、全屏视频查看器、广场回到顶部悬浮钮）。

## 2. 阻塞问题（高）

无。

## 3. 非阻塞问题（中 / 低）

1. **【中】纯黑查看器内关闭 / 翻页钮在纯黑底上无悬停反馈，且浅色主题下 `focus-ring` 偏移环发白**
   - **位置**：`src/components/MediaViewer.tsx:369,801,814`（见 `v143-media-viewer-image-desktop.png`、`v143-media-viewer-video-desktop.png`）。
   - **说明**：① 按钮底色 `bg-black/55 hover:bg-black/75` 叠在纯黑 `bg-black` 舞台上合成后始终是纯黑，电脑端悬停无底色变化、轮廓不可辨；② 直接复用全站 `focus-ring`（带 `focus-visible:ring-offset-bg`），浅色主题下 `--bg` 为 `#F7F7F5`，键盘聚焦会在纯黑背景上蹦出一圈突兀的 2px 近白偏移环。
   - **改法**：按钮改为黑底可见的表面与悬停态（如 `bg-black/55 ring-1 ring-white/15 hover:bg-white/20`），并覆盖 `focus-visible:ring-offset-black`（同步核对浅色 `--focus-ring` `#C2410C` 在纯黑上的对比度 4.06:1 已过 3:1，亦可显式改用深色亮橙或白环提升清晰度）。

2. **【低】`BackToTop` 在 `lg` 断点用 `lg:bottom-6` 覆盖了 `--site-badge-reserve`**
   - **位置**：`src/components/BackToTop.tsx:66`。
   - **说明**：`md:` 已声明 `md:bottom-[calc(env(safe-area-inset-bottom)+var(--site-badge-reserve)+24px)]`，紧跟的 `lg:bottom-6` 把电脑端压回固定 `24px`，偏离 `DESIGN.md §4`「`--site-badge-reserve` 为全站唯一站点标识预留调节点」约定。
   - **改法**：删除 `lg:bottom-6`，直接沿用 `md:` 的计算值。

3. **【低】新增预览 / 全屏按钮的按压缩放、图标线宽及快捷键声明微偏离基线**
   - **位置**：`src/app/plaza/PostCard.tsx:290,292`、`src/app/plaza/PostCarousel.tsx:170,172`、`src/app/plaza/PostVideoPlayer.tsx:490,607,609`。
   - **说明**：① 三处新增按钮使用 `active:scale-[0.94]` / `0.95` 与 `Maximize2` 线宽 `1.75` / `1.6`，与 `DESIGN.md §5 / §6` 统一令牌（`active:scale-[0.97]`、`strokeWidth={1.5}`）略有出入；② `PostVideoPlayer` 本轮新增 `F` 键进全屏，但 `aria-keyshortcuts="Space K M ArrowLeft ArrowRight"` 未同步补 `F`。
   - **改法**：统一改为 `active:scale-[0.97]`、`strokeWidth={1.5}`，并给 `aria-keyshortcuts` 补上 `F`。

## 4. 视觉核验与 `design-v1.4-2` 遗留收口确认

- **关键规范全面达标**：
  - **44px 热区**：`MediaViewer` 关闭/翻页钮（`size-11`）、`BackToTop`（`size-11`）、`PostCard` 预览钮（`size-7` + `after:-inset-2` = 44px）、`PostCarousel` / `PostVideoPlayer` 全屏钮（`size-9` + `after:-inset-1` = 44px 或 `size-11`）全部达标。
  - **强调色与投影克制**：新增控件全部中性色或纯黑/白，零新增强调色；全站仅 `BackToTop` 新增 `shadow-float` 并已补入 `docs/DESIGN.md §3`。
  - **手机/电脑布局与零重叠**：375px 下 `BackToTop` 与右下角「+ 发起」浮钮右缘对齐、垂直净间距 12px（`+76px` vs `+16px + 48px`）、零重叠；1280px 落于右下空白区零遮挡；广场卡片右下角 28px 预览圆钮不遮挡顶部「演示 / 精选 / 张数 / 时长」角标。
  - **动效与无障碍**：FLIP 原位过渡 `240ms`（≤ 300ms）、减弱动效下直接跳过位移缩放、回顶尊重 `scrollBehavior()` 且键盘回车交还焦点至 `#main-content h1`；查看器具备 `role="dialog" aria-modal="true"`、`lockBodyScroll`、`trapTabKey` 与焦点归还。
- **`design-v1.4-2` 遗留全部闭环**：中 1（`PostComposer` / `PlazaFilters` 透明 `<select>` 显式 `text-base`）、中 2（`DmRoomPage` 占位词精简为「发一条消息请求」/「说点什么」）、低 1（`CommentInputOverlay` 补 `trapTabKey` 闭环，`@` 钮未激活态与表情钮统一透明底）、低 2（`DESIGN.md §4` 清理旧抽屉键盘补偿文案并指向 §18）均已落实。

---

## 交接摘要

- **做了什么**：对照 `docs/DESIGN.md`（§1–§6、§18、§19）、`docs/V1.4-UX-ITERATION.md` 与 `reviews/design-v1.4-2.md`，独立完成 V1.4-3 代码审查与 8 张 375px / 1280px 实机渲染截图核验，给出「可合并」结论。
- **改了哪些文件**：仅新增 `reviews/design-v1.4-3.md`（未改动任何业务代码、测试或其他文档）。
- **如何验证**：已逐一用 `read_file` 审阅 `test-results/run-34450/` 下全部 8 张 375/1280 PNG 截图，核对全站 `shadow-float` 与 `BackToTop` 挂载清单，并逐行确认 `design-v1.4-2` 四项非阻塞项已闭环。
- **已知问题**：无阻塞项；记录 1 项中优（纯黑查看器按钮悬停无视觉反馈及浅色主题 `focus-ring` 偏移环发白）与 2 项低优（`BackToTop` `lg:bottom-6` 覆盖 `--site-badge-reserve`、新增按钮缩放/图标线宽及 `aria-keyshortcuts` 细微偏差）。
- **需要谁配合**：负责人可按「可合并」推进 V1.4-3 合并与收尾，上述 3 项非阻塞小项记入 `docs/STATUS.md` 遗留小项待下轮顺手打磨。
