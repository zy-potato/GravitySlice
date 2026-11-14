# HANDOFF.md — 会话交接（每次会话结束前由负责人更新，下次会话先读这里）

> 新会话只需读：本文件 + docs/STATUS.md 中当前小里程碑那一节。其他文档按需查，不要整份通读。

## 当前位置（2026-11-14 更新）
- **M3-5 已完成并提交**（搭子、站点举报与拉黑、举报与拉黑入口）。本地两种实现契约测试全绿，code 与 design 审查都可合并。**平台上还没验证**：用户要按 docs/QODER-VERIFY-M3-5.md 在 Qoder 更新站点并逐项验证。站点保持私有，未 push。
- M3-4 的 Qoder 验证 10 项全过（结论在 DECISIONS 2026-11-13）。
- 下一个小里程碑：M3-6 搜索任意地点，用 `/run-milestone M3-6` 启动。

## 已完成（M3-5）
- 契约 DATA §18（§18.9、§18.11 是实现与审查登记，§18.10 是举报与拉黑入口）；决策在 DECISIONS 2026-11-13 后五条与 2026-11-14 三条；PRODUCT §5 加了「搭子」一行。
- 后端：sites/migrations/003_buddies_blocks.sql（`blocks`、`reports`、`buddy_wishes`、`buddies` 四张表；`rooms` 加 `initiator_spoke`/`responder_spoke`）；routes.mjs、limits.mjs（举报、拉黑与联动、搭子三个路由、`report`/`block`/`buddy` 三桶频控、全部拉黑过滤、`dev=true` 时 health 的高德探测）；src/data（`wishBuddy`/`listBuddies`/`removeBuddy`，视图加 `met`/`myWish`/`isBuddy`/`initiatorIsBuddy`，`compareNearby`）；src/demo/partner.ts（演示伙伴在访客点了之后 1.5–2.5 秒也点）。站点已没有 501。
- 前端：房间页「下次还约」（`BuddyPrompt`）、附近搭子标识与新信号提示、「我的」搭子列表与碰面记录（`BuddySections`、`useBuddies`）、举报与拉黑抽屉（`SafetySheet` + `SafetyDrawer`，入口是附近信号行与房间头部的「更多」）、`focus-ring-inset`。
- 测试：单测 1131 过 7 跳过（跳过的是变异检查，`GS_MUTANTS=1` 时跑）；E2E 324 过 2 跳过（负责人亲自复跑）。报告 reports/test-2026-11-13.md 的 M3-5 一节。
- 审查：reviews/code-2026-11-13-m3-5.md 可合并（7 低，低-4 已修）；reviews/design-2026-11-14-m3-5.md 首轮需修改（4 中 5 低）→ 前端返工 1 轮（Fable）→ 复审可合并（以文件末尾「复审」一节为准）。

## 本轮没做的
- 取消拉黑与拉黑名单管理（数据层没有接口，赛后）。
- 搭子与拉黑在 local 模式下刷新即丢（内存实现不持久化，随 M4-1「刷新后保留」一起做）。
- 搭子发新信号的提示只在附近页、只针对当前切片；演示伙伴不会再发新信号，评委在 local 模式下一般看不到这条提示。
- design 复审新-1、新-2、低-5 等遗留，已并入 STATUS 的 M4-1 行。

## 下一步（按顺序）
1. 用户执行 docs/QODER-VERIFY-M3-5.md，把结果告诉负责人；结论写入 DECISIONS。重点看：第 7 项 DELETE 方法是否可用（不行就按 DATA §18.6 改成 POST `/api/buddies/:peerId/remove`，后端改路由与适配器各一处）、第 3 项 boolean 列、第 12 项高德是否可达（决定 M3-6 做法）、第 13 项 `dev` 改回 false。
2. M3-6 搜索任意地点（依赖第 12 项结果；负责人先定契约，含第三方收到搜索词的隐私说明与频控）。
3. M4-1 遗留清单见 STATUS 对应行。

## 约定提醒
- 性能报告只写当天日期的新文件（`GS_REPORT_DATE=<今天>`），不改旧报告。
- **同一时间只能有一个 Playwright 在跑**；E2E 占用 5199（local）、5198（站点前端）、5197（假后端）。负责人跑最终四道前先确认 qa 的 Playwright 已结束（`pgrep -f "playwright test"`）；本轮两个并跑时出现过 1 次不明失败并覆盖了 test-results。审查员与前端自起服务用 5175–5177，截图用 `chromium.launch()` 脚本，不用 `playwright test`。
- Playwright/Context7/chrome-devtools MCP 仍连不上。`npx impeccable` 被 devEngines 拦，用 `pnpm dlx impeccable detect`。
- 成员返工：续接用 SendMessage；升级模型要重开成员并附审查报告路径。成员交付后常会再发一条重复的空闲通知，核对内容相同即可忽略。成员因额度中断时，恢复后用 SendMessage 让它「先核对现状再从中断处接着做」。
- 后端改表结构要同步通知 qa（假库 `SITE_SCHEMA` 与迁移脚本有一致性断言）；站点 E2E 也走假库。测试 harness 缺省 dev=true，必须给 `application` 传假 `fetch`，不能真的请求高德。
- 前端改界面期间不让 qa 跑 E2E；qa 的单测可以与前端并行。qa 移除断言时要追问原因，不接受「间歇失败所以移除」。
- 派 qa 时写明「命令跑完就收结果，不要挂监视器」。
- 无事务的并发逻辑：让后端交付时附随机调度脚本并做变异检查；随机调度要跳宏任务，只让微任务不够。审查员另写后端没覆盖的交错。
- 界面范围要先核对入口是否存在：本轮契约写了「信号详情抽屉」，实际没有这个抽屉。
- E2E 里要让演示访客举手，必须经发起抽屉发信号；改 `DEMO_PARTNER_DELAYS` 或 `QUICK_POLL` 后要回看 demo-partner.spec.ts 与 buddy.spec.ts 的计时断言。
- 线上：无头浏览器被网关拦（`BOT_DETECTED`），冒烟只能由用户用真实浏览器做；函数日志在 Qoder 里查不到。

## 未决事项
- Qoder 上 M3-5 的全部平台行为待用户验证（见上）。
- 手机视口搭子全流程 E2E 在并跑时 1/40 次不明失败，单独 20/20 通过；再出现要保留 test-results。
- 用户把高德 Key 贴在了对话里，已建议在高德控制台设白名单或重新生成；仓库里没有这个 Key。
- 本机有与项目流程无关的常驻 vite 进程（5173、5174、5176 等），是否关闭由用户定。
- 平台未确认：`lt` 是否可用（只用于 `rate_events` 清理）。
- 沿用：iOS 真机键盘遮挡未验；PWA 在 M4-1；开发态 StrictMode 下回访自动进入的访客请求发两遍（生产不受影响）。
