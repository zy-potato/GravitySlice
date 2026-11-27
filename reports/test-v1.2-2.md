# 测试报告：V1.2-2 信号、回应与接头房间（2026-11-27）

- 契约基线：[docs/data/v1.2-2-signals.md](../docs/data/v1.2-2-signals.md)、`docs/DATA.md` §1–§6 / §14–§18
- Docker 运行时：5 容器全部 `Up (healthy)`（`postgres` `imresamu/postgis:16-3.5`、`redis:7-alpine`、`rustfs/rustfs:latest`、`axllent/mailpit:latest`、`gravityslice-api`），`GET http://127.0.0.1:8787/api/health` 返回 `{"ok":true,"db":"ok","redis":"ok","postgis":"3.5 USE_GEOS=1 USE_PROJ=1 USE_STATS=1"}`；开发库 `schema_migrations` 已应用 `0001_init.sql` 与 `0002_signals_meet.sql`。

## 门禁总表

| 门禁 | 范围 | 结果 | 说明 |
| --- | --- | --- | --- |
| `pnpm --filter @gravityslice/server build` | 服务端打包（`dist/index.mjs` 225.9KB） | 通过 | 零报错 |
| `pnpm typecheck && pnpm lint` | 前后端 TS 严格检查 + ESLint | 通过 | 0 错误 0 警告 |
| `pnpm test` | 全量单测与契约测试（68 文件） | **2274 过 / 28 跳** | 含 `signal.s2s3`（3）、`http.adapter`（10）、`identity` 含 H-3 回归、`platform-guard`（5）、`bundle-budget`（4） |
| `VITE_DATA_MODE=api` 首包预算 | Vite 生产构建首屏静态 JS 链 | **149.54KB** gzip | `153,128 bytes < 153,600 bytes`（150KB 红线），余量 ~472B；禁用标记 0 命中 |
| `pnpm test:api` | 真实 PG 16 + PostGIS 3.5 + Redis 7 + Mailpit（3 文件） | **23 过 / 0 败** | `signals.api.test.ts` 9 过（GiST `EXPLAIN` 命中、200m/100m 吸附与零坐标、部分唯一索引、Redis ZSet+Lua 防三角定位与 68 地点豁免、ACID `FOR UPDATE` 防超员、S1–S3、M-2/M-3 与 H-1/H-2 回归）+ `password.api` 5 过 + `account.api` 9 过 |
| 定向 `test:e2e:local` | 信号/回应/接头/搭子（返工前全跑）+ 账号/设置（返工后重跑） | 124 过 / 2 跳；返工后 22/22 过 | 覆盖 `emit-signal`、`respond`、`meet`、`buddy`、`account`、`settings` |
| `pnpm test:e2e:smoke` | 全端核心冒烟（返工后重跑） | **58 过 / 0 败** | Mobile WebKit + Desktop Chromium |
| `code-reviewer` 审查 | [reviews/code-v1.2-2.md](../reviews/code-v1.2-2.md) | **复审通过** | 初审 3 高 3 中 4 低；H-1/H-2/H-3 与 M-1/M-2/L-2/L-3 已修复并通过复审，M-3/L-1/L-4 记入遗留 |

## 结论
所有门禁与独立复审通过，满足 `V1.2-2` 交付标准。
