# GravitySlice V1.3-3 独立对抗代码审查报告（2026-12-03）

> 审查基线：`8c00a15` 至当前工作区 `git diff 8c00a15`｜审查方：独立 `code-reviewer`  
> **裁定结论：需返工**（检出 **1 项 High 阻塞**，另有 4 项 Medium、4 项 Low；无泄露坐标/密码/明文令牌/PII 漏洞，仅需完成 High 项最小修改并同步契约与单测/API 测试后复核即可合并）。

---

## 一、已核验通过的核心防线

- **一步直登与账号密码安全**（`server/src/services/account.service.ts`、`server/src/routes/auth.ts`、`server/src/security/password.ts`）：
  - `loginWithPassword` 对「引力号不存在 / 未设密码 / 密码错误」均走虚拟 Argon2id 耗时核验并统一返回 `401 unauthorized` (`field: 'password'`, `引力号或密码错误`)；`assertNotBanned` 严格前置在重哈希、游客合并与旧会话吊销之前；成功登录与改密/重置均写零 PII `system` 安全通知。
  - `setPassword` 已设密模式先校验 `oldPassword`（独立 15 分钟 5 次锁）且不消耗 `change_password` OTP；成功后保留 `currentSessionTokenHash` 并逐会话吊销其余设备 + 广播 `gs:rt:kick`。
  - `resetPassword` 支持引力号/邮箱/手机，对不存在账号返回中立 `200 { maskedTarget: '已绑定邮箱或手机号', cooldownSeconds: 60 }`；成功后吊销用户全部会话并经 `gs:rt:kick` 踢线。
- **日志脱敏与数据迁移**（`server/src/app.ts:111-113`、`server/migrations/0010_v13_3_slice_other.sql`）：
  - `pino.redact` 已追加 `req.body.oldPassword`、`req.body.account`；`CODE_TO_STATUS.auth_required = 403`。
  - `0010_v13_3_slice_other.sql` 按 `pg_constraint` 动态幂等重建全部 5 张含 `slice` CHECK 约束的表（`signals`、`meet_rooms`、`posts`、`user_meetups`、`rec_funnel_daily`），全库无遗漏表或误删约束风险。
- **游客 403 只读边界与前端拦截**：
  - `signal.shared.ts` 将 `requireWritableUser` 与新增 `requireRegisteredUser` 统一收敛到 `403 auth_required`（「请先登录正式账号」），全业务写接口（信号/回应/接头/广场/评论/点赞/收藏/关注/举报拉黑/搭子/AI转信号/媒体上传/`PATCH /api/visitors/me`/`PATCH /api/account/profile`）均已拦截游客且保留禁言用户的自清理能力；`recordPostView` 对游客静默 204 no-op。
  - 前端 `AppRoot` / `PasswordLogin` / `ForgotPassword` / `PasswordRow` / `dataMode.ts` 正确豁免登录/改密/找回 `401`、按 `visitorId` 区分原地升级与跨账号续接、提交即清空密码状态；`ComposeActionSheet` 与 `ForgotPassword` 均留在懒加载分块内。

---

## 二、问题清单与修改建议

### High（阻塞 — 需本轮返工修复）

1. **直登指数退避锁统计窗口（`30m`）小于累计锁定时长（`45m`），导致第 9 次与 `≥10` 次 30 分钟档串行不可达且阶梯重置**
   - **位置**：`src/data/constants.ts:685`、`server/src/services/account.service.ts:575-603, 610-615`、`src/data/store.ts:1194-1236`、`docs/data/v1.3-3-auth-guest-slices.md` §1.2
   - **根因**：在串行等待锁到期后重试的路径下：`t=0` 第 5 次失败锁 5m → `t=5m` 第 6 次锁 5m → `t=10m` 第 7 次锁 5m → `t=15m` 第 8 次锁 15m 至 `t=30m`。到 `t=30m` 下一次检查时，`zremrangebyscore(..., '-inf', nowMs - 30m)` / `ts > nowMs - 30m` 将 `t=0` 的前 5 次失败全部滑出窗口，`failCount` 从 8 骤降回 3。这不仅使契约要求的第 9 次（15 分钟档尾部）与 **第 ≥10 次 30 分钟档在正常串行路径下数学不可达（死代码）**，还令退避阶梯每 30 分钟重置回 2 次无锁重试；`tests/unit/password.contract.test.ts:150-177` 与 `tests/api/password.api.test.ts:227-271` 也因此止步于第 8 次而未覆盖 30 分钟档。
   - **明确窗口建议与最小修法**：**建议改为 `120 分钟（2 小时）`**（而非 `60m`）。原因：从第 5 次到第 10 次累计强制锁定时间为 `5 + 5 + 5 + 15 + 15 = 45` 分钟，加上第 10 次锁定本身 30 分钟共 `75` 分钟；若窗口仅 `60m`，只要前 4 次与第 5 次之间存在 15 分钟以上自然重试间隔，t=60m 时前 4 次仍会滑出窗口导致降档。`120m` 可完整覆盖「45m 攀升 + 30m 锁定 + 45m 人类重试间隔」全周期。
     1. `src/data/constants.ts:685`：`PASSWORD_LOGIN_BACKOFF_WINDOW_MS = 120 * 60 * 1000`（同步 `constants.ts:682`、`account.service.ts:575`、`store.ts:1194` 注释）。
     2. `docs/data/v1.3-3-auth-guest-slices.md` §1.2：将「统计窗口 30 分钟」更新为「统计窗口 120 分钟（2 小时）」。
     3. 同步更新 `tests/unit/password.contract.test.ts:106, 150-177` 与 `tests/api/password.api.test.ts:227-271`：校验新窗口常量，并补测第 9 次（15m）、第 10 次（30m，`请 30 分钟后再试`）及 120 分钟窗口期满后解锁。

---

### Medium（不阻塞合并，记入 `docs/STATUS.md`「遗留小项」后续收口）

1. **`resetPassword` 先消耗 OTP 后再校验「不能与引力号相同」及冷静期，邮箱找回撞引力号时会误毁有效验证码**
   - **位置**：`server/src/services/account.service.ts:2127-2138` vs `src/data/store.ts:5770-5784`
   - **根因**：前端用邮箱/手机找回时客户端未知 `slice_id`，`validatePassword(password, null)` 会放行；服务端 `verifyAndConsumeOtp`（第 2128 行）先原子 `DEL` 销毁了 OTP，随后第 2135 行才校验 `validatePassword(input.password, found.user.slice_id)` 并抛 400，迫使用户等待 60 秒重发；与 `store.ts` 及 `tests/unit/password.contract.test.ts:384-392`「验证码不被消耗」口径也不一致。
   - **修法**：在 Redis Lua 新增或扩展只读校验模式（或先校验后消费），确保 OTP 匹配后先完成 `slice_id` 与 `pending_deletion` 检查再删除 OTP。

2. **忘记密码发码接口存在 SMTP 异步等待时序差（防枚举侧信道）**
   - **位置**：`server/src/services/account.service.ts:1080-1091`
   - **根因**：当目标账号存在且有可用绑定邮箱时，`sendAuthCode({ purpose: 'reset_password' })` 会 `await dispatchOtp(...)` 等待外网 SMTP 握手与发信（百毫秒至秒级），而账号不存在时跳过 `dispatchOtp`（约 1–2ms），攻击者可通过响应耗时的显著差异间接推断账号是否存在。
   - **修法**：对 `reset_password` 改为异步队列/不阻塞响应地投递邮件（`void dispatchOtp(...).catch(...)` 并记录脱敏告警日志）。

3. **双端游客边界微差异：`store.ts` `sendDirectMessage` 仍抛 `forbidden`、`settings` 三接口未收紧为 `requireRegisteredUser`**
   - **位置**：`src/data/store.ts:3521-3523, 6308`、`server/src/services/dm.service.ts:1010-1013`、`server/src/services/notification.service.ts:508`、`server/src/services/plaza.service.ts:971`
   - **根因**：① `server` 端 `sendDirectMessage` 已改走 `requireWritableUser` 抛 `403 auth_required`（「请先登录正式账号」），与契约 §2.2 一致；但 `local` 模式 `store.ts` 仍沿用 `resolveDirectPeerCheck` 抛 `forbidden`（「升级正式账号后才能发私信」）。② `PATCH /api/notifications/settings`、`PATCH /api/privacy/settings` 仍用 `requireActiveUser`，允许游客在 PG 写入设置行；`PATCH /api/dm/policy` 对游客抛 `forbidden` 而非 `auth_required`。
   - **修法**：确认业务是否允许游客修改推荐个性化开关后，把 `sendDirectMessage`（local）、`setDmRequestPolicy`、`setNotificationSettings`（以及如不允许游客落库的 `setPrivacySettings`）统一对齐为 `auth_required` 或在契约中明文豁免。

4. **前端首包余量收窄至 `< 1 KiB`（`149.05 KiB / 150 KiB`）**
   - **位置**：`src/app/shell/AppRoot.tsx`、`src/app/shell/ShellContext.ts`、`src/app/dataMode.ts`
   - **现状**：本次 `VITE_DATA_MODE=api pnpm build` 实测主站首包 JS gzip 为 **`152,628 B`（`149.05 KiB`）**，距 `150 KiB`（`153,600 B`）硬上限仅余 **`972 B`**。虽已达标，后续向 `AppRoot` / `ShellContext` 新增静态代码极易触顶，建议在 `V1.3-4` 将 `gate`/`resume` 或非首屏状态提示下沉进懒块以腾出余量。

---

### Low（顺手或后续迭代清理）

1. **`sendAuthCode(reset_password)` 与 `verifyAndConsumeOtp` 的 `unconsumedKey` 键名不对称**：`account.service.ts:1053` 传入 `reset:${accountKey}`，而 `account.service.ts:676` 删除的是 `${provider}:${resetHash}`；因 `otpCoolPurposeKey` 仍维持 60s 冷却，无安全影响，仅会保留 `gs:otp_cool_u:reset:*` 到 60s TTL 自然过期。
2. **`sendAuthCode(change_password)` 未设密前校验双端不一致**：`account.service.ts:1142` 对无密码账号拒绝 `change_password`（409），`store.ts` 未拦（且 `tests/unit/password.contract.test.ts:236` 依赖该宽松行为）。
3. **`AppRoot.tsx:367` & `PasswordLogin.tsx:27` & `app.ts:130` 细节**：`AppRoot.tsx` `resume` effect 禁用 `react-hooks/exhaustive-deps` 且未在 `AuthDrawer` 取消关闭时清空 `pending`（仅由成功回调触发故安全）；`PasswordLogin.tsx:27` 声明了未解构的 `open: boolean`；`server/src/app.ts:130` 可顺手补充通配脱敏 `'*.oldPassword'`。
4. **未完测试项提醒**：如 `docs/HANDOFF.md:67` 已标注，`tests/api/**` 与 `tests/e2e/**` 尚在改造收口中（本轮审查依规未运行 `test:api` 与 Playwright），待 High 返工与 Step 4 测试补齐后需跑通全量门禁。

---

## 三、本轮实测验证记录

| 检查项 | 命令 | 结果 |
| --- | --- | --- |
| 全量类型与规范 | `pnpm typecheck && pnpm lint` | **通过**（0 错误 / 0 警告） |
| 生产 API 首包构建 | `VITE_DATA_MODE=api pnpm build` | **通过**：首包 28 个 JS 分块合计 **`152,628 B`（`149.05 KiB` gzip）** `< 150 KiB`（CSS `14.36 KiB` gzip；`ComposeActionSheet` 懒块 `1.47 KB`、`AuthDrawer` 懒块 `8.99 KB` 未进首包） |
| 首包预算单测 | `pnpm exec vitest run tests/unit/bundle-budget.test.ts` | **4/4 通过** |

---

## 四、复审（2026-12-03，负责人只核对 High 修复 diff）

- **High-1 已关闭**：`PASSWORD_LOGIN_BACKOFF_WINDOW_MS = 120 * 60 * 1000`（`src/data/constants.ts`），`store.ts` 与 `account.service.ts` 均引用同一常量无硬编码；契约 §1.2 同步为 120 分钟。`tests/unit/password.contract.test.ts` 时间轴补第 9 次（15m）、第 10/11 次（30m）与窗口期满解锁；`tests/api/password.api.test.ts` 真 Redis 补第 9 次 15m、第 10 次 30m。`pnpm test` 与 `pnpm test:api` 全绿。
- **结论：通过（可合并）**。Medium 1–4 与 Low 1–3 记入 `docs/STATUS.md` 遗留小项。
