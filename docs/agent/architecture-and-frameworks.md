# Agent 系统架构与开发框架选型手册

> 维护：负责人（主会话），2026-12-10 首版。本文讲通用知识，不针对某个项目；本项目怎么用见 [v-agent-reviewer-rethink.md](v-agent-reviewer-rethink.md)。
> 时效：内容截至 2026 年中。框架 API 变化很快，**写代码前以官方文档为准**（`CLAUDE.md`：不凭记忆写 API）。文中代码都是**示意**，用来说明原理。

---

## 0. 一页结论

1. **先定架构再选框架，这个顺序没错，但中间还少了一层。** Agent 系统要分三层看：

   | 层 | 回答的问题 | 例子 |
   | --- | --- | --- |
   | **L1 系统架构（控制流模式）** | 下一步做什么，由**代码**决定还是由**模型**决定？流程长什么样？ | Pipeline、Routing、Orchestrator-Workers、ReAct、Plan-and-Execute、多 Agent |
   | **L2 执行底座（编排表示 + 运行时）** | 流程怎么写下来、怎么跑、跑一半挂了怎么办、要等人几小时怎么办？ | 普通函数调用、图（DAG / 带环图）、状态机、持久执行（durable execution）、低代码画布 |
   | **L3 开发框架 / 平台** | 用哪个现成库或平台实现 L1 + L2？ | LangGraph、Mastra、OpenAI Agents SDK、Temporal、Dify、自研 |

2. **Graph Workflow（图工作流）主要属于 L2，不和 Pipeline、ReAct 并列。** Pipeline 是一条直线的图；ReAct 是两个节点来回循环的图；Plan-and-Execute 是「规划 → 执行循环 → 汇总」的图。它们都能跑在图运行时上。
3. 大家说 Graph Workflow「适合长周期、能人工审批、可观测、日志完整、稳定」，这些能力**主要来自持久化运行时**（每步存 checkpoint、能挂起和恢复、可以重放），和「画成图」关系不大。Temporal 不画图，同样有这些能力。
4. 选型先问三个问题：
   - 步骤能不能事先写死？
   - 流程会不会跨越几分钟到几天、中间要不要等人？
   - 失败后要不要从中间接着跑？

   答案多数是「能写死 + 会等人 + 要恢复」，就选 **确定性工作流 + 持久化底座**。不要选 ReAct。

---

## 1. 三层分别是什么

### 1.1 类比

| Agent 世界 | 传统后端类比 |
| --- | --- |
| L1 系统架构（Pipeline / ReAct …） | 分层架构、事件驱动、CQRS 这类**设计模式** |
| L2 执行底座（图 / 状态机 / 持久执行） | 同步调用、消息队列 + 状态表、Saga 这类**运行方式** |
| L3 框架（LangGraph / Temporal …） | Spring、Express、Kafka Streams 这类**具体实现** |

### 1.2 常见混淆

| 说法 | 纠正 |
| --- | --- |
| 「LangGraph 是一种架构」 | LangGraph 是**框架**。它提供带 checkpoint 的图运行时（L2），也带 ReAct 等预制拓扑（L1）。 |
| 「ReAct 是一个框架」 | ReAct 是**模式**，出自 Yao et al. 2022 的论文。手写 40 行 `while` 循环就能实现。 |
| 「Graph Workflow 基于 DAG」 | **不完全对。** 数据管道引擎（Airflow、Dagster）是严格的 DAG，即有向**无环**图。Agent 用的图运行时（LangGraph 等）**允许有环**：重试、修改后重审、ReAct 循环都是环。它更接近**状态机**。见 §3.3。 |
| 「Pipeline 和 Graph Workflow 是两种架构」 | Pipeline 是图的**特例**：一条直线，没有分支和环。区别不在思想，在于是否有持久化、分支和人工等待。见 §3.7。 |
| 「多 Agent 比单 Agent 高级」 | 多 Agent 是**为了隔离**（各自的上下文、各自的权限）才用的，代价是 token 成倍增加、协调更难。确定性的 SOP 用多 Agent 是反模式。 |

---

## 2. L1 系统架构谱系

### 2.1 主轴：控制权在谁手里

Anthropic 在《Building effective agents》（2024-12）里分了两类：

- **Workflow**：模型和工具按**代码预先写好的路径**编排；
- **Agent**：模型**自己决定**下一步做什么、调哪个工具、什么时候停。

原则是**先用最简单的方案，确实需要时才增加自主度**。自主度越高，越灵活，也越难预测、越难测、越贵。

```text
确定性高 ────────────────────────────────────────────────▶ 自主度高
单次调用  增强LLM   Workflow 家族                      单 Agent 家族                  多 Agent
          (检索/   Pipeline·Routing·Parallel·         ReAct·Plan-and-Execute·        Supervisor·Handoff·
           工具)   Orchestrator-Workers·              ReWOO·Reflexion·               Hierarchical·Debate
                   Evaluator-Optimizer                LLMCompiler·ToT/LATS
```

### 2.2 Workflow 家族（代码决定流程）

| 模式 | 原理 | 适用 | 主要风险 / 设计要点 |
| --- | --- | --- | --- |
| **Prompt Chaining / Pipeline** | 固定顺序 A→B→C，上一步输出是下一步输入，中间可以插代码检查（gate） | 能拆成固定步骤的任务：清洗 → 分类 → 生成 | 错误会往后传。每步之间加**确定性校验**（Schema、规则） |
| **Routing** | 先分类，再分给不同的专门处理分支 | 输入类型明显不同，需要不同处理：低风险放行、灰区精审 | 分类错了，后面全错。要测分类器的混淆矩阵 |
| **Parallelization** | Sectioning：拆成独立子任务并行；Voting：同一任务跑多次或多个模型，再投票 | 多维度同时评估；高风险判定要多路投票 | 成本翻倍；投票规则（取最严还是多数）要提前定好 |
| **Orchestrator-Workers** | 编排模型**运行时**把任务拆给 worker，再汇总。子任务事先不确定 | 子任务数量和内容依赖输入：多文件代码修改、多源调研 | 编排器会拆错；worker 数量要设上限 |
| **Evaluator-Optimizer** | 生成 → 评估打分 → 修改，循环到达标 | 有明确评判标准，迭代能变好：文案、翻译、审核理由 | 必须有轮数上限；评估器本身也要被评测 |

### 2.3 单 Agent 家族（模型决定流程）

| 模式 | 原理 | 适用 | 主要风险 / 设计要点 |
| --- | --- | --- | --- |
| **ReAct**（Reason + Act） | 循环：想 → 调工具 → 看结果 → 再想，直到模型决定停 | 开放问题，事先不知道要查什么：「为什么转化率掉了」 | 死循环、跑题、成本失控。要有步数、token、时长**硬预算**；工具参数用 Zod / JSON Schema 校验 |
| **Plan-and-Execute** | 先一次性生成计划（步骤列表），再逐步执行，必要时重新规划（Replan） | 多步任务，步骤可以预先大致规划：日报、排查报告 | 计划过时；要允许 Replan，但限制次数 |
| **ReWOO** | 规划时就写好所有工具调用和变量引用，一次执行完，最后汇总；中间不再问模型 | 工具调用彼此独立、想省 token | 不能根据中间结果调整 |
| **LLMCompiler** | 规划出一个**工具调用 DAG**，按依赖并行执行 | 很多可并行的工具调用 | 规划质量决定上限 |
| **Reflexion / Self-Critique** | 失败后让模型写反思，作为下一轮的上下文 | 有明确的成败信号：测试是否通过 | 反思也可能是幻觉 |
| **Tree of Thoughts / LATS** | 把推理当树搜索：展开多个分支、评估、回溯 | 需要搜索的难题 | 成本很高，业务系统少用 |

### 2.4 多 Agent

| 拓扑 | 原理 | 适用 |
| --- | --- | --- |
| **Supervisor**（主管） | 一个主 Agent 分派给若干子 Agent，再汇总 | 子任务需要**独立上下文**：并行调研多个方向 |
| **Hierarchical**（层级） | 多层主管 | 超大任务，很少真用到 |
| **Handoff / Swarm**（移交） | Agent 之间把控制权交来交去（客服 → 退款专员） | 对话场景，不同阶段权限不同 |
| **Network / Blackboard** | Agent 通过共享黑板或消息自由协作 | 研究原型，生产上难控 |
| **Debate / Panel**（辩论 / 评审团） | 多个 Agent 从不同立场评审，再裁决 | 判断题需要多视角，比如对审核结论做交叉复核 |

什么时候值得用多 Agent：

- **值得**：主要是为了上下文隔离（每个子 Agent 的上下文窗口是干净的）、可以并行探索、不同 Agent 需要不同的权限边界。
- **代价**：Anthropic 的多 Agent 调研系统披露过，单 Agent 的 token 消耗约为普通对话的 4 倍，多 Agent 约 15 倍（《How we built our multi-agent research system》，2025-06）。
- **不适合**：步骤之间强耦合、需要共享全部上下文的任务；确定性的 SOP。

---

## 3. L2 执行底座：Graph Workflow 是什么

### 3.1 能执行的流程图

是流程图，但是**机器能执行的流程图**。一个图工作流有五个部分：

| 部分 | 含义 | 在代码里 |
| --- | --- | --- |
| **State（状态）** | 整个流程共享的一份类型化数据，比如 `{ content, riskScore, route, decision }` | 一个 TS 类型，或 Zod / Pydantic schema |
| **Node（节点）** | 一个步骤，即一个函数：读 State，返回对 State 的**局部更新** | `async (state) => ({ riskScore: 0.93 })` |
| **Edge（边）** | 节点之间的跳转。**静态边**固定 A→B；**条件边**是一个路由函数，读 State 决定下一个节点 | `(state) => state.riskScore > 0.9 ? 'hide' : 'review'` |
| **Runtime（运行时）** | 调度器：按边推进、并行执行就绪的节点、合并更新、处理超时和重试 | 框架内部，或自研的 `runGraph()` |
| **Checkpointer（检查点）** | 每步执行后把 State 和当前位置存进数据库，所以能恢复、挂起、重放 | 一张表，`run_id + step → state_json` |

所以它不只是一张图，而是**数据结构（图）+ 解释器（运行时）+ 持久化（checkpoint）**。

### 3.2 DAG 的原理

DAG（Directed Acyclic Graph，有向无环图）：边有方向，并且沿着边走永远回不到起点。

DAG 引擎怎么调度（Airflow / Dagster 这类）：

1. **拓扑排序**（Kahn 算法）：统计每个节点的**入度**（有几个上游）。入度为 0 的节点放进就绪队列；
2. 就绪队列里的节点**并行执行**；
3. 一个节点完成后，它所有下游节点的入度减 1，减到 0 就进入就绪队列（这就是 **fan-in 汇合**：等所有上游都完成）；
4. 有节点失败时，按策略重试；重试用尽后，它的下游标记为「上游失败，跳过」。

为什么数据管道要求「无环」：

- **保证能结束**；
- 能**静态**算出执行顺序和关键路径；
- 每个任务只跑一次，**幂等重跑**容易推理。

为什么 Agent 图需要环：

- 审核不通过要改了再审（Evaluator-Optimizer）；
- ReAct 要「调工具 → 再想」；
- 失败要重试。

这些都是环。所以 Agent 图运行时放开了「无环」限制，改为用**步数上限**保证能结束。比如 LangGraph 的 `recursion_limit`，默认值以文档为准，曾经是 25。

```text
DAG（数据管道）             带环图（Agent 工作流）
  A ─▶ B ─▶ D                 agent ──调工具──▶ tools
  └──▶ C ──┘                    ▲                │
  （D 等 B、C 都完成）           └────观察结果────┘   + 步数上限
```

### 3.3 图和状态机的关系

- 带环有向图里，如果把「当前在哪个节点」看成**状态**，它就是一个**有限状态机**（FSM）。条件边就是状态转移函数。
- 前端常用的 Statecharts（XState）、企业流程引擎用的 BPMN 2.0（Camunda），都是同一思想的工业标准形态。BPMN 有专门的 **User Task**（人工任务）节点，就是「人工审批」的标准建模方式。
- **两种状态机要分开**，这是企业级设计的关键：
  1. **业务实体状态机**：比如一条帖子 `visible → auto_hidden → approved / rejected`。存在**业务表**里，是事实来源。
  2. **工作流执行状态**：比如一次审核运行走到哪个节点、每步输入输出是什么。存在执行日志 / checkpoint 里，用于恢复和审计。

  工作流挂了或升级了，业务状态也不能丢、不能乱。**不要把业务状态只放在框架的 checkpoint 里。**

### 3.4 四种表达方式

| 方式 | 流程怎么写 | 语言 / 格式 | 代表 | 优点 | 缺点 |
| --- | --- | --- | --- | --- | --- |
| **① 代码构建器**（code-first graph） | 用 API 拼图：`addNode` / `addEdge` / `addConditionalEdges` | Python、TypeScript | LangGraph（Py / JS）、Mastra workflows（TS）、LlamaIndex Workflows、Microsoft Agent Framework workflows、自研 | 类型安全、可单测、能 code review、能写复杂逻辑 | 非工程师看不懂；要自己画图做可视化 |
| **② 声明式 DSL** | 流程是一份数据文件，引擎解释执行 | YAML / JSON / XML | AWS Step Functions（Amazon States Language，JSON）、Argo Workflows（YAML）、BPMN 2.0（XML）、Dify / Coze 导出的 DSL（YAML） | 流程即配置，可以热更新；能自动渲染成图；业务人员可以参与 | 复杂逻辑要写在节点代码里，DSL 本身表达力有限；调试难 |
| **③ 可视化画布**（低代码） | 拖拽节点、连线，保存成 ②的 DSL | 画布（底层是 JSON / YAML） | Dify、Coze Studio、n8n、FastGPT、Flowise | 搭原型快，非技术人员能用 | 版本管理、测试、code review 弱；复杂分支和异常处理难；平台绑定 |
| **④ 代码即工作流**（durable execution） | **不画图**，写普通的顺序代码（`await a(); if (x) await b()`）。运行时记录每个步骤的结果；进程崩溃后**重放事件历史**，从断点继续 | Go / Java / TS / Python / .NET | Temporal、Restate、DBOS（基于 Postgres）、Inngest、Cloudflare Workflows | 写起来最自然，持久性最强，能睡几天等人 | 要遵守「工作流代码必须确定性」的约束（不能直接读时间、随机数）；有的需要独立服务端（Temporal） |

各项目的语言和格式：

- **LangGraph** 主语言是 Python，也有官方 JS/TS 版 `@langchain/langgraph`；
- **Mastra** 是纯 TypeScript；
- **Temporal** 支持多语言 SDK；
- **低代码平台**底层是 YAML / JSON。

本项目后端是 TypeScript / Node，所以选 **①（TS 自研或 LangGraph.js）或 ④（DBOS / Temporal TS SDK）**。

### 3.5 生产级图运行时的检查清单

「稳定、可观测、能人工介入」靠下面这些逐项实现，不靠「画成图」：

| 能力 | 含义 | 不做的后果 |
| --- | --- | --- |
| **Checkpoint** | 每个节点执行后持久化 State 和位置 | 进程重启后从头再来：重复调模型、重复执行副作用 |
| **Interrupt / Resume** | 节点可以挂起整个运行（「等人工审批」），状态落库、不占内存；外部 API 写入决定后继续 | 人工审批只能靠轮询，或另起一套表手工拼接 |
| **幂等 + 副作用隔离** | 运行 ID 由业务键生成（`对象ID + 内容版本 + 策略版本`）；有副作用的节点（隐藏帖子）带幂等键，只执行一次 | 消息队列「至少一次」投递时，同一帖子被处理两遍 |
| **超时 / 重试 / 降级边** | 每个节点有超时；可重试的错误按退避策略重试；失败时走专门的降级边（比如「转人工」） | 一个慢模型卡住整条流水线 |
| **补偿（Saga）** | 有副作用的步骤配反向操作（隐藏 ↔ 恢复） | 误操作无法回退 |
| **重放（Replay）** | 用录制下来的模型输出把运行重跑一遍：调试、评测、回归 | 线上问题无法复现 |
| **版本化** | 每次运行记录用的图版本、提示词版本、模型版本、阈值版本；已经在跑的运行按旧版本跑完 | 改了流程以后，挂起中的运行恢复时出错 |
| **可观测** | 每个节点的输入摘要、输出、耗时、token、费用都有 trace（OpenTelemetry GenAI 语义约定可以参考） | 出问题只能翻日志猜 |
| **并发与租约** | 多 worker 抢任务时用租约 / 锁，一个运行同时只有一个 worker 推进 | 同一个运行被两个 worker 同时推进 |
| **死信与积压告警** | 多次失败的进 DLQ；队列积压超过阈值就告警 | 失败的任务悄悄丢失 |

### 3.6 代码示意

**A. 自研最小图运行时（TS，约 40 行核心）。** 用来说明原理，不是正式实现：

```ts
type NodeResult<S> = { update?: Partial<S>; goto?: string; interrupt?: unknown }
type NodeFn<S> = (state: S, ctx: RunCtx) => Promise<NodeResult<S>>

interface GraphDef<S> {
  version: string                              // 图版本：挂起中的运行按旧版本恢复
  start: string
  nodes: Record<string, NodeFn<S>>
  edges: Record<string, (s: S) => string>      // 条件边：读 State 决定下一节点；'END' 结束
}

async function runGraph<S>(g: GraphDef<S>, runId: string, store: CheckpointStore<S>, ctx: RunCtx) {
  let { node, state, step } = await store.load(runId, g)          // 新运行从 start，旧运行从断点
  while (node !== 'END') {
    if (step >= ctx.budget.maxSteps) return store.fail(runId, 'budget_exceeded')  // 有环图靠预算保证结束
    const res = await withTimeout(g.nodes[node](state, ctx), ctx.budget.nodeTimeoutMs)
    state = { ...state, ...res.update }
    if (res.interrupt !== undefined) {                              // 人工介入：落库挂起，不占内存
      return store.suspend(runId, { node, state, step, payload: res.interrupt })
    }
    node = res.goto ?? g.edges[node](state)
    step += 1
    await store.save(runId, { node, state, step })                 // 每步一个 checkpoint
  }
  await store.complete(runId, state)
}
// 恢复：审批 API 把人工决定写进 state，然后重新投递 runId，再调一次 runGraph 即可从断点继续。
```

**B. 同一思路在 LangGraph.js 里的写法。** 示意，API 以官方文档为准：

```ts
import { StateGraph, Annotation, START, END, interrupt, Command } from '@langchain/langgraph'

const State = Annotation.Root({
  text: Annotation<string>(),
  route: Annotation<string>(),
  decision: Annotation<string>(),
})

const graph = new StateGraph(State)
  .addNode('triage', async (s) => ({ route: await triage(s.text) }))
  .addNode('llmReview', async (s) => ({ route: await review(s.text) }))
  .addNode('human', async (s) => ({ decision: interrupt({ text: s.text, route: s.route }) })) // 挂起等人
  .addEdge(START, 'triage')
  .addConditionalEdges('triage', (s) => s.route, { allow: END, grey: 'llmReview', high: 'human' })
  .addEdge('llmReview', 'human')
  .addEdge('human', END)
  .compile({ checkpointer })                     // 例如 Postgres checkpointer

await graph.invoke({ text }, { configurable: { thread_id: runId } })                       // 跑到 human 挂起
await graph.invoke(new Command({ resume: 'reject' }), { configurable: { thread_id: runId } }) // 人工决定后恢复
```

**C. 声明式 DSL 的样子。** 伪 YAML，示意「流程即数据」：

```yaml
version: audit-v3
start: triage
nodes:
  triage:    { type: task, handler: jevTriage, timeout: 5s, retry: 2 }
  llmReview: { type: task, handler: llmReview, timeout: 45s, retry: 1, onError: human }
  human:     { type: user_task, assignee: moderator }     # 相当于 BPMN 的 User Task
edges:
  triage:    { switch: route, cases: { allow: END, grey: llmReview, high: human } }
  llmReview: human
  human:     END
```

### 3.7 Pipeline、Graph Workflow、持久执行对比

| | 进程内 Pipeline | 持久化 Graph Workflow | Durable Execution（Temporal 类） |
| --- | --- | --- | --- |
| 流程形状 | 直线，或少量 `if` | 任意分支、并行、环 | 任意（普通代码） |
| 中间状态 | 只在内存里 | 每步 checkpoint 落库 | 事件历史落库 |
| 进程崩溃 | 从头重跑 | 从最后一个 checkpoint 继续 | 重放历史后继续 |
| 等人几小时 | 做不到，或另外手工建表拼接 | 原生支持 interrupt / resume | 原生支持（signal / sleep） |
| 可观测 / 回放 | 自己打日志 | 节点级 trace，可以回放 | 完整事件历史 |
| 复杂度 | 最低 | 中 | 中到高（有的需要独立集群） |
| 适合 | 秒级、一次跑完、失败重来也无所谓 | 分钟到天级、有分支、有人工节点、要审计 | 跨服务的长事务、强一致性要求 |

**结论：** Pipeline 和 Graph Workflow 的思想一样，都是代码定流程。Pipeline 是没有持久化的最简单的图。流程一旦**跨越人工节点或慢速外部调用**，就该升级为持久化图。

---

## 4. L3 开发框架地图

> 按「解决哪一层的问题」分类。同一类里挑一个就行，不要叠用。

| 类别 | 代表（语言） | 解决什么 | 什么时候选 |
| --- | --- | --- | --- |
| **A. 图编排 / 底层 Agent 运行时** | LangGraph（Py / TS）、LlamaIndex Workflows（Py / TS，事件驱动）、Microsoft Agent Framework（Py / .NET，Semantic Kernel 与 AutoGen 合流）、pydantic-graph（Py） | L2：带 checkpoint、interrupt 的图运行时 | 需要分支、环、人工节点和持久化，又不想自研运行时 |
| **B. 高层 Agent SDK** | OpenAI Agents SDK（Py / TS）、Claude Agent SDK（Py / TS）、Google ADK（Py / Java 等，内置 Sequential / Parallel / Loop 工作流 Agent）、Vercel AI SDK（TS）、Mastra（TS，Agent + 工作流 + 记忆 + 评测一体）、Pydantic AI（Py）、smolagents（Py）、Agno（Py）、LangChain v1 `create_agent`（底层跑在 LangGraph 上） | L1：工具调用循环、移交、护栏、追踪的现成实现 | 快速做以对话或工具为中心的 Agent |
| **C. 多 Agent 协作** | CrewAI（Py，角色化 Crew + Flows）、AutoGen / AG2（Py）、CAMEL、MetaGPT | 多角色协作 | 确实需要多上下文、多角色时 |
| **D. 持久执行 / 工作流引擎**（不限于 LLM） | Temporal（多语言，需独立服务端）、Restate、DBOS（TS / Py，只依赖 Postgres）、Inngest（TS）、Hatchet、Trigger.dev、AWS Step Functions、Cloudflare Workflows、Camunda（BPMN） | L2：长事务、可靠性、人工任务 | 流程以业务 SOP 为主、LLM 只是其中几个节点；可靠性要求高 |
| **E. 数据 DAG 引擎** | Airflow、Dagster、Prefect（Py） | 批处理数据管道 | 离线批量评测、离线标注流水线；不适合在线 Agent |
| **F. 低代码平台** | Dify、Coze Studio（开源版）、n8n、FastGPT、Flowise | L1 + L2 可视化 | 原型、内部工具、非工程团队 |
| **G. Prompt 程序化 / 优化** | DSPy（Py） | 把提示当参数，用数据自动优化 | 有标注集、想系统性优化提示 |
| **H. 协议**（不是框架） | MCP（工具 / 资源接入）、A2A（Agent 间互调） | 标准化工具和 Agent 互通 | 让能力被别的 Agent 或系统复用 |
| **I. 可观测 / 评测** | Langfuse、LangSmith、Arize Phoenix、OpenTelemetry GenAI 语义约定；Promptfoo、Braintrust、DeepEval、Ragas | 追踪、回放、评测 | 任何生产 Agent 都需要，可以自研轻量版 |
| **J. 自研** | 任何语言 | 自己掌控 L1 + L2 | 需求只用到框架的一小部分、部署资源紧、团队要吃透原理 |

### 4.1 用框架还是自研

| 倾向用框架 | 倾向自研 |
| --- | --- |
| 需要的能力多：checkpoint、interrupt、流式、子图、并行、追踪 UI | 只需要其中两三项，几百行能写清楚 |
| 团队没有做过可靠工作流 | 已有消息队列、幂等、状态表等可靠性基建 |
| 要快速出原型 | 部署资源紧，比如 2C2G，不想多一个服务或重依赖 |
| 能接受依赖升级的成本（LangChain 生态曾有频繁破坏性变更） | 要深度掌控，并且要能讲清原理（面试） |

**折中：** 自研，但**概念对齐**主流框架（State / Node / Edge / Checkpointer / Interrupt）。这样以后迁到 LangGraph 或 DBOS 只是换运行时，节点代码基本不动。

---

## 5. 选型决策树

```text
Q1 步骤能不能事先写死？
 ├─ 能 → Workflow 家族（Pipeline / Routing / Parallel / Evaluator-Optimizer）
 └─ 不能，要看中间结果再决定 → Agent 家族（ReAct / Plan-and-Execute / …）
        └─ 能先规划大致步骤？ 能 → Plan-and-Execute；不能 → ReAct

Q2 流程会不会跨越分钟级以上、要等人、要从中间恢复、要逐步审计？
 ├─ 会 → 持久化底座（自研 checkpoint 图 / LangGraph + checkpointer / DBOS / Temporal）
 └─ 不会 → 进程内调用即可

Q3 需要多个互相隔离的上下文或权限边界吗？
 ├─ 需要 → 多 Agent（优先 Supervisor）
 └─ 不需要 → 单 Agent（默认）

Q4 语言与部署约束 → 在 §4 对应类别里挑框架，或自研

Q5 先有评测集，再上线（任何分支都一样）
```

**反模式清单：**

1. 用 ReAct 跑 SOP 型流程。模型可能跳步、乱序，审计也说不清为什么这样走。
2. 一上来就多 Agent。
3. 让 LLM 做本该由确定性代码做的事：脱敏、权限判断、金额计算。
4. 业务状态只放在框架 checkpoint 里，见 §3.3。
5. 没有评测集就调阈值、上线。
6. 叠用两个编排框架，比如 LangGraph 里再套 CrewAI。

---

## 6. 各架构的设计卡

每张卡都按 **State 结构 → 结束条件 → 预算 → 失败处理 → 评测** 五步设计。

### 6.1 确定性 Workflow（含 Pipeline / Routing，跑在持久化图上）

- **State**：输入快照 + 每个节点的产出字段 + 版本信息（图 / 策略 / 模型 / 阈值）。
- **结束**：图里所有路径都通向 END。没有环时天然结束；有重试环就加次数上限。
- **预算**：每个节点单独设超时，整条运行设总时限。
- **失败**：每个调外部模型的节点都要有**降级边**（转人工或保守结论）。**降级默认不放行。**
- **评测**：路由准确率（混淆矩阵），端到端漏判率和误杀率，节点耗时 P95。

### 6.2 ReAct

- **State**：消息历史 + 工具调用记录 + 预算计数器。
- **结束**：模型给出最终答案；或者触达步数 / token / 时长上限，此时强制要求「基于已有信息作答」。
- **工具**：只读优先；参数用 Schema 校验，失败要把**错误信息**返回给模型让它改，而不是直接崩溃；单个工具限频；工具结果截断和摘要后再进上下文。
- **评测**：工具选择准确率、参数合法率、答案里的数字是否忠于工具返回、平均步数。

### 6.3 Plan-and-Execute

- **State**：计划（步骤列表）、每步结果、Replan 次数。
- **结束**：计划执行完、汇总完成。Replan 次数要设上限。
- **设计**：计划用结构化输出（Schema 校验）；执行器可以是确定性代码，也可以是小 ReAct；最后的汇总节点只能引用执行结果，不能编数字。
- **评测**：计划合理性（人评，或用 LLM 当评委再人工抽检）、引用忠实度。

### 6.4 多 Agent Supervisor

- **State**：任务拆分、每个子 Agent 的输入和输出摘要，不传完整上下文。
- **设计**：子 Agent 之间不直接通信，只经过主管；每个子 Agent 有独立的工具权限；主管汇总时做冲突裁决。
- **评测**：和单 Agent 基线对比质量、成本、延迟，确实更好才用。

### 6.5 人工介入（HITL）节点

- 挂起时写出**审批卡**：结论、证据、引用、置信度、建议动作、可选动作。
- 恢复时校验审批人权限，并检查运行版本有没有过期；审批结果写审计日志。
- 设超时策略：没人处理时自动升级优先级，或保持保守状态。**超时绝不自动放行。**

---

## 7. 横切关注点（任何架构都要考虑）

| 维度 | 要点 |
| --- | --- |
| **上下文工程** | 每次调用放什么：指令、策略、检索到的例子、工具结果。给每个节点设 token 预算；不可信内容（UGC、网页）用定界符包起来并说明它只是数据；长循环做压缩和摘要；注意长上下文中间信息容易被忽略（Liu et al. 2023 *Lost in the Middle*）；用提示缓存降成本 |
| **记忆** | ① 工作记忆：本次运行的 State；② 会话记忆：多轮对话，需要压缩；③ 语义记忆：事实、策略、词库；④ 情景记忆：历史案例、历史运行；⑤ 程序记忆：提示、规则、图定义本身。**能从数据库重新取的事实就别记，记忆只存取不回来的东西**（人工反馈、决策理由、偏好） |
| **工具设计** | 名称和描述要让模型能分辨；参数用 Schema；只读和有副作用的工具分开；副作用工具做幂等，并且不直接暴露给模型 |
| **护栏** | 输入侧：注入检测、PII 脱敏；输出侧：Schema、PII 扫描、引用校验；权限侧：最小权限，数据库只读角色 |
| **评测** | 离线金标集（冻结、留出测试集）+ 录制回放进 CI + 定期真模型评测 + 线上抽检。**任何提示、阈值、模型变更都要先过评测回归** |
| **可观测** | 每次运行、每个节点都有 trace：输入摘要、输出、耗时、token、费用、版本号；能按运行回放 |
| **可靠性** | 超时、重试、熔断、降级、幂等、死信、积压告警 |
| **成本** | 分级路由（便宜模型先筛）、缓存、批处理、预算上限、按功能统计费用 |
| **安全** | 参照 OWASP Top 10 for LLM Applications（2025 版）：提示注入、敏感信息泄露、过度授权、无界消耗等 |
| **版本与发布** | 提示、策略、阈值、模型、图都有版本号，并记进每次运行；发布路径：影子模式 → 只出提案 → 小比例自动执行 → 全量 |
| **合规** | 数据发给第三方模型要在隐私政策里告知；注意数据出境；日志留存；用户申诉通道 |

---

## 8. 面试速答

1. **架构和框架什么关系？** 架构是控制流怎么设计：代码定还是模型定。框架是实现工具。中间还有执行底座：要不要持久化、能不能挂起恢复。先定前两层，再选框架。
2. **Pipeline 和 Graph Workflow 区别？** 思想相同，Pipeline 是线性、无持久化的特例。图加了分支、并行、环、每步 checkpoint 和人工中断，所以适合长周期、要人工审批的 SOP。
3. **Graph Workflow 一定是 DAG 吗？** 不一定。数据管道是 DAG；Agent 图允许环，用步数上限保证结束，本质是状态机。
4. **为什么审核类系统不用 ReAct？** SOP 的步骤是确定的，让模型决定流程，会带来不可预测、难审计、难评测的问题。模型只应该当流程里的「判断节点」。
5. **什么时候上多 Agent？** 需要上下文隔离、并行探索或不同权限边界时。代价是 token 成倍增加；先证明比单 Agent 好。
6. **checkpoint 解决什么？** 崩溃恢复、人工长时间挂起、调试回放、审计取证。

---

## 9. 什么时候需要画图？AI Agent 开发的学习地图

### 9.1 不是所有 Agent 都要画流程图

两种设计方式，取决于你对流程知道多少：

| | 规定每一步怎么走（Workflow 式） | 规定边界，让它自己走（Agent 式） |
| --- | --- | --- |
| 你事先知道 | 步骤与分支 | 目标、可用工具、红线 |
| 设计的重点 | 流程图：节点、边、人工节点、失败路径 | **环境**：工具集与描述、系统提示、上下文怎么喂、权限与预算、停止条件、反馈信号 |
| 图长什么样 | 一张有很多节点的图 | 只是 `模型 ⇄ 工具` 一个环，几乎不用画 |
| 例子 | 内容审计、报销审批、工单 SOP | Claude Code、Cursor 这类编码 Agent，开放式调研 |

Claude Code 本身就是第二种：核心是一个「模型 ⇄ 工具」循环。它的工程量花在工具设计、权限系统、上下文压缩、`CLAUDE.md` 记忆、子 Agent 隔离上，没有一张规定「先读文件再改代码」的流程图。

企业系统通常是**两者混合**：外层是一张确定性的流程图（触发 → 清洗 → 判断 → 人工 → 执行），某些节点内部放一个自主的 Agent 循环。

**画图是思考工具，不是目的。** 即使是纯 ReAct，也值得画出它的状态机（运行中 / 等工具 / 等人 / 超预算 / 失败 / 完成），用来检查每种异常有没有出口。

### 9.2 学习地图（按重要性排序，★ 越多越重要）

| 主题 | 学什么 | 重要性 |
| --- | --- | --- |
| **评测（Eval）** | 金标集、指标设计、LLM 当评委及其偏差、回归门禁、线上抽检。最能区分「做过 demo」和「做过生产」的能力 | ★★★★★ |
| **上下文工程与记忆** | 每次调用放什么、预算、压缩、检索、记忆分类、注入防护。决定 Agent 质量的第一因素 | ★★★★★ |
| **工具设计与工具调用** | function calling / structured output 原理、工具粒度与描述、参数校验与错误回传、MCP | ★★★★ |
| **控制流与编排**（本手册 §2–§6） | Workflow 与 Agent 的划分、ReAct / Plan-and-Execute、图 / 状态机、持久化与人工介入 | ★★★★ |
| **安全与护栏** | 提示注入（尤其是间接注入）、最小权限、输出校验、OWASP LLM Top 10 | ★★★★ |
| **生产可靠性** | 超时、重试、幂等、熔断、降级、队列。就是后端基本功，Agent 里同样适用 | ★★★ |
| **RAG / 检索** | 切块、向量与混合检索、重排、引用忠实度 | ★★★ |
| **可观测与成本** | trace、回放、token 与费用核算、模型路由降本 | ★★★ |
| **多 Agent** | 何时值得用、Supervisor 模式、上下文隔离、成本 | ★★ |
| **框架 API** | LangGraph / OpenAI Agents SDK 等的具体用法。会一个、懂原理即可，原理比 API 重要 | ★★ |

**面试高频题**：ReAct 原理、function calling 怎么实现、RAG 流程、记忆怎么设计、怎么防幻觉、怎么评测、多 Agent 什么时候用、LangChain / LangGraph 用过没有、为什么。前三项（评测、上下文、工具）贯穿所有这些问题的回答。

## 10. 参考

- Anthropic, *Building effective agents*（2024-12）——Workflow 与 Agent 的划分、五种 Workflow 模式
- Anthropic, *How we built our multi-agent research system*（2025-06）——多 Agent 收益与 token 成本
- Anthropic, *Effective context engineering for AI agents*（2025-09）
- Yao et al., *ReAct*（2022）；Wang et al., *Plan-and-Solve*（2023）；Xu et al., *ReWOO*（2023）；Shinn et al., *Reflexion*（2023）；Kim et al., *An LLM Compiler for Parallel Function Calling*（2023）；Yao et al., *Tree of Thoughts*（2023）；Zhou et al., *LATS*（2023）
- Liu et al., *Lost in the Middle*（2023）
- LangGraph 官方文档：Persistence、Human-in-the-loop / interrupt、底层 Pregel 执行模型
- Temporal / DBOS 官方文档：Durable Execution 与确定性约束
- OMG BPMN 2.0 规范（User Task）
- OWASP Top 10 for LLM Applications 2025
