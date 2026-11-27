# Code Review — GravitySlice V1.2-3

**Verdict**: **APPROVE**  
**Summary**: 0 High (Blocking), 1 Medium, 6 Low *(Re-reviewed after fixes for H-1, M-1, M-2)*

## Scope Checked
- Database & Storage: `server/migrations/0003_plaza.sql`, `server/src/storage/s3.ts`, `server/src/services/media.service.ts`, `server/src/routes/media.ts`, `server/src/services/account.service.ts`
- Plaza, Comments, Geo/Amap, Signal/Meet Group Chat: `server/src/services/plaza.service.ts`, `server/src/services/plaza.shared.ts`, `server/src/services/comment.service.ts`, `server/src/services/geo.ts`, `server/src/services/places.service.ts`, `server/src/services/meet.service.ts`, `server/src/services/safety.service.ts`, `server/src/services/signal.service.ts`, `server/src/routes/plaza.ts`, `server/src/routes/signals.ts`, `server/src/app.ts`, `server/src/config.ts`
- Frontend & Bundle Split: `vite.config.ts`, `src/app/dataMode.ts`, `src/app/plaza/localPosts.api.ts`, `src/data/http/{index,auth,authAccount,plaza,upload,stubs}.ts`, `src/app/plaza/*`, `src/app/meet/MeetRoomPage.tsx`, `src/components/{MeetMessageList,MeetRoomRow,ChunkErrorBoundary,SafetySheet}.tsx`, `src/app/shell/{useMeetRooms,identity}.ts`, `src/app/storage.ts`, `src/app/me/PrivacySettingsPage.tsx`
- Docs (`LEARNING.md §2`): Verified concise Chinese design comments on PG indexes/locks, Redis/Lua, Sharp/S3 dual-endpoint signing, and GCJ-02→WGS-84 conversion.

---

## Findings

### High (Blocking)

*(Resolved in re-review)*
- ~~**H-1 · AB-BA `FOR UPDATE` 死锁风险（`posts` ↔ `post_comments` 锁序倒置）**~~ — **已修复**：`comment.service.ts:280-295` 与 `safety.service.ts:128-144` 均已改为先无锁探测 `post_id`，再严格按 `posts FOR UPDATE -> post_comments FOR UPDATE` 加锁并复核记录存在。

---

### Medium

- ~~**M-1 · `VITE_DATA_MODE=api` 删帖必弹误导性失败提示**~~ — **已修复**：`src/app/plaza/localPosts.api.ts:13-19` 已改为 `commitLocalPost` 返回 `'saved'`、`removeLocalPost` 返回 `true`。
- ~~**M-2 · S1 多人共享群聊中成员互拉黑导致 `memberCount` 与可见成员列表不一致**~~ — **已修复**：`server/src/services/meet.service.ts:345` 已改为 `ctx.visiblePeers.length + 1`。

1. **M-3 · 账号彻底注销 / 游客合并删号时未清理 RustFS/S3 媒体对象**
   - `server/src/services/account.service.ts:351`（`settleOverdueDeletions`）与 `server/src/services/account.service.ts:559`（`mergeGuestIntoTarget`）执行 `DELETE FROM users` 时，外键 `ON DELETE CASCADE` 会级联删除 `posts` 与 `post_images` 行（`/api/post-images/:id` 随后返回 404，外部不可读），但未在删库前收集 `staging_key` / `object_key` / `thumb_key` 调用 `s3.deleteObjects` 清理 RustFS 桶内实体对象，造成对象存储孤儿泄漏。
   - **最小修复**：向 `account.service.ts` 注入可选 `s3`，删用户前查询其 `post_images` 非 `/demo/` 键并在事务提交后异步清理。

---

### Low

1. **L-1 · `assertCleanWebp` 全字节串扫描存在极小概率误杀合法 WebP**（`server/src/storage/s3.ts:72-79`）：`buf.includes(Buffer.from('EXIF'))` 与 `buf.includes(Buffer.from('XMP '))` 会扫描整个 VP8/VP8L 压缩图像流而非仅扫描 RIFF Chunk FourCC，若压缩像素字节恰好碰撞这 4 个 ASCII 字节会误拒合法图片（`sharp(buf).metadata()` 已能可靠校验 `meta.exif/xmp/iptc`）。
2. **L-2 · `confirmImageUpload` 冷静期一致性与并发覆盖/孤儿键**（`server/src/services/media.service.ts:109,141-172`）：`presignImageUpload` 拦截 `pending_deletion`，而 `confirmImageUpload` 未拦截；此外 `putObjectBuffer` 位于 `FOR UPDATE` 之前，若恰逢 `cleanupOrphanImages` 超时删行会残留 S3 主/缩略图，且双并发 `confirm` 竞争 `deleteObjects([staging_key])` 可能导致后发请求报错而非幂等返回。
3. **L-3 · `setPostMark` 锁序先查后锁**（`server/src/services/plaza.service.ts:727-731`）：`canViewerSeePost` 在 `SELECT id FROM posts WHERE id = $1 FOR UPDATE` 之前执行，若帖子在间隙被删会触发外键 `23503`（500）而非 404；先锁 `posts` 行再判可见性即可消除。
4. **L-4 · `loadPostImagesMap` 未兼容 `/demo/plaza/...` 静态图片引用**（`server/src/services/plaza.shared.ts:356-371`）：`createPost`（`plaza.service.ts:280-285`）允许将 `/demo/plaza/...` 存入 `object_key`，但 `loadPostImagesMap` 固定拼接 `/api/post-images/${row.id}`，读回时会向 S3 请求 `/demo/plaza/...` 失败。
5. **L-5 · 群聊前端小边界**（`src/app/meet/MeetRoomPage.tsx:180,394`）：(a) 回应方拉黑另一名非发起人成员时 `onBlocked` 仍跳回房间列表，实际该成员仍在群内；(b) 群聊回应方乐观更新 `met` 只判断 `senderId !== visitorId`，若另一回应方说过话而发起人未说话会短暂将 `met` 置为 `true`（5s 轮询后纠偏）。
6. **L-6 · 广场下拉刷新回推未归零**（`src/app/plaza/PlazaPage.tsx:305-313`）：`onTouchMove` 在 `delta <= 0` 时未将 `pullOffset` / `pullOffsetRef` 归零，用户下拉超过 56px 后再推回顶部松手仍会触发刷新。

---

## Verified Privacy & Security Controls (No Issues Found)
- **零坐标红线**：`0003_plaza.sql`、`plaza.service.ts`、`plaza.shared.ts`、`places.service.ts`、`app.ts`（`pino` redact）均严格执行零坐标落库/响应/外传；P4 `loadNearbyActiveMap` 仅用预设城市中心点做 50km 模糊布尔判断；高德请求仅传搜索词与可选城市名，`AMAP_KEY` 异常全捕获脱敏为 503。
- **图片 EXIF/GPS 清理与鉴权**：`s3.ts` 双端 S3Client 匹配 SigV4 Host，Magic bytes 校验 + `sharp().rotate()` 去全部元数据重解码为 WebP + 480w 缩略图 + 二次复检，confirm 后立即删 `staging/` 原图；`/api/post-images/:id` 仅放行 `status='attached'` 且附带 `nosniff` + `default-src 'none'; sandbox` CSP；`confirmImageUpload` 校验 `uploader_id === visitorId`。
- **游标防伪造与 SQL 注入**：HMAC-SHA256 签名游标 + `timingSafeEqual`，绑定 `tab/cityId/slice/sort/personalize/postId/commentId`，全参数化 SQL 查询，关键路径均带 `ORDER BY` 全序破平与键集部分索引。
