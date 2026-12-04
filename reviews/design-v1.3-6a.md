# 设计审查 V1.3-6a（R1）

**结论：可合并**（无高项）。前提：发版前用户在 iPhone 真机走一遍「编辑资料 → 聚焦昵称 / 简介」与「发起 → 第 2 步输入」。截图里的键盘是模拟出来的，`env(safe-area-inset-bottom)` 为 0，也没有浮动地址栏，下面 M-1 只有在真机上才会出现。

依据：A/B 两份 before/after 截图（375×812 WebKit 浅/深，1280×800 Chromium 浅/深）各抽看 10 张；读了 `SheetRoot.tsx`、`useKeyboardInset.ts`、`index.css` L307–319 和全部 15 处 `<SheetRoot>`；跑了 `impeccable detect`，只报出 Geist 字体 1 条，这是存量问题，和本轮无关。本轮没有新截图，也没起服务。`data-testid` 和 `aria-label` 都在（只是位置挪动，新增 `admin-funnel-range-*`），契约没有变化。

## 阻塞问题
无。

核对过、无问题的点：
- 计数式挂载 / 卸载：每个抽屉关闭时会把计数减一，计数归零才卸载监听，并清掉 `data-keyboard` 和两个变量。
- 嵌套抽屉共用一套监听，两层抽屉一起平移。
- 横竖屏切换会触发 `vv resize`，会重新测量。
- 双指放大和桌面浏览器缩放被 `scale` 和 120px 阈值挡住；桌面端已有 E2E 覆盖。
- 规则写在 layer 外，能压过 `max-h-[85dvh]`。
- Android 的 viewport 没有设 `interactive-widget`，默认是 resizes-visual，这套逻辑适用。
- 本轮没有新增位移动效，热榜骨架用了 `motion-safe:`，对 `prefers-reduced-motion` 没有新的风险。
- 新增或改动的控件（关闭键、RangeSwitch、筛选格、话题胶囊）都按 44px 做，焦点环都在。375 和 1280 两个宽度都没有横向溢出。
- 「发起」面板只用了一个强调色。分享卡深色模式下预览和导出一致。等宽格去掉了 1280 宽度下单独掉行的那一格。后台「万」缩写配了 `title` 和 sr-only 完整数。

## 遗留小项（中 / 低，不返工）
- **中 M-1 底栏留白口径不一**：`index.css:311` 键盘弹起时把抽屉下移 `safe + badge`，这个写法默认每个抽屉底栏的 padding 都是 `12px + safe + badge`。但 `EmitDrawer.tsx:720`、`PostComposer.tsx:1400/1518/2184` 写的是 `pb-[max(12px,env(safe-area-inset-bottom))]`，`PlacePickerDrawer.tsx:353` 写的是 `max(24px,…)`。后果是在有 Home 条的 iPhone 上，「下一步 / 发布」按钮会贴住键盘、零间距；如果以后 `--site-badge-reserve` 设成非 0，按钮还会被键盘压住这么多。改法：把 CSS 的扣减量改成每个抽屉可以覆盖的变量，例如 `bottom: calc(var(--kb-overlap) - var(--kb-sheet-inset, calc(env(safe-area-inset-bottom) + var(--site-badge-reserve))));`（`max-height` 里加回的部分同样改用这个变量），然后在上面三个抽屉的 `Drawer.Content` 上加 `[--kb-sheet-inset:max(0px,calc(env(safe-area-inset-bottom)-12px))]`。更省事的做法是直接把这几处底栏统一改成 `pb-[calc(12px+env(safe-area-inset-bottom)+var(--site-badge-reserve))]`。
- 低 L-1：键盘弹起或收起时，抽屉的 `bottom` 是直接跳过去的。最后一个抽屉在键盘没收时关闭，计数归零会立刻清掉变量，抽屉先掉到底再滑出。可以在 `motion-safe` 下加 `transition: bottom 200ms var(--ease-soft)`，真机看过再定。
- 低 L-2：`PostDetailPage.tsx:544` 的回复定位仍然用页面级 `scrollIntoView`，`useKeyboardInset.ts` 头注释第 4 条说的正是它会触发 iOS 视口平移。页面级滚动没法绕开它，现在有 `.kb-dock` 兜底能接受。把注释改成「抽屉内不用」即可。
- 低 L-3：分享卡的 `<img alt="分享卡片预览">` 和 sr-only `figcaption` 会被读屏连读两遍。可以把 `alt` 改成 `""`，让 figure 只读 caption；或者保留现状。
- 低 L-4：「发起」面板现在只从中栏弹出，和 A 报告里说的一样，离电脑宽度左栏的「发起」按钮较远（外壳行为）。留到 6b 统一处理。
- 低 L-5：横屏时键盘弹起，可视高度只有 150px 左右，抽屉的滚动区会被压到接近 0（标题加底栏就已经超出）。属于极端场景，可以接受。真机验证时顺便看一眼。
