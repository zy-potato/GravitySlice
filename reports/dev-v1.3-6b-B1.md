# dev-v1.3-6b-B1：开放注册前的邮箱发码防刷

- 日期：2026-12-04｜角色：backend-engineer｜依据：`reviews/code-v1.3-6b-register.md`（H-1、M-1 代码层、M-2、M-3、L-3）

## 改动

| 项 | 实现 | 位置 |
| --- | --- | --- |
| ipBucket | IPv4 原样；`::ffff:` 映射还原为 IPv4；其余 IPv6 取 /64；空值 `unknown`。IPv4 键与旧版逐字节一致，上线不重置现有窗口 | `server/src/security/ipBucket.ts` |
| IP 键收口 | `ipRlHash(scope, ip)` = HMAC(authPepper, `${scope}:${ipBucket(ip)}`)，替换 `sms_ip` / `reset_ip` / `reset_submit_ip` / `pw_ip` / `invite_fail`，新增 `email_ip` / `register_ip`；不落明文 IP | `account.service.ts`（`ipRlHash`、`consumeWindow`） |
| H-1 单 IP 邮箱额度 | `assertEmailIpBudget`，`GS_EMAIL_IP_HOURLY_LIMIT` 默认 20。非找回密码：`provider==='email'` 时在冲突 / 存在性检查前消耗（与短信同一位置）；找回密码：`mailer` 存在即无条件消耗（不看账号状态）。超额 `rate_limited`/`code`「获取验证码太频繁，请稍后再试」 | 同上 |
| H-1 全站邮件日帽 | `sendEmailWithinBudget` 是验证码邮件的唯一外发出口（`dispatchOtp` 邮件分支 + 找回密码后台投递），`gs:rl:email_daily_budget` 24h 滑窗，`GS_EMAIL_DAILY_CAP` 默认 90；超额 `unavailable`「邮件通道暂时繁忙，请稍后重试」，告警只记 `{ purpose }`。`rg sendOtpEmail server/src/services` 只剩这一处 | 同上 |
| 80% 告警 | `warnDailyBudgetOnce`：用量 ≥ ⌈cap×0.8⌉ 时 `SET gs:rl:{sms,email}_daily_budget_warned NX PX 24h`，首次才 `warn({channel,purpose,used,cap})`，不含号码、邮箱或 IP | 同上 |
| M-2 | `GS_SMS_DAILY_CAP` 默认 500 → 200，接入 80% 告警 | `config.ts`、两份 compose |
| M-3 单 IP 注册上限 | `assertRegisterIpBudget`，24h 滑窗，`GS_REGISTER_IP_DAILY_LIMIT` 默认 10。`authenticateWithCode` 新账号分支在 OTP 校验与邀请码之后、建号事务之前消耗；**`upgradeGuestAccount` 也接入**（否则「`visitors/ensure` + 升级」可绕过）。超额 `rate_limited`（无 field）「当前网络今日注册的新账号过多，请明天再试」 | 同上 |
| env | `config.ts` 新增三项；`docker-compose.prod.yml` 用生产缺省（20/90/10，SMS 200）；`docker-compose.yml`（本机栈只投 Mailpit，E2E 同一网关 IP）缺省放大为 10000/100000/10000，SMS 200 | — |

## 测试

新增 `tests/api/register-abuse.api.test.ts`（8 例）：ipBucket 分桶；生产缺省值；单 IP 超额且先于冲突检查（已注册与未注册地址的回包三元组一致），找回密码同样计入，其他 IP 互不影响，键里不含明文，1 小时后窗口滑出；IPv6 同一 /64 共桶，`::ffff:` 映射地址与 IPv4 共桶；邮件日帽含找回密码后台投递，80% 标记只写一次，24h 后恢复；注册上限在错码时先报验证码错误，老用户登录不受影响，游客升级共用额度；L-3；短信 80% 告警。`tests/api/helpers.ts` 测试缺省同理放大三项。

## 遗留（不阻塞）

- `.env.example:64`、`.env.prod.example:49` 仍写 `GS_SMS_DAILY_CAP=500`，也没有三个新变量（根配置，需负责人改）。**线上 `.env` 如果显式写了 500，compose 的新缺省值不会生效**，需要负责人上服务器核对。
- 邮箱没有类似 `sms_to_*` 的「按真实收件地址」窗口：登录、按邮箱找回、按引力号找回三条入口交替，同一地址一小时最多约 3 倍 `AUTH_CODE_HOURLY_LIMIT` 封。单 IP 与日帽已经封住了上限，可以留到 V1.4 再做。
- L-1 / L-2 同样适用于邮箱：IP 额度在冷却之前就扣减；日帽在 `gsIssueOtp` 之后才拒绝。本轮按指示不改。
- 本机 api 容器未重建；跑 `test:e2e:api` 前要先重建。
