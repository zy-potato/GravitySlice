# STATUS.md — 里程碑与任务状态

> 由负责人维护。成员说「完成」不算完成：负责人亲自跑验收命令通过后才算。
> 更新日期：2026-11-06

## 里程碑

| 里程碑 | 内容 | 验收标准 | 状态 |
| --- | --- | --- | --- |
| M0 验证与规范 | 最小站点验证 4 个问题；文档体系；DESIGN.md 与 /design 展示页；DATA.md；100 虚拟用户测试数据 | 用户选定强调色；验证结论写入 DECISIONS.md；审查通过 | **完成**（强调色=用户选定 A 信号橙；验证结论已入 DECISIONS.md；审查复核=可合并；四道验收 typecheck/lint/test 43·43/e2e 2·2 全绿） |
| M1 广场与演示模式 | 首屏、定位与默认城市、切片栏、附近列表、演示信号、空状态 | 新访客 10 秒内看到附近信号（无痕窗口打开本地预览） | **进行中**（2026-11-06 启动；范围不含发起/回应/接头房间，不发布站点） |
| M2 发起与身份 | 访客一键进入、发起抽屉、一人一信号；sites/ 站点函数与建表；src/data 站点模式；local/site 两种模式切换 | local 模式完整可用；site 模式在本地假数据库下两个访客能互相看到对方的信号，站点实现通过同一组契约测试 | 未开始 |
| M3 回应与接头 | 回应、同意/婉拒、接头房间、演示伙伴 | 新访客 60 秒走完完整流程 | 未开始 |
| M4 打磨与发布 | 审查问题清零、docs/DEPLOY-QODER.md 部署手册、用户在 Qoder 按手册部署并开公开访问、冒烟测试、录 1–2 分钟演示视频 | 无痕窗口打开站点链接可完整体验；用户确认后提交 | 未开始 |
| 赛后 | 邮箱/手机验证码、香港服务器正式版 | — | 未开始 |

## M0 任务分解

| # | 任务 | 负责 | 目录 | 产出 | 验收 | 状态 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 工程初始化（React+Vite+TS strict+Tailwind+pnpm） | 负责人 | 根目录、src/main.tsx | package.json 脚本、tsconfig、vite/eslint/playwright 配置 | `pnpm typecheck && pnpm lint` | 完成 |
| 2 | 文档体系 PRODUCT/ARCHITECTURE/DECISIONS/STATUS | 负责人 | docs/** | 四份文档 | 负责人自审 | 完成 |
| 3 | @sites 最小站点验证 4 个问题（不公开） | 后端 | sites-validation/** | DECISIONS.md 验证结论 | 结论有证据（截图/记录） | 完成（结论已写入 DECISIONS.md；站点已切回 private，匿名 401 已复验） |
| 4 | docs/DATA.md 契约 + src/data 内存实现 + src/lib | 后端 | src/data/**、src/lib/**、docs/DATA.md | 契约与内存实现 | 契约测试通过 | 完成（内存实现 + src/lib 就绪；契约测试见 #6） |
| 5 | docs/DESIGN.md（含强调色 3 候选）+ /design 展示页 | 前端 | src/app/**、src/components/**、src/styles/**、docs/DESIGN.md | 设计令牌 + 7 类基础组件展示 | 截图自查 + typecheck/lint | 完成（typecheck/lint 全绿；截图见 reports/design-selfcheck-2026-11-06/；强调色待用户选定） |
| 6 | Vitest + Playwright 搭建、100 虚拟用户 fixtures | 测试 | tests/** | virtual-users.ts、契约测试、E2E 冒烟 | `pnpm test && pnpm test:e2e` | 完成（43/43 单测含 C-1 回归 + E2E 2/2；性能 10k 查询中位 3.8ms<50ms） |
| 7 | 审查 DESIGN.md、/design 截图、DATA.md 隐私设计 | 审查员 | reviews/** | review 报告 | 结论：可合并/需修改/否决 | 完成（首轮需修改→退回修复 B-1/B-2/B-3/C-1/D-1+2 低→复核**可合并**） |

## M1 任务分解（广场与演示模式）

> 范围：首屏、定位（浏览器定位 / 拒绝后手动选地标 / 默认城市）、切片栏、半径切换、附近列表（距离档位、倒计时、演示标签）、演示信号、空状态与错误状态、顶部可关闭的演示模式提示条。
> **不做**：发起、回应、接头房间（M2/M3）；**不发布站点**（红线：发布/改访问范围前须用户同意）。
> 契约以 docs/DATA.md §9（9.1 定位工具、9.2 吸附红线、9.3 演示生成、9.4 广场调用序列、9.5 持久化键）为准。

| # | 任务 | 负责 | 目录 | 产出 | 验收 | 状态 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | DATA.md 补齐 M1 接口 + STATUS 拆分 | 负责人 | docs/DATA.md、docs/STATUS.md | §9.1–9.5 契约、M1 任务表 | 负责人自审 | 完成 |
| 2 | index.html Geist `preload`（M0 遗留低优先级） | 负责人 | index.html | 字体预加载 | typecheck/lint | 待办 |
| 3 | 定位工具 + 演示信号生成 | 后端 | src/lib/location.ts、src/lib/geolocation.ts、src/demo/** | `PLACES`/`DEFAULT_PLACE`/`requestLocation`/`generateDemoSignals`/`clearDemoSignals` | 符合 §9.1–9.3（分布契约可断言）；typecheck/lint 绿 | 待办 |
| 4 | 首屏 + 广场页 + 定位流程 + 各状态 | 前端 | src/app/**、src/components/**、src/styles/** | `/` 首屏与广场、半径切换、演示提示条、空/错误状态、地标选择 | 数据只经 `src/data`；符合 §9.2/§9.4/§9.5；截图自查 + typecheck/lint | 待办 |
| 5 | M0 遗留前端低优先级项（textarea label、SliceBar 键盘语义、SignalCard 倒计时随 prop 更新） | 前端 | src/components/** | 三处修复 | 审查复核 | 待办 |
| 6 | M1 E2E + 演示数据单测 | 测试 | tests/**、reports/** | 有定位/拒绝定位都看到演示信号、切片隔离、10 秒计时、手机+桌面两尺寸；§9.3 分布契约单测 | `pnpm test && pnpm test:e2e` 全绿 + 报告 | 待办 |
| 7 | 审查广场页截图、演示标识、定位失败体验 | 审查员 | reviews/** | review 报告 | 结论：可合并/需修改/否决 | 待办 |
| 8 | 负责人亲自跑四道验收 + 汇报 | 负责人 | — | 验收结果、预览地址、截图 | typecheck/lint/test/e2e 全过 | 待办 |

## 待用户决定

- [x] 强调色（3 个候选见 docs/DESIGN.md）—— **已定：A 信号橙**（2026-11-06，A 本为代码默认值，零改动）

## M1 待办（承接 M0 遗留的非阻塞项）

- 文档化测试环境安装：`pnpm exec playwright install chromium webkit`（mobile E2E 用 webkit/iPhone 13）——已并入 M1 任务 #6。
- 审查员延后的低优先级项：抽屉 textarea 加 label/aria-label、SliceBar tab 键盘语义、SignalCard 倒计时随 prop 更新（→ M1 任务 #5）；Geist `preload`（→ M1 任务 #2，归负责人）；DesignPage 孤行 advisory（暂缓，M4 打磨处理）。
- 可选：验证站点密钥 `PROBE_APP_SECRET` 运行时注入未实测，如需可在站点设置填值后补测（M2 切站点实现前再做）。
- 红线提醒：正式比赛站点须 public 才能「未登录发/看信号」；发布与改访问范围前会再单独征求用户同意（M4）。M1 全程只在本地预览，不碰站点。
