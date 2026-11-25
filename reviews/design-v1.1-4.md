# 设计审查 · V1.1-4 隐私与安全中心、昵称搜索与 V1.1-3 遗留修复（R2）

- 审查人：design-reviewer｜日期：2026-11-25｜依据：`docs/DESIGN.md` §0–§12、`docs/DATA.md` §36.4、`reviews/design-v1.1-3.md`
- 范围：`/me`「隐私与安全」入口与「按昵称或引力号找人」、`/me/privacy` 三分组（私信请求策略、主页与搜索隐私、黑名单与解除拉黑抽屉）、他人主页与 `/u/:sliceId/follows` 隐藏关注/粉丝列表态、拉黑抽屉新版文案，以及 `reviews/design-v1.1-3.md` M-1 / L-1~L-4 修复核对
- 实测：本地自启隔离 Vite dev server（`localhost:5189`，测毕关闭），Playwright 脚本实测 **375×812 WebKit 浅 / 深**、**768×1024 Chromium 浅 / 深**、**1280×800 Chromium 浅 / 深** 与 `prefers-reduced-motion: reduce`，完整走通游客隐私页引导 → 升级正式账号 → 私信请求三档单选键盘切换 → 隐私开关 → 昵称搜索（空报错 / 空态 / 结果列表 / 引力号小写直跳）→ 他人主页与关系列表隐藏态 → 拉黑新版文案 → 黑名单查看与二次确认解除（含抽屉关闭焦点归还）→ `DmRoomPage` / `DmListPanel` / `NotificationRow` 遗留修复核对；全场景 0 console error / 0 pageerror，`/tmp` 临时脚本与截图已全部清理。

## 结论：通过（可合并）

没有高（阻塞）问题。

- **视觉克制与品牌一致性**：全站维持 ≥90% 中性色，`--accent`（信号橙）未扩散到隐私设置、单选圆点、隐私开关或解除拉黑操作；`/me/privacy` 采用 iOS 分组列表结构，单选圆点与 `SwitchRow` 均走 `--text` / `--bg` 高对比中性态，`UnblockConfirmSheet` 确认钮使用中性反白主动作（`bg-text text-bg`）而非危险色，语义克制准确。
- **核心流程与多端布局**：
  - `/me`「隐私与安全」入口（`66px` 高）与「按昵称或引力号找人」在 375 / 768 / 1280 浅深色均无横向溢出（`scrollWidth = clientWidth`）；空输入内联危险色提示并聚焦回输入框，昵称搜索结果行（`68px` 高、`rounded-b-card` 底角焦点环）与清空按钮（`44px` 高）均达标，小写引力号自动规范化直跳 `/u/<大写>`。
  - `/me/privacy` 在 `/me` 导航高亮延续正常，`AppToaster` 已纳入 `/me/privacy`（≥768 顶距 `88px` 不压 56px 吸顶页头）；游客态三档单选 `opacity-50` + `aria-disabled` 并提供「升级正式账号」次级入口；正式账号态支持 `ArrowUp`/`ArrowDown` 键盘切换与即时落盘；黑名单行（`40px` 头像 + 昵称 + 引力号 + 拉黑时间 + `44px` 高「解除拉黑」次级钮）排版紧凑清晰，`UnblockConfirmSheet` 关闭后焦点准确归还至 `privacy-blacklist-heading`。
  - 他人主页隐藏关注/粉丝列表态保留三项计数数字（纯 `div` 不可点）并在分隔线下展示带 14px `Lock` 的「对方已隐藏关注和粉丝列表」；`/u/:sliceId/follows` 展示中性锁图标空态与「返回主页」次级按钮。
  - 拉黑抽屉新版文案在 `local` 模式完整呈现（菜单「后续可在隐私与安全中解除」、确认页「后续可在「我的 → 隐私与安全」中解除；已清空的关注、搭子和私信不会恢复」），深浅色层次分明。
- **触控热区、无障碍与动效**：`privacy-back`（44×44）、三档单选行（68–69 高）、`privacy-upgrade-trigger`（44 高）、两个 `SwitchRow`（88–89 高）、`privacy-unblock-trigger`（44 高）、`me-find-clear`（44 高）全部满足 ≥44px；`prefers-reduced-motion: reduce` 实测过渡时长压至 `0.01ms`（`1e-05s`）。

### `reviews/design-v1.1-3.md` 遗留修复核对

- **M-1 已修妥**（`src/app/messages/DmRoomPage.tsx:507–534`）：改为外层 `flex-1` + 单一常驻 `<h1>`（去掉 `flex-1`），375 / 768 / 1280 实测 `dm-peer-link` 右缘与 `MutualBadge` 左缘间距均为 **8px**（原 237px），且页面仅存在单一 `<h1>` 节点。
- **L-1 已修妥**（`src/app/messages/DmListPanel.tsx:548, 560`、`src/app/messages/NotificationRow.tsx:211, 225`）：首末行 `Link::after` 实测 `border-radius: 12px`，键盘内描边焦点环四角完整不被父容器裁切。
- **L-2 已修妥**（`src/app/messages/DmRoomPage.tsx:886, 987`）：空闲态不渲染底部提示行，输入区实测底距 `12px` 与顶距对称（原 `20px`）。
- **L-3 已修妥**（`src/app/messages/DmListPanel.tsx:553–558`）：标题行已改为 `flex-wrap` 且昵称设 `min-w-[3.5em]`，极窄屏多徽章叠加时不再过度压缩昵称。
- **L-4 已修妥**（`src/components/SafetySheet.tsx:226–228`、`src/app/messages/DmRoomPage.tsx:555`）：请求态删除说明实测已改为「只清空你这边的记录，对方不会收到通知，且仍无法继续发送第二条消息请求。」。

## 阻塞问题（高）

无。

## 遗留小项（中 / 低）

### 中

无。

### 低

- **L-1 `/me/privacy` 私信请求三档单选首末行键盘内描边焦点环四角被轻微裁切**（`src/app/me/PrivacySettingsPage.tsx:388–440`）
  - **实测现象**：`<div role="radiogroup">` 包在 `.rounded-card` 内层，导致内部 3 个 `<button className="focus-ring-inset">` 未命中 `src/styles/index.css:255–266` 的首末行圆角选择器（实测 `radioFirst / radioLast` 的 `border-radius` 均为 `0px`，而下方两个 `SwitchRow` 正确命中为 `12px`）；375 键盘聚焦首项「所有人」时左上、右上两角被父级 `overflow-hidden rounded-card` 切出微小缺口。
  - **建议改法**：在首项补 `rounded-t-card`，并在无底部游客/冷静期/站点提示块时的末项补 `rounded-b-card`。
- **L-2 375px 手机宽下「找人」输入框占位文案轻微截断**（`src/app/me/FindBySliceId.tsx:156`）
  - **实测现象**：375 宽下输入框实测宽 `241px`（17px 字号），`placeholder="输入昵称或引力号，如 GS12345678"` 截断显示为 `输入昵称或引力号，如 GS12`。
  - **建议改法**：精简占位符为 `昵称或引力号，如 GS12345678` 或 `输入昵称或引力号`（上方提示行已有完整说明）。
- **L-3 「找人」空态图标尺寸与标题文案微重**（`src/app/me/FindBySliceId.tsx:200, 218–220`）
  - **实测现象**：结果区头栏已显示「没有找到相关用户」，下方空态再次以「没有找到相关用户，可以核对昵称或改用引力号」开头；同时 `<SearchX size={24} />` 略超出 `DESIGN.md §5` 规定的 18/20px lucide 档位。
  - **建议改法**：改为 `size={20}`（可沿用 `EmptyState` 的圆底风格），空态说明精简为「可以核对昵称，或改用完整引力号直达」。
- **L-4 私信请求单选圆点内对勾为 12px**（`src/app/me/PrivacySettingsPage.tsx:435`）：20px 圆内 `<Check size={12} strokeWidth={2.5} />` 观感克制，严格对照 `DESIGN.md §5` 例外为 22px 圆内 14px，属极低细节差异，后续按需微调即可。
