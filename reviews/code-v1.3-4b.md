# code-v1.3-4b 审查报告（2026-12-03）

范围：工作区未提交 diff（`src/app/**` 25 个文件 + 新增 `PinnedSignalCard.tsx` / `categories.ts` / `SearchExplore.tsx` / `trending.ts`），对照 `docs/data/v1.3-4-plaza-search-metrics.md` §1.1、§2、§4.5、§7.3、§7.4、§9.1。
本地核对：`pnpm typecheck` 通过；`pnpm lint` 通过；`pnpm exec vitest run tests/unit/search-explore.test.ts` 7/7 通过。未跑 Playwright 和 build（主会话在跑全量 E2E，build 会覆盖 `dist/`）。

## 结论：通过（可合并）

没有高严重度问题。重点项的核对结果：
- **首包腾挪**：`PINNED_TITLE_ID` 的 `<h2>` 在 `<Suspense>` 外面同步渲染，`ComposeDrawer.closeFocusTarget` 的焦点交接不受影响。退场时由 `useExitList` 保留条目，分块那时已经加载好。`PinnedSignalCard` 读的是同一个 `useShell`，`SignalResponders` 的 props 没变。`nearbyFeed` 在 `getNearbySignals` 前依次 `await import()` → `await syncDemo` → `prepare`，所以演示信号仍然先建后查。`VITE_DATA_MODE` 本来就是构建期常量（`dataMode.ts` 同口径），把 `useDataMode` 换成 `API_BUILD` 是等价的。
- **分区、游标和缓存**：`listKey` 里加了 `category`，`usePlazaFeed` 两处依赖、请求参数也一起换了。`loadMore` 的 `current.key !== key` 守卫还在，切频道或分区时不会带上旧游标。在 `following` / `featured` 频道发帖后会切回 `local`，分区不匹配时清空分区。`plazaSession.filters` 和 `searchSession` 都只存在内存里，没有旧会话的兼容问题。
- **探索页隐私**：联想 `suggestionsFor` 是纯本地计算，不发请求。热榜请求只带内置 `cityId`，不带坐标。缓存键是 `visitorId|cityId|blockTick`，换账号或拉黑后不会命中旧结果。点同城风向只做 `setSlice` + `navigate('/')`，不带位置。`sameSession` 仍然同时校验 `visitorId` 和 `query`，恢复的字段已经换成 `category`（M-1 仍然成立）。
- **游客边界**：本轮新增的三处续接（`setSettingsOpen(true)`、两处 `textareaRef.focus`）都只做状态操作或聚焦，不会再走门禁，没有 H-1 那种二次弹登录的问题。`guestGate` 不拦 Tab / Shift+Tab / Escape，键盘可以正常经过。
- **草稿兼容**：`parseDraftRecord` 遇到缺失或非法的 `category` 时按 `null` 读出，不会丢掉整篇草稿。续写时的基线指纹用 `record.category`，和 `signatureOf()` 的参数顺序、口径一致。旧草稿打开后不改就关，不会被误判成已改动而重存。

## 阻塞问题（高）

无。

## 遗留小项（中 / 低，记入 STATUS）

- **中** `src/app/nearby/NearbyPage.tsx:339-341`：`PinnedSignalCard` 改成懒块后，外面只有 `Suspense`、没有局部错误边界。分块加载失败时（发版后旧标签页分块 404，或离线；本项目没有 SW 预缓存），错误会冒到 `AppShell.tsx:203` 的页面级 `ChunkErrorBoundary`，整个附近页被换成「刷新重试」。改法：在这个 `Suspense` 外面包一层 `ChunkErrorBoundary`（小尺寸 variant），或者给一个只有「结束 / 去接头」的简版回退。`DemoBanner` / `SwitchRow` 同理，但只影响 local 模式。
- **低** `src/app/search/trending.ts:37`：带 `?q=` 进入搜索页、用不到探索视图时也会请求热榜。改法：传入 `enabled = showHistory`，或者第一次显示探索视图时再取。
- **低** `src/app/search/trending.ts:46-52`：缓存过期后重取失败，会用 error 状态盖掉还能用的旧热榜，而且只有换键或重新挂载才会重试。改法：如果有旧值就保留旧值，失败时不覆盖。
- **低** `src/app/search/SearchPage.tsx:487-490`：带 `?q=` 恢复时，`shown` 在结果回来前是 `null`，历史里包含该词的条目会短暂闪出联想。改法：加一个条件，只在用户编辑过输入框之后才显示联想（例如 `draft !== urlQuery`）。
- **低** `src/app/plaza/PlazaPage.tsx:102-111`：P7 专题现在只在「引力精选」频道显示，但仍然是进入广场就请求。改法：第一次切到 `featured` 时再取。
- **低** `src/app/nearby/PinnedSignalCard` 回退占位：`h-36` 的固定高度和真实卡片高度不一致（有回应人列表时更高）。已有进行中信号的用户首屏会有轻微布局偏移，可以按 `MySignalCard` 的最小高度来对齐。
- **低** `src/app/nearby/NearbyPage.tsx:33`：`const postPath` 夹在两段 `import` 中间，应移到所有 `import` 之后；它和 `PinnedSignalCard.tsx:7` 是两份相同的定义，可以抽成一个共享的小工具函数。
