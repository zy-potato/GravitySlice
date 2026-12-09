# VW-1 IoReactor 基准报告（2026-12-09）

- **环境**：Docker Desktop（macOS 主机，linux/arm64 容器），镜像 `gs-video-worker-check`（Release，GCC 12，Debian bookworm）。
- **工具**：`tests/io_bench.cpp`，用法 `io_bench <reactor|blocking> <threads> <jobs> [seconds]`。在 `threads` 个线程的 `ThreadPool` 上，用 `spawnTask` 并发起 `jobs` 个 `/bin/sleep seconds`。

## 1. 墙钟耗时（8 个子进程 × `sleep 0.3`，每组跑 3 次）

| 线程池 | blocking（同步 `runProcess`） | reactor（`co_await runProcessAsync`） | 加速比 |
| --- | --- | --- | --- |
| 1 线程 | 2633 / 2605 / 2619 ms | 303 / 303 / 303 ms | ≈ 8.6× |
| 2 线程 | 1291 / 1304 / 1313 ms | 311 / 308 / 303 ms | ≈ 4.2× |

- blocking 模式下，每个任务独占一个池线程，耗时 ≈ `jobs / threads × (0.3s + 轮询粒度)`。多出来的约 25ms 来自 EOF 之后 `sleep 20ms` 再 `waitpid` 的轮询粒度。
- reactor 模式下，挂起即释放线程，耗时 ≈ 单个子进程的耗时，与线程数无关。
- ASan Debug 下（`process_async_test`）同一指标：reactor 303ms，blocking 2619ms。

## 2. `strace -c -f` 系统调用对比（1 线程，4 个子进程 × `sleep 2`）

命令：`strace -f -c -e trace=poll,ppoll,clock_nanosleep,nanosleep,epoll_wait,epoll_pwait,epoll_ctl,wait4,futex /build/io_bench <mode> 1 4 2`（容器加 `--cap-add SYS_PTRACE`）

| 系统调用 | blocking | reactor | 说明 |
| --- | --- | --- | --- |
| `ppoll`（arm64 上 `poll()` 的实现） | **80** | 0 | blocking 每 100ms 醒一次查管道 |
| `wait4` | **86** | 8 | blocking 每轮都 `waitpid(WNOHANG)` |
| `epoll_pwait` | 0 | **4** | reactor 只在 pidfd/管道真正就绪时醒来 |
| `epoll_ctl` | 0 | 17 | 每次 co_await 一次 ADD + 胜者一次 DEL，另加构造时注册 eventfd |
| `clock_nanosleep` | 6 | 4 | 其中 4 次是子进程 `sleep` 本身 |
| `futex` | 10 | 20 | 线程池投递/唤醒 |
| **墙钟** | 8060 ms | 2010 ms | |

结论：空转唤醒已经消除。blocking 模式下每个子进程每秒大约有 10 次 poll 加 10 次 waitpid，而且全程占着一个线程。reactor 模式下每个子进程只醒 1 次（pidfd 就绪），线程在等待期间完全释放。

## 3. 复现命令

```bash
docker build --target build -t gs-video-worker-check server/video-worker
docker run --rm gs-video-worker-check sh -c 'for t in 1 2; do for m in blocking reactor; do /build/io_bench $m $t 8 0.3; done; done'
docker run --rm --cap-add SYS_PTRACE --security-opt seccomp=unconfined gs-video-worker-check sh -c \
  'apt-get update >/dev/null && apt-get install -y --no-install-recommends strace >/dev/null && \
   for m in blocking reactor; do strace -f -c -e trace=ppoll,epoll_pwait,epoll_ctl,wait4,clock_nanosleep,futex /build/io_bench $m 1 4 2; done'
```
