# code-v1.3-6b-register：开放注册（取消邀请码）防刷核对

- 日期：2026-12-04｜审查员：code-reviewer（只读）｜范围：`GS_INVITE_REQUIRED` 默认改 `false` 后的注册 / 登录 / 发码防刷
- 本轮 diff：只有 `docker-compose.prod.yml` 一行默认值（`true → false`），没有代码改动；以下按现有代码核对开放注册后的风险
- 验证：`env -u ALIBABA_CLOUD_ACCESS_KEY_ID -u ALIBABA_CLOUD_ACCESS_KEY_SECRET -u ALI_SMS_SIGN_NAME -u ALI_SMS_TEMPLATE_CODE SMS_MODE=off pnpm test:api tests/api/{launch,sms-login,trust-proxy,account}.api.test.ts` → 4 文件 25 用例全过

## 结论：修完高项后可以开放

## 逐题结论（简）

1. **邀请码关闭路径**：没问题。`parseRequiredInviteCode`（`account.service.ts:430-431`）关闭时直接返回 `null`，`INVITE_FAIL_*` 的 check / record 都在早退之后，`redeemInviteCodeInTx` 只在 `inviteCode` 非空时调用（`:1498`、`:1565`）。所以不带码可以注册，带无效码会被忽略、不受影响，也不会写邀请码失败的限流键。后台 `/api/admin/invites*`（`routes/admin.ts:347-367`）不看这个开关，保留可用。
2. **短信**：三层限额都在。所有外发出口统一走 `sendSmsWithinBudget`，包括登录注册、升级、绑定、换绑、设密、改密、找回密码（`dispatchOtp:786`、找回密码后台投递 `:1191`），收件号码的 HMAC 窗口和全站日额度都生效。单 IP 层覆盖所有非找回密码用途（`:1209`）和找回密码（`:1128`）。`X-Forwarded-For` 信任链：Caddy 没配 `trusted_proxies`，会覆盖客户端自带的 XFF；api 不对宿主机发布端口；Fastify 只信任内网段，所以只认 Caddy 填的地址。IPv6 是否要升级为必修，见 M-1。日帽 500 的成本有上限，见 M-2。超额时：单 IP 超限返回 429「获取验证码太频繁，请稍后再试或改用邮箱」，全站日帽用完返回 `unavailable`「短信通道暂时繁忙…改用邮箱验证」。
3. **邮箱**：**缺单 IP 限额和全站日帽**，见 H-1，这是本次唯一的阻塞项。一次性邮箱和加号别名批量注册，种子期可以接受，见 M-3。
4. **注册本身**：没有单 IP 注册数上限，见 M-3。验证码注册不经过 Argon2，所以批量注册不会占 Argon2 队列。只有密码登录、设密、找回密码会用 Argon2（19 MiB×并发 2、队列 16、3s 超时，超出返回 429），而且密码登录在算哈希之前先做单 IP 30 次失败退避，2C2G 扛得住。验证码爆破：每个码错 5 次锁定，同一目标每小时最多 10 个码，所以每个目标每小时最多猜 50 次（总空间 10⁶），可以接受。
5. **日志**：口径仍然成立。pino 已脱敏 `req.ip`、`*.email`、`*.phone`、`*.code`、`*.token` 等字段。短信和邮件模块的日志只记错误码和用途，Sentry 上报会经过 `scrubTelemetryRecord`，Caddy 没开 access log。新增的限流日志也必须保持「只记 purpose」。

## 阻塞问题（高）

### H-1 邮箱发码没有单 IP 限额和全站日帽：一个 IP 就能在一分钟内耗光 Resend 日配额，全站邮箱登录、注册、找回密码当天全部停摆

- 位置：`server/src/services/account.service.ts:1207-1211`。单 IP 预算只对 `provider === 'phone'` 生效，邮箱走到 `gsIssueOtp` 时只受「同一地址 60 秒 1 条、每小时 10 条」限制。另外 `dispatchOtp:795-798` 和找回密码后台投递 `:1186` 直接调用 `mailer.sendOtpEmail`，前面没有任何全站计数。
- 利用场景：脚本从同一个 IP 对 `x1@任意域`…`x100@任意域` 依次请求 `POST /api/auth/codes`（`purpose=login_or_register`，不需要登录，Origin 和自定义头都能伪造）。每个地址都是新目标，不会触发冷却。生产用的是 **Resend 免费层，每天 100 封**（`DECISIONS.md` 2026-12-02），约 100 次请求就能耗光当天额度，之后所有真实用户收不到验证码。只剩引力号加密码登录可用，但新用户根本还没有密码。另外，往随机地址发信会产生大量硬退信，Resend 的退信率超过阈值会冻结账号，后果比一天停摆更重。关闭邀请码之前这个口子就存在，但开放注册后对外推广，被扫到的概率明显上升，而且邮箱是主力入口。
- 改法（建议同一个 PR 完成，约 40 行）：
  1. 新增 `assertEmailIpBudget(clientIp)`，照抄 `assertSmsIpBudget`（`:334-347`）。键为 `gs:rl:email_ip:${HMAC(authPepper, 'email-ip:' + ipBucket(ip))}`，窗口 1 小时，上限取新配置 `GS_EMAIL_IP_HOURLY_LIMIT`，**默认 10**，写进 `config.ts` 和 `docker-compose.prod.yml`。在 `:1209` 加上 `if (provider === 'email') await assertEmailIpBudget(clientIp)`，位置同样要在冲突检查之前，防止有人借冲突提示探测邮箱是否已注册。找回密码已经有 `reset_ip` 每小时 20 次的限制，维持不变。
  2. 新增 `sendEmailWithinBudget`，在 `dispatchOtp` 的 mailer 分支和 `:1186` 找回密码后台投递处统一调用。全站 24 小时滑窗键为 `gs:rl:email_daily_budget`，上限取 `GS_EMAIL_DAILY_CAP`，**默认 90**（免费层 100 封，留 10 封余量）。超额时抛 `DataError('邮件通道暂时繁忙，请稍后重试或改用手机号', 'unavailable')`，告警只记 `{ purpose }`。
  3. `ipBucket(ip)`：IPv4 原样返回，IPv6 截取 /64 前缀，同时替换现有的 `sms_ip`、`reset_ip`、`reset_submit_ip`、`pw_ip`、`invite_fail` 键（顺带收口 M-1，只多改 5 处）。
  4. 测试：在 `tests/api/` 增加两条用例：同一 IP 向 11 个不同邮箱发码，第 11 个返回 429；把日帽设为 2 时，第 3 封返回 `unavailable`，且 Mailpit 只收到 2 封。
- **上线前置核实（负责人）**：先确认 v6 客户端的真实地址能到达 Fastify，见 M-1 第二种情况。否则所有 IPv6 用户会共用 Docker 网关 IP 这一个桶，H-1 新加的每小时 10 次限额会变成「全体 v6 用户每小时共 10 次」，等于自己把自己限死。

## 遗留小项（中 / 低，不阻塞）

- **M-1（续 `code-v1.3-5` M-1，评估后不升级为必修）** IPv6 /64 分桶。实际影响取决于部署形态：① 域名没有 AAAA 记录 → 客户端只能走 v4，没有影响；② 有 AAAA，但 Docker 桥接网络没开 IPv6 → v6 连接经 docker-proxy 转发后，源地址会变成网关 `172.x.0.1`，所有 v6 用户共用一个桶，问题不是被绕过，而是互相挤占；③ Docker 开了 IPv6 → 同一 /64 内轮换地址可以绕过单 IP 层，但仍受全站日帽约束，成本有上限。改法：负责人在服务器上跑 `dig AAAA <域名>` 和 `ip -6 addr show scope global` 确认属于哪种情况；第②种情况去掉 AAAA 记录，或在 compose 网络里开启 `enable_ipv6`；代码层面随 H-1 的 `ipBucket` 一起收口。
- **M-2（续 `code-v1.3-5` M-2）** 短信日帽 500：按阿里云短信认证单价约 ¥0.05–0.1/条估算，最坏每天 ¥25–50，被恶意耗光也只会让手机号入口停摆当天，用户可以改用邮箱。成本可控。建议种子期把 `GS_SMS_DAILY_CAP` 设为 **200**，用量过 80% 时打 `warn` 日志，并在阿里云控制台开启费用预算告警作为兜底。
- **M-3** 没有单 IP 新注册数上限，邮箱也没做别名归一。同一个收件箱可以靠 `a+1@`、`a+2@`… 批量注册，一次性邮箱同理。种子期有后台封禁和内容机审兜底，可以接受。改法：在 `authenticateWithCode` 新账号分支（`:1444` 事务前、OTP 校验之后）消耗 `gs:rl:register_ip:${HMAC(ipBucket)}`，`GS_REGISTER_IP_DAILY_LIMIT` **默认 5**。别名归一和一次性域名黑名单放到 V1.4 账号入口重构时再定，因为会改 `identifier_hash` 口径，需要先改契约。
- **M-4（存量）** `POST /api/visitors/ensure` 匿名创建游客行，没有 IP 限额，可以被刷爆 `users` 表和 Redis 会话。`V1.4-5` 取消游客后自然消失；过渡期可以先加单 IP 每小时 30 次。
- **L-1** `assertSmsIpBudget` 在同号码 60 秒冷却之前就已经扣减（`:1209`），用户连点「重发」也会消耗 IP 额度，在共享 NAT 下更紧。可以改成先 `check`，`gsIssueOtp` 成功后再 `consume`，同时要保留「先于冲突检查」这条防探测顺序。
- **L-2** 短信或邮件日帽在 `gsIssueOtp` 之后才拒绝。此时冷却已经生效，用户先看到「通道繁忙」，60 秒内重试又看到「发送太频繁」，前端提示前后不一致。
- **L-3** 缺少一条回归测试：`inviteRequired=false` 时带格式错误的 `inviteCode` 仍能注册，而且不写 `gs:rl:invite_fail:*`。建议加到 `tests/api/launch.api.test.ts`。

## 复审（2026-12-04，只核对 H-1 修复 diff）

**结论：可合并，H-1 已关闭，可以开放注册。**

- 验证：`env -u ALIBABA_CLOUD_ACCESS_KEY_ID -u ALIBABA_CLOUD_ACCESS_KEY_SECRET -u ALI_SMS_SIGN_NAME -u ALI_SMS_TEMPLATE_CODE SMS_MODE=off pnpm test:api tests/api/register-abuse.api.test.ts` 跑 8 条用例，全过。`pnpm typecheck`（含 server）通过。
- 线上核实：没有 AAAA 记录，服务器也没有全局 IPv6 地址，属于 M-1 的情况①。单 IP 限额不会让 v6 用户挤进同一个桶。

逐项核对：
1. **唯一出口与防探测顺序：通过。**
   - 唯一出口：全仓库只有 `sendEmailWithinBudget`（`account.service.ts:458`）调用 `sendOtpEmail`。`dispatchOtp:863` 和找回密码后台投递 `:1256` 都走这个出口，没有其他直连。
   - 防探测顺序：`assertEmailIpBudget` 在非找回密码用途下位于 `:1283`，在 `requireActiveProvider` 之后、所有冲突检查和存在性分支之前；找回密码用途位于 `:1198`，按「有没有 mailer」无条件消耗，与账号是否存在无关。
   - 用例覆盖了「超额后已注册和未注册地址的回包逐字段一致」以及「后台投递也占日帽」。
2. **IPv4 键逐字节一致：通过。** 新键是 `HMAC(authPepper, \`${scope}:${ipBucket(ip)}\`)`，scope 与旧字面量一致（`sms-ip`、`reset-ip`、`reset-submit-ip`、`pw-ip`、`invite-fail`）。对 IPv4，`ipBucket` 原样返回；空值返回 `'unknown'`，与旧口径 `clientIp || 'unknown'` 一致。Caddy 写入的 XFF 是纯 IPv4，所以线上现有窗口不会被重置。只有 `::ffff:` 映射写法的旧键会换桶，生产链路不会出现这种写法，可以忽略。
3. **游客升级共用注册额度：合理。** 游客升级同样产出一个正式账号，不计入的话，「`/api/visitors/ensure` 加升级」就能绕过上限。额度在 OTP 校验之后才消耗（`:1517`、`:1627`），不构成存在性侧信道；老用户登录分支提前返回，不占额度。
4. **日志零邮箱、零明文 IP：通过。** 新增日志只有 `{ purpose }`（`email_daily_cap_reached`）和 `{ channel, purpose, used, cap }`（`*_daily_budget_80pct`）。Redis 键和 ZSET 成员里只有 HMAC 和时间戳，用例已断言不含 IP 和 `@`。

复审遗留（低，不阻塞）：
- 邮箱单 IP 默认值是 20（我原建议 10），注册每日上限默认 10（原建议 5）。单 IP 仍可在约 4.5 小时内耗光每天 90 封的日帽，触发当天邮箱入口熔断，但 Resend 账号本身不会因超额或退信被冻结。要彻底消除这类熔断，得靠升级 Resend 档位，这是费用决策，交用户定。
- 注册额度在 OTP 校验之后、事务之前扣减，所以并发建号撞上 `raceOwner` 冲突时会白占 1 次额度；超限时验证码也已经被消耗，用户要重新获取。两者影响都很小。
- `assertEmailIpBudget` 和 `assertSmsIpBudget` 一样，在同地址 60 秒冷却之前就扣额度，连点「重发」会消耗 IP 额度（同原 L-1）。
