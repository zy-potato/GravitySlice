# HANDOFF.md — 会话交接（每次会话结束前由负责人更新，新会话先读这里）

> 当前接棒：**待新开会话启动 `V1.1-7`（首包瘦身与长列表，V1.1 本机阶段收口）**。
> 新会话只需读：`CLAUDE.md` + `docs/COLLABORATION.md` + 本文件 + `docs/STATUS.md` 中 `V1.1-7` 那一行与「遗留小项」+ `docs/ARCHITECTURE.md` 中前端构建 / 懒加载相关章节。其他文档按需查章节，不要整份通读。

## 当前位置（2026-11-26，Claude Code 完成插入里程碑 `V1.1-6b` 收尾交付）

- **已完成**：比赛版（`2a60628`）→ `V1.0-2`（`f3a22f6`）→ `V1.1-1`（`9bdcbad`）→ `V1.1-2`（`0615c0b`）→ `V1.1-3`（`82bf729`）→ `V1.1-4`（`5c606ac`）→ `V1.1-5`（`979ce60`）→ `V1.1-6`（`6169bf4`）→ **`V1.1-6b`「我的」重组、设置中心与引力号密码登录**（用户 2026-11-26 提出六项并拍板，契约 `docs/DATA.md §39`，决策见 `docs/DECISIONS.md` 2026-11-26 两条）：
  - **数据层**：`src/lib/password.ts`（纯 TS PBKDF2-SHA256 1 万次，本机约 4ms）；`src/data/errors.ts`（`DataError` 迁出防循环引用）；`DataApi` 81 → 84（`setPassword` / `startPasswordLogin` / `completePasswordLogin`）；`AccountView.hasPassword / passwordUpdatedAt`；验证码用途 `set_password` / `password_login`；同引力号 15 分钟 5 次锁定（不存在的号也计数）、统一「引力号或密码错误」；10 分钟单次票据；`authenticateWithCode` 分支①抽成 `loginExistingAccount` 复用；`gs.accounts` 带哈希并校验；`site.ts` 降级。
  - **界面**：「我的」去掉编辑资料 / 找人 / 搭子 / 提醒 / 账号与安全，加齿轮与设置行；主页就地编辑资料；「我发起的」分「进行中 / 历史信号」（到期自动移入，`gs.meSignalsTab`）；足迹四个数可点 → `/me/footprint/{month,all,slices,buddies}`（搭子搬入）；`/me/settings` 八组 + `/me/settings/about`；外观三态（`gs.settings.theme`，`index.html` 首帧脚本防闪）、减弱动效（`gs.settings.motion` + 统一 `src/components/motionPreference.ts` + `MotionConfig`）；清除搜索历史与最近地点；登录抽屉「引力号密码登录」两步与设置密码抽屉；`vite.config.ts` 注入版本号；`docs/DESIGN.md §15`。
- **验收**：`pnpm typecheck` / `pnpm lint` 0 错；`pnpm test` 65 组 **2256 过 / 28 跳**（新增 `password.test.ts` 12、`password.contract.test.ts` 26）；新增 E2E `settings.spec.ts` + `me-hub.spec.ts` 24 例；负责人全量 `pnpm test:e2e:local` **581 过 / 10 跳 / 1 败**（`plaza-video` V11 负载约 14 时抖动，单独复跑 28/28）；`pnpm test:e2e:smoke` **58/58**。报告 `reports/test-v1.1-6b.md`。
- **审查**：`code-reviewer`（数据层 + 前端凭证 UI，`reviews/code-v1.1-6b.md`）0 高 1 中 6 低；`design-reviewer`（`reviews/design-v1.1-6b.md`）0 高 2 中 8 低。均不返工，已记入 `docs/STATUS.md`「遗留小项」。

## 下一步

1. **`V1.1-7` 首包瘦身与长列表**（本机）：路由与重组件懒加载（`PostComposer` / `CropEditor` / `VideoEditor` / `PostDetailPage` / `FootprintPage` / `DraftsPage` / `PostEditSheet`，以及本轮新增的 `SettingsPage` / `AboutPage` / `FootprintDetailPage`），首包 < 150KB gzip；广场 / 通知 / 评论长列表虚拟滚动，并顺手预留广场长列表 `nextCursor` 加载更多与下拉刷新钩子（`P0`，`local` 仍返回 `null`）。**V1.1 阶段收口：跑完整全量 `pnpm test:e2e`，开跑前先把 `tests/e2e/site/site-buddy.spec.ts` 的搭子路径改到 `/me/footprint/buddies`。**
   - 顺手：`design-v1.1-6b` M-1/M-2、L-1~L-8，`code-v1.1-6b` L-6；`design-v1.1-6` M-1/M-2、L-1~L-10；V1.1-6 编辑后 `/search` 缓存旧内容；V1.1-5 负责人项（`/search` 导航高亮、「99+」徽标横滚）。
2. 之后：V1.2 本机 Docker 独立后端（2026-11-26 已落盘广场两阶段推荐演进（新增 `V1.2-4b` / `V2.0-4`）、双向回流与信号实战增强 16 项拆分，详见 `docs/STATUS.md` / `docs/ROADMAP.md` / `docs/DECISIONS.md`；`V1.2-1` 收口 `code-v1.1-6b` M-1 按 IP / 设备总量限流与 L-1~L-5、密码改 argon2id 服务端存储；`V1.2-4` 必修 `code-v1.1-5` M-1 并收口 `code-v1.1-6` L-1~L-5）。

## 未完成与提醒

- 本地提交均未 `git push`，**没有任何远程备份**；是否建私有远程仓库由用户决定（禁止擅自 `git push`）。
- 5173 上仍有一个非本轮启动的 `pnpm dev`（PID 99980），本轮未关闭；E2E 用 5199 不冲突。
- 子智能体若遇「Not logged in」认证错误中断，提示用户 `/login` 后从断点续。
- 前端自测截图（约 14MB）未入库，留在本会话 scratchpad；以后自测截图一律放 `/tmp` 或 scratchpad，不放 `reports/`。
- 目前无待决阻塞项（付费采购域名 / 服务器前仍按红线逐项确认）。

## 工程与测试长青约定（避免踩坑）

- **`sites/functions/index.ts` 的 `dev` 开关**：始终保持 `dev: false`，切勿把调试开关提交进仓库。
- **Playwright 独占与三档分层**：同一时间只能跑一个 Playwright 进程；跑 E2E 前先确认 `pgrep -fl "[p]laywright test"` 为空（用 `[p]` 写法，避免 pgrep 匹配到等待循环自身）且 `uptime` 负载 `< 25`；本机休眠 / 高负载期间的失败先低负载复跑再判定。常态小里程碑用 `pnpm test:e2e:local <spec>` + `pnpm test:e2e:smoke`；改底座跑 `test:e2e:local`；阶段封版/改站点跑完整 `pnpm test:e2e`。
- **测试与审查配合**：前端改界面期间不让 `qa-engineer` 跑 E2E；前端交付时列出新增/变更的 `data-testid`；成员自测起的 dev 服务与无头浏览器收尾必须关掉；审查临时截图放 `/tmp`，不留在仓库内。
- **WebKit 与平台细节**：WebKit 的 IndexedDB 存 `Blob` 会失败，本机二进制一律存 `ArrayBuffer + mimeType`；WebKit 无 `Notification`（系统横幅走「不支持」分支）；Safari `canvas.toBlob('image/jpeg')` 会带 `APP1/APP13`，上传前走 `stripJpegMetadata`；源码与测试中的不可见字符一律用 `\uXXXX` 转义；`gs-plaza` 库已是 v2，测试里 `indexedDB.open` 不要写死版本号。
- **平台无关红线**：`src/data/`、`src/lib/`、`src/demo/` 严禁引用 React / DOM / `window`，确保 `platform-guard` 单测常绿。
- **命令提醒**：`npx` 会被 `devEngines` 拦截，统一用 `pnpm dlx` / `pnpm exec`；每次收尾汇报严格按 `CLAUDE.md` 负责人职责第 5 条给出五项内容与双工具可复制续跑提示词。
