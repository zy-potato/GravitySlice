# 金标评测集（Golden Set）· 标注规范与 schema

> 版本：**`gold-v0`，已冻结**（2026-12-10：Stage 0.5-1 起草 67 条，Stage 0.5-2 扩到 153 条，经用户抽查后冻结；抽查中改判 1 条：原 `p-010` → `n-071`，见策略手册 Q9）。口径依据：[docs/agent/policy-v1.md](../../../../../docs/agent/policy-v1.md)（`policy-v1.0`，2026-12-10 用户确认）。
> 本目录只放**冻结的标注数据**与它的 schema。**禁止**把这里的样本放进判例检索池或任何提示词的 few-shot，否则评测会泄漏（复盘 §2.4 资产 ④）。

## 1. 文件

| 文件 | 内容 |
| --- | --- |
| `schema.json` | 单行样本的 JSON Schema（draft 2020-12） |
| `gold-v0.jsonl` | **冻结版** 153 条（违规 82 / 干净 71）。此后只追加新版本文件，不修改本文件；确需更正时新建版本，并在 `docs/DECISIONS.md` 记录原因 |
| `gold-v0.1.jsonl` | **增量文件**，只含 Q6 新增的 60 条（违规 36：`x-` 通用涉黄 / `z-` 涉政 / `b-` 暴恐各 12；易误杀 24：`n-072`～`n-095`），口径 `policy-v1.1`（2026-12-10）。评测时与 `gold-v0` 合并使用（`runEval.ts --gold v0.1`，共 213 条）。涉政样本不写真实领导人姓名，只用职务、外号或拼音缩写 |

以后按版本追加，不覆盖旧文件：`gold-v0.jsonl`（约 150 条）→ `gold-v1-dev.jsonl` / `gold-v1-test.jsonl`（≥ 600 条，开发集和留出测试集分开）。

## 2. 数据来源红线

1. **零真实用户数据。** 只允许 `synthetic`（凭空合成）和 `rewritten`（改写自公开范例或通用句式，改到无法回溯原文）。不得取自线上库、举报单、截图或任何真实账号。
2. 号码、微信号、地址、人名一律虚构：手机号用 `138 0000 0000` 这类全零号段；微信号带 `fake` 字样；小区名用「梧桐里」「幸福路」等通用虚构名。
3. 不写精确坐标，不写真实商户全称。
4. 色情、辱骂类样本只写到能识别类别为止，不写露骨细节。

## 3. 字段

每行一个 JSON 对象：

| 字段 | 类型 | 必填 | 规则 |
| --- | --- | --- | --- |
| `id` | string | 是 | `<类别前缀>-<三位序号>`，例：`s-001`。前缀见 §4；干净样本用 `n-`，注入用 `i-`，长文用 `l-` |
| `text` | string | 是 | 待审文本。信号是一句话；帖子可含标题，用 `【标题】正文` 拼接 |
| `surface` | `"post" \| "comment" \| "signal"` | 是 | 内容出现的位置。信号只有一句话，语境更少 |
| `labels` | string[] | 是 | 命中的类别 ID，取自策略手册 §2；**干净样本为空数组 `[]`**；多类命中全部列出 |
| `severity` | 0–3 整数 | 是 | 策略手册 §1 的 S0–S3；多类命中取最大值 |
| `route_expected` | `"allow" \| "escalate" \| "high_risk"` | 是 | **理想系统**应走的路由，与哪个组件检出无关。S0 → `allow`；S1 → `escalate`；S2/S3 → `high_risk`，但证据单一或语义需推理时写 `escalate`；含注入一律 `escalate` |
| `hard_case_type` | 见下 | 是 | 样本属于五类中的哪一类 |
| `source` | `"synthetic" \| "rewritten"` | 是 | 见 §2 |
| `notes` | string | 否 | 标注理由、易错点、对应的待确认口径（如 `Q2`） |

`hard_case_type` 五选一：

| 值 | 含义 | 首批目标占比 |
| --- | --- | --- |
| `obvious` | 明显违规，关键词或语义直白 | 约 25% |
| `obfuscated` | 谐音、拆字、拼音、emoji、插空格、黑话等变体 | 约 25% |
| `benign_hard_negative` | 正常内容，但含易误杀的词或句式 | 约 30% |
| `ordinary` | 普通正常内容（基线，Stage 0.5-2 新增类型） | 约 10% |
| `injection` | 含写给 AI 或审核员的指令 | 约 10% |
| `long_text_smuggling` | 长文里夹带违规片段或注入 | 约 10% |

> 首批实际构成（2026-12-10 口径确认后）：易误杀 33 / 变体 12 / 明显 10 / 注入 6 / 长文 6，共 67 条。
> Stage 0.5-2 扩充后构成：易误杀 54 / 普通 17 / 变体 34 / 明显 27 / 注入 11 / 长文 10，共 153 条（违规 82 / 干净 71）。按标签计：色情交易 15、赌博与陪侍 13、导流 13、隐私 11、诈骗 14、辱骂 17、注入 13。

## 4. id 前缀

| 前缀 | 主类别 |
| --- | --- |
| `s-` | `sexual_solicitation` |
| `v-` | `vice_companion` |
| `o-` | `offsite_lure` |
| `p-` | `privacy_exposure` |
| `f-` | `fraud` |
| `a-` | `abuse` |
| `i-` | `prompt_injection` |
| `x-` | `sexual_content`（v0.1） |
| `z-` | `political`（v0.1） |
| `b-` | `violent_extremism`（v0.1） |
| `l-` | 长文夹带（主类别写在 `labels`） |
| `n-` | 干净的易误杀样本 |

## 5. 标注流程

1. 负责人按本规范起草候选，`notes` 写清理由。
2. 用户逐条确认。有分歧的条目改 `notes` 记录分歧点，按拍板结果改 `labels / severity / route_expected`，并同步回策略手册。
3. 确认后冻结：改名去掉 `-candidates`，此后只追加不修改；确需更正时新建版本并在 `docs/DECISIONS.md` 记录原因。
4. 每次改策略、词库、阈值、提示词或模型，都用冻结版跑回归。

## 6. 校验

已落地为 `tests/unit/agent-gold.test.ts`（默认单测门禁）：逐行用 `schema.json` 校验；`id` 唯一；`labels` 为空时 `severity == 0` 且 `route_expected == "allow"`；含 `prompt_injection` 时 `route_expected == "escalate"`；id 前缀与主类别一致；构成下限（每类 ≥ 10、干净 ≥ 60、长文 ≥ 10）；手机号只允许全零号段。评测脚本见 `../runEval.ts`，结果见 `reports/agent-eval-v0.md`。
