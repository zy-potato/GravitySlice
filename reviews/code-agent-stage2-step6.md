# V-AgentReviewer Stage 2 Step 6 独立对抗审查报告

- **审查对象**：`/api/admin/agent/*` 管理接口、SSE 实时事件流、`0016_agent_recording_json.sql` 与对应 API 集成测试
- **真相源对照**：`aegis-reviewer/docs/HOST-INTEGRATION.md` §3.3–§3.4、§6、§9–§10；`aegis-reviewer/docs/data/v-agent-reviewer.md` §9.2
- **审查结论**：~~`CHANGES_REQUESTED`~~ → **`APPROVE`**（复审确认全部 2 高、4 中、3 低项均已关闭且回归用例通过，无新增回归）

---

## 高（阻塞，须本轮修复）

### 高-1：`app.close()` 优雅停机死锁——在线 SSE 连接永久阻塞 `server.close()`，导致 `agentEventHub.close()` 与后台资源无法收口
- **位置**：`server/src/app.ts:558-571`
- **问题**：Fastify 5 在 `app.close()` 时先执行 `preClose` → 调用 `instance.server.close()` 等待全部在途 HTTP 连接结束 → **然后才执行**用户注册的 `onClose` 钩子。当前把 `await agentEventHub.close()` 放在 `onClose` 内形成死锁：`server.close()` 等已 `reply.hijack()` 的 SSE 长连接断开，而 SSE 断开依赖 `agentEventHub.close()` 触发 `sub.onClose() → reply.raw.end()`。已用当前仓库 Fastify 实测确认：有在线 SSE 时 `app.close()` 永久挂起，生产 SIGTERM 滚动发版会被卡至 SIGKILL，`agentWorker.stop()`、`auditEnqueuer.flush()`、`pool.end()` 均无法正常执行。
- **改法**：在 `server/src/app.ts` 注册 `app.addHook('preClose', async () => { await agentEventHub.close().catch(() => undefined) })`（`close()` 已幂等，在 `server.close()` 之前主动结束全部 SSE 响应流与 `subRedis`），并在 `tests/api/agent-admin.api.test.ts` 补一条「SSE 保持在线时直接 `close()` 能在有限时间内优雅退出」的回归用例。

### 高-2：SSE 订阅器断线重连泄漏 Redis 连接并重复扇出 + `openSseStream` 建连竞态永久泄漏并发名额
- **位置**：`server/src/agent/eventBus.ts:179-219`；`server/src/routes/agentAdmin.ts:147-214`
- **问题**：
  1. **`subRedis` 重连泄漏与重复推流（`eventBus.ts:181,185,207`）**：当已有 `subRedis` 因 Redis 瞬断处于 `'reconnecting'` / `'connecting'` / `'close'`（`status !== 'ready'`）时，后续 `subscribe()` 调用 `ensureSubscribed()` 会直接 `new Redis(...)` 并覆盖 `subRedis = client`，**从未断开旧 `subRedis`**。旧客户端继续按 ioredis 默认策略重连并自动重订阅同一频道，导致永久连接句柄泄漏（连 `hub.close()` 也无法释放旧实例）以及恢复后每条跨进程事件被重复扇出 2×/N×。
  2. **`openSseStream` 建连期断连/停机竞态（`routes/agentAdmin.ts:166-214`）**：`req.raw.on('close', cleanup)` 注册在 `await agentEventHub.subscribe(...)` 之后。若客户端在等待 `ensureSubscribed()` 期间断连，`'close'` 事件已错过；随后流程对已销毁流执行 `reply.hijack()` / `writeHead` / `setInterval(pingTimer)`（且 `writeHead` 抛错未捕获调用 `cleanup()`），导致该监听者永久占死 20 个并发名额之一且心跳定时器空转。此外，若 `agentEventHub.close()` 在 `await subscribe()` 期间执行，`onClose()` 会在 `reply.hijack()` 之前调用 `reply.raw.end()`，随后 `if (!sub) throw DataError` 令 Fastify 向已关闭流写 503 报 `ERR_STREAM_WRITE_AFTER_END`。
- **改法**：
  1. `eventBus.ts`：`if (subRedis && subRedis.status !== 'end') return`（复用既有单连接交由 ioredis 自动重连与重订阅）；仅在 `!subRedis || subRedis.status === 'end'` 时创建新连接，替换前先对旧引用 `disconnect()`。
  2. `routes/agentAdmin.ts`：引入 `let hijacked = false`（`cleanup()` 仅在 `hijacked` 为真时调 `reply.raw.end()`，并移除 `req.raw`/`reply.raw` 监听器）；在 `await agentEventHub.subscribe(...)` 前即挂载断连监听，并在 `await` 返回后立即检查 `if (closed || req.raw.destroyed || reply.raw.destroyed) { cleanup(); return }`；用 `try { reply.hijack(); ... } catch { cleanup(); return }` 包裹写头与首帧发送。

---

## 中（建议修或记入 `docs/STATUS.md` 遗留小项）

### 中-1：`GET /api/admin/agent/events?graph=...` 图类型筛选对所有正常事件失效
- **位置**：`server/src/routes/agentAdmin.ts:438-442`；`server/src/agent/auditWorker.ts:326-339, 449-461`
- **问题**：`aegis-reviewer` 的 `GraphRuntime` 仅在 `status === 'unregistered'` 事件上附带 `graph` 字段，所有正常步骤事件（`running`/`done`/`waiting_human` 等）的 `event.graph` 均为 `undefined`。`agentAdmin.ts:440` 写成 `if (graphFilter && event.graph && event.graph !== graphFilter) return false`，导致订阅 `?graph=brief` 时所有 `audit`/`ask` 正常事件全部穿透。
- **改法**：`auditWorker.ts` 的 `processMessage` 已持有 Stream 的 `fields.graph`，在 `drive(runId)` 期间用 `Map<runId, graph>` 记录并在 `handleRuntimeEvent` 转发 `onEvent` 前补齐 `graph: event.graph ?? activeRunGraphs.get(event.runId)`；同时 `agentAdmin.ts:440` 改为 fail-closed：`if (graphFilter && event.graph !== graphFilter) return false`。

### 中-2：`resumeWithDecision` 将 `runtime.resume()` 的 PG/存储异常误映为 400 并透传原始错误消息
- **位置**：`server/src/services/agentAdmin.service.ts:468-476`
- **问题**：`catch (err)` 未区分人工决定业务校验失败与 PG 连接/超时/死锁（`DatabaseError`）等基础设施异常，一律 `throw new DataError(err.message, 'invalid_input')`，既把 5xx 故障掩盖为 400（绕过 Sentry 与 5xx 告警），又将原始 PG 错误文案暴露给客户端。
- **改法**：检测带 5 位 SQLSTATE `code`、`DatabaseError` 或连接错误时直接向上抛出交由 `app.ts` 统一返回脱敏 500；仅对人工决定校验错误映射 400。

### 中-3：`exportRunRecordingJsonl` 两次独立查询缺少快照一致性
- **位置**：`server/src/services/agentAdmin.service.ts:1168-1220`
- **问题**：先独立查 `agent_runs`、再独立查 `agent_steps`。若导出运行中（`running`）记录，两次查询间 worker 新提交的步骤会令导出的 `status` 与 `steps` 错位，导致 `replayAny` 报虚假状态差异。
- **改法**：在单个 `REPEATABLE READ READ ONLY` 事务内（或按同一快照的 `step_count` 截断 `AND seq <= $2`）读取运行头与步骤。

### 中-4：`triggerAsk` 在限流校验前先写入 `agent_sessions`，429 场景产生孤儿会话
- **位置**：`server/src/services/agentAdmin.service.ts:1277-1301`
- **问题**：`INSERT INTO public.agent_sessions`（L1292）在 `await checkTriggerRateLimit('ask')`（L1299）之前执行，触发 429 限流时仍会持续写入无运行关联的孤儿记录。
- **改法**：将 `checkTriggerRateLimit('ask')` 提前到写入 `agent_sessions` 之前。

---

## 低（记入遗留小项）

1. **`resumeRun` 参数边界与日志脱敏对称性**（`server/src/services/agentAdmin.service.ts:850-885`、`server/src/routes/agentAdmin.ts:41-49`、`server/src/app.ts:132-158`）：`brief`/`ask` 走 `POST /runs/:id/resume` 时顶层 `note` 被静默忽略且未拒绝无关字段（如 `audit` 传 `approve`/`notes`、`brief` 传 `mark`）；`notes` map 建议加键数上限（如 `<= 20`）防止循环批量 `UPDATE`；`PINO_REDACT_PATHS` 建议补 `req.body.notes` 与 `*.notes`。
2. **游标筛选签名分隔符与 `getRunSteps` 冗余查询**（`server/src/services/agentAdmin.service.ts:540, 931, 1111-1114`）：`filterSig` 用 `|` 直接拼接含自由文本的 `targetId` 理论上可与后续字段碰撞，建议改为 `JSON.stringify([...])`；`getRunSteps` 复用 `getRunDetail` 多查了 `agent_proposals` 与 `state_json`/`interrupt_json`，可拆轻量查询。
3. **熔断状态同毫秒 `trip`/`reset` 排序边界**（`server/src/services/agentAdmin.service.ts:1488-1509`）：`ORDER BY created_at DESC, id DESC` 依赖随机 UUIDv4 破平局，同毫秒先 `trip` 后 `reset`（尤其冻结时钟测试）有 50% 概率仍判 `tripped`，可在 `resetBreaker` 写入时确保 `created_at` 严格大于最近一条 `trip`（或至少 `+1ms`）。

---

## 已通过红线核对清单

- **鉴权与安全边界**：17 条 `/api/admin/agent/*` 路由全部经 `createAdminGuard`（常量时间比对 `X-GS-Admin-Token` + HMAC 脱敏 IP 滑窗 10/60s → 429），SSE 绝不读 query token 且主动 400 拒绝 `?token` 等查询参数，7 条写接口全部前置 `assertWriteOriginAndHeader`。
- **人工裁决两阶段状态机**：`decideProposal` / `resumeRun` 均先执行 `runtime.resume()` 原子 CAS，败者直接 409 不覆写 `decision_note`，胜者绝不在 `execute` 前修改 `agent_proposals.status` / `decided_by` / `decided_at` / `mark`，自由文本 `note` 与 `agent_steps.raw_json` 物理隔离。
- **键集分页、`draft` 隔离与 `0016` 迁移**：HMAC-SHA256 签名游标保留 PG `created_at::text` 6 位微秒精度并命中 `idx_agent_runs_created_id` / `idx_agent_proposals_pending_queue`；管理端运行与步骤视图彻底剥离未核对 `draft`；`0016_agent_recording_json.sql` 安全幂等，不破坏现有 `state_json`（仍为 `jsonb`）查询与索引，三图录制导出已由真实 `replayAny` 校验自洽。
- **`brief`/`ask`/`copilot` 触发与熔断/健康**：`initialBriefState`/`initialAskState` 错误映射 400、`ask` 严格 `.strict()` 零 UGC 拼接、`copilot` 拦截私域返回 403 `AGENT_PRIVATE_SCOPE`、`off` 返回 503；`resetBreaker` 与 `AuditHost.breakerAndHide` 共用 `AGENT_BREAKER_LOCK_KEY` 咨询锁且窗口下界口径一致；`GET /health` 复用 `readAgentHealthSnapshot` 且零原文/PII；`projectSafeAgentEvent` 白名单投影无绕过。

---

## 复审结论（2026-12-14）

- **结论**：**`APPROVE`**
- **核验结果**：
  - **高-1（已关闭）**：`server/src/app.ts:562-564` 已新增 `preClose` 钩子在 `server.close()` 前关闭 `agentEventHub`，`tests/api/agent-admin.api.test.ts` Test 9.2 实测保持在线 SSE 调用 `close()` 优雅退出无死锁。
  - **高-2（已关闭）**：`server/src/agent/eventBus.ts:182-189` 改为 `subRedis.status !== 'end'` 复用既有单连接并先释放过期句柄；`server/src/routes/agentAdmin.ts:132-241` 已补齐 `hijacked` 守卫、前置断连监听、解绑监听器、`await` 后二次状态复核与 `try/catch` 清理，消除名额泄漏与 `ERR_STREAM_WRITE_AFTER_END` 竞态。
  - **中-1～中-4 与低-1～低-3（全部同步关闭）**：`auditWorker.ts` 补齐 `activeRunGraphs` + `/events?graph=` fail-closed（Test 9.1 已验证）；`resumeWithDecision` 按 `isStorageOrInfraError` 与校验消息白名单隔离 DB 异常；`exportRunRecordingJsonl` 走 `REPEATABLE READ READ ONLY` 快照事务 + `seq <= step_count`；`triggerAsk` 先限流后插 `agent_sessions`；`resumeRun` 严格拒无关字段与 `notes` 键数上限、`PINO_REDACT_PATHS` 补 `req.body.notes`/`*.notes`、`filterSig` 改 `JSON.stringify`、`getRunSteps` 独立轻量查询、`resetBreaker` 保证 `created_at > latestTrip`。
  - **无新增风险或红线回归**，可以进入全量门禁与阶段收口。
