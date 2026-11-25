# V1.1-3 / R1 代码审查：文字私信与消息请求梯度（code-reviewer，2026-11-25）

范围：`git diff HEAD` 全部后端及前端改动（`src/lib/dmFilter.ts`、`src/data/{store,api,index,site}.ts`、`src/demo/partner.ts`、`src/app/{App,storage}.ts(x)`、`src/app/messages/*`、`src/app/plaza/*`、`src/app/profile/UserProfilePage.tsx`、`src/app/me/*`、`src/app/shell/*`、`src/components/{AppToaster,SafetySheet}.tsx`）；契约 `docs/DATA.md §35`、`CLAUDE.md` 红线与 `reviews/code-v1.1-2.md`。
自跑：`pnpm typecheck` 通过（0 错误）；`pnpm lint` 通过（0 错误）；`pnpm test` 60 个测试文件全部通过（2087 passed / 28 skipped，含 `dmFilter` 11/11、`dm.contract` 22/22、`notifications.contract` 44/44、`identity` 23/23、`platform-guard` 5/5；未运行 Playwright）。另以 `node --experimental-strip-types` 直接验证 `containsLinkOrContact` 边界用例。

## 结论：通过（可合并）

没有高（阻塞）问题。以下中 / 低项请负责人记入 `docs/STATUS.md`「遗留小项」。

已核对、没有发现问题的点（只列结论）：
- **隐私、守卫与站点降级**：`ViewsContainNoCoordinates` 与 `ViewsContainNoRawCredentials`（`src/data/store.ts:1002–1102`）已覆盖全部 11 个私信视图与 `gs.dm` 导出结构；`src/` 无 `console.*`；`platform-guard` 5/5 通过；`src/data/site.ts:659–661, 1026–1070` 读接口降级空值、写接口与 `report('dm_message')` 抛 `not_implemented` 且零 `localStorage`；`sites/functions/index.ts:17` 保持 `dev: false`，`.claude/` 无改动。
- **梯度防绕过与持久化**：`resolveDirectPeerCheck`（`store.ts:4032–4075`）、`getDirectPeerState`（`:6324–6375`）与 `sendDirectMessage`（`:6448–6614`）严格拦截游客、注销冷静期、演示访客、自发、单向关注与陌生人第 2 条消息；发件人删除待回复请求仅设 `deletedBefore`，不重置 `requestInitiatorId`，在 `/dm/peer/:targetId`、`/dm/:conversationId` 及 `exportLocalDirectMessages` → `gs.dm` → `restoreLocalDirectMessages` 刷新后均保持 `pending_sent` / `conflict`；收件人忽略对发件人静默，收件人删除同步设 `ignoredByRecipientAt` 防重发；收件人回复、互关或成为搭子永久升为 `normal` 且取关/解除搭子不回退。
- **清理、权限与未读同口径**：`block` 调用 `dropDmBetween` 双向彻底删除会话与消息索引；`purgeDeletedAccount`（`:2394–2407`）、`prune`（`:7373–7401`）与 `mergeGuestIntoAccount`（`:2589, 2600, 2901–2906`）清理私信、频控、策略与 `dm_message` 举报；`reportDmMessage`（`:3997–4030`）校验参与者、删除线可见性、未拉黑并禁自举报；`getDmUnread` 与 `listDirectConversations` 共用 `conversationVisibleParts` + `unreadCountFor`，`AppShell.tsx:34–37`（`notificationUnread.total + dmUnread.normal`）与 `MessagesPage.tsx:210–215` 均不把 `dmUnread.requests` 计入主导航红点与「私信」分段徽标。
- **前端轮询与并发**：`useDmUnread`（15s + 可见性补拉 + `localWrites` 刷新）与 `DmRoomPage`（5s + 可见性补拉）均使用递增 `seq` 序号丢弃过期响应、卸载清理定时器和监听；`DmComposer` 用 `sendingRef` 防连击且后端独立复核全部校验。
- **V1.1-2 遗留修复复核（`reviews/code-v1.1-2.md`）**：
  - **M-1 已修妥**（`store.ts:3694–3702, 3743–3745`）：`mergeGuestNotifications` 对他人收件箱与 `guestBox` 的 `conversion` 均先把 `guestId` 换为 `targetId` 并丢弃含收件人本人的自转条目，已在 `notifications.contract.test.ts` 回归验证。
  - **L-5 已修妥**（`store.ts:3722–3737`）：按 `compareNotificationRecord`（最新在前）遍历 `like`/`favorite`，同一 `(kind, postId)` 下每个 `actor` 只保留在最新一条中，移空即删，已在 `notifications.contract.test.ts` 回归验证。
  - **L-6 已修妥**（`src/app/plaza/useComments.ts:159`）：`site` 模式下 `getCommentContext` 返回 `null` 时静默置为 `{ status: 'none' }`，不再误弹「这条评论已经看不到了」。
  - **L-7 已修妥**（`src/app/shell/localWrites.ts:6–16`、`src/app/shell/useNotificationUnread.ts:66–89, 134`）：`emitLocalWrite` 通过 `queueMicrotask` 合并同周期连续落盘通知；`useNotificationUnread` 在未读数未变且无本机写操作时跳过 `scheduleNotificationsPersist`。

## 阻塞问题（高）

无。

## 遗留小项（中 / 低）

### 中
- **M-1 `dmFilter` 中 `PLATFORM_RE` 预先吞掉 `"号"` 导致 `"wx号 a b c 1 2 3"` 等漏判**（`src/lib/dmFilter.ts:24–25, 84–99`）
  - `PLATFORM_RE` 在 `微信` / `v信` / `vx` / `wx` / `qq` / `扣扣` / `企鹅` / `电报` / `小红书` / `抖音` / `微博` 11 个分支内包含了 `(?:\s*号)?`。当输入 `"wx号 a b c 1 2 3"`、`"微信号 a b c 1 2 3"` 或 `"微信号 abc"` / `"wx号 a12"` 时，`"号"` 被 `PLATFORM_RE` 消耗，导致 `HANDLE_CONNECTOR_RE` 只匹配到空白、`EXPLICIT_CONNECTOR_RE` 未命中 `hasExplicitConnector`，进而跳过 `EXPLICIT_SPACED_HANDLE_RE` 与 3 字短串 `EXPLICIT_ASCII_HANDLE_RE` 并返回 `false`（实测验证）；而 `"wx：a b c 1 2 3"`、`"xhs号 a b c 1 2 3"` 均返回 `true`，内部逻辑自相矛盾。
  - **定级依据（中，非阻塞）**：常规连写、冒号连接、域名、邮箱、≥7 位手机号与零宽混淆均能稳定拦截，且陌生人仍受 1 条/人（≤200 字）与 24h 最多 20 人硬锁约束；属特定连接词组合的正则边界漏杀，不触发返工。
  - **改法**：移除 `PLATFORM_RE` 各分支中冗余的 `(?:\s*号)?`（`HANDLE_CONNECTOR_RE` 与 `EXPLICIT_CONNECTOR_RE` 已完整覆盖 `\s*号`），在 `dmFilter.test.ts` 补齐 `"wx号 a b c 1 2 3"` / `"微信号 a b c 1 2 3"` / `"微信号 abc"` 正样本与 `"能加个微信号吗？"` 负样本。

- **M-2 `dmFilter` 中 `STRUCTURED_ASCII_HANDLE_RE` 匹配 4 位及以上纯数字导致数量词误杀**（`src/lib/dmFilter.ts:30–35, 101`）
  - `NUMERIC_ID_RE` 刻意要求 ≥5 位数字并通过负向先行断言豁免了 `粉丝/赞/万/米/年/元...` 等日常单位；但第 101 行兜底的 `STRUCTURED_ASCII_HANDLE_RE`（`/^(?=[a-z0-9_.-]*[\d_.-])[a-z0-9][a-z0-9_.-]{3,}/i`）首字符允许 `[0-9]` 且最小长度仅 4 位，导致紧邻平台词后的 ≥4 位纯数字或小数（实测 `"小红书 10000粉丝"`、`"抖音 50000赞"`、`"微信 2026年"`、`"微信 1000米"`、`"微信 10.5元"`、`"微信 1234"` 均返回 `true`）绕过 `NUMERIC_ID_RE` 的单位豁免而被误杀；`dmFilter.test.ts:167` 的 `"小红书 100万粉丝"` 仅因 `"100"` 仅 3 位才未命中。
  - **定级依据（中，非阻塞）**：仅当平台词紧跟 4 位以上数字（中间无其他汉字）时触发误杀，主流程正常约伴表达不受影响，不触发返工。
  - **改法**：`STRUCTURED_ASCII_HANDLE_RE` 要求至少含 1 个英文字母（或首字符限定 `[a-z]`），纯数字与小数统一交由带单位豁免的 `NUMERIC_ID_RE` 判定；并在 `hasPlatformContactPattern` 中对无显式连接符的独立日期（`STANDALONE_DATE_RE`）做同样豁免。

### 低
- **L-1 `DmRoomPage` 游客原地升级后未即时刷新对话可发状态**（`src/app/messages/DmRoomPage.tsx:307–312, 557–565`）：游客直接进入 `/dm/peer/:targetId` 并在底栏抽屉升级为正式账号后，`applyAccount` 不改变 `visitorId` / `blockTick`，组件需等待最多 5 秒轮询才从 `guest_self` 切为可输入态。建议在 `onAccountUpdated` 中顺手调用 `void reload(false)`。
- **L-2 `DmListPanel` 首屏仅一页时 `mergeFirstPage` 可能保留已移出行**（`src/app/messages/DmListPanel.tsx:53–56, 143–147`）：`unreadKey` 变更触发 `load('merge')` 时无条件将 `prev` 中不在新第一页的会话拼到末尾；若请求因互关升档或对方进入注销冷静期而从当前箱消失且 `page.nextCursor === null`，旧行会短暂残留直至切换标签。建议 `!page.nextCursor` 时直接替换为 `page.items`。
- **L-3 `useDmUnread` 首次拉取异常时 `dmUnreadReady` 保持 `false`**（`src/app/shell/useDmUnread.ts:52–60, 88`、`src/app/messages/MessagesPage.tsx:58`）：`local` / `site` 模式不会失败，但 `V1.2` 异步后端若首请求失败，无 `?tab` 打开 `/messages` 会停在骨架屏直至 15 秒后下次轮询成功；可在首次失败时也将 `ready` 置位按 0 降级。
- **L-4 持久化导入与边界微项**（`src/data/store.ts:2770–2817, 7198–7225`、`src/data/index.ts:720–724`、`src/app/plaza/localPosts.ts:437–452, 590`）：① `restoreLocalDirectMessages` / `importDirectMessages` 对 `status === 'request'` 未校验 `m.isRequest === true`（篡改本地存储可放宽该历史条目的长度校验，不影响 1 条锁）；② 导入后消息与游标 `seq` 归零，若导入前同毫秒内发生过「删后对方再发」，刷新后该同毫秒消息会被当作 `<= deletedBefore` 隐藏；③ `mergeGuestIntoAccount` 归并搭子/关注后未调用 `promoteTrustedDmBetween`（不影响 `getDirectPeerState` 与 `sendDirectMessage`，仅影响列表状态字段直到下一次发信/刷新）；④ 启动期若有过期注销账号触发 `purgeDeletedVisitorLocalData()`，其无参 `persistDirectMessages()` 可能先于 `restore(visitorId)` 调用 `restoreDmOnce()`（随后 `importSession` 仍会按 `blockedIds` 与 `buddyIds` 补清理与升档）。
