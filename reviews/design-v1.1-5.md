# 设计审查 V1.1-5（R2）：统一搜索页、附近档内筛选、遗留复核

- 日期：2026-11-25｜审查员：design-reviewer（Opus）｜基线：相对 `93ed12c` 的 `src/app`、`src/components` 改动
- 实测：本机 `pnpm dev`（5173），Playwright 截图 375×812 WebKit 浅/深、1280×800 Chromium 浅/深，另用 375 Chromium 补键盘焦点；截图在 `/tmp/gs-v115/`（不进仓库）
- `pnpm dlx impeccable detect`（本轮 9 个文件 + `http://localhost:5173/search`）：0 条
- 横向溢出：`/search` 综合 / 帖子 / 长词 / emoji / 历史、附近筛选空态，四种配置下 `scrollWidth = clientWidth`

## 结论：可合并

没有高（阻塞）问题。DESIGN.md 否决项一条都没碰到：强调色仍只在「发起」和焦点环上，分段控件、胶囊、空态都沿用现有令牌，去掉 Logo 也不像 AI 模板页。所有点击区域实测 ≥ 44（筛选 58×44、历史单删 44×44、清空输入 44×44、广场放大镜 44×44）。浅色、深色下对比度都达到 AA。

## 本轮范围逐项结果

- **/search**：广场顶栏放大镜（`plaza-search-entry`）是中性图标钮，焦点环完整，读屏名「搜索帖子和用户」。三栏（综合 / 帖子 / 用户）、切片胶囊、「相关 / 最新」、计数「共 n 篇」（tnum）都正常。历史支持单删与「清空」，首末行圆角补齐，键盘内描边四角完整。`invalid_input` 内联提示（`aria-invalid` + `aria-describedby`，焦点回输入框）、`rate_limited` 用次级色「搜索太频繁了，稍后再试」并保留结果、空态和错误态都有「下一步」按钮。超长英文与 20 个 emoji 都没有撑破页面。←/→ 切 tab 后焦点跟随（实测落到 `search-tab-posts`）。
- **附近档内筛选**：计数「2km 内 · 匹配 1 条（共 4 条）」用了 tnum。无匹配时显示中性空态，带「清除筛选」+「发起一个」。换切片后筛选词保留，并对新结果重新过滤。按 Esc 收起后焦点回到 `nearby-filter-toggle`。输入框 17px，iOS 上不会缩放。入场用 `fade-in`，不缩放，符合全宽条规范。
- **分段控件抽取**：`SegmentedTabs` / `SegmentedRadio` 的类名和动效参数与抽取前一致。广场「发现 / 同城 / 关注」「最新 / 最热」在 375 和 1280 下观感不变，减弱动效时照旧瞬移。

## 遗留修复复核（全部已修妥）

- **design-v1.1-4 L-1**（`PrivacySettingsPage.tsx:401–423`）：首项补了 `rounded-t-card`；末项只在没有底部说明块时补 `rounded-b-card`，判断条件 `hasPolicyFooter` 正确。
- **design-v1.1-4 L-2**（`FindBySliceId.tsx:153`）：占位改成「输入昵称或引力号」。375 下实测文字宽 136，可用宽 217，不再截断。
- **design-v1.1-4 L-3**（`FindBySliceId.tsx:215–218`）：空态改为 40 圆底 + 20 图标，文案一行，层级和 `EmptyState` 一致。
- **design-v1.1-4 L-4**（`PrivacySettingsPage.tsx:438–442`）：圆点 22px，内部对勾 14px，与 DESIGN §5 一致。
- **design-v1.1-3 L-5①**（`NotificationsPanel.tsx:427–436`）：三个未选项都注入「99」徽标后，375 宽下 WebKit 与 Chromium 都是 `scrollWidth 375 = clientWidth 375`，不再横滚。
- **design-v1.1-3 L-5②**（`FindBySliceId` / `QuickReply` / `DmComposer` / `SearchPage`）：报错输入框的焦点外环改为 `--text-secondary`。实测 `0 0 0 4px rgb(102,102,102)`，对底色浅色 5.35:1、深色约 7.6:1，≥ 3:1。内侧保留 1.5px `--danger` 描边，不再是双红圈。

## 阻塞问题

无。

## 遗留小项（中 / 低，不返工）

- **中 M-1**（`SearchPage.tsx:475`）：输入框 `maxLength={40}`，但契约上限是 20 字。用户能一路输入到 40 字，提交后才看到「搜索词最多 20 字」，而且下方还留着上一个词的结果。截图里就出现了提示是长词、结果标题却是「没有找到「完全不存在的词呀」」的错位。改法：超过 20 字时在输入框下方即时提示，提交按钮不变。示例：`const over = [...normalizeSearchQuery(draft)].length > 20`，`over` 为真时直接显示 `{ kind: 'invalid', text: '搜索词最多 20 字' }`，不必等提交。或者在 `invalid` 的阻塞分支里把 `AllPanel` 的 `query` 换成「上次搜索：xx」，让人看懂下面是旧结果。
- **低 L-1**（`NearbyPage.tsx:400`）：计数行 `aria-live="polite"` 随每次按键更新，读屏用户每输入一个字就会听到一次「匹配 n 条」。可以把筛选后的计数单独放进一个 `sr-only` 节点，做约 400ms 防抖后再播报，可见文字照常实时更新。
- **低 L-2**（`NearbyPage.tsx:516`）：筛选只匹配「一句话」（note），不匹配地点。但这一点只写在 `sr-only` 的说明里，看得见界面的人输入「花坛」这类地点词会落空。可以把占位改为「按一句话筛选，如 拼单」。

## 已知且不报（负责人已登记）

- `/search` 时导航「广场」不高亮
- 三个「99+」徽标在 375 下横滚约 7px
- DESIGN.md 未补搜索规范
