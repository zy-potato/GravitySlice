# V1.1-2 / R1 代码审查：互动通知与楼层直达（code-reviewer，2026-11-25）

范围：`git diff HEAD` 中 `src/data`、`src/demo`、`src/app` 的改动（未提交的工作区）；契约 `docs/DATA.md §34`、`docs/DECISIONS.md` 中 2026-11-25 的三条 V1.1-2 记录、`reports/dev-v1.1-2-backend.md`。
自跑：`pnpm typecheck` 通过；`vitest run notifications.contract / notifications.demo / platform-guard` 3 个文件 52 条用例全部通过；另在 scratchpad 写了探针用例复现下文 M-1（未改 tests/）。

## 结论：通过（可合并）

没有高（阻塞）问题。以下中/低项请负责人记入 `docs/STATUS.md`「遗留小项」。

已核对、没有发现问题的点（只列结论）：
- 通知视图、`StoredNotification*`、`gs.notifications.*` 里只有 id、时刻和契约字段，没有坐标、凭证、文本快照；两条编译守卫都覆盖了 8 个新类型；新增代码里没有 console 输出，也没有读写坐标；platform-guard 通过。
- 转信号通知不暴露转换人：视图 `actors=[]`、`actorCount=0`，`isDemo` 只看帖子；拉黑、注销、合并、prune 都不按 actor 清它；读取时只看帖子和信号；拉黑之后仍然保留（已有用例）。
- 拉黑在两个方向都清掉对方作为发起人的通知；删帖、删评（删一级评论时逐条 `dropComment` 回复）、注销（收件箱 + actor + 按信号清 conversion）、prune（访客 / 帖子 / 评论 / 信号）都清理完整。
- 列表、未读、标记已读三处都只调用 `visibleNotificationActors`，口径一致；免打扰只在算未读时跳过，列表里照常出现。
- 关注 / 同感 / 收藏「终生一次」能挡住「取消再点」这种刷屏；评论走既有频控。
- `getCommentContext`：目标和所属一级评论都要过 `canSeeComment`（已包含帖子可见、拉黑、举报隐藏）；回复按 `commentVisibleOnVisiblePost` 过滤；不可见时一律返回 `null`。快捷回复直接调 `createComment`（带 `replyToId`），沿用全部校验、敏感词和频控。
- 演示互动只走内存 store；演示关注边、演示评论不导出；站点模式的帖子不在本机 store 里，所以不会触发演示互动。
- 轮询：15 秒一次，页面隐藏时跳过；请求带序号，只认最新一次；监听和定时器在卸载时都清掉了；未读数没变时 `setState` 返回原对象，不触发重渲染。

## 阻塞问题（高）

无。

## 遗留小项

### 中
- **M-1 游客合并后看到自己转的信号通知**（`src/data/store.ts:3486` `mergeGuestNotifications` 迁移游客收件箱那一段）：账号 T 把游客 G 的帖子转成信号，G 再合并进 T 之后，T 的收件箱里出现一条「有人把你的帖子转成了…」（探针已复现）。这条记录的 `actorIds` 含 T 本人，刷新后会被 `restoreLocalNotifications` 当作非法条目丢掉，所以刷新前后列表不一致，也违反了 §34.3「迁移后发起人 = 收件人的条目丢弃」。**改法**：conversion 也先把 `guestId` 换成 `targetId`；换完后如果含 `targetId` 就丢弃整条，其余照留，不展示 actor。他人收件箱那一段（`:3461`）也同样把 conversion 的 `guestId` 换成 `targetId`、丢弃自转的条目，只改存储层，不影响防推断。

### 低
- **L-1 终生去重靠「现存 actorIds」记忆，会失效**（`store.ts:3222–3232`）：聚合超过 `NOTIFICATION_ACTORS_MAX` 时最早的 actor 被截掉，超过 500 条 / 90 天会被裁剪，拉黑也会移除 actor，三种情况下去重记忆都会丢。比如一条未读聚合里攒满 50 人后，最早点同感的人取消再点就能再顶一次。本机模式下影响很小；V1.2 服务端应改成独立的去重表，唯一键 `(recipient, kind, post_id, actor)`。
- **L-2 恢复时不过滤已拉黑的 actor**（`store.ts:6072` `importNotifications`）：旧的 localStorage 里还留着被拉黑 actor 的记录，读取时被挡住，但记录本身留在内存里，`V1.1-4` 解除拉黑后会重新冒出来，和「拉黑即清理」的口径不符。**改法**：导入时把与收件人存在任一方向拉黑的 actor 从 `actorIds` 里去掉，移空就丢弃（conversion 除外）；`V1.1-4` 做解除拉黑时一并核对。
- **L-3 转换人 id 存在作者本机**：conversion 的 `actorIds` 会写进作者的 `gs.notifications.<id>`。本机模式下转换人只可能是同一台设备上的其他账号，可以接受；但 V1.2 的 `HttpApi` 绝不能把 conversion 的 actorIds 下发给客户端。建议在 DATA §34.1 的 `StoredNotification` 注释里补一句「仅本机」，`V1.2-4` 契约里写明。
- **L-4 标记已读可能连带标掉还没看到的通知**（`src/app/messages/NotificationsPanel.tsx:168`）：取第一页之后调 `markNotificationsRead(filter)`，中间新到的通知也会被标成已读。本机模式下几乎不会发生，api 模式会出现。V1.2 给 `markNotificationsRead` 加 `upToUpdatedAt`（或传 ids）。
- **L-5 合并后他人收件箱可能出现两条同一人的同感 / 收藏**（`store.ts:3453`）：G 和 T 先后同感了同一帖，G 那条已读、T 另开了一条，合并后两条都变成 `[T]`。目前只对 follow 做了同键去重。**改法**：对 like / favorite，同帖同类的多条记录里，同一个 actor 只保留在最新那条。
- **L-6 站点模式带 `?comment=` 打开会误提示**（`src/app/plaza/useComments.ts:159` 与 `src/data/site.ts:1013`）：站点模式的 `getCommentContext` 恒为 `null`，界面会弹「这条评论已经看不到了」；§34.4 要求站点模式静默退回普通列表。**改法**：site 模式下把 `null` 当作 `none`，或者 site 实现改成 reject，走 `catch` 里「当作没有目标」的分支。
- **L-7 轮询开销**（`src/app/shell/useNotificationUnread.ts:78、87`）：每次刷新（15 秒一次，写操作后 20 秒内每 2 秒一次）都会跑 `prepareLocalSocialData`，在后台对演示信号做 `syncDemo` / `replenish`；每次刷新还会去抖序列化全部本机账号的通知。量级都很小，不影响首屏。建议未读数没变、也没有本机写操作时跳过落盘；一次操作里连续调多个 `persist*`（如 `PostDetailPage.tsx:996–999`）会触发多次 `emitLocalWrite`，可以用微任务合并成一次。
- **L-8 分页游标按 updatedAt 排序**：聚合通知在翻页期间更新时间会前移，可能导致重复或跳过；前端已经去重，影响可以接受，V1.2 服务端可改成游标快照或按 `createdAt` 排序。
