# 设计审查报告 — V1.4-4 全屏 `/login` 登录页重设计（方案 A · 轨道刻度）

- **审查对象**：`LoginPage.tsx`、`LoginCodeForm.tsx`、`AuthDrawer.tsx`（公开配置零闪帧片段）及 375×812 / 1280×800 浅深色 4 张实测截图
- **审查结论**：**可合并（0 高 / 4 中 / 3 低）**
- **总评**：整体完成度高，克制干净、零渐变零阴影、零 AI 模板感。90%+ 中性色、字号五档（13/15/17/22/28）、圆角两档（12px / full）、1px 分隔线、切片图标只给图标上色、44px 触控热区、17px 输入框、正常文档流三分法表单与公开配置零闪帧均达标；四张截图浅深色对比度稳健、无溢出、主操作聚焦登录/注册、左栏示例零坐标零真用户。以下中/低项建议收尾顺修或记入遗留小项。

---

## 高（阻塞）

- **0 项**

---

## 中（建议修复）

### M-1. 18 岁协议复选框与文案间距过大（22px）、首行微偏低且报错提示缩进错位
- **现象**（4 张截图均可见）：`LoginPage.tsx:372-428`、`LoginCodeForm.tsx:436-484`。复选框热区 `size-11`（44px）内居中 `20px` 圆圈，右侧自带 12px 留白，叠加外层 `gap-2.5`（10px）导致圆圈与「我已年满 18 岁…」之间出现 **22px** 明显断层；圆圈垂直范围 `[2px, 22px]` 比首行 `leading-5`（20px）下偏 2px；报错行 `pl-[30px]` 也比文字起点（44px）左偏 14px，悬挂缩进未对齐。
- **改法**：两处 `<div className="flex items-start gap-2.5 ...">` 改为 `gap-2`，`<label>` 负边距由 `-my-2.5 -ml-2.5` 改为 `-my-3 -ml-3 -mr-2`（保持 44×44 热区且圆圈左缘 0px、顶缘 0px 与按钮左缘和首行文字中线精确齐平，圆圈到文字间距收为 10px），下方错误提示 `pl-[30px]` 即可与正文起点（`24 + 6` 或改 `gap-1.5` 对齐 `30px`）像素级对齐。

### M-2. 行内法律/申诉链接缺失 `focus-ring`，且复选框 `ring-offset` 与双端背景色错配
- **现象**：
  1. `LoginPage.tsx:409-423`、`LoginCodeForm.tsx:473-479`、`LoginCodeForm.tsx:528-534` 的 `<Link>` 未挂 `focus-ring`，键盘 Tab 聚焦时退回浏览器默认蓝/黑 outline，违反 `DESIGN.md §1.5`。
  2. `LoginPage.tsx:394`、`LoginCodeForm.tsx:458` 复选框为 `peer-focus-visible:ring-offset-bg`，但在电脑端右栏（`lg:bg-surface`）会露出 `--bg` 杂色缝；`LoginCodeForm.tsx:422` 合并游客复选框为 `peer-focus-visible:ring-offset-surface`，在电脑端（`lg:bg-bg`）反向错配。
- **改法**：上述行内 `<Link>` 补 `focus-ring rounded-sm`（或 `rounded-card`）；18 岁复选框补 `lg:peer-focus-visible:ring-offset-surface`；`mergeGuest` 复选框补 `lg:peer-focus-visible:ring-offset-bg`。

### M-3. 装饰性强调色点过散，手机端孤立橙点易被误读为红点
- **现象**（手机浅/深色图与电脑左栏底）：
  1. `LoginPage.tsx:595-596` `OrbitalBackdropMobile` 的弧线用 `--line`（深色 8% 白几乎不可见），导致右上角 `r="4"` 的 `--accent` 圆点在品牌区旁孤立漂浮，视觉像未读红点，且与左侧 `BrandLockup` 自身卫星点重复。
  2. `LoginPage.tsx:227` 电脑左栏底部「信号到期自动消失」前的 `bg-accent` 圆点语义易与 `DESIGN.md §1.2`「在线」状态混淆，并使同屏出现 4 处强调色。
- **改法**：手机端 `OrbitalBackdropMobile` 去掉 `<circle fill="var(--accent)" />`（保留纯 1px 开口轨道线即可）；电脑左栏底部去掉 `bg-accent` 圆点，三条底线统一中性排布（或用 `·` 分隔）。

### M-4. 入口态整页容器误用带缩放的 `state-in`
- **现象**：`LoginPage.tsx:242` 入口态全宽容器挂了 `state-in`（`scale(0.96) → 1`），违反 `DESIGN.md §6`「全宽元素换上来只用 `fade-in` 不缩放，避免两端收进抖动」；步进态（`LoginPage.tsx:484`）已正确用 `fade-in`。
- **改法**：`LoginPage.tsx:242` 将 `state-in` 改为 `fade-in`。

---

## 低（可记入遗留小项）

### L-1. 电脑端右栏副标题孤行拆词
- **现象**（1280 浅/深色截图可见）：`LoginPage.tsx:286-288` 在 `max-w-[360px]` 下「引力号。」被拆成行尾「引」+ 孤行「力号。」。
- **改法**：给「引力号。」包 `<span className="whitespace-nowrap">引力号。</span>`，或精简为「未注册账号验证后自动创建，并分配唯一引力号。」。

### L-2. 同一表单内复选框尺寸未完全统一
- **现象**：`LoginCodeForm.tsx:420,428`（合并游客）用 `size-[22px]` + `<Check size={14} strokeWidth={2.5} />`（符合 `DESIGN.md §5`），而 `LoginPage.tsx:392,402` 与 `LoginCodeForm.tsx:456,466`（18 岁勾选）用 `size-[20px]` + `size={13}`。
- **改法**：统一改为 `size-[22px]` + `Check size={14} strokeWidth={2.5}`。

### L-3. `AuthDrawer.tsx` 公开配置拉取态依赖缓存防闪帧
- **现象**：`AuthDrawer.tsx:116-118,257` 通过 `peekPublicConfig` + `configReady` 避免了仅邮箱环境下闪现手机号页签（安全方向），但首次无缓存直开抽屉且后端开启手机登录时，标题会短暂从「邮箱登录」变为「手机号 / 邮箱登录」（`LoginPage.tsx:315-320` 的等高骨架占位更彻底）。
- **改法**：无需阻塞，后续若 `AuthDrawer` 保留登录模式可对齐等高占位。
