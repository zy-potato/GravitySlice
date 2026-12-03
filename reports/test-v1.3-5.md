# test-v1.3-5 — 手机号短信登录前端适配与短信风控（2026-12-03）

档位：**高风险**（凭证 / 防枚举 / 短信轰炸 / 日志脱敏 + 香港发版）。代码提交 `3793dd7`。

| 门禁 | 范围 | 结果 |
| --- | --- | --- |
| `pnpm typecheck` | 前端 + server | 0 错 |
| `pnpm lint` | 全仓 | 0 错 |
| `pnpm test` | 单测 69 文件 | 1,213 过 / 11 跳过 |
| `pnpm test:api` | 真 Postgres + Redis 16 文件 | 89 过 / 1 跳过（`sms-login` 9 例含 H-1 跨入口回归） |
| `pnpm test:e2e`（本机全量） | mobile 375×812 WebKit + desktop 1280×800 | 617 过 / 9 跳过（设计内跳过） |
| `pnpm test:e2e:api` | 本机 Docker 8787，`SMS_MODE=mock` | 21/21（含新增 `sms-login-api.spec.ts` 双视口 4 例） |
| `pnpm test:e2e:smoke` | 核心冒烟 | 62/62（开发中途跑；全量本机已覆盖） |

## 本轮新增用例
- API：灰度联动（`SMS_MODE=off` 只给邮箱、仅邮箱优先、签名只在 local_code 下发且不泄露 AccessKey / 模板）；单 IP 手机号上限 429 且不占号码冷却、窗口滑出恢复、Redis 键与成员零明文 IP / 号码；全站日额度熔断 `unavailable` 与 24h 恢复；同一号码交替走登录 / 按号找回 / 按引力号找回 18 次，真实下发 ≤10（修复前 19）；`resetPassword` 单 IP 30 次后 429。
- 单测：`public-config.v135`（api 失败回退仅邮箱、签名裁剪与丢弃、缓存）；`sms.test` mock 仅回环来源放行。
- E2E：mock 真码注册登录，设置页只显示 `199****xxxx`，`body` 与 localStorage 无完整号码；伪造外发失败 → 提示、倒计时、「改用邮箱」切页签并聚焦，无「后续版本」字样。

## 日志脱敏抽查
本机 api 15 分钟日志 2,975 行：完整大陆手机号 **0** 处；`SMS_MOCK` 4 行只含尾号 4 位（mock 仅本机，生产拒绝启动）。

## 失败与处理
- `social.api` 1 例：测试进程同一 IP 连续注册 >10 个手机号触发新的单 IP 上限 → 测试夹具缺省放宽（专门限频用例仍显式收紧）。
- `sms-login-api` 用例 2：断言全过，仅被全局 console 守卫拦下伪造 503 的资源错误 → 只放过本用例的 `status of 503`。

## 结论
门禁全绿；`code-reviewer` 初审 1 高（H-1）一轮关闭，复审 APPROVE。可发版。
