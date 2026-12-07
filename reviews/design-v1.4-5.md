# 设计与可用性审查报告 — V1.4-5 取消游客访问（F2）

- **审查对象**：
  - 组件：`src/app/plaza/PublicPostPreviewPage.tsx`（D1 单帖只读分享落地页）、`src/app/login/LoginPage.tsx`（`/login` 全屏登录页含 D2 存量游客提示与 D3 本机演示入口）
  - 截图（共 10 张，覆盖 375px 手机端 / 1280px 电脑端、浅色 / 深色模式）：
    - D1：`v1.4-5-public-post-{light,dark}-{mobile,desktop}.png`
    - D2 + D3：`v1.4-5-legacy-guest-banner-{mobile,desktop}.png`
    - `/login` 浅深色：`v1.4-4-login-{light,dark}-{mobile,desktop}.png`
- **审查标准**：引力切片克制配色（信号橙严格保留给主 CTA / 激活态）、≥ 44px 触控热区、清晰视觉层级、深浅色对比度、零横向溢出、语义化 HTML 与 ARIA、D1 严守无导航/无互动/不可跳主页的纯净落地页体验、D2/D3 克制分层与零术语中文文案。

---

## 审查结论

**高风险阻塞项：0，允许放行。**

V1.4-5 的整体视觉克制感与信息架构表现扎实：
- `/login` 已彻底移除「先逛逛」游客入口；信号橙稳定收敛在主 CTA「手机号登录 / 注册」与品牌卫星点；D3「本机演示账号一键登录」以虚线边框 + `演示` 徽章清晰退居次级，与正式登录入口视觉区分明确；D2 存量游客提示卡片在浅色移动/桌面端均保持冷静中性、排版紧凑不显拥挤。
- D1 `PublicPostPreviewPage` 严格剥离 `AppShell` 主导航、评论区、点赞/收藏/计数/转信号/举报入口及作者主页跳转，媒体轮播与灯箱放大入口清晰，底部吸底「登录查看更多」转化条与主内容区预留了 `env(safe-area-inset-bottom) + 108px` 滚动安全间隙；全部 10 张截图均零横向溢出，深浅色文字与边框对比度良好。

本次审查共识别 **中风险（记入遗留小项）2 项**、**低风险（建议优化）4 项**，均不阻塞本里程碑放行。

---

## 高（阻塞，必须返工）

无。（高风险阻塞项：0，允许放行）

---

## 中（记入遗留小项）

### M-1. D1 异常态（帖子不存在 / 加载失败）仍常驻吸底转化条，导致文案矛盾与双信号橙主按钮
- **位置**：`src/app/plaza/PublicPostPreviewPage.tsx:139-181`、`285-302`
- **问题**：底部的固定转化条 `<footer>` 无条件挂载。当帖子已删除或不可查看（`state.status === 'missing'`）时：
  1. 主区 `EmptyState` 提示「这篇帖子暂不可查看或已删除」，并展示一个信号橙主按钮「登录探索引力切片」（跳转 `/login`）；
  2. 页面底部同时常驻「想看评论或一起约个局？/ 登录后自动回到这篇帖子」以及**第二个信号橙主按钮**「登录查看更多」（跳转 `/login?from=/plaza/:deletedId`）。
  这既打破了单屏单一信号橙主 CTA 的克制原则，也对已删除帖子作出了「登录后自动回到这篇帖子」的矛盾承诺；`loading` 与 `error` 态同样不应展示「想看评论或一起约个局？」。
- **建议**：将 `<footer>` 改为仅在帖子就绪时渲染（`{post ? <footer>...</footer> : null}`），避免异常态文案冲突与主按钮重复。

### M-2. D1 无标题帖子及异常态缺少页面级 `<h1>` 标题语义
- **位置**：`src/app/plaza/PublicPostPreviewPage.tsx:111`、`140-181`、`240-242`
- **问题**：顶栏 `<BrandLockup size="md" />` 渲染为 `<span>`（仅 `lg` 尺寸渲染 `<h1>`），而正文区仅在 `post.title` 非空时才输出 `<h1>`（第 240–242 行）。当分享落地页为无标题图文/纯正文帖，或落入 `missing` / `error` 状态时，页面文档大纲完全缺失 `<h1>` 主标题，不利于读屏用户快速定位主内容（WCAG 1.3.1 / 2.4.6）。
- **建议**：当 `post` 就绪但 `!post.title` 时补充 `<h1 className="sr-only">{label}</h1>`（复用第 96 行已提取的 `label`）；在 `missing` / `error` 态中也确保存在对应 `<h1>`（可见或 `sr-only`）。

---

## 低（建议优化）

### L-1. D1 桌面端（1280×800）1:1 大图占据首屏，标题与正文均落于折线以下
- **位置**：`src/app/plaza/PublicPostPreviewPage.tsx:183-209`；截图 `v1.4-5-public-post-light-desktop.png`、`v1.4-5-public-post-dark-desktop.png`
- **现象**：桌面端居中 `max-w-[680px]` 单列内，1:1 图片高约 560px，导致 `1280×800` 首屏仅能看到封面图与被底部吸底条半遮的作者信息行，帖子标题「下班后的咖啡店」与正文需滚动后才可见。
- **建议**：桌面端可适度收敛单图预览高度（如 `md:max-w-[480px]`），或在宽屏断点下采用左媒体右正文的双栏卡片布局，使首屏一并呈现图文与转化价值。

### L-2. D1 顶栏「登录 / 注册」文字色与品牌 Logo 回跳参数可进一步收敛一致
- **位置**：`src/app/plaza/PublicPostPreviewPage.tsx:106-119`；截图 `v1.4-5-public-post-light-mobile.png`、`v1.4-5-public-post-dark-mobile.png`
- **现象**：底部吸底条已有高醒目度信号橙主按钮「登录查看更多」，顶栏右侧「登录 / 注册」同时采用 `text-accent` 信号橙文字；此外顶栏品牌 Logo 跳转 `/login`（不带 `from`），而「登录 / 注册」跳转 `loginUrl`（带 `from=/plaza/:postId`）。
- **建议**：顶栏「登录 / 注册」可考虑改用中性主文字色 `text-text`（悬停降不透明度），把信号橙视觉焦点更彻底地留给底部主按钮；并确认点击品牌 Logo 是否应保留直达 `/login` 的预期。

### L-3. `/login` 年满 18 岁勾选框存在双 `<label>` 与 `aria-label` 覆盖问题
- **位置**：`src/app/login/LoginPage.tsx:397-448`
- **现象**：`<input type="checkbox">` 被外层 `<label>` 包裹，同时右侧文字又用 `<label htmlFor={ageCheckboxId}>我已年满 18 岁，阅读并同意 </label>` 绑定到同一 `id`，且 `<input>` 自身写了 `aria-label="我已年满 18 岁"`。`aria-label` 会覆盖关联 `<label>` 的文本，导致读屏聚焦该复选框时仅播报「我已年满 18 岁」，遗漏「阅读并同意协议」语义。
- **建议**：移除外层嵌套 `<label>`（改用 `<span>` 承载 44×44 点击热区与视觉圆框），或将 `aria-label` 补全为「我已年满 18 岁，阅读并同意用户服务协议与隐私政策」。

### L-4. D1 纯文字帖媒体底板底边距细节与 D2 深色模式截图补全
- **位置**：`src/app/plaza/PublicPostPreviewPage.tsx:185, 203-207`；`src/app/login/LoginPage.tsx:299-307`
- **现象**：
  1. D1 媒体外层容器 `<div className="bg-subtle/40 md:pt-4">` 仅设顶部内边距而无底部内边距，渲染无图纯文字 `TextCover` 时，浅灰底板紧贴封面底边截断，略逊于轮播图带指示点的呼吸感；
  2. 当前截图集已验证浅色模式下 D2 存量游客横幅（`v1.4-5-legacy-guest-banner-{mobile,desktop}.png`），深色模式对比度通过代码令牌（`border-line-strong bg-surface lg:bg-bg text-text-secondary text-text`）静态核查符合规范，建议后续回归顺手补拍深色模式带横幅截图形成完整视觉留档。

---

## 视觉与可用性核查表

| 核查维度 | 核查结果 | 证据 / 说明 |
| --- | :---: | --- |
| 信号橙克制与层级 | 通过（含 M-1 / L-2 注记） | `/login` 仅主 CTA「手机号登录 / 注册」与品牌点用橙；D1 正常态聚焦底部「登录查看更多」（异常态双主按钮记入 M-1） |
| D3 本机演示入口区分度 | 通过 | `LoginPage.tsx:372-391` + 6 张 `/login` 截图：虚线边框 + `DemoBadge`「演示」，深浅色均明显次于正式登录按钮，且由 `IS_LOCAL_BUILD` 编译期隔离 |
| D2 存量游客提示可读性 | 通过 | `LoginPage.tsx:299-307` + `v1.4-5-legacy-guest-banner-{mobile,desktop}.png`：中性卡片 + 加粗昵称，浅色无压迫感，375px 单屏容纳完整 |
| 「先逛逛」彻底移除 | 通过 | `LoginPage.tsx:458-466` 及全部 6 张 `/login` 截图：页底仅保留「账号申诉」，无任何游客逛逛入口 |
| D1 零导航 / 零互动 / 零作者跳链 | 通过 | `PublicPostPreviewPage.tsx:104-282` + 4 张 D1 截图：无 `AppShell`、无评论/点赞/收藏/计数/转信号/举报、作者区纯 `<div>`/`<span>` 不可点 |
| D1 吸底条防遮挡与安全区 | 通过 | `main` 设 `pb-[calc(env(safe-area-inset-bottom)+108px)]`，`footer` 设 `pb-[calc(env(safe-area-inset-bottom)+12px)]`，滚动到底部留白充足 |
| 触控热区（≥ 44px） | 通过 | `Button` 固定 `h-11 min-w-11`；D1 顶栏双链接、`/login` 演示按钮、返回/切换按钮、18 岁勾选框、`账号申诉` 均为 `min-h-11` / `size-11` |
| 浅色 / 深色对比度 | 通过 | 10 张截图覆盖浅深色，主文案、次级文案、卡片描边、暗色橙底黑字主按钮均清晰易读 |
| 零横向溢出（375 / 1280） | 通过 | 全部 10 张截图在 375px 与 1280px 视口均无裁切或横向滚动溢出 |
| 语义化 HTML & ARIA | 基本通过（见 M-2 / L-3） | `header` / `main` / `article` / `footer` 地标完备，焦点环统一 `focus-ring`；D1 无标题及异常态缺 `<h1>`（M-2）、勾选框双 label（L-3） |
| 中文文案清晰与零术语 | 通过 | 「当前为分享只读预览…」「检测到本设备曾以游客…」「选一件此刻想做的事…」均自然直观，无技术术语，零真实用户与精确坐标泄露 |
