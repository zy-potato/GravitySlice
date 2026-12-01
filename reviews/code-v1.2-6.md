# Code Review — GravitySlice V1.2-6（含 V1.2-5 C++20 网关联合复核）

Conclusion: **APPROVE（全部阻塞与高优问题已当场修复并复验闭环）**

## Summary

已完成 `V1.2-6` 全栈改动（C++20 `server/video-worker/`、`0006_media_stickers.sql`、私域聊天图片/视频与二期「切片精灵」贴纸包、前端懒加载与首包腾挪）及 `V1.2-5` C++20 实时网关（`server/realtime-gateway/`）的逐行深度审查与加固。审查发现的 C++20 系统级隐患（信号异步安全性、子进程组隔离、ISO-BMFF 64 位长度溢出与 `uuid/cmov` 漏检、`libcurl` 多线程 `NOSIGNAL`、Redis 长连接复用与跨重启 PEL 毒丸计数）以及 TS 后端阻塞缺陷（互关/搭子首次建聊直发图影 `23503` 外键冲突、拉黑删会话遗漏 S3 清理、游客转正 WS `4001` 与 `Set-Cookie` 竞态）均已在本次会话内直接修复并通过全套 ASan/UBSan/LSan、容器 API 与浏览器 E2E 验证。

## Remediated Issues（本轮发现并已修复）

- **[H-1 · C++20/POSIX] `server/video-worker/src/main.cpp`：信号处理函数直接调 `std::stop_source::request_stop()` 非异步信号安全**
  - 问题：`request_stop()` 内部持自旋锁并同步执行 `stop_callback`（如 `condition_variable_any` 互斥锁），`SIGTERM` 打断持锁路径会触发死锁。
  - 已修：改用标准 Linux **Self-Pipe Trick**（`pipe2(O_CLOEXEC|O_NONBLOCK)` + 信号内仅 `::write` 1 字节 + 独立 `std::jthread` `poll` 唤醒并调用 `request_stop()`）。
- **[H-2 · C++20/Linux] `server/video-worker/src/process.cpp`：子进程未建独立进程组、信号处置继承及子退出后孙进程持管道卡死**
  - 问题：`fork()` 后未 `setpgid(0, 0)` 且继承 `SIG_IGN`；低 fd 场景下 `writeFd.reset()` 可能误关 `1/2`；`reaped == true` 后若后台孙进程持写端会导致 `poll()` 无视 `deadline` 永久阻塞。
  - 已修：父子双端 `setpgid` + 子进程还原 `SIG_DFL` 与空掩码 + 低 fd 释放守卫；超时/退出按进程组 `kill(-pid, ...)` 清理，`reaped` 后非阻塞排空即断开读端（新增 `process_test` 第 4 例验证）。
- **[H-3 · C++20/Privacy] `server/video-worker/src/mp4_privacy.cpp`：64 位盒长加法溢出、截断放行及缺 `uuid`/`cmov`/`XMP_` 校验**
  - 问题：`offset + boxSize > span.size()` 在恶意 `size64 = UINT64_MAX` 下无符号回绕；尾部截断仅 `break` 未判 `malformed`；漏扫契约 §1.1 要求的 `uuid`、`cmov`、`XMP_` 及 `stbl/edts/traf/mvex` 容器，且未抹零 `free/skip/wide` 残留字节。
  - 已修：改为减法边界校验 `boxSize > span.size() - offset`、盒数 `100,000` 与深度 `16` 硬上限、截断即 `validContainer = false`、补全禁止/容器盒集合并清零占位盒载荷（新增 `mp4_privacy_test` 第 2–4 例验证）。
- **[H-4 · PostgreSQL/DM] `server/src/services/dm.service.ts`：互关或搭子首次私信直接发图片/视频触发 `23503` 外键冲突**
  - 问题：`conv === null` 时先调 `claimChatAttachment` 更新 `chat_images/media_videos.conversation_id`，后执行 `INSERT INTO direct_conversations`，违反外键约束。
  - 已修：先插入 `direct_conversations` 行，再执行 `claimChatAttachment` 与消息入库（新增 `media-video.api.test.ts` 第 4 例验证）。
- **[M-1 · C++20/Worker & S3] `server/video-worker/src/{worker,s3_client,sha256}.cpp`：多线程 `CURLOPT_NOSIGNAL`、Redis 重连风暴、毒丸跨重启计数与零分配 HMAC**
  - 已修：全 `CURL*` 句柄启用 `CURLOPT_NOSIGNAL=1L` 并校验 `fflush/ferror`；主循环与心跳线程改为长连接复用 + 可中断退避；`XAUTOCLAIM` 结合 `XPENDING` 读取持久化投递次数并在超限后同步删除 `staging_key`；严格校验 `isUuidLike(mediaId)` 与 `staging/` 前缀；`Sha256Hasher` 流式化消除 `hmacSha256` 堆分配，满足真 `noexcept`（新增 RFC 4231 测试向量）；日志去除原始 `e.what()`。
- **[M-2 · Backend S3 & Stream] `server/src/services/{safety.service,video-consumer,account.service,plaza.service}.ts`：拉黑删私信漏删 S3 私域媒体、`api-results` PEL 恢复与 `PoolClient` 顺序查询**
  - 已修：`safety.block` 事务删对话前收集 `chat_images`/`media_videos` 对象键并在提交后异步清理 S3；`video-consumer.ts` 增加启动与空闲 `XAUTOCLAIM` 回收；消除事务 `PoolClient` 上 `Promise.all` 并发 `query()` 的 `pg@9` 弃用告警。
- **[M-3 · V1.2-5 Realtime] `server/realtime-gateway/src/{gateway,main,health_probe}.cpp`、`server/src/security/session.ts`、`src/app/shell/AppRoot.tsx`：升级踢线竞态、Ping 洪泛慢消费与游客转正会话轮换**
  - 已修：网关循环线程引入有界 60s 踢线墓碑序号表闭合 `EXISTS -> completeUpgrade` 竞态（不误伤重登），上行 `ping` 回 `pong` 后补齐 64KB 慢消费 `4008` 拦截，修正 `SA_RESTART/EINTR` 注释与探针 `EINTR`；游客转正/登录轮换延迟 800ms 发旧会话 `kick` 且 `AppRoot` 监听 `isRegistered` 无缝重连新会话，根治 WebKit 旧 Cookie `401` 竞态与 SPA 转正断连。

## Low（记入遗留小项，不阻塞上线）

- **[L-1] 接头房间过期清理时的私域聊天媒体回收**：接头房间只读过期后历史行当前随信号保留；后续在归档清理旧 `meet_rooms` 定时任务中可一并批量回收关联 `chat_images`/`media_videos` S3 对象。
- **[L-2] `Dockerfile` 基础镜像标签固定**：`realtime-gateway` 与 `video-worker` 的 `debian:bookworm(-slim)` 可在 `V1.3-1` 上线构建前锁定 `sha256` digest。

## Verified Controls

- **隐私与内容边界**：视频强制经 `ffmpeg -map_metadata -1 -map_chapters -1 +bitexact` 重编码 + `neutralizeMp4Metadata` + `scanMp4Privacy` 双重把关，真容器实测 `+31.2304+121.4737/` GPS 零残留；陌生人请求态（`request`）对图片/视频/贴纸返回 `403 forbidden`；`/api/chat-media/*` 严格校验登录会话、成员资格、软删游标 `delSeq` 与双向未拉黑，违规统一 `404` 且响应头固定 `Cache-Control: private` + `nosniff` + `CSP sandbox`。
- **C++20 内存与并发安全**：`gs-realtime`（4/4 `ctest`）与 `gs-video-worker`（5/5 `ctest`）均在 macOS AppleClang 与 Linux GCC `ASan + UBSan + LSan (detect_leaks=1)` 下零警告编译、真容器转码及 `SIGTERM` 优雅退出 `exit=0` 零泄漏。
- **首包与平台守卫**：`platform-guard` 全绿；`VITE_DATA_MODE=api` 首包实测 **147.90KB gzip**（`151,447 B < 153,600 B`，余量 **2.10KB**）。
