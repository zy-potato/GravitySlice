# V1.2-4 验收测试报告

> 日期：2026-11-27｜对应计划：`V1.2-4`（社交图谱 / 互动通知 / 私信与请求梯度 / 黑名单与隐私 / PG 2-gram 搜索 / `P5`–`P6`）

## 1. 静态检查与单元测试
- `pnpm typecheck`（`tsc --noEmit && pnpm --filter @gravityslice/server typecheck`）：**通过（0 错误）**
- `pnpm lint`（`eslint .`）：**通过（0 错误）**
- `pnpm test`（`vitest run`）：**69 个测试文件全部通过，2284 passed / 28 skipped**
  - 含 `tests/unit/bundle-budget.test.ts`（4/4 通过）、`tests/unit/http.adapter.test.ts`（11/11 通过，覆盖 89 个 `DataApi` + `logout` 全量 HTTP 路由）、`tests/unit/tags-and-p5.test.ts`（5/5 通过）。
- `VITE_DATA_MODE=api` 首包预算实测：入口静态 JS 合计 **148.17 KB gzip**（较基线 148.21 KB 反降 0.04 KB，远低于 150 KB 硬上限；`dist/` 无 `local-backend-*` 与演示/内存标记）。

## 2. 数据库迁移与真实容器集成（`pnpm test:api`）
- Docker 5 容器（`postgres` / `redis` / `rustfs` / `mailpit` / 重建后 `api`）健康；`schema_migrations` 已按序应用 `0001`–`0004_social.sql`，13 张新表与生成列索引就绪。
- `pg_bigm` 评估与替代落地：实测 `imresamu/postgis:16-3.5`（Debian 12）无 `pg_bigm` 扩展与安装包，采用 PG 16 原生 `IMMUTABLE` 2-gram + 1-gram `text[] GENERATED ALWAYS AS (...) STORED` 与部分 GIN 索引；`EXPLAIN (ANALYZE, BUFFERS)` 实测走 `Bitmap Index Scan on idx_users_name_bigrams_gin`（0.023 ms）与 `Bitmap Index Scan`。
- `pnpm test:api`：**5 个测试文件全部通过，38 / 38 passed**
  - `tests/api/social.api.test.ts`（6/6）：关注图谱 / `tab=following` / `hideFollowLists`、6 类通知聚合 / 免打扰 / `upTo` / `conversion` 防推断 / `getCommentContext`、私信 1 条请求 / 链接拦截 / 忽略防绕过 / `seq` 同毫秒软删 / 互关自动升档 / `dm_message` 举报 / 拉黑清理、游客合并 `mergeGuestTx`、`2-gram` 中文单字/多字 GIN 搜索 + HMAC 游标、`P5`–`P6`、足迹成就及 `code-v1.2-3b L-4`。
  - `tests/api/{account,password,signals,plaza}.api.test.ts`（32/32）：全部回归通过。

## 3. Playwright 定向 E2E 与 Smoke
- 本机环境校验：`uptime` 1 分钟负载 2.77（< 25），无并发 Playwright 进程。
- 定向本地 E2E（`social-graph`、`notifications`、`dm`、`privacy`、`search`、`plaza-comments`）：**85 passed, 5 skipped**（1.6m，仅既定跳过项，0 失败）。
- `pnpm test:e2e:smoke`：**58 passed**（29.5s，0 失败）。

## 4. 独立对抗代码审查
- 独立只读 `code-reviewer` 结论：**`APPROVE`**（0 High / 3 Medium / 4 Low，见 [code-v1.2-4.md](file:///Users/zy/Personal/引力切片GravitySlice/reviews/code-v1.2-4.md)）；3 个 Medium 与 4 个 Low 已记入 `docs/STATUS.md`「遗留小项」供 `V1.2-4b` 或后续收口。
