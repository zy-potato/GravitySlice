# HANDOFF.md — 会话交接（每次会话结束前由负责人更新，下次会话先读这里）

> 新会话只需读：本文件 + docs/STATUS.md 中当前小里程碑那一节。其他文档按需查，不要整份通读。

## 当前位置（2026-11-13 更新）
- **M3-4 进行中**（站点补齐回应与接头）。开发与首轮审查已完成，后端返工 1 轮已交付；**停在：qa 返工后补测 + code 复审，两者都还没回结果**。站点保持私有，未 push。
- 用 `/continue` 接着做；做完后下一个是 M3-5 搭子，再 M3-6 搜索任意地点。

## 已完成（M3-4，截至本次提交）
- 契约 DATA §17（§17.8 是实现登记）；任务表在 STATUS 顶部；决策在 DECISIONS 2026-11-13 四条。
- 后端：sites/migrations/002_responses_rooms.sql（4 张新表 + `signals` 两个缓存列；`responses`、`accept_slots` 带 `raise_id`）；sites/functions/routes.mjs、limits.mjs（回应、房间、消息路由与 `respond`、`message` 两个频控桶）；src/data/store.ts、api.ts、index.ts、site.ts（`getMeetRoomSnapshot`、非双方 `not_found`、适配器接站点、消息正文只发往已确认的房间）。
- 前端：src/app/meet/MeetRoomPage.tsx 轮询改为单次 `getMeetRoomSnapshot`，无可见改动（本轮不派 design 审查）。
- 测试首轮（返工前的代码）：单测 843 过 12 跳过，E2E 304 过 2 跳过；新增 tests/unit/site.responses.test.ts、joinwatch.test.ts、tests/e2e/site/site-meet.spec.ts；报告 reports/test-2026-11-13.md。
- 审查首轮 reviews/code-2026-11-13-m3-4.md：需修改（中-1 特定三方交错下超员）。后端返工（Fable）改用轮次令牌 `raise_id`，并修低-3、低-5。

## 未完成与卡点
1. qa（成员名 qa-m3-4）：假库 `SITE_SCHEMA` 给 `responses`、`accept_slots` 加 `raise_id: 'uuid'`；补三条站点专属交错用例（DATA §17.4「站点专属交错用例」）；重跑四道并更新报告。补列前仓库里 `pnpm test` 有 207 个站点用例失败（后端称全部因假库缺列，负责人未复核）。
2. code 复审（成员名 code-review-m3-4-r1，Fable）：只看中-1 是否关闭与返工 diff，在首轮报告末尾追加「复审」一节。
3. 负责人收尾：亲自跑四道；STATUS 任务表与 M3-4 行改状态（通过则 M3 完成）；给用户 Qoder 验证清单；提交。
- 返工已用 1 轮；复审再不过是第 2 轮，第 2 轮还不过要停下来向用户说明。

## Qoder 验证清单要包含的项（收尾时写给用户）
- 执行迁移 002（含 `ALTER TABLE app.signals ADD COLUMN`，平台是否支持未实测）。
- 两个访客：发信号 → 想加入 → 同意 → 双方进房间 → 互发消息；`need=1` 时第二个人被同意应提示人已齐。
- 挂着附近页与房间页 3–5 分钟，看平台是否返回 429。
- 探一次站点函数能否访问 restapi.amap.com（为 M3-6）。
- `lt` 仍未单独确认。

## 约定提醒
- 性能报告只写当天日期的新文件（`GS_REPORT_DATE=<今天>`），不改旧报告。
- **同一时间只能有一个 Playwright 在跑**；E2E 占用 5199（local）、5198（站点前端）、5197（假后端）。审查员与前端自起服务用 5174–5176，截图用 `chromium.launch()` 脚本，不用 `playwright test`。
- Playwright/Context7/chrome-devtools MCP 仍连不上。`npx impeccable` 被 devEngines 拦，用 `pnpm dlx impeccable detect`。
- 成员返工：续接用 SendMessage；升级模型要重开成员并附审查报告路径。成员交付后常会再发一条重复的空闲通知，核对内容相同即可忽略。成员因网络或额度中断时，用 SendMessage 让它从中断处接着做。
- 后端改表结构要同步通知 qa（假库 `SITE_SCHEMA` 与迁移脚本有一致性断言）；站点 E2E 也走假库。
- 前端改界面期间不让 qa 跑 E2E；后端改 routes.mjs 期间 qa 的站点用例结果不算数。
- 派 qa 时写明「命令跑完就收结果，不要挂监视器」。
- E2E 里要让演示访客举手，必须经发起抽屉发信号；改 `DEMO_PARTNER_DELAYS` 或 `QUICK_POLL` 后要回看 demo-partner.spec.ts 的计时断言。
- 线上：无头浏览器被网关拦（`BOT_DETECTED`），冒烟只能由用户用真实浏览器做；函数日志在 Qoder 里查不到。

## 未决事项
- 站点举报与拉黑仍是 501，随 M3-5 做（届时加表，并做「拉黑已同意的人释放占位」）；契约套件里 6 条相关用例对站点标了「站点 M3-5」跳过。
- 用户把高德 Key 贴在了对话里，已建议在高德控制台设白名单或重新生成；仓库里没有这个 Key。
- 本机有与项目流程无关的常驻 vite 进程（5173、5176 等），是否关闭由用户定。
- 本机代理不稳定：本次会话成员多次 ECONNRESET。
- 沿用：iOS 真机键盘遮挡未验；PWA 在 M4-1；开发态 StrictMode 下回访自动进入的访客请求发两遍（生产不受影响）。
