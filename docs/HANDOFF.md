# HANDOFF.md — 会话交接（每次会话结束前由负责人更新，新会话先读这里）

> 当前接棒：**待启动 `V1.2-7a`（`V1.2-7` 第 1 次任务，目标消耗 ~25% 额度：后端安全加固 `trustProxy`/Argon2id + `0007_admin.sql` + `/api/admin/**` 与 `/api/appeals` 全套后端闭环 + `pnpm test:api` 快验；第 2 次任务 `V1.2-7b` 在下一个 5h 额度完成 `/admin/` 独立入口前端 + 备份压测 + 合并终审与 `V1.2` 封版，已拍板方案见 [reports/plan-v1.2-7.md §7](../reports/plan-v1.2-7.md)）**。
> 新会话只需读：`CLAUDE.md` + `docs/COLLABORATION.md`（含 §5.1 省流约定）+ 本文件 + `docs/STATUS.md` 中 `V1.2-7` 任务表 + `reports/plan-v1.2-7.md`（坐标已二次校准至 `V1.2-6` 收口后，读取相关后端源码切片 `<= 6` 次后直接动笔）。严禁整份通读 `src/data/store.ts` 或 `docs/DATA.md`。

## 当前位置（2026-12-01，Antigravity 完成 `V1.2-6` 交付、双 C++20 微服务深度审校与 `V1.2-7` 前全量回归）

- **已完成**：比赛版（`2a60628`）→ `V1.0-2`–`V1.1-7` → `V1.2-1` ~ `V1.2-5` → **`V1.2-6` 视频转码与聊天富媒体 + 二期「切片精灵」贴纸包**（契约 [docs/data/v1.2-6-media-stickers.md](data/v1.2-6-media-stickers.md)）：
  - **C++20 异步视频 Worker** `server/video-worker/`（compose `video-worker` 服务，`cpus: '1.0'` / `mem_limit: 512m`）：Self-Pipe Trick 严格异步信号安全优雅停机、`fork()`+`execvp()`+`setpgid()` 参数化子进程与进程组超时回收、自研流式零分配 HMAC-SHA256 SigV4 + `libcurl`（`CURLOPT_NOSIGNAL`）、`ffmpeg` 单线程转码 720p H.264/AAC（`-map_metadata -1 -map_chapters -1 +bitexact +faststart`）+ 封面抽帧、ISO-BMFF 零拷贝原子中和与二次扫描（拦截 `udta/meta/uuid/cmov/XMP_/©xyz/loci/gps` 并防 64 位长度溢出）、Redis Stream 长连接复用与 `XAUTOCLAIM`+`XPENDING` 跨重启毒丸隔离（上限 3 次并清 `staging/`）。
  - **C++20 实时网关联合复核加固** `server/realtime-gateway/`：循环线程 60s 有界踢线墓碑表闭合异步升级与 `kick` 微秒级竞态（不误伤重登）、上行 `ping` 回 `pong` 补齐 64KB 慢消费 `4008`、修正 `SA_RESTART/EINTR` 注释与健康探针 `EINTR`；TS 会话轮换延迟 800ms 踢旧会话 + `AppRoot` 监听 `isRegistered` 平滑重连，消除游客转正旧 Cookie `401` 竞态。
  - **私域聊天媒体与二期贴纸**：`0006_media_stickers.sql`（`media_videos` / `chat_images` / 消息扩展列 / `meet_message` 举报）；`/api/videos/:id` 与 `/api/chat-media/*` 支持 HTTP `Range` `206`、私域严格校验会话+成员+`delSeq`+双向未拉黑并设 `Cache-Control: private`；修复互关/搭子首次建聊直发图影 `23503` 外键冲突及 `block` 删会话 S3 清理；12 枚「切片精灵」静态透明 WebP 贴纸（陌生人 `request` 态禁发图影与贴纸）；拆 `Welcome` 与 `geolocation` 懒加载，`VITE_DATA_MODE=api` 首包降至 **147.90KB gzip**（余量 **2.10KB**）。
- **验收**（报告 [reports/test-v1.2-6.md](../reports/test-v1.2-6.md)）：`typecheck`/`lint` 0 错误；双 C++ 服务 `ctest` **9/9**（网关 4/4 + 视频 Worker 5/5）+ Linux 容器 ASan/UBSan/LSan 优雅退出 `exit=0` 零泄漏；单测 74 组 **2323 过 / 28 跳**；`test:api` 8 组 **52/52 零跳过全过**；`test:e2e:api` **14/14**；`test:e2e:local` 全量 **602 过 / 10 跳 / 0 失败**；`test:e2e:smoke` **58/58**。
- **审查**：[reviews/code-v1.2-6.md](../reviews/code-v1.2-6.md) **APPROVE**（H-1~H-4、M-1~M-3 已当场闭环）。
- **研读卡**：`V1.2-6` 已归档至 `docs/LEARNING.md §5`。

## 下一步（分两次任务推进 `V1.2-7` · V1.2 收官）

1. **第 1 次任务 `V1.2-7a`（目标占用 ~25% 额度 · 纯后端安全与管理 API 闭环）**：
   - 按 [reports/plan-v1.2-7.md §7.1](../reports/plan-v1.2-7.md) 执行：落契约 `docs/data/v1.2-7-admin.md`（登记至 `docs/DATA.md`）+ 迁移 **`server/migrations/0007_admin.sql`**；落地 `trustProxy` 防伪造（`config.ts`/`app.ts`/`session.ts`/`docker-compose.yml`）+ Argon2id 并发信号量 `semaphore.ts`（`password.ts`）+ `.dockerignore`；落地 `admin.service.ts` + `routes/admin.ts`（覆盖 6 类举报聚合与详情含 `meet_message`、受控媒体流 `GET /api/admin/media/:source/:id`、`dm_message`/`meet_message` 单条查看与 `view_report_target` 审计、处置三分支、处罚与 `onCommit` `gs:rt:kick` 踢线、强制下线、申诉、迁入 `/api/admin/slice-id`、无会话 `POST /api/appeals`）及 `requireActiveUser` / `issueSessionForReply` 处罚拦截；
   - **省流快验（严控 25% 额度）**：不碰 `src/` 前端、不开子智能体、不跑 Playwright，补齐 `tests/api/{trust-proxy,argon2-limit,admin}.api.test.ts`，重建 `api` 容器后跑通 `pnpm typecheck && pnpm lint && pnpm test && pnpm test:api`，更新 `STATUS.md` / `HANDOFF.md` 并本地 `git commit`。
2. **第 2 次任务 `V1.2-7b`（下一个独立 5h 额度 · `/admin/` 前端 + 备份压测 + 合并终审与 `V1.2` 封版）**：
   - 按 [reports/plan-v1.2-7.md §7.2](../reports/plan-v1.2-7.md) 执行：独立 Vite 多入口 `admin/index.html` → `src/admin/**` 四模块 UI（确保主站 `index.html` 147.90KB 首包 **0B 增量**，更新 `bundle-budget.test.ts`）；实现并实跑 `pnpm ops:backup`、`pnpm perf:core`、`pnpm test:rt`；补 `tests/e2e/admin.spec.ts`；单开 1 名独立 `code-reviewer` 合并终审 `V1.2-7a + V1.2-7b`（`reviews/code-v1.2-7.md`）；按 `V1.2` 大版本阶段封版跑完整全量 `pnpm test:e2e`，归档 `LEARNING.md §5` 并本地 `git commit`。

## 未完成与提醒

- 本地提交均未 `git push`，**没有任何远程备份**（严禁擅自 `git push`）。
- 7 个 Docker 容器（`gravityslice-{postgres,redis,rustfs,mailpit,api,realtime,video-worker}-1`）当前全部处于 `healthy` 状态，严禁双工具同时操作 `docker compose` 或 Playwright。
- 跑 Playwright E2E 前检查 `pgrep -fl "[p]laywright test"` 为空且 `uptime` 负载 `< 25`，命令前加 `caffeinate -i`。
- **`sites/functions/index.ts` 的 `dev` 开关**始终保持 `dev: false`；不修改 `.claude/`；工作区未提交的外部索引工具生成物（`.codegraph/`、`.codex/`、`.cursor/`、`.vscode/` 等）切勿纳入业务提交。
- **`src/data/`、`src/lib/`、`src/demo/`** 严禁引用 React / DOM / `window`，确保 `platform-guard` 常绿。
