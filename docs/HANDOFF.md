# HANDOFF.md — 会话交接（每次会话结束前由负责人更新，新会话先读这里）

> 当前接棒：**待启动 `V1.2-7b`（`V1.2-7` 第 2 棒，独立 5h 额度收官与 `V1.2` 封版：`/admin/` 独立 Vite 多入口前端 + `ops:backup` / `perf:core` / `test:rt` 备份压测 + `tests/e2e/admin.spec.ts` + 1 名独立 `code-reviewer` 合并终审 `V1.2-7a + V1.2-7b` + `V1.2` 全量 `pnpm test:e2e` 封版，方案见 [reports/plan-v1.2-7.md §7.2](../reports/plan-v1.2-7.md)）**。
> 新会话只需读：`CLAUDE.md` + `docs/COLLABORATION.md`（含 §5.1 省流约定）+ 本文件 + `docs/STATUS.md` 中 `V1.2-7` 任务表 + `docs/data/v1.2-7-admin.md` + `reports/plan-v1.2-7.md`（重点 §1、§3.3、§4 #13–#19、§7.2）。严禁整份通读 `src/data/store.ts` 或 `docs/DATA.md`。

## 当前位置（2026-12-01，Antigravity 完成 `V1.2-7a` 后端安全加固与管理后台 API 全套闭环）

- **已完成**：比赛版（`2a60628`）→ `V1.0-2`–`V1.1-7` → `V1.2-1` ~ `V1.2-6` → **`V1.2-7a` 管理后台后端与安全加固**（契约 [docs/data/v1.2-7-admin.md](data/v1.2-7-admin.md)）：
  - **契约与数据库迁移**：新建 `docs/data/v1.2-7-admin.md`（已登记 `docs/DATA.md` 索引）与 `server/migrations/0007_admin.sql`（`reports` 扩展 `status/handled_at/handled_action/penalty_id` + 部分索引 `idx_reports_queue`/`idx_reports_handled_at`；`admin_penalties` 一人一 `active` 部分唯一索引 `idx_admin_penalties_active_user`；`admin_appeals` 一罚一 `pending` 部分唯一索引 `idx_admin_appeals_pending`，均含 `LEARNING.md §2` 中文设计注释）。
  - **底座安全加固（收口 `code-v1.2-1` M-1 / L-3 与 `.dockerignore`）**：
    - `server/src/config.ts` 新增 `GS_TRUST_PROXY`（默认 `loopback, linklocal, uniquelocal`）、`GS_ARGON2_MAX_CONCURRENCY=2` / `GS_ARGON2_MAX_QUEUE=16` / `GS_ARGON2_QUEUE_TIMEOUT_MS=3000`、`GS_ADMIN_OPERATOR`；
    - `server/src/app.ts` 接入 `trustProxy: config.trustProxy` 并 redact `req.body.note` / `req.body.reason`；`server/src/security/session.ts` `isSecureRequest` 改为 `req.protocol === 'https'`（移除手工读取 `x-forwarded-proto`），`revokeUserSessions` 返回吊销数并在全端吊销时兜底广播 `gs:rt:kick`；
    - 新建 `server/src/security/semaphore.ts` 公平 FIFO 有界信号量并接入 `password.ts` + `account.service.ts`（超限直返 `429 rate_limited`，不污染密码错误滑窗）；
    - `docker-compose.yml` 将 `api` 端口收紧至 `127.0.0.1:${GS_API_PORT:-8787}:8787` 并透传加固环境变量；新增根目录 `.dockerignore`（`api` 镜像构建上下文缩至 ~250KB）。
  - **管理后台核心服务、14 条路由与全局处罚执行面**：
    - `server/src/services/admin.service.ts` + `server/src/routes/admin.ts`：覆盖 `GET /api/admin/stats`、6 类举报目标聚合与 HMAC 键集游标分页 `GET /api/admin/reports`、详情快照 `GET /api/admin/reports/:targetType/:targetId`（SQL 零坐标零敏感列；`dm_message`/`meet_message` 仅单条且必写 `view_report_target` 审计）、受控媒体流 `GET /api/admin/media/:source/:id`（强校验现存举报引用防私域遍历，支持 `Range`）、处置三分支 `dismiss`/`remove`/`penalty`、用户详情（支持 UUID 或引力号，零明文凭据）、强制下线 `POST /api/admin/users/:id/logout`、处罚创建/解封/列表（`ban` 经 `onCommit` 写 `gs:ban:<uid>` 并全端吊销踢线）、申诉列表与裁决（`approve` 同事务解封清缓存）、迁入 `POST /api/admin/slice-id`、猜口令 10 次/分钟滑窗限流，以及用户无会话公开 `POST /api/appeals`（恒 `202 { ok: true }` + 3 次/天 IP 限流）。
    - `server/src/services/signal.shared.ts` `requireActiveUser` 接入 `active_penalty` 标量子查询拦截禁言/封禁写路径（403）；`server/src/routes/auth.ts` `issueSessionForReply` 接入 `adminService.assertNotBanned` 拦截封禁账号登录（403 + 申诉引导）；`server/src/realtime/publisher.ts` 补 `queueRealtimeKick`。
- **验收（纯后端快验，未改 `src/` 前端、未跑 Playwright）**：
  - `docker compose up -d --build --wait api`：**通过**（7 个容器全部 `healthy`，`api` 绑定 `127.0.0.1:8787`，`0007_admin.sql` 迁移与 `GET /api/admin/stats` 实测 200）；
  - `pnpm typecheck` / `pnpm lint`：**0 错误 / 0 警告**；
  - `pnpm test`：74 组 **2323 过 / 28 跳 / 0 败**；
  - `pnpm test:api`：11 组 **57 过 / 1 跳 / 0 败**（新增 `trust-proxy.api.test.ts` 2/2、`argon2-limit.api.test.ts` 1/1、`admin.api.test.ts` 3/3 全过；唯一跳过为既有 `realtime.api.test.ts` 未设 `GS_RT_GATEWAY_BIN` 的本机二进制自举项）。
- **审查**：按 `plan-v1.2-7.md §7` 约定，`V1.2-7a + V1.2-7b` 在第 2 棒统一由 1 名独立上下文 `code-reviewer` 合并终审（产出 `reviews/code-v1.2-7.md`）。

## 下一步（`V1.2-7b` · 第 2 棒收官与 `V1.2` 封版）

1. **独立 Vite 多入口最小后台（主站首包 0B 增量）**：修改 `vite.config.ts` 增加 `admin: 'admin/index.html'`，实现 `admin/index.html` 与 `src/admin/**` 四模块 UI（解锁门、举报队列与图文/视频/贴纸 Blob 预览及私信/接头单条审计提示、用户处罚/解封/强制下线、申诉处理、靓号指派、二次确认），补 `src/admin/lib` 单测并更新 `tests/unit/bundle-budget.test.ts`（确保 `index.html` 主站首包 0B 增量且全产物零 `VITE_ADMIN` 泄漏）。
2. **备份与双路压测**：实现并实跑 `server/scripts/backup.sh`（`pnpm ops:backup`，含临时库真恢复核验）、`server/src/scripts/perf-core.ts`（`pnpm perf:core`，产出 `reports/perf-v1.2-7.md`，核心读写 P95 < 300ms / Argon2 P95 < 600ms / RSS < 400MB）、`server/realtime-gateway/tests/rt-load.mjs` + compose `ops` profile（`pnpm test:rt`，200 WS + 4008/1001/4001，产出 `reports/perf-v1.2-7-rt.md`）。
3. **全栈测试与统一终审封版**：编写 `tests/e2e/admin.spec.ts`；单开 1 名独立 `code-reviewer` 对 `V1.2-7a + V1.2-7b` 全量改动做对抗审查（`reviews/code-v1.2-7.md`）；低负载下加 `caffeinate -i` 跑通 `pnpm test:e2e:api` 与 `V1.2` 封版全量 `pnpm test:e2e`，产出 `reports/test-v1.2-7.md`，归档 `docs/LEARNING.md §5`（`V1.2-7` 研读卡），更新 `STATUS.md` / `HANDOFF.md` 并本地 `git commit`（不 `push`）。

## 未完成与提醒

- 本地提交均未 `git push`，**没有任何远程备份**（严禁擅自 `git push`）。
- 7 个 Docker 容器（`gravityslice-{postgres,redis,rustfs,mailpit,api,realtime,video-worker}-1`）当前全部 `healthy`（`api` 已绑 `127.0.0.1:8787`），严禁双工具同时操作 `docker compose` 或 Playwright。
- 跑 Playwright E2E 前检查 `pgrep -fl "[p]laywright test"` 为空且 `uptime` 负载 `< 25`，命令前加 `caffeinate -i`。
- **`sites/functions/index.ts` 的 `dev` 开关**始终保持 `dev: false`；不修改 `.claude/`；工作区未提交的外部索引工具生成物（`.codegraph/`、`.codex/`、`.cursor/`、`.vscode/` 等）切勿纳入业务提交。
- **`src/data/`、`src/lib/`、`src/demo/`** 严禁引用 React / DOM / `window`，确保 `platform-guard` 常绿。
