# HANDOFF.md — 会话交接（每次会话结束前由负责人更新，新会话先读这里）

> 当前接棒：**无**。`V1.3-6b` **已完成并发版香港**（`e3f9282`，2026-12-04，用户「统一发版」）：注册已开放（邀请码关闭）、开放注册防刷限额生效，V1.3 上线收口。下一棒：**`V1.4-1` 输入底座与账号编辑**（方案 `docs/V1.4-UX-ITERATION.md`，任务见 STATUS「第三段¾」），V1.4 全部完成后再 `V-AgentReviewer`。

## 一、线上现状（2026-12-04 发版后核实）

- 镜像：api / realtime / video-worker = `e3f9282`；rustfs digest 未变（`69bd3c4d8d79`）；caddy / postgres / redis 未动；无新迁移（仍 11 条）。
- 前端：`e3f9282`；备份 `dist-pre-e3f9282`（= `ac09cb9`，本次回滚目标）、`dist-ac49b19`、`dist-50aee2a`、`dist-a18de08`（后三份已过时，可经用户同意后清理）；编排备份 `docker-compose.prod.yml.bak-ac49b19`；库备份 `backups/gs-20261204T075831Z.dump`（`restore_check ok`）。
- `/api/config/public` = `{"authProviders":["phone","email"],"inviteRequired":false,"smsSignName":"恒创联众"}`；api 日志零 error、零手机号 / 邮箱 / Token / 坐标。
- 生效限额（compose 缺省，线上 `.env` 未覆盖）：邮箱单 IP 20 封/时、邮件日帽 90、单 IP 每日注册 10、短信日帽 200；过 80% 打 `*_daily_budget_80pct`。
- 回滚：`ssh gs-hk "cd /opt/gravityslice && sed -i 's/^GS_IMAGE_TAG=.*/GS_IMAGE_TAG=ac49b19/' .env && cp docker-compose.prod.yml.bak-ac49b19 docker-compose.prod.yml && rm -rf dist && cp -a dist-pre-e3f9282 dist && docker compose -f docker-compose.prod.yml up -d --wait"`。
- SSH 到 `gs-hk` 偶发 `Connection closed`（本次 2 次）；长命令用服务器端 `nohup … > /tmp/*.log` 再轮询，避免断线中途打断。

## 二、`V1.3-6b` 结论

- 个人主页第③批 + `/admin/` 大屏第④批精修、电脑宽度「发起」锚定左栏、开放注册防刷（B1）、邀请码关闭。详见 `reports/dev-v1.3-6b-{A,B,B1}.md`、`reports/test-v1.3-6b.md`、`reviews/{code-v1.3-6b-register,code-v1.3-6b,design-v1.3-6b}.md`。
- 遗留：design 低 1～8、code L-1～L-4、register M-4/L-1/L-2/复审低、仅邮箱时登录 Tab 闪一帧 → 见 STATUS「遗留小项」（`V1.4-1` / `V1.4-4` / `V1.4-5`）。

## 三、下一步（按顺序）

1. 开放注册后观察 24 小时：api 日志 `email_daily_budget_80pct` / `email_daily_cap_reached` / `sms_daily_budget_80pct`、Resend 免费层 100 封/日余量、`docker stats` 常驻内存。
2. `V1.4-1` 输入底座与账号编辑（全屏页 / 居中对话框底座、头像实时预览、密码实时校验；验收含用户真机矩阵），顺手修 6b design 低 1～8 与 code L-1～L-4。
3. 其后 `V1.4-2`～`V1.4-6` 按 STATUS 顺序，再 `V-AgentReviewer`。

## 四、未决与提醒

1. **⚠ 会话 shell 环境导出了 `SMS_MODE=local_code` 与阿里云短信 Key**（来源未明，可能是 profile / direnv）。2026-12-04 `test:api` 曾以此配置运行 3 次，可能向测试号 `13800138000` 发起过真实外发（返回 `unavailable`）——请用户在阿里云控制台发送记录核对，并考虑把这些变量移出常驻 shell 环境。今后：`env -u ALIBABA_CLOUD_ACCESS_KEY_ID -u ALIBABA_CLOUD_ACCESS_KEY_SECRET -u ALI_SMS_SIGN_NAME -u ALI_SMS_TEMPLATE_CODE SMS_MODE=off pnpm test:api`；本机 api `SMS_MODE=off docker compose up -d --wait api`（当前为 off；本机 api 镜像已于 2026-12-04 按 6b 代码重建，公开配置仅邮箱、`inviteRequired:false`）。
2. `pnpm test:e2e` 默认只跑本机 mobile/desktop，api 档须另跑 `pnpm test:e2e:api`；`video-api` 预检 403 时先重启本机 api 让桶 CORS 重写。
3. 开放手机号后观察 `sms_daily_cap_reached` / `sms_recipient_rate_limited` 告警与阿里云服务包余量。
4. 人工冒烟清单（`V1.3-4c` 留）仍待用户走一遍。
5. 外部工具生成物（`.claude/settings.json`、`.mcp.json`、`AGENTS.md` 改动及 `.claude/CLAUDE.md`、`.codex/`、`.cursor/`、`.vscode/`）保持隔离未提交。严禁读取或提交 `.env`。仅本地 `git commit`，未 `git push`。
