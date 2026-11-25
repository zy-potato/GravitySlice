# HANDOFF.md — 会话交接（每次会话结束前由负责人更新，新会话先读这里）

> 当前接棒：**待新开会话启动 `V1.1-3`（文字私信：消息请求梯度）**。
> 新会话只需读：`CLAUDE.md` + `docs/COLLABORATION.md` + 本文件 + `docs/STATUS.md` 中 `V1.1-3` 那一行与「遗留小项」+ `docs/ROADMAP.md` 模块 3「私信」+ `docs/DATA.md §32–§34`。其他文档按需查章节，不要整份通读。

## 当前位置（2026-11-25，Antigravity 接棒完成 `V1.1-2` 收尾）

- **已完成**：比赛版（基线 `2a60628`）→ `V1.0-2` 账号与引力号（`f3a22f6`）→ `V1.1-1` 个人主页与关注 / 粉丝 / 互关（`9bdcbad`）→ `V1.1-2` 互动通知与楼层直达回复（`docs/DATA.md §34`、`local` 内存实现与持久化、`/messages` 分段与互动通知中心、同感/收藏聚合与收藏提示、新增关注就地回关、`/plaza/:postId?comment=:commentId` 评论串置顶与高亮、行内快捷回复、单项免打扰、拉黑/删帖/删评联动清理、演示互动及「我的」引力号精确找人）。
- **V1.1-2 验收与审查结论**：
  - `qa-engineer` 清理 `tests/e2e/notifications.spec.ts` 未使用函数后，负责人亲自跑通四道验收：`pnpm typecheck` 0 错、`pnpm lint` 0 错、`pnpm test` 58 文件 2052 过 28 跳（含 `notifications.contract.test.ts`、`notifications.demo.test.ts`、`platform-guard`）；全量 `pnpm test:e2e`（运行期间负载升至 33.76）620 过 10 跳 4 高负载偶发失败——均为既有双上下文老用例默认 30s 超时或并发竞态（`social-graph.spec.ts:194`、`site/site-plaza.spec.ts:269`、`site/site-meet.spec.ts:13`、`site/site-buddy.spec.ts:102`），`V1.1-2` 新增及受影响用例一次全过；低负载复跑前 3 条双端全过，`site-plaza.spec.ts:269` 单 worker 独跑 8.2s 通过，已记入 `docs/STATUS.md`「遗留小项」。
  - `code-reviewer`（`reviews/code-v1.1-2.md`）与 `design-reviewer`（`reviews/design-v1.1-2.md`）均**通过**，无高（阻塞）问题；中/低建议已全部登记进 `docs/STATUS.md`「遗留小项」。
  - `docs/STATUS.md`「遗留小项」中 `meet.spec.ts:261`（只读房间超时）已加 10s 超时并通过全量 E2E，已销项。

## 下一步（直接启动 `V1.1-3`）

1. **`V1.1-3` 文字私信（消息请求梯度）**（档位：**高风险**——涉及私信梯度与拉黑联动且界面改动大 → `code-reviewer` 必审 + `design-reviewer` 并行，阻塞项才返工且最多一轮）：
   - **开工先对齐用户**：按 `docs/ROADMAP.md` 模块 3「私信」向用户确认 6 项建议默认值（仅正式账号可用 / 游客策略、消息请求纯文字 ≤200 字不含链接与联系方式且不触发离线推送、每日最多向 20 个不同陌生人发请求、对方回复即转正常会话且取消关注不退回、隐私中心「谁能发消息请求」归 `V1.1-4` 或先预留字段、忽略/删除/举报/拉黑且忽略不告知发送方）。
   - **范围与交付**：在 `docs/DATA.md §35` 定契约，落地 `local` 内存实现与持久化及界面：`/messages` 新增「私信」分段（正常会话 + 「消息请求」分组）；陌生人/单向关注仅能发一条纯文字消息请求，对方回复后转为正常会话；互关与搭子无限制；忽略 / 删除 / 举报 / 拉黑双向断开清理；敏感词与频控；本机轮询刷新（实时推送在 `V1.2-5`，图片视频在 `V1.2-6`）。
   - **顺手清理 `docs/STATUS.md` 标为 `V1.1-3` 的遗留小项**：`reviews/code-v1.1-2.md` M-1（`mergeGuestNotifications` conversion 替换 `guestId` 并丢弃自转）与 L-5/L-6/L-7、`reviews/design-v1.1-2.md` M-1（纯文字帖缩略图显示正文前几字）、M-2/M-3（375 筛选条宽度与 `focus-ring-inset`）、L-1~L-7，以及 `social-graph.spec.ts:194` / `site-plaza.spec.ts:269` / `site-meet.spec.ts:13` 补 `test.setTimeout(60_000)`。
2. 之后按 `docs/STATUS.md` 顺序：`V1.1-4` 隐私中心 → `V1.1-5` 搜索 → `V1.1-6` 草稿箱与创作者足迹 → `V1.1-7` 首包瘦身与长列表 → V1.2 Docker 后端。

## 未完成与提醒

- 本地提交均未 `git push`，**也没有任何远程备份**；是否建私有远程仓库由用户决定（推送需用户明确同意）。
- 后端相关遗留项已汇总到 `docs/STATUS.md`「遗留小项」（`adminReservedSliceId` 管理员鉴权、`followUser` 防探测口径、conversion 去重表与不经 API 下发转换人 id 等）。
- 待用户后续决策：实时网关 / 视频 Worker 是否拆 C++/Go（`V1.2-5` 前）、内测托管用香港云服务器还是宿舍 Ubuntu + 中转（`V1.3-1` 前）。

## 工程与测试长青约定（避免踩坑）

- **`sites/functions/index.ts` 的 `dev` 开关**：始终保持 `dev: false`，切勿把调试开关提交进仓库。
- **Playwright 独占与负载检查**：同一时间只能跑一个 Playwright 进程；E2E 占用 5199（local）、5198（site 前端）、5197（假后端）。跑全量 E2E 前先确认 `pgrep -f "playwright test"` 为空且 `uptime` 负载 `< 25`（机器休眠或高负载下的超时不作数）。
- **测试与审查配合**：前端改界面期间不让 `qa-engineer` 跑 E2E；前端交付时列出新增/变更的 `data-testid`；自测截图放 scratchpad，不进 `reports/`；性能报告只按当天日期新建（`GS_REPORT_DATE=<今天>`），不覆盖旧报告。
- **WebKit 与平台细节**：WebKit 的 IndexedDB 存 `Blob` 会失败，本机二进制一律存 `ArrayBuffer + mimeType`；Safari `canvas.toBlob('image/jpeg')` 会带 `APP1/APP13`，上传前走 `stripJpegMetadata`；源码与测试中的不可见字符一律用 `\uXXXX` 转义。
- **平台无关红线**：`src/data/`、`src/lib/`、`src/demo/` 严禁引用 React / DOM / `window`，确保 `platform-guard` 单测常绿。
- **命令提醒**：`npx` 会被 `devEngines` 拦截，统一用 `pnpm dlx` / `pnpm exec`；每次任务/里程碑收尾必须按 `CLAUDE.md` 负责人职责第 5 条汇报（含完成了什么、验收结果、下一步、Antigravity 与 Claude Code 新对话续跑提示词）。
