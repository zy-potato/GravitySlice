# HANDOFF.md — 会话交接（每次会话结束前由负责人更新，下次会话先读这里）

> 新会话只需读：本文件 + docs/STATUS.md 中当前小里程碑那一节。其他文档按需查，不要整份通读。

## 当前位置（2026-11-12 更新）
- **M2-4 已完成并提交，M2 整体完成**。下一个小里程碑：M3-1（见 STATUS「后续小里程碑切分」），用 `/run-milestone M3-1` 启动。
- Qoder 首轮验证（2026-11-12）已据结果修正并提交：`baseUrl` 改 `/functions/v1/app/api`、`EXTRA_ALLOWED_HOSTS` 填公网域名；第 1、7 项通过。**待用户重新部署后复验第 2、3、4、5、6、8 项**（docs/QODER-VERIFY-M2.md），开工前先问结果。

## 已完成（M2-4）
- 契约 DATA §13：`DataError.code/field`、`createSiteApi`（src/data/site.ts）、`configureData`/`localData`、前端装配 `src/app/dataMode.ts`（运行时模式 `local`/`site`/`fallback`）。
- 「进入」退回本机演示：`rate_limited`、`network`、`internal`、`forbidden`、换全新身份后仍 `unauthorized`；合成一条轻提示 + 常驻说明 `LocalOnlyNote`；只记内存，刷新重试站点。
- 401 恢复集中在 dataMode（身份代次 `retireIdentity`）+ AppRoot；发起抽屉按 `error.field` 定位。
- 测试：本地假后端 `tests/support/fake-site-server.mjs`（127.0.0.1:5197），Playwright 新增 `site-mobile`/`site-desktop` 项目（站点前端 5198），`tests/e2e/site/`；单测 504，E2E 231 过 1 跳过。
- 本地看站点模式：先 `node tests/support/fake-site-server.mjs`，再 `VITE_DATA_MODE=site GS_API_PROXY=http://127.0.0.1:5197 pnpm dev --port 5174`（启动方式以 playwright.config.ts 的 webServer 为准）。

## Qoder 第二轮验证（2026-11-12）
- 平台不支持 `.in()`，已改为逐个 `eq`（routes.mjs `eachById`），已提交。待用户重新发布后补验第 3、4 项，再把 `dev` 改回 `false`、站点恢复私有。
- 线上排障日志（`gs-db`/`gs-internal`）在 Qoder 里查不到；需要时改为在 `dev: true` 下把错误码放进响应体（未做，先问用户）。
- 无头浏览器被网关拦（`BOT_DETECTED`），M4 冒烟只能由用户用真实浏览器做。
- qa 待办（M3-1 顺手）：假数据库去掉 `in`，调用即抛错；`lt` 是否可用未确认（只用于 `rate_events` 清理，失败会 500）。

## 下一步（按顺序）
1. 收用户的 Qoder 复验结果：若进入仍退回本机演示且是 401，说明网关去掉了 `X-GS-*` 头，要改身份传递方式（先问用户）；数据库操作不支持时改 `routes.mjs` 的对应写法（backend，改完跑契约测试）。
2. M3-1：M3 接口在 routes.mjs 里是 501 占位；`src/data/site.ts` 的 M3 方法是占位映射（DATA §13.6 末条：列表 `{ items }`、拉黑体 `{ targetVisitorId }`、演示信号的回应与房间按 id 路回本机），定 M3 契约时一并确认。

## 约定提醒
- 性能报告只写当天日期的新文件（`GS_REPORT_DATE=<今天>`），不改旧报告。
- **同一时间只能有一个 Playwright 在跑**；E2E 占用 5199（local）、5198（站点前端）、5197（假后端）。审查员与前端自起服务用 5174–5176，截图用 `chromium.launch()` 脚本，不用 `playwright test`。
- Playwright/Context7/chrome-devtools MCP 仍连不上，成员用项目内 @playwright/test 脚本。
- 成员返工：续接用 SendMessage；升级模型要重开成员并附审查报告路径。
- 后端改表结构要同步通知 qa（假库 `SITE_SCHEMA` 与迁移脚本有一致性断言）。
- 401 的 E2E 用例靠下一次轮询触发，单条约 16 秒，属正常。

## 未决事项
- 待用户：Qoder 验证清单 8 项的结果（docs/QODER-VERIFY-M2.md）。
- 待用户决定：本机模式刷新后是否保留自己发的信号（建议 M4-1 做）。
- M4-1 遗留新增（清单在 STATUS 的 M4-1 行）：M2-4 code C-3~C-5、D-2、D-3、R-1；design B-2、B-3、C-1、A-2、A-3、A-4；离线时附近页每 15 秒一次错误轻提示。
- 沿用：iOS 真机键盘遮挡未验；PWA 在 M4-1；地图任意选点赛后；开发态 StrictMode 下回访自动进入的访客请求发两遍（生产不受影响）。
