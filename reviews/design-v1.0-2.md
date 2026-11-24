# 设计与交互审查报告：V1.0-2（账号体系与不可改专属引力号）

- **审查日期**：2026-11-24
- **审查范围**：V1.0-2 全部前端界面改动（`Welcome.tsx`、`MePage.tsx`、`ProfileEditSheet.tsx`、`AuthDrawer.tsx`、`AccountSecuritySection.tsx`、`AdminSliceIdSheet.tsx`、`DeleteAccountSheet.tsx`、`VisitorAvatar.tsx`、`AppShell.tsx`）
- **对照基准**：`docs/DESIGN.md`、`src/styles/index.css`
- **实测环境**：
  - 静态反模式检测：`pnpm dlx impeccable detect src/` + 自定义令牌/反模式脚本全量扫描 9 个目标文件
  - 运行态 DOM 检测：`pnpm dlx impeccable detect http://127.0.0.1:5175`
  - 真实多视口实测（Playwright Chromium）：`375×812`（移动）、`1024×768`（窄左栏桌面）、`1280×800`（标准桌面），浅色（`light`）与深色（`dark`）全覆盖，覆盖首屏登录、游客态 `/me`、预留靓号分配、升级正式账号（含演示验证码条）、绑定长邮箱、编辑资料与 `1:1` 头像裁剪、两步换绑、双凭证注销抽屉与 7 天冷静期横幅。
- **审查结论**：**可合并**（首轮 3 项阻塞项 B-1~B-3 与 5 项建议 S-1~S-5 已于第二轮复核全部闭环）

---

## 一、总体评价与亮点

本次 V1.0-2 的界面设计与交互落地整体完成度很高，牢牢守住了「温暖克制的生活工具感、零荷尔蒙交友感」的产品调性：

1. **色彩极度克制**：中性色占比 ≥90%。游客态 `/me` 升级引导卡克制地采用 `secondary`（「升级正式账号」）+ `text`（「登录已有账号」），避免与右下角/左栏「发起」争抢全站唯一的 `--accent` 信号橙；列表页「注销账号」入口用次级中性色，将 `--danger` 严格留到 `DeleteAccountSheet` 最终确认按钮与表单内联错误处，完全契合 `docs/DESIGN.md §1.2–1.3`。
2. **抽屉体系与对齐一致**：4 个新建底部抽屉（`ProfileEditSheet`、`AuthDrawer`、`AdminSliceIdSheet`、`DeleteAccountSheet`）全部复用 `SHEET_POSITION` + `SHEET_SURFACE`（实底 `--bg`，零非法毛玻璃）；1280×800 实测中栏与抽屉像素级对齐（`left: 300px, width: 600px`）。
3. **首屏与信息密度平衡**：`Welcome` 右上角「账号登录」在 375×812 下实测距 `BrandLockup` 留有充足呼吸空间（`h1` 单行无换行，`trigger` 宽 76px 高 44px），底部 18 岁勾选框与「进入」主按钮清爽无遮挡。
4. **长文本与零溢出保护稳健**：375 / 1024 / 1280 全视口全场景 `scrollWidth === innerWidth`（零水平溢出）；20 字昵称、80 字简介、自定义 1:1 裁剪头像、脱敏长邮箱在 `/me` 名片卡和「账号与安全」分组中均能安全换行或截断；浅/深色文字对比度均清晰易读。
5. **反模式与动效合规**：9 个审查文件零 `transition-all`、零硬编码十六进制颜色、零非五档字号、零非法字重、零 emoji 当图标；`pnpm dlx impeccable detect src/` 仅命中既有基线 `index.css:6`（`Geist` 字体，系 `DESIGN.md §2` 有意选定），运行态检测零告警。

---

## 二、阻塞项（需修改后合并）

### B-1【中】`AuthDrawer` 手机号 / 邮箱切换 tab 触控高度仅 36px，低于 44px 触控热区基线，且 `tablist` 缺少方向键支持

- **位置**：`src/app/me/AuthDrawer.tsx:543-578`
- **实测依据**：
  - 容器设置 `h-11`（44px）并带 `p-1`（上下各 4px），内部 `auth-tab-phone` 与 `auth-tab-email` 仅 `h-full`，Playwright 实测两枚按钮实际边界尺寸均为 **`165.5 × 36px`**，违反 `docs/DESIGN.md §4`「可点区域 ≥ 44×44px」硬性基线（对照同类组件：`DeleteAccountSheet.tsx:175,194` 按钮为 `min-h-11` 达 44px，`CropEditor.tsx:461,490` 为 `h-11` 达 44px）。
  - 同时容器声明了 `role="tablist"` 与 `role="tab"`，但未提供 `ArrowLeft` / `ArrowRight` 方向键切换及 `aria-controls` / `role="tabpanel"` 语义关联。
- **修改建议**：
  1. 去掉外层 `h-11`，改为 `className="grid grid-cols-2 gap-1 rounded-card bg-subtle p-1"`，两枚按钮改用 `min-h-11`（与 `DeleteAccountSheet.tsx:175,194` 视觉与触控热区完全统一）。
  2. 为 `role="tablist"` 补齐 `ArrowLeft` / `ArrowRight` 键盘切换与对应 panel 关联，或简化为 `role="group" aria-label="验证方式"` + 按钮 `aria-pressed={effectiveProvider === ...}`（与 `DeleteAccountSheet.tsx:182` 保持一致）。

### B-2【中】桌面 1024px–1279px（168px 窄左栏）底部身份条引力号被截断，无法读出完整引力号

- **位置**：`src/app/shell/AppShell.tsx:313-315`
- **实测依据**：
  - 1024×768 视口下，左栏宽 `168px`，身份条扣除 `px-3`（24px）+ 32px 头像 + `gap-3`（12px）后，文字区可用宽度仅 **`100px`**。
  - 当前渲染 `引力号 · GS88888888` 所需宽度 **`128px`**（`scrollWidth: 128 > clientWidth: 100`），真实截图肉眼可见被截断为 **`引力号 · GS888...`**，核心唯一标识后 5 位不可见（1280×800 视口文字宽 172px，可完整显示）。
- **修改建议**：
  - 在 `lg`（1024–1279px）窄栏省略中文前缀「引力号 · 」，仅在 `xl`（≥1280px）展示完整前缀，使 10 位引力号（约 80px）在 100px 窄栏内 100% 完整露出（`aria-label` 保持完整读屏文案不变）：
    ```tsx
    <span className={cx('block truncate text-xs text-text-secondary', me.sliceId && 'tnum')}>
      {me.sliceId ? (
        <>
          <span className="hidden xl:inline">引力号 · </span>
          {me.sliceId}
        </>
      ) : (
        '我的代号'
      )}
    </span>
    ```

### B-3【中】发送验证码后倒计时按钮首帧显示「61s 后重发」而非「60s 后重发」

- **位置**：`src/app/me/AuthDrawer.tsx:175, 274-276`；`src/app/me/DeleteAccountSheet.tsx:77, 92-94`
- **实测依据**：
  - 在 `AuthDrawer`（升级模式）和 `DeleteAccountSheet`（申请注销）实测点击「获取验证码」后，多张 375×812 浅/深色截图均稳定出现 **`61s 后重发`**。
  - 原因：`useNow(open && cooldownUntil > 0)` 在 `cooldownUntil` 刚被设置的渲染帧中，state `now` 仍停留在上一轮时间戳（早于 `Date.now()` 数十至数百毫秒）；而 `cooldownUntil` 基于 `Math.max(Date.now(), now) + 60_000` 计算，导致 `Math.ceil((cooldownUntil - now) / 1000)` 算出 `61`。
- **修改建议**：
  - 计算 `secondsLeft` 时将基准当前时间取 `Math.max(now, Date.now())` 并做上限钳制（如 `Math.min(cooldownSec, ...)`），确保首帧稳定显示 `60s 后重发` 且逐秒递减至 `1s`。

---

## 三、非阻塞改进建议（建议顺手打磨或后续迭代跟进）

### S-1【低】`Button` 传入 `px-2.5` / `px-3` 被基础类 `px-4` 覆盖，导致局部视觉对齐偏差 4px

- **位置**：`src/app/me/ProfileEditSheet.tsx:485`（`className="-mr-3 px-3 text-xs"`）、`src/app/me/AccountSecuritySection.tsx:203`（`className="px-2.5 text-xs"`）
- **实测依据**：`Button.tsx:25` 通过 `clsx` 拼接固定 `px-4`（无 `tailwind-merge`）。实测 computedStyle 两处按钮 `fontSize` 为 `13px`（生效），但 `paddingLeft` / `paddingRight` 仍为 **`16px`**（`px-4` 覆盖了 `px-3` 与 `px-2.5`）。在 `ProfileEditSheet` 1280px 截图中可见「恢复默认几何头像」因 `-mr-3`（-12px）未抵消 `16px` 右内边距，右边缘向内缩进 4px。
- **建议**：`ProfileEditSheet.tsx:485` 改为 `-mr-4` 对齐默认 `px-4`（或使用 Tailwind v4 `px-3!`）；`AccountSecuritySection.tsx:203` 如需收紧间距改用 `px-2.5!`。

### S-2【低】抽屉内部子视图切换时的键盘焦点归属优化

- **位置**：`src/app/me/ProfileEditSheet.tsx:166, 338-340, 398-400`；`src/app/me/AuthDrawer.tsx:487-495`
- **实测依据**：
  - `ProfileEditSheet` 选图进入 `crop` 视图时，原触发按钮卸载，焦点落回外层 `div[data-testid="profile-edit-sheet"]`；返回 `form` 视图同理。
  - `AuthDrawer` 两步换绑第 2 步点击左上角「返回上一步」后，返回按钮卸载，焦点落回外层 `div[data-testid="auth-drawer"]`。
  - 注：普通关闭抽屉的 `useReturnFocus` 实测正常（如 `Welcome` 关闭 `AuthDrawer` 后焦点准确归还 `welcome-login-trigger`）。
- **建议**：在视图/步骤切换时通过 `requestAnimationFrame` 将焦点显式交给目标视图的标题（`tabIndex={-1}`）或主交互控件（裁剪框 / 验证码输入框），提升全键盘与读屏流畅度。

### S-3【低】`AuthDrawer` 验证码标签行应对超长脱敏邮箱补充间距与截断保护

- **位置**：`src/app/me/AuthDrawer.tsx:641-648`
- **说明**：`6 位数字验证码` 与 `已发至 ${maskedSentTo}` 所在的 `flex items-baseline justify-between` 未设 `gap-2` 及 `min-w-0 truncate`。常见邮箱（如 `g***s@example.com`）375px 下单行余量充足，但若出现极长企业域名邮箱，左右文字可能贴紧或挤折左侧标签。
- **建议**：外层加 `gap-2`，左侧 `<label>` 加 `shrink-0`，右侧 `<span>` 加 `min-w-0 truncate`。

### S-4【低】提交注销申请后建议自动回到 `/me` 顶部以展示「注销冷静期」横幅

- **位置**：`src/app/me/MePage.tsx:175-178`
- **说明**：用户在 `/me` 底部「账号与安全」触发注销并提交后，新出现的 `DeletionCoolingBanner` 位于页面最顶部（当前视口之外），底部仅看到 1 秒轻提示与「冷静期中」状态字。
- **建议**：`onRequested` 回调中滚动至顶部（尊重 `prefers-reduced-motion`）并将焦点移至冷静期横幅，让用户立即看到「预计注销时间」与「撤销注销申请」按钮。

### S-5【低】细微令牌、图标调性与规范文档同步

- `src/app/me/MePage.tsx:334`：游客态升级引导里展示 `pendingReservedSliceId` 的段落建议加 `tnum`（或单独用 `<span className="tnum">` 包裹靓号）。
- `src/app/me/AdminSliceIdSheet.tsx:241`：预留靓号分类徽章的 `<Sparkles size={14} strokeWidth={1.5} />` 略带 AI/营销感，建议替换为 `Hash` 或 `Tag` 以保持工具感一致。
- `docs/DESIGN.md §5`（同步登记建议）：本次新增用于配 `13px`（`text-xs`）辅助字的小尺寸图标 `Copy`（14px，`MePage.tsx:301`）、`Lock`（14px，`ProfileEditSheet.tsx:606`）、`Hash`/`X`（16px，`AuthDrawer.tsx:523,536`）视觉比例得当，建议在 `docs/DESIGN.md §5` 例外清单中补记，保持规范与实现一致。

---

## 四、审查清单核对总表

| 审查维度 | 核对结果 | 说明 |
| --- | --- | --- |
| `impeccable detect`（静态 + 运行态） | 通过 | 静态仅既有基线 `Geist` 提示；运行态 0 告警 |
| 色彩语义（≥90% 中性、`--accent` / `--danger` 克制） | 通过 | 升级引导用 `secondary`，注销入口中性色，`--danger` 严守规范 |
| 字号五档 & 字重 400/500/600 & `tnum` | 基本通过 | 五档字号与字重 100% 合规；`MePage.tsx:334` 预留号漏 `tnum`（S-5） |
| 图标 `strokeWidth={1.5}` & 零 emoji | 通过 | 非 1.5 仅 `Check` 14px/2.5、2 属 §5 例外；零 emoji |
| 抽屉背板实底 & 桌面中栏对齐 | 通过 | 4 个新建抽屉均复用 `SHEET_POSITION` + `SHEET_SURFACE`，无毛玻璃，1280px 对齐零误差 |
| 375×812 移动浅/深色渲染 | 有阻塞项 | 零水平溢出、长文本安全；但 `AuthDrawer` tab 高 36px（B-1），验证码首帧 `61s`（B-3） |
| 1024×768 & 1280×800 桌面浅/深色渲染 | 有阻塞项 | 1280px 全部通过；1024px 窄左栏引力号截断为 `GS888...`（B-2） |
| 表单无障碍（label/aria-invalid/aria-describedby/alert） | 通过 | 表单控件关联完备，错误均配 `role="alert"` 与 `aria-invalid` |
| 焦点环 & 关闭抽屉焦点归还 | 基本通过 | `focus-ring` / `focus-ring-inset` 正确，关闭抽屉归还正常；子视图切换焦点可优化（S-2） |
| 动效时长 ≤300ms & `prefers-reduced-motion` & 无 `transition-all` | 通过 | 全量使用设计令牌时长与缓动，无 `transition-all` |
| 产品调性（温暖克制生活工具感） | 通过 | 整体克制自然，仅管理员抽屉 `Sparkles` 建议换更中性图标（S-5） |

---

## 五、首轮结论（已归档）

首轮结论为「需修改」，要求修复 B-1 / B-2 / B-3 三项阻塞项并建议处理 S-1 ~ S-5。

---

## 六、第二轮复核记录（2026-11-24）

对照 `frontend-engineer` 的修复代码，重新执行静态检测（`pnpm dlx impeccable detect src/`）并在独立端口（5175，测试完毕进程已干净退出且端口已释放）用 Playwright Chromium 对 `375×812`、`1024×768`、`1280×800` 及浅/深双主题逐项实测复核：

| 编号 | 复核状态 | 实测依据 |
| --- | --- | --- |
| **B-1** | **已闭环** | `AuthDrawer.tsx:588-641`：去掉容器 `h-11` 并给按钮 `min-h-11`，实测两枚 tab 高度均为 **`44px`**；补齐 `role="tabpanel"`、`aria-controls`、`aria-labelledby`、roving `tabIndex` 及 `ArrowLeft`/`ArrowRight`/`Home`/`End` 键盘切换，实测键盘切换焦点与 `aria-selected` 同步正确，焦点环完整清晰。 |
| **B-2** | **已闭环** | `AppShell.tsx:314-319`：`1024×768` 窄左栏隐藏中文前缀后渲染 `GS88888888`（`clientWidth: 100, scrollWidth: 100, truncated: false, overflow: 0`）；`1280×800` 完整展示 `引力号 · GS88888888`（`truncated: false, overflow: 0`），`aria-label` 保持完整读屏播报。 |
| **B-3** | **已闭环** | `AuthDrawer.tsx:184-189, 308-312` 与 `DeleteAccountSheet.tsx:87-92, 107-111`：引入 `cooldownStartedAt` 与 `cooldownSec` 钳制，实测两处点击「获取验证码」后首帧均稳定显示 **`60s 后重发`**，彻底消除 `61s` 滞后。 |
| **S-1** | **已闭环** | `ProfileEditSheet.tsx:495`（`px-3!`）实测 `paddingLeft/Right: 12px` 与 `-mr-3` 精准右齐；`AccountSecuritySection.tsx:203`（`px-2.5!`）实测 `paddingLeft/Right: 10px, fontSize: 13px`。 |
| **S-2** | **已闭环** | `ProfileEditSheet.tsx:169, 191, 344, 407` 与 `AuthDrawer.tsx:537`：实测进入裁剪聚焦 `H2「裁剪头像」`、返回/确认裁剪聚焦 `H2「编辑资料」`、两步换绑点「返回上一步」聚焦 `H2「更换手机号 · 验证原账号」`。 |
| **S-3** | **已闭环** | `AuthDrawer.tsx:702-708`：以超长域名邮箱（`gravityslice@very-long-corporate-subdomain-name.example.com`）实测 375px，「6 位数字验证码」单行不折（高 20px），右侧「已发至…」安全截断并保持 `8px` 间距。 |
| **S-4** | **已闭环** | `MePage.tsx:177-183` 与 `DeleteAccountSheet.tsx:138, 159`：提交注销后页面平滑回到顶部（`scrollY: 0`，尊重 `prefers-reduced-motion`），焦点通过 `useReturnFocus` 兜底精准落到 `me-deletion-banner`，浅/深色下横幅对比度与层级清晰克制。 |
| **S-5** | **已闭环** | `MePage.tsx:345` 预留靓号补 `tnum`；`AdminSliceIdSheet.tsx:241` 徽章图标已由 `Sparkles` 替换为 `Hash`；`docs/DESIGN.md §5`（L122）已同步登记 V1.0-2 配 13px 辅助字的 14px/16px 图标例外；`impeccable detect src/` 零新增告警。 |

---

## 七、最终结论

**最终结论：可合并**

V1.0-2 前端界面与交互已全部满足 `docs/DESIGN.md` 的色彩克制、排版字号、44px 触控热区、桌面中栏对齐、WAI-ARIA 无障碍、动效规范与温暖克制的产品调性，无阻塞项、无观感或无障碍回归，签发 **「可合并」**。
