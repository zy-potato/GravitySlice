# 设计审查 V1.3-4c：后台数据总览、加精、漏斗按分区、分享卡 Canvas 重绘、4b 遗留 4 项

- 日期：2026-12-03｜审查员：design-reviewer（R1）｜范围：工作区未提交 diff（任务单 4 部分）
- 怎么看的：自起 `pnpm dev:api`（5199，后端 origin 白名单端口）与 `pnpm dev`（local，5192），Playwright 截 1280×800 Chromium 浅/深、375×812 WebKit 浅/深；后台空 / 错 / 骨架 / 极值 / 切区间过渡用 route 注入，加精 PUT 一律拦截不落库；举报队列为空，列表与详情也用 route 注入。分享卡 5 种版式实际导出 PNG，用 jsQR 原尺寸与缩到 1/3（250px 宽）各解一次。`pnpm dlx impeccable detect`（正则模式）0 条。脚本 `reviews/tools/design-v134c-*.mjs`，截图与导出图 `reviews/shots-v1.3-4c/`。审查结束已关掉自起的 dev server（5173 上那个不是我起的，没动）
- 没问题的部分：数据总览去掉 Logo 不像模板。指标卡分「用户 / 内容与约局」两组，层级清楚，数字用 tnum，null 显示「—」。「今天」不画图，改为一行说明。切区间时保留旧数据并降到 60% 不透明度，不闪白。骨架和真实布局同构。三个 SVG 都有 `role=img` 和 title 摘要（「近 7 天发起信号：最高 36，最低 0，最近一天 17；其中成局…」）。375 宽没有横向溢出，深色正常。5xx 超过阈值时只标危险色，不加别的装饰。加精二次确认的初始焦点在「取消」，取消加精按危险色处理，说明写清了进审计日志。漏斗「按分区」作为分组行插在表里，读起来顺。分享卡 5 张导出图都**能扫**（全尺寸和 1/3 缩图都解出正确地址），票根缺口、虚线、二维码白底静区和中心圆点都到位，底纹 5% 不抢内容，暖纸引言块撑起了中段，无头像时的首字徽章好看。4b 遗留 4 项都到位（见文末）

## 结论：需修改（4 项高，都是一两行的改法）

## 阻塞（高）

**H-1 区间切换只有 36px 高，刷新键 40×40，不到 44px**
`src/admin/pages/OverviewPage.tsx:175`（`min-h-9`），`:90`（`h-10 w-10`）。实测三个区间按钮高 36，刷新 40×40，1280 和 375 宽都一样。后台的导航和退出都是 `min-h-11`，375 宽也是正式支持的布局，这是这一页最常点的控件。
改法：
```tsx
// :175
'focus-ring min-h-11 cursor-pointer rounded-[calc(var(--radius-card)-2px)] px-3 text-xs transition-colors duration-micro',
// :90
className="focus-ring inline-flex size-12 cursor-pointer items-center justify-center rounded-card border border-line text-text-secondary hover:bg-subtle hover:text-text disabled:cursor-default disabled:opacity-50"
```
（radiogroup 外框有 `p-0.5` 和描边，按钮 44 时外框是 48，刷新键用 `size-12` 和它齐高。）

**H-2 叠放柱的「总量」宽柱对底色对比度只有 1.32:1（浅）/ 1.62:1（深），低于图形对比度的 3:1**
`OverviewPage.tsx:395`（`fill-line-strong`），图例 `:292-296`（`muted: 'bg-line-strong'`）。实测 fill 是 `rgba(0,0,0,.12)` 叠白卡。每天的发起数和发帖数只能从这根柱子上读，读屏摘要里只有最高、最低和最近一天，所以它属于 WCAG 1.4.11 要求的有意义图形。浅色截图 `d-light-01` 里「广场」那几根灰柱几乎和卡片底色融在一起。不能直接换成 `--text-secondary` 实心：它和强调色亮度几乎相同（约 1.0:1），色弱用户就分不出两种柱。
改法：总量柱改成描边空心柱，转化柱保持实心。两种柱靠「实心 / 空心」区分，不依赖颜色。
```tsx
// :395
<rect x={x} y={CHART_H - h(total)} width={bar} height={h(total)}
  className="fill-subtle stroke-text-secondary" strokeWidth={1} vectorEffect="non-scaling-stroke" />
// :292-296 图例同步
const toneSwatch: Record<Tone, string> = {
  ink: 'bg-text',
  muted: 'border border-text-secondary bg-subtle',
  accent: 'bg-accent',
}
```
（描边 `--text-secondary` 对白卡 5.74:1，深色约 6.5:1。）

**H-3 分享卡预览的引言块会露出半行字（浅色和深色都有）**
`src/components/ShareCardSheet.tsx:593-603` `QuoteBlock`。`line-clamp` 和 `py-3` 写在同一个元素上，超出的第 4 行（个人名片）或第 5 行（纯文字帖）落在下内边距里，被切成上半截露出来。见 `m-light-share-post-text.png`（「个伴。#下楼放风 #晚霞散步 #」只露出上半截）和 `m-dark-share-profile-longname.png`。导出的 PNG 不受影响，问题只在抽屉预览里。
改法：内边距放外层，截断放内层。
```tsx
function QuoteBlock({ text, lines = 3 }: { text: string; lines?: 3 | 4 }) {
  if (!text) return null
  return (
    <div className="relative mt-4 rounded-card bg-paper py-3 pr-3 pl-6">
      <span aria-hidden className="absolute top-3.5 bottom-3.5 left-3 w-0.5 rounded-full bg-accent" />
      <p className={cx('text-sm leading-relaxed text-text text-pretty', lines === 4 ? 'line-clamp-4' : 'line-clamp-3')}>
        {text}
      </p>
    </div>
  )
}
```

**H-4 用了五档以外的字号和三档以外的字重（DESIGN §2、§9 禁止清单）**
`text-2xl`（主题里没有定义，落到 Tailwind 默认的 24px）用在 `OverviewPage.tsx:225` 指标数字和 `ShareCardSheet.tsx:572` 首字徽章。`text-[11px]` 用在 `OverviewPage.tsx:326`、`:330`（坐标轴）和 `:490`（城市备注）。导出图的 `font(700, …)` 用在 `ShareCardSheet.tsx:280`、`:285`（昵称）和 `:336`、`:341`（帖子标题）。后台其他页面和主站都没有这些值，是本轮新引入的。
改法：
```tsx
// OverviewPage.tsx:225 —— 22px 在 1280 宽三列里对千万级数字也更稳（见遗留 M-3）
<dd className="mt-1 text-lg font-semibold tracking-tight text-text tnum" data-testid={testId}>
// OverviewPage.tsx:326 / :330 / :490
text-[11px] → text-xs
// ShareCardSheet.tsx:572
text-2xl → text-xl
// ShareCardSheet.tsx:280 / :285 / :336 / :341
font(700, 44) → font(600, 44)；font(700, 40) → font(600, 40)
```

## 遗留小项（中 / 低，不阻塞）

- 中 M-1 · `OverviewPage.tsx:159-185`：用了 `role=radio`，但方向键不能切换（实测按 → 后选中项不变），三个选项又各占一个 Tab 位，不符合 radiogroup 的约定。两种改法：一是加 roving tabindex，未选中的项设 `tabIndex={-1}`，用 ←/→ 调 `onChange`；二是去掉 radio 语义，改成 `role="group"` 加按钮 `aria-pressed`
- 中 M-2 · 日活卡：HLL 只保留最近几天，近 7 天、近 30 天里 dau 大多是 null，图上只在最右边有一个 3px 的点（`d-light-01`、`m-light-01`），看起来像空图，又不显示「没有数据」。另外 `preserveAspectRatio="none"` 会把这个圆点拉成椭圆。有效点 ≤ 1 时改成一行文字，比如「日活从 12/3 开始记录 · 87」，或者在卡片标题旁注明「只保留最近 n 天」
- 中 M-3 · 指标卡在 1280 宽、千万级数字时，「12,345,678」顶到「用户」卡的右边线，「23,456,789」和右边的「345,678」几乎贴在一起（`d-light-08-big`）。H-4 降到 22px 能缓解；更稳的做法是 `formatCount` 对 ≥ 10 万的数字用「1,234.6万」这样的缩写，或者「用户」组改成 `grid-cols-2 xl:grid-cols-3`
- 中 M-4 · `FeaturePostControl.tsx:168` 的 `FeatureConfirm`：取消加精时，弹窗里两个按钮是「取消」和「取消加精」，意思打架（`d-light-14`）。传 `cancelLabel={intent?.featured ? '先不' : '保留加精'}`
- 中 M-5 · 加精弹窗确认或取消后，焦点掉到了 `<body>`（实测），键盘用户要从页面头部重新 Tab。`ConfirmDialog` 关闭时把焦点还给触发按钮：记下 `document.activeElement`，关闭时调它的 `focus()`
- 中 M-6 · `src/lib/shareCard.ts:89`、`:118`：导出图底部提示语逐字折行，把引力号从中间断开（「GS9999999 / 9 找到我」「GS90000 / 028」），5 张导出图里有 4 张这样。引力号上面的胶囊里已经有了，提示语可以不再重复：`'扫码打开主页，或在站内搜索上方引力号'` / `'扫码看帖，一键转成信号约局'`。另外，`wrapLines`（`ShareCardSheet.tsx:65`）没有做避头尾，长简介里出现了以「，准时到。」开头的一行。遇到 `，。、！？；：」）` 时把上一行最后一个字带下来
- 中 M-7 · 深色模式下，抽屉预览是深色卡，但「保存图片」导出的始终是浅色图，预览看到的和保存的不一致。可以把预览直接换成导出画布的 `toDataURL()`（加 `<img alt="分享卡片预览">`），这样所见即所得，也不用两边各维护一份版式；或者让预览容器固定用浅色令牌
- 中 M-8 · 漏斗「按分区」的「精选视频」一行显示「互动 2 (200.0%)」，转化率超过 100%：分区互动和点击的口径对不上。请 code-reviewer 核对比率的分母；界面上可以在 >100% 时显示「—」
- 中 M-9 · 错误态只有「请求失败（500）」和「重试」（`d-light-06`），没说接下来该怎么办。`OverviewPage.tsx:48` 对非 4xx 统一改成「数据总览没加载出来，点重试；一直失败先去「运维与漏斗」看健康状态」
- 低 · 空图表：中间那条网格线正好穿过「这段时间还没有数据」，像删除线；纵轴顶上还显示一个「1」。给提示文字加 `bg-surface px-2`，数据为空时不显示纵轴刻度
- 低 · `formatRate` 对非 0 的极小值显示「0.0%」（10 / 80 万）。< 0.1% 时显示「<0.1%」
- 低 · `ShareCardSheet.tsx:676` 关闭键 40×40（V1.3-1 遗留），这次重写这个文件可以顺手改成 `size-11`；`:777` 外层 div 的 `aria-label` 没有 role，读屏会忽略，内层 svg 已经是 `role=img`，删掉外层这个即可
- 低 · `FeaturePostControl.tsx:129` 的输入框是 `min-h-10`（沿用后台表单的写法），可以统一成 `min-h-11`
- 低 · 后台两个区间切换的选中态不一致：数据总览用 subtle 底，漏斗页沿用了强调色主按钮。建议漏斗页也改成数据总览的样式，强调色留给真正的主操作。图表的「成局 / 转信号」用强调色在 DESIGN §1.2 白名单之外；后台已有先例，如果要保留，请前端在 §1.2 补一条「后台图表的转化系列」例外
- 低 · 隐私页从「隐藏关注列表」开关拉起登录时，抽屉文案写的是「可设置谁能给你发消息请求」，和点的开关对不上。由开关触发时换成通用的「升级后可调整主页与搜索隐私」
- 低 · 骨架是 `aria-hidden`，首次加载时读屏什么都不念。在骨架外层加 `aria-busy` 和一句 sr-only 的「正在加载数据总览」

## 4b 遗留 4 项核对

- 隐私页游客引导：已改成和上方同款的 secondary 按钮「登录正式账号」，122×44，单独占一行，不再孤零零。点置灰的开关或私信单选会拉起升级抽屉（实测 dialog=1），光标也变成 pointer。✓
- 热榜「新」：前 10 名最多挂 3 个「新」（`capNewBadges`）。「热」是描边加主文字色加粗，「新」是浅描边加次级色，375 浅色下能分开（`m-light-4b-search-explore`）。✓
- 编辑抽屉分区提示行：`PostEditSheet.tsx:413-421` 和发帖抽屉口径一致，报错时换成 FieldError。只看了代码，游客没有自己的帖子，没截图。✓
- 搜索联想读屏语义：输入框 `role=combobox`、`aria-expanded`、`aria-controls`、`aria-activedescendant` 都随 ↑↓ 正确变化，列表是 `listbox` 加 `option`，`aria-selected` 正确，另有 live 区念「1 条联想，可用上下键选择」，选项名带「，最近搜索」。按下选项不会抢走输入框焦点。✓

## 复审（2026-12-03，只核对 H-1 到 H-4）

结论：**通过（可合并）**

- 怎么看的：重新起了 `pnpm dev:api`（5199），用 `reviews/tools/design-v134c-recheck.mjs` 重截 1280 浅色和深色、375 浅色的后台，以及 375 浅色和深色的分享卡预览，截图前缀 `recheck-`。截完已关掉 dev server。
- H-1 已修：三个区间按钮实测 50/63/73 × **44**，刷新键 **48×48**（`OverviewPage.tsx:189`、`:90`），1280 和 375 宽都一样。顺手改的方向键也确认了：选中项 `tabIndex=0`，其余 `-1`；焦点在「近 7 天」时按 →，焦点和 `aria-checked` 都移到「近 30 天」，数据跟着切换。
- H-2 已修：总量柱改成 `fill-subtle stroke-text-secondary`（`:414`），实测描边浅色 `#666666`（对白卡 5.74:1），深色 `#9C9C9C`。图例改成空心圈（`:308`），和实心的强调色柱一眼就能分开（`recheck-d-light-overview.png`）。
- H-3 已修：`QuoteBlock` 外层管内边距，内层 `<p>` 负责截断（`ShareCardSheet.tsx:593-608`）。浅色和深色、纯文字帖和长简介两种情况都实测过：文字底边离色块底边正好 12px（等于 `py-3`），不再露出半行（`recheck-m-dark-share-post-text.png`）。
- H-4 已修：数据总览里实际渲染的字号只剩 13 / 15 / 22px（16px 只出现在没有直接文字的容器上，是继承来的默认值）。`text-2xl` 和 `text-[11px]` 已清掉，首字徽章改成 `text-xl`，导出画布里已经没有 `font(700, …)`。
- 顺手修的中项也看过了：M-2 日活改成一行字「日活从 12/3 开始记录 · 90」；M-4 取消键改成「先不 / 保留加精」（`FeaturePostControl.tsx:194`）；M-5 关闭后用 rAF 把焦点还给触发按钮（`:43`、`:93`）；M-6 提示语不再重复引力号（`shareCard.ts:90`、`:119`），预览里也不再断行。遗留小项里这几条可以划掉。M-6 的避头尾这次没有核对，留在遗留里。
