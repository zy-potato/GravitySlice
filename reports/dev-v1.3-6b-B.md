# V1.3-6b 成员 B 开发报告：T2 第④批 `/admin/` 后台精修 + code-v1.3-6a L-1 / L-2

## 改了什么

| 位置 | 之前 | 之后 |
| --- | --- | --- |
| 数据总览 · 指标卡 | 左 3 列 6 项、右 3 列 4 项（右卡孤列「帖子转信号」）；比率口径只在悬停 `title` 里 | 左「用户」3×2（活跃一行、账号一行），右「内容与约局」2×2（每行「数量 · 它的转化」成对），`lg:grid-cols-[3fr_2fr]` 两卡行高对齐；比率口径写在卡片底部脚注，触屏也看得到 |
| 数据总览 · 趋势图 | 纵轴只标顶值，`niceMax` 把 560 顶到 1,000，7 天日活压成平线；横轴首/中/尾两端对齐但不对柱心；`<circle>` 随 viewBox 拉成椭圆；没有逐日读数 | 新增 `axisMax`（1/1.2/1.6/2/3/4/5/6/8/10×10^k，中线刻度为整数）；固定 40px 纵轴列标顶 / 中 / 0（≥1 万写「1.6万」）；横轴中间刻度按柱心或折点定位；圆点改用 HTML 层画；**悬停 / 手指横向拖动 / 聚焦后 ←→ Home End 逐日读数**，读数写进图例（色块 · 名称 · 当日值）+ 右上日期（默认「最近一天」），不弹浮层，375 宽不出界；柱图非当前日降到 35% 不透明，折线出虚线参考线 + 空心点；键盘换日 `aria-live` 念「12/2，发起 14，成局 4」，Esc 回最近一天；SVG 仍是 `role=img` + 整段摘要 |
| 数据总览 · 空 / 单点 / 今天 | 已有 | 保留并统一：全空时图区「这段时间还没有数据」、日活不足两点时说明（`admin-overview-dau-sparse`）、「今天」一行实底说明卡 |
| 数据总览 · 分布 | 8px 点、`line-strong` 细条（对比很弱）、「132 · 29%」 | 6px 切片色点（DESIGN 切片只用 6px 低饱和色点）、`text-secondary/70` 条、数量与占比分两栏等宽对齐；空分布居中说明；城市脚注贴底 |
| 数据总览 · 健康条 | 一行 flex-wrap，手机上乱折行 | `dl` 网格 2 / 3 / 5 列，标签在上、17px 等宽数值在下；5xx 偏高时危险色 + 文字「偏高」（不只靠颜色） |
| 运维与漏斗 | 失败只弹 3 秒 toast、无骨架；探针「OK / OK」；表格数字左对齐、无千分位、手机上被挤成多行并裁掉末列 | 内联错误 + 重试（`admin-ops-error`）、骨架、切区间保留旧数据降不透明度；探针「正常 / 异常」（异常危险色）；表格 `min-w-[600px]` 在卡内横向滚动、首列吸附、数字右对齐千分位、转化率另起一行次级色 |
| 外壳 | 手机横向导航切到屏外的模块时当前项看不见；副标题「最小管理后台」 | 切换后只滚导航条把当前项带进可视区（不滚整页）；导航项焦点环改内描边（不被 `overflow-x-auto` 裁掉）；徽章与电脑端同款描边；副标题「管理后台」 |
| 各页一致性 | 页标题 22 / 28 混用，宽度 3xl / 4xl / 920 / 1080 混用；机审筛选选中用强调色主按钮、「确认下架」也是强调色且无确认；精选专题「删除」无确认；机审 / 专题骨架不尊重减弱动效；举报 / 申诉加载是一行文字 | 新增 `AdminPageHeader`（h1 手机 22 / 电脑 28、13px 说明、右侧操作区）十页统一；单列页统一 `max-w-[920px]`、大屏与漏斗 1080；机审筛选改成与举报 / 申诉同款胶囊 tablist（`moderation-filter-{pending,all}`），「下架」改危险色并走 `ConfirmDialog`；专题删除走 `ConfirmDialog`；新增 `AdminStates`（`ListSkeleton` / `EmptyState`）用于举报 / 申诉 / 机审 / 专题；输入框补 `aria-label` |
| `ConfirmDialog` | `useEffect` 依赖调用方每次新建的 `onCancel`，父组件一重渲染就把焦点拽回「取消」；关闭后焦点丢到 body | 聚焦只跟 `open` 走（回调走 ref）；关闭后焦点掉回 body 时还给触发按钮（页面已自行移焦则不抢）；入场 `state-in` |
| L-1 `formatCompactCount` | 99,999,500 → 「10,000万」 | 先按一位小数取商，「万」下 ≥ 10000 升「亿」→「1亿」 |
| L-2 `Metric` testId | testId 在 `dd` 上，≥10 万时文本「12.3万123,456」 | 屏显缩写 `aria-hidden`，完整数放在带 testId 的 `sr-only` 节点里；testId 节点 textContent 始终是纯数字（实测 234,567 → `"234,567"` 过 `/^\d[\d,]*$/`），读屏念完整数，悬停 `title` 完整数 |

未改任何已有 `data-testid` / `aria-label` / 路由；新增 `admin-ops-error`、`moderation-filter-*`。无新依赖、无接口 / 契约改动。`OpsFunnelPage` 的 `onToast` 改为可选（失败改页内提示），`AdminApp` 传参不变。

## 验证

- `pnpm typecheck && pnpm lint`：通过。`pnpm test`：70 文件，1,223 过 / 11 跳（含新增 `src/admin/overviewLib.test.ts` 7 例：L-1 边界、`axisMax`、显式纵轴上限；`bundle-budget` 5/5）。
- `VITE_DATA_MODE=api pnpm build`：通过。按 index.html 静态链粗算主首包 gzip 146.72KB（< 150；本轮不碰主站，与 A 的改动同时在树里）；后台独占（静态 + 懒加载、去掉主站共用块）约 15.3KB（< 60）；`admin-*.js` 13.77KB gzip。
- `admin.spec.ts` 只在 api 档（`playwright.config.ts` 的 `api-desktop` testMatch）：Docker 已在跑，`pnpm test:e2e:api tests/e2e/admin.spec.ts`（不带短信变量）**1 过**（含 `:283` 指标卡数字断言、区间切换、`role=img`）。
- `pnpm dlx impeccable detect src/admin/`：24 文件 0 处（只跑正则规则；后台有口令门，页面级规则跑不进去）。
- 键盘与读屏脚本自测（拦截 API 假数据）：聚焦信号图念「12/4，发起 16，成局 6」，←← 到 12/2，Home 到 11/28，焦点环可见。

## 截图

`reports/2026-12-04-v1.3-6b-B/`：`before-*` / `after-*` × `{m,d}`（375×812 WebKit / 1280×800 Chromium）× `{light,dark}` × `overview`、`overview-big`（30 天、10 万级以上数，含 L-1 的「1亿」）、`overview-hover`（信号图悬停读数）、`overview-empty`、`overview-today`、`overview-error`、`overview-loading`、`funnel`、`reports`、`users`。数据由 Playwright 拦截 `/api/admin/**` 返回假数据。每张检查 `scrollWidth > clientWidth`：0 处横向溢出。

## 已知问题 / 留给 qa

- 单测新增在 `src/admin/overviewLib.test.ts`（vitest include 覆盖 `src/**/*.test.ts`），`tests/**` 未改。如 qa 想合并到 `tests/unit/admin-overview.test.ts`，可直接搬。
- `admin.spec.ts` 只断言 `admin-overview-card-signals`；建议 qa 补一条 ≥10 万的 `admin-overview-card-dau` 断言（需要后端造数，或在单测里覆盖）。
- 趋势图读数在 iOS 真机上横向拖动时依赖 `touch-action: pan-y`，模拟器里正常，未上真机。

## R2 收口（design-v1.3-6b 两条中项，只改这两处）

- `OverviewPage.tsx` 趋势图 `onPointerLeave`：只在 `pointerType === 'mouse'` 时回到「最近一天」；触屏抬手后保留刚拖到的读数（键盘 focus-visible 时鼠标移出也不打断，逻辑不变）。
- `OpsFunnelPage.tsx` 漏斗表格滚动容器：`tabIndex={0}`、`role="region"`、`aria-label="漏斗明细表，可横向滚动"`，键盘聚焦后可用方向键横向滚动；焦点环用内收 2px `--focus-ring` outline（`-outline-offset-2`），画在表格内容之上、不被卡片圆角裁掉。
- 验证：`pnpm typecheck && pnpm lint` 通过；`pnpm test` 70 文件 1,223 过 / 11 跳。低项未动，按负责人安排记入遗留。
