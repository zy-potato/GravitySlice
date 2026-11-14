# HANDOFF.md — 会话交接（每次会话结束前由负责人更新，下次会话先读这里）

> 新会话只需读：本文件 + docs/STATUS.md 中当前小里程碑那一节。其他文档按需查，不要整份通读。

## 当前位置（2026-11-14 更新）
- **M3-6 已完成并提交**（搜索任意地点）。本地四道全绿，code 与 design 审查都可合并。**平台上还没验证**：用户要按 docs/QODER-VERIFY-M3-6.md 配置 `AMAP_KEY`、更新站点并逐项验证。
- **M3-5 的 Qoder 验证还在进行**（docs/QODER-VERIFY-M3-5.md）。用户已确认第 12 项：站点函数可以访问高德。其余项（DELETE 方法、boolean 列、`dev` 改回等）结果待用户告知。
- M3 全部小里程碑本地完成。下一个小里程碑：M3.5-1 广场骨架与图文（local），用 `/run-milestone M3.5-1` 启动。站点保持私有，未 push。

## 已完成（M3-6）
- 契约 DATA §19（§19.4 是实现登记）；决策在 DECISIONS 2026-11-14 后四条。
- 后端：`searchPlaces(visitorId, query): PlaceHit[]` 两种实现；站点 `POST /api/places/search`（先高德关键字搜索，无结果再地理编码，各 3 秒超时，失败统一 503 `unavailable`）；`sites/functions/geo.mjs` 加 GCJ-02 转 WGS-84；`application` 新参数 `amapKey`，`index.ts` 用 `readAmapKey()` 读 `AMAP_KEY`；`dev=true` 时 health 的 `amap` 多 `keyConfigured`。没有新表。
- 前端：`PlacePickerBody` 在 site 模式且有访客身份时多一组「更多地点」（回车或点「搜索更多地点」才发请求）；`useOrigin.chooseSearched`、`Origin.source`；`gs.origin` 存 `label`；发起抽屉「从哪里发出」同样可搜；重开抽屉时「最近使用」首位展示当前搜到的地点（`currentSearchedLabel`）。local 模式界面不变。
- 测试：单测 1215 过 7 跳过；E2E 344 过 2 跳过（负责人亲自复跑）。报告 reports/test-2026-11-14.md。假后端 `tests/support/fake-site-server.mjs` 已配假 Key 与进程内假高德，要测失败态用 `page.route` 返回 503 `{ error: { code: 'unavailable', reason } }`。
- 审查：reviews/code-2026-11-14-m3-6.md 可合并（5 低，低-2/3/4 已修）；reviews/design-2026-11-14-m3-6.md 首轮可合并（3 中 5 低）→ 前端返工 1 轮全改 → 复审可合并。

## 用户已定（本轮）
- 不加「搜索由高德提供」字样；不设访客级搜索频控与防抖；全国搜索并支持门牌地址。
- 风险已告知：没有频控，每次搜索消耗 1–2 次高德配额，配额用完后搜索返回 503，内置地点不受影响。

## 本轮没做的
- 境外地点坐标偏 170–600m（code 低-1）、内存实现去重分支没有用例（低-5）、design 复审两条遗留：已并入 STATUS 的 M4-1 行。
- docs/DEPLOY-QODER.md 还不存在（M4-2 由 launch-manager 写），届时要写明「配 `AMAP_KEY` 并冒烟一次搜索」。
- 搜索历史、拖地图选点、逆地理编码：不做。

## 下一步（按顺序）
1. 用户跑完 docs/QODER-VERIFY-M3-5.md，把结果告诉负责人；结论写入 DECISIONS。DELETE 不可用就按 DATA §18.6 改成 POST `/api/buddies/:peerId/remove`（后端改路由与适配器各一处）。
2. 用户执行 docs/QODER-VERIFY-M3-6.md；重点看第 1 项（`keyConfigured`，填 Key 后是否要重新发布、声明密钥名但未填值是否挡发布）、第 6 项（位置准不准）、第 9 项（`dev` 改回 false）。
3. M3.5-1 广场骨架与图文（local）。

## 约定提醒
- **`sites/functions/index.ts` 的 `dev`**：仓库里提交的是 `dev: false`；用户做平台验证时工作区里是 `dev: true`（未提交）。提交时不要把 `dev: true` 带进去；用户验证完会改回。
- 性能报告只写当天日期的新文件（`GS_REPORT_DATE=<今天>`），不改旧报告。
- **同一时间只能有一个 Playwright 在跑**；E2E 占用 5199（local）、5198（站点前端）、5197（假后端）。负责人跑最终四道前先 `pgrep -f "playwright test"`。审查员与前端自起服务用 5175–5177 与自选端口，截图用 `chromium.launch()` 脚本，不用 `playwright test`；本轮 qa 跑 E2E 与 design 用脚本复审并行，没有互相干扰。
- Playwright/Context7/chrome-devtools MCP 仍连不上（查第三方文档用 WebFetch）。`npx` 被 devEngines 拦，用 `pnpm dlx impeccable detect` / `pnpm exec`。
- 成员返工：续接用 SendMessage；升级模型要重开成员并附审查报告路径。成员交付后会再发一条重复的完成通知，核对内容相同即可忽略。
- 后端改 `application` 的参数或表结构要同步通知 qa（harness `tests/support/site-impl.ts`、假库 `SITE_SCHEMA`）。测试 harness 必须给 `application` 传假 `fetch`，不能真的请求高德。
- 前端改界面期间不让 qa 跑 E2E；qa 的单测可以与前端并行，code 审查可以在后端交付后就开始。qa 移除断言时要追问原因。
- 派 qa 时写明「命令跑完就收结果，不要挂监视器」。派前端时要它列出 `data-testid` 与会让断言失效的行为变化。
- 无事务的并发逻辑：让后端交付时附随机调度脚本并做变异检查。
- 界面范围要先核对入口是否存在。
- E2E 里要让演示访客举手，必须经发起抽屉发信号；改 `DEMO_PARTNER_DELAYS` 或 `QUICK_POLL` 后要回看 demo-partner.spec.ts 与 buddy.spec.ts 的计时断言。
- 线上：无头浏览器被网关拦（`BOT_DETECTED`），冒烟只能由用户用真实浏览器做；函数日志在 Qoder 里查不到。

## 未决事项
- Qoder 上 M3-5、M3-6 的平台行为待用户验证（见上）。
- 用户曾把高德 Key 贴在对话里，已建议重新生成后只填在站点设置；仓库里没有这个 Key。
- 手机视口搭子全流程 E2E 在并跑时 1/40 次不明失败，单独 20/20 通过；再出现要保留 test-results。
- 本机有与项目流程无关的常驻 vite 进程（5173、5174、5176 等），是否关闭由用户定。
- 平台未确认：`lt` 是否可用（只用于 `rate_events` 清理）。
- 沿用：iOS 真机键盘遮挡未验；PWA 在 M4-1；开发态 StrictMode 下回访自动进入的访客请求发两遍（生产不受影响）。
