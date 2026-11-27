# Code Review — GravitySlice V1.2-4

**Conclusion: APPROVE**  
**Summary**: 0 High (Blocking), 3 Medium, 4 Low  
*(注：独立只读对抗审查；基于迁移 SQL、服务端源码、路由与前端/HTTP 适配文件的逐行核验，测试证据见 `reports/test-v1.2-4.md`。)*

---

## Findings

### High (Blocking)
无。

---

### Medium

1. **M-1 · `searchUsers` 含空格或组合表情的昵称检索与 PG `gs_extract_bigrams` 口径不一致，导致漏召回**
   - **位置**：`server/src/services/search.service.ts:77-91, 117-118, 188-190, 231-232`；对照 `server/migrations/0004_social.sql:31, 45-71`
   - **触发机制**：`gs_extract_bigrams` 跳过含空格 `' '` 的 2-gram 与 1-gram，而 `searchUsers` 将含空格的 `needle` 作为整段传入 `extractQueryBigrams([needle])`，生成 `'e '`、`' b'` 等 bigram，导致带空格昵称或含 `\u200D`/`\uFE00-\uFE0F` 变体表情的完整词检索失配。
   - **最小修复**：`searchUsers` 改为 `bareText(cleaned).toLowerCase()` 并按空格分段送入 `extractQueryBigrams`，同时保留 `strpos(u.name_search_norm, $2) > 0` 对完整 `needle` 的精确复核。

2. **M-2 · `emitReactionNotification` 在并发「点赞 + 标已读 + 点赞」时存在未捕获 `23505` 唯一键冲突**
   - **位置**：`server/src/services/notification.shared.ts:116-146`、`server/migrations/0004_social.sql:139-141`
   - **触发机制**：已有未读聚合通知 `N1` 时，若两笔并发 `setPostMark` 在 `INSERT ... ON CONFLICT DO NOTHING` 上冲突后遇到并发 `markNotificationsRead` 将 `N1.read` 置为 `true`，两者执行 `UPDATE ... WHERE read = false` 均命中 0 行并同时落入裸 `INSERT`，后者触发 `idx_notifications_unread_agg` `23505`。
   - **最小修复**：改为有界重试循环（≤3 次），每次 `INSERT` 均携带 `ON CONFLICT (...) WHERE ... DO NOTHING RETURNING id`。

3. **M-3 · 陌生人私信 24h 去重人数上限可通过「拉黑后解除拉黑」重置绕过**
   - **位置**：`server/src/services/dm.service.ts:667-682`、`server/src/services/safety.service.ts:448`
   - **触发机制**：`block` 按 DATA §35.3 物理级联删除 `direct_conversations` / `direct_messages`，导致以实时统计 `direct_messages` 为准的 24h 去重陌生人人数上限（20 人/天）及单人请求限制在 `block + unblock` 后被重置（仅受 `BLOCK_LIMIT = 20 / 10min` 约束）。
   - **最小修复**：保持 `block` 物理删对话不变，将 24h 去重请求对象计入独立 Redis 滑窗/ZSet 或不随拉黑级联删除的配额记录。

---

### Low

1. **L-1 · `createComment` 未对 `input.mentionIds` 做前置长度截断**
   - **位置**：`server/src/services/comment.service.ts:225-233, 286-325`
   - **最小修复**：循环与传参前先对 `input.mentionIds` 做 `slice(0, 50)` 截断。

2. **L-2 · `listDirectConversations` 与 `getDmUnread` 存在全扫描与逐行 N+1 查询**
   - **位置**：`server/src/services/dm.service.ts:388-459, 876-905`
   - **最小修复**：改用单条 `LEFT JOIN LATERAL` / CTE 在 SQL 内计算 `deleted_seq` 后最新消息与未读数，并下推 `LIMIT`。

3. **L-3 · `loginExistingAccountTx` 接续 `mergeGuestTx` 时 `users` 行锁存在局部降序风险**
   - **位置**：`server/src/services/account.service.ts:564-568, 690, 715`
   - **最小修复**：`loginExistingAccountTx` 若传入有效 `guestVisitorId`，在事务入口按 `ORDER BY id ASC FOR UPDATE` 一次性锁定 `[guestId, ownerId]`。

4. **L-4 · `gs_normalize_search_text` 漏剔除 Unicode Tags 块 `\U000E0000-\U000E007F`**
   - **位置**：`server/migrations/0004_social.sql:31`；对照 `src/lib/searchText.ts:13-16`
   - **最小修复**：后续增量迁移中在 `gs_normalize_search_text` 正则字符类补充 `\U000E0000-\U000E007F`。

---

## Verified Controls

1. **PG 16 2-gram + 1-gram GIN 与查询绑定游标**：纯 SQL `IMMUTABLE STRICT PARALLEL SAFE` 生成列 + 部分 GIN 索引零扩展支持单字与多字中文检索；仅首页扣减 60s/20 次 Redis 滑窗频控，HMAC 游标绑定 `qDigest` 防篡改与防绕过。
2. **全库无环锁序与 `P5` 并发一致性**：`comment.service.ts` 与 `safety.service.ts` 严格按 `posts FOR UPDATE -> post_comments FOR UPDATE` 加锁并在事务内重算 `like_count` / `author_liked`；`@` 提及在事务内复核 `buddies` / 双向 `follows` 与双向拉黑。
3. **隐私边界与防探测防线**：`followUser` 不存在与拉黑统一 `403 暂时无法关注该用户`；`hideFollowLists`、`hideFromNicknameSearch`、`conversion` 零 `notification_actors` 防推断、`notification_dedupe` 防刷、`markNotificationsRead` 支持 `upTo` 均落实到位。
4. **私信请求梯度与同毫秒序号**：`users(id ASC) -> direct_conversations` 加锁建聊与自动升档；`direct_messages.seq` 配合 `deleted_seq`/`read_seq` 解决同毫秒软删/已读边界；删 `request` 会话仍保留 `request_initiator_id` 防绕过。
5. **零坐标 / 零明文凭证红线与 `P6` 校验**：`0004_social.sql` 全表零坐标零明文凭证，`ViewsContainNoCoordinates` / `ViewsContainNoRawCredentials` 覆盖全量新增类型；`#标签` 提取（≤5 个、≤16 码点）执行敏感词复核。
6. **`VITE_DATA_MODE=api` 首包拆包与 `code-v1.2-3b` L-1~L-4 收口**：`src/data/http/index.ts` 动态 `import()` 拆出 `social.ts`、`dm.ts`、`plaza.ts`，首包保持 `< 150KB gzip`；`L-1`~`L-4` 均已验证关闭。
