# 测试报告 — V1.4-5 取消游客访问（F2，高风险）

- 日期：2026-12-07
- 范围：前端全局路由守卫与移除「先逛逛」、后端游客票据退役（`POST /api/visitors/ensure` 403 + 双层正式账号门禁）、D1 单帖只读分享落地（`GET /api/public/posts/:id` + `PublicPostPreviewPage`）、D2 存量游客并入与 30 天定时清理（`0012_v14_5_guest_cleanup.sql` + `purgeExpiredGuests` + Redis 锁）、D3 仅 `local` 构建本机演示一键登录、`/admin/` 靓号查重鉴权适配、全量单测 / API / E2E 夹具迁移。
- 契约：[docs/data/v1.4-5-no-guest.md](../docs/data/v1.4-5-no-guest.md)
- 审查：[reviews/code-v1.4-5.md](../reviews/code-v1.4-5.md)（高 0 / 中 4 / 低 3，放行）、[reviews/design-v1.4-5.md](../reviews/design-v1.4-5.md)（高 0 / 中 2 / 低 4，放行）

## 一、自动化门禁结果

| 门禁 | 命令 | 结果 | 关键指标 / 说明 |
| --- | --- | --- | --- |
| 类型检查 | `pnpm typecheck` | ✅ 0 错 | 前端 + `@gravityslice/server` 均通过 |
| 静态规范 | `pnpm lint` | ✅ 0 错 0 警 | 含 React Compiler `react-hooks/refs` 检查通过 |
| 单元测试 + 预算 | `pnpm test` | ✅ 74/74 文件，**1,240 过**（11 跳） | 新增 `public-post-preview.test.ts`（3/3）；`bundle-budget.test.ts`（5/5）验证 `VITE_DATA_MODE=api` 首包 `< 150KB gzip` 且产物零 `login-demo-account` / `login-guest-enter` / 「先逛逛」泄漏，`platform-guard` 5/5 过 |
| 真容器 API 测试 | `SMS_MODE=off pnpm test:api` | ✅ 17/17 文件，**99 过**（1 跳） | 真实 PG16+PostGIS + Redis 7 + RustFS + Mailpit + C++20 Worker；验证 `ensure` 403、历史游客业务/实时/专题全 403、D1 最小 DTO / 隐藏封禁 404 / IP 60/min 429、D2 并入与 30 天 `purgeExpiredGuests` 原子保护（并发正式账号不被误删） |
| 全量本机 E2E | `pnpm test:e2e:local` | ✅ **655 过** / 17 跳 / 0 败（共 672） | 覆盖 375 WebKit 与 1280 Chromium 全量 16+ spec；首次全跑抓出并修复 `AppRoot` 显式退出携带 `?from=/me/settings` 的真实缺陷 |
| 冒烟 E2E | `pnpm test:e2e:smoke` | ✅ **62/62 过** | `nav-shell`、`visitor-identity`、`account` 双视口全绿 |
| 真后端浏览器 E2E | `SMS_MODE=off pnpm test:e2e:api` | ✅ **21/21 过**（2 跳 `SMS_MODE=mock`） | 连本机重建后 Docker `api`/`realtime`/`video-worker`；新增 `api-smoke.spec.ts` 用例 4 验证无「先逛逛」与 D3、匿名访问 D1 单帖预览 + 登录后回跳完整详情；抓出并修复 `/admin/` `checkSliceId` 漏带管理员 Token 真实缺陷 |

## 二、真后端与实机关键核验点

1. **后端游客退役与防绕过**：`POST /api/visitors/ensure` 恒返 `403 auth_required`（零写库零签发 Cookie）；历史游客 Cookie 访问 `/api/signals`、`/api/posts`、`/api/plaza/collections*`、`/api/realtime/ticket`、`/api/visitors/:id`、`/api/slice-id/check` 均返 `403 auth_required`；匿名访问返 `401 unauthorized`；同步彻底关闭 `code-v1.3-6b-register` M-4。
2. **D1 公开最小边界**：`GET /api/public/posts/:id` 返回零坐标、零 `authorId`/`sliceId`、零评论/互动计数的 `PublicPostPreview`，响应头 `Cache-Control: private, no-store`，IPv6 `/64` 滑窗 60 次/分限频，自动隐藏/删除/封禁/注销冷静期作者统一 404；公域图片读取同步加 `auto_hidden = false` 过滤。
3. **D2 并入与 30 天清理**：`0012_v14_5_guest_cleanup.sql` 部分索引上线，`purgeExpiredGuests` 以 `FOR UPDATE SKIP LOCKED` + `WHERE is_registered = false AND is_demo = false AND status = 'guest'` 原子防误删，事务提交后清理 Redis 会话与 S3 对象；每小时调度由 Redis 锁防多实例重复跑。
4. **D3 构建隔离**：`VITE_DATA_MODE=api` 构建经 `bundle-budget.test.ts` 静态扫描确认零演示登录残留；`local` 模式登录页保留虚线「本机演示账号一键登录」并校验 18 岁。

## 三、双审结论与后续

- `code-reviewer`（[code-v1.4-5.md](../reviews/code-v1.4-5.md)）：**0 高阻塞，允许放行**；4 中 3 低已记入 `docs/STATUS.md`「遗留小项」（合同内 1 处 `data-testid` 文档笔误 L-2 当轮顺手修正）。
- `design-reviewer`（[design-v1.4-5.md](../reviews/design-v1.4-5.md)）：**0 高阻塞，允许放行**；2 中 4 低已记入 `docs/STATUS.md`「遗留小项」。
- **待用户确认发版**：本次含后端改造与 `0012` 数据库迁移，已做好本地提交准备，待用户确认后再执行香港服务器全栈发版与线上冒烟。
