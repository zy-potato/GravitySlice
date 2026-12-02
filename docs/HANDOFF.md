# HANDOFF.md — 会话交接（每次会话结束前由负责人更新，新会话先读这里）

> 当前接棒：**`V1.3-2`（云对象存储 OSS/COS 平滑切换 + CDN 卸载、云端图文机审、可观测性与 Sentry、`R4` 脱敏推荐漏斗、`P7` 广场官方精选专题、DeepSeek 辅助帖子转信号、比赛版 `site` 模式退役）已全部完成并通过独立对抗审查与全套自动化验收**；下一步按路线图进入 **`V1.3-3`（企业主体/ICP 与公安联网备案、同一套镜像迁回国内云节点、国内短信与微信公众号登录）**，或先将 `V1.3-2` 镜像发布至香港节点启用 OSS/COS、云审、Sentry 与 DeepSeek；`V1.3-3` 完成后统一实施 **`V1.3-4`（[docs/V1.3-PRODUCT-ITERATION.md](V1.3-PRODUCT-ITERATION.md) 9 项产品/UI/后台升级）**。
> 新会话只需读：`CLAUDE.md` + `docs/COLLABORATION.md`（含 §5.1 省流约定）+ 本文件 + `docs/STATUS.md` 中 `V1.3-3` 与遗留小项节 + `docs/DEPLOY.md`（按需查章节）。严禁整份通读 `src/data/store.ts` 或 `docs/DATA.md`。

## 当前位置（2026-12-02，Antigravity 完成 `V1.3-2` 全量开发、独立对抗审查与验收）

- **已完成**：比赛版（`2a60628`）→ `V1.0-2`–`V1.1-7`（本机闭环）→ `V1.2-1`–`V1.2-7b`（本机 Docker 独立后端封版）→ `V1.3-1`（香港节点上线运行）→ **`V1.3-2`（云存储、云审、可观测性、运营专题与 `site` 退役）**：
  - **契约与数据库迁移**：[docs/data/v1.3-2-ops-curation.md](data/v1.3-2-ops-curation.md) + `server/migrations/0009_v13_2_ops_curation.sql`（`moderation_tasks` 部分唯一去重、`rec_funnel_daily` 零 PII 日聚合、`plaza_collections` / `plaza_collection_posts`）。
  - **云对象存储 OSS/COS 平滑切换 + CDN 卸载**：
    - Node `server/src/storage/s3.ts` 新增 `S3_FORCE_PATH_STYLE`、`WHEN_REQUIRED` 校验和、`S3_SKIP_BUCKET_INIT` 与 `buildPublicCdnUrlFromBase()`（严格白名单仅放行 `posts/*`、`videos/*`，阻断 `chat_media/*`/`chat_videos/*`/`staging/*`/`..`/`%2e`/`?`/`#`）；`routes/media.ts` 公域帖子图文/视频在配置 `S3_CDN_BASE_URL` 时 302 卸载，私域聊天媒体恒鉴权代理 200；
    - C++20 `server/video-worker/` 新增 `GS_VID_S3_FORCE_PATH_STYLE` 与 `resolveS3ObjectTarget()`（支持 Virtual-Hosted Style、`:80`/`:443` 默认端口剥离、endpoint 路径前缀保留与 SigV4 编码一致），补充 `config_test`/`sigv4_test` 单测；
    - `docker-compose.prod.yml` 将 `rustfs` 移至可选 `local-s3` profile，更新 `.env.prod.example` 与 `docs/DEPLOY.md §6`，新增 `server/scripts/migrate-s3.sh`。
  - **云端图文机审与人工复审队列**：
    - `server/src/moderation/index.ts` 原生零 SDK 适配阿里云 Green 2.0（ACS3-HMAC-SHA256）、腾讯云天御 TMS/IMS（TC3-HMAC-SHA256）与本地默认兜底，防 HTTP-200 业务码/缺失字段 Fail-Open，支持 `GS_MODERATION_FAIL_MODE=review|block`；
    - 人工复审 `approve` 校验无同目标/关联图视频未决或驳回任务才恢复可见，`reject` 覆盖全目标类型下架/隔离并发送 `system` 通知、记录 `admin_audit_logs`。
  - **可观测性与 Sentry**：
    - `server/src/observability/sentry.ts` 零依赖 Sentry Envelope（深度 `>4` 截断、复合敏感键/Basic/Cookie/Query/坐标脱敏、服务端/客户端独立 20/min 令牌桶）；
    - `app.ts` 注入 `x-request-id`、慢请求结构化日志与扩展 `pino redact`；同源 `POST /api/telemetry/client-error`（`assertWriteOriginAndHeader` + IP 限频，前端 `src/main.tsx` `<0.2KB`）；`GET /api/admin/ops/health`。
  - **`R4` 脱敏推荐漏斗 + `P7` 官方精选专题 + DeepSeek 辅助转信号**：
    - `funnel.service.ts` 零 PII 日聚合（`UNNEST ... ORDER BY` 消除 AB-BA 死锁 + `day::text` 消除 `UTC+8` 偏移）；
    - `collections.service.ts` 专题 CRUD（严格 `coverUrl` 正则防穿越）与拉黑/`auto_hidden`/注销隔离；前端广场条件渲染横向专题条与懒加载 `/plaza/collections/:slug`；
    - `suggestSignal.service.ts` 对接 DeepSeek（外发字段先脱敏、输出拦截联系方式/URL、无 Key/超时自动降级 `fallback`），`EmitDrawer` 转信号接入「AI 帮写」；
    - `/admin/` 新增「机审复审」「精选专题」「运维与漏斗」三个管理标签页。
  - **比赛版 `site` 模式退役（方案 B）**：删除 `sites/`、`src/data/site.ts`、`tests/e2e/site/` 与旧站点单测/配置，并将服务端 400 `field` 回退与断网降级用例迁入 `tests/e2e/api-smoke.spec.ts`；同步清理 `CLAUDE.md` / `playwright.config.ts` / `package.json`。
  - **审查与验收**：
    - 独立 `code-reviewer` 对抗审查（[reviews/code-v1.3-2.md](../reviews/code-v1.3-2.md)）检出 5 项 High 与 4 项 Medium，**全部 5 项 High 及安全相关 Medium #1/#2/#4、Low #1/#3 已完成一轮修复并复验全绿**；余 `M-3`/`L-2` 记入 `docs/STATUS.md`「遗留小项」。
    - 验收门禁全绿：`typecheck`/`lint` 0 错 0 警、`pnpm test` 61 组 1,155 过/3 跳、`VITE_DATA_MODE=api` 首包 **`147.40KB gzip`**（`/admin/` 独占 `25.13KB`）、C++20 `ctest` 5/5、`pnpm test:api` 13 组 69 过/1 跳、`pnpm test:e2e:api` 17/17、`test:e2e:smoke` 58/58、受影响本地 E2E 129 过/3 跳（[reports/test-v1.3-2.md](../reports/test-v1.3-2.md)）；同步归档 `docs/LEARNING.md §5` `V1.3-2` 研读卡。

## 下一步

1. **可选（运维发布 `V1.3-2` 到香港节点）**：用户按需在香港 `.env` 填入 OSS/COS、阿里云/腾讯云机审、Sentry DSN 或 DeepSeek Key，自行或授权后执行 `git push` 与 `scripts/build-push-prod.sh` 滚动升级香港节点（如迁移旧 RustFS 媒体，按 `docs/DEPLOY.md §6` 跑 `server/scripts/migrate-s3.sh`）。
2. **下一开发里程碑：`V1.3-3`（备案与国内正式上线）**：企业主体、ICP 备案与公安联网备案；同一套镜像迁回国内云节点；接入国内短信验证码与微信公众号登录（主体认证后）；实名与未成年人合规。
3. **`V1.3-3` 完成后：`V1.3-4`（[docs/V1.3-PRODUCT-ITERATION.md](V1.3-PRODUCT-ITERATION.md)）**：集中落地线上首测沉淀的 9 项产品/后台/视觉升级。

## 未完成与提醒

- 本轮代码仅做本地 `git commit`，**未执行 `git push`，也未操作线上香港服务器**（严守红线，待用户明确确认）。
- 本机 Docker 开发栈 8/8 容器均为 `healthy`（`api` 与 C++20 `video-worker` 均已重新构建并运行 `0009_v13_2_ops_curation.sql`）；严禁双工具同时操作 `docker compose` 或 Playwright。
- 工作区外部工具生成物（`.claude/`、`.codegraph/`、`.codex/`、`.cursor/`、`.vscode/`）未纳入提交，继续保持隔离。
