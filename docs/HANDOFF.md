# HANDOFF.md — 会话交接（每次会话结束前由负责人更新，新会话先读这里）

> 当前接棒：**无**。`V1.4-2`（创作与对话输入：发帖/编辑/发起信号/选地点全屏化迁入 `FormModal`、帖子评论「占位条 → 遮罩 + 贴键盘输入条」、私信与接头房间可视视口绑定 + flex 列尾输入条、彻底移除旧抽屉键盘补偿代码、顺修 `V1.4-1` 全部遗留低项并跑通 `test:e2e:api`）**已完成并本地提交**（2026-12-06，**未发版香港、未 `git push`**），待用户跑四端真机矩阵核验 `V1.4-1` + `V1.4-2`。下一棒：**`V1.4-3` 媒体查看器与回到顶部**（F4 + F5，方案 `docs/V1.4-UX-ITERATION.md`，任务见 STATUS「第三段¾」），V1.4 全部完成后再 `V-AgentReviewer`。

## 一、本轮 `V1.4-2` 结论（2026-12-06，Antigravity）

- **核心交付**：
  1. 扩展 `FormModal`（`src/components/FormModal.tsx`）：支持 `bodyLayout="flex"`（固定顶部搜索框 + 内部列表滚动，电脑端锁定稳定高度 `min(86dvh, 680px)`）、`footer` 轻工具条槽、`onCancelClick`、`descriptionTestId`、`titleRef`；抽取引用计数式 `src/components/bodyScrollLock.ts` 供 `FormModal` 与评论遮罩共用；新增精简 `src/components/useVisualViewport.ts`（仅服务会话页与评论贴键盘输入条，不再操纵全局 `html[data-keyboard]` 或抽屉）。
  2. 创作与选址四大表单迁入 `FormModal`：
     - `PlacePickerDrawer`（选地点搜索全屏页，触屏聚焦「用我现在的位置」不自动弹键盘、桌面聚焦搜索框）；
     - `EmitDrawer`（三步发起信号 + 「从哪里发出」子步骤，顶栏「取消/上一步 · 标题 · 下一步/发出信号」，选位置子步骤返回键先退回第 2 步，关闭自动保留草稿，发出后 rAF 单次消费 `closeFocusTarget` 聚焦置顶卡）；
     - `PostComposer`（发帖全屏撰写页 + 底部快捷创作工具条 `composer-toolbar` 含加图/视频/表情/地点/清空/草稿，选地点/草稿/图片裁剪/视频封帧子视图均支持返回键逐层回退，电脑端缩略图网格调为 `md:grid-cols-5` 避免删除热区遮挡缩略图中心）；
     - `PostEditSheet`（编辑帖子全屏页 + 表情/字数底栏，未改动或校验未过置灰保存，改动后离开弹 `alertdialog` 二次确认）。
  3. 帖子评论与回复重构（`CommentComposer.tsx`、`PostDetailPage.tsx`、`PostActions.tsx`）：`<1024px` 改为「占位条 → 独立半透明遮罩 + 贴可视视口底边输入条（`CommentInputOverlay`）」，底层 `PostActionBar` 静止不动，多行自增上限 5 行，点遮罩或按 Esc 收起并保留草稿、发送成功立即收起；打开期间用 `lockBodyScroll` 消除 iOS WebKit 点击 Portal 按钮触发滚底吞事件问题。
  4. 私信与接头房间重构（`DmRoomPage.tsx`、`MeetRoomPage.tsx`）：整页 `h-dvh overflow-hidden` 并在 iOS 软键盘弹起时绑定 `vv.height` / `vv.offsetTop`，消息区改为内部独立滚动容器（`useStickToBottom` 同步切换内部滚动器），输入条自然位于 flex 列末尾（无 `position: fixed` / `.kb-dock`）。
  5. 彻底清理旧抽屉键盘补偿：删除 `src/components/useKeyboardInset.ts`，移除 `SheetRoot.tsx` 中键盘钩子与 `src/styles/index.css` 全部 `html[data-keyboard]` / `[data-vaul-drawer]` / `.kb-dock` / `.kb-sheet-*` / 横屏抽屉键盘规则；核实全站剩余 7 处底部抽屉零文本输入框。
  6. 顺手收口 `V1.4-1` 全部遗留：`ShareCardSheet` Canvas 异常与卸载释放（L-1）、`PasswordLogin` 依赖收窄与 `AuthDrawer` 关闭即清草稿（L-2）、`form-modal-in-mobile` 前 40% 不透明到位与 E2E 截图时机（design 低 1）、`DESIGN.md` §3/§4/§18 同步（design 低 2 及本轮 §4 清理）。
- **门禁与双审**：`pnpm typecheck && pnpm lint` 0 错 0 警；`pnpm test` 71/71 组 1,228 过（主包 0B 增量）；本机全量 E2E 637/637 过（含新增 `v142-compose-chat.spec.ts` 与重构 `sheet-keyboard.spec.ts`）；冒烟 62/62 过；本机 Docker `pnpm test:e2e:api` 19/19 过（含 `V1.4-1` 新增 `admin.spec.ts` 专题删除确认用例）；独立 `design-reviewer`（`reviews/design-v1.4-2.md`）0 高可合并、`code-reviewer`（`reviews/code-v1.4-2.md`）0 高可合并；详见 `reports/test-v1.4-2.md`。
- **本轮新增遗留（非阻塞，记入 STATUS）**：`code-v1.4-2` M-1~M-3 / L-1~L-2、`design-v1.4-2` 中 1~2 / 低 1（计划在 `V1.4-3` / `V1.4-4` 顺手收口）。

## 二、线上现状（2026-12-04 `V1.3-6b` 发版基线，本轮未变动线上）

- 镜像：api / realtime / video-worker = `e3f9282`；rustfs digest 未变（`69bd3c4d8d79`）；caddy / postgres / redis 未动；无新迁移（仍 11 条）。
- 前端：`e3f9282`；备份 `dist-pre-e3f9282`（= `ac09cb9`，回滚目标）；库备份 `backups/gs-20261204T075831Z.dump`（`restore_check ok`）。
- `/api/config/public` = `{"authProviders":["phone","email"],"inviteRequired":false,"smsSignName":"恒创联众"}`；生效限额：邮箱单 IP 20 封/时、邮件日帽 90、单 IP 每日注册 10、短信日帽 200。
- 回滚：`ssh gs-hk "cd /opt/gravityslice && sed -i 's/^GS_IMAGE_TAG=.*/GS_IMAGE_TAG=ac09cb9/' .env && cp docker-compose.prod.yml.bak-ac49b19 docker-compose.prod.yml && rm -rf dist && cp -a dist-pre-e3f9282 dist && docker compose -f docker-compose.prod.yml up -d --wait"`。
- SSH 到 `gs-hk` 偶发 `Connection closed`；长命令用服务器端 `nohup … > /tmp/*.log` 再轮询。

## 三、下一步（按顺序）

1. **用户真机矩阵核验 `V1.4-1` + `V1.4-2`**：在 iPhone Safari / iPhone 微信 / 安卓 Chrome / 安卓微信上验证编辑资料/头像即时预览/改密实时校验，以及发帖/编辑/发起信号/选地点全屏化、评论遮罩输入条与私信/接头房间软键盘适配（可局域网 `pnpm dev -- --host` 验证，或等用户同意后统一发版香港）。
2. **`V1.4-3` 媒体查看器与回到顶部（F4 + F5）**：帖子卡片与详情的图片/视频全屏查看器（左右滑、双指/双击缩放、页码、下滑/返回键/Esc 关闭、URL 带查看状态、视频记住静音、原位放大过渡）+ 广场/附近/搜索/通知悬浮「回到顶部」与再点当前 Tab 回顶/刷新（兼容 `VirtualPostFeed` 不重请求）；顺手收口 `code-v1.4-2` M-1~M-3/L-1~L-2 与 `design-v1.4-2` 中 1~2/低 1。
3. 其后 `V1.4-4` 登录页全屏重设计 → `V1.4-5` 取消游客 → `V1.4-6` 候选池，再 `V-AgentReviewer`。

## 四、未决与提醒

1. **⚠ 会话 shell 环境可能仍导出 `SMS_MODE=local_code` 与阿里云短信 Key**：跑 `test:api` / `test:e2e:api` / 启动本机 api 前一律用 `env -u ALIBABA_CLOUD_ACCESS_KEY_ID -u ALIBABA_CLOUD_ACCESS_KEY_SECRET -u ALI_SMS_SIGN_NAME -u ALI_SMS_TEMPLATE_CODE SMS_MODE=off ...`。
2. `pnpm test:e2e` 默认只跑本机 mobile/desktop，api 档须另跑 `pnpm test:e2e:api`；`video-api` 预检 403 时先重启本机 api 让桶 CORS 重写。
3. 人工冒烟清单（`V1.3-4c` 留）仍待用户走一遍。
4. 外部工具生成物（`.claude/settings.json`、`.mcp.json`、`AGENTS.md` 改动及 `.claude/CLAUDE.md`、`.codex/`、`.cursor/`、`.vscode/`）保持隔离未提交。严禁读取或提交 `.env`。仅本地 `git commit`，未 `git push`。
