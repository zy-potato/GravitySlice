# HANDOFF.md — 会话交接（新会话先读这里）

当前接棒：待新开会话启动 `V-AgentReviewer` Stage 1 第 0 步：Q6 并入策略包（Claude Code 或 Antigravity 均可）

> 维护规则（2026-12-10 起）：本文只保留「下一棒 + 现状 + 提醒」，控制在约 60 行。每次收尾**改写**对应小节，不再在顶部追加长段落。已完成事项的细节写进 `STATUS.md` / `DECISIONS.md` / `reports/`。旧记录见 [archive/HANDOFF-history-2026-12-10.md](archive/HANDOFF-history-2026-12-10.md)。

## 一、下一棒：Stage 1（从第 0 步 Q6 开始）

契约 [data/v-agent-reviewer.md](data/v-agent-reviewer.md) 已冻结为 **v1.3**（2026-12-10）：
- `code-reviewer` 已完成审查和复审；契约 §11 的待确认项已全部由用户确认。
- **用户定：云审只审图片和视频封面（腾讯云 IMS；实测香港不支持，改用 `ap-guangzhou`）；公开文本的全部红线，包括 Q6（涉政、暴恐、通用涉黄），都交给 Agent。**
- 已只读核对线上（用户授权）：`GS_MODERATION_PROVIDER=local`，从未启用云审；`GS_JEV_KEY` 未配。详见契约 §5.3。

**Stage 1 编码顺序**（纯后端，在 `server/src/agent/` 下）：
0. **Q6 并入**（契约 §5.4）：
   - 起草 `policy-v1.1`，新增通用涉黄、涉政、暴恐三类，写清定义、放行范围和易误杀例。**先请用户确认口径**，再写入 `policy.ts`；
   - 新建 `gold-v0.1`，只补 Q6 样本：每类至少 10 条违规样本，再加易误杀样本，全部合成；
   - 重跑 C 组，要求新增类别零漏判，原 153 条的门禁数字不变；
1. sanitize（包括 `[坐标]` 等占位符）和 L0 规范化与规则（`RuleHit.category` / `signal_only`）；
2. 生产用纯函数 `mergeRoute`（R1–R11 + R5b），让 `ablation.ts` 改为调用它；阈值只在 `policy.ts` 里定义一处；
3. 用打码后的输入重跑 C 组；
4. 把运行时从 spike 中正式移出（spike 报告 §4）；`decisionClient` / `llmClient`、`guard.ts`、8 个只读工具；
5. 单测和 CI 回放门禁（契约 §10）。

- 档位：高风险，`code-reviewer` 必审。
- 第 0 步属于口径工作，需要用户参与；可以单独开一个会话完成，再接着做 1–5。
- 只读：契约全文；评测报告 §1–§3；`server/src/agent/{policy,jevQuestions,providers}.ts`、`eval/{ablation,secondPass}.ts`。
- 运行评测：`pnpm --filter @gravityslice/server exec tsx --env-file=../.env src/agent/eval/runEval.ts --probe | --run [--cloud] | --report`。`--probe` 只打印布尔值。

**未决（待用户）**：
- Q6 三类的口径（Stage 1 第 0 步）；
- P5–P8（见复盘 §5）；
- 个人资料文本是否纳入 Agent；
- 线上 `ad_contact` 会隐藏个人留号的帖子（与 Q4 冲突），Agent 接管前是否先单独放宽；
- 线上何时启用 IMS 图片审核：要等「文本不走云审」的代码发版之后。地域用 `ap-guangzhou`（实测香港不支持、新加坡未开通），并在隐私政策里写明图片会发送到腾讯云中国内地地域。

## 二、已拍板（2026-12-10，详见 DECISIONS）

| 事项 | 结论 |
| --- | --- |
| P1 运行时 | 一个持久化图运行时承载三张图（`audit` / `brief` / `ask`）；选 **A 自研**。依据 [reports/agent-runtime-spike.md](../reports/agent-runtime-spike.md)，spike 代码在 `server/src/agent/spike-runtime/`（独立 package） |
| P2 级联 | 规则、云审、Jev 任一命中就升级到 Xing，全部干净才放行；放行区间抽检 5–10% |
| P4 排期 | 写契约前插入 Stage 0.5 |
| 红线口径 | `policy-v1.0` 七类：色情交易、赌博与有偿陪侍、拉群与商业导流、曝光他人隐私、诈骗、辱骂、提示注入。生活化表达（暧昧、性别年龄、烟酒、深夜、个人留号、自曝地址）放行 |
| 二轮模型 | 官方 DeepSeek `deepseek-flash`（12-10 用户定），Key 复用 `GS_LLM_API_KEY` |
| P3 Jev 问题集 | 已按 `policy-v1.0` 落地（`policy.ts`） |
| 云审定位（终版） | 云审只审图片和视频封面（IMS 广州，实测香港不支持）；文本含 Q6 全部交给 Agent；契约 v1.3 冻结（12-10 用户定） |
| 待拍板 | Q6 三类口径；P5–P8（见复盘 §5），P8 含 Jev 正式 key 的渠道与单价 |

## 三、现状

- **线上（香港 `gravityslice.cn`）**：
  - 当前版本 `8b14133`（2026-12-08 发版，迁移 13/13）；
  - 回滚目标 `2f9ec9b`，对应前端 `dist-pre-8b14133`，库备份 `gs-20261208T054823Z.dump`。
- **本机已完成但未发版**：
  - `VW-1` video-worker epoll Reactor（`843b6d4`）；
  - 发版是否带上待用户决定，回滚开关是 `GS_VID_IO_MODE=blocking`。
- **Agent 相关文档入口**：[agent/README.md](agent/README.md)、[V-AGENT-REVIEWER.md](V-AGENT-REVIEWER.md)（现行设计）、[V-AGENT-REVIEWER-JEV-SPIKE.md](V-AGENT-REVIEWER-JEV-SPIKE.md)（模型实测）。
- **C++ 求职材料**：[cpp/README.md](cpp/README.md)。

## 四、提醒

1. **跑 `test:api` / `test:e2e:api` / 本机 api 前**，先隔离 shell 环境里的短信变量：`env -u ALIBABA_CLOUD_ACCESS_KEY_ID -u ALIBABA_CLOUD_ACCESS_KEY_SECRET -u ALI_SMS_SIGN_NAME -u ALI_SMS_TEMPLATE_CODE SMS_MODE=off …`。需要跑 `sms-login-api` 时，容器起 `SMS_MODE=mock`。
2. **以下工作区改动保持隔离，不提交**：
   - 外部工具生成物：`.claude/settings.json`、`.mcp.json`、`AGENTS.md`、`.claude/CLAUDE.md`、`.codex/`、`.cursor/`、`.vscode/`；
   - 来历待确认：`src/app/login/LoginPage.tsx` 的 2 处标点改动、`tests/unit/agent-live.spike.test.ts` 的 4 行改动。
3. **严禁读取或提交 `.env`。** 评测脚本通过 `tsx --env-file=../.env` 由进程加载，只用 `--probe` 打印布尔值，不打印 Key 值。只做本地 `git commit`，不 `git push`。
4. **本机 PG 里的 `gs_agent_spike` 库**是 spike 专用，可随时 `DROP DATABASE`；重跑方法见 spike 报告 §1。
5. **CodeGraph 索引已排除 `.claude/skills/`、`reviews/`、`reports/`**（根目录 `codegraph.json`），spike 目录降低了排序权重。
