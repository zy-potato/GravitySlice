# code-v1.3-6b：R3 发版终审（前端 T1 / T2 + 发版配置）

- 日期：2026-12-04｜审查员：code-reviewer（只读）｜基线 `8debbad`，看 `git diff` 与未跟踪文件；B1 防刷沿用 `reviews/code-v1.3-6b-register.md`，本轮不重审
- 验证：
  - `pnpm typecheck`（含 server）通过；`vitest run src/admin/overviewLib.test.ts` 7 条全过
  - `VITE_DATA_MODE=api pnpm build` 通过。主首包按 index.html 入口和 modulepreload 计 30 个文件，JS gzip 150,236 B，即 **146.7 KiB，低于 150**。后台独占部分约 15.7 KB，其中 `admin-*.js` 为 13.66 KB，**低于 60**
  - `ComposeActionSheet`、`ShareCardSheet`、`UserProfilePage` 和后台各页都没有进入首包清单，懒加载边界没有变
  - 在 dist 中查 key、secret、Authorization 等密钥形态，零命中

## 结论：可发版（无高项）

逐项核对结果：
1. **契约零变化**：前端没有新增数据字段和接口调用。后台页面引用的字段与改动前完全一致，只多了一个 `openPostComposer`，这是外壳已有的能力。B1 新增的错误码只复用了现有的 `rate_limited` 和 `unavailable`，前端不用改。`/api/config/public` 的 `inviteRequired` 由前端实时读取，有 30 秒缓存，与 compose 默认值的修改没有冲突。
2. **testid**：没有改名或删除。`appeal-empty`、`report-empty`、`admin-overview-refresh`、`admin-overview-dau-sparse` 只是改由 `EmptyState`、`AdminRefreshButton`、`TrendCard` 通过 props 渲染，值不变。新增了 `moderation-filter-*`。
3. **隐私**：diff 中没有坐标字段，也没有新增 `console.*`。后台没有展示原本不展示的字段。B1 新增的 warn 日志只记 `{channel, purpose, used, cap}`，不含个人信息。
4. **其余核对点**：
   - `useKeyboardInset` 的引用计数和 240ms 延迟拆除都正确：重新挂载会先清计时器再复用监听；拆除时会取消 reveal 和 rAF 并清除变量；计时器回调里再次检查 `users`，快速连续开关不会泄漏，路由卸载也不会泄漏。
   - 分享卡关闭 300ms 后释放画布。如果 300ms 内重新打开，计时器会被清掉、预览保留；超过 300ms 后再打开，`doneKey` 已清空，会重画。保存时 `toBlob` 在调用当刻就拷贝了位图，不受随后释放的影响。
   - `ConfirmDialog` 的依赖只剩 `open`，最新的 onCancel 和 busy 改由 ref 读取，焦点只在落回 body 时才归还，逻辑正确。
   - 趋势图的指针和键盘事件都是 React 合成事件，不需要手动清理。卡片以 `range` 作为 key，切换区间会整卡重挂，不会出现 `active` 越界。

## 阻塞问题（高）

无。

## 发版必做核对（不改代码，负责人在发版时执行）

- **线上 `.env` 显式值会覆盖 compose 默认值**。旧版 `.env.prod.example` 里明写了 `GS_INVITE_REQUIRED=true` 和 `GS_SMS_DAILY_CAP=500`，线上 `.env` 如果是从它复制的，本次把 compose 默认值改成 `false` 和 `200` **不会生效**，邀请码仍然必填。邮箱和注册的三个新变量线上 `.env` 里应该还没有，会按 compose 默认值 20/90/10 生效。
  - **核对方法**（不读整份 `.env`，只看这几行，均为非密钥）：由用户在服务器执行 `grep -E '^(GS_INVITE_REQUIRED|GS_SMS_DAILY_CAP|GS_EMAIL_|GS_REGISTER_IP_)' /opt/gravityslice/.env`。如果有 `GS_INVITE_REQUIRED=true` 就删掉或改成 `false`，`GS_SMS_DAILY_CAP=500` 建议删掉或改成 `200`。**不要**把本机 `.env.example` 里注释掉的放大值（10000、100000）带到线上。
  - **生效与验证**：发版脚本用的是 `up -d --wait`，会重建 api 容器并重新读取 env，这样就够了；手工操作时**不能只用 `restart`**，它不会读取新的 env。发版后执行 `curl -s https://gravityslice.cn/api/config/public`，期望看到 `"inviteRequired":false`。注意这个接口有 30 秒 Cache-Control。限额是否生效可以用 `docker compose -f docker-compose.prod.yml exec api printenv GS_EMAIL_DAILY_CAP GS_REGISTER_IP_DAILY_LIMIT GS_SMS_DAILY_CAP GS_INVITE_REQUIRED` 只打印这 4 个变量。上面两步服务器操作都要先经用户同意。
- compose 新增的 env 名与 `server/src/config.ts:285-287` 逐一对应（`GS_EMAIL_IP_HOURLY_LIMIT`、`GS_EMAIL_DAILY_CAP`、`GS_REGISTER_IP_DAILY_LIMIT`），默认值也一致（20/90/10）。本机 `docker-compose.yml` 放大到 10000/100000/10000，只影响本机。回滚到旧镜像时，旧镜像会忽略多出来的 env，不受影响。

## 遗留小项（中 / 低，不阻塞，记入 STATUS）

- **M-1 `src/app/shell/ComposeActionSheet.tsx:78-84`：ref 回调返回的清理函数不会被调用，每打开一次面板就泄漏一个 `resize` 监听和一棵脱离文档的面板 DOM。**
  - 原因：vaul 1.1.2 的 `composeRefs` 会丢掉 ref 回调的返回值（`node_modules/vaul/dist/index.mjs:349-350`，写法是 `refs.forEach(setRef)`），React 19 因此按旧语义用 `null` 再调用一次，而这里 `if (!node) return` 直接返回，监听没有移除。手机宽度下同样会挂上监听，只是 `place` 立即返回。
  - 改法：用 `useRef<(() => void) | null>` 保存卸载函数，在回调开头先执行并清空它；`node` 为 null 时直接返回。也可以改为 `useLayoutEffect([open])` 配合 `useRef` 拿节点来定位。
- **L-1 `src/components/ShareCardSheet.tsx:614-645`**：抽屉打开时如果 payload 的 key 变了，或者首帧 `plain` 设置后被取消，旧画布没有执行 `releaseCanvas`，只能等 GC 回收。可以在 `setState` 替换前对旧的 `render` 执行释放，与关闭时的释放同一口径。
- **L-2 `src/admin/components/AdminLayout.tsx:64`**：导航 `nav` 已经加了 `relative`，按钮的 `offsetLeft` 已经是相对 nav 的值，再减 `nav.offsetLeft` 是多余的。现在 `nav.offsetLeft` 为 0，所以没有实际影响，删掉那一项即可。
- **L-3**：机审「下架」和专题「删除」新增了二次确认（`ModerationQueuePage.tsx:171`、`CollectionAdminPage.tsx` 的 `deleteTarget`），但没有 E2E 覆盖，`tests/` 里搜不到 `moderation-reject`。建议在 V1.4 补一条「点下架 → 确认 → 列表移除」。
- **L-4 `src/admin/components/ConfirmDialog.tsx:57-60`**：下架或删除成功后触发按钮所在行会被移除，`previous.isConnected` 为 false，焦点落回 body。可以让调用方在处置后把焦点移到页标题；`AdminPageHeader` 已支持 `headingRef`。
