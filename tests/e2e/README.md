# tests/e2e — Playwright E2E 说明

两个项目各跑一遍：mobile（webkit，iPhone 13，375×812）与 desktop（chromium，1280×800）。
每个用例经 `helpers.ts` 的自动 fixture 断言零 console error / pageerror。

## 现有用例

| 文件 | 内容 | 里程碑 |
| --- | --- | --- |
| `design-smoke.spec.ts` | /design 渲染正常、无 console 错误 | M0 |
| `plaza-entry.spec.ts` | 10 秒验收（允许定位 / 拒绝定位，记录实测耗时）、拒绝后抽屉换地标、回访；权限迟到 granted / 迟到 denied / 等待中手动选地标 | M1 |
| `plaza-controls.spec.ts` | 切片隔离（6 切片逐一）、半径 500m/2km/5km、切片栏键盘、隐藏演示 → 空状态 → 恢复、提示条关闭持久化、偏好记忆 | M1 |
| `plaza-privacy.spec.ts` | 注入非网格定位 31.23456,121.47891，流程每个节点检查 localStorage 只有 §9.5 键、gs.origin 为 placeId 或 200m 网格不动点、DOM/URL/请求无坐标、只请求本地 | M1 |
| `plaza-extreme.spec.ts` | break-ui：dev server 下向页面内存 store 单例 seed 最坏情况信号（95 条未触顶看全部倒计时格式与到期移除；120 条触顶验证截断为 NEARBY_LIMIT）（30/40 字上限、无空格长串、RTL、emoji、9 人、2 秒/2 小时倒计时），断言无横向滚动、元素不溢出行 | M1 |

定位模拟：授予权限 + `context.setGeolocation`；拒绝 = 不授予权限（chromium / webkit 实测均立即回 PERMISSION_DENIED）；
权限迟到 = `addInitScript` 包装 `Geolocation.prototype.getCurrentPosition`，把结果延迟 6 秒交给页面。

## 运行与产物

```bash
pnpm exec playwright install chromium webkit   # 首次
pnpm test:e2e                                   # webServer 自动拉起 pnpm dev（5173，复用已有实例）
```

- 缺省：截图写到 `test-results/`（git 忽略，Playwright 每次运行会清空），**不会改写 reports/**。
- 归档：`GS_REPORT_DATE=2026-11-07 pnpm test:e2e` 时截图写到 `reports/e2e-2026-11-07/<名>-<project>.png`。
  `pnpm test` 的性能报告同理：缺省写 `test-results/perf-latest.md`，设日期时归档为 `reports/perf-<日期>.md`
  （已存在不覆盖，需覆盖再加 `GS_REPORT_OVERWRITE=1`）。实现见 `tests/report-output.ts`。
- 计时：用例里 `recordTiming` 打印 `[timing][project] 标签 = N ms`，并写入用例注解。

## 站点项目（site-mobile / site-desktop）新增（M3-4）

| 文件 | 内容 |
| --- | --- |
| `site/site-respond.spec.ts` | 回应演示信号走本机（不发站点请求）；回应真实信号走站点 `POST /signals/:id/responses`，显示「等对方同意」（不再放行 501） |
| `site/site-meet.spec.ts` | 两个站点访客：发信号 → 想加入 → 同意 → 双方进房间 → 互发消息；房间页只走合并读取 `GET /rooms/:id`、不单拉 `/messages`；响应无坐标；第三人打开房间链接只看到「房间不存在」 |

## 延后的 E2E 清单（M2–M3）

以下用例依赖尚未完成的业务 UI，按 docs/STATUS.md 的里程碑范围重新标注（2026-11-07）：

| # | 用例 | 依赖 | 里程碑 |
| --- | --- | --- | --- |
| 1 | 新访客 60 秒链路：进入 → 一键生成访客 → 选切片 → 看到附近信号（简报第 8 条） | 广场页 + 访客入口 | M1 部分完成（10 秒看到信号）；完整 60 秒链路 M3 |
| 2 | 发信号全流程：抽屉 3 步表单 → 定位/地标 → 广场出现自己的信号卡 → 倒计时（简报第 9 条） | 发起抽屉接线 + 广场 | M2 |
| 3 | 回应与接头：回应他人信号 → 发起人同意 → 接头房间消息往返 → 结束 2h 只读提示（简报第 10 条） | 回应/房间 UI | M3 |
| 4 | 一人一信号：再次发起时旧信号收拢的 UI 表现 | 广场 + 我的信号 | M2 |
| 5 | 演示模式：演示徽标、同档排序真实在前、演示伙伴自动回应 | src/demo | M1 已覆盖徽标/提示条/隐藏；排序与演示伙伴 M3 |
| 6 | 拉黑/举报：双向隐藏、3 人举报下架的用户可见反馈 | 安全操作 UI | M2 |
| 7 | 切片/半径切换：6 切片隔离与 500/2000/5000m 半径在 UI 上的过滤表现 | 广场筛选 | **M1 已完成** |
| 8 | 敏感词与长度校验的界面提示（sonner 展示 DataError.reason） | 发起表单校验接线 | M2 |
| 9 | 双设备互见（两个浏览器上下文数据互通，站点实现） | 站点数据库实现 | M2–M3 |

数据层逻辑（上述流程的可测部分）已在 M0 以 Vitest 契约测试覆盖，见 `tests/unit/store.contract.test.ts`。
