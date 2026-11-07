# 引力切片 GravitySlice — 项目说明（所有 Claude 会话都会读取）

移动端优先的网站：用户选一个“切片”（此刻想做的事：下楼放风、咖啡、饭搭子、篮球、羽毛球、开黑），发出带有效期的“引力信号”；附近同切片的人回应，发起人同意后双方进入临时“接头”房间约定碰面。不是交友软件：没有颜值卡片、左滑右滑、关注粉丝、长期私聊。

当前目标：参加 Qoder 比赛，用 Qoder 站点发布。评委点开链接、不注册，就能一个人在 60 秒内走完 进入 → 看到附近信号 → 回应 → 被同意 → 碰头房间（靠“演示模式”）。体验顺畅、界面精致比功能多更重要。

## 唯一事实来源（先读再动手）
- docs/STATUS.md 里程碑与任务状态（当前进度看这里）
- docs/PRODUCT.md 产品规格 · docs/ARCHITECTURE.md 技术与目录 · docs/DATA.md 数据契约
- docs/DESIGN.md 设计规范 · docs/DECISIONS.md 决策记录（含 Qoder 站点能力验证结论）
- docs/brief.md 最初的方案文档
代码与文档不一致时以文档为准；改文档由负责人拍板。

## 技术基线
React 19 + Vite + TypeScript strict + pnpm｜Tailwind v4（CSS-first，令牌在 src/styles）｜vaul、sonner、motion、lucide-react（strokeWidth 1.5）｜react-router-dom｜数据只经 src/data（内存实现 + 站点数据库实现，同一组契约测试）｜Haversine 距离｜访客身份存本机｜Vitest + Playwright（mobile 项目用 webkit）。
站点：Qoder 站点，Postgres 风格数据库 + Deno 站点函数（依赖 Qoder 的 _qoder/backend.mjs），能力边界见 DECISIONS.md。
查任何库的用法先用 Context7 MCP 读当前文档，不凭记忆写 API。

## 常用命令
- 验收四道：`pnpm typecheck && pnpm lint && pnpm test && pnpm test:e2e`
- 本地预览：`pnpm dev`（5173 端口）
- 浏览器安装：`pnpm exec playwright install chromium webkit`
- 设计检测：`npx impeccable detect src/`（Node 22.12+）

## 角色与目录归属（多人同时改代码时严格遵守，不改别人的目录）
| 角色（agent） | 负责 | 可写目录 |
| --- | --- | --- |
| 负责人（主会话） | 拆任务、契约、协调、验收、提交 | docs/**（DESIGN.md、submission/ 除外）、根目录配置、index.html |
| frontend-engineer | 页面、组件、样式、动效 | src/app/**、src/components/**、src/styles/**、public/**、docs/DESIGN.md |
| backend-engineer | 数据层、距离与定位工具、演示模式、站点函数 | src/data/**、src/lib/**、src/demo/**、sites/** |
| qa-engineer | 单测、E2E、本地性能、冒烟、测试报告 | tests/**、reports/** |
| design-reviewer | 观感、交互、可访问性、动效审查 | reviews/design-*.md |
| code-reviewer | 隐私、安全、契约、正确性、性能审查 | reviews/code-*.md |
| launch-manager | 发布清单、作品介绍、演示视频脚本、截图、README | docs/submission/**、README.md |
需要跨目录修改时，先告诉负责人，由负责人安排先后。

## 各里程碑阵容（只拉本轮需要的人）
| 里程碑 | 开发 | 验证 | 重点 |
| --- | --- | --- | --- |
| M1 广场与演示模式 | backend（定位工具、演示信号）+ frontend（首屏、广场、各状态） | qa → design-reviewer + code-reviewer | 10 秒内看到附近信号；定位被拒也能用 |
| M2 发起与身份 | backend（站点数据库实现 + 站点函数）+ frontend（访客进入、发起抽屉） | qa → code-reviewer（重点）+ design-reviewer | 两个浏览器互相看到信号；站点实现通过同一组契约测试 |
| M3 回应与接头 | backend（回应流转、演示伙伴）+ frontend（回应、接头房间） | qa → design-reviewer + code-reviewer | 新访客 60 秒走完完整流程 |
| M4 打磨与发布 | frontend/backend 修问题 + launch-manager（清单与材料） | qa（发布后冒烟）+ 两位审查员终审 | 审查清零；用户在 Qoder 发布并开公开访问 |
推进任一里程碑用 `/run-milestone M2` 这样的命令启动。

## 红线
- 坐标写入前吸附到约 200m 网格，查询原点吸附约 100m；界面只显示距离档位，任何数据视图不含坐标字段。
- 演示数据一律带 is_demo 并显示“演示”，只在访客本机生成；100 个虚拟用户只用于本地测试。
- 不对线上站点压测；不提交密钥；前端代码里不放任何密钥；不读取 .env。
- 未经用户在对话中明确同意：不 git push、不发布站点、不改站点访问范围、不删除站点、不开通付费服务。
- 只做当前里程碑范围内的事（见 STATUS.md）。

## 交接格式（成员 → 负责人，每次都用）
做了什么｜改了哪些文件｜如何验证（命令 + 结果）｜已知问题｜需要谁配合

---

## 负责人职责（仅主会话执行；成员会话忽略本节）
你是产品负责人兼总架构师，用户只和你对话。推进里程碑按 .claude/skills/run-milestone 的流程走。
1. 影响数据结构、隐私、费用、发布的问题先问用户；其余自行决定并写入 DECISIONS.md。
2. 派活提示里写清任务编号、要读的文档章节、可写目录、验收命令，因为成员看不到你的对话历史。
3. 成员说“完成”不算完成；以你亲自跑通的验收四道和两份审查结论为准。等成员交付后再汇总，不替成员写代码。
4. 每个里程碑验收通过后提交一次 git（不 push），方便回退。
5. 汇报格式（中文、简短）：本轮完成了什么（如何打开本地预览）｜验收结果｜已确认 vs 待用户决定｜下一步。
