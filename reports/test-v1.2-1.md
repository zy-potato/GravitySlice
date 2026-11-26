# V1.2-1 测试与验收报告（2026-11-26）

范围：`V1.2-1` 独立后端基座（Fastify 5 + PostgreSQL 16 / PostGIS 3.5 + Redis 7 + Mailpit）、账号密码安全、会话/CSRF、`HttpApi` 适配器与 `VITE_DATA_MODE=api` 首包预算验收。

## 1. 验收总表

| 验收项 | 范围与条件 | 结果 |
| --- | --- | --- |
| `pnpm typecheck` | TypeScript strict（根仓 + `@gravityslice/server`） | **0 错误** |
| `pnpm lint` | ESLint 全仓（含新增 `tests/unit` 与 `tests/api`） | **0 错误** |
| `pnpm test`（Vitest） | 全量 67 文件（含 `password` 12/12、`bundle-budget` 4/4、`http.adapter` 8/8） | **2268 过 / 28 跳 / 0 败**（9.96s） |
| `pnpm test:api`（真实容器） | PG `gravityslice_test` + Redis DB 1 + Mailpit SMTP/API（`account` 9/9 + `password` 5/5） | **14 过 / 0 败**（1.57s） |
| 定向本地 E2E | `account.spec.ts` + `settings.spec.ts` + `privacy.spec.ts`（双端） | **28 过 / 0 败**（38.0s） |
| `pnpm test:e2e:smoke` | `nav-shell` + `visitor-identity` + `account`（双端） | **58 过 / 0 败**（27.2s） |

## 2. 关键实测指标与安全核验

1. **首包预算实测（Vite JS API，`NODE_ENV=production`）**：
   - `VITE_DATA_MODE=api`（DATA §41.5）：全口径首包 **148.8KB**（152,348 bytes，**< 150KB** 硬预算），CSS 另计 13.1KB；静态链与产物目录均无 `local-backend-*` 分块，且不含内存/演示逻辑。
   - 缺省 `local` 构建（DATA §40.4）：界面 + 框架 **147.9KB**（< 150KB）｜`local-backend` **53.2KB**｜全口径 **201.1KB**（205,871 bytes，< 210KB）｜CSS 另计 13.1KB。
2. **真实 Mailpit 邮件闭环**：无 `otpObserver` 下调用 `sendAuthCode(email)`，HTTP 响应不含 `demoCode`，经 SMTP `127.0.0.1:1025` 投递至 Mailpit（`127.0.0.1:8025`）并提取 6 位验证码完成注册。
3. **密码与防线实测**：
   - `users.password_hash` 为 `$argon2id$v=19$m=19456,t=2,p=1$...`，`pbkdf2-sha256$` 兼容登录后自动重哈希升级为 Argon2id；`tests/unit/password.test.ts` 补齐 `1000–1,000,000` 边界（`code-v1.1-6b` L-1）。
   - `setPassword` 踢掉同账号其他客户端会话并作废未用 `password_login` OTP 与旧登录票据。
   - 单引力号 5 次/15m 锁（含不存在账号）+ 按 IP 跨不同引力号 20 次/15m 喷洒锁（`code-v1.1-6b` M-1）生效。
   - 缺 `X-GS-Requested-With: fetch` / 错 `Origin` / 错 `Referer` / 缺或错 `X-GS-CSRF-Token` 均被 403 拦截；`Authorization: Bearer` 可免 CSRF 通过；`logout()` 立即吊销 Redis 会话；`trg_users_slice_id_immutable` 触发器拦截 `UPDATE users SET slice_id`（`42501`）；DB 零明文，盲索引为 HMAC-SHA256 且密文为 AES-256-GCM。
   - **H-1 回归**：未登录或持他人会话调用 `ensureVisitor({ id })`、`login-code` / `password/complete` 传 `guestVisitorId` 均被 `401 unauthorized` 拦截（原游客资料、`age_confirmed_at` 与会话完好）；持游客 Cookie 但缺 `X-GS-CSRF-Token` 触发合并被 `403 forbidden` 拦截；本人 Cookie + CSRF 可正常合并。

## 3. 失败项与结论

- **失败项**：无（全部门禁、契约与定向 E2E 一次通过）。
- **结论**：`V1.2-1` 单测、真实容器 API 契约与安全集成测试、首包预算守卫及定向本地 E2E 全部通过，满足阶段验收要求。
