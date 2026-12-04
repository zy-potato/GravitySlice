# V1.3-6a 成员 A 开发报告：T1 抽屉键盘适配 + T2 第①批精修

## T1 成因（读 node_modules/vaul/dist/index.mjs 1.1.2）
1. `repositionInputs` 的 visualViewport 回调（约 L1113–1166）把抽屉 `bottom` 设成 `innerHeight − vv.height`（键盘高），**不看 `vv.offsetTop`**。iOS 聚焦时仍会把可视视口下移（`preventScrollMobileSafari` 的 `translateY(-2000px)` 拦不住程序聚焦，在新系统上也不可靠），下移量约等于键盘高。结果抽屉被抬高两次：顶部越出可视区，落到状态栏下面；底边和键盘之间空出约一个键盘高（真机截图里那约 40% 屏高）。
2. 只监听 `resize`，不监听 `scroll`。键盘弹出后 iOS 再平移可视视口，抽屉位置不会更新。
3. 键盘收起后把抽屉 `height` 写死成第一次量到的像素值，之后内容变多也撑不开。
4. 两份 `revealAboveKeyboard` 都用 `scrollIntoView`。它会连带滚动视口，在 iOS 上又触发一次平移。

## 方案（一套机制）
- `src/components/useKeyboardInset.ts`：用引用计数挂一套全局监听（vv `resize` + `scroll`、`focusin`/`focusout`，rAF 合并）。判断键盘已弹出的条件：焦点在文字输入框上、`innerHeight − vv.height > 120`、`vv.scale < 1.05`。满足时在 `<html>` 上挂 `data-keyboard`，并写两个变量：`--kb-overlap = innerHeight − offsetTop − vv.height`、`--vv-height`。然后只改抽屉内滚动容器的 `scrollTop`，把聚焦字段和它上方的 label 滚进可见区，不碰视口。另外导出 `afterKeyboardSettles`，合并原来的两份 reveal。
- `src/components/SheetRoot.tsx`：替代 `Drawer.Root`，关掉 `repositionInputs`，打开期间启用上面的 hook。全站 15 处 Root 都改用它，以后新抽屉也一律用它。页面背后的滚动锁仍由 Radix 的 RemoveScroll 和 vaul 的 body fixed 负责。
- `index.css`：键盘弹出时抽屉 `bottom: --kb-overlap`，`max-height` 封顶到可视区，顶部离屏幕上沿留 `max(safe-top, 12px)`。底部安全区和站点标识的留白移到键盘后面，按钮紧贴键盘。贴底输入条加 `.kb-dock` 类，同样处理；帖子详情在 ≥768 宽度下底部不留安全区，用 `--kb-dock-inset` 单独修正。
- 页面级输入条：帖子详情评论条、私信、接头房间都加了 `.kb-dock` 并调用 `useKeyboardInset(true)`。原来同样有被平移遮挡和安全区空白的问题。

## T2 改动
- 分享卡：预览图就是导出画布的 `toDataURL()`，深色模式下预览和导出一致（M-7）。画布按 2 倍绘制，导出 1500 宽 PNG。手机上可以长按图片存相册，在不支持下载的微信内置浏览器里也能用。二维码位置叠一层同矩阵的矢量码，`pointer-events:none`，电脑屏幕上直接扫也清楚；外层 `share-card-qr` 补上 `role="img"`（原 aria-label 保留）。原 HTML 预览里的文字放进 `figcaption.sr-only` 给读屏用，`share-card-slice-id` 和 `share-card-category` 留在那里。`wrapLines` 改为：拉丁词和 #话题 整体不拆，标点不出现在行首，开括号不留在行尾，省略号前去掉逗号顿号（M-6）。关闭键改成 44px。头像或封面先等 450ms 再出图，等不到先出无图版，图到了再换上；跨域污染或不支持 Canvas 时降级，有失败态和骨架。
- 「发起」面板：↑↓/Home/End 在两项之间移动焦点；按下时立即铺底色。副标题原文「1–3 小时自动消失」和实际有效期 15–120 分钟不符，改为「最长 2 小时自动消失」。外壳行为没改。

## 自检截图（`reports/2026-12-03-v1.3-6a-A/`）
`{m-light,m-dark,d-light}-kb-{auth,profile-name,profile-bio,emit-note,emit-place,post-comment}.png`：375×812 WebKit 和 1280×800 Chromium，用 `page.evaluate` 改写 `visualViewport.height/offsetTop` 模拟 336px 键盘，灰块是模拟键盘。数值核对：抽屉底边 = 可视视口底边（无平移 476/476，iOS 平移 336 时 812/812），顶边 ≥ 可视区顶 + 12，聚焦字段在内部滚动区里。键盘收起后 `data-keyboard` 清掉，抽屉回到原高，没有残留内联 height 或 bottom。`{m,d}-{light,dark}-{compose,share-post,share-profile}.png` 为 T2。375 和 1280 都没有横向溢出。

## 已知问题
- iOS 真机还没验证：状态栏在 Safari 里是否算进可视视口、浮动地址栏是否算进可视视口，这两点只能真机确认。顶部 12px 留白的写法是 `max(safe-top, 12px)`。
- 电脑宽度下「发起」面板仍从中栏底部弹出，离左栏的触发按钮较远（外壳行为，本轮没动）。

## R1 收口（design-v1.3-6a M-1 / L-2 / L-3）
- **M-1 底栏留白口径**：`index.css` 键盘弹起规则改成用变量 `--kb-sheet-inset`（缺省 = `safe + badge`），抽屉 `bottom` 的下移量和 `max-height` 加回的量都取这个变量。新增 `.kb-sheet-inset-max`（`--kb-sheet-inset: max(0px, safe − 12px)`），挂在底栏写成 `max(Npx, safe)` 的四个抽屉的 `Drawer.Content` 上：发起信号 `EmitDrawer`、发帖 `PostComposer`（含草稿视图与发布失败底栏）、编辑帖子 `PostEditSheet`（报告没点名，同样是 `max(12px,…)`）、选地点 `PlacePickerDrawer`。键盘弹起时这几个抽屉的主按钮离键盘上沿为 `max(N, safe) − max(0, safe − 12) ≥ 12px`；键盘没弹起时这条规则不生效，外观不变。
- 全站 SheetRoot 底栏核对（`rg "safe-area-inset-bottom" src/app src/components`）：其余带输入框的抽屉（登录、找回密码、密码登录、编辑资料、注销、改密码、管理员引力号）底栏都是 `calc(12px + safe + badge)`，走缺省值即可。无输入框的抽屉（安全、通知设置、隐私、发起面板、帖子更多、分享卡、接头成员）不会弹键盘，不用改。其中接头成员抽屉 `MeetRoomPage:928` 写的是 `calc(20px + safe)`，不含 badge，但它没有输入框，不受影响。
- **L-2**：`useKeyboardInset.ts` 头注释第 4 条改成「抽屉内不用 scrollIntoView」，并注明页面级定位（帖子详情回复）仍可用，由 `.kb-dock` 兜底。逻辑没动。
- **L-3**：`ShareCardSheet` 预览 `<img>` 的 alt 改为 `""`，读屏只读 figure 的 sr-only figcaption。testid 没动。
- 验证：`pnpm typecheck && pnpm lint` 通过。`pnpm test:e2e:local tests/e2e/sheet-keyboard.spec.ts`：5 passed、5 skipped（按设备跳过的用例）。另用 scratchpad 里的临时用例（没进 tests/）模拟 safe-area = 34px：375 宽 WebKit 下打开发起抽屉，按 336px 键盘计算，「下一步」底边离可视区底边 12px；去掉覆盖类，也就是修复前的口径时为 0px。截图 `r1-emit-kb-safe34-375.png`。只截了 1 张，没有画出键盘，按钮下方的区域就是键盘位置。
