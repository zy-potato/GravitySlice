# 引力切片 GravitySlice — 项目说明（所有会话必读）

移动端优先的同城线下即时组局与轻量内容社区：用户选一个「切片」（此刻想做的事：下楼放风、咖啡、饭搭子、篮球、羽毛球、开黑），发出带有效期的「引力信号」；附近同切片的人回应，发起人同意后双方进入临时「接头」房间约定碰面；也可以在「广场」发图文/视频并一键转成信号，通过关注/粉丝/互关与线下「搭子」沉淀真实关系。

**产品边界（永不越线）**：它不是传统荷尔蒙交友软件——**不做**颜值打分/左滑右滑、**不做**陌生人无限制私信（陌生人只能发一条消息请求，对方回复后才能继续聊）、**不做**按性别/年龄筛人、**绝不**暴露用户精确坐标。关系遵循「公开内容 → 线上关注/互关 → 线下碰面认证为『搭子』」的清晰梯度。

**当前阶段（2026-11-25 起）**：比赛版（M0–M4-1 + 赛前体检，基线 `2a60628`）已封版提交并归档至 `docs/archive/`；当前进入 **赛后正式版** 迭代，里程碑已于 2026-11-25 按「依赖由轻到重」重排为三段：**V1.1 本机产品闭环（不需要 Docker）→ V1.2 本机 Docker 独立后端 → V1.3 服务器与域名上线**，之后是 V2.0 多端。已完成 `V1.0-2`（账号/引力号）、`V1.1-1`（主页与关注/粉丝/互关）。旧编号对照见 `docs/DECISIONS.md` 2026-11-25 条目。

## 唯一事实来源（先读再动手）
- `docs/HANDOFF.md`：当前接棒方、最新进度与下一步（新会话首选入口）
- `docs/STATUS.md`：V1.0–V2.0 赛后正式版里程碑与任务状态（只读当前小里程碑那一节）
- `docs/ROADMAP.md`：V1.0–V2.0 完整产品与技术路线（账号/引力号、关系图谱、通知中心、独立后端、合规与多端）
- `docs/PRODUCT.md`：当前基线与正式版产品规格
- `docs/ARCHITECTURE.md`：当前基线与 V1.0–V2.0 技术架构
- `docs/DATA.md`：数据层契约（接口、数据结构、错误码、隐私与频控唯一口径）
- `docs/DESIGN.md`：设计规范与令牌（浅/深色、排版、间距、无障碍、组件规范）
- `docs/DECISIONS.md`：历次架构与产品决策记录（按时间追加，不删旧账）
- `docs/COLLABORATION.md`：Claude Code 与 Antigravity 双工具解耦分工、接棒锁与防冲突红线（Antigravity 入口在根目录 `AGENTS.md`）
- `docs/LEARNING.md`：秋招技术学习与源码研读契约（`V1.2-1` 起每轮收尾附带 PG / Redis / C++20 / Linux 核心研读卡，并要求在对应核心代码中写清中文设计注释，双工具通用）
- `docs/cpp/`：C++ 求职指导手册（总入口 `README.md`：两个 C++ 项目的审核结论与补强清单；`realtime-gateway.md` / `video-worker.md` 知识点手册；`learning-path.md` 学习路线；`resume.md` 简历草稿），C++ 方向以此为准
- `docs/agent/`：Agent 系统架构与开发框架选型手册（`architecture-and-frameworks.md`）与 `V-AgentReviewer` 复盘提案（`v-agent-reviewer-rethink.md`），Agent 方向选型以此为准
- `docs/archive/`：比赛版历史文档归档（`STATUS-competition.md`、`brief.md`、`CHANGES-2026-11-08.md`、`QODER-VERIFY-*.md`），仅作追溯参考，不再指导当前开发。

代码与文档不一致时以活跃文档为准；改文档与契约由负责人拍板。

## 技术基线
- **前端与 PWA**：React 19 + Vite + TypeScript strict + pnpm｜Tailwind v4（CSS-first，令牌在 `src/styles/index.css`）｜vaul、sonner、motion、lucide-react（`strokeWidth={1.5}`）｜react-router-dom｜已完成 PWA manifest 与多尺寸图标。
- **平台无关核心层**：`src/data/`、`src/lib/`、`src/demo/` 严禁引用 React / DOM / `window`（由单测 `platform-guard` 守护），方便 `V2.0-1` 抽离为 Monorepo `packages/core` 复用到 React Native / Expo 原生 App 与微信小程序。
- **数据层双适配器（同过一套契约测试）**：
  - `VITE_DATA_MODE=local`（默认）：内存实现 + 本机存储（`localStorage` / IndexedDB）+ 演示模式，前端开发、原型验证与单测主力模式。
  - `VITE_DATA_MODE=api`（生产主力）：独立后端 `HttpApi` 适配器，对接 PostgreSQL 16 + PostGIS + Redis（`ST_DWithin` + GiST 索引、ACID 事务、WebSocket、对象存储 OSS/COS/RustFS 直传与云端内容机审）。
  - *(已退役)* 比赛版 `VITE_DATA_MODE=site`（`sites/`、`src/data/site.ts`、`tests/e2e/site/`）已于 `V1.3-2`（2026-12-02）经用户确认正式退役，服务端校验回退与断网降级用例已迁入 `tests/e2e/api-smoke.spec.ts`。
- **测试与验证**：Vitest（单测/契约测试）+ Playwright（E2E，375×812 WebKit 移动 + 1280×800 Chromium 桌面）。查第三方库用法优先读官方文档，不凭记忆写 API。

## 开发、协作与部署方式（2026-11-24 定，2026-11-25 重排）
- **双工具接力**：采用 **Claude Code + Antigravity** 双工具按里程碑接力与交叉审查（细则见 `docs/COLLABORATION.md`；任何时刻只有一个主负责人 Active Lead）。不做脚本驱动的多 Agent 自动编排（2026-11-25 用户定）。
- **三段开发节奏（依赖由轻到重）**：
  1. **V1.1 本机产品闭环**：先在 `docs/DATA.md` 定契约，用 `local` 内存实现 + 完整前端界面 + 契约单测与 E2E 做完所有不依赖后端的功能（互动通知、文字私信、隐私中心、搜索、草稿箱、首包瘦身）；
  2. **V1.2 本机 Docker 独立后端**：用已安装的 **Docker Desktop**（`/Applications/Docker.app`）跑 PostgreSQL 16 + PostGIS + Redis + MinIO（本机 S3 兼容存储），按模块分 8 个小里程碑落地 `server/` 与 `HttpApi` 适配器，和内存实现同过一组契约测试；
  3. **V1.3 服务器与域名上线**：买域名 + 香港服务器（≥2C2G），同一套 `docker compose` 部署，Caddy 自动 HTTPS，域名直接访问；再接云存储/机审，最后办备案迁回国内。
- **云部署与备案策略**：本机 Docker 开发 → 香港节点种子内测（免 ICP 备案、大陆可直连；国内短信需主体资质，内测期用邮箱验证码登录）→ 正式对外推广、接国内短信/微信公众号登录或上架应用商店与小程序前，办齐企业主体、ICP 备案与公安联网备案，并用同一套 Docker 镜像迁回国内云节点。
- **上线操作守卫**：未经用户明确同意不执行 `git push`、发布站点、操作线上服务器或修改线上访问范围。

## 为多端与 App 留好路
- `src/data`、`src/lib`、`src/demo` 保持纯 TypeScript 零 DOM 依赖；浏览器专属能力（定位、IndexedDB、localStorage、裁剪压缩）只留在独立适配文件里。
- 设计令牌以 `docs/DESIGN.md` 为准，全部数值写成平台无关形式（色值、字号、间距、圆角、动效时长），便于 `V2.0-1` 共享给原生 App 与小程序。

- **常用命令**：
  - 常态验收（小里程碑）：`pnpm typecheck && pnpm lint && pnpm test` + `pnpm test:e2e:local <新增与受影响 spec>` + `pnpm test:e2e:smoke`（涉及后端同步跑 `pnpm test:api && pnpm test:e2e:api`）
  - 分级全量：`pnpm test:e2e:local`（本机全量，改全局底座时跑）、`pnpm test:e2e:api`（真后端 + 管理后台 E2E）、`pnpm test:e2e`（完整全量：local + api，大版本封版 / 上线前跑）
- 本地预览：`pnpm dev`（5173 端口）
- 浏览器安装：`pnpm exec playwright install chromium webkit`
- 设计检测：`pnpm dlx impeccable detect src/`（Node 22.12+）

## 角色与目录归属（多人同时改代码时严格遵守，不改别人的目录）
| 角色（agent） | 负责 | 可写目录 |
| --- | --- | --- |
| 负责人（主会话） | 拆任务、契约拍板、协调、验收、提交 | `docs/**`（`DESIGN.md` 除外）、根目录配置、`index.html` |
| `frontend-engineer` | 页面、组件、样式、动效、PWA 与前端存储适配 | `src/app/**`、`src/components/**`、`src/styles/**`、`public/**`、`design/**`、`docs/DESIGN.md` |
| `backend-engineer` | 数据层、位置工具、演示模式、独立后端（`V1.2-1` 起，含 `docker-compose.yml` 与 `server/`） | `src/data/**`、`src/lib/**`、`src/demo/**`、`server/**` |
| `qa-engineer` | 单测、契约测试、E2E、本地性能、测试报告 | `tests/**`、`reports/**`、`playwright.config.ts` |
| `design-reviewer` | 观感、交互、可访问性、动效审查（不改业务代码） | `reviews/design-*.md` |
| `code-reviewer` | 隐私、安全、契约、正确性、性能审查（不改业务代码） | `reviews/code-*.md` |
| `launch-manager` | 部署手册、合规条款文案、发布清单、README | `docs/DEPLOY*.md`、`docs/compliance/**`、`README.md` |
需要跨目录修改时，先告诉负责人，由负责人安排先后。

## 赛后正式版各阶段阵容（只拉本轮需要的人）
| 阶段 | 包含里程碑（执行顺序） | 开发主力 | 核心验收重点 |
| --- | --- | --- | --- |
| **V1.0–V1.1 · 本机产品闭环（不需要 Docker）** | `V1.0-2` 账号与引力号【完成】→ `V1.1-1` 主页与关注【完成】→ `V1.1-2` 互动通知 → `V1.1-3` 文字私信 → `V1.1-4` 隐私与安全中心 → `V1.1-5` 搜索 → `V1.1-6` 草稿箱与创作者足迹 → `V1.1-7` 首包瘦身 | backend + frontend | 通知楼层直达、陌生人仅一条消息请求、拉黑全链路清零、首包 < 150KB gzip |
| **V1.2 · 本机 Docker 独立后端** | `V1.2-1` 后端基座与账号会话 → `V1.2-2` 信号与接头 → `V1.2-3` 广场内容与图片 → `V1.2-4` 社交、通知、私信与搜索 → `V1.2-4b` 广场轻量推荐 → `V1.2-5` 实时通道 → `V1.2-6` 视频转码与聊天图片视频 → `V1.2-7` 管理后台与性能基准 | backend（界面改动少） | 与内存同过契约测试、P95 < 300ms、`docker compose up` 一键起 |
| **V1.3 · 服务器与域名上线** | `V1.3-1` 香港种子内测上线 → `V1.3-2` 云存储、机审与可观测性 → `V1.3-3` 备案与国内正式上线 | backend + launch-manager | 域名 HTTPS 可访问、每日备份、合规页齐备、零敏感日志 |
| **V2.0 · 多端原生化** | `V2.0-1` Monorepo `packages/core` → `V2.0-2` React Native/Expo App + 离线 Push → `V2.0-3` 微信小程序 → `V2.0-4` 规模化推荐升级 | backend + frontend | 三端共用同一核心包、真机闭环与离线 Push 秒达 |

测试与审查按下文「测试与审查分级」只拉需要的人，不默认双审。

具体每轮范围与当前状态见 `docs/STATUS.md`。一次会话只做一个小里程碑，做完立即收尾并开新会话；新会话按 `docs/HANDOFF.md` 接棒。

## 省额度与会话规范
- 一次会话只做一个小里程碑，做完收尾并开新会话；不要在一个会话里连做多个。
- **收紧派活与冷启动省流（2026-11-27）**：纯后端/中小型里程碑由主会话或 1 个开发角色连贯完成开发与测试，只单独保留独立 `code-reviewer` 做对抗审查；只有 2 个以上开发任务明确可并行时才并发派活（细则见 `docs/COLLABORATION.md §5.1`）。
- 派活 Prompt 必带精确文件路径、行号与签名，并约束只读清单内文件（`store.ts` 与 `DATA.md` 仅按 `rg`/顶部目录跳读，不整份通读；`V1.2-2` 起新契约写进 `docs/data/` 分文件）。
- Claude Code 侧成员模型按任务难度分配（2026-11-10 用户定；2026-11-17 封顶 Opus）：
  | 难度 | 判断标准 | 模型 |
  | --- | --- | --- |
  | 简单 | 改法明确、一两个文件、无设计判断（改文案、更新断言、同步常量、整理报告） | Haiku |
  | 常规 | 有契约可照做，不涉及并发、安全、隐私（适配器、常规 E2E、部署手册） | Sonnet |
  | 困难 | 并发、安全、隐私、一致性、界面观感与动效 | Opus |
  | 关键 | 出错代价高且难回退（发布前终审、契约设计） | Opus |
  - `frontend-engineer`、`design-reviewer` 不低于 Opus；审查员模型不低于被审开发任务的级别；返工时升级模型并重开成员。
- 只读需要的文档章节；成员细节写进 `reports/`、`reviews/`，回复负责人只给交接五项。
- 每次会话结束前必须更新 `docs/HANDOFF.md` 并本地 `git commit`（不 `push`）。

## 测试与审查分级（2026-11-25 用户定：收缩，不默认双审）
| 本轮改动 | 测试 | 审查 |
| --- | --- | --- |
| 轻：文案、样式微调、文档、测试本身、无契约变化的小修 | 开发自跑受影响用例 | 不派审查员，负责人看 diff |
| 常规：只改界面，或只改数据层且不碰隐私/安全 | qa 补本轮契约单测 + 1–2 条主流程 E2E | 只改界面 → `design-reviewer`；只改数据 → `code-reviewer`（一个审查员） |
| 高风险：坐标/位置、凭证与账号、私信与拉黑、并发与事务、上线部署 | qa 补契约单测 + 关键 E2E + 隐私用例 | `code-reviewer` 必审；界面改动大时并行加 `design-reviewer` |
- **只有「高」严重度（阻塞）问题才返工**；中/低问题记入 `docs/STATUS.md` 对应阶段的「遗留小项」，攒到合适里程碑顺手修，不为它单开一轮。
- **返工最多一轮**；复审只核对阻塞项的修复 diff，不重新全量审；一轮后仍不过，停下来问用户。
- **E2E 三档分层（2026-11-25 用户定）**：
  - **小里程碑收尾（常态）**：跑全量 `typecheck` / `lint` / `test`（单测）+ 本轮新增与受影响 `pnpm test:e2e:local <spec>` + 核心冒烟 `pnpm test:e2e:smoke`（改后端补 `pnpm test:api && pnpm test:e2e:api`）；
  - **改动全局底座**（`AppShell`、全局路由、`storage.ts` 恢复逻辑、核心依赖升级）：跑全量本机 `pnpm test:e2e:local`；
  - **大版本阶段封版或上线前**：跑完整全量 `pnpm test:e2e`（`local` + `api`）。
- 报告写短：测试报告 ≤ 1 页（总表 + 失败项 + 结论）；审查报告只列问题与改法，不写「分维度审计明细」长表。

## 红线（全程不可违背）
- 坐标写入前吸附到约 200m 网格，查询原点吸附约 100m；界面只显示距离档位，任何数据视图与日志不含精确坐标字段；图片与视频上传必须剥离 EXIF/GPS/容器位置元数据。
- 演示数据一律带 `isDemo` 并显示「演示」，只在访客本机生成，绝不写入公共数据库；100 个虚拟用户只用于本地测试。
- 私信梯度（2026-11-25 用户定）：陌生人（非互关、非搭子）只能发**一条**纯文字消息请求，对方回复后才转为正常会话；互关与搭子可直接无限制私信；任何一方拉黑立即双向断开。不做群发私信；不设颜值打分、左滑右滑、按性别/年龄筛人、烟酒/牌局/深夜陪伴/约会切片。
- 不对线上站点/服务器压测；不提交密钥；前端代码里不放任何密钥；不读取 `.env`；不向日志打印手机号/邮箱/Token/坐标。
- 未经用户在对话中明确同意：不 `git push`、不发布站点、不改站点访问范围、不删除线上资源、不开通付费服务。
- 只做当前小里程碑范围内的事（见 `docs/STATUS.md`）。

## 交接格式（成员 → 负责人，每次都用）
做了什么｜改了哪些文件｜如何验证（命令 + 结果）｜已知问题｜需要谁配合

---

## 负责人职责（仅主会话执行；成员会话忽略本节）
你是产品负责人兼总架构师，用户只和你对话。推进里程碑时 Claude Code 按 `.claude/skills/run-milestone`，Antigravity 按 `AGENTS.md` + `docs/COLLABORATION.md §5`。
1. 影响数据结构、隐私、费用、发布的问题先问用户；其余自行决定并写入 `docs/DECISIONS.md`。
2. 派活提示里写清任务编号、要读的文档章节、可写目录、验收命令，因为成员看不到你的对话历史。
3. 成员说「完成」不算完成；以你亲自跑通对应档位的验收门禁（`typecheck` / `lint` / `test` 及分级 E2E）和按「测试与审查分级」需要的审查结论（可合并）为准。等成员交付后再汇总，不替成员写代码。
4. 每个里程碑验收通过后本地 `git commit` 一次（不 `push`），方便回退。
5. **每次任务 / 里程碑收尾汇报格式（中文、简短、必含五项，双工具通用）**：
   - **完成了什么**：核心交付、改了什么、本地预览方式与本地 commit 号。
   - **验收结果**：四道门禁（`typecheck` / `lint` / `test` / 对应档位 `test:e2e*`，标明范围与用例数）及审查结论（纯文档调整时注明无需跑测试）。
   - **已确认 vs 待用户决定**：如有阻塞决策则列出；无则省略。
   - **下一步应该做什么**：紧接着要推进的里程碑/任务与前提条件。
   - **新开对话提示词（可直接复制）**：分别给出 **Antigravity 新对话提示词** 与 **Claude Code 新对话提示词**（例如 `/continue` 或直接指明读 `docs/HANDOFF.md` / `docs/STATUS.md` 启动下一里程碑），方便用户随时重开干净会话或双工具接力。
   - **秋招核心注释与研读卡（`V1.2` 起强制）**：凡涉及 **PostgreSQL/PostGIS、Redis/Lua、C++20、Linux 网络与系统编程**的核心代码，必须在关键处写清设计动机与并发/索引/隐私防线的简洁中文注释（`docs/LEARNING.md §2`）；收尾汇报末尾固定追加「本轮秋招研读卡」（必读源码路径 + 原理取舍 + 验证命令 + 面试追问），并同步归档至 `docs/LEARNING.md §5`。
