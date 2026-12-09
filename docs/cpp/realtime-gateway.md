# 项目一 · C++20 实时推送网关（`server/realtime-gateway`）知识点手册

> 维护约定：本文件按「知识点」组织。代码位置一律写**文件 + 函数名**，不写行号（加注释、改代码后行号会变）。
> 每个知识点分五段：**基础**（零基础先看懂概念）→ **本项目怎么做** → **为什么这样设计 / 备选方案** → **面试怎么问** → **动手验证与延伸阅读**。
> 书目缩写：《高性能》= 游双《Linux 高性能服务器编程》；《muduo》= 陈硕《Linux 多线程服务端编程：使用 muduo C++ 网络库》；《TLPI》= 《Linux/UNIX 系统编程手册》；《EMC++》= 《Effective Modern C++》。

---

## 0. 一页看懂：这个项目在做什么

**业务问题**：私信、通知、接头房间有新消息时，要在 1 秒内告诉在线的浏览器。浏览器不能每秒轮询（费电、打爆 API），所以需要一条**长连接**（WebSocket），由服务端主动推。

**为什么单独用 C++ 写**：主业务是 TypeScript（Node.js）。长连接网关的特点是「连接多、每条连接大部分时间空闲、偶尔推一条小消息」，追求的是**每连接内存小、扇出延迟低、和主业务进程隔离**（网关重启不影响 API）。实测 200 连接常驻内存约 2.5 MiB，容器上限只给了 64 MiB。

```mermaid
flowchart LR
  B[浏览器] -- ① POST /api/realtime/ticket --> API[TS 主服务]
  API -- ② SET 票据哈希 PX 30000 NX --> R[(Redis)]
  B -- ③ WebSocket 升级，子协议头带票据 --> GW[C++ 网关]
  GW -- ④ GETDEL 票据 + EXISTS 会话 --> R
  API -- ⑤ 事务提交后 PUBLISH 瘦事件 --> R
  R -- ⑥ SUBSCRIBE 推给订阅线程 --> GW
  GW -- ⑦ 按 userId 查连接表扇出 --> B
  B -- ⑧ 收到事件后 HTTP 拉取正文 --> API
```

**三个线程**（`gateway.hpp` 顶部注释是总纲）：

| 线程 | 跑什么 | 碰不碰连接 |
| --- | --- | --- |
| 事件循环线程（main） | uWebSockets / uSockets 的 epoll 循环：所有 socket 读写、升级、扇出、踢线、定时器 | 唯一可以碰连接表与 socket 的线程 |
| Redis 工作线程 ×2（`RedisWorker`） | 握手时 `GETDEL`/`EXISTS`、每 5 分钟批量复验会话 | 不碰，结果用 `Loop::defer` 投回 |
| 订阅线程（`EventSubscriber`） | `SUBSCRIBE` 阻塞读事件与踢线消息、解析校验 | 不碰，结果用 `Loop::defer` 投回 |

**一句话总结（面试开场白）**：单 Reactor 事件循环独占全部连接状态、做到连接表零锁；所有可能阻塞的 Redis I/O 挪到旁路线程，结果通过「加锁队列 + eventfd 唤醒」回投到循环线程；外加一次性票据鉴权、白名单重组下行帧、慢消费者熔断和优雅停机。

**文件阅读顺序**：`gateway.hpp`（线程模型总纲）→ `registry.hpp`（连接表）→ `protocol.hpp/.cpp`（握手与上行帧）→ `event.hpp/.cpp`（下行事件解析）→ `redis_bridge.hpp/.cpp`（旁路线程）→ `gateway.cpp`（主体，按 `Impl` 构造 → `installRoutes` → `completeUpgrade` → `fanout`/`kick` → `revalidateSessions` → `onTick`/`beginShutdown` → `run` 的顺序读）→ `main.cpp`（信号）→ `health_probe.cpp` → `CMakeLists.txt` / `Dockerfile`。

---

## 1. TCP 与 socket 基础（读懂一切网络代码的前提）

**基础**
- TCP 是**面向连接、可靠、字节流**协议。「字节流」意味着没有消息边界：对方 `send` 两次 100 字节，你可能一次 `recv` 到 200 字节，也可能分三次收到。所以应用层协议（HTTP、WebSocket）必须自己定义「一条消息从哪到哪」，这就是常说的**粘包/拆包**问题。
- 服务端 socket 的生命周期：`socket()` 创建 → `bind()` 绑定端口 → `listen()` 开始监听（内核维护半连接队列和全连接队列）→ `accept()` 取出一个已完成三次握手的连接，得到一个新的 fd → 对这个 fd `read/write`（`recv/send`）→ `close()`。
- 客户端：`socket()` → `connect()` → `send/recv` → `close()`。
- 每个 socket 在内核里有**发送缓冲区**和**接收缓冲区**。`send` 成功只代表数据拷进了内核发送缓冲区，不代表对方收到了。对方读得慢，发送缓冲区就会满。
- 三次握手、四次挥手、`TIME_WAIT`、`SO_REUSEADDR`、Nagle 算法与 `TCP_NODELAY` 都是面试高频，但本项目代码里不直接出现（被 uSockets 封装），需要从书上补。

**本项目怎么做**
- 业务代码不直接调 `socket/bind/listen/accept`，由 uSockets 完成（`Gateway::Impl::run` 里 `app_->listen(port, ...)`）。
- **唯一直接使用原生 socket 的地方是 `health_probe.cpp` 的 `runHealthProbe`**：容器健康检查用 `socket → connect(127.0.0.1:port) → send("GET /healthz ...") → recv → 判断 "200"`。这是你读懂原生 socket 流程的最佳入口（不到 100 行）。

**为什么这样设计**：运行镜像是 `debian:bookworm-slim`，不装 `curl`/`wget`。健康检查复用网关自身二进制（`gs-realtime --healthcheck`），少装一个工具就少一份攻击面和镜像体积。

**面试怎么问**
- 「TCP 粘包怎么处理？」——TCP 是字节流没有边界，应用层用「定长头 + 长度字段」或「分隔符」切分。WebSocket 帧头里就有 payload 长度字段，所以 uWS 能把字节流切回一帧帧消息。
- 「`send` 返回成功了，对方一定收到了吗？」——不一定，只是进了本机内核发送缓冲区。

**动手与延伸**
- `docker compose exec realtime sh -c 'cat /proc/net/tcp | head'` 或在宿主机 `lsof -iTCP:8788 -sTCP:ESTABLISHED` 看真实连接。
- 《高性能》第 3 章（TCP 协议详解）、第 5 章（Linux 网络编程基础 API）。

---

## 2. 非阻塞 I/O、I/O 多路复用与 epoll

**基础**
- **阻塞 I/O**：`recv` 时没数据，线程就睡在那里。一个线程只能守一条连接，1 万连接就要 1 万个线程（每个线程默认 8 MB 栈虚拟内存、上下文切换开销大）。
- **非阻塞 I/O**：fd 设置 `O_NONBLOCK` 后，没数据时 `recv` 立即返回 `-1` 且 `errno == EAGAIN`。但如果你写个循环不停地试，CPU 就空转了。
- **I/O 多路复用**：让内核帮你「同时盯着很多 fd，哪个能读/能写了告诉我」。演进：
  - `select`：fd 集合是位图，上限 1024，每次调用都要把整个集合从用户态拷到内核、返回后再全部遍历，O(n)。
  - `poll`：用数组代替位图，去掉 1024 上限，但仍是每次全量拷贝 + 全量遍历，O(n)。
  - `epoll`（Linux）：`epoll_create1` 创建一个内核对象；`epoll_ctl(ADD/MOD/DEL)` 把 fd 注册进去一次（内核用**红黑树**存兴趣列表）；fd 就绪时内核回调把它挂到**就绪链表**；`epoll_wait` 只返回就绪的那些，O(就绪数)。这就是 epoll 能撑 C10K（单机 1 万连接）的原因。
  - macOS 上对应的是 `kqueue`，uSockets 两者都支持。
- **LT（水平触发）vs ET（边缘触发）**：
  - LT：只要缓冲区里还有数据，每次 `epoll_wait` 都会报告。写法简单，不容易丢事件。
  - ET：只在「从无到有」那一刻报告一次。必须循环读到 `EAGAIN`，否则剩下的数据再也不会被通知。系统调用更少，但写错就会「卡住」。
  - `EPOLLONESHOT`：报告一次后自动停用，需要 `EPOLL_CTL_MOD` 重新启用。多线程下保证同一个 fd 同一时刻只被一个线程处理。（项目二的 IoReactor 用的就是 LT + ONESHOT，见 `video-worker.md` §7。）

**本项目怎么做**
- 网关的 epoll 循环在 uSockets 里（`us_loop_run` → `epoll_wait`）。按现有了解，uSockets 的 epoll 后端用的是 **LT**（不设 `EPOLLET`），只在有写积压时打开可写事件——**这一点请自己 grep uSockets 源码 `src/eventing/epoll_kqueue.c` 确认**（搜 `EPOLLET`、`epoll_ctl`、`eventfd`），面试时就能说「我读过对应源码」。业务代码看到的是「回调」：`upgrade`、`open`、`message`、`close`、定时器回调。这些回调**全都运行在同一个线程上**，由 epoll 事件驱动调用。
- `main.cpp` 的 `installSignalHandlers` 注释提到：`epoll_wait` 被信号打断时恒返回 `EINTR`（不受 `SA_RESTART` 影响），由 uSockets 主循环自己重试。

**为什么这样设计 / 备选方案**
- 不手写 epoll 而用 uWebSockets：网关的价值在业务正确性（鉴权、生命周期、背压、隐私），WebSocket 协议本身（握手、帧编解码、掩码、分片、Ping/Pong）用成熟库更安全。**代价**：面试官会问「epoll 部分是你写的吗？」——诚实回答「网关用库的 Reactor，我手写的 Reactor 在项目二（video-worker 的 IoReactor）」，并且能讲清 uSockets 内部循环（见 §3）。

**面试怎么问**
- 「select/poll/epoll 区别？epoll 为什么快？」——按上面三点答：注册一次 vs 每次拷贝；红黑树 + 就绪链表；只返回就绪 fd。
- 「LT 和 ET 怎么选？ET 下为什么必须非阻塞？」——ET 必须循环读到 EAGAIN，如果 fd 是阻塞的，最后一次读会把线程卡死。
- 「epoll 是同步 I/O 还是异步 I/O？」——同步。epoll 只通知「可以读了」，真正的 `read` 还是你自己调用、自己等数据拷贝完成。异步 I/O（Proactor，如 io_uring）是内核帮你读完再通知。

**动手与延伸**
- 按 `docs/cpp/learning-path.md` 阶段 4 的练习，写一个 100 行左右的 epoll echo 服务器，用 `nc` 连上去测试，再改成 ET 模式故意不读空，观察「卡住」现象。
- 《高性能》第 9 章（I/O 复用：select/poll/epoll、LT/ET、EPOLLONESHOT 都有完整示例代码）。

---

## 3. Reactor 模型与 uWebSockets / uSockets

**基础**
- **Reactor**：一个（或多个）线程跑「`epoll_wait` → 拿到就绪事件 → 分发给对应的回调处理 → 回到 `epoll_wait`」的循环。核心约束：**回调里绝不能阻塞**，否则所有连接都卡住。
- 常见变体：
  - 单 Reactor 单线程（Redis 6 之前、Node.js、本网关）；
  - 单 Reactor + 工作线程池（Reactor 只做 I/O，业务计算丢给线程池）；
  - 多 Reactor（主从 Reactor / one loop per thread，muduo、Netty、Nginx 多 worker 进程）：主 Reactor 只 `accept`，把连接分给多个子 Reactor，每个子 Reactor 一个线程。
- **Proactor**：内核完成 I/O 再通知（Windows IOCP、Linux io_uring）。

**本项目怎么做**
- 单 Reactor 单线程：`uWS::App` 绑定在主线程的 `uWS::Loop` 上（`Impl` 构造里 `loop_(uWS::Loop::get())`），`app_->run()` 阻塞运行事件循环直到没有活跃句柄。
- 「可能阻塞的事」不在循环线程做：Redis 往返交给 `RedisWorker`，订阅交给 `EventSubscriber`——本质上是「单 Reactor + 旁路线程」，回调保持非阻塞。
- 定时器：`run()` 里 `us_create_timer` 创建 250ms 周期定时器，用 `us_timer_ext` 在定时器的扩展内存里存 `Impl*`，回调里取出来调用 `onTick()`（C 风格回调没有捕获，只能这样带上下文）。定时器句柄用 `std::unique_ptr<us_timer_t, TimerCloser>` 管理，任何返回路径都会调 `us_timer_close`。

**为什么单线程够用 / 怎么扩展**
- 网关每条消息的处理极轻（查哈希表 + `send` 一个 <200 字节的预序列化帧），单核足以支撑数万连接；瓶颈通常是内存和网络带宽而不是 CPU。
- 扩展到多核有两条路：① 同一进程开多个线程，每个线程一个 `uWS::App` + `SO_REUSEPORT` 让内核把新连接分摊到多个监听 socket；② 直接多开实例（容器），前面加负载均衡。本项目的事件通过 Redis Pub/Sub 广播，**每个实例都会收到全部事件、只推给本机在线的用户**，所以天然支持多实例水平扩展。

**面试怎么问**
- 「你的网关是什么线程模型？为什么不用多线程共享连接表？」——单 Reactor 独占连接表，零锁；多线程共享就要给连接表加锁，扇出热路径上锁竞争、还要处理连接在别的线程被关闭的生命周期问题。
- 「单线程扛不住了怎么办？」——见上面两条路，并指出 Pub/Sub 广播天然支持多实例。
- 「Reactor 和 Proactor 区别？」——「通知可读」vs「通知读完」。

**动手与延伸**
- 读 uSockets 源码 `src/eventing/epoll_kqueue.c` 里的 `us_loop_run`（`epoll_wait` 循环）、`us_wakeup_loop`（跨线程唤醒），把「socket → epoll_wait → 回调 → WebSocket 帧」串成一条线。
- 《高性能》第 8 章（高性能服务器程序框架：Reactor / Proactor / 半同步半异步）；《muduo》第 6–8 章（one loop per thread，强烈推荐）。

---

## 4. WebSocket 协议：升级握手、子协议、帧、心跳与关闭码

**基础**
- WebSocket 从一次 HTTP 请求「升级」而来：客户端发 `GET /rt` 带 `Upgrade: websocket`、`Sec-WebSocket-Key`（随机值）、可选的 `Sec-WebSocket-Protocol`（子协议列表）和 `Sec-WebSocket-Extensions`；服务端回 `101 Switching Protocols`，带 `Sec-WebSocket-Accept = base64(SHA1(Key + 固定 GUID))`。之后这条 TCP 连接就改用 WebSocket 帧通信。
- 帧：一个小头（FIN 位、opcode：文本/二进制/关闭/Ping/Pong、掩码位、payload 长度）+ payload。客户端发给服务端的帧必须加掩码。
- **Ping/Pong**：协议层心跳。服务端发 Ping，浏览器自动回 Pong，用来发现「对方早已断网但 TCP 没感知」的僵尸连接。
- **关闭码**：1000 正常、1001 Going Away（服务器下线）、1008 违反策略；4000–4999 留给应用自定义。

**本项目怎么做**
- 路由 `/rt` 的配置在 `installRoutes` 的 `app_->ws<SocketData>(...)`：
  - `maxPayloadLength = 512`：上行帧超过 512 字节，uWS 直接断开；
  - `idleTimeout = 60` + `sendPingsAutomatically = true`：60 秒无流量判僵尸，空闲期自动发 Ping；
  - `maxBackpressure = 128KB` + `closeOnBackpressureLimit = false`：uWS 自己的丢帧阈值，配合我们 64KB 的主动熔断（见 §8）；
  - `compression = DISABLED`：帧很小，压缩得不偿失，还能规避压缩相关的内存放大与侧信道问题。
- **票据放在子协议头里**：`protocol::extractTicket` 要求 `Sec-WebSocket-Protocol` 里同时有 `gs.v1` 和恰好一个 `tk.<票据>`；`completeUpgrade` 升级时只回选中的 `gs.v1`，**绝不回显票据**。
- 关闭码表在 `protocol.hpp`：4001 会话失效、4008 慢消费者、4009 被挤下线（同一用户超过 5 个连接）；前端 `src/data/realtime.ts` 据此决定是否重连（4001 不重连、4009 等页面重新可见再连）。
- 上行帧只允许 `{"t":"ping"}`（`protocol::classifyUpstream`），其余一律 1008 关闭——网关不接受任何业务上行，攻击面最小。

**为什么这样设计**
- 票据不放 URL：URL 会进访问日志、浏览器历史和 `Referer`；子协议头不会。
- 浏览器的 WebSocket API 不能自定义请求头（不能带 `Authorization`），子协议是唯一能带凭证的标准位置。

**面试怎么问**
- 「WebSocket 握手过程？`Sec-WebSocket-Accept` 怎么算？」
- 「怎么做心跳？只靠 TCP keepalive 行不行？」——TCP keepalive 默认 2 小时才探测，且中间 NAT/代理可能早已丢弃连接；应用层 Ping/Pong 周期可控。
- 「WebSocket 鉴权怎么做？」——见 §6。

**动手与延伸**
- 浏览器 DevTools → Network → WS，看 `101` 响应头和帧列表。
- RFC 6455 第 1、4、5 节（握手与帧格式）。

---

## 5. 跨线程通信：`Loop::defer` + eventfd 唤醒

**基础**
- 事件循环线程大部分时间睡在 `epoll_wait` 里。别的线程想让它「执行一段代码」，需要两步：① 把任务放进一个**加锁的队列**；② **唤醒** `epoll_wait`。
- 唤醒常用 `eventfd`（Linux）：一个内核计数器 fd，往里 `write` 一个 8 字节整数，它就变成可读，`epoll_wait` 随即返回。也可以用 self-pipe（往管道写 1 字节）。

**本项目怎么做**
- `Gateway::Impl::deferToLoop` 调 `loop_->defer(fn)`：uWS 内部加锁把闭包追加到 defer 队列，然后 `us_wakeup_loop`（Linux 下就是写 eventfd，macOS 下是 kqueue 的 `EVFILT_USER`）。循环醒来后在**循环线程**里依次执行这些闭包。
- 订阅线程收到事件 → `handlers_.onEvent` → `deferToLoop([..] { fanout(ev); })`；Redis 工作线程校验完票据 → `deferToLoop([..] { completeUpgrade(...); })`。所有对连接表的读写因此都发生在循环线程。
- **有界**：`inflightDefers_`（原子计数）超过 `kMaxInflightDefers = 10000` 时直接丢事件并计数 `eventsDropped_`（见 §8）。

**为什么这样设计**
- 「线程封闭」（thread confinement）：数据只属于一个线程，其他线程只能「投递消息」而不能直接访问。比「共享数据 + 加锁」更不容易写错。Node.js、Redis、Nginx、muduo 的 `runInLoop` 都是这个思路。

**面试怎么问**
- 「Redis 订阅在另一个线程，怎么安全地把消息送到连接上？」——连接只属于循环线程；跨线程只投递闭包（加锁入队 + eventfd 唤醒），闭包在循环线程执行时再按 userId 查表发送；队列有界防止循环卡顿时内存膨胀。

**动手与延伸**
- 在自己的 epoll demo 里加一个 eventfd 和一个工作线程，工作线程每秒投递一个任务，验证主循环能被唤醒执行。
- 《muduo》第 8 章 `EventLoop::runInLoop` / `wakeup()`（几乎一模一样的设计）；`man 2 eventfd`。

---

## 6. 一次性票据鉴权：`GETDEL` 原子核销

**基础**
- 网关和主服务是两个进程。网关如果直接读浏览器的会话 Cookie，就要和主服务共享会话格式、Cookie 域，还会接触到长期凭证。
- 「一次性票据」：主服务先验证会话，再签发一个 30 秒有效、只能用一次的随机票据；浏览器拿票据去连网关。
- **TOCTOU**（检查时间与使用时间不一致）：如果先 `GET` 再 `DEL`，两个并发请求可能都在 `DEL` 之前 `GET` 成功，票据就被用了两次。

**本项目怎么做**
- TS 主服务：`SET gs:rt:ticket:<sha256(票据)> {u, s} PX 30000 NX`（只存哈希，不存明文）。
- 网关 `upgrade` 回调：把票据立刻哈希成键名（`sha256Hex`，明文只活在这一帧栈上），跨线程只带走哈希。
- Redis 工作线程 `verifyTicket`：
  1. `GETDEL key`：原子「读并删」，并发重放只有一个能读到；
  2. 解析 JSON，`u` 必须像 UUID、`s` 必须是 64 位十六进制（白名单校验）；
  3. `EXISTS gs:sess:<s>`：票据签发后到握手之间用户可能已退出登录，再确认一次会话还在；
  4. Redis 异常返回 `Unavailable`（→ 503，客户端退避重试），其他异常返回 `Invalid`（→ 401）。
- 自己实现了 SHA-256（`sha256.cpp`，有单测覆盖 NIST 测试向量），没有引入 OpenSSL。

**为什么这样设计**
- 网关永远不接触会话令牌；票据走子协议头不进日志；同一套票据机制天然适配原生 App 和小程序（它们同样能带子协议）。

**面试怎么问**
- 「怎么防止票据被重放？」——`GETDEL` 原子性（Redis 单线程执行命令）。对比：`GET`+`DEL` 两条命令有竞态；`WATCH/MULTI` 乐观锁要重试；Lua 脚本也行但 `GETDEL`（Redis 6.2+）更简单。
- 「为什么只存哈希？」——Redis 被读到也拿不到可用的票据明文。
- 「为什么自己写 SHA-256？」——只用来算键名，避免为一个哈希函数引入 OpenSSL 依赖与镜像体积；用标准测试向量验证正确性。（注意：做签名/加密这类安全关键场景仍应使用成熟库。）

**动手与延伸**
- `docker compose exec redis redis-cli MONITOR`，刷新页面观察 `GETDEL gs:rt:ticket:*` 和 `EXISTS gs:sess:*`。
- 《Redis 设计与实现》（黄健宏）单线程命令执行部分；Redis 文档 `GETDEL`。

---

## 7. 对象生命周期：`shared_ptr` / `weak_ptr` / 裸指针各司其职

**基础**
- `std::unique_ptr`：独占所有权，不能拷贝只能移动，析构时释放。
- `std::shared_ptr`：共享所有权，引用计数归零时释放。计数增减是原子操作（线程安全），但**指向的对象本身不是线程安全的**。
- `std::weak_ptr`：「观察」一个 `shared_ptr` 管理的对象但不增加计数；用 `lock()` 尝试拿到一个 `shared_ptr`，对象已销毁则拿到空。用于打破循环引用、以及「异步回调回来时对象可能已经没了」的场景。
- **裸指针**：不表达所有权。只要你能证明它在使用期间一定有效，就可以用。
- **use-after-free（UAF）**：对象释放后还通过指针访问它，是 C++ 最常见的崩溃和安全漏洞来源。

**本项目怎么做（这是网关最值得讲的部分）**
- `Connection`（`registry.hpp`）由 `shared_ptr` 管理，**两个强引用持有者**：连接表 `ConnectionRegistry::byUser_`，以及 uWS 每连接的 `SocketData::conn`。
- `Connection::socket` 是**非拥有裸指针**（uWS 管 socket 内存），在 `onClose` 里置空，之后绝不解引用；`closeConn` 用 `std::exchange(conn->socket, nullptr)` 先置空再 `end()`，因为 `end()` 会同步触发 `onClose`，置空保证同一连接绝不被 `end` 两次。
- 5 分钟会话复验（`revalidateSessions`）只拿 `weak_ptr` 快照：Redis 往返期间连接关掉了，`lock()` 失败就跳过——既不悬空，也不会因为异步任务持有强引用而让连接「续命」。
- `message` 回调先拷贝一份 `ConnPtr conn = ws->getUserData()->conn`：因为 `end()` 会同步析构 `SocketData`，拷贝保证本次回调内 `conn` 仍然存活。
- **握手的异步生命周期**（`PendingUpgrade`）：升级需要查 Redis，是异步的。`res`（`uWS::HttpResponse*`）是 uWS 拥有的裸指针，客户端中途断开时 uWS 调用 `onAborted`，此后 `res` 失效。
  - `onAborted` 回调里捕获 `weak_ptr<PendingUpgrade>`，置 `aborted = true`；
  - Redis 结果回来后 `completeUpgrade` 先判 `if (st->aborted || st->done) return;`，否则访问 `res` 就是 UAF；
  - 捕获 `weak_ptr` 而不是 `shared_ptr`：`res` 内部持有回调，回调再持有 `st`，`st` 又持有 `res`，会形成引用环导致泄漏。
- 成员声明顺序 = 析构顺序的逆序：`Impl` 把 `worker_`、`subscriber_` 放在最后声明，析构时最先 join 这些会调用 `deferToLoop` 的线程，再销毁 `app_` 等循环相关成员。`main.cpp` 用一个作用域收口 `Gateway`，之后才 `releaseEventLoop()`。

**为什么这样设计**
- 「谁拥有、谁观察、谁只是借用」写清楚，UAF 和泄漏就无处藏身。代码审查时跑过 300 次握手中途断开，`gs_rt_pending_upgrades` 归零、进程无崩溃（`reviews/code-v1.2-5.md`）；单测与镜像都可切到 ASan 构建复验。

**面试怎么问**
- 「HTTP 升级是异步的，客户端中途断开怎么办？」——`onAborted` + `weak_ptr` + `aborted` 标志三件套，讲清为什么捕获 `weak_ptr`。
- 「`shared_ptr` 是线程安全的吗？」——引用计数是，对象不是；同一个 `shared_ptr` 实例被多线程同时读写也不安全。
- 「什么时候用 `weak_ptr`？」——打破循环引用；异步回调里观察可能已销毁的对象。
- 「`make_shared` 和 `shared_ptr<T>(new T)` 区别？」——前者一次分配（对象 + 控制块），更快，但 `weak_ptr` 存活时整块内存无法释放。

**动手与延伸**
- 把 `onAborted` 里的 `weak_ptr` 改成 `shared_ptr`，用 ASan/LSan 跑握手中断测试，观察泄漏报告（只在本地实验分支做，别提交）。
- 《EMC++》条款 18–22（智能指针）；《muduo》第 1 章（线程安全的对象生命周期管理，`shared_ptr`/`weak_ptr` 观察者模式，和本项目几乎同一个问题）。

---

## 8. 背压（Backpressure）：三道闸防内存失控

**基础**
- 生产者比消费者快时，中间缓冲区会无限增长，最终 OOM。**背压**就是让「慢」的信号向上游传递：要么让生产者等，要么丢弃，要么断开慢的消费者。
- 不同场景选择不同：任务队列一般「让生产者等」（阻塞）；实时推送一般「丢弃 + 兜底」（因为过时的通知没价值）。

**本项目怎么做（三道闸）**
1. **握手闸**：`upgrade` 回调里 `registry_.size() + pending_.size() >= maxConns` 或 `pending_.size() >= kMaxPendingUpgrades (1024)` 直接 503；`RedisWorker::post` 队列满（4096）返回 false → 503。Redis 变慢时握手不会无限堆积。
2. **跨线程闸**：`inflightDefers_` 超过 10000 丢事件（`eventsDropped_` 计数，`/metrics` 可见）。丢了怎么办？前端有 60 秒轮询安全网兜底，事件只是「提示你去拉」，丢一个最多延迟 60 秒。
3. **慢消费者闸**：`fanout` 每次 `send` 后看 `ws->getBufferedAmount()`，超过 64KB（`kSlowConsumerBytes`）就从表中摘掉并以 4008 关闭。为什么是 64KB 而 uWS 自己的阈值是 128KB？要留出空间让「关闭帧」还能写进缓冲区。
   - 「用户态缓冲」：内核发送缓冲区满了以后，uWS 把剩余数据堆在用户态缓冲里，放任不管，一个弱网客户端就能吃掉大量内存。
   - 完整链条（面试最有说服力的讲法）：慢客户端不读 → 它的内核接收缓冲（`SO_RCVBUF`）填满 → TCP 通告**零窗口** → 服务端内核发送缓冲（`SO_SNDBUF`）也填满 → `write` 返回 `EAGAIN` → 数据开始堆在 uWS 用户态缓冲 → `getBufferedAmount()` 超过 64KB → 4008 断开。`tests/rt-load.mjs` 用 raw TCP + `socket.pause()` 复现了这条链。
   - LT 模式下 `EPOLLOUT` 的正确用法（uSockets 也是这样做的，见 §2）：不能常驻注册可写事件，否则发送缓冲一直可写会导致忙轮询；只在有积压数据时注册，写完再取消。

**为什么这样设计**
- 瘦事件 + 兜底轮询的架构让「丢」变得安全，这是整个系统层面的设计（§10），不是网关单独能决定的。

**面试怎么问**
- 「慢客户端拖垮服务端怎么办？」——看发送缓冲积压，超阈值主动断开；客户端退避重连后 resync 全量拉取。
- 「消息队列满了你选择阻塞还是丢弃？」——看业务语义：可丢 + 有兜底就丢，不可丢就背压到上游（项目二的 Redis Stream 就是不可丢的例子）。

**动手与延伸**
- `reports/perf-v1.2-7-rt.md` ③：灌 10000 帧触发 4008。
- 跑慢消费者场景时用 `ss -tnp` 观察 `Send-Q`/`Recv-Q` 积压，用 `tcpdump` 抓到 `win 0`（零窗口）报文。
- `curl -s localhost:8788/metrics` 看 `gs_rt_events_dropped_total`。

---

## 9. 并发原语：`std::jthread`、`stop_token`、`condition_variable_any`

**基础**
- `std::thread` 析构时如果还 joinable 会直接 `std::terminate`（程序崩溃），忘写 `join()` 是经典 bug。
- C++20 `std::jthread`：析构时自动 `request_stop()` + `join()`；线程函数第一个参数可以接收 `std::stop_token`，用于协作式取消。
- `std::condition_variable`：配合 `std::mutex` 实现「等某个条件成立」。必须用带谓词的 `wait(lock, pred)` 防止虚假唤醒和丢失唤醒。
- `std::condition_variable_any::wait(lock, stop_token, pred)`：等待时也能被 `request_stop()` 唤醒，取消时返回 false。

**本项目怎么做**
- `RedisWorker`：固定 2 个 `jthread` + `std::deque<Job>` + `mutex` + `condition_variable_any`。`run(st)` 里 `cv_.wait(lock, st, [this]{ return !queue_.empty(); })` 返回 false 即退出——注意按标准它返回的是谓词值，所以请求停止后只要队列非空仍返回 true，工作线程会**先把剩余任务跑完再退出**（Redis 挂掉时停机可能变慢，已记入改进清单）；`post` 是**非阻塞**的，队列满直接返回 false（交给调用方降级 503），因为调用方是事件循环线程，不能等。
- `threads_` 声明在最后：析构时先 join 线程，再销毁它们引用的队列和连接池。
- `interruptibleSleep`：用一个局部 `condition_variable_any` 做「可被取消的 sleep」，停机时不用等满退避时长。
- `requestStop()` 只发信号不等待（可在事件循环线程调用，不阻塞 Reactor），`stop()` 再 join（在 `Impl` 析构里调用）。

**面试怎么问**
- 「手写一个线程池」——这是 C++ 后端面试最高频的手撕题之一。本项目的 `RedisWorker` 是最简版本，项目二的 `ThreadPool` 是完整版本（有界队列、阻塞背压、`submit` 返回 future、并发停机），对照着练。
- 「虚假唤醒是什么？怎么防？」——`wait` 可能在没有 notify 的情况下返回，所以必须在循环里检查条件（带谓词的 `wait` 就是这个循环）。
- 「`notify_one` 和 `notify_all` 怎么选？」

**动手与延伸**
- 《C++ Concurrency in Action》第 2、4 章；《EMC++》条款 37（`std::thread` 必须 join 或 detach）。

---

## 10. Redis Pub/Sub 与「瘦事件」架构

**基础**
- Redis Pub/Sub：`PUBLISH channel msg` 把消息推给当前所有 `SUBSCRIBE` 了这个频道的客户端。**即发即忘**：没有持久化，订阅者不在线就收不到，也没有确认机制。
- 对比 Redis Stream（项目二）：消息持久化、消费组、ACK、重投。
- 订阅连接是「专用」的：一旦 `SUBSCRIBE`，这条连接只能收消息，不能执行普通命令。

**本项目怎么做**
- `EventSubscriber::run`：每轮新建一条专用连接 → `sub.subscribe({evt, kick})` → 循环 `sub.consume()`；`socket_timeout = 1s` 让 `consume()` 定期抛 `TimeoutError` 返回，借机检查 `stop_token`；连接异常时指数退避重连（200ms → 10s 封顶）。
- `parseEvent`（`event.cpp`）：载荷 ≤4KB、版本号 `v == 1`、`type` 在白名单 `dm/notify/meet/signal` 内、`to` 是 1–64 个 UUID（去重），`ref` 只取 `convId/roomId/signalId` 且必须像 UUID。**下行帧手工重新拼装**，而不是把上游 JSON 原样转发；`to` 只用于路由，永不下发。
- TS 主服务在**事务提交后**才发布（`onCommit` 钩子），避免客户端在 COMMIT 前拉到旧数据。

**为什么这样设计**
- **瘦事件**：事件只带 ID，不带正文。正文、可见性、拉黑过滤全由主服务在 HTTP 拉取时按当前权限决定。网关和 Redis 频道里零正文、零权限逻辑重复。代价是多一次 HTTP 往返（实测端到端仍 < 1 秒）。
- **白名单重组**：即使主服务某处误把昵称或正文塞进载荷，也不会被推给客户端（纵深防御）。
- 选 Pub/Sub 不选 Stream：通知类事件「在线即达、离线由轮询补齐」，不需要持久化与 ACK；Pub/Sub 更轻。

**面试怎么问**
- 「Pub/Sub 和 Stream / Kafka 怎么选？」——是否需要持久化、ACK、重放、消费组负载均衡。
- 「网关多实例部署时，A 实例上的用户怎么收到 B 实例发布的消息？」——所有实例都订阅同一频道，各自只推本机在线连接。
- 「Redis 挂了怎么办？」——订阅线程退避重连；握手返回 503 客户端退避；前端轮询兜底；会话复验在 Redis 故障时「失败放行」，不批量误踢。

**动手与延伸**
- `docker compose exec redis redis-cli SUBSCRIBE gs:rt:evt`，然后在页面上发一条私信观察。
- 《Redis 设计与实现》发布与订阅章节。

---

## 11. 会话复验与踢线竞态：墓碑表

**基础**
- 「检查」和「生效」之间如果有时间窗口，另一个事件可能在窗口里改变了状态（又是 TOCTOU）。

**本项目怎么做**
- **踢线**：主服务在退出登录、改密、封禁时 `PUBLISH gs:rt:kick {u?, s?}`。`kick()`：有 `s` 只踢该会话的连接（`takeSession`），只有 `u` 踢该用户全部连接（`takeUser`），关闭码 4001。
- **竞态**：工作线程 `EXISTS` 刚通过 → 用户在此刻退出、踢线消息先到循环线程（此时连接还没入表，踢了个空）→ `completeUpgrade` 后到，把一个已失效会话的连接放进表里。
- **墓碑表**：`kick()` 同时把被踢的 `sessionHash` / `userId` 记进 `revokedSessions_` / `revokedUsers_`，保留 60 秒（覆盖 30 秒票据 TTL + 往返余量）；`completeUpgrade` 里 `isUpgradeRevoked` 检查命中就 401。
  - 用户级墓碑带 `seq`（踢线时的 `upgradeSeq_`），只拦截 `startSeq <= seq` 的升级——即「踢线之前就已开始」的升级，**不会误伤用户重新登录后发起的新连接**。
  - 墓碑表有上限 4096，`onTick` 定期清理过期项，防止被刷爆内存。
- **5 分钟批量复验**：`revalidateSessions` 去重收集所有在线会话哈希，在工作线程用 **pipeline** 每批 256 个 `EXISTS`，N 个会话只需 ⌈N/256⌉ 次网络往返；结果回循环线程后关闭已失效的连接。Redis 故障时跳过（失败放行）。`revalidating_` 标志保证同一时刻只有一轮复验。

**面试怎么问**
- 「讲一个你处理过的并发竞态」——这个墓碑表是很好的例子：先画时序图说明窗口，再讲为什么需要 `seq` 防误伤。
- 「Redis pipeline 和事务（MULTI）有什么区别？」——pipeline 只是把多条命令打包减少往返，不保证原子性；MULTI/EXEC 保证连续执行不被插入。

---

## 12. 信号与优雅停机

**基础**
- `SIGTERM`：`docker stop` 发给容器 1 号进程的信号，表示「请退出」；10 秒后不退就 `SIGKILL` 强杀。
- **信号处理函数**可以在任意时刻打断任意线程，里面只能调 **async-signal-safe** 函数（`write`、对 lock-free 原子量赋值等），不能 `malloc`、`printf`、加锁。
- `SIGPIPE`：往已关闭的 socket 写数据时内核发这个信号，默认行为是杀死进程。服务端程序几乎都要忽略它。
- `SA_RESTART`：被信号打断的慢系统调用自动重启（但 `epoll_wait` 例外，总是返回 `EINTR`）。

**本项目怎么做**
- `main.cpp`：`sigaction(SIGTERM/SIGINT)` 的处理函数只调 `Gateway::requestStopFromSignal()`，即对 `std::atomic<bool>` 赋值（`static_assert(is_always_lock_free)` 保证 lock-free）；`SIGPIPE` 设为 `SIG_IGN`。
- 循环线程的 250ms 定时器 `onTick` 轮询这个标志，发现后 `deferToLoop(beginShutdown)`（不在定时器自己的回调里关闭定时器）。
- `beginShutdown` 五步：① 通知订阅线程和工作线程停止（不 join，避免卡住循环）；② 关闭监听 socket 和定时器（它们是保活句柄）；③ 等待中的握手全部 503；④ 所有在线连接以 1001 关闭（客户端据此退避重连到新实例）；⑤ `app_->close()`。没有活跃句柄后 `app_->run()` 自然返回，`Gateway` 析构时 join 线程，最后 `releaseEventLoop()`（让 LeakSanitizer 看到干净的堆）。
- 实测：199 个连接全部收到 1001，总耗时 1.39 秒（`reports/perf-v1.2-7-rt.md` ④）。

**为什么这样设计 / 对比项目二**
- 网关用「原子标志 + 定时器轮询」，最多延迟 250ms；项目二用 self-pipe 把信号变成 fd 事件，零延迟。网关已有定时器，轮询成本为零，所以选了更简单的做法。面试时可以主动对比两种方案。

**面试怎么问**
- 「信号处理函数里能做什么？为什么不能直接在里面关连接？」
- 「优雅停机要做哪些事？顺序为什么这样？」——先停止接新流量，再处理在途，再释放资源；线程先 join 再销毁它引用的对象。

**动手与延伸**
- `docker compose stop realtime && docker compose logs --tail 5 realtime` 观察 `shutdown begin` → `stopped gracefully`。
- 《高性能》第 10 章（信号，含「统一事件源」= self-pipe）；《TLPI》第 20–22 章。

---

## 13. 现代 C++ 细节（面试抠细节时用）

| 知识点 | 本项目位置 | 要点 |
| --- | --- | --- |
| Pimpl（指向实现的指针） | `gateway.hpp` 的 `class Impl; std::unique_ptr<Impl> impl_;` | 编译防火墙：uWS 头文件只在 `gateway.cpp` 一个翻译单元里出现；同时绕开 uWS v20.81.0 `HttpCache.h` 非 inline 函数在多 TU 包含时的 ODR 重复符号。注意析构函数要在 `.cpp` 里定义（`= default` 也要写在 `.cpp`），否则 `unique_ptr` 析构时 `Impl` 是不完整类型 |
| ODR（单一定义规则） | 同上 | 非 inline 函数在头文件里定义、被多个 `.cpp` 包含 → 链接时重复符号 |
| 透明哈希 | `registry.hpp` 的 `TransparentStringHash` + `std::equal_to<>` | C++20 起 `unordered_map<std::string, ...>` 可以直接用 `string_view` 查找，不必为查表临时构造 `std::string`（扇出热路径零分配） |
| `std::string_view` | `protocol.cpp`、`event.cpp` 全部入参 | 零拷贝解析请求头和帧；注意它不拥有内存，`extractTicket` 返回的 view 指向入参，跨线程前必须拷贝/哈希 |
| 小向量 | `ConnList = std::vector<ConnPtr>` | 每用户最多 5 个连接，连续内存线性扫描比 `list`/`set` 更快（cache 友好） |
| 返回快照 | `ConnectionRegistry::forUser` 返回拷贝 | 扇出时 `send` 可能触发 4008 摘表，迭代快照避免迭代器失效 |
| `std::exchange` | `closeConn` | 「取出旧值并设新值」一步完成，表达「先置空再使用」 |
| `std::erase_if` | `pruneRevocations` | C++20 统一容器擦除，替代 erase-remove 惯用法 |
| 指定初始化器 | `.compression = ..., .upgrade = ...` | C++20 聚合体按字段名初始化，配置项一目了然 |
| `[[nodiscard]]` | `registry.hpp` 多个返回值 | 忘了处理返回值（比如被挤出的连接）编译器会警告 |
| RAII + 自定义 deleter | `std::unique_ptr<us_timer_t, TimerCloser>` | 管理 C 库句柄，任何返回路径都释放 |
| `std::optional` | `extractTicket`、`parseEvent` | 用类型表达「可能没有」，比返回空串/魔法值清晰 |

---

## 14. 构建、测试与工程化

| 项目 | 做法 | 面试可讲的点 |
| --- | --- | --- |
| 依赖锁定 | `deps.lock` 记录每个依赖的 tag/commit + SHA256，CMake `FetchContent` 用 `URL_HASH` 校验 | 比 `GIT_TAG` 更严格：tag 被强推也会校验失败；供应链安全 |
| 多阶段 Docker | `build-base` → `build`（Release + ctest）→ `asan`（Debug + ASan/UBSan）→ `runtime`（`bookworm-slim`，非 root `USER 10001`，`HEALTHCHECK` 用自身二进制） | 运行镜像不含编译器，体积小、攻击面小 |
| Sanitizer | `-DGS_SANITIZE=address` 开 ASan + UBSan（Linux 带 LSan） | 能讲清 ASan 原理（影子内存 + 红区）和它抓到的 bug 类型 |
| 单测 | `tests/` 下 `registry_test`、`protocol_test`、`event_test`、`sha256_test`，自写 `CHECK` 宏，`ctest` 运行 | `registry.hpp` 用模板参数 `Socket` 让单测用假 socket 覆盖增删挤出逻辑——「为可测性设计」 |
| 集成/E2E | `tests/api/realtime.api.test.ts`、`tests/e2e/realtime-api.spec.ts`（真浏览器）、`pnpm test:rt` 负载报告 | 推送到达延迟 24–743ms，P99 扇出 0.18ms |
| 可观测性 | `/metrics`（Prometheus 文本格式，只有聚合计数）、日志零 ID/零令牌 | 隐私合规：日志只记关闭码和连接数 |

**关键数字（本机 Docker `pnpm test:rt` 两次实测，分别记录在 `reports/test-v1.2-7.md` 与 `reports/perf-v1.2-7-rt.md`）**

| 指标 | 第一次（test-v1.2-7.md） | 第二次（perf-v1.2-7-rt.md） |
| --- | --- | --- |
| 200 个真实票据并发建连 | 200/200，约 355ms | 200/200，354.82ms |
| 200 连接在线时网关内存（上限 64 MiB） | 7.715 MiB | 2.523 MiB |
| 500 次推送全链路（HTTP → WS）P95 | 3.59–6.67ms | 3.59ms（P99 4.49ms） |
| 纯扇出 P95 | 0.15ms | 0.09ms（P99 0.18ms） |
| 封禁踢线 4001 端到端 | 11.41ms | 6.25ms |
| SIGTERM | 199/199 收 1001，27.75ms 排空 | 199/199 收 1001，扇出跨度 12.18ms（含客户端统计总耗时 1.39s） |

- 两次结果有出入（容器内存口径、机器负载不同）。**写进简历前重跑一次 `pnpm test:rt`，只引用同一次运行的数字**，并写明硬件条件。
- **短板**：并发规模只测到 200 连接，见 `docs/cpp/README.md` §2 的补强建议（万级连接压测）。

---

## 15. 自测清单（能脱稿讲清每一条才算吃透）

1. 画出三个线程，说清每个线程跑什么、为什么连接表不加锁。
2. 从浏览器点「登录」到收到第一条推送，完整走一遍 ①–⑧。
3. 讲清 `Loop::defer` 的两步（加锁入队 + eventfd 唤醒），并能手写一个最小版本。
4. 握手中途断开：为什么 `res` 会悬空？`onAborted` 为什么捕获 `weak_ptr`？
5. `Connection` 有几个强引用持有者？`socket` 裸指针什么时候置空？`closeConn` 为什么先 `exchange`？
6. 三道背压闸各自防什么？为什么慢消费者阈值是 64KB 不是 128KB？
7. 墓碑表堵的是哪个时间窗口？`seq` 防的是什么误伤？
8. 为什么 `GETDEL` 能防重放？换成 `GET` + `DEL` 会怎样？
9. 停机五步的顺序和理由；信号处理函数里为什么只写原子量。
10. 单线程扛不住时怎么扩展？多实例下事件怎么送达？
11. select / poll / epoll 的区别；LT / ET 的区别；Reactor / Proactor 的区别。
12. 为什么用 Pimpl？不完整类型 + `unique_ptr` 析构的坑是什么？
