# V1.1-4 / R1 代码与隐私安全审查（code-reviewer，2026-11-25）

范围：`git diff HEAD` 全部后端、前端与测试改动及新增文件（`src/app/me/PrivacySettingsPage.tsx`、`tests/unit/privacy.contract.test.ts`、`tests/e2e/privacy.spec.ts`）；对照 `CLAUDE.md` 红线、`docs/DATA.md §36`、`reviews/code-v1.1-2.md`（L-2）与 `reviews/code-v1.1-3.md`（M-1/M-2/L-1~L-4）。
自跑：`pnpm typecheck` 通过（0 错误）；`pnpm lint` 通过（0 错误）；`pnpm test` 61 个测试文件全部通过（2106 passed / 28 skipped，含 `privacy.contract` 17/17、`dmFilter` 13/13、`identity`、`platform-guard` 5/5；未运行 Playwright）；`rg -n "console\." src/` 为空；`.claude/` 与 `sites/` 无改动；另以 `node --experimental-strip-types` 对 `src/lib/dmFilter.ts` 做边界正则对抗测试。

## 结论：通过（可合并 · H-1 复审通过）

- **初审（2026-11-25）**：发现 1 项阻塞高问题（H-1）与 3 项低严重度遗留小项（L-1~L-3）。
- **复审（2026-11-25，仅复核 H-1 修复 diff 与回归单测）**：**H-1 已修妥并通过验证**，无剩余阻塞问题，结论更新为 **通过（可合并）**。以下 L-1~L-3 请负责人记入 `docs/STATUS.md`「遗留小项」。

已核对、没有发现问题的点（只列结论）：
- **黑名单与解除拉黑边界**：`unblock`（`src/data/store.ts:6859–6865`）严格单向删除 `${visitorId}:${targetVisitorId}`、幂等、绝不动对方拉黑记录且绝不恢复已清空的关注/粉丝/互关/搭子/私信/旧通知；`listBlockedUsers`（`:6867–6894`）仅返回 `blockerId === viewerId` 绝不暴露「谁拉黑了我」；`importNotifications`（`:7356–7358`，`code-v1.1-2` L-2）已过滤与收件人存在任一方向拉黑的 `actorIds` 且继续豁免 `conversion` 防推断；`localPosts.ts:359–379` 保证当前访客 `restoreLocalSession` 严格在 `restoreNotificationsFor` 之前执行。
- **隐藏关注/粉丝列表与防探测**：`getUserProfile`（`store.ts:6238–6242`）本人 `followListsHidden` 恒 `false`、他人保留三项计数并置 `followListsHidden: true`；`listFollows`（`:6346–6351`）在拉黑或目标不存在时直接返回无 `hidden` 字段的空页，仅未拉黑且目标开启隐藏时返回 `hidden: true`，无法通过 `hidden` 差异探测拉黑状态；`UserProfilePage` 与 `FollowListPage` 隐藏态表现一致。
- **用户搜索 `searchUsers`（`store.ts:318–340, 6927–7012`）**：精确引力号匹配不受 `hideFromNicknameSearch` 限制，昵称搜索严格尊重隐藏开关；双分支均排除本人、双向拉黑、注销冷静期与已删账号；频控 20 次/60s 在入参/游标校验后扣减且覆盖翻页防遍历；排序键 `(rank, demoRank, regRank, createdAtMs DESC, id ASC)` 构成严格全序，非法游标与 limit 均稳定拒返 `invalid_input`、翻页不重不漏。
- **`code-v1.1-3` 遗留修复复核**：`dmFilter.ts` M-1（移除 `PLATFORM_RE` 冗余 `(?:\s*号)?`）与 M-2（`STRUCTURED_ASCII_HANDLE_RE` 要求至少含英文字母、无显式连接符时剥离独立日期）均已修妥；`DmRoomPage.tsx:525–528`（L-1）、`DmListPanel.tsx:145–147`（L-2）、`useDmUnread.ts:59–61`（L-3）、`store.ts:2949–2961, 7510` & `index.ts:727`（L-4①/③）均已落实并通过单测验证。
- **红线与工程守卫**：`ViewsContainNoCoordinates` 与 `ViewsContainNoRawCredentials`（`store.ts:1030–1157`）已覆盖全部 5 个新类型及 `UserProfileView`/`FollowPage`；`site.ts:973, 1075–1094` 安全降级且零 `localStorage`、零网络请求；`platform-guard` 通过；`sites/functions/index.ts:17` 保持 `dev: false`；`.claude/` 未改动；`src/` 零 `console.*`。

## 阻塞问题（高）

- **H-1【已复审修复】游客合并登录已有账号时，`restorePrivacyFor` 缺少幂等守卫导致逻辑或继承的隐私开关被旧存储静默覆写回 `false`**（`src/app/plaza/localPosts.ts:265–273, 539–550`；回归测试 `tests/unit/privacy.contract.test.ts:624–706`）
  - **初审原因**：`restorePrivacyFor(id)` 缺少 `privacyReady.has(id)` 幂等守卫，且 `store.importPrivacySettings` 执行覆盖写；刷新后游客 `G` 开启隐私开关再合并登录已有 `gs.privacy.<T>` 的正式账号 `T` 时，`migrateLocalVisitorData(G, T)` 触发 `restore(T)` → 二次调用 `restorePrivacyFor(T)`，把 `mergeGuestIntoAccount` 已按逻辑或合并好的 `true` 覆写回 `localStorage` 旧值 `false` 并落盘。
  - **复审确认**：
    1. `src/app/plaza/localPosts.ts:266` 已在 `restorePrivacyFor(id)` 入口增加 `if (privacyReady.has(id)) return` 幂等守卫；
    2. `src/app/plaza/localPosts.ts:540–549` 已在 `migrateLocalVisitorData` 调 `await restoreLocalPostsOnce(toVisitorId)` 前增加兜底：若 `!isSite && !privacyReady.has(toVisitorId)`，先将内存值与 `storage.getPrivacySettings(toVisitorId)` 按逻辑或合并写回并置位 `privacyReady.add(toVisitorId)`，彻底堵住所有单/跨会话合并覆写路径；
    3. `tests/unit/privacy.contract.test.ts:624–706` 已通过 `vi.resetModules()` + 动态导入真实模拟刷新后 `restoreLocalPostsOnce(gId)` → `persistPrivacySettings(gId)` → `authenticateWithCode(mergeGuestData: true)` → `migrateLocalVisitorData(gId, tId)` 全链路，验证内存、`gs.privacy.<tId>` 均保留 `{ hideFollowLists: true, hideFromNicknameSearch: true }` 且 `gs.privacy.<gId>` 已清除。自跑 `pnpm typecheck && pnpm lint && pnpm exec vitest run tests/unit/privacy.contract.test.ts` 全过（18/18）。

## 遗留小项（中 / 低）

### 中
无。

### 低
- **L-1 `dmFilter` 两处正则微边界**（`src/lib/dmFilter.ts:31, 101`）：① `NUMERIC_ID_RE` 对 6 位数量词（实测 `"小红书 100000粉丝"`、`"微博 100000阅读"`）因贪婪量词回溯到前 5 位使负向先行断言对第 6 位数字成立而误判为 `true`（7 位以上本就命中 `DIGIT_RUN_RE`）；可在 `NUMERIC_ID_RE` 末尾将 `(?!\s*(?:...))` 改为 `(?!\d|\s*(?:...))`。② `hasPlatformContactPattern` 第 101 行 `rest.replace(STANDALONE_DATE_RE, ' ')` 若日期在 `rest` 开头会残留前导空格，导致 `"微信 2026-11-25 123456"` / `"微信 2026-11-25 abc123"` 绕过 `^` 锚定；改为 `.replace(STANDALONE_DATE_RE, ' ').trimStart()` 即可。
- **L-2 同机双账号极端 800ms 窗口下的通知/拉黑恢复顺序**（`src/data/store.ts:5395–5403`、`src/app/plaza/localPosts.ts:359–379`）：`restore(visitorId)` 只恢复当前访客的 `gs.localSession.<visitorId>`，未恢复其他本机账号的 `blockedIds`；且 `importSession` 恢复 `blockedIds` 时清理了搭子/关注/私信但未调 `dropNotificationActor`。若 B 拉黑 A 后在 800ms 去抖写通知落盘前立刻退出，A 登录并刷新，再由 B 登录并解除拉黑，旧通知可能残留。建议在 `importSession`（`store.ts:5402`）补调用双向 `dropNotificationActor`，并在 `SafetyDrawer.block()` 立即落盘通知。
- **L-3 `PrivacySettingsPage` 解除拉黑落盘未 `await`**（`src/app/me/PrivacySettingsPage.tsx:306`）：`handleConfirmUnblock` 中 `void persistLocalSession(visitorId)` 未 `await` 即关闭抽屉与提示成功（同页 `togglePrivacy` 第 263 行已 `await persistPrivacySettings`）；改成 `await persistLocalSession(visitorId)` 可消除极快刷新时的微任务竞态。
