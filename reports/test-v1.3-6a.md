# 测试报告 V1.3-6a（T5 抽屉键盘适配，qa 部分）

| 项 | 结果 |
| --- | --- |
| `pnpm typecheck` / `pnpm lint` | 通过 |
| `pnpm test:e2e:local tests/e2e/sheet-keyboard.spec.ts` | 5 通过（mobile 4 + desktop 1）、5 按视口跳过 |

## 用例（tests/e2e/sheet-keyboard.spec.ts）
模拟法：在 `window.visualViewport` 实例上 `defineProperty` 改写 height / offsetTop / scale，再派发 resize + scroll；键盘高 336。
1. 编辑资料抽屉（mobile）：昵称聚焦，offsetTop=0 与 336 两种，断言 `html[data-keyboard]`、抽屉底边 = offsetTop+height（±2）、顶边 ≥ offsetTop+12、昵称框与「保存」在可视区内且在抽屉滚动区内；聚焦简介后简介框可见；失焦并恢复视口后 `data-keyboard` 与 `--kb-overlap` 清除、抽屉底边不越出布局视口。
2. 阈值：scale 1.5（双指放大）与键盘仅 80px 都不挂 `data-keyboard`。
3. 发起信号抽屉：一句话输入同样的底边/顶边断言（两种 offsetTop），收起后复原。
4. 帖子详情评论条 `.kb-dock`：底边贴可视区底边（两种 offsetTop），输入框在可视区内。
5. desktop（chromium 1280×800）：无键盘模拟时聚焦评论输入框不挂 `data-keyboard`。
纯函数无可单测对象（逻辑均绑定 DOM / visualViewport），未硬造单测。零 console error 由 helpers 自动 fixture 断言。

## 缺陷
无。真机（iOS Safari 状态栏/浮动地址栏是否计入可视视口）仍需人工验证，见成员 A 报告「已知问题」。

## 结论
本项（T5）可以交付；全量门禁由负责人收尾补。

---

# 收尾门禁（负责人，2026-12-04）

| 项 | 结果 |
| --- | --- |
| `pnpm typecheck` / `pnpm lint` | 0 错 |
| `pnpm test` | 1,216 过 / 11 跳 |
| `pnpm test:e2e`（本机全量 mobile + desktop） | 622 过 / 14 跳（9.4 分钟；原 617 + 新增 `sheet-keyboard` 5） |
| `pnpm test:api` | 89 过 / 1 跳（须隔离 shell 中的短信变量，见下） |
| `pnpm test:e2e:api` | 21/21（19 条在 `SMS_MODE=off`，`sms-login-api` 2 条在 `SMS_MODE=mock`） |
| `bundle-budget`（R2 实测） | 主站 < 150KB（146.68KB）、`/admin/` 独占 < 60KB |

## 环境问题（非本轮代码）
1. `pnpm test:e2e` 默认作用域只跑 mobile/desktop，api 档需另跑 `pnpm test:e2e:api`。
2. 首跑 `video-api` 4 例失败：rustfs 对 `localhost:5199` 预检 403（桶 CORS 由 api 首次用存储时写入，失败静默）；重启本机 api 后全过。
3. 当前 shell 环境导出了 `SMS_MODE=local_code` 与阿里云短信变量：进程内 `test:api` 与 `docker compose up` 都会读到。`account.api` 断言 `not_implemented` 收到 `unavailable`；进程内服务已含热修，**可能向测试号 13800138000 发起过真实外发**（结果为失败，未能确认是否计费）。本机 Docker api 镜像为热修前旧版，日志为 `Dypns is not a constructor`，未外发。处理：跑 `test:api` 时 `env -u ALIBABA_CLOUD_ACCESS_KEY_ID -u ALIBABA_CLOUD_ACCESS_KEY_SECRET -u ALI_SMS_SIGN_NAME -u ALI_SMS_TEMPLATE_CODE SMS_MODE=off`；本机 Docker api 已显式恢复 `SMS_MODE=off`。

## 结论
门禁全过，R1 / R2 均无阻塞，可提交并发版。
