# code-v1.3-4a 审查报告（高风险档：凭证 M-1/M-2、`signals.city_id`、并发汇总锁）

> 审查日期：2026-12-03｜范围：`git diff`（基线 `64bc05f`）+ 未跟踪新文件 `0011` 迁移、`trending.service.ts`、`metrics.service.ts`、三份新测试
> 依据：`docs/data/v1.3-4-plaza-search-metrics.md`（含 §9）、`CLAUDE.md` 红线、`reviews/code-v1.3-3.md` Medium 1–3

## 结论：可合并（0 项 High）

核对后没有阻塞项：
- **零坐标**：`signals.city_id` 只在 `emitSignal` 由 `snapped` 网格经 `nearestCity` 推出，`buildSignalView` 是字段白名单，任何视图都不带出 `city_id`；热榜返回体只有 id / 文本 / 枚举 / 徽标，没有任何数值，城市风向有 ≥3 位发起人门槛；大屏城市按「当日去重作者 < 3 并入 `_other`」处理，只到城市级。
- **M-2**：SMTP 已改为后台投递，存在 / 不存在两条路径都调用同一个 Lua。剩余的毫秒级查询差异列为 Medium 1。
- **M-1**：先 peek（只比对、不消费），再做业务校验，最后原子消费。错码照常累计尝试次数；并发下只有一个请求能拿到 OK。没有引入新的枚举侧信道。
- **M-3**：三个设置接口在 api 改用 `requireRegisteredUser`，local 加了 `requireRegisteredVisitor`，`sendDirectMessage` 双端一致返回 `auth_required`；冷静期账号仍是 `forbidden`。
- **推荐**：游标 v3 绑定了 `category`，画像缓存键升为 `v2`，打散维度改为分区；漏斗 UPSERT 按新主键 `(slice, category, source, pers)` 排序，锁序一致。
- **验证**：`pnpm typecheck && pnpm lint` 0 错；3 个单测文件 21/21 通过；API 测试（v13-4 + password）13/13 通过；`bundle-budget` 4/4 通过。

## 阻塞问题

无。

## 遗留小项（记入 `docs/STATUS.md`）

### Medium
1. **找回密码仍有毫秒级账号存在性时序差**：`server/src/services/account.service.ts:624-660` 中，`resolveResetAccount` 命中账号时要跑 3 次查询（查找 + `getUserAndIdentities` 两次），未命中只跑 1 次。而且它在 IP 限频（`:1047-1051`）之前执行，所以被限频的 429 响应也会带出这个差异，攻击者可以反复取样。`resetPassword`（`:2112-2125`）在账号不存在时也不调用 Lua，直接返回。改法：把 IP 滑窗挪到 `resolveResetAccount` 之前；把用户和身份合成一条 JOIN 查询，命中与否查询次数相同；`resetPassword` 在账号不存在时对 `gs:otp_noop:<hash>` 也跑一次 `gsVerifyConsumeOtp`。
2. **按需补算今天时不持汇总锁**：`server/src/services/metrics.service.ts:301-306` 的 `ensureTodayFresh` 直接调用 `rollupDay`，可能与定时 `runRollup`、其他管理员请求或其他实例同时对同一天执行「DELETE + UPSERT」。当天第一次汇总时表里还没有行，DELETE 起不到串行作用；而 UNNEST 插入顺序没有排序，存在 40P01 死锁的可能，后果是大屏偶发 500 或残留旧维度行。改法：`rollupDay` 事务开头加 `SELECT pg_advisory_xact_lock(hashtext('gs:metrics:' || $day))`；INSERT 加 `ORDER BY u.metric, u.dim`。
3. **`registered_total` 每天都全表扫描 `users`**：位置 `server/src/services/metrics.service.ts:177-180`。启动补算 30 天就扫 30 次，之后每 5 分钟扫 2 次，违反契约 §5.2「禁止全表 count(*)」。改法：只对今天实算，历史日用「前一日快照 + 当日 `new_registered`」累加；或者给 `users` 加部分索引 `WHERE is_registered AND NOT is_demo`，并改成 `count(DISTINCT user_id) FROM user_auth_identities WHERE created_at < $2`，走 0011 新增的时间索引。
4. **热榜冷启动可能被并发击穿**：位置 `server/src/services/trending.service.ts:88-92`。抢不到锁又没有旧值时，所有并发请求都会直接回源计算，注释里「最多并发一次」的说法不成立。另外 `heatCte` 在帖子和话题两条查询里各算一遍（`:144-171`）。改法：抢锁失败且没有旧值时，先轮询主键 3 次、每次间隔 100ms，仍未命中就返回空榜；话题改成从帖子候选结果里聚合，或者合成一条 SQL。
5. **0011 回填会重写每一行 posts**：位置 `server/migrations/0011_v13_4_plaza_metrics.sql:18-25`。新列默认值是 `'share'`，所以 `WHERE p.category = 'share'` 命中全部行。这会让 STORED 生成列（`search_*`）和 GIN 索引全部重算，整个迁移事务期间一直持有 ACCESS EXCLUSIVE 锁。另外，如果手工重放，作者主动选的 `share` 会被改写，与头部注释「手工重放也安全」不符。改法：WHERE 改为 `p.category = 'share' AND (p.slice IN ('basketball','badminton','coffee','meal') OR EXISTS (SELECT 1 FROM media_videos v WHERE v.post_id = p.id))`，并修正注释。部署时要先停旧容器再迁移：主键重建后，旧代码的 `ON CONFLICT (day, slice, recall_source, personalize_enabled)` 找不到匹配的唯一约束，会被 `.catch` 吞掉，导致漏斗数据静默丢失。
6. **首包余量仍不足 1KB**（续 code-v1.3-3 M-4）：本轮 `bundle-budget` 通过，负责人实测 149.2KB / 150KB。4b 必须先完成 §7.4 的 `gate` / `resume` 下沉，再加任何界面。

### Low
1. `idx_signals_city_active`（`0011:93-95`）用不上：`computeCity` 的 WHERE 里没有 `status = 'active'`，实际走的是 `idx_signals_created_at`。要么把 cur 拆成单独一条带 `status = 'active'` 的查询，要么删掉这个索引。
2. 锁释放不是原子操作：`trending.service.ts:102` 不比对值就直接 `del`；`metrics.service.ts:296-297` 是先 `get` 再 `del`。都应改为 Lua 比对后删除。
3. 热度没有按互动人去重，作者在自己帖子下连发评论（每条 ×2）就能刷进热榜。建议排除作者本人的互动，或者对每人每帖的贡献设上限（双端同改）。
4. `sendAuthCode(reset_password)` 去掉 `unavailable` 后，没有配置 mailer 时会静默不发邮件。建议启动时，或在 `ops` 健康检查里，对「开启了邮箱登录却没有 mailer」打告警。
5. 双端行为不一致：传 `category=''` 时，api 的 `listPosts` / `searchPosts` 当作「全部」，local 抛 `invalid_input`。统一为把 `''` 当 `null`。
6. 冷静期账号调 `setDmRequestPolicy` 时，api 文案是「升级正式账号后才能修改此设置」，local 是「账号正在注销冷静期…」。错误码一致，文案应对齐。
7. 契约 §8 列的测试文件名（`plaza-category.api`、`search-trending.api`、`admin-metrics.api`、`password.api` 补）与实际的单文件 `tests/api/v13-4-plaza-metrics.api.test.ts` 不一致，需在 §9 补记。
8. `recordResponse` 对每个响应（包括健康检查）都发一次 MULTI。Redis 断线时 ioredis 的离线队列会在内存里堆积，建议先判断 `redis.status !== 'ready'` 再直接返回。
9. 热榜走旧值（最长 1h）时，按查看者复核只用了 `visiblePostWhereSql`，不检查作者是否已被封禁或进入冷静期。复核 SQL 里应补 `users.status` 和封禁条件。
