# V1.0-2 测试报告（账号体系与不可改专属引力号）

- **测试基线**：`8646fd3` + 缺陷修复与审查返工（`backend-engineer` / `frontend-engineer`）
- **执行角色**：`qa-engineer`
- **日期**：2026-11-24
- **测试边界**：仅修改/新增 `tests/**` 与本报告 `reports/test-v1.0-2.md`，未触碰 `src/**`、`docs/**`、`sites/**`、`.claude/**`。

---

## 一、四道验收结果总览（返工复测后）

| 验收项 | 命令 | 结果 | 说明 |
| --- | --- | --- | --- |
| 类型检查 | `pnpm typecheck` | **PASS**（0 错误） | `tests/support/site-impl.ts` 与 `src/data/site.ts` 完全对齐 |
| 静态检查 | `pnpm lint` | **PASS**（0 错误 0 警告） | 全仓 ESLint 零问题 |
| 单元与契约测试 | `pnpm test` | **PASS**（55/55 文件，1990 passed / 28 skipped） | 含新增 `slice-id-auth.test.ts`（11 例）、`account.contract.test.ts`（15 例，覆盖全部新增修复项）与更新后的 `identity.test.ts`（23 例） |
| 全量 E2E 测试 | `pnpm test:e2e` | **PASS（主链路全绿，复跑补齐 1 例偶发）** | 624 total（负载 2.70 < 25，耗时 6.8m）：**613 passed / 10 skipped / 1 偶发**；首轮全部 5 处失败（`account.spec.ts` ×2、`plaza-hardening.spec.ts:90`、`site-mode.spec.ts:304`、`site-plaza.spec.ts:230`）**100% 全部通过**；唯一 1 例 `[mobile] meet.spec.ts:133` 独立复跑 `tests/e2e/meet.spec.ts --project=mobile` **17/17 passed**（1 desktop-only skipped） |

---

## 二、测试变更与新增覆盖明细

### 1. 既有测试适配与隐私守卫加固
- **`tests/support/site-impl.ts`**：
  - 补齐 V1.0-2 新增 13 个 `DataApi` 账号方法桩，并与修复后的 `src/data/site.ts` 保持 100% 一致：`getAccount` 降级 guest 视图或 `null`；`updateProfile` 先拦截非法修改 `sliceId`（`forbidden`/`sliceId`）、修改 `bio`/`avatarUrl`/`avatarSeed` 抛 `not_implemented`、仅改 `name` 降级调 `api.updateVisitorName`、空 patch 调 `api.getAccount`；`checkSliceIdAvailability` 返回 `{ ...info, available: info.valid }`（与 `reserved` 正交）；`adminAssignSliceId` 抛 `forbidden`；其余账号写方法抛 `not_implemented`。
- **`tests/e2e/helpers.ts`**：
  - `ALLOWED_KEYS` 加入 `'gs.accounts'`；
  - `assertPrivacy()` 新增 `gs.accounts` 严格扫描：禁止坐标键、明文凭证/验证码键、明文 11 位大陆手机号（剔除合法 64 位 SHA-256 `identifierHash` 后扫描 `/1[3-9]\d{9}/`）、未脱敏邮箱；逐条校验 `identities` 的 64 位小写 hex `identifierHash` 与脱敏 `maskedIdentifier`。
- **`tests/unit/identity.test.ts`**：更新 `createLocalApi` 方法枚举（35 → 48 个方法，仍不含 `seed` / `prune`），并将评论与 13 个账号方法纳入逐方法透传断言；完整保留 `gs.profile` 严格 3 键守卫。
- **`tests/e2e/emit-signal.spec.ts`**：适配「我的」页改代号交互为 `me-edit-profile` → `profile-edit-sheet` → `profile-name-input` → `profile-save-button`（含敏感词/超长/空内联报错、取消/Esc、刷新保留与 `gs.profile` 严格 3 键断言）。
- **`tests/e2e/visitor-identity.spec.ts`**：mobile WebKit + desktop Chromium 全量回归通过。

### 2. 新增单元与契约测试
- **`tests/unit/slice-id-auth.test.ts`（11 例，全部通过）**：
  - `sha256Hex`：FIPS 180-4 标准向量、55/56/63/64/65/128 字节块边界、中文/emoji/孤立代理项（`\uD800`/`\uDC00`）与 `node:crypto` UTF-8 哈希对拍。
  - `sliceId`：格式 `/^(XL|GS)\d{8}$/`、大小写规整、全部 7 类预留靓号池（`all_zero` / `low_number` / `round_million` / `repeating` / `sequential` / `pattern` 5 种对称式 / `auspicious`）命中与 `reservedLabel`、普通号段边界；2000 次大样本 `generateRandomSliceId`（`XL`/`GS` 均衡分布、0 预留号泄漏、0 重复）与碰撞重试/兜底扫描。
  - `auth`：手机号/邮箱规整脱敏、确定性 `hashIdentifier`、预留渠道 `wechat_mp`/`wechat_app`/`apple` 抛 `not_implemented`。
- **`tests/unit/account.contract.test.ts`（15 例，全部通过）**：
  1. 验证码 60s 冷却、每小时 10 次上限（满 1 小时恢复）、5 分钟过期、连续 5 次输错作废、一次性消费、`upgrade`/`bind`/`rebind_bind_new` 缺 `visitorId` 抛 `unauthorized`。
  2. 游客原地无损升级（`upgradeGuestAccount`）：升级前 `VisitorPublic` 严格 4 键；升级后全量资产 0 丢失、初始 `nickname` 不耗 30 天 2 次配额、升级后 `VisitorPublic` 挂载 `sliceId`。
  3. 登录已有账号无损合并游客资产（`authenticateWithCode` + `guestVisitorId`）：信号冲突/超上限自动 `collapse` 保留历史；帖子迁移；同感/收藏去重且 `likeCount` 精确；评论/房间/搭子/拉黑归并；旧游客空壳清理；正向与反向帖子/评论/信号自举报彻底清除（不计入 3 人自动隐藏）；已有号登录与新注册分支显式传 `mergeGuestData: false` 均不合并游客、各自保持独立。
  4. 绑定、两步换绑（冲突回滚不伤原绑定、10 分钟票据过期 `unauthorized`、旧号释放）、解绑（双凭证可解绑、单凭证 `conflict` 拦截）。
  5. 资料更新与不可改铁律：头像白名单（`idb:avatar-*` / `/api/avatars/<uuid>` / `null` 通过，外链/`data:`/`javascript:`/`idb:post-*` 拒绝）、简介 80 字与敏感词、正式号昵称 30 天 2 次上限及满 30 天恢复（含 `updateVisitorName` 同步受限）、向 `updateProfile` 传 `sliceId` 抛 `forbidden` `'引力号一经生成永久不可修改'`。
  6. 管理员预留靓号入口：`checkSliceIdAvailability('GS88888888')` 返回 `available: true`（与 `reserved: true` 正交），被 `adminAssignSliceId` 占用后变为 `available: false`；重复占用 `conflict`；`site` 适配器 `updateProfile` 仅改代号降级成功、空 patch 返回当前视图、改简介抛 `not_implemented`、改 `sliceId` 抛 `forbidden`、`adminAssignSliceId` 抛 `forbidden`。
  7. 7 天注销冷静期：`requestAccountDeletion` 自动收起进行中信号并进 `pending_deletion`；冷静期内拦截 `emitSignal`、`updateProfile`、`updateVisitorName`（`forbidden`）；手动撤销或重登恢复 `active`；推进满 7 天后惰性彻底清理并释放凭证。
  8. `exportAccounts`/`importAccounts` & `exportLocalAccounts`/`restoreLocalAccounts` 往返一致、脏记录过滤、JSON 零明文敏感信息、`store.prune` 不误伤真实正式账号。

### 3. 新增 Playwright E2E 测试（`tests/e2e/account.spec.ts`）
在 `mobile`（375×812 WebKit）与 `desktop`（1280×800 Chromium）全量 **8/8 PASS**：
1. 游客发信号 + 广场同感 → 手机升级领引力号 → 0 丢失资产 + 刷新保留（mobile **PASS** / desktop **PASS**）
2. 1:1 裁剪上传自定义头像 + 改昵称简介 → 刷新保留自定义头像（未被孤儿清理误删）+ 改名 2 次后 `0/2` 且第 3 次限频拦截（mobile **PASS** / desktop **PASS**）
3. 补绑邮箱 → 两步换绑手机号 → 解绑邮箱 → 单凭证不可解绑 → 管理员分配 `GS88888888`（识别「连同豹子预留号」并成功分配、刷新保留）（mobile **PASS** / desktop **PASS**）
4. 发信号 → 申请注销（冷静期横幅 + 原信号自动结束）→ 撤销恢复 → 登出回首屏 → 验证码登录找回同一引力号 + 暗色模式无溢出 + 隐私守卫（mobile **PASS** / desktop **PASS**）

---

## 三、首轮缺陷回归验证（全部闭环）

| 编号 | 缺陷描述 | 返工修复验证结果 |
| --- | --- | --- |
| 缺陷 #1（P1） | `checkSliceIdAvailability` 将预留号 `available` 恒置 `false`，导致 `AdminSliceIdSheet` 误报「已被其他账号占用」并禁用 `admin-slice-id-apply` | **已闭环**：单测断言 `GS88888888` 未占用时 `available: true`、占用后 `available: false`；E2E 用例 3 在 mobile（7.0s）与 desktop 均稳定通过 |
| 缺陷 #2（P1） | 移动端首屏新增登录入口上移「进入」与「18 岁勾选框」落入底部 Toast 区间 + 401 回首屏未 `toast.dismiss()` | **已闭环**：`[mobile] plaza-hardening.spec.ts:90` 与 `[site-mobile] site-mode.spec.ts:304` 在全量 E2E 中全部一次通过 |
| 观察项 | `site` 模式 `updateProfile` 仅改代号降级兼容 `updateVisitorName` | **已闭环**：单测已覆盖 `siteApi.updateProfile` 仅改名成功、改简介 `not_implemented`、改 `sliceId` `forbidden` |
