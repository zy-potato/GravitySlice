# HANDOFF.md — 会话交接（每次会话结束前由负责人更新，下次会话先读这里）

> 新会话只需读：本文件 + docs/STATUS.md 中当前小里程碑那一节。其他文档按需查，不要整份通读。

## 当前位置（2026-11-12 更新）
- **M3-3 已完成并提交**（演示伙伴、人满规则、快查，local 模式；站点模式下只对本机演示信号生效）。站点保持私有。
- 下一个小里程碑：M3-4 站点补齐回应与接头，用 `/run-milestone M3-4` 启动。之后按编号：M3-5 搭子，再 M3-6 搜索任意地点（用户 2026-11-12 新增）。

## 已完成（M3-3）
- 契约 DATA §16：`SignalView.remaining` 与人满规则、`Visitor`/`VisitorPublic.isDemo`、`withDemoPartner`（src/demo/partner.ts）、界面快查约定；§16.5 是实现登记。
- 数据层：src/data/store.ts、site.ts；src/demo/partner.ts、registry.ts、phrases.ts。演示伙伴只走标准接口，站点模式下不发任何请求。
- 界面：src/app/dataMode.ts 三种运行时模式共用一个套了演示伙伴的本机实例；src/app/shell/quickPoll.ts（`QUICK_POLL`）、useJoinWatch.tsx、reveal.ts；src/app/nearby/demoSync.ts（同一原点不重建演示数据）；「人齐了」、轻提示入口、时刻高亮、「演示」标记。
- 测试：单测 606 过 36 跳过；E2E 300 过 2 跳过。真实定时器实测：想加入到被同意 4.4 秒，评委全流程约 7 秒，发出到有人想加入 7.9 秒。
- 审查：reviews/code-2026-11-12-m3-3.md（首轮可合并）、reviews/design-2026-11-12-m3-3.md（首轮需修改，返工后负责人抽查截图通过，没有再走完整复审）。前端返工 1 轮（升到 Fable）。

## 本轮没做的（按计划）
- 站点模式下访客发的真实信号没有演示伙伴回应（红线：演示数据不写进公共数据）；站点回应与房间路由仍未实现。M3-4 做。
- 本机模式刷新后信号、房间、消息丢失。M4-1 做持久化，届时演示伙伴未触发的动作要能恢复。

## 下一步（按顺序）
1. M3-4：sites/ 回应与房间路由、`remaining` 与人满规则的站点实现（无事务，accept 交错可能超员，需占位唯一约束）、站点返回 `myResponse`；其余 M3-2、M3-3 遗留见 STATUS 的 M3-4 行。收尾给用户 Qoder 验证清单。
2. M3-5 搭子（见 STATUS 对应行与 CHANGES 变更 6）。
3. M3-6：搜索任意地点。负责人先定契约。Key 类型已确认是「Web 服务」；Key 只填进 Qoder 站点密钥，不写进仓库与前端。M3-4 的 Qoder 验证清单里先探一次站点函数能否访问高德。
4. M4-1 遗留清单见 STATUS 对应行。

## 约定提醒
- 性能报告只写当天日期的新文件（`GS_REPORT_DATE=<今天>`），不改旧报告。
- **同一时间只能有一个 Playwright 在跑**；E2E 占用 5199（local）、5198（站点前端）、5197（假后端）。审查员与前端自起服务用 5174–5176，截图用 `chromium.launch()` 脚本，不用 `playwright test`。可复用 reports/design-review-2026-11-12-m3-3/ 的 review.mjs 与 focus-probe.mjs。
- Playwright/Context7/chrome-devtools MCP 仍连不上。`npx impeccable` 被 devEngines 拦，用 `pnpm dlx impeccable detect`。
- 成员返工：续接用 SendMessage；升级模型要重开成员并附审查报告路径。成员交付后常会再发一条重复的空闲通知，核对内容相同即可忽略。
- 卡片 DOM 结构重排要提前告诉 qa；后端改表结构要同步通知 qa（假库 `SITE_SCHEMA` 与迁移脚本有一致性断言）。
- 前端改界面期间不让 qa 跑 E2E；qa 的单测可以与前端并行（本轮这样做省了时间）。
- 派 qa 时写明「命令跑完就收结果，不要挂监视器」。
- E2E 里要让演示访客举手，必须经发起抽屉发信号；直接调内存 store 会绕过演示伙伴。改 `DEMO_PARTNER_DELAYS` 或 `QUICK_POLL` 后要回看 demo-partner.spec.ts 的计时断言。
- 线上：无头浏览器被网关拦（`BOT_DETECTED`），冒烟只能由用户用真实浏览器做；函数日志在 Qoder 里查不到。

## 未决事项
- 用户把高德 Key 贴在了对话里，已建议在高德控制台设白名单或重新生成；仓库里没有这个 Key。
- 本机有与项目流程无关的常驻 vite 进程（5173、5176 等），是否关闭由用户定。
- 平台未确认：`lt` 是否可用（只用于 `rate_events` 清理）；平台限流会不会被轮询与快查触到（M3-4 更新站点时验）。
- 沿用：iOS 真机键盘遮挡未验；PWA 在 M4-1；开发态 StrictMode 下回访自动进入的访客请求发两遍（生产不受影响）。
