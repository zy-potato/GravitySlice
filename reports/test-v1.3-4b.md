# V1.3-4b 测试报告（2026-12-03）

契约：[docs/data/v1.3-4-plaza-search-metrics.md](../docs/data/v1.3-4-plaza-search-metrics.md) §1.1 / §2 / §4.5 / §7.3 / §7.4 / §9.1｜档位：常规偏高（只改界面，动首页分块与游客边界）｜审查：[reviews/code-v1.3-4b.md](../reviews/code-v1.3-4b.md)、[reviews/design-v1.3-4b.md](../reviews/design-v1.3-4b.md)

## 总表

| 门禁 | 命令 | 结果 |
| --- | --- | --- |
| 类型 | `pnpm typecheck`（前端 + server） | 0 错 |
| 规范 | `pnpm lint` | 0 错 0 警 |
| 单测 | `pnpm test` | 65 组 **1,183 过** / 11 跳（新增 `search-explore` 7：联想匹配、旧草稿分区兼容） |
| 本机 E2E（全量，首页分块属全局底座） | `pnpm test:e2e:local` | **617 过** / 9 跳 / 0 败（11.6 分钟；新增 `plaza-category.spec.ts` 4 例） |
| 本机 E2E（审查修复后复跑受影响） | `plaza-category` / `emit-signal` / `me-hub`；设计修复后 `plaza-category` / `plaza` / `search` / `emit-signal` / `privacy` / `notifications` | **51 过** / 1 跳；**137 过** / 3 跳 |
| 真后端 E2E | `pnpm test:e2e:api` | **17/17** |
| 冒烟 | `pnpm test:e2e:smoke`（审查修复前后各一次） | **62/62** ×2 |
| 首包 | api 构建静态链 gzip（与 `bundle-budget` 同口径） | **149.2KB → 146.52KB**（余量 3.48KB ≥ 3KB 目标）；local 界面侧约 145.4KB |

## 过程中修复的失败
- 旧用例口径随契约更新：`plaza.spec.ts` 话题筛选改分区（`plaza-categories`，「约局返图」找空城市组合，按钮「看全部城市和分区」）；`search.spec.ts` 帖子栏切片胶囊改分区（`search-post-categories` / `data-category`，咖啡帖缺省归「城市探索」）。
- 新单测夹具 id 需为 UUIDv4（`isVisitorId` 口径）。

## 结论
四道门禁与分级 E2E 全绿；`code-reviewer` 0 High（中 1 项已当轮修复：置顶卡片懒块外包 `ChunkErrorBoundary variant="inline"`；低 6 项中 `postPath` 位置已修，其余记入 STATUS 遗留小项）。`design-reviewer` 初审 3 High（分区条 ≥768 截断、热榜强调色越界与对比度、专题胶囊 36px）一轮修复，复审通过；余中/低 4 项记入遗留小项。
