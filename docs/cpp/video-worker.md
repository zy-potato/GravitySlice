# 项目二 · C++20 异步视频安全处理 Worker（`server/video-worker`）知识点手册

> 维护约定同 `realtime-gateway.md`：代码位置写**文件 + 函数名**不写行号；每个知识点分 **基础 → 本项目怎么做 → 为什么/备选 → 面试怎么问 → 动手与延伸**。
> 书目缩写：《高性能》= 游双《Linux 高性能服务器编程》；《TLPI》= 《Linux/UNIX 系统编程手册》；《APUE》= 《UNIX 环境高级编程》；《CCiA》= 《C++ Concurrency in Action》（第 2 版）；《EMC++》= 《Effective Modern C++》。

---

## 0. 一页看懂：这个项目在做什么

**业务问题**：用户在广场发视频。手机拍的视频里可能藏着 GPS 坐标（容器元数据、GPS 轨道、H.264 SEI），格式五花八门（HEVC、MOV、AVI、3GP、60 分钟长视频）。需要在服务端把它变成**统一的 H.264 MP4 + 封面图**，并且**保证零位置信息泄露**。转码是 CPU/内存密集型任务，不能放在 Node.js 主进程里做（会卡死事件循环、2C2G 机器上会 OOM）。

**做法**：独立的 C++20 进程，从 Redis Stream 领任务，调用 `ffmpeg`/`ffprobe` 子进程处理，自己再做一遍 MP4 隐私审计，上传 S3，把结果写回另一个 Redis Stream，由 TS 主服务落库 PostgreSQL。

```mermaid
flowchart LR
  API[TS 主服务] -- XADD 任务 --> J[(Redis Stream gs:vid:jobs)]
  J -- XREADGROUP / XAUTOCLAIM --> M[主消费循环<br/>main 线程]
  M -- spawnTask 协程 --> P[线程池 + 协程流水线]
  P -- fork/execvp --> F[ffprobe / ffmpeg 子进程]
  P -. co_await 管道/pidfd .-> R[IoReactor 线程<br/>epoll_wait]
  P -- libcurl + SigV4 --> S3[(S3 / RustFS)]
  P -- 结果入队 --> D[RedisResultDispatcher<br/>写线程]
  D -- XADD 结果 + XACK 任务 --> RS[(Redis Stream gs:vid:results)]
  RS --> API2[TS 结果消费者 → PostgreSQL]
```

**一个任务的流水线**（`worker.cpp` 的 `handleJobCoro`，注释里有同样的编号）：
0. 校验消息字段（`mediaId` 必须像 UUID、`stagingKey` 必须是安全路径）→ 通知后端进入 `processing`；
1. 从 S3 流式下载原片（有大小上限、可被 `stop_token` 中断）；
2. `ffprobe` 一次探测全部轨道、编码、像素格式、旋转、时长；
3. **快慢双通道**：能 `-c:v copy` 快速重封装的走快通道（零重编码，几百毫秒）；不行再走 `libx264` 软编慢通道（只有这一步占用 `transcodeSem`）；
4. 再 `ffprobe` 成品，以成品的真实宽高时长为准；
5. 自研 ISO-BMFF 解析：流式扫描 MP4 盒子，把残留元数据盒原地改成等长 `free` 并清零，再复检；
6. 从**已清洗的成品**抽封面帧；6.5 体积守卫（不超过 PG `int32`）；
7. `whenAll` 并发上传成品和封面；
8. 结果 `XADD` + 任务 `XACK` 绑定在同一条命令里发出。

**线程一览**

| 线程 | 跑什么 |
| --- | --- |
| main 线程 | 主消费循环：拿 `inFlightSem` 槽位 → `XAUTOCLAIM`/`XREADGROUP` → `spawnTask` 启动协程 |
| 线程池 `ThreadPool` ×`GS_VID_WORKERS` | 协程的实际执行者：下载、探测、审计、上传 |
| `IoReactor` 线程 ×1 | `epoll_wait` 等子进程管道与 pidfd，就绪后把协程投回线程池（VW-1） |
| `RedisResultDispatcher` 写线程 | 独占一条 Redis 写连接，串行发送结果与 ACK |
| 心跳线程、信号桥线程 | 每秒写心跳键；把 `SIGTERM` 转成 `stop_source.request_stop()` |

**文件阅读顺序**：`main.cpp`（启动与信号）→ `config.*`（环境变量）→ `raii.hpp`（`UniqueFd`、`TempDir`）→ `thread_pool.*` → `coro_task.hpp` → `semaphore_guard.hpp` → `process.*`（同步版 `runProcess` 先读，再读 `runProcessAsync`）→ `io_reactor.*` → `worker.cpp`（`RedisResultDispatcher` → `handleJobCoro` → `VideoWorker::run`）→ `ffmpeg_cmd.*` → `mp4_privacy.*` → `s3_client.*` / `sigv4.*` / `sha256.*`。

**一句话总结（面试开场白）**：用 Redis Stream 消费组做可靠任务队列；手写有界线程池 + C++20 无栈协程把单个任务写成顺序代码；手写 epoll Reactor 让「等子进程」真正挂起不占线程；`fork/execvp` 参数化调用防注入、进程组整组清理防僵尸；双信号量实现快慢任务隔离；最后用自研 MP4 盒子解析做隐私兜底。

---

## 1. Linux 进程管理：`fork` / `execvp` / `waitpid` / 进程组

**基础**
- `fork()`：复制当前进程，得到一个几乎一样的子进程（写时复制，所以很快）。父进程里返回子进程 pid，子进程里返回 0。
- `execvp(file, argv)`：用一个新程序**替换**当前进程映像。成功就不返回（当前代码已经不存在了），失败才返回 -1。`argv` 是字符串数组，直接交给内核 `execve`，**不经过 shell**。
- `waitpid(pid, &status, flags)`：父进程回收子进程，拿到退出码或终止信号。`WNOHANG` 表示「没结束就立即返回 0，不等」。
- **僵尸进程**：子进程退出了，但父进程还没 `waitpid` 它，内核里还留着它的进程表项。积累多了会耗尽 pid。
- **孤儿进程**：父进程先死了，子进程被 init（1 号进程）收养。
- **进程组**：`setpgid(0, 0)` 让子进程自成一组（组号 = 自己的 pid）。`kill(-pgid, sig)` 把信号发给整组，包括它再 fork 出的孙进程。
- `O_CLOEXEC`：fd 在 `exec` 时自动关闭。多线程程序里一个线程 `fork+exec` 时，其他线程打开的 fd 也会被子进程继承，不加这个标志就会泄漏 fd 给 ffmpeg。

**本项目怎么做**（`process.cpp`）
- `spawnChild(argv, err)`：同步版和协程版共用的「fork/exec 红线」：
  1. `pipe2(O_CLOEXEC | O_NONBLOCK)` 建管道，用来收子进程的 stdout/stderr；
  2. **fork 之前**准备好 `argv` 指针数组（fork 之后子进程里只能调 async-signal-safe 函数，不能 `malloc`）；
  3. 子进程：`setpgid(0, 0)` 自成进程组；把信号处理恢复成 `SIG_DFL`、清空信号掩码（`exec` 会继承父进程的 `SIG_IGN` 和掩码，比如父进程忽略了 `SIGPIPE`，ffmpeg 也会忽略）；`dup2` 管道写端到 stdout/stderr；`execvp`；失败 `_exit(127)`（不能用 `exit`，会执行父进程注册的 atexit 和刷 stdio 缓冲）；
  4. 父进程：关掉管道写端（**不关的话 `read` 永远等不到 EOF**）。
- `runProcess`（同步版）：`poll(100ms)` 读管道，输出超过上限（默认 64KB）就截断但继续读（防止子进程写满管道卡死）；超时先 `kill(-pid, SIGTERM)`，2 秒后还活着就 `kill(-pid, SIGKILL)`，最后一定 `waitpid` 回收。
- 一个容易漏的边界：子进程退出了，但它 fork 的孙进程还拿着管道写端，管道永远不 EOF。处理：已回收子进程但管道还开着 → 读完缓冲就整组 SIGKILL（`process_async_test` 第 6 项专门测这个）。

**为什么这样设计**
- **绝不用 `system()` / `popen()`**：它们会启动 `/bin/sh -c "命令串"`，文件名里有 `;`、`$(...)` 就变成命令注入（RCE）。`execvp` 参数数组从根源免疫（`process_async_test` 第 1 项用 `"hello;$(touch /tmp/nope)"` 验证它被当作普通字符串）。

**面试怎么问**
- 「C++ 里调用外部命令为什么不能用 `system`？自己写 fork+exec 有哪些坑？」——四大坑：关写端、进程组整组清理、信号处理与掩码复位、管道非阻塞 + 输出封顶。
- 「僵尸进程怎么产生、怎么避免？」——`waitpid`；或忽略 `SIGCHLD`（但这会影响全进程，本项目不用）。
- 「fork 之后子进程里能调用什么？为什么？」——多线程程序 fork 后子进程只有调用 fork 的那个线程，其他线程持有的锁（比如 malloc 的锁）永远不会释放，所以只能调 async-signal-safe 函数直到 exec。

**动手与延伸**
- `docker compose exec video-worker ps -eo pid,pgid,stat,cmd`，转码时观察 ffmpeg 的进程组。
- 《TLPI》第 24–28 章（进程创建、终止、监控子进程、exec）；《APUE》第 8 章；《高性能》第 13 章（多进程编程）。

---

## 2. 信号与 Self-Pipe 技巧

**基础**
- 信号处理函数会在任意时刻打断任意线程，里面只能调 async-signal-safe 函数（`man 7 signal-safety`）。
- **Self-Pipe Trick**：建一个非阻塞管道，信号处理函数里只 `write` 1 字节；另一个普通线程 `poll` 这个管道的读端，读到了就在普通线程上下文里做真正的处理。把「异步信号」变成「普通 fd 可读事件」。《高性能》里叫「统一事件源」。
- Linux 也可以用 `signalfd`，但它要求所有线程都屏蔽该信号。

**本项目怎么做**（`main.cpp`）
- `SignalStopBridge`：`pipe2(O_CLOEXEC | O_NONBLOCK)`；`onTerminateSignal` 只 `::write` 1 字节；一个 `std::jthread` `poll` 管道，醒来后调用 `std::stop_source::request_stop()`，全进程的 `stop_token` 随之生效（主循环、线程池、S3 传输、子进程等待都在监听它）。
- `CurlGlobalGuard`：RAII 包住 `curl_global_init/cleanup`。

**为什么不能在信号处理函数里直接 `request_stop()`**
- `std::stop_source::request_stop()` 内部要加锁保护回调链表，并**同步执行**所有已注册的 `stop_callback`（回调里可能再加别的锁）。如果信号恰好打断了正在注册回调的线程，就会自己等自己 → 死锁。

**对比网关**：网关用「原子标志 + 250ms 定时器轮询」；这里用 self-pipe，零延迟且不需要定时器。

**面试怎么问**
- 「多线程程序怎么处理 SIGTERM？」——self-pipe / signalfd，信号函数只写 1 字节；libcurl 多线程要设 `CURLOPT_NOSIGNAL`（否则 DNS 超时用 `SIGALRM` 会跨线程打断）。

**动手与延伸**
- 《高性能》第 10 章（统一事件源）；《TLPI》第 20–22 章。

---

## 3. RAII 与资源管理

**基础**
- RAII（资源获取即初始化）：在构造函数里获取资源、析构函数里释放。无论正常返回还是抛异常，析构函数都会执行，所以资源一定被释放。这是 C++ 区别于 C 的核心思想。
- 「Rule of 0/3/5」：自己管理资源的类要么禁止拷贝，要么正确实现拷贝/移动构造和赋值。

**本项目怎么做**
- `raii.hpp` 的 `UniqueFd`：独占一个 fd，析构时 `close`，只能移动不能拷贝（和 `std::unique_ptr` 一样的语义）。`TempDir`：析构时递归删除任务临时目录。
- `ScopedSemaphorePermit`（`semaphore_guard.hpp`）：信号量许可的 RAII 包装，离开作用域自动 `release()`。
- `s3_client.cpp`：`fopen` 用 `"rbe"` / `"wbe"`（`e` = `O_CLOEXEC`），防止并发 fork 的 ffmpeg 继承临时文件 fd。
- **析构顺序 = 声明顺序的逆序**：`VideoWorker::run` 里 `dispatcher → inFlightSem → transcodeSem → tracker → reactor → pool → reactorStopper` 的声明顺序是刻意的——线程池必须在它引用的信号量、tracker 之后声明（先析构、先 join），否则异常栈展开时会先销毁原语再 join 线程，造成 UAF（V1.2-6 审查 H2 的真实教训）。

**面试怎么问**
- 「什么是 RAII？举一个你项目里的例子。」
- 「类成员的析构顺序是什么？你遇到过因为顺序出错的 bug 吗？」——就讲 H2。

**延伸**：《EMC++》条款 17–22；《C++ Primer》第 13 章（拷贝控制）。

---

## 4. 手写有界线程池（`thread_pool.hpp/.cpp`）

**基础**
- 线程池：预先创建 N 个线程，从一个共享任务队列里取任务执行，避免每个任务都创建/销毁线程。
- 关键设计问题：队列有没有上限？满了怎么办（阻塞、拒绝、丢弃）？怎么停机（排空还是丢弃）？任务的返回值和异常怎么带回来？
- 生产者-消费者模型：一把 `mutex` + 两个条件变量（`notEmpty` 唤醒消费者、`notFull` 唤醒生产者）。

**本项目怎么做**
- 接口：`post(task, callerStop)` 阻塞式背压（队列满就等，直到有空位、停机或调用方取消）；`tryPost(task)` 非阻塞（满了立即返回 false）；`submit(fn)` 用 `std::packaged_task` 包装，返回 `std::future`，工作线程里抛的异常会被带到 `future.get()`；`shutdown()` 停止接新任务、排空已入队任务、join 全部线程。
- `std::jthread` + `std::condition_variable_any` + `stop_token`：等待时既能被 notify 唤醒，也能被取消唤醒。
- 两个经典坑都处理了：
  1. **接力唤醒**：队列满时多个生产者阻塞在 `notFullCv_`。被 `notify_one` 唤醒的那个如果恰好因为自己的 `callerStop` 取消而直接返回，空位就没人用、其他生产者也没被叫醒 → 丢失唤醒。所以取消返回前要检查「还有空位就再 `notify_one` 一次」。
  2. **并发停机**：多个线程同时调 `shutdown()`，用独立的 `shutdownMu_` 串行化，保证每个调用返回时线程都已 join 完。
- `workers_` 最后声明：析构时先 join 线程，再销毁锁、条件变量和队列。
- 队列容量 = `workerSlots * 16`：保证 `whenAll` 内部投递两个上传子任务、Reactor 投递恢复时不会因为队满而互相等待死锁。

**面试怎么问**
- 「手写一个线程池。」（必考手撕题，至少要能 15 分钟写出带 `submit` + `future` 的版本）
- 「`std::jthread` 比 `std::thread` 好在哪？」——析构自动 `request_stop` + `join`，不会 `std::terminate`。
- 「为什么要有界队列？满了你怎么处理？」——无界队列会把内存吃光；本项目阻塞背压，并在主循环层面用信号量把排队留在 Redis 里（§6）。
- 「线程数怎么设？」——CPU 密集型 ≈ 核数；I/O 密集型可以更多；本项目子进程等待已经协程化（§7），线程数主要受 CPU 和 `/tmp` 磁盘限制。

**动手与延伸**
- `thread_pool_test.cpp`（覆盖背压、取消接力、并发停机、异常传播）。
- 《CCiA》第 4 章（同步并发操作）、第 9 章（线程池）；《高性能》第 15 章（进程池和线程池）。

---

## 5. C++20 无栈协程（`coro_task.hpp`）——本项目最硬核的部分之一

**基础（先建立心智模型）**
- **协程是一个可以暂停、之后再继续的函数**。C++20 的协程是**无栈**的：暂停时局部变量保存在堆上的「协程帧」里，而不是保留整个调用栈。所以协程非常轻（几百字节），可以同时存在成千上万个。
- 函数体里出现 `co_await` / `co_return` / `co_yield`，它就是协程。
- **协程本身不会让任何事情变成异步**。它只是提供了「在 `co_await` 处暂停并交出控制权」的能力；**谁来、在哪个线程、什么时候恢复它**，完全由你写的 awaiter 决定。
- 三个角色：
  - **返回类型**（如 `Task<T>`）：调用者拿到的句柄对象；
  - **`promise_type`**：编译器在协程帧里放的「控制块」，决定协程开始时是否立即运行（`initial_suspend`）、结束时做什么（`final_suspend`）、返回值存哪（`return_value`）、异常怎么办（`unhandled_exception`）；
  - **awaiter**：`co_await x` 时编译器依次调用 `x.await_ready()`（要不要暂停？返回 true 表示不用等）→ `x.await_suspend(h)`（暂停后做什么，`h` 是当前协程的句柄，可以把它交给别人以后 `h.resume()`）→ 恢复后调 `x.await_resume()`（它的返回值就是 `co_await` 表达式的值）。
  - `await_suspend` 的返回值：`void` 表示一定暂停；`bool` 返回 false 表示「不暂停了，立即继续」；返回另一个 `coroutine_handle` 表示「暂停我，立刻去执行那个协程」（**对称转移**）。

**本项目怎么做**
- `Task<T>` / `Task<void>`：
  - **惰性启动**：`initial_suspend` 返回 `suspend_always`，创建后不运行，直到被 `co_await` 才开始；
  - **RAII 独占句柄**：禁止拷贝、只能移动，析构时 `destroy()` 协程帧；`operator co_await() &&` 只允许右值 await，防止同一个 Task 被 await 两次；
  - **异常传播**：`unhandled_exception` 把异常存进 `std::exception_ptr`，`await_resume` 时重新抛出；
  - **对称转移**：`FinalTransferAwaiter::await_suspend` 返回父协程的 `continuation`。如果写成在里面直接 `continuation.resume()`，每层 `co_await` 链都会多一层 C++ 调用栈，几万层就栈溢出；返回句柄让编译器生成尾调用跳转，栈深恒定 O(1)（`coro_task_test` 实测 20,000 层不溢出）。
- `scheduleOn(pool, stopToken)`：`await_suspend` 里把 `h.resume()` 投递到线程池，于是协程「切换」到池线程上继续执行。投递被拒（停机）时返回 false 就地恢复，并在 `await_resume` 抛异常，保证协程帧不会悬空泄漏。
- `whenAll(Task<A>, Task<B>)`：两个子任务真正并行（各自 `scheduleOn` 到池线程），用一个初值为 **3** 的原子计数器做栅栏（2 个子任务 + 启动者自己）。每方到达时 `fetch_sub(1, acq_rel)`，最后一个到达者负责恢复父协程。为什么是 3 不是 2？如果子任务同步完成得极快，在启动者还没挂起时就把计数减到 0，会过早恢复一个还在运行的父协程。任一子任务抛异常，存起来等另一个也结束后再统一重抛。
- `spawnTask(task, onDone)`：顶层「发射后不管」启动器。完成时**先把回调拷到栈上、销毁协程帧、再调用回调**——保证上层看到「在途任务数为 0」时，所有协程帧都已经析构（ASan/LSan 零泄漏）。
- `syncWait(task)`：用 `binary_semaphore` 阻塞等待一个 Task 完成。**只在测试和 main 线程用**，绝不能在池线程上用（见面试题 Q3）。
- **GCC 12 编译器缺陷**（VW-1 踩到的真实坑）：在 `co_await` 的完整表达式里，三元运算符产生的类类型临时量（如 `co_await f(cond ? std::stop_token{} : tok)`）会被析构两次，ASan 报 heap-use-after-free。规避：先把参数或 awaiter 存成具名局部变量再 `co_await`。
- **协程参数按值传递**：协程首次挂起后，调用者的栈帧可能已经没了，引用参数会悬空（C++ Core Guidelines CP.53）。所以 `runProcessAsync` 的 `argv` 按值传。

**面试怎么问**
- Q1「C++20 协程和线程、和 Go 的 goroutine 有什么区别？」——无栈 vs 有栈；协程是用户态的可暂停函数，没有调度器，调度要自己写（本项目的调度器就是线程池 + Reactor）。
- Q2「为什么 `final_suspend` 要用对称转移？」——见上。
- Q3「为什么单线程线程池里 `co_await whenAll(a, b)` 不会死锁，`future.get()` 就会？」——`future.get()` 占着唯一的线程阻塞等待，子任务排在队列里永远轮不到；协程 `co_await` 是挂起并把线程还给池，子任务得以执行。
- Q4「协程里调用阻塞函数会怎样？」——阻塞的是 OS 线程，协程不会自动让出。这正是 VW-1 要解决的问题（§7）。
- Q5「协程帧在哪里分配？什么时候释放？」——默认 `operator new` 在堆上；`destroy()` 或协程执行完 `final_suspend` 后由持有者释放。编译器有时能优化掉堆分配（HALO），但不保证。

**动手与延伸**
- `coro_task_test.cpp`（20,000 层对称转移、whenAll 异常、spawnTask 帧销毁）。
- Lewis Baker 的博客系列《C++ Coroutines: Understanding operator co_await / the promise type / Symmetric Transfer》（入门协程最好的材料）；cppreference「Coroutines (C++20)」。

---

## 6. 双层信号量：快慢任务隔离与背压

**基础**
- `std::counting_semaphore<N>`（C++20）：一个计数器，`acquire()` 减一（为 0 时等待），`release()` 加一。用来限制「同时最多 N 个」。
- `try_acquire_for(时间)`：带超时的获取，用来周期性检查取消。

**本项目怎么做**
- `inFlightSem`（= `GS_VID_WORKERS`，默认 2）：主消费循环**先拿到槽位再去 `XREADGROUP`**。在途任务满了就不拉新任务，待处理任务留在 Redis Stream 里而不是堆在 Worker 内存中（容器崩溃时 PEL 悬挂更少、`/tmp` 不会被撑爆）。
- `transcodeSem`（= `GS_VID_MAX_TRANSCODE`，默认 1）：**只包住 `libx264` 软编那一步**，软编结束即释放，绝不跨下载/上传持有。效果：一个 60 分钟视频在软编时，另一个可以走快通道的视频照常完成「下载 → 重封装 → 审计 → 上传」。
- `acquireSemaphoreInterruptible`：`try_acquire_for(50ms)` 循环 + 检查 `stop_token`，停机时能及时退出。
- `claimIdleMs`（`XAUTOCLAIM` 的闲置阈值）按「最坏耗时 × 排队倍率」放大，防止排队等 `transcodeSem` 的慢任务被别的 Worker 误判为崩溃而抢走。

**已知不足（面试主动讲，是加分项）**
- `acquireSemaphoreInterruptible` 是在池线程上**轮询阻塞**等待（50ms 一次），等待期间占着一个池线程。更彻底的做法是写一个「异步信号量」awaiter：`co_await sem.acquire()` 时把协程挂进等待队列，`release()` 时把队首协程投回线程池。已记入 STATUS「遗留小项」（VW-1 非目标）。

**面试怎么问**
- 「信号量和互斥锁的区别？」——互斥锁是「所有权」（谁加锁谁解锁），信号量是「计数」（任何线程都能 release）。所以协程跨 `co_await` 换了线程后不能持有 `std::mutex`（解锁线程必须是加锁线程），但可以持有信号量。
- 「为什么分两个信号量而不是一个？」——见上（快慢隔离）。

---

## 7. epoll IoReactor + 协程 I/O awaiter（VW-1，`io_reactor.hpp/.cpp`）——手写 Reactor

> 这部分是你「自己手写过 Reactor」的证据，配套契约 `docs/data/vw-1-io-reactor.md`、基准 `reports/vw-1-io-reactor-bench.md`。

**要解决的问题**
- VW-1 之前，`handleJobCoro` 虽然是协程，但调用的 `runProcess` 是同步的：池线程在 `poll(100ms)` 和 `sleep(20ms)` 之间空转，一个线程同一时间只能等一个子进程。1 个线程并发 8 个 `sleep 0.3` 要 2.6 秒——「协程只负责编排，等待并没有异步」。

**基础**：epoll、LT/ET、`EPOLLONESHOT`、Reactor 见 `realtime-gateway.md` §2–§3。新出现的：
- `eventfd`：内核计数器 fd，写入即可读，用来从任意线程唤醒 `epoll_wait`。
- `pidfd_open(pid)`（Linux 5.3+）：得到一个代表子进程的 fd，子进程退出时它变为可读，于是「等子进程退出」也能放进 epoll。
- 定时器：`epoll_wait` 的 timeout 参数取「最近的 deadline」，就能用一个线程同时管理所有超时。《高性能》第 11 章的「时间堆」就是这个思路（本项目用 `std::set<(deadline, id)>` 这个有序集合代替堆）。

**本项目怎么做**
1. **结构**：`epoll_create1(EPOLL_CLOEXEC)` + `eventfd` 常驻注册 + 单个 `std::jthread` 跑 `loop()`。超时取 `deadlines_` 里最早的那个，向上取整到毫秒；没有 deadline 时无限等。**没有任何固定周期轮询**。
2. **awaiter**：`co_await reactor.waitReadable(pool, fds, deadline, stopToken)`。`IoWaitAwaiter` 放在协程帧里（不可移动），`await_suspend` 里先挂 `stop_callback` 再 `arm()`：锁内 CAS `Idle → Armed`、对每个 fd `EPOLL_CTL_ADD`（LT + ONESHOT）、登记 deadline；如果新 deadline 是最早的，写 eventfd 让循环重新计算超时。
3. **只唤醒一次**：同一个挂起点可能同时被四方唤醒——fd 就绪、deadline 到期（都在 Reactor 线程）、`stop_token` 取消（任意线程）、Reactor 停机。四条路径都对同一个 `std::atomic<uint8_t> state` 做 `compare_exchange(Armed → Done)`，**只有唯一胜者**负责注销（`detachLocked`：先 `EPOLL_CTL_DEL`、摘除 `ops_` 和 `deadlines_`）和恢复。
4. **过期事件**：`epoll_event.data.u64` 存的是 `id << 2 | fd 下标`，不是裸指针。同一批 `epoll_wait` 结果里，后面的事件对应的挂起点可能已被前面的事件处理过，按 id 查 `ops_` 查不到就丢弃，避免 UAF。
5. **恢复线程**：Reactor 线程只做「判定 + 投递」，`dispatch` 用 `pool.tryPost(h.resume)` 把协程投回线程池；队列暂满退化为阻塞 `post`；投递被拒（线程池已停机）就以 `Cancelled` 在当前线程就地恢复，协程只执行清理（整组 SIGKILL + waitpid）后结束，保证协程帧被销毁而不是泄漏。
6. **`stop_callback` 的两个陷阱**：① 构造时如果 token 已经 `stop_requested`，回调会**同步**执行——此时状态还是 `Idle`，所以需要 `CancelEarly` 终态让随后 `arm()` 的 CAS 失败；② `stop_callback` 析构时会**等待正在执行的回调结束**，而回调里要拿 Reactor 的锁，所以必须在不持锁时析构（awaiter 析构里先 `stopCb_.reset()` 再 `abandon()`）。
7. **DEL 先于 close**：epoll 跟踪的是「打开文件描述」（file description），不是 fd 号。fd 被 dup 或被 fork 继承过时，close 一个号不会让注册消失，事件会继续带着旧的 `data` 冒出来，唤醒已销毁的协程帧。
8. **`runProcessAsync`**（`process.cpp`）：同时等「管道读端 + pidfd」；每次被唤醒都无条件「把管道读到 EAGAIN + `waitpid(WNOHANG)`」；拿不到 pidfd（ENOSYS、seccomp）降级为「管道 + 每 100ms deadline 探测一次 waitpid」。语义与同步版完全一致（64KB 截断、超时整组清理、零僵尸）。
9. **回滚开关**：`GS_VID_IO_MODE=reactor|blocking`，`worker.cpp` 的 `runChild` 是唯一分流点；线上回滚只需改环境变量重启。

**为什么这样设计 / 备选方案**
- **LT + ONESHOT vs ET**：每次 `co_await` 注册一次、触发一次就注销。ONESHOT 保证不重复唤醒；LT 保证「注册之前数据就已到达」时也能立即报告（ET 可能永远等不到这条边沿）；协程恢复后本来就会读到 EAGAIN，不需要 ET 的「必须读空」约束。代价是每次多两次 `epoll_ctl`，在秒级的子进程等待上可忽略。
- **pidfd vs SIGCHLD / signalfd**：SIGCHLD 处理器是进程级全局状态，会和其他组件抢子进程通知；signalfd 要求所有线程屏蔽 SIGCHLD，ffmpeg 还会继承这个掩码。pidfd 作用域只限自己的子进程。
- **恢复到线程池而不是 Reactor 线程**：Reactor 只有一个线程，在它上面 `resume` 的话协程会一路跑完 MP4 审计和 S3 上传（可能几分钟），其他所有等待都没人处理。对比网关：uWS 的回调就跑在循环线程上，所以回调必须短小；本项目续体很重，所以「Reactor 只等待、续体回线程池」。
- **Reactor vs Proactor（io_uring）**：io_uring 系统调用更少，但需要较新内核，且不少容器平台默认用 seccomp 禁用它；本场景是秒级粒度，Reactor 已消除全部空转。

**关键数字**（`reports/vw-1-io-reactor-bench.md`）
- 1 线程池并发 8 个 `sleep 0.3`：blocking 2.62s → reactor 0.30s（约 8.6 倍）；2 线程：1.30s → 0.31s。
- `strace -c`（1 线程，4 个 `sleep 2`）：`ppoll` 80 → 0，`wait4` 86 → 8，`epoll_pwait` 4，墙钟 8.06s → 2.01s。
- 测试：三方竞态 ×10,000、登记前/中取消 ×5,000、挂起中被 destroy；Release / ASan+UBSan+LSan / TSan 全绿。

**面试怎么问**：见 `docs/LEARNING.md` §5「VW-1 研读卡」的 Q1–Q3（协程里调阻塞函数会怎样；怎么保证不重复 resume 不泄漏；LT/ET、DEL 先于 close、Reactor/Proactor）。

**动手与延伸**
- `docker run --rm gs-video-worker-check sh -c 'for m in blocking reactor; do /build/io_bench $m 1 8 0.3; done'`
- 《高性能》第 9 章（epoll、EPOLLONESHOT 示例）、第 11 章（定时器：升序链表 / 时间轮 / 时间堆）。

---

## 8. Redis Stream 消费组：可靠任务队列

**基础**
- Redis Stream 是一个只追加的日志。**消费组**（consumer group）让多个消费者分摊消息：
  - `XADD stream * k v`：追加消息；
  - `XREADGROUP GROUP g c COUNT 1 BLOCK 1000 STREAMS s >`：以消费者 `c` 的身份领一条新消息，它进入该消费者的**待确认列表（PEL）**；
  - `XACK stream g id`：确认处理完，从 PEL 移除；
  - `XAUTOCLAIM stream g c minIdle 0-0`：把在 PEL 里闲置超过 `minIdle` 毫秒的消息（原消费者可能崩溃了）转给自己；
  - `XPENDING stream g id id 1`：查某条消息被投递了几次（`times_delivered`，持久化在 Redis 里）。
- 对比 Pub/Sub（网关用）：Stream 持久化、可确认、可重投；Pub/Sub 即发即忘。

**本项目怎么做**
- 主循环（`VideoWorker::run`）：拿到 `inFlightSem` 槽位后，**先 `XAUTOCLAIM` 接管悬挂任务**（Worker 重启后恢复），没有再 `XREADGROUP BLOCK 1000ms` 读新任务（1 秒超时兼顾即时性和停机响应）。
- **毒丸防护**：一个畸形视频每次都让 ffmpeg 把容器搞到 OOM 重启。进程内存里记重试次数没用（重启就归零），所以用 `XPENDING` 读持久化的 `times_delivered`，超过 3 次直接写 `failed`、删 S3 原片、`XACK`。
- **结果与 ACK 的原子绑定**（`RedisResultDispatcher`，V1.2-6 后的审查 H1）：
  - hiredis 单连接不是线程安全的，所以所有写操作收敛到一个独占写连接的写线程；
  - 结果 `XADD` 和任务 `XACK` 放在**同一个** `Command` 里：`XADD` 失败绝不 `XACK`（消息留在 PEL 等恢复，不会永久卡在 `processing`）；`XADD` 成功后标记 `resultSent = true`，之后 `XACK` 瞬断重试只补 `XACK`，不重复写结果。
- `ActiveJobTracker`：记录在途 `msgId`，防止极短超时配置下 `XAUTOCLAIM` 把自己还在执行的任务再领一次。
- 下游幂等：TS 结果消费者入库前校验数值边界（如 PG `int32`），防止一条异常回执抛 SQL `22003` 导致结果流无限重试。

**为什么这样设计**：视频转码不能丢（丢了帖子永远卡在「处理中」），所以选 Stream；网关通知可以丢（有轮询兜底），所以选 Pub/Sub。

**面试怎么问**
- 「消息队列怎么保证不丢、不重？」——至少一次投递（ACK 机制 + 超时重投）+ 消费端幂等。「恰好一次」在分布式里一般靠「至少一次 + 幂等」实现。
- 「毒丸消息怎么处理？」——持久化投递计数 + 上限 + 死信（这里是直接写 `failed`）。
- 「Redis Stream 和 Kafka / RabbitMQ 比？」——Stream 轻量、复用现有 Redis，适合中小规模；Kafka 分区 + 磁盘顺序写适合海量吞吐；RabbitMQ 路由灵活。

**动手与延伸**
- `docker compose exec -T redis redis-cli XINFO GROUPS gs:vid:jobs`；`XPENDING gs:vid:jobs vid-workers`。
- Redis 官方文档「Redis Streams tutorial」；《Redis 设计与实现》。

---

## 9. 文件 I/O 与 ISO-BMFF 解析：`pread` / `pwrite` / `std::span`

**基础**
- MP4（ISO-BMFF）是「盒子」树：每个盒子 = 4 字节大小 + 4 字节类型（如 `moov`、`mdat`、`udta`）+ 内容，大小为 1 时后面跟 8 字节 64 位大小。容器盒子里面嵌套子盒子。
- `mdat` 装压缩后的音视频帧，占文件 99% 以上；元数据（包括 GPS）在 `moov/udta/meta/uuid` 等小盒子里。
- `pread(fd, buf, n, offset)` / `pwrite`：在指定偏移读写，不移动文件指针，多线程安全。
- `std::span<T>`（C++20）：「指针 + 长度」的非拥有视图，零拷贝地传递一段内存。

**本项目怎么做**（`mp4_privacy.cpp`）
- `scanMp4PrivacyFile` / `neutralizeMp4MetadataFile`：只读 8/16 字节盒头，遇到 `mdat` 直接 `offset += boxSize` 跳过，**内存 O(1)**（60 分钟约 1 GiB 的视频不会读进 512 MiB 的容器）。
- 违禁盒（`udta`/`meta`/`uuid`/`XMP_`/`©xyz`/`loci` 等）原地改写为**等长** `free` 盒并用 64 KiB 缓冲清零：文件总长度不变，`stco/co64`（指向 `mdat` 内样本的偏移表）不需要修改，视频照常播放。
- 无法安全中和的（`cmov` 压缩元数据、`gps `/`gpso`、非视频/音频轨道）直接拒收。
- 防溢出：`boxSize > size - offset` 的比较写法避免 64 位加法溢出（畸形文件攻击）。

**面试怎么问**
- 「怎么在 512MB 内存的容器里处理 1GB 文件？」——流式 / 按需读，不整文件进内存。
- 「解析不可信二进制格式要注意什么？」——所有长度字段都不可信：越界、整数溢出、递归深度、死循环（size 为 0）。

**延伸**：ISO/IEC 14496-12 盒子结构（网上有大量图解）；《TLPI》第 4–5 章（文件 I/O）。

---

## 10. ffmpeg 命令构造与隐私（`ffmpeg_cmd.cpp`）

- `buildFfprobeArgs` / `parseProbe`：一次 `ffprobe -show_streams -show_format` 拿全信息；跳过 `attached_pic`（封面图伪装成视频轨）；读 Display Matrix 做旋转校正；时长取 `max(视频流, 容器)`，浮点转整数用 `std::llround` 并检查上界（防 UB）。
- `canFastRemuxVideo` / `buildRemuxArgs`：8-bit `h264/yuv420p` 可走快通道 `-c:v copy`，同时 `-map_metadata -1 -map_metadata:s -1`（全局 + 流级元数据）、`-dn -sn`（丢数据轨和字幕轨，GPS 轨迹常在数据轨里）、`-bsf:v filter_units=remove_types=6`（剔除 H.264 SEI，无人机常把 GPS 写在 SEI 里）。
- `buildTranscodeArgs`：`libx264 -preset superfast`、`-fps_mode vfr`、`-ar 44100`、`-threads` 限制。
- 所有参数都是 `std::vector<std::string>`，最终交给 `execvp`，不拼接字符串。

**面试怎么问**：「`-c:v copy` 提速百倍，只加 `-map_metadata -1` 够吗？」——不够，见上面三处遗漏面。

**和「音视频开发」方向的关系**：如果你考虑投音视频岗，这部分是入口——补 FFmpeg API（`libavformat`/`libavcodec`）而不是命令行，再补 H.264 NAL、GOP、PTS/DTS 概念。

---

## 11. HTTP 客户端、S3 与 SigV4 签名（`s3_client.cpp`、`sigv4.cpp`、`sha256.cpp`）

**基础**
- S3 协议：对象存储的 HTTP API（PUT 上传、GET 下载）。每个请求要用 AWS SigV4 签名：把「方法 + 路径 + 查询串 + 规范化头 + 负载哈希」拼成规范请求 → 哈希 → 和日期、区域、服务拼成待签字符串 → 用由密钥派生出的签名密钥做 HMAC-SHA256。
- HMAC：`H((K ⊕ opad) || H((K ⊕ ipad) || m))`，用密钥对消息做带密钥的哈希，防篡改。
- libcurl easy 接口：一个 `CURL*` 句柄代表一个传输，设置选项后 `curl_easy_perform` 阻塞执行。

**本项目怎么做**
- `S3Client`：流式上传/下载到临时文件（不进内存）；`CURLOPT_XFERINFOFUNCTION` 进度回调里检查 `stop_token`，停机时毫秒级中止大文件传输；`CURLOPT_NOSIGNAL = 1`（多线程必需）；下载有字节上限。
- `sigv4.cpp`：手写 SigV4；`sha256.cpp`：栈上流式 `Sha256Hasher`，零堆分配，`hmacSha256` 基于它实现。`sigv4_test` 用 FIPS 180-4（SHA-256）与 RFC 4231（HMAC）官方向量验证哈希层，并覆盖 path-style / virtual-hosted 地址解析与编码一致性。（可补强：加一条 AWS 文档里的 SigV4 完整签名示例作为端到端向量。）
- 支持 path-style 与 virtual-hosted style（本机 RustFS 与云 OSS/COS 两种）。

**已知不足**：S3 传输仍是阻塞调用，占用池线程。更彻底的做法是 `curl_multi` 接入 IoReactor（VW-1 非目标，记入 STATUS）。

**面试怎么问**
- 「HMAC 和普通哈希有什么区别？为什么不能用 `SHA256(key + msg)`？」——长度扩展攻击。
- 「为什么自己实现 SigV4？」——避免引入 AWS SDK（体积大、依赖多）；签名逻辑小，哈希层有官方测试向量可验证，并同时适配本机 RustFS（path-style）与云厂商 OSS/COS（virtual-hosted style）两种地址风格。

---

## 12. PostgreSQL 在本项目中的位置（诚实说明）

- **C++ 代码不直接访问 PostgreSQL**。视频结果写入 Redis Stream `gs:vid:results`，由 TS 主服务的结果消费者（`server/src/services/video-consumer.ts`）落库 `media_videos` 表。
- 和 C++ 相关的 PG 知识点只有一处：成品体积守卫（`handleJobCoro` 第 6.5 步），因为 `byte_size` 是 `int32`，超界会让消费者抛 `22003` 并无限重试。
- 面试时如果被问数据库，要能讲：任务状态机（`queued → processing → ready/failed`）落在哪、结果消费的幂等性。PG 的索引、事务、锁等知识点在主项目里（`docs/LEARNING.md` §5 的 V1.2-1 至 V1.4 研读卡），C++ 后端岗位面试更常问 **MySQL**（InnoDB、B+ 树索引、MVCC、隔离级别），学习路线里单独安排（`learning-path.md` 阶段 6）。

---

## 13. 构建、测试、Sanitizer 与可观测性

| 项目 | 做法 |
| --- | --- |
| 多阶段 Docker | `build-base`（编译依赖）→ `build`（Release + ctest）→ `asan`（Debug + ASan/UBSan/LSan + ctest）→ `runtime`（slim，只含二进制与 ffmpeg） |
| 测试（ctest 10 套，`io_reactor_test`/`process_async_test` 仅 Linux） | `config_test`、`sigv4_test`、`ffmpeg_cmd_test`、`mp4_privacy_test`、`process_test`、`thread_pool_test`、`coro_task_test`、`lane_isolation_test`、`io_reactor_test`、`process_async_test` |
| 集成 | `tests/api/media-video.api.test.ts`：真容器多格式（AVI、MKV HEVC + GPS、MOV HEVC + ISO6709、3GP、长视频）、GPS 剥离、毒丸隔离 |
| Sanitizer | `-DGS_SANITIZE=address`（ASan+UBSan+LSan）、`-DGS_SANITIZE=thread`（TSan，aarch64 需 `setarch -R` 关 ASLR） |
| 基准与系统调用观测 | `io_bench`、`strace -f -c` |
| 资源限制 | compose 里 `cpus`、`mem_limit`（cgroups）；`ffmpeg -threads` |
| 日志 | 零敏感：不打印 argv 里的路径、媒体 ID、staging key |

**Sanitizer 原理（面试常问）**
- ASan：编译期在每次内存访问前插桩检查「影子内存」，分配的内存两侧加「红区」，释放的内存进隔离区，所以能抓越界、UAF、重复释放。约 2 倍减速。
- UBSan：检查有符号溢出、空指针解引用、未对齐访问等未定义行为。
- LSan：进程退出时扫描堆，找不可达的分配。
- TSan：记录每次内存访问的线程与 happens-before 关系，抓数据竞争。不能和 ASan 同时开。

---

## 14. 自测清单

1. 画出 5 类线程，说清每个跑什么；从 `XADD` 到前端看到「处理完成」走一遍。
2. 手写 `fork + execvp + waitpid` 带超时整组清理的版本，说出四个坑。
3. 为什么不能用 `system()`？为什么子进程里只能调 async-signal-safe 函数？
4. self-pipe 是什么？为什么不能在信号处理函数里 `request_stop()`？
5. 15 分钟手写带 `submit/future` 的有界线程池；讲清接力唤醒问题。
6. 讲清 `co_await` 的三个 `await_*` 调用时机；为什么要对称转移；`whenAll` 计数器为什么初值 3。
7. 单线程池里 `co_await whenAll` 为什么不死锁？
8. 四路唤醒怎么保证只恢复一次？`CancelEarly` 为什么存在？`stop_callback` 为什么要在锁外析构？
9. LT + ONESHOT vs ET；DEL 为什么先于 close；pidfd 解决了什么。
10. Stream 消费组的 PEL、`XAUTOCLAIM`、毒丸计数为什么要持久化；`XADD` 和 `XACK` 为什么要绑在一个命令里。
11. 两个信号量各管什么；信号量为什么能跨 `co_await` 持有而 mutex 不能。
12. 怎么在 512MB 容器里审计 1GB MP4；为什么改成等长 `free` 盒。
13. 你知道这个项目哪里还不够好吗？（异步信号量、`curl_multi`、STATUS 遗留 L-2/L-3/L-4）——能主动讲不足是加分项。
