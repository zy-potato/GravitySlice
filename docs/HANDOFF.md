# HANDOFF.md — 会话交接（每次会话结束前由负责人更新，下次会话先读这里）

> 新会话只需读：本文件 + docs/STATUS.md 中当前小里程碑那一节。其他文档按需查，不要整份通读。

## 当前位置（2026-11-09 更新）
- 小里程碑：**M2-2 发起信号与「我的」**（未开始）。用 `/run-milestone M2-2` 启动。
- M2-1 契约与访客身份 **已完成并提交**：code 复核、design 复核均「可合并」；四道验收全绿（单测 234/234、E2E 142/142）。

## 已完成（M2-1）
- DATA.md §11 定稿（用户确认三项：本机访客密钥、频控方案、进入前勾选 18 岁），并按 code 审查修订：
  - 异步 `DataApi` / `data` 单例（src/data/api.ts）；界面只用 `data`，eslint 禁止界面导入 store（含 `@/data/*` 与相对路径）。
  - 身份：`gs.visitorId` + `gs.visitorKey`（43 位 base64url）+ `gs.profile`；id 与密钥都合法才复用；先写凭证再 `ensureVisitor`，成功后写 profile。
  - 站点接口清单 §11.4（附近查询用 POST，坐标不进 URL；服务端生成代号；Origin/500 规则）；频控 §11.5（只存加盐哈希、可信 IP 取法、内置地点服务端判定、阈值表、盐存 `app.settings`）。
  - 新增契约 `updateVisitorName`（§2、§2.1，M2-2 实现）；`Visitor.name` 过敏感词（§5，M2-2 两套实现都做）；`DataError.code`（§6，M2-4 起）。
- 前端：首屏 18 岁勾选（未勾内联提示并聚焦）；`VisitorAvatar` 几何头像 168 种（DESIGN §5.3，不用品牌标识）；「我的」页身份卡、电脑左栏身份条、导航「我的」换头像；首次进入轻提示；手机轻提示改到底部（DESIGN §8）；N-1、N-2 已修。

## 下一步（按顺序）
1. M2-2：后端在两套实现落地 `updateVisitorName`、`Visitor.name` 敏感词、`emitSignal`/`respond` 要求已确认 18 岁（§11.3），并同步 `createLocalApi`；前端发起抽屉（替换 ComposeInfoDrawer）与「我的」页基础版（改代号、我发起的信号）；qa 补契约测试与 E2E。
2. M2-3 站点后端：先实测平台可信 IP 头（§11.5，结论写 DECISIONS）；确认 DDL 支持 `app.settings` 主键；同城查询索引与 `NEARBY_LIMIT`（code D-1）；`rate_events` 索引。
3. M2-4：站点适配器、`DataError.code`、401 换新身份恢复（§11.2 第 5 步）、code 审查 D-2 两种过渡状态。

## 约定提醒
- 性能报告只写当天日期的新文件（`GS_REPORT_DATE=<今天>`），不改旧报告。
- 5173 常被别的会话占用；E2E 用 5199，审查员与前端自起服务用 5174–5176。
- Playwright/Context7/chrome-devtools MCP 仍连不上，成员用项目内 @playwright/test 脚本截图，可行。
- 本会话中途撞过一次额度上限，子智能体用 SendMessage 续接即可，不必重开。

## 未决事项
- M4-1 新增遗留：M2-1 design 复核 R-1（手机轻提示加 `--shadow-float`）。
- 「没能连上」错误页只看了代码，站点模式（M2-4）再实测。
- PWA 在 M4-1；地图任意选点赛后；正式切片图标以后整套替换 `src/components/slice-icons.ts`。
