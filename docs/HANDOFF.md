# HANDOFF.md — 会话交接（每次会话结束前由负责人更新，新会话先读这里）

> 当前接棒：**待新开会话启动 `V1.2-4`（关注图谱、互动通知、私信与消息请求、黑名单与 `pg_bigm` 搜索、`P5`–`P6`，V1.2 本机 Docker 独立后端第四棒）**。
> 新会话只需读：`CLAUDE.md` + `docs/COLLABORATION.md`（含 §5.1 省流约定）+ 本文件 + `docs/STATUS.md` 中 `V1.2-4` 那一行与「遗留小项」+ `docs/ARCHITECTURE.md`（§1–§4）+ `docs/DATA.md`（先看顶部目录按行号跳读 §32–§37、§40–§41 及 [docs/data/v1.2-3-plaza.md](data/v1.2-3-plaza.md)；`V1.2-4` 新契约直接落盘至 `docs/data/v1.2-4-social.md`）+ `docs/LEARNING.md §2`。其他文档按需查章节，严禁整份通读 `src/data/store.ts` 或 `docs/DATA.md`。

## 当前位置（2026-11-27，Antigravity 主导完成 `V1.2-3` 与 `V1.2-3b` 全量遗漏补齐收口）

- **已完成**：比赛版（`2a60628`）→ `V1.0-2`（`f3a22f6`）→ `V1.1-1`（`9bdcbad`）→ `V1.1-2`（`0615c0b`）→ `V1.1-3`（`82bf729`）→ `V1.1-4`（`5c606ac`）→ `V1.1-5`（`979ce60`）→ `V1.1-6`（`6169bf4`）→ `V1.1-6b`（`fc65968`）→ `V1.1-7`（`c717817`）→ `docs` 研读契约（`2c18849`）→ `V1.2-1`（`63ab3eb`）→ `docs` 省流索引（`6a8a01f`）→ `V1.2-2`（`signals` / `meet`）→ `V1.2-3`（`b819545`）→ **`V1.2-3b` 遗漏功能补齐与高德真实联调收口**（契约 [docs/data/v1.2-3-plaza.md](data/v1.2-3-plaza.md)）：
  - **`S2` / `S3` 与群聊分成员搭子交互**：补全 `SignalCard.tsx` / `NearbyPage.tsx`「撤回」按钮（严格保持 `join-slot` 88×32px 不变式）、`SafetySheet.tsx` / `MeetRoomPage.tsx` 1v1 退房入口、`MySignalCard.tsx` / `useMySignals.ts` / `AppRoot.tsx` / `MePage.tsx` 续时 +30 分钟钮；后端与前端全链路打通群聊按 `targetVisitorId` 点「下次还约」与 `memberBuddyStates` 成员抽屉状态，同时收口 `code-v1.2-3` `L-5`。
  - **`api` 模式 RustFS 自定义头像与 `M-3` S3 对象清理**：`ProfileEditSheet.tsx` + `avatarMedia.ts` 在 `api` 模式下裁剪上传至 RustFS；`account.service.ts` 校验归属并置 `attached`（保持 `post_id IS NULL`），在更换/清空/合号（含继承游客头像过户）/逾期注销时异步清理废弃 RustFS 对象。
  - **高德真实联调与广场体验补全**：排查并将用户放入 `.env.example` 的 `AMAP_KEY` 安全迁移至 `.gitignore` 忽略的 `.env` 且还原 `.env.example`；新增 `dev:api` 脚本、`places.service.ts` 脱敏上游告警日志；补齐 `PostCard.tsx` 480w `?variant=thumb` 缩略图、桌面端 `plaza-refresh-btn`、`PlazaPage.tsx` `L-6` 下拉回推归零与 `SafetySheet.tsx` 双原因 `P2` 负反馈。
- **验收**：
  - `docker compose ps` 5 容器全部 `Up (healthy)`（`AMAP_KEY=SET` 已生效）；`GET http://127.0.0.1:8787/api/places/search?q=故宫博物院` 实测返回 HTTP 200 与 10 条真实高德 POI（经 GCJ-02→WGS-84 与 100m 吸附）。
  - `pnpm typecheck && pnpm lint` 0 错误；`pnpm --filter @gravityslice/server build` 通过（`dist/index.mjs 338.7kb`、`dist/migrate.mjs 6.3kb`）；`pnpm test` 68 组 **2279 过 / 28 跳**（`VITE_DATA_MODE=api` 首包 **148.21KB gzip**）。
  - `pnpm test:api` 4 组 **32/32 过**（`plaza.api.test.ts` 9/9，含群聊分成员 `wishBuddy` 与 RustFS 头像/`M-3` 清理；`signals` 9/9、`password` 5/5、`account` 9/9）。
  - 最后一次代码修改后复测：`respond.spec.ts` **16/16 过**、`meet.spec.ts` + `buddy.spec.ts` **49 过 / 1 跳**、`pnpm test:e2e:smoke` **58/58 过**；前序批次 `plaza`、`plaza-entry`、`privacy`、`account` 0 失败。报告 [reports/test-v1.2-3.md](file:///Users/zy/Personal/引力切片GravitySlice/reports/test-v1.2-3.md)。
- **审查**：`code-reviewer`（[reviews/code-v1.2-3b.md](file:///Users/zy/Personal/引力切片GravitySlice/reviews/code-v1.2-3b.md)）初审即 **APPROVE**（0 高 0 中 4 低；`L-1`~`L-4` 记入 `docs/STATUS.md`「遗留小项」；`code-v1.2-3` `M-3`/`L-5`/`L-6` 已关闭）。
- **研读卡**：`V1.2-3` 已归档至 `docs/LEARNING.md §5`。

## 下一步

1. **启动 `V1.2-4` 社交、通知、私信与搜索后端（`api` 模式）**：
   - 将新契约写入 `docs/data/v1.2-4-social.md` 并在 `docs/DATA.md` 顶部登记索引；
   - **关注图谱与个人主页**：关注/粉丝/互关表与密钥集分页、`getUserProfile` 他人主页、关注动态 `tab: 'following'` 真查询（替换 `V1.2-3` 空页占位）、`hideFollowLists` / `hideFromNicknameSearch` 与 `listBlockedUsers` 服务端落地；
   - **互动通知与私信（梯度防绕过）**：六类通知生成与聚合（评论/回复/赞/收藏/关注/转信号，含游标稳定性）、单项免打扰、`direct_conversations` / `direct_messages` 与陌生人 1 条消息请求梯度 + 敏感词拦截；
   - **中文搜索与 `P5` / `P6`**：评估并落地 PG 搜索方案（如 `pg_bigm` 扩展或等价中文检索 + HMAC 签名游标防刷次）、`P5` 评论点赞/作者赞过/`@互关或搭子`、`P6` 广场轻量 `#自由话题标签`（≤5 个/帖，过敏感词）；
   - **顺手与首包预算**：`VITE_DATA_MODE=api` 首包当前 **148.21KB** gzip（余 ~`1.79KB`），新增 `src/data/http/social.ts` 等域文件时继续走 `lazyDomain` 动态 `import()`；按需顺手收口 `code-v1.2-3b` L-1~L-4 及 `code-v1.1-*` 通知/私信/搜索遗留小项；PG/Redis 核心实现按 `LEARNING.md §2` 附简洁中文设计注释。
2. 之后：`V1.2-4b`（广场轻量推荐）→ `V1.2-5`（C++20 实时网关）→ `V1.2-6`（C++20 视频 Worker）→ `V1.2-7`（后台与压测）→ `V1.3`。

## 未完成与提醒

- 本地提交均未 `git push`，**没有任何远程备份**（严禁擅自 `git push`）。
- 5 个 Docker 容器（`gravityslice-{postgres,redis,rustfs,mailpit,api}-1`）当前处于健康运行状态，严禁双工具同时操作 `docker compose` 或 Playwright。
- 跑 Playwright E2E 前检查 `pgrep -fl "[p]laywright test"` 为空且 `uptime` 负载 `< 25`，命令前加 `caffeinate -i`。
- **`sites/functions/index.ts` 的 `dev` 开关**始终保持 `dev: false`；不修改 `.claude/`；不读 `.env` / 不泄露 `AMAP_KEY`。
- **`src/data/`、`src/lib/`、`src/demo/`** 严禁引用 React / DOM / `window`，确保 `platform-guard` 常绿。
