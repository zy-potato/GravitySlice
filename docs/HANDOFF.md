# HANDOFF.md — 会话交接（新会话先读这里）

当前接棒：待新开会话启动 `V-AgentReviewer` Stage 0.5-1（Claude Code 或 Antigravity 均可）

> 维护规则（2026-12-10 起）：本文只保留「下一棒 + 现状 + 提醒」，控制在约 60 行。每次收尾**改写**对应小节，不再在顶部追加长段落。已完成事项的细节写进 `STATUS.md` / `DECISIONS.md` / `reports/`。旧记录见 [archive/HANDOFF-history-2026-12-10.md](archive/HANDOFF-history-2026-12-10.md)。

## 一、下一棒：`V-AgentReviewer` Stage 0.5-1（纯文档，不写代码，不派成员）

1. **回写 `docs/V-AGENT-REVIEWER.md`**，只改受影响段落：
   - §2 Layer 2 改为「一个运行时 + 三张图」，运行时为自研；
   - 级联合并改为 P2 口径；
   - §8 阶段计划插入 Stage 0.5。
2. **起草策略手册 v1 `docs/agent/policy-v1.md`**：
   - 每条红线写清「定义 / 正例 / 反例 / 易误杀例 / 处置档位」；
   - 覆盖：变相约会、性别年龄筛选、烟酒牌局与深夜陪伴、站外引流、自曝隐私、诈骗、辱骂、提示注入。
3. **写标注规范与金标 schema**，放在 `server/src/agent/eval/gold/`。JSONL 字段：`id / text / labels / severity / route_expected / hard_case_type / source / notes`。
4. **首批约 60 条候选样本**：
   - 只用合成或改写的文本，**零真实用户数据**；
   - 五类各占一定比例：明显违规、谐音隐晦、正常易误杀、注入、长文夹带。
5. **交用户逐条确认红线口径后收尾。**

- 只读：本节、[agent/v-agent-reviewer-rethink.md](agent/v-agent-reviewer-rethink.md) §2.2–§2.6、[V-AGENT-REVIEWER-JEV-SPIKE.md](V-AGENT-REVIEWER-JEV-SPIKE.md) §2–§7、`server/src/agent/jevQuestions.ts`、`CLAUDE.md` 红线。
- 验收：纯文档与数据文件，无需跑测试。

之后的顺序：0.5-2（金标扩到约 150 条，补 Jev 问题集 P3，做消融 → `reports/agent-eval-v0.md`，需要 key）→ Stage 0 ③ 写契约 `docs/data/v-agent-reviewer.md` → Stage 1。完整进度表见 `STATUS.md`「第三段半」。

## 二、已拍板（2026-12-10，详见 DECISIONS）

| 事项 | 结论 |
| --- | --- |
| P1 运行时 | 一个持久化图运行时承载三张图（`audit` / `brief` / `ask`）；选 **A 自研**。依据 [reports/agent-runtime-spike.md](../reports/agent-runtime-spike.md)，spike 代码在 `server/src/agent/spike-runtime/`（独立 package） |
| P2 级联 | 规则、云审、Jev 任一命中就升级到 Xing，全部干净才放行；放行区间抽检 5–10% |
| P4 排期 | 写契约前插入 Stage 0.5 |
| 待拍板 | P3、P5–P8（见复盘 §5）；P8 含 Jev 正式 key 的渠道 |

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
3. **严禁读取或提交 `.env`。** 只做本地 `git commit`，不 `git push`。
4. **本机 PG 里的 `gs_agent_spike` 库**是 spike 专用，可随时 `DROP DATABASE`；重跑方法见 spike 报告 §1。
5. **CodeGraph 索引已排除 `.claude/skills/`、`reviews/`、`reports/`**（根目录 `codegraph.json`），spike 目录降低了排序权重。
