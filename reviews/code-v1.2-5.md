# code-v1.2-5 · 实时网关 + 发布点 + 前端数据层 + 表情（R1，高风险档）

审查对象：未提交工作树（`git diff` + 新文件），不含 `src/app/**` 实时钩子（frontend-engineer 仍在改，另行补审）。

## 结论：REQUEST CHANGES（高 2｜中 2｜低 4）

验证：
- `pnpm typecheck` 通过，`pnpm lint` 通过。
- `pnpm test`：2315 通过，**1 失败**（bundle-budget，见 H2）。
- `pnpm test:api`：47 通过，1 跳过（realtime 第 8 条网关 E2E 需要 `GS_RT_GATEWAY_BIN`）。
- 对运行中的 `gravityslice-realtime-1` 做了手工实测，只写临时 Redis 键（30–120s TTL，随机 UUID 和会话哈希，已清理）。结果：
  - 无 Origin 或 Origin 不在白名单返回 403，缺票据返回 401；
  - 握手只回 `gs.v1`，同一票据重放被拒；
  - 下行帧不带 `to`，未知 ref 字段被丢弃；ping 回 pong；
  - 同一用户第 6 条连接挤掉最旧的一条（4009）；非法上行帧关 1008；按会话踢线关 4001；
  - 300 次握手中途断开后 `pending_upgrades=0`，进程无崩溃无重启；
  - 网关日志只有关闭码和连接数。
- 抽查过、无问题的点：
  - 网关线程边界（连接表只在循环线程，Loop::defer 回投，有界队列）；onAborted 用 weak_ptr，res 只在 `!aborted && !done` 时访问；
  - GETDEL 一次性核销，票据只以哈希跨线程；依赖用 URL_HASH 加 sha256 校验；运行镜像以非 root 用户运行；
  - `onCommit` 在 BEGIN 前和 finally 里都会清空，ROLLBACK 时丢弃（api 测试 6 覆盖）；
  - 拉黑只通知发起人；通知只在实际写入时发；事件不含正文、昵称、坐标；
  - 前端 `realtime.ts` 实现是单独的懒加载分块（不在首包）；表情 `href` 只拼白名单 code，无 `dangerouslySetInnerHTML`。

## 阻塞问题

**H1 已读事件推给对方，形成新的「已读回执」侧信道**
- 位置：`server/src/services/dm.service.ts:806-809`；契约 `docs/data/v1.2-5-realtime.md §2.3` 第 2 行；`tests/api/realtime.api.test.ts:178-198`。
- 问题：HTTP 侧对方根本看不到我的已读水位。`convReadSide` 只返回查看者自己的那一边，产品没有已读回执。现在一标已读，就给**对方**推一条带 `convId` 的 `dm` 事件。对方没有可刷新的内容，却能凭事件到达的时刻知道「对方刚读了我的消息」。
- 失败场景：陌生人 A 给 B 发一条消息请求，然后在开发者工具里盯着 WS。B 打开请求的那一刻，A 收到 `{"type":"dm","ref":{"convId":…}}`。即使 B 随后忽略也不回复，A 也已经知道 B 在线并且读过了。这和契约专门防范的「拉黑时序探测」是同一类问题，违背「只发给本就有权知道的人」这条原则。
- 改法：
  - 接收者改为 `[viewerId]`，只同步本人其他端的未读角标（这才是真正需要刷新的视图）。
  - 契约 §2.3 该行改成「仅本人」。
  - api 测试 3 改为断言「对方收不到，本人收到」。
  - 以后如果产品要做已读回执，再随契约一起放开。

**H2 首包门禁失败（api 首包 150.4KB，预算 150KB）**
- 位置：`tests/unit/bundle-budget.test.ts:176`。
- 失败输出：`全口径 150.4KB（预算 150KB）`。首包里有 `realtime-*.js` 0.6KB，即 `src/app` 的实时订阅钩子（`loadRealtimeClient` / `visibilitychange` / `rtStatus`），另有表情相关增量。
- 数据层本身合规：`src/data/realtime.ts` 是懒加载分块，首包只多出 `index.api` 里的 `loadRealtimeClient` 一行。
- 改法（交给 frontend-engineer）：
  - 把 AppShell 的实时钩子模块改成 effect 内 `import()`，或并进已有的懒加载分块；
  - 或者从表情首包路径再省 0.5KB 以上；
  - 目标：`pnpm test` 全绿，留出不少于 1KB 余量。

## 遗留小项
- 中｜`src/data/realtime.ts:257-267` 打开超过 5 个标签页会循环挤线：4009 按普通退避处理，而 attempt 在上一次 open 时已归零，约 1 秒就重连，又挤掉另一个标签。这样每秒都在换票据、全量 resync，直到撞上 429。改法：4009 用 `scheduleReconnect(true)`（30 秒），或者页面隐藏时不重连、等 `resume()`。契约 §3.5 同步改。
- 中｜网关的握手、中途断开、4008、1001 停机都没有自动化测试：api 测试 8 默认跳过，ctest 只测纯逻辑。4008 在 Docker Desktop 下无法用暂停客户端复现，端口代理会把数据读走，9000 条事件也没触发。SIGTERM 时以 1001 关闭全部连接和 ASan 零泄漏，本轮没有证据。改法：在 compose 网络内加一个可选的 `test:rt` 脚本（容器内客户端直连），让第 8 条在本机默认跑；4008 用容器内不读数据的 raw socket 验证。
- 低｜`gateway.cpp:83-86` 与 `completeUpgrade` 之间有竞态：EXISTS 通过后、升级完成前，如果用户恰好退出登录，踢线消息会先到，连接会以失效会话存活最多 5 分钟，直到复验。事件只含 ID，HTTP 仍会重新鉴权，影响很小。可在 `onOpen` 后把该会话登记进「最近被踢」短 TTL 集合再比对，也可以接受现状。
- 低｜`docker-compose.yml` 中 `realtime` 绑定 `0.0.0.0:8788`，`/metrics` 也暴露在宿主上（只有计数，不含 ID）。V1.3 上线时 Caddy 只反代 `/rt`，或者端口改为 `127.0.0.1:` 绑定。
- 低｜`Dockerfile` 里的 `debian:bookworm`、`bookworm-slim` 没有按 digest 锁定，与 deps.lock 的锁定力度不一致。
- 低｜`main.cpp:22` 的注释说 SA_RESTART 会让 epoll_wait 自动重启，不准确：Linux 下 epoll_wait 遇信号总是返回 EINTR，由 uSockets 自己重试。只需改注释。

## 复审（第一部分：H1 与 4009 中项的修复 diff）

- **H1 关闭。**
  - `server/src/services/dm.service.ts:806-810`：标已读事件的接收者改为 `[viewerId]`，仍然只在已读水位前进时推送。
  - `tests/api/realtime.api.test.ts:193-197`：断言事件只发给本人，对方 a 收不到；重复标已读不再推送。
  - 契约 §2.3 第 2 行已同步。
  - `realtime.api.test.ts`：7 通过、1 跳过。
- **4009 循环挤线中项已修复。**
  - `src/data/realtime.ts:74,118-120,178,269-272,294-300`：收到 4009 后连接进入停泊状态，状态为 `closed`，各钩子回落到原来的轮询间隔。之后只有 `resume()` 时再连一次；`halt()` 会清掉停泊标记。
  - 契约 §3.5 已同步。
  - `tests/unit/realtime.test.ts`：13 通过。
- 本节没有新增问题。H2（首包）和前端实时接入，等复审第二部分。

## 复审（第二部分：H2 与前端实时接入）

- **H2 关闭。** 本机跑了 `pnpm test`：2317 通过（含 bundle-budget）；typecheck 和 lint 也通过。自己构建了一次 api 产物，沿首包静态链统计 gzip 为 **149.24KB**。首包里没有 `realtimeWire`、`shellBackground`、`watchSystemNotify`、表情相关分块，也没有客户端实现：`AppRoot` 在 effect 里 `import('@/app/shell/shellBackground')`，客户端实现再经 `loadRealtimeClient()` 二次懒加载。余量只剩 0.76KB，见下方小项。
- **4001 和 4009 都会回落轮询。** 客户端状态变成 `closed` 时，`realtimeWire` 的 setStatus 把 open 置为 false 并通知各订阅，`setRtLive(false)` 生效：外壳三个钩子回到 5 秒或 15 秒轮询，DmRoom 和 MeetRoom 的 `useRealtime` 也会把 live 设为 false。4009 停泊后，页面回到前台或网络恢复时经 `resume()` 重试；4001 不重连，要等 visitorId 变化后重新 start。
- **换号和退出没有跨账号串号。**
  - `connectRealtime` 开头会先调 `current?.()` 断开旧的那次；`disconnect` 用 `current !== disconnect` 判断，如果已经被新的一次取代，就不会把新连接 stop 掉。
  - 旧的 `loadRealtimeClient` 迟到返回时，`alive=false` 保证不再接线。
  - 客户端层 `halt()` 会推进 generation，并把旧 socket 的回调全部置空，旧票据迟到也会被丢弃；新票据按当前 Cookie 会话签发。
  - 四个 refresh 回调只依赖 visitorId，引用稳定，不会让 effect 反复重启、反复重连。
- **事件只触发拉取。** `subscribeRealtime` 命中后只调 `refresh` 或 `reload`（300ms 合并），不读事件内容改状态；按 convId 或 roomId 过滤，空 ref 和 resync 都按命中处理。
- **系统提醒行为基本保持。** `watchSystemNotify` 和原钩子逻辑一致：开关、权限、seen 集合、后台横幅或前台 toast、本机写入后 1.5 秒和 6 秒各补查一次。停止时会清理定时器、监听和订阅。
- 表情改名为 `gsEmojiText.ts` 后，`href` 仍然只拼白名单 code，仓库里没有 `dangerouslySetInnerHTML`。
- 本节**没有新的高问题**。新增两条遗留小项：
  - 低｜`src/app/notify/watchSystemNotify.ts` 只订阅了 `signal|meet`，没订阅 `notify`。成就通知由 `emitAchievementNotification` 发出 `notify` 事件，通道 open 时，非碰面途径解锁的成就（例如搭子成就）最长要等 60 秒才弹横幅，原先是 15 秒以内。改为订阅 `signal|meet|notify` 即可。
  - 低｜api 首包余量只剩 0.76KB，下一个往首包加东西的里程碑大概率会撞线，应在 STATUS 里登记，作为 `V1.1-7` 类瘦身的待办。
