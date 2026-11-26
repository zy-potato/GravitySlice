# 代码审查 V1.1-6 R1（只审数据层：src/data、src/lib、src/demo）

结论：**可合并**（无高项）

范围：`git diff HEAD -- src/data src/lib src/demo` 对照 DATA §38 全节与 §34.2–34.3、§18。`pnpm typecheck` 中 src/data、src/lib、src/demo 无报错；另用临时 vitest 脚本（scratchpad，未入库）实测了 dmFilter 与 searchText 的顺修用例。

## 阻塞问题（高）

无。

核对结论（一行一条，仅列重点维度）：
- 隐私：FootprintItem、StoredMeetup、StoredFootprintState、StoredPostView、AchievementView、EditPostInput 均已加入 `ViewsContainNoCoordinates` / `ViewsContainNoRawCredentials`，字段只有 id、切片、时间、对方公开资料，无坐标与地点名。`viewCount` 只在 `postView` 里按 `post.authorId === viewerId` 给出；`recordPostView` 对不存在 / 不可见 / 自己的帖静默返回；全库没有按帖子列出查看者的出口。achievement 通知 `actors: []`、`post: null`，post-meet 不带帖子也不带人。
- 权限：`editPost` 的校验顺序、作者 / 演示 / 冷静期 / 24h（`>=` 过期）/ 5 次、三键白名单、无变化不计次、校验与敏感词失败不计次、只写 title/text/slice 均与契约一致。
- meetCount 只经 `meetupsByPost`（只索引真实记录）按房间去重；演示碰面不保留 `sourcePostId`；删帖后帖子不可读，不再计。
- 成就：六种条件、UTC+8 月份（`monthIndexOf`）、真实不撤、演示不落盘（`exportFootprint` 与 `exportNotifications` 都跳过演示）、真实取代演示并换通知，均正确。
- 清理：`block` 双向 `dropMeetupsBetween`，`getMyFootprint` 读时再兜底过滤拉黑；`purgeDeletedAccount`、`mergeGuestIntoAccount`（自己对自己 / 拉黑冲突丢弃、同信号同一对人去重、成就取较早且真实优先、浏览去重取较晚且丢弃游客对自己帖）、`prune` 联动一致。
- 通知：`computeNotificationUnread`、`listNotifications`、`markNotificationsRead` 都走 `visibleNotificationActors`（achievement 恒可见），`system` 计入 `total`，与 list 同口径；恢复入口对 achievement 要求 `actorIds` 为空且 key 合法。
- `site.ts`：降级值与 §38.2 一致，不读写 localStorage；本轮 diff 无 React / DOM / window 引用（platform-guard 不受影响）。
- 顺修：`qq 12345 6个` 重新拦截、`qq 100000粉丝`、`qq 2026-11-25 coffee`、`coffee 2026-11-25 约吗` 放行，均符合预期；`searchTerms` / `matchesAllTerms` 两侧同去 `EMOJI_GLUE`，家庭表情 + 变体选择符可命中，纯零宽词被丢弃，无新误判。

## 遗留小项

中：
- 无。

低：
1. `src/data/store.ts` `importFootprint`：`sourcePostId` 不校验帖子是否存在 / 是否别人的帖，也无「不晚于未来 24h」检查（该检查只在 `restoreLocalFootprint` 一层）。仅本机篡改自己的 localStorage 时可虚增别人帖子的本机 `meetCount`，不越权、不外泄。改法：`importFootprint` 内对 `sourcePostId` 取 `posts.get` 存在才保留，否则置 `null`；`metAt` 补未来 24h 上限。
2. `src/data/store.ts` `recordPostView`：去重表满 500 条时会淘汰「最旧但仍在 24h 内」的记录，被淘汰帖 24h 内再看会重复计数。改法：满时先清过期；仍满则对新帖不计（或仅在淘汰过期项后写入）。
3. `src/data/store.ts` `block`：`dropMeetupsBetween` 删掉演示碰面后，已有的演示成就在下次 `prune` 前仍显示（只在内存、刷新即消失）。可在 `dropMeetupsBetween` 删到演示记录时同步清演示成就，或接受现状。
4. `src/data/store.ts` `importNotifications`：恢复时若内存里已有同 key 的演示 achievement 通知，真实通知因 key 去重被跳过。启动时序下基本遇不到，记录备查。
5. `src/data/store.ts` `restoreLocalPosts` 路径：`editedAt` 未校验不早于 `createdAt`，无安全影响，仅显示用。

负责人请把以上低项记入 `docs/STATUS.md` V1.1-6 遗留小项。
