# 测试报告 — V1.4-3 媒体查看器与回到顶部

- **日期**：2026-12-07
- **档位**：常规偏高（改动全局外壳 `AppShell.tsx`，执行全量单测 + 首包守卫 + 本机全量 `test:e2e:local` + 冒烟 `test:e2e:smoke` + 复审回归）
- **结论**：**全部通过（0 失败）**；独立 `design-reviewer`（[design-v1.4-3.md](../reviews/design-v1.4-3.md)）0 高可合并、独立 `code-reviewer`（[code-v1.4-3.md](../reviews/code-v1.4-3.md)）1 高（H-1）一轮修复复审可合并。

## 门禁汇总

| 检查项 | 命令 | 结果 | 备注 |
| --- | --- | --- | --- |
| 类型检查 | `pnpm typecheck` | 通过（0 错） | 前端 + `server/` |
| 静态检查 | `pnpm lint` | 通过（0 错 0 警） | — |
| 全量单测 + 首包预算 | `pnpm test` | 72/72 组，1,231 过 11 跳 | 含新增 `media-viewer-pref.test.ts`（3 例）与 `bundle-budget.test.ts` 5/5（`MediaViewer` 懒加载零首包增量） |
| 新增 V1.4-3 E2E | `pnpm test:e2e:local tests/e2e/v143-media-top.spec.ts` | 8/8 过（mobile + desktop） | 卡片/详情图集、双击缩放、下滑/Esc/返回键/路由跳转不回弹（H-1）、视频原生控件+静音记忆、VirtualPostFeed 悬浮回顶与再点当前 Tab 回顶/刷新、V1.4-2 遗留回归 |
| 本机全量 E2E | `pnpm test:e2e:local` | 645 过 17 跳 0 败 | 首跑 642/645，修 `PostComposer` 子视图焦点竞态后复跑受影响 3 组（`plaza-video`/`plaza`/`plaza-marks`）132/132 全过 |
| 核心冒烟 E2E | `pnpm test:e2e:smoke` | 62/62 过 | 复审修复后终跑确认 |

## 实机视觉截图核验

- 截图目录：`test-results/run-34450/`（375×812 WebKit + 1280×800 Chromium，共 8 张）：广场卡片右下角预览圆钮、图片全屏查看器、视频全屏查看器、广场悬浮回顶钮（375px 与右下角「+ 发起」浮钮保持 12px 净间距零重叠）。
