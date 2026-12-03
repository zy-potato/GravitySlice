# HANDOFF.md — 会话交接（每次会话结束前由负责人更新，新会话先读这里）

> 当前接棒：**无（`V1.3-3` 已于 2026-12-03 结项）**；下一棒 **`V1.3-4`**（广场四列频道与 6 内容分区解耦 / 独立搜索热榜页 / `/admin/` 运营数据大屏 `admin_daily_metrics` / 分享卡视觉精修），详案见 [V1.3-PRODUCT-ITERATION.md](V1.3-PRODUCT-ITERATION.md) 与 `docs/STATUS.md` 第三段。
>
> **2026-12-03 · Claude Code 结项 `V1.3-3`（接 Antigravity 中断的审查返工）**
> - 接手时工作区 H-1 返工改到一半（5 处 `*Now` 已改名但调用点未接回，`typecheck` 不过）：补齐外层门禁包装，续接只调内层，修复「升级后二次弹登录」。
> - 三项阻塞全部关闭：code High（退避窗口 30m→**120m**，单测/API 补第 9/10/11 次）、design H-1、H-2；复审结论已追加到两份审查报告末尾。
> - 门禁：`typecheck`/`lint` 0 错；`pnpm test` 62 组 1,158 过/11 跳；api 首包 < 150KB（预算单测 4/4，余量 < 1KB 见遗留 M-4）；`pnpm test:api` 14 组 73 过/1 跳；`test:e2e:local` 首轮因宿主机休眠 146 例超时，受影响 20 个 spec 用 `caffeinate` 复跑 409 过/0 败；`test:e2e:api` 17/17；`smoke` 62/62。报告 [reports/test-v1.3-3.md](../reports/test-v1.3-3.md)。
> - 中/低项 10 条记入 `docs/STATUS.md` 遗留小项（`V1.3-4` 顺手修：找回密码 SMTP 时序侧信道 M-2 上线前必修；首包余量 M-4 动首屏前先腾挪）。
> - **提醒**：长跑 E2E 请用 `caffeinate -is` 包裹，防止 Mac 休眠造成批量超时假失败。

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

## 二、`V1.3-3` Step 3–5（Claude Code 2026-12-02 ~ 12-03 已完成）

Step 3 前端（一步直登 / 忘记密码 / 三步改密 / 全局 `requireRegistered` 续接 / 双选「发起」/ 第 7 切片）、Step 4 单测 + API + E2E 底座（`enterAsRegistered`、`openEmitSignal`、`openComposePost`、`guest-readonly` 三层用例）、Step 5 双审与全量门禁均已完成，细节见 `docs/STATUS.md` 与 [reports/test-v1.3-3.md](../reports/test-v1.3-3.md)。

## 三、未完成与提醒

- 本次仅做本地 `git commit`，**未执行 `git push`，也未操作线上香港服务器**（严守红线）。
- 本机 Docker 栈全部容器均 `healthy`（`api` 已运行 `0010_v13_3_slice_other.sql`）；严禁双工具同时操作 `docker compose` 或 Playwright。
- 工作区外部工具生成物（`.claude/`、`.codegraph/`、`.codex/`、`.cursor/`、`.vscode/`）保持隔离未提交；严禁读取或提交 `.env`。
