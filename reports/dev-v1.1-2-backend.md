# V1.1-2 / T1 互动通知数据层（backend-engineer，2026-11-25）

## 交付
- `src/data/store.ts`：§34.1 类型与常量；8 个新视图/存储类型加入 `ViewsContainNoCoordinates` 与 `ViewsContainNoRawCredentials`；
  内存实现按收件人存 `NotificationRecord`（只存引用 id，无文本快照）；
  产生：`followUser`（新建边）、`setPostLike/Favorite`（未点→已点）、`createComment`（一级→帖子作者；回复→被回复那条的作者）、`emitSignal`（登记转换记录的真实访客）；
  终生一次（follow 按发起人，like/favorite 按帖子与动作，以现存同种通知的 actorIds 判断），未读同帖聚合；每次写入后做保留期 + 上限裁剪；
  清理：`block`（双向、两个分支都清）、`dropPostMarks`（删帖与注销共用）、`dropComment`（删评、连带回复、注销共用）、`purgeDeletedAccount`、`mergeGuestIntoAccount`（9.5 步）、`prune`；
  读时可见性 `visibleNotificationActors` 是列表、未读、已读三处唯一口径；5 个查询/设置方法 + `getCommentContext`；`exportNotifications` / `importNotifications`。
  另：演示访客经 `createComment` 发的评论现在带 `isDemo: true`（§34.5）。
- `src/data/api.ts`、`index.ts`（`data` 转发 + `exportLocalNotifications` / `restoreLocalNotifications`）、`site.ts`（空实现）。
- `src/demo/partner.ts`：`createPost` / `createComment` 包装后安排演示互动；`phrases.ts` 新增两组短语；`posts.ts` 导出 `demoPostVisitorIds`。

## 实现口径（契约未写明处）
- 分页 `limit`：非数字或 < 1 → `invalid_input`；超过上限按上限截断。
- `setNotificationSettings` 拒绝时文案「免打扰设置不正确」。
- 合并「同键」：follow 按发起人；其余按 kind + postId + commentId + replyTargetId + signalId；同键合并时 actorIds 取并集（较新的一方在前）、createdAt 取较早、updatedAt 取较晚、read 取与。他人收件箱里换 id 后出现的重复 follow 也合并。
- 恢复校验：ID 需匹配 `/^[A-Za-z0-9_-]{1,64}$/`；各类型的引用结构必须对上；非聚合类型 actorIds 恰好 1 个；actorIds 有重复、超上限、含收件人本人都整条丢弃；updatedAt 早于 createdAt 的丢弃；输入里没给的设置键沿用本机当前值。
- 演示互动人选：当前城市演示帖的作者与评论者优先，再加演示信号访客；关注动作执行时帖子已删或已看不到就不关注。

## 验证
`pnpm typecheck`：src 零错误；tests 里有 6 处错误（见下）。`pnpm lint`：通过。`pnpm test`：2044 通过，7 失败，失败的都在 tests 侧（见下）。

## 测试与契约冲突（需 qa 修，未改 tests/）
1. `identity.test.ts`（两处）枚举 DataApi 共 55 个方法，现在是 61 个，需要补上 6 个新方法名。
2. `tests/support/site-impl.ts:279` 的 DataApi 缺 6 个新方法（typecheck 报 TS2740），按 §34.4 补空实现。
3. `notifications.contract.test.ts` 里的 `signalInput` 中 `ttlMinutes` 被推断成 number，要写成 `30 as const`（TS2345 ×5）。
4. conversion 用例：`advance(31 * MIN)` 之后信号已过期，再调 `collapseSignal` 会抛「该信号已经结束」。应改成先 collapse 再 advance，或者干脆删掉这一步。
5. 「帖子被举报隐藏后通知消失」：§34.3 规定按 `canSeePost`，而作者本人始终能看到自己的帖子，所以作者收到的通知保留。断言与契约不符；如果要改成「对作者也隐藏」，需要负责人改契约。
6. 评论举报用例：循环 `POST_AUTO_HIDE_REPORTS + 2` 次，但评论在第 3 次举报后就对其他人隐藏，第 4 个举报人举报时会抛「举报目标不存在」。循环次数改为 `COMMENT_AUTO_HIDE_REPORTS`。
7. 游客合并用例最后一行 `all(guest.id)`：合并后游客已被删除，按 §34.4 应抛 `unauthorized`。改为断言抛错；该行之前的断言全部通过。
8. 上限裁剪用例：同一人每秒评论一次会触发评论频控（每分钟 5 条、每小时 30 条）。改为每次间隔 ≥ 2.5 分钟，或换多个评论者。
9. 「导出不含坐标键」：把 `signalId` 列为禁用键，但 §34.1 的 `StoredNotification` 契约本身就含 `signalId`。该用例现在通过，只是因为 `actorIds: []` 的条目被丢弃、导出为空，属于空过。
