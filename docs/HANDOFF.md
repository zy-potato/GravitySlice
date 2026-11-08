# HANDOFF.md — 会话交接（每次会话结束前由负责人更新，下次会话先读这里）

> 新会话只需读：本文件 + docs/STATUS.md 中当前小里程碑那一节。其他文档按需查，不要整份通读。

## 当前位置（2026-11-09 更新）
- 小里程碑：**M2-1 契约与访客身份**（未开始）。用 `/run-milestone M2-1` 启动。
- M1.5-2 同城与自选位置 **已完成并提交**：code 复核、design 复核均「可合并」；四道验收全绿（单测 212/212、E2E 118/118）。

## 已完成（M1.5-2）
- 半径四档 500m/2km/5km/同城（50000）；距离档位 8 档（2km+ 拆为 2-5km/5-10km/10km+）；同城标签按 DATA.md §10.3（内置地点城市 / 定位用 nearestCity / 否则「同城 · 50km 内」）。
- `src/lib/places/`：8 城 68 个地点、搜索、最近城市、`pushRecentPlace`；`Place.name` 为短名，界面用 `placeDisplayName`；M1 的 6 个 id 不变。
- 位置抽屉：搜索（顶部）→ 定位 → 最近使用（`gs.recentPlaces`，只存 placeId；当前地点临时显示在首位，不写存储）→ 按城市推荐（城市 radiogroup，按商圈/高校/地标分组）。3 步可达。
- 演示数据加远距离组（farCount 缺省 12，5–10km 与 10–45km 各半），随近距离组一起生成。
- 用户追加：6 个自绘切片线条图标（`src/components/slice-icons.ts` + `SliceIcon`，切片色令牌 `--slice-<key>`）；品牌锁定组合「引力切片」+ 英文副标 GravitySlice（首屏、电脑左栏；手机顶栏只中文）。
- E2E 改为独占 5199 端口、每次新起 dev server（playwright.config.ts）。

## 下一步（按顺序）
1. M2-1：负责人定稿 DATA.md 的 M2 部分（访客身份、发信号、站点接口清单、防三角定位频控方案——含 M1.5-2 code A-1：站点模式下内置地点是否免频控由服务端按网格值判定）；访客一键进入；N-1/N-2 小修。见 STATUS.md「后续小里程碑切分」。
2. 然后 M2-2 发起抽屉（替换 ComposeInfoDrawer）。M2-3 站点后端时注意 code D-1：同城查询要索引与条数上限。

## 约定提醒
- 性能报告只写当天日期的新文件（`GS_REPORT_DATE=<今天>`），不改旧报告。
- 5173 常被别的会话的 dev server 占用；E2E 用 5199，审查员自起服务用 5174–5176。
- Playwright/Context7/chrome-devtools MCP 本次连不上，成员改用项目内 @playwright/test 脚本截图，可行。

## 未决事项
- PWA manifest 与各尺寸图标在 M4-1。
- 以后可由设计师出正式切片图标，整套替换 `src/components/slice-icons.ts` 即可（用户 2026-11-09 提过「后续看能不能设计一些合适的」）。
- 低优先级遗留已排进 M4-1（含 M1.5-2：数据层导出 `CITY_RADIUS_METERS`）；`pushRecentPlace` 不清洗已有重复（前端读取时已去重，不处理）。
- 地图任意选点：赛后。
