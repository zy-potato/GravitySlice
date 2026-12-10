# HANDOFF.md — 会话交接（新会话先读这里）

当前接棒：待用户确认契约 §11 四项 → 冻结 → 新开会话启动 `V-AgentReviewer` Stage 1 编码（Claude Code 或 Antigravity 均可）

> 维护规则（2026-12-10 起）：本文只保留「下一棒 + 现状 + 提醒」，控制在约 60 行。每次收尾**改写**对应小节，不再在顶部追加长段落。已完成事项的细节写进 `STATUS.md` / `DECISIONS.md` / `reports/`。旧记录见 [archive/HANDOFF-history-2026-12-10.md](archive/HANDOFF-history-2026-12-10.md)。

## 一、下一棒：契约冻结 → Stage 1 编码

Stage 0 ③ 已完成草案 v1.2（2026-12-10）：[data/v-agent-reviewer.md](data/v-agent-reviewer.md)。
- `code-reviewer` 一审提出高 7 条，经复审全部修复（详见 [reviews/code-v-agent-reviewer-contract.md](../reviews/code-v-agent-reviewer-contract.md) 末尾）；剩余 4 条小项记入 STATUS「契约遗留小项」。
- Q6（文本涉政、暴恐、通用涉黄）已由用户定：交给云审兜底，与 Agent 并行。

**冻结前要用户确认契约 §11 的四项**：
1. R8 交叉印证的新口径；
2. 运行记录中的正文留存 90 天，作者删除内容时立即清空；
3. Agent 健康接管时，云审文本只忽略 `Ad` 等标签；
4. 线上云审的 provider 和地区。用户核对，或授权只读查看。

确认后，把契约状态改为「已冻结」，并在 DECISIONS 追加一条记录。

**Stage 1 编码顺序**（纯后端，`server/src/agent/`）：
1. sanitize（含 `[坐标]` 等占位符），以及 L0 规范化与规则（`RuleHit.category` / `signal_only`）；
2. 生产用纯函数 `mergeRoute`（R1–R11 + R5b），让 `ablation.ts` 改为调用它；阈值的唯一定义移到 `policy.ts`；
3. 用打码后的输入重跑 C 组（`runEval.ts --run`），确认 `privacy_exposure` 与 `offsite_lure` 零漏判；
4. 运行时从 spike 毕业（spike 报告 §4）、`decisionClient` / `llmClient`、`guard.ts`、8 个只读工具；
5. 单测与 CI 回放门禁（契约 §10）。

- 档位：高风险，涉及隐私与 Provider 失败语义，`code-reviewer` 必审。
- 只读材料：契约全文；评测报告 §1–§3；`server/src/agent/{policy,jevQuestions,providers}.ts`、`eval/{ablation,secondPass}.ts`。
- 运行评测：`pnpm --filter @gravityslice/server exec tsx --env-file=../.env src/agent/eval/runEval.ts --probe | --run [--cloud] | --report`。
  - `--probe` 只打印布尔值；
  - 用云审时，命令前加 `GS_MODERATION_REGION=ap-guangzhou`。

**未决（待用户）**：
- 契约 §11 的四项（见上）；
- P5–P8（复盘 §5）。

## 二、已拍板（2026-12-10，详见 DECISIONS）

| 事项 | 结论 |
| --- | --- |
| P1 运行时 | 一个持久化图运行时承载三张图（`audit` / `brief` / `ask`）；选 **A 自研**。依据 [reports/agent-runtime-spike.md](../reports/agent-runtime-spike.md)，spike 代码在 `server/src/agent/spike-runtime/`（独立 package） |
| P2 级联 | 规则、云审、Jev 任一命中就升级到 Xing，全部干净才放行；放行区间抽检 5–10% |
| P4 排期 | 写契约前插入 Stage 0.5 |
| 红线口径 | `policy-v1.0` 七类：色情交易、赌博与有偿陪侍、拉群与商业导流、曝光他人隐私、诈骗、辱骂、提示注入。生活化表达（暧昧、性别年龄、烟酒、深夜、个人留号、自曝地址）放行 |
| 二轮模型 | 官方 DeepSeek `deepseek-flash`（12-10 用户定），Key 复用 `GS_LLM_API_KEY` |
| P3 Jev 问题集 | 已按 `policy-v1.0` 落地（`policy.ts`） |
| 云审定位 | Agent 专注文本、不读云审；图片交给云审（暴力、涉政、涉黄），独立并行（12-10） |
| Q6 文本 | 涉政、暴恐、通用涉黄由云审文本兜底，与 Agent 并行（12-10 用户定，契约 §5） |
| 待拍板 | 契约 §11 四项；P5–P8（见复盘 §5），P8 含 Jev 正式 key 的渠道与单价 |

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
