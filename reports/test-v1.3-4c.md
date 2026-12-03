# 测试报告 V1.3-4c（/admin/ 数据总览、加精、漏斗按分区、分享卡重绘、4b 遗留、DeepSeek 接通）

日期：2026-12-03｜执行：负责人（主会话）｜档位：高风险（本轮收尾香港整体发版）

## 总表

| 门禁 | 范围 | 结果 |
| --- | --- | --- |
| `pnpm typecheck` | 前端 + server | 0 错 |
| `pnpm lint` | 全仓 | 0 错 |
| `pnpm test` | 67 文件 | **1,201 过** / 11 跳（新增 `admin-overview` 10 例、`trending-badges` 3 例、`launch-v13` +4 例、`bundle-budget` +1 例） |
| `pnpm test:api` | 15 文件 | **80 过** / 1 跳（`admin.api` 新增帖子快照 `category` / `featuredAt` 断言） |
| `bundle-budget` | api 首包 / `/admin/` | api 首包 < 150KB；`/admin/` 独占（含懒块）≈31KB < 60KB；`/admin/` 首屏（含共享 React）< 100KB（非首页模块改懒加载后达标） |
| `pnpm test:e2e`（完整全量本机） | 626 用例 | 首跑 607 过 / 10 败 / 9 跳 → 见「失败项」；受影响 6 个 spec 复跑 **58/58 过** |
| `pnpm test:e2e:api` | 含 `admin.spec`（数据总览三区间 + 举报详情加精二次确认） | **17/17 过** |
| `pnpm test:e2e:smoke` | 冒烟 | 首跑 61 过 / 1 败，复跑 **62/62 过**（dev server 冷启动抖动） |
| `scripts/llm-smoke.sh local` | 本机 api 容器真 Key | `ok:true`，HTTP 200，`deepseek-flash`，274ms，JSON 可解析 |

## 失败项与处置

1. `perf-lists.spec.ts` 懒加载路由 `/search`（mobile + desktop）：搜索框改为 `role=combobox`（4b 遗留读屏语义）后定位器只认 searchbox / textbox → 断言补 `combobox`，非产品缺陷。
2. 其余 8 例（`creator` ×4、`demo-partner`、`guest-readonly`、`launch-v13`、`me-hub`，均 mobile）：失败堆栈一致为 Vite dev server 运行中重新预构建依赖（`504 Outdated Optimize Dep` + HMR WebSocket 断开）触发整页重载，被 console 错误守卫捕获；同批 spec 复跑全部通过，判定为环境抖动。

## 审查

- `design-reviewer`：4 High（触控尺寸、总量柱对比度、预览引言半行、字号字重越界）一轮关闭，复审通过；中 M-1/M-2/M-4/M-5/M-6/M-8/M-9 与若干低项当轮顺手修，余项记入 STATUS 遗留小项。
- `code-reviewer`（兼上线终审）：2 High（本机 compose 写死高德 Key、服务器缺 `COMPOSE_PROFILES=local-s3`）已修 / 纳入发版清单；`code-v1.3-4a` M-1 余项判定不阻塞上线。发版清单见 `docs/DEPLOY.md` §8。

## 结论

本机门禁全绿，双审通过，可进入香港整体发版（`a18de08` → 本轮提交）。
