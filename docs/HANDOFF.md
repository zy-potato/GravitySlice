# HANDOFF.md — 会话交接（每次会话结束前由负责人更新，新会话先读这里）

> 当前接棒：**Claude Code（接力完成 `V1.3-3` 剩余 Step 3–5）**。
> Antigravity 已于 2026-12-02 完成 `V1.3-3` **Step 1（唯一契约 + 0010 迁移）**与 **Step 2（共享层 + `local` 内存实现 + `HttpApi` + 独立后端全套落地 + 第 7 切片令牌/图标/短语 + Docker `api` 重建）**并本地提交。
> **严守零契约漂移**：Claude Code 接力前必读 [docs/data/v1.3-3-auth-guest-slices.md](data/v1.3-3-auth-guest-slices.md)（本轮唯一契约事实来源）、`CLAUDE.md`、`docs/COLLABORATION.md` 与本文件；严禁通读 `src/data/store.ts` 或整份 `docs/DATA.md`。

> **2026-12-02 晚 · Claude Code 接力进度（额度耗尽中断，本地 WIP 提交）**
> - **Step 3 已完成**：`PasswordLogin` 一步直登 + `ForgotPassword`（同 AuthDrawer 懒块）；`PasswordRow` 三步改密（`password-old`）；`ShellContext` 新增 `requireRegistered` / `isRegistered` / `openComposeMenu` / `openPostComposer`；`AppRoot` 全局登录抽屉与续接（原地升级续接任何动作，换账号只续接外壳级动作）；`dataMode.ts` 全局 `auth_required` 兜底；懒加载 `ComposeActionSheet`；广场 `openComposer` 路由触发器；附近举手、点赞收藏、评论/回复/评论赞、关注、举报拉黑、草稿续写、编辑资料全部接入游客拦截；`DESIGN.md §1.4/§5.2` 第 7 切片。api 首包 **148.98KB gzip**（< 150KB）。
> - **Step 2 遗漏已修**：① `requireRegisteredVisitor` 误拦演示访客（本机演示伙伴失效）→ 放行演示访客；② 演示信号 `farCount` 须为切片数倍数，7 切片后缺省值抛错 → 近 35 / 远 14（每切片 5 / 2）；③ 游客 `updateProfile` local 与 server 均未拦 → 补 `auth_required`。
> - **契约问题待审**：直登退避 30 分钟档不可达（5/5/5/15 分钟锁后第 10 次失败必在第 5 次 30 分钟之后，滑出窗口），需 code-reviewer 判定是否加长窗口。
> - **Step 4 单测已完成**：`pnpm test` 1157 过 / 11 跳（PBKDF2 用例在高负载下偶发超时，单跑通过）；新增 `tests/support/auth-helper.ts`、`tests/unit/guest-readonly.contract.test.ts`，重写 `password.contract.test.ts`；8 条「游客写 → 合并」用例已不可达，`it.skip` 退役并注明原因。
> - **Step 4 未完成**：① API 测试：已加 `createRegisteredClient`，plaza / signals 已切换；仍需改 `signals.api` 609–625 行旧密码登录、重写 `password.api.test.ts`、修 realtime / social / media-video / account / argon2-limit 失败，并新增 `guest-readonly.api.test.ts`（上一次 `pnpm test:api`：28 失败 / 41 过）；② E2E：qa-engineer 改到一半被中止（`tests/e2e/**` 有未完成改动，`settings.spec.ts` 有未用变量），需重新派活。
> - **Step 5 未开始**：code-reviewer + design-reviewer 双审、全量门禁、STATUS / LEARNING §5 / reports。

---

## 一、`V1.3-3` 已完成部分（Step 1 & Step 2，Antigravity 2026-12-02 已交付）

### Step 1 · 唯一契约与数据库迁移
- **契约文档**：新增 [docs/data/v1.3-3-auth-guest-slices.md](data/v1.3-3-auth-guest-slices.md)，并在 [docs/DATA.md](DATA.md) 顶部索引登记。
- **数据库迁移**：新增 [server/migrations/0010_v13_3_slice_other.sql](../server/migrations/0010_v13_3_slice_other.sql)，以幂等 `DO $$` 动态重建全库全部 5 张表的 `slice CHECK` 约束（`signals`、`meet_rooms`、`posts`、`user_meetups`、`rec_funnel_daily`），纳入第 7 切片 `'other'`。

### Step 2 · 共享层、双适配器（`local` + `HttpApi`）与独立后端
1. **共享类型与适配层（`DataApi` 维持 89 方法不变）**：
   - [src/data/constants.ts](../src/data/constants.ts)：`SliceKey`/`SLICES` 新增 `'other'`（「其他」，`order: 7`）；`AuthCodePurpose` 移除 `'password_login'`、新增 `'change_password'` 与 `'reset_password'`；`AccountField` 新增 `'oldPassword'`；`PASSWORD_LOGIN_BACKOFF_WINDOW_MS = 30m`；移除 `startPasswordLogin`/`completePasswordLogin`，替换为 `loginWithPassword(PasswordLoginInput): AuthenticateResult` 与 `resetPassword(ResetPasswordInput): void`；`SetPasswordInput` 新增可选 `oldPassword?: string`；`SendAuthCodeInput` 新增 `account?: string`（`provider` 可选以支持 `reset_password`）。
   - [src/data/api.ts](../src/data/api.ts)、[src/data/client.ts](../src/data/client.ts)、[src/data/http/authAccount.ts](../src/data/http/authAccount.ts)、[src/data/http/index.ts](../src/data/http/index.ts)、[src/demo/partner.ts](../src/demo/partner.ts)、[src/app/dataMode.ts](../src/app/dataMode.ts)：全部同步 `loginWithPassword`（`POST /api/auth/password/login`）与 `resetPassword`（`POST /api/auth/password/reset`）；`dataMode.ts` 已把 `loginWithPassword`/`setPassword`/`resetPassword`/`sendAuthCode(reset_password)` 纳入 401 豁免且把 `loginWithPassword` 纳入会话轮换。
2. **`local` 内存实现与演示数据**：
   - [src/data/store.ts](../src/data/store.ts)：
     - 实现一步直登 `loginWithPassword`（30m 窗口 5/8/10 次指数退避锁 5/15/30m、常量时间占位哈希、零 PII `system` 安全通知）；
     - 升级 `setPassword`（首次设密走 `set_password`；已设密强制先核验 `oldPassword` 且有 15m/5 次锁且错旧密不耗 OTP、禁与旧密相同、走 `change_password` OTP、发 `system` 安全通知）；
     - 实现 `sendAuthCode(reset_password)` 与 `resetPassword`（接受引力号/邮箱/手机，严格防账号存在性枚举，重置后发 `system` 安全通知）；
     - 新增 `requireRegisteredVisitor`，对所有业务写接口（含 `updateVisitorName`/`emitSignal`/`collapseSignal`/`extendSignal`/`respond`/`withdrawResponse`/`accept`/`decline`/`sendMeetMessage`/`leaveMeetRoom`/`report`/`block`/`unblock`/`wishBuddy`/`removeBuddy`/`createPost`/`editPost`/`deletePost`/`setPostLike`/`setPostFavorite`/`submitPostFeedback`/`createComment`/`deleteComment`/`setCommentLike`/`followUser`/`unfollowUser`）拦截游客抛 `DataError('请先登录正式账号', 'auth_required')`；`recordPostView` 游客静默 no-op。
   - [src/demo/phrases.ts](../src/demo/phrases.ts)：补齐 `'other'` 演示短语。
3. **独立后端（`server/`）**：
   - [server/src/app.ts](../server/src/app.ts)：`CODE_TO_STATUS.auth_required = 403`；`pino.redact` 追加 `req.body.oldPassword`、`req.body.account`。
   - [server/src/services/signal.shared.ts](../server/src/services/signal.shared.ts)：`UserRow` 增加 `is_registered`，`requireActiveUser` 支持 `{ write, registered }`，`requireWritableUser` 与新增 `requireRegisteredUser` 均对游客抛 `403 auth_required`「请先登录正式账号」。
   - [server/src/services/plaza.service.ts](../server/src/services/plaza.service.ts)、`comment.service.ts`、`social.service.ts`、`signal.service.ts`、`meet.service.ts`、`safety.service.ts`、`suggestSignal.service.ts`：全部自清理/写入口改用 `requireRegisteredUser`（禁游客、允许禁言自清理）；`recordPostView` 游客静默 no-op；`suggestSignal.service.ts` 规则与 LLM 提示词纳入 `'other'`。
   - [server/src/services/account.service.ts](../server/src/services/account.service.ts)、[server/src/routes/auth.ts](../server/src/routes/auth.ts)、[server/src/mailer/index.ts](../server/src/mailer/index.ts)、[server/src/scripts/seed-local-dev.ts](../server/src/scripts/seed-local-dev.ts)：
     - 完整落地 `POST /api/auth/password/login`（Redis ZSet 指数退避锁 + IP 喷洒锁 + Argon2id 信号量 + 封禁前置 + 事务内 `emitSystemNotification`）、`POST /api/auth/password/set`（首次设密 vs 三步改密 + 踢其他设备会话 + 安全通知）、`POST /api/auth/codes (reset_password)` + `POST /api/auth/password/reset`（严格防枚举 + 踢出全部会话含 `gs:rt:kick` + 安全通知）；
     - `PATCH /api/visitors/me` 拦截游客返回 `403 auth_required`；`seed-local-dev.ts` 补齐 `'other'`。
4. **第 7 切片基础视觉静态资源（已先就位以保持 `src/components` 编译净）**：
   - [src/styles/index.css](../src/styles/index.css)（`--slice-other`: 浅 `#7d6b8a` / 深 `#a694b5`）、[src/components/slices.ts](../src/components/slices.ts)、[src/components/slice-icons.ts](../src/components/slice-icons.ts)、[src/components/emit-phrases.ts](../src/components/emit-phrases.ts)。

### 已跑通验证（Step 1 & Step 2）
- `pnpm --filter @gravityslice/server typecheck`：**0 错**
- `pnpm server:build`：**成功**（`dist/index.mjs` 747.3KB）
- `pnpm exec eslint server/src src/data src/demo src/components/slices.ts src/components/slice-icons.ts src/components/emit-phrases.ts src/app/dataMode.ts`：**0 错 0 警**
- `docker compose up -d --build --wait api`：容器 `gravityslice-api-1` **healthy**，已自动执行 `0010_v13_3_slice_other.sql`
- 真实容器回归 `pnpm test:api tests/api/launch.api.test.ts tests/api/v13-2-ops-curation.api.test.ts tests/api/recommend.api.test.ts`：**3 组 12/12 全过**

---

## 二、待 Claude Code 接力完成的剩余任务（Step 3–5）

> **当前刻意留待 Step 3–4 改造的编译点**（仅以下 7 个文件含旧 `startPasswordLogin`/`completePasswordLogin` 或 6 切片类型引用，其余全部已绿）：
> 1. 前端 1 处：`src/app/me/PasswordLogin.tsx`（Step 3 直接重写为一步直登 + 忘记密码入口）
> 2. 测试 6 处：`tests/fixtures/virtual-users.ts`（补 `'other'`）、`tests/unit/identity.test.ts`、`tests/unit/http.adapter.test.ts`、`tests/unit/password.contract.test.ts`、`tests/api/password.api.test.ts`、`tests/api/signals.api.test.ts`

### Step 3 · 前端 UI 与交互（严守 `docs/data/v1.3-3-auth-guest-slices.md §4` 与 `< 150KB gzip` 首包预算）
1. **账号密码 UI**：
   - `src/app/me/PasswordLogin.tsx`：重构为**引力号 + 密码一步直登**（调 `data.loginWithPassword`，成功后走 `onAuthenticated`），保留游客合并选项与密码明文清理；底部增加「忘记密码？」入口（`data-testid="auth-forgot-password"`）。
   - `src/app/me/AuthDrawer.tsx`（可拆子组件 `src/app/me/ForgotPassword.tsx`，留在 `AuthDrawer` 懒块内，首包 0B 增量）：支持输入引力号/邮箱/手机 → 发送 `reset_password` 验证码（`data.sendAuthCode({ purpose: 'reset_password', account })`，提示统一中立文案防枚举）→ 两次输入新密码确认一致 → `data.resetPassword({ account, code, password })` → 提示「密码已重置，请使用新密码登录」并回到登录态。
   - `src/app/settings/PasswordRow.tsx`：副标题改「引力号 + 密码登录」；`account.hasPassword === true` 时展示三步改密表单（`data-testid="password-old"` 旧密码 → 新密码 + 二次确认一致 → 选已绑定方式发送 `purpose: 'change_password'` 验证码 → `data.setPassword(account.id, { identityId, code, password, oldPassword })`，精准聚焦 `err.field === 'oldPassword'`）；首次设密保持无旧密码 + `purpose: 'set_password'`。
2. **游客全局写拦截与登录后自动续接**：
   - `src/app/shell/ShellContext.ts` & `src/app/shell/AppRoot.tsx`：提供 `requireRegistered(action: () => void, hint?: string)`；游客调用时暂存 `pendingActionRef` 并打开全局懒加载 `AuthDrawer`（复用 `src/app/lazySheets.ts`），登录/升级成功后自动执行暂存回调并停留在原页；同时在写接口捕获到 `DataError` `code === 'auth_required'` 时也优雅拉起同一登录抽屉。
   - 接入全部游客受限入口：附近页举手/回应、广场页发帖/点赞/收藏/转信号/负反馈/关注、帖子详情页点赞/收藏/评论/回复/评论赞/关注/举报、个人主页关注/私信/拉黑、草稿箱等（确保游客仍可畅通浏览、搜索、**分享/复制链接/生成二维码分享卡**、看合规页与申诉页、切主题/减弱动效）。
3. **全局双选「发起」Action Sheet**：
   - 新增懒加载组件 `src/app/shell/ComposeActionSheet.tsx`（登记至 `src/app/lazySheets.ts`，由 `AppRoot` 经 `LazySheet` 挂载，守护 `< 150KB gzip` 首包）；
   - `AppShell.tsx` 手机底栏 / 平板图标栏 / 桌面侧栏唯一信号橙「发起」按钮（保留 `name="发起"`）点击打开双选面板（支持 `Esc` 关闭与焦点回归）：
     - `data-testid="compose-action-signal"`：「发起信号」·「此刻下楼约个局 · 1–3 小时自动消失」→ `requireRegistered(() => openEmitDrawer())`；
     - `data-testid="compose-action-post"`：「发广场帖子」·「图文 / 短视频 / 学习与生活分享」→ `requireRegistered(() => openPlazaComposer())`（在 `/plaza` 原地打开 `PostComposer`，其他路由跳转 `/plaza` 并通过一次性触发器自动打开 `PostComposer`）。
4. **文档同步**：`docs/DESIGN.md §1.4` 补齐 `--slice-other` 令牌与第 7 切片图标说明；核验 `SliceBar` 在 375px / 1280px 浅深色下 7 切片显示与无横向溢出。

### Step 4 · 单测、API 测试与 E2E 底座改造及全量收口
1. **单测与契约测试（`tests/unit/` + `tests/support/`）**：
   - 新增 `tests/support/auth-helper.ts`（纯契约 `makeRegisteredVisitor`，零生产后门）；升级 `tests/support/contract-suite.ts`、`tests/support/posts-impl.ts` 与受影响的业务单测使用正式账号，补齐 `tests/fixtures/virtual-users.ts` 的 `'other'`；
   - 重写 `tests/unit/password.contract.test.ts`（一步直登、指数退避锁、安全通知、三步改密错旧密不耗 OTP、忘记密码防枚举），更新 `identity.test.ts` / `http.adapter.test.ts` / `account.contract.test.ts`（游客写被拒 + 升级后可写）；
   - 新增 `tests/unit/guest-readonly.contract.test.ts`（全量游客写 `auth_required` + 全量只读放行 + 第 7 切片 `other`）。
2. **真实容器 API 集成测试（`tests/api/`）**：
   - 在 `tests/api/helpers.ts` 抽 `createRegisteredClient(env, opts)`，更新 `signals` / `plaza` / `realtime` / `media-video` / `social` / `account` API 测试；
   - 升级 `tests/api/password.api.test.ts`（覆盖一步直登+安全通知+退避锁、三步改密+踢其他会话、忘记密码防枚举+全踢线）；
   - 新增 `tests/api/guest-readonly.api.test.ts`（真 PG + Redis 校验游客全写 403 `auth_required`、只读 200、第 7 切片 `other` 读写与漏斗）。
3. **E2E 测试底座与 40 个 Spec 收口（`tests/e2e/`）**：
   - 在 `tests/e2e/helpers.ts` 保留 `enter(page)` 作为游客进入，新增 `enterAsRegistered(page, opts?)`（首屏走真登录注册抽屉，满足 `assertPrivacy`）、`openEmitSignal(page)`、`openComposePost(page)`；
   - 按三桶收口全部 40 个 spec（纯只读/游客/后台保持 `enter`；历史写流程桶切 `enterAsRegistered` + `openEmitSignal`；重点更新 `settings.spec.ts`、`account.spec.ts`、`nav-shell.spec.ts`、`emit-signal.spec.ts`、`api-smoke.spec.ts`、`realtime-api.spec.ts`、`video-api.spec.ts` 并新增 `tests/e2e/guest-readonly.spec.ts`）。

### Step 5 · 独立双审、全量验收与结项提交
- 按 `CLAUDE.md` 高风险档位派独立 `code-reviewer`（审查防枚举/退避锁/会话吊销/游客 403 完整性/零 PII/首包 `< 150KB`）+ `design-reviewer`（审查双选面板/三步改密/忘记密码/第 7 切片 375 & 1280 浅深色），阻塞问题最多返工一轮。
- 必跑全量验收门禁（跑 E2E 前确认 `uptime` < 25 且无其他 Playwright 进程）：
  - `pnpm typecheck && pnpm lint && pnpm test`
  - `VITE_DATA_MODE=api pnpm build`（守首包 `< 150KB gzip`）
  - `pnpm test:api`
  - `pnpm test:e2e:local && pnpm test:e2e:api && pnpm test:e2e:smoke`
- 收尾更新 `docs/STATUS.md`、`docs/HANDOFF.md`、`reports/test-v1.3-3.md`、`docs/LEARNING.md §5`（补充 `V1.3-3` PG CHECK 约束幂等迁移、Redis ZSet 指数退避锁、Argon2id/防枚举/全会话踢线研读卡），并执行本地 `git commit`（**严禁擅自 `git push` 或操作线上服务器**）。

---

## 三、未完成与提醒

- 本次仅做本地 `git commit`，**未执行 `git push`，也未操作线上香港服务器**（严守红线）。
- 本机 Docker 栈全部容器均 `healthy`（`api` 已运行 `0010_v13_3_slice_other.sql`）；严禁双工具同时操作 `docker compose` 或 Playwright。
- 工作区外部工具生成物（`.claude/`、`.codegraph/`、`.codex/`、`.cursor/`、`.vscode/`）保持隔离未提交；严禁读取或提交 `.env`。
