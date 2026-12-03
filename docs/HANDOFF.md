# HANDOFF.md — 会话交接（每次会话结束前由负责人更新，新会话先读这里）

> 当前接棒：**无（`V1.3-4b` 已于 2026-12-03 结项）**；下一棒 **`V1.3-4c`**（`/admin/` 数据总览 + 漏斗按分区 + 加精入口 + 分享卡 Canvas 重绘）。
> 唯一契约：[docs/data/v1.3-4-plaza-search-metrics.md](data/v1.3-4-plaza-search-metrics.md)（§5.3–§5.4、§6；实现补记 §9 / §9.1）；任务与遗留见 `docs/STATUS.md` 第三段 `V1.3-4c` 行与「遗留小项」。

## 一、`V1.3-4b` 已完成（Claude Code，2026-12-03）

- **拆棒**：用户确认原 4b 再拆为 4b（主站界面）+ 4c（后台大屏 + 分享卡），主会话按 §5.1 连贯开发（`DECISIONS` 2026-12-03 两条）。
- **首包腾挪（§7.4）**：没动 `gate` / `resume`（写入口同步依赖）；下沉附近页置顶「我发起的」卡片（`src/app/nearby/PinnedSignalCard.tsx`，空闲预取 + `ChunkErrorBoundary variant="inline"`）、本机演示开关 / 提示条（构建期剔除）、`demoSync`（动态 import）。api 首包 **149.2 → 146.52KB**。
- **广场**：四频道（发现 / 关注 / 同城 / 引力精选），P7 专题条只在精选频道；6 分区胶囊替代切片筛选（`CategoryChips`，`data-category`）；精选角标；发帖 / 编辑抽屉选分区（缺省推导、精选视频前端拦截、`field: 'category'` 错误就地显示），「发篇返图」预填 `meetup`；草稿可选 `category`（旧草稿兼容）。
- **`/search` 探索页**：最近搜索 → 广场热榜（名次 + 热/新，中性色）→ 同城信号风向；本机联想（历史 + 话题）；热榜会话缓存键含 `blockTick`；帖子栏分区胶囊。新文件 `SearchExplore.tsx` / `trending.ts`。
- **游客引导与顺手项**：免打扰入口与隐私开关对游客给登录引导；≥1024 右栏评论框游客只读；`design-v1.3-3` 中 4、低 1~3 全部收口。
- **审查**：`code-reviewer` 0 High（中 1 当轮修）；`design-reviewer` 3 High 一轮关闭、复审通过。
- **门禁**：`typecheck` / `lint` 0 错；`pnpm test` 65 组 1,183 过；全量 `test:e2e:local` 617 过 / 9 跳；修复后受影响 137 过；`test:e2e:api` 17/17；`smoke` 62/62。报告 [reports/test-v1.3-4b.md](../reports/test-v1.3-4b.md)。

## 二、`V1.3-4c` 开工须知（按顺序）

1. `/admin/` 默认首页「数据总览」（契约 §5.3–§5.4）：指标卡 + `today / 7d / 30d` + 自绘 SVG 折线 / 柱状 + 三个分布 + 健康条；不引图表库；`bundle-budget` 单测补「`/admin/` 独占包 < 60KB」断言（现有测试已算出 `adminExclusive`，只缺断言）。
2. 漏斗页加「按分区」（`byCategory`）；后台帖子处「加精 / 取消加精」二次确认（`PUT /api/admin/posts/:id/featured`）。
3. 分享卡 Canvas 重绘（契约 §6）：`ShareCardPayload` 改 `categoryLabel` / `coverUrl` / `avatarUrl`，二维码纠错 Q，图片加载失败降级不抛错；版式按 `V1.3-PRODUCT-ITERATION.md` §8。
4. 顺手：`code-v1.3-4b` 低 1~5（热榜按需取 / 失败保留旧值 / 联想闪现 / P7 按需 / 置顶占位已修）与 `design-v1.3-4b` 中/低 4 项（见 STATUS 遗留小项）。
5. 审查：`design-reviewer` 必审，`code-reviewer` 复核后台数据流；收尾跑 `test:e2e:api`（含 `admin.spec.ts`）+ 受影响 `test:e2e:local` + `smoke`。

## 三、提醒

- 本次仅本地 `git commit`，**未 `git push`、未操作香港服务器**。线上部署 `0011` 时须**先停旧 api 容器再迁移**。
- 本机 Docker 栈全部 `healthy`；严禁双工具同时操作 `docker compose` 或 Playwright；长跑 E2E 用 `caffeinate -is` 包裹。
- 工作区外部工具生成物（`.claude/settings.json`、`.mcp.json`、`AGENTS.md` 的既有改动及 `.claude/CLAUDE.md`、`.codegraph/`、`.codex/`、`.cursor/`、`.vscode/`）保持隔离未提交；严禁读取或提交 `.env`。
