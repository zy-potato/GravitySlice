# 测试报告 V1.1-4 隐私与安全中心 & 昵称搜索（2026-11-25）

范围：T2 单测门禁收口 + T4 三档分层 E2E（定向 `test:e2e:local` 覆盖本轮新增 `privacy.spec.ts` 及 5 个受影响 local spec，外加核心冒烟 `test:e2e:smoke`；均为 mobile 375×812 WebKit + desktop 1280×800 Chromium，零 `console` / `pageerror` 与 `assertPrivacy` 自动断言）。

## 总表

| 命令 / 用例范围 | 结果 | 耗时 | 说明 |
| --- | --- | --- | --- |
| `pnpm typecheck && pnpm lint` | **通过（0 错误）** | — | 补齐 `privacy.contract.test.ts` 的 `type StoredDmState` 导入后全仓通过 |
| `pnpm test`（全量 Vitest 单测） | **61 files · 2107 passed / 28 skipped** | 9.7s | `privacy.contract.test.ts`（18/18，含 H-1 回归）、`dmFilter.test.ts`、`identity.test.ts`、`platform-guard.test.ts` 全通过 |
| `pnpm test:e2e:local tests/e2e/privacy.spec.ts tests/e2e/notifications.spec.ts tests/e2e/buddy.spec.ts tests/e2e/plaza-marks.spec.ts tests/e2e/social-graph.spec.ts tests/e2e/dm.spec.ts` | **66 passed** | 3.8m | 全过（0 失败，0 跳过） |
| ├─ `tests/e2e/privacy.spec.ts`（3 用例 × 2 端） | 6 passed | — | 新增：私信策略闭环 / 隐藏列表与昵称搜索闭环 / 黑名单与解除拉黑闭环 |
| ├─ `tests/e2e/notifications.spec.ts`（2 用例 × 2 端） | 4 passed | — | 已适配找人空输入报错 + 小写引力号直达 |
| ├─ `tests/e2e/buddy.spec.ts`（7 用例 × 2 端） | 14 passed | — | 已更新 local 模式 `SafetySheet` 可解除文案断言 |
| ├─ `tests/e2e/plaza-marks.spec.ts`（14 用例 × 2 端） | 28 passed | — | 已更新 local 模式 `SafetySheet` 可解除文案断言 |
| ├─ `tests/e2e/social-graph.spec.ts`（3 用例 × 2 端） | 6 passed | — | 无回归 |
| └─ `tests/e2e/dm.spec.ts`（4 用例 × 2 端） | 8 passed | — | 无回归 |
| `pnpm test:e2e:smoke`（`nav-shell` + `visitor-identity` + `account`） | **58 passed** | 1.5m | 核心冒烟双端全过（0 失败） |

## 失败项

- 无失败项（单测、定向 local E2E 与核心冒烟均一次全绿）。
- 隐私守卫已扩展至 `gs.privacy.*`（`tests/e2e/helpers.ts` 校验白名单键、严格双布尔字段、无精确坐标与无原始凭证），全部用例通过 `noOverflow(page)` 与 `assertPrivacy(page)`。

## 结论

- 目录归属严格限定在 `tests/**` 与 `reports/**`，未改动 `src/**`、`docs/**`、`reviews/**`、`.claude/**`。
- **结论**：V1.1-4 的 T2 尾项修复与 T4 E2E 验证全部通过，可进入审查/收尾交付阶段。
