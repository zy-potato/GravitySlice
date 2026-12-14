# HANDOFF.md — 会话交接（新会话先读这里）

当前接棒：**待新开会话启动 V-AgentReviewer Stage 2 Step 3（PostgreSQL 16 版 `PgRunStore`，跑通 `runStoreConformance` 17 条 + PG 16 超时单测）**。

> 维护规则（2026-12-10 起）：本文只保留「下一棒 + 现状 + 提醒」，控制在约 60 行。每次收尾**改写**对应小节，不再在顶部追加长段落。已完成事项的细节写进 `STATUS.md` / `DECISIONS.md` / `reports/`。旧记录见 [archive/HANDOFF-history-2026-12-10.md](archive/HANDOFF-history-2026-12-10.md)。

## 一、下一棒

**V-AgentReviewer Stage 2（后端宿主接入，共 6 步，一次会话一步）**：
- 核心真相源：`/Users/zy/Personal/aegis-reviewer`（`core-v0.1.0`，契约 `v1.3.17`，先读 `docs/HOST-INTEGRATION.md` 与 `docs/data/v-agent-reviewer.md` §8–§9）；
- ✅ **Step 1 已完成**：已清理旧 `server/src/agent/` 与 4 个旧单测、删除空实验库 `gs_agent_spike`、`server/package.json` 接入 `"aegis-reviewer": "link:../../aegis-reviewer"` + `esbuild --alias:aegis-reviewer=./node_modules/aegis-reviewer/src/index.ts`，新增 `server/src/agent/bootstrap.ts`，`node server/dist/index.mjs --check-agent-bootstrap` 验证三图注册与 `assertResumable()` 通过；
- ✅ **Step 2 已完成**：新增幂等迁移 `server/migrations/0014_agent.sql`（5 张 `agent_*` 表 + 索引 + `pgcrypto` + `SET search_path = pg_catalog` 的 `gs_agent_assert_salt` / `gs_agent_author_ref` + 5 个 `security_barrier = true` 的 `v_agent_*` 脱敏视图 + 收回 `PUBLIC` 库级 `TEMP` 与 schema `CREATE` 的最小权限只读角色 `gs_agent_ro`），更新 `config.ts`、`app.ts` Pino redact、`observability/sentry.ts` 与 `tests/api/helpers.ts` `TRUNCATE` 清单，补真 PG 权限与脱敏边界测试 `tests/api/agent-schema.api.test.ts`（5/5），独立 `code-reviewer` 复审 `APPROVE`（[reviews/code-agent-stage2-step2.md](../reviews/code-agent-stage2-step2.md)）；
- **下一步（Step 3）**：实现 PostgreSQL 16 版 `PgRunStore`（对照 `HOST-INTEGRATION.md §2.1–§2.4`：原子 `claim`、`clock_timestamp()` 延长租约、fencing `commit`、事务句柄失效守卫、`release`/`relinquish`/`resume` CAS、`listReclaimable`/`waitingVersions`、PG 16.10 `lock_timeout` + 剩余预算 `statement_timeout` + `pg_cancel_backend` ≤ `leaseMs` + `idle_in_transaction_session_timeout` + `keepAlive`），在 `gravityslice_test` 跑通 `runStoreConformance` 全 17 条 + PG 16 超时边界测试；
- 后续排期：Step 4 宿主端口与云审分工 → Step 5 发布链路投递与 Redis Streams worker → Step 6 `/api/admin/agent/*` 接口与 SSE。

**未决（待用户，不阻塞 Step 3）**：
- P5（知识资产/判例表）、P7（申诉通道）；个人资料文本是否纳入 Agent；
- 线上 `ad_contact` 放宽时机、线上启用 IMS（`ap-guangzhou`）和百炼（北京）时机（须在隐私政策写明内地地域且由用户授权）；`VW-1` 是否随下次发版带上。

## 二、已拍板（2026-12-14 Stage 2 确认，详见 DECISIONS）

| 事项 | 结论 |
| --- | --- |
| 依赖与构建 | 开发期 `server/package.json` 用 `"aegis-reviewer": "link:../../aegis-reviewer"`，发版改锁 `git+https://github.com/zy-potato/aegis-reviewer.git#core-v0.1.0"`；`esbuild` 加 `--alias` 打进产物 |
| PG 16.10 超时 | 本机与线上均为 PG 16.10（无 `transaction_timeout`）；`PgRunStore.commit` 用 `lock_timeout` + 剩余预算 `statement_timeout` + `pg_cancel_backend` 定时器 ≤ `leaseMs` + `idle_in_transaction_session_timeout` + `keepAlive` |
| `author_ref` 视图 | `0014_agent.sql` 启用 `pgcrypto`，视图用 `current_setting('app.agent_author_salt')` 算 HMAC-SHA256 前 16 位 hex，只读连接池按事务注入，不落盐、不暴露 `user_id`（空表与连接池复用均 fail-closed） |
| Worker & SSE | Worker 默认随 `api` 进程启动（`GS_AGENT_AUDIT_MODE=off` 缺省关，保留独立入口）；SSE 统一用 `X-GS-Admin-Token` 头，绝不放 query |
| 数据库隔离 | 保留 `gravityslice`（开发）+ `gravityslice_test`（`test:api` 隔离）；空实验库 `gs_agent_spike` 已删 |

## 三、现状

- **线上（香港 `gravityslice.cn`）**：`8b14133`（2026-12-08 发版，迁移 13/13）；回滚目标 `2f9ec9b`，库备份 `gs-20261208T054823Z.dump`。
- **本机已完成未发版**：`VW-1` video-worker epoll Reactor（`843b6d4`，回滚开关 `GS_VID_IO_MODE=blocking`）；Stage 2 Step 1（依赖与构建验收）；Stage 2 Step 2（`0014_agent.sql`、脱敏视图与 `gs_agent_ro`，本轮提交）。
- **真相源**：Agent 核心契约与接入指南在 `/Users/zy/Personal/aegis-reviewer/docs/`；本仓库 [docs/data/v-agent-reviewer.md](data/v-agent-reviewer.md) 已标注为 v1.3.2 历史快照。

## 四、提醒

1. **跑 `test:api` / `test:e2e:api` / 本机 api 前**，先隔离 shell 里的短信与旧 Jev 变量：`env -u ALIBABA_CLOUD_ACCESS_KEY_ID -u ALIBABA_CLOUD_ACCESS_KEY_SECRET -u ALI_SMS_SIGN_NAME -u ALI_SMS_TEMPLATE_CODE -u GS_JEV_KEY -u GS_JEV_BASE_URL -u GS_JEV_MODEL SMS_MODE=off …`。
2. **严禁读取或提交 `.env`**；只做本地 `git commit`，不擅自 `git push` 或改线上开关。
3. **五条 Agent 安全红线**：只审公开域（帖/评论/信号）；原文只经 `loadTarget` 不另存、`agent_*`/事件/日志零原文/Key/PII/坐标；永不自动删帖封号；失败不放行；发版前务必锁死 git 标签并重跑构建启动验收。
