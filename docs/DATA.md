# DATA.md — 数据层契约（唯一事实来源）

> 后端维护。`src/data/` 的实现必须符合本文档；代码与本文档不一致时，以本文档为准，改契约需负责人确认。
> 界面代码不直接访问存储或网络，只调用 `src/data` 导出的函数。内存实现（`local`）、站点基线实现（`site`）与 V1.2 独立后端实现（`api`）必须通过同一组契约测试（`tests/**`，测试工程师负责）。
> 更新日期：2026-11-24（§1–§31 为已实现比赛版全量契约基线；`V1.0-2` 起按正式版路线顺延追加 §32+ 契约章节）
> **里程碑编号说明（2026-11-25）**：里程碑已重排，§32–§33 中出现的旧编号按此对照——`V1.0-1` 独立后端 → `V1.2-1`~`V1.2-4`；`V1.0-3` 黑名单管理 → `V1.1-4`；`V1.1-3` 私信不变（实时推送移到 `V1.2-5`）。私信准入以 `CLAUDE.md` 红线与 `docs/ROADMAP.md` 模块 3 为准（陌生人一条消息请求），`V1.1-3` 开工时在本文件 §35 定契约。

## 快速定位目录（按业务域跳读，严禁通读全文）

> 自 `V1.2-2` 起，新增后端契约独立落盘至 `docs/data/<milestone>-<domain>.md`，此处仅登记索引；历史基线 §0–§41 按下列行号跳读（用 `StartLine`/`EndLine` 定向读取）。

| 业务域 / 阶段 | 章节范围 | 行号范围 | 说明 |
| --- | --- | --- | --- |
| **总红线与基础实体** | §0–§6 | L24–L309 | 坐标/隐私红线、基础结构、距离排序、错误码 |
| **内存 / 站点基线与定位演示** | §7–§13 | L310–L839 | `DataStore`/`DataApi`、地点表、站点频控、模式切换 |
| **信号、回应、接头与搭子** | §14–§19 | L840–L1286 | 回应流转、接头房间、人满、搭子、拉黑、地点搜索 |
| **广场图文、视频、评论与转信号** | §20–§31 | L1287–L2092 | 帖子、裁剪、标题封面、视频去位置、同感收藏、评论、转信号、刷新恢复 |
| **账号体系与密码登录** | §32、§39 | L2093–L2199, L3044–L3141 | 手机/邮箱 OTP、引力号、靓号池、7 天注销、密码双因子 |
| **关注图谱、互动通知与私信** | §33–§35 | L2200–L2720 | 关注/互关、通知聚合直达、陌生人 1 条消息请求 |
| **隐私中心、搜索、足迹与首包** | §36–§38、§40 | L2721–L3043, L3142–L3177 | 黑名单、昵称/帖子搜索、草稿足迹成就、首包 `<150KB` 口径 |
| **`V1.2-1` 独立后端基座与 `HttpApi`** | §41 | L3178–L3267 | Docker 5 容器、SQL 迁移、盲索引/Argon2id/Redis Lua、20 路由 |
| **`V1.2-2+` 独立后端与上线分拆契约** | `docs/data/` | [v1.2-2-signals.md](data/v1.2-2-signals.md) · [v1.2-3-plaza.md](data/v1.2-3-plaza.md) · [v1.2-4-social.md](data/v1.2-4-social.md) · [v1.2-4b-recommend.md](data/v1.2-4b-recommend.md) · [v1.2-5-realtime.md](data/v1.2-5-realtime.md) · [v1.2-6-media-stickers.md](data/v1.2-6-media-stickers.md) · [v1.2-7-admin.md](data/v1.2-7-admin.md) · [v1.3-1-launch.md](data/v1.3-1-launch.md) · [v1.3-2-ops-curation.md](data/v1.3-2-ops-curation.md) · [v1.3-3-auth-guest-slices.md](data/v1.3-3-auth-guest-slices.md) · [v1.3-4-plaza-search-metrics.md](data/v1.3-4-plaza-search-metrics.md) · [v1.3-5-sms-login.md](data/v1.3-5-sms-login.md) · [v1.4-5-no-guest.md](data/v1.4-5-no-guest.md) · [v1.4-6-polish-and-mentions.md](data/v1.4-6-polish-and-mentions.md) | `V1.2-2` 信号与接头房间；`V1.2-3` 广场内容、RustFS 直传、`P1`–`P4` 与高德地点搜索代理；`V1.2-4` 社交、通知、私信、2-gram GIN 中文搜索与 `P5`–`P6`；`V1.2-4b` 广场轻量推荐（R1–R3）与 `V1.2-4` 遗留收口；`V1.2-5` C++20 实时网关（票据鉴权 + 瘦事件）与 `[gs:xxx]` 内置表情；`V1.2-6` C++20 异步视频安全转码 Worker + 聊天图片视频 + 二期「切片精灵」贴纸包；`V1.2-7` 管理后台 `/api/admin/**`、处罚与申诉、`trustProxy` 与 Argon2id 并发保护；`V1.3-1` 香港种子内测上线；`V1.3-2` 云存储/CDN、可插拔图文机审、Sentry/可观测性、`R4` 漏斗、`P7` 精选专题、DeepSeek 转信号与 `site` 模式退役；`V1.3-3` 引力号密码一步直登/三步改密/忘记密码、游客只读边界收紧、第 7 切片「其他」与双选发起；`V1.3-4` 广场四频道与分区、探索热榜、后台大屏；`V1.3-5` 阿里云号码认证短信登录；`V1.4-5` 取消游客访问、D1 单帖只读分享落地、D2 存量游客并入与 30 天清理、D3 本机演示登录；**`V1.4-6` 个人主页搭子数、发帖正文 `@` 提及与安全防刷收口**；内部组件（对外零协议变化）：[vw-1-io-reactor.md](data/vw-1-io-reactor.md) `VW-1` video-worker epoll IoReactor + 协程 I/O awaiter |

## 0. 总红线

1. **任何函数返回值不含坐标字段**（类型层面禁止，见 §1.3 编译期守卫）；坐标只在写入前吸附后存库，读取路径永不外泄。
2. 所有时间判断（过期、只读）以数据层时钟为准；前端倒计时只用于展示。
3. 拉黑双向生效：互相看不到信号、不能回应、不能同意/婉拒、不能发消息。
4. 错误一律抛 `DataError`，`reason` 为可直接展示给用户的中文（见 §6）。

## 1. 数据结构契约

字段名是契约，**不可改名**；实现可新增字段（如 `Signal.endedAt`），新增须在本文档登记。

### 1.1 基础枚举与常量

```ts
export type SliceKey = 'fresh-air' | 'coffee' | 'meal' | 'basketball' | 'badminton' | 'gaming'

export interface SliceDef {
  key: SliceKey
  name: string   // 界面中文名
  order: number  // 切片栏排序，1 起
}

export const SLICES: readonly SliceDef[] = [
  { key: 'fresh-air', name: '下楼放风', order: 1 },
  { key: 'coffee',    name: '咖啡',     order: 2 },
  { key: 'meal',      name: '饭搭子',   order: 3 },
  { key: 'basketball',name: '篮球',     order: 4 },
  { key: 'badminton', name: '羽毛球',   order: 5 },
  { key: 'gaming',    name: '开黑',     order: 6 },
]

export type TtlMinutes = 15 | 30 | 60 | 120
export const TTL_MINUTES: readonly TtlMinutes[] = [15, 30, 60, 120]

export type RadiusMeters = 500 | 2000 | 5000 | 50000   // 50000 = 「同城」（M1.5-2 新增，见 §10）
export const CITY_RADIUS_METERS = 50000
export const RADIUS_OPTIONS: readonly RadiusMeters[] = [500, 2000, 5000, CITY_RADIUS_METERS]

export const MAX_ACTIVE_SIGNALS = 3   // 同一访客同时进行中的信号上限（M2-2 起，另加每切片 1 条，见 §11.3）

export type SignalStatus = 'active' | 'collapsed' | 'expired' | 'removed'
export type ResponseStatus = 'pending' | 'accepted' | 'declined'
export type ReportTargetType = 'signal' | 'visitor'
```

所有时间字段（`createdAt` / `expiresAt` / `endedAt` / `ageConfirmedAt`）为 ISO 8601 字符串（UTC）。

### 1.2 实体

```ts
export interface Visitor {
  id: string
  name: string                    // 自动中文代号，如「散步的企鹅」
  avatarSeed: string              // 头像生成种子
  ageConfirmedAt: string | null   // 年满 18 确认时刻，未确认为 null
  createdAt: string
}

export interface Signal {
  id: string
  visitorId: string               // 发起人
  slice: SliceKey
  latGrid: number                 // 约 200m 网格吸附后的粗坐标，仅存库，绝不返回
  lngGrid: number
  placeLabel: string              // 发起人自填模糊地标，1–30 字
  note: string                    // 一句话，0–40 字
  need: number                    // 还缺几人，1–9 整数
  ttlMinutes: TtlMinutes
  status: SignalStatus
  isDemo: boolean                 // 演示信号标记
  expiresAt: string
  createdAt: string
  endedAt: string | null          // 附加字段：进入 collapsed/expired/removed 的时刻，用于接头房间 2 小时只读判定
}

export interface Response {
  id: string
  signalId: string
  responderId: string
  status: ResponseStatus
  createdAt: string
}

export interface MeetRoom {
  id: string
  signalId: string
  initiatorId: string             // 信号发起人
  responderId: string             // 被同意的回应者
  createdAt: string
}

export interface MeetMessage {
  id: string
  roomId: string
  senderId: string
  text: string                    // 1–40 字
  createdAt: string
}

export interface Report {
  id: string
  reporterId: string
  targetType: ReportTargetType
  targetId: string
  reason: string
  createdAt: string
}

export interface Block {
  blockerId: string
  blockedId: string
  createdAt: string
}
```

唯一性约束（两套实现都必须保证）：

| 实体 | 约束 |
| --- | --- |
| Signal | 同一 visitor 同时 `status='active'` 至多 `MAX_ACTIVE_SIGNALS`（3）条，且每个切片至多 1 条（2026-11-09 用户决定，取代「一人一信号」）；发新信号**不**结束旧信号，旧信号只由本人手动结束或到期结束 |
| Response | `(signalId, responderId)` 唯一 |
| MeetRoom | `(signalId, responderId)` 唯一 |
| Report | `(reporterId, targetType, targetId)` 唯一（重复举报幂等） |
| Block | `(blockerId, blockedId)` 有向唯一；生效按双向判定 |

### 1.3 对外视图类型（返回值形状）

```ts
export interface VisitorPublic {
  id: string
  name: string
  avatarSeed: string
}

/** 对外信号视图：不含任何坐标字段 */
export interface SignalView {
  id: string
  slice: SliceKey
  initiator: VisitorPublic
  placeLabel: string
  note: string
  need: number
  ttlMinutes: TtlMinutes
  status: SignalStatus
  isDemo: boolean
  responseCount: number           // 非 declined 的回应数
  myResponse: ResponseStatus | null   // 查看者本人对这条信号的回应状态，见 §14.1（M3-1 新增）
  expiresAt: string
  endedAt: string | null
  createdAt: string
}

export interface NearbySignal extends SignalView {
  distanceBand: DistanceBand      // 见 §3
}

export interface ResponseView extends Response {
  responder: VisitorPublic
}
```

编译期守卫（`src/data/store.ts` 已内置）：给 `SignalView`/`NearbySignal`/`ResponseView`/`MeetRoom`/`MeetMessage`/`Visitor`/`Report`/`Block` 任一类型加上 `lat`/`lng`/`latGrid`/`lngGrid`/`latitude`/`longitude`/`coordinate(s)`/`origin` 字段，`ViewsContainNoCoordinates` 类型即编译报错。站点实现同样不得在返回值中携带坐标。

## 2. 函数契约（`src/data` 对外接口）

```ts
export interface DataStore {
  ensureVisitor(input?: EnsureVisitorInput): Visitor
  getVisitor(visitorId: string): Visitor | null
  updateVisitorName(visitorId: string, name: string): Visitor   // M2-2 新增，见 §11.2

  getNearbySignals(viewerId: string, query: NearbyQuery): NearbySignal[]
  emitSignal(visitorId: string, input: EmitSignalInput): SignalView
  collapseSignal(visitorId: string, signalId: string): void
  getSignal(viewerId: string, signalId: string): SignalView | null
  listMySignals(visitorId: string): SignalView[]

  respond(visitorId: string, signalId: string): Response
  listResponses(viewerId: string, signalId: string): ResponseView[]
  accept(visitorId: string, responseId: string): MeetRoom
  decline(visitorId: string, responseId: string): Response

  getMeetRoom(visitorId: string, signalId: string): MeetRoom | null
  getMeetRoomById(visitorId: string, roomId: string): MeetRoomView | null   // M3-2 新增，见 §15
  listMyMeetRooms(visitorId: string): MeetRoomView[]                        // M3-2 新增，见 §15
  listMeetMessages(visitorId: string, roomId: string): MeetMessage[]
  sendMeetMessage(visitorId: string, roomId: string, text: string): MeetMessage

  report(visitorId: string, input: ReportInput): Report
  block(visitorId: string, targetVisitorId: string): Block

  seed(input: SeedInput): SeedResult   // 仅内存实现提供，站点实现禁止，见 §7.3
}

export interface EnsureVisitorInput {
  id?: string                 // 传入且已存在 → 幂等返回；传入但不存在 → 用该 id 创建
  name?: string               // 缺省自动生成中文代号
  avatarSeed?: string         // 缺省自动生成
  ageConfirmedAt?: string | null  // 年满 18 确认；已有值不会被覆盖
}

export interface EmitSignalInput {
  slice: SliceKey
  lat: number                 // 精确定位，立即吸附约 200m 网格后存 latGrid/lngGrid
  lng: number
  placeLabel: string          // 1–30 字，过敏感词
  note: string                // 0–40 字，过敏感词
  need: number                // 1–9 整数
  ttlMinutes: TtlMinutes
  isDemo?: boolean            // 缺省 false
}

export interface NearbyQuery {
  slice: SliceKey
  origin: { lat: number; lng: number }   // 查询原点，先吸附约 100m 网格
  radiusMeters: RadiusMeters
}

export interface ReportInput {
  targetType: ReportTargetType
  targetId: string
  reason: string
}
```

### 2.1 各函数行为

| 函数 | 行为与权限 | 幂等性 | 典型错误 reason |
| --- | --- | --- | --- |
| `ensureVisitor` | 无参调用即「访客一键进入」：自动生成代号与头像种子 | 同 id 重复调用返回已有记录 | `代号不能超过 20 字` |
| `getVisitor` | 任意调用；不存在返回 `null` | — | — |
| `updateVisitorName` | M2-2 新增。仅本人；按 §5 校验（1–20 字、敏感词）；站点实现每访客每天最多 5 次 | 同名重复调用结果一致 | `代号不能为空`、`代号不能超过 20 字`、`代号包含敏感词「××」，请修改后重试`、`改得太频繁了，明天再试`（仅站点实现） |
| `getNearbySignals` | 原点吸附 100m → 包围盒粗筛 → Haversine 精算；只返回 `active` 且未过期（读取时把到期信号状态落为 `expired`）；排除本人发起的、双向拉黑的、`removed` 的；排序见 §3；返回值含 `distanceBand`、`placeLabel`，绝不含坐标 | 纯读（附带惰性过期副作用） | `未知的话题`、`定位坐标无效…`、`无效的搜索半径`、`访客不存在` |
| `emitSignal` | 访客须已确认年满 18 岁；字段校验全部通过后检查本人进行中信号（先惰性落过期）：同切片已有 `active` → 抛错；`active` 已达 3 条 → 抛错；**不**自动结束旧信号。通过后吸附 200m 网格入库；返回不含坐标的 `SignalView`。检查与写入在同一同步操作内（站点实现用占位表，§12.4） | — | `请先确认年满 18 岁`、`你已有一条进行中的「篮球」信号，结束它后再发`（切片名按 `SLICES`）、`最多同时进行 3 条信号，先结束一条再发`、`请填写一个模糊地标`、`地标不能超过 30 字`、`一句话包含敏感词「××」，请修改后重试`、`还缺的人数需要是 1–9 的整数`、`有效期只能是 15/30/60/120 分钟` |
| `collapseSignal` | 仅本人；仅 `active` 可结束 | — | `只能结束自己发起的信号`、`该信号已经结束` |
| `getSignal` | 补充接口：详情抽屉用。非本人时，`removed` 或双向拉黑一律返回 `null` | — | — |
| `listMySignals` | 补充接口：「我的」页用；返回本人全部信号（含历史），`createdAt` 降序 | — | — |
| `respond` | 拉黑（双向）、非 `active`、`removed`、本人信号 → 抛错；已有记录：`pending`/`accepted` 原样返回，`declined` 重新置 `pending`（允许再次举手） | `(signalId, responderId)` 幂等 | `不能回应自己发起的信号`、`双方存在拉黑关系，无法回应`、`该信号已经结束`、`该信号不可用` |
| `listResponses` | 仅发起人 | — | `只有发起人能查看回应列表` |
| `accept` | 仅发起人；信号须仍 `active`；已 `declined` 的回应不能同意；创建或返回 `(signalId, responderId)` 对应 `MeetRoom` | 重复 accept 返回已有房间 | `只有发起人能处理回应`、`信号已结束，无法再同意加入`、`该回应已被婉拒，无法再同意`、`双方存在拉黑关系，无法同意加入` |
| `decline` | 仅发起人；已 `accepted` 不能婉拒 | 重复 decline 结果一致 | `该回应已被同意，无法再婉拒` |
| `getMeetRoom` | 仅双方可见：非双方（含信号不存在）、双方存在拉黑关系（M3-2 起）一律返回 `null`；发起人有多间时返回最新一间未拉黑的 | — | — |
| `listMeetMessages` | 仅双方；只读期后仍可查看；双方存在拉黑关系时拒读（M3-2 起，`forbidden`）；按 `createdAt` 升序 | — | `只有接头双方能查看消息`、`双方已拉黑，无法查看消息` |
| `sendMeetMessage` | 仅双方；双向拉黑拒发；信号结束（`expired`/`collapsed`/`removed`）2 小时后只读拒发；`text` 1–40 字 + 敏感词 | — | `信号结束已超过 2 小时，接头房间已转为只读`、`双方已拉黑，无法继续发消息`、`消息不能超过 40 字`、`消息包含敏感词「××」，请修改后重试` |
| `report` | 目标须存在；不能举报自己（含自己发起的信号——发起人可 `collapseSignal` 结束自己的信号，无需举报）；同一信号被 **3 个不同人**（发起人被拒，故不计入）举报自动置 `removed`（记 `endedAt`） | `(reporterId, targetType, targetId)` 幂等，重复举报返回已有记录 | `举报目标不存在`、`不能举报自己`（visitor 目标）、`不能举报自己发起的信号`（signal 目标） |
| `block` | 不能拉黑自己；生效后双向过滤（§0.3） | 重复拉黑返回已有记录 | `不能拉黑自己` |

## 3. 距离与排序规则

- 距离档位 `DistanceBand` 与换算函数在 `src/lib/distance.ts`：`'<100m' | '~200m' | '~500m' | '~1km' | '1-2km' | '2-5km' | '5-10km' | '10km+'`（分档边界 100/300/750/1500/2000/5000/10000 米；M1.5-2 起原 `'2km+'` 拆为后三档，不再存在）。
- 写入吸附约 200m 网格（`snapToGrid(lat, lng, 200)`）；查询原点吸附约 100m 网格；距离 = 吸附后坐标间 Haversine。
- `getNearbySignals` 排序（依次比较）：
  1. `bandOrder[distanceBand]` 升序（近的在前）；
  2. 真实信号在 `isDemo` 之前（同档位内）；
  3. `createdAt` 降序（新的在前）。
- 半径只接受 500 / 2000 / 5000 / 50000（同城）米四档。
- 防三角定位：原点吸附 100m + 固定半径档位 + 界面 15 秒轮询；站点实现另按 §11.5 频控（访客 id + IP 哈希，10 分钟内不同原点格 ≤8，内置地点由服务端判定不计入）。内存实现不频控（local 模式只有本机演示数据）。2026-11-09 定稿，取代此前「数据层不频控」。

## 4. 过期与只读规则

- `expiresAt = createdAt + ttlMinutes`；到期由**读取时惰性落状态**：任何数据层调用入口先把到期的 `active` 信号置 `expired`（`endedAt = expiresAt`），信号不删除，供「我的记录」展示。
- 接头房间：信号结束（`expired`/`collapsed`/`removed`，以 `endedAt` 为准）后 2 小时内仍可发消息，超过 2 小时只读（拒发，可读原因）。
- 过期信号的坐标在库中保留 200m 网格值（比赛版）；正式版按 ARCHITECTURE §4.4 进一步粗化到约 1km，属赛后范围。

## 5. 内容与长度校验

| 字段 | 规则 |
| --- | --- |
| `placeLabel` | 去首尾空白后 1–30 字，过敏感词 |
| `note` | 去首尾空白后 0–40 字，过敏感词（可为空） |
| `MeetMessage.text` | 去首尾空白后 1–40 字，过敏感词 |
| `Visitor.name` | 去首尾空白后 1–20 字，过敏感词（公开内容，会出现在信号视图里；站点叠加平台审核）。M2-2 起两套实现都做（code 审查 M2-1 B-2） |
| `Report.reason` | 不设长度上限、不过敏感词（非公开内容，仅供人工复核） |

字数按 Unicode 码点计（`[...text].length`），一个汉字或一个 emoji 均计 1 字。敏感词表在 `src/lib/sensitive.ts`（本地兜底小词表）；站点实现必须叠加平台侧内容审核。

## 6. 错误约定

```ts
export class DataError extends Error {
  readonly reason: string   // 可直接展示给用户的中文原因
}
```

所有业务失败抛 `DataError`；`message` 与 `reason` 相同。M2-4 起（backend 随站点适配器一并加）`DataError` 增加可选只读字段 `code?: string`（站点适配器填 §11.4 的错误 code，如 `unauthorized`、`rate_limited`；内存实现可不填），界面只在需要区分处理时读它（如 §11.2 的 401 恢复），展示仍用 `reason`。界面层捕获后用 sonner 轻提示展示 `reason`，不需要再做文案映射。参数/程序性错误（如 `snapToGrid` 收到非法数值）仍可能抛原生 `RangeError`，属 bug 不属业务流。

## 7. 内存实现说明（src/data/store.ts + index.ts）

### 7.1 工厂与时钟

```ts
export interface MemoryStoreOptions {
  now?: () => number   // 毫秒时间戳工厂，缺省 Date.now；契约测试注入假时钟验证过期/只读
}
export function createMemoryStore(options?: MemoryStoreOptions): DataStore & MemoryStorePrune
```

所有过期判断、`endedAt`、只读判定、ISO 时间生成都走注入时钟，测试不得依赖真实 `Date.now()`。

### 7.2 默认单例

```ts
// src/data/index.ts
export const store = createMemoryStore()
```

界面与 `src/demo` 统一 `import { store } from '@/data'`。内存实现刷新页面即清空——比赛版可接受：演示数据本来就只在该访客本机生成（PRODUCT §6.5），真实多人互通依赖站点实现（M2 前切换）。

### 7.3 seed（仅测试/演示数据注入）

```ts
export interface SeedSignalInput {
  id?: string            // 可显式指定；与已有 id 冲突时直接覆盖（测试便利）
  visitorId: string      // 必须已存在（可同批 seed visitors）
  slice: SliceKey
  lat: number            // 同样吸附约 200m 网格后入库
  lng: number
  placeLabel: string     // 结构校验保留（1–30 字），敏感词校验跳过
  note: string           // 结构校验保留（0–40 字），敏感词校验跳过
  need: number
  ttlMinutes: TtlMinutes
  isDemo?: boolean
  createdAt?: string     // 可回填历史时间；缺省当前时钟
  expiresAt?: string     // 缺省 createdAt + ttlMinutes；已过期则直接落 expired
}

export interface SeedInput {
  visitors?: EnsureVisitorInput[]
  signals?: SeedSignalInput[]
}

export interface SeedResult {
  visitors: Visitor[]
  signals: SignalView[]
}
```

规则：

- **seed 绕过敏感词校验，但保留全部结构校验**（切片、坐标范围、need 1–9、ttl 档位、长度、访客存在性）。
- seed 不执行进行中条数限制（§11.3），可注入任意状态组合，由调用方（tests/fixtures、src/demo 生成器）自行保证场景合理。
- **站点数据库实现不得提供 seed**：演示数据只在本机内存生成，不写进公共数据（PRODUCT §6.5）。契约测试中 seed 相关用例标记为内存实现专属。

### 7.4 prune（内存实现专属，M1 新增）

```ts
/** 内存实现专属能力：按 id 移除数据。站点实现不提供（演示数据不得进公共库）。 */
export interface MemoryStorePrune {
  prune(input: { signalIds?: string[]; visitorIds?: string[] }): void
}
```

- 移除指定信号（连带其 `Response`/`MeetRoom`/`MeetMessage`/指向它的 `Report`）与指定访客（连带其 `Block`、指向它的 `Report`）。
- 不存在的 id 静默忽略，重复调用结果一致（幂等）。
- 2026-11-07 已在 `src/data/store.ts` 落地（此前仅有文档），`createMemoryStore` 返回类型为 `DataStore & MemoryStorePrune`。
- 2026-11-12（M3-1）：prune 访客时连带删除其作为回应者的 `Response`、`MeetRoom`、`MeetMessage` 及其提交的 `Report`，见 §14.4（原「M3 前待定」项，code 审查 L-7）。prune 访客不删除以该访客为发起人的信号；要删信号须同时传 `signalIds`。
- 界面不得调用 `seed`/`prune`：由 eslint `no-restricted-syntax` 规则在 `src/app/**`、`src/components/**` 强制（code 审查 L-3）。
- 只供 `src/demo`（隐藏演示数据、切换原点重生成）与 `tests/**` 使用；**界面代码不得调用**，界面只依赖 `DataStore` 接口。
- `src/data/index.ts` 的单例 `store` 类型即 `DataStore & MemoryStorePrune`；`src/demo` 通过可选 `store` 参数接收，缺省用单例。

## 8. 站点数据库实现说明

**M0 站点能力验证已完成**，四个问题的结论与证据见 docs/DECISIONS.md「M0 站点能力验证结论（2026-11-06，已验证）」。M0 只交付内存实现；站点数据库实现留待 M1+，届时按下列已验证事实落地（函数签名与本文档不变，前端零改动）：

1. **表结构与字段映射**：站点库为 Postgres 风格关系库，业务表建在 `app.` schema，经受审 migration 建表。列类型仅 `boolean/integer/bigint/text/uuid/timestamptz/jsonb`——§1 字段映射：`id` 用 `uuid`；坐标 `latGrid/lngGrid` 用 `text` 或拆成两个 `integer` 网格键（绝不存原始经纬度，契合 §0 红线）；`slice/status/need/ttlMinutes` 用 `text`/`integer`；时间戳 `createdAt/expiresAt/endedAt` 用 `timestamptz`；`note/placeLabel/name` 用 `text`。唯一约束：DDL 支持 `PRIMARY KEY/UNIQUE`，`(signal_id, responder_id)` 幂等用 `UNIQUE` 落库；「一人一活跃信号」因不支持部分唯一索引（`WHERE` 谓词），改为在 Edge Function 内以「先收拢旧 active 再插新」的同步事务保证（与内存实现 emitSignal 一致）。
2. **附近查询**：函数内 SDK 为 supabase 风格链式 `.select().eq().order().range(offset, offset+limit-1)`，`count:'exact'` 取总数（已验证筛选/排序/offset 分页/精确计数均可用）。半径过滤：因不支持 PostGIS `ST_DWithin`，沿用内存实现策略——原点吸附 100m 网格后用 `boundingBox` 粗筛（`latGrid/lngGrid` 范围条件）+ 函数内 `haversineMeters` 精筛 + `distanceBand` 分档；分页按 §3 排序键（距离档→真实优先→createdAt desc）。
3. **未登录互见**：public 站点下匿名访客可互读互写（已验证：跨访客写入+列出成立）。关键约束——匿名写入必须带同源 `Origin` 头，否则网关 403 `sites_gateway_origin_forbidden`；浏览器 fetch 自动带。访客身份用前端生成的 visitorId（无登录），函数 `requireUser` 仅在有 Qoder 登录态时注入。private 模式会挡住匿名访客（401），故正式比赛站点须 public + 依赖 §0 隐私红线保护，访问范围变更属红线、发布前先问用户。
4. **服务端校验与过期清理**：校验（长度/类型/敏感词）在 Edge Function 内做，敏感词只用内置词表（平台内容审核能力未验证，M2-3 不接；赛后再评估）；过期清理继续用「读取时惰性落状态」（函数查询时先 `UPDATE … WHERE status='active' AND expires_at<=now()` 再查），不依赖站点定时任务（平台未提供业务级 cron）。
5. **写入频率与防滥用**：平台不提供业务级限流（小样本 20 连写未触发限流，仅有平台级 `sites_rate_limited`/配额）；防刷靠函数内业务约束——幂等键、单访客单信号、3 个不同上报者才 `removed`。举报自动 removed 的落库一致性：在函数内统计 distinct reporter 数达阈值后 `UPDATE status='removed'`，与内存实现 report 路径一致。
6. **密钥**：如需第三方密钥（地图/AI），走 `prepare_site.secretNames` 声明名字、值只在站点设置手填、函数 `Deno.env.get` 读且绝不回传；未填值发布会被 `sites_secret_not_ready` 门禁挡下（§0 红线：代码里不存密钥）。
7. **切换方式**（2026-11-09 修订，见 §11.1）：界面统一调异步 `data: DataApi`；`VITE_DATA_MODE=site` 时 `data` 换成站点适配器（同源 `/api/...`，§11.4），前端零改动；契约测试两套实现共用，seed 相关用例标记为内存实现专属（站点实现不得提供 seed）。

## 9. M1 接口契约：定位、附近查询与演示模式

> 2026-11-06 由负责人补齐。M1 只做「看到附近信号」：首屏 → 定位 → 广场列表；发起/回应/接头房间属 M2、M3，本节不含。

### 9.1 定位工具（`src/lib/location.ts`、`src/lib/geolocation.ts`，后端维护）

```ts
export interface Place {
  id: string        // 稳定短 id，用于 localStorage 记忆（见 §9.5）
  name: string      // 界面中文名
  lat: number
  lng: number
}

export const DEFAULT_PLACE: Place        // 上海人民广场 31.2304,121.4737（brief 指定默认城市坐标），id 'sh-peoples-square'
export const PLACES: readonly Place[]    // 手动可选地标，含 DEFAULT_PLACE；首项即默认
export function findPlace(id: string): Place | undefined   // 2026-11-07 补充：按 gs.origin.placeId 找回地标

export type LocationResult =
  | { status: 'granted'; lat: number; lng: number; accuracyMeters: number }
  | { status: 'denied' }                                  // PERMISSION_DENIED
  | { status: 'unavailable'; message: string; timedOut?: true }  // 不支持 / 超时 / POSITION_UNAVAILABLE；message 可直接展示；超时兜底触发时带 timedOut

export type LateLocationResult = Extract<LocationResult, { status: 'granted' } | { status: 'denied' }>

export function requestLocation(options?: {
  timeoutMs?: number                                   // 缺省 4000
  onLateResult?: (result: LateLocationResult) => void  // 2026-11-07 补充，见下方「迟到结果」
  lateWindowMs?: number                                // 缺省 30000，从调用时刻起算
}): Promise<LocationResult>
```

规则：

- `requestLocation` **不抛异常**、不 reject，界面不需要 try/catch：拒绝 → `denied`，其余失败 → `unavailable`。
- `timeoutMs` 缺省 **4000**：M1 验收要求「打开到看到信号 ≤10 秒」，定位最多占 4 秒，其余留给演示生成与渲染。超时按 `unavailable` 处理，不无限等待。
- 返回的 `lat/lng` 是浏览器精确坐标，调用方必须立刻按 §9.2 吸附，之后不得再使用精确值。
- **迟到结果（2026-11-07 补充）**：外层兜底到 `timeoutMs` 时照常 resolve `{ status: 'unavailable', timedOut: true, … }`，但**不放弃**浏览器的那次请求：若在 `lateWindowMs` 内浏览器才给出 granted（典型场景：评委看权限弹窗超过 4 秒才点「允许」）或 denied，就调用一次 `onLateResult`；未传 `onLateResult`、超出窗口或非 granted/denied 的迟到结果一律忽略。`onLateResult` 至多调用一次，且只在 promise 已因超时 resolve 之后才可能调用。界面拿到迟到的 granted 同样立即按 §9.2 吸附；若用户在此期间已手动选了地标，则丢弃。
- `PLACES` 的坐标是公开地标中心点，不含任何个人位置信息；数量 6 个（覆盖上海/北京/深圳/广州，评委在各地拒绝定位后也能看到演示数据）。（M1.5-2 起 `Place` 扩为 §10.2 的形状，数据移到 `src/lib/places/`，`name` 改为不带城市前缀的短名，界面展示用 `placeDisplayName`。）

### 9.2 坐标吸附红线（M1 起生效，对应 PRODUCT §7.1）

1. 拿到定位后，界面第一时间执行 `snapToGrid(lat, lng, 200)`；此后 React state、localStorage、`getNearbySignals` 的 `origin`、`src/demo` 的中心点**只用吸附值**。精确坐标不落任何存储、不进任何组件 props、不进 URL。
2. 已验证事实：200m 网格点是 100m 吸附的不动点（`snapToGrid(snapToGrid(p, 200), 100)` 与 `snapToGrid(p, 200)` 相同），所以数据层对原点再做 100m 吸附不会二次偏移，距离档位稳定。
3. localStorage 只允许存 `placeId` 或吸附后的网格坐标（键名见 §9.5）；存网格坐标时必须带 `snapped: true` 标记，便于审查。

### 9.3 演示数据生成（`src/demo/`，后端维护）

```ts
export interface DemoOptions {
  origin: { lat: number; lng: number }   // 已按 §9.2 吸附的访客原点
  count?: number                         // 缺省 30
  farCount?: number                      // 缺省 12，M1.5-2 新增，见 §10.4
  seed?: number                          // 缺省由 origin 派生：同一原点每次生成同一批演示信号
  store?: DemoStore                      // 缺省 `@/data` 单例；测试可注入独立内存 store
}

/** 2026-11-07 补充：清理需要 prune，故 store 参数是内存实现专属类型 */
export type DemoStore = DataStore & MemoryStorePrune

export interface DemoResult {
  visitorIds: string[]
  signalIds: string[]
  count: number
}

export function generateDemoSignals(options: DemoOptions): DemoResult
export function clearDemoSignals(store?: DemoStore): void
```

2026-11-07 实现登记（M1 #3）：
- **时钟来源**：DemoOptions 不加 `now`。生成器先 seed 演示访客，以返回的 `visitor.createdAt`（由 store 注入时钟生成）作为「当前时间」推算 `createdAt`/`expiresAt`，因此与契约测试的假时钟一致。
- **确定性**：mulberry32 PRNG，seed 由 `origin` 经 FNV-1a 派生；演示 id 形如 `demo-v-<seed36>-<i>` / `demo-s-<seed36>-<i>`；另导出 `seedFromOrigin`。
- **清理范围**：模块按 store 记录自己生成过的 id，`clearDemoSignals` 只 prune 这些。
- **剩余时间不续期**：剩余时间在生成时刻确定（6–88 分钟，每切片第 0 条 >30 分钟），之后自然倒计时、到期消失；前端只在原点变化或页面重新加载时重新生成，**不在轮询时重新生成**（重新生成会让倒计时回跳，显得假）。

分布契约（可被测试逐条断言，`count=30` 时）：

| 维度 | 要求 |
| --- | --- |
| 切片 | 6 个切片全覆盖，每切片恰好 `count/6` 条 |
| 距离 | 全部落在 **80m–3km**；其中 ≤500m 至少 6 条且**每切片至少 1 条**（保证最小半径也不空）；500m–2km 至少 12 条 |
| 剩余时间 | `expiresAt - now` ∈ **5–90 分钟**；每切片至少 1 条 >30 分钟 |
| ttl | 只取 15/30/60/120；`createdAt = expiresAt - ttlMinutes`（用 §7.3 的 `createdAt`/`expiresAt` 回填） |
| 标记 | 全部 `isDemo: true`；发起人全部是本次生成的演示访客（`Visitor` 也是演示数据） |
| 文案 | 从 `src/demo` 内置短语池组合，读起来像真人随手发的；不含真实姓名、门牌号、联系方式、二维码/外链；`placeLabel` ≤30 字、`note` ≤40 字 |
| 代号 | 显式传入 `name`/`avatarSeed`（由 `seed` 派生的确定性 PRNG 生成），**不依赖 store 内部 `Math.random`**，保证同一原点刷新后演示伙伴不变 |

行为契约：

- 只调用 `store.seed`（内存实现专属，§7.3）→ 演示数据只在本机内存，**绝不写进公共数据**（PRODUCT §6.5、红线）。站点实现下 `seed` 不存在，本模块不得改为向站点写入。
- 幂等：`generateDemoSignals` 内部先 `clearDemoSignals` 再生成；同一 `origin` 重复调用结果一致，不产生重复数据；`origin` 变化时同样先清后建。
- `clearDemoSignals` 只删除本模块生成的演示信号与演示访客，真实访客、真实信号、拉黑/举报记录一律不动。
- 「隐藏演示数据」开关（§9.5 `gs.demoHidden`）由**前端**持有：置为 true 时前端调 `clearDemoSignals()` 并停止注入，广场因此可进入空状态；`src/demo` 不读 localStorage（Vitest 为 node 环境，无 `localStorage`）。
- 站点实现（M2 切换）下：演示数据仍走本机内存 store，广场列表由前端合并「站点真实信号 + 本机演示信号」两路结果，合并后排序仍按 §3；本节函数签名不变。
- M3 追加（本节不实现）：演示伙伴的自动回应/同意/发消息一律走标准接口（`respond` / `accept` / `sendMeetMessage`），不开后门。

### 9.4 M1 广场调用序列（前端必须按此顺序，数据只经 `src/data`）

1. 启动：读 `gs.visitorId`（无则生成），调 `ensureVisitor({ id })` → 幂等拿到访客（§2.1）。刷新页面内存清空，但 id 稳定，身份不漂移。
2. 定位：`requestLocation()`；`granted` → 按 §9.2 吸附；`denied`/`unavailable` → 展示原因 + 「手动选地标」入口，缺省回落 `DEFAULT_PLACE`（或 `gs.origin` 记忆值）。定位失败**不阻塞**广场渲染。
3. 演示注入：`gs.demoHidden !== true` 时 `generateDemoSignals({ origin })`。
4. 查询：`getNearbySignals(visitorId, { slice, origin, radiusMeters })` → 渲染列表（距离档位、倒计时、演示标签）。
5. 刷新：每 **15 秒**重复第 4 步（`document.hidden` 时跳过）；切片/半径变更立即重复第 4 步；原点变更（重新定位、换地标）回到第 3 步。
6. 错误：`DataError` → 列表区内联错误状态（展示 `reason`，可重试）；仅当列表已有数据、后台轮询失败时（用户可能看不到列表区）保留旧列表并用 sonner 展示 `reason`，同一错误不在同屏出现两遍（2026-11-07 设计审查 D-3）。定位失败 → 内联提示，不用弹窗打断。

### 9.5 本地持久化键（前端维护，只用 localStorage）

| 键 | 值 | 说明 |
| --- | --- | --- |
| `gs.visitorId` | string | 访客 id（§9.4 第 1 步） |
| `gs.origin` | `{ placeId: string }` 或 `{ lat: number; lng: number; snapped: true }` | 上次原点；坐标形式必须是 200m 网格值 |
| `gs.radius` | `500 \| 2000 \| 5000 \| 50000` | 半径选择，缺省 `2000`；非法值回落 `2000` |
| `gs.recentPlaces` | `string[]`（placeId，最多 5 个，最近的在前） | M1.5-2 新增：位置抽屉「最近使用」；只存内置地点 id，读取时用 `findPlace` 过滤失效 id |
| `gs.slice` | `SliceKey` | 上次切片，缺省 `'fresh-air'` |
| `gs.demoHidden` | boolean | 隐藏演示数据开关，缺省 `false`（显示） |
| `gs.postMarks.<visitorId>` | `StoredPostMarks`（§25.2） | M3.5-3a 新增：本人的同感、收藏、举报过的帖子 id；按访客分开，读出后经 `restoreLocalPostMarks` 校验 |
| `gs.comments.<visitorId>` | `StoredComments`（§26.2） | M3.5-3b 新增：本人发的评论与举报过的评论 id；按访客分开，读出后经 `restoreLocalComments` 校验 |
| `gs.demoBannerClosed` | boolean | 顶部演示提示条是否已关闭，缺省 `false` |

禁止存精确坐标、禁止存他人数据（信号内容、访客代号等一律不进 localStorage）。

## 10. M1.5-2 接口契约：同城与自选位置（2026-11-09，负责人）

> 来源：CHANGES-2026-11-08 变更 1、2。隐私红线不变：任何视图无坐标；界面只显示档位；localStorage 只存 placeId 或 200m 网格坐标。

### 10.1 半径与档位
- `RadiusMeters` 增加 `50000`（界面文案「同城」）；`RADIUS_OPTIONS = [500, 2000, 5000, 50000]`；`getNearbySignals` 接受这四档，其他值照旧报 `DataError('INVALID_INPUT')`。
- `DistanceBand` 改为 8 档（§3）；`bandOrder` 依次 0–7。排序规则不变。

### 10.2 城市与地点表（`src/lib/places/`，后端维护，平台无关）

```ts
export interface City {
  id: string          // 'bj' | 'sh' | 'gz' | 'sz' | 'hz' | 'cd' | 'wh' | 'nj'，稳定不可改
  name: string        // '北京'
  lat: number         // 城市中心（公开坐标），仅用于 nearestCity
  lng: number
}

export type PlaceKind = 'district' | 'campus' | 'landmark'   // 商圈 / 高校 / 地标

export interface Place {
  id: string          // 稳定短 id；M1 已有的 6 个 id 保持不变（gs.origin 里可能存着）
  cityId: string
  name: string        // 短名，不含城市前缀，如 '人民广场'
  kind: PlaceKind
  aliases?: string[]  // 搜索用别名，如 ['五道口']
  lat: number
  lng: number
}

export const CITIES: readonly City[]                 // 8 城，顺序即界面顺序：北京 上海 广州 深圳 杭州 成都 武汉 南京
export const PLACES: readonly Place[]                // 每城 8–12 个；DEFAULT_PLACE 仍是首项
export const DEFAULT_PLACE: Place                    // 'sh-peoples-square'
export function findPlace(id: string): Place | undefined
export function findCity(id: string): City | undefined
export function placesInCity(cityId: string): Place[]           // 表内顺序
export function placeDisplayName(place: Place): string          // '上海 · 人民广场'
export function searchPlaces(query: string, limit?: number): Place[]   // limit 缺省 20
export function nearestCity(lat: number, lng: number, maxKm?: number): City | undefined  // maxKm 缺省 80
export function pushRecentPlace(recent: readonly string[], placeId: string, max?: number): string[]  // max 缺省 5
```

规则：
- `src/lib/location.ts` 继续导出 `Place`、`PLACES`、`DEFAULT_PLACE`、`findPlace`（从 `places/` 转导出），M1 的调用点不必改路径；`requestLocation` 等不变。
- `searchPlaces`：去首尾空格、忽略大小写；匹配 `name`、`aliases`、城市名（搜「成都」返回成都全部地点）；空串返回 `[]`；排序：完全相等 → 前缀匹配 → 包含，同级按表内顺序。验收：「中关村」「天河」「五道口」各至少命中 1 个。
- `nearestCity`：Haversine 到城市中心，`maxKm` 内最近者，否则 `undefined`。调用方只传 §9.2 吸附后的坐标。
- `pushRecentPlace`：去重后放到最前，截断到 `max`；纯函数，不读写存储（存储由前端 `src/app/storage.ts` 负责，键 `gs.recentPlaces`）。
- 坐标为公开商圈/高校/地标的大致中心点；不收录住宅小区、具体门牌。

### 10.3 同城标签（前端按此计算，不入库）
- 原点来自内置地点 → `同城 · <该地点城市名>`。
- 原点来自浏览器定位 → `nearestCity(吸附后坐标)`，有则 `同城 · <城市名>`，否则 `同城 · 50km 内`。
- 换原点的频控：从列表选地点是固定坐标，不计入；只有浏览器定位（及将来的地图选点）计入；具体规则见 §11.5（服务端按网格值判定，不信任前端声明）。

### 10.4 演示数据补充（修订 §9.3）
- `DemoOptions` 新增 `farCount?: number`（缺省 12，须为 6 的倍数，0 表示不生成远距离组）。
- 近距离组（`count`，缺省 30）的分布契约**完全不变**（80m–3km）。
- 远距离组：每切片 `farCount/6` 条，其中一半落在 **5–10km**，另一半落在 **10–45km**（`farCount/6` 为奇数时多出的一条归 5–10km）；剩余时间、ttl、标记、文案、代号规则同近距离组；id 继续用 `demo-s-<seed36>-<i>`（i 接着近距离组编号）。
- 远距离组总是随近距离组一起生成（不随半径切换重新生成，避免倒计时回跳）；小半径下被 `getNearbySignals` 自然过滤。
- 结果：同城视图每切片至少各有 1 条 `5-10km` 与 `10km+`。

2026-11-09 实现登记（M1.5-2 #2）：远距离组使用独立随机流（`seed ^ 0x9e3779b9`），故 `farCount` 变化不影响近距离组的位置、文案与代号；`farCount` 非 6 的倍数抛 `RangeError`；`visitorIds/signalIds` 含远距离组（共 `count + farCount` 条），`DemoResult.count` 只计近距离组（等于 `options.count`，负责人 2026-11-09 按实现订正）。地点表在 `src/lib/places/data.ts`（8 城共 68 个地点，每城 8–10 个）。

## 11. M2 接口契约：访客身份、发信号、站点接口与频控（2026-11-09，负责人）

> 来源：STATUS「M2 前置」第 1、2 条；M1.5-2 code 审查 A-1、D-1。用户 2026-11-09 确认三项：本机访客密钥、按本节频控方案（含 IP 加盐哈希保留 1 小时）、「进入」前勾选年满 18 岁。
> 分期：§11.1–11.2 与 §11.6 在 M2-1 落地；§11.3 的数据层校验在 M2-2；§11.4–11.5 在 M2-3（站点后端）；站点适配器在 M2-4。

### 11.1 异步数据接口 `DataApi`（界面从 M2-1 起只用它）

```ts
type Async<F> = F extends (...args: infer A) => infer R ? (...args: A) => Promise<R> : never

/** DataStore 去掉 seed 后，每个方法改为返回 Promise；参数、返回值形状、错误（reject DataError）与 §2 完全一致 */
export type DataApi = { [K in Exclude<keyof DataStore, 'seed'>]: Async<DataStore[K]> }

export function createLocalApi(store: DataStore): DataApi   // local 模式：逐个包一层 async
export const data: DataApi                                   // src/data/index.ts 默认导出；local 模式 = createLocalApi(store)
```

- `src/app/**`、`src/components/**` 只能 `import { data } from '@/data'` 调数据；`store`（同步、带 seed/prune）只给 `src/demo` 与 `tests/**` 用（eslint 强制，负责人加规则）。
- 站点模式（M2-4）：`createSiteApi(options)` 同样实现 `DataApi`，经 §11.4 的 HTTP 接口；附近列表 = 站点返回的真实信号 + 本机内存 store 里的演示信号，合并后按 §3 排序、截断到 `NEARBY_LIMIT`。演示数据不上传。
- 凭证由调用方注入，`src/data` 不碰存储：`createSiteApi({ baseUrl, getKey: (visitorId) => string | null })`。

### 11.2 访客身份与「进入」

本机凭证（前端经 `src/app/storage.ts` 读写，见 §9.5 新增键）：

| 项 | 格式 | 生成 |
| --- | --- | --- |
| 访客 id `gs.visitorId` | 小写 UUID v4 | `newId()`（src/lib/id.ts） |
| 访客密钥 `gs.visitorKey` | 32 字节随机数的 base64url，43 字符 `[A-Za-z0-9_-]` | `newVisitorKey()`（src/lib/id.ts，新增，用 `globalThis.crypto.getRandomValues`） |
| 本人资料缓存 `gs.profile` | `{ name: string; avatarSeed: string; ageConfirmedAt: string }` | 进入成功后写入；只存本人 |

- 访客 id 是**公开**的（`VisitorPublic.id` 会出现在信号视图里）；密钥是**私密**的，只在本机和请求头里出现，服务端只存 `sha256(key)` 的十六进制，任何返回值、日志都不含密钥或其哈希。
- `avatarSeed`：8 位 `[a-z0-9]`（`newAvatarSeed()`，src/lib/id.ts 新增）；内存实现 `ensureVisitor` 缺省也改用它。头像由前端按种子确定性绘制（几何图形，不画人脸），规则写入 DESIGN.md。
- 校验函数（src/lib/id.ts 新增，平台无关，前后端共用同一规则）：`isVisitorId(v)`、`isVisitorKey(v)`、`isAvatarSeed(v)`。

「进入」流程（前端）：
1. 首屏：勾选框「我已年满 18 岁」（缺省不勾）+「进入」按钮。未勾选点「进入」→ 不进入，勾选框旁内联提示「年满 18 岁才能使用，请先勾选」并把焦点移到勾选框（按钮不置灰，键盘与读屏可达）。
2. 勾选后点「进入」：取本机 id 与密钥（**两者都在且合法才复用**，否则都重新生成）→ **先写** `gs.visitorId`、`gs.visitorKey`（站点适配器的 `getKey` 要读到）→ `data.ensureVisitor({ id, ageConfirmedAt: <当前 ISO> })` → 成功后写 `gs.profile` → 进入附近页并请求定位（M1 行为不变）→ 让访客看到自己的代号与头像（见 STATUS M2-1 任务表）。
3. 回访者判定：`gs.visitorId` 合法 **且** `gs.profile` 存在、`ageConfirmedAt` 非空 → 直接进入，调 `data.ensureVisitor({ id, name, avatarSeed, ageConfirmedAt })` 幂等重建（local 模式刷新后代号头像不变）；local 模式缺密钥则补生成。否则显示首屏。
4. 站点模式下服务端是事实来源：`ensureVisitor` 返回的 `name/avatarSeed` 与缓存不同时，以服务端为准并覆盖 `gs.profile`。站点适配器注册与重建时**不发送 name**（服务端生成），只发合法的 `avatarSeed` 与 `ageConfirmed`。
5. 401 恢复（站点模式，M2-4 落地）：任何调用 reject 的 `DataError.code === 'unauthorized'`（含回访时缺密钥或密钥对不上）→ 清掉 `gs.visitorId`、`gs.visitorKey`、`gs.profile`，回到首屏；再次进入用全新 id 与密钥，进入后轻提示「身份已失效，已为你换一个新代号」。
6. 改代号（M2-2）：`data.updateVisitorName(id, name)` 成功后覆盖 `gs.profile.name`。

### 11.3 发信号（M2-2 落地，签名不变）

- `EmitSignalInput` 不变。前端传入的 `lat/lng` 用当前原点（已是 §9.2 的 100m 网格值）；**站点适配器发请求前先吸附到 200m 网格**，精确坐标不出本机；服务端收到后再吸附一次（不信任前端）。
- 新增规则（两套实现都做，M2-2 由后端补数据层、qa 补契约测试）：`emitSignal`、`respond` 要求访客 `ageConfirmedAt` 非空，否则 `DataError('请先确认年满 18 岁')`。seed 不受影响。
- **多信号（2026-11-09 用户决定，取代「一人一信号」）**：同一访客可同时有多条进行中信号，每个切片至多 1 条、总共至多 `MAX_ACTIVE_SIGNALS = 3` 条（从 `src/data` 导出）；发新信号不结束旧信号，旧信号只由本人 `collapseSignal` 或到期结束。错误文案见 §2.1。站点实现（M2-3）用占位表的两个 `UNIQUE` 保证，见 §12.4。
- **发出位置可自选**：`lat/lng` 是访客在发起抽屉里选的「发出位置」，缺省为当前附近页原点（§9.2 的 100m 网格值）；可改为「当前定位」或 §10.2 内置地点表里的任一地点（地图任意选点赛后）。发出位置与访客实际所在地无关，契约不校验两者距离；隐私规则不变（入库吸附 200m）。
- 自己的信号不进 `getNearbySignals`（§2.1 不变）；界面用 `listMySignals` 取本人 `active` 信号，置顶在附近页当前切片之上并标「我发起的」，电脑右栏「我的当前信号」列出全部进行中信号。
- 敏感词、长度校验按 §2.1、§5 不变。

### 11.4 站点 HTTP 接口清单（M2-3 实现；M3 部分先占签名）

通用约定：
- 同源调用，路径前缀 `/api`（routes.mjs 按 sites-validation 的写法兼容 `/functions/v1/app` 前缀）；请求与响应都是 JSON，请求体上限 8KB。
- 身份头：`X-GS-Visitor: <访客 id>`、`X-GS-Key: <访客密钥>`。除 `GET /api/health` 外所有接口都要带；服务端校验格式 + `sha256(key)` 与库中一致，否则 401。
- 服务端：重新吸附坐标、用服务端时钟、不加任何 CORS 允许头。Origin：有 `Origin` 且与站点不同源 → 403；非 GET 请求缺 `Origin` → 403；GET 缺 `Origin` 放行（同源 GET 浏览器常不带；自定义 `X-GS-*` 头会触发跨域预检而失败）。
- 操作者一律取通过校验的 `X-GS-Visitor`，忽略请求体或查询串里出现的任何 visitorId（M3 加接口时同样遵守）。
- 入参校验：请求头用 `isVisitorId`/`isVisitorKey`，`avatarSeed` 用 `isAvatarSeed`，文本按 §5，不合格 400。
- 未预期异常一律 500 `{ code: 'internal', reason: '服务开小差了，请稍后重试' }`，不回传 `error.message` 或堆栈；日志不记录请求体与坐标。
- 错误响应：`{ "error": { "code": string, "reason": string } }`，客户端据 `reason` 抛 `DataError`。状态码：400 参数（`invalid_input`）、401 身份（`unauthorized`，reason「身份校验失败，请重新进入」）、403 权限、404 不存在、409 状态冲突、413 过大、429 频控（`rate_limited`）。
- 视图形状与 §1.3 一致，绝不含坐标、密钥、密钥哈希、IP 哈希。

| 方法 路径 | 对应 DataApi | 说明 |
| --- | --- | --- |
| GET `/api/health` | — | 冒烟用，免身份 |
| POST `/api/visitors` | `ensureVisitor` | 体 `{ avatarSeed?, ageConfirmed?: boolean }`（name 一律服务端生成，体里的 name 忽略），id/密钥取自请求头；首次即注册（存密钥哈希），过 `visitor` 频控；已存在且密钥对 → 幂等返回（`ageConfirmed` 只能从无到有，时间取服务端时钟）；已存在但密钥不对 → 401 |
| GET `/api/visitors/:id` | `getVisitor` | 只返回 `VisitorPublic` 字段，本人返回完整 `Visitor` |
| PATCH `/api/visitors/me` | `updateVisitorName` | 体 `{ name }`；M2-2 契约、M2-3 实现 |
| POST `/api/signals/nearby` | `getNearbySignals` | 体 `{ slice, lat, lng, radius }`；只读却用 POST，是为了不让原点坐标进 URL 与访问日志（code 审查 M2-1 A-3）；`lat/lng` 为 100m 网格值，服务端再吸附；过频控（§11.5）；最多 `NEARBY_LIMIT` 条 |
| POST `/api/signals` | `emitSignal` | 体同 `EmitSignalInput`（`isDemo` 字段服务端忽略，一律 false）；过发信号频控 |
| POST `/api/signals/:id/collapse` | `collapseSignal` | |
| GET `/api/signals/:id` | `getSignal` | |
| GET `/api/me/signals` | `listMySignals` | |
| POST `/api/signals/:id/responses` | `respond` | M3 |
| GET `/api/signals/:id/responses` | `listResponses` | M3 |
| POST `/api/responses/:id/accept` · `/decline` | `accept` · `decline` | M3 |
| GET `/api/signals/:id/room` | `getMeetRoom` | M3 |
| GET · POST `/api/rooms/:id/messages` | `listMeetMessages` · `sendMeetMessage` | M3 |
| POST `/api/reports` · `/api/blocks` | `report` · `block` | M3 |

- `NEARBY_LIMIT = 100`（`src/data` 导出；两套实现都截断，M2-3 落地并加契约测试）。同城 50km 查询必须走 `lat_grid/lng_grid` 包围盒条件 + 索引（code 审查 D-1）。
- 建表（M2-3，`sites/migrations/*.sql`，守 DECISIONS 的 DDL 限制）：`app.visitors`（含 `key_hash text`）、`app.signals`（`lat_grid/lng_grid` 存 200m 网格值，索引 `(slice, status, lat_grid)`）、`app.rate_events`、`app.settings`（§11.5）；M3 再加回应、房间、消息、举报、拉黑表。

### 11.5 频控（站点实现专属；内存实现不频控——local 模式只有本机演示数据，无三角定位对象）

2026-11-09 按 code 审查 M2-1 A-1、A-2、A-4 修订。

- **盐**：第一次用到时随机生成 32 字节，写入 `app.settings(key text primary key, value text)` 的 `ip_salt` 一行（不随清理删除），各实例读取后进程内缓存；多个实例同时首次生成时，插入遇主键冲突就重新读取，以库里的值为准（M2-3 确认 DDL 支持 primary key）；不需要手填站点密钥。
- **两把键**：`v:<访客 id>`；`ip:<hmac_sha256(盐, 可信 IP) 前 16 位十六进制>`。**可信 IP** = 平台网关写入、客户端无法覆盖的那个值；若来自 `X-Forwarded-For`，取**最右**一个（平台追加的），绝不取第一个。具体是哪个头在 M2-3 第一个站点函数里实测（`/api/health` 只在开发态返回「是否拿到可信 IP」的布尔值，不返回 IP），结论写入 DECISIONS。取不到可信 IP 时只算访客键；全站注册上限（见表）始终生效。
- **只存哈希**：`app.rate_events(bucket text, key text, cell text, at timestamptz)`，`cell` = `hmac_sha256(盐, "<lat100>,<lng100>")` 前 16 位十六进制（只用来判断「是不是不同的格子」）。任何列都不存可还原成坐标或 IP 的值；不存原始 IP。行只保留 1 小时，写入时顺手删除过期行（M2-3 加 `(bucket, key, at)` 索引，code 审查 D-1）。
- **内置地点**（M1.5-2 code 审查 A-1）：服务端用自己的 68 个地点表算出各地点的 100m 格子集合，**写入前**判定；查询格子在集合内即不计入、也不写 `rate_events`。不接受前端传来的 placeId 或任何「我是内置地点」的声明。地点表放 `sites/functions/places.mjs`，由 `src/lib/places/data.ts` 生成或手抄，契约测试断言两边坐标一致。内置地点可无限查询（固定点，信息量有上限，code 审查 A-5 记录在案）。

| 桶 `bucket` | 规则 | 超限 reason |
| --- | --- | --- |
| `origin`（附近查询） | 最近 10 分钟内不同原点格（加上本次）：访客键 > 8 或 IP 键 > 40 → 429；同一格重复查询不增加；并发写入导致该键窗口内不同格数超过上限时，窗口内全部非内置地点查询被拒（含已查过的格），窗口过去后恢复（§12.6） | `换位置太频繁了，稍后再试` |
| `emit`（发信号） | 最近 1 小时：访客键 > 10 或 IP 键 > 30 → 429 | `发得太频繁了，稍后再试` |
| `visitor`（注册新访客） | 最近 1 小时：IP 键新注册 > 20；全站（键 `all`）新注册 > 300 → 429 | `进入太频繁了，稍后再试` |

- IP 键阈值比访客键宽，是因为运营商 NAT 与同一办公网会让很多真实用户共用出口 IP；IP 键只防批量换 id，不负责精确限速。
- 频控判定逻辑写成纯函数（`sites/functions/limits.mjs`，参数为事件列表与当前时间），单测直接调。

### 11.6 本机持久化键补充（修订 §9.5）

| 键 | 值 | 说明 |
| --- | --- | --- |
| `gs.visitorKey` | string（§11.2 格式） | 访客密钥；格式不合法视为没有；local 模式回访时补生成，站点模式按 §11.2 第 5 步换新身份 |
| `gs.profile` | `{ name, avatarSeed, ageConfirmedAt }` | 本人资料缓存；格式不合法视为没有 |

§9.5「禁止存他人数据」不变；`gs.profile` 只存本人。

## 12. M2-3 站点后端落地细则（2026-11-10，负责人）

对外契约（§2、§11.4、§11.5）不变；本节只定站点实现内部做法。

### 12.1 目录与注入

- `sites/functions/routes.mjs`：`export function application({ db, BackendError, now = () => Date.now(), randomBytes?, dev = false })`，返回 `async ctx => Response`（`ctx.request` 为标准 `Request`）。时钟、随机源都经参数注入，测试可控；`index.ts` 薄壳照 sites-validation 写法，不含业务逻辑。
- `sites/functions/` 下全部为自包含的 `.mjs`（Deno 可直接跑，不 import `src/**`、不依赖 npm 包，只用 Web 标准 API：`crypto.subtle`、`Request/Response`）：`routes.mjs`、`limits.mjs`（频控纯函数）、`places.mjs`（68 个地点）、`geo.mjs`（吸附、包围盒、Haversine、档位）、`text.mjs`（长度、敏感词、代号生成）。凡与 `src/lib`、`src/data` 重复的逻辑，由契约测试断言两边结果一致（地点坐标、吸附值、档位、敏感词表、常量）。
- `routes.mjs` 内所有数据库调用集中在文件顶部一组小函数里（一处改、处处生效），部署时若平台某个操作不支持，只改这一段。

### 12.2 数据库操作白名单

只用下列链式操作，假数据库（`tests/support/fake-site-db.ts`，qa 维护）也只实现这些，用到白名单以外的操作即抛错：

`from(t)` · `select(cols, { count: 'exact' }?)` · `eq` · `in` · `gte` · `lte` · `lt` · `order(col, { ascending })` · `range(a, b)` · `limit(n)` · `insert(row | rows)` · `update(patch)` + 过滤 · `delete()` + 过滤。结果一律 `{ data, error, count? }`；`update/delete` 后可接 `.select()` 取受影响行。

- **2026-11-12 Qoder 实测：`in` 不可用（返回 error），已从 routes.mjs 移除，站点代码不得再用**；`update`、`update().select()`、`delete`、`gte`、`lte` 可用；`lt` 未单独确认。假数据库仍实现 `in`，待 qa 改为调用即抛错（M3-1 顺手做）。
- M0 实测过的只有 `select/eq/order/range/limit/insert/count`。`update`、`delete`、`in/gte/lte/lt` 未实测，列入 docs/DEPLOY-QODER.md 的部署冒烟首查项（M4-2）。
- 不依赖事务、行锁、部分唯一索引、特定错误码。`insert` 返回 `error` 时不看错误码：重新读一次，行已存在即视为唯一冲突，否则按 500 抛出。
- 假数据库必须执行各表的主键与 `UNIQUE` 约束（冲突返回 `error`），并支持「在两次 await 之间插入另一访客的操作」以测并发。

### 12.3 表（`sites/migrations/001_init.sql`，守 DECISIONS 的 DDL 限制）

| 表 | 列 | 约束与索引 |
| --- | --- | --- |
| `app.visitors` | `id text` 主键、`key_hash text`、`name text`、`avatar_seed text`、`age_confirmed_at timestamptz`、`created_at timestamptz` | — |
| `app.signals` | `id uuid` 主键、`visitor_id text`、`slice text`、`note text`、`place_label text`、`need integer`、`ttl_minutes integer`、`lat_grid integer`、`lng_grid integer`、`status text`、`created_at/expires_at/ended_at timestamptz` | 索引 `(slice, status, lat_grid)`、`(visitor_id, status)` |
| `app.signal_slots` | `visitor_id text`、`slice text`、`slot_no integer`、`signal_id uuid`、`expires_at timestamptz` | `UNIQUE (visitor_id, slice)`、`UNIQUE (visitor_id, slot_no)` |
| `app.rate_events` | `id uuid`（撤销计数时按它删，code 复核 R-1）、`bucket text`、`key text`、`cell text`、`at timestamptz` | 索引 `(bucket, key, at)` |
| `app.settings` | `key text` 主键、`value text` | — |

- `lat_grid/lng_grid` 存 200m 网格的整数格号（`round(度 / 格宽)`，格宽与 `src/lib` 吸附一致），不存经纬度小数；任何表不存原始坐标、原始 IP、访客密钥明文。
- 列名与实体字段的对应由 `routes.mjs` 一处映射；输出视图严格按 §1.3。

### 12.4 发信号上限：占位表（取代 STATUS 原写的「事务 + 锁行 + 部分唯一索引」）

`emit` 顺序：校验与频控 → 释放本人已到期的占位（`delete … eq visitor_id, lte expires_at`，同时把对应信号落 `expired`）→ 依次尝试 `slot_no = 1..MAX_ACTIVE_SIGNALS` 插入占位行 `(visitor_id, slice, slot_no, signal_id, expires_at)` → 成功后插入信号。
- 插入占位失败后重读：同 `(visitor_id, slice)` 已有行 → 409「这个切片已有进行中的信号」（reason 与内存实现一致）；否则是 `slot_no` 被占，试下一个；三个都占 → 409 上限（reason 与内存实现一致）。
- 插入信号失败 → 删除刚占的位再抛 500。`collapse` 与惰性过期都要删除对应占位行；先改信号状态、后删占位（中途失败只会多占一会儿，到期后自动释放，不会超发）。
- 并发保证只靠两个 `UNIQUE`，契约测试要有「同一访客两个 emit 交错」用例：同切片只成 1 条；不同切片并发 4 条最多成 3 条。

### 12.5 其他落地点

- **可信 IP**（用户 2026-11-10 同意）：额度用完无法实测。`routes.mjs` 顶部常量 `TRUSTED_IP_HEADER = null`（候选名写在注释里）；为 `null` 时只算访客键，全站注册上限 300/小时照常生效。`dev=true` 时 `/api/health` 多返回 `{ trustedIp: boolean }`。最终部署时按手册确认头名后改这一个常量。
- **改代号每天 5 次**：`rate_events` 桶 `rename`，访客键，最近 24 小时 > 5 → 429「改得太频繁了，明天再试」。该桶的行保留 24 小时，其余桶 1 小时。
- **附近查询**：先惰性落过期（`update status='expired' … eq status active, lte expires_at`，范围限当前切片）→ 包围盒 `gte/lte lat_grid`（经度在函数内精筛）+ `eq slice/status` → Haversine 精筛、排除本人、分档排序 → 截断 `NEARBY_LIMIT`。粗筛结果上限 1000 行，超出按 `created_at desc` 取前 1000。
- **M3 接口**：路由占位，一律 501 `{ code: 'not_implemented' }`（同样先过身份校验）。
- **契约测试范围**：站点实现跑 M2 已落地函数的用例（`ensureVisitor/getVisitor/updateVisitorName/emitSignal/collapseSignal/getSignal/listMySignals/getNearbySignals`）；依赖 `seed` 或 M3 函数的用例标记为内存实现专属。站点专属另测：身份 401、Origin 403、请求体 413、频控三桶 + rename、内置地点不计入、忽略 `isDemo` 与请求体里的 visitorId、响应不含坐标与哈希字段、500 不泄露异常信息。

### 12.6 M2-3 实现登记（2026-11-10，后端）

- 成功响应形状：`POST /api/visitors` 201（新建）/200（已存在）返回 `Visitor`；`GET /api/visitors/:id|me` 本人返回 `Visitor`、他人 `VisitorPublic`，不存在 404；`PATCH /api/visitors/me` 返回 `Visitor`；`POST /api/signals/nearby`、`GET /api/me/signals` 返回 `{ items: [...] }`；`POST /api/signals` 201 返回 `SignalView`；`POST /api/signals/:id/collapse` 200 `{ ok: true }`；`GET /api/signals/:id` 返回 `SignalView`，不存在或对非本人 `removed` 为 404（适配器映射为 `null`）。
- 附近查询体用 `radius`（不是 `radiusMeters`）。状态码：身份失败 401、Origin 403、`请先确认年满 18 岁`/只能结束自己的信号 403、同切片已有/达上限/已结束 409、参数 400、体超 8KB 413、频控 429、M3 路由 501。
- 改代号超限 reason 取 §12.5 的「改得太频繁了，明天再试」（取代 §2.1 示例里的「今天改代号的次数用完了」）；同名重复提交不计次数。
- 代号服务端随机生成，不做唯一性检查（站点实现允许重名）。
- 读取时按服务端时钟折算过期（视图不依赖库里的 status 已落 `expired`）；落库为尽力而为，失败被忽略。占位表的清理：emit 开头对本人占位做一次对账（对应信号已结束/到期则删占位；信号行不存在的占位只在占位到期后清，以免误删另一个正在进行的 emit）。
- Origin 同源判定认 `request.url` 的 origin、`Host`、`X-Forwarded-Host`（网关后 `request.url` 可能是内部地址）；部署冒烟需确认浏览器同源请求通过。
- `NEARBY_LIMIT = 100` 已在 `src/data/store.ts` 导出并截断。
- **code 审查返工（2026-11-10）**：频控四个桶改为先写事件、重读、超限则删掉自己那行并 429（防并发绕过）；注册或发信号后续失败会撤销本次计数。`rate_events` 清理按桶进行（`delete eq bucket, lt at`；`rename` 桶留 24 小时，其余 1 小时）。Origin 只比主机名加端口、不比协议，另有顶部常量 `EXTRA_ALLOWED_HOSTS`（部署后同源请求被拒时填公网域名）；`dev=true` 时 `/api/health` 返回 `{ ok, trustedIp, originOk }`。
- **排障日志**：数据库返回 error 时打 `gs-db <表.操作> <错误码>`；未预期异常打 `gs-internal <方法 /路由> <错误名> <错误码>`（路由里的 id 换成 `:id`）。日志不含请求体、坐标、访客 id、密钥。
- **code 复核返工（2026-11-10，R-1）**：`rate_events` 加 `id uuid` 主键，每条事件生成 id，撤销计数只按 id 删自己那行。站点主机比较不分大小写。`originOk` 在请求不带 `Origin` 时为 `null`（部署排查要用带 `Origin` 头的请求）。
- **code 复核返工（2026-11-10，R-2）**：`origin` 桶写入后复核超限时返回 429 但不撤销自己那行；预判最前面加「窗口内不同格数已超上限即拒，含已出现过的格」。顺序请求的第 9 个新格仍由预判直接拒、不写行，不受影响；只有刻意并发才会触发窗口内全拒。其余三个桶不变。

## 13. M2-4 接口契约：站点适配器与模式切换（2026-11-11，负责人）

> 范围：§6 的 `code`、§11.1 的 `createSiteApi`、§11.2 第 5 步、DECISIONS 2026-11-10「进入被限流退回本机演示」。用户 2026-11-11 确认：退回本机演示时要告诉访客。

### 13.1 `DataError` 扩展（backend；内存实现与站点实现都填）

```ts
export type EmitField = 'slice' | 'note' | 'placeLabel' | 'need' | 'ttl' | 'place'
export class DataError extends Error {
  readonly reason: string
  readonly code?: string      // 见下表
  readonly field?: EmitField  // 只有 emitSignal 的拒绝会带；界面据此定位字段，不再匹配中文文案（M2-2 code C-3）
  constructor(reason: string, code?: string, field?: EmitField)
}
```

| code | 来源 | 含义 |
| --- | --- | --- |
| `invalid_input` `forbidden` `not_found` `conflict` `payload_too_large` `not_implemented` `internal` | 站点响应原样 | §11.4、§12.6 |
| `unauthorized` | 站点 401；或适配器发现 `getKey` 返回 null（不发请求直接 reject） | 触发 §11.2 第 5 步 |
| `rate_limited` | 任何 429（自家频控，或平台 `sites_rate_limited`）；响应体不是约定形状时 reason 用「现在人有点多，稍后再试」 | |
| `network` | fetch 抛错、超时（10 秒）、响应不是 JSON、非约定形状的 5xx/网关错误 | reason「没能连上，请稍后重试」 |

- `field` 对应关系（两种实现一致，契约测试覆盖）：同切片已有进行中 / 达到总数上限 → `slice`；一句话（长度、敏感词）→ `note`；地标（空、长度、敏感词）→ `placeLabel`；人数 → `need`；有效期 → `ttl`；坐标无效 → `place`。其余不带 `field`。
- 内存实现：emitSignal 的拒绝补 `code`（`invalid_input` 或 `conflict`，与站点状态码对应）与 `field`；其他方法的 `code` 可不填。
- 站点响应增加可选字段：`{ "error": { "code", "reason", "field"? } }`，只有 `POST /api/signals` 会带 `field`。

### 13.2 `createSiteApi`（backend，`src/data/site.ts`，平台无关：只用 `globalThis.fetch`/`AbortController`，不碰 window、存储、`import.meta`）

```ts
export interface SiteApiOptions {
  baseUrl: string                                   // 缺省 '/api'
  getKey: (visitorId: string) => string | null      // §11.1
  getVisitorId: () => string | null                 // 给签名里没有访客 id 的方法取当前访客
  demo: DataApi                                     // 本机演示数据来源（local api）
  fetch?: typeof fetch                              // 测试注入
  timeoutMs?: number                                // 缺省 10000
}
export function createSiteApi(options: SiteApiOptions): DataApi
```

- 路径、方法、请求体、成功响应形状按 §11.4 与 §12.6；`GET /api/signals/:id` 的 404 映射为 `null`。M3 的方法同样按 §11.4 发请求（现阶段服务端回 501 → `not_implemented`）。
- 身份头只从 `getKey` 取，密钥不进 URL、请求体、错误信息、日志。请求不带 cookie（`credentials: 'omit'`）。
- 坐标：发信号前本机吸附 200m、附近查询原点吸附 100m 后才进请求体（DECISIONS 2026-11-09），精确坐标不出本机；坐标只进 POST 体，不进 URL。
- `ensureVisitor`：按 §11.2 第 4 步不发 name；成功后把服务端返回的资料同步进 `demo`（`demo.ensureVisitor`，用服务端的 name/avatarSeed，供演示信号查询与 M3 演示伙伴使用）；同步失败不影响结果。
- `getNearbySignals`：站点结果 + `demo.getNearbySignals` 里 `isDemo` 的信号，按 §3 排序、截断 `NEARBY_LIMIT`；演示数据不上传。站点请求失败则整体 reject（界面走错误状态，不拿演示数据冒充成功）。
- 按 id 的读写（`getSignal`、`collapseSignal` 等）：该 id 在 `demo` 里是演示信号 → 走 `demo`；否则走站点。`listMySignals` 只走站点。演示信号的回应路由 M3 再定。

### 13.3 模式切换（backend 提供开关，frontend 装配）

```ts
// src/data/index.ts
export const localData: DataApi                    // createLocalApi(store)
export const data: DataApi                         // 稳定对象，转发给当前实现；缺省 localData
export function configureData(api: DataApi): void  // 切换当前实现
```

- 装配放在前端适配文件（如 `src/app/dataMode.ts`），首次渲染前执行：`import.meta.env.VITE_DATA_MODE === 'site'` → `configureData(createSiteApi({ baseUrl: '/api', getKey/getVisitorId 读 src/app/storage.ts, demo: localData }))`；否则不动。`src/data` 不读构建变量。
- 运行时模式（前端状态）：`local` | `site` | `fallback`（站点构建但本次会话已退回本机）。

### 13.4 「进入」失败与退回本机演示（frontend）

- 触发：站点模式下 `ensureVisitor`（首次进入或回访自动进入）reject 且 `code` 为 `rate_limited`、`network`、`internal` → `configureData(localData)`，运行时模式记为 `fallback`，再用同一 id 调一次 `ensureVisitor` 进入。`network`/`internal` 也退回是负责人决定：站点后端出问题时评委也要能走完演示。
- 告知（用户 2026-11-11 定）：进入后轻提示一句（限流「现在人多，先带你看演示」；连不上「没能连上，先带你看演示」，文案前端可润色）；并且在 `fallback` 期间界面有一处常驻说明「本机演示中，你发的信号别人看不到」（位置与样式由前端定，写入 DESIGN.md）。
- 只在内存里记：刷新页面后重新尝试站点模式。`fallback` 期间不再发任何 `/api` 请求。
- `unauthorized` 不退回，走 §11.2 第 5 步（清身份 → 首屏 → 新身份 → 轻提示）。进入之后的其他调用失败不切模式：按各页已有的错误状态与轻提示展示 `reason`，可重试。
- 加载状态：站点模式有网络延迟，「进入」、附近列表、发出、结束、改代号、我的信号都要有进行中状态并防重复提交；附近列表沿用现有定时刷新，静默刷新失败不清空已有列表。

### 13.5 本地假后端（qa，仅测试）

- `tests/support/` 下起一个 Node HTTP 服务，把请求转给 `createSiteHarness` 的 handler（假数据库、真实时钟），只监听 127.0.0.1。Vite 开发服务在环境变量 `GS_API_PROXY` 存在时把 `/api` 代理过去（负责人已在 vite.config.ts 加好，不改 Host/Origin）。
- 站点模式 E2E 单独的 Playwright 项目与端口（站点前端 5198、假后端 5197），与现有 5199 的 local 项目并存；同一次 `pnpm test:e2e` 全跑。

### 13.6 M2-4 实现登记（2026-11-11，后端交付后负责人确认）

- 不符合约定形状的 401/404（如平台错误页）按 `network`，不当成身份失效；只有响应体 `code` 为 `not_found` 的 404 才映射为 `null`；平台 429 不论形状都按 `rate_limited`。
- `SiteApiOptions.baseUrl` 可选，缺省 `/api`。
- 内存实现「请先确认年满 18 岁」带 `code: 'forbidden'`（`emitSignal`、`respond`），不带 `field`；内存实现 emitSignal 的校验顺序与站点一致（地标、一句话、切片、坐标、人数、有效期）。
- 本机演示数据里「访客不存在」不填 `code`（local 模式不会出现）。
- M3 方法为占位（列表假定 `{ items }`、拉黑体 `{ targetVisitorId }`、演示信号的回应与房间按 id 路回本机），M3 定契约时再确认，只改 `src/data/site.ts`。
- **code 审查 C-2（2026-11-11，负责人定，修订 §13.4 触发条件）**：「进入」时的部署类失败也退回本机演示——`ensureVisitor` 被 `forbidden`（Origin 被拒）；或因 `unauthorized` 换了全新身份后再次进入仍 `unauthorized`（平台去掉了身份头）。提示用「没能连上，先带你看演示」。进入之后的 401 仍按 §11.2 第 5 步。
- **code 审查 C-1**：401 监听只在「storage 里的 id 等于本页当前身份 id」时才清身份；首屏阶段不处理迟到的 401。
- **Qoder 实测（2026-11-12）**：前端 `baseUrl` 为 `/functions/v1/app/api`（网关不转发 `/api/*`；§11.4、§13.3 里写的 `/api` 指函数内的路由前缀）；`EXTRA_ALLOWED_HOSTS` 已填站点公网域名。本地 Vite 代理同时转发 `/api` 与 `/functions/v1/app`。

## 14. M3-1 接口契约：回应流转（2026-11-12，负责人）

> 范围：local 模式（内存实现）下「想加入 → 同意/婉拒」。`respond`/`listResponses`/`accept`/`decline` 的行为、幂等与错误文案沿用 §2.1，不改。站点后端的回应路由仍是 501，留到 M3-4；接头房间页留到 M3-2；演示伙伴留到 M3-3。

### 14.1 `SignalView.myResponse`（backend）

- 类型 `ResponseStatus | null`。查看者在这条信号上有 `Response` 记录 → 该记录的 `status`；没有记录、或查看者就是发起人 → `null`。
- 只反映查看者本人：`getNearbySignals(viewerId, …)`、`getSignal(viewerId, …)` 按 `viewerId` 填；`emitSignal`、`listMySignals` 返回的是本人信号，恒为 `null`。任何接口都不返回别人的回应状态（别人的回应只有发起人经 `listResponses` 能看）。
- 站点适配器（`src/data/site.ts`）：站点返回的真实信号在 M3-4 前没有这个字段，适配器补 `null`；演示信号取本机内存实现的值。

### 14.2 `listResponses` 排序与内容（backend）

- 按 `createdAt` 升序（先举手的在前）；`declined` 的也返回，由界面决定怎么摆。`declined` 后再次举手的记录，`createdAt` 更新为再次举手的时间。
- 双向拉黑的回应者不出现在列表里，也不计入 `responseCount`。
- `ResponseView` 不含坐标，`responder` 只有 `VisitorPublic` 三个字段。

### 14.3 错误码（backend；内存实现填 `DataError.code`，文案不变）

| 场景 | code |
| --- | --- |
| 回应自己的信号、拉黑、不是发起人却处理回应 | `forbidden` |
| 信号已结束、回应已被婉拒不能同意、已被同意不能婉拒 | `conflict` |
| 信号或回应不存在、信号不可用（`removed`） | `not_found` |
| 站点模式回应真实信号（M3-4 前） | `not_implemented`（现状，不改） |

`DataError.code` 的联合类型里已有的值直接用；缺 `conflict`/`not_found` 时补上，并在 §13.1 的表里登记。

### 14.4 `prune` 访客的连带清理（backend，补 §7.4 的待定项）

`prune({ visitorIds })` 连带删除该访客作为回应者的 `Response`、对应 `MeetRoom` 及其 `MeetMessage`，以及该访客提交的 `Report`。被清理访客的回应不再计入 `responseCount`。幂等。

### 14.5 界面调用约定（frontend）

- 回应方：点「想加入」调 `data.respond`，成功后立刻把这条信号的 `myResponse` 置为 `pending`（不等下一次轮询）；之后靠附近列表现有的 15 秒轮询更新为 `accepted`/`declined`。`declined` 时可以再点一次「想加入」。
- 发起方：本人进行中的信号 `responseCount > 0` 时调 `data.listResponses`，跟随现有「我的信号」轮询刷新；同意调 `data.accept`、婉拒调 `data.decline`，成功后就地更新这一行，失败按 `error.code` 给轻提示并重新拉列表。按钮在请求中禁用，防重复提交。
- `accept` 返回的 `MeetRoom` 本轮不用（没有房间页）；双方只显示「已同意」，不放进不去的入口。
- `not_implemented`：轻提示「这条信号暂时还不能回应」，不改 `myResponse`。
- 界面不得出现别人的回应状态；回应方看不到还有谁举了手，只看得到 `responseCount`。

## 15. M3-2 接口契约：接头房间与「消息」（2026-11-12，负责人）

> 范围：local 模式（内存实现）下的接头房间页 `/meet/:roomId` 与「消息」页。`getMeetRoom`/`listMeetMessages`/`sendMeetMessage` 的行为与文案沿用 §2.1、§4、§5。站点后端的房间路由留到 M3-4；演示伙伴留到 M3-3；「下次还约」留到 M3-5。实体 `MeetRoom`/`MeetMessage` 不改字段。

### 15.1 新视图 `MeetRoomView`（backend）

```ts
export interface MeetRoomView {
  id: string
  signalId: string
  role: 'initiator' | 'responder'      // 查看者在这间房里的身份
  peer: VisitorPublic                  // 对方（不是查看者本人）
  slice: SliceKey
  placeLabel: string
  isDemo: boolean                      // 信号是演示信号 → 界面显示「演示」
  signalStatus: SignalStatus
  readOnly: boolean                    // 调用时刻是否已只读（§4：信号 endedAt 起超过 2 小时；恰好 2 小时整仍可发）
  readOnlyAt: string | null            // 信号已结束 → endedAt + 2 小时；仍 active → null
  lastMessage: { senderId: string; text: string; createdAt: string } | null
  lastActivityAt: string               // 最后一条消息的 createdAt；没有消息 → 房间 createdAt
  createdAt: string
}
```

不含坐标字段，加入 §1 的编译期守卫 `ViewsContainNoCoordinates`。

### 15.2 新接口（backend；同步进 §2 的 `DataStore`）

| 函数 | 行为与权限 | 错误 |
| --- | --- | --- |
| `getMeetRoomById(visitorId, roomId): MeetRoomView \| null` | 仅双方。房间不存在、查看者不是双方之一、双方存在拉黑关系 → 一律 `null`（不区分原因，不泄露房间是否存在）。入口先惰性落过期 | — |
| `listMyMeetRooms(visitorId): MeetRoomView[]` | 查看者作为发起人或回应者参与的全部房间（含只读的）；排除双方存在拉黑关系的；按 `lastActivityAt` 降序 | `访客不存在` |

- `listMeetMessages` 明确按 `createdAt` 升序（同刻按写入先后）。
- `sendMeetMessage` 等房间相关错误补 `DataError.code`：非双方、拉黑 → `forbidden`；已只读 → `conflict`；房间不存在 → `not_found`；长度与敏感词沿用现有校验类 code。文案不变。
- 信号 `collapsed`/`expired`/`removed` 都不删房间，只按 §4 进入只读倒计时。
- 站点适配器（`src/data/site.ts`）：M3-4 前这两个接口只返回本机演示库里的房间（站点访客回应本机演示信号产生的），真实信号没有房间；不发网络请求。M3-4 增加 `GET /api/rooms`、`GET /api/rooms/:id`，届时登记到 §11.4。

### 15.3 界面调用约定（frontend）

- 入口：外壳层一个「我的房间」数据源（`listMyMeetRooms`，15 秒轮询，页面隐藏时跳过），供「消息」页与入口共用。回应方行 `myResponse === 'accepted'` 且能按 `signalId` 找到房间 → 显示「去接头」；发起方「想加入的人」里已同意的行按 `(signalId, peer.id)` 找房间 → 显示「去接头」。`accept` 成功后用返回的 `MeetRoom.id` 立即给出入口，不等轮询。找不到房间时不显示入口（站点模式真实信号即此情况）。
- 房间页 `/meet/:roomId`：`getMeetRoomById` 返回 `null` → 显示「这间接头房间不存在，或者你不在其中」与回附近的入口，不显示任何房间信息。
- 消息：`listMeetMessages` 5 秒轮询，页面隐藏时暂停；发送成功后立即追加，不等轮询；发送中禁用，防重复提交；失败用轻提示展示 `reason`，`conflict` 时重新取房间（切到只读）。
- 快捷短语固定 5 条，点一下直接发送：「我到了」「等我 3 分钟」「马上到」「在哪碰头？」「看到你了」。常量放前端。
- 输入框 40 字上限（按码点计，与 §5 一致），显示剩余字数。
- 只读：`readOnly` 为真，或本机时间已过 `readOnlyAt` → 输入区与快捷短语换成一行说明「信号结束已超过 2 小时，只能查看」，消息仍可看。
- 「消息」页：每行显示对方代号与头像、切片、地标、最后一条消息（没有则「还没人说话」）、相对时间；只读的行标「已结束」；演示的标「演示」。空状态说明同意后房间会出现在这里，并给回附近的入口。不做未读数。
- 界面不出现第三人：发起人同意了多人时是多间独立房间，各房间互不可见。

### 15.4 实现登记（backend 交付后补，2026-11-12）

- `lastMessage` 的类型单独导出为 `MeetRoomLastMessage`，同样在坐标守卫内。
- `listMyMeetRooms` 在 `lastActivityAt` 相同时按房间 `createdAt` 降序；`lastMessage` 同刻多条取后写入的。
- 消息为空、超长、命中敏感词的 `DataError.code` 为 `invalid_input`。
- 站点适配器：两个新接口只返回 `isDemo` 的本机房间；本人不在本机演示库时 `listMyMeetRooms` 返回 `[]`。演示房间的 `listMeetMessages`/`sendMeetMessage` 也走本机。
- 返工（code 审查 M-1、M-2、L-5）：演示房间的判断只看本机演示库里有没有这间房，拉黑后消息读写仍走本机并抛 `forbidden`。M3-4 前 `listMeetMessages`/`sendMeetMessage` 的站点分支关闭：本机演示库里找不到的房间抛 `not_found`（`接头房间不存在`），不发请求。M3-4 重新打开时，只能对确认不是演示房间的 id 打开。
- 界面：房间页的 `listMeetMessages` 拿到 `forbidden`/`not_found` 时按房间不存在处理。

## 16. M3-3 接口契约：人满规则、演示伙伴与快查（2026-11-12，负责人）

> 范围：local 模式（内存实现）；站点模式下只对本机演示信号生效。站点后端的回应与房间路由仍留到 M3-4，届时按 §16.1–16.2 同样实现。实体表结构不改（站点不加列）。

### 16.1 还缺人数 `remaining` 与人满规则（backend）

- `SignalView` 新增 `remaining: number`：`max(0, need − 已同意人数)`。已同意人数 = 这条信号上 `status='accepted'` 且与发起人没有拉黑关系的 `Response` 数。`need` 保持发起时填的原值，不改写。
- `remaining === 0` 即「人齐了」。信号状态不变（仍 `active`），照常出现在附近列表，排序不变，保留到到期或发起人手动结束。
- `respond`：人齐后，没有记录的人、以及 `declined` 想再举手的人 → 抛 `conflict`，文案 `人齐了，这条信号不再接受新的回应`。已有 `pending`/`accepted` 记录的照旧原样返回（幂等不变）。
- `accept`：人齐后再同意别的 `pending` → 抛 `conflict`，文案 `人已经齐了，无法再同意`。对已 `accepted` 的重复同意照旧返回已有房间。
- 人齐后剩下的 `pending` 不自动婉拒，发起人可以手动婉拒；回应方继续看到「等对方同意」。
- 拉黑一名已同意的人 → 不再计入，`remaining` 回升，可以再接受举手。
- 站点适配器：站点返回的真实信号在 M3-4 前没有这个字段，适配器补 `remaining = need`；演示信号取本机值。

### 16.2 演示标记 `VisitorPublic.isDemo`（backend）

- `Visitor` 与 `VisitorPublic` 新增 `isDemo: boolean`。内存实现：`seed` 访客时可传，缺省 `false`；`src/demo` 生成的演示访客一律 `true`。站点真实访客恒为 `false`，由适配器补，站点表不加列。
- `MeetRoomView.isDemo` 改为：信号是演示信号 **或** 对方是演示访客。
- 界面凡是出现演示访客（想加入的人列表、房间、消息页）都显示「演示」。

### 16.3 演示伙伴（backend，`src/demo/partner.ts`，平台无关）

```ts
export interface DemoPartnerOptions {
  store?: DemoStore                 // 缺省 @/data 单例
  schedule?: (fn: () => void, delayMs: number) => () => void   // 缺省 globalThis.setTimeout；返回取消函数。测试注入假调度
  random?: () => number             // 缺省确定性 PRNG；只用于挑延时、挑人、挑短语
}
/** 给一个本机 DataApi 套上演示伙伴：调用照常转发，成功后按下表安排演示伙伴的动作 */
export function withDemoPartner(api: DataApi, options?: DemoPartnerOptions): DataApi & { disposeDemoPartner(): void }
export const DEMO_PARTNER_DELAYS: { acceptMs: [2500, 4000]; respondMs: [6000, 9000]; messageMs: [1500, 3000] }
export const DEMO_PARTNER_MAX_REPLIES = 3
```

| 触发（访客的调用成功后） | 演示伙伴的动作（一律走标准接口） |
| --- | --- |
| `respond` 一条演示信号，返回 `pending` | `acceptMs` 后，该信号的演示发起人 `accept`；再过 `messageMs`，在房间里 `sendMeetMessage` 一句开场短语 |
| `emitSignal`（本机内存里的非演示信号） | `respondMs` 后，从已生成的演示访客里挑一位 `respond`，只回应一次 |
| `accept` 一位演示访客的回应 | `messageMs` 后，该演示访客在房间里发一句开场短语 |
| `sendMeetMessage` 到对方是演示访客的房间 | `messageMs` 后对方回一句；每间房最多回 `DEMO_PARTNER_MAX_REPLIES` 句，之后不再回 |

- 不开后门：只调用 `store.respond`/`accept`/`sendMeetMessage`/读接口，不直接改数据。标准接口抛错（信号已结束、人齐了、被拉黑、房间只读）一律吞掉，不重试、不向界面抛。
- 没有演示访客（演示数据被隐藏或清空）时，`emitSignal` 后什么都不做。`clearDemoSignals` 或 `disposeDemoPartner` 后，尚未触发的动作全部取消。
- 短语放 `src/demo/phrases.ts`：开场与回复各一组，每句 ≤40 字、不含敏感词、不含联系方式，读起来像约碰面的短句。
- 演示伙伴永远不婉拒、不拉黑、不举报、不结束信号。
- 只在本机内存里动作。站点模式的装配是 `createSiteApi({ demo: withDemoPartner(localData) })`：访客在站点模式发的真实信号存在站点，演示伙伴不回应它（红线：演示数据不写进公共数据）；回应演示信号、演示房间里的回复照常。local 模式的装配是 `configureData(withDemoPartner(localData))`。
- 不引用 React、DOM、window；定时只经 `schedule`。

### 16.4 界面调用约定（frontend）

- 装配：`src/app/dataMode.ts` 按 §16.3 两种装配接入；页面代码不知道演示伙伴存在。
- 还缺人数：凡是显示「还缺 n 人」的地方改用 `remaining`；`remaining === 0` 显示「人齐了」，这时没有回应记录或已被婉拒的查看者，「想加入」不可点；已 `pending`/`accepted` 的状态照旧。`respond`/`accept` 拿到人满的 `conflict` → 轻提示展示 `reason` 并刷新这条信号。发起方「想加入的人」里，人齐后其余 `pending` 行的「同意」不可点，「婉拒」仍可点。
- 回应后快查：`respond` 成功且为 `pending` 后，对这条信号调 `data.getSignal`，演示信号每 1 秒、真实信号每 5 秒，最多 30 秒，状态离开 `pending` 即停；页面隐藏时暂停。变成 `accepted` 时立刻刷新「我的房间」数据源并给轻提示「对方同意了」，带「去接头」入口。现有 15 秒轮询保留作兜底。
- 发起后快查：local 运行时模式下，`emitSignal` 成功后「我的信号」每 1 秒刷新一次，最多 20 秒，出现第一条回应即停；site 模式不加快。
- 「xx 想加入你的…」轻提示加「去看看」入口，点了打开这条信号的「想加入的人」。
- 同意、被同意、有人想加入这三个时刻要有提示动效，时长与缓动用 DESIGN.md 的令牌，尊重减少动效设置。
- 快查间隔与上限写成前端常量，供测试引用。

### 16.5 实现登记（backend 交付后补，2026-11-12）

- 人满检查的先后：`respond` 先查拉黑、信号可用与是否结束，已有 `pending`/`accepted` 原样返回，之后才判人满；`accept` 的人满检查排在「信号已结束」「已被婉拒」之后。
- `isDemo` 只有 `seed` 能设为 true，`ensureVisitor` 多传会被忽略。演示访客 seed 时同时补 `ageConfirmedAt`（否则不能回应）。
- `src/demo/registry.ts` 存演示 id 登记与「清空时通知」；`clearDemoSignals`（含 `generateDemoSignals` 内部那次）会取消演示伙伴尚未触发的动作。`disposeDemoPartner` 之后调用照常转发，不再安排新动作。
- 触发细则：回应演示信号且返回 `pending` 才安排同意，同一条回应只安排一次；访客发信号须是本机库里的非演示信号且本机有演示访客，优先挑近距离组的演示访客，遇拉黑换下一位，其他拒绝就放弃；每间房只说一次开场白，不计入 3 句回复；回复句数在安排时计数，连发也不超 3 句；只读房间不回。
- `DEMO_PARTNER_DELAYS` 用 `as const`，是只读元组。
- 界面约束（frontend）：同一原点不得重复调用 `generateDemoSignals`（它先清后建，会删掉演示信号上的回应、房间、消息）。离开附近页再回来不重新生成；只在原点变化、页面重新加载、重新打开演示数据时生成。
- 界面登记（frontend 交付后补）：快查常量在 `src/app/shell/quickPoll.ts` 的 `QUICK_POLL`；回应后快查放在外壳层，离开附近页也会提示；fallback 运行时模式同 local，也装演示伙伴并启用发起后快查。演示房间（`room.isDemo`）的消息轮询为 1 秒（本机内存，不走网络），其余房间仍按 §15.3 的 5 秒。
- 演示伙伴挑人只在近距离组内轮换；近距离组全被访客拉黑时直接放弃，不改找远距离组（qa 指出，负责人确认可接受）。

## 17. M3-4 接口契约：站点回应、接头与合并读取（2026-11-13，负责人）

> 范围：sites/ 实现 `respond`/`listResponses`/`accept`/`decline`/`getMeetRoom`/`getMeetRoomById`/`listMyMeetRooms`/`listMeetMessages`/`sendMeetMessage`，行为、幂等、错误文案与 §2.1、§14、§15、§16.1 一致；站点返回 `myResponse`、`remaining`、`responseCount`。新增一个合并读取接口（两种实现都做）。
> **不做**：`report`/`block` 的站点路由继续 501（拉黑联动与 M3-5 搭子一起做，届时再加表）；因此站点上没有拉黑关系，§2.1、§16.1 里与拉黑相关的分支在站点实现中暂不存在，对应契约用例标注「站点 M3-5」跳过。演示伙伴仍不回应站点真实信号。

### 17.1 合并读取 `getMeetRoomSnapshot`（backend，两种实现；同步进 §2 的 `DataStore` 与 `DataApi`）

```ts
export interface MeetRoomSnapshot { room: MeetRoomView; messages: MeetMessage[] }
getMeetRoomSnapshot(visitorId: string, roomId: string): MeetRoomSnapshot | null
```

- 可见性与 `getMeetRoomById` 完全相同：房间不存在、非双方、拉黑 → `null`。先确认可见，再读消息；`messages` 与 `listMeetMessages` 同序同内容。
- 加入坐标守卫。`getMeetRoomById`、`listMeetMessages` 保留不删。

### 17.2 非双方统一为「不存在」（backend，两种实现；code 审查 M3-2 L-1）

`listMeetMessages`、`sendMeetMessage` 对非双方（含查看者不存在）改为抛 `not_found`、文案 `接头房间不存在`，与房间不存在不可区分。拉黑仍是 `forbidden`。站点所有 `/api/rooms/**` 路由对非双方一律 404 `not_found`。§2.1 中「只有接头双方能查看消息」文案作废。

### 17.3 站点表（`sites/migrations/002_responses_rooms.sql`，守 DDL 限制；用户 2026-11-13 同意）

| 表 | 列 | 约束与索引 |
| --- | --- | --- |
| `app.responses` | `id uuid` 主键、`signal_id uuid`、`visitor_id text`、`raise_id uuid`、`status text`、`created_at timestamptz`、`updated_at timestamptz` | `UNIQUE (signal_id, visitor_id)`；索引 `(visitor_id, created_at)` |
| `app.accept_slots` | `signal_id uuid`、`slot_no integer`、`response_id uuid`、`raise_id uuid` | `UNIQUE (signal_id, slot_no)`、`UNIQUE (response_id)` |
| `app.rooms` | `id uuid` 主键、`signal_id uuid`、`response_id uuid`、`initiator_id text`、`responder_id text`、`slice text`、`place_label text`、`created_at timestamptz`、`last_sender_id text`、`last_text text`、`last_at timestamptz` | `UNIQUE (response_id)`；索引 `(initiator_id)`、`(responder_id)`、`(signal_id)` |
| `app.room_messages` | `id uuid` 主键、`room_id uuid`、`sender_id text`、`text text`、`created_at timestamptz` | 索引 `(room_id, created_at)` |
| `app.signals` 加列 | `response_count integer`、`accepted_count integer`（可空、无默认值，`null` 当 0） | — |

- `raise_id`（code 审查 M3-4 中-1 返工）：每一轮举手（新建、婉拒后再举手）给回应换一个新值，占位记下它属于哪一轮；不出现在任何视图里。
- 任何新表都不含坐标、IP、密钥。`rooms.slice/place_label` 是建房时从信号抄的不变值；`last_*` 是最后一条消息的冗余（code 审查 M3-2 L-4），发消息后更新，并发时后写覆盖，可接受。
- `signals.response_count/accepted_count` 只是**列表用的缓存**（附近查询、「我的信号」不逐条扫回应表，code 审查 M3-3 低-5）。每次 `respond`/`accept`/`decline` 成功后**重数再写**（不做加减）。权威值永远是回应表与占位表：`getSignal`、`listResponses`、`respond`、`accept` 用权威值判定，`getSignal` 发现缓存不一致时顺手纠正（尽力而为）。`responseCount` 的口径与内存实现一致。

### 17.4 无事务下的流转（backend；只靠 `UNIQUE` 与带条件的 `update`）

- **respond**：身份、年龄确认、信号可用与未结束、不是本人 → 插入 `responses`。插入失败则重读：已有 `pending`/`accepted` 原样返回；`declined` → `update … eq id, eq status 'declined'` 置 `pending` 并更新 `created_at`（§14.2）。人满判定（占位表行数 ≥ `need`）排在「已有 `pending`/`accepted` 原样返回」之后（§16.5）。
- **accept**：检查顺序同 §16.5 → 依次尝试 `slot_no = 1..need` 插入占位 `(signal_id, slot_no, response_id)`。插入失败重读：该 `response_id` 已有占位 → 走幂等分支；否则试下一个；全部被占 → 409 `人已经齐了，无法再同意`。占到位后 `update responses … eq id, eq status 'pending'` 置 `accepted` 并 `.select()`：影响 0 行（被并发婉拒）→ 删掉刚占的位，409 `该回应已被婉拒，无法再同意`。然后插入房间（`UNIQUE (response_id)`，冲突即读已有）。
- **accept 幂等与自愈**：对已 `accepted` 的回应再 accept → 确保占位与房间都在（缺房间就补建），返回房间。中途失败只会留下「占了位、未建房」，重试即补齐，不会超员。
- **decline**：`update … eq id, eq status 'pending'` 置 `declined`；影响 0 行则重读：已 `declined` → 幂等返回；已 `accepted` → 409。
- **契约用例（两种实现都跑，假数据库在两次 await 之间插入对方操作）**：`need=1` 两个 `pending` 的 accept 交错 → 恰好一个成功、一个 `conflict`，`remaining=0`、房间 1 间；同一访客两次 respond 交错 → 只有一条记录；同一回应的 accept 与 decline 交错 → 终态自洽（要么已同意且有占位有房间，要么已婉拒且无占位无房间）；同一回应两次 accept 交错 → 同一间房。
- **轮次令牌（2026-11-13 返工，取代上面三条里与占位删除有关的写法）**：`respond` 新建与 `declined` 置回 `pending` 时都写新的 `raise_id`。`accept` 的占位行带回应的 `raise_id`，状态更新条件是 `eq id, eq status 'pending', eq raise_id`；影响 0 行且重读不是 `accepted` → 只删 `(response_id, 本请求读到的 raise_id)` 的占位并 409；重读已是 `accepted` → 按幂等继续建房。本回应名下留着别的轮次的占位时，重读回应，确认轮次不同才删掉再占。`decline` 的状态更新同样带 `eq raise_id`；只要没有返回 409，就删 `(response_id, 开头读到的 raise_id)` 的占位。任何删占位都只按 `(response_id, raise_id)`，不按 `(signal_id, response_id)`。
- **站点专属交错用例（返工新增）**：婉拒的改状态与删占位之间插入「重新举手 + 同意」；同意回滚前插入「婉拒 + 重新举手 + 再同意」；三方交错（同意占位 → 婉拒生效 → 重新举手 → 同意的状态更新 → 婉拒删占位）。断言已同意数 ≤ `need`，且每条已同意的回应都有同一轮次的占位。
- 信号结束、到期不删占位与房间。占位的释放（拉黑已同意的人，§16.1）随 M3-5 拉黑一起做。

### 17.5 站点 HTTP 接口（补 §11.4；通用约定不变）

| 方法 路径 | 对应 DataApi | 说明 |
| --- | --- | --- |
| POST `/api/signals/:id/responses` | `respond` | 201 新建 / 200 已有，返回 `Response` 视图；过 `respond` 频控 |
| GET `/api/signals/:id/responses` | `listResponses` | `{ items: ResponseView[] }`；非发起人 403 |
| POST `/api/responses/:id/accept` | `accept` | 返回 `MeetRoom`；回应不存在 404 |
| POST `/api/responses/:id/decline` | `decline` | 返回 `Response` 视图 |
| GET `/api/signals/:id/room` | `getMeetRoom` | 没有或不可见 404（适配器映射 `null`） |
| GET `/api/rooms` | `listMyMeetRooms` | `{ items: MeetRoomView[] }`；按发起人、回应者各查一次再合并，最多 `MY_ROOMS_LIMIT = 50` 间（按 `lastActivityAt` 降序截断） |
| GET `/api/rooms/:id` | `getMeetRoomSnapshot`、`getMeetRoomById` | `{ room, messages }`；不存在或非双方 404 |
| GET · POST `/api/rooms/:id/messages` | `listMeetMessages` · `sendMeetMessage` | GET `{ items }`；POST 体 `{ text }`，201 返回 `MeetMessage`，过 `message` 频控；只读 409 |
| POST `/api/reports` · `/api/blocks` | `report` · `block` | 仍 501，M3-5 |

- `SignalView`：站点所有返回信号的接口都带 `myResponse`（查看者本人在 `responses` 里的记录，一次按 `visitor_id` 查出再对照，不逐条查）、`remaining`、`responseCount`。
- 消息：按 `created_at` 升序，最多返回最近 `ROOM_MESSAGES_LIMIT = 200` 条；同一毫秒的先后站点不保证（内存实现保证）。
- 频控新增两桶（访客键；`limits.mjs` 纯函数，先写后复核的做法同 §12.6）：`respond` 最近 10 分钟 > 30 → 429 `回应得太频繁了，稍后再试`；`message` 最近 1 分钟 > 20 → 429 `发得太快了，稍等一下`。被拒的请求撤销本次计数。
- 视图不含坐标、密钥、哈希；`peer`/`responder` 只有 `VisitorPublic` 字段。操作者只取通过校验的请求头。日志不记录消息内容。

### 17.6 站点适配器（backend，`src/data/site.ts`）

- 按 id 分流不变：本机演示库里有的信号、回应、房间走本机；其余走站点。消息分支重新打开，但只对「本机演示库里确认没有」的房间 id 发请求（§15.4）。
- `listMyMeetRooms` = 本机演示房间 + 站点房间，按 `lastActivityAt` 降序合并；站点请求失败照常抛错。
- `getMeetRoomSnapshot`：演示房间走本机，其余 `GET /api/rooms/:id`，404 → `null`。`getMeetRoomById` 的站点分支复用同一请求。
- `report`/`block`：目标 id 以 `demo-` 开头或在本机演示库里 → 只走本机，不发请求（code 审查 M3-3 低-1）；其余仍会得到 `not_implemented`。
- `fromSite` 把站点来的访客强制 `isDemo: false`（低-2）；删掉给真实信号补 `myResponse = null`、`remaining = need` 的垫片，改用站点返回值。

### 17.7 界面调用约定（frontend）

- 房间页 `/meet/:roomId` 的轮询改为只调 `data.getMeetRoomSnapshot`，一次拿房间与消息（code 审查 M3-2 F-4）；间隔不变（演示房间 1 秒，其余 5 秒，页面隐藏暂停）。返回 `null` 按房间不存在处理。发送仍用 `sendMeetMessage`。
- 其余界面不改：`not_implemented` 的轻提示保留（举报、拉黑仍会遇到）。

### 17.8 实现登记（backend 交付后补，2026-11-13）

- 状态码：`respond` 新建 201，已有记录、婉拒后再举手、并发重复举手 200；`accept`、`decline` 200；回应 id 不存在 404 `回应记录不存在`；房间不存在或非双方 404 `接头房间不存在`；发消息 `text` 不是字符串 400 `请求内容无效`，为空 400 `消息不能为空`。
- `respond` 检查顺序：年满 18 → 信号存在 → 不是本人 → 未下架 → 未结束 → 已有 `pending`/`accepted` 原样返回 → 人满 → 频控 → 写入。只有真正写入才计频控，幂等返回与并发落败的一方不计。
- `accept` 检查顺序：回应存在 → 信号存在 → 是发起人 → 未结束 → 未被婉拒 → 占位（满员 409）→ 置 `accepted` → 建房。对已同意的回应再 accept：缺占位就补（满员也不报错），缺房间就补建。
- `decline` 顺带删掉该回应本轮的占位，清理「占了位、回应仍 `pending`」的中途失败残留；按轮次删（§17.4），不会误删之后合法同意的占位。婉拒落败后重读到「已重新举手的 `pending`」时，返回的视图状态是 `pending`。
- 占位插入冲突后重读找不到冲突行（对方刚回滚）时重读再试，试满 `need + 6` 次才 500。
- `getSignal` 的 `myResponse` 按 `(signal_id, visitor_id)` 单查；适配器的已确认房间集合按「访客 id + 房间 id」记。
- 已登记不改（reviews/code-2026-11-13-m3-4.md）：低-1 举手与同意交错时人齐后可能多出一条 `pending`，不超员；低-2「我的房间」每次轮询的数据库调用随房间数增长（最多约 100 次，平台不支持 `.in()`）；低-4 同意请求在占位后被平台终止、回应又已被婉拒时残留一个占位，此人再举手并被处理时清掉，否则这条信号一直少一个名额。复审低-6：`raise_id` 为 null 的回应行无法同意或婉拒（代码写入的行都带值，只在平台上留有旧版建表的旧行时出现）；低-7：同意请求读到过时回应（其间被婉拒又重新举手）时 409 文案是「该回应已被婉拒，无法再同意」，状态正确，只是文案不贴切。
- `remaining` = `need − 占位表行数`。`getSignal` 每次取权威值并纠正缓存；附近列表与「我的信号」只读缓存列；发信号不写这两列。缓存并发时可能被旧值覆盖，下次 `getSignal` 纠正。
- 消息读取：先升序取 201 条，不超过 200 条直接用（同毫秒仍按写入先后）；超过才降序取最近 200 条再翻转。快照里的 `lastMessage` 以本次读到的消息为准。
- 「我的房间」：发起人、回应者两侧各取最近创建的 200 间，按最后活动时间降序合并截到 50 间，只为这 50 间读信号与对方资料。`MY_ROOMS_LIMIT`、`ROOM_MESSAGES_LIMIT` 从 `routes.mjs` 导出。
- 服务端返回的 `peer`/`responder` 只有 `{ id, name, avatarSeed }`，`isDemo: false` 由适配器补；站点房间 `isDemo` 恒为 false。
- 适配器：本机库里有的房间只返回演示房间，非演示的返回 `null` 且不再问站点；本机部分出错时「我的房间」只返回站点结果。
- **消息正文只发往已确认的房间**（负责人定）：适配器实例记下本次会话里站点确认存在的房间 id（`GET /rooms`、`GET /rooms/:id`、`GET /signals/:id/room`、`accept` 的返回）；`sendMeetMessage` 对未确认的 id 先 `GET /rooms/:id`，404 即抛 `not_found`，不发 POST。读接口对未知 id 照常请求。

## 18. M3-5 接口契约：搭子、站点举报与拉黑（2026-11-13，负责人）

> 范围：两种实现（内存 + sites/）都做搭子；sites/ 补齐 `report`/`block`（行为、幂等、文案同 §2.1）与拉黑联动（§0.3、§16.1 里与拉黑有关的分支在站点全部补上）；`/api/health` 加高德连通探测；code 审查 M3-4 低-7 文案。来源：CHANGES 变更 6。
> **不做**：推送、私信、关注、搭子发信号的服务端通知、撤回单方意愿、「想加入的人」里的搭子标识、搜索地点（M3-6）、刷新后保留（M4-1）。

### 18.1 概念与红线

- **碰过面（`met`）**：一间接头房间里双方各发过至少一条消息。只读后仍然成立。
- **下次还约（意愿）**：`met` 的房间里，一方对另一方表达的单向意愿，按「谁 → 对谁」记一条，与房间多少无关。
- **搭子**：双方互有意愿即成立，按无序的一对人记一条。
- **红线：单方意愿不暴露。** 任何接口都不返回「对方是否点过」；一方点击前后，对方能拿到的所有响应逐字节相同（搭子成立除外）。`wishBuddy` 无论对方点没点，状态码与响应形状一致。
- 搭子关系、意愿都不含坐标；碰面记录只有对方、切片、日期，不含地标以外的位置信息（地标是发起人自填的模糊文字，沿用 `MeetRoomView.placeLabel`，界面在碰面记录里**不显示**）。

### 18.2 类型与接口（backend；同步进 §2 的 `DataStore` 与 §11.1 的 `DataApi`）

```ts
export interface BuddyState { wished: boolean; isBuddy: boolean }   // wished 只指调用者本人
export interface BuddyView { peer: VisitorPublic; since: string; isDemo: boolean }   // since = 成为搭子的时刻

wishBuddy(visitorId: string, roomId: string): BuddyState
listBuddies(visitorId: string): BuddyView[]
removeBuddy(visitorId: string, peerId: string): void
```

视图加字段（都加进坐标守卫）：
- `MeetRoomView.met: boolean`、`MeetRoomView.myWish: boolean`（查看者本人对这位对方有没有意愿）、`MeetRoomView.isBuddy: boolean`。
- `SignalView.initiatorIsBuddy: boolean`（查看者与发起人互为搭子；本人的信号恒为 `false`）。

| 函数 | 行为与权限 | 幂等性 | 错误 |
| --- | --- | --- | --- |
| `wishBuddy` | 房间可见性同 `getMeetRoomById`（不存在、非双方、拉黑 → `not_found` `接头房间不存在`）；房间须 `met`，否则 `conflict` `双方都说过话后才能约下次`；只读房间可以点。记下「我 → 对方」的意愿；对方也有 → 成为搭子 | 重复调用结果一致；已是搭子直接返回 `{ wished: true, isBuddy: true }` | 见左 |
| `listBuddies` | 本人的全部搭子，`since` 降序；排除有拉黑关系的；站点最多 `BUDDIES_LIMIT = 100` | — | `访客不存在` |
| `removeBuddy` | 删除这对搭子关系，并删除**双方**互相的意愿（之后再碰面可以重新点）；不是搭子也不报错（顺带清掉本人对此人的意愿） | 幂等 | `访客不存在` |

- `block`（两种实现）：生效时删除这对人的搭子关系与双方意愿。终态不变量：**存在拉黑关系的两个人之间不存在搭子关系**。
- `getNearbySignals` 排序改为（修订 §3）：① 距离档位升序 → ② `initiatorIsBuddy` 在前 → ③ 真实在演示之前 → ④ `createdAt` 降序。
- 清理联动（内存实现）：`prune` 访客、清空演示数据（`clearDemoSignals`）时，连带删掉涉及这些访客的搭子关系与意愿，不留悬空记录。
- 内存实现不持久化（刷新后保留属于 M4-1，届时一并处理）。

### 18.3 演示伙伴（backend，`src/demo/partner.ts`，补 §16.3）

| 触发（访客的调用成功后） | 演示伙伴的动作 |
| --- | --- |
| `wishBuddy` 一间对方是演示访客的房间，返回 `isBuddy: false` | `DEMO_PARTNER_DELAYS.buddyMs = [1500, 2500]` 后，对方调 `wishBuddy`，只安排一次 |

- 仍然不开后门、吞掉标准接口的错误；演示伙伴不主动先点，不解除搭子。
- 评委路径：演示伙伴已说过开场白（§16.3）→ 评委发一句 → `met` → 点「下次还约」→ 约 2 秒后成为搭子 → 回到附近，这位演示搭子的信号置顶带标识。

### 18.4 站点表（`sites/migrations/003_buddies_blocks.sql`，守 DDL 限制；用户 2026-11-13 同意）

| 表 | 列 | 约束与索引 |
| --- | --- | --- |
| `app.blocks` | `blocker_id text`、`blocked_id text`、`created_at timestamptz` | `UNIQUE (blocker_id, blocked_id)`；索引 `(blocked_id)` |
| `app.reports` | `id uuid` 主键、`reporter_id text`、`target_type text`、`target_id text`、`reason text`、`created_at timestamptz` | `UNIQUE (reporter_id, target_type, target_id)`；索引 `(target_type, target_id)` |
| `app.buddy_wishes` | `wisher_id text`、`target_id text`、`room_id uuid`、`created_at timestamptz` | `UNIQUE (wisher_id, target_id)` |
| `app.buddies` | `a_id text`、`b_id text`（写入前按字符串排序，`a_id < b_id`）、`room_id uuid`、`created_at timestamptz` | `UNIQUE (a_id, b_id)`；索引 `(b_id)` |
| `app.rooms` 加列 | `initiator_spoke boolean`、`responder_spoke boolean`（可空，`null` 当 false） | — |

- 新表不含坐标、IP、密钥。`reports.reason` 过长度上限（沿用内存实现的校验；没有就定 200 字）。
- `met` = 两列都为 true。发消息成功后把发送方那一列置 true（已是 true 不写）。迁移前的旧房间两列为 null：`GET /api/rooms/:id` 读到消息后以消息为准，并顺手把缺的列补上。

### 18.5 站点无事务下的流转（backend）

- **wishBuddy**：校验房间与 `met`、复查拉黑 → 插入意愿（冲突即已有）→ 读对方意愿 → 有则插入 `buddies`（冲突即已有）→ **再查一次拉黑**，有拉黑就删掉刚才的搭子行与意愿并按房间不可见返回 404。
- **removeBuddy**：删 `buddies` 行，再删双方意愿。
- **block**：先插入 `blocks` 行，再做联动：删这对人的 `buddies` 行与双方意愿；释放占位（见下）；重数受影响信号的 `accepted_count`/`response_count` 缓存。
- **拉黑释放占位（§16.1）**：这对人之间所有 `accepted` 的回应（任一方是发起人），按 `(response_id, raise_id)` 删占位（§17.4 的规则不变）。回应行保持 `accepted` 不动，房间不删，只是对双方不可见。因此 §17.4「每条已同意的回应都有同轮次占位」的不变量改为「…除非双方存在拉黑关系」；`accept` 的幂等自愈分支遇到拉黑一律拒绝，不补占位。
- **拉黑过滤要补的地方**：附近、`getSignal`（非本人时返回 404）、`respond`、`accept`、`listResponses`（是否隐藏被拉黑者的回应，以内存实现现状为准，两种实现跑同一组契约用例）、`responseCount`/`remaining` 口径、全部 `/api/rooms/**`（列表排除、单间 404、消息拒读拒发按 §2.1 `forbidden`）、`listBuddies`。每个请求最多用 2 次查询取出「与我有拉黑关系的人」集合，不逐条查。
- **report**：校验同 §2.1 → 插入（冲突返回已有）→ 目标是信号时数不同举报人，≥3 → 带条件 `update` 置 `removed` 并记 `ended_at`，释放发信号占位（同 `collapseSignal` 的做法）。
- **契约与交错用例（qa 写，后端交付时附随机调度脚本并做变异检查）**：双方 `wishBuddy` 交错 → 恰好一条搭子关系；`wishBuddy` 与 `block` 交错 → 终态无搭子关系；`wishBuddy` 与 `removeBuddy` 交错 → 终态自洽（有关系则双方意愿都在，或无关系）；`block` 与 `accept` 交错 → 已同意数不超 `need`，拉黑成立后该回应不占位；3 人举报交错 → 信号 `removed` 且占位只释放一次。

### 18.6 站点 HTTP 接口（补 §11.4、§17.5）

| 方法 路径 | 对应 DataApi | 说明 |
| --- | --- | --- |
| POST `/api/reports` | `report` | 体 `{ targetType, targetId, reason }`；201 新建 / 200 已有；过 `report` 频控 |
| POST `/api/blocks` | `block` | 体 `{ targetVisitorId }`；201 / 200；目标访客不存在 404；过 `block` 频控 |
| POST `/api/rooms/:id/buddy` | `wishBuddy` | 恒 200，返回 `BuddyState`；过 `buddy` 频控 |
| GET `/api/buddies` | `listBuddies` | `{ items: BuddyView[] }`（`isDemo` 由适配器补 false） |
| DELETE `/api/buddies/:peerId` | `removeBuddy` | 204；平台若不支持 DELETE 方法，改 POST `/api/buddies/:peerId/remove`（先按 DELETE 写，Qoder 验证清单里查） |
| GET `/api/health`（`dev=true` 时） | — | 多返回 `amap: { reachable: boolean, status: number \| null, ms: number }`：不带 Key 请求一次 `https://restapi.amap.com/v3/ip`，3 秒超时；任何 HTTP 响应都算可达。`dev=false` 时不发这个请求、不返回这个字段 |

- 频控新增三桶（访客键，做法同 §17.5）：`report` 10 分钟 > 10 → 429 `举报得太频繁了，稍后再试`；`block` 10 分钟 > 20 → 429 `操作太频繁了，稍后再试`；`buddy` 10 分钟 > 30 → 429 同文案。幂等返回不计。
- 所有返回信号的接口带 `initiatorIsBuddy`；所有返回房间的接口带 `met`、`myWish`、`isBuddy`。取搭子集合、意愿集合各按访客查一到两次，不逐条查。
- code 审查 M3-4 低-7：`accept` 读到过时回应的 409 文案改为 `回应状态已变化，请刷新后再试`（两种实现里只有站点会出现）。

### 18.7 站点适配器（backend，`src/data/site.ts`）

- `report`/`block`：演示目标仍只走本机（§17.6）；其余发往站点，不再得到 `not_implemented`。拉黑真实访客后，本机不需要额外状态。
- `wishBuddy`：演示房间走本机，其余走站点（沿用「已确认房间」集合的做法不强制，因为请求体里没有正文）。
- `listBuddies` = 本机演示搭子 + 站点搭子，按 `since` 降序合并。`removeBuddy`：对方是演示访客走本机，否则走站点。

### 18.8 界面调用约定（frontend）

- **房间页**：`room.met` 为真时出现「下次还约」（只读房间也有）。三种状态：未点 → 可点；已点未成（`myWish && !isBuddy`）→ 不可再点，说明「对方也点了才会成为搭子，对方不会知道你点过」；已是搭子 → 显示搭子标识。状态由 `getMeetRoomSnapshot` 轮询得到；`isBuddy` 由假变真的那一刻给一次提示动效与轻提示（时长与缓动用 DESIGN 令牌，尊重减少动效）。
- **附近**：`initiatorIsBuddy` 的卡片带低调的「搭子」标识（不是大色块，不抢切片与距离的层级）；排序以数据层为准，界面不重排。首次加载之后的轮询里新出现的搭子信号，给一次轻提示「你的搭子 ×× 发了「篮球」信号」，同一条信号只提示一次。
- **「我的」**：加「搭子」列表（头像、代号、演示标记、碰面次数、最近一次的切片与日期、解除入口，解除要二次确认）与「碰面记录」（`listMyMeetRooms` 里 `met` 的房间：和谁、哪个切片、哪天；不显示地标）。碰面次数与最近一次由界面从 `listMyMeetRooms` 算，不另加接口。空状态要说明怎样成为搭子。
- **拉黑、举报**：现有入口不变；拉黑成功后刷新搭子列表、房间列表与附近。站点模式下 `not_implemented` 的分支可以保留作兜底。
- 文案统一用「搭子」「下次还约」，不出现「好友」「关注」。

### 18.9 实现登记（backend 交付后补，2026-11-13）

- `wishBuddy` 检查顺序（两种实现）：房间可见（含拉黑）→ 已是搭子直接返回 `{ true, true }`（即使这间房还没 `met`）→ `met` → 记意愿 → 成立。
- **删除顺序（修订 §18.5）**：`removeBuddy` 与 `block` 的联动都是**先删双方意愿，再删搭子行**。原文的顺序在交错下会留下「有搭子行、没有意愿」。站点 `wishBuddy` 写完后复核「搭子行 ⇔ 双方意愿都在」，不符再来一轮，最多 4 轮。
- 不是搭子时 `removeBuddy`：删本人意愿，不动对方意愿；站点另外再删一次搭子行（防对方刚好凑成一对）。
- `block` 的联动幂等：重复拉黑会再跑一遍，补齐上次中断留下的残局。站点 `accept` 在占位并置 `accepted` 之后再查一次拉黑，有则退还本轮占位并 403。
- 举报、拉黑错误 code（两种实现）：未知目标类型、理由超过 `REPORT_REASON_MAX = 200` 字 → `invalid_input`；举报目标不存在 → `not_found`；举报自己、举报自己发起的信号、拉黑自己 → `forbidden`；拉黑目标不存在 → `not_found` `访客不存在`。已结束的信号被 3 人举报同样置 `removed`。
- 状态码：`report`、`block` 201 新建 / 200 已有；`wishBuddy` 200，未 `met` 409，房间不可见 404；`DELETE /api/buddies/:peerId` 恒 204。`buddy` 频控只在本人意愿不存在、真正写入时计数。
- 演示伙伴：按一对人防重复安排，动作执行后放开（访客解除后再点，伙伴会再点一次）。
- 适配器：举报、拉黑、解除搭子按 `isDemo` 标记判断是否演示目标（原来按「本机库里有没有这个访客」判断，真实访客进入后也在本机库里，会误判）。
- 已知并接受：每个请求多 2–4 次查询（拉黑、搭子、意愿整批取）；`listBuddies` 读对方资料逐个查，最多 100 位；迁移前的旧房间在被打开一次之前，列表里 `met` 为 false；内存实现的 `met` 每次从消息现算。
- `application` 新增注入参数 `fetch`（只给 health 探测用）；测试用的 harness 必须传假实现，不能真的请求高德。

### 18.10 举报与拉黑入口（frontend；用户 2026-11-13 决定本轮补）

- 入口两处：接头房间页头部「更多」菜单（对象是对方）；附近信号行上的「更多」（对象是发起人与这条信号，本人的信号不显示；信号详情抽屉并不存在，实现时改挂在这里）。菜单项：「举报」「拉黑」。
- 举报：选一个固定理由（如「骚扰或不友善」「虚假信号」「不当内容」「其他」），不做自由输入；房间页举报对象是访客（`targetType: 'visitor'`），信号详情举报对象是信号（`targetType: 'signal'`）。成功轻提示「已收到举报」，重复举报同样提示，不暴露是否已举报过。
- 拉黑：二次确认，说明后果（互相看不到对方的信号与房间、自动解除搭子、目前不能撤销）。成功后：在房间页则退回「消息」页；刷新搭子列表、房间列表与附近。
- 演示对象同样可以举报与拉黑（只在本机生效）。失败按 `reason` 轻提示。
- 不做：拉黑名单管理与取消拉黑（数据层没有接口，赛后再做）。

### 18.11 审查与界面登记（2026-11-14）

- code 审查登记（reviews/code-2026-11-13-m3-5.md，可合并）：低-4 已修——站点 `wishBuddy` 要搭子行与双方意愿都在才直接返回，否则走正常流程由 settle 补齐或删掉孤儿行（孤儿行出在未 `met` 的房间时得到 409，等以后在 `met` 的房间里点或解除时清掉）。登记不改：低-1 被拉黑方在 `respond`、消息接口能看到「拉黑」字样（契约如此，赛后考虑统一 404）；低-2 `dev=true` 时匿名 health 每次都探高德（正式部署 `dev=false`）；低-3 拉黑集合查询上限 1000 行，被超过 1000 人拉黑时过滤会漏；低-5 `getSignal`、`accept` 查拉黑集合超过 §18.5 写的「最多 2 次」，只影响性能；低-6 举报接口能确认已下架或已拉黑的信号是否存在。
- 界面登记（frontend 交付与返工后）：手机布局（<768）成为搭子时不弹轻提示，靠 `buddy-prompt` 高亮、头部徽章与 `aria-live` 表达，电脑宽度仍弹；举报与拉黑抽屉是 `SafetySheet`（展示）+ `SafetyDrawer`（接线），拉黑成功经外壳的 `notifyBlocked`/`blockTick` 通知附近与搭子列表重取；`useMeetRooms` 的房间比较含 `met`/`isBuddy`/`myWish`；新增 `focus-ring-inset` 用于分组列表行。

---

## 19. M3-6 接口契约：搜索任意地点（2026-11-14，负责人）

> 范围：site 模式下输入地名或地址，站点函数代查高德「Web 服务」接口，选中后作为查询原点或发出位置。local 模式的界面不变（只搜内置地点表）。
> **不做**：拖地图选点、加载地图脚本、逆地理编码、搜索历史与「最近使用」里记搜索结果、访客级搜索频控与输入防抖（用户 2026-11-14 决定不做）、「搜索由高德提供」字样（用户决定不加）；不发布站点、不 push。

### 19.1 类型与接口（backend；同步进 §2 的 `DataStore` 与 §11.1 的 `DataApi`）

```ts
interface PlaceHit {
  id: string        // 仅作列表 key，本次结果内唯一；不持久化
  name: string      // 地点名，最长 40 字，超出截断
  detail: string    // 省市区 + 地址拼成的一行，最长 60 字，可为 ''
  lat: number       // WGS-84，已吸附 100m 原点网格
  lng: number
}
interface PlaceSearchOptions {
  city?: string     // 可选粗粒度城市偏置（如「成都」「上海」），最长 20 字；仅影响排序偏好，不传坐标
}
searchPlaces(visitorId: string, query: string, options?: PlaceSearchOptions): PlaceHit[]
```

- `query` 去首尾空白后 1–40 字；空 → `invalid_input` `输入要搜索的地点`；超长 → `invalid_input` `搜索词太长了`。不过敏感词。
- `options.city`（2026-11-22 新增，可选）：仅收粗粒度城市名字符串（去首尾空白后按码点截到 20 字），非字符串或空串忽略，**绝不传坐标**。
- 最多返回 10 条；按上游顺序；名称与吸附后坐标都相同的去重。没有结果返回 `[]`，不是错误。
- 访客不存在：内存实现抛 `unauthorized`，站点 401（同其他接口）。
- 内存实现：在内置地点表里按名称包含匹配（忽略大小写），`detail` 为城市名，坐标同样吸附 100m；传了 `options.city` 时优先排匹配该城市的结果，其余城市仍保留。只为两种实现跑同一组契约用例；界面在 local 模式不调用它。
- **坐标例外登记**：这是唯一返回坐标的视图。返回的是公开地点的坐标（不是任何访客的位置），且已吸附 100m；客户端拿它当自己的查询原点，与浏览器定位得到的原点同等对待。其余视图仍不含坐标。

### 19.2 站点实现（backend，`sites/**`）

- `POST /api/places/search`，体 `{ q, city? }`（搜索词与可选粗粒度城市名只进 POST 体、不进 URL 与日志；`city` 仅作粗粒度城市偏置，绝不接收坐标）；200 `{ items: PlaceHit[] }`。需要访客身份头。**不设访客级频控**（用户决定）。
- 上游调用（URL、参数、返回字段先对照高德开放平台当前文档核实，不凭记忆）：
  1. 关键字搜索 `https://restapi.amap.com/v3/place/text`：`keywords=q`、`offset=10`、`page=1`、`extensions=base`；传入有效 `city`（非空字符串，按码点截到 20 字）时附带 `city` 与 `citylimit=false`（优先返回所选/当前城市，异地关键词仍可全国命中）；未传 `city` 时与原来完全一致（全国不限城市）。
  2. 第 1 步结果为 0 条时，再调地理编码 `https://restapi.amap.com/v3/geocode/geo`：`address=q`（支持门牌地址）；传入有效 `city` 时附带 `city`。
  每次搜索最多 2 次上游请求，各 3 秒超时，用 `application` 已有的注入参数 `fetch`。
- **只发给高德**：搜索词、可选粗粒度城市名（及 `citylimit=false`）和 Key。不发访客 id、访客坐标、访客 IP（不转发任何请求头）。服务端不存、不记录搜索词与城市名；日志与错误信息里不出现带 Key 的 URL。
- 坐标：高德返回 GCJ-02（`"lng,lat"` 字符串），先转 WGS-84（迭代反算，误差 < 2m；放 `sites/functions/geo.mjs`），再吸附 100m。坐标缺失或不合法的条目丢弃。
- Key：`application` 新增参数 `amapKey`（字符串或空）；`index.ts` 用 `Deno.env.get('AMAP_KEY')` 读取后传入。Key 不写进仓库、不出现在任何响应里。
- 失败统一为 503，code `unavailable`，文案 `搜索暂时用不了，先从下面的地点里选`：Key 未配置、超时、网络错误、HTTP 非 200、响应不是 JSON 对象、关键字搜索的 `status !== '1'`。不把上游的错误内容透给客户端。
- **地理编码兜底例外**（平台验证 2026-11-14：搜「zxqvjk」时关键字 0 条，地理编码回 `status !== '1'`）：这一步的 `status !== '1'` 只在 `infocode` 属于 Key/配额/权限/服务类（`1xxxx`，以及同属配额/服务到期的 `4xxxx`）时报 503；其余 `infocode`（`2xxxx` 请求类、`3xxxx` 引擎类如 30001）或缺失 `infocode` 而响应是合法 JSON 对象 → 按没结果返回 200 `{ items: [] }`。超时、网络错误、HTTP 非 200、不是 JSON 仍是 503。
- `GET /api/health`（`dev=true` 时）的 `amap` 多一个字段 `keyConfigured: boolean`。
- 适配器 `src/data/site.ts`：`searchPlaces` 直接走站点（不经本机演示库）；503 → `DataError` code `unavailable`（§13.1 新增此类别）。

### 19.3 界面调用约定（frontend）

- 入口是现有选位置主体 `PlacePickerBody` 的搜索框（选位置抽屉与发起抽屉的「发出位置」共用）。内置地点仍然边输边筛（现状不变）。
- 仅 site 模式且搜索词非空时，在内置结果下方多一行「搜索更多地点」，点它或按回车才发一次 `searchPlaces`（不边输边发）。结果显示 `name` 与 `detail`，不显示坐标。三步以内：打开抽屉 → 输入并回车 → 点结果。
- 状态：搜索中、无结果（`没找到这个地点，换个说法试试`）、失败（用错误文案，内置地点仍可选）。新搜索发出后丢弃旧请求的结果。
- 选中后：原点 label 用 `name`；本机 `gs.origin` 存 `{ lat, lng, snapped: true, label }`（`label` 可缺省，旧数据兼容），恢复时显示该 label。发出位置同理（`placeId: null`）。搜索到的原点不是内置地点，照常计入换位置频控（§11.5，不改）。
- 还没有访客身份时不显示「搜索更多地点」。

### 19.4 实现登记（backend 交付，2026-11-14）

- 高德文档核对（lbs.amap.com，2026-11-14）：两接口都是 GET；`status` 为字符串 `"1"` 成功、`"0"` 失败（失败原因在 `info`）；`location` 为 `"经度,纬度"` 字符串；字段「有值是字符串、没值是空数组 `[]`」，一律按「不是字符串就当 ''」处理。关键字搜索 `offset` 官方建议 ≤ 25，取 10；地理编码返回 `geocodes[]`（`province` `city` `district` `street` `number` `location` `level`，实际响应还有 `formatted_address`，文档表格里没列，缺失时用省市区街道门牌拼）。两次请求都显式带 `output=JSON`。
- 「第 1 步结果为 0 条」按**过滤后的可用条目**为 0 判定（`pois` 为空，或全是缺名称、坐标不合法的条目），再走地理编码。
- 关键字结果：`name` = POI 名称；`detail` = `pname`+`cityname`+`adname`+`address` 依次拼接：与已拼某项完全相同则跳过（直辖市省市同名）；以已拼部分的某个后缀开头（地址自带「上海市黄浦区」或「黄浦区」前缀）则去掉最长的那段前缀再接；其余原样接上，不因「包含」丢段（code 审查 M3-6 低-3）。地理编码结果：`detail` = 完整地址（`formatted_address`）；`name` = 去掉省市区前缀后的部分（如「阜通东大街6号」），去不掉时等于完整地址。`id` 为 `p1`…`p10`（内存实现用内置地点 id）。截断按码点。
- GCJ-02 → WGS-84：`geo.mjs` 的 `gcjToWgs`（正向公式 + 不动点迭代，阈值 1e-7 度，最多 20 轮；中国范围外原样返回）；另导出 `wgsToGcj`、`outOfChina`、`parseAmapLocation` 供测试。吸附后坐标与 `src/lib/grid` 的 `snapToGrid(·,·,100)` 相同。
- 顺序：身份（401）→ 读体 → 搜索词校验（400）→ Key 未配置（503，不发上游请求）→ 上游。地理编码兜底的宽松判定在 `amapGet(…, { lenient: true })` 与 `amapServiceFailure(infocode)`（`/^[14]\d{4}$/`，数字或字符串都认）；错误码分段依据 lbs.amap.com/api/webservice/guide/tools/info（10001–10045 Key/权限/配额/QPS/服务状态，20000–20012 与 20800–20803 请求/内容/路线，300xx 引擎，40000–40003 余额/围栏/服务到期）。内存实现：访客不存在 → `unauthorized`（文案同站点 401）→ 搜索词校验。上游的任何失败都在 `amapGet` 内捕获后换成 503 `unavailable`，原始错误（可能含带 Key 的 URL）不外传、不进 `console.error`。
- `application({ amapKey })` 缺省 `''`；`index.ts` 传 `Deno.env.get('AMAP_KEY') ?? ''`。站点适配器：逐条校验结果（`id`/`name` 非空字符串、`detail` 字符串、`lat`/`lng` 合法），不合格丢弃，合格的再吸附一次 100m（低-4）；`index.ts` 读 `AMAP_KEY` 包 try/catch，抛错按未配置（低-2）；503 的约定形状响应体原样还原为 `code: 'unavailable'`；非约定形状的 503（平台网关页）仍按 §13.1 归 `network`。
- 新增常量（两种实现一致）：`PLACE_QUERY_MAX = 40`、`PLACE_HITS_MAX = 10`；`store.ts` 另有 `PLACE_NAME_MAX = 40`、`PLACE_DETAIL_MAX = 60`。

## 20. M3.5-1 接口契约：广场帖子（图文，local）（2026-11-14，负责人）

> 范围：CHANGES 变更 4 的图文部分，只做本机实现。帖子接口进 `DataStore` 与 `DataApi`；site 模式下这组接口本轮全部走本机实现（M3.5-4 换成站点）。
> **不做**：视频（M3.5-2）；同感、评论、收藏、分享、举报帖子、转成信号、发帖频控、敏感词（M3.5-3）；站点表与媒体上传（M3.5-4）；不发布站点、不 push。

### 20.1 类型与接口（backend；同步进 §2 的 `DataStore` 与 §11.1 的 `DataApi`）

```ts
interface PostImage {
  ref: string      // 不透明引用，1–200 字。演示图是静态路径（'/demo/plaza/…'）；本机图是 'idb:<key>'；站点以后是存储地址
  width: number    // 压缩后的像素宽高，整数 1–4096；界面用它预留占位，瀑布流不跳动
  height: number
}
interface PostView {
  id: string
  author: VisitorPublic
  text: string               // 去首尾空白后 0–1000 字
  images: PostImage[]        // 0–9 张，顺序即展示顺序，第一张是封面
  slice: SliceKey | null
  cityId: string | null      // 内置城市 id；null = 没附地点
  placeId: string | null     // 内置地点 id（给 M3.5-3 转成信号预填用）；有它时 cityId 必为该地点的城市
  placeLabel: string | null  // 展示用：'上海 · 人民广场' 或 '上海'；null = 没附地点
  likeCount: number          // 本轮只读：演示帖带预置值，自己发的为 0（同感在 M3.5-3）
  isDemo: boolean
  isMine: boolean
  createdAt: string
}
interface CreatePostInput {
  text?: string
  images?: PostImage[]
  slice?: SliceKey | null
  cityId?: string | null
  placeId?: string | null
}
interface PostQuery {
  cityId?: string | null     // 缺省或 null = 全部城市
  slice?: SliceKey | null    // 缺省或 null = 全部切片
  sort?: 'latest' | 'hot'    // 缺省 'latest'
  cursor?: string | null
}
interface PostPage { items: PostView[]; nextCursor: string | null }

createPost(visitorId: string, input: CreatePostInput): PostView
listPosts(viewerId: string, query?: PostQuery): PostPage
getPost(viewerId: string, postId: string): PostView | null
deletePost(visitorId: string, postId: string): void
```

- **校验**（`invalid_input`，文案括号内）：文字与图片都没有（`写点什么，或者加一张图`）；文字超 1000 字（`最多 1000 字`）；图片超 9 张（`最多 9 张图`）；`ref`、宽高不合规或 `slice`、`cityId`、`placeId` 不存在（`内容有误，换一个再试`）。给了 `placeId` 而没给 `cityId` 时自动补上；两者矛盾按 `placeId` 为准。访客不存在 → `unauthorized`。
- **排序**：`latest` 按 `createdAt` 降序，再按 `id`；`hot` 按 `likeCount` 降序，再按 `createdAt` 降序。排序不区分演示与真实。
- **分页**：每页 `POSTS_PAGE_SIZE = 60`。内存实现本轮一页放完，`nextCursor` 恒为 `null`；保留字段是为站点实现不改契约。
- **可见性**：与作者之间存在拉黑（任一方向）的帖子不出现在 `listPosts`，`getPost` 返回 `null`。`getPost` 找不到返回 `null`，不抛错。
- **删除**：只能删自己的；别人的或不存在的一律 `not_found`（不泄露是否存在）。演示帖不能删。
- **红线**：帖子不存、不返回任何坐标；地点只有内置城市与内置地点的 id 和名称。（2026-11-20 用户定：M3.5-4b 起 site 模式可附高德搜到的地点，只存地点名与城市、仍不存坐标；契约在 M3.5-4b 开工前修订，见 DECISIONS。）`PostView`、`PostImage`、`PostPage` 加进 `ViewsContainNoCoordinates`。`ref` 走白名单（code 审查 M-1，2026-11-14）：整串匹配 `/^idb:[A-Za-z0-9_-]{1,64}$/` 或 `/^\/demo\/plaza\/[a-z0-9-]+\.(webp|svg)$/`，且不超过 200 字；`data:`、`blob:`、`javascript:`、任何第三方地址都不收，不合规按上面的 `内容有误` 处理。M3.5-4 接站点存储时在白名单里加站点存储的固定前缀，不放开成任意地址。
- **不过敏感词、不频控**：M3.5-3 一起加。

### 20.2 本机保留（backend 提供恢复入口，frontend 负责存取）

- 自己发的帖子刷新后保留。`src/data` 不碰 IndexedDB：
  - backend：`SeedInput` 增加 `posts?: SeedPostInput[]`（`id?`、`visitorId`、`text`、`images`、`slice`、`cityId`、`placeId`、`likeCount?`、`isDemo?`、`createdAt?`；同 id 已存在则跳过，绕过文字以外的业务限制但保留结构校验），`SeedResult` 增加 `posts: PostView[]`。`src/data/index.ts` 导出 `restoreLocalPosts(visitorId: string, records: StoredPost[]): PostView[]`，内部调本机 store 的 `seed`，只接受 `isDemo` 为假、作者是 `visitorId` 的记录，其余丢弃。`StoredPost` = `Pick<PostView, 'id' | 'text' | 'images' | 'slice' | 'cityId' | 'placeId' | 'createdAt'>`。
  - frontend：适配文件（放 `src/app/plaza/`）用 IndexedDB 存两样东西：压缩后的图片（键即 `ref` 里的 key）与 `StoredPost` 记录（按访客 id 分开）。`createPost` 成功后写入；访客就绪后读出并调 `restoreLocalPosts`；`deletePost` 成功后删记录与图片。IndexedDB 不可用（无痕窗口等）时照常发帖，只是刷新后不保留，界面给一句说明，不报错。
- 图片只存在访客本机，只有自己看得到。发帖界面要有一句大白话说明（沿用 `LocalOnlyNote` 的口径）。

### 20.3 演示帖（backend，`src/demo/posts.ts`，平台无关）

- `ensureDemoPosts({ cityId, now? }, store?)`（界面不能直接拿 store，所以 store 在后且有缺省）：幂等，同一 `cityId` 重复调用结果一致；换城市时先清掉旧的演示帖再建。生成 16 条，全部 `isDemo: true`，作者是带 `isDemo` 的演示访客（可复用演示信号的代号生成，不要求是同一批人）。
- 分布：12 条在 `cityId` 所在城市（`cityId` 为 `null` 时用上海），其中约一半附内置地点、一半只附城市；4 条在其他城市。六个切片各至少 2 条，另有 4 条不关联切片（学 AI、vibecoding 等）。`createdAt` 分布在过去 72 小时内，`likeCount` 3–480 且不与时间同序（让「最新」「最热」排出来明显不同）。纯文字或单图合计至少 3 条，其中至少 1 条纯文字；至少 4 条多图（2–4 张）。「最新」与「最热」在本城筛选和全部城市下首条都不同。
- 文案要像真人随手发的，口语、具体、不带营销腔；不出现真实人名、联系方式、门牌。
- 图片只引用 §20.4 的清单，常量放 `src/demo/post-media.ts`，每张图最多用一次。
- 「隐藏演示数据」开关（`gs.demoHidden`）同样管帖子：backend 提供 `clearDemoPosts(store)`，由前端调用。

### 20.4 演示素材清单（frontend 产出文件，backend 按此引用；合计 ≤4MB，单张 ≤220KB）

目录 `public/demo/plaza/`。照片为 WebP（质量约 78），插画为 SVG（代码绘制，色彩鲜明，深浅色下都能看）。尺寸必须与下表一致：竖 960×1280，方 1080×1080，横 1280×960。

| 文件 | 尺寸 | 内容 |
| --- | --- | --- |
| coffee-1.webp、coffee-2.webp | 方、方（coffee-1 在 M3.5-2a 由竖改方） | 咖啡馆、手冲或拿铁 |
| coffee-3.webp | 横 | 窗边座位 |
| meal-1.webp、meal-2.webp、meal-3.webp | 竖、方、竖 | 家常馆子、火锅或面 |
| basketball-1.webp、basketball-2.webp | 竖、竖（basketball-2 在 M3.5-2a 由横改竖） | 街头球场 |
| badminton-1.webp、badminton-2.webp | 方、竖 | 羽毛球馆、球拍与球 |
| walk-1.webp、walk-2.webp、walk-3.webp | 竖、竖、横 | 小区、公园、傍晚街道 |
| gaming-1.webp、gaming-2.webp | 横、方 | 手机或桌面游戏、手柄 |
| city-1.webp、city-2.webp | 竖、方 | 城市街景、夜景 |
| ai-study-1.svg、ai-study-2.svg | 竖、方 | 插画：学 AI 的笔记、卡片 |
| vibecoding-1.svg、vibecoding-2.svg | 竖、横 | 插画：vibe coding、终端与编辑器 |
| weekend-1.svg | 方 | 插画：周末计划清单 |

- 照片来源只用明确可商用且不要求署名的（Unsplash、Pexels 许可）；照片里不出现可辨认的人脸正面特写、车牌、商标特写。逐张来源（地址、作者、下载日期、许可）记在 `design/plaza-demo/SOURCES.md`。
- 下载不到合适照片的条目，用同名 `.webp` 的插画风图片顶上并在 SOURCES.md 注明；文件名与尺寸不变。

### 20.5 界面调用约定（frontend）

- 路由：`/plaza` 列表；`/plaza/:postId` 详情（电脑宽度可以是覆盖层，但地址要能直接打开和分享）。
- 筛选：城市默认是当前原点所在城市（按 §10.3 的同城判定；没有则「全部」），切片默认全部，排序默认最新。换筛选即重新 `listPosts`。
- 发帖：入口在广场页；选图 → 浏览器内压缩（长边 ≤1600px，WebP，不支持时 JPEG；只收 `image/jpeg`、`image/png`、`image/webp`、`image/heic` 能解码的，单张原图 ≤20MB）→ 预览、删除、调整顺序 → 配文、可选切片与地点（内置城市或内置地点）→ 发布。从点「发帖」到在列表里看到自己的帖子不超过 3 步。压缩与 IndexedDB 是浏览器专属，放 `src/app/plaza/` 的适配文件里，不进 `src/data`、`src/lib`。
- `ref` 的解析集中在一处：`idb:` 开头的从 IndexedDB 取出转成对象地址（用完释放），其余当作普通地址。取不到时显示占位，不报错。
- 卡片：封面（按 `width/height` 预留比例，极端比例裁到 3:4–4:3 之间）、首行文字、头像与代号、`likeCount`（只展示，不可点）、「演示」徽章。纯文字帖用文字卡片，不放假封面。
- 详情：图片轮播（手势、键盘左右键、页码）、正文、作者、切片与地点、时间；自己的帖子有「删除」（二次确认）。互动按钮本轮不出现，不放不能点的占位。
- 演示帖：访客进入且未隐藏演示数据时调 `ensureDemoPosts`；「显示演示信号」开关的文案如需改成同时涵盖帖子，由前端在 DESIGN.md 定。
- site 模式：广场照常可用，帖子只在本机；页面上说明「广场内容暂时只存在这台设备上」。

### 20.6 实现登记（2026-11-14，交付后负责人确认）

- **导出**：`src/data` 导出 §20.1 的类型、`StoredPost`、`SeedPostInput`，常量 `POSTS_PAGE_SIZE=60`、`POST_TEXT_MAX=1000`、`POST_IMAGES_MAX=9`、`POST_IMAGE_SIDE_MAX=4096`、`POST_REF_MAX=200`，函数 `restoreLocalPosts`。`src/demo` 导出 `ensureDemoPosts`、`clearDemoPosts(store?)`、`DEMO_POST_MEDIA`。
- **演示帖**：`ensureDemoPosts` 返回 `{ cityId, postIds, visitorIds }`；帖子 id 形如 `demo-p-<cityId>-<i>`，作者 id 形如 `demo-pv-<cityId>-<i>`（12 位作者）。`cityId` 为 `null` 或不认识时用上海。
- **`prune`**：入参加 `postIds?: string[]`；传 `visitorIds` 时连带删这些访客的帖子。
- **`seed` 的帖子**：保留图片、切片、地点、文字长度、`likeCount`、`createdAt` 的结构校验，作者必须已存在；同 id 已存在不重建，但其视图仍放进 `SeedResult.posts`（让 `restoreLocalPosts` 重复调用结果不变）。
- **`restoreLocalPosts`**：丢弃演示记录、作者不是传入者的记录、`id` 不合规的（非字符串、空、超 64 位、以 `demo-` 开头）、`createdAt` 不合规的（非严格 ISO、晚于当前 24 小时以上）；单条不合规只丢那条；访客在本机不存在时返回 `[]`。
- **site 模式**：四个帖子接口全部转到本机实现。本机 store 里没有这位访客时，适配器先向站点读一次 `GET /visitors/:id` 把代号与头像补进本机（只读、不带帖子内容，读不到就用同一 id 兜底建一条），本机已有时零请求。前端恢复前先调一次帖子接口触发这一步（`src/app/plaza/localPosts.ts` 的 `ensureLocalAuthor`）；M3.5-4 给一个明确入口。
- **本机存储**（frontend，`src/app/plaza/`）：IndexedDB 库 `gs-plaza`，图片存 `{ bytes: ArrayBuffer, type }`（webkit 存 Blob 会失败），读取兼容旧的 Blob。发帖先 `createPost`，成功后图片与记录在同一个读写事务里落盘，失败则整体不保留并提示；删除时记录与图片同一事务；孤儿图片清理的读与删在同一事务，有任何一条记录读不懂就整轮跳过。解码前超过 5000 万像素的图直接挡掉。
- **界面与契约的出入（已接受）**：调整顺序不做拖拽，用「往前挪 / 往后挪 / 设为封面」；≥768 的列数是平板 3 列、1024–1279 两列、≥1280 三列。
- **演示素材**：22 个文件（17 张 Unsplash 照片 + 5 张 SVG），约 1.9MB。

## 21. M3.5-2a 接口契约：帖子统一比例与裁剪（2026-11-15，负责人）

> 范围：CHANGES 变更 8 的图片部分，只做本机实现。§20 中与本节冲突的条款以本节为准（§20.5 卡片「极端比例裁到 3:4–4:3」、§20.5 压缩「长边 ≤1600」、DESIGN 里网格 4:5 与轮播收窄规则作废）。
> **不做**：视频及其字段（`durationMs`、`posterRef`、`focalX/focalY`，M3.5-2b）；互动（M3.5-3）；站点（M3.5-4）；不发布站点、不 push。

### 21.1 类型与接口（backend）

```ts
type PostAspect = '3:4' | '1:1' | '4:3'          // 宽:高
const POST_ASPECTS: readonly PostAspect[]         // 顺序 ['3:4', '1:1', '4:3']
const POST_ASPECT_DEFAULT: PostAspect = '3:4'
closestPostAspect(width: number, height: number): PostAspect

interface PostView        { /* §20.1 原有字段 */ aspect: PostAspect }   // 必有
interface CreatePostInput { /* §20.1 原有字段 */ aspect?: PostAspect }
// StoredPost、SeedPostInput 各增加 aspect?: PostAspect
```

- **`closestPostAspect`**：纯函数，放 `src/data` 并导出（前端选图后用它定默认比例，两边口径一致）。比较 `|ln(width/height) − ln(比例)|`，取最小；相等时按 `POST_ASPECTS` 的顺序取靠前的；宽高不是正的有限数时返回 `'3:4'`。
- **缺省**：`createPost`、`seed`、`restoreLocalPosts` 没给 `aspect` 时，有图取 `closestPostAspect(第一张图的宽, 高)`，没图取 `'3:4'`。纯文字帖也带 `aspect`（恒 `'3:4'`，界面不用它）。
- **校验**：`aspect` 给了但不是三个值之一 → `invalid_input`（`内容有误，换一个再试`）。`restoreLocalPosts` 遇到不合规的 `aspect` 不丢整条，按缺省规则重算（旧记录没有这个字段）。
- **不校验图片宽高与 `aspect` 是否一致**：`aspect` 是展示的唯一依据，图片一律 `object-fit: cover` 进这个比例。旧本机帖存的是原比例图，不重裁，显示时居中裁切。
- `PostImage` 不变。`PostAspect` 不含坐标，`ViewsContainNoCoordinates` 不受影响。

### 21.2 演示帖（backend 定比例与配图，frontend 重裁文件）

- 每条演示帖显式带 `aspect`；**同一条帖子里所有图片的文件比例都等于帖子的 `aspect`**。素材尺寸仍只有三种：3:4 为 960×1280，1:1 为 1080×1080，4:3 为 1280×960。
- 带图的演示帖里三种比例各至少 3 条；§20.3 的其余分布要求不变（每张图最多用一次、图文对应、「最新」「最热」首条不同）。
- backend 先调整：优先靠重新搭配现有同比例的图满足，不够的列出「文件名 → 新尺寸」交给负责人；负责人更新 §20.4 的表，frontend 从 `design/plaza-demo/` 的原图重裁（SVG 重画画布）并覆盖 `public/demo/plaza/` 同名文件。`DEMO_POST_MEDIA` 里的宽高与文件保持一致。合计仍 ≤4MB、单张 ≤220KB。

### 21.3 界面调用约定（frontend）

- **发帖**：选图后默认比例 = `closestPostAspect(第一张图)`；比例切换（三选一）作用于整篇，切换后各图裁剪回到居中铺满。每张图一个裁剪框：拖动调位置、双指或滚轮缩放 1–3 倍、一键复位；键盘可操作（方向键移动、加减键缩放）。**不动裁剪框也能直接发**（默认居中铺满），发图文仍 ≤3 步。
- **输出**：发布时逐张用 canvas 按裁剪结果输出，宽固定 1080（3:4 → 1080×1440，1:1 → 1080×1080，4:3 → 1080×810），WebP 质量 0.82，不支持时 JPEG；只保存裁剪后的图，`PostImage.width/height` 写输出尺寸。原图的类型与 20MB、5000 万像素限制沿用 §20.5。`createPost` 必须显式传 `aspect`。
- **展示**：手机瀑布流封面按帖子 `aspect`（只有三种高度）；≥768 网格封面统一 3:4；详情轮播容器用帖子 `aspect`；三处图片一律 `object-fit: cover`，不出现黑边或留白底。骨架改 3:4。删掉按图片宽高收窄比例的旧代码。
- `PostImage.width/height` 只用于 `<img>` 的宽高属性，不再决定容器比例。

### 21.4 实现登记（2026-11-15，交付后负责人确认）

- **导出**：`src/data` 导出 `PostAspect`、`POST_ASPECTS`、`POST_ASPECT_RATIOS`、`POST_ASPECT_DEFAULT`、`closestPostAspect`、`isPostAspect`。站点适配器原样转发 `aspect`。
- **演示帖**：16 条都带 `aspect`；带图 13 条，3:4 五条、1:1 五条、4:3 三条；多图帖 4 条。重裁两张：`coffee-1.webp` → 1080×1080，`basketball-2.webp` → 960×1280（按 SOURCES.md 的来源重新下载原图后裁）。`coffee-3`、`badminton-2`、`city-2`、`ai-study-2`、`vibecoding-1` 本轮没有帖子引用，文件保留。目录合计约 1.9MB。
- **前端文件**（`src/app/plaza/`）：`crop.ts`（纯计算，无 React、无 DOM：`ASPECT_RATIO`、`outputSize`、`visibleFraction`、`clampCrop`、`sameCrop`、`isDefaultCrop`、`sourceRect`、`cropBoxStyle`、`fitSize`）、`CropEditor.tsx`（`CropEditor`、`CroppedImage`、`AspectSwitch`）；`compress.ts` 的导出改为 `prepareImage` 与 `renderCrop`（`compressImage` 已删）。
- **工作副本**：选图时解码一次，生成工作副本（短边目标 1440、长边目标 2160、长边上限 8192）与缩略图（短边 320、长边 640、上限 2048），原图位图随即释放；发布时逐张输出，一次只解一张。
- **比例何时定下来**：用户点过比例控件，或真的调过任意一张的裁剪（拖动、缩放、复位改变了结果），比例就定下来，之后设为封面、挪动、删除第一张都不再改变；否则跟第一张走。图删光后回到自动。换比例会让各图回到居中铺满。
- **发布中**：表单整体 `inert`（`composer-form`），发出的内容以点「发布」那一刻为准。
- **界面与契约的出入（已接受）**：裁剪框上限 `min(44dvh, 400px)`，为的是单张视图在 375×812 与 1280×800 下不用滚动；1 倍且内容区没滚到顶时，向上滚轮先滚内容区。详情轮播宽度 `min(100%, min(72dvh, 760px) × 比例)`。
- **新增 `data-testid`**：`composer-aspect`、`composer-crop`、`composer-crop-reset`、`composer-form`、`composer-single-scroll`；`post-carousel` 带 `data-aspect`。

## 22. M3.5-2a2 接口契约：帖子标题与文字封面（2026-11-15，负责人）

> 范围：CHANGES 变更 9，只做本机实现。§20、§21 中与本节冲突的条款以本节为准（§20.1「文字与图片都没有」的校验改为三者都没有）。
> **不做**：视频及其字段（M3.5-2b）；互动与敏感词（M3.5-3）；站点（M3.5-4）；文字封面的底色或样式选项；不发布站点、不 push。

### 22.1 类型与接口（backend）

```ts
const POST_TITLE_MAX = 20

interface PostView        { /* 原有字段 */ title: string | null }   // 必有；null = 没填标题
interface CreatePostInput { /* 原有字段 */ title?: string | null }
// StoredPost、SeedPostInput 各增加 title?: string | null
```

- **规整**：标题里连续的空白（含换行、制表符）并成一个空格，再去首尾空白；结果为空串按没填处理（`null`）。
- **校验**：规整后按 `[...title].length` 计数（与正文同一口径），超过 20 → `invalid_input`（`标题最多 20 字`）；不是字符串也不是 `null`/`undefined` → `invalid_input`（`内容有误，换一个再试`）。
- **能不能发**（用户 2026-11-15 定）：标题、正文、图片三者有其一就能发，只有标题也可以。三者都没有 → `invalid_input`（文案沿用 `写点什么，或者加一张图`）。只有标题的帖子 `text` 为空串、`images` 为空、`aspect` 为 `'3:4'`。
- **恢复与种子**：`seed` 按上面的规整与校验处理；`restoreLocalPosts` 遇到不合规的标题（类型不对或超长）不丢整条，按没有标题处理。旧本机记录没有 `title` 字段，恢复后 `title` 为 `null`。只有标题的记录要能恢复。标题不合规、同时又没有正文和图片的记录整条丢弃（三者都为空；正常写入不会产生这种记录）。
- **导出**：`src/data` 导出 `POST_TITLE_MAX`。站点适配器原样转发 `title`。标题不过敏感词、不频控（M3.5-3 与正文一起加）。
- `title` 不含坐标，`ViewsContainNoCoordinates` 不受影响。

### 22.2 演示帖（backend）

- 16 条里 7–9 条带标题，其余不带；标题像真人随手起的，口语、具体，不重复正文第一句，≤20 字。
- 纯文字演示帖至少 2 条：一条有标题加正文，一条只有正文没有标题（让文字封面的两种取字方式都能在广场上看到）。§20.3、§21.2 的其余分布要求不变（切片与城市分布、三种比例各至少 3 条带图帖、每张图最多用一次、「最新」「最热」首条不同）。

### 22.3 界面调用约定（frontend）

- **文字封面**：没有图片的帖子在瀑布流、网格、详情顶部都显示固定 3:4 的文字封面，与同列图片卡同宽。只有一种样式：中性底色加大字，不用渐变，深浅色自适应。封面上的字：有标题用标题，没有标题用正文开头，放不下省略。用代码排版，不生成图片；字号、内边距、行高都按封面宽度等比缩放（容器查询单位或等价做法），同一段字在 375 双列与 1280 网格里折行位置相同。封面文字读屏可读，不与封面下方那行重复朗读。
- **卡片结构**（图片帖、文字帖、以后的视频帖同一套）：封面 → 标题或正文首行（最多两行）→ 头像、代号、同感数。有标题显示标题，没有就沿用正文首行；两者都没有（只有图）时这一行不占位的现有做法不变。
- **详情**：图片帖是轮播，文字帖是文字封面（宽度规则与 3:4 轮播一致）；下面有标题时标题加粗在正文上方，再接完整正文。只有标题的帖子没有正文段。
- **发帖**：抽屉里加标题输入（单行，可不填），超过 20 字输不进去，旁边有「n/20」计数；计数口径与数据层一致（`[...title].length`），中文输入法组字过程中不截断、组字结束后再裁到 20。标题、正文、图片有其一即可点「发布」。`createPost` 传 `title`；本机记录（`StoredPost`）带 `title`。
- **旧本机帖**：没有标题照常显示；旧的纯文字帖换成文字封面，字取正文开头。

### 22.4 实现登记（2026-11-15，交付后负责人确认）

- **数据层**：规整与校验在 `src/data/store.ts` 的 `normalizePost`，`createPost` 与 `seed` 共用；`restoreLocalPosts`（`src/data/index.ts`）另有一份同样的标题判断（code L-2，M3.5-3 加敏感词时合成一个导出函数，并一并去掉零宽与双向控制字符，code L-1）。站点适配器把 `input` 原样交给本机实现。
- **演示帖**：8 条带标题；纯文字 3 条（1 条标题加正文，2 条只有正文）。
- **前端文件**（`src/app/plaza/`）：新增 `TextCover.tsx`；`postLayout.ts` 新增 `coverTextOf`；令牌 `--paper`（浅 #ECEBE6 / 深 #232325）。
- **文字封面排版**：容器查询单位 cqi。标题字号按 `[...title].length` 分三档（≤4 字 18cqi、5–10 字 15cqi、11–20 字 12cqi，design A-1），最多 5 行；正文 9cqi，保留换行，最多 7 行；放不下省略。封面整块 `aria-hidden`。
- **标题输入**：不用 `maxLength`（它按 UTF-16 计数），按码点截断；组字结束后再裁；满 20 字时计数变主文字色加粗，sr-only 播报区出现「标题最多 20 字」。界面计数按原始输入算，可能比规整后的字数多（code L-4，已接受，留 M4-1）。
- **新增 `data-testid`**：`post-text-cover`（`data-source="title"|"text"`）、`post-card-caption`、`post-title`、`composer-title`、`composer-title-count`、`composer-title-limit`；删除 `post-card-text`。

## 23. M3.5-2b 接口契约：视频发布（2026-11-16，负责人）

> 范围：CHANGES 变更 4、变更 8 的视频部分，只做本机实现。§20–§22 中与本节冲突的条款以本节为准（§22.1「能不能发」加上视频）。
> **不做**：自制播放器、自动播放、演示视频（M3.5-2c）；互动与敏感词（M3.5-3）；站点上传（M3.5-4）；转码；不发布站点、不 push。

### 23.1 类型与接口（backend）

```ts
const POST_VIDEO_MAX_MS = 60_000          // 界面文案「最长 60 秒」
const POST_VIDEO_TOLERANCE_MS = 1_000     // 手机拍的「60 秒」常是 60.0x 秒；数据层上限 = 两者之和

interface PostVideo {
  ref: string         // 视频文件引用，白名单见下
  posterRef: string   // 封面帧图片引用，走 §20.1 的图片白名单
  width: number       // 视频画面像素宽高（已算旋转），整数 1–8192
  height: number
  durationMs: number  // 整数 1 – (POST_VIDEO_MAX_MS + POST_VIDEO_TOLERANCE_MS)
  focalX: number      // 焦点，0–1 的有限数，0.5 = 居中；展示时 object-position: focalX*100% focalY*100%
  focalY: number
}
interface PostView        { /* 原有字段 */ video: PostVideo | null }   // 必有
interface CreatePostInput { /* 原有字段 */ video?: PostVideo | null }
// StoredPost、SeedPostInput 各增加 video?: PostVideo | null
```

- **图片与视频二选一**（用户 2026-11-16 定）：`images` 非空且 `video` 非空 → `invalid_input`（`图片和视频只能选一种`）。一篇最多 1 段视频。
- **`video.ref` 白名单**：整串匹配 `/^idb:[A-Za-z0-9_-]{1,64}$/` 或 `/^\/demo\/plaza\/[a-z0-9-]+\.(mp4|webm)$/`（后者给 M3.5-2c 的演示视频用），且不超过 200 字。`posterRef` 用图片的白名单。其余一律不收。
- **校验**：`video` 的任一字段类型或范围不对、`ref`/`posterRef` 不在白名单 → `invalid_input`（`内容有误，换一个再试`）；`durationMs` 超过上限 → `invalid_input`（`视频最长 60 秒`）。`focalX/focalY` 缺省时补 0.5（`createPost`、`seed`、恢复都一样）；给了但不是 0–1 的有限数按 `内容有误`。数据层看不到文件字节，大小与格式由界面校验。
- **能不能发**：标题、正文、图片、视频有其一就能发。四者都没有 → `invalid_input`，文案改为 `写点什么，或者加一张图、一段视频`。
- **`aspect` 缺省**：有视频且没给 `aspect` 时取 `closestPostAspect(video.width, video.height)`（竖拍 9:16 落到 `'3:4'`）。展示一律按帖子 `aspect` 做 `object-fit: cover` 加焦点，不校验画面宽高与 `aspect` 是否一致。
- **恢复与种子**：`seed` 按上面的校验处理。`restoreLocalPosts` 遇到 `video` 不合规的记录整条丢弃（视频帖没了视频不成立）；同时带图片和视频的记录整条丢弃；旧记录没有 `video` 字段，恢复后为 `null`。
- **导出**：`src/data` 导出 `PostVideo`、`POST_VIDEO_MAX_MS`、`POST_VIDEO_TOLERANCE_MS`。站点适配器原样转发 `video`。
- **红线**：`PostVideo` 不含坐标（`focalX/focalY` 是画面内的比例，不是位置），加进 `ViewsContainNoCoordinates`；若守卫按字段名拦 `x/y`，由 backend 调整守卫并在交接里说明。
- **演示帖**：本轮不加视频帖，16 条的 `video` 都是 `null`。
- **留给 M3.5-4 的硬约束**（code 审查 A-1、B-3，2026-11-16）：手机拍的 MP4/MOV 容器元数据里通常带拍摄地坐标（`udta` 的 `©xyz` 等）。本轮不转码、原样只存在访客本机，不出设备；**站点上传视频前必须去掉容器元数据（至少位置相关的），并有测试验证上传物里读不出坐标**，做不到就不开放视频上传。站点模式下 `ref` 与 `posterRef` 由服务端生成并与帖子绑定，不信任前端传来的引用。

### 23.2 界面调用约定（frontend）

- **入口**：发帖抽屉里图片与视频各一个入口。选了图片后视频入口不可用，选了视频后图片入口不可用，旁边一句说明「图片和视频只能选一种」；删掉已选的就恢复。
- **选视频校验**（都不过就不进入草稿，轻提示说明原因）：类型只收 `video/mp4`、`video/quicktime`、`video/webm`，否则「只支持 MP4、MOV、WebM 视频」；文件 >50MB →「视频不能超过 50MB」；用 `<video>` 读元数据，读不出或宽高为 0 →「这个视频在本浏览器里放不了，换成 MP4 试试」；时长 > 60 秒加容差 →「视频最长 60 秒」。
- **不转码**：文件原样保存。`width/height` 取 `videoWidth/videoHeight`，`durationMs` 取 `duration` 四舍五入到毫秒。
- **展示框与焦点**：复用 `AspectSwitch`，默认 `closestPostAspect(宽, 高)`；展示框里视频 `object-fit: cover`，拖动画面改焦点（只在有裁掉的那个方向上能动），键盘方向键可调，有「复位」回到居中。不动也能直接发。
- **封面帧**：默认取开头一帧（为避开黑场取 `min(0.1 秒, 时长的一半)` 处）；一条时间滑杆拖动选帧，键盘可操作。发布时把所选帧用 canvas 输出成整帧图片（不按展示框裁，宽 ≤1080，WebP 0.82，不支持时 JPEG），存成 `posterRef`；卡片上封面帧与视频用同一组焦点显示。
- **保存**：视频按 ArrayBuffer 加类型存 IndexedDB（webkit 存 Blob 会失败），键即 `ref` 里的 key；封面帧与图片同样存法。**写不下**（配额等写入失败）→ 发布失败，轻提示「本机空间不够，视频没存下」，草稿原样保留，已写入的部分清掉，不产生没有视频的帖子（用户 2026-11-16 定）。IndexedDB 整个不可用（无痕窗口等）时沿用 §20.2：照常发帖、刷新后不保留、给现有那句说明。删帖时连带删视频与封面帧。
- **卡片**：沿用 DESIGN §8.2。封面是封面帧（按帖子 `aspect` cover 加焦点；≥768 网格统一 3:4），右上角 `MediaBadge` 显示时长（`m:ss`，tnum），「演示」仍在左上角。卡片上不播放。
- **详情**：顶部是原生播放器 `<video controls playsInline preload="metadata" poster>`，容器宽度规则与同比例轮播一致，画面 cover 加焦点；不自动播放（**M3.5-2c 起由 §24.2 取代**：自制播放器、播放后完整显示加填黑、静音自动播放）。视频取不到时显示封面帧加一句「视频读不出来了」，不报错。离开详情释放对象地址。
- **本机说明**：沿用 `LocalOnlyNote` 口径，视频同样只存在这台设备。
- 交付时列出新增 `data-testid` 与会让现有断言失效的行为变化。

### 23.3 实现登记（2026-11-16，交付后负责人确认）

- **数据层**：`normalizeVideo` 在 `src/data/store.ts`，`createPost` 与 `seed` 共用；`restoreLocalPosts` 靠 `seed` 抛错丢弃坏记录。坐标守卫只拦经纬度类字段名，`focalX/focalY` 不受影响。站点适配器原样转发。
- **前端文件**（`src/app/plaza/`）：新增 `video.ts`（选视频校验与取帧，浏览器适配）、`VideoEditor.tsx`（`VideoFrameEditor`、`PosterSlider`）、`PostVideoPlayer.tsx`；`postLayout.ts` 新增 `formatDuration`、`spokenDuration`、`formatFrameTime`、`focalPosition`、`canPanVideo`；`commitLocalPost` 返回 `'saved' | 'unavailable' | 'failed'`；`usePostMediaSrc(ref, 'image' | 'video')`。
- **保存**：视频、封面帧与记录在同一个 IndexedDB 事务里写；失败时事务回滚，再 `deletePost` 删掉刚建的帖并清缓存。测试手段：仅开发环境，地址带 `?simulate=quota` 时事务写完后自行 abort（生产包里没有这段，code 审查已用两种模式的构建产物确认）。
- **封面帧滑杆**：步长固定 100ms；圆钮、时间文字、`aria-valuetext` 取同一个值；`max` 为「时长 − 100」，不足 100 时置灰。
- **`<video>` 的 `src`**：由 effect 挂上、同一个 effect 的清理里移除并 `load()`（释放解码器；写在 JSX 上会在开发态 StrictMode 重挂时丢失，design 复审 R1）。挂载后第一帧还没有 `src`，测试断言要用会重试的写法。
- **时长显示**：卡片与读屏封顶 1:00（容差内的 60.x 秒不显示 1:01）。MediaRecorder 录的 WebM 没写时长，先补出时长再判断。宽或高超过 8192 在选择时就拒绝。
- **界面与契约的出入（已接受）**：抽屉里的拒绝原因与「本机空间不够，视频没存下」是内联文字（`composer-pick-note`、`composer-error`），不弹轻提示（手机上会盖住抽屉按钮，与选图一致）；选了视频后「加视频」格子消失而不是变灰（一篇最多一段），变灰的只有「加图」。
- **新增 `data-testid`**：`composer-add-video`、`composer-video-file`、`composer-video-thumb`、`composer-video-thumb-remove`、`composer-video-processing`、`composer-media-note`、`composer-video-scroll`、`composer-video-frame`（`data-aspect`）、`composer-video-preview`、`composer-video-reset`、`composer-video-poster`、`composer-video-poster-range`、`composer-video-poster-time`、`composer-video-remove`、`composer-video-done`、`post-video-duration`、`post-video`（`data-aspect`）、`post-video-player`、`post-video-missing`。
- **测试**：`tests/unit/posts.video.test.ts`、`post-layout.test.ts`、`posts.contract.test.ts` 的视频一节；`tests/e2e/plaza-video.spec.ts` 14 条 × 2 项目；素材是 4 个 MediaRecorder 录的小 WebM（`tests/fixtures/plaza/make-videos.mjs` 生成）。**MP4/H.264 与 MOV 没有自动化覆盖**（环境没有编码器；design 审查员在 webkit 里用 MP4 手测过发、播、选帧）。webkit 原生播放器会打一条内部 console 日志（`Button failed to load, iconName = *-placard`），`tests/e2e/helpers.ts` 按前缀放行。

## 24. M3.5-2c 接口契约：播放体验与演示视频（2026-11-16，负责人）

> 范围：M3.5-2b design D1、STATUS M3.5-2c 行，只做本机实现。§23.2「详情」一条与本节冲突处以本节为准。数据类型不变（`PostVideo` 不加字段）。
> **不做**：广场卡片上播放（用户 2026-11-16 定：自动播放只在详情页，卡片保持封面帧加时长）；全屏、倍速、画中画、模糊背景；记住「已开声音」；互动与敏感词（M3.5-3）；站点上传（M3.5-4）；转码；M4-1 遗留项；不发布站点、不 push。

### 24.1 演示视频与演示帖（素材 frontend，数据 backend）

用户 2026-11-16 定：演示视频用**代码绘制的动画**录成，不用实拍素材。文件名、尺寸、时长在这里定死，前后端各自照做，不互相等。

| 文件（`public/demo/plaza/`） | 画面 | 像素 | 时长 | 帖子 `aspect` | 切片或话题 |
| --- | --- | --- | --- | --- | --- |
| `walk-dusk.mp4` | 傍晚街道散步，前后景视差 | 720×1280 | 6 秒 | `3:4` | 下楼放风 |
| `coffee-pour.mp4` | 咖啡杯与升起的热气 | 720×960 | 6 秒 | `3:4` | 咖啡 |
| `basketball-shot.mp4` | 投篮弧线入筐 | 1280×720 | 5 秒 | `4:3` | 篮球 |
| `vibecoding-typing.mp4` | 编辑器里代码逐行出现 | 720×720 | 8 秒 | `1:1` | vibe coding |

- **编码**：MP4（H.264，yuv420p，30fps），不带音轨，首尾能接上（循环播放不跳）；单个 ≤1.5MB，四个合计 ≤6MB。每个配一张同名封面帧 `<名字>-poster.webp`（与视频同像素，取画面完整的一帧，不取黑场）。
- **制作**：生成脚本放 `design/plaza-demo/`，可重跑；`design/plaza-demo/SOURCES.md` 逐条登记「代码绘制，无第三方素材」、脚本路径、文件大小。优先用本机已装的 Chrome 出 MP4（Playwright `channel: 'chrome'` 加 WebCodecs 或 MediaRecorder）；做不到再 `brew install ffmpeg`（用户已知情）。画风与现有代码插画（`vibecoding-2.svg` 等）一致，用 DESIGN.md 的色板。
- **演示帖**（backend，`src/demo/`）：新增 4 条视频帖，`video = { ref: '/demo/plaza/<名字>.mp4', posterRef: '/demo/plaza/<名字>-poster.webp', width, height, durationMs（表中秒数 ×1000）, focalX: 0.5, focalY: 0.5 }`（`basketball-shot` 的 `focalX` 为 0.78，让篮筐留在卡片里，design 审查必改 6，2026-11-16），`images` 为空，各带标题与一两句正文，口吻与现有演示帖一致；一律 `is_demo`。演示帖由 16 条变 20 条；视频帖在「最新」「最热」里不要连排在一起。
- **删除闲置素材**（用户定）：`coffee-3.webp`、`badminton-2.webp`、`city-2.webp`、`ai-study-2.svg`、`vibecoding-1.svg` 从 `public/demo/plaza/` 删除（frontend），`src/demo/post-media.ts` 与 `SOURCES.md` 里的对应条目一并去掉（backend、frontend 各管各的文件）。
- **额度**：演示媒体总额 15MB 不变；删后图片约 1.45MB，视频加封面帧 ≤6.5MB。
- **解码环境**（2026-11-16 qa 实测修订）：本机 Playwright 自带的 Chromium 能解这 4 段 H.264，演示视频在 mobile（webkit）与 desktop 两个项目里都断言真实播放；用例保留「解不了时走『视频读不出来了』」的回退分支，换机器或换 Playwright 版本后若 desktop 解不了不算失败。

### 24.2 详情页播放器（frontend）

- **两种画面**：
  - 播放前：封面帧按帖子 `aspect` cover 加焦点（与卡片一致）。
  - 第一次真正出画面（`playing` 且有帧）之后：视频 `object-fit: contain` 完整显示在同一个展示框里，放不满处纯黑（`#000`，深浅色模式都一样）。切换用不超过 200ms 的淡入，不做缩放动画。之后暂停、拖进度都保持完整显示，不回到裁切。展示框尺寸前后不变，页面不跳。
- **自动播放**：展示框有一半以上在视口里时静音播放；不足一半、页面切到后台、离开详情时暂停。循环播放。用户手动暂停后，再滚回来不自动续播。`prefers-reduced-motion: reduce` 时不自动播，显示封面帧加播放键。浏览器拒绝自动播放（`play()` 被拒，如 iOS 低电量模式）时同样退回封面帧加播放键，不提示错误。
- **首帧切换与控件时机**（design 审查必改 1、2，2026-11-16 修订上面「淡入」一句）：出画面时封面帧立即撤掉，视频在黑底上 200ms 淡入，不做封面帧与视频的交叉淡化（会重影）；出画面之前不显示控件条，卡片同款的时长角标保留到出画面为止。控件文字与图标在任何画面上对比度不低于 4.5:1。
- **声音**：每次进详情都从静音开始；声音键点一下出声、再点静音。能判断出视频没有音轨时（`audioTracks`、`mozHasAudio`、`webkitAudioDecodedByteCount` 等，尽力而为），声音键置灰并说明「这段视频没有声音」；判断不了就照常显示。
- **控件**（不用原生 `controls`；`playsInline`）：点画面播放或暂停；播放暂停键；声音键；进度条（可拖、可点，`role=slider`，方向键每次 5 秒，`aria-valuetext` 念「已播 x 秒，共 y 秒」）；已播与总时长（tnum，口径同 `formatDuration`）。暂停时控件常显；播放中约 2.5 秒无操作后收起，只留底部一条细进度，点画面或键盘聚焦时再出现。触控目标不小于 44。键盘：聚焦播放器时空格或 K 播放暂停、M 切静音、左右方向键快退快进 5 秒。
- **缓冲**：`waiting` 超过 300ms 才显示加载指示，避免闪。
- **同时只播一个**：`src/app/plaza/` 里一个模块级协调器，任一播放器开始播放时其余的暂停（被协调器暂停不算「用户手动暂停」）。详情页目前只有一个播放器，为了能测，在 `/design` 展示页放两个播放器。
- **素材地址**：`ref` 是 `idb:` 时沿用对象地址（离开详情释放，`src` 用 effect 挂和清，见 §23.3）；是 `/demo/plaza/...` 时直接当地址用，`preload="metadata"`。
- **失败**：沿用「视频读不出来了」加封面帧。
- **性能**：播放期间不因 `timeupdate` 整页重渲染（进度用 ref 或 rAF 直接改样式）；375 宽手机上滚动与播放不掉帧。
- 交付时列出新增与改名的 `data-testid`、会让 `tests/e2e/plaza-video.spec.ts` 现有断言失效的行为变化（原生 `controls` 没了、`object-fit` 会变）；DESIGN.md 补播放器条目。

---

## 25. M3.5-3a 接口契约：同感、收藏与帖子安全（local）（2026-11-16，负责人）

> 范围：CHANGES 变更 4 的同感、收藏、分享链接、帖子举报与拉黑入口、发帖频控与敏感词；修 M3.5-1 code L-2。只做本机实现，site 模式下这组接口全部走本机实现（M3.5-4 换成站点）。
> 用户 2026-11-16 定：同感与收藏刷新后保留；同感只公开数量、不显示谁点过；收藏只有自己能看到、不显示收藏数（2026-11-25 用户改：收藏数仍不公开，但帖子作者会在互动通知里实名看到收藏人，见 §34）；举报的人立刻看不到那条帖子；拉黑作者沿用现有双向拉黑；「我的」里能看到我的同感与我的收藏。
> **不做**：评论与回复（M3.5-3b）；转成信号（M3.5-3c）；站点表与接口（M3.5-4）；解除拉黑与拉黑名单（数据层没有接口，沿用 §18.10「目前不能撤销」）；拉黑与搭子的本机持久化（M4-1）；M4-1 遗留项；不发布站点、不 push。

### 25.1 类型与接口（backend；同步进 §2 的 `DataStore` 与 §11.1 的 `DataApi`）

```ts
// PostView 增加两个字段（只指查看者本人）
liked: boolean
favorited: boolean

type PostMarkKind = 'liked' | 'favorited'

setPostLike(visitorId: string, postId: string, on: boolean): PostView
setPostFavorite(visitorId: string, postId: string, on: boolean): PostView
listMarkedPosts(visitorId: string, kind: PostMarkKind): PostView[]

// ReportTargetType 增加 'post'
```

| 函数 | 行为与权限 | 幂等性 | 错误 |
| --- | --- | --- | --- |
| `setPostLike` | 帖子须对调用者可见（同 `getPost`），否则 `not_found` `帖子不存在`。可以给自己的帖子点。返回更新后的视图 | 同一 `on` 重复调用结果一致，数量不重复加减 | 访客不存在 → `unauthorized`（文案沿用帖子接口已有的 `身份校验失败，请重新进入`）、见左 |
| `setPostFavorite` | 同上；不影响 `likeCount`，不产生任何别人能看到的变化 | 同上 | 同上 |
| `listMarkedPosts` | 本人点过同感或收藏的帖子，按点的时刻降序；只含当前对本人可见的帖子（被拉黑、被隐藏、已删除、演示帖已清掉的都不出现）；最多 `POSTS_PAGE_SIZE` 条 | — | 访客不存在 → `unauthorized`（同上） |

- **`likeCount`** = 预置值（演示帖的种子值，自己发的为 0）+ 点过同感的不同访客数。「最热」排序用这个实时值。
- **隐私**：任何视图都不返回谁点过同感、谁收藏过、收藏数。`liked`、`favorited` 只反映查看者本人。别人收藏或取消收藏前后，其他访客拿到的 `PostView` 逐字段相同。
- **举报帖子**：`report(visitorId, { targetType: 'post', targetId, reason })`。帖子不存在或对举报人不可见 → `not_found` `举报目标不存在`；自己的帖子 → `forbidden` `不能举报自己的帖子`；重复举报返回原记录。举报成功后：
  - 这条帖子对举报人立刻不可见（`listPosts`、`getPost`、`listMarkedPosts` 都不出现；举报人之前的同感与收藏记录保留但不展示）。
  - 不同举报人达到 `POST_AUTO_HIDE_REPORTS = 3` → 帖子对作者以外的所有人不可见。作者本人仍能看到自己的帖子，视图里没有「已隐藏」的字段（赛后接审核时再定是否告知）。
  - 演示帖同样可以举报。
- **拉黑作者**：沿用 `block`，不加接口。帖子可见性沿用 §20.1（任一方向拉黑即不可见），`listMarkedPosts` 同样过滤。
- **修 L-2**：`prune` 演示访客时保留 `blockerId` 是真实访客（非 `isDemo`）的拉黑记录；同理保留真实访客对演示帖的同感、收藏、举报隐藏记录（演示帖 id 固定，换城市再换回来后仍然生效）。演示访客自己的记录照旧清掉。`likeCount` 的预置值随演示帖重建，真实访客的同感在其上照常叠加。
- **删帖**：`deletePost` 连带删掉这条帖子的全部同感、收藏、举报隐藏记录。
- **敏感词**：`createPost` 的标题与正文在规整后过 `containsSensitive`，命中 → `invalid_input`，`field` 分别为 `title`、`text`，文案 `标题包含敏感词「××」，请修改后重试`、`正文包含敏感词「××」，请修改后重试`。`seed` 与 `restoreLocalPosts` 不过敏感词（同 §4 的 seed 口径）。
- **规整函数合并**（M3.5-2a2 code L-1、L-2）：`src/data` 导出一个 `normalizePostText({ title, text })`，`createPost`、`seed`、`restoreLocalPosts` 共用；规整时去掉看不见的字符与双向控制字符（U+00AD、U+034F、U+061C、U+115F、U+1160、U+180E、U+200B、U+200C、U+200E、U+200F、U+202A–U+202E、U+2060–U+2064、U+2066–U+2069、U+3164、U+FEFF、U+FFA0、U+E0000–U+E001F），再去首尾空白、再数字数。组成表情用的字符（U+200D、U+FE00–U+FE0F、U+E0020–U+E007F）保留在存下来的文字里并计入字数（否则组合表情、旗帜会被拆散），但判空与敏感词检查按去掉它们之后的文字算：只剩这些字符按空处理，用它们拆开的敏感词照样拦（code 审查 L-3，2026-11-16）。前端的字数计数可以直接调它。
- **发帖频控**：每位访客滚动 1 小时内最多 `POST_HOURLY_LIMIT = 10` 帖，超过 → `rate_limited`（沿用现有频控 code，没有就按现有 `DataError.code` 里最接近的一个并在 §25.4 登记），文案 `一小时内最多发 10 篇，晚点再发`。内存实现按该访客现存帖子的 `createdAt` 数（含恢复出来的），所以刷新后仍然生效；`seed` 与 `restoreLocalPosts` 不受限。校验顺序：访客 → 结构校验 → 敏感词 → 频控。
- **红线**：新增接口与字段都不含坐标；`ViewsContainNoCoordinates` 照常覆盖 `PostView`。

### 25.2 本机保留（backend 提供恢复入口，frontend 负责存取）

```ts
interface StoredPostMarks {
  liked: { postId: string; at: string }[]
  favorited: { postId: string; at: string }[]
  hidden: string[]          // 本人举报过的帖子 id
}
restoreLocalPostMarks(visitorId: string, marks: StoredPostMarks): void
exportLocalPostMarks(visitorId: string): StoredPostMarks
```

- `src/data` 不碰存储。前端在每次 `setPostLike`、`setPostFavorite`、举报帖子成功后调 `exportLocalPostMarks` 并经 `src/app/storage.ts` 存到本机（按访客 id 分开）；访客就绪后读出并调 `restoreLocalPostMarks`，顺序在 `restoreLocalPosts` 之后。
- `restoreLocalPostMarks`：幂等；逐条校验（`postId` 非空字符串且不超过 64 位、`at` 是严格 ISO 且不晚于当前 24 小时以上），单条不合规只丢那条；每类最多收 500 条；帖子此刻不存在的记录也收下（演示帖稍后才生成），等帖子出现后生效。访客在本机不存在时什么都不做。
- 拉黑记录本轮不持久化（M4-1 与搭子一起做）：刷新后对演示作者的拉黑会失效，界面的拉黑确认文案不承诺「永久」。

### 25.3 界面调用约定（frontend）

- **详情页操作条**：同感（带数量）、收藏、分享三个按钮；「更多」菜单里是「举报」「拉黑作者」（自己的帖子不显示这两项，仍是现有的「删除」）。手机在底部固定一条，电脑放在正文区域内；样式由前端在 DESIGN.md 定。
- **同感、收藏**：点了立刻变（先改界面再等结果），失败回滚并按 `reason` 轻提示。同感的图形反馈要克制，减弱动效时不做动画。读屏用 `aria-pressed`。
- **广场卡片**：同感数沿用现有位置；卡片上的同感可以点（不进详情），已同感有区分。卡片上不放收藏。
- **分享**：复制 `<站点地址>/plaza/<postId>` 到剪贴板，轻提示「链接已复制」；剪贴板不可用时给出可手动复制的地址。自己发的帖子（只存在本机）复制时提示「这条帖子只存在这台设备上，别人暂时打不开」。有 `navigator.share` 也不调，统一复制。
- **举报帖子**：复用 `SafetySheet`，理由用帖子适用的固定选项（如「不当内容」「骚扰或不友善」「广告或引流」「其他」）。成功轻提示「已收到举报」，退回广场，列表里不再有这条。
- **拉黑作者**：复用现有二次确认，确认文案为「你们互相看不到对方的信号、帖子和接头房间」。成功后退回广场并重取列表。
- **「我的」**：加「我的同感」「我的收藏」两个入口（各自一页或同一页两个分段，前端定；地址要能直接打开），内容用广场同一种卡片，点进详情；空状态各有一句话和去广场的入口。取消同感或收藏后回到列表，那条不再出现。
- **发帖**：敏感词错误按 `field` 落到标题或正文输入框下方（沿用现有的错误位置）；频控错误用轻提示。标题与正文的字数计数改用 `normalizePostText` 的结果。
- **本机保留**：按 §25.2 存取；存不下时不报错，只是刷新后不保留。
- site 模式：以上全部照常可用，数据只在本机，沿用「广场内容暂时只存在这台设备上」的说明。

### 25.4 实现登记（2026-11-17，交付后负责人确认）

- **导出**（`src/data`）：类型 `PostMarkKind`、`StoredPostMarks`、`PostField`（`'title' | 'text'`）、`DataErrorField`（`EmitField | PostField`，`DataError.field` 现在是它）；常量 `POST_AUTO_HIDE_REPORTS = 3`、`POST_HOURLY_LIMIT = 10`；函数 `normalizePostText`（返回 `{ title, text, titleLength, textLength }`）、`restoreLocalPostMarks`、`exportLocalPostMarks`。`DataApi` 方法数 28 → 31。
- **可见性**集中在 `canSeePost`：作者本人总能看到；其他人在任一方向拉黑、本人举报过、或被 3 个不同的人举报后看不到。读取、列表、同感、收藏、举报都走它；不可见与不存在报同一个错。
- **举报帖子的校验顺序**：类型与理由长度 → 帖子不存在 `not_found` → 本人已举报过则返回原记录 → 对本人不可见 `not_found` → 自己的帖子 `forbidden`。恢复出来的「隐藏」只对本人生效，不算举报，不计入 3 人。
- **频控**：`rate_limited`，按该访客现存帖子中 1 小时内的条数算（含恢复出来的）。删帖后再发可以绕过，本机实现接受；站点实现（M3.5-4）改用 `rate_events`（code L-2）。
- **`prune` 的保留口径**：「真实访客」= 本机有、`isDemo` 为假、不在本次被清名单里；其发起的拉黑、同感、收藏、举报隐藏、帖子举报都保留。**行为变化**：拉黑演示信号的发起人后换原点，拉黑同样保留（code L-6）；指向不再出现的演示访客的拉黑记录可能悬空，无害，M4-1 处理。
- **访客不存在的文案**：沿用帖子接口已有的 `身份校验失败，请重新进入`（`unauthorized`）。站点适配器对本机没有的访客会先补建（§20.6），所以站点模式下新接口不会对陌生 id 报 `unauthorized`。
- **站点适配器**：三个新接口与帖子举报全部走本机，帖子 id 不发到站点。
- **本机保留**（frontend，`src/app/plaza/localPosts.ts`、`src/app/storage.ts`）：键 `gs.postMarks.<visitorId>`。恢复顺序 `ensureLocalAuthor` → `restoreLocalPosts` → `restoreLocalPostMarks`；恢复生效之前不写本机（code P-1：否则空导出会盖掉存着的记录）；同感、收藏、举报帖子、删帖成功后各存一次。
- **界面与契约的出入（已接受，design 复审同意）**：手机详情页收起底部标签栏与「发起」浮钮，操作条贴底；≥768 操作条同样贴底、限在中栏；手机详情页的轻提示在顶部；自己的帖子操作条没有「更多」，「删除」在元信息之后、操作条之前；在「我的同感 / 收藏」页的卡片上取消后先留在原处，下次打开才消失；举报或拉黑成功后退回上一页（直接打开链接的才回 `/plaza`）；「我的」里是 `/me/liked`、`/me/favorites` 两页。
- **登记不改**：改本机存储可以给自己看不到的帖子加 1 个同感（只影响自己的设备，code L-7）；多个标签页同时开着时后写的覆盖先写的（L-9）；存着的标记全部不合规时这台设备的「刷新后保留」会一直失效（L-8，M4-1：让 `restoreLocalPostMarks` 返回是否已导入）；清单外还有 U+2800 等看不见的字符（L-3a，M3.5-4）；每次判断可见性遍历全部举报（L-4，M3.5-4 前改）；自己发的帖子只在本机，分享链接别人打不开，演示帖的链接在别的城市的访客那里也打不开（帖子上站点后解决）；直接打开 `/plaza/<id>` 依赖站点部署在根路径。

## 26. M3.5-3b 接口契约：评论与回复（local）（2026-11-17，负责人）

> 范围：CHANGES 变更 4 的评论（一级评论 + 回复）、评论数、删自己的评论、评论举报、敏感词与频控、分页加载。只做本机实现，site 模式下这组接口全部走本机实现（M3.5-4 换成站点）。
> 用户 2026-11-17 定：只有两层，回复的回复平铺在同一条一级评论下并显示「回复 某代号」；单条最多 200 字，每人每分钟 5 条、每小时 30 条；评论举报同帖子（举报人立刻看不到，满 3 个不同举报人对作者以外所有人隐藏）；删一级评论时它下面的回复一起消失；帖子作者不能删别人的评论，只能举报或拉黑；演示帖预置带「演示」标记的评论，其中一条帖子 100 条以上；自己发的评论刷新后保留。
> **不做**：转成信号（M3.5-3c）；站点表与接口（M3.5-4）；评论通知、评论同感、评论里发图或 @ 人、评论排序选项、定位到某条评论的链接；解除拉黑；演示访客自动回复你的评论；M4-1 遗留项；不发布站点、不 push。

### 26.1 类型与接口（backend；同步进 §2 的 `DataStore` 与 §11.1 的 `DataApi`）

```ts
// PostView 增加一个字段
commentCount: number            // 对查看者可见的评论总数（一级 + 回复）

interface CommentView {
  id: string
  postId: string
  parentId: string | null       // null = 一级评论；否则是所属一级评论的 id
  replyTo: VisitorPublic | null // 只有「回复某条回复」时有值：被回复的那条回复的作者
  author: VisitorPublic
  text: string
  isDemo: boolean
  isMine: boolean
  createdAt: string
}
interface CommentThread {
  comment: CommentView          // 一级评论
  replies: CommentView[]        // 最早的 COMMENT_REPLIES_PREVIEW 条，时间升序
  replyCount: number            // 这条一级评论下对查看者可见的回复总数
}
interface CommentPage  { threads: CommentThread[]; nextCursor: string | null; total: number }  // total 同 commentCount
interface ReplyPage    { replies: CommentView[]; nextCursor: string | null }
interface PageOptions  { cursor?: string; limit?: number }

createComment(visitorId: string, input: { postId: string; text: string; replyToId?: string }): CommentView
deleteComment(visitorId: string, commentId: string): void
listComments(visitorId: string, postId: string, options?: PageOptions): CommentPage
listReplies(visitorId: string, commentId: string, options?: PageOptions): ReplyPage

// ReportTargetType 增加 'comment'
```

常量：`COMMENT_TEXT_MAX = 200`、`COMMENTS_PAGE_SIZE = 20`、`COMMENT_REPLIES_PREVIEW = 3`、`REPLIES_PAGE_SIZE = 20`、`COMMENT_MINUTE_LIMIT = 5`、`COMMENT_HOURLY_LIMIT = 30`、`COMMENT_AUTO_HIDE_REPORTS = 3`。

| 函数 | 行为与权限 | 幂等性 | 错误 |
| --- | --- | --- | --- |
| `createComment` | 帖子须对调用者可见（`canSeePost`），否则 `not_found` `帖子不存在`。可以评论自己的帖子、回复自己的评论。`replyToId` 可以是一级评论或回复：目标是一级评论 → `parentId` 为它、`replyTo` 为 null；目标是回复 → `parentId` 为目标所属的一级评论、`replyTo` 为目标作者。目标须属于这条帖子且对调用者可见，否则 `not_found` `评论不存在` | 不幂等（每次调用一条新评论） | 访客不存在 → `unauthorized`（沿用 `身份校验失败，请重新进入`）；空 → `invalid_input` `评论不能为空`；超长 → `invalid_input` `最多 200 字`；敏感词 → `invalid_input` `评论包含敏感词「××」，请修改后重试`；频控 → `rate_limited` `评论得太勤了，过一会儿再说`。`field` 一律为 `comment` |
| `deleteComment` | 只能删自己的评论，别人的 → `forbidden` `只能删除自己的评论`（帖子作者也不能删别人的）。删一级评论连带删掉它下面的全部回复（含别人的）及这些评论的举报记录 | 已不存在 → `not_found` `评论不存在` | 见左 |
| `listComments` | 帖子须可见。一级评论按 `createdAt` 降序（新的在前，同刻按 id）；每条带最早的 3 条回复与回复总数。`limit` 默认 20，夹在 1–50 | — | 帖子不可见 → `not_found`；游标不合法 → `invalid_input` `分页参数不正确` |
| `listReplies` | 一级评论须可见。回复按 `createdAt` 升序；不带游标从第 1 条开始（含预览的那 3 条，前端自行从第 4 条接或整体替换）。`limit` 默认 20，夹在 1–50 | — | 同上（`评论不存在`） |

- **游标**：不透明字符串，编码上一页最后一条的 `(createdAt, id)`；翻页期间有人新发评论或删除评论，后面的页不重复、不漏掉仍存在的条目。
- **可见性**（集中成一个 `canSeeComment`，列表、计数、回复、举报都走它；不可见与不存在报同一个错）：
  - 帖子对查看者不可见 → 评论全部不可见。
  - 评论作者本人总能看到自己的评论（前提是帖子与所属一级评论对他可见）。
  - 其他人：与评论作者任一方向拉黑、本人举报过这条、或被 3 个不同的人举报后看不到。
  - 回复所属的一级评论对查看者不可见 → 这条回复也不可见。
  - `commentCount`、`replyCount`、`total` 都按对查看者可见的条数算，三者与列表实际能翻到的条数一致。任何视图不返回举报数、是否被隐藏、谁举报过。
- **举报评论**：`report(visitorId, { targetType: 'comment', targetId, reason })`。校验顺序同帖子（§25.4）：类型与理由长度 → 不存在 `not_found` `举报目标不存在` → 本人已举报过返回原记录 → 对本人不可见 `not_found` → 自己的评论 `forbidden` `不能举报自己的评论`。演示评论同样可以举报。
- **拉黑评论作者**：沿用 `block`，不加接口。
- **规整**：导出 `normalizeCommentText(text): { text, length }`。去掉 §25.1 列的看不见字符与双向控制字符（表情用的字符同样保留、同样在判空与敏感词时剔除）；连续空白与换行并成一个空格；去首尾空白；再数字数。校验顺序：访客 → 帖子可见 → 回复目标 → 规整后的结构校验 → 敏感词 → 频控。
- **频控**：按该访客现存评论的 `createdAt` 数（含恢复出来的），滚动 1 分钟 ≥5 或 1 小时 ≥30 即拒；删掉再发可以绕过，本机实现接受（站点实现用 `rate_events`）。`seed` 与 `restoreLocalComments` 不受限。
- **删帖**：`deletePost` 连带删掉这条帖子的全部评论与评论举报记录。
- **`prune`**：演示访客被清时，其评论一起清；真实访客写在演示帖下的评论、对演示评论的举报隐藏保留（演示帖与演示评论 id 固定，换城市再换回后仍然生效；父评论此刻不在的回复先挂起，父评论回来后恢复显示）。
- **演示评论**（`src/demo/posts.ts`，平台无关）：每条演示帖预置 0–8 条评论（含回复，至少两条帖子带「回复的回复」），作者用演示访客，`isDemo: true`，id 固定（由帖子 id 与序号决定）；指定一条演示帖预置 ≥120 条一级评论（文案从短语池按固定随机数组合，不出现连续重复），其中一条一级评论带 ≥25 条回复；另指定一条演示帖 0 评论（空状态）。评论时间落在帖子发出之后、当前之前。演示评论文案过一遍敏感词自检（单测）。
- **红线**：新增接口与字段都不含坐标；`ViewsContainNoCoordinates` 覆盖 `CommentView`。

### 26.2 本机保留（backend 提供恢复入口，frontend 负责存取）

```ts
interface StoredComment { id: string; postId: string; parentId: string | null; replyToId: string | null; text: string; createdAt: string }
interface StoredComments { mine: StoredComment[]; hidden: string[] }   // hidden = 本人举报过的评论 id
restoreLocalComments(visitorId: string, stored: StoredComments): void
exportLocalComments(visitorId: string): StoredComments
```

- 键 `gs.comments.<visitorId>`（§9.5）。前端在 `createComment`、`deleteComment`、举报评论、删帖成功后调 `exportLocalComments` 存一次；访客就绪后恢复，顺序在 `restoreLocalPostMarks` 之后；恢复生效之前不写本机（同 §25.4 的 P-1）。
- `restoreLocalComments`：幂等（同 id 不重复）；逐条校验（id、`postId`、`parentId`、`replyToId` 为不超过 64 位的非空字符串或 null，`text` 规整后 1–200 字，`createdAt` 严格 ISO 且不晚于当前 24 小时以上），单条不合规只丢那条；`mine` 最多 500 条、`hidden` 最多 500 条；不过敏感词与频控。帖子或父评论此刻不存在的也收下，等它们出现后生效；`replyToId` 指向的评论不存在时 `replyTo` 为 null、评论照常显示。访客在本机不存在时什么都不做。
- `exportLocalComments` 的 `mine` 只含本人现存的评论（被连带删除的不再导出）。

### 26.3 界面调用约定（frontend）

- **评论区位置**：手机在正文与元信息之后；电脑（≥1024）在右侧栏或正文下方，由前端在 DESIGN.md 定，1280 下不能要评委滚过整篇正文才知道有评论。区头显示「评论 N」。
- **入口**：详情页操作条加评论按钮（带数量），点了滚到评论区并聚焦输入框。广场卡片不加评论数（保持现有扫读线）。
- **输入**：单行起、随内容长高到上限后内部滚动；计数用 `normalizeCommentText`，接近上限才显示「n / 200」；发送中禁用，成功后清空并把新评论插到正确位置（一级在最前，回复在该组末尾）并滚到可见；失败保留草稿。敏感词、空、超长的错误显示在输入框旁（`field === 'comment'`），频控用轻提示。手机键盘弹起时输入框不被遮（沿用接头房间的做法）。
- **回复**：点某条评论的「回复」，输入框上方出现「回复 某代号」可取消；回复「回复」时该条显示「回复 某代号：」前缀（`replyTo`）。
- **回复展开**：每组先显示 `replies`，`replyCount` 更多时显示「展开其余 N 条回复」，点了用 `listReplies` 分页取。
- **分页**：一级评论用「加载更多」按钮（不做无限滚动），加载中与失败可重试；新加载的条目不抢焦点、不跳动。
- **每条评论的操作**：自己的 →「删除」（就地二次确认；一级评论有回复时确认文案说明回复会一起删）；别人的 →「回复」与更多菜单里的「举报」「拉黑」。举报复用 `SafetySheet`（评论适用的理由），成功轻提示「已收到举报」，那条就地消失、数量同步；拉黑复用现有确认，成功后重取评论（对方是帖子作者时按现有逻辑退回）。
- **数量同步**：发、删、举报后区头、操作条上的数量立刻对上（以接口返回或重取为准）。
- **极端内容**：200 字无空格长串、连续表情、长代号都不撑破（`overflow-wrap: anywhere`）；120 条评论的演示帖在 375 与 1280 下滚动顺畅；0 评论有一句空状态。
- **演示标记**：演示评论带「演示」小标（沿用现有徽章，不要每条都很抢眼，样式由前端定并经 design 审查）。
- **读屏**：评论区是有名字的区域；列表用列表语义；新发的评论与错误有播报；「加载更多」后焦点留在按钮或移到新内容第一条，二选一写进 DESIGN.md。
- **本机保留**：按 §26.2 存取；存不下时不报错。site 模式照常可用，数据只在本机。

### 26.4 实现登记（2026-11-20，交付后负责人确认）

- **与契约的出入（code 审查同意）**：被回复的那条不存在或对查看者不可见时 `replyTo` 为 null（不可见也给 null，避免泄露）；`DataError.field: 'comment'` 只出现在 `invalid_input` 与 `rate_limited`；删别人的评论先判可见性，不可见报 `not_found`、可见报 `forbidden`（不留存在性探针），删自己的不判可见性；`cursor`、`replyToId` 接受 null；导出常量 `COMMENTS_LIMIT_MAX = 50`。
- **可见性**集中在 `canSeeComment`；`commentView`、`replyToOf` 的调用方必须先过它（源码注释已写明）。父评论不可见时它下面的回复也不可见，作者本人也一样。
- **演示评论时间基准**：不传 `now` 时取数据层时钟向下对齐到整小时，同一小时内刷新、换城市再换回，演示评论时间不变（code S-1）。**残留**：跨整点后刷新，演示时间整体后移 1 小时，本人回复可能排到被回复那条之前（code F-4，接受）。
- **本机保留**（frontend，`localPosts.ts`、`storage.ts`）：键 `gs.comments.<visitorId>`；恢复顺序 帖子 → 标记 → 评论；恢复生效前不写本机；发、删、举报评论与删帖成功后各存一次。
- **界面与契约的出入（design 复审同意）**：≥1024 整个右栏换成评论区（区头与中栏页头、输入区与操作条对齐，列表单独滚动），详情页不显示「位置与玩法」；<1024 评论区在正文之后，写评论时底部输入区替换操作条，区头下的入口换成一行不可点的说明（「正在写评论 / 正在回复 某代号，在下方输入」），失焦约 150ms 换回；回车直接发送；满 180 字才显示计数；加载更多、展开回复后焦点移到新内容第一条；自己的评论标「我」、帖子作者标「作者」（前端比较 id，不改契约）；回复对象消失而草稿非空时提示一次「你回复的那条已经不在了」，再发送即为一级评论；右栏有只对键盘可见的「写评论」跳转。
- **登记不改**：本人挂在已被举报或拉黑的一级评论下的回复，本人看不到、别人看得到、界面上删不掉（code S-2，M3.5-4 定：「我的」里列出本人评论，或举报时提示）；清单外的看不见字符、空格、组合附加符、繁体仍能拆开敏感词（code L-1，并入 §25.4 L-3a，M3.5-4）；恢复的评论时间可以在未来 24 小时内并计入频控（L-2，自伤）；`commentCount` 每帖遍历全部评论（L-3，M3.5-4 前建索引）；挂起或看不见的本人评论会一直导出并占额度（L-4）；恢复前没有先截数组长度（L-5）；删一级评论的确认文案里的回复数只数本人看得见的（F-3）；`useMinuteNow` 首帧可能用旧时间、页面隐藏时定时器仍跑（F-1）；输入框没有硬上限（F-2）；「发送返回 not_found 且正在回复」只有间接覆盖，竞态留给 M3.5-4 站点用例。F-1、F-2、F-3、L-2、L-4、L-5 进 M4-1。

## 27. M3.5-3c 接口契约：转成信号（local）（2026-11-20，负责人）

> 范围：CHANGES 变更 7。详情页「转成信号」预填发起抽屉、发帖时「同时发起信号」、信号带原帖引用、帖子「已促成 N 个信号」。
> 用户 2026-11-20 定：site 模式能转、能发，但信号不带引用、计数不加（引用与计数随帖子上站点放 M3.5-4c，本轮不改 sites/）；计数累计（含已结束、已到期的信号），刷新后不丢；同时发起时信号发不出去，帖子照发，轻提示带「去发起」补发；附近列表放 2–3 条引用演示帖的演示信号。
> **不做**：站点表、路由与站点里的引用和计数（M3.5-4c）；用大模型推荐切片或改写邀约（赛后）；信号本身刷新后保留（M4-1）；高德搜到的帖子地点（M3.5-4b）；M4-1 遗留项；不发布站点、不 push。

### 27.1 类型与接口（backend；同步进 §2 的 `DataStore` 与 §11.1 的 `DataApi`）

```ts
// EmitSignalInput 增加
sourcePostId?: string | null     // 引用的帖子；缺省或 null = 不引用

// SignalView（及 NearbySignal）增加
sourcePostId: string | null      // 只在原帖此刻对查看者可见时给出，否则 null（见下）

// PostView 增加
signalCount: number              // 「已促成 N 个信号」

// 纯函数，src/data 导出（平台无关；界面与演示数据共用）
interface SignalDraftFromPost {
  slice: SliceKey | null         // 帖子的切片；null = 抽屉停在第 ① 步
  note: string                   // 见下；'' = 由界面用该切片的第一条快捷短语
  placeId: string | null         // 帖子附的内置地点 id；null = 用转换者当前位置
  need: 1
  ttlMinutes: 30
}
signalDraftFromPost(post: Pick<PostView, 'title' | 'text' | 'slice' | 'placeId'>): SignalDraftFromPost
```

- **`signalDraftFromPost` 的「一句话」**：帖子有标题就用标题，否则用正文第一个非空行；先按 `normalizePostText` 的口径去看不见的字符，换行与连续空白并成一个空格，去首尾空白，再按发信号 `note` 的计数口径截到 40 字，不把组合表情、代理对切开（宁可少一个字）。截完为空返回 `''`。不过敏感词（发出时 `emitSignal` 自己会查）。
- **`emitSignal` 带 `sourcePostId`**：
  - 引用的帖子此刻存在且对发起人可见（`canSeePost`）→ 信号记下这个 id，并登记一条「转换记录」`{ postId, signalId, visitorId, at }`。
  - 不存在、不可见、或是空串 → **照常发出信号，只是不带引用**（返回的 `sourcePostId` 为 `null`），不报错。长度超 64 或不是字符串 → `invalid_input` `内容有误，换一个再试`（不带 `field`，界面归到第 ③ 步底部）。
  - 其余校验与限制完全不变：每切片 1 条、合计 `MAX_ACTIVE_SIGNALS`、敏感词、坐标吸附、频控。引用不放宽任何一条。
- **`SignalView.sourcePostId`** 在每次读取时按查看者计算：信号带引用且原帖此刻存在、对查看者可见 → 给出 id；原帖已删除、被举报隐藏、与作者任一方向拉黑、演示帖已清掉（换城市或隐藏演示数据）→ `null`。`getNearbySignals`、`getSignal`、`listMySignals` 都按这个口径算。
- **`PostView.signalCount`** = 预置值（演示帖的种子值，自己发的为 0）+ 引用过这篇帖子的**真实访客**信号数（按信号 id 去重，含已结束、已到期的）。演示信号的引用不计入（演示帖的预置值已经代表了它）。计数是总数，不暴露是谁转的；被拉黑的人转出的信号照常计入。
- **删帖**：`deletePost` 连带删掉这篇帖子的转换记录；已发出的信号不受影响，其 `sourcePostId` 随即读成 `null`。
- **`prune`**：真实访客的转换记录保留（同 §25.1 的保留口径）；演示访客的清掉。
- **红线**：新增字段都不含坐标；`ViewsContainNoCoordinates` 照常覆盖 `SignalView`、`PostView`。帖子 id 不进站点请求（见 §27.4）。

### 27.2 本机保留（backend 提供恢复入口，frontend 负责存取）

```ts
interface StoredPostConversion { postId: string; signalId: string; at: string }
restoreLocalPostConversions(visitorId: string, records: StoredPostConversion[]): void
exportLocalPostConversions(visitorId: string): StoredPostConversion[]
```

- 只导出、只恢复本人（`visitorId`）的转换记录。信号本身刷新后不保留（M4-1），但计数靠这份记录保留下来。
- `restoreLocalPostConversions`：幂等（同 `signalId` 只收一次）；逐条校验（`postId`、`signalId` 非空且不超过 64 位，`at` 是严格 ISO 且不晚于当前 24 小时以上），单条不合规只丢那条；先截到最多 500 条再校验；帖子此刻不存在的也收下（演示帖稍后才生成）。访客在本机不存在时什么都不做。
- 前端：键 `gs.postConversions.<visitorId>`；恢复顺序在 `restoreLocalPostMarks` 之后、评论之前或之后都可以；恢复生效前不写本机；每次带引用的 `emitSignal` 成功、删帖成功后各存一次。

### 27.3 演示数据（backend，`src/demo`）

- **演示帖**：`ensureDemoPosts` 给每条帖子一个 `signalCount` 种子值：有切片的帖子 0–12，至少 3 条 ≥ 1，至少 1 条为 0（用来看「没有计数时不显示」）；不关联切片的帖子为 0。
- **引用演示帖的演示信号**：`generateDemoSignals` 生成的演示信号里，有 2–3 条带 `sourcePostId`，指向原点所在城市（`nearestCity`，取不到按缺省城市）的演示帖 `demo-p-<cityId>-<i>`，切片与那篇帖子一致，一句话用该切片的演示短语（设计审查 D，同切片按名次取、不重复）。其中至少 1 条在缺省切片里，且排在该切片附近列表的前 3 条内。这些信号照旧 `isDemo: true` 并显示「演示」。
- 演示帖还没生成（例如没进过广场）时这些引用读成 `null`。前端在附近页同步演示数据时，**如果广场的城市还没被用户改过**，顺带按原点城市调一次 `ensureDemoPosts`（与广场缺省城市一致，不会和广场打架）；用户改过广场城市就不动，引用可能读成 `null`，可接受。

### 27.4 site 模式（本轮）

- 站点适配器的 `emitSignal` 发往站点时**去掉 `sourcePostId`**，帖子 id 不进任何站点请求；站点返回的信号 `sourcePostId` 一律为 `null`；不登记转换记录，计数不加。
- 本机演示信号（含引用演示帖的那几条）在 site 模式下照常合并显示，引用口径同 §27.1。
- `signalDraftFromPost` 与预填在 site 模式下照常可用。界面不需要额外说明（帖子本来就有「暂时只存在这台设备上」的说明）。
- 契约套件里「带引用的信号读回 `sourcePostId`」「计数加 1」两条，对站点实现断言为 `null` 与不变（M3.5-4c 再改为与本机一致）。

### 27.5 界面调用约定（frontend）

- **详情页「转成信号」**：详情页的主按钮，任何人的帖子（含自己的、演示帖）都有。点了打开现有发起抽屉，按 `signalDraftFromPost` 预填：
  - 有切片 → 直接到第 ③ 步（确认），切片、一句话、地点、缺 1 人、30 分钟都已填好，可回上一步改。没有切片 → 停在第 ① 步，选了切片后跳到第 ③ 步（仍然预填）。从点按钮到发出：有切片 2 步，没切片 3 步。
  - 地点：`placeId` 对应的内置地点；`null` 时用转换者当前的发出位置（与平时打开抽屉的缺省一致）。
  - 该切片已有进行中信号或已满 3 条：沿用抽屉现有的拦截与说明，不另做。
  - 抽屉里能看出这是「来自一篇帖子」（一行小字或标签，前端定），发出时带 `sourcePostId`。
  - 发出成功沿用现有行为（关抽屉、去附近页该切片、置顶卡片出现），置顶卡片上就能看到「来自一篇帖子」。
- **发帖「同时发起信号」开关**：默认关；没选切片时置灰并说明「选个切片才能同时发信号」；该切片已有进行中信号或已满 3 条时置灰并说明原因（按「我的信号」现有数据判断）。打开后显示一行将要发出的摘要（切片 · 一句话 · 地点 · 缺 1 人 · 30 分钟）。发帖成功后用同一套规则（发起人就是作者，地点是帖子附的内置地点，没附就用作者当前的发出位置）调 `emitSignal`，带新帖 id。
  - 两个都成功：轻提示「帖子和信号都发出了」，附「去看看」到附近页该切片；不自动跳转。
  - 信号失败：帖子照发，轻提示「帖子已发出，信号没发出：<原因>」，附「去发起」，打开按该帖预填的抽屉。
- **信号卡片「来自一篇帖子」**：附近列表卡片、「我的信号」置顶卡片在 `sourcePostId` 非空时显示一行「来自一篇帖子」，点了进 `/plaza/<sourcePostId>`；不影响卡片原有的点击区域与「举手」等按钮（嵌套可点区域要可用键盘单独聚焦）。`null` 时什么都不显示。
- **「已促成 N 个信号」**：详情页在 `signalCount ≥ 1` 时显示，0 不显示；放在「转成信号」按钮附近或元信息里，前端定。转出一条后回到这篇帖子，数字已加 1。
- **本机保留**：按 §27.2 存取。
- DESIGN.md 补条目：「转成信号」主按钮、来自帖子的标记、同时发起开关与摘要、已促成计数。

### 27.6 实现登记（2026-11-20，交付后负责人确认）

- **导出**（`src/data`）：类型 `StoredPostConversion`、`SignalDraftFromPost`、`MemoryStorePostConversions`（内存实现专属：`exportPostConversions`、`importPostConversions`）；常量 `SIGNAL_NOTE_MAX = 40`（emitSignal、seed、`signalDraftFromPost` 共用的 note 上限）、`SOURCE_POST_ID_MAX = 64`；函数 `signalDraftFromPost`、`normalizeSourcePostId`（引用的结构校验，内存实现与站点适配器共用）、`restoreLocalPostConversions`、`exportLocalPostConversions`。`EmitSignalInput.sourcePostId?`、`SeedSignalInput.sourcePostId?`、`SeedPostInput.signalCount?`、`SignalView.sourcePostId`（`NearbySignal` 随之继承）、`PostView.signalCount`。`DataStore` 没有新增方法，`DataApi` 方法数不变（仍 35）。`src/demo` 导出 `demoPostSourceFor(cityId, slice)` 与类型 `DemoPostSource`。`ViewsContainNoCoordinates` 加入 `StoredPostConversion`。
- **`emitSignal` 校验顺序**：访客与年龄 → 地标、一句话、切片、坐标、人数、有效期（带 field）→ 引用结构（非字符串或超 64 → `invalid_input` `内容有误，换一个再试`，不带 field）→ 每切片 1 条 / 合计上限（conflict）。引用解析：`null`、缺省、空串、帖子不存在、对发起人不可见（`canSeePost`）一律照发、`sourcePostId: null`、不登记。成功且带引用时登记 `{ postId, signalId, visitorId, at = 信号 createdAt }`。
- **`SignalView.sourcePostId`**：在 `toView` 里按查看者走 `canSeePost`；`getNearbySignals`、`getSignal` 用传入的查看者，`listMySignals`、`emitSignal`、`seed` 的返回按发起人本人算。原帖已删、举报隐藏（本人举报或 3 人）、任一方向拉黑、演示帖已清 → `null`；演示帖同 id 重建后引用恢复。
- **`signalCount`** = `Post.signalCount`（预置）+ 该帖转换记录里发起人不是演示访客的条数。记录按 `signalId` 唯一（Map），另有按帖子的索引，读一篇帖子不扫全部记录。信号收起、到期、被拉黑都不影响计数。
- **演示信号不计入（code S-1 修正）**：`emitSignal` 只在信号非演示（`isDemo` 为假）时登记转换记录，与 seed 一致；`signalCountOf` 只计发起人在本机存在且 `isDemo === false` 的记录（查不到的访客不计），与 seed、`keeps` 同口径。
- **`seed` 的信号**：`sourcePostId` 只做结构校验、原样记下（不查帖子）；信号非演示且发起人是非演示访客时同时登记转换记录（方便测试造「已结束 / 到期」的转换），演示信号不登记。
- **删帖**：`dropPostMarks` 连带删该帖全部转换记录；信号上的 `sourcePostId` 原样保留，读成 `null`。
- **`prune`**：被移除访客的记录清掉；涉及被清帖子或被清信号的记录，发起人不是真实访客（同 §25.4 的 `keeps`）的清掉，真实访客的保留。
- **恢复与导出**：`restoreLocalPostConversions` 入参不是数组直接忽略；先 `slice(0, 500)` 再逐条校验（`postId`、`signalId` 为 1–64 位字符串，`at` 同 §25.2 的严格 ISO 与 24 小时上限），同批内同 `signalId` 只收第一条，库里已有的 `signalId` 保持原样。`signalId` 不拦 `demo-` 前缀（只影响本机计数，同 §25.4 L-7 的口径）。导出按 `at` 降序、同刻按 `signalId`。
- **`signalDraftFromPost`**：标题规整后非空就用标题，否则把正文去看不见的字符后按换行（`\r\n`、`\r`、`\n`、U+2028、U+2029、U+0085）切开，取第一个去掉表情用字符后非空的行；空白并一、去首尾空白；超过 40 码点时按字素簇截（有 `Intl.Segmenter` 用它，没有时用正则近似：区域指示符成对、基字符带组合附标 / 变体选择符 / 肤色修饰 / 标签字符、经零宽连接符相连的算一个），截完再去尾部空白。`slice` 不在 `SLICES` 里按 `null`；`placeId` 空串按 `null`（不查内置地点表，界面按 id 找不到时用当前位置）。入参不是对象时返回全空预填。
- **设计审查 A-4、D 修正（2026-11-21）**：`signalDraftFromPost` 截短时去掉结尾的空白、`，、；：,;:`、开引号与开括号（`（(【[「『“‘《〈{〔`）、连接号（`—–-`），收尾标点与表情不动，没截短的原样保留；引用演示帖的演示信号一句话改用该切片的演示短语（与同切片其他演示信号按名次取、互不重复），不再用帖子标题；引用条数、档位与「缺省切片前 3」不变。
- **演示**：
  - 演示帖种子（下标 → 值）：0→6、1→2、2→9、3→1、4→12、5→3、6→0、7→4、8→0、12→1、13→0、14→5、16→7、17→2、18→3；不关联切片的 9、10、11、15、19 为 0。
  - `generateDemoSignals`：原点（吸附 100m 后）`nearestCity` 取城市，取不到按 `sh`；「下楼放风」「咖啡」「饭搭子」三个切片第 0 名那条各引用一篇本城演示帖（下标 16「傍晚绕了一圈」、0「下班后的咖啡店」、2「深夜面馆续命」，种子都 ≥ 1），一句话用该切片的演示短语（设计审查 D）。「下楼放风」那条放在新增的 `lead` 档（目标 150–270m、验收 110–290m，落在 ~200m 档位），附近列表里至多排在同切片另一条近距离信号之后：300 个原点 × 4 个半径实测最差第 2 位。`count` 小于 3 时只有前 `count` 个切片带引用。`basketball` 也登记了来源帖（下标 4），当前不用。
  - 改了「下楼放风」第 0 名的落点档位，随机流随之变化，演示信号的具体位置与文案与之前不同（仍确定性、仍满足 §9.3 分布）。
- **站点适配器**：`emitSignal` 先做与本机相同的引用结构校验（坏的照样 `invalid_input`），然后请求体里不带 `sourcePostId`；`fromSite` 把站点信号的 `sourcePostId` 一律置 `null`（站点返回什么都不认）。本机演示信号照常合并，引用按本机口径。
- **与契约的出入**：
  - 站点适配器里引用的结构校验在坐标校验之后、站点其余字段校验之前；内存实现在全部字段校验之后。同时带坏引用和坏 note 时，两边报的错不同（本机报 note，站点报引用）。只有坏输入叠加时才会出现，未对齐。
  - 测试用最小站点适配器（`tests/support/site-impl`）不经 `createSiteApi`，返回的信号没有 `sourcePostId` 字段（是 `undefined`，不是 `null`）。§27.4 的「站点实现读回 null」用例需要 qa 在该适配器里补 `sourcePostId: null`，或者断言改成「为空」；它的 `emitSignal` 把整个入参（含 `sourcePostId`）转给路由，路由不认这个字段、照常发出，但要断言「帖子 id 不进站点请求」得用真实 `createSiteApi` 那一份。

## 28. M3.5-4a 接口契约：站点存储探针与视频去位置（2026-11-21，负责人）

> 范围：STATUS M3.5-4a。用户 2026-11-21 定：视频去位置本轮做出核心并有测试；清单里可以临时开公开访问验证匿名读取、验完改回私有；平台没有对象存储时，后备方案是「只上图片、分块存数据库」，视频继续只存本机。
> **不做**：帖子表与正式上传路由、site 模式接入（M3.5-4b/4c）；数据库存图的探针（平台没有对象存储时第二轮再做，需要新表）；不发布站点、不 push。

### 28.1 探针接口（sites/，只在 `dev: true` 时存在）

- **开关**：`dev: false` 时下列路由一律按未知路由处理（与现有未知路由同样的响应，不透露存在与否）。`dev: true` 时不需要访客身份；POST 仍走现有 Origin 校验。探针代码放单独文件 `sites/functions/probe.mjs`，由 `routes.mjs` 在 `dev` 时分派，业务路由不依赖它。
- **平台模块**：`index.ts` 增加 `import * as qoder from './_qoder/backend.mjs'`，把命名空间作为 `platform` 传给 `application`（本地测试传假对象）。现有导入不变。
- **路由**（前缀 `/functions/v1/app/api`）：

| 路由 | 作用 | 响应要点 |
| --- | --- | --- |
| `GET /_probe` | 自带脚本与样式的 HTML 探针页（不引外部资源），每一项一个按钮，结果以 JSON 显示在页面上，带「复制全部结果」 | `text/html; charset=utf-8` |
| `GET /_probe/platform` | 列平台能力 | `exports`：平台模块每个导出的名字与 `typeof`；`db`：数据库客户端自身与原型上的键名，是否有 `storage`，有则列它的键名；`storageCandidates`：名字含 storage/bucket/file/blob/upload/object 的导出，函数类按无参调用一次（try/catch），列返回对象的键名；`env`：只列名字匹配 `/STORAGE|BUCKET|S3|OSS|COS|BLOB|FILE|CDN/i` 的环境变量**名字**，绝不读值；`deno`：版本 |
| `POST /_probe/echo` | 测请求体上限 | 流式读请求体，上限 64MB（超过即停读，返回 `truncated: true`）；返回 `bytes`、前 16 位 SHA-256、耗时；不存任何东西 |
| `POST /_probe/storage/put?kind=image\|video` | 试写对象存储 | 依次尝试几种常见调用形态（supabase 风格 `db.storage.from(bucket).upload(path, bytes, { contentType, upsert:false })`、平台导出的存储客户端等）；桶名固定 `gs-probe`，不存在且允许时创建；对象路径由服务端生成：`probe/<随机 16 位>.<扩展名>`。返回 `ok`、命中的形态名、`path`、能拿到的公开地址与签名地址（各自 try/catch）、写入耗时；失败返回每种形态的错误名与去掉查询串、截到 300 字的错误信息 |
| `POST /_probe/storage/sign-upload?kind=image\|video` | 试直传 | 服务端生成 `probe/` 路径，尝试 `createSignedUploadUrl` 等常见形态，返回签名上传地址（只给探针页，不写日志）；拿不到就返回各形态的错误。探针页第 ③ 项的「直传」子项用它从浏览器直接 PUT 一张图，记状态码与是否被 CORS 挡 |
| `GET /_probe/storage/urls?path=` | 取读回地址 | 直传写入后取公开地址与签名读地址给第 ④ 项用（对象写入前签不出读地址）；路径走同一白名单（2026-11-21 后端补，负责人确认） |
| `GET /_probe/storage/get?path=` | 经函数读回 | 函数读对象后原样返回字节（测「经函数出图」），内容类型按下文「读回响应」定；请求带 `Range` 时如实转发并报告平台是否回 206 |
| `GET /_probe/storage/list` | 列探针对象 | 只列 `probe/` 下的 |
| `POST /_probe/storage/remove` | 清理 | 删除 `probe/` 下全部探针对象，返回删除数 |
| `POST /_probe/scan` | 真机视频去位置 | 请求体是一段视频；返回 §28.2 的扫描结果（处理前）、去位置后的扫描结果、前后字节数（必须相等）；不存任何东西 |
| `POST /_probe/strip` | 去位置后的字节 | 返回去位置后的视频字节（探针页用它本地播放与拖动，验证去位置后仍能播） |

- **平台导出调用（code B-1）**：`storageCandidates` 只对名字为 `(create|get|use|new|make)…(storage|bucket|client)` 或恰好是 `storage` 的导出做无参调用；名字含 delete/remove/empty/clear/upload/put/write/drop/destroy/purge/move/copy/update/set/reset/wipe/erase/flush/truncate/dispose/close/revoke/rotate/evict/prune/sync/migrate/restore/format/init 的一律不调用，只列名字并标 `skipped`。**错误信息（code B-2）**：只取错误对象的 `name`/`message`/`code`/`status` 等字符串字段，不整体序列化；去查询串之外，再把 `sb_secret_`、`sb_publishable_`、`AKIA…`、`apikey`/`token`/`secret`/`signature` 字段值、32 位以上的连续字母数字串替换成 `…`；另把任何协议地址里的账号密码（含 `postgres://` 连接串）、`Basic <base64>`、`cookie`/`set-cookie` 整行替换掉，`passwd`/`pwd`/`private_key`/`session`/`cookie` 字段值同样替换（code B-2a）。
- **复制原始地址（code C-2）**：探针页 ③ 下有「复制公开地址 / 复制签名地址 / 复制经函数地址」三个按钮，原始地址只写剪贴板，不进结果与「复制全部结果」（用于清单 6b 与第四部分在无痕窗口打开）。
- **读回响应（code B-7、B-8）**：`storage/get` 按扩展名白名单定 `Content-Type`（忽略存储返回的类型），加 `X-Content-Type-Options: nosniff`、`Content-Security-Policy: default-src 'none'; sandbox`，`bin` 加 `Content-Disposition: attachment`。探针页「复制全部结果」里的地址只保留 origin、路径段数与扩展名。
- **路径安全**：`path` 必须整串匹配 `^probe/[A-Za-z0-9_-]{16}\.(jpg|webp|mp4|mov|webm|bin)$`，否则 400；探针只碰 `probe/` 下的对象。
- **探针页的检查项**（每项一个按钮）：① 平台能力；② 请求体上限：浏览器生成随机字节，依次发 1、5、10、20、50MB 到 `echo`，记每档状态码与耗时，第一次失败就停；③ 存储写入：先写一张约 200KB 的随机 JPEG 字节，再让用户选一段视频写入；④ 读回：公开地址、签名地址、经函数三条路各 `fetch` 一次（状态码、`content-type`、`content-length`、`accept-ranges`），再各发一次 `Range: bytes=0-99`（是否 206）；⑤ 播放与拖动：用拿到的地址放进 `<video>`，等 `loadeddata`，跳到时长一半，等 `seeked`，报告 `readyState`、`currentTime`、`seekable` 区间；⑥ 真机视频去位置：选一段手机拍的视频，调 `scan` 看处理前后结果，再调 `strip` 把结果放进 `<video>` 做 ⑤ 的同样检查；⑦ 清理。页面上不显示、不记录任何坐标：扫描结果只给盒子路径与类别，不给内容。
- **结果格式**：每项 `{ item, ok, ms, detail }`，「复制全部结果」复制整个数组；用户把它贴给负责人，负责人写入 DECISIONS。

### 28.2 视频去位置（`src/lib/videoMetadata.ts`，平台无关，只处理 `Uint8Array`）

```ts
type VideoContainer = 'isobmff' | 'webm' | 'unknown'
interface VideoMetaFinding { path: string; kind: 'udta' | 'meta' | 'uuid' | 'track' | 'other' | 'tags' | 'attachments' }
// path 例：'moov/udta'、'moov/trak[1]/udta'、'moov/meta'、'uuid'、'Segment/Tags'；不含任何内容
interface VideoMetaScan { container: VideoContainer; findings: VideoMetaFinding[] }
class VideoMetaError extends Error { code: 'unsupported' | 'malformed' }

function scanVideoMetadata(bytes: Uint8Array): VideoMetaScan              // 解析不了 → 抛 VideoMetaError
function stripVideoLocation(bytes: Uint8Array): { bytes: Uint8Array; removed: VideoMetaFinding[] }
```

- **原则**：不转码、不改画面与音频数据、**输出与输入字节数相等**（MP4/MOV 的 `stco/co64` 偏移因此不受影响）；不修改入参，返回新数组。宁可多清，不漏清：清的是「可能带位置的元数据容器」整个，而不是只找坐标字段。
- **MP4/MOV（ISO BMFF）**：遍历顶层盒子，并下钻 `moov`、`trak`、`mdia`、`minf`、`edts`、`moof`、`traf`、`mvex`。凡出现在顶层、`moov` 下、`trak` 下（以及上述容器内）的 `udta`、`meta`、`uuid` 盒子，一律「中和」：类型改成 `free`，载荷全部填 0，大小不变。支持 64 位大小（size=1，保留 16 字节头）与 size=0（延伸到文件尾，只允许出现在顶层最后一个盒子）。不进入、不扫描 `mdat`。
- **白名单兜底（code 审查 A-1，2026-11-21）**：顶层、`moov`、`trak` 三层用白名单，不在白名单里的盒子一律中和（记 `kind: 'other'`）。顶层 `ftyp styp moov mdat free skip wide sidx ssix moof mfra prft emsg pdin`；`moov` 下 `mvhd trak mvex iods`；`trak` 下 `tkhd tref edts mdia trgr load tapt`（`udta/meta/uuid` 照旧按各自 kind 记）。已解析容器里的 `free/skip/wide` 保留类型、载荷清零，不进 `findings`。出现 `moov/gps `（行车记录仪 GPS 索引，数据在 mdat）或 `moov/cmov`（压缩 moov）→ `unsupported`。读样本表时也下钻 `stbl`，其中的 `udta/meta/uuid` 一并中和（后端补，负责人确认）。
- **资源上限（code 审查 D-1）**：计算非音视频轨道样本区间时只为这些轨道建区间数组，音视频轨道的 chunk 逐个现算、二分查重叠；全部轨道 chunk 总数设预算，超出 → `unsupported`。
- **非音视频轨道**：运动相机与行车记录仪把 GPS 写成定时元数据或字幕轨道（`gpmd`、`camm`、`mebx`、`tx3g` 等），样本在 `mdat` 里，只删轨道盒子不够。规则：`mdia/hdlr` 的类型不是 `vide`、`soun` 的轨道，按它的 `stco/co64`、`stsz/stz2`、`stsc` 算出全部样本区间，把这些字节在 `mdat` 里填 0，再把整个 `trak` 中和成 `free`；样本表缺失或解析不了 → `malformed`；样本区间与音视频轨道的样本重叠 → `malformed`。`findings` 里记为 `kind: 'track'`（path 如 `moov/trak[2]`）。有 `moof`（分片文件）且存在非音视频轨道 → `unsupported`。
- **WebM/Matroska**（EBML 魔数 `1A 45 DF A3`）：`Segment` 下的 `Tags`（`0x1254C367`）、`Attachments`（`0x1941A469`）与 `Chapters`（`0x1043A770`，记 `kind: 'other'`）改写成同样总长度的 EBML `Void`（`0xEC`）元素，载荷填 0。`Segment`、`Cluster` 为未知大小（MediaRecorder 常见）时按子元素逐个走到下一个同级 ID；走不通 → `unsupported`。
- **其他容器** → `unsupported`；盒子/元素大小越界、大小小于头长、嵌套超过 16 层、元素总数超过 100000 → `malformed`。调用方遇到任何错误都**不上传该视频**（界面提示换一个 MP4），不退回原样上传。
- **自检**：`stripVideoLocation` 返回前对结果再 `scanVideoMetadata` 一次，`findings` 非空即抛 `malformed`。
- **站点副本**：`sites/functions/media.mjs` 自包含一份同样的 `scanVideoMetadata`/`stripVideoLocation`（站点函数不 import `src/**`，DECISIONS 2026-11-10），契约测试断言两份对同一组样本给出相同的 `findings` 与相同的输出字节。
- **探针里的额外防线（后端补，负责人确认）**：探针 `storage/put` 写视频前先在服务端去位置，去不了不写；图片带 EXIF 拒收。探针建的 `gs-probe` 是公开桶，⑦ 清理时连桶一起删。
- **图片**：上传的图片与封面帧一律是 canvas 重新编码的输出，本身不带 EXIF；4b 在服务端加一道检查（JPEG 的 APP1 Exif 与 APP1 XMP、WebP 的 `EXIF`/`XMP ` 块，含文件尾部的块，有就拒收），本轮不做。

### 28.3 本轮要拿到的平台结论（Qoder 验证清单 `docs/QODER-VERIFY-M3.5-4a.md`）

有没有对象存储及调用形态｜单文件上限（经函数的请求体上限、直传存储的上限）｜总量与额度（用户在 Qoder 控制台查）｜公开地址 / 签名地址 / 经函数三条读路的可用性、是否支持 Range、拖动播放｜匿名（公开访问时无痕窗口）能否读、能否写｜读取是否计入公开访问额度｜真机视频去位置前后的扫描结果与能否播放。据此在 DECISIONS 定上传方案（直传或经函数）。

### 28.4 平台结论与上传方案（2026-11-21，用户执行清单后）

- **没有对象存储**：站点函数拿到的平台模块里没有存储（`hasStorage:false`）。比赛期间不开通（DECISIONS 2026-11-21）。
- **请求体上限约 10–14MB**（10MB 通过，20MB 返回 413）；**上传约 55KB/s**（是平台还是用户网络造成的未区分，4b 清单再测一次）。
- **方案**：site 模式图片经站点函数上传、分块存数据库（表与分块大小在 4b 定，先做数据库存图探针）；服务端检查 EXIF/XMP（§28.2）。site 模式图片长边约 1280、单张约 300KB。**视频在 site 模式不上传，只存本机**；`videoMetadata` 去位置代码保留，赛后有对象存储时再用。
- §28.1 的存储探针（`storage/*`）留在 `probe.mjs` 里不删，4b 的探针在同一文件里加数据库存图的检查项。

## 29. M3.5-4b 接口契约：站点帖子与图片（2026-11-21，负责人）

> 范围：site 模式的图文帖、同感、收藏、举报帖子上站点；图片经站点函数分块存数据库（§28.4）；发帖地点接高德搜索（DECISIONS 2026-11-20）；数据库存图探针；M3.5-1 遗留 `ref` 白名单与补本机访客入口；M3.5-4a 遗留服务端 EXIF/XMP 检查、code B-2b。
> **不做**：评论与回复、转信号的站点引用与计数（M3.5-4c）；视频上站点（site 模式隐藏视频入口，用户 2026-11-21 定）；开通 Qoder 存储；转码；不发布站点、不 push。

### 29.1 类型与接口变化（backend；两种实现同一组契约测试）

```ts
interface PlaceHit { /* §19.1 原有字段 */ city: string }   // 新增：高德 cityname（直辖市给市名），没有给 ''；最长 20 字

interface CreatePostInput {
  /* §20.1、§21、§22 原有字段 */
  searchedPlace?: { name: string; city: string } | null   // 新增：高德搜到的地点，只存名字与城市
}
// PostView 不加字段：searchedPlace 时 placeId = null，cityId = 内置城市里同名的那个（按「去掉末尾『市』后相等」匹配），匹配不上为 null；
// placeLabel = 对上内置城市时用内置城市名（'北京 · 三里屯太古里'），否则 city 非空 ? `${city} · ${name}` : name（design 2026-11-22，统一「北京市」与「北京」）
```

- `searchedPlace` 与 `placeId` 同时给 → `invalid_input` `内容有误，换一个再试`。`name` 去首尾空白后 1–40 字、`city` 0–20 字，规整同 `normalizePostText`（去不可见与双向控制字符），过敏感词（命中 → `field: 'place'`，`地点包含敏感词「××」，请换一个`）。**不收坐标**：输入里多出的字段一律丢弃，不存、不回显。
- 转成信号：帖子 `placeId` 为空时（只有城市或搜到的地点）一律用转换者当前位置，与 §27 现有口径一致，不改代码。
- 两种实现都接受 `searchedPlace`（契约一致）；界面只在 site 模式提供搜索。
- **`ref` 白名单**加一条：`/^\/api\/post-images\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/`（同源路径，不收任意地址）。内存实现也认这个格式（只做格式校验）。
- **补本机访客入口**：`src/data/index.ts` 导出 `ensureLocalViewer(visitorId): Promise<void>`（site 模式：本机 store 没有这位访客时读一次 `GET /visitors/:id` 补上；local 模式什么都不做）。`localPosts.ts` 恢复前调它，不再借 `getPost` 的副作用。

### 29.2 site 模式的数据流（backend，`src/data/site.ts`）

- 帖子、同感、收藏、举报帖子、`listMarkedPosts` 改走站点；**演示帖仍只在本机生成**，适配器把本机演示帖与站点帖按同一排序合并（演示帖只出现在第一页），演示帖上的同感、收藏、举报继续走本机并照旧本机保留（§25.2）。
- site 模式不再把自己发的帖子存进本机 IndexedDB、也不再恢复本机帖子（帖子在站点上）；`StoredPost` 只在 local 模式用。
- `listPosts` 分页用站点的 `nextCursor`（每页 `POSTS_PAGE_SIZE`）。

### 29.3 图片上传与读取（站点）

- `POST /api/post-images`：请求体是图片原始字节（不是 JSON），`content-type` 只收 `image/webp`、`image/jpeg`；需要访客身份头与 Origin 校验（同其他写接口）。体上限 `POST_IMAGE_MAX_BYTES = 400 * 1024`，超 → 413。服务端：按文件头核对类型（与 `content-type` 不符 → 400）、从文件头读宽高（1–4096，读不出 → 400）、**EXIF/XMP 检查**（JPEG 的 APP1 `Exif\0\0` 与 APP1 XMP，WebP 的 `EXIF`/`XMP ` 块，含文件尾部的块；有 → 400 `图片里带有位置等信息，换一张再试`）。通过后分块写库，返回 201 `{ ref, width, height }`。
- 分块：base64 文本，每块 `IMAGE_CHUNK_BYTES`（默认 128KB 原始字节，常量可改，探针定最终值）。图片先记 pending（上传者、字节数、块数、时间），全部块写完才算完成；`createPost` 只认上传者本人、已完成、未被别的帖子用过的图片，认领后挂到帖子上。pending 超过 1 小时的图片在后续上传或发帖时顺手清掉（不靠定时任务）。
- `GET /api/post-images/:id`：**不需要身份头**（`<img>` 带不了），只返回已挂到未删除帖子上的图片，其余 404（不区分原因）；响应 `content-type` 按存的类型、`cache-control: public, max-age=31536000, immutable`、`x-content-type-options: nosniff`。被举报隐藏的帖子图片仍可按 id 读到（id 不可猜，登记为已知）。
- 删帖时连带删图片与分块。
- **额度**（用户 2026-11-21 定）：site 模式每位访客每天（北京时间自然日）最多 `POST_DAILY_LIMIT = 5` 帖（含纯文字），超 → `rate_limited` `今天发得够多了，明天再来`；全站图片总字节软上限 `IMAGE_TOTAL_LIMIT = 200MB`（计数允许无事务下少量超出，最多超一次上传），到上限后上传返回 503 `unavailable` `图片空间已满，先发纯文字吧`，纯文字帖不受影响。local 模式仍是 §25.1 的每小时 10 帖。
- 新增迁移 `sites/migrations/004_posts.sql`（遵守 DECISIONS 的 DDL 限制）：帖子、图片元数据、图片分块、同感与收藏、帖子举报（沿用 `app.reports`，`target_type` 增加 `post`）、计数所需的表与索引；列设计由 backend 定并在 §29.6 登记。表里不出现任何坐标列。

### 29.4 数据库存图探针（backend，`probe.mjs`，只在 `dev: true` 存在）

- 探针页新增检查项 ⑧ 数据库存图：随机字节分别以 64KB、128KB、256KB、512KB 原始字节为一块（base64 后写入分块表，探针图片用 `probe-` 标记），每档写 3 块再读回比对，记每档状态码、写入与读回耗时，第一次失败就停；然后走一遍完整的 `POST /api/post-images` → `GET` 读回（300KB 图），记总耗时；最后清掉探针写的全部行。⑨ 上传速度复测：200KB、1MB 各发一次 `echo`，记耗时（区分平台慢还是网络慢）。结果同样支持「复制全部结果」，去敏照旧（含 code B-2b：密码里的 `/`、多个 `@`）。

### 29.5 界面调用约定（frontend）

- site 模式发帖：隐藏视频入口；图片压到长边 ≤1280、单张 ≤300KB（WebP，质量逐级降到满足为止；local 模式参数不变）；发布时逐张上传，显示「正在上传第 n/共 m 张」，某张失败可重试或去掉这张，已传成功的不重传；全部成功后再调 `createPost`。
- site 模式地点：在现有内置城市与地点之外加「搜索更多地点」（复用 `PlacePickerBody` 的搜索交互，结果显示 `name` 与 `detail`）；选中搜到的地点时提示「地点会公开显示，别选住处」。
- 新错误文案（每日上限、图片空间已满、图片带位置信息、地点敏感词）就地显示，不丢已填内容。
- 图片显示：库里与上传返回的 `ref` 规范形式是 `/api/post-images/<uuid>`；`site.ts` 给界面的视图里换成 `${baseUrl}/post-images/<uuid>`（Qoder 网关上是 `/functions/v1/app/api/post-images/<uuid>`，网关的 `/api/*` 会 404），发帖时两种形式都认。界面直接作 `<img src>`，不另外换算；上传只用数据层的 `createSitePostImageUploader`。（2026-11-22 负责人定）

### 29.6 实现登记（交付后负责人确认）

- 详见 reports/backend-2026-11-21-m3.5-4b.md。迁移 004：`posts`、`post_images`、`post_image_chunks`、`post_marks`（无坐标列）；帖子举报沿用 `reports`，每日额度沿用 `rate_events`。
- 分块 128KB 原始字节（`application` 可选参数 `imageChunkBytes`，⑧ 定最终值）；图片状态 pending → ready → claimed → attached，发帖带条件认领。
- 额度另加：传图每小时 60 张（`传图太频繁了，稍后再试`）、同感收藏每 10 分钟 120 次；每日 5 帖删帖不退。
- `likeCount` 缓存：重数 → 写 → 再数，最多 4 轮，读详情时再纠正一次；全站上限先写本行再数，最多超一张。
- 上传不进 `DataApi`：`createSitePostImageUploader({ baseUrl, getKey })`。
- 站点帖的评论（4c 前）：`listComments` 返回空页，`createComment` 报 `unavailable`「这条帖子的评论稍后开放」；界面在站点帖详情页收起成一行「评论稍后开放」（负责人定）。
- 站点也收内置演示图 `ref`，不收 `idb:`；宽高以服务端读出的为准。site 模式第一页可能超过 60 条（站点 60 + 演示帖），接受。
- 图片认领失败（过期、非本人、已用过）回 `invalid_input`、`field: 'images'`、「图片已过期，请重新添加」（`DataErrorField` 增加 `'images'`，前端上传缓存 TTL 50 分钟，code C-2）。
- 浏览器端 `src/app/plaza/compress.ts` 对 `canvas.toBlob('image/jpeg')` 输出执行无损 `stripJpegMetadata`，剥离 Safari/WebKit ImageIO 自动写入的 `APP1 Exif` / `APP13 Photoshop 3.0`，确保不放宽服务端 EXIF/XMP 白名单即可通过上传检查。

---

## 30. M3.5-4c 站点评论、回复与转信号引用/计数

> 范围：site 模式帖子评论与两层回复上站点；site 模式「转成信号」的 `sourcePostId` 引用按查看者可见性与 `post_conversions` 计数上站点；打开站点帖评论区；一并收口 M3.5-3b/3c 遗留项（敏感词拆字 3b L-1 / L-3a、`signalDraftFromPost` 控字符 3c L-1、无引用信号读取零额外查库 3c L-4、`commentCount` 索引 3b L-3、父评论自动隐藏时作者仍可删回复 3b S-2、「回复时目标已被删」双访客 E2E）。
> **不做**：站点视频上传（site 模式保持隐藏视频入口、演示视频照常播，local 模式保留）；M4-1 遗留打磨；不发布站点、不 push。

### 30.1 数据库迁移（`sites/migrations/005_comments_conversions.sql`）

严格遵守 M0/M2 验证的 DDL 子集（仅 `CREATE TABLE`、`ALTER TABLE … ADD COLUMN`、`CREATE INDEX`、`PRIMARY KEY`，无默认值 / CHECK / 外键 / 触发器 / 部分索引 / `NOT NULL`，无任何坐标列）：

- `app.post_comments`：`id uuid PRIMARY KEY`、`post_id uuid`、`author_id text`、`parent_id uuid`（一级评论为 null）、`reply_to_id uuid`、`text text`、`auto_hidden boolean`、`created_at timestamptz`。
  - 索引：`post_comments_post_created (post_id, created_at)`、`post_comments_parent_created (parent_id, created_at)`、`post_comments_author_created (author_id, created_at)`。
- `app.post_conversions`：`signal_id uuid PRIMARY KEY`、`post_id uuid`、`visitor_id text`、`created_at timestamptz`（`signal_id` 主键保证同一信号只计一次）。
  - 索引：`post_conversions_post (post_id)`。
- 现有表加可空列：
  - `app.posts`：`comment_count integer`、`signal_count integer`
  - `app.signals`：`source_post_id uuid`

### 30.2 站点接口与语义（`sites/functions/routes.mjs`）

所有评论路由均要求有效访客身份（未认证先回 401，不泄露资源存在性）与 Origin 校验；全部响应不含坐标、举报数、隐藏标志或转出者身份字段：

| 方法与路径 | 说明 |
| --- | --- |
| `POST /api/posts/:id/comments` | 发一级评论或回复（`{ text, replyToId? }`）。校验顺序：帖子可见 → 回复目标存在且同帖可见 → 规整与长度（1–200 码点） → 敏感词 → 频控（1 分钟 5 条 + 1 小时 30 条，429 带 `field: 'comment'`）。回复一级评论挂其下且 `replyTo: null`；回复某条回复仍挂同一一级评论下并带 `replyTo`。写后若父评论已并发删除则回滚并回 404，随后 `settleCommentCount` 更新缓存列。返回 201 `CommentView`。 |
| `GET /api/posts/:id/comments` | 列出帖子评论（`?cursor=&limit=`，默认 20、夹在 1–50；一级评论按 `created_at` 降序、同刻按 `id` 升序；每组附前 3 条回复与该组可见 `replyCount`）。按查看者过滤拉黑、本人举报、3 人自动隐藏及父评论不可见的回复；`total` 与 `PostView.commentCount` 精确相等；读取时顺手纠正 `posts.comment_count` 缓存漂移。 |
| `DELETE /api/comments/:id` | 只能删自己的（他人可见评论 403 `只能删除自己的评论`，不可见或不存在 404 `评论不存在`；作者本人即使父评论被自动隐藏仍可删自己回复，3b S-2）。删一级评论连带删其下全部回复与评论举报（每批 10 条分批删，避免打爆连接池），并 `settleCommentCount`。返回 204。 |
| `GET /api/comments/:id/replies` | 展开一级评论下回复（传回复 id 回 404；按 `created_at` 升序、同刻按 `id` 升序；`replyTo` 仅在目标回复对查看者可见时返回）。 |
| `POST /api/reports` | `targetType` 新增 `'comment'`：已举报幂等回原记录（200）、不可见回 404、自己评论回 403；满 3 个不同举报人将 `auto_hidden` 置 `true`（作者仍可见，旁人不可见）。 |
| `POST /api/signals` / `nearby` / `getSignal` / `mySignals` | 接受可选 `sourcePostId`（超 64 字或非字符串回 400 且不带 `field`）；若原帖为存在且对发起人可见的站点帖，则落 `signals.source_post_id`、写 `post_conversions` 并 `settleSignalCount`；否则信号照发、`sourcePostId: null`、不登记转换。读取信号时由 `resolveSourcePostIds` 批量按查看者可见性折算（无引用信号批次对 `posts` 表零查询，3c L-4）。 |
| `DELETE /api/posts/:id` | 删帖连带删 `post_comments`、对应评论 `reports`（每批 10 条）与 `post_conversions`；已发出的信号保留，`sourcePostId` 随即读成 `null`。 |

### 30.3 站点适配器与前端（`src/data/site.ts`、`src/app/`）

- `createSiteApi`：
  - 站点帖的评论/回复/评论举报全部走站点路由；`demo-*` 演示帖的评论、回复、举报与删除继续走本机 `demo`（通过 `demoCommentIds` 与 `options.hasDemoComment` 识别已恢复到本机的演示帖评论，刷新后也不误发到站点）。
  - `emitSignal`：对非 `demo-*` 的 `sourcePostId` 传给站点 `POST /signals`；对 `demo-*` 演示帖 id 不传给站点（不把本地演示 id 发往站点）。
  - `fromSite` 保留 `sourcePostId`；`fromSitePost` 保留 `commentCount` 与 `signalCount`；`errorFromResponse` 在 429 上保留 `field`（供评论频控定位）。
- `PostDetailPage.tsx`：移除站点帖的 `PostCommentsClosed` 门控，站点帖与演示帖统一渲染完整 `PostComments`；移除不再使用的 `PostCommentsClosed` 与 `REASON.commentsLater`。
- 文本规整与敏感词（两端一致，3b L-1 / L-3a、3c L-1）：
  - `STRIPPED_CHARS` 增加 `\u17B4`、`\u17B5`、`\u2800`；新增 `sensitiveText(text)`（先去 `STRIPPED_CHARS` 与 `EMOJI_GLUE`，再去空白、`\p{Cf}`、`\p{Mn}`），用于帖子标题/正文/地点与评论敏感词检查。
  - `signalDraftFromPost` 剥离除 `\t\r\n` 与 `\u0085` 外的 C0/C1 控制字符。

## 31. M4-1b 本机刷新持久化与数据健壮性

### 31.1 本机会话持久化接口（`src/data/store.ts`、`src/data/index.ts`）

- 新增导出类型：
  - `StoredLocalSignal`：`{ id, slice, lat, lng, placeLabel, note, need, ttlMinutes, sourcePostId, status: 'active' | 'collapsed' | 'expired', createdAt, expiresAt, endedAt }`；`lat`/`lng` 导出时为 200m 网格吸附值，恢复时再次经 `snapToGrid(lat, lng, 200)` 兜底，绝不存精确坐标。
  - `StoredLocalResponse`：`{ id, signalId, status, createdAt }`（本人对非删除信号发出的回应）。
  - `StoredLocalSession`：`{ signals, responses, blockedIds, buddyIds, wishedIds }`。
- `MemoryStoreSession`（`createMemoryStore` 实现）与 `src/data/index.ts` 入口：
  - `exportSession(visitorId)` / `exportLocalSession(visitorId)`：导出本人非演示且未删除的信号（最多 50 条，按 `createdAt` 降序）、本人回应（最多 100 条）、本人拉黑 id（最多 500 条，最新在前）、本人互为搭子 peerId（最多 200 条）、本人搭子意愿 targetId（最多 200 条）；访客不存在返回全空数组。
  - `importSession(visitorId, session)` / `restoreLocalSession(visitorId, raw)`：访客不在本机返回 `false`；先截断各输入数组（最多扫 2000 条）再逐条校验（格式非法、超长、非严格 ISO、未来 >24h、非法 slice/ttl/need/lat/lng 等单条丢弃不影响其余），幂等导入（同 id 不覆盖，跳过 `demo-` 信号/回应，拉黑优先并确保搭子与双向意愿一致），完成后返回 `true`。
- 既有恢复入口升级（3a L-8、3b L-5）：
  - `restoreLocalPostMarks`、`restoreLocalComments`、`restoreLocalPostConversions` 统一返回 `boolean`（访客不在本机返回 `false`，否则即使输入为空或全部不合规也返回 `true`）。
  - `restoreLocalPostMarks` 与 `restoreLocalComments` 对各输入数组先 `.slice(0, 2000)` 再去重与校验。

### 31.2 内存数据层、演示伙伴与站点函数健壮性收紧

- 内存数据层（`src/data/store.ts`）：
  - `exportPostMarks` 的 `hidden` 改为倒序导出（最新举报在前，3a L-5）；`importPostMarks` 逆序插入以保持顺序稳定。
  - 维护 `postReporters: Map<string, Set<string>>`（举报、删帖、`prune` 同步维护），`postReporterCount` 改为 O(1) 读取（3a L-4）。
  - 评论频控计数窗口收紧为 `createdAtMs > sinceMs && createdAtMs <= nowMs`，未来时钟偏差条目不占当前频控（3b L-2）。
  - `exportComments` 跳过父评论在当前已存在且非演示帖中已不存在的孤儿回复，保留帖子尚未加载的演示帖评论（3b L-4）。
  - `signalDraftFromPost` 截短去尾 `DANGLING_TAIL` 同步去掉结尾孤立 `\u200D`（3c L-9）。
  - `ViewsContainNoCoordinates` 编译期守卫 union 补充 `keyof VisitorPublic`（M3-3 低-3）。
- 演示伙伴（`src/demo/partner.ts`、`src/demo/registry.ts`）：
  - 注释明确 `api` 必须与 `options.store` 同源（M3-3 低-4）；`withDemoPartner` 新增 `resumeDemoPartner(visitorId)`，刷新恢复后对未结束且无人回应的本人信号补排 `afterEmit`、对 `pending` 且目标为演示信号的回应补排 `afterRespond`（利用 `once` 去重）。
- 站点函数（`sites/functions/{geo,routes}.mjs`）：
  - `roomSnapshot` 与 `sendMessage` 将 `isBlockedPair` 与同轮读库合并进同一 `Promise.all` 并行执行，减少一轮串行 DB RTT，原有错误码与优先级不变（M3-5）。
  - `claim()` 在 `keepOnOver === true` 时，复核读库抛错也不撤销刚写入的行（M2-3）。
  - `outOfChina(lat, lng)` 在粗矩形基础上增加境外常见区域排除矩形（韩国/朝鲜半岛、日本、蒙古、东南亚、台湾东侧海域等），避免境外地点误做 GCJ-02 反算，中国境内城市均正常反算（M3-6 低-1）。
  - `amapGet` 的 `lenient` 分支收紧：仅当 `String(body.status) === '0'` 且 `infocode` 为 5 位数字且 `!amapServiceFailure(infocode)` 时返回 `null`，缺字段或异常 JSON 一律 503（M3-6 复-低-1）。

---

## 32. V1.0-2 账号体系、不可改专属引力号与游客无损升级契约（2026-11-24）

> 范围：按路线 1 落地正式账号体系契约与 `local` 内存实现（`V1.0-1` 起由 PostgreSQL 16 + Redis 独立后端与 `HttpApi` 适配器通过同一组契约测试；历史比赛版 `site` 适配器对读取做只读访客降级兼容、对账号写接口返回 `not_implemented`）。
> 隐私与安全红线：
> 1. 任何对外公共视图（`VisitorPublic`、`SignalView`、`PostView`、`CommentView`、`MeetRoomView`、`BuddyView`）及本人视图（`AccountView`、`AuthIdentityView`）**严禁包含坐标字段，且严禁包含明文手机号、明文邮箱、凭证哈希、验证码或密钥**（由 `ViewsContainNoCoordinates` 与 `ViewsContainNoRawCredentials` 编译期类型守卫双重强制）。
> 2. 内存与本机持久化（`gs.accounts`）对手机号/邮箱仅保存确定性单向摘要 `identifierHash`（SHA-256）与脱敏展示串 `maskedIdentifier`（如 `138****8000`、`a***z@example.com`），绝不落盘或打印明文手机号、邮箱与验证码。

### 32.1 专属引力号（`sliceId`）与靓号预留池规则（`src/lib/sliceId.ts`，平台无关）

- **格式**：2 位大写字母前缀（`'XL'` 或 `'GS'` 等概率随机二选一）+ 8 位数字（`00000000`–`99999999`），严格匹配正则 `SLICE_ID_PATTERN = /^(XL|GS)\d{8}$/`。输入比较与搜人时先经 `normalizeSliceId(raw)`（去首尾空白并转大写），存储与展示一律大写。
- **不可修改铁律**：普通账号一旦分配 `sliceId`，终身全局唯一且**永久不可修改**；`updateProfile` 不提供修改入口，且运行时若传入任何不同于当前值的 `sliceId` 字段，直接抛 `DataError('引力号一经生成永久不可修改', 'forbidden', 'sliceId')`。
- **靓号预留池（`inspectSliceId` / `isReservedSliceId`）**：普通注册与游客升级的随机发放器（`generateRandomSliceId`）自动跳过以下 7 类预留号段，仅管理员预留入口可指定分配：
  1. `all_zero`：8 位全零（`00000000`，文案「全零预留号」）；
  2. `low_number`：前 5 位及以上为 `0` 的极小号段（`00000001`–`00000999`，文案「极小号段预留号」）；
  3. `round_million`：后 5 位及以上全 `0` 的整十万/百万/千万号（如 `10000000`、`52000000`，文案「整号预留号」）；
  4. `repeating`：任意连续 ≥ 5 位相同数字（如 `88888888`、`12388888`）或末尾连续 4 位相同数字（如 `12346666`、`12348888`，文案「连同豹子预留号」）；
  5. `sequential`：包含连续 ≥ 6 位严格递增（步长 `+1`）或严格递减（步长 `-1`）数字（如 `01234567`、`12345678`、`87654321`、`00123456`，文案「顺子连号预留号」）；
  6. `pattern`：`AABBCCDD`（四组相邻成对）、`AAAABBBB`（前四同+后四同）、`ABABABAB`（双位四连循环）、`ABCDABCD`（前四后四重复）、`ABCDDCBA`（8 位回文）（文案「对称规律预留号」）；
  7. `auspicious`：包含 `5201314` 或 `1314520`（文案「纪念连号预留号」）。

### 32.2 登录渠道、凭证规整与哈希（`src/lib/auth.ts` + `src/lib/hash.ts`，平台无关）

- **渠道枚举**：`export type AuthProvider = 'phone' | 'email' | 'wechat_mp' | 'wechat_app' | 'apple'`。
  - `V1.0-2` 开放 `'phone'` 与 `'email'`；`'wechat_mp' | 'wechat_app' | 'apple'` 数据结构已预留，调用认证接口时抛 `DataError('该登录方式将在后续版本开放', 'not_implemented')`。
- **手机号规整与脱敏**：去首尾空白及内部空格/短横线，剥离可选 `+86` 或 `86`（带分隔符）前缀后须匹配中国大陆 11 位手机号 `/^1[3-9]\d{9}$/`；不合法抛 `DataError('请输入正确的 11 位手机号', 'invalid_input', 'phone')`。脱敏格式：`138****8000`（前 3 + `****` + 后 4）。
- **邮箱规整与脱敏**：`trim().toLowerCase()`，总长 ≤ 120，无空白与控制字符，满足标准 `local@domain.tld` 且无连续点号；不合法抛 `DataError('请输入正确的邮箱地址', 'invalid_input', 'email')`。脱敏格式：`local` 长度 ≤ 2 时 `${local[0]}***@${domain}`，长度 > 2 时 `${local[0]}***${local[local.length - 1]}@${domain}`。
- **单向标识哈希**：`hashIdentifier(provider, normalized)` 使用纯 TypeScript SHA-256 计算 `sha256Hex("gs-auth-v1:" + provider + ":" + normalized)`（64 位小写十六进制）。全局唯一约束：`UNIQUE(provider, identifierHash)`（已彻底注销账号除外）。

### 32.3 实体与对外视图增量

```ts
export type AccountStatus = 'guest' | 'active' | 'pending_deletion'

export type AuthCodePurpose =
  | 'login_or_register'
  | 'upgrade'
  | 'bind'
  | 'rebind_verify_old'
  | 'rebind_bind_new'
  | 'unbind'
  | 'delete_account'

export interface AuthIdentityView {
  id: string
  provider: AuthProvider
  maskedIdentifier: string
  verifiedAt: string
}

export interface NicknameQuotaView {
  limit: number                  // NICKNAME_CHANGE_LIMIT = 2（30 天窗口）
  remaining: number              // 0..2
  nextAvailableAt: string | null // remaining === 0 时最早释放额度的 ISO 时间
}

export interface AccountView {
  id: string
  isRegistered: boolean
  status: AccountStatus
  sliceId: string | null
  name: string
  avatarSeed: string
  avatarUrl: string | null
  bio: string
  ageConfirmedAt: string | null
  createdAt: string
  identities: AuthIdentityView[]
  nicknameQuota: NicknameQuotaView
  deletionRequestedAt: string | null
  deletionScheduledAt: string | null
}
```

- **`VisitorPublic` 兼容扩展**：新增可选属性 `sliceId?: string` 与 `avatarUrl?: string`。**关键兼容约定**：当访客为未升级游客或演示访客且未设置自定义头像时，`toPublic` 返回对象**不挂载** `sliceId` 与 `avatarUrl` 键（保持 `['avatarSeed', 'id', 'isDemo', 'name']` 四键精确不变，100% 兼容既有契约断言）；当升级为正式账号或设置了自定义头像时，挂载对应的 `sliceId` / `avatarUrl`，使全站信号、房间、搭子、广场帖子与评论实时透出自定义头像与引力号。
- **`DataErrorField` 扩展**：新增 `'phone' | 'email' | 'code' | 'bio' | 'avatar' | 'sliceId' | 'name'`。

### 32.4 函数契约（`DataStore` 与异步 `DataApi` 同步导出）

| 函数 | 行为、校验与权限 | 典型错误 `reason`（`code` / `field`） |
| --- | --- | --- |
| `getAccount(visitorId)` | 先惰性结算到期注销（`now >= deletionScheduledAt` 时彻底清理并返回 `null`）；不存在或演示访客返回 `null`；未升级真实访客返回 `status: 'guest'` 视图；正式账号返回完整 `AccountView` | — |
| `sendAuthCode(input)` | 校验渠道与目标格式、按 `purpose` 预检占用/归属冲突（`upgrade`/`bind`/`rebind_bind_new`/`rebind_verify_old`/`unbind`/`delete_account` 均强制要求携带存在的 `visitorId`，防止匿名探测）；60 秒冷却（`AUTH_CODE_COOLDOWN_SECONDS = 60`）+ 每目标每小时 10 次上限；验证码 6 位数字、5 分钟有效、最多输错 5 次。仅 `local` 内存实现返回 `demoCode` 供本机交互预览与测试，绝不写日志 | `请先登录后再操作` (`unauthorized`)、`请输入正确的 11 位手机号` (`phone`)、`请输入正确的邮箱地址` (`email`)、`该手机号已绑定其他账号，可直接登录并合并本机数据` (`conflict`/`phone`)、`该手机号已被其他账号绑定` (`conflict`/`phone`)、`至少保留一种登录方式，无法解绑` (`conflict`)、`发送太频繁，请稍后再试` (`rate_limited`/`code`) |
| `authenticateWithCode(input)` | 校验 `login_or_register` 验证码（一次性消费）。① 凭证已绑定正式账号：若处于 `pending_deletion` 冷静期则自动恢复 `active`（`restoredFromDeletion: true`）；若传了未注册 `guestVisitorId` 且 `mergeGuestData !== false`，将该游客的信号（超上限进行中信号自动 `collapse` 保留历史）、回应、接头房间、搭子、帖子、同感、收藏、评论、转信号与拉黑无损归并至该账号（并清除合并后指向自己的自举报残留，返回 `migratedFromVisitorId`）。② 凭证未绑定：须已确认年满 18 岁；若有未注册 `guestVisitorId` 且 `mergeGuestData !== false` 则原地升级该访客 ID，否则创建新正式账号，分配唯一 `sliceId`（或管理员可选 `adminReservedSliceId`） | `请输入 6 位数字验证码` (`code`)、`验证码已过期，请重新获取` (`code`)、`验证码错误，请核对后重试` (`code`)、`请先确认年满 18 岁` (`invalid_input`) |
| `upgradeGuestAccount(visitorId, input)` | 比赛版游客在应用内一键升级正式账号：须已确认 18 岁且当前为 `guest`；校验 `upgrade` 验证码与凭证未被占用；可选初始 `nickname`（1–20 字+敏感词，**不计入** 30 天改名限频）；原地升级 `visitorId` 并分配不可改 `sliceId`（支持可选 `adminReservedSliceId`），历史资产 0 丢失 | `当前已是正式账号` (`conflict`)、`该手机号已绑定其他账号，可直接登录并合并本机数据` (`conflict`/`phone`) |
| `bindIdentity(visitorId, input)` | 正式活跃账号新增绑定另一登录方式（手机补绑邮箱或邮箱补绑手机）；同 `provider` 已有绑定须走换绑 | `请先升级为正式账号` (`forbidden`)、`已绑定该类型登录方式，请使用换绑` (`conflict`)、`该邮箱已被其他账号绑定` (`conflict`/`email`) |
| `verifyOldIdentityForRebind(visitorId, input)` | 换绑第 1 步：校验本人已绑定 `identityId` 的 `rebind_verify_old` 验证码，返回 10 分钟有效的单次 `rebindTicket` | `未找到对应的绑定方式` (`not_found`)、`验证码错误，请核对后重试` (`code`) |
| `rebindIdentity(visitorId, input)` | 换绑第 2 步：校验 `(visitorId, identityId, rebindTicket)` 有效，校验新目标的 `rebind_bind_new` 验证码与全局唯一性，原子替换绑定并作废票据；失败不影响原绑定 | `换绑验证已过期，请重新验证原账号` (`unauthorized`)、`新号码不能与当前绑定相同` (`conflict`/`phone`)、`该手机号已被其他账号绑定` (`conflict`/`phone`) |
| `unbindIdentity(visitorId, input)` | 解绑指定 `identityId`：须先保证解绑后剩余绑定数 `>= 1`，并校验 `unbind` 验证码 | `至少保留一种登录方式，无法解绑` (`conflict`) |
| `updateProfile(visitorId, input)` | 更新头像、昵称、简介（游客与正式活跃账号均可改资料，严禁改 `sliceId`；注销冷静期内禁止修改资料）。① `name`：1–20 字 + `sensitiveText`；正式账号名称实际变化时受 **30 天最多 2 次**（`NICKNAME_CHANGE_LIMIT = 2`、`NICKNAME_CHANGE_WINDOW_MS = 30d`）限制，`updateVisitorName` 同步受此限制。② `bio`：换行并空格、去首尾空白后 0–80 字（`BIO_MAX = 80`）+ `sensitiveText`。③ `avatarUrl`：仅允许 `null`、`idb:avatar-<id>` 或 `/api/avatars/<uuid>` 白名单。④ `site` 适配器兼容：仅修改 `name` 时降级调用 `updateVisitorName` 并返回 `AccountView`，修改 `bio`/`avatarUrl`/`avatarSeed` 抛 `not_implemented` | `引力号一经生成永久不可修改` (`forbidden`/`sliceId`)、`账号正在注销冷静期，撤销注销后才能修改资料` (`forbidden`)、`昵称 30 天内最多修改 2 次，请稍后再试` (`rate_limited`/`name`)、`简介不能超过 80 字` (`invalid_input`/`bio`)、`简介包含敏感词「××」，请修改后重试` (`invalid_input`/`bio`)、`头像地址无效，请重新上传` (`invalid_input`/`avatar`) |
| `checkSliceIdAvailability(sliceId)` | 纯校验 + 占用查询：返回 `{ valid, normalized, reserved, reservedReason, reservedLabel, available }`。其中 `available` 与 `reserved` 正交，严格表示「格式合法且未被其他账号占用」（普通随机注册自动跳过 `reserved === true`，管理员预留入口只要 `valid && available` 即可分配预留池靓号） | — |
| `adminAssignSliceId(input)` | 管理员预留靓号分配入口（仅 `local` 管理入口与后续 `V1.0-1` 服务端管理脚本可用，`site` 适配器抛 `forbidden`）：校验 `sliceId` 格式 `/^(XL|GS)\d{8}$/` 且未被其他账号占用（允许分配预留池内靓号），绑定至目标账号 | `引力号格式无效，需为 XL 或 GS 加 8 位数字` (`invalid_input`/`sliceId`)、`该引力号已被占用` (`conflict`/`sliceId`)、`无管理员权限` (`forbidden`) |
| `requestAccountDeletion(visitorId, input)` | 合规注销申请：须为正式账号并校验已绑定 `identityId` 的 `delete_account` 验证码；自动 `collapse` 本人全部进行中信号；进入 7 天冷静期（`ACCOUNT_DELETION_COOLING_MS = 7d`），置 `status: 'pending_deletion'` 与 `deletionScheduledAt`；冷静期内禁止发新信号（`emitSignal` 抛 `forbidden`）与修改资料 | `当前为游客身份，无需注销正式账号` (`invalid_input`)、`验证码错误，请核对后重试` (`code`) |
| `cancelAccountDeletion(visitorId)` | 冷静期内随时撤销注销申请，恢复 `status: 'active'` | `当前账号不在注销冷静期` (`conflict`) |

### 32.5 本机持久化与多媒体适配（`local` / `fallback` 模式）

- **账号注册表持久化（`gs.accounts`）**：
  - `src/data/index.ts` 导出 `exportLocalAccounts()` 与 `restoreLocalAccounts(records)`，`src/app/storage.ts` 经 `gs.accounts` 存取（最多保留 20 个本机账号，保留 `gs.profile` 原有 3 键结构不变以兼容游客与既有测试）。
  - 单条记录只含 `id`、`name`、`avatarSeed`、`ageConfirmedAt`、`createdAt`、`isRegistered`、`status`、`sliceId`、`avatarUrl`、`bio`、`identities`（仅 `id`/`provider`/`identifierHash`/`maskedIdentifier`/`verifiedAt`）、`nicknameChangedAt`、`deletionRequestedAt`、`deletionScheduledAt`——**不含任何坐标、明文手机号、明文邮箱或验证码**。
- **自定义头像存储与去 EXIF**：
  - 前端使用 `prepareImage` + `CropEditor`（固定 `1:1`）+ `renderCrop`（输出正方形，JPEG 分支经 `stripJpegMetadata` 剥离 EXIF/APP1/APP13）写入 IndexedDB `gs-plaza` 的 `IMAGES` 表（`ArrayBuffer + mimeType`，键名 `avatar-<uuid>`，引用 `idb:avatar-<uuid>`）。
  - `localPosts.ts` 的 `pruneOrphanImages()` 将当前本机账号引用中的 `avatar-*` 键纳入受保护集合，不被当作帖子孤儿图误删；更换头像或彻底注销时主动清理旧头像二进制。
- **游客合并登录的本机存储归并**：
  - 当游客在 `authenticateWithCode` 中合并至已有正式账号（`migratedFromVisitorId !== null && migratedFromVisitorId !== account.id`）时，前端将 IndexedDB `POSTS` 表中 `visitorId === migratedFromVisitorId` 的帖子记录重绑至 `account.id`，并将合并后的标记、评论、转换与会话落盘至 `account.id` 名下后清除旧游客键。

---

## 33. V1.1-1 个人主页与关注 / 粉丝 / 互关契约（2026-11-24）

> 范围：按路线 1 落地个人主页（`/u/:sliceId`）、关注 / 粉丝 / 互关三项计数与列表页、广场「发现 / 同城 / 关注」流、「互关（线上）」与「搭子（线下认证）」双层标识、拉黑全关系双向清零、以及 `gs.follows` 本机持久化（`V1.0-1` 起由独立后端通过同一组契约测试）。
> **不做**：陌生人一键私信与互关/搭子轻私信（`V1.1-3`）；互动通知中心（`V1.1-2`）；黑名单查看与解除界面（`V1.0-3`）；隐私隐藏关注列表开关（后续版本按需补齐）。

### 33.1 社交图谱与双层关系分层

- **关注有向边**：`(followerId, followeeId, createdAt)`，不可自关注。
- **三项计数模型（参考 TikTok）**：
  - **关注量（`followingCount`）**：我关注的有效可见用户数；
  - **粉丝量（`followerCount`）**：关注我的有效可见用户数；
  - **互关量（`mutualCount`）**：双向均存在关注且有效可见的用户数。
- **双层关系严格正交**：
  - **互关（线上内容关系，`isMutual`）**：双向关注成立，解锁关注流优先看与轻标识，不代表线下碰过面；
  - **搭子（线下高信任认证，`isBuddy`）**：由接头房间双方碰面并互点「下次还约」成立。**`removeBuddy` 不取消关注，`unfollowUser` 不解除搭子**。
- **拉黑双向全关系清零**：
  - `block(A, B)` 自动双向清除 `A→B` 关注、`B→A` 关注、互关、搭子与双方搭子意愿；
  - 双方互不可见个人主页（`getUserProfile` 返回 `null`，**不泄露拉黑事实**）、互不可见公开帖子（`listUserPosts` 返回空页）、互不出现在任何关注/粉丝/互关列表中；
  - 双方调用 `followUser` 均被拒绝：`DataError('暂时无法关注该用户', 'forbidden')`（中性文案，不暴露拉黑方向与原因）。

### 33.2 类型、常量与红线守卫（`src/data/store.ts`）

```ts
export const FOLLOWS_PAGE_SIZE = 40
export const FOLLOWS_LIMIT_MAX = 100
export const FOLLOW_HOURLY_LIMIT = 60
export const STORED_FOLLOWS_MAX = 1000

export type FollowTab = 'following' | 'followers' | 'mutual'
export type PlazaFeedTab = 'discover' | 'local' | 'following'

export interface SocialCounts {
  followingCount: number
  followerCount: number
  mutualCount: number
}

export interface SocialRelation {
  isFollowing: boolean
  isFollower: boolean
  isMutual: boolean
  isBuddy: boolean
}

export interface UserProfileView {
  visitor: VisitorPublic
  sliceId: string | null
  bio: string
  isRegistered: boolean
  isMe: boolean
  isDemo: boolean
  counts: SocialCounts
  relation: SocialRelation
  postCount: number
  createdAt: string
}

export interface FollowItemView {
  user: VisitorPublic
  bio: string
  isRegistered: boolean
  followedAt: string
  relation: SocialRelation
}

export interface FollowPage {
  items: FollowItemView[]
  nextCursor: string | null
  total: number
}

export interface FollowMutationResult {
  targetVisitorId: string
  relation: SocialRelation
  viewerCounts: SocialCounts
  targetCounts: SocialCounts
}

export interface StoredFollowRecord {
  followerId: string
  followeeId: string
  createdAt: string
}

export interface SeedFollowInput {
  followerId: string
  followeeId: string
  createdAt?: string
}
```

- **`PostQuery` 兼容扩展**：新增可选字段 `tab?: PlazaFeedTab`（缺省 `'local'`，保持既有调用 100% 不变）。
- **`SeedVisitorInput` 与 `SeedInput` 扩展**：`SeedVisitorInput` 新增可选 `bio?: string`（写入内部 `AccountState.bio`，**不挂载到 `VisitorPublic`**）；`SeedInput` 新增可选 `follows?: SeedFollowInput[]`。
- **既有视图键集守卫**：`VisitorPublic`（游客/演示无自定义头像时保持 4 键）与 `PostView`（保持 19 键）结构不变；双层标识通过 `getSocialRelations` 批量获取。
- **红线编译守卫**：`SocialCounts`、`SocialRelation`、`UserProfileView`、`FollowItemView`、`FollowPage`、`FollowMutationResult`、`StoredFollowRecord` 全部加入 `ViewsContainNoCoordinates`；`UserProfileView`、`FollowItemView`、`FollowPage`、`FollowMutationResult` 全部加入 `ViewsContainNoRawCredentials`。

### 33.3 函数契约（7 个新增方法，同步进 `DataStore` / `DataApi` / `createLocalApi` / `data` / `withDemoPartner` / `site.ts`）

| 函数 | 行为、校验、权限与排序 | 典型错误 `reason`（`code`） |
| --- | --- | --- |
| `getUserProfile(viewerId, handle)` | 先结算到期注销、校验 `viewerId` 存在（否则 `unauthorized`）。`handle` 去首尾空白：若匹配 `/^(XL\|GS)\d{8}$/i` 先转大写按 `sliceId` 查找，否则按 `visitorId` 查找（兼容演示访客与未升级游客）。目标不存在、已永久注销或与 `viewerId` 任一方向拉黑一律返回 `null`。`counts` 与 `listFollows` 同口径（排除已删除、当前不在内存或任一方向拉黑的账号，保证计数与列表长度恒等）；`postCount` 为对 `viewerId` 可见的公开帖子数 | `身份校验失败，请重新进入` (`unauthorized`) |
| `listUserPosts(viewerId, targetVisitorId, options?)` | 校验 `viewerId`；目标不存在、被拉黑或 `limit` 外一律返回空页 `{ items: [], nextCursor: null }`；可见帖子按 `createdAt DESC, id ASC` 游标分页（默认 `POSTS_PAGE_SIZE = 60`、上限 `POSTS_PAGE_SIZE`） | `身份校验失败，请重新进入` (`unauthorized`) |
| `followUser(viewerId, targetVisitorId)` | 校验 `viewerId`；若 `viewerId` 处于 `pending_deletion` 冷静期 → 拒绝；`targetVisitorId === viewerId` → 拒绝；目标不存在 → `not_found`；任一方向拉黑 → `forbidden`（中性文案）；已关注 → 幂等直接返回最新 `FollowMutationResult` 且**不占频控**；未关注 → 校验过去 1 小时新建关注数 `< FOLLOW_HOURLY_LIMIT (60)`，写入记录并返回最新关系与双方计数 | `账号正在注销冷静期，撤销注销后才能关注他人` (`forbidden`)、`不能关注自己` (`forbidden`)、`用户不存在` (`not_found`)、`暂时无法关注该用户` (`forbidden`)、`关注操作太频繁了，稍后再试` (`rate_limited`) |
| `unfollowUser(viewerId, targetVisitorId)` | 校验 `viewerId`；`targetVisitorId === viewerId` → `forbidden`；删除单向关注边（不影响对方对自己的关注，也不解除搭子），幂等不频控，返回最新关系与双方计数（目标不存在或被拉黑时 `targetCounts` 返回全 0） | `不能对当前账号执行此操作` (`forbidden`) |
| `listFollows(viewerId, targetVisitorId, tab, options?)` | 校验 `viewerId` 与 `tab`（`'following' \| 'followers' \| 'mutual'`，非法 `tab` 抛 `invalid_input`）；目标不存在或与 `viewerId` 任一方向拉黑返回 `{ items: [], nextCursor: null, total: 0 }`；列表**同时剔除**与 `viewerId` 或 `targetVisitorId` 任一方向拉黑及当前不在内存的对象，保证列表项数 `total` 与 `SocialCounts` 一致。排序：`followedAt DESC, userId ASC`（`mutual` 取双方较晚的关注时刻）；每项 `relation` 均以 **`viewerId` 视角**计算；默认 `FOLLOWS_PAGE_SIZE = 40`、上限 `FOLLOWS_LIMIT_MAX = 100` | `无效的列表类型` (`invalid_input`) |
| `getSocialCounts(viewerId, targetVisitorId?)` | 快捷返回本人或目标的 `SocialCounts`；目标不存在或与 `viewerId` 拉黑返回全 0 | `身份校验失败，请重新进入` (`unauthorized`) |
| `getSocialRelations(viewerId, targetVisitorIds)` | 校验 `viewerId`；将去重后的至多 `FOLLOWS_LIMIT_MAX (100)` 个非自/非空 `targetVisitorIds` 映射为 `Record<string, SocialRelation>`（被拉黑、不存在或自己均返回全 `false`），供广场、帖子详情与评论区批量渲染双层标识 | `身份校验失败，请重新进入` (`unauthorized`) |

- **`listPosts(viewerId, query)` 新增 `tab` 规则**：
  - `tab` 缺省或 `'local'`：保持现有行为（按 `cityId` / `slice` / `sort`）；
  - `tab === 'discover'`：忽略 `cityId` 聚合全城，保留 `slice` 筛选；若显式传入 `sort: 'latest' | 'hot'` 则按对应规则排序，否则按衰减综合热度 $\text{score} = \frac{\text{likes} + \text{commentCount} \times 2 + \text{signalCount} \times 3 + 1}{(\text{ageHours} + 2)^{0.75}}$ 降序、再按 `createdAt DESC, id ASC` 排序；
  - `tab === 'following'`：忽略 `cityId`，仅筛选 `viewerId` 已关注作者的可见帖子，保留 `slice` 筛选，按 `createdAt DESC, id ASC` 排序（传 `sort: 'hot'` 时按热序）。

### 33.4 游客合并、注销清理、演示数据与本机持久化

- **游客合并（`mergeGuestIntoAccount`）**：将游客的关注与粉丝关系无损迁移至目标正式账号（跳过迁移后指向自己的自关注、去重保留较早时间、拉黑优先过滤）。
- **注销彻底清理（`purgeDeletedAccount`）**：永久清除已注销账号发起的关注、被关注记录与关注频控事件。
- **演示清理保护（`prune`）**：清理演示访客时，保留真实访客（非演示）对固定 ID 演示用户的关注记录（同 `blocks` 的 `keeps` 规则）；计数与列表按当前内存中可见访客实时计算，确保计数与列表一致。
- **本机持久化（`gs.follows`）**：
  - `MemoryStoreFollows`：`exportFollows()` / `importFollows(records)`；`src/data/index.ts` 导出 `exportLocalFollows()` 与 `restoreLocalFollows(raw)`（截断上限并校验非自关注、ID 格式、严格 ISO 时间且不晚于未来 24h、总数 ≤ `STORED_FOLLOWS_MAX`）。
  - `src/app/storage.ts` 新增 `gs.follows` 读写；仅存 `(followerId, followeeId, createdAt)`，绝不含坐标或敏感凭证。
  - `local` 模式多账号同机切换：`localPosts.ts` 在恢复本机数据时同步恢复 `gs.accounts` 中其他本机已注册账号在 IndexedDB 的帖子，以便同机切换账号后可互看主页与关注流。
- **演示作者简介（`src/demo/posts.ts`）**：为 12 位演示帖作者 `demo-pv-${cityId}-0..11` 提供口语、真实的短简介 `bio`（≤80 字），供个人主页展示。

### 33.5 `site` 适配器与前端调用约定

- **`src/data/site.ts`**：`followUser` / `unfollowUser` 抛 `not_implemented`；`getUserProfile` 仅对存在访客返回只读视图（计数全 0）；`listUserPosts` / `listFollows` 返回空页；`getSocialCounts` 返回全 0；`getSocialRelations` 返回空映射；`listPosts` 遇到 `tab === 'following'` 直接返回空页、`tab === 'discover'` 传 `cityId: null`。
- **前端路由与交互**：
  - `/u/:sliceId`：个人主页（支持正式引力号与无 `sliceId` 演示/游客 ID，已有 `sliceId` 时自动 `replace` 至规范大写引力号路径）；
  - `/u/:sliceId/follows` 与 `/me/follows`：关注 / 粉丝 / 互关三 Tab 列表页（支持 `?tab=following|followers|mutual`、键盘 `tablist` 切换与就地关注/回关/取关）；
  - 广场顶部新增「发现 / 同城 / 关注」切换条（默认「同城」保持既往体验）；
  - 双层标识分层：`BuddyBadge`（搭子）优先于 `MutualBadge`（互关），同步出现在个人主页、关注列表、广场卡片、帖子详情作者条、评论区与「我的 → 搭子」行；
  - 拉黑入口保留在个人主页页头「更多」抽屉内，拉黑后主页立即呈现中性不可见状态（绝不出现「拉黑」提示词），同时同步刷新三项计数与广场列表。

## 34. V1.1-2 互动通知与楼层直达契约（2026-11-25，负责人）

> 范围：`local` 内存实现 + 本机持久化 + 演示互动，`/messages` 新增「互动通知」、楼层直达 `/plaza/:postId?comment=:commentId`、行内快捷回复、分类免打扰；顺带「我的」页输入引力号精确跳转。
> **不做**：私信（`V1.1-3`）、实时推送（`V1.2-5`，本轮本机即时 + 15 秒轮询出红点）、系统通知/举报回执、站点模式真实通知（`site.ts` 只做空实现）。
> 用户 2026-11-25 定：① 演示用户会对真实访客的帖子产生带「演示」标记的互动；② 对方取消同感 / 收藏 / 关注后**通知保留不动**（但拉黑、删帖、删评照常清理）；③ 免打扰 = **照常记录，只不计入未读与红点**；④ 转信号通知只显示切片与状态，不显示距离 / 地点，且**不显示是谁转的**（沿用 §27「不暴露是谁转的」）；⑤ 收藏通知**实名显示是谁收藏的**（修改 §25「收藏只有自己知道」的口径：收藏数仍不公开，但帖子作者能在通知里看到收藏人）。

### 34.1 类型与常量（`src/data/store.ts`，同步导出）

```ts
export const NOTIFICATIONS_PAGE_SIZE = 30
export const NOTIFICATIONS_LIMIT_MAX = 100
/** 聚合通知最多给出几个可见头像（最近在前） */
export const NOTIFICATION_ACTORS_PREVIEW = 3
/** 一条聚合通知内部最多记多少个 actorId（超出只累加 actorCount 依据的去重集合截断，最早的丢弃） */
export const NOTIFICATION_ACTORS_MAX = 50
/** 每个收件人最多保留多少条（超出按 updatedAt 最旧的丢弃） */
export const STORED_NOTIFICATIONS_MAX = 500
export const NOTIFICATION_RETENTION_DAYS = 90
/** 摘要截断长度（帖子与评论摘要，按字符计、不切代理对与组合表情） */
export const NOTIFICATION_EXCERPT_MAX = 40

export type NotificationKind = 'follow' | 'like' | 'favorite' | 'comment' | 'reply' | 'conversion'
/** 列表筛选：comments = comment + reply；reactions = like + favorite；follows = follow；all = 全部（含 conversion） */
export type NotificationFilter = 'all' | 'comments' | 'reactions' | 'follows'
/** 免打扰分组：comments = comment + reply；reactions = like + favorite；follows；conversions */
export type NotificationGroup = 'comments' | 'reactions' | 'follows' | 'conversions'

export interface NotificationPostRef {
  id: string
  /** 标题优先，否则正文第一行；按 NOTIFICATION_EXCERPT_MAX 截断；纯媒体无字为 '' */
  excerpt: string
  slice: SliceKey | null
  /** 首图或视频封面，供缩略图；纯文字帖为 null（界面用 TextCover） */
  cover: PostImage | null
  isDemo: boolean
}

export interface NotificationCommentRef {
  id: string
  /** 所属一级评论 id；一级评论本身为 null */
  parentId: string | null
  excerpt: string
}

export interface NotificationView {
  id: string
  kind: NotificationKind
  /** 对收件人可见的发起人，最近在前，至多 NOTIFICATION_ACTORS_PREVIEW 个；conversion 恒为 [] */
  actors: VisitorPublic[]
  /** 对收件人可见的去重发起人总数；conversion 恒为 0 */
  actorCount: number
  /** follow 为 null；其余为相关帖子 */
  post: NotificationPostRef | null
  /** comment / reply：对方新发的那条评论（直达与快捷回复的目标）；其余 null */
  comment: NotificationCommentRef | null
  /** reply：被回复的我的那条评论；其余 null */
  replyTarget: NotificationCommentRef | null
  /** conversion：信号切片与读取时的状态；其余 null。不含距离、地点、坐标、信号 id */
  signal: { slice: SliceKey; status: 'active' | 'ended' } | null
  /** follow：收件人视角与 actors[0] 的关系（回关按钮用）；其余 null */
  relation: SocialRelation | null
  /** 任一发起人是演示访客，或帖子是演示帖 */
  isDemo: boolean
  read: boolean
  /** 所属分组此刻处于免打扰（只影响未读计数，不影响是否出现在列表） */
  muted: boolean
  createdAt: string
  /** 最近一次聚合进来的时间；排序键 */
  updatedAt: string
}

export interface NotificationPage {
  items: NotificationView[]
  nextCursor: string | null
}

/** 未读数：只统计未读、未免打扰、此刻可见的通知；total = 四组之和 */
export interface NotificationUnread {
  total: number
  comments: number
  reactions: number
  follows: number
  conversions: number
}

/** true = 该分组免打扰。默认全 false */
export type NotificationSettings = Record<NotificationGroup, boolean>

/** 楼层直达：目标评论所在的整条一级评论串 */
export interface CommentContext {
  postId: string
  /** 目标评论 id（可能是一级评论，也可能是回复） */
  targetId: string
  /** replies = 最早 COMMENT_REPLIES_PREVIEW 条回复；目标是回复且不在其中时按时间顺序插入（总数最多 PREVIEW + 1） */
  thread: CommentThread
}

/** 本机持久化记录（`gs.notifications.<recipientId>`），不含任何坐标、凭证或文本快照 */
export interface StoredNotification {
  id: string
  kind: NotificationKind
  /** 最近在前，≤ NOTIFICATION_ACTORS_MAX；conversion 为转换者 id（只存不展示） */
  actorIds: string[]
  postId: string | null
  commentId: string | null
  replyTargetId: string | null
  signalId: string | null
  read: boolean
  createdAt: string
  updatedAt: string
}

export interface StoredNotificationState {
  items: StoredNotification[]
  settings: NotificationSettings
}
```

- **红线编译守卫**：`NotificationView`、`NotificationPage`、`NotificationPostRef`、`NotificationCommentRef`、`NotificationUnread`、`CommentContext`、`StoredNotification`、`StoredNotificationState` 全部加入 `ViewsContainNoCoordinates` 与 `ViewsContainNoRawCredentials`。
- 通知视图里**不存文本快照**：摘要、头像、切片、状态全部在读取时按收件人可见性现算，原内容消失则通知随之消失。

### 34.2 产生规则（在既有写接口成功后内部写入，不新增写入 API）

通用：收件人 = 内容所有者；**发起人 = 收件人时不产生**；收件人是演示访客时不产生（演示用户不需要通知）；收件人与发起人任一方向拉黑时不产生；写入时不检查免打扰（免打扰只影响未读）。新通知 `read: false`。

| 触发 | 收件人 | 通知与聚合 |
| --- | --- | --- |
| `followUser` 新建关注边（幂等重复调用不算） | 被关注者 | `follow`，键 `(收件人, actor)`。**同一人对同一收件人终生只通知一次**：已有该键的通知（无论之后是否取关）→ 不新建、不置未读、不改时间（防关注/取关刷屏） |
| `setPostLike(on=true)` 从未点变为已点 | 帖子作者 | `like`，按帖子聚合：该帖若有**未读**的 `like` 通知 → 把 actor 放到 `actorIds` 首位并刷新 `updatedAt`；否则新建一条。**同一人对同一帖子的同一种动作终生只计一次**（取消后再点不再通知、也不刷新），以收件人现存所有该帖同种通知的 `actorIds` 判断 |
| `setPostFavorite(on=true)` | 帖子作者 | `favorite`，规则同 `like`（实名，用户定） |
| `createComment` 一级评论 | 帖子作者 | `comment`，每条评论一条，不聚合；`commentId` = 新评论 |
| `createComment` 回复（含回复的回复） | 被回复评论的作者（`replyToId` 指向的那条；未传时为所属一级评论作者） | `reply`，每条一条；`commentId` = 新回复，`replyTargetId` = 被回复的那条。帖子作者**不因他人之间的回复**收到通知 |
| `emitSignal` 带有效 `sourcePostId` 且登记了转换记录（真实访客） | 帖子作者 | `conversion`，每个信号一条；`signalId` = 新信号；视图不给出 actor |

- 取消同感 / 收藏 / 关注**不动通知**（用户定）。
- 每次写入后执行收件人维度的上限与保留裁剪：丢弃 `updatedAt` 早于 `NOTIFICATION_RETENTION_DAYS` 天的，再按 `updatedAt` 保留最新 `STORED_NOTIFICATIONS_MAX` 条。

### 34.3 清理与读取可见性

- **写时清理**：
  - `block(A, B)`：删除 A 收到的、`actorIds` 含 B 的通知中的 B（聚合通知移除该 actor，移空则删整条；非聚合直接删），反向同理；
  - `deletePost`：删除所有 `postId` 为该帖的通知；
  - `deleteComment`：删除 `commentId` 或 `replyTargetId` 为该评论的通知；删一级评论时连带其下所有回复引用的通知；
  - 注销永久清理（`purgeDeletedAccount`）：删除该账号作为收件人的全部通知，并从他人通知的 `actorIds` 中移除；
  - 游客合并（`mergeGuestIntoAccount`）：游客作为收件人的通知迁到目标账号（同键去重保留较早 `createdAt`、`read` 取与）；`actorIds` 中的游客 id 替换为账号 id；迁移后发起人 = 收件人的条目丢弃；
  - `prune`（演示清理）：删除只含演示 actor 的通知，聚合通知移除演示 actor；演示帖被清掉后其相关通知一并删除。
- **转信号通知不按发起人处理**（2026-11-25 负责人定，防推断）：`conversion` 不参与 `block`、注销、合并、`prune` 的按 actor 清理，读时也不检查 actor 可见性，只看帖子与信号；否则拉黑某人后某条转信号通知消失，会让作者推断出是谁转的。
- **帖子被举报隐藏**：作者仍能看到自己的帖子（`canSeePost`），相关通知对作者照常保留。
- **读时可见性**（`listNotifications` 与 `getNotificationUnread` **同一口径**，保证红点与列表一致）：actor 须当前在内存、未删除、与收件人无任一方向拉黑；`post` 须对收件人可见（`canSeePost`）；`comment` / `replyTarget` 须对收件人可见（`canSeeComment`，含被举报隐藏）；`conversion` 的信号须仍存在（不论是否结束）。聚合通知只要还有 ≥1 个可见 actor 就展示，`actorCount` 按可见人数；不满足的条目在视图中跳过（不必立刻物理删除）。
- `signal.status`：信号仍在进行中（未结束、未到期）为 `'active'`，否则 `'ended'`。

### 34.4 函数契约（同步进 `DataStore` / `DataApi` / `createLocalApi` / `data` / `withDemoPartner` / `site.ts`）

| 函数 | 行为 | 典型错误 |
| --- | --- | --- |
| `listNotifications(viewerId, filter, options?)` | 校验 `viewerId`（`unauthorized`）与 `filter`（非法 → `invalid_input` `无效的通知类型`）；按 `updatedAt DESC, id ASC` 不透明游标分页，默认 `NOTIFICATIONS_PAGE_SIZE`、上限 `NOTIFICATIONS_LIMIT_MAX`；不改变已读状态 | `身份校验失败，请重新进入`、`分页参数不正确` |
| `getNotificationUnread(viewerId)` | 返回 `NotificationUnread`；免打扰分组恒为 0 | `unauthorized` |
| `markNotificationsRead(viewerId, filter)` | 把该筛选下（`all` = 全部）可见的未读置为已读，返回最新 `NotificationUnread`；幂等 | `unauthorized`、`invalid_input` |
| `getNotificationSettings(viewerId)` / `setNotificationSettings(viewerId, patch)` | 读 / 部分更新免打扰（`patch` 只接受四个分组键的布尔值，其他键或非布尔 → `invalid_input`），返回完整设置 | `unauthorized`、`invalid_input` |
| `getCommentContext(viewerId, commentId)` | 目标评论不存在或对 `viewerId` 不可见（含帖子不可见、拉黑、被举报隐藏）→ 返回 `null`（不抛错、不泄露原因）；否则返回 `CommentContext`，`thread.replyCount` 与 `listComments` 口径一致 | `unauthorized` |

- **快捷回复不新增接口**：界面直接调 `createComment(viewerId, { postId, text, replyToId: notification.comment.id })`，沿用全部评论校验、敏感词与频控。
- **内存实现专属能力**：`MemoryStoreNotifications` → `exportNotifications(recipientId): StoredNotificationState`、`importNotifications(recipientId, state)`；`src/data/index.ts` 导出 `exportLocalNotifications(recipientId)` 与 `restoreLocalNotifications(recipientId, raw)`：校验 `kind` 枚举、ID 格式、严格 ISO 时间且不晚于未来 24h、`actorIds` 去重且 ≤ `NOTIFICATION_ACTORS_MAX`、条目 ≤ `STORED_NOTIFICATIONS_MAX`、超过保留期的丢弃、`settings` 只取四个布尔键；非法条目逐条丢弃，不整体失败。
- **`site.ts`**：`listNotifications` 返回空页、`getNotificationUnread` 全 0、`markNotificationsRead` 返回全 0、设置读写返回默认全 false（不持久化）、`getCommentContext` 返回 `null`（界面退回普通列表不高亮）。

### 34.5 演示互动（`src/demo/partner.ts` 扩展，只走标准接口）

- 真实访客在 `local` 模式发帖成功（`createPost`）且演示数据未隐藏 → 对该帖安排：2 位当前城市演示访客先后同感（4–8s）、1 位收藏（6–10s）、1 位一级评论（8–14s，短语取自新增 `DEMO_COMMENT_PHRASES`），若其中一位尚未关注该访客则关注（10–16s）。每篇帖子最多安排一次；同一会话内累计最多为 5 篇帖子安排。
- 真实访客**回复**演示访客的评论，或在演示帖下发一级评论 → 演示作者 / 被回复者回复一次（6–10s，短语取自 `DEMO_REPLY_PHRASES`）；每条一级评论串最多回一次。
- **演示互动不持久化**（2026-11-25 负责人定）：演示访客的评论、回复与关注边只在内存，刷新后对应的评论 / 回复通知按读时可见性随之消失，同感 / 收藏 / 关注通知保留但关注按钮按实际关系显示；真实访客之间的互动不受影响。
- 定时只经 `schedule`；演示动作抛错一律吞掉；`onDemoCleared` 时取消全部未触发的安排。演示访客的评论与互动带 `isDemo`，绝不进入站点或公共数据库。

### 34.6 本机持久化与轮询（frontend，`src/app/`）

- `src/app/storage.ts` 新增前缀 `gs.notifications.`；保存当前访客，以及 `gs.accounts` 中本机其他账号（同机切换账号时互相产生的通知不丢）。写入时机：每次轮询结果变化或本机写操作后去抖 ≤ 1s；恢复在本机会话恢复流程中、`follows`/`comments` 之后执行。
- 外壳每 15 秒（与「我的房间」同节奏）及页面重新可见时拉 `getNotificationUnread`；本机写操作（含演示互动落地）后立即刷新。底部「消息」标签与侧栏显示未读数徽标（> 99 显示 `99+`），`total = 0` 不显示。

### 34.7 界面调用约定（frontend）

- `/messages` 顶部分段：「互动通知」|「接头房间」（`V1.1-3` 再加「私信」），支持 `?tab=notifications|rooms`；缺省进入「互动通知」，但有进行中（未只读）房间时缺省进入「接头房间」。
- 「互动通知」内四个筛选「全部 / 评论与回复 / 赞与收藏 / 新增关注」，各带未读数；**进入某筛选即调用 `markNotificationsRead(该筛选)`**（离开时不再回滚）；筛选键盘可切换（`tablist`）。
- 每类行文（示例，最终文案由 frontend 与 design 定）：`A 关注了你` + 回关 / 已互关按钮（就地 `followUser`）；`A、B 等 5 人同感了你的帖子` + 帖子缩略图；`A 收藏了你的帖子`；`A 评论了你：<摘要>`；`A 回复了你的评论「<我的摘要>」：<摘要>`；`有人把你的帖子转成了「咖啡」信号 · 进行中`。头像点进 `/u/:sliceId`；演示通知带「演示」标记。
- 点评论 / 回复通知 → `/plaza/:postId?comment=:commentId`；同感 / 收藏 / 转信号 → `/plaza/:postId`。详情页带 `comment` 参数时调 `getCommentContext`：返回非 `null` 则把该评论串置顶展示于评论区、滚动定位并高亮目标楼层约 2s（`prefers-reduced-motion` 时无动画只给静态高亮），普通列表中去重；返回 `null` 则轻提示「这条评论已经看不到了」并正常展示。
- 评论 / 回复通知行内「回复」→ 展开单行输入就地发送（`createComment` 带 `replyToId`），成功后行内显示「已回复」。
- 通知页右上「免打扰」入口 → 抽屉内四个开关（评论与回复 / 同感与收藏 / 新增关注 / 转成信号），文案说明「仍会收到，只是不提醒」。
- **收藏按钮文案调整**：帖子收藏后的轻提示补一句「作者会在通知里看到」，与 §34 前言 ⑤ 一致。
- **引力号精确跳转**：「我的」页加「输入引力号找人」入口，只接受 `/^(XL|GS)\d{8}$/i`（大小写不敏感、去首尾空白），格式不对就地提示；合法则 `navigate('/u/<大写>')`，找不到由主页既有中性空态承接。不做昵称搜索（`V1.1-5`）。

---

## 35. V1.1-3 文字私信与消息请求梯度契约（2026-11-25，负责人）

> 范围：`local` 内存实现 + 本机持久化 + 轮询刷新；`/messages` 新增「私信」（含「消息请求」分组）、聊天详情页 `/dm/:conversationId` 与 `/dm/peer/:targetId`、`/u/:sliceId`「私信」入口；同步修收 `reviews/code-v1.1-2.md` M-1 / L-5 / L-6 / L-7 与 `reviews/design-v1.1-2.md` M-1 / M-2 / M-3 / L-1~L-6。
> **不做**：WebSocket / SSE 实时推送（`V1.2-5`，本轮本机即时 + 15 秒未读轮询 + 5 秒对话页轮询）、图片 / 视频私信（`V1.2-6`）、群聊 / 群发、已读回执 / 正在输入提示、隐私中心设置界面（`V1.1-4`，本轮只预留字段与读写接口）、演示账号自动回私信。

### 35.1 常量与类型（`src/data/store.ts` 定义，经 `src/data/index.ts` 导出）

```ts
export const DM_REQUEST_TEXT_MAX = 200
export const DM_TEXT_MAX = 500
/** 24 小时滚动窗口内最多向多少个不同陌生人发送消息请求 */
export const DM_REQUEST_DAILY_PEERS_MAX = 20
export const DM_REQUEST_WINDOW_MS = 24 * 60 * 60 * 1000
/** 正常私信 60 秒滚动窗口上限 */
export const DM_NORMAL_RATE_MAX = 20
export const DM_NORMAL_RATE_WINDOW_MS = 60_000
export const DM_CONVERSATIONS_PAGE_SIZE = 30
export const DM_CONVERSATIONS_LIMIT_MAX = 100
export const DM_MESSAGES_PAGE_SIZE = 50
export const DM_MESSAGES_LIMIT_MAX = 100
export const STORED_DM_CONVERSATIONS_MAX = 200
export const STORED_DM_MESSAGES_PER_CONV_MAX = 200

export type DmConversationStatus = 'request' | 'normal'
/** inbox = 正常会话 + 我发出的待回复请求；requests = 别人发给我且未忽略的待回复请求 */
export type DmBox = 'inbox' | 'requests'
export type DmRequestPolicy = 'everyone' | 'following' | 'none'
export type DmSendMode =
  | 'normal'
  | 'request'
  | 'pending_sent'
  | 'blocked_by_policy'
  | 'guest_self'
  | 'guest_peer'
  | 'unavailable'

export interface DirectMessageView {
  id: string
  conversationId: string
  senderId: string
  text: string
  createdAt: string
  isRequest: boolean
}

export interface DirectConversationLastMessage {
  id: string
  senderId: string
  text: string
  createdAt: string
}

export interface DirectConversationView {
  id: string
  peer: VisitorPublic
  status: DmConversationStatus
  requestInitiatorId: string | null
  lastMessage: DirectConversationLastMessage | null
  unreadCount: number
  updatedAt: string
  createdAt: string
}

export interface DirectConversationPage {
  items: DirectConversationView[]
  nextCursor: string | null
}

/** 消息视图按时间升序返回，便于对话窗口直接渲染；nextCursor 指向更早一页 */
export interface DirectMessagePage {
  items: DirectMessageView[]
  nextCursor: string | null
}

/** normal 计入底栏/侧栏红点；requests 只在私信「消息请求」入口中性展示，不进主导航红点 */
export interface DmUnread {
  normal: number
  requests: number
}

export interface DirectPeerState {
  peer: VisitorPublic | null
  conversation: DirectConversationView | null
  mode: DmSendMode
  /** 当前模式允许的最大字数（request 为 200，normal 为 500，不可发时为 0） */
  maxLength: number
  /** 不可发 / 策略限制 / 等待回复时的中性说明；可发时为 null */
  reason: string | null
}

export interface StoredDirectMessage {
  id: string
  senderId: string
  text: string
  createdAt: string
  isRequest: boolean
}

export interface StoredDirectConversation {
  id: string
  aId: string
  bId: string
  status: DmConversationStatus
  requestInitiatorId: string | null
  ignoredByRecipientAt: string | null
  deletedBeforeA: string | null
  deletedBeforeB: string | null
  readAtA: string | null
  readAtB: string | null
  createdAt: string
  updatedAt: string
  messages: StoredDirectMessage[]
}

export interface StoredDmState {
  conversations: StoredDirectConversation[]
  policies: Record<string, DmRequestPolicy>
}
```

- **红线编译守卫**：`DirectMessageView`、`DirectConversationLastMessage`、`DirectConversationView`、`DirectConversationPage`、`DirectMessagePage`、`DmUnread`、`DirectPeerState`、`StoredDirectMessage`、`StoredDirectConversation`、`StoredDmState` 全部加入 `ViewsContainNoCoordinates` 与 `ViewsContainNoRawCredentials`。
- **举报目标扩展**：`ReportTargetType` 扩为 `'signal' | 'visitor' | 'post' | 'comment' | 'dm_message'`（并同步进 `report` 的白名单校验）。

### 35.2 消息请求梯度、内容校验、频控与隐私策略

1. **正式账号准入（`getDirectPeerState` & `sendDirectMessage`）**：
   - 发件人与收件人均须非演示访客且在账号系统中处于 `status === 'active'`（已分配 `sliceId`、未进入注销冷静期）。
   - 发件人非正式账号 → `forbidden`（`升级正式账号后才能发私信`）；`mode = 'guest_self'`。
   - 目标访客不存在、处于注销或删除态、是演示访客、或双方存在任一方向拉黑 → `sendDirectMessage` 抛 `not_found`（`找不到这位用户`）；`getDirectPeerState` 返回 `peer: null, mode: 'unavailable'`。
   - 不能给自己发私信 → `forbidden`（`不能给自己发私信`）；`getDirectPeerState` 返回 `mode: 'unavailable'`。
   - 收件人是游客或未完成正式账号升级 → `forbidden`（`对方还不是正式账号，暂不支持私信`）；`mode = 'guest_peer'`。
2. **会话升档与 1 条请求限制**：
   - 若双方当前互关（双向关注）或互为搭子（`areBuddies`）：直接建/保持 `'normal'` 会话（即使先前处于 `'request'` 也立即升为 `'normal'`），不受 1 条上限及 `dmRequestPolicy` 限制。
   - 若已有 `'normal'` 会话：保持 `'normal'`（之后取关或解除搭子**不回退**），按正常私信规则发送。
   - 若已有 `'request'` 会话：
     - 发件人 === `requestInitiatorId`：拒绝发送，抛 `conflict`（`对方回复后才能继续发送`）；`mode = 'pending_sent'`。
     - 发件人 === 对方（收件人）：回复视为同意建立沟通，立即将 `status` 永久升为 `'normal'`、清空 `ignoredByRecipientAt`，本条消息按正常私信规则（≤ 500 字）写入。
   - 若尚无会话且非互关/非搭子（新建消息请求）：
     - 先查收件人 `dmRequestPolicy`：`'none'` → `forbidden`（`对方已关闭消息请求`）；`'following'` 且收件人未关注发件人 → `forbidden`（`对方仅接收关注的人发来的消息请求`）。
     - 再查发件人最近 `DM_REQUEST_WINDOW_MS`（24h）内发送的消息请求对应的去重目标用户数：若目标不在近 24h 目标集合中且已达 `DM_REQUEST_DAILY_PEERS_MAX`（20）→ `rate_limited`（`今日向陌生人发送的消息请求已达上限，请明天再试`）。
     - 文本规整（同 `normalizePostText` 的去 `STRIPPED_CHARS` + 去首尾空白 + 非空判定，但保留换行空白规整或复用纯文本规整 helper `normalizeDmText`）：为空 → `invalid_input`（`私信内容不能为空`）；超过 `DM_REQUEST_TEXT_MAX`（200）→ `invalid_input`（`消息请求最多 200 字`）。
     - 敏感词检查（`containsSensitive(sensitiveText(text))`）→ `invalid_input`（`内容包含不合适词句，请修改后再试`）。
     - 链接与联系方式拦截（`src/lib/dmFilter.ts` `containsLinkOrContact(text)`，零 React/DOM/window 依赖）：拦截 `http://`、`https://`、`www.`、常见域名前后缀（`.com`/`.cn`/`.net`/`.org`/`.io`/`.me`/`.cc`/`.top`/`.xyz`/`t.me`/`u.wechat.com` 等）、邮箱、连续 ≥ 7 位手机号/QQ 号（允许空格/横线/圆点隔开数字变体，但不误杀普通时间/距离数字如「下午3点」「200米」）、以及微信/vx/wx/QQ/企鹅/电报/tg/telegram/小红书/抖音/微博等附带账号串的引流模式 → 命中抛 `invalid_input`（`消息请求不能包含链接或联系方式`）。
3. **正常私信校验与频控**：
   - 规整后非空、长度 ≤ `DM_TEXT_MAX`（500 字，超出抛 `invalid_input` `私信最多 500 字`）、敏感词检查；不拦截链接与联系方式。
   - 最近 `DM_NORMAL_RATE_WINDOW_MS`（60s）内该发件人发出的正常私信达到 `DM_NORMAL_RATE_MAX`（20）条 → 抛 `rate_limited`（`发送太频繁，请稍后再试`）。
   - 发送正常私信或新请求成功后，刷新本方读游标 `readAt = createdAt`（自己发的不计入自己的未读），更新 `updatedAt = createdAt`。

### 35.3 忽略、删除、举报、拉黑与账号清理

- **`ignoreDirectRequest(viewerId, conversationId)`**：仅对 `status === 'request'` 且 `viewerId` 为收件人（`viewerId !== requestInitiatorId`）生效，设置 `ignoredByRecipientAt = iso()`，同时使该会话对收件人未读归 0。对发件人完全静默：发件人侧 `status` 仍为 `'request'`，仍被限制无法继续发送第 2 条；若收件人之后仍进入该会话回复 1 条，则清掉 `ignoredByRecipientAt` 并升为 `'normal'`。非收件人或非 `'request'` 调用：`not_found` 或 `conflict`（未发现该请求则 `not_found`）。
- **`deleteDirectConversation(viewerId, conversationId)`**：
  - 置本方 `deletedBefore = iso()`，并将本方 `readAt = deletedBefore`（清零未读）。
  - 若 `status === 'request'`：发件人删除**只隐藏自己视角、不清空 `requestInitiatorId` 1 条限制**（`deletedBefore` 之后仍不可再发第 2 条，刷新/重进 `/dm/peer/:id` 仍为 `pending_sent`）；收件人删除时同时设置 `ignoredByRecipientAt = deletedBefore`，防止对方继续骚扰。
  - 若 `status === 'normal'`：单向清空本方历史与会话列表；对方列表保留；当对方再发新消息时本方列表重新出现该会话，仅展示 `createdAt > deletedBefore` 的消息。
- **举报私信消息（`report(viewerId, { targetType: 'dm_message', targetId, reason })`）**：
  - 校验消息存在、所在会话参与者包含 `viewerId`、双方未拉黑、且不能举报自己发送的消息（`forbidden` `不能举报自己`）；其他沿用既有 `report` 幂等与长度规则。
- **`block(A, B)` 拉黑联动**：双向立即彻底删除 A 与 B 之间的私信会话及消息（内存中删除 + 通知清理之外新增私信清理）。
- **`purgeDeletedAccount(targetId)` 注销永久清理**：彻底删除所有 `aId === targetId || bId === targetId` 的私信会话、频控时间戳及 `policies.delete(targetId)`。
- **`mergeGuestIntoAccount`**：游客本不可能有合法私信，安全起见不迁移游客私信，若意外残留一并清零。

### 35.4 函数契约（同步进 `DataStore` / `DataApi` / `createLocalApi` / `src/data/index.ts` / `withDemoPartner` / `site.ts`）

| 函数 | 行为 | 典型错误 |
| --- | --- | --- |
| `getDirectPeerState(viewerId, targetVisitorId)` | 返回与目标用户的可私信状态、已有会话（若有且对查看者未因删除而隐藏；注意 `pending_sent` 即使发件人删过列表也要让 `mode='pending_sent'` 防绕过）、允许字数与原因 | `unauthorized`、`invalid_input` |
| `listDirectConversations(viewerId, box, options?)` | 校验 `viewerId`（`unauthorized`）与 `box`（`'inbox' \| 'requests'`）；游客返回空页；`inbox` 含正常会话（有在 `deletedBefore` 之后的消息）+ 我发出的未被我删除的待回复请求；`requests` 含发给我、未忽略且未被我删除的待回复请求；按 `updatedAt DESC, id ASC` 游标分页 | `unauthorized`、`invalid_input` |
| `getDirectConversation(viewerId, conversationId)` | 不存在、非双方、已被对方或本人拉黑/注销 → 返回 `null` | `unauthorized` |
| `listDirectMessages(viewerId, conversationId, options?)` | 不存在/非双方/拉黑 → `not_found`；只返回 `createdAt > 本方 deletedBefore` 的消息；按时间升序返回最近一页，`nextCursor` 向前翻更早消息 | `unauthorized`、`invalid_input`、`not_found` |
| `sendDirectMessage(viewerId, targetVisitorId, text)` | 按 §35.2 校验梯度、策略、敏感词、链接/联系方式与频控；返回更新后的 `conversation` 与新建的 `message` | `unauthorized`、`forbidden`、`not_found`、`conflict`、`invalid_input`、`rate_limited` |
| `markDirectConversationRead(viewerId, conversationId)` | 将本方 `readAt` 更新到不早于会话最新消息时间，返回最新 `DmUnread`；不存在/不可见抛 `not_found` | `unauthorized`、`not_found` |
| `ignoreDirectRequest(viewerId, conversationId)` | 按 §35.3 静默忽略收到的消息请求（幂等） | `unauthorized`、`not_found`、`conflict` |
| `deleteDirectConversation(viewerId, conversationId)` | 按 §35.3 单向清空本方历史与视图（幂等） | `unauthorized`、`not_found` |
| `getDmUnread(viewerId)` | 返回 `{ normal, requests }`；只统计当前双方仍为活跃正式账号、无拉黑、各自箱内未忽略/未过删除线的未读消息总数 | `unauthorized` |
| `getDmRequestPolicy(viewerId)` / `setDmRequestPolicy(viewerId, policy)` | 读写收件人「谁能给我发消息请求」策略（默认值 `'everyone'`） | `unauthorized`、`forbidden`、`invalid_input` |

- **内存实现专属能力**：`MemoryStoreDirectMessages` → `exportDirectMessages(): StoredDmState`、`importDirectMessages(state: StoredDmState): number`；`src/data/index.ts` 导出 `exportLocalDirectMessages()` 与 `restoreLocalDirectMessages(raw: unknown)`：校验 `policy` 枚举、ID 格式、严格 ISO 时间（不晚于未来 24h）、消息长度上限、去重 `aId < bId` 配对、跳过已拉黑/不存在账号或自己与自己、裁剪至 `STORED_DM_CONVERSATIONS_MAX` / `STORED_DM_MESSAGES_PER_CONV_MAX`；非法条目逐条丢弃，不整体失败。
- **`site.ts` 降级空实现**：所有读函数返回空页 / `null` / `{ normal: 0, requests: 0 }` / `'everyone'`；写函数（`sendDirectMessage`、`ignoreDirectRequest`、`deleteDirectConversation`、`setDmRequestPolicy`）均 reject `DataError('当前站点模式暂不支持私信', 'not_implemented')`（`markDirectConversationRead` 返回全 0），绝不读写 `localStorage`。

### 35.5 本机持久化、轮询与界面约定（frontend）

- **`src/app/storage.ts`**：新增全局键 `gs.dm`（仅 `local` / `fallback` 模式读写，恢复顺序列在 `accounts` 与 `follows` 之后）。在发送私信、标已读、忽略、删除、拉黑、修改隐私策略与轮询结果落地时去抖保存。
- **未读轮询与主导航红点**：外壳轮询 `getDmUnread(visitorId)`（15s + 重新可见 + `localWrites` 立即刷新）；底部「消息」标签与侧栏徽标展示 `notificationUnread.total + dmUnread.normal`（陌生人消息请求 `dmUnread.requests` **绝不**计入主导航红点）。
- **`/messages` 三分段**：顶部分段更新为 `私信 | 互动通知 | 接头房间`（`?tab=dm|notifications|rooms`）；无 `?tab` 参数时的缺省落地规则：有进行中（未只读）接头房间 → `rooms`；否则若 `dmUnread.normal > 0` → `dm`；否则 → `notifications`（与已有通知/房间 E2E 兼容）。「私信」分段按钮带 `dmUnread.normal` 未读徽标。
- **「私信」列表面板（`?tab=dm` 与 `?tab=dm&box=requests`）**：
  - 顶部放置「消息请求」入口行：有待处理请求时显示中性数字提醒（如 `N 条请求`），无请求时亦或轻量占位/隐去视设计而定，点击切换请求列表（可返回正常私信）；
  - 每行展示对方头像、昵称、关系徽章（互关/搭子）、最后一条消息摘要、时间、本会话未读数；发出的待回复请求带轻量「待回复」状态标注；支持忽略（请求列表）与删除；
  - 游客态显示「升级正式账号即可收发私信」内联引导卡（不跳走，可直接打开认证抽屉）。
- **对话详情页 `/dm/:conversationId` 与 `/dm/peer/:targetId`**：
  - `AppShell` 将 `/dm/*` 视为与 `/meet/*` 同类的对话页：手机端隐藏底部标签栏与悬浮发起钮，输入区贴底留安全区；侧栏「消息」保持当前高亮。
  - 每 5 秒轮询最新消息（隐藏时暂停、回前台补拉），打开即调 `markDirectConversationRead`。
  - 对方为陌生人未回复时：收件人视角顶部提示「消息请求 · 回复后即可开始正常私信」并提供「忽略 / 删除 / 举报 / 拉黑」操作；发件人已发 1 条待回复时，输入框锁定并明确展示「等待对方回复后才能继续发送」；首条请求输入态提示「陌生人可先发 1 条消息请求（≤200 字，暂不支持链接或联系方式）」。
  - 顶部右上「更多」菜单支持删除会话、举报最后一条消息（或进入消息级举报）与拉黑（拉黑确认后立即回 `/messages?tab=dm` 並刷新全站状态）。
- **`/u/:sliceId` 个人主页入口**：非本人、非演示、存在可用账号时展示「私信」按钮；正式账号用户点击后若已有会话优先跳 `/dm/:conversationId`，否则跳 `/dm/peer/:visitorId`；游客点击拉起认证引导或打开登录抽屉提示升级。

---

## 36. V1.1-4 隐私与安全中心与用户昵称搜索契约（2026-11-25，负责人）

> 范围：`local` 内存实现 + 本机持久化 + 「我的 → 隐私与安全」(`/me/privacy`) + 「我的 → 找人」升级为「按昵称或引力号找人」 + 隐藏关注/粉丝列表表现 + `V1.1-2`/`V1.1-3` 遗留收口；`site.ts` 安全降级（零 `localStorage`）。
> **不做**：广场帖子/话题搜索与附近信号筛选（`V1.1-5`）、独立后端落库（`V1.2-4`）、解除拉黑后自动恢复已清空关系/私信/旧通知、实名与法律合规页（`V1.3-1`/`V1.3-3`）。

### 36.1 常量与类型（`src/data/store.ts` 定义，经 `src/data/index.ts` 导出）

```ts
export const BLOCKED_USERS_PAGE_SIZE = 30
export const BLOCKED_USERS_LIMIT_MAX = 100
export const USER_SEARCH_QUERY_MAX = 20
export const USER_SEARCH_PAGE_SIZE = 20
export const USER_SEARCH_LIMIT_MAX = 50
export const USER_SEARCH_MINUTE_LIMIT = 20
export const USER_SEARCH_WINDOW_MS = 60_000

/** 用户隐私开关（默认值全 false；仅含两个布尔字段，不含任何坐标或凭证） */
export interface PrivacySettings {
  hideFollowLists: boolean
  hideFromNicknameSearch: boolean
}

export type PrivacySettingsPatch = Partial<PrivacySettings>

export interface BlockedUserView {
  user: VisitorPublic
  bio: string
  isRegistered: boolean
  blockedAt: string
}

export interface BlockedUserPage {
  items: BlockedUserView[]
  nextCursor: string | null
  total: number
}

export interface UserSearchHit {
  user: VisitorPublic
  bio: string
  isRegistered: boolean
  relation: SocialRelation
}

export interface UserSearchPage {
  items: UserSearchHit[]
  nextCursor: string | null
}
```

- **既有视图扩展**：
  - `UserProfileView` 新增 `followListsHidden: boolean`：`isMe === true` 时恒为 `false`；查看他人主页且对方开启 `hideFollowLists` 时为 `true`。
  - `FollowPage` 新增可选字段 `hidden?: boolean`：**仅**在 `targetVisitorId !== viewerId && !isBlocked(viewerId, targetVisitorId) && target 开启 hideFollowLists` 时返回 `{ items: [], nextCursor: null, total: 0, hidden: true }`；本人、公开列表、不存在或拉黑拦截时均不设置该字段（兼容已有单测并防止通过 `hidden` 差异探测拉黑状态）。
- **红线编译守卫**：`PrivacySettings`、`BlockedUserView`、`BlockedUserPage`、`UserSearchHit`、`UserSearchPage`、`UserProfileView`、`FollowPage` 全部在 `ViewsContainNoCoordinates` 与 `ViewsContainNoRawCredentials` 中校验。

### 36.2 函数契约（同步进 `DataStore` / `DataApi` / `createLocalApi` / `src/data/index.ts` / `withDemoPartner` / `site.ts`，总方法数 72 → 77）

| 函数 | 行为与权限 | 典型错误 |
| --- | --- | --- |
| `unblock(visitorId, targetVisitorId)` | 校验 `requirePostVisitor(visitorId)`（含冷静期结算）与非空字符串 `targetVisitorId`（否则 `invalid_input` `用户标识有误`）；仅删除 `visitorId → targetVisitorId` 单向拉黑记录（幂等）；**绝不**删除对方拉黑我的记录，**绝不**自动恢复此前已清零的关注、粉丝、互关、搭子、私信或历史通知 | `unauthorized`、`invalid_input` |
| `listBlockedUsers(viewerId, options?)` | 校验 `requirePostVisitor(viewerId)`；只返回 `blockerId === viewerId` 的拉黑记录（绝不暴露「谁拉黑了我」）；按 `blockedAt DESC, id ASC` 游标分页（默认 `BLOCKED_USERS_PAGE_SIZE`，上限 `BLOCKED_USERS_LIMIT_MAX`）；若被拉黑的演示访客已被 `prune`，用 `fallbackPublic(blockedId)` 保留可解除行 | `unauthorized`、`invalid_input` |
| `getPrivacySettings(viewerId)` | 校验 `requirePostVisitor(viewerId)`；返回完整 `PrivacySettings`（默认 `{ hideFollowLists: false, hideFromNicknameSearch: false }`） | `unauthorized` |
| `setPrivacySettings(viewerId, patch)` | 校验 `requirePostVisitor(viewerId)`；演示访客或注销冷静期拒绝（`forbidden`）；真实正式账号与非演示游客均可设置；`patch` 只接受 `hideFollowLists` / `hideFromNicknameSearch` 布尔值，多余键、非对象或非布尔值抛 `invalid_input`（`无效的隐私设置`）；返回最新完整设置 | `unauthorized`、`forbidden`、`invalid_input` |
| `searchUsers(viewerId, query, options?)` | 校验 `requirePostVisitor(viewerId)`；对 `query` 剥离 `STRIPPED_CHARS` 并规整连续空白与首尾空白：空串 → `invalid_input`（`请输入昵称或引力号`）、超过 `USER_SEARCH_QUERY_MAX`（20）字 → `invalid_input`（`搜索词最多 20 字`）；60 秒滚动窗口每 `viewerId` 最多 `USER_SEARCH_MINUTE_LIMIT`（20）次（非 `invalid_input` 校验后扣减，超限抛 `rate_limited` `搜索太频繁了，稍后再试`）；若匹配 `/^(XL\|GS)\d{8}$/i` 则按大写引力号精确匹配活跃正式账号（**不受 `hideFromNicknameSearch` 限制**）；否则按昵称不区分大小写子串匹配，排除本人、任一方向拉黑、注销冷静期/已删账号及开启 `hideFromNicknameSearch` 的用户；排序：精确 > 前缀 > 子串，同档内非演示优先、正式账号优先、`createdAt DESC, id ASC`；不透明游标分页（默认 `USER_SEARCH_PAGE_SIZE`，上限 `USER_SEARCH_LIMIT_MAX`） | `unauthorized`、`invalid_input`、`rate_limited` |

- **隐私策略联动**：
  - `getUserProfile`：若 `target.id !== viewerId` 且目标开启 `hideFollowLists`，`followListsHidden` 为 `true`，`counts` 仍照常返回三项真实数字（仅隐藏具体名单）；若为本人，`followListsHidden` 恒为 `false`。
  - `listFollows`：若 `targetVisitorId !== viewerId`、双方未拉黑、目标存在且开启 `hideFollowLists`，返回 `{ items: [], nextCursor: null, total: 0, hidden: true }`。
  - 陌生人消息请求权限复用 §35.4 `getDmRequestPolicy` / `setDmRequestPolicy`（默认 `'everyone'`，仅正式账号且非冷静期可改）。

### 36.3 持久化、生命周期与遗留修复

- **内存持久化接口**：`MemoryStorePrivacy` → `exportPrivacySettings(visitorId): PrivacySettings`、`importPrivacySettings(visitorId, settings): boolean`；`src/data/index.ts` 导出 `exportLocalPrivacySettings(visitorId)` 与 `restoreLocalPrivacySettings(visitorId, raw)`：校验访客存在且非演示、只读取布尔键、忽略非法输入。
- **生命周期清理**：
  - `mergeGuestIntoAccount(guestId, targetId)`：隐私开关按逻辑或继承（`target || guest`），随后清理 `guestId` 隐私设置与搜索频控；同时对合并进来的关注与搭子对端调用 `promoteTrustedDmBetween`（修 `code-v1.1-3` L-4）。
  - `purgeDeletedAccount(targetId)` 与 `prune`：同步删除 `privacySettings` 与 `userSearchRateEvents`。
- **遗留数据层修复**：
  - `importNotifications`（`code-v1.1-2` L-2）：导入非 `conversion` 通知时过滤掉与 `recipientId` 存在任一方向拉黑的 `actorIds`，过滤后为空则丢弃该条通知（`conversion` 按 §34.3 继续豁免）。
  - `importDirectMessages`（`code-v1.1-3` L-4）：`status === 'request'` 时强校验 `m.isRequest === true`；并保持本机与 `dmFilter.ts` 对 M-1 / M-2 的修正同步。
- **`site.ts` 降级空实现**：`listBlockedUsers` 返回 `{ items: [], nextCursor: null, total: 0 }`、`getPrivacySettings` 返回全 `false`、`searchUsers` 返回 `{ items: [], nextCursor: null }`；`unblock` 与 `setPrivacySettings` 均 reject `DataError('当前站点模式暂不支持此隐私设置', 'not_implemented')`，绝不读写 `localStorage`。

### 36.4 本机持久化与界面约定（frontend）

- **`src/app/storage.ts`**：新增前缀 `gs.privacy.<visitorId>`（仅 `local` / `fallback` 模式读写，写入 `hideFollowLists` 与 `hideFromNicknameSearch` 两个布尔字段；在 `clearVisitorArtifacts` 中一并清理）。
- **`src/app/plaza/localPosts.ts`**：保证 `restore(visitorId)` 中 `restoreLocalSession` 在 `restoreNotificationsFor` 之前执行；恢复阶段同时为 `visitorId` 与 `gs.accounts` 全部账号恢复 `gs.privacy.*`（保证同机多账号切换时隐私开关生效）；导出 `persistPrivacySettings(visitorId)` 并在 `migrateLocalVisitorData` 迁移后落盘。
- **「我的 → 隐私与安全」（`/me/privacy`）**：从「我的」入口（`me-privacy-entry`）进入；依次包含「谁能给我发消息请求」（三档单选 + 游客/冷静期提示）、「主页与搜索隐私」（隐藏关注和粉丝列表、不允许通过昵称搜到我）、「黑名单」（已拉黑用户列表、分页加载与二次确认解除拉黑，明确提示已清空关系与私信不会自动恢复）。
- **「我的 → 找人」（`FindBySliceId`）**：升级为「按昵称或引力号找人」：匹配 `/^(XL|GS)\d{8}$/i` 仍精确跳 `/u/<大写>`；否则调 `data.searchUsers` 在卡片内展示匹配列表并支持分页加载与直达 `/u/:sliceId`。
- **个人主页与关注列表隐藏态**：他人开启隐藏时，`UserProfilePage` 保留三项计数数字但不可点击并提示「对方已隐藏关注和粉丝列表」；`FollowListPage` 展示中性空态「对方已隐藏关注和粉丝列表」。
- **拉黑文案**：`local` 模式下 `SafetySheet` 更新为「后续可在『我的 → 隐私与安全』中解除」；`site` 模式维持「目前不能撤销」。同步收口 `reviews/code-v1.1-3.md` L-1~L-3 与 `reviews/design-v1.1-3.md` M-1 / L-1~L-4。

## 37. V1.1-5 搜索契约：广场帖子搜索、统一搜索页、附近信号档内筛选与本机搜索历史（2026-11-25，负责人）

> 范围：`local` 内存实现新增 `searchPosts`；统一搜索页 `/search`（综合 / 帖子 / 用户，用户栏复用 §36 `searchUsers`）；附近页在**当前已返回列表内**按关键词筛选；本机搜索历史；`V1.1-3` / `V1.1-4` 遗留收口。`site.ts` 只做空结果降级。
> **不做**：全城或全网信号搜索、新增任何信号查询接口；服务端全文索引与中文分词（`V1.2-4`）；热搜、联想词、搜索推荐；搜评论；自由 `#标签` 字段（补选话题放 `V1.1-6`）；按性别 / 年龄筛人。

### 37.1 常量与类型（`src/data/store.ts` 定义，经 `src/data/index.ts` 导出）

```ts
export const POST_SEARCH_QUERY_MAX = 20      // 与 USER_SEARCH_QUERY_MAX 一致，按码点计
export const POST_SEARCH_TERMS_MAX = 5       // 空格分出的关键词最多取前 5 个（去重后），其余忽略
export const POST_SEARCH_PAGE_SIZE = 20
export const POST_SEARCH_LIMIT_MAX = 50
export const POST_SEARCH_MINUTE_LIMIT = 20   // 与用户搜索分开计数
export const POST_SEARCH_WINDOW_MS = 60_000

export type PostSearchSort = 'relevance' | 'latest'

export interface PostSearchOptions extends PageOptions {
  /** 只看某个切片（「话题」= 现有切片）；null / 缺省 = 全部 */
  slice?: SliceKey | null
  /** 缺省 'relevance' */
  sort?: PostSearchSort
}

export interface PostSearchPage {
  items: PostView[]
  nextCursor: string | null
}
```

- **平台无关的文本工具**（`src/lib/searchText.ts`，零 DOM，`searchPosts` 与附近页筛选共用同一口径）：
  - `normalizeSearchQuery(raw: string): string`：去掉 `STRIPPED_CHARS`（零宽、方向控制等不可见字符；可从 `store.ts` 移到 `src/lib` 共用，行为不变）→ 连续空白压成一个空格 → 去首尾空白。
  - `searchTerms(normalized: string): string[]`：按空格切分 → `toLowerCase()` → 去重 → 取前 `POST_SEARCH_TERMS_MAX` 个。
  - `matchesAllTerms(haystack: string, terms: string[]): boolean`：`haystack` 同样去 `STRIPPED_CHARS` 并 `toLowerCase()` 后，**每个**词都是子串才算命中（AND）；`terms` 为空返回 `true`。
- **红线编译守卫**：`PostSearchPage`、`PostSearchOptions` 加入 `ViewsContainNoCoordinates` 与 `ViewsContainNoRawCredentials`。

### 37.2 函数契约（同步进 `DataStore` / `DataApi` / `createLocalApi` / `src/data/index.ts` / `withDemoPartner` / `site.ts`，总方法数 77 → 78）

| 函数 | 行为与权限 | 典型错误 |
| --- | --- | --- |
| `searchPosts(viewerId, query, options?)` | ① 校验 `requirePostVisitor(viewerId)`。② `query` 非字符串、`normalizeSearchQuery` 后为空或判空（`bareText`）为空 → `invalid_input`（`请输入关键词`）；超过 `POST_SEARCH_QUERY_MAX` → `invalid_input`（`搜索词最多 20 字`）；`options.slice` 不是合法切片也不是 null、`options.sort` 不是两值之一 → `invalid_input`（`无效的搜索条件`）。③ **游标绑定查询**：游标为不透明串，内含规范化查询键（小写化的词序列 + slice + sort）与排序位置；解析失败或与本次查询键不符 → `invalid_input`（`搜索条件已变化，请重新搜索`）。④ **频控**：只有**首页**（`cursor` 缺省或 null）扣次，60 秒滚动窗口每 `viewerId` 最多 `POST_SEARCH_MINUTE_LIMIT` 次，独立的 `postSearchRateEvents` 桶，超限 → `rate_limited`（`搜索太频繁了，稍后再试`）；校验失败不扣次。⑤ **候选集**：全部城市、不分「发现 / 同城 / 关注」；先过 `canSeePost(post, viewerId)`（本人恒可见；任一方向拉黑、本人举报过、达到自动隐藏举报数均不可见），再排除作者账号状态不是 `guest` / `active` 的帖子（注销冷静期、已删；**作者是本人时不排除**）；有 `slice` 时只留同切片。⑥ **匹配**：`haystack = (title ?? '') + '\n' + text`，`matchesAllTerms` 命中才入选。⑦ **排序**：`relevance` 先按档位——0 = 所有词都在标题里命中，1 = 至少一个词在标题里命中，2 = 只在正文命中——同档 `createdAt DESC, id ASC`；`latest` 直接 `createdAt DESC, id ASC`。⑧ 分页默认 `POST_SEARCH_PAGE_SIZE`，上限 `POST_SEARCH_LIMIT_MAX`；返回 `postView(post, viewerId)`（演示帖照常返回，`isDemo: true`）。⑨ 无副作用：不发通知、不改可见性、不记录或打印搜索词 | `unauthorized`、`invalid_input`、`rate_limited` |

- **分页口径**：`limit` 与其他分页接口共用 `pageLimit`：0、负数、小数夹到 `[1, POST_SEARCH_LIMIT_MAX]`，`NaN` / `Infinity` / 非数字抛 `invalid_input` 且不扣次；`options` 不是对象按 `{}` 处理；作者无账号记录的演示访客帖视为可见（与 `searchUsers` 一致）。
- **生命周期**：`mergeGuestIntoAccount` 合并后删除 `guestId` 的 `postSearchRateEvents`；`purgeDeletedAccount` 与 `prune` 同步删除。频控只在内存，不落盘。
- **`site.ts` 降级**：`searchPosts` 返回 `{ items: [], nextCursor: null }`，绝不读写 `localStorage`。
- **`withDemoPartner`**：直接透传。

### 37.3 附近信号档内筛选（frontend，不新增数据接口）

- 只对附近页**当前这一次查询已返回**的 `NearbySignal[]` 做前端过滤：用 `normalizeSearchQuery` + `searchTerms` + `matchesAllTerms` 匹配信号的 `note`；**不**改变原点、半径或切片，**不**发起新查询，**不**新增任何数据接口。
- 现有四档（500m / 2km / 5km / 同城 50km）都可用：只是在已经能看到的结果里再筛，不会多暴露任何信息。
- 轮询刷新后对新列表重新套用同一筛选词；换切片 / 半径时保留筛选词并对新结果重新过滤；离开页面即丢弃。
- 筛选词**只存在组件状态里**：不写搜索历史、不写 `localStorage` / IndexedDB / URL。
- 无匹配时显示中性空态（例如「当前范围内没有匹配的信号」+「清除筛选」）。

### 37.4 统一搜索页与本机搜索历史（frontend）

- **入口与路由**：广场顶栏放大镜（`plaza-search-entry`）→ `/search?q=<词>&tab=all|posts|users`（缺省 `all`）。「我的 → 找人」保持 §36.4 不变，不写搜索历史。
- **触发时机**：只在提交时搜索（回车或「搜索」按钮），**不随输入逐字发请求**；切换 tab、切片、排序或「加载更多」才发后续请求。
- **三栏**：
  - 「综合」：用户前 3 条（有更多时显示「查看全部用户」跳到「用户」栏）+ 帖子首页。一次提交会各扣一次帖子和用户的频控。
  - 「帖子」：切片胶囊筛选 + 「相关 / 最新」切换 + 加载更多；结果卡片里的演示帖保持「演示」标记。
  - 「用户」：复用 `searchUsers` 结果样式与分页。
- **错误态**：`invalid_input` 在输入框下方内联提示；`rate_limited` 显示「搜索太频繁了，稍后再试」且保留已有结果；`site` 模式空结果显示中性空态。
- **搜索历史**（`src/app/storage.ts`）：
  - 键 `gs.searchHistory.<visitorId>`，按账号隔离，同机切换账号互相看不到；值为 JSON 数组 `{ q: string; at: string }[]`（`at` 为 ISO 时间），最新在前，最多 10 条。
  - 只记 `/search` 页**首页成功返回**的规范化搜索词（校验失败、`rate_limited` 不记）；不区分大小写去重并移到最前。
  - 只存搜索词与时间：**不存坐标、切片 tab 状态、结果或任何凭证**；附近页筛选词与「找人」不写入。
  - 输入框为空时展示历史：点一条直接重新搜索；支持单条删除与「清空」（不弹二次确认）。
  - `clearVisitorArtifacts(visitorId)`（含注销）一并清理；游客登录已有账号时**不**合并游客的历史（直接丢弃）；读到损坏数据按空处理并覆盖。

---

## 38. V1.1-6 草稿箱、限时编辑与创作者足迹契约（2026-11-25，负责人）

> 用户拍板见 `docs/DECISIONS.md` 2026-11-25「V1.1-6 开工对齐」条。范围：本机草稿箱（前端存储，不进 `DataApi`）；`editPost` 限时编辑；`recordPostView` 浏览数（仅作者可见）；`PostView.meetCount`「促成 N 次线下局」（所有人可见）；`getMyFootprint` 组局足迹与 6 枚轻量成就；成就解锁发站内「系统」通知 + 用户主动开启的本机系统横幅。`DataApi` 78 → 81 方法。
> **不做**：云端草稿（`V1.2-3`）、定时发布、公开编辑历史、编辑图片 / 视频 / 比例 / 地点、「谁看过我」、排行 / 积分 / 连续签到、推荐排序、离线推送（`V1.2-5` / `V2.0-2`）、足迹公开或分享卡；`site.ts` 只做降级。
> **负责人细化（开工对齐后定，不改用户口径）**：① 足迹列表沿用 §18.8「碰面记录」口径（和谁、哪个切片、哪天，**不显示地标**），由本轮持久化的碰面记录驱动并**取代**原来只靠内存房间算的「碰面记录」区块，不再出现地点名；② 接头房间与消息本身不落盘（§31），所以新增「碰面记录」实体在 `met` 首次成立时写入并持久化；③ 演示碰面（任一方或信号为演示）只在内存、带「演示」，计入足迹与统计、可解锁**演示成就**（带「演示」、不落盘、刷新即消失），真实成就只由真实碰面解锁且持久化；帖子 `meetCount` 只计真实碰面（同 `signalCount` 口径）；④ 自然月按固定 `UTC+8`（中国城市产品，无夏令时）计算，数据层平台无关、与 V1.2 服务端一致。

### 38.1 常量与类型（`src/data/store.ts` 定义，经 `src/data/index.ts` 导出）

```ts
export const POST_EDIT_WINDOW_MS = 24 * 60 * 60_000   // 发帖后 24 小时内可编辑
export const POST_EDIT_MAX = 5                         // 窗口内最多编辑 5 次
export const POST_VIEW_DEDUPE_MS = 24 * 60 * 60_000    // 同人同帖 24 小时内只计 1 次
export const STORED_POST_VIEWS_MAX = 500               // 每位查看者本机去重记录上限（只需保留 24h 内的）
export const FOOTPRINT_RECENT_MAX = 50                 // 足迹列表最近 50 次
export const STORED_MEETUPS_MAX = 200                  // 每位访客本机持久化的真实碰面记录上限
export const FOOTPRINT_MONTH_OFFSET_MINUTES = 480      // 自然月按 UTC+8 计算
export const DRAFTS_MAX = 20                           // 每个账号本机草稿上限（frontend 使用，同在 store.ts 导出）

export type AchievementKey =
  | 'first-meet'    // 首次碰面
  | 'first-buddy'   // 首个搭子
  | 'new-slice'     // 解锁新切片：碰面过的不同切片数首次达到 2
  | 'month-3'       // 首次单月（UTC+8 自然月）组局达到 3 次
  | 'month-5'       // 首次单月组局达到 5 次
  | 'post-meet'     // 我的帖子首次促成线下局
export const ACHIEVEMENT_KEYS: readonly AchievementKey[] = ['first-meet', 'first-buddy', 'new-slice', 'month-3', 'month-5', 'post-meet']

/** editPost 的补丁：只能改这三项；缺省 = 不改。title: null 表示清空标题 */
export interface EditPostInput {
  title?: string | null
  text?: string
  slice?: SliceKey | null
}

/** 足迹里的一次碰面（只给本人看）；不含地点、坐标、信号 id */
export interface FootprintItem {
  /** 碰面记录 id（= 房间 id，仅作 key） */
  id: string
  slice: SliceKey
  /** met 首次成立的时刻；界面只显示到「天」 */
  metAt: string
  /** 对方；对方已注销 / 不可见时为 null（界面写「已不可见的用户」） */
  peer: VisitorPublic | null
  isBuddy: boolean
  isDemo: boolean
}

export interface AchievementView {
  key: AchievementKey
  /** null = 未解锁 */
  unlockedAt: string | null
  /** 仅由演示碰面 / 演示搭子解锁（不落盘）；真实解锁后为 false */
  isDemo: boolean
}

export interface FootprintView {
  /** 累计碰面次数（含演示，演示刷新后消失） */
  totalMeets: number
  /** 本月（UTC+8 自然月）碰面次数 */
  monthMeets: number
  /** 碰面过的切片，按 SLICE 预设顺序；界面显示 k/6 */
  slices: SliceKey[]
  /** 当前搭子数（与 listBuddies 一致） */
  buddyCount: number
  /** metAt DESC, id ASC，≤ FOOTPRINT_RECENT_MAX */
  recent: FootprintItem[]
  /** 恒为 6 项，按 ACHIEVEMENT_KEYS 顺序 */
  achievements: AchievementView[]
}

/** 本机持久化的真实碰面记录（`gs.footprint.<visitorId>`）；不含地点、坐标、消息文本 */
export interface StoredMeetup {
  id: string            // 房间 id
  signalId: string
  slice: SliceKey
  initiatorId: string
  responderId: string
  sourcePostId: string | null
  metAt: string
}
export interface StoredAchievement { key: AchievementKey; unlockedAt: string }
export interface StoredFootprintState { meetups: StoredMeetup[]; achievements: StoredAchievement[] }
```

- **`PostView` 新增字段**：
  - `editedAt: string | null`：最后一次编辑时刻；从未编辑为 `null`。所有查看者可见（界面标「已编辑」）。
  - `editableUntil: string | null`：**只对作者本人**给出 `createdAt + POST_EDIT_WINDOW_MS`，且仅当仍在窗口内、编辑次数未用完、非演示帖、作者账号状态为 `guest` / `active` 时；其余一律 `null`。
  - `editsLeft: number | null`：同上条件下给 `POST_EDIT_MAX - editCount`；其余 `null`。
  - `viewCount: number | null`：**只对作者本人**给出（演示帖为预置值 + 真实浏览）；他人一律 `null`。
  - `meetCount: number`：预置值（演示帖）+ 经该帖转出的**真实**信号所开房间中真实碰面记录数（按房间去重，信号结束后仍计）；所有人可见。
- **`StoredPost` 新增可选字段**（旧记录缺省兼容）：`title`（若尚未包含）、`editedAt?: string | null`、`editCount?: number`（0–`POST_EDIT_MAX` 整数）、`viewCount?: number`（非负整数，≤ 10^7）。`restoreLocalPosts` 校验：非法值按缺省处理，不丢整条帖子。
- **演示帖预置**：`src/demo/posts.ts` 每条新增 `viewCount`（几十到几千）与 `meetCount`（0–3，至少 2 条非 0），与 `signalCount` 同理。
- **红线编译守卫**：`FootprintView`、`FootprintItem`、`AchievementView`、`StoredMeetup`、`StoredFootprintState`、`EditPostInput` 加入 `ViewsContainNoCoordinates` 与 `ViewsContainNoRawCredentials`。

### 38.2 函数契约（同步进 `DataStore` / `DataApi` / `createLocalApi` / `src/data/index.ts` / `withDemoPartner` / `site.ts`，总方法数 78 → 81）

| 函数 | 行为与权限 | 典型错误 |
| --- | --- | --- |
| `editPost(viewerId, postId, patch)` | ① `requirePostVisitor(viewerId)`。② 帖子不存在或 `canSeePost` 为假 → `not_found`（`帖子不存在或已删除`）。③ 不是作者、演示帖、作者账号状态不是 `guest` / `active` → `forbidden`（`只能编辑自己的帖子`）。④ 已超过 `createdAt + POST_EDIT_WINDOW_MS` → `conflict`（`发布超过 24 小时，不能再编辑`）；`editCount >= POST_EDIT_MAX` → `conflict`（`最多编辑 5 次`）。⑤ `patch` 不是对象、含三键以外的键、键值类型不对 → `invalid_input`（`编辑内容不正确`）；三键都缺省或与现值完全相同 → 直接返回当前视图，**不计次、不改 `editedAt`**。⑥ 合并后的帖子按 `createPost` **同一套**结构校验（标题 ≤ `POST_TITLE_MAX`、正文 ≤ `POST_TEXT_MAX`、纯文字帖正文不能为空、`STRIPPED_CHARS` 与规整口径一致）与敏感词校验（命中带 `field: 'title' \| 'text'`），失败不计次。⑦ 成功：写入新值，`editCount += 1`，`editedAt = now`，返回 `postView(post, viewerId)`。⑧ 不改图片 / 视频 / 比例 / 地点 / `createdAt`；同感、收藏、评论、举报计数、转换记录与已发出信号一律不动；**不产生任何通知**；之后 `searchPosts` 立即按新内容匹配。⑨ 不占发帖频控 | `unauthorized`、`not_found`、`forbidden`、`conflict`、`invalid_input` |
| `recordPostView(viewerId, postId)` | ① `requirePostVisitor(viewerId)`。② 帖子不存在或对 `viewerId` 不可见 → **静默返回**（不抛错、不泄露原因）。③ 查看者是作者本人 → 不计。④ 同一 `(viewerId, postId)` 在 `POST_VIEW_DEDUPE_MS` 内已计过 → 不计。⑤ 否则 `post.viewCount += 1` 并记录 `(viewerId, postId, at)`。返回 `void`。无频控（去重即节流）；不产生通知；**绝不**提供按帖子列出查看者的任何接口或视图 | `unauthorized` |
| `getMyFootprint(viewerId)` | `requirePostVisitor(viewerId)`；只返回本人数据（不接受他人 id 参数）。`recent` 与统计来自本人参与的碰面记录（真实持久化 + 内存演示），排除与本人任一方向拉黑的对方的记录（拉黑时已删，读时兜底）；`peer` 按 `VisitorPublic` 给出，对方已删除 / 冷静期 / 不可见为 `null`。`achievements` 恒 6 项：真实解锁优先，否则演示解锁（`isDemo: true`），否则 `unlockedAt: null` | `unauthorized` |

- **碰面记录写入（内部，不新增写入 API）**：`sendMeetMessage`（及演示伙伴发消息）成功后，若该房间 `isMet` 由假变真（双方各发过 ≥1 条），写入一条碰面记录（`id` = 房间 id，已存在则跳过）：`slice` 取信号切片，`sourcePostId` 取信号的 `sourcePostId`（只在真实信号、真实双方时保留）。任一方或信号为演示 → 记为演示记录（只在内存）。
- **成就评估（内部）**：
  - 写入碰面记录后，对**双方中的真实访客**评估 `first-meet`、`new-slice`、`month-3`、`month-5`（月份按 `UTC+8` 取 `metAt` 所在自然月）；该碰面带真实 `sourcePostId` 且帖子作者是真实访客、帖子未删除 → 对作者评估 `post-meet`（作者是碰面一方时同样适用）。
  - `wishBuddy` 使搭子成立后，对双方真实访客评估 `first-buddy`。
  - **真实**碰面 / 真实搭子解锁真实成就；只有演示参与时解锁演示成就（同一 key 已有真实或演示解锁则不再重复）。真实成就一旦解锁**永不撤销**（拉黑、解除搭子、删帖都不撤）；演示成就随 `prune` 与刷新消失。
- **统计口径**：`totalMeets` / `monthMeets` / `slices` 由当前存在的碰面记录现算（拉黑或对方注销删除记录后数字会降，成就不撤）。
- **清理联动**：`block(A, B)` 删除 A、B 之间的全部碰面记录（真实与演示）；`purgeDeletedAccount` 删除该账号参与的碰面记录、本人成就与浏览去重记录，其帖子随帖子删除；`deletePost` 不删碰面记录，只让其 `sourcePostId` 读成无效（不再计入任何 `meetCount`）；`mergeGuestIntoAccount` 把游客的碰面记录、成就（同 key 取较早）、浏览去重记录迁到账号（迁移后自己与自己的记录丢弃）；`prune` 删除演示碰面记录与演示成就（及其通知）。
- **内存实现专属能力**：`MemoryStoreFootprint` → `exportFootprint(visitorId): StoredFootprintState`（本人参与的**真实**碰面记录最新 `STORED_MEETUPS_MAX` 条 + 真实成就）、`importFootprint(visitorId, state)`；`MemoryStorePostViews` → `exportPostViews(viewerId)` / `importPostViews(viewerId, records)`（只导出 24h 内、≤ `STORED_POST_VIEWS_MAX`）。`src/data/index.ts` 导出 `exportLocalFootprint` / `restoreLocalFootprint(visitorId, raw)`、`exportLocalPostViews` / `restoreLocalPostViews(viewerId, raw)`：先截断（最多扫 2000 条）再逐条校验（ID 格式、切片枚举、严格 ISO、不晚于未来 24h、`initiatorId` / `responderId` 必须有一方是该访客、成就 key 枚举且去重），非法条目逐条丢弃，访客不在本机返回 `false`，否则返回 `true`；碰面记录按 `id` 幂等导入（多个本机账号各存一份同一房间时只保留一条）。
- **`site.ts` 降级**：`editPost` → `DataError('not_implemented')`（界面不显示编辑入口：站点模式 `editableUntil` 恒 `null`）；`recordPostView` 静默返回；`getMyFootprint` 返回全 0、空列表、6 项未解锁；站点帖子 `viewCount: null`、`meetCount: 0`、`editedAt: null`、`editableUntil: null`、`editsLeft: null`。绝不读写 `localStorage`。
- **`withDemoPartner`**：三个新方法透传；演示伙伴在接头房间里回消息使房间 `met` 时，同样走上述碰面记录与演示成就逻辑（由 store 内部完成，不在 partner 里另写）。

### 38.3 成就通知（扩展 §34，`NotificationKind` 新增 `'achievement'`）

- **类型增量**：
  - `NotificationKind` 增加 `'achievement'`；`NotificationGroup` 增加 `'system'`；`NOTIFICATION_GROUP_OF.achievement = 'system'`；`NotificationFilter` **增加 `'system'`**（「全部」照常含成就）。
  - `NotificationUnread` 增加 `system: number`（`total` = 五组之和）；`NotificationSettings` 增加 `system` 键（默认 `false`）；`setNotificationSettings` 的 `patch` 接受五个键。
  - `NotificationView` 增加 `achievement: AchievementKey | null`（仅 `achievement` 类非 null）；该类 `actors: []`、`actorCount: 0`、`post: null`（`post-meet` 也不带帖子，避免推断是谁促成）、`comment` / `replyTarget` / `signal` / `relation` 为 `null`；`isDemo` = 演示成就。
  - `StoredNotification` 增加可选 `achievement?: AchievementKey | null`（旧记录缺省为 `null`）；`restoreLocalNotifications` 校验 key 枚举，`kind === 'achievement'` 而 key 非法 → 丢弃该条；旧 `settings` 缺 `system` 键按 `false` 补齐。
- **产生**：成就解锁（真实或演示）的同一时刻给该访客写一条 `achievement` 通知，`read: false`；同一访客同一 key 的真实通知终生一条，演示通知在内存中同样只一条。收件人为演示访客时不产生。
- **清理**：`achievement` 不参与按 actor 的 `block` / 注销 / 合并清理（无 actor）；`purgeDeletedAccount` 随收件人清掉；`mergeGuestIntoAccount` 迁移时同 key 去重保留较早；**演示成就通知不导出**（`exportNotifications` 跳过），`prune` 时删除。
- **读时可见性**：`achievement` 恒可见（不依赖任何帖子、人、信号）。
- **`site.ts`**：`unread.system = 0`，设置 `system: false`。

### 38.4 草稿箱（frontend，`src/app/`，不进 `DataApi`）

- **存储**：IndexedDB（沿用帖子图片 / 视频的库，新 object store `drafts`），按 `visitorId` 隔离；记录 `{ id, visitorId, title, text, slice, cityId, placeId, aspect, images: 引用 key[], video: 引用 | null, createdAt, updatedAt }`；图片、视频、封面帧用 `ArrayBuffer + mimeType`（WebKit 不存 `Blob`），**只存内置城市 / 地点 id，绝不存坐标**；存前裁剪产物已是去元数据后的压缩文件（与发布同一条管线）。
- **上限**：每账号 `DRAFTS_MAX = 20`，不自动过期；已满时新存失败并提示「草稿箱满了，先删几篇」；配额写入失败 → 整篇不存（已写部分清掉），提示「本机空间不够，草稿没存下」，发帖抽屉内容保留。IndexedDB 不可用（无痕窗口）→ 不提供草稿箱，入口隐藏并在发帖抽屉给一句说明。
- **保存时机**：关闭发帖抽屉（下滑 / 遮罩 / 收起）且有内容（标题、正文、图片、视频任一）时自动存为草稿（续写的草稿则覆盖原条），轻提示「已存草稿」；**不弹确认**。发布成功后删除对应草稿；用户在抽屉内主动「清空」不存。
- **入口**：发帖抽屉顶部「草稿 N」（N > 0 才出现）→ 草稿列表；「我的 → 草稿箱」；列表项显示标题或正文首行、首图缩略、更新时间；点开续写（覆盖当前抽屉内容前若有未存内容先自动存）；单条删除需二次确认。
- **账号生命周期**：游客升级正式账号时（`visitorId` 不变）保留；`clearVisitorArtifacts(visitorId)`（含注销）删除该账号全部草稿及其媒体；切换账号互相看不到。
- **单测**：草稿序列化 / 校验逻辑若为纯函数，放 `src/lib/` 或 `src/app/` 的纯模块并由 qa 补单测；`src/lib` 内不得引用 IndexedDB。

### 38.5 本机持久化、浏览上报与界面约定（frontend）

- **持久化**（`src/app/storage.ts`）：新增前缀 `gs.footprint.`（`StoredFootprintState`）与 `gs.postViews.`（浏览去重记录）；与 `gs.notifications.` 一样保存当前访客及 `gs.accounts` 中本机其他账号；恢复顺序在 `localSession` 之后、`notifications` 之前（`restoreLocalFootprint` → `restoreLocalPostViews`）。帖子的 `viewCount` / `editCount` / `editedAt` 随既有 `StoredPost`（IndexedDB）落盘：`editPost` 成功后与 `recordPostView` 后，若帖子作者是本机账号，去抖 ≤ 1s 重写该帖记录。`clearVisitorArtifacts` 清理两个新前缀。
- **浏览上报**：帖子详情页（`/plaza/:postId`）首次渲染出帖子后调用一次 `recordPostView`（不在列表卡片、不在搜索结果里计）；失败静默。
- **编辑入口**：仅 `editableUntil !== null` 时在作者的帖子详情「更多」里出现「编辑」，复用发帖抽屉的标题 / 正文 / 切片控件（图片、视频、地点只读展示），顶部说明「24 小时内可编辑，还能改 N 次」；保存成功轻提示「已更新」；`conflict` 就地提示文案并收起编辑；敏感词按 `field` 内联提示。帖子卡片与详情在 `editedAt !== null` 时于时间旁标「已编辑」（低调文字，不加图标抢层级）。
- **作者数据**：作者本人在帖子详情与「我的帖子」卡片看到「N 次浏览」（`viewCount !== null` 才显示）；所有人在帖子详情看到「促成 N 次线下局」（`meetCount > 0` 才显示，与「已促成 N 个信号」同一行或相邻，层级由 design 定）。
- **「我的 → 组局足迹」**：本月 / 累计组局、已解锁切片 k/6（六个切片图标点亮）、搭子数；6 枚成就（已解锁 / 未解锁两态，演示解锁带「演示」，不显示进度条与排名，不出现「连续」字样）；最近碰面列表取代原「碰面记录」（和谁、哪个切片、哪天，演示带「演示」，不显示地标）。空态说明怎样完成第一次碰面。
- **成就通知行文**：「互动通知」增加第五个筛选「系统」（带未读数）；行文示例「解锁成就「首次碰面」」，点击 → 「我的 → 组局足迹」并高亮对应成就约 2s（`prefers-reduced-motion` 时静态高亮）；免打扰抽屉增加「系统通知」开关。
- **本机系统横幅**（独立适配文件 `src/app/notify/systemNotify.ts`，浏览器专属 API 只出现在这里）：
  - 「我的」里新增「系统通知横幅」开关，默认关；用户点开关时才调用 `Notification.requestPermission()`（必须在用户手势内，Safari 要求）；拒绝或不支持（`'Notification' in window` 为假）→ 开关回落关闭并说明「浏览器未授权，可在系统设置里开启」。
  - 偏好存 `gs.systemNotify.<visitorId>`（只存布尔），`clearVisitorArtifacts` 清理。
  - 开启且已授权时：外壳轮询发现**新的未读 `achievement` 通知**（且 `system` 未免打扰）→ 弹一条系统通知（标题「引力切片」，正文「解锁成就「首次碰面」」，`tag` = 通知 id 防重复，点击聚焦窗口并进入足迹页）；页面可见时**不弹**系统横幅，改用站内轻提示。只覆盖 App 打开或位于后台标签页的情形；不注册 Push、不做离线推送。
  - **首次绝不自动弹授权框**；横幅正文不含任何人名、地点、坐标。
- **`docs/DESIGN.md`**：frontend 补「草稿箱」「编辑态与已编辑标记」「组局足迹与成就」「系统通知横幅开关」规范，并顺带补齐 `V1.1-5` 搜索页与附近筛选规范。

### 38.6 实现登记（backend 交付后补，2026-11-26）

- **新增导出**：常量 `POST_VIEW_COUNT_MAX = 10_000_000`；类型 `StoredPostView { postId, at }`；内存实现专属接口 `MemoryStoreFootprint`、`MemoryStorePostViews`，以及 `exportStoredPost(postId)` / `src/data/index.ts` 的 `exportLocalPost(postId): StoredPost | null`（返回完整可持久化字段含 `editCount` / `viewCount` / `editedAt`；演示帖、已删、不存在为 `null`；不进 `DataApi`）。前端持久化帖子一律走 `exportLocalPost`，不再从 `PostView` 拼。`SeedPostInput` 同步支持预置 `viewCount` / `meetCount`。
- **`editPost` 口径**：空判断沿用 `createPost`——标题与正文同时为空且无图无视频才拒绝（只有标题的纯文字帖允许）；敏感词只检查本次真正改动的字段；`now >= createdAt + POST_EDIT_WINDOW_MS` 即过期；`restoreLocalPosts` 中 `editedAt` 须严格 ISO 且不晚于未来 24h、`editCount` 0–5、`viewCount` 0–`POST_VIEW_COUNT_MAX`，否则取缺省。
- **碰面与成就**：信号为演示即视为演示碰面，此时不保留 `sourcePostId`；真实碰面只解锁真实成就，演示成就由「真实 + 演示」全部记录评估；演示成就被真实解锁取代时同步替换演示通知（真实通知终生一条）；`prune` 删掉任一演示碰面时清空所有访客的全部演示成就及其通知；`buddyCount` 上限同 `listBuddies`；`peer` 在对方不存在或冷静期时为 `null`。
- **游客合并**：碰面记录改挂账号，自己对自己、与账号存在拉黑的丢弃；同信号同一对人的重复记录保留较早一条；成就同 key 取较早、真实优先；浏览去重记录取较晚时间，游客对自己帖子的去重记录丢弃；各通知合并分支跳过 `achievement`（无 actor）。
- **顺修**：`dmFilter` 数字号尾部改为 `(?!\d)(?!\s*量词)`（`qq 12345 6个` 重新拦截，`100000粉丝` 仍放行）、纯字母词只对未 trim 原串判断（`qq 2026-11-25 coffee` 放行）；`searchTerms` 与 `matchesAllTerms` 两侧都去 `EMOJI_GLUE`。
- **草稿存储（frontend 登记）**：`gs-plaza` IndexedDB 升到 v2，新增 `drafts`（记录）与 `draftMedia`（草稿文件，ArrayBuffer + 类型）两张表；草稿文件与帖子图片分表，避免续写后发布沿用同一 key 时被「删草稿」或帖子孤儿清理误删。游客合并账号时草稿迁到账号名下（超 20 篇留最新）。纯函数在 `src/app/plaza/draftRecord.ts`。

---

## 39. V1.1-6b 「我的」重组、设置中心与引力号密码登录契约（2026-11-26，负责人）

> 用户 2026-11-26 拍板（插在 `V1.1-7` 之前）：① 编辑资料只留「我的主页 → 编辑资料」一个入口；② 「我的」去掉找人（统一在广场 `/search` 搜昵称 / 引力号）；③ 「我发起的」只显示进行中，到期 / 结束的自动归入并列的「历史信号」；④ 搭子并入组局足迹，四个数（本月 / 累计 / 切片 / 搭子）都能点进去；⑤ 提醒、账号与安全、隐私、退出登录、注销统一收进「设置」，并新增外观（跟随系统 / 浅色 / 深色）、减弱动效、清除本机数据、关于与社区公约；⑥ 正式账号可设置登录密码，**只支持「引力号 + 密码」**，且密码正确后**仍须向已绑定的手机号或邮箱发验证码**才算登录成功；手机号与邮箱**至少绑一个、可两个都绑**（沿用 §32 解绑底线），以后微信登录同样须绑定其一。
> 档位：**高风险**（凭证与账号）→ `code-reviewer` 必审 + 界面大改并行 `design-reviewer`。

### 39.1 常量与类型（`src/lib/password.ts` 平台无关 + `src/data/store.ts`，经 `src/data/index.ts` 导出）

```ts
// src/lib/password.ts（纯 TS，只用 src/lib/hash.ts 的 SHA-256 与 globalThis.crypto.getRandomValues；不碰 window / DOM）
export const PASSWORD_MIN = 8
export const PASSWORD_MAX = 32
export const PASSWORD_KDF_ITERATIONS = 10_000          // local 内存实现；V1.2 服务端改 argon2id，按前缀识别并在登录成功后重哈希
export function validatePassword(raw: string, sliceId?: string | null): void
//   不 trim；长度 8–32；仅可见 ASCII（0x21–0x7E，不含空格）；必须同时含字母与数字；不得等于本人引力号（不区分大小写）
//   失败抛 DataError(reason, 'invalid_input', 'password')：
//   「密码需为 8–32 位」「密码只能包含字母、数字和英文符号，不能有空格」「密码需同时包含字母和数字」「密码不能与引力号相同」
export function hashPassword(password: string, salt?: Uint8Array): string
//   PBKDF2-HMAC-SHA256，16 字节随机盐，32 字节输出；格式 `pbkdf2-sha256$<iterations>$<saltHex>$<hashHex>`
export function verifyPassword(password: string, stored: string): boolean
//   解析格式，按存储的 iterations 重算，常量时间比较；格式非法返回 false（不抛）

// src/data/store.ts
export const PASSWORD_LOGIN_MAX_FAILURES = 5                    // 同一（规整后）引力号 15 分钟内最多输错 5 次
export const PASSWORD_LOGIN_LOCK_MS = 15 * 60 * 1000
export const PASSWORD_LOGIN_TICKET_TTL_MS = 10 * 60 * 1000      // 密码通过后的第二步票据，单次有效

export type AuthCodePurpose = /* §32 原 7 项 */ | 'set_password' | 'password_login'
export type DataErrorField = /* 原有 */ | 'password'

export interface AccountView {
  /* §32.3 原字段不变 */
  hasPassword: boolean
  passwordUpdatedAt: string | null
}

export interface SendAuthCodeInput {
  /* §32 原字段不变 */
  loginTicket?: string   // 仅 purpose === 'password_login' 使用
}

export interface SetPasswordInput { identityId: string; code: string; password: string }

export interface StartPasswordLoginInput { sliceId: string; password: string }
export interface StartPasswordLoginResult {
  loginTicket: string
  ticketExpiresAt: string
  identities: AuthIdentityView[]   // 只含 id / provider / maskedIdentifier / verifiedAt
}

export interface CompletePasswordLoginInput {
  loginTicket: string
  identityId: string
  code: string
  guestVisitorId?: string | null
  mergeGuestData?: boolean
}
// 返回值复用 §32 的 AuthenticateResult
```

- **红线编译守卫**：`StartPasswordLoginResult`、`AccountView` 继续受 `ViewsContainNoCoordinates` 与 `ViewsContainNoRawCredentials` 约束；`ViewsContainNoRawCredentials` 增加禁用键 `password` 与 `passwordHash`（`StartPasswordLoginResult.loginTicket` 是一次性票据，与 §32 `rebindTicket` 同口径允许出现）。任何视图、错误信息、日志、通知都不得出现明文密码或密码哈希。

### 39.2 函数契约（同步进 `DataStore` / `DataApi` / `createLocalApi` / `src/data/index.ts` / `withDemoPartner` / `site.ts`，总方法数 81 → 84）

| 函数 | 行为、校验与权限 | 典型错误 |
| --- | --- | --- |
| `sendAuthCode`（扩展） | `set_password`：须带 `visitorId`（正式、`active`）与本人已绑定的 `identityId`，验证码发往该绑定（同 `rebind_verify_old` 口径，不需要明文）。`password_login`：不带 `visitorId`，须带有效 `loginTicket` 与该票据所属账号的 `identityId`；票据无效 / 过期 / 不属于该账号统一报「登录验证已过期，请重新输入密码」(`unauthorized`)。冷却、每小时上限、6 位 / 5 分钟 / 5 次口径不变；`demoCode` 只在 local 返回 | `unauthorized`、`not_found`、`rate_limited`/`code` |
| `setPassword(visitorId, input)` | 正式且 `active`（冷静期 `forbidden`：「账号正在注销冷静期，撤销注销后才能修改密码」）；先 `validatePassword(password, sliceId)`（不扣验证码）→ 再校验并消费 `set_password` 验证码 → `hashPassword` 写入 `passwordHash` 与 `passwordUpdatedAt`；同时作废该账号所有未用的 `password_login` 票据并清零该引力号的失败计数。设置与修改是同一个接口（修改也只认验证码，不要求旧密码）。返回 `AccountView` | 「请先升级为正式账号」(`forbidden`)、`invalid_input`/`password`、验证码类 (`code`) |
| `startPasswordLogin(input)` | `normalizeSliceId` 后格式不合法报「引力号格式无效，需为 XL 或 GS 加 8 位数字」(`invalid_input`/`sliceId`，不扣次)。先查锁：该引力号 15 分钟窗口内失败 ≥ 5 次报「密码错误次数过多，请 15 分钟后再试，或改用验证码登录」(`rate_limited`/`password`)。账号不存在 / 已彻底注销 / 未设置密码 / 密码错误**一律**报「引力号或密码错误」(`unauthorized`/`password`) 并计一次失败（不存在的号也计数，防枚举）；未设置密码时也要跑一次等价耗时的哈希比对。成功：清零失败计数，签发 10 分钟单次 `loginTicket`，返回本账号全部绑定的脱敏视图。**此步不登录、不改任何账号状态** | 见左 |
| `completePasswordLogin(input)` | 校验 `loginTicket` 有效、`identityId` 属于票据账号，校验并消费 `password_login` 验证码（输错计入该验证码 5 次上限，票据不作废；验证码用尽后需重新发码）；成功后作废票据，其余语义与 `authenticateWithCode` 分支 ①（凭证已绑定正式账号）**完全一致**：冷静期自动恢复（`restoredFromDeletion`）、未注册 `guestVisitorId` 且 `mergeGuestData !== false` 时无损归并游客数据（`migratedFromVisitorId`）。`isNewAccount` 恒 `false` | 「登录验证已过期，请重新输入密码」(`unauthorized`)、验证码类 (`code`) |

- **生命周期**：彻底注销清除 `passwordHash`；游客合并不影响目标账号密码；`unbindIdentity` 底线不变（至少剩 1 个绑定，所以密码登录第二步永远有可发码的对象）；失败计数与票据只在内存，不落盘。
- **持久化**：`gs.accounts` 单条记录新增 `passwordHash: string | null` 与 `passwordUpdatedAt: string | null`；`restoreLocalAccounts` 校验 `passwordHash` 必须匹配 `^pbkdf2-sha256\$([1-9]\d{3,5}|1000000)\$[0-9a-f]{32}\$[0-9a-f]{64}$`（迭代次数限定 1000–1,000,000），否则置 `null`。（local 模式的哈希存在本机存储，仅用于本机演示闭环；`V1.2-1` 起凭证只存服务端，并在 Redis 增加按 IP / 客户端的 15 分钟总失败次数第二道锁。）
- **site 适配器**：`setPassword` / `startPasswordLogin` / `completePasswordLogin` 一律 `not_implemented`；`getAccount` 的 `hasPassword` 恒 `false`、`passwordUpdatedAt` 恒 `null`。
- **日志红线**：密码、哈希、票据、验证码不得进入 `console.*`、错误 `reason`、通知或任何用户可见的数据导出（`gs.accounts` 本机持久化带哈希属例外，见上）。

### 39.3 界面信息架构（frontend）

- **「我的」`/me`**（自上而下）：注销冷静期横幅（若有）→ 名片卡（头像、昵称、引力号复制、简介、三项计数；整卡与「我的主页」入口去 `/u/:sliceId`，游客显示升级 / 登录引导；**不再有「编辑资料」与点头像编辑**）→ 广场（同感 / 收藏 / 草稿箱）→ 我发起的（分段「进行中 N」「历史信号 N」）→ 组局足迹（四个数各自可点）→ 设置入口行（右上角另放齿轮按钮，二者同去 `/me/settings`）。删除「找人」（`FindBySliceId`）、搭子区块、提醒区块与账号与安全区块。
- **我的主页编辑资料**：`/u/:sliceId` 本人视角「编辑资料」就地打开 `ProfileEditSheet`（不再跳 `/me`），保存后主页即时刷新。
- **我发起的**：「进行中」只列未到期且 `active` 的信号；到期 / 主动结束 / 被隐藏的自动归入「历史信号」（用 `useNow` 计时，到点无需刷新即移过去）；两个分段各有空态；分段选择记在 `sessionStorage`（`gs.meSignalsTab`）。
- **组局足迹**：`/me/footprint` 保留；四个数为按钮，分别进 `/me/footprint/month`（本月碰面，UTC+8 自然月）、`/me/footprint/all`（全部碰面）、`/me/footprint/slices`（六个切片各自次数，点某一切片进 `/me/footprint/all?slice=<key>`）、`/me/footprint/buddies`（原「我的」搭子区块整体搬来）。数据取 `getMyFootprint`（`recent` 上限 `FOOTPRINT_RECENT_MAX = 50`，超出时页尾注明「只显示最近 50 次」）；不新增数据接口。
- **设置 `/me/settings`**（分组）：
  1. 账号与安全：引力号（只读）、手机号 / 邮箱（绑定 / 换绑 / 解绑，沿用 §32）、登录密码（未设置 / 已设置 · 更新时间 → 设置或修改抽屉：选一个已绑定方式发 `set_password` 验证码 → 新密码 + 确认）、管理员靓号（仅 local）；游客显示升级 / 登录。
  2. 隐私与安全 → `/me/privacy`（原页面不变）。
  3. 提醒：系统横幅开关（原 `SystemNotifySection` 搬来）。
  4. 外观：跟随系统 / 浅色 / 深色（三段），立即生效；键 `gs.settings.theme`（`'system' | 'light' | 'dark'`），写 `<html data-theme>`（`system` 时移除属性）并同步 `meta[name=theme-color]`；`index.html` 内联脚本首帧前应用，避免刷新闪色。
  5. 减弱动效：跟随系统 / 始终减弱；键 `gs.settings.motion`（`'system' | 'reduce'`），写 `<html data-motion="reduce">`，CSS 与 `motion` 库（`MotionConfig reducedMotion`）及代码里所有 `prefers-reduced-motion` 判断统一走一个前端 helper。
  6. 本机数据：「清除搜索历史与最近地点」（确认后清当前账号 `gs.searchHistory.<id>` 与 `gs.recentPlaces`）；显示草稿箱篇数并可进入 `/me/drafts`。
  7. 关于与社区公约：`/me/settings/about`，显示版本号与产品边界（不做颜值打分 / 左滑右滑 / 按性别年龄筛人、陌生人只能发一条消息请求、绝不暴露精确位置、图片视频去位置信息、演示数据只在本机）。
  8. 退出登录（正式账号）、注销账号（正式账号，沿用 §32 `DeleteAccountSheet`）。
- **登录抽屉**（`AuthDrawer` 的 `login` 模式，欢迎页与游客登录两种上下文都有）：增加「引力号密码登录」切换。第 1 步：引力号（`autocomplete="username"`）+ 密码（`autocomplete="current-password"`，可切换显示）→ `startPasswordLogin`；第 2 步：列出脱敏绑定供选择 → `sendAuthCode({ purpose: 'password_login', loginTicket, identityId, provider })` → 输验证码 → `completePasswordLogin`，成功后与验证码登录走同一条 `switchAccountSession`（游客合并口径相同）。错误统一就地展示；票据过期回到第 1 步并保留引力号、清空密码。密码登录只能登录已有正式账号，不需要再勾选 18 岁确认。
- **本机键**：新增 `gs.settings.theme`、`gs.settings.motion`（设备级，不随账号）、`gs.meSignalsTab`（sessionStorage）；均不含坐标与凭证。

### 39.4 实现登记（backend 交付后负责人确认，2026-11-26）

- `src/lib/password.ts` 纯 TS PBKDF2（1 万次本机约 4ms，已与 node:crypto 逐一比对）；`DataError` 移至 `src/data/errors.ts`（`store.ts` 原样再导出，避免 lib ↔ store 循环引用）；`authenticateWithCode` 分支①抽成 `loginExistingAccount`，`completePasswordLogin` 复用。
- 负责人确认口径：① `identityId` 不属于票据账号与票据过期同报「登录验证已过期，请重新输入密码」(`unauthorized`)，绑定类型不符报 `not_found`；② 同一账号再次通过第一步时作废旧票据，只留最新一张；③ 冷静期发 `set_password` 验证码沿用 §32 `conflict` 文案，`setPassword` 本身 `forbidden`；冷静期账号可密码登录并自动恢复；④ 恢复时 `passwordHash` 合法但 `passwordUpdatedAt` 非严格 ISO 则两者都置 `null`；⑤ 日志红线措辞按上条修订。

## 40. V1.1-7 首包瘦身与长列表契约（2026-11-26，负责人）

> 用户 2026-11-26 确认范围与审查阵容（只派 `code-reviewer`，不加 `design-reviewer`）。档位：**常规偏高**——改全局底座（`App.tsx` 路由、`AppShell`），不碰坐标 / 凭证 / 私信拉黑主链路。V1.1 阶段收口，收尾跑完整全量 `pnpm test:e2e`。

### 40.1 数据层：不改契约

- `DataApi` 方法数保持 **84**，不新增字段。三处长列表沿用已有分页：`listPosts → PostPage.nextCursor`（§20.1，`local` 恒 `null`）、`listNotifications(…, { cursor })`（§34）、`listComments(…, { cursor })`（§26）。
- `src/data` / `src/lib` / `src/demo` 本轮默认不动；只有在界面侧拆分后首包仍超预算、且瓶颈确认在数据层时，才由负责人另派 `backend-engineer` 做「演示数据按需加载」之类的拆分（不改契约）。

### 40.2 广场列表钩子（`src/app/plaza`，前端）

- 抽出 `usePlazaFeed(query)`：状态 `{ items, nextCursor, status, loadingMore, refreshing }`，方法 `loadMore()` / `refresh()`。
  - `loadMore()`：`nextCursor === null` 或正在加载时为空操作；否则 `listPosts(viewerId, { ...query, cursor: nextCursor })`，结果按 `id` 去重后追加。
  - `refresh()`：重新请求第一页并整体替换 `items`；筛选（城市 / 切片 / 排序 / 发现·同城·关注）变化等同 `refresh()`，并作废在途请求（沿用现有 ticket 防竞态写法）。
  - 列表底部放一个哨兵（`data-testid=plaza-feed-sentinel`），进入视口即 `loadMore()`。`local` 下 `nextCursor` 恒 `null`，哨兵不触发任何请求、不显示「加载更多」。
  - **下拉刷新手势不在本轮做**（`V1.2-3` `P1` 再接）；本轮只保证 `refresh()` 可被调用并被现有「切换筛选 / 回到广场」路径复用。

### 40.3 虚拟滚动

- 广场（瀑布流 + 网格两种布局）、互动通知、帖子评论楼层三处长列表虚拟化，只挂载可视区与上下缓冲区内的条目。
- 依赖：新增 `@tanstack/react-virtual`（无样式、支持窗口滚动与动态测高、`lanes` 支持瀑布流）。如前端实测有更合适方案，交付时说明理由。
- 门槛：条目数 `≤ VIRTUAL_MIN_ITEMS = 40` 时照常全量渲染（短列表不引入测高抖动，现有 E2E 不受影响）；超过才启用虚拟化。
- 必须保持：① 已有 `data-testid` 与 `data-*` 属性不变；② 从帖子详情返回广场、从楼层直达返回通知时**滚动位置恢复**；③ 楼层直达（§34 `?comment=`）的目标评论仍能被定位并高亮；④ 读屏列表语义（`ul/li` 或 `role=list`，`aria-setsize` / `aria-posinset`）与键盘 Tab 顺序不乱；⑤ 减弱动效下不出现位移动画；⑥ 375×812 与 1280×800 下无横向滚动、无白屏闪烁。

### 40.4 首包口径与预算

- **首包** = 生产构建 `dist/index.html` 直接引用的入口 JS **加上**它的静态 `import` 链（`modulepreload`）的 gzip 合计，**不含** CSS、字体、图片与动态 `import()` 的分块。预算 **< 150KB gzip**；CSS 另行报告不设预算。
- 同时报告「打开 `/` 首屏实际下载的 JS 总量」（含首屏立刻触发的动态分块），只作参考，防止把首屏必用代码挪到动态分块里冒充瘦身。
- **口径拆分（用户 2026-11-26 拍板）**：`local` 模式下本机内存数据层（`src/data/**`）与演示数据（`src/demo/**`）承担「后端」职责，单独打成命名分块 `local-backend-*.js`（`vite.config.ts` 分块配置）。本轮**硬验收** = 首包静态链中**除** `local-backend-*` 以外的 JS gzip **< 150KB**（界面 + 框架）；全口径首包（含 `local-backend`）另设回归上限 **< 210KB** 防反弹，并单独报告 `local-backend` 体积。`V1.2-1` 接入 `HttpApi` 后，在 `api` 构建上按全口径复测 < 150KB。
- 实现登记（负责人 2026-11-26，R1 M-1 现改后）：`vite.config.ts` 分块组显式设 `includeDependenciesRecursively: false` 且仅收项目根下 `src/data/`、`src/demo/`，避免把界面也在用的 `src/lib` 工具拉进 `local-backend`。现改后实测：界面 + 框架 **147.3KB**（< 150KB 硬预算）、`local-backend` **53.2KB**、全口径 **200.5KB**（< 210KB 回归上限），CSS 另计 13.1KB；首屏不触发任何动态分块。
- 由 `qa-engineer` 写成单测守卫（构建到系统临时目录后解析 `index.html`，不写仓库 `dist/`），随 `pnpm test` 常跑。
- 懒加载分块加载失败（如部署后旧分块已删除）必须走 `ErrorBoundary` 给出「刷新重试」，不能白屏。


---

## 41. V1.2-1 独立后端基座、账号会话与 `HttpApi` 契约（2026-11-26，负责人）

> 范围：`V1.2` 本机 Docker 独立后端第一棒（`VITE_DATA_MODE=api`）。先在基础设施、PostgreSQL 16 + PostGIS、Redis 7、RustFS（S3 兼容）、Mailpit（SMTP）与 Fastify 5 服务骨架上打通 **账号体系、不可改引力号、密码登录与 Redis 会话/CSRF**，接入 `createHttpApi` 跑通同一组账号/密码契约并在 `api` 构建上复测全口径首包 `< 150KB gzip`。
> 档位：**高风险**（凭证、账号与会话）→ `code-reviewer` 必审。

### 41.1 基础设施与工作区

- **Monorepo 工作区**：根目录新增 `pnpm-workspace.yaml`（`packages: ['server']`），`server/` 作为独立工作区包 `@gravityslice/server`，通过 TS 路径别名 `@/*` 复用 `src/lib/*` 纯 TS 工具，后端依赖（`fastify`、`pg`、`ioredis`、`zod`、`@node-rs/argon2`、`nodemailer`）隔离在 `server/package.json`，绝不进入前端构建。
- **Docker Compose 编排（`docker-compose.yml`）**：直接复用本机双架构（`arm64 + amd64`）镜像，全部宿主机端口支持 `.env` 覆写：
  - `postgres`：`imresamu/postgis:16-3.5`，默认端口 `5432`，启动时经 `/docker-entrypoint-initdb.d/00-init-test-db.sql` 自动创建开发库 `gravityslice` 与测试库 `gravityslice_test` 并均启用 `postgis` 扩展；
  - `redis`：`redis:7-alpine`（`--appendonly yes`），默认端口 `6379`（开发 DB `0`，测试 DB `1`）；
  - `rustfs`：`rustfs/rustfs:latest`，默认端口 `9000`（S3 API）/ `9001`（Console），健康检查 `curl -fsS http://localhost:9000/health/ready`；
  - `mailpit`：`axllent/mailpit:latest`，默认端口 `1025`（SMTP）/ `8025`（Web & HTTP API），健康检查 `/mailpit readyz`；
  - `api`：由 `server/Dockerfile` 多阶段（`node:22-alpine`）构建，默认端口 `8787`，`depends_on` 全部 4 个基础服务 `service_healthy`，健康检查 `GET /api/health`。

### 41.2 数据库表与纯 SQL 迁移（`server/migrations/0001_init.sql`）

- 不引入 ORM，采用 `pg` 连接池 + `schema_migrations(version, applied_at)` 记录已执行迁移。
- **`users`**：
  - `id uuid PRIMARY KEY`、`is_registered boolean NOT NULL DEFAULT false`、`status text NOT NULL CHECK (status IN ('guest', 'active', 'pending_deletion'))`；
  - `slice_id text UNIQUE CHECK (slice_id IS NULL OR slice_id ~ '^(XL|GS)[0-9]{8}$')`；
  - `name text NOT NULL`、`avatar_seed text NOT NULL`、`avatar_url text`、`bio text NOT NULL DEFAULT ''`；
  - `age_confirmed_at timestamptz`、`is_demo boolean NOT NULL DEFAULT false`；
  - `password_hash text`、`password_updated_at timestamptz`、`nickname_changed_at jsonb NOT NULL DEFAULT '[]'::jsonb`；
  - `deletion_requested_at timestamptz`、`deletion_scheduled_at timestamptz`、`created_at timestamptz NOT NULL`、`updated_at timestamptz NOT NULL`；
  - **不可改触发器**：`trg_users_slice_id_immutable`（`BEFORE UPDATE`）：一旦 `OLD.slice_id IS NOT NULL` 且 `NEW.slice_id IS DISTINCT FROM OLD.slice_id`，除非同一事务显式执行 `SET LOCAL app.allow_admin_slice_id = 'true'`（仅管理员靓号脚本/接口允许），否则数据库层直接拒绝修改；
  - 部分索引：`CREATE INDEX idx_users_deletion_scheduled ON users (deletion_scheduled_at) WHERE status = 'pending_deletion' AND deletion_scheduled_at IS NOT NULL`。
- **`user_auth_identities`**：
  - `id uuid PRIMARY KEY`、`user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE`；
  - `provider text NOT NULL CHECK (provider IN ('phone', 'email', 'wechat_mp', 'wechat_app', 'apple'))`；
  - `identifier_hash text NOT NULL`（64 位小写 hex）、`masked_identifier text NOT NULL`、`identifier_enc text NOT NULL`（AES-256-GCM 密文，仅服务端发邮件/短信时解密使用，绝不入日志与任何响应视图）；
  - `verified_at timestamptz NOT NULL`、`created_at timestamptz NOT NULL`；
  - `UNIQUE (provider, identifier_hash)` 与 `UNIQUE (user_id, provider)`（每渠道每账号至多 1 条，全局不重）。
- **`admin_audit_logs`**：记录管理员分配预留靓号（`action`、`target_user_id`、`slice_id`、`meta jsonb`、`created_at`）。

### 41.3 密码、盲索引、会话、CSRF 与风控（服务端安全防线）

- **盲索引与投递密文**：
  - 凭证盲索引 `identifier_hash = HMAC-SHA256(GS_AUTH_PEPPER, "gs-auth-v2:" + provider + ":" + normalized)`，防 10¹⁰ 空间手机号/邮箱彩虹表穷举；
  - 仅发验证码投递需要的原始邮箱/手机号使用 `GS_ENC_KEY`（32 字节密钥）做 AES-256-GCM 随机 12 字节 IV 加密存 `identifier_enc`（格式 `v1:<ivHex>:<tagHex>:<cipherHex>`），任何 API 响应与日志永不解密返回明文。
- **密码哈希（`@node-rs/argon2`）**：
  - 算法 `Argon2id`，参数适配 2C2G 容器：`memoryCost = 19456`（19 MiB）、`timeCost = 2`、`parallelism = 1`；
  - 服务启动时预生成占位哈希用于不存在/未设密码账号的等价耗时比对（收口 `code-v1.1-6b` L-2）；
  - 验证时按前缀兼容历史 `pbkdf2-sha256$` 哈希，校验通过后自动重哈希升级为 `argon2id`（`update password_hash`）。
- **Redis 不透明 Session + Cookie/CSRF + Bearer 预留**：
  - 登录/升级/创建访客时生成 32 字节 `base64url` 随机不透明 Token，Redis 存 `gs:sess:<sha256(token)>`（JSON `{ userId, csrfToken, isRegistered, createdAt }`，TTL 30 天）与集合 `gs:user_sess:<userId>`；
  - 浏览器端下发 `gs_session`（`HttpOnly; SameSite=Lax; Path=/`，生产 HTTPS 自动 `Secure`）与 `gs_csrf`（非 HttpOnly，方便同域读取）及响应头 `X-GS-CSRF-Token`；
  - 鉴权中间件优先读取 `Authorization: Bearer <token>`（命中则跳过 CSRF 校验，预留给 `V2.0` 原生 App/小程序），否则校验 Cookie 会话；
  - 所有非安全 HTTP 方法（`POST` / `PATCH` / `PUT` / `DELETE`）强制校验请求头 `X-GS-Requested-With: fetch` 与白名单 `Origin`/`Referer`；当携带 Cookie 会话时额外要求 `X-GS-CSRF-Token` 与会话内 `csrfToken` 常量时间相等，失败返回 `403 forbidden`；
  - 修改密码成功（`setPassword`）立即吊销该用户除当前会话外的全部 Redis 会话；完成注销清理时吊销该用户全部 Redis 会话。
- **验证码与 Redis Lua 原子风控**：
  - OTP 6 位数字通过 HMAC-SHA256(`GS_OTP_PEPPER`, `purpose:provider:identifierHash:code`) 存 Redis Hash（`gs:otp:...`），**校验、错 5 次锁定与一次性消费在单条 Redis Lua 脚本内原子执行**，并发重放零竞态；
  - 滑动窗口限流（OTP 60s 冷却、每目标 10 次/h；密码登录单引力号 15 分钟 5 次失败锁 + **按客户端 IP 15 分钟 20 次跨号喷洒锁**，收口 `code-v1.1-6b` M-1）使用 Redis ZSet + Lua 脚本原子维护；
  - `provider === 'email'` 通过 `nodemailer` 经 SMTP（本机为 Mailpit `1025`）投递真实验证码邮件；HTTP 响应**绝不返回 `demoCode`**；`provider === 'phone'` 在 `V1.3-3` 接国内短信前按未开通短信通道拒绝或仅由测试注入投递钩子观察，绝不写入日志。
- **管理员权限边界（收口 `code-v1.0-2` P2-3）**：
  - 公开接口 `POST /api/auth/login-code` 与 `POST /api/auth/upgrade` 收到非空 `adminReservedSliceId` 一律返回 `403 forbidden`（`reason: '无管理员权限'`，`field: 'sliceId'`）；
  - `POST /api/admin/slice-id` 强制校验请求头 `X-GS-Admin-Token` 与环境变量 `GS_ADMIN_TOKEN` 常量时间相等（未配置或不等一律 `403 forbidden`）。
- **日志脱敏**：Fastify `pino` 配置 `redact` 覆盖 `req.headers.cookie`、`req.headers.authorization`、`req.headers['x-gs-csrf-token']`、`req.headers['x-gs-admin-token']` 及请求体敏感字段（`password`、`code`、`identifier`、`phone`、`email`、`loginTicket`、`rebindTicket`、`token`）。

### 41.4 HTTP 路由表与 `HttpApi` 适配器（`src/data/http.ts`）

- 响应错误统一形状 `{ error: { code, reason, field? } }`，其中 `ERROR_FIELDS` 与 §39.1 对齐并包含 `'password'`。
- 20 个后端端点（前 19 个业务接口 1:1 对齐 `DataApi`，另加 `/api/health` 与 `/api/auth/logout`）：
  - `GET /api/health` → `{ ok: true, db: 'ok', redis: 'ok', postgis: string }`
  - `POST /api/visitors/ensure` → `ensureVisitor`（设会话 Cookie + `X-GS-CSRF-Token`）
  - `GET /api/visitors/:id` → `getVisitor`
  - `PATCH /api/visitors/me` → `updateVisitorName`（需当前会话）
  - `GET /api/account/me` → `getAccount`（需当前会话或查本机 `visitorId`）
  - `POST /api/auth/codes` → `sendAuthCode`
  - `POST /api/auth/login-code` → `authenticateWithCode`（含游客合并事务与会话切换）
  - `POST /api/auth/upgrade` → `upgradeGuestAccount`（需当前游客会话）
  - `POST /api/auth/identities/bind` → `bindIdentity`
  - `POST /api/auth/identities/rebind/verify` → `verifyOldIdentityForRebind`
  - `POST /api/auth/identities/rebind/confirm` → `rebindIdentity`
  - `POST /api/auth/identities/unbind` → `unbindIdentity`
  - `PATCH /api/account/profile` → `updateProfile`
  - `GET /api/slice-id/check?sliceId=...` → `checkSliceIdAvailability`
  - `POST /api/admin/slice-id` → `adminAssignSliceId`（需 `X-GS-Admin-Token`）
  - `POST /api/account/deletion/request` → `requestAccountDeletion`
  - `POST /api/account/deletion/cancel` → `cancelAccountDeletion`
  - `POST /api/auth/password/set` → `setPassword`
  - `POST /api/auth/password/start` → `startPasswordLogin`
  - `POST /api/auth/password/complete` → `completePasswordLogin`
  - `POST /api/auth/logout` → 吊销当前 Redis 会话并清除 Cookie
- **`DataApi` 保持 84 个方法不变**；`createHttpApi(options)` 返回 `HttpDataApi`（在 `DataApi` 基础上附带可选 `logout(): Promise<void>`），平台无关（仅用 `globalThis.fetch` 与 `AbortController`，零 DOM/window）。`V1.2-1` 阶段暂未后端化的其余方法（信号/广场/社交/通知/私信/足迹）读接口返回空数组/空分页/`0`/默认设置，写接口抛 `DataError('该功能将在后续独立后端阶段接入', 'not_implemented')`。

### 41.5 `api` 构建首包口径与模块拆分

- 将界面用到的纯常量与纯文本工具抽至 `src/data/constants.ts`，将 `data` / `configureData` 单例代理抽至 `src/data/client.ts`。
- 新增 `src/data/index.api.ts` 与 `src/demo/index.api.ts`；当 `VITE_DATA_MODE=api` 时，`vite.config.ts` 将 `@/data` 与 `@/demo` 精确映射到这两个轻量入口，彻底剥离 `src/data/store.ts`、`src/data/site.ts` 与 `src/demo/posts.ts` 等本机内存/演示代码，**全口径首包 JS gzip 须 < 150KB**（由 `tests/unit/bundle-budget.test.ts` 守卫）。
