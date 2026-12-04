# HANDOFF.md — 会话交接（每次会话结束前由负责人更新，新会话先读这里）

> 当前接棒：**无**。`V1.3-6b` **本机验收已完成**（2026-12-04：T1 个人主页 / T2 后台大屏 / B1 开放注册防刷 / T3 测试全部完成；R1 防刷复审、R2 design、R3 发版终审均无高项；门禁全绿见 `reports/test-v1.3-6b.md`），**唯一剩余 T4：香港发版 + 关闭邀请码，须用户同意**。之后 **`V1.4` 移动端体验与账号入口重构**（方案 `docs/V1.4-UX-ITERATION.md`，任务见 STATUS「第三段¾」），再 `V-AgentReviewer`。

## 一、线上现状（2026-12-04 核实）

- 镜像：api / realtime / video-worker = `ac49b19`（含阿里云 SDK ESM 热修）；rustfs digest 未变；caddy / postgres / redis 未动。
- 前端：`ac09cb9`（V1.3-6a）；备份 `dist-ac49b19`（本次回滚目标）、`dist-50aee2a`、`dist-a18de08`（后两份已过时，可经用户同意后清理）。
- `/api/config/public` = `{"authProviders":["phone","email"],"inviteRequired":true,"smsSignName":"恒创联众"}`；api 12 小时内零 `SMS OTP dispatch failed`，日志零完整手机号 / 邮箱 / AccessKey。
- 前端回滚：`ssh gs-hk "cd /opt/gravityslice && rm -rf dist && cp -a dist-ac49b19 dist"`（无需动镜像）。

## 二、`V1.3-6a` 结论

- 全站抽屉键盘适配（`SheetRoot` + `useKeyboardInset`）、第①②批精修、后台小项、发版脚本守卫（脏树、`--no-times`、仅 web 构建打印 dist 同步）。详见 `reports/dev-v1.3-6a-{A,B}.md`、`reports/test-v1.3-6a.md`、`reviews/{design,code}-v1.3-6a.md`。
- 遗留（→ 6b）：design L-1/L-4/L-5、code L-1~L-4，见 STATUS「遗留小项」。

## 三、下一步（按顺序）

1. **T4 香港发版（须用户同意）**：本轮有 `server/` 改动（B1 防刷），需按 `DEPLOY.md` §8 重建 api 镜像 + 前端；无新迁移。发版前**请用户本人核对服务器 `.env`**（负责人不读 `.env`）：若显式写了 `GS_INVITE_REQUIRED=true` 或 `GS_SMS_DAILY_CAP=500` 须删掉或改值，否则会覆盖 compose 新缺省；新增键 `GS_EMAIL_IP_HOURLY_LIMIT` / `GS_EMAIL_DAILY_CAP` / `GS_REGISTER_IP_DAILY_LIMIT` 生产 compose 已带缺省值。验收：`/api/config/public` 返回 `inviteRequired:false`、冒烟、api 日志零 PII。发版后更新 STATUS T4 与本文件。
2. 开放注册后观察 api 日志 `email_daily_budget_80pct` / `email_daily_cap_reached` / `sms_daily_budget_80pct` 告警、Resend 免费层 100 封/日余量。
3. `V1.4-1`～`V1.4-6` 按 STATUS 顺序；6b 遗留低项（design 低 1～8、code L-1～L-4）在 `V1.4-1` 顺手修。

## 四、未决与提醒

1. **⚠ 会话 shell 环境导出了 `SMS_MODE=local_code` 与阿里云短信 Key**（来源未明，可能是 profile / direnv）。2026-12-04 `test:api` 曾以此配置运行 3 次，可能向测试号 `13800138000` 发起过真实外发（返回 `unavailable`）——请用户在阿里云控制台发送记录核对，并考虑把这些变量移出常驻 shell 环境。今后：`env -u ALIBABA_CLOUD_ACCESS_KEY_ID -u ALIBABA_CLOUD_ACCESS_KEY_SECRET -u ALI_SMS_SIGN_NAME -u ALI_SMS_TEMPLATE_CODE SMS_MODE=off pnpm test:api`；本机 api `SMS_MODE=off docker compose up -d --wait api`（当前为 off；本机 api 镜像已于 2026-12-04 按 6b 代码重建，公开配置仅邮箱、`inviteRequired:false`）。
2. `pnpm test:e2e` 默认只跑本机 mobile/desktop，api 档须另跑 `pnpm test:e2e:api`；`video-api` 预检 403 时先重启本机 api 让桶 CORS 重写。
3. 开放手机号后观察 `sms_daily_cap_reached` / `sms_recipient_rate_limited` 告警与阿里云服务包余量。
4. 人工冒烟清单（`V1.3-4c` 留）仍待用户走一遍。
5. 外部工具生成物（`.claude/settings.json`、`.mcp.json`、`AGENTS.md` 改动及 `.claude/CLAUDE.md`、`.codex/`、`.cursor/`、`.vscode/`）保持隔离未提交。严禁读取或提交 `.env`。仅本地 `git commit`，未 `git push`。
