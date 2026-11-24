# V1.1-1 测试报告（个人主页 `/u/:sliceId` 与关注 / 粉丝 / 互关）

- **执行角色**：`qa-engineer`
- **日期**：2026-11-24（含双审修复返工后回归复测）
- **契约基线**：`docs/DATA.md §33`（个人主页、关注/粉丝/互关三项计数与列表、广场「发现 / 同城 / 关注」三流、「互关」与「搭子」双层正交标识、拉黑全关系双向清零、`gs.follows` 本机持久化及 `site.ts` 降级兼容）
- **改动边界**：仅新增/修改 `tests/**` 与本报告 `reports/test-v1.1-1.md`，严守不改 `src/**`、`docs/**`、`.claude/**`、`reviews/**`。

---

## 一、四道验收命令结果总览（修复返工后最终实测）

| 验收项 | 命令 | 结果 | 实测明细 |
| --- | --- | --- | --- |
| 类型检查 | `pnpm typecheck` (`tsc --noEmit`) | **PASS**（0 错误） | 补齐 `tests/support/site-impl.ts` 缺失的 7 个 `DataApi` 方法后零报错 |
| 静态检查 | `pnpm lint` (`eslint .`) | **PASS**（0 错误 0 警告） | 全仓 ESLint 通过 |
| 单元与契约测试 | `pnpm test` (`vitest run --passWithNoTests`) | **PASS**（56/56 文件，2005 passed / 28 skipped，总计 2033，耗时 8.81s） | 含新增 `social-graph.contract.test.ts`（15/15 passed，0 skipped）与更新后的 `identity.test.ts`（23/23 passed，0 skipped） |
| 全量 E2E 测试 | `caffeinate -i pnpm test:e2e`（负责人终验复跑；`pgrep -f "playwright test"` 为空，`uptime` 负载 10.94 < 25） | **PASS**（**620 passed / 10 skipped / 0 failed**，总计 630，耗时 7.9m） | 全量移动 WebKit + 桌面 Chromium + 站点回归零失败；`social-graph.spec.ts` **6/6 passed**（含 P0/P1/P2 修复回归校验）；此前 QA 首轮中 `site-plaza.spec.ts:397` 在高并行下曾现 1 次跨用例删图 404 竞态，负责人复跑全量已一次性 **620/620 全绿通过** |

---

## 二、测试变更与新增覆盖明细

### 1. 既有测试夹具与隐私守卫同步
- **`tests/support/site-impl.ts`**：
  - 补齐 `DataApi` 新增的 7 个方法转发/只读降级桩，与 `src/data/site.ts` §33.5 完全对齐：`getUserProfile`（正式引力号或不存在返回 `null`，已存在访客返回计数全 0 / 关系全 `false` / `postCount: 0` 只读视图）、`listUserPosts`（空页）、`followUser` / `unfollowUser`（`not_implemented`）、`listFollows`（空页 `total: 0`）、`getSocialCounts`（全 0）、`getSocialRelations`（`{}`）。
- **`tests/unit/identity.test.ts`**：
  - 将 `createLocalApi` 方法清单由 48 个更新为 **55 个**（纳入上述 7 个方法，继续断言不含 `seed` / `prune`），并同步加入逐方法参数透传与返回值校验。
- **`tests/e2e/helpers.ts`**：
  - `ALLOWED_KEYS` 补充 `'gs.follows'`；
  - `assertPrivacy(page)` 增加 `gs.follows` 结构与红线校验：禁止坐标键与明文凭证键，数组每项严格仅含 `['createdAt', 'followeeId', 'followerId']` 3 键，非自关注，非 `demo-` 发起方，合法 ISO 时间。

### 2. 新增契约单测：`tests/unit/social-graph.contract.test.ts`（15/15 PASS）
1. **个人主页查询、大小写兼容、演示/游客支持与键集契约（3 例）**：
   - `/u/:sliceId` 对 `XL` / `GS` 引力号大小写不敏感且去首尾空白查找，返回规范大写 `sliceId` 与正确 `isMe`；
   - 无 `sliceId` 的未升级游客与演示访客按 `visitorId` 查找；`SeedVisitorInput.bio` 写入内部 `AccountState.bio` 且不挂进 `VisitorPublic`；`ensureDemoPosts` 生成的 12 位演示作者 `demo-pv-${cityId}-0..11` 均含非空短简介 `bio`（≤ 80 字）；无效/空 `handle` 返回 `null`；
   - `VisitorPublic` 4 键（游客/演示）与 `PostView` 19 键契约未被破坏；`listUserPosts` 过滤举报隐藏帖、分页排序正确，且 7 个新增方法对非法 `viewerId` 均抛 `unauthorized`。
2. **关注 / 回关 / 取关、幂等性与频控（3 例）**：
   - 关注、回关成立 `isMutual: true` 与 `mutualCount` 双方自增、单向取关不波及对方关注边；
   - 重复 `followUser` / `unfollowUser` 幂等；重复关注已关注对象与取关均不消耗小时频控；第 61 个新关注目标触发 `rate_limited`（`关注操作太频繁了，稍后再试`），推进 60 分钟窗口恢复；
   - 禁止自关注（`forbidden` / `不能关注自己`）、自取关（`forbidden` / `不能对当前账号执行此操作`）、注销冷静期关注拦截与撤销恢复、目标不存在 `not_found`。
3. **三 Tab 列表、排序、游标分页、`viewerId` 视角与计数一致性（2 例）**：
   - `listFollows`（`following` / `followers` / `mutual`）排序满足 `followedAt DESC, userId ASC`（同刻按 ID 升序，互关取双方较晚时刻 `laterIso`）；默认分页 `FOLLOWS_PAGE_SIZE (40)`，传 150 截断至 `FOLLOWS_LIMIT_MAX (100)`；第 1 页末条被取关后凭旧游标续拉不重不漏；非法 `tab` / `cursor` / `limit` 抛 `invalid_input`；
   - 每项 `relation` 严格按 **`viewerId` 视角**计算；在包含跨人拉黑与 `prune` 清理演示访客后，`counts` 与 `listFollows(...).total` 依然 100% 一致；`getSocialRelations` 去重、跳空串、对自身/拉黑/不存在返回全 `false`、上限截断 100。
4. **双层关系严格正交（1 例）**：
   - `removeBuddy` 后仍保持关注/互关与三项计数；`unfollowUser` 后仍保持搭子关系与 `listBuddies` 条目。
5. **拉黑双向清零与防探测（1 例）**：
   - `block(A, B)` 自动双向清除 `A→B` / `B→A` 关注边、互关、搭子与双方意愿；双向 `getUserProfile` 返回 `null`、`listUserPosts` 返回空、`listFollows` 双向过滤（含第三方视角）、`getSocialRelations` 全 `false`、关注流不可见；双方 `followUser` 均被拒 `forbidden`（中性文案 `'暂时无法关注该用户'` 不含「拉黑」）。
6. **广场三流 `listPosts`（1 例）**：
   - `'local'`（缺省/显式）按 `cityId` / `slice` / `sort` 兼容既往；`'discover'` 忽略 `cityId` 聚合跨城、默认按衰减综合热度公式排序并服从显式 `sort: 'hot' | 'latest'`；`'following'` 忽略 `cityId` 仅返回已关注作者可见帖子并保留 `slice` 筛选与 `sort: 'hot'`。
7. **生命周期、持久化、隐私守卫与 `site.ts` 降级（4 例）**：
   - 游客原地升级保持关注与粉丝；游客登录合并至已有正式账号无损迁移关注与粉丝、自动去自关注、保留较早时间、拉黑冲突优先清除；
   - 7 天注销期满彻底清理关注边与频控；`prune` 保护真实访客对固定 ID 演示作者的关注并在重建后恢复；
   - `exportLocalFollows()` / `restoreLocalFollows(raw)` 防御非数组/空或超长 ID/自关注/`demo-` 发起方/非严格 ISO/未来 >24h 时间/重复边与 1000 条截断；编译期类型守卫 `ViewsContainNoCoordinates` / `ViewsContainNoRawCredentials` 与运行时深度键名扫描全部通过；
   - `createSiteApi` 验证 `followUser`/`unfollowUser` 抛 `not_implemented`、`getUserProfile` 只读降级、`listPosts` `following` 不发网直接空页、`discover` 发 `cityId: null`。

### 3. 新增与回归增强 Playwright E2E：`tests/e2e/social-graph.spec.ts`（6/6 PASS）

| 场景 | mobile（375×812 WebKit） | desktop（1280×800 Chromium） | 核心验证点与双审修复回归校验 |
| --- | --- | --- | --- |
| 1. 广场三流 + 演示作者主页 + 刷新保留关注流 | **PASS**（4.8s） | **PASS**（4.1s） | `plaza-feed-tabs` 默认 `plaza-tab-local` 且绑定 `aria-controls="plaza-feed-panel"` / `role="tabpanel"`；切 `plaza-tab-discover` 隐藏城市筛选；切 `plaza-tab-following` 见 `plaza-following-empty` 点 `plaza-go-discover` 回发现；进详情校验 `post-author-bar` / `post-author-follow` / `comment-author-link` → 点 `post-author-link` 进 `/u/demo-pv-...` 校验 `user-profile`、`profile-name`、`profile-guest-hint`、`profile-bio`、`profile-post-count`、三项计数 → `profile-follow-btn` 关注 → 回广场切 `plaza-tab-following` 可见作者帖 → `page.reload()` 刷新后关注流与状态保留 |
| 2. 双正式账号闭环 + **`plazaSession` 跨账号隔离回归（Code P1-1）** | **PASS**（10.6s） | **PASS**（10.7s） | 账号 A 升级设简介，点 `me-open-profile` 验 `profile-posts-empty` 与 `profile-share-btn`，发真实帖子后登出；账号 B 升级后直达 `/u/${sliceIdA.toLowerCase()}` 自动规范化至大写 URL，关注 A 后进广场切「关注」Tab 看到 A 帖并缓存进 `plazaSession`，随后登出；**回归校验**：同标签页重登账号 A 后首次进广场自动复位默认「同城」Tab（不残留 B 的「关注」Tab），切到「关注」Tab 呈现 `plaza-following-empty` 且 `post-card` 数为 0；继而进 `/me/follows?tab=followers` 回关 B 成立 `1/1/1` 与 `mutual-badge`、`noOverflow`、`assertPrivacy` |
| 3. 双层标识「搭子 + 互关」+ **`PostCard` 双徽章几何回归（Design P0）** + 拉黑双向清零 | **PASS**（23.3s） | **PASS**（19.6s） | 账号 A 改较长昵称「长名字甲搭子测试」并发帖，与账号 B 同会话碰面成搭子并互关；**回归校验**：广场「关注」流中 `PostCard` 同时渲染 `buddy-badge` + `mutual-badge`，实测作者代号 `boundingBox().width > 0` 且严格位于 `post-card-like` 心形 SVG 左侧、双徽章独立成行位于作者行上方且与 `post-card-like` 触控热区零二维碰撞、无横向溢出；随后验「我的 → 搭子」与对方主页双层并排展示，右上角 `profile-more` 拉黑后立即呈现中性 `profile-missing`（不含「拉黑」），回「我的」搭子与三项计数全归 `0`，回广场验证「关注」流空态且「同城」流也不可见对方帖子，`noOverflow` + `assertPrivacy` 全过 |

---

## 三、已知观察项与执行备注

1. **`site-plaza.spec.ts:397` 跨用例并行删图 404 竞态（非 V1.1-1 回归）**：在全量 5-worker 并行跑 `pnpm test:e2e` 时，`site-plaza.spec.ts` 中「删帖连带删图」用例与「双访客转成信号」用例共享同一本地假后端 `127.0.0.1:5197`，前者在后者读取广场列表并渲染卡片封面图瞬间删掉了前者的帖子图片（`GET /functions/v1/app/api/post-images/90cc9ab3-fc58-4551-aed1-43a0647ab578` 返回 404），触发 `consoleErrors` 断言；独立复跑 `pnpm exec playwright test tests/e2e/site/site-plaza.spec.ts` **16/16 passed（19.3s）** 零报错。
2. **验证码同号同用途 60 秒冷却**：同号在同一分钟内若再次以 `login_or_register` 登录会命中 `AUTH_CODE_COOLDOWN_SECONDS (60s)`；E2E 场景 3 中通过为双账号各绑定邮箱，首轮回登用手机号、次轮回登用绑定邮箱，在真实风控下 23 秒内完成多轮切换闭环（同时覆盖邮箱登录链路）。
3. **`follows-load-more` 分页按钮**：40 条/页的游标加载与 100 条上限已由 `social-graph.contract.test.ts` 完整验证（含第 1 页末条取关后游标稳定性）；因前端发关注受每小时 60 次风控且纯 UI 建 41 个独立账号较慢，E2E 未强行铺 41 账号触发分页按钮。
4. **运行环境防休眠**：使用 `caffeinate -i pnpm test:e2e` 避免宿主机中途休眠导致时钟跳变超时。
