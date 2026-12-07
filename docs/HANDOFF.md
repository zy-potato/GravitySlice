# HANDOFF.md — 会话交接（每次会话结束前由负责人更新，新会话先读这里）

> 当前接棒：**待新开会话启动 `V1.4-6b`**。`V1.4-6a`（安全防刷收口、D1 落地页精修、个人主页搭子数 `C2` 与发帖正文 `@` 提及后端 `D2`：收口 `A1` `code-v1.4-5` M-1～M-4/L-1/L-3、`A2` `design-v1.4-5` M-1～M-2/L-1～L-4、`C5` `code-v1.3-6b-register` 防刷细项、`C2` 搭子数随关注列表隐藏、`D2` 迁移 `0013` `post_mentions` 与帖子提及通知去重）**已完成全套门禁、独立 `code-reviewer` 对抗审查（0 高 / 4 中 / 2 低放行）与本地提交**（2026-12-07，**未 `git push`、未改动香港线上 `90a67ee`**）。下一步：新开会话启动 **`V1.4-6b`（广场/评论/主页对标体验前端集中交付 + V1.4 封版）**，V1.4 全部完成后再启动 `V-AgentReviewer`。

## 一、本轮 `V1.4-6a` 结论（2026-12-07，Antigravity）

- **核心交付**（契约 [docs/data/v1.4-6-polish-and-mentions.md](data/v1.4-6-polish-and-mentions.md)）：
  1. **`A1`（`code-v1.4-5` M-1～M-4 + L-1/L-3）**：
     - M-1：`server/src/services/media.service.ts` 6 处公域图片/视频读回补查 `u.status = 'active'` 与无生效中 `admin_penalties` `ban` 处罚（头像 `post_id IS NULL` 照常放行）；
     - M-2：`server/src/redis/client.ts` 新增通用 Lua 命令 `gsReleaseLock`（原子 compare-and-del），统一落地至 `app.ts`（`gs:lock:guest_cleanup`）、`metrics.service.ts`（`gs:lock:metrics_rollup`）与 `trending.service.ts`（`${key}:lock`，兼收口 `code-v1.3-4a` L-2）；
     - M-3：`LoginCodeForm.tsx` / `PasswordLogin.tsx` 仅 `mergeGuest === true` 时传 `guestVisitorId`，并在 `legacyGuest` 会话失效 401 时经 `onLegacyGuestExpired` 自动清陈旧游客态防卡死；
     - M-4 & L-1/L-3：`GET /api/visitors/:id`（复用 `requireReadSession` 补回 DAU 打点）、非管理员 `GET /api/slice-id/check`、`GET /api/plaza/collections*` 补齐 DB 层 `requireActiveUser`；`purgeExpiredGuests` 改为 `await s3.deleteObjects(...).catch(warn)`；`bundle-budget.test.ts` 增扫 `demo@gravityslice.local`。
  2. **`A2`（`design-v1.4-5` M-1～M-2 + L-1～L-4）**：
     - `PublicPostPreviewPage.tsx` 仅 `post` 就绪渲染吸底 `<footer>`（消除异常态双橙主钮）；`EmptyState.tsx` 增 `headingAs="h1"` + 无标题帖补 `sr-only h1`；桌面媒体收敛、顶栏「登录/注册」降中性色、纯文字 `TextCover` 补底边距；
     - `LoginPage.tsx` 18 岁复选框收敛为单 `<label>` 并补全完整 `aria-label`。
  3. **`C5`（`code-v1.3-6b-register` 防刷细项）**：
     - `account.service.ts` 发码拆分为冲突前只读 `check` + 冲突/签发成功 `consume`（60s 冷却连点重发不扣 IP 额度，冲突探测照常扣减防枚举）；`gsIssueOtp` 前置日帽只读检查不落 60s 冷却；`sendEmailWithinBudget` 补真实收件地址盲索引每小时上限防三入口 3 倍刷信；`authenticateWithCode` / `upgradeGuestAccount` 事务内 `!raceOwner` 确认后再扣注册 IP 额度。
  4. **`C2`（个人主页「搭子数」）**：
     - `SocialCounts` 增 `buddyCount: number`，双端（`store.ts` + `social.shared.ts`）一致实现；他人开启 `hideFollowLists` 时服务端恒返 `0` 且 `UserProfilePage.tsx` 不渲染搭子格，未隐藏时本人可点进 `/me/footprint/buddies`、他人仅静态展示不可点开列表。
  5. **`D2` 后端与迁移（发帖正文 `@` 提及）**：
     - 新增迁移 `server/migrations/0013_v14_6_post_mentions.sql`（`post_mentions` 联合主键 + `idx_post_mentions_user` + `idx_notifications_post_mention_dedupe`）；`POST_MENTIONS_MAX = 5`，`createPost` / `editPost` 双端支持 `mentionIds`（仅互关或搭子且正常态，静默过滤陌生人/封禁/拉黑）；`buildPostView` 全仓 4 处调用点批量挂 `mentions`；通知复用 `kind='mention' AND comment_id IS NULL`（编辑防重复通知、`NotificationRow` 显示「在帖子里提到了你」直达帖子页）；D1 公开预览绝不含 `mentions`。
- **门禁与审查**：`pnpm typecheck && pnpm lint` 0 错 0 警；`pnpm test` 75/75 文件 1,244 过；真容器 `pnpm test:api` 18/18 文件 103 过 1 跳；受影响本机 E2E（`v144-login`/`social-graph`/`privacy`/`guest-readonly`/`notifications`/`me-hub`/`v136-ui`）0 败；`pnpm test:e2e:smoke` 62/62 过；真后端 `pnpm test:e2e:api` 23/23 过（详见 [reports/test-v1.4-6a.md](../reports/test-v1.4-6a.md)）；独立 `code-reviewer`（[reviews/code-v1.4-6a.md](../reviews/code-v1.4-6a.md)）**0 高 / 4 中 / 2 低放行**（中/低项已记入 `docs/STATUS.md`「遗留小项」，留待 `V1.4-6b` 开头顺手收口）。

## 二、线上现状（未改动，维持 2026-12-07 `V1.4-5` 发版态 `90a67ee`）

- 镜像：`api` / `realtime` / `video-worker` = **`90a67ee`**；**线上 12 条迁移**（`0013` 尚未发版，待 `V1.4-6b` 封版经用户同意后统一发版）；前端 **`90a67ee`**。
- 本机 Docker `api` 容器已重建并验证 `0013_v14_6_post_mentions.sql`（`SMS_MODE=mock`）。

## 三、下一步（按顺序）

1. **新开会话启动 `V1.4-6b`（广场/评论/主页对标体验前端集中交付 + V1.4 封版）**：
   - 开头先顺手收口 `reviews/code-v1.4-6a.md` M-1～M-4 / L-1～L-2（尤其是 M-2 读时过滤封禁/冷静期、M-3 `restoreLocalPosts` 恢复 `mentionIds`、M-4 视频/纯文字预览页 `maxWidth` 覆盖、L-2 `editPost` 集合比对）；
   - 集中交付 9 项前端对标体验：`B1` 发帖输入中防抖自动存草稿 + 轻字状态提示、`B2` 评论楼中楼展开后「收起回复」、`B3` 下拉刷新抽象复用至「附近信号」「消息/通知」、`B4` 评论输入框键入 `@` 自动唤起与关键词筛选、`C1` 长按帖子快捷菜单、`C3` 广场顶部「N 条新帖」胶囊、`C4` 自己个人主页「帖子/收藏」双 Tab 吸顶、`D1` 帖子卡片非媒体区双击点赞（零单击看图延迟 + 心形轻动效）、`D2` 发帖/编辑 `@` 提及前端交互与帖子正文展示；
   - `design-reviewer` 必审 + `code-reviewer` 复核（含 `6a` 中/低收口）；跑完整 V1.4 封版全量 `pnpm test:e2e` + `test:e2e:api`；本地 commit（发版香港前先征求用户同意）。
2. V1.4 全部完成并发版后，启动 **`V-AgentReviewer`**。

## 四、未决与提醒

1. **⚠ 会话 shell 环境可能仍导出 `SMS_MODE=local_code` 与阿里云短信 Key**：跑 `test:api` / `test:e2e:api` / 启动本机 api 前一律用 `env -u ALIBABA_CLOUD_ACCESS_KEY_ID -u ALIBABA_CLOUD_ACCESS_KEY_SECRET -u ALI_SMS_SIGN_NAME -u ALI_SMS_TEMPLATE_CODE SMS_MODE=off ...`。
2. `pnpm test:e2e` 默认只跑本机 mobile/desktop，api 档须另跑 `pnpm test:e2e:api`；`video-api` 预检 403 时先重启本机 api 让桶 CORS 重写。
3. 外部工具生成物（`.claude/settings.json`、`.mcp.json`、`AGENTS.md` 改动及 `.claude/CLAUDE.md`、`.codex/`、`.cursor/`、`.vscode/`）保持隔离未提交。严禁读取或提交 `.env`。仅本地 `git commit`，未 `git push`。
