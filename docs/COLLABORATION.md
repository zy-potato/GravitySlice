# COLLABORATION.md — Claude Code 与 Antigravity 双工具解耦与协作契约

> 制定日期：2026-11-21（用户确认）；2026-11-24 更新为赛后正式版协作安排；2026-11-25 里程碑重排并收缩测试与审查。
> 原则：规范唯一事实来源仍是 `CLAUDE.md` 与 `docs/`；双工具共享同一套文档与验收标准，按职责与里程碑解耦，避免文件冲突与上下文割裂。

## 1. 主负责人（Active Lead）与交接锁

- 任何时刻只允许**一个工具**担任当前轮次的**主负责人（Active Lead）**，独占以下权限：
  - 更新 `docs/STATUS.md`、`docs/HANDOFF.md`、`docs/DECISIONS.md`
  - 执行最终四道验收与本地 `git commit`
- `docs/HANDOFF.md` 顶部固定记录 `当前接棒：Claude Code` 或 `当前接棒：Antigravity`（或 `待新开会话启动 <里程碑>`）。
- 切换工具或新开对话必须遵守**交接锁**：
  1. 交棒方把当前进度写入 `docs/HANDOFF.md` 并执行本地 `git commit`（未结项则提交为 `<里程碑> 进行中：<停在哪>`）。
  2. 若一方因额度耗尽未及 commit，接棒方先用 `git status`、`git log -n 5`、`test-results/.last-run.json` 与 `reviews/`、`reports/` 核查现场，补齐验证与 commit 后再推进。
  3. 每次任务或里程碑完成向用户汇报时，必须包含：**完成了什么**、**验收结果**、**下一步应该做什么**，以及可直接复制的 **Antigravity 新对话提示词** 与 **Claude Code 新对话提示词**（见 `CLAUDE.md` 负责人职责第 5 条）。

## 2. 职责与角色分工（常态优先 + 额度受限时无缝接力）

沿用 `CLAUDE.md` 的目录归属表，双工具按各自优势划分常态主担角色；任意一方额度不足时，另一方均可接力整轮任务：

| 角色 / 领域 | 可写目录 | 常态主担 | 协同 / 交叉审查 |
| --- | --- | --- | --- |
| 负责人（Active Lead） | `docs/**`（`DESIGN.md` 除外）、根目录配置、`index.html` | 按里程碑交替（谁有额度谁接棒） | 经 `docs/HANDOFF.md` 与 `git commit` 传棒 |
| `backend-engineer` | `src/data/**`、`src/lib/**`、`src/demo/**`、`server/**`、`sites/**` | Claude Code / Antigravity 均可按轮次接力 | 另一工具或独立 `code-reviewer` 交叉审查 |
| `frontend-engineer` | `src/app/**`、`src/components/**`、`src/styles/**`、`public/**`、`design/**`、`docs/DESIGN.md` | Antigravity 优先（配合浏览器实测 375/1280） | Claude Code 复核复杂状态逻辑或做 `design-reviewer` |
| `qa-engineer` | `tests/**`、`reports/**`、`playwright.config.ts` | 跟随当前主负责人 | 严禁两边同时运行 Playwright |
| `code-reviewer` / `design-reviewer` | `reviews/code-*.md`、`reviews/design-*.md` | 按 `CLAUDE.md` 测试与审查分级按需派（推荐跨工具互审） | 只因阻塞问题返工，最多一轮 |
| `launch-manager` | `docs/DEPLOY*.md`、`docs/compliance/**`、`README.md` | Antigravity 主担 | Claude Code 复核安全、合规与隐私边界 |

## 3. 赛后正式版里程碑划分（2026-11-25 重排）

> 里程碑清单、范围与状态唯一以 `docs/STATUS.md` 为准，这里只记分工倾向。旧编号对照见 `docs/DECISIONS.md` 2026-11-25 条目。

| 阶段 | 推荐主担 | 说明 |
| --- | --- | --- |
| **V1.1 本机产品闭环**（`V1.1-2` ~ `V1.1-7`） | 界面偏重的（通知、私信、隐私中心、搜索）Antigravity 优先；数据层偏重的两边均可 | 只需 `pnpm dev` |
| **V1.2 本机 Docker 后端**（`V1.2-1` ~ `V1.2-7`） | Claude Code 优先（后端、事务、隐私审查）；Antigravity 交叉审查 | 本机 Docker Desktop；同一时刻只允许一方起 compose |
| **V1.3 服务器与域名上线**（`V1.3-1` ~ `V1.3-3`） | Antigravity `launch-manager` 写手册 + Claude Code 安全终审 | 付费与发布动作逐项问用户 |
| **V2.0 多端** | 按小里程碑接力 | — |

**测试与审查分级**：两边共用 `CLAUDE.md`「测试与审查分级」，不再默认每轮双审、两轮复审；只有阻塞问题返工，且最多一轮。

## 4. 防冲突红线（双工具共同遵守）

1. **先提交再切换**：不在有未提交改动的工作树上直接换另一个工具改代码。
2. **单工作树单写者**：默认按小里程碑串行接力；若确需双工具同时并行开发，必须对其中一方开独立 `git worktree` 并严守 `CLAUDE.md` 目录归属，禁止同时修改 `docs/STATUS.md`、`docs/HANDOFF.md`、`docs/DECISIONS.md`。
3. **测试与端口独占**：不能两边同时启动 `pnpm dev`（5173）、`pnpm test:e2e*`（按 `GS_E2E_SCOPE` 占用 5199 或 5197–5198 端口及 `test-results/`）或 `docker compose`（V1.2 起）。
4. **私有配置互不越界**：Antigravity 不修改 `.claude/`；Claude Code 不修改 `.agents/`；两边交付统一以四道验收（`pnpm typecheck && pnpm lint && pnpm test` + 按 `CLAUDE.md` 三档分级的 `pnpm test:e2e*`）为准。

## 5. Antigravity 原生多智能体编排（2026-11-22 启用）

当 Antigravity 担任主负责人推进多模块里程碑时，通过原生子智能体（`define_subagent` / `invoke_subagent`）组建与 `.claude/agents/` 等效的角色团队（**不修改 `.claude/`**）。子智能体定义为会话级，每次新对话首轮**只注册本轮按「测试与审查分级」需要的角色**（不必每次五个都注册）：

| 子智能体 | 职责与可写边界 | 隔离与协作约定 |
| --- | --- | --- |
| `backend-engineer` | `src/data/**`、`src/lib/**`、`src/demo/**`、`server/**`、`sites/**` | 可与前端按约定接口签名并行，绝不触碰界面与测试目录 |
| `frontend-engineer` | `src/app/**`、`src/components/**`、`src/styles/**`、`public/**`、`index.html`、`docs/DESIGN.md` | 绝不触碰数据层、服务端与测试目录 |
| `qa-engineer` | `tests/**`、`playwright.config.ts`、`reports/test-*.md` | 等前后端交付后再启动，独占 Playwright 端口与产物目录 |
| `code-reviewer` | **仅写 `reviews/code-*.md`** | 独立上下文对抗审查 `git diff`，严禁改业务代码 |
| `design-reviewer` | **仅写 `reviews/design-*.md`** | 独立上下文审查观感/无障碍/动效与 375/1280 渲染，严禁改业务代码 |

- 负责人（Active Lead）负责任务拆解、接口对齐、验收四道门禁、更新 `docs/STATUS.md` / `docs/HANDOFF.md` 与本地 `git commit`。
- 任一审查员提出**阻塞**问题时，由原开发子智能体返工一轮，审查员只核对修复 diff；中/低问题记入 `docs/STATUS.md`「遗留小项」，不返工。

### 5.1 V1.2 冷启动省流与收紧派活约定（2026-11-27）

为消除每轮新会话主 Agent 与子智能体的冷启动重复读盘开销，自 `V1.2-2` 起固定遵守以下三条：

1. **收紧子智能体拆分数（默认「开发连贯做 + 独立 `code-reviewer` 对抗审」）**：
   - `V1.2` 纯后端/适配器类或中小型里程碑，不再默认一口气拆 4 个冷启动子智能体；由**主会话**（或最多 1 个 `backend-engineer`）连贯完成契约、服务端实现、适配器与 API/单元测试，只单独开 **1 个**独立上下文的 `code-reviewer` 做对抗审查；
   - 仅当同一轮前后端都有较大改动且明显可并行时（如 `V1.2-6` 或界面大改），才按需并行派发 `frontend-engineer` / `qa-engineer`。
2. **派活 Prompt 必带坐标与读取上限硬约束**：
   - 主会话在派活前先用 `grep`/`rg` 定位好精确文件路径、行号范围与接口签名，直接写进子智能体 Prompt；
   - 每个开发/测试子智能体 Prompt 固定附带硬约束：**「只读清单内文件的指定行段，读取次数不超过 6 次即必须开始写代码，严禁通读 `src/data/store.ts` 或整份 `docs/DATA.md`」**。
3. **文档与新代码模块化防膨胀**：
   - **契约分文件**：自 `V1.2-2` 起新增后端契约按模块独立落盘至 `docs/data/<milestone>-<domain>.md`（如 `docs/data/v1.2-2-signals.md`），并在 `docs/DATA.md` 顶部目录登记索引，不再往 3,200+ 行的 `docs/DATA.md` 尾部无限追加；
   - **`store.ts` 保持冻结基线**：`src/data/store.ts`（9,090 行）作为 `local` 内存基线不再特意停下来拆分（需核对文案/规则时直接 `rg` 定位行段，留待 `V2.0-1` 抽离 `packages/core` 时按域拆分）；
   - **新增服务端与适配器按域切分**：`server/src/{routes,services}/` 保持按业务域小文件组织；`V1.2-2` 起 `src/data/http.ts` 若继续扩展，按域拆至 `src/data/http/*.ts`（单文件建议 `<= 500` 行），避免长出新的巨型文件。
