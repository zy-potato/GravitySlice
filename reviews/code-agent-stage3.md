# 代码审查报告：V-AgentReviewer Stage 3（/admin/ Agent 工作台）

> 审查范围：`src/admin/agentLib.ts`、`src/admin/agentClient.ts`、`src/admin/pages/AgentWorkbenchPage.tsx`、`src/admin/components/agent/{AgentProposalsTab,AgentOpsToolsTab,AgentRunsTab,AgentBreakerEventsTab}.tsx`、`src/admin/AdminApp.tsx`（L1-40, L250-308）、`tests/unit/agent-admin-ui.test.ts`、`tests/e2e/api/{agent-admin.spec.ts,agent-e2e-server.ts}`。

## 已核验通过的红线

- **Header-only 鉴权与零 query token**：全部 HTTP / `fetch` ReadableStream SSE / JSONL 录制下载均仅经 `X-GS-Admin-Token` 头发送，强制 `credentials: 'omit'`、`cache: 'no-store'`、`referrerPolicy: 'no-referrer'`；URL 构造与 E2E 请求监听确认零 query token。
- **零未核对 `draft` 渲染**：运行详情与简报/问答结果均只读 `extractVerifiedRunOutput`（`brief`/`answer`），步骤轨迹经 `stripDraftFields` 递归剥离 `draft`；`ask` 面板明示禁止粘贴 UGC 正文。
- **主站 0B 增量与录制 Blob 回收**：`git diff --stat` 确认零主站改动，`AgentWorkbenchPage` 经 `React.lazy` + `Suspense` 懒加载；JSONL 下载在 `finally` 中 `URL.revokeObjectURL`。

---

## 阻塞问题（高：3 项）

### [高-1] 提案详情加载缺少竞态守卫，快速切换行可能导致对错误提案提交人工裁决
- **位置**：`src/admin/components/agent/AgentProposalsTab.tsx:161-180, 182-197, 199-210, 222-270`
- **问题**：
  1. `loadDetail(id)` 缺少请求序号（`detailSeqRef`）或取消校验。管理员先点提案 A（慢响应）再点提案 B（快响应），A 的响应晚到会覆盖 `detail` 并清空 `note`/`mark`，此时列表高亮仍是 B，点击确认裁决时 `executeDecision()` 会按 `detail.id` 对 **A** 提交真实审核动作；关闭面板（`closeDetail`）后在途请求也会回写 `detail`。
  2. 一旦 `refreshToken > 0`（收到任意 SSE 事件后），每次点击行都会同时触发 `openDetail -> loadDetail(id)` 与 `L182-197` 的 `useEffect`，造成重复请求与竞态。
- **修复**：引入 `detailSeqRef`（在 `loadDetail` 与 `closeDetail` 均自增），仅当 `seq === detailSeqRef.current` 时回写状态；`PendingAction` 增加 `proposalId: detail.id` 并在 `executeDecision` 提交前核对 `detail.id === pendingAction.proposalId`；`L182-197` 仅响应 `refreshToken` 变化（用 ref 记录上次值），避免打开详情时双发请求。

### [高-2] 提案与运行列表切换筛选时未重置 `nextCursor`，在途期间点击「加载更多」会混用旧游标并取消重置请求
- **位置**：
  - `src/admin/components/agent/AgentProposalsTab.tsx:133-159, 293, 310, 324`
  - `src/admin/components/agent/AgentRunsTab.tsx:128-156, 220, 237, 251, 266, 277`
- **问题**：用户切换筛选条件后，旧筛选的 `nextCursor` 与 `items` 仍保留在状态中且 `loading` 未置 `true`。在新筛选首页请求返回前点击「加载更多」，`loadList({ cursor: nextCursor, append: true })` 会把旧筛选的 HMAC `nextCursor` 与新筛选条件混发，并递增 `reqSeqRef.current` 丢弃首页重置请求，导致游标 400 失败或把新结果错误拼接到旧列表尾部。
- **修复**：在筛选变更回调中（或在专属筛选变更逻辑中）立即 `setNextCursor(null)` 并置 `setLoading(true)`，使「加载更多」按钮立即隐藏/禁用；将 `refreshToken` 后台刷新与用户切换筛选解耦。

### [高-3] SSE 客户端 `openHeaderSse` 存在 `reader` 未释放、关闭后仍派发事件及 403 `AGENT_PRIVATE_SCOPE` 误锁屏风险
- **位置**：`src/admin/agentClient.ts:180-201, 261-336, 404-407`
- **问题**：
  1. `openHeaderSse` 的 `close()` 仅调用 `activeController?.abort()`，未取消 `reader`（且循环退出未在 `finally` 中 `reader.releaseLock()`）；此外在 `await fetchImpl`、`await res.json()`、`await reader.read()` 之后以及 `for (const frame of parsed.frames)` 内均缺少 `if (closed)` 校验——若某 chunk 含多帧且首帧回调调用了 `close()`，后续帧仍会继续派发；`close()` 同步调用 `handlers.onStateChange?.('closed')` 在卸载清理期还会触发无意义的 `setState`。
  2. `requestJson`（L199）仅用 `!rawReason.includes('AGENT_PRIVATE_SCOPE')` 区分权限域错误与口令失效，若后端把 `AGENT_PRIVATE_SCOPE` 放在 `error.code` 而 `reason` 为中文文案，仍会误调 `onUnauthorized()` 强制锁屏；`openHeaderSse`（L271）与 `fetchRunRecording`（L405）则完全未过滤 `AGENT_PRIVATE_SCOPE`。
- **修复**：保存 `activeReader`，在 `close()` 中 `void activeReader?.cancel().catch(() => undefined)`、读取块 `finally` 释放锁；在所有 `await` 后与帧遍历内加 `if (closed) return / break`；`close()` 时不回调 `onStateChange`（或增加 `emitClose` 选项）；三处 403 统一抽 helper 校验 `code !== 'AGENT_PRIVATE_SCOPE' && !rawReason.includes('AGENT_PRIVATE_SCOPE')`。

---

## 中等问题（中：3 项）

### [中-1] 前端脱敏调用链未透传会话 `secretToken`，`source` 字段漏脱敏
- **位置**：`src/admin/agentLib.ts:390-409`、`src/admin/agentClient.ts:306`、`src/admin/components/agent/AgentProposalsTab.tsx:362, 469, 530, 533, 544, 547, 740`、`src/admin/components/agent/AgentOpsToolsTab.tsx:244`、`src/admin/components/agent/AgentRunsTab.tsx:462, 468-469, 516`
- **问题**：`stripDraftFields`、`extractVerifiedRunOutput`、`extractProposalDisplay` 均设计了 `secretToken?: string` 防御参数，但所有组件与 `parseSafeSseEvent` 均未传入 `readSessionAdminToken()` / `token`；`AgentProposalsTab.tsx:530, 544` 直接渲染 `brief.source`/`answer.source` 未脱敏。
- **修复**：为 `parseSafeSseEvent` 增补可选 `secretToken` 并在 `agentClient.ts:306` 传 `token`；各工作台组件读取 `readSessionAdminToken()` 透传至全部脱敏函数，并对 `source` 走脱敏。

### [中-2] `AgentOpsToolsTab` 切换追踪任务会误关新运行 SSE，且单运行流断连后无降级恢复
- **位置**：`src/admin/components/agent/AgentOpsToolsTab.tsx:123-188`、`src/admin/agentClient.ts:437-444`
- **问题**：`refreshDetail`（L143-148）在终态直接调用 `streamRef.current?.close()` 且未核对当前流是否仍属于该 `runId`，快速切换任务时旧请求返回会关掉新任务的 SSE；同时 `subscribeRunStream` 配置 `autoReconnect: false`，而组件未监听 `onStateChange`，网络抖动断流后会永久停留在「执行中…」。
- **修复**：在 `trackRun` 内按局部 handle/runId 匹配后再关闭对应流并去重触发 `onMutated`；接入 `onStateChange` 并在断流/出错时触发一次 `refreshDetail` 或展示手动刷新按钮。

### [中-3] E2E 夹具子进程回收存在孤儿进程与启动超时未清理风险
- **位置**：`tests/e2e/api/agent-admin.spec.ts:42-78, 96-107`
- **问题**：`spawn('pnpm', ...)` 会产生 `pnpm -> tsx -> node` 多级进程，`afterAll` 仅向 `pnpm` 发 `SIGTERM` 且 4s 超时后无 `SIGKILL` 兜底；启动 30s 超时（L51-53）也未终止 `child`。
- **修复**：`spawn` 启用 `detached: true`，超时与 `afterAll` 统一通过 `process.kill(-child.pid, 'SIGTERM')`（超时升级 `SIGKILL`）回收整棵进程树。

---

## 低级问题（低：3 项）

1. **`AgentRunsTab` 详情错误态残留与死状态**（`src/admin/components/agent/AgentRunsTab.tsx:86, 158-178, 205-206, 399-402`）：`detailLoading` 从未置 `true`；加载运行 A 失败后切换运行 B 时未清空 `detailError`，会短暂继续展示 A 的错误且缺少重试按钮。建议切换 `selectedRunId` 时先清空 `detailError` 并补重试按钮。
2. **`parseDownloadFilename` 未剥离前导点**（`src/admin/agentLib.ts:602-610`）：`filename=".."` 或 `"."` 会原样返回，`../evil.jsonl` 变为 `.._evil.jsonl`。建议追加 `.replace(/^\.+/, '')` 后再判空回退 `fallback`。
3. **体验与边界小项**：
   - `AgentProposalsTab.tsx:159` / `AgentRunsTab.tsx:156`：SSE 触发 `refreshToken` 刷新时覆盖已加载的第 2+ 页列表。
   - `AgentOpsToolsTab.tsx:306-309, 528`：`briefDays` 清空立即回填 `0`；步骤事件渲染英文 `ev.status` 而非 `AGENT_EVENT_STATUS_LABELS[ev.status]`。
   - `AgentBreakerEventsTab.tsx:337, 356`：`sseError || sseState` 可能露出英文连接态枚举；头插列表用 `idx` 拼 `key` 引起全量重排。
   - `tests/e2e/api/agent-e2e-server.ts:321`：`ALTER ROLE gs_agent_ro` 影响整个 PG 实例角色口令，若本地开发态共享该角色需注意。

---

## 审查结论

**VERDICT: CHANGES_REQUESTED**（高 3 / 中 3 / 低 3；修复 3 项阻塞问题并补齐对应单测后可放行）

---

## 复审结论（2026-12-14 二轮复核）

已逐项复核修复代码与新增单测，全部阻塞与中/低修复确认到位，未引入新回归：
- **[高-1] 已解决**：`AgentProposalsTab.tsx` 已补充 `detailSeqRef`（覆盖 `loadDetail`、`closeDetail` 与 `refreshToken` 刷新）、`PendingAction.proposalId` 提交前校验与 `lastRefreshTokenRef` 防双发请求。
- **[高-2] 已解决**：`AgentProposalsTab.tsx` 与 `AgentRunsTab.tsx` 筛选变更处理器均立即清空 `nextCursor` 并置 `loading = true`，加载中隐藏/禁用「加载更多」。
- **[高-3] 已解决**：`agentClient.ts` 的 `openHeaderSse` 已妥善保存并在 `close()` 中 cancel `activeReader`、`finally` 中 `releaseLock()`，所有 `await` 后与帧循环内均补齐 `if (closed)` 守卫；三处 403 统一走 `isPrivateScopeForbidden`（同时匹配 `error.code` 与 `reason`）。
- **[中-1~3 / 低-1~2] 已解决**：`secretToken` 已贯通 `parseSafeSseEvent` 与全部工作台展示/脱敏调用（含 `brief/answer.source` 与 `decidedBy`）；`AgentOpsToolsTab` 已加 `activeRunIdRef` + `localHandle` 匹配及断流补拉详情；`agent-admin.spec.ts` 已改用 `detached: true` + `killProcessTree`（`-pid` `SIGTERM`→`SIGKILL`）；`AgentRunsTab` 详情错态按 `runId` 隔离并补重试按钮；`parseDownloadFilename` 已剥离前导点并补齐 8 项单测验证。

**FINAL VERDICT: APPROVE**
