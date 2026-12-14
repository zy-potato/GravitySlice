# STATUS.md — 赛后正式版里程碑与任务状态

> 由负责人维护。成员说「完成」不算完成：负责人亲自跑通对应档位验收（`pnpm typecheck && pnpm lint && pnpm test` + 按 `CLAUDE.md` 三档分级的 `pnpm test:e2e*`）全绿，并按 `CLAUDE.md`「测试与审查分级」拿到需要的审查结论后才算。
> 更新日期：2026-11-26（**里程碑按「依赖由轻到重」重排**：先做不需要 Docker 的本机功能，再做本机 Docker 后端，最后买服务器和域名上线；2026-11-26 增补广场两阶段推荐与信号实战增强 16 项拆分，新增 `V1.2-4b`、`V2.0-4`。旧编号对照见 `docs/DECISIONS.md` 2026-11-25 条目；详细产品设计见 `docs/ROADMAP.md`）

## 历史基线（比赛版封版摘要）

- **比赛版（M0–M4-1 + 线上 500 热修 + 赛前体检收口）**：**已完成并提交比赛**（最终基线提交 `2a60628`）。完整任务分解见 [docs/archive/STATUS-competition.md](archive/STATUS-competition.md)。

---

## 当前待启动小里程碑

> **插队支线 `VW-1`（2026-12-09，完成，代码 `843b6d4`，未发版）**：video-worker 手写 epoll IoReactor + C++20 协程 I/O awaiter，子进程等待真正挂起释放线程（1 线程池并发 8 个 `sleep 0.3`：约 2.6s → 0.30s），`GS_VID_IO_MODE=blocking` 免重编回滚；主线 `V-AgentReviewer` Stage 0 不受影响，恢复推进。详见下方「插队支线 · VW-1」。
>
> **当前最新进度（2026-12-08）**：在 `V1.4` 全栈发版基线（`8084ed9`，迁移 13/13）与视频功能升级（`85d4f55`）之上，进一步完成了 **C++20 `video-worker` 并发架构与无栈协程流水线升级**（`2f9ec9b`：手写 C++20 有界 `ThreadPool` + `GS_VID_WORKERS=2` + `std::counting_semaphore` 快慢通道隔离 `GS_VID_MAX_TRANSCODE=1` + 零依赖无栈协程 `Task<T>`/`scheduleOn`/`whenAll`/`spawnTask` + `RedisResultDispatcher` 独立写连接与原子 `XADD+XACK` + `S3Client` `stop_token` 中断与 `O_CLOEXEC`，零前端/HTTP/DB 改动），独立 `code-reviewer` 全项关闭终审 **`APPROVE`**（[reviews/code-video-concurrency.md](../reviews/code-video-concurrency.md)，0 高 0 中 0 低），C++20 ASan+UBSan+LSan `ctest` **8/8**（0 泄漏 0 UB）+ 真容器 ASan 集成 **5/5**、`typecheck`/`lint` 0 错 0 警、`test` **77/77（1,254 过）**、`test:api` **18/18（104 过）**、`test:e2e:api` **27/27** 全绿；**已按用户授权统一发版香港线上 `gravityslice.cn`（`api`/`realtime`/`video-worker` + 前端统一标签 `2f9ec9b`，零 DB 迁移，`Caddyfile` `1050MiB` 已重启生效，发版前真恢复备份 `gs-20261208T015656Z.dump` 与全套线上冒烟全绿，未 `git push`）**。下一步：启动 **`V-AgentReviewer`**。
>
> *(上一发版 `V1.4-6a + V1.4-6b` 结论保留：2026-12-08 统一全栈发版香港线上 `8084ed9`，迁移 13/13 与全套冒烟通过，详见 [reports/test-v1.4-6b.md](../reports/test-v1.4-6b.md)。)*

---

## 小里程碑切分（执行顺序即表格顺序）

> 原则：每个小里程碑 1 次会话内闭环；按 `CLAUDE.md`「测试与审查分级」决定审查阵容与 E2E 档位（常态跑全量单测 + 定向/冒烟 E2E；改全局底座跑 `test:e2e:local`；大版本封版/改站点跑全量 `test:e2e`）；结束即更新 `docs/HANDOFF.md` + 本地 commit。位置隐私红线与私信梯度全程不变。
> 「需要什么」一列：**本机** = 只需 `pnpm dev`；**Docker** = 本机 Docker Desktop；**服务器** = 需租服务器 / 买域名 / 开云服务（涉及付费，开工前先问用户）。

### 第一段 · V1.0–V1.1 本机产品闭环（不需要 Docker，`local` 模式）

| 小里程碑 | 范围 | 需要什么 | 审查 | 状态 |
| --- | --- | --- | --- | --- |
| **V1.0-2 账号体系与不可改引力号** | 手机号 + 邮箱注册登录与换绑、`slice_id`（`XL`/`GS` + 8 位）、靓号预留池、头像/昵称/简介、游客无损升级、7 天注销冷静期 | 本机 | code + design | **已完成**（`f3a22f6`） |
| **V1.1-1 个人主页与关注 / 粉丝 / 互关** | `/u/:sliceId`、三项计数与列表、广场「发现 / 同城 / 关注」、互关与搭子双层标识、拉黑全关系清零 | 本机 | code + design | **已完成**（`9bdcbad`） |
| **V1.1-2 互动通知与楼层直达回复** | `/messages` 新增「互动通知」（全部 / 评论与回复 / 赞与收藏 / 新增关注 筛选 + 未读红点）；新增关注就地回关、同感/收藏按帖聚合、评论、回复、帖子被转成信号；点通知直达 `/plaza/:postId?comment=:commentId` 并高亮楼层，行内快捷回复；单项免打扰；拉黑/删帖/删评联动清理通知；顺带：主页支持输入引力号精确跳转 | 本机 | code + design | **已完成**（2026-11-25） |
| **V1.1-3 文字私信（消息请求梯度）** | `/messages` 新增「私信」：陌生人只能发一条纯文字消息请求（进对方「消息请求」分组），对方回复即转为正常会话；互关与搭子直接无限制私信；忽略 / 删除 / 举报 / 拉黑；敏感词与频控；本机轮询刷新（实时推送在 `V1.2-5`，图片视频在 `V1.2-6`） | 本机 | code + design | **已完成**（2026-11-25） |
| **V1.1-4 隐私与安全中心** | 「我的 → 隐私与安全」：黑名单查看与解除拉黑（解除后可见性恢复、关系不自动恢复）；「谁能给我发消息请求」（所有人 / 仅我关注的人 / 关闭）；隐藏我的关注与粉丝列表；不允许通过昵称搜到我；同步前置「通过昵称搜索用户」（「我的 → 找人」升级）并收口 `V1.1-2`/`V1.1-3` 遗留 | 本机 | code + design | **已完成**（2026-11-25） |
| **V1.1-5 搜索** | 广场搜索：帖子标题 / 正文 / 话题；用户搜索入口联动（已在 `V1.1-4` 交付核心 `searchUsers` 与「我的」用户搜索）；附近信号只在现有距离档内按关键词 / 切片筛选，**不做全城或全网信号搜索**；搜索历史仅存本机 | 本机 | code + design | 完成 |
| **V1.1-6 草稿箱、限时编辑与创作者足迹** | 多篇草稿本机保存；已发帖 24 小时内可改文字 / 话题并标「已编辑」；帖子浏览数与「促成 N 次线下局」；「我的」组局足迹与轻量成就（无排行、无连签；成就解锁发站内「系统」通知 + 用户主动开启的本机系统横幅） | 本机 | code（仅数据层）+ design | **已完成**（2026-11-26） |
| **V1.1-6b 「我的」重组、设置中心与密码登录** | 编辑资料只留主页入口；去掉「我的 → 找人」；「我发起的」分「进行中 / 历史信号」；搭子并入组局足迹且四个数可点；提醒、账号与安全、隐私、退出、注销收进「设置」，新增外观、减弱动效、清除本机数据、关于与社区公约；引力号 + 密码 + 绑定验证码二次验证登录 | 本机 | code + design | **已完成**（2026-11-26） |
| **V1.1-7 首包瘦身与长列表** | 路由与重组件懒加载（`PostComposer` / `CropEditor` / `VideoEditor` / `PostDetailPage`），Web 首包压到 < 150KB gzip（实测界面 + 框架 147.3KB / 全口径 200.5KB）；广场 / 通知 / 评论长列表虚拟滚动；顺手预留广场长列表 `nextCursor` 加载更多与下拉刷新钩子（`P0`，`local` 仍返回 `null`） | 本机 | code | **已完成**（2026-11-26） |

### 第二段 · V1.2 本机 Docker 独立后端（`api` 模式，Docker Desktop）

> 共同要求：`docker compose up -d --wait` 一键起全部服务；后端用 TypeScript（Fastify 或 Hono，开工时在 `V1.2-1` 定）+ SQL 迁移；`HttpApi` 适配器与内存实现跑同一组契约测试；界面原则上零改动。

| 小里程碑 | 范围 | 需要什么 | 审查 | 状态 |
| --- | --- | --- | --- | --- |
| **V1.2-1 后端基座与账号会话** | `docker-compose.yml`（PostgreSQL 16 + PostGIS、Redis、RustFS、Mailpit、`api`）、`pnpm-workspace.yaml`、`server/` 骨架、纯 SQL 迁移、健康检查；账号与会话（HMAC-SHA256 + pepper 盲索引、AES-256-GCM 投递密文、`@node-rs/argon2`、Redis Lua 原子 OTP/滑窗双层锁、HttpOnly Cookie + CSRF + Bearer 预留）、`adminReservedSliceId` 仅管理员脚本/Token 可用、DB `slice_id` 不可改触发器；`HttpApi` 跑通 14 条真实容器契约、`VITE_DATA_MODE=api` 全口径首包 148.8KB gzip < 150KB | Docker | code | **已完成**（2026-11-27） |
| **V1.2-2 信号、回应与接头房间** | `ST_DWithin` + GiST、200m / 100m 双端吸附、ACID 事务替代补偿逻辑、部分唯一索引（一人一切片一信号）、Redis ZSet+Lua 滑窗防三角定位；`S1` 多人局（`need > 1`）共享临时接头房（2h 只读不沉淀）、`S2` 撤回举手与退出接头事务释放名额、`S3` 发起人续时（限 1 次）；`HttpApi` 按域拆至 `src/data/http/`；顺手收口 `code-v1.2-1` M-2/M-3/L-1/L-2 | Docker | code | **已完成**（2026-11-27） |
| **V1.2-3 广场内容、图片存储与高德地点搜索** | 帖子、评论回复、同感收藏、举报、转信号；图片预签名直传 RustFS + 服务端 Sharp 重解码去 EXIF/GPS 复检 + 480w 缩略图；`P1` 广场真游标分页与下拉换新、`P2` 负反馈（`post_feedback`）与「个性化内容推荐」开关、`P3` 线下局返图回流广场（零坐标/不未经同意暴露同行者）、`P4` 帖子卡片「附近正在约」模糊联动；**高德地点搜索服务端代理**（`GET /api/places/search` 接高德 Web 服务：关键字搜索 + 地理编码兜底、`AMAP_KEY` 仅存服务端环境变量、GCJ-02→WGS-84 + 100m 吸附、仅传搜索词与可选城市不传访客 ID/坐标/IP、未配置 Key 回退内置 68 地点；`api` 模式放开 `searchMore` 供信号选点与发帖地点共用，发帖仍只存地点名与城市、零坐标）；**`S1` 多人信号群聊界面与发送者完善**；收口 `code-v1.1-7` M-2/M-3 与 L-1~L-6、`code-v1.2-2` L-4（首包 147.48KB gzip） | Docker | code | **已完成**（2026-11-27） |
| **V1.2-4 社交、通知、私信与搜索后端** | 关注图谱与 `/u/:sliceId`、互动通知（6 类聚合 + `conversion`/`achievement` + `upTo` 标已读）、私信与陌生人 1 条请求梯度（`seq` 同毫秒全序 + 防绕过）、隐私中心与黑名单清理、`mergeGuestTx` 完整迁移；评估 `postgis:16-3.5` 无 `pg_bigm` 后以 PG16 原生 `2-gram + 1-gram` 生成列 + GIN 落地中文检索与 HMAC 游标、`P5` 评论赞 / 作者赞过 / `@互关或搭子`、`P6` 轻量 `#标签`；`HttpApi` 拆域保持 `148.17KB` gzip `< 150KB`；收口 `code-v1.1-*` 社交通知遗留、`code-v1.2-3` L-3/L-4 与 `code-v1.2-3b` L-1~L-4 | Docker | code | **已完成**（2026-11-27） |
| **V1.2-4b 广场轻量个性化推荐（阶段 1）** | 开头顺手收口 `code-v1.2-4` M-1~M-3、`P6` `PostCard` 露 `#tag` 与 `SearchPage` 传 `{ tag }`、`NotificationsPanel` 透传 `upTo` 与精简真 `api` 浏览器烟雾；`R1` 隐私合规轻量用户画像（PG + Redis，基于切片 / `#标签` / 互动 / 模糊常驻城市 / 关系，严禁精确 GPS 与性别年龄）；`R2` 四路召回（同城热门 / 偏好切片 / 二度关系 / 新帖探索）+ Redis 曝光去重 + 个性打分 + 重排打散（同作者不连出、同切片最多连 2 条、15%–20% 新帖探索），关闭开关回退全局衰减热度；`R3` 推荐区分度与零坐标自动化验证 | Docker | code | **已完成**（2026-11-28） |
| **V1.2-5 实时通道** | **C++20 实时长连接网关**（WebSocket / SSE）：接头房间、互动通知、私信毫秒级推送；断线重连 + 轮询兜底；Redis Pub/Sub 扇出（不直连业务库，并预留处罚实时踢线频道）；**一期内置表情**：16–24 个引力切片几何 SVG 行内短码 `[gs:xxx]`（覆盖约局/私信/评论，懒加载选择器不进首包，信号一句话不放大贴纸） | Docker | code + design | **已完成**（2026-11-28，契约 [v1.2-5-realtime.md](data/v1.2-5-realtime.md)，报告 [test-v1.2-5.md](../reports/test-v1.2-5.md)） |
| **V1.2-6 视频与聊天媒体** | ≤60 秒短视频上传 + **C++20 异步视频 Worker**（单并发限流转码 720p H.264/AAC + 抽帧 + 强制重封装剥离全部 GPS/容器元数据）；私信、接头房间、搭子聊天可发图片与视频（同样去元数据、频控、可举报）；**二期专属表情包**：扩展消息类型 `type: 'sticker'` 承载「切片精灵」静态/动态 WebP 贴纸（对象存储 + CDN，陌生人首条私信请求继续禁发大图贴纸） | Docker | code + design | **已完成**（2026-12-01，契约 [v1.2-6-media-stickers.md](data/v1.2-6-media-stickers.md)，报告 [test-v1.2-6.md](../reports/test-v1.2-6.md)） |
| **V1.2-7a 管理后台后端与安全加固（第 1 棒，~25% 额度）** | 契约 `docs/data/v1.2-7-admin.md` + `0007_admin.sql`（举报工单列、处罚/申诉部分唯一索引）；`trustProxy` 精细防伪造（收口 `code-v1.2-1` M-1）+ Argon2id 并发信号量（收口 `code-v1.2-1` L-3）+ `.dockerignore`；`/api/admin/**` 全套服务与路由（6 类举报聚合与详情含 `meet_message`/受控媒体读取、处置三分支、处罚与 `onCommit` `gs:rt:kick` 踢线、强制下线、申诉、靓号指派、猜口令限流）+ 无会话 `POST /api/appeals`；纯 CLI + `test:api` 闭环（不改 `src/`、不开子智能体、不跑 Playwright） | Docker | 并入 7b 终审 | **已完成**（2026-12-01，契约 [v1.2-7-admin.md](data/v1.2-7-admin.md)） |
| **V1.2-7b `/admin/` 独立入口前端、备份压测与 V1.2 封版（第 2 棒，5h 额度）** | 独立 Vite 入口 `admin/index.html` → `src/admin/**` 四模块后台 UI（主站首包 **0B 增量**，实测 `147.07KB gzip`，零 `VITE_ADMIN` 泄漏守卫）；`pnpm ops:backup`（`pg_dump` + 临时库真恢复核验）、`pnpm perf:core`（核心读写 P95 `71.88ms` / Argon2 P95 `71.26ms` / RSS `139.6MB`）、`pnpm test:rt`（200 WS + 4008/1001/4001，RSS `7.715 MiB`）；`admin.spec.ts` + 独立 `code-reviewer` 合并终审 `7a+7b` (`APPROVE`) + `V1.2` 全量 `test:e2e` 封版 | Docker | code（V1.2 封版审） | **已完成**（2026-12-02，报告 [test-v1.2-7.md](../reports/test-v1.2-7.md) / [perf-v1.2-7.md](../reports/perf-v1.2-7.md) / [perf-v1.2-7-rt.md](../reports/perf-v1.2-7-rt.md)） |

### 第三段 · V1.3 服务器与域名上线（涉及付费，每项开工前先问用户）

| 小里程碑 | 范围 | 需要什么 | 审查 | 状态 |
| --- | --- | --- | --- | --- |
| **V1.3-1 香港种子内测上线** | 域名 `gravityslice.cn` + 香港 2C2G（+2Gi Swap）+ 阿里云香港 ACR + Resend SMTP `465 TLS` + 方案 A 轻量 RustFS 经 Caddy 同域 HTTPS 预签名直传（`/gs-media/staging/*`）；`docker-compose.prod.yml` + `deploy/Caddyfile` + 日志轮转 + 零 Node `backup.sh` 每日 cron + `scripts/build-push-prod.sh` + `docs/DEPLOY.md`；仅邮箱登录开关 + 新用户邀请码原子核销；合规页（《用户服务协议》《隐私政策》含 `G2` 算法披露、注销与 `/appeal` 无会话申诉）；`G1` 主页/帖子带引力号二维码分享卡片；版本号 `1.1.0`；同步落地 `plan-v1.2-7 §6` 轻量运营三项（公告横幅、举报系统回执、违规资料重置）与 `code-v1.2-5/7` 遗留收口 | 服务器 | code（上线终审 `APPROVE`） | **已完成**（2026-12-02，契约 [v1.3-1-launch.md](data/v1.3-1-launch.md)，报告 [test-v1.3-1.md](../reports/test-v1.3-1.md)，终审 [code-v1.3-1.md](../reviews/code-v1.3-1.md)） |
| **V1.3-2 云存储、机审与可观测性** | Node + C++20 `video-worker` OSS/COS Virtual-Hosted Style + CDN 公域白名单 302 卸载（私域聊天严禁外泄）+ `local-s3` profile 与 `migrate-s3.sh`；零 SDK 阿里云 Green 2.0 / 腾讯云 TMS·IMS / 本地兜底云审与人工复审队列；零依赖深度脱敏 Sentry Envelope + `x-request-id` + 慢请求 + 同源前端报错上报 + `/api/admin/ops/health`；`R4` 脱敏推荐漏斗、`P7` 官方精选专题、DeepSeek 零 PII 辅助转信号（自动降级）；`S4` 延后；比赛版 `site` 模式退役（断言迁至 `api-smoke.spec.ts`） | 服务器 / Docker | code（对抗审修复复验通过） | **已完成**（2026-12-02，契约 [v1.3-2-ops-curation.md](data/v1.3-2-ops-curation.md)，报告 [test-v1.3-2.md](../reports/test-v1.3-2.md)，审查 [code-v1.3-2.md](../reviews/code-v1.3-2.md)） |
| **V1.3-3 账号密码直登、游客只读边界与第 7 切片「其他」** | 详案 [V1.3-PRODUCT-ITERATION.md](V1.3-PRODUCT-ITERATION.md) §4–§7、唯一契约 [v1.3-3-auth-guest-slices.md](data/v1.3-3-auth-guest-slices.md)：① 引力号+密码一步直登、已登录三步改密（旧密码+双次确认+`change_password` 验证码）与忘记密码防枚举重置；② 游客全面收紧为「只读 + 分享」（前后端 `403 auth_required` + 统一升级历史 E2E 登录 helper）；③ 新增第 7 个信号切片「其他（`other`）」（`0010` 5 表 DB 约束 + 几何图标与双色令牌）；④ 全局「发起」双选 Action Sheet（发起信号 / 发广场帖子） | 本机 + Docker | code + design | **已完成（2026-12-03）**：code + design 双审 3 项阻塞一轮关闭；`test` 1,158 过、`test:api` 73 过、`test:e2e:local` 0 败、`test:e2e:api` 17/17、`smoke` 62/62（[reports/test-v1.3-3.md](../reports/test-v1.3-3.md)） |
| **V1.3-4a 广场分区/精选频道、搜索热榜、数据大屏的契约与后端** | 唯一契约 [v1.3-4-plaza-search-metrics.md](data/v1.3-4-plaza-search-metrics.md) §1–§5、§7.1–§7.3：`0011` 迁移（`posts.category`/`featured_at`、`signals.city_id`、`admin_daily_metrics`、推荐画像与漏斗按分区）；双适配器 `category`/`featured`/`getSearchTrending`（`DataApi` 89→90）；`GET /api/search/trending`、`GET /api/admin/metrics/overview`、`PUT /api/admin/posts/:id/featured`；HLL 日活采集与 5 分钟汇总；收口 `code-v1.3-3` M-1/M-2（上线前必修）/M-3 | Docker | code | **已完成（2026-12-03）**：`code-reviewer` 0 High（Medium 2/5 与 M-1 限频前置当轮修复）；`test` 1,176 过、`test:api` 80 过、受影响 `test:e2e:local` 152 过、`test:e2e:api` 17/17、`smoke` 62/62（[reports/test-v1.3-4a.md](../reports/test-v1.3-4a.md)） |
| **V1.3-4b 首包腾挪、广场四频道与分区、`/search` 探索页（主站界面）** | 同契约 §1.1/§2/§4.5/§7.3/§7.4：先腾挪首包（`code-v1.3-3` M-4 / `code-v1.3-4a` M-6，余量 ≥3KB）；广场四频道 + 6 分区胶囊条、「引力精选」频道顶部复用 P7 专题条、发帖选分区、精选角标、接头「发篇返图」预填 `meetup`；探索页（历史/热榜/同城风向/本机联想，收口 `code-v1.2-4b` M-1）；游客设置页登录引导；顺手 `design-v1.3-3` 中 4、低 1~3 | 本机 + Docker | design（+ code 复核前端数据流） | **已完成（2026-12-03）**：api 首包 149.2→146.5KB；code 0 High、design 3 High 一轮关闭；`test` 1,183 过、全量 `test:e2e:local` 617 过、`test:e2e:api` 17/17、`smoke` 62/62（[reports/test-v1.3-4b.md](../reports/test-v1.3-4b.md)） |
| **V1.3-4c `/admin/` 数据总览与分享卡精修（界面）** | 同契约 §5.4/§6：`/admin/` 默认首页「数据总览」（指标卡 + `today/7d/30d` + 自绘 SVG + 三个分布 + 健康条）、漏斗「按分区」、帖子加精 / 取消加精（独占包 `<60KB`，`bundle-budget` 补守卫）；分享卡 Canvas 重绘（`ShareCardPayload` 改 `categoryLabel` / `coverUrl` / `avatarUrl`，二维码纠错 Q）；顺手 `code-v1.3-4b` 低 1~5 与 `design-v1.3-4b` 中/低 4 项；DeepSeek 真 Key 接通（本机 `docker-compose.yml` 透传 `GS_LLM_*` + 香港线上配置，用户 2026-12-03 同意） | 本机 + Docker | design（+ code 复核） | **已完成（2026-12-03）**：design 4 High、code 2 High 一轮关闭；`test` 1,201、`test:api` 80、`test:e2e` 本机全量（环境抖动 8 例复跑全过）、`test:e2e:api` 17/17、`smoke` 62/62；**香港已整体发版 `a18de08`→`50aee2a`**（迁移 0009–0011，冒烟通过）；线上 DeepSeek Key 待用户填写后冒烟（[reports/test-v1.3-4c.md](../reports/test-v1.3-4c.md)） |
| **V1.3-5 手机号短信登录（阿里云号码认证 · 方案 B）** | 契约 [v1.3-5-sms-login.md](data/v1.3-5-sms-login.md)：后端 `SmsSender`（`SMS_MODE=off|mock|local_code`，项目生成验证码经阿里云下发、本地哈希核验与 Redis Lua 风控复用，日志零手机号零验证码零 AccessKey）**已在 Antigravity `phone` 分支完成并真机验证、2026-12-03 合入 main**；**待做**：前端登录抽屉手机号入口适配（去掉「后续版本开通」、`unavailable` 提示、`authProviders` 与 `GS_AUTH_EMAIL_ONLY` 灰度联动）、`test:e2e:api` + `smoke`、`code-reviewer`（凭证与隐私，高风险必审）、香港发版（服务器 `.env` 由用户填阿里云 AccessKey 与签名模板） | 本机 + Docker + 服务器 | code + design | **已完成并上线手机号（2026-12-03 热修 `ac49b19` 发版后线上 `/api/config/public` 为 `["phone","email"]`，2026-12-04 核实；12 小时内零 `SMS OTP dispatch failed`）**（门禁见 [test-v1.3-5.md](../reports/test-v1.3-5.md)，审查 [code-v1.3-5.md](../reviews/code-v1.3-5.md) 复审 APPROVE） |
| **V1.3-6a 手机键盘适配 + UI 精修第①②批 + 香港发版** | 全站底部抽屉 iOS 键盘弹起错位修复（2026-12-03 用户真机截图：编辑资料抽屉顶部被顶出屏幕、按钮与键盘间大片空白）；按 [V1.3-PRODUCT-ITERATION.md](V1.3-PRODUCT-ITERATION.md) §9.4 第①批（分享卡 + 统一「发起」面板）与第②批（广场四频道与卡片 + 搜索页）精修；收口 `design-v1.3-4c` 中低遗留与 `code-v1.3-4c` L-1/L-5；不改契约与 `data-testid`，守 `<150KB` 首包；收尾发版香港 | 本机 + 服务器 | design（发版加 code 终审） | **已完成并发版香港（2026-12-04，前端 `ac09cb9`）**：R1/R2 无高项；`test` 1,216、`test:e2e` 本机 622、`test:api` 89、`test:e2e:api` 21/21（[reports/test-v1.3-6a.md](../reports/test-v1.3-6a.md)） |
| **V1.3-6b 个人主页与 `/admin/` 精修、V1.3 上线收口** | §9.4 第③批中的**个人主页**与第④批（`/admin/` 大屏）；`design-v1.3-6a` / `code-v1.3-6a` 遗留低项；**取消注册邀请码**（2026-12-04 用户定：`docker-compose.prod.yml` 的 `GS_INVITE_REQUIRED` 默认改 `false` 并重启 api，公开配置 `inviteRequired:false` 后前端自动隐藏邀请码框；开放注册前由 `code-reviewer` 核对短信 / 邮箱发码与注册的防刷限额是否足够、后台邀请码页保留不删）；V1.3 上线收口。**登录 / 改密抽屉移入 V1.4**（V1.4-1 改密全屏化、V1.4-4 登录页重设计，避免同一界面做两遍，2026-12-04 负责人定） | 本机 + 服务器 | design + code（开放注册防刷 + 发版终审） | **已完成并发版香港（`e3f9282`，2026-12-04；注册已开放、邀请码关闭）** |

### 第三段¾ · V1.4 移动端体验与账号入口重构（2026-12-04 用户真机反馈；方案与对标分析 [V1.4-UX-ITERATION.md](V1.4-UX-ITERATION.md)）

> 总原则「移动端输入三分法」：多字段表单与长文本创作改**全屏页（手机）/ 居中对话框（电脑）**、主操作在顶栏右上；评论 / 私信等短输入用「占位条 → 贴键盘输入条」；底部抽屉只留给选择 / 确认 / 操作菜单。凡改输入交互的里程碑，验收必含**用户真机矩阵**（iPhone Safari、iPhone 微信、安卓 Chrome、安卓微信），Playwright 模拟键盘只作回归。2026-12-04 用户定：先做完 V1.4 再做 `V-AgentReviewer`。

| 小里程碑 | 范围 | 需要什么 | 审查 | 状态 |
| --- | --- | --- | --- | --- |
| **V1.4-1 输入底座与账号编辑全屏化** | ① 全屏编辑外壳（手机全屏路由页 + 电脑居中对话框同一组件；顶栏取消 / 标题 / 保存，未改动或未通过校验置灰，离开有未保存确认，返回键 = 取消，进场动画后再聚焦）；② **编辑资料**迁入外壳 + **头像裁剪后立即本地预览**、保存才提交（F6）；③ **设置 / 修改密码**全屏化 + **实时校验**：规则逐条打勾、确认框即时比对一致性、本地校验通过前「获取验证码」置灰（F7）；④ 注销确认、管理员改引力号、忘记密码 / 密码登录同步迁入；⑤ 全站输入属性审计（`one-time-code`、`inputmode`、`tel/email`、`enterkeyhint`、≥16px）+ viewport `interactive-widget=resizes-content`；⑥ `DESIGN.md` 写入三分法规范 | 本机 + Docker | design 必审 + code 复核 + 真机 | **已完成（2026-12-06，待用户真机矩阵核验）**：design 0 高、code 2 高 2 中一轮闭环；`test` 1,228 过、本机 E2E 632/632 过（[test-v1.4-1.md](../reports/test-v1.4-1.md)） |
| **V1.4-2 创作与对话输入** | ① 发帖 / 编辑帖子 / 发起信号（文字与选地点步骤）改全屏撰写页（工具条贴键盘上方，电脑居中弹窗）；② 帖子评论与回复改「占位条 → 遮罩 + 贴键盘输入条」（多行自增、发送后收起）；③ 私信、接头房间整页高度绑定可视视口、输入条在 flex 列末尾；④ 选地点搜索改全屏搜索页；收尾删去不再需要的抽屉键盘补偿代码 | 本机 + Docker | design 必审 + code 复核 + 真机 | **已完成（2026-12-06，待用户真机矩阵核验）**：design 0 高、code 0 高双审可合并；`test` 1,228、本机 E2E 637、冒烟 62、`test:e2e:api` 19 全过（[test-v1.4-2.md](../reports/test-v1.4-2.md)） |
| **V1.4-3 媒体查看器与回到顶部** | ① 帖子卡片与详情的图片 / 视频可点开全屏查看器（左右滑、双指 / 双击缩放、页码、下滑 / 返回键 / Esc 关闭，URL 带查看状态；视频全屏播放记住静音；原位放大过渡，减少动效时淡入）（F4）；② 广场悬浮「回到顶部」（超过约两屏出现）+ 再点当前 Tab 回顶、在顶部再点 = 刷新，兼容 `VirtualPostFeed` 不重新请求；附近 / 搜索结果 / 通知复用（F5） | 本机 | design + code | **已完成（2026-12-07）**：design 0 高（1 中 2 低当轮闭环）、code 1 高（H-1）+ M-1/M-2/L-1 一轮复审闭环；`test` 1,231、本机全量 E2E 645、冒烟 62 全过（[test-v1.4-3.md](../reports/test-v1.4-3.md)） |
| **V1.4-4 登录页全屏重设计** | 新 `/login` 全屏路由替代登录抽屉（所有登录入口跳转并回跳原页）；手机：上品牌区 + 下「手机号登录 / 注册」主按钮、「邮箱登录 / 注册」次按钮、「密码登录」文字链、协议勾选；电脑：左品牌叙事（仅演示 / 聚合文案，零真实坐标与真实用户）+ 右登录卡片；先出 2～3 个方向静态稿由用户选定再实现；本轮游客入口降为页底次级文字链「先逛逛」（V1.4-5 删除）（F3） | 本机 + Docker | design 必审 + code 复核 | **已完成并上线香港（2026-12-07，方案 A 轨道刻度）**：design 0 高（4 中 2 低当轮闭环）、code H-1/H-2 + M-1/M-2/L-1/L-2 一轮复审闭环；`test` 1,237、本机 E2E 655、冒烟 62、`test:e2e:api` 19 全过（[test-v1.4-4.md](../reports/test-v1.4-4.md)） |
| **V1.4-5 取消游客访问** | 前端路由守卫（除 `/login`、法律页、申诉页及 D1 定下的分享落地外全部需登录）；后端业务接口统一要求正式账号会话（游客票据退役）；分享落地单帖只读预览（D1）；存量游客登录时提示并入、未并入 30 天后清理（D2）；仅 `local` 构建提供「本机演示账号」一键登录（D3）；E2E 夹具从「游客进入」迁到登录态夹具（约 16 个 spec）；`PRODUCT.md` / `DATA.md` 改写游客相关口径（F2）。D1～D4 已定（2026-12-04） | 本机 + Docker + 服务器 | **高风险**：code 必审 + design | **已完成并全栈发版香港（2026-12-07，`90a67ee`）**：code 0 高（4 中 3 低）、design 0 高（2 中 4 低）双审放行；`test` 1,240、`test:api` 99、`test:e2e:local` 655、`smoke` 62、`test:e2e:api` 21 全过；线上迁移 `0012` 与冒烟全绿（[test-v1.4-5.md](../reports/test-v1.4-5.md)，契约 [v1.4-5-no-guest.md](data/v1.4-5-no-guest.md)） |
| **V1.4-6a 安全防刷收口、D1 落地页精修、搭子数与发帖 `@` 提及后端** | 契约 [v1.4-6-polish-and-mentions.md](data/v1.4-6-polish-and-mentions.md)：`A1`（`code-v1.4-5` M-1～M-4 + L-1/L-3）；`A2`（`design-v1.4-5` M-1～M-2 + L-1～L-4）；`C5`（`code-v1.3-6b-register` 冷却/日帽/跨入口/并发注册防刷细项）；`C2`（个人主页 `buddyCount`，他人随「隐藏关注与粉丝列表」一并隐藏且不开放列表）；`D2` 后端与迁移 `0013`（`post_mentions` 表、仅 `@` 互关或搭子、`kind='mention' AND comment_id IS NULL` 通知与帖子只读展示） | 本机 + Docker | **高风险**：code 必审 | **已完成并随 6b 统一发版香港（2026-12-08，`8084ed9`）**：code 0 高（4 中 2 低已于 6b 清零）；`test` 1,244、`test:api` 103、`smoke` 62、`test:e2e:api` 23 全过；线上迁移 `0013` 已应用（[test-v1.4-6a.md](../reports/test-v1.4-6a.md)） |
| **V1.4-6b 广场/评论/主页对标体验前端与 V1.4 封版** | 同契约：`B1` 发帖输入防抖自动存草稿、`B2` 评论楼中楼收起回复、`B3` 下拉刷新抽象复用至附近/消息、`B4` 评论输入框键入 `@` 自动联想过滤、`C1` 长按帖子快捷菜单、`C3` 广场顶部「N 条新帖」胶囊、`C4` 自己个人主页「帖子/收藏」双 Tab 吸顶、`D1` 帖子卡片非媒体区双击点赞（零看图延迟）、`D2` 发帖/编辑 `@` 提及前端交互；收口 `code-v1.4-6a` M-1～M-4/L-1～L-2；V1.4 封版全量 `test:e2e` | 本机 + Docker | design 必审 + code 复核 | **已完成并全栈发版香港（2026-12-08，`8084ed9`，V1.4 封版）**：code 0 高（5 中 2 低当轮修清）、design H-1/H-2 与 M-1～M-4 一轮复审放行；`test` 1,250、`test:api` 103、全量 `test:e2e` 667 过、`smoke` 62、`test:e2e:api` 25；线上备份 `gs-20261207T160922Z.dump`（`restore_check ok`）、迁移 `0013` 与冒烟全绿（[test-v1.4-6b.md](../reports/test-v1.4-6b.md)） |

### 插队支线 · VW-1 video-worker epoll IoReactor + C++20 协程 I/O awaiter（2026-12-09，Claude Code；主线 `V-AgentReviewer` Stage 0 暂停，不受影响）

| 小里程碑 | 范围 | 需要什么 | 审查 | 状态 |
| --- | --- | --- | --- | --- |
| **VW-1** | 契约 [docs/data/vw-1-io-reactor.md](data/vw-1-io-reactor.md)：新增 `src/io_reactor.{hpp,cpp}`（epoll + eventfd + 单 jthread + deadline 有序集合，LT+ONESHOT，四路原子 CAS 只唤醒一次，恢复投回线程池）；`runProcessAsync`（管道 + pidfd 共等，ENOSYS 降级，语义与同步版一致）；`worker.cpp` 经 `runChild` 接入，`GS_VID_IO_MODE=reactor\|blocking` 回滚开关；对外零协议变化 | 本机 Docker | code（高风险：并发） | **完成**（代码 `843b6d4`；本机验证，未发版） |

| 任务 | 负责人 | 目录 | 产出 | 验收 | 状态 |
| --- | --- | --- | --- | --- | --- |
| T1 | 主会话（档位：**高风险·并发**） | `server/video-worker/**`、两份 compose 一行透传 | IoReactor、runProcessAsync、worker 接入、config、10 套 ctest、`io_bench` | Release/ASan ctest 10/10、真容器 ASan 集成 5/5、compose `io_mode=reactor` + SIGTERM 优雅退出 | 已完成 |
| R1 | code-reviewer（Opus） | `reviews/code-vw-1-io-reactor.md` | 十条不变量 + 测试清单对抗审查 | — | **通过（APPROVE）**：0 高 1 中 6 低；M-1（登记前/中取消竞态未覆盖）与 L-1/L-5（契约注释）、L-6（超时上界 300→500ms）当轮顺手修；L-2～L-4 记入遗留小项 |

### 第三段半 · V-AgentReviewer 独立 Agent 项目（2026-12-03 用户定：从 V1.3 单列，V1.3 收口后启动）

> **2026-12-10 进度与新顺序（用户拍板，见 DECISIONS）**：运行时选自研（A），P2 级联改「任一信号升级」，P4 插入 Stage 0.5。执行顺序：
>
> | 步骤 | 内容 | 状态 |
> | --- | --- | --- |
> | Stage 0 ① | Jev / Xing 摸底 | 测试 key 已打通，9 条明显样本全对；正式 key 渠道待定（P8） |
> | Stage 0 ② | 两项前置数据遗留 | ✅ 12-08 已发版 |
> | 运行时 spike | 自研 vs LangGraph.js | ✅ 选 A |
> | Stage 0.5-1 | 回写设计文档；策略手册 v1；标注规范；金标 schema 与首批候选（只用合成或改写样本，零真实用户数据）→ 用户确认红线口径 | ✅ 12-10：`policy-v1.0` 七类红线（用户收窄口径，见 DECISIONS）；67 条候选（违规 34 / 放行 33）通过 schema 校验 |
> | Stage 0.5-2 | 金标扩到约 150 条（每类违规 ≥ 10 条）；按 `policy-v1.0` 补齐 Jev 问题集（P3）；写金标校验单测；跑规则 / 云审 / Jev / 二轮消融 → `reports/agent-eval-v0.md` | ✅ 12-10：金标 153 条（违规 82 / 干净 71）经用户抽查后**冻结为 `gold-v0.jsonl`**；`policy.ts` + P3；二轮用官方 DeepSeek；A 组接上腾讯云 TMS。结论：C（Jev + DeepSeek）零漏判、误杀 1/71；云审漏判 67.1%，并把个人留号判为 `Ad`（[报告](../reports/agent-eval-v0.md)） |
> | **Stage 0 ③** | 据评测报告写正式契约 `docs/data/v-agent-reviewer.md` | ✅ **v1.3 已冻结（12-10）**：C 形态级联 + 合并规则 R1–R11 + R5b（用 v0 数据回放，0/82 漏判、1/71 误杀）、`thr-v0.1`、四档开关加健康门控、运行失败进死信、`canUnhide`、副作用同事务；`code-reviewer` 审查加复审已过（[审查](../reviews/code-v-agent-reviewer-contract.md)）。**用户定：云审只审图片，文本含 Q6 全部交给 Agent**；线上核对结果为 `local`，从未启用云审 |
> | Stage 1 第 0 步 | `policy-v1.1` 新增 Q6 三类（用户确认 Q11–Q13）、`gold-v0.1` 补 60 条、重跑 C 组 | ✅ 12-10：C 组 213 条零漏判、零误杀、零失败，原 153 条门禁 0/82、0/71、0（[报告](../reports/agent-eval-v0.1.md)）；L1 换成百炼 `decision-model`（P8 用户定）；`code-reviewer` 审查（高 2）、返工一轮后复审通过（[审查](../reviews/code-agent-q6-policy-v1.1.md)） |
> | Stage 1 第 1–14 步 | **在独立仓库 `aegis-reviewer` 完成核心**：L0、sanitize、`mergeRoute`、`GraphRuntime`、`audit-1`/`brief-1`/`ask-1` 三张图、只读工具端口、录制回放、一致性套件与宿主接入指南 | ✅ 12-14 已打标签 `core-v0.1.0`（`75c47ed`，契约 `v1.3.17` 冻结） |
> | Stage 2 Step 1 | 依赖接入（`link:../../aegis-reviewer`）、移除旧 `server/src/agent/` 与 4 个旧单测、`esbuild --alias` 打包与产物启动验收 | ✅ 12-14：`dist/index.mjs` 零外部 `aegis-reviewer` 导入、`node dist/index.mjs --check-agent-bootstrap` 三图注册 + `assertResumable()` 通过；清理空实验库 `gs_agent_spike` |
> | Stage 2 Step 2 | 幂等迁移 `0014_agent.sql`（5 张 `agent_*` 表 + 索引 + `pgcrypto` + 5 个 `v_agent_*` 脱敏视图 + 只读角色 `gs_agent_ro`）、`config.ts` / `app.ts` Pino redact / `sentry.ts` / `helpers.ts` 更新与真 PG 权限边界测试 | ✅ 12-14：`code-reviewer` 复审 `APPROVE`（[审查](../reviews/code-agent-stage2-step2.md)，2 高 3 中一轮修清）；`typecheck`/`lint` 0 错、`test` 79/79（1,261 过）、`test:api` 19/19（109 过，含 `agent-schema` 5/5）、`smoke` 62/62、`server build` 与 `--check-agent-bootstrap` 通过 |
> | Stage 2 Step 3 | PostgreSQL 16.10 版 `server/src/agent/pgRunStore.ts`（原子 `claim`、无锁预检 + 末尾原子 fencing `commit` + `clock_timestamp()` 续期、`PgTx` 句柄失效守卫、`release`/`relinquish`/`resume` CAS、PG 16.10 五层超时护栏 + `pool.ts` TCP `keepAlive`）与 `tests/api/agent-runstore.api.test.ts` | ✅ 12-14：`code-reviewer` 初审 `APPROVE`（[审查](../reviews/code-agent-stage2-step3.md)，0 高，M-1/M-2/L-1/L-3 当轮顺手加固）；`typecheck`/`lint` 0 错、`test` 79/79（1,261 过）、`test:api` 20/20（135 过，含 `agent-runstore` 26/26 = 17 条一致性 + 8 条 PG 16 边界 + 1 计数守卫）、`smoke` 62/62、`server build` 与 `--check-agent-bootstrap` 通过 |
> | Stage 2 Step 4 | 宿主端口（`ReadonlyToolPort` 独立 `gs_agent_ro` 池 `idleInTransactionSessionTimeoutMs: 0` + 事务内 `SET LOCAL` 盐查 5 脱敏视图 + 聚合 service、`AuditHost` / `BriefHost` / `AskHost` 同 `PgTx` 原子副作用与 `AbortSignal` 取消、共享 `canUnhide`、`0015_agent_proposals_slot.sql` 收口 `Step2 M-4`）与云审只审图片/文本交 Agent 分工（`agentCovering()` 心跳与 lag 门控） | ✅ 12-14：`code-reviewer` 复审 `APPROVE`（[审查](../reviews/code-agent-stage2-step4.md)，H-1 Unicode 码位截断与 M-1/M-2/L-1/L-3/L-4 一轮全收口）；`typecheck`/`lint` 0 错、`test` 79/79（1,261 过）、`test:api` 21/21（143 过 / 1 跳，含 `agent-hosts` 8/8）、`smoke` 62/62、`server build` 与 `--check-agent-bootstrap` 通过 |
> | Stage 2 Step 5 | 发布链路非阻塞投递（`auditEnqueue.ts` 接入发帖/编辑/评论/发信号 `onCommit`，`auditRunId` 幂等、`off` 不建运行）与 Redis Streams 消费组 worker（`auditWorker.ts` / `wiring.ts` / 独立入口 `agent-worker.ts`；动作表、`UNREGISTERED_MAX_DELIVERIES=3`、按版本节流告警、`dead_letter_failed` 即时告警、并发 `<= 2 * GS_AGENT_JEV_CONCURRENCY`、30s 心跳 `gs:agent:heartbeat`、5 分钟含 `auto_hidden` 与防饥饿 `listReclaimablePartitioned` 兜底扫描） | ✅ 12-14：`code-reviewer` 复审 `APPROVE`（[审查](../reviews/code-agent-stage2-step5.md)，H-1 兜底扫描防未注册版本积压饥饿与 M-1/M-2/L-1/L-2 一轮全收口）；`typecheck`/`lint` 0 错、`test` 79/79（1,261 过）、`test:api` 22/22（151 过 / 1 跳，含 `agent-worker` 8/8）、`smoke` 62/62、`server build`（`index.mjs` + `agent-worker.mjs`）与双产物 `--check-agent-bootstrap` 通过 |
> | Stage 2 Step 6 | `/api/admin/agent/*` 管理接口（提案列表/详情/两阶段裁决、运行键集分页/步骤详情/单快照录制 JSONL 导出、`brief`/`ask`/`copilot` 触发、熔断查询与咨询锁复位、健康快照）、SSE 实时事件流（单共享 Pub/Sub + `preClose` 优雅停机 + 零原文/PII 投影）与 `0016_agent_recording_json.sql`（录制三列 `json` 保键序） | ✅ 12-14（**Stage 2 全 6 步完工**）：`code-reviewer` 复审 `APPROVE`（[审查](../reviews/code-agent-stage2-step6.md)，2 高 4 中 3 低一轮全清）；`typecheck`/`lint` 0 错、`test` 79/79（1,261 过）、`test:api` 23/23（160 过 / 1 跳，含 `agent-admin` 9/9）、`smoke` 62/62、`server build` 与双产物 `--check-agent-bootstrap` 通过 |
> | Stage 3 | `/admin/` 独立入口「Agent 审核与运维」工作台前端（`src/admin/agentLib.ts` / `agentClient.ts` / `AgentWorkbenchPage.tsx` 与 5 子组件：提案队列高优置顶与两阶段人工裁决/多提案选择批准/备注、`brief` 简报与 `ask` 运维问答、运行键集翻页/步骤轨迹/Header 鉴权 JSONL 录制下载、方案 B 熔断状态与手动复位、健康指标条、`fetch ReadableStream + X-GS-Admin-Token` 头 SSE 实时流）、单测 `agent-admin-ui.test.ts` 与真后端 E2E `tests/e2e/api/agent-admin.spec.ts` | ✅ 12-14（**Stage 3 完工**）：独立 `design-reviewer`（[审查](../reviews/design-agent-stage3.md)，2 高 4 中 3 低全闭环）与 `code-reviewer`（[审查](../reviews/code-agent-stage3.md)，3 高 3 中 3 低全闭环）双复审 `APPROVE`；主站首包 0B 增量（`149.54KB < 150KB`、`adminFirst 88.70KB < 100KB`、`adminExclusive 15.84KB + AgentWorkbenchPage 20.18KB < 60KB`）；`typecheck`/`lint` 0 错、`test` 80/80（1,269 过）、`test:api` 23/23（160 过 / 1 跳）、`test:e2e:api` 28/28（含 `agent-admin.spec.ts` 1/1）、`smoke` 62/62 全绿 |
>
> **Stage 2 遗留小项（来源 `reviews/code-agent-stage2-step2~5.md`，后续按需收口）**：
> - ~~`Step2 M-4`~~：**已于 Step 4 收口**（核对 `briefPrompts.ts` 允许同 `kind` 多提案，新增 `0015_agent_proposals_slot.sql` 补 `slot` 列并演进为 `(run_id, kind, slot)`）；
> - ~~`Step3 L-2`~~：**已于 Step 4/5 彻底收口**（`createAgentReadonlyPool` 传 `idleInTransactionSessionTimeoutMs: 0`，`wiring.ts` 为 `PgRunStore` 装配独立 2 槽 `cancelPool`）；
> - `Step2 L-1`：`v_agent_author_compliance` 按 `author_ref` 查询受限于运行时加盐 HMAC 需扫 `users` 全表，后续随用户量增长需监控 2C2G 耗时；另若人工 `confirm` 未来引入物理删除而非 `auto_hidden`，需补独立归档字段避免 `rejected_content_30d` 漏计；
> - `Step2 L-2（极微小边角）`：`server/src/observability/sentry.ts` 的 `CONN_CRED_RE` 未来若需兼容无用户名连接串（`redis://:pass@host`），可将 `[^:\s/@]+` 放宽为 `*`；
> - `Step4 M-3`：`ReadonlyToolPort` 复用 5 个既有聚合 service（`get_overview`/`get_funnel`/`get_trending`/`opsService`/`adminService`）当前在调用前后校验 `AbortSignal`，后续可按需将 `signal` 下推至这些 service 的底层查询；
> - ~~`Step4 L-2（Step 6 必守契约）`~~：**已于 Step 6 严格落地并经对抗审查与并发静态用例验证**（先 `runtime.resume()` CAS 再落 `decision_note` + `xaddRun`，绝不在 `execute` 前修改 `agent_proposals.status`）。
>
> **契约遗留小项（Stage 1/2 顺手修，来源 `reviews/code-v-agent-reviewer-contract.md` 复审节）**：
> - ① 帖子隐藏后、等待人工期间被作者编辑，会一直保持隐藏；新版本的审核结论要能触发 `canUnhide`；
> - ② Agent 长时间宕机后，接管期间已发布的内容由兜底扫描补审，要补 lag 告警阈值的运维说明；
> - ③ shadow 模式下的死信只记录、不出提案卡，这一点要写进 §7.4；
> - ④ §8.3 与 §9.1 对「前四个工具走 service 而不是只读角色」的说法要统一；
> - ⑤ 个人资料文本（昵称、简介）是否作为第 4 种表面纳入 Agent（契约 §11 遗留项）；
> - ⑥ 线上本地 `ad_contact` 会隐藏个人留号的帖子，与 Q4 冲突；Agent 接管前，是否先单独放宽，待用户择机决定。
>
> **第 0 步遗留小项（来源 `reviews/code-agent-q6-policy-v1.1.md`，Stage 1 顺手修）**：
> - ⑦ 评测的提示词指纹不含模型 ID：换模型时要加 `--force`，或者把 `GS_JEV_MODEL`、`GS_LLM_MODEL` 并入指纹（契约 §10「换模型必须重跑」）；
> - ⑧ 易误杀测试偏乐观：gold-v1 的留出测试集要由另一个人另起，不看定义；
> - ⑨ L0 补 Q6 规则：约架黑话（`b-009` 决策模型判 `safe`）、血腥描写、先付款私下转账；
> - ⑩ 命名：第 4 步把 `JevProvider` 改名为 `SystemOneProvider`，环境变量 `GS_DECISION_*` 兼容旧的 `GS_JEV_*`；
> - ⑪ ~~独立仓库 `aegis-reviewer` 未同步~~：12-10 已同步（`3f91844`），主线定为 `aegis-reviewer`；
> - ⑫ 线上启用百炼前，要在《隐私政策》里写明公开文本发送至阿里云百炼（中国内地）。

| 小里程碑 | 范围 | 需要什么 | 审查 | 状态 |
| --- | --- | --- | --- | --- |
| **V-AgentReviewer 后台运维与内容审计 Agent（秋招核心 Agent 项目，原 `V1.3-5`）** | 设计方案 [V-AGENT-REVIEWER.md](V-AGENT-REVIEWER.md)；独立生产级 Agent 里程碑（由原 §1.2 升级）：自研轻量 ReAct/Plan-and-Execute Tool-Calling Runtime（`aegis-reviewer@core-v0.1.0`）、只读脱敏工具集（`gs_agent_ro` + 5 视图 + 聚合 service）、UGC 间接 Prompt Injection 防御与零 PII 沙箱、`/admin/` Header SSE 实时推理流、Human-in-the-Loop 结构化审批提案（绝不自动删帖封号）、`agent_sessions`/`agent_runs`/`agent_steps` 持久化审计与 JSONL 回放、自动化 Eval 评测集与 `/admin/` 独立工作台 | 本机 + Docker | code + design | **Stage 1–3 本机全栈闭环已完成（2026-12-14，待用户授权锁标签与线上灰度）** |

### 第四段 · V2.0 多端原生化

| 小里程碑 | 范围 | 状态 |
| --- | --- | --- |
| **V2.0-1 Monorepo 共享核心抽离** | `src/data/`、`src/lib/`、`src/demo/` 与设计令牌抽为 `packages/core`，保留 `platform-guard` 守护 | 未开始 |
| **V2.0-2 原生 App（React Native / Expo）** | iOS & Android、`S5` 离线系统 Push（APNs / FCM / 国内厂商通道，覆盖举手 / 同意 / 接头消息 / 搭子信号）、原生相机相册、Apple Sign In、App 备案 | 未开始 |
| **V2.0-3 微信小程序与冷启动工具** | 微信一键登录 + `S5` 订阅消息（举手 / 同意 / 接头 / 评论）、公众号与微信群分享回流、校园/园区密度运营 | 未开始 |
| **V2.0-4 规模化推荐升级（阶段 2，万级 DAU 触发）** | `R5` `pgvector` 语义向量召回 + ItemCF/Swing 协同过滤；`R6` 轻量精排模型（LightGBM）与 A/B 灰度实验（北极星：次周留存 + 转信号/促成线下局转化率，而非纯停留时长） | 未开始 |

### 第五段 · VX 商业主体资质与国内正式上线（原 `V1.3-3`，具备企业主体与备案条件后随时启动）

| 小里程碑 | 范围 | 需要什么 | 审查 | 状态 |
| --- | --- | --- | --- | --- |
| **VX 国内企业主体备案迁移、国内短信与微信公众号登录** | 企业主体资质、ICP 备案与公安联网备案；同一套 Docker 镜像迁回国内云节点；接入国内短信验证码适配器（阿里云/腾讯云短信）；微信公众号/开放平台扫码登录（企业认证后）；实名与未成年人合规 | 企业资质 + 备案 + 服务器 | code + design | 待资质就绪后启动 |


#### V1.3-6b 任务表（档位：**高风险**——开放注册（账号凭证防刷）+ 香港发版；`code-reviewer` 必审（开放注册防刷 + 发版终审），界面精修 `design-reviewer` 并审；外壳「发起」面板定位属全局底座，收尾跑完整全量 `pnpm test:e2e`；**不碰**登录 / 改密 / 编辑资料抽屉（移入 V1.4）、不做个人主页 Tab 吸顶（V1.4-6 候选））

| 编号 | 负责 | 目录 | 产出 | 验收命令 | 状态 |
| --- | --- | --- | --- | --- | --- |
| T0 | 主会话 | `docs/**`、`docker-compose.prod.yml` | 本表、`DECISIONS.md`（含「先 V1.4 后 Agent」）；`GS_INVITE_REQUIRED` 生产默认 `true`→`false` | — | 已完成 |
| T1 | frontend-engineer（Opus）A | `src/app/profile/**`、`src/app/me/MePage.tsx`、`src/app/shell/**`、`src/components/**`、`src/styles/**` | 第③批个人主页精修；`design-v1.3-6a` L-1（键盘开合抽屉 `bottom` 过渡）/ L-4（电脑宽度「发起」面板贴近左栏触发按钮）/ L-5（横屏键盘）；`code-v1.3-6a` L-3/L-4（rAF 与定时器卸载清理、分享卡关闭释放画布） | `pnpm typecheck && pnpm lint` + 受影响 vitest / E2E | **已完成**（`test` 1,216 过；受影响 E2E 130 过 6 跳；首包 146.68KB；电脑宽度「发起」改锚定左栏弹出；见 `reports/dev-v1.3-6b-A.md`；L-1/L-5 待 iOS 真机） |
| T2 | frontend-engineer（Opus）B | `src/admin/**` | 第④批 `/admin/` 大屏与各页精修；`code-v1.3-6a` L-1（`formatCompactCount` 进位升「亿」）/ L-2（testId 挂纯数字节点） | 同上 + `VITE_DATA_MODE=api pnpm build`（后台独占包 `<60KB`） | **已完成**（`test` 1,223 过；admin 包约 15.3KB；`admin.spec` 1 过；新增 `AdminPageHeader` / `AdminStates`、趋势图逐日读数、`ConfirmDialog` 焦点修复；见 `reports/dev-v1.3-6b-B.md`） |
| R1 | code-reviewer（Opus） | `reviews/code-v1.3-6b-register.md` | 开放注册防刷核对：短信 / 邮箱发码、注册、找回密码限额与 `inviteRequired:false` 路径 | — | **已完成：修完高项后可开放**（H-1 邮箱无单 IP 限额与全站日帽；M-1～M-4、L-1～L-3） |
| B1 | backend-engineer（Opus） | `server/**`、`tests/api/**`（负责人授权）、compose env 行 | H-1 邮箱唯一外发出口 + `GS_EMAIL_IP_HOURLY_LIMIT`=20 / `GS_EMAIL_DAILY_CAP`=90；`ipBucket`（IPv6 /64）；M-3 `GS_REGISTER_IP_DAILY_LIMIT`=10；M-2 `GS_SMS_DAILY_CAP` 500→200 + 80% warn；L-3 用例 | `pnpm test:api`（隔离短信变量） | **已完成**（`test:api` 97 过 1 跳；新增 `register-abuse.api.test.ts` 8 例；`upgradeGuestAccount` 同计注册额度防游客升级绕过）；**R1 复审通过，H-1 关闭，可开放注册** |
| T3 | qa-engineer（Sonnet）起稿 → 主会话收尾 | `tests/**`、`reports/test-v1.3-6b.md` | 受影响 E2E 回归 + 主页 / 后台各 1 条主流程；`inviteRequired:false` 注册无邀请码框 | 受影响 spec | **已完成**（`v136-ui.spec.ts` 新增；全量门禁：`test` 1,223 过、`test:api` 97 过、`test:e2e:local` 626 过 18 跳、`test:e2e:api` 19 过 2 跳；修 2 处测试脆弱点：WebKit 点击不获焦、仅邮箱时登录 Tab 竞态 → `chooseAuthProvider`；见 `reports/test-v1.3-6b.md`） |
| R2 | design-reviewer（Opus） | `reviews/design-v1.3-6b.md` | 个人主页 + 后台观感 / 无障碍 / 375 与 1280 | — | **通过（无高项）**；中 2（触屏读数复位、漏斗表格键盘滚动）成员 B 已修；低 8 记入遗留小项 |
| R3 | code-reviewer（Opus） | `reviews/code-v1.3-6b.md` | 发版终审 | — | **可发版（无高项）**；M-1（「发起」面板 ref 清理被 vaul 丢弃致监听泄漏）成员 A 已修（卸载函数存 ref，负责人看过 diff）；L-1～L-4 记入遗留；发版须核对线上 `.env` 是否写死 `GS_INVITE_REQUIRED=true` / `GS_SMS_DAILY_CAP=500` |
| T4 | 主会话 | 服务器 | 香港发版 + 关闭邀请码（须用户同意） | 冒烟 + `/api/config/public` `inviteRequired:false` | **已完成（2026-12-04，用户「统一发版」）**：api / realtime / video-worker + 前端统一 `e3f9282`，无迁移；线上 `.env` 已是 `GS_INVITE_REQUIRED=false`、未覆盖日帽；发版前备份 `gs-20261204T075831Z.dump`（`restore_check ok`）、前端 `dist-pre-e3f9282`、编排 `docker-compose.prod.yml.bak-ac49b19`；冒烟 health ok、公开配置 `inviteRequired:false`、6 页面 200、index / admin 入口与本机 dist 一致、`/gs-media/` 403、rustfs digest 未变、api 日志零 error 零 PII 零坐标 |

#### V1.3-6a 任务表（档位：**常规偏高**——纯界面 + 全局抽屉底座 + 香港发版；`design-reviewer` 必审，发版前 `code-reviewer` 终审；收尾跑完整全量 `pnpm test:e2e`；后端遗留安全小项本轮不并入（2026-12-03 用户定））

| 编号 | 负责 | 目录 | 产出 | 验收命令 | 状态 |
| --- | --- | --- | --- | --- | --- |
| T0 | 主会话 | `docs/**` | V1.3-6 拆 6a/6b、本表、`DECISIONS.md` | — | 已完成 |
| T1 | frontend-engineer（Opus）A | `src/components/**`（抽屉底座）、各抽屉所在 `src/app/**` | 全站底部抽屉手机键盘适配：键盘弹起时抽屉贴合可视区（标题与首个输入框可见、底栏紧贴键盘、无空白），聚焦字段滚入内部滚动区 | `pnpm typecheck && pnpm lint && pnpm test` + 受影响 E2E | 已完成（`SheetRoot` + `useKeyboardInset` 替代 vaul `repositionInputs`，全站 15 处 Root 迁移；页面级输入条 `.kb-dock`；见 `reports/dev-v1.3-6a-A.md`） |
| T2 | frontend-engineer（Opus）A | `src/components/ShareCardSheet.tsx`、`src/lib/shareCard.ts`（负责人授权：仅绘制代码，不碰数据）、`src/app/shell/**` | 第①批：分享卡精修（深色预览与导出一致、`wrapLines` 避头尾、关闭键 44px 与 `aria-label`）+ 统一「发起」双选面板 | 同上 + `VITE_DATA_MODE=api pnpm build` | 已完成（`shareCard.ts` 未改，绘制在 `ShareCardSheet.tsx`；「发起」副标题改「最长 2 小时自动消失」负责人确认） |
| T3 | frontend-engineer（Opus）B | `src/app/plaza/**`、`src/app/search/**` | 第②批：广场四频道与卡片 + 搜索探索页精修 | 同上 | 已完成（见 `reports/dev-v1.3-6a-B.md`） |
| T4 | frontend-engineer（Opus）B | `src/admin/**`、`src/app/me/PrivacySettingsPage.tsx`、`docs/DESIGN.md` | `design-v1.3-4c` 中 3/7/6 余项与低项（指标卡「万」缩写、漏斗区间按钮选中态、DESIGN §1.2 后台图表例外、隐私页登录抽屉文案通用） | 同上 | 已完成（首包 146.68KB gzip） |
| T5 | qa-engineer（Sonnet） | `tests/**`、`reports/test-v1.3-6a.md` | 抽屉键盘适配回归（模拟 `visualViewport` 收缩）+ 1 条主流程 E2E | 受影响 spec | 已完成（`sheet-keyboard.spec.ts` 5 过：资料编辑 / 发起 / 评论条 `.kb-dock` / 阈值 / 桌面不回归） |
| T6 | 主会话 | `scripts/**` | `build-push-prod.sh` 脏工作树拒绝构建（`--allow-dirty`）、`rsync --delete dist/` 隔一版清旧分块 | `bash -n` | 已完成（只拦构建相关路径的未提交改动，外部工具生成物不拦；DEPLOY §2.2/§8 同步） |
| R1 | design-reviewer（Opus） | `reviews/design-v1.3-6a.md` | 观感 / 键盘交互 / 无障碍 / 375 与 1280 | — | **通过**（无高项）；中 M-1（Home 条 iPhone 上键盘弹起时抽屉主按钮零间距贴键盘）与低 L-2/L-3 本轮顺手修；L-1/L-4/L-5 记入遗留小项 |
| R2 | code-reviewer（Opus） | `reviews/code-v1.3-6a.md` | 发版终审：契约零变化、首包、发版脚本（连带已提交未发版热修 `ac49b19`） | — | **通过**（无高项）；M-1（脏树守卫漏 `admin`/`pnpm-workspace.yaml`/`.dockerignore`）与 M-2（dist rsync 改 `--no-times` 且仅 web 构建时打印，防 `find -mtime +7` 误删在用分块）负责人顺手修；L-1~L-4 记入遗留小项 |
| T7 | 主会话 | 服务器 | 香港发版（`DEPLOY.md` §8，无迁移） | 冒烟 | **已完成（2026-12-04，用户同意）**：线上镜像已是热修 `ac49b19`、本轮无 `server/` 改动，故**只发前端** `ac09cb9`（`GS_IMAGE_TAG` 不变）；备份 `dist-ac49b19`；`rsync -rz --no-times` 202 文件，无 >7 天旧分块；冒烟 health ok、6 页面 200、新分块 200、`/gs-media/` 403、api 日志零 error 零 PII |

#### V1.3-5 任务表（档位：**高风险**——凭证、防枚举、短信轰炸频控、日志脱敏 + 香港发版；`code-reviewer` 必审；界面改动小（一条提示 + 一行签名），不派 `design-reviewer`）

| 编号 | 负责 | 目录 | 产出 | 验收命令 | 状态 |
| --- | --- | --- | --- | --- | --- |
| T1 | 主会话（§5.1 连贯开发） | `server/src/{routes/auth,services/account.service,config,app}.ts`、双 compose、`.env*.example` | 公开配置灰度联动（`!GS_AUTH_EMAIL_ONLY && 短信通道就绪`，local_code 下发 `smsSignName`）；单 IP 手机号发码上限 + 收件号码 60s/1h 窗口 + 全站 24h 熔断；`resetPassword` 单 IP 30 次/小时；mock 仅回环来源放行 | `pnpm typecheck && pnpm test:api` | 已完成 |
| T2 | 主会话 | `src/data/{publicConfig,constants}.ts`、`src/app/me/AuthDrawer.tsx` | api 读配置失败回退仅邮箱；外发失败倒计时 + 可重试 + 「改用邮箱」；发码前签名提示；去掉「后续版本开通」 | `pnpm test` + E2E | 已完成 |
| T3 | 主会话 | `tests/**`、`playwright.config.ts`、`reports/test-v1.3-5.md` | API 9 例（含 H-1 跨入口回归）、`public-config.v135` 单测、`sms-login-api.spec.ts`（mock 真码注册 + 外发失败） | `pnpm test:api && pnpm test:e2e:api` | 已完成 |
| R1 | code-reviewer（Opus） | `reviews/code-v1.3-5.md` | 凭证 / 防枚举 / 短信轰炸 / 日志脱敏 | — | **复审通过**：H-1（号码限频按输入写法分桶可 3 倍绕过）一轮关闭；M-3、M-4 顺手修；余 2 中 3 低记入遗留小项 |
| T4 | 主会话 + 用户 | 服务器 | 香港发版（`DEPLOY.md` §8，无新迁移）；用户本人填 `.env` 阿里云 AccessKey / 签名 / 模板与 `GS_AUTH_EMAIL_ONLY=false` | 冒烟 | 见 HANDOFF |

#### V1.3-4c 任务表（档位：**高风险**——界面为主，但本轮收尾香港整体发版（2026-12-03 用户定）；`design-reviewer` 必审 + `code-reviewer` 复核兼上线终审；发版前跑完整全量 `pnpm test:e2e`）

| 编号 | 负责 | 目录 | 产出 | 验收命令 | 状态 |
| --- | --- | --- | --- | --- | --- |
| T0 | 主会话 | `docs/**` | 里程碑重排（`V1.3-6`→`V1.3-5` 提前、Agent 单列 `V-AgentReviewer`）、本表、`DECISIONS.md` | — | 已完成 |
| T1 | 主会话（§5.1 连贯开发） | `src/admin/**`、`tests/unit/bundle-budget.test.ts` | 「数据总览」默认首页（指标卡 / 区间 / 自绘 SVG / 三分布 / 健康条）；`/admin/` 独占包 < 60KB 单列断言（含懒块） | `pnpm test tests/unit/bundle-budget.test.ts` | 已完成 |
| T2 | 主会话 | `src/admin/**`、`server/src/services/admin.service.ts`（举报详情帖子补 `featuredAt` / `category` 只读字段） | 漏斗「按分区」；举报详情与精选专题页「加精 / 取消加精」二次确认 | `pnpm typecheck && pnpm test:api` | 已完成 |
| T3 | 主会话分叉 | `src/lib/shareCard.ts`、`src/components/ShareCardSheet.tsx`、调用方 | 分享卡 Canvas 重绘（契约 §6 + 蓝图 §8） | `pnpm typecheck && pnpm test` | 已完成 |
| T4 | 主会话分叉 | `src/app/search/**`、`src/app/plaza/**`、`src/app/nearby/**`、`src/app/settings/**` | `code-v1.3-4b` 低 1~5、`design-v1.3-4b` 中/低 4 项 | 同上 | 已完成 |
| T5 | 主会话 | `docker-compose.yml`、`.env.example`、`docs/DEPLOY.md` §7、`scripts/llm-smoke.*` | DeepSeek 本机透传 + 真 Key 手动冒烟；**香港整体发版**（线上实为 `V1.3-1` `a18de08`：构建推送新镜像 → 停旧 api → 迁移 `0009`–`0011` → 上线 → 用户填 Key → 冒烟） | `scripts/llm-smoke.sh local|prod` 返回 `ok:true`；`DEPLOY.md` §3 冒烟清单 | 本机 `ok:true`；香港整体发版完成（`50aee2a`），线上 Key 待用户填写 |
| T6 | 主会话 | `tests/**`、`reports/**` | `admin.spec.ts` 补数据总览 / 加精 / 按分区；分享卡单测；`reports/test-v1.3-4c.md` | `pnpm test:e2e:api && pnpm test:e2e:smoke` | 已完成 |
| R1 | design-reviewer（Opus） | `reviews/design-v1.3-4c.md` | 大屏与分享卡观感、无障碍、浅深色、375/1280 | — | **复审通过**：H-1~H-4 一轮关闭 |
| R2 | code-reviewer（Opus） | `reviews/code-v1.3-4c.md` | 后台数据流、加精写入、分享卡跨域降级、DeepSeek 配置不泄密 + **上线终审**（`0009`–`0011` 线上迁移顺序与回滚、`code-v1.3-4a` M-1 余项是否阻塞上线） | — | **通过**：H-1 高德 Key 还原、H-2 `COMPOSE_PROFILES` 纳入发版并执行；M-1 余项不阻塞上线 |

#### V1.3-4b 任务表（档位：**常规偏高**——只改界面但动全局底座 `AppRoot` 与游客边界；`design-reviewer` 必审 + `code-reviewer` 复核前端数据流；收尾跑全量 `test:e2e:local`）

| 编号 | 负责 | 目录 | 产出 | 验收命令 | 状态 |
| --- | --- | --- | --- | --- | --- |
| T0 | 主会话 | `docs/**` | 拆 4b/4c、本表、`DECISIONS.md` | — | 已完成 |
| T1 | 主会话（§5.1 连贯开发） | `src/app/shell/**`、`tests/unit/bundle-budget.test.ts` | 首包腾挪：`gate` / `resume` 等非首屏逻辑下沉懒块，api 首包余量 ≥ 3KB | `pnpm test tests/unit/bundle-budget.test.ts` | 已完成 |
| T2 | 主会话 | `src/app/plaza/**`、`src/app/meet/**`、`src/components/**` | 四频道 + 分区胶囊条、精选频道专题条、发帖 / 编辑选分区、精选角标、「发篇返图」预填 `meetup` | `pnpm typecheck && pnpm lint && pnpm test` | 已完成 |
| T3 | 主会话 | `src/app/search/**` | 探索页（历史 / 热榜 / 同城风向 / 联想）+ `code-v1.2-4b` M-1 | 同上 | 已完成 |
| T4 | 主会话 | `src/app/settings/**`、`src/app/plaza/**`、`src/app/shell/**` | 游客设置页登录引导；`design-v1.3-3` 中 4、低 1~3 | 同上 | 已完成 |
| T5 | 主会话 | `tests/**`、`reports/**` | 受影响 E2E 口径更新 + 新增分区 / 探索页 E2E；`reports/test-v1.3-4b.md` | `pnpm test:e2e:local && pnpm test:e2e:api && pnpm test:e2e:smoke` | 已完成 |
| R1 | design-reviewer（Opus） | `reviews/design-v1.3-4b.md` | 分区条 / 四频道 / 探索页观感、无障碍、375/1280、浅深色 | — | **复审通过（可合并）**：H-1 分区条 ≥768 截断、H-2 热榜强调色越界与对比度、H-3 专题胶囊 36px 一轮关闭 |
| R2 | code-reviewer（Opus） | `reviews/code-v1.3-4b.md` | 首包腾挪正确性（续接 / 拦截不丢）、游标与分区缓存、探索页零输入外发、M-1 | — | **通过（可合并）**：0 High；中 1（置顶卡懒块局部错误边界）当轮修复 |

#### V1.3-4a 任务表（档位：**高风险**——涉及凭证（M-1/M-2）、位置派生字段 `signals.city_id` 与并发汇总锁；`code-reviewer` 必审，本棒无界面改动不派 design）

| 编号 | 负责 | 目录 | 产出 | 验收命令 | 状态 |
| --- | --- | --- | --- | --- | --- |
| T1 | 主会话 | `docs/**` | 契约 `docs/data/v1.3-4-plaza-search-metrics.md` + `DATA.md` 索引 + 本表 + `DECISIONS.md` | — | 已完成 |
| T2 | 主会话（Active Lead，§5.1 连贯开发） | `src/data/**`、`src/lib/**`、`src/demo/**`、前端仅最小编译修复 | 类型与常量、`store.ts` 分区/精选/热榜/`meetup` 资格/M-3、演示种子、`src/data/http` `getSearchTrending` 与分区参数 | `pnpm typecheck && pnpm lint && pnpm test` | 已完成 |
| T3 | 主会话 | `server/**` | `0011` 迁移、plaza/recommend/funnel/search/signal/admin/account 服务改造、新增 `trending.service` / `metrics.service`、M-1/M-2/M-3 | `pnpm --filter @gravityslice/server typecheck && pnpm test:api` | 已完成 |
| T4 | 主会话 | `tests/**`、`reports/**` | 契约单测 2 组 + API 测试 1 组（`v13-4-plaza-metrics.api`，含 M-1/M-2/M-3 用例）+ 旧用例口径更新；`reports/test-v1.3-4a.md` | `pnpm test && pnpm test:api && pnpm test:e2e:smoke` | 已完成 |
| R1 | code-reviewer（Opus） | `reviews/code-v1.3-4a.md` | 对抗审查：零坐标/城市聚合门槛、热榜不出数值、HLL 与汇总锁、迁移幂等、M-1/M-2 时序 | — | **通过（可合并）**：0 High / 6 Medium / 9 Low |

#### V1.2-7 任务表（按两阶段额度拆分：方案 [reports/plan-v1.2-7.md §7](../reports/plan-v1.2-7.md)；第 1 棒 `V1.2-7a` ~25% 额度纯后端闭环，第 2 棒 `V1.2-7b` 独立 5h 额度完成 UI + 备份压测 + 合并终审与 `V1.2` 封版）

| 阶段 | 负责人 | 可写目录 | 产出 | 验收命令 | 状态 |
| --- | --- | --- | --- | --- | --- |
| **V1.2-7a**（~25% 额度） | 主会话单人连贯（不开子智能体） | `docs/data/v1.2-7-admin.md`、`docs/DATA.md`、`server/migrations/0007_admin.sql`、`server/src/**`、`docker-compose.yml`、`.dockerignore`、`tests/api/{trust-proxy,argon2-limit,admin}.api.test.ts` | 契约登记；`0007_admin.sql`；`trustProxy` + Argon2id `semaphore.ts`；`admin.service.ts` + `routes/admin.ts`（含 6 类举报聚合/快照/受控媒体字节流/`view_report_target` 审计、处罚与 `gs:rt:kick` 踢线、强制下线、申诉、靓号指派）+ `requireActiveUser`/`issueSessionForReply` 拦截；3 组真实容器 API 集成测试 | `docker compose up -d --build --wait api && pnpm typecheck && pnpm lint && pnpm test && pnpm test:api` | **已完成**（2026-12-01：`typecheck`/`lint` 0 错、单测 74 组 2323 过/28 跳、`test:api` 11 组 57 过/1 跳、7 容器 healthy） |
| **V1.2-7b**（独立 5h 额度） | 主会话 + 1 名独立 `code-reviewer` | `vite.config.ts`、`admin/index.html`、`src/admin/**`、`server/scripts/{backup,test-rt}.sh`、`server/src/scripts/perf-core.ts`、`server/realtime-gateway/tests/rt-load.mjs`、`package.json`、`docker-compose.yml`、`tests/unit/**`、`tests/e2e/admin.spec.ts`、`reports/**`、`reviews/code-v1.2-7.md` | 独立入口 `/admin/` 四模块 UI（主站首包 `147.07KB` 零混入）；`ops:backup` + `perf:core` + `test:rt` 实跑报告；`admin.spec.ts`；`code-reviewer` 合并审查 `7a+7b` 闭环 H-1/H-2/M-1/M-2/L-2（复审 `APPROVE`）；修复 WebKit 刷新打断懒导入拒绝；`V1.2` 封版全量 E2E 与 `LEARNING.md §5` 归档 | `pnpm typecheck && pnpm lint && pnpm test && pnpm test:api && pnpm ops:backup && pnpm perf:core && pnpm test:rt && pnpm test:e2e:api && pnpm test:e2e` | **已完成**（2026-12-02：单测 75 组 2327 过/28 跳、`test:api` 11 组 58 过/1 跳、`test:e2e:api` 15/15、封版全量 `test:e2e` 714 例复验全绿；压测与备份全达标） |

#### V1.2-6 任务表（2026-11-30 ~ 2026-12-01；契约 [docs/data/v1.2-6-media-stickers.md](data/v1.2-6-media-stickers.md)；**高风险**——C++20 子进程与信号/内存安全、视频 GPS 元数据剥离、私域聊天媒体成员鉴权、陌生人私信请求防绕过与 `<150KB` 首包腾挪；联合复核 `V1.2-5` C++20 实时网关）

| 编号 | 负责人 | 可写目录 | 产出 | 验收命令 | 状态 |
| --- | --- | --- | --- | --- | --- |
| T1 | backend-engineer + 主会话加固 | `docs/data/v1.2-6-media-stickers.md`、`docker-compose.yml`、`server/**`、`src/data/**`、`src/lib/gsStickers.ts` | `0006_media_stickers.sql`；C++20 `server/video-worker/`（Self-Pipe 异步信号安全、`fork`+`execvp`+`setpgid` 进程组隔离、流式零分配 HMAC-SHA256 SigV4、`CURLOPT_NOSIGNAL`、`ffmpeg` 720p 去元数据 + ISO-BMFF `udta/meta/uuid/cmov/©xyz/loci/gps` 零拷贝扫描与防溢出、长连接复用 + `XAUTOCLAIM`/`XPENDING` 毒丸上限）；`video-consumer.ts` PEL 恢复、`media`/`dm`/`meet`/`plaza`/`safety`（含互关首条图影 `23503` 修复与拉黑 S3 私域清理）；同步加固 `V1.2-5` `realtime-gateway`（60s 踢线墓碑闭合升级竞态、Ping 慢消费 `4008`、转正会话轮换平滑重连） | `pnpm typecheck && pnpm lint && pnpm test && pnpm test:api` + 双服务 `ctest` + 容器 ASan/LSan | **已完成**（`ctest` 9/9、Linux ASan+UBSan+LSan 优雅退出 `exit=0` 零泄漏、单测 74 组 2323 过/28 跳、`test:api` 8 组 52/52 全过、7 容器 healthy） |
| T2 | frontend-engineer + 主会话 | `src/app/**`、`src/components/**`、`public/stickers/**`、`scripts/generate-stickers.mjs` | 12 枚「切片精灵」WebP 贴纸与选择器第二标签；`ChatMediaActions`/`ChatMediaBubble`/`apiMediaUpload`（私信与接头图片/视频/贴纸、陌生人请求态隐藏并拦截、`meet_message` 举报）；拆 `Welcome` + `geolocation` 懒加载并收口 `design-v1.2-5` 低 1–6、`signal` 事件接 `useJoinWatch`、`local` 不拉 `realtimeWire` | `pnpm typecheck && pnpm lint && pnpm test` + `VITE_DATA_MODE=api` 首包 `< 150KB` | **已完成**（`VITE_DATA_MODE=api` 首包 **147.90KB gzip**，余量 **2.10KB**） |
| T3 | 主会话全量验收 | `tests/**`、`reports/**`、`playwright.config.ts`、`eslint.config.js` | `gsStickers.test.ts`、`chatMedia.contract.test.ts`、`media-video.api.test.ts`（4 大场景）、`chat-media-stickers.spec.ts`、`video-api.spec.ts`；修复 `plaza-hardening` 懒首屏等待；执行 `V1.2-7` 前全量回归；[reports/test-v1.2-6.md](../reports/test-v1.2-6.md) | `pnpm test:e2e:api` + 全量 `pnpm test:e2e:local` + `pnpm test:e2e:smoke` | **已完成**（`test:e2e:api` 14/14、`test:e2e:local` 602 过/10 跳 0 败、`test:e2e:smoke` 58/58） |
| R1 | 主会话深度代码审查 | `reviews/code-v1.2-6.md` | 逐行核对 `V1.2-6` C++20 `video-worker` + 全栈实现与 `V1.2-5` C++20 `realtime-gateway`（H-1~H-4、M-1~M-3 当场修复复验） | — | **通过（APPROVE）**（余 L-1/L-2 记入遗留小项） |

#### V1.2-5 任务表（2026-11-28 开工；契约 [docs/data/v1.2-5-realtime.md](data/v1.2-5-realtime.md)；用户拍板：一次性票据鉴权、瘦事件 + HTTP 拉取、16 个表情覆盖私信/评论/接头/发帖正文、顺手修 `code-v1.2-4b` M-1；**高风险**——会话凭证与票据、私信推送、C++ 并发与内存安全；网关与表情两条开发线明确可并行）

| 编号 | 负责人 | 可写目录 | 产出 | 验收命令 | 状态 |
| --- | --- | --- | --- | --- | --- |
| T1 | backend-engineer（Opus） | `server/**`、`docker-compose.yml`（本轮授权）、`src/data/**` | C++20 网关 `server/realtime-gateway/`（uWS + redis-plus-plus、票据握手、Pub/Sub 扇出、心跳/背压/复验/踢线、优雅停机、ASan/LSan、Docker 多阶段）+ compose `realtime` 服务；TS `POST /api/realtime/ticket`、`publisher.ts` 与 §2.3 全部发布点、踢线发布；`src/data/realtime.ts` 纯 TS 重连客户端与 `loadRealtimeClient()`（异步动态加载）；C++ 单测 + `realtime.api.test.ts` + `realtime.test.ts` | `pnpm typecheck && pnpm lint && pnpm test && pnpm test:api` + `ctest` + ASan 容器内运行 | **已交付**（单测 72 组 2316 过/28 跳、`test:api` 7 组 47 过/1 跳（网关端到端设 `GS_RT_GATEWAY_BIN` 后 8/8）、ctest 4/4、容器 ASan/LSan 全场景零报告、6 容器 healthy、推送端到端 5.2–9.6ms） |
| T2 | frontend-engineer（Opus） | `src/app/**`、`src/components/**`、`src/styles/**`、`public/**`、`src/lib/gsEmoji.ts`（本轮授权） | `gsEmoji.ts` 解析 + 16 个几何 SVG sprite + 行内渲染 + 懒加载选择器（私信/评论/接头/发帖编辑）+ 纯文本出口；`SearchPage` M-1；T1 交付后接入实时客户端与 60s 安全网轮询 | `pnpm typecheck && pnpm lint && pnpm test` + `VITE_DATA_MODE=api` 首包 `< 150KB` | **已交付**（实时接线全部懒块 `shellBackground`/`realtimeWire`/`watchSystemNotify`；H-2 修复后 api 首包 **149.24KB**、local 147.56KB；设计 3 中项已修；单测 2317 过/28 跳；双游客上下文实测回应/接头推送 0.05–0.07s 到达） |
| T3 | qa-engineer（Sonnet） | `tests/**`、`reports/**`、`playwright.config.ts` | 真浏览器双上下文连 Docker 的实时 E2E（私信/接头即时到达、断线回落轮询）+ 表情 E2E；`reports/test-v1.2-5.md` | `pnpm test:e2e:api` + `pnpm test:e2e:local <受影响 spec>` + `pnpm test:e2e:smoke` | **已交付**（`test:e2e:api` 10/10、表情 E2E 4/4、`test:e2e:local` 全量 595 过、冒烟 58/58；D-1 桌面通知返回滚动偏 36px 由 `virtual.ts` 实测行高快照修复，`perf-lists` 12/12 复验） |
| R1 | code-reviewer（Opus） | `reviews/code-v1.2-5.md` | 票据/会话安全、零敏感日志、C++ 生命周期与线程边界、背压与泄漏、发布点权限、首包 | — | **复审通过（APPROVE）**（初审高 2 中 2 低 4：H-1 标已读事件推给对方构成已读回执侧信道 → 改仅推本人；H-2 api 首包 150.4KB 超预算 → 实时接线移入懒块后 149.24KB；中「4009 多标签循环挤线」改停泊；复审新增低 2 条：`watchSystemNotify` 补订 `notify` 已顺手修、首包余量登记） |
| R2 | design-reviewer（Opus） | `reviews/design-v1.2-5.md` | 表情观感/去 AI 味、选择器交互与无障碍、375/1280 | — | **通过（APPROVE）**（0 高 3 中 6 低；3 个中项并入 T2 第二阶段顺手修，低 1–6 记入遗留小项） |

#### V1.2-4b 任务表（2026-11-28 开工；契约 [docs/data/v1.2-4b-recommend.md](data/v1.2-4b-recommend.md)；按 `COLLABORATION.md §5.1` 由主会话连贯开发+测试，单开 `code-reviewer` 对抗审；高风险——隐私合规推荐画像、Redis Lua 曝光去重、关闭开关严格隔离、`code-v1.2-4` M-1~M-3 与 `<150KB` 首包）

| 编号 | 负责人 | 可写目录 | 产出 | 验收命令 | 状态 |
| --- | --- | --- | --- | --- | --- |
| T1 | 主会话（Active Lead） | `docs/data/v1.2-4b-recommend.md`、`docs/DATA.md`、`server/**`、`src/**`、`package.json`、`playwright.config.ts`、`tests/**`、`reports/**` | 收口 `code-v1.2-4` M-1~M-3（`searchUsers` 分词/`emitReactionNotification` 4 轮重试/`dm_request_quota`）；打通 `P6` `PostCard` 露 `#tag` + `SearchPage` 透传 `{ tag }`、`NotificationsPanel` 透传 `upTo`、`api-smoke.spec.ts`；`0005_recommend.sql` + Redis `gsRecReadSeen`/`gsRecMarkSeen` Lua；`recommend.shared.ts` / `recommend.service.ts`（R1 7 天衰减规则画像 + R2 四路召回/曝光去重/打散重排/`personalizeEnabled=false` 隔离）及全写路径脏标记；首包去重静态导入守住 **149.31KB** gzip；[reports/test-v1.2-4b.md](../reports/test-v1.2-4b.md) | `typecheck && lint && test && test:api` + 定向/真 `api`/冒烟 E2E + `EXPLAIN` | **已完成**（单测 70 组 2288 过/28 跳、API 6 组 40/40 过、定向 E2E 96 过/2 跳、`api-smoke` 4/4 过、冒烟 58/58 过、首包 149.31KB） |
| R1 | code-reviewer | `reviews/code-v1.2-4b.md` | 独立对抗审查（0005 零坐标/零性别年龄、R1/R2 召回打散与开关隔离、Redis Lua、M-1~M-3、#tag/upTo 与首包干净度） | — | **初审通过（APPROVE）**（0 高 1 中 2 低；`M-1` 与 `L-1~L-2` 记入遗留小项） |

#### V1.2-4 任务表（2026-11-27 开工；契约 [docs/data/v1.2-4-social.md](data/v1.2-4-social.md)；按 `COLLABORATION.md §5.1` 由主会话连贯开发+测试，单开 `code-reviewer` 对抗审；高风险——社交图谱/通知防推断/私信梯度防绕过/中文 GIN 检索/并发锁序与 `mergeGuestTx`）

| 编号 | 负责人 | 可写目录 | 产出 | 验收命令 | 状态 |
| --- | --- | --- | --- | --- | --- |
| T1 | 主会话（Active Lead） | `docs/data/v1.2-4-social.md`、`docs/DATA.md`、`docs/DECISIONS.md`、`server/**`、`src/data/**`、`src/lib/tags.ts`、`src/demo/partner.ts`、`src/app/**`、`src/components/SignalCard.tsx`、`tests/**`、`reports/**` | 评估 `pg_bigm` 不可用后选型 PG16 原生 `2-gram + 1-gram` GIN；`0004_social.sql`（13 张表/索引/生成列）；`social`/`notification`/`dm`/`search` 服务与 28 路由、`plaza`/`comment`/`signal`/`meet`/`safety`/`account` 联动；`P5`（评论赞/作者赞过/`@互关搭子`）与 `P6`（`#标签` 提取+过滤）；动态拆出 `src/data/http/{social,dm}.ts`（首包 **148.17KB** gzip `<150KB`）；收口 `code-v1.2-3b` L-1~L-4、`code-v1.2-3` L-3/L-4 及相关 V1.1 遗留；[reports/test-v1.2-4.md](../reports/test-v1.2-4.md) | `typecheck && lint && test && test:api` + 定向/冒烟 E2E + GIN `EXPLAIN` | **已完成**（单测 69 组 2284 过/28 跳、API 5 组 38/38 过、定向 E2E 85 过/5 跳、冒烟 58/58 过、首包 148.17KB） |
| R1 | code-reviewer | `reviews/code-v1.2-4.md` | 独立对抗审查（0004 SQL/GIN 锁序、隐私防探测/反推断、DM 防绕过、`mergeGuestTx`、`P5`–`P6`、`code-v1.2-3b` L-1~L-4、首包分块与红线） | — | **初审通过（APPROVE）**（0 高 3 中 4 低；`M-1~M-3` / `L-1~L-4` 记入遗留小项） |

#### V1.2-3 任务表（2026-11-27 开工；契约 [docs/data/v1.2-3-plaza.md](data/v1.2-3-plaza.md)；按 `COLLABORATION.md §5.1` 由主会话连贯开发+测试，单开 `code-reviewer` 对抗审；高风险——RustFS/Sharp EXIF 防线、HMAC 键集分页与高德密钥隔离 + `S1` 群聊补全）

| 编号 | 负责人 | 可写目录 | 产出 | 验收命令 | 状态 |
| --- | --- | --- | --- | --- | --- |
| T1 | 主会话（Active Lead） | `docs/data/v1.2-3-plaza.md`、`docs/DATA.md`、`server/**`、`src/data/**`、`src/demo/partner.ts`、`src/app/**`、`src/components/**`、`vite.config.ts`、`docker-compose.yml`、`tests/**`、`reports/**` | `0003_plaza.sql`；`@aws-sdk/client-s3` + `sharp` 预签名直传与去 EXIF/GPS 缩略图；`plaza` / `comment` / `media` / `places` 服务与路由；高德代理 + GCJ-02→WGS-84 + 无 Key 回退；`P1`–`P4`；`S1` 多人信号群聊发送者与成员抽屉；`HttpApi` 拆域 + `localPosts.api.ts`（首包 **147.48KB** gzip）；收口 `code-v1.1-7` M-2/M-3/L-1~L-6、`code-v1.2-2` L-4；返工收口 H-1/M-1/M-2；[reports/test-v1.2-3.md](../reports/test-v1.2-3.md) | `typecheck && lint && test && test:api` + 定向/冒烟 E2E | **已完成**（单测 68 组 2279 过、API 4 组 30/30 过、定向 E2E 186 过/8 跳、冒烟 58/58、首包 147.48KB） |
| R1 | code-reviewer | `reviews/code-v1.2-3.md` | 独立对抗审查（零坐标、RustFS/Sharp、HMAC 游标、锁序、高德代理、`S1` 群聊、首包与注释）；复审 H-1/M-1/M-2 | — | **复审通过（APPROVE）**（0 高；余 M-3 与 L-1~L-6 记入遗留小项） |
| T2 | 主会话（Active Lead） | `package.json`、`server/src/**`、`src/**`、`tests/**`、`reports/**` | **`V1.2-3b` 遗漏全量补齐**：`S2` 撤回举手 / 1v1 退房 UI、`S3` 发起人续时 UI、`api` 自定义头像 RustFS 直传、群聊分成员 `wishBuddy(targetVisitorId)` + `memberBuddyStates`、广场 480w `?variant=thumb` + 桌面刷新 + 双原因 `P2` 负反馈、`dev:api` + 高德真实联调 + 脱敏日志；顺手收口 `code-v1.2-3` `M-3`/`L-5`/`L-6`（首包 **148.21KB** gzip） | `typecheck && lint && test && test:api` + 定向/冒烟 E2E | **已完成**（单测 68 组 2279 过、API 4 组 32/32 过、高德真实 POI 实测 200、定向 E2E `respond` 16/16 + `meet`/`buddy` 49/49、冒烟 58/58） |
| R2 | code-reviewer | `reviews/code-v1.2-3b.md` | 独立对抗审查（S2/S3、M-3 S3 清理、群聊 `wishBuddy`、高德日志脱敏、UI 回归） | — | **通过（APPROVE）**（0 高 0 中 4 低；`L-1~L-4` 记入遗留小项） |

#### V1.2-2 任务表（2026-11-27 开工；契约 [docs/data/v1.2-2-signals.md](data/v1.2-2-signals.md)；按 `COLLABORATION.md §5.1` 由主会话连贯开发+测试，单开 `code-reviewer` 对抗审；高风险——坐标/PostGIS/并发事务/S1–S3）

| 编号 | 负责人 | 可写目录 | 产出 | 验收命令 | 状态 |
| --- | --- | --- | --- | --- | --- |
| T1 | 主会话（Active Lead） | `docs/data/v1.2-2-signals.md`、`docs/DATA.md`、`server/**`、`src/data/**`、`src/demo/partner.ts`、`src/app/{dataMode,storage,shell/identity,shell/AppRoot}.*`、`tests/**` | `0002_signals_meet.sql`（部分 GiST / 部分唯一索引 / S1–S3 表）；`gsOriginSlidingWindow` Lua 限流 + 68 地点白名单；`signal`/`meet`/`safety` 服务与 24 路由；`src/data/http/*` 按域拆包；收口 `code-v1.2-1` M-2/M-3/L-1/L-2；返工收口 H-1/H-2/H-3 与 M-1/M-2/L-2/L-3；23 条真实容器集成测试 + 单测 + 定向/冒烟 E2E；[reports/test-v1.2-2.md](../reports/test-v1.2-2.md) | `typecheck && lint && test && test:api` + E2E + `api` 首包 `<150KB` | **已完成**（单测 68 组 2274 过、API 23/23 过、受影响 E2E 22/22 & 冒烟 58/58 过、首包 149.54KB） |
| R1 | code-reviewer | `reviews/code-v1.2-2.md` | 独立对抗审查（坐标红线/PostGIS GiST、ACID 锁序、Redis Lua、S1–S3、M-2/M-3/L-1/L-2）；复审 H-1/H-2/H-3 修复 diff | — | **复审通过（可合并）**（H-1~H-3 & M-1/M-2/L-2/L-3 已关闭；余 M-3/L-1/L-4 记入遗留小项） |

#### V1.2-1 任务表（2026-11-26 开工；契约 `docs/DATA.md §41`；档位：**高风险**（凭证、账号与会话）→ `code-reviewer` 必审；小里程碑收尾跑全量单测 + `test:api` + 定向/冒烟 E2E）

| 编号 | 负责人 | 可写目录 | 产出 | 验收命令 | 状态 |
| --- | --- | --- | --- | --- | --- |
| T0 | 负责人（Active Lead） | `docs/DATA.md`、根目录配置 | §39.2 正则收紧 + §41 契约；`pnpm-workspace.yaml`、`docker-compose.yml`、`.env.example`、`vitest.api.config.ts`、`package.json`、`vite.config.ts`、`eslint.config.js`、`.gitignore` | `docker compose up -d --wait` | 已完成（5 容器全部 healthy） |
| T1 | backend-engineer | `src/data/**`、`src/lib/**`、`src/demo/**`、`server/**` | `code-v1.1-6b` L-1~L-5 收口；拆分 `constants.ts` / `client.ts`、新增 `http.ts` / `index.api.ts` / `src/demo/index.api.ts`；构建 `server/`（Fastify 5 + Zod + `pg` + `0001_init.sql` + `@node-rs/argon2` + Redis Lua + Mailpit + Dockerfile）；返工修复 H-1 | `pnpm typecheck && pnpm --filter @gravityslice/server build` | 已交付（含 H-1 返工） |
| T2 | frontend-engineer | `src/app/**`、`src/components/**` | 接入 `VITE_DATA_MODE=api`、`dataMode.ts`（含 `watchUnauthorized` 登录/换绑 401 豁免与 `logoutApiSession`）、全仓 `getDataMode`/`useDataMode` 适配；`useIdlePreload(SafetyDrawer.preload)` 收口 `code-v1.1-7` M-4 | `pnpm typecheck && pnpm lint` | 已交付 |
| T3 | qa-engineer | `tests/**`、`reports/**` | 补 `password.test.ts` L-1、`bundle-budget.test.ts` `api` 首包守卫（148.8KB < 150KB）、`http.adapter.test.ts`；新增 `tests/api/{helpers,account.api,password.api}.test.ts`（含 Mailpit 真邮件与 H-1 回归）；`reports/test-v1.2-1.md` | `pnpm test && pnpm test:api` + 定向/冒烟 E2E | 已完成（单测 2268 过、API 14/14 过、定向 E2E 28/28 过、冒烟 58/58 过） |
| R1 | code-reviewer | `reviews/code-v1.2-1.md` | 独立对抗审查（凭证盲索引/加密、Argon2id、Redis Session/CSRF/Lua、管理员边界与触发器、首包与平台守卫）；复审 H-1 修复 diff | — | **复审通过（可合并）**（H-1 已关闭；余 3 中 3 低记入遗留小项） |

---

#### V1.1-2 任务表（2026-11-25 开工；契约 `docs/DATA.md §34`；档位：**常规偏高**——界面 + 数据层都改，涉及拉黑联动 → `code-reviewer` + `design-reviewer` 各一次）

| 编号 | 负责人 | 可写目录 | 产出 | 验收命令 | 状态 |
| --- | --- | --- | --- | --- | --- |
| T1 | backend-engineer | `src/data/**`、`src/demo/**` | §34.1–34.5：类型常量与红线守卫、六类通知产生与聚合、清理与读时可见性、5 个新函数、`getCommentContext`、本机导出/恢复、`site.ts` 空实现、演示互动 | `pnpm typecheck && pnpm lint && pnpm test` | 已交付（含转信号防推断小修） |
| T2 | qa-engineer | `tests/unit/**`、`tests/support/**` | `notifications.contract.test.ts`（产生/聚合/保留不动/免打扰/未读口径/拉黑删帖删评清理/合并与注销/恢复校验/无坐标）+ 演示互动单测 | `pnpm test` 新增文件全过 | 已完成（单测 2052 过） |
| T3 | frontend-engineer | `src/app/**`、`src/components/**`、`src/styles/**` | §34.6–34.7：消息页分段与互动通知、未读徽标与轮询、楼层直达高亮、快捷回复、免打扰抽屉、本机持久化、收藏提示文案、引力号精确跳转 | `pnpm typecheck && pnpm lint && pnpm test` + 自测截图 | 已交付（负责人复跑三道全绿） |
| T4 | qa-engineer | `tests/e2e/**`、`reports/**` | `notifications.spec.ts`：发帖 → 演示互动出红点 → 筛选已读 → 点评论通知直达高亮 → 快捷回复；引力号跳转；受影响 spec 修断言；`reports/test-v1.1-2.md` | 新增与受影响 spec | 已完成（新增与受影响 spec 170 过 0 失败，`reports/test-v1.1-2.md`；收尾清理 `notifications.spec.ts` 未使用函数） |
| R1 | code-reviewer | `reviews/code-v1.1-2.md` | 隐私（无坐标、拉黑清零）、契约一致、未读与列表同口径 | — | 通过（无高） |
| R2 | design-reviewer | `reviews/design-v1.1-2.md` | 通知页观感、直达高亮动效、无障碍 | — | 通过（无高） |

#### V1.1-3 任务表（2026-11-25 开工；契约 `docs/DATA.md §35`；档位：**高风险**——文字私信梯度、防绕过、拉黑清空、主界面重构 → `code-reviewer` + `design-reviewer` 并行双审）

| 编号 | 负责人 | 可写目录 | 产出 | 验收命令 | 状态 |
| --- | --- | --- | --- | --- | --- |
| T1 | backend-engineer | `src/data/**`、`src/lib/**`、`src/demo/**` | `src/lib/dmFilter.ts`；§35.1–§35.4 私信梯度/频控/策略/忽略删除举报拉黑清理/持久化导出导入/`site.ts` 降级/`withDemoPartner` 透传；顺修 `code-v1.1-2` M-1 & L-5 | `pnpm typecheck && pnpm lint && pnpm test` | 已交付 |
| T2 | qa-engineer | `tests/unit/**`、`tests/support/**` | 补齐 `site-impl.ts` & `identity.test.ts`（72 方法）；`dmFilter.test.ts`（11 条）、`dm.contract.test.ts`（22 条）、`notifications.contract.test.ts` M-1/L-5 回归 | `pnpm test` | 已完成（60 组 2087 过 28 跳） |
| T3 | frontend-engineer | `src/app/**`、`src/components/**`、`src/styles/**` | §35.5 `/messages` 三分段、「私信」与「消息请求」、`/dm/:id` 与 `/dm/peer/:id`、`/u/:sliceId` 私信入口、`gs.dm` 持久化与轮询徽标；顺修 `code-v1.1-2` L-6/L-7 与 `design-v1.1-2` M-1~M-3、L-1~L-6 | `pnpm typecheck && pnpm lint && pnpm test` | 已交付（前三道全绿） |
| T4 | qa-engineer | `tests/e2e/**`、`reports/**` | `tests/e2e/dm.spec.ts`（4×2 端）、`helpers.ts` `gs.dm` 隐私守卫；`social-graph:194`（60s）/ `site-plaza:269`（90s）/ `site-meet:13`（90s）/ `site-buddy:102` 竞态收敛；`reports/test-v1.1-3.md` | 新增与受影响 spec | 已完成（定向 local 93 过 1 跳 + 改动 site 6 过） |
| R1 | code-reviewer | `reviews/code-v1.1-3.md` | 私信防绕过、过滤拦截、拉黑清理、未读同口径、M-1/L-5~L-7 复核 | — | 通过（无高；2 中 4 低） |
| R2 | design-reviewer | `reviews/design-v1.1-3.md` | 三分段 375/768/1280 观感、私信与请求交互、聊天页安全区与触控、设计遗留与 768 徽标实测复核 | — | 通过（无高；1 中 5 低） |

#### V1.1-4 任务表（2026-11-25 开工；契约 `docs/DATA.md §36`；档位：**高风险**——黑名单解除、隐私可见性边界、私信请求策略、用户昵称搜索、`V1.1-2`/`V1.1-3` 遗留收口 → `code-reviewer` + `design-reviewer` 并行双审）

| 编号 | 负责人 | 可写目录 | 产出 | 验收命令 | 状态 |
| --- | --- | --- | --- | --- | --- |
| T1 | backend-engineer | `src/lib/**`、`src/data/**`、`src/demo/**` | §36.1–36.3 隐私中心与昵称搜人数据层（5 个新方法、`UserProfileView.followListsHidden`、`FollowPage.hidden`、导出导入、生命周期清理、`site.ts` 降级、`withDemoPartner` 透传）；修 `dmFilter` M-1/M-2、`importNotifications` L-2、`importDirectMessages` / `mergeGuestIntoAccount` L-4 | `src/` 编译与 lint 无错 | 已交付 |
| T2 | qa-engineer | `tests/unit/**`、`tests/support/**` | `site-impl.ts` & `identity.test.ts`（77 方法）、`dmFilter.test.ts` M-1/M-2 回归、`privacy.contract.test.ts`（18 条含 H-1 回归） | `pnpm typecheck && pnpm lint && pnpm test` | 已完成（61 组 2107 过 28 跳） |
| T3 | frontend-engineer | `src/app/**`、`src/components/**`、`src/styles/**` | `gs.privacy.*` 持久化与多账号恢复；`/me/privacy` 隐私与安全中心；`FindBySliceId` 升级为昵称/引力号找人；`UserProfilePage`/`FollowListPage` 隐藏态；`SafetySheet` 解除文案；修 `code-v1.1-3` L-1~L-3 与 `design-v1.1-3` M-1/L-1~L-4；返工收口 R1 H-1 | `pnpm typecheck && pnpm lint && pnpm test` | 已交付（含 H-1 返工） |
| T4 | qa-engineer | `tests/e2e/**`、`reports/**` | `helpers.ts` `gs.privacy.*` 守卫；更新受影响 3 个 local spec；新增 `tests/e2e/privacy.spec.ts`（3×2 端）；定向 E2E + `test:e2e:smoke`；`reports/test-v1.1-4.md` | 定向 `test:e2e:local` + `test:e2e:smoke` | 已完成（定向 66 过 + 冒烟 58 过） |
| R1 | code-reviewer | `reviews/code-v1.1-4.md` | 黑名单单向解除、隐私可见性防探测、昵称搜人频控与过滤、filter 正则、生命周期与站点降级；复审 H-1 修复 diff | — | 复审通过（无高；0 中 3 低） |
| R2 | design-reviewer | `reviews/design-v1.1-4.md` | 隐私中心、昵称搜人、隐藏态、解除确认抽屉 375/768/1280 浅深色实测及 `design-v1.1-3` 遗留修复复核 | — | 通过（无高；0 中 4 低） |

---

#### V1.1-5 任务表（2026-11-25 开工；契约 `docs/DATA.md §37`；档位：**常规偏高**——新增帖子搜索与频控、隐私可见性过滤、新搜索页与附近筛选 → `code-reviewer` + `design-reviewer` 并行双审；E2E 只跑新增与受影响 `test:e2e:local` + `test:e2e:smoke`）

| 编号 | 负责人 | 可写目录 | 产出 | 验收命令 | 状态 |
| --- | --- | --- | --- | --- | --- |
| T1 | backend-engineer | `src/lib/**`、`src/data/**`、`src/demo/**` | §37.1–37.2：`src/lib/searchText.ts`；`searchPosts`（游标绑定查询、首页扣次频控、可见性与作者状态过滤、相关度排序）；生命周期清理；`site.ts` 降级；`withDemoPartner` 透传；修 `code-v1.1-4` L-1（`dmFilter`） | `pnpm typecheck && pnpm lint && pnpm test` | 已交付 |
| T2 | frontend-engineer | `src/app/**`、`src/components/**`、`src/styles/**` | §37.3–37.4：`/search` 统一搜索页（综合 / 帖子 / 用户）与广场入口；附近页档内关键词筛选；`gs.searchHistory.<visitorId>`；修 `code-v1.1-4` L-3、`design-v1.1-4` L-1~L-4、`design-v1.1-3` L-5；返工 R1 H-1（搜索缓存拉黑后作废，`search-stale`）与 qa D-1（emoji 长词溢出） | `pnpm typecheck && pnpm lint && pnpm test` | 已交付（含 H-1 / D-1 返工） |
| T3 | qa-engineer | `tests/**`、`reports/**` | `search.contract.test.ts`、`searchText` 单测、`dmFilter` L-1 回归、`site-impl`/`identity` 方法数 78；新增 `tests/e2e/search.spec.ts`；跑新增与受影响 local spec + 冒烟；`reports/test-v1.1-5.md` | 定向 `test:e2e:local` + `test:e2e:smoke` | 已完成（单测 62 组 2143 过 28 跳；search 12/12、受影响 8 spec 167 过 3 跳、冒烟 58/58） |
| R1 | code-reviewer | `reviews/code-v1.1-5.md` | 搜索可见性与拉黑/冷静期过滤、频控与游标绑定、附近筛选零新增暴露、搜索历史零坐标与账号隔离 | — | 复审通过（H-1 已关闭；2 中 5 低，M-2 已修） |
| R2 | design-reviewer | `reviews/design-v1.1-5.md` | 搜索页、历史、附近筛选、遗留修复 375/1280 浅深色实测 | — | 通过（0 高 1 中 2 低） |

---

#### V1.1-7 任务表（2026-11-26 开工；契约 `docs/DATA.md §40`；档位：**常规偏高**——改全局底座（路由 / `AppShell`），不碰坐标凭证私信 → 用户定只派 `code-reviewer`（Opus），设计顺手项负责人看 diff 与截图；V1.1 收口 → 收尾跑完整全量 `pnpm test:e2e`）

> 起点实测（2026-11-26，`vite build`）：单个入口 JS **1321KB / 391KB gzip**，零路由懒加载（仅 DEV 的 `/design`）；大头 `react-dom` 203KB、`src/app/plaza` 167KB、`src/app/me` 114KB、`store.ts` 113KB、`motion` 132KB（均为未压缩体积）。

| 编号 | 负责人 | 可写目录 | 产出 | 验收命令 | 状态 |
| --- | --- | --- | --- | --- | --- |
| T1 | frontend-engineer（Opus） | `src/app/**`、`src/components/**`、`src/styles/**`、`docs/DESIGN.md`；经负责人授权 `pnpm add @tanstack/react-virtual` 与 `vite.config.ts` 分块配置 | §40.2–40.4：除首屏外全部路由与重组件懒加载 + Suspense 骨架 + 分块失败兜底；生产包移除 `motion` 改 CSS 过渡；`usePlazaFeed`（`loadMore`/`refresh`/哨兵）；广场 / 通知 / 评论虚拟滚动；顺修 `/search` 导航高亮与「99+」横滚；`DESIGN.md` 补骨架与虚拟列表规范；返工 H-1 + 负责人现改 M-1 + 收口 `LazySheet` 首开 `useState(false)` | `pnpm typecheck && pnpm lint && pnpm test` + 首包实测 < 150KB gzip | 已交付（M-1 修正后实测：界面 + 框架 **147.3KB** / `local-backend` **53.2KB** / 全口径 **200.5KB**，起点 379–391；`reports/frontend-v1.1-7.md`） |
| T2 | qa-engineer（Sonnet） | `tests/**`、`reports/**` | 先做：`tests/e2e/site/site-buddy.spec.ts` 搭子路径改 `/me/footprint/buddies`；首包预算单测守卫（§40.4） | `pnpm test` | 已完成（`tests/unit/bundle-budget.test.ts` 3/3） |
| T3 | frontend-engineer（Opus，新开） | 同 T1（不含依赖与 `vite.config.ts`） | 遗留设计项：`design-v1.1-6` M-1/M-2、L-1~L-10；`design-v1.1-6b` M-1/M-2、L-1~L-8；`code-v1.1-6b` L-6 | `pnpm typecheck && pnpm lint && pnpm test` | 已交付（合并入工作树并通过全量门禁） |
| T4 | qa-engineer / 负责人接力 | `tests/**`、`reports/**` | 新增 `tests/e2e/perf-lists.spec.ts`（含 H-1 回归第 6 条，12/12）；适配 `plaza-comments` C8 虚拟列表与 `site-buddy` 降级路径；V1.1 封版完整全量 `pnpm test:e2e` + `test:e2e:smoke`；`reports/test-v1.1-7.md` | 完整 `pnpm test:e2e` + `test:e2e:smoke` | 已完成（单测 66 组 2259 过 28 跳；全量 706 例 694 过 10 跳 2 抖动低负载单跑 35/35 + 4/4 全过；冒烟 58/58） |
| R1 | code-reviewer（Opus） | `reviews/code-v1.1-7.md` | 懒加载正确性、虚拟列表边界、首包口径、无障碍语义、零坐标与零敏感日志；复审 H-1 & M-1 修复 diff | — | **复审通过（可合并）**（H-1 / M-1 已关闭；余 3 中 6 低记入遗留小项） |

---

#### V1.1-6b 任务表（2026-11-26 开工；契约 `docs/DATA.md §39`；档位：**高风险**（凭证与账号）→ `code-reviewer` 必审 + 界面大改并行 `design-reviewer`；「我的」与登录抽屉被大量 spec 依赖 → 收尾跑全量 `test:e2e:local` + 冒烟）

| 编号 | 负责人 | 可写目录 | 产出 | 验收命令 | 状态 |
| --- | --- | --- | --- | --- | --- |
| T1 | backend-engineer（Opus） | `src/lib/**`、`src/data/**`、`src/demo/**` | §39.1–39.2：`src/lib/password.ts`；`AccountView.hasPassword/passwordUpdatedAt`；`set_password` / `password_login` 验证码；`setPassword` / `startPasswordLogin` / `completePasswordLogin`；失败锁与票据；导出导入；守卫；`site.ts` 降级；`withDemoPartner` 透传 | `pnpm typecheck && pnpm lint && pnpm test` | 已交付（口径见 DATA §39.4） |
| T2 | frontend-engineer（Opus） | `src/app/**`、`src/components/**`、`src/styles/**`、`docs/DESIGN.md`；经负责人授权改 `index.html` 主题内联脚本 | §39.3：「我的」重组；主页就地编辑资料；历史信号分段；足迹四入口与搭子页；`/me/settings` 与 `/me/settings/about`；外观 / 减弱动效 / 本机数据；登录抽屉密码登录与设置密码抽屉；`DESIGN.md` 补设置页规范 | `pnpm typecheck && pnpm lint && pnpm test` | 已交付（DESIGN §15；testid 表见 `reports/frontend-v1.1-6b.md`） |
| T3 | qa-engineer（Sonnet） | `tests/**`、`reports/**` | `password.contract.test.ts` + `password` 单测；`site-impl` / `identity` 方法数 84；新增 `tests/e2e/settings.spec.ts`（设置分组、主题持久化、减弱动效、清除本机数据、设置密码 → 退出 → 引力号密码 + 验证码登录、错误锁定）与 `me-hub.spec.ts`（主页编辑资料、历史信号自动归档、足迹四入口与搭子）；修受影响 spec；`reports/test-v1.1-6b.md` | 全量 `test:e2e:local` + `test:e2e:smoke` | 已完成（单测 65 组 2256 过 28 跳，新增 38 条；新增 settings / me-hub 24 例；负责人全量 `test:e2e:local` 581 过 10 跳 1 败，败例 `plaza-video` V11 高负载抖动，单独复跑 28/28；冒烟 58/58） |
| R1 | code-reviewer（Opus） | `reviews/code-v1.1-6b.md` | 密码哈希与常量时间比较、防枚举、失败锁、票据单次与过期、验证码绑定账号、合并口径、零明文 / 零日志、本机持久化校验 | — | 通过（0 高 1 中 6 低，含前端凭证 UI） |
| R2 | design-reviewer（Opus） | `reviews/design-v1.1-6b.md` | 「我的」新信息架构、设置页、主题切换无闪、减弱动效、历史信号、足迹钻取、登录 / 设置密码流程 375/1280 浅深色 | — | 通过（0 高 2 中 8 低） |

---

#### V1.1-6 任务表（2026-11-25 开工；契约 `docs/DATA.md §38`；档位：**常规**——数据层 + 界面都改，不碰坐标 / 凭证 / 私信拉黑主链路 → 用户定方案 A：`design-reviewer`（Opus）主审 + `code-reviewer`（Sonnet）仅审数据层；E2E 只跑新增与受影响 `test:e2e:local` + `test:e2e:smoke`）

| 编号 | 负责人 | 可写目录 | 产出 | 验收命令 | 状态 |
| --- | --- | --- | --- | --- | --- |
| T1 | backend-engineer（Sonnet） | `src/data/**`、`src/lib/**`、`src/demo/**` | §38.1–38.3：常量类型与红线守卫；`PostView` 5 个新字段与 `StoredPost` 扩展；`editPost` / `recordPostView` / `getMyFootprint`；碰面记录与成就评估、清理联动；`achievement` 通知（kind / group / filter / unread / settings 扩展）；导出导入；`site.ts` 降级；`withDemoPartner` 透传；演示帖预置 `viewCount` / `meetCount`；顺修 `code-v1.1-5` L-1/L-2（`dmFilter`）、L-4（`searchTerms` 去 `EMOJI_GLUE`）；补 `exportLocalPost` | `pnpm typecheck && pnpm lint && pnpm test` | 已交付（src 侧 typecheck/lint 净；13 条过时断言交 qa） |
| T2 | qa-engineer（Sonnet） | `tests/unit/**`、`tests/support/**` | `creator.contract.test.ts`（编辑窗口与次数、校验不计次、浏览去重与仅作者可见、meetCount 只计真实、足迹统计与 UTC+8 月份、成就解锁一次永不撤销、演示成就不落盘、拉黑 / 注销 / 合并 / prune 联动、导出导入校验、无坐标）；通知单测补 `achievement`；`site-impl` / `identity` 方法数 81；`dmFilter` / `searchText` 回归 | `pnpm test` | 已完成（63 组 2218 过 28 跳；新增 72 条） |
| T3 | frontend-engineer（Opus） | `src/app/**`、`src/components/**`、`src/styles/**`、`docs/DESIGN.md` | §38.4–38.5：草稿箱（IndexedDB）与入口；编辑态与「已编辑」；浏览数 / 线下局展示与浏览上报；「我的 → 组局足迹」与成就；通知「系统」筛选与免打扰；`src/app/notify/systemNotify.ts` 系统横幅开关；`gs.footprint.` / `gs.postViews.` / `gs.systemNotify.` 持久化与清理；顺修 `code-v1.1-5` L-5、`design-v1.1-5` M-1/L-1/L-2；`DESIGN.md` 补搜索页、附近筛选与本轮规范 | `pnpm typecheck && pnpm lint && pnpm test` | 已交付（负责人复跑三道全绿：2218 过 28 跳） |
| T4 | qa-engineer（Sonnet） | `tests/e2e/**`、`reports/**` | 新增 `tests/e2e/creator.spec.ts`（草稿存取与续写、24h 编辑与「已编辑」、作者浏览数、演示碰面 → 足迹与演示成就 → 系统通知直达）；`helpers.ts` 新前缀隐私守卫；受影响 spec（plaza / plaza-entry / search / notifications / buddy / respond）修断言；`reports/test-v1.1-6.md` | 定向 `test:e2e:local` + `test:e2e:smoke` | 已完成（creator 10/10；受影响 spec 首轮 5 败为休眠/高负载抖动，负责人低负载复跑 122 条 120 过 2 跳 0 败；冒烟 58/58） |
| R1 | code-reviewer（Sonnet） | `reviews/code-v1.1-6.md` | 仅数据层 diff：编辑权限与窗口、浏览数只给作者、meetCount / 成就口径、清理联动、成就通知不泄露 actor、导出导入校验、零坐标 | — | 通过（0 高 0 中 5 低） |
| R2 | design-reviewer（Opus） | `reviews/design-v1.1-6.md` | 草稿箱、编辑态、作者数据、足迹与成就、系统横幅授权流程 375/1280 浅深色实测；遗留修复复核 | — | 通过（0 高 2 中 10 低；v1.1-5 M-1/L-1/L-2 与 code L-5 复核通过） |

---

## 遗留小项（审查中 / 低问题，攒到合适里程碑顺手修）

| 来源 | 内容 | 建议放进 |
| --- | --- | --- |
| `reviews/code-v1.1-1.md` P2-2 | `followUser` 对「不存在」与「拉黑」统一收口 `403 暂时无法关注该用户` 防枚举 | **已收口（V1.2-4）** |
| `reviews/code-v1.1-1.md` P2-4 | `site.ts` 的 `getUserProfile` 对 `'me'` 与非法 `viewerId` 口径与 `local` 略异 | 站点模式退役时一并删除 |
| `reviews/code-v1.1-2.md` L-1/L-3/L-4/L-8 | `notification_dedupe` 独立去重表；`conversion` 零 `actors`；`markNotificationsRead` 支持 `upTo`；键集分页游标 | **已收口（V1.2-4 独立后端）** |
| V1.1-2 负责人 | 演示互动不持久化：刷新后演示评论/回复通知消失、演示关注通知按钮显示「关注」（DATA §34.5 已注明） | 接受，不修 |
| `reviews/code-v1.1-3.md` L-4（余项） | 后端 `direct_messages.seq`（`bigserial`）与 `deleted_seq`/`read_seq` 全序落地（仅余 `local` 导入极端同毫秒兼容） | **后端已收口（V1.2-4）**；`local` 保留兼容 |
| `reviews/code-v1.1-4.md` L-2 | 同机双账号极端 800ms 窗口下 `importSession` 恢复 `blockedIds` 未调双向 `dropNotificationActor`、`SafetyDrawer.block` 未立即落盘通知 | `local` 仅端内边界，按需打磨 |
| `reviews/code-v1.1-5.md` M-1 / L-3 | `searchPosts`/`searchUsers` HMAC-SHA256 绑定查询游标 + PG16 `2-gram + 1-gram` 部分 GIN 索引键集分页 | **已收口（V1.2-4 独立后端）** |
| `reviews/code-v1.1-6.md` L-1~L-5 | 服务端独立 `user_meetups` / `post_views` / `user_achievements` ACID 去重计数落库与删帖清 `meetupsByPost` | **已收口（V1.2-4）** |
| `reviews/code-v1.1-7.md` M-2/M-3 与 L-1~L-6 | 换筛选 `loadMore`/返回保留分页（`usePlazaFeed`）、分块与运行时错误文案、头像队列清理、`aria-setsize=-1`、跨 40 门槛锁虚拟态等 | **已收口（V1.2-3）** |
| `reviews/code-v1.2-1.md` M-1 | `server/src/app.ts` `trustProxy: true` 应改为可配置 `GS_TRUST_PROXY`（默认 `loopback, linklocal, uniquelocal`），防直连伪造 `X-Forwarded-For` 绕过按 IP 喷洒锁 | **已收口（V1.2-7a）** |
| `reviews/code-v1.2-1.md` L-3 | 高并发 Argon2id（19MiB/次）增加最大并发度保护防 2C2G 容器 OOM（注：`auth.ts` 冗余 `revokeSession` 分支已于 H-1 修复时合并；M-2/M-3/L-1/L-2 已于 `V1.2-2` 收口） | **已收口（V1.2-7a）** |
| `reviews/code-v1.2-2.md` M-3 | `api` 模式 `gs.registeredHint` 在长久过期/清 Cookie 时会与真正注销完成均返回 `null` 而触发 `DeletedAccountError`，后续可由 `/api/account/me` 或轻端点区分 `expired` 与 `deleted` | `V1.2-7` |
| `reviews/code-v1.2-2.md` L-1 | `respond` 持 `signals FOR UPDATE` 锁期间调 Redis 频控（可前置或拆轻量检查），及 `withdrawResponse` 已结束信号边界文档/内存对齐 | 后续后端打磨 |
| `reviews/code-v1.2-2.md` L-4 | `VITE_DATA_MODE=api` 首包按域拆包（已拆 `authAccount`/`plaza`/`upload`/`stubs` 与 `localPosts.api.ts`，实测 147.48KB） | **已收口（V1.2-3）** |
| `reviews/code-v1.2-3.md` M-3 | 彻底注销与游客合并删号（`account.service.ts`）级联删除 `post_images` 行时同步收集并清理 RustFS/S3 桶内对象 | **已收口（V1.2-3b）** |
| `reviews/code-v1.2-3.md` L-5/L-6 | 群聊回应方成员拉黑停留群内与 `met` 发起人精确判定；广场下拉回推 `delta<=0` 归零 | **已收口（V1.2-3b）** |
| `reviews/code-v1.2-3.md` L-1/L-2 | WebP RIFF FourCC 严格扫描防像素字节碰撞；`confirmImageUpload` 冷静期一致性与并发覆盖/孤儿清理（L-3 `setPostMark` 先锁后查、L-4 `loadPostImagesMap` `/demo/` 已于 V1.2-4 收口） | 后续后端打磨 |
| `reviews/code-v1.2-3b.md` L-1~L-4 | `SignalCard` `busy` 禁点撤回；`site.ts` `wishBuddy` 透传；群聊未发言 409 与 `useBuddyToast` 全成员监听；`buddyWishSchema` 严格 `z.string().optional()` | **已收口（V1.2-4）** |
| `reviews/code-v1.2-4.md` M-1~M-3 | `searchUsers` 含空格/ZWJ 昵称 bigram 分段口径对齐；`emitReactionNotification` 并发点赞+标已读有界重试防 `23505`；陌生人私信 24h 去重上限改独立 Redis/表计数防拉黑+解拉黑重置 | **已收口（V1.2-4b）** |
| `reviews/code-v1.2-4.md` L-1~L-4 | `createComment` 前置截断 `mentionIds`；`listDirectConversations`/`getDmUnread` 改单条 SQL `LATERAL` 消 N+1；`loginExistingAccountTx` 入口一并按 `id ASC` 锁 `[guestId, ownerId]`；`gs_normalize_search_text` 补 Unicode Tags `\U000E0000-\U000E007F` | 后续后端/增量迁移顺手打磨 |
| V1.2-4 全量审阅观察 | `P6` `#tag` 在 `PostCard` 露出并在 `SearchPage` 透传 `{ tag }` 精准筛选；`NotificationsPanel` 调 `markNotificationsRead` 透传列表首条 `updatedAt` 作 `upTo`（同步扩 `DataApi` 可选参数）；补充真浏览器连 Docker `api` 的核心烟雾测试 `tests/e2e/api-smoke.spec.ts` | **已收口（V1.2-4b）** |
| `reviews/code-v1.2-4b.md` M-1 | `SearchPage.tsx` `sameSession` 需同时核对 `searchSession.query === urlQuery`，避免跨词无 `tag=` URL 进入时继承上一词的 `searchSession.tag` | 后续搜索/前端顺手修 |
| `reviews/code-v1.2-4b.md` L-1~L-2 | `recommend.service.ts` 快照翻页固定 `+25` 前瞻窗极端删帖提前终止；全冷启动用户 `city_hot` 与 `pref_slice` 重复查询 | 后续后端/推荐打磨 |
| `reviews/design-v1.2-5.md` 低 1–6 | 表情选择器触屏插入后显示名称、超字数提示撑宽面板、按钮读屏名改「插入表情」、`NotificationRow` 缩略字按短码边界截、接头 40 字上限下短码计数提示、首屏空闲预取 `gsEmojiChunk` 消除「原文闪一下」 | **已收口（V1.2-6）** |
| `reviews/code-v1.2-5.md` 中 2 | 网关握手中途断开 / 4008 / 1001 停机缺默认自动化：加 compose 网络内可选 `test:rt` 容器内客户端脚本，4008 用不读数据的 raw socket 验证 | **已收口（V1.2-7b）** |
| `reviews/code-v1.2-5.md` L-1~L-4 | L-1/L-4 已于 `V1.2-6` 收口；L-2（生产仅经 Caddy 暴露 `/rt`，不发布 `realtime` 端口与 `/metrics`）与 L-3（双 C++20 Dockerfile `debian:bookworm(-slim)` 按多架构 digest 锁定）已于 `V1.3-1` 收口 | **已收口（V1.3-1）** |
| V1.2-5 frontend | 回应方「等对方同意 → 已同意」接 `signal` 事件（`useJoinWatch`）及 `local` 模式不加载 `realtimeWire` 分块 | **已收口（V1.2-6）** |
| V1.2-5 首包余量 | `VITE_DATA_MODE=api` 首包腾挪（拆 `Welcome` 与 `geolocation` 懒加载后实测 **147.90KB**，余量 **2.10KB**） | **已收口（V1.2-6）** |
| `reviews/code-v1.2-6.md` L-1 | 历史过期 `meet_rooms` 归档清理任务落地时，同步批量删除关联 `chat_images`/`media_videos` 的 S3 对象（私信拉黑删会话已实时清理） | 后续后端打磨 |
| V1.2-5 负责人 | 根目录缺 `.dockerignore`，`api` 构建上下文含整仓（含宿主 `node_modules`、网关源码） | **已收口（V1.2-7a）** |
| `reviews/code-v1.2-7.md` M-3 / L-1 / L-3 | M-3（封禁校验前置至游客合并与旧会话吊销前）、L-1（`test-rt.sh`/`perf-core.ts` 改用 `docker compose ps -q`）、L-3（`GS_TRUST_PROXY` 文档与后台 429「1 分钟」文案对齐）均已收口 | **已收口（V1.3-1）** |
| `reviews/code-v1.3-1.md` L-1（余项） | `docker-compose.prod.yml` `rustfs/rustfs:latest` 首次线上拉通后按具体版本或 digest 锁定（`V1.3-2` 已改为可选 `local-s3` profile，切 OSS/COS 后直接停用） | 切 OSS/COS 后移除 |
| `reviews/code-v1.3-2.md` M-3 / L-2 | `moderation/index.ts` `enqueueTask` 冲突更新按 `EXCLUDED.risk_level >= risk_level` 保留高风险标签及超 2000 字长文分片云审；`collections.service.ts` `setCollectionPosts` 改为单条 `UNNEST` 批量插入（全部 5 项 High 与 M-1/M-2/M-4/L-1/L-3 已于本轮闭环） | 后续后端打磨 |
| `reviews/code-v1.3-3.md` M-1 | `resetPassword` 先消耗 OTP 后校验「不能与引力号相同」，邮箱找回撞引力号时误毁验证码（与 `store.ts` 口径不一致） | **已收口（V1.3-4a，Lua peek 三段式）** |
| `reviews/code-v1.3-3.md` M-2 | `sendAuthCode(reset_password)` 账号存在时 `await` SMTP，耗时差构成防枚举侧信道 → 改为不阻塞投递 | **已收口（V1.3-4a，后台投递 + IP 限频前置；毫秒级余项见 `code-v1.3-4a` M-1）** |
| `reviews/code-v1.3-3.md` M-3 | 游客边界微差：`store.ts` `sendDirectMessage` 仍抛 `forbidden`；`setNotificationSettings`/`setPrivacySettings`/`setDmRequestPolicy` 未统一 `auth_required`（需先定是否允许游客改设置） | **已收口（V1.3-4a，统一 `auth_required`）** |
| `reviews/code-v1.3-3.md` M-4 | api 首包余量 < 1KB（149.05KB），`AppRoot`/`ShellContext` 的 `gate`/`resume` 可下沉懒块 | **已收口（V1.3-4b，api 首包 146.50KB，见契约 §9.1）** |
| `reviews/code-v1.3-3.md` L-1~L-3 | `unconsumedKey` 键名不对称；`change_password` 未设密前校验双端不一致；`PasswordLogin` 未用 `open` 属性、`resume` effect 取消时清 `pending`、通配脱敏 `*.oldPassword` | 后续顺手 |
| `reviews/design-v1.3-3.md` 中 4、低 1~3 | ≥1024 详情右栏评论框对游客可输入至发送才拦；`ComposeActionSheet` 240ms 防连点与减弱动效；`ForgotPassword` 改账号后旧提示残留；`PasswordLogin` 透传 `emailOnly` 与 `formError` 滚入视野 | **已收口（V1.3-4b）** |
| `reviews/code-v1.3-4a.md` M-1 余项 | 找回密码命中账号时多 2 次查库（毫秒级时序差）：用户 + 身份合并为一条 JOIN；`resetPassword` 账号不存在时也对 `gs:otp_noop:<hash>` 跑一次 Lua | `resetPassword` 单 IP 限频**已收口（V1.3-5）**；JOIN 合并与 noop Lua 时序对齐 → `V1.3-6` 顺手 |
| `reviews/code-v1.3-5.md` M-1 | 短信 / 找回密码等 IP 限频按完整 IPv6 地址计数，同一 /64 内换地址可绕过 → 按 /64 前缀分桶 | `V1.3-6` |
| `reviews/code-v1.3-5.md` M-2 | 全站短信日额度（`GS_SMS_DAILY_CAP`）可被恶意耗光致手机号登录停摆 24h → 用到 80% 告警、按用途预留（找回密码留额） | `V1.3-6` 或开放手机号后观察 |
| `reviews/code-v1.3-5.md` 残余 + L-1~L-3 | 收件号码 60 秒窗口跨用途共享，可经 429/200 差异探测「仅绑手机号」账号（受单 IP 额度约束、每次触发真实短信，与 upgrade 冲突提示同量级）；`scrubMessage` 不抹 6 位验证码；`GS_AUTH_EMAIL_ONLY` 代码缺省 false（`SMS_MODE=off` 兜底）；共享 NAT 下 10 条/小时可能偏紧 | `V1.3-6` 顺手 / 视线上反馈调 `GS_SMS_IP_HOURLY_LIMIT` |
| `reviews/code-v1.3-4a.md` M-3 | `registered_total` 每日汇总全表扫 `users`：历史日改「前日快照 + 当日新增」或改走身份表时间索引 | `V-AgentReviewer`（Agent 取数前） |
| `reviews/code-v1.3-4a.md` M-4 | 热榜冷启动抢锁失败且无旧值时并发回源；`heatCte` 帖子与话题各算一遍 → 抢锁失败轮询 3×100ms 后返回空榜、话题从候选聚合 | 后续后端打磨 |
| `reviews/code-v1.3-4a.md` M-6 | api 首包 149.2KB / 150KB，余量 < 1KB（续 `code-v1.3-3` M-4） | **已收口（V1.3-4b）** |
| `reviews/code-v1.3-4a.md` L-1~L-9 | `idx_signals_city_active` 未命中；锁释放非原子（应 Lua 比对删）；热度未按互动人去重（作者自评可刷榜）；无 mailer 静默不发需告警；`category=''` 双端口径；冷静期 `setDmRequestPolicy` 文案双端不一；§8 测试文件名补记；`recordResponse` Redis 非 ready 时跳过；热榜旧值复核补作者封禁 / 冷静期条件 | 后续顺手 |
| `V1.3-4a` 负责人备忘 | 游客在隐私 / 通知 / 私信请求设置页点开关会先乐观切换再被 403 拒绝 → 4b 设置页对游客改为登录引导；部署 0011 前先停旧 api 容器再迁移（`code-v1.3-4a` M-5，回填条件与注释已于 4a 修正） | 游客设置页登录引导 **已收口（V1.3-4b）**；部署 0011 先停旧 api 容器 → `V1.3-5` 部署 |
| `reviews/code-v1.3-4b.md` 低 1~5 | 带 `?q=` 进入也请求热榜（可按 `showHistory` 才取）；热榜过期重取失败覆盖旧值（应保留旧值）；带 `?q=` 恢复时联想短暂闪现（加 `draft !== urlQuery`）；P7 专题仍在进入广场即请求（首次切精选再取）；置顶卡片 Suspense 占位 `h-36` 与真实高度不一致 | **已收口（V1.3-4c）**；置顶卡占位 4b 已修，`postPath` 重复定义为守首包刻意保留 |
| `reviews/design-v1.3-4b.md` 中/低 4 项 | 隐私页游客「登录」按钮孤立换行且点置灰开关无反馈；热榜「新」标记区分度低；编辑抽屉分区下缺提示行；联想列表缺读屏语义（listbox/combobox） | **已收口（V1.3-4c）**；置顶卡占位 4b 已修，`postPath` 重复定义为守首包刻意保留 |
| `reviews/design-v1.3-4c.md` 中 3/7 | 指标卡千万级数字贴边（`formatCount` ≥10 万缩写「万」）；深色下分享卡预览为深色而导出恒浅色（预览改用导出画布 `toDataURL()`） | **已收口（V1.3-6a）** |
| `reviews/design-v1.3-4c.md` 中 6 余项 / 低 | `wrapLines` 补避头尾；分享卡关闭键 40→44 与外层无 role 的 `aria-label`；漏斗页区间按钮改用数据总览同款选中态，图表强调色在 DESIGN §1.2 补「后台图表转化系列」例外；隐私页由「隐藏关注列表」开关拉起的登录抽屉文案改通用 | **已收口（V1.3-6a）** |
| `reviews/design-v1.3-6b.md` 低 1～8 | 后台错误卡「重试」不像按钮；电脑「发起」面板卡片套卡片；「发起」透明遮罩拦截左栏点击需点两次；主页空状态说明与按钮重复；主页加载中页头标题闪一下；漏斗页手机刷新键单独一行；横屏键盘 `.flex-col > *` 作用范围偏大；后台筛选胶囊 `role=tab` 缺方向键 | **已收口（V1.4-1）** |
| `reviews/code-v1.3-6b.md` L-1～L-4 | 分享卡打开期间换 key 旧画布未释放；`AdminLayout` 导航滚动多减一次 `nav.offsetLeft`（现为 0）；机审下架 / 专题删除二次确认无 E2E；下架后焦点落回 body | **已收口（V1.4-1 + V1.4-2 真后端 `test:e2e:api` 实测通过）** |
| `reviews/code-v1.4-1.md` L-1～L-2 | `ShareCardSheet` 打开态或 300ms 内卸载时用 ref 兜底释放 Canvas；`PasswordLogin` `useLayoutEffect` 依赖收窄与 `AuthDrawer` 关闭即清空手机号/邮箱/验证码草稿 | **已收口（V1.4-2）** |
| `reviews/design-v1.4-1.md` 低 1～2（余项） | `DESIGN.md` §3（`shadow-float` 允许清单）与 §4（电脑发起面板旧描述）同步；`form-modal-in-mobile` 前 40% 不透明到位与 E2E 截图等待入场动画结束 | **已收口（V1.4-2）** |
| `reviews/code-v1.4-2.md` M-1～M-3 / L-1～L-2 | M-1：`CommentInputOverlay` 鼠标展开 `@`/表情面板时 `Escape` 逐层收起与 `Tab` 焦点陷阱；M-2：会话页 `useStickToBottom` 监听内部 scroller `ResizeObserver`（适配 Android `resizes-content` 与展开表情面板自动贴底）；M-3：`PostComposer` 进草稿/裁剪子视图把焦点交给 `titleRef`；L-1：`PostEditSheet` 正文字数去重；L-2：`<1024px` `localOnly` 条与 `h-dvh` 叠加 | **已收口（V1.4-3）** |
| `reviews/design-v1.4-2.md` 中 1～2 / 低 1 | 中-1：`PostComposer`/`PlazaFilters` 透明原生 `<select>` 显式补 `text-base`；中-2：375px 私信空态占位词精简防折行撑高；低-1：评论浮层 Tab 闭环与 `@`/表情按钮视觉统一（低-2 `DESIGN.md §4` 旧文案已于 V1.4-2 当轮同步） | **已收口（V1.4-3）** |
| `reviews/code-v1.4-3.md` L-2 | 「消息」页处于私信子标签（`tab=dm`）顶部再点「消息」Tab 时仅刷新未读计数，`DmListPanel` 未同步重拉会话列表（其余 H-1/M-1/M-2/L-1 及 `design-v1.4-3` 中 1/低 1~2 均已于 V1.4-3 当轮闭环） | **已收口（V1.4-4）** |
| `reports/test-v1.3-6b.md` 顺带发现 | api 模式公开配置仅邮箱时，登录抽屉先按缺省「手机号 + 邮箱」渲染 Tab、配置回来后移除（闪一帧；线上两种均开不可见） | **已收口（V1.4-4）** |
| `reviews/code-v1.3-6b-register.md` M-4 / L-1 / L-2 / 复审低 ①～③ | M-4 已于 V1.4-5 收口；L-1（冷却重发不扣 IP 额度）、L-2（日帽前置不写 60s 冷却）、邮件真实收件箱每小时上限、并发注册 `raceOwner` 不白占额度均已收口（单 IP 20 封/时与 Resend 90 封日帽为免费档取舍，用户暂不升级 Resend） | **已收口（V1.4-6a）** |
| `reviews/code-v1.4-5.md` M-1～M-4 / L-1 / L-3 | M-1 公域媒体 6 处补查作者封禁与冷静期；M-2 `gsReleaseLock` Lua 原子释放（兼收口 `code-v1.3-4a` L-2）；M-3 `/login` 过期游客自愈；M-4 4 处读接口补 DB 层 `requireActiveUser`；L-1 S3 `await`+warn；L-3 `requireReadSession` 与 `bundle-budget` 增扫演示邮箱 | **已收口（V1.4-6a）** |
| `reviews/design-v1.4-5.md` M-1～M-2 / L-1～L-4 | M-1 D1 异常态隐藏吸底转化条；M-2 `EmptyState` `headingAs="h1"` + 无标题 `sr-only h1`；L-1～L-4 桌面大图收敛、顶栏中性色、18 岁单 `<label>` 补全 `aria-label`、纯文字封面底边距 | **已收口（V1.4-6a）** |
| `reviews/code-v1.4-6a.md` M-1～M-4 / L-1～L-2 | M-1 并发越过只读 `check` 回滚 60s 冷却/OTP 与小时窗；M-2 `loadPostMentionsMap` 与 `store.ts` 读时过滤封禁与冷静期；M-3 `restoreLocalPosts` 恢复 `StoredPost.mentionIds`；M-4 落地页视频/纯文字外层 `md:max-w-[460px]`；L-1 `AppRoot` 清理未用依赖；L-2 `editPost` 无序集合比对 | **已收口（V1.4-6b）** |
| `reviews/design-v1.4-6b.md` 低余项 | 评论 `@` 芯片历史 `accentChips` 可择机统一为中性色；`PublicPostPreviewPage` 顶/底栏历史 `backdrop-blur-sm` 可改实底；`composer-clear` 可补 `after:-inset-y-1`（本轮 H-1/H-2、M-1～M-4 及 `code-v1.4-6b` M-1～M-5/L-1～L-2 均已当轮清零） | 后续前端顺手 |
| `reviews/design-v1.3-6a.md` L-1/L-4/L-5 | 键盘开合时抽屉 `bottom` 直接跳变（可在 `motion-safe` 下加 200ms 过渡，真机看过再定）；电脑宽度「发起」面板离左栏触发按钮远（外壳行为）；横屏键盘弹起时抽屉滚动区接近 0 | `V1.3-6b` |
| `reviews/code-v1.3-6a.md` L-1~L-4 | `formatCompactCount` 在 99,995,000 附近显示「10,000万」（进位后应升「亿」）；指标格文本含缩写 + sr-only 完整数，`admin.spec.ts:283` 正则在 ≥10 万时会失败；`useKeyboardInset` 一个 rAF 与分享卡首帧定时器卸载未清理（有守卫）；分享卡关闭后导出画布仍留 state | `V1.3-6b` |
| `reviews/design-v1.3-4c.md` 中 8 | 漏斗「按分区」互动率 >100%（分区互动与点击口径不一）：界面已对 >100% 显示「—」，后端口径待核 | `V-AgentReviewer` 取数前 |
| `reviews/code-v1.3-4c.md` L-1/L-5 | `build-push-prod.sh` 脏工作树拒绝构建（`--allow-dirty` 逃生）；`rsync --delete dist/` 改为隔一版再清旧分块 | **已收口（V1.3-6a）** |
| `reviews/code-vw-1-io-reactor.md` L-2 | `epoll_wait` 运行期非 EINTR 错误后 Reactor 永久停机、此后子进程等待一律 cancelled 且无日志：`runChild` 检测 `reactor->stopping()` 时回退同步 `runProcess` 并告警一次 | video-worker 下次改动 |
| `reviews/code-vw-1-io-reactor.md` L-3 | `signalChildGroup` 中 `kill(-pid)` 失败回退 `kill(pid)`，子进程已回收后存在 PID 复用误杀窗口（同步版旧问题，协程版照搬）：两版统一只杀进程组 | video-worker 下次改动 |
| `reviews/code-vw-1-io-reactor.md` L-4 | 异常栈展开与外部 `request_stop` 并发时，取消回调可能在 Reactor 退出后于取消方线程就地恢复协程（窄 UAF 窗口；正常停机先 `waitAllDone` 不受影响） | video-worker 下次改动 |
| `VW-1` 非目标 | 异步信号量（`co_await sem.acquire()` 替换 `acquireSemaphoreInterruptible` 50ms 轮询）；S3 传输改 `curl_multi` 接入 epoll；io_uring（Proactor） | 视需要单列支线 |
| `VW-1` TSan | `GS_SANITIZE=thread` 已接入 CMake（本轮实跑 0 告警），但 aarch64 Docker 需 `setarch -R` 关 ASLR，未纳入 Dockerfile 门禁 | 有需要时加 `tsan` 构建目标 |
| 2026-12-10 注释审读发现（video-worker） | 中：`XAUTOCLAIM` 重复接管在途消息会抬高 PEL 投递次数，合法长任务取消重投后可能被提前判毒丸；低：`parseFfprobeJson` 字段类型不符抛 `type_error` 未捕获（走 3 次重试后毒丸收尾）；低：`RedisResultDispatcher` 连续 3 次 `XADD` 失败丢弃中间态 `processing`；低：`spawnChild` fork 后用 `execvp`（PATH 搜索，严格说非 async-signal-safe，可改 `execve` + 绝对路径） | video-worker 下次改动 |
| 2026-12-10 注释审读发现（realtime-gateway） | 中/低：停机时 `RedisWorker` 会跑完最多 4096 个排队任务，Redis 故障时每个最多 2s，可能超出 `docker stop` 宽限期，且已回 503 的握手仍会 `GETDEL` 消耗票据（建议停机后丢弃剩余任务）；低：`revalidateSessions` 任务只捕获 `sw::redis::Error`，其他异常会让 `revalidating_` 永久为 true；低（待查 uWS 源码）：`beginShutdown` 遍历 `pending_` 时 `reject` 若同步触发 `onAborted` 会边遍历边删；低：`kick` 同带 u/s 时多记用户墓碑（TS 侧目前不会同时发）；低：`onKick` 的 defer 不计入上限 | 网关下次改动 |
| HANDOFF 备忘 | `V2.0-1` 抽离时 `globalThis.crypto.getRandomValues` 在老旧 RN / 小程序需 polyfill | `V2.0-1` |

---

## 已拍板决策摘要（详见 `docs/DECISIONS.md`）

- 2026-11-24：本机 Docker → 香港内测 → 国内备案迁回；首批手机号 + 邮箱登录，`user_auth_identities` 预留微信 / Apple（微信公众号登录后期做）；引力号方案 B；路线 1 契约 + 内存先行。
- 2026-11-25：里程碑按依赖重排为 V1.1 本机 / V1.2 Docker / V1.3 上线；本机用已安装的 Docker Desktop；私信梯度改为「陌生人一条消息请求、回复后续聊，互关与搭子无限制」，聊天图片视频放 `V1.2-6`；测试与审查分级收缩；不做多 Agent 自动编排；E2E 改为三档分层（大版本收口才跑全量）；**`V1.2-5` 实时网关与 `V1.2-6` 视频 Worker 确定采用 C++20 独立微服务**（仅本机/CI 编译，转码并发锁 1）；**`V1.3-1` 内测采用香港云服务器 2C2G 月付过渡**（保障域名直连可信 HTTPS，待备案就绪零改写迁回阿里云大陆）。
- 2026-11-26：确认广场两阶段个性化推荐演进与信号实战增强 16 项拆分（`P0` / `S1`–`S5` / `P1`–`P7` / `R1`–`R6` / `G1`–`G2`）：新增 `V1.2-4b`（PG + Redis 轻量画像与四路召回/去重/打散，严禁坐标与性别年龄，配负反馈与算法关闭开关）与 `V2.0-4`（万级 DAU 触发 `pgvector` + 协同过滤 + 精排与 A/B 实验，北极星定为次周留存 + 转信号/成局率）；信号侧补齐 `V1.2-2` 多人共享临时房/退出释放名额/续时、`V1.3-2` 按需评估今日预约信号、`V2.0-2/3` 离线 Push。
- 2026-11-26（`V1.2` 技术选型拍板）：TS 后端 `Fastify 5` + `Zod`（`pino` 脱敏）、`pg` 连接池 + 纯 SQL 迁移、`@node-rs/argon2`（`19MB/t=2/p=1`）、Redis Session + HttpOnly Cookie + 自定义头 CSRF（中间件预留 `Bearer` 给 `V2.0`）、双架构原生 Docker 镜像（PG16+PostGIS / Redis 7 / MinIO / Mailpit，API 默认 `8787`）、`pnpm-workspace.yaml` 管 `server/` + `pnpm test:api`、`@aws-sdk/client-s3` + `sharp`（`V1.2-3`）、`pg_bigm`（`V1.2-4` 实测改为 PG16 原生 `2-gram + 1-gram` GIN）、C++20 网关 `uWebSockets` + `redis-plus-plus`（`V1.2-5`）、C++20 视频 Worker 参数化 `ffmpeg/ffprobe` 子进程并发锁 1（`V1.2-6`）。
- 2026-11-27（`V1.2-4` 全量审阅排期与专属表情 IP 拍板）：保留 **`V1.2-4b` → `V1.2-5` → `V1.2-6` → `V1.2-7`** 原定顺序不提前 `V1.2-7`；引力切片专属几何表情分两期落地（`V1.2-5` 一期轻量 SVG 短码 `[gs:xxx]`、`V1.2-6` 二期 `type: 'sticker'` 贴纸包）；`code-v1.2-4` M-1~M-3 及 `#tag`/`upTo`/真 `api` 浏览器烟雾小缺口并入 `V1.2-4b` 开头收口。

## 待用户后续决策

- [x] **`V1.4` 与 `V-AgentReviewer` 先后（2026-12-04 用户定）**：`V1.3-6b` → `V1.4-1`～`V1.4-6` → `V-AgentReviewer`。
- [x] **`V1.4-5` 取消游客 D1～D4（2026-12-04 用户定，详见 [V1.4-UX-ITERATION.md §6](V1.4-UX-ITERATION.md)）**：D1 分享链接未登录可看单帖只读预览 +「登录查看更多」；D2 存量游客登录 / 注册时提示并入，未并入的 30 天后清理；D3 仅 `local` 构建登录页提供「本机演示账号」一键登录；D4 **邀请码取消，从 `V1.3-6b` 起开放注册**。
- [x] **`V1.4-4` 登录页视觉方向（2026-12-07 用户拍板）**：选定 **方案 A · 轨道刻度**并已落地与发版香港。
- [x] **后端性能节点拆分（`V1.2-5` / `V1.2-6`）**：已拍板采用 **C++20** 独立微服务（网关负责长连接与 Redis Pub/Sub 扇出；视频 Worker 负责异步去位置与转码，详见 `docs/ARCHITECTURE.md §6.1`）。
- [x] **内测托管（`V1.3-1`）**：已拍板采用 **香港 2C2G 云服务器月付过渡**（配合域名 + Caddy 自动 HTTPS 直连 + 云对象存储，待企业备案后迁回国内，详见 `docs/ARCHITECTURE.md §5 & §6`）。
- [x] **`V1.1-3` 开工对齐时确认**：私信的几项默认值（已拍板：双方须正式账号、请求 ≤200 字拦截链接联系方式、日限 20 陌生人、正常 ≤500 字每分钟 20 条、回复永久升级、默认 `everyone`、忽略静默、双正式账号本机切换验闭环，见 `docs/DECISIONS.md` 2026-11-25 & `docs/DATA.md §35`）。
