# HANDOFF.md — 会话交接（每次会话结束前由负责人更新，下次会话先读这里）

> 新会话只需读：本文件 + docs/STATUS.md 中当前小里程碑那一节。其他文档按需查，不要整份通读。

## 当前位置（2026-11-10 更新）
- 小里程碑：**M2-4 site 模式与双访客**（未开始）。用 `/run-milestone M2-4` 启动。
- M2-3 站点后端 **已完成并提交**：code 首轮需修改 → 第 3 轮复核可合并（返工 3 轮，第 3 轮经用户批准）；四道验收全绿（单测 411/411、E2E 179 过 1 跳过）。

## 已完成（M2-3）
- 用户决定：发信号上限用占位表 `app.signal_slots`（两个普通 `UNIQUE`，不靠事务与部分唯一索引）；可信 IP 头不实测，`TRUSTED_IP_HEADER = null`，部署时再定；「进入」被限流时退回本机演示模式（M2-4 做）。
- 站点后端 `sites/`：`functions/{routes,limits,geo,text,places}.mjs`（自包含，不 import `src/**`）、`index.ts` 薄壳、`migrations/001_init.sql`（5 张表）。契约与实现登记在 DATA §12（§12.6 是与原文不同之处和排障日志格式）。
- 频控：先写事件再复核，按 `rate_events.id` 撤销；`origin` 桶超限不撤销；清理按桶。Origin 只比主机名加端口。
- 测试：`tests/support/fake-site-db.ts`（假库，只实现 §12.2 白名单并执行约束）、`contract-suite.ts`（两种实现共用）、`site-impl.ts`（`createSiteHarness` / `createSiteImpl`，直接调 `application()`）；站点专属 55 条、一致性 25 条。
- `src/data` 导出 `NEARBY_LIMIT = 100`，内存实现已截断。

## 下一步（按顺序）
0. **规则变更（2026-11-10，见 CLAUDE.md）**：成员模型按任务难度分配，任务表加「难度」列；Qoder 仍可用，每个小里程碑收尾给用户一份「Qoder 验证清单」。M2-3 欠一份清单（数据库 `update/delete/in/gte/lte/lt` 与 `update().select()`、`UNIQUE` 生效、带 `Origin` 的同源 POST、可信 IP 头），用户已定（2026-11-10）：**M2-4 完成后一起验**，清单由负责人在 M2-4 收尾时给出，覆盖 M2-3 这四项加 M2-4 的站点模式；用户已在 Qoder 里授权部署站点函数和建表，更新与验证由用户操作。
1. M2-4：`src/data` 站点适配器 `createSiteApi`（fetch `/api`，响应形状见 DATA §12.6）、`VITE_DATA_MODE` 切换、`DataError.code`、401 换新身份（§11.2 第 5 步）、「进入」被限流（自家 429 或平台限流）退回本机演示模式、发起抽屉 `fieldOfReason` 改按 code（M2-2 C-3）、加载与错误状态；qa 用 `createSiteHarness` 起本地假后端做双访客站点模式 E2E。
2. M3 起各接口在 routes.mjs 里现为 501 占位，实现时沿用 `createStore` 集中数据库调用与白名单。

## 约定提醒
- 性能报告只写当天日期的新文件（`GS_REPORT_DATE=<今天>`），不改旧报告。
- **同一时间只能有一个 Playwright 在跑**：两个会话或成员同时跑 E2E 会互相清空 `test-results`，表现为 mobile 项目 ENOENT 失败。派活时说明谁跑、何时跑；E2E 用 5199。
- 审查员与前端自起服务用 5174–5176；5173 常被占用。
- Playwright/Context7/chrome-devtools MCP 仍连不上，成员用项目内 @playwright/test 脚本，可行。
- 撞额度上限或返工的子智能体用 SendMessage 续接即可，不必重开。
- 后端改表结构要同步通知 qa（假库 `SITE_SCHEMA` 与迁移脚本有一致性断言）。
- `*.qoder.site` 与 `.vitest/` 已加入 .gitignore，不入库。

## 未决事项
- 需在 Qoder 上验证（已写入 STATUS 的 M4-2，现可提前）：数据库 `update/delete/in/gte/lte/lt` 与 `update().select()`；`UNIQUE` 真实生效；浏览器同源 POST 通过 Origin 校验；可信 IP 头。
- 待用户决定：本机模式刷新后是否保留自己发的信号（只存 200m 网格值；改 M2-2 决定，建议 M4-1 做）。
- M4-1 遗留新增：M2-3 code 低项与 qa 记录的低项（清单在 STATUS 的 M4-1 行）；E2E 偶发 1 例失败未抓到用例名（再出现用 `--reporter=list`）。
- 沿用：iOS 真机键盘遮挡未验；「没能连上」错误页待站点模式实测；PWA 在 M4-1；地图任意选点赛后。
