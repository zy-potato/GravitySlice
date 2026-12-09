# 简历草稿（v0，2026-12-10）· 两个 C++ 项目

> **现在写还是吃透再写？** 现在就写 v0，吃透后再定稿。
> - 现在写的好处：简历上的每一个词都是面试官会追问的点，v0 就是你的**学习清单**——每条后面都标了要吃透的手册章节。
> - 定稿的三个前提：① 每一条都能脱稿展开讲 5 分钟并扛住 3 轮追问；② 数字重跑一遍、只引用同一次运行的结果并注明环境；③ 完成 `docs/cpp/README.md` §2 的 P0 补强（尤其网关万级连接压测，完成后替换项目一第 5 条的数字）。
> - 措辞原则：只写做过、测过、能讲的；库做的事不说成自己手写（见文末「措辞避坑」）。

---

## 方案 B（推荐用于 C++ 服务端 / 后端岗位）：拆成两个项目条目

### 项目一

**GravitySlice 实时推送网关**　C++ 服务端开发 / Linux 网络编程　　　　2026.11 – 2026.12

面向同城社交 App 的 WebSocket 长连接推送服务，独立于 TypeScript 主服务部署，负责私信、通知、接头房间的实时触达与会话踢线。
技术栈：C++20 · uWebSockets（epoll Reactor）· Redis Pub/Sub · redis-plus-plus · CMake · Docker · ASan/UBSan

- **线程模型**：基于 **epoll 单 Reactor** 事件循环独占连接表（零锁）；Redis 阻塞调用下沉到**有界工作线程池**与独立订阅线程，结果经 **eventfd 唤醒的 defer 队列**回投循环线程，形成半同步/半异步模型。
- **鉴权与防重放**：设计 **30 秒一次性票据**，经 WebSocket 子协议头传递、服务端只存 SHA-256 哈希，**Redis `GETDEL` 原子核销**消除重放与 TOCTOU；用**踢线墓碑表 + 升级序号**堵住「会话校验通过后、连接入表前被踢线」的竞态窗口。
- **生命周期管理**：以 `shared_ptr`/`weak_ptr` 区分连接的拥有者与观察者，`onAborted` 捕获 `weak_ptr` 解决异步握手中客户端断开导致的 **use-after-free** 与引用环泄漏，300 次握手中途断开零崩溃。
- **背压与稳定性**：三级背压——握手限流返回 503、跨线程队列满时丢弃事件由客户端轮询兜底、用户态发送积压超过 64KB 主动断开**慢消费者**；下行帧按白名单字段重组，网关零正文零权限逻辑；SIGTERM 优雅停机，全部连接以 1001 关闭后退出。
- **实测**：本机 Docker 200 条并发连接网关内存 < 8 MiB、推送扇出 P95 < 0.2ms、封禁踢线端到端 < 12ms。〔待补万级连接压测后替换〕

> 吃透对照：`realtime-gateway.md` §3 §5（线程模型）、§6 §11（票据与墓碑表）、§7（生命周期）、§8 §12（背压与停机）、§14（数字）。

### 项目二

**GravitySlice 异步视频安全处理引擎**　C++ 后端开发 / Linux 系统编程与并发　　　　2026.11 – 2026.12

把用户上传的任意格式视频统一转为 H.264 MP4 并清除位置隐私的后台服务，从 Redis Stream 消费任务、调度 FFmpeg 子进程、上传对象存储。
技术栈：C++20 协程 · 线程池 · epoll / eventfd / pidfd · Redis Stream · fork/execvp · FFmpeg · libcurl（S3 SigV4）· Docker · ASan/TSan

- **协程与线程池**：手写 **C++20 无栈协程 `Task`**（对称转移防栈溢出、`whenAll` 原子栅栏、非阻塞 `spawnTask`）与**有界线程池**（双条件变量背压、`jthread`/`stop_token` 停机），把「下载 → 探测 → 转码 → 隐私清洗 → 并发上传」写成同步风格流水线；双 `counting_semaphore` 隔离快慢任务，长视频软编时短视频不排队。
- **epoll I/O Reactor**：手写 **epoll + eventfd + pidfd Reactor** 与协程 I/O awaiter——LT + `EPOLLONESHOT`、有序 deadline 集合驱动超时、四路唤醒**原子 CAS 只恢复一次**；等待子进程时协程挂起、释放线程。单线程池并发 8 个子进程耗时 **2.62s → 0.30s**，空转系统调用 `ppoll` **80 → 0**。
- **进程隔离**：`fork + execvp` 参数化调用 FFmpeg 杜绝 shell 注入；子进程独立进程组并复位信号处置，超时 SIGTERM → SIGKILL 整组清理并 `waitpid` 回收、零僵尸；**self-pipe** 把 SIGTERM 转为 fd 事件实现优雅停机。
- **可靠消费**：Redis Stream 消费组 + `XAUTOCLAIM` 接管崩溃 Worker 遗留任务；基于 `XPENDING` 持久化投递计数隔离**毒丸任务**（3 次上限）；结果 `XADD` 与任务 `XACK` 绑定为同一命令，保证至少一次投递且不重复写结果。
- **隐私与内存**：基于 `pread/pwrite` 流式解析 **ISO-BMFF**，以 O(1) 内存审计 GB 级 MP4，原地把 GPS 等元数据盒中和为等长 `free` 盒；ASan/UBSan/LSan/TSan 全绿，竞态单测 1 万次。

> 吃透对照：`video-worker.md` §4 §5 §6（线程池、协程、信号量）、§7（Reactor）、§1 §2（进程与信号）、§8（Stream）、§9 §13（MP4 与 Sanitizer）。

---

## 方案 A（用于 AI 全栈 / Agent 岗位简历，篇幅紧张时）：合成一个条目

**GravitySlice · C++20 实时推送与媒体安全处理子系统**　C++ / Linux / Redis　　　　2026.11 – 2026.12

同城社交 App（TS 主服务 + PostgreSQL + Redis）中两个性能与安全敏感节点，从主服务下沉为独立 C++20 服务。

- **长连接网关**：epoll 单 Reactor（uWebSockets）+ Redis 线程池的半同步/半异步模型，连接表零锁、eventfd 唤醒跨线程回投；一次性票据 `GETDEL` 原子核销；`weak_ptr` 解决异步握手 UAF；64KB 慢消费者熔断。
- **视频引擎**：手写 C++20 无栈协程与有界线程池编排转码流水线；手写 epoll + pidfd Reactor 让子进程等待真正挂起（单线程并发 8 子进程 2.62s → 0.30s）；`fork/execvp` 防注入、进程组整组清理零僵尸。
- **可靠性**：Redis Stream 消费组 + `XAUTOCLAIM` + 毒丸隔离；结果与 ACK 原子绑定；ASan/TSan 全绿。

---

## 措辞避坑

| 不要写 | 改成 / 原因 |
| --- | --- |
| 「手写高性能 epoll 网络库」（指网关） | 网关的 epoll、accept、WebSocket 帧在 uWebSockets/uSockets 库里。写「基于 epoll Reactor（uWebSockets）设计线程模型」；手写 Reactor 的证据在项目二 |
| 「支持百万并发」「高并发」 | 只写实测数字和环境（本机 Docker / 2C2G、N 条连接、P95） |
| 「协程实现全异步 I/O」 | 目前只有**子进程等待**经 epoll 真正异步；S3 传输和信号量等待仍占池线程（已知不足，可作为「下一步优化」讲） |
| 「转码提速 50–300 倍」 | 没有正式测过，不写；要写先补测（`README.md` §2 P1） |
| 回避 AI 协作 | 被问到时坦诚：用 AI 协作开发，但设计决策、对抗审查、测试与 Sanitizer 验证由自己主导，每一行核心代码都逐行研读过——前提是这句话属实 |

## 待你决定

- 简历上是否附代码链接：仓库 `GravitySlice` 若公开，先确认历史提交里没有密钥和个人信息；也可以把两个 C++ 子目录单独整理成公开仓库。
- 项目名称：上面用了「GravitySlice 实时推送网关」「GravitySlice 异步视频安全处理引擎」，你可以换成中文产品名「引力切片」。
