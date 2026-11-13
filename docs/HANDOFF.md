# HANDOFF.md — 会话交接（每次会话结束前由负责人更新，下次会话先读这里）

> 新会话只需读：本文件 + docs/STATUS.md 中当前小里程碑那一节。其他文档按需查，不要整份通读。

## 当前位置（2026-11-13 更新）
- **M3-4 已完成并提交**（站点补齐回应与接头）。本地两种实现契约测试全绿、code 复审可合并。**平台上还没验证**：用户要按 docs/QODER-VERIFY-M3-4.md 在 Qoder 更新站点并逐项验证。站点保持私有，未 push。
- 下一个小里程碑：M3-5 搭子，用 `/run-milestone M3-5` 启动。之后 M3-6 搜索任意地点。

## 已完成（M3-4）
- 契约 DATA §17（§17.8 实现登记，含已登记不改的低项）；决策在 DECISIONS 2026-11-13 五条。
- 后端：sites/migrations/002_responses_rooms.sql（`responses`、`accept_slots`、`rooms`、`room_messages` 四张表；`signals` 加 `response_count`/`accepted_count` 缓存列；`responses` 与 `accept_slots` 带轮次令牌 `raise_id`）；sites/functions/routes.mjs、limits.mjs（回应、房间、消息路由；`respond`、`message` 两个频控桶）；src/data/store.ts、api.ts、index.ts、site.ts（`getMeetRoomSnapshot`、非双方 `not_found`、适配器接站点、消息正文只发往站点确认过的房间）。
- 前端：src/app/meet/MeetRoomPage.tsx 轮询改为单次 `getMeetRoomSnapshot`，无可见改动，没派 design 审查。
- 测试：单测 1049 过 12 跳过；E2E 304 过 2 跳过（负责人亲自复跑）。新增 tests/unit/site.responses.test.ts（交错用例）、joinwatch.test.ts、tests/e2e/site/site-meet.spec.ts；报告 reports/test-2026-11-13.md。
- 审查：reviews/code-2026-11-13-m3-4.md，首轮需修改（中-1 三方交错下超员）→ 后端返工 1 轮（Fable）→ 复审可合并（Fable）。

## 本轮没做的
- 站点 `report`/`block` 仍是 501；契约套件 6 条拉黑、举报用例对站点标「站点 M3-5」跳过；「拉黑已同意的人释放占位」也在 M3-5。
- 高德连通探测没做（没有探测接口）。M3-5 给 `dev=true` 的 `/api/health` 加一项，再写进验证清单。
- 演示伙伴仍不回应站点真实信号（红线）。

## 下一步（按顺序）
1. 用户执行 docs/QODER-VERIFY-M3-4.md，把结果告诉负责人；结论写入 DECISIONS，有问题在 M3-5 开头先修。重点看：迁移 002 的 `ALTER TABLE … ADD COLUMN` 是否支持、第 5 项占位约束、第 9 项是否 429。
2. M3-5 搭子（STATUS 对应行已并入 M3-4 遗留；负责人先更新 PRODUCT/DATA，加表要先问用户）。
3. M3-6 搜索任意地点（依赖高德连通探测结果）。
4. M4-1 遗留清单见 STATUS 对应行。

## 约定提醒
- 性能报告只写当天日期的新文件（`GS_REPORT_DATE=<今天>`），不改旧报告。
- **同一时间只能有一个 Playwright 在跑**；E2E 占用 5199（local）、5198（站点前端）、5197（假后端）。审查员与前端自起服务用 5174–5176，截图用 `chromium.launch()` 脚本，不用 `playwright test`。
- Playwright/Context7/chrome-devtools MCP 仍连不上。`npx impeccable` 被 devEngines 拦，用 `pnpm dlx impeccable detect`。
- 成员返工：续接用 SendMessage；升级模型要重开成员并附审查报告路径。成员交付后常会再发一条重复的空闲通知，核对内容相同即可忽略。成员因网络或额度中断时，用 SendMessage 让它从中断处接着做。
- 后端改表结构要同步通知 qa（假库 `SITE_SCHEMA` 与迁移脚本有一致性断言）；站点 E2E 也走假库。后端改 routes.mjs 期间 qa 的站点用例结果不算数。
- 前端改界面期间不让 qa 跑 E2E；qa 的单测可以与前端并行。
- 派 qa 时写明「命令跑完就收结果，不要挂监视器」。
- 无事务的并发逻辑：让后端交付时附随机调度脚本并做变异检查（去掉关键条件脚本应失败）；本轮定向交错用例没抓到三方交错，是审查员的脚本抓到的。
- E2E 里要让演示访客举手，必须经发起抽屉发信号；改 `DEMO_PARTNER_DELAYS` 或 `QUICK_POLL` 后要回看 demo-partner.spec.ts 的计时断言。
- 线上：无头浏览器被网关拦（`BOT_DETECTED`），冒烟只能由用户用真实浏览器做；函数日志在 Qoder 里查不到。

## 未决事项
- Qoder 上 M3-4 的全部平台行为待用户验证（见上）。
- 用户把高德 Key 贴在了对话里，已建议在高德控制台设白名单或重新生成；仓库里没有这个 Key。
- 本机有与项目流程无关的常驻 vite 进程（5173、5176 等），是否关闭由用户定。
- 本机代理不稳定：2026-11-13 会话里成员多次 ECONNRESET。
- 平台未确认：`lt` 是否可用（只用于 `rate_events` 清理）。
- 沿用：iOS 真机键盘遮挡未验；PWA 在 M4-1；开发态 StrictMode 下回访自动进入的访客请求发两遍（生产不受影响）。
