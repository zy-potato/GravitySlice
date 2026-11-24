# HANDOFF.md — 会话交接（每次会话结束前由负责人更新，新会话先读这里）

> 当前接棒：**待新开会话启动 `V1.1-1`（个人主页与关注 / 粉丝 / 互关）**（路线 1 第二站）。
> 新会话只需读：`CLAUDE.md` + `docs/COLLABORATION.md` + 本文件 + `docs/STATUS.md` 中 `V1.1-1` 那一行 + `docs/DATA.md §32`（了解正式账号与引力号契约）。其他文档按需查章节，不要整份通读。

## 当前位置（2026-11-24，Antigravity 完成 `V1.0-2` 结项）

- **比赛版（M0–M4-1）**：已封版提交并归档至 `docs/archive/`（代码基线 `2a60628`）。
- **`V1.0-2`（账号体系与不可改专属引力号）**：**已完成并双审通过、四道全绿**！
  - **契约与决策**：`docs/DATA.md §32`（13 个账号接口、7 类靓号预留池、SHA-256 哈希与脱敏凭证、`VisitorPublic` 可选 `sliceId`/`avatarUrl` 兼容、`gs.accounts` 本机持久化、头像去 EXIF 存储、游客原地升级与跨账号归并、7 天注销冷静期）；`docs/DECISIONS.md` 追加 V1.0-2 决策记录。
  - **数据层与核心工具**：`src/lib/{hash,sliceId,auth}.ts`（零 DOM/Node 依赖，纯 TS SHA-256、`/^(XL|GS)\d{8}$/` 生成与 7 类预留靓号池、手机号/邮箱规整脱敏哈希）；`src/data/{store,api,index,site}.ts` 与 `src/demo/partner.ts`（13 个接口全实现、编译期防坐标与防明文凭证守卫、游客原地升级与登录无损合并归并、昵称 30 天 2 次限频、引力号不可改铁律、管理员预留靓号入口、7 天注销冷静期与到期惰性彻底清理、`site.ts` 纯改代号兼容降级）。
  - **前端完整界面**：首屏顶栏「账号登录」入口、「我的」页升级名片卡（可复制引力号、一句话简介、注销冷静期横幅、游客升级引导）、`ProfileEditSheet`（1:1 裁剪去 EXIF 存入 IndexedDB `idb:avatar-*` + 孤儿保护、30 天昵称配额）、`AuthDrawer`（注册/登录/升级/绑定/两步换绑/解绑 + 60s `tnum` 倒计时 + 本机演示验证码内联填入）、`AccountSecuritySection`、`AdminSliceIdSheet`、`DeleteAccountSheet`、全站 `VisitorAvatar` 自定义头像透传与桌面左栏 1024/1280 引力号自适应展示。
  - **测试与双独立审查**：
    - `pnpm typecheck`：0 错；`pnpm lint`：0 错 0 警告；
    - `pnpm test`：**55 文件 1990 passed / 28 skipped**（新增 `slice-id-auth.test.ts`、`account.contract.test.ts`）；
    - `pnpm test:e2e`：**614 passed / 10 skipped / 0 failed**（含移动 WebKit + 桌面 Chromium 新增 `account.spec.ts` 全 4 条链路及全站回归）；
    - 报告与双审结论：`reports/test-v1.0-2.md`、`reviews/code-v1.0-2.md`（**可合并**）、`reviews/design-v1.0-2.md`（**可合并**）。

## 下一步（直接启动 `V1.1-1`）

1. 在新对话中按路线 1 启动 **`V1.1-1`（个人主页与关注 / 粉丝 / 互关）**：
   - Antigravity 开工首轮按 `AGENTS.md` + `docs/COLLABORATION.md §5` 并行注册五角色团队；Claude Code 按 `.claude/skills/run-milestone` 推进。
   - 范围：在 `docs/DATA.md §33` 定契约并落地 `local` 内存实现与完整前端界面：
     - 个人主页 `/u/:sliceId`（头像、昵称、可复制引力号、简介、**关注量 / 粉丝量 / 互关量**与公开帖子流，兼容无 `sliceId` 演示/游客提示或跳转）；
     - 关注 / 回关 / 取消关注及关注/粉丝/互关三 Tab 列表页；
     - 广场顶部新增「发现 / 同城 / 关注」流；
     - 明确区分「互关（线上）」与「搭子（线下认证）」双层轻量标识；
     - 拉黑自动双向清除关注 / 粉丝 / 互关 / 搭子，并禁止被拉黑者互看主页与关注；
     - 补齐契约单测 + Playwright E2E + `code-reviewer` & `design-reviewer` 双审可合并 + 四道全绿。
2. `V1.1-1` 完成后，依次推进 `V1.1-2`（消息中心互动通知与楼层直达回复）→ `V1.0-1`（Mac 起 Docker 搭建 PostgreSQL 16 + PostGIS + Redis 独立后端，一次性落地全套表与接口，注意 `reviews/code-v1.0-2.md` P2-3：独立后端必须对 `adminReservedSliceId` 做服务端管理员鉴权）。

## 未完成与提醒

- 本地若干提交尚未 `git push`（严守项目红线：未经用户明确同意不 `git push`）。
- **两项待用户后续拍板的架构/托管备选**已登记在 `docs/ARCHITECTURE.md §6` 与 `docs/STATUS.md` 底部（进入 `V1.0-1` / `V1.1-3` 前再定，不影响当前 `V1.1-1` / `V1.1-2` 推进）：① 实时网关/视频 Worker 是否按需拆分 C++20/Go 微服务；② 是否用宿舍 24h Ubuntu 22.04 笔记本 + Docker + Cloudflare Tunnel/`frp` 承接开发与种子内测。
- 后续里程碑备忘：`V1.0-1` 独立后端上线时，公开认证接口禁止普通用户自传 `adminReservedSliceId`（仅服务端管理员脚本/管理鉴权开放）；`V2.0-1` 多端抽离 `packages/core` 时注意 `globalThis.crypto.getRandomValues` 在老旧 RN/小程序环境需提供 polyfill 或注入 `randomInt`。

## 工程与测试长青约定（避免踩坑）

- **`sites/functions/index.ts` 的 `dev` 开关**：始终保持 `dev: false`，切勿把调试开关提交进仓库。
- **Playwright 独占与负载检查**：同一时间只能跑一个 Playwright 进程；E2E 占用 5199（local）、5198（site 前端）、5197（假后端）。跑全量 E2E 前先确认 `pgrep -f "playwright test"` 为空且 `uptime` 负载 `< 25`（机器休眠或高负载下的超时不作数）。
- **测试与审查配合**：前端改界面期间不让 `qa-engineer` 跑 E2E；前端交付时列出新增/变更的 `data-testid`；自测截图放 scratchpad，不进 `reports/`；性能报告只按当天日期新建（`GS_REPORT_DATE=<今天>`），不覆盖旧报告。
- **WebKit 与平台细节**：WebKit 的 IndexedDB 存 `Blob` 会失败，本机二进制一律存 `ArrayBuffer + mimeType`；Safari `canvas.toBlob('image/jpeg')` 会带 `APP1/APP13`，上传前走 `stripJpegMetadata`；源码与测试中的不可见字符一律用 `\uXXXX` 转义。
- **平台无关红线**：`src/data/`、`src/lib/`、`src/demo/` 严禁引用 React / DOM / `window`，确保 `platform-guard` 单测常绿。
- **命令提醒**：`npx` 会被 `devEngines` 拦截，统一用 `pnpm dlx` / `pnpm exec`；每次任务/里程碑收尾必须按 `CLAUDE.md` 负责人职责第 5 条汇报（含完成了什么、验收结果、下一步、Antigravity 与 Claude Code 新对话续跑提示词）。
