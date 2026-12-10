# HANDOFF.md — 会话交接（新会话先读这里）

当前接棒：待新开会话启动 `V-AgentReviewer` Stage 0 ③ 写契约（Claude Code 或 Antigravity 均可）

> 维护规则（2026-12-10 起）：本文只保留「下一棒 + 现状 + 提醒」，控制在约 60 行。每次收尾**改写**对应小节，不再在顶部追加长段落。已完成事项的细节写进 `STATUS.md` / `DECISIONS.md` / `reports/`。旧记录见 [archive/HANDOFF-history-2026-12-10.md](archive/HANDOFF-history-2026-12-10.md)。

## 一、下一棒：Stage 0 ③ 写契约 `docs/data/v-agent-reviewer.md`

Stage 0.5-2 已完成（2026-12-10）：
- 金标 153 条，已冻结为 `server/src/agent/eval/gold/gold-v0.jsonl`；
- 四组消融已跑完，A 组接了真的腾讯云 TMS。

结论见 [reports/agent-eval-v0.md](../reports/agent-eval-v0.md) §1：C（Jev + DeepSeek）零漏判、误杀 1/71。

契约要写清：
1. **级联采用 C 形态**：
   - L0 规范化加规则（Stage 1 第一项）；
   - L1 Jev 分诊；
   - L2 DeepSeek 只处理升级样本；
   - L3 人工。
2. **合并规则**：
   - 任一信号升级；
   - Jev 高危且二轮放行时转人工；
   - 注入一律 escalate；
   - 429、超时、协议错误一律「失败不放行」。
3. **与云审的分工（12-10 用户定）**：
   - Agent 专注文本，审核图**不读取云审结果**；
   - 图片和视频封面交给云审（暴力、涉政、涉黄），作为独立闸门与 Agent 并行，被拦内容直接进人工队列；
   - 写契约前先问用户：文本里的涉政、暴恐（Q6）是继续由现有的云审文本通道兜底，还是并入 Agent。
4. **阈值初值**：`T_low` 0.2、`T_high` 0.85、`humanSignal` 0.7（报告 §3），在金标 v1 上复核。
5. **运行记录**：每次运行记录 `policyVersion`、模型名与 token；回归统一用冻结金标。

- 运行评测：`pnpm --filter @gravityslice/server exec tsx --env-file=../.env src/agent/eval/runEval.ts --probe | --run [--cloud] | --report`。
  - `--probe` 只打印布尔值，不打印 Key；
  - 用云审时，命令前加 `GS_MODERATION_REGION=ap-guangzhou`。
- 只读：本节；报告 §1–§3；[agent/policy-v1.md](agent/policy-v1.md) §1、§3；[agent/v-agent-reviewer-rethink.md](agent/v-agent-reviewer-rethink.md) §2.3；`server/src/agent/{policy,jevQuestions}.ts`。

之后：Stage 1 编码。完整进度表见 `STATUS.md`「第三段半」。

**未决（待用户）**：
- 生产 `moderateText` 遇到云审 `Ad` 会直接拒发，与 Q4（个人留号放行）冲突。要不要在生产侧放宽？
- 线上是否启用了云审、地区是不是 `ap-hongkong`，需要核对。如果是同一个账号，线上会因为地区未开通而全部降级为 `review`。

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
| 待拍板 | P5–P8（见复盘 §5）；P8 含 Jev 正式 key 的渠道与单价 |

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
