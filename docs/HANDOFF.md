# HANDOFF.md — 会话交接（每次会话结束前由负责人更新，下次会话先读这里）

> 新会话只需读：本文件 + docs/STATUS.md 中当前小里程碑那一节。其他文档按需查，不要整份通读。

## 当前位置（2026-11-16 更新）
- **M3.5-2b 已完成并提交**（视频发布，local）。四道全绿（负责人亲自跑：单测 1391 过 7 跳过；E2E 466 过 4 跳过）。design 返工 2 轮后可合并；code 首轮的必改项是文档登记，已登记。未 push。
- M3-6 清单第 5 项（搜乱码显示「没找到」）仍待用户更新站点函数后复验。
- 下一个小里程碑：**M3.5-2c 播放体验与演示视频**，用 `/run-milestone M3.5-2c` 启动。

## 已完成（M3.5-2b）
- 契约 DATA §23（§23.3 是实现登记）；决策在 DECISIONS 2026-11-16 三条。用户定：图片与视频二选一；只收 MP4、MOV、WebM 且以本浏览器能解码为准；本机写不下时发布失败、草稿保留。
- 后端：`PostVideo`（`ref`、`posterRef`、宽高、`durationMs`、`focalX/focalY`）、`video` 进帖子四处类型；白名单、时长上限 60 秒加 1 秒容差、四者有其一可发；`restoreLocalPosts` 遇到坏视频整条丢弃。
- 前端：`src/app/plaza/` 新增 `video.ts`、`VideoEditor.tsx`、`PostVideoPlayer.tsx`；发帖抽屉「加图 / 加视频」互斥、单个视频视图（比例、拖焦点、封面帧滑杆）、同一事务存 IndexedDB 与写不下回滚、卡片封面帧加时长、详情原生播放器。DESIGN.md 已补视频条目。
- 测试：tests/unit 的 posts.video、post-layout、posts.contract 视频一节；tests/e2e/plaza-video.spec.ts 14 条 × 2 项目。报告 reports/test-2026-11-16.md。
- 审查：reviews/code-2026-11-16-m3.5-2b.md、reviews/design-2026-11-16-m3.5-2b.md（后者含「复审」「再复审」）。

## 本轮没做的
- **M3.5-2c 要做（用户 2026-11-16 已定，DECISIONS 同日）**：design D1。卡片封面仍裁切加焦点；详情播放前显示裁好的封面帧，开始播放后视频按原比例完整显示在展示框里，放不满的地方填纯黑（不填白、先不做模糊背景）。开工时写进契约并修订 DATA §23.2「画面 cover 加焦点」那一句。
- **留给 M3.5-4 的硬约束**（DATA §23.1、STATUS M3.5-4a 行）：站点上传视频前必须去掉容器元数据里的位置信息并有测试验证，做不到就不开放视频上传；媒体引用由服务端生成。
- 记进 STATUS 的 M4-1 行：design A2、A3、A4、B3、R2；code C-4、D-5。
- **MP4/H.264 与 MOV 没有自动化覆盖**（测试素材都是 WebM）；iOS 真机取封面帧没验证。等用户用手机拍的视频本地试。
- 本轮没有站点改动，所以没有 Qoder 验证清单；用户想在线上看，只需重新发布前端（帖子与视频仍只在本机）。
- 上一轮留下的不变：M3.5-3 的零宽字符与标题规整函数合并；M3.5-3a 前必须改 `clearDemoPosts` 连带清拉黑；M3.5-4b 的 `ref` 白名单与补本机访客入口；长截图、全景图没有用真实长图在浏览器里发过。

## 下一步（按顺序）
1. 用户本地试发视频（`pnpm dev`，打开 /plaza → 发帖 → 加视频），最好用手机拍的 MP4/MOV 各一条。
2. M3.5-2c 播放体验与演示视频（先按上面的决定写播放时完整显示加填黑的契约；演示媒体总额 15MB，图片已用约 1.9MB；`video.ref` 白名单已预留 `/demo/plaza/*.mp4|webm`；五个没被引用的演示图留或删也在这轮定）。
3. M3.5-3a 同感、收藏与帖子安全。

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
- 返工带进新问题的教训（M3.5-2b）：给 React 管的 `<video>` 手动清 `src` 会在开发态 StrictMode 重挂时丢地址；媒体元素的 `src` 用 effect 挂、同一个 effect 清。E2E 要断言「画面真的在」（有 src、readyState ≥ 2），只断言元素存在会漏。
- 全量 E2E 会在 reports/e2e-<日期>/ 生成约 57MB 截图：提交前移到 scratchpad，不入库（本轮 qa 与负责人各移了一次）。
- 首轮审查不过的返工按规则升一级模型并重开成员（本轮前端 Opus → Fable）；第二轮可以用 SendMessage 续接同一个成员。

## 未决事项
- M3-6 清单第 5 项待用户更新站点函数后复验（见上）。
- 用户曾把高德 Key 贴在对话里，已建议重新生成后只填在站点设置；仓库里没有这个 Key。
- 手机视口搭子全流程 E2E 在并跑时 1/40 次不明失败，单独 20/20 通过；再出现要保留 test-results。
- 本机有与项目流程无关的常驻 vite 进程（5173、5174、5176 等），是否关闭由用户定。
- 平台未确认：`lt` 是否可用（只用于 `rate_events` 清理）。
- 沿用：iOS 真机键盘遮挡未验；PWA 在 M4-1；开发态 StrictMode 下回访自动进入的访客请求发两遍（生产不受影响）。
