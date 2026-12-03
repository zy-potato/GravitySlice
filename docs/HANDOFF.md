# HANDOFF.md — 会话交接（每次会话结束前由负责人更新，新会话先读这里）

> 当前接棒：**无**。`V1.3-5` 手机号短信登录**代码完成并已发版香港 `3793dd7`**（线上仍仅邮箱）。
> **唯一待办：用户本人在服务器 `.env` 填阿里云短信配置并置 `GS_AUTH_EMAIL_ONLY=false`，然后由负责人重启 api 开放手机号入口并冒烟（见 §二）。** 之后下一棒 `V1.3-6` 前端 UI 分批精修与 V1.3 上线收口；Agent 单列 `V-AgentReviewer`。

## 一、`V1.3-5` 已完成（Claude Code，2026-12-03）

- **灰度联动**：`/api/config/public` 手机号入口 = `!GS_AUTH_EMAIL_ONLY && 短信通道已就绪`（`SMS_MODE=off` 不再露出手机号页签）；`local_code` 时下发 `smsSignName`，登录抽屉发码前提示「验证码短信署名为「X」（短信服务商的通用签名）」——签名来自服务器 `ALI_SMS_SIGN_NAME`，不写死在前端；api 模式读不到配置回退仅邮箱；服务端兜底文案「后续版本开通」→「手机号验证暂未开放」。
- **外发失败**（`unavailable`）：前端同步 60 秒倒计时、保留验证码输入框、提示「已收到可直接填写 / 稍后重新获取 / 改用邮箱」，「改用邮箱」切页签并聚焦。
- **短信防轰炸**：同号码 Lua（原有）+ 收件号码 HMAC 窗口 60 秒 1 条 / 1 小时 10 条（统一在唯一外发出口，修 `code-v1.3-5` H-1：经登录 / 按号找回 / 按引力号找回三入口可 3 倍绕过）+ 单 IP 手机号发码 `GS_SMS_IP_HOURLY_LIMIT`=10（先于冲突检查，找回密码在通道开放时无条件消耗）+ 全站 24 小时熔断 `GS_SMS_DAILY_CAP`=500。
- **`resetPassword`**：单 IP 30 次/小时，先于账号查找（收口 `code-v1.3-4a` M-1 余项 IP 部分）。
- **mock 边界**：`SMS_MODE=mock` 在 `NODE_ENV=production` 下仅当 `GS_ALLOWED_ORIGINS` 全为回环来源时放行（本机 Docker 栈可跑 mock E2E，线上域名拒绝启动）。
- **审查**：`code-reviewer` 初审 1 高（H-1）一轮关闭 + M-3（冲突提示可无限探测号码）/ M-4（mock 在本机栈被拒）顺手修，复审 APPROVE；余 2 中 3 低记入 STATUS 遗留小项。界面改动小，未派 design-reviewer。
- **门禁**（[reports/test-v1.3-5.md](../reports/test-v1.3-5.md)）：`typecheck`/`lint` 0 错；`test` 1,213；`test:api` 89；`test:e2e` 本机全量 617 过；`test:e2e:api` 21/21（含 mock 真码注册）；`smoke` 62/62；本机 api 日志完整手机号 0 处。
- **发版（`DEPLOY.md` §8，无新迁移）**：只重建 api 镜像 + 前端；realtime / video-worker 以 `imagetools create` 把 `50aee2a` 重标为 `3793dd7`（内容不变）；`backup.sh` `restore_check ok`（`gs-20261203T132056Z.dump`）+ `dist-50aee2a` 保留；`GS_IMAGE_TAG` `50aee2a`→`3793dd7`，`up -d --wait` 全部 healthy，rustfs digest 未变；冒烟：health ok、public config `["email"]`、6 页面 200、媒体 403、新 `AuthDrawer` 分块 200、api 日志零错误零 PII。
- **构建环境备忘**：本机 Docker 构建从 `registry.npmjs.org` 下载 pnpm 自身二进制会超时（900s），构建时用 `--build-arg NPM_REGISTRY=https://registry.npmmirror.com` / `GS_NPM_REGISTRY=https://registry.npmmirror.com`；`build-push-prod.sh` dist 密钥扫描新增 `ALIBABA_CLOUD|LTAI…`。
- **清理**：`phone` 分支（0 未合入提交）与 worktree `../GravitySlice-phone` 已删除；worktree 里一份未提交的 9 行草稿（写死「恒创联众」的签名提示）已被本轮配置化实现取代，补丁备份在会话 scratchpad。

## 二、开放手机号（用户 → 负责人，按顺序）

1. **用户本人** `ssh gs-hk` 编辑 `/opt/gravityslice/.env`（负责人不经手密钥）：
   - `SMS_MODE=local_code`
   - `ALIBABA_CLOUD_ACCESS_KEY_ID=` / `ALIBABA_CLOUD_ACCESS_KEY_SECRET=`（RAM 子账号）
   - `ALI_SMS_SIGN_NAME=恒创联众`、`ALI_SMS_TEMPLATE_CODE=100001`（以控制台为准）
   - `ALI_SMS_CODE_PARAM_NAME=code`、`ALI_SMS_MIN_PARAM_NAME=min`（真机验证记录的模板变量）
   - `GS_AUTH_EMAIL_ONLY=false`
   - 可选：`GS_SMS_IP_HOURLY_LIMIT`（默认 10）、`GS_SMS_DAILY_CAP`（默认 500）
2. **负责人**：`ssh gs-hk "cd /opt/gravityslice && docker compose -f docker-compose.prod.yml up -d --no-deps --wait api"`；`local_code` 缺项时 api 会启动失败并列出缺项名（此时 `.env` 改回 `SMS_MODE=off` 再 `up` 即恢复）。
3. **冒烟**：`curl -s https://gravityslice.cn/api/config/public` 应为 `{"authProviders":["phone","email"],"inviteRequired":true,"smsSignName":"恒创联众"}`；用户用本人手机号走一次注册 / 登录（新号需邀请码）；`docker compose logs api --since 10m` 无完整手机号、验证码、AccessKey。
4. 回滚手机号：`.env` 改回 `GS_AUTH_EMAIL_ONLY=true`（或 `SMS_MODE=off`）再 `up -d --no-deps --wait api`；整版回滚：`GS_IMAGE_TAG=50aee2a` + `rm -rf dist && mv dist-50aee2a dist` + `up -d --wait`（schema 未变）。

## 三、未决与提醒

1. 人工冒烟清单（`V1.3-4c` 留）仍待用户走一遍：注册登录、带图帖子、分享卡扫码、广场四频道、`/search`、`/admin/` 数据总览与加精、`other` 切片、密码直登与忘记密码。
2. 开放手机号后观察：`sms_daily_cap_reached` / `sms_recipient_rate_limited` 告警、阿里云服务包余量；共享 NAT 用户若反馈「太频繁」再调 `GS_SMS_IP_HOURLY_LIMIT`。
3. 本机 Docker api 当前以 `SMS_MODE=mock` 运行（只影响本机）；恢复默认：`docker compose up -d --wait api`（不带 `SMS_MODE`）。
4. 工作区外部工具生成物（`.claude/settings.json`、`.mcp.json`、`AGENTS.md` 的既有改动及 `.claude/CLAUDE.md`、`.codex/`、`.cursor/`、`.vscode/`）保持隔离未提交。严禁读取或提交 `.env`。仅本地 `git commit`，未 `git push`。
