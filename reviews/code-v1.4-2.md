# Code Review — V1.4-2 创作与对话输入

- **审查结论**：**可合并**（无阻塞项；3 项中优先级体验/可访问性缺口与 2 项低优先级建议记入后续遗留小项）
- **审查范围**：`useVisualViewport`、`bodyScrollLock`、`FormModal`、`SheetRoot`、`PlacePickerDrawer`、`EmitDrawer`、`PostComposer`、`PostEditSheet`、`CommentComposer` / `CommentInputOverlay`、`PostDetailPage`、`PostActions`、`DmRoomPage`、`MeetRoomPage`、`ShareCardSheet`、`PasswordLogin`、`AuthDrawer`、`src/styles/index.css` 及 V1.4-2 E2E 用例

## 验证摘要

- **类型与静态检查**：`pnpm typecheck && pnpm lint` 全量通过（0 error）。
- **首包预算**：`pnpm test tests/unit/bundle-budget.test.ts` 5/5 通过；`FormModal`、`useVisualViewport`、`bodyScrollLock` 均只被 `lazySheets.ts` / `lazyPages.ts` 懒加载页面/弹层引用，**0B 混入主站首包**，且移除 `SheetRoot` 中 `useKeyboardInset` 进一步收窄主包。
- **底座与清理核查**：
  - `useVisualViewport`：事件（`vv.resize/scroll`、`window.resize`）与 `rAF` 清理完整；`scale >= 1.05` 与 `delta <= 120` 边界防护、`offsetTop` / `bottomGap` 计算正确；`src/` 下已无 `useKeyboardInset`、`html[data-keyboard]`、`--kb-*`、`.kb-dock` 活跃代码引用。
  - `bodyScrollLock`：引用计数对称、防重复释放、`lockCount === 0` 精确恢复原 `overflow`，`FormModal` 与 `CommentInputOverlay` 共用一致。
  - `FormModal` 历史栈与焦点：`EmitDrawer` / `PostComposer` 的 `closeFocusTarget` 在 `FormModal` rAF 中单次消费；`PostEditSheet` 的 `dirty={hasChanges}` 与 `save()` 补丁口径一致、保存与冲突关闭不误弹确认框。
  - **V1.4-1 遗留闭环**：`ShareCardSheet`（L-1）`paintCard` 异常分支归零画布 + `latestRenderRef` 卸载释放闭环；`PasswordLogin` / `AuthDrawer`（L-2）依赖收窄为 `hasSliceId` 且 `!open` 即清手机号/邮箱/验证码草稿，均验证通过。
  - **隐私红线**：零精确坐标、零密钥泄漏。
- **工作区提醒**：`git status` 含本地工具配置变更（`.claude/`、`.mcp.json`、`AGENTS.md`、`.codex/`、`.cursor/`、`.vscode/`），提交本里程碑时勿混入。

## Blocking Issues（高）

- 无。

## Non-blocking Issues（中 / 低）

- **（中）M-1：`CommentInputOverlay` 的 `Escape` 优先级未覆盖鼠标展开的 `@` / 表情面板，且缺少 `Tab` 焦点陷阱**（`src/app/plaza/CommentComposer.tsx:106-110,278-284`、`src/app/plaza/PostDetailPage.tsx:815-846,866-869`）：
  - `mentionTrigger` 与 `emoji.button` 均带 `onMouseDown={(e) => e.preventDefault()}` 使焦点留在 `<textarea>`，且 `comment-mention-picker` 无 `Escape` 监听；点击展开 `@` 或表情面板后按 `Escape`，会直接触发 `onEscape()` → `closeDock()` 收起整条浮层，而非先关闭子面板（仅键盘打开表情面板、焦点在 `GsEmojiPicker` 内时才先关面板）。同时 `comment-overlay-dock` 声明了 `role="dialog" aria-modal="true"` 但未约束 `Tab` 循环。
  - 建议：`Escape` 按 `emoji.open` → `mentionPickerOpen` → `closeDock()` 逐层收起，并为 `comment-overlay-dock` 复用 `trapTabKey`。
- **（中）M-2：`DmRoomPage` / `MeetRoomPage` 的 `useStickToBottom` 在 Android `resizes-content` 弹键盘或展开表情面板时不自动贴底**（`src/app/messages/DmRoomPage.tsx:1225-1229`、`src/app/meet/MeetRoomPage.tsx:782-786`）：
  - Android Chrome 在 `interactive-widget=resizes-content` 下布局视口同步收缩，`useVisualViewport` 返回 `active: false, height: 0`；展开表情/贴纸面板或输入框多行增高导致消息区 `clientHeight` 缩小时 `viewportHeight` 也不变，贴底 effect 不触发，最新消息会被顶出底部可见区。
  - 建议：用 `ResizeObserver` 监听内部 `scrollerRef` 尺寸收缩，在 `nearBottom.current` 为真时同步 `el.scrollTop = el.scrollHeight`。
- **（中）M-3：`PostComposer` 进入草稿列表与图片/视频裁剪子视图时焦点落回 `document.body`**（`src/app/plaza/PostComposer.tsx:1463-1466,1495,1679,1738`）：
  - 迁入 `FormModal` 后 `focusKey="composer"` 为常量；点击底栏「草稿」或缩略图后触发按钮随视图切换卸载，未主动把焦点移交给 `titleRef`，键盘焦点落空且读屏不播报新子视图标题（`openPlaceSearch` 已手动聚焦不受影响）。
  - 建议：进入 `draftList` / `viewing` 时在 `requestAnimationFrame` 中聚焦 `titleRef.current`。
- **（低）L-1：`PostEditSheet` 正文字数计数在表单标签与底栏重复渲染**（`src/app/plaza/PostEditSheet.tsx:286-295,370-380`）：`{textLength} / {POST_TEXT_MAX}` 及对应 `sr-only` 文案在 `<FieldLabel aside>` 与 `footer` 同时出现两次，保留一处即可。
- **（低）L-2：`localOnly` 降级提示条在 `<1024px` 与 `h-dvh` 会话页叠加引发外层滚动**（`src/app/shell/AppShell.tsx:195`、`src/app/messages/DmRoomPage.tsx:534`、`src/app/meet/MeetRoomPage.tsx:329`）：仅站点退回本机演示模式出现 `LocalOnlyNote` 时，文档总高会比 `100dvh` 多出条高，产生双滚动条。
