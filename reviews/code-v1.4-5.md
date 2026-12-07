# V1.4-5 取消游客访问（F2）对抗代码审查报告

- **审查对象**：里程碑 `V1.4-5`（取消游客访问、D1 单帖只读分享、D2 存量游客并入与 30 天清理、D3 仅 `local` 构建一键演示登录）
- **审查基准**：[docs/data/v1.4-5-no-guest.md](../docs/data/v1.4-5-no-guest.md) 与项目红线（零坐标/零 PII 泄露、受保护路由与 API 零未登录/游客绕过、D3 演示代码零渗入 `api` 生产产物、DB/Redis 原子性与无竞态、无开放重定向、`LEARNING.md §2` 核心中文注释）
- **审查日期**：2026-12-07

---

## 审查结论

**高风险阻塞项：0，允许放行。**

- **高（阻塞，必须返工）**：`0` 项
- **中（记入遗留小项）**：`4` 项
- **低（建议优化）**：`3` 项

核心防线核验均达标：
1. `POST /api/visitors/ensure` 已在路由层直接退役返回 `403 auth_required`；全仓库 `server/src/routes/*.ts` 除契约 §1.2 公开白名单、D1 `GET /api/public/posts/:id` 与 D2 桥接端点外，全部受 `requireReadSession` / `requireWriteSession` / `requireAuthSession` / `requireAdmin` 保护，且 `requireActiveUser` 默认强制 `user.is_registered === true`，未发现未登录或存量游客绕过。
2. D1 `GET /api/public/posts/:id` 仅返回 `PublicPostPreview` 最小字段（已纳入 `ViewsContainNoCoordinates` 编译期守卫），无坐标、无 `authorId`/`sliceId`、无评论与互动计数，统一 404 防枚举，带 IPv6 `/64` 归桶 60/min 滑窗限频与 `Cache-Control: private, no-store`。
3. D2 `purgeExpiredGuests` 使用极窄部分索引 + 逐条事务内 `FOR UPDATE SKIP LOCKED` + 原子 `WHERE is_registered = false AND is_demo = false AND status = 'guest'`，与 `authenticateWithCode` / `upgradeGuestAccount` / `mergeGuestTx` 并发安全，无误删正在转正账号风险。
4. 前端 `AppRoot.tsx` 严格收口未登录路由至 `/login?from=`，`sanitizeReturnTo` 有效防御开放重定向与 `/login` 循环，D3 通过 `IS_LOCAL_BUILD` + 动态 `import()` 彻底隔离且由 `bundle-budget.test.ts` 对 `VITE_DATA_MODE=api` 产物执行静态扫描断言。

---

## 高（阻塞，必须返工）

无（0 项）。

---

## 中（记入遗留小项）

### M-1：公域媒体读回端点仅过滤 `posts.auto_hidden`，未同步校验作者封禁与注销冷静期状态

- **位置**：
  - [server/src/services/media.service.ts:466-476](../server/src/services/media.service.ts#L466-L476)（`getAttachedImageDelivery`）
  - [server/src/services/media.service.ts:493-503](../server/src/services/media.service.ts#L493-L503)（`getAttachedImageBytes`）
  - [server/src/services/media.service.ts:762-772](../server/src/services/media.service.ts#L762-L772)、[780-790](../server/src/services/media.service.ts#L780-L790)、[798-808](../server/src/services/media.service.ts#L798-L808)、[817-827](../server/src/services/media.service.ts#L817-L827)（`getAttachedPostVideo*`）
- **场景与风险**：
  D1 `GET /api/public/posts/:id`（[plaza.service.ts:782-793](../server/src/services/plaza.service.ts#L782-L793)）对未登录访问严格过滤 `p.auto_hidden = false`、`u.is_registered = true`、`u.status = 'active'` 及作者无生效中 `ban` 处罚；但上述 6 个公域媒体读回查询仅判断 `(post_id IS NULL OR p.auto_hidden = false)`。当某作者被封禁或进入注销冷静期、但其名下帖子尚未被逐篇标记 `auto_hidden = true` 时，虽然 `GET /api/public/posts/:id` 返回 404，持有历史图片/视频 UUID 的未登录方仍可直接通过 `GET /api/post-images/:id`、`GET /api/videos/:id`、`/poster` 拉取到该帖子的媒体内容。
- **修复建议**：
  对 `post_id IS NOT NULL` 的分支补充 `JOIN users u ON u.id = p.author_id`（与 `getPublicPostPreview` 同口径），校验 `u.status = 'active'` 及不存在生效中 `ban` 处罚；同时评估对公开媒体响应头保留合理短缓存或版本化策略（当前直接回源返回 `public, max-age=31536000, immutable`，删除/隐藏后浏览器或代理缓存仍可能保留）。

### M-2：分布式清理锁释放采用非原子 `GET + DEL`（TOCTOU）且锁令牌未用 CSPRNG

- **位置**：[server/src/app.ts:315-333](../server/src/app.ts#L315-L333)
- **场景与风险**：
  `runGuestCleanupOnce` 释放 `gs:lock:guest_cleanup` 时执行：
  ```ts
  const cur = await redis.get(GUEST_CLEANUP_LOCK_KEY).catch(() => null)
  if (cur === lockToken) {
    await redis.del(GUEST_CLEANUP_LOCK_KEY).catch(() => undefined)
  }
  ```
  当单次清理耗时接近 5 分钟 TTL 或进程在 `get` 与 `del` 之间发生 GC 停顿/网络抖动，锁过期并被另一实例抢占后，旧实例的 `del` 会误删新实例持有的锁，导致多实例并发执行清理任务。此外 `lockToken` 使用 `Math.random()` 而非 `crypto.randomUUID()`。尽管 PG 侧已有 `FOR UPDATE SKIP LOCKED` 兜底不会产生数据损坏或误删，但 Redis 锁互斥保证存在窗口漏洞。
- **修复建议**：
  将 `lockToken` 改为 `crypto.randomUUID()`，并在 `server/src/redis/client.ts` 注册通用原子释放 Lua 脚本（`if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) else return 0 end`）替代 `get + del`（可与 `metrics.service.ts` 复用）。

### M-3：存量游客停留在 `/login` 期间会话过期/被清理后，取消勾选并入仍无法登录（需手动刷新）

- **位置**：
  - [src/app/login/LoginCodeForm.tsx:115-116](../src/app/login/LoginCodeForm.tsx#L115-L116)、[234-235](../src/app/login/LoginCodeForm.tsx#L234-L235)
  - [src/app/me/PasswordLogin.tsx:66-67](../src/app/me/PasswordLogin.tsx#L66-L67)、[150-151](../src/app/me/PasswordLogin.tsx#L150-L151)
  - [src/app/shell/AppRoot.tsx:330-346](../src/app/shell/AppRoot.tsx#L330-L346)
  - [server/src/routes/auth.ts:197-209](../server/src/routes/auth.ts#L197-L209)
- **场景与风险**：
  存量游客打开页面后 `restoreVisitor` 成功将其置入 `phase = { kind: 'welcome', legacyGuest }`。若用户在 `/login` 停留期间其游客会话在服务端过期或恰好被 `purgeExpiredGuests` 清理，之后用户发起验证码或密码登录：
  1. 即使前端取消勾选「并入此前游客的历史数据」（`mergeGuest === false`），表单仍把 `guestVisitorId: legacyGuest.id` 发给服务端；
  2. 服务端 `verifyGuestClaimIfPresent` 校验失败返回 `401 unauthorized`（`身份校验失败，请重新进入`）；
  3. `AppRoot.tsx:331` 的 `onUnauthorized` 因 `if (phaseKind.current === 'welcome') return` 直接忽略，不会清空 `phase.legacyGuest`，用户在同一标签页内无论勾选还是取消勾选都反复 401，直到手动刷新页面。
- **修复建议**：
  1. 前端仅在 `mergeGuest === true` 时传 `guestVisitorId`（取消勾选时省略 `guestVisitorId`；服务端 `auth.ts:336` 与 `463` 对仍有效的 Cookie 会话本就会无条件 `revokeSession`，满足契约「不并入但吊销旧游客会话」）；
  2. `AppRoot.tsx` 的 `onUnauthorized` 在 `phaseKind.current === 'welcome'` 且当前持有 `legacyGuest` 时，清空 `legacyGuest` 与本机陈旧身份键，并给出「原游客会话已失效，请重新提交登录」提示。

### M-4：部分读接口缺少服务层 `requireActiveUser` 二次兜底，完全依赖 Redis `session.isRegistered`

- **位置**：
  - [server/src/routes/auth.ts:244-259](../server/src/routes/auth.ts#L244-L259)（`GET /api/visitors/:id`）
  - [server/src/routes/auth.ts:406-425](../server/src/routes/auth.ts#L406-L425)（`GET /api/slice-id/check` 非管理员分支）
  - [server/src/routes/plaza.ts:192-206](../server/src/routes/plaza.ts#L192-L206) 与 [server/src/services/collections.service.ts:77-130](../server/src/services/collections.service.ts#L77-L130)（`GET /api/plaza/collections` 与 `/collections/:slug`）
- **场景与风险**：
  契约 §1.2 要求「双层纵深防线」——除路由层校验 Redis `session.isRegistered === true` 外，服务层通过 `requireActiveUser` 复核 DB `is_registered` 与 `ban` 状态以防 Redis 与 DB 状态短暂漂移（例如管理员封禁时 `admin.service.ts:481` 的 `void revokeUserSessions(...).catch(...)` 瞬时失败）。上述四个只读端点未在服务层调用 `requireActiveUser(pool, session.userId)`，若出现 Redis 会话吊销失败或状态漂移，仍可被调用。
- **修复建议**：
  在 `GET /api/visitors/:id`、`GET /api/slice-id/check`（非管理员路径）、`collectionsService.listActiveCollections(viewerId)` 与 `getPublicCollectionBySlug(slug, viewerId)` 中补上 `await requireActiveUser(pool, session.userId)`。

---

## 低（建议优化）

### L-1：`purgeExpiredGuests` 事务提交后 S3 删对象失败被静默吞错且未等待收尾

- **位置**：[server/src/services/account.service.ts:2423-2427](../server/src/services/account.service.ts#L2423-L2427)
- **说明**：`void s3.deleteObjects(result.mediaKeys).catch(() => undefined)` 既不记录 `logger.warn`，也不在定时任务收尾前 `await`；S3 瞬断或服务优雅停机（`onClose` 立即关闭 `s3`）时孤儿对象会无声残留。建议改为 `await s3.deleteObjects(result.mediaKeys).catch((err) => logger?.warn({ err: ..., userId: result.userId, count: result.mediaKeys.length }, 'Failed to delete purged guest media objects'))`。

### L-2：契约文档 `data-testid` 命名与前端实现不一致

- **位置**：[docs/data/v1.4-5-no-guest.md:88](../docs/data/v1.4-5-no-guest.md#L88) vs [src/app/login/LoginCodeForm.tsx:420](../src/app/login/LoginCodeForm.tsx#L420)、[src/app/me/PasswordLogin.tsx:258](../src/app/me/PasswordLogin.tsx#L258)
- **说明**：契约文档写的是 `data-testid="login-merge-guest"`，实际组件与 E2E 测试均为 `data-testid="auth-merge-guest"`。建议同步修正文档，保持契约唯一事实来源一致。

### L-3：`GET /api/visitors/:id` 复用 `requireReadSession` 并在 `bundle-budget.test.ts` 补扫演示邮箱字面量

- **位置**：[server/src/routes/auth.ts:244-259](../server/src/routes/auth.ts#L244-L259)、[tests/unit/bundle-budget.test.ts:234-239](../tests/unit/bundle-budget.test.ts#L234-L239)
- **说明**：
  1. `GET /api/visitors/:id` 手写了一份 `resolveRequestSession` + `isRegistered` 校验，漏掉了 `requireReadSession` 中的 `recordActiveUser` DAU 打点，建议直接复用 `requireReadSession`。
  2. `tests/unit/bundle-budget.test.ts` 的 `api` 产物防漏扫描可顺手加上 `demo@gravityslice.local`，进一步确保 `localDemoLogin.ts` 整个模块零字节渗入生产包。

---

## 核查清单

| 核查项 | 结果 | 依据 |
| --- | --- | --- |
| 全部路由未登录 / 游客绕过审计（`server/src/routes/*.ts`） | 通过 | `POST /api/visitors/ensure` 恒返 403；除 §1.2 白名单、D1 与 D2 桥接外全量走 `requireReadSession` / `requireWriteSession` / `requireAuthSession` / `requireAdmin`；`requireActiveUser` 默认拦截 `!is_registered`（M-4 记 4 处二层补强） |
| 实时票据拒发游客（`POST /api/realtime/ticket`） | 通过 | [server/src/routes/realtime.ts:39](../server/src/routes/realtime.ts#L39) 使用 `requireWriteSession`，未登录 401、游客 403 `auth_required` |
| D1 `GET /api/public/posts/:id` 零隐私/零坐标/防枚举/限频 | 通过 | 仅返 `PublicPostPreview`（已入 `ViewsContainNoCoordinates`）；过滤隐藏/删除/封禁/冷静期/非正式号统一 404；IP `/64` 归桶 60/min；`Cache-Control: private, no-store` |
| 公域媒体 `auto_hidden` 过滤（`/api/post-images/:id`、`/api/videos/:id*`） | 部分通过（见 M-1） | 图片与视频 6 处查询均已带 `LEFT JOIN posts` 过滤 `auto_hidden = false`；作者 ban/冷静期未联动过滤记入 M-1 |
| D2 `purgeExpiredGuests` & `mergeGuestTx` 并发/锁/清理安全 | 通过（见 M-2、L-1） | 部分索引 + `FOR UPDATE SKIP LOCKED` + 原子 `DELETE ... WHERE is_registered = false AND status = 'guest'` 无误删风险；Redis 锁释放非原子记入 M-2 |
| 前端路由守卫、开放重定向与登出回跳（`AppRoot.tsx`、`loginReturn.ts`） | 通过（见 M-3） | 严格拦截非白名单路径至 `/login?from=`，`sanitizeReturnTo` 防开放重定向与循环，`logoutFrom` 消除退出回跳设置页；存量游客会话中途过期边界记入 M-3 |
| D3 `api` 生产构建零演示/游客残留 | 通过 | `IS_LOCAL_BUILD` + 动态 `import()` 隔离，`src/app/` 零 `ensureVisitor`/`先逛逛`，`bundle-budget.test.ts` 对 `VITE_DATA_MODE=api` 全产物静态守卫 |
| `src/admin/client.ts` `checkSliceId` 携带管理员 Token | 通过 | 已移除 `includeAdminToken: false`，与收口后的 `GET /api/slice-id/check` 契约对齐 |
| 核心 PG / Redis 中文注释规范（`LEARNING.md §2`） | 通过 | `0012_v14_5_guest_cleanup.sql`、`account.service.ts`、`app.ts`、`media.service.ts`、`plaza.service.ts` 均含清晰设计意图注释 |
