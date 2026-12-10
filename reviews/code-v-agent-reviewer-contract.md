# 代码审查：V-AgentReviewer 契约草案 v1（Stage 0 ③）

- 被审：`docs/data/v-agent-reviewer.md`（草案 v1，380 行）；对照 `ablation.ts`、`jevQuestions.ts`、`secondPass.ts`、`moderation/index.ts`、`policy-v1.md §1`、评测报告 §1–§3
- 回放核对：用 `reports/agent-eval-v0-raw.jsonl` 按契约 R1–R11 重算（L0 为空、无 force），在现行阈值和 `thr-v0.1` 两套参数下，漏判都是 0/82、误杀都是 1/71，放行结果与 `combine(...,'C')` 逐条一致。所以评测数字成立，下面的问题出在逻辑和运行时。
- **结论：需修改**（7 条高严重度问题，冻结前要改）

## 高（阻塞）
1. **§3.2 R1→R10、§6「失败语义」：Jev 失败后仍可能放行。** R1 规定 Jev 失败（429、超时、无 Key）就送 L2；如果 L2 判 `allow`，R10 会直接放行。这违反手册 §1 硬规则 4「超时、报错、协议错误不放行」。Jev 没配 Key 时，整条链路会悄悄退化成 L2 单模型。**改法**：二选一并写进 §3.2 和 §11。(a) 新增一条规则：`j = failed` 且 `l2 = allow` 时结果为 `escalate`，`failed = true`，普通优先级（v0 数据里 Jev 失败 0 次，门禁数字不受影响）；(b) 请用户修订硬规则 4，明确「Jev 失败时由 L2 单独裁决」，并写入 DECISIONS。
2. **§5.1：云审标签过滤用的是「生效白名单」，遇到未知标签会放行（fail-open）。** 按现行代码，腾讯云返回 Block/Review 但没带 Label 时，标签记为 `['block']` / `['review']`；阿里云的兜底标签是 `high_risk` / `medium_risk`；另外还有故障兜底标签 `provider_unavailable` 和本地的 `sensitive_word`。这些都不在白名单里，按「及其它 → 忽略」会被当成 `pass`。**改法**：改成「忽略黑名单」。只有当全部标签都落在明确列出的忽略集合里（`Ad`/`Abuse`/`Custom`，`ad`/`profanity`/`cyberbullying`/`spam`）时，才降级为 `pass`。空标签、兜底标签、未知标签和 `provider_unavailable` 一律保持原处置。
3. **§7.3 没有规定「运行本身失败」怎么处置。** 合并规则只覆盖 Provider 失败。下面几种情况都没有结论：节点抛异常、超过 `maxSteps`、租约反复过期的毒消息、因 `graph_version` 被拒。同时 `runId` 是主键，失败后没法用同一个 id 重跑，5 分钟兜底扫描对「未审」的定义也不清楚。结果是内容一直可见、没有人看到，而此时云审只管 Q6。**改法**：给 `agent_runs` 加 `attempts` 列；同一个 runId 允许在原记录上续跑；超过 K 次（建议 3 次）后进死信，并强制生成**高优** `escalate` 提案（`failed = true`）。兜底扫描把「没有 `done`/`waiting_human` 运行的公开内容」定义为未审。
4. **§5.1：「只认 Q6」的切换只看环境变量，不看 Agent 是否健康。** 在 `propose`/`enforce` 下，只要 worker 宕机、Stream 积压或 XADD 失败，Ad、Abuse 和七类违规内容就既不被云审拦，也没有提案卡，形成空档。**改法**：发布链路按 Agent 心跳决定口径。心跳超过 2 分钟没更新，或最老的未审公开内容超过 10 分钟，就自动回到全标签口径，并向后台告警。把这条写进 §5.1，并在 §4.3 补一个健康判定的参数。
5. **§3.4 / §9.2：Agent 隐藏和云审复审会互相解除对方的隐藏。** 现行 `moderation decide approve`（`moderation/index.ts:488-517`）只检查 `moderation_tasks`，不知道 Agent 有一张待审的高危提案，审核员放行云审任务时会把 Agent 隐藏的内容重新放出来。反过来，契约没有规定 Agent 提案被驳回时怎么取消隐藏，如果直接写 `auto_hidden = false`，会把云审 Q6 复审中的内容放出来。**改法**：契约规定一个统一的取消隐藏条件：同目标下既没有 `pending`/`rejected` 的 `moderation_tasks`，也没有 `pending` 的高危 `agent_proposals`，并且举报数少于 3。两边的执行路径都复用这个条件。
6. **§7.1 和 §8.3 对事务的规定互相矛盾。** §7.1 要求 `execute` 与 checkpoint 在同一个事务里；§8.3 却规定 `agent_*` 用 `gs_agent_rw` 写，隐藏和 `execute` 走主服务连接池。两个连接没法放进同一个事务。崩溃后会重复执行，造成重复发作者通知、重复写 `admin_audit_logs`、熔断计数翻倍。**改法**：有副作用的节点（hide、execute、proposal）连同它的 checkpoint 统一走主连接池、放在同一个事务里，`gs_agent_rw` 只给没有副作用的节点用。也可以不放进同一事务，改为每个副作用都带唯一键，做成幂等表（见中 3）。
7. **§2 sanitize 与红线第 2 条：脱敏清单里没有坐标。** 占位符只有电话、证件、车牌和邮箱。用户在正文里写的经纬度，或带 `location=`/`lnglat` 参数的地图分享链接，会原样进入提示词、`agent_steps` 和 `state_json`。**改法**：增加 `[坐标]` 占位符，覆盖小数经纬度对和主流地图链接里的坐标参数。在 §10 补对应的 sanitize 单测。

## 中（遗留小项）
1. §3.2「与 `combine(..., 'C')` 等价」的说法不准确，契约和评测在这几处不同：契约去掉了云审对 B 放行的门槛；R7 扩大到 `j = high_risk` 且 L0 没有命中的情况；`inj` 新增 L0 和 L2 两个来源；force 名单与 L0 会新增 L2 调用；Jev 改读规范化后的文本；阈值也改了。建议改为「v0 回放数字一致」，并逐条列出差异。CI 门禁回放要带上 L0 和 force 的输入。
2. R8「L0 同类别命中」需要一张 `RuleHit.category → PolicyLabel` 映射表。force 专用的正则（联系方式、外链）不能算交叉印证，否则 Q4 的个人留号加上 L2 一家判高危，就会触发隐藏。
3. 熔断：判定和写入 hide 事件需要放在同一个事务里，并加 `pg_advisory_xact_lock`，否则 L2 两个并发会让隐藏次数超过 N；`runId:hide` 没有落表，需要在 `agent_breaker_events` 上建 `(run_id) WHERE kind='hide'` 唯一索引，`agent_proposals` 上建 `(run_id, kind)` 唯一索引；还要写清触发条件用 ≥ 还是 >、熔断状态存在哪里，以及窗口内发布量的数据来源。
4. 信号表没有 `auto_hidden` 列，需要写明信号命中 `high_risk` 时怎么处置。`contentVersion` 需要映射到 `posts.edit_count`。现行的帖子编辑路径（`plaza.service.ts:1009-1027`）只调用了 `containsSensitive`，需要规定编辑后也要 XADD。
5. `agent_proposals` 的 `approve` 表示「同意 Agent：违规」，而 `moderation_tasks` 的 `approve` 表示「放行」，同一个后台里两个 approve 意思相反。建议改名为 `confirm`/`dismiss`，并写清每种目标的 `execute` 动作。
6. `copilot/moderation/:id` 需要场景白名单：只允许 post、comment、signal，`dm_message`、`chat_image`、`user_profile` 返回 403。`get_report_target` 走主连接池，私域隔离只靠应用代码，建议改成经视图读取。
7. §5 标题写「用户定」，§11 第 3 项又写「待确认」；评测报告 §1 写的是「修正了只认 Q6」。需要统一写法：§5.1 讲的是发布闸门的过滤，等用户确认。
8. R3 的抽检要可复现：用 `hash(runId) < sampleRate` 判定，否则回放结果对不上。
9. `v_agent_public_posts` 和 `v_agent_public_comments` 里没有作者引用，force 名单查不到作者合规信息。作者哈希应该用带服务端密钥的 HMAC。

## 低
1. 阈值「只在 `policy.ts` 写一份」，又说「改 `jevQuestions.ts` 的 `THRESHOLDS`」，两处说法要统一。
2. L2 超时 30 s，但现有 `GS_LLM_TIMEOUT_MS` 默认 6 s 且共用，应单独设一个变量；L2 与帖子转信号共用 Key 的限额。
3. §3.4 自动隐藏的条件漏写了 `mode = enforce`。§2 示意图把「仅 Q6」画成了无条件生效。
4. 运行中途作者删除内容或信号过期时，需要写明如何提前结束。L2 宕机期间，5% 抽检样本都会变成提案，要估算人工量。

## 复审（草案 v1.1，2026-12-10）

只核对上一轮 7 条高严重度问题的修复，并检查这次修订有没有引入新的高严重度问题。**结论：需修改**，只剩高 5 的 1 处缺口，补齐后可以冻结。

| 高 | 结论 | 说明 |
| --- | --- | --- |
| 1 | 已修 | §3.2 新增 R5b，§6 失败语义同步修改，§4.3 启动校验在缺 Key 时降为 shadow，并且 shadow 下不进入接管状态。Provider 失败已经没有路径走到 `allow` |
| 2 | 已修 | §5.1 改为忽略黑名单，并逐项写明空标签、兜底标签、`provider_unavailable`、`sensitive_word` 和未知标签都不会被忽略；§10 补了对应单测 |
| 3 | 已修 | §7.4 写明 `attempts` 计数、同一 runId 续跑、≥ 3 次进死信并出高优卡，兜底扫描的「未审」也有了定义；§8.1 增加 `attempts` 列 |
| 4 | 已修 | `agentCovering()` 同时判断模式、心跳和 lag，任一不满足就回到全标签并告警；§4.3 补了参数，§7.3 补了每 30 s 心跳 |
| 5 | **未修全（高）** | `canUnhide` 第 2 条只拦 `pending` 的高优提案，没有拦 `confirmed` 的提案。现行 SQL 用 `rejected` 拦下已确认违规的机审任务，这里应该和它对称。场景：Agent 隐藏帖子，人工 `confirm` 下架，下架同样只是写 `auto_hidden = true`；之后另一位审核员放行同一帖子的云审任务，`canUnhide` 判定通过，确认违规的内容会重新上线。**改法**：第 2 条改为「同目标没有 `status IN ('pending', 'confirmed')` 的 `content_moderation` 提案」，`pending` 不限优先级。§10 的 `canUnhide` 单测加上这个场景 |
| 6 | 已修 | §8.4 规定所有写入走主连接池，有副作用的节点与 checkpoint 同事务提交，`hide` 在事务内先拿熔断锁；§8.3 去掉了写角色；配合 §8.2 的两个唯一索引兜底 |
| 7 | 已修 | §2 sanitize 增加 `[坐标]`，覆盖小数经纬度对和地图链接参数，并排在号码替换之前；§10 补了单测，要求替换后不残留原值 |

**新增高项**：无（高 5 的缺口算作未修全，不另计）。

**遗留小项**（中 / 低，不阻塞）
- 中｜§7.1 提前结束：帖子已被隐藏、正在等人工时，作者编辑会让旧运行以 `skipped` 结束。旧提案一直 `pending`，会挡住 `canUnhide`；新版本如果判 `allow`，又不会取消隐藏，帖子就一直隐藏着。建议：`hide` 之后的节点不再提前结束，或者在结束时把旧提案置为 `superseded` 并调用 `canUnhide`。
- 中｜§5.1 / §7.4：已经在接管期间按「只认 Q6」口径发出去的内容，如果之后 Agent 长时间宕机，会一直没人审。建议：不接管的状态超过一定时长后，兜底扫描把这些未审内容转进 `moderation_tasks`。
- 中｜§5.1「XADD 失败时，这一条按全标签口径处理」：云审闸门在事务提交前就跑完了，XADD 在提交之后才执行，事后没法再拒发。建议改写为「XADD 失败由兜底扫描补投」。
- 低｜§3.2 R1 的「缺答案」：现行 `routeFromAnswers` 对缺答案返回的是 `escalate`（`answers_incomplete`），不是 `failed`，所以 R5b 不会生效。实现时要把 `answers_incomplete` 映射为 `failed`，并补一个单测。
- 低｜§5.1 本地 `ad_contact` / `external_promo` 不在忽略集合里，按「未知不忽略」规则仍会隐藏内容，和正文的说法冲突。建议把这两个标签列进本地忽略集合。
- 低｜§7.4 死信要「强制出卡」，但 shadow 模式不出提案，需写明 shadow 下只告警；§7.3 Redis 不可用、读不到心跳时，应判为不接管。
- 低｜§8.3 说所有工具都走 `gs_agent_ro`，§9.1 却说前四个工具包装的是现有 service，两处说法要统一。
