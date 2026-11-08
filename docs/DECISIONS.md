# DECISIONS.md — 决策记录

> 格式：日期 · 决策 · 理由。由负责人维护；影响数据结构、隐私、费用或发布的决策必须先问用户。

| 日期 | 决策 | 理由 |
| --- | --- | --- |
| 2026-11-06 | 比赛版用 Qoder 站点发布，不用 Vercel/Supabase | Vercel 在中国大陆无节点，`.vercel.app` 可能被屏蔽；赛后正式版再上香港服务器（见 brief） |
| 2026-11-06 | 视觉走「中性色为主 + 1 个品牌强调色」，毛玻璃只用于顶部切片栏和抽屉背板，线性图标、禁 emoji 图标 | 满屏毛玻璃卡片和 emoji 图标是 AI 模板特征 |
| 2026-11-06 | 中文用系统字体栈（PingFang SC 等），拉丁/数字自托管 Geist | 中文 webfont 数 MB；不引用境外 CDN。此为有意为之，不按「禁用系统字体」通用建议修改 |
| 2026-11-06 | TypeScript 固定 5.9 线，不用刚发布的 7.0 | typescript-eslint 8.x 与工具链对 TS 7（原生编译器）兼容性未验证，比赛期求稳 |
| 2026-11-06 | Tailwind v4 CSS-first：设计令牌写在 src/styles 的 `@theme`，不建 tailwind.config | v4 推荐方式；令牌单一来源，DESIGN.md 与 CSS 一一对应 |
| 2026-11-06 | M0 不接 shadcn CLI，组件按 DESIGN.md 手写（vaul/sonner/motion/lucide 直接用） | 避免 shadcn init 改动根配置与默认样式返工；组件数量少，手写更可控 |
| 2026-11-06 | 数据层两套实现（内存 + 站点数据库）通过同一组契约测试 | 前端不被后端阻塞；赛后换真实后端只改 src/data |
| 2026-11-06 | 坐标写入前吸附约 200m 网格、查询原点吸附约 100m 网格、界面只显示距离档位 | 即使数据被前端读到也泄露不了精确位置；防换原点三角定位 |
| 2026-11-07 | 开发改在 Claude Code 完成，Qoder 只用于最后部署一次；前端支持 local（纯静态 + 演示模式）与 site（站点数据库）两种数据模式；站点后端代码放 sites/，本地用假数据库跑契约测试 | Qoder 额度已用完；部署那一步要短、要一次成功；local 模式在任何版本的站点上都能作为静态站发布，是比赛保底 |
| 2026-11-08 | 品牌图标定为方案 A「轨道」：被切开的引力轨道 + 从缺口进入的信号橙点；成品在 design/brand/icon/final/（favicon.svg 随系统深浅色切换、各尺寸 PNG、maskable 版） | 用户选定；同时表达“切片”和“引力”，外形像字母 G，16px 仍可辨认 |
| 2026-11-08 | 用户验收 M1 后的需求变更（见 docs/CHANGES-2026-11-08.md）：半径加同城、自选位置（内置地点表，地图选点赛后）、四项导航与桌面三栏、图标提前到 M1.5-1、新增图文与视频广场（对齐小红书/Instagram/X，不做关注与私信，比赛版只保留最低限度安全措施） | 用户提出并确认；评委多用电脑打开需要桌面布局；广场让产品从“只组局”扩展到“分享 + 组局”，帖子可转成信号保持与核心玩法的连接 |
| 2026-11-08 | 性能报告只写当天日期的新文件（`GS_REPORT_DATE=<今天>` 生成 reports/perf-<日期>.md），不改不覆盖旧日期报告；perf-2026-11-06.md 已恢复为 M0 原始数字 | 用户要求；归档报告保留当时的基线，便于对比 |
| 2026-11-08 | 接受 SignalCard 元信息分隔符用 CSS 替代文本 `content: '·' / ''` 隐藏于读屏（不改为 aria-hidden 节点） | design 复核认可；主流浏览器实测无「·」，仅 iOS Safari 17.4 之前会念出，影响可接受 |
| 2026-11-08 | M1.5-1 收尾：抽屉一律实底（毛玻璃只留切片栏一处，替代 2026-11-06 的「抽屉背板毛玻璃」）；≥768 时底部抽屉与中栏左右对齐（src/components/sheet.ts，改列宽须同步）；≥1024 演示说明只在右栏、不显示顶部提示条；Qoder 站点 AI 标识预留令牌 `--site-badge-reserve`（默认 0，发布后按实际位置调）；design 低级回归 R-1 延后到 M4-1 | design 审查：毛玻璃透出标签栏文字、抽屉偏离中栏；R-1 只影响跨页键盘焦点落点，不阻塞，省一轮返工 |
| 2026-11-08 | M1.5-1 信息架构：路由 `/` 附近、`/plaza` 广场、`/messages` 消息、`/me` 我的（`/design` 保留）；代码目录 `src/app/plaza` 改名 `src/app/nearby`；三种宽度断点 <768 底部标签栏 + 右下发起 / 768–1023 左侧图标栏 / ≥1024 三栏（240·600·320）；首屏（新访客）不显示导航；定位原点状态提升到布局层，附近页与右栏位置卡共用；「发起」在 M2-2 前打开说明抽屉（马上开放 + 引导先回应附近信号）；未开发页面放占位说明，不放假数据 | 用户确认（2026-11-08）；「广场」一词留给变更 4 的图文广场；发起按钮先占位置，审查可一并看布局 |
| 2026-11-09 | 品牌名：页面以中文「引力切片」为主名；首屏与电脑左栏的品牌锁定组合加小号英文副标「GravitySlice」，手机顶栏只显示中文；浏览器标题保持「引力切片 GravitySlice」 | 用户选定（负责人建议）；中英连写在 375px 顶栏过挤，英文副标保留国际化识别又不抢主名 |
| 2026-11-09 | 切片标识：6px 色点改为自绘线条图标（lucide 规格 24 视窗 / 1.5 描边，保留各切片色），路径集中一处便于以后整套替换；不用 emoji | 用户选定（负责人建议）；lucide 无篮球/羽毛球，emoji 跨平台不一致且与 2026-11-06「禁 emoji 图标」决策冲突 |
| 2026-11-09 | M1.5-2 数据：半径加 50000（同城）；距离档位 8 档（2km+ 拆为 2-5km/5-10km/10km+）；地点表移到 src/lib/places/（8 城，Place.name 改短名、加 cityId/kind/aliases，M1 的 6 个 id 不变）；`gs.recentPlaces` 只存 placeId；演示数据加远距离组（farCount 缺省 12，5–10km 与 10–45km 各半），随近距离组一起生成 | 并入 CHANGES-2026-11-08 变更 1、2，契约 DATA.md §10；远距离组不随半径重生成，避免倒计时回跳 |
| 2026-11-09 | E2E 独占 5199 端口并每次新起 dev server（`--strictPort`，`reuseExistingServer:false`）；`DemoResult.count` 只计近距离组；「同城 = 50000」前端只在 `src/components/format.ts` 定义一处，数据层常量关联排到 M4-1 | 5173 常被其他会话的旧服务占用导致 E2E 注入失效；count 无界面消费者，按实现订正文档成本最低 |
| 2026-11-06 | 品牌强调色定为候选 A 信号橙（浅 `#C2410C` / 深 `#FB8C3C`；`--on-accent` 浅=白、深=`#0B0B0C`；焦点环 `--focus-ring` 同强调色） | 用户选定。黄昏路灯般的暖色信标，自带「限时信号」紧迫感，与暖灰底同族；浅/深双值对底达 WCAG AA（4.8:1 / 8.7:1）。全站唯一强调色，仅用于主按钮、「在线」状态点、切片指示条、焦点环。A 本就是代码默认值，选定后零改动 |

## M0 站点能力验证结论（2026-11-06，已验证）

验证站点：`GravitySlice 站点能力验证台`（sites-validation/，projectId `01a1afbe…`，siteId `01a1afbe…`）。验证完成后已按用户授权「开短窗口验证后立刻关」将访问模式从 public 切回 private，匿名访问已复验返回 401 `sites_gateway_login_required`。此站点不用于业务，仅作能力探测。

1. **站点数据库形态与查询能力（筛选/排序/分页）——可行**
   - 形态：Postgres 风格关系库，业务表建在 `app.` schema 下，通过受审的 migration 建表。DDL 受限：支持 `CREATE TABLE app.<t>`、`ALTER TABLE … ADD COLUMN`（新增列必须可空、无默认值）、普通 `CREATE INDEX`；列类型仅 `boolean/integer/bigint/text/uuid/timestamptz/jsonb`；不支持自定义函数、触发器、数组、`numeric`、`varchar(n)`、`CHECK`、生成列。日期用 `text`（存 `YYYY-MM-DD`）或 `timestamptz`，列表用 `jsonb`。
   - 查询：函数内 SDK 为 supabase 风格链式 `.select().eq().order().range(offset, offset+limit-1).limit()`，`count: 'exact'` 可拿总数。已用部署函数（匿名）+ 站点管理工具双通道验证：等值筛选、`created_at desc` 排序、offset 分页、精确计数均正常。
   - 结论：满足 DATA.md 的筛选/排序/分页需求；「约 200m 网格坐标」用 `text`/`integer` 存吸附后网格键，不存原始经纬度，天然契合隐私红线。

2. **两个未登录访客能否互读数据——公开站点可以，私有站点不行**
   - public 模式：匿名访客 A（curl）写 2 行、访客 B（Playwright）写 1 行并列出全部（visitors `pw-B/curl-A/probe-A/probe-B`，count 6），跨访客互读成立。
   - **关键约束**：匿名写入必须带同源 `Origin` 头，否则网关返回 403 `sites_gateway_origin_forbidden`（防 CSRF）；浏览器 fetch 自动带，curl 需手动补。
   - private 模式：网关对匿名请求直接 401 `sites_gateway_login_required`，页面与函数都进不去。
   - 结论：正式比赛站点若要「未登录也能发/看信号」，必须设为 public 且依赖 DATA.md 的坐标吸附+距离档位做隐私保护；不能用 private（会挡住匿名访客）。访问范围变更属红线，发布前必须先问用户。

3. **服务端逻辑与密钥——可行（密钥落地为「声明名 + 站点设置填值 + 发布门禁」）**
   - 逻辑：单个 `app` Edge Function（Deno `Deno.serve`），部署后 `runtime=edge`、`functionPublicationStatus=published`、`database_access=read_write`，可跑校验、清理等服务端逻辑；匿名访问函数成立（`/api/whoami` 返回 `{authenticated:false}`，登录态由 `requireUser` 注入）。
   - 密钥：`prepare_site.secretNames` 只声明**名字**，值只能在「站点设置」里由用户手填，函数用 `Deno.env.get` 读、绝不回传值；未填值时发布会被门禁挡下（观测到 `sites_secret_not_ready`）。本次未填真实值，故运行时注入未实测，但「代码里不存密钥」这条红线由机制保证。
   - 结论：满足需求；正式站点如需第三方密钥（如地图/AI），走 secretNames 声明，提醒用户去站点设置填值，否则发布失败。

4. **公开访问写入频率限制——小样本未见限流，平台另有配额机制（遵守红线未压测）**
   - 探测：匿名连续 20 次写入 → 20/20 全 201，单次 571–657ms，总 12.0s，未触发限流。
   - 平台层面存在 `sites_rate_limited`（临时请求频率限制）与用量配额（限时免费额度）机制，但均为平台保护，非业务级防刷。
   - 结论：平台不提供业务级「每人每分钟 N 次」限流；防刷需函数内自己做（DATA.md 已含幂等键 + 单访客单信号 + 3 个不同上报者才成信号等业务约束）。按红线未做压测，只小样本探测。
