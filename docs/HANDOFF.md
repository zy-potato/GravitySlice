# HANDOFF.md — 会话交接（每次会话结束前由负责人更新，新会话先读这里）

> 当前接棒：**待新开会话启动 `V1.1-7`（首包瘦身与长列表，V1.1 本机阶段收口）**。
> 新会话只需读：`CLAUDE.md` + `docs/COLLABORATION.md` + 本文件 + `docs/STATUS.md` 中 `V1.1-7` 那一行与「遗留小项」+ `docs/ARCHITECTURE.md` 中前端构建 / 懒加载相关章节。其他文档按需查章节，不要整份通读。

## 当前位置（2026-11-26，Claude Code 完成 `V1.1-6` 收尾交付）

- **已完成**：比赛版（`2a60628`）→ `V1.0-2`（`f3a22f6`）→ `V1.1-1`（`9bdcbad`）→ `V1.1-2`（`0615c0b`）→ `V1.1-3`（`82bf729`）→ `V1.1-4`（`5c606ac`）→ `V1.1-5`（`979ce60`）→ **`V1.1-6` 草稿箱、限时编辑与创作者足迹**（契约 `docs/DATA.md §38`，拍板见 `docs/DECISIONS.md` 2026-11-25 / 2026-11-26 两条）：
  - **数据层**（`src/data/{store,index,api,site}.ts`、`src/demo/{partner,posts}.ts`、`src/lib/{dmFilter,searchText}.ts`）：`DataApi` 78 → 81（`editPost` 24h 内最多 5 次改标题 / 正文 / 切片；`recordPostView` 同人同帖 24h 去重、仅作者可见；`getMyFootprint`）；`PostView` 新增 `editedAt / editableUntil / editsLeft / viewCount / meetCount`；「碰面记录」实体（`met` 首次成立写入，不含地点）与 6 枚成就（UTC+8 自然月，真实成就永不撤销，演示成就只在内存）；`achievement` 通知（新筛选 / 免打扰分组 `system`）；导出导入 `exportLocalFootprint / PostViews / Post`；`site.ts` 降级。
  - **界面**（`src/app/plaza/{drafts,draftRecord,DraftList,PostEditSheet}`、`src/app/me/{DraftsPage,FootprintPage,FootprintSummary,SystemNotifySection,...}`、`src/app/notify/{systemNotify,useSystemNotifyWatcher}` 等）：IndexedDB 草稿箱（`gs-plaza` v2，`drafts` + `draftMedia`，每账号 20 篇）；详情「更多 → 编辑」与「已编辑」；作者「N 次浏览」与公开「促成 N 次线下局」；`/me/footprint` 足迹与成就（取代原「碰面记录」）；通知「系统」筛选直达高亮；「我的 → 提醒」系统横幅开关（默认关、点击才授权）；新前缀 `gs.footprint.` / `gs.postViews.` / `gs.systemNotify.`；`docs/DESIGN.md` §13–§14。
  - **顺手收口**：`code-v1.1-5` L-1/L-2/L-4/L-5、`design-v1.1-5` M-1/L-1/L-2、DESIGN 搜索规范。
- **验收**：`pnpm typecheck` / `pnpm lint` 0 错；`pnpm test` 63 组 **2218 过 / 28 跳**（新增 `creator.contract.test.ts` 72 条）；E2E 新增 `creator.spec.ts` 10/10；受影响 spec 首轮 5 败发生于本机休眠 / 负载 200+，负责人低负载复跑 creator / privacy / search / plaza / plaza-privacy / buddy **122 条 120 过 2 跳 0 败**；`pnpm test:e2e:smoke` **58/58**。报告 `reports/test-v1.1-6.md`。
- **审查**：`code-reviewer`（仅数据层，`reviews/code-v1.1-6.md`）0 高 0 中 5 低；`design-reviewer`（`reviews/design-v1.1-6.md`）0 高 2 中 10 低。均不返工，已记入 `docs/STATUS.md`「遗留小项」。

## 下一步

1. **`V1.1-7` 首包瘦身与长列表**（本机）：路由与重组件懒加载（`PostComposer` / `CropEditor` / `VideoEditor` / `PostDetailPage`，以及本轮新增的 `FootprintPage` / `DraftsPage` / `PostEditSheet` 可一并考虑），首包 < 150KB gzip；广场 / 通知 / 评论长列表虚拟滚动。**V1.1 阶段收口：跑完整全量 `pnpm test:e2e`**。
   - 顺手：`design-v1.1-6` M-1（编辑后焦点回「更多」/ `shareRef` 兜底）、M-2（「清空」加撤销）、L-1~L-10；V1.1-6 编辑后 `/search` 缓存旧内容；V1.1-5 负责人项（`/search` 导航高亮、「99+」徽标横滚）。
2. 之后：V1.2 本机 Docker 独立后端（`V1.2-4` 必修 `code-v1.1-5` M-1 游标签名与全文索引，并收口 `code-v1.1-6` L-1~L-5）。

## 未完成与提醒

- 本地提交均未 `git push`，**没有任何远程备份**；是否建私有远程仓库由用户决定（禁止擅自 `git push`）。
- 5173 上仍有一个非本轮启动的 `pnpm dev`（PID 99980），本轮未关闭；E2E 用 5199 不冲突。
- 本轮 T4 子智能体曾因「Not logged in」认证错误中断一次，续跑后完成；若再遇到，提示用户 `/login` 后从断点续。
- 目前无待决阻塞项（付费采购域名 / 服务器前仍按红线逐项确认）。

## 工程与测试长青约定（避免踩坑）

- **`sites/functions/index.ts` 的 `dev` 开关**：始终保持 `dev: false`，切勿把调试开关提交进仓库。
- **Playwright 独占与三档分层**：同一时间只能跑一个 Playwright 进程；跑 E2E 前先确认 `pgrep -fl "[p]laywright test"` 为空（用 `[p]` 写法，避免 pgrep 匹配到等待循环自身）且 `uptime` 负载 `< 25`；本机休眠 / 高负载期间的失败先低负载复跑再判定。常态小里程碑用 `pnpm test:e2e:local <spec>` + `pnpm test:e2e:smoke`；改底座跑 `test:e2e:local`；阶段封版/改站点跑完整 `pnpm test:e2e`。
- **测试与审查配合**：前端改界面期间不让 `qa-engineer` 跑 E2E；前端交付时列出新增/变更的 `data-testid`；成员自测起的 dev 服务与无头浏览器收尾必须关掉；审查临时截图放 `/tmp`，不留在仓库内。
- **WebKit 与平台细节**：WebKit 的 IndexedDB 存 `Blob` 会失败，本机二进制一律存 `ArrayBuffer + mimeType`；WebKit 无 `Notification`（系统横幅走「不支持」分支）；Safari `canvas.toBlob('image/jpeg')` 会带 `APP1/APP13`，上传前走 `stripJpegMetadata`；源码与测试中的不可见字符一律用 `\uXXXX` 转义；`gs-plaza` 库已是 v2，测试里 `indexedDB.open` 不要写死版本号。
- **平台无关红线**：`src/data/`、`src/lib/`、`src/demo/` 严禁引用 React / DOM / `window`，确保 `platform-guard` 单测常绿。
- **命令提醒**：`npx` 会被 `devEngines` 拦截，统一用 `pnpm dlx` / `pnpm exec`；每次收尾汇报严格按 `CLAUDE.md` 负责人职责第 5 条给出五项内容与双工具可复制续跑提示词。
