# ARCHITECTURE.md — 技术架构（当前基线与 V1.0–V2.0 演进）

> 由负责人维护；数据接口唯一契约见 `docs/DATA.md`，分阶段演进路线见 `docs/ROADMAP.md` 与 `docs/STATUS.md`。
> 更新日期：2026-11-25（里程碑按 V1.1 本机 / V1.2 Docker / V1.3 上线重排；比赛版封版后升级为正式版演进架构，保留 `local` / `site` 基线，按路线 1 演进至独立 Docker 后端 `api` 与多端 Monorepo）

## 1. 当前与目标技术栈

| 层 | 当前基线（已落地） | V1.0–V2.0 正式版演进 |
| --- | --- | --- |
| 前端框架 | React 19 + Vite + TypeScript strict（`noUncheckedIndexedAccess` / `verbatimModuleSyntax`）+ pnpm + PWA | 保持不变；`V1.1-7` 路由与重组件懒加载压首包 `<150KB gzip`；`V2.0-1` 抽离 `packages/core` |
| 样式与组件 | Tailwind CSS v4（CSS-first `@theme` 令牌在 `src/styles/index.css`）+ vaul / sonner / motion / lucide-react（1.5px） | 令牌保持平台无关数值，供 Web / React Native / 小程序共享 |
| 路由 | `react-router-dom`（BrowserRouter） | 新增 `/u/:sliceId`、账号登录/绑定/安全页、消息通知分栏与深链定位 |
| 数据访问层 | 统一异步契约 `src/data/`（`DataApi`），含 `local`（内存+本机持久化）与 `site`（Qoder 站点基线）双实现，同过契约测试 | V1.1 先在 `local` 跑通全部契约与 UI；`V1.2-1` 新增 `api`（独立后端 `HttpApi`）适配器，与内存同过全套契约测试 |
| 后端与存储 | `sites/`（Deno 站点函数 + Postgres 风格库 + 分块存图，比赛版基线保留） | V1.2 独立后端（TypeScript Fastify 或 Hono，`V1.2-1` 定）+ **PostgreSQL 16 + PostGIS** + **Redis** + 本机 **MinIO**（S3 兼容，`V1.2-3` 预签名直传）；`V1.3-2` 换云对象存储（R2/COS/OSS）+ CDN，代码只改配置 |
| 空间计算 | Haversine（`src/lib`）包围盒粗筛 + 8 档分档；高德搜索经服务端代理（Key 不进前端） | `V1.2-2` 升级为 PostGIS `ST_DWithin` + GiST 索引；保留 200m/100m 网格吸附隐私红线 |
| 身份与安全 | 访客身份（`gs.visitorKey` + SHA-256 服务端校验） | `V1.0-2` 正式账号 + 不可改 `slice_id` + 手机/邮箱 OTP + `user_auth_identities`（预留微信/Apple）+ 游客无损升级；`V1.2-1` 起凭证哈希改 HMAC-SHA256 + 服务端 pepper，会话用 HttpOnly Cookie + CSRF 防护 |
| 实时通信 | 5s/15s 轮询（含回应后快查） | `V1.2-5` 升级 WebSocket / SSE 实时推送（断线重连 + 轮询兜底）；`V2.0-2` 接入系统级离线 Push |
| 测试与门禁 | Vitest（单测/契约测试）+ Playwright（375×812 WebKit + 1280×800 Chromium）+ `typecheck` / `lint` | 新增独立后端真实容器集成测试与契约对齐套件；保留 `platform-guard` 零 DOM 守护 |

## 2. 目录约定与归属（按目录隔离）

```text
docs/**            负责人（DESIGN.md 归前端；docs/archive/ 为比赛版历史归档）
src/app/**         前端：页面、路由、前端本机存储与媒体压缩适配
src/components/**  前端：通用组件（抽屉、分组列表、播放器等）
src/styles/**      前端：Tailwind 入口与设计令牌
public/**          前端：静态资源、PWA manifest 与图标
design/**          前端：品牌图标与演示素材来源登记
src/data/**        后端：数据访问层契约与适配器（local / site / 未来 api），严禁引用 DOM
src/lib/**         后端：Haversine、网格吸附、敏感词、引力号生成校验、视频去位置等纯 TS 工具
src/demo/**        后端：本机演示模式生成器与演示伙伴
server/**          后端（V1.2-1 起）：独立后端服务、PostgreSQL/PostGIS 迁移、Docker Compose
sites/**           后端（比赛版基线）：Qoder 站点函数与 SQL 迁移（保持 dev:false，逐步由 server/ 替代）
tests/**           测试：fixtures、假数据库、契约测试、单测、E2E
reports/**         测试：性能与测试报告（按日新建，不覆盖旧日期）
reviews/**         审查员：code / design 独立审查报告（开发角色只读）
根目录配置          负责人：package.json、tsconfig、vite.config、playwright.config、eslint.config
```

界面代码严禁直接访问数据库、原生 `fetch` 业务接口或绕过 `src/data/`；所有业务读写统一走 `src/data` 导出的异步 `DataApi`。

## 3. 数据层与路线 1 契约驱动策略

- **契约先行**：每个新模块（`V1.0-2` 账号与引力号、`V1.1-1` 关注图谱、`V1.1-2` 互动通知、`V1.1-3` 私信等）开工前先在 `docs/DATA.md` 定义类型、接口、错误码、隐私与频控规则。
- **零返工迁移**：V1.1 先落地 `local` 内存实现与完整前端界面、契约测试、E2E；V1.2 起本机 Docker 独立后端时，只需新增 `src/data/api.ts` 与 `server/` 实现同一份 `DataApi` 契约并通过同一组契约测试，前端页面几乎零改动。
- **时间与一致性**：所有过期、只读、限流、唯一性判定以数据层时钟为准；V1.2 独立后端起改用 PostgreSQL 原生 ACID 事务与部分唯一索引（如 `UNIQUE (user_id, slice) WHERE status = 'active'`、全局 `UNIQUE (slice_id)`、唯一关注边 `UNIQUE (follower_id, followee_id)`），彻底替代比赛版无事务占位表方案。

## 4. 位置、媒体与账号隐私红线

1. **坐标红线**：精确坐标在客户端先吸附到约 200m 网格再传输，服务端二次吸附；查询原点吸附 100m 网格并做滑窗防三角定位频控；任何响应视图与结构化日志绝不含精确经纬度。
2. **媒体元数据红线**：图片上传前在端侧剥离 EXIF/APP13 并经服务端白名单复检；短视频在 `V1.2-6` 服务端强制重封装/转码剥离全部 GPS/容器原子，保留 `videoMetadata` 校验兜底。
3. **账号与安全红线**：手机号/邮箱/密码/验证码/Token 严禁明文进日志与公开视图；前端永不放第三方服务密钥（高德、短信、对象存储签名、机审密钥均只在服务端环境变量注入）；`slice_id` 全局唯一且写入后数据库与应用层双端禁止修改。

## 5. 部署演进与环境规划（2026-11-24 定）

1. **本地开发期**：
   - V1.0–V1.1：`pnpm dev`（`local` 内存模式，零外部依赖）。
   - V1.2 起：本机 **Docker Desktop**（已安装；设置里把内存限制在 4GB、开启 Resource Saver、关闭登录自启）一键 `docker compose up -d --wait` 启动 PostgreSQL 16 + PostGIS + Redis + MinIO + Mailpit + 独立后端服务。
2. **小范围种子内测期（`V1.3-1`，2026-11-25 已拍板）**：同一套 Docker Compose 部署至**香港轻量/云服务器（2C2G 月付过渡 + 2GB Swap）**，**无需 ICP 备案**即可支持域名直连、Caddy 自动签发可信 HTTPS（确保浏览器定位、相机、PWA 正常可用）；图片与视频走云对象存储 + CDN（线上不自建 MinIO 以省内存和带宽）。访问链路：域名 DNS `A` 记录指向服务器公网 IP → Caddy 容器监听 80/443 并自动申请 HTTPS 证书 → 静态前端直接由 Caddy 返回、`/api` 反代到后端容器；PostgreSQL / Redis 只在 Docker 内网，不对公网开端口。镜像在本机 / CI 多阶段构建并推送，服务器只拉取不编译。
3. **正式对外上线期（`V1.3-3`）**：公域推广、接入国内短信签名/微信公众号或上架应用商店/小程序前，完成企业主体、工信部 ICP 备案与公安联网备案，并将同一套 Docker 镜像平滑迁回国内云节点（阿里云/腾讯云）+ 国内对象存储与 CDN，业务代码零改写。
4. **多端演进（`V2.0`）**：将零 DOM 依赖的 `src/data/`、`src/lib/`、`src/demo/` 与设计令牌抽至 `packages/core`，Web、React Native / Expo 原生 App、微信小程序共用同一份核心逻辑与契约测试。

## 6. 性能节点 C++20 选型与内测托管部署边界（2026-11-25 用户已拍板）

> 以下两项已在 2026-11-25 由用户最终拍板：实时网关与视频 Worker 采用 **C++20** 独立微服务；种子内测主机采用 **香港云服务器（2C2G 月付过渡）** 保障域名可信 HTTPS 直连（宿舍 24h Ubuntu 节点仅保留为日后可选私有开发/备选方案）。

### 6.1 全栈分工与 C++20 高性能组件（已拍板）

- **前端保持 React + TypeScript（不重构为 Vue）**：`V2.0-1`/`V2.0-2` 走 Monorepo `packages/core` + React Native / Expo，保持 React/TS 同源生态是跨端复用的基石。
- **业务主服务保持 TypeScript（Node.js + PostgreSQL 16/PostGIS + Redis）**：账号、帖子、评论、关注、拉黑等 I/O 密集型 CRUD 留在 TS 主服务，避免整套重写拖慢迭代；附近空间查询结合 200m/100m 网格吸附天然适合在 Redis 做 `(slice, gridCell)` 短 TTL 缓存，优先缓解 PostGIS 压力。
- **性能节点采用 C++20 独立微服务（2C2G 部署铁律：严禁在服务器上本机编译，仅本机/CI 多阶段构建运行镜像；视频转码并发锁死为 `1`）**：
  - **`V1.2-5` 实时长连接网关（WebSocket/SSE）**：采用 **C++20**（如 `Boost.Asio/Beast`、`uWebSockets` 或 `Drogon`），只负责长连接鉴权、心跳与订阅 Redis Pub/Sub 扇出（常驻内存控制在数 MB–数十 MB），不直连业务数据库，业务逻辑仍与 TS 主服务解耦。
  - **`V1.2-6` 短视频异步转码与去位置 Worker**：采用 **C++20**（封装 `libav*` 或调度 `ffmpeg` 进程）消费 Redis 异步队列，执行强制重封装剥离 GPS/元数据 + 720p H.264/AAC 转码 + 抽帧；单并发限流（`cpus: "1.0"` + `-threads 1`）防 2C2G CPU/内存打满。

### 6.2 宿舍 24h Ubuntu 笔记本（仅作远程开发/备选参考，内测期不启用）

- **定位边界**：适合作为 V1.2 起的**远程开发机、联调与小范围种子内测节点**（算力/内存/硬盘成本近零）；面向全网公开推广、接国内短信/微信公众号或上架应用商店前，仍需按 §5 迁回国内已备案云服务器（全量 Docker Compose 容器化可实现零架构返工平滑迁移）。
- **校园网穿透与公网访问备选**（高校宿舍网通常无公网 IPv4 且封禁 80/443，仅买域名直连不通）：
  1. **方案 A（零服务器费）**：仅买域名 + **Cloudflare Tunnel（`cloudflared`）**，笔记本主动外连边缘节点自动反代与免费 HTTPS（大陆晚高峰延迟偏高但开发/小范围可用）。
  2. **方案 B（推荐内测）**：买域名 + 低配香港轻量中转云（约 ¥20–30/月）+ **`frp` / `WireGuard`** 隧道转发回宿舍笔记本，低延迟免备案且算力/数据库全跑在本机。
  3. **方案 C（私有远程开发）**：**Tailscale / ZeroTier** 组网 + **OpenSSH（公钥登录）** + IDE Remote-SSH 异地直连开发，不对外公开浏览器入口。
- **落地必备技术栈与 24h 硬件运维项**：
  - 原生 **Docker Engine (`docker-ce`) + Docker Compose**（编排 PG/PostGIS + Redis + 业务服务）+ **Caddy / Nginx** 自动 HTTPS 反代；
  - `ufw` 防火墙 + `fail2ban`；
  - `/etc/systemd/logind.conf` 合盖不休眠、TLP/内核充电阈值 60%–80% 防电池鼓包、`systemd` 校园网掉线自愈脚本、`cron` 每日 `pg_dump` 异地备份。
