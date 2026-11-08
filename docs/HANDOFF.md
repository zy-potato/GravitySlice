# HANDOFF.md — 会话交接（每次会话结束前由负责人更新，下次会话先读这里）

> 新会话只需读：本文件 + docs/STATUS.md 中当前小里程碑那一节。其他文档按需查，不要整份通读。

## 当前位置（2026-11-08 更新）
- 小里程碑：**M1.5-2 同城与自选位置**（未开始）。用 `/run-milestone M1.5-2` 启动。
- M1.5-1 导航、桌面布局与图标 **已完成并提交**：design 复核「可合并」，四道验收全绿（单测 119/119、E2E 88/88）。

## 已完成（M1.5-1）
- 路由 `/` 附近、`/plaza` 广场（占位）、`/messages` 消息（占位）、`/me` 我的（占位）；未知路径立即回 `/`；首屏无导航。
- 外壳 src/app/shell/（AppRoot 持有原点/半径/选位置抽屉，ShellContext 共享；AppShell 三种宽度；RightRail 右栏）；`src/app/plaza` 已改名 `src/app/nearby`。
- 「发起」M2-2 前打开说明抽屉（ComposeInfoDrawer）；M2-2 要把它替换为真正的发起抽屉。
- 抽屉实底并与中栏对齐（src/components/sheet.ts，改外壳列宽须同步）；焦点进抽屉、关闭还焦点（useReturnFocus）。
- 图标：public/favicon.svg（随深浅色）、public/apple-touch-icon.png（四角不透明），BrandMark/BrandLockup 组件。
- `--site-badge-reserve` 令牌（默认 0）：发布后若 Qoder AI 标识压住底部导航，只改这一个值——M4 写进部署手册。

## 下一步（按顺序）
1. M1.5-2：先由负责人更新 DATA.md（半径「同城」50km、新档位 2-5km/5-10km/10km+、src/lib/places/ 约 8 城地点表、最近使用存储键、同城演示数据），再派 backend → frontend（位置抽屉四块；右栏位置卡与附近页共用 ShellContext）→ qa → code-reviewer + design-reviewer。见 CHANGES-2026-11-08.md 变更 1、2。
2. 然后 M2-1（契约与访客身份，含 N-1/N-2 小修），步骤见 STATUS.md。

## 约定提醒
- 性能报告只写当天日期的新文件（`GS_REPORT_DATE=<今天>`），不改旧报告（已写入 qa-engineer.md 与 DECISIONS.md）。
- 5173 端口可能被别的会话的 dev server 占用；审查员可用 5174。

## 未决事项
- 图标已接入（M1.5-1）；PWA manifest 与各尺寸图标在 M4-1。
- 用户已决定（见 CHANGES-2026-11-08.md 末节）：广场做完整版（图文 + 视频，对齐小红书/Instagram/X，比赛版不接正式审核）；地图选点赛后再做；时间充足。广场已拆为 M3.5-1~M3.5-4。
- 低优先级遗留（M1：N-3、F-2、F-3、A-4~A-7、B-3、B-4、D-3、D-4 theme-color；M1.5-1：R-1、A-6~A-8、C-1）已排进 M4-1。
- 本机 5173 端口可能有残留 dev server（成员会话起的），需要时可关掉。
