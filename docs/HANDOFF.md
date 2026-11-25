# HANDOFF.md — 会话交接（每次会话结束前由负责人更新，新会话先读这里）

> 当前接棒：**待新开会话启动 `V1.1-5`（搜索：广场帖子/话题搜索 + 用户搜索联动 + 附近信号档内筛选）**。
> 新会话只需读：`CLAUDE.md` + `docs/COLLABORATION.md` + 本文件 + `docs/STATUS.md` 中 `V1.1-5` 那一行与「遗留小项」+ `docs/ROADMAP.md` 模块 4 搜索章节 + `docs/DATA.md §36`（已落地 `searchUsers` 契约，可直接复用）。其他文档按需查章节，不要整份通读。

## 当前位置（2026-11-25，Antigravity 完成 `V1.1-4` 收尾交付）

- **已完成**：比赛版（`2a60628`）→ `V1.0-2` 账号与引力号（`f3a22f6`）→ `V1.1-1` 个人主页与关注 / 粉丝 / 互关（`9bdcbad`）→ `V1.1-2` 互动通知与楼层直达回复（`0615c0b`）→ `V1.1-3` 文字私信与消息请求梯度（`82bf729`）→ **`V1.1-4` 隐私与安全中心 + 用户昵称搜索**：
  - **契约与核心数据层**（`docs/DATA.md §36`、`src/data/{store,api,index,site}.ts`、`src/demo/partner.ts`、`src/lib/dmFilter.ts`）：新增 `unblock`、`listBlockedUsers`、`getPrivacySettings`、`setPrivacySettings`、`searchUsers` 五个接口（`DataApi` 72 → 77 方法）；`UserProfileView.followListsHidden` 与 `FollowPage.hidden`（防拉黑探测口径）；`searchUsers` 支持引力号精确直达（无视昵称隐藏）与昵称子串搜索（尊重 `hideFromNicknameSearch`、排除双向拉黑/冷静期/本人、五元全序游标分页、60s 20 次限频）；`PrivacySettings` 导出/导入、游客合并逻辑或继承、注销与 `prune` 清理；`site.ts` 安全只读降级（零 `localStorage`）。
  - **前端界面与本机持久化**（`src/app/me/{PrivacySettingsPage,FindBySliceId,AccountSecuritySection}.tsx`、`src/app/profile/{UserProfilePage,FollowListPage}.tsx`、`src/app/{App,storage}.ts(x)`、`src/app/plaza/localPosts.ts`、`src/app/shell/{SafetyDrawer,useDmUnread}.ts(x)`、`src/components/{SafetySheet,AppToaster}.tsx`、`src/app/messages/{DmRoomPage,DmListPanel,NotificationRow}.tsx`）：`/me/privacy` 隐私与安全中心（私信请求策略三档、隐藏关注/粉丝列表、不允许通过昵称搜到我、黑名单查看与二次确认解除拉黑）；`/me`「找人」升级为「按昵称或引力号找人」；他人主页保留计数与隐藏提示、`/follows` 隐藏空态；`gs.privacy.<visitorId>` 持久化与同机多账号恢复；`SafetySheet` `local` 模式更新为可解除文案（`site` 模式维持不可撤销）。
  - **顺手清理 `V1.1-2` / `V1.1-3` 遗留**：`reviews/code-v1.1-2.md` L-2（`importNotifications` 过滤拉黑 actor 并豁免 `conversion`）；`reviews/code-v1.1-3.md` M-1/M-2（`dmFilter` 边界）、L-1~L-3、L-4（`isRequest` 强校验与合并后 `promoteTrustedDmBetween`）；`reviews/design-v1.1-3.md` M-1 与 L-1~L-4；另于 R1 返工收口 H-1（`localPosts.ts` `restorePrivacyFor` 幂等守卫与 `migrateLocalVisitorData` 逻辑或兜底）并补回归单测。
- **V1.1-4 验收与审查结论**：
  - `pnpm typecheck` 0 错、`pnpm lint` 0 错、`pnpm test` 61 组 **2107 过 / 28 跳**（含 `privacy.contract.test.ts` 18/18、`dmFilter.test.ts` 13/13、`identity.test.ts` 23/23、`platform-guard.test.ts` 5/5）。
  - 负责人收尾三档分级 E2E（主机负载 2.07）：定向 `test:e2e:local`（`privacy` / `notifications` / `buddy` / `plaza-marks` / `social-graph` / `dm`）**66/66 过**，核心冒烟 `pnpm test:e2e:smoke` **58/58 过**（`reports/test-v1.1-4.md`）。
  - `code-reviewer`（`reviews/code-v1.1-4.md`）首轮检出 1 高（H-1）3 低，单轮定向返工后**复审通过（可合并）**；`design-reviewer`（`reviews/design-v1.1-4.md`）**通过（可合并）**（0 高 0 中 4 低）。本轮新检出 7 项低严重度小项已记入 `docs/STATUS.md`「遗留小项」。

## 下一步（直接启动 `V1.1-5`）

1. **`V1.1-5` 搜索**（本机 `local` 模式；风险档位建议 **常规偏高 / 高**——涉及搜索频控、隐私隐藏边界与新搜索界面，建议 `code + design` 双审）：
   - **目标范围**：
     - **广场搜索**：按关键词搜帖子标题 / 正文 / 话题标签（尊重双向拉黑、举报隐藏与帖子可见性）；
     - **用户搜索联动**：直接复用 `V1.1-4` 已交付的 `data.searchUsers`（引力号精确 + 昵称模糊、尊重 `hideFromNicknameSearch` 与 20/min 频控），纳入统一搜索页「综合 / 帖子 / 用户」或分组视图；
     - **附近信号档内筛选**：仅在现有距离档（当前原点 + 半径）内按关键词 / 切片筛选，**严禁做全城或全网信号搜索**（位置隐私红线，防追踪行踪）；
     - **搜索历史**：仅存本机（`gs.searchHistory`），支持单条删除与一键清空，绝不存坐标或敏感凭证。
   - **顺手核查 `docs/STATUS.md`「遗留小项」**中标为 `V1.1-5` 的低严重度微项：`reviews/code-v1.1-4.md` L-1~L-3、`reviews/design-v1.1-4.md` L-1~L-4（以及可选 `design-v1.1-3` L-5）。
2. 之后按 `docs/STATUS.md` 顺序：`V1.1-6` 草稿箱、限时编辑与创作者足迹 → `V1.1-7` 首包瘦身与长列表（**大版本阶段封版，跑完整全量 `pnpm test:e2e`**）→ V1.2 本机 Docker 独立后端。

## 未完成与提醒

- 本地提交均未 `git push`，**也没有任何远程备份**；是否建私有远程仓库与推送由用户决定（禁止擅自 `git push`）。
- 2026-11-25 已拍板架构决策：`V1.2-5` 实时网关与 `V1.2-6` 视频 Worker 采用 **C++20** 独立微服务（禁服务器上编译、视频单并发）；`V1.3-1` 内测采用 **香港 2C2G 云服务器月付过渡**（待备案就绪零改写迁回阿里云大陆；详见 `docs/ARCHITECTURE.md §5 & §6`）。目前无待决阻塞项（付费采购域名/服务器前仍按红线再逐项确认）。

## 工程与测试长青约定（避免踩坑）

- **`sites/functions/index.ts` 的 `dev` 开关**：始终保持 `dev: false`，切勿把调试开关提交进仓库。
- **Playwright 独占与三档分层**：同一时间只能跑一个 Playwright 进程；跑 E2E 前先确认 `pgrep -f "playwright test"` 为空且 `uptime` 负载 `< 25`。常态小里程碑用 `pnpm test:e2e:local <spec>` + `pnpm test:e2e:smoke`；改底座跑 `pnpm test:e2e:local`；阶段封版/改站点跑完整 `pnpm test:e2e`。
- **测试与审查配合**：前端改界面期间不让 `qa-engineer` 跑 E2E；前端交付时列出新增/变更的 `data-testid`；审查临时截图放 `/tmp`，不留在仓库内。
- **WebKit 与平台细节**：WebKit 的 IndexedDB 存 `Blob` 会失败，本机二进制一律存 `ArrayBuffer + mimeType`；Safari `canvas.toBlob('image/jpeg')` 会带 `APP1/APP13`，上传前走 `stripJpegMetadata`；源码与测试中的不可见字符一律用 `\uXXXX` 转义。
- **平台无关红线**：`src/data/`、`src/lib/`、`src/demo/` 严禁引用 React / DOM / `window`，确保 `platform-guard` 单测常绿。
- **命令提醒**：`npx` 会被 `devEngines` 拦截，统一用 `pnpm dlx` / `pnpm exec`；每次收尾汇报严格按 `CLAUDE.md` 负责人职责第 5 条给出五项内容与双工具可复制续跑提示词。
