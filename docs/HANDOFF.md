# HANDOFF.md — 会话交接（每次会话结束前由负责人更新，新会话先读这里）

> 当前接棒：**待新开会话启动 `V1.2-4b`（广场轻量个性化推荐 阶段 1，并在开头顺手收口 `code-v1.2-4` M-1~M-3 与 `#tag`/`upTo`/真 `api` 浏览器烟雾）**，或由 **Claude Code** 对 `V1.2-4` 做跨模型交叉复核后接续 `V1.2-4b`。
> 新会话只需读：`CLAUDE.md` + `docs/COLLABORATION.md`（含 §5.1 省流约定）+ 本文件 + `docs/STATUS.md` 中 `V1.2-4b` 那一行与「遗留小项」+ `docs/ARCHITECTURE.md`（§1–§4）+ [docs/data/v1.2-3-plaza.md](data/v1.2-3-plaza.md) / [docs/data/v1.2-4-social.md](data/v1.2-4-social.md)（`docs/DATA.md` 仅按顶部目录行号跳读对应章节）+ `docs/LEARNING.md §2`。严禁整份通读 `src/data/store.ts` 或 `docs/DATA.md`。

## 当前位置（2026-11-27，Antigravity 主导完成 `V1.2-4` 全链路交付与全量审阅排期落盘）

- **已完成**：比赛版（`2a60628`）→ `V1.0-2`–`V1.1-7` → `V1.2-1`（`63ab3eb`）→ `V1.2-2` → `V1.2-3`（`b819545`）→ `V1.2-3b` → **`V1.2-4` 社交、通知、私信与搜索独立后端 + `P5`–`P6`**（`a55add0`，契约 [docs/data/v1.2-4-social.md](data/v1.2-4-social.md)）：
  - **PG 检索评估与 `0004_social.sql`**：实测 `imresamu/postgis:16-3.5` 无 `pg_bigm` 扩展，拍板并落地 PG 16 原生 `IMMUTABLE` `2-gram + 1-gram` `text[]` `STORED` 生成列 + 部分 GIN 索引（记入 `docs/DECISIONS.md`）；完成 13 张新表（`follows`、`notifications` / `notification_actors` / `notification_dedupe` / `user_notification_settings`、`direct_conversations` / `direct_messages(seq)` / `user_dm_policies`、`user_meetups` / `user_achievements`、`post_comment_likes` / `comment_mentions` / `post_tags`）并在 Docker `gravityslice` 与 `gravityslice_test` 就绪。
  - **服务端 4 大新服务 + 多域联动**：落地 `social`、`notification`（6 类+`conversion`/`achievement`、`upTo` 标已读、免打扰、`getCommentContext`）、`dm`（1 条陌生人梯度、链接拦截、`ignored_by_recipient_at` 与 `deleted_seq`/`read_seq` 防绕过、互关/搭子升档、`dm_message` 举报）、`search`（单字/多字中文搜索、HMAC 绑定查询摘要游标、Redis 60s/20 次频控、`hideFromNicknameSearch`）；联动 `plaza`（`tab: 'following'`、P6 `#标签` 提取+敏感词校验）、`comment`（`P5` 评论赞/作者赞过/`@互关搭子`）、`signal`、`meet`（真实足迹+成就）、`safety`（全链路拉黑清理）、`account`（`mergeGuestTx` 全量迁移与请求升档）。
  - **`VITE_DATA_MODE=api` 首包守卫与收口**：`DataApi` 88 → 89（`HttpDataApi` 90 含 `logout`），删除 `stubs.ts`，动态拆出 `src/data/http/{social,dm}.ts`，`api` 首包降至 **148.17KB gzip**（`< 150KB`）；UI 补齐 `PostComments`/`CommentComposer`/`PostDetailPage`（P5 评论赞/同行 `@` 触发器/P6 `#标签` 胶囊）与 `NotificationRow`（`'mention'`）；顺手收口 `code-v1.2-3b` L-1~L-4、`code-v1.2-3` L-3/L-4 及 V1.1 对应遗留。
  - **全量审阅与排期决策**：完成 `V1.0-2`~`V1.2-4` 全量对齐审阅，已将 **`V1.2-7` 不提前（保留 `V1.2-4b` → `V1.2-5` → `V1.2-6` → `V1.2-7`）** 与 **两期专属几何表情/IP（一期 `V1.2-5` SVG 短码 + 二期 `V1.2-6` 贴纸包）** 写入 `DECISIONS.md` / `ROADMAP.md` / `STATUS.md`。
- **验收**：
  - `pnpm typecheck && pnpm lint` 0 错误；`pnpm test` 69 组 **2284 过 / 28 跳**（含 `bundle-budget` 4/4、`tags-and-p5` 5/5、`http.adapter` 11/11）；`VITE_DATA_MODE=api` 首包实测 **148.17KB gzip**。
  - `docker compose ps` 5 容器健康；`0004_social.sql` 已入库；`EXPLAIN (ANALYZE, BUFFERS)` 实测命中 `idx_users_name_bigrams_gin`（0.023ms）；`pnpm test:api` 5 组 **38/38 过**（含新增 `social.api.test.ts` 6/6）。
  - 定向 Playwright E2E（`social-graph` / `notifications` / `dm` / `privacy` / `search` / `plaza-comments`）**85 过 / 5 跳**；`pnpm test:e2e:smoke` **58/58 过**。报告 [reports/test-v1.2-4.md](file:///Users/zy/Personal/引力切片GravitySlice/reports/test-v1.2-4.md)。
- **审查**：独立 `code-reviewer` 结论 **`APPROVE`**（[reviews/code-v1.2-4.md](file:///Users/zy/Personal/引力切片GravitySlice/reviews/code-v1.2-4.md)，0 高 3 中 4 低；`M-1~M-3` 与 `L-1~L-4` 已记入 `docs/STATUS.md`「遗留小项」）。
- **研读卡**：`V1.2-4` 已归档至 `docs/LEARNING.md §5`。

## 下一步

1. **启动 `V1.2-4b`（广场轻量个性化推荐 阶段 1），开头先收口本轮全量审阅识别的小项**：
   - 修复 `reviews/code-v1.2-4.md` 3 项 Medium：`M-1` `searchUsers` 含空格/变体表情分词与 `gs_extract_bigrams` 对齐、`M-2` `emitReactionNotification` `ON CONFLICT` 重试防并发标已读 `23505`、`M-3` 陌生人私信 24h 去重上限改独立 Redis/表计数防拉黑解拉黑重置；
   - 补齐 3 项联调与体验小缺口：`PostCard.tsx` 露出 `#标签` 且 `SearchPage.tsx` 支持 `{ tag }` 精准标签过滤、`NotificationsPanel.tsx` 调用 `markNotificationsRead` 透传列表首条 `updatedAt` 作 `upTo`、新增精简真浏览器连接 Docker `8787` 的 `tests/e2e/api-smoke.spec.ts`；
   - 按 `docs/ROADMAP.md` 与 `docs/STATUS.md` 落地 `R1` 隐私合规轻量用户画像（PG + Redis，仅用切片/`#标签`/互动/模糊常驻城市/关系，严禁精确坐标与性别年龄）、`R2` 四路召回 + Redis 曝光去重 + 打散重排 + `personalizeEnabled=false` 衰减热度回退、`R3` 推荐区分度与零坐标自动化验证；继续守住 `VITE_DATA_MODE=api` 首包 `< 150KB` gzip（当前 `148.17KB`）。
2. **之后严格按原顺序推进（不提前 `V1.2-7`）**：
   - `V1.2-5`（C++20 实时长连接网关 + **一期极简几何短码内置表情 `[gs:xxx]`**，懒加载选择器不进首包、信号一句话不放大贴纸）→ `V1.2-6`（C++20 异步视频 Worker + 聊天图片视频 + **二期专属「切片精灵」贴纸包 `type: 'sticker'`**）→ `V1.2-7`（全部实体与双 C++ 服务齐备后统一落地管理后台、实时封号踢线联动、防代理/Argon2id 加固、`pg_dump` 备份与全链路 P95 < 300ms 压测）→ `V1.3`。

## 未完成与提醒

- 本地提交均未 `git push`，**没有任何远程备份**（严禁擅自 `git push`）。
- 5 个 Docker 容器（`gravityslice-{postgres,redis,rustfs,mailpit,api}-1`）当前处于健康运行状态，严禁双工具同时操作 `docker compose` 或 Playwright。
- 跑 Playwright E2E 前检查 `pgrep -fl "[p]laywright test"` 为空且 `uptime` 负载 `< 25`，命令前加 `caffeinate -i`。
- **`sites/functions/index.ts` 的 `dev` 开关**始终保持 `dev: false`；不修改 `.claude/`；不读 `.env` / 不泄露密钥；未跟踪的 `.vscode/` 切勿纳入提交。
- **`src/data/`、`src/lib/`、`src/demo/`** 严禁引用 React / DOM / `window`，确保 `platform-guard` 常绿。
