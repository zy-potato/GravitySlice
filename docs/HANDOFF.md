# HANDOFF.md — 会话交接（每次会话结束前由负责人更新，新会话先读这里）

> 当前接棒：**`V1.4-6a + V1.4-6b`（含迁移 `0013_v14_6_post_mentions.sql`）已统一全栈发版至香港线上（`8084ed9`，2026-12-08）并全部冒烟通过，`V1.4` 全阶段已线上闭环；下一步可新开会话启动 `V-AgentReviewer`**（仅本地提交，**未 `git push`**）。

## 一、本轮 `V1.4-6b` 结论（2026-12-07，Antigravity）

- **核心交付**（契约 [docs/data/v1.4-6-polish-and-mentions.md](data/v1.4-6-polish-and-mentions.md)）：
  1. **收口 `reviews/code-v1.4-6a.md` M-1～M-4 与 L-1～L-2**：
     - M-1：`server/src/services/account.service.ts` 并发越过只读 `check` 且 `consumeIpBudget()` 拒绝时，立即回滚刚写入的冷却键、OTP Hash 与目标小时窗成员；
     - M-2：`server/src/services/plaza.shared.ts` `loadPostMentionsMap`（及 4 处调用点传 `nowIso`）补齐 `u.status = 'active'` 与生效中 `ban` 过滤，`src/data/store.ts` 同步过滤 `pending_deletion`；
     - M-3：`src/data/constants.ts`、`src/data/index.ts`（`restoreLocalPosts`）与 `src/data/store.ts`（`seed`）打通 `StoredPost.mentionIds` 本机持久化恢复；
     - M-4：`PublicPostPreviewPage.tsx` 视频/纯文字外层拆 `md:max-w-[460px]` 容器，不再被内联 `style.maxWidth` 覆盖；
     - L-1 & L-2：`AppRoot.tsx` `onAuthRequired` 依赖恢复 `[]`；双端 `editPost` `mentionsChanged` 改无序集合比对。
  2. **发帖与评论体验（`B1` / `B2` / `B4` / `D2`）**：
     - `B1`：`PostComposer.tsx` 1.2s 防抖自动存草稿 + 轻字状态提示（`composer-autosave-status`），引入 `draftEpochRef` + `while (savingDraftRef.current)` 串行互斥彻底防孤儿草稿；
     - `B2`：`useComments.ts` + `PostComments.tsx` 楼中楼展开超过 3 条后展示「收起回复」（`comment-collapse`），保留缓存秒展并归还焦点；
     - `B4` + `D2`：新增 `mentionInput.ts` + `useMentionPicker.tsx` 统一支撑评论、发帖、编辑三处点击 `@` 与键入 `@关键词` 自动唤起/实时筛选（忽略邮箱 `@`、WAI-ARIA 规范 `listbox`/`option`、44px 触控热区）；`PostComposer` 全 4 处 `createPost` 与草稿箱支持 `mentionIds`，`PostEditSheet` 支持回显/增删/清空 `mentionIds`，`PostDetailPage` 展示可点击 `@昵称` 链接（D1 公开预览零泄露）。
  3. **广场 / 附近 / 消息 / 主页体验（`B3` / `C1` / `C3` / `C4` / `D1`）**：
     - `B3`：抽离 `usePullToRefresh.ts` + `PullToRefreshIndicator.tsx` 复用至广场、附近信号（`NearbyPage`）与消息/通知（`MessagesPage` 联动刷新私信/通知/房间）；
     - `C1`：新增懒加载 `PostQuickMenuSheet.tsx`（纯操作菜单合规、二级抽屉错峰切换防抢焦），`PostCard` 支持触屏 480ms 长按（防系统 callout/选字）与键盘 `Shift+F10`/`ContextMenu` 唤起；
     - `C3`：`usePlazaFeed.ts` + `PlazaPage.tsx` 后台 45s/回前台静默检测更新的帖子（按 `id + createdAt` 防推荐洗牌误报），顶部悬浮中性高对比「有 N 条新帖」胶囊一键合并回顶；
     - `C4`：`UserProfilePage.tsx` 仅本人主页渲染吸顶「帖子 / 收藏」双 Tab（实底 `bg-bg` 紧贴 `top-14`、方向键漫游），他人主页绝不露出、绝不请求收藏；
     - `D1`：`PostCard.tsx` 仅非媒体区（`post-card-body`）双击点赞 + 中性心形 480ms 轻动效（减弱动效静默、重复双击不误取消），媒体区与全屏预览钮 0ms 零延迟；
     - **首包守卫**：拆分 `src/app/shell/entrySheets.ts` 将 11 个懒路由抽屉预加载清单移出入口分块，`VITE_DATA_MODE=api` 全口径首包稳守 `< 150KB gzip`。
- **封版门禁与双审**：
  - `pnpm typecheck` 0 错；`pnpm lint` 0 错 0 警；`pnpm test` **76/76 文件 1,250 过 11 跳**；真容器 `pnpm test:api` **18/18 文件 103 过 1 跳**；全量 `pnpm test:e2e` **667 过 17 跳 0 败**（首轮 2 项高并发瞬态复跑 28/28 + 6/6 全过）；`pnpm test:e2e:smoke` **62/62 过**；真后端 `pnpm test:e2e:api` **25/25 过**（详见 [reports/test-v1.4-6b.md](../reports/test-v1.4-6b.md)）。
  - 独立 `code-reviewer`（[reviews/code-v1.4-6b.md](../reviews/code-v1.4-6b.md)）：**0 高放行**（5 中 2 低已当轮清零）；独立 `design-reviewer`（[reviews/design-v1.4-6b.md](../reviews/design-v1.4-6b.md)）：H-1/H-2 与 M-1～M-4 一轮闭环，**复审通过放行**。

## 二、线上现状（2026-12-08 香港全栈发版 `8084ed9`，`V1.4-6a + V1.4-6b` 已上线）

- **版本与镜像**：`api` / `realtime` / `video-worker` 与前端 `dist/` 均统一运行 **`8084ed9`**（全部 7 容器健康；`rustfs` digest `sha256:69bd3c4d8d79b74723bfd68c9fbd9085155d4d4b44a5a136d87502f3075cc68c` 未动）。
- **数据库迁移与发版前备份**：
  - 发版前备份：`dist-pre-8084ed9` + `backups/gs-20261207T160922Z.dump`（162,655 字节，12 条迁移，临时库 `restore_check ok`）。
  - 迁移状态：已停旧 `api`/`video-worker` 后显式跑 `migrate.mjs`（`1 applied`），当前线上 **13 条迁移**（最新 `0013_v14_6_post_mentions.sql`，`public.post_mentions` 已建表）。
- **线上冒烟全绿**：
  - `https://gravityslice.cn/api/health` → `ok:true / db:ok / redis:ok / postgis:3.5`；
  - `https://gravityslice.cn/api/config/public` → `authProviders:["phone","email"]`、`inviteRequired:false`；
  - `/gs-media/` 返回 `403`；`/`、`/login`、`/plaza`、`/admin/`、`/legal/terms`、`/legal/privacy` 均 `200`；线上 `index.html` 与 `admin/index.html` 与本机 `dist/` 字节完全一致；近 5 分钟 `api`/`realtime`/`video-worker` 日志零 error、零 PII、零坐标（`remoteAddress: "[REDACTED]"`）。
- 本机 Docker `api` 容器亦就绪（`SMS_MODE=mock`），`test:api` 与 `test:e2e:api` 均验证通过。

## 三、下一步

1. **启动 `V-AgentReviewer`（后台运维与内容审计 Agent，设计方案 [docs/V-AGENT-REVIEWER.md](V-AGENT-REVIEWER.md)）**：
   - 开工前按 `docs/STATUS.md` 顺手核对 `code-v1.3-4a` M-3（`registered_total` 每日汇总免全表扫）与 `design-v1.3-4c` 中-8（漏斗按分区口径）。
   - 建议先产出唯一契约 `docs/data/v-agent-reviewer.md` 与任务拆分再落地 Runtime、只读脱敏工具集、审计表迁移、`/admin/` SSE 交互流与 Eval 评测集。
2. **可选 · 真机体验巡检**：可在真机（iPhone Safari/微信、安卓 Chrome/微信）验收 `V1.4-6b` 线上新体验（发帖自动草稿、楼中楼收起、下拉刷新、长按快捷菜单、顶栏新帖胶囊、个人主页吸顶 Tab、卡片非媒体区双击点赞、发帖/编辑/评论 `@` 联想）。

## 四、未决与提醒

1. **⚠ 会话 shell 环境可能仍导出 `SMS_MODE=local_code` 与阿里云短信 Key**：跑 `test:api` / `test:e2e:api` / 启动本机 api 前一律用 `env -u ALIBABA_CLOUD_ACCESS_KEY_ID -u ALIBABA_CLOUD_ACCESS_KEY_SECRET -u ALI_SMS_SIGN_NAME -u ALI_SMS_TEMPLATE_CODE SMS_MODE=off ...`（需跑 `sms-login-api` 时容器起 `SMS_MODE=mock`）。
2. 外部工具生成物（`.claude/settings.json`、`.mcp.json`、`AGENTS.md` 改动及 `.claude/CLAUDE.md`、`.codex/`、`.cursor/`、`.vscode/`）保持隔离未提交。严禁读取或提交 `.env`。仅本地 `git commit`，未 `git push`。
