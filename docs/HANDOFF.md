# HANDOFF.md — 会话交接（每次会话结束前由负责人更新，新会话先读这里）

> 当前接棒：**`V1.3-1`（香港种子内测）已正式部署上线运行（`https://gravityslice.cn`，真恢复备份与每日 cron 已生效），并已将用户线上首测的 9 项产品/UI/后台升级蓝图归档至 `docs/V1.3-PRODUCT-ITERATION.md`（排期于 `V1.3-3` 后统一作为 `V1.3-4` 实施）；下一步可直接启动 `V1.3-2`（云对象存储 OSS/COS、云端机审、可观测性与 `R4`/`P7`/`S4`）**。
> 新会话只需读：`CLAUDE.md` + `docs/COLLABORATION.md`（含 §5.1 省流约定）+ 本文件 + `docs/STATUS.md` 中 `V1.3-2` 与遗留小项节 + `docs/DEPLOY.md`（按需查章节）。严禁整份通读 `src/data/store.ts` 或 `docs/DATA.md`。

## 当前位置（2026-12-02，Antigravity 完成 `V1.3-1` 并协助上线香港节点，同步归档 `V1.3-4` 升级蓝图）

- **已完成**：比赛版（`2a60628`）→ `V1.0-2`–`V1.1-7`（本机闭环）→ `V1.2-1`–`V1.2-7b`（本机 Docker 独立后端封版）→ **`V1.3-1`（香港种子内测上线全套交付）**：
  - **SMTP 生产发信升级**：`server/src/config.ts` 新增 `SMTP_SECURE`/`SMTP_USER`/`SMTP_PASS`/`SMTP_TIMEOUT_MS`（`app.ts` `redact` 增 `*.smtpPass`），`server/src/mailer/index.ts` 支持 Resend `465 TLS`、587 STARTTLS 与本机 Mailpit `1025` 三档模式及脱敏错误处理。
  - **生产编排、Caddy 自动 HTTPS、RustFS 方案 A 与备份/构建脚本**：
    - `docker-compose.prod.yml`（仅 `caddy` 发布 `80/443`，其余 6 容器零宿主机端口；2C2G 内存限额 + `NODE_OPTIONS=--max-old-space-size=256` + 统一 `json-file 10m×3` 压缩轮转；`rustfs` 持久化卷过渡）；
    - `deploy/Caddyfile`（`www → apex` 301、自动 Let's Encrypt HTTPS、安全响应头、`/api/*`、`/rt` 屏蔽 `/metrics`、`/gs-media/staging/*` 仅放行 `PUT/OPTIONS` + `X-Amz-Signature` + 原样 `Host` + `52MB` 上限完美匹配 SigV4、`/admin/` `noindex + no-store`）；
    - `.env.prod.example`（零真实密钥，仅模板与 `openssl rand` 生成指引）；
    - `scripts/build-push-prod.sh`（Mac Apple Silicon `docker buildx --platform linux/amd64 --push` 推送阿里云香港 ACR + `VITE_DATA_MODE=api pnpm build` + `dist/` 密钥扫描）；
    - `server/scripts/backup.sh`（去除宿主机 Node 依赖，兼容 Ubuntu 24.04 与 macOS，支持 `GS_COMPOSE_FILE`、安全 `.env` 读取与 `export PGPASSWORD` 零 `argv` 密码，已实跑 `restore_check ok` 8 迁移）；
    - `docs/DEPLOY.md` 完整上线、cron 备份、异地冷备、回滚与 `V1.3-2` 切 OSS/COS 迁移指南；双 C++20 Dockerfile 锁定多架构 Debian digest（收口 `code-v1.2-5` L-2/L-3），`test-rt.sh`/`perf-core.ts` 改动态容器 ID（收口 `code-v1.2-7` L-1）。
  - **V1.3-1 产品、合规与 `plan-v1.2-7 §6` 轻量运营三项**：
    - 契约 [docs/data/v1.3-1-launch.md](data/v1.3-1-launch.md) + 迁移 `server/migrations/0008_v13_launch.sql`（`invite_codes`/`invite_code_redemptions`、`admin_announcements`、`notifications.kind` 扩 `'system'` + `system_title`/`system_body`）；
    - `GET /api/config/public` + `GS_AUTH_EMAIL_ONLY`（全 5 条写路径拒绝手机号）+ `GS_INVITE_REQUIRED`（仅新注册与游客升级校验、事务内 `UPDATE ... used_count < max_uses` 原子防并发超发、老用户免码）；收口 `code-v1.2-7` M-3 封禁登录前置校验；
    - 合规文档 `docs/compliance/{TERMS,PRIVACY}.md` 与 3 个未登录可直达懒加载路由 `/legal/terms`、`/legal/privacy`（含 `G2` 算法推荐机制与开关披露）、`/appeal`（无会话申诉页）；版本号更新为 `1.1.0`；
    - `G1` 二维码分享卡片（`src/lib/shareCard.ts` + 懒加载 `src/components/ShareCardSheet.tsx` + `uqr`，接入主页与帖子详情，支持保存 PNG 与复制链接，零坐标/零首包增量）；
    - 轻量运营三项：零扇出公告横幅（`GET /api/announcements/active` + `AnnouncementBanner`）、举报处置 `system` 回执通知、违规资料重置（`POST /api/admin/users/:id/profile-reset` + 旧头像 S3 清理），全部接入 `/admin/` UI（含「公告横幅」「内测邀请码」与 `UserPage` 重置卡片）。
  - **验收与安全终审**：
    - 独立 `code-reviewer` 终审结论 **`APPROVE`**（[reviews/code-v1.3-1.md](../reviews/code-v1.3-1.md)，0 阻塞项），且顺手闭环 `M-1`/`M-2`/`M-3`/`L-1`/`L-2`；
    - 门禁全绿：`typecheck`/`lint` 0 错 0 警、`pnpm test` 76 组 2334 过/28 跳、`VITE_DATA_MODE=api` 首包 **`147.74KB gzip`**（`/admin/` 专属 JS **`20.01KB gzip`**）、`pnpm test:api` 12 组 63 过/1 跳、`pnpm ops:backup` `restore_check ok`、`pnpm test:e2e:api` 15/15、全量 `pnpm test:e2e` 718 例修复复验全绿、`test:e2e:smoke` 58/58（[reports/test-v1.3-1.md](../reports/test-v1.3-1.md)）；同步归档 `docs/LEARNING.md §5` `V1.3-1` 研读卡。

## 下一步（启动 `V1.3-2`；`V1.3-3` 完成后统一落地 `V1.3-4`）

1. **当前可立即启动：`V1.3-2`（云存储、机审与可观测性）**：
   - 将内测期 RustFS 平滑切换至阿里云 OSS / 腾讯云 COS + CDN（只换配置 + 数据迁移）；
   - 接入云端图文机审、Sentry 与脱敏结构化日志；
   - 落地 `R4` 脱敏推荐漏斗埋点、`P7` 广场官方精选专题/合集，并按内测数据评估是否上线 `S4` 今日预约型信号；顺手评估彻底退役比赛版 `site` 模式与 `tests/e2e/site/`（迁走前端离线降级断言至 `api` E2E）。
2. **`V1.3-3`（国内备案迁移）后统一实施：`V1.3-4`（[docs/V1.3-PRODUCT-ITERATION.md](V1.3-PRODUCT-ITERATION.md)）**：
   - 集中落地线上首测沉淀的 9 项升级：后台数据大屏 + 脱敏趋势分析 Agent、独立搜索热榜页、广场与信号解耦（发现/关注/同城/引力精选 + 内容分区）、引力号+密码直登与改密双验证、游客只读+分享收紧、全局「发起」双选、第 7 个信号切片「其他」、分享卡片视觉精修，以及 Opus 前端 UI 分批精修指南。

## 未完成与提醒

- 本地提交均未 `git push`（已按红线仅做本地 commit；用户确认后方可推送）。
- 7 个本机开发 Docker 容器仍为 `healthy`（`api` 已重建含 `0008_v13_launch.sql`）；严禁双工具同时操作 `docker compose` 或 Playwright。
- 工作区外部工具生成物（`.claude/` 下的本地工具注入、`.codegraph/`、`.codex/`、`.cursor/`、`.vscode/`）未纳入本轮提交，继续保持隔离。
