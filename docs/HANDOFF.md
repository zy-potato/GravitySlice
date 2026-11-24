# HANDOFF.md — 会话交接（每次会话结束前由负责人更新，新会话先读这里）

> 当前接棒：**待新开会话启动 `V1.1-2`（消息中心「互动通知」与楼层直达回复）**。
> 新会话只需读：`CLAUDE.md` + `docs/COLLABORATION.md` + 本文件 + `docs/STATUS.md` 中 `V1.1-2` 那一行与「遗留小项」+ `docs/DATA.md §32–§33`。其他文档按需查章节，不要整份通读。

## 当前位置（2026-11-25，Claude Code 复核 V1.1-1 + 规划重排）

- **已完成**：比赛版（基线 `2a60628`）→ `V1.0-2` 账号与引力号（`f3a22f6`）→ `V1.1-1` 个人主页与关注 / 粉丝 / 互关（`9bdcbad`，Antigravity 交付；Claude Code 2026-11-25 独立复跑四道全绿：typecheck 0 错、lint 0 错、单测 56 文件 2005 过 28 跳、E2E 619 过 10 跳 1 偶发失败——`meet.spec.ts:261` 全量负载下 WebKit 超时，单独重跑 5/5 通过，已记入 STATUS「遗留小项」）。
- **本次规划调整（用户 2026-11-25 拍板，详见 `docs/DECISIONS.md`）**：
  1. **里程碑重排**：V1.1 本机产品闭环（`V1.1-2` ~ `V1.1-7`，只需 `pnpm dev`）→ V1.2 本机 Docker 后端（`V1.2-1` ~ `V1.2-7`）→ V1.3 服务器与域名上线（`V1.3-1` ~ `V1.3-3`）→ V2.0。完整表在 `docs/STATUS.md`。
  2. **私信梯度改了红线**：陌生人只能发一条纯文字消息请求，对方回复后可持续对话；互关与搭子无限制；聊天图片视频在 `V1.2-6`。`V1.1-3` 开工对齐时要向用户确认 ROADMAP 模块 3 列出的几项默认值。
  3. **本机 Docker 用已安装的 Docker Desktop**；V1.2 compose 含 PostgreSQL 16 + PostGIS、Redis、MinIO、Mailpit。
  4. **测试与审查收缩**：见 `CLAUDE.md`「测试与审查分级」——按风险决定派几个审查员；只有阻塞问题返工且最多一轮；全量 E2E 只在收尾跑一次。
  5. 不做脚本驱动的多 Agent 自动编排。

## 下一步（直接启动 `V1.1-2`）

1. **`V1.1-2` 互动通知与楼层直达回复**（档位：常规偏高，改界面也改数据层 → `code-reviewer` + `design-reviewer` 各一次，阻塞问题才返工）：
   - 在 `docs/DATA.md §34` 定契约，落地 `local` 内存实现与界面：`/messages` 新增「互动通知」（全部 / 评论与回复 / 赞与收藏 / 新增关注 + 未读红点）；新增关注就地回关、同感/收藏按帖聚合、评论、回复、帖子被转成信号；点通知直达 `/plaza/:postId?comment=:commentId` 并高亮楼层，行内快捷回复；单项免打扰；拉黑/删帖/删评联动清理；本机持久化。
   - 红点口径：本机即时 / 轮询出红点（实时推送在 `V1.2-5`）。
   - 顺带小项：主页或「我的」支持输入引力号精确跳转 `/u/:sliceId`。
2. 之后按 `docs/STATUS.md` 顺序：`V1.1-3` 文字私信 → `V1.1-4` 隐私中心 → `V1.1-5` 搜索 → `V1.1-6` 草稿箱 → `V1.1-7` 首包瘦身 → V1.2 Docker 后端。

## 未完成与提醒

- 本地提交均未 `git push`，**也没有任何远程备份**；是否建私有远程仓库由用户决定（推送需用户明确同意）。
- 后端相关遗留项已汇总到 `docs/STATUS.md`「遗留小项」（`adminReservedSliceId` 管理员鉴权、`followUser` 防探测口径等）。
- 待用户后续决策：实时网关 / 视频 Worker 是否拆 C++/Go（`V1.2-5` 前）、内测托管用香港云服务器还是宿舍 Ubuntu + 中转（`V1.3-1` 前）。

## 工程与测试长青约定（避免踩坑）

- **`sites/functions/index.ts` 的 `dev` 开关**：始终保持 `dev: false`，切勿把调试开关提交进仓库。
- **Playwright 独占与负载检查**：同一时间只能跑一个 Playwright 进程；E2E 占用 5199（local）、5198（site 前端）、5197（假后端）。跑全量 E2E 前先确认 `pgrep -f "playwright test"` 为空且 `uptime` 负载 `< 25`（机器休眠或高负载下的超时不作数）。
- **测试与审查配合**：前端改界面期间不让 `qa-engineer` 跑 E2E；前端交付时列出新增/变更的 `data-testid`；自测截图放 scratchpad，不进 `reports/`；性能报告只按当天日期新建（`GS_REPORT_DATE=<今天>`），不覆盖旧报告。
- **WebKit 与平台细节**：WebKit 的 IndexedDB 存 `Blob` 会失败，本机二进制一律存 `ArrayBuffer + mimeType`；Safari `canvas.toBlob('image/jpeg')` 会带 `APP1/APP13`，上传前走 `stripJpegMetadata`；源码与测试中的不可见字符一律用 `\uXXXX` 转义。
- **平台无关红线**：`src/data/`、`src/lib/`、`src/demo/` 严禁引用 React / DOM / `window`，确保 `platform-guard` 单测常绿。
- **命令提醒**：`npx` 会被 `devEngines` 拦截，统一用 `pnpm dlx` / `pnpm exec`；每次任务/里程碑收尾必须按 `CLAUDE.md` 负责人职责第 5 条汇报（含完成了什么、验收结果、下一步、Antigravity 与 Claude Code 新对话续跑提示词）。
