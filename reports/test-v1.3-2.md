# V1.3-2 测试与验收报告（2026-12-02）

## 1. 验收范围

- **云对象存储 OSS/COS 平滑切换 + CDN 卸载**：Node S3Client `S3_FORCE_PATH_STYLE` / `WHEN_REQUIRED` / `S3_SKIP_BUCKET_INIT` / 公域 `posts/*` & `videos/*` 白名单 302 卸载（私域 `chat_media/*` & `chat_videos/*` 严禁外泄）+ C++20 `video-worker` `GS_VID_S3_FORCE_PATH_STYLE` Virtual-Hosted Style SigV4 适配 + Compose `local-s3` profile + `migrate-s3.sh`。
- **云端图文机审与复审队列**：阿里云 Green 2.0 / 腾讯云天御 TMS·IMS / 本地兜底三态切换、`review` / `block` 故障策略、`moderation_tasks` 人工复审队列及 `approve`/`reject` 闭环（`admin_audit_logs` + `system` 通知）。
- **可观测性与 Sentry**：`x-request-id`、慢请求日志、扩展 `pino redact`、零依赖 Sentry Envelope（深度坐标/PII 脱敏 + 20/min 令牌桶）、同源 `POST /api/telemetry/client-error`、`GET /api/admin/ops/health`。
- **`R4` 脱敏推荐漏斗 + `P7` 广场官方精选专题 + DeepSeek 辅助帖子转信号**：零 PII 日聚合漏斗、专题 CRUD 与拉黑/隐藏隔离、DeepSeek 零 PII 转信号与自动规则降级。
- **比赛版 `site` 模式退役（方案 B）**：清理 `sites/`、`src/data/site.ts`、`tests/e2e/site/` 与相关单测/配置，并将服务端 400 `field` 校验回退与断网降级用例迁移至 `api-smoke.spec.ts`。

## 2. 自动化测试结果

| 验收项 | 命令 | 结果 | 备注 |
|---|---|---|---|
| 类型检查与代码规范 | `pnpm typecheck && pnpm lint` | **通过（0 错误 / 0 警告）** | 前端 + 后端 + 测试全量通过 |
| 单元/契约/构建/压测 | `pnpm test` | **61/61 文件通过（1,155 passed, 3 skipped）** | 含 `v13-2-ops-curation.test.ts`、`build-artifact.test.ts`（`local`/`api`）、`bundle-budget.test.ts`、`load.test.ts` |
| C++20 `video-worker` 构建与单测 | `docker compose up -d --build --wait api video-worker` | **5/5 `ctest` 通过** | `config_test`、`sigv4_test`（含 Virtual-Hosted Style）、`mp4_privacy_test`、`ffmpeg_cmd_test`、`process_test` 全绿；8/8 容器 Healthy |
| 真实容器 API 集成测试 | `pnpm test:api` | **13/13 文件通过（69 passed, 1 skipped）** | 含 `v13-2-ops-curation.api.test.ts` 6/6 全绿（CDN 302 vs 私域 200、云审/复审/审计/通知、Sentry/健康快照、R4 漏斗、P7 专题隔离、DeepSeek 与降级） |
| 真实后端 + 管理后台 E2E | `pnpm test:e2e:api` | **17/17 通过（27.4s）** | 含 `admin.spec.ts` 新增机审复审/官方专题/运维漏斗三标签页 + `api-smoke.spec.ts` 迁入的 400 `field` 校验与断网降级 |
| 核心烟雾 E2E | `pnpm test:e2e:smoke` | **58/58 通过（34.3s）** | `nav-shell` / `visitor-identity` / `account` 全绿 |
| 受影响本地 E2E | `GS_E2E_SCOPE=local playwright test plaza plaza-convert emit-signal` | **129 passed, 3 skipped（2.0m）** | `EmitDrawer` / `PlazaPage` / `site` 退役零回归 |

## 3. 性能与产物体积预算（`VITE_DATA_MODE=api`）

- **主站首包 JS gzip**：**147.40 KB**（预算 `< 150 KB`，较 V1.3-1 的 `147.74 KB` 净降 `0.34 KB`；独立 CSS `14.80 KB gzip`）。
- **`/admin/` 独立独占 JS gzip**：**25.13 KB**（软上限 `< 60 KB`，含新增 3 个运维/复审/专题页面）。
- **无密钥泄露**：`build-artifact.test.ts` 校验 `dist/` 无敏感环境变量与旧 `site` 残留。
