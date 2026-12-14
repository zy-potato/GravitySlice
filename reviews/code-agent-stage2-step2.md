# 对抗审查报告：V-AgentReviewer Stage 2 Step 2

- **最终结论**：**`APPROVE`**（复审通过：原 2 项高危阻塞 `H-1` / `H-2` 与顺带收口项 `M-1` / `M-2` / `M-3` / `L-2` 均已修复并经真实 PG 16 集成测试验证；`M-4` 与 `L-1` 按约定记入 `docs/STATUS.md` 遗留小项，待 Step 4 核对）
- **审查范围**：`server/migrations/0014_agent.sql`、`server/src/config.ts`、`server/src/app.ts`、`server/src/observability/sentry.ts`、`tests/api/helpers.ts`、`tests/api/agent-schema.api.test.ts`；对照 `aegis-reviewer/docs/HOST-INTEGRATION.md` 与 `v-agent-reviewer.md §8`。

---

## 复审核验记录（已全部收口）

| 编号 | 分级 | 原缺陷摘要 | 复审验证结果 |
| --- | --- | --- | --- |
| **H-1** | 高危 | `sentry.ts:22-31` 遗漏 `GS_DECISION_KEY`、`GS_JEV_KEY`、`GS_LLM_API_KEY`、`GS_AGENT_RO_DATABASE_URL`、`DATABASE_URL`、`llmApiKey` 及报错中的 PG 连接串明文 | **已修复**：`SENSITIVE_KEY_RE` 已覆盖全部下划线/驼峰变体与 `connection_string`；`scrubSensitiveText` 在 `EMAIL_RE` 前增加 `CONN_CRED_RE` 脱敏连接串凭据；`agent-schema.api.test.ts:855-893` 补全全部键名与连接串报错回归断言。 |
| **H-2** | 高危 | `0014_agent.sql` 未从 `PUBLIC` 收回库级 `TEMP`、`gs_agent_assert_salt`/`gs_agent_author_ref` 未锁 `search_path`，`BEGIN READ WRITE` 下可借 `pg_temp` 劫持绕过盐守卫 | **已修复**：两函数均补齐 `SET search_path = pg_catalog`（L210/L232）；迁移补齐 `REVOKE TEMP ON DATABASE ... FROM PUBLIC` 与 `REVOKE CREATE ON SCHEMA public FROM PUBLIC`（L527/L539）；`agent-schema.api.test.ts:722-742` 在 `BEGIN READ WRITE` 下精准验证 `INSERT` / `CREATE TABLE` / `CREATE TEMP TABLE` / `CREATE FUNCTION pg_temp.current_setting` 四项全返 `42501`。 |
| **M-1** | 中危 | `agent_breaker_events.run_id` 的 `ON DELETE SET NULL` 与 `CHECK (kind <> 'hide' OR run_id IS NOT NULL)` 矛盾 | **已修复**：移除外键并补幂等 `DROP CONSTRAINT IF EXISTS agent_breaker_events_run_id_fkey`（L172/L179）；测试 L249-256 验证删 `agent_runs` 不报 `23514` 且 `hide` 审计记录保留。 |
| **M-2** | 中危 | `PINO_REDACT_PATHS` 遗漏 `apiKey`、`connectionString`、`*.headers.authorization` 及 3 层嵌套错误对象 | **已修复**：`app.ts:147-205` 已补齐 `apiKey`、`connectionString`、`*.headers.*` 与 `*.*.<secret>`；测试 L822-853 覆盖顶层/2 层/3 层 `err.config.*` 与 `headers`。 |
| **M-3** | 中危 | 测试在 `finally` 清空集群全局角色 `gs_agent_ro` 密码为 `NULL`，破坏同机开发库 | **已修复**：`agent-schema.api.test.ts:645-650, 748-752` 改前保存 `pg_authid.rolpassword` 并在 `finally` 原样恢复。 |
| **L-2** | 低危 | 测试仅查 `pg_tables`、空表 fail-closed 仅测单视图 | **已收口**：补齐 `pg_sequences` 零权限（`42501`）、5 视图空表未设盐（`42704`）/空盐（`22023`）及事务提交后连接池复用空盐拦截（`22023`）。 |

---

## 遗留观察（非阻塞，记入 `docs/STATUS.md` 供 Step 4 核对）

- **M-4（Step 3/4 契约风险）**：`agent_proposals(run_id, kind)`（`0014_agent.sql:145-146`）忠实于 `v-agent-reviewer.md §8.2`，但接入 `briefGraph` 时需确认单次 `brief` 是否允许产出多条同 `kind` 提案；若允许，需扩充 `slot int NOT NULL DEFAULT 0` 并调整唯一索引为 `(run_id, kind, slot)`。
- **L-1（性能与计数边界）**：`v_agent_author_compliance`（`0014_agent.sql:377-488`）受运行时加盐 HMAC + `security_barrier` 约束，按 `author_ref` 查询会扫 `users` 并重算 30 天 CTE，后续随用户量增长需监控 2C2G 耗时；另若人工 `confirm` 采用物理删除而非保持 `auto_hidden`，`INNER JOIN` 会漏计对应 `rejected_content_30d`。另 `sentry.ts:31` 的 `CONN_CRED_RE` 使用 `[^:\s/@]+`（若未来存在无用户名 `redis://:pass@host` 可顺手改为 `*`）。
