# HANDOFF.md — 会话交接（每次会话结束前由负责人更新，新会话先读这里）

> 当前接棒：**待新开会话启动 `V1.2-4`（关注图谱、互动通知、私信与消息请求、黑名单与 `pg_bigm` 搜索、`P5`–`P6`，V1.2 本机 Docker 独立后端第四棒）**。
> 新会话只需读：`CLAUDE.md` + `docs/COLLABORATION.md`（含 §5.1 省流约定）+ 本文件 + `docs/STATUS.md` 中 `V1.2-4` 那一行与「遗留小项」+ `docs/ARCHITECTURE.md`（§1–§4）+ `docs/DATA.md`（先看顶部目录按行号跳读 §32–§37、§40–§41 及 [docs/data/v1.2-3-plaza.md](data/v1.2-3-plaza.md)；`V1.2-4` 新契约直接落盘至 `docs/data/v1.2-4-social.md`）+ `docs/LEARNING.md §2`。其他文档按需查章节，严禁整份通读 `src/data/store.ts` 或 `docs/DATA.md`。

## 当前位置（2026-11-27，Antigravity 主导完成 `V1.2-3` 广场后端、RustFS/Sharp、高德代理与多人信号群聊修复）

- **已完成**：比赛版（`2a60628`）→ `V1.0-2`（`f3a22f6`）→ `V1.1-1`（`9bdcbad`）→ `V1.1-2`（`0615c0b`）→ `V1.1-3`（`82bf729`）→ `V1.1-4`（`5c606ac`）→ `V1.1-5`（`979ce60`）→ `V1.1-6`（`6169bf4`）→ `V1.1-6b`（`fc65968`）→ `V1.1-7`（`c717817`）→ `docs` 研读契约（`2c18849`）→ `V1.2-1`（`63ab3eb`）→ `docs` 省流索引（`6a8a01f`）→ `V1.2-2`（`signals` / `meet`）→ **`V1.2-3` 广场内容、RustFS/Sharp、`P1`–`P4`、高德代理与 `S1` 多人信号群聊**（契约 [docs/data/v1.2-3-plaza.md](data/v1.2-3-plaza.md)）：
  - **首包拆包与 `api` 别名瘦身（`code-v1.2-2` L-4）**：将 `src/data/http/{authAccount,plaza,upload,stubs}.ts` 按需动态拆包，新增 `src/app/plaza/localPosts.api.ts` 并经 `vite.config.ts` `API_BUILD` 别名剥离 `localPosts` IndexedDB 代码，`VITE_DATA_MODE=api` 全口径首包实测 **147.48KB gzip**（`151,021 bytes` < 150KB 红线）。
  - **PostgreSQL `0003_plaza.sql` + RustFS 预签名直传 + `sharp` EXIF/GPS 清理**：新增 `posts`、`post_images`、`post_marks`、`post_comments`、`post_conversions`、`post_meetups`、`post_views`、`post_feedback`、`user_privacy_settings`；双 `S3Client`（`S3_ENDPOINT` / `S3_PUBLIC_ENDPOINT`）签发直传 `staging/`，`confirm` 阶段经 `sharp` 重解码剥离全部 EXIF/XMP/IPTC 生成 WebP 主图与 480w 缩略图并二次校验，随后立即删 `staging/` 原图；`/api/post-images/:id` 仅放行 `status='attached'` 且附 `nosniff` + `sandbox` CSP。
  - **广场全链路与 `P1`–`P4`**：HMAC-SHA256 签名键集游标分页（`local` 最新/最热 与 `discover`）+ 下拉刷新指示条、`post_feedback` 负反馈 + `personalizeEnabled` 总开关（`P2`）、`MeetRoomPage` 碰面后「发篇返图到广场」（`P3`）、`nearbyActive` 同城同切片 50km 模糊联动（`P4`）；收口 `code-v1.1-7` **M-2/M-3 与 L-1~L-6**。
  - **高德地点搜索服务端代理**：`GET /api/places/search` 读取服务端 `AMAP_KEY`（`/v3/place/text` + `/v3/geocode/geo` 兜底，仅传搜索词与可选城市，GCJ-02→WGS-84 + `snapToGrid(100)`，异常脱敏 503）；无 Key 自动回退内置 68 地点；前端 `AppRoot.tsx` 对 `api` 模式放开 `searchMore`。
  - **`S1` 多人信号群聊完整修复**：修复多人加入（`need > 1`）时前端按 1v1 显示混淆对话的问题——后端 `meet.service.ts` 对群聊消息附带发送者 `sender` 与 `lastMessage.senderName`（退出后历史消息仍保留昵称），前端 `MeetRoomPage.tsx` / `MeetMessageList.tsx` / `MeetRoomRow.tsx` / `useMeetRooms.ts` 支持群聊叠加头像与人数徽标、群成员抽屉（逐人举报/拉黑、回应方退出接头）、不同成员发言独立头像与昵称展示。
- **验收**：
  - `docker compose ps` 5 容器全部 `Up (healthy)`，`GET http://127.0.0.1:8787/api/health` 返回 `{"ok":true,"db":"ok","redis":"ok","postgis":"3.5 USE_GEOS=1 USE_PROJ=1 USE_STATS=1"}`。
  - `pnpm typecheck && pnpm lint` 0 错误；`pnpm --filter @gravityslice/server build` 通过（`dist/index.mjs 332.9kb`、`dist/migrate.mjs 6.3kb`）；`pnpm test` 68 组 **2279 过 / 28 跳**（`VITE_DATA_MODE=api` 首包 **147.48KB** gzip）。
  - 返工修复 `H-1`（`comment.service.ts` 与 `safety.service.ts` 统一 `posts FOR UPDATE -> post_comments FOR UPDATE` 锁序）与 `M-1` / `M-2` 并重建 `api` 容器后：`pnpm test:api` 4 组 **30/30 过**（`plaza.api.test.ts` 7/7、`signals.api.test.ts` 9/9、`password.api.test.ts` 5/5、`account.api.test.ts` 9/9）。
  - 定向 Playwright E2E（`plaza` / `plaza-entry` / `plaza-comments` / `perf-lists` / `privacy` / `meet`，`local` 夹具）**186 过 / 8 跳（194）**；`pnpm test:e2e:smoke` **58/58 过**。报告 [reports/test-v1.2-3.md](file:///Users/zy/Personal/引力切片GravitySlice/reports/test-v1.2-3.md)。
- **审查**：`code-reviewer`（[reviews/code-v1.2-3.md](file:///Users/zy/Personal/引力切片GravitySlice/reviews/code-v1.2-3.md)）初审 1 高 3 中 6 低；**H-1** 与 **M-1 / M-2** 已返工修复，经复审更新 Verdict 为 **APPROVE**；余 **M-3 与 L-1~L-6** 记入 `docs/STATUS.md`「遗留小项」。
- **研读卡**：已按 `docs/LEARNING.md §2` 归档至 `docs/LEARNING.md §5`（`V1.2-3`）。

## 下一步

1. **启动 `V1.2-4` 社交、通知、私信与搜索后端（`api` 模式）**：
   - 将新契约写入 `docs/data/v1.2-4-social.md` 并在 `docs/DATA.md` 顶部登记索引；
   - **关注图谱与个人主页**：关注/粉丝/互关表与密钥集分页、`getUserProfile` 他人主页、关注动态 `tab: 'following'` 真查询（替换 `V1.2-3` 空页占位）、`hideFollowLists` / `hideFromNicknameSearch` 与 `listBlockedUsers` 服务端落地；
   - **互动通知与私信（梯度防绕过）**：六类通知生成与聚合（评论/回复/赞/收藏/关注/转信号，含游标稳定性）、单项免打扰、`direct_conversations` / `direct_messages` 与陌生人 1 条消息请求梯度 + 敏感词拦截；
   - **中文搜索与 `P5` / `P6`**：评估并落地 PG 搜索方案（如 `pg_bigm` 扩展或等价中文检索 + HMAC 签名游标防刷次）、`P5` 评论点赞/作者赞过/`@互关或搭子`、`P6` 广场轻量 `#自由话题标签`（≤5 个/帖，过敏感词）；
   - **顺手与首包预算**：`VITE_DATA_MODE=api` 首包当前 **147.48KB** gzip（余 ~`2.52KB`），新增 `src/data/http/social.ts` 等域文件时继续走 `lazyDomain` 动态 `import()`；按需顺手收口 `code-v1.2-3` M-3（彻底注销/合并删号时同步删 RustFS 对象）与 `code-v1.1-*` 通知/私信/搜索遗留小项；PG/Redis 核心实现按 `LEARNING.md §2` 附简洁中文设计注释。
2. 之后：`V1.2-4b`（广场轻量推荐）→ `V1.2-5`（C++20 实时网关）→ `V1.2-6`（C++20 视频 Worker）→ `V1.2-7`（后台与压测）→ `V1.3`。

## 未完成与提醒

- 本地提交均未 `git push`，**没有任何远程备份**（严禁擅自 `git push`）。
- 5 个 Docker 容器（`gravityslice-{postgres,redis,rustfs,mailpit,api}-1`）当前处于健康运行状态，严禁双工具同时操作 `docker compose` 或 Playwright。
- 跑 Playwright E2E 前检查 `pgrep -fl "[p]laywright test"` 为空且 `uptime` 负载 `< 25`，命令前加 `caffeinate -i`。
- **`sites/functions/index.ts` 的 `dev` 开关**始终保持 `dev: false`；不修改 `.claude/`；不读 `.env` / 不泄露 `AMAP_KEY`。
- **`src/data/`、`src/lib/`、`src/demo/`** 严禁引用 React / DOM / `window`，确保 `platform-guard` 常绿。
