# Code Review — V-AgentReviewer Stage 2 Step 4（宿主端口与云审分工）

- **审查范围**：`0014_agent.sql`（L128-155）、`0015_agent_proposals_slot.sql`、`pgRunStore.ts`、`pgAbort.ts`、`canUnhide.ts`、`covering.ts`、`readonlyTools.ts`、`auditHost.ts`、`briefAskHost.ts`、`moderation/index.ts`、`app.ts`、`metrics/funnel/trending.service.ts`、`tests/api/agent-hosts.api.test.ts`
- **对照真相源**：`aegis-reviewer/docs/HOST-INTEGRATION.md` §3.1–§3.5、§8；`aegis-reviewer/docs/data/v-agent-reviewer.md` §3.5、§4.2、§5.1–§5.2、§7.1、§8.2–§8.4、§9.1
- **初审结论**：`REQUEST_CHANGES`（1 High / 3 Medium / 4 Low）
- **复审结论**：**`APPROVE`**（High 阻塞项及 M-1 / M-2 / L-1 / L-3 / L-4 已全部修复并经真 PG 回归覆盖；剩余 1 项 Medium 记入遗留小项）

---

## 本轮已修复并核验通过

- **[已修] H-1（阻塞）**：[auditHost.ts:79-82, 420](file:///Users/zy/Personal/%E5%BC%95%E5%8A%9B%E5%88%87%E7%89%87GravitySlice/server/src/agent/auditHost.ts#L79-L82) 已改用 `clipCodePoints(state.snapshot.text, 200)` 按 Unicode 码位截断，杜绝 UTF-16 `.slice(0, 200)` 切半 Emoji 产生孤立代理项导致 PG `::jsonb` 报 `22P02` 击穿死信兜底；[agent-hosts.api.test.ts:681-715](file:///Users/zy/Personal/%E5%BC%95%E5%8A%9B%E5%88%87%E7%89%87GravitySlice/tests/api/agent-hosts.api.test.ts#L681-L715) 已补第 199–200 位跨 Emoji 回归断言。
- **[已修] M-1**：[auditHost.ts:294-326](file:///Users/zy/Personal/%E5%BC%95%E5%8A%9B%E5%88%87%E7%89%87GravitySlice/server/src/agent/auditHost.ts#L294-L326) `breakerAndHide` 查询最近 `trip`/`reset` 的 `created_at`，窗口内 `reset` 后 `hide` 计数下界取 `max(windowStart, lastResetAt)`（`published` 保持 10 分钟完整窗口），避免人工复位后立刻二次熔断；已补窗口内立即复位回归用例（L599-615）。
- **[已修] M-2**：[covering.ts:89-145, 274-345](file:///Users/zy/Personal/%E5%BC%95%E5%8A%9B%E5%88%87%E7%89%87GravitySlice/server/src/agent/covering.ts#L89-L145) 统一经 `abortableReadQuery` + `AbortSignal.timeout` 为 `queryOldestUnauditedIso` 施加 `statementTimeoutMs`（发布热路径默认 2s），并支持基于 `now()` 的 `cacheTtlMs`；[app.ts:302-310](file:///Users/zy/Personal/%E5%BC%95%E5%8A%9B%E5%88%87%E7%89%87GravitySlice/server/src/app.ts#L302-L310) 装配为 `cacheTtlMs: 5_000, probeTimeoutMs: 2_000`。
- **[已修] L-1 / L-2 / L-3 / L-4**：
  - [pgAbort.ts:201-203](file:///Users/zy/Personal/%E5%BC%95%E5%8A%9B%E5%88%87%E7%89%87GravitySlice/server/src/agent/pgAbort.ts#L201-L203) 在 `COMMIT` 后补齐 `throwIfAborted(signal)`；
  - [briefAskHost.ts:174-176](file:///Users/zy/Personal/%E5%BC%95%E5%8A%9B%E5%88%87%E7%89%87GravitySlice/server/src/agent/briefAskHost.ts#L174-L176) 明确 Step 6 后台裁决接口不可在 `execute` 前把 `status` 提前置 `confirmed` 的注释契约；
  - [auditHost.ts:62-63, 342-345](file:///Users/zy/Personal/%E5%BC%95%E5%8A%9B%E5%88%87%E7%89%87GravitySlice/server/src/agent/auditHost.ts#L342-L345) 增加可选 `logger` 并在 `trip` 时输出结构化告警（零原文/PII）；
  - [agent-hosts.api.test.ts:583-615, 869-908](file:///Users/zy/Personal/%E5%BC%95%E5%8A%9B%E5%88%87%E7%89%87GravitySlice/tests/api/agent-hosts.api.test.ts#L869-L908) 补齐评论 `breakerAndHide` 计数同步与 fencing 回滚，以及 `post_image` 云审 pending 与 ≥3 举报反向阻断 Agent `dismiss` 的 `canUnhide` 用例。

---

## 遗留项（非阻塞，记入 `docs/STATUS.md`）

### M-3. 5 个复用既有聚合 service 的只读工具未将 `AbortSignal` 穿透到 PG/Redis/HTTP
- **位置**：[server/src/agent/readonlyTools.ts:127-194](file:///Users/zy/Personal/%E5%BC%95%E5%8A%9B%E5%88%87%E7%89%87GravitySlice/server/src/agent/readonlyTools.ts#L127-L194)
- **说明**：`sample_public_content` / `get_report_target` / `get_author_compliance` 与 `readAgentHealthSnapshot` / `get_queue_stats` 积压查询均已协议级穿透 `signal`，其余 5 个包装既有聚合 service 的调用仅在前后 `throwIfAborted`。后续按需为既有聚合 service 补可选 `signal` 参数即可。
- **跨步契约提醒**：Step 6 实现 `POST /api/admin/agent/proposals/:id/decide` 时遵循 `briefAskHost.ts:174-176` 注释约定，仅落 `decision_note` 并调 `runtime.resume()`，不在 `execute` 运行前提前改 `status = 'confirmed'`。

---

## 通过核验的核心防线

- **隐私与最小权限**：`createAgentReadonlyPool` 显式传 `idleInTransactionSessionTimeoutMs: 0` 保留 `gs_agent_ro` 角色级护栏；全部 `v_agent_*` 视图均经事务级 `set_config('app.agent_author_salt', $1, true)` 且空盐 fail-closed；`loadTarget` 与 8 个只读工具零原文持久化、零 PII/坐标/私域泄漏，返回口径对齐 `HOST-INTEGRATION §3.5` 与 `citeCheck`。
- **事务原子性与锁序**：`PgTx` 严格单事务边界与句柄失效、`PgTx.query` 后端取消按 `(pid, xact_start)` 匹配并销毁受污染连接；全局锁序构成严格 DAG（`advisory_lock(breaker)` → `agent_proposals`/`moderation_tasks` → `post_comments` → `posts` → `agent_runs`），无死锁环。
- **AbortSignal 与云审分工**：全部副作用端口（含死信建卡）无异常吞咽且信号触发绝不返回假成功；`moderateText` 彻底零云审调用、硬敏感词永不跳过、`agentCovering()` 覆盖心跳与含 `auto_hidden` 的未审 lag 且私域维持本地兜底；`canUnhide` 双向互防与 `0015_agent_proposals_slot.sql`（Step2 M-4）均符合契约。
