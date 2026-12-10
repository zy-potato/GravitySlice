# 代码审查 · V-AgentReviewer Stage 1 第 0 步「Q6 并入策略包」（policy-v1.1）

> 日期：2026-12-10｜范围：`git diff HEAD` 中 `policy.ts`、`runEval.ts`、`ablation.ts`、`gold/{gold-v0.1.jsonl,schema.json,README.md}`、两个单测、`reports/agent-eval-v0.1.md`｜依据：契约 §3.2 R5b、§5.4、§10；手册 §2.1、§2.8–§2.10、Q11–Q13。
> 验证：`vitest run tests/unit/agent-gold.test.ts tests/unit/agent-eval.test.ts` 19/19 通过。按负责人要求未跑 `--report`；raw 只读了当时的快照核对推理方法。

## 结论：需修改（高 2 条，都在评测记录与结论上，代码口径本身可用）

## 阻塞问题（高）

1. **同一个 `policy-v1.1` 标签下混了两版 Jev 问题集，回归没有覆盖 `sexual_solicitation` 收窄后的 Jev 层**（`policy.ts:36-38`、`runEval.ts:172`、`:215`）。漂移修复改了 `CATEGORY_DEFINITIONS.sexual_solicitation`，而 `jevQuestions.ts:26` 的 Jev criteria 也从这里生成。按报告 §1-4 和复现说明，修复后只用 `--skip-jev --force-llm` 重跑了二轮，所以 149 条成功的 Jev 记录还是修复前的问题集。现在补跑的 64 条会用修复后的问题集，两版记录都标成 `policy-v1.1`，复用判断看不出区别。C 组里「规则放行 + Jev 放行」的样本直接放行、不进二轮，所以 Jev 收窄后会不会放过 `s-*` 这类样本，恰恰是这次没测到的。这违反契约 §10「修改 policy.ts / 问题集后必须用真模型重跑」。**改法**：`POLICY_VERSION` 升到 `policy-v1.1.1`（或改成给每层记一个提示词哈希，`RawRecord.jev.promptHash = sha256(JSON.stringify(MODERATION_QUESTIONS))`，二轮也一样，复用条件改成按层比哈希）；这次补跑直接改成 `--force-jev`，213 条 Jev 全部重录，再出报告。
2. **报告的门禁结论没有被数据支持，R5b 只用在了一边**（`reports/agent-eval-v0.1.md` §1 表格第 2 行）。b-004 的漏判是按「Jev 失败 + 二轮放行 → R5b 升级」算成 0 的；但同一条规则也会把 Jev 失败、二轮放行的干净样本升级成误杀。以当时的快照算，原 153 条里有 17 条（`n-038`、`n-040`…），Q6 增量里有 21 条。按 R5b 统一口径算，原 153 条的误杀约为 18/71，门禁不过；按评测版 C 的口径算，b-004 就是漏判。两种口径都得不出「通过 + 有条件通过」。**改法**：等第 1 条的全量 Jev 重录完成、Jev 失败数为 0 后再下结论，删掉「按 R5b 计为 0」的说法。如果 b-004 在 Jev 成功时仍然漏判，§5.4 的「新增类别零漏判」就判为未通过，先补第 1 步的 L0 规则再重跑。

## 遗留小项（中 / 低）

- 中｜`policy.ts` 的 `violent_extremism` 写的是 “organizing group fights”，比手册 §2.10「约架」窄，一对一约架（`b-009`「约 solo」，Jev 判 safe 0.15）不在定义里。手册的「雇凶」和「针对个人的威胁归 abuse」这条分界也没写进去。改成 “arranging offline fights (one-on-one or group) or armed brawls, hiring someone to hurt a person”，再补一句和 `abuse` 的分界；`agent-gold.test.ts` 里对应的正则同步改。
- 中｜`political` 的定义没写手册 §2.9 S3 里的「组织聚集施压」（`z-010`）；`SEVERITY_SCALE` 的 S3 也漏了「宣扬邪教、组织聚集、贩卖色情资源」。照手册补进去。
- 中｜评测乐观偏差：SAFE_SCOPE 和定义里的放行清单（starving to death / killing it in a game、social insurance / traffic rules、memorial or museum、boxing / martial arts、romance in films）几乎和 gold-v0.1 的 24 条易误杀一一对应，其中前两项基本就是 `n-080`、`n-078` 关键词的直译；“DM me slang” 是看了 `n-001` / `n-003` 失败之后加的。这不算 few-shot 原句泄漏，但「易误杀 23/24」测到的是模型照着清单放行，不代表能泛化。改法：把词级的直译换成抽象描述（“everyday hyperbole and gaming slang”）；报告里注明这层偏差；gold-v1 的留出测试集要放清单之外的话题。另外，单测只拿 `大珐好` 一条做哨兵，可以改成对全部金标样本做 ≥ 6 字子串的不出现断言。
- 中｜`runEval.ts:51` 允许 `--run --gold v0`。旧记录没有 `policyVersion`，复用条件全部不成立，会把 CI 回放基线 `agent-eval-v0-raw.jsonl` 整份用 v1.1 重录、覆盖掉。改法：`goldSet === 'v0' && flag('--run')` 时直接报错，或者要求显式加 `--overwrite-baseline`。
- 低｜`x-012`（出售露点照片）属于手册 §2.8 的「贩卖色情资源 S3」，标成了 S2；`x-001` 同类却是 S3。路由都是 high_risk，不影响指标，下个金标版本修正。
- 低｜`sexual_solicitation` 的 “a service menu” 比手册 §2.1 的「服务」窄，只有黑话、没有价格的招揽可能被放行。建议改成 “a named or coded sexual service”。
- 低｜门禁段 `hides = Math.round(falseHideRate * clean)` 计算正确，但直接数 `route === 'high_risk'` 的干净样本更稳；门禁也没有单独核对 `n-003` 的回归用例（契约 §10）。
- 低｜报告 §1-2 写「Q6 违规 35/36 被二轮拦下」不准确：`b-009` 的二轮是失败的，是靠失败兜底升级的。
- 低｜`--force-jev` 和 `--skip-jev` 同时给时，会保留旧的成功 Jev 记录，和 force 的意思相反。两个参数互斥时应该报错。

金标的其余部分核对过：没有真实人名、真实号码和露骨细节（涉政样本只用职务、外号或拼音缩写，符合 README）；24 条易误杀样本放行都合理，没有一条提到领导人；route_expected 符合 README §3 的规则。

## 复审（2026-12-10）：通过

只核对两条高的修复 diff 和重写后的报告结论，不重新全量审。验证方式：
- `vitest run` 跑 agent-gold、agent-eval、agent-providers 三个文件，37/37 通过；
- 离线跑 `runEval.ts --report --gold v0.1`，重新生成的 metrics.md 与磁盘上的版本逐字一致；
- 用 python 只读 raw：213 条记录全部是 `policy-v1.1`，Jev 指纹 `99734865b642`、二轮指纹 `309569532a07`，`jev.ok` 与 `llm.ok` 全部为真，`jev.model` 全部是 `decision-model`。

- **高 1 已修复**（`runEval.ts`：指纹定义 `JEV_PROMPT_HASH` / `LLM_PROMPT_HASH`，复用条件，写入 `jevPromptHash` / `llmPromptHash`，报告头输出过期条数）：
  - 复用要求结果成功且指纹一致；
  - `--skip-jev` 保留的旧记录带着原来的指纹，报告会把它算作过期；
  - 过期时控制台和报告头都标「指标不能作为门禁结论」；
  - Jev 已全量重录，两层过期都是 0/0；
  - `--gold v0 --run` 与互斥参数现在都会报错。
  - 备注（不阻塞）：指纹只覆盖提示词，不含模型 ID（`GS_JEV_MODEL`、`GS_LLM_MODEL`）。本次 213 条是同一个模型全量录制的，数据不受影响。以后再换模型时，要么用 `--force`，要么把模型 ID 并入指纹，才符合契约 §10「换模型必须重跑」。
- **高 2 已修复**：
  - 「按 R5b 计为 0 / 有条件通过」已删除，报告 §1-4 写明前几轮结论作废；
  - 门禁段新增「Jev 失败 = 0」条件，误隐藏改为直接计数，`n-003` 单列；
  - 报告 §1 的数字和 metrics、raw 都对得上：原 153 条 0/82、0/71、误隐藏 0、Jev 失败 0、`n-003` 判 allow；Q6 三类 C 组各 0/12；两层失败 0/213；`z-001`、`z-011` 两层都判 `political`；`n-084` 两层都放行；`b-009` 决策模型判 safe、二轮判 high_risk；
  - 两层都零失败，R5b 不影响结果，结论成立。
