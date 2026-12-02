# GravitySlice V1.3-2 独立对抗代码审查报告（2026-12-02）

> 审查方：独立上下文 `code-reviewer` 子智能体  
> 结论：已确认私域聊天媒体（`chat_media/*`、`chat_videos/*`）零 CDN 外泄、无 SQL 注入、`rec_funnel_daily` 零 PII/坐标；发现 **5 项 High（阻塞）**、**4 项 Medium**、**3 项 Low**。本轮已完成全部 **5 项 High** 及安全相关 Medium（#1、#2、#4）的一轮修复并复测通过，剩余低风险项记入 `docs/STATUS.md`「遗留小项」。

## High（阻塞 — 本轮已全部修复）

1. **云审 HTTP-200 错误体或缺失 `Suggestion` 静默放行（Fail-Open）** — `server/src/moderation/index.ts:140-172, 231-235`
   - **修复**：阿里云强制校验 `(json.Code === undefined || json.Code === 200) && json.Data != null`；腾讯云强制校验 `Suggestion` 属于 `'Pass' | 'Review' | 'Block'`，否则抛错进入 `failFallback()` 遵守 `GS_MODERATION_FAIL_MODE`。
2. **机审 `reject` 仅处理 `post/comment/signal` 且 `approve` 未排除同目标其他待审/驳回任务** — `server/src/moderation/index.ts:479-519`
   - **修复**：`approve` 恢复帖子/评论前增加 `NOT EXISTS` 核验无同目标/关联图片的其他 `pending`/`rejected` 任务；`reject` 补齐 `post_image`（隐藏关联帖子）、`video_poster`（隐藏关联帖子或标记视频失败）、`user_profile`（清空签名并重置默认昵称）、`dm_message`（标记 `hidden`）的联动处置。
3. **Sentry 脱敏器 `depth > 4` 返回原始对象且未覆盖复合键名/Cookie/Query** — `server/src/observability/sentry.ts:22-28, 48-74, 182`
   - **修复**：`depth > 4` 对对象/数组返回 `'[TRUNCATED]'`；键名正则改为子串匹配复合敏感字段（如 `user_lat`、`access_token`、`set-cookie`、`ws_ticket`、`client_ip`）；正文脱敏补齐 `Basic`、`Cookie:`、`gs_session=` 与 URL Query 参数脱敏；记录 `release` 前先脱敏。
4. **`R4` 漏斗 `UTC+8` 日期前移 1 天 + 并发批量曝光 `UNNEST` 死锁风险** — `server/src/services/funnel.service.ts:104-126, 199-241`
   - **修复**：`getSummary()` 改用 `day::text AS day` 避免 `pg` 本地时区解析 `DATE` 偏移；`recordBatchExposures()` 在 `UNNEST` 子查询按 `(slice, source, pers)` 固定字典序排序加锁消除 AB-BA 死锁（`40P01`）。
5. **C++20 SigV4 `resolveS3ObjectTarget` 未剥离默认端口（`:80`/`:443`）、path-prefix 丢失与特殊字符编码不一致** — `server/video-worker/src/sigv4.cpp:50-103`
   - **修复**：规范化 `hostPart`（小写并剥离 `http:80` / `https:443`）；`forcePathStyle=true` 时将 endpoint 基础路径并入 `canonicalUri`；`target.url` 路径段与 `encodeUriPath` 保持一致编码，并补充 `sigv4_test` 单测用例。

## Medium（#1、#2、#4 已随本轮一并加固；#3 记入遗留小项）

1. **[已修]** `/api/telemetry/client-error` 补齐 `assertWriteOriginAndHeader` 同源/头校验，并将 Sentry 服务端与客户端令牌桶拆分，防止客户端错误风暴饿死服务端 500 告警。
2. **[已修]** DeepSeek `suggestForPost` 外发字段先过 `scrubSensitiveText`，模型输出追加 URL/联系方式/坐标复检（命中自动回落 `fallback`），并去除 `llmBaseUrl` 末尾 `/`。
3. **[记入遗留小项]** `enqueueTask` 冲突更新 `labels` 与超 2000 字长文本分片云审（待后续优化）。
4. **[已修]** `normalizeCoverUrl` 收紧为严格 `/^\/api\/post-images\/[0-9a-f-]{36}(\?variant=thumb)?$/i` 或合法 `https://` URL，阻断 `..` 路径穿越；匿名查询对齐 `posts` 可见性条件。

## Low（记入遗留小项）

- `ops.service.ts` `sentryEnabled` 改用 `parseSentryDsn(config.sentryDsn) !== null`（顺手已修）；
- `collections.service.ts` `setCollectionPosts` 改为单条 `UNNEST` 批量插入；
- `s3.ts` `buildPublicCdnUrlFromBase` 追加拒绝 `%2e`/`?`/`#`/空白字符（顺手已修）。
