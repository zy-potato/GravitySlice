# COLLABORATION.md — Claude Code 与 Antigravity 双工具解耦与协作契约

> 制定日期：2026-11-21（用户确认）。
> 原则：规范唯一事实来源仍是 `CLAUDE.md` 与 `docs/`；双工具共享同一套文档与验收标准，按职责与里程碑解耦，避免文件冲突与上下文割裂。

## 1. 主负责人（Active Lead）与交接锁

- 任何时刻只允许**一个工具**担任当前轮次的**主负责人（Active Lead）**，独占以下权限：
  - 更新 `docs/STATUS.md`、`docs/HANDOFF.md`、`docs/DECISIONS.md`
  - 执行最终四道验收与本地 `git commit`
- `docs/HANDOFF.md` 顶部固定记录 `当前接棒：Claude Code` 或 `当前接棒：Antigravity`。
- 切换工具（包括因额度暂停而交接）必须遵守**交接锁**：
  1. 交棒方把当前进度写入 `docs/HANDOFF.md` 并执行 `git commit`（未结项则提交为 `<里程碑> 进行中：<停在哪>`）。
  2. 若一方因额度耗尽未及 commit，接棒方先用 `git status`、`git log -n 5`、`test-results/.last-run.json` 与 `reviews/`、`reports/` 核查现场，补齐验证与 commit 后再推进。
  3. 每次任务或里程碑完成向用户汇报时，必须包含：**完成了什么**、**下一步应该做什么**，以及可直接复制的 **Antigravity 新对话提示词** 与 **Claude Code 新对话提示词**（见 `CLAUDE.md` 负责人职责第 5 条）。

## 2. 职责与角色分工（常态优先 + 额度受限时无缝接力）

沿用 `CLAUDE.md` 的目录归属表，双工具按各自优势划分常态主担角色；任意一方额度不足时，另一方均可接力整轮任务：

| 角色 / 领域 | 可写目录 | 常态主担 | 协同 / 交叉审查 |
| --- | --- | --- | --- |
| 负责人（Active Lead） | `docs/**`（`DESIGN.md`、`submission/` 除外）、根目录配置、`index.html` | 按里程碑交替（谁有额度谁接棒） | 经 `docs/HANDOFF.md` 与 `git commit` 传棒 |
| `backend-engineer` | `src/data/**`、`src/lib/**`、`src/demo/**`、`sites/**` | Claude Code 优先（额度暂停时 Antigravity 接力） | 另一工具担任 `code-reviewer` 跨模型审查 |
| `frontend-engineer` | `src/app/**`、`src/components/**`、`src/styles/**`、`public/**`、`design/**`、`docs/DESIGN.md` | Antigravity 优先（配合浏览器 Agent 做 375/1280 实测） | Claude Code 复核复杂状态逻辑或做 `design-reviewer` |
| `qa-engineer` | `tests/**`、`reports/**` | 跟随当前主负责人 | 严禁两边同时运行 Playwright |
| `code-reviewer` / `design-reviewer` | `reviews/code-*.md`、`reviews/design-*.md` | **跨工具互审**（A 写代码 → B 审） | 返工最多两轮，沿用 `run-milestone` 规则 |
| `launch-manager` | `docs/DEPLOY-QODER.md`、`docs/submission/**`、`README.md` | Antigravity 主担 | Claude Code 复核技术与隐私边界 |

## 3. 剩余里程碑任务划分（2026-11-21 定）

| 里程碑 | 主担工具 | 协同方 | 验收重点 |
| --- | --- | --- | --- |
| **M3.5-4a** 站点存储验证 | **Antigravity（立即接力）** | 用户执行 `docs/QODER-VERIFY-M3.5-4a.md` | 补齐本地四道验收与 commit → 回收 Qoder 实测结果写 `DECISIONS.md`、定上传方案并结项 |
| **M3.5-4b** 站点帖子与图片、发帖高德搜地点 | Claude Code 优先（额度未恢复则 Antigravity 接力） | 另一工具任 `code-reviewer` | 开工前修订 `DATA.md` 帖子地点契约；双实现契约测试全绿；服务端图片 EXIF/XMP 与复扫方案 |
| **M3.5-4c** 站点评论、视频与转信号 | Claude Code 优先（额度未恢复则 Antigravity 接力） | 另一工具任 `code-reviewer` | 双实现契约测试全绿；双浏览器看到视频帖与评论 → 广场完成 |
| **M4-1** 打磨与品牌（审查遗留 + PWA + 本机持久化） | **Antigravity 主担**（建议拆批次） | Claude Code 协助数据层遗留或终审 | 清零审查遗留、可添加到主屏幕、浏览器实测 375/1280 深浅色 |
| **M4-2 / M4-3** 部署准备与比赛材料 | **Antigravity 主担**（`launch-manager`） | Claude Code 复核部署与隐私清单 | `docs/DEPLOY-QODER.md` 演练无误；作品介绍、分镜脚本、截图、README 齐全 |
| **M4-4** 部署与冒烟 | 用户部署 Qoder + **双工具分别终审** | Antigravity 汇总终审与收尾 | 无痕窗口完整体验；两工具终审清零 → M4 完成 |

## 4. 防冲突红线（双工具共同遵守）

1. **先提交再切换**：不在有未提交改动的工作树上直接换另一个工具改代码。
2. **单工作树单写者**：默认按小里程碑串行接力；若确需双工具同时并行开发，必须对其中一方开独立 `git worktree` 并严守 `CLAUDE.md` 目录归属，禁止同时修改 `docs/STATUS.md`、`docs/HANDOFF.md`、`docs/DECISIONS.md`。
3. **测试与端口独占**：不能两边同时启动 `pnpm dev`（5173）或 `pnpm test:e2e`（占用 5197–5199 端口与 `test-results/`）。
4. **私有配置互不越界**：Antigravity 不修改 `.claude/`；Claude Code 不修改 `.agents/`；两边交付统一以四道验收（`pnpm typecheck && pnpm lint && pnpm test && pnpm test:e2e`）为准。

## 5. Antigravity 原生多智能体编排（2026-11-22 启用）

当 Antigravity 担任主负责人推进多模块里程碑（M4-1a/1b/1c/1d 等）时，通过原生子智能体（`define_subagent` / `invoke_subagent`）组建与 `.claude/agents/` 等效的五角色团队（**不修改 `.claude/`**）：

| 子智能体 | 职责与可写边界 | 隔离与协作约定 |
| --- | --- | --- |
| `backend-engineer` | `src/data/**`、`src/lib/**`、`src/demo/**`、`sites/**` | 可与前端按约定接口签名并行，绝不触碰界面与测试目录 |
| `frontend-engineer` | `src/app/**`、`src/components/**`、`src/styles/**`、`public/**`、`index.html`、`docs/DESIGN.md` | 绝不触碰数据层、站点函数与测试目录 |
| `qa-engineer` | `tests/**`、`playwright.config.ts`、`reports/test-*.md` | 等前后端交付后再启动，独占 Playwright 端口与产物目录 |
| `code-reviewer` | **仅写 `reviews/code-*.md`** | 独立上下文对抗审查 `git diff`，严禁改业务代码 |
| `design-reviewer` | **仅写 `reviews/design-*.md`** | 独立上下文审查观感/无障碍/动效与 375/1280 渲染，严禁改业务代码 |

- 负责人（Active Lead）负责任务拆解、接口对齐、验收四道门禁、更新 `STATUS.md` / `HANDOFF.md` 与本地 `git commit`。
- 任一审查员结论为「需修改 / 否决」时，由原开发子智能体返工并交审查员复审至「可合并」。
