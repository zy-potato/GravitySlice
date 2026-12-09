> 归档说明（2026-12-10）：Antigravity 于 2026-12-09 撰写，原文位于其工作目录。内容已合并进 `docs/cpp/`，并按 VW-1 完成后的现状更新（例如 §4 第 3 条「I/O 协程 awaiter」已由 VW-1 实现）。本文件仅作追溯，不再维护，以 `docs/cpp/README.md` 为准。

# 两个 C++20 子项目秋招吃透指南：realtime-gateway & video-worker

> 代码位置：`server/realtime-gateway/`（约 1.5k 行 C++）、`server/video-worker/`（约 3.5k 行 C++）。两者都有独立的 `CMakeLists.txt` 和多阶段 `Dockerfile`，和 TS 主服务之间**只通过 Redis + S3/HTTP 通信**，所以可以单独拿出来讲。

---

## 0. 一张图看懂两个项目在系统里的位置

```mermaid
flowchart LR
  FE["浏览器/客户端"] -- "WebSocket /rt + 一次性票据" --> GW["realtime-gateway<br/>C++20 + uWebSockets"]
  API["TS 主服务 Fastify"] -- "PUBLISH 瘦事件 / 踢线" --> R[("Redis")]
  R -- "SUBSCRIBE 订阅线程" --> GW
  GW -- "GETDEL 票据 / EXISTS 会话" --> R
  API -- "XADD gs:vid:jobs" --> R
  R -- "XREADGROUP / XAUTOCLAIM" --> VW["video-worker<br/>C++20 协程 + 线程池 + fork/exec ffmpeg"]
  VW -- "XADD results + XACK" --> R
  VW -- "SigV4 下载/上传" --> S3[("S3 / OSS")]
```

| | realtime-gateway | video-worker |
|---|---|---|
| 一句话 | 单 Reactor 长连接推送网关：Redis Pub/Sub 扇出、一次性票据鉴权、踢线、慢消费者保护 | 基于 Redis Stream 的异步视频处理 Worker：C++20 协程编排、有界线程池、fork/execvp 调 ffmpeg、MP4 隐私元数据清洗 |
| 主战场 | **Linux 网络编程**（socket、epoll、Reactor、TCP 背压） | **Linux 系统编程 + 并发**（进程、管道、信号、线程池、协程） |
| 已有实测数据 | 200 条活跃 WS 仅占 **7.715 MiB RSS**；500 次推送扇出 P95 **0.15 ms**；封禁踢线 **11.41 ms**；SIGTERM 时 199 条连接 **27.75 ms** 排空并全部收到 1001 | ASan/UBSan/LSan 零泄漏；毒丸视频最多 3 次后确定性失败；**缺少吞吐/耗时数据，需要补测（见 §4）** |

---

## 1. 按面试维度对照：每个知识点在代码里的哪一行

> [!IMPORTANT]
> 先说清楚边界：**网关的 epoll/accept/WebSocket 帧解析在 uSockets/uWebSockets 库里，不是你手写的**。你自己写的部分是线程模型、跨线程回投、对象生命周期、背压、鉴权和优雅停机。面试时主动讲明这条边界，反而显得你清楚自己做了什么；嘴上说“我手写了 epoll ET 网络库”会被一问就穿。底层空白靠 §3 的手写 epoll demo 补。

### 1.1 线程池

| 位置 | 内容 | 要讲的点 |
|---|---|---|
| [thread_pool.hpp](file:///Users/zy/Personal/引力切片GravitySlice/server/video-worker/src/thread_pool.hpp#L24-L75) / [thread_pool.cpp](file:///Users/zy/Personal/引力切片GravitySlice/server/video-worker/src/thread_pool.cpp) | 手写的**有界**线程池 | `deque` 加一把 `mutex`，配两个条件变量 `notEmptyCv_`/`notFullCv_`，是经典的有界生产者-消费者；`post` 在队满时阻塞（背压），`tryPost` 队满直接失败；`submit` 用 `packaged_task` 把工作线程里的异常传到 `future`；`condition_variable_any` 配 `stop_token` 实现可中断等待；`workers_` 放在最后声明，所以析构时最先 join，之后才销毁锁和队列 |
| [redis_bridge.cpp L48-L101](file:///Users/zy/Personal/引力切片GravitySlice/server/realtime-gateway/src/redis_bridge.cpp#L48-L101) | 网关的 `RedisWorker`：2 个线程，队列上限 4096 | 作用是把 Redis 的**阻塞**调用移出事件循环线程；队满时 `post` 返回 false，握手直接回 503，不让任务无限堆积 |
| [worker.cpp L169 起](file:///Users/zy/Personal/引力切片GravitySlice/server/video-worker/src/worker.cpp#L169-L300) | `RedisResultDispatcher`：只有 1 个线程的串行执行器 | 独占一条 Redis 写连接，按 FIFO 顺序执行 `XADD result` 和 `XACK`；**先 XADD 再 XACK**，XADD 失败就不 ACK |

**被问到“线程数怎么定”时**：CPU 密集型取核数左右；I/O 密集型可以多一些。这里 `GS_VID_WORKERS=2`，重度转码由 `transcodeSem=1` 单独限流，因为 2C2G 机器上 libx264 能把 CPU 吃满。
**被问到“为什么不做 work-stealing”时**：任务是秒级的粗粒度任务，瓶颈在 ffmpeg 子进程，单把锁的队列不是热点。

### 1.2 协程（C++20 无栈协程）

整个协程框架在 [coro_task.hpp](file:///Users/zy/Personal/引力切片GravitySlice/server/video-worker/src/coro_task.hpp)（553 行，零依赖），使用方是 [handleJobCoro](file:///Users/zy/Personal/引力切片GravitySlice/server/video-worker/src/worker.cpp#L364-L608)。

| 机制 | 行号 | 一句话讲清 |
|---|---|---|
| `Task<T>` 惰性启动 | L47 `initial_suspend = suspend_always` | 协程创建后先挂起，等调用方 `co_await` 时才开始跑，这样父子关系和 continuation 在启动前就已经接好 |
| RAII 管理句柄 | L80-L94 | `Task` 析构时调用 `handle.destroy()`，只能移动不能拷贝，协程帧不会泄漏 |
| **对称转移** | [L30-L41](file:///Users/zy/Personal/引力切片GravitySlice/server/video-worker/src/coro_task.hpp#L30-L41) | `await_suspend` 返回下一个要运行的 `coroutine_handle`，编译器按尾调用跳过去，调用栈不增长；如果在里面直接 `resume()`，链式 `co_await` 多了会栈溢出 |
| `scheduleOn(pool)` | [L203-L230](file:///Users/zy/Personal/引力切片GravitySlice/server/video-worker/src/coro_task.hpp#L203-L230) | 把“恢复协程”这个动作作为任务投进线程池，协程后半段就切到工作线程上执行；投递被拒时 `await_suspend` 返回 false，协程原地恢复并抛异常，协程帧不会悬空 |
| `whenAll` | [L236-L375](file:///Users/zy/Personal/引力切片GravitySlice/server/video-worker/src/coro_task.hpp#L236-L375) | 原子计数初值是 **3**（两个子任务加上发起者自己），防止子任务同步完成时父协程被提前恢复；用来**并发上传 MP4 和封面**（worker.cpp L567） |
| `spawnTask` 与 `syncWait` 的区别 | L494-L551 | 在线程池线程里调用 `syncWait` 会阻塞那个线程；线程数为 1 时，`whenAll` 的子任务就没有线程可用，造成自死锁。所以顶层用 `spawnTask` 启动，完成回调里再释放槽位 |

> [!WARNING]
> 面试官一定会问：“你的协程里还是调用了阻塞的 `runProcess` 和 libcurl，那和直接用线程池有什么区别？”
> **诚实的答法**：这里的协程负责**编排和结构化并发**（下载→探测→转码→清洗→并发上传→回执这条流水线用同步写法表达，异常和取消统一处理，fan-out/fan-in 不需要回调嵌套），**不负责把阻塞 I/O 变成非阻塞**，阻塞调用仍然占着一个线程池线程。想做到真正的 I/O 协程，需要写一个基于 epoll/io_uring 的 awaiter：fd 就绪时再 resume。这正好是你可以讲的“下一步演进”。

### 1.3 进程（fork / execvp / waitpid / 进程组）

核心代码在 [process.cpp L62-L231 `runProcess`](file:///Users/zy/Personal/引力切片GravitySlice/server/video-worker/src/process.cpp#L62-L231)：

1. **fork 之前**先把 `argv` 的指针数组准备好（L79-L82）。原因：在多线程程序里 fork，子进程中只有当前线程被复制，别的线程可能正持有 malloc 的锁，所以 fork 和 exec 之间只能调用 async-signal-safe 函数。这是高分点。
2. 子进程里：`setpgid(0,0)` 建立独立进程组 → 把信号处置恢复成 `SIG_DFL` 并清空信号掩码（**execve 会继承 SIG_IGN 和信号掩码**）→ stdin 重定向到 `/dev/null`，`dup2` 把 stdout/stderr 接到管道 → `execvp` → 失败时 `_exit(127)`（不能用 `exit`，否则会执行父进程注册的 atexit 和 stdio 刷新）。
3. 父进程里：再调用一次 `setpgid(pid,pid)` 消除竞态 → **立即关闭写端**（否则 read 永远等不到 EOF）→ 非阻塞管道 + `poll`，输出最多保留 64 KB → 超时先 `kill(-pid, SIGTERM)`，2 秒后还没退出就 `SIGKILL`，再 `waitpid` 回收，避免僵尸进程，也把孙进程一起清掉。
4. 为什么不用 `system()`/`popen()`：它们走 `/bin/sh -c`，文件名里只要带 `;` 或 `$()` 就能注入命令（RCE）。
5. 管道用 `O_CLOEXEC` 创建：防止并发 fork 时别的子进程继承到这根管道的写端，导致 EOF 永远不来。

可以延伸的追问：`vfork`/`posix_spawn` 的区别、孤儿进程和僵尸进程、用 `SIGCHLD` 回收还是轮询 `waitpid(WNOHANG)`、Docker 容器里 PID 1 的僵尸回收问题。

### 1.4 信号与优雅停机（两个项目各写了一种做法，适合放在一起对比）

| 项目 | 做法 | 代码 |
|---|---|---|
| gateway | 信号处理函数里**只写一个 lock-free 的 `atomic<bool>`**，事件循环里 250 ms 的定时器轮询到这个标志后，回到循环线程执行停机：关监听 → 等待中的握手回 503 → 全部连接以 1001 关闭 → `app.close()` | [gateway.cpp L50-L53, L497-L536](file:///Users/zy/Personal/引力切片GravitySlice/server/realtime-gateway/src/gateway.cpp#L497-L536)、[main.cpp L18-L29](file:///Users/zy/Personal/引力切片GravitySlice/server/realtime-gateway/src/main.cpp#L18-L29) |
| video-worker | **Self-Pipe Trick**：信号处理函数只调用 `write(fd, 1 byte)`，一个 watcher `jthread` 用 `poll` 等管道可读，然后在**普通线程上下文**里调用 `stop_source.request_stop()` | [video-worker main.cpp](file:///Users/zy/Personal/引力切片GravitySlice/server/video-worker/src/main.cpp#L28-L120) |

高分点：`request_stop()` 内部有锁，还会同步执行回调，不是 async-signal-safe 的，所以不能直接在信号处理函数里调用；Linux 上也可以改用 `signalfd`。其他细节：`SA_RESTART` 对 `epoll_wait` 无效（总是返回 EINTR）；`SIGPIPE` 要设成 `SIG_IGN`，这样 write 对端已关闭的连接时得到 EPIPE，而不是进程被杀；libcurl 在多线程下要设 `CURLOPT_NOSIGNAL`。

### 1.5 同步 / 异步、阻塞 / 非阻塞、Reactor / Proactor

先把四个概念分开：**阻塞和非阻塞**指调用会不会挂起当前线程；**同步和异步**指数据拷贝由谁完成、什么时候完成。`epoll` 加非阻塞 socket 属于**同步非阻塞的 I/O 多路复用**，也就是 Reactor 模型（内核通知“可读了”，应用自己调用 read）；io_uring/IOCP 属于 Proactor（内核把数据读完再通知你）。

两个项目的模型可以统一描述成 **Half-Sync/Half-Async（半同步/半异步）**：

- **gateway**：异步层是 uWS 的单线程事件循环（epoll），所有 socket 和连接表**只在这个线程读写，所以不需要加锁**；同步层是 `RedisWorker` 线程池和 `EventSubscriber` 订阅线程，在里面执行阻塞的 Redis 调用；两层之间通过 [`Loop::defer`](file:///Users/zy/Personal/引力切片GravitySlice/server/realtime-gateway/src/gateway.cpp#L223-L226) 衔接，它加锁把闭包放进队列，再用 **eventfd** 唤醒 `epoll_wait`。这就是 “one loop per thread + 跨线程任务投递”，和 muduo 的 `runInLoop/queueInLoop + wakeupFd` 是同一套思路，**面试时一定要把这个类比讲出来**。
- **video-worker**：主消费循环同步阻塞在 `XREADGROUP BLOCK 1000ms`，拿到任务后用 `spawnTask` 交给协程流水线异步执行，结果交给串行的 dispatcher 线程发送。

握手阶段的异步生命周期是网关里最值得讲的难点（[gateway.cpp L266-L366](file:///Users/zy/Personal/引力切片GravitySlice/server/realtime-gateway/src/gateway.cpp#L266-L366)）：HTTP Upgrade 需要先到 Redis 线程核销票据，再回到循环线程。如果客户端中途断开，`res` 就成了悬空指针，所以 `onAborted` 里**捕获 `weak_ptr`** 并设置 `aborted` 标志（用 shared_ptr 会形成引用环），回调回来后先判断 `aborted || done`，否则就是 use-after-free。另外用 ASan 跑过“300 次握手中途断开”。

### 1.6 epoll、LT/ET 与 socket

**epoll 本身**（必背）：`epoll_create1` 在内核里建一个对象，内部用**红黑树**存放所有被监听的 fd，用**就绪链表**存放已就绪的 fd；`epoll_ctl` 增删改 fd；`epoll_wait` 只返回就绪链表里的内容，所以复杂度是 O(就绪数)，而 select/poll 每次都要把整个 fd 集合拷进内核再线性扫描（select 还有 1024 个 fd 的上限）。

**LT 和 ET**：

| | LT 水平触发（默认） | ET 边缘触发（`EPOLLET`） |
|---|---|---|
| 通知时机 | 只要缓冲区里还有数据或还有空间，**每次** `epoll_wait` 都会通知 | 只在状态**变化**时通知一次 |
| 编程要求 | 每次读一部分也没问题 | **必须用非阻塞 fd，并循环 read/accept 直到 `EAGAIN`**，否则剩下的数据再也不会触发通知 |
| EPOLLOUT | 不能常驻注册，否则缓冲区一直可写会导致忙轮询；**只在有积压数据时注册，写完就去掉** | 可以常驻注册 |
| 典型实现 | uSockets、Redis | Nginx、muduo（muduo 实际也是 LT） |

**结合本项目**：uSockets 的 epoll 后端（`src/eventing/epoll_kqueue.c`）按我的了解**没有设置 `EPOLLET`，用的是 LT**，只在有写积压时才打开可写事件。macOS 上对应的是 kqueue。**请你自己 grep 一遍 uSockets 源码确认这一点（§3 第 2 天），面试时就能说“我读过对应的源码”**。为什么 LT 也够用：每轮从每个 fd 读满一个固定大小的缓冲区，剩下的数据下一轮继续读，不会饿死其他连接，代码也更不容易出错。video-worker 只需要监听 1 到 2 个 fd（子进程管道、信号管道），所以用 `poll` 就够了，用 epoll 反而多一次系统调用。

**socket 相关**（你亲手写过的部分 + 库里的部分）：

- [health_probe.cpp](file:///Users/zy/Personal/引力切片GravitySlice/server/realtime-gateway/src/health_probe.cpp#L38-L80)：**手写的阻塞 socket 客户端**：`socket → setsockopt(SO_RCVTIMEO/SO_SNDTIMEO) → connect → 循环 send 处理部分写入 → 循环 recv`，每一步都处理了 `EINTR`，fd 用 RAII 的 `UniqueFd` 管理。可以借它讲阻塞 socket 和非阻塞 socket 的差别，以及为什么短命的探针进程用阻塞 socket 更合适。
- 服务端在 uSockets 里走 `socket/bind/listen/accept` 这条路，accept 到的 fd 设成非阻塞后加入 epoll。listen 的 backlog、半连接队列/全连接队列、`SO_REUSEADDR`/`SO_REUSEPORT` 都要能讲清楚。
- **TCP 背压**（最有说服力的实战点）：慢客户端会先把内核的 `SO_SNDBUF` 和对端的 `SO_RCVBUF` 填满，随后对端通告零窗口，服务端 write 返回 `EAGAIN`，数据才开始堆在用户态缓冲区（`getBufferedAmount()`）。网关在用户态积压超过 64 KB 时主动用 4008 关闭连接（[gateway.cpp L391-L407](file:///Users/zy/Personal/引力切片GravitySlice/server/realtime-gateway/src/gateway.cpp#L391-L407)）。压测脚本 `rt-load.mjs` 用 raw TCP 加 `socket.pause()` 复现了这个过程。
- 心跳与僵尸连接：`idleTimeout=60` 加 `sendPingsAutomatically`；上行帧最大 512 B（`maxPayloadLength`）。WebSocket 的握手（`Sec-WebSocket-Key` 拼上 GUID 后做 SHA1 再 base64）和帧格式（FIN/opcode/mask/payload len）**要能手画出来**，TCP 粘包和拆包问题就是靠帧头里的长度字段解决的。

### 1.7 内存与生命周期（C++ 岗必问）

- 连接表 [registry.hpp](file:///Users/zy/Personal/引力切片GravitySlice/server/realtime-gateway/src/registry.hpp)：每个连接有两个 `shared_ptr` 强引用（连接表一个、uWS 的 UserData 一个）；5 分钟一次的批量复验任务只拿 `weak_ptr`，连接在 Redis 往返期间关闭的话 `lock()` 失败，直接跳过。“小向量”的理由：每个用户最多 5 条连接，`vector` 线性扫描对缓存友好。透明哈希（`is_transparent`）让查表时可以直接用 `string_view`，热路径上不构造临时 `std::string`。
- `closeConn` 先用 `std::exchange` 把 socket 指针置空再调用 `end()`，因为 `end()` 会同步触发 `onClose`，这样可以防止同一连接被 end 两次（重入问题）。
- 成员声明顺序决定析构顺序（[gateway.cpp L141-L169](file:///Users/zy/Personal/引力切片GravitySlice/server/realtime-gateway/src/gateway.cpp#L141-L169)）：线程成员放在最后声明，所以最先析构、先 join，之后才销毁它们引用的对象。
- 两个项目都用 RAII 管理资源：`unique_ptr` 加自定义 deleter 管理 us_timer/listen socket，`UniqueFd` 管理 fd，`TempDir` 管理临时目录，`ScopedSemaphorePermit` 管理信号量槽位。

### 1.8 消息队列语义（后端岗加分）

Pub/Sub 和 Stream 的取舍：实时推送用 **Pub/Sub**（发出即忘；离线丢失的事件由前端 60 s 轮询兜底，事件里只带 ID，不带正文）；视频任务用 **Stream 消费组**（消息持久化、需要 ACK、通过 PEL 跟踪未确认消息；`XAUTOCLAIM` 接管崩溃 Worker 留下的消息；`XPENDING` 里的 `times_delivered` 计数**在容器重启后依然存在**，超过 3 次判定为毒丸并直接失败）。投递语义是**至少一次（at-least-once）**，所以结果消费方需要做幂等。

---

## 2. 两个项目各自的“30 秒电梯陈述”

**realtime-gateway**：“这是同城社交 App 的长连接推送网关。我用 C++20 和 uWebSockets 做了一个单 Reactor 网关：所有连接只在 epoll 循环线程里读写，不加锁；Redis 的阻塞调用放进有界线程池，订阅放在独立线程，两者通过 eventfd 唤醒的 defer 队列回投到循环线程。鉴权用 30 秒一次性票据加 `GETDEL` 原子核销；慢消费者在用户态积压超过 64 KB 时主动断开；SIGTERM 时 27 ms 内把 199 条连接排空。200 条连接只占 7.7 MiB 内存，扇出 P95 是 0.15 ms。”

**video-worker**：“这是一个异步视频安全转码 Worker。用 Redis Stream 消费组保证任务不丢、毒丸任务有上限；用 C++20 无栈协程把下载→探测→转码→MP4 元数据清洗→并发上传这条流水线写成同步风格，调度到我手写的有界线程池上；ffmpeg 用 fork/execvp 参数化调用，从根上杜绝 shell 注入，超时时先 SIGTERM 再 SIGKILL 清理整个进程组，并用 waitpid 回收；转码和快速 remux 分成快慢两个通道，用信号量单独限流，保证 2C2G 机器不被打爆；最后用 `std::span` 零拷贝解析 ISO-BMFF，抹掉 GPS 元数据。”

---

## 3. 两周熟悉路线（每天约 2 小时）

| 天 | 读什么 | 亲手做什么（必须做，否则面试讲不出细节） |
|---|---|---|
| D1 | `gateway.cpp` 全文、`registry.hpp` | 画出“一条消息从 TS PUBLISH 到浏览器收到”的时序图，标出每一步运行在哪个线程 |
| D2 | uSockets `epoll_kqueue.c`、`bsd.c`（在 Docker 构建产物或 deps 包里） | grep `epoll_ctl`/`EPOLLET`/`eventfd`/`accept4`，确认 LT 和非阻塞 accept；在容器里执行 `strace -f -e trace=epoll_wait,epoll_ctl,accept4,eventfd2 -p <pid>` 观察实际系统调用 |
| D3 | 手写 demo | 在 `/tmp` 写一个 **约 100 行的原生 epoll 广播服务**：先用 LT，再改成 ET 加循环读到 `EAGAIN`；故意在 ET 模式下只读一次，观察数据“卡住”的现象 |
| D4 | `redis_bridge.cpp` + muduo 的 `EventLoop::runInLoop` 对照 | 在 demo 里加一个工作线程，用 eventfd 把消息投回循环线程（亲手实现一个 defer） |
| D5 | 握手、`onAborted`、ASan | 用 `-DGS_SANITIZE=address` 构建，跑 `pnpm test:rt`；在 `completeUpgrade` 里故意删掉 aborted 判断，观察 ASan 报告的 UAF |
| D6 | `rt-load.mjs` 慢消费者部分 | 用 `ss -tnp` 观察 Send-Q/Recv-Q 的积压；抓 tcpdump 看 Zero Window 报文 |
| D7 | 复盘网关 | 合上源码口述 §2 的陈述，让 Agent 扮演面试官连续追问 3 轮 |
| D8 | `thread_pool.*`、`thread_pool_test.cpp` | 不看源码重写一遍有界线程池（不超过 80 行），再和项目代码对比 |
| D9 | `coro_task.hpp` L1-L230 | 手写一个最小 `Task<int>`：先不用对称转移，链式调用 10 万层观察栈溢出，再改成对称转移 |
| D10 | `coro_task.hpp` whenAll / spawnTask、`coro_task_test.cpp` | 把 `GS_VID_WORKERS=1` 改成用 syncWait 顶层启动，复现线程池自死锁 |
| D11 | `process.cpp`、`main.cpp` 的 Self-Pipe | 写 demo：故意不关父进程的写端，观察 read 卡住；不调用 waitpid，用 `ps -o stat` 看到 `Z` 状态的僵尸进程 |
| D12 | `worker.cpp` 的 run 和 handleJobCoro | 往 Stream 投一个畸形 mp4，用 `XPENDING` 观察投递次数从 1 涨到 3 后落入 failed |
| D13 | `mp4_privacy.cpp` | 用 `xxd` 看一个带 GPS 的 iPhone 视频里的 `udta`/`©xyz` box |
| D14 | 补压测数据和简历定稿 | 见 §4 |

---

## 4. 写进简历前建议补的三件事（会显著提高可信度）

1. **把网关的并发规模压测上去**：200 条连接偏少，面试官会觉得只是玩具。先调大 `ulimit -n` 和 `GS_RT_MAX_CONNS`，在 2C 机器上测到 **1 万到 5 万条空闲连接**，记录 RSS、每条连接的内存开销，以及广播 1 条消息到 N 个连接的 P99。
2. **给 video-worker 补数据**：快速 remux 和完整转码的耗时对比（例如 30 s 的 1080p 视频）、Worker 峰值 RSS（512m 限额下）、两个任务并发时快通道是否会被慢通道阻塞。
3. **一个真正的 I/O 协程 awaiter（可选但很加分）**：基于 epoll 写 `co_await readable(fd)`，把 `runProcess` 里的 `poll` 循环改造成挂起等待，这样就能回答 §1.2 里那个尖锐的追问。

---

## 5. 简历写法

### 方案 A（推荐）：作为一个独立项目条目

> **GravitySlice 同城社交 · C++20 实时推送与媒体安全处理子系统**　｜　C++20 / Linux / Redis / uWebSockets / FFmpeg / Docker
> 背景：同城社交 App（TS 主服务 + PostgreSQL + Redis）中的两个性能/安全敏感节点，从主服务下沉为独立的 C++20 服务，部署在 2C2G 云主机上。
>
> - **长连接网关**：基于 epoll Reactor（uWebSockets）实现**单线程事件循环加 Redis 线程池的半同步/半异步模型**，连接表只在循环线程读写、不加锁，跨线程结果经 eventfd 唤醒的 defer 队列回投；200 条活跃连接仅占 **7.7 MiB RSS**，扇出 **P95 0.15 ms**。
> - **鉴权与生命周期**：30 秒一次性票据加 Redis `GETDEL` 原子核销，消除重放和 TOCTOU；用 `shared_ptr/weak_ptr` 管理异步握手和连接生命周期，解决客户端中途断开导致的 UAF，**ASan/LSan 验证零泄漏**。
> - **稳定性**：慢消费者用户态积压超过 64 KB 时主动断开（防止内核发送缓冲满后内存膨胀）；有界队列满时降级为 503 或丢弃事件，由客户端轮询兜底；SIGTERM 时 **27.75 ms 排空 199 条连接**并发送 1001，客户端退避重连。
> - **视频 Worker**：手写 **C++20 无栈协程**（对称转移、whenAll 原子栅栏）和**有界线程池**（双条件变量背压、jthread/stop_token 优雅停机），编排“下载→转码→清洗→并发上传”流水线；快慢双通道用信号量隔离，重度转码独立限流。
> - **进程隔离**：用 `fork + execvp` 参数化调用 FFmpeg，杜绝 shell 注入；子进程独立进程组、复位信号处置，超时时 SIGTERM→SIGKILL 清理整组进程并用 `waitpid` 回收；Self-Pipe 把异步信号转成可 poll 的 fd 事件。
> - **可靠消费**：Redis Stream 消费组加 `XAUTOCLAIM` 接管崩溃 Worker 遗留的任务，基于持久化投递计数隔离毒丸任务（最多 3 次）；“先 XADD 结果再 XACK”保证至少一次投递。

（补完 §4 的压测后，把第一条里的 200 连接换成万级连接数据。）

### 方案 B：拆成两个项目条目

篇幅够、或者投递纯 C++ 服务器岗时用：
- **项目一：高性能 WebSocket 实时推送网关**，用方案 A 的前 3 条，再加一条“手写 epoll LT/ET 对照 demo 并分析 uSockets 事件循环源码”（前提是你真的做了 D2/D3）。
- **项目二：异步视频处理 Worker（协程 + 线程池 + 多进程）**，用方案 A 的后 3 条，再加 MP4 隐私清洗（`std::span` 零拷贝解析 ISO-BMFF）。

### 措辞避坑

| ❌ 不要写 | ✅ 改成 |
|---|---|
| “手写高性能 epoll 网络库” | “基于 epoll Reactor（uWebSockets）设计线程模型……”，单独再写“分析 uSockets 事件循环源码并手写 LT/ET 对照实现” |
| “支持百万并发” / “高并发” | 写实测数字和硬件条件（2C2G、N 条连接、P95） |
| “协程实现异步 I/O” | “协程编排流水线并调度到线程池”（真做了 epoll awaiter 之后再改） |
| “AI 帮我写的”不提 / 全盘回避 | 被问到时坦诚说明：用 AI 协作开发，但每一行核心代码都经过逐行研读、ASan 验证和对抗审查，这和你的 AI 全栈岗定位也一致 |

---

## 6. 高频面试题速查（答案要点见上文对应小节）

1. epoll 为什么比 select/poll 快？红黑树和就绪链表各自起什么作用？（§1.6）
2. ET 模式为什么必须用非阻塞 fd？LT 模式下 EPOLLOUT 怎么处理？（§1.6）
3. 你的网关是什么线程模型？Redis 回调如何安全地写 socket？（§1.5）
4. 客户端在握手中途断开，你怎么避免 UAF？为什么用 weak_ptr？（§1.5）
5. 慢客户端会怎样拖垮服务器？TCP 的零窗口是什么？（§1.6）
6. 有界线程池为什么需要两个条件变量？虚假唤醒怎么处理？（§1.1）
7. 对称转移解决什么问题？whenAll 的计数为什么初值是 3？（§1.2）
8. 协程里调用阻塞函数会怎样？你的协程和线程池到底是什么关系？（§1.2 WARNING）
9. 多线程程序中 fork 有什么风险？为什么要提前准备好 argv？（§1.3）
10. 如何防止僵尸进程？为什么要用进程组？为什么不能用 system()？（§1.3）
11. 信号处理函数里能做什么？Self-Pipe 和 signalfd 怎么选？（§1.4）
12. Pub/Sub 和 Stream 怎么选？至少一次投递下如何保证幂等？（§1.8）
