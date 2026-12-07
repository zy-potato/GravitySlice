# HANDOFF.md — 会话交接（每次会话结束前由负责人更新，新会话先读这里）

> 当前接棒：**无**。`V1.4-3`（媒体查看器与回到顶部：F4 懒加载全屏图文/视频查看器 + URL/历史栈返回键联动 + 视频静音偏好记忆 + FLIP 原位过渡；F5 悬浮「回到顶部」+ 再点当前 Tab 回顶/顶部刷新，兼容 `VirtualPostFeed` 不重请求，覆盖广场/附近/搜索/互动通知；顺手闭环全部 `code-v1.4-2` M-1~M-3/L-1~L-2 与 `design-v1.4-2` 中 1~2/低 1）**已完成并本地提交**（2026-12-07，**未发版香港、未 `git push`**）。下一棒：**`V1.4-4` 登录页全屏重设计**（F3，方案 `docs/V1.4-UX-ITERATION.md`，开工前先出 2～3 个方向静态稿由用户选定），其后 `V1.4-5` 取消游客 → `V1.4-6` 候选池，V1.4 全部完成后再启动 `V-AgentReviewer`。

## 一、本轮 `V1.4-3` 结论（2026-12-07，Antigravity）

- **核心交付**：
  1. **F4 全屏媒体查看器**（`src/components/MediaViewer.tsx`、`mediaViewerBus.ts`、`mediaPreference.ts`、`focusTrap.ts`，经 `src/app/lazySheets.ts` 独立成块、由 `AppShell.tsx` `MediaViewerHost` 按需挂载，**零首包增量**）：
     - **入口**：`PostCard` 封面右下角与 `<Link>` 平级的 44×44 热区预览圆钮（不拦截卡片主体跳转详情、不遮挡顶部角标）；`PostCarousel` 点击图片 / 回车 / 右下角放大钮；`PostVideoPlayer` 控制条与出画面前右上角全屏钮（含 `F` 键快捷键）。
     - **图片手势与交互**：纯黑实底、多图页码「`2/5`」与底部圆点、左右滑切图、双指捏合（`1x–4x`）与双击/双点缩放（`1x ↔ 2.2x`）、放大平移、下滑关闭、电脑端 `←/→/Home/End/+/-/0/Esc`/左右翻页钮/点遮罩关闭、FLIP 原位放大过渡（减弱动效降级为瞬时/淡入）。
     - **视频全屏与静音记忆**：原生 `<video controls playsInline>`，联动全局单播 `claimPlayback`/`releasePlayback`，静音偏好落盘 `gs.settings.videoMuted`（`'1' | '0'`，已入 `tests/e2e/helpers.ts` 隐私白名单），关闭回写当前进度。
     - **URL 与历史栈联动**：打开推入 `?media=<index>` 或 `?media=<postId>:<index>`，切图 `replaceState` 保持单条记录，安卓返回键 / 浏览器后退关闭查看器不离开原页；路由跳转卸载严格校验历史栈 token，绝不回弹撤销新路由。
  2. **F5 悬浮「回到顶部」与再点当前 Tab**（`src/components/BackToTop.tsx`、`src/app/shell/tabReselect.ts`、`AppShell.tsx`）：
     - 滚动超过约两屏（`1.8 × innerHeight`）出现中性悬浮圆钮（手机端位于右下角「+ 发起」浮钮正上方 12px 零重叠），点击平滑回顶不重请求，兼容 `VirtualPostFeed`，键盘回车交还焦点至 `#main-content h1`；复用于广场、附近、搜索页、互动通知。
     - 在一级分区根路由再点当前 Tab：`scrollY > 12` 回顶不重请求；已在顶部再点触发刷新（广场 / 附近 / 消息通知与未读）。
  3. **顺手闭环 `V1.4-2` 全部审查遗留**：
     - `code-v1.4-2` M-1（`CommentComposer` `Escape` 逐层收起表情 → `@` → 浮层，`CommentInputOverlay` 复用 `focusTrap.ts`）、M-2（`DmRoomPage` / `MeetRoomPage` `ResizeObserver` 贴底）、M-3（`PostComposer` 子视图仅在焦点落回 `body` 时聚焦 `titleRef`）、L-1（`PostEditSheet` 正文字数去重）、L-2（`AppShell` 会话页不叠 `LocalOnlyNote`）。
     - `design-v1.4-2` 中-1（`PostComposer`/`PlazaFilters` 透明 `<select>` 补 `text-base`）、中-2（375px 私信空态占位词精简）、低-1（`@` 钮与表情钮视觉统一与浮层 Tab 闭环）。
     - 同步更新 `docs/DESIGN.md`（§3 `shadow-float` 允许清单、§19 V1.4-3 规范）。
- **门禁与双审**：`pnpm typecheck && pnpm lint` 0 错 0 警；`pnpm test` 72/72 组 1,231 过（首包预算 `bundle-budget.test.ts` 5/5 过）；新增 `v143-media-top.spec.ts` 8/8 过；本机全量 `test:e2e:local` 645 过 17 跳 0 败；冒烟 62/62 过；独立 `design-reviewer`（`reviews/design-v1.4-3.md`）0 高可合并（1 中 2 低当轮闭环）、独立 `code-reviewer`（`reviews/code-v1.4-3.md`）H-1 及 M-1/M-2/L-1 一轮复审闭环可合并；详见 `reports/test-v1.4-3.md`。
- **本轮新增遗留（非阻塞，记入 STATUS）**：仅 1 项低优先级 `code-v1.4-3` L-2（`/messages?tab=dm` 顶部再点「消息」Tab 时 `DmListPanel` 未重拉会话列表），计划在 `V1.4-4` / `V1.4-6` 顺手补齐。

## 二、线上现状（2026-12-04 `V1.3-6b` 发版基线，本轮未变动线上）

- 镜像：api / realtime / video-worker = `e3f9282`；rustfs digest 未变（`69bd3c4d8d79`）；caddy / postgres / redis 未动；无新迁移（仍 11 条）。
- 前端：`e3f9282`；备份 `dist-pre-e3f9282`（= `ac09cb9`，回滚目标）；库备份 `backups/gs-20261204T075831Z.dump`（`restore_check ok`）。
- `/api/config/public` = `{"authProviders":["phone","email"],"inviteRequired":false,"smsSignName":"恒创联众"}`；生效限额：邮箱单 IP 20 封/时、邮件日帽 90、单 IP 每日注册 10、短信日帽 200。
- 回滚：`ssh gs-hk "cd /opt/gravityslice && sed -i 's/^GS_IMAGE_TAG=.*/GS_IMAGE_TAG=ac09cb9/' .env && cp docker-compose.prod.yml.bak-ac49b19 docker-compose.prod.yml && rm -rf dist && cp -a dist-pre-e3f9282 dist && docker compose -f docker-compose.prod.yml up -d --wait"`。
- SSH 到 `gs-hk` 偶发 `Connection closed`；长命令用服务器端 `nohup … > /tmp/*.log` 再轮询。

## 三、下一步（按顺序）

1. **用户真机矩阵核验 `V1.4-1` + `V1.4-2` + `V1.4-3`**：在 iPhone Safari / iPhone 微信 / 安卓 Chrome / 安卓微信上实测输入三分法与本轮全屏媒体查看器（双指缩放、下滑关闭、安卓返回键关闭查看器）及悬浮回顶/再点 Tab（可局域网 `pnpm dev -- --host` 验证，或等用户同意后统一发版香港）。
2. **`V1.4-4` 登录页全屏重设计（F3）**：先出 2～3 个方向的手机/电脑静态视觉稿供用户拍板，再落地 `/login` 全屏路由替代登录抽屉（本轮游客入口暂降为页底次级文字链「先逛逛」）；顺手收口 `code-v1.4-3` L-2（`DmListPanel` 顶部再点「消息」Tab 刷新）及 `reports/test-v1.3-6b.md` 公开配置仅邮箱时登录 Tab 闪帧。
3. 其后 `V1.4-5` 取消游客（高风险，D1–D4 已定）→ `V1.4-6` 候选池（开工前用户勾选），再启动 `V-AgentReviewer`。

## 四、未决与提醒

1. **⚠ 会话 shell 环境可能仍导出 `SMS_MODE=local_code` 与阿里云短信 Key**：跑 `test:api` / `test:e2e:api` / 启动本机 api 前一律用 `env -u ALIBABA_CLOUD_ACCESS_KEY_ID -u ALIBABA_CLOUD_ACCESS_KEY_SECRET -u ALI_SMS_SIGN_NAME -u ALI_SMS_TEMPLATE_CODE SMS_MODE=off ...`。
2. `pnpm test:e2e` 默认只跑本机 mobile/desktop，api 档须另跑 `pnpm test:e2e:api`；`video-api` 预检 403 时先重启本机 api 让桶 CORS 重写。
3. 人工冒烟清单（`V1.3-4c` 留）仍待用户走一遍。
4. 外部工具生成物（`.claude/settings.json`、`.mcp.json`、`AGENTS.md` 改动及 `.claude/CLAUDE.md`、`.codex/`、`.cursor/`、`.vscode/`）保持隔离未提交。严禁读取或提交 `.env`。仅本地 `git commit`，未 `git push`。
