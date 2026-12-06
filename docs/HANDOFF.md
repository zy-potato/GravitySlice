# HANDOFF.md — 会话交接（每次会话结束前由负责人更新，新会话先读这里）

> 当前接棒：**无**。`V1.4-1`（输入底座 `FormModal` 与账号编辑全屏化 + F6 头像即时预览 + F7 密码实时校验 + 全站输入审计 + 6b 遗留低项全收口）**已完成并本地提交**（2026-12-06，**未发版香港、未 `git push`**），待用户跑真机矩阵后推进。下一棒：**`V1.4-2` 创作与对话输入**（方案 `docs/V1.4-UX-ITERATION.md`，任务见 STATUS「第三段¾」），V1.4 全部完成后再 `V-AgentReviewer`。

## 一、本轮 `V1.4-1` 结论（2026-12-06，Antigravity）

- **核心交付**：
  1. 全屏编辑外壳 `src/components/FormModal.tsx`：手机（`<768px`）铺满屏幕独立页 + 电脑（`>=768px`）居中 520px 对话框；固定顶栏左取消/中标题/右主操作（未改动或校验未过置灰），底部不放固定按钮，不做 `visualViewport` 键盘计算；历史栈联动（返回键 = 取消，有子步骤先退子步骤）；未保存修改弹 `alertdialog` 二次确认；进场动画结束后再聚焦首字段；rAF 延后归还焦点适配同提交挂载元素；0B 进主站首包。
  2. 编辑资料迁入 `FormModal` + **F6 头像即时本地预览**（`ProfileEditSheet.tsx`、`avatarMedia.ts`）：裁剪确认后仅生成本地去 EXIF `Blob` + `objectURL` 立即预览，点击「保存」才上传/写入 IndexedDB；上传失败保留预览与「重试」；取消/重置/外部关闭/卸载释放 `objectURL`。
  3. 设置 / 修改密码迁入 `FormModal` + **F7 密码实时校验**（`PasswordRow.tsx`、`authCode.ts`、`authFields.tsx`）：规则逐条实时打勾清单、确认框达到长度或失焦即时比对、本地校验全通过前「获取验证码」置灰。
  4. 注销账号（`DeleteAccountSheet`）、管理员预留靓号（`AdminSliceIdSheet`）、账号验证 / 密码登录 / 找回密码（`AuthDrawer`、`PasswordLogin`、`ForgotPassword`，找回密码同步接入规则实时清单）全部迁入 `FormModal`。
  5. 全站输入属性审计与视口声明：`index.html` 与 `admin/index.html` 增 `interactive-widget=resizes-content`；全站含后台所有文本输入/文本域/下拉框统一 `text-base`（17px ≥ 16px），补齐 `one-time-code` / `inputMode` / `tel` / `email` / `enterKeyHint`；`docs/DESIGN.md §18` 写入「移动端输入三分法」规范。
  6. 收口 `V1.3-6b` 全部遗留低项：`design-v1.3-6b` 低 1–8（含电脑「发起」面板改真正非模态弹出菜单，去卡片套卡片、点左栏一次切页、再点「发起」正常收起）与 `code-v1.3-6b` L-1–L-4（分享卡替换画布释放、`AdminLayout` 去掉多余 `offsetLeft`、`admin.spec.ts` 补专题删除确认 + 焦点回标题）。
- **门禁与双审**：`pnpm typecheck && pnpm lint` 0 错 0 警；`pnpm test` 71/71 组 1,228 过（含 `bundle-budget` 与新增 `password-rules.test.ts`）；本机全量 E2E 632/632 过（含新增 `v141-form-modal.spec.ts`）；`design-reviewer`（`reviews/design-v1.4-1.md`）0 高可合并、`code-reviewer`（`reviews/code-v1.4-1.md`）2 高 2 中一轮闭环复审可合并；详见 `reports/test-v1.4-1.md`。
- **本轮新增遗留（非阻塞，记入 STATUS）**：`code-v1.4-1` L-1/L-2、`design-v1.4-1` 低 1–2 余项；`admin.spec.ts` 新增用例待本机 Docker 启动时跑 `pnpm test:e2e:api` 实测。

## 二、线上现状（2026-12-04 `V1.3-6b` 发版基线，本轮未变动线上）

- 镜像：api / realtime / video-worker = `e3f9282`；rustfs digest 未变（`69bd3c4d8d79`）；caddy / postgres / redis 未动；无新迁移（仍 11 条）。
- 前端：`e3f9282`；备份 `dist-pre-e3f9282`（= `ac09cb9`，回滚目标）；库备份 `backups/gs-20261204T075831Z.dump`（`restore_check ok`）。
- `/api/config/public` = `{"authProviders":["phone","email"],"inviteRequired":false,"smsSignName":"恒创联众"}`；生效限额：邮箱单 IP 20 封/时、邮件日帽 90、单 IP 每日注册 10、短信日帽 200。
- 回滚：`ssh gs-hk "cd /opt/gravityslice && sed -i 's/^GS_IMAGE_TAG=.*/GS_IMAGE_TAG=ac09cb9/' .env && cp docker-compose.prod.yml.bak-ac49b19 docker-compose.prod.yml && rm -rf dist && cp -a dist-pre-e3f9282 dist && docker compose -f docker-compose.prod.yml up -d --wait"`。
- SSH 到 `gs-hk` 偶发 `Connection closed`；长命令用服务器端 `nohup … > /tmp/*.log` 再轮询。

## 三、下一步（按顺序）

1. **用户真机矩阵核验 `V1.4-1`**：在 iPhone Safari / iPhone 微信 / 安卓 Chrome / 安卓微信上验证编辑资料、头像裁剪即时预览、设置/修改密码实时校验与返回键取消（可在局域网 `pnpm dev -- --host` 验证，或确认是否与 `V1.4-2` 一起发版香港）。
2. **`V1.4-2` 创作与对话输入**：发帖 / 编辑帖子 / 发起信号（文字与选地点）迁入 `FormModal`；帖子评论与回复改「占位条 → 遮罩 + 贴键盘输入条」；私信与接头房间绑定可视视口；选地点搜索全屏化；收尾删去不再需要的抽屉键盘补偿代码；顺手收口 `code-v1.4-1` L-1/L-2 与 `design-v1.4-1` 低 1–2，如开本机 Docker 则顺带跑 `pnpm test:e2e:api` 验收 `admin.spec.ts` 新增确认用例。
3. 其后 `V1.4-3`～`V1.4-6` 按 STATUS 顺序，再 `V-AgentReviewer`。

## 四、未决与提醒

1. **⚠ 会话 shell 环境可能仍导出 `SMS_MODE=local_code` 与阿里云短信 Key**：跑 `test:api` / 启动本机 api 前一律用 `env -u ALIBABA_CLOUD_ACCESS_KEY_ID -u ALIBABA_CLOUD_ACCESS_KEY_SECRET -u ALI_SMS_SIGN_NAME -u ALI_SMS_TEMPLATE_CODE SMS_MODE=off ...`。
2. `pnpm test:e2e` 默认只跑本机 mobile/desktop，api 档须另跑 `pnpm test:e2e:api`；`video-api` 预检 403 时先重启本机 api 让桶 CORS 重写。
3. 人工冒烟清单（`V1.3-4c` 留）仍待用户走一遍。
4. 外部工具生成物（`.claude/settings.json`、`.mcp.json`、`AGENTS.md` 改动及 `.claude/CLAUDE.md`、`.codex/`、`.cursor/`、`.vscode/`）保持隔离未提交。严禁读取或提交 `.env`。仅本地 `git commit`，未 `git push`。
