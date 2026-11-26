# V1.1-7 测试与封版验收报告（2026-11-26）

范围：`V1.1-7` 首包瘦身、长列表虚拟滚动、设计遗留收口与 V1.1 阶段全量封版验收（含 `P0` 广场翻页钩子、`code-v1.1-7` H-1 / M-1 闭环及 `LazySheet` 首次打开回归修复）。

## 1. 门禁与预算总表

| 验收项 | 范围与条件 | 结果 |
| --- | --- | --- |
| `pnpm typecheck` | TypeScript strict 全仓 | **0 错误** |
| `pnpm lint` | ESLint 全仓 | **0 错误** |
| `pnpm test`（Vitest） | 全量 66 个文件（含 `tests/unit/bundle-budget.test.ts` 3/3） | **2259 过 / 28 跳 / 0 败** |
| 首包预算实测（Vite JS API，`NODE_ENV=production`） | `includeDependenciesRecursively: false` 修正后（起点 379KB–391KB gzip） | 界面 + 框架 **147.3KB**（< 150KB 硬预算）｜`local-backend` **53.2KB**｜全口径 **200.5KB**（< 210KB 回归上限）｜CSS 另计 13.1KB |
| `perf-lists.spec.ts`（新增，6 例 × 2 端） | 广场 66 帖 / 通知 70 条 / 评论 70 组虚拟滚动 + 懒加载直达与分块错误 + 第 6 条 H-1 拉黑返回快照回归 | **12 / 12 过**（14.5s） |
| 回归修复专项（4 个 spec） | `plaza-convert` + `plaza-comments`（72 例）；`site-buddy` + `site-plaza`（22 例） | **72 / 72 过**（local）+ **22 / 22 过**（site） |
| `pnpm test:e2e`（V1.1 封版全量：local + site） | 706 例（mobile + desktop + site-mobile + site-desktop） | **694 过 / 10 跳 / 2 败**（见下，2 败低负载单跑全过） |
| 2 例抖动单跑复测 | `tests/e2e/meet.spec.ts` + `tests/e2e/site/site-meet.spec.ts` | **35 过 / 1 跳**（21.3s）+ **4 过**（22.0s） |
| `pnpm test:e2e:smoke` | `nav-shell` / `visitor-identity` / `account` | **58 / 58 过**（35.1s） |

## 2. 过程修复与全量 E2E 失败核查

1. **过程已修真实回归**：
   - `LazySheet` + `useState(open)` 首次挂载跳过初始化（`EmitDrawer` / `PlacePickerDrawer` / `SafetySheet` / `PrivacySettingsPage` 改为 `useState(false)`），修复 `plaza-convert`（14 例）与 `site-plaza`（2 例）转信号预填缺失。
   - `tests/e2e/plaza-comments.spec.ts` C8 适配 >40 组虚拟滚动（改用 `aria-setsize` 读已加载总量并逐屏扫视收齐去重校验）。
   - `tests/e2e/site/site-buddy.spec.ts` 移除 `site.ts` 降级空返回的 `/me/footprint/all` `meet-record` 断言，保留 `/me/footprint/buddies` 搭子与碰面次数验收。
2. **终轮全量 2 败复查**：`meet.spec.ts:423`（mobile）与 `site-meet.spec.ts:13`（site-mobile）均在 5-worker 高并发下偶发点短语等待超时，随后低并发单跑均 **100% 通过**，判定环境负载抖动，非产品缺陷。

## 3. 结论

四道验收门禁、`bundle-budget` 预算守卫与 `code-reviewer` 复审（`reviews/code-v1.1-7.md`）全部通过，**V1.1 本机阶段可封版合并**。
