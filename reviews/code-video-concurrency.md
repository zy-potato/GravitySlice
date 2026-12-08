# Adversarial Code Review — `video-worker` C++20 并发与无栈协程升级

- **Reviewer**: independent adversarial code-reviewer
- **Scope**: `server/video-worker/src/{thread_pool.{hpp,cpp},coro_task.hpp,semaphore_guard.hpp,worker.cpp,config.{hpp,cpp}}`, `server/video-worker/CMakeLists.txt`, `server/video-worker/tests/{config,thread_pool,coro_task,lane_isolation}_test.cpp`, `docker-compose{,.prod}.yml` (plus thread-safety/fork cross-check of `s3_client.cpp`, `process.cpp`, `mp4_privacy.cpp`, `main.cpp`)
- **Summary**: **2 HIGH (blocking)** · **4 MEDIUM** · **4 LOW** (Round 1) → **+1 HIGH** (Round 2) → **0 open** (Round 3)
- **Verdict**: **`APPROVE`** (updated after Round 3 verification)

---

## HIGH (Blocking)

### H1. `RedisResultDispatcher` 将 `XADD` 与 `XACK` 拆为两条独立命令，瞬时 Redis 故障会丢结果并误 `XACK`（永久卡死在 `processing`）
- **Location**: `server/video-worker/src/worker.cpp:227-280`, `391-395`, `560-573`, `750-759`
- **Issue**:
  - `handleJobCoro` 在 `failJob()`（L392）和成功出口（L561）调用 `dispatcher.enqueueResult(...)` 入队一条**仅含 `XADD`** 的 `Command`，并在结束回调 `onDone`（L755）另行调用 `dispatcher.enqueueAck(capturedMsgId)` 入队一条**仅含 `XACK`** 的 `Command`。
  - `RedisResultDispatcher::runLoop()`（L265-279）对单条 `Command` 仅重试 3 次（`3 × 200ms`）后**静默丢弃**。若 Redis 出现 ~1s 瞬断/主从切换，`ready`/`failed` 的 `XADD` 重试耗尽被丢弃；随后 Redis 恢复，队列下一条独立的 `XACK` 成功执行，将消息从 PEL 移除（且 `stagingKey` 已在 L560 删除）。结果：PostgreSQL 中该视频**永久停留在 `processing`** 且永无重试机会，直接违背「先落结果再 ACK」契约。
- **Exact Fix**:
  1. 将 `msgId` 传入 `handleJobCoro`（或令 `handleJobCoro` 返回 `std::optional<ResultPayload>` 终态载荷），在 `ready` / `failed` 终态统一调用已实现的 `dispatcher.enqueueResultAndAck(payload, msgId)`，将 `XADD` 与 `XACK` 绑定在同一 `Command` 中；仅在非法信封 / 空属性丢弃时使用单独 `enqueueAck`。
  2. 在 `RedisResultDispatcher::Command` 中增加 `bool resultSent = false;` 并在 `executeOne` 中改为非 `const` 引用：先执行 `XADD` 并置 `cmd.resultSent = true`，再执行 `XACK`——保证「`XADD` 失败绝不执行 `XACK`」，且「`XADD` 成功但 `XACK` 瞬时失败」时重试仅补发 `XACK` 而不重复写结果流。

### H2. `VideoWorker::run` 并发原语声明顺序与析构逆序相反导致异常栈展开 UAF；`tracker.tryRegister` 后分配失败导致停机永久死锁
- **Location**: `server/video-worker/src/worker.cpp:601-611`, `740-759`
- **Issue**:
  1. **逆序析构 UAF（L607-611）**：代码声明顺序为 `dispatcher` → `pool` → `inFlightSem` → `transcodeSem` → `tracker`，与 L601 注释「声明顺序严格对应析构逆序」**相反**。一旦 `VideoWorker::run` 发生异常栈展开（如 `hbThread` 构造抛 `std::system_error` 或任意未捕获异常），C++ 会先析构 `tracker`、`transcodeSem`、`inFlightSem`，最后才析构 `pool`（join 工作线程）——仍在运行的协程与 `onDone` 回调将直接访问已销毁的同步原语触发 UAF。
  2. **`ActiveJobTracker` 泄漏死锁（L740-759）**：`tracker.tryRegister(msgId)` 在 `std::make_shared` 与 `spawnTask`（分配 `handleJobCoro` / `makeSpawned` 协程帧）之前执行。若期间抛出 `std::bad_alloc`，外层 `catch (const std::exception&)`（L774）会吞掉异常继续循环，但 `msgId` 永久滞留在 `tracker.active_` 中，导致该任务永不再被 `XAUTOCLAIM` 接管，且停机时 `tracker.waitAllDone()`（L783）**永久挂死**直至 `SIGKILL`。
- **Exact Fix**:
  1. 将 `ThreadPool pool{...};` 移到 `dispatcher`、`inFlightSem`、`transcodeSem`、`tracker` **全部之后**声明，确保任何退出路径（正常或异常）均先 join 全部工作线程再销毁被引用原语。
  2. 在 `tracker.tryRegister(msgId)` 成功后使用 `try/catch`（或局部 RAII rollback guard）包裹 `make_shared` 与 `spawnTask(...)`，异常路径调用 `tracker.markDone(msgId)` 后重抛。

---

## MEDIUM

### M1. `ThreadPool::shutdown()` 非并发安全；`ThreadPool::post()` 取消退出存在 `notFullCv_` 丢失唤醒
- **Location**: `server/video-worker/src/thread_pool.cpp:18-28`, `40-54`
- **Issue**:
  1. `shutdown()` 在无锁状态下遍历 `workers_` 调用 `w.join()` 并 `workers_.clear()`，若两线程并发调用 `shutdown()` 将产生数据竞争。
  2. `post()` 中当队列满且有多个生产者阻塞在 `notFullCv_` 时，工作线程出队后调用 `notFullCv_.notify_one()`；若被唤醒的生产者恰好 `callerStop.stop_requested() == true` 直接返回 `false` 而不补发通知，其余等待中的生产者可能永久错失空位信号。
- **Exact Fix**:
  1. 为 `shutdown()` 增加专用 `std::mutex shutdownMu_`（或 `std::call_once`）串行化 join 与 `workers_.clear()`。
  2. 在 `post()` L23 返回 `false` 前，若 `!stopping_ && callerStop.stop_requested() && queue_.size() < maxQueueSize_`，先 `lock.unlock(); notFullCv_.notify_one();` 再返回 `false`。

### M2. `Task<T>` / `Task<void>` 对空/已移动句柄执行 `co_await` 直接空指针解引用（UB）
- **Location**: `server/video-worker/src/coro_task.hpp:102-128`, `175-201`
- **Issue**: `await_ready()` 返回 `!h || h.done()`。当 `Task` 为默认构造或已被 `std::move`（`!h`）时，`await_ready()` 返回 `true` 并直接进入 `await_resume()` 调用 `h.promise().takeResult()`，造成空指针解引用崩溃；另 `operator co_await() &` 允许对同一 `Task<T>` 重复 `co_await` 取出已被 move-from 的值。
- **Exact Fix**: 在 `await_resume()` 开头检查 `if (!h) throw std::logic_error("co_await on empty Task");`；建议移除 `operator co_await() &`（强制 `co_await std::move(task)`）或标记已消费。

### M3. 默认 `GS_VID_WORKERS=2, GS_VID_MAX_TRANSCODE=1` 下 2 个慢任务仍会队头阻塞快通道，且 `claimIdleMs` 未计入 `transcodeSem` 排队耗时
- **Location**: `server/video-worker/src/worker.cpp:464`, `595-596`, `651`
- **Issue**: `acquireSemaphoreInterruptible(transcodeSem, ...)` 同步阻塞所在 `ThreadPool` 工作线程。在默认 2 线程下，若连续到达 2 个 60 分钟软编任务，第 2 个任务会占满第 2 个 `inFlightSem` 与第 2 条工作线程并干等 `transcodeSem`，后续所有秒级 Fast Remux 任务仍被阻塞；同时若 `GS_VID_WORKERS > GS_VID_MAX_TRANSCODE`，排队等锁的慢任务总耗时可超过 `claimIdleMs = (timeoutSec + 1500) * 1000`，导致 `XAUTOCLAIM` 提前递增 PEL `times_delivered`（多副本部署时会跨实例重复抢占）。
- **Exact Fix**: 短期可在注释/配置文档明确「仅保障 1 慢 + (N-1) 快并发隔离」并按需调大 `GS_VID_WORKERS`；中期将 `transcodeSem` 升级为协程挂起式异步信号量（或分离快/慢配额），并在 `claimIdleMs` 中考虑转码队列因子或为活跃任务续期。

### M4. S3 传输不支持 `stop_token` 中断（停机可能超 `stop_grace_period: 15s`），且 `whenAll` 非取消异常分支遗漏清理 S3 孤儿对象
- **Location**: `server/video-worker/src/worker.cpp:400`, `536-550`; `server/video-worker/src/s3_client.cpp:70-196`; `docker-compose.yml:202`
- **Issue**:
  1. `worker.cpp:542-550` 的 `catch (...)` 仅在 `stopToken.stop_requested()` 时删除 `objectKey` / `posterKey`；若非取消场景下一侧上传成功而另一侧抛异常，已上传对象不会被清理，遗留 S3 孤儿文件。
  2. `S3Client::downloadToFile` / `uploadFromFile`（超时 600s）未接入 `std::stop_token`（`CURLOPT_XFERINFOFUNCTION`），收到 `SIGTERM` 后大视频传输无法即时中止，易超过 `stop_grace_period: 15s` 触发 `SIGKILL`。
- **Exact Fix**: 在 `worker.cpp:542` 的 `catch (...)` 中无条件执行 `(void)s3.deleteObject(objectKey); (void)s3.deleteObject(posterKey);`（`deleteObject` 已将 404 视为成功）；后续为 `S3Client` 传入 `std::stop_token` 并在 libcurl 进度回调中返回非零以毫秒级中止传输。

---

## LOW

### L1. `localAttempts` 在任务正常完成后从未清理
- **Location**: `server/video-worker/src/worker.cpp:639`, `713-759`
- **Issue**: 改为异步派发后，成功完成的 `msgId` 未从 `localAttempts` 删除，满 1024 条后整表 `clear()`，可能连带清掉在途重试计数（虽有 `pelCount` 兜底）。
- **Exact Fix**: 仅在主线程维护或通过 `ActiveJobTracker` 附带清理（注意勿在 `onDone` 工作线程直接无锁修改主线程 `localAttempts`）。

### L2. `acquireSemaphoreInterruptible` 获取成功后未二次检查 `stop_token`
- **Location**: `server/video-worker/src/semaphore_guard.hpp:53-58`
- **Issue**: 若在 `try_acquire_for(pollSlice)` 期间同时收到停机信号且信号量刚好就绪，会返回有效 permit，导致主循环多执行一次 1s `XREADGROUP` 或工作线程多 `fork` 一次即将被杀的 `ffmpeg`。
- **Exact Fix**: 在 `sem.try_acquire_for(pollSlice)` 返回 `true` 后增加 `if (stopToken.stop_requested()) { sem.release(); return {}; }`。

### L3. 多线程 `fork()` 场景下 `S3Client` 使用 `std::fopen(..., "wb"/"rb")` 未设置 `O_CLOEXEC`
- **Location**: `server/video-worker/src/s3_client.cpp:80`, `153`
- **Issue**: 现在多工作线程可并发执行 S3 文件 I/O 与 `process.cpp` 的 `fork()`/`execvp()`，未设 `O_CLOEXEC` 的 `FILE*` fd 会被并发启动的 `ffmpeg` 子进程继承，导致已 `unlink` 的大临时文件磁盘空间延迟至 `ffmpeg` 退出才释放。
- **Exact Fix**: Linux 下改为 `std::fopen(path.c_str(), "wbe")` / `"rbe"`（或 `::open(..., O_CLOEXEC)` + `::fdopen`）。

### L4. `docker-compose.yml` 注释过时 & 单测补齐建议
- **Location**: `docker-compose.yml:175`; `server/video-worker/tests/{thread_pool,coro_task}_test.cpp`
- **Issue**: `docker-compose.yml:175` 仍写「单并发锁 1」，与当前 `GS_VID_WORKERS=2` 并发池架构不符；建议在 `thread_pool_test.cpp` 补充「2 阻塞生产者中 1 个取消不导致另 1 个丢失唤醒」及「并发 `shutdown()`」回归用例。

---

## Verified Clean (No Issues Found)
- **Coroutine core mechanics**: `FinalTransferAwaiter` symmetric transfer (verified 20k chain), `WhenAllLatch` (`remaining=3`, `memory_order_acq_rel`, zero post-publish frame access), `SpawnedTask` self-destroy copies `onDone`/`result` before `h.destroy()`, `ScheduleOnAwaiter` does not touch `this` after accepted `post`.
- **Single-worker deadlock freedom**: `GS_VID_WORKERS=1` + `whenAll` safely yields worker thread; `transcodeSem` is never held across `co_await`; `pool` queue capacity `workerSlots * 16` prevents `whenAll` nested `post` self-deadlock.
- **Redis thread isolation**: Main consumer, `hbThread`, and `RedisResultDispatcher` each own dedicated `sw::redis::Redis` instances with zero cross-thread sharing.
- **Privacy & process redlines**: `mp4_privacy` O(1) `pread`/`pwrite` neutralization + re-scan runs on both fast-remux and full-transcode paths; `process.cpp` is async-signal-safe between `fork()` and `execvp()` with `setpgid`/`kill(-pid)`/`waitpid`; `S3Client` sets `CURLOPT_NOSIGNAL=1L` and `sigv4`/`log` use `gmtime_r`; zero PII/coordinates in logs.
- **Chinese design comments (`LEARNING.md §2`)**: Concise and high-signal across `thread_pool`, `coro_task`, `semaphore_guard`, `config`, and `worker.cpp` (only fix L601 order mismatch in H2 and stale compose comment in L4).

---

## Re-Review (Round 2)

- **Original Findings Status**: **H1, H2, M1–M4, L1–L4 ALL VERIFIED FIXED** (clean fixes across `worker.cpp`, `thread_pool.{hpp,cpp}`, `coro_task.hpp`, `semaphore_guard.hpp`, `s3_client.{hpp,cpp}`, `docker-compose.yml`, and regression tests).
- **Newly Introduced Findings**: **1 HIGH (blocking)** · **0 MEDIUM** · **0 LOW**
- **Updated Verdict**: **`REQUEST_CHANGES`** (1-line fix required)

### H3 (NEW — Blocking). `spawnTask(...)` 实参求值顺序未定义导致 GCC 下 `handleJobCoro` 收到被 move-from 的空 `msgId`（所有任务静默漏 `XACK`）
- **Location**: `server/video-worker/src/worker.cpp:787-796`
- **Issue**:
  ```cpp
  std::string capturedMsgId = msgId;
  Attrs movedAttrs = std::move(*attrsOpt);

  spawnTask(
      handleJobCoro(cfg_, s3, pool, transcodeSem, dispatcher, capturedMsgId, std::move(movedAttrs), stopToken),
      [&tracker, capturedMsgId = std::move(capturedMsgId),
       permitHolder = std::move(permitHolder)](bool completed) { ... });
  ```
  C++20 标准（`[expr.call]/8`）规定函数调用各实参之间为 **indeterminately sequenced**（不保证从左到右求值）。在 Linux 容器使用的 **GCC**（x86_64/ARM64 SysV ABI）上，编译器常按**从右到左**求值实参：若第 2 个实参 lambda 捕获先执行 `capturedMsgId = std::move(capturedMsgId)`，再求值第 1 个实参 `handleJobCoro(..., capturedMsgId, ...)`，则 `handleJobCoro` 拿到的 `msgId` 为**空字符串 `""`**！进而导致 `RedisResultDispatcher::executeOne` 中 `if (!cmd.ackMsgId.empty())` 恒为假，**全部已完成视频任务永久漏 `XACK`** 并滞留 PEL 反复重跑。
- **Exact Fix**:
  将 L791 传给 `handleJobCoro` 的实参由 `capturedMsgId` 改为未被 move 的 `msgId`（外层 `catch (...)` 同样只读 `msgId`）：
  ```cpp
  handleJobCoro(cfg_, s3, pool, transcodeSem, dispatcher, msgId, std::move(movedAttrs), stopToken),
  ```

---

## Re-Review (Round 3 — Final)

- **Verified**: `server/video-worker/src/worker.cpp:785-802` 已拆分为独立局部变量 `coroMsgId` 与 `callbackMsgId` 分别 `std::move` 传入 `handleJobCoro` 与完成回调，原 `msgId` 保持未被移动供 `catch (...)` 回滚 `tracker.markDone(msgId, false)` 使用，彻底消除实参求值顺序依赖。
- **Remaining Open Findings**: **0 HIGH** · **0 MEDIUM** · **0 LOW**
- **Final Verdict**: **`APPROVE`**


