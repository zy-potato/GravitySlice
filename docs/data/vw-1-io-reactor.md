# VW-1 · video-worker epoll IoReactor + C++20 协程 I/O awaiter（内部组件契约）

> 插队支线小里程碑（2026-12-09，Claude Code）。**对外零协议变化**：Redis Stream 消息格式、结果流、S3 键、HTTP、数据库、前端均不变。
> 只改 `server/video-worker/`（新增 `src/io_reactor.{hpp,cpp}`，`process`/`config`/`worker` 接入）与两份 compose 的一行环境变量透传。

## 1. 动机

- **改造前**：`handleJobCoro` 在线程池线程上调用阻塞的 `runProcess`。一次 libx264 转码可能持续数分钟，这段时间该线程只在 `poll(100ms)` 和 `sleep(20ms)` 之间空转。能同时跑几个子进程，取决于线程池有几个线程；协程只负责「编排」，等待子进程时并没有真正异步。
- **改造后**：协程等待子进程输出或退出时真正挂起，线程被释放回线程池。手写的 epoll Reactor 在 fd 就绪、超时或取消时，把协程投回线程池恢复执行。
- **可量化结果**：线程池只有 1 个线程时，并发 8 个 `sleep 0.3` 子进程的墙钟耗时从约 2.6s 降到约 0.30s（见 §7 与 `reports/vw-1-io-reactor-bench.md`）。

## 2. 组件与线程模型

| 组件 | 文件 | 职责 |
| --- | --- | --- |
| `IoReactor` | `src/io_reactor.{hpp,cpp}` | 由 `epoll_create1(EPOLL_CLOEXEC)`、一个 eventfd 唤醒源、单个 `std::jthread` 组成，运行 `epoll_wait`；用 `std::set<(deadline,id)>` 管理超时；`ops_` 登记表把 id 映射到挂起点 |
| `IoWaitAwaiter` / `detail::IoWaitOp` | 同上 | 单次 `co_await` 的等待体，放在协程帧内；用原子状态机 `Idle→Armed→Done`（或 `Idle→CancelEarly`）决定由谁恢复；`std::stop_callback` 负责取消 |
| `runProcessAsync` | `src/process.{hpp,cpp}` | 和同步版共用 `spawnChild`（fork/exec 红线）与 `drainPipeNonBlocking`；等待阶段同时 `co_await` 管道读端和 pidfd |
| `runChild` | `src/worker.cpp` | `handleJobCoro` 里所有子进程调用的唯一入口：Reactor 非空走 `co_await runProcessAsync`，为空走同步 `runProcess` |

```mermaid
sequenceDiagram
  participant W as worker 协程（池线程 A）
  participant R as IoReactor 线程（epoll_wait）
  participant P as ThreadPool（池线程 B）
  participant K as 内核（pipe / pidfd）
  W->>W: spawnChild：fork + execvp（红线不变）
  W->>R: co_await waitReadable(pipe, pidfd, deadline, stop_token)<br/>arm()：CAS Idle→Armed，EPOLL_CTL_ADD（LT+ONESHOT），登记 deadline
  Note over W: 协程挂起，线程 A 回到池里处理别的任务
  K-->>R: 子进程退出，pidfd 变为 EPOLLIN（或超时 / 取消 / 停机）
  R->>R: 加锁查表 → CAS Armed→Done（唯一胜者）→ EPOLL_CTL_DEL → 摘除 deadline
  R->>P: pool.tryPost(h.resume)（投递被拒时以 Cancelled 就地恢复，只跑清理）
  P->>W: 协程在线程 B 恢复：读到 EAGAIN、waitpid(WNOHANG)，然后继续流水线
```

## 3. `GS_VID_IO_MODE` 语义与回滚

| 值 | 行为 |
| --- | --- |
| `reactor`（Linux 默认） | 构造 `IoReactor`，所有子进程等待走 `co_await`；构造失败时打印告警，自动降级为 blocking |
| `blocking` | 不构造 Reactor，行为和 VW-1 之前完全一致（线程池线程里同步 `runProcess`） |
| 空串、未设置、非法值（含大小写不符，如 `BLOCKING`） | 回退为平台默认值；非 Linux 平台一律 blocking |

- 启动日志：`video worker concurrency ready io_mode=<reactor|blocking> workers=N max_transcode=M`。
- **线上回滚（不用重新构建镜像）**：在服务器 `.env` 里写 `GS_VID_IO_MODE=blocking`，然后执行 `docker compose -f docker-compose.prod.yml up -d video-worker`。两份 compose 已透传 `GS_VID_IO_MODE: ${GS_VID_IO_MODE:-reactor}`。本机已演练过 blocking ↔ reactor 互切。

## 4. 设计不变量（code-reviewer 逐条核对的口径）

1. **Reactor 结构**：`epoll_create1(EPOLL_CLOEXEC)` + `eventfd(EFD_NONBLOCK|EFD_CLOEXEC)` 唤醒 + 单个 `std::jthread` 跑 `epoll_wait`。超时按 steady_clock deadline 存在有序容器里，`epoll_wait` 的 timeout 取最近 deadline 并向上取整到毫秒；新登记的 deadline 如果最早，就写 eventfd 让循环重算超时。不做固定周期轮询。
2. **LT + EPOLLONESHOT**（`EPOLLIN|EPOLLRDHUP|EPOLLHUP|EPOLLERR`）：每次 `co_await` 只 ADD 一次、只触发一次，胜者随即 DEL。不用 ET 的原因：协程恢复后本来就会把非阻塞管道读到 EAGAIN，ONESHOT 已经保证不会重复唤醒；LT 在「数据在注册之前就已到达」时也会立即报告，不会像 ET 那样漏掉边沿。
3. **只唤醒一次**：就绪、超时、stop_token 取消、Reactor 停机这四条路径，都对同一个 `std::atomic<uint8_t>` 做 `compare_exchange`，只有唯一胜者负责注销和恢复。epoll 同一批返回的事件里，如果某个 token 对应的挂起点已被前面的事件拿走，按 id 查表查不到，直接丢弃。
4. **恢复线程**：Reactor 线程只做「判定 + 投递」，业务续体一律通过 `ThreadPool::tryPost` 投回线程池；队列暂满时退化为阻塞的 `post(..., reactorStopToken)`。如果投递被拒（线程池已停机），就以 Cancelled 在当前线程就地恢复，此时协程只会执行清理（整组 SIGKILL + waitpid），保证协程帧被销毁而不是泄漏。
5. **stop_token**：`std::stop_callback` 在 `arm()` 之前构造。如果构造时已经 `stop_requested`，回调会同步执行，把状态打成 `CancelEarly`，`arm()` 的 CAS 随即失败，协程不挂起；`await_ready` 会预先拦掉已取消的情况。回调本身只做 CAS，赢了以后在锁内注销，再通过 eventfd 交给 Reactor 线程投递。`stop_callback` 一律在不持锁时析构（awaiter 析构时先 `stopCb_.reset()`，再 `abandon()` 加锁），避免和回调里的 `mu_` 死锁。
6. **注册生命周期**：`detachLocked` 一律先对所有 fd 执行 `EPOLL_CTL_DEL`，协程恢复之后才会 `close` 这些 fd。原因是 epoll 跟踪的是底层打开文件（file description），不是 fd 号，不注销就 close 会留下残留注册，之后唤醒一个已经销毁的协程帧。协程在挂起中被直接 `destroy` 时，awaiter 的析构路径 `abandon()` 负责 DEL、摘除登记，并从待投递队列中移除。
7. **子进程退出**：优先用 `syscall(SYS_pidfd_open, pid, 0)`（天生 `O_CLOEXEC`），和管道读端一起等待。拿不到 pidfd 时（ENOSYS、seccomp 拦截）降级为「管道 + 每 100ms 一次 deadline 探测 `waitpid(WNOHANG)`」，只在这个降级路径上存在周期唤醒。语义和同步版完全一致：64KB 截断、`timedOut/cancelled/exitCode/termSignal`、`SIGTERM → 2s → kill(-pid, SIGKILL)` 整组清理、最终必定 `waitpid`（零僵尸）、孙进程占住管道时读完缓冲就整组清理。fork/exec 的红线抽成 `spawnChild`，同步版和协程版共用，同步版行为不变。
8. **停机顺序**：`run()` 里的声明顺序是 `dispatcher → inFlightSem → transcodeSem → tracker → reactor → pool → reactorStopper`。显式停机顺序是 `tracker.waitAllDone → reactor.stop() → pool.shutdown → dispatcher.drainAndStop → 心跳线程`。异常栈展开时：`reactorStopper` 最先执行，以 Cancelled 把挂起的协程投回仍然存活的 pool；然后 pool 排空并 join；Reactor 对象在 pool 之后才析构，不会悬空。
9. **线程安全**：`ops_`、`deadlines_`、`pendingResumes_` 和 epoll 的 ADD/DEL 都在同一把 `mu_` 内修改，保证三者一致；所有投递（`dispatch`）都在锁外进行。零新第三方依赖。
10. **零敏感日志**：Reactor 和 `runProcessAsync` 不打印任何日志；错误只通过 `IoWaitResult` 或 `ProcessResult` 返回，不包含 argv、媒体 ID 或 staging key。

## 5. 非目标（记入 STATUS「遗留小项 / 后续」）

- 异步信号量：用 `co_await sem.acquire()` 替换 `acquireSemaphoreInterruptible` 的 50ms 轮询。
- libcurl 改为 `curl_multi` 接入 epoll：目前 S3 上传和下载仍然占用池线程。
- io_uring（Proactor）。
- 网关、TS、Redis 协议、数据库、前端：一律不改。

## 6. 已知编译器陷阱（实现约束）

GCC 12（Debian bookworm）在 `co_await` 的完整表达式里，如果有**条件运算符产生的类类型临时量**（例如 `co_await f(cond ? std::stop_token{} : tok)`），会把这个临时量析构两次。ASan 实测结果是 stop_token 的引用计数被多减一次，进而 heap-use-after-free。约束：先把 awaiter 或参数落成具名局部变量，再 `co_await`；不要把 `co_await` 写在三元运算符的分支里。

## 7. 验收指标

- ctest：Release 和 ASan+UBSan+LSan 都是 10/10（新增 `io_reactor_test`、`process_async_test`，扩充 `config_test`）；可选 TSan（`-DGS_SANITIZE=thread`，aarch64 需要 `setarch -R` 关闭 ASLR）0 告警。
- 核心指标：1 线程池并发 8 个 `sleep 0.3`，reactor 小于 0.9s（实测约 0.30s），blocking 作为对照约 2.6s。
- 真容器 ASan 视频集成测试、`docker compose` 启动日志 `io_mode=reactor`、SIGTERM 优雅退出。
