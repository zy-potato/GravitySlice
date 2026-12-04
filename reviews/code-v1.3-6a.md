# code-v1.3-6a 发版终审（R2）

- 审查范围：未提交工作树 diff（不含 `.claude/`、`.mcp.json`、`AGENTS.md`、`.codex/`、`.cursor/`、`.vscode/`）+ 未跟踪的 `SheetRoot.tsx` / `useKeyboardInset.ts` / `RangeSwitch.tsx`，另加已提交未发版的热修 `ac49b19`（`server/src/sms/index.ts`）
- 日期：2026-12-04｜审查员：code-reviewer（Opus）

## 结论：可合并 / 可发版（无阻塞项）

已核对：
- **契约零变化**：工作树中 `src/data/**`、`src/lib/**`、`server/**` 都没有改动，相对 HEAD~1 只有热修动了 `server/src/sms/index.ts`。界面 diff 里没有新增 `data.*` 调用、轮询或请求。`data-testid` / `aria-label` 只做了搬移，没有删除：`admin-overview-range-*` 和「统计区间」挪进了 `RangeSwitch`，`share-card-*`、`search-clear-tag` 改成新写法后保留；另新增了 `admin-funnel-range-*`。
- **键盘适配**：`rg "Drawer.Root" src` 已清零，16 个 `SheetRoot`（15 个文件，`PostEditSheet` 里有 2 个）全部是受控 `open`，不存在因为不受控而没启用 inset 的抽屉。引用计数在 StrictMode 双挂载、嵌套抽屉和页面 `.kb-dock` 并存这三种情况下只装一套监听，计数归零时卸掉 4 个监听，取消已排队的帧，并清理 `data-keyboard` 和两个变量。`window` 只在 effect 里访问；没有 `visualViewport` 时返回空卸载函数；缩放和地址栏伸缩用阈值排除掉了。
- **分享卡**：图片带 `crossOrigin='anonymous'`，4 秒超时，`settled` 防止重复触发。`toDataURL` / `toBlob` 抛 SecurityError 时会被吞掉，降级为无图版或提示。objectURL 在 1 秒后 revoke。二维码内容只有 `payload.url`，`ShareCardPayload` 里没有任何坐标或位置字段。
- **`formatCompactCount`**：NaN、Infinity、null 都返回「—」；负数先取绝对值选单位再保留符号；亿级正常。**`RangeSwitch`**：radiogroup + roving tabindex，方向键循环并跟着移动焦点，键盘可达。
- **发版脚本**：`bash -n` 通过。`git status --porcelain -- <paths> || true` 在 `set -euo pipefail` 下不会误退出，pathspec 不存在也不报错，未跟踪文件同样会被拦。`server/`、`src/`、`package.json`、`pnpm-lock.yaml` 都在白名单里，`server/**/Dockerfile` 被 `server` 覆盖。密钥扫描的正则没有被削弱。`find dist/assets -mtime +7` 只作用于 `assets/`，碰不到 `index.html`、`admin/index.html` 和 `public/` 下的静态文件。
- **首包**：`VITE_DATA_MODE=api pnpm vitest run tests/unit/bundle-budget` 5/5 通过（主站 < 150KB，后台独占 < 60KB）。另把 api 模式构建到临时目录，用脚本同款正则加 `api_key|secret|Bearer` 扫了一遍，没有命中。
- **热修 `resolveSdkClass`**：在 `server/` 下用原生 Node ESM 实测，`@alicloud/dypnsapi20170525` 的 `default` 是 object、`default.default` 是 function，具名导出在顶层和 `default` 上都有；`openapi-client.Config` 也一样，与候选顺序吻合。`tests/unit/sms.test.ts` 11/11 通过。报错信息里只有导出名，不带凭证。
- **红线**：diff 里没有新增 `console.*`、`localStorage`、坐标、手机号或 token。

## 阻塞问题（高）

无。

## 遗留小项（记入 STATUS，不阻塞本次发版）

- 中 M-1 `scripts/build-push-prod.sh:59` `BUILD_PATHS` 漏了三项：`admin`（后台入口 `admin/index.html`，`vite.config.ts:85`）、`pnpm-workspace.yaml`（`server/Dockerfile:10/19` 会 COPY 进 api 镜像）、根目录 `.dockerignore`（api 构建上下文是 `.`）。这几处改了没提交时 TAG 会和产物对不上。改法：补进数组。不存在的 `tsconfig.app.json` 和 `tsconfig.node.json` 顺手删掉。
- 中 M-2 `scripts/build-push-prod.sh:177-180` 和 `docs/DEPLOY.md` §2.2 / §8 第 8 步：清理旧分块要靠「远端 mtime = 本次同步时间」，但 `rsync -a` 保留的是本机构建时的 mtime。如果用了 7 天前的 `dist/`（比如 `--only api` 跑完照抄打印的命令），`find -mtime +7 -delete` 会把当前在用的分块全删掉，线上白屏。改法：rsync 加 `--no-times`（写成 `rsync -avz --no-times dist/ …`），让远端 mtime 等于同步时间；同时把 dist 的 rsync 和 find 两行只在 scope 为 `all` 或 `web` 时打印。本次发版是新构建，不受影响。
- 低 L-1 `src/admin/overviewLib.ts` `formatCompactCount`：99,995,000～99,999,999 这一段会显示成「10,000万」。改法：先取舍入后的商，≥ 10000 时升级到「亿」。
- 低 L-2 `OverviewPage.tsx` 的 `Metric`：数字缩写后，带 `testId` 的 `dd` 文本变成「12.3万123,456」，`admin.spec.ts:283` 的 `/^\d[\d,]*$/` 在 ≥ 10 万时会失败。改法：testId 挂到 `aria-hidden` 那个 span 上，或者断言改用 `title`。
- 低 L-3 `useKeyboardInset.ts:102` 里 `revealInSheet` 用的 rAF 和 `ShareCardSheet.tsx:614` 首帧等待用的 `setTimeout` 都没在卸载或取消时清掉。已有 `isConnected` 和 `cancelled` 守卫，没有功能影响，可以顺手清。
- 低 L-4 `ShareCardSheet.tsx` 的 `useCardRender`：抽屉关闭后，导出画布和 dataURL 还留在 state 里，直到组件卸载（懒加载，只占一份）。可以在关闭时释放。
