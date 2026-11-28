# HANDOFF.md — 会话交接（每次会话结束前由负责人更新，新会话先读这里）

> 当前接棒：**待新开会话启动 `V1.2-6`（C++20 异步视频安全转码 Worker + 聊天图片视频 + 二期「切片精灵」贴纸包 `type: 'sticker'`）**；用户已明确：`V1.2-5` 的后续补充测试交给 **Antigravity** 做（见下「交给 Antigravity 的测试」）。
> 新会话只需读：`CLAUDE.md` + `docs/COLLABORATION.md`（含 §5.1 省流约定）+ 本文件 + `docs/STATUS.md` 中 `V1.2-6` 那一行与「遗留小项」+ `docs/ARCHITECTURE.md`（§1–§6.2）+ `docs/LEARNING.md §2–§3`。严禁整份通读 `src/data/store.ts` 或 `docs/DATA.md`。

## 当前位置（2026-11-28，Claude Code 完成 `V1.2-5` 收尾）

- **已完成**：比赛版（`2a60628`）→ `V1.0-2`–`V1.1-7` → `V1.2-1` → `V1.2-2` → `V1.2-3` → `V1.2-3b` → `V1.2-4` → `V1.2-4b` → **`V1.2-5` 实时通道 + 一期内置表情**（契约 [docs/data/v1.2-5-realtime.md](data/v1.2-5-realtime.md)）：
  - **C++20 实时网关** `server/realtime-gateway/`（uWebSockets + redis-plus-plus，compose `realtime` 服务 8788）：TS 签发 30s 一次性票据（`POST /api/realtime/ticket`，Redis `SET PX NX` / 网关 `GETDEL` 核销，经 `Sec-WebSocket-Protocol` 传）、单频道 `gs:rt:evt` 瘦事件 + 网关按 userId 过滤扇出、`gs:rt:kick` 会话/用户踢线（4001）、同用户 >5 连接挤最旧（4009，客户端停泊）、64KB 背压 4008、心跳复验、优雅停机、ASan/LSan 容器零报告。
  - **TS 发布点** `server/src/realtime/publisher.ts`：事务提交后 `onCommit` 发布（ROLLBACK 丢弃），覆盖私信/通知/接头/信号；标已读事件只推本人（审查 H1）；拉黑只通知发起人。
  - **前端**：`src/data/realtime.ts` 纯 TS 重连客户端（懒加载），`AppRoot` 经 `shellBackground`/`realtimeWire`/`watchSystemNotify` 懒块接线，通道 open 时外壳轮询放宽到 60s 安全网；16 个几何 SVG 表情 `[gs:xxx]`（`public/emoji/gs-emoji.svg` sprite + `src/lib/gsEmoji.ts` + 懒加载选择器），覆盖私信/评论/接头/发帖编辑；顺手修 `code-v1.2-4b` M-1。
  - **本次续会话收尾**：① 修 D-1（桌面通知 70 条点行再返回滚动偏 36px）：`src/components/virtual.ts` 新增 `snapshot()` + `initialMeasurements`，`NotificationsPanel` 离开时存实测行高、返回时带回；② 上轮会话在临时目录做基线对照时把根 `node_modules/.pnpm/node_modules` 307 个提升软链指向已删除的 scratchpad（导致 server typecheck 报 `setCookie` 不存在），已离线重建提升目录（未改依赖与锁文件）。
- **验收**：单测 2317 过/28 跳（审查复审时）；`test:api` 47 过/1 跳（网关 E2E 需 `GS_RT_GATEWAY_BIN`）；`ctest` 4/4；`test:e2e:api` 10/10；表情 E2E 4/4；`test:e2e:local` 全量 595 过（3 失败已处置）；`test:e2e:smoke` 58/58；api 首包 **149.24KB**。**本次续会话按用户要求只跑小测试**：`typecheck`/`lint` 0 错误、`bundle-budget` 4/4、`perf-lists.spec.ts` 12/12（D-1 桌面 3/3 重复）。报告 [reports/test-v1.2-5.md](../reports/test-v1.2-5.md)。
- **审查**：`code-reviewer` 复审 **APPROVE**（[reviews/code-v1.2-5.md](../reviews/code-v1.2-5.md)，H1/H2 已关闭）；`design-reviewer` **APPROVE**（[reviews/design-v1.2-5.md](../reviews/design-v1.2-5.md)，3 中已修）；中/低项已记入 `docs/STATUS.md`「遗留小项」。
- **研读卡**：`V1.2-5` 已归档至 `docs/LEARNING.md §5`。

## 交给 Antigravity 的测试（用户 2026-11-28 指定，本会话未跑）

1. 全量单测 `pnpm test`（D-1 改了共享 `virtual.ts`，确认其他长列表无回归）。
2. `pnpm test:e2e:smoke` + `pnpm test:e2e:local tests/e2e/notifications*.spec.ts tests/e2e/plaza*.spec.ts`（虚拟列表受影响面）。
3. 起 Docker 后 `pnpm test:api` 与 `pnpm test:e2e:api`（实时推送与轮询兜底）。
4. 如有余力：`VITE_DATA_MODE=api` 构建后核对首包仍 `< 150KB`（余量约 0.76KB）。

## 下一步

1. **启动 `V1.2-6`**：C++20 异步视频 Worker（参数化 `ffmpeg`/`ffprobe` 子进程、并发锁 1、剥离 GPS/容器元数据）+ 聊天图片视频 + 二期「切片精灵」贴纸包 `type: 'sticker'`（陌生人首条私信请求禁发贴纸）；**开工先评估首包余量**；顺手项见 STATUS「遗留小项」中标 `V1.2-6` 的条目（表情低 1–6、回应方 `signal` 事件接入）。
2. 之后：`V1.2-7`（管理后台 + 实时踢线联动 + 网关 `test:rt` 自动化 + P95 压测）→ `V1.3`。

## 未完成与提醒

- 本地提交均未 `git push`，**没有任何远程备份**（严禁擅自 `git push`）。
- 6 个 Docker 容器（`gravityslice-{postgres,redis,rustfs,mailpit,api,realtime}-1`）当前处于健康运行状态，严禁双工具同时操作 `docker compose` 或 Playwright。
- 跑 Playwright E2E 前检查 `pgrep -fl "[p]laywright test"` 为空且 `uptime` 负载 `< 25`，命令前加 `caffeinate -i`。
- **`sites/functions/index.ts` 的 `dev` 开关**始终保持 `dev: false`；不修改 `.claude/`；不读 `.env` / 不泄露密钥；未跟踪的 `.vscode/` 切勿纳入提交。
- **`src/data/`、`src/lib/`、`src/demo/`** 严禁引用 React / DOM / `window`，确保 `platform-guard` 常绿。
