# V1.4-2 测试验收报告（创作与对话输入重构）

- 日期：2026-12-06｜范围：发帖（`PostComposer`）/ 编辑帖子（`PostEditSheet`）/ 发起信号（`EmitDrawer`）/ 选地点搜索（`PlacePickerDrawer`）全屏化迁入 `FormModal`；帖子评论与回复改为「占位条 → 遮罩 + 贴键盘输入条」（`CommentInputOverlay` + `bodyScrollLock`）；私信（`DmRoomPage`）与接头房间（`MeetRoomPage`）整页高度绑定可视视口（`useVisualViewport`）+ 内部消息滚动 + flex 列尾输入条；彻底移除旧抽屉键盘补偿（`useKeyboardInset.ts`、`html[data-keyboard]`、`.kb-dock`、`.kb-sheet-*`、横屏抽屉键盘规则）；同步收口 `code-v1.4-1` L-1/L-2 与 `design-v1.4-1` 低 1–2，并顺带跑通本机 Docker `test:e2e:api`（含 `V1.4-1` 新增 `admin.spec.ts` 专题删除确认 + 焦点回标题用例）。

## 门禁总表

| 门禁 | 命令 | 结果 | 备注 |
| --- | --- | --- | --- |
| 类型检查 | `pnpm typecheck` | **通过** | 前端 + `@gravityslice/server` 均 0 错 |
| 代码规范 | `pnpm lint` | **通过** | 0 错 0 警告 |
| 单测 / 契约 / 首包预算 | `pnpm test` | **71/71 组通过** | 1,228 过 / 11 跳 / 0 败（`bundle-budget.test.ts` 5/5 过，`FormModal` / `useVisualViewport` / `bodyScrollLock` 均 0B 混入主站首包） |
| 设计正则体检 | `pnpm dlx impeccable detect src/` | **通过** | 269 份文件无新增命中（仅存量 `index.css:26` Geist 字体声明） |
| 本机全量 E2E | `pnpm test:e2e:local` | **637/637 通过**（17 跳） | 全量首跑 634 过 3 败（520px 桌面 `FormModal` 下 `PostComposer` 缩略图 `md:grid-cols-6` 致删除热区盖住缩略图中心）→ 改为 `md:grid-cols-5` 后受影响 3 例复跑全绿；含新增 `v142-compose-chat.spec.ts` 6 例、重构 `sheet-keyboard.spec.ts` 8 例与 `plaza-comments.spec.ts` 新浮层口径 |
| 核心冒烟 E2E | `pnpm test:e2e:smoke` | **62/62 通过** | 含导航外壳、访客身份、账号/引力号全流程 |
| 真后端 + 后台 E2E | `pnpm test:e2e:api` | **19/19 通过**（2 跳） | 含 `admin.spec.ts`（V1.4-1 新增专题删除确认 + 焦点回标题实测通过）、`api-smoke`、`video-api`、`chat-media-stickers`、`sms-login-api`、`realtime-api`（首次 `api-mobile` 1 例 WebKit 上下文关闭并发 fetch 抖动，单跑 6/6 全过） |

## 独立双审结论

- **设计审查**（`reviews/design-v1.4-2.md`）：**可合并**（0 高优阻塞项；逐一核验 `test-results/run-76685/` 下 9 张 375/1280 实机 PNG；2 中 2 低中文档低-2 已当轮同步 `DESIGN.md §4`，其余记入 `docs/STATUS.md` 遗留小项）。
- **代码审查**（`reviews/code-v1.4-2.md`）：**可合并**（0 高优阻塞项；核实 `useVisualViewport` / `bodyScrollLock` / `FormModal` 焦点与历史栈 / `V1.4-1` L-1~L-2 闭环与主包 0B 增量；3 中 2 低记入 `docs/STATUS.md` 遗留小项）。

## 待用户真机矩阵核验

按 `docs/V1.4-UX-ITERATION.md §4`，请在四端真机（iPhone Safari / iPhone 微信 / 安卓 Chrome / 安卓微信）一并核验 `V1.4-1` + `V1.4-2`：
1. 发帖 / 编辑帖子 / 发起信号 / 选地点在手机全屏展开、顶栏「发布 / 保存 / 下一步」不被软键盘遮挡、返回键先退子步骤再退出；
2. 帖子详情点占位条「说点什么」/ 评论钮 / 回复后弹出遮罩 + 贴键盘输入条、底层操作条静止不跳、多行自增与发送后立即收起；
3. 私信与接头房间软键盘弹起时顶栏仍在视野顶部、输入条紧贴键盘上沿且消息区独立滚动。
