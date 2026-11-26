# backend V1.1-6b T1 交付说明（引力号密码登录，DATA §39.1–39.2）

## 实现要点
- `src/lib/hash.ts`：抽出单块压缩 `compress`，新增 `utf8Bytes`（导出）、`sha256Bytes`、`bytesToHex`、`hmacSha256`、`pbkdf2HmacSha256`；`sha256Hex` 行为不变。PBKDF2 预计算 HMAC 内外首块状态，热循环每轮只在 `Uint32Array` 上做 2 次压缩，零分配、不转十六进制。已用 node:crypto 对 SHA-256 / HMAC / PBKDF2（含 RFC 向量、长密钥、多块 dkLen）逐一比对一致。
- **本机单次哈希耗时**：Node 24（本机 macOS）10 000 次迭代平均 **3.8 ms**。
- `src/lib/password.ts`：`validatePassword`（四条原文案，`invalid_input`/`password`）、`hashPassword`、`verifyPassword`（按存储 iterations 重算、常量时间比较、格式非法 / 非字符串返回 false）、`isPasswordHashFormat`、`PASSWORD_HASH_PATTERN`。
- `src/data/errors.ts`：`DataError` 迁出（password.ts 需要抛 DataError，避免 lib ↔ store 循环引用）；`store.ts` 原样再导出，外部用法不变。`store.ts` 另 `export * from '@/lib/password'`，经 `src/data/index.ts` 导出。
- `store.ts`：常量 3 个、`AuthCodePurpose` +2、`AccountField` +`'password'`、`AccountView.hasPassword/passwordUpdatedAt`、`SendAuthCodeInput.loginTicket`、4 个新类型、`StoredAccountRecord.passwordHash/passwordUpdatedAt`；`ViewsContainNoRawCredentials` 增禁用键 `passwordHash`（`password` 原已在），两个守卫都纳入 `StartPasswordLoginResult`。
- 防枚举：不存在 / 已注销 / 未设密码 / 演示访客 / 密码错一律「引力号或密码错误」并计失败；无账号或未设密码时用惰性生成的随机盐占位哈希跑一次等价比对。失败按规整后引力号计时间戳，15 分钟滑窗 ≥5 次锁定（锁定期内正确密码也拒绝）；表超 1000 条时整体清扫过期项。
- 票据：`newId()`，10 分钟单次；`completePasswordLogin` 成功时与验证码一起在 commit 中作废；`setPassword` 作废该账号全部票据并清零失败计数；`detachAccountIndexes`（注销彻底清理、游客合并、恢复导入）同步作废。
- `authenticateWithCode` 分支 ① 抽成 `loginExistingAccount(owner, options, commit)`，`completePasswordLogin` 复用（冷静期恢复、游客合并、`isNewAccount=false`）。
- 持久化：`exportAccounts` 带两字段（游客恒 null）；`importAccounts` 旧记录缺键兼容，哈希不匹配正则、游客带哈希或 `passwordUpdatedAt` 非严格 ISO 一律两字段置 null（不丢整条记录）。
- `site.ts` 三方法 `not_implemented`，`getAccount` 恒 `hasPassword=false`；`api.ts`、`index.ts`、`partner.ts` 透传。方法数 81 → 84。

## 自行做出的口径（未改契约，请负责人确认）
1. `password_login` 发码 / `completePasswordLogin` 时 `identityId` 不属于票据账号 → 与票据过期同报「登录验证已过期，请重新输入密码」(`unauthorized`)；provider 与绑定不一致 → `not_found`。
2. 同一账号再次 `startPasswordLogin` 成功时作废其旧票据（只保留最新一张）。
3. `set_password` 发码沿用 §32 第一分支，冷静期报原有「账号处于注销冷静期，请先撤销注销申请」(`conflict`)；`setPassword` 本身报契约里的 `forbidden` 文案。
4. 冷静期账号允许密码登录（完成时自动恢复），与分支 ① 一致。
5. §39.2「日志红线」写「不得进入……或导出」，但同节持久化要求 `gs.accounts` 带 `passwordHash`；按任务第 4 条实现为导出 / 恢复带哈希。建议契约把该句改为「不得进入 console、reason、通知或用户可见的数据导出」。

## 验证
- `pnpm typecheck`：src/lib、src/data、src/demo 无错；剩余错误来自 `src/app/App.tsx`（前端在建的 settings 页面）与 `tests/support/site-impl.ts`（AccountView 缺两个新字段，qa 修）。
- `pnpm lint`：0 error（1 个前端 warning）。
- `pnpm test`：2211 过 / 34 跳 / 1 败（`identity.test.ts` 方法数 81 → 84，qa 修）；`build-artifact.test.ts` 因前端缺 settings 文件构建失败。platform-guard、account 契约全绿。
- 自写临时脚本（scratchpad，未入库）走通：设密 → 错密 / 不存在号同错 → 正确 → 发码 → 错码不作废票据 → 完成并合并游客 → 票据重放拒绝 → 5 次锁定与 15 分钟解锁 → 票据过期 → 改密作废票据 → 导出导入 / 脏哈希置 null / 旧记录兼容 → 冷静期设密 forbidden、密码登录恢复。
