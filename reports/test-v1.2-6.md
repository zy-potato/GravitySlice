# 测试报告 V1.2-6（C++20 视频 Worker + 聊天富媒体 + 二期贴纸 + V1.2-7 前全量体检）2026-12-01

## 总表

| 套件 / 检查项 | 通过 | 失败 | 跳过 | 耗时 | 说明 |
| --- | --- | --- | --- | --- | --- |
| `pnpm typecheck && pnpm lint` | 全量 | 0 | 0 | 5s | 前端 + `@gravityslice/server` TS 严格检查与 ESLint 零错误 |
| C++ `ctest`（`realtime-gateway` + `video-worker`，ASan+UBSan） | 9 | 0 | 0 | 3.4s | 网关 4/4 + 视频 Worker 5/5（含 RFC 4231 HMAC、ISO-BMFF 64 位溢出/`uuid`/`cmov`、进程组回收） |
| Linux 容器 ASan+UBSan+LSan（`detect_leaks=1`）优雅停机 | 2 | 0 | 0 | 9s | `gs-video-worker` 与 `gs-realtime` 连 Redis 运行后收 `SIGTERM` 均 `exit=0` 零泄漏 |
| `pnpm test`（全量单测 + 契约 + 首包预算） | 2323 | 0 | 28 | 10.0s | 74/74 文件全过；含 `chatMedia.contract`、`gsStickers`、`platform-guard`、`bundle-budget` 4/4 |
| `pnpm test:api`（携 ASan 网关二进制 + ASan/LSan 视频 Worker 镜像） | 52 | 0 | 0 | 19.5s | 8/8 文件零跳过全过（含网关真握手推送第 8 条、视频去 GPS/Range 206/互关首条直发图影/毒丸隔离） |
| `pnpm test:e2e:api`（真浏览器连本机 Docker 7 容器） | 14 | 0 | 0 | 22.7s | `api-smoke`（4）+ `realtime-api`（6）+ `video-api`（4），WebKit 375 + Chromium 1280 零控制台报错 |
| `pnpm test:e2e:local`（V1.2-7 前本机全量回归） | 602 | 0 | 10 | 8.1m | 首跑 600 过 / 2 败（`plaza-hardening` 懒加载 `Welcome` 等待时序已修，单跑 30/30 全过） |
| `pnpm test:e2e:smoke`（核心冒烟） | 58 | 0 | 0 | 31.4s | `nav-shell` / `visitor-identity` / `account`（mobile + desktop）全过 |

## 首包体积实测（`NODE_ENV=production VITE_DATA_MODE=api pnpm build`）

- **`VITE_DATA_MODE=api` 全口径 JS 首包**：**147.90KB gzip**（`151,447 B / 153,600 B`），预算 `< 150KB`，余量扩至 **2.10KB（2,153 B）**（通过 `Welcome` 与 `geolocation` 按需拆包，较 `V1.2-5` 的 `149.25KB` 净减 `1.35KB`）。
- 新模块隔离校验：`gsStickers`、`ChatMediaActions`、`ChatMediaBubble`、`apiMediaUpload`、`realtime` 实现均位于动态懒加载分块，首包零混入内存或演示后端代码。

## 测试期捕获并已闭环的问题

1. **`dm.service.ts` 互关/搭子首次建聊直发图影 `23503` 外键冲突**：`conv === null` 时先调 `claimChatAttachment` 导致外键失败 → 调整为先插入 `direct_conversations` 再 `claimChatAttachment`，补 `media-video.api.test.ts` 第 4 例回归通过。
2. **游客转正 `POST /api/auth/upgrade` 时 WS `4001` 早于 `Set-Cookie` 3–5ms 触发 WebKit 旧 Cookie `401` 轮询**：会话轮换路径保持 Redis 立即删旧会话、延迟 800ms 发旧会话 `kick`，同时 `AppRoot` 监听 `isRegistered` 在转正后平滑重连新会话，`test:e2e:api` 14/14 零 console error。
3. **`plaza-hardening.spec.ts` L-1 懒加载首屏时序**：`Welcome` 拆为 `React.lazy` 后首轮无等待 `isVisible()` 读到空首屏 → 改为按 `gs.profile` 确定性等待勾选进入，复跑 30/30 通过。

## 结论

**全部通过，准予交付（`V1.2-5` 与 `V1.2-6` 双 C++20 微服务及 `V1.2-7` 前全栈功能均已闭环）。**
