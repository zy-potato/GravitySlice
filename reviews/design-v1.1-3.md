# 设计审查 · V1.1-3 文字私信、消息请求梯度与 V1.1-2 遗留修复（R2）

- 审查人：design-reviewer｜日期：2026-11-25｜依据：`docs/DESIGN.md` §0–§12、`docs/DATA.md` §35.5、`reviews/design-v1.1-2.md`
- 范围：`/messages` 三分段（私信 | 互动通知 | 接头房间）、「私信」收件箱与「消息请求」列表、对话详情 `/dm/:conversationId` 与 `/dm/peer/:targetId`、`/u/:sliceId`「私信」入口、主导航未读口径，以及 `reviews/design-v1.1-2.md` M-1~M-3 / L-1~L-7 修复核对
- 实测：本地自启隔离 Vite dev server（`localhost:5188`），Playwright 自编脚本实测 **375×812 WebKit 浅 / 深**、**768×1024 Chromium 平板图标栏 浅 / 深**、**1280×800 Chromium 浅 / 深** 与 `prefers-reduced-motion: reduce`，走完游客引导 → 升级正式账号 → 陌生人请求拦截（链接 / >200 字）→ 1 条锁定 → 删会话 → 收件人「消息请求」列表 / 详情横幅 4 键 → 回复升档 → 互关与超长串消息 → 发纯文字帖触发互动通知 → 楼层直达与免打扰全流程；全流程控制台 0 error / 0 pageerror，临时脚本与 `/tmp` 截图已全部清理。

## 结论：通过（可合并）

没有高（阻塞）问题。

- **视觉克制与品牌一致性**：全站维持 ≥90% 中性色，`--accent`（`#C2410C` / `#FB8C3C`）仅用于全局「发起」、他人主页未关注时的主操作「关注」与可聚焦环；`/messages` 三分段滑块（`bg-subtle` 槽 + `bg-surface` / `--line-strong` 滑块）与广场三流切换完全一致；`UnreadBadge`（`--text` 底、`--bg` 字）与「消息请求」入口计数胶囊均保持高对比中性实底。
- **分段、列表与对话详情排版**：
  - 375×812 下「私信 | 互动通知 | 接头房间」在**「私信」与「互动通知」同时挂 `99+` 徽标**时实测 `tablist scrollWidth = 343 = clientWidth`，三项等宽 `113×44px`、无折行、无裁切；键盘 `ArrowLeft/ArrowRight` 焦点环四边完整。
  - `/dm/*` 手机端隐藏底部标签栏与悬浮「发起」钮（DOM 计数 0），768 / 1280 保持侧栏且「消息」项带 `aria-current="page"`；收件人请求横幅 `dm-request-banner` 四键（「忽略 / 删除 / 举报 / 拉黑」）375 宽下实测均 `80×44px`、单行齐平无裁切；120 字符无空格连续串无横向溢出（`scrollWidth = clientWidth`）。
  - 主导航徽标仅计入 `notificationUnread.total + dmUnread.normal`；收到陌生人消息请求时实测主导航红点数量为 0。
  - `/u/:sliceId`「私信」按钮为 `secondary`（152×44px），不抢未关注时的 `primary`「关注」及全局「发起」；游客点击弹出含私信说明的 `AuthDrawer`。
- **触控热区、无障碍与动效**：`dm-back` / `dm-more` / `dm-row-delete`（44×44）、`dm-requests-entry`（min-h 48）、`dm-input` / `dm-send`（44 高）、行内操作与删除确认胶囊（`h-8` + `after:-inset-y-1.5` = 44 高）均达标；`prefers-reduced-motion: reduce` 实测过渡时长 `0.01ms`、滑块取消弹性动画。
- **空态 / 加载态 / 错态**：游客引导卡、注销冷静期提示、无私信 / 无请求空态、对话加载骨架、不存在 / 拉黑后的中性不可见态（「暂时看不到这段私信」，无「拉黑」泄露）均符合规范。

### `reviews/design-v1.1-2.md` 遗留修复核对

- **M-1 已修妥**（`src/app/messages/NotificationRow.tsx:121–145`）：实测纯文字帖通知右侧缩略图在 `--paper`（`#ECEBE6`）底上显示正文前 4 字（如「江风吹过」），无通用图标重复排列。
- **M-2 已修妥**（`src/app/messages/NotificationsPanel.tsx:405, 427`）：375×812 下所有未选中项同时挂 1 位数未读徽标时实测 `scrollWidth = 375 = clientWidth`，四项完整放入不裁切（若三项同时为 2 位数徽标如 `12` 则延展至 392px 横向滚动，见下方小项）。
- **M-3 已修妥**（`src/app/messages/NotificationsPanel.tsx:427`）：筛选按钮改为 `focus-ring-inset`，375 实测 2px 内描边四边完整不被父级 `overflow-x-auto` 裁切。
- **L-1~L-6 已修妥**：`MessagesPage.tsx:121` 按 `muted > 0` 切换 `Bell` / `BellOff`；`NotificationSettingsSheet.tsx:109` 与 `SwitchRow.tsx` 为四行补齐「开了不提醒、不算红点」`hint` 与 `aria-describedby`，`savingGroups` 按分组单独禁用不吞并其他开关操作；`PostComments.tsx:116` 目标行使用 `mx-0 px-2`，375 实测与上方「说点什么」输入条左右边缘齐平；`FindBySliceId.tsx:81`、`NotificationRow.tsx:425`、`DmRoomPage.tsx:960` 报错输入框聚焦环改用 `focus-visible:ring-line-strong!`，消除双红圈；`NotificationRow.tsx:103–111` 聚合叠放后枚头像 `opacity-70` + 前枚 `ring-2 ring-surface`，层次清晰。
- **L-7 实测通过**（`src/app/shell/AppShell.tsx:54`）：768×1024 平板图标栏浅 / 深色实测 `UnreadBadge`（`overlay`）与图标以 2px `--bg` 环清晰分离：1–2 位数时完全落在 64px 按钮范围内（`left: 42, right: 62` ⊆ `8..72`）；`99+`（35px 宽）时右缘超出 `w-16` 按钮底色 5px（`right: 77`），仍处于 80px 侧栏以内、未碰 1px 分隔线且不遮挡下方「消息」文字。

## 阻塞问题（高）

无。

## 遗留小项（中 / 低）

### 中

- **M-1 `DmRoomPage` 头部关系徽章被 `<h1 className="flex-1">` 推离代号，且加载前后 `<h1>` 节点不一致**（`src/app/messages/DmRoomPage.tsx:507–532`）
  - **实测现象**：`509` 行 `<h1 className="min-w-0 flex-1">` 占满中部剩余空间，导致 `RelationBadges`（「互关」/「搭子」）与 `DemoBadge` 被推到最右贴近「更多」图标；1280×800 实测 `dm-peer-link` 右缘与 `MutualBadge` 左缘相距 **237px**，视觉上与对方昵称脱节。同时 `loading` 与 `ready` 分支分别渲染不同 `<h1>`，若跨页加载未完成时外壳先聚焦 `h1`，就绪后可能丢失标题焦点（`MeetRoomPage.tsx:225–249` 已采用同一套共享容器规避此问题）。
  - **建议改法**：外层 `<div className="flex min-w-0 flex-1 items-center gap-2">` 保留 `flex-1`，`<h1>` 改为 `min-w-0`（参考 `MeetRoomPage`），并保持单一常驻 `<h1>` 节点。

### 低

- **L-1 `DmConversationRow` 与 `NotificationRow` 整行链接 `::after` 内描边焦点环在首末行四角被圆角裁切**（`src/app/messages/DmListPanel.tsx:383, 557–560`、`src/app/messages/NotificationRow.tsx:224–226`）：`ul` 容器带 `overflow-hidden rounded-card`，而 `Link::after` 未沿用首末行 12px 圆角（`index.css:255` 的规则仅覆盖 `.focus-ring-inset` 直接子节点），键盘聚焦首行或末行时外侧 4 个弧角轻微被切平。可为首末行 `after` 补 `group-first/row:after:rounded-t-card group-last/row:after:rounded-b-card`。
- **L-2 `DmComposer` 底部报错 / 计数栏始终占据 8px 垂直间距**（`src/app/messages/DmRoomPage.tsx:933, 980–1005`）：未输入文字且无错误时该行高度为 0（计数设为 `sr-only`），但父容器 `gap-2` 仍在其上方多出 8px 空白，导致输入区实测上距 12px、下距 20px 略显沉底。建议仅在 `displayError || length > 0` 时渲染该视觉行。
- **L-3 `DmConversationRow` 标题行未折行，极窄屏多徽章叠加时昵称可压缩空间偏小**（`src/app/messages/DmListPanel.tsx:551–576`）：若某对话同时存在「搭子」「互关」「演示」「待回复」及时间戳，375 宽单行布局会把昵称截断得较短。可参考 `FollowListPage` / `PostComments` 给姓名加 `min-w-[3.5em]` 并允许行内 `flex-wrap`。
- **L-4 收件人请求横幅触发「删除」时说明文案与实际静默策略略微偏差**（`src/components/SafetySheet.tsx:219`）：共用删除视图固定写「若对方再发消息，对话会重新出现」，但按 `DATA.md §35.3` 收件人删除 `request` 会同步设置 `ignoredByRecipientAt`，阻止对方继续发第 2 条。建议在 `request` 场景下调整或精简该句说明。
- **L-5 通知筛选条与报错焦点环微项补充**：① 375 宽 `notification-filters` 在三个未选中项同时出现 2 位数徽标（如 `12`）时 `scrollWidth = 392 > 375` 会进入无提示横向滚动（1 位数时完全放下）；② `FindBySliceId` / `QuickReply` / `DmComposer` 报错输入聚焦环改为 `--line-strong`（浅色 12% / 深色 16%）后消除了双红圈，但外环对比度低于 3:1，主要依赖 1.5px `--danger` 内描边标识聚焦。
