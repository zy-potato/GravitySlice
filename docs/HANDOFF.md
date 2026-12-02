# HANDOFF.md — 会话交接（每次会话结束前由负责人更新，新会话先读这里）

> 当前接棒：**`V1.2` 阶段全部完成并封版；待新开会话启动 `V1.3-1`（香港种子内测上线——涉及购买域名、租用香港 2C2G 云服务器与开通云对象存储等付费/对外发布动作，开工前必须先与用户逐项确认）**。
> 新会话只需读：`CLAUDE.md` + `docs/COLLABORATION.md`（含 §5.1 省流约定）+ 本文件 + `docs/STATUS.md` 中 `V1.3-1` 与遗留小项节 + `docs/ARCHITECTURE.md §5 & §6`（按需查章节）。严禁整份通读 `src/data/store.ts` 或 `docs/DATA.md`。

## 当前位置（2026-12-02，Antigravity 完成 `V1.2-7b` 并正式完成 `V1.2` 全阶段封版）

- **已完成**：比赛版（`2a60628`）→ `V1.0-2`–`V1.1-7`（本机产品闭环）→ **`V1.2-1` ~ `V1.2-7b`（本机 Docker 独立后端全阶段封版）**：
  - **独立 Vite 多入口最小后台 `/admin/`**：`vite.config.ts` 配置 `input: { main, admin }` 与 `/admin -> /admin/` 重定向；新建 `admin/index.html`、`src/admin/{main,AdminApp,client,lib}.ts(x)`、4 组件（`AdminLayout`/`DetailPanel`/`ConfirmDialog`/`UserPicker`）与 4 页面（`ReportQueuePage`/`UserPage`/`AppealPage`/`SliceIdPage`）；`tests/unit/admin-lib.test.ts`（4/4）与 `tests/unit/bundle-budget.test.ts` 守卫落地——实测 `VITE_DATA_MODE=api` 主站首包 **`147.07KB gzip`**（较单入口还降 `843B`，零后台代码混入），后台专属 JS **`17.6KB gzip`**（`< 60KB`），全产物与 `src/` 零 `VITE_ADMIN` / 默认口令泄漏。
  - **备份核验与双路性能压测**：
    - `pnpm ops:backup`（`server/scripts/backup.sh`）：`pg_dump -Fc` + `pg_restore --list` + `gravityslice_restore_check` 临时库真恢复核验（`migrations=7` + 4 核心表行数核对 + SHA-256 `manifest.jsonl` + 14 天/8 周保留 + `600` 权限 + `export PGPASSWORD` 无 `argv` 密码透传），实跑 `restore_check ok`（428KB，2.84s）；
    - `pnpm perf:core`（`server/src/scripts/perf-core.ts` → [reports/perf-v1.2-7.md](../reports/perf-v1.2-7.md)）：本机回环硬锁，10s 预热 + `10→25→50 VU × 60s`（11.7 万请求）实测峰值 **`804.25 RPS`**、核心读写 P95 **`71.88ms`**（`<300ms`）、Argon2id 登录起点 P95 **`71.26ms`**（`<600ms`）、错误率 **`0.00%`**、`api` RSS **`139.6MB`**（`<400MB`）；
    - `pnpm test:rt`（`docker-compose.yml` `ops` profile `rt-load` + `server/realtime-gateway/tests/rt-load.mjs` + `server/scripts/test-rt.sh` → [reports/perf-v1.2-7-rt.md](../reports/perf-v1.2-7-rt.md)）：200/200 真实票据建连（355ms）、500 次关注通知推送 HTTP→WS P95 **`3.59–6.67ms`**（纯扇出 P95 **`0.15ms`**）、raw socket 慢消费 **`4008`**、封禁踢线 **`4001`**（`11.41ms`）、`SIGTERM` 优雅停机 **`1001`**（199/199）、峰值内存 **`7.715 MiB / 64 MiB`**（收口 `code-v1.2-5` 中 2）。
  - **全栈 E2E、合并对抗终审与 `V1.2` 封版回归**：
    - 新增 `tests/e2e/admin.spec.ts`（`api` scope 1280 Chromium）覆盖解锁门、图文 Blob 预览、单条私信审计边界、强制下线、封禁→无会话申诉→通过自动解封与靓号指派；
    - 单开 1 名独立上下文 `code-reviewer` 对 `V1.2-7a + V1.2-7b` 全量合并审查（[reviews/code-v1.2-7.md](../reviews/code-v1.2-7.md)），当场修复全部 2 个阻塞项（H-1 拆出 `requireWritableUser` 区分禁言只读/写路径、H-2 `PGPASSWORD` 零 `argv` 环境变量透传）及 M-1/M-2/L-2，复审结论 **`APPROVE`**（余 M-3/L-1/L-3 记入 `docs/STATUS.md` 遗留小项）；
    - 顺手修复全量 E2E 暴露的 WebKit 刷新打断在途懒导入未捕获拒绝（`src/app/shell/AppRoot.tsx`、`src/app/shell/useNotificationUnread.ts`）；
    - 全量门禁全绿：`pnpm typecheck` / `pnpm lint` 0 错 0 警、`pnpm test` 75 组 2327 过/28 跳、`pnpm test:api` 11 组 58 过/1 跳、`pnpm test:e2e:api` 15/15、封版全量 `pnpm test:e2e` 714 例复验全绿（[reports/test-v1.2-7.md](../reports/test-v1.2-7.md)），并已归档 [docs/LEARNING.md §5](LEARNING.md) `V1.2-7` 秋招研读卡。

## 下一步（`V1.3-1` · 香港种子内测上线）

1. **开工前先与用户逐项确认付费与上线决策**：域名注册商与域名选择、香港 2C2G 云服务器（月付 + 2GB Swap）、云对象存储（R2/COS/OSS）及邮件发信服务（SMTP/Resend/SES）预算与账号归属；确认前严禁开通任何付费服务或执行 `git push` / 发布动作。
2. **部署与合规交付（推荐 `launch-manager` + `backend-engineer` + 安全终审）**：
   - 编写生产 `docker-compose.prod.yml` + `Caddyfile`（自动 HTTPS、反代 `/api` / `/rt` / 静态主站与 `/admin/`、`api` 与 `realtime` 仅内网 `expose` 不对外发布，收口 `code-v1.2-5` L-2/L-3 及 `code-v1.2-7` M-3/L-1/L-3）；
   - 落地部署与运维手册（`docs/DEPLOY*.md`，含 `backup.sh` 每日 cron + 异地备份）；
   - 内测期仅开邮箱验证码 + 邀请码；补齐合规页（《用户服务协议》《隐私政策》含 `G2` 算法推荐机制与关闭开关披露、注销与申诉入口）与 `G1` 引力号二维码分享卡片；
   - 按 `plan-v1.2-7.md §6` 评估是否顺带落地 `V1.3-1` 轻量后台项（公告横幅、举报回执、违规资料重置）。

## 未完成与提醒

- 本地提交均未 `git push`，**没有任何远程备份**（严禁未经用户明确同意执行 `git push`）。
- 7 个 Docker 容器（`gravityslice-{postgres,redis,rustfs,mailpit,api,realtime,video-worker}-1`）当前全部 `healthy`（`api` 绑 `127.0.0.1:8787`），严禁双工具同时操作 `docker compose` 或 Playwright。
- 跑 Playwright E2E 前检查 `pgrep -fl "[p]laywright test"` 为空且 `uptime` 负载 `< 25`，命令前加 `caffeinate -i`。
- **`sites/functions/index.ts` 的 `dev` 开关**始终保持 `dev: false`；不修改 `.claude/`；工作区未提交的外部索引工具生成物（`.codegraph/`、`.codex/`、`.cursor/`、`.vscode/` 等）切勿纳入业务提交。
- **`src/data/`、`src/lib/`、`src/demo/`** 严禁引用 React / DOM / `window`，确保 `platform-guard` 常绿。
