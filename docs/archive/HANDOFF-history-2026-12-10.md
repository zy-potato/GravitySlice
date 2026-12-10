# HANDOFF 历史归档（截至 2026-12-10）

> 2026-12-10 瘦身时从 `docs/HANDOFF.md` 原样移来，仅作追溯，不再指导当前开发。当前接棒见 [../HANDOFF.md](../HANDOFF.md)。


> **2026-12-10 追加（Claude Code，拍板记录，下一棒 = Stage 0.5-1）**：用户按推荐拍板三项（已写入 DECISIONS、复盘、设计文档顶部、STATUS「第三段半」的进度表）：
> 1. 运行时选 **A 自研**；
> 2. **P2 同意**：任一信号升级到 Xing，全部干净才放行，放行区间抽检 5–10%；
> 3. **P4 同意**：写契约前插入 Stage 0.5。
>
> **下一会话做 `Stage 0.5-1`（纯文档，不写代码）**：
> 1. 回写 `docs/V-AGENT-REVIEWER.md`：§2 Layer 2 改为「一个运行时 + 三张图」，级联改为 P2 口径，§8 阶段计划插入 Stage 0.5。只改受影响段落。
> 2. 起草策略手册 v1 `docs/agent/policy-v1.md`：平台红线逐条写清「定义、正例、反例、易误杀例、处置档位」，覆盖变相约会、性别年龄筛选、烟酒牌局与深夜陪伴、站外引流、自曝隐私、诈骗、辱骂、提示注入。依据是 `CLAUDE.md` 红线与 `docs/V-AGENT-REVIEWER-JEV-SPIKE.md`。
> 3. 写标注规范与金标 schema（JSONL 字段：`id / text / labels / severity / route_expected / hard_case_type / source / notes`），存放在 `server/src/agent/eval/gold/`。
> 4. 首批约 60 条候选样本：只用合成或改写样本，零真实用户数据；明显违规、谐音隐晦、正常易误杀、注入、长文夹带各占一定比例。
> 5. 交用户逐条确认红线口径后收尾。
>
> 不派成员；纯文档与数据文件，无需跑测试。只读本条、`docs/agent/v-agent-reviewer-rethink.md` §2.2–§2.6、`docs/V-AGENT-REVIEWER-JEV-SPIKE.md` §2–§7、`server/src/agent/jevQuestions.ts`。

> **2026-12-10 追加（Claude Code，运行时对照 spike，接棒方不变）**：已完成 `V-AgentReviewer` 运行时对照 spike——自研 TS 图运行时（A）与 LangGraph.js 1.7.8 + PostgresSaver（B）各实现同一张 `audit` 图。业务节点共用，Jev / Xing 为录制回放假模型，用本机 PG 独立库 `gs_agent_spike`，不建迁移。场景包括跨进程 `SIGKILL` 崩溃、拨时钟 2 天、两进程并发审批、慢 worker 被接管、等人期间发版。报告 [reports/agent-runtime-spike.md](../reports/agent-runtime-spike.md)。**负责人建议 A**：A 的运行时 208 行，状态与审计 0 差异，并发审批 15/15 只成功一个；B 默认 15/15 双执行、6/15 处置与 State 相反，崩溃后审计重复，不兼容发版静默丢运行，新增约 61 MB 依赖。spike 中修复了 A 的 1 个 fencing 顺序 bug。代码在 `server/src/agent/spike-runtime/`（独立 package，已从 server tsconfig 排除）。**下一步：用户拍板 A / B**，同时拍板 P2 / P4。拍板后回写 `V-AGENT-REVIEWER.md`、`DECISIONS.md`、`STATUS.md`（插入 Stage 0.5）。验收：`pnpm typecheck` / `pnpm lint` 0 错；未改产品代码，未跑单测 / E2E；`gs_agent_spike` 库可随时 `DROP DATABASE`。

> **2026-12-10 追加（Claude Code，Agent 架构讨论）**：新建 [`docs/agent/`](agent/README.md)（通用《Agent 系统架构与开发框架选型手册》+ `V-AgentReviewer` 复盘提案 P1–P8）。**P1 方向已拍板**：一个持久化图运行时承载三张图（`audit` / `brief` / `ask`，详见复盘 §1.7）。**下一会话（接棒）= 运行时对照 spike**：自研 TS 图运行时 vs LangGraph.js，各实现同一张 `audit` 图（节点用录制回放的假 Jev/Xing，不连真模型、不建迁移），对比代码量、「worker 崩溃后恢复」与「人工 2 天后恢复」行为、执行状态与审计表一致性、依赖体积，产出 `reports/agent-runtime-spike.md` 供用户拍板；spike 代码放 `server/src/agent/spike-runtime/`，不进正式路由。P2–P8 仍待拍板。纯文档，无需跑测试。

> **2026-12-10 追加（Claude Code，用户临时任务，不改接棒方）**：整理 C++ 求职材料——新建 [`docs/cpp/`](cpp/README.md)（审核结论与补强清单、两份项目知识点手册、学习路线、简历草稿 v0），`LEARNING.md` 改为指向它，Antigravity 的 `cpp_projects_guide.md` 归档到 `docs/archive/`；两个 C++ 项目补充导读级中文注释（gateway +688 行、video-worker +1007 行，脚本校验只增删注释行；Release / ASan ctest：video-worker 10/10 + 10/10，gateway 4/4 + 4/4；两个 runtime 镜像均构建通过）。补注释时发现的中/低疑似问题已记入 STATUS 遗留小项。当前接棒方不变。

> 当前接棒：**待新开会话恢复主线 `V-AgentReviewer` Stage 0 剩余事项**（申请/摸底 Jev Key → 编写并确认契约 `docs/data/v-agent-reviewer.md`）。插队支线 **`VW-1` 已完成**（2026-12-09，Claude Code，代码 `843b6d4`，**仅本机验证、未发版**；本机 `video-worker` 容器已是 reactor 版）。下一次发版是否随带 reactor 模式待用户决定，回滚开关 `GS_VID_IO_MODE=blocking`。

> 当前接棒：**`V-AgentReviewer` Stage 0 两项前置数据遗留已收口并已于 2026-12-08 发版香港（TAG `8b14133`，无迁移，仅 api/realtime/video-worker 镜像 + 前端 dist 更新）：`registered_total` 改前一日快照 + 当日新增增量递推免全表扫（`metrics.service.ts`）；漏斗四项比率统一以曝光为分母并封顶 100%（`funnel.service.ts`，`/admin/` 漏斗表加口径说明，新增 `tests/unit/funnel-rates.test.ts`）。剩余 Stage 0：申请/摸底 Jev Key、编写并确认契约 `docs/data/v-agent-reviewer.md`（未写契约与代码）。回滚目标 `2f9ec9b`（前端 `dist-pre-8b14133`，发版前库备份 `gs-20261208T054823Z.dump`）。**（未 `git push`；验收：typecheck/lint 0 错、`pnpm test` 78 文件 1257 过、`test:api` 18/18 过、线上冒烟 health/config/`/`/`/admin/` 200、`/gs-media/` 403，按用户要求跳过 E2E）

> **2026-12-08 追加（Antigravity，预研 spike，非正式契约）**：`V-AgentReviewer` 开发前连通性验证完成——Jev（`@makers/jev`）问题集与阈值见 [V-AGENT-REVIEWER-JEV-SPIKE.md](V-AGENT-REVIEWER-JEV-SPIKE.md)；代码 `server/src/agent/{providers,jevQuestions,spikeEnv}.ts`；测试 `tests/unit/agent-providers.test.ts`（离线）与 `agent-live.spike.test.ts`（设 `GS_JEV_KEY`/`GS_LLM_KEY` 才跑）。二轮模型定为电信 `Xing4.1-Preview`（不稳定，需异步+降级）。未写正式契约；测试 key 未入库，建议轮换。门禁：typecheck/lint 0 错，`pnpm test` 79 文件 1273 过。当前接棒方不变。

## 〇、插队支线 `VW-1` 结论（2026-12-09，Claude Code）

- **交付**：video-worker 手写 epoll IoReactor + C++20 协程 I/O awaiter（契约 [data/vw-1-io-reactor.md](data/vw-1-io-reactor.md)，对外零协议变化）。
  - 新增 `src/io_reactor.{hpp,cpp}`：epoll + eventfd + 单 jthread + deadline 有序集合；LT + ONESHOT；就绪、超时、取消、停机四路原子 CAS，保证只唤醒一次；续体一律投回线程池恢复。
  - `runProcessAsync`：管道和 pidfd 一起等待，ENOSYS 时降级；与同步版共用 `spawnChild` 红线。
  - `worker.cpp` 通过 `runChild` 接入。停机顺序：`waitAllDone → reactor.stop → pool.shutdown → dispatcher → 心跳`；异常栈展开时由 `ReactorStopper` 兜底。
  - 新增配置 `GS_VID_IO_MODE=reactor|blocking`：Linux 默认 reactor，两份 compose 都已透传。
- **门禁**：
  - Release ctest 10/10。
  - ASan+UBSan+LSan ctest 10/10，零泄漏。
  - 可选 TSan：7 套 0 告警（aarch64 需要 `setarch -R`）。
  - 真容器 ASan 视频集成 5/5。
  - compose 启动日志 `io_mode=reactor workers=2 max_transcode=1`，SIGTERM 后 1s 内 `stopped gracefully`；已演练 blocking ↔ reactor 互切。
  - `typecheck` / `lint` 0 错；`pnpm test` 79 个文件，1273 过。
  - `test:api` 18 个文件，104 过；`test:e2e:api` 27/27。
- **审查**：[reviews/code-vw-1-io-reactor.md](../reviews/code-vw-1-io-reactor.md) 结论 **APPROVE（0 高 1 中 6 低）**。
  - 当轮顺手修：M-1（补「登记前/中取消」×5,000 的竞态用例）、L-1/L-5（补契约注释）、L-6（超时上界放宽）。
  - L-2～L-4 记入 STATUS 遗留小项。
- **bench**（[reports/vw-1-io-reactor-bench.md](../reports/vw-1-io-reactor-bench.md)）：
  - 8 个 `sleep 0.3` 并发：1 线程 2.62s → 0.30s；2 线程 1.30s → 0.31s。
  - `strace -c`（4 个 `sleep 2`）：ppoll 80 → 0，wait4 86 → 8，epoll_pwait 4，墙钟 8.06s → 2.01s。
- **回滚**：服务器 `.env` 写 `GS_VID_IO_MODE=blocking`，然后 `docker compose -f docker-compose.prod.yml up -d video-worker`，不用重新构建镜像。
- **注意**：GCC 12 在 `co_await` 完整表达式里遇到条件运算符产生的类临时量会重复析构。后续写协程时，把 awaiter 落成具名变量再 `co_await`。

## 一、本轮 C++20 `video-worker` 并发与协程架构升级结论（2026-12-08，Antigravity）

- **约束严守**：未改动任何前端界面、HTTP 接口与数据库结构；零新第三方依赖；保留 `fork/execvp/setpgid/waitpid`、O(1) 流式 ISO-BMFF 隐私审计、staging 清理与零敏感日志全部红线。
- **核心交付**：
  1. **手写 C++20 有界线程池**（[thread_pool.hpp](../server/video-worker/src/thread_pool.hpp) / [thread_pool.cpp](../server/video-worker/src/thread_pool.cpp)）：`std::jthread` + `std::stop_token` + `std::mutex` + `std::condition_variable_any`，新增 `GS_VID_WORKERS`（默认 `2`，范围 `1..8`）；有界队列支持 `post` 阻塞背压（含 `callerStop` 取消接力唤醒防丢失唤醒）与 `tryPost` 非阻塞拒绝；`shutdown()` 经 `shutdownMu_` 并发安全优雅排空并汇合全部线程，严禁 `detach`。
  2. **快慢通道隔离与防队头阻塞**（[semaphore_guard.hpp](../server/video-worker/src/semaphore_guard.hpp) / [worker.cpp](../server/video-worker/src/worker.cpp)）：
     - 主消费循环先获取 `inFlightSem`（上限 = `GS_VID_WORKERS`）再拉取 Redis Stream，天然背压防未开始任务滞留 PEL 或撑爆 `/tmp`；
     - 重度 `libx264` 软编阶段独占 `transcodeSem`（新增 `GS_VID_MAX_TRANSCODE`，默认 `1`，范围 `1..4`），Fast Remux、S3 下载/上传、流式 MP4 隐私审计均不占用转码信号量，消除「长视频软编阻塞短视频秒级 Remux」队头阻塞；
     - **连接线程隔离与原子回执**：主循环、心跳线程与新增 `RedisResultDispatcher` 各自独占一条 `sw::redis::Redis` 连接（绝不跨线程共享）；终态 `ready`/`failed` 经 `enqueueResultAndAck` 与 `XACK` 原子绑定在同一 `Command`（含 `resultSent` 幂等标记：`XADD` 失败绝不 `XACK`，`XADD` 成功但 `XACK` 瞬断重试绝不重复写结果流），取消绝不误 ACK；`VideoWorker::run` 严格按析构逆序声明 `dispatcher → inFlightSem → transcodeSem → tracker → pool` 防异常栈展开 UAF；`S3Client` 接入 `std::stop_token`（`CURLOPT_XFERINFOFUNCTION`）与 Linux `O_CLOEXEC`（`"wbe"/"rbe"`）。
  3. **轻量零依赖 C++20 无栈协程流水线**（[coro_task.hpp](../server/video-worker/src/coro_task.hpp) / [worker.cpp](../server/video-worker/src/worker.cpp)）：
     - 实现 `Task<T>` / `Task<void>`（惰性启动、RAII 独占移动句柄、`std::exception_ptr` 异常传播、`final_suspend` 对称转移防深链栈溢出、右值独占 `operator co_await() &&` 且对空/已消费句柄抛 `std::logic_error`）；
     - 业务落地两大 Awaitable：`scheduleOn(ThreadPool&, stop_token)` 切换线程池执行、`whenAll(Task<A>, Task<B>)`（无锁原子倒计数栅栏 `remaining=3`）在任务末尾真正并发上传成品 MP4 与封面图并在任一侧异常时等待双侧退出后统一回滚 S3 孤儿；顶层非阻塞 `spawnTask` 确保即使 `GS_VID_WORKERS=1` 也零线程池自死锁。
  4. **配置、注释与 C++ 单元测试**：同步更新 [CMakeLists.txt](../server/video-worker/CMakeLists.txt)、[config.hpp](../server/video-worker/src/config.hpp)/[config.cpp](../server/video-worker/src/config.cpp)、[docker-compose.yml](../docker-compose.yml)、[docker-compose.prod.yml](../docker-compose.prod.yml)；按 `docs/LEARNING.md §2` 补齐中文设计注释并归档秋招研读卡至 `docs/LEARNING.md §5`；新增 `thread_pool_test`、`coro_task_test`、`lane_isolation_test` 及 `config_test` 扩充（`ctest` 增至 8 套）。
- **门禁与审查**：
  - C++20 `target=asan`（ASan + UBSan + LSan）：`ctest` **8/8 全绿（0 泄漏 0 UB）**，真容器 ASan 视频集成测试 **5/5 过（8.74s）**；
  - 本机 Release `video-worker` 容器重建健康运行（`workers=2 max_transcode=1`）；
  - `pnpm typecheck` 0 错；`pnpm lint` 0 错 0 警；`pnpm test` **77/77 文件 1,254 过 11 跳**；
  - 真容器 `pnpm test:api` **18/18 文件 104 过 1 跳**；真后端 `pnpm test:e2e:api` **27/27 过（39.4s）**；
  - 独立 `code-reviewer`（[reviews/code-video-concurrency.md](../reviews/code-video-concurrency.md)）：初审 2 高 4 中 4 低 + 二轮揪出 1 高（H3 参数求值顺序）全部收口，**三轮终审 `APPROVE`（0 高 0 中 0 低）**。

## 二、上轮基线摘要（`85d4f55`：全平台视频格式、60 分钟/1 GiB 与快重封装）

- 已完成并本地提交为 `85d4f55`（审查 [reviews/code-video-upgrade.md](../reviews/code-video-upgrade.md) `APPROVE`）：14 类全平台格式（`src/lib/videoFormats.ts`）、60 分钟 / 1 GiB 上限（`deploy/Caddyfile` `1050MiB`）、Fast Remux + SEI 剥离 + O(1) 流式 `mp4_privacy`。

## 三、线上现状（已于 2026-12-08 统一发版香港 `gravityslice.cn` → **`2f9ec9b`**）

- **统一版本**：`api` / `realtime` / `video-worker` 镜像与前端 `dist/` 全部统一为 **`2f9ec9b`**（`linux/amd64` 推送阿里云香港 ACR）；`rustfs` 保持原锁定 digest（`sha256:69bd3c4d...`）；**线上 13 条迁移（13/13，零新增迁移）**；`deploy/Caddyfile` 已同步并重启 `caddy` 生效（`max_size 1050MiB`）；`video-worker` 日志确认 `workers=2 max_transcode=1`、常驻内存仅 `6.82 MiB`（7 容器总内存 `~232 MiB`）。
- **发版前备份**：旧前端已留存 `dist-pre-2f9ec9b`（旧镜像回滚目标 `8084ed9`）；数据库逻辑备份 + 真恢复核验通过（`gs-20261208T015656Z.dump`，`165,363 B`，`migrations=13`，`restore_check ok`）。
- **线上冒烟**：`/api/health` 200（`db/redis/postgis` 全 `ok`）、`/api/config/public` 200（`["phone","email"]`、`inviteRequired:false`）、`/gs-media/` 403、`/` 200、`/admin/` 200；Redis Stream `gs:vid:jobs` `pending=0, lag=0`；日志零 error 零 PII。
- 本机 Docker 全部服务（含最新 `api` 与并发升级版 `video-worker`）已重建并健康就绪（`SMS_MODE=mock`），`test:api` 与 `test:e2e:api` 均验证通过。

## 四、下一步

1. **启动 `V-AgentReviewer`（可信后台运营与内容审计 Agent，设计方案 [docs/V-AGENT-REVIEWER.md](V-AGENT-REVIEWER.md) 已于 2026-12-08 对齐升级）**：
   - **Stage 0**：用户申请 TypeSafe AI（Jev）API Key；收口 `code-v1.3-4a` M-3（`registered_total` 每日汇总免全表扫）与 `design-v1.3-4c` 中-8（漏斗按分区口径）；编写并确认唯一契约 `docs/data/v-agent-reviewer.md`。
   - **Stage 1 → 3**：第 1 棒双模型底座 + 自研三模式 Runtime + 8 只读工具 + 离线 Eval → 第 2 棒 `0014_agent.sql` + 公开域异步巡检 + 方案 B 先隐后审与滑窗熔断 + 持久审计 API → 第 3 棒 `/admin/` 控制台 + 真模型评测报告 + 观察期→防护期两步灰度上线。
2. **注**：工作区中 `src/app/login/LoginPage.tsx` 存在 2 处未提交标点改动（本次发版经独立干净 `2f9ec9b` 工作树构建，未覆盖或误发该文件），后续按需决定是否保留提交。

## 五、未决与提醒

1. **⚠ 会话 shell 环境可能仍导出 `SMS_MODE=local_code` 与阿里云短信 Key**：跑 `test:api` / `test:e2e:api` / 启动本机 api 前一律用 `env -u ALIBABA_CLOUD_ACCESS_KEY_ID -u ALIBABA_CLOUD_ACCESS_KEY_SECRET -u ALI_SMS_SIGN_NAME -u ALI_SMS_TEMPLATE_CODE SMS_MODE=off ...`（需跑 `sms-login-api` 时容器起 `SMS_MODE=mock`）。
2. 外部工具生成物（`.claude/settings.json`、`.mcp.json`、`AGENTS.md` 改动及 `.claude/CLAUDE.md`、`.codex/`、`.cursor/`、`.vscode/`）保持隔离未提交。严禁读取或提交 `.env`。仅本地 `git commit`，未 `git push`。
