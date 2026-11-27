# Code Review — GravitySlice V1.2-4b

Conclusion: **APPROVE**

## Summary

已完成 `V1.2-4b` 全量改动（`0005_recommend.sql`、R1 轻量画像、R2 四路召回 + Redis Lua 曝光去重 + 打散重排、`code-v1.2-4` M-1~M-3 收口、`#tag`/`upTo` 联调及 `VITE_DATA_MODE=api` 首包瘦身）的独立只读审查。未发现阻塞性安全、隐私、并发或契约问题；有 1 项非阻塞 Medium 建议（`SearchPage` 跨词进入时的 `searchSession.tag` 继承条件）和 2 项 Low 优化提示，均可按项目「中/低问题记入遗留小项」规则处理。

## High (Blocking)

无。

## Medium

- **[M-1] `src/app/search/SearchPage.tsx` L103-108：不同搜索词直达 `/search?q=...` 时可能继承上一词的 `searchSession.tag`**
  - 现象：`sameSession` 仅判定 `searchSession.visitorId === visitorId`（未核对 `searchSession.query === urlQuery`）。若用户先搜过 `#手冲`（`searchSession.tag = '手冲'`），之后通过无 `tag=` 参数的链接进入 `/search?q=拿铁&tab=posts`，`tag` 状态仍会初始化为 `'手冲'`。
  - 改法：与 `restoring` 口径一致，仅当 `searchSession.visitorId === visitorId && searchSession.query === urlQuery` 时从 `searchSession` 恢复 `tag`（以及 `slice`/`sort`），否则以 `urlTag ?? null` 为准。

## Low

- **[L-1] `server/src/services/recommend.service.ts` L484-496：快照翻页固定前瞻窗口 `+25` 的极端提前终止**
  - 现象：若 10 分钟快照有效期内单页区间内有超过 25 条帖子被删/拉黑/隐藏，`windowIds = snapshotIds.slice(offset, offset + limit + 25)` 过滤后不足 `limit`，会导致 `hasMore` 提前为 `false`。
  - 改法：当 `visibleRows.length < limit` 且尚未扫到 `snapshotIds.length` 时按批继续向后补扫一轮即可。
- **[L-2] `server/src/services/recommend.service.ts` L555-601：全冷启动用户 `city_hot` 与 `pref_slice` 路存在重复查询**
  - 现象：当新用户 `homeCityId === null` 且尚无 `topSlices`/`topTags` 时，`cityQuery` 与 `prefQuery` 会执行相同的全网衰减热门 SQL。
  - 改法：无偏好且无 `slice` 筛选时可让 `prefQuery` 仅按近期最新或直接复用 `fallbackQuery` 减少一次 PG 往返。

## Verified Controls

- **隐私与合规红线**：`server/migrations/0005_recommend.sql`、`server/src/services/recommend.shared.ts`、`server/src/services/recommend.service.ts` 全链路零精确坐标（无 `lat`/`lng`/`lat_grid`/`lng_grid`/`geom`）、零性别/年龄/手机号/邮箱；`home_city_id` 严格限于 `CITIES` 白名单或 `place_label` 城市名前缀。
- **`personalizeEnabled=false` 严格隔离与游标防篡改**：`server/src/services/plaza.service.ts` L342-472 在开关关闭时跳过 `recommendService`，不读写 `user_interest_profiles` 与 `gs:rec:*`，且 `v:1`/`v:2` HMAC 游标严格绑定 `personalize`、`slice`、`tag`、`sessionId`/`anchorMs`，跨态翻页均返回 `400 invalid_input`。
- **Redis Lua 原子性与内存有界**：`server/src/redis/client.ts` L199-232 的 `REC_READ_SEEN_LUA` / `REC_MARK_SEEN_LUA` 原子清理 24h 前及未来异常 score，限制每用户最多 500 条并刷新 24h `PEXPIRE`。
- **`code-v1.2-4` M-1~M-3 修复**：
  - M-1（`search.service.ts` L117-191）：`searchUsers` 按 `bareText` + 空格分段提取 bigram，与 `0004_social.sql` `gs_extract_bigrams` 对齐；
  - M-2（`notification.shared.ts` L115-143）：`emitReactionNotification` 采用 4 轮有界重试 + `ON CONFLICT ... DO NOTHING` 合并未读行，消除并发标已读下的 `23505`；
  - M-3（`dm.service.ts` L591-726 & `safety.service.ts` L427-450）：`users(id ASC) FOR UPDATE` 串行化同一发件人并发首次请求，`dm_request_quota` 不随 `block` 删除，阻断 `block+unblock` 重置 24h 上限。
- **联调与首包预算**：`markNotificationsRead` 全链路透传 `upTo`；`PostCard`/`PostDetailPage`/`SearchPage` 打通 `#tag` 露出与精确过滤；独立验证 `VITE_DATA_MODE=api pnpm build && pnpm typecheck` 通过，入口 JS 总计 **149.31 KB gzip**（`152,896 B < 153,600 B`），`localMedia`/`plazaDb`/`store` 均未进入首包，且 `VisitorAvatar.tsx` 动态加载异步清理无引用计数泄漏。
