# HANDOFF.md — 会话交接（每次会话结束前由负责人更新，下次会话先读这里）

> 新会话只需读：本文件 + docs/STATUS.md 中当前小里程碑那一节。其他文档按需查，不要整份通读。

## 当前位置（2026-11-08 更新）
- 小里程碑：**M1 收尾**（M1 已交付开发与测试，卡在设计审查返工）
- 已完成：后端 #3、前端 #4/#5 已交付；qa #6 完成（单测 99/99、E2E 30/30，reports/test-2026-11-07.md）；code 审查「可合并」（reviews/code-2026-11-07-m1.md）
- 卡住：design 审查「需修改」（reviews/design-2026-11-07-m1.md）。前端在 2026-11-07 09:29–09:32 动过 RadiusSwitch、PlacePickerDrawer、EmitDrawer、DemoBanner、SignalCard、LocateNoticeBar 等文件，**修了哪几条未确认**，额度中断。

## 下一步（按顺序）
1. frontend：逐条核对并修完 design 审查的 A-1、A-2（否决项）与 D-1、D-2、C-1、B-1、B-2；A-3 及测试报告 F-1 顺手修；F-2、F-3 可留 M4。交接里逐条写“已修/未修”。
2. qa：只重跑受影响的 E2E 与 pnpm test，追加到 reports/test-2026-11-07.md（不新开报告）。
3. design-reviewer：只复核上面这几条，在原报告末尾追加“复核结论”。
4. 负责人：跑验收四道 → STATUS.md 标 M1 完成 → git commit → 更新本文件为 M2-1。

## 未决事项
- 图标已定方案 A（2026-11-08，见 DECISIONS.md），成品在 design/brand/icon/final/，M4-1 由前端接入。
