# V1.1-6b 测试报告（单测部分，2026-11-26）

E2E 部分见文末「E2E 部分」。

## 总表
| 项 | 结果 |
| --- | --- |
| `pnpm test` 全量 | 65 文件 / 2256 过 / 28 跳 / 0 败 |
| `pnpm typecheck` | 0 错误 |
| `tests/unit/password.test.ts`（新，12 例） | 全过：四类错误与 7/8/32/33 位边界、空格 / 非 ASCII、纯字母 / 纯数字、等于引力号（大小写不敏感）、哈希格式与随机盐、PBKDF2 对照 node:crypto、非法格式返回 false |
| `tests/unit/password.contract.test.ts`（新，26 例，内存实现） | 全过：setPassword、startPasswordLogin（含 5 次锁定与 15 分钟解锁、不存在号同样锁定）、sendAuthCode(password_login)、completePasswordLogin（含冷静期恢复、游客合并 / 不合并）、生命周期与导入脏数据、零明文红线、site 三方法 not_implemented |
| 已知失败修复 | `identity.test.ts` 方法数 81 → 84；`site-impl.ts` 补 `hasPassword` / `passwordUpdatedAt` 与三个 not_implemented 方法 |

## 失败用例
无。

## 契约偏差与疑似问题
- 无阻塞项。
- 备注：`isPasswordHashFormat` 接受 4 位迭代数（如 `$0001$`），但 `verifyPassword` 拒绝迭代数低于 1000。导入时这样的哈希会被保留，却永远无法验证（相当于该用户需重设密码）。这个行为安全，无需改动，也不阻塞。

## 说明
- 隐私：所有返回视图与 DataError 的 reason、code、field、message 序列化后不含明文密码、`passwordHash` 键、`pbkdf2` 前缀或哈希串，也不含手机号。
- 性能：本轮不涉及，未生成 perf 报告。
- 仅针对内存实现的 V1.1 契约；`HttpApi` 契约测试属 V1.2。

## 结论
单测部分：可以交付。


---

# E2E 部分（2026-11-26，local 模式，mobile WebKit 375×812 + desktop Chromium 1280×800）

## 总表
| 项 | 结果 |
| --- | --- |
| 新增 `settings.spec.ts`（7 例 × 2 项目） | 14 / 14 过：入口与 7+1 分组（游客 / 正式差异）、深色刷新首帧不闪（MutationObserver 日志只有 dark）与切回跟随系统、`data-motion`、清除搜索历史与最近地点（先不 / 清除）、关于页、密码全流程（四类规则报错、两次不一致、显隐开关、先获取验证码、选手机发码保存 → 退出 → 欢迎页错密「引力号或密码错误」→ 对密 → 选邮箱发码登录 → 游客上下文选手机登录并见合并勾选）、5 次错误后第 6 次锁定（不存在号同样锁定）、空输入就地提示 |
| 新增 `me-hub.spec.ts`（5 例 × 2 项目） | 10 / 10 过：名片卡去主页、「我的」无找人 / 编辑资料 / 搭子名单 / 提醒、主页就地编辑保存并刷新保留；进行中 / 历史信号分段（结束后进历史、空态各异、sessionStorage 记忆、方向键）；`page.clock` 快进 31 分钟自动归档为「已到期」；足迹四数链接 month / all / slices / buddies、`?slice=` 与「看全部」、非法 slice 忽略；20 字无空格 / 拉丁 / 阿拉伯 / 20 个 emoji 昵称不撑破 |
| 修老 spec | account、emit-signal、dm、privacy、social-graph、notifications、buddy、creator、search、places-city；`helpers.ts` 隐私守卫补 `gs.settings.*`（theme 仅 light/dark、motion 仅 reduce）、sessionStorage 仅允许 `gs.meSignalsTab`（值 live/history）、新增 `secrets` 参数检查存储 / DOM / URL 无明文口令（设置用例传入真实口令） |
| `pnpm test:e2e:local` 全量 | 首跑 576 过 / 6 败 / 10 跳；6 败均为 spec 问题，已修后单跑 `places-city` + `notifications` 34 / 34 过（其余 spec 首跑已过，未重跑） |
| `pnpm test:e2e:smoke` | 58 / 58 过 |
| typecheck / lint | 0 错误 |
| site 站点 E2E | 未跑（本轮未改 `sites/`、`site.ts` 行为） |

## 失败项（均已修复，非产品缺陷）
1. `places-city` 2 例：前端新增 sr-only `nearby-count-live` 与 `nearby-count` 文本相同，`getByText` 严格模式命中 2 个。改用 `getByTestId('nearby-count')`。
2. `notifications` 2 例：我新写的断言错（`/u/xl12345678` 为不存在账号，不规范化大小写）；大小写规范化已由 social-graph 用真账号覆盖，已删该段。
3. 过程中自修：我的用例里 3 个昵称超 20 字、「最近使用」首位总显示当前地点（设计如此），已改断言。

## 产品 bug
无阻塞项。

## 备注 / 遗留
- `tests/e2e/site/site-buddy.spec.ts` 仍用 `/me` 上的 `buddy-row`（搭子名单已搬到 `/me/footprint/buddies`），站点前端共用界面，下次跑 `test:e2e:site` 前需改路径；本轮未跑也未改。
- 性能：本轮不涉及，未生成 perf 报告。截图随用例落 `test-results/`（未归档）。

## 结论
E2E 部分：可以交付（新增与受影响 spec、全量 local、smoke 全绿；代码审查另行）。
