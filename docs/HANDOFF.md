# HANDOFF.md — 会话交接（每次会话结束前由负责人更新，新会话先读这里）

> 当前接棒：**待新开会话启动 `V1.1-4`（隐私与安全中心）**。
> 新会话只需读：`CLAUDE.md` + `docs/COLLABORATION.md` + 本文件 + `docs/STATUS.md` 中 `V1.1-4` 那一行与「遗留小项」+ `docs/ROADMAP.md` 隐私与安全对应章节 + `docs/DATA.md §32–§35`（按需查接口）。其他文档按需查章节，不要整份通读。

## 当前位置（2026-11-25，Antigravity 完成 `V1.1-3` 收尾交付）

- **已完成**：比赛版（`2a60628`）→ `V1.0-2` 账号与引力号（`f3a22f6`）→ `V1.1-1` 个人主页与关注 / 粉丝 / 互关（`9bdcbad`）→ `V1.1-2` 互动通知与楼层直达回复（`0615c0b`）→ **`V1.1-3` 文字私信与消息请求梯度**：
  - 契约与核心数据层（`docs/DATA.md §35`、`src/lib/dmFilter.ts`、`src/data/{store,api,index,site}.ts`、`src/demo/partner.ts`）：正式账号准入、陌生人/单向关注限发 1 条 ≤200 字纯文字请求（敏感词 + 链接/联系方式拦截 + 每日 20 陌生人限流）、收件人回复永久升级（≤500 字、每分钟 20 条、取关不回退）、互关与搭子直聊、请求策略三档预留接口（`everyone` / `following` / `none`）、忽略（对发件人静默不解锁）、单向删除（发件人删请求不重置 1 条锁）、`report('dm_message')`、拉黑双向清空、注销与游客合并清理、`gs.dm` 导出与校验恢复、`site.ts` 降级空实现。
  - 前端界面与持久化（`src/app/messages/*`、`src/app/shell/*`、`src/app/profile/UserProfilePage.tsx`、`src/app/storage.ts`、`src/app/plaza/localPosts.ts`、`src/components/{AppToaster,SafetySheet}.tsx`）：`/messages` 扩为三分段（`私信 | 互动通知 | 接头房间`）、「私信」收件箱与「消息请求」分组、`/dm/:conversationId` 与 `/dm/peer/:targetId` 对话页（手机端隐藏底栏贴底输入、5s 轮询、请求横幅四键、1 条锁定提示）、`/u/:sliceId` 私信入口、`dmUnread.requests` 不计入主导航红点。
  - 顺手清理 `V1.1-2` 遗留：`reviews/code-v1.1-2.md` M-1/L-5/L-6/L-7、`reviews/design-v1.1-2.md` M-1/M-2/M-3/L-1~L-6 并完成 L-7（768px 平板图标栏徽标）实测；`social-graph.spec.ts:194`（60s）、`site-plaza.spec.ts:269`（90s）、`site-meet.spec.ts:13`（90s）、`site-buddy.spec.ts:102` 竞态加固与消除。
- **V1.1-3 验收与审查结论**：
  - `pnpm typecheck` 0 错、`pnpm lint` 0 错、`pnpm test` 60 文件 2087 过 / 28 跳（含 `dmFilter.test.ts` 11/11、`dm.contract.test.ts` 22/22、`notifications.contract.test.ts` 44/44、`platform-guard` 5/5）。
  - T4 定向 E2E（`reports/test-v1.1-3.md`）：`dm.spec.ts` + `/messages` 相关 local spec 93 过 / 1 跳，改动 site 用例 6/6 通过。
  - 负责人收尾完整全量 `pnpm test:e2e`（642 条，运行后期负载均衡至 20.99、总计 26.8m）623 过 / 10 跳 / 9 项因极高负载触及默认 30s 超时或 Sonner >4s 自动消失（`dm.spec.ts` 与全部消息相关 spec 全过）；负载回落后复跑受影响 5 个 spec 文件（`account`、`visitor-identity`、`site-buddy`、`site-meet`、`site-plaza`）58/58 全部通过（1.2m），确认 0 真实功能回归。
  - `code-reviewer`（`reviews/code-v1.1-3.md`）与 `design-reviewer`（`reviews/design-v1.1-3.md`）均**通过**（无阻塞高问题）；检出的 3 中 9 低已记入 `docs/STATUS.md`「遗留小项」。

## 下一步（直接启动 `V1.1-4`）

1. **`V1.1-4` 隐私与安全中心**（本机 `local` 模式；先按 `CLAUDE.md` 评估风险档位，本轮涉及黑名单解除与隐私权限控制建议至少 `code-reviewer`，改了交互页按需配 `design-reviewer`）：
   - **目标范围**（「我的 → 隐私与安全」）：
     - 黑名单列表查看与解除拉黑（解除后内容可见性恢复，已清零的关注/搭子/私信关系**不自动恢复**；需同步复核 `reviews/code-v1.1-2.md` L-2：清理导入通知中的已拉黑 actor，防止解除拉黑后旧通知重现）；
     - 「谁能给我发消息请求」三档开关（`everyone` / `following` / `none`，后端接口 `getDmRequestPolicy` / `setDmRequestPolicy` 与 `gs.dm` 持久化已在 `V1.1-3` 就位，本轮补界面与 E2E 闭环）；
     - 隐藏我的关注与粉丝列表开关；
     - 不允许通过昵称搜到我（存配置字段与契约，下轮 `V1.1-5` 搜索消费）。
   - **顺手核查 `docs/STATUS.md`「遗留小项」**中标为 `V1.1-4` 的项：`reviews/code-v1.1-2.md` L-2、`reviews/code-v1.1-3.md` M-1/M-2（`dmFilter` `"wx号 a b c 1 2 3"` 与 4 位+数量词误杀）、L-1~L-3、`reviews/design-v1.1-3.md` M-1（`DmRoomPage` 头部 `h1 flex-1` 徽章靠右与双 `h1`）及 L-1~L-5。
2. 之后按 `docs/STATUS.md` 顺序：`V1.1-5` 搜索 → `V1.1-6` 草稿箱、限时编辑与创作者足迹 → `V1.1-7` 首包瘦身与长列表（大版本封版前跑完整全量 `pnpm test:e2e`）→ V1.2 本机 Docker 后端。

## 未完成与提醒

- 本地提交均未 `git push`，**也没有任何远程备份**；是否建私有远程仓库与推送由用户决定（禁止擅自 `git push`）。
- 本轮已同步应用工作区中的 E2E 三档分级配置（`package.json` / `playwright.config.ts` / `CLAUDE.md` / `AGENTS.md` / `docs/COLLABORATION.md`：`test:e2e:local` / `test:e2e:smoke` / `test:e2e:site` / `test:e2e`），下轮小里程碑常态收尾按三档执行即可，**完整全量仅在 `V1.1-7`、`V1.2`、`V1.3` 大版本封版或改动 `sites/` 时运行**。
- 2026-11-25 已拍板架构决策：`V1.2-5` 实时网关与 `V1.2-6` 视频 Worker 采用 **C++20** 独立微服务（禁服务器上编译、视频单并发）；`V1.3-1` 内测采用 **香港 2C2G 云服务器月付过渡**（保障域名可信 HTTPS 直连 + 云对象存储，待备案就绪零改写迁回阿里云大陆；详见 `docs/ARCHITECTURE.md §5 & §6`）。目前无待决阻塞项（付费采购域名/服务器前仍按红线再逐项确认）。

## 工程与测试长青约定（避免踩坑）

- **`sites/functions/index.ts` 的 `dev` 开关**：始终保持 `dev: false`，切勿把调试开关提交进仓库。
- **Playwright 独占与三档分层**：同一时间只能跑一个 Playwright 进程；跑 E2E 前先确认 `pgrep -f "playwright test"` 为空且 `uptime` 负载 `< 25`。常态小里程碑用 `pnpm test:e2e:local <spec>` + `pnpm test:e2e:smoke`；改底座跑 `pnpm test:e2e:local`；阶段封版/改站点跑完整 `pnpm test:e2e`。
- **测试与审查配合**：前端改界面期间不让 `qa-engineer` 跑 E2E；前端交付时列出新增/变更的 `data-testid`；审查临时截图放 `/tmp`，不留在仓库内。
- **WebKit 与平台细节**：WebKit 的 IndexedDB 存 `Blob` 会失败，本机二进制一律存 `ArrayBuffer + mimeType`；Safari `canvas.toBlob('image/jpeg')` 会带 `APP1/APP13`，上传前走 `stripJpegMetadata`；源码与测试中的不可见字符一律用 `\uXXXX` 转义。
- **平台无关红线**：`src/data/`、`src/lib/`、`src/demo/` 严禁引用 React / DOM / `window`，确保 `platform-guard` 单测常绿。
- **命令提醒**：`npx` 会被 `devEngines` 拦截，统一用 `pnpm dlx` / `pnpm exec`；每次收尾汇报严格按 `CLAUDE.md` 负责人职责第 5 条给出五项内容与双工具可复制续跑提示词。
