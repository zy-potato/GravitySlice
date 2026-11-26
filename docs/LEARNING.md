# LEARNING.md — 秋招技术学习与源码研读契约（双工具通用）

> 制定日期：2026-11-26（用户确认）。
> 适用范围：从 `V1.2-1` 起，**Claude Code 与 Antigravity 任一方担任负责人（Active Lead）或后端工程师时必须遵守**。

---

## §1 投递方向与三层精力分配

本项目的工程实践同时服务于以下 4 个秋招核心投递方向：**AI 产品全栈开发、AI Agent 开发、C++ 服务器开发、C++ 后端开发**。为最大化投入产出比，源码阅读与能力沉淀严格按三层划分：

| 层级 | 代码范围 | 对应岗位 | 掌握要求 |
| --- | --- | --- | --- |
| **L1 · 只吃设计与 AI 工程化（不逐行啃源码）** | 前端 `src/app/**`、`src/components/**`、常规 TS CRUD | AI 产品全栈、AI Agent 开发 | 作为 **AI 协同 / Vibe Coding 全栈作品** 讲解：重点讲产品闭环、隐私红线（200m/100m 吸附与零坐标泄露）、`DATA.md` 契约先行、首包瘦身与虚拟滚动、广场两阶段推荐演进；突出**多智能体角色隔离 + 自动化门禁（2259 单测 / 700+ E2E）+ 跨模型对抗审查**如何防止 AI 写代码漂移。 |
| **L2 · 精读核心 SQL / Lua / Redis 脚本与取舍** | `server/migrations/*.sql`、事务与查询语句、Redis 封装与 Lua 限流脚本 | 4 个岗位通吃 | 逐行读懂每张表的索引与约束、并发防超员事务、键集游标分页、`pg_bigm` / `pgvector`、Redis Session / 滑动窗口限流 / PubSub / Stream 队列代码，能讲清“为什么不选备选方案”。 |
| **L3 · 逐行研读源码 + 独立项目化包装** | `V1.2-5` C++20 实时长连接网关、`V1.2-6` C++20 异步视频安全转码 Worker | C++ 服务器开发、C++ 后端开发 | **核心竞争力模块，必须逐行读透并能扛住三面拷打。** 两个服务独立目录、独立 `CMakeLists.txt` 与多阶段 `Dockerfile`，只通过 Redis 与 S3/HTTP 协作，简历可单独拆出为**「同城社交系统高性能实时推送与媒体安全处理子系统（C++20）」**。 |

---

## §2 Agent 固定协作约定（`V1.2-1` 起生效）

1. **C++20 实现质量要求（`V1.2-5` / `V1.2-6`）**：
   - 必须体现扎实、地道的现代 C++20 工程规范，绝不写裸指针泄漏或玩具级拼接代码：
     - RAII + 带自定义 deleter 的 `std::unique_ptr` 管理句柄/连接/子进程资源；
     - `std::shared_ptr` / `std::weak_ptr` 管理在线会话生命周期，防止悬空与循环引用；
     - `std::string_view` / `std::span` 零拷贝解析协议与缓冲区，移动语义减少堆分配；
     - `std::jthread` / `std::stop_token` 处理 `SIGINT`/`SIGTERM` 优雅停机；
     - 关键位置用简洁中文注释标明底层机制（如 `epoll` 事件驱动、非阻塞 I/O、进程 `fork`/`execvp` 防注入、`waitpid` 防僵尸进程）；
     - 接通 **AddressSanitizer / LeakSanitizer** 验证零内存泄漏，并在 `V1.2-7` 留下真实压测数据（RSS 内存、并发数、P95/P99 延迟）。
2. **收尾必附「本轮秋招研读卡」**：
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
| **`V1.2-7` 管理后台与性能基准** | 全链路观测与压测 | Linux 网络与进程观测工具（`ss -tnp`、`lsof`、`vmstat`、RSS 内存）；P50/P95/P99 延迟指标与瓶颈定位；异构混合架构（TS 主业务 + C++20 性能节点）完整总结。 |

---

## §4 如何在实践中真正学透（四步闭环学习法）

不要只靠“看文字”，每个小里程碑收尾花 **20–30 分钟** 走一遍以下 4 步，知识才能真正变成自己的：

1. **Step 1 · 带问题定向读源码（10 分钟）**：先回忆本轮要解决什么业务问题（比如“为什么多人抢最后 1 个羽毛球名额不会超员”），再只打开研读卡指出的 1–3 个核心文件（SQL / Lua / C++），对照注释看懂关键链路，不看周边样板代码。
2. **Step 2 · 在容器里亲手看“活现象”（10 分钟）**：跑研读卡给的观察命令——例如进 PG 容器跑 `EXPLAIN (ANALYZE, BUFFERS)` 看 `GiST` 索引有没有命中、用 `redis-cli MONITOR` 看滑动窗口 Lua 执行、用 `ss -tnp` 看 C++ 网关上真实的 `ESTABLISHED` TCP 连接、刻意拔掉连接或并发压一把看报错与日志。
3. **Step 3 · 对 C++ / Linux 核心机制做一次微型手写对照（仅 `V1.2-5` / `-6`）**：库封装得越爽（比如 `uWebSockets`），底层细节越容易黑盒化。学 `V1.2-5` 时，顺手在 `/tmp` 写一个 80 行原生 `epoll` echo/广播最小 demo 跑通，再对照看 `uWebSockets` 源码，就能把 `socket` → `epoll_wait` → Reactor 回调 → WebSocket 帧彻底串成一条线；再用 `std::unique_ptr` / `weak_ptr` 配合 ASan 跑一遍生命周期验证。
4. **Step 4 · 费曼输出 + 模拟面试拷打（5–10 分钟）**：合上源码，按「业务痛点 → 我的方案 → 为什么不选备选 → 边界/压测指标」口述一遍，直接让当前对话里的 Agent 扮演大厂面试官追问 3 轮并现场纠偏；纠偏完的要点就是你的简历话术。

---

## §5 各里程碑研读卡归档区

> `V1.2-1` 起每轮完成后由负责人按 §2 格式追加记录于此。

- *（待 `V1.2-1` 完成后写入首条研读卡）*
