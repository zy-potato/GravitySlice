# 代码审查：V1.3-5 手机号短信登录（高风险档）

- 审查范围：f996ab1 已合入后端（`server/src/sms/index.ts`、`config.ts` `parseSmsMode`、`account.service.ts` `dispatchOtp` / `sendAuthCode`、`app.ts` redact）+ 本轮未提交工作区 diff（IP 上限、全站日额度、reset 提交 IP 限频、公开配置灰度联动、AuthDrawer 投递异常提示与发码前签名提示、测试）。
- 契约：`docs/data/v1.3-5-sms-login.md`。
- 审查日期：2026-12-03

## 结论：REQUEST CHANGES（需修改）

1 条高（阻塞）：同一手机号的「每小时 10 条 + 60 秒冷却」按**账号输入的写法**分桶，不按**实际收短信的号码**分桶；找回密码路径还不走本轮新加的短信 IP 层。开放手机号（`SMS_MODE=local_code` + `GS_AUTH_EMAIL_ONLY=false`）前必须修。修好后其余项可以合并。

确认通过、不必返工的部分：
- 日志：mock 写验证码只在非生产环境可用（`parseSmsMode` 遇到 `NODE_ENV=production` 直接拒绝，两份 compose 都设了 `NODE_ENV: production`）。阿里云失败日志只记 `aliCode`、`requestId` 和脱敏后的 message。AccessKey 已加入 redact。日额度告警只记用途。
- 响应：只给脱敏号码。`/api/config/public` 的 `smsSignName` 是短信里本来就印着的签名，不算敏感信息。
- 前端：失败时 `setMaskedSentTo(null)`，页面和本地存储里都没有完整号码。
- 缺省安全：`SMS_MODE` 缺省 `off`，此时 `smsSender` 为空，手机号路径返回 `not_implemented`，公开配置也只给邮箱。生产 compose 里 `GS_AUTH_EMAIL_ONLY` 缺省 `true`。两层开关都要打开才会开放手机号。
- 侧信道：`login_or_register` 不管号码是否已注册都走同一条路径，都会 await 外发，耗时一致。reset 的 IP 限频放在账号查找前面，短信也是后台投递（`void`），不会形成时序侧信道。
- 状态一致：`unavailable`（阿里云失败或日额度用尽）都发生在 `gsIssueOtp` 占用冷却之后，前端从失败时刻起倒计时 60 秒，不早于服务端，不会撞上「发送太频繁」。HttpApi 把网络错误映射为 `network`，不是 `unavailable`，所以不会误报「已生成验证码」。
- 发码前签名提示（协调方后续改动）：只在手机号页签、没有 `identifierError`、`smsSignName` 存在时渲染，以 React 文本输出，前端还裁剪到 20 字。没有隐私或注入问题。

## 阻塞问题（高）

### H-1 同号码的冷却与小时上限可以叠加绕过，找回密码路径还绕过了短信 IP 层
- 位置：
  - `server/src/services/account.service.ts:681-707`（`resolveResetAccount`：`accountKey` 按输入类型分为 `slice:` / `email:` / `phone:` 三种）
  - `account.service.ts:1115`（`const targetKey = \`reset:${accountKey}\``）、`1120-1124`（冷却、小时上限键都由 `targetKey` / `resetHash` 派生）
  - `account.service.ts:1330`（登录、注册、绑定路径用 `identityTargetKey(phone, hash)`，与 reset 是不同的桶）
  - `account.service.ts:1099`（reset 只有自己的 `reset_ip` 20 次/小时）；`1321-1323`（`assertSmsIpBudget` 只在非 reset 分支执行）
- 失败场景：受害者是只绑定手机号的注册用户，攻击者只需要知道 TA 公开的引力号（或手机号）。同一小时里可以：
  1. `login_or_register` + 号码：10 条；
  2. `reset_password` + `account=号码`：10 条（`reset:phone:*` 桶）；
  3. `reset_password` + `account=引力号`：10 条（`reset:slice:*` 桶）。

  同一号码每小时最多能收 30 条，是契约 §1「同号码 60 秒冷却 + 每小时上限，复用邮箱 Lua 链路」的 3 倍，三个桶的 60 秒冷却也互不相干。单个 IPv4 的总发送能力是 10（sms_ip）+ 20（reset_ip）= 30 条/小时，本轮「单 IP 上限 10」这一层对 reset 路径不起作用。这些短信都是真实付费下发，还会把全站 500 条日额度更快耗光（见 M-2）。
- 改法（保持防枚举，不新增 429 差异）：
  1. 在 `sendSmsWithinBudget`（`account.service.ts:354`）里、日额度之前，加一层**按收件号码**的滑窗：`gs:rl:sms_to:${hmacSha256Hex(config.authPepper, 'sms-to:' + to)}`，窗口 1 小时，上限 `AUTH_CODE_HOURLY_LIMIT`；可选再加一个 60 秒 1 条的窗口。超限时抛 `rate_limited`。所有用途、所有输入写法都会经过这里，按号码统一计数。登录路径照常报错；reset 路径本来就在后台 `void ... .catch()`，超限时静默丢弃，响应仍是统一的 200，不暴露账号是否存在。
  2. reset 分支在 `resolveResetAccount` **之前**，当 `!config.authEmailOnly && smsSender` 时无条件调用 `assertSmsIpBudget(clientIp)`（无论账号是否存在、绑的是不是手机号都消耗），让单 IP 的短信总量回到一个口径。也可以把 reset 的 IP 上限并入 `smsIpHourlyLimit` 统一配置。
  3. `tests/api/sms-login.api.test.ts` 补一条用例：同一手机号交替用 login、reset（号码）、reset（引力号）发码，一小时内假 `SmsSender` 实际收到的条数 ≤ 10。

## 遗留小项（中 / 低，不阻塞，记入 STATUS.md）

- 【中】M-1 `account.service.ts:336`、`1099`、reset 提交 IP 键：IP 限频按完整 IPv6 地址分桶，一台主机换 /64 内的地址就能绕过 sms_ip、reset_ip、reset_submit_ip。改法：HMAC 前把 IPv6 规整为 /64 前缀，IPv4 保持不变；抽一个 `ipBucket(clientIp)` 统一使用。
- 【中】M-2 `account.service.ts:354-369`：全站 500 条/24 小时额度谁都能耗光，耗光后整站手机号登录停摆 24 小时；reset 路径超额时静默丢弃，用户只看到「已发送」。改法：用到 80% 时打一条告警日志（只记数量）；按用途预留额度，例如 reset、已登录用途保留 20%；运维手册写明怎样手动清理 `gs:rl:sms_daily_budget`。
- 【中】M-3 `account.service.ts:1262-1315`：`upgrade` / `bind` / `rebind_bind_new` 的「该手机号已被其他账号绑定」冲突返回在 `assertSmsIpBudget`（1321）**之前**，这些请求不消耗任何 IP 额度。有一个游客会话就能用 upgrade 无限次查询某个手机号是否已注册。邮箱路径以前就有这个问题，开放手机号后影响会放大。改法：把 `provider === 'phone'` 的 `assertSmsIpBudget` 挪到 `findUserByIdentity`（1262）之前；邮箱也补一个同口径的 IP 滑窗。
- 【中】M-4 `tests/e2e/sms-login-api.spec.ts` 整个文件在默认栈下永远跳过：`docker-compose.yml:82` 写死了 `NODE_ENV: production`，`SMS_MODE=mock` 一启动就会被拒，所以 `phoneEnabled()` 永远是 false；用例 1 和 `otpFromSmsMockLog` 实际上跑不到。改法：用例 2 用 `page.route('**/api/config/public', …)` 自己伪造 `authProviders: ['phone','email']`，不再依赖栈；用例 1 改到 API 集成测试里覆盖，或者在文件头写明需要一个非 production 的本机 override 才能跑。
- 【低】L-1 `server/src/sms/index.ts:56`：`scrubMessage` 只抹掉 11 位连续数字，上游报错如果带回 TemplateParam，6 位验证码会进日志。改法：改成 `.replace(/\d{4,}/g, '***')`。
- 【低】L-2 `server/src/config.ts:259-262`：代码里 `GS_AUTH_EMAIL_ONLY` 的缺省值是 `false`，只有 prod compose 缺省 `true`。目前有 `SMS_MODE=off` 兜底，所以是安全的。建议在 `.env.prod.example` 或部署手册里写明「两个开关同时打开才开放手机号」，也可以把代码缺省改为 `true`（会影响现有测试，留到合适的里程碑再改）。
- 【低】L-3 `account.service.ts:1321-1323`：`assertSmsIpBudget` 先于号码维度 Lua 执行，同号码冷却期内重复点击也会消耗 IP 额度；共享出口的校园 NAT 用户 10 条/小时可能偏紧。可以在上线观察后再调 `GS_SMS_IP_HOURLY_LIMIT`。

## 验证
- `pnpm typecheck`：通过
- `pnpm exec vitest run --config vitest.api.config.ts tests/api/sms-login.api.test.ts tests/api/password.api.test.ts tests/api/launch.api.test.ts`：3 个文件、19 条用例全部通过
- `pnpm exec vitest run tests/unit/public-config.v135.test.ts tests/unit/sms.test.ts`：2 个文件、12 条用例全部通过
- H-1 结论来自代码路径推导（三条路径的键分别在 1115、1330 派生，并核对了 `resolveResetAccount` 的 `accountKey` 分型），尚未写复现用例（审查员不改 tests/）

---

## 复审（2026-12-03，只核对 H-1 的修复 diff）

**结论：APPROVE（可合并）。H-1 已关闭。**

- 第 1 步：`sendSmsWithinBudget`（`account.service.ts:354` 起）在唯一的短信外发出口按 `HMAC(authPepper, 'sms-to:' + to)` 加了 60 秒 1 条、1 小时 `AUTH_CODE_HOURLY_LIMIT` 条两个滑窗，检查顺序在日额度之前，键里没有明文号码。登录、绑定这类同步路径超限时抛 `rate_limited`。reset 仍在后台 `void … .catch()` 投递，超限时静默丢弃，响应不变。三条路径最终都进到同一个出口，按收件号码统一计数。
- 第 2 步：reset 分支在 `reset_ip` 之后、`resolveResetAccount` 之前，只要 `!authEmailOnly && smsSender` 就无条件 `assertSmsIpBudget`。消耗与账号是否存在、绑的是邮箱还是手机无关，不构成存在性侧信道。单 IP 的短信口径回到 `smsIpHourlyLimit`。
- 第 3 步：新用例「code-v1.3-5 H-1：同一号码交替走登录 / 按号找回 / 按引力号找回…」交替走三条路径，断言一小时内实际下发不超过 10 条。这条用例让三条路径算出同一个收件号码哈希，所以同一号码按同一个键计数。
- 顺带核对（负责人一并修了，只确认没有引入新的阻塞）：
  - M-3：手机号的 IP 限额挪到冲突检查前面，`upgrade` / `bind` / `rebind` 的冲突回包现在受单 IP 限额约束。
  - M-4：`parseSmsMode` 在 production 下只在 `GS_ALLOWED_ORIGINS` 全是回环地址时放行 mock。`docker-compose.prod.yml:130/214` 缺省是 `https://gravityslice.cn`，线上会拒绝启动 mock，生产不会把验证码写进日志。
- 残余（不新增遗留项，只作说明）：收件号码的 60 秒窗口跨用途共享。先对号码 X 发一次「找回密码」，60 秒内再对 X 发「登录」码：X 已注册且只绑手机号时返回 429，否则返回 200。这和 M-3 修好后的 upgrade 冲突提示是同一量级的号码注册探测：同样受单 IP 短信额度约束，每次探测都会给对方发真实短信。可以接受，不阻塞。

复审验证：
- `pnpm exec vitest run --config vitest.api.config.ts tests/api/sms-login.api.test.ts`：9/9 通过
- `pnpm exec vitest run tests/unit/sms.test.ts`：8/8 通过
- `pnpm typecheck`：通过
