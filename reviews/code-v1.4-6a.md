# V1.4-6a 独立对抗代码审查报告

- 审查范围：`V1.4-6a` 全部改动（A1 安全纵深与并发锁、C5 开放注册防刷细项、C2 个人主页搭子数、D2 发帖正文 `@` 提及后端与迁移、A2 落地页与登录页设计小修）
- 审查基准：`docs/data/v1.4-6-polish-and-mentions.md`、`CLAUDE.md`
- 核查结论：**无「高」严重度阻塞项，允许放行**。共发现 **4 个「中」**、**2 个「低」**问题，建议在 `V1.4-6b` 顺手收口并记入遗留小项。

---

## 简要核查结论

- **A1 安全纵深与并发锁**：`media.service.ts` 6 处公域媒体查询均补齐 `u.status = 'active'` 与 `admin_penalties` `ban` 校验（`$2` 参数绑定准确、头像 `post_id IS NULL` 放行边界清晰）；`gsReleaseLock` Lua 原子 compare-and-del 与 3 处 `crypto.randomUUID()` 锁令牌无 TOCTOU 竞态；`GET /api/visitors/:id`、`GET /api/slice-id/check`、`collections` 已接入 `requireReadSession` + DB 层 `requireActiveUser` 二次兜底；`purgeExpiredGuests` 已 `await` S3 清理且日志脱敏；M-3 存量游客会话自愈经 `CREDENTIAL_UNAUTHORIZED_METHODS` 隔离，不误伤密码/验证码输错。
- **C5 开放注册防刷**：非找回密码路径先只读 `check`、冲突时 `consume`、冷却不扣 IP 额度；日帽前置只读 `check` 位于 `gsIssueOtp` 前；`reset_password` 后台投递超限由 `.catch()` 静默吸收，维持统一 200 无枚举侧信道；注册 `authenticateWithCode`/`upgradeGuestAccount` 在事务内确认无 `raceOwner` 后原子 `assertRegisterIpBudget`，无并发超发漏洞。
- **C2 个人主页「搭子数」**：`api`/`local` 双端均剔除双向拉黑；他人开启 `hideFollowLists` 时服务端强制返回 `buddyCount: 0` 且前端收起整块统计栏；他人主页渲染为纯 `<div>` 不可点击，零隐私与坐标泄露。
- **D2 发帖正文 `@` 提及**：`0013_v14_6_post_mentions.sql` 约束、索引与 `LEARNING §2` 注释完备；写时仅放行互关/搭子且活跃非封禁非拉黑，其余静默过滤；全部 4 处 `buildPostView` 路径均已接入 `loadPostMentionsMap`；D1 `GET /api/public/posts/:id` 零 `mentions` 泄露；`NotificationRow` 与 `messagesHelpers` 对 `comment_id IS NULL` 帖子提及展示与跳转正确。
- **A2 落地页与登录页设计小修**：异常态已消除双主按钮与缺失 `<h1>`；`LoginPage` 已去重外层 `<label>`；发现桌面端视频/纯文字封面 `maxWidth` 内联覆盖问题（见 M-4）。

---

## 问题清单

### 高严重度（阻塞）

无。

---

### 中严重度（非阻塞，建议纳入 V1.4-6b 或遗留小项）

#### M-1：并发越过只读 `check` 时，超额请求已写入目标 60s 冷却与 OTP 后才被 IP 额度拒绝
- **位置**：`server/src/services/account.service.ts:1506-1530`（及 `496-510`）
- **问题**：
  1. L1344-1349 先只读 `check`，L1506 执行 `gsIssueOtp` 写入目标 60s 冷却键和 OTP，L1530 才 `consumeIpBudget()`。同一 IP 并发向不同目标发码且同时通过只读 `check` 时，超额请求虽在 `dispatchOtp` 前被 429 拦截（不外发），但已给目标写入 60s 冷却键与未下发的 OTP。
  2. 另外 `sendEmailWithinBudget`（L496-510）仅加了 `email_to_hour`（1 小时 10 条），未像 `sendSmsWithinBudget`（L465）那样加 60s 1 条短窗，三入口交替可在 1 分钟内连发 3 封邮件（仍受每小时 10 封帽约束）。
- **改法**：`consumeIpBudget()` 在 L1530 失败抛 `rate_limited` 前，若 `status === 'OK'` 可顺手 `redis.del(otpCoolUnconsumedKey(targetKey), otpCoolPurposeKey(...), challengeRedisKey)` 清理刚落库的无效冷却/OTP；可选在 `sendEmailWithinBudget` 补齐 `email_to_min` 60s 短窗（与短信同口径）。

#### M-2：`loadPostMentionsMap` 读时未过滤已进入注销冷静期或被封禁的被提及人
- **位置**：`server/src/services/plaza.shared.ts:563-574`（及 `src/data/store.ts:2846-2852`）
- **问题**：`loadPostMentionsMap` 读时仅排除了双向拉黑 `blocks`，漏掉了与紧邻 `loadCommentMentionsMap`（`plaza.shared.ts:529`）一致的 `u.status IN ('guest', 'active')`（或 `u.status = 'active'`）以及生效中 `ban` 过滤。若被提及人发帖后申请注销进入冷静期或被封禁，历史帖的 `mentions` 仍会继续暴露其公开资料。
- **改法**：在 `loadPostMentionsMap` 的 `WHERE` 中补充 `AND u.status = 'active'` 与生效中 `ban` 的 `NOT EXISTS` 过滤；`src/data/store.ts:2846-2852` 同步过滤 `accounts.get(uid)?.status === 'pending_deletion'`。

#### M-3：`local` 模式 `restoreLocalPosts` 未恢复 `StoredPost.mentionIds`，刷新后发帖 `@` 提及丢失
- **位置**：`src/data/index.ts:195-225`（及 `src/data/store.ts` `seed` 帖子导入路径）
- **问题**：契约 §2.1 与 `src/data/constants.ts:677` 定义 `StoredPost.mentionIds` 用于 `local` 模式刷新恢复，且 `store.ts:7751` `exportStoredPost` 已导出该字段；但 `src/data/index.ts:219-223` `restoreLocalPosts` 解析记录并调用 `store.seed({ posts: [...] })` 时未读取和透传 `mentionIds`，导致 `local` 模式页面刷新后帖子 `@` 提及丢失。
- **改法**：在 `restoreLocalPosts` 中校验并截断 `record.mentionIds`（字符串数组、最多 `POST_MENTIONS_MAX` 项，非法值静默丢弃），传给 `store.seed` 写入 `postMentions`。

#### M-4：`PublicPostPreviewPage` 视频与纯文字封面的 `md:max-w-[460px]` 被内联 `style.maxWidth` 覆盖失效
- **位置**：`src/app/plaza/PublicPostPreviewPage.tsx:190`、`215`
- **问题**：L190 与 L215 在同一元素上同时声明了 `className="... md:max-w-[460px]"` 与 `style={{ maxWidth: carouselWidth(...) }}`。内联 `style` 优先级高于 CSS 类，桌面端 `carouselWidth('3:4')` 等计算值（> 460px）会直接覆盖 `md:max-w-[460px]`，导致桌面收敛媒体宽度的修复仅对图片轮播（L205，拆了外层 wrapper）生效，对视频与纯文字封面实际无效。
- **改法**：与 L205 图片轮播保持一致，将 `md:max-w-[460px]` 放在外层 `mx-auto` 容器，内层再挂 `style={{ maxWidth: carouselWidth(...) }}`。

---

### 低严重度（非阻塞）

#### L-1：`AppRoot` `onAuthRequired` effect 依赖数组包含未使用的 `handleLegacyGuestExpired`
- **位置**：`src/app/shell/AppRoot.tsx:365-382`
- **问题**：L382 依赖数组写为 `[handleLegacyGuestExpired]`，但 `onAuthRequired` 回调体内并未使用该函数。
- **改法**：恢复为 `[]`。

#### L-2：`editPost` 比对 `mentionsChanged` 依赖 `ORDER BY created_at ASC, mentioned_user_id ASC`，同秒入库后按原非升序列表提交会误判变更并消耗编辑次数
- **位置**：`server/src/services/plaza.service.ts:991-996`
- **问题**：`createPost` 对同一帖的多位被提及人写入完全相同的 `nowIso`，`editPost` 读回 `curIds` 实为按 UUID 字典序排列；若调用方以原顺序（如 `[uuidB, uuidA]`）重复提交未改动的 `mentionIds`，逐下标比对会误判 `mentionsChanged = true`，导致白扣 `edit_count` 并重写 `post_mentions`。
- **改法**：改为无序集合比较（`curIds.length !== nextMentionIds.length || nextMentionIds.some((id) => !curSet.has(id))`）。
