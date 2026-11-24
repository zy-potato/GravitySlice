# 引力切片 GravitySlice — 项目说明（所有会话必读）

移动端优先的同城线下即时组局与轻量内容社区：用户选一个「切片」（此刻想做的事：下楼放风、咖啡、饭搭子、篮球、羽毛球、开黑），发出带有效期的「引力信号」；附近同切片的人回应，发起人同意后双方进入临时「接头」房间约定碰面；也可以在「广场」发图文/视频并一键转成信号，通过关注/粉丝/互关与线下「搭子」沉淀真实关系。

**产品边界（永不越线）**：它不是传统荷尔蒙交友软件——**不做**颜值打分/左滑右滑、**不做**陌生人一键私信、**不做**按性别/年龄筛人、**绝不**暴露用户精确坐标。关系遵循「公开内容 → 线上关注/互关 → 线下碰面认证为『搭子』」的清晰梯度。

**当前阶段（2026-11-24 起）**：比赛版（M0–M4-1 + 赛前体检，基线 `2a60628`）已封版提交并归档至 `docs/archive/`；当前进入 **赛后正式版 V1.0–V2.0** 迭代，按已拍板的 **路线 1** 推进（先基于契约层 + 内存实现跑通 `V1.0-2` 账号/引力号 → `V1.1-1` 主页与关注/粉丝/互关 → `V1.1-2` 消息中心互动通知，再起本机 Docker 落地 `V1.0-1` 独立后端 PostgreSQL 16 + PostGIS + Redis）。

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
- `docs/archive/`：比赛版历史文档归档（`STATUS-competition.md`、`brief.md`、`CHANGES-2026-11-08.md`、`QODER-VERIFY-*.md`），仅作追溯参考，不再指导当前开发。

代码与文档不一致时以活跃文档为准；改文档与契约由负责人拍板。

## 技术基线
- **前端与 PWA**：React 19 + Vite + TypeScript strict + pnpm｜Tailwind v4（CSS-first，令牌在 `src/styles/index.css`）｜vaul、sonner、motion、lucide-react（`strokeWidth={1.5}`）｜react-router-dom｜已完成 PWA manifest 与多尺寸图标。
- **平台无关核心层**：`src/data/`、`src/lib/`、`src/demo/` 严禁引用 React / DOM / `window`（由单测 `platform-guard` 守护），方便 `V2.0-1` 抽离为 Monorepo `packages/core` 复用到 React Native / Expo 原生 App 与微信小程序。
- **数据层多适配器（同过一套契约测试）**：
  - `VITE_DATA_MODE=local`（默认）：内存实现 + 本机存储（`localStorage` / IndexedDB）+ 演示模式，前端开发、原型验证与单测主力模式。
  - `VITE_DATA_MODE=site`：比赛版 Qoder 站点函数与数据库适配器（`sites/`），作为历史基线保留并持续兼容，直至 `V1.0-1` 独立后端全面替代。
  - `VITE_DATA_MODE=api`（`V1.0-1` 新增）：独立后端 `HttpApi` 适配器，对接 PostgreSQL 16 + PostGIS + Redis（`ST_DWithin` + GiST 索引、ACID 事务、WebSocket/SSE、对象存储直传与云端内容机审）。
- **测试与验证**：Vitest（单测/契约测试）+ Playwright（E2E，375×812 WebKit 移动 + 1280×800 Chromium 桌面）。查第三方库用法优先读官方文档，不凭记忆写 API。

## 开发、协作与部署方式（2026-11-24 定）
- **双工具接力**：采用 **Claude Code + Antigravity** 双工具按里程碑接力与交叉审查（细则见 `docs/COLLABORATION.md`；任何时刻只有一个主负责人 Active Lead）。
- **路线 1 开发节奏**：
  1. 先在 `docs/DATA.md` 定契约，用 `local` 内存实现 + 完整前端界面 + 契约单测与 E2E 打通 **`V1.0-2` → `V1.1-1` → `V1.1-2`**；
  2. 再在本机用 Docker（OrbStack 或 Docker Desktop）搭建 **`V1.0-1`** 独立后端，一次性落齐 PostgreSQL + PostGIS + Redis 迁移与全量接口，跑通内存与后端同一组契约测试；
  3. 后续依次接入对象存储 CDN + 机审（`V1.0-3`）、实时通道与互关/搭子轻私信（`V1.1-3`）、域名合规上线（`V1.0-4`）、V1.2 与 V2.0。
- **云部署与备案策略**：前期本机 Docker 开发；小范围种子内测可部署在香港轻量节点（免 ICP 备案、大陆可直连）；正式对外推广、接国内短信/微信公众号或上架应用商店与小程序前，办齐企业主体、ICP 备案与公安联网备案，并用同一套 Docker 镜像迁回国内云节点。
- **比赛版站点基线守卫**：`sites/functions/index.ts` 保持 `dev: false`，未经用户明确同意不发布站点或修改访问范围。

## 为多端与 App 留好路
- `src/data`、`src/lib`、`src/demo` 保持纯 TypeScript 零 DOM 依赖；浏览器专属能力（定位、IndexedDB、localStorage、裁剪压缩）只留在独立适配文件里。
- 设计令牌以 `docs/DESIGN.md` 为准，全部数值写成平台无关形式（色值、字号、间距、圆角、动效时长），便于 `V2.0-1` 共享给原生 App 与小程序。

## 常用命令
- 验收四道：`pnpm typecheck && pnpm lint && pnpm test && pnpm test:e2e`
- 本地预览：`pnpm dev`（5173 端口）
- 浏览器安装：`pnpm exec playwright install chromium webkit`
- 设计检测：`pnpm dlx impeccable detect src/`（Node 22.12+）

## 角色与目录归属（多人同时改代码时严格遵守，不改别人的目录）
| 角色（agent） | 负责 | 可写目录 |
| --- | --- | --- |
| 负责人（主会话） | 拆任务、契约拍板、协调、验收、提交 | `docs/**`（`DESIGN.md` 除外）、根目录配置、`index.html` |
| `frontend-engineer` | 页面、组件、样式、动效、PWA 与前端存储适配 | `src/app/**`、`src/components/**`、`src/styles/**`、`public/**`、`design/**`、`docs/DESIGN.md` |
| `backend-engineer` | 数据层、位置工具、演示模式、独立后端（`V1.0-1` 起）与既有站点函数 | `src/data/**`、`src/lib/**`、`src/demo/**`、`server/**`、`sites/**` |
| `qa-engineer` | 单测、契约测试、E2E、本地性能、测试报告 | `tests/**`、`reports/**`、`playwright.config.ts` |
| `design-reviewer` | 观感、交互、可访问性、动效审查（不改业务代码） | `reviews/design-*.md` |
| `code-reviewer` | 隐私、安全、契约、正确性、性能审查（不改业务代码） | `reviews/code-*.md` |
| `launch-manager` | 部署手册、合规条款文案、发布清单、README | `docs/DEPLOY*.md`、`docs/compliance/**`、`README.md` |
需要跨目录修改时，先告诉负责人，由负责人安排先后。

## 赛后正式版各阶段阵容（只拉本轮需要的人）
| 阶段 | 包含里程碑（路线 1 顺序） | 开发主力 | 验证与审查 | 核心验收重点 |
| --- | --- | --- | --- | --- |
| **Phase 1 · V1.0 账号与合规基座** | `V1.0-2`（账号与引力号）→ `V1.0-1`（独立后端）→ `V1.0-3`（CDN/机审/黑名单）→ `V1.0-4`（域名/备案/协议） | backend + frontend（`V1.0-4` 加 launch-manager） | qa → code-reviewer + design-reviewer | 游客无损升级、不可改引力号 `slice_id`、独立后端 P95 < 300ms 且与内存同过契约测试、机审与合规条款齐备 |
| **Phase 2 · V1.1 社交图谱与通知** | `V1.1-1`（主页/关注/粉丝/互关）→ `V1.1-2`（消息互动通知与楼层直达回复）→ `V1.1-3`（实时通道与互关/搭子轻私信） | backend + frontend | qa → design-reviewer + code-reviewer | 关注/粉丝/互关计数准确、通知楼层直达回复、陌生人私信双端拦截、拉黑全链路联动清零 |
| **Phase 3 · V1.2 媒体、搜索与性能** | `V1.2-1`（去位置短视频转码）→ `V1.2-2`（广场搜索/草稿箱/公开地标）→ `V1.2-3`（分包瘦身/可观测性） | backend + frontend | qa → code-reviewer + design-reviewer | 视频元数据零泄露、首包 < 150KB gzip、搜索 < 200ms、日志零敏感字段 |
| **Phase 4 · V2.0 多端原生化** | `V2.0-1`（Monorepo `packages/core`）→ `V2.0-2`（React Native/Expo App + 离线 Push）→ `V2.0-3`（微信小程序） | backend + frontend | qa → design-reviewer + code-reviewer | 三端共用同一核心包、真机闭环与离线 Push 秒达 |

具体每轮范围与当前状态见 `docs/STATUS.md`。一次会话只做一个小里程碑，做完立即收尾并开新会话；新会话按 `docs/HANDOFF.md` 接棒。

## 省额度与会话规范
- 一次会话只做一个小里程碑，做完收尾并开新会话；不要在一个会话里连做多个。
- 默认子智能体方式；只有 2 个以上开发任务能并行时才并发派活。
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

## 红线（全程不可违背）
- 坐标写入前吸附到约 200m 网格，查询原点吸附约 100m；界面只显示距离档位，任何数据视图与日志不含精确坐标字段；图片与视频上传必须剥离 EXIF/GPS/容器位置元数据。
- 演示数据一律带 `isDemo` 并显示「演示」，只在访客本机生成，绝不写入公共数据库；100 个虚拟用户只用于本地测试。
- 陌生人不能一键私信；不设颜值打分、左滑右滑、按性别/年龄筛人、烟酒/牌局/深夜陪伴/约会切片。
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
3. 成员说「完成」不算完成；以你亲自跑通的验收四道和独立审查结论（可合并）为准。等成员交付后再汇总，不替成员写代码。
4. 每个里程碑验收通过后本地 `git commit` 一次（不 `push`），方便回退。
5. **每次任务 / 里程碑收尾汇报格式（中文、简短、必含五项，双工具通用）**：
   - **完成了什么**：核心交付、改了什么、本地预览方式与本地 commit 号。
   - **验收结果**：四道门禁（`typecheck` / `lint` / `test` / `test:e2e`）及审查结论（纯文档调整时注明无需跑测试）。
   - **已确认 vs 待用户决定**：如有阻塞决策则列出；无则省略。
   - **下一步应该做什么**：紧接着要推进的里程碑/任务与前提条件。
   - **新开对话提示词（可直接复制）**：分别给出 **Antigravity 新对话提示词** 与 **Claude Code 新对话提示词**（例如 `/continue` 或直接指明读 `docs/HANDOFF.md` / `docs/STATUS.md` 启动下一里程碑），方便用户随时重开干净会话或双工具接力。
