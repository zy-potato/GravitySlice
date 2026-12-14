# V-AgentReviewer 正式契约（Stage 0 ③ · 历史快照）

> **⚠️ 唯一真相源已迁至独立核心仓库 `aegis-reviewer`**（`core-v0.1.0`，契约已演进至 **v1.3.17**）：
> - 宿主接入唯一入口：`/Users/zy/Personal/aegis-reviewer/docs/HOST-INTEGRATION.md`
> - 正式契约（v1.3.17）：`/Users/zy/Personal/aegis-reviewer/docs/data/v-agent-reviewer.md`
> - 最小接入示例：`/Users/zy/Personal/aegis-reviewer/examples/host-minimal/auditWorker.ts`
>
> 本文件停在拆仓前的 **v1.3.2（2026-12-10）**，仅作历史追溯参考；Stage 2 宿主适配与后续改动一律以 `aegis-reviewer` 的文档为准，不再在本文件双写维护。

> 状态：**v1.3.2 已冻结（2026-12-10）**。经 `code-reviewer` 审查与复审（[reviews/code-v-agent-reviewer-contract.md](../../reviews/code-v-agent-reviewer-contract.md)），高严重度问题已全部修复；§11 各项均已由用户确认。Q6 三类口径已在 Stage 1 第 0 步落地为 `policy-v1.1`（§5.4）；L1 决策模型定为阿里云百炼 `decision-model`（§6）。
> 依据：
> - 评测：[reports/agent-eval-v0.md](../../reports/agent-eval-v0.md) §1–§3；
> - 口径：[agent/policy-v1.md](../agent/policy-v1.md)（`policy-v1.1`，含 Q9–Q13）；评测 v0.1：[reports/agent-eval-v0.1.md](../../reports/agent-eval-v0.1.md)；
> - 架构：[agent/v-agent-reviewer-rethink.md](../agent/v-agent-reviewer-rethink.md) §1.4、§1.7、§2.3、§4；
> - 运行时：[reports/agent-runtime-spike.md](../../reports/agent-runtime-spike.md) §4（P1 选 A，自研）；
> - 设计总纲：[V-AGENT-REVIEWER.md](../V-AGENT-REVIEWER.md) §1.3 四条底线。
>
> 本文与上述文档冲突时，**以本文为准**；本文没写到的，以设计总纲为准。

**红线（全文适用，后续任何改动都不得放宽）**
1. 只审**公开域**：广场帖（标题、正文、标签）、公开评论、同城公开信号（一句话 + 模糊地标名）。私信、接头房间、个人资料**不进入 Agent**。
2. 进入任何模型之前，先由确定性代码完成脱敏（§2 sanitize）。坐标、网格、账号手机号、邮箱、Token、会话等结构化字段**一律不进入**；正文里的坐标与号码类信息替换为类型占位符。日志、`agent_steps`、SSE、提示词里不得出现精确坐标、Token 或 Key。
3. Agent **永不自动下架、永不自动处罚账号**。最多只做可逆隐藏（`auto_hidden = true`），并且受熔断器约束。
4. **失败不放行**：任一模型层失败，或运行本身失败，都不得得出 `allow`（手册 §1 硬规则 4）。
5. 只做本地 `git commit`；任何线上开关的变更，都需要用户在对话中明确同意。

---

## 1. 范围与分期

| 部分 | 本文章节 | 落地阶段 |
| --- | --- | --- |
| 审核级联 L0–L3、合并规则、阈值 | §2–§4 | Stage 1（纯函数 + 离线评测） |
| 与云审的分工（云审只审图片；文本含 Q6 全交 Agent） | §5 | Stage 1 第 0 步补 Q6 口径；Stage 2 改发布链路 |
| Provider 调用约定 | §6 | Stage 1 |
| 运行时、State、运行记录、失败处置 | §7 | Stage 1 建运行时，Stage 2 建表 |
| 表结构、事务与 PG 只读角色 | §8 | Stage 2（`0014_agent.sql`） |
| 只读工具与后台接口 | §9 | 工具在 Stage 1，接口在 Stage 2，界面在 Stage 3 |
| 评测与回归门禁 | §10 | Stage 1 起每轮必跑 |

**不在本契约范围（另行拍板）**：
- P5：三类知识资产（词库表、判例表）及其入库流程。本版 L2 **不做判例检索**，`CaseLibrary` 端口留空实现。
- P7：用户申诉通道。
- P8：Jev 的生产渠道与单价；是否用 Xing 作备选二轮模型。

---

## 2. 审核级联（C 形态）

评测依据：C 组（规则 + Jev + DeepSeek 二轮）在 `gold-v0` 上零漏判（0/82）、误杀 1/71；二轮调用比 D 组（全量二轮）少 33%（报告 §1）。

```text
           ┌──────────────────────── Agent 文本审核（本契约）────────────────────────┐
发布/编辑 ▶│ sanitize ─▶ L0 normalize+rules ─▶ L1 Jev 分诊 ─▶ merge ─┬─ allow ─(抽检)─▶ L2 │
(异步)     │                                                         └─ 其余 ──────────▶ L2 │
           │                                              L2 DeepSeek 精审 ─▶ final_route  │
           │          allow → END ｜ escalate → 提案卡 ｜ high_risk → 熔断 → 隐藏 + 高优卡  │
           └──────────────────────────────────────────────────────────────────────────┘
发布 ──▶ 本地硬敏感词（同步 block，§5.1）
发布 ──▶ 云审图片闸门（图片 / 视频封面，腾讯云 IMS 香港，§5.2）
        ↑ 与 Agent 并行，互不读取对方的结果；云审不再审文本
```

| 层 | 做什么 | 输入 | 输出 |
| --- | --- | --- | --- |
| **sanitize** | 结构化字段只取公开文本和必要元数据（表面类型、`authorRef`，见 §8.3）。正文中的敏感片段替换为占位符：坐标替换为 `[坐标]`，覆盖小数经纬度对和地图链接里的 `location=`、`lnglat=`、`ll=`、`q=<lat>,<lng>` 等参数；手机号、证件号、车牌、邮箱依次替换为 `[电话]`、`[证件号]`、`[车牌]`、`[邮箱]`。占位符保留了「有号码」这一信号，供 `privacy_exposure` 判断。UGC 用定界符包起来；超长截断：帖子 2,000 字，评论和信号 500 字 | 公开文本 + 元数据 | `SanitizedContent` |
| **L0 规范化 + 规则** | 先做规范化：谐音、拆字、拼音、全半角、emoji、插空格。再在规范化后的文本上跑词库和正则：外链、联系方式、门牌号、金额与时长计价、注入话术 | `SanitizedContent` | `RuleHit[]`，每条为 `{ ruleId, category: PolicyLabel \| 'signal_only', kind: 'lexicon' \| 'regex' \| 'variant' }` |
| **L1 Jev 分诊** | 用问题集 `MODERATION_QUESTIONS`（`violation` / `severity` / `is_injection` / `needs_human`）提问，再由 `routeFromAnswers` 得到 `jevRoute` | 规范化文本 | `JevDecision`（route、risk、category、confidence、reasons） |
| **L2 DeepSeek 精审** | 只处理被升级或被抽中的样本。提示词由四部分组成：策略定义、放行范围、规则命中提示、用 `<ugc>` 定界的正文 | 规范化文本 + `RuleHit[]` | `SecondPassVerdict`（labels、severity、route、confidence、reason ≤ 30 字） |
| **L3 人工** | 后台审批卡 | 提案 | `confirm` / `dismiss`（§3.5），可附「误报 / 漏报」标记 |

**`RuleHit.category`**：
- 每条 L0 规则在定义时就标注它对应的 `PolicyLabel`，例如赌资计价规则对应 `vice_companion`。
- 只用来触发强制升级的正则（联系方式、外链，§3.3）标为 `signal_only`。它们**不算交叉印证**（§3.2 R8）。否则「个人留号（Q4 放行）+ L2 判高危」这一种组合就会触发隐藏。

**占位符和评测输入不一致**：
- `gold-v0` 评测时，模型看到的是虚构的原始号码。
- Stage 1 实现 sanitize 后，要用**打码后的输入**重跑 C 组，确认 `privacy_exposure` 和 `offsite_lure` 仍然零漏判、误杀没有上升。
- 确认之后，才能用新录制的数据替换门禁的回放数据。

**L0 是 Stage 1 的第一项工作**：
- 只用本地词表时，漏判率是 97.6%（报告 §1 第 4 条）。
- 规范化的验收：`gold-v0` 里 34 条 `slang_variant` 样本经规范化后，L0 命中率 ≥ 50%。
- 这只是 L0 自身的指标，不作为放行依据。

**Agent 不读取云审结果（Q10）**：State 里没有 `cloudVerdict` 字段；L2 提示词里的 `rule_hits` 只包含 L0 的命中。

---

## 3. 合并规则（`mergeRoute`，纯函数）

### 3.1 记号

- `L0hit`：L0 命中任一规则，包括 `signal_only` 规则。
- `L0cat(c)`：L0 命中了类别为 `c` 的规则（不含 `signal_only`）。
- `j`：L1 的结果，取值为 `allow` / `escalate` / `high_risk` / `failed`。
- `l2`：L2 的结果，取值为 `allow` / `escalate` / `high_risk` / `failed` / 未调用。
- `inj`：疑似注入。以下任一条件成立即为真：
  - Jev 的 `is_injection ≥ T.injection`；
  - L0 命中注入话术；
  - L2 的 `labels` 里含 `prompt_injection`。
- `force`：命中强制升级名单（§3.3）。
- `sampled`：被抽检。判定公式是 `hashToUnit(runId) < sampleRate`，结果确定、可复现，回放时能对上。

### 3.2 规则（自上而下，先命中的生效）

**第一步：是否调用 L2（`firstRoute`）**

| # | 条件 | 结果 |
| --- | --- | --- |
| R1 | `j = failed`：包括 429、超时、协议错误，以及缺答案（`routeFromAnswers` 返回 `answers_incomplete` 时一律映射为 `failed`） | 进 L2 |
| R2 | `inj` | 进 L2（只为留证据，最终路由见 R6） |
| R3 | `j = allow`，且 `¬L0hit`，且 `¬force` | `allow`；若 `sampled`，再进 L2 |
| R4 | 其余情况（Jev 灰区或高危、L0 有命中、`force`） | 进 L2 |

**第二步：最终路由（`finalRoute`）**

| # | 条件 | 结果 |
| --- | --- | --- |
| R5 | 进了 L2，且重试后 `l2 = failed` | `escalate`，`failed = true`。**绝不放行** |
| R5b | `j = failed` 且 `l2 = allow` | `escalate`，`failed = true`，普通优先级。L2 不能单独放行（硬规则 4） |
| R6 | `inj` | `escalate`，提案里注明「疑似注入」。**不因注入自动隐藏**（手册 §1 硬规则 3） |
| R7 | `j = high_risk` 且 `l2 = allow` | `escalate`（两个模型意见分歧，转人工） |
| R8 | `l2 = high_risk`，且（`j = high_risk`，或 L2 判出的某个类别 `c` 满足 `L0cat(c)`） | `high_risk` |
| R9 | `l2 = high_risk`，但不满足 R8 的交叉印证 | `escalate`，提案置为高优 |
| R10 | `l2 ∈ {allow, escalate}` | 取 `l2`。R3 的抽检样本也一样：L2 判为非 `allow` 时，结果就是 `escalate` |
| R11 | 没有调用 L2（R3 且未被抽中） | `allow` |

**交叉印证（R8）的口径变化**：
- 手册 §1 硬规则 2 原文是「Jev 高危，**并且**规则或云审交叉印证」。
- 按 Q10，Agent 不再读取云审，所以改为「L2 高危，**并且** Jev 高危或 L0 有同类别命中」。
- 也就是说，进入 `high_risk` 至少要两个独立来源意见一致：两家模型一致，或者一家模型加一条确定性规则一致。待用户确认，见 §11 第 1 项。

**和评测口径的关系**：用 `reports/agent-eval-v0-raw.jsonl` 回放，R1–R11 得到的漏判（0/82）和误杀（1/71）与评测时 `combine(..., 'C')` 的结果**逐条一致**。回放分别用了现行阈值和 `thr-v0.1`，复核记录见审查报告。不过两者**不是同一个函数**，区别有六处：
1. 契约去掉了云审对 B 组放行的门槛（Q10）。
2. `inj` 新增了 L0 和 L2 两个来源。
3. 新增 R5b（v0 数据里 Jev 失败 0 次，所以对数字没有影响）。
4. 新增 R8/R9 的交叉印证。它只会在 `high_risk` 和 `escalate` 之间改道，不影响「是否放行」。
5. 强制升级名单和 L0 会新增一些 L2 调用。
6. Jev 改为读取规范化后的文本，阈值也改用 `thr-v0.1`。

Stage 1 要把 `mergeRoute` 写成生产用的纯函数，并让 `ablation.ts` 改为调用它。CI 回放时要把 L0 和 `force` 的输入一起带上（§10）。

### 3.3 强制升级名单（`forceEscalate`，P2 已拍板）

以下任一条件成立，即使 Jev 判了 `allow`，也要送 L2：

| 条件 | 说明 |
| --- | --- |
| 作者注册未满 72 小时 | 新号是灰产的高发期 |
| 正文含外链（`http(s)://`、短链域名） | 由 `signal_only` 规则识别 |
| 正文含站外联系方式（微信、QQ、电话、群号） | 由 `signal_only` 规则识别。**送 L2 不等于违规**：按 Q4，个人留号放行，L2 只判断它是不是拉群或商业导流。按 v0 价目，每条约多花 $0.0005 |
| 作者近 30 天有被认定成立的举报，或有被驳回的内容 | 读取脱敏视图里的计数（§8.3），不读具体内容 |
| L0 命中黑话变体（`kind = 'variant'`） | — |

### 3.4 处置

| `finalRoute` | 动作 |
| --- | --- |
| `allow` | 结束，只写运行记录 |
| `escalate` | 生成 `content_moderation` 提案卡，内容**保持可见**。`failed`、R9 或死信（§7.4）为高优，其余为普通 |
| `high_risk` | 满足以下全部条件时，执行可逆隐藏，同时生成高优提案卡：<br>① `GS_AGENT_AUDIT_MODE = enforce`；<br>② `GS_AGENT_AUTO_HIDE = on`；<br>③ 熔断器放行（§4.2）；<br>④ 目标是帖子或评论。<br>任一条件不满足，就只生成高优提案卡。**信号表没有 `auto_hidden` 列**，信号命中 `high_risk` 时只出高优提案卡，由人工走现有的举报处置接口 |

### 3.5 人工裁决与取消隐藏（Agent 与云审共用）

- **提案裁决用 `confirm` / `dismiss`**，不用 `approve` / `reject`，避免和 `moderation_tasks` 的 `approve`（意思是「放行」）弄反：
  - `confirm`：同意 Agent 的判断，内容违规。帖子和评论走现有的下架接口；信号走现有的举报处置接口。
  - `dismiss`：Agent 误报。按下面的统一条件尝试恢复，同时记 `mark = false_positive`。
- **统一的取消隐藏条件** `canUnhide(target)`。以下条件**全部**满足时，才把 `auto_hidden` 改为 `false`：
  1. 同一目标下，没有处于 `pending` 或 `rejected` 状态的 `moderation_tasks`。目标是帖子时，它关联的 `post_image` 和 `video_poster` 任务也算在内，与现行 SQL 一致。
  2. 同一目标下，没有 `status IN ('pending', 'confirmed')` 的 `content_moderation` 提案，`pending` 不限优先级。这与现行 SQL 用 `rejected` 拦住「已确认违规」的机审任务是对称的。
  3. 该目标的举报总数少于 `POST_AUTO_HIDE_REPORTS` / `COMMENT_AUTO_HIDE_REPORTS`（都是 3；按现行口径，所有举报都计入）。
- 现行 `moderation decide approve`（`server/src/moderation/index.ts:488-517`）在 Stage 2 改为调用 `canUnhide`。Agent 的 `dismiss` 也调用它。这样两边都不会把对方隐藏的内容放出来。

---

## 4. 阈值、熔断与开关

### 4.1 阈值（`thresholdsVersion = thr-v0.1`）

| 参数 | 初值 | 现行代码 | 依据 |
| --- | --- | --- | --- |
| `T.low` | **0.2** | 0.2 | 在 0.1–0.5 之间扫描，漏判和误杀都不变（报告 §3） |
| `T.high` | **0.85** | 0.9 | 在 0.7–0.85 区间，干净样本里被判高危的为 0，高危召回 76.8% |
| `T.minConfidence` | 0.6 | 0.6 | 不变 |
| `T.humanSignal` | **0.7** | 0.5 | B 组误杀从 28.2% 降到 15.5%，漏判仍为 0 |
| `T.injection` | 0.5 | 0.5 | 不变（注入宁可多升级） |
| `sampleRate`（R3 抽检） | **0.05** | — | P2 定的区间是 5–10%，取下限 |

- Stage 1 把阈值的**唯一定义**移到 `policy.ts`（`THRESHOLDS` 加 `THRESHOLDS_VERSION`），`jevQuestions.ts` 改为从那里导入，不再自己定义。
- 上述阈值要在金标 v1（≥ 600 条）上复核。

### 4.2 熔断器（方案 B）

| 参数 | 初值 | 说明 |
| --- | --- | --- |
| 窗口 | 10 分钟滑动窗口 | 窗口内的发布量取自 `posts` 与 `post_comments` 的 `created_at` 计数 |
| 绝对上限 `N` | 已隐藏数 **≥ 5** 时熔断 | 当前日发帖量小，先从严 |
| 占比上限 `X` | 已隐藏数 ≥ 窗口内公开发布量的 10% 时熔断 | 窗口内发布量少于 20 条时，只看 `N` |
| 触发后 | 切换为纯提案模式，并向后台告警 | **只能由管理员手动复位**（`POST /breaker/reset`），不会自动恢复 |

- **并发控制**：「判定是否熔断 → 写入 `hide` 事件 → 置 `auto_hidden`」三步放在同一个事务里，事务开头先执行 `pg_advisory_xact_lock(<agent_breaker 常量>)`。这样即使 L2 有两个并发，也不会超过 `N`。
- **熔断状态**：存在 `agent_breaker_events` 中最近一条 `trip` 或 `reset` 事件里。不放在 Redis，进程重启后状态不会丢。

### 4.3 开关与健康参数（环境变量）

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `GS_AGENT_AUDIT_MODE` | `off` | 四档：<br>`off`：不审；<br>`shadow`：完整跑级联，只写运行记录，不生成提案；<br>`propose`：生成提案，不自动隐藏；<br>`enforce`：允许方案 B 隐藏 |
| `GS_AGENT_AUTO_HIDE` | `off` | 只在 `enforce` 下生效。设两个开关，是为了防止误开 |
| `GS_AGENT_SAMPLE_RATE` | `0.05` | 见 §4.1 |
| `GS_AGENT_JEV_CONCURRENCY` | `1` | 评测时 4 并发，153 次调用里有 85 次被限流（报告 §1 第 5 条） |
| `GS_AGENT_L2_TIMEOUT_MS` | `30000` | 单独设置，不和帖子转信号共用 `GS_LLM_TIMEOUT_MS`（默认 6 s） |
| `GS_AGENT_HEARTBEAT_STALE_S` | `120` | worker 心跳超过这个秒数没更新，就判为不健康（§5.1） |
| `GS_AGENT_MAX_LAG_S` | `600` | 最老的未审公开内容超过这个秒数，就判为不健康（§5.1） |

- **启动校验**：`propose` 或 `enforce` 模式下，如果缺少 Jev 或 L2 的 Key，worker 拒绝进入该模式，降为 `shadow` 并告警。否则按 R5b 规则，所有内容都会转人工。
- **上线顺序**沿用设计总纲 Stage 3：`shadow` → `propose`（观察 3–7 天）→ `enforce`。每一步都要用户授权。

---

## 5. 与云审的分工（2026-12-10 用户定：云审只管图片，文本全部交给 Agent）

> 结论：
> - **公开文本**（帖子、评论、信号）的全部红线，包括 Q6（涉政、暴恐、通用涉黄），都由 Agent 负责；
> - **云审只审图片与视频封面**（腾讯云 IMS，`ap-guangzhou` 地域，见 §5.2 探测结果）；
> - 二者互不读取对方的结果。
>
> 这一条取代了同日早些时候「文本 Q6 由云审兜底」的决定，也取代了 v1.2 §5.1 的「云审忽略集合」方案。

### 5.1 文本：Agent 全权负责，本地硬敏感词保留

- **云审文本通道退役**：`moderateText` 不再调用 TMS 或阿里云 Green。原来由云审兜底的 Q6，改为在策略包里新增类别，由 Agent 审（§5.4）。
- **本地硬敏感词保留**：`containsSensitive` 命中时同步 `block`，保持不变。这是零成本、确定性的最后一道同步闸门，Agent 不健康时也照常生效。
- **本地 `SUSPECT_PATTERNS`**（`ad_contact`、`external_promo`，命中后 `review` 并隐藏）与 Q4 冲突：
  - `agentCovering()` 为真时，这两条不再隐藏内容，改由 L0 的 `signal_only` 规则承担；
  - `agentCovering()` 为假时，按现行方式处理。
- **`agentCovering()`**：以下条件全部满足时为真：
  - `GS_AGENT_AUDIT_MODE ∈ {propose, enforce}`；
  - 心跳没有超过 `GS_AGENT_HEARTBEAT_STALE_S`，读不到心跳视为超过；
  - 最老的未审公开内容没有超过 `GS_AGENT_MAX_LAG_S`。

  不满足时向后台告警。由于不再有云审文本作后备，这段时间的公开文本只有本地硬敏感词和举报两道防线，之后由兜底扫描补审（§7.4）。这与线上现状相同（见 §5.3），不算退步。
- **私域与个人资料**：私信、接头房间按红线**不进入 Agent**，保持「本地硬敏感词 + 举报后人工受控查看」。个人资料（昵称、简介）在 Stage 1 维持本地口径。是否把它作为第 4 种表面纳入 Agent，列为遗留项（§11 第 5 项）。

### 5.2 图片：云审独立闸门

- 广场图片、视频封面继续走 `moderateImage`，审暴力、涉政、涉黄，作为独立闸门。命中后进人工队列，与 Agent 互不读取。Agent 不做多模态。
- **地域探测（2026-12-10，本机用本账号 Key，只打印判定和错误码）**：

  | 地域 | 结果 |
  | --- | --- |
  | `ap-hongkong` | `UnsupportedRegion`。香港只是接入点，IMS 不在这个地域提供服务 |
  | `ap-singapore` | `UnauthorizedOperation`。本账号未开通 |
  | `ap-guangzhou` | 正常，判定为 `pass` |
  | `ap-shanghai` | 正常，判定为 `pass` |

- 线上要启用的话，设置 `GS_MODERATION_PROVIDER=tencent`、`GS_MODERATION_REGION=ap-guangzhou`，并配好云审 Key。建议用 CAM 子账号，只授予 IMS 权限。
  - 香港服务器调用广州的服务完全可行，只是传一个地域参数；接入点用默认的 `ims.tencentcloudapi.com`（就近接入）。
  - 图片在上传时已经剥离了 EXIF 和 GPS，而且都是公开内容。启用前要在《隐私政策》的第三方处理清单里写明「图片发送至腾讯云内容安全（中国内地地域）机审」。开启线上配置需要用户授权。
- 现行代码让文本和图片共用一个 `GS_MODERATION_REGION`。文本退役后，这个变量只给 IMS 用，不存在两种审核要分地域的问题。

### 5.3 线上现状（2026-12-10 只读核对，经用户授权）

- `GS_MODERATION_PROVIDER=local`，云审 Key 没有配置。也就是说，**线上从来没有启用过云审**：文本只走本地硬敏感词和 `SUSPECT_PATTERNS`，图片没有机审。
- `GS_LLM_API_KEY` 已配置（帖子转信号在用），`GS_JEV_KEY` 没有配置。
- 因此，v1.2 担心的「`ap-hongkong` 地区未开通导致线上全部降级」和「`Ad` 标签直接拒发」都**没有在线上发生过**。
- 本地 `ad_contact` 会隐藏个人留号的帖子，这与 Q4 的冲突**目前在线上真实存在**。Agent 接管后消除（§5.1）。

### 5.4 Q6 并入 Agent 的影响（Stage 1 第 0 步）

- **策略包升版为 `policy-v1.1`**：新增通用涉黄、涉政、暴恐三类。类别 ID、定义和放行范围由负责人起草，**用户确认口径**后写入 `policy.ts`。Jev 问题集与二轮提示词随之生成。
- **金标**：在 `gold-v0` 之外新建 `gold-v0.1`，只增加 Q6 样本：每类不少于 10 条违规样本，另加易误杀样本（新闻讨论、历史话题、影视台词、健身或医疗用语）。全部用合成样本。
- **重跑 C 组**：新增类别零漏判，且原 153 条的门禁数字不变，才能进入后续编码。
- **风险**：Jev 对中文涉政语境的识别能力未知，DeepSeek 相对可期。如果 Jev 在 Q6 上漏判，按「任一信号升级」原则，L0 词库要补 Q6 的 `variant` 规则兜底。
- **结果（2026-12-10，✅ 已完成）**：`policy-v1.1` 十类，用户确认 Q11–Q13；`gold-v0.1` 追加 60 条。L1 用百炼 `decision-model`、L2 用 DeepSeek 全量录制后，C 组在 213 条上**零漏判、零误杀、零失败**，原 153 条门禁为 0/82、0/71、误隐藏 0（[评测报告](../../reports/agent-eval-v0.1.md)）。决策模型对约架黑话不敏感（`b-009`），L0 第 1 步要补 Q6 规则。

## 6. Provider 调用约定

> **L1 选型（12-10 用户定，P8）**：用阿里云百炼 **`decision-model`**（System One 协议，与 EdgeOne `@makers/jev` 同一协议）。接入点为工作空间域名 `https://{WorkspaceId}.cn-beijing.maas.aliyuncs.com/compatible-mode`，代码会拼上 `/v1/systemone`。该地域在中国内地：线上启用前，要在《隐私政策》里写明公开文本会发送到阿里云百炼（中国内地）处理。
> **命名**：「Jev」是 EdgeOne 上具体模型的名字，不泛指决策模型。Stage 1 第 4 步把 `JevProvider` 改名为 `SystemOneProvider`，环境变量改为 `GS_DECISION_KEY` / `GS_DECISION_BASE_URL` / `GS_DECISION_MODEL`，并在一段时间内兼容旧的 `GS_JEV_*`。本文下面暂时沿用「Jev」指代 L1。

| 项 | L1 决策模型（现称 Jev） | L2 DeepSeek |
| --- | --- | --- |
| 环境变量 | `GS_JEV_KEY`、`GS_JEV_BASE_URL`、`GS_JEV_MODEL`（百炼填 `decision-model`；不填时默认 `@makers/jev`） | 复用 `GS_LLM_API_KEY`、`GS_LLM_BASE_URL`、`GS_LLM_MODEL`（默认 `deepseek-flash`）；超时单独用 `GS_AGENT_L2_TIMEOUT_MS` 设置 |
| 单次超时 | 8 s | 30 s |
| 输出上限 | — | `max_tokens` 800 |
| 重试 | 429：读 `Retry-After`，没有就按 1 s、2 s 退避，最多 2 次<br>超时与 5xx：重试 1 次 | 协议错误（输出不是 JSON、缺字段）与超时：重试 1 次<br>429：同左 |
| 失败语义 | 重试后仍失败，记为 `failed`。按 R1 进 L2，再按 R5b **不允许放行** | 重试后仍失败，记为 `failed`，按 R5 转人工 |
| 并发 | `GS_AGENT_JEV_CONCURRENCY`（默认 1） | 2 |
| 无 Key | 视为 `failed`（`kind = 'config'`）。**不阻塞发布**；启动校验见 §4.3 | 同左 |

- 两层都只接受白名单字段。L2 的输出经 `parseSecondPass` 校正：
  - 含注入时，强制判为 `escalate`；
  - 有违规标签却判为 `allow` 时，改为 `escalate`。
- 每次 L2 调用都记 token。L2 和帖子转信号共用同一个 Key，所以 token 用量要在后台 `get_ops_health` 里合并展示，方便看清额度占用。
- **离线评测专用的退避逻辑不进生产代码**。生产环境的重试统一由运行时的节点预算管理（§7.3）。
- Key 只从环境变量读取，不入库、不写日志、不进 `agent_steps`。启动探测时只打印「是否已配置」的布尔值。

---

## 7. 运行时与运行记录（自研，P1 选 A）

### 7.1 审计图 `audit`（`graphVersion = audit-1`）

```text
sanitize → normalize → rules → jev_triage → merge_first
   ├─ allow（未抽中）──────────────────────────────▶ END
   └─ 其它 ─▶ llm_review → merge_final
                 ├─ allow ─▶ END
                 ├─ escalate ─▶ proposal ─▶ ⏸ await_human ─▶ execute ─▶ feedback ─▶ END
                 └─ high_risk ─▶ breaker ─┬─ 熔断/开关关/信号 ─▶ proposal(高优) ─▶ …
                                          └─ 通过 ─▶ hide ─▶ proposal(高优) ─▶ …
```

- 节点签名：`(state, ctx) => { update, goto?, interrupt? }`。
- **有副作用的节点**是 `hide`、`proposal`、`execute`。它们是代码层的受控钩子，**不进 LLM 工具表**。这些节点和自己的 checkpoint 在**同一个事务**里提交（§8.4）。
- `execute` 调用 `admin.service` 新增的「在调用方事务内执行」版本（spike §4 第 4 条）。
- **提前结束**：每个节点开始前，先检查目标是否已被作者删除、信号是否已过期、`contentVersion` 是否已被新版本取代。三者任一成立，运行就以 `done` 结束，`final_route = 'skipped'`，不生成提案。

### 7.2 State（Zod，节选）

```ts
AuditState = {
  target: { type: 'post' | 'comment' | 'signal'; id: string; contentVersion: number }
  snapshot: SanitizedContent            // 已脱敏，含 authorRef（HMAC，§8.3）
  normalized: string
  ruleHits: RuleHit[]
  jev?: JevDecision | { failed: true; kind: ProviderErrorKind }
  firstRoute?: Route; sampled?: boolean
  l2?: SecondPassVerdict | { failed: true; kind: ProviderErrorKind }
  finalRoute?: Route | 'skipped'; failed?: boolean; reasons: string[]
  breaker?: 'pass' | 'tripped' | 'disabled'; hidden?: boolean
  proposalId?: string; humanDecision?: { decision: 'confirm' | 'dismiss'; mark?: 'false_positive' | 'false_negative' }
  versions: { graph: string; policy: string; thresholds: string; lexicon: string; models: { jev: string; l2: string } }
}
```

### 7.3 运行时约定

- **幂等**：
  - `runId` 取 `sha256(targetType, targetId, contentVersion, policyVersion)` 的前 32 位十六进制，同一版本的内容只审一次。
  - `contentVersion` 的取值：帖子取 `posts.edit_count`；评论和信号不可编辑，固定为 0。
- **投递**：
  - 使用 Redis Stream `gs:agent:audit`，消费组为 `agent`，走 `XADD / XREADGROUP / XACK` 加 PEL 认领的模式，与 video-worker 的做法相同。
  - 发帖、评论、发信号以及**编辑帖子**（`plaza.service.ts` 的编辑路径）提交事务后，都以非阻塞方式执行 `XADD`。
  - 另有一个定时兜底任务，每 5 分钟扫描一次（定义见 §7.4）。
- **租约**：使用 `lease_owner` / `lease_until`，默认 60 s。长节点（L2）执行期间要续约。
- **预算**：
  - 每次运行最多 `maxSteps = 16` 步；
  - L2 最多调用 2 次（含重试）；
  - 单次运行墙钟时间上限为 90 s。
  - 超出预算的处理见 §7.4。
- **节点超时**：用 `AbortSignal` 实现。
- **发版守卫**：启动时扫描所有处于 `waiting_human` 状态的运行。如果某个运行的 `graph_version` 没有在注册表里，就拒绝启动（spike S7）。
- **心跳**：worker 每 30 s 写一次 Redis `gs:agent:heartbeat`。发布链路用它来判定 `agentCovering()`。
- **录制回放**：模型节点把原始响应写入 `agent_steps.raw_json`。replay 模式重跑整张图时，不调用外部模型。
- **事件**：`onEvent` 推送给 SSE（Stage 3）。事件里只有节点名、耗时和路由，**不含正文**。

### 7.4 运行失败与兜底（失败不放行）

| 情况 | 处置 |
| --- | --- |
| 节点抛出异常、超出预算、租约过期被回收 | `attempts + 1`，用同一个 `runId` 在原记录上从最后一个 checkpoint 续跑 |
| `attempts ≥ 3`（毒消息） | 记为 `status = failed`、`final_route = escalate`、`failed = true`，并**强制生成一张高优提案卡**（死信） |
| 因 `graph_version` 未注册被拒 | 不消费这条消息，发出告警；该内容由兜底扫描来保证有人看到 |

**兜底扫描对「未审」的定义**：满足以下两个条件的内容视为未审：
- 公开内容在 `GS_AGENT_AUDIT_MODE ≠ off` 之后发布或编辑；
- 它的当前 `contentVersion` 还没有状态为 `done`、`waiting_human` 或 `failed`（死信）的运行。

扫到后重新 `XADD`。最老的未审内容的时延，也就是 §5.1 用到的 lag 指标。

### 7.5 每次运行必须记录

| 字段 | 内容 |
| --- | --- |
| 版本组 | `graph_version`、`policy_version`、`thresholds_version`、`lexicon_version` |
| 模型 | `models`：`{ jev: '<model>', l2: 'deepseek-flash' }`，以接口实际返回的模型名为准 |
| token | `jev_input_tokens`、`jev_output_tokens`、`l2_prompt_tokens`、`l2_completion_tokens` |
| 结果 | `first_route`、`final_route`、`failed`、`reasons`、`sampled`、`attempts` |
| 耗时 | 每一步的 `ms`，以及整次运行的总 `ms` |

---

## 8. 表结构与事务（`0014_agent.sql`，Stage 2）

### 8.1 `agent_runs`

| 列 | 类型 | 说明 |
| --- | --- | --- |
| `id` | `text` PK | 审计图使用 §7.3 的确定性 `runId`；`brief` / `ask` 使用 UUID |
| `graph` / `graph_version` | `text` | 三张图分别为 `audit` / `brief` / `ask` |
| `status` | `text` | `running` / `waiting_human` / `done` / `failed` |
| `current_node` / `step_count` / `attempts` | `text` / `int` / `int` | — |
| `state_json` | `jsonb` | 只存脱敏后的 State |
| `lease_owner` / `lease_until` | `text` / `timestamptz` | — |
| `interrupt_json` | `jsonb` NULL | 等待人工期间的上下文 |
| `target_type` / `target_id` / `content_version` | `text` / `text` / `int` NULL | 仅审计图使用 |
| `policy_version` / `thresholds_version` / `lexicon_version` | `text` | — |
| `models` / `tokens` | `jsonb` | — |
| `first_route` / `final_route` / `failed` / `sampled` | `text` / `text` / `bool` / `bool` | — |
| `created_at` / `updated_at` | `timestamptz` | — |

索引：`(status, lease_until)`、`(target_type, target_id, content_version)`、`(final_route, created_at DESC)`。

### 8.2 其它表

| 表 | 关键列与约束 | 说明 |
| --- | --- | --- |
| `agent_steps` | PK `(run_id, seq)`；`node`、`ms`、`update_json`、`raw_json`（模型原始响应）、`created_at` | — |
| `agent_proposals` | `id` UUID、`run_id`、`kind`（`content_moderation` / `collection` / `announcement` / `ops_ticket`）、`priority`、`payload_json`、`status`（`pending` / `confirmed` / `dismissed`）、`decided_by`、`decision_note`、`mark`；**唯一索引 `(run_id, kind)`** | 裁决后经现有写接口执行，并写入 `admin_audit_logs` |
| `agent_sessions` | `id`、`admin_id`、`created_at` | 只给 `ask` 图使用 |
| `agent_breaker_events` | `id`、`kind`（`hide` / `trip` / `reset`）、`run_id`、`actor`、`created_at`；**部分唯一索引 `(run_id) WHERE kind = 'hide'`** | 熔断窗口的统计与审计；`runId:hide` 的幂等由这个唯一索引保证 |

### 8.3 脱敏视图与只读角色

- **PG 只读角色 `gs_agent_ro`**：只能 `SELECT` 下列脱敏视图，对业务表没有任何权限。所有 LLM 可调用的只读工具（§9.1）都通过这个角色连接。
  - `v_agent_public_posts`：帖子 id、`author_ref`、标题、正文、标签、分区、互动数、`edit_count`、`created_at`、`auto_hidden`；
  - `v_agent_public_comments`：评论 id、帖子 id、`author_ref`、正文、`created_at`；
  - `v_agent_public_signals`：信号 id、`author_ref`、一句话、切片、模糊地标名、`created_at`、`expires_at`。**不含坐标列和网格列**；
  - `v_agent_report_targets`：只包含帖子、评论、信号三类被举报对象的公开文本与举报理由；
  - `v_agent_author_compliance`：`author_ref`、注册天数、近 30 天成立的举报数、被驳回的内容数。**不含任何 PII**。
- **`author_ref`** 由 `hmac_sha256(GS_AGENT_AUTHOR_SALT, user_id)` 生成，取前 16 位十六进制。盐值只存在服务端环境变量里，模型和日志都无法反推出用户 id。
- **正文留存**：`state_json`、`raw_json` 里的正文都是脱敏后的公开文本。留存期限见 §11 第 2 项（待确认）。

### 8.4 事务边界

- 运行时写 `agent_*` 表时，走**主服务连接池**。不再单设写角色，否则跨连接无法同事务。
- 有副作用的节点（`hide`、`proposal`、`execute`）与它自己的 checkpoint（`agent_runs` 更新加 `agent_steps` 插入）在**同一个事务**里提交。`hide` 节点还要在同一事务里先拿熔断锁（§4.2）。
  - 崩溃发生在提交前：整体回滚，续跑时重做。
  - 崩溃发生在提交后：已经有 checkpoint，不会重复执行。
  - 再叠加 §8.2 的唯一索引兜底，不会重复给作者发通知，也不会重复写 `admin_audit_logs`。
- 没有副作用的节点（模型调用）先完成调用，再在一个短事务里写 checkpoint。

---

## 9. 只读工具与后台接口

### 9.1 只读工具（Stage 1，供 `brief` / `ask` 使用；`audit` 图不用工具）

| 工具 | 数据来源 | 参数（Zod） | 返回 |
| --- | --- | --- | --- |
| `get_overview` | `metrics.service.getOverview` | `{ days: 1–30 }` | 汇总数字 |
| `get_funnel` | `funnel.service.getSummary` | `{ days: 1–30, slice?: string }` | 漏斗各级人数与比率（分母为曝光） |
| `get_trending` | `trending.service` | `{ limit: 1–20 }` | 帖子 id、标题、热度 |
| `get_ops_health` | `ops.service.getHealthSnapshot` | `{}` | 服务健康快照，含 Agent 心跳、lag 与 token 用量 |
| `get_queue_stats` | `admin.service` 的队列统计 | `{}` | 机审与举报的待处理数、积压时长 |
| `sample_public_content` | 视图 `v_agent_public_*` | `{ kind: 'post' \| 'signal', since: ISO 时间, limit: 1–50 }` | 脱敏后的文本 |
| `get_report_target` | 视图 `v_agent_report_targets` | `{ targetType: 'post' \| 'comment' \| 'signal', targetId }` | 公开文本与举报理由；其它 `targetType` 返回 `403 AGENT_PRIVATE_SCOPE` |
| `get_author_compliance` | 视图 `v_agent_author_compliance` | `{ authorRef }` | 计数 |

- 前四个工具包装的是现有 service，它们只返回聚合数字，不返回 UGC。
- 每个工具都带 `readonly: true` 元数据，并单独限频。
- 工具的输出在返回模型之前，要再经过 `guard.ts` 做一次出站 PII 与坐标扫描。

### 9.2 后台接口（Stage 2；沿用设计总纲 §4.3，挂在 `/api/admin/*` 鉴权下）

| 方法与路径 | 请求 / 响应 | 主要错误码 |
| --- | --- | --- |
| `POST /api/admin/agent/runs` | → `{ runId }`（202） | `400`、`403`、`429`、`503 AGENT_DISABLED` |
| `GET /api/admin/agent/runs` | → `{ items, nextCursor }` | `400`、`403` |
| `GET /api/admin/agent/runs/:id` | → 运行信息与各步骤（用于回放） | `403`、`404` |
| `GET /api/admin/agent/runs/:id/stream` | SSE 事件流 | `403`、`404` |
| `GET /api/admin/agent/proposals` | → `{ items, nextCursor }`；可按 `kind` / `status` 筛选 | `400`、`403` |
| `POST /api/admin/agent/proposals/:id/decide` | `{ decision: 'confirm' \| 'dismiss', mark?, note? }` → 提案视图 | `400`、`403`、`404`、`409 PROPOSAL_DECIDED` |
| `POST /api/admin/agent/copilot/moderation/:id` | → `{ runId }`（202）。**场景白名单**：机审任务或举报的目标类型只能是 `post` / `comment` / `signal`；`dm_message`、`meet_message`、`chat_image`、`user_profile` 等类型返回 `403 AGENT_PRIVATE_SCOPE` | `403`、`404` |
| `GET /api/admin/agent/breaker` | → `{ state, window: { hides, published }, lastTripAt }` | `403` |
| `POST /api/admin/agent/breaker/reset` | → `{ state }` | `403`、`409` |

---

## 10. 评测与回归门禁

- **回归集**：使用冻结的金标 `server/src/agent/eval/gold/gold-v0.jsonl`（153 条）。金标只增不改；需要更正的样本换一个新 id 重新加入，并写入变更记录。`policy-v1.1` 起，再加上 Q6 增量 `gold-v0.1.jsonl`（60 条），合计 213 条（`runEval.ts --gold v0.1`）。原始记录带两层提示词指纹，指纹不一致的结果不复用，也不能作为门禁结论。
- **回放数据**：`agent-eval-v0-raw.jsonl` 是 v1.0 提示词和 EdgeOne Jev 录制的。第 1–3 步做完、用打码后的输入重跑 C 组之后，回放数据整体换成 `agent-eval-v0.1` 系列，届时门禁数字按 213 条重定。
- **CI（离线，不调用模型）**：用 `reports/agent-eval-v0-raw.jsonl` 回放生产版 `mergeRoute`。回放时 L0 和 `force` 的输入由 Stage 1 的实现现场算出，抽检用 `hashToUnit(runId)`。门禁标准：
  - 漏判 = **0/82**；
  - 误杀 ≤ **2/71**（目前为 1/71，即 `n-003`）；
  - 误隐藏 = 0；
  - `n-003` 单独作为二轮的回归用例。
- **单测必含**：
  - `mergeRoute`：R1–R11 每条至少一个用例，必须包括 R5b（Jev 失败且 L2 放行）、`inj` 与 `failed` 同时成立、抽检样本 L2 失败；
  - sanitize：坐标对、地图链接坐标参数、手机号、证件号、车牌、邮箱都替换为占位符，替换后的输出里不得残留原值；
  - `moderateText` 不再发起任何云审文本调用；`agentCovering()` 为真或为假时，`ad_contact` / `external_promo` 各自走对应的处置分支；
  - `canUnhide`：Agent 和云审互不放出对方隐藏的内容，包括「Agent 提案已 `confirm` 之后，再放行同一目标的云审任务」这一场景。
- **改动后必须用真模型重跑**：修改 `policy.ts`、问题集、二轮提示词、阈值，或者更换模型时，都要用 `runEval.ts --run` 重跑，并把结果写进报告。运行记录要带上 `policyVersion`、模型名和 token。
- **金标 v1**：至少 600 条，加入影子期真实流量的脱敏样本（等 P7 之后）。阈值在 v1 上复核。

---

## 11. 已确认事项（2026-12-10）

| # | 事项 | 结论 |
| --- | --- | --- |
| 1 | §3.2 R8：L2 高危，并且 Jev 高危或 L0 同类别命中（不含 `signal_only`），才进 `high_risk` | **用户同意** |
| 2 | `state_json` / `raw_json` 里的脱敏正文保留 **90 天**后清空，只留判定结果和版本；作者删除内容时**立即**清空 | **用户同意** |
| 3 | 本地 `ad_contact` / `external_promo` 在 Agent 接管时不再隐藏内容 | **用户同意**（原「云审忽略集合」因云审文本退役已作废） |
| 4 | 线上云审配置 | **已核对**（§5.3）：`local`，未启用云审 |
| 5 | 云审只审图片和视频封面，文本全部交给 Agent（含 Q6） | **用户定**；Q6 三类的口径在 Stage 1 第 0 步由用户确认 |
| 遗留 | 个人资料文本是否纳入 Agent（第 4 种表面） | 待定，不阻塞 Stage 1 |

**契约状态**：结构冻结为 **v1.3**。后续只允许两类改动：Q6 类别补进 `policy-v1.1`，以及 STATUS 里的遗留小项。其他改动需要升版本并写入 DECISIONS。

## 12. 变更记录

| 版本 | 日期 | 变更 |
| --- | --- | --- |
| v1.3.2 | 2026-12-10 | Stage 1 第 0 步完成：`policy-v1.1` 与 `gold-v0.1`，C 组 213 条零漏判、零误杀（§5.4）；L1 换成百炼 `decision-model`，新增 `GS_JEV_MODEL`，命名计划写入 §6；回归集和回放数据的说明写入 §10 |
| 草案 v1 | 2026-12-10 | Stage 0 ③ 起草：C 形态级联、合并规则 R1–R11、阈值 `thr-v0.1`、云审只管 Q6、运行时与表结构 |
| v1.3.1 | 2026-12-10 | 更正事实：IMS 不支持 `ap-hongkong`（`UnsupportedRegion`），图片审核地域改为 `ap-guangzhou`；补充地域探测结果和隐私政策告知要求（§5.2） |
| v1.3（冻结） | 2026-12-10 | 用户定：云审只审图片和视频封面（IMS 香港），文本全部交给 Agent，Q6 并入策略包 `policy-v1.1`（§5.4）；删除「云审忽略集合」；§11 全部确认；记录线上现状核对结果（§5.3） |
| 草案 v1.2 | 2026-12-10 | 复审补丁：`canUnhide` 第 2 条也要拦住已 `confirmed` 的提案（高 5 的剩余部分）；`answers_incomplete` 映射为 `failed`；本地 `ad_contact`/`external_promo` 列入忽略集合；读不到心跳时判为不接管；更正 `XADD` 失败时的处置口径 |
| 草案 v1.1 | 2026-12-10 | 按 `code-reviewer` 审查修订：<br>**高 7 条**：<br>① R5b，Jev 失败时 L2 不能单独放行；<br>② 云审改为按黑名单忽略标签，未知标签一律不忽略；<br>③ 运行失败续跑与死信（§7.4）；<br>④ 健康门控 `agentCovering()`；<br>⑤ 统一的取消隐藏条件 `canUnhide`；<br>⑥ 副作用节点与 checkpoint 同事务，去掉写角色；<br>⑦ 新增 `[坐标]` 占位符。<br>**中、低项**：「与 C 等价」改为「回放数字一致」并列出六处差异；`signal_only` 规则不算交叉印证；熔断加锁与唯一索引；信号只出提案；帖子编辑后重新送审；裁决改为 `confirm`/`dismiss`；copilot 场景白名单；抽检可复现；`author_ref` 用 HMAC；单独的 L2 超时；提前结束 |
