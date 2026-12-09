# 代码审查 · VW-1 video-worker epoll IoReactor + C++20 协程 I/O awaiter

- 审查人：code-reviewer（独立，只读）｜日期：2026-12-09｜风险档：高（并发）
- 范围：`git diff -- server/video-worker docker-compose.yml docker-compose.prod.yml`，以及未跟踪新文件 `src/io_reactor.{hpp,cpp}`、`tests/io_reactor_test.cpp`、`tests/process_async_test.cpp`、`tests/io_bench.cpp`；上下文读了 `coro_task.hpp`（spawnTask/Task 析构）、`thread_pool.{hpp,cpp}`（post/tryPost/shutdown）、`main.cpp`（request_stop 在哪个线程调用）。
- 方法：逐条推演四条恢复路径（loop 就绪/超时、stop_callback→cancelArmed、loop 停机清扫、arm 同步失败）与 abandon/析构、loopExited_、批次过期 token 的交错；对照同步 `runProcess` 旧版（HEAD）逐行核对语义。没有重跑 ctest（负责人已在 Release/ASan/TSan 下跑绿）。

## 结论：APPROVE（可合并）

没有阻塞问题。状态机的唯一胜者语义成立：所有改成 Done 的转换都是 CAS（abandon 例外，它在 `stopCb_.reset()` 之后、持 `mu_` 时执行，不会和其他路径并发）。`op.id` 只在 `mu_` 内读写，`cancelArmed` 靠 `id==0` 识别「arm 注册失败已回滚」，恢复权归 await_suspend 所在线程。批次里的过期事件靠单调递增的 id 查表丢弃，不会按地址误认同一帧。`~IoWaitAwaiter` 先在不持锁的情况下析构 stop_callback，再 abandon，堵住了回调和帧销毁之间的 UAF 与死锁。同步版 `runProcess` 抽出 `spawnChild`/`drainPipeNonBlocking` 后，与 HEAD 逐行等价。

## 阻塞问题（高）

无。

## 遗留小项（中 / 低，记入 STATUS.md）

1. **【中】竞态压测没有覆盖「CancelEarly / arm 进行中被取消」窗口。** `tests/io_reactor_test.cpp:249-270` 的 `go` 总是在 `waitOp()` 返回（协程已挂起、arm 已完成）之后才置位，所以 canceller 只会和 Armed 态竞争。`io_reactor.cpp:24-25`（Idle→CancelEarly）、`:153-156`（arm CAS 失败）、`:169-173`（arm 期间 epoll_ctl 失败、回调已把 Armed 抢成 Done）三条分支零覆盖。用例 5 的「预先取消」走的是 `await_ready` 提前返回，`stopCb_.emplace` 同步执行回调的分支（不变量 5①）也没有测到。
   改法：在用例 7 增加一组轮次，在调用 `waitOp` 之前或同时置位 `go`（canceller 自旋 0~若干微秒后 `request_stop`），让取消落在 `await_ready` 到 `arm` 加锁之间；再加一个确定性用例，用坏 fd 加一个 stop_source，在另一线程循环 request_stop，断言结果只会是 Error 或 Cancelled，且恰好恢复一次。

2. **【低】协程挂起期间被提前 destroy 只在「无人赢得恢复权」时安全。** `io_reactor.cpp:217-225` 的 `abandon()` 只摘除 `pendingResumes_`。如果 loop 已经 CAS 成 Done、把 PendingResume 移进了局部 `batch`（`:311-312`，锁外在 `:336` dispatch），或者已经投递进线程池，这时 destroy 会让后续 `h.resume()` 落在已销毁的帧上。生产代码里没有这条路径：Task 由父帧持有，SpawnedTask 在 final 阶段自毁，用例 10 也没有并发就绪。
   改法：在 `io_reactor.hpp:74` 的类注释里写清契约「只允许在 op 仍为 Armed 且无并发就绪/超时/取消时 destroy 挂起中的协程」，或在 abandon 中对 `state==kDone && id==0` 的情况加 debug 断言。

3. **【低】epoll_wait 运行期出错后 Reactor 永久停机，没有日志也没有降级。** `io_reactor.cpp:314-316` 在 `n<0 && errno!=EINTR` 时把 `stopping_` 置为 true。之后每次 `runProcessAsync` 都走 `process.cpp:390-395`，以 `cancelled=true` 返回，`handleJobCoro` 每次都 `co_return false`，任务不 ACK 也不 fail，PEL 会反复重投。这个触发条件实际只有 EBADF/EFAULT/EINVAL 这类编程错误，几乎碰不到。
   改法：`worker.cpp:366-375` 的 `runChild` 在 `reactor->stopping() && !stopToken.stop_requested()` 时降级为同步 `runProcess`，并打一次不含敏感信息的告警（例如 `log::error("io reactor stopped unexpectedly, fallback io_mode=blocking")`）。

4. **【低】回收后 `signalChildGroup` 的单 pid 回退存在 PID 复用风险（既有问题，协程版照搬）。** 位置在 `process.cpp:229`（同步版）和 `:342`（协程版）。子进程已经被 waitpid 回收、管道仍开着时，会执行 `kill(-pid)`。如果占住管道写端的孙进程已经 setsid 离开原进程组，原进程组就空了，`kill(-pid)` 返回 ESRCH，随后回退到 `kill(pid, SIGKILL)`，而这个 pid 可能已被无关进程复用。ffmpeg/ffprobe 不会 setsid，所以风险很低。
   改法：回收之后只发 `kill(-pid, SIGKILL)`，不做单 pid 回退。可以新增 `signalGroupOnly()`，两版同时改，保持一致。

5. **【低】异常展开和外部 request_stop 并发时存在窄窗口。** `io_reactor.cpp:204-214`：stop_callback 已经在 loop 清扫之前赢得 Armed→Done，但拿到 `mu_` 时 `loopExited_` 已为 true，于是在 request_stop 线程（`main.cpp` 的守护 jthread）上 inline dispatch。如果此时 `run()` 正因异常展开（`worker.cpp:678-683` ReactorStopper 之后）析构 pool、tracker，这条 inline 恢复可能碰到已销毁的对象。正常停机路径先 `tracker.waitAllDone()`（`worker.cpp:865`），不会出现。
   改法：先在 ReactorStopper 注释里记录这个前提；后续可以让 `stop()` 在 join 之后等待在途 cancelArmed 计数归零（原子计数加 wait）。

6. **【低】`dispatch` 的就地恢复是通用原语，「只执行清理」依赖调用方约定。** `io_reactor.cpp:241-246` 的注释只对 `runProcessAsync` 成立。如果线程池先于 Reactor 停机（违反 `worker.cpp` 的顺序，但用例 9 构造了这种情况），且该任务的 stop_token 已经 requested，`process.cpp:390` 的条件不成立，协程会在 Reactor 线程上多跑一轮 SIGTERM 加重新登记，下一轮才进入清理。这样不会死循环，但会在 Reactor 线程上多跑一段非清理代码。
   改法：在 `io_reactor.hpp` 的 `waitReadable` 注释里写明「收到 Cancelled 且 `reactor.stopping()` 或线程池已停机时，调用方只能走清理分支」。

7. **【低】`io_reactor_test.cpp:170` 的超时上界 300ms** 在 TSan 或高负载 CI 下可能偶发失败，建议放宽到 500ms，或只在非 sanitizer 构建里断言上界。

## 十条不变量逐条结论

1. Reactor 结构：通过。epoll_create1(CLOEXEC) + eventfd(NONBLOCK|CLOEXEC) 常驻 LT，单 jthread；`std::set<(deadline,id)>` 加上 ceil 取整的 `computeTimeoutMs`；新登记的最近 deadline 会写 eventfd 叫醒循环；没有固定周期轮询，降级路径的 100ms 是契约允许的。
2. 触发模式：通过。`kWaitEvents = EPOLLIN|EPOLLRDHUP|EPOLLHUP|EPOLLERR|EPOLLONESHOT`；每次 co_await 只 ADD 一次，胜者立即 DEL；`io_reactor.cpp:159-161` 注释写明了为什么不用 ET。
3. 只唤醒一次：通过。四条路径都对同一个原子做 CAS，abandon 在回调析构之后持锁执行；没有发现双重 resume 或帧泄漏。测试覆盖缺口见遗留项 1。
4. 恢复线程：通过。先 tryPost，失败时 `post(…, reactorStopToken)` 背压，被拒则以 Cancelled 就地恢复，有注释；通用性约定见遗留项 6。
5. stop_token：通过。① `await_ready` 提前检查，加上 emplace 时同步回调落到 CancelEarly、arm CAS 失败后不挂起；② `~IoWaitAwaiter` 先 `stopCb_.reset()` 再 abandon，全程不持锁；回调内 `cancelArmed` 在锁外 wake/dispatch。①的测试缺口见遗留项 1。
6. 注册生命周期：通过。`detachLocked` 一律先于调用方 close；arm 失败时回滚已 ADD 的 fd；协程帧内 `waiter` 声明在 `readFd/pidFd` 之后，所以先析构（先 DEL 再 close）；提前 destroy 时由 abandon 注销。
7. 子进程退出：通过。pidfd_open 返回任何错误都降级为「管道 + 100ms 探测」；64KB 截断、timedOut/cancelled/exitCode/termSignal、SIGTERM→2s→整组 SIGKILL、最终必定 waitpid、孙进程占住管道时读完即清理，全部与同步版一致；fork/exec 红线抽到 `spawnChild`，同步版与 HEAD 等价；Error 分支做有界 poll 100ms 后继续；Cancelled 判定不会死循环（第二轮必然已 sentTerm）。PID 复用见遗留项 4（既有问题）。
8. 停机顺序：通过。显式顺序为 waitAllDone → reactor.stop → pool.shutdown → dispatcher → 心跳；声明顺序 reactor < pool < ReactorStopper，异常展开时先停 Reactor 并投回仍存活的 pool，Reactor 在 pool 之后析构；注释写明了顺序理由。窄窗口见遗留项 5。
9. 线程安全：通过。ops_/deadlines_/pendingResumes_/nextId_/loopExited_/op.id 都由 `mu_` 保护，epoll_ctl ADD/DEL 与登记表在同一把锁内；没有新增第三方依赖；关键处有中文说明原因的注释。
10. 零敏感日志：通过。新增日志只有 `io_mode`/workers/max_transcode 和「reactor init failed」告警，不含 argv、路径、媒体 ID 或 staging key。

## 测试清单核对

- io_reactor_test：池线程恢复（≠Reactor 线程）✓、超时精度 ✓、更早 deadline 叫醒 ✓、stop_token 立即唤醒 ✓、≥10,000 次竞态 ✓（缺 CancelEarly 窗口，见遗留项 1）、停机时挂起者全部 Cancelled 且帧已销毁 ✓、线程池先停时就地恢复 ✓、提前 destroy 后 fd 已注销且可重新登记 ✓。
- process_async_test：pidfd 和降级两种模式都跑 ✓；正常输出 ✓、>64KB 截断 ✓、非零退出码与 127 ✓、termSignal ✓、超时整组清理含孙进程并断言 ECHILD ✓、SIGTERM 被忽略时 2s 后 SIGKILL ✓、孙进程占住管道 ✓、stop_token 取消与预先取消 ✓、Reactor 停机时有在跑子进程 ✓、1 线程池并发 8 个 sleep 0.3 的 reactor<0.9s 与 blocking≥2s 对照 ✓。
- config_test：默认值、合法值、非法值、大小写，以及 `loadConfigFromEnv` 读取 ✓。
