# HANDOFF.md — 会话交接（每次会话结束前由负责人更新，新会话先读这里）

> 当前接棒：**待新开会话启动 `V1.2-3`（广场内容、图片直传 RustFS、`P1`–`P4` 与高德地点搜索服务端代理，V1.2 本机 Docker 独立后端第三棒）**。
> 新会话只需读：`CLAUDE.md` + `docs/COLLABORATION.md`（含 §5.1 省流约定）+ 本文件 + `docs/STATUS.md` 中 `V1.2-3` 那一行与「遗留小项」+ `docs/ARCHITECTURE.md`（§1–§4）+ `docs/DATA.md`（先看顶部目录按行号跳读 §20–§31、§38、§40–§41 及 [docs/data/v1.2-2-signals.md](data/v1.2-2-signals.md)；`V1.2-3` 新契约直接落盘至 `docs/data/v1.2-3-plaza.md`）+ `docs/LEARNING.md §2`。其他文档按需查章节，严禁整份通读 `src/data/store.ts` 或 `docs/DATA.md`。

## 当前位置（2026-11-27，Antigravity 主导完成 `V1.2-2` 信号、回应与接头房间独立后端）

- **已完成**：比赛版（`2a60628`）→ `V1.0-2`（`f3a22f6`）→ `V1.1-1`（`9bdcbad`）→ `V1.1-2`（`0615c0b`）→ `V1.1-3`（`82bf729`）→ `V1.1-4`（`5c606ac`）→ `V1.1-5`（`979ce60`）→ `V1.1-6`（`6169bf4`）→ `V1.1-6b`（`fc65968`）→ `V1.1-7`（`c717817`）→ `docs` 研读契约（`2c18849`）→ `V1.2-1`（`63ab3eb`）→ `docs` 省流索引（`6a8a01f`）→ **`V1.2-2` 信号、回应与接头房间**（契约 [docs/data/v1.2-2-signals.md](data/v1.2-2-signals.md)）：
  - **PostgreSQL 16 + PostGIS 3.5 迁移与 ACID 事务**：新增 `server/migrations/0002_signals_meet.sql`（`signals`、`signal_responses`、`meet_rooms`、`meet_room_members`、`meet_messages`、`blocks`、`reports`、`buddy_wishes`、`buddies`）；部分 GiST 索引 `idx_signals_geom_gist`（`ST_DWithin` + 200m/100m 双端吸附）与部分唯一索引 `idx_signals_active_user_slice`；`accept`/`leaveMeetRoom`/`block`/`wishBuddy`/`removeBuddy` 统一 `users(升序) → signals(升序) → buddies` 全局锁序防死锁与防超员（彻底替代 `sites/` 无事务占位表）。
  - **Redis ZSet + Lua 防三角定位与全桶频控**：`server/src/redis/client.ts` 新增 `ORIGIN_SLIDING_WINDOW_LUA`（`gsOriginSlidingWindow`），`HMAC-SHA256` 盲化 `100m` 格与 IP（零明文进 Redis），服务端自算 68 内置地点白名单豁免，10 分钟内不同非内置格访客 ≤ 8 / IP ≤ 40。
  - **服务端按域实现与 `S1`–`S3`**：拆出 `server/src/services/{signal.shared,signal.service,meet.service,safety.service}.ts` 与 `server/src/routes/{helpers,signals,meet,safety}.ts`（24 条新路由），落地 `S1` 多人局（`need > 1`）共享临时房（2h 只读、发起人拉黑移出并释放名额、成员互拉黑互隐消息）、`S2` `withdrawResponse` 与 `leaveMeetRoom` 原子释放名额、`S3` `extendSignal` 续时 +30 分钟（限 1 次）；`DataApi` 同步扩展至 87 方法（`HttpDataApi` 88）。
  - **`HttpApi` 拆域与 `code-v1.2-1` 遗留收口**：将 `src/data/http.ts` 拆至 `src/data/http/{client,auth,signals,stubs,index}.ts`（零 DOM/window）；收口 `code-v1.2-1` **M-2**（`getCsrfToken` 读取 `gs_csrf` Cookie 兜底 + `GET /api/account/me` 有会话返回 `null` 也下发 `X-GS-CSRF-Token`）、**M-3**（`rebindIdentity` 与 `completePasswordLogin` 单次票据原子 `DEL` 消费）、**L-1**（`logoutCurrentIdentity` 异步等待 `logoutApiSession` 1.5s 超时兜底且异常必清 `gs.*`）、**L-2**（`gs.registeredHint` 区分已注销回访 `DeletedAccountError`）。
- **验收**：
  - `docker compose ps` 5 容器全部 `Up (healthy)`，`GET http://127.0.0.1:8787/api/health` 返回 `{"ok":true,"db":"ok","redis":"ok","postgis":"3.5 USE_GEOS=1 USE_PROJ=1 USE_STATS=1"}`。
  - `pnpm --filter @gravityslice/server build && pnpm typecheck && pnpm lint` 0 错误；`pnpm test` 68 组 **2274 过 / 28 跳**（`VITE_DATA_MODE=api` 全口径首包 **149.54KB** gzip / `153,128 bytes` < 150KB）；`pnpm test:api` 3 组 **23/23 过**（真实 PG + PostGIS + Redis + Mailpit，含 `EXPLAIN` 命中 `idx_signals_geom_gist` 与并发压测）。
  - 返工前信号/回应/接头/搭子/账号/设置 E2E **124 过 / 2 跳**；返工后受影响 `account.spec.ts` + `settings.spec.ts` **22/22 过**，`pnpm test:e2e:smoke` **58/58 过**。报告 [reports/test-v1.2-2.md](file:///Users/zy/Personal/引力切片GravitySlice/reports/test-v1.2-2.md)。
- **审查**：`code-reviewer`（[reviews/code-v1.2-2.md](file:///Users/zy/Personal/引力切片GravitySlice/reviews/code-v1.2-2.md)）初审 3 高 3 中 4 低；**H-1 / H-2 / H-3** 与 **M-1 / M-2 / L-2 / L-3** 已返工修复并补齐专项回归用例，经独立复审**通过（可合并）**；余 **M-3 / L-1 / L-4** 已记入 `docs/STATUS.md`「遗留小项」。
- **研读卡**：已按 `docs/LEARNING.md §2` 归档至 `docs/LEARNING.md §5`（`V1.2-2`）。

## 下一步

1. **启动 `V1.2-3` 广场内容、图片存储与高德地点搜索（`api` 模式）**：
   - 将新契约写入 `docs/data/v1.2-3-plaza.md` 并在 `docs/DATA.md` 顶部登记索引；
   - **秋招核心代码中文注释（`docs/LEARNING.md §2` 契约）**：本轮新增的所有 PG 迁移、键集游标分页、事务/锁与 Redis/S3 核心逻辑须直接附上简洁中文注释说明设计原因；
   - **首包预算注意（`code-v1.2-2` L-4，重要）**：当前 `VITE_DATA_MODE=api` 首包已达 **149.54KB** gzip（距 150KB 红线仅余 ~`472B`）。`V1.2-3` 新增广场/帖子/评论 `HttpApi` 路由前，须精简 `src/data/http/stubs.ts` 或对非首屏域方法（如 `src/data/http/plaza.ts` 按需/异步导入或前端按路由拆包）控制首包继续 `< 150KB`；
   - 落地 PostgreSQL 迁移 `0003_plaza.sql`（帖子、图片元信息、评论/回复、同感/收藏、举报、`post_feedback` 负反馈、键集游标分页）、`@aws-sdk/client-s3` 对接本机 RustFS 预签名直传 + `sharp` 服务端重解码去 EXIF/GPS 复检与缩略图，以及 `P1` 真游标分页与下拉换新、`P2` 负反馈与个性化开关、`P3` 线下局返图回流广场、`P4` 帖子卡片「附近正在约」模糊联动（并顺手收口 `code-v1.1-7` M-2/M-3 与 L-1~L-6）；
   - **高德地点搜索服务端代理（2026-11-27 用户定）**：`GET /api/places/search` 在内置 68 地点基础上接入高德 Web 服务（关键字搜索 + 地理编码兜底），`AMAP_KEY` 仅读服务端环境变量，仅向高德传搜索词与可选城市（不传访客 ID/坐标/IP），坐标按 GCJ-02→WGS-84 转换并吸附 100m 后返回；未配置 `AMAP_KEY` 时回退内置 68 地点；前端 `AppRoot.tsx` 对 `api` 模式开放 `searchMore`，供信号选点与发帖选点共用（发帖只存公开地点名与城市，零坐标）。
2. 之后：`V1.2-4`（社交/通知/私信/搜索 `pg_bigm`）→ `V1.2-4b`（广场轻量推荐）→ `V1.2-5`（C++20 实时网关）→ `V1.2-6`（C++20 视频 Worker）→ `V1.2-7` → `V1.3`。

## 未完成与提醒

- 本地提交均未 `git push`，**没有任何远程备份**（严禁擅自 `git push`）。
- 5 个 Docker 容器（`gravityslice-{postgres,redis,rustfs,mailpit,api}-1`）当前处于健康运行状态，严禁双工具同时操作 `docker compose` 或 Playwright。
- 跑 Playwright E2E 前检查 `pgrep -fl "[p]laywright test"` 为空且 `uptime` 负载 `< 25`，命令前加 `caffeinate -i`。
- **`sites/functions/index.ts` 的 `dev` 开关**始终保持 `dev: false`；不修改 `.claude/`。
- **`src/data/`、`src/lib/`、`src/demo/`** 严禁引用 React / DOM / `window`，确保 `platform-guard` 常绿。
