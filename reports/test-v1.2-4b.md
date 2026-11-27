# V1.2-4b 验收测试报告

> 日期：2026-11-28｜对应计划：`V1.2-4b`（广场轻量个性化推荐 阶段 1 · R1–R3 + `code-v1.2-4` M-1~M-3 与联调小项收口）

## 1. 静态检查与单元测试
- `pnpm typecheck`（`tsc --noEmit && pnpm --filter @gravityslice/server typecheck`）：**通过（0 错误）**
- `pnpm lint`（`eslint .`）：**通过（0 错误）**
- `pnpm test`（`vitest run`）：**70 个测试文件全部通过，2288 passed / 28 skipped**
  - 新增 `tests/unit/recommend.test.ts`（3/3：7 天半衰期衰减、白名单粗城市零坐标、评分区分度、重排打散与 15%–20% 探索槽位）；
  - 更新 `tests/unit/notifications.contract.test.ts`（`markNotificationsRead` `upTo`）与 `tests/unit/http.adapter.test.ts`（`upTo` 请求体透传）。
- `VITE_DATA_MODE=api` 首包预算实测：清理 `NearbyPage` / `useNotificationUnread` / `VisitorAvatar` 3 处冗余静态导入后，全口径首包 JS 实测 **149.31 KB gzip**（`152,896 B < 153,600 B`，`< 150 KB` 硬上限；CSS 另计 13.32 KB）。

## 2. 数据库迁移与真实容器集成（`pnpm test:api`）
- Docker 5 容器（`postgres` / `redis` / `rustfs` / `mailpit` / 重建后 `api`）健康；`schema_migrations` 已按序应用 `0001`–`0005_recommend.sql`（新增 `dm_request_quota`、`user_interest_profiles` 与 4 条局部/行为索引）。
- `EXPLAIN (ANALYZE, BUFFERS)` 实测：
  - `idx_posts_slice_created`：`Index Only Scan using idx_posts_slice_created on posts`（`0.050 ms`）；
  - `idx_dm_request_quota_sender_time`：`Bitmap Index Scan on idx_dm_request_quota_sender_time`（`0.012 ms`）。
- `pnpm test:api`：**6 个测试文件全部通过，40 / 40 passed**
  - `tests/api/recommend.api.test.ts`（1/1 综合全链）：R1 画像区分度、R2 四路召回（含二度关系）、负反馈降权、Redis ZSet+Lua 24h 曝光去重、重排打散约束、关闭 `personalizeEnabled` 回退全局衰减热度与游标隔离、PG/Redis/HTTP 零坐标零性别年龄守卫；
  - `tests/api/social.api.test.ts`（7/7）：新增 `code-v1.2-4` M-1（空格/变体表情搜人）、M-2（并发点赞+标已读零 `23505`）、M-3（`block+unblock` 不重置 24h 陌生人配额）回归通过；
  - `tests/api/{plaza,signals,account,password}.api.test.ts`（32/32）：全部回归通过。

## 3. Playwright 定向 E2E、真 `api` 烟雾与核心 Smoke
- 本机环境校验：`uptime` 1 分钟负载 3.48（< 25），无并发 Playwright 进程。
- 定向本地 E2E（`plaza`、`search`、`notifications`、`privacy`）：**96 passed, 2 skipped**（1.3m，0 失败）。
- `pnpm test:e2e:api`（`tests/e2e/api-smoke.spec.ts` 真浏览器连 Docker `8787`）：**4 / 4 passed**（4.0s，覆盖首屏零坐标、广场发 `#tag` 卡片露出与详情跳精准标签搜索及清理、`/me/privacy` 算法开关真后端持久化）。
- `pnpm test:e2e:smoke`：**58 / 58 passed**（30.5s，0 失败）。
