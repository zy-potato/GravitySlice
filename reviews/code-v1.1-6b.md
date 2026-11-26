# 代码审查 V1.1-6b R1（数据层 + 前端凭证部分：引力号密码登录）

- 审查范围：第一批是 `git diff HEAD -- src/lib src/data src/demo`，加上新文件 `src/lib/password.ts`、`src/data/errors.ts`；第二批（负责人补派）是前端凭证相关部分：`src/app/me/{PasswordLogin.tsx,authFields.tsx,authCode.ts,AuthDrawer.tsx}`、`src/app/settings/{PasswordRow,SettingsPage}.tsx`、`src/app/storage.ts` 新键、`index.html` 内联脚本、`vite.config.ts` 的 define。对照 DATA §39（含 §39.4 已确认口径）、§32。
- 审查员：code-reviewer（2026-11-26）

## 结论：可合并

高 0 / 中 1 / 低 6。

已核对、无问题的要点：
- PBKDF2 / HMAC / SHA-256 重构正确。审查员另写脚本，用 node:crypto 对照了 0–299 字节含中文的 `sha256Hex`、50 组随机长度的 HMAC，以及 PBKDF2 的随机迭代数与多块 dkLen，全部一致；`sha256Hex` 行为没有变，`identifierHash` 不会因此失配。`verifyPassword` 用 XOR 累加做常量时间比较，格式非法时返回 false，不抛错。
- 防枚举：引力号不存在、已注销、演示账号、未设密码、密码错误五种情况同文案（`unauthorized`/`password`），并按规整后的引力号同样计数；没有可比对的账号时，用随机盐占位哈希跑一次等价比对；锁定检查在比对之前，不存在的号同样会被锁，锁定期内输对密码也拒绝。
- 票据：`randomUUID`，10 分钟单次有效。`completePasswordLogin` 成功后在 commit 里与验证码一起作废；重新走第一步、`setPassword`、注销清理、游客合并、恢复导入都会作废旧票据。`requirePasswordLoginTicket` 只认票据所属账号的绑定，账号被删、改成未注册、密码被清空或变成演示账号时，票据当场失效。
- 第二步不能绕过：`password_login` 验证码只能凭有效票据发出，challenge 的 `visitorId` 绑定为票据账号，`completePasswordLogin` 用 `expectedVisitorId` 校验并固定 purpose；`login_or_register`、`set_password` 发出的码因为 purpose 不同不能混用。`set_password` 必须带本人 `visitorId` 和本人的绑定，challenge 也绑定该 `visitorId`。
- `loginExistingAccount` 抽取后，`authenticateWithCode` 分支 ① 行为没有回归：冷静期恢复、18 岁补记、游客合并的条件和 commit 时机都与原实现一致；account / identity 契约测试 38 例全绿。
- 前端凭证处理：
  - 密码的清除：第 1 步通过后立即清空密码和明文显示开关；票据过期或从第 2 步返回时，保留引力号、清空密码与验证码；设置密码的抽屉开、关时都重置所有字段。每次打开 `AuthDrawer` 都会把登录方式重置为 `code`，`PasswordLogin` 因此卸载，状态随之丢弃。
  - 票据只放在组件 state 里，不进 `localStorage`、`sessionStorage` 或 URL。新增前端文件里没有 `console.*`。
  - autocomplete：`username` 配 `current-password`；设置密码时用 `new-password`，并带一个隐藏的只读 `username`（值为引力号）。
  - 游客合并：与验证码登录同口径。条件都是 `isGuestLogin && mergeGuest` 时先 `restoreLocalPostsOnce`，再传 `guestVisitorId` / `mergeGuestData`，成功后走同一个 `onAuthenticated`，即 `switchAccountSession`。
  - 持久化：`PasswordRow` 的 `onUpdated` 等于 `applyAccount`，后者会调用 `persistLocalAccounts`，所以刷新后密码仍在。
  - 防枚举：第 1 步的错误全部按 `field` 显示在密码框下，不会暴露账号是否存在。
  - `index.html` 内联脚本只读 `gs.settings.theme` / `gs.settings.motion` 两个白名单值，有 try/catch，不含凭证或坐标；`storage.clearRecentPlaces` 只删除这一个键。
  - `vite.config.ts` 的 define 只注入 `V1.1` 和 git 短号，没有引入任何环境变量。审查员把产物构建到 scratchpad，grep `secret`、`authorization`、`api_key`、`bearer`、`VITE_*` 均为零命中（`passwordHash` 只作为本机实现的字段名出现）。
- 零明文：视图编译守卫纳入了 `StartPasswordLoginResult`，并新增禁用键 `passwordHash`；数据层新增代码里没有 `console.*`；错误 reason 不含密码、哈希、票据或验证码。site 三个方法 `not_implemented`，`hasPassword` 恒为 false。platform-guard 全绿（`errors.ts` 对 store 只做 type 导入，运行时没有循环引用）。

## 阻塞问题

无。

## 遗留小项（记入 STATUS.md 遗留小项）

- 【中·V1.2-1 落地】失败锁只按引力号计数（`src/data/store.ts:2770`、`:6992`），没有按客户端或设备的总量限流，攻击者可以拿一个常见密码轮流试大量引力号（撞库式喷洒）。local 模式没有客户端概念，所以本轮不阻塞。改法：V1.2 服务端在 Redis 里加「按 IP / 设备指纹每 15 分钟的总失败次数」第二道锁，失败计数一并放进 Redis，不再随刷新清零；同时写进 DATA §39 的 V1.2 口径。
- 【低】`PASSWORD_HASH_PATTERN` 的 `\d{4,7}`（`src/lib/password.ts:19-20`）能匹配 `$0001$`、`$0999$`，也能匹配最多 9,999,999 次迭代。第一类导入后 `hasPassword=true`，但永远验证不过，用户可以用验证码重设，不会被锁死；第二类是篡改本机存储后，每次登录在主线程卡约 4 秒，只影响篡改者自己。改法：两条正则的迭代段都改成 `([1-9]\d{3,5})`，`verifyPassword` 同时限定 `1000 ≤ iterations ≤ 1_000_000`，`isPasswordHashFormat` 用同样的上下限；DATA §39.2 的恢复正则由负责人同步修改。
- 【低】占位哈希在第一次「查无此号」时才生成（`src/data/store.ts:2785`），这次请求要多做一次完整哈希（约 4ms），每个 store 实例只发生一次。改法：在 `createMemoryStore` 初始化时，或第一次调用 `startPasswordLogin` 时、分支判断之前就生成好。
- 【低】`recentPasswordFailures` 在活跃键超过 1000 后，每次调用都全表扫描（`src/data/store.ts:2771-2775`）。改法：改成每 N 次调用或每分钟最多清扫一次。V1.2 换 Redis TTL 后这条自然消失。
- 【低】`store.ts:33` 的 `export * from '@/lib/password'` 把 `hashPassword`、`verifyPassword`、`PASSWORD_HASH_PATTERN` 也通过 `src/data` 公开给了界面层。改法：只再导出 `validatePassword`、`PASSWORD_MIN`、`PASSWORD_MAX`、`PASSWORD_KDF_ITERATIONS`，哈希函数只在数据层内部用，为 V1.2 把哈希移到服务端留好边界。
- 【低】`setPassword` 成功后，没有清掉该账号未用完的 `password_login` 验证码。完成登录必须有有效票据，而票据已经全部作废，所以没有实际风险。改法（可选）：在 `revokePasswordLoginTickets` 里顺带删掉同账号、purpose 为 `password_login` 的 challenge。

- 【低·前端】`PasswordLogin` 第 1 步失败（密码错误或被锁定）后，密码仍留在输入框和 state 里（`src/app/me/PasswordLogin.tsx:102` 抛错时不会走到 `:104`）。这在业界常见，不算泄露，但被锁定后已经无法重试，保留密码没有意义。改法：在 `routeError` 里遇到 `rate_limited` 时调用 `setPassword('')`；遇到 `unauthorized` 可以按设计取舍保留或清空。
