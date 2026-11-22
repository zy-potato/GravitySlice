# STATUS.md — 里程碑与任务状态

> 由负责人维护。成员说「完成」不算完成：负责人亲自跑验收命令通过后才算。
> 更新日期：2026-11-22（**M4-1 全部完成**：M4-1a、M4-1b、M4-1c、M4-1d 均四道全绿、审查可合并并本地提交；待用户统一上 Qoder 联调与进入 M4-2）

## M4-1d 任务分解（广场模块 UI 精修：广场/发帖/播放器/评论/转信号）

> 范围：收口广场全链路设计/代码审查遗留——375 副标题不断行（3c R-1）、空状态不拆「心形」（3a L2）、纯文字帖删除确认不提图片（3a 复审）、拉黑确认首条去歧义（3a L4）、发帖频控说明等待时长（3a L5）、深色 `--paper` 层次与 `TextCover` 注释位（2a2 A-2）、开发态 `?simulate=error` 与 `?simulate=signal-fail` 注入点（M3.5-1 / 3c 遗留）；发帖换比例保留各比例裁剪与固定高度舞台防跳动（2a B4/C2）、多图发布逐张进度（2a D-2）、标题 375 宽放满 20 字与计数读屏（2a2 B-2/B-3）、视频抽屉微调（2b A2/A3/A4/R2）；播放器缓冲 `inert`、浅色细进度条可见度与圆钮焦点环（2c R1/S1/S3）；评论 Esc 回焦操作条（3b 复审低 1）、`useMinuteNow` 首帧新鲜与后台停表（3b F-1）、评论输入框 `maxLength=2000` 与删除确认去精确数（3b F-2/F-3）、附近页恢复超时补刷（3c L-8）；同步 `DATA.md` §27.3/27.6（3c L-10）与 `DESIGN.md §8`。
> **不做**：不动 `.claude/`、`sites/`；不替换演示图片素材二进制；不发布站点、不 push。

| # | 任务 | 负责 | 难度 | 目录 | 产出 | 验收 | 状态 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 发帖频控文案明确等待时长（3a L5）与 `DATA.md` §25/§27 同步（3c L-10） | backend-engineer | 简单 | src/data/**、docs/DATA.md | 契约与实现同步 | typecheck/lint 绿 | 完成 |
| 2 | 广场/发帖/播放器/评论/转信号 UI 精修与 `DESIGN.md §8` 同步 | frontend-engineer | 困难（界面观感与交互） | src/app/**、src/components/**、src/styles/**、docs/DESIGN.md | 精修实现 | typecheck/lint 绿 | 完成（返工 1 轮修齐 design 4 项：A-1/2、B-1/2） |
| 3 | 同步文案断言 + 补 M4-1d 回归单测与 E2E（含「同时发起信号失败补发」、Esc 回焦、纯文删帖、播放器 `inert`、`useMinuteNow`） | qa-engineer | 常规 | tests/**、reports/** | 回归用例与报告 | 四道全绿 | 完成（单测 52 文件 1951 过 28 跳；全量 E2E 606 过 10 跳） |
| 4 | 独立设计审查（375/1280 深浅色 + impeccable detect） | design-reviewer | 困难 | reviews/design-2026-11-22-m4-1d.md | 审查报告 | 可合并 | 完成（首轮需修改 → 返工后复审可合并） |

## M4-1c 任务分解（核心玩法 UI 精修：附近/发起/回应/房间/我的）

> 范围：收口核心玩法各轮设计审查遗留——分组圆角行内焦点环与 375 底部滚动留白（M3-5 新-1、低-5）、手机轻提示阴影（M2-1 R-1）、身份失效提示带新代号（M2-4 A-3）、fallback `<1024` 隐藏重复演示条与离线防刷屏（M2-4 A-2）、等待轻呼吸与人齐点击反馈（M3-3 低-1/3/4/5/6）、`Welcome` 401 提示聚焦（M2-4 B-2）、`BuddyPrompt` 失败恢复 `aria-live`（M3-5 旁注）、房间连发同句读屏重播（M3-2）、搜地点失败重复回车重播（M3-6）、电脑左栏按压与跨页焦点归还（M1.5-1 C-1/B-2/R-1）、`MePage` 重试按钮 `aria-busy`（M2-4 B-3）、骨架最小停留 300ms（M2-4 C-1）、发起抽屉打开期间实时过期判定（M2-2 R-1）、定位失败条窄屏排版（M1 N-3）。
> **不做**：广场模块 UI 精修（M4-1d）；不动 `.claude/`、`sites/`；不发布站点、不 push。

| # | 任务 | 负责 | 难度 | 目录 | 产出 | 验收 | 状态 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 核心玩法 UI / 无障碍 / 交互精修（见上范围）与 `DESIGN.md §8` 同步 | frontend-engineer | 困难（界面观感与无障碍） | src/app/**、src/components/**、src/styles/**、docs/DESIGN.md | 精修实现 | typecheck/lint 绿 | 完成（返工 1 轮修齐 design 10 项：A-1/2、B-1/2、A-3~6、B-3/4） |
| 2 | 同步快捷短语顺序断言 + 补 M4-1c 回归单测/E2E 与四道验收 | qa-engineer | 常规 | tests/**、reports/** | 回归用例与报告 | 四道全绿 | 完成（单测 51 文件 1946 过 28 跳；全量 E2E 599 过 9 跳） |
| 3 | 独立设计审查（375/1280 深浅色 + impeccable detect） | design-reviewer | 困难 | reviews/design-2026-11-22-m4-1c.md | 审查报告 | 可合并 | 完成（首轮需修改 → 返工后复审可合并） |

## M4-1b 任务分解（本机持久化、数据健壮性与站点性能）

> 范围：DATA §31（本机模式刷新保留自己发的信号、回应状态、拉黑与搭子，严守 §9.5 只存 200m 网格坐标/地标）；收口数据层与站点审查遗留（3a L-4/5/8、3b L-2/4/5、3c L-9、M3-3 低-3/4/6、M3-6 低-1 与地理编码复-低-1、M2-3 `claim()` 异常保留 origin 行、M3.5-1 N-1/N-2、M3.5-2b C-6/C-7、M3-5 房间接口并行查库降延迟）。
> **不做**：不动 `.claude/`、`sites/functions/index.ts`（保持 `dev: false`）；页面视觉/布局精修放 M4-1c/1d；不发布站点、不 push。

| # | 任务 | 负责 | 难度 | 目录 | 产出 | 验收 | 状态 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 本机持久化数据层接口（`exportLocalSession`/`restoreLocalSession`、恢复入口统一返回 `boolean` 收口 3a L-8 + 先截断收口 3b L-5）、内存层遗留（3a L-4/L-5、3b L-2/L-4、3c L-9、M3-3 低-3/4 + `resumeDemoPartner`）、站点优化（`roomSnapshot`/`sendMessage` 查库并行化、M2-3 `claim()` 异常保 origin 行、M3-6 境外坐标 `outOfChina` 与地理编码 `lenient` 收紧）与 DATA §31 登记 | backend-engineer | 困难（隐私、无事务、并发） | src/data/**、src/demo/**、sites/functions/**、docs/DATA.md | 契约与实现 | typecheck/lint 绿 | 完成（返工 1 轮修 code C-1、C-3） |
| 2 | 前端接入 `gs.localSession.<id>` 本机持久化与恢复（仅 local/fallback）、`localPosts.ts` 改用 boolean 放行（3a L-8）与 `removeLocalPost` 超时区分（M3.5-1 N-1）、`demoSync.ts` 到期自动补充（M3-3 低-6）、`video.ts`（2b C-6/C-7）与 `compress.ts`（M3.5-1 N-2 / 2a F3） | frontend-engineer | 常规 | src/app/** | 本机刷新保留与健壮性修复 | typecheck/lint 绿 | 完成（返工 1 轮修 code C-2、C-4） |
| 3 | 单测与 E2E 回归（本机持久化单测 + 刷新保留 E2E + `assertPrivacy` 校验网格坐标、3a/3b/3c/M3-6/M2-3/房间查库回归） | qa-engineer | 常规 | tests/**、reports/** | 回归覆盖与报告 | 四道全绿 | 完成（单测 50 文件 1942 过 28 跳；全量 E2E 599 过 9 跳） |
| 4 | 独立代码与安全审查 | code-reviewer | 困难 | reviews/code-2026-11-22-m4-1b.md | 审查报告 | 可合并 | 完成（首轮需修改 C-1~C-4 → 复审可合并） |

## M4-1a 任务分解（品牌、PWA 与构建收口）

> 范围：PWA 完整接入（manifest + 192/512/maskable 图标 + index.html 元信息）、`/design` 移出生产包（仅 DEV 懒加载）、数据层导出 `CITY_RADIUS_METERS` 与 `POST_ASPECT_RATIOS` 供前端转引、清理 `src/styles/index.css` 闲置动画令牌、同步 `docs/DESIGN.md §8`「同时发起信号」说明文案（3c R-2）、Playwright 产物目录按进程隔离（M2-3 遗留）；核对 M3.5-2a F8（5 张闲置演示图已在 2c 删除）。
> **不做**：不动 `sites/` 与数据库（与正在进行的 Qoder 4b+4c 验证零冲突）；本机刷新持久化与站点性能放 M4-1b；页面 UI 精修放 M4-1c/1d；不发布站点、不 push。

| # | 任务 | 负责 | 难度 | 目录 | 产出 | 验收 | 状态 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 规划 M4-1a/1b/1c/1d 拆分并建 Antigravity 五角色子智能体团队（不改 `.claude/`） | 负责人（Antigravity） | — | docs/** | STATUS、COLLABORATION | 用户确认 | 完成 |
| 2 | 数据层导出 `CITY_RADIUS_METERS` 与 `POST_ASPECT_RATIOS`（M1.5-2、M3.5-2a F7，含 `Object.freeze` 与 `DATA.md` 登记） | backend-engineer | 简单 | src/data/**、docs/DATA.md | 统一单一来源常量 | typecheck/lint 绿 | 完成 |
| 3 | PWA manifest + 图标接入、`/design` 仅 DEV 懒加载、`format.ts`/`crop.ts` 转引数据层常量、清理 `index.css` 闲置动画令牌、同步 `DESIGN.md §8`（3c R-2）、顺手修 `PostDetailPage.tsx` 移动端评论输入区 rAF 竞态 | frontend-engineer | 常规 | src/app/**、src/components/**、src/styles/**、public/**、index.html、docs/DESIGN.md | 可添加到主屏幕、生产包不含 DesignPage | typecheck/lint 绿 | 完成 |
| 4 | Playwright 产物按进程隔离、`build-artifact.test.ts` 补 PWA 产物与生产包不含 `DesignPage`/`/design` 断言、单测与四道验收 | qa-engineer | 常规 | tests/**、playwright.config.ts、reports/** | 报告与回归用例 | 四道全绿 | 完成（单测 49 文件 1925 过 28 跳；全量 E2E 597 过 9 跳） |
| 5 | 独立代码与安全审查 | code-reviewer | 常规 | reviews/code-2026-11-22-m4-1a.md | 审查报告 | 可合并 | 完成（首轮发现现场 `sites/functions/index.ts` 为 Qoder 临时 `dev: true` + 4 条低建议 → 采纳全部建议并隔离提交，复审可合并） |

## M3.5-4c 任务分解（站点评论、回复与转信号引用/计数）

> 范围：DATA.md §30。Antigravity 接棒完成（用户 2026-11-22 确认范围与迁移 005）。视频在 site 模式已于 4b 隐藏入口（演示视频照常播，local 模式保留）；本轮落地站点评论与两层回复、站点信号原帖引用与 `post_conversions` 计数、打开站点帖评论区，并收口 3b/3c 遗留项（3b S-2、3b L-1/L-3a、3b L-3、3c L-1、3c L-4、「回复时目标已被删」双访客 E2E）。
> **不做**：站点视频上传；M4-1 遗留打磨；不发布站点、不 push。

| # | 任务 | 负责 | 难度 | 目录 | 产出 | 验收 | 状态 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 契约 DATA §30、迁移 `005_comments_conversions.sql`、DECISIONS、本表 | Antigravity | — | docs/**、sites/migrations/** | 契约与 DDL | 符合 M0 DDL 子集 | 完成 |
| 2 | 站点路由与适配器：`limits.mjs`（comment 5/分+30/时）、`text.mjs` & `store.ts`（`sensitiveText` 3b L-1、`signalDraftFromPost` 控字符 3c L-1）、`routes.mjs`（评论 CRUD/分页/举报/自动隐藏/3b S-2/分批清举报、转信号 `sourcePostId` 与 `post_conversions`、无引用零查询 3c L-4）、`site.ts` & `dataMode.ts`（站点帖走站点、演示帖留本机） | Antigravity | 困难（可见性与计数一致、并发、隐私） | sites/**、src/data/**、src/app/dataMode.ts | 符合 §30.1–30.3 | typecheck/lint 绿 | 完成 |
| 3 | 前端放开站点帖评论区：`PostDetailPage.tsx` 去掉 `commentsClosed` 门控，`PostComments.tsx` 清理未用的 `PostCommentsClosed` | Antigravity | 常规 | src/app/plaza/** | 站点帖开放完整评论区 | typecheck/lint 绿 | 完成 |
| 4 | 契约与专项测试 + 双访客 E2E：`comments.contract` 与 `post-conversion.contract` 全量双实现、`site.consistency` 接入 005、新增 `site.comments-conversions.test.ts`、`site-plaza.spec.ts` 新增双访客评论/回复时目标被删/转信号 E2E | Antigravity | 常规 | tests/**、reports/test-2026-11-22.md | 报告与用例 | 四道全绿 | 完成（单测 49 文件 1920 过 28 跳；`site-plaza.spec.ts` 16 过；全量 E2E 597 过 9 跳） |
| 5 | 对抗式代码审查：隐私、可见性、计数一致、DDL、并发分批删举报与孤儿回滚 | Antigravity | 困难 | reviews/code-2026-11-22-m3.5-4c.md | 审查报告 | 可合并 | 完成（发现并当场修复 4 项问题，结论可合并） |
| 6 | 合并 Qoder 验证清单 `docs/QODER-VERIFY-M3.5-4bc.md`（合并 4b 探针 ⑧⑨/帖子图片 + 4c 评论/转信号） | Antigravity、用户 | — | docs/** | 合并验证清单 | 用户择机执行 | 清单完成（待用户在 Qoder 统一执行一次） |

## M3.5-4b 任务分解（站点帖子与图片）

> 范围：DATA.md §29。用户 2026-11-21 定：不开通 Qoder 存储、图片分块存数据库、视频只存本机且 site 模式隐藏视频入口、数据库存图探针并进本轮、site 模式图片压小、设每日 5 帖与全站 200MB 图片上限；2026-11-21 晚定：4b/4c 合并到 4c 结束后统一在 Qoder 验证一次。
> **不做**：评论、转信号站点引用与计数（M3.5-4c）；视频上站点；开通存储；不发布站点、不 push。

| # | 任务 | 负责 | 难度 | 目录 | 产出 | 验收 | 状态 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 文档：DATA §29、本表、DECISIONS | 负责人 | — | docs/** | 契约 | 自审 | 完成 |
| 2 | 迁移 004、站点路由（帖子、同感、收藏、举报帖子、图片上传与读取、EXIF/XMP、额度）、`PlaceHit.city`、`searchedPlace`、`ref` 白名单、`ensureLocalViewer`、`site.ts` 接站点与演示帖合并、探针 ⑧⑨ 与 B-2b；通知 qa 假库 `SITE_SCHEMA` 变化 | backend | 困难（无事务计数、隐私） | src/data/**、src/lib/**、src/demo/**、sites/** | 符合 §29.1–29.4；交付附计数的随机调度脚本与变异检查 | typecheck/lint 绿 | 完成（code 返工 C-1、A-1、C-2、C-8 全修） |
| 3 | site 模式发帖：隐藏视频入口、压小参数、逐张上传与进度/重试、地点搜索与住处提示、新错误文案、站点图片 `ref` 显示；`localPosts.ts` 改用 `ensureLocalViewer`、site 模式不存不恢复本机帖子 | frontend | 困难（界面） | src/app/**、src/components/**、src/styles/** | 符合 §29.5；列出 `data-testid` 与会让断言失效的行为变化 | typecheck/lint 绿 | 完成（design A-1~A-6、B-1、D-1 全修；补 `stripJpegMetadata` 修复 WebKit JPEG 上传） |
| 4 | 契约测试（两种实现：`searchedPlace`、白名单、额度）；站点路由单测（上传类型/宽高/EXIF/XMP/尾部块、413、pending 认领与清理、GET 404 口径与响应头、删帖连带删图、每日上限、全站上限）；E2E：本地假后端两个浏览器互相看到图文帖与同感、site 模式无视频入口、上传失败重试 | qa | 常规 | tests/**、reports/** | reports/test-2026-11-21.md 追加 | 四道全绿 | 完成（单测 48 文件 1886 过 26 跳；`site-plaza.spec.ts` 12 过；全量 E2E 593 过 9 跳） |
| 5 | code 审查：隐私（无坐标、EXIF、图片读取口径）、计数一致性、额度、合并分页、探针 dev=false 不暴露 | code-reviewer | 困难 | reviews/** | reviews/code-2026-11-21-m3.5-4b.md | 可合并 | 完成（首轮需修改 → Antigravity 交叉复审可合并） |
| 6 | design 审查：site 模式发帖与上传进度、地点搜索与提示 | design-reviewer | 困难 | reviews/** | reviews/design-2026-11-22-m3.5-4b.md | 可合并 | 完成（首轮需修改 → Antigravity 复审可合并） |
| 7 | Qoder 验证清单 docs/QODER-VERIFY-M3.5-4b.md（前半探针 ⑧⑨ 定分块常量，后半帖子功能） | 负责人、用户 | — | docs/** | 清单与结论 | 用户确认 | 清单完成（用户定合并至 M3.5-4c 后统一上 Qoder 验一次） |

## M3.5-4a 任务分解（站点存储验证）

> 范围：DATA.md §28。用户 2026-11-21 定的三条见 DECISIONS。
> **不做**：帖子表与正式上传路由、site 模式接入（M3.5-4b/4c）；数据库存图的探针（没有对象存储时第二轮再做）；界面改动；不发布站点、不 push。

| # | 任务 | 负责 | 难度 | 目录 | 产出 | 验收 | 状态 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 文档：DATA §28、本表、DECISIONS | 负责人 | — | docs/** | 契约 | 自审 | 完成 |
| 2 | `src/lib/videoMetadata.ts`（扫描与去位置，§28.2）；站点副本 `sites/functions/media.mjs`；探针 `sites/functions/probe.mjs` 与探针页、`routes.mjs` 在 dev 时分派、`index.ts` 传平台模块（§28.1） | backend | 困难（隐私：视频位置） | src/lib/**、sites/** | 符合 §28.1–28.2；交付附手写样本说明 | typecheck/lint 绿 | 完成（code 两轮返工：A-1 白名单兜底、D-1/D-2 资源上限、B-1/B-1a 平台导出、B-2/B-2a 去敏、B-7 读回类型、B-8、C-2 复制按钮；第二次复审可合并） |
| 3 | 单测：去位置（`udta`/`meta`/`uuid`、非音视频轨道样本清零、64 位与 size=0、WebM Tags/Attachments 与未知大小、越界与嵌套 → 抛错、字节数相等、不改入参、两份实现输出相同）；探针路由（dev=false 时与未知路由同响应、path 白名单、echo 上限、scan 不存东西）；E2E 或浏览器脚本：给演示 MP4 注入位置元数据后去位置，chromium 与 webkit 都能播放与拖动 | qa | 常规 | tests/**、reports/** | reports/test-2026-11-21.md | 四道全绿 | 完成（单测 1853 过 10 跳过；video-strip-playback、probe-copy 9 过 1 跳过；A-1、D-1、D-2、B-7 做了反向验证） |
| 4 | 审查：去位置是否有漏（容器覆盖、轨道样本、WebM）、探针在 dev=false 时不暴露、不读环境变量值、path 白名单、错误信息不带签名串 | code-reviewer | 困难 | reviews/** | reviews/code-2026-11-21-m3.5-4a.md | 可合并 | 完成（首轮需修改 → 复审需修改 → 第二次复审可合并；低项 B-2b 进 4b） |
| 5 | Qoder 验证清单 docs/QODER-VERIFY-M3.5-4a.md；用户操作后结论与上传方案写 DECISIONS | 负责人、用户 | — | docs/** | 清单与结论 | 用户确认 | 完成（用户 2026-11-21 执行：函数拿不到存储 SDK、请求体上限约 10–14MB、上传约 55KB/s；第四部分不适用未开公开；结论与后备方案见 DECISIONS） |

## M3.5-3c 任务分解（转成信号，local）

> 范围：DATA.md §27。用户 2026-11-20 定的四条见 DECISIONS。
> **不做**：站点表与路由、站点里的引用与计数（M3.5-4c）；大模型推荐（赛后）；信号刷新后保留（M4-1）；高德帖子地点（M3.5-4b）；M4-1 遗留项；不发布站点、不 push。

| # | 任务 | 负责 | 难度 | 目录 | 产出 | 验收 | 状态 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 文档：DATA §27、本表、DECISIONS | 负责人 | — | docs/** | 契约 | 自审 | 完成 |
| 2 | `EmitSignalInput.sourcePostId`、`SignalView.sourcePostId`（按查看者可见性计算）、`PostView.signalCount`、转换记录与删帖、`prune` 连带、`signalDraftFromPost`、`restoreLocalPostConversions`/`exportLocalPostConversions`、演示帖计数种子、2–3 条引用演示帖的演示信号、站点适配器去掉引用（§27.1–27.4） | backend | 困难（隐私：引用按查看者可见性给出） | src/data/**、src/lib/**、src/demo/** | 符合 §27.1–27.4；§27.6 登记要点 | typecheck/lint 绿 | 完成（code S-1、design A-4/D 已修） |
| 3 | 详情页「转成信号」主按钮与抽屉预填、发帖「同时发起信号」开关与摘要及失败补发、信号卡片「来自一篇帖子」、详情「已促成 N 个信号」、附近页顺带建演示帖、本机保留；DESIGN.md 补条目（§27.5） | frontend | 困难（界面观感与动效） | src/app/**、src/components/**、src/styles/**、docs/DESIGN.md | 符合 §27.5；`data-testid` 清单与失效断言清单 | typecheck/lint 绿 | 完成（design 返工 1 轮，新开 Opus：必改 A-1 与 A-2/3/5/6、B-1；code S-2、S-3 一起修） |
| 4 | 契约用例（引用按可见性读回、删帖与举报与拉黑后读成 null、不可见帖子照发不带引用、计数含已结束与去重、演示引用不计入、prune 保留、恢复坏记录与幂等、`signalDraftFromPost` 标题优先与截断不切表情、站点实现读回 null 与计数不变）；E2E：详情页转成信号 ≤3 步、没切片走第 ① 步、计数加 1、卡片「来自一篇帖子」回原帖、发帖同时发起成功与失败补发、演示引用信号、刷新后计数保留（375 与 1280） | qa | 常规 | tests/**、reports/** | reports/test-2026-11-20.md | 四道全绿 | 完成（单测 1605 过 10 跳过；plaza-convert 8 条 × 2 项目全过；负责人全量 E2E 578 过 8 跳过；「同时发起失败补发」无 E2E，缺 simulate 注入点，进 M4-1） |
| 5 | 审查：design（主按钮、抽屉预填、开关与摘要、卡片标记、计数，375 与 1280）；code（引用的可见性、计数口径、站点请求不含帖子 id、恢复入口校验、契约） | design-reviewer、code-reviewer | 困难 / 困难 | reviews/** | reviews/design-2026-11-20-m3.5-3c.md、reviews/code-2026-11-20-m3.5-3c.md | 可合并 | 完成（code 首轮、补审、复审均可合并；design 首轮需修改 → 复审可合并） |

## M3.5-3b 任务分解（评论与回复，local）

> 范围：DATA.md §26。用户 2026-11-17 定的七条见 DECISIONS。
> **不做**：转成信号（M3.5-3c）；站点（M3.5-4）；评论通知、评论同感、评论里发图；解除拉黑；M4-1 遗留项；不发布站点、不 push。

| # | 任务 | 负责 | 难度 | 目录 | 产出 | 验收 | 状态 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 文档：DATA §26、本表、DECISIONS | 负责人 | — | docs/** | 契约 | 自审 | 完成 |
| 2 | `commentCount`、`createComment`、`deleteComment`、`listComments`、`listReplies`、评论举报与 3 人隐藏、`canSeeComment`、`normalizeCommentText`、敏感词与频控、`prune` 与删帖连带、演示评论（含 ≥120 条的一帖）、`restoreLocalComments`/`exportLocalComments`、站点适配器转本机（§26.1、§26.2） | backend | 困难（隐私：可见性与计数各入口一致） | src/data/**、src/lib/**、src/demo/** | 符合 §26.1、§26.2；§26.4 登记要点 | typecheck/lint 绿 | 完成（S-1、L-6 已修） |
| 3 | 详情页评论区、输入与回复、展开回复、加载更多、删除、举报、拉黑、操作条评论按钮、本机保留；DESIGN.md 补条目（§26.3） | frontend | 困难（界面观感与动效） | src/app/**、src/components/**、src/styles/**、docs/DESIGN.md | 符合 §26.3；`data-testid` 清单与失效断言清单 | typecheck/lint 绿 | 完成（design 返工 1 轮：必改 1、建议 1–4、低 1–5 全改） |
| 4 | 契约用例（可见性各入口与计数一致、回复归组与 `replyTo`、连带删除、举报隐藏而作者仍可见、拉黑双向、游标翻页不重不漏、规整与敏感词、频控、恢复坏记录、`prune` 后保留、演示评论自检）；E2E：发评论、回复、回复的回复、删除、举报后消失、加载更多、展开回复、刷新后保留、200 字长串与 120 条不撑破（375 与 1280） | qa | 常规 | tests/**、reports/** | reports/test-2026-11-17.md 追加 | 四道全绿 | 完成（单测 1557 过 10 跳过；评论 E2E C1–C22b 48 过 4 跳过；全量 562 过 8 跳过） |
| 5 | 审查：design（评论区、输入、极端内容、375 与 1280）；code（隐私、可见性与计数一致、恢复入口校验、契约） | design-reviewer、code-reviewer | 困难 / 困难 | reviews/** | reviews/design-2026-11-17-m3.5-3b.md、reviews/code-2026-11-17-m3.5-3b.md | 可合并 | 完成（code 首轮可合并、补审可合并；design 首轮需修改 → 复审可合并，新增 1 低进 M4-1） |

## M3.5-3a 任务分解（同感、收藏与帖子安全，local）

> 范围：DATA.md §25。用户 2026-11-16 定：同感与收藏刷新后保留；同感只公开数量，收藏只有自己可见；举报的人立刻看不到那条帖子；拉黑沿用双向拉黑；「我的」里能看到我的同感与我的收藏。
> **不做**：评论（M3.5-3b）；转成信号（M3.5-3c）；站点（M3.5-4）；解除拉黑与拉黑名单；拉黑的本机持久化（M4-1）；M4-1 遗留项；不发布站点、不 push。

| # | 任务 | 负责 | 难度 | 目录 | 产出 | 验收 | 状态 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 文档：DATA §25、本表、DECISIONS | 负责人 | — | docs/** | 契约 | 自审 | 完成 |
| 2 | 先修 L-2（`prune` 演示访客保留真实访客的拉黑）；`liked`/`favorited`、`setPostLike`、`setPostFavorite`、`listMarkedPosts`、举报帖子与 3 人隐藏、敏感词、`normalizePostText` 合并与去零宽字符、发帖频控、`restoreLocalPostMarks`/`exportLocalPostMarks`、站点适配器转到本机（§25.1、§25.2） | backend | 困难（隐私：收藏与单人举报不可被旁人察觉） | src/data/**、src/lib/**、src/demo/** | 符合 §25.1、§25.2；§25.4 登记要点 | typecheck/lint 绿 | 完成（code 审查 L-3 后小改：不可见字符分两组，组成表情的字符保留） |
| 3 | 详情页操作条（同感、收藏、分享、更多里的举报与拉黑）、卡片同感可点、「我的同感」「我的收藏」、发帖敏感词与频控提示、同感收藏的本机保留；DESIGN.md 补条目（§25.3） | frontend | 困难（界面观感与动效） | src/app/**、src/components/**、src/styles/**、docs/DESIGN.md | 符合 §25.3；`data-testid` 清单与失效断言清单 | typecheck/lint 绿 | 完成（返工 1 轮：design 必改 M1–M4；另把手机详情页轻提示改到顶部、删除确认展开时自动滚动） |
| 4 | 契约用例（同感幂等与计数、收藏对旁人逐字段无变化、举报后本人不可见与 3 人隐藏而作者仍可见、拉黑演示作者后换城市不丢、演示帖重建后同感收藏仍在、敏感词与零宽字符、频控第 11 帖、恢复坏记录）；E2E：同感、收藏、刷新后保留、「我的」两个列表、分享复制、举报后消失、拉黑作者后换城市再换回仍不见、发帖敏感词提示 | qa | 常规 | tests/**、reports/** | reports/test-2026-11-16.md（单测）、reports/test-2026-11-17.md（E2E） | 四道全绿 | 完成（单测 1477 过 9 跳过；E2E 514 过 4 跳过，负责人亲自复跑；tests/e2e/plaza-marks.spec.ts 13 条 × 2 项目；webkit 读不了剪贴板，只断言提示） |
| 5 | 审查：design（操作条、同感反馈、「我的」两个列表、375 与 1280）；code（隐私、可见性各入口一致、L-2、恢复入口的校验、契约） | design-reviewer、code-reviewer | 困难 / 困难 | reviews/** | reviews/design-2026-11-17-m3.5-3a.md、reviews/code-2026-11-16-m3.5-3a.md | 可合并 | 完成（code 首轮可合并，补审前端接线与 L-3 可合并；design 首轮需修改、必改 4 条 → 复审可合并） |

## M3.5-2c 任务分解（播放体验与演示视频，local）

> 范围：DATA.md §24，M3.5-2b design D1。用户 2026-11-16 定：自动播放只在详情页；演示视频用代码绘制的动画；五个闲置演示图删掉。
> **不做**：卡片上播放、全屏、倍速、模糊背景；互动与敏感词（M3.5-3）；站点上传（M3.5-4）；转码；M4-1 遗留项；不发布站点、不 push。

| # | 任务 | 负责 | 难度 | 目录 | 产出 | 验收 | 状态 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 文档：DATA §24、本表、DECISIONS | 负责人 | — | docs/** | 契约 | 自审 | 完成 |
| 2 | 4 条演示视频帖（文件名、尺寸、时长照 §24.1 表）；`post-media.ts` 去掉 5 个闲置素材的条目（§24.1） | backend | 常规 | src/demo/**、src/data/** | 演示帖 20 条 | typecheck/lint 绿 | 完成（design 返工：篮球帖 `focalX` 0.78、咖啡帖正文不再提声音） |
| 3 | 详情页自制播放器（封面帧 → 完整显示加填黑、静音自动播放、控件、只播一个、减弱动效、`/design` 放两个播放器）；4 段代码绘制的演示视频与封面帧、生成脚本、SOURCES.md；删 5 个闲置素材文件；DESIGN.md 补播放器条目（§24.1、§24.2） | frontend | 困难（界面观感与动效） | src/app/**、src/components/**、src/styles/**、public/**、design/**、docs/DESIGN.md | 符合 §24；`data-testid` 清单与失效断言清单 | typecheck/lint 绿 | 完成（返工 1 轮：design 必改 1–6；控件渐变比审查建议更深，`from-black/80 via-black/55 via-50%`，实测最差 6.36:1） |
| 4 | 单测：演示帖 20 条与视频字段、闲置素材不再被引用；E2E：进详情静音自动播放、播放后 `object-fit` 变 contain 且底色纯黑、滚出视口暂停、手动暂停后不续播、声音键、进度条键盘、减弱动效不自动播、`/design` 两个播放器只播一个、演示视频在 webkit 项目真实播放；更新 plaza-video.spec.ts 里失效的断言 | qa | 常规 | tests/**、reports/** | reports/test-2026-11-16.md 追加一节 | 四道全绿 | 完成（单测 1408 过 7 跳过；E2E 486 过 4 跳过，负责人亲自复跑；plaza-player.spec.ts P1–P10 × 2 项目） |
| 5 | 审查：design（播放器观感、控件收放、封面到完整显示的切换、演示视频画面质量、375 与 1280）；code（协调器、对象地址与解码器释放、演示数据契约、红线） | design-reviewer、code-reviewer | 困难 / 困难 | reviews/** | reviews/design-2026-11-16-m3.5-2c.md、reviews/code-2026-11-16-m3.5-2c.md | 可合并 | 完成（code 首轮可合并，建议 6 条；design 首轮需修改、必改 7 条 → 复审可合并。code 审查在 design 返工之前做，返工改动为出画面时序、渐变、焦点环叠层与两处演示数据，未再过 code 审查） |

## M3.5-2b 任务分解（视频发布，local）

> 范围：DATA.md §23，CHANGES 变更 4、变更 8 的视频部分。
> **不做**：自制播放器、自动播放、演示视频（M3.5-2c）；互动与敏感词（M3.5-3）；站点上传（M3.5-4）；转码；不发布站点、不 push。

| # | 任务 | 负责 | 难度 | 目录 | 产出 | 验收 | 状态 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 文档：DATA §23、本表、DECISIONS | 负责人 | — | docs/** | 契约 | 自审 | 完成 |
| 2 | `PostVideo` 与 `video` 进帖子四处类型与内存实现（白名单、校验、二选一、四者有其一可发、`aspect` 缺省）、`seed` 与 `restoreLocalPosts`、站点适配器转发、坐标守卫（§23.1） | backend | 常规 | src/data/**、src/demo/** | 符合 §23.1 | typecheck/lint 绿 | 完成 |
| 3 | 发帖选视频与校验、展示框与焦点、封面帧选取与输出、IndexedDB 保存与写不下的回退、卡片时长标识、详情原生播放器、删帖连带清理；DESIGN.md 补视频相关条目（§23.2） | frontend | 困难（界面观感、存储回退） | src/app/**、src/components/**、src/styles/**、docs/DESIGN.md | 符合 §23.2；`data-testid` 清单与失效断言清单 | typecheck/lint 绿 | 完成（返工 2 轮：design M1 滑杆步长等 9 条；复审 R1 开发态展示框空白；再复审可合并） |
| 4 | 契约用例（视频字段校验、白名单、二选一、只有视频可发、时长上限与容差、恢复坏记录）；E2E：发视频 → 广场卡片（封面帧与时长）→ 详情可播放、刷新后保留、超时长/超大小/不支持格式的提示、图片与视频入口互斥、删帖；两个项目都要有能解码的测试视频 | qa | 常规 | tests/**、reports/** | reports/test-2026-11-16.md | 四道全绿 | 完成（单测 1391 过 7 跳过；E2E 466 过 4 跳过，负责人亲自复跑；MP4/MOV 无自动化覆盖） |
| 5 | 审查：design（选视频、焦点与封面帧交互、卡片与详情观感）；code（契约、白名单、存储回退与清理、对象地址释放） | design-reviewer、code-reviewer | 困难 / 困难 | reviews/** | reviews/design-2026-11-16-m3.5-2b.md、reviews/code-2026-11-16-m3.5-2b.md | 可合并 | 完成（code 首轮必改 1 条为文档登记 A-1，已登记，代码可合并；design 首轮需修改 → 复审新增 R1 → 再复审可合并） |

## M3.5-2a2 任务分解（文字封面与标题，local）

> 范围：DATA.md §22，CHANGES 变更 9。
> **不做**：视频及其字段（M3.5-2b）；互动与敏感词（M3.5-3）；站点（M3.5-4）；文字封面的底色或样式选项；不发布站点、不 push。

| # | 任务 | 负责 | 难度 | 目录 | 产出 | 验收 | 状态 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 文档：DATA §22、本表、DECISIONS | 负责人 | — | docs/** | 契约 | 自审 | 完成 |
| 2 | `title` 进帖子四处类型与内存实现（规整、校验、只有标题可发）、`seed` 与 `restoreLocalPosts`、站点适配器转发、演示帖补标题与第二条纯文字帖（§22.1、§22.2） | backend | 常规 | src/data/**、src/demo/** | 符合 §22.1–22.2 | typecheck/lint 绿 | 完成（返工 1 次：演示帖标题没带进 seed，已修；相关三个测试文件 105 条通过） |
| 3 | 文字封面组件（列表、网格、详情三处）、卡片与详情显示标题、发帖标题输入与计数、本机记录带 `title`；DESIGN.md 写卡片统一标准（§22.3） | frontend | 困难（界面观感） | src/app/**、src/components/**、src/styles/**、docs/DESIGN.md | 符合 §22.3；`data-testid` 清单与失效断言清单 | typecheck/lint 绿 | 完成（返工 1 轮：design A-1 标题字号分三档、B-1 满 20 字反馈；复审可合并） |
| 4 | 契约用例（标题规整、校验、只有标题、恢复旧记录与坏标题）、演示帖标题分布；E2E：文字封面与图片卡同尺寸、375 与 1280 折行一致、标题在发帖/卡片/详情三处、只有标题发帖、20 字上限；修掉因纯文字卡改版失效的断言 | qa | 常规 | tests/**、reports/** | reports/test-2026-11-15.md 追加一节 | 四道全绿 | 完成（单测 1361 过 7 跳过；E2E 438 过 4 跳过，负责人亲自复跑；新增 tests/e2e/plaza-title.spec.ts 14 条，单测补在 posts.contract、posts.store、demo.posts） |
| 5 | 审查：design（文字封面观感、卡片标准、标题输入）；code（契约、旧记录兼容、标题渲染安全） | design-reviewer、code-reviewer | 困难 / 常规 | reviews/** | reviews/design-2026-11-15-m3.5-2a2.md、reviews/code-2026-11-15-m3.5-2a2.md | 可合并 | 完成（code 首轮可合并，低 6 条；design 首轮需修改 中 2 必改 → 复审可合并） |

## M3.5-2a 任务分解（统一比例与裁剪，local）

> 范围：DATA.md §21，CHANGES 变更 8 的图片部分。
> **不做**：视频及其字段（M3.5-2b）；互动（M3.5-3）；站点（M3.5-4）；不发布站点、不 push。

| # | 任务 | 负责 | 难度 | 目录 | 产出 | 验收 | 状态 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 文档：DATA §21、本表、DECISIONS | 负责人 | — | docs/** | 契约 | 自审 | 完成 |
| 2 | `PostAspect`、`closestPostAspect`、`aspect` 进帖子四处类型与内存实现、`seed` 与 `restoreLocalPosts` 补值、演示帖定比例并重新配图（§21.1、§21.2） | backend | 常规 | src/data/**、src/demo/** | 符合 §21.1–21.2；需重裁的文件清单 | typecheck/lint 绿 | 完成（code 审查无数据层问题；F6 过时注释已删） |
| 3 | 发帖比例切换与裁剪框、canvas 输出、本机记录带 `aspect`；瀑布流、网格、详情三处按新规则展示并删旧收窄规则；演示图重裁；DESIGN.md 更新（§21.2、§21.3） | frontend | 困难（界面观感） | src/app/**、src/components/**、src/styles/**、public/**、design/**、docs/DESIGN.md | 符合 §21.3 | typecheck/lint 绿 | 完成（返工 1 轮：code F1、F2、F3、F5、F7 与 design D1、D2、D3、D-3；复审后再修 R1） |
| 4 | 契约用例（`aspect` 缺省、校验、恢复旧记录、`closestPostAspect` 边界）、演示帖比例一致性与素材尺寸；E2E：三种比例切换、拖动与缩放后发布（输出尺寸正确）、不裁直接发 ≤3 步、旧本机帖显示、瀑布流与网格与详情比例 | qa | 常规 | tests/**、reports/** | reports/test-2026-11-15.md | 四道全绿 | 完成（单测 1348 过 7 跳过；E2E 424 过 4 跳过，负责人亲自复跑；新增 tests/unit/posts.aspect、crop，plaza.spec.ts 用例 12–18 与 F1、F2、D1、D2） |
| 5 | 审查：design（裁剪手感、三处展示）；code（契约、旧记录兼容、canvas 与对象地址释放） | design-reviewer、code-reviewer | 困难 / 常规 | reviews/** | reviews/design-2026-11-15-m3.5-2a.md、reviews/code-2026-11-15-m3.5-2a.md | 可合并 | 完成（code 首轮需修改 中 2 必改 → 复审可合并；design 首轮需修改 中 2 必改 → 复审可合并） |

## M3.5-1 任务分解（广场骨架与图文，local）

> 范围：DATA.md §20，CHANGES 变更 4 的图文部分。
> **不做**：视频（M3.5-2）；同感、评论、收藏、分享、举报帖子、转成信号、发帖频控、敏感词（M3.5-3）；站点表与上传（M3.5-4）；不发布站点、不 push。

| # | 任务 | 负责 | 难度 | 目录 | 产出 | 验收 | 状态 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 文档：DATA §20、本表、DECISIONS、PRODUCT §7 | 负责人 | — | docs/** | 契约 | 自审 | 完成 |
| 2 | 帖子类型与四个接口（内存实现）、`seed` 支持帖子、`restoreLocalPosts`、站点适配器把帖子接口转到本机实现、演示帖与素材常量（§20.1–20.3） | backend | 常规 | src/data/**、src/demo/** | 符合 §20.1–20.3 | typecheck/lint 绿 | 完成（返工 1 轮：`ref` 白名单、恢复校验、演示帖图文对齐与排序错开） |
| 3 | 演示素材（照片 + 插画，§20.4）与来源记录；广场列表（手机双列瀑布流、电脑网格）、筛选、详情与轮播、发帖（压缩、预览、排序）、IndexedDB 适配、DESIGN.md 更新（§20.2、§20.5） | frontend | 困难（界面观感） | src/app/**、src/components/**、src/styles/**、public/**、design/**、docs/DESIGN.md | 符合 §20.4–20.5 | typecheck/lint 绿 | 完成（返工 2 轮：存储同一事务与 ArrayBuffer、纯文字卡、发帖焦点、轻提示顶距；封面比例收口） |
| 4 | 帖子契约用例（内存实现；站点适配器转发）、演示帖分布、素材存在与尺寸与体积、平台守卫；E2E：发图文 ≤3 步、筛选、详情轮播、刷新后保留、删除、两种宽度、site 模式广场可用 | qa | 常规 | tests/**、reports/** | reports/test-2026-11-14.md 追加 M3.5-1 一节 | 四道全绿 | 完成（单测 1312 过 7 跳过；E2E 397 过 3 跳过，负责人亲自复跑；新增 tests/unit/posts.contract、posts.store、demo.posts，tests/e2e/plaza.spec.ts、site/site-plaza.spec.ts） |
| 5 | 审查：design（瀑布流、网格、发帖、详情）；code（无坐标、本机存储、输入校验、对象地址释放） | design-reviewer、code-reviewer | 困难 | reviews/** | reviews/design-2026-11-14-m3.5-1.md、reviews/code-2026-11-14-m3.5-1.md | 可合并 | 完成（code 首轮需修改 中 2 低 8 → 复审可合并；design 首轮需修改 中 4 低 9 → 复审新增 1 高，改后按审查员意见直接合并） |

## M3-6 任务分解（搜索任意地点）

> 范围：DATA.md §19。前置：站点函数可访问高德（用户 2026-11-14 确认）。
> **不做**：拖地图选点、地图脚本、逆地理编码、搜索历史、访客级搜索频控与防抖、高德署名字样；不发布站点、不 push。

| # | 任务 | 负责 | 难度 | 目录 | 产出 | 验收 | 状态 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 文档：DATA §19、本表、DECISIONS | 负责人 | — | docs/** | 契约 | 自审 | 完成 |
| 2 | `searchPlaces` 两种实现；站点路由 `POST /api/places/search`、GCJ-02 转 WGS-84、`amapKey` 注入、health `keyConfigured`；站点适配器与 `unavailable` 错误类别（§19.1、§19.2） | backend | 困难（密钥与隐私） | sites/**、src/data/**、src/lib/** | 符合 §19.1–19.2 | typecheck/lint 绿 | 完成（code 低-2、低-3、低-4 已修） |
| 3 | 选位置主体加「搜索更多地点」与各状态；原点与发出位置支持搜索结果；`gs.origin` 存 label（§19.3） | frontend | 困难（界面观感） | src/app/**、src/components/**、src/styles/** | 符合 §19.3 | typecheck/lint 绿 | 完成（design 返工 1 轮，3 中 5 低全改） |
| 4 | 契约用例（两种实现，站点用假 `fetch`）；站点专属：只发搜索词与 Key、Key 不进响应、两步回退、超时与各类失败 → 503、坐标转换与吸附、health 字段；构建产物不含 Key 与 `restapi.amap.com`；E2E：站点搜索 → 切换原点 ≤3 步、失败态、local 模式无「搜索更多地点」 | qa | 常规 | tests/**、reports/** | reports/test-2026-11-14.md | 四道全绿 | 完成（单测 1215 过 7 跳过；E2E 344 过 2 跳过，负责人亲自复跑） |
| 5 | 审查：code（密钥、隐私、坐标例外）；design（搜索各状态） | code-reviewer、design-reviewer | 困难 | reviews/** | reviews/code-2026-11-14-m3-6.md、reviews/design-2026-11-14-m3-6.md | 可合并 | 完成（code 可合并，5 低；design 首轮可合并 3 中 5 低，复审可合并） |
| 6 | Qoder 验证清单（含配置 `AMAP_KEY` 的步骤） | 负责人 | — | docs/** | docs/QODER-VERIFY-M3-6.md | — | 完成（待用户执行） |

## M3-5 任务分解（搭子、站点举报与拉黑）

> 范围：DATA.md §18（并参照 §2.1、§16、§17）。来源 CHANGES 变更 6 与 M3-4 遗留。
> **不做**：推送、私信、关注、撤回单方意愿、搜索地点（M3-6）、刷新后保留（M4-1）；不发布站点、不 push。

| # | 任务 | 负责 | 难度 | 目录 | 产出 | 验收 | 状态 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 文档：DATA §18、本表、DECISIONS、PRODUCT §5 | 负责人 | — | docs/** | 契约 | 自审 | 完成 |
| 2 | 本机部分：类型与 `DataStore`/`DataApi` 新接口、内存实现搭子与拉黑联动、附近排序、清理联动（§18.2）；演示伙伴点「下次还约」（§18.3） | backend | 困难（隐私：单方不暴露） | src/data/**、src/lib/**、src/demo/** | 符合 DATA §18.2–18.3 | typecheck/lint 绿；列出因契约变化会失败的现有用例 | 完成 |
| 3 | 站点部分：迁移 003、举报、拉黑与联动、搭子路由、三桶频控、health 高德探测、低-7 文案（§18.4–18.6）；站点适配器（§18.7）；随机调度脚本与变异检查 | backend | 困难（无事务一致性） | sites/**、src/data/** | 符合 DATA §18.4–18.7 | typecheck/lint 绿 | 完成（code 低-4 已修：`wishBuddy` 直接返回前核对双方意愿） |
| 4 | 界面：房间页「下次还约」、附近搭子标识与提示、「我的」搭子列表与碰面记录（§18.8）；DESIGN.md 补搭子标识规范 | frontend | 困难 | src/app/**、src/components/**、src/styles/**、docs/DESIGN.md | 符合 DATA §18.8 | typecheck/lint 绿 | 完成（含用户追加的举报与拉黑入口，DATA §18.10；design 首轮需修改 → 返工 1 轮（Fable）→ 复审可合并） |
| 5 | 假数据库加迁移 003 的表与列；搭子契约用例（两种实现）；取消 6 条「站点 M3-5」跳过；§18.5 交错用例；单方不暴露（对方响应逐字节相同）；站点专属（三桶频控、响应无坐标、health 探测开关）；E2E：local 评委成为搭子全流程、站点两访客互点、解除、拉黑联动 | qa | 常规 | tests/**、reports/** | reports/test-2026-11-13.md 追加或新文件 | 四道全绿 | 完成（单测 1131 过 7 跳过；E2E 324 过 2 跳过；新增 tests/unit/site.buddies.test.ts、site.buddies-interleave.test.ts、tests/e2e/buddy.spec.ts、tests/e2e/site/site-buddy.spec.ts；报告 reports/test-2026-11-13.md 的 M3-5 一节） |
| 6 | 审查 | design-reviewer + code-reviewer（困难） | — | reviews/** | reviews/design-2026-11-13-m3-5.md、reviews/code-2026-11-13-m3-5.md | 可合并 | 完成（code：reviews/code-2026-11-13-m3-5.md 可合并，7 低；design：reviews/design-2026-11-14-m3-5.md 首轮 4 中 5 低 → 复审可合并，新增 2 低留 M4-1） |

## M3-4 任务分解（站点补齐回应与接头）

> 范围：DATA.md §17（并参照 §2.1、§14、§15、§16.1、§12）。sites/ 回应与房间路由、迁移 002、站点适配器接入、合并读取接口。
> **不做**：站点举报与拉黑（仍 501，M3-5）、搭子（M3-5）、搜索地点（M3-6）、刷新后保留（M4-1）；不发布站点、不 push。

| # | 任务 | 负责 | 难度 | 目录 | 产出 | 验收 | 状态 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 文档：DATA §17、本表、DECISIONS | 负责人 | — | docs/** | 契约 | 自审 | 完成 |
| 2 | `sites/migrations/002_responses_rooms.sql`；routes.mjs 回应、房间、消息路由与两桶频控（§17.3–17.5）；内存实现 `getMeetRoomSnapshot` 与非双方 `not_found`（§17.1–17.2）；站点适配器（§17.6） | backend | 困难 | src/data/**、src/lib/**、src/demo/**、sites/** | 符合 DATA §17 | typecheck/lint 绿；改完告诉负责人哪些现有用例会因契约变化失败 | 完成（返工 1 轮：code 中-1 超员竞态，改用轮次令牌 `raise_id`，顺带低-3、低-5；返工用 Fable） |
| 3 | 房间页轮询改用 `getMeetRoomSnapshot`（§17.7） | frontend | 困难（界面不低于 Opus；改动本身小） | src/app/**、src/components/** | 符合 DATA §17.7 | typecheck/lint 绿 | 完成（只改 src/app/meet/MeetRoomPage.tsx 的 loadRoom） |
| 4 | 假数据库加新表与约束；回应、房间、人满契约用例参数化到站点实现并删 `resTest` 站点跳过；§17.4 四个交错用例；站点专属（404 统一、两桶频控、响应无坐标、501 只剩举报与拉黑）；`useJoinWatch` 并发上限与停止后丢弃在途结果；E2E 站点两访客走完回应到发消息，删 site-respond.spec.ts 的 501 放行 | qa | 常规 | tests/**、reports/** | reports/test-2026-11-13.md | 四道全绿 | 完成（单测 1049 过 12 跳过；E2E 304 过 2 跳过；新增 tests/unit/site.responses.test.ts、joinwatch.test.ts、tests/e2e/site/site-meet.spec.ts；报告 reports/test-2026-11-13.md） |
| 5 | 审查（界面无可见改动，不派 design） | code-reviewer（困难） | — | reviews/** | reviews/code-2026-11-13-m3-4.md | 可合并 | 完成（首轮需修改 → 复审可合并，复审用 Fable；低-1、低-2、低-4、低-6、低-7 登记在 DATA §17.8） |

## M3-3 任务分解（演示伙伴与 60 秒全流程）

> 范围：DATA.md §16；PRODUCT §6 演示模式第 3、4 条。local 模式；站点模式下只对本机演示信号生效。
> **不做**：站点回应与房间路由（M3-4）、搭子（M3-5）、刷新后保留（M4-1）、地图或搜索选点（M3-6）；不发布站点、不 push。

| # | 任务 | 负责 | 难度 | 目录 | 产出 | 验收 | 状态 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 文档：DATA §16、本表、DECISIONS | 负责人 | — | docs/** | 契约 | 自审 | 完成 |
| 2 | `remaining` 与人满规则；`isDemo` 访客标记；`src/demo/partner.ts`（`withDemoPartner`）与短语；站点适配器补字段 | backend | 困难 | src/data/**、src/lib/**、src/demo/** | 符合 DATA §16.1–16.3 | typecheck/lint 绿；现有 test 全绿 | 完成（负责人复跑：lint 绿；typecheck 剩 1 处前端样例缺 `isDemo`；test 549 过 5 败，5 条都是测试跟不上新契约，交 qa） |
| 3 | 装配演示伙伴；「人齐了」各处显示与禁用；回应后与发起后快查；「对方同意了」「xx 想加入」轻提示入口；提示动效；演示访客处显示「演示」 | frontend | 困难 | src/app/**、src/components/**、src/styles/**、docs/DESIGN.md | 符合 DATA §16.4、DESIGN.md | 375/1280 深浅色截图自查；typecheck/lint 绿 | 完成（返工 1 轮：design 中 1–4、code 中-1 与低-7，返工用 Fable；截图 reports/screens-2026-11-12-m3-3-r1/） |
| 4 | 契约用例（`remaining`、人满、拉黑回升、`isDemo`；站点实现暂不适用的标注跳过原因）；演示伙伴单测（假调度）；E2E：新访客 60 秒全流程计时、发起后被回应并同意进房间、人齐了；修正受演示伙伴影响的既有用例 | qa | 常规 | tests/**、reports/** | reports/test-2026-11-12.md 追加 | 四道全绿 | 完成（单测 606 过 36 跳过；E2E 300 过 2 跳过；新增 tests/e2e/demo-partner.spec.ts、tests/unit/demo.partner.test.ts、store.fullness.test.ts、quickpoll.test.ts；全流程 6.7–7.2 秒） |
| 5 | 审查（design 补看房间头部「演示」徽章） | design-reviewer（困难）、code-reviewer（困难） | — | reviews/** | reviews/design-2026-11-12-m3-3.md、reviews/code-2026-11-12-m3-3.md | 可合并 | 完成（code 首轮可合并；design 首轮需修改，中 1–4 返工后由负责人抽查截图通过） |

## M3-2 任务分解（接头房间与「消息」）

> 范围：DATA.md §15、§2.1 的 `getMeetRoom`/`listMeetMessages`/`sendMeetMessage` 三行、§4、§5。只做 local 模式。
> **不做**：演示伙伴自动同意与回复（M3-3）、站点房间路由（M3-4）、搭子与「下次还约」（M3-5）、未读数与推送；不发布站点、不 push。

| # | 任务 | 负责 | 难度 | 目录 | 产出 | 验收 | 状态 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 文档：DATA §15、本表、DECISIONS | 负责人 | — | docs/** | 契约 | 自审 | 完成 |
| 2 | `MeetRoomView`、`getMeetRoomById`、`listMyMeetRooms`（内存实现与站点适配器）；消息升序；房间相关错误填 `code`；坐标守卫 | backend | 困难 | src/data/**、src/lib/**、src/demo/** | 符合 DATA §15.1–15.2 | typecheck/lint 绿；现有 test 全绿 | 完成（返工 1 轮：code M-1、M-2、L-5，返工用 Fable） |
| 3 | 房间页 `/meet/:roomId`（消息、快捷短语、输入、只读、不可见）；「消息」页；回应方行与发起方行的「去接头」入口；外壳层「我的房间」数据源 | frontend | 困难 | src/app/**、src/components/**、src/styles/**、docs/DESIGN.md | 符合 DATA §15.3、DESIGN.md | 375/1280 深浅色截图自查；typecheck/lint 绿 | 完成（返工 1 轮：design A-1、B-1、B-2，顺带 code F-1、F-2、F-5，返工用 Fable） |
| 4 | 契约用例（两个新接口、只对双方可见、拉黑、只读、排序、错误码；站点实现暂不适用的标注跳过原因）；E2E：同意后双方入口、进房间、快捷短语与短消息、对方消息出现、只读、非双方看不到、「消息」页列表与空状态 | qa | 常规 | tests/**、reports/** | reports/test-2026-11-12.md 追加 | 四道全绿 | 完成（单测 554 过 24 跳过；E2E 286 过 2 跳过；新增 tests/e2e/meet.spec.ts、tests/unit/store.rooms.test.ts） |
| 5 | 审查 | design-reviewer（困难）、code-reviewer（困难） | — | reviews/** | reviews/design-2026-11-12-m3-2.md、reviews/code-2026-11-12-m3-2.md | 可合并 | 完成（两份都是首轮需修改→复核可合并） |

## M3-1 任务分解（回应流转）

> 范围：DATA.md §14、§2.1 的 `respond`/`listResponses`/`accept`/`decline` 四行、§7.4。只做 local 模式。
> **不做**：接头房间页与消息页（M3-2）、演示伙伴自动同意与回应（M3-3）、站点回应路由（M3-4）、搭子（M3-5）；不发布站点、不 push。

| # | 任务 | 负责 | 难度 | 目录 | 产出 | 验收 | 状态 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 文档：DATA §14、本表、DECISIONS | 负责人 | — | docs/** | 契约 | 自审 | 完成 |
| 2 | `SignalView.myResponse`（内存实现与站点适配器）；`listResponses` 排序与拉黑过滤；回应相关错误填 `code`；`prune` 访客连带清理；确认站点模式下演示信号的回应路回本机可用 | backend | 常规 | src/data/**、src/lib/**、src/demo/** | 符合 DATA §14.1–14.4 | typecheck/lint 绿；现有 test 全绿 | 完成（另修：站点模式下访客不在本机演示库时回应演示信号报「访客不存在」，`ensureDemoViewer`） |
| 3 | 回应方：「想加入」及等待/已同意/已婉拒状态（卡片与详情）；发起方：想加入的人列表、同意、婉拒；加载、失败、防重复提交；「我的」页与右栏当前信号同步 | frontend | 困难 | src/app/**、src/components/**、src/styles/**、docs/DESIGN.md | 符合 DATA §14.5、DESIGN.md | 375/1280 深浅色截图自查；typecheck/lint 绿 | 完成（返工 1 轮：design 中-1~中-3；新增「我的信号」15 秒轮询） |
| 4 | 契约用例（`myResponse`、排序、错误码、`prune` 连带；站点实现暂不适用的标注跳过原因）；假数据库去掉 `in`（调用即抛错）；E2E：回应演示信号后显示等待、刷新后保留在本次会话内的状态、发起方同意与婉拒（测试注入回应者）、重复回应、婉拒后再举手 | qa | 常规 | tests/**、reports/** | reports/test-2026-11-12.md | 四道全绿 | 完成（单测 523 过 24 跳过；E2E 251 过 1 跳过；本机模式刷新不保留状态，未测刷新） |
| 5 | 审查 | design-reviewer（困难）、code-reviewer（常规） | — | reviews/** | reviews/design-2026-11-12-m3-1.md、reviews/code-2026-11-12-m3-1.md | 可合并 | 完成（code 首轮可合并，报告由负责人按交接原文转存；design 首轮需修改→复核可合并） |

## 里程碑

| 里程碑 | 内容 | 验收标准 | 状态 |
| --- | --- | --- | --- |
| M0 验证与规范 | 最小站点验证 4 个问题；文档体系；DESIGN.md 与 /design 展示页；DATA.md；100 虚拟用户测试数据 | 用户选定强调色；验证结论写入 DECISIONS.md；审查通过 | **完成**（强调色=用户选定 A 信号橙；验证结论已入 DECISIONS.md；审查复核=可合并；四道验收 typecheck/lint/test 43·43/e2e 2·2 全绿） |
| M1 广场与演示模式 | 首屏、定位与默认城市、切片栏、附近列表、演示信号、空状态 | 新访客 10 秒内看到附近信号（无痕窗口打开本地预览） | **完成**（2026-11-08：design 复核=可合并、code 审查=可合并；四道验收 typecheck/lint/test 119·119/e2e 62·62 全绿；未发布站点） |
| M2 发起与身份 | 访客一键进入、发起抽屉、多信号上限（每切片 1 条、共 3 条）；sites/ 站点函数与建表；src/data 站点模式；local/site 两种模式切换 | local 模式完整可用；site 模式在本地假数据库下两个访客能互相看到对方的信号，站点实现通过同一组契约测试 | **完成**（2026-11-12：M2-1 至 M2-4 全部完成；Qoder 平台验证三轮后全部通过，站点保持私有） |
| M3 回应与接头 | 回应、同意/婉拒、接头房间、演示伙伴 | 新访客 60 秒走完完整流程 | 完成（M3-1 至 M3-6；M3-5 的 Qoder 验证全部通过；M3-6 验证除第 5 项外通过，第 5 项搜不到返回 503 已在本地修好，待用户更新站点函数复验） |
| M4 打磨与发布 | 审查问题清零、docs/DEPLOY-QODER.md 部署手册、用户在 Qoder 按手册部署并开公开访问、冒烟测试、录 1–2 分钟演示视频 | 无痕窗口打开站点链接可完整体验；用户确认后提交 | 未开始 |
| 赛后 | 邮箱/手机验证码、香港服务器正式版 | — | 未开始 |

## M0 任务分解

| # | 任务 | 负责 | 目录 | 产出 | 验收 | 状态 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 工程初始化（React+Vite+TS strict+Tailwind+pnpm） | 负责人 | 根目录、src/main.tsx | package.json 脚本、tsconfig、vite/eslint/playwright 配置 | `pnpm typecheck && pnpm lint` | 完成 |
| 2 | 文档体系 PRODUCT/ARCHITECTURE/DECISIONS/STATUS | 负责人 | docs/** | 四份文档 | 负责人自审 | 完成 |
| 3 | @sites 最小站点验证 4 个问题（不公开） | 后端 | sites-validation/** | DECISIONS.md 验证结论 | 结论有证据（截图/记录） | 完成（结论已写入 DECISIONS.md；站点已切回 private，匿名 401 已复验） |
| 4 | docs/DATA.md 契约 + src/data 内存实现 + src/lib | 后端 | src/data/**、src/lib/**、docs/DATA.md | 契约与内存实现 | 契约测试通过 | 完成（内存实现 + src/lib 就绪；契约测试见 #6） |
| 5 | docs/DESIGN.md（含强调色 3 候选）+ /design 展示页 | 前端 | src/app/**、src/components/**、src/styles/**、docs/DESIGN.md | 设计令牌 + 7 类基础组件展示 | 截图自查 + typecheck/lint | 完成（typecheck/lint 全绿；截图见 reports/design-selfcheck-2026-11-06/；强调色待用户选定） |
| 6 | Vitest + Playwright 搭建、100 虚拟用户 fixtures | 测试 | tests/** | virtual-users.ts、契约测试、E2E 冒烟 | `pnpm test && pnpm test:e2e` | 完成（43/43 单测含 C-1 回归 + E2E 2/2；性能 10k 查询中位 3.8ms<50ms） |
| 7 | 审查 DESIGN.md、/design 截图、DATA.md 隐私设计 | 审查员 | reviews/** | review 报告 | 结论：可合并/需修改/否决 | 完成（首轮需修改→退回修复 B-1/B-2/B-3/C-1/D-1+2 低→复核**可合并**） |

## M1 任务分解（广场与演示模式）

> 范围：首屏、定位（浏览器定位 / 拒绝后手动选地标 / 默认城市）、切片栏、半径切换、附近列表（距离档位、倒计时、演示标签）、演示信号、空状态与错误状态、顶部可关闭的演示模式提示条。
> **不做**：发起、回应、接头房间（M2/M3）；**不发布站点**（红线：发布/改访问范围前须用户同意）。
> 契约以 docs/DATA.md §9（9.1 定位工具、9.2 吸附红线、9.3 演示生成、9.4 广场调用序列、9.5 持久化键）为准。

| # | 任务 | 负责 | 目录 | 产出 | 验收 | 状态 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | DATA.md 补齐 M1 接口 + STATUS 拆分 | 负责人 | docs/DATA.md、docs/STATUS.md | §9.1–9.5 契约、M1 任务表 | 负责人自审 | 完成 |
| 2 | index.html Geist `preload`（M0 遗留低优先级） | 负责人 | index.html | 字体预加载 | typecheck/lint | 完成（index.html 已含 `/fonts/Geist-Variable.woff2` preload，与 @font-face 路径一致） |
| 3 | 定位工具 + 演示信号生成 | 后端 | src/lib/location.ts、src/lib/geolocation.ts、src/demo/** | `PLACES`/`DEFAULT_PLACE`/`requestLocation`/`generateDemoSignals`/`clearDemoSignals` | 符合 §9.1–9.3（分布契约可断言）；typecheck/lint 绿 | 完成（含 #3b 定位迟到结果；契约补充已登记 DATA.md §9.1、§9.3、§7.4） |
| 4 | 首屏 + 广场页 + 定位流程 + 各状态 | 前端 | src/app/**、src/components/**、src/styles/** | `/` 首屏与广场、半径切换、演示提示条、空/错误状态、地标选择 | 数据只经 `src/data`；符合 §9.2/§9.4/§9.5；截图自查 + typecheck/lint | 完成（含 #4b 迟到授权自动切换；design 审查 A-1/A-2/D-1/D-2/C-1/B-1/B-2/A-3 已修并复核通过） |
| 5 | M0 遗留前端低优先级项（textarea label、SliceBar 键盘语义、SignalCard 倒计时随 prop 更新） | 前端 | src/components/** | 三处修复 | 审查复核 | 完成 |
| 6 | M1 E2E + 演示数据单测 | 测试 | tests/**、reports/** | 有定位/拒绝定位都看到演示信号、切片隔离、10 秒计时、手机+桌面两尺寸；§9.3 分布契约单测 | `pnpm test && pnpm test:e2e` 全绿 + 报告 | 完成（2026-11-07：单测 99/99、E2E 30/30；报告 reports/test-2026-11-07.md；2026-11-08 回归：单测 119/119、E2E 62/62，F-1 已修；F-2/F-3 → M4-1） |
| 7 | 审查广场页截图、演示标识、定位失败体验 | 审查员 | reviews/** | review 报告 | 结论：可合并/需修改/否决 | 完成（code 可合并 reviews/code-2026-11-07-m1.md；design 复核可合并 reviews/design-2026-11-07-m1.md 末节） |
| 8 | 负责人亲自跑四道验收 + 汇报 | 负责人 | — | 验收结果、预览地址、截图 | typecheck/lint/test/e2e 全过 | 完成（2026-11-08） |

## M2-4 任务分解（site 模式与双访客）

> 范围：DATA.md §13（适配器、模式切换、退回本机演示、本地假后端）、§6、§11.2 第 5 步、§11.4、§12.6。用户 2026-11-11 确认：退回本机演示要告诉访客。
> **不做**：回应与接头（M3）、PWA 与审查遗留（M4-1）、部署手册（M4-2）；不发布站点、不 push。

| # | 任务 | 负责 | 难度 | 目录 | 产出 | 验收 | 状态 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 文档：DATA §13、本表、DECISIONS；vite 代理开关 | 负责人 | — | docs/**、vite.config.ts | 契约 | 自审 | 完成 |
| 2 | `DataError` 加 `code`/`field`（内存实现 emitSignal 填）；`sites/functions/routes.mjs` 的发信号错误带 `field`；`src/data/site.ts` `createSiteApi`；`src/data/index.ts` `localData`/`configureData`/可切换的 `data` | backend | 困难 | src/data/**、src/lib/**、sites/** | 符合 DATA §13.1–13.3 | typecheck/lint 绿；现有 test 全绿 | 完成 |
| 3 | `src/app/dataMode.ts` 装配与运行时模式；进入失败退回本机演示 + 轻提示 + 常驻说明；401 换新身份；`fieldOfReason` 改读 `error.field`；站点模式各处加载与错误状态、防重复提交 | frontend | 困难 | src/app/**、src/components/**、src/styles/**、docs/DESIGN.md | 符合 DATA §13.3–13.4、§11.2 第 5 步 | 375/1280 深浅色截图自查；typecheck/lint 绿；local 模式 E2E 不退步 | 完成（返工 2 轮：code C-1/C-2；design A-1/B-1） |
| 4 | 本地假后端服务 + Playwright 站点项目（经负责人同意可改 playwright.config.ts）；`createSiteApi` 单测（注入 fetch：头、坐标吸附、错误映射、演示合并、密钥不外泄）；`field` 契约用例（两种实现）；站点模式 E2E：两个浏览器上下文互相看到信号、结束后对方消失、限流/断网退回本机演示并有提示、401 换新身份、local 项目不受影响 | qa | 常规 | tests/**、reports/**、playwright.config.ts | reports/test-2026-11-11.md | 四道全绿 | 完成（单测 504；E2E 231 过 1 跳过，站点项目 52） |
| 5 | 审查 | code-reviewer（困难）、design-reviewer（困难） | — | reviews/** | reviews/code-2026-11-11-m2-4.md、reviews/design-2026-11-11-m2-4.md | 可合并 | 完成（code 首轮需修改→复核可合并；design 首轮需修改→返工核对可合并） |

## M2-3 任务分解（站点后端）

> 范围：DATA.md §11.4、§11.5、§12（落地细则）；DECISIONS「M0 站点能力验证结论」的 DDL 限制。
> **不做**：前端站点适配器与模式切换（M2-4）、M3 接口实现（只占位 501）、界面改动、发布站点。

| # | 任务 | 负责 | 目录 | 产出 | 验收 | 状态 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 文档：DATA §12、本表、DECISIONS | 负责人 | docs/** | 落地细则、占位表方案、可信 IP 保守路径 | 负责人自审 | 完成 |
| 2 | 站点后端：`sites/functions/{routes,limits,places,geo,text}.mjs`、`index.ts` 薄壳、`sites/migrations/001_init.sql`；`src/data` 导出 `NEARBY_LIMIT` 并在内存实现截断 | backend | sites/**、src/data/**、src/lib/** | 符合 DATA §11.4、§11.5、§12 | typecheck/lint 绿；现有 test 全绿 | 完成（返工 3 轮：A-1/A-2/B-1、R-1、R-2） |
| 3 | 假数据库 `tests/support/fake-site-db.ts`（§12.2）+ 站点 `DataApi` 测试适配器（直接调 `application()`）；契约测试改成对两种实现参数化；站点专属用例（§12.5 末条）、并发交错用例（§12.4）、两边逻辑一致性断言（§12.1）、`limits.mjs` 单测 | qa | tests/**、reports/** | reports/test-2026-11-10.md | 四道全绿 | 完成（单测 411：契约套件两种实现共用 36 条、站点专属 55、一致性 25、假库 30） |
| 4 | 审查（隐私、不信任前端、频控、并发上限、DDL 合规） | code-reviewer | reviews/** | reviews/code-2026-11-10-m2-3.md | 可合并 | 完成（首轮需修改 → 复核第 3 轮可合并） |

## M2-2 任务分解（发起信号与「我的」）

> 范围：DATA.md §11.3（含 2026-11-09 用户决定：取消一人一信号，改为每切片 1 条、共 3 条；发出位置可自选）、§2.1 `updateVisitorName`、§5 `Visitor.name`；PRODUCT §5「发起」「我的」。
> **不做**：回应与演示伙伴回应（M3）、站点后端（M2-3）、退出与注销、PWA（M4-1）；不发布站点。

| # | 任务 | 负责 | 目录 | 产出 | 验收 | 状态 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 文档：多信号上限、发出位置自选、本表、DECISIONS | 负责人 | docs/** | DATA §1.1、§1.2、§2.1、§7.3、§11.3；PRODUCT §5、§8；ARCHITECTURE §3 | 负责人自审 | 完成 |
| 2 | 内存实现：`emitSignal` 去掉收拢旧信号，改为每切片 1 条 + 共 `MAX_ACTIVE_SIGNALS`（导出）；`emitSignal`/`respond` 要求 `ageConfirmedAt`；`updateVisitorName`（§2.1、§5）；`ensureVisitor` 传入 name 时过敏感词；`DataApi`/`createLocalApi` 同步 | backend | src/data/**、src/lib/** | 符合 DATA §2.1、§5、§11.3 | typecheck/lint 绿；test 除「一人一信号」旧用例外全绿（旧用例由 #4 改） | 完成（store.ts、api.ts） |
| 3 | 发起抽屉三步（替换 ComposeInfoDrawer；切片 → 一句话/短语 + 地标 + 发出位置 → 有效期与人数 → 发出）；数据层 reason 内联提示（敏感词、上限）；发出后附近页切到该切片并置顶「我发起的」卡片（可结束）；电脑右栏「我的当前信号」列表；「我的」页：身份卡 + 改代号 + 我发起的信号（进行中可结束、历史只读） | frontend | src/app/**、src/components/**、src/styles/**、docs/DESIGN.md | 发起到上墙 ≤3 步 | 375/1280 深浅色截图自查；typecheck/lint 绿 | 完成（ComposeDrawer、EmitDrawer 重写、MySignalCard、useMySignals、我的页；地标胶囊、草稿保留、固定高度；DESIGN §4、§8、§8.1） |
| 4 | 契约单测（多信号上限、不收拢、18 岁、改代号、代号敏感词）；E2E（三步发起上墙、选别的位置发出、同切片第二条被拒、第 4 条被拒、敏感词内联提示、我的页改代号与结束信号、刷新后仍在） | qa | tests/**、reports/** | reports/test-2026-11-09.md 追加 | 四道全绿 | 完成（单测 257；新增 emit-signal.spec.ts；perf 负载改为先结束再发） |
| 5 | 审查 | design-reviewer、code-reviewer | reviews/** | reviews/*-2026-11-09-m2-2.md | 可合并 | 完成（code 可合并，C-1/C-2/D-1/D-2 已顺手修；design 需修改→复核可合并） |

## M2-1 任务分解（契约与访客身份）

> 范围：DATA.md §11（§11.1、§11.2、§11.6 本轮落地；§11.3–11.5 只定契约）；M1 design 复核 N-1、N-2。用户 2026-11-09 确认：本机访客密钥、§11.5 频控方案、「进入」前勾选年满 18 岁。
> **不做**：发起抽屉与改代号（M2-2）、站点后端（M2-3）、站点适配器（M2-4）；不发布站点。

| # | 任务 | 负责 | 目录 | 产出 | 验收 | 状态 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | DATA.md §11 契约 + 任务表 + DECISIONS | 负责人 | docs/** | §11；§3、§8、§10.3 修订 | 负责人自审 | 完成 |
| 2 | `DataApi` + `createLocalApi` + `data` 单例；src/lib/id.ts 新增 `newVisitorKey`/`newAvatarSeed`/`isVisitorId`/`isVisitorKey`/`isAvatarSeed`；内存 `ensureVisitor` 缺省头像种子改用 `newAvatarSeed` | backend | src/data/**、src/lib/** | 符合 §11.1、§11.2 | typecheck/lint/test 绿 | 完成（src/data/api.ts；212/212 无回归） |
| 3 | 首屏 18 岁勾选 + 进入流程（§11.2）；`gs.visitorKey`/`gs.profile` 读写；回访者判定；`VisitorAvatar`（按种子确定性几何头像，DESIGN.md 登记规则）；进入后看到自己的代号与头像（「我的」页顶部身份卡，其余仍占位；电脑左栏底部身份条）；界面改用 `data`（AppRoot、nearbyFeed）；N-1（pending 提示延迟约 800ms）、N-2（「附近」不断行） | frontend | src/app/**、src/components/**、src/styles/**、docs/DESIGN.md | 新访客进入获得代号头像，刷新保留 | 375/1280 深浅色截图自查；typecheck/lint 绿 | 完成（identity.ts、VisitorAvatar 216 种、我的页身份卡、左栏身份条、导航「我的」换头像、进入轻提示；DESIGN §5.3） |
| 4 | 单测（DataApi 透传与 reject、id 校验函数、storage 新键）；E2E（勾选门槛、进入后身份可见、刷新后代号头像不变、回访者直进、既有用例改为先勾选） | qa | tests/**、reports/** | reports/test-2026-11-09.md 追加 | 四道全绿 | 完成（单测 234/234、E2E 142/142；新增 identity.test.ts、visitor-identity.spec.ts） |
| 5 | 审查 | design-reviewer、code-reviewer | reviews/** | reviews/*-2026-11-09-m2-1.md | 可合并 | 完成（code：首轮需修改（只改契约 A-1~A-4、B-1~B-3、C-1、C-2）→ 复核可合并；design：首轮需修改（A-1~A-6、B-1）→ 复核可合并；返工 1 轮） |

## M1.5-2 任务分解（同城与自选位置 + 切片图标 + 品牌副标）

> 范围：CHANGES-2026-11-08 变更 1、2；契约 docs/DATA.md §10（及 §1.1、§3、§9.5 修订）。用户追加（2026-11-09）：切片色点 → 自绘线条图标（lucide 风格，保留切片色）；品牌「引力切片」为主名，首屏与电脑左栏加小号英文副标「GravitySlice」，手机顶栏只显示中文。
> **不做**：地图任意选点（赛后）、发起（M2-2）、PWA（M4-1）、N-1/N-2（M2-1）；不发布站点。

| # | 任务 | 负责 | 目录 | 产出 | 验收 | 状态 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | DATA.md §10 契约 + 任务表 | 负责人 | docs/** | §10、§1.1/§3/§9.5 修订 | 负责人自审 | 完成 |
| 2 | 同城半径与 8 档距离；src/lib/places/（8 城地点表、搜索、最近城市、最近使用纯函数）；远距离演示组 | backend | src/data/**、src/lib/**、src/demo/** | 符合 §10.1/10.2/10.4 | typecheck/lint/test 绿 | 完成（含 code 审查 C-1 包围盒、C-2 两个 id 改名） |
| 3 | 切片线条图标 + 品牌英文副标（DESIGN.md 同步） | frontend | src/components/**、src/app/**、src/styles/**、docs/DESIGN.md | SliceIcon 替换色点；BrandLockup 副标 | 截图自查 + typecheck/lint | 完成 |
| 4 | 半径四档（同城标签 §10.3）+ 位置抽屉四块（当前位置/最近使用/按城市推荐/搜索）+ 右栏位置卡与附近页共用 ShellContext | frontend | src/app/**、src/components/** | 3 步切到任意内置地点；最近使用刷新保留 | 截图自查 + typecheck/lint | 完成（含 design 审查 B-1、A-1~A-3、B-2，code C-3） |
| 5 | 单测（places、档位、远距离演示分布）+ E2E（四档、同城、抽屉三步、搜索、最近使用刷新保留、375/1280） | qa | tests/**、reports/** | reports/test-2026-11-09.md | 四道全绿 | 完成（单测 212/212、E2E 118/118；E2E 改为独占 5199 端口新起服务） |
| 6 | 审查 | code-reviewer、design-reviewer | reviews/** | reviews/*-2026-11-09-m1.5-2.md | 可合并 | 完成（两份复核均可合并） |

## M1.5-1 任务分解（导航、桌面布局与图标）

> 范围：变更单 2026-11-08 变更 3、5；决策见 DECISIONS.md 2026-11-08「M1.5-1 信息架构」；页面结构见 PRODUCT.md §7。
> **无数据契约变更**（纯界面与路由；数据仍只经 `src/data`，定位原点仍按 DATA.md §9.4/§9.5）。
> **不做**：发起功能本身（M2-2）、同城与自选位置（M1.5-2）、N-1/N-2（M2-1）、PWA（M4-1）；不发布站点。

| # | 任务 | 负责 | 目录 | 产出 | 验收 | 状态 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 文档并入（PRODUCT §7/§10、DECISIONS、变更单标注）+ 任务表 | 负责人 | docs/** | 本表 | 负责人自审 | 完成 |
| 2 | 应用外壳与路由：四项导航 + 发起按钮（说明抽屉）、三种宽度布局、右栏（位置卡/我的当前信号空态/怎么玩与演示说明）、原点状态提升到布局层、`src/app/plaza`→`nearby`、「引力广场」→「附近」、广场/消息/我的占位页 | 前端 | src/app/**、src/components/**、src/styles/** | 外壳与 4 路由 | 375/768/1280/1440 浅深色截图自查；typecheck/lint 绿 | 完成（design 复核可合并；返工 1 轮：抽屉实底并对齐中栏、焦点进抽屉、1024 切片栏、文案、K-1） |
| 3 | 图标接入：favicon.svg（随深浅色）、apple-touch-icon 180、首屏与左栏品牌标识；DESIGN.md §4 布局/§5 图标/§8.1 页面更新 | 前端 | public/**、src/**（前端目录）、docs/DESIGN.md | 图标与规范 | 浏览器标签/首屏/左栏深浅色都清楚 | 完成（favicon 随深浅色、apple-touch-icon 四角不透明版、BrandMark/BrandLockup；DESIGN §1.1/§4/§5/§8/§9 已更新） |
| 4 | E2E 更新与新增：改名后的选择器、四路由导航在 375/768/1280/1440 可用、发起说明抽屉、首屏无导航、favicon/apple-touch-icon 可访问 | 测试 | tests/**、reports/** | 用例 + reports/test-2026-11-08.md 追加 | `pnpm test && pnpm test:e2e` 全绿 | 完成（E2E 88/88、单测 119/119；新增 nav-shell.spec.ts；报告 reports/test-2026-11-08.md §8–9） |
| 5 | 设计审查（四宽度 × 深浅色、导航一致性、可访问性、图标） | 设计审查 | reviews/** | reviews/design-2026-11-08-m1.5-1.md | 可合并 | 完成（reviews/design-2026-11-08-m1.5-1.md：首轮需修改 → 复核可合并；R-1、A-6~A-8、C-1 → M4-1） |
| 6 | 负责人四道验收 + 收尾 | 负责人 | — | 验收、HANDOFF、commit | 四道全绿 | 完成（2026-11-08 四道全绿：typecheck/lint/test 119·119/e2e 88·88） |

## 后续小里程碑切分（2026-11-08 用户确认：每个小里程碑控制在一次会话内完成）

> 原则：每个小里程碑 2–3 个成员、一个清楚的验收标准、结束就 commit 并更新 docs/HANDOFF.md。大里程碑（M2/M3/M4）的验收标准在它最后一个小里程碑统一验收。

| 小里程碑 | 范围 | 成员 | 验收标准 | 状态 |
| --- | --- | --- | --- | --- |
| M1.5-1 导航、桌面布局与图标 | 并入需求变更单 2026-11-08 的变更 3、5（负责人先更新 PRODUCT/DESIGN）：四项导航（附近/广场/消息/我的）+ 发起按钮；手机底部标签栏、平板图标栏、电脑三栏；未开发页面放占位；「引力广场」改名「附近」；接入图标（favicon、apple-touch-icon、品牌标识） | frontend、design-reviewer | 375/768/1280/1440 四种宽度都像为该尺寸设计；图标显示正确；design 审查可合并 | **完成**（2026-11-08：design 复核可合并；四道验收 typecheck/lint/test 119·119/e2e 88·88 全绿） |
| M1.5-2 同城与自选位置 | 并入变更 1、2（负责人先更新 DATA.md）：半径加「同城」（50km）、新增 2-5km/5-10km/10km+ 档位；位置抽屉四块（当前位置/最近使用/按城市推荐/搜索）；内置约 8 城地点表；同城演示数据；用户追加（2026-11-09）：切片色点换成自绘线条图标、品牌「引力切片」+ 英文副标 GravitySlice | backend、frontend、qa | 四档切换与同城列表正确；3 步内切到任意内置地点；最近使用刷新保留；隐私规则不变；切片图标与品牌副标 design 审查通过 | **完成**（2026-11-09：code 复核可合并、design 复核可合并；四道验收 typecheck/lint/test 212·212/e2e 118·118 全绿） |
| M2-1 契约与访客身份 | 负责人定稿 DATA.md 的 M2 部分（访客身份、发信号、站点接口清单、防三角定位频控方案——解决“M2 前置”第 1 条）；访客一键进入与本机身份（代号、头像）；顺手修 M1 design 复核 N-1（pending 提示延迟约 800ms 再显示）、N-2（「附近」不断行）；频控方案须含 M1.5-2 code 审查 A-1：站点模式下「内置地点不计入频控」由服务端按 68 个地点的网格值判定，不信任前端声明 | backend、frontend | 契约定稿；新访客点“进入”获得代号头像并在刷新后保留；四道验收绿 | **完成**（2026-11-09：code 复核、design 复核均可合并；四道验收 typecheck/lint/test 234·234/e2e 142·142 全绿） |
| M2-2 发起信号与「我的」 | 发起抽屉三步走通（发出位置可自选）、多信号上限（每切片 1 条、共 3 条，旧信号只手动或到期结束）、敏感词提示、发出后出现在「附近」；「我的」页基础版（代号、头像、改代号、我发起的信号） | frontend、backend、qa | 发起到上墙 ≤3 步；E2E 覆盖多信号上限与敏感词；design + code 审查可合并 | **完成**（2026-11-09：code 首轮可合并、design 首轮需修改→复核可合并，返工 1 轮；四道验收 typecheck/lint/test 257·257/e2e 177 过 1 跳过 全绿） |
| M2-3 站点后端 | sites/ 下 routes.mjs、index.ts 薄壳、migrations/*.sql；本地假数据库；站点实现跑通同一组契约测试；落实“M2 前置”第 2 条；M1.5-2 code 审查 D-1：同城（50km）查询要有索引与条数上限；M2-2 code 审查 C-5：emit 在一个事务内落过期→锁访客行→计数→插入，加部分唯一索引 `(visitor_id, slice) WHERE status='active'`（先对照 DDL 限制），忽略前端 `isDemo`；`updateVisitorName` 每天 5 次 | backend、qa | 契约测试对内存与站点两种实现全绿；code 审查可合并 | **完成**（2026-11-10：code 首轮需修改→第 3 轮复核可合并，返工 3 轮（第 3 轮经用户批准）；四道验收 typecheck/lint/test 411·411/e2e 179 过 1 跳过 全绿；可信 IP 头、`update/delete/in/gte/lte/lt` 留待部署实测） |
| M2-4 site 模式与双访客 | src/data 站点模式适配器（fetch /api）、VITE_DATA_MODE 切换、加载与错误状态；本地起假后端；M2-2 code C-3：发起抽屉 `fieldOfReason` 改按 `DataError.code` 判断字段；M2-3 code B-2（用户 2026-11-10 同意）：站点模式下「进入」被限流（自家 429 或平台 `sites_rate_limited`）时自动退回本机演示模式；qa 用 `createSiteHarness` 起本地假后端补站点模式 E2E | backend、frontend、qa | site 模式下两个浏览器互相看到信号；local 模式不受影响；code + design 审查可合并 → **M2 完成** | **完成**（2026-11-12：code、design 均复核可合并；前端返工 2 轮；四道验收 typecheck/lint/test 504·504/e2e 231 过 1 跳过 全绿；Qoder 平台验证待用户按 docs/QODER-VERIFY-M2.md 操作） |
| M3-1 回应流转 | 想加入 → 发起人同意/婉拒，双方界面状态 | backend、frontend | 回应、同意、婉拒、重复回应都正确；四道验收绿 | **完成**（2026-11-12：code 可合并、design 复核可合并，前端返工 1 轮；四道验收 typecheck/lint/test 523 过 24 跳过/e2e 251 过 1 跳过 全绿） |
| M3-2 接头房间与「消息」 | 房间页、快捷短语与短消息、结束后只读、只对双方可见；「消息」页列出我参与的接头房间 | frontend、backend、qa | E2E 覆盖房间全流程与只读 | **完成**（2026-11-12：code、design 均复核可合并，后端与前端各返工 1 轮；四道验收 typecheck/lint/test 554 过 24 跳过/e2e 286 过 2 跳过 全绿） |
| M3-3 演示伙伴与 60 秒全流程 | 演示伙伴自动同意与回复、访客发起后被回应、提示动效；M3-1 遗留：回应方 3–5 秒内看到「对方已同意」（现在靠 15 秒轮询，需补查或缩短间隔）、「xx想加入你的…」轻提示加「去看看」入口（design 中-4）、同意后「还缺 n 人」减 1、减到 0 显示「人齐了」并不再接受新举手、信号保留到到期或手动结束（用户 2026-11-12 已定；负责人先改 DATA 契约，两种实现的契约用例都要补） ；M3-2 遗留：design 审查补看房间头部「演示」徽章（本轮造不出演示房间） | backend、frontend、qa | 新访客 60 秒走完完整流程（计时 E2E）；design 审查可合并 | **完成**（2026-11-12：code 可合并、design 返工 1 轮后可合并；四道验收 typecheck/lint/test 606 过 36 跳过/e2e 300 过 2 跳过 全绿；全流程实测约 7 秒） |
| M3-4 站点补齐回应与接头 | sites/ 增加回应、接头路由与表；site 模式接入；站点返回 `myResponse`（DATA §14.1）；删掉契约套件 `resTest` 的站点跳过分支与 site-respond.spec.ts 里放行 501 的 `noise.allow`；Qoder 验证清单加一项：挂页面 3–5 分钟看平台是否 429（「我的信号」15 秒轮询，code M1） ；M3-2 遗留（见 reviews/code-2026-11-12-m3-2.md、DATA §15）：新增 `GET /api/rooms`、`GET /api/rooms/:id` 并登记 §11.4；重开站点适配器的消息分支，只对确认不是演示房间的 id 打开；F-4 房间页每 5 秒 2 个请求，接站点前合并接口或放慢房间视图轮询，保留先确认可见再读消息的顺序；L-1 非双方统一回 404；L-4 「我的房间」列表查询效率；qa 把 store.rooms 用例参数化到站点实现；M3-3 遗留（reviews/code-2026-11-12-m3-3.md）：站点实现 `remaining` 与人满规则（DATA §16.1），站点无事务，两个 accept 交错可能超员，需占位唯一约束并补交错执行的契约用例；附近查询不能照搬「每条信号扫全部回应」（低-5）；适配器挡掉 `demo-` 开头 id 的举报与拉黑请求（低-1）、`fromSite` 强制 `isDemo: false`（低-2）；给 `useJoinWatch` 并发上限与「停止后丢弃在途结果」补自动化覆盖；为 M3-6 探路：Qoder 验证清单加一项，站点函数里请求一次 restapi.amap.com 看外网是否可达（不带 Key 也能判断连通） | backend、qa | 两种实现契约测试全绿；code 审查可合并 → **M3 完成** | **完成**（2026-11-13：code 首轮需修改、返工 1 轮后复审可合并；四道验收 typecheck/lint/test 1049 过 12 跳过/e2e 304 过 2 跳过 全绿；站点举报与拉黑仍 501、高德连通探测未做，都挪到 M3-5；Qoder 验证清单 docs/QODER-VERIFY-M3-4.md 用户 2026-11-13 执行，10 项全过） |
| M3-5 搭子 | M3-4 遗留：站点 `report`/`block` 路由与表（现为 501）、拉黑已同意的人释放占位、取消契约套件 6 条「站点 M3-5」跳过；`dev=true` 时 `/api/health` 加一项高德连通探测并写进 Qoder 验证清单（为 M3-6 探路）；code 低-7 文案。并入变更 6（负责人先更新 PRODUCT/DATA）：「下次还约」双向确认、搭子列表与碰面记录、附近置顶与标识、解除与拉黑联动、演示伙伴点下次还约；local 与 sites/ 两种实现 | backend、frontend、qa | 互点后互为搭子、对方信号置顶、单方点击不暴露；契约测试两种实现全绿；design 与 code 审查可合并 | **完成**（2026-11-14：code 可合并；design 返工 1 轮后复审可合并；用户追加举报与拉黑入口；四道验收 typecheck/lint/test 1131 过 7 跳过/e2e 324 过 2 跳过 全绿；Qoder 验证清单 docs/QODER-VERIFY-M3-5.md 待用户执行） |
| M3-6 搜索任意地点 | 用户 2026-11-12 提出；顺序在 M3-5 之后（编号顺序）：site 模式下输入地名，站点函数代查高德搜索接口（Key 放站点密钥，不进前端、不进仓库），选中后照旧吸附 200m；local 模式继续用内置地点表；不加载地图脚本。前置：Key 类型已确认是「Web 服务」（用户 2026-11-12）；站点函数能否访问 restapi.amap.com 在 M3-4 的 Qoder 验证清单里先探一次；负责人先定契约（含第三方收到搜索词的隐私说明、频控） | backend、frontend、qa | 搜索到切换原点 ≤3 步；Key 不出现在前端产物；Qoder 验证清单通过 | **完成**（2026-11-14：code、design 审查可合并；四道全绿；平台验证见 docs/QODER-VERIFY-M3-6.md） |
| M3.5-1 广场骨架与图文（local） | 并入变更 4（负责人先更新 PRODUCT/DATA/DESIGN）：帖子数据契约；发图文（1–9 张、浏览器内压缩、预览与排序）；手机双列瀑布流、电脑卡片网格；详情页图片轮播；城市/切片/最新最热筛选；演示帖子 | backend、frontend、qa | 发图文到看到帖子 ≤3 步；两种宽度布局像为该尺寸设计；E2E 覆盖发帖与筛选；design 审查可合并 | **完成**（2026-11-15：code 复审可合并；design 返工 2 轮后可合并；四道验收 typecheck/lint/test 1312 过 7 跳过/e2e 397 过 3 跳过 全绿） |
| M3.5-2a 统一比例与裁剪 | 并入变更 8（负责人先更新 DATA/DESIGN）：帖子 `aspect`（3:4 默认 / 1:1 / 4:3）；发帖裁剪框（拖动、缩放、复位，canvas 输出 1080 宽）；瀑布流按比例、电脑网格统一 3:4、详情直接用帖子比例，删掉旧的收窄规则；旧本机帖与演示帖补 `aspect`，演示图按新比例重裁 | frontend、backend、qa | 三种比例切换与裁剪顺手；瀑布流整齐；网格与详情无变形；旧帖与演示帖正确；design 审查可合并 | **完成**（2026-11-15：code、design 各返工 1 轮后复审可合并；四道验收 typecheck/lint/test 1348 过 7 跳过/e2e 424 过 4 跳过 全绿） |
| M3.5-2a2 文字封面与标题 | 并入变更 9（负责人先更新 DATA/DESIGN）：帖子可选 `title`（≤20 字）；纯文字帖固定 3:4 文字封面（一种中性样式、代码排版、字号随卡片宽度等比缩放），列表与详情顶部都用；发帖加标题输入；卡片与详情显示标题；DESIGN.md 写卡片统一标准；演示帖补标题 | backend、frontend、qa | 纯文字帖与图片帖同尺寸；375 与 1280 下文字封面折行一致；标题三处正确；契约测试全绿；design 审查可合并 | **完成**（2026-11-15：design 返工 1 轮后复审可合并，code 首轮可合并；四道验收 typecheck/lint/test 1361 过 7 跳过/e2e 438 过 4 跳过 全绿） |
| M3.5-2b 视频发布 | 选视频与校验（≤60 秒、≤50MB、常见格式）；展示框比例与焦点拖动（不转码）；首帧封面并可拖动选封面帧；IndexedDB 保存；契约增加视频字段；卡片视频标识与时长；详情页先用原生播放器 | frontend、backend、qa | 发视频到在广场看到并能播放全流程 E2E；超限有清楚提示；契约测试全绿 | **完成**（2026-11-16：design 返工 2 轮后可合并，code 必改项为文档登记已完成；四道验收 typecheck/lint/test 1391 过 7 跳过/e2e 466 过 4 跳过 全绿） |
| M3.5-2c 播放体验与演示视频 | M3.5-2b design D1（用户 2026-11-16 已定）：播放前显示裁好的封面帧，开始播放后按原比例完整显示、放不满处填纯黑；自制播放器：进入视口静音自动播放、点一下出声、进度与暂停、离开视口暂停、同时只播一个、减弱动效时不自动播；移动端流畅；演示视频 3–5 段（合计 ≤12MB，自制或可商用并记录来源，图片已用约 1.9MB） | frontend、qa | 手机与电脑播放流畅；E2E 覆盖自动播放与只播一个；design 审查可合并 → **视频完成** | 完成（2026-11-16，四道全绿，两份审查可合并，任务表见文首） |
| M3.5-3a 同感、收藏与帖子安全 | 同感、收藏（「我的」里能看到收藏）、分享链接（复制地址）、帖子举报（3 人自动隐藏）与拉黑入口、发帖频控与敏感词；先修 M3.5-1 遗留（reviews/code-2026-11-14-m3.5-1.md L-2）：换城市时 `clearDemoPosts` 会连带清掉对演示帖作者的拉黑，做帖子拉黑入口前必须改 | backend、frontend、qa | 互动 E2E；拉黑演示作者后换城市不丢失；code 审查可合并 | 完成（2026-11-17，四道全绿，两份审查可合并，任务表见文首） |
| M3.5-3b 评论与回复 | 一级评论 + 回复、评论数、删自己的评论、评论举报、敏感词与频控、分页加载；详情页评论区（电脑在右侧或下方，手机在下方）与输入框 | backend、frontend、qa | 评论全流程 E2E；长评论与上百条评论不撑破；design 与 code 审查可合并 | 完成（2026-11-20） |
| M3.5-3c 转成信号 | 按变更 7：详情页主按钮「转成信号」预填发起抽屉、发帖时「同时发起信号」开关、信号卡片“来自一篇帖子”可回原帖、帖子“已促成 N 个信号” | frontend、backend、qa | 从帖子到发出信号 ≤3 步；引用与计数正确；design 审查可合并 → **广场互动完成** | 完成（2026-11-21，四道全绿：单测 1605 过 10 跳过、E2E 578 过 8 跳过；任务表见文首） → **广场互动完成** |
| M3.5-4a 站点存储验证 | 后端写存储探针与 Qoder 验证清单（单文件上限、总量、视频播放与拖动、读写权限、对公开访问额度的影响）；用户在 Qoder 操作；结论写入 DECISIONS.md，并定下上传方案（直传或经函数）；**上传方案必须包含去掉视频容器元数据里的位置信息（DATA §23.1 硬约束），做不到就不开放视频上传** | backend | 验证结论有证据；上传方案定稿；用户确认 | 完成（Qoder 站点函数没有可用的对象存储 → 走后备：图片分块存数据库、视频只存本机，DATA §28.4） |
| M3.5-4b 站点帖子与图片 | sites/ 帖子、同感、收藏、举报表与路由（新迁移）、图片上传；site 模式接入；M3.5-1 遗留：`ref` 白名单加站点存储固定前缀（不放开任意地址）；给「恢复帖子前补本机访客」一个明确入口，替掉 `ensureLocalAuthor` 借 `getPost` 副作用的做法；**发帖地点接高德搜索**（2026-11-20 用户定，见 DECISIONS：只存地点名与城市、不存坐标、site 模式才可搜、发帖时提醒别选住处、转信号时用转换者位置；DATA 帖子地点契约在本轮开工前由负责人修订）；**图片走后备方案（DATA §28.4）：第一步是数据库存图探针（行大小、分块读写速度，dev 开关），site 模式图片压小（长边约 1280、单张约 300KB）**；M3.5-4a 遗留：服务端图片 EXIF/XMP 检查（DATA §28.2）、code B-2b（去敏正则对密码里的 `/`、多个 `@`） | backend、frontend、qa | 两种实现契约测试全绿；本地假后端下两个浏览器互相看到图文帖与同感；code 审查可合并；Qoder 验证清单 | **完成**（2026-11-22，Antigravity 接棒收尾：code 与 design 复审可合并，四道全绿：单测 1886 过 26 跳、E2E 593 过 9 跳；Qoder 验证清单见 docs/QODER-VERIFY-M3.5-4b.md，合并至 M3.5-4c 后统一实测） |
| M3.5-4c 站点评论、视频与转信号 | sites/ 评论与回复、转信号计数；视频在 site 模式不上传、只存本机（DATA §28.4，界面怎么表达本轮开工前定）；site 模式接入；M3.5-3c 遗留：站点信号表加原帖引用、转换记录与计数（契约改为与本机一致，DATA §27.4）、code L-1 预填一句话带进控制字符（与敏感词规整一起）、L-3 原帖被判违规时引用它的信号怎么处理、L-4 带引用信号每次读取扫全部举报；M3.5-3b 遗留：code S-2（本人在被隐藏一级评论下的回复删不掉，定入口或提示）、L-1（敏感词拆字，与 L-3a 一起）、L-3（`commentCount` 建索引）、「发送返回 not_found 且正在回复」的双访客用例 | backend、qa | 两种实现契约测试全绿；双浏览器看到视频帖与评论；code 审查可合并；Qoder 验证清单 → **广场完成** | **完成**（2026-11-22，Antigravity 接棒完成：四道全绿——单测 49 文件 1920 过 28 跳、全量 E2E 597 过 9 跳；reviews/code-2026-11-22-m3.5-4c.md 可合并；合并 Qoder 清单见 docs/QODER-VERIFY-M3.5-4bc.md） → **广场完成** |
| M4-1a 品牌、PWA 与构建收口 | PWA 完整接入（manifest + 192/512/maskable 图标 + index.html）；`/design` 仅 DEV 懒加载不进生产包；数据层导出 `CITY_RADIUS_METERS` 与 `POST_ASPECT_RATIOS` 消除前端重复定义；清理 `index.css` 闲置动画令牌；同步 `DESIGN.md §8`（3c R-2）；Playwright 产物目录按进程隔离（M2-3 遗留）；不动 `sites/` | backend、frontend、qa、code-reviewer | 生产包不含 DesignPage、含完整 manifest 与图标；code 审查可合并；四道全绿 | **完成**（2026-11-22，Antigravity 五角色团队协作完成：code 复审可合并，四道全绿——单测 49 文件 1925 过 28 跳、全量 E2E 597 过 9 跳） |
| M4-1b 本机持久化、数据健壮性与站点性能 | 本机模式刷新保留自己发的信号、回应状态、拉黑与搭子（2026-11-12 已定，严守 §9.5）；收口 3a/3b/3c/M3-3/M3-6/M3.5-1/2b 数据层审查遗留；优化站点房间与列表查库次数（M3-5 线上 2.2–3.4s 遗留）及 M2-3 `claim()` 异常防护；合并处理 Qoder 4b+4c 实测反馈 | backend、qa、code-reviewer | 本机刷新持久化单测/E2E 全绿；查库次数回归通过；code 审查可合并；四道全绿 | **完成**（2026-11-22，Antigravity 五角色团队完成：code 复审可合并，四道全绿——单测 50 文件 1942 过 28 跳、全量 E2E 599 过 9 跳） |
| M4-1c 核心玩法 UI 精修（附近/发起/回应/房间/我的） | 全站轻提示统一圆角/阴影/避让切片栏与房间头部；跨页/401/搜索/圆角焦点环/375 解除搭子遮挡/读屏播报；抽屉到期信号、置顶城市、M3-3 等待态与徽章、M2-4 骨架闪帧与对比度、M1 不可用条 | frontend、qa、design-reviewer | 375/768/1280/1440 浅深色走查无问题；design 审查可合并；四道全绿 | **完成**（2026-11-22，Antigravity 团队协作完成：design 首轮需修改→返工 1 轮复审可合并，四道全绿——单测 51 文件 1946 过 28 跳、全量 E2E 599 过 9 跳） |
| M4-1d 广场模块 UI 精修（广场/发帖/播放器/评论/转信号） | 广场 375 副标题/空态/纯文删帖文案/拉黑首条/频控等待时长/深色 `--paper` 边界/换 `gaming-2` 与最热封面错落/`?simulate=error`；发帖换比例保裁剪与防跳动/标题 20 字与表情计数/视频抽屉微调；播放器缓冲 `inert` 与 S1–S5；评论 Esc 回焦、`useMinuteNow`、恢复后 `feed.refresh()`、「同时发起信号失败补发」dev 注入点与 E2E | frontend、qa、design-reviewer | 375/1280 浅深色走查无问题；design 审查可合并；四道全绿 → **M4-1 完成** | **完成**（2026-11-22，Antigravity 团队协作完成：design 首轮需修改→返工 1 轮复审可合并，四道全绿——单测 52 文件 1951 过 28 跳、全量 E2E 606 过 10 跳） → **M4-1 完成** |
| M4-2 部署准备 | docs/DEPLOY-QODER.md 与发布检查清单（冒烟首查，来自 M2-3：数据库 `update/delete/in/gte/lte/lt` 与 `update().select()` 可用；同切片连发两条第二条 409 以确认 `UNIQUE` 生效；用带 `Origin` 头的请求看 `originOk`，被拒则填 `EXTRA_ALLOWED_HOSTS`；确认可信 IP 头后改 `TRUSTED_IP_HEADER`；排障看 `gs-db`/`gs-internal` 日志，DATA §12.6）；两种模式 pnpm build；负责人按手册在本地演练 | launch-manager、backend | 手册可照做；演练无误 | 未开始 |
| M4-3 比赛材料 | 作品介绍、演示视频分镜与旁白、提交截图、README | launch-manager | 材料齐全，评委 30 秒看懂 | 未开始 |
| M4-4 部署与冒烟 | 用户在 Qoder 按手册部署并开公开访问；qa 无痕冒烟；两位审查员终审 | qa、design-reviewer、code-reviewer | 无痕窗口打开站点链接可完整体验 → **M4 完成** | 未开始 |

## M2 前置（来自 M1 code 审查，M2 合并时缺失即否决）

- 防三角定位频控的文档冲突：ARCHITECTURE.md §4.3 要求限制同一访客短时间反复换原点，DATA.md §3 写「数据层不频控」。M2 开工时由负责人定稿（倾向：站点函数按访客 id + IP 限制短时间内不同原点数量）。
- 站点函数不信任前端：服务端重新吸附坐标、校验访客 id 格式、用服务端时钟、校验 Origin 头。
- Playwright 产物目录按进程隔离，避免多人并行跑互相清空（qa）。
- /design 页不进生产包或做路由级分割（code 审查 L-4，可延至 M4）。

## 待用户决定

- [x] 同意加入后「还缺 n 人」与人满规则 —— **已定**（2026-11-12 用户同意）：同意后减 1，减到 0 显示「人齐了」并不再接受新举手，信号保留到到期或手动结束；M3-3 做（负责人先改 DATA 契约）
- [x] 本机模式刷新后保留自己发的信号与回应状态 —— **已定**（2026-11-12 用户同意）：M4-1 做
- [x] 强调色（3 个候选见 docs/DESIGN.md）—— **已定：A 信号橙**（2026-11-06，A 本为代码默认值，零改动）

## M1 待办（承接 M0 遗留的非阻塞项）

- 文档化测试环境安装：`pnpm exec playwright install chromium webkit`（mobile E2E 用 webkit/iPhone 13）——已并入 M1 任务 #6。
- 审查员延后的低优先级项：抽屉 textarea 加 label/aria-label、SliceBar tab 键盘语义、SignalCard 倒计时随 prop 更新（→ M1 任务 #5）；Geist `preload`（→ M1 任务 #2，归负责人）；DesignPage 孤行 advisory（暂缓，M4 打磨处理）。
- 可选：验证站点密钥 `PROBE_APP_SECRET` 运行时注入未实测，如需可在站点设置填值后补测（M2 切站点实现前再做）。
- 红线提醒：正式比赛站点须 public 才能「未登录发/看信号」；发布与改访问范围前会再单独征求用户同意（M4）。M1 全程只在本地预览，不碰站点。
