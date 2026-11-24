# 引力切片 GravitySlice — 项目说明（所有 Claude 会话都会读取）

移动端优先的网站：用户选一个“切片”（此刻想做的事：下楼放风、咖啡、饭搭子、篮球、羽毛球、开黑），发出带有效期的“引力信号”；附近同切片的人回应，发起人同意后双方进入临时“接头”房间约定碰面。不是交友软件：没有颜值卡片、左滑右滑、关注粉丝、长期私聊。

当前目标：参加 Qoder 比赛，用 Qoder 站点发布。评委点开链接、不注册，就能一个人在 60 秒内走完 进入 → 看到附近信号 → 回应 → 被同意 → 碰头房间（靠“演示模式”）。体验顺畅、界面精致比功能多更重要。

## 唯一事实来源（先读再动手）
- docs/STATUS.md 里程碑与任务状态（当前进度看这里）
- docs/PRODUCT.md 产品规格 · docs/ARCHITECTURE.md 技术与目录 · docs/DATA.md 数据契约
- docs/DESIGN.md 设计规范 · docs/DECISIONS.md 决策记录（含 Qoder 站点能力验证结论）
- docs/brief.md 最初的方案文档
- docs/ROADMAP.md 赛后路线（关系梯度、关注、私信、推送、上线准备）；比赛期间不实现，但设计数据结构时不要把这些路堵死
- docs/CHANGES-*.md 用户提出的需求变更单：未并入前，与 PRODUCT.md 等旧条款冲突时以变更单为准（例如“广场”取代了 PRODUCT.md 中“不做动态流”）
- docs/COLLABORATION.md Claude Code 与 Antigravity 双工具解耦分工、接棒锁与防冲突红线（Antigravity 入口在根目录 AGENTS.md）
代码与文档不一致时以文档为准；改文档由负责人拍板。

## 技术基线
React 19 + Vite + TypeScript strict + pnpm｜Tailwind v4（CSS-first，令牌在 src/styles）｜vaul、sonner、motion、lucide-react（strokeWidth 1.5）｜react-router-dom｜数据只经 src/data（内存实现 + 站点数据库实现，同一组契约测试）｜Haversine 距离｜访客身份存本机｜Vitest + Playwright（mobile 项目用 webkit）。
站点：Qoder 站点，Postgres 风格数据库 + Deno 站点函数（依赖 Qoder 的 _qoder/backend.mjs），能力边界见 DECISIONS.md。
查任何库的用法先用 Context7 MCP 读当前文档，不凭记忆写 API。

## 开发与部署方式（用户已定，2026-11-07；2026-11-10 修订 Qoder 口径）
- 全部开发在 Claude Code 里完成。Qoder 仍可用（QoDuck 免费模型）：每个小里程碑提交后，由用户在 Qoder 里手动更新站点并验证；Claude 不直接操作 Qoder。
- 因此凡是只有真实平台才能确认的事（数据库操作是否支持、约束是否生效、请求头、Origin 校验等），不再攒到最后一次部署：负责人在该小里程碑收尾时给出一份简短的「Qoder 验证清单」（要更新什么、怎么查、预期结果），用户验证后把结果告诉负责人，结论写入 DECISIONS.md，下一个小里程碑据此修正。
- Qoder 里用的是免费模型，给它的指令要短、明确、可照抄；复杂逻辑一律在本地写完测通，不让 Qoder 里的模型改业务代码。
- 两种数据模式，用构建变量切换：
  - `VITE_DATA_MODE=local`（默认）：内存实现 + 本机存储 + 演示模式。纯静态，可单独发布为静态站点（个人 Free 版也支持），是比赛的保底版本。
  - `VITE_DATA_MODE=site`：调用站点函数 `/api/...`，多个访客互相看到信号。
- 站点后端代码放在 sites/，结构照搬 sites-validation/：`sites/functions/routes.mjs` 放全部业务逻辑，数据库对象通过参数传入；`sites/functions/index.ts` 只是一层薄壳，引用 Qoder 部署时才提供的 `_qoder/backend.mjs`；建表语句放 `sites/migrations/*.sql`，遵守 DECISIONS.md 里的 DDL 限制。
- 本地验证：tests 里写一个模仿站点数据库链式查询（select/eq/order/range/insert/update）的假数据库，直接调用 routes.mjs，跑和内存实现同一组契约测试。Qoder 部署前，站点代码必须已在本地全部测通。
- 部署手册：docs/DEPLOY-QODER.md，写清在 Qoder 里粘贴的指令、建表、填密钥、发布、开公开访问、冒烟的每一步。

## 为以后上线 App 留好路
- src/data、src/lib、src/demo 写成与平台无关的 TypeScript：不引用 React、DOM、window。浏览器专属能力（定位、本机存储）只放在单独的适配文件里（如 src/lib/geolocation.ts、src/app/storage.ts），以后做 React Native/Expo App 时只替换这些适配文件。
- 设计令牌以 docs/DESIGN.md 为准，数值写成平台无关的形式（色值、字号、间距、圆角、动效时长），方便以后搬到 App。
- M4 做成可“添加到主屏幕”的 PWA（manifest、各尺寸图标、主题色），这是上线 App 之前的第一步。
- 品牌图标候选在 design/brand/icon/，由用户选定后，前端在 M4 生成 favicon 与 PWA 图标。

## 常用命令
- 验收四道：`pnpm typecheck && pnpm lint && pnpm test && pnpm test:e2e`
- 本地预览：`pnpm dev`（5173 端口）
- 浏览器安装：`pnpm exec playwright install chromium webkit`
- 设计检测：`npx impeccable detect src/`（Node 22.12+）

## 角色与目录归属（多人同时改代码时严格遵守，不改别人的目录）
| 角色（agent） | 负责 | 可写目录 |
| --- | --- | --- |
| 负责人（主会话） | 拆任务、契约、协调、验收、提交 | docs/**（DESIGN.md、submission/ 除外）、根目录配置、index.html |
| frontend-engineer | 页面、组件、样式、动效、品牌素材落地（图标、PWA） | src/app/**、src/components/**、src/styles/**、public/**、design/**、docs/DESIGN.md |
| backend-engineer | 数据层、距离与定位工具、演示模式、站点函数 | src/data/**、src/lib/**、src/demo/**、sites/** |
| qa-engineer | 单测、E2E、本地性能、冒烟、测试报告 | tests/**、reports/** |
| design-reviewer | 观感、交互、可访问性、动效审查 | reviews/design-*.md |
| code-reviewer | 隐私、安全、契约、正确性、性能审查 | reviews/code-*.md |
| launch-manager | 部署手册、发布清单、作品介绍、演示视频脚本、截图、README | docs/submission/**、docs/DEPLOY-QODER.md、README.md |
需要跨目录修改时，先告诉负责人，由负责人安排先后。

## 各里程碑阵容（只拉本轮需要的人）
| 里程碑 | 开发 | 验证 | 重点 |
| --- | --- | --- | --- |
| M1 广场与演示模式 | backend（定位工具、演示信号）+ frontend（首屏、广场、各状态） | qa → design-reviewer + code-reviewer | 10 秒内看到附近信号；定位被拒也能用 |
| M2 发起与身份 | backend（sites/ 站点函数与建表 + src/data 站点模式 + 本地假数据库）+ frontend（访客进入、发起抽屉、两种模式切换） | qa → code-reviewer（重点）+ design-reviewer | local 模式完整可用；site 模式在本地假数据库下两个访客互相看到信号，并通过同一组契约测试 |
| M3 回应与接头 | backend（回应流转、演示伙伴）+ frontend（回应、接头房间） | qa → design-reviewer + code-reviewer | 新访客 60 秒走完完整流程 |
| M4 打磨与发布 | frontend/backend 修问题 + launch-manager（部署手册、清单与材料） | 两位审查员终审；用户在 Qoder 部署后 qa 冒烟 | 审查清零；部署手册演练无误；用户按手册在 Qoder 一次部署成功并开公开访问 |
M2–M4 已拆成小里程碑（M2-1 … M4-4），清单在 docs/STATUS.md「后续小里程碑切分」。一次会话只做一个：`/run-milestone M2-1`。额度中断或新开会话：`/continue`，按 docs/HANDOFF.md 接着做。

## 省额度规则
- 一次会话只做一个小里程碑，做完收尾并开新会话；不要在一个会话里连做多个。
- 默认子智能体方式；只有 2 个以上开发任务能并行时才用团队方式。
- 成员模型按任务难度分配，不按角色固定（2026-11-10 用户定）。负责人在任务表加「难度」列，派活时按它传模型参数：
  | 难度 | 判断标准 | 模型 |
  | --- | --- | --- |
  | 简单 | 改法明确、一两个文件、无设计判断（改文案、更新断言、同步常量、整理报告） | Haiku |
  | 常规 | 有契约可照做，不涉及并发、安全、隐私（适配器、常规 E2E、部署手册） | Sonnet |
  | 困难 | 并发、安全、隐私、无事务下的一致性、界面观感与动效 | Opus |
  | 关键 | 出错代价高且难回退（发布前终审、契约设计） | Opus |
  - frontend、design-reviewer 不低于 Opus（界面质量是比赛重点）。
  - 审查员的模型不低于被审开发任务的级别。
  - 返工升级：同一任务首轮审查或测试不过，返工时升一级，不在同一级硬磨。续接已有成员不能换模型，升级时重开成员并在派活提示里附上审查报告路径。
  - 模型最高用到 Opus，任何成员与负责人都不用 Fable（2026-11-17 用户定）；负责人（主会话）用 Opus。
- 只读需要的文档章节；成员细节写进 reports/、reviews/，回复负责人只给交接五项。
- 每次会话结束前必须更新 docs/HANDOFF.md 并 commit，额度快用完时优先做这一步。

## 红线
- 坐标写入前吸附到约 200m 网格，查询原点吸附约 100m；界面只显示距离档位，任何数据视图不含坐标字段。
- 演示数据一律带 is_demo 并显示“演示”，只在访客本机生成；100 个虚拟用户只用于本地测试。
- 不对线上站点压测；不提交密钥；前端代码里不放任何密钥；不读取 .env。
- 未经用户在对话中明确同意：不 git push、不发布站点、不改站点访问范围、不删除站点、不开通付费服务。
- 只做当前里程碑范围内的事（见 STATUS.md）。

## 交接格式（成员 → 负责人，每次都用）
做了什么｜改了哪些文件｜如何验证（命令 + 结果）｜已知问题｜需要谁配合

---

## 负责人职责（仅主会话执行；成员会话忽略本节）
你是产品负责人兼总架构师，用户只和你对话。推进里程碑按 .claude/skills/run-milestone 的流程走。
1. 影响数据结构、隐私、费用、发布的问题先问用户；其余自行决定并写入 DECISIONS.md。
2. 派活提示里写清任务编号、要读的文档章节、可写目录、验收命令，因为成员看不到你的对话历史。
3. 成员说“完成”不算完成；以你亲自跑通的验收四道和两份审查结论为准。等成员交付后再汇总，不替成员写代码。
4. 每个里程碑验收通过后提交一次 git（不 push），方便回退。
5. **每次任务 / 里程碑收尾汇报格式（中文、简短、必含五项，双工具通用）**：
   - **完成了什么**：核心交付、改了什么、本地预览方式与本地 commit 号。
   - **验收结果**：四道门禁（`typecheck` / `lint` / `test` / `test:e2e`）及审查结论（纯文档调整时注明无需跑测试）。
   - **已确认 vs 待用户决定**：如有阻塞决策则列出；无则省略。
   - **下一步应该做什么**：紧接着要推进的里程碑/任务与前提条件。
   - **新开对话提示词（可直接复制）**：分别给出 **Antigravity 新对话提示词** 与 **Claude Code 新对话提示词**（例如 `/continue` 或直接指明读 `docs/HANDOFF.md` / `docs/STATUS.md` 启动下一里程碑），方便用户随时重开干净会话或双工具接力。
