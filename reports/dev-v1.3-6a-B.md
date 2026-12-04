# V1.3-6a 成员 B 开发报告：T3 第②批精修（广场 + 搜索）+ T4 design-v1.3-4c 遗留

## 改动点（前 → 后）
| 位置 | 前 | 后 |
| --- | --- | --- |
| 广场 / 搜索帖子栏的分区筛选（≥768） | 7 个胶囊换行，1280 宽「约局返图」单独掉到第二行（`before-d-light-plaza`） | 等宽格：中栏 568 宽 7 列一行，1024–1279 的 432 宽 4 + 3 两行（`after-d-light-plaza`、`after-d1100-light-plaza`，实测每格 102×44 / 76×44，无截字）。手机仍横滑；发帖 / 编辑抽屉不变 |
| 帖子卡片话题 | `text-[11px]` 胶囊底（五档字号以外，卡片多一层底色） | 一行 13px 次级色 `#话题`，各自截断（DESIGN §8.2 补记） |
| 精选专题条计数 | `text-[11px]` | `text-xs` |
| 搜索：话题筛选 | 单独一行，取消键只有 16×16 | 并入「相关 / 最新」那一行；整颗 32 高胶囊就是取消按钮，命中区 44 高，焦点环画在胶囊上（`after-m-light-search-tag`） |
| 搜索：话题无结果 | 「没有找到相关帖子」+「发起一个」 | 「还没有带 #xx 的帖子」+ 次级「去掉话题再搜」+ 文字「发起一个」 |
| 搜索：联想键盘高亮 | 贴边整高 2px 描边，被卡片圆角裁成弯括号 | `--subtle` 底 + 收进行内的 2px 圆头短竖条（`after-m-light-search-suggest`） |
| 搜索：热榜骨架 | 一条 4px 圆角灰条 + 一整块空卡，不呼吸 | 与榜单同结构（区头 + 名次与两行字的 5 行），`motion-safe:animate-pulse` |
| 搜索：热榜名次 / 风向 | 前三名只换颜色；「升温中」只靠字重 | 前三名 600 字重；「升温中」前加 14px `TrendingUp` |
| 后台指标卡 | `12,345,678` 顶到卡片右边线 | `formatCompactCount`：≥10 万缩写「万」、≥1 亿缩写「亿」（`1,234.6万`），悬停 `title` 与读屏念完整数（`after-d-light-admin-overview-big`）；`formatCount` 不变，单测不动 |
| 后台漏斗区间 | 三个 Button，选中用强调色主按钮 | 抽出 `src/admin/components/RangeSwitch.tsx`，数据总览与漏斗共用（subtle 选中、44 高、radiogroup + roving tabindex + 方向键，实测 → 后焦点与 `aria-checked` 同步移动） |
| 后台输入框 | 精选专题、机审备注 `min-h-10` | `min-h-11`（与 4c 低项「统一 44」一致） |
| 隐私页 | 点「隐藏关注列表」等开关拉起的登录抽屉说「可设置谁能给你发消息请求」 | 按入口给文案：私信请求入口不变；主页与搜索隐私的三个开关和「登录正式账号」说「可调整主页与搜索隐私」（实测 375 浅 / 1280 深均命中） |
| DESIGN.md | — | §1.2 补「后台图表转化系列」强调色例外与后台选中态口径；§8.2 话题；§11.4 分区筛选等宽格；§13.1 搜索精修 |

design-v1.3-4c 其余低项核对：空图表提示加底、纵轴 0 时不显刻度、`formatRate` <0.1%、骨架 `aria-busy` + sr-only、M-9 错误文案、M-1 方向键均已在 4c 收口，本轮无需再改；M-8 >100% 已显示「—」（后端口径留 `V-AgentReviewer`）。

## 文件清单
`src/app/plaza/{PlazaFilters,PostCard,PlazaPage}.tsx`、`src/app/search/{SearchPage,SearchExplore}.tsx`、`src/app/me/PrivacySettingsPage.tsx`（只改登录抽屉文案逻辑，A 的 SheetRoot 改动保留）、`src/admin/{overviewLib.ts,components/RangeSwitch.tsx(新),pages/OverviewPage.tsx,pages/OpsFunnelPage.tsx,pages/CollectionAdminPage.tsx,pages/ModerationQueuePage.tsx}`、`docs/DESIGN.md`。未改任何 `data-testid` / `aria-label` / 路由（只新增 `admin-funnel-range-{7,14,30}`）；「引力精选」频道里卡片的「精选」角标本想去重，`plaza-category.spec` 断言每张都有，保留。

## 首包
`VITE_DATA_MODE=api vite build`，按 index.html 入口与 modulepreload 合计 JS gzip **146.68KB**（A 交付后 146.43KB，+0.25KB）。`bundle-budget` 单测 5/5 通过（含 `/admin/` < 60KB）。

## 截图
`reports/2026-12-03-v1.3-6a-B/`：`before-*` / `after-*` × `{m-light,m-dark}`（375×812 WebKit）`{d-light,d-dark}`（1280×800 Chromium）× 广场（同城 / 发现滚动 / 精选 / 关注空 / 错误）与搜索（探索 / 综合 / 帖子 / 历史 / 联想 / 话题 / 无结果）；另有 `after-d1100-light-plaza`、`after-*-admin-{overview-big,funnel}`、`after-*-privacy-switch-login`。脚本每张都检查 `scrollWidth > clientWidth`，0 处横向溢出。
