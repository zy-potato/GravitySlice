# HANDOFF.md — 会话交接（每次会话结束前由负责人更新，新会话先读这里）

> 当前接棒：**待新开会话启动 `V1.2-5`（实时通道：C++20 实时长连接网关 + 一期极简几何短码内置表情 `[gs:xxx]`）**，或由 **Claude Code** 对 `V1.2-4b` 做跨模型交叉复核后接续 `V1.2-5`。
> 新会话只需读：`CLAUDE.md` + `docs/COLLABORATION.md`（含 §5.1 省流约定）+ 本文件 + `docs/STATUS.md` 中 `V1.2-5` 那一行与「遗留小项」+ `docs/ARCHITECTURE.md`（§1–§6.1）+ `docs/LEARNING.md §2–§3`。严禁整份通读 `src/data/store.ts` 或 `docs/DATA.md`。

## 当前位置（2026-11-28，Antigravity 主导完成 `V1.2-4b` 全链路交付）

- **已完成**：比赛版（`2a60628`）→ `V1.0-2`–`V1.1-7` → `V1.2-1`（`63ab3eb`）→ `V1.2-2` → `V1.2-3`（`b819545`）→ `V1.2-3b` → `V1.2-4`（`a55add0`）→ **`V1.2-4b` 广场轻量个性化推荐（阶段 1 · R1–R3）与 `V1.2-4` 遗留收口**（契约 [docs/data/v1.2-4b-recommend.md](data/v1.2-4b-recommend.md)）：
  - **`code-v1.2-4` M-1~M-3 与联调小项全收口**：`searchUsers` 按空格/变体表情分段提取 bigram 与 `gs_extract_bigrams` 对齐（M-1）；`emitReactionNotification` 改 ≤4 轮 `ON CONFLICT DO NOTHING` + `UPDATE` 有界重试防 `23505`（M-2）；`0005_recommend.sql` 新增独立 `dm_request_quota` 表防 `block+unblock` 重置陌生人 24h 配额（M-3）；`PostCard` 露出最多 2 个 `#标签`、`PostDetailPage`/`SearchPage` 透传 `{ tag }` 精准过滤、`NotificationsPanel` 透传列表首条 `updatedAt` 作 `markNotificationsRead` `upTo`、新增真浏览器连 Docker `8787` 的 `tests/e2e/api-smoke.spec.ts`（`pnpm test:e2e:api`）。
  - **`R1` 隐私合规轻量用户画像 + `R2` 四路召回/曝光去重/打散重排**：落地 `0005_recommend.sql`（`user_interest_profiles` 与局部索引，零坐标/零性别年龄）、Redis Lua `gsRecReadSeen` / `gsRecMarkSeen`（24h 上限 500 条）、`recommend.shared.ts` / `recommend.service.ts`（30 天行为 7 天半衰期衰减、常驻城市白名单、同城热门/偏好切片标签/一二度关系/48h 新帖探索四路召回、同作者不连出/同切片最多连 2/每 5 条探索槽打散、Redis 短快照 `v:2` HMAC 游标与写路径脏标记）；`personalizeEnabled=false` 严格回退全局衰减热度并拒收 `v:2` 游标。
  - **`VITE_DATA_MODE=api` 首包预算守住 `< 150KB`**：清理 `NearbyPage`、`useNotificationUnread`、`VisitorAvatar` 3 处冗余静态导入，入口 JS 实测 **149.31 KB gzip**（`152,896 B < 153,600 B`）。
- **验收**：
  - `pnpm typecheck && pnpm lint` 0 错误；`pnpm test` 70 组 **2288 过 / 28 跳**（含新增 `recommend.test.ts` 3/3 与 `bundle-budget` 4/4）；`VITE_DATA_MODE=api` 首包 **149.31 KB gzip**。
  - `server/Dockerfile` 支持 `ARG NPM_REGISTRY`（本地传 `npmmirror` 构建），`docker compose ps` 5 容器健康；`0005_recommend.sql` 已入库，`EXPLAIN (ANALYZE, BUFFERS)` 实测命中 `idx_posts_slice_created`（0.050ms）与 `idx_dm_request_quota_sender_time`（0.012ms）；`pnpm test:api` 6 组 **40/40 过**（含 `recommend.api.test.ts` 与 `social.api.test.ts` M-1~M-3 回归）。
  - 定向本地 E2E（`plaza` / `search` / `notifications` / `privacy`）**96 过 / 2 跳**；真浏览器连 Docker `8787` `pnpm test:e2e:api` **4/4 过**；`pnpm test:e2e:smoke` **58/58 过**。报告 [reports/test-v1.2-4b.md](../reports/test-v1.2-4b.md)。
- **审查**：独立 `code-reviewer` 结论 **`APPROVE`**（[reviews/code-v1.2-4b.md](../reviews/code-v1.2-4b.md)，0 高 1 中 2 低；`M-1` 与 `L-1~L-2` 已记入 `docs/STATUS.md`「遗留小项」）。
- **研读卡**：`V1.2-4b` 已归档至 `docs/LEARNING.md §5`。
- **本地开发辅助脚本（2026-11-28）**：补齐独立本地开发种子脚本 [server/src/scripts/seed-local-dev.ts](../server/src/scripts/seed-local-dev.ts) 与根命令 `pnpm server:seed:dev` / `pnpm server:seed:clean`（内置 `DATABASE_URL` / `REDIS_URL` 本机白名单与防污染 `gravityslice_test` 硬守卫），幂等灌入 100 虚拟账号（`is_demo=true`，`GS90000001`~`GS90000100`）、200 篇广场帖与 100 条 200m 吸附信号供本机联调预览。

## 下一步

1. **启动 `V1.2-5`（实时通道：C++20 实时长连接网关 + 一期极简几何短码内置表情 `[gs:xxx]`）**：
   - 按 `docs/ARCHITECTURE.md §6.1`、`docs/LEARNING.md §2–§3` 与 `docs/STATUS.md` 落地独立 C++20 网关（`uWebSockets` + `redis-plus-plus`）：长连接鉴权（复用 Redis Session / Token）、心跳保活与僵尸连接清理、Redis Pub/Sub 扇出（接头房间、互动通知、文字私信毫秒级推送 + 断线重连 + 轮询兜底，并预留处罚实时踢线频道；不直连 PG 业务库），附完整中文设计注释与 ASan/LSan 零内存泄漏验证；
   - **一期内置表情**：16–24 个引力切片专属几何 SVG 行内短码 `[gs:xxx]`（覆盖约局/私信/评论，选择器懒加载不进首包、信号一句话不放大贴纸），同时守住 `VITE_DATA_MODE=api` 首包 `< 150KB` gzip；
   - 可顺手收口 `reviews/code-v1.2-4b.md` `M-1`（`SearchPage` `sameSession` 校验 `searchSession.query === urlQuery`）或按原定列表保留至合适轮次。
2. **之后顺序保持不变**：`V1.2-6`（C++20 异步视频 Worker + 聊天图片视频 + 二期「切片精灵」贴纸包 `type: 'sticker'`）→ `V1.2-7`（管理后台 + 实时踢线联动 + `trustProxy`/Argon2id 并发保护 + `pg_dump` + P95 < 300ms 压测）→ `V1.3`。

## 未完成与提醒

- 本地提交均未 `git push`，**没有任何远程备份**（严禁擅自 `git push`）。
- 5 个 Docker 容器（`gravityslice-{postgres,redis,rustfs,mailpit,api}-1`）当前处于健康运行状态，严禁双工具同时操作 `docker compose` 或 Playwright。
- 跑 Playwright E2E 前检查 `pgrep -fl "[p]laywright test"` 为空且 `uptime` 负载 `< 25`，命令前加 `caffeinate -i`。
- **`sites/functions/index.ts` 的 `dev` 开关**始终保持 `dev: false`；不修改 `.claude/`；不读 `.env` / 不泄露密钥；未跟踪的 `.vscode/` 切勿纳入提交。
- **`src/data/`、`src/lib/`、`src/demo/`** 严禁引用 React / DOM / `window`，确保 `platform-guard` 常绿。
