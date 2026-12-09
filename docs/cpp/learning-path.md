# C++ 求职学习路线（服务端 / 后端为主，兼顾客户端方向）

> 目标读者：C++ 基础和 Linux 网络/系统编程不熟，手上有两个可深挖的 C++ 项目（`realtime-gateway.md`、`video-worker.md`）。
> 原则：**以项目为锚点**。每学一块基础，立刻回到项目里找到它、在容器里观察它、再用自己的话讲出来。不要先把书读完再看项目。

---

## 0. 先选方向：C++ 岗位地图

| 方向 | 典型岗位名 | 核心考察 | 和你的两个项目的匹配度 |
| --- | --- | --- | --- |
| **服务端 / 后端（主线）** | C++ 后端开发、服务端开发、基础架构、中间件 | C++ 语言 + 操作系统 + 网络 + 并发 + 数据库/Redis + 项目 + 算法 | **高**：网关 = 网络编程 + Reactor；Worker = 系统编程 + 并发 + 协程 |
| 存储 / 分布式基础架构 | 存储研发、数据库内核、分布式系统 | 上面全部 + 文件系统、一致性协议（Raft）、LSM/B+ 树 | 中：需要额外项目（如 KV 存储、Raft） |
| 音视频 | 音视频开发、流媒体服务端 | C++ + FFmpeg API + 编解码基础（H.264、GOP、PTS/DTS）+ 网络传输（RTMP/WebRTC） | 中：Worker 用了 ffmpeg 命令行与 MP4 解析，可作为入门跳板 |
| 客户端 / 桌面 | C++ 客户端、Qt 开发 | C++ + Qt（信号槽、事件循环、多线程 UI）+ 跨平台 | 低：需要补 Qt 项目 |
| 游戏 | 游戏服务端 / 客户端（UE） | 服务端同后端；客户端需 UE C++、图形学基础 | 服务端中高，客户端低 |
| 低延迟 / 量化 | C++ 开发（交易系统） | 极致性能：缓存、无锁、内存布局、内核旁路 | 中：需要深挖性能优化 |

**建议**：主投「C++ 服务端/后端」，项目已经对口；音视频作为第二梯队（补 FFmpeg API 即可讲）；客户端方向除非你本身感兴趣，否则不分散精力。

---

## 1. 总体节奏（约 26 周，可按你的时间平移）

```mermaid
flowchart LR
  A[阶段1 C++ 语言<br/>4 周] --> B[阶段2 计算机基础<br/>4 周]
  B --> C[阶段3 Linux 系统编程<br/>3 周]
  C --> D[阶段4 Linux 网络编程<br/>4 周]
  D --> E[阶段5 并发与现代 C++<br/>3 周]
  E --> F[阶段6 数据库与中间件<br/>3 周]
  F --> G[阶段7 项目吃透与手写<br/>3 周]
  G --> H[阶段8 面试冲刺<br/>2 周+]
  X[算法：全程每天 1–2 题] -.-> H
```

- **算法全程并行**：每天 1–2 题，先 LeetCode Hot 100，再按 CodeTop（按公司统计的高频题）刷。C++ 岗位笔试/面试手撕几乎必考。
- **项目全程并行**：从阶段 3 开始，每个阶段结束时回到项目，做对应章节的「自测清单」。
- 时间参考：如果目标是 2027 年春季的暑期实习（3–5 月投递），阶段 1–5 要在 2027 年 2 月底前完成；秋招（7–10 月）前完成全部阶段并至少做两轮模拟面试。

---

## 2. 阶段 1 · C++ 语言基础（4 周）

**目标**：能读懂项目里的每一行 C++ 语法；能回答「C++ 八股」里语言部分的高频题。

| 主题 | 必须掌握 | 项目里的例子 |
| --- | --- | --- |
| 内存模型基础 | 栈 / 堆 / 静态区；`new/delete` vs `malloc/free`；内存泄漏、野指针、悬空引用 | 全项目几乎无裸 `new`，看它是怎么避免的 |
| 类与对象 | 构造 / 析构顺序；拷贝构造与赋值；Rule of 0/3/5；`explicit`；`= delete` | `UniqueFd` 禁拷贝只移动；`Gateway` 禁拷贝 |
| RAII 与智能指针 | `unique_ptr` / `shared_ptr` / `weak_ptr` 语义、控制块、循环引用、自定义 deleter | 网关 `Connection` 生命周期；`unique_ptr<us_timer_t, TimerCloser>` |
| 移动语义 | 左值 / 右值、`std::move`、`std::forward`、完美转发、移后状态 | `Task` 只能移动；`co_await std::move(task)` |
| 多态 | 虚函数表、虚析构、纯虚函数、`override/final`、对象切片 | 项目里很少用继承——能说出为什么（值语义 + 模板） |
| 模板 | 函数/类模板、特化、`if constexpr`、C++20 `concepts`/`requires` | `Task<T>` 与 `Task<void>` 特化；`requires std::convertible_to` |
| STL | 容器底层（vector 扩容、deque、list、map 红黑树、unordered_map 哈希桶）、复杂度、**迭代器失效** | `registry.hpp` 返回快照防迭代器失效；`std::set` 做 deadline 有序集合 |
| 现代特性 | `auto`、lambda 捕获（值/引用/初始化捕获）、`std::optional`、`std::string_view`、`std::span`、结构化绑定、指定初始化器 | `protocol.cpp` 全部 `string_view`；`mp4_privacy` 用 `span` |
| 异常 | 异常安全三个级别、`noexcept`、析构函数不抛异常 | `io_reactor` 大量 `noexcept`；`spawnTask` 回调 `try/catch` |

**书与资料**
- 《C++ Primer》第 5 版：当字典查，不要从头啃。重点第 12 章（动态内存）、第 13 章（拷贝控制）、第 15 章（面向对象）、第 16 章（模板）。
- 《Effective C++》第 3 版 + 《Effective Modern C++》：面试八股的主要出处，每个条款都对应一道题。
- cppreference.com：查标准库语义的唯一权威。
- 进阶（阶段 7 再看）：《深度探索 C++ 对象模型》（虚表、对象布局）、侯捷《STL 源码剖析》。

**验收**：手写一个简化版 `String`（拷贝控制 + 移动）和简化版 `shared_ptr`（引用计数 + 拷贝/移动/析构），用 ASan 跑零泄漏。

---

## 3. 阶段 2 · 计算机基础（4 周，和阶段 1 后半段可以交叉）

| 主题 | 必须掌握 | 资料 |
| --- | --- | --- |
| 操作系统 | 进程 vs 线程、上下文切换、虚拟内存与页表、缺页、写时复制、进程调度、死锁四条件、用户态/内核态、系统调用 | 《深入理解计算机系统》（CSAPP）第 8、9 章；OSTEP（《操作系统导论》，免费在线）；小林 coding「图解系统」 |
| 计算机网络 | TCP 三次握手/四次挥手、`TIME_WAIT`、滑动窗口与拥塞控制、粘包、HTTP/1.1 与 HTTPS 握手、DNS | 《图解 TCP/IP》入门 → 《TCP/IP 详解 卷1》查阅；小林 coding「图解网络」；《高性能》第 1–4 章 |
| 体系结构 | CPU 缓存行、伪共享、局部性 | CSAPP 第 6 章 |

**项目锚点**：在容器里用 `ss -tnp` 看网关的 ESTABLISHED 连接；用 `ps -eo pid,pgid,stat,cmd` 看 ffmpeg 子进程和进程组；用 `cat /proc/<pid>/status` 看线程数和内存。

**验收**：能白板画 TCP 状态机；能讲清「输入 URL 到页面显示」全过程；能解释 fork 为什么快（写时复制）。

---

## 4. 阶段 3 · Linux 系统编程（3 周）→ 对应项目二

| 主题 | 必须掌握 | 项目锚点（`video-worker.md`） |
| --- | --- | --- |
| 文件 I/O | fd、`open/read/write/close`、`pread/pwrite`、`O_CLOEXEC`、`O_NONBLOCK`、`dup2` | §3 RAII、§9 MP4 流式解析 |
| 进程 | `fork`、`exec` 族、`waitpid`、僵尸与孤儿、进程组、`_exit` vs `exit` | §1（核心） |
| 管道与 IPC | `pipe/pipe2`、命名管道、共享内存、消息队列、socketpair（知道区别即可） | §1 管道收子进程输出 |
| 信号 | `sigaction`、信号掩码、async-signal-safe、`SIGCHLD`、`SIGPIPE`、self-pipe、`signalfd` | §2（核心） |
| 现代 Linux | `eventfd`、`pidfd_open`、`timerfd`、`epoll` | §7 IoReactor |

**书**：《Linux/UNIX 系统编程手册》（TLPI）第 4–5 章（文件 I/O）、第 20–22 章（信号）、第 24–28 章（进程）、第 44 章（管道）；或《UNIX 环境高级编程》（APUE）第 3、8、10、15 章。两本选一本即可，TLPI 更贴 Linux。

**练习**：不看项目代码，手写一个 `runCommand(argv, timeout)`：fork + execvp + 非阻塞管道读输出 + 超时 SIGTERM→SIGKILL 整组清理 + waitpid。写完和 `process.cpp` 的 `runProcess` 逐行对比，找出你漏掉的坑。

---

## 5. 阶段 4 · Linux 网络编程（4 周）→ 对应项目一 + 项目二 §7

### 5.1 《Linux 高性能服务器编程》（游双）能不能参考？——**能，而且是这一阶段的主教材**

它的优点是**中文、聚焦 Linux 服务端、从 socket API 一路讲到 Reactor/线程池/定时器，示例代码完整**，几乎每一章都能在你的两个项目里找到对应物。需要注意两点：
1. 出版于 2013 年，示例代码是 C++98 / C 风格（裸指针、手动 `new/delete`、全局变量）。**学它的概念和系统调用用法，代码风格以项目里的现代 C++ 为准**。
2. 第 12 章 Libevent、第 16–17 章工具可以快速浏览。

**章节 ↔ 项目对照表**

| 章节 | 内容 | 在项目里对应什么 | 优先级 |
| --- | --- | --- | --- |
| 第 1–4 章 | TCP/IP 协议族、IP、TCP 详解、一次 Web 访问全过程 | 网关的 TCP 连接、HTTP 升级 | 中（和阶段 2 网络合并读） |
| 第 5 章 | Linux 网络编程基础 API：socket 地址、`socket/bind/listen/accept/connect`、`send/recv`、socket 选项（`SO_REUSEADDR` 等） | 网关 `health_probe.cpp` 的原生 socket；uSockets 的监听 | **高** |
| 第 6 章 | 高级 I/O 函数：`pipe`、`dup/dup2`、`splice`、`tee`、`fcntl` | Worker `spawnChild` 的管道与 `dup2` | 高 |
| 第 7 章 | 服务器程序规范：日志、用户、进程组、会话、守护进程 | Worker 的进程组；Docker 非 root 运行 | 中 |
| 第 8 章 | 高性能服务器程序框架：C/S 模型、I/O 模型、**Reactor / Proactor**、半同步/半异步、领导者/追随者、有限状态机 | 网关 = 单 Reactor；Worker = Reactor 只等待 + 线程池执行（半同步/半异步的变体） | **最高** |
| 第 9 章 | I/O 复用：`select`、`poll`、`epoll`、**LT/ET**、**`EPOLLONESHOT`** | Worker `io_reactor.cpp`（LT + ONESHOT 就是书里这节的用法）；uSockets 主循环 | **最高** |
| 第 10 章 | 信号：信号函数、信号集、**统一事件源**（= self-pipe） | Worker `main.cpp` 的 `SignalStopBridge`；网关 `main.cpp` 的原子标志 | **高** |
| 第 11 章 | 定时器：socket 超时选项、SIGALRM、**升序链表、时间轮、时间堆**、I/O 复用的超时参数 | Worker IoReactor 用有序集合 + `epoll_wait` 超时（等价于时间堆）；网关 250ms `us_timer` | **高** |
| 第 12 章 | 高性能 I/O 框架库 Libevent | 对照 uSockets（同为事件库）读 | 低 |
| 第 13 章 | 多进程编程：`fork`、`exec`、僵尸进程、管道、信号量、共享内存、消息队列 | Worker `process.cpp` | 高（和阶段 3 合并） |
| 第 14 章 | 多线程编程：线程创建、互斥锁、条件变量、线程与进程/信号的交互 | 两个项目的线程池与条件变量；多线程下 fork 的问题 | 高 |
| 第 15 章 | 进程池和线程池：半同步/半反应堆线程池 | Worker `ThreadPool`；网关 `RedisWorker` | **高** |
| 第 16–17 章 | 服务器调制、调试、压测；系统监测工具（`netstat`、`lsof`、`strace`、`vmstat` 等） | VW-1 用 `strace -c` 量化空转；网关负载测试 | 中 |

### 5.2 配套书：陈硕《Linux 多线程服务端编程：使用 muduo C++ 网络库》

读完游双之后再读。它的第 1 章（线程安全的对象生命周期：`shared_ptr`/`weak_ptr`）几乎就是网关 `Connection` 生命周期的问题；第 6–8 章（one loop per thread、`EventLoop::runInLoop` + `wakeup`）就是网关 `Loop::defer` + eventfd 的设计。它的代码是现代 C++ 风格，比游双更接近你的项目。

### 5.3 练习（按顺序做，每个都要能跑、能讲）

1. **阻塞 echo 服务器**（50 行）：理解 `socket/bind/listen/accept/read/write`。
2. **epoll echo 服务器**（100 行）：LT 模式，用 `nc` 多开连接测试；再改 ET 模式、故意不读空，观察「卡住」。
3. **加 eventfd 跨线程唤醒**：开一个工作线程每秒投递一条广播消息给所有连接——这就是网关 `Loop::defer` 的最小复刻。
4. **加时间堆定时器**：踢掉 10 秒无消息的连接——对应网关 `idleTimeout` 与 Worker 的 deadline 集合。
5. （可选）**用 `wrk` 或自写客户端压测**，用 `ss -s`、`top` 观察连接数和 CPU。

> 关于 TinyWebServer 等开源练手项目：它们适合**用来学习**（对照游双书的半同步/半反应堆实现），但非常多人放进简历，区分度低。你已经有更好的项目，**不建议把它当简历项目**。

---

## 6. 阶段 5 · 并发与现代 C++（3 周）→ 对应项目二 §4–§7

| 主题 | 必须掌握 | 项目锚点 |
| --- | --- | --- |
| 线程与同步 | `std::thread/jthread`、`mutex`、`lock_guard/unique_lock/scoped_lock`、`condition_variable(_any)`、虚假唤醒、死锁与锁序 | `ThreadPool`、`RedisWorker` |
| 原子与内存序 | `std::atomic`、CAS（`compare_exchange`）、`memory_order` 六种、happens-before、acquire/release 语义 | `IoReactor` 的状态机 CAS；`whenAll` 的 `fetch_sub(acq_rel)` |
| 取消 | `stop_token/stop_source/stop_callback` 及其同步回调、析构阻塞陷阱 | `io_reactor.cpp` 的 `CancelOnStop` |
| 信号量与 future | `counting_semaphore`、`std::future/promise/packaged_task` | 双信号量；`ThreadPool::submit` |
| C++20 协程 | `promise_type`、三个 `await_*`、对称转移、协程帧生命周期、协程参数按值传 | `coro_task.hpp`（核心） |
| 工具 | ASan / UBSan / TSan / LSan 原理与用法 | 两个项目的 `GS_SANITIZE` |

**资料**
- 《C++ Concurrency in Action》第 2 版：第 2–5 章（线程管理、共享数据、同步、内存模型）、第 9 章（线程池）。
- Lewis Baker 博客协程系列（英文，最好的协程入门材料），配合 `coro_task.hpp` 逐段读。
- cppreference：`std::stop_callback`、`std::counting_semaphore`、Coroutines 页面。

**练习**：手写有界线程池（带 `submit` 返回 `future`）；手写最小 `Task<int>` + 一个把 `h.resume()` 投到线程池的 awaiter；用 TSan 跑。

---

## 7. 阶段 6 · 数据库与中间件（3 周）

**为什么要学 MySQL**：国内 C++ 后端面试问数据库，**绝大多数以 MySQL（InnoDB）为准**。主项目用的是 PostgreSQL，原理相通（B+ 树/索引、事务、MVCC、锁），但术语和细节有差异，需要单独准备一份 MySQL 的答案。

| 主题 | 必须掌握 | 资料 / 项目锚点 |
| --- | --- | --- |
| MySQL | B+ 树索引、聚簇/二级索引、回表、覆盖索引、最左前缀；事务 ACID、隔离级别、MVCC 与 Read View、undo/redo/binlog、两阶段提交；行锁、间隙锁、死锁 | 《MySQL 是怎样运行的》；小林 coding「图解 MySQL」 |
| PostgreSQL（对照） | 主项目的索引选型（GiST、GIN、部分索引）、`FOR UPDATE` 行锁与全局锁序、键集分页 | `docs/LEARNING.md` §5 V1.2-1 至 V1.4 研读卡 |
| Redis | 五种基本类型底层结构（SDS、跳表、listpack 等）、单线程模型与 I/O 多线程、持久化 RDB/AOF、主从与哨兵、缓存穿透/击穿/雪崩、分布式锁、**Pub/Sub vs Stream** | 《Redis 设计与实现》；网关 §6、§10，Worker §8 |
| 消息队列 | 至少一次 / 至多一次 / 恰好一次、消费者幂等、死信 | Worker §8（Stream 消费组 + 毒丸） |

---

## 8. 阶段 7 · 项目吃透与手写（3 周）

1. 按 `realtime-gateway.md` 和 `video-worker.md` 的「文件阅读顺序」通读两遍：第一遍只看注释和函数签名，第二遍逐行。
2. 每个知识点做「四步闭环」（`docs/cpp/README.md` §4）：读源码 → 容器里观察 → 手写最小版本 → 口述。
3. **手写清单**（面试手撕高频，全部要能 15–20 分钟写出）：

| 题目 | 对应项目 |
| --- | --- |
| 有界线程池（带 `submit` / `future`） | Worker `ThreadPool` |
| 生产者-消费者（条件变量） | `RedisWorker` |
| 简化版 `shared_ptr` / `unique_ptr` | 网关生命周期 |
| 线程安全单例（局部静态变量） | — |
| LRU 缓存（哈希表 + 双向链表） | — |
| epoll echo 服务器 | 网关 / IoReactor |
| 定时器（时间堆或时间轮） | IoReactor deadline 集合 |
| `fork + exec + waitpid` 带超时 | Worker `runProcess` |
| 读写锁 / 自旋锁 | — |
| 单生产者单消费者无锁队列 | — |
| `memcpy`（处理重叠）、`strcpy`、`string` 类 | — |

4. **准备「不足与改进」**：两个项目各自的已知短板（见两份手册最后一节、`docs/STATUS.md` 遗留小项）——面试官问「还能怎么优化」时，这是你最有说服力的答案。

---

## 9. 阶段 8 · 面试冲刺（2 周以上，持续）

- **八股**：按「语言 → OS → 网络 → 数据库 → Redis」五块整理自己的答案卡片，每题控制在 1 分钟口述。
- **项目拷打**：用 `docs/cpp/README.md` §6 的追问题库，让 AI 扮演面试官连续追问 3 轮；录音回听，删掉含糊词。
- **模拟面试**：找同学互面，或在牛客网看对应公司的面经。
- **简历**：按 `resume.md` 定稿；每一行都要能展开讲 5 分钟。
