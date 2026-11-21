# HANDOFF.md — 会话交接（每次会话结束前由负责人更新，下次会话先读这里）

> 当前接棒：**Antigravity**（2026-11-21 接棒：Claude Code 因额度暂停，已落地 `AGENTS.md` + `docs/COLLABORATION.md` 双工具分工契约）
> 新会话只需读：本文件 + `docs/COLLABORATION.md` + `docs/STATUS.md` 中当前小里程碑那一节。其他文档按需查，不要整份通读。

## 当前位置（2026-11-21 更新）
- **M3.5-4a 站点存储验证：本地部分与四道验收全部完成（单测 1853 过 10 跳，E2E 587 过 9 跳），已提交为「M3.5-4a 进行中」，等用户在 Qoder 执行 `docs/QODER-VERIFY-M3.5-4a.md`**。用户把探针页「复制全部结果」、Qoder 对存储能力的回答、匿名读写记录、用量数字发回后，由当前接棒方（Antigravity）写 DECISIONS 结论并定上传方案（直传或经函数），用户确认后 M3.5-4a 才算完成。
- 用户 2026-11-21 定：视频去位置本轮做核心；清单可临时开公开访问、验完改回私有；平台没有对象存储时后备是「只上图片、分块存数据库」，视频只存本机（那时要第二轮探针 + 新表）。

## 已完成（M3.5-4a）
- 协作解耦：新建 `AGENTS.md`（Antigravity 入口）与 `docs/COLLABORATION.md`（双工具分工、接棒锁、交叉审查与防冲突红线），`CLAUDE.md` 增加索引引用；未改动 `.claude/`。
- 契约 DATA §28（探针 §28.1、视频去位置 §28.2、要拿到的结论 §28.3；含 C-6 同步）；DECISIONS 2026-11-21 三条。
- 后端：`src/lib/videoMetadata.ts`（`scanVideoMetadata`/`stripVideoLocation`，MP4/MOV 三层白名单兜底、`udta/meta/uuid` 中和、非音视频轨道样本清零、`moov/gps `/`cmov` 拒收、free 载荷清零、chunk 预算与二分；WebM Tags/Attachments/Chapters 改 Void）；`sites/functions/media.mjs` 逐行同一份；`sites/functions/probe.mjs` 探针（只在 `dev: true` 存在，探针页 7 项检查、直传、复制原始地址按钮、去敏）；`routes.mjs` dev 分派；`index.ts` 传 `platform: qoder`（`dev: false`）。说明见 reports/backend-2026-11-21-m3.5-4a.md。
- 测试：tests/unit/video-metadata.test.ts、site.probe.test.ts、tests/e2e/video-strip-playback.spec.ts、probe-copy.spec.ts、tests/support/video-samples.ts；报告 reports/test-2026-11-21.md（含反向验证）；Antigravity 亲跑四道全绿（`typecheck` / `lint` / 单测 1853 过 10 跳 / E2E 587 过 9 跳）。
- 审查：reviews/code-2026-11-21-m3.5-4a.md：首轮需修改 → 复审需修改 → 第二次复审可合并（两轮返工都由同一 Opus 后端续接，已是最高级；C-5 已补入清单）。本轮无界面改动，没有 design 审查。

## 未完成与卡点
- Qoder 验证（用户操作）。注意：清单第二部分要临时把 `index.ts` 改成 `dev: true`，第 9 项改回；第四部分临时公开 → 改回私有并确认 401。
- 4b 带上：服务端图片 EXIF/XMP 检查；视频直传时的服务端复扫方案；code B-2b。
- 已登记的残余（DECISIONS）：SEI 里的 GPS、文件尾非盒子数据拒收、`dref` 本机路径。

## 下一步（按顺序）
1. 用户执行 docs/QODER-VERIFY-M3.5-4a.md，把结果发给负责人（可以在新会话里发，用 `/continue`）。
2. 负责人据结果写 DECISIONS（平台存储结论 + 上传方案），没有对象存储时按后备方案问用户是否加第二轮探针与新表；用户确认后 STATUS 标 M3.5-4a 完成并 commit。
3. 之后 `/run-milestone M3.5-4b`（开工前负责人先修订 DATA 帖子地点契约）。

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
- M3.5-4a：探针的存储调用形态是按 supabase 风格猜的，Qoder 上若形态不同，需要后端按 ① 平台能力的结果补一版探针再验一次。
- 2026-11-20 负责人全量 E2E 出现 1 条 site-mobile `site-buddy.spec.ts:102`（房间消息数 1≠2）失败，单独 3 遍全过；产物在本会话 scratchpad/e2e-fail-site-buddy。再出现要查站点模式房间轮询在负载下的时序。
- M3-6 清单第 5 项待用户更新站点函数后复验（见上）。
- 用户曾把高德 Key 贴在对话里，已建议重新生成后只填在站点设置；仓库里没有这个 Key。
- 手机视口搭子全流程 E2E 在并跑时 1/40 次不明失败，单独 20/20 通过；再出现要保留 test-results。
- M3.5-2c 负责人第一次全量 E2E 出现 3 条 mobile 失败（plaza-hardening.spec.ts L-2 两条、plaza-title.spec.ts T2 一条，都不是播放器用例；当时没留报错日志）；两个文件单独在 mobile 连跑 3 遍 66 次全过，全量重跑 486 全过，按并跑抖动处理。再出现要保留完整日志与 test-results。
- 本机有与项目流程无关的常驻 vite 进程（5173、5174、5175、5176 等），是否关闭由用户定。
- 平台未确认：`lt` 是否可用（只用于 `rate_events` 清理）。
- 沿用：iOS 真机键盘遮挡未验；PWA 在 M4-1；开发态 StrictMode 下回访自动进入的访客请求发两遍（生产不受影响）。
- 本机 load average 高（90 以上，系统进程 homed、cloudd、Spotlight）时全量 E2E 的 mobile 项目会大量 `goto` 超时、还可能被 Claude Code 因内存不足中止；跑最终四道前先看 `uptime`，负载降到 25 以下再跑（2026-11-21 负载约 9 时 5.4 分钟全过）。
- 成员两次因网络中断（ECONNRESET）、两次因额度上限停下，用 SendMessage 续接都能接着做；qa 起的后台全量会在成员中断后继续跑，续接时告诉它别重跑、等原来那次。
