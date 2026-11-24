# HANDOFF.md — 会话交接（每次会话结束前由负责人更新，新会话先读这里）

> 当前接棒：**待新开会话启动 `V1.0-2`（账号体系与不可改专属引力号）**。
> 新会话只需读：`CLAUDE.md` + `docs/COLLABORATION.md` + 本文件 + `docs/STATUS.md` 中当前小里程碑那一节。其他文档按需查章节，不要整份通读。

## 当前位置（2026-11-24）

- **比赛版已封版提交并归档**：最终代码基线 `2a60628`（四道全绿：单测 53 文件 1964 过 28 跳、全量 E2E 606 过 10 跳；线上 Qoder 公开访问与全部接口验证正常；历史里程碑与 Qoder 验证清单已归档至 `docs/archive/`）。
- **赛后正式版（V1.0–V2.0）规范、路线、看板与前置决策已全部对齐落盘**：
  - 核心入口与规格已全量刷新为正式版口径：`CLAUDE.md`、`AGENTS.md`、`docs/PRODUCT.md`、`docs/ARCHITECTURE.md`、`docs/COLLABORATION.md`、`docs/STATUS.md`、`docs/ROADMAP.md`、`docs/DECISIONS.md`。
  - **已拍板四项 V1.0 决策（2026-11-24，见 `docs/DECISIONS.md`）**：
    1. **部署与备案**：前期本机 Docker 开发、小范围种子内测可用香港节点（免备案、大陆直连）；正式推广前办齐企业主体与国内 ICP/公安备案并迁回国内节点。
    2. **首批登录渠道**：`V1.0-2` 先上「手机号 + 邮箱」，`user_auth_identities` 预留 `wechat_mp`/`wechat_app`/`apple`，后续主体认证后无缝接入。
    3. **专属引力号 `slice_id`（方案 B）**：随机选 `XL` 或 `GS` + 8 位随机数字（`/^(XL|GS)\d{8}$/`），全局唯一、永久不可改、隔离全零/全同/连号靓号预留池，支持管理员后台/脚本为自己注册或指定预留靓号。
    4. **执行顺序（路线 1）**：`V1.0-2` → `V1.1-1` → `V1.1-2` → `V1.0-1`（本机 Docker 独立后端）→ `V1.0-3` → `V1.1-3` → `V1.0-4` → `V1.2` → `V2.0`。

## 下一步（直接启动）

1. 在新对话中启动 **`V1.0-2`（账号体系与不可改专属引力号）**：
   - Antigravity 开工首轮按 `AGENTS.md` + `docs/COLLABORATION.md §5` 并行注册五角色团队；Claude Code 按 `.claude/skills/run-milestone` 推进。
   - 第一步先在 `docs/DATA.md` 补齐 `V1.0-2` 账号/引力号/游客无损升级/注销契约（如涉及数据结构或隐私取舍先向用户确认），再由前后端按目录分工落地 `local` 内存实现与完整前端界面、qa 补齐契约单测与 E2E、经 `code-reviewer` + `design-reviewer` 审查至「可合并」且四道全绿。
2. `V1.0-2` 完成后，依次推进 `V1.1-1`（个人主页与关注/粉丝/互关）→ `V1.1-2`（消息中心互动通知与楼层直达回复）→ `V1.0-1`（Mac 装 OrbStack/Docker Desktop 搭建 PostgreSQL 16 + PostGIS + Redis 独立后端）。

## 未完成与提醒

- 本地最近几笔提交尚未 `git push`（严守项目红线：未经用户明确同意不 `git push`）。
- 赛后 V1.0 首个编码里程碑 `V1.0-2` 尚未写代码，当前工作树干净，可直接新开对话起步。

## 工程与测试长青约定（避免踩坑）

- **`sites/functions/index.ts` 的 `dev` 开关**：始终保持 `dev: false`，切勿把调试开关提交进仓库。
- **Playwright 独占与负载检查**：同一时间只能跑一个 Playwright 进程；E2E 占用 5199（local）、5198（site 前端）、5197（假后端）。跑全量 E2E 前先确认 `pgrep -f "playwright test"` 为空且 `uptime` 负载 `< 25`（机器休眠或高负载下的超时不作数）。
- **测试与审查配合**：前端改界面期间不让 `qa-engineer` 跑 E2E；前端交付时列出新增/变更的 `data-testid`；自测截图放 scratchpad，不进 `reports/`；性能报告只按当天日期新建（`GS_REPORT_DATE=<今天>`），不覆盖旧报告。
- **WebKit 与平台细节**：WebKit 的 IndexedDB 存 `Blob` 会失败，本机二进制一律存 `ArrayBuffer + mimeType`；Safari `canvas.toBlob('image/jpeg')` 会带 `APP1/APP13`，上传前走 `stripJpegMetadata`；源码与测试中的不可见字符一律用 `\uXXXX` 转义。
- **平台无关红线**：`src/data/`、`src/lib/`、`src/demo/` 严禁引用 React / DOM / `window`，确保 `platform-guard` 单测常绿。
- **命令提醒**：`npx` 会被 `devEngines` 拦截，统一用 `pnpm dlx` / `pnpm exec`；每次任务/里程碑收尾必须按 `CLAUDE.md` 负责人职责第 5 条汇报（含完成了什么、验收结果、下一步、Antigravity 与 Claude Code 新对话续跑提示词）。
