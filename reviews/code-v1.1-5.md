# V1.1-5 R1 代码审查（code-reviewer，2026-11-25）

范围：`git diff 93ed12c -- src/` + 未跟踪 `src/lib/searchText.ts`、`src/app/search/**`（tests/ 不在范围）。
本地门禁：`pnpm typecheck` 通过｜`pnpm lint` 通过｜`pnpm test` 62 文件 2143 通过 / 28 跳过（tests 可能仍在变）。未跑 Playwright。

## 结论：需返工（1 条高）

数据层 `searchPosts` 与 DATA §37.2 一致：可见性复用 `canSeePost`（本人恒可见、任一方向拉黑、本人举报、自动隐藏），冷静期作者排除且本人帖不排除；切片 / 排序 / 游标校验都在扣次之前；独立 `postSearchRateEvents` 桶，`mergeGuestIntoAccount` / `purgeDeletedAccount` / `prune` 三处都清；`site.ts` 空结果、不碰 localStorage；`withDemoPartner` 透传；`PostSearchOptions` / `PostSearchPage` 已进两个红线编译守卫；`STRIPPED_CHARS` 迁到 `src/lib/searchText.ts` 后正则逐字相同，`searchUsers` 行为不变。附近页筛选只在组件状态里过滤已返回列表，没有新请求，不改 origin / radius / slice，不落盘、不进 URL、不写历史。搜索历史只存 `{q, at}`，按 visitorId 分键，`clearVisitorArtifacts` 会清，游客合并时随 `clearVisitorArtifacts(fromVisitorId)` 丢掉，损坏数据按空处理并删除，校验失败和限频都不记。视图里没有新增坐标或凭证字段。

## 阻塞问题（高）

### H-1 搜索页会话缓存在拉黑后不失效，返回时又显示被拉黑用户的帖子和用户行（违反拉黑红线）
- 位置：`src/app/search/SearchPage.tsx:285-295`（`seenTicks = useRef(ticks)` 失效逻辑）、`:270-281`（挂载时 `restoring` 走缓存），`src/app/search/searchSession.ts`；对照 `src/app/shell/AppRoot.tsx:256-264` `notifyBlocked` 只调了 `resetPlazaSession`，`src/app/plaza/PostDetailPage.tsx:858-866` 和 `src/app/profile/UserProfilePage.tsx:644-652` 的 `onBlocked` / `onReported` 只修补 `plazaSession.lastList`。
- 复现路径：在 /search 搜到帖子或用户，点进帖子详情或用户主页，拉黑作者（或举报帖子），回退到 /search。这时 SearchPage 是重新挂载的，`seenTicks` 用当前 tick 初始化，失效 effect 不会触发。`restoring === true` 后 `run()` 命中 `searchSession.posts` / `searchSession.users`，被拉黑作者的标题、正文、图片、头像、昵称原样回到列表。这和「任何一方拉黑立即双向断开 / 拉黑全链路清零」冲突，广场同一路径已经由 `resetPlazaSession` 覆盖。
- 改法（二选一，前端负责）：
  1. 在 `searchSession.ts` 导出 `invalidateSearchResults()`（只清 `users`、`posts`、`returnScrollY`，保留 `query` / `slice` / `sort`），由 `AppRoot.notifyBlocked` 与 `notifySocialChanged` 调用，和 `resetPlazaSession({ keepFilters: true })` 并列；`PostDetailPage` 的 `onReported` 同时从 `searchSession.posts` 各份里按 `post.id` 过滤掉。
  2. 或者在 `searchSession` 里存一份 `ticks`：写缓存时记下当前 `${blockTick}|${socialTick}`，挂载恢复前比较，不一致就丢掉 `users` / `posts` 再请求。
  - 不论哪种，被拉黑作者都不能再出现在恢复出来的列表里。补一条 E2E：搜索 → 进详情拉黑作者 → 返回，断言该作者的帖子和用户行都不在。

## 遗留小项（中 / 低，记入 STATUS）

- 中 M-1 `src/data/store.ts` `postSearchKeyOf` / `decodePostSearchCursor`：游标没有密钥签名，键是对公开前缀做的确定性 sha256。客户端可以自己算出键，伪造 `rank=0, ms=999999999999999` 的游标，把非首页请求当首页用，不扣次地全量拉结果；而且所有翻页本来就不计次。本机模式无实际危害，`V1.2-4` 服务端必须改成 HMAC 签名游标（或翻页也计入频控），否则频控形同虚设。摘要可以被字典反推出搜索词，「游标不含原词」的隐私承诺也只有签名后才算数。
- 中 M-2 `src/app/search/SearchPage.tsx` 会话缓存里的 `UserSearchHit.relation`（互关 / 搭子徽标）在别处关注或取关后会过期，H-1 方案 1 让 `notifySocialChanged` 一起失效即可顺带修掉。
- 低 L-1 `src/lib/dmFilter.ts` `NUMERIC_ID_RE` 新加的尾部断言 `(?![ \t\-—–−·•.]*\d|…)` 引入一处新漏判：`qq 12345 6个` 旧版拦截、新版放行（5–6 位号码后跟「分隔符 + 数字 + 量词」，≥7 位仍由 `DIGIT_RUN_RE` 兜住）。可以只在量词前允许分隔符（`[ \t\-—–−·•.]*(?:粉丝|…)`），并去掉「后跟数字」这一支。已实测没有灾难性回溯（3000 段 `1 ` 0.1ms）。
- 低 L-2 `src/lib/dmFilter.ts:103` `.trimStart()` 让 `qq 2026-11-25 coffee` 这类句子从放行变成拦截，属于可以接受的偏严误伤，记一笔即可。
- 低 L-3 `store.ts searchPosts` 每次翻页都全表扫描并排序（O(N log N)），本机够用；`V1.2-4` 需要全文索引加键集分页。
- 低 L-4 `searchTerms` 不会去掉 `EMOJI_GLUE`（`️`、`‍`），查询里带变体选择符的词基本命中不了；可以在 `normalizeSearchQuery` 后对词再去一次胶水字符，或者接受现状。
- 低 L-5 `PrivacySettingsPage` L-3 已改为 `await persistLocalSession`，通过；`NearbyFilterInput` 的 Esc 用 `document.querySelector` 找回焦点，可以改成 ref（非阻塞）。

## 复审（2026-11-25，只核对 H-1 / M-2 修复 diff）

结论：**复审通过（H-1 已关闭，M-2 顺带修复）→ 可合并**

- 作废入口全覆盖：全仓只有 `src/app/shell/SafetyDrawer.tsx:96-101` 调 `data.block`，成功后统一走 `notifyBlocked()`。`AppRoot.tsx` 的 `notifyBlocked` / `notifySocialChanged` 都调 `invalidateSearchResults()`，帖子详情（拉黑帖主、拉黑评论作者）、用户主页、私信房间、接头房间这几处拉黑都覆盖到了。隐私页解除拉黑同样会作废缓存。
- 缓存不能还原：`invalidateSearchResults()` 清掉 `users`、`posts`、`returnScrollY` 并设置 `stale = true`。`SearchPage.tsx:277-283` 挂载时一旦遇到 `restoring && stale` 就提前 `return`，不进 `run()`，被拉黑作者的帖子和用户行没有任何路径能从缓存回来。
- 作废后不偷扣频控：stale 分支直接返回，`shown` 保持 null，所以 `changeTab` 只改地址，`changeSlice`、`changeSort`、`retry` 都因 `if (shown)` 不发请求。只有用户主动点「搜索」才会请求，成功后在 `run()` 末尾清掉 `stale`（`:254`）。
- 举报：`PostDetailPage` 的 `onReported` 增加了 `dropSearchPost(post.id)`，每一份帖子缓存都会剔掉这篇。
- 门禁：`pnpm typecheck`、`pnpm lint` 通过；`pnpm test` 62 文件 2143 通过 / 28 跳过。复审没有跑 Playwright，H-1 回归 E2E 由 qa 负责。
