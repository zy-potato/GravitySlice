# HANDOFF.md — 会话交接（每次会话结束前由负责人更新，下次会话先读这里）

> 新会话只需读：本文件 + docs/STATUS.md 中当前小里程碑那一节。其他文档按需查，不要整份通读。

## 当前位置（2026-11-15 更新）
- **M3.5-2a2 已完成并提交**（文字封面与标题，local）。四道全绿（负责人亲自跑：单测 1361 过 7 跳过；E2E 438 过 4 跳过）。code 首轮可合并；design 返工 1 轮后复审可合并。未 push。
- M3-6 清单第 5 项（搜乱码显示「没找到」）仍待用户更新站点函数后复验。
- 下一个小里程碑：**M3.5-2b 视频发布**，用 `/run-milestone M3.5-2b` 启动。

## 已完成（M3.5-2a2）
- 契约 DATA §22（§22.4 是实现登记）；决策在 DECISIONS 2026-11-15 最后三条。用户定：标题、正文、图片有其一就能发（只有标题也行）；文字封面有标题用标题、没有用正文开头；标题超 20 字输不进去。
- 后端：`POST_TITLE_MAX`、`title` 进 `PostView`（必有，可为 null）、`CreatePostInput`、`StoredPost`、`SeedPostInput`；规整与校验在 `normalizePost`；演示帖 8 条带标题、3 条纯文字。
- 前端：`src/app/plaza/TextCover.tsx`（固定 3:4、`--paper` 底、cqi 等比缩放、标题字号按字数三档）；卡片结构 封面 → 标题或首行 → 头像代号同感数；详情顶部文字封面加 h2 标题；发帖抽屉标题输入与「n / 20」计数、满 20 字反馈。DESIGN.md 新增 §8.2「卡片统一标准」（视频卡片沿用）。
- 测试：tests/unit 的 posts.contract、posts.store、demo.posts 补了标题用例；tests/e2e/plaza-title.spec.ts 14 条（T1–T7，两个项目）。报告 reports/test-2026-11-15.md「M3.5-2a2」各节。
- 审查：reviews/code-2026-11-15-m3.5-2a2.md、reviews/design-2026-11-15-m3.5-2a2.md（后者含「复审」）。

## 本轮没做的
- 记进 STATUS 的 M4-1 行：design A-2、B-2、B-3、TextCover 注释位置；code L-4、L-5、L-6。
- 留给 M3.5-3（与敏感词一起）：code L-1 零宽与双向控制字符能绕过「不能为空」（正文也有）；L-2 标题规整在 `store.ts` 与 `index.ts` 各写一份，要合成一个导出函数。
- 本轮没有站点改动，所以没有 Qoder 验证清单；用户想在线上看，只需重新发布前端（帖子仍只在本机）。
- 上一轮留下的不变：M3.5-3a 前必须改 `clearDemoPosts` 连带清拉黑；M3.5-4b 的 `ref` 白名单与补本机访客入口；长截图、全景图没有用真实长图在浏览器里发过。

## 下一步（按顺序）
1. 用户本地看一下文字封面与标题（`pnpm dev`，打开 /plaza；发帖里只填标题发一篇），对观感有意见就提。
2. M3.5-2b 视频发布：契约里加 `durationMs`、`posterRef`、`focalX/focalY`；展示框复用 `aspect` 与 `AspectSwitch`；「能不能发」的规则加上视频（标题、正文、图片、视频有其一）；视频卡片沿用 DESIGN §8.2。
3. M3.5-2c 播放体验与演示视频（演示媒体总额 15MB，图片已用约 1.9MB）。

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
- 负责人跑最终 E2E 前除了 `pgrep -f "playwright test"`，还要 `lsof -nP -iTCP:5199 -sTCP:LISTEN` 确认 qa 已经收工（M3.5-2a2 撞过一次端口）。qa 跑全量时别的成员不要清 `test-results/`。
- 派 qa 补用例时逐条核对有没有做（M3.5-2a2 漏过一条，追问后补上）。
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
