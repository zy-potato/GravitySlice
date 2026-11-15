# HANDOFF.md — 会话交接（每次会话结束前由负责人更新，下次会话先读这里）

> 新会话只需读：本文件 + docs/STATUS.md 中当前小里程碑那一节。其他文档按需查，不要整份通读。

## 当前位置（2026-11-15 更新）
- **M3.5-2a 已完成并提交**（统一比例与裁剪，local）。四道全绿（负责人亲自跑：单测 1348 过 7 跳过；E2E 424 过 4 跳过）。code、design 各返工 1 轮后复审可合并。未 push。
- M3-6 清单第 5 项（搜乱码显示「没找到」）仍待用户更新站点函数后复验。
- 下一个小里程碑：**M3.5-2a2 文字封面与标题**（CHANGES 变更 9，用户 2026-11-15 提出并定了四条），用 `/run-milestone M3.5-2a2` 启动；之后才是 M3.5-2b 视频发布。

## 已完成（M3.5-2a）
- 契约 DATA §21（§21.4 是实现登记）；决策在 DECISIONS 2026-11-15 最后四条。
- 后端：`PostAspect`、`POST_ASPECTS`、`POST_ASPECT_DEFAULT`、`closestPostAspect`、`isPostAspect`；`aspect` 进 `PostView`（必有）、`CreatePostInput`、`StoredPost`、`SeedPostInput`；缺失或不合规时按第一张图最接近的比例补（`restoreLocalPosts` 不丢记录）。演示帖 16 条都带比例。
- 前端：`src/app/plaza/crop.ts`（纯计算）、`CropEditor.tsx`（裁剪框、比例切换、按裁剪显示的缩略图）；`compress.ts` 改为 `prepareImage` + `renderCrop`，输出宽 1080；瀑布流按帖子比例、网格统一 3:4、详情轮播按帖子比例限宽居中，全部 cover；旧收窄规则已删。重裁 `coffee-1.webp`、`basketball-2.webp`。
- 测试：tests/unit 的 posts.aspect、crop，posts.contract 与 demo.posts 补了用例；tests/e2e/plaza.spec.ts 用例 12–18 与 F1、F2、D1、D2。报告 reports/test-2026-11-15.md。
- 审查：reviews/code-2026-11-15-m3.5-2a.md、reviews/design-2026-11-15-m3.5-2a.md（各含「复审」一节）。

## 本轮没做的（已记进 STATUS 的 M4-1 行）
- design B4（换比例清空已调好的裁剪）、C2（手机切比例时控件跳动）、D-2（发布多图没有逐张进度）。
- code F8：五个演示素材（约 455KB）没有帖子引用，M3.5-2c 定演示视频额度时决定留或删；F7 比例数值在 `src/data/store.ts` 与 `crop.ts` 各一份。
- 长截图、全景图的工作副本缩放只核过公式和单测，没有用真实长图在浏览器里发过一篇。
- 本轮没有站点改动，所以没有 Qoder 验证清单；用户想在线上看，只需重新发布前端（帖子仍只在本机）。
- M3.5-1 记下的事项不变：M3.5-3a 前必须改 `clearDemoPosts` 连带清拉黑；M3.5-4b 的 `ref` 白名单与补本机访客入口。

## 下一步（按顺序）
1. 用户本地试一下发帖裁剪（`pnpm dev`，打开 /plaza → 发帖 → 选图 → 点缩略图），对手感、比例控件、演示帖有意见就提。
2. M3.5-2a2 文字封面与标题：先在 DATA 加 §22（`title` 契约）；现有纯文字卡（PostCard 的 `post-card-text`、网格引文卡）整体换成文字封面，相关 E2E 断言会失效。
3. M3.5-2b 视频发布（契约里加 `durationMs`、`posterRef`、`focalX/focalY`；展示框复用 `aspect` 与 `AspectSwitch`）→ 2c 播放体验与演示视频（演示媒体总额 15MB，图片已用约 1.9MB）。

## 约定提醒
- **`sites/functions/index.ts` 的 `dev`**：仓库与工作区现在都是 `dev: false`。用户做平台验证时可能临时改成 `true`（未提交），提交时不要带进去。
- 性能报告只写当天日期的新文件（`GS_REPORT_DATE=<今天>`），不改旧报告。
- **同一时间只能有一个 Playwright 在跑**；E2E 占用 5199（local）、5198（站点前端）、5197（假后端）。负责人跑最终四道前先 `pgrep -f "playwright test"`。审查员与前端自起服务用 5175–5177 与自选端口，截图用 `chromium.launch()` 脚本，不用 `playwright test`；本轮 qa 跑 E2E 与 design 用脚本复审并行，没有互相干扰。
- Playwright/Context7/chrome-devtools MCP 仍连不上（查第三方文档用 WebFetch）。`npx` 被 devEngines 拦，用 `pnpm dlx impeccable detect` / `pnpm exec`。
- 成员返工：续接用 SendMessage；升级模型要重开成员并附审查报告路径。成员交付后会再发一条重复的完成通知，核对内容相同即可忽略。
- 后端改 `application` 的参数或表结构要同步通知 qa（harness `tests/support/site-impl.ts`、假库 `SITE_SCHEMA`）。测试 harness 必须给 `application` 传假 `fetch`，不能真的请求高德。
- 前端改界面期间不让 qa 跑 E2E；qa 的单测可以与前端并行，code 审查可以在后端交付后就开始。qa 移除断言时要追问原因。
- 成员改了行为后又补改（字段名、文案）时，要把最终版本同步给 qa 与审查员；中途追加给返工成员的要求，交付时逐条核对有没有做（M3.5-1 漏过一次 webkit 存图）。
- webkit 的 IndexedDB 存 Blob 会失败：本机二进制一律存 ArrayBuffer 加类型。
- 派 qa 时写明「命令跑完就收结果，不要挂监视器」。派前端时要它列出 `data-testid` 与会让断言失效的行为变化。
- 无事务的并发逻辑：让后端交付时附随机调度脚本并做变异检查。
- 界面范围要先核对入口是否存在。
- 前端自测截图不要放 reports/（M3.5-2a 放了 25MB，已移出仓库）；派活时写明放 scratchpad。
- 额度中断的成员用 SendMessage 续接即可，先让它 `git diff` 核对自己改到哪一步。
- 发布中表单是 `inert`：E2E 里对 `composer-form` 内元素的 click/fill 会等到超时。mobile WebKit 不支持 `mouse.wheel`，裁剪用例在 mobile 上派发 `WheelEvent`。
- E2E 里要让演示访客举手，必须经发起抽屉发信号；改 `DEMO_PARTNER_DELAYS` 或 `QUICK_POLL` 后要回看 demo-partner.spec.ts 与 buddy.spec.ts 的计时断言。
- 线上：无头浏览器被网关拦（`BOT_DETECTED`），冒烟只能由用户用真实浏览器做；函数日志在 Qoder 里查不到。

## 未决事项
- M3-6 清单第 5 项待用户更新站点函数后复验（见上）。
- 用户曾把高德 Key 贴在对话里，已建议重新生成后只填在站点设置；仓库里没有这个 Key。
- 手机视口搭子全流程 E2E 在并跑时 1/40 次不明失败，单独 20/20 通过；再出现要保留 test-results。
- 本机有与项目流程无关的常驻 vite 进程（5173、5174、5176 等），是否关闭由用户定。
- 平台未确认：`lt` 是否可用（只用于 `rate_events` 清理）。
- 沿用：iOS 真机键盘遮挡未验；PWA 在 M4-1；开发态 StrictMode 下回访自动进入的访客请求发两遍（生产不受影响）。
