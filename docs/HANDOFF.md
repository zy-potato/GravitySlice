# HANDOFF.md — 会话交接（每次会话结束前由负责人更新，新会话先读这里）

> 当前接棒：**待新开会话启动 `V1.1-2`（消息中心「互动通知」与楼层直达回复）**（路线 1 第三站）。
> 新会话只需读：`CLAUDE.md` + `docs/COLLABORATION.md` + 本文件 + `docs/STATUS.md` 中 `V1.1-2` 那一行 + `docs/DATA.md §32–§33`（了解正式账号与社交图谱契约）。其他文档按需查章节，不要整份通读。

## 当前位置（2026-11-24，Antigravity 完成 `V1.1-1` 结项）

- **比赛版（M0–M4-1）**：已封版提交并归档至 `docs/archive/`（代码基线 `2a60628`）。
- **`V1.0-2`（账号体系与不可改专属引力号）**：**已完成**（提交 `f3a22f6`，单测 55 文件 1990 passed / 28 skipped，E2E 614 passed / 10 skipped）。
- **`V1.1-1`（个人主页 `/u/:sliceId` 与关注 / 粉丝 / 互关）**：**已完成并二轮双审可合并、四道全绿**！
  - **契约与决策**：`docs/DATA.md §33`（7 个社交图谱接口、`FollowTab` / `PlazaFeedTab`、双层关系正交分层、拉黑全关系双向清零、`VisitorPublic` 4 键与 `PostView` 19 键兼容、`gs.follows` 本机持久化与 `site.ts` 只读降级）；`docs/DECISIONS.md` 追加 V1.1-1 决策记录；`docs/DESIGN.md §11` 补齐视觉与无障碍规范。
  - **数据层与演示层**：`src/data/{store,api,index,site}.ts` 与 `src/demo/{partner,posts}.ts`（新增 `getUserProfile`/`listUserPosts`/`followUser`/`unfollowUser`/`listFollows`/`getSocialCounts`/`getSocialRelations`、`listPosts` 支持 `discover` 衰减热度/`local`/`following` 三流、`block` 与 `importSession`/`mergeGuestIntoAccount` 双向清关注、`purgeDeletedAccount` 彻底清理、`prune` 保护真实访客对固定 ID 演示作者的关注、60/h 关注频控、冷静期拦截、`exportLocalFollows`/`restoreLocalFollows`、12 位演示帖作者 `bio`）。
  - **前端完整界面**：`src/app/profile/`（`UserProfilePage` `/u/:sliceId` 大小写规范化重定向+三项计数+无私信红线+中性不可见态+公开帖子、`FollowListPage` `/u/:sliceId/follows` & `/me/follows` 三 Tab 键盘漫游与就地关注/回关/取关、`FollowPillButton`、`useSocialRelations`、`profilePath`/`profileHelpers`）、`src/components/RelationBadges.tsx`（`BuddyBadge` + `MutualBadge` 分层展示）、广场顶部「发现 / 同城 / 关注」流（`PlazaFilters`/`PlazaPage`/`PostCard` 独立双徽章关系行/`plazaSession` 按 `visitorId` 隔离与登出/切号/拉黑复位）、`PostDetailPage` 作者条与 `PostComments` 44px 作者跳转、`MePage` 三项社交计数与「我的主页」入口、`BuddySections` 互关标识、`gs.follows` 与同机多账号帖子本地持久化。
  - **测试与二轮双审结论**：
    - `pnpm typecheck`：0 错；`pnpm lint`：0 错 0 警告；
    - `pnpm test`：**56 文件 2005 passed / 28 skipped**（新增 `social-graph.contract.test.ts` 15/15、`identity.test.ts` 55 方法全通）；
    - `pnpm test:e2e`：**620 passed / 10 skipped / 0 failed**（含 mobile WebKit + desktop Chromium 新增 `social-graph.spec.ts` 6/6 全通，涵盖三流、双正式账号互关、跨账号不回显、「搭子 + 互关」独立关系行与拉黑双向清零）；
    - 报告与双审结论：`reports/test-v1.1-1.md`、`reviews/code-v1.1-1.md`（二轮复审 **可合并**）、`reviews/design-v1.1-1.md`（二轮复审 **可合并**）。

## 下一步（直接启动 `V1.1-2`）

1. 在新对话中按路线 1 启动 **`V1.1-2`（消息中心「互动通知」与楼层直达回复）**：
   - Antigravity 开工首轮按 `AGENTS.md` + `docs/COLLABORATION.md §5` 并行注册五角色团队；Claude Code 按 `.claude/skills/run-milestone` 推进。
   - 范围：在 `docs/DATA.md §34` 定契约并落地 `local` 内存实现与完整前端界面：
     - `/messages` 重构新增「互动通知」栏目（支持「全部 / 评论与回复 / 赞与收藏 / 新增关注」筛选与未读红点）；
     - 接收新增关注（就地回关）、帖子同感/收藏（同帖高频聚合防刷屏）、一级评论、回复我的、帖子被转成信号通知；
     - 点击通知直达 `/plaza/:postId?comment=:commentId` 并自动滚动高亮目标评论楼层，通知行内支持快捷回复；
     - 支持单项通知免打扰开关、本机持久化与拉黑/删帖/删评联动清理通知；
     - 补齐契约单测 + Playwright E2E + `code-reviewer` & `design-reviewer` 双审可合并 + 四道全绿。
2. `V1.1-2` 完成后，启动 **`V1.0-1`（Mac 起 Docker 搭建 PostgreSQL 16 + PostGIS + Redis 独立后端）**，一次性落地全套表与接口并跑通同一组契约测试。

## 未完成与提醒

- 本地若干提交尚未 `git push`（严守项目红线：未经用户明确同意不 `git push`）。
- **两项待用户后续拍板的架构/托管备选**已登记在 `docs/ARCHITECTURE.md §6` 与 `docs/STATUS.md` 底部（进入 `V1.0-1` / `V1.1-3` 前再定，不影响当前 `V1.1-2` 推进）：① 实时网关/视频 Worker 是否按需拆分 C++20/Go 微服务；② 是否用宿舍 24h Ubuntu 22.04 笔记本 + Docker + Cloudflare Tunnel/`frp` 承接开发与种子内测。
- **`V1.0-1` 独立后端上线前备忘**：
  - `reviews/code-v1.0-2.md` P2-3：公开认证接口禁止普通用户自传 `adminReservedSliceId`（仅服务端管理员脚本/管理鉴权开放）；
  - `reviews/code-v1.1-1.md` P2-2：`followUser` 目前对不存在目标抛 `not_found`、对双向拉黑抛 `forbidden`（严格对齐 `DATA §33.3`），进入 `V1.0-1` 前可由负责人拍板是否统一为同一防探测报错口径；
  - `V2.0-1` 多端抽离 `packages/core` 时注意 `globalThis.crypto.getRandomValues` 在老旧 RN/小程序环境需提供 polyfill 或注入 `randomInt`。

## 工程与测试长青约定（避免踩坑）

- **`sites/functions/index.ts` 的 `dev` 开关**：始终保持 `dev: false`，切勿把调试开关提交进仓库。
- **Playwright 独占与负载检查**：同一时间只能跑一个 Playwright 进程；E2E 占用 5199（local）、5198（site 前端）、5197（假后端）。跑全量 E2E 前先确认 `pgrep -f "playwright test"` 为空且 `uptime` 负载 `< 25`（机器休眠或高负载下的超时不作数）。
- **测试与审查配合**：前端改界面期间不让 `qa-engineer` 跑 E2E；前端交付时列出新增/变更的 `data-testid`；自测截图放 scratchpad，不进 `reports/`；性能报告只按当天日期新建（`GS_REPORT_DATE=<今天>`），不覆盖旧报告。
- **WebKit 与平台细节**：WebKit 的 IndexedDB 存 `Blob` 会失败，本机二进制一律存 `ArrayBuffer + mimeType`；Safari `canvas.toBlob('image/jpeg')` 会带 `APP1/APP13`，上传前走 `stripJpegMetadata`；源码与测试中的不可见字符一律用 `\uXXXX` 转义。
- **平台无关红线**：`src/data/`、`src/lib/`、`src/demo/` 严禁引用 React / DOM / `window`，确保 `platform-guard` 单测常绿。
- **命令提醒**：`npx` 会被 `devEngines` 拦截，统一用 `pnpm dlx` / `pnpm exec`；每次任务/里程碑收尾必须按 `CLAUDE.md` 负责人职责第 5 条汇报（含完成了什么、验收结果、下一步、Antigravity 与 Claude Code 新对话续跑提示词）。
