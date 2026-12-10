# C++ 求职指导手册（总入口）

> 版本：2026-12-10，负责人整理。合并了三份材料，并按 VW-1（手写 epoll Reactor）完成后的现状更新：
> - `docs/LEARNING.md` 中与 C++ 相关的部分（§1 三层精力分配、§3 知识图谱、§4 四步闭环、§5 中 5 张 C++ 研读卡）；
> - Antigravity 2026-12-09 写的《两个 C++20 子项目秋招吃透指南》（已归档为 `docs/archive/cpp_projects_guide-2026-12-09.md`）；
> - 本轮对两个项目的代码审核结论。
>
> 原则：本目录是 C++ 方向的**唯一事实来源**。LEARNING.md 保留双工具通用契约和全部研读卡归档，C++ 内容以这里为准。

## 文件地图

| 文件 | 用途 | 什么时候看 |
| --- | --- | --- |
| `README.md`（本文件） | 审核结论、诚实边界、吃透方法、面试题库、电梯陈述 | 第一次看；每周复盘 |
| `learning-path.md` | 从零到面试的 8 阶段学习路线；岗位地图；《Linux 高性能服务器编程》章节 ↔ 项目对照 | 制定计划；每阶段开始前 |
| `realtime-gateway.md` | 项目一知识点手册（网络编程、Reactor、WebSocket、生命周期、背压、Redis Pub/Sub） | 学到网络编程时 |
| `video-worker.md` | 项目二知识点手册（进程、信号、线程池、协程、epoll Reactor、Redis Stream、MP4 解析） | 学到系统编程与并发时 |
| `resume.md` | 简历草稿 v0（两种写法 + 措辞避坑） | 投递前定稿 |

---

## 1. 两个项目在系统里的位置

```mermaid
flowchart LR
  FE["浏览器 / 客户端"] -- "WebSocket /rt + 一次性票据" --> GW["realtime-gateway<br/>C++20 + uWebSockets"]
  API["TS 主服务 Fastify"] -- "PUBLISH 瘦事件 / 踢线" --> R[("Redis")]
  R -- "SUBSCRIBE 订阅线程" --> GW
  GW -- "GETDEL 票据 / EXISTS 会话" --> R
  API -- "XADD gs:vid:jobs" --> R
  R -- "XREADGROUP / XAUTOCLAIM" --> VW["video-worker<br/>C++20 协程 + 线程池 + epoll Reactor + fork/exec"]
  VW -- "XADD results + XACK" --> R
  VW -- "SigV4 下载 / 上传" --> S3[("S3 / OSS")]
  R -- "结果流" --> API
  API --> PG[("PostgreSQL")]
```

| | realtime-gateway（约 1.7k 行源码） | video-worker（约 4.6k 行源码） |
| --- | --- | --- |
| 一句话 | 单 Reactor 长连接推送网关：Redis Pub/Sub 扇出、一次性票据鉴权、踢线、慢消费者保护 | 基于 Redis Stream 的异步视频处理 Worker：C++20 协程编排、有界线程池、手写 epoll Reactor、fork/execvp 调 ffmpeg、MP4 隐私清洗 |
| 主战场 | **Linux 网络编程**（socket、epoll、Reactor、TCP 背压、WebSocket） | **Linux 系统编程 + 并发**（进程、管道、信号、线程池、协程、epoll/pidfd） |
| 对口岗位 | C++ 服务端开发 | C++ 后端开发、基础架构 |
| 已有实测 | 200 连接内存 < 8 MiB、扇出 P95 < 0.2ms、踢线 < 12ms、SIGTERM 199/199 收 1001 | 单线程池并发 8 子进程 2.62s → 0.30s；`ppoll` 80 → 0；ASan/UBSan/LSan/TSan 全绿；1 万次竞态单测 |

两者都有独立 `CMakeLists.txt`、多阶段 `Dockerfile`，和主服务之间**只通过 Redis + S3/HTTP 通信**，可以单独拿出来讲。

---

## 2. 审核结论：能不能直接拿来做秋招项目？

### 2.1 结论

**能做秋招 C++ 项目的主体，代码本身在校招项目里属于上游水平；但「直接拿来用」的差距在人，不在代码。**
两个项目都是 AI 协作写出来的，面试官会逐行追问，你需要做到每个设计都能自己讲清、核心模块能自己手写。按本手册的路线吃透之后，它们足以支撑「C++ 服务端 / 后端」岗位的项目面。

### 2.2 为什么说代码过关（面试官看重的五个维度）

| 维度 | 评价 | 依据 |
| --- | --- | --- |
| 真实性 | 强 | 服务于一个真实产品（已部署香港节点），不是 TinyWebServer 式练手项目；有明确业务约束（2C2G、64 MiB / 512 MiB 容器、隐私红线） |
| 技术深度 | 强 | 手写线程池、C++20 协程框架（对称转移、whenAll、spawnTask）、epoll + eventfd + pidfd Reactor 与 awaiter、fork/exec 全套红线、self-pipe、ISO-BMFF 解析——覆盖 C++ 后端面试的大部分硬核考点 |
| 工程质量 | 强 | RAII 全覆盖、声明顺序与析构顺序有意设计；ASan/UBSan/LSan/TSan；1 万次竞态单测；依赖 SHA256 锁定；多阶段镜像、非 root 运行；日志零敏感信息 |
| 可量化 | 中上 | 有 bench、strace、负载报告；但网关并发规模偏小（200 连接），视频转码缺「快通道 vs 慢通道」耗时数据 |
| 可讲的取舍 | 强 | 每个设计都有备选方案对比（LT vs ET、pidfd vs SIGCHLD、Pub/Sub vs Stream、票据 vs Cookie、恢复到线程池 vs Reactor 线程），并有真实踩坑（GCC 12 协程缺陷、析构顺序 UAF、XADD/XACK 拆分导致卡死） |

### 2.3 短板（面试官最可能攻击的点）

1. **网关的网络底层是库**：epoll 循环、accept、WebSocket 帧编解码都在 uWebSockets/uSockets 里。问「epoll 是你写的吗」时必须如实说明，并把「手写 Reactor」的证据指向项目二 VW-1，同时能讲 uSockets 的循环源码。
2. **网关并发规模小**：200 连接说服力不足，面试官会怀疑是玩具。
3. **协程故事还差最后一块**：子进程等待已经真正异步（VW-1），但 S3 传输（libcurl easy 阻塞调用）和信号量等待（50ms 轮询）仍占池线程。
4. **`handleJobCoro` 偏长**（约 250 行）：可读性一般，被要求现场讲解时容易乱。
5. **两个项目有重复代码**（各自一份 SHA-256、UUID 校验）。
6. **数字两次实测不一致**（网关内存 2.5 vs 7.7 MiB 等），需要统一口径。
7. 2026-12-10 补注释时两位成员读代码发现的疑似问题（均为中/低，已记入 `docs/STATUS.md` 遗留小项）：video-worker 的 `XAUTOCLAIM` 重复接管会抬高毒丸计数、`parseFfprobeJson` 类型异常未捕获等；网关停机时 `RedisWorker` 会跑完排队任务（Redis 故障时可能拖慢停机）、`revalidateSessions` 非 Redis 异常会让复验永久停止等。面试时这些都可以作为「我知道还有哪些不足」来讲。
8. 已知遗留：VW-1 审查的 L-2（epoll 出错后永久停止且无日志/降级）、L-3（降级路径 `kill(pid)` 可能误杀复用的 PID）、L-4（异常展开与外部 `request_stop` 叠加的窄 UAF 窗口），见 `docs/STATUS.md`。

### 2.4 补强清单（按优先级；带代码改动的需要单独开里程碑，由你决定是否做）

| 优先级 | 事项 | 类型 | 状态 |
| --- | --- | --- | --- |
| P0 | 按本手册吃透两个项目，核心模块（线程池、Task、fork/exec、epoll demo、defer 队列）能脱稿手写 | 学习 | 待开始 |
| P0 | 网关万级连接压测：调大 `ulimit -n` 与 `GS_RT_MAX_CONNS`，在本机/2C 机器测 1 万–5 万空闲连接，记录 RSS、每连接内存、广播 1 条到 N 连接的 P99 | 测试，不改业务代码 | 待做 |
| P0 | 重跑 `pnpm test:rt` 与 `io_bench`，简历只引用同一次运行的数字并注明环境 | 测试 | 待做 |
| P1 | video-worker 业务数据：同一段 30s 1080p 视频「快速重封装 vs 完整转码」耗时、峰值 RSS、快慢通道并发时快任务是否被阻塞 | 测试 | 待做 |
| P1 | 读 uSockets 事件循环源码（确认 LT、非阻塞 accept、eventfd 唤醒）+ 手写 100 行 epoll 广播 demo | 学习 | 待做 |
| P1 | 异步信号量 awaiter：`co_await sem.acquire()` 替换 50ms 轮询（VW-1 非目标之一），补全「协程不占线程」的故事 | 代码，小里程碑 | 可选 |
| ~~P1~~ | ~~真正的 I/O 协程 awaiter~~ | 代码 | **已完成（VW-1，2026-12-09）** |
| P2 | `curl_multi` 接入 IoReactor，S3 传输也挂起等待 | 代码，中里程碑 | 可选 |
| P2 | `handleJobCoro` 按阶段拆成小函数；两项目公共代码（SHA-256、UUID 校验）抽成共享库 | 代码重构 | 可选 |
| P2 | 修 STATUS 遗留 L-2 / L-3 / L-4 | 代码 | 可选 |
| P2 | 两个 C++ 子目录整理成独立公开仓库（README、架构图、构建与 bench 命令），简历附链接 | 发布，需你同意 | **本地已拆好（2026-12-10）**：`orbit-gateway` / `reelforge`，待推送 |

---

## 3. 诚实边界（面试时主动讲清，反而加分）

| 问题 | 诚实的答法 |
| --- | --- |
| 「epoll 网络库是你写的吗？」 | 网关的 epoll、accept、WebSocket 帧在 uSockets/uWebSockets 里；我设计的是线程模型、跨线程回投、对象生命周期、背压、鉴权和停机。我手写的 Reactor 在视频 Worker 里（epoll + eventfd + pidfd + 协程 awaiter），另外读过 uSockets 的事件循环源码（前提：P1 已做） |
| 「你的协程是真异步吗？」 | 分两层讲：① 协程本身负责**编排和结构化并发**（流水线写成同步风格、异常和取消统一处理、fan-out/fan-in 无回调嵌套）；② 子进程等待经手写 epoll Reactor **真正挂起**、释放线程（2.62s → 0.30s）；③ S3 传输和信号量等待仍占线程，下一步是 `curl_multi` 与异步信号量 |
| 「数据是在什么环境测的？」 | 本机 Docker Desktop（macOS，linux/arm64 容器）；网关 200 连接；视频 Worker 用 `sleep` 子进程做基准。生产环境是香港 2C2G |
| 「代码是 AI 写的吗？」 | 用 AI 协作开发，但设计决策、对抗审查、测试与 Sanitizer 验证由我主导，核心代码逐行研读过（这句话要在你吃透之后才成立） |

---

## 4. 怎么吃透：四步闭环 + 两周项目路线

### 4.1 四步闭环（每个知识点都走一遍）

1. **带问题读源码（10 分钟）**：先想清楚要解决的业务问题，只打开知识点手册指出的 1–3 个函数，对照注释读懂主流程。
2. **在容器里看活现象（10 分钟）**：跑手册给的命令——`ss -tnp` 看连接、`strace -c` 看系统调用、`redis-cli MONITOR` 看命令、`ps -eo pid,pgid,stat,cmd` 看进程组、ASan 构建跑测试。
3. **手写最小版本（30–60 分钟）**：不看项目代码，自己写一个最小可运行版本（线程池、epoll echo、`Task<int>`、fork/exec 带超时……），写完再和项目逐行对比，找出你漏掉的坑。
4. **费曼输出 + 模拟拷打（10 分钟）**：合上代码，按「业务痛点 → 我的方案 → 为什么不选备选 → 边界与数据」口述；让 AI 扮演面试官连续追问 3 轮。

### 4.2 两周项目路线（每天约 2 小时；前提是已完成 `learning-path.md` 阶段 1–2 的基础）

| 天 | 读什么 | 亲手做什么 |
| --- | --- | --- |
| D1 | `gateway.hpp` 总纲、`gateway.cpp`、`registry.hpp` | 画出「一条消息从 TS PUBLISH 到浏览器收到」的时序图，标出每一步在哪个线程 |
| D2 | uSockets `src/eventing/epoll_kqueue.c`、`src/bsd.c`（构建镜像里 FetchContent 拉下的源码） | grep `epoll_ctl`/`EPOLLET`/`eventfd`/`accept4`，确认 LT 与非阻塞 accept；容器里 `strace -f -e trace=epoll_wait,epoll_ctl,accept4,eventfd2 -p <pid>` |
| D3 | 手写 demo | 写约 100 行原生 epoll 广播服务：先 LT，再改 ET + 循环读到 EAGAIN；故意在 ET 下只读一次，观察数据「卡住」 |
| D4 | `redis_bridge.cpp` + muduo `EventLoop::runInLoop` | 在 demo 里加工作线程，用 eventfd 把消息投回循环线程（亲手实现 defer） |
| D5 | 握手、`onAborted`、`completeUpgrade` | ASan 构建跑 `pnpm test:rt`；在实验分支删掉 `aborted` 判断，观察 ASan 报告的 UAF（不提交） |
| D6 | `tests/rt-load.mjs` 慢消费者部分 | `ss -tnp` 看 Send-Q/Recv-Q 积压；`tcpdump` 抓零窗口报文 |
| D7 | 复盘网关 | 口述 §5 电梯陈述 + `realtime-gateway.md` §15 自测清单 |
| D8 | `thread_pool.*`、`thread_pool_test.cpp` | 不看源码重写有界线程池（≤ 80 行），再对比 |
| D9 | `coro_task.hpp` 前半（Task、promise_type、对称转移、scheduleOn） | 手写最小 `Task<int>`：先不用对称转移，链式 10 万层观察栈溢出，再改对称转移 |
| D10 | `coro_task.hpp` 后半（whenAll、spawnTask、syncWait）、`coro_task_test.cpp` | 在实验分支把顶层改用 `syncWait` 且 `GS_VID_WORKERS=1`，复现线程池自死锁 |
| D11 | `process.cpp`（`spawnChild`、`runProcess`）、`main.cpp` self-pipe | demo：故意不关父进程写端，观察 read 卡住；不 `waitpid`，用 `ps -o stat` 看到 `Z` |
| D12 | `io_reactor.hpp/.cpp`、`runProcessAsync`、`io_reactor_test.cpp` | 跑 `io_bench` 与 `strace -c` 对比两种模式；口述四路唤醒竞态 |
| D13 | `worker.cpp`（`run`、`handleJobCoro`、`RedisResultDispatcher`）、`mp4_privacy.cpp` | 投一个畸形 mp4，用 `XPENDING` 观察投递次数到 3 后落 failed；`xxd` 看带 GPS 视频里的 `udta`/`©xyz` 盒 |
| D14 | 复盘 + 补数据 | 做 §2.4 的 P0 测试项；按 `resume.md` 定稿 |

---

## 5. 30 秒电梯陈述

**realtime-gateway**：这是同城社交 App 的长连接推送网关。我用 C++20 和 uWebSockets 做了单 Reactor 网关：所有连接只在 epoll 循环线程里读写、不加锁；Redis 的阻塞调用放进有界线程池，订阅放在独立线程，结果通过 eventfd 唤醒的 defer 队列回投循环线程——和 muduo 的 `runInLoop + wakeupFd` 是同一个思路。鉴权用 30 秒一次性票据加 `GETDEL` 原子核销；用 `weak_ptr` 解决异步握手中断的 UAF；用户态积压超过 64KB 主动断开慢消费者；SIGTERM 时全部连接收到 1001 后退出。

**video-worker**：这是一个异步视频安全处理 Worker。Redis Stream 消费组保证任务不丢、毒丸任务最多 3 次；我手写了 C++20 无栈协程和有界线程池，把下载→探测→转码→清洗→并发上传写成同步风格；又手写了 epoll + pidfd 的 Reactor，让等待子进程时协程真正挂起，单线程并发 8 个子进程从 2.6 秒降到 0.3 秒；ffmpeg 用 fork/execvp 参数化调用杜绝注入，超时整组清理零僵尸；最后用流式 ISO-BMFF 解析在 O(1) 内存下清除 GPS 元数据。

---

## 6. 高频面试题库（答案在对应手册章节）

**网络与 Reactor**
1. select / poll / epoll 的区别？epoll 的红黑树和就绪链表各起什么作用？（网关 §2）
2. LT 和 ET 怎么选？ET 为什么必须非阻塞？LT 下 `EPOLLOUT` 怎么处理？`EPOLLONESHOT` 解决什么？（网关 §2、§8；Worker §7）
3. 你的网关是什么线程模型？Redis 线程的结果怎么安全地写到 socket 上？（网关 §3、§5）
4. Reactor 和 Proactor 的区别？同步/异步与阻塞/非阻塞怎么区分？（网关 §2–§3）
5. 单线程扛不住怎么扩展？多实例下事件怎么送达？（网关 §3、§10）
6. WebSocket 握手过程、帧格式、心跳；TCP 粘包怎么解决？（网关 §1、§4）
7. 慢客户端怎么拖垮服务器？零窗口是什么？你怎么处理？（网关 §8）

**生命周期与 C++**
8. 握手中途断开怎么避免 UAF？为什么捕获 `weak_ptr`？（网关 §7）
9. `shared_ptr` 线程安全吗？什么时候用 `weak_ptr`？Pimpl 的坑？（网关 §7、§13）
10. 类成员析构顺序？你遇到过因为顺序导致的 bug 吗？（Worker §3）

**进程与信号**
11. 为什么不能用 `system()`？fork + exec 有哪些坑？多线程下 fork 的风险？（Worker §1）
12. 僵尸进程怎么产生和避免？为什么要进程组？（Worker §1）
13. 信号处理函数里能做什么？self-pipe 和 signalfd 怎么选？为什么不能在里面 `request_stop()`？（Worker §2；网关 §12）

**并发与协程**
14. 手写有界线程池；为什么两个条件变量？接力唤醒问题是什么？（Worker §4）
15. 协程和线程的关系？协程里调阻塞函数会怎样？（Worker §5、§7）
16. 对称转移解决什么？`whenAll` 计数为什么初值 3？单线程池为什么不死锁？（Worker §5）
17. 四路唤醒怎么保证只恢复一次？`stop_callback` 有哪两个陷阱？DEL 为什么先于 close？（Worker §7）
18. 信号量和互斥锁的区别？为什么协程跨 `co_await` 能持有信号量不能持有 mutex？（Worker §6）

**中间件**
19. Pub/Sub 和 Stream 怎么选？至少一次投递下怎么保证幂等？毒丸怎么处理？（网关 §10；Worker §8）
20. `GETDEL` 为什么能防重放？pipeline 和 MULTI 的区别？（网关 §6、§11）

---

## 7. C++ 研读卡索引（原文在 `docs/LEARNING.md` §5）

| 研读卡 | 内容 | 对应手册 |
| --- | --- | --- |
| V1.2-5 · 实时长连接网关 | 线程模型、一次性票据、瘦事件、onAborted | `realtime-gateway.md` |
| V1.2-6 · 异步视频安全转码 Worker | fork/execvp、Stream 毒丸、self-pipe、ISO-BMFF | `video-worker.md` §1 §2 §8 §9 |
| 视频模块全平台格式与 60 分钟长视频 | O(1) 流式盒子遍历、SEI 剥离、XAUTOCLAIM 窗口 | `video-worker.md` §9 §10 |
| video-worker 并发与无栈协程 | 线程池、双信号量、对称转移、Redis 连接隔离 | `video-worker.md` §4 §5 §6 §8 |
| VW-1 · epoll Reactor + 协程 awaiter | LT+ONESHOT、四路 CAS、DEL 先于 close、pidfd | `video-worker.md` §7 |

> 研读卡里的行号对应写卡当时的提交；2026-12-10 两个项目补充了大量注释，行号已整体偏移，**以函数名为准**。

---

## 8. 维护约定

- 之后每个涉及 C++ 的里程碑：研读卡照常归档到 `LEARNING.md` §5（双工具契约不变），同时把新知识点补进对应的项目手册、在 §7 索引里加一行。
- 手册里的代码位置只写文件 + 函数名，不写行号。
- 数字只写实测过的，并注明来源报告。
