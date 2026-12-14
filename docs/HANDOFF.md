# HANDOFF.md — 会话交接（新会话先读这里）

当前接棒：**待新开会话启动 V-AgentReviewer 发版前准备 / 线上灰度（Stage 1 核心 + Stage 2 后端 6 步 + Stage 3 `/admin/` 工作台前端与真后端 E2E 已全部完工）**。

> 维护规则（2026-12-10 起）：本文只保留「下一棒 + 现状 + 提醒」，控制在约 60 行。每次收尾**改写**对应小节，不再在顶部追加长段落。已完成事项的细节写进 `STATUS.md` / `DECISIONS.md` / `reports/`。旧记录见 [archive/HANDOFF-history-2026-12-10.md](archive/HANDOFF-history-2026-12-10.md)。

## 一、下一棒

**V-AgentReviewer（Stage 1–3 本机全栈闭环已完工）**：
- 核心真相源：`/Users/zy/Personal/aegis-reviewer`（`core-v0.1.0`，契约 `v1.3.17`，见 `docs/HOST-INTEGRATION.md`）；
- ✅ **Stage 2 全 6 步已完工**：`0014_agent.sql`（5 表 + `pgcrypto` + 5 脱敏视图 + `gs_agent_ro`）+ `0015_agent_proposals_slot.sql` + `0016_agent_recording_json.sql`、`PgRunStore`、`ReadonlyToolPort` / `AuditHost` / `BriefHost` / `AskHost`、`agentCovering()`、发布 `onCommit` 投递 + Redis Streams worker（含独立 `agent-worker.mjs`）、`/api/admin/agent/*` 全套 17 接口与单共享 Pub/Sub Header SSE；
- ✅ **Stage 3 已完工（本轮提交）**：
  - `/admin/` 独立入口新增懒加载「Agent 工作台」（`src/admin/agentLib.ts`、`src/admin/agentClient.ts`、`src/admin/pages/AgentWorkbenchPage.tsx` 及 `src/admin/components/agent/` 5 个子组件），完整对接 `/api/admin/agent/*`（提案队列高优置顶与 `confirm`/`dismiss`/`approve[]` + 备注 + 409 竞态刷新、`brief` 简报与 `ask` 运维问答触发与核对结果展示、运行列表键集翻页/步骤轨迹/Header 鉴权 JSONL 下载、方案 B 熔断状态与手动复位、健康指标条、以及基于 `fetch ReadableStream + X-GS-Admin-Token` 头的 SSE 实时事件流，严禁 query token、严禁渲染未核对 `draft`、严禁泄露坐标/PII）；
  - 主站首包 **0B 增量**（`main` `149.54KB` < `150KB`、`adminFirst` `88.70KB` < `100KB`、`adminExclusive` `15.84KB` + 懒加载 `AgentWorkbenchPage` `20.18KB` 均过 `bundle-budget`）；
  - 新增单测 `tests/unit/agent-admin-ui.test.ts`（8/8）与真后端 E2E `tests/e2e/api/agent-admin.spec.ts`（真实 Fastify + PG 16 + Redis 7 + 嵌入式 Worker + Header SSE）；独立 `design-reviewer` + `code-reviewer` 双复审均 **`APPROVE`**（[design](../reviews/design-agent-stage3.md) / [code](../reviews/code-agent-stage3.md)）；
- **下一步（待用户决策授权后推进）**：
  1. **发版准备（不改线上前先征得用户确认）**：将 `server/package.json` 的 `"aegis-reviewer": "link:../../aegis-reviewer"` 切换锁死为 `git+https://github.com/zy-potato/aegis-reviewer.git#core-v0.1.0`，重跑 `pnpm --filter @gravityslice/server build` + 双产物 `--check-agent-bootstrap` 与 `docker compose build api`；核对 `docker-compose.prod.yml` 的 `GS_AGENT_*` 环境变量（默认 `GS_AGENT_AUDIT_MODE=off` 安全发版，确认是否同时带上 `VW-1`）；
  2. **线上灰度**：先备份真恢复演练 → 迁移 `0014`–`0016` → 以 `shadow` 观测 → 再由用户授权切 `propose` / `enforce`（启用百炼前须在《隐私政策》写明公域文本发送至阿里云百炼内地节点）。

**未决（待用户）**：
- 发版窗口、`VW-1` 是否随下次发版带上、线上 `ad_contact` 放宽时机、线上启用 IMS（`ap-guangzhou`）和百炼（北京）时机；
- P5（知识资产/判例表）、P7（申诉通道）；个人资料文本是否纳入 Agent。

## 二、已拍板（2026-12-14 Stage 2–3 确认，详见 DECISIONS）

| 事项 | 结论 |
| --- | --- |
| 依赖与构建 | 开发期 `server/package.json` 用 `"aegis-reviewer": "link:../../aegis-reviewer"`，发版改锁 `git+https://github.com/zy-potato/aegis-reviewer.git#core-v0.1.0"`；`esbuild` 加 `--alias` 打进产物 |
| PG 16.10 超时 | `PgRunStore.commit` 用 `lock_timeout` + 剩余预算 `statement_timeout` + `pg_cancel_backend` 定时器 ≤ `leaseMs` + `idle_in_transaction_session_timeout` + `keepAlive` |
| `author_ref` 视图 | `0014_agent.sql` 启用 `pgcrypto`，视图用 `current_setting('app.agent_author_salt')` 算 HMAC-SHA256 前 16 位 hex，只读池按事务注入，不落盐、不暴露 `user_id` |
| Worker & SSE | Worker 默认随 `api` 进程启动（`GS_AGENT_AUDIT_MODE=off` 缺省关，保留独立入口）；前端 SSE 与 JSONL 下载统一走 `fetch` + `X-GS-Admin-Token` 请求头，绝不放 query |
| 数据库隔离 | 保留 `gravityslice`（开发）+ `gravityslice_test`（`test:api` 与 `tests/e2e/api/agent-admin.spec.ts` 隔离） |

## 三、现状

- **线上（香港 `gravityslice.cn`）**：`8b14133`（2026-12-08 发版，迁移 13/13）；回滚目标 `2f9ec9b`，库备份 `gs-20261208T054823Z.dump`。
- **本机已完成未发版**：`VW-1` video-worker epoll Reactor（`843b6d4`，回滚开关 `GS_VID_IO_MODE=blocking`）；`V-AgentReviewer` Stage 2 全 6 步（迁移 `0014`–`0016` + 全套后端与 SSE）与 Stage 3 `/admin/` Agent 工作台前端和真后端 E2E（本轮提交）。
- **真相源**：Agent 核心契约与接入指南在 `/Users/zy/Personal/aegis-reviewer/docs/`；本仓库 [docs/data/v-agent-reviewer.md](data/v-agent-reviewer.md) 已标注为 v1.3.2 历史快照。

## 四、提醒

1. **跑 `test:api` / `test:e2e:api` / 本机 api 前**，先隔离 shell 里的短信与旧 Jev 变量：`env -u ALIBABA_CLOUD_ACCESS_KEY_ID -u ALIBABA_CLOUD_ACCESS_KEY_SECRET -u ALI_SMS_SIGN_NAME -u ALI_SMS_TEMPLATE_CODE -u GS_JEV_KEY -u GS_JEV_BASE_URL -u GS_JEV_MODEL SMS_MODE=off …`。
2. **严禁读取或提交 `.env`**；只做本地 `git commit`，不擅自 `git push` 或改线上开关。
3. **五条 Agent 安全红线**：只审公开域（帖/评论/信号）；原文只经 `loadTarget` 不另存、`agent_*`/事件/日志/前端零原文/未核对 `draft`/Key/PII/坐标；永不自动删帖封号；失败不放行；发版前务必锁死 git 标签并重跑构建启动验收。
