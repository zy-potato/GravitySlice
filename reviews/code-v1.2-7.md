# 代码对抗审查：V1.2-7（V1.2-7a `3db9c3b` + V1.2-7b 工作区）

- **结论**：`APPROVE`（首轮 `REQUEST_CHANGES` 中的 2 项阻塞问题 H-1 / H-2 及顺手关闭的 M-1 / M-2 / L-2 已完成复核闭环；剩余 1 项中问题与 2 项低问题非阻塞，记入 `docs/STATUS.md` 遗留小项）
- **审查范围**：`docs/data/v1.2-7-admin.md`、`0007_admin.sql`、`config/app/security/*`、`admin.service.ts`、`routes/admin.ts`、`routes/auth.ts`、`signal.shared.ts`、`publisher.ts`、8 个业务服务写守卫、独立 `/admin/` 前端与守卫、`backup.sh`、`test-rt.sh`、`perf-core.ts`、`rt-load.mjs`、`admin.spec.ts`、`docker-compose.yml`、`.dockerignore`。

---

## 已修复并复核关闭项（复审通过）

- **[已关闭] H-1 禁言 (`mute`) 读写边界修复**：`server/src/services/signal.shared.ts:155-212` 新增 `ActiveUserOptions` 与 `requireWritableUser`（`ban` 全链路拦 403，`mute` 仅 `write: true` 写路径拦 403）；8 个业务服务写方法已切至 `requireWritableUser`，只读与自删/折叠/退房/取消关注/取消拉黑保持 `requireActiveUser`；`tests/api/admin.api.test.ts:602-682` 已补回归用例验证只读 200、写路径 403、自删放行。
- **[已关闭] H-2 脚本密码防 `ps` 暴露**：`server/scripts/backup.sh:17,33,45,63,69,75` 与 `server/scripts/test-rt.sh:15,47` 已改为 `export PGPASSWORD` + `docker compose exec -T -e PGPASSWORD postgres ...`（仅透传变量名、不拼 `=值`），明文密码不再进入宿主机 `argv`。
- **[已关闭] M-1 隐藏评论同步 `posts.comment_count`**：`server/src/services/admin.service.ts:1218-1230` 已在 `UPDATE post_comments ... RETURNING post_id` 后同事务重算 `posts.comment_count`，并由 `tests/api/admin.api.test.ts:616-628` 覆盖断言。
- **[已关闭] M-2 `test-rt.sh` 清理 SQL 防注入**：`server/scripts/test-rt.sh:39-53` 已对 `visitorIds` 做 UUID 正则白名单过滤，并通过 `psql -v ids="$IDS_CSV"` + `:'ids'` 参数化绑定与数组遍历替代裸拼与非引号拆词。
- **[已关闭] L-2 举报详情连点乱序守卫**：`src/admin/pages/ReportQueuePage.tsx:362-388` 已引入 `detailSeqRef` 保护异步回填与 `detailLoading` 状态。

---

## 遗留非阻塞项（记入 `docs/STATUS.md` 遗留小项）

- **M-3 封禁账号登录前置校验**：`server/src/routes/auth.ts:321-325,441-445` 当前在 `authenticateWithCode` / `completePasswordLogin` 提交并 `revokeSession` 之后才调用 `issueSessionForReply` → `assertNotBanned`，被封禁账号携带 `guestVisitorId` 登录时可能先消费 OTP 或触发旧访客会话吊销后再返 403；后续可将封禁检查前置至状态变更之前。
- **L-1 硬编码容器名**：`server/scripts/test-rt.sh:78`（`gravityslice-realtime-1`）与 `server/src/scripts/perf-core.ts:142`（`gravityslice-api-1`）依赖默认 Compose 项目名，后续可改为 `docker compose ps -q <service>` 动态获取。
- **L-3 文档与文案细微偏差**：`server/src/config.ts:55,58-70` 与 `docs/data/v1.2-7-admin.md:46` 仍提及整数跳数（Fastify 5.8 对数字跳数按 fail-closed 拒信），建议收敛为 `false | true | CIDR/预设列表`；`src/admin/AdminApp.tsx:115` 与 `src/admin/client.ts:303` 提示「10 分钟后再来」，而后端滑窗为 60 秒（`server/src/routes/admin.ts:17`）。

---

## 已通过核查红线清单

- [x] **隐私 SQL 隔离**：`admin.service.ts` 全文零 `lat_grid`/`lng_grid`/`geom`/`identifier_hash`/`identifier_enc`/`password_hash`；`getUserDetail` 仅返 `masked_identifier`；`admin_audit_logs.meta` 严格 12 键白名单，Pino `redact` 覆盖 `x-gs-admin-token`/凭据/坐标/自由文本。
- [x] **单条聊天审计与媒体防遍历**：`dm_message`/`meet_message` 列表占位不泄正文，详情仅查 `WHERE m.id = $1`（零上下文）且必写 `view_report_target` 审计；`/api/admin/media/:source/:id` 强校验 allowlist + UUID + `EXISTS (... JOIN reports ...)`，`Cache-Control: no-store` + `nosniff`。
- [x] **鉴权、防伪造与前端隔离**：`GS_TRUST_PROXY` + `req.protocol === 'https'` + `127.0.0.1:8787` 闭合 `code-v1.2-1` M-1；管理员口令 SHA-256 + `timingSafeEqual` + 10 次/60s IP 滑窗；`/api/appeals` 恒 202 防枚举 + 3 次/24h 限流；前端零 `VITE_ADMIN`、零 `localStorage` 存口令、`credentials: 'omit'`、Blob URL 卸载即 `revokeObjectURL`、主站首包 0B 后台混入（`bundle-budget.test.ts` 已守卫）。
- [x] **并发、锁序与 `onCommit`**：`semaphore.ts` 直接接力无超发、异常必释放、`unref` 防定时泄漏、429 不污染密码错窗；处罚/申诉事务严守 `users FOR UPDATE -> admin_penalties -> admin_appeals` 锁序 + 惰性过期 + 部分唯一索引；`gs:ban:<uid>` 读写与 `revokeUserSessions`/踢线均挂 `onCommit`（ROLLBACK 不外发）。
- [x] **运维脚本与压测安全**：`backup.sh` / `test-rt.sh` 零命令行明文密码、UUID 白名单 + 参数化清理、`EXIT` trap 清临时库与 `600` 原子 `mv`；`perf-core.ts` 具备回环硬锁、负载 `< 25` 与无 Playwright 检测及 `finally` 无痕清理。
