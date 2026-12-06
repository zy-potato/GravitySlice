# V1.4-1 设计审查报告（输入底座与账号编辑全屏化）

- **审查日期**：2026-12-06
- **审查对象**：`V1.4-1`（`FormModal` 全屏外壳、账号/密码/注销/靓号表单迁移、F6 头像即时预览、F7 密码实时校验、全站输入属性审计、V1.3-6b 视觉收口）
- **结论**：**可合并**（无高优阻塞项；记录 1 项中优、2 项低优供后续顺手打磨）

## 1. 审查依据

- 规范基线：`docs/DESIGN.md`（§0–§6、§8、§18 移动端输入三分法与表单底线）、`docs/V1.4-UX-ITERATION.md`（F1/F6/F7 与三分法方案）。
- 代码与样式：`src/components/FormModal.tsx`、`src/styles/index.css`（L345–475）、`index.html`、`admin/index.html`、`src/app/me/{ProfileEditSheet,authFields,authCode,DeleteAccountSheet,AdminSliceIdSheet,AuthDrawer,PasswordLogin,ForgotPassword}.tsx`、`src/app/settings/PasswordRow.tsx`、`src/app/shell/ComposeActionSheet.tsx`、`src/app/profile/UserProfilePage.tsx`。
- 静态与视觉实测：`pnpm dlx impeccable detect`（54 份 TS/TSX 零命中）；全局检索 `src/` 含后台确认 `<input>/<textarea>/<select>` 零遗漏 `text-xs/text-sm`；逐一核验 `test-results/run-36764/` 下 375px 手机与 1280px 电脑共 6 张实机渲染 PNG 截图。

## 2. 阻塞问题（高）

无。

## 3. 非阻塞问题（中 / 低）

1. **【中】`FormModal` 顶栏右侧主按钮与正文 16px 栅格未齐平，电脑端右上角略紧**
   - **位置**：`src/components/FormModal.tsx:477,522`（见 `v1.4-1-avatar-instant-preview-mobile.png` / `desktop.png`）。
   - **说明**：顶栏使用 `min-h-14 px-2` 配 `h-11 rounded-card` 实底主按钮；左侧纯文字「取消」因内边距 `px-2.5`，文字左缘落于 18px，与正文 `px-4`（16px）视觉对齐，但右侧实底按钮右缘距边缘仅 8px、上下仅 6px，比正文卡片与计数外探 8px，且在电脑端 `rounded-card`（12px）弹窗内形成 12px 嵌套 12px 的紧贴转角。
   - **建议**：顶栏右缘补足至 `pr-3`～`pr-4`，或将顶栏主按钮视觉高收为 36px（`::after` 保持 ≥44px 命中区），与 16px 内容栅格齐平并增加圆角呼吸感。

2. **【低】`FormModal` 移动端进场淡入期间底页透出，且 3 张 E2E 截图落在动画中途**
   - **位置**：`src/styles/index.css:373-395`、`tests/e2e/v141-form-modal.spec.ts:49,168`（见 `v1.4-1-profile-edit-modal-mobile.png`、`v1.4-1-password-realtime-mobile.png`、`v1.4-1-password-realtime-desktop.png`）。
   - **说明**：上述 3 张截图在 `220ms`/`180ms` 入场动画与 `toast.dismiss()` 退场中途触发，画面中可见底层页面文字与退场中的登录轻提示透出；在动画稳定后的 `v1.4-1-avatar-instant-preview-*.png` 中面板完全实底清晰。移动端全屏页无遮罩，低帧率设备上 220ms 线性感淡入也可能出现短暂双层文字观感。
   - **建议**：移动端 `form-modal-in-mobile` 可让不透明度在前段快速到位（如 `40%` 处 `opacity: 1`），减少底层重影；回归截图可在入场动画完成后抓取。

3. **【低】废弃动画关键帧与 `DESIGN.md` 文档微漂移**
   - **位置**：`src/styles/index.css:345-360`、`docs/DESIGN.md:91,101`。
   - **说明**：① 电脑端 `ComposeActionSheet` 改为非模态 Portal 后，`@keyframes compose-pop-out` 及关于 vaul 选择器/退场 140ms 的注释已无引用；② `DESIGN.md §4`（L101）仍保留电脑发起面板「退场 140ms、`handleOnly`」旧描述；③ `DESIGN.md §3`（L91）`shadow-float` 允许清单尚未补记 `FormModal` 电脑居中对话框与未保存确认框。
   - **建议**：下轮清理死关键帧并同步 `DESIGN.md §3 / §4`。

## 4. 视觉与规范核验亮点

- **全屏与居中双形态到位**：375px 全屏独立页铺满视口、无底部固定按钮；1280px 居中 520px 对话框配 `--overlay` 与清晰焦点环，三栏背景层级克制。
- **F6 头像即时预览克制清晰**：裁剪后立即在资料卡呈现圆形本地 `blob:` 预览与「已预览新头像，保存后生效」提示，顶栏「保存」从 40% 置灰解锁为唯一信号橙主钮；未改动时置灰明确。
- **F7 密码实时校验守住中性色原则**：顺序调整为「密码 → 规则清单 → 再输一次 → 验证通道 → 验证码」，规则通过仅用主文字色 + 14px 对勾、违背用 `--danger`，不引入额外绿/蓝语义色；本地校验未过前置灰「获取验证码」并附提示。
- **底座与 6b 收口完整**：主站与后台均启用 `interactive-widget=resizes-content` 与 ≥16px（17px）输入字号；全部交互热区 ≥44px；电脑「发起」面板去卡片套卡片、无全屏遮罩阻断单次切页；个人主页加载期不再闪「个人主页」标题且去重空态文案；横屏键盘规则作用域收窄。
