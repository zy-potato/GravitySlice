# HANDOFF.md — 会话交接（每次会话结束前由负责人更新，下次会话先读这里）

> 新会话只需读：本文件 + docs/STATUS.md 中当前小里程碑那一节。其他文档按需查，不要整份通读。

## 当前位置（2026-11-17 更新）
- **M3.5-3a 已完成并提交**（同感、收藏与帖子安全，local）。四道全绿（负责人亲自跑：单测 1477 过 9 跳过；E2E 514 过 4 跳过）。code 首轮可合并、补审可合并；design 首轮需修改（必改 4 条）→ 返工 1 轮 → 复审可合并。未 push。
- M3-6 清单第 5 项（搜乱码显示「没找到」）仍待用户更新站点函数后复验。
- 下一个小里程碑：**M3.5-3b 评论与回复**，用 `/run-milestone M3.5-3b` 启动。

## 已完成（M3.5-3a）
- 契约 DATA §25（§25.1 接口、§25.2 本机保留、§25.3 界面、§25.4 实现登记）；§9.5 加本机键 `gs.postMarks.<visitorId>`。用户定的六条见 DECISIONS 2026-11-16。
- 后端：`PostView.liked/favorited`、`setPostLike`、`setPostFavorite`、`listMarkedPosts`、举报帖子（举报人立刻不可见，3 人隐藏，作者仍可见）、`normalizePostText`（去看不见的字符，表情用的保留）、敏感词带 `field`、发帖频控 10 帖/小时、`restoreLocalPostMarks`/`exportLocalPostMarks`；修 M3.5-1 code L-2（`prune` 保留真实访客的拉黑与标记）。站点适配器全部转本机。
- 前端：`src/app/plaza/PostActions.tsx`（操作条、卡片同感按钮）、`usePostToggles.ts`、`src/app/me/MarkedPostsPage.tsx`（`/me/liked`、`/me/favorites`）、「我的」页「广场」一组、SafetySheet 的帖子理由、发帖敏感词与频控提示、同感收藏的本机保留。
- 测试：tests/e2e/plaza-marks.spec.ts（13 条 × 2 项目）、tests/unit/posts.marks.contract.test.ts、posts.marks.restore.test.ts、posts.normalize.test.ts。报告 reports/test-2026-11-16.md「M3.5-3a 单测」、reports/test-2026-11-17.md「M3.5-3a E2E」。
- 审查：reviews/code-2026-11-16-m3.5-3a.md（含「补审」）、reviews/design-2026-11-17-m3.5-3a.md（含「复审」）。

## 本轮没做的
- **解除拉黑与拉黑名单没做**：数据层没有接口，补它要加站点接口并做平台验证。负责人对齐时误写过「可在『我的』里解除」，已向用户更正；是否补、放在哪一轮待用户定。拉黑记录刷新后失效（本机持久化在 M4-1）。
- **code 补审在 design 返工之前做**。返工只动了 `PostDetailPage.tsx`、`PostActions.tsx`、`AppToaster.tsx` 的布局、提示位置与焦点，没有再过 code 审查；M4-4 终审带上。
- 分享链接：自己发的帖子只在本机，别人打不开（界面有提示）；演示帖的链接在别的城市的访客那里也打不开。帖子上站点（M3.5-4）后解决。直接打开 `/plaza/<id>` 依赖站点部署在根路径，用户下次在 Qoder 更新站点时顺手点一个分享链接确认。
- 剪贴板内容只在 chromium 断言，webkit 只断言提示。
- 记进 STATUS 的 M4-1 行：design L2、L4、L5 与纯文字帖删除确认的旧文案；code L-5、L-6、L-8、L-9。留给 M3.5-4：code L-3a（清单外的看不见字符）、L-4（可见性判断遍历全部举报）、频控换 `rate_events`。
- 本轮没有站点改动，所以没有 Qoder 验证清单；用户想在线上看，只需重新发布前端。
- 上一轮留下的不变：**M3.5-4 的硬约束**（站点上传视频前必须去掉容器元数据里的位置信息并有测试验证；媒体引用由服务端生成）；M3.5-4b 的 `ref` 白名单与补本机访客入口；M3.5-2c 的 `PostVideoPlayer.tsx` 返工部分未过 code 审查（M4-4 带上）；用户上传的 MP4/MOV 无自动化覆盖、iOS 真机未验；长截图、全景图没有用真实长图发过。

## 下一步（按顺序）
1. 用户本地看（`pnpm dev`，打开 /plaza）：卡片上点同感；进详情点同感、收藏、分享、「更多」里举报与拉黑；「我的」里看「我的同感」「我的收藏」；刷新后还在；发一条标题带「赌博」的帖子看提示。
2. 用户定：解除拉黑要不要做、放哪一轮。
3. M3.5-3b 评论与回复。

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
- qa 正在跑 E2E 时出了审查必改项：等 qa 交付（或中断）后再派前端返工，返工交付后把「会让断言失效的变化」连同原清单一起发给 qa 续接。
- 对齐时向用户承诺的能力，先核对数据层有没有对应接口（本轮「解除拉黑」就没有）。
- 成员在工具调用里写 `\uXXXX` 可能被写成真实的不可见字符进文件；测试与源码里的不可见字符一律用转义，写完检查。

## 未决事项
- M3-6 清单第 5 项待用户更新站点函数后复验（见上）。
- 用户曾把高德 Key 贴在对话里，已建议重新生成后只填在站点设置；仓库里没有这个 Key。
- 手机视口搭子全流程 E2E 在并跑时 1/40 次不明失败，单独 20/20 通过；再出现要保留 test-results。
- M3.5-2c 负责人第一次全量 E2E 出现 3 条 mobile 失败（plaza-hardening.spec.ts L-2 两条、plaza-title.spec.ts T2 一条，都不是播放器用例；当时没留报错日志）；两个文件单独在 mobile 连跑 3 遍 66 次全过，全量重跑 486 全过，按并跑抖动处理。再出现要保留完整日志与 test-results。
- 本机有与项目流程无关的常驻 vite 进程（5173、5174、5175、5176 等），是否关闭由用户定。
- 平台未确认：`lt` 是否可用（只用于 `rate_events` 清理）。
- 沿用：iOS 真机键盘遮挡未验；PWA 在 M4-1；开发态 StrictMode 下回访自动进入的访客请求发两遍（生产不受影响）。
