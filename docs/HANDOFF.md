# HANDOFF.md — 会话交接（每次会话结束前由负责人更新，新会话先读这里）

> 当前接棒：**待新开会话启动 `V1.2-7`（最小管理后台 `/admin` + `trustProxy`/Argon2id 并发保护 + 全链路性能基准与 `pg_dump` 备份校验，已拍板方案在 [reports/plan-v1.2-7.md](../reports/plan-v1.2-7.md)）**。
> 新会话只需读：`CLAUDE.md` + `docs/COLLABORATION.md`（含 §5.1 省流约定）+ 本文件 + `docs/STATUS.md` 中 `V1.2-7` 那一行与「遗留小项」+ `reports/plan-v1.2-7.md` + `docs/LEARNING.md §2–§3`。严禁整份通读 `src/data/store.ts` 或 `docs/DATA.md`。

## 当前位置（2026-12-01，Antigravity 完成 `V1.2-6` 交付、双 C++20 微服务深度审校与 `V1.2-7` 前全量回归）

- **已完成**：比赛版（`2a60628`）→ `V1.0-2`–`V1.1-7` → `V1.2-1` ~ `V1.2-5` → **`V1.2-6` 视频转码与聊天富媒体 + 二期「切片精灵」贴纸包**（契约 [docs/data/v1.2-6-media-stickers.md](data/v1.2-6-media-stickers.md)）：
  - **C++20 异步视频 Worker** `server/video-worker/`（compose `video-worker` 服务，`cpus: '1.0'` / `mem_limit: 512m`）：Self-Pipe Trick 严格异步信号安全优雅停机、`fork()`+`execvp()`+`setpgid()` 参数化子进程与进程组超时回收、自研流式零分配 HMAC-SHA256 SigV4 + `libcurl`（`CURLOPT_NOSIGNAL`）、`ffmpeg` 单线程转码 720p H.264/AAC（`-map_metadata -1 -map_chapters -1 +bitexact +faststart`）+ 封面抽帧、ISO-BMFF 零拷贝原子中和与二次扫描（拦截 `udta/meta/uuid/cmov/XMP_/©xyz/loci/gps` 并防 64 位长度溢出）、Redis Stream 长连接复用与 `XAUTOCLAIM`+`XPENDING` 跨重启毒丸隔离（上限 3 次并清 `staging/`）。
  - **C++20 实时网关联合复核加固** `server/realtime-gateway/`：循环线程 60s 有界踢线墓碑表闭合异步升级与 `kick` 微秒级竞态（不误伤重登）、上行 `ping` 回 `pong` 补齐 64KB 慢消费 `4008`、修正 `SA_RESTART/EINTR` 注释与健康探针 `EINTR`；TS 会话轮换延迟 800ms 踢旧会话 + `AppRoot` 监听 `isRegistered` 平滑重连，消除游客转正旧 Cookie `401` 竞态。
  - **私域聊天媒体与二期贴纸**：`0006_media_stickers.sql`（`media_videos` / `chat_images` / 消息扩展列 / `meet_message` 举报）；`/api/videos/:id` 与 `/api/chat-media/*` 支持 HTTP `Range` `206`、私域严格校验会话+成员+`delSeq`+双向未拉黑并设 `Cache-Control: private`；修复互关/搭子首次建聊直发图影 `23503` 外键冲突及 `block` 删会话 S3 清理；12 枚「切片精灵」静态透明 WebP 贴纸（陌生人 `request` 态禁发图影与贴纸）；拆 `Welcome` 与 `geolocation` 懒加载，`VITE_DATA_MODE=api` 首包降至 **147.90KB gzip**（余量 **2.10KB**）。
- **验收**（报告 [reports/test-v1.2-6.md](../reports/test-v1.2-6.md)）：`typecheck`/`lint` 0 错误；双 C++ 服务 `ctest` **9/9**（网关 4/4 + 视频 Worker 5/5）+ Linux 容器 ASan/UBSan/LSan 优雅退出 `exit=0` 零泄漏；单测 74 组 **2323 过 / 28 跳**；`test:api` 8 组 **52/52 零跳过全过**；`test:e2e:api` **14/14**；`test:e2e:local` 全量 **602 过 / 10 跳 / 0 失败**；`test:e2e:smoke` **58/58**。
- **审查**：[reviews/code-v1.2-6.md](../reviews/code-v1.2-6.md) **APPROVE**（H-1~H-4、M-1~M-3 已当场闭环）。
- **研读卡**：`V1.2-6` 已归档至 `docs/LEARNING.md §5`。

## 下一步（启动 `V1.2-7` · V1.2 收官）

1. 按已拍板方案 [reports/plan-v1.2-7.md](../reports/plan-v1.2-7.md) 推进 **`V1.2-7`（管理后台与性能基准）**，注意与 `V1.2-6` 落地后的三处衔接：
   - **迁移文件号**：`0006_media_stickers.sql` 已占用 `0006`，后台迁移须命名为 **`server/migrations/0007_admin.sql`**；
   - **举报目标与媒体预览**：`reports.target_type` 已含 `'meet_message'`（`0006_media_stickers.sql:101`），`getReportTarget` 可一并支持 `meet_message` 快照及帖子视频/封面预览；
   - **首包零增量**：沿用方案拍板的独立入口 `admin/index.html` → `src/admin/main.tsx`，确保主站 `index.html` 首包（当前 147.90KB）0B 增量。
2. `V1.2-7` 完成后为 **V1.2 大版本阶段封版**，按 `CLAUDE.md` 三档分级跑完整全量 `pnpm test:e2e` + `pnpm ops:backup` + `pnpm perf:core` + `pnpm test:rt`。

## 未完成与提醒

- 本地提交均未 `git push`，**没有任何远程备份**（严禁擅自 `git push`）。
- 7 个 Docker 容器（`gravityslice-{postgres,redis,rustfs,mailpit,api,realtime,video-worker}-1`）当前全部处于 `healthy` 状态，严禁双工具同时操作 `docker compose` 或 Playwright。
- 跑 Playwright E2E 前检查 `pgrep -fl "[p]laywright test"` 为空且 `uptime` 负载 `< 25`，命令前加 `caffeinate -i`。
- **`sites/functions/index.ts` 的 `dev` 开关**始终保持 `dev: false`；不修改 `.claude/`；工作区未提交的外部索引工具生成物（`.codegraph/`、`.codex/`、`.cursor/`、`.vscode/` 等）切勿纳入业务提交。
- **`src/data/`、`src/lib/`、`src/demo/`** 严禁引用 React / DOM / `window`，确保 `platform-guard` 常绿。
