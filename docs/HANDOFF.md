# HANDOFF.md — 会话交接（每次会话结束前由负责人更新，新会话先读这里）

> 当前接棒：**无**。`V1.3-4c` 已结项并整体发版香港 `50aee2a`，**线上 DeepSeek 已接通**（`llm-smoke prod` `ok:true`，406ms）。
> 下一棒 **`V1.3-5` 手机号短信登录**：后端（Antigravity `phone` 分支）已于 2026-12-03 合入 main，**剩前端适配 + E2E + code 审 + 发版**（契约 [docs/data/v1.3-5-sms-login.md](data/v1.3-5-sms-login.md) §7）。之后 `V1.3-6` UI 精修；Agent 单列 `V-AgentReviewer`。

## 一、`V1.3-4c` 已完成（Claude Code，2026-12-03）

- **里程碑重排（用户定）**：原 `V1.3-6` → 新 `V1.3-5`（UI 精修）；原 `V1.3-5` Agent → `V-AgentReviewer` 独立段（`DECISIONS` 2026-12-03 三条）。
- **`/admin/`**：默认首页「数据总览」（10 张指标卡、今天 / 近 7 天 / 近 30 天、自绘 SVG 折线 + 描边叠放柱、切片 / 分区 / 城市三分布、健康条，日活不足两点改文字）；其余 8 个模块懒加载，独占包含懒块 ≈31KB（`bundle-budget` 口径改为含动态 import + 首屏单列 <100KB）；漏斗「按分区」；举报详情与精选专题页「加精 / 取消加精」二次确认（后端举报详情帖子快照补 `category` / `featuredAt`）。
- **分享卡**：契约 §6 重绘（品牌区、同心轨道底纹、大头像 / 首字徽章、引力号胶囊、暖纸引言块、16:10 封面、票根缺口、二维码纠错 Q），非同源图一律 null，加载失败无图降级不抛错。
- **4b 遗留**：`code-v1.3-4b` 低 1~5、`design-v1.3-4b` 中/低 4 项收口（`postPath` 重复为守首包刻意保留）。
- **DeepSeek**：本机 `docker-compose.yml` 透传 `GS_LLM_*`、默认模型 `deepseek-flash`、`scripts/llm-smoke.{sh,mjs}`（容器内冒烟，不输出 Key），本机冒烟 `ok:true`（274ms）。
- **审查**：design 4 High、code 2 High（高德 Key 写死、服务器缺 `COMPOSE_PROFILES`）一轮关闭；中/低记入 STATUS 遗留小项。
- **门禁**：`test` 1,201；`test:api` 80；`test:e2e` 本机全量 607 过 + 环境抖动 8 例与断言更新 2 例复跑 58/58；`test:e2e:api` 17/17；`smoke` 62/62（[reports/test-v1.3-4c.md](../reports/test-v1.3-4c.md)）。
- **香港整体发版（`docs/DEPLOY.md` §8，用户同意）**：`a18de08` → `50aee2a`；发版前 `backup.sh` `restore_check ok` + RustFS 卷冷备 + `dist-a18de08` 保留，均已拉回 `~/Backups/gravityslice-hk/`；服务器 `.env` 追加 21 个非密钥变量（备份为 `.env.bak-a18de08`，`COMPOSE_PROFILES=local-s3`，RustFS 锁 digest）；停 api / worker → `[migrate] done (3 applied)` → `up --wait` 全部 healthy；冒烟：HTTPS / health / public config / 媒体 403 / 6 个页面 200 / 后台三接口 200 / 内部端口零暴露 / api 日志零错误零 PII。

## 二、`V1.3-5` 手机号短信登录开工须知（按顺序）

1. **已就绪**：`server/src/sms/index.ts`（`SMS_MODE=off|mock|local_code`，方案 B 已真机验证）、`account.service` 的 `phone` 分支、`tests/unit/sms.test.ts`、`tests/api/sms-login.api.test.ts`；合入后 `typecheck`/`lint` 0 错、`test` 1,209、`sms-login`+`account` API 12/12。`phone` 分支与 worktree `../GravitySlice-phone` 可在本棒结束后清理。
2. **前端适配**（契约 §7）：登录抽屉手机号入口去掉「后续版本开通」、处理 `unavailable`（发码失败可重试 / 改用邮箱）、`authProviders` 与 `GS_AUTH_EMAIL_ONLY` 灰度联动；本机用 `SMS_MODE=mock`（验证码写 api 日志）跑通。手机号只在发码请求里出现，界面与日志不回显完整号码。
3. **顺手**：`resetPassword` 补 IP 限频（`code-v1.3-4c` 对 4a M-1 余项建议，同属凭证链路）。
4. **验收**：高风险档——`code-reviewer` 必审（凭证、防枚举、短信轰炸频控、日志脱敏），界面改动大再加 `design-reviewer`；跑 `test:api` 全量 + `test:e2e:api` + 受影响 `test:e2e:local` + `smoke`。
5. **发版**：按 `docs/DEPLOY.md` §8；服务器 `.env` 由用户本人填 `SMS_MODE=local_code`、`ALIBABA_CLOUD_ACCESS_KEY_ID/SECRET`、`ALI_SMS_SIGN_NAME`、`ALI_SMS_TEMPLATE_CODE`，并把 `GS_AUTH_EMAIL_ONLY` 改为 `false` 才会开放手机号入口。

## 三、未决与提醒

1. **线上 DeepSeek**：已接通（用户填 Key → 负责人重建 api → `llm-smoke prod` `ok:true`）。
2. **人工冒烟待用户走一遍**（清单第 13 步需真人邮箱 / 邀请码）：注册登录、发带图帖子、分享卡导出扫码、广场四频道与分区、`/search` 热榜、`/admin/` 数据总览与加精、`other` 切片发信号、密码直登与忘记密码。
3. 观察 24 小时：`docker stats` 常驻 <1.1Gi；次日 04:00 cron 备份 `restore_check ok`。回滚见 `DEPLOY.md` §8 回滚段（只回镜像与 dist，schema 前向兼容）。
4. 本次曾有外部改动把 DeepSeek 真 Key 与高德 Key 写进受版本控制的 compose 默认值，已还原未提交；Key 只放 `.env`。用户选择不轮换 DeepSeek Key。
5. 工作区外部工具生成物（`.claude/settings.json`、`.mcp.json`、`AGENTS.md` 的既有改动及 `.claude/CLAUDE.md`、`.codex/`、`.cursor/`、`.vscode/`）保持隔离未提交；`.codegraph/` 已加入 `.gitignore`。严禁读取或提交 `.env`。仅本地 `git commit`，未 `git push`。
