# 设计审查 V1.3-6b（R2）：个人主页第③批 / 电脑「发起」弹出面板 / 键盘过渡与横屏 / 后台第④批

结论：**可合并**（无高项）

## 依据
- 成员截图：`reports/2026-12-04-v1.3-6b-A/`（22 张）、`reports/2026-12-04-v1.3-6b-B/`（before/after 共 80 张），抽看主页本人/他人 375 浅深、1280 浅、发起面板 1280 浅深、横屏键盘、后台总览 / 悬停读数 / 错误 / 漏斗 / 举报 / 用户页。
- 自测（Chromium，单进程，复用 5173 local 模式）：1280×800 与 1024×560 打开「发起」面板，面板贴按钮下方 8px（锚点 y=320 h=48 → 面板 y=376）、宽 360，1024×560 下方仍放得下没触发翻转；打开后焦点落在「发起信号」，Tab 到「发广场帖子」有焦点环；Esc 关闭后焦点回到「发起」按钮；点面板外关闭，不跳页。
- `pnpm dlx impeccable detect src/app/profile src/app/shell src/app/me src/admin`：76 个文件 0 处（只跑了正则规则）。
- 代码：`git diff` 本轮界面文件；动效在全局 `prefers-reduced-motion` / `data-motion=reduce` 规则下归零（`src/styles/index.css:444-461`），新增的 220ms 键盘过渡另外包在 `no-preference` 里，没问题。

去 AI 味：主页名片改成头像和昵称并排、简介占满整宽、按钮去掉图标，层级更清楚，不像模板。后台全中性色，强调色只用在当前读数的柱、信号成局色块和主按钮上；指标卡标签在上、数值在下，两张卡等高。没碰 DESIGN 的否决项。

## 阻塞问题（高）
无。

## 遗留小项（中 / 低，可合并，记入 STATUS 遗留）
- **中** · `src/admin/pages/OverviewPage.tsx:453` 触屏点一下或拖完抬手时，`pointerleave` 会立刻把读数退回「最近一天」，手机上看不到抬手那天的读数。改法：只对鼠标复位：`onPointerLeave={(e) => { if (e.pointerType !== 'mouse') return; if (!e.currentTarget.matches(':focus-visible')) setActive(null) }}`。触屏的读数在 `onBlur`（点图外）时清掉。
- **中** · `src/admin/pages/OpsFunnelPage.tsx:217` 漏斗表在手机上可以横向滚动，但表里没有可聚焦元素。Safari 和旧版 Chrome 的键盘用户滚不到后几列。改法：`<div className="focus-ring overflow-x-auto rounded-b-card border-t border-line" tabIndex={0} role="region" aria-label="推荐转化漏斗，可左右滚动">`。
- 低 · `src/admin/pages/OverviewPage.tsx:113`（OpsFunnelPage `:110` 同理）错误卡里的「重试」是无底色文字按钮，在红字下面不像按钮。改用 `Button variant="secondary"`，或补上 `bg-subtle`。
- 低 · `src/app/shell/ComposeActionSheet.tsx:139-140` 电脑面板是 `--bg` 底，`p-2` 里再套一层 `bg-surface` 圆角列表，浅色下像卡片套卡片。改法：`lg:p-0` 加 `<ul className="... lg:rounded-none lg:bg-transparent">`，只留外层描边加投影。
- 低 · `src/app/shell/ComposeActionSheet.tsx:126` 遮罩透明，但仍会拦截点击。面板开着时点左栏其他导航项只会关面板，不会跳页，要点第二次。可接受；以后如果想做成真菜单，可以改用非模态 popover。
- 低 · `src/app/profile/UserProfilePage.tsx:652` 本人空状态的说明「发第一篇，说说现在在做什么。」和按钮「发第一篇帖子」重复。说明可改成「说说现在在做什么，附近的人能看到。」。
- 低 · `src/app/profile/UserProfilePage.tsx:339` 进页时 `titleShown = !profile`：加载中页头显示「个人主页」，加载完淡出，会闪一下。可在 loading 时也设成透明（骨架有 `aria-label`，读屏不受影响）。
- 低 · `src/admin/pages/OpsFunnelPage.tsx:85-89` 手机上页头说明较长，换行后刷新键单独占一行，下面紧跟卡片，看起来像漏了东西。可给 `AdminPageHeader` 的 actions 在 `<sm` 时 `self-end`，或把刷新键放进「运行探针」卡头。
- 低 · `src/styles/index.css:403-404` 横屏键盘下 `.flex-col > *` 不收缩，作用于抽屉里所有层级的 flex-col，范围偏大。建议只给抽屉直接子项和带 `data-sheet-scroll` 的滚动区。
- 低 · `ModerationQueuePage.tsx:89` / `ReportQueuePage.tsx:529` 筛选胶囊用了 `role=tab`，但没有 ←→ 切换和 roving tabindex（沿用旧写法）。可降级为 `aria-pressed` 按钮组，或补上方向键切换。
- 待真机 · 键盘 220ms 过渡、横屏整只抽屉滚动、趋势图在 iOS 上横向拖动（`touch-pan-y`）都只在模拟环境验证过，发版前用 iOS Safari 看一眼。代码层面，纵向滑动交给页面滚动、横向交给读数，逻辑上不冲突。

## 已确认没问题
- 375 / 1280 浅深色的截图都没有横向溢出；主页按钮、复制引力号（`min-h-11`）、后台导航、区间切换、刷新键、筛选胶囊都 ≥ 44px。
- 主页透明 `h1` 一直在 DOM 里，换页焦点照常落在它上面，读屏正常。名片昵称滚出页头后才淡入。
- 趋势图读屏：聚焦时念分组名「X逐日读数，用左右方向键切换日期」，换日时 `aria-live` 只念「12/2，发起 14，成局 4」，长度合适；指针移动时不念，不啰嗦。
- `ConfirmDialog`：打开后焦点在「取消」，父组件重渲染不会把焦点拽回来；关闭后焦点还给触发按钮。「下架」用危险色并走二次确认，专题删除也走确认。
- 「演示」徽章在主页名片和帖子卡上都清楚，也不抢眼。
