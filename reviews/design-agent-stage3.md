# Design Review — V-AgentReviewer Stage 3（Agent 工作台 UI）

- 审查基准：`docs/DESIGN.md`（§0–§3、§5–§6）与 `src/admin/components/AdminLayout.tsx`
- 审查范围：`AgentWorkbenchPage.tsx`、`AgentHealthStrip.tsx`、`AgentProposalsTab.tsx`、`AgentOpsToolsTab.tsx`、`AgentRunsTab.tsx`、`AgentBreakerEventsTab.tsx`
- 总体合规亮点：90%+ 中性表面与 1px 分隔线克制；零 `backdrop-blur`、零 `transition-all`、零 emoji 图标；全部动效均带 `motion-safe:`；全部 lucide 图标 `strokeWidth={1.5}`；核心数值与时间均带 `tnum`；文本输入与文本域均为 `text-base`；主工作台子标签栏具备 roving tabindex 与方向键支持。

---

## 高（阻塞，需修复后放行）

### H-1. 多处交互控件触控热区小于 44px（违反 DESIGN §0 / §4）
- **位置**：
  - `src/admin/components/agent/AgentOpsToolsTab.tsx:288`（简报天数快捷按钮 `1天/7天/14天/30天` 用 `min-h-8` = 32px）
  - `src/admin/components/agent/AgentOpsToolsTab.tsx:372`（`新会话` 按钮用 `min-h-8` = 32px）
  - `src/admin/components/agent/AgentProposalsTab.tsx:564`（`{shortId(detail.runId)}（看轨迹）` 按钮无最小高度，实高 ~20px）
  - `src/admin/components/agent/AgentBreakerEventsTab.tsx:259`（熔断日志 runId 按钮，~20px）与 `:388`（SSE 事件 runId 按钮，~20px）
  - `src/admin/components/agent/AgentRunsTab.tsx:533`（`<summary>查看脱敏增量（update）</summary>`，~20px）
- **修复**：
  - `AgentOpsToolsTab.tsx:288, 372` 将 `min-h-8` 改为 `min-h-11`；同时给 `:278` 标签行补 `flex-wrap gap-2`，避免 375px 宽度下 4 颗 44px 按钮横向溢出。
  - 其余内联跳转按钮与 `<summary>` 补 `inline-flex min-h-11 items-center`（或在紧凑列表行里用 `px-2 -mx-2` 负外边距保持对齐同时满足 ≥44px 热区）。

### H-2. 筛选/勾选复选框误用 `--accent` 且缺少 `focus-ring`（违反 DESIGN §1.2 / §1.5）
- **位置**：
  - `src/admin/components/agent/AgentRunsTab.tsx:267, 278`（筛选开关「仅异常/降级」「超长截断放行」使用 `accent-accent`）
  - `src/admin/components/agent/AgentProposalsTab.tsx:617`（多提案批量选择复选框使用 `accent-accent`）
- **问题**：§1.2 明确要求后台筛选与选中态一律中性，`--accent` 只给主操作按钮与在线状态点；同时原生 `<input type="checkbox">` 未挂 `focus-ring`，键盘聚焦会落回 UA 默认蓝环（违反 §1.5）。
- **修复**：
  - `AgentRunsTab.tsx:261-281` 将两个布尔筛选直接改为与左侧一致的中性切换按钮（`aria-pressed` + `focus-ring` + 选中 `border-line-strong bg-surface font-medium text-text` / 未选 `bg-subtle`）。
  - `AgentProposalsTab.tsx:605-618` 复选框改用中性 `accent-text`（或自绘中性选框），并给 `<input>` 加 `focus-ring`（或外层 `<label>` 加 `has-[:focus-visible]` 焦点环）。

---

## 中（建议本轮顺手修或登记跟进）

### M-1. 子标签栏 `overflow-x-auto` 裁切外扩 `focus-ring`（DESIGN §1.5）
- **位置**：`src/admin/pages/AgentWorkbenchPage.tsx:229, 252`
- **问题**：`tablist` 为 `overflow-x-auto pb-0.5`（无上下左右留白），内部 `role="tab"` 使用外扩 4px 的 `focus-ring`，键盘聚焦时上下边缘焦点环被裁切。
- **修复**：子标签按钮改用 `focus-ring-inset`，或 `tablist` 外层补 `p-1 -m-1`。

### M-2. `<select>` 字号小于 16px，iOS 移动端聚焦会触发视口缩放
- **位置**：`AgentProposalsTab.tsx:311, 325`（`text-xs`）、`:648`（`text-sm`）；`AgentRunsTab.tsx:238, 252`（`text-xs`）
- **修复**：移动端统一 `text-base sm:text-xs`（`:648` 用 `text-base sm:text-sm`），消除 iOS Safari 自动放大。

### M-3. 界面直出原始英文枚举与工程实现术语（人话中文 + §2 字号五档）
- **位置**：
  - `AgentBreakerEventsTab.tsx:337`：`sseState` 在非 `connected` 时直接输出英文 `connecting`/`reconnecting`/`closed`；`:380` 直接输出原始 `ev.route`；`:312-313` 含开发实现描述与非五档 `text-[11px]` `<code>`（`fetch ReadableStream`、`X-GS-Admin-Token`）。
  - `AgentOpsToolsTab.tsx:524, 528`：写 `Header SSE` 且 `ev.status` 未经 `AGENT_EVENT_STATUS_LABELS` 映射。
  - `AgentProposalsTab.tsx:737`：直接渲染原始 `detail.mark`（`false_positive`/`false_negative`）；`:769` 确认弹窗含「原子 CAS」「落库」等底层术语。
  - `AgentHealthStrip.tsx:193`：24h Token 副文案用原始 `${g}` 而非 `AGENT_GRAPH_LABELS[g]`。
- **修复**：全部枚举走中文标签表（补充中文 SSE 状态映射与 `mark` 映射）；移除 `:312-313` 的 `text-[11px]` 代码标签，将说明与确认弹窗改写为面向运营的平实中文。

### M-4. 375px 与窄详情面板下的长文本溢出风险
- **位置**：
  - `AgentProposalsTab.tsx:513, 516, 519, 736` 与 `:552-591`（2 列 `<dl>` 子项）；
  - `AgentRunsTab.tsx:431-458`（2 列 `<dl>` 子项）与 `:524-529`；
  - `AgentBreakerEventsTab.tsx:161-189`（2 列 `<dl>` 子项）与 `:337`（`sseError`）；
  - `AgentOpsToolsTab.tsx:464`（结果卡操作按钮行无 `flex-wrap`）。
- **修复**：为 2 列 `<dl>` 的子 `<div>` 加 `min-w-0`，为所有动态节点名/引用/规则轨迹/操作人/错误信息补 `[overflow-wrap:anywhere]`；`AgentOpsToolsTab.tsx:464` 补 `flex-wrap`。

---

## 低（可记入后续打磨）

- **L-1. ARIA 细节补齐**：`AgentOpsToolsTab.tsx:282-296` 天数快捷按钮补 `aria-pressed={briefDays === d}` 与 `role="group"`；`AgentBreakerEventsTab.tsx:289` 订阅开关补 `aria-pressed={sseEnabled}`；`AgentWorkbenchPage.tsx:240, 276` 补 `id`/`aria-controls`/`aria-labelledby` 绑定；列表选中行（`AgentProposalsTab.tsx:366`、`AgentRunsTab.tsx:311`）补 `aria-current="true"`；`AgentOpsToolsTab.tsx:299, 321` 与 `AgentBreakerEventsTab.tsx:199` 补 `aria-invalid`。
- **L-2. 去 AI 模板图标与圆角收口**：`AgentOpsToolsTab.tsx:446` 的 `Sparkles` 偏 AI 模板感（§0），建议换为中性的 `FileCheck2`（18px）；`AgentProposalsTab.tsx:564`、`AgentRunsTab.tsx:533`、`AgentBreakerEventsTab.tsx:259, 388` 的 `rounded`（4px）建议收口为 `rounded-card` 或去掉。
- **L-3. 少量行内计数 `tnum` 与 `truncate` 提示**：`AgentProposalsTab.tsx:598, 620, 692`、`AgentOpsToolsTab.tsx:474, 515`、`AgentRunsTab.tsx:408, 489, 497, 509`、`AgentBreakerEventsTab.tsx:232` 补 `tnum`；`AgentHealthStrip.tsx:220` 补 `title={sub}` 防静默截断。

---

## Verdict: CHANGES_REQUESTED

---

## 复审结论（Re-review）

已逐项核验 6 个文件全部修复位置：
- **高（H-1 / H-2）全部关闭**：所有触控热区已提升至 `min-h-11`（含天数快捷按钮 + 外层 `flex-wrap gap-2`、`新会话`、内联跳转 run 按钮及 `<summary>`）；`AgentRunsTab` 筛选开关已改为中性 `aria-pressed` 胶囊按钮，`AgentProposalsTab` 多提案勾选已切换为中性 `accent-text` 并补齐 `focus-ring`。
- **中（M-1 ~ M-4）全部关闭**：子标签改用 `focus-ring-inset` 消除滚动裁切；`<select>` 在移动端升至 `text-base`；英文枚举与底层术语已统一映射平实中文并移除非五档 `text-[11px]`；2 列 `<dl>` 及动态字段已补齐 `min-w-0` 与 `[overflow-wrap:anywhere]`。
- **低（L-1 ~ L-3）全部关闭**：ARIA 关联属性、`FileCheck2` 中性图标、`rounded-card` 收口、`tnum` 及 `title={sub}` 均已落位，无新增回归。

## Final Verdict: APPROVE
