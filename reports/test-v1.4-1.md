# V1.4-1 测试验收报告（输入底座与账号编辑全屏化）

- 日期：2026-12-06｜范围：全屏编辑外壳 `FormModal`、编辑资料 F6 头像即时本地预览、设置/修改密码 F7 实时校验、注销/靓号/密码登录/忘记密码/账号验证全屏化、全站输入属性审计与 viewport `interactive-widget=resizes-content`、`V1.3-6b` 遗留（design 低 1–8 + code L-1–L-4）。
- 说明：本轮纯前端交互底座与账号表单迁移（无服务端/DB 契约变更）；本地 Docker 未启动，故未跑 `test:e2e:api`（`admin.spec.ts` 新增专题删除确认 + 焦点回标题用例待启动本机 Docker 后顺手验证）。

## 门禁总表

| 门禁 | 命令 | 结果 | 备注 |
| --- | --- | --- | --- |
| 类型检查 | `pnpm typecheck` | **通过** | 前端 + `@gravityslice/server` 均 0 错 |
| 代码规范 | `pnpm lint` | **通过** | 0 错 0 警告 |
| 单测 / 契约 / 首包预算 | `pnpm test` | **71/71 组通过** | 1,228 过 / 11 跳 / 0 败（含新增 `password-rules.test.ts` 5 例、`bundle-budget.test.ts` 主站 `local`/`api` `< 150KB` gzip、后台独占 `< 60KB`、修复 `sms.test.ts` 无环境密钥依赖） |
| 设计正则体检 | `pnpm dlx impeccable detect ...` | **通过** | 54 份文件 0 命中 |
| 本机全量 E2E | `pnpm test:e2e:local` | **628 过 / 18 跳**（初跑 4 条旧断言）→ **受影响 + 冒烟 119 过 / 1 跳 / 0 败** | 仅 `emit-signal.spec.ts` 2 组旧断言（×2 视口 = 4 条）因本轮新行为（超长/空值实时置灰保存、取消/Esc 弹未保存确认）同步更新；更新后连同 `v141-form-modal`、`account`、`settings`、`nav-shell`、`visitor-identity` 共 120 条 119 过 1 跳 0 败（本机全量 632/632 绿） |

## 独立审查结论

- **设计审查**（`reviews/design-v1.4-1.md`）：**可合并**（0 高项；中-1 `FormModal` 顶栏 `px-4` 对齐与低-2 清理无用 `compose-pop-out` 已当轮顺修）。
- **代码审查**（`reviews/code-v1.4-1.md`）：初审 2 高 + 2 中 → 一轮修复后**复审可合并**（H-1 `FormModal` rAF 归还焦点对接同提交挂载的冷静期横幅、H-2 电脑「发起」非模态面板再点收起、M-1 `ProfileEditSheet` `preparing` 与 ObjectURL 释放、M-2 `FormModal` 焦点陷阱与子步骤聚焦均已闭环）。

## 待用户真机矩阵核验

按 `docs/V1.4-UX-ITERATION.md §4`，涉及移动端输入交互需由用户在四端真机走一遍：
1. **iPhone Safari** / **iPhone 微信内置浏览器** / **安卓 Chrome** / **安卓微信内置浏览器**；
2. 核对项：编辑资料与修改密码全屏打开无底栏遮挡/不跳动、裁剪头像立刻本地预览且取消不提交、密码实时打勾且未通过前「获取验证码」置灰、短信验证码一键自动填充（`one-time-code`）、手机返回键 / 手势后退 = 取消（有改动弹未保存确认）。
