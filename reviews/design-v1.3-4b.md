# 设计审查 V1.3-4b：广场四频道与分区、搜索探索页、游客只读、附近置顶卡懒加载

- 日期：2026-12-03｜审查员：design-reviewer｜范围：工作区未提交的 diff（任务单列的 5 项）
- 怎么看的：本机 local 模式 dev（5183 端口；5173 上的实例是 api 模式，没有后端，登录走不通），用 Playwright 截了 375×812 WebKit 浅色和深色、1280×800 Chromium 浅色，另外实测了尺寸、计算样式和对比度；`pnpm dlx impeccable detect`（正则模式）0 条。截图在 `reviews/shots-v1.3-4b/`
- 没问题的部分：375 宽下各页都没有横向溢出；四个频道每格 85×44，「引力精选」不截字；分区胶囊 44 高，手机上横滑，露出半个胶囊提示还有；精选角标用中性 MediaBadge，读屏名里有「引力精选」；发帖抽屉的分区提示和就地报错正常（错误用 `role=alert`，焦点回到选中的胶囊）；游客点「免打扰」或右栏评论框会直接拉起登录，抽屉标题说清了原因；深色下对比度都达标；页面去掉 Logo 也不像模板

## 结论：需修改（3 项高，都是一两行的改动）

## 阻塞（高）

**H-1 电脑和平板宽度下，分区胶囊被截掉，最后一项鼠标点不到**
`src/app/plaza/PlazaFilters.tsx:46`。1280 宽中栏实测 `scrollWidth 693 > clientWidth 600`，「约局返图」只露出一条边（见 `d-light-02`），鼠标滚轮又不能横滑。464 / 600 宽一样。搜索页帖子栏 `SearchPage.tsx:1033` 用的是同一个组件，同样会截。
改法：两处都加上组件已有的 `wrap`（≥768 换行，手机仍横滑）。
```tsx
<CategoryChips value={value.category} onChange={(category) => onChange({ category })} wrap />
<CategoryChips value={category} onChange={onCategory} label="内容分区" testId="search-post-categories" wrap />
```

**H-2 热榜的「热」和风向的「升温中」用了强调色，超出 DESIGN §1.2 的白名单；浅色下有一处对比度不达标**
`src/app/search/SearchExplore.tsx:24-27`、`:144`。DESIGN §1.2 只允许强调色出现在主按钮、「在线」和切片指示条。现在 375 首屏一次出现 3 个「热」和 5 个「升温中」（`m-light-06b`）。「热」还是 11px，在五档字号之外（§9）。话题胶囊本身是 subtle 底，徽标再叠一层 subtle 后，浅色实测 #C2410C 对 #DFDFDD 只有 **3.88:1**，悬停时 3.77:1，都低于 AA 的 4.5:1（api 模式才有话题数据）。
改法：「热」「新」都改成中性色，靠字重和描边区分；「升温中」同样只用字重。
```tsx
'inline-flex h-5 shrink-0 items-center rounded-full border px-1.5 text-xs leading-none',
badge === 'hot' ? 'border-line-strong font-medium text-text' : 'border-line text-text-secondary',
// :144
<span className={cx('text-xs', item.trend === 'rising' ? 'font-medium text-text' : 'text-text-secondary')}>
```
（如果负责人一定要保留强调色：只给「热」用，同时改成 13px、去掉 `bg-subtle`，并由前端在 DESIGN §1.2 补上这一条例外。「升温中」仍按上面改成中性色。）

**H-3 「引力精选」专题条的胶囊只有 36px 高**
`src/app/plaza/PlazaPage.tsx:402`，`min-h-9` 不到 44px 的触控下限。本轮把它挪成了引力精选频道的入口，所以算在本轮范围内；api 模式才出现。
改法：把 `min-h-9` 改成 `min-h-11`（`py-1.5` 可以去掉）。

## 遗留小项（中 / 低，不阻塞）

- 中 · `PrivacySettingsPage.tsx:531`：游客的「登录」被挤到第二行靠左，13px 次级色，看起来像一行孤零零的字（`m-light-10`）。另外点置灰的开关没有任何反馈。改成和上方「升级正式账号」同款的 secondary 按钮，或者点开关时也拉起登录。
- 中 · `NearbyPage.tsx:200`：置顶卡懒加载的占位 `h-36` 是 144px，实际卡片约 176px（`m-light-13`），首次加载下面的列表会跳 32px。把占位改成 `h-44`。
- 低 · `ChunkErrorBoundary.tsx:612`：「这一块没加载出来」没说是哪一块。用户这时看不到自己的信号，也没法续时或结束。建议改成可以传入文案，附近页传「我发起的信号没加载出来」。
- 低 · 热榜在 local 模式下第 4–10 名全挂「新」，标记看不出区别。可以在榜单里只给前 10 名中最新的 3 条挂「新」，或者数据层收紧口径（要负责人定）。
- 低 · `PostEditSheet.tsx`：分区下面没有提示行（发帖抽屉有）。选「约局返图」或「精选视频」时，要到保存才知道有门槛。补上和发帖抽屉一样的提示。
- 低 · `SearchSuggestions` 是一组按钮，没有用 combobox / listbox 语义，读屏不知道有联想出现。可以加一个 `aria-live` 念「n 条联想」。

## 复审（2026-12-03，只核对 H-1 到 H-3 的 diff；按要求没有重新截图）

结论：**通过（可合并）**

- H-1 已修：`PlazaFilters.tsx:46` 和 `SearchPage.tsx:1033` 都加了 `wrap`，组件在 `PlazaFilters.tsx:417` 让 ≥768 换行，手机上照旧横滑。
- H-2 已修：`SearchExplore.tsx:24-26` 的「热」改成 `border-line-strong font-medium text-text`，「新」改成 `border-line text-text-secondary`，字号 `text-xs`，去掉了 subtle 底；`:159` 的「升温中」改成 `font-medium text-text`。文件里已经不用 `accent` 和 11px。对比度按公式重算（这次没截图实测）：浅色「新」在话题胶囊底上 4.81:1，在帖子行的悬停底上 5.13:1；「热」用主文字色，远超 AA。
- H-3 已修：`PlazaPage.tsx:405` 改成 `min-h-11`，去掉了 `py-1.5`。
- 顺手修的两条也确认了：置顶卡占位改成 `h-44`（`NearbyPage.tsx:343`），inline 降级文案改成「我发起的信号没加载出来」（`ChunkErrorBoundary` 的 `label`）。遗留小项里这两条可以划掉。
