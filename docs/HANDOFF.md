# HANDOFF.md — 会话交接（每次会话结束前由负责人更新，下次会话先读这里）

> 当前接棒：**待新开会话启动 `V1.0-2`（账号体系与不可改专属引力号）**；比赛版已封版归档至 `docs/archive/STATUS-competition.md`，赛后 V1.0 四项前置决策已全部拍板（见 `docs/DECISIONS.md` 2026-11-24）。
> 新会话只需读：本文件 + `docs/COLLABORATION.md` + `docs/STATUS.md` 中当前小里程碑那一节。其他文档按需查，不要整份通读。

## 当前位置（2026-11-24 更新）
- **比赛版已封版提交**（最终代码基线 `2a60628`，四道全绿：单测 53 文件 1964 过 28 跳、全量 E2E 606 过 10 跳；线上 Qoder 公开访问与全部接口正常）。
- **赛后迭代规划、看板与前置决策已全部拍板**：
  - 详细规划：[docs/ROADMAP.md](file:///Users/zy/Personal/引力切片GravitySlice/docs/ROADMAP.md)
  - 里程碑看板：[docs/STATUS.md](file:///Users/zy/Personal/引力切片GravitySlice/docs/STATUS.md)（执行顺序按路线 1：`V1.0-2` → `V1.1-1` → `V1.1-2` → `V1.0-1` → `V1.0-3` → `V1.1-3` → `V1.0-4` → V1.2 → V2.0）
  - 比赛版历史归档：[docs/archive/STATUS-competition.md](file:///Users/zy/Personal/引力切片GravitySlice/docs/archive/STATUS-competition.md)
  - 已拍板规则：前期本机 Docker / 香港节点免备案内测（正式推广前办备案迁回国内）；登录首批「手机号 + 邮箱」并预留微信/公众号凭证位；引力号 `slice_id` 为 `(XL|GS)` 随机 + 8 位随机数字（判重、永久不可改、留靓号预留池并支持管理员后台指定）。
- **下一步**：建议用户**重开一个干净的新 Antigravity 会话**，按 `AGENTS.md` 注册五角色团队后直接启动 **`V1.0-2`（账号体系与不可改专属引力号）**（契约 `DATA.md` + 内存实现 + 前端完整 UI + 契约单测与 E2E）。
- **Qoder 线上 500 紧急修复 + 地点搜索城市偏置 + 轻提示时长收紧已本地完成并提交（`ed7853e`）**：
  - 根因定位与修复（同根因：Qoder 单次查库最多 1000 行）：
    1. Bug 1（`POST /api/posts/list` 500）与 Bug 2（`GET /api/me/marks/*` 500）：`sites/functions/routes.mjs` `store.marksOfVisitor` 由 `.limit(2000)` 改为按 `DB_MAX_ROWS = 1000` 分页 `.range()`（<1000 条标记仅 1 次查询）。
    2. Bug 3（`POST /api/post-images` 500）：`IMAGE_SCAN_PAGE` 由 `1000` 改为 `999`（消除 `store.imageByteRows()` `.limit(1001)` 越界）；同步消除 `likeCount`/`conversionCount` 兜底 `.range(0, 99999)` 隐患并加固 `imageBytes` `chunk_count` 边界。
    3. 假库守卫：`tests/support/fake-site-db.ts` 强制 `MAX_QUERY_ROWS = 1000`（超限返错 500），防再次回归。
  - `/api/places/search` 可选粗粒度城市偏置：新增 `PlaceSearchOptions`（`{ city?: string }`），服务端 `placeCity` 与客户端 `sanitizePlaceCity` 双端白名单清洗（拒控制字符/坐标串，≤20 字），传高德 `city` + `citylimit=false`（优先同城且不限全国任意城市搜索）；发帖抽屉「搜索更多地点」副文案明确为「任意城市、店名都能搜」。
  - 轻提示时长收紧：`AppToaster` 全局默认 `1000ms`（纯告知提示全改 1s），4 条带可点按钮的操作提示收紧至 `2500ms`。
  - 独立 `code-reviewer` 报告：`reviews/code-2026-11-22-prod-hotfix.md`（复审**可合并**）；四道全绿：`typecheck` 0 错、`lint` 0 错、`test` **53 文件 1964 过 28 跳**、`test:e2e` **606 过 10 跳**。
- **M4-1（打磨与品牌）四段全部完成并本地提交**：
  - **M4-1a**（`a014a28`）：品牌、PWA、`/design` 移出生产包、常量统一、Playwright 产物隔离；`code-reviewer` 可合并；单测 49 文件 1925 过，E2E 597 过。
  - **M4-1b**（`8c482fc`）：本机模式刷新持久化（DATA §31）、数据健壮性遗留清零、站点房间查库并行优化与地理编码加固；`code-reviewer` 返工 1 轮可合并；单测 50 文件 1942 过，E2E 599 过。
  - **M4-1c**（`c97dad8`）：核心玩法（附近/发起/回应/房间/我的）UI、轻提示、无障碍与焦点精修；`design-reviewer` 返工 1 轮可合并；单测 51 文件 1946 过，E2E 599 过。
  - **M4-1d**（本次提交）：广场模块（广场/发帖/播放器/评论/转信号）UI、裁剪/视频舞台、播放器 `inert` 与进度条、评论 Esc 回焦、`useMinuteNow` 防撕裂与「同时发起信号失败补发」E2E；`design-reviewer` 返工 1 轮可合并；**四道全绿**：`pnpm typecheck` 0 错、`pnpm lint` 0 错、`GS_REPORT_DATE=2026-11-22 pnpm test` **52 文件 1951 过 28 跳**、`pnpm test:e2e` **606 过 10 跳**。
- **审查与测试报告**：
  - `reviews/code-2026-11-22-m4-1a.md`、`reviews/code-2026-11-22-m4-1b.md`、`reviews/design-2026-11-22-m4-1c.md`、`reviews/design-2026-11-22-m4-1d.md`（均**可合并**）。
  - `reports/test-2026-11-22.md`（含 M3.5-4c 与 M4-1a/b/c/d 完整记录）。

## 已完成（M4-1d）
- 广场与详情精修：`PlazaPage` 375 副标题 `<span className="whitespace-nowrap">点进去「转成信号」。</span>` 自然换行、dev-only `?simulate=error` 与 `?simulate=signal-fail`；`PostDetailPage` dev-only `?simulate=error`、纯文字帖删帖确认不再提图片（local/site 双模式）、操作条「评论」按 `Esc` 回焦 `[data-testid="post-comment"]`；`MarkedPostsPage` 空态不拆「心形」；`SafetySheet` 拉黑首条改为「你们互相看不到对方的信号、帖子和接头房间」；`src/data/store.ts` 发帖频控文案明确「一小时内最多发 10 篇，晚点再发」；`src/styles/index.css` 深色 `--paper` 调为 `#26262a`；`TextCover` 注释位修正；`NearbyPage` 恢复超时后补刷 `feed.refresh()`。
- 发帖抽屉与裁剪/视频：`PostComposer` 换比例保留各比例裁剪、单张图片与单个视频视图均套固定高度舞台防跳动且 375/1280 零滚动、`CropEditor` 换图/换比例清理 `wheelTimer`、local 模式 ≥4 张图逐张处理进度、375 标题 `16px` 放满 20 汉字、标题与正文计数 `aria-hidden` + `sr-only`、未选图隐藏 `0 / 9`、视频缩略图补实心 `▶`、`posterMaxMs` 封顶 `POST_VIDEO_MAX_MS - 100`。
- 播放器与评论：`PostVideoPlayer` 缓冲未出画面前 `post-video-controls` 设 `inert={!revealed}`、浅色底细进度条提对比度（`bg-black/25` + `bg-white` + 柔影）、进度条焦点环精准落 12px 圆钮；`useMinuteNow` 补无订阅者首帧刷新与后台隐藏停表防撕裂；`CommentComposer` `maxLength={2000}`；`PostComments` 删除一级评论确认去掉精确回复数。
- 文档同步：`docs/DATA.md`（§25/§27）与 `docs/DESIGN.md`（§1.1/§8）已全部对齐。

## 未完成与卡点
- 本地最新文档提交尚未 `git push`（按项目红线仅本地提交）。
- 赛后 V1.0 尚未开工，等待用户确认 `docs/STATUS.md` 文末 4 项前置决策（部署选型、首批登录方式、引力号号段、启动切入点）。

## 下一步（按顺序）
1. 用户拍板 `docs/STATUS.md` 中的 4 项 V1.0 前置决策，确认首个开工小里程碑（如 `V1.0-1` 独立后端或 `V1.0-2` 账号体系）。
2. 按 `docs/STATUS.md` 推进 **Phase 1（V1.0）→ Phase 2（V1.1）→ Phase 3（V1.2）→ Phase 4（V2.0）**。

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
