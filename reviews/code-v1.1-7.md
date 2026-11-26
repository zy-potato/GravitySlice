# 代码审查 V1.1-7 R1：首包瘦身与长列表（code-reviewer，2026-11-26）

范围：`git diff 179edeb aa6d35a`（不含 T3 设计修补）。依据：DATA §40、STATUS「V1.1-7 任务表」、`reports/frontend-v1.1-7.md`。
自跑：`pnpm typecheck` 通过；`pnpm test` 66 文件 2259 过 / 28 跳（含 `bundle-budget` 3/3）；另用 Vite JS API 构建到临时目录核对分块成分（见 M-1）。未跑 Playwright。

## 结论：需修改（1 项高）

## 阻塞问题

### H-1 通知「返回快照」绕过拉黑：被拉黑用户的通知在返回后仍显示（拉黑红线）

- 位置：`src/app/messages/NotificationsPanel.tsx`，`notificationsReturn` 快照（约 83–99 行）、`restored` 初始化（约 132–140 行），以及首个 effect 用 `'merge'` 模式（约 214–219 行）配合 `mergeFirstPage`（78 行）。
- 现象：点「X 评论了你」进楼层，在详情页评论「更多」里拉黑 X（或点关注通知进 X 主页后拉黑），再返回「消息 → 互动通知」。面板挂载时先用快照还原列表，再以 `merge` 合并第一页：新第一页里已经没有 X，但 `mergeFirstPage` 会保留旧列表中「不在新页里」的条目，所以 X 的头像、昵称、评论原文仍在列表里，还能点进去、还能行内回复（回复会被数据层拒绝，但展示已经泄露）。`blockTick` 是外壳级状态，面板卸载期间发生的拉黑不会触发 `replace`。这违反「拉黑立即双向断开 / 拉黑全链路清零」。
- 改法（两条都做）：
  1. 快照里记下拍快照时的 `blockTick`（`useShell()` 已有），还原条件加上 `saved.blockTick === blockTick`；不一致就丢弃快照，走 `replace`。
  2. 快照只用于「紧接着返回」：还原条件再加 `useNavigationType() === 'POP'`（或拍快照后 30 秒内有效），避免很久以后从别处进入时还原过期列表、滚动位置和焦点。
- 验收：qa 补一条 E2E：通知 → 楼层直达 → 拉黑评论者 → 返回互动通知，断言该用户的 `notification-row` 数量为 0；关注通知 → 主页 → 拉黑 → 返回，同样断言。

## 遗留小项

- M-1（中）首包守卫口径偏松：rolldown 分块组默认 `includeDependenciesRecursively: true`，会把数据层依赖的 `src/lib` 模块一起拉进 `local-backend`，其中 `grid`、`places`、`id`、`distance`、`sliceId`、`searchText` 等界面也在用（`PlazaPage`、`identity.ts`、`NearbyPage` 等 20 个文件）。实测把它们算回界面侧：界面 + 框架 **147.2KB**（报告写 137.8KB），离 150KB 只剩 2.8KB。§40.4 登记里「仅被数据层引用」的说法不准确。改法：`vite.config.ts` 的分组加 `includeDependenciesRecursively: false`；或者在 `bundle-budget.test.ts` 里利用 `build()` 的返回值，断言 `local-backend-*` 的 `moduleIds` 只来自 `src/data|src/demo`。分组正则建议锚定到项目根，避免误收 `node_modules/**/src/data/`。负责人据此更新 §40.4 实测数。
- M-2（中）`usePlazaFeed.loadMore` 游标与筛选错配（`src/app/plaza/usePlazaFeed.ts` 约 118–150 行）：换筛选后，新第一页回来前 `state` 仍是旧列表（`status: 'ready'`，带旧 `nextCursor`）；`loadMore` 依赖变化后哨兵会重建观察器，并用「新筛选 + 旧游标」请求，`mine` 取到的是新 ticket。如果它晚于新第一页返回，就会把错误的条目和游标追加到新列表。另外，被作废请求的 `finally` 会无条件把 `loadingMoreRef` 置回 false，可能放行一个重复的并发请求。site 模式（`listPosts` 会返回真实游标）可以触发，V1.2 api 模式必然触发。改法：`loadMore` 里加判断 `latest.current.key === key`（当前 key），否则直接返回；`finally` 只在 `ticket.current === mine` 时才复位 `loadingMoreRef` / `loadingMore`；换 key 时在渲染期把 `nextCursor` 视为 null。
- M-3（中）分页模式下从详情返回会丢失已翻过的页（同文件首个 effect）：命中 `plazaSession.lastList` 缓存后仍会重取第一页并整体替换，第 2 页以后的条目消失，§40.3② 的滚动恢复失效。改法：命中缓存时用 `mergeFirstPage`（新第一页 + 旧列表中不重复的部分）合并，保留缓存里的 `nextCursor`；或者缓存足够新时跳过这次重取。
- M-4（中）拉黑 / 举报入口 `SafetyDrawer` 改成了懒加载，弱网或部署后旧分块失效时，用户在私信、接头、主页、详情页想拉黑骚扰者，只能看到「刷新重试」。建议这些页面挂载后在空闲时（`requestIdleCallback`）调用 `SafetyDrawer.preload()`，保证安全入口随时可用。
- L-1（低）`ChunkErrorBoundary` 也会兜住页面运行时异常，这时文案「网络不稳 / 应用刚更新」与实际原因不符。可以按 `error.name === 'ChunkLoadError'` 或消息含 `dynamically imported module` 区分文案。
- L-2（低）`LazySheet` 失败后再次打开不会重试，只是重新显示提示。`ChunkErrorBoundary` 的注释「打开才会再次尝试」与实际行为不符，改注释即可（`lazy` 本身会缓存失败结果，刷新才能恢复，这一点是正确的）。
- L-3（低）`deleteAvatarMediaLater` / `drafts` 改为动态 import 后，分块加载失败会产生未处理的 rejection，账号注销后头像和草稿也会残留在本机。建议 `.catch` 后记一个待清理标记，下次启动时补清。
- L-4（低）虚拟列表的 `aria-setsize` 用的是已加载条数。还有下一页（`nextCursor` 非 null）时，按 ARIA 规范应写 `-1`。
- L-5（低）广场条数跨过 40 条门槛时（拉黑或删除导致 41→40），`PostFeed` 和虚拟版会互相切换，整列重新挂载，焦点在卡片上时会丢失。通知和评论共用同一个 `<ul>`，没有这个问题。
- L-6（低）站内换页时，懒加载分块下载期间整页没有任何待定反馈（startTransition 会保留旧页面）。弱网下点导航像没反应，可以考虑给导航项加一个按下态或顶部细进度条。

已核对、无问题：`lazyWithPreload` 失败后会清空 pending，不会缓存 rejected promise；页面分块失败由 `resetKey=pathname` 在换页时清除错误态，「刷新重试」会整页重新请求；`nextCursor === null` 时哨兵不挂观察器，`local` 下零请求；观察器、监听器、rAF 都有清理；`useExitList` 的 `inert` 在条目恢复时会撤掉，不会卡住焦点；减弱动效由 `index.css` 的全局规则（系统偏好与 `data-motion`）统一生效；首屏静态链里没有动态分块被挪出去冒充瘦身；diff 中没有新增 `console`，也没有坐标字段；`src/data|lib|demo` 没有改动。

## 复审结论（2026-11-26）

结论：**通过（可合并）**

- **H-1（已关闭）**：`src/app/messages/NotificationsPanel.tsx` 已在 `notificationsReturn` 快照中记录 `blockTick` 与 `savedAt`，恢复条件同时校验 `navigationType === 'POP'`、`saved.blockTick === blockTick` 与 `Date.now() - saved.savedAt <= RETURN_TTL_MS`（`30_000`），且仅在组件初挂消费一次即清空；挂载期间 `blockTick` 变化会走 `fetchFirst('replace')` 并递增 `seq.current` 丢弃在途 `merge`，无其它绕过路径。`tests/e2e/perf-lists.spec.ts` 第 6 条已同时覆盖「通知 → 楼层拉黑评论者 → 返回」与「通知 → 主页拉黑关注者 → 返回」两条路径（本轮复审按规则未重跑 Playwright，采信负责人 12/12 通过记录）。
- **M-1（已关闭）**：`vite.config.ts` 已为 `local-backend` 分块配置 `includeDependenciesRecursively: false`，并通过 `LOCAL_BACKEND_DIRS` 锚定项目根下 `src/data/` 与 `src/demo/`（另显式排除共享 `src/data/errors.ts` 避免循环静态依赖）。复审跑通 `pnpm exec vitest run tests/unit/bundle-budget.test.ts`（3/3 通过），并经 Vite JS API 实测构建到临时目录：`local-backend` 仅含 11 个 `src/data/`、`src/demo/` 模块（非数据/演示模块 0 个）；界面 + 框架 **147.3KB**（< 150KB）、`local-backend` **53.2KB**、全口径 **200.5KB**（< 210KB）、CSS **13.1KB**，与 `docs/DATA.md` §40.4 登记一致。
- 注：R1 所列 `M-2`–`M-4` 与 `L-1`–`L-6` 仍为非阻塞遗留小项，按规则不阻断本次合并。
