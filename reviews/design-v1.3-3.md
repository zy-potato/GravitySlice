# 设计审查 · V1.3-3 账号密码直登、游客只读边界、第 7 切片「其他」与双选发起

日期：2026-12-03｜审查员：design-reviewer｜基线：`8c00a15..HEAD`  
依据：`docs/data/v1.3-3-auth-guest-slices.md` §3–§4、`docs/DESIGN.md`（§1.4、§4、§5.2、§6、§8.1、§15.6、§16）  
素材：`git diff 8c00a15` 前端变更源码与 `test-results/run-64982`、`test-results/run-75052`、`test-results/run-1901` 实测截图（375×812 WebKit 移动 + 1280×800 Chromium 桌面）；按要求未改动业务代码、未运行 Playwright / Docker。

## 结论：需返工｜高 2 · 中 4 · 低 4

两项阻塞级（高）均在游客拦截与自动续接链路，改法明确（各数行以内），修复后仅需复核对应 diff 即可合并；双选 `ComposeActionSheet`、第 7 切片「其他」浅/深色令牌与 1.5px 几何星标、以及一步直登 / 忘记密码 / 三步改密核心交互总体达标。

### 已核对通过项
- **全局「发起」双选面板**（`src/app/shell/ComposeActionSheet.tsx`、`src/app/lazySheets.ts`、`src/app/shell/AppShell.tsx`）：经 `LazySheet` 按需加载不进首包；「发起信号」40px `--accent` 圆底 `Radio`（主路径）对比「发广场帖子」`--subtle` 圆底 `ImagePlus`（次路径）层级明确；两行 `min-h-16`（64px）与「取消」`h-11`（44px）均 ≥ 44px；`Esc`/取消经 `useReturnFocus` 焦点回归触发按钮；浅/深语义令牌与 `SHEET_POSITION`（375 / 768 / 1024 / 1280）对齐中栏；`vaul` 动画与按压过渡由 `index.css` 全局 `prefers-reduced-motion` / `[data-motion='reduce']` 降级。
- **第 7 切片「其他（other）」**（`src/styles/index.css`、`src/components/slice-icons.ts`、`src/components/slices.ts`、`src/components/emit-phrases.ts`、`src/components/SliceBar.tsx`）：浅色 `#7d6b8a` 对 `--bg`（`#f7f7f5`）4.51:1、对 `--surface`（`#ffffff`）4.84:1、对 `--subtle` 叠 `--bg` 4.05:1；深色 `#a694b5` 对 `--bg` 7.05:1、对 `--surface` 6.48:1（同步写入 `[data-theme='dark']` 与系统深色）；与 `gaming` 色相错开约 50° 且不抢 `--accent`；`other` 四角星标 + 星点为 `1.5px` 圆端圆角描边，落在 24×24 安全区，16/18/20px 下可辨认；375px 横滚平滑、1024px 实测 7 项约 430px（≤ 456px 内宽）无溢出。
- **账号密码 UI**（`src/app/me/PasswordLogin.tsx`、`src/app/me/ForgotPassword.tsx`、`src/app/settings/PasswordRow.tsx`）：一步直登结构清晰，提交前即从组件状态清空密码，错误后聚焦对应字段并附中性下一步提示；忘记密码切入后标题接焦点，返回按钮 `size-11` 居中对齐，发码统一中立提示（`maskedSentTo={null}`）零枚举泄露；三步改密包含 `oldPassword` + 新旧查重 + `change_password` 验证码，隐藏 `username` 适配密码管理器。

---

## 阻塞问题（高）

1. **H-1｜游客原地升级后，详情页 / 主页 / 关系列表的「自动续接」因闭包包住旧 `isRegistered=false` 会二次弹出登录抽屉**  
   - **位置**：
     - `src/app/plaza/PostDetailPage.tsx:442-447`（`toggleFollowAuthor`）
     - `src/app/plaza/PostDetailPage.tsx:518-527`（`openComposer`）
     - `src/app/plaza/PostDetailPage.tsx:613-618`（`submitComment`）
     - `src/app/profile/UserProfilePage.tsx:222-228`（`handleFollowToggle`）
     - `src/app/profile/FollowListPage.tsx:222-228`（`handleToggleFollow`）
   - **问题**：`AppRoot.tsx:360` 在游客原地升级（`visitorId` 不变）后延迟 240ms 执行 `requireRegistered` 暂存的回调。上述 5 处传入的回调直接递归调用了各自外层函数自身（如 `() => void toggleFollowAuthor()`），而该闭包捕获的是升级前渲染的 `isRegistered === false` 与旧版 `requireRegistered`；续接触发时 `if (!isRegistered)` 仍为真，导致用户刚完成升级验证，240ms 后登录抽屉又重新弹起，关注或评论未能生效。（对比 `usePostToggles.ts:70-75` 与 `NearbyPage.tsx:936-968` 因拆出了无 `!isRegistered` 判断的内层函数而正常。）
   - **改法**：效仿 `usePostToggles.ts` 与 `NearbyPage.tsx`，把实际执行体拆为不含 `!isRegistered` 判断的内层函数（`toggleFollowAuthorNow` / `openComposerNow` / `submitCommentNow` / `followToggleNow` / `toggleFollowItemNow`），`requireRegistered(...)` 只传入内层函数；`PostDetailPage.tsx:525` 同时保留 `opener`（`'entry'` / `'bar'`）与 `reveal` 以便续接后焦点可正确回归。

2. **H-2｜广场空状态「发一篇」未接入游客登录拦截，游客切到「关注」Tab 或隐藏演示后可直接打开发帖抽屉**  
   - **位置**：`src/app/plaza/PlazaPage.tsx:535-541`（对比页头按钮 `:385`）
   - **问题**：页头「发帖」已改为 `openPostComposer`（走 `AppRoot` 游客拦截），但 `EmptyState` 里的「发一篇」仍调用本地 `openComposer`（`:227-234`）。游客在广场切到永远为空的「关注」Tab 或关闭「显示演示帖子」时，点「发一篇」会直接打开发帖抽屉，写完点发布才因 `403 auth_required` 触发全局 `onAuthRequired` 在发帖抽屉上叠一层登录抽屉且丢失续接意图。
   - **改法**：将 `src/app/plaza/PlazaPage.tsx:538` 的 `onClick={openComposer}` 改为 `onClick={openPostComposer}`（若本地 `openComposer` 不再被使用可一并移除）。

---

## 遗留小项（中 / 低，可记入 `docs/STATUS.md` 或顺手修）

- **中 1｜`src/app/settings/PasswordRow.tsx:205,236`（同类 `PasswordLogin.tsx:172`、`ForgotPassword.tsx:188`）**｜实测截图 `v1.3-3-password-change-wrong-old-mobile.png` 显示：用户在底部点「保存密码」且旧密码错误时，`oldPasswordRef.current?.focus()` 把滚动区拉到输入域顶部，导致上方的「当前密码」`<label>` 被滚动容器上沿裁掉一半，且 `focus-ring` 上缘紧贴 `py-1`。**改法**：滚动容器改为 `py-2 scroll-pt-9 scroll-pb-4`（或在输入框组加 `scroll-mt-9 scroll-mb-4`），保证程序回焦时标签与焦点环完整可见。
- **中 2｜`src/app/me/FootprintPage.tsx:143`**｜「碰面过的切片」点亮条仍用 `grid-cols-6`，第 7 切片「其他」在 `0 / 7` 下孤立折到第二行首列且无垂直行距。**改法**：改为 `grid-cols-4 gap-y-3 sm:grid-cols-7`（375px 下 `grid-cols-7` 单格仅 ~47px 会截断「下楼放风」，4+3 排布在手机端更均衡，≥640px 单行七格）。
- **中 3｜`src/components/SliceBar.tsx:76,98`**｜1280px 桌面中栏宽 600px，当前 `xl:px-2`（16）+ 6×`xl:gap-1`（24）+ 7 项 `xl:px-2.5 / xl:gap-1.5 / 18px`（308）+ 18 个汉字按 `--text-sm: 15px`（270）总宽约 **618px > 600px**；虽在 `emit-step1-desktop.png` 中 7 枚标签文字未裁切，但在右侧内边距与非 PingFang 回退字体下有轻微横向可滚风险（`nav-shell.spec.ts:175` 仅断言了 1024px）。**改法**：收紧为 `xl:gap-0.5 xl:px-1.5` 与 `xl:px-2`（总宽降至 ~574px ≤ 600px），并将 `lg:text-[13px]` 规范为令牌 `lg:text-xs`，E2E 补测 1280px `scrollWidth <= clientWidth`。
- **中 4｜`src/app/plaza/PostDetailPage.tsx:613-618,739-764,849-873`**｜≥1024px 帖子详情右栏（`inRail`）的评论框与 `@` 按钮对游客直接开放输入，直至点「发送」才拦截（与 `<1024px` 点「说点什么」即拦不一致）；若游客随后切换账号而非原地升级，已键入草稿会丢失。**改法**：在修复 H-1 的基础上，评估在 `inRail` 聚焦 / 点 `@` 时同步提示「登录后即可评论」或保持只读触发拦截。
- **低 1｜`src/app/shell/ComposeActionSheet.tsx:8-32`**｜`pick(next)` 的 `setTimeout(next, 240)` 缺少防连点锁与卸载清理，且在 `prefersReducedMotion()` 下仍固定等待 240ms。**改法**：加 `closingRef` + `timerRef` 清理，并将等待时长改为 `prefersReducedMotion() ? 0 : SHEET_OUT_MS`。
- **低 2｜`src/app/me/ForgotPassword.tsx:206-209,234-241`**｜已发码后若用户修改账号输入框，`sentFor !== account.trim()` 仅在提交时报错，但旧的 `auth-forgot-sent` 中立提示与 `demoCode` 仍留在屏幕上。**改法**：仅在 `sentFor === account.trim()` 时显示 `auth-forgot-sent` 与 `demoCode`（冷却计时保留）。
- **低 3｜`src/app/me/PasswordLogin.tsx:83,290`、`src/app/settings/PasswordRow.tsx:230`、`src/app/me/ForgotPassword.tsx:274`**｜`PasswordLogin` 未接收 `AuthDrawer` 的 `emailOnly` 配置，纯邮箱模式下仍显示「手机号 / 邮箱验证码登录」；此外长表单底部的 `formError` 在 375px 屏可能落于折叠线下。**改法**：透传 `emailOnly` 切换文案，并在 `formError` 出现时 `scrollIntoView({ block: 'nearest' })`。
- **低 4｜文档与注释同步**｜`docs/DESIGN.md:119,156,238,245,414` 与 `src/components/SliceBar.tsx:14` 注释仍写「六个话题」/ 旧 `6px`、`12px` 内边距；`src/components/slice-icons.ts:60` 注释写「右上小星点」而实际坐标 `(18, 17.5)` 位于右下；`docs/data/v1.3-3-auth-guest-slices.md:147` 写「WCAG 对比度 ≥ 4.9:1」，而浅色 `#7d6b8a` 实测对 `--bg` 为 `4.51:1`、对 `--surface` 为 `4.84:1`（仍高于 §1.4 的 `3.8:1` 基线）。

---

## 复审（2026-12-03，负责人只核对阻塞项修复 diff）

- **H-1 已关闭**：`PostDetailPage.tsx`（`toggleFollowAuthor` / `openComposer` / `submitComment`）、`UserProfilePage.tsx`（`handleFollowToggle`）、`FollowListPage.tsx`（`handleToggleFollow`）均拆为「外层判 `isRegistered` + `requireRegistered(内层)`」与不含门禁的内层 `*Now`，续接只调内层；`openComposerNow` 续接保留 `opener` 与 `reveal`。
- **H-2 已关闭**：`PlazaPage.tsx` 空状态「发一篇」改调 `openPostComposer`（走 `AppRoot` 游客门禁），本地 `openComposer` 已删除。
- 顺手已修：中 1（`PasswordRow` 滚动区 `py-2 scroll-pt-9 scroll-pb-4`）、中 2（`FootprintPage` `grid-cols-4 gap-y-3 sm:grid-cols-7`）、中 3（`SliceBar` lg/xl 收紧）、低 4 中契约对比度数值。
- 验证：`test:e2e:local` 0 败（含 `guest-readonly.spec.ts`、`plaza-comments`、`social-graph`）、`test:e2e:smoke` 62/62。
- **结论：通过（可合并）**。中 4 与低 1–3 记入 `docs/STATUS.md` 遗留小项。
