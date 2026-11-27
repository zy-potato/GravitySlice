# Code Review — GravitySlice V1.2-3b

**Verdict**: **APPROVE**  
**Summary**: 0 High (Blocking), 0 Medium, 4 Low

## Scope Checked
- Config & Backend (`git diff b819545 -- .env.example server/ package.json`): `package.json`, `server/src/app.ts`, `server/src/routes/safety.ts`, `server/src/services/{account,places,safety,meet,signal.shared}.ts`
- Frontend & Data (`git diff b819545 -- src/`): `src/components/{SignalCard,MySignalCard,SafetySheet}.tsx`, `src/app/nearby/NearbyPage.tsx`, `src/app/me/{MePage,ProfileEditSheet,avatarMedia}.ts*`, `src/app/meet/MeetRoomPage.tsx`, `src/app/plaza/{PlazaPage,PostCard,PostPicture,PostDetailPage}.tsx`, `src/app/shell/{AppRoot,SafetyDrawer,ShellContext,useMySignals}.ts*`, `src/data/{constants,http/signals,site,store}.ts`, `src/demo/partner.ts`
- Tests: `tests/unit/http.adapter.test.ts`, `tests/api/plaza.api.test.ts` (Tests 8 & 9)

---

## Findings

### High (Blocking)

*None.*

---

### Medium

*None.*

---

### Low

1. **L-1 · `SignalCard` 在「想加入」请求在途时已提前渲染可点击的「撤回」按钮**
   - `src/components/SignalCard.tsx:189,330-342`：`state={joining ? 'pending' : myResponse}` 在 `POST /responses` 尚未返回时将 `state` 置为 `'pending'`，而 `JoinSlot` 行 330 仅判断 `state === 'pending' && onWithdraw` 且按钮仅写 `disabled={withdrawing}`，未排除 `busy`（`joining`）。用户在请求在途窗口点击「撤回」会并发发出 `withdrawResponse`，与未落库的 `respond` 竞态并触发 404/状态回跳。
   - **最小修复**：行 330 改为 `state === 'pending' && !busy && onWithdraw`（或为按钮补充 `disabled={withdrawing || busy}`）。

2. **L-2 · `site.ts` 的 `wishBuddy` 未向站点接口透传 `targetVisitorId`**
   - `src/data/site.ts:722-725`：`wishBuddy(visitorId, roomId, targetVisitorId)` 仅在演示房间分支转发 `targetVisitorId`，走站点接口分支（行 724）仍只发 `{ as: visitorId }` 而未携带 `body: { targetVisitorId }`，与 `DataApi` 签名及 `src/data/http/signals.ts:101-104` 不一致。
   - **最小修复**：行 724 补充 `...(targetVisitorId ? { body: { targetVisitorId } } : {})`。

3. **L-3 · 群聊分成员「下次还约」前端小边界**
   - `src/app/meet/MeetRoomPage.tsx:785-807,904-925`：
     (a) `GroupRoomSheet` 行 904 仅依据房间级 `room.met` 为所有可见成员渲染「下次还约」按钮；若群内另一名成员尚未发言，点击后会触发服务端 409「双方都说过话后才能约下次」（前端已捕获弹轻提示并 `reload()`，无状态损坏）。
     (b) `useBuddyToast`（行 785-807）只监听主 `room.isBuddy`（即 `room.peer`），群聊中与其他成员互点成搭子时桌面端不会弹出「你和xx成了搭子」提示。
     (c) 行 918 `disabled={wishingThis}` 仅禁用当前点击成员，在途点击其他成员由 `wishingRef.current` 静默拦截。

4. **L-4 · `POST /api/rooms/:id/buddy` 对非字符串 `targetVisitorId` 静默降级而非拒绝**
   - `server/src/routes/safety.ts:72`：`typeof body.targetVisitorId === 'string' ? body.targetVisitorId : undefined` 会把传入的 `123` / `null` / `{}` 等非法类型静默视为未指定目标并回退默认成员。
   - **最小修复**：在 `buddyWishSchema` 中将 `targetVisitorId` 约束为 `z.string().optional()`（或非 `undefined` 且非字符串时抛出 `invalid_input`）。

---

## Verified Controls (No Issues Found)

- **M-3 RustFS/S3 清理与头像全生命周期（`account.service.ts`、`media.service.ts`、`plaza.shared.ts`、`ProfileEditSheet.tsx`）**：
  - `updateProfile`（`account.service.ts:1379,1425-1465`）先以 `FOR UPDATE` 锁用户行，再锁新头像 `post_images` 行校验 `uploader_id === user.id && post_id === null && status IN ('ready', 'attached')` 后置为 `attached`（保持 `post_id IS NULL`，因此不会被 `cleanupOrphanImages` 1 小时回收，也无法被 `createPost` 的 `status='ready'` 校验重复认领）；替换或清空旧头像时先 `DELETE FROM post_images WHERE id = $1 AND uploader_id = $2 AND post_id IS NULL RETURNING ...`，事务提交后异步 `s3?.deleteObjects`。
  - `mergeGuestTx`（`account.service.ts:574-595,648-653`）在正式号无自定义头像且继承游客 `/api/post-images/<uuid>` 时，先将 `post_images.uploader_id` 过户给 `targetId`，再调用 `collectUserMediaKeys(client, guestId)` 收集剩余非 `/demo/` 键并 `DELETE FROM users`，提交后清理 S3 对象，既不误删继承头像也不遗留游客图片孤儿。
  - `settleOverdueDeletions`（`account.service.ts:361-390`）在级联删号前收集 `post_images` 键，且仅在 `DELETE ... WHERE status = 'pending_deletion' ... RETURNING id` 命中后才清理会话与 S3 对象，避免并发撤回注销误删媒体。
- **S1 群聊分成员 `wishBuddy` 与隐私边界（`safety.service.ts`、`meet.service.ts`、`signal.shared.ts`、`MeetRoomPage.tsx`）**：
  - `wishBuddy` 校验 UUID 与自点限制，1v1 校验 `targetVisitorId === onlyPeer`，群聊校验目标为 `active` 成员；沿用 `orderedBuddyPair` 按 `users.id` 升序加 `FOR UPDATE` 锁后复核拉黑与双方 `active` + `spoke`，与 `block` / `removeBuddy` 锁序一致、无 AB-BA 死锁。
  - `memberBuddyStates` 仅对 `visiblePeers`（已剔除退出及双向拉黑成员）返回查看者自己的 `myWish` 与双向 `isBuddy`，不泄露单向意愿。
  - `MeetRoomPage` L-5 修复正确：回应方乐观 `met` 严格校验 `peer.id`（发起人）发过言；群聊 `onBlocked` 仅在回应方拉黑发起人时退出列表，其余留在群内并刷新。
- **高德异常日志脱敏（`places.service.ts:189-225`）**：仅记录 `res.status`、`err.name`（不记 `err.message`/`stack`）及 Amap 返回的 `status`/`infocode`/`info`，绝不记录含 `AMAP_KEY` 的请求 URL。
- **前端行为与布局不变式**：`SignalCard` `join-slot` 保持 `h-8 w-[5.5rem]`（32×88px）且 `撤回` 扩展了 44px 触控热区；`PlazaPage` L-6 下拉推回归零与刷新按钮、`PostCard`/`PostPicture` `?variant=thumb` 缩略图路由、`SafetySheet`/`PostDetailPage` 双原因 P2 负反馈与 `onLeaveRoom` 均正确接入。
- **测试覆盖**：`tests/unit/http.adapter.test.ts` 与 `tests/api/plaza.api.test.ts`（Tests 8–9）真实容器覆盖了群聊分成员 `wishBuddy`、非群成员 404、RustFS 头像上传/读回/替换清理与冷静期到期删号 S3 全量清理。
