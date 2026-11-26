# 设计审查 · V1.1-6b R2 「我的」重组、设置中心与引力号密码登录（2026-11-26）

依据：`docs/DATA.md §39.3`、`docs/DESIGN.md §15`、`reports/frontend-v1.1-6b.md`。
素材：`reports/2026-11-26-v1.1-6b-frontend/` 68 张截图（375×812 / 1280×800 × 浅 / 深）+ `git diff HEAD -- src/app src/components src/styles index.html` 与新文件通读。按负责人要求未跑 Playwright、未另起预览。
`pnpm dlx impeccable detect src/app/settings src/app/me src/app/profile src/components/Segmented.tsx src/components/motionPreference.ts`：35 个文件，0 条告警（只做了正则扫描，依赖渲染页面的规则如 tiny-text / low-contrast 没跑到，改用截图人工核对）。

## 结论：可合并

没有阻塞问题。否决项逐条核对均未触发：新增界面没有渐变主色、发光、玻璃卡片或 emoji；强调色只用在「发起」与主按钮，分段控件与齿轮都不占强调色；数字用了 `tnum`；可点区域都不小于 44（分段 44 高、齿轮 `size-11`、复制 `min-h-11 min-w-11`、密码显隐 `size-11`、文字按钮走 `Button` 的 `h-11`、设置行 ≥48、足迹四格 ≥64）；两种主题的文字对比度都达到 AA（深色 danger 按钮 `#0b0b0c` 配 `#f87171` 约 7.6:1，浅色错误字 `#b91c1c` 配 `#f7f7f5` 约 6.2:1）；钻取页和两个分段都有空状态，足迹钻取页有错误态 + 重试。

已核对、符合要求的地方：
- 主题：`index.html` 在 head 里同步写入 `data-theme` 和两条 `theme-color`，首帧不会闪色。`:root[data-theme='dark']` 与 `:root:not([data-theme='light'])` 两处都带了对应的 `color-scheme`，原生控件会跟着变色。选「跟随系统」时两条 meta 恢复各自的原值。
- 减弱动效：CSS 全局规则、`motion-safe` / `motion-reduce` 自定义变体、`MotionConfig reducedMotion`、`useReduceMotion` / `scrollBehavior` 走的是同一套判断；`frame-range` 的滑块也补上了。
- 语义：`Segmented` 的 tablist / radiogroup、`aria-selected` / `aria-checked`、roving tabindex、方向键与 Home/End 都对；tabpanel 用 `aria-labelledby` 指向当前 tab。绑定方式单选组同样是 radiogroup。
- 名片卡：整卡链接用 `::after` 撑满可点区域，焦点环画在伪元素上；「复制」按钮 `z-[1]` 叠在上面，没有出现嵌套交互元素。
- 焦点：清除本机数据的确认面板打开时焦点先给「先不」，关闭后回到原来那一行；密码登录进入第 2 步时焦点给标题，票据过期退回第 1 步时焦点回到密码框，并且保留引力号、清空密码；字段错误用 `aria-invalid` + `aria-describedby` + `role="alert"`。
- 观感：「我的」与设置页是克制的 iOS 分组列表，这类功能页本来就该用大家熟悉的样式，不算模板味；文案口语、自然（「先不」「只对这台设备生效」「搭子和足迹只有你自己看得到」）。375 与 1280 下都没有溢出或遮挡（全页截图里底栏和「发起」浮在页面中段，是 fixed 元素被全页截图截进去的假象，单屏截图正常）。

## 阻塞问题（高）

无。

## 遗留小项（中 / 低，一行一条，记入 STATUS 遗留）

- 中｜`src/app/me/PasswordLogin.tsx:281` 配合 `src/app/me/authFields.tsx:277-286`：密码输错后只显示「引力号或密码错误」，原本的提示被替换掉，用户不知道下一步该做什么。改法：当 `passwordError` 是这一句时，在错误下面接一行次级色文字「忘了密码？可以改用下方的手机号 / 邮箱验证码登录」（或者把 `hint` 改成错误时也照常显示：`{hint ? <p id={hintId} …>{hint}</p> : null}`，同时 `describedBy` 改成同时引用两个 id）。
- 中｜`src/app/me/FootprintPage.tsx:110-121`（`/me` 摘要里的四格同理）：四个数字现在都能点，但外观和纯展示的统计格完全一样，没有任何「可点」的提示。改法：给 label 加 12px 箭头，例如 `<span className="inline-flex items-center gap-0.5 text-xs whitespace-nowrap text-text-secondary">{cell.label}<ChevronRight size={12} strokeWidth={1.5} aria-hidden /></span>`。
- 低｜`src/app/me/FootprintDetailPage.tsx:174`：一个切片都没碰过时，文案仍写「点一个切片，看在那里碰过的每一次」，但这时每一行都不能点。改法：`view.slices.length === 0 ? '还没在任何切片里碰过面，碰过之后点那个切片就能看每一次。' : '已在 … 每一次。'`。
- 低｜`src/app/me/PasswordLogin.tsx:199-209`：第 2 步的返回按钮（44 方，`items-start`）比标题首行低约 10px，在 1280 截图里能看出错位。改法：给按钮加 `-mt-2.5`，或者把 header 改成 `items-center`，并把说明文字移出与按钮同行的那个容器。
- 低｜`src/app/me/MePage.tsx:231` 与约 `:276`：名片卡上半部分和下面的「我的主页」行是两个挨着的链接，去的是同一个地址，读屏会听到两遍。改法：二选一，比如去掉卡片右上的箭头、只保留「我的主页」行作为明确入口，或者给「我的主页」行加 `tabIndex={-1} aria-hidden`（不推荐），或者干脆保留现状、只在 DESIGN 里注明是有意为之。
- 低｜`src/app/me/MePage.tsx:518-526`：加载时分段标签是「进行中」，加载完变成「进行中 N」，宽度会跳一下。改法：加载期间用占位 `进行中 –`，或者用 `tnum` 定宽的计数槽。
- 低｜`src/app/me/SystemNotifySection.tsx` 与 `src/app/settings/SettingsPage.tsx:225`：设置页里的两条 `SwitchRow`（系统通知横幅、减弱动效）没有左侧 18px 图标，和其余行不一致（DESIGN §15.4 写的是「左 18px 图标次级色」）。改法：给 `SwitchRow` 加一个可选的 `icon` 属性，分别传 `Bell`、`Gauge`（或 `Waves`）；也可以在 DESIGN 里注明开关卡片不带图标。
- 低｜`src/app/shell/AppShell.tsx`：`/me/settings`、`/me/settings/about` 和设置抽屉打开前的设置页都还浮着「发起」，在纯设置语境里有点抢戏（这是 `/me/*` 一贯的规则，不是本轮新加的）。改法：在 FAB 显示条件里加 `!pathname.startsWith('/me/settings')`。
- 低｜`src/app/settings/PasswordRow.tsx:204`：给密码管理器准备的隐藏用户名框用了 `hidden` 属性，部分管理器会忽略 `display:none` 的字段。改法：改成 `className="sr-only" tabIndex={-1} aria-hidden` 并去掉 `hidden`。
- 低｜`src/app/settings/SettingsPage.tsx:133`：「注销账号」的文字用次级色，看起来像不能点的行，其实是可以点的。改法：文字改回主文字色，危险程度交给抽屉里的确认去表达，或者整行改用 `text-danger`。
