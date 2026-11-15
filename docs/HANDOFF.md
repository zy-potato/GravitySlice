# HANDOFF.md — 会话交接（每次会话结束前由负责人更新，下次会话先读这里）

> 新会话只需读：本文件 + docs/STATUS.md 中当前小里程碑那一节。其他文档按需查，不要整份通读。

## 当前位置（2026-11-15 更新）
- **M3.5-1 已完成并提交**（广场骨架与图文，local）。四道全绿（负责人亲自跑：单测 1312 过 7 跳过；E2E 397 过 3 跳过）。code 复审可合并；design 返工 2 轮，第 2 轮只修封面比例一处，审查员事先说明改完可直接合并，没有再派复审。未 push。
- M3-6 清单第 5 项（搜乱码显示「没找到」）仍待用户更新站点函数后复验。
- 下一个小里程碑：**M3.5-2a 统一比例与裁剪**，用 `/run-milestone M3.5-2a` 启动。
- 2026-11-15 用户决定：发帖统一比例并裁剪（CHANGES 变更 8）；原 M3.5-2/3/4 拆成 2a/2b/2c、3a/3b/3c、4a/4b/4c 九个小里程碑，每个控制在一个 5 小时额度的八成以内（见 STATUS.md）。

## 已完成（M3.5-1）
- 契约 DATA §20（§20.6 是实现登记）；决策在 DECISIONS 2026-11-14 最后七条。用户定：演示素材用可商用照片加代码插画混合，学 AI、vibe coding 帖用鲜明插画。
- 后端：`createPost / listPosts / getPost / deletePost`（内存实现）、`seed` 支持帖子、`restoreLocalPosts`、站点适配器把帖子接口转到本机、`ensureDemoPosts(options, store?)`、`clearDemoPosts`、`DEMO_POST_MEDIA`；图片 `ref` 白名单（`idb:<key>` 与 `/demo/plaza/<名>.(webp|svg)`）。
- 前端：`src/app/plaza/`（列表、筛选、详情轮播、发帖抽屉、压缩、IndexedDB 库 `gs-plaza`）；`/plaza` 与 `/plaza/:postId`；「发帖」是广场标题行的中性按钮，「发起」仍是唯一的橙色主操作；≥768 轻提示按页面取顶距（AppToaster）。素材 22 个在 `public/demo/plaza/`，来源 design/plaza-demo/SOURCES.md。
- 测试：tests/unit 的 posts.contract、posts.store、demo.posts；tests/e2e/plaza.spec.ts（注意 plaza-controls、plaza-entry 等旧文件测的是「附近」页，名字是历史遗留）、site/site-plaza.spec.ts；素材在 tests/fixtures/plaza/。报告 reports/test-2026-11-14.md 的 M3.5-1 一节。
- 审查：reviews/code-2026-11-14-m3.5-1.md、reviews/design-2026-11-14-m3.5-1.md（各含「复审」一节）。

## 本轮没做的（已记进 STATUS 对应行）
- M3.5-3 前必须改：换城市时对演示帖作者的拉黑会被 `clearDemoPosts` 连带清掉。
- M3.5-4：`ref` 白名单加站点存储固定前缀；恢复帖子前补本机访客要有明确入口。
- M4-1：`gaming-2` 换图、城市帖照片是陆家嘴、本机库打开超时时删除误报、读不出尺寸时像素上限不生效、广场没有 `?simulate=error`、删除本机记录失败没有重试。
- 本轮没有站点改动，所以没有 Qoder 验证清单；用户想在线上看广场，只需重新发布前端（帖子仍只在本机）。

## 下一步（按顺序）
1. 用户本地看一眼广场（`pnpm dev`，打开 /plaza），对演示帖的照片、插画、文案有意见就提。
2. M3.5-2a 统一比例与裁剪 → 2b 视频发布 → 2c 播放体验与演示视频（演示媒体总额 15MB，图片已用约 1.9MB）。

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
- E2E 里要让演示访客举手，必须经发起抽屉发信号；改 `DEMO_PARTNER_DELAYS` 或 `QUICK_POLL` 后要回看 demo-partner.spec.ts 与 buddy.spec.ts 的计时断言。
- 线上：无头浏览器被网关拦（`BOT_DETECTED`），冒烟只能由用户用真实浏览器做；函数日志在 Qoder 里查不到。

## 未决事项
- M3-6 清单第 5 项待用户更新站点函数后复验（见上）。
- 用户曾把高德 Key 贴在对话里，已建议重新生成后只填在站点设置；仓库里没有这个 Key。
- 手机视口搭子全流程 E2E 在并跑时 1/40 次不明失败，单独 20/20 通过；再出现要保留 test-results。
- 本机有与项目流程无关的常驻 vite 进程（5173、5174、5176 等），是否关闭由用户定。
- 平台未确认：`lt` 是否可用（只用于 `rate_events` 清理）。
- 沿用：iOS 真机键盘遮挡未验；PWA 在 M4-1；开发态 StrictMode 下回访自动进入的访客请求发两遍（生产不受影响）。
