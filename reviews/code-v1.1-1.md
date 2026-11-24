# V1.1-1 代码审查报告（个人主页 `/u/:sliceId` 与关注 / 粉丝 / 互关）

- **审查对象**：工作区当前全量改动（相对 `HEAD` 共 29 个修改文件 + 新增 `src/components/RelationBadges.tsx`、`src/app/profile/{UserProfilePage,FollowListPage,FollowPillButton,useSocialRelations,profilePath}.ts(x)`、`tests/unit/social-graph.contract.test.ts`、`tests/e2e/social-graph.spec.ts`、`reports/test-v1.1-1.md`）
- **审查基准**：`CLAUDE.md`、`docs/DATA.md §32–§33`、`docs/DECISIONS.md`、`docs/DESIGN.md §11`
- **审查日期**：2026-11-24
- **审查员**：`code-reviewer`（独立对抗式审查）
- **实测验证**：
  - `pnpm typecheck` (`tsc --noEmit`)：通过（0 错误）
  - `pnpm lint` (`eslint .`)：通过（0 错误 0 警告）
  - `pnpm test` (`vitest run --passWithNoTests`)：56 个测试文件、2005 通过 / 28 跳过（含 `social-graph.contract.test.ts` 15/15 与 `platform-guard.test.ts` 5/5）
  - E2E 基准参考 `reports/test-v1.1-1.md`（QA 实跑 `pnpm test:e2e` 620 通过 / 10 跳过；本轮审查未重跑 Playwright）

---

## 最终结论：**可合并**（经第二轮独立复审签发）

- **第一轮结论（2026-11-24）**：需修改（0 个 P0、1 个 P1、5 个 P2）。
- **第二轮复审结论（2026-11-24）**：**可合并**——第一轮阻塞项 **P1-1** 以及本轮可收口的 **P2-1 / P2-3 / P2-4（前端部分）/ P2-5** 均已彻底闭环，并由新增 E2E 回归用例验证通过；无新增安全、隐私、一致性或类型隐患。余下 `P2-2`（`followUser` `not_found` vs `forbidden` 口径，当前严格符合 `DATA.md §33.3`）与 `P2-4`（`site.ts` `'me'`/未校 `viewerId` 的历史站点只读降级细微差异）作为 `V1.0-1` 备忘保留，不阻塞当前合并。

---

## 一、阻塞项清单（P0 / P1）

> 本次未发现 P0 级别阻断（零精确坐标泄露、零明文凭证/验证码泄露、零陌生人私信入口、`platform-guard` 全绿、`sites/functions/index.ts` 保持 `dev: false`、`.claude/` 未被修改）。

### [P1-1] `plazaSession` 模块级缓存未按 `visitorId` 隔离且未在退出/切号/注销/拉黑时清理，同标签页切号会回显上一账号的「关注流」与筛选态

- **文件与行号**：
  - `src/app/plaza/plazaSession.ts:21–39`
  - `src/app/plaza/PlazaPage.tsx:75–98, 115–123`
  - `src/app/shell/AppRoot.tsx:142–154, 244–250, 261–269, 274–298, 300–309`
- **问题详情**：
  1. `plazaSession` 是模块级单例，保存着 `filters`（含新增的 `tab: 'following'`）、`cityTouched`、`lastList` 与 `returnTo`；其中 `listKey(filters, demoHidden)`（`plazaSession.ts:35–39`）仅拼接 `tab | cityKey | slice | sortKey | demo`，**不包含 `visitorId`**。
  2. `AppRoot.tsx` 在以下 5 处身份切换或拉黑路径均未清理 `plazaSession`：`logoutAccount`（`300–309`）、`switchAccountSession`（`274–298`）、`refreshAccount` 检测到注销完成（`261–269`）、`onUnauthorized`（`142–153`）、`notifyBlocked`（`244–250`）。
  3. **实测链路（同标签页多账号切换）**：
     - 账号 A 在广场切到「关注」流（`tab: 'following'`），`plazaSession.lastList` 缓存了 `{ key: 'following|-|*|auto|demo', items: [A 关注作者的帖子] }`；
     - A 退出登录（或切号登录 B）后，B 打开 `/plaza`：`PlazaPage.tsx:75–98` 立即复用 `plazaSession.filters` 停留在「关注」Tab，并因 `plazaSession.lastList.key === key` 同步将 `feed` 初始化为 `{ status: 'ready', items: plazaSession.lastList.items }`；
     - 由于 `PlazaPage.tsx:115` 需异步等待 `restoreLocalPostsOnce(B)`（内部打开/读取 IndexedDB `openPlazaDb()`）后才调 `data.listPosts(B, ...)`，B 在异步恢复窗口期会在界面上看到 **A 的个人关注流帖子**（可间接暴露 A 关注了谁，甚至包含 B 已拉黑作者的帖子）。
  4. 同理，若用户在「附近」或「接头房间」的 `SafetyDrawer` 中拉黑某人，仅 `UserProfilePage.tsx:553` 与 `PostDetailPage.tsx:821, 840` 手动过滤了 `plazaSession.lastList`，`AppRoot.notifyBlocked` 未统一清理，切回 `/plaza` 时亦会短暂闪现被拉黑用户的旧缓存帖。
- **修复建议**：
  1. 在 `src/app/plaza/plazaSession.ts` 导出 `resetPlazaSession(options?: { keepFilters?: boolean })`（清 `lastList = null`、`returnTo = null`，登出/切号/注销时连同 `filters = null`、`cityTouched = false` 一并复位），并可让 `listKey` 纳入 `visitorId` 做双保险（需同步更新 `PlazaPage.tsx` 与 `UserProfilePage.tsx:198` / `FollowListPage.tsx:199` / `PostDetailPage.tsx:326` 的 `lastList.key` 判断，或直接让 `resetPlazaSession` 负责清缓存、`lastList` 显式带 `visitorId` 字段校验）。
  2. 在 `AppRoot.tsx` 的 `logoutAccount`、`switchAccountSession`（当 `result.account.id !== visitorId` 时）、`refreshAccount`（`!latest` 分支）与 `onUnauthorized` 中调用 `resetPlazaSession()`；在 `notifyBlocked` 中将 `plazaSession.lastList = null`（与 `UserProfilePage`/`PostDetailPage` 的关注流失效做法一致）。

---

## 二、非阻塞建议（P2）

### [P2-1] `FollowListPage.handleLoadMore` 未校验当前 `activeTab`，异步加载更多期间切换 Tab 会将旧 Tab 第 2 页数据或报错写入新 Tab

- **文件与行号**：`src/app/profile/FollowListPage.tsx:224–251`
- **说明**：
  - `handleLoadMore` 在发起请求前记录了 `const tab = activeTab` 与 `const targetId = state.profile.visitor.id`，但回调 `setState`（`232–249`）仅检查了 `prev.status !== 'ready' || prev.profile.visitor.id !== targetId`，未检查当前 `activeTab` 是否仍等于发出请求时的 `tab`（同一用户主页下切 Tab 时 `visitor.id` 不变）。
  - 当前 `local` 模式为同步内存返回几乎不会触发；但进入 `V1.0-1` 异步 HTTP 后端后，若用户点「加载更多」后在响应返回前切到另一 Tab，可能将上一 Tab 的分页条目或 `moreError` 污染到新 Tab。建议在 `ListState`（`status: 'ready'`）中记录 `tab: FollowTab`，并在 `handleLoadMore` 的成功与失败分支同时校验 `prev.tab === tab`（或在切换 `activeTab` 时通过 ref 序号作废在途 `loadMore`）。

### [P2-2] `followUser` 对「目标不存在」与「任一方向拉黑」返回不同错误码，存在弱防探测差异（契约备忘）

- **文件与行号**：`src/data/store.ts:4990–4995`（对应 `docs/DATA.md §33.1, §33.3`）
- **说明**：
  - `getUserProfile`、`listUserPosts`、`listFollows`、`getSocialCounts`、`getSocialRelations` 与 `unfollowUser` 对「目标不存在」与「双方拉黑」均返回完全一致的结果（`null` / 空 / `0` / 全 `false`），彻底隐藏拉黑事实。
  - 唯独 `followUser` 按 `docs/DATA.md §33.3` 先检查 `!visitors.has(targetVisitorId)` 抛 `not_found`（`'用户不存在'`），再检查 `isBlocked(viewerId, targetVisitorId)` 抛 `forbidden`（`'暂时无法关注该用户'`）。对于已持有对方 `visitorId`（拉黑前帖子/评论可见）的探测者，可通过 `not_found` vs `forbidden` 区分「对方已注销/不存在」与「对方存在且拉黑了自己」（参考同文件 `createComment`/`getMeetRoomById` 均统一为不可区分口径）。
  - 因当前代码严格遵守 `docs/DATA.md §33.3` 且有契约单测断言，本轮不作为缺陷阻塞；建议进入 `V1.0-1` 真实服务端上线前由负责人拍板是否将两者统一口径。

### [P2-3] 本机多账号同设备下，离线过期注销账号在 `gs.follows` 与 IndexedDB 中的残留边/帖清理可更彻底

- **文件与行号**：
  - `src/data/store.ts:5275–5281, 5334–5377`
  - `src/app/plaza/localPosts.ts:241–276`
- **说明**：
  - 若账号 A 在本机提交注销后登出、7 天冷却期满后由另一账号 B 使用本机：`importAccounts`（`store.ts:5275–5281`）正确跳过了已到期账号 A（`localPosts.ts` 的 `ensureLocalViewer(A)` 亦不会复活 A），且 `isVisibleFollowPeer` 因 `!visitors.has(A)` 保证 `SocialCounts` 与 `listFollows` 100% 一致不露 A。
  - 但 `importFollows`（`5356–5377`）仍会导入旧 `gs.follows` 中涉及 A 的边并在 `exportFollows` 时持续写回（占用 `STORED_FOLLOWS_MAX = 1000` 配额），直到 A 自己尝试登录触发 `cleanupCompletedAccountDeletion` 或 B 主动覆盖 `gs.accounts`。若在 `bootstrapLocalAccounts` 发现 `importAccounts` 淘汰了过期注销账号时顺带清理其本地存储/IndexedDB 痕迹，可进一步避免死数据长期驻留。

### [P2-4] `site.ts` 的 `getUserProfile` 对 `'me'` 与非法 `viewerId` 口径与 `local` 略异，且大小写引力号重定向在异步后端下会二次拉取

- **文件与行号**：
  - `src/data/site.ts:940–963`（及 `tests/support/site-impl.ts:485–507`）
  - `src/app/profile/UserProfilePage.tsx:93–95, 118–120`
  - `src/app/profile/FollowListPage.tsx:98–100, 123–125`
- **说明**：
  1. `site.ts:943` 直接调 `api.getVisitor(trimmed)`，而站点路由 `sites/functions/routes.mjs:1611` 会将 `id === 'me'` 解析为当前用户自身，`local` 模式则仅接受真实 `visitorId` 或 `sliceId`（对 `'me'` 返回 `null`）；此外 `site.ts` 查演示访客时未校验 `viewerId` 是否合法。
  2. 在 `UserProfilePage` 与 `FollowListPage` 访问小写路径 `/u/xl12345678` 时，首轮 `load()` 完成后执行 `navigate(..., { replace: true })` 会改变 `rawHandle` 再次触发 `useEffect` 二次拉数（且在 `V1.0-1` 慢网 >300ms 时 `slow` 定时器可能把已加载画面闪回骨架）。可在 `FollowListPage.tsx:124` 复用 `userFollowsPath`，并在进入路由前就地规范化合法引力号大小写或避免重设已就绪状态为骨架。

### [P2-5] `useSocialRelations` 切号/失败时保留旧 Map，以及多处小型页面工具函数重复

- **文件与行号**：
  - `src/app/profile/useSocialRelations.ts:30–59`
  - `src/app/profile/UserProfilePage.tsx:56–63, 98–102`
  - `src/app/profile/FollowListPage.tsx:52–64, 103–107`
  - `src/app/me/MePage.tsx:88–98`
- **说明**：
  - `useSocialRelations` 在 `visitorId` 切换（同一页面未卸载的 `switchAccountSession`）或请求 reject 时，在下次成功返回前会继续返回上一份 `relations` Map；建议记录状态所属 `(visitorId, idsKey, depsTick)` 避免跨身份短暂沿用旧徽章。
  - `canHistoryBack` 在 `UserProfilePage.tsx:60` 与 `FollowListPage.tsx:61` 重复；`reasonOf` 在 4 个页面重复；`restoreLocalPostsOnce + syncDemo + syncDemoPosts` 预热序列在 `MePage.tsx`、`UserProfilePage.tsx`、`FollowListPage.tsx` 重复。可适度抽为共享 helper 减少维护漂移。

---

## 三、分维度审计明细

| 审查维度 | 核查项 | 结果 | 依据与说明 |
| --- | --- | --- | --- |
| **1. 隐私与安全红线** | 零精确坐标 & 零明文凭证（视图 / `gs.follows` / `localPosts` / 文案） | **通过** | `ViewsContainNoCoordinates` 与 `ViewsContainNoRawCredentials`（`src/data/store.ts:768–820`）覆盖全部 7 个新结构；`gs.follows` 仅含 `(followerId, followeeId, createdAt)`；`src/` 下新增代码无 `console.*` 与敏感字段 |
| | 拉黑双向全关系清零与防探测 | **通过（含 P2-2 备忘）** | `block(A, B)`（`store.ts:3616–3633`）与 `importSession`（`4102–4103`）调用 `dropFollowPair` + `dropBuddyPair`；`getUserProfile` 返回 `null`、`listUserPosts` 空页、`listFollows` 空页、`getSocialCounts` 全 0、`getSocialRelations` 全 `false`；页面 `profile-missing` / `follows-missing` 不含「拉黑」字样 |
| | 陌生人私信红线 | **通过** | 已全量检索 `src/app/profile/**`、`src/components/RelationBadges.tsx`、`src/data/**`：零陌生人私信入口与接口 |
| **2. 数据一致性与边界** | `SocialCounts` 与 `listFollows(...).total` 恒等性 | **通过** | `computeSocialCounts`（`2563–2583`）与 `collectFollowPeers`（`2526–2561`）共用 `isVisibleFollowPeer(viewerId, targetVisitorId, otherId)`，同口径剔除拉黑（含第三方观察者与目标之间的双向拉黑）及不在内存访客（如 `prune` 后的演示用户） |
| | 游客合并、7 天注销、`prune`、多账号本地持久化 | **通过（含 P1-1, P2-3）** | `mergeGuestIntoAccount`（`2153–2176, 2370–2391`）先合拉黑再合关注、剔除自关注、保留较早时间并清游客频控；`purgeDeletedAccount`（`1965–1968`）彻底清除关注边与频控；`prune`（`5414–5419`）保留真实访客对固定 ID 演示作者的关注；`localPosts.ts:241–276` 同步恢复本机其他已注册账号的帖子且不复活过期注销账号；**但 `plazaSession` 需按 P1-1 修复跨账号缓存隔离** |
| | `followUser` 频控、幂等、冷静期 & `restoreLocalFollows` 防御 | **通过** | `followUser`（`4981–5016`）在 `pending_deletion` 拦截、自关注拦截、已关注幂等不耗 60/h 配额、`unfollowUser` 不耗配额；`restoreLocalFollows` / `importFollows`（`index.ts:492–509`, `store.ts:5356–5377`）严格校验长度、非自关注、禁用 `demo-` 发起方、严格 ISO 与 `<= now + 24h`、截断 1000 条 |
| | 游标分页（`listUserPosts` / `listFollows`）稳定性 | **通过（含 P2-1）** | `compareTopLevel`（`1413–1415`）+ `pageAfter`（`1423–1434`）按 `createdAtMs DESC, id ASC` 严格过滤，即使上页末条在翻页期间被删/取关仍不重不漏；`FollowListPage` 异步切换 Tab 的 `loadMore` 建议按 P2-1 加固 |
| | `listPosts` 三流 & `site.ts` 降级 | **通过（含 P2-4）** | `local` / `discover`（衰减综合热度公式）/ `following` 精确符合 `DATA §33.3`；`site.ts`（`714–732, 939–986`）与 `tests/support/site-impl.ts` 严格对齐 `DATA §33.5` |
| **3. 工程与守卫** | `platform-guard`、`dev: false`、`.claude/`、TS 严格类型 | **通过（含 P2-5）** | `platform-guard.test.ts` 5/5 通过；`sites/functions/index.ts:17` 保持 `dev: false`；`git diff .claude/` 为空；`tsc --noEmit` 与 `eslint .` 均 0 错误 0 警告 |


---

## 四、第二轮独立代码复审记录（2026-11-24）

- **复审范围**：返工修复涉及的全部文件（`src/app/plaza/plazaSession.ts`、`src/app/plaza/PlazaPage.tsx`、`src/app/plaza/PostDetailPage.tsx`、`src/app/shell/AppRoot.tsx`、`src/app/shell/identity.ts`、`src/app/profile/UserProfilePage.tsx`、`src/app/profile/FollowListPage.tsx`、`src/app/profile/useSocialRelations.ts`、`src/app/profile/profileHelpers.ts`、`src/app/me/MePage.tsx`、`tests/e2e/social-graph.spec.ts`）。
- **复审实测验证**：
  - `pnpm typecheck` (`tsc --noEmit`)：PASS（0 错误）
  - `pnpm lint` (`eslint .`)：PASS（0 错误 0 警告）
  - `pnpm test` (`vitest run --passWithNoTests`)：PASS（56/56 文件，2005 passed / 28 skipped，耗时 9.16s）
  - E2E 回归引用 `reports/test-v1.1-1.md`（修复后重跑全量 E2E 含 `social-graph.spec.ts` 6/6 passed，`site-plaza.spec.ts` 独立复跑 16/16 passed）
  - 红线复核：`sites/functions/index.ts:17` 保持 `dev: false`，`git diff .claude/` 为空，平台守卫 `platform-guard.test.ts` 5/5 通过。

### 逐项复核结果

| 编号 | 修复内容与精确位置 | 复审状态 |
| --- | --- | --- |
| **P1-1** | `src/app/plaza/plazaSession.ts:25, 35–56` 为 `lastList` 增加 `tab` 字段、为 `listKey` 纳入 `visitorId`，导出 `resetPlazaSession(options?)` 与 `invalidateFollowingCache()`；`src/app/plaza/PlazaPage.tsx:91, 128` 同步使用带 `visitorId` 的 `key`；`src/app/shell/AppRoot.tsx:147, 249, 267, 283–285, 310, 448` 在 401 失效、注销完成、跨账号切换、退出登录、首屏登录及 `notifyBlocked`（`keepFilters: true`）全部清理 `plazaSession`；`PostDetailPage.tsx:325`、`UserProfilePage.tsx:209`、`FollowListPage.tsx:229` 统一调用 `invalidateFollowingCache()`；`tests/e2e/social-graph.spec.ts:244–250` 与 `492–500` 补充同标签页切号与拉黑后广场回归验证 | **已闭环** |
| **P2-1** | `src/app/profile/FollowListPage.tsx:39, 146, 252–281` 在 `ListState['ready']` 记录 `tab`，`handleLoadMore` 入口校验 `state.tab !== activeTab` 且成功/失败回调同时校验 `prev.profile.visitor.id !== targetId \|\| prev.tab !== tab`，彻底阻断异步分页切 Tab 串页 | **已闭环** |
| **P2-3** | `src/app/shell/identity.ts:51–90` 在 `bootstrapLocalAccounts` 检测除当前可恢复账号（留给 `restoreVisitor` 展示注销完成提示）外的已到期注销账号，清理头像媒体与 `purgeDeletedVisitorLocalData`、写回活跃 `gs.accounts` 并过滤写回 `gs.follows` | **已闭环** |
| **P2-4（前端）** | `src/app/profile/UserProfilePage.tsx:79–98, 123–131` 与 `src/app/profile/FollowListPage.tsx:83–109, 134–143` 引入 `canonicalSkipRef` / `canonicalRedirectRef` 跳过规范大写重定向后的重复拉数与骨架闪烁，且 `FollowListPage.tsx:142` 复用 `userFollowsPath`（`site.ts` `'me'`/未校 `viewerId` 差异留作 `V1.0-1` 备忘） | **已闭环（前端部分）** |
| **P2-5** | `src/app/profile/useSocialRelations.ts:16–65` 将状态绑定 `ownerId`（切换 `visitorId` 或请求失败立即归空 `EMPTY_RELATIONS`）；新增 `src/app/profile/profileHelpers.ts:1–34` 抽离共用 `errorReason`、`canHistoryBack` 与 `prepareLocalSocialData`，并在 `MePage.tsx`、`UserProfilePage.tsx`、`FollowListPage.tsx` 统一复用 | **已闭环** |
| **P2-2 / P2-4（`site.ts`）** | `followUser` 的 `not_found` vs `forbidden` 口径与 `DATA.md §33.3` 一致；历史 `site.ts` 只读降级差异不影响核心主流程 | **留作 `V1.0-1` 备忘（非阻塞）** |

### 第二轮复审结论

- **正式签发：「可合并」**（满足隐私安全红线、跨账号会话隔离、数据契约一致性、双层关系正交与计数恒等、拉黑全链路清零及平台无关守卫全部要求）。
