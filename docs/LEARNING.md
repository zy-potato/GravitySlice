# LEARNING.md — 秋招技术学习与源码研读契约（双工具通用）

> 制定日期：2026-11-26（用户确认）。
> 适用范围：从 `V1.2-1` 起，**Claude Code 与 Antigravity 任一方担任负责人（Active Lead）或后端工程师时必须遵守**。
>
> **2026-12-10 整理**：本文件现在只承担两件事——①双工具通用的学习契约（§1–§4）；②全部研读卡归档（§5）。
> **C++ 方向的学习、审核结论、知识点、学习路线与简历，统一看 [`docs/cpp/`](cpp/README.md)**（总入口 `docs/cpp/README.md`，项目手册 `realtime-gateway.md` / `video-worker.md`，路线 `learning-path.md`，简历 `resume.md`）。
> 两者冲突时 C++ 内容以 `docs/cpp/` 为准。§5 研读卡中的行号对应写卡时的提交，2026-12-10 两个 C++ 项目补充了大量注释后行号已偏移，以函数名为准。

---

## §1 投递方向与三层精力分配

本项目的工程实践同时服务于以下 4 个秋招核心投递方向：**AI 产品全栈开发、AI Agent 开发、C++ 服务器开发、C++ 后端开发**。为最大化投入产出比，源码阅读与能力沉淀严格按三层划分：

| 层级 | 代码范围 | 对应岗位 | 掌握要求 |
| --- | --- | --- | --- |
| **L1 · 只吃设计与 AI 工程化（不逐行啃源码）** | 前端 `src/app/**`、`src/components/**`、常规 TS CRUD | AI 产品全栈、AI Agent 开发 | 作为 **AI 协同 / Vibe Coding 全栈作品** 讲解：重点讲产品闭环、隐私红线（200m/100m 吸附与零坐标泄露）、`DATA.md` 契约先行、首包瘦身与虚拟滚动、广场两阶段推荐演进；突出**多智能体角色隔离 + 自动化门禁（2259 单测 / 700+ E2E）+ 跨模型对抗审查**如何防止 AI 写代码漂移。 |
| **L2 · 精读核心 SQL / Lua / Redis 脚本与取舍** | `server/migrations/*.sql`、事务与查询语句、Redis 封装与 Lua 限流脚本 | 4 个岗位通吃 | 逐行读懂每张表的索引与约束、并发防超员事务、键集游标分页、`pg_bigm` / `pgvector`、Redis Session / 滑动窗口限流 / PubSub / Stream 队列代码，能讲清“为什么不选备选方案”。 |
| **L3 · 逐行研读源码 + 独立项目化包装** | `V1.2-5` C++20 实时长连接网关、`V1.2-6` C++20 异步视频安全转码 Worker | C++ 服务器开发、C++ 后端开发 | **核心竞争力模块，必须逐行读透并能扛住三面拷打。** 两个服务独立目录、独立 `CMakeLists.txt` 与多阶段 `Dockerfile`，只通过 Redis 与 S3/HTTP 协作，简历可单独拆出为**「同城社交系统高性能实时推送与媒体安全处理子系统（C++20）」**。审核结论、知识点手册、学习路线与简历草稿见 [`docs/cpp/`](cpp/README.md)。 |

---

## §2 Agent 固定协作约定（`V1.2-1` 起生效）

1. **秋招核心技术栈中文注释契约（双工具通用，2026-11-27 起强制生效）**：
   - 凡涉及以下秋招核心技术栈的代码，**Claude Code 与 Antigravity 在编写或修改时必须在关键位置附上简洁、高信噪比的中文注释**：
     - **PostgreSQL / PostGIS**：SQL 迁移中的表约束、部分/空间/GIN 索引选型、事务隔离与 `FOR UPDATE` 行锁/全局锁序、键集游标分页、`LATERAL` 与查询计划取舍；
     - **Redis & Lua**：键命名与数据结构、TTL 策略、原子 Lua 脚本每步意图与防竞态原因、滑窗限流 / 不透明 Session / PubSub / Stream 选型权衡；
     - **C++20 与 Linux 网络/系统编程**：RAII 与智能指针生命周期、`std::string_view` / `std::span` 零拷贝、`epoll` / 非阻塞 I/O、进程 `fork` / `execvp` / `waitpid`、并发与内存背压控制。
   - **注释规范**：重点写清**「为什么这样设计 / 防止什么并发竞态、性能退化或隐私红线」**，便于秋招源码精读与面试复盘；不写冗余的逐行翻译型废话。
2. **C++20 实现质量要求（`V1.2-5` / `V1.2-6`）**：
   - 必须体现扎实、地道的现代 C++20 工程规范，绝不写裸指针泄漏或玩具级拼接代码：
     - RAII + 带自定义 deleter 的 `std::unique_ptr` 管理句柄/连接/子进程资源；
     - `std::shared_ptr` / `std::weak_ptr` 管理在线会话生命周期，防止悬空与循环引用；
     - `std::string_view` / `std::span` 零拷贝解析协议与缓冲区，移动语义减少堆分配；
     - `std::jthread` / `std::stop_token` 处理 `SIGINT`/`SIGTERM` 优雅停机；
     - 关键位置按第 1 条契约用简洁中文注释标明底层机制（如 `epoll` 事件驱动、非阻塞 I/O、进程 `fork`/`execvp` 防注入、`waitpid` 防僵尸进程）；
     - 接通 **AddressSanitizer / LeakSanitizer** 验证零内存泄漏，并在 `V1.2-7` 留下真实压测数据（RSS 内存、并发数、P95/P99 延迟）。
3. **收尾必附「本轮秋招研读卡」**：
   - 从 `V1.2-1` 起，每当完成一个涉及 **PostgreSQL/PostGIS、Redis、C++20 或 Linux 网络/系统编程** 的小里程碑，负责人在收尾汇报（`CLAUDE.md` 负责人职责第 5 条）末尾**固定追加一份「本轮秋招研读卡」**，并同步归档至本文档 `§5`，必须包含 4 项：
     1. **必读源码路径**：精确到最核心的 1–3 个文件与行号范围（跳过样板代码）；
     2. **核心原理与设计取舍**：结合引力切片真实业务解释数据结构/索引/协议选型与为什么不用备选方案；
     3. **动手验证命令**：1–3 条可在容器或终端直接执行的观察命令（如 `EXPLAIN ANALYZE`、`redis-cli`、`ss`/`lsof`、ASan、压测命令）；
     4. **2–3 道高频秋招面试追问 + 高分回答框架**。

---

## §3 V1.2 各小里程碑知识图谱（含 Linux 网络与系统编程）

| 里程碑 | 核心技术栈 | 秋招高频考点与 Linux 底层对应 |
| --- | --- | --- |
| **`V1.2-1` 后端基座与账号会话** | PostgreSQL 16、Redis、Docker Compose | Docker Namespace/Cgroups 隔离与多容器内网通信；PG 连接池与纯 SQL 迁移；Redis 不透明 Session vs JWT（多端踢下线/封禁秒级失效）；HMAC-SHA256 + pepper 防手机号穷举；`argon2id` 内存参数与 2C2G 防 OOM 权衡；Redis 失败限流。 |
| **`V1.2-2` 信号、回应与接头房间** | PostGIS、PG ACID 事务、Redis | PostGIS **GiST（R-Tree 变体）空间索引**与 `ST_DWithin`（`EXPLAIN ANALYZE`）；`FOR UPDATE` 行锁与部分唯一索引 `UNIQUE (user_id, slice) WHERE status='active'`；两代防超员方案演进对比（无事务占位表 + `raise_id` vs PG 事务）；**Redis ZSet + Lua 原子脚本实现滑动窗口限流**（防三角定位）。 |
| **`V1.2-3` 广场内容与图片存储** | PG 键集分页、S3 协议、Sharp | 深分页优化（键集游标分页 `Keyset Pagination` vs `OFFSET`）；S3 预签名直传架构（减轻应用服务器带宽/内存）；图片重解码去 EXIF/GPS 安全防线。 |
| **`V1.2-4` / `V1.2-4b` 搜索与推荐** | PG `pg_bigm`、Redis 缓存与去重 | 中文搜索选型权衡（`pg_bigm` 2-gram GIN 索引 vs Meilisearch/ES 内存成本）；HMAC 签名游标防伪造；Redis Set/TTL 曝光去重、多路召回与冷启动探索策略。 |
| **`V1.2-5` 实时长连接网关（C++20 + Linux 网络核心）** | C++20、`uWebSockets`、`redis-plus-plus` | **Linux 网络编程核心全覆盖**：`socket` / `bind` / `listen` / `accept`、非阻塞 I/O（`O_NONBLOCK` / `EAGAIN`）、I/O 多路复用演进（`select` / `poll` / **`epoll`** 红黑树 + 就绪链表、LT 水平触发 vs ET 边缘触发）、**同步 I/O vs 异步 I/O**、**Reactor 模型 vs Proactor 模型**、TCP 粘包/拆包与 WebSocket 握手/帧解析、心跳保活与僵尸连接清理、Redis Pub/Sub 跨实例扇出、C++20 `unique_ptr`/`shared_ptr`/`weak_ptr`/`string_view`/`jthread`。 |
| **`V1.2-6` 异步视频 Worker（C++20 + Linux 系统编程）** | C++20、Redis Stream、`ffmpeg` | **Linux 系统编程核心**：`fork` + `execvp` 参数化调用防 Shell 注入、`waitpid` 回收防僵尸进程、管道与超时 `SIGKILL` 清理；**Redis Stream（可持久化/ACK/重试）vs Pub/Sub（在线广播即发即忘）**选型对比；单并发背压与 Docker Cgroups CPU/内存硬限流；MP4 容器原子与 GPS 元数据剥离；ASan/LSan 内存安全验证。 |
| **`VW-1` epoll Reactor + 协程 awaiter（C++20 + Linux 系统编程，2026-12-09 插队支线）** | C++20 协程、`epoll`、`eventfd`、`pidfd_open` | **手写 Reactor**：`epoll_create1` + `eventfd` 跨线程唤醒 + deadline 有序集合驱动 `epoll_wait` 超时（零固定周期轮询）；**LT + `EPOLLONESHOT` vs ET**；同一挂起点的「就绪/超时/取消/停机」四路原子 CAS 只唤醒一次；`EPOLL_CTL_DEL` 必须先于 `close`（epoll 跟踪 open file description）；`pidfd` vs `SIGCHLD`/`signalfd`；协程恢复到线程池而不是 Reactor 线程；`std::stop_callback` 同步回调与析构阻塞陷阱；Reactor（epoll、uWS）vs Proactor（io_uring）；`strace -c` 量化空转唤醒。 |
| **`V1.2-7` 管理后台与性能基准** | 全链路观测与压测 | Linux 网络与进程观测工具（`ss -tnp`、`lsof`、`vmstat`、RSS 内存）；P50/P95/P99 延迟指标与瓶颈定位；异构混合架构（TS 主业务 + C++20 性能节点）完整总结。 |

---

## §4 如何在实践中真正学透（四步闭环学习法）

不要只靠“看文字”，每个小里程碑收尾花 **20–30 分钟** 走一遍以下 4 步，知识才能真正变成自己的：

1. **Step 1 · 带问题定向读源码（10 分钟）**：先回忆本轮要解决什么业务问题（比如“为什么多人抢最后 1 个羽毛球名额不会超员”），再只打开研读卡指出的 1–3 个核心文件（SQL / Lua / C++），对照注释看懂关键链路，不看周边样板代码。
2. **Step 2 · 在容器里亲手看“活现象”（10 分钟）**：跑研读卡给的观察命令——例如进 PG 容器跑 `EXPLAIN (ANALYZE, BUFFERS)` 看 `GiST` 索引有没有命中、用 `redis-cli MONITOR` 看滑动窗口 Lua 执行、用 `ss -tnp` 看 C++ 网关上真实的 `ESTABLISHED` TCP 连接、刻意拔掉连接或并发压一把看报错与日志。
3. **Step 3 · 对 C++ / Linux 核心机制做一次微型手写对照（仅 `V1.2-5` / `-6`）**：库封装得越爽（比如 `uWebSockets`），底层细节越容易黑盒化。学 `V1.2-5` 时，顺手在 `/tmp` 写一个 80 行原生 `epoll` echo/广播最小 demo 跑通，再对照看 `uWebSockets` 源码，就能把 `socket` → `epoll_wait` → Reactor 回调 → WebSocket 帧彻底串成一条线；再用 `std::unique_ptr` / `weak_ptr` 配合 ASan 跑一遍生命周期验证。
   - C++ 方向的手写练习清单、两周项目路线与《Linux 高性能服务器编程》章节对照，已细化到 [`docs/cpp/README.md`](cpp/README.md) §4 与 [`docs/cpp/learning-path.md`](cpp/learning-path.md)。
4. **Step 4 · 费曼输出 + 模拟面试拷打（5–10 分钟）**：合上源码，按「业务痛点 → 我的方案 → 为什么不选备选 → 边界/压测指标」口述一遍，直接让当前对话里的 Agent 扮演大厂面试官追问 3 轮并现场纠偏；纠偏完的要点就是你的简历话术。

---

## §5 各里程碑研读卡归档区

> `V1.2-1` 起每轮完成后由负责人按 §2 格式追加记录于此。
> C++ 研读卡（V1.2-5、V1.2-6、视频长视频升级、video-worker 并发与协程、VW-1）与知识点手册的对应关系见 [`docs/cpp/README.md`](cpp/README.md) §7；新增 C++ 研读卡时同步更新那张索引表。

### V1.2-1 · 后端基座与账号会话（2026-11-27）

1. **必读源码路径（精确到核心片段）**：
   - [server/migrations/0001_init.sql](file:///Users/zy/Personal/引力切片GravitySlice/server/migrations/0001_init.sql#L3-L58)：`users`（`slice_id` 唯一+正则约束与 `BEFORE UPDATE` 不可改触发器 `trg_users_slice_id_immutable`、冷静期部分索引 `idx_users_deletion_scheduled`）与 `user_auth_identities`（`UNIQUE(provider, identifier_hash)` + `UNIQUE(user_id, provider)`）。
   - [server/src/redis/client.ts](file:///Users/zy/Personal/引力切片GravitySlice/server/src/redis/client.ts#L3-L120)：`ISSUE_OTP_LUA`（冷却 + 小时 ZSet + 写 OTP Hash）、`VERIFY_CONSUME_OTP_LUA`（原子过期/5 次锁定/校验/一次性删除）与 `SLIDING_WINDOW_LUA`（ZSet 滑窗计数与双层锁）。
   - [server/src/security/crypto.ts](file:///Users/zy/Personal/引力切片GravitySlice/server/src/security/crypto.ts#L5-L48)、[server/src/security/password.ts](file:///Users/zy/Personal/引力切片GravitySlice/server/src/security/password.ts#L6-L45)、[server/src/security/session.ts](file:///Users/zy/Personal/引力切片GravitySlice/server/src/security/session.ts#L31-L206)：HMAC-SHA256 + pepper 盲索引、AES-256-GCM 投递密文、Argon2id（`19456 KiB / t=2 / p=1`）+ 历史 PBKDF2 自动重哈希升级、Redis 不透明 Session + `gs_session` / `X-GS-CSRF-Token` / `Bearer` 双通道。
2. **核心原理与设计取舍**：
   - **Redis 不透明 Session vs JWT**：采用 32 字节随机不透明 Token（Redis 仅存 SHA-256 哈希与 `gs:user_sess:<userId>` 集合），换取「修改密码踢出其他设备」「7 天注销期满秒级吊销全端会话」能力；同一鉴权中间件优先解析 `Authorization: Bearer` 预留给 `V2.0` 原生 App/小程序，Browser 端走 `HttpOnly; SameSite=Lax` Cookie + `X-GS-Requested-With` + Origin 白名单 + `X-GS-CSRF-Token` 常量时间比对防 CSRF。
   - **盲索引（HMAC-SHA256 + pepper）+ AES-256-GCM 投递密文 vs 裸 SHA-256 / 明文列**：中国大陆 11 位手机号空间仅 ~10¹⁰，裸 SHA-256 可在数小时内穷举反查；加服务端 `GS_AUTH_PEPPER` 后即使整库拖库也无法离线撞库，同时用 `GS_ENC_KEY` AES-256-GCM 单独加密 `identifier_enc` 供发验证码解密投递，做到「唯一判重可索引 + 投递可用 + 永不存明文」。
   - **Argon2id `19456/2/1` 与 `2C2G` 防 OOM**：遵循 OWASP 最低推荐基线（19 MiB 内存硬开销对抗 GPU/ASIC 暴力破解），服务启动预生成占位哈希防不存在账号的计时枚举；并支持验证老 `pbkdf2-sha256$` 后无缝升级。
   - **Redis Lua 单线程原子性**：验证码的「查过期 → 查错误上限 → 比对摘要 → 错加 1 / 对即删」打包成单条 Lua 脚本在 Redis 主线程原子执行，彻底消除高并发下「同一 OTP 被双并发请求同时消费成功」的竞态条件。
3. **动手验证命令（可在当前 Docker 容器直接执行）**：
   - 核查数据库不可改触发器与零明文落库：`docker compose exec -T postgres psql -U gravityslice -d gravityslice -c "\d+ users"` 与 `SELECT id, provider, left(identifier_hash, 12), masked_identifier, left(identifier_enc, 16) FROM user_auth_identities LIMIT 5;`
   - 实时观察 OTP 与滑窗 Lua 执行：`docker compose exec -T redis redis-cli MONITOR`（触发一次发码或错密登录，观察 `EVALSHA` 原子命令与 `gs:sess:*` / `gs:user_sess:*` 键结构）。
   - 查看 Mailpit 真实捕获邮件与 API 健康状态：`curl -fsS http://127.0.0.1:8787/api/health && curl -fsS http://127.0.0.1:8025/api/v1/messages | head -c 400`
4. **高频秋招面试追问 + 高分回答框架**：
   - **Q1：为什么登录态不用无状态 JWT，而选 Redis 不透明 Session？如何同时兼容以后原生 App？**
     - 框架：从「吊销即时性」切入——JWT 在有效期内无法主动踢出单端或全部端（如改密、账号封禁/注销），引入黑名单又退化为有状态；我们用 `base64url` 随机 Token + Redis `gs:user_sess:<userId>` 集合实现改密单端保留/全端秒级吊销；同时鉴权中间件优先识别 `Authorization: Bearer <token>`（不走 Cookie 故免 CSRF），Browser 走 `HttpOnly Cookie + X-GS-CSRF-Token`，实现同一套 Redis 会话服务 Web 与原生 App。
   - **Q2：如果数据库只存手机号单向哈希，怎么给用户发验证码？如果存了加密手机号，怎么防拖库？**
     - 框架：检索与投递分离——检索列 `identifier_hash` 用 `HMAC-SHA256(pepper, provider:normalized)` 实现等值唯一索引与抗彩虹表穷举；投递列 `identifier_enc` 用随机 12 字节 IV 的 AES-256-GCM 密文存储，仅在发验证码时由应用内存瞬时解密且配置 `pino` 日志 redact 脱敏；密钥全走服务端环境变量，数据库与日志永不出现明文。
   - **Q3：高并发下怎么防止同一个 6 位短信/邮件验证码被重放消费两次？Redis 滑窗限流怎么防止并发边界穿透？**
     - 框架：用 Redis Lua 脚本把「读取 Hash → 判断过期与 attempts>=5 → 校验摘要 → DEL 消费」合并为单条原子指令（比 `WATCH/MULTI` 乐观锁少网络往返且高并发不重试）；滑窗限流用 `ZSet`（score=时间戳，member=唯一随机串），在 Lua 内先 `ZREMRANGEBYSCORE` 清理过期窗口再 `ZCARD` 判断并 `ZADD` + `PEXPIRE`，实现零竞态滑动窗口。


### V1.2-2 · 信号、回应与接头房间（2026-11-27）

1. **必读源码路径（精确到核心片段）**：
   - [server/migrations/0002_signals_meet.sql](file:///Users/zy/Personal/引力切片GravitySlice/server/migrations/0002_signals_meet.sql#L25-L83)：部分 GiST 空间索引 `idx_signals_geom_gist`（`WHERE status = 'active'`）、部分唯一索引 `idx_signals_active_user_slice`（一人一切片一信号）与 `idx_meet_rooms_group_signal` / `idx_meet_rooms_pair_signal_responder`（S1 共享房与 1v1 独立房互不干扰）。
   - [server/src/redis/client.ts](file:///Users/zy/Personal/引力切片GravitySlice/server/src/redis/client.ts#L126-L166)：`ORIGIN_SLIDING_WINDOW_LUA`（`gsOriginSlidingWindow` 双键原子去重滑动窗口限流防三角定位）。
   - [server/src/services/signal.service.ts](file:///Users/zy/Personal/引力切片GravitySlice/server/src/services/signal.service.ts#L345-L370) 与 [L817-L935](file:///Users/zy/Personal/引力切片GravitySlice/server/src/services/signal.service.ts#L817-L935)：`ST_DWithin(..., false)` + 200m/100m 双端吸附、`accept` 事务 `signals FOR UPDATE` 防超员与 S1 共享房创建。
   - [server/src/services/safety.service.ts](file:///Users/zy/Personal/引力切片GravitySlice/server/src/services/safety.service.ts#L192-L316)：`block` / `wishBuddy` / `removeBuddy` 统一 `users ORDER BY id ASC FOR UPDATE` → `signals ORDER BY id ASC FOR UPDATE` → `buddy_wishes`/`buddies` 全局锁序防死锁，以及 `block` 同步释放 `signal_responses` 防 `unblock` 后超员。
2. **核心原理与设计取舍**：
   - **PostGIS 部分 GiST（R-Tree 变体）空间索引 + `ST_DWithin` vs 经纬度 B-tree 包围盒**：`geom geography(Point, 4326)` 用 `ST_SetSRID(ST_MakePoint(lng, lat), 4326)::geography`（经度在前）建部分 GiST 索引（只索引 `status = 'active'` 活跃信号，索引体积小、不随历史信号膨胀），用 `ST_DWithin(geom, origin, radius * 1.005, false)` 生成 `geom && _st_expand(...)` 边界框走 R-Tree 粗筛，再在应用层用 `haversineMeters` 精确截断并映射 8 档距离，绝不把坐标写入响应与日志。
   - **两代防超员方案演进对比（无事务占位表 `accept_slots + raise_id` vs PG ACID `FOR UPDATE` + 全局锁序）**：比赛版 `sites/` 受限于无事务 REST 网关，只能用 `accept_slots(signal_id, slot_no)` 唯一约束 + 轮次令牌 `raise_id` + 失败回滚补偿；独立后端直接在 PG 事务内用 `SELECT * FROM signals WHERE id = $1 FOR UPDATE` 串行化同一信号上的 `accept` / `leaveMeetRoom` / `block` / `collapseSignal` / `extendSignal`，且全服务强制全局锁序 `users(升序) → signals(升序) → signal_responses → meet_rooms → meet_room_members → buddy_wishes → buddies`，从根源消除 `40P01` 死锁与并发超员。
   - **Redis ZSet + Lua 双键去重滑窗防三角定位**：`member` 为 `HMAC-SHA256(pepper, "gs-cell-v1:lat100,lng100")` 前 16 位十六进制，Redis 不存任何明文坐标或 IP；Lua 脚本内先 `ZREMRANGEBYSCORE` 清理 10 分钟前过期格，再用 `ZSCORE` 判断该格是否已查过（同格刷新时间不扣次），**同时**确认访客键 `≤ 8` 与 IP 键 `≤ 40` 后才写入两键；服务端启动自算 68 个内置地点 100m 格白名单直接豁免。
3. **动手验证命令（可在当前 Docker 容器直接执行）**：
   - 验证部分 GiST 索引与样本 `EXPLAIN (ANALYZE, BUFFERS)` 命中计划（在事务内回滚）：
     `docker compose exec -T postgres psql -U gravityslice -d gravityslice -c "SELECT indexname, indexdef FROM pg_indexes WHERE tablename IN ('signals','meet_rooms');" && docker compose exec -T postgres psql -U gravityslice -d gravityslice -c "BEGIN; WITH u AS (INSERT INTO users (id,is_registered,status,name,avatar_seed,is_demo,created_at,updated_at) SELECT gen_random_uuid(),false,'guest','t','ab12cd34',false,now(),now() FROM generate_series(1,300) RETURNING id) INSERT INTO signals (id,visitor_id,slice,lat_grid,lng_grid,geom,place_label,note,need,ttl_minutes,status,is_demo,extended_count,expires_at,created_at) SELECT gen_random_uuid(),id,'coffee',30.0+(row_number() over())*0.02,120.0+(row_number() over())*0.02,ST_SetSRID(ST_MakePoint(120.0+(row_number() over())*0.02,30.0+(row_number() over())*0.02),4326)::geography,'p','',1,60,'active',false,0,now()+interval '1h',now() FROM u; ANALYZE signals; EXPLAIN (ANALYZE, BUFFERS) SELECT id FROM signals WHERE status='active' AND slice='coffee' AND ST_DWithin(geom, ST_SetSRID(ST_MakePoint(121.47,31.23),4326)::geography, 502.5, false); ROLLBACK;"`
   - 观察测试库或开发库 Redis 防三角定位盲化键（确认零明文坐标/IP）：
     `docker compose exec -T redis redis-cli --scan --pattern "gs:rl:origin:*"`
4. **高频秋招面试追问 + 高分回答框架**：
   - **Q1：为什么 PostGIS 建索引要加 `WHERE status = 'active'`？为什么单行测试表上 `EXPLAIN` 没走 GiST？**
     - 框架：部分索引只收录活跃信号，历史过期/撤回信号不占 R-Tree 节点，查询热集常驻内存；PG 优化器基于统计信息估算代价，表仅几行时 B-tree 或 Seq Scan 代价低于 GiST 边界框过滤 + 二次精确核验；一旦经过 `ANALYZE` 且活跃信号达数百行以上，规划器自动选择 `Index Scan using idx_signals_geom_gist`（`Index Cond: geom && _st_expand(...)`）。
   - **Q2：高并发抢最后一个接头名额时，`FOR UPDATE`、乐观锁与 Redis 预扣库存怎么选？如果业务同时有拉黑、退出、互点搭子，怎么防止数据库死锁？**
     - 框架：社交名额 `need ≤ 9`、单条信号 QPS 低且需与拉黑/过期/退出强一致，PG 行锁 `signals FOR UPDATE` 实现最简且 ACID 零补偿；但多事务交叉修改 `(userA, userB)` 与多信号时会产生 `40P01` 死锁，我们通过全链路固定锁序（`users` 按 UUID 升序 → `signals` 按 UUID 升序 → `signal_responses` → `meet_rooms` → `buddy_wishes/buddies`）构建无环锁定图，同时解决并发互点 `wishBuddy` 在 `READ COMMITTED` 下互相看不见未提交行导致的漏配对问题。
   - **Q3：如何用 Redis 防「改变查询原点位置 + 半径交集」的三角定位攻击？为什么不用固定时间窗口计数或令牌桶？**
     - 框架：固定窗口存在临界点双倍突刺，普通请求计数会把用户正常原地刷新当成切换位置；我们采用 `ZSet + Lua` 实现「去重滑动窗口」，`score` 存毫秒时间戳、`member` 存 `HMAC(pepper, lat100,lng100)` 前 16 位，`ZSCORE` 判定同格重复刷新仅续期不加次，并在 Lua 内原子联合判定访客键（8 格/10m）与盲化 IP 键（40 格/10m），同时服务端预计算内置地标格白名单豁免正常选点，兼顾防探测与零坐标落库。

### V1.2-3 · 广场内容、RustFS/Sharp 媒体、键集游标与高德代理（2026-11-27）

1. **必读源码路径（精确到核心片段）**：
   - [server/migrations/0003_plaza.sql](file:///Users/zy/Personal/引力切片GravitySlice/server/migrations/0003_plaza.sql#L1-L161)：`posts` 零坐标表与 `idx_posts_latest` / `idx_posts_hot` / `idx_posts_city_latest` 部分复合索引、`post_images` 状态机（`presigned -> ready -> attached`）、`post_comments`（两层结构）、`post_views`（24h 主键去重）、`post_feedback` / `user_privacy_settings`。
   - [server/src/storage/s3.ts](file:///Users/zy/Personal/引力切片GravitySlice/server/src/storage/s3.ts#L1-L160) & [server/src/services/media.service.ts](file:///Users/zy/Personal/引力切片GravitySlice/server/src/services/media.service.ts#L105-L205)：双 `S3Client` 内外端点分离（`rustfs:9000` vs `127.0.0.1:9000` 匹配 SigV4 `Host` 签名）、魔数校验 + `sharp().rotate()` 去全部元数据重解码 WebP 主图与 480w 缩略图 + 二次扫描 `assertCleanWebp` + 删除 `staging/` 原图。
   - [server/src/services/plaza.service.ts](file:///Users/zy/Personal/引力切片GravitySlice/server/src/services/plaza.service.ts#L340-L545) & [server/src/services/comment.service.ts](file:///Users/zy/Personal/引力切片GravitySlice/server/src/services/comment.service.ts#L233-L320)：HMAC-SHA256 签名游标 + 行值比较 `(like_count, created_at, id) < (...)` 键集分页，及 `posts FOR UPDATE -> post_comments FOR UPDATE` 统一全局锁序。
   - [server/src/services/places.service.ts](file:///Users/zy/Personal/引力切片GravitySlice/server/src/services/places.service.ts#L170-L256) & [server/src/services/geo.ts](file:///Users/zy/Personal/引力切片GravitySlice/server/src/services/geo.ts#L1-L120)：高德服务端代理（`AMAP_KEY` 隔离、仅传关键词与可选城市、GCJ-02→WGS-84 迭代反解 + `snapToGrid(100)`、无 Key 回退内置 68 地点）。
2. **核心原理与设计取舍**：
   - **S3 预签名直传（Staging）+ `confirm` 重解码剥离 EXIF vs 经 Node 网关中转原图**：前端直传 RustFS `staging/` 让大文件流不占 Fastify 内存与事件循环，但绝不信任客户端压缩结果；`confirm` 阶段由服务端拉回原图、强制 `sharp` 重解码成无 metadata WebP 主图+缩略图并立刻清理 `staging/`，实现「上传零带宽穿透 + 入库零 EXIF/GPS 泄漏 + 未发帖不可外访（404）」三赢。
   - **键集游标（Keyset Cursor）+ HMAC 签名 vs `OFFSET`**：广场流并发发帖与点赞高频变化时，`OFFSET` 不仅 `O(N)` 扫表退化还会翻页漂移/重复；采用 `(created_at DESC, id DESC)` / `(like_count DESC, created_at DESC, id DESC)` 配合部分索引 `WHERE auto_hidden = false` 实现 `O(log N)` 稳定翻页，并把筛选条件（`tab/cityId/slice/sort/personalize`）写进 HMAC 签名游标防跨筛选重放与篡改。
   - **GCJ-02 → WGS-84 + `100m` 吸附与无密钥回退**：高德 Web 服务返回火星坐标（GCJ-02）若直接拼给 `WGS-84` 地图或 PostGIS 会产生几百米偏移；代理层只转发关键词+城市名、用固定点迭代将 GCJ-02 反算回 WGS-84 并按 100m 原点格网吸附，同时在异常路径捕获上游 `URL` 避免日志/响应泄露 `AMAP_KEY`。
   - **AB-BA `FOR UPDATE` 死锁治理**：审查暴露 `deleteComment`/`report` 先锁 `post_comments` 再锁 `posts`，与 `createComment` 锁序相反；统一「先无锁探测 `post_id`，再严格按 `posts FOR UPDATE -> post_comments FOR UPDATE` 加锁」构建无环等待图消除 `40P01`。
3. **动手验证命令（可在当前 Docker 容器直接执行）**：
   - 验证 `0003_plaza.sql` 部分键集索引与 `EXPLAIN` 命中 `idx_posts_latest`：
     `docker compose exec -T postgres psql -U gravityslice -d gravityslice -c "SELECT indexname, indexdef FROM pg_indexes WHERE tablename IN ('posts','post_images','post_comments');" && docker compose exec -T postgres psql -U gravityslice -d gravityslice -c "BEGIN; SET LOCAL enable_seqscan = off; EXPLAIN SELECT id FROM posts WHERE auto_hidden = false ORDER BY created_at DESC, id DESC LIMIT 20; ROLLBACK;"`
   - 验证 RustFS 桶内只有去 EXIF 的 `posts/*.webp`，无残留 `staging/*`：
     `pnpm exec vitest run --config vitest.api.config.ts tests/api/plaza.api.test.ts`
4. **高频秋招面试追问 + 高分回答框架**：
   - **Q1：为什么不能把 S3 预签名直传后的 URL 直接当成品入库？内外网分离部署时预签名常见坑是什么？**
     - 框架：直传省带宽但无法阻止恶意或带 GPS EXIF/畸形载荷的原图入库，必须由 `staging/` -> `confirm` 重解码剥离 metadata 后再转 `ready -> attached`；AWS SigV4 把请求头 `Host` 纳入签名摘要，Docker 内服务用内网 `rustfs:9000` 而浏览器走外网域名/端口时若只用一个 `S3Client`，必然触发 `SignatureDoesNotMatch`，需拆分读写与签发两套 `Endpoint`。
   - **Q2：键集分页怎么解决「排序字段不是严格唯一（如时间或点赞数相同）」时的漏数据与跳页？为什么还要加 HMAC 签名？**
     - 框架：用联合排序键 `(like_count DESC, created_at DESC, id DESC)` 引入主键 `id` 做全序破平，确保任意两行绝不相等；游标绑定筛选维度并带 `HMAC-SHA256` 签名（常量时间比对 `timingSafeEqual`），防止客户端伪造超大/超小分数、篡改锚点时间戳或跨筛选复用游标绕过限制。
   - **Q3：`POST/DELETE` 评论并发发生 `40P01` 死锁怎么排查并根治？**
     - 框架：A 事务持 `posts(P)` 等 `post_comments(C)`，B 事务持 `C` 等 `P`；要么在所有事务中对同类资源全局排序（`posts -> post_comments`），遇到只传子表 id 的入口先做一次无锁 `SELECT post_id` 探测再统一按父→子顺序加 `FOR UPDATE` 锁并复核存在性，从源头保证锁等待图无环。


### V1.2-4 · 社交图谱、互动通知、私信梯度、PG 2-gram GIN 搜索与 `P5`–`P6`（2026-11-27）

1. **必读源码路径（精确到核心片段）**：
   - [server/migrations/0004_social.sql](file:///Users/zy/Personal/引力切片GravitySlice/server/migrations/0004_social.sql#L1-L95) & [L210-L275](file:///Users/zy/Personal/引力切片GravitySlice/server/migrations/0004_social.sql#L210-L275)：`gs_normalize_search_text` / `gs_extract_bigrams` 纯 SQL `IMMUTABLE` 函数与 `users` / `posts` `STORED` 生成列 + 部分 GIN 索引、`direct_messages.seq`（`bigserial`）及 `user_meetups` / `user_achievements` 零坐标表。
   - [server/src/services/search.service.ts](file:///Users/zy/Personal/引力切片GravitySlice/server/src/services/search.service.ts#L56-L71) & [L270-L380](file:///Users/zy/Personal/引力切片GravitySlice/server/src/services/search.service.ts#L270-L380)：查询端 `extractQueryBigrams`（≥2 字词仅提 2-gram、单字词提 1-gram）+ `@>` GIN 粗筛 + `strpos` 全词 AND 复核 + 绑定查询摘要 `qDigest` 的 HMAC-SHA256 游标与仅首页 Redis 频控。
   - [server/src/services/notification.service.ts](file:///Users/zy/Personal/引力切片GravitySlice/server/src/services/notification.service.ts#L106-L184) & [L217-L235](file:///Users/zy/Personal/引力切片GravitySlice/server/src/services/notification.service.ts#L217-L235)：列表、未读计数与 `upTo` 标已读共口径使用的 `visibleNotificationsSql(alias, viewerParam)`（含 `conversion` 防推断零 `notification_actors` 与单/双端拉黑实时过滤）。
   - [server/src/services/comment.service.ts](file:///Users/zy/Personal/引力切片GravitySlice/server/src/services/comment.service.ts#L263-L320) & [server/src/services/account.service.ts](file:///Users/zy/Personal/引力切片GravitySlice/server/src/services/account.service.ts#L585-L676)：`posts FOR UPDATE -> post_comments FOR UPDATE` 原子重算评论赞与 `author_liked`、`@` 互关/搭子事务核验，以及游客合并 `mergeGuestTx` 对关注/隐私/通知/足迹/成就与互关私信请求自动升档的事务迁移。
2. **核心原理与设计取舍**：
   - **PG 16 原生 `2-gram + 1-gram` `text[]` 生成列 + GIN vs `pg_trgm` / `pg_bigm` / 外置 ES**：实测本机 `imresamu/postgis:16-3.5`（Debian 12）内置 `pg_trgm 1.6` 且无 `pg_bigm` 扩展包；`pg_trgm` 基于 3-gram 对 1–2 字中文词直接失效。在不重编自定义 PG 镜像或引入额外 ES/Meilisearch 内存占用的前提下，用 `IMMUTABLE STRICT PARALLEL SAFE` 函数生成 `2-gram + 1-gram` `text[]` 列并建部分 GIN 索引（仅索引活跃用户 / 未隐藏帖子），查询端按词长分流（`≥2` 字只抽 2-gram 防高频单字倒排链膨胀，单字抽 1-gram）再以 `strpos` 精确复核，语义与内存版 `searchText.ts` 100% 等价且与主库强事务一致。
   - **同毫秒私信确定性游标与防绕过设计**：可测可控时钟或高频连发会在同一毫秒产生多条消息，若删除（`deleted_before`）与已读（`read_at`）只比较时间戳会产生漏删或误算未读；通过为每条私信分配递增 `direct_messages.seq` 并持久化 `deleted_seq_a/b`、`read_seq_a/b` 实现全序无歧义切割；同时把 `ignored_by_recipient_at` 与 `request_initiator_id` 保存在双方共享的 `direct_conversations` 行上，使单方软删会话无法洗白陌生人 `request` 配额，仅当对方回复或建立互关/搭子时升档清零。
   - **互动通知 `notification_dedupe` + `conversion` 零触发者防推断**：独立 `notification_dedupe` 表记录终身一次触发键（如曾关注/点赞/收藏），防用户取消再点绕过或因裁剪历史导致重复通知；`conversion` 与 `achievement` 不写 `notification_actors`，拉黑清理亦不触及历史转换计数，杜绝通过「拉黑列表/actor 消失」反推谁把帖子转成了带坐标的信号。
3. **动手验证命令（可在当前 Docker 容器直接执行）**：
   - 验证 `0004_social.sql` 中文规整与 2-gram 提取函数及 GIN 索引定义：
     `docker compose exec -T postgres psql -U gravityslice -d gravityslice -c "SELECT gs_normalize_search_text('  Hello　咖啡 #Tag '), gs_extract_bigrams('周末喝手冲咖啡'); SELECT indexname, indexdef FROM pg_indexes WHERE tablename IN ('posts','users','notifications','direct_conversations','follows') AND indexname LIKE 'idx_%' ORDER BY indexname;"`
   - 在回滚事务内强制验证 `users` / `posts` GIN 索引可执行计划：
     `docker compose exec -T postgres psql -U gravityslice -d gravityslice -c "BEGIN; SET LOCAL enable_seqscan = off; EXPLAIN (ANALYZE, BUFFERS) SELECT id FROM users WHERE status IN ('guest','active') AND name_search_bigrams @> gs_extract_bigrams('咖') AND strpos(name_search_norm, '咖') > 0; ROLLBACK;"`
4. **高频秋招面试追问 + 高分回答框架**：
   - **Q1：PostgreSQL 自带 `pg_trgm` 为什么做不了中文 1–2 字模糊搜索？不用外置 Elasticsearch 怎么在 PG 内零扩展实现高召回检索？**
     - 框架：`pg_trgm` 对字符串首尾补空格后切 3-gram，中文词普遍 1–2 字，既无法形成有效 3 字符切片，又会因为默认剥离非 ASCII 字母或低相似度阈值失效；而部署 ES/Meilisearch 在 2C2G 小内存节点开销过高且存在异步双写延迟。在 PG 16 中可用 `IMMUTABLE` 纯 SQL 函数将规整文本切成 `2-gram + 1-gram text[] STORED` 生成列并建部分 GIN 索引：索引端同时存入 1-gram/2-gram，但查询端仅对单字词传 1-gram、对 ≥2 字词只传 2-gram 做 `@>` GIN 倒排粗筛（防止高频单字拉出过长倒排链），再用 `strpos` 做精确有序子串复核，兼顾毫秒级延迟与 ACID 实时一致。
   - **Q2：键集分页为什么除了 `(created_at, id)` 之外还要给 cursor 做 HMAC 签名并绑定查询摘要？**
     - 框架：普通无签名游标（哪怕是 Base64）可以被客户端篡改，带来两类安全/正确性漏洞：① 把 `rank`/`created_at` 改大或跨过滤条件复用；② 在「仅首页扣 1 次搜索 Redis 频控、翻页免扣次」的设计下，客户端直接伪造任意合法 UUID/时间作 `cursor` 参数就能跳过首页频控无限扫库。用服务端私钥做 `HMAC-SHA256` 并把查询键摘要 `qDigest`（关键词、切片、标签、排序）编入载荷，篡改或跨查询直接 400 拒绝。
   - **Q3：私信「发件人删除对话再重发」如何防止绕过陌生人 1 条消息请求上限？同一毫秒内连续发消息如何避免时间戳平局？**
     - 框架：核心在于把状态挂在双方共享的会话行而不是私密快照，删除采用「按人头记录 `deleted_seq_a/b`」的软删而非物理删行，保留 `request_initiator_id` 与 `ignored_by_recipient_at` 状态位，发件人删后重发仍命中原会话配额或忽略拦截；同时给每条消息配单调递增 `bigserial seq`，`deleted_seq` 与 `read_seq` 基于严格整数全序比较，彻底规避同毫秒发信导致的已读计数偏差或删除不彻底。


### V1.2-4b · 广场轻量个性化推荐（阶段 1 · R1–R3）与 Redis 曝光去重（2026-11-28）

1. **必读源码路径（精确到核心片段）**：
   - [server/migrations/0005_recommend.sql](file:///Users/zy/Personal/引力切片GravitySlice/server/migrations/0005_recommend.sql#L1-L52)：`dm_request_quota` 独立配额表（防 `block+unblock` 重置 24h 陌生人上限）、`user_interest_profiles` 零坐标/零性别年龄画像表，以及 `idx_posts_slice_created` / `idx_dm_request_quota_sender_time` 等局部辅助索引。
   - [server/src/redis/client.ts](file:///Users/zy/Personal/引力切片GravitySlice/server/src/redis/client.ts#L195-L233)：`REC_READ_SEEN_LUA` 与 `REC_MARK_SEEN_LUA`（24h 滑动曝光 ZSet + 500 条容量封顶 + TTL 续期）。
   - [server/src/services/recommend.shared.ts](file:///Users/zy/Personal/引力切片GravitySlice/server/src/services/recommend.shared.ts#L85-L270) & [server/src/services/recommend.service.ts](file:///Users/zy/Personal/引力切片GravitySlice/server/src/services/recommend.service.ts#L70-L650)：7 天半衰期指数衰减画像聚合、四路并行召回（`city_hot`/`pref_slice`/`social_2hop`/`explore_new`）、`rerankCandidates` 打散重排与 Redis 短时快照 `v:2` HMAC 游标分页。
   - [server/src/services/plaza.service.ts](file:///Users/zy/Personal/引力切片GravitySlice/server/src/services/plaza.service.ts#L337-L445)：`personalizeEnabled=false` 严格开关隔离（不读写画像与曝光 ZSet，直接回退全局时间衰减热度键集分页）。
2. **核心原理与设计取舍**：
   - **PG 聚合画像 + Redis 短 TTL 缓存 + 脏标记 vs 实时全表扫 / 外置特征库**：0～几千 DAU 阶段无需引入离线 Spark/Flink 或 Redis 持久化特征引擎；写路径（发帖/点赞/发信号/关注/负反馈）仅发 best-effort 脏标记 `gs:rec:dirty:<uid>` 并删缓存，读路径优先读 Redis（600s TTL）→ 次读 PG `user_interest_profiles`（5 分钟新鲜窗口）→ 过期或脏标记时并行聚合近 30 天行为并按 7 天半衰期衰减落库，既不阻塞写事务，又能分钟级响应负反馈与兴趣迁移。
   - **Redis ZSet 曝光去重 + 短时排序快照 vs `NOT IN (seen_ids)` 传参给 PG**：把最多 500 条已曝光 ID 塞进 PG `WHERE id <> ALL(...)` 会随用户刷屏污染执行计划并破坏重排稳定性；用 Redis `ZSet + Lua` 原子维持每用户 24h 最近 500 条曝光集合，在召回池合流后由应用层先排未曝光再按最早曝光时间降权补底；首页重排结果以 `gs:rec:feed:<uid>:<sid>`（600s）存短快照并配 `v:2` HMAC 游标，翻页仅按切片回库复核可见性，兼顾翻页不重不漏与拉黑/删帖实时生效。
   - **三项非对称反作弊/边界收口**：① `dm_request_quota` 从 `direct_conversations` 剥离，避免 `block` 物理删对话洗白 24h 陌生人请求配额；② `emitReactionNotification` 用有界重试 + `ON CONFLICT DO NOTHING` 彻底消灭并发点赞与标已读碰撞出的 `23505`；③ `searchUsers` 对齐 PG `gs_extract_bigrams` 按空格与表情变体分段提取，消除含空格昵称漏召回。
3. **动手验证命令（可在当前 Docker 容器直接执行）**：
   - 验证 `0005_recommend.sql` 迁移与部分/配额索引执行计划：
     `docker compose exec -T postgres psql -U gravityslice -d gravityslice -c "SELECT version FROM schema_migrations ORDER BY version;" && docker compose exec -T postgres psql -U gravityslice -d gravityslice -c "BEGIN; SET LOCAL enable_seqscan = off; EXPLAIN (ANALYZE, BUFFERS) SELECT id FROM posts WHERE auto_hidden = false AND slice = 'coffee' ORDER BY created_at DESC, id DESC LIMIT 20; EXPLAIN (ANALYZE, BUFFERS) SELECT COUNT(*)::int FROM dm_request_quota WHERE sender_id = '00000000-0000-0000-0000-000000000001'::uuid AND last_sent_at > now() - interval '24 hours'; ROLLBACK;"`
   - 观察推荐核心单测、真实容器推荐全链验证与 Redis 曝光键：
     `pnpm exec vitest run tests/unit/recommend.test.ts && pnpm exec vitest run --config vitest.api.config.ts tests/api/recommend.api.test.ts && docker compose exec -T redis redis-cli --scan --pattern "gs:rec:*"`
4. **高频秋招面试追问 + 高分回答框架**：
   - **Q1：社区冷启动（几百～几千 DAU）怎么做个性化推荐，为什么不直接上协同过滤或深度学习双塔？**
     - 框架：小规模下用户-帖子交互矩阵极度稀疏，ItemCF/协同过滤与双塔模型容易过拟合且缺乏可解释性；我们拆为两阶段——阶段 1 用「多路召回（同城热门 + 偏好切片/标签 + 一二度社交关系 + 48h 新帖探索）+ 7 天半衰期规则打分 + 规则打散重排」在 PG+Redis 内闭环，兼具冷启动友好、零精确坐标合规、开关一键回退全局热度的特性，等 `V1.3-2` 埋点攒够万级 DAU 样本再平滑演进至 `V2.0-4` `pgvector` 向量召回与 LightGBM 精排。
   - **Q2：推荐翻页怎么防止「刷到一半列表变化导致重复或漏帖」，同时又保证拉黑/删帖立即生效？**
     - 框架：如果在每次翻页时重新算全量个性化分数+打散，第二页几乎必与第一页重复或遗漏。我们在首页完成打散后把有序 ID 列表存进 Redis 短快照（10 分钟 TTL），翻页游标仅携带 `HMAC` 签名的 `sessionId + offset`；读取该页切片 ID 后**回 PG 按 `visiblePostWhereSql` 与 `NOT EXISTS post_feedback` 实时复核可见性**，既保证翻页稳定无重漏，又保证拉黑/删帖/负反馈毫秒级过滤。
   - **Q3：如何用 Redis ZSet + Lua 做既能「24 小时曝光去重」又不会让单个用户内存无限增长的设计？**
     - 框架：将 `postId` 作 ZSet member、曝光毫秒时间戳作 score，在 Lua 脚本内原子完成三步：`ZREMRANGEBYSCORE` 清掉 24h 前（及异常未来时间）成员 → 批量 `ZADD` 本页曝光 ID → 若 `ZCARD > 500` 则 `ZREMRANGEBYRANK 0 (total - 501)` 淘汰最老记录并 `PEXPIRE 24h`；把单用户曝光内存严格封顶，同时保留时间戳供候选池不足时按「最早曝光优先」优雅兜底。

### V1.2-5 · C++20 实时长连接网关、一次性票据与 Redis Pub/Sub 扇出（2026-11-28）

1. **必读源码路径**：
   - `server/realtime-gateway/src/gateway.cpp`：`verifyTicket`（L70，`GETDEL` 原子核销）、`deferToLoop`（L206，`Loop::defer` + eventfd 唤醒跨线程回投）、升级流程 `onAborted` 捕获 `weak_ptr` 防引用环（L274）、`completeUpgrade`/`onOpen`/`onClose`（L317–L352）、成员声明顺序决定析构顺序（L151）。
   - `server/realtime-gateway/src/redis_bridge.cpp`（L128–L160）：独立订阅线程 `subscribe({evt, kick})` + `consume()` 循环与断线退避重连。
   - `server/src/routes/realtime.ts`（票据 `SET PX 30000 NX`，只存哈希）、`server/src/realtime/publisher.ts`（L86–L134，`queueRealtime` 经 `onCommit` 提交后发布）。
   - `src/data/realtime.ts`：指数退避 1s→30s ±20% 抖动、4001 不重连、4009 停泊等 `resume()`、重连后派发 resync。
   - `server/realtime-gateway/CMakeLists.txt`（L17–L24）：`-DGS_SANITIZE=address` 开 ASan+UBSan（Linux 带 LSan）。
2. **核心原理与设计取舍**：
   - **单 Reactor（uWS 事件循环）+ 订阅线程 vs 多线程共享连接表**：连接表只在循环线程读写，Redis 订阅线程只通过 `Loop::defer` 投递闭包，零锁访问连接；defer 队列设上限，超限丢事件由前端 60s 轮询兜底（背压宁丢不胀）。
   - **一次性票据 vs 网关直接读会话 Cookie**：网关永不接触会话令牌，只认 30s 票据哈希；`GETDEL` 让并发重放只有一个成功（无 TOCTOU）；票据走子协议头不进 URL/访问日志；天然适配 RN/小程序。
   - **瘦事件 + HTTP 拉取 vs 推送正文**：事件只带 `convId/roomId/signalId`，拉黑、可见性和正文全由 TS 主服务按当前权限返回，网关与 Redis 频道零正文、零权限逻辑重复；代价是多一次 HTTP 往返（实测端到端仍 < 1s）。
   - **事务提交后发布**：在事务内发布会让客户端在 COMMIT 前拉取到旧数据；`onCommit` 钩子保证先提交后推送，ROLLBACK 丢弃。
   - **侧信道意识**：标已读事件推给对方会构成「已读回执」时序探测（审查 H1），改为只推本人；拉黑只通知发起人。
3. **动手验证命令**：
   - `docker compose ps realtime && docker compose logs --tail 20 realtime`（日志只含关闭码与连接数）
   - `pnpm exec vitest run tests/unit/realtime.test.ts && pnpm exec vitest run --config vitest.api.config.ts tests/api/realtime.api.test.ts`
   - 按 §4 Step 3 在 `/tmp` 写 80 行原生 `epoll` 广播 demo，对照 uSockets `epoll_wait` 循环与 `us_wakeup_loop`。
4. **高频面试追问**：
   - **Q1：uWS 是单线程事件循环，Redis 订阅在另一个线程，怎么安全地把消息送到连接上？** 框架：连接对象只属于循环线程；跨线程只投递闭包（`defer` 加锁入队 + eventfd 唤醒 `epoll_wait`），闭包在循环线程执行时再按 userId 查表发送；队列有界防止循环卡顿时内存膨胀。
   - **Q2：HTTP 升级是异步的（要查 Redis），客户端中途断开怎么办？** 框架：`res->onAborted` 必须注册，回调里捕获 `weak_ptr` 标记 aborted；Redis 结果回投后只在 `!aborted && !done` 时访问 `res`，否则访问已释放的响应对象就是 UAF；用 ASan 跑「300 次握手中途断开」验证零泄漏零崩溃。
   - **Q3：慢客户端拖垮服务端怎么办？** 框架：看 `getBufferedAmount()`，超 64KB 主动 4008 关闭（低于 uWS 自身 128KB 丢帧阈值，保证关闭帧能写出），客户端退避重连后 resync 全量拉取，不在服务端为慢连接无限缓冲。

### V1.2-6 · C++20 异步视频安全转码 Worker、Linux 进程隔离与 ISO-BMFF 零拷贝隐私防线（2026-12-01）

1. **必读源码路径（精确到核心片段）**：
   - [server/video-worker/src/main.cpp](file:///Users/zy/Personal/引力切片GravitySlice/server/video-worker/src/main.cpp#L28-L120)：`SignalStopBridge`（Linux **Self-Pipe Trick**：`pipe2(O_CLOEXEC|O_NONBLOCK)` + 信号处理函数内仅 `::write` 1 字节 + 独立 `std::jthread` `poll` 唤醒调用 `std::stop_source::request_stop()`）。
   - [server/video-worker/src/process.cpp](file:///Users/zy/Personal/引力切片GravitySlice/server/video-worker/src/process.cpp#L60-L220)：`runProcess`（参数化 `fork() + setpgid() + execvp()` 零 Shell 注入、子进程恢复 `SIG_DFL` 与空信号掩码、非阻塞管道 `poll()` 限长读取、超时先 `kill(-pid, SIGTERM)` 宽限 2s 再 `SIGKILL + waitpid` 防僵尸与孙进程残留）。
   - [server/video-worker/src/mp4_privacy.cpp](file:///Users/zy/Personal/引力切片GravitySlice/server/video-worker/src/mp4_privacy.cpp#L45-L215) & [server/video-worker/src/sha256.cpp](file:///Users/zy/Personal/引力切片GravitySlice/server/video-worker/src/sha256.cpp#L57-L135)：`std::span` 零拷贝 ISO-BMFF 盒递归中和与扫描（`boxSize > span.size() - offset` 防 64 位溢出、拦截 `udta/meta/uuid/cmov/XMP_/©xyz/loci/gps`），以及栈上流式 `Sha256Hasher` 零堆分配 `hmacSha256`（AWS SigV4）。
   - [server/video-worker/src/worker.cpp](file:///Users/zy/Personal/引力切片GravitySlice/server/video-worker/src/worker.cpp#L140-L390) & [server/src/services/video-consumer.ts](file:///Users/zy/Personal/引力切片GravitySlice/server/src/services/video-consumer.ts#L1-L145)：Redis Stream 双消费组（`vid-workers` / `api-results`）+ `XAUTOCLAIM` + `XPENDING` 跨重启毒丸隔离（上限 3 次）+ 单并发背压。
2. **核心原理与设计取舍**：
   - **Redis Stream（`XREADGROUP` + `XACK` + `XAUTOCLAIM`）vs Redis Pub/Sub（`V1.2-5` 实时推送）**：`V1.2-5` 瘦事件允许「在线即达、离线丢弃由 60s 轮询补齐」，故用轻量 Pub/Sub；而视频转码耗时数秒且涉及 S3 原片清理与 DB 状态流转，绝不能因 Worker 重启丢任务导致帖子永久卡在 `queued`，故采用持久化 Stream 消费组，并用 `XPENDING` 读取持久化 `times_delivered`，即使毒丸码流触发容器 OOM 重启，3 次后仍确定性落 `failed` 并删 `staging_key`。
   - **为什么 C++20 `std::stop_source::request_stop()` 不能直接写在 `SIGTERM` 信号处理函数里**：`signal-safety(7)` 严禁在信号上下文获取非递归锁；`std::stop_state` 内部通过自旋锁保护 `stop_callback` 链表并同步执行回调（如唤醒 `condition_variable_any` 内部互斥锁），一旦信号打断正在注册/注销回调的主线程就会自死锁。采用 Self-Pipe 把异步信号转化为普通文件描述符可读事件，兼顾 100% 标准合规与 0ms 停机响应。
   - **双重视频位置剥离（`ffmpeg -map_metadata -1 +bitexact` 重编码 + 自研 ISO-BMFF 盒子原地改 `free` + 二次扫描）**：仅靠前端 `stripVideoLocation` 可被绕过直传 S3，仅靠 `ffmpeg` 不同版本封装器仍可能写出 `udta` 编码器标签；Worker 先重编码抹掉容器/流/章节标签（连带清除原片 GPS 定时轨迹轨道，因为只 `-map 0:v:0 -map 0:a:0?`），再对输出 MP4 原地将残留元数据盒等长抹为全零 `free`（保持 `stco/co64` 样本偏移不变）并通过零拷贝扫描后，才从干净成品抽封面帧，杜绝任何 GPS 经视频或封面泄露。
   - **单并发硬限流（单循环串行 + `-threads 1` + Docker `cpus: '1.0'` / `mem_limit: 512m`）**：H.264 编码是典型 CPU/内存密集型任务，若放在 Node 主进程或并发拉起多个 `ffmpeg`，在 2C2G 云主机上会瞬间挤占事件循环与 PG/Redis 内存触发 OOM Killer；拆为独立 C++20 Worker 单并发消费天然形成队列削峰。
3. **动手验证命令（可在当前 Docker 容器直接执行）**：
   - 观察 Worker Stream 消费组、PEL 挂起数与心跳键：`docker compose exec -T redis redis-cli XINFO GROUPS gs:vid:jobs && docker compose exec -T redis redis-cli GET gs:vid:worker:hb`
   - 在 Linux 容器内跑 ASan + UBSan + LeakSanitizer（`detect_leaks=1`）单测与 `SIGTERM` 零泄漏验证：`docker build --target asan -t gs-video-worker-asan server/video-worker && docker run --rm -d --name gs-vw-check --network gravityslice_default -e GS_VID_REDIS_URL=redis://redis:6379/1 -e GS_VID_STREAM_PREFIX=gs:vid:check gs-video-worker-asan && sleep 2 && docker kill -s SIGTERM gs-vw-check`
   - 运行端到端真容器 GPS 剥离、HTTP `Range 206` 与毒丸视频隔离集成测试：`GS_VIDEO_WORKER_IMAGE=gs-video-worker-asan pnpm exec vitest run --config vitest.api.config.ts tests/api/media-video.api.test.ts`
4. **高频秋招面试追问 + 高分回答框架**：
   - **Q1：在 C++ 服务里调用外部 `ffmpeg` 转码，为什么绝对不能用 `std::system()` 或 `popen()`？自己写 `fork + execvp` 有哪些容易踩的坑？**
     - 框架：`system()`/`popen()` 会拉起 `/bin/sh -c` 解析命令串，任何可控文件名或参数含 `;`、`$(...)` 即构成远程命令执行（RCE）；`fork + execvp` 直接传 `argv` 指针数组进内核 `execve`，从根源免疫注入。实战四大坑：① 父进程必须关管道写端否则 `read` 永无 EOF；② 子进程须调 `setpgid(0, 0)` 建独立进程组，超时对 `-pid` 发 `SIGTERM -> 2s -> SIGKILL` 才能连孙进程一起清干净，再 `waitpid` 回收防僵尸；③ `execve` 会继承父进程的 `SIG_IGN`（如 `SIGPIPE`）与信号掩码，子进程 `execvp` 前须显式复位 `SIG_DFL`；④ 管道须非阻塞 `poll` + 输出字节封顶（64KB），防子进程狂刷 stderr 塞满管道死锁或撑爆父进程内存。
   - **Q2：如果用户上传了一个精心构造的畸形 MP4（「毒丸消息」），每次 `ffmpeg` 解析都把 Worker 容器搞 OOM 崩溃重启，Redis Stream 会不会无限死循环重试把整个服务卡死？**
     - 框架：只靠进程内存 `unordered_map` 记重试次数防不住容器崩溃重启（重启即归零）。在 Redis Stream 消费组中，每次 `XREADGROUP` 或 `XAUTOCLAIM` 投递都会在服务端持久化递增 PEL 的 `times_delivered`；Worker 用 `XAUTOCLAIM` 接管超 180s 未 ACK 的悬挂消息时，立即查 `XPENDING stream group id id 1` 读取持久化投递次数，一旦 `> 3` 次不再拉起 `ffmpeg`，直接向结果流写 `status=failed`、删除 S3 `staging` 原片并 `XACK` 摘除毒丸。
   - **Q3：在多线程 C++ 程序（主线程 + 心跳线程 + libcurl）里处理 `SIGTERM` 优雅停机有什么讲究？**
     - 框架：第一，POSIX 规定信号处理函数内只能调 async-signal-safe 函数（不能调 `malloc`、`printf`、`mutex::lock`，甚至 C++20 `std::stop_source::request_stop()` 也因内部自旋锁与同步回调而不安全），标准解法是 **Self-Pipe Trick**（或 Linux `signalfd`）：信号函数只 `write` 1 字节到非阻塞管道，由专门的守护 `jthread` `poll` 管道并在普通线程上下文触发 `stop_source.request_stop()`；第二，`libcurl` 在多线程下必须给每个 `CURL*` 设 `CURLOPT_NOSIGNAL=1L`，防止 DNS/传输超时使用 `SIGALRM` 跨线程打断崩溃。


### V1.2-7 · 管理后台安全隔离、Argon2id 有界并发信号量、真恢复备份与双路性能基准（2026-12-02）

1. **必读源码路径（精确到核心片段）**：
   - [server/migrations/0007_admin.sql](file:///Users/zy/Personal/引力切片GravitySlice/server/migrations/0007_admin.sql#L1-L72) 与 [server/src/services/admin.service.ts](file:///Users/zy/Personal/引力切片GravitySlice/server/src/services/admin.service.ts#L318-L450)：部分索引 `idx_reports_queue`（仅扫 `status='open'`）、部分唯一索引 `idx_admin_penalties_active_user` / `idx_admin_appeals_pending`、惰性过期 `lazyExpirePenalties`、`users FOR UPDATE` 锁序 + `onCommit` 写 `gs:ban:<uid>` 与 `gs:rt:kick` 踢线、单条私信/接头审计与受控媒体防遍历。
   - [server/src/security/semaphore.ts](file:///Users/zy/Personal/引力切片GravitySlice/server/src/security/semaphore.ts#L1-L95) 与 [server/src/services/signal.shared.ts](file:///Users/zy/Personal/引力切片GravitySlice/server/src/services/signal.shared.ts#L155-L215)：公平 FIFO 有界信号量（直传接力槽位防超发、超时/队满 429 不污染密码错窗、`unref` 防定时器阻滞退出）与 `requireActiveUser` / `requireWritableUser` 读写分离处罚执行面（`ban` 全拦截、`mute` 仅拦业务写路径、放行只读与自删）。
   - [server/scripts/backup.sh](file:///Users/zy/Personal/引力切片GravitySlice/server/scripts/backup.sh#L1-L155)、[server/src/scripts/perf-core.ts](file:///Users/zy/Personal/引力切片GravitySlice/server/src/scripts/perf-core.ts#L1-L160) 与 [server/realtime-gateway/tests/rt-load.mjs](file:///Users/zy/Personal/引力切片GravitySlice/server/realtime-gateway/tests/rt-load.mjs#L130-L240)：`pg_dump -Fc` 临时库真恢复核验 + `export PGPASSWORD` / `-e PGPASSWORD` 无 `argv` 凭据透传、10→25→50 VU 阶梯压测，以及 raw TCP `socket.pause()` 触发 Linux 内核 `SO_SNDBUF` 满载 + uWebSockets 64KB 慢消费 `4008` 关闭码解析。
2. **核心原理与设计取舍**：
   - **Argon2id 有界并发信号量（`concurrency=2, queue=16, timeout=3s`）vs 放任 libuv 线程池**：Argon2id 单次固定占用 19 MiB 内存并耗时 50–150ms；在 2C2G 容器下若不设应用层有界并发，突发登录会把内存与 CPU 瞬间打满并拖垮同进程读请求与转码任务。将并发压到 2（峰值仅 38 MiB）+ 公平 FIFO 队列超限快速返回 `429 rate_limited`，既保住进程稳态 RSS（50 VU 压测仅 `139.6 MB`），又不污染账号密码错误滑窗。
   - **`trustProxy` 精细信任网段（`loopback, linklocal, uniquelocal`）+ `127.0.0.1:8787` 绑定 vs `trustProxy: true`**：`trustProxy: true` 会盲信直连客户端伪造的 `X-Forwarded-For` / `X-Forwarded-Proto`，绕过按 IP 限流与 `Secure` Cookie 判断；限定仅信任内网反代网段并禁止宿主机公网直连 `api` 端口，配合 `req.protocol === 'https'` 彻底闭合伪造面。
   - **数据库真恢复备份（`gravityslice_restore_check`）vs 仅校验 `pg_dump` 退出码**：`pg_dump` 返回 0 只证明流写完，不代表归档文件未损毁或 PostGIS 扩展/约束能无错恢复；唯有在独立临时库执行真实 `pg_restore` 并核对 `schema_migrations` 与核心表行数，通过后再原子 `mv` 转正并 `chmod 600`（且 `PGPASSWORD` 仅用 `docker compose exec -e PGPASSWORD` 环境变量透传，杜绝进宿主机 `ps aux` 命令行），才是生产级可用备份。
   - **异构混合架构（TS Fastify 主业务 + C++20 实时网关 & 视频 Worker）实测对照**：50 VU 混合业务压测下 Node/TS + PG16 + Redis 达到 **804.25 RPS**、核心读写 P95 **71.88ms**、RSS **139.6 MB**；C++20 实时网关承载 200 活跃 WebSocket 仅占 **7.715 MiB RSS**、500 次推送纯扇出 P95 **0.15ms**、封禁踢线 **11.41ms**、`SIGTERM` 199 条连接 `27.75ms` 排空并全收 `1001`——验证了「高频 CRUD 用 TS 快迭代 + 长连接/重计算节点下沉 C++20」在 2C2G 预算下的高性价比。
3. **动手验证命令（可在当前 Docker 容器直接执行）**：
   - 实跑真恢复备份并核查归档清单与权限：`pnpm ops:backup && ls -la backups/ && tail -n 1 backups/manifest.jsonl`
   - 实跑核心读写 + Argon2id 压测并观察容器实时内存：`caffeinate -i pnpm perf:core && docker stats --no-stream gravityslice-api-1 gravityslice-realtime-1`
   - 实跑 C++20 网关 200 连接 + `4008`/`4001`/`1001` 验证并查看实时指标：`pnpm test:rt && curl -fsS http://127.0.0.1:8788/metrics`
4. **高频秋招面试追问 + 高分回答框架**：
   - **Q1：为什么不能直接用 `pg_dump` 写目标文件就当备份成功？在 Linux 宿主机脚本里传数据库密码怎么防止被同机其他进程通过 `ps` 窃取？**
     - 框架：第一，直接覆写目标文件遇磁盘满/断流会留下半截坏文件，必须写 `.tmp` 并先做 `pg_restore --list` 与独立临时库全量 `pg_restore` 核对迁移版本及表行数，通过后原子 `mv` + `chmod 600`；第二，Linux 下 `/proc/<pid>/cmdline` 对同机多用户可读，绝不能把密码拼成 `-e PGPASSWORD="$PW"` 暴露在宿主机 `argv` 中，而应先 `export PGPASSWORD` 再仅传 `-e PGPASSWORD`（不带 `=值`）由容器运行时从环境变量继承。
   - **Q2：在 `rt-load.mjs` 里测试 WebSocket 慢消费者断连（4008），为什么服务端写 64KB 不会立刻触发断连，而必须灌入数千条消息？底层发生了什么？**
     - 框架：Linux TCP 存在两端内核缓冲（对端内核 `SO_RCVBUF` + 服务端内核 `SO_SNDBUF`，回环/网桥下动态调优可达数 MB）；客户端调用 `socket.pause()` 仅停止应用层 `read()`，内核仍继续接收并确认数据包直到接收窗口降为 0（TCP Zero Window），随后服务端内核 `SO_SNDBUF` 被填满，`write()` 返回 `EAGAIN`，uWebSockets 才把后续帧积压到用户态缓冲（`getBufferedAmount()`），超过 `kSlowConsumerBytes`（64KB）时主动摘表并排队写出 `4008` Close 帧保护服务端不 OOM。
   - **Q3：登录接口引入了内存硬开销的 Argon2id，高并发突发流量下怎么防止 OOM 或把正常读请求一起拖死？**
     - 框架：识别 CPU/内存密集型计算与普通 I/O 请求的隔离边界——用公平 FIFO 有界信号量将 Argon2id 最大并发限制在 `2`（2C2G 下峰值内存锁定在 `38 MiB`）、队列上限 `16`、超时 `3s`，超限快速失败返回 `429 rate_limited`（不计入用户密码错误次数避免误锁账号），从而保住事件循环响应与主业务读接口 P95（实测 50 VU 混合负载下核心 P95 仅 `71.88ms`、Argon2id P95 `71.26ms`）。

### V1.3-1 · 2C2G 生产容器隔离、Caddy 同域 SigV4 反代、PG 原子配额扣减与跨架构构建（2026-12-02）

1. **必读源码路径（精确到核心片段）**：
   - [deploy/Caddyfile](file:///Users/zy/Personal/引力切片GravitySlice/deploy/Caddyfile#L1-L82) 与 [docker-compose.prod.yml](file:///Users/zy/Personal/引力切片GravitySlice/docker-compose.prod.yml#L1-L210)：仅 `caddy` 暴露 80/443 的内网最小暴露面、`/gs-media/staging/*` 同域 AWS SigV4 保真反代（`PUT/OPTIONS` + `X-Amz-Signature` + 原样 `Host` + 52MB 限流）、7 容器 2C2G 内存限额（`NODE_OPTIONS=--max-old-space-size=256`、`redis 96mb noeviction`、统一 `json-file` 日志轮转）。
   - [server/migrations/0008_v13_launch.sql](file:///Users/zy/Personal/引力切片GravitySlice/server/migrations/0008_v13_launch.sql#L1-L66) 与 [server/src/services/account.service.ts](file:///Users/zy/Personal/引力切片GravitySlice/server/src/services/account.service.ts#L340-L398)：邀请码单条条件更新 `UPDATE invite_codes SET used_count = used_count + 1 WHERE ... used_count < max_uses` + 数据库 `CHECK (used_count <= max_uses)` 防并发超发、防邮箱存在性探测的校验时序与封禁前置校验（`code-v1.2-7` M-3）。
   - [server/src/mailer/index.ts](file:///Users/zy/Personal/引力切片GravitySlice/server/src/mailer/index.ts#L48-L106)、[server/scripts/backup.sh](file:///Users/zy/Personal/引力切片GravitySlice/server/scripts/backup.sh#L1-L185) 与 [scripts/build-push-prod.sh](file:///Users/zy/Personal/引力切片GravitySlice/scripts/build-push-prod.sh#L1-L135)：SMTPS 465 TLS / 587 STARTTLS / Mailpit 三档传输与错误脱敏、零宿主机 Node 的 Ubuntu/macOS 通用真恢复备份、Apple Silicon `docker buildx --platform linux/amd64 --push` 多架构 digest 锁定与构建产物密钥扫描。
2. **核心原理与设计取舍**：
   - **Caddy 同域反代 S3 预签名直传为何绝不能 `handle_path` 剥离前缀**：AWS Signature Version 4 会将 `Host` 头与规范路径（Canonical URI，例如 `/gs-media/staging/xxx.webp`）一并参与 HMAC-SHA256 签名；如果反代改写路径或改写 `Host`，后端 RustFS 验签必报 `SignatureDoesNotMatch`。采用同域 `S3_PUBLIC_ENDPOINT=https://gravityslice.cn` + Caddy 精确匹配 `@s3_staging_upload`（仅 `PUT/OPTIONS` 且含 `X-Amz-Signature`）并原样透传 `Host` 与路径，既零新增 DNS/免跨域预检，又把非 staging 路径与桶列举全部锁死在 `403`。
   - **邀请码「单条条件 `UPDATE` + 事务回滚」vs 「先 `SELECT` 判断再 `UPDATE`」**：并发下 `SELECT used_count` 读到同一旧值会导致两人同时通过检查把 `max_uses=1` 扣成 `2`（典型 TOCTOU 竞态）；在 PostgreSQL 默认 `READ COMMITTED` 下，单条带条件的 `UPDATE ... WHERE used_count < max_uses RETURNING code` 会对目标行加排他行锁，第二个并发事务阻塞等待第一事务提交后重评 `WHERE` 条件并直接返回 0 行（403），配合表级 `CHECK (used_count <= max_uses)` 双保险，且注册事务失败自动归还配额。
   - **防侧信道校验顺序（先验 OTP 再判邀请码与封禁态）**：若在 `sendAuthCode` 或验码前先检查「该邮箱未注册所以缺邀请码」或「该账号已封禁」，未持有邮箱的攻击者即可通过返回错误差异批量枚举全站已注册邮箱与封禁名单；将校验放在 `verifyAndConsumeOtp` 确认邮箱归属之后、游客合并与旧会话吊销之前，同时兼顾防枚举与零脏写。
3. **动手验证命令**：
   - 校验生产编排语法与脚本语法：`GS_ACR_REGISTRY=registry.cn-hongkong.aliyuncs.com/demo GS_PG_USER=u GS_PG_PASSWORD=p GS_AUTH_PEPPER=a GS_OTP_PEPPER=b GS_ENC_KEY=0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef GS_ADMIN_TOKEN=t SMTP_PASS=s GS_S3_ACCESS_KEY=k GS_S3_SECRET_KEY=sk docker compose -f docker-compose.prod.yml config --quiet && bash -n server/scripts/backup.sh scripts/build-push-prod.sh`
   - 运行邀请码并发竞态、仅邮箱开关、M-3 封禁前置与公告/回执/资料重置集成测试：`pnpm exec vitest run --config vitest.api.config.ts tests/api/launch.api.test.ts`
   - 运行零宿主机 Node 逻辑备份与临时库真恢复核验：`pnpm ops:backup`
4. **高频秋招面试追问 + 高分回答框架**：
   - **Q1：在反向代理（Caddy / Nginx）后面部署 S3 兼容对象存储做浏览器预签名直传，最容易踩什么坑？怎么保证直传安全又不暴露整个存储桶？**
     - 框架：核心坑是 **AWS SigV4 对 `Host` 和规范 URI 敏感**——任何 `strip_prefix`/`rewrite` 或修改 `Host` 为内网容器名都会导致 `SignatureDoesNotMatch`；安全上要区分「公私域读」与「临时直传写」：所有业务读图/视频走业务 API 鉴权代理，反代仅对 `staging/*` 前缀放行 `PUT/OPTIONS` 且校验带 `X-Amz-Signature` 与请求体上限（52MB），同时禁止公网访问控制台与桶根目录（恒 403）。
   - **Q2：秒杀或限量邀请码扣减，在 PostgreSQL 里怎么防并发超发？用 Redis 预扣和 PG 条件更新怎么取舍？**
     - 框架：高并发万级 QPS 秒杀适合 Redis Lua 原子预扣 + 异步落库；但像内测邀请码注册这种低中频强一致事务（需要与创建用户、绑定凭证、核销明细同生共死），直接在同一个 PG ACID 事务里执行单条条件更新 `UPDATE invite_codes SET used_count = used_count + 1 WHERE code = $1 AND used_count < max_uses RETURNING code` + `CHECK (used_count <= max_uses)` 最稳——行锁天然串行化同码争抢、注册任一步失败自动回滚归还名额，零 Redis/DB 双写不一致风险。
   - **Q3：在 2C2G 小内存云主机上跑多容器全栈服务（PG + Redis + Node + C++ + 对象存储），如何系统性地防止 OOM 和磁盘打满？**
     - 框架：四层防线：① **硬限额与堆控制**——每个容器设 `mem_limit`、PG 限制 `shared_buffers=128MB` / `max_connections=50`、Redis 设 `maxmemory 96mb`、Node 设 `--max-old-space-size=256` 留原生堆给 Sharp/Argon2id、C++ 视频转码单并发 + `cpus: 1.0`；② **应用层削峰**——Argon2id 并发信号量锁 2（38MiB 峰值）；③ **系统兜底**——宿主机配 2Gi Swap（`vm.swappiness=10`）吸收瞬时毛刺；④ **磁盘防爆**——全容器统一 `json-file` 日志轮转（`10m×3` 压缩）与备份 14 日/8 周自动清理。

### `V1.3-2` 研读卡（云存储 OSS/COS Virtual-Hosted Style SigV4、云端机审容错、零死锁漏斗与轻量化可观测性，2026-12-02）

1. **核心代码文件（带中文设计注释）**：
   - [server/src/storage/s3.ts](file:///Users/zy/Personal/引力切片GravitySlice/server/src/storage/s3.ts#L147-L265) & [server/video-worker/src/sigv4.cpp](file:///Users/zy/Personal/引力切片GravitySlice/server/video-worker/src/sigv4.cpp#L46-L105)：Node 与 C++20 双端 Path-Style / Virtual-Hosted Style S3 适配、`WHEN_REQUIRED` 校验和兼容、`:80`/`:443` 默认端口规范化与 URI 编码一致性、公域 `posts/*`/`videos/*` 白名单 CDN 302 卸载防私域越权；
   - [server/src/moderation/index.ts](file:///Users/zy/Personal/引力切片GravitySlice/server/src/moderation/index.ts#L1-L260)：零 SDK 原生阿里云 Green 2.0（ACS3-HMAC-SHA256）与腾讯云天御 TMS/IMS（TC3-HMAC-SHA256）签名适配、HTTP-200 业务错误防 Fail-Open、`moderation_tasks` 部分唯一索引去重与同目标/关联媒体 `approve` 一致性守卫；
   - [server/src/services/funnel.service.ts](file:///Users/zy/Personal/引力切片GravitySlice/server/src/services/funnel.service.ts#L95-L248)：`R4` 零 PII 日聚合漏斗（`UNNEST ... ORDER BY` 确定性锁序消除 AB-BA 死锁 + `day::text` 消除 `UTC+8` 时区前移）；
   - [server/src/observability/sentry.ts](file:///Users/zy/Personal/引力切片GravitySlice/server/src/observability/sentry.ts#L1-L215) & [server/src/services/suggestSignal.service.ts](file:///Users/zy/Personal/引力切片GravitySlice/server/src/services/suggestSignal.service.ts#L1-L198)：零依赖 Sentry Envelope（深度递归截断 + 复合键/Cookie/Query 脱敏 + 服务端/客户端双独立 20/min 令牌桶）、DeepSeek 零 PII 提示词与确定性 `fallback` 降级。
2. **核心原理与设计取舍**：
   - **为什么 Node `@aws-sdk/client-s3` 和 C++20 `libcurl` 切到阿里云 OSS / 腾讯云 COS 最容易报 `403 SignatureDoesNotMatch`**：三个典型坑——① OSS/COS 要求 Virtual-Hosted Style（`<bucket>.oss-cn-hongkong.aliyuncs.com`）而非 Path-Style；② AWS SDK v3 新版默认开启 `WHEN_SUPPORTED` CRC32 校验和，会把 `x-amz-checksum-crc32` 塞进预签名查询参数导致国内云 S3 网关拒收，必须显式设 `requestChecksumCalculation: 'WHEN_REQUIRED'`；③ C++20 手写 SigV4 时若 `S3_ENDPOINT` 带了 `:443`/`:80`，`libcurl` 在传输层会自动剥离默认端口，签名阶段必须同步规范化 `Host` 并对 `url` 与 `CanonicalURI` 使用完全一致的百分号编码。
   - **PostgreSQL 批量 `INSERT ... SELECT FROM UNNEST(...) ON CONFLICT DO UPDATE` 为什么会产生 AB-BA 死锁（`40P01`）及怎么防**：多个广场推荐流请求并发上报曝光时，若事务 A 按 `('coffee', 'fresh-air')` 顺序锁主键行，事务 B 按 `('fresh-air', 'coffee')` 顺序锁主键行，就会触发经典的循环等待死锁；只需在 `SELECT ... FROM UNNEST(...) ORDER BY u.slice, u.source, u.pers` 强制按主键字典序排序，所有并发事务即以统一全序获取行锁，从数学上消除死锁。
   - **为什么 `SELECT day FROM rec_funnel_daily` 在 `UTC+8` 节点上会出现「日期全部早一天」的幽灵 Bug**：Node `pg` 驱动默认把 PostgreSQL `DATE` 列解析为容器本地时区午夜的 JS `Date` 对象（例如上海/香港 `2026-12-02 00:00:00+08`），再调 `.toISOString().slice(0, 10)` 转成 UTC 就变成 `2026-12-01`；直接在 SQL 层写 `SELECT day::text AS day` 跳过 `Date` 反序列化即可彻底根治。
3. **动手验证命令**：
   - 运行 C++20 `sigv4_test`（含 Virtual-Hosted Style、`:443`/`:80` 端口剥离、path-prefix 与特殊字符编码）：`docker compose up -d --build --wait video-worker`
   - 运行 V1.3-2 脱敏器/CDN 白名单单测与真实容器 API 集成测试：`pnpm exec vitest run tests/unit/v13-2-ops-curation.test.ts && pnpm exec vitest run --config vitest.api.config.ts tests/api/v13-2-ops-curation.api.test.ts`
4. **高频秋招面试追问 + 高分回答框架**：
   - **Q1：高并发批量写入/累加统计表时（如漏斗曝光计数），PostgreSQL `ON CONFLICT DO UPDATE` 会遇到什么并发问题？怎么彻底避免死锁？**
     - 框架：并发事务更新多行相同主键集合时，行锁按 SQL 执行顺序逐行加锁；只要两个事务的更新行顺序相反就会出现 AB-BA 死锁（PG 返回 `40P01`）。工程解法：① 应用层或 SQL `UNNEST` 子查询显式 `ORDER BY <主键列>` 固定全局锁序；② 若写 QPS 进一步升高，可先在 Redis `HINCRBY` 按分钟聚合，再由单消费者定时批量刷入 PG。
   - **Q2：接入第三方云内容审核（或外部大模型 API）时，如何设计超时、故障降级与防绕过机制？**
     - 框架：第一，严防 **Fail-Open 静默放行**——不仅要拦 HTTP 4xx/5xx 和超时（强制 `AbortSignal.timeout`），还要严格校验业务码与必填响应字段（如阿里云 HTTP 200 返回 `Code!=200` 或缺失 `Data`、腾讯云缺失 `Suggestion` 均视为故障）；第二，故障策略按业务风险可配置（默认 `review` 先隐藏入人工复审队列而非直接 500 雪崩，高敏期可切 `block`）；第三，复审 `approve` 恢复内容前必须 `NOT EXISTS` 核验同一帖子及其关联图/视频不存在其他未决或已驳回任务，防止单项放行把违规附图一并放出来。
   - **Q3：为什么在 2C2G 小内存服务和 `<150KB` 首包前端里，宁可手写轻量 Sentry Envelope 也不用官方 `@sentry/node` / `@sentry/browser`？**
     - 框架：官方 SDK 体积重（前端 `+30KB gzip` 直接击穿 `150KB` 预算；后端 monkey-patch 各类模块增加常驻内存与延迟），且国内网络直连 `sentry.io` 常受阻。通过同域 `POST /api/telemetry/client-error`（前端 `<0.2KB`）+ 后端零依赖标准 Sentry Envelope HTTP 上报，把**隐私脱敏（递归深度截断、复合敏感键、坐标/邮箱/手机号/Cookie/Query 抹除）**与**服务端/前端隔离令牌桶（防客户端风暴饿死服务端 500 告警）**全部收口在服务端，兼顾体积、可控性与隐私红线。

### `V1.3-3` 研读卡（PG CHECK 约束幂等迁移、Redis ZSet 指数退避锁、Argon2id 防枚举与全会话踢线，2026-12-03）

1. **必读源码路径**：
   - [server/migrations/0010_v13_3_slice_other.sql](file:///Users/zy/Personal/引力切片GravitySlice/server/migrations/0010_v13_3_slice_other.sql#L1-L95)：`DO $$` 块按 `pg_constraint` 动态查出 5 张表（`signals`/`meet_rooms`/`posts`/`user_meetups`/`rec_funnel_daily`）的 `slice` CHECK 后 `DROP` + `ADD`，可重复执行。
   - [server/src/services/account.service.ts](file:///Users/zy/Personal/引力切片GravitySlice/server/src/services/account.service.ts#L573-L620)：`assertPasswordBackoffAllowed` / `recordPasswordBackoffFailure`——引力号维度 ZSet 滑动窗口（120m）+ IP 维度 Lua 喷洒锁（30 次/15m）；同文件 `setPassword`（L1952）、`loginWithPassword`（L2052）、`resetPassword`（L2107，`gs:rt:kick` 全会话踢线）。
   - [server/src/services/signal.shared.ts](file:///Users/zy/Personal/引力切片GravitySlice/server/src/services/signal.shared.ts#L168-L228)：`requireActiveUser({ write, registered })` 把游客写拦截收敛到一处，`requireRegisteredUser` 允许被禁言的正式用户自清理（删帖/撤回）但拒游客。
2. **核心原理与设计取舍**：
   - **为什么改 CHECK 约束要动态查名字再重建**：`CHECK (slice IN (...))` 不能 `ALTER` 修改，只能删了重建；约束名在不同环境可能是自动生成的（`signals_slice_check` 或历史迁移手写名），硬编码 `DROP CONSTRAINT xxx` 在某台库上会失败。查 `pg_constraint`（`contype='c'` 且定义含 `slice`）拿真实名字再重建，迁移就幂等且跨环境稳定。`ADD CONSTRAINT` 会全表扫描校验旧行，表大时可先 `NOT VALID` 再 `VALIDATE CONSTRAINT`（后者只拿 `SHARE UPDATE EXCLUSIVE` 锁，不阻塞读写）。
   - **指数退避的窗口必须覆盖整条锁定阶梯**：本轮审查 High——5/5/5/15 分钟锁串行走完已是 t=30m，30m 窗口会把前 5 次失败滑出去，计数从 8 掉回 3，30 分钟档永远到不了，等于每半小时白送 2 次无锁尝试。窗口取 120m（> 累计 45m + 第 10 次锁 30m），并用单测按时间轴逐步推进验证第 9、10、11 次与窗口期满解锁。ZSet 以失败时间为 score、`时间:随机串` 为 member（同毫秒不去重），`ZREMRANGEBYSCORE` 清过期 + `PEXPIRE` 兜底回收键。
   - **防账号枚举的三个面**：① 结果面——不存在 / 未设密码 / 密码错一律 `401 引力号或密码错误`，不存在的引力号同样计次上锁；② 时间面——不存在时也跑一次假 Argon2id，响应耗时一致（遗留 M-2：找回密码发码时「存在才 await SMTP」仍有时序差，需改为不阻塞投递）；③ 找回面——发码对任何输入都回中立 `已绑定邮箱或手机号`。
   - **已知取舍**：「先 check 再 record」不是原子操作，锁定临界点上的并发请求可能多放过几次；由 Argon2id 并发信号量（每次 ~19MiB、并发上限 2）天然限速，代价可接受。要严格原子可改成一段 Lua：清过期 → 计数 → 判锁 → 写入。
3. **动手验证命令**：
   - 内存实现时间轴单测：`pnpm exec vitest run tests/unit/password.contract.test.ts`
   - 真 PG + Redis：`pnpm exec vitest run --config vitest.api.config.ts tests/api/password.api.test.ts tests/api/guest-readonly.api.test.ts`
   - 看 ZSet 实况：`docker compose exec redis redis-cli --scan --pattern 'gs:rl:pw_slice:*'` 后 `ZRANGE <key> 0 -1 WITHSCORES`
4. **高频面试追问 + 回答框架**：
   - **Q1：登录失败锁怎么设计才不被撞库、又不被拿来恶意锁别人账号？**
     - 框架：双维度——账号维度指数退避（只延迟不永久封，正确登录即清零，并给验证码登录 / 找回密码兜底，避免被恶意锁死）+ IP 维度跨账号喷洒锁（挡一个 IP 撞很多账号）；窗口要覆盖整条阶梯；失败计数对不存在账号同样生效，防止靠「锁不锁」判断账号是否存在。
   - **Q2：线上给大表加/改 CHECK 约束怎么做才不锁表？**
     - 框架：`ADD CONSTRAINT ... NOT VALID`（只对新写入生效，瞬时拿锁）→ 业务低峰 `VALIDATE CONSTRAINT`（`SHARE UPDATE EXCLUSIVE`，不阻塞 DML）；迁移写成按目录表动态查名的幂等脚本，失败可重跑。
   - **Q3：改密 / 重置密码后，怎么保证其他设备立刻掉线，包括已经建立的 WebSocket？**
     - 框架：会话存在 Redis（不透明 token 的哈希），改密时逐条吊销其他会话、重置时全部吊销；长连接网关不查库，靠 Redis Pub/Sub `gs:rt:kick` 广播踢线 + 网关 60s 踢线墓碑，挡住「踢线和重连同时发生」的竞态。

### `V1.3-4a` 研读卡（Redis HyperLogLog 日活、长格式聚合表、单飞锁防击穿、OTP 只读比对与发码时序侧信道，2026-12-03）

1. **必读源码路径**：
   - [server/src/services/metrics.service.ts](../server/src/services/metrics.service.ts)：`recordActiveUser`（HMAC 后 `PFADD`，进程内当日去重省往返）、`rollupDay`（`pg_advisory_xact_lock` + 删当日非 HLL 行 + 排序 `UNNEST` UPSERT 同事务）、`runRollup`（`SET NX PX` 汇总锁 + 值比对释放）、`buildOverview`（`PFCOUNT` 多键并集求 WAU/MAU）。
   - [server/src/services/trending.service.ts](../server/src/services/trending.service.ts)：三张事件表按 `created_at` 范围 `UNION ALL` 聚合热度、`cached()` 单飞锁 + `:stale` 旧值回退、按查看者用 `visiblePostWhereSql` 复核全局缓存。
   - [server/migrations/0011_v13_4_plaza_metrics.sql](../server/migrations/0011_v13_4_plaza_metrics.sql)：带常量默认值 `ADD COLUMN` 只改目录、窄回填条件、部分索引、`admin_daily_metrics(day, metric, dim)` 长格式、漏斗主键重建。
   - [server/src/redis/client.ts](../server/src/redis/client.ts) `VERIFY_CONSUME_OTP_LUA` 的 `peek` 分支 + [account.service.ts](../server/src/services/account.service.ts) `resetPassword` 三段式与 `sendAuthCode(reset_password)` 后台投递。
2. **核心原理与设计取舍**：
   - **HyperLogLog 做日活**：固定 12KB 左右的寄存器、标准误差约 0.81%，`PFADD` 幂等、`PFCOUNT k1..kn` 直接得到并集基数，WAU/MAU 不用再建去重表；元素先 HMAC 再入集合，HLL 本身不可逆，既不落单人行为流水也无法反查用户。代价：只能计数不能列名单、历史日过了 TTL 无法回补，所以每天把 DAU 快照写进聚合表。
   - **长格式窄表 vs 宽表**：`(day, metric, dim, value)` 新增指标只加行不改表结构，下游 Agent 按 `metric` 取数；代价是读时要在应用层透视。重写当天采用「删 + 批量 UPSERT」同事务，计数下降（删帖）也正确；同一天的多路重算用事务级咨询锁串行，并按 `(metric, dim)` 排序插入，避免两个事务以相反顺序锁行导致 `40P01`。
   - **缓存击穿与单飞**：热点 key 过期瞬间大量请求同时回源会打满小库。`SET key:lock NX PX` 只放一个请求回源，其余读 1h 的旧值副本；缓存内容做成与查看者无关的全局候选，个体差异（拉黑、举报）在响应前用一条按 id 的 SQL 复核，兼顾命中率与正确性。
   - **发码时序侧信道**：同一接口「账号存在才 await SMTP」会让响应耗时差几百毫秒，攻击者据此枚举账号。改为后台投递（`void send().catch(log)`）、IP 限频前置；剩余的毫秒级差来自命中时多查两次库，后续合成一条 JOIN 并让不存在分支也跑一次 Lua 对齐。
   - **OTP 先比对后消费**：业务校验（新密码不能等于引力号、冷静期）若放在消费之后会误毁验证码；若放在比对之前又会变成「无需验证码即可探测邮箱对应哪个引力号」的枚举口。Lua `peek` 模式比对成功不删、失败照常计次，于是只有持码人能看到业务提示，最后再原子消费，并发下只有一个请求成功。
3. **动手验证命令**：
   - `pnpm exec vitest run --config vitest.api.config.ts tests/api/v13-4-plaza-metrics.api.test.ts`（含慢邮件时序、M-1 不毁码、HLL 日活与城市并桶）
   - `docker compose exec redis redis-cli --scan --pattern 'gs:m:dau:*'` 后 `PFCOUNT <key>`；`docker compose exec redis redis-cli GET gs:trend:v1:global`
   - `docker compose exec -T postgres psql -U gravityslice -d gravityslice -c "SELECT * FROM admin_daily_metrics ORDER BY day DESC, metric LIMIT 20"`
4. **高频面试追问 + 回答框架**：
   - **Q1：日活、周活、月活怎么低成本统计？为什么不用 `SELECT count(DISTINCT user_id)` 扫访问日志？**
     - 框架：日志表要落每个用户每次访问，体积与隐私成本都高；Redis HLL 每天一个键、几 KB、`PFCOUNT` 多键并集直接得 WAU/MAU，误差 <1% 对运营大屏足够；需要精确值或名单的场景才用 Bitmap（按用户自增 id 置位）或离线数仓。
   - **Q2：缓存击穿、穿透、雪崩分别是什么，各怎么防？**
     - 框架：击穿 = 单个热点 key 过期瞬间大量回源 → 互斥锁 / 单飞 + 旧值兜底；穿透 = 查不存在的数据绕过缓存 → 缓存空值 / 布隆过滤器；雪崩 = 大量 key 同时过期或缓存宕机 → TTL 加随机抖动、多级缓存、熔断降级。本项目热榜用 `SET NX PX` 单飞 + 1h 旧值副本。
   - **Q3：「找回密码」接口怎么做到不泄露账号是否存在？**
     - 框架：结果面统一回包；时间面不在请求路径上等外部 I/O（邮件后台投递）、命中与否查询次数对齐、限频在查库前；流程面验证码校验先于任何账号相关的业务提示（先比对不消费），失败统一「验证码错误或已过期」。

### `V1.3-4c` 研读卡（零停机外的「短停写」迁移发版、Compose profile 陷阱、前向兼容回滚与自绘 SVG 预算，2026-12-03）

1. **必读源码 / 文档**：`docs/DEPLOY.md` §8（升级发版清单）、`docker-compose.prod.yml` rustfs 段（`profiles: ['local-s3']`）、`server/migrations/0009`–`0011`、`server/src/migrate.ts`（advisory lock + 每文件单事务）、`src/admin/overviewLib.ts`、`tests/unit/bundle-budget.test.ts`（静态 + 动态 import 口径）。
2. **原理与取舍**：
   - **短停写迁移**：先 `stop api video-worker` 再 `run --rm --no-deps api node server/dist/migrate.mjs`，迁移成功才 `up`；比「新 api 启动时自动迁移」多一步，但迁移失败时不会让容器陷入重启循环，旧 TAG 可原样拉起。迁移每文件一个事务 + `pg_advisory_lock` 防多实例并发迁移。
   - **前向兼容 = 回滚只回镜像不回 schema**：新增列一律带默认值或可空、新表不被旧代码引用，旧镜像跑在新 schema 上不报错；DDL 回滚（`DROP COLUMN`）会丢新数据，不做。
   - **Compose profile 没有默认值**：服务加了 `profiles` 后，`.env` 不写 `COMPOSE_PROFILES` 时该服务不会被创建 / 更新，`--remove-orphans` 还会把旧容器当孤儿删掉（具名卷不受影响）。上线前用 `config --services` 断言服务在编排内，并把镜像锁到 digest，避免 `:latest` 拉到新版读旧数据卷。
   - **自绘 SVG 而非图表库**：几何（折线断点、`niceMax` 取整、柱宽）放纯函数单测，文字放 HTML 避免 `preserveAspectRatio="none"` 拉伸字形，`vector-effect: non-scaling-stroke` 保线宽；后台独占包含懒块 ≈31KB（ECharts 精简版也要数百 KB）。
3. **动手验证命令**：
   - `ssh gs-hk "cd /opt/gravityslice && docker compose -f docker-compose.prod.yml config --services"`（确认含 rustfs）
   - `docker compose exec -T postgres psql -U gravityslice -d gravityslice -c "SELECT name FROM schema_migrations ORDER BY name"`（表名以 `migrate.ts` 为准）
   - `pnpm exec vitest run tests/unit/bundle-budget.test.ts tests/unit/admin-overview.test.ts`
4. **高频面试追问 + 回答框架**：
   - **Q1：带数据库迁移的发版怎么做到可回滚？** 框架：expand → migrate → contract 三段式；本次只做 expand（加列 / 加表 / 加索引），代码兼容新旧两种 schema，回滚只换镜像；破坏性变更（删列、改类型）拆到后续版本、确认无旧代码引用后再做。
   - **Q2：发版前要备份什么、怎么确认备份可用？** 框架：逻辑备份 `pg_dump -Fc` + 临时库真恢复核验（`restore_check ok`），对象存储卷做只读 tar 冷备，旧前端产物保留一份；备份拉到异地，不信任「有文件 = 能恢复」。
   - **Q3：为什么区分「首屏包」和「独占包（含懒块）」两个预算？** 框架：首屏决定首次可交互时间，懒块决定总下载与缓存失效面；只看首屏会把体积藏进懒块，只看总量会惩罚合理拆包，两个口径各设上限才能约束。

### `V1.3-5` 研读卡（短信防轰炸三层滑窗、按「收件人」而非「输入写法」限频、外发失败的冷却一致性与 mock 安全边界，2026-12-03）

1. **必读源码 / 文档**：`server/src/redis/client.ts` `SLIDING_WINDOW_LUA`（ZSET 滑窗：`ZREMRANGEBYSCORE` 淘汰 → `ZCARD` → `consume` 超限返回 -1）、`server/src/services/account.service.ts` `assertSmsIpBudget` / `sendSmsWithinBudget` / `sendAuthCode` reset 分支 / `resetPassword` 开头、`server/src/sms/index.ts`（`Promise.race` 超时 + `clearTimeout`、动态 import SDK）、`server/src/config.ts` `onlyLoopbackOrigins`、`reviews/code-v1.3-5.md` H-1。
2. **原理与取舍**：
   - **三层限频各管一种攻击**：同号码 Lua（60 秒冷却 + 小时 10 条）防「盯着一个人轰炸」；单 IP 小时上限防「一个出口轮换大量号码」刷量；全站 24 小时熔断防「分布式耗费用」。第三层是费用保险丝，超额返回 `unavailable` 引导改用邮箱，而不是让账单失控。
   - **限频键必须按「真正被打扰的对象」派生**（H-1 教训）：登录按号码哈希、找回密码按「引力号 / 号码」输入写法分桶，同一手机号经三条入口能收 3 倍短信。修法是在**唯一的外发出口**按收件号码 HMAC 再限一层，而不是在每个入口打补丁。
   - **ZSET 滑窗 vs INCR 固定窗**：固定窗在窗口边界可瞬间放过 2 倍流量；滑窗精确但每次占一个成员（内存 O(N)），短信量级（每键 ≤ 几十）可忽略。成员只用「时间戳 + 随机串」，键名经 HMAC(pepper) 脱敏，Redis 里没有明文 IP 和号码。
   - **限频顺序本身是侧信道**：IP 限频放在账号查找 / 冲突检查之前，429 就与账号是否存在无关；找回密码在通道开放时**无条件**消耗 IP 额度。外发不 `await`（后台投递），超限静默丢弃，响应耗时与内容都不变。
   - **外发失败时的状态一致性**：服务端先生成验证码并占用冷却、后外发；外发失败不回滚冷却（防被利用来绕过冷却），前端收到 `unavailable` 同步 60 秒倒计时并保留输入框——超时类失败短信仍可能到达，验证码 5 分钟内有效。
   - **mock 的安全边界看「谁能访问」而非 `NODE_ENV`**：本机 Docker 栈也跑 `production`，用「`GS_ALLOWED_ORIGINS` 全为回环」判定，公网域名一律拒绝启动 mock，避免验证码写日志的模式误上线。
3. **动手验证命令**：
   - `pnpm exec vitest run --config vitest.api.config.ts tests/api/sms-login.api.test.ts`（9 例，含 H-1 跨入口回归：修复前 19 条、修复后 ≤10）
   - `docker compose exec -T redis redis-cli --scan --pattern 'gs:rl:sms_*'`，再 `ZRANGE <key> 0 -1 WITHSCORES` 看成员不含号码
   - `curl -s localhost:8787/api/config/public`（`SMS_MODE=off` 时只给 `["email"]`）
4. **高频面试追问 + 回答框架**：
   - **Q1：如何设计短信验证码防刷？** 框架：按「目标 / 来源 / 全局」三个维度分层限频 + 图形 / 人机验证兜底；目标维度按收件人归一化；全局做费用熔断与告警；所有键脱敏。
   - **Q2：滑动窗口限流有几种实现？各自代价？** 框架：固定窗计数（INCR+EXPIRE，边界突刺）、滑动日志（ZSET，精确但 O(N) 内存）、滑动窗口计数（两个固定窗加权近似）、令牌桶 / 漏桶（平滑突发）；用 Lua 保证「淘汰 + 计数 + 写入」原子。
   - **Q3：防账号枚举时，限频本身会不会泄露信息？** 框架：会——429 与 200 的先后、耗时、是否触发外发都可能是侧信道；做法是限频前置于查找、对存在 / 不存在走同样的 Redis 操作与同样的响应、外发异步化；残余风险（如本轮记录的跨用途 60 秒窗口差异）要量化并受上层 IP 额度约束。

### `V1.3-6b` 研读卡（开放注册防刷：IPv6 /64 分桶、免费额度日帽熔断与 80% 告警、唯一外发出口，2026-12-04）

1. **必读源码**：`server/src/security/ipBucket.ts`（IP 归一化分桶）、`server/src/services/account.service.ts` 的 `sendEmailWithinBudget` / `warnDailyBudgetOnce`（邮件唯一出口 + 日帽 + 告警）、`tests/api/register-abuse.api.test.ts`（8 例）。
2. **原理与取舍**：
   - **IPv6 按 /64 计数**：运营商通常给一户整段 /64（2^64 个地址），按单地址限频等于不限；IPv4 原样返回保证旧键不变、升级不重置窗口；`::ffff:a.b.c.d` 映射地址还原为 IPv4，避免双栈监听下同一客户端落两个桶。分桶结果只作 HMAC 输入，Redis 键与日志不落明文 IP。
   - **唯一外发出口**：登录 / 注册 / 找回 / 绑定四个入口的发信全部经 `sendEmailWithinBudget`，限额只在一处实现，新增入口不会漏计——这是审查 H-1「邮箱无单 IP 限额与全站日帽」的根治方式，而不是在每个路由各补一份。
   - **日帽 = 费用熔断**：Resend 免费层 100 封/日，日帽 90 留余量给运维；超额返回 `unavailable`（与外发失败同口径，不泄露「是被熔断」），用量首次过 80% 只告警一次（Redis `SET … PX 24h NX` 标记，24 小时内只打一次 `email_daily_budget_80pct`），避免日志风暴。
   - **注册额度同计游客升级**：`upgradeGuestAccount` 也算一次注册，否则「先 ensure 游客再升级」可绕过单 IP 每日注册上限。
3. **动手验证命令**：
   - `env -u ALIBABA_CLOUD_ACCESS_KEY_ID -u ALIBABA_CLOUD_ACCESS_KEY_SECRET -u ALI_SMS_SIGN_NAME -u ALI_SMS_TEMPLATE_CODE SMS_MODE=off pnpm exec vitest run --config vitest.api.config.ts tests/api/register-abuse.api.test.ts`
   - `docker compose exec -T redis redis-cli --scan --pattern 'gs:rl:*'`，确认键名中无明文 IP / 邮箱
4. **高频面试追问 + 回答框架**：
   - **Q1：IPv6 下按 IP 限流有什么坑？** 框架：地址空间巨大、用户整段分配 → 按前缀（/64，必要时 /56、/48 多级）聚合；处理 IPv4-mapped 与 zone id；注意 CGNAT 下 IPv4 反而多人共享，限额不能太紧。
   - **Q2：第三方计费通道怎么防被刷爆？** 框架：来源维度（IP 段）+ 目标维度（收件人）+ 全局日帽三层；全局帽做熔断并分级告警；统一出口集中计量；超限响应与正常失败同形，避免给攻击者反馈。
   - **Q3：限额计数先扣还是后扣？** 框架：先扣防并发穿透但会被「连点重发」白耗（本轮记为遗留 L-1）；后扣体验好但并发下可超额；常见折中是先扣 + 同地址冷却命中时不扣，或用 Lua 把「冷却判断 + 扣减」放进同一原子操作。

### `V1.4-5` 研读卡（PostgreSQL 部分索引 + `FOR UPDATE SKIP LOCKED` 有界清理、Redis 分布式锁防重入、公开最小 DTO 与双层鉴权防线，2026-12-07）

1. **必读源码**：
   - `server/migrations/0012_v14_5_guest_cleanup.sql`（部分索引 `idx_users_guest_cleanup`）
   - `server/src/services/account.service.ts` 的 `purgeExpiredGuests`（有界批量扫描 + `FOR UPDATE SKIP LOCKED` + 原子 `DELETE ... WHERE is_registered = false AND status = 'guest'` + 事务外吊销 Redis 会话与清 S3）
   - `server/src/app.ts`（每小时清理定时器的 Redis `SET ... PX 300000 NX` 分布式锁）
   - `server/src/routes/helpers.ts` + `server/src/services/signal.shared.ts`（Redis 会话层 + DB 层双层 `isRegistered` 门禁）
   - `server/src/services/plaza.service.ts` 的 `getPublicPostPreview` + `server/src/routes/plaza.ts`（D1 公开单帖最小 DTO、IPv6 `/64` 滑窗 60/min 限频与 `private, no-store`）
   - `tests/api/guest-readonly.api.test.ts`（5 例端到端契约与并发保护验证）
2. **原理与取舍**：
   - **部分索引（Partial Index）**：正式产品中 99%+ 行都是 `is_registered = true`，全表建 `(updated_at)` 索引既膨胀空间又拖慢常规更新；加 `WHERE is_registered = false AND is_demo = false AND status = 'guest'` 后索引只覆盖待清理的极少量历史游客，清理完索引自然趋近于零，写放大几乎为零。
   - **单行短事务 + `FOR UPDATE SKIP LOCKED` + 原子删行条件**：不用一条大 `DELETE` 锁全表（避免长事务阻塞线上登录/注册）；逐条在短事务中用 `FOR UPDATE SKIP LOCKED` 跳过正被「存量游客登录并入 / 原地升级」锁住的行，且 `DELETE` 语句自身再次带上 `WHERE is_registered = false AND is_demo = false AND status = 'guest'`，即使极端并发下该行刚转正也零误删。
   - **事务边界与外部副作用解耦**：先在 DB 事务内收集媒体 Key 并删行提交，再在事务外吊销 Redis 会话与删 S3 对象——避免对象存储慢请求拉长 PG 行锁持有时间，也不会因事务回滚把还在用的图片误删。
   - **双层鉴权 + 最小公开 DTO**：Redis 会话层（`requireReadSession`/`requireWriteSession`）快速拦掉历史游客免打 DB，DB 层（`requireActiveUser`）兜底防 Redis 与 DB 状态漂移；D1 分享落地单独开 `GET /api/public/posts/:id`，绝不复用完整 `PostView` 再前端隐藏，从服务端 DTO 源头掐断 `authorId`/`sliceId`/坐标/评论泄露。
3. **动手验证命令**：
   - `env -u ALIBABA_CLOUD_ACCESS_KEY_ID -u ALIBABA_CLOUD_ACCESS_KEY_SECRET -u ALI_SMS_SIGN_NAME -u ALI_SMS_TEMPLATE_CODE SMS_MODE=off pnpm exec vitest run --config vitest.api.config.ts tests/api/guest-readonly.api.test.ts`
   - `docker compose exec -T postgres psql -U gs -d gravityslice -c "\d+ users"`（核验 `idx_users_guest_cleanup` 部分索引定义）
4. **高频面试追问 + 回答框架**：
   - **Q1：PostgreSQL 定期清理过期数据，怎么避免锁表、长事务和并发误删？** 框架：部分索引缩小扫描面 + `LIMIT` 有界分批 + `FOR UPDATE SKIP LOCKED` 避开活跃事务行 + 删行 `WHERE` 带业务终态前置条件 + 外部 I/O（Redis/S3）放事务提交后执行（若要零泄漏配补偿表/定时孤儿扫描）。
   - **Q2：Redis `SET NX PX` 分布式锁有什么坑？怎么正确释放？** 框架：① 单点 TTL 续期/超时问题（任务超 TTL 会被并发重入）；② 释放锁不能直接 `DEL`，也不能非原子 `GET + DEL`（本轮 `code-v1.4-5` M-2 已指明，应用 Lua 脚本原子比对随机 UUID token 后再 `DEL`）；③ 关键金融一致性不能仅靠 Redis 锁，需 DB 侧幂等/原子条件兜底。
   - **Q3：取消游客访问后，如何兼顾站外分享链接打开率与最小权限安全边界？** 框架：前后端路由守卫默认全拒（deny-by-default）+ 仅对单帖落地开独立只读接口与独立最小 DTO + 统一 404 防内容存在性探测 + IP 段限频防爬取 + `Cache-Control: private, no-store` 防公共代理缓存残留 + 登录后经 `sanitizeReturnTo` 安全回跳原帖。


### `V1.4-6a` 研读卡（Redis Lua 原子锁释放、防枚举双阶段滑窗限流、PG 关联权限隔离与 `post_mentions` 通知去重部分索引，2026-12-07）

1. **必读源码**：
   - [server/src/redis/client.ts](file:///Users/zy/Personal/引力切片GravitySlice/server/src/redis/client.ts#L240-L250) + [server/src/app.ts](file:///Users/zy/Personal/引力切片GravitySlice/server/src/app.ts#L314-L333) + [server/src/services/metrics.service.ts](file:///Users/zy/Personal/引力切片GravitySlice/server/src/services/metrics.service.ts#L298-L302) + [server/src/services/trending.service.ts](file:///Users/zy/Personal/引力切片GravitySlice/server/src/services/trending.service.ts#L86-L106)：通用 `RELEASE_LOCK_LUA`（`gsReleaseLock`）+ `crypto.randomUUID()` 令牌原子 compare-and-del。
   - [server/src/services/media.service.ts](file:///Users/zy/Personal/引力切片GravitySlice/server/src/services/media.service.ts#L457-L535) & [L795-L925](file:///Users/zy/Personal/引力切片GravitySlice/server/src/services/media.service.ts#L795-L925)：公域媒体 6 处读回查询 `LEFT JOIN posts` + `LEFT JOIN users` + `NOT EXISTS (admin_penalties ban)` 联动校验，头像（`post_id IS NULL`）与帖子媒体清晰分流。
   - [server/src/services/account.service.ts](file:///Users/zy/Personal/引力切片GravitySlice/server/src/services/account.service.ts#L360-L470) & [L1315-L1570](file:///Users/zy/Personal/引力切片GravitySlice/server/src/services/account.service.ts#L1315-L1570)：只读 `check` + 冲突/签发 `consume` 解耦 IP 额度与 60s 目标冷却、全站日帽前置检查、邮件真实收件地址盲索引小时限流、事务内 `!raceOwner` 后扣注册额度。
   - [server/migrations/0013_v14_6_post_mentions.sql](file:///Users/zy/Personal/引力切片GravitySlice/server/migrations/0013_v14_6_post_mentions.sql) + [server/src/services/plaza.shared.ts](file:///Users/zy/Personal/引力切片GravitySlice/server/src/services/plaza.shared.ts#L550-L645) + [server/src/services/notification.shared.ts](file:///Users/zy/Personal/引力切片GravitySlice/server/src/services/notification.shared.ts#L198-L234) + [server/src/services/social.shared.ts](file:///Users/zy/Personal/引力切片GravitySlice/server/src/services/social.shared.ts#L45-L108)：`post_mentions` 联合主键 + `idx_notifications_post_mention_dedupe` 部分索引防编辑刷屏，及 `computeSocialCounts` `visible_buddies` CTE 跟随 `hide_follow_lists` 归零防侧信道。
   - [tests/api/v14-6a.api.test.ts](file:///Users/zy/Personal/引力切片GravitySlice/tests/api/v14-6a.api.test.ts)：真容器覆盖锁原子性、封禁媒体 404 + 旧会话拦截、发码冷却/日帽/跨入口、搭子数隐私与发帖 `@` 提及全链路。
2. **原理与取舍**：
   - **Redis Lua `GET == ARGV[1] ? DEL : 0` vs 应用层 `GET + DEL`**：`GET` 与 `DEL` 是两条独立 RTT 命令；若持锁进程在两者之间发生 GC 停顿或网络抖动且锁刚好过期被实例 B 抢占，旧进程的 `DEL` 会误删实例 B 的新锁导致双实例并发。用 `crypto.randomUUID()` 防预测 + Lua 在 Redis 单线程事件循环内原子比对并删除，彻底消除释放阶段的 TOCTOU。
   - **防枚举与用户体验的限流顺序平衡**：如果把单 IP `consume` 放在所有校验前，真实用户在 60s 冷却内连点重发就会白耗 IP 额度；若直接把 IP 检查挪到冲突检查之后，攻击者又能无限借 `upgrade/bind` 的 `conflict` 报错枚举已注册账号。采用「冲突前只读 `check`（满额即 429 守住防枚举）+ 命中 `conflict` 时 `consume` + 命中目标 60s 冷却时不扣 IP 额度 + 发码成功再 `consume`」，同时在 `gsIssueOtp` 之前先只读核对全站日帽，消除「先报通道繁忙、60s 内再点又报发送太频繁」的矛盾。
   - **公域媒体直链与权限收敛**：只过滤帖子 `auto_hidden = false` 会漏掉「作者被封禁或进入注销冷静期但名下帖子未逐篇置隐藏」的窗口，持有历史 UUID 仍可直链拉图；在 6 处附着媒体查询统一补上 `LEFT JOIN users` + `NOT EXISTS (admin_penalties active ban)`，与 D1 单帖预览保持完全一致的可见性口径。
   - **复用 `notifications.kind = 'mention'` + 部分索引防编辑刷屏**：发帖提及用 `kind = 'mention' AND comment_id IS NULL` 零改动兼容现有 `notifications_kind_check` 与免打扰分组；配合仅覆盖帖子提及行的窄部分索引 `idx_notifications_post_mention_dedupe`，24h 编辑删掉再加回同一人时 `O(log N)` 判重跳过，既避免表膨胀又杜绝刷屏。
3. **动手验证命令**：
   - `env -u ALIBABA_CLOUD_ACCESS_KEY_ID -u ALIBABA_CLOUD_ACCESS_KEY_SECRET -u ALI_SMS_SIGN_NAME -u ALI_SMS_TEMPLATE_CODE SMS_MODE=off pnpm exec vitest run --config vitest.api.config.ts tests/api/v14-6a.api.test.ts`
   - `docker compose exec -T postgres psql -U gs -d gravityslice -c "\d+ post_mentions" -c "\di+ idx_notifications_post_mention_dedupe"`
4. **高频面试追问 + 回答框架**：
   - **Q1：用 Redis `SET NX PX` 实现分布式锁，客户端释放锁时为什么必须用 Lua 脚本而不能写 `if (get(k) == token) del(k)`？** 框架：`get` 与 `del` 非原子，存在典型 TOCTOU 窗口（锁在 `get` 返回后恰好过期并被另一节点重新加锁，旧节点紧接着 `del` 删掉的是新节点的锁），必须用 CSPRNG 随机令牌 + Lua 单线程原子 compare-and-del；同时锁超时重入还需配合续期（Watchdog）或业务层 DB 幂等/行锁（如 `FOR UPDATE SKIP LOCKED`）兜底。
   - **Q2：发验证码接口既要防「借冲突报错枚举已注册账号」，又要避免真实用户 60s 内连点重发把 IP 额度耗光，怎么设计校验顺序？** 框架：把限流拆成「只读 `check`」和「原子 `consume`」——入口最前先 `check` IP 额度（已满统一 429，不暴露任何存在性分支），命中冲突分支前 `consume` 一次计入探测成本，而正常进入目标 60s 冷却被拦时不扣 IP 额度，真正签发成功才 `consume`；如要连并发穿透也归零，可进一步把 IP 滑窗检查与目标冷却合并进单个 Redis Lua 脚本。
   - **Q3：为什么「隐藏关注列表」这种隐私开关要在服务端直接把敏感衍生计数（如搭子数）归零，而不是只靠前端隐藏 UI？** 框架：前端隐藏只防普通浏览，任何打开 DevTools / 抓包或直调 `/api/social/counts`、`/api/users/:handle` 的请求仍能拿到真实数字，构成隐私侧信道；隐私边界必须在数据层/服务层统一收口（后端归零 + 前端隐藏展示），确保前后端零越权暴露。


### `V1.4-6b` 研读卡（Redis 发码并发回滚补偿、PG `post_mentions` 读时封禁/冷静期过滤与无序集合幂等编辑，2026-12-07）

1. **必读源码**：
   - [server/src/services/account.service.ts](file:///Users/zy/Personal/引力切片GravitySlice/server/src/services/account.service.ts#L1506-L1545)：`sendAuthCode` 并发越过只读 `check` 触发 `consumeIpBudget()` 拒绝后，立即原子回滚 `otpCoolUnconsumedKey`、`otpCoolPurposeKey`、`challengeRedisKey` 与 `ZREM otpHourlyKey` 成员（收口 `code-v1.4-6a` M-1）。
   - [server/src/services/plaza.shared.ts](file:///Users/zy/Personal/引力切片GravitySlice/server/src/services/plaza.shared.ts#L546-L586)：`loadPostMentionsMap` 读时追加 `u.status = 'active'` 与 `NOT EXISTS (admin_penalties active ban)`，全仓 4 处 `buildPostView` 调用点统一透传注入时钟 `nowIso`（收口 `code-v1.4-6a` M-2）。
   - [server/src/services/plaza.service.ts](file:///Users/zy/Personal/引力切片GravitySlice/server/src/services/plaza.service.ts#L985-L1008)：`editPost` 在 `FOR UPDATE` 行锁事务内对 `post_mentions` 改为无序 `Set` 等价比对，消除同秒 `created_at` 按 UUID 排序导致的误判变更与误扣 `edit_count`（收口 `code-v1.4-6a` L-2）。
2. **原理与取舍**：
   - **两段式限流（只读 `check` → `gsIssueOtp` → `consumeIpBudget`）的补偿回滚 vs 单大 Lua 合并**：把 IP 滑窗、目标 60s 冷却、目标小时窗合并进单个超大 Lua 脚本在 Redis Cluster 下会跨 slot 报错，而在单实例下拆成两段式便于按用途复用独立限流原语；唯一代价是极窄并发窗口可能穿透只读 `check`，在 `consumeIpBudget()` 捕获拒绝后立刻 `DEL` 刚写入的冷却/OTP 并 `ZREM` 本次 `otpMember`，即可在零跨 key 耦合的前提下避免误锁无辜目标邮箱/手机号 60 秒。
   - **关联表读时状态二次过滤（写时校验 + 读时过滤双重防线）**：`post_mentions` 仅在发帖/编辑写时校验目标用户是正常活跃态，无法预知发帖数天后目标用户被封禁或进入注销冷静期；在批量 `JOIN users` 读回时复用 `u.status = 'active'` 与 `NOT EXISTS (admin_penalties ban)`（走 `idx_admin_penalties_active_user` 部分唯一索引），让历史帖的被提及人列表实时收敛，与公域媒体和评论提及保持同一隐私口径。
   - **无序集合幂等比对（`Set`）vs 有序数组逐项比对**：关系库同事务批量插入共享同一时间戳 `nowIso` 时，`ORDER BY created_at ASC, mentioned_user_id ASC` 会按 UUID 字典序重排；若编辑接口按数组下标逐项比对，前端按原始顺序重提交未改动数据会误判变更并消耗有限编辑次数；对本质无序的关联集合（如 `@` 提及、标签）始终用 `Set` 判等才能保证真正的幂等性。
3. **动手验证命令**：
   - `env -u ALIBABA_CLOUD_ACCESS_KEY_ID -u ALIBABA_CLOUD_ACCESS_KEY_SECRET -u ALI_SMS_SIGN_NAME -u ALI_SMS_TEMPLATE_CODE SMS_MODE=off pnpm exec vitest run --config vitest.api.config.ts tests/api/v14-6a.api.test.ts`
   - `pnpm test tests/unit/v14-6b.test.ts tests/unit/bundle-budget.test.ts`
4. **高频面试追问 + 回答框架**：
   - **Q1：在 Redis 限流中把「检查」和「扣减」拆成两步会出现并发穿透，除了合并成单个 Lua 脚本，还有哪些工程兜底手段？** 框架：① 在 Redis Cluster 跨 slot 无法单 Lua 覆盖多 Key 时，常用「前置只读快筛 + 核心资源写入 + 后置配额扣减失败时精确补偿回滚（按本次唯一 `member` `ZREM` + `DEL`）」，注意绝不能粗暴 `DEL` 整个滑窗 ZSet 以免抹掉历史计数；② 对关键账务或防超发场景则由 PG 事务内原子条件更新兜底。
   - **Q2：社交产品里「发帖 `@` 某人」后，对方后续拉黑、注销或被封禁，为什么不能只靠删表触发器清理，还必须在读路径做二次过滤？** 框架：临时封禁有 `ends_at` 自动到期、注销有 7 天冷静期可撤销、解除拉黑或申诉解封后历史合法内容需要可追溯；如果在写/处罚时硬删 `post_mentions` 会导致解封/撤销注销后数据永久丢失，而在读路径用窄部分索引做 `u.status = 'active'` + `NOT EXISTS (ban/blocks)` 既实时阻断暴露，又支持状态可逆恢复。


### 视频模块全平台格式、60 分钟长视频与 C++20 提速升级研读卡（O(1) 流式 ISO-BMFF 审计、H.264 SEI 剥离快速重封装与长任务背压，2026-12-08）

1. **必读源码**：
   - [server/video-worker/src/mp4_privacy.cpp](file:///Users/zy/Personal/引力切片GravitySlice/server/video-worker/src/mp4_privacy.cpp#L207-L403)：基于 POSIX `pread`/`pwrite` + RAII `UniqueFd` 的流式 `scanMp4PrivacyFile` 与 `neutralizeMp4MetadataFile`（按盒头步进跳过 `mdat`、64 KiB 恒定缓冲清零、非 `vide/soun` `mdia/hdlr` 轨道拦截、`gpso`/`cmov`/`gps ` 不可中和拒收）。
   - [server/video-worker/src/ffmpeg_cmd.cpp](file:///Users/zy/Personal/引力切片GravitySlice/server/video-worker/src/ffmpeg_cmd.cpp#L80-L330)：单次 `ffprobe` 解析（跳过 `attached_pic`、Display Matrix 旋转校正、`max(videoDur, formatDur)` 与 `std::llround` 浮点上界防 UB）、`canFastRemuxVideo`/`buildRemuxArgs`（`-c:v copy -bsf:v filter_units=remove_types=6 -map_metadata -1 -map_metadata:s -1`）与 `buildTranscodeArgs`（`-preset superfast -fps_mode vfr -ar 44100`）。
   - [server/video-worker/src/worker.cpp](file:///Users/zy/Personal/引力切片GravitySlice/server/video-worker/src/worker.cpp#L165-L370)：快速重封装失败自动无缝回退全量转码、封面抽帧失败回退 0ms、成品 `int32` 体积守卫、`std::jthread` 并行上传成品与封面（内部 `try/catch` 防 `std::terminate`）、启动清扫孤儿目录与 `claimIdleMs = timeoutSec + 1500s` 对齐。
2. **原理与取舍**：
   - **O(1) `pread/pwrite` 流式盒子遍历 vs 全文件 `std::vector<std::byte>` 读入内存**：MP4 中 `mdat`（压缩音视频帧）占文件 99.9% 体积，隐私元数据集中在文件头尾仅数十 KB 的 `moov/udta/meta/uuid`。将 60 分钟（~1 GiB）视频整文件读入内存会立刻触发 512 MiB 容器 OOM；改用 `pread` 只读 8/16B 盒头并直接 `offset += boxSize` 跨过 `mdat`、按 64 KiB 块原地 `pwrite` 覆写 `free` + 零字节，既保证 100% 不偏移 `stco/co64`，又将内存复杂度从 `O(FileSize)` 降到 `O(1)`、审计耗时压到 `< 2ms`。
   - **智能两级处理（Fast Remux + SEI BSF vs 总是软编 `libx264`）**：90%+ 手机与桌面导出的视频本就是 8-bit `h264/yuv420p`；无脑全量软编单线程处理 60 分钟视频需要 20–40 分钟。快速通道通过 `-c:v copy` 零重编码提速 50–300 倍，但绝不以牺牲隐私为代价——叠加 `-dn -sn`、`-map_metadata -1 -map_metadata:s -1` 与 `-bsf:v filter_units=remove_types=6` 剥离无人机/相机嵌入码流的 H.264 SEI（NAL type 6），并经流式 `mp4_privacy` 二次复检；任何非兼容码流（HEVC/HDR/VP9/AV1/AVI/WMV/FLV/3GP/4K）或封装异常自动回退 `libx264 -preset superfast` 兼容转码。
   - **Redis Stream `XAUTOCLAIM` 窗口与客户端自适应轮询对齐**：长视频最坏链路为「S3 下载 600s + remux 回退 300s + 转码 1800s + 上传 600s」，若 `claimIdleMs` 小于最坏耗时，多副本部署下会被其它 Worker 误判崩溃而提前抢单覆盖对象；将 `claimIdleMs` 对齐为 `timeoutSec + 1500s`，同时前端改用 `250ms → 600ms → 1500ms` 自适应轮询，既让快速通道亚秒级返回，又避免长视频轮询打爆 API。
3. **动手验证命令**：
   - 真实容器全平台多格式（Windows AVI / MKV HEVC+Opus+GPS / Apple MOV HEVC+ISO6709 / Android 3GP / 75s 长视频）集成实测：`env -u ALIBABA_CLOUD_ACCESS_KEY_ID -u ALIBABA_CLOUD_ACCESS_KEY_SECRET -u ALI_SMS_SIGN_NAME -u ALI_SMS_TEMPLATE_CODE SMS_MODE=off pnpm exec vitest run --config vitest.api.config.ts tests/api/media-video.api.test.ts`
   - C++20 ASan + UBSan + LSan 零泄漏与防 UB 核验：`docker run --rm gravityslice-video-worker:build-base sh -c 'cmake -S . -B /build-asan -G Ninja -DCMAKE_BUILD_TYPE=Debug -DGS_SANITIZE=address -DGS_DEPS_DIR=/opt/gs-deps && cmake --build /build-asan && ASAN_OPTIONS=detect_leaks=1:halt_on_error=1 UBSAN_OPTIONS=print_stacktrace=1:halt_on_error=1 ctest --test-dir /build-asan --output-on-failure'`
   - 观察容器内 `mode=remux` / `mode=transcode` 真实日志：`docker compose logs --tail=20 video-worker`
4. **高频面试追问 + 回答框架**：
   - **Q1：如何在 512 MiB 内存限制的 C++ 容器里安全审计 1 GiB+ MP4 文件并剥离 GPS，而不会 OOM 或破坏播放？** 框架：利用 ISO-BMFF 盒式树结构（`size32/size64 + FourCC`）与 POSIX `pread/pwrite`，遍历顶层与容器盒时对 `mdat` 直接 `offset += boxSize` O(1) 跳过；违禁盒（`udta/meta/uuid`）原地改写为等长 `free` 并用 64 KiB 固定缓冲区清零，总文件长度与 `stco/co64` 块偏移零变动；同时对无法安全中和的 `cmov`/`gps `/`gpso` 与非 `vide/soun` 轨道直接拒收。
   - **Q2：用 `ffmpeg -c:v copy` 给视频转码提速 100 倍，为什么不能只加 `-map_metadata -1`？可能漏掉哪些隐私数据？** 框架：存在三处隐蔽泄露面——① `-map_metadata -1` 只禁全局元数据拷贝，必须补 `-map_metadata:s -1` 清除流级元数据（如 `handler_name`）；② `-dn -sn` 必须显式丢弃 GPS 定时数据轨（如 `gpmd`/`tmcd`）和字幕轨；③ 无人机/运动相机常把 GPS 写进 H.264 码流 SEI（NAL type 6），`mdat` 不被容器扫描器解析，必须叠加 `-bsf:v filter_units=remove_types=6` 在零重编码前提下把 SEI 单元从码流中剔除。
   - **Q3：在多副本 Redis Stream 消费组里，遇到耗时波动极大的长任务（0.2 秒到 30 分钟），怎么设计 `XAUTOCLAIM`、重试上限与防死循环？** 框架：① `XAUTOCLAIM` 闲置阈值必须覆盖单任务最坏全链路耗时（含下载/回退/转码/上传），或结合异步心跳续期；② 毒丸任务计数不能只放进程内存，必须读 `XPENDING` 持久化的 `times_delivered` 跨 OOM 重启计数，超过 3 次写 `failed` 并 `XACK`；③ 下游入库端（结果消费者）必须对数值做表字段边界校验（如 PG `int32`），防止单条异常回执抛 SQL `22003` 导致结果流无限重试。


### C++20 `video-worker` 并发与无栈协程架构升级研读卡（手写有界线程池、`counting_semaphore` 快慢隔离、对称转移无栈协程与 Redis 连接隔离，2026-12-08）

1. **必读源码**：
   - [server/video-worker/src/thread_pool.hpp](file:///Users/zy/Personal/引力切片GravitySlice/server/video-worker/src/thread_pool.hpp) & [server/video-worker/src/thread_pool.cpp](file:///Users/zy/Personal/引力切片GravitySlice/server/video-worker/src/thread_pool.cpp)：`std::jthread` + `std::stop_token` + `std::condition_variable_any` 有界线程池（`post` 阻塞背压与取消接力唤醒 `notFullCv_` 防丢失唤醒、`tryPost` 快速拒绝、`submit` 经 `std::packaged_task` 透传异常、`shutdownMu_` 串行化并发停机与声明逆序析构）。
   - [server/video-worker/src/coro_task.hpp](file:///Users/zy/Personal/引力切片GravitySlice/server/video-worker/src/coro_task.hpp)：零依赖无栈协程 `Task<T>` / `Task<void>`（`FinalTransferAwaiter` 对称转移、`operator co_await() &&` 右值独占防二次 await 与空句柄 UB 守卫）、`scheduleOn(ThreadPool&, stop_token)`、`whenAll(Task<A>, Task<B>)`（无锁原子倒计数栅栏 `WhenAllLatch{remaining=3}`，`memory_order_acq_rel`）与非阻塞顶层启动器 `spawnTask`（先拷贝回调再自销毁帧）。
   - [server/video-worker/src/semaphore_guard.hpp](file:///Users/zy/Personal/引力切片GravitySlice/server/video-worker/src/semaphore_guard.hpp) & [server/video-worker/src/worker.cpp](file:///Users/zy/Personal/引力切片GravitySlice/server/video-worker/src/worker.cpp)：`acquireSemaphoreInterruptible`（`try_acquire_for` + 二次 `stop_token` 检查 + RAII `release()`）、`inFlightSem`（`GS_VID_WORKERS`）+ `transcodeSem`（`GS_VID_MAX_TRANSCODE`）两级隔离、`RedisResultDispatcher` 独立写连接（单 `Command` 原子绑定 `XADD`+`XACK` 与 `resultSent` 幂等重试）、`VideoWorker::run` 严格析构逆序声明（`pool` 置末）与 `coroMsgId`/`callbackMsgId` 拆分防求值顺序未定义。
   - [server/video-worker/src/s3_client.cpp](file:///Users/zy/Personal/引力切片GravitySlice/server/video-worker/src/s3_client.cpp)（L56-L196）：`CURLOPT_XFERINFOFUNCTION` 响应 `std::stop_token` 毫秒级中止大视频传输，以及 Linux `"wbe"` / `"rbe"`（`O_CLOEXEC`）防并发 `fork()` 继承临时文件 fd。
   - [server/video-worker/tests/thread_pool_test.cpp](file:///Users/zy/Personal/引力切片GravitySlice/server/video-worker/tests/thread_pool_test.cpp)、[coro_task_test.cpp](file:///Users/zy/Personal/引力切片GravitySlice/server/video-worker/tests/coro_task_test.cpp)、[lane_isolation_test.cpp](file:///Users/zy/Personal/引力切片GravitySlice/server/video-worker/tests/lane_isolation_test.cpp)。
2. **原理与取舍**：
   - **有界任务队列 + `inFlightSem` 拉流背压 vs 无界队列提前拉空 Redis Stream**：视频任务每个都要落盘 `/tmp` 临时文件（最高 1 GiB）；若无界队列把 Stream 里的任务全拉进内存排队，既会在容器崩溃时造成大面积 PEL 悬挂，又会把 512 MiB 容器内存与 `/tmp` 撑爆。主循环先拿 `inFlightSem`（= `GS_VID_WORKERS`）再 `XREADGROUP`，把待处理队列留在 Redis Stream 而不是 Worker 堆里，同时线程池内部队列容量设为 `workerSlots * 16`，确保 `whenAll` 内部嵌套 `post` 两个上传子任务绝不会因队满自死锁。
   - **双层 `std::counting_semaphore` 快慢隔离 vs 单一全局并发锁**：仅用 `GS_VID_WORKERS=2` 跑多线程转码会把 2C 容器 CPU 瞬间打满并 OOM；仅用单线程又会让 1 个 60 分钟慢转码堵死后面所有 0.3 秒 Fast Remux。拆成 `inFlightSem=2`（控在途数与 `/tmp`）与 `transcodeSem=1`（仅包裹 `libx264` 软编阶段，离开作用域即刻归还，绝不跨 `co_await` 持有），让慢任务在软编时快任务照常完成下载→Remux→流式隐私审计→`whenAll` 并发上传；`claimIdleMs` 同步乘以 `ceil(workerSlots / transcodeSlots)` 防止排队等锁的慢任务被提前 `XAUTOCLAIM`。
   - **为什么无栈协程 `final_suspend` 必须用对称转移（Symmetric Transfer）且不能在工作线程上 `syncWait`**：① 若在 `final_suspend` 里直接调 `continuation.resume()`，每层链式 `co_await` 都会叠加一层 C++ 调用栈，数万次迭代必然 Stack Overflow；返回 `std::coroutine_handle<>` 让编译器生成尾调用跳转（Symmetric Transfer），栈深恒为 `O(1)`（`coro_task_test` 实测 20,000 层零溢栈）。② 若把顶层协程用 `syncWait` 阻塞跑在工作线程上，当 `GS_VID_WORKERS=1` 且内部 `co_await whenAll(uploadA, uploadB)` 把两个子任务投回同一线程池时，唯一工作线程死等子任务完成、子任务排队等唯一工作线程释放，立刻自死锁；改用非阻塞 `spawnTask` 后，`co_await whenAll` 真正挂起协程让出工作线程，即便 `GS_VID_WORKERS=1` 也零死锁。
   - **独立 `RedisResultDispatcher` 写连接 + 单 `Command` 原子 `XADD`/`XACK`**：`sw::redis::Redis` 底层 `hiredis` 单连接非线程安全，严禁多线程共享；把所有写回执收敛到单写线程既免锁又避开主消费循环 `XREADGROUP BLOCK 1000ms` 的回执延迟。更重要的是审查 H1 揭示的陷阱：不能把 `XADD` 和 `XACK` 拆成两条独立 `Command`，否则 Redis 瞬断导致 `XADD` 重试丢弃后下一条 `XACK` 成功会把视频永久锁死在 `processing`；合为单 `Command` + `bool resultSent` 保证「`XADD` 失败绝不 `XACK`，`XADD` 成功而 `XACK` 瞬断重试绝不重复写结果流」。
   - **多线程 + `fork()` 与 C++20 细节陷阱（本轮对抗审实战教训）**：① 局部对象按声明逆序析构，线程池 `pool` 必须声明在它引用的 `dispatcher/semaphores/tracker` **之后**，否则异常栈展开先销毁原语后 join 线程直接 UAF（H2）；② 函数实参求值顺序在 C++20 中未指明，GCC 右向左求值，同一调用里一个参数读 `x` 另一个参数 `std::move(x)` 会导致移后读取空串（H3）；③ 多线程并发 `fork()`/`execvp()` 时 `std::fopen` 必须带 Linux `"e"`（`O_CLOEXEC`），防临时视频 fd 被 `ffmpeg` 继承拖延磁盘释放（L3）。
3. **动手验证命令**：
   - 构建并运行 C++20 ASan + UBSan + LSan 全部 8 套单元测试（含 `thread_pool_test`、`coro_task_test`、`lane_isolation_test`）：
     `docker build --target asan --build-arg APT_MIRROR=http://mirrors.aliyun.com -t gravityslice-video-worker:asan ./server/video-worker && docker run --rm --user 0 --entrypoint ctest gravityslice-video-worker:asan --test-dir /build-asan --output-on-failure`
   - 用 ASan 镜像真容器跑端到端多格式视频转码与零泄漏验证：
     `env -u ALIBABA_CLOUD_ACCESS_KEY_ID -u ALIBABA_CLOUD_ACCESS_KEY_SECRET -u ALI_SMS_SIGN_NAME -u ALI_SMS_TEMPLATE_CODE SMS_MODE=off GS_VIDEO_WORKER_IMAGE=gravityslice-video-worker:asan pnpm vitest run --config vitest.api.config.ts tests/api/media-video.api.test.ts`
   - 核验本机并发 Worker 启动参数与 Redis Stream PEL 零悬挂：
     `docker compose logs --tail=10 video-worker && docker compose exec -T redis redis-cli XINFO GROUPS gs:vid:jobs`
4. **高频秋招面试追问 + 高分回答框架**：
   - **Q1：手写 C++20 线程池时，用 `std::jthread` + `std::condition_variable_any` 相比 C++11 `std::thread` + `std::condition_variable` 有哪些优势？有界队列背压在多生产者取消场景下容易踩什么坑？**
     - 框架：① `std::jthread` 析构自动 `request_stop()` + `join()` 杜绝忘记 `join` 触发 `std::terminate` 或 `detach` 悬空引用；`condition_variable_any::wait(lock, stop_token, pred)` 把调用方取消信号与队列状态合一等待，停机或取消可毫秒级唤醒脱困。② 经典两坑：一是多线程并发调 `shutdown()` 若无独立 `shutdownMu_` 会竞争遍历 `workers_` 或提前返回未 join 完；二是队列满有多个生产者阻塞在 `notFullCv_` 时，若被 `notify_one()` 唤醒的生产者恰好因 `callerStop` 取消直接返回，必须检查 `queue_.size() < maxQueueSize_` 并接力补发一次 `notFullCv_.notify_one()`，否则其余等待生产者会发生丢失唤醒死等。
   - **Q2：C++20 无栈协程的 `Task<T>` 为什么需要 `final_suspend` 对称转移？自己实现 `whenAll(Task<A>, Task<B>)` 怎么保证无锁、真并发且单侧异常不悬空不泄漏？**
     - 框架：① 无栈协程把状态保存在堆分配的协程帧中，普通 `continuation.resume()` 是递归调用，长链循环 `co_await` 会爆栈；`final_suspend` 的 `await_suspend` 返回 `std::coroutine_handle<>` 触发编译器尾调用对称转移，栈空间恒为 `O(1)`。② `whenAll` 用初值为 `3`（2 个分支 + 启动者自身）的 `std::atomic<int>` 栅栏（`fetch_sub(1, std::memory_order_acq_rel) == 1`）：启动者先启动 `branchA` 与 `branchB`（各自 `co_await scheduleOn(pool)` 真正并行执行），再由启动者自身扣减 1，最后一个到达者通过对称转移唤醒父协程——既无锁又避免子任务同步完成时过早恢复；任何分支抛异常都捕获存进 `std::exception_ptr`，等另一分支也到达栅栏后统一由父协程重抛，双方协程帧由 RAII 析构，ASan/LSan 零泄漏。
   - **Q3：为什么在单线程 `GS_VID_WORKERS=1` 的线程池里，协程里 `co_await whenAll(subA, subB)` 不会死锁，而用 `std::future::get()` 或 `syncWait` 就会死锁？**
     - 框架：线程池死锁的根因是「**占着工作线程同步阻塞等同一池里的子任务**」：`std::future::get()` 阻塞的是操作系统线程，唯一线程被占死，子任务永远排不到执行；而无栈协程经非阻塞 `spawnTask` 启动后，遇到 `co_await whenAll` 只是保存极小的状态帧并返回，把操作系统线程归还给线程池继续执行 `subA` 和 `subB`，两者完成后通过原子栅栏恢复父协程帧继续执行，从根源消灭线程饥饿死锁。

### `VW-1` 研读卡（手写 epoll Reactor + C++20 协程 I/O awaiter：LT+ONESHOT、四路 CAS 只唤醒一次、DEL 先于 close、pidfd 与恢复线程选择，2026-12-09）

1. **必读源码（精确到行）**：
   - [server/video-worker/src/io_reactor.hpp](../server/video-worker/src/io_reactor.hpp)：`IoWaitStatus`/`IoWaitResult`，`detail::IoWaitOp` 的状态机 `Idle→Armed→Done`（或 `Idle→CancelEarly`），`IoWaitAwaiter`（放在协程帧里，不可移动），`IoReactor::waitReadable`（调用约定：遇到非自身触发的 Cancelled 时只做清理）。
   - [server/video-worker/src/io_reactor.cpp](../server/video-worker/src/io_reactor.cpp)：
     - L21 `CancelOnStop`：只做 CAS，赢了就转交；
     - L61 awaiter 析构：先在不持锁时 `stopCb_.reset()`，再 `abandon`；
     - L83 `await_suspend`：先挂 `stop_callback` 再 `arm`，`arm` 之后不再碰成员；
     - L103 构造：`epoll_create1(EPOLL_CLOEXEC)` + `eventfd`，以 LT 常驻注册；
     - L144 `arm`：锁内依次 CAS、`EPOLL_CTL_ADD`（ONESHOT）、登记 deadline，若成为最早的 deadline 就唤醒循环；
     - L188 `detachLocked`：DEL 先于 close；
     - L195 `cancelArmed`：处理 `loopExited_` 兜底；
     - L229 `dispatch`：`tryPost`，失败退化为阻塞 `post`，被拒时以 Cancelled 就地恢复；
     - L259 `loop`：按 id 查表丢弃过期事件、deadline 有序集合、停机清扫。
   - [server/video-worker/src/process.cpp](../server/video-worker/src/process.cpp)：
     - L75 `spawnChild`：同步版和协程版共用 fork/exec 红线；
     - L179 `openPidfd`：`syscall(SYS_pidfd_open)` 及其降级；
     - L284 `runProcessAsync`：每次唤醒都无条件「读到 EAGAIN + `waitpid(WNOHANG)`」，SIGTERM 之后摘掉 stop_token；
     - L380 具名 awaiter（规避 GCC 12 缺陷）。
   - [server/video-worker/src/worker.cpp](../server/video-worker/src/worker.cpp)：
     - L366 `runChild`：reactor 与 blocking 的唯一分流点；
     - L654–L688 声明顺序 `… tracker → reactor → pool → reactorStopper` 及理由；
     - L866 显式停机 `waitAllDone → reactor.stop → pool.shutdown`。
   - 测试：[io_reactor_test.cpp](../server/video-worker/tests/io_reactor_test.cpp)（L233 三方竞态 ×10,000、L288 登记前/中取消 ×5,000、L377 挂起中被 destroy）；[process_async_test.cpp](../server/video-worker/tests/process_async_test.cpp)（L229 核心指标）。
2. **原理与取舍**：
   - **LT + ONESHOT vs ET**：ET 只在「状态变化」那一刻报一次。如果数据在 `EPOLL_CTL_ADD` 之前就已经进了管道，可能永远等不到这条边沿，而且 ET 要求每次都把数据读到 EAGAIN，否则就丢事件。本方案是「每次 co_await 注册一次、触发一次就注销」：ONESHOT 保证同一挂起点不会被重复唤醒，LT 保证注册前已就绪的数据也能立即报告；协程恢复后本来就会把非阻塞管道读到 EAGAIN，所以不需要 ET 的「必须读空」约束。代价是每次等待多两次 `epoll_ctl`；在子进程这种秒级粒度上可以忽略。
   - **只唤醒一次的竞态**：同一个挂起点可能同时被四方唤醒：fd 就绪（Reactor 线程）、deadline 到期（Reactor 线程）、`request_stop`（任意线程）、Reactor 停机。只靠「从 map 里 erase」不够，因为取消回调不在锁内。用 `atomic<uint8_t>` 做 `compare_exchange(Armed→Done)`，唯一胜者负责 DEL、摘除和投递，输家什么都不做。另外两个细节：① 同一批 `epoll_wait` 结果里可能有已经被前面事件拿走的 token，所以 `data.u64` 存的是 id 而不是裸指针，按 id 查表查不到就丢弃，避免 UAF；② `stop_callback` 在构造时如果已经 `stop_requested`，会同步执行回调，这时状态还是 Idle，所以要有 `CancelEarly` 这个终态，让 `arm()` 的 CAS 失败、协程不挂起。
   - **DEL 先于 close**：epoll 的兴趣列表挂在「打开文件描述（file description）」上，不是挂在 fd 号上。如果某个 fd 被 dup 过或被 fork 继承过，close 掉其中一个号并不会让注册消失，事件会继续带着旧的 `data` 冒出来，进而唤醒一个已经销毁的协程帧。所以所有胜者路径和析构路径都先 `EPOLL_CTL_DEL`，协程恢复之后才 close。
   - **pidfd vs SIGCHLD / signalfd**：SIGCHLD 处理器是进程级全局状态，处理器里只能调 async-signal-safe 函数，还会和其他组件抢子进程通知；signalfd 要求全进程（所有线程）屏蔽 SIGCHLD，ffmpeg 子进程还会继承这个掩码。pidfd（Linux 5.3+）把「这个子进程退出了」变成一个可以 epoll 的 fd，作用域只限自己的子进程，天生 `O_CLOEXEC`。拿不到时（ENOSYS、seccomp）降级为每 100ms 探测一次 waitpid。
   - **为什么恢复到线程池而不是在 Reactor 线程上恢复**：Reactor 只有一个线程。如果在它上面直接 `h.resume()`，协程会一路跑完 MP4 审计和 S3 上传（可能几分钟），这段时间所有其他协程的就绪和超时都没人处理，等于又退回了阻塞模型。所以 Reactor 只做「判定 + 投递」。投递被拒（线程池已停机）时只能就地恢复，并传入 Cancelled，让协程只执行清理代码、把帧销毁，而不是永远挂起泄漏。
   - **Reactor vs Proactor（io_uring）**：Reactor 通知的是「可以读了」，由你自己去读；Proactor 通知的是「已经帮你读完了」。io_uring 能把读写和 waitid 都提交成异步操作，系统调用更少，但内核要求 5.1+，而且有 seccomp 和安全面的顾虑（不少容器平台默认禁用）。我们等的是「子进程管道 + 退出」，粒度在秒级，Reactor 已经消除了全部空转，io_uring 留作非目标。
   - **和网关里 uWS 的「库 Reactor」对照**：`V1.2-5` 网关用 uWebSockets 自带的 epoll 事件循环，业务回调就运行在循环线程上，必须短小、不能阻塞，这是单线程 Reactor 模型。VW-1 是「Reactor 只负责等待，续体回到线程池」的混合模型，适合续体很重的场景。两者的共同点是：循环线程上绝不能做阻塞操作。
3. **动手验证命令**：
   - 单测（Release / ASan）：`docker build --target build -t gs-video-worker-check server/video-worker`、`docker build --target asan -t gs-video-worker-asan server/video-worker`
   - 基准：`docker run --rm gs-video-worker-check sh -c 'for m in blocking reactor; do /build/io_bench $m 1 8 0.3; done'`（约 2.6s 对比约 0.30s）
   - 空转唤醒对比：`docker run --rm --cap-add SYS_PTRACE --security-opt seccomp=unconfined gs-video-worker-check sh -c 'apt-get update >/dev/null && apt-get install -y strace >/dev/null && for m in blocking reactor; do strace -f -c -e trace=ppoll,epoll_pwait,wait4 /build/io_bench $m 1 4 2; done'`（ppoll 80 → 0，wait4 86 → 8，epoll_pwait 4）
   - 回滚演练：`GS_VID_IO_MODE=blocking docker compose up -d --wait video-worker && docker compose logs video-worker | grep io_mode`
   - TSan（可选，aarch64 需关 ASLR）：`cmake -DGS_SANITIZE=thread -DGS_BUILD_WORKER=OFF … && setarch $(uname -m) -R ./io_reactor_test`
4. **高频秋招面试追问 + 高分回答框架**：
   - **Q1：在协程里直接调用一个阻塞函数（比如 `waitpid`、同步 `read`、`sleep`）会怎样？你的协程和线程池到底是什么关系？**
     - 框架：① 无栈协程只是一个「能在 `co_await` 处保存状态、之后再继续执行的函数」，它运行在哪个 OS 线程上，取决于是谁调用了 `resume()`。阻塞调用会把这个 OS 线程整个卡住，协程并不会因此自动让出线程。VW-1 之前的代码就是这种情况：`handleJobCoro` 是协程，但 `runProcess` 在池线程里 poll 和 sleep，1 个线程同一时间只能等 1 个子进程（实测 8 个 `sleep 0.3` 需要 2.6s）。② 线程池是「执行者」，协程是「可挂起的任务」；Reactor 负责把「等待」从执行者手里拿走。`co_await` 让协程挂起，线程立刻回池去跑别的任务；fd 就绪时 Reactor 把 `h.resume` 投回线程池，由任意一个空闲线程接着执行（恢复后可能换了线程，所以不能跨 co_await 持有线程亲和资源，比如 `std::mutex`；可以持有信号量）。结果：1 线程并发 8 个子进程只需 0.30s。③ 如果真的必须调用阻塞 API，要么把它丢到专用的阻塞线程池（类似 Rust 的 `spawn_blocking`），要么把它改造成 fd 加 awaiter（pidfd 就是把 `waitpid` 改造成 fd 的例子）。
   - **Q2：你的 awaiter 怎么保证不会被双重 resume，也不会泄漏？讲一个你真遇到的竞态。**
     - 框架：先讲四路竞争 + 一次 CAS 的状态机（见上文），再讲三个细节：① `stop_callback` 构造时可能同步执行回调，需要 `CancelEarly` 状态；② `await_suspend` 一旦让协程变得可被恢复，就不能再碰 `this`，所以 `arm()` 是最后一步，返回值是之前就算好的；③ `stop_callback` 析构时会等待正在执行的回调结束，而回调里要拿 Reactor 的锁，所以必须在不持锁时析构，否则会死锁。真实踩坑：GCC 12 在 `co_await f(cond ? std::stop_token{} : tok)` 里把三元产生的临时量析构了两次，ASan 报 heap-use-after-free（stop_state 的引用计数被多减一次）；把 awaiter 落成具名变量后解决。验证手段：ASan 下 1 万次三方竞态加 5 千次「登记前/中取消」，TSan 0 告警。
   - **Q3：epoll 的 LT 和 ET 怎么选？为什么 close 之前要先 `EPOLL_CTL_DEL`？Reactor 和 Proactor 有什么区别？**
     - 框架：LT 和 ET 的取舍见上文（本场景是「一次性等待」，LT + ONESHOT 最稳）；DEL 的原因是 epoll 跟踪的是 open file description（dup、fork 会让 close 不等于注销）；Reactor 和 Proactor 的区别是「通知可读」与「通知已读完」，再对比 epoll 和 io_uring，以及 uWS（循环线程跑回调）和 VW-1（循环线程只投递）两种模型，最后用 strace 数据收尾：ppoll 从 80 次降到 0 次，墙钟从 8.06s 降到 2.01s。

### `V-AgentReviewer` 运行时对照 spike 研读卡（PG 同事务 checkpoint、租约 + fencing、CAS 审批与「至少一次」语义，2026-12-10）

1. **必读源码路径**：
   - [server/src/agent/spike-runtime/a-selfbuilt/runtime.ts](../server/src/agent/spike-runtime/a-selfbuilt/runtime.ts)：`drive` 认领租约（`UPDATE … WHERE lease_until < now() OR lease_owner = 我 RETURNING`）；`runNode` 先 fencing UPDATE（`lease_owner = 我 AND step_count = 期望值`）再写 `agent_steps`，副作用节点与本步 checkpoint 同一事务；`resume` 用 `SELECT … FOR UPDATE` + 状态 CAS 让并发审批只有一个成功。
   - [server/src/agent/spike-runtime/b-langgraph/audit-graph.ts](../server/src/agent/spike-runtime/b-langgraph/audit-graph.ts)：同一张图的 LangGraph 版，对照 `interrupt()` 恢复时节点从头重跑、审计双写的位置。
   - [server/src/agent/spike-runtime/scenarios/run.ts](../server/src/agent/spike-runtime/scenarios/run.ts)：子进程 `SIGKILL` 注入、拨时钟、两进程并发审批、慢 worker 与回收器；报告见 [reports/agent-runtime-spike.md](../reports/agent-runtime-spike.md)。
2. **原理与取舍**：
   - **持久执行只能做到「至少一次」**：外部调用（Jev / Xing）不能放进数据库事务，调用返回后、checkpoint 提交前崩溃，这个节点一定会重跑。能保证的只有「已提交的节点不重跑」。所以副作用要么和 checkpoint 同事务（只适用于写本库的副作用），要么带幂等键。
   - **一份状态 vs 两份状态**：checkpoint 和审计记录写在同一个事务里，崩溃时要么都在、要么都不在。分开写（LangGraph 的 `lg.*` 加我们的 `agent_steps`）就一定存在「一份写了、另一份没写」的窗口，重跑后两份记录各说各话（spike S3：同一节点有两条理由不同的审计行）。
   - **租约必须配 fencing**：只有租约时，被判定死亡的慢 worker 醒来后仍会提交，把别人的进度覆盖掉。fencing 让每次提交都带上「我仍持有租约 + 期望的 step_count」条件，迟到的提交影响 0 行，直接回滚。顺序很关键：spike 第一版先 INSERT 后 fencing，迟到提交撞主键被当成普通错误重试，又付费调了一次 Xing。
   - **人工审批是一次 CAS**：`waiting_human → queued` 只能成功一次。LangGraph 开源版对同一 thread 的并发 `Command({resume})` 不加锁，spike 实测 15/15 轮两个审批都执行，6/15 轮实际生效的处置与最终 State 相反。
3. **动手验证命令**：`cd server/src/agent/spike-runtime && pnpm install --ignore-workspace && pnpm spike`（需要本机 Docker PG）；`pnpm exec tsx scenarios/bench.ts`；结果在 `spike-results.json`。
4. **高频秋招面试追问 + 高分回答框架**：
   - **Q1：你们的 Agent 工作流崩溃恢复能做到 exactly-once 吗？**
     - 框架：先纠正说法：持久执行在节点粒度上是「至少一次」，LangGraph、Temporal 都是这样。再讲怎么把「至少一次执行」变成「恰好一次生效」：写本库的副作用和 checkpoint 放进同一事务；外部副作用用由持久状态派生的幂等键（`runId:hide`）；付费模型调用接受重跑，并把原始响应落库，供回放评测使用。最后用 spike 的 S2–S4 数据收尾。
   - **Q2：为什么不用 LangGraph？**
     - 框架：先说清框架替你做了什么（图执行循环、checkpoint、interrupt / resume、流式输出），以及没做什么（投递、租约、并发审批、副作用原子性、审计）。审计场景最看重「执行状态 = 审计记录只有一份」，用 S3 / S5 / S7 三个实测反例说明。最后说明什么条件下会回到 LangGraph：图数量多、需要子图或并行、拆成多实例独立服务。
   - **Q3：租约和 fencing token 是什么关系？**
     - 框架：租约回答「现在谁该干活」，fencing 回答「这次写入还算不算数」。两者缺一不可，因为 GC 停顿、网络分区都会让一个 worker 以为自己还活着。可以类比 Kafka 的 epoch、ZooKeeper 的 zxid，以及 Martin Kleppmann 对 Redlock 的批评。spike 里 fencing token 就是 `step_count`。


### V-AgentReviewer Stage 2 Step 2 · PG 16 脱敏视图、`security_barrier` 与最小权限只读角色 `gs_agent_ro`（2026-12-14）

1. **必读源码路径（精确到核心片段）**：
   - [server/migrations/0014_agent.sql](../server/migrations/0014_agent.sql#L51-L195)：5 张 `agent_*` 核心表与索引（`agent_runs` 含 `initial_state_json` 与公域 `target_type` 白名单、`agent_steps` 含 `raw_json` / `start_seq`、`agent_proposals` `(run_id, kind)` 唯一索引、`agent_breaker_events` `(run_id) WHERE kind = 'hide'` 部分唯一索引与无外键不可变审计设计）。
   - [server/migrations/0014_agent.sql](../server/migrations/0014_agent.sql#L198-L558)：`pgcrypto`、`SET search_path = pg_catalog` 的 `gs_agent_assert_salt()` / `gs_agent_author_ref(uuid)`、5 个 `WITH (security_barrier = true)` 脱敏视图（含 `InitPlan` 空表 fail-closed 与 30 天先聚合 `LEFT JOIN` 消 N+1）及 `gs_agent_ro` 最小权限收敛。
   - [server/src/app.ts](../server/src/app.ts#L94-L205) & [server/src/observability/sentry.ts](../server/src/observability/sentry.ts#L22-L62)：Pino 3 层路径脱敏与 Sentry 环境变量键 + PG 连接串凭据正则脱敏。
   - [tests/api/agent-schema.api.test.ts](../tests/api/agent-schema.api.test.ts#L596-L718)：独立 `gs_agent_ro` 真连接、`BEGIN READ WRITE` 下 `42501` 攻击验证与连接池复用空盐拦截回归测试。
2. **核心原理与设计取舍**：
   - **视图 owner-definer 权限 + `security_barrier = true` vs 直接授表权限 / `security_invoker`**：PG 默认视图以 owner 权限访问底层表，因此只给 `gs_agent_ro` 授予 5 个视图的 `SELECT` 即可在数据库内核层彻底阻断对业务表与 `agent_*` 表的访问；叠加 `WITH (security_barrier = true)` 阻止查询优化器把调用方外层 `WHERE` 谓词下推到视图内层过滤（如 `target_type IN ('post','comment','signal')`、`is_demo = false`）之前，杜绝利用除零/类型转换报错探测私域行的侧信道。
   - **运行时事务盐 + `InitPlan` 空表 fail-closed + 连接池复用空盐守卫**：盐值只存在 `GS_AGENT_AUTHOR_SALT` 环境变量，通过 `SET LOCAL app.agent_author_salt` 按事务注入，永不落库；把 `gs_agent_assert_salt()` 写成 `WHERE (SELECT public.gs_agent_assert_salt())` 触发 PG `InitPlan`（每条查询扫描前无条件执行 1 次），同时解决「底层表 0 行时跳过 `SELECT` 列表投影导致未设盐静默通过」和「PG 连接池复用时前一个事务 `SET LOCAL` 提交后自定义 GUC 回退为空串 `''` 绕过 `42704`」两大隐蔽生产坑。
   - **封死 `PUBLIC` 隐式 `TEMP` 权限与 `search_path` 劫持**：PG 的 `NOINHERIT` **不会**阻断角色继承 `PUBLIC`，且 `default_transaction_read_only = on` 属于 `USERSET`（只读连接可执行 `BEGIN READ WRITE` 绕过）；必须显式 `REVOKE TEMP ON DATABASE ... FROM PUBLIC`、`REVOKE CREATE ON SCHEMA public FROM PUBLIC`，同时给视图调用的函数锁死 `SET search_path = pg_catalog`，才能从根源封死 `pg_temp.current_setting(...)` 阴影函数劫持。
   - **先按 30 天时间窗聚合再 `LEFT JOIN` + 安全 UUID 强转**：`v_agent_author_compliance` 先把近 30 天极少数 `actioned` 举报和 `rejected` / `confirmed` 记录聚合成小结果集再 `LEFT JOIN users`，避免在 `security_barrier` 下对每个用户触发 N+1 相关子查询；并用 `CASE WHEN ar.target_id ~* '<uuid>' THEN ar.target_id::uuid END` 同时命中主键索引并防止脏 `target_id` 抛出 `22P02`。
3. **动手验证命令（可在当前 Docker PG 容器直接执行）**：
   - 查看 `0014_agent.sql` 生成的 5 张表、5 个视图与 `security_barrier` 选项：`docker compose exec -T postgres psql -U gravityslice -d gravityslice_test -c "\dt agent_*" -c "\dv v_agent_*" -c "SELECT relname, reloptions FROM pg_class WHERE relname LIKE 'v_agent_%' ORDER BY relname;"`
   - 验证 `v_agent_public_posts` 的 `InitPlan` 空表 fail-closed 与执行计划：`docker compose exec -T postgres psql -U gravityslice -d gravityslice_test -c "BEGIN; SET LOCAL app.agent_author_salt = 'demo-salt'; EXPLAIN (COSTS OFF) SELECT * FROM v_agent_public_posts ORDER BY created_at DESC LIMIT 10; ROLLBACK;"`
   - 跑完整真 PG 权限与脱敏边界测试：`env -u ALIBABA_CLOUD_ACCESS_KEY_ID -u ALIBABA_CLOUD_ACCESS_KEY_SECRET -u ALI_SMS_SIGN_NAME -u ALI_SMS_TEMPLATE_CODE -u GS_JEV_KEY -u GS_JEV_BASE_URL -u GS_JEV_MODEL SMS_MODE=off pnpm exec vitest run --config vitest.api.config.ts tests/api/agent-schema.api.test.ts`
4. **高频秋招面试追问 + 高分回答框架**：
   - **Q1：PostgreSQL 里给了只读角色 `NOINHERIT` 和 `default_transaction_read_only = on`，为什么它仍然可能建临时表甚至劫持函数？怎么彻底封死？**
     - 框架：点破 PG 权限模型两个高频盲区——① `NOINHERIT` 只禁止继承其他显式角色的权限，但**所有角色永远隐式继承 `PUBLIC`**，而新建数据库默认把 `TEMP` 授给了 `PUBLIC`；② `default_transaction_read_only` 是 `USERSET` 级 GUC，非超管用户一条 `BEGIN READ WRITE;` 就能在当前事务覆写它，进而创建 `pg_temp` 表或同名函数，若视图/函数未锁 `search_path`，攻击者可借 `SET search_path = pg_temp, pg_catalog` 阴影覆盖 `current_setting()` 等函数。彻底解法三步闭环：`REVOKE TEMP ON DATABASE <db> FROM PUBLIC` + `REVOKE CREATE ON SCHEMA public FROM PUBLIC` + 函数声明 `SET search_path = pg_catalog`，并用真实独立非超管连接在 `BEGIN READ WRITE` 下实测 `42501`。
   - **Q2：在 PG 视图里用 `current_setting('app.xxx', false)` 做多租户隔离或动态加盐脱敏，有哪些容易踩的生产坑？**
     - 框架：讲清两个实测踩过的坑——① **空表静默放行**：如果只把 `current_setting` 写在 `SELECT` 投影列表，底层表 0 行时规划器不求值投影，测试环境掩盖漏注入配置，上线有数据才 500；解法是放进 `WHERE (SELECT assert_fn())` 触发 `InitPlan` 在扫描前无条件求值一次。② **连接池复用空串残留**：`SET LOCAL app.xxx = 'val'` 在 `COMMIT`/`ROLLBACK` 后，PG **不会销毁**这个自定义占位 GUC，而是把它重置为 `''`（空字符串），下个复用连接的事务若忘设，不会报 `42704` 而是静默拿到空串！所以必须显式拒绝 `length(btrim(v_salt)) = 0`（抛 `22023`）。
   - **Q3：PostgreSQL 视图的 `security_barrier = true` 解决了什么攻击？为什么不能给只读视图设 `security_invoker = true`？**
     - 框架：先区分两者语义——普通视图（`security_invoker = false`）以视图 owner 权限访问底层表，让 `gs_agent_ro` 在对所有业务表零权限的前提下只读脱敏后的 5 个视图；如果改成 `security_invoker = true`，反而必须把底层表权限授给 `gs_agent_ro`，彻底破坏最小权限边界。而 `security_barrier = true` 解决的是**谓词下推侧信道**：不加它时，查询优化器会把外层带报错副作用的便宜谓词（如 `1 / (CASE WHEN text LIKE '%secret%' THEN 0 ELSE 1 END)`）下推到视图内层 `WHERE target_type IN ('post','comment','signal')` 之前执行，让攻击者通过是否报除零错窥探私域行；加上 `security_barrier` 后保证内层过滤严格先执行。


### V-AgentReviewer Stage 2 Step 3 · PostgreSQL 16.10 `PgRunStore`（租约/Fencing/CAS 与五层超时护栏，2026-12-14）

1. **必读源码路径（精确到核心片段）**：
   - [server/src/agent/pgRunStore.ts](../server/src/agent/pgRunStore.ts#L313-L618)：`withScopedTx`（`set_config(..., true)` 短事务局部超时零池污染）、`triggerBackendCancel`（微秒级 `xact_start::text` 防 PID 复用误杀）、`claim`（单条原子条件 `UPDATE ... RETURNING` + EPQ 竞态消除）、`commit`（无锁预检 + `PgTx` 串行链与句柄失效守卫 + 剩余预算动态 `statement_timeout` + `pg_cancel_backend` 墙钟看门狗 + 末尾原子 fencing `UPDATE` 与 `clock_timestamp()` 续期）、`resume`（事务外 `apply` + `status='waiting_human' AND step_count=$seen` 原子 CAS）。
   - [server/src/db/pool.ts](../server/src/db/pool.ts#L1-L40)：连接池默认开启 TCP `keepAlive`（10s 探测）与会话级 `idle_in_transaction_session_timeout = 30s`，并挂载空闲错误监听防半开断链击垮进程。
   - [tests/api/agent-runstore.api.test.ts](../tests/api/agent-runstore.api.test.ts#L85-L440)：`aegis-reviewer/testing` 17 条一致性测试全覆盖 + 8 条 PG 16.10 边界测试（`clock_timestamp()` 续期、并发 `renew()` 零阻塞、`lock_timeout` `55P03`、多语句剩余预算 `57014`、绕过 `statement_timeout` 时的 `pg_cancel_backend` 独立取消、`idle_in_transaction_session_timeout` `25P03` 异步捕获与连接销毁）。
2. **核心原理与设计取舍**：
   - **为什么 `commit` 选「无锁预检 + 末尾原子 fencing `UPDATE`」而不是开头 `SELECT ... FOR UPDATE`**：`GraphRuntime.step()` 在执行副作用节点（`effect: 'tx'`）期间仍按 `leaseMs / 3` 周期性调 `renew()`；若 `commit` 事务一开头就锁住 `agent_runs` 行，长副作用期间 `renew()` 会撞行锁触发 `lock_timeout`，进而误判丢租约并中止正常执行的副作用节点。改用开头无锁预检（秒拒已知过期的 fence，避免白跑副作用或撞业务唯一索引）+ 末尾原子 `UPDATE ... WHERE id = $1 AND lease_owner = $2 AND step_count = $3`（0 行立即整事务 `ROLLBACK` 返回 `ok: false`），既与并发 `renew()` 零冲突，又在提交中途被接管时把副作用与 checkpoint 整体原子回滚。
   - **事务内续期为什么必须用 `clock_timestamp()` 而非 `now()`**：PG 里的 `now()` 返回当前事务 `BEGIN` 时刻的冻结时间（早于 `work(tx)` 执行）；若副作用事务耗时接近 `leaseMs`，用 `now() + leaseMs` 提交完租约几乎立刻过期。用 `clock_timestamp() + leaseMs` 取语句实际执行时刻，保证提交后获得完整的新租约窗口。
   - **PG 16.10 无 `transaction_timeout` 如何兜住事务总时长 ≤ `leaseMs`**：PG 17 才有原生 `transaction_timeout`；PG 16 必须五层组合闭环——① `lock_timeout` 限单次等锁（`55P03`）；② `PgTx.query()` 与内部提交语句每次执行前按墙钟剩余预算动态下发 `SET LOCAL statement_timeout`，封死「多条短语句累加超过 `leaseMs`」；③ `SET LOCAL idle_in_transaction_session_timeout` 兜住事务内 JS 空闲挂起（并挂 `client.on('error')` 保留首个 `25P03` 致命错误不被紧随其后的 TCP EOF 覆盖，避免未监听 `EventEmitter error` 崩进程，且 `client.release(true)` 销毁损坏连接）；④ 独立墙钟定时器在 `leaseMs` 到点时查 `pg_stat_activity` 按 `(pid, xact_start::text)`（必须 `::text` 保留 PG 6 位微秒，否则 JS `Date` 毫秒截断会导致匹配几乎恒假）调 `pg_cancel_backend(pid)`，即便 SQL 内部改大了 `statement_timeout` 也能强杀；⑤ `pool.ts` 开启 TCP `keepAlive` 防半开连接死等。
   - **`PgTx` 句柄失效守卫与查询链串行化**：`work(tx)` 结束后若残留异步回调继续调 `tx.query()`，直接透传底层 `PoolClient` 会落到连接池中别人的会话或触发自动提交。用 `txActive` 门控 + `queryChain` 串行化单连接查询对（`set_config` + 用户 SQL），`work(tx)` `finally` 里先置 `txActive = false` 再 `await queryChain`，彻底杜绝悬空查询穿透。
3. **动手验证命令（可在当前 Docker PG 容器直接执行）**：
   - 跑通 17 条一致性套件 + 8 条 PG 16 超时边界集成测试：`env -u ALIBABA_CLOUD_ACCESS_KEY_ID -u ALIBABA_CLOUD_ACCESS_KEY_SECRET -u ALI_SMS_SIGN_NAME -u ALI_SMS_TEMPLATE_CODE -u GS_JEV_KEY -u GS_JEV_BASE_URL -u GS_JEV_MODEL SMS_MODE=off pnpm exec vitest run --config vitest.api.config.ts tests/api/agent-runstore.api.test.ts`
   - 观察 `waitingVersions()` 与 `listReclaimable()` 在 PG 16.10 上命中索引：`docker compose exec -T postgres psql -U gravityslice -d gravityslice_test -c "EXPLAIN (COSTS OFF) SELECT DISTINCT graph, graph_version FROM agent_runs WHERE status = 'waiting_human';"` 与 `docker compose exec -T postgres psql -U gravityslice -d gravityslice_test -c "SELECT version(); SHOW idle_in_transaction_session_timeout;"`
4. **高频秋招面试追问 + 高分回答框架**：
   - **Q1：PG 16 没有 PG 17 的 `transaction_timeout`，如果一个业务事务里连续执行 10 条各 8 秒的短 SQL，或者在事务中间卡在 JS `await` 上，光靠 `statement_timeout = 60s` 为什么兜不住？你怎么解决？**
     - 框架：先点破 `statement_timeout` 只管单条语句、不管跨语句累计耗时也不管事务内空闲时间。再给出 PG 16 五层组合防线：① 每条语句前按 `deadline - now` 动态收紧 `SET LOCAL statement_timeout` 与 `lock_timeout`；② `SET LOCAL idle_in_transaction_session_timeout` 兜住事务内空闲（并处理 `node-postgres` 异步 `error` 事件保留 `25P03` + `client.release(true)` 销毁连接）；③ 独立墙钟定时器发 `pg_cancel_backend(pid)`，且必须按 `xact_start::text`（保留 PG 微秒精度）和 `state <> 'idle'` 守卫防连接复用后误杀新事务；④ 连接池开 TCP `keepAlive` 防半开连接。
   - **Q2：在分布式工作流/任务调度里，PostgreSQL 做租约认领（`claim`）和 Fencing 提交（`commit`）有哪些经典并发坑？为什么 `commit` 里不能用 `now()` 续租？**
     - 框架：讲清四个坑——① `claim` 先 `SELECT` 再 `UPDATE` 存在 TOCTOU 竞态，必须单条条件 `UPDATE ... WHERE (lease_owner IS NULL OR lease_until < clock_timestamp()) RETURNING`，利用行锁 + Read Committed EPQ 保证并发认领唯一胜者；② `commit` 开头加 `FOR UPDATE` 会阻塞长副作用期间的周期性 `renew()`，因此选「无锁预检 + 末尾原子 fencing `UPDATE`（0 行整体 `ROLLBACK`）」，且先验 fence 再 `INSERT agent_steps` 避免迟到提交撞主键；③ PG 事务内 `now()` 是事务开始时间，长事务提交完租约已过期，必须用 `clock_timestamp()`；④ `resume` 并发审批必须同时带 `status = 'waiting_human' AND step_count = $seen` 做 ABA-safe CAS。
   - **Q3：在 `node-postgres` 中，为什么 `idle_in_transaction_session_timeout` 触发时容易把整个 Node 进程打崩？并且为什么捕获到的错误经常丢掉 `25P03` 错误码？**
     - 框架：解释 `pg-pool` 生命周期细节——连接空闲在池中时由 `Pool` 监听 `error`，一旦被 `pool.connect()` 借出，`Pool` 会摘除监听器；此时 PG 异步发送 `FATAL 25P03` 会直接在 `PoolClient` 上触发 `error` 事件，若未临时挂载 `client.on('error')` 会直接导致 `Uncaught Error` 崩进程。同时 PG 发完 `25P03` 紧接着关闭 TCP Socket，`pg` 会接连触发第二次无错误码的断链错，必须只保留首个 `clientFatalError` 并在 `finally` 中 `client.release(true)` 销毁连接、避免坏连接回池。


### V-AgentReviewer Stage 2 Step 4 · 宿主端口（PG 咨询锁熔断 / `AbortSignal` 协议级取消 / 统一 `canUnhide` 与云审分工，2026-12-14）

1. **必读源码路径（精确到核心片段）**：
   - [server/src/agent/pgAbort.ts](../server/src/agent/pgAbort.ts#L100-L215) & [server/src/agent/pgRunStore.ts](../server/src/agent/pgRunStore.ts#L600-L660)：`withAbortableTx`（`pool.connect()` 可中止竞争 + 单往返取 `(pid, xact_start::text)` 与 `set_config('app.agent_author_salt', $1, true)` + `signal` 触发 `pg_cancel_backend` + 销毁取消后连接）及 `PgTx.query(..., signal)` 协议级取消绑定。
   - [server/src/agent/auditHost.ts](../server/src/agent/auditHost.ts#L250-L595)：`breakerAndHide`（`pg_advisory_xact_lock` 串行并发 L2 → `trip`/`reset` 持久化状态与 `max(windowStart, lastResetAt)` 复位下界 → 10 分钟窗口 `N=5` / `X=10%` 判定 → 按 `contentVersion` 原子置 `auto_hidden` 与 `hide` 事件）、`createProposal`（Unicode 码位安全截断防 `::jsonb` 孤立代理项 `22P02` + `(run_id, kind, slot)` 幂等 UPSERT）与 `execute`（`confirm`/`dismiss` + `superseded`/`deleted` 自判 + 零外部 Redis 调用同事务通知/审计）。
   - [server/src/agent/canUnhide.ts](../server/src/agent/canUnhide.ts#L38-L165)、[server/src/agent/covering.ts](../server/src/agent/covering.ts#L85-L345) & [server/migrations/0015_agent_proposals_slot.sql](../server/migrations/0015_agent_proposals_slot.sql)：云审与 Agent 共用三条件原子 `tryUnhideTarget`、`agentCovering()` 三条件健康门控（含 `auto_hidden` 未审 lag 与热路径 2s 超时 + 5s 缓存），以及 `agent_proposals(run_id, kind, slot)` 唯一索引演进。
2. **核心原理与设计取舍**：
   - **PG 事务级咨询锁 `pg_advisory_xact_lock` + 部分唯一索引做方案 B 熔断 vs Redis 计数器**：熔断状态与 10 分钟窗口隐藏计数直接落在 PG `agent_breaker_events`（非 Redis），避免 Redis 重启/淘汰丢状态；在 `PgTx` 内用 `pg_advisory_xact_lock(81920451)` 串行化并发 L2 的「判阈值 → 写 hide → 置 `auto_hidden`」，即使 7 路并发到达也严格卡死 `N = 5` 不穿透，且事务回滚或 fencing 失败时咨询锁自动释放、计数与 `auto_hidden` 同步回滚；人工 `reset` 后以 `max(windowStart, lastResetAt)` 为隐藏计数下界，避免 10 分钟内复位立刻被旧 `hide` 二次熔断。
   - **为什么 `AbortSignal` 必须穿透到 `pg_cancel_backend` 且中止后绝不返回假成功**：仅在 JS 层 `Promise.race` 抛错会让底层 SQL 继续霸占连接槽与咨询锁/行锁，拖垮 `GraphRuntime` 宽限期；同时在死信路径（`deadLetter` 不复检信号、靠 fencing 兜底），如果宿主看到 `signal.aborted` 就跳过建卡直接 `return`，会导致提交成功却无提案卡。因此在 `PgTx.query` 和 `withAbortableTx` 中把 `signal` 绑定到按 `(pid, xact_start::text)` 校验的 `pg_cancel_backend`，并在每次 `await` 前后及 `COMMIT` 后强制 `throwIfAborted`。
   - **统一 `canUnhide` 消除双通道互相「误放行」**：云审（`moderation_tasks`，含图片/封面）与 Agent（`agent_proposals`，跨全部 `content_version`）并存时，若各自只查自己的表，云审 `approve` 会把 Agent 已 `confirmed` 的帖子放出来，旧版本 `dismiss` 也会把新版本待审帖放出来。把三条件（举报数 `< 3`、无其他 `pending`/`rejected` 机审任务、无 `pending`/`confirmed` 内容审核提案）收敛为单条原子 `UPDATE ... WHERE ...` 后，双通道严格互斥。
   - **UTF-16 `.slice()` 与 PostgreSQL `jsonb` 的 `22P02` 陷阱（审查 H-1 实战）**：JS 字符串 `.slice(0, 200)` 按 UTF-16 码元截断，当 Emoji（占 2 个 UTF-16 码元）恰好横跨 199–200 时会切出孤立高代理项（`\ud83c` 等），`JSON.stringify` 会吐出合法 JS 串但 PG `::jsonb` 严格拒收并抛 `22P02`，在死信建卡路径甚至会导致无限 `dead_letter_failed`。必须用 `[...text].slice(0, 200).join('')` 按 Unicode 码位截断。
3. **动手验证命令（可在当前 Docker PG 容器直接执行）**：
   - 跑通 Step 4 全套真 PG 集成测试（只读脱敏工具、并发熔断 `N=5` / `10%`、`AbortSignal` 取消 `pg_sleep`、`canUnhide` 双向互防、`brief` 同 `kind` 多提案与云审分工）：
     `env -u ALIBABA_CLOUD_ACCESS_KEY_ID -u ALIBABA_CLOUD_ACCESS_KEY_SECRET -u ALI_SMS_SIGN_NAME -u ALI_SMS_TEMPLATE_CODE -u GS_JEV_KEY -u GS_JEV_BASE_URL -u GS_JEV_MODEL SMS_MODE=off pnpm exec vitest run --config vitest.api.config.ts tests/api/agent-hosts.api.test.ts`
   - 检查 `agent_proposals` 新唯一索引 `(run_id, kind, slot)` 与 `gs_agent_ro` 角色级策略：
     `docker compose exec -T postgres psql -U gravityslice -d gravityslice_test -c "\d+ agent_proposals" -c "SELECT rolname, rolconfig FROM pg_roles WHERE rolname = 'gs_agent_ro';"`
4. **高频秋招面试追问 + 高分回答框架**：
   - **Q1：高并发下如何用 PostgreSQL 实现一个「10 分钟滑动窗口上限 N=5、重启不丢状态、失败随业务事务一起回滚」的自动熔断器？为什么不用 Redis？**
     - 框架：从「原子性与持久性」切入——熔断判定必须和业务置 `auto_hidden = true` 及工作流 checkpoint 处于同一个 ACID 事务，Redis 无法与 PG 参与单事务提交（回滚时易多扣/少扣计数，重启或淘汰还会丢 `tripped` 状态）。在 PG 内用事务级 `pg_advisory_xact_lock` 串行化判定与写入（零独立锁表、提交/回滚自动释放），配合 `(run_id) WHERE kind = 'hide'` 部分唯一索引兜底幂等；窗口查询结合 `max(windowStart, lastResetAt)` 确保人工复位后立即生效且不误受旧记录二次触发。
   - **Q2：Node.js 的 `node-postgres` 并不原生支持 `AbortSignal`，当上层工作流超时或取消时，只做 `Promise.race` 有什么危害？你怎么真正取消 PG 里的慢查询？**
     - 框架：只做 `Promise.race` 只是 JS 侧不等结果，PG 后端进程仍在执行 SQL 并继续持有行锁/咨询锁与连接槽，甚至可能把结果归还给复用连接池后的下一个请求。正确做法是在 `BEGIN` 后单往返拿到 `pg_backend_pid()` 和微秒精度 `xact_start::text`，监听 `signal` 的 `abort` 事件经独立连接调 `pg_cancel_backend(pid)`（带 `xact_start = $2::timestamptz AND state <> 'idle'` 防止 PID/连接复用误杀），并在 `finally` 中 `client.release(true)` 销毁被取消的底层连接；同时在 `await` 前后强制检查 `signal.aborted` 抛错，杜绝返回假成功。
   - **Q3：在 `pg-pool` 中为什么连接握手参数会覆盖 `ALTER ROLE ... SET` 的数据库角色级配置？你们怎么解决 `gs_agent_ro` 只读池的策略漂移？**
     - 框架：PostgreSQL 参数优先级为「连接启动参数（startup packet / `PGOPTIONS`） > `ALTER ROLE` > `ALTER DATABASE` > `postgresql.conf`」。主库 `createPool` 为防主业务事务空闲默认在连接参数注入 `idle_in_transaction_session_timeout = 30s`，若直接拿来建 `gs_agent_ro` 只读池会静默覆盖 `0014_agent.sql` 的角色级策略。解法是在 `createPool` 中支持 `idleInTransactionSessionTimeoutMs: 0` 省略该启动参数，让 `createAgentReadonlyPool` 显式传 `0`，并在集成测试中直连 `gs_agent_ro` 校验 `current_setting(...)` 与 `ALTER ROLE` 完全一致。



### V-AgentReviewer Stage 2 Step 5 · Redis Streams 消费组 Worker、PEL 认领与防饥饿兜底扫描（2026-12-14）

1. **必读源码路径（精确到核心片段）**：
   - [server/src/agent/auditEnqueue.ts](../server/src/agent/auditEnqueue.ts#L38-L150)：`createAuditEnqueuer`（从公开 `auditGraph` 派生起始节点、两段式幂等 `start` + `XADD MAXLEN ~ 50000` 零正文载荷、`onCommit` 非阻塞容错与停机 `flush()`）。
   - [server/src/agent/auditWorker.ts](../server/src/agent/auditWorker.ts#L70-L155) 与 [L430-L825](../server/src/agent/auditWorker.ts#L430-L825)：`consumerAction`（8 种 `DriveResult` 动作表与 `UNREGISTERED_MAX_DELIVERIES=3`）、`alertThrottle`（`unregistered` 5 分钟按版本节流 vs `dead_letter_failed` 逐条即时告警）、`resolveWorkerConcurrency`（硬封顶 `<= 2 * GS_AGENT_JEV_CONCURRENCY`）、双 Redis 连接隔离（阻塞 `XREADGROUP` vs 非阻塞 `XACK`/`XADD`/`XPENDING`/心跳）、`retry` 先 `XADD` 后 `XACK`、`XAUTOCLAIM min-idle >= leaseMs` 与 5 分钟分布式锁双路兜底扫描。
   - [server/src/agent/pgRunStore.ts](../server/src/agent/pgRunStore.ts#L901-L958) 与 [server/src/agent/covering.ts](../server/src/agent/covering.ts#L85-L340)：`listReclaimablePartitioned`（已注册版本独立 `LIMIT` + 未注册版本 `GROUP BY` 精确聚合计数防饥饿）与心跳 `mode` 降级 fail-closed 联动。
2. **核心原理与设计取舍**：
   - **为什么 `retry` 必须先 `XADD` 再 `XACK`，而 `abandoned`/`lease_lost` 绝不能 `XACK`**：`retry` 是运行时已主动 `release` 交还租约后的干净重试，先 `XADD` 再 `XACK` 保证即使中间进程崩溃也最多出现一次重复投递（`GraphRuntime.drive` 经 `inflight` 与租约原子性幂等返回 `not_runnable`），绝不丢重试；而 `abandoned`/`lease_lost` 发生时后台卡死事务可能仍占着 PG 行锁，不能立即重投也不能 `XACK` 丢弃，必须留给 PEL 在 `XAUTOCLAIM min-idle >= leaseMs` 后于租约过期时再接管。
   - **滚动发版与回滚时 `unregistered` 为什么设 `UNREGISTERED_MAX_DELIVERIES = 3` 而不是永久不 ACK 或立刻 ACK**：滚动发版窗口内，新版本建的运行可能被老 worker 拿到；若第 1 次就 ACK，新 worker 需等 5 分钟兜底扫描才接手；若永久不 ACK，一旦发版回滚导致所有 worker 都不认识该版本，PEL 会无限膨胀且告警线性放大。经 `XPENDING <stream> <group> <id> <id> 1` 取 Redis 权威 `times_delivered`：`< 3` 不 ACK 给新 worker 抢单，`>= 3` 后 ACK 止血（PG 行经 `relinquish` 保持 `queued` 且 `attempts` 不增，新版本再上线由兜底扫描重投）。
   - **双 Redis 连接 + 槽位背压（`<= 2 * GS_AGENT_JEV_CONCURRENCY`）**：`XREADGROUP BLOCK` 独占独立连接，避免阻塞共享命令连接（`XACK`/心跳/HTTP API），且停机 `disconnect()` 阻塞读连接不会中断正在收尾的 `XACK` 与 `gsReleaseLock`；每次拉取 `COUNT = concurrency - inFlight.size`，防止过量消息积压在进程内存排队吃干 L1 闸门后的 90s 墙钟。
   - **兜底扫描 SQL 层防饥饿（审查 H-1 实战）**：若先 `ORDER BY created_at ASC LIMIT 200` 再在内存里用 `partitionReclaimable` 跳过未注册版本，发版回滚遗留超过 200 条未注册 `queued` 运行就会永久占满 `LIMIT` 配额，饿死之后全部现行版本漏投内容与已隐藏未出卡运行。改为 Sub-scan A 在 `WHERE NOT EXISTS` 中直接排除终态/活跃租约/未注册运行，Sub-scan B 分路查询（已注册独立 `LIMIT` + 未注册 `GROUP BY` 精确聚合计数），兼顾配额公平与告警计数精准。
3. **动手验证命令（可在当前 Docker 容器直接执行）**：
   - 跑通 Step 5 全套真 PG + Redis 集成测试（发布幂等、8 种动作表、PEL `times_delivered=3` ACK、`dead_letter_failed` 告警与 `abandoned` 恢复、心跳降级 fail-closed、含 `auto_hidden` 兜底扫描与 H-1 防饥饿回归）：
     `env -u ALIBABA_CLOUD_ACCESS_KEY_ID -u ALIBABA_CLOUD_ACCESS_KEY_SECRET -u ALI_SMS_SIGN_NAME -u ALI_SMS_TEMPLATE_CODE -u GS_JEV_KEY -u GS_JEV_BASE_URL -u GS_JEV_MODEL SMS_MODE=off pnpm exec vitest run --config vitest.api.config.ts tests/api/agent-worker.api.test.ts`
   - 观察 Redis Stream 消费组状态、PEL 与心跳键：`docker compose exec -T redis redis-cli XINFO GROUPS gs:agent:audit` 与 `docker compose exec -T redis redis-cli GET gs:agent:heartbeat`
   - 验证生产打包产物双入口启动自检（零外部 `aegis-reviewer` 导入）：`pnpm --filter @gravityslice/server build && node server/dist/index.mjs --check-agent-bootstrap && node server/dist/agent-worker.mjs --check-agent-bootstrap`
4. **高频秋招面试追问 + 高分回答框架**：
   - **Q1：Redis Streams 消费组里，业务处理失败/超时时为什么要区分「先 XADD 再 XACK」和「不 ACK 留 PEL + XAUTOCLAIM」？`XAUTOCLAIM` 的 `min-idle` 该怎么定？**
     - 框架：区分「租约是否已安全释放」——可控瞬时错误已归还 PG 租约时，先 `XADD` 后 `XACK` 既可立刻重试又满足 At-Least-Once 崩溃安全；但超时放弃（`abandoned`）或丢租约（`lease_lost`）时，旧事务可能仍持有数据库行锁，必须不 `XACK` 留给 PEL，并将 `XAUTOCLAIM min-idle` 设为 `>= leaseMs`（60s），确保接管时刻旧租约必然已过期、不会产生无效抢单风暴。
   - **Q2：滚动发布或版本回滚时，如果消息队列里出现当前进程不认识的协议/图版本，怎么避免「既不丢任务，又不把 PEL 撑爆或把告警打挂」？**
     - 框架：三层协同设计——① 存储层 `relinquish` 归还租约但不计 `attempts`，防毒消息误杀；② 消费层用 `XPENDING` 查 `times_delivered`，`< 3` 不 ACK 让新版本节点经 `XAUTOCLAIM` 迅速接手，`>= 3` 后 ACK 止血防回滚期间 PEL 无界增长，同时按 `(graph, graphVersion)` 做 5 分钟窗口节流告警；③ 兜底扫描层在 SQL 侧将已注册版本与未注册版本隔离分路（已注册独立 `LIMIT` 防饥饿，未注册 `GROUP BY` 聚合告警），待新版本重新上线后自动无损捞回。
   - **Q3：为什么 Redis Streams 消费者不能和主 HTTP 服务共用一个 `ioredis` 连接做 `XREADGROUP BLOCK`，优雅停机时又有哪些容易漏掉的清理坑？**
     - 框架：Redis 单连接按 RESP 顺序响应，`BLOCK 2000` 会把同一连接上的 `GET`/`SET`/`XACK` 全卡住 2 秒；因此必须拆分为阻塞读专用连接 `readerRedis` + 非阻塞命令连接 `redis`。停机时常见坑是只 `clearInterval` 就立刻 `pool.end()`/`redis.quit()`，导致在途的定时兜底扫描无法执行 `finally` 里的 Lua `gsReleaseLock`，把分布式锁钉死一个 TTL 周期；正确做法是追踪所有 `inFlight` 与定时器派生的 `bgTasks`，先断 `readerRedis` 唤醒阻塞读，等待 `Promise.allSettled([...inFlight, ...bgTasks])` 收口后再有界 `redis.quit()` + `disconnect()`。


### V-AgentReviewer Stage 2 Step 6 · 管理后台控制面、PG `json` vs `jsonb` 录制保真与 Fastify 5 SSE 优雅停机（2026-12-14）

1. **必读源码路径（精确到核心片段）**：
   - [server/migrations/0016_agent_recording_json.sql](../server/migrations/0016_agent_recording_json.sql#L1-L26) & [server/src/services/agentAdmin.service.ts](../server/src/services/agentAdmin.service.ts#L455-L530)、[L1215-L1295](../server/src/services/agentAdmin.service.ts#L1215-L1295)：录制三列（`initial_state_json` / `update_json` / `raw_json`）`json` 键序保真、两阶段人工裁决 `resumeWithDecision`（先 CAS `runtime.resume()` 防败者覆写 `decision_note`，绝不提前置 `confirmed`）、`REPEATABLE READ READ ONLY` 快照事务导出 JSONL，以及与 `AuditHost` 共用 `AGENT_BREAKER_LOCK_KEY` 的熔断复位事务。
   - [server/src/agent/eventBus.ts](../server/src/agent/eventBus.ts#L60-L240) & [server/src/routes/agentAdmin.ts](../server/src/routes/agentAdmin.ts#L115-L245)：`projectSafeAgentEvent` 零原文/PII 白名单投影、整进程单共享 `subRedis` 懒连接 + `origin` 去重防泄漏、`openSseStream` 前置断连监听 + `hijacked` 守卫防并发名额泄漏与 `ERR_STREAM_WRITE_AFTER_END`。
   - [server/src/app.ts](../server/src/app.ts#L555-L580)：Fastify 5 `preClose`（在 `server.close()` 之前主动关闭全部在线 hijacked SSE）防 SIGTERM 滚动发版永久死锁。
2. **核心原理与设计取舍**：
   - **PostgreSQL `json` vs `jsonb` 在录制回放中的真实陷阱（实测发现）**：`jsonb` 内部按「键字节长度升序 → 字典序」重排所有对象键；`aegis-reviewer` 的 `brief`/`ask` 在实时 `drive()` 中直接对内存里的工具结果做 `JSON.stringify(r.output)` 求提示词指纹 `inputHash`，若 `agent_steps.update_json` 用 `jsonb` 落库，导出后再走 `replayAny` 必因键序变化报虚假的 `input` 差异。将只作顺序审计/导出的 3 个录制列迁移为 `json`（保留 PG 严格 JSON 语法校验 + 字节级原键序），而需要 `@>`/`->` 查询的运行态 `state_json`/`models`/`tokens` 继续保留 `jsonb`，两全其美。
   - **人工裁决为什么必须「先 `runtime.resume()` CAS，再写 `decision_note`，且绝不提前改 `agent_proposals.status`」**：① 若先写 `decision_note` 再 CAS，并发双审批中拿 409 的败者会覆盖胜者的备注；② 若在 `execute` 执行前就把 `agent_proposals.status` 提前置 `confirmed`，`BriefHost`/`AskHost.execute` 的幂等守卫 `if (row.status === 'confirmed') continue` 会直接跳过真实业务落库，且审核中途崩溃会导致状态与副作用永久分裂；③ 自由文本 `note` 只落宿主的 `decision_note` 列、绝不进 `agent_steps.raw_json`，保证录制回放纯净。
   - **Fastify 5 `preClose` vs `onClose` 与 hijacked SSE 死锁（审查 H-1 实战）**：Fastify 5 `app.close()` 的内部顺序是 `preClose → server.close()（等待全部活跃 TCP/HTTP 连接关闭）→ onClose`。SSE 经 `reply.hijack()` 脱离响应周期后仍是活跃 TCP 连接，若把 `agentEventHub.close()` 放在 `onClose`，`server.close()` 会死等 SSE 断开，而 SSE 又在等 `onClose` 主动 `end()`，形成死锁导致 SIGTERM 拖到 SIGKILL；必须在 `preClose` 中先关闭全部 SSE 流。
   - **单共享 Redis Pub/Sub 连接 + 键集游标微秒保真**：绝不为每个 SSE 客户端建一条 Redis 连接（2C2G 易耗尽连接数），改用进程级单连接 `subRedis` 懒连接 + `status !== 'end'` 复用防断线重连泄漏，并通过 `origin` 令牌兼顾嵌入式 worker 本地 0ms 直推与独立 `agent-worker.mjs` 跨进程扇出；运行/提案列表键集游标直接签名 PG `created_at::text`（保留 6 位微秒精度）并绑定筛选条件 `JSON.stringify(...)`，避免 JS `Date` 毫秒截断导致同毫秒漏行或跨条件误用游标。
3. **动手验证命令（可在当前 Docker 容器直接执行）**：
   - 跑通 Step 6 全套真 PG + Redis 集成测试（鉴权/零 query token、并发 409 与两阶段裁决、三图录制 JSONL 导出直过 `replayAny`、`brief`/`ask`/`copilot` 校验、熔断咨询锁复位、SSE 跨进程扇出与 `preClose` 优雅停机回归）：
     `env -u ALIBABA_CLOUD_ACCESS_KEY_ID -u ALIBABA_CLOUD_ACCESS_KEY_SECRET -u ALI_SMS_SIGN_NAME -u ALI_SMS_TEMPLATE_CODE -u GS_JEV_KEY -u GS_JEV_BASE_URL -u GS_JEV_MODEL SMS_MODE=off pnpm exec vitest run --config vitest.api.config.ts tests/api/agent-admin.api.test.ts`
   - 核验 `0016` 迁移后录制列与运行态列类型分工（`json` vs `jsonb`）：
     `docker compose exec -T postgres psql -U gravityslice -d gravityslice_test -c "\d+ agent_runs" -c "\d+ agent_steps"`
   - 验证双产物打包无外部 `aegis-reviewer` 导入且启动自检通过：
     `pnpm --filter @gravityslice/server build && node server/dist/index.mjs --check-agent-bootstrap && node server/dist/agent-worker.mjs --check-agent-bootstrap`
4. **高频秋招面试追问 + 高分回答框架**：
   - **Q1：PostgreSQL 里 `json` 和 `jsonb` 有什么本质区别？什么时候反而不应该无脑选 `jsonb`？**
     - 框架：从存储形态与查询能力对比——`jsonb` 存二进制分解格式，支持 GIN 索引与 `@>`/`?` 等高效路径查询，但写入时会去重键并按「键长优先 + 字典序」重排键顺序；`json` 存原始文本（仍做严格 JSON 语法校验），写入更快且精确保留键序与空白。当列用于**确定性签名、提示词输入指纹校验或离线录制回放**且无需做 JSON 内部条件查询时（如本项目 `agent_steps.update_json`/`raw_json` 与 `agent_runs.initial_state_json`），必须用 `json` 而运行态检索列 `state_json` 用 `jsonb`。
   - **Q2：在 Node.js / Fastify 服务端实现管理后台 SSE 实时事件流时，如何同时解决「认证令牌安全、多进程事件同步、连接泄漏与滚动发版 SIGTERM 死锁」？**
     - 框架：四层工程落地——① 鉴权禁用原生 `EventSource` 的 URL query token（防泄露到反代/浏览器历史/Referer），前端改用 `fetch` + `X-GS-Admin-Token` 头常量时间比对，服务端对 query 中出现的 `token` 主动拒绝；② 跨进程用整进程单共享 `subRedis` 懒订阅 Redis Pub/Sub（绝不每连接开一个 Redis client），配合 `origin` 令牌实现进程内直推 + 跨进程不重不漏；③ 建连阶段在 `await subscribe()` 之前就挂 `req.raw`/`reply.raw` `close` 监听，用 `hijacked` 标志位区分释放路径防泄漏并发名额与 `ERR_STREAM_WRITE_AFTER_END`；④ 优雅停机必须把关闭全部在线 SSE 挂在 `preClose`（`server.close()` 之前）而不是 `onClose`，防止活跃长连接把 `server.close()` 永久卡死。
   - **Q3：做工作流的人工审批（Human-in-the-Loop）接口时，为什么不能在 HTTP 审批接口里直接把提案表改成 `confirmed` 并落业务表？怎么防并发审批竞态？**
     - 框架：将「审批意图确认（控制面 CAS）」与「副作用落地（数据面 `execute` 事务）」解耦——HTTP 接口先调 `runtime.resume()` 对运行行做原子 CAS（`WHERE status = 'waiting_human' AND step_count = $seen`），确保并发多管理员审批只有一个 200、其余 409 且绝不覆盖胜者的 `decision_note`；随后仅把自由文本备注写进宿主 `decision_note` 并 `XADD` 重投队列，由 worker 在 `execute` 节点的单个 PG 事务内原子完成「翻转提案状态 + 执行业务副作用 + 推进 checkpoint + 写审计日志」，崩溃前整事务回滚、崩溃后靠 checkpoint 与唯一索引幂等，杜绝状态与业务数据撕裂。
