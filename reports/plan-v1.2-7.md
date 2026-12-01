# V1.2-7 方案：最小管理后台 `/admin` + 安全与性能基准（2026-11-30，调研规划稿）

> 范围：4 模块后台、`0007_admin.sql`（原草稿 `0006` 已由 `V1.2-6` `0006_media_stickers.sql` 占用，顺延为 `0007`）、`/api/admin/**`、`trustProxy`、Argon2id 并发保护、`pg_dump` 备份校验、`test:rt` 与核心读写压测。**2026-12-01 校准**：`V1.2-6` 已完成落地，`reports.target_type` 已扩展为 `signal/visitor/post/comment/dm_message/meet_message`（6 类），`getReportTarget` 的 `media[]` 一并覆盖图片、视频（含封面）与贴纸（`kind: 'image' | 'video' | 'sticker'`），`VITE_DATA_MODE=api` 首包现为 `147.90KB gzip`（余量 `2.10KB`）；同时按额度规划拆分为 **`V1.2-7a`（第 1 次任务，约占 5h 额度的 25%）** 与 **`V1.2-7b`（第 2 次任务，独立 5h 额度封版）** 两棒执行（详见 §7）。
> 本文只做调研与规划，未改任何业务代码。坐标均经实查并在 `V1.2-6` 收口后二次校准（2026-12-01）。**D1–D9 已于 2026-11-30 按负责人推荐拍板（见 §5）**，本文各节均按拍板结果书写。

## 0. 实查结论（现状坐标）

| 项 | 真实位置 | 结论 / 对本方案的约束 |
| --- | --- | --- |
| 迁移与表 | `server/migrations/0001_init.sql:3-27` `users`（`status IN guest/active/pending_deletion`、`slice_id UNIQUE` + 不可变触发器 `:31-50`、`admin_audit_logs :67-76`）；`0002_signals_meet.sql:123-133` + `0006_media_stickers.sql:97-102` `reports(id, reporter_id, target_type IN signal/visitor/post/comment/dm_message/meet_message, target_id, reason≤200, created_at, UNIQUE(reporter,target))` **无状态列**；`0002:3-29` `signals`（含 `geom`，**后台永不 SELECT 坐标列**）；`0003_plaza.sql:8-36` `posts.auto_hidden`（`:28`）、`post_images`、`post_comments.auto_hidden`；`0004_social.sql` + `0006_media_stickers.sql` `direct_messages` / `meet_messages`（含 `msg_type/media_id/media_meta/sticker_id`）及 `media_videos` / `chat_images` | 举报需「工单化」加列；内容下架复用既有 `auto_hidden` / `signals.status='removed'`；`dm_message` 与 `meet_message` 无隐藏列（沿用 D3/D9：本轮只处罚/驳回、只看单条、每次写 `view_report_target` 审计） |
| 服务骨架 | `server/src/app.ts:81-83` `Fastify({ trustProxy: true })`；`:88-132` pino `redact`（已含 `x-gs-admin-token`、`req.ip`）；`:165-170` `configureRealtimePublisher`；`:202-213` 逐个 `register*Routes(app, deps)`；`CODE_TO_STATUS :51-62`（`forbidden→403`、`rate_limited→429`、`unavailable→503`） | 新路由按同款 `registerAdminRoutes(app, {...})` 追加；错误体沿用 `{ error:{ code, reason, field? } }` |
| 配置 | `server/src/config.ts:5-38` `ServerConfig`，`:66-128` `loadConfig`（`adminToken: GS_ADMIN_TOKEN` `:107`，缺省 `''` = 后台全关） | 新增 `trustProxy` / Argon2 并发三参，均走 `overrides ?? process.env` 同一模式 |
| 管理员能力 | `security/session.ts:13` `ADMIN_TOKEN_HEADER`，`:227-232` `requireAdminToken(req, config)` → `security/crypto.ts:63-68` `constantTimeEqualStr`（先 SHA-256 定长再 `timingSafeEqual`）；唯一路由 `routes/auth.ts:401-409` `POST /api/admin/slice-id` → `services/account.service.ts` `adminAssignSliceId(input, source)`（`SET LOCAL app.allow_admin_slice_id` + 审计）；CLI `scripts/assign-slice-id.ts`；前端 `src/app/me/AdminSliceIdSheet.tsx:29-137` 经 `src/data/http/authAccount.ts:49` **不带管理员头**（`client.ts` 只带 Cookie/CSRF/Bearer）→ 现有抽屉实际只在 `local` 模式可用 | 鉴权与审计直接复用；后台指派页改为走独立 token 客户端，不再经 `DataApi` |
| 踢线 | `realtime/publisher.ts:112-122` `publishRealtimeKick(redis,{userId?,sessionHash?})` → `gs:rt:kick {v:1,u?,s?}`；`:128-137` `queueRealtime` 用 `db/pool.ts:31-39` `onCommit(client, fn)`（`:41-62` `withTransaction` COMMIT 后执行、ROLLBACK 丢弃）；`security/session.ts:106-124` `revokeUserSessions(redis, userId)` 无 `exceptTokenHash` 且未设 `deferKickMs` 时**自己立即发 `{u}` 踢线**；网关 `realtime-gateway/src/gateway.cpp` `kick()` → 4001（含 60s 升级墓碑防竞态） | 封禁只需 `onCommit(() => revokeUserSessions(...))`，无需新协议；契约 `docs/data/v1.2-5-realtime.md:42` |
| Argon2id | `security/password.ts:6-11` `ARGON2_OPTIONS`（19456 KiB / t=2 / p=1）；调用点只有 `:23-25 hashPasswordArgon2`、`:28-47 verifyPasswordWithUpgrade`；上游 `account.service.ts`；`app.ts:79` 启动预热 dummy hash | 在这两个入口套信号量即覆盖全部路径 |
| 写路径身份 | `services/signal.shared.ts:143-163` `requireActiveUser(queryable, userId, forUpdate)`（11 个 service 全覆盖）；会话签发唯一入口 `routes/auth.ts:206-213 issueSessionForReply` → `createSession`（调用点 `:238, 328, 339, 457`）；`req.ip` 现用于 `routes/signals.ts`、`routes/auth.ts:444`；`session.ts:127-134 isSecureRequest` 手工读 `x-forwarded-proto` | 禁言/封禁判定挂 `requireActiveUser`；登录拦截挂会话签发 |
| 前端入口 | `src/app/App.tsx:44-88`（`*→/` 在 `:60`，`AppRoot` 布局路由 `:61`）；`lazyPages.ts` / `lazySheets.ts` 经 `components/lazyLoad.ts:9-25 lazyWithPreload`；`vite.config.ts:55-72` 单入口 `index.html`；`tests/unit/bundle-budget.test.ts:17` `BUDGET=150KB`、`:53 firstLoad` 只跟静态 import | `V1.2-6` 后 api 首包 `147.90KB`（余量 `2.10KB`），仍采用**独立 Vite 入口 `admin/index.html`** 保主站首包 **0B 增量** |

## 1. 产品与页面规划（`/admin` 最小后台）

### 1.1 信息架构与交互流

| 模块 | 入口 → 流程 | 空态 | 错误态 |
| --- | --- | --- | --- |
| 解锁门 | 打开 `/admin/` 无 token → 密码型输入框「管理员口令」→ 校验（`GET /api/admin/stats`）通过才渲染布局；token 只存内存 + `sessionStorage`（关标签页即清），刷新需重输可选 | — | 403「口令不对」留在门内并清 token；429「试得太频繁，10 分钟后再来」；网络错「没能连上」+ 重试 |
| 举报队列 | 顶部四格计数（待处理举报 / 待处理申诉 / 进行中处罚 / 今日已处置）→ 筛选 Tab（全部 / 帖子 / 评论 / 信号 / 用户 / 私信）→ **按举报目标聚合**的列表行（类型徽标 + 一行预览 + 「被举报 n 次」+ 首报时间）→ 点行打开右侧详情面板 → 处置表单：驳回 / 隐藏内容 / 处罚（禁言·封禁 × 级别 + 理由）→ **二次确认（danger）**→ 提交 → 行淡出、计数刷新、轻提示「已处置」；键盘 ↑↓ 换行、Enter 打开 | 「队列是空的」+ `Inbox` 图标 | 首载失败：列表区内联卡片 + 「重试」；翻页失败：行底「加载更多」变「重试」；单条处置失败：面板内联原因（409 显示「已有进行中的处罚」），不关面板 |
| 用户（含处罚与解封） | 搜索框（引力号 / userId）→ 用户卡（代号、引力号、注册状态、当前处罚高亮、近 90 天处罚史）→「处罚」表单（类型 / 级别 / 理由 ≥ 10 字，二次确认）或「解封」（填备注）；卡上另有「强制下线」（不处罚，仅吊销全部会话 + 踢线，二次确认）→ 下方「进行中」「历史」两段列表 | 搜不到：「没找到这个账号」；无处罚：「没有进行中的处罚」 | 404 / 409 内联；解封 / 强制下线成功后卡片即时更新 + 轻提示 |
| 举报详情（私信） | `dm_message` 目标：面板顶部固定提示「仅用于处理举报」，正文**只显示被举报的那一条**（发送方代号 + 时间 + 文本），不带前后上下文；每次打开详情都写一条 `view_report_target` 审计 | — | 同举报队列 |
| 申诉处理 | 待处理列表（申诉时间 + 用户 + 原处罚摘要）→ 面板：申诉理由全文 + 原处罚 + 用户卡 →「通过（自动解封）」/「驳回」+ 备注 → 二次确认 | 「没有待处理的申诉」 | 同上 |
| 靓号指派 | 搜索目标账号（须正式账号）→ 输入候选靓号 → 可用性实时检查（复用 `GET /api/slice-id/check`）→「指派」（二次确认，提示旧号）→ 成功卡显示新旧引力号 + 「已写入审计」 | — | 格式错 / 已占用 / 非正式账号均内联在输入框下 |

文案沿用大白话；所有破坏性操作用 `--danger` 实心按钮 + 二次确认；每页 `<h1>` 接焦点；列表行 `min-h-11`，表格仅用 1px `--line` 分隔、无阴影无底色。

### 1.2 前端组件树与 0 字节进首包接线（推荐方案 A：独立 Vite 入口）

```
admin/index.html  →  src/admin/main.tsx（独立入口；import '@/styles/index.css' 复用令牌；不 import 任何 @/app、@/data）
└ AdminApp（解锁门 UnlockForm → 通过后 AdminLayout）
  ├ AdminLayout：左栏 200px 导航（4 项 + 计数徽标；<1024 折成顶部横向 Tab）/ 内容区 <main id="admin-main">
  ├ ReportQueuePage ── ReportDetailPanel（≥1024 右侧固定 480px <aside>；<1024 底部抽屉）
  │     ├ TargetPreview（文字 + 图片缩略图网格 ≤9，`<img loading=lazy referrerpolicy=no-referrer>`；dm_message 只渲染被举报单条 + 顶部「仅用于处理举报」提示）
  │     ├ ReporterList（代号 + 引力号，脱敏；不显示举报理由以外的用户资料）
  │     └ ResolveForm（radio 驳回/隐藏/处罚 → 条件显示 PenaltyFields；提交前 ConfirmDialog）
  ├ UserPage ── UserPicker（搜索 + 用户卡）→ CreatePenaltyForm / LiftForm / ForceLogoutButton；PenaltyHistory
  ├ AppealPage ── AppealDetailPanel → DecideForm
  └ SliceIdPage ── UserPicker → SliceIdAssignForm（复用 normalizeSliceId/inspectSliceId 自 '@/lib/sliceId'，纯 TS）
```

- **0 字节保证**：`vite.config.ts` `build.rolldownOptions.input` 增 `admin: 'admin/index.html'`（产物 `dist/admin/index.html`，URL `/admin/` 是真实目录，Caddy 静态直出，无需 SPA 回退规则）。`index.html` 的入口与静态链一行不改，`bundle-budget.test.ts` 的 `firstLoad()` 口径下增量为 **0 B**；React/ReactDOM 由 rolldown 拆成共享 vendor 块，只有 `admin.html` 才引用。
- **严禁打包管理员 Token**：`src/admin/client.ts` 是唯一的 HTTP 出口——`fetch('/api'+path, { headers: { 'x-gs-admin-token': token, 'x-gs-requested-with': 'fetch', accept }, credentials: 'omit', cache: 'no-store' })`，token 来源仅限运行时输入；**禁止** `import.meta.env.VITE_ADMIN_*`、禁止 `localStorage`、禁止出现在 URL / console / 错误提示；`pnpm test` 新增守卫：`index.html` 静态链与 `admin/index.html` 全部产物中均不得出现字符串 `x-gs-admin-token` 以外的 token 形态，且 `src/` 下无 `VITE_ADMIN` 字样；后台 JS gzip 合计 < 60KB（软阈值，只报告）。
- 方案 B（备选，不推荐）：在 `App.tsx:60` 前加 `<Route path="admin/*" element={<Suspense fallback={null}><AdminApp/></Suspense>}>` + `lazyWithPreload`，预计 +150–300B，余量 767B 吃紧且与「首包只含外壳」口径相悖。
- 视觉对齐 `docs/DESIGN.md` §0/§1/§4/§8/§9：≥90% 中性色、强调色只给主按钮、无毛玻璃（左栏实底）、lucide `strokeWidth=1.5` 18/20px、字号五档、`Button`/`GroupList` 可直接复用（CSS 不设预算）。

## 2. 数据层与后端契约草案

### 2.1 迁移 `server/migrations/0007_admin.sql`（纯 SQL、幂等、沿用 0001–0006 注释风格）

```sql
-- V1.2-7 管理后台：举报工单化、阶梯处罚、申诉（零坐标、零明文凭证）
-- 1. 举报按「目标」聚合处置：status 只对整组目标翻转，idx_reports_queue 部分索引只扫 open 集合，
--    GROUP BY 的热集永远只有未处理举报；键集游标 (min(created_at), target_id) 全序避免 OFFSET 漂移。
ALTER TABLE reports ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'open'
  CHECK (status IN ('open','actioned','dismissed')),
  ADD COLUMN IF NOT EXISTS handled_at timestamptz, ADD COLUMN IF NOT EXISTS handled_action text,
  ADD COLUMN IF NOT EXISTS penalty_id uuid;
CREATE INDEX IF NOT EXISTS idx_reports_queue ON reports (status, target_type, created_at, target_id) WHERE status = 'open';
-- 2. 处罚：一人至多一条 active（部分唯一索引在数据库层防并发双开）；ends_at NULL = 永久；
--    读取与登录路径先 lazyExpirePenalties() 把过期行翻成 expired，再判定，避免依赖定时任务。
CREATE TABLE IF NOT EXISTS admin_penalties (
  id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('mute','ban')),            -- 禁言 / 封禁
  level smallint NOT NULL CHECK (level BETWEEN 1 AND 4),         -- 1:24h 2:7d 3:30d 4:永久
  reason text NOT NULL, source_report_id uuid, status text NOT NULL CHECK (status IN ('active','lifted','expired')),
  starts_at timestamptz NOT NULL, ends_at timestamptz, lifted_at timestamptz, lift_reason text,
  operator text NOT NULL DEFAULT 'admin', created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS idx_admin_penalties_active_user ON admin_penalties (user_id) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS idx_admin_penalties_user_created ON admin_penalties (user_id, created_at DESC, id ASC);
-- 3. 申诉：每次处罚至多一条 pending；approve 由服务层在同一事务把处罚置 lifted。
CREATE TABLE IF NOT EXISTS admin_appeals (
  id uuid PRIMARY KEY, penalty_id uuid NOT NULL REFERENCES admin_penalties(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE, reason text NOT NULL,
  status text NOT NULL CHECK (status IN ('pending','approved','rejected')), decision_note text,
  created_at timestamptz NOT NULL, decided_at timestamptz);
CREATE UNIQUE INDEX IF NOT EXISTS idx_admin_appeals_pending ON admin_appeals (penalty_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_admin_appeals_queue ON admin_appeals (created_at, id) WHERE status = 'pending';
```

审计复用 `admin_audit_logs`（`action` 新增 `resolve_report / create_penalty / lift_penalty / decide_appeal / force_logout / view_report_target`；`slice_id` 非空约束用目标引力号或 `''`；`meta` 只放 `{ decision, kind, level, penaltyId, targetType, targetId, requestId }`，**永不放 token、手机号、邮箱、坐标、消息正文**）。Redis：`gs:ban:<userId>` = penaltyId（`PX = ends_at-now`，永久不设 TTL）作登录快速拦截；`gs:rl:admin_fail:<ipHash>` 10 次/分钟。

### 2.2 `/api/admin/**` 清单（统一：头 `x-gs-admin-token`；写请求再过 `assertWriteOriginAndHeader`；错误体 `{ error:{ code, reason } }`；游标 = `signCursor(authPepper, {t,id})`，复用 `plaza.shared.ts:140-156`；分页 `limit≤50`）

| 方法 路径 | 请求 | 响应 | 错误码 |
| --- | --- | --- | --- |
| GET `/api/admin/stats` | — | `{ openReports, openTargets, pendingAppeals, activePenalties, handledToday }` | 403 `forbidden`（token 错）· 429（猜口令） |
| GET `/api/admin/reports` | `?targetType=&cursor=&limit=` | `{ items:[{ targetType, targetId, reportCount, reasons[≤3], firstAt, lastAt, preview }], nextCursor }` | 400 |
| GET `/api/admin/reports/:targetType/:targetId` | — | `{ target:{...快照}, media:[{ kind:'image'|'video'|'sticker', url, thumbUrl?, posterUrl?, stickerId? }], reporters:[{ userId, name, sliceId, reason, createdAt }], reports:[...], activePenalty? }`；**`dm_message` 与 `meet_message` 只返回被举报单条（无上下文），每次调用写审计 `view_report_target`** | 404 |
| GET `/api/admin/media/:source/:id` | `source ∈ post-image\|post-video\|post-poster\|chat-image\|chat-video\|chat-poster`，`?variant=thumb` | 二进制字节流（`Cache-Control: no-store`；仅当存在引用该媒体的举报行时才放行读取，避免后台无关联任意遍历私域媒体；前端通过带 `x-gs-admin-token` 的 `fetch -> Blob URL` 预览） | 403 · 404 |
| POST `/api/admin/reports/:targetType/:targetId/resolve` | `{ decision:'dismiss'|'remove'|'penalty', penalty?:{kind,level,reason}, note? }` | `{ reportIds[], penaltyId?, hidden:true? }` | 404 · 409 `active_penalty_exists` |
| GET `/api/admin/users/:id` | `?id=` 亦接受 `sliceId` 查询参数 | `{ user:{ id, name, sliceId, isRegistered, status, createdAt, maskedIdentities[] }, activePenalty?, penalties[], openReportsOnUser }` | 404 |
| POST `/api/admin/users/:id/logout` | — | `{ ok:true, revoked:number }`（`revokeUserSessions(redis, userId)` → 自带 `gs:rt:kick {u}`；不建处罚，审计 `force_logout`） | 404 |
| POST `/api/admin/penalties` | `{ userId, kind, level, reason(10–500), sourceReportId?, note? }` | 处罚视图 | 404 · 409 |
| POST `/api/admin/penalties/:id/lift` | `{ note }` | 处罚视图（`status:'lifted'`） | 404 · 409 `not_active` |
| GET `/api/admin/penalties` | `?userId=&status=active|all&cursor=` | `{ items, nextCursor }` | 400 |
| GET `/api/admin/appeals` | `?status=pending&cursor=` | `{ items:[{ id, reason, createdAt, penalty, user }], nextCursor }` | — |
| POST `/api/admin/appeals/:id/decide` | `{ decision:'approve'|'reject', note? }` | `{ appeal, penalty }` | 404 · 409 `not_pending` |
| POST `/api/admin/slice-id`（既有 `auth.ts:402`，迁入 admin 路由文件，路径不变） | `{ targetVisitorId, sliceId }` | `AccountView` | 403 · 404 · 409 |
| POST `/api/appeals`（**用户端，无管理员头、无会话**） | `{ sliceId, reason(10–500) }` + IP 限流 3 次/天 | 恒 `202 { ok:true }`（存在 active 处罚才落库，不暴露封禁状态） | 429 |

内容下架语义：`post` → `posts.auto_hidden=true`（对作者以外隐藏，索引 `WHERE auto_hidden=false` 自动摘除）；`comment` → `post_comments.auto_hidden=true`；`signal` → `status='removed', ended_at=now`（部分唯一索引随之释放名额）；`visitor` / `dm_message` / `meet_message` → 本轮只支持处罚 / 驳回（D3 已拍板）。后台所有 SQL **不 SELECT** `lat_grid/lng_grid/geom/identifier_hash/identifier_enc/password_hash`。

### 2.3 处罚状态机与 `onCommit` 踢线时序

```
reports(open) ──dismiss──▶ dismissed        reports(open) ──remove──▶ actioned(hidden)
reports(open) ──penalty──▶ actioned + admin_penalties(active)
penalty active ──lift(管理员/申诉通过)──▶ lifted ；active ──ends_at≤now(惰性)──▶ expired
appeal pending ──approve──▶ approved + penalty lifted ；──reject──▶ rejected
```

```
createPenalty / resolveReport(penalty) / decideAppeal(approve)   [withTransaction]
 1 BEGIN → SELECT users ... FOR UPDATE（守 0004 全局锁序：users 最先）
 2 lazyExpirePenalties(now) → 若已有 active：抛 409（approve 分支则反过来 lift）
 3 INSERT admin_penalties / UPDATE reports SET status='actioned', penalty_id / UPDATE posts|comments|signals
 4 INSERT admin_audit_logs
 5 onCommit(client, () => {                                                ← db/pool.ts:31
      SET gs:ban:<uid> (ban 时) ; void revokeUserSessions(redis, uid) })   ← session.ts:98 自身 PUBLISH gs:rt:kick {u}
 6 COMMIT → 钩子执行 → 网关 gateway.cpp:386 takeUser → 4001 "session revoked" → 客户端回落轮询拿到 401
   ROLLBACK → 钩子丢弃：不踢线、不置 Redis 标记、不写审计
执行面：requireActiveUser（signal.shared.ts:149 的 SELECT 加标量子查询 active_penalty_kind）→ mute/ban 一律 403「账号已被禁言/封禁至 …」；强制下线 = 无事务体，直接 revokeUserSessions(redis, uid)（自带踢线）+ 审计 force_logout；
       issueSessionForReply（auth.ts:212 前）→ adminService.assertNotBanned(userId) → 403 + 申诉提示；解封 → DEL gs:ban:<uid>。
```

### 2.4 鉴权与日志

- 复用 `requireAdminToken`（SHA-256 定长 + `timingSafeEqual`，长度不泄露）；`adminToken` 为空（缺省）时所有 `/api/admin/*` 一律 403，后台天然关闭。
- 猜口令限流：失败时 `gs:rl:admin_fail:<hmac(ip)>` 滑窗 10/分钟（复用 `consumeRateBucket`，`signal.shared.ts:211`），超限 429；IP 来自修正 `trustProxy` 后的 `req.ip`。
- 日志：`app.ts:91` 已 redact 头；补充 redact `req.body.note`、`req.body.reason`（用户自由文本可能含联系方式）；审计 `meta` 白名单字段；响应里不出现 `masked_identifier` 以外的任何身份信息。

## 3. 安全与性能加固

### 3.1 `trustProxy` 精细配置（收口 `code-v1.2-1` M-1）

| 项 | 方案 |
| --- | --- |
| 配置 | `GS_TRUST_PROXY` → `config.trustProxy`，缺省 `'loopback, linklocal, uniquelocal'`（proxy-addr 预设，逗号分隔）；`'false'` 关闭。`app.ts:80` 改 `trustProxy: config.trustProxy` |
| 防伪造原理 | Fastify 从 **socket 对端**向左走 XFF 链，取第一个**不受信**地址：直连客户端对端是公网 IP（不受信）→ XFF 整条忽略；经 Caddy（Docker 网桥 172.x ∈ uniquelocal，受信，1 跳）→ `req.ip` = Caddy 写入的真实客户端；Caddy ≥2.5 默认不信任入站 XFF（未配 `trusted_proxies`），攻击者预置的 XFF 会被覆盖而非追加到右侧 |
| 残余风险 | 若 `api` 端口发布到宿主公网，局域网直连经 Docker NAT 后对端是网桥地址（受信）→ 可伪造。处置：`docker-compose.yml` api 改 `127.0.0.1:${GS_API_PORT}:8787`，V1.3 compose 不发布仅 `expose`；文档写明「只有 Caddy 能到达 api」 |
| 顺手修 | `session.ts:116-123 isSecureRequest` 删掉手工读 `x-forwarded-proto`，改 `req.protocol === 'https'`（同样只在受信代理下生效）；`routes/signals.ts:70,91`、`auth.ts:444` 的 `req.ip` 即为可信值 |
| 验证 | `tests/api/trust-proxy.api.test.ts`：直连带伪造 `XFF` → `req.ip` = 127.0.0.1；`GS_TRUST_PROXY=loopback` 下带 `XFF` → 等于 XFF 值；`X-Forwarded-Proto: https` 不再影响 Cookie `Secure` |

### 3.2 Argon2id 并发保护（收口 `code-v1.2-1` L-3）

- `security/semaphore.ts`：`createSemaphore({ maxConcurrent, maxQueue, timeoutMs })` → `run<T>(fn)`：活动数 < max 立即执行；否则入队（FIFO），超过 `maxQueue` 或排队超时抛 `DataError('登录的人有点多，请稍后再试','rate_limited')`（429，不计入密码错误滑窗）。
- `password.ts:23-47`：`hashPasswordArgon2` / `verifyPasswordWithUpgrade` 主体包进 `argon2Semaphore.run`；参数 `GS_ARGON2_MAX_CONCURRENCY=2`、`GS_ARGON2_MAX_QUEUE=16`、`GS_ARGON2_QUEUE_TIMEOUT_MS=3000`（`config.ts` 新增三字段）。
- 内存估算（2C2G）：19 MiB/次 × 2 = **38 MiB 峰值**（+ Node 堆 ~250MB、PG 128MB shared_buffers、Redis ~10MB、网关 64MB 限额、Caddy ~30MB ≈ 520MB，余量 > 1.4GB）；不设限时底层线程池默认 4 并发 = 76 MiB 且与转码/图片重解码叠加有 OOM 风险。吞吐：单次 t=2 约 100–200ms → 2 并发 ≈ 10–20 登录/s，16 排队 ≈ 1–2s 排空，3s 超时留余量。`Dockerfile` 不改 `UV_THREADPOOL_SIZE`（保持 4，供 fs/dns）。
- 验证：`tests/api/argon2-limit.api.test.ts` 用 `deps.config` 注入 `maxConcurrent=1,maxQueue=2`，并发 5 次错误密码登录 → 恰 2 次 429，且 `docker stats` 压测后 api RSS < 400MB。

### 3.3 备份与压测脚本

| 脚本 | 设计 |
| --- | --- |
| `server/scripts/backup.sh`（`pnpm ops:backup`，宿主 bash + `docker compose exec`，V1.3 cron 直接复用） | ① `pg_dump -U $GS_PG_USER -d $GS_PG_DB -Fc --no-owner --no-privileges` → `backups/gs-<UTC时间>.dump.tmp` → 成功后 `mv` + `chmod 600`；② 校验 a：`pg_restore --list` 可读 TOC；校验 b：`CREATE DATABASE gravityslice_restore_check` → `pg_restore --no-owner` → 比对 `schema_migrations` 行数与源库一致、`users/signals/reports/direct_messages` 四表存在且 `count>0` 或与源库差 < 5% → `DROP DATABASE`；③ 追加 `backups/manifest.jsonl`（文件名、字节数、sha256、迁移数、耗时）；④ 保留策略：日备 14 份 + 周备 8 份，按文件名时间前缀清理；任一步失败非零退出并保留 `.tmp`。不打印连接串/密码，凭据只经环境变量传给容器内 `pg_dump` |
| `server/src/scripts/perf-core.ts`（`pnpm perf:core`，tsx，零新依赖） | 复用 `tests/api/helpers.ts` 的 `createSession`/`runMigrations` 方式直接在 PG/Redis 造 50 个正式账号 + 会话（绕过 OTP），`GS_PERF_BASE_URL` 只允许 loopback（非本机需显式 `GS_PERF_ALLOW_REMOTE=1`，文档注明红线）；VU 阶梯 10→25→50，每档 60s（10s 预热）；场景：读 `POST /api/signals/nearby`（ST_DWithin）、`GET /api/posts`、`GET /api/notifications`；写 `POST /api/signals`、`POST /api/posts/:id/comments`、`POST /api/dm/messages`；登录 `POST /api/auth/password/start`（Argon2，单列）。输出 P50/P95/P99、错误率、rps、压测后 `docker stats --no-stream api` RSS → `reports/perf-v1.2-7.md` + `.json`。**门槛：核心读写 P95 < 300ms、错误率 0、Argon2 登录 P95 < 600ms、RSS < 400MB**；压测前 `uptime` 负载 < 25 且无其他 Playwright 进程 |
| `server/realtime-gateway/tests/rt-load.mjs` + compose profile `test:rt`（node:22-alpine，compose 网络内） | ① 200 个访客经 `/api/visitors/ensure` + `/api/realtime/ticket` 建连（Node 22 全局 `WebSocket`）；② 推送延迟：B 对 A `POST /api/users/:id/follow` 500 次，测 A 收到 `notify` 帧的 HTTP→WS 延迟 P95；③ 4008：`node:net` raw socket 完成握手后 `pause()`，向该用户灌事件直到 64KB 背压，`resume()` 解析缓冲中的 close 帧 = 4008；④ 1001：`docker compose kill -s SIGTERM realtime`，全部连接 5s 内收 1001；⑤ 封禁踢线：`POST /api/admin/penalties` → 目标 1s 内收 4001；输出 `reports/perf-v1.2-7-rt.md`（连接数、RSS、P95/P99） |

## 4. 给后续开发者的精确改动手册（坐标表）

| # | 文件 | 操作 | 对接点 / 签名 |
| --- | --- | --- | --- |
| 1 | `server/migrations/0007_admin.sql` | 新建 | §2.1；头部按 LEARNING §2 写中文设计注释 |
| 2 | `server/src/services/admin.service.ts` | 新建 | `createAdminService(deps:{ pool, redis, config, now, s3 })`；方法见 §2.2；队列 SQL 用 `GROUP BY target_type,target_id HAVING (min(created_at),target_id) > ($2,$3)`；快照按 6 类 `target_type`（含 `meet_message`）分支，`media[]` 通过受控 `GET /api/admin/media/:source/:id`（校验确实被举报引用）返回图片/视频/封面字节流，贴纸走 `/stickers/:id.webp` |
| 3 | `server/src/routes/admin.ts` | 新建 | `registerAdminRoutes(app, { adminService, accountService, redis, config, now })`；`requireAdmin(req)` = `requireAdminToken` + 失败限流；`parseBody` 的 `ZOD_ERROR_FIELDS`（`helpers.ts`）补 `reason/note/sliceId/userId`；含 `POST /api/admin/users/:id/logout` 与 `GET /api/admin/media/:source/:id` |
| 4 | `server/src/app.ts` | 改 | `:82` `trustProxy: config.trustProxy`；`:202-213` 追加 `registerAdminRoutes`，并把 `adminService` 传入 `registerAuthRoutes`（`:203`）；`:88` redact 补 `req.body.note` / `req.body.reason` |
| 5 | `server/src/config.ts` | 改 | `:5-38` 增 `trustProxy / argon2MaxConcurrency / argon2MaxQueue / argon2QueueTimeoutMs / adminOperator`；`:66-128` 同模式读取 |
| 6 | `server/src/security/semaphore.ts` | 新建 | §3.2 |
| 7 | `server/src/security/password.ts` | 改 | `:23-25`、`:28-47` 包信号量 |
| 8 | `server/src/security/session.ts` | 改 | `:127-134` `isSecureRequest` 改 `req.protocol === 'https'`；`:227-232` 不动 |
| 9 | `server/src/realtime/publisher.ts` | 改 | `:137` 后加 `queueRealtimeKick(client, target)`（`onCommit` + `publishRealtimeKick`），供不经 `revokeUserSessions` 的路径使用 |
| 10 | `server/src/services/signal.shared.ts` | 改 | `:143-163` `requireActiveUser` 加 active_penalty 标量子查询 → 403 |
| 11 | `server/src/routes/auth.ts` | 改 | `:206-213` `issueSessionForReply` 调 `adminService.assertNotBanned(userId)`；`:401-409` `/api/admin/slice-id` 路由迁至 `routes/admin.ts` |
| 12 | `server/src/routes/safety.ts` | 不改 | `reports.status` 缺省 `open` |
| 13 | `admin/index.html`、`src/admin/main.tsx`、`src/admin/client.ts`、`src/admin/AdminApp.tsx`、`src/admin/components/{AdminLayout,DetailPanel,ConfirmDialog,UserPicker}.tsx`、`src/admin/pages/{ReportQueuePage,UserPage,AppealPage,SliceIdPage}.tsx` | 新建 | §1.2；纯函数（游标拼接、脱敏）放 `src/admin/lib.ts` 并配单测 |
| 14 | `vite.config.ts` | 改 | `:55-72` `build.rolldownOptions.input = { main:'index.html', admin:'admin/index.html' }`（api/local 两口径都加；`codeSplitting.groups` 不变） |
| 15 | `tests/unit/bundle-budget.test.ts` | 改 | `:144-185` 增 `admin-*` 分块与 `x-gs-admin-token` 标记不得出现在 `index.html` 静态链；新增 `admin/index.html` 存在且 JS gzip < 60KB 报告 |
| 16 | `tests/api/admin.api.test.ts`、`tests/api/trust-proxy.api.test.ts`、`tests/api/argon2-limit.api.test.ts`、`tests/e2e/admin.spec.ts`（api scope，1280 Chromium） | 新建 | 用例：无 token 403 / 错 token 10 次 429 / 队列聚合与游标 / 处置三分支 / 处罚→会话 401 + `gs:rt:kick` 订阅收到 `{u}` / 解封 / 强制下线→会话 401 且无处罚行 / 申诉 approve 自动 lift / 指派靓号审计 / 私信详情只含被举报单条且每次写 `view_report_target` / 伪造 XFF 不生效 |
| 17 | `server/scripts/backup.sh`、`server/src/scripts/perf-core.ts`、`server/realtime-gateway/tests/rt-load.mjs` | 新建 | §3.3；`package.json` 增 `ops:backup / perf:core / test:rt` |
| 18 | `docker-compose.yml` | 改 | api `ports: 127.0.0.1:…`、`GS_TRUST_PROXY`、Argon2 三参；新增 `profiles:['ops']` 的 `test:rt` 服务；补根目录 `.dockerignore`（遗留项） |
| 19 | `docs/data/v1.2-7-admin.md`、`docs/DATA.md` 目录表加一行、`docs/STATUS.md`、`docs/HANDOFF.md`、`docs/LEARNING.md §5` | 改 | 契约登记与收尾（本轮不动） |

**验收命令**（Docker 已起、`uptime` 负载 < 25、无其他 Playwright 进程）：`pnpm typecheck && pnpm lint && pnpm test`（含 bundle-budget：api 首包仍 < 150KB 且增量 0）→ `pnpm test:api`（全量，含 3 个新 api 用例）→ `pnpm test:e2e:api tests/e2e/admin.spec.ts` + `pnpm test:e2e:smoke` → `pnpm ops:backup`（校验日志含 `restore_check ok`）→ `pnpm perf:core`（P95 达标写入报告）→ `pnpm test:rt`（4008 / 1001 / 4001 三项通过）。本轮为底座级改动（`app.ts`/`config.ts`/`session.ts`），E2E 按全量 `pnpm test:e2e:local` 档执行。

## 5. 已拍板决策（2026-11-30，按负责人推荐；D7–D9 来自「是否新增用户管理模块」讨论）

| # | 问题 | 决定 |
| --- | --- | --- |
| D1 | `/admin` 接线 | **A 独立 Vite 入口**（首包增量 0B） |
| D2 | 申诉入口 | **A**：封禁用户登录得 403 + 无会话 `POST /api/appeals`（恒 202，IP 限流 3 次/天） |
| D3 | 处罚阶梯与私信 | 禁言 24h/7d、封禁 30d/永久；`dm_message` 举报本轮**只处罚/驳回、不撤回内容**（`direct_messages.admin_removed` 放 V1.2-6） |
| D4 | Argon2id 并发 | 并发 2 / 排队 16 / 超时 3s → 429 `rate_limited` |
| D5 | 代理与压测 | 生产 `GS_TRUST_PROXY=loopback, linklocal, uniquelocal` + api 端口只绑 127.0.0.1 / 不发布；压测只打本机 Docker |
| D6 | 现有 `AdminSliceIdSheet` | 保留不动（仅 local 模式可用）；后台新增独立指派页 |
| D7 | 公告 / 批量通知 | **不进 V1.2-7**，归 V1.3-1（见 §6） |
| D8 | 强制下线 / 违规资料重置 | **强制下线纳入 V1.2-7**（模块「用户」，`POST /api/admin/users/:id/logout`）；违规资料重置归 V1.3-1（见 §6） |
| D9 | 私信查看边界 | **仅被举报单条、无上下文、每次查看写 `view_report_target` 审计**；不做任何实时或全量对话监控；管理员**永不**能设置用户密码 / 换绑凭证（用户走 OTP 自助） |

## 6. 后续里程碑（V1.3-1，本轮只登记不实现）

| 项 | 极简设计 | 为什么不放进 V1.2-7 |
| --- | --- | --- |
| 公告 / 批量通知 | 新表 `admin_announcements(id, title, body, starts_at, ends_at, created_at)` + 公开 `GET /api/announcements/active`；外壳显示一条横幅，已读存本机。**零扇出、不改 `notifications.kind`**（其 CHECK 在 `0004_social.sql:123` 无 `system`） | 内测前才有真实受众；ROADMAP 模块 5 本就把它与「举报回执」放在上线合规项 |
| 举报结果回执 | 处置 `resolve` 后向举报人写一条 `notifications(kind='system')`（需扩 CHECK），同事务 `onCommit publishRealtime('notify')` | 同上 |
| 违规资料重置 | `POST /api/admin/users/:id/profile-reset`：昵称回默认、清头像，审计 `profile_reset`；不做通用资料编辑、不改密码 / 凭证 | 需要与昵称配额、敏感词、头像对象清理一并设计；内测期出现频率低 |

## 7. 两阶段额度拆分执行计划（2026-12-01 补充）

> 目标：将 `V1.2-7` 全量工作按「**第 1 次任务 `V1.2-7a` 约占 5h 额度的 25%** + **第 2 次任务 `V1.2-7b` 用下一个完整 5h 额度收官封版**」切为两次零半成品、各自独立可提交的闭环任务。

### 7.1 第 1 次任务：`V1.2-7a` · 后端安全加固 + 管理后台数据层与 `/api/admin/**` API 闭环（目标消耗 ~25% 额度）

- **范围（对应 §4 坐标表 #1–#12、#16 中 API 测试、#18 中 api 安全参数与 `.dockerignore`、#19 中数据契约）**：
  1. **契约与迁移**：新建 `docs/data/v1.2-7-admin.md` 并登记到 `docs/DATA.md` 索引；新建 `server/migrations/0007_admin.sql`（`reports` 工单列与部分索引、`admin_penalties` 一人一 active 部分唯一索引、`admin_appeals` 一罚一 pending 部分唯一索引，按 `LEARNING.md §2` 补齐中文设计注释）。
  2. **底座安全加固（收口 `code-v1.2-1` M-1 / L-3）**：`config.ts` 新增 `trustProxy` 与 Argon2 并发三参；新建 `security/semaphore.ts` 并包裹 `password.ts` 的哈希/验密入口（2 并发 / 16 排队 / 3s 超时 → 429 `rate_limited`）；`app.ts` 接入 `config.trustProxy` 并 redact `req.body.note/reason`；`session.ts` `isSecureRequest` 改为 `req.protocol === 'https'`；`docker-compose.yml` 将 `api` 端口绑 `127.0.0.1`、透传 `GS_TRUST_PROXY` 与 Argon2 参数，并补根目录 `.dockerignore`。
  3. **管理后台服务、路由与全局处罚拦截**：`publisher.ts` 补 `queueRealtimeKick`；新建 `services/admin.service.ts` 与 `routes/admin.ts`（含 `stats`、6 类举报目标聚合队列与详情含 `meet_message` 及受控媒体读取 `GET /api/admin/media/:source/:id`、处置三分支 `dismiss/remove/penalty`、用户详情与强制下线 `logout`、处罚创建/解封/列表、申诉列表/裁决、迁入 `/api/admin/slice-id`、用户端无会话 `POST /api/appeals` 恒 202、猜口令 10 次/分限流）；`signal.shared.ts` `requireActiveUser` 挂 mute/ban 403 拦截，`routes/auth.ts` `issueSessionForReply` 挂封禁登录拦截。
  4. **纯后端快验（省流关键：不改 `src/` 前端、不跑 Playwright 浏览器、不开子智能体审查）**：新建 `tests/api/trust-proxy.api.test.ts`、`tests/api/argon2-limit.api.test.ts`、`tests/api/admin.api.test.ts`；重建 `api` 容器后执行 `pnpm typecheck && pnpm lint && pnpm test && pnpm test:api` 全绿即更新 `STATUS.md` / `HANDOFF.md` 并本地 `git commit`（约 10–12 轮工具调用，稳控在 ~25% 额度内）。

### 7.2 第 2 次任务：`V1.2-7b` · `/admin/` 独立多入口前端 + 备份与双路压测 + 合并终审与 `V1.2` 封版（独立 5h 额度）

- **范围（对应 §4 坐标表 #13–#15、#16 中 `admin.spec.ts`、#17、#18 中 `test:rt` profile、#19 收尾文档）**：
  1. **独立入口最小后台 UI（主站首包 0B 增量）**：`vite.config.ts` 配置 `input: { main: 'index.html', admin: 'admin/index.html' }`；实现 `admin/index.html` 与 `src/admin/**`（解锁门 + 左栏响应式布局 + 举报队列与详情面板含图文/视频/贴纸 Blob 预览与单条私信审计提示 + 用户处罚/解封/强制下线 + 申诉裁决 + 靓号指派 + 二次确认）；补 `src/admin/lib` 单测并更新 `tests/unit/bundle-budget.test.ts`（断言主站首包零增量、无 `VITE_ADMIN` 泄漏、报告 `admin` gzip 体积）。
  2. **备份校验与双路并发性能压测**：实现并实跑 `server/scripts/backup.sh`（`pnpm ops:backup`，含临时库真恢复校验）、`server/src/scripts/perf-core.ts`（`pnpm perf:core`，10→25→50 VU，核心读写 P95 < 300ms、Argon2 P95 < 600ms、RSS < 400MB，产出 `reports/perf-v1.2-7.md`）、`server/realtime-gateway/tests/rt-load.mjs` + compose `ops` profile（`pnpm test:rt`，200 WS 建连 + 推送延迟 P95 + 4008 慢消费 + 1001 优雅停机 + 4001 封禁踢线，产出 `reports/perf-v1.2-7-rt.md`）。
  3. **全栈 E2E、统一对抗审查与 `V1.2` 阶段封版**：新建 `tests/e2e/admin.spec.ts`；单开 1 个独立上下文 `code-reviewer` 对 `V1.2-7a + V1.2-7b` 全量改动做一次性对抗审查（产出 `reviews/code-v1.2-7.md`）；跑通 `pnpm test:e2e:api` + `V1.2` 封版全量 `pnpm test:e2e`（低负载 + `caffeinate -i`），产出 `reports/test-v1.2-7.md`，归档 `docs/LEARNING.md §5`（`V1.2-7` 研读卡），收束 `STATUS.md` / `HANDOFF.md` 并本地 `git commit`。
