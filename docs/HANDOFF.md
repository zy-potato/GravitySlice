# HANDOFF.md — 会话交接（每次会话结束前由负责人更新，下次会话先读这里）

> 新会话只需读：本文件 + docs/STATUS.md 中当前小里程碑那一节。其他文档按需查，不要整份通读。

## 当前位置（2026-11-09 更新）
- 小里程碑：**M2-3 站点后端**（未开始）。用 `/run-milestone M2-3` 启动（站点后端是难点，建议负责人切 Opus）。
- M2-2 发起信号与「我的」 **已完成并提交**：code 可合并（顺手修 C-1/C-2/D-1/D-2）、design 需修改→复核可合并（返工 1 轮）；四道验收全绿（单测 257/257、E2E 177 过 1 跳过）。

## 已完成（M2-2）
- 用户决定（已并入 DATA §1.1/§1.2/§2.1/§7.3/§11.3、PRODUCT §5/§8、ARCHITECTURE §3、DECISIONS）：
  - 取消「一人一信号」：同时进行中每切片 1 条、共 `MAX_ACTIVE_SIGNALS = 3` 条；发新信号不结束旧信号，只手动或到期结束。
  - 发出位置可自选：缺省附近页原点，可改当前定位或内置地点（地图选点赛后）。
- 负责人决定：自己的信号不进附近查询，界面用 `listMySignals` 置顶「我发起的」；local 模式刷新后本人信号清空（不在本机存坐标）。
- 数据层：上限规则、`emitSignal`/`respond` 要求已确认 18 岁、`updateVisitorName`、`ensureVisitor` 代号过敏感词。
- 前端：三步发起抽屉（ComposeDrawer + EmitDrawer；短语与地标胶囊、选发出位置视图、固定高度、草稿保留、上限与敏感词内联提示）；附近页置顶卡片可结束；电脑右栏「我的当前信号」n/3；「我的」页改代号与「我发起的」列表。
- 测试：契约用例补齐多信号、18 岁、改代号；新增 tests/e2e/emit-signal.spec.ts；perf 负载改为先结束再发。

## 下一步（按顺序）
1. M2-3 站点后端：先实测平台可信 IP 头（§11.5，结论写 DECISIONS）；确认 DDL 支持 `app.settings` 主键与部分唯一索引；emit 事务（落过期→锁访客行→计数→插入，code M2-2 C-5）、忽略前端 `isDemo`、`updateVisitorName` 每天 5 次；同城查询索引与 `NEARBY_LIMIT`（code M1.5-2 D-1）；`rate_events` 索引；假数据库跑同一组契约测试。
2. M2-4：站点适配器、`DataError.code`、401 换新身份（§11.2 第 5 步）、发起抽屉 `fieldOfReason` 改按 code（M2-2 C-3）、code 审查 D-2 两种过渡状态。

## 约定提醒
- 性能报告只写当天日期的新文件（`GS_REPORT_DATE=<今天>`），不改旧报告。
- 5173 常被别的会话占用；E2E 用 5199，审查员与前端自起服务用 5174–5176。
- Playwright/Context7/chrome-devtools MCP 仍连不上，成员用项目内 @playwright/test 脚本截图，可行。
- 撞额度上限的子智能体用 SendMessage 续接即可，不必重开。

## 未决事项
- M4-1 遗留新增：M2-2 design N-1（抽屉内结束不弹轻提示）、code R-1（抽屉开着时到期信号仍拦切片）、R-2（草稿沿用旧发出位置）、置顶卡片不显示发出城市；M2-1 design R-1（手机轻提示加 `--shadow-float`）。
- iOS 真机键盘遮挡未验（webkit 压低视口近似通过），M4 冒烟时用真机看一次。
- 「没能连上」错误页只看了代码，站点模式（M2-4）再实测。
- PWA 在 M4-1；地图任意选点赛后；正式切片图标以后整套替换 `src/components/slice-icons.ts`。
