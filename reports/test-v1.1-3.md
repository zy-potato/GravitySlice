# 测试报告 V1.1-3 文字私信与消息请求梯度（E2E，2026-11-25）

范围：仅跑本轮新增 `dm.spec.ts`、受 `/messages` 三分段影响的 local spec，以及顺手加固超时的改动 site 用例（mobile 375×812 WebKit + desktop 1280×800 Chromium，零 `console` / `pageerror` 自动断言）。未跑全量 `pnpm test:e2e` 与 Vitest 单测（留待负责人收尾四道门禁统一执行）。

## 总表

| 命令 / 用例范围 | 结果 | 耗时 | 说明 |
| --- | --- | --- | --- |
| `pnpm test:e2e tests/e2e/dm.spec.ts tests/e2e/notifications.spec.ts tests/e2e/meet.spec.ts tests/e2e/social-graph.spec.ts tests/e2e/buddy.spec.ts tests/e2e/nav-shell.spec.ts` | **93 passed / 1 skipped** | 4.0m | 全过（无失败） |
| ├─ `tests/e2e/dm.spec.ts`（4 用例 × 2 端） | 8 passed | — | 见下方复跑 |
| ├─ `tests/e2e/notifications.spec.ts`（2 用例 × 2 端） | 4 passed | — | 无回归 |
| ├─ `tests/e2e/meet.spec.ts`（18 用例 × 2 端） | 35 passed / 1 skipped | — | mobile 跳过桌面专属 `B-2 桌面` |
| ├─ `tests/e2e/social-graph.spec.ts`（3 用例 × 2 端） | 6 passed | — | 含 `:194`（`60_000` 超时） |
| ├─ `tests/e2e/buddy.spec.ts`（7 用例 × 2 端） | 14 passed | — | 无回归 |
| └─ `tests/e2e/nav-shell.spec.ts`（13 用例 × 2 端） | 26 passed | — | 无回归 |
| `pnpm test:e2e tests/e2e/site/site-buddy.spec.ts tests/e2e/site/site-meet.spec.ts tests/e2e/site/site-plaza.spec.ts -g "房间页拉黑\|两个站点访客：发信号\|双访客评论"` | **6 passed** | 1.1m | 见下方 Timeout 调整说明 |
| ├─ `site/site-buddy.spec.ts:102`（房间页拉黑） | 2 passed | 48.8s / 50.0s | 仅放行拉黑离开瞬间旧 `GET /api/rooms/:id` 404 |
| ├─ `site/site-meet.spec.ts:13`（两个站点访客：发信号） | 2 passed | 49.6s / 48.6s | 已调整 `test.setTimeout(90_000)` |
| └─ `site/site-plaza.spec.ts:269`（双访客评论） | 2 passed | 54.2s / 12.2s | 已调整 `test.setTimeout(90_000)` |
| `pnpm test:e2e tests/e2e/dm.spec.ts`（修复 unused 变量后复跑） | **8 passed** | 1.3m | 移除 `:496` 未使用 `userA` 后复跑全过 |
| `pnpm typecheck && pnpm lint` | **通过（0 错误）** | — | 修复 `dm.spec.ts:496` 后全仓通过 |
| 裸零宽字符扫描（6 个新增/改动 E2E 文件） | **全 0 命中** | — | `\u200B` 测试载荷以转义写法保存 |

## `dm.spec.ts` 覆盖核对（4 条 × 2 端 = 8 passed）

1. 游客引导（`/messages?tab=dm` 引导卡、他人主页「私信」升级抽屉）→ 请求拦截链接与 `\u200B` 混淆联系方式 → 1 条锁定、刷新与删会话防绕过 → 收件方主导航无红点 + 「消息请求」入口 → 忽略对发送方静默。
2. 请求回复升级（取消横幅）→ 发送方主导航未读红点与直达「私信」分段 → 超 200 字连续对话与 `gs.dm` 刷新持久化（含桌面/手机导航回归）。
3. 互关直聊、取关不回退 → 单向删除会话后对方再发仅恢复新消息 → 举报 `dm_message` → 对话菜单拉黑双向立即清空。
4. 请求横幅「拉黑」（`dm-request-block`）双向立即清空与中性不可见态。

## 失败项与修复记录

- **初跑 site 定向用例超时（已修复）**：5 worker 并发压测单线程假后端（5197）+ Vite 5198 时，`site/site-plaza.spec.ts:269` 在 `[site-mobile]` 耗时触及 60.0s 超时，`site/site-meet.spec.ts:13` 接近 59.8s。参照 `site/site-buddy.spec.ts:45,103` 将两者 `test.setTimeout` 从 `60_000` 调为 `90_000` 后复跑 6/6 通过。
- **`dm.spec.ts:496` 类型/Lint 错误（已修复）**：移除未使用的 `const userA =` 变量声明，`pnpm typecheck && pnpm lint` 及 `dm.spec.ts` 复跑均通过。

## 遗留说明与结论

- 确认收尾后 `pgrep -f "playwright test"` 为空，无残留进程；未触碰 `src/**`、`docs/**`、`reviews/**`、`.claude/**`。
- `notifications.spec.ts`、`meet.spec.ts`、`social-graph.spec.ts`、`buddy.spec.ts`、`nav-shell.spec.ts` 在 `/messages` 三分段上线后未出现兼容失败，无需额外修改既有断言。
- **结论**：T4 定向 E2E 全部通过，可交由负责人收尾跑四道门禁（`pnpm typecheck && pnpm lint && pnpm test && pnpm test:e2e`）。
