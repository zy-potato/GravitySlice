# V1.4-6b 测试与 V1.4 封版全量验收报告

- **日期**：2026-12-07
- **范围**：`reviews/code-v1.4-6a.md` M-1～M-4 与 L-1～L-2 收口 + `V1.4-6b` 全部 9 项前端体验（`B1` 发帖防抖自动存草稿、`B2` 评论楼中楼收起回复、`B3` 附近/消息/广场下拉刷新、`B4` 评论 `@` 键入自动筛选、`C1` 长按/菜单键帖子快捷菜单、`C3` 广场顶部「有 N 条新帖」胶囊、`C4` 自己个人主页「帖子/收藏」双 Tab 吸顶、`D1` 卡片非媒体区双击点赞零看图延迟、`D2` 发帖/编辑/详情 `@` 提及）+ `V1.4` 封版全量门禁。

## 门禁总表

| 门禁 | 范围 | 结果 | 说明 |
| --- | --- | --- | --- |
| `pnpm typecheck` | 前端 + `server/` | **0 错** | — |
| `pnpm lint` | 全仓 ESLint（含 React 19 严格钩子规则） | **0 错 0 警** | — |
| `pnpm test` | 76 文件（含新增 `v14-6b.test.ts` 6 例、`bundle-budget.test.ts` 5 例、`load.test.ts` 2 例） | **1,250 过 / 11 跳 / 0 败** | `api` 全口径首包经 `entrySheets.ts` 拆包后稳守 `< 150KB gzip` |
| `pnpm test:api` | 18 文件真容器（PG 16 + PostGIS + Redis + RustFS + C++20 网关/视频 Worker） | **103 过 / 1 跳 / 0 败** | 含 `v14-6a.api.test.ts` 新增 M-2 封禁/冷静期隐藏与 L-2 集合等价不耗次回归 |
| `pnpm test:e2e`（V1.4 封版全量） | 全量 local（WebKit 375 + Chromium 1280），含新增 `v14-6b.spec.ts` 12 例 | **667 过 / 17 跳 / 0 败** | 首轮 665 过 2 瞬态抖动（见下），低负载复跑均全绿 |
| `pnpm test:e2e:smoke` | `nav-shell` + `visitor-identity` + `account` | **62 过 / 0 败** | — |
| `pnpm test:e2e:api` | 真 Docker 8787 栈（`SMS_MODE=mock`），含 `api-smoke.spec.ts` 新增 C3 双账号新帖胶囊 2 例 | **25 过 / 0 跳 / 0 败** | — |

## 瞬态复跑与审查结论

1. **全量 E2E 2 项瞬态复跑闭环**：
   - `[mobile] plaza-marks.spec.ts:379`：5 worker 并发下在卡片 `state-in` 入场动画中段读取宽度为 `43px`；单独复跑 `plaza-marks` **28/28 全过**；
   - `[mobile] plaza-extreme.spec.ts:174`：登录后指针停留在底栏 toast 上致 Sonner 暂停自动消失并遮挡底部开关；补 `page.mouse.move(0, 0)` 后复跑 `plaza-extreme` **6/6 全过**。
2. **双审结论**：
   - `code-reviewer`（[reviews/code-v1.4-6b.md](../reviews/code-v1.4-6b.md)）：**0 高 / 5 中 / 2 低放行**，且 5 中 2 低已当轮全部修清；
   - `design-reviewer`（[reviews/design-v1.4-6b.md](../reviews/design-v1.4-6b.md)）：首轮 H-1（375px 发帖底栏溢出）与 H-2（`@` 面板 ARIA `role="option"`/`listbox` 结构）及 M-1～M-4 已全部闭环，**复审通过放行**。

## 结论

**V1.4-6b 及 V1.4 大版本全量门禁与双审全部通过，可本地封版提交**（未 `git push`，香港线上维持 `90a67ee` 未改动，发版前需用户确认）。
