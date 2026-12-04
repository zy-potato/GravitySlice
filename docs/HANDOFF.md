# HANDOFF.md — 会话交接（每次会话结束前由负责人更新，新会话先读这里）

> 当前接棒：**Claude Code（负责人）**。`V1.3-6a` **代码、门禁、双审已完成并本地提交**；**唯一未做：T7 香港发版（等用户明确同意 + iPhone 真机走查）**。另：`V1.3-5` 开放手机号仍待用户填服务器 `.env`（见 §三），须在本次发版（带上热修 `ac49b19`）之后进行。

## 一、`V1.3-6a` 已完成（2026-12-03 开发，2026-12-04 收尾）

- **T1 抽屉键盘适配**：`src/components/SheetRoot.tsx` + `useKeyboardInset.ts` 替代 vaul `repositionInputs`（成因：vaul 不看 `vv.offsetTop`，iOS 聚焦平移致抽屉被抬两次），全站 15 个文件 16 处 Root 迁移；页面级输入条 `.kb-dock`；键盘弹起时底栏留白走 `--kb-sheet-inset`（R1 M-1）。
- **T2/T3/T4 精修**：分享卡预览 = 导出画布、`wrapLines` 避头尾、关闭键 44；「发起」面板键盘导航与副标题「最长 2 小时自动消失」；广场分区等宽格、卡片话题、搜索话题胶囊 / 无结果 / 联想高亮 / 热榜骨架；后台 `formatCompactCount`「万/亿」、`RangeSwitch` 共用；隐私页登录抽屉文案按入口。详见 `reports/dev-v1.3-6a-{A,B}.md`。
- **T6 发版脚本**：脏树拒绝构建（R2 M-1 补 `admin`、`pnpm-workspace.yaml`、`.dockerignore`）；dist 同步改 `rsync -rvz --no-times`、不带 `--delete`，仅构建了 web 时打印 dist 同步与 `find -mtime +7` 清旧分块（R2 M-2）。
- **审查**：R1 `design-v1.3-6a` 通过（中 1 低 2 已修）；R2 `code-v1.3-6a` 通过（中 2 已修，低 4 + design 低 3 记入 STATUS 遗留 → 6b）。
- **门禁**（`reports/test-v1.3-6a.md`）：typecheck / lint 0 错；`test` 1,216；`test:e2e` 本机全量 622/622；`test:api` 89；`test:e2e:api` 21/21；首包 146.68KB。

## 二、下一步（按顺序）

1. **用户 iPhone 真机走查**（R1 前提）：「编辑资料 → 聚焦昵称 / 简介」「发起 → 第 2 步输入」，看抽屉顶部不越屏、按钮贴键盘上沿约 12px、无大片空白；横屏顺便看一眼。可先本机 `pnpm dev --host` 用手机访问，或发版后线上看。
2. **用户明确同意后 T7 发版**（`DEPLOY.md` §8，无迁移）：
   - 构建：`GS_NPM_REGISTRY=https://registry.npmmirror.com bash scripts/build-push-prod.sh --only api` 与 `--only web`（或 `--only all`；realtime / video-worker 内容未变，可用 `imagetools create` 把 `3793dd7` 重标为新 TAG）。工作树已提交才能过脏树守卫（外部工具文件不拦）。
   - 发版前 `backup.sh` + `restore_check`，保留 `dist-3793dd7`；按脚本打印的命令 `rsync -rvz --no-times dist/` → `find … -mtime +7 -delete` → `GS_IMAGE_TAG` 改新 TAG → `up -d --wait`。
   - 冒烟：health、`/api/config/public` 仍 `["email"]`、6 页面 200、媒体 403、新 `SheetRoot` 分块 200、api 日志零错误零 PII。
   - 回滚：`GS_IMAGE_TAG=3793dd7` + 恢复 `dist-3793dd7`。
3. 发版后 STATUS 里 T7 与 `V1.3-6a` 标完成、提交；然后再开放手机号（§三）。
4. 下一棒 `V1.3-6b`（第③④批 + V1.3 收口 + 遗留低项）。

## 三、开放手机号（`V1.3-5` 余项，须在带热修的 api 上线后）

1. 用户本人 `ssh gs-hk` 编辑 `/opt/gravityslice/.env`：`SMS_MODE=local_code`、阿里云 RAM 子账号 Key、`ALI_SMS_SIGN_NAME`、`ALI_SMS_TEMPLATE_CODE`、`ALI_SMS_CODE_PARAM_NAME=code`、`ALI_SMS_MIN_PARAM_NAME=min`、`GS_AUTH_EMAIL_ONLY=false`（负责人不经手密钥）。
2. 负责人 `up -d --no-deps --wait api`；冒烟 `/api/config/public` 应为 `{"authProviders":["phone","email"],…,"smsSignName":"…"}`；用户本人手机号注册 / 登录一次；api 日志无完整手机号 / 验证码 / AccessKey。
3. 回滚：`.env` 改回 `GS_AUTH_EMAIL_ONLY=true` 再 `up -d --no-deps --wait api`。

## 四、未决与提醒

1. **⚠ 会话 shell 环境导出了 `SMS_MODE=local_code` 与阿里云短信 Key**（来源未明，可能是 profile / direnv）。`test:api` 进程内服务与本机 `docker compose up` 都会读到。2026-12-04 收尾时 `test:api` 曾以此配置运行 3 次，可能向测试号 `13800138000` 发起过真实外发（返回 `unavailable`，未能确认是否计费）——请用户在阿里云控制台发送记录核对。今后：`env -u ALIBABA_CLOUD_ACCESS_KEY_ID -u ALIBABA_CLOUD_ACCESS_KEY_SECRET -u ALI_SMS_SIGN_NAME -u ALI_SMS_TEMPLATE_CODE SMS_MODE=off pnpm test:api`；本机 api `SMS_MODE=off docker compose up -d --wait api`（当前即为 off）。
2. `pnpm test:e2e` 默认只跑本机 mobile/desktop，api 档须另跑 `pnpm test:e2e:api`；`video-api` 若预检 403 先重启本机 api 让桶 CORS 重写。
3. 本机 Docker api 镜像仍为热修前旧版（不影响 `off`）。
4. 人工冒烟清单（`V1.3-4c` 留）仍待用户走一遍。
5. 外部工具生成物（`.claude/settings.json`、`.mcp.json`、`AGENTS.md` 改动及 `.claude/CLAUDE.md`、`.codex/`、`.cursor/`、`.vscode/`）保持隔离未提交。严禁读取或提交 `.env`。仅本地 `git commit`，未 `git push`。
