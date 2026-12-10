# V-AgentReviewer 运行时对照 spike：自研 TS 图运行时（A） vs LangGraph.js（B）

> 2026-12-10 · Claude Code · 对应复盘 [§1.5](../docs/agent/v-agent-reviewer-rethink.md) 的「A/B 二选一，用一次小 spike 定」。
> 代码：`server/src/agent/spike-runtime/`（独立 `package.json`，不进 pnpm workspace、不进正式路由、不建迁移）。
> 原始数据：[agent-runtime-spike-results.json](agent-runtime-spike-results.json)。
> 版本：`@langchain/langgraph` 1.7.8、`@langchain/langgraph-checkpoint-postgres` 1.2.0、`@langchain/core` 1.5.4、Node 24、本机 Docker PG 16（独立库 `gs_agent_spike`）。
> LangGraph 用法先按官方文档写（docs.langchain.com/oss/javascript/langgraph 的 interrupts / persistence / checkpointers / graph-api / fault-tolerance 页），再对照安装包源码核实。

## 0. 结论

**建议选 A（自研）。** 理由不是「LangGraph 不好」，而是审计图真正要的四条保证，LangGraph 开源版一条都不提供，其中两条它的模型还会让事情更难做：

| 审计轨要的保证 | A 自研 | B LangGraph.js |
| --- | --- | --- |
| 执行状态 = 审计记录，只有一份 | ✅ 同一事务提交，所有场景对账 0 差异 | ❌ checkpoint 在 `lg.*`，审计表要在节点里另写一次。崩溃重跑后审计表出现两条结论不同的 `llm_review`（S3、S8） |
| 副作用与 checkpoint 原子绑定 | ✅ `hide` / `execute` 与本步 checkpoint 同事务，崩溃后副作用代码只提交 1 次（S4） | ⚠️ 做不到。副作用代码执行 2 次，靠幂等键才只生效 1 次 |
| 并发审批只有一个生效 | ✅ CAS，15/15 轮一个 `done` 一个 `conflict` | ❌ 默认不挡：15/15 轮两个审批都执行，管理日志出现两条相反记录；**6/15 轮实际生效的处置与 LangGraph 最终 State 相反**（S5） |
| 等人期间发版不丢运行 | ✅ 运行固定 `graph_version`，老运行按老图跑完（S6） | ❌ 人工节点改名后，老运行的中断对新代码不可见，恢复是静默空操作，不报错（S7）。对不存在的 runId 执行恢复也返回成功（S0） |

B 的这些问题都能在外面补代码解决（S5′ 加了 CAS 守卫后就挡住了）。但补的代码正好是 §1.5 表里的 ⑤–⑦，再加上「两份状态对账」。这样框架替我们省下的就只剩 ①–④。spike 实测 A 的 ①–④ 只用了 **208 行**，复盘原来估计 400–600 行。

代价也要说清楚：**A 在 spike 里暴露了 1 个真 bug**（§3.6：被接管的慢 worker 迟到提交时多付费调用了一次 Xing），已修复。这说明自研方案的并发边界必须靠类似 S8 的场景测试来守，不能只靠代码审查。

## 1. 被测的图与方法

- **同一张 `audit` 图**（复盘 §1.7.2）：`sanitize → normalize → rules → jev_triage → merge_route →（allow: END | escalate/抽检: llm_review → proposal | high_risk: breaker → hide → proposal）→ ⏸ await_human → execute → feedback`。
- **业务节点两边共用**（`shared/audit.ts`），路由直接复用生产预研代码 `server/src/agent/jevQuestions.ts` 的 `routeFromAnswers`。这样对比的只是运行时本身。
- **录制回放的假 Jev / Xing**（`shared/fakes.ts`）：响应形状与 `providers.ts` 一致。每次调用先写计费账本 `provider_calls`，再注入崩溃。Xing 第 2 次调用故意返回措辞不同的结论，模拟真实模型的非确定性。
- **每个 worker 生命周期是独立子进程**。崩溃用 `SIGKILL` 真杀（不跑 finally，未提交事务由 PG 回滚）。「2 天后」用 `SPIKE_CLOCK_OFFSET_MS` 在新进程里拨时钟。并发审批用两个进程同时 `resume`。
- B 的配置：`StateSchema` + zod 字段，`durability: 'sync'`，`retryPolicy: { maxAttempts: 2 }`，PostgresSaver 的 `schema: 'lg'`，再加一层外壳 `agent_runs` 镜像，负责启动幂等、等人列表和回收。
- 复现：`cd server/src/agent/spike-runtime && pnpm install --ignore-workspace && pnpm spike`（约 30s），再运行 `tsx scenarios/bench.ts`。

## 2. 五项指标对比

### 2.1 代码量（非空、非注释行）

| 部分 | A 自研 | B LangGraph |
| --- | --- | --- |
| 运行时（①–④ 加租约和 fencing） | `runtime.ts` **208** | 0（框架提供） |
| 图声明 | `audit-graph.ts` 52 | `audit-graph.ts` 82 |
| 外壳：启动幂等、状态镜像、恢复、并发守卫 | 已在运行时里 | `runner.ts` 43（另有 15 行对账诊断，不计入） |
| **合计** | **260** | **125** |
| 共用业务节点 / 假模型 / 建表 | 310（两边相同，不计入） | 同左 |

- 表面上 B 少一半。但 B 的 125 行**还没有**：租约与 fencing（S8 里两个 worker 都把图跑完了）、版本固定（S7）、和 checkpoint 原子的审计写入（S3）、对未知或已结束运行的恢复拒绝（S0）。按 A 的同类代码估算，补齐至少要再加 80–120 行，而且「两份状态对账」没法彻底消除。
- A 的 208 行**还没有**：并行分支（fan-out）、子图、流式事件（现在只有 `onEvent` 回调）、时间旅行。审计图用不到。`brief` / `ask` 两张图也都是串行环，暂时用不到。

### 2.2 worker 崩溃后恢复（S2 / S3 / S4 / S8）

| 场景 | 指标 | A | B |
| --- | --- | --- | --- |
| S2 调 Xing 途中被杀（钱已花、响应未落盘） | Jev / Xing 调用次数 | 1 / 2 | 1 / 2 |
| | 审计表与执行状态 | 一致 | 一致 |
| S3 `llm_review` 完成、checkpoint 提交前被杀 | Xing 调用次数 | 2 | 2 |
| | 审计表里的 `llm_review` 行数 | **1** | **2，且两条理由不同**（「站外引流：『加 v』后接联系方式」和「疑似把用户导向站外社交软件」） |
| S4 `hide` 副作用已写、checkpoint 提交前被杀 | 副作用代码提交次数 | **1**（第一次连同 checkpoint 一起回滚了） | **2** |
| | 实际生效次数 | 1 | 1（靠幂等键） |
| S8 慢 worker 超租约，被回收器接管 | 结果 | 旧 worker 返回 `lease_lost`，新 worker 跑完 | 两个 worker **都**把图跑到 `waiting_human` |
| | 审计表 | 一致 | `llm_review`、`proposal` 各 2 行 |

结论：

- 两边对**已提交节点**都不会重跑。比如 Jev 都只调 1 次。
- 被打断的节点两边都会重跑（至少一次语义）。LangGraph 官方文档也写明 "at-least-once semantics for node execution"。
- 差别在于重跑留下的痕迹：A 的审计记录永远等于执行状态；B 的审计记录会多出一份「被丢弃的那次」。真要做到一致，要么把审计改成从 `lg.*` 投影（`checkpoint_blobs` 是序列化字节，SQL 不可读），要么接受两份状态各说各话。

### 2.3 人工 2 天后恢复（S1 / S5 / S6 / S7 / S0）

| 场景 | A | B |
| --- | --- | --- |
| S1 进程退出，2 天后新进程恢复 | ✅ `done` | ✅ `done` |
| `await_human` 节点代码执行次数（进入 + 恢复） | 0（人工节点不跑代码） | **2**：`interrupt()` 之前的代码会再跑一次，官方文档写明 "the runtime restarts the entire node from the beginning" |
| S5 两位管理员并发审批（`remove` 和 `restore`），3 次完整运行 × 5 轮 | 15/15 轮：一个 `done`、一个 `conflict`，执行 1 次，日志 1 条 | 15/15 轮：两个都 `done`，`execute` 代码跑 2 次，管理日志 2 条且相反。幂等键只让先到的处置生效，**6/15 轮生效的处置与 LangGraph 最终 State 相反**（各次运行分别是 1/5、1/5、4/5，取决于竞态） |
| S5′ B 加上我们自己写的 CAS 守卫 | — | ✅ 一个 `done`、一个 `conflict`。但守卫与 checkpoint 不在同一事务：守卫成功后、`invoke` 之前崩溃，镜像会停在 `running` 而 LangGraph 仍在中断态，需要额外对账（推断，未测） |
| S6 等人期间发布 v2（`execute` 后加 `notify_author`） | 老运行固定在 v1 跑完（不通知）；新运行用 v2 | 老运行直接走 v2 拓扑（通知了）。新增节点这种兼容改动没问题，但是否迁移由不得我们 |
| S7 等人期间把人工节点改名（不兼容发布） | 不适用：老图留在注册表里 | ❌ 新代码 `getState` 显示 `next=[]`、`tasks=[]`，`Command({resume})` **静默空操作**，不报错。外壳镜像把运行标成 `done`，帖子永远不会被处置。用老代码查看，它仍是 `waiting_human` |
| S0 对不存在的 runId 执行恢复 | `conflict` | 返回成功，并新建了 1 条空 checkpoint |

### 2.4 执行状态与审计表一致性

对账方法：把 `agent_steps.update_json` 按顺序折叠，与权威执行状态做规范化比较（`jsonb` 会重排对象键）。A 的权威状态是 `agent_runs.state_json`，B 的是 `graph.getState().values`。同时检查审计表里有没有重复节点。S0 没有真实运行，不计入。

| | A | B |
| --- | --- | --- |
| 折叠后的值与状态有差异的运行 | **0**（每次完整运行 12 次，3 次完整运行全部为 0） | S5 并发审批：后两次完整运行有 **7/10 轮**不一致（`executed` / `feedback` / `humanDecision`）；其余场景 0（重复行里后写的覆盖先写的，所以折叠结果碰巧一致） |
| 审计表出现重复节点的运行 | **0** | 每次完整运行都有：S3、S8，以及 S5 的全部轮次（`await_human` / `execute` / `feedback` 各 2 行） |
| 「State 说 A、实际生效 B」 | 0 | S5：6/15 轮 |
| 状态份数 | 1（`agent_runs` + `agent_steps`） | 3（`lg.checkpoints` / `writes` / `blobs`，加 `agent_steps` 审计，加 `agent_runs` 镜像） |
| 每次运行的存储（`pg_column_size`） | 约 **3.6 KB** | 约 **21.8 KB**（只算 `lg.*`，另有和 A 同量的审计与镜像） |
| 10 节点运行写入的行数 | 11 行 | 12–13 checkpoints + 26–28 writes + 35–38 blobs |

### 2.5 依赖体积与运行开销

| 项 | A | B |
| --- | --- | --- |
| 新增 npm 包 | 0 | **+23 个**（同样装 `pg` + `zod` 时，总数 15 → 38） |
| 新增 `node_modules` | 0 | **约 61 MB**（70.3 MB − 9.1 MB）。大头是 `js-tiktoken` 22 MB、`@langchain/core` 14 MB、`langsmith` 8.6 MB、`langgraph-sdk` 7.9 MB，审计场景基本都用不到 |
| 进 api 镜像吗 | — | 会。`server/Dockerfile` 复制的是 prod `node_modules` |
| `import` 耗时 / 内存 | — | 冷启动约 200 ms，热启动约 130 ms。heap +14 MB；macOS 上 RSS 60 → 187 MB（Linux 2C2G 上应复测） |
| 每次运行开销（同进程 30 次，含 30 ms 假 Xing） | p50 47 ms / p95 50 ms | p50 61 ms / p95 73 ms |
| 其它摩擦 | — | ① 推荐的 `StateSchema` 要求 zod ≥ 4.2（Standard JSON Schema），server 现在用 zod 3.24，要么升级 zod，要么用文档里标为 legacy 的 `Annotation`；② 节点名不能和 State 字段同名（`proposal` / `feedback` 撞了）；③ 图里不能有暂时不可达的节点（`UnreachableNodeError`），按版本分支组装比较别扭；④ 默认 `durability` 是 `"async"`（源码 `pregel/index.js:1004`），审计场景必须显式写 `"sync"`；⑤ 1.7.8 发布时间落在 pnpm 最小发布龄期内，安装时 pnpm 自动写了豁免，说明版本迭代很快，升级要持续跟 |

开销差异（每次运行多约 14 ms）相对 Xing 7–45 s 可以忽略，不作为决策依据。

## 3. 公平性说明（哪些结论有前提）

1. **B 的问题都能补，但补的都在框架外。** CAS 守卫（S5′ 已验证有效）、版本固定、未知 runId 拒绝、租约这些都能写。问题是它们与 checkpoint 不在同一事务，只能做到「尽量一致」并配对账任务。A 把它们放进同一事务，是结构性的优势，不是靠多写代码换来的。
2. **B 的审计双写也可以换个写法**：节点里不写，事后从 checkpoint 历史投影。代价是模型原始响应要塞进 State（状态膨胀），审计有延迟，而且 `checkpoint_blobs` 是序列化字节，`/admin/` 查询要先解码。
3. **A 的副作用同事务只对「写本库」有效。** Redis 封禁标记、踢线这类外部副作用仍要走现有的 `onCommit` 模式，崩溃窗口与现状相同。生产里 `admin.service` 的处置方法现在自己开 `withTransaction`，需要补一个接收外部事务的变体（`writeAuditLog(queryable, …)` 已经是这种形态）。
4. **两边都没做的部分**：Redis Stream 投递 / `XAUTOCLAIM`（⑤ 的投递层，两边一样）、SSE、录制回放评测模式。A 的录制回放可以直接读 `agent_steps.raw_json`；B 要从 checkpoint 历史里取。
5. **A 节点超时用的是 `Promise.race`**，不会取消底层请求。生产要换成 `AbortSignal`，与 `providers.ts` 现有写法一致。
6. **A 的租约没有心跳**：spike 里租约 1.5 s。生产里 Xing 最长 45 s，租约要设成 ≥ 2 × 节点超时，或者在长节点里续约。
7. **S8 暴露的 A 的 bug（已修）**：第一版先 INSERT 审计步骤、后做 fencing UPDATE。被接管的慢 worker 迟到提交时撞了 `agent_steps` 主键，被当作普通错误重试，又付费调了一次 Xing（3 次）。修法是先 fencing、后写步骤，重试前确认仍持有租约。修复后 Xing 是 2 次，与 B 相同。**这说明自研运行时必须带并发场景测试进 Stage 1**，本 spike 的 S2–S8 可以直接改成正式用例。

## 4. 选 A 之后进 Stage 1 的待办（写进正式契约）

1. 运行时从 spike 毕业：节点超时改用 `AbortSignal`；长节点续约；`maxSteps` 与预算；`onEvent` 接 SSE；replay 模式读 `raw_json`。
2. 正式表结构按复盘 §1.4，`agent_runs` 增加 `status / current_node / state_json / graph_version / step_count / lease_owner / lease_until / interrupt_json`；`agent_steps` 的主键是 `(run_id, seq)`。
3. 发版守卫：图注册表保留所有仍有 `waiting_human` 运行的旧版本。启动时扫描，如果某个等待中运行的 `graph_version` 没注册，就拒绝启动。这正是 S7 那种静默丢运行的对策。
4. `admin.service` 的处置方法补「在调用方事务内执行」的变体，供 `execute` 节点使用。
5. S2–S8 改写为 `test:api` 用例（真 PG + 子进程 `SIGKILL`），作为运行时的回归门禁。
6. 对外讲法：概念与 LangGraph 对齐（thread = run、checkpoint、interrupt / resume、super-step、durability），本 spike 就是「为什么不用它」的证据。B 的实现保留在 spike 目录里作对照。

## 5. 什么时候重新评估 B

沿用复盘 §1.5：图数量超过 5 张、需要子图或复杂并行、Agent 拆成独立服务多实例部署，或者 LangGraph 开源版提供了「checkpoint 与业务写同事务」的扩展点和线程级并发锁。

---

**附：场景清单**：S0 未知 runId 恢复 · S1 正常三路径 + 启动幂等 + 2 天后恢复 · S2 Xing 途中崩溃 · S3 提交前崩溃 · S4 副作用后崩溃 · S5 并发审批 × 5 轮 · S5′ B 加 CAS 守卫 · S6 等人期间兼容发版 · S7 等人期间不兼容发版（仅 B）· S8 慢 worker 与回收器。
