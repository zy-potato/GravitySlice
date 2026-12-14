# 代码对抗审查：V-AgentReviewer Stage 2 Step 5

- **最终结论：`APPROVE`**（首轮 1 High / 2 Medium / 2 Low 已全部修复并通过复审，无新增问题）
- **基线对照**：`aegis-reviewer/docs/HOST-INTEGRATION.md §4–§5`、`examples/host-minimal/auditWorker.ts`

## 首轮问题与复审收口记录

### H-1（已收口）：发版回滚未注册版本积压导致兜底扫描 `LIMIT` 饥饿
- **原问题**：Sub-scan A（`auditWorker.ts`）与 Sub-scan B（`pgRunStore.ts`）先 `ORDER BY ... ASC LIMIT sweepBatchLimit` 再在内存过滤未注册版本，回滚积压超过配额时会永久饿死现行版本漏投内容与可回收运行，且告警计数被截断。
- **复审核验**：
  - `server/src/agent/pgRunStore.ts:907-957` 新增 `listReclaimablePartitioned(registered, limit)`：已注册版本独立享受 `ORDER BY created_at ASC, id ASC LIMIT $2`；未注册版本走 `GROUP BY graph, graph_version` 精确聚合计数（空注册集下 Postgres `NOT (... = ANY('{}'::text[]))` 恒为 `TRUE`，边界安全）。
  - `server/src/agent/auditWorker.ts:600-733` Sub-scan A 在 SQL `WHERE NOT EXISTS` 中直接排除终态、活跃租约及未注册版本非终态运行，参数位序正确，仍显式包含 `auto_hidden = true` 帖/评；Sub-scan B 改调 `listReclaimablePartitioned` 并经 `partitionReclaimable` 复核。
  - `tests/api/agent-worker.api.test.ts:1201-1288` 新增用例 8（`sweepBatchLimit: 2`、3 条更早 `audit@audit-99` + 1 条更晚 `auto_hidden` 帖 + 1 条更晚可回收运行），覆盖防饥饿与精确计数 3。

### M-1（已收口）：`stop()` 未等待在途定时扫/心跳收口
- **复审核验**：`server/src/agent/auditWorker.ts:424-431, 742-774, 856-865` 用 `bgTasks` 追踪定时心跳与兜底扫描，`stop()` 阶段先 `await Promise.allSettled([...inFlight, ...bgTasks])` 再返回，确保 `gsReleaseLock` 在池与 Redis 关闭前完成释放。

### M-2（已收口）：解耦 API 投递端硬编码起始节点名 `'sanitize'`
- **复审核验**：`server/src/agent/auditEnqueue.ts:43-62` 改为经公开 `auditGraph<never>(...).start` 派生 `AUDIT_START_NODE`，零网络/DB 开销且消除内部节点名硬编码。

### L-1 / L-2（已收口）
- `server/src/agent-worker.ts:70-75, 105-126`：`cleanupResources` 对 `redis.quit()` 加 2 s 有界等待并回退 `redis.disconnect()`；启动失败日志新增脱敏 `stage` + `reason` 分类（不泄密钥与连接串）。
- `server/src/agent/auditWorker.ts:422, 512-566`：`reclaimPendingInternal` 增加 `reclaiming` 互斥防并发改写 `reclaimCursor`，`reclaimPendingOnce` 在剩余槽位 `<= 0` 时直接返回 0。

## 契约与红线总检
- 发布/编辑（含 `edit_count`）/评论/发信号均在 `onCommit` 非阻塞投递；`GS_AGENT_AUDIT_MODE=off` 零运行、零 `XADD`；`duplicate` 照常 `XADD`；Stream 与日志零正文/零 PII/零坐标。
- 8 种 `DriveResult` 动作表、`retry` 先 `XADD` 后 `XACK`、`abandoned`/`lease_lost` 不 ACK、`unregistered` 经 `XPENDING` 查 `times_delivered`（`<3` 不 ACK、`>=3` ACK）、`claimIdleMs >= leaseMs`、并发上限 `<= 2 * GS_AGENT_JEV_CONCURRENCY`、心跳降级 fail-closed 与 `assertResumable()` 防泄漏、中文设计注释均达标。
