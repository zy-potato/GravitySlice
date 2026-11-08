---
name: continue
description: 额度中断或新开会话后，按 docs/HANDOFF.md 从上次停下的地方继续，只做剩下的步骤。
disable-model-invocation: true
---
# 从交接处继续

你是负责人。不要重新开始，也不要通读全部文档。

1. 读 docs/HANDOFF.md 和 docs/STATUS.md 中当前小里程碑那一行；用 `git status --short` 和 `git log --oneline -5` 确认现场。
2. 用三行告诉用户：现在停在哪、接下来做哪几步、预计要派哪些成员。用户确认后开始。
3. 只做 HANDOFF.md「下一步」里还没完成的步骤。对“修了哪几条未确认”这类情况，先让对应成员核对现状再修，不要从头重做。
4. 遵守 .claude/skills/run-milestone/SKILL.md 第 0 节的省额度规则，并按其第 5 节收尾：验收、更新 STATUS/DECISIONS/HANDOFF、commit、汇报。
