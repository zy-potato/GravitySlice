# 设计审查报告 — V1.4-6b（高频交互打磨 + 6a M-4 落地页媒体收敛）

- **审查日期**：2026-12-07
- **审查范围**：V1.4-6b 全部前端变更（B1 自动存草稿轻字提示、B2 评论收起回复、B3 附近/消息/广场下拉刷新、B4 评论 `@` 自动联想、C1 长按帖子快捷菜单、C3 广场顶部「有 N 条新帖」胶囊、C4 本人主页吸顶「帖子/收藏」双 Tab、D1 卡片非媒体区双击点赞与零看图延迟、D2 发帖/编辑/详情 `@` 提及）及 6a M-4 落地页桌面媒体收敛。
- **审查基准**：`docs/DESIGN.md`（§0–§6、§17–§21）。

---

## 审查结论

**结论：有条件暂缓放行（2 项高优先级阻塞问题需返工修复，修完即可放行）**。

本轮整体对 `docs/DESIGN.md` 的核心视觉纪律执行到位：
- **达标项确认**：
  - **C4 本人主页双 Tab**（`UserProfilePage.tsx`）：实底 `bg-bg` 紧贴 `h-14` 页头（`top-14`）、零毛玻璃、中性 `bg-text` 指示条、44px 高度、`role="tablist"` + 方向键/Home/End 漫游焦点、他人主页严格不露出收藏。
  - **C3 「有 N 条新帖」胶囊**（`PlazaPage.tsx`）：高对比中性反转色（`bg-text text-bg`，不占强调色）、`shadow-float`、`h-9` + `after:-inset-y-1` 凑足 44px 热区、`tnum` 数字。
  - **C1 快捷菜单抽屉**（`PostQuickMenuSheet.tsx`）：纯操作菜单零文本输入，符合移动端输入三分法（§18）；行高 `min-h-11`、`focus-ring-inset` 顺沿圆角、`Heart`/`Star` 用中性 `text-text`、危险项用 `text-danger`。
  - **D1 零看图延迟**（`PostCard.tsx`）：双击判定严格限定在非媒体区 `bodyRef` 且排除键盘回车/修饰键，封面图/视频/文字封面、全屏预览钮、同感钮均保持 0ms 零延迟。
  - **B1 / B2 / B3 / 6a M-4**：自动存草稿轻字提示（13px 次级/危险色 + `tnum`）、评论「收起回复」44px 高且与「展开回复」共享引导横线对齐、附近/消息/广场统一 `PullToRefreshIndicator`、`PublicPostPreviewPage` 桌面视频与纯文字封面已统一收敛 `md:max-w-[460px]`。

---

## 高（阻塞，必须修复）

### H-1：`PostComposer` 底部工具栏在 375px 手机视口下横向溢出并裁切「草稿 N」
- **位置**：`src/app/plaza/PostComposer.tsx:1531-1609`
- **问题**：D2 在左侧工具条新增第 5 颗 `44px` 图标钮（`@`），左侧最小宽度升至 `5 × 44 + 4 × 2 = 228px`；同时 B1 停笔 1.2s 自动存草稿，使普通用户输入后必然同时呈现右侧「清空」（`~50px`，`shrink-0`）与「草稿 N」（`~79–85px`，`shrink-0`），右侧宽 `~135–141px`。叠加容器 `px-3`（24px）与 `gap-2`（8px），整行最小需 **395–401px**，在基准手机宽度 `375×812`（内宽 351px）下溢出屏幕右缘 ≥20px，「草稿 N」被直接裁切（320/360px 更严重）；且左侧图片/视频/地点钮缺少 `shrink-0`。
- **改法**：将「清空」与「草稿 N」挪至工具条上方与 `composer-autosave-status` 同行（左轻字状态、右清空/草稿，`flex items-center justify-between gap-2 pb-1`），或为底栏启用 `flex-wrap` 并给左侧 5 枚图标统一补 `shrink-0`，保证 `320px–375px` 零横向溢出且全员保住 `44×44` 触控热区。

### H-2：`useMentionPicker` 候选面板存在 WAI-ARIA 违规属性与非法子结构
- **位置**：`src/app/plaza/useMentionPicker.tsx:254-302`
- **问题**：
  1. `<button role="option" aria-selected={isSelected} aria-pressed={isSelected}>` 在 `role="option"` 上叠加了 WAI-ARIA 禁止的 `aria-pressed`（会触发 axe-core `aria-allowed-attr` 严重违规）。
  2. `role="listbox"` 容器内直接混放了非 `option` 子节点（`筛选：@xxx`、`加载互关与搭子中…`、空态提示 `<span>`），违反 `aria-required-children`，且多选列表未声明 `aria-multiselectable="true"`。
- **改法**：
  1. 外层面板容器改回普通 `<div>`（保留 `data-testid={`${testIdPrefix}-picker`}`），将 `筛选：@xxx` 及加载/空态提示（可设 `role="status"`）放在外层；
  2. 仅在有候选项时用 `<div role="listbox" aria-multiselectable="true" aria-label="可提到的互关或搭子" className="flex w-full flex-wrap items-center gap-1.5">` 包裹候选项；
  3. 删除 `<button role="option">` 上的 `aria-pressed`，仅保留 `aria-selected={isSelected}`。

---

## 中（建议本轮顺修或记入遗留）

### M-1：D1 双击点赞心形浮标在减弱动效模式下静态滞留遮挡卡片文字 620ms
- **位置**：`src/app/plaza/PostCard.tsx:119-128, 335-346`；`src/styles/index.css:252-273`
- **问题**：浮标用 `motion-safe:double-like-burst` 挂动画；当开启 `prefers-reduced-motion: reduce` 或 `<html data-motion="reduce">` 时动画类不生效，不透明圆标（`bg-surface/95`）会静态盖在卡片标题/作者上方 620ms 后骤然消失，与 `index.css` 注释「减弱动效下静默收束」及 `DESIGN.md §6` 不符。
- **改法**：在 `triggerDoubleLike` 中检查 `prefersReducedMotion()` 跳过 `setBurstKey`（底行 `CardLikeButton` 已即时切为实心），或给心形圆标补 `motion-reduce:hidden`。

### M-2：C1 卡片触屏长按缺少原生 callout / 选字抑制，易与系统菜单冲突
- **位置**：`src/app/plaza/PostCard.tsx:130-154, 260-277`
- **问题**：`<Link>` 为原生 `<a>`，`LONG_PRESS_MS = 480ms`；移动端系统链接长按预览或 `contextmenu` 常在 `400–500ms` 触发，此时若 `longPressFiredRef.current` 仍为 `false` 将无法拦截，且未禁用 `touch-callout` 与选字，容易出现系统菜单/文字选框与 `PostQuickMenuSheet` 重叠弹出。
- **改法**：当传入 `onLongPress` 时给 `<Link>` 添加 `[-webkit-touch-callout:none] select-none`，并记录 `pointerType`；触屏长按计时进行中（`longPressTimerRef.current !== null` 且非 mouse）同样在 `onContextMenu` 中 `preventDefault()`（保留桌面右键菜单正常可用）。

### M-3：`PostQuickMenuSheet` 链式拉起二级抽屉时同帧叠加且可能抢回焦点
- **位置**：`src/app/plaza/PostQuickMenuSheet.tsx:44-51, 59`；`src/app/plaza/PlazaPage.tsx:644-669`
- **问题**：`run()` 同步关闭本抽屉并立即执行 `onSafety` / `onConvertToSignal`，导致本抽屉 220ms 退场动画与 `SafetyDrawer` / `ComposeDrawer` 入场同屏叠加，且本抽屉退场结束触发 `onCloseAutoFocus={returnFocus}` 时可能将焦点抢回背后的帖子卡片。
- **改法**：对会打开二级抽屉/弹窗的操作（`onSafety`、`onConvertToSignal`），参考 `PostEditSheet.tsx` 的 `OwnPostMoreSheet` 等待退场时长（减弱动效下 0ms）后再打开，或在链式切换时跳过 `returnFocus`。

### M-4：`@` 已选芯片、候选项与详情正文 `@` 链接高度仅 28px，未补齐 44px 触控热区
- **位置**：`src/app/plaza/useMentionPicker.tsx:243, 281`；`src/app/plaza/PostDetailPage.tsx:967`
- **问题**：三处胶囊均使用 `h-7`（28px）且无 `after:` 扩展热区，手机端（尤其贴近键盘上沿的候选区）点按偏挤，不符合 `DESIGN.md §4` 44px 触控热区要求。
- **改法**：视觉微调至 `h-8`（32px）并加 `relative after:absolute after:inset-x-0 after:-inset-y-1.5 after:content-['']` 凑足 44px 命中高度，容器纵向间距用 `gap-y-2` 防上下热区互压。

---

## 低（细节打磨与规范同步）

1. **投影白名单与动效时长同步**（`docs/DESIGN.md §3, §6`、`src/styles/index.css:272`）：`PlazaPage`「有 N 条新帖」胶囊与 `PostCard` 双击心形浮标合理使用了唯一投影 `shadow-float`，建议补入 `DESIGN.md §3` 白名单；`double-like-burst` 总长 `560ms`（含入场/停留/淡出），可微调至 `480ms` 并在 §6 补记。
2. **键盘焦点收口与分层 Escape**：
   - `PlazaPage.tsx:296-301`（C3）：点击「有 N 条新帖」回顶后按钮卸载，焦点落回 `body`，建议仿 `BackToTop` 将焦点交回 `#main-content h1`。
   - `PostComments.tsx:361-375`（B2）：点击「收起回复」后按钮卸载，建议把焦点交给同位置新出现的 `comment-expand` 按钮。
   - `PostComposer.tsx:2087` / `PostEditSheet.tsx:410`（D2）：仅 `<textarea>` 拦截了 `Escape` 关闭 `@` 面板，若焦点在候选项上按 `Escape` 会直接触发 `FormModal` 关闭；建议将 `Escape` 分层拦截抬升至面板/工具条容器层。
3. **图标规格、强调色历史遗留与主页 Tab 微调**：
   - `useMentionPicker.tsx:226, 250`（`AtSign strokeWidth={1.6}`、`X size={12} strokeWidth={1.75}`）与 `PlazaPage.tsx:472`（`ArrowUp strokeWidth={1.75}`）可统一为 `strokeWidth={1.5}`；发帖工具栏 `AtSign` 为 `18px`（同排其余 4 枚为 `20px`），可按场景传参对齐。
   - `PostDetailPage.tsx:501` 评论 `@` 沿用了 `accentChips: true`（橙色芯片），后续建议统一为与发帖/编辑/正文一致的中性样式，更严格守住 §1.2 强调色白名单。
   - `UserProfilePage.tsx:731, 748, 771`：本人主页 `<section aria-labelledby>` 切到「收藏」时仍指向 `profile-tab-posts`，可随 `profileTab` 动态切换；吸顶页头 + Tab 共 `100px`，列表内 `scroll-mt-16` 可提至 `scroll-mt-28` 避免键盘聚焦行被吸顶 Tab 压住上缘。
   - `PublicPostPreviewPage.tsx:104, 299`（V1.4-5 遗留顺记）：顶栏与底栏仍带 `backdrop-blur-sm`，后续可改为实底 `bg-bg` / `bg-surface` 以保持全站仅 `SliceBar` 一处毛玻璃（§4）。

---

## 复审结论（2026-12-07）

**结论：复审通过，予以放行。**

逐项核对修复 diff 结果：
- **H-1（已闭环）**：`PostComposer.tsx:1540-1637` 已将「清空 / 草稿 N」上移至与 `composer-autosave-status` 共用顶行（左 `min-w-0 flex-1 truncate`、右 `shrink-0`），下方 5 枚图标统一 `size-11 shrink-0` 且 `@` 同步为 `20px`，`320px–375px` 零横向溢出。（极小余项：`composer-clear` 的 `h-9!` 后续可顺手补 `after:-inset-y-1` 与旁边「草稿 N」一致，不阻塞。）
- **H-2（已闭环）**：`useMentionPicker.tsx:242-335` 外层 `*-picker` 已改为普通 `<div>` 承载筛选文案与 `role="status"` 加载/空态，仅在有候选时以 `<div role="listbox" aria-multiselectable="true">` 包裹 `<button role="option" aria-selected={isSelected}>`，已清除违规 `aria-pressed` 并补充容器级分层 `Escape` 拦截。
- **M-1 ~ M-4 与低项（已闭环）**：`PostCard.tsx` 减弱动效跳过浮标 + `motion-reduce:hidden`、触屏长按 `[-webkit-touch-callout:none] select-none` 与非 mouse 计时中 `onContextMenu` 拦截、`PostQuickMenuSheet.tsx` 二级抽屉 240ms/0ms 错峰与跳过 `returnFocus`、`useMentionPicker.tsx` / `PostDetailPage.tsx` `@` 胶囊 `h-8` + `after:-inset-y-1.5` 凑足 44px 热区、`double-like-burst` 480ms、图标 `strokeWidth={1.5}`、`PostComments` 收起焦回展开钮及 `UserProfilePage` 动态 `aria-labelledby` 均已验证到位。余下历史遗留（评论 `accentChips`、`PublicPostPreviewPage` 历史 `backdrop-blur-sm`）记入后续打磨，不阻塞 V1.4-6b 放行。
