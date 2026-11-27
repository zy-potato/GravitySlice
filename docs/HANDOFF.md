# HANDOFF.md — 会话交接（每次会话结束前由负责人更新，新会话先读这里）

> 当前接棒：**待新开会话启动 `V1.2-2`（信号、回应与接头房间，V1.2 本机 Docker 独立后端第二棒）**。
> 新会话只需读：`CLAUDE.md` + `docs/COLLABORATION.md`（含 §5.1 省流约定）+ 本文件 + `docs/STATUS.md` 中 `V1.2-2` 那一行与「遗留小项」+ `docs/ARCHITECTURE.md`（§1–§4）+ `docs/DATA.md`（先看顶部目录按行号跳读 §1–§6、§14–§18、§41；`V1.2-2` 新契约直接落盘至 `docs/data/v1.2-2-signals.md`）+ `docs/LEARNING.md §2`。其他文档按需查章节，严禁整份通读 `src/data/store.ts` 或 `docs/DATA.md`。

## 当前位置（2026-11-27，Antigravity 主导完成 `V1.2-1` 后端基座、账号会话与 `HttpApi` 适配器）

- **已完成**：比赛版（`2a60628`）→ `V1.0-2`（`f3a22f6`）→ `V1.1-1`（`9bdcbad`）→ `V1.1-2`（`0615c0b`）→ `V1.1-3`（`82bf729`）→ `V1.1-4`（`5c606ac`）→ `V1.1-5`（`979ce60`）→ `V1.1-6`（`6169bf4`）→ `V1.1-6b`（`fc65968`）→ `V1.1-7`（`c717817`）→ `docs` 研读契约（`2c18849`）→ **`V1.2-1` 后端基座与账号会话**（契约 `docs/DATA.md §41`）：
  - **基础设施与工作区**：落盘 `pnpm-workspace.yaml`（纳入 `server/` 与 `allowBuilds`）、`docker-compose.yml`（直接复用本机双架构镜像 `imresamu/postgis:16-3.5`、`redis:7-alpine`、`rustfs/rustfs:latest`、`axllent/mailpit:latest` 与多阶段 `node:22-alpine` `api` 服务，支持 `.env` 覆写端口）、`.env.example` 与 `vitest.api.config.ts`（`pnpm test:api`）。
  - **独立后端 `server/`**：Fastify 5 + Zod + `pg` 纯 SQL 迁移（`0001_init.sql` 含 `users` / `user_auth_identities` / `admin_audit_logs`、冷静期部分索引与 `trg_users_slice_id_immutable` 数据库触发器）；凭证采用 `HMAC-SHA256 + pepper` 盲索引 + `AES-256-GCM` 投递密文；`@node-rs/argon2`（`Argon2id` `19456/2/1`，预热占位哈希防枚举，兼容 `pbkdf2-sha256$` 自动升级）；Redis 30 天不透明 Session + HttpOnly Cookie + `X-GS-CSRF-Token` / `X-GS-Requested-With` / Origin 校验 + `Authorization: Bearer` 预留；三条 Redis Lua 原子脚本覆盖 OTP 校验消费与 60s/10h/密码双层锁（单引力号 5 次/15m + 按 IP 20 次/15m）；Mailpit SMTP 真邮件发码（响应零 `demoCode`）；公开认证接口禁普通用户自传 `adminReservedSliceId`（403）且 `/api/admin/slice-id` 强校验 `X-GS-Admin-Token`。
  - **`HttpApi` 与前端 `api` 模式瘦身**：拆出 `src/data/constants.ts`、`src/data/client.ts`、`src/data/http.ts`（`createHttpApi`、`HttpDataApi`）与 `src/data/index.api.ts` / `src/demo/index.api.ts`；`vite.config.ts` 在 `VITE_DATA_MODE=api` 时剥离内存与演示模块，实测 `api` 构建全口径首包 **148.8KB** gzip（< 150KB 硬预算，余量 ~1.2KB）；前端接入 `VITE_DATA_MODE=api`（含 `watchUnauthorized` 登录/换绑 401 豁免与 `logoutApiSession`）；顺手收口 `code-v1.0-2` P2-3、`code-v1.1-6b` M-1 & L-1~L-5、`code-v1.1-7` M-4（`useIdlePreload(SafetyDrawer.preload)`）。
- **验收**：
  - `docker compose ps` 5 容器全部 `Up (healthy)`，`GET http://127.0.0.1:8787/api/health` 返回 `{"ok":true,"db":"ok","redis":"ok","postgis":"3.5 USE_GEOS=1 USE_PROJ=1 USE_STATS=1"}`。
  - `pnpm typecheck && pnpm lint` 0 错误；`pnpm test` 67 组 **2268 过 / 28 跳**（含 `bundle-budget` 4/4、`http.adapter` 8/8、`password` 12/12、`platform-guard` 5/5）；`pnpm test:api` 2 组 **14 过 / 0 败**（真实 PG + Redis + Mailpit）。
  - 定向 E2E `account.spec.ts` + `settings.spec.ts` + `privacy.spec.ts` **28/28 过**；`pnpm test:e2e:smoke` **58/58 过**。报告 [reports/test-v1.2-1.md](file:///Users/zy/Personal/引力切片GravitySlice/reports/test-v1.2-1.md)。
- **审查**：`code-reviewer`（[reviews/code-v1.2-1.md](file:///Users/zy/Personal/引力切片GravitySlice/reviews/code-v1.2-1.md)）初审 1 高 3 中 3 低；**H-1**（`ensureVisitor` 与 `guestVisitorId` 归属强校验缺失）已返工修复并补齐专项回归用例，经独立复审**通过（可合并）**；3 中 3 低（其中 L-3 冗余分支已顺手合并）已记入 `docs/STATUS.md`「遗留小项」。
- **研读卡**：已按 `docs/LEARNING.md §2` 归档至 `docs/LEARNING.md §5`（`V1.2-1`）。

## 下一步

1. **启动 `V1.2-2` 信号、回应与接头房间（`api` 模式）**：
   - 确认本机 Docker Compose 服务运行中（`docker compose ps` 检查，严禁双工具同时操作 `docker compose`）；
   - 在 `docs/DATA.md` 补齐 `V1.2-2` 后端契约（PostGIS `ST_DWithin` + GiST 索引、200m / 100m 双端吸附、ACID 防超员事务、`UNIQUE (user_id, slice) WHERE status = 'active'` 部分唯一索引、Redis ZSet+Lua 滑窗防三角定位限流，以及 `S1` 多人局共享临时接头房、`S2` 撤回举手与退出接头事务释放名额、`S3` 发起人续时限 1 次）；
   - 顺手收口 `reviews/code-v1.2-1.md` M-2（`getCsrfToken` 读取 `gs_csrf` Cookie 兜底 & `GET /api/account/me` 返 `null` 下发 CSRF 头）、M-3（`rebindIdentity`/`completePasswordLogin` 单次票据原子消费）、L-1/L-2（`logoutAccount` 等待 `logoutApiSession` 与 `api` 模式已注销回访提示）；
   - 留意 `VITE_DATA_MODE=api` 首包当前 **148.8KB** gzip（仅剩 ~1.2KB 余量），扩展 `src/data/http.ts` 时控制体积或拆分按需逻辑，保持 `< 150KB` 硬预算；
   - 完成后跑通 `pnpm typecheck && pnpm lint && pnpm test && pnpm test:api`、对应 E2E 与 `code-reviewer` 审查，并按 `docs/LEARNING.md §2` 附带 `V1.2-2` 秋招研读卡。
2. 之后：`V1.2-3`（广场内容、图片直传 RustFS 与 `P1`–`P4`）→ `V1.2-4` → `V1.2-4b` → `V1.2-5`（C++20 实时网关）→ `V1.2-6`（C++20 视频 Worker）→ `V1.2-7` → `V1.3`。

## 未完成与提醒

- 本地提交均未 `git push`，**没有任何远程备份**（严禁擅自 `git push`）。
- 5 个 Docker 容器（`gravityslice-{postgres,redis,rustfs,mailpit,api}-1`）当前处于健康运行状态，方便新会话直接继续 `V1.2-2`（如无需占用内存可随时 `docker compose stop`）。
- 跑 Playwright E2E 若开启息屏/节能，建议命令前加 `caffeinate -i` 防止 macOS 空闲休眠导致 `net::ERR_NETWORK_IO_SUSPENDED` 假失败；跑前确认 `pgrep -fl "[p]laywright test"` 为空且 `uptime` 负载 `< 25`。
- **`sites/functions/index.ts` 的 `dev` 开关**始终保持 `dev: false`。
- **`src/data/`、`src/lib/`、`src/demo/`** 严禁引用 React / DOM / `window`，确保 `platform-guard` 常绿。
