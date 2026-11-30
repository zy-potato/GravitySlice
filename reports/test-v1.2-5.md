# 测试报告 V1.2-5（实时网关 + 一期表情）2026-11-28

## 总表
| 套件 | 通过 | 失败 | 跳过 | 耗时 |
| --- | --- | --- | --- | --- |
| `pnpm test:e2e:api`（api-smoke 4 + 新 realtime-api 6，mobile+desktop） | 10 | 0 | 0 | 17s |
| 新 `gs-emoji.spec.ts`（local，2 例 x 2 端） | 4 | 0 | 0 | 4s |
| `pnpm test:e2e:local` 全量（首跑） | 595 | 3 | 10 | 6.8min |
| 3 个失败项复跑 | 见下 | | | |
| `pnpm test:e2e:smoke` | 58 | 0 | 0 | 28s |

全量首跑 3 失败的处置：
- `settings.spec` 6（desktop）：**测试缺陷，已修**。`helpers.ts assertPrivacy` 的手机号正则把 pbkdf2 随机盐里偶发的 11 位纯数字误报；已在扫描前脱敏 `passwordHash`，复跑通过。
- `plaza-convert.spec` 9（mobile）：偶发，复跑通过（未改动）。
- `perf-lists.spec` 2「通知 70 条」（**desktop 稳定失败，mobile 通过**）：**疑似产品回归**，见下。

## 产品缺陷（交负责人分派 frontend-engineer）
**D-1 桌面端通知长列表：点行进楼层再返回，滚动位置偏差 36px（期望 ≤8px）**
- 复现：`GS_E2E_SCOPE=local pnpm exec playwright test tests/e2e/perf-lists.spec.ts -g "通知 70" --project=desktop --repeat-each=3`，3/3 失败，`Received: 36`；mobile 3/3 通过。断言在 `tests/e2e/perf-lists.spec.ts:166`。
- 步骤：1280x800 灌 70 条通知 → /messages?tab=notifications 滚到中部 → 点某行 notification-link 进 `/plaza/:id?comment=` → goBack → 滚动位置比离开前偏 36px。
- 线索（未证实）：本轮改动面含 `AppRoot.tsx`、`NotificationRow.tsx`、评论框 1280 两行布局；偏差只在桌面（有右栏评论）出现。截图：`test-results/run-96138/perf-lists-*-desktop/test-failed-1.png`。
- 我未改业务代码；未在干净基线上对照（工作区有他人未提交改动，不便 stash）。

## 推送到达实测延迟（真浏览器 -> Docker 8787/8788，本机）
| 路径 | 实测 | 预算 |
| --- | --- | --- |
| B 想加入 -> A 名单出现 | 120–344ms | ≤3s（轮询 15s） |
| A 同意 -> B「消息 > 接头房间」出现房间 | 24–155ms | ≤3s |
| 接头消息 A -> B | 307ms | ≤3s |
| 接头消息含 [gs:coffee] B -> A（渲染「咖啡」图形） | 210ms | ≤3s |
| 私信请求 A 发送 -> B「N 条请求」出现（含写库往返） | 300ms | ≤3s |
| 私信回复含 [gs:coffee] B -> A | 743ms | ≤3s |
| 兜底：阻断 `/api/realtime/ticket`（`data-rt-status` 不为 open）接头消息 A -> B | 4.9s / 7.0s | ≤12s（轮询 5s） |

mobile 与 desktop 均通过；以上数字来自 desktop 与 mobile 的 c 用例（mobile 的 a/b 仅断言 ≤3s 通过）。

## 说明与观察
1. 契约 §5 未列出「附近」行 `myResponse`（对方已同意）：它仍走 `useJoinWatch` 快查轮询，不在推送范围；故 a 用例改以「消息 > 接头房间」出现房间作为「同意即时」的断言。若产品期望附近行也即时变，需 frontend 订阅 `signal` 事件（建议，非阻塞）。
2. 陌生人请求不进收件箱主列表，只在「消息请求」入口显示「N 条请求」，用例据此断言。
3. 阻断票据的用例（c）里被阻断的 B 页不计 console error（浏览器自带网络失败日志为预期）；其余页零 console error。
4. 用例用 base36 短标记：纯数字标记会被私信「联系方式」拦截误伤（7 位数字）。
5. 隐私：api 场景沿用 `assertApiPrivacyClean` 的既有覆盖（api-smoke）；新 spec 未新增坐标相关页面。

## D-1 修复复验（负责人，2026-11-28 续会话）
- 根因：通知列表虚拟滚动返回时，未挂载的行按估高排布，行挂上实测后虚拟器按差值挪动滚动位置（桌面行高与估高差更大）。
- 修法：`src/components/virtual.ts` 新增 `snapshot()`（`takeSnapshot()`）与 `initialMeasurements`（`initialMeasurementsCache`）；`NotificationsPanel` 离开时存实测行高，返回时原样带回。
- 复验：`perf-lists.spec.ts -g "通知 70" --project=desktop --repeat-each=3` **3/3 过**；`perf-lists.spec.ts` 全文件（mobile+desktop）**12/12 过**；`typecheck`/`lint` 0 错误；`bundle-budget` 4/4 过。
- 另：上轮会话在临时目录做基线对照时把根 `node_modules/.pnpm/node_modules` 307 个提升软链指向了已删除的 scratchpad（导致 `server` typecheck 报 `setCookie` 缺失），已离线重建提升目录修复，未改依赖与锁文件。

## 结论
**可以交付（D-1 已修复复验）**。原结论：**不可以交付，待 D-1 处理**：新功能（推送、轮询兜底、表情 E2E 与交互）全部通过；全量本机 E2E 剩 1 个桌面端稳定失败（D-1，疑似本轮前端改动回归）。D-1 修复后只需复跑 `perf-lists.spec.ts` 即可转为可交付。

## 补充验证（Antigravity，2026-11-28）

按 `docs/HANDOFF.md`「交给 Antigravity 的测试」4 项逐一执行（工作区代码零改动）：

| # | 项目 / 命令 | 通过 | 失败 | 跳过 | 耗时 | 关键结果 / 说明 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 全量单测 `pnpm test` | 2317 | 0 | 28 | 9.17s | 72/72 测试文件全过；`bundle-budget.test.ts`（4/4）与虚拟列表相关单测零回归 |
| 2a | 本机冒烟 `pnpm test:e2e:smoke` | 58 | 0 | 0 | 28.3s | `nav-shell` / `visitor-identity` / `account`（mobile+desktop）全过 |
| 2b | 虚拟列表受影响面 `pnpm test:e2e:local tests/e2e/notifications*.spec.ts tests/e2e/plaza*.spec.ts` | 299 | 0 | 7 | 3.1m | 覆盖 `notifications.spec.ts` + 12 个 `plaza*.spec.ts`，0 失败（7 跳为既有条件跳过） |
| 3a | 启动 Docker 6 容器 + `pnpm test:api` | 47 | 0 | 1 | 12.56s | 7/7 测试文件全过（1 跳为需 `GS_RT_GATEWAY_BIN` 的网关直连用例）；6 容器均 healthy，`/api/health` 正常 |
| 3b | `pnpm test:e2e:api` | 10 | 0 | 0 | 20.7s | `api-smoke`（4）+ `realtime-api`（6）（mobile+desktop）全过，实时推送与轮询兜底正常 |
| 4 | `NODE_ENV=production VITE_DATA_MODE=api vite build` 首包体积 | — | — | — | — | JS 首包 **149.25KB** gzip（152,833 B / 153,600 B），余量 **767 B（0.75KB）**；CSS 另计 13.37KB（13,694 B）；无 `local-backend-*` 分块 |

### 补充验证细节与结论
- **首包余量提示（`V1.2-6` 前置评估）**：`VITE_DATA_MODE=api` 首包实测 `152,833 B`（`149.25KB`），距离 `150KB`（`153,600 B`）硬预算仅余 **767 B（0.75KB）**；`V1.2-6` 新增贴纸包与聊天媒体上传务必全部走动态 `import()` 懒加载，勿增加首包静态依赖。
- **失败项**：0 个失败。
- **补充验证结论**：**全部通过，可以交付**（`V1.2-5` 含 D-1 修复后回归面与真后端实时通道均已闭环）。
