# HANDOFF.md — 会话交接（每次会话结束前由负责人更新，新会话先读这里）

> 当前接棒：**无**。`V1.3-6a` **已完成并发版香港**（前端 `ac09cb9`，2026-12-04）；`V1.3-5` 手机号登录**线上已开放**（热修 `ac49b19` 已在线上）。下一棒：**`V1.3-6b` 个人主页与 `/admin/` 精修、V1.3 上线收口**（已缩范围）；随后 **`V1.4` 移动端体验与账号入口重构**（2026-12-04 用户真机反馈立项，方案 `docs/V1.4-UX-ITERATION.md`，任务见 STATUS「第三段¾」）。

## 一、线上现状（2026-12-04 核实）

- 镜像：api / realtime / video-worker = `ac49b19`（含阿里云 SDK ESM 热修）；rustfs digest 未变；caddy / postgres / redis 未动。
- 前端：`ac09cb9`（V1.3-6a）；备份 `dist-ac49b19`（本次回滚目标）、`dist-50aee2a`、`dist-a18de08`（后两份已过时，可经用户同意后清理）。
- `/api/config/public` = `{"authProviders":["phone","email"],"inviteRequired":true,"smsSignName":"恒创联众"}`；api 12 小时内零 `SMS OTP dispatch failed`，日志零完整手机号 / 邮箱 / AccessKey。
- 前端回滚：`ssh gs-hk "cd /opt/gravityslice && rm -rf dist && cp -a dist-ac49b19 dist"`（无需动镜像）。

## 二、`V1.3-6a` 结论

- 全站抽屉键盘适配（`SheetRoot` + `useKeyboardInset`）、第①②批精修、后台小项、发版脚本守卫（脏树、`--no-times`、仅 web 构建打印 dist 同步）。详见 `reports/dev-v1.3-6a-{A,B}.md`、`reports/test-v1.3-6a.md`、`reviews/{design,code}-v1.3-6a.md`。
- 遗留（→ 6b）：design L-1/L-4/L-5、code L-1~L-4，见 STATUS「遗留小项」。

## 三、下一步（按顺序）

1. 用户真机反馈（2026-12-04）：手机号短信可用；编辑输入「依旧很难受」→ 根因与方案已写入 `docs/V1.4-UX-ITERATION.md`（输入三分法），由 `V1.4-1` / `V1.4-2` 根治，不再在抽屉上修补。
2. `V1.3-6b`：个人主页 + `/admin/` 大屏 + 遗留低项 + **取消注册邀请码**（用户 2026-12-04 定：`GS_INVITE_REQUIRED` 默认改 `false`，开放前 code-reviewer 核对防刷限额）+ V1.3 收口（登录 / 改密已移入 V1.4）。
3. `V1.4-1`～`V1.4-6` 按 STATUS 顺序；`V1.4-5` 的 D1～D4 已定（见 `docs/V1.4-UX-ITERATION.md §6`）；V1.4 与 `V-AgentReviewer` 先后待用户定（推荐先 V1.4）。

## 四、未决与提醒

1. **⚠ 会话 shell 环境导出了 `SMS_MODE=local_code` 与阿里云短信 Key**（来源未明，可能是 profile / direnv）。2026-12-04 `test:api` 曾以此配置运行 3 次，可能向测试号 `13800138000` 发起过真实外发（返回 `unavailable`）——请用户在阿里云控制台发送记录核对，并考虑把这些变量移出常驻 shell 环境。今后：`env -u ALIBABA_CLOUD_ACCESS_KEY_ID -u ALIBABA_CLOUD_ACCESS_KEY_SECRET -u ALI_SMS_SIGN_NAME -u ALI_SMS_TEMPLATE_CODE SMS_MODE=off pnpm test:api`；本机 api `SMS_MODE=off docker compose up -d --wait api`（当前为 off；本机镜像仍为热修前旧版）。
2. `pnpm test:e2e` 默认只跑本机 mobile/desktop，api 档须另跑 `pnpm test:e2e:api`；`video-api` 预检 403 时先重启本机 api 让桶 CORS 重写。
3. 开放手机号后观察 `sms_daily_cap_reached` / `sms_recipient_rate_limited` 告警与阿里云服务包余量。
4. 人工冒烟清单（`V1.3-4c` 留）仍待用户走一遍。
5. 外部工具生成物（`.claude/settings.json`、`.mcp.json`、`AGENTS.md` 改动及 `.claude/CLAUDE.md`、`.codex/`、`.cursor/`、`.vscode/`）保持隔离未提交。严禁读取或提交 `.env`。仅本地 `git commit`，未 `git push`。
