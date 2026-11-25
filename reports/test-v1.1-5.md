# 测试报告 V1.1-5 搜索（2026-11-25）

## 总表

| 项目 | 范围 | 结果 |
| --- | --- | --- |
| typecheck / lint | 全量 | 通过 |
| 单测 `pnpm test` | 62 文件 | 2143 通过 / 28 跳过 |
| 新增 `search.contract.test.ts` | §37.2 九条 + 常量 + searchText + 生命周期 + site 降级 | 33 通过 |
| `dmFilter.test.ts` L-1 回归 | 小红书 100000粉丝 不拦；微信 2026-11-25 123456 拦 等 | 3 组通过 |
| `identity.test.ts` / `site-impl.ts` | 方法数 77→78，补 `searchPosts` 空结果 | 通过 |
| E2E `search.spec.ts`（mobile + desktop） | 6 条 x 2 = 12 | 11 通过 / 1 失败（产品缺陷，见下） |
| 受影响 spec | plaza、plaza-controls、plaza-entry、privacy、notifications、dm、respond、emit-signal | 167 通过 / 3 跳过 |
| 冒烟 `test:e2e:smoke` | nav-shell、visitor-identity、account | 58 通过 |

E2E 覆盖：广场入口→搜帖子→切帖子栏/切片/排序；用户栏命中进主页；历史记入/重搜/单删/清空/换账号不可见/只存 {q,at}；附近页筛选（只过滤当前列表、空态与清除、不落盘不进历史）；极端数据；H-1 回归（详情拉黑作者→返回 /search 显示 search-stale、列表无该作者，点「搜索」后仍无；用户栏也无）。全部断言零 console error。未跑 site/（本轮未改站点行为）。

## 失败项

**D-1 搜索页空态标题在 375 宽被 20 个连续 emoji（无空格最长搜索词）撑出横向滚动 51px**（仅 mobile，desktop 不溢出）
- 复现：375x812，进入 `/search`，输入 20 个 😀，点搜索，综合栏出现「没有找到「😀x20」相关的内容」，页面出现横向滚动。
- 期望：长词在标题内换行或截断，无横向滚动。实际：`search-all` 空态的 EmptyState 标题带 `break-keep`，无换行机会。
- 截图：`test-results/run-62553/search-V1-1-5-搜索-5-极端数据：…-mobile/test-failed-1.png`（临时目录，非提交物）。
- 建议：frontend 给该标题（及帖子/用户栏同类空态）加 `overflow-wrap: anywhere`，去掉 `break-keep` 对词的约束。属极端数据，建议按「中」记遗留或顺手修。

## 结论

**有条件可以交付**：契约、H-1 回归、受影响与冒烟全部通过；仅 D-1（极端输入的手机端排版溢出，非阻塞）未过，E2E 第 5 条 mobile 保留为红灯，待 frontend 修后复跑该条即可转绿。
