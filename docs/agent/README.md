# docs/agent — Agent 架构与开发框架知识库

| 文档 | 内容 | 状态 |
| --- | --- | --- |
| [architecture-and-frameworks.md](architecture-and-frameworks.md) | 通用选型手册，内容包括：<br>• 系统架构（L1）、执行底座（L2）、开发框架（L3）三层的区分<br>• 各类架构谱系<br>• Graph Workflow / DAG / 状态机的原理与四种表达方式<br>• 框架地图<br>• 选型决策树与设计卡<br>• 横切关注点<br>• 面试速答 | 持续维护 |
| [v-agent-reviewer-rethink.md](v-agent-reviewer-rethink.md) | `V-AgentReviewer` 复盘，回答以下问题：<br>• 审计为什么要用持久化图<br>• 双模型级联是否可行<br>• 知识资产与数据飞轮<br>• 上下文与记忆<br>• 可移植分层<br>并附修订提案 P1–P8 | P1 方向已拍板；P2–P8 待拍板 |
| [policy-v1.md](policy-v1.md) | `V-AgentReviewer` 策略手册：七类红线（定义 / 正例 / 反例 / 易误杀例 / 处置档位）与 S0–S3 处置档位；金标样本在 `server/src/agent/eval/gold/` | `policy-v1.0`，2026-12-10 用户确认 |

维护规则：

- 手册只写通用知识。项目里的取舍写在复盘或决策记录里。
- 框架 API 以官方文档为准，手册里的代码都是示意。
- 提案拍板后，结论回写 [../V-AGENT-REVIEWER.md](../V-AGENT-REVIEWER.md) 和 `../DECISIONS.md`，再在复盘文档顶部标注「已拍板」。
