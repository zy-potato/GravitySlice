# DESIGN.md — 引力切片设计规范（M0）

> 由前端维护，负责人审定；令牌实现见 `src/styles/index.css`，组件与展示页见 `/design` 路由。
> 更新日期：2026-11-07（M1：首屏、广场与各状态组件）

## 0. 设计原则

克制、精致、没有 AI 模板感。90% 以上面积是中性色；品牌强调色全站只有 1 个，只出现在主按钮、「在线」状态与切片指示条。层级靠 1px 分隔线与背景色差表达，几乎不用阴影。评委用手机打开 60 秒内能走完流程，所以一切以单手、44px、一眼可读为准。

## 1. 颜色

### 1.1 中性色（面积占比 ≥ 90%）

| 令牌 | 浅色 | 深色 | 用途 |
| --- | --- | --- | --- |
| `--bg` | `#F7F7F5` | `#0B0B0C` | 页面底色 |
| `--surface` | `#FFFFFF` | `#161618` | 列表面 / 卡片面 |
| `--subtle` | `rgba(0,0,0,.05)` | `rgba(255,255,255,.08)` | 次级按钮、输入框填充 |
| `--text` | `#111111` | `#F5F5F4` | 主文字 |
| `--text-secondary` | `#666666` | `#9C9C9C` | 次级文字（均达 AA；浅色原为 #6B6B6B，叠在 subtle 上仅 4.45:1，2026-11-07 改为 #666666：对 subtle 4.80 / bg 5.35 / surface 5.74） |
| `--line` | `rgba(0,0,0,.06)` | `rgba(255,255,255,.08)` | 分隔线 |
| `--line-strong` | `rgba(0,0,0,.12)` | `rgba(255,255,255,.16)` | 抽屉抓手、徽章描边 |
| `--overlay` | `rgba(0,0,0,.4)` | `rgba(0,0,0,.6)` | 抽屉遮罩 |
| `--glass` | `rgba(247,247,247,.72)` | `rgba(11,11,12,.72)` | 毛玻璃背板（仅两处，见 §6） |

### 1.2 品牌强调色（全站唯一）

只用于：主按钮、「在线」状态点、切片指示条。要求：避开 iOS 蓝（#007AFF 一族）与紫粉 / 蓝紫渐变等 AI 模板特征色；浅色值在 #F7F7F5 上、深色值在 #0B0B0C 上均达 WCAG AA（≥ 4.5:1）；主按钮上的 `--on-accent` 文字对比度 ≥ 4.5:1。

**已选定：A 信号橙**（用户于 2026-11-06 拍板），代码即按 A 接入。下表保留三个候选以记录决策依据与备选理由；若未来换色，只需改 `src/styles/index.css` 中 `--accent / --on-accent` 四个值（并同步 `--focus-ring`）：

| 候选 | 浅色值 | 深色值 | 理由 | 适用场景 |
| --- | --- | --- | --- | --- |
| A 信号橙（选定） | `#C2410C`（对底 4.8:1） | `#FB8C3C`（对底 8.7:1） | 黄昏路灯般的暖色信标，天然带「限时信号」的紧迫感；与暖灰底同族 | 选定方案：强调「信号 / 倒计时 / 现在下楼」的行动感 |
| B 松石绿 | `#0F766E`（5.1:1） | `#2DD4BF`（10.6:1） | 线下碰面的街道与户外，冷静克制；与社交产品惯用蓝紫 / 紫粉彻底区隔 | 若品牌想更强调「户外、健康、非交友」时选用 |
| C 琥珀金 | `#A16207`（4.6:1，贴 AA 下限） | `#EAB308`（10.3:1） | 「引力」暖光意象，友好中性；与 #F7F7F5 底色同为暖调 | 若整体想更温暖、更「咖啡馆气质」时选用；浅底余量最小，加粗文字时更稳 |

深色模式的强调色一律用更亮的变体作底、`--on-accent: #0B0B0C` 作字；浅色模式用更深的变体作底、白字。这是单一色值无法同时在近白与近黑底上达 AA 的必然结果（对比度数学上不存在这样的中间值）。

### 1.3 危险色

`--danger`：浅 `#B91C1C` / 深 `#F87171`（深色下 `--on-danger: #0B0B0C`）。只用于删除、注销、举报确认等破坏性操作。

### 1.4 切片色点

每个切片只用一个 6–8px（`size-1.5` = 6px）低饱和色点区分，**不给整块上色**。色值深浅底通用：

| 切片 | key | 色点 |
| --- | --- | --- |
| 下楼放风 | fresh-air | `#7FA3A0` |
| 咖啡 | coffee | `#9C7F63` |
| 饭搭子 | meal | `#C9A15F` |
| 篮球 | basketball | `#C4764E` |
| 羽毛球 | badminton | `#8AA878` |
| 开黑 | gaming | `#7C87A8` |

### 1.5 焦点环（键盘可访问性）

`--focus-ring`：浅 `#C2410C` / 深 `#FB8C3C`（取值与当前强调色候选 A 相同，换强调色时同步改）。所有可交互控件（Button、可点击的 GroupListItem、SliceBar tab、抽屉内的按钮与输入框）统一用工具类 `focus-ring`（index.css `@utility`）：`focus-visible` 下 2px 焦点环 + 2px `--bg` 偏移、去掉 outline。环与相邻背景对比度 ≥ 3:1（浅 4.8:1 / 深实测 8.36:1），浅色深色主题均可见；不使用 UA 默认蓝环。

## 2. 字体

- **中文**：系统字体栈 `'PingFang SC','HarmonyOS Sans SC','MiSans','Microsoft YaHei',sans-serif`。有意为之——中文 webfont 体积太大，不要改成 webfont。
- **拉丁 / 数字**：Geist。落地方式：`pnpm add geist`（npm 包自托管）。该包是 next/font 加载器、没有 `geist/dist/geist-sans/style.css`，因此改为复制包内 `dist/fonts/geist-sans/Geist-Variable.woff2`（68KB 可变字重）到 `public/fonts/`，在 `src/styles/index.css` 用 `@font-face` 声明 `font-weight: 100 900`、`font-display: swap`。**不引用 Google Fonts 等任何境外 CDN。** 若未来自托管失败，退回 `-apple-system, 'Segoe UI'` 系统栈（已在 font-sans 中保留）。
- 字体栈顺序：`'Geist Variable', -apple-system, 'Segoe UI', 'PingFang SC', 'HarmonyOS Sans SC', 'MiSans', 'Microsoft YaHei', sans-serif`——拉丁数字命中 Geist，中文逐字回退系统字体。
- **距离、倒计时、数字类信息一律 `font-variant-numeric: tabular-nums`**（工具类 `tnum`，见 index.css `@utility`），防止数字跳动抖行宽。

### 字号五档（只用这五档）

| 令牌 | 字号/行高 | 用途 |
| --- | --- | --- |
| `text-xs` | 13 / 20 | 辅助信息、元数据、徽章 |
| `text-sm` | 15 / 22 | 正文、列表行、按钮 |
| `text-base` | 17 / 26 | 强调正文、卡片主句、抽屉标题 |
| `text-lg` | 22 / 32 | 区块标题 |
| `text-xl` | 28 / 40 | 页面标题 |

字重只用 400 / 500（medium）/ 600（semibold）。行高 1.4–1.6。

## 3. 间距与圆角

- 间距取 4 的倍数：4 / 8 / 12 / 16 / 24 / 32 / 48（Tailwind 默认 spacing 即 4px 网格，直接用 `p-1`…`p-12`）。
- 圆角只有两档：`rounded-card` = 12px（列表组、卡片、按钮）；`rounded-sheet` = 20px（底部抽屉顶部两角）。徽章 / 胶囊用 `rounded-full`。
- **几乎不用阴影**：层级用 1px `--line` 分隔线 + 背景色差（bg → surface）表达。毛玻璃自带 backdrop-blur，不再加投影。

## 4. 布局

- iOS 设置页式**分组列表**（GroupList）为基本单元，不用满屏卡片网格。
- 桌面端内容居中，`max-width: 480px`；移动端全宽，左右安全边距 16px。
- 可点区域 ≥ 44×44px（按钮 `h-11`，列表行 `min-h-11`）。
- 底部留 `env(safe-area-inset-bottom)`。
- **毛玻璃（backdrop-blur）只允许两处**：顶部切片栏（SliceBar）、底部抽屉背板（Drawer.Content）。其他地方一律实底。

## 5. 图标

lucide-react，`strokeWidth={1.5}`，尺寸只用 18 / 20。**界面不用 emoji 当图标。**

## 6. 动效令牌（emil-design-eng 理念）

| 令牌 | 值 | 说明 |
| --- | --- | --- |
| 按压 | `scale(0.97)`，140ms | 所有可按压元素 `active:scale-[0.97]` |
| 入场 | `opacity 0 + scale(0.96)` 起，200ms | 不从 scale(0) 起——现实世界没有东西凭空出现 |
| 退场 | 160ms | 比入场快约 20%：用户决定时慢，系统响应时快 |
| 微交互 | 120–180ms | 颜色、hover 等 |
| 抽屉 | 进 280ms / 出 220ms | 250–300ms 区间内；vaul 运行时注入 0.5s 且未分层，工具类压不住，时长在 index.css 用更具体的 `[data-vaul-drawer][data-vaul-drawer-direction='bottom']` 选择器改写（遮罩进 200ms / 出 160ms） |
| UI 动效上限 | 300ms | 超过就不该是 UI 动效 |
| 缓动-出场类 | `--ease-soft: cubic-bezier(0.23, 1, 0.32, 1)` | 强 ease-out，内建 ease 力度太弱；入场 / 退场用它 |
| 缓动-位移类 | `--ease-strong: cubic-bezier(0.77, 0, 0.175, 1)` | 屏内移动 / 变形 |
| 缓动-抽屉 | `--ease-sheet: cubic-bezier(0.32, 0.72, 0, 1)` | iOS 式抽屉曲线 |
| 切片指示条 | motion `layoutId="slice-indicator"` 弹簧：`{ type:'spring', duration:0.4, bounce:0.12 }` | Apple 式 duration+bounce 写法；bounce 保持轻微 |
| 只动 transform / opacity | — | 不动 layout 属性；入场退场用可打断的动画而非 keyframes 重启 |
| `prefers-reduced-motion` | 全局：位移与缩放关闭，仅保留 ≤0.01ms 的透明度过渡；motion 组件用 `useReducedMotion()` 降级 | 不是全部归零，保留帮助理解的淡入淡出 |

禁止：`transition: all`（写明具体属性）、`ease-in` 出现在 UI 入场、键盘触发的动作加动画、同一元素入场退场同速。

## 7. 主题切换策略（写明）

浅色为默认；深色通过 **`prefers-color-scheme` 自动 + `[data-theme]` 手动覆盖** 双通道：

1. `:root` 定义浅色变量；
2. `@media (prefers-color-scheme: dark)` 对 `:root:not([data-theme='light'])` 生效深色变量（跟随系统）；
3. `:root[data-theme='dark']` 强制深色（/design 页右上角开关即设此属性）。

Tailwind v4 用 `@theme inline` 把语义变量映射成 `bg-bg`、`text-text-secondary` 等工具类，颜色随主题实时切换，无需 dark: 变体。动效时长令牌走 `--transition-duration-*`（生成 `duration-press` 等），缓动走 `--ease-*`（生成 `ease-soft` 等）。

## 8. 组件基线（src/components/）

| 组件 | 要点 |
| --- | --- |
| `Button` | 变体 primary（强调色）/ secondary（subtle 填充）/ text / danger；高 44px；圆角 12；按压 scale(0.97) |
| `GroupList` / `GroupListItem` | iOS 设置页式；圆角 12；行间 1px `--line` 分隔线；行高 ≥44 |
| `SliceBar` | 6 切片横向滚动 tab；6px 色点；layoutId 弹簧指示条；毛玻璃背板（两处之一） |
| `EmitDrawer`（vaul） | 圆角 20 顶部；毛玻璃背板（第二处）；3 步表单：选切片 → 一句话 + 地标 → 有效期 |
| sonner `Toaster` | 顶部居中、胶囊形（radius 999）、surface 底 + 1px line 描边、无阴影 |
| `EmptyState` | lucide 图标占插画位（不引外部图片）；文案大白话；引导按钮「发起一个」 |
| `SignalCard` | 广场列表基础样式：切片色点 + 名称、一句话、模糊地标、距离档位（约 500m）、缺几人、倒计时（tabular-nums）、演示标签、想加入按钮 |
| `DemoBadge` | 低调小徽章「演示」：13px、次级文字色、1px 描边胶囊 |
| `SignalCard`（M1 补充） | 倒计时由 `expiresAt` + 共享时钟 `useNow()` 推导（全页只有一个 1s interval，`useSyncExternalStore` 订阅）；格式按量级：<10 分钟 `还剩 m:ss` 按秒走，10–59 分钟 `还剩 N 分钟`，≥1 小时 `还剩 H 小时 M 分`，避免满屏秒表；剩余 <5 分钟转主文字色 + 500 字重（不用强调色）；`variant="row"` 放进分组列表；`showSlice={false}` 时倒计时移到一句话右侧、演示徽章移到元信息行末；不传 `onJoin` 不渲染按钮；一句话为空时主句用地标、元信息行不再重复地标。元信息行每项自带前导「·」（`.meta-item`，CSS 替代文本 `'·' / ''`，不进可访问树），整行左移 16px 并用 `clip-path` 裁掉，换行后行首的分隔符不可见；项间 sr-only「，」给读屏停顿。广场列表按共享时钟把归零的行从展示层移除（160ms 淡出，减弱动效下直接移除），换查询时整体重挂不播退场 |
| `SliceBar`（M1 补充） | WAI-ARIA tabs：`role=tablist/tab`、`aria-selected`、`aria-controls`、roving tabindex，←/→ 循环切换、Home/End 跳首尾，自动激活并滚入视野；`className` 由调用方决定圆角 / 吸顶 |
| `RadiusSwitch` | 500m / 2km / 5km 分段控件：`radiogroup` 语义 + 方向键；按钮本身 44px 高（命中区达标），选中态为上下内缩 2px 的中性胶囊（surface 底 + 1px `--line-strong` 描边），按选中下标相对容器做 `x` 平移（不用 layoutId，页面上方内容增减时胶囊随容器走、不单独动画），不占用强调色 |
| `SwitchRow` | 分组列表里整行可点的开关（`role=switch`）；开为 `--text` 轨道 + `--bg` 圆钮，关为 `--line-strong` 轨道，不用强调色 |
| `DemoBanner` | 顶部演示模式提示：surface 实底 + 1px 描边、13px 次级文字（`text-pretty`），右侧 44px 关闭按钮；视觉分隔「 · 」aria-hidden，读屏用 sr-only「：」断开；关闭记入 `gs.demoBannerClosed` |
| `LocateNoticeBar` | 定位内联提示，与 DemoBanner 同规格的一行条：图标 + 13px 次级文字 + 右侧「换个地方」（unavailable 时前面多一个「重试」）；不弹窗、不阻塞列表；地标名整体不断行；不写与按钮同义的话。四种状态：`pending`（点「进入」后权限弹窗还挂着、尚无原点）「浏览器在问能不能用你的位置。不理它也行，几秒后先看「默认地标」附近。」；`waiting`（超时、仍在等授权）「还在等定位授权，先看…附近，授权后自动切换。」，迟到的授权到达后自动切到当前位置并轻提示「已切换到你附近」（2.5 秒），迟到的拒绝切为 denied；`denied`「没拿到定位权限，先看…附近。」；`unavailable`「定位失败，先看…附近。」。回落标签本身以「附近」结尾时不再加引号和「附近」 |
| `PlacePickerDrawer` | vaul 抽屉（毛玻璃第二处的同类用法）：「用我现在的位置」+ 内置地标列表；顶部一句隐私说明（模糊到约 200 米、不显示给任何人） |
| `SignalListSkeleton` | 与 row 版 SignalCard 同高同结构的占位，`animate-pulse`（减弱动效下自动降级） |
| `AppToaster` | 上文 sonner 规格的唯一实现，广场与 /design 共用；通知区域读屏名为「通知」 |

### 8.1 页面（M1）

- **首屏 `/`（新访客）**：品牌标识 + 品牌名 + 一句话 +「怎么玩」三行分组列表（第 1 步用与切片栏同款的 6px 色点 + 名称预览六个话题）+ 底部全宽主按钮「进入」+ 一行说明（不用注册、不给定位也能看）。手机上按钮贴底（拇指区），桌面整体垂直居中。点「进入」才请求定位；进入后焦点落到广场标题（h1 `tabIndex=-1`），读屏会念出新页面。
- **广场 `/`（回访者直接进入）**：标题行（品牌名 + 位置按钮）→ 吸顶毛玻璃切片栏 → 演示提示条 / 定位失败提示 → 「2km 内 · N 条」+ 半径切换 → 信号分组列表（tabpanel）→「显示演示信号」开关 + 脚注。底部留 `safe-area + 80px` 给 Qoder 站点 AI 生成标识。
- **状态**：加载 = 骨架（权限弹窗挂着时上方配 `pending` 提示条）；空 = EmptyState（演示已隐藏 →「显示演示信号」；半径 <5km →「扩大到 5km」；否则只给文字引导），M1 不出现「发起」入口；错误（DATA §9.4 第 6 步）= 首次加载、换查询或重试失败时只显示列表区内联错误与「重试」，不弹 toast；同一查询已有列表、后台轮询失败时保留旧列表，只用 sonner 轻提示展示原因，同一句话不在同屏出现两遍。计数行「2km 内 · N 条」为 `aria-live=polite`；广场根元素是 `<main>`。开发环境可用 `?simulate=error` / `?simulate=loading` 复现错误态与骨架（生产构建不生效）。

文案规则：按钮和提示一律大白话（「想加入」「发起一个」），品牌词只出现在标题与宣传位；不用营销式空洞文案。

## 9. 明确禁止清单

- 紫粉 / 蓝紫渐变（AI 模板特征色）
- iOS 蓝 #007AFF 一族作为品牌色
- 霓虹发光边框、glow 阴影
- 玻璃卡片墙（毛玻璃只许 §4 两处）
- 大号渐变标题
- 「Hero + 三列特性卡」布局
- 每个按钮都配图标（图标只在需要处出现）
- 装饰插画（空状态用 lucide 图标即可）
- 营销式空洞文案（「赋能」「释放潜能」之类）
- Google Fonts 等境外 CDN、中文 webfont
- 4 的倍数以外的间距、五档以外的字号、400/500/600 以外的字重

## 10. 自检与质量门禁

`pnpm typecheck && pnpm lint` 通过；`npx impeccable detect src/app src/components src/styles`；Playwright 在 375×812 与 1280×800、浅色与深色下截图核对（见 reports/）。对比度抽查：文字/底 ≥ 4.5:1，大字 ≥ 3:1，强调色按 §1.2 表执行。
