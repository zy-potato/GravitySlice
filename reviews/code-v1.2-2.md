# V1.2-2 独立对抗审查报告（`reviews/code-v1.2-2.md`）

> 审查日期：2026-11-27  
> 审查范围：`docs/data/v1.2-2-signals.md` 契约、`0002_signals_meet.sql`、Redis `ORIGIN_SLIDING_WINDOW_LUA`、`server/src/app.ts`、`routes/{helpers,signals,meet,safety,auth}.ts`、`services/{account,signal.shared,signal,meet,safety}.service.ts`、`src/data/http/*`、`src/data/constants.ts`、`src/data/store.ts`（增量）、`src/app/{dataMode,storage}.ts`、`src/app/shell/{identity,AppRoot}.*`、`tests/api/signals.api.test.ts`。

## 审查结论：**需修改**（3 项阻塞问题需 1 轮收口；其余 3 中 4 低记入遗留）

已核验通过的关键基线：
- **空间与隐私红线**：`emitSignal` 200m 吸附落库 + `ST_SetSRID(ST_MakePoint(lngGrid, latGrid), 4326)::geography` 顺序正确；`getNearbySignals` 100m 吸附 + `ST_DWithin` 走部分 GiST 索引；`ViewsContainNoCoordinates` 覆盖新增字段 `extended` / `isGroup` / `members` / `memberCount`；单方 `buddy_wishes` 绝不在对方视图或 `wishBuddy` 返回中泄露。
- **Redis 防三角定位**：`BUILTIN_ORIGIN_CELLS` 启动时由 `PLACES` 服务端自算（无客户端绕过位），`cellHash`/`ipHash` 全为 `HMAC-SHA256` 16 hex 盲化值，`ORIGIN_SLIDING_WINDOW_LUA` 原子检查 `vNext <= 8` 且 `ipNext <= 40` 后才写入两键。
- **基础并发与路由鉴权**：`emitSignal` `users FOR UPDATE` + `idx_signals_active_user_slice` 防 3 条/同切片并发；`accept`/`decline`/`extendSignal`/`collapseSignal`/`leaveMeetRoom` 均走 `signals FOR UPDATE`；24 条信号/房间/安全路由均具备 `requireWriteSession`/`requireReadSession` 与 UUID 校验（无 `22P02`）；M-2（`GET /api/account/me` 跨 `visitorId` 仍下发 `X-GS-CSRF-Token`）与 M-3（`redis.del(...) === 1` 原子消费一次性票据）收口成立。

---

## 高（阻塞，必须返工）

### H-1：`block` 后再 `unblock` 破坏防超员不变式并导致被解封成员状态卡死
- **位置**：`server/src/services/safety.service.ts:277-289`（`block`）、`server/src/services/signal.service.ts:865-875`（`accept`）
- **问题**：
  1. `block` 仅把对方在 `meet_room_members` 置为 `removed_by_block`，而保留 `signal_responses.status = 'accepted'`。`countAcceptedActive` 因排除 `blocks` 使 `remaining` 增加 1，发起人可继续 `accept` 替补成员 P2 占满名额（如 `need = 1`）。
  2. 随后若调用 `unblock` 删除 `blocks` 行，`r1` 与 `r2` 同时处于 `status = 'accepted'` 且均不被 `blocks` 排除，导致 `countAcceptedActive` 立即超过 `signal.need`（超员）。
  3. 更严重的是，`accept` 在 `alreadyAccepted`（`response.status === 'accepted'`）分支直接跳过 `acceptedCount >= signal.need` 校验（`signal.service.ts:866`），再次对 `r1` 调用 `accept` 会将已满员信号的 `removed_by_block` 成员重新激活入房（`need = 1` 出现 2 名活跃成员）。即使不重调 `accept`，`unblock` 后 P1 呈现 `myResponse === 'accepted'`（`withdrawResponse` 报 409）但 `meet_room_members.status === 'removed_by_block'`（`getMeetRoom`/`leaveMeetRoom` 报 404），永久卡死。
- **改法**：
  1. 在 `safety.service.ts` `block` 更新 `meet_room_members` 为 `removed_by_block` 时，同步将该信号上对应被移出成员的 `signal_responses` 更新为 `left`：
     ```sql
     UPDATE signal_responses
     SET status = 'left', updated_at = $3::timestamptz
     WHERE signal_id = $1 AND responder_id = $2 AND status = 'accepted'
     ```
  2. 在 `signal.service.ts` `accept`（`865-875` 行）补强防御：若成员并非已在房 `active`（即需要新占座或重激活），无论 `response.status` 为何都先校验 `acceptedCount < signal.need`。

### H-2：`block` / `removeBuddy` / `wishBuddy` 锁序倒置死锁（`40P01`），且并发互点 `wishBuddy` 丢失搭子配对
- **位置**：`server/src/services/safety.service.ts:252-289`（`block`）、`355-403`（`wishBuddy`）、`455-467`（`removeBuddy`）
- **问题**：
  1. **违反 §3.1 锁序与多路死锁**：`block` 先删 `buddy_wishes` 再删 `buddies`，最后才 `signals FOR UPDATE`；`removeBuddy` 先 `SELECT ... FROM buddies ... FOR UPDATE` 再删 `buddy_wishes`；`wishBuddy` 先写 `buddy_wishes` 再写 `buddies`。并发执行 `block(A, B)` 与 `removeBuddy(B, A)`，或 `removeBuddy(A, B)` 与 `wishBuddy(B, room)`，必然发生两事务互等（PostgreSQL `40P01` 死锁）；并发互相 `block(A, B)` 与 `block(B, A)` 时单条 `DELETE ... WHERE (...) OR (...)` 亦可能按不同扫描顺序锁住两条 `buddy_wishes` 互锁。
  2. **并发互点丢失搭子**：`wishBuddy` 在 PostgreSQL 默认 `READ COMMITTED` 下无锁各自插入 `(A, B)` / `(B, A)` 到 `buddy_wishes` 后再 `SELECT` 对方意愿——若两事务在任一方 `COMMIT` 前执行到 `SELECT peerWish`（`389-392` 行），双方均看不到对方未提交行，最终双双返回 `{ wished: true, isBuddy: false }` 且 `buddies` 表无记录。
- **改法**：
  1. 严格遵循 `docs/data/v1.2-2-signals.md` §3.1 锁序（`users FOR UPDATE -> signals FOR UPDATE -> ... -> buddies/buddy_wishes`）：
     - `block` 先锁双方 `users WHERE id IN ($1, $2) ORDER BY id ASC FOR UPDATE`（或在确定双方后按固定序锁 `users`），再按 `signals ORDER BY id ASC FOR UPDATE` 更新 `meet_room_members`/`signal_responses`，最后再删 `buddy_wishes` 与 `buddies`；
     - `removeBuddy` 与 `wishBuddy` 确定目标 `peerId` 后，在事务中先 `SELECT id FROM users WHERE id IN ($1, $2) ORDER BY id ASC FOR UPDATE` 串行化该对用户，并统一操作顺序（`wishBuddy` 中 `users FOR UPDATE` 后重查 `blocks` 与 `meet_room_members`）。

### H-3：`logoutCurrentIdentity` 在 `/api/auth/logout` 异常时跳过 `storage.clearIdentity()` 且泄漏未捕获异常（L-1 收口不彻底）
- **位置**：`src/app/shell/identity.ts:315-334`、`src/app/shell/AppRoot.tsx:339-350`、`src/data/http/auth.ts:73-79`
- **问题**：`auth.ts` 的 `logout()` 仅有 `try ... finally { clearCsrf() }`，遇到网络中断、5xx 或 401/403 时会直接 reject。当该错误在 1500ms 超时前抛出时，`identity.ts:320-323` 的 `await Promise.race([logoutApiSession(), ...])` 直接抛错中断，导致 `328` 行的 `storage.clearIdentity()` **被跳过**；同时 `AppRoot.tsx:340` 仅调用 `void logoutCurrentIdentity().finally(...)` 而未 `.catch`，一方面产生未捕获 Promise Rejection，另一方面页面已切回欢迎页但 `localStorage` 仍残留旧 `gs.visitorId` / `gs.registeredHint`，刷新或重进会恢复旧账号或误触发注销提示。
- **改法**：在 `identity.ts:317-329` 中给 `logoutApiSession()` 挂载 `.catch(() => undefined)`，并用 `try { ... } finally { storage.clearIdentity() }` 兜底确保本地身份与 `gs.registeredHint` 必定清理、函数恒 resolve。

---

## 中（建议顺带收口或记入遗留）

### M-1：`pino` `redact.paths` 漏掉 `req.remoteAddress`，开启请求日志会输出明文客户端 IP
- **位置**：`server/src/app.ts:57-101`
- **问题**：`app.ts` 启用了 `trustProxy: true` 与 Fastify `logger`，但 `redact.paths` 未包含 `req.remoteAddress` / `*.remoteAddress` / `req.ip` / `*.ip`。Fastify 默认 `req` 序列化器会在请求日志中输出 `req.remoteAddress`（即真实/代理还原后的客户端明文 IP），与 `docs/data/v1.2-2-signals.md` §1.3「任何日志与响应禁止打印原始经纬度与未脱敏 IP」不符。
- **改法**：在 `server/src/app.ts:65-97` 的 `redact.paths` 补充 `'req.remoteAddress'`、`'*.remoteAddress'`、`'req.ip'`、`'*.ip'`。

### M-2：S1 多人房其余成员均已退出或被拉黑时，`MeetRoomView.peer` 兜底退回已拉黑/已退出成员
- **位置**：`server/src/services/meet.service.ts:226-231`
- **问题**：`toViewFromContext` 在发起人视角（`ctx.meMember.role === 'initiator'`）写为 `ctx.visiblePeers[ctx.visiblePeers.length - 1] ?? ctx.allMembers.find((m) => m.user_id !== viewerId)`。当多人房唯一或全部回应者被发起人拉黑（`removed_by_block`）或主动退出后，`visiblePeers` 为空，兜底表达式仍会选中被拉黑成员作为 `peer` 并用其 ID 查 `buddy_wishes`/`buddies`，违背 S1 拉黑后从房间不可见语义。
- **改法**：`230` 行兜底过滤掉 `m.status === 'removed_by_block'` 及 `blockedIds.has(m.user_id)`（若仍无可用成员则落回中性占位对象，避免暴露被拉黑用户）。

### M-3：`gs.registeredHint` 在登录态过期或清 Cookie 时误判为「账号已注销」（L-2 契约边界）
- **位置**：`src/app/shell/identity.ts:207-214`、`server/src/routes/auth.ts:272-280`
- **问题**：`api` 模式下仅靠 `gs.registeredHint === id` 且 `getAccount` 返回 `null` 即抛出 `DeletedAccountError`。若用户长期未访问导致 `gs_session` 过期或用户清除了 Cookie 但保留 `localStorage`，`GET /api/account/me?visitorId=<id>` 返回 `200 null` 也会触发「该账号已完成注销」提示并清掉本机提示。
- **改法**：当前已符合 `docs/data/v1.2-2-signals.md` §7.5 契约；建议记入遗留，后续由 `/api/account/me` 或轻量存在性端点区分「会话已失效（`401` 切回重登）」与「账号已注销（`deleted`）」。

---

## 低（记入遗留）

### L-1：`respond` 持锁调用 Redis 及 `withdrawResponse` 状态判断细微差异
- **位置**：`server/src/services/signal.service.ts:677-715, 738-763`
- **问题**：`respond` 在 `withTransaction` 内取得 `signals FOR UPDATE` 锁后才调用 `consumeRateBucket`（Redis 抖动会放大 PG 行锁持有时间）；另 `withdrawResponse` 未校验 `signal.status === 'active'`（当前与 `src/data/store.ts:3834-3844` 一致，但与契约 `docs/data/v1.2-2-signals.md:151` 描述略异）。
- **改法**：视需要可确认后置/前置频控顺序，并在契约与 `store.ts` 同步对齐已结束信号的撤回边界。

### L-2：1v1 房间先后退出又重连时 `getMeetRoom` 可能命中旧已退出房间
- **位置**：`server/src/services/meet.service.ts:336-364`
- **问题**：`getMeetRoom` 仅过滤调用方自身的 `m.status = 'active'` 并按 `r.created_at DESC LIMIT 1` 取房。若 `need = 1` 场景 P1 退出（`room1`）→ P2 加入并退出（`room2`）→ P1 重新回应并被同意（复用 `room1`），发起人调用 `getMeetRoom` 会因 `room2.created_at > room1.created_at` 取到已无对端成员的 `room2`。
- **改法**：`getMeetRoom` 对 `r.is_group = false` 增加对端成员 `status = 'active'` 约束。

### L-3：`HttpApi` 内存闭包 `csrfToken` 优先于实时 Cookie
- **位置**：`src/data/http/client.ts:110`
- **问题**：`const effectiveCsrf = csrfToken ?? options.getCsrfToken?.() ?? null` 使内存中旧的 `csrfToken` 优先于 `document.cookie` 中的 `gs_csrf`，同浏览器多标签页切换登录新账号后，未刷新的旧标签发送写请求可能短暂携带旧 CSRF Token 触发 403。
- **改法**：当提供了 `options.getCsrfToken` 且返回非空值时优先取最新 Cookie 值（`options.getCsrfToken?.() ?? csrfToken`）。

### L-4：`api` 模式首包体积余量不足 0.5KB
- **位置**：`src/data/http/stubs.ts`、`src/data/http/signals.ts`
- **问题**：实测 `VITE_DATA_MODE=api` 首包为 `153,123 bytes / 149.53KB` gzip，距 `150KB` 红线仅余 ~`480B`，`V1.2-3` 接入帖子/评论/私信 HttpApi 后大概率触线。
- **改法**：`V1.2-3` 扩域前对非首屏页面或域模块做动态 `import()` 拆包，并精简 `stubs.ts` 占位返回对象。


---

## 复审结论（2026-11-27）：**通过**

已按修复 diff 与回归用例逐项核验：
1. **H-1 已收口**：`safety.service.ts:285-290` 在 `block` 将成员置 `removed_by_block` 时同步将 `signal_responses`（`accepted`）置 `'left'`；`signal.service.ts:865-886` 在 `accept` 同步校验 `meet_room_members` 是否已在房 `'active'`，未在房则强制复核 `acceptedCount < signal.need`，且三方均已先锁 `signals FOR UPDATE`，`unblock` 后不再超员或重激活原成员。
2. **H-2 已收口**：`safety.service.ts:204-212, 362-380, 480-483` 使 `block` / `wishBuddy` / `removeBuddy` 统一在事务开头按 `orderedBuddyPair` 升序锁双方 `users FOR UPDATE`，`block` 随后按 `signals ORDER BY s.id ASC FOR UPDATE` 移出房间并释放名额，最后再删 `buddy_wishes` / `buddies`；`wishBuddy` 锁后重查 `blocks` 与 `meet_room_members`，彻底消除 `40P01` 锁序死锁与 `READ COMMITTED` 并发互点丢搭子问题。
3. **H-3 已收口**：`src/app/shell/identity.ts:315-337`（含 `try ... finally { storage.clearIdentity() }` 与 `logoutApiSession().catch(() => undefined)`）确保 `/api/auth/logout` 异常时仍清理 `gs.*` 与 `gs.registeredHint` 且恒 resolve。
4. **M-1 / M-2 / L-2 / L-3 已顺带收口**：`server/src/app.ts:70-73` 已补全 `req.remoteAddress`/`req.ip`/`*.remoteAddress`/`*.ip` 脱敏；`server/src/services/meet.service.ts:229-243, 347-351` 分别消除多人房兜底回显已拉黑成员及 1v1 `getMeetRoom` 命中已退出旧房风险；`src/data/http/client.ts:110` 优先读取 `getCsrfToken()` 最新 Cookie。
5. **回归覆盖**：`tests/api/signals.api.test.ts:634-694`（用例 9 实测 H-1 与 H-2 并发）及 `tests/unit/identity.test.ts:379-424`（H-3 抛错必清 `gs.*`）均精准覆盖对应路径且无新引入问题。

> 剩余记入 `docs/STATUS.md`「遗留小项」：**M-3**（`gs.registeredHint` 过期/清 Cookie 区分度）、**L-1**（`respond` 持锁调 Redis 与 `withdrawResponse` 边界）、**L-4**（`api` 首包余量预警）。
