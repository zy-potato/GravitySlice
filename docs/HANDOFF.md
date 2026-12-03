# HANDOFF.md — 会话交接（每次会话结束前由负责人更新，新会话先读这里）

> 当前接棒：**无（`V1.3-4a` 已于 2026-12-03 结项）**；下一棒 **`V1.3-4b`**（界面：广场四频道 + 6 分区胶囊条与发帖选分区、`/search` 探索页、`/admin/` 数据总览与加精入口、分享卡 Canvas 重绘；开工第一步先腾挪首包）。
> 唯一契约：[docs/data/v1.3-4-plaza-search-metrics.md](data/v1.3-4-plaza-search-metrics.md)（含 §9 实现补记）；任务与遗留见 `docs/STATUS.md` 第三段 `V1.3-4b` 行与「遗留小项」。

## 一、`V1.3-4a` 已完成（Claude Code，2026-12-03）

- **契约与决策**：用户按推荐拍板三项——拆 4a / 4b 两棒；`code-v1.3-3` M-3 游客改通知 / 隐私 / 私信请求设置统一 `auth_required`；「约局返图」分区要求近 30 天真实碰面。见 `docs/DECISIONS.md` 2026-12-03 两条。
- **迁移 `0011_v13_4_plaza_metrics.sql`**（本机开发库与测试库已应用）：`posts.category`（回填：有视频 → video、篮球/羽毛球 → sports、咖啡/约饭 → city-guide、其余 share）、`posts.featured_at`、`signals.city_id`、`user_interest_profiles.category_weights`、`rec_funnel_daily.category`（主键重建）、`admin_daily_metrics` 长格式窄表与时间索引。
- **数据层（`DataApi` 89 → 90）**：`PostCategory` / `POST_CATEGORIES` / `defaultPostCategory`；`PostView.category`（必有）+ `featured?: true`；`PlazaFeedTab` 新增 `featured`；`PostQuery` / `PostSearchOptions` / `CreatePostInput` / `EditPostInput` 支持 `category`；新增 `getSearchTrending`（只出排序与标签、零数值）。`local` 与 `api` 双端同口径，演示种子 6 个分区都有内容、约 20% 加精。
- **独立后端**：`trending.service.ts`（`GET /api/search/trending`，两级缓存 + 单飞锁）、`metrics.service.ts`（HyperLogLog 日活、分钟级请求 / 5xx、5 分钟汇总 + 读时补算今天、`GET /api/admin/metrics/overview`、`PUT /api/admin/posts/:id/featured` + 审计）；推荐 `pref_slice` → `pref_category`、打散按分区、画像缓存键 v2、个性化游标 v3；漏斗按分区记。
- **遗留收口**：M-2 找回密码发码后台投递 + IP 限频前置；M-1 Lua `peek` 三段式（不毁验证码、无新枚举口）；M-3 双端游客设置 `auth_required`。
- **审查**：`code-reviewer`（Opus）0 High，可合并；Medium 2 / 5 与 M-1 限频前置当轮修复，其余记入遗留小项（[reviews/code-v1.3-4a.md](../reviews/code-v1.3-4a.md)）。
- **门禁**：`typecheck` / `lint` 0 错；`pnpm test` 64 组 1,176 过；`pnpm test:api` 15 组 80 过 / 1 跳；受影响 `test:e2e:local` 152 过 / 2 跳；`test:e2e:api` 17/17；`smoke` 62/62；api 首包 149.2KB。报告 [reports/test-v1.3-4a.md](../reports/test-v1.3-4a.md)。

## 二、`V1.3-4b` 开工须知（按顺序）

1. **先腾挪首包**（契约 §7.4 / `code-v1.3-4a` M-6）：api 首包仅余 < 1KB，把 `AppRoot` / `ShellContext` 的 `gate` / `resume` 等非首屏逻辑下沉懒块，目标余量 ≥ 3KB，再加任何界面；`/admin/` 独占包 `< 60KB`，`bundle-budget` 单测补这一项。
2. 广场：顶部四频道（发现 / 关注 / 同城 / 引力精选，Key 沿用 `local`）+ 6 分区胶囊条替代原切片筛选；精选频道顶部复用 `P7` 专题条；发帖抽屉选分区（缺省推导、视频分区需视频、约局返图无资格时给提示）；接头房间「发篇返图」预填 `category: 'meetup'`；`PostView.featured` 角标。
3. `/search` 探索页（契约 §4.5）：历史 → 热榜（话题 + 帖子，`hot` / `new` 标记）→ 同城风向；输入联想只用本机历史 + 已拉取话题；收口 `code-v1.2-4b` M-1。
4. `/admin/` 「数据总览」默认首页：指标卡 + `today / 7d / 30d` + 自绘 SVG + 三个分布 + 健康条；漏斗页加「按分区」（`byCategory`）；帖子处加精 / 取消加精。
5. 分享卡 Canvas 重绘（契约 §6，`ShareCardPayload` 改 `categoryLabel` / `coverUrl` / `avatarUrl`）。
6. 游客打开通知 / 隐私 / 私信请求设置页直接给登录引导（现在会先乐观切换再被 403 拒绝）；顺手 `design-v1.3-3` 中 4、低 1~3。
7. 审查：`design-reviewer` 必审（界面大），`code-reviewer` 复核前端数据流；收尾跑受影响 `test:e2e:local` + `test:e2e:api` + `smoke`（改动 `AppRoot` 属全局底座，跑全量 `test:e2e:local`）。

## 三、提醒

- 本次仅本地 `git commit`，**未 `git push`、未操作香港服务器**。线上部署 `0011` 时须**先停旧 api 容器再迁移**（漏斗主键重建后旧代码写入会静默失败）。
- 本机 Docker 栈全部 `healthy`，`api` 已重建并跑过 `0011`；严禁双工具同时操作 `docker compose` 或 Playwright；长跑 E2E 用 `caffeinate -is` 包裹。
- 工作区外部工具生成物（`.claude/settings.json`、`.mcp.json`、`AGENTS.md` 的既有改动及 `.claude/CLAUDE.md`、`.codegraph/`、`.codex/`、`.cursor/`、`.vscode/`）保持隔离未提交；严禁读取或提交 `.env`。
