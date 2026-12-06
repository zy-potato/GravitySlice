# Code Review — V1.4-1 输入底座与账号编辑全屏化

- **审查结论**：**可合并**（复审通过：2 项高项与 2 项中项均已验证闭环，仅剩 2 项低优先级建议记入后续遗留小项）
- **审查范围**：`FormModal`、`ProfileEditSheet` / `avatarMedia`、`authCode` / `authFields` / `PasswordRow` / `ForgotPassword` / `PasswordLogin` / `AuthDrawer`、`DeleteAccountSheet`、`AdminSliceIdSheet`、`ComposeActionSheet`、`ShareCardSheet`、`src/admin/**`、`index.html`、`admin/index.html`、`src/styles/index.css`

## 验证摘要

- **类型与静态检查**：复审修复后重跑 `pnpm typecheck && pnpm lint` 全量通过（0 error）。
- **单测与首包预算**：`tests/unit/password-rules.test.ts`（5/5）、`tests/unit/bundle-budget.test.ts`（5/5）、`tests/unit/sms.test.ts` 及单独验证的 `tests/unit/password.test.ts`（12/12）全部通过。`FormModal` 仅由懒加载抽屉（`lazySheets.ts`）与懒加载 `SettingsPage`（`lazyPages.ts`）引用，**0B 混入主站首包**。
- **F6 / F7 与安全红线**：`evaluatePasswordRules` 与 `src/lib/password.ts` 规则完全一致；密码明文状态清理、找回密码防枚举中立提示及零坐标 / 零密钥红线均保持完好。
- **工作区提醒**：提交本里程碑时注意勿混入本地工具配置（`.claude/`、`.mcp.json`、`.codex/`、`.cursor/`、`.vscode/`）。

## Blocking Issues（高）— 均已修复闭环

- ~~**H-1：`FormModal` 关闭归还焦点时机早于 React `ref` 挂载导致 `preferFallbackFocus` 失效**~~（已验证修复，`src/components/FormModal.tsx:269-313`）：`preferFallbackFocus` 与 `fallbackFocusRef.current?.()` 求值及目标计算已全部延后至 `requestAnimationFrame` 内（在 `commitLayoutEffects` 挂载 `bannerRef` 之后执行），并在重开（L274–277）与卸载（L305–313）时通过 `restoreRafRef` 取消未执行的 rAF。
- ~~**H-2：`ComposeActionSheet` 桌面非模态菜单再次点击左栏「发起」按钮无法收起**~~（已验证修复，`src/app/shell/ComposeActionSheet.tsx:123-157`、`tests/e2e/v141-form-modal.spec.ts:144-155`）：`pointerdown` 命中 `[data-compose-anchor]` 时挂一次性捕获 `click` 拦截器（点击后立即自清，400ms 兜底清理；effect cleanup 不提前移除以免漏拦随后派发的 `click`），且已补对应 E2E 断言。

## Non-blocking Issues（中 / 低）

- ~~**（中）M-1：`ProfileEditSheet` 异步选图取消与外部关闭路径 ObjectURL / `savedRef` 清理缺口**~~（已顺修闭环，`src/app/me/ProfileEditSheet.tsx:141-152,180,350,422`）：`preparing` 已纳入 `busy` / `handleClose`；外部关闭时由 `useEffect([open])` 兜底释放；保存成功处同步置空 `pendingRef.current = null` 避免误删已保存头像。
- ~~**（中）M-2：`FormModal` 焦点陷阱与子步骤聚焦细节**~~（已顺修闭环，`src/components/FormModal.tsx:164-180,323-358,569-572`）：`FOCUSABLE_SELECTOR` 已排除 `[tabindex="-1"]` 并以 `closest('[aria-hidden="true"]')` 过滤隐藏子树；子步骤切换传入 `force = !isFreshOpen` 避免复用的顶栏按钮阻断首字段聚焦；点击未保存弹窗遮罩关闭已归还焦点至 `titleRef`。
- **（低）L-1：`ShareCardSheet` 卸载时兜底释放 Canvas**（`src/components/ShareCardSheet.tsx:582-590,665-675`）：打开态或关闭 300ms 退场窗内直接卸载时，timer 被清而未释放当前 Canvas，`paintCard` 异常分支也未归零临时画布；可记入遗留小项后续补 `latestRenderRef` 卸载清理。
- **（低）L-2：`PasswordLogin` 依赖收窄与 `AuthDrawer` 关闭即清草稿**（`src/app/me/PasswordLogin.tsx:85`、`src/app/me/AuthDrawer.tsx:171-213`）：`PasswordLogin` `useLayoutEffect` 依赖可收窄为 `Boolean(sliceId.trim())` 减少每键上报；`AuthDrawer` 可在 `!open` 时即清手机号/邮箱/验证码草稿（密码子组件已随 `FormModal` 返回 `null` 卸载释放）。
