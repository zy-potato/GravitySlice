# V1.4-6a 测试与验收报告（2026-12-07）

- **里程碑范围**：`V1.4-6a`（`A1` `code-v1.4-5` M-1～M-4 + L-1/L-3、`A2` `design-v1.4-5` M-1～M-2 + L-1～L-4、`C5` `code-v1.3-6b-register` 防刷细项、`C2` 个人主页搭子数与隐私边界、`D2` 发帖正文 `@` 提及后端 + 迁移 `0013` + 通知）
- **契约与审查**：[docs/data/v1.4-6-polish-and-mentions.md](../docs/data/v1.4-6-polish-and-mentions.md)｜[reviews/code-v1.4-6a.md](../reviews/code-v1.4-6a.md)（独立 `code-reviewer`：0 高 / 4 中 / 2 低，**允许放行**）

## 门禁总表

| 门禁 | 命令 | 结果 | 说明 |
| --- | --- | --- | --- |
| 类型检查 | `pnpm typecheck` | **通过（0 错）** | 前端 + `@gravityslice/server` 全绿 |
| 代码规范 | `pnpm lint` | **通过（0 错 0 警）** | — |
| 单元与契约测试 | `pnpm test` | **75/75 文件，1,244 过 / 11 跳** | 新增 `tests/unit/v14-6a.contract.test.ts`（4 例）；`bundle-budget.test.ts` 增扫 `demo@gravityslice.local` |
| 真容器 API 集成测试 | `env -u ALIBABA_CLOUD_* -u ALI_SMS_* SMS_MODE=off pnpm test:api` | **18/18 文件，103 过 / 1 跳** | 新增 `tests/api/v14-6a.api.test.ts`（4 例，覆盖 M-1/M-2/M-4/C5/C2/D2 与迁移 `0013`） |
| 受影响本机 E2E | `pnpm test:e2e:local`（`v144-login`/`social-graph`/`privacy`/`guest-readonly`/`notifications`/`me-hub`/`v136-ui`） | **全通过（0 败）** | 含 `guest-readonly` 异常态单 `<h1>` 与无吸底条回归、`privacy` 搭子数随关注列表隐藏回归 |
| 核心冒烟 E2E | `pnpm test:e2e:smoke` | **62/62 通过** | — |
| 真后端 E2E | `pnpm test:e2e:api`（本机 Docker `api` `SMS_MODE=mock`） | **23/23 通过** | 含实时、短视频、管理员、短信与 D1 分享落地 |

## 结论

全部门禁一次通过，独立 `code-reviewer` 无阻塞项放行（4 中 2 低已记入 `docs/STATUS.md`「遗留小项」，计划于 `V1.4-6b` 开头顺手收口）。可本地提交并进入 `V1.4-6b`。
