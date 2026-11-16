# HANDOFF.md — 会话交接（每次会话结束前由负责人更新，下次会话先读这里）

> 新会话只需读：本文件 + docs/STATUS.md 中当前小里程碑那一节。其他文档按需查，不要整份通读。

## 当前位置（2026-11-16 晚更新）
- **M3.5-2c 已完成并提交**（播放体验与演示视频，local）。四道全绿（负责人亲自跑：单测 1408 过 7 跳过；E2E 486 过 4 跳过）。design 首轮需修改（必改 7 条）→ 返工 1 轮 → 复审可合并；code 可合并。未 push。**视频部分到此完成**。
- M3-6 清单第 5 项（搜乱码显示「没找到」）仍待用户更新站点函数后复验。
- 下一个小里程碑：**M3.5-3a 同感、收藏与帖子安全**，用 `/run-milestone M3.5-3a` 启动。

## 已完成（M3.5-2c）
- 契约 DATA §24（§24.1 演示视频表与解码环境、§24.2 播放器）；用户定：自动播放只在详情页；演示视频用代码绘制的动画；五个闲置演示图删掉。
- 后端：演示帖 16 → 20 条（4 条视频帖：篮球、咖啡、散步、vibe coding），`post-media.ts` 去掉 5 个闲置素材；篮球帖 `focalX` 0.78。
- 前端：`src/app/plaza/PostVideoPlayer.tsx` 自制播放器（封面帧 → 黑底上视频 200ms 淡入、完整显示加填黑、静音自动播放、控件收放、声音键、进度条键盘、减弱动效不自动播）、`playback.ts` 协调器（同时只播一个）、`/design` 两个播放器；4 段 MP4 与封面帧在 public/demo/plaza/，生成脚本在 design/plaza-demo/（`make-videos.mjs`，只换封面帧用 `--posters <名字>`；`verify-videos.mjs` 校验）。演示媒体合计 3.9MB。
- 测试：tests/e2e/plaza-player.spec.ts P1–P10 × 2 项目；tests/unit/playback.test.ts、demo.posts.test.ts 的 §24.1 一节。报告 reports/test-2026-11-16.md「M3.5-2c 单测 / E2E / 复测」。
- 审查：reviews/design-2026-11-16-m3.5-2c.md（含「复审」）、reviews/code-2026-11-16-m3.5-2c.md。

## 本轮没做的
- **code 审查是在 design 返工之前做的**。返工改的是出画面时序（封面帧 `visibility: hidden`、控件与细进度等出画面后才出现）、控件渐变、焦点环叠层 `post-video-focus`、`PostDetailPage` 给播放器加 `key={post.id}`，以及两处演示数据。没有再过一遍 code 审查；M4-4 终审时带上 `PostVideoPlayer.tsx`。
- 记进 STATUS 的 M4-1 行：design 复审 R1（缓冲期间键盘能 Tab 到看不见的控件）、S1–S5；qa 发现的「被协调器让位且未出画面的播放器没有播放键」（只在 /design 同屏两个播放器时出现）；code S1–S5。
- **留给 M3.5-4 的硬约束**（DATA §23.1、STATUS M3.5-4a 行）：站点上传视频前必须去掉容器元数据里的位置信息并有测试验证，做不到就不开放视频上传；媒体引用由服务端生成。
- 用户上传的 MP4/H.264 与 MOV 仍没有自动化覆盖（测试素材是 WebM；演示 MP4 的播放有覆盖）；iOS 真机取封面帧、真机播放器没验证。等用户用手机试。
- 本轮没有站点改动，所以没有 Qoder 验证清单；用户想在线上看，只需重新发布前端。
- 上一轮留下的不变：M3.5-3 的零宽字符与标题规整函数合并；M3.5-3a 前必须改 `clearDemoPosts` 连带清拉黑；M3.5-4b 的 `ref` 白名单与补本机访客入口；长截图、全景图没有用真实长图在浏览器里发过。

## 下一步（按顺序）
1. 用户本地看播放体验（`pnpm dev`，打开 /plaza，点 4 条带时长角标的演示视频帖；手机上也看一眼），顺便用手机拍的 MP4/MOV 各发一条。
2. M3.5-3a 同感、收藏与帖子安全（开工前先改 `clearDemoPosts` 连带清拉黑）。

## 约定提醒
- **`sites/functions/index.ts` 的 `dev`**：仓库与工作区现在都是 `dev: false`。用户做平台验证时可能临时改成 `true`（未提交），提交时不要带进去。
- 性能报告只写当天日期的新文件（`GS_REPORT_DATE=<今天>`），不改旧报告。
- **同一时间只能有一个 Playwright 在跑**；E2E 占用 5199（local）、5198（站点前端）、5197（假后端）。负责人跑最终四道前先 `pgrep -f "playwright test"` 与 `lsof -nP -iTCP:5199 -sTCP:LISTEN`。审查员与前端自起服务用 5177 或自选空闲端口（5175、5176 被常驻进程占着），截图用 `chromium.launch()` 脚本，不用 `playwright test`；qa 跑 E2E 与 design 用脚本复审可以并行。
- Playwright/Context7/chrome-devtools MCP 仍连不上（查第三方文档用 WebFetch）。`npx` 被 devEngines 拦，用 `pnpm dlx impeccable detect` / `pnpm exec`（`pnpm exec impeccable` 找不到命令，要用 `pnpm dlx`）。
- 成员返工：续接用 SendMessage；升级模型要重开成员并附审查报告路径。成员交付后会再发一条重复的完成通知，核对内容相同即可忽略。
- **会话中断后工作区可能比本文件新**（本轮就是：HANDOFF 还写着上一个里程碑，工作区已有返工到一半的改动）。`/continue` 时先看 `git status` 与 reviews/、reports/ 的修改时间，让成员用 `git diff` 核对现状再补，不要重做。
- 额度中断的成员用 SendMessage 续接即可，先让它 `git diff` 核对自己改到哪一步。
- 后端改 `application` 的参数或表结构要同步通知 qa（harness `tests/support/site-impl.ts`、假库 `SITE_SCHEMA`）。测试 harness 必须给 `application` 传假 `fetch`，不能真的请求高德。
- 前端改界面期间不让 qa 跑 E2E；qa 的单测可以与前端并行，code 审查可以在后端交付后就开始。qa 移除断言时要追问原因。
- 成员改了行为后又补改（字段名、文案）时，要把最终版本同步给 qa 与审查员；中途追加给返工成员的要求，交付时逐条核对有没有做。
- 审查员给的具体数值（如渐变透明度）要让前端实测，不达标就调并在交接里说明，再由复审确认（本轮渐变即如此）。
- webkit 的 IndexedDB 存 Blob 会失败：本机二进制一律存 ArrayBuffer 加类型。
- 派 qa 时写明「命令跑完就收结果，不要挂监视器」。派前端时要它列出 `data-testid` 与会让断言失效的行为变化。
- 无事务的并发逻辑：让后端交付时附随机调度脚本并做变异检查。
- 界面范围要先核对入口是否存在。
- 前端与审查员的自测截图放 scratchpad，不放 reports/。全量 E2E 若在 reports/e2e-<日期>/ 生成截图，提交前移到 scratchpad。
- qa 跑全量时别的成员不要清 `test-results/`。派 qa 补用例时逐条核对有没有做。
- 发布中表单是 `inert`：E2E 里对 `composer-form` 内元素的 click/fill 会等到超时。mobile WebKit 不支持 `mouse.wheel`，裁剪用例在 mobile 上派发 `WheelEvent`。
- E2E 里要让演示访客举手，必须经发起抽屉发信号；改 `DEMO_PARTNER_DELAYS` 或 `QUICK_POLL` 后要回看 demo-partner.spec.ts 与 buddy.spec.ts 的计时断言。
- 线上：无头浏览器被网关拦（`BOT_DETECTED`），冒烟只能由用户用真实浏览器做；函数日志在 Qoder 里查不到。
- 媒体元素的 `src` 用 effect 挂、同一个 effect 清，不手动清 React 管的 `<video>` 的 `src`。E2E 要断言「画面真的在」（有 src、readyState ≥ 2、currentTime 前进），只断言元素存在会漏。
- 机器休眠或断网时跑的全量 E2E 会出现大量无关超时，不作数，重跑。
- 首轮审查不过的返工按规则升一级模型并重开成员；第二轮可以用 SendMessage 续接同一个成员。

## 未决事项
- M3-6 清单第 5 项待用户更新站点函数后复验（见上）。
- 用户曾把高德 Key 贴在对话里，已建议重新生成后只填在站点设置；仓库里没有这个 Key。
- 手机视口搭子全流程 E2E 在并跑时 1/40 次不明失败，单独 20/20 通过；再出现要保留 test-results。
- M3.5-2c 负责人第一次全量 E2E 出现 3 条 mobile 失败（plaza-hardening.spec.ts L-2 两条、plaza-title.spec.ts T2 一条，都不是播放器用例；当时没留报错日志）；两个文件单独在 mobile 连跑 3 遍 66 次全过，全量重跑 486 全过，按并跑抖动处理。再出现要保留完整日志与 test-results。
- 本机有与项目流程无关的常驻 vite 进程（5173、5174、5175、5176 等），是否关闭由用户定。
- 平台未确认：`lt` 是否可用（只用于 `rate_events` 清理）。
- 沿用：iOS 真机键盘遮挡未验；PWA 在 M4-1；开发态 StrictMode 下回访自动进入的访客请求发两遍（生产不受影响）。
