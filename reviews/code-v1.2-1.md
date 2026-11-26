# 代码审查 V1.2-1 R1：独立后端基座、账号会话与 `HttpApi` 适配

- 审查范围：工作区全部未提交改动与新增文件（`server/**`、`src/data/**`、`src/demo/index.api.ts`、`src/lib/password.ts`、`src/app/**`、`tests/api/**`、`docker-compose.yml`、`vite.config.ts` 等），对照 `docs/DATA.md §32, §39, §40.4, §41`、`CLAUDE.md` 红线与 `reports/test-v1.2-1.md`。
- 审查员：`code-reviewer`（2026-11-27）｜自跑门禁：`pnpm typecheck` 0 错、`pnpm lint` 0 错、`pnpm test` 67 文件 2268 过 / 28 跳、`pnpm test:api` 2 文件 12 过（真实 PG + Redis + Mailpit）、`VITE_DATA_MODE=api` 实测首包 **148.78KB** gzip（152,348 bytes < 150KB，禁用标记 0 命中）。

## 结论：需修改（高 1 / 中 3 / 低 3）

## 高（阻塞）

### H-1 已有游客归属校验缺失：凭公开 `visitorId` 可接管游客会话或盗并/删除任意游客账号
- **位置**：`server/src/routes/auth.ts:203-226, 305-317, 436-446`；`server/src/services/account.service.ts:532-561, 621-637, 947-993`
- **问题**：`user.id` 会作为 `VisitorPublic.id`（含 `GET /api/visitors/:id` 及后续信号/帖子/房间视图）公开传播，不是秘密（`site` 模式为此用 `X-Visitor-Key`，`http.ts` 未传密钥）。当前存在两处越权：
  1. `POST /api/visitors/ensure` 仅在 `:215` 拦截了 `result.isRegistered && session?.userId !== result.visitor.id`，对已存在游客（`isRegistered === false`）完全不查会话归属：任意未登录调用方只要提交已知游客 `id`，即可在 `:224` 获颁该游客的有效 `gs_session` Cookie 与 `X-GS-CSRF-Token`；且 `ensureVisitor`（`:624-634`）在校验前已改写 `age_confirmed_at`。
  2. `POST /api/auth/login-code` 与 `POST /api/auth/password/complete` 直接采信请求体 `guestVisitorId` 而不核对 `session?.userId === guestVisitorId` 与 CSRF。攻击者登录或注册自己账号时传入他人游客 `id`，即可经 `mergeGuestTx` 盗并资料并 `DELETE FROM users` 删掉该游客，或在新注册分支将该游客行原地升级并吊销其原会话。
- **改法**：
  1. `ensureVisitor` 接收 `authenticatedVisitorId: string | null`：一旦 `input.id` 在 `users` 中已存在（不论是否已注册），必须在任何 `UPDATE`（含 `age_confirmed_at`）或返回前校验 `authenticatedVisitorId === existing.user.id`（携带 cookie 会话时同步过 `assertCsrfToken`），否则直接抛 `401 unauthorized`（`身份校验失败，请重新进入`）。
  2. `POST /api/auth/login-code` 与 `POST /api/auth/password/complete` 若传入非空 `body.guestVisitorId`，必须要求 `session?.userId === body.guestVisitorId` 且通过 `assertCsrfToken(req, session)`，否则返回 `401 unauthorized`（经核对前端与 `tests/api/` 均在持有游客当前会话时传 `guestVisitorId`）。

## 中

- **M-1 `trustProxy: true` 允许伪造 `X-Forwarded-For` 绕过 IP 喷洒锁**（`server/src/app.ts:52`、`server/src/security/session.ts:103-108`）：Fastify 无条件信任任意来源转发头，直连 `:8787` 或经追加头部的代理时，攻击者每请求换一个 `X-Forwarded-For` 即可彻底绕过 `startPasswordLogin` 的 15m/20 次按 IP 喷洒锁（`code-v1.1-6b` M-1），亦可伪造 `X-Forwarded-Proto: https`。**改法**：在 `ServerConfig` 增加 `GS_TRUST_PROXY` 配置，默认 `'loopback, linklocal, uniquelocal'`（或生产显式收窄为反代 CIDR；本地 `127.0.0.1` 测试仍生效）。
- **M-2 浏览器未回读 `gs_csrf` Cookie 兜底，异常/多标签切换后易卡 `403`**（`src/data/http.ts:132-159`、`src/app/dataMode.ts:93-98`、`server/src/routes/auth.ts:267-269`）：`createHttpApi` 的 `csrfToken` 仅存在模块内存，未按 `DATA §41.3` 读取非 HttpOnly 的 `gs_csrf`。① 若本机 `gs.profile` 丢失但留有 `gs.visitorId` 与 `gs_session`，首屏「进入」调 `ensureVisitor({ id })` 命中 `auth.ts:210` 的 CSRF 校验时会因内存 `csrfToken === null` 报 `403`（不触发 `AppRoot` 清身份重试）而卡死；② 多标签切号后旧标签内存 token 过期且 `auth.ts:267` 返回 `null` 时未同步新 `X-GS-CSRF-Token`。**改法**：`HttpApiOptions` 新增可选 `getCsrfToken?: () => string | null`，由 `dataMode.ts` 注入读 `gs_csrf` Cookie 的函数（保持 `src/data/` 零 DOM）；并在 `auth.ts:267` 有 `session` 时也下发 `X-GS-CSRF-Token`。
- **M-3 换绑/密码登录单次票据存在并发重放窗口**（`server/src/services/account.service.ts:1205-1273, 1616-1640`）：`rebindIdentity` 与 `completePasswordLogin` 均在 DB 提交后才删票据，并发提交可二次使用同一「单次」票据。**改法**：`completePasswordLogin` 在 `verifyAndConsumeOtp` 成功后立即 `const n = await redis.del(pwTicketKey(ticketHash))`（`n !== 1` 抛 `PASSWORD_LOGIN_EXPIRED`）；`rebindIdentity` 在 `UPDATE user_auth_identities` 条件加 `AND identifier_hash = $oldHash RETURNING id` 并在事务提交前原子删除 `rebindTicketKey`。

## 低

- **L-1 退出登录异步吊销会话存在 Cookie 竞态**（`src/app/shell/identity.ts:305-314`）：`void logoutApiSession()` 未等待完成即切回首屏，立即点「进入」可能被迟到的 `clearCookie` 清掉新游客 `gs_session`。**改法**：`logoutAccount` 等待 `logoutApiSession()`（附短超时兜底）后再切首屏。
- **L-2 `api` 模式 7 天注销期满回访不触发 `DeletedAccountError`**（`src/app/shell/identity.ts:194-210`）：`api` 模式不写 `gs.accounts`，`storage.getAccounts()` 恒空，到期被后端彻底删除后 `restoreVisitor` 会落入 `ensureVisitor({ id })` 按原 ID 重建游客。**改法**：本地记录轻量布尔/ID 提示标记（不含凭证），区分普通游客与已注销账号回访。
- **L-3 高并发 Argon2id 内存防护与冗余分支**（`server/src/security/password.ts:26-45`、`server/src/routes/auth.ts:310-314`）：① 每次 Argon2id 占 19 MiB，2C2G 容器后续上线（`V1.2-7`/`V1.3-1`）宜限制 `verifyPasswordWithUpgrade` 最大并发度防 OOM；② `auth.ts:310-314` `if / else if` 分支执行相同 `revokeSession`，可合并为 `if (session)`。

## 复审结论（2026-11-27）

结论：**通过（可合并）**

- **H-1（已关闭）**：
  1. `server/src/routes/auth.ts`（`:224-231`）与 `server/src/services/account.service.ts`（`:615-678`）：`ensureVisitor` 已接收 `authenticatedVisitorId`（来自 `session?.userId ?? null`，且 `body.id === session.userId` 时先过 `assertCsrfToken`），对 `users` 中已存在的 `input.id`（含游客与并发 `ON CONFLICT` 竞态分支）先强校验 `authenticatedVisitorId === existing.user.id`，在任何 `UPDATE age_confirmed_at` 前拒收 `401 unauthorized`。
  2. `server/src/routes/auth.ts`（`:192-204, :322, :451`）：`POST /api/auth/login-code` 与 `POST /api/auth/password/complete` 已统一通过 `verifyGuestClaimIfPresent` 校验非空 `guestVisitorId` 必须匹配当前有效会话 `session.userId` 且通过 `assertCsrfToken`（否则 `401` / `403`），并同步合并了 `revokeSession` 分支。
  3. 回归验证：复核 `tests/api/account.api.test.ts:711-814` 与 `tests/api/password.api.test.ts:424-517`，实跑 `pnpm typecheck && pnpm lint && pnpm test:api` 全部通过（2 文件 **14/14 过**，含上述 H-1 回归用例）。
- 注：M-1~M-3 与 L-1~L-3（其中 L-3 冗余分支已顺手合并）为非阻塞遗留小项，按规程记入 `docs/STATUS.md`，不阻塞本次合并。
