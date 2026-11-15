# HANDOFF.md — 会话交接（每次会话结束前由负责人更新，下次会话先读这里）

> 新会话只需读：本文件 + docs/STATUS.md 中当前小里程碑那一节。其他文档按需查，不要整份通读。

## 当前位置（2026-11-15 更新，额度中断前写）
- **M3.5-2a2 文字封面与标题：进行中，未验收**。契约 DATA §22，任务表在 STATUS.md 顶部。本次提交是中途存档：负责人还没有亲自跑四道，两份审查报告还没回来。
- 用户已定（已写入 DATA §22.1、DECISIONS）：标题、正文、图片有其一就能发，只有标题也行；文字封面有标题用标题、没有用正文开头；标题超 20 字输不进去。

## 已完成
- 任务 1 文档：DATA §22、STATUS 任务表、DECISIONS 两条。
- 任务 2 后端（完成）：`POST_TITLE_MAX`、`title` 进 `PostView`/`CreatePostInput`/`StoredPost`/`SeedPostInput`，规整与校验在 `src/data/store.ts` 的 `normalizePost`；`restoreLocalPosts` 坏标题按 null；演示帖 8 条带标题（DRAFTS 第 0、1、2、4、7、9、10、14 条），纯文字 3 条（第 1 条标题加正文，第 12、13 条只有正文）。返工过一次（seed 记录漏了 `title`）。
- 任务 3 前端（已交付，typecheck/lint 绿，未审查）：新增 `src/app/plaza/TextCover.tsx`；改 `PostCard.tsx`、`PostDetailPage.tsx`、`PostComposer.tsx`、`postLayout.ts`（`coverTextOf`）、`localPosts.ts`、`src/styles/index.css`（`--paper`）、docs/DESIGN.md（TextCover 行、§8.2 卡片统一标准）。
  - `data-testid`：新增 `post-text-cover`（带 `data-source="title"|"text"`）、`post-card-caption`、`post-title`、`composer-title`、`composer-title-count`（文字「n / 20」）；删除 `post-card-text`。
- 任务 4 qa 单测部分（已交付）：`tests/unit/posts.contract.test.ts`、`posts.store.test.ts`、`demo.posts.test.ts`；reports/test-2026-11-15.md 追加了「M3.5-2a2 单测」。当时全量单测 1360 过 7 跳过 1 失败，那 1 条在后端返工后已过（只重跑了相关三个文件，105 条通过）。

## 未完成与卡点
- **任务 4 的 E2E**：qa 正在跑旧用例基线并新写 `tests/e2e/plaza-title.spec.ts`，中断时没有结果。旧的 plaza.spec.ts 里依赖 `post-card-text`、纯文字卡高度、卡片读屏名（首行前 40 字）、发帖抽屉输入框顺序的断言预计会失败，工作区里的 tests/e2e 可能是改到一半的状态。
- **任务 5 审查**：design-reviewer、code-reviewer 已派出（都是 Opus），报告 reviews/design-2026-11-15-m3.5-2a2.md、reviews/code-2026-11-15-m3.5-2a2.md 可能不存在或没写完。
- 前端提的待判断点（已交给 design 审查）：文字帖封面与封面下那行字内容重复；375 下标题框写满 20 字会横向滚动；详情页文字封面字号手机约 45px、电脑约 52px。如果审查认为重复那一行要改，先问用户（卡片结构是用户定的）。

## 下一步（按顺序）
1. `git status` 与 `git diff HEAD --stat` 看 tests/e2e 改到哪；`ls reviews/ | grep 2a2` 看审查报告在不在。
2. 派 qa（Sonnet）接着做任务 4 的 E2E：要补的用例清单见 STATUS 任务 4 那一行；前端给的 `data-testid` 与失效断言清单见上面「已完成」。先 `pgrep -f "playwright test"`。
3. 审查报告缺哪份就重派哪份（范围：`git diff <本次提交的上一个提交> -- src docs/DESIGN.md`，即 f7bd01b 之后的改动）；有必改项按目录退回前端或后端，返工最多两轮。
4. 负责人亲自跑 `pnpm typecheck && pnpm lint && pnpm test && pnpm test:e2e`，全绿后在 DATA §22 末尾补「22.4 实现登记」，STATUS 把 M3.5-2a2 标完成，重写本文件，提交「M3.5-2a2：…」。
5. 之后才是 M3.5-2b 视频发布（「能不能发」的规则到时加上视频；卡片沿用 DESIGN §8.2）。

## 上一轮（M3.5-2a）留下的事项
- design B4、C2、D-2 与 code F7、F8 已记进 STATUS 的 M4-1 行。
- M3.5-3a 前必须改 `clearDemoPosts` 连带清拉黑；M3.5-4b 的 `ref` 白名单与补本机访客入口。
- 本轮没有站点改动，没有 Qoder 验证清单。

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
