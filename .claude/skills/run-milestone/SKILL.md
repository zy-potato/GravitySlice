---
name: run-milestone
description: 负责人用来推进一个里程碑（M1–M4）的完整流程：读状态、拆任务、组队、并行开发、测试、双审查、验收、提交、汇报。
argument-hint: "[M1|M2|M3|M4]"
disable-model-invocation: true
---
# 推进里程碑 $ARGUMENTS

你是负责人。严格按下面的顺序推进 $ARGUMENTS，每一步完成再进入下一步。

## 1. 对齐
- 读 CLAUDE.md、docs/STATUS.md（$ARGUMENTS 的范围、验收标准、任务表）、docs/DATA.md、docs/DECISIONS.md、上一轮 reports/ 与 reviews/ 的遗留项。
- 如果上一个里程碑在 STATUS.md 里还不是“完成”，先停下来告诉用户还差什么。
- 用三五行向用户复述：本轮目标、验收标准、不做什么、需要用户先决定的事。需要用户决定的事没定之前不派活。

## 2. 契约与任务
- 先补齐 docs/DATA.md 中本轮要用的接口与数据结构，再在 STATUS.md 写任务表：编号、负责人、目录、产出、验收命令。
- 每个任务只属于一个角色的目录（见 CLAUDE.md 目录归属）。跨目录的拆成两个任务并标明先后。

## 3. 组队与开发
- 按 CLAUDE.md 的「各里程碑阵容」选成员，只拉本轮需要的人。
- 用智能体团队时：用对应 agent 类型创建队友，名字用 frontend、backend、qa、design、code、launch；用子智能体时：按任务调用对应 agent。
- 派活提示里写清：任务编号、要读的文档章节、只能改的目录、验收命令、交接格式。成员看不到你的对话历史。
- 前端与后端并行；前端在后端交付前用内存实现开发。你等成员交付，不替成员写代码。

## 4. 验证
- 开发完成后派 qa-engineer：补本轮 E2E 与单测，跑四道验收，写 reports/test-日期.md。
- 然后并行派 design-reviewer 与 code-reviewer（没有界面改动时可不派 design-reviewer），各写一份 reviews/。
- 任一份结论是“需修改/否决”：把问题按目录分给对应成员修，修完回到本步重新测试和复审。

## 5. 验收与收尾
- 你亲自运行 `pnpm typecheck && pnpm lint && pnpm test && pnpm test:e2e`，并对照验收标准在本地预览里走一遍主流程。
- 全部通过后：更新 STATUS.md（任务与里程碑状态）、DECISIONS.md（本轮决策），然后 `git add -A && git commit -m "$ARGUMENTS 完成：<一句话>"`。不 push。
- 按汇报格式向用户汇报：本轮完成了什么（如何打开本地预览）｜验收结果｜截图与报告位置｜已确认 vs 待用户决定｜下一个里程碑的建议。
