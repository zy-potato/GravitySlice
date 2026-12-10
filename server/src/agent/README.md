# server/src/agent（已冻结，2026-12-10）

> **Agent 核心的开发主线已移到独立仓库 `aegis-reviewer`（本机 `~/Personal/aegis-reviewer`）。** 本目录停在 `3f3634b`（`policy-v1.1` + 评测 v0.1），不再修改；接入适配器、确认主服务改为依赖 `aegis-reviewer` 之后删除。决策见 `docs/DECISIONS.md` 2026-12-10「Agent 开发主线」条目。

本仓库以后只负责**宿主适配**：8 个只读工具的取数实现、`0014_agent.sql` 表结构、`/api/admin/agent/*` 后台接口与 SSE、发布链路触发、隐藏和恢复执行器（契约 `docs/data/v-agent-reviewer.md` §8、§9.2）。

各文件当前的职责（新仓库里会改名，并按目录拆分）：

| 文件 | 职责 | 层次 |
| --- | --- | --- |
| `policy.ts` | 策略包：十类红线定义、放行范围、严重度刻度；所有提示词都从这里生成 | 业务口径 |
| `jevQuestions.ts` | L1 决策模型问题集，`routeFromAnswers` 路由与阈值 | 业务口径 + 路由 |
| `providers.ts` | 模型接入层：L1 System One 客户端（`JevProvider`，现接百炼 `decision-model`），L2 OpenAI 兼容对话客户端（`XingProvider`，现接 DeepSeek），以及 `ProviderError`。三张图共用 | Core 基础设施 |
| `spikeEnv.ts` | 从环境变量创建上面两个客户端的工厂函数 | Core 基础设施 |
| `eval/` | 消融评测：二轮提示词与解析（`secondPass.ts`）、四组合并与指标（`ablation.ts`）、命令行（`runEval.ts`）、金标（`gold/`） | 评测 |
| `spike-runtime/` | 技术探针（spike，一次性实验代码）：自研运行时与 LangGraph.js 的对照实验，结论选自研。独立 package，主服务不引用 | 实验 |

名字里的 Xing 和 Jev 是预研阶段的历史名称：Xing4.1-Preview 是当时 L2 的候选模型，Jev 是 EdgeOne 上的 L1 模型。当前实际使用的是 DeepSeek 和百炼 `decision-model`。
