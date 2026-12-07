# 测试报告 — V1.4-4 登录页全屏重设计（F3 · 方案 A 轨道刻度）

- **日期**：2026-12-07（Antigravity）
- **范围**：全屏 `/login` 路由替代登录抽屉（方案 A · 轨道刻度，手机 375×812 与电脑 1280×800 双布局、手机号 / 邮箱 / 引力号密码步进表单与回跳原页、本轮游客入口降为页底「先逛逛」）；顺手收口 `code-v1.4-3 L-2`（`/messages?tab=dm` 顶部再点「消息」Tab 刷新 `DmListPanel`）与 `reports/test-v1.3-6b.md`（公开配置仅邮箱时登录 Tab/入口闪帧）。

## 门禁总表

| 门禁 | 范围 | 结果 |
| --- | --- | --- |
| `pnpm typecheck` | 主站 + `server/` | **通过（0 错）** |
| `pnpm lint` | ESLint 全仓 | **通过（0 错 0 警）** |
| `pnpm test` | 73 组单测/契约/首包/平台守卫（含新增 `login-return.test.ts` 5 例、`public-config.v135.test.ts` 新增 `peekPublicConfig` 与并发去重用例、`bundle-budget.test.ts` 5/5） | **1,237 过 / 11 跳 / 0 败** |
| `pnpm test:e2e:local`（全量） | 移动 375 WebKit + 桌面 1280 Chromium 全量（含新增 `tests/e2e/v144-login.spec.ts` 10 例与 `guest-readonly` / `settings` / `account` / `visitor-identity` 等路由迁移） | **655 过 / 17 跳 / 0 败**（初跑 650 过 + 1 处 `settings.spec.ts` 旧属性修正与 3 例并发抖动复跑全过） |
| `pnpm test:e2e:local`（修复后回归） | `v144-login.spec.ts` + `guest-readonly.spec.ts` | **18 / 18 过** |
| `pnpm test:e2e:smoke` | `nav-shell` + `visitor-identity` + `account` | **62 / 62 过** |
| `pnpm test:e2e:api` | 本机 Docker 真后端（隔离短信环境变量 `SMS_MODE=off`） | **19 过 / 2 跳 / 0 败** |

## 审查结论

- **独立设计审查**（`reviews/design-v1.4-4.md`）：**可合并（0 高）**；4 中（M-1 18 岁复选框间距与悬挂缩进、M-2 行内链接 `focus-ring` 与响应式 `ring-offset`、M-3 收口手机孤立橙点与左栏底点、M-4 入口改 `fade-in`）与 L-1/L-2 均已当轮闭环并经最新截图确认。
- **独立代码与安全审查 + 香港发版终审**（`reviews/code-v1.4-4.md`）：初审 2 高（H-1 原地升级 `<Navigate>` 抢跑、H-2 `resume` 未消费清理与登出残留）+ 2 中（M-1 `index.api.ts` 误缓降级与超时、M-2 `/LOGIN` 大小写绕过）+ 2 低（L-1/L-2）全部当轮修复，**一轮复审通过 · 可合并可纯前端发版香港**。

## 结论

四道门禁（含真后端 `test:e2e:api`）全绿，双审通过，无未闭环阻塞项，可合并并执行香港纯前端发版。
