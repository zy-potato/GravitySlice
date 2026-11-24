# HANDOFF.md — 会话交接（每次会话结束前由负责人更新，新会话先读这里）

> 当前接棒：**待 Claude Code 接棒继续 `V1.0-2`（账号体系与不可改专属引力号）— 开发已完成，停在「测试 + 审查 + 四道验收」**。
> 新会话只需读：`CLAUDE.md` + `docs/COLLABORATION.md` + 本文件 + `docs/STATUS.md` 中 V1.0-2 那一行 + `docs/DATA.md §32`。其他文档按需查章节，不要整份通读。

## 当前位置（2026-11-24 14:00，Antigravity 交棒）

### 已完成（本地 commit：`V1.0-2 进行中：开发完成，待测试与审查`）
1. **契约**：`docs/DATA.md §32` 已落盘（引力号格式与 7 类靓号预留池、手机/邮箱规整脱敏与 SHA-256 哈希、13 个账号接口及错误文案、`VisitorPublic` 可选 `sliceId`/`avatarUrl` 兼容约定、`gs.accounts` 本机持久化、头像 IndexedDB 存储、游客合并本机归并）；`docs/DECISIONS.md` 追加 2026-11-24 V1.0-2 实现细则一行；`docs/STATUS.md` V1.0-2 状态改为「进行中」。
2. **数据层（backend-engineer 已交付并自测）**：
   - 新建 `src/lib/hash.ts`（纯 TS SHA-256）、`src/lib/sliceId.ts`（生成/校验/靓号判定）、`src/lib/auth.ts`（手机/邮箱规整、脱敏、哈希）。
   - `src/data/store.ts` 补齐 13 个账号方法 + `exportAccounts/importAccounts`；`src/data/index.ts` 导出 `exportLocalAccounts/restoreLocalAccounts`；`src/data/api.ts`、`src/data/site.ts`（site 模式：`getAccount` 降级 guest、`adminAssignSliceId` forbidden、其余写接口 `not_implemented`）、`src/demo/partner.ts` 透传。
   - 自测：platform-guard + store/rooms/posts/comments 契约 + ensure-local-viewer 共 304 过 16 跳；`eslint src/lib src/data src/demo` 零问题。
3. **前端（frontend-engineer 已交付并自测）**：
   - 新建 `src/app/me/{AuthDrawer,ProfileEditSheet,AccountSecuritySection,AdminSliceIdSheet,DeleteAccountSheet}.tsx`、`src/app/me/avatarMedia.ts`；改 `MePage`、`Welcome`（保留原进入流程，新增「已有账号？手机号 / 邮箱登录」）、`AppRoot/AppShell/ShellContext/identity`、`storage.ts`（`gs.accounts`，`gs.profile` 仍三键）、`localPosts.ts`（孤儿清理保护 `avatar-*`、`migrateLocalVisitorData`）、`VisitorAvatar`（`avatarUrl` + 尺寸 40/72）及全站头像透传；`docs/DESIGN.md` 补账号卡与头像回退规范。
   - 自测：`pnpm lint` 零问题；`impeccable detect` 无新增反模式；`src/` 下零 TS 错误。
   - 新增 `data-testid` 清单见本文件末尾。

### 未完成（下一棒按顺序做）
1. **qa-engineer**（尚未开始，Gemini 额度耗尽未能启动）：
   - `tests/support/site-impl.ts` 补 13 个 `DataApi` 新方法桩（行为对齐 `src/data/site.ts`）——**这是当前 `pnpm typecheck` 唯一报错**。
   - `tests/e2e/helpers.ts` `ALLOWED_KEYS` 加 `'gs.accounts'`，并断言其中无明文手机号/邮箱/坐标。
   - `tests/e2e/emit-signal.spec.ts` 约 256–300 行旧「改代号」行内交互改为 `me-edit-profile` → `profile-name-input` → `profile-save-button`；检查 `visitor-identity.spec.ts`、`identity.test.ts` 是否有同类旧断言。
   - 新增 `tests/unit/slice-id-auth.test.ts`（SHA-256 向量、7 类靓号、规整脱敏、预留渠道 not_implemented）、`tests/unit/account.contract.test.ts`（验证码冷却/过期/输错、游客原地升级 0 丢数据、登录合并归并、绑定/两步换绑/解绑、昵称 30 天 2 次、引力号不可改、管理员靓号、7 天注销冷静期与到期清理、`restoreLocalAccounts` 脏数据、prune 保护）、`tests/e2e/account.spec.ts`（移动 WebKit + 桌面 Chromium 四条全链路）。
   - 写 `reports/test-v1.0-2.md`。
2. **code-reviewer + design-reviewer**：独立审查 `git diff 3ba4f87..HEAD`，产出 `reviews/code-v1.0-2.md`、`reviews/design-v1.0-2.md`，审至「可合并」。重点：`gs.accounts` 无明文凭证、头像去 EXIF、游客合并完整性与竞态、`VisitorPublic` 四键兼容、375/1280 浅深色抽屉观感与焦点归还。
3. **负责人**：亲自跑四道 `pnpm typecheck && pnpm lint && pnpm test && pnpm test:e2e`（E2E 前确认 `pgrep -f "playwright test"` 为空、`uptime` 负载 < 25）→ STATUS 置「已完成」→ 更新本文件 → 本地 commit（不 push）。

### 已知风险 / 提醒
- 前后端代码尚未被任何测试覆盖到新功能，E2E 全量未跑，可能有旧用例因「我的」页结构变化而回归失败。
- `local` 模式验证码由 `sendAuthCode` 返回 `demoCode` 在界面内联展示（不写日志）；真实短信/邮件通道在 `V1.0-1` 独立后端接入。
- `site` 模式账号写接口一律 `not_implemented`，属预期。

## 下一步（V1.0-2 收口后）
`V1.1-1`（个人主页 `/u/:sliceId` 与关注/粉丝/互关）→ `V1.1-2`（互动通知与楼层直达回复）→ `V1.0-1`（本机 Docker 独立后端）。

## 未完成与提醒
- 本地最近几笔提交尚未 `git push`（严守项目红线：未经用户明确同意不 `git push`）。

## 工程与测试长青约定（避免踩坑）
- **`sites/functions/index.ts` 的 `dev` 开关**：始终保持 `dev: false`，切勿把调试开关提交进仓库。
- **Playwright 独占与负载检查**：同一时间只能跑一个 Playwright 进程；E2E 占用 5199（local）、5198（site 前端）、5197（假后端）。跑全量 E2E 前先确认 `pgrep -f "playwright test"` 为空且 `uptime` 负载 `< 25`（机器休眠或高负载下的超时不作数）。
- **测试与审查配合**：前端改界面期间不让 `qa-engineer` 跑 E2E；前端交付时列出新增/变更的 `data-testid`；自测截图放 scratchpad，不进 `reports/`；性能报告只按当天日期新建（`GS_REPORT_DATE=<今天>`），不覆盖旧报告。
- **WebKit 与平台细节**：WebKit 的 IndexedDB 存 `Blob` 会失败，本机二进制一律存 `ArrayBuffer + mimeType`；Safari `canvas.toBlob('image/jpeg')` 会带 `APP1/APP13`，上传前走 `stripJpegMetadata`；源码与测试中的不可见字符一律用 `\uXXXX` 转义。
- **平台无关红线**：`src/data/`、`src/lib/`、`src/demo/` 严禁引用 React / DOM / `window`，确保 `platform-guard` 单测常绿。
- **命令提醒**：`npx` 会被 `devEngines` 拦截，统一用 `pnpm dlx` / `pnpm exec`；每次任务/里程碑收尾必须按 `CLAUDE.md` 负责人职责第 5 条汇报。

## 附：V1.0-2 新增 data-testid
- 首屏：`welcome-login-trigger`
- 我的：`me-deletion-banner`、`me-cancel-deletion`、`me-avatar-button`、`me-nickname`、`me-slice-id`、`me-copy-slice-id`、`me-bio`、`me-upgrade-trigger`、`me-login-trigger`、`me-edit-profile`
- 资料抽屉：`profile-edit-sheet`、`profile-avatar-file`、`profile-upload-avatar`、`profile-random-avatar`、`profile-reset-avatar`、`profile-crop-reset`、`profile-crop-confirm`、`profile-name-input`、`profile-name-quota`、`profile-bio-input`、`profile-slice-id-readonly`、`profile-save-button`
- 认证抽屉：`auth-drawer`、`auth-reserved-slice-id`、`auth-clear-reserved-slice-id`、`auth-tab-phone`、`auth-tab-email`、`auth-identifier-input`、`auth-switch-to-login`、`auth-code-input`、`auth-send-code`、`auth-demo-code`、`auth-fill-demo-code`、`auth-upgrade-nickname`、`auth-merge-guest`、`auth-age-checkbox`、`auth-submit-button`
- 账号与安全：`security-phone-row`、`security-phone-bind`、`security-phone-rebind`、`security-phone-unbind`、`security-email-row`、`security-email-bind`、`security-email-rebind`、`security-email-unbind`、`admin-slice-id-trigger`、`security-logout-button`、`security-delete-account-trigger`
- 靓号抽屉：`admin-slice-id-sheet`、`admin-slice-id-input`、`admin-candidate-GS88888888`、`admin-candidate-XL00000001`、`admin-candidate-GS12345678`、`admin-candidate-XL52013140`、`admin-slice-id-status`、`admin-slice-id-category`、`admin-slice-id-apply`
- 注销抽屉：`delete-account-sheet`、`delete-consequences`、`delete-code-input`、`delete-send-code`、`delete-demo-code`、`delete-fill-demo-code`、`delete-reason-input`、`delete-confirm-button`
