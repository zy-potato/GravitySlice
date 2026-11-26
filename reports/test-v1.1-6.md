# 测试报告 V1.1-6 草稿箱、限时编辑与创作者足迹（2026-11-26，qa）

## 总表
| 项 | 范围 | 结果 |
| --- | --- | --- |
| 单测 / 契约 | 全量 `pnpm test`（负责人复跑） | 63 组，2218 过 / 28 跳 / 0 败 |
| E2E 新增 | `creator.spec.ts`，mobile + desktop | 10 / 10 过 |
| E2E 受影响 | creator plaza(含 plaza-*) search notifications buddy respond privacy | 一次全跑 354 过 / 7 跳 / 5 败；5 败重跑全过（见下），其余 plaza-privacy 重跑 4 过 |
| E2E 冒烟 | `pnpm test:e2e:smoke` | 58 / 58 过 |
| 未跑 | 全量 local、`site/`（本轮未动站点） | - |

`creator.spec.ts` 覆盖：写一半关抽屉存草稿 → 草稿 N 续写 → 发布后草稿消失；我的草稿箱二次确认删除（含泰文 / emoji / 超长昵称式标题不撑破）；`?simulate=draft-quota` 配额失败不存并提示；刷新后草稿仍在；详情「更多 → 编辑」改正文与话题 → 已编辑 + 作者「N 次浏览」；演示碰面 → 系统筛选成就行 → 直达 /me/footprint（data-highlight / data-demo）、统计与切片点亮；系统横幅开关拒绝授权回落（WebKit 无 Notification，走「不支持」文案分支）。隐私守卫：`helpers.ts` 的 ALLOWED_KEYS 与 assertPrivacy 覆盖 `gs.footprint.` / `gs.postViews.` / `gs.systemNotify.`（无坐标、地点、消息文本、凭证、高精度数字；键集合固定）。零 console error 由 fixture 自动断言。

## 修过时断言（只改断言，界面行为按契约）
- `gs-plaza` IndexedDB 升 v2：plaza.spec、plaza-title 的 `indexedDB.open('gs-plaza', 1)` 改为不带版本号。
- buddy.spec：碰面记录挪到 /me/footprint（经 me-footprint-entry、footprint-back 进出）。
- plaza-controls、plaza-extreme：`nearby-count` 已 aria-hidden 且 `nearby-count-live` 同文案，`getByText` 改为 `getByTestId('nearby-count').filter`。
- plaza-marks 5、8：作者 24h 内帖子现在有「更多」（仅编辑菜单），断言改为无举报 / 拉黑入口。

## 失败项
无遗留失败。首轮 5 败（privacy 1、2，search 1、2，plaza F3）与 1 次 plaza-privacy 超时均发生在本机休眠 / 系统负载 200+ 期间（用例耗时显示 7.7h），清负载后重跑全部通过，判定为环境抖动，非缺陷。

## 疑似界面问题（低，不阻塞）
- 关闭的发帖抽屉会保留上次内容与草稿归属（draftId），再开直接覆盖原草稿而非新建一篇；与「关抽屉存草稿」文案可能存在预期差，请 design / 负责人确认是否符合 §38.4。

## 结论
可以交付。
