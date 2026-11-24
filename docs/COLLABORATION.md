# COLLABORATION.md — Claude Code 与 Antigravity 双工具解耦与协作契约

> 制定日期：2026-11-21（用户确认）；2026-11-24 更新为赛后正式版 V1.0–V2.0（路线 1）协作安排。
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
| `code-reviewer` / `design-reviewer` | `reviews/code-*.md`、`reviews/design-*.md` | 独立审查上下文（推荐跨工具互审） | 返工最多两轮，审至「可合并」 |
| `launch-manager` | `docs/DEPLOY*.md`、`docs/compliance/**`、`README.md` | Antigravity 主担 | Claude Code 复核安全、合规与隐私边界 |

## 3. 赛后正式版里程碑划分（V1.0–V2.0，按路线 1 顺序）

> 比赛版（M0–M4-1）已封版归档至 `docs/archive/STATUS-competition.md`；下表按 2026-11-24 已拍板的**路线 1**执行顺序排布，每个小里程碑建议开一个新对话完成。

| 顺序 / 里程碑 | 推荐主担 | 审查重点 | 验收核心 |
| --- | --- | --- | --- |
| **1. `V1.0-2` 账号体系与不可改引力号** | Antigravity / Claude Code | `code-reviewer` + `design-reviewer` | 手机+邮箱登录换绑、`slice_id`（`XL`/`GS`+8位随机判重与靓号预留池 + 管理员自选入口）、游客无损升级、契约与内存全通 |
| **2. `V1.1-1` 个人主页与关注/粉丝/互关** | Antigravity（界面偏重） | `design-reviewer` + `code-reviewer` | `/u/:sliceId` 主页、关注/粉丝/互关三项计数与列表、广场「关注」流、互关与搭子双层标识、拉黑全关系清零 |
| **3. `V1.1-2` 消息中心互动通知与直达回复** | Antigravity（交互偏重） | `design-reviewer` + `code-reviewer` | 通知分栏与筛选、高频同感聚合、点击直达 `/plaza/:postId?comment=:id` 高亮楼层、行内快捷回复与免打扰 |
| **4. `V1.0-1` 本机 Docker 独立后端基座** | Claude Code / Antigravity | `code-reviewer`（重点） | PostgreSQL 16 + PostGIS + Redis、`ST_DWithin`、ACID 事务、一次性覆盖比赛版+V1.0-2/V1.1-1/V1.1-2 全套契约、`HttpApi` 适配器与内存同过契约测试 |
| **5. `V1.0-3` 对象存储 CDN、机审与黑名单** | Claude Code / Antigravity | `code-reviewer` | 签名直传 CDN 去 EXIF、云端图文机审、最小人审后台、黑名单管理查看与解除 |
| **6. `V1.1-3` 实时通道与互关/搭子轻私信** | Claude Code + Antigravity | `code-reviewer` + `design-reviewer` | WebSocket/SSE 毫秒推送、陌生人私信双端拦截、互关消息请求与搭子直聊 |
| **7. `V1.0-4` 域名、备案与合规上线准备** | Antigravity（`launch-manager`） | 双方终审 | 香港内测 → 国内主体与 ICP/公安备案迁移指南、`/about` 法律协议与注销申诉闭环 |
| **8. `V1.2` 媒体生态、搜索与性能瘦身** | 按小里程碑接力 | `code-reviewer` + `design-reviewer` | 去位置短视频转码、搜索/草稿箱/公开地标、Web 首包 `<150KB gzip` 与异常监控 |
| **9. `V2.0` Monorepo、原生 App 与小程序** | 按小里程碑接力 | `design-reviewer` + `code-reviewer` | `packages/core` 三端共享、Expo App 离线系统 Push、微信小程序回流 |

## 4. 防冲突红线（双工具共同遵守）

1. **先提交再切换**：不在有未提交改动的工作树上直接换另一个工具改代码。
2. **单工作树单写者**：默认按小里程碑串行接力；若确需双工具同时并行开发，必须对其中一方开独立 `git worktree` 并严守 `CLAUDE.md` 目录归属，禁止同时修改 `docs/STATUS.md`、`docs/HANDOFF.md`、`docs/DECISIONS.md`。
3. **测试与端口独占**：不能两边同时启动 `pnpm dev`（5173）或 `pnpm test:e2e`（占用 5197–5199 端口与 `test-results/`）。
4. **私有配置互不越界**：Antigravity 不修改 `.claude/`；Claude Code 不修改 `.agents/`；两边交付统一以四道验收（`pnpm typecheck && pnpm lint && pnpm test && pnpm test:e2e`）为准。

## 5. Antigravity 原生多智能体编排（2026-11-22 启用）

当 Antigravity 担任主负责人推进多模块里程碑时，通过原生子智能体（`define_subagent` / `invoke_subagent`）组建与 `.claude/agents/` 等效的五角色团队（**不修改 `.claude/`**）。由于子智能体定义为会话级，每次重开新对话启动新小里程碑时，按 `AGENTS.md` 在首轮并行注册以下五角色即可无缝继续接力：

| 子智能体 | 职责与可写边界 | 隔离与协作约定 |
| --- | --- | --- |
| `backend-engineer` | `src/data/**`、`src/lib/**`、`src/demo/**`、`server/**`、`sites/**` | 可与前端按约定接口签名并行，绝不触碰界面与测试目录 |
| `frontend-engineer` | `src/app/**`、`src/components/**`、`src/styles/**`、`public/**`、`index.html`、`docs/DESIGN.md` | 绝不触碰数据层、服务端与测试目录 |
| `qa-engineer` | `tests/**`、`playwright.config.ts`、`reports/test-*.md` | 等前后端交付后再启动，独占 Playwright 端口与产物目录 |
| `code-reviewer` | **仅写 `reviews/code-*.md`** | 独立上下文对抗审查 `git diff`，严禁改业务代码 |
| `design-reviewer` | **仅写 `reviews/design-*.md`** | 独立上下文审查观感/无障碍/动效与 375/1280 渲染，严禁改业务代码 |

- 负责人（Active Lead）负责任务拆解、接口对齐、验收四道门禁、更新 `docs/STATUS.md` / `docs/HANDOFF.md` 与本地 `git commit`。
- 任一审查员结论为「需修改 / 否决」时，由原开发子智能体返工并交审查员复审至「可合并」。
