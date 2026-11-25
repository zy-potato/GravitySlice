# HANDOFF.md — 会话交接（每次会话结束前由负责人更新，新会话先读这里）

> 当前接棒：**待新开会话启动 `V1.1-6`（草稿箱、限时编辑与创作者足迹）**。
> 新会话只需读：`CLAUDE.md` + `docs/COLLABORATION.md` + 本文件 + `docs/STATUS.md` 中 `V1.1-6` 那一行与「遗留小项」+ `docs/ROADMAP.md` 模块 4 第 2、3 点（草稿箱与编辑、创作者反馈与轻量足迹）。其他文档按需查章节，不要整份通读。

## 当前位置（2026-11-25，Claude Code 完成 `V1.1-5` 收尾交付）

- **已完成**：比赛版（`2a60628`）→ `V1.0-2` 账号与引力号（`f3a22f6`）→ `V1.1-1` 主页与关注（`9bdcbad`）→ `V1.1-2` 互动通知（`0615c0b`）→ `V1.1-3` 文字私信（`82bf729`）→ `V1.1-4` 隐私与安全中心（`5c606ac`）→ **`V1.1-5` 搜索**（契约 `docs/DATA.md §37`，默认值见 `docs/DECISIONS.md` 2026-11-25 两条）：
  - **数据层**（`src/lib/searchText.ts` 新、`src/data/{store,api,index,site}.ts`、`src/demo/partner.ts`）：`searchPosts`（`DataApi` 77 → 78 方法）——标题 + 正文多词 AND、相关度三档 / 最新、切片筛选、不限城市；可见性复用 `canSeePost` 并排除冷静期 / 已删作者（本人帖可见）；游标绑定查询键；首页扣次、每分钟 20 次、与用户搜索分桶；生命周期清理；`site.ts` 空结果降级。`STRIPPED_CHARS` 移到 `src/lib/searchText.ts` 共用。
  - **界面**（`src/app/search/{SearchPage,searchSession,UserHitRow}.tsx/ts` 新，`App.tsx`、`storage.ts`、`nearby/NearbyPage.tsx`、`plaza/{PlazaPage,PlazaFilters,PostDetailPage}.tsx`、`shell/AppRoot.tsx` 等）：广场顶栏入口 → `/search`（综合 / 帖子 / 用户，只在提交时搜，会话缓存与滚动还原）；附近页档内关键词筛选（只过滤当前已返回列表，不发请求、不落盘）；搜索历史 `gs.searchHistory.<visitorId>`（最多 10 条、单删 / 清空、注销清理、按账号隔离）；拉黑 / 关注变化作废搜索缓存（`search-stale`，不自动重搜）。
  - **顺手收口遗留**：`code-v1.1-4` L-1（`dmFilter`）/ L-3（解除拉黑 `await`）、`design-v1.1-4` L-1~L-4、`design-v1.1-3` L-5；`code-v1.1-4` L-2 推迟到 `V1.2-4`。
- **V1.1-5 验收与审查结论**：
  - `pnpm typecheck` 0 错、`pnpm lint` 0 错、`pnpm test` 62 组 **2143 过 / 28 跳**（新增 `search.contract.test.ts` 33 条、`dmFilter` L-1 回归）。
  - 三档分级 E2E：新增 `tests/e2e/search.spec.ts` **12/12 过**（含 H-1 回归、D-1 极端 emoji 修复后复跑）；受影响 `test:e2e:local`（plaza / plaza-controls / plaza-entry / privacy / notifications / dm / respond / emit-signal）**167 过 / 3 跳**；`pnpm test:e2e:smoke` **58/58 过**（负责人收尾亲跑）。报告 `reports/test-v1.1-5.md`。
  - `code-reviewer`（`reviews/code-v1.1-5.md`）首轮 1 高（H-1：拉黑后回退 `/search` 从缓存还原被拉黑作者）→ 单轮返工后**复审通过**；`design-reviewer`（`reviews/design-v1.1-5.md`）**通过**（0 高 1 中 2 低）。中 / 低项已记入 `docs/STATUS.md`「遗留小项」。

## 下一步（直接启动 `V1.1-6`）

1. **`V1.1-6` 草稿箱、限时编辑与创作者足迹**（本机 `local`；STATUS 预设审查为 `design`，开工对齐时按改动再定档）：多篇草稿本机保存；已发帖 24 小时内可改文字 / 话题并标「已编辑」；帖子浏览数与「促成 N 次线下局」；「我的」组局足迹与轻量成就（无排行、无连签）。开工前需先在 `docs/DATA.md` 定 §38 契约，数据结构变化（草稿、编辑记录、浏览数）先向用户确认默认值。
   - 顺手核查「遗留小项」中标 `V1.1-6` 的：`code-v1.1-5` L-1/L-2/L-4/L-5、`design-v1.1-5` M-1/L-1/L-2、补 `docs/DESIGN.md` 搜索页与附近筛选规范。
2. 之后：`V1.1-7` 首包瘦身与长列表（顺带 `/search` 时导航高亮等底座改动；**大版本阶段封版，跑完整全量 `pnpm test:e2e`**）→ V1.2 本机 Docker 独立后端（`V1.2-4` 必修 `code-v1.1-5` M-1 游标签名与全文索引）。

## 未完成与提醒

- 本地提交均未 `git push`，**也没有任何远程备份**；是否建私有远程仓库与推送由用户决定（禁止擅自 `git push`）。
- 设计审查时发现 5173 上有一个并非本轮成员启动的 `pnpm dev`（当时 PID 99980），本轮未关闭；跑 E2E 不冲突（E2E 用 5199）。
- 目前无待决阻塞项（付费采购域名 / 服务器前仍按红线逐项确认）。

## 工程与测试长青约定（避免踩坑）

- **`sites/functions/index.ts` 的 `dev` 开关**：始终保持 `dev: false`，切勿把调试开关提交进仓库。
- **Playwright 独占与三档分层**：同一时间只能跑一个 Playwright 进程；跑 E2E 前先确认 `pgrep -f "playwright test"` 为空且 `uptime` 负载 `< 25`。常态小里程碑用 `pnpm test:e2e:local <spec>` + `pnpm test:e2e:smoke`；改底座跑 `pnpm test:e2e:local`；阶段封版/改站点跑完整 `pnpm test:e2e`。
- **测试与审查配合**：前端改界面期间不让 `qa-engineer` 跑 E2E；前端交付时列出新增/变更的 `data-testid`；审查临时截图放 `/tmp`，不留在仓库内。
- **WebKit 与平台细节**：WebKit 的 IndexedDB 存 `Blob` 会失败，本机二进制一律存 `ArrayBuffer + mimeType`；Safari `canvas.toBlob('image/jpeg')` 会带 `APP1/APP13`，上传前走 `stripJpegMetadata`；源码与测试中的不可见字符一律用 `\uXXXX` 转义。
- **平台无关红线**：`src/data/`、`src/lib/`、`src/demo/` 严禁引用 React / DOM / `window`，确保 `platform-guard` 单测常绿。
- **命令提醒**：`npx` 会被 `devEngines` 拦截，统一用 `pnpm dlx` / `pnpm exec`；每次收尾汇报严格按 `CLAUDE.md` 负责人职责第 5 条给出五项内容与双工具可复制续跑提示词。
