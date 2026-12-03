# V1.3-3 测试与验收报告（2026-12-03）

## 1. 验收范围

- 引力号 + 密码一步直登（120 分钟窗口指数退避锁 5/15/30 分钟）、已登录三步改密（旧密码 + 双次确认 + `change_password` 验证码）、忘记密码防枚举重置与全会话踢线。
- 游客「只读 + 分享」边界：前后端全业务写接口 `403 auth_required`，前端全局 `requireRegistered` 拦截 + 登录后原地续接。
- 第 7 切片「其他（`other`）」：`0010` 迁移 5 表 CHECK、令牌与图标、演示数据与 AI 转信号。
- 全局「发起」双选 Action Sheet（发起信号 / 发广场帖子，懒加载不进首包）。

## 2. 自动化测试结果

| 验收项 | 命令 | 结果 |
| --- | --- | --- |
| 类型与规范 | `pnpm typecheck && pnpm lint` | **0 错 0 警** |
| 单元 / 契约 | `pnpm test` | **62 组 1,158 过 / 11 跳**（11 跳为游客写→合并已不可达用例，`it.skip` 注明原因） |
| 首包预算 | `VITE_DATA_MODE=api pnpm build` + `bundle-budget.test.ts` | **4/4 通过**（api 全口径首包 < 150KB gzip；审查实测 149.05KB，本轮修复净删代码） |
| 真实容器 API | `pnpm test:api` | **14 组 73 过 / 1 跳**（跳过项为需 `GS_RT_GATEWAY_BIN` 的网关端到端；含新增 `guest-readonly.api.test.ts`、重写 `password.api.test.ts` 第 9/10 次退避） |
| 本机全量 E2E | `pnpm test:e2e:local` | 首轮 469 过 / 7 跳 / 146 败——**全部为宿主机休眠导致的超时**（单例 9–17 分钟、总耗时 7.5h）；对 20 个受影响 spec 用 `caffeinate` 复跑：**409 过 / 9 跳 / 0 败（6.0m）** |
| 真后端 E2E | `pnpm test:e2e:api` | **17/17（28.6s）**（`api` 容器已重建含 120m 窗口） |
| 核心冒烟 | `pnpm test:e2e:smoke` | **62/62（35.5s）** |

## 3. 审查返工（一轮）

| 来源 | 阻塞项 | 修复 | 复核 |
| --- | --- | --- | --- |
| `code-v1.3-3` High | 退避窗口 30m < 累计锁定 45m，30 分钟档不可达 | `PASSWORD_LOGIN_BACKOFF_WINDOW_MS = 120m`（双端共用常量 + 契约 §1.2）；单测/API 测试补第 9 次 15m、第 10/11 次 30m、窗口期满解锁 | 通过 |
| `design-v1.3-3` H-1 | 续接闭包含旧 `isRegistered=false` 导致二次弹登录 | `PostDetailPage`（关注/评论输入/发送）、`UserProfilePage`、`FollowListPage` 拆外层门禁 + 内层 `*Now`，续接只调内层 | 通过 |
| `design-v1.3-3` H-2 | 广场空状态「发一篇」绕过游客拦截 | 改调 `openPostComposer`，删除本地 `openComposer` | 通过 |

顺手已修：design 中 1（改密滚动区 `scroll-pt`）、中 2（足迹 7 格网格）、中 3（`SliceBar` 1280 收紧）、低 4（契约对比度数值）；`oldPassword` 进入前后端错误字段白名单。其余中/低项记入 `docs/STATUS.md` 遗留小项。

## 4. 结论

**通过**。四道门禁全绿，三项阻塞一轮内关闭。
