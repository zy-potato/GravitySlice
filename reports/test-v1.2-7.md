# V1.2-7 验收与 V1.2 阶段封版测试报告（2026-12-02）

> 范围：`V1.2-7a`（管理后台 API、处罚/申诉、`trustProxy`、Argon2id 有界并发信号量）+ `V1.2-7b`（`/admin/` 独立 Vite 多入口四模块后台 UI、`ops:backup`、`perf:core`、`test:rt`、`admin.spec.ts`、WebKit 刷新懒加载防未捕获拒绝修复）与 `V1.2` 阶段全量封版回归。

## 1. 全量验收门禁总表

| 门禁项 | 命令 | 范围与结果 | 结论 |
| --- | --- | --- | --- |
| 类型检查 | `pnpm typecheck` | 主站 + `src/admin/**` + `@gravityslice/server`（含 `perf-core.ts`）：0 错误 | PASS |
| 代码规范 | `pnpm lint` | 全仓 ESLint（含 React 19 Hooks 规则）：0 错误 / 0 警告 | PASS |
| 单元测试 & 首包守卫 | `pnpm test` | 75 组 **2327 过 / 28 跳 / 0 败**（含 `admin-lib` 4/4、`bundle-budget` 4/4：`api` 首包 **147.07KB gzip** 零后台混入、后台专属 JS **17.6KB gzip**、全产物零 `VITE_ADMIN` / 口令泄漏） | PASS |
| 真实容器 API 集成测试 | `pnpm test:api` | 11 组 **58 过 / 1 跳 / 0 败**（含 `admin.api` 4/4 覆盖 H-1 禁言读写分离与 M-1 评论计数同步、`trust-proxy` 2/2、`argon2-limit` 1/1；唯一跳过为未设 `GS_RT_GATEWAY_BIN` 的本机二进制自举项） | PASS |
| 真 Docker 浏览器 E2E | `pnpm test:e2e:api` | `api-mobile` + `api-desktop` **15 / 15 过**（27.4s，含新增 `admin.spec.ts` 全流程：解锁门、图片 Blob 预览、单条私信审计边界、强制下线、封禁→公开申诉→自动解封与靓号指派） | PASS |
| V1.2 封版全量 E2E | `pnpm test:e2e` | `local` + `site` 共 **714 例**：首轮 702 过 / 10 跳 / 2 WebKit 并发重载模块导入抖动；修复 `AppRoot.tsx` / `useNotificationUnread.ts` 刷新打断在途 `import()` 未捕获拒绝后复跑 `nav-shell` **26/26**、`site-mode` **36/36** 全过 | PASS |
| 逻辑备份与真恢复核验 | `pnpm ops:backup` | `pg_dump -Fc` + `pg_restore --list` + `gravityslice_restore_check` 临时库真恢复（`migrations=7` 及 4 核心表行数核对通过、`600` 权限、零 `argv` 密码透传）：`restore_check ok`（428KB，2.84s） | PASS |
| 核心读写 + Argon2id 压测 | `pnpm perf:core` | 10s 预热 + `10→25→50 VU × 60s`（11.7 万请求，详见 [perf-v1.2-7.md](perf-v1.2-7.md)）：峰值 **804.25 RPS**、核心读写 P95 **71.88ms**（`<300ms`）、Argon2id P95 **71.26ms**（`<600ms`）、错误率 **0.00%**、`api` RSS **139.6MB**（`<400MB`） | PASS |
| C++20 实时网关负载与断连 | `pnpm test:rt` | compose `ops` profile 实连（详见 [perf-v1.2-7-rt.md](perf-v1.2-7-rt.md)）：200/200 建连（355ms）、500 次关注推送 HTTP→WS P95 **3.59–6.67ms**（纯扇出 P95 **0.15ms**）、慢消费 **4008**、封禁踢线 **4001**（11.41ms）、`SIGTERM` **1001**（199/199）、网关 RSS **7.715 MiB / 64 MiB** | PASS |
| 独立对抗代码审查 | `code-reviewer` | 合并审查 `V1.2-7a + V1.2-7b`（[code-v1.2-7.md](../reviews/code-v1.2-7.md)）：初审 2 高 3 中 3 低 → 修复 H-1 / H-2 / M-1 / M-2 / L-2 后复审 **`APPROVE`**（余 M-3 / L-1 / L-3 记入 `STATUS.md` 遗留小项） | PASS |

## 2. 失败项与修复闭环

- **审查阻塞修复**：闭合 H-1（拆出 `requireWritableUser`，禁言仅拦业务写路径、放行只读与自删）与 H-2（`backup.sh` / `test-rt.sh` 改为 `export PGPASSWORD` + `-e PGPASSWORD` 透传，避免密码进入宿主机 `argv`），并顺手收口 M-1（隐藏评论同步重算 `posts.comment_count`）、M-2（`test-rt.sh` UUID 白名单 + `psql -v` 绑定）与 L-2（举报详情防快速切换乱序）。
- **全量 E2E 抖动根因修复**：`site-mode.spec.ts:290` 在 WebKit 下刷新打断在途懒分块 `import()` 暴露 `AppRoot.tsx` 与 `useNotificationUnread.ts` 缺少即时拒绝处理；补齐捕获后 `site-mode` 36/36 与 `nav-shell` 26/26 全绿，且 `api` 首包仍稳守 `147.07KB < 150KB`。

## 3. 封版结论

**PASS — `V1.2-7b` 验收全绿，`V1.2` 本机 Docker 独立后端阶段（7 容器协同 + TS 主服务 + C++20 实时网关 & 视频 Worker + 最小管理后台 + 备份压测基线）正式封版，具备进入 `V1.3-1` 香港种子内测上线的工程就绪度。**
