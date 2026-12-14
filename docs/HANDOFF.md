# HANDOFF.md — 会话交接（新会话先读这里）

当前接棒：**待新开会话启动 V-AgentReviewer Stage 3（`/admin/` 管理后台 Agent 工作台前端界面与端到端闭环；Stage 2 后端宿主 6 步已全部完工）**。

> 维护规则（2026-12-10 起）：本文只保留「下一棒 + 现状 + 提醒」，控制在约 60 行。每次收尾**改写**对应小节，不再在顶部追加长段落。已完成事项的细节写进 `STATUS.md` / `DECISIONS.md` / `reports/`。旧记录见 [archive/HANDOFF-history-2026-12-10.md](archive/HANDOFF-history-2026-12-10.md)。

## 一、下一棒

**V-AgentReviewer Stage 2（后端宿主接入，共 6 步，一次会话一步）**：
- 核心真相源：`/Users/zy/Personal/aegis-reviewer`（`core-v0.1.0`，契约 `v1.3.17`，先读 `docs/HOST-INTEGRATION.md` 与 `docs/data/v-agent-reviewer.md` §8–§9）；
- ✅ **Step 1 已完成**：已清理旧 `server/src/agent/` 与 4 个旧单测、删除空实验库 `gs_agent_spike`、`server/package.json` 接入 `"aegis-reviewer": "link:../../aegis-reviewer"` + `esbuild --alias:aegis-reviewer=./node_modules/aegis-reviewer/src/index.ts`，新增 `server/src/agent/bootstrap.ts`，`node server/dist/index.mjs --check-agent-bootstrap` 验证三图注册与 `assertResumable()` 通过；
- ✅ **Step 2 已完成**：新增幂等迁移 `server/migrations/0014_agent.sql`（5 张 `agent_*` 表 + 索引 + `pgcrypto` + `SET search_path = pg_catalog` 的 `gs_agent_assert_salt` / `gs_agent_author_ref` + 5 个 `security_barrier = true` 的 `v_agent_*` 脱敏视图 + 收回 `PUBLIC` 库级 `TEMP` 与 schema `CREATE` 的最小权限只读角色 `gs_agent_ro`），更新 `config.ts`、`app.ts` Pino redact、`observability/sentry.ts` 与 `tests/api/helpers.ts` `TRUNCATE` 清单，补真 PG 权限与脱敏边界测试 `tests/api/agent-schema.api.test.ts`（5/5），独立 `code-reviewer` 复审 `APPROVE`（[reviews/code-agent-stage2-step2.md](../reviews/code-agent-stage2-step2.md)）；
- ✅ **Step 3 已完成**：实现 PostgreSQL 16.10 版 `server/src/agent/pgRunStore.ts`（原子 `claim`、无锁预检 + 末尾原子 fencing `commit` + `clock_timestamp()` 续期、`PgTx` 句柄失效守卫、`release`/`relinquish`/`resume` CAS、PG 16.10 五层超时护栏 + `pool.ts` TCP `keepAlive`）；`agent-runstore.api.test.ts` 26/26，`code-reviewer` `APPROVE`（[reviews/code-agent-stage2-step3.md](../reviews/code-agent-stage2-step3.md)）；
- ✅ **Step 4 已完成**：实现 `ReadonlyToolPort`（`gs_agent_ro` 独立只读池显式 `idleInTransactionSessionTimeoutMs: 0` + 事务内 `SET LOCAL app.agent_author_salt` 查 5 个 `v_agent_*` 脱敏视图 + 复用聚合 service）、`AuditHost` / `BriefHost` / `AskHost`（`loadTarget` 仅公域不另存原文；`breakerAndHide` advisory lock + 10 分钟窗口 N=5 / 10% 熔断 + reset 下界；`createProposal(s)` 幂等与 `0015_agent_proposals_slot.sql` 收口 `Step2 M-4`；`execute` `confirm`/`dismiss` + `superseded`/`deleted` + 共享 `canUnhide`；`PgTx.query` + `pgAbort` 信号取消只抛错不返回假成功）、云审只审图片与文本交 Agent 分工（`moderateText` 退役云审 + `agentCovering()` 含 `auto_hidden` lag 门控与 5s 缓存）；`agent-hosts.api.test.ts` 8/8，独立 `code-reviewer` 复审 `APPROVE`（[reviews/code-agent-stage2-step4.md](../reviews/code-agent-stage2-step4.md)）；
- ✅ **Step 5 已完成**：在发帖、编辑帖子（`RETURNING edit_count`）、评论、发信号事务 `onCommit` 接入非阻塞 `auditEnqueuer`（`auditRunId` 幂等、`duplicate` 照常 `XADD`、`GS_AGENT_AUDIT_MODE=off` 不建运行零开销、Stream 仅含 `run_id`/`graph` 零正文）；实现 Redis Streams 消费组 `agent` worker（`auditWorker.ts` + `wiring.ts` + 独立入口 `agent-worker.ts` 打包为 `dist/agent-worker.mjs`；默认随 `api` 启动、支持 `GS_AGENT_WORKER_ENABLED=false` 独立部署；严格落地 `HOST-INTEGRATION §4.2` 动作表、`retry` 先 `XADD` 后 `XACK`、`UNREGISTERED_MAX_DELIVERIES=3` 经 `XPENDING` 限次 ACK、按版本 5 分钟节流告警、`dead_letter_failed` 逐条即时告警、并发硬封顶 `<= 2 * GS_AGENT_JEV_CONCURRENCY`、30s 心跳 `gs:agent:heartbeat` 含降级 `mode` 与 `covering.ts` fail-closed 联动、5 分钟分布式锁兜底扫描含 `auto_hidden` 与 SQL 层防饥饿 `listReclaimablePartitioned` 版本分拣）；`agent-worker.api.test.ts` 8/8，独立 `code-reviewer` 复审 `APPROVE`（[reviews/code-agent-stage2-step5.md](../reviews/code-agent-stage2-step5.md)，H-1 兜底扫描防未注册版本积压饥饿与 M-1/M-2/L-1/L-2 一轮全收口）；
- ✅ **Step 6 已完成（Stage 2 全 6 步收官）**：新增 `server/src/agent/eventBus.ts`（单共享 Redis Pub/Sub 订阅连接 + 本地直推去重 + 零原文/PII 白名单投影）、`server/src/services/agentAdmin.service.ts`、`server/src/routes/agentAdmin.ts` 并在 `app.ts` 挂载（`preClose` 先关闭 SSE 防 Fastify 5 停机死锁）；全量 17 条接口走 `createAdminGuard` 常量时间 `X-GS-Admin-Token` 头鉴权 + IP 滑窗（SSE 严禁 query token），覆盖提案队列/详情/两阶段人工裁决（先 CAS `runtime.resume()` 后写 `decision_note` + `xaddRun` 重投，绝不在 `execute` 前提前置 `confirmed`，并发冲突 409）、运行键集分页（PG `created_at::text` 微秒保真）/步骤详情（剥离 `draft`）/单快照事务录制 JSONL 导出（新增 `0016_agent_recording_json.sql` 将录制三列转为 `json` 保留键序，三图导出直过 `replayAny` 零差异）、`brief`/`ask`/`copilot` 触发校验（`ask` 严格 1–500 字零 UGC）、熔断咨询锁复位（409 幂等）与健康快照；`agent-admin.api.test.ts` 9/9，独立 `code-reviewer` 复审 `APPROVE`（[reviews/code-agent-stage2-step6.md](../reviews/code-agent-stage2-step6.md)，2 高 4 中 3 低一轮全清）；
- **下一步（Stage 3）**：落地 `/admin/` 独立入口 Agent 工作台前端（提案审单队列与人工裁决、`brief` 简报与 `ask` 运维问答、运行轨迹与 JSONL 录制下载、熔断状态/复位与健康条、`fetch` + `X-GS-Admin-Token` 头流式消费 SSE，保持主站首包 0B 增量），并补齐 `/admin/` 真后端 E2E。

**未决（待用户，不阻塞 Stage 3）**：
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
- **本机已完成未发版**：`VW-1` video-worker epoll Reactor（`843b6d4`，回滚开关 `GS_VID_IO_MODE=blocking`）；V-AgentReviewer Stage 2 全 6 步（Step 1 `4d02698`、Step 2 `a1d45ac` `0014_agent.sql`、Step 3 `PgRunStore`、Step 4 `0015_agent_proposals_slot.sql` 与宿主端口、Step 5 发布投递与 Redis Streams worker、Step 6 `0016_agent_recording_json.sql` 与 `/api/admin/agent/*` 管理接口/SSE，本轮提交）。
- **真相源**：Agent 核心契约与接入指南在 `/Users/zy/Personal/aegis-reviewer/docs/`；本仓库 [docs/data/v-agent-reviewer.md](data/v-agent-reviewer.md) 已标注为 v1.3.2 历史快照。

## 四、提醒

1. **跑 `test:api` / `test:e2e:api` / 本机 api 前**，先隔离 shell 里的短信与旧 Jev 变量：`env -u ALIBABA_CLOUD_ACCESS_KEY_ID -u ALIBABA_CLOUD_ACCESS_KEY_SECRET -u ALI_SMS_SIGN_NAME -u ALI_SMS_TEMPLATE_CODE -u GS_JEV_KEY -u GS_JEV_BASE_URL -u GS_JEV_MODEL SMS_MODE=off …`。
2. **严禁读取或提交 `.env`**；只做本地 `git commit`，不擅自 `git push` 或改线上开关。
3. **五条 Agent 安全红线**：只审公开域（帖/评论/信号）；原文只经 `loadTarget` 不另存、`agent_*`/事件/日志零原文/Key/PII/坐标；永不自动删帖封号；失败不放行；发版前务必锁死 git 标签并重跑构建启动验收。
