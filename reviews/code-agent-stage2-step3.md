# 代码审查报告：V-AgentReviewer Stage 2 Step 3（PG 16.10 `PgRunStore`）

- **审查对象**：`server/src/agent/pgRunStore.ts`、`server/src/db/pool.ts`（L1-40）、`tests/api/agent-runstore.api.test.ts`
- **对照真相源**：`aegis-reviewer/docs/HOST-INTEGRATION.md` §2.1–§2.4、`aegis-reviewer/src/runtime/graph.ts`、`server/migrations/0014_agent.sql`
- **结论**：**APPROVE**（无阻塞问题；2 项中问题 + 3 项低问题建议记入 `docs/STATUS.md` 遗留小项或顺手加固）

---

## 审查问题清单

### 高（阻塞）
无。并发认领原子性、无锁预检 + 末尾原子 fencing `UPDATE` + `clock_timestamp()` 续期、`resume` ABA-safe CAS、`PgTx` 串行链与失效守卫、`25P03` 异步错捕获与损坏连接销毁、录制回放/隐私/公域 CHECK 契约及 17 条一致性测试均核对通过。

### 中
1. **看门狗 `pg_cancel_backend` 复用共享业务池，池饱和时存在饥饿盲区**
   - **位置**：`server/src/agent/pgRunStore.ts:359-377, 557`
   - **问题**：`cancelTimer` 到点调用 `this.pool.query('SELECT pg_cancel_backend(...)')`。当 `this.pool` 的 `max` 连接槽全部被活跃事务占满时，取消查询会排队等待 `connectionTimeoutMillis`（默认 10s），使第四层墙钟护栏在池饱和且语句超时被绕过的极端场景下无法及时取消失控后端（虽不误杀，因带微秒级 `xact_start::text` 匹配，且常规路径由动态 `statement_timeout` 与 `idle_in_transaction_session_timeout` 兜底）。
   - **最小改法**：在 `PgRunStoreOptions` 中预留可选独立 `cancelPool?: Pool`（默认回落 `this.pool`），或在 worker 装配文档/配置中强制 `pool.max > 并发度 + 取消预留槽`。

2. **`onCommitTimeout` 观测回调未做异常隔离，定时器内抛错会跳过取消并导致进程崩溃**
   - **位置**：`server/src/agent/pgRunStore.ts:509-514, 551-557`
   - **问题**：`setTimeout` 回调内先调 `this.onCommitTimeout?.(...)` 再调 `this.triggerBackendCancel(...)`；若调用方观测回调抛错，不仅跳过 `pg_cancel_backend`，还会在定时器顶层抛出未捕获异常击垮进程；`assertBudgetAvailable()` 中回调抛错也会掩盖 `57014` `TimeoutError`（对照 `GraphRuntime.event()` 在 `graph.ts:259-265` 对观测回调一律 `try/catch` 隔离）。
   - **最小改法**：封装 `notifyCommitTimeout(info)` 包裹 `try/catch`；定时器中先执行 `cancelPromise = this.triggerBackendCancel(...)` 再调用 `notifyCommitTimeout(...)`。

### 低
3. **`assertBudgetAvailable()` 命中预算耗尽时未同步置 `txActive = false`**
   - **位置**：`server/src/agent/pgRunStore.ts:507-516, 589`
   - **问题**：若 `work(tx)` 吞掉第一次 `budget_exhausted` 错并再次调 `tx.query()`，`if (!txActive)` 未拦截，会再进 `applyRemainingTimeouts()` 重复触发 `onCommitTimeout`（不会触碰 `client`，仍抛 `57014`）。
   - **最小改法**：在 `assertBudgetAvailable()` 的超分支内顺手置 `txActive = false`。

4. **`createPool` 默认启动参数 `idle_in_transaction_session_timeout = 30s` 优先级高于 `ALTER ROLE`**
   - **位置**：`server/src/db/pool.ts:19, 29, 33`（对照 `server/migrations/0014_agent.sql:536`）
   - **问题**：PG 启动参数会覆盖角色级设置，当前 `gs_agent_ro` 同为 `30s` 无冲突，但若后续将只读角色收紧至 `< 30s` 且建池未传 `idleInTransactionSessionTimeoutMs: 0` 会被默认 `30s` 放宽；另 `pool.on('error', () => undefined)` 生产排障缺少错误计数钩子。
   - **最小改法**：Stage 2 Step 4 建 `gs_agent_ro` 只读池时显式传 `idleInTransactionSessionTimeoutMs: 0`；可选为 `CreatePoolOptions` 增加 `onError` 回调。

5. **非 `commit` 方法的 `SET LOCAL statement_timeout` 零池污染未显式断言**
   - **位置**：`tests/api/agent-runstore.api.test.ts:293-296, 418-430`
   - **问题**：已测非 `commit` 方法的 `lock_timeout`（`55P03`）及 `commit` 全套四类超时，但缺少「自定义 `queryTimeoutMs` 调用后，同池查 `SHOW statement_timeout` 保持默认值」的显式断言。
   - **最小改法**：在 PG 16 超时用例组补 5 行断言验证 `SET LOCAL` 不污染共享连接池会话参数。

---

## 核对摘要（通过项）
- **并发与原子性**：`claim` 单条条件 `UPDATE` + EPQ、无重入、仅过期 `running` 递增 `attempts`；`commit` 开头无锁预检兼容并发 `renew()`、末尾先原子 fencing `UPDATE`（`clock_timestamp()` 续期、终态清租约）再写 `agent_steps`；`resume` 事务外 `apply` + `status='waiting_human' AND step_count=$seen` 原子 CAS。
- **超时与句柄**：PG 16 五层护栏齐全（`lock_timeout`、剩余预算动态 `statement_timeout`、微秒 `xact_start::text` 防误杀 `pg_cancel_backend`、`25P03` 异步监听与 `client.release(true)`、TCP `keepAlive`）；`PgTx` 通过 `queryChain` + `finally` `await queryChain` 彻底杜绝悬空或事后查询穿透到归还连接。
- **契约、注释与测试**：`initial_state_json` 不可变、`raw_json`/`start_seq`/`interrupt_json` NULL 语义准确、私域 `target_type` 触发 `23514`、零正文/密钥/PII 泄漏、中文设计注释符合 `docs/LEARNING.md §2`；17 条一致性用例与 5 类 PG 16 边界用例覆盖扎实且清理干净。
