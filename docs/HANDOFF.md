# HANDOFF.md — 会话交接（每次会话结束前由负责人更新，新会话先读这里）

> 当前接棒：**视频上传与 C++20 `video-worker` 全面升级已完成全套验收与 `code-reviewer` 复审放行（0 高 0 中 0 低 `APPROVE`），待用户决定：① 是否将本次视频模块升级（零 DB 迁移，更新 `api`/`video-worker` 镜像、前端、`deploy/Caddyfile` 与 `docker-compose.prod.yml`）发版香港线上；② 或直接新开会话启动 `V-AgentReviewer`**。（2026-12-08，**未 `git push`、未改动香港线上 `8084ed9`**）。

## 一、本轮视频模块全面升级结论（2026-12-08，Antigravity）

- **核心交付**（契约同步至 [docs/data/v1.2-6-media-stickers.md](data/v1.2-6-media-stickers.md)）：
  1. **全平台格式扩展（Windows / macOS / iOS / Android）**：
     - 新增零 DOM 共享模块 [src/lib/videoFormats.ts](../src/lib/videoFormats.ts)（采用 `ReadonlyMap` 彻底杜绝原型链属性绕过），从原先 3 种格式扩展至 **14 类跨平台视频容器与扩展名**（MP4 / MOV / M4V / WebM / MKV / AVI / WMV / ASF / FLV / F4V / 3GP / 3G2 / TS / M2TS / MTS / MPG / MPEG / OGV），兼容空 `file.type`、`application/octet-stream` 与带 `codecs` 参数的 MIME；
     - `api` 模式下（广场发帖 `PostComposer.tsx` + 聊天媒体 `ChatMediaActions.tsx`）浏览器原生无法解码的系统格式（如 Windows AVI/MKV/WMV/FLV、iOS HEVC MOV、Android 3GP）不再挡回，而是 4 秒快速探测后进入「发布时云端转码」草稿态直传 RustFS，交由 **C++20 `video-worker`（FFmpeg 5.1）** 探测宽高时长并转码为全端兼容 H.264/AAC MP4（发布时自动按真实宽高推导卡片比例）。
  2. **时长放宽至 60 分钟、体积放宽至 1 GiB**：
     - `POST_VIDEO_MAX_MS` 升至 `3_600_000`（60 分钟 + 1 秒容差），`VIDEO_MAX_BYTES = 1 GiB`（安全落在 PostgreSQL `media_videos.byte_size` `int32` 上限内，零数据库迁移），预签名直传有效期扩至 30 分钟，`deploy/Caddyfile` 同步升至 `max_size 1050MiB`，`PosterSlider` >60s 自适应 1 秒步进，`draftRecord.ts` 草稿时长上限同步放宽至 60 分钟，本机演示模式聊天视频保留 50 MiB 堆内存防 OOM 守卫。
  3. **C++20 `video-worker` 解析与转码深度提速 + 隐私/内存加固**：
     - **智能两级流水线（[ffmpeg_cmd.cpp](../server/video-worker/src/ffmpeg_cmd.cpp) + [worker.cpp](../server/video-worker/src/worker.cpp)）**：单次 `ffprobe` 跳过 `attached_pic` 封面轨并按 Display Matrix 校正旋转与 `max(videoDur, formatDur)`；原片已是 8-bit `h264/yuv420p` 且 `≤ 1080p` 时走**零重编码快速重封装**（`-c:v copy -bsf:v filter_units=remove_types=6` 剥离 H.264 SEI 遥测/GPS + `-dn -sn -map_metadata -1 -map_metadata:s -1 -map_chapters -1 +faststart`，音频非 AAC 仅重编音频，耗时降至毫秒~数秒，异常自动无缝回退全量转码）；兼容转码通道采用 `GS_VID_FFMPEG_THREADS=2` + `-preset superfast -crf 25 -fps_mode vfr -ar 44100 -max_muxing_queue_size 1024`；
     - **O(1) 流式 ISO-BMFF 隐私审计（[mp4_privacy.cpp](../server/video-worker/src/mp4_privacy.cpp)）**：新增基于 POSIX `pread/pwrite` + RAII `UniqueFd` 的 `neutralizeMp4MetadataFile` / `scanMp4PrivacyFile`，直接跳过 `mdat` 像素载荷，64 KiB 恒定内存 `< 2ms` 完成 1 GiB 长视频复检（杜绝 512 MiB 容器 OOM），并同步拦截非 `vide/soun` 轨与 `cmov/gps /gpso`；
     - **工程稳健性**：封面抽帧失败自动回退 0ms、成品 MP4 与封面 `std::jthread` 并行上传（内包 `try/catch`）、libcurl 600s 传输超时 + `<1KB/s 30s` 低速熔断、`XAUTOCLAIM` 窗口对齐 `timeoutSec + 1500s`、启动清扫 `workDir` 孤儿目录、前端 `250ms→600ms→1500ms` 自适应轮询（上限 55 分钟）。
- **门禁与审查**：
  - C++20 `video-worker` Release 构建 + `ctest` **5/5 过**；ASan + UBSan + LSan **5/5 过（0 泄漏 0 UB）**；
  - `pnpm typecheck` 0 错；`pnpm lint` 0 错 0 警；`pnpm test` **77/77 文件 1,254 过 11 跳**（含首包 `<150KB gzip` 与平台无关守卫）；
  - 真容器 `pnpm test:api` **18/18 文件 104 过 1 跳**（覆盖 Windows AVI/MKV HEVC+Opus+GPS、iOS MOV HEVC+ISO6709、Android 3GP、75 秒长视频与快速重封装）；
  - Playwright E2E：受影响本地视频 E2E **36/36 过**、`pnpm test:e2e:smoke` **62/62 过**、真后端 `pnpm test:e2e:api` **27/27 过**（含真实浏览器上传 Windows `.avi` 走云端转码并在双端流畅播放）；
  - 独立 `code-reviewer`（[reviews/code-video-upgrade.md](../reviews/code-video-upgrade.md)）：初审 4 高 5 中 2 低全部当轮修复，**复审 `APPROVE`（0 高 0 中 0 低）**。

## 二、线上现状（未改动，维持 2026-12-08 `V1.4-6a+6b` 发版态 `8084ed9`）

- 镜像：`api` / `realtime` / `video-worker` = **`8084ed9`**；**线上 13 条迁移（13/13）**；前端 **`8084ed9`**；线上 Caddyfile 仍为 `52MB`。
- 本机 Docker 全部服务（含最新 `api` 与 `video-worker`）已重建并健康就绪（`SMS_MODE=mock`），`test:api` 与 `test:e2e:api` 均验证通过。

## 三、下一步（待用户拍板）

1. **可选 · 本次视频模块升级发版香港线上（须先经用户明确同意）**：
   - 无新数据库迁移；仅需构建推送 `api` + `video-worker` 新镜像、同步 `deploy/Caddyfile`（`1050MiB`）与 `docker-compose.prod.yml`（`GS_VID_FFMPEG_THREADS=2`、`cpus: 1.5`）、前端 `rsync --no-times` 并执行线上冒烟。
2. **启动 `V-AgentReviewer`（后台运维与内容审计 Agent，设计方案 [docs/V-AGENT-REVIEWER.md](V-AGENT-REVIEWER.md)）**：
   - 开工前按 `docs/STATUS.md` 顺手核对 `code-v1.3-4a` M-3（`registered_total` 每日汇总免全表扫）与 `design-v1.3-4c` 中-8（漏斗按分区口径）。

## 四、未决与提醒

1. **⚠ 会话 shell 环境可能仍导出 `SMS_MODE=local_code` 与阿里云短信 Key**：跑 `test:api` / `test:e2e:api` / 启动本机 api 前一律用 `env -u ALIBABA_CLOUD_ACCESS_KEY_ID -u ALIBABA_CLOUD_ACCESS_KEY_SECRET -u ALI_SMS_SIGN_NAME -u ALI_SMS_TEMPLATE_CODE SMS_MODE=off ...`（需跑 `sms-login-api` 时容器起 `SMS_MODE=mock`）。
2. 外部工具生成物（`.claude/settings.json`、`.mcp.json`、`AGENTS.md` 改动及 `.claude/CLAUDE.md`、`.codex/`、`.cursor/`、`.vscode/`）保持隔离未提交。严禁读取或提交 `.env`。仅本地 `git commit`，未 `git push`。
