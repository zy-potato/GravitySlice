# V1.3-4a 测试报告（2026-12-03）

契约：[docs/data/v1.3-4-plaza-search-metrics.md](../docs/data/v1.3-4-plaza-search-metrics.md)｜档位：高风险（凭证 M-1/M-2、位置派生 `signals.city_id`、并发汇总锁）｜审查：[reviews/code-v1.3-4a.md](../reviews/code-v1.3-4a.md)

## 总表

| 门禁 | 命令 | 结果 |
| --- | --- | --- |
| 类型 | `pnpm typecheck`（前端 + server） | 0 错 |
| 规范 | `pnpm lint` | 0 错 0 警 |
| 单测 | `pnpm test` | 64 组 **1,176 过** / 11 跳（新增 `plaza-category.contract` 11、`search-trending.contract` 7） |
| API | `pnpm test:api`（真 PG + PostGIS + Redis） | 15 组 **80 过** / 1 跳（新增 `v13-4-plaza-metrics.api` 7，含 800ms 慢邮件 M-2 时序用例） |
| 本机 E2E（受影响） | `pnpm test:e2e:local` privacy / settings / notifications / dm / guest-readonly / search / plaza / plaza-controls / creator / plaza-privacy | **152 过** / 2 跳 / 0 败 |
| 真后端 E2E | `pnpm test:e2e:api`（重建 `api` 容器、已跑 `0011`） | **17/17** |
| 冒烟 | `pnpm test:e2e:smoke` | **62/62** |
| 首包 | `bundle-budget`（api 构建） | **149.2KB** / 150KB（余量 < 1KB，见遗留 M-6） |

## 过程中修复的失败
- 旧用例口径随契约更新：`DataApi` 89→90、`PostView` 新增 `category`、游客私信与三类设置改 `auth_required`、推荐打散改按分区、漏斗主键含 `category`。
- `api-smoke.spec.ts` 用例 2 以游客切换个性化开关 → 改为正式账号操作（M-3 预期变化）。
- HTTP 适配器错误字段白名单补 `category`（否则 `field` 丢失）。

## 结论
四道门禁与分级 E2E 全绿；`code-reviewer` 0 High，Medium 2 / 5 与 Medium 1 的 IP 限频前置已当轮修复并复跑全部门禁通过，其余中/低项记入 `docs/STATUS.md` 遗留小项。
