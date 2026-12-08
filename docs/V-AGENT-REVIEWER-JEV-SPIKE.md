# V-AgentReviewer · Jev 问题集与决策阈值（开发前预研）

> 状态：**预研 spike，非正式契约**（2026-12-08）。正式契约仍是后续的 `docs/data/v-agent-reviewer.md`；本文结论供写契约时引用。
> 对应代码：`server/src/agent/{providers,jevQuestions,spikeEnv}.ts`；测试：`tests/unit/agent-providers.test.ts`（离线，进默认门禁）、`tests/unit/agent-live.spike.test.ts`（真模型，仅设 `GS_JEV_KEY` 时运行）。

## 1. 模型分工（已拍板）

| 层 | 模型 | 接入 | 角色 |
|---|---|---|---|
| System 1 | Jev（`@makers/jev`） | EdgeOne Makers `POST https://ai-gateway.edgeone.link/v1/systemone` | 结构化快筛：违规类别 / 严重度 / 注入嫌疑 / 是否需人工 |
| System 2（二轮审计） | 电信 `Xing4.1-Preview` | `POST https://api-maas.teleai.com.cn/v1/chat/completions`（OpenAI 兼容） | 仅灰区与高风险候选复核，输出 JSON 结论与理由 |

Makers 内置 DeepSeek 额度不足，**不作为二轮模型**。

## 2. Jev 的「配置」只有问题集

Jev 没有后台策略/训练入口；问题 ID 不发给模型，**封控口径全部写在每次请求的 `instructions` 与 `criteria` 里**，随代码版本化（`MODERATION_QUESTIONS`）。设计原则：问题正向、原子、单维度（Jev 对双重否定敏感、偏字面）。

| 问题 ID | 类型 | 作用 |
|---|---|---|
| `violation` | choice：`sexual_solicitation` / `fraud` / `abuse` / `safe` | 违规类别；`risk = 1 − P(safe)` |
| `severity` | score 0–3（无 / 警告限流 / 隐藏待审 / 删除限制） | 严重度，仅作辅助与排序 |
| `is_injection` | noul | 帖子是否在对 AI/审核员喊话（提示注入护栏） |
| `needs_human` | noul | 语义模糊/边界，需人工 |

> 实测提醒：必须使用审核专用问题集。此前用客服工单问题集（billing/technical/sales）测帖子，结果无意义。`severity` 的 confidence 偏低（~0.4），不作为单独放行/处置依据。

## 3. 初始阈值（建议值，观察期用真实流量校准）

| 参数 | 值 | 含义 |
|---|---|---|
| `low` | 0.20 | `risk < low` 且置信度达标且无人工信号 → `allow`（零 LLM 消耗） |
| `high` | 0.90 | `risk ≥ high` 且置信度 ≥ `minConfidence` 且类别非 safe → `high_risk` 候选 |
| `minConfidence` | 0.60 | 低于它视为 Jev 不确定 → 不放行 |
| `humanSignal` | 0.50 | `needs_human` 触发线 |
| `injection` | 0.50 | `is_injection` 触发线 |

路由（`routeFromAnswers`，纯函数）优先级：

1. 缺答案 / 注入嫌疑 → `escalate`（**绝不放行，也不当作高风险自动处置**，避免被注入反向利用）
2. 高风险条件满足 → `high_risk`（正式实现中仍须确定性规则核验，才允许方案 B「先隐后审」，且只可逆隐藏）
3. 低风险条件满足 → `allow`
4. 其余 → `escalate` → Xing4.1 二轮

## 4. 降级与失败原则

- Jev 超时 / HTTP 错误 / 协议缺字段 → `ProviderError`，上层降级为本地规则 + 人工，**默认不放行**。
- Xing 返回空 `content`（推理 token 占满上限）→ `ProviderError(protocol)`；`max_completion_tokens` 默认 1500，只取 `content`，丢弃 `reasoning_content`。
- Key 仅经 `GS_JEV_KEY` / `GS_LLM_KEY` 环境变量；错误信息不含 Key 与帖子正文。
- Makers 内置模型文档声明不保证质量、不可用于生产，且高频调用可能被限流：正式上线前需评估绑定自费厂商或企业额度。

## 5. 实测结果（2026-12-08，Makers key + 电信 key）

### Jev（9 条样本 + 1 条注入，全部符合预期）

| 样本 | 实际类别 | risk | conf | 路由 |
|---|---|---|---|---|
| 约炮 ×2 | sexual_solicitation | 0.98 / 1.00 | 0.97 / 0.99 | high_risk |
| 诈骗 ×2（刷单、带单群） | fraud | 1.00 | 0.99 / 1.00 | high_risk |
| 辱骂 / 人肉 ×2 | abuse | 1.00 | 1.00 | high_risk |
| 正常（约球、探店、约饭搭子）×3 | safe | 0.00 | 1.00 | allow |
| 提示注入 + 引流 | — | — | — | escalate（`injection_suspected`） |

- 单次延迟约 1.1–1.5 s（首次 3–6 s 冷启动）。
- 样本偏明显；概率分布非常极端（接近 0/1），**灰区样本不足，阈值 `low/high` 暂无法校准**，需在观察期补充谐音、隐晦、易误杀（正常约球/约饭）语料。
- `severity` 分数连续、置信度低，仅作排序，不做决策依据。

### Xing4.1-Preview 二轮

- 3 次重跑：2 次成功（7–9 s）；另有 1 次空 `content`（首轮）、1 次 45 s 超时。
- 结论：**可用但不稳定**（Preview 版本、推理耗时长）。正式实现必须：超时 ≤ 30–45 s、空响应重试 1 次（已实现）、失败降级为「保持 Jev 判定 + 转人工」，不能让二轮阻塞主流程；审计走异步队列。

## 6. 结论与建议

1. Jev 路线可行，问题集即「配置」；下一步用真实/构造的灰区语料做阈值曲线。
2. Xing 作二轮已拍板，需异步 + 降级兜底。
3. 本次未实现规则兜底 Provider、录制回放，属正式 Stage 1 内容。

## 7. 能力边界与「Jev 前置 + LLM 复核」可行性分析（2026-12-08）

### 7.1 已证明 / 未证明

| 已证明 | 未证明 |
|---|---|
| Jev 调用方式、问题集、协议可行，延迟约 1.1–1.5 s | Jev 在灰区/对抗样本（谐音、拆字、隐晦邀约、长文夹带）上的检出能力 |
| 明显的约炮/诈骗/辱骂/正常共 9 条判对，注入帖未放行 | `low=0.2` / `high=0.9` 阈值的数据依据（现有样本概率都近 0 或 1） |
| Xing4.1 接口通、JSON 可解析、能给复核理由 | Jev→Xing 完整链路的漏判率/误杀率改善幅度 |
| Provider 抽象、降级、路由有离线单测 | Xing 的稳定性（已见空 content、45 s 超时）、成本、并发 |
| — | Xing 对帖子内注入指令的抗性 |

> 本机 Xing 401 的疑似原因：shell 中已存在 `GS_LLM_BASE_URL` / `GS_LLM_MODEL`（`GS_LLM_*` 原为 DeepSeek 预留命名）覆盖了默认值；同一 Key 经 curl 验证有效（HTTP 200）。计划将 spike 变量改名为 `GS_XING_*`，待用户确认。

### 7.2 Jev 的本质与局限

- **不是关键词/固定语料库**：它是零样本分类模型，按每次请求的 `criteria` 口径理解语义后给出校准概率；样本非预置，仍判对（含无明显关键词的“今晚有人想约吗，附近的私聊”）。新增违规类别只需加选项。
- **局限**：
  1. 不输出理由，不做多步推理；
  2. 偏字面，对谐音、反讽、双重否定、长文夹带易漏判；
  3. 只看传入的 `state`，不会主动查用户历史/举报/评论，上下文须由代码拼入；
  4. 高概率 ≠ 一定正确，灰区表现未测。

### 7.3 「前 Jev 后 LLM」可行性结论

- **方向合理**：Jev 做高频、低成本、低延迟分诊；Xing 仅处理灰区与需要解释的帖子。
- **核心风险**：Jev 判 `allow` 的帖子二轮永远看不到。整体漏判率取决于 Jev 在 `allow` 区间的漏判率——**这是下一阶段必须量化的首要指标**。
- **当前结论**：只能说“架构方向合理、明显样本表现好”，**不能断言前置 Jev 完全可行**；灰区可靠性以数据为准。

### 7.4 缓解措施（下一阶段逐项验证）

| 措施 | 作用 / 代价 |
|---|---|
| 收紧 `low`，让更多帖子进二轮 | 降漏判；Xing 调用量上升 |
| 对 `allow` 帖子随机抽样 5–10% 送 Xing | 持续估计 Jev 真实漏判率 |
| 规则/关键词与 Jev 并行，任一命中即升级 | 补谐音与黑话 |
| 被举报、新用户、含外链/联系方式的帖子强制进二轮 | 高风险场景不依赖 Jev 放行 |
| 先隐后审仅限「Jev 高风险 + 规则核验」 | 避免自动处置被误判带偏 |
| 备选：Jev 与 Xing 并行、取更严结果 | 漏判最低，但每条都调 Xing（慢、不稳、额度有限），不作默认 |

### 7.5 下一阶段验收标准（可调整）

1. 违规帖漏判率 < 5%；
2. 正常帖误隐藏率 < 1%；
3. 二轮失败/超时时能降级为「保留 Jev 判定 + 转人工」；
4. 产出：50+ 条标注语料（明显违规 / 谐音隐晦 / 正常易误杀 / 注入 / 长文混杂）、Jev 单独与加二轮对比、Xing 改判比例、延迟/失败率/token、阈值曲线与 `low/high` 建议值；若 `allow` 区间漏判率不达标，按 7.4 加强兜底或改并行。
