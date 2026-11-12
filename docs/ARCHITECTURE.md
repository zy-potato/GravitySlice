# ARCHITECTURE.md — 技术架构（比赛版）

> 由负责人维护。比赛版以 Qoder 站点发布为准；M0 站点验证结论见 docs/DECISIONS.md。
> 更新日期：2026-11-06

## 1. 比赛版技术栈

| 层 | 选型 | 说明 |
| --- | --- | --- |
| 前端框架 | React 19 + Vite + TypeScript strict + pnpm | tsconfig 开 strict / noUncheckedIndexedAccess / verbatimModuleSyntax |
| 样式 | Tailwind CSS v4（@tailwindcss/vite，CSS-first @theme 令牌） | 设计令牌落地在 src/styles，规范见 docs/DESIGN.md |
| 组件 | shadcn/ui 思路自建 + vaul（底部抽屉）+ sonner（轻提示）+ motion（动效）+ lucide-react（图标，strokeWidth 1.5） | 不保留 shadcn 默认外观 |
| 路由 | react-router-dom（BrowserRouter） | 页面结构见 PRODUCT.md |
| 数据 | Qoder 站点自带数据库/存储（M0 验证中）；所有读写集中在 `src/data/` 一层 | 赛后换后端只改这一层；接口契约见 docs/DATA.md |
| 距离 | Haversine（src/lib）；包围盒粗筛 + 精算分档 | 不依赖 PostGIS |
| 身份 | 访客一键进入，代号/头像种子存 localStorage | 无验证码登录，前端不放任何密钥 |
| 实时 | 10–15 秒轮询 | P1 再考虑 SSE |
| 定位 | navigator.geolocation → 手动选地标/默认城市（31.2304,121.4737） | 前端不放高德 Key；M3-6 起 site 模式经站点函数代查高德「Web 服务」搜索接口，Key 放站点密钥 |
| 测试 | Vitest（契约/单测）+ Playwright（E2E，375×812 与 1280×800） | 性能测试只在本地，不对线上站点压测 |
| 质量门禁 | pnpm typecheck && pnpm lint && pnpm test；npx impeccable detect | Node 22.12+ |

## 2. 目录约定与归属（无任务锁，按目录隔离）

```
docs/**            负责人（DESIGN.md 归前端，DATA.md 实现说明归后端）
src/app/**         前端：页面与路由
src/components/**  前端：通用组件
src/styles/**      前端：Tailwind 入口与设计令牌
public/**          前端：静态资源
src/data/**        后端：数据访问层（内存实现 + 站点实现）
src/lib/**         后端：Haversine、网格吸附、敏感词、通用工具
src/demo/**        后端：演示模式生成器（M1）
tests/**           测试：fixtures、契约测试、E2E
reports/**         测试：测试报告
reviews/**         审查员：审查结论（其他人只读）
根目录配置          负责人：package.json、tsconfig、vite.config、playwright.config、eslint.config、.env.example
```

界面代码不直接访问数据库，只调用 `src/data` 的函数。跨目录修改由负责人排序。

## 3. 数据层设计

- `src/data` 对外接口以 docs/DATA.md 为准：getNearbySignals / emitSignal / collapseSignal / respond / accept / decline / listMeetMessages / sendMeetMessage / report / block 等。
- 两套实现：内存版（前端开发、测试、演示数据）与站点数据库版（联调后切换）；**两者必须通过同一组契约测试**。
- 过期判断以数据层时间为准，前端倒计时只用于展示；每次读取都过滤已过期信号。
- 多信号上限（2026-11-09 取代一人一信号）：同一访客同时进行中至多 3 条、每切片 1 条；发新信号不结束旧信号；计数与写入在同一事务/原子操作完成（DATA §11.3）。
- 回应幂等：同一 (signal_id, responder_id) 只能一条。

## 4. 位置隐私（红线）

1. 坐标在浏览器里先吸附到约 200m 网格再写入，库里不存精确坐标。
2. 界面只显示距离档位与发起人自填的模糊地标，任何接口不返回他人精确坐标。
3. 查询原点也吸附到约 100m 网格；限制同一访客短时间反复换原点查询（防三角定位）。
4. 信号过期后坐标进一步粗化（正式版粗化到约 1km；比赛版按 DATA.md 执行）。

## 5. 站点发布注意事项

- 个人版 Lite 及以上才支持数据库与公开访问；Free 只有静态页，企业版不能公开。
- 新站点默认仅自己可见；开公开访问前必须征得用户同意，发布后用无痕窗口冒烟。
- 每次修改后要重新发布才生效；AI 生成内容标识无法去除，布局要给它留位置（不遮挡底部按钮）。
- 限免期有用量额度：不压测线上、演示数据只在本机生成、提交前录演示视频兜底。

## 6. 赛后正式版（预留，不在本轮范围）

Next.js（App Router）全栈单仓 + PostgreSQL 16/PostGIS + Redis + Drizzle + Better Auth（emailOTP/phoneNumber）+ 阿里云短信认证 + 高德定位（gcoord 统一 GCJ-02）+ Docker Compose 部署香港服务器 + Caddy HTTPS。附近查询用 `ST_DWithin` + GiST 索引；`UNIQUE (user_id, slice) WHERE status='active'` 保证每切片一条（总数 3 条在事务内计数）。迁移时只替换 `src/data` 站点实现为真实后端 API。
