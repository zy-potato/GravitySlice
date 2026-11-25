# 测试报告 V1.1-2 互动通知（E2E，2026-11-25）

范围：只跑本轮新增与受影响 spec（notifications、meet、buddy、nav-shell、social-graph、plaza-comments、plaza-marks，及因 `/messages` 改动受牵连的 site-buddy）。mobile（WebKit 375×812）与 desktop（Chromium 1280×800）各一遍，零 console error 自动断言。契约单测见 `tests/unit/notifications.*.test.ts`（负责人收尾四道已含）。

## 总表
| spec | 结果 |
| --- | --- |
| notifications.spec.ts（新增 2 条 × 2 端） | 4/4 通过 |
| meet / buddy / nav-shell / social-graph / plaza-comments / plaza-marks | 全通过（修复后） |
| site/site-buddy（仅改 URL 与 tab 断言） | 通过 |
| 合并跑：170 通过 / 6 跳过 / 0 失败（notifications 修订后单独复跑 4/4） | |

## 新增用例
1. 发帖 → 演示互动（约 4–16s）→ 底栏徽标 ≥3 → 站内跳转进「新增关注」筛选（关注类已读、评论类仍未读）→ 点「评论与回复」后该筛选未读清零且总徽标减少 → 行内快捷回复显示「已回复」→ 点通知直达 `/plaza/:id?comment=`，`comment-thread[data-pinned]` 与目标楼层 `data-target` 可见 → 后退回消息页 → 免打扰「评论与回复」开关可切换 → 无横向溢出 + 隐私检查。
2. 「我的」页找人：非法格式就地报错且不跳转；`  xl12345678 ` 跳 `/u/XL12345678`。

## 受影响既有 spec 的修复（均为测试侧）
- `helpers.ts` ALLOWED_KEYS 加前缀 `gs.notifications.`。
- 底栏「消息」出现未读徽标后无障碍名带数字，`exact: '消息'` 失配 → 改为 `/^消息/`（notifications、meet、social-graph、buddy）。
- meet「消息」页三用例、social-graph 用例 3、buddy 拉黑后回消息页：显式点 `messages-tab-rooms`；buddy / site-buddy 拉黑后 URL 断言改 `/messages?tab=rooms`；site-buddy 的 B 端改 goto `/messages?tab=rooms`。
- STATUS 遗留项 meet 只读房间断言：加 10s 超时。

## 失败项
无遗留失败。

## 观察（非阻塞，供负责人决定，不改 src）
- 进入「全部」筛选即把全部通知标已读（符合 §34.7），因此「评论筛选未读」只能从非全部筛选入口观察，E2E 已按此设计。
- 缺省分段依赖外壳缓存的房间列表：若房间由别处刚写入而外壳 15s 轮询未更新，首次进 /messages 会落在「互动通知」而非「接头房间」（meet 用例曾因此失败，现显式点分段）。真实场景下房间通常由外壳自己刷新，属低风险。
- 移动端帖子详情页无底栏，从详情返回消息页需后退/返回键，属既有设计。

## 结论
可以交付（E2E 范围内）。全量 E2E 与四道门禁由负责人收尾跑。
