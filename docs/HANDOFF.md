# HANDOFF.md — 会话交接（每次会话结束前由负责人更新，新会话先读这里）

> 当前接棒：**无**。`V1.4-5`（取消游客访问 F2，高风险：前端全局路由守卫 + 移除「先逛逛」+ 桌面端 `/login` 左栏居中与右栏引力切片七色光谱/轨道氛围精修 + 后端退役 `/api/visitors/ensure` 403 与双层正式账号门禁 + D1 单帖只读分享落地 + D2 存量游客并入与 `0012` 迁移 30 天清理 + D3 仅 `local` 构建本机演示一键登录 + 全量 E2E 夹具迁移；顺手关闭 `code-v1.3-6b-register` M-4）**已完成全量门禁、独立双审、本地提交并发版香港**（2026-12-07，`90a67ee`，含 `api` 镜像 + `0012` 迁移 + 前端 `dist/` 与 `/admin/`，**未 `git push`**）。下一步：用户勾选启动 **`V1.4-6` 候选池**，V1.4 全部完成后再启动 `V-AgentReviewer`。

## 一、本轮 `V1.4-5` 结论（2026-12-07，Antigravity）

- **核心交付**（契约 [docs/data/v1.4-5-no-guest.md](data/v1.4-5-no-guest.md)）：
  1. **前端全局路由守卫与移除「先逛逛」**：`AppRoot.tsx` 除 `/login`、`/legal/*`、`/appeal`、DEV `/design` 与 D1 `/plaza/:postId` 外一律重定向 `/login?from=<原路径>`（沿用 `sanitizeReturnTo` 防开放重定向；显式退出登录经 `logoutFrom` 避免携带 `/me/settings`）；`LoginPage.tsx` 彻底移除 `login-guest-enter` /「先逛逛」；`identity.ts` 退役 `enterAsNewVisitor` 与 `ensureVisitor` 调用，改为返回 `registered` / `legacy-guest` / `none`。
  2. **后端游客票据退役与双层正式账号门禁**：`POST /api/visitors/ensure` 无条件返回 `403 auth_required`（零写库零签发 Cookie，顺手闭环 `code-v1.3-6b-register` M-4）；`helpers.ts`（`requireReadSession`/`requireWriteSession`）与 `signal.shared.ts`（`requireActiveUser`）双层强制 `isRegistered === true`；收口 `GET /api/visitors/:id`、`GET /api/slice-id/check`（同步修复 `src/admin/client.ts` 携带管理员 Token）、`GET /api/plaza/collections*` 与 `POST /api/realtime/ticket`。
  3. **D1 单帖只读分享落地**：复用 `/plaza/:postId`（已有二维码零失效）；新增 `GET /api/public/posts/:id`（最小 `PublicPostPreview` DTO 零坐标零 `authorId`/`sliceId` 零评论互动，IPv6 `/64` 滑窗 60/min 限频，`Cache-Control: private, no-store`，隐藏/删除/封禁/注销冷静期作者统一 404）与独立懒加载 `PublicPostPreviewPage.tsx`（含无登录依赖图片查看器 + 底部「登录查看更多」回跳完整详情，零首包增量）；公域图片读取补 `p.auto_hidden = false`。
  4. **D2 存量游客并入与 30 天清理**：存量游客设备落 `/login` 展示提示横幅 `login-legacy-guest-banner` 且步进表单默认勾选 `auth-merge-guest` 走现有 `verifyGuestClaimIfPresent` + `mergeGuestTx` 无损并入/升级；新增迁移 `server/migrations/0012_v14_5_guest_cleanup.sql`（部分索引 `idx_users_guest_cleanup`）+ `accountService.purgeExpiredGuests()`（`GS_GUEST_RETENTION_DAYS=30`，`FOR UPDATE SKIP LOCKED` + 原子 `WHERE is_registered = false AND status = 'guest'` + 事务外吊销 Redis 会话与清 S3）+ `server/src/app.ts` 每小时 Redis 分布式锁调度。
  5. **D3 仅 `local` 构建本机演示一键登录**：仅当 `VITE_DATA_MODE !== 'api'` 时 `/login` 渲染虚线 `login-demo-account`（`<DemoBadge />` + 校验 18 岁，走标准注册契约）；`bundle-budget.test.ts` 静态断言 `api` 产物零泄漏且 `< 150KB gzip`。
  6. **全量测试夹具迁移与文档同步**：迁移 `tests/api/*` 与全部 16+ `tests/e2e/*.spec.ts`，新增 `public-post-preview.test.ts` 与真后端 `api-smoke.spec.ts` 用例 4；同步更新 `docs/DATA.md`、`docs/PRODUCT.md`、`docs/DESIGN.md §21`、`docs/DECISIONS.md`、`docs/STATUS.md`、`docs/LEARNING.md §5` 与 `reports/test-v1.4-5.md`。
- **门禁与双审**：`pnpm typecheck && pnpm lint` 0 错 0 警；`pnpm test` 74/74 文件 1,240 过；真容器 `pnpm test:api` 17/17 文件 99 过 1 跳；本机全量 `pnpm test:e2e:local` 655 过 17 跳 0 败；冒烟 `pnpm test:e2e:smoke` 62/62 过；真后端 `pnpm test:e2e:api` 21/21 过 2 跳（`SMS_MODE=mock`）；独立 `code-reviewer`（[reviews/code-v1.4-5.md](../reviews/code-v1.4-5.md)）0 高 / 4 中 / 3 低放行、独立 `design-reviewer`（[reviews/design-v1.4-5.md](../reviews/design-v1.4-5.md)）0 高 / 2 中 / 4 低放行（中/低项已记入 `docs/STATUS.md`「遗留小项」）。

## 二、线上现状（2026-12-07 `V1.4-5` + `/login` 桌面精修全栈发版香港）

- 镜像：`api` / `realtime` / `video-worker` = **`90a67ee`**（`realtime`/`video-worker` 与 `e3f9282` 同摘要零重建打标）；`rustfs` digest 未变（`69bd3c4d8d79`）；`caddy` / `postgres` / `redis` 未动；**共 12 条迁移**（`0012_v14_5_guest_cleanup.sql` 已应用）。
- 前端：**`90a67ee`**（含 `V1.4-1`～`V1.4-5` 与 `/login` 桌面左栏居中 + 右栏七切片主题色轨道氛围）；备份 `dist-pre-90a67ee`（= `5fe765f`）；发版前库备份 `backups/gs-20261207T100018Z.dump`（`restore_check ok`，11 条迁移）。
- 冒烟实测：`/api/health` ok、`/api/config/public` = `{"authProviders":["phone","email"],"inviteRequired":false,"smsSignName":"恒创联众"}`、`POST /api/visitors/ensure` 403 `auth_required`、`GET /api/public/posts/<missing>` 404、`/gs-media/` 403、8 个页面与关键分块（`LoginPage-CdrB6YPF.js` / `PublicPostPreviewPage-DomYVFXw.js`）全 200、7 容器全 healthy、api 日志零 error / 零 PII / 零坐标。
- 回滚目标：前后端整体回滚至 `PREV=e3f9282` + `dist-pre-90a67ee`（`0012` 部分索引前向兼容）。

## 三、下一步（按顺序）

1. **用户体验 `https://gravityslice.cn/login`（桌面端左栏居中 + 右栏七切片色彩与轨道氛围）及 `V1.4-5` 无游客全链路与单帖分享落地**。
2. **`V1.4-6` 对标体验补齐（候选池，开工前由用户勾选）**：双击点赞、长按帖子快捷菜单、下拉刷新、顶部「N 条新帖」胶囊、评论楼中楼折叠、@ 提及、发帖自动存草稿、个人主页 Tab 吸顶、个人主页「搭子数」，以及顺手收口 `code-v1.4-5` M-1～M-4 与 `design-v1.4-5` M-1～M-2。
3. V1.4 全部完成后启动 **`V-AgentReviewer`**。

## 四、未决与提醒

1. **⚠ 会话 shell 环境可能仍导出 `SMS_MODE=local_code` 与阿里云短信 Key**：跑 `test:api` / `test:e2e:api` / 启动本机 api 前一律用 `env -u ALIBABA_CLOUD_ACCESS_KEY_ID -u ALIBABA_CLOUD_ACCESS_KEY_SECRET -u ALI_SMS_SIGN_NAME -u ALI_SMS_TEMPLATE_CODE SMS_MODE=off ...`。
2. `pnpm test:e2e` 默认只跑本机 mobile/desktop，api 档须另跑 `pnpm test:e2e:api`；`video-api` 预检 403 时先重启本机 api 让桶 CORS 重写。
3. 外部工具生成物（`.claude/settings.json`、`.mcp.json`、`AGENTS.md` 改动及 `.claude/CLAUDE.md`、`.codex/`、`.cursor/`、`.vscode/`）保持隔离未提交。严禁读取或提交 `.env`。仅本地 `git commit`，未 `git push`。
