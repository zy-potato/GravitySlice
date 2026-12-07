# V1.4-4 独立代码与安全审查（含香港发版终审）

## 结论

**复审通过 · 可合并可发版（纯前端发版香港）**：初审检出的 **2 项高危（H-1、H-2）、2 项中危（M-1、M-2）、2 项低危（L-1、L-2）** 均已按建议修复并逐项核验通过；剩余发版前必检项为 `pnpm typecheck && pnpm lint && pnpm test`、`VITE_DATA_MODE=api pnpm build`（确认首包 `<150KB gzip`）及上线前全量 E2E。

## 复审闭环核验

- **【高】H-1（已修复）** `src/app/shell/AppRoot.tsx:117, 710-733, 756`：`handleGuestLoginAuthenticated` 以 `completingGuestLogin`（`try/finally` 守护）暂缓 `<Navigate to={returnTo} replace />` 抢跑，确保 `currentPending.action()` 落库与 `resetPlazaSession({ keepFilters: true })` 完成后再回跳。
- **【高】H-2（已修复）** `src/app/shell/AppRoot.tsx:167-168, 375, 480-481, 526-527`：`resume` 定时器回调执行前立即 `setResume(null)`，且 `onUnauthorized`、`refreshAccount` 已注销分支、`logoutAccount` 均同步清理 `setPending(null)` 与 `setResume(null)`，消除本会话重访 `/login` 误重放与跨账号意图泄露。
- **【中】M-1（已修复）** `src/data/index.api.ts:56-65`, `src/data/publicConfig.ts:25, 60-90`：`index.api.ts` 仅在 `m.peekPublicConfig(mode)` 命中有效缓存时同步快照、不再错缓降级回退值；`publicConfig.ts` 增加 5 秒 `AbortController` 超时并在 `finally` 释放定时器，弱网半开连接下可优雅降级而非卡死骨架。
- **【中】M-2（已修复）** `src/app/login/loginReturn.ts:26-27`, `src/app/shell/AppRoot.tsx:247, 399`：`/login` 回跳校验与 `isLoginRoute` / `onAuthRequired` 统一 `toLowerCase()`，消除 `/LOGIN` 大小写绕过白屏。
- **【低】L-1 / L-2（已修复）** `src/app/login/LoginPage.tsx:116, 560-566`, `src/app/login/LoginCodeForm.tsx:235-237`：`LoginPage` 未就绪态 `emailOnly` 保守默认 `true` 并补等高表单占位；`LoginCodeForm` 在 `authenticateWithCode` 返回后即刻 `setCode('')` 与 `setDemoCode(null)`，不滞留本地验证码。

## 已核验通过项

- **开放重定向**：`sanitizeReturnTo` / `readReturnTo` 拦截 `//`、`/\`、`http:`、`javascript:`、控制字符、单/双重编码及大小写 `/login`，无开放重定向风险。
- **隐私与凭证**：无明文手机号/邮箱/密码/验证码写入存储或日志；电脑左栏 `DEMO_SLICE_EXAMPLES` 仅静态模糊距离文案，零真实坐标与真实用户。
- **首包 `<150KB gzip` 边界**：`LoginPage` 保持 `React.lazy`，`index.api.ts` 仅动态 `import('./publicConfig')`，首包增量 <0.5KB gzip（发版前由 `VITE_DATA_MODE=api pnpm build` 实测确认）。
- **`code-v1.4-3 L-2`**：`DmListPanel` `useTabReselect('messages', ...)` 受 `isActiveFormal && latestRef.current.ready` 双重守卫，游客态、注销冷静期与未就绪态均不误发请求。
- **香港纯前端发版边界**：核对 `git diff --name-only e3f9282`（含当前工作区），零后端、零实时服务、零 DB 迁移改动，确认可纯前端发版。
