# HANDOFF.md — 会话交接（每次会话结束前由负责人更新，新会话先读这里）

> 当前接棒：**待新开会话启动 `V1.2-1`（后端基座与账号会话，V1.2 本机 Docker 独立后端第一棒）**。
> 新会话只需读：`CLAUDE.md` + `docs/COLLABORATION.md` + 本文件 + `docs/STATUS.md` 中 `V1.2-1` 那一行与「遗留小项」+ `docs/ARCHITECTURE.md`（§1–§6）+ `docs/DECISIONS.md` 2026-11-26 `V1.2` 技术选型条目。其他文档按需查章节，不要整份通读。

## 当前位置（2026-11-26，Claude Code 开工 + Antigravity 接棒完成 `V1.1-7`，V1.1 本机阶段全量封版收口）

- **已完成**：比赛版（`2a60628`）→ `V1.0-2`（`f3a22f6`）→ `V1.1-1`（`9bdcbad`）→ `V1.1-2`（`0615c0b`）→ `V1.1-3`（`82bf729`）→ `V1.1-4`（`5c606ac`）→ `V1.1-5`（`979ce60`）→ `V1.1-6`（`6169bf4`）→ `V1.1-6b`（`fc65968`）→ 文档规划 `179edeb` → **`V1.1-7` 首包瘦身、长列表虚拟滚动与 V1.1 收口**（契约 `docs/DATA.md §40`，决策见 `docs/DECISIONS.md` 2026-11-26）：
  - **首包与懒加载**：除首屏 `/` 外全部页面（`src/app/lazyPages.ts`）与重抽屉（`src/app/lazySheets.ts` + `LazySheet` + `ChunkErrorBoundary` + `PageSkeleton`）按需加载；生产包移除 `motion` 改 CSS 过渡；`vite.config.ts` 分块组设 `includeDependenciesRecursively: false` 并锚定根下 `src/data/`、`src/demo/`（M-1 收口）；修正 `LazySheet` 首次挂载 `open === true` 导致 `EmitDrawer` / `PlacePickerDrawer` / `SafetySheet` / `PrivacySettingsPage` 内 `useState(open)` 跳过初始化的回归（统一改为 `useState(false)`）。实测首包：界面 + 框架 **147.3KB** gzip（< 150KB 硬预算）、`local-backend` **53.2KB**、全口径 **200.5KB**（< 210KB 回归上限），CSS 13.1KB。
  - **长列表与设计收口**：`@tanstack/react-virtual`（`VIRTUAL_MIN_ITEMS = 40`）接入广场瀑布流/网格（`VirtualPostFeed` + `usePlazaFeed` 预留 `P0` `loadMore`/`refresh`/哨兵）、互动通知（`NotificationsPanel`，H-1 修复返回快照绑定 `blockTick` + `POP` + 30s 有效期）与评论楼层（`PostComments`）；完成 T3 设计遗留（`design-v1.1-6`、`design-v1.1-6b`、`code-v1.1-6b` L-6、`/search` 高亮与「99+」横滚，`docs/DESIGN.md` 已同步）。
- **验收**：`pnpm typecheck` / `pnpm lint` 0 错；`pnpm test` 66 组 **2259 过 / 28 跳**（含 `tests/unit/bundle-budget.test.ts` 3/3）；定向 `perf-lists.spec.ts`（含 H-1 拉黑返回快照第 6 条）**12/12**；回归专项 `plaza-convert` + `plaza-comments` **72/72**、`site-buddy` + `site-plaza` **22/22**；V1.1 封版全量 `pnpm test:e2e`（706 例）**694 过 / 10 跳 / 2 败**（`meet.spec.ts:423` 与 `site-meet.spec.ts:13` 并发负载超时，低负载单跑 **35 过 / 1 跳** 与 **4/4** 全过）；`pnpm test:e2e:smoke` **58/58**。报告 `reports/test-v1.1-7.md`。
- **审查**：`code-reviewer`（`reviews/code-v1.1-7.md`）初审 1 高 4 中 6 低；H-1 与 M-1 修复经独立复审**通过（可合并）**，其余 3 中 6 低记入 `docs/STATUS.md`「遗留小项」。

## 下一步

1. **启动 `V1.2-1` 后端基座与账号会话**（V1.2 本机 Docker 独立后端）：
   - **环境前提**：打开 Docker Desktop（建议内存上限设 `4GB`、开启 Resource Saver、关闭开机自启；`V1.2` 起严禁双工具同时操作 `docker compose`）。本机 S3 存储改用 `rustfs/rustfs:latest`（MinIO 社区镜像已停发），用户已预拉或将预拉 5 个双架构镜像：`imresamu/postgis:16-3.5`、`redis:7-alpine`、`rustfs/rustfs:latest`、`axllent/mailpit:latest`、`node:22-alpine`，`docker-compose.yml` 优先直接复用。
   - **已拍板 10 项技术选型（`docs/DECISIONS.md` 2026-11-26）**：`Fastify 5` + `Zod`（`pino` 日志脱敏）、`pg` + 纯 SQL 迁移、`@node-rs/argon2`（`argon2id` `19MB/t=2/p=1`）、Redis 不透明 Session + HttpOnly Cookie + 自定义头 CSRF（预留 `Authorization: Bearer`）、`arm64+amd64` 双架构镜像（PG16+PostGIS、`redis:7-alpine`、`rustfs/rustfs:latest`、`axllent/mailpit:latest`，API 默认 `8787`）、`pnpm-workspace.yaml` 管 `server/` + `pnpm test:api`；以及 `V1.2-3` `@aws-sdk/client-s3` + `sharp`、`V1.2-4` `pg_bigm`、`V1.2-5` `uWebSockets` + `redis-plus-plus`、`V1.2-6` 参数化 `ffmpeg/ffprobe` 子进程并发锁 1。
   - **秋招学习契约**：自 `V1.2-1` 起严格遵守 `docs/LEARNING.md`，每轮收尾附带「本轮秋招研读卡」（PG / Redis / C++20 / Linux）并归档至 `docs/LEARNING.md §5`。
   - **开工对齐**：先在 `docs/DATA.md` 补 `V1.2-1` 独立后端与会话契约，接入 `HttpApi` 适配器跑通同一组账号/认证契约测试并在 `api` 构建上复测全口径首包 `< 150KB gzip`；顺手收口 `STATUS.md` 标明进 `V1.2-1` 的遗留（`code-v1.0-2` P2-3 禁普通用户自传 `adminReservedSliceId`、`code-v1.1-6b` M-1 按 IP/设备总量限流与 L-1~L-5、`code-v1.1-7` M-4 `SafetyDrawer` 空闲预取）。
2. 之后：依次推进 `V1.2-2`（含 `S1`–`S3`）→ `V1.2-3`（含 `P1`–`P4` 及 `code-v1.1-7` M-2/M-3/L-1~L-6）→ `V1.2-4`（含 `P5`–`P6`）→ `V1.2-4b`（阶段 1 轻量个性化推荐 `R1`–`R3`）→ `V1.2-5` → `V1.2-6` → `V1.2-7` → `V1.3`。

## 未完成与提醒

- 本地提交均未 `git push`，**没有任何远程备份**；是否建私有远程仓库由用户决定（禁止擅自 `git push`）。
- 5173 上仍有一个非本轮启动的 `pnpm dev`（PID 99980），本轮未关闭；E2E 用 5199 不冲突。
- 子智能体若遇「Not logged in」认证错误中断，提示用户 `/login` 后从断点续。
- 前端自测截图（约 14MB）未入库，留在本会话 scratchpad；以后自测截图一律放 `/tmp` 或 scratchpad，不放 `reports/`。
- 目前无待决阻塞项（付费采购域名 / 服务器前仍按红线逐项确认）。

## 工程与测试长青约定（避免踩坑）

- **`sites/functions/index.ts` 的 `dev` 开关**：始终保持 `dev: false`，切勿把调试开关提交进仓库。
- **Playwright 独占与三档分层**：同一时间只能跑一个 Playwright 进程；跑 E2E 前先确认 `pgrep -fl "[p]laywright test"` 为空（用 `[p]` 写法，避免 pgrep 匹配到等待循环自身）且 `uptime` 负载 `< 25`；本机休眠 / 高负载期间的失败先低负载复跑再判定。常态小里程碑用 `pnpm test:e2e:local <spec>` + `pnpm test:e2e:smoke`；改底座跑 `test:e2e:local`；阶段封版/改站点跑完整 `pnpm test:e2e`。
- **测试与审查配合**：前端改界面期间不让 `qa-engineer` 跑 E2E；前端交付时列出新增/变更的 `data-testid`；成员自测起的 dev 服务与无头浏览器收尾必须关掉；审查临时截图放 `/tmp`，不留在仓库内。
- **WebKit 与平台细节**：WebKit 的 IndexedDB 存 `Blob` 会失败，本机二进制一律存 `ArrayBuffer + mimeType`；WebKit 无 `Notification`（系统横幅走「不支持」分支）；Safari `canvas.toBlob('image/jpeg')` 会带 `APP1/APP13`，上传前走 `stripJpegMetadata`；源码与测试中的不可见字符一律用 `\uXXXX` 转义；`gs-plaza` 库已是 v2，测试里 `indexedDB.open` 不要写死版本号。
- **平台无关红线**：`src/data/`、`src/lib/`、`src/demo/` 严禁引用 React / DOM / `window`，确保 `platform-guard` 单测常绿。
- **命令提醒**：`npx` 会被 `devEngines` 拦截，统一用 `pnpm dlx` / `pnpm exec`；每次收尾汇报严格按 `CLAUDE.md` 负责人职责第 5 条给出五项内容与双工具可复制续跑提示词。
