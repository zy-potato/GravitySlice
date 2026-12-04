# V1.3-6b 测试报告（2026-12-04，负责人收尾实跑）

| 门禁 | 范围 | 结果 |
| --- | --- | --- |
| `pnpm typecheck` | 前端 + server | 通过 |
| `pnpm lint` | 全仓 | 通过 |
| `pnpm test` | 70 文件 | 1,223 过 / 11 跳 |
| `pnpm test:api`（隔离短信变量，`SMS_MODE=off`） | 17 文件 | 97 过 / 1 跳（含 `register-abuse.api.test.ts` 8 例） |
| `pnpm test:e2e:local`（本机全量，外壳「发起」面板属全局底座） | mobile WebKit + desktop Chromium | 626 过 / 18 跳 / 0 失败（10.2 min） |
| `pnpm test:e2e:api`（Docker api 已按 6b 代码重建，`SMS_MODE=off`） | api-mobile + api-desktop | 19 过 / 2 跳（修测试后复跑） |
| 修 helper 后本机复跑 | `guest-readonly` + 冒烟三件 | 62 过 |

## 新增用例 `tests/e2e/v136-ui.spec.ts`

1. 本人主页无帖子 →「发第一篇帖子」打开发帖抽屉（双端）。
2. 电脑宽度「发起」面板锚定左栏按钮，Esc 关闭后焦点回按钮（双端设 1280 宽）。
3. 公开配置 `inviteRequired:false/true` → 登录抽屉无 / 有邀请码框（api 档，伪造公开配置）。
4. 后台主流程沿用 `admin.spec.ts`（本轮未改断言，全量中通过）。

## 失败项与处理（均为测试本身，非产品回归）

- 用例 2 首跑 WebKit 失败：WebKit 鼠标点击按钮不让按钮获焦，Esc 后无焦点可还原。改为键盘打开（`focus` + `Enter`），焦点还原本就是键盘用户诉求。
- api 档 6 例失败（`realtime-api` b+d、`video-api` 1/2 × 双端）：本机 api 改为 `SMS_MODE=off` 后公开配置仅邮箱，抽屉先按缺省「手机号 + 邮箱」渲染 Tab、配置回来后 Tab 被移除，`click('auth-tab-email')` 落空。新增 `helpers.ts` `chooseAuthProvider`（Tab 在则尽力点，以输入框 `type` 落定为准），两 spec 与 `fillAuthDrawer` 统一改用。此前能过是因 shell 泄入 `SMS_MODE=local_code` 使手机号入口开启。

## 结论

门禁全绿，可发版。顺带发现的产品低项（仅邮箱入口时抽屉 Tab 闪一帧）记入 STATUS 遗留小项 → `V1.4-4` 登录页重设计时处理。
