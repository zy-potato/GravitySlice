# 引力切片 GravitySlice — Antigravity 协作入口

> 本仓库采用 **Claude Code + Antigravity 双工具接力与交叉审查**模式。为避免规范漂移，项目唯一规则在 `CLAUDE.md`，协作与分工契约在 `docs/COLLABORATION.md`。

## 开工前必读（按顺序）

1. `CLAUDE.md`：项目目标、技术基线、目录归属表、红线与交接格式（全部条款对 Antigravity 同等生效）。
2. `docs/COLLABORATION.md`：双工具职责划分、接棒锁、跨模型审查协议与防冲突红线。
3. `docs/HANDOFF.md`：当前接棒方、暂停位置、已完成与下一步。
4. `docs/STATUS.md`：只读当前小里程碑那一节，其他文档按需查章节，不整份通读。

## Antigravity 执行约束

- **不改 `.claude/`**：不修改或删除 `.claude/` 下任何 Claude Code 专用配置与 hooks。
- **新对话快速接棒（收紧派活与省流，2026-11-27）**：Antigravity 的子智能体定义为会话级；自 `V1.2-2` 起不再默认每轮拆 4 个冷启动子智能体——纯后端/中小型里程碑由主会话或单个 `backend-engineer` 连贯完成开发与单测/API 测试，只单开 1 个独立上下文 `code-reviewer` 做对抗审查（前后端均大改才并行补角色）。派活 Prompt 必带精确文件路径、行号范围与类型签名，并限定「只读清单内文件、读取 ≤ 6 次后必须动笔，严禁通读 `store.ts` 或整份 `DATA.md`」。契约按 `docs/DATA.md` 顶部目录跳读或直接读 `docs/data/` 分文件。
- **测试与审查收缩（2026-11-25）**：只有阻塞问题返工且最多一轮；中/低问题记入 `docs/STATUS.md`「遗留小项」；E2E 按 `CLAUDE.md`「测试与审查分级」三档执行（小里程碑跑本轮新增/受影响 `test:e2e:local` + `test:e2e:smoke`，改底座跑 `test:e2e:local`，大版本封版/改站点/上线前跑全量 `test:e2e`）。
- **验收必跑**：Antigravity 不会自动触发 `.claude/hooks/quality-gate.mjs`，因此在任何开发/收尾交付前，必须手动跑通 `pnpm typecheck && pnpm lint && pnpm test` 以及对应档位的 `pnpm test:e2e*`（跑 E2E 前先检查 `uptime` 负载 < 25 且无其他 Playwright 进程）。
- **严守项目红线**：不暴露坐标、不提交密钥、不读取 `.env`、不在未经用户明确同意时执行 `git push` / 发布站点 / 改站点访问范围 / 开通付费服务。
- **交接必提交**：每次会话或小里程碑结束前，必须更新 `docs/HANDOFF.md`（写明「当前接棒方」与停在哪）并本地 `git commit`（不 `push`）。
- **秋招核心代码中文注释契约（2026-11-27 起）**：凡涉及 **PostgreSQL/PostGIS、Redis/Lua、C++20、Linux 网络与系统编程**的核心实现，必须按 `docs/LEARNING.md §2` 在关键位置写清简洁中文注释（说明设计原因、索引/锁序/原子性/隐私防线与性能取舍，不写逐行翻译废话）。
- **收尾必给续跑提示词**：每次完成任务/里程碑向用户汇报时，严格按 `CLAUDE.md` 负责人职责第 5 条给出：**完成了什么**、**验收结果**、**下一步应该做什么**，以及可直接复制的 **Antigravity 新对话提示词** 与 **Claude Code 新对话提示词**；自 `V1.2-1` 起凡涉及 PostgreSQL / Redis / C++20 / Linux 的里程碑，均按 `docs/LEARNING.md §2` 附带「本轮秋招研读卡」并更新 `docs/LEARNING.md §5`。

<!-- CODEGRAPH_START -->
## CodeGraph

In repositories indexed by CodeGraph (a `.codegraph/` directory exists at the repo root), reach for it BEFORE grep/find or reading files when you need to understand or locate code:

- **MCP tool** (when available): `codegraph_explore` answers most code questions in one call — the relevant symbols' verbatim source plus the call paths between them, including dynamic-dispatch hops grep can't follow. Name a file or symbol in the query to read its current line-numbered source. If it's listed but deferred, load it by name via tool search.
- **Shell** (always works): `codegraph explore "<symbol names or question>"` prints the same output.

If there is no `.codegraph/` directory, skip CodeGraph entirely — indexing is the user's decision.
<!-- CODEGRAPH_END -->
