# V1.3-6b 成员 A 开发报告：T1 个人主页精修 + 6a 遗留低项

## 改了什么、为什么
1. **个人主页 `UserProfilePage.tsx`**
   - 名片区：头像从 56 放大到 72，和「昵称 + 徽章 / 引力号」并排一行。简介改为另起一段、占满整宽，原来缩在头像右侧窄列，手机上一行少放约 5 个字。间距统一到 4 的倍数（mt-1.5 改 mt-1 / mt-4，py-3.5 改 p-4）。本人空简介提示改为「点「编辑资料」写一句」。
   - 页头：名片已有大号昵称，页头 `h1` 平时设为透明，名片昵称滚出 56px 页头下沿后再淡入（IntersectionObserver）。`h1` 一直留在 DOM 里，换页焦点和读屏不受影响。
   - 按钮：关注 / 回关 / 已关注 / 互相关注 / 私信 / 复制主页链接去掉图标，只留文字（DESIGN「不要每个按钮都配图标」）。文案和 `aria-pressed` 不变。
   - 「公开帖子」区头：改成和「我的」分组列表一样的写法（13px、左缩 16），篇数紧跟在标题后面，不再单独挂在右边。`profile-post-count` 节点只含数字，原样保留。
   - 本人空状态：「去广场发帖」改为「发第一篇帖子」，直接调 `openPostComposer` 打开发帖抽屉。
   - 骨架屏按新层级同步调整。
   - `MePage.tsx`：名片里的间距按 4 的倍数对齐（简介 mt-2、引力号行 gap-1）。
2. **L-1 键盘开合时抽屉跳位**（`useKeyboardInset.ts` + `index.css`）：在 motion-safe 下，抽屉的 `bottom` 和 `max-height` 用同一段 220ms `--ease-soft` 过渡，`.kb-dock` 的 `bottom` 也一样。这条规则同时写上了 vaul 原有的 `transform 0.5s` 过渡，免得覆盖拖拽回弹。过渡结束后再对齐一次聚焦字段。最后一个抽屉关闭后，监听和变量多留 240ms 才清掉。实测在键盘未收时关闭，`data-keyboard` 约 240ms 后才移除，抽屉会从键盘上沿滑进键盘，不再先掉到底。如果中途焦点离开，照常清掉变量，抽屉跟着过渡下去。
3. **L-4「发起」面板在电脑宽度离按钮太远**（`ComposeActionSheet.tsx`、`AppShell.tsx`、`index.css`）：≥1024 时面板在左栏「发起」按钮正下方 8px 弹出，左边对齐，宽度取 max(按钮宽, 360)。下方放不下时翻到按钮上方，上下都放不下就贴视口底。其他处理：遮罩透明，12px 圆角，`--line-strong` 描边 + `shadow-float`（已写入 DESIGN §3 白名单）；不显示把手和「取消」，标题只留给读屏；`handleOnly` 防止被鼠标拖动；入场 180ms（opacity + scale 0.96，从按钮一侧展开），退场 140ms。锚点是左栏按钮上新增的 `data-compose-anchor`。手机和平板仍是原来的底部抽屉。
4. **L-5 横屏键盘**（`index.css`）：布局视口高 ≤480 且键盘弹起时，改为整只抽屉滚动：纵向 flex 子项不收缩，抽屉 `overflow-y:auto` + `touch-action:pan-y`，同时去掉 vaul 的 `::after` 补底块（它会落进滚动内容，盖住正文）。`revealInSheet` 也把抽屉本身算作可滚容器。实测 812×375、键盘 200：抽屉可视 163px，简介标签和输入框都对齐在可见区里，滚到底能看到「保存」。代价是这种状态下不能下拉关闭。
5. **code L-3**：`revealInSheet` 的 rAF 和过渡后的二次对齐计时器，在换字段、键盘收起、拆监听时都会取消；分享卡首帧等待的 `setTimeout` 在 effect 取消时清掉。**code L-4**：分享卡抽屉关闭 300ms 后（等退场走完）把画布缩成 0×0、清空 dataURL state 并重置 `doneKey`，下次打开重画。出完整版后，无图版画布也立即释放。

## 截图（`reports/2026-12-04-v1.3-6b-A/`）
`{m,d}-{light,dark}-{me,profile-self,profile-other,follows,compose}.png`（m = 375×812 WebKit，d = 1280×800 Chromium），以及 `m-landscape-kb-bio.png` / `m-landscape-kb-save.png`（812×375，模拟键盘 200）。四组截图都无横向溢出（scrollWidth − clientWidth = 0）。

## 验证
- `pnpm typecheck` 通过；`pnpm lint` 通过；`pnpm test` 69 个文件 1216 过、11 跳过（含 bundle-budget）。
- `VITE_DATA_MODE=api pnpm build`：主首包（index.html 入口 + modulepreload，共 29 个 JS）**146.68KB gzip**。
- E2E（local）：sheet-keyboard + nav-shell + social-graph 39 过、5 跳过（视口分组）；emit-signal + account + dm + guest-readonly 63 过、1 跳过；launch-v13 + visitor-identity 28 过。
- `impeccable detect`：只有 1 条 `overused-font`（Geist，DESIGN §2 指定，早已存在）。

## 已知问题 / 说明
- 「搭子数」：`UserProfileView.counts` 只有关注 / 粉丝 / 互关，没有搭子数字段。本轮不加，需要的话请负责人先定 DATA 契约。
- 拖拽过抽屉后，vaul 会留下行内 `transition`，之后键盘开合又会直接跳位。这只在先拖动、再弹键盘时出现，可以接受。
- 平板（768–1023）的「发起」面板仍是中栏底部抽屉，没有改。
- L-1 / L-5 只在 Playwright 里模拟验证过，还需要真机（iOS Safari）看一眼。

## R3 收口（code-v1.3-6b M-1）
- 问题：`ComposeActionSheet.tsx` 的定位 ref 回调依赖 React 19 的「ref 回调返回清理函数」，但 vaul 1.1.2 的 composeRefs 会丢掉这个返回值。结果每开一次面板，就泄漏一个 `resize` 监听，并一直引用着已脱离文档的节点。
- 改法：卸载函数存进 `detachAnchorRef`。每次 ref 回调（包括关闭时传入 `null`）先执行上一次的卸载函数，再挂新的监听。组件卸载时由 `useEffect` 清理函数再执行一次兜底。不改变定位行为。
- 验证：`pnpm typecheck`、`pnpm lint` 通过。这个组件没有对应的 vitest。按负责人要求，没有跑 E2E 和 build。
