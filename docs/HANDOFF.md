# HANDOFF.md — 会话交接（每次会话结束前由负责人更新，下次会话先读这里）

> 新会话只需读：本文件 + docs/STATUS.md 中当前小里程碑那一节。其他文档按需查，不要整份通读。

## 当前位置（2026-11-12 更新）
- **M3-1 已完成并提交**（回应流转，只做 local 模式）。M2 整体完成，Qoder 平台验证三轮后全部通过，站点保持私有，`dev: false` 已提交。
- 下一个小里程碑：M3-2 接头房间与「消息」，用 `/run-milestone M3-2` 启动。

## 已完成（M3-1）
- 契约 DATA §14：`SignalView.myResponse`（只反映查看者本人）、`listResponses` 升序并过滤拉黑、回应相关错误填 `code`（`forbidden`/`conflict`/`not_found`）、`prune` 访客连带清理回应、房间、消息、举报。
- 数据层：src/data/store.ts、src/data/site.ts（站点真实信号 `myResponse` 补 null；`ensureDemoViewer` 让站点访客能回应本机演示信号）。
- 界面：附近列表每行有回应区（想加入 / 等对方同意 / 对方已同意 / 这次没约上 + 再举手）；发起方卡片里有「想加入的人」列表，可同意、婉拒；底栏与右栏摘要「n 人等你回复」「已同意 n 人」。新增 `InlineButton`、`ResponderList`、`SignalResponders`、`useResponses`。
- `useMySignals` 新增外壳层 15 秒轮询（页面隐藏时跳过）；原先没有轮询。
- 测试：单测 523 过 24 跳过（跳过的是回应契约用例在站点实现上的部分，M3-4 放开）；E2E 251 过 1 跳过；新增 tests/e2e/respond.spec.ts、tests/e2e/site/site-respond.spec.ts；假数据库已去掉 `in`。
- 审查：reviews/code-2026-11-12-m3-1.md（可合并；审查员当次不能写文件，由负责人按交接原文转存）、reviews/design-2026-11-12-m3-1.md（首轮需修改，复核可合并）。

## 本轮没做的（按计划）
- 没有接头房间入口：`accept` 返回的 `MeetRoom` 界面不用，同意后双方只显示「已同意」。M3-2 接上。
- 没有演示伙伴：手动预览时自己发的信号没人回应，回应演示信号会一直停在「等对方同意」。M3-3 做。
- 站点回应路由仍是 501：站点模式回应真实信号只提示「这条信号暂时还不能回应」。M3-4 做。

## 下一步（按顺序）
1. 开工前问用户「待用户决定」里的两项（见下）。
2. M3-2：房间页 `/meet/[id]`、快捷短语与短消息、结束后只读、「消息」页。先定 DATA 契约（`getMeetRoom` 按 signalId 取、发起人多间房时只返回最新一间，「消息」页需要「列出我参与的房间」接口，现在没有）。同意后的入口在回应方行与发起方「想加入的人」行上。
3. M3-3、M3-4、M4-1 承接的 M3-1 遗留已写进 STATUS 对应行。

## 约定提醒
- 性能报告只写当天日期的新文件（`GS_REPORT_DATE=<今天>`），不改旧报告。
- **同一时间只能有一个 Playwright 在跑**；E2E 占用 5199（local）、5198（站点前端）、5197（假后端）。审查员与前端自起服务用 5174–5176（常被别的进程占用，换一个即可），截图用 `chromium.launch()` 脚本，不用 `playwright test`。
- Playwright/Context7/chrome-devtools MCP 仍连不上，成员用项目内 @playwright/test 脚本。`npx impeccable` 被 devEngines 拦，用 `pnpm dlx impeccable detect`。
- 成员返工：续接用 SendMessage；升级模型要重开成员并附审查报告路径。
- 卡片 DOM 结构重排要提前告诉 qa（tests/e2e/helpers.ts 的 `rowTexts` 依赖卡片结构）。
- 后端改表结构要同步通知 qa（假库 `SITE_SCHEMA` 与迁移脚本有一致性断言）。
- 线上：无头浏览器被网关拦（`BOT_DETECTED`），冒烟只能由用户用真实浏览器做；函数日志在 Qoder 里查不到，需要时再加 dev 诊断响应体（用户 2026-11-12 说先不加）。

## 未决事项
- 待用户决定：同意加入后「还缺 n 人」是否减 1、人满后是否还接受举手（负责人建议见 STATUS「待用户决定」）。
- 待用户决定：本机模式刷新后是否保留自己发的信号与回应状态（建议 M4-1 做）。
- 平台未确认：`lt` 是否可用（只用于 `rate_events` 清理）；平台限流会不会被 15 秒轮询触到（M3-4 更新站点时验）。
- M4-1 遗留清单在 STATUS 的 M4-1 行（本轮新增 code L1~L6、M2，design 低-1~低-9 与三条已接受的遗留）。
- 沿用：iOS 真机键盘遮挡未验；PWA 在 M4-1；地图任意选点赛后；开发态 StrictMode 下回访自动进入的访客请求发两遍（生产不受影响）。
