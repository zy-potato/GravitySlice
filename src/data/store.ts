import { bandOrder, boundingBox, distanceBand, inBoundingBox, type DistanceBand } from '@/lib/distance'
import { snapToGrid } from '@/lib/grid'
import { haversineMeters } from '@/lib/haversine'
import { newAvatarSeed, newId } from '@/lib/id'
import { CITIES, PLACES } from '@/lib/places'
import { containsSensitive } from '@/lib/sensitive'

export type SliceKey = 'fresh-air' | 'coffee' | 'meal' | 'basketball' | 'badminton' | 'gaming'

export interface SliceDef {
  key: SliceKey
  name: string
  order: number
}

export const SLICES: readonly SliceDef[] = [
  { key: 'fresh-air', name: '下楼放风', order: 1 },
  { key: 'coffee', name: '咖啡', order: 2 },
  { key: 'meal', name: '饭搭子', order: 3 },
  { key: 'basketball', name: '篮球', order: 4 },
  { key: 'badminton', name: '羽毛球', order: 5 },
  { key: 'gaming', name: '开黑', order: 6 },
]

export type TtlMinutes = 15 | 30 | 60 | 120
export const TTL_MINUTES: readonly TtlMinutes[] = [15, 30, 60, 120]

export type RadiusMeters = 500 | 2000 | 5000 | 50000 // 50000 = 同城
export const RADIUS_OPTIONS: readonly RadiusMeters[] = [500, 2000, 5000, 50000]

export type SignalStatus = 'active' | 'collapsed' | 'expired' | 'removed'
export type ResponseStatus = 'pending' | 'accepted' | 'declined'
export type ReportTargetType = 'signal' | 'visitor' | 'post'

export interface Visitor {
  id: string
  name: string
  avatarSeed: string
  ageConfirmedAt: string | null
  /** 演示访客（src/demo 生成）；真实访客恒为 false（DATA §16.2） */
  isDemo: boolean
  createdAt: string
}

/** endedAt 为实现附加字段：进入 collapsed/expired/removed 的时刻，用于接头房间 2 小时只读判定 */
export interface Signal {
  id: string
  visitorId: string
  slice: SliceKey
  latGrid: number
  lngGrid: number
  placeLabel: string
  note: string
  need: number
  ttlMinutes: TtlMinutes
  status: SignalStatus
  isDemo: boolean
  expiresAt: string
  createdAt: string
  endedAt: string | null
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
  initiatorId: string
  responderId: string
  createdAt: string
}

export interface MeetMessage {
  id: string
  roomId: string
  senderId: string
  text: string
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

export interface VisitorPublic {
  id: string
  name: string
  avatarSeed: string
  isDemo: boolean
}

/** 对外信号视图：红线——不含任何坐标字段 */
export interface SignalView {
  id: string
  slice: SliceKey
  initiator: VisitorPublic
  placeLabel: string
  note: string
  need: number
  /** 还缺几人：max(0, need − 已同意且未与发起人拉黑的人数)；0 即人齐了（DATA §16.1） */
  remaining: number
  ttlMinutes: TtlMinutes
  status: SignalStatus
  isDemo: boolean
  responseCount: number
  /** 查看者本人在这条信号上的回应状态；无记录或本人信号为 null（DATA §14.1） */
  myResponse: ResponseStatus | null
  /** 查看者与发起人互为搭子；本人的信号、没有查看者时恒为 false（DATA §18.2） */
  initiatorIsBuddy: boolean
  expiresAt: string
  endedAt: string | null
  createdAt: string
}

export interface NearbySignal extends SignalView {
  distanceBand: DistanceBand
}

export interface ResponseView extends Response {
  responder: VisitorPublic
}

export interface MeetRoomLastMessage {
  senderId: string
  text: string
  createdAt: string
}

/** 接头房间视图（DATA §15.1）：按查看者视角给出身份与对方；红线——不含任何坐标字段 */
export interface MeetRoomView {
  id: string
  signalId: string
  /** 查看者在这间房里的身份 */
  role: 'initiator' | 'responder'
  /** 对方（不是查看者本人） */
  peer: VisitorPublic
  slice: SliceKey
  placeLabel: string
  /** 信号是演示信号，或对方是演示访客（DATA §16.2） */
  isDemo: boolean
  signalStatus: SignalStatus
  /** 调用时刻是否已只读（信号 endedAt 起满 2 小时） */
  readOnly: boolean
  /** 信号已结束 → endedAt + 2 小时；仍 active → null */
  readOnlyAt: string | null
  lastMessage: MeetRoomLastMessage | null
  /** 最后一条消息的 createdAt；没有消息 → 房间 createdAt */
  lastActivityAt: string
  createdAt: string
  /** 碰过面：双方在这间房里各发过至少一条消息，只读后仍成立（DATA §18.1） */
  met: boolean
  /** 查看者本人对这位对方有没有「下次还约」的意愿；红线——永远不反映对方的意愿 */
  myWish: boolean
  /** 查看者与对方互为搭子 */
  isBuddy: boolean
}

/** 房间页一次拿到房间与消息（DATA §17.1） */
export interface MeetRoomSnapshot {
  room: MeetRoomView
  messages: MeetMessage[]
}

/** wishBuddy 的结果（DATA §18.2）：wished 只指调用者本人 */
export interface BuddyState {
  wished: boolean
  isBuddy: boolean
}

/** 搭子列表的一项；since = 成为搭子的时刻 */
export interface BuddyView {
  peer: VisitorPublic
  since: string
  isDemo: boolean
}

/**
 * 地点搜索的一条结果（DATA §19.1）。坐标例外登记：这是唯一带坐标的视图——公开地点的坐标（不是任何访客的位置），
 * 已吸附 100m 原点网格；客户端拿它当自己的查询原点。所以不列入下面的 ViewsContainNoCoordinates。
 */
export interface PlaceHit {
  /** 仅作列表 key，本次结果内唯一；不持久化 */
  id: string
  /** 最长 PLACE_NAME_MAX 字 */
  name: string
  /** 省市区 + 地址拼成的一行，最长 PLACE_DETAIL_MAX 字，可为 '' */
  detail: string
  /** WGS-84，已吸附 100m */
  lat: number
  lng: number
}

/** 广场帖子的一张图（DATA §20.1）。ref 是不透明引用：演示图是静态路径，本机图是 'idb:<key>'，站点以后是存储地址 */
export interface PostImage {
  ref: string
  /** 压缩后的像素宽高，整数 1–4096；界面据此预留占位 */
  width: number
  height: number
}

/** 视频最长（界面文案「最长 60 秒」）与手机拍摄的容差；数据层上限是两者之和（DATA §23.1） */
export const POST_VIDEO_MAX_MS = 60_000
export const POST_VIDEO_TOLERANCE_MS = 1_000

/** 帖子视频（DATA §23.1）。focalX/focalY 是画面内的 0–1 比例，不是位置 */
export interface PostVideo {
  ref: string
  posterRef: string
  width: number
  height: number
  durationMs: number
  focalX: number
  focalY: number
}

/** 帖子统一展示比例（DATA §21.1），宽:高；展示的唯一依据，图片一律 cover 进这个比例 */
export type PostAspect = '3:4' | '1:1' | '4:3'
export const POST_ASPECTS: readonly PostAspect[] = ['3:4', '1:1', '4:3']
export const POST_ASPECT_DEFAULT: PostAspect = '3:4'
const POST_ASPECT_RATIO: Record<PostAspect, number> = { '3:4': 3 / 4, '1:1': 1, '4:3': 4 / 3 }

/** 取与宽高对数距离最近的比例；相等取 POST_ASPECTS 中靠前的；宽高非正有限数返回默认 */
export function closestPostAspect(width: number, height: number): PostAspect {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return POST_ASPECT_DEFAULT
  const target = Math.log(width / height)
  let best: PostAspect = POST_ASPECT_DEFAULT
  let bestDiff = Infinity
  for (const aspect of POST_ASPECTS) {
    const diff = Math.abs(target - Math.log(POST_ASPECT_RATIO[aspect]))
    if (diff < bestDiff - 1e-12) {
      best = aspect
      bestDiff = diff
    }
  }
  return best
}

export function isPostAspect(value: unknown): value is PostAspect {
  return typeof value === 'string' && (POST_ASPECTS as readonly string[]).includes(value)
}

/** 对外帖子视图：红线——不含任何坐标字段，地点只有内置城市与内置地点的 id 和名称 */
export interface PostView {
  id: string
  author: VisitorPublic
  /** 可选标题（DATA §22.1）；null = 没填 */
  title: string | null
  text: string
  images: PostImage[]
  /** 一段视频（DATA §23.1）；与 images 二选一，null = 没有 */
  video: PostVideo | null
  slice: SliceKey | null
  cityId: string | null
  placeId: string | null
  /** 展示用：'上海 · 人民广场' 或 '上海'；null = 没附地点 */
  placeLabel: string | null
  /** 预置值 + 点过同感的不同访客数（DATA §25.1）；不含谁点过 */
  likeCount: number
  /** 查看者本人点过同感（DATA §25.1）；只反映查看者，不反映任何旁人 */
  liked: boolean
  /** 查看者本人收藏过；收藏只有自己知道，没有收藏数 */
  favorited: boolean
  isDemo: boolean
  isMine: boolean
  createdAt: string
  /** 统一展示比例（DATA §21.1）；纯文字帖恒 '3:4' */
  aspect: PostAspect
}

export type PostMarkKind = 'liked' | 'favorited'

/** 本机保留的同感、收藏与举报隐藏（DATA §25.2），由前端存进本机，刷新后经 restoreLocalPostMarks 恢复 */
export interface StoredPostMarks {
  liked: { postId: string; at: string }[]
  favorited: { postId: string; at: string }[]
  /** 本人举报过的帖子 id */
  hidden: string[]
}

export interface CreatePostInput {
  title?: string | null
  text?: string
  images?: PostImage[]
  video?: PostVideo | null
  slice?: SliceKey | null
  cityId?: string | null
  placeId?: string | null
  aspect?: PostAspect
}

export interface PostQuery {
  cityId?: string | null
  slice?: SliceKey | null
  sort?: 'latest' | 'hot'
  cursor?: string | null
}

export interface PostPage {
  items: PostView[]
  nextCursor: string | null
}

/** 本机保留的帖子记录（DATA §20.2），由前端存进 IndexedDB，刷新后经 restoreLocalPosts 恢复 */
export type StoredPost = Pick<PostView, 'id' | 'text' | 'images' | 'slice' | 'cityId' | 'placeId' | 'createdAt'> & {
  title?: string | null
  aspect?: PostAspect
  video?: PostVideo | null
}

type CoordinateField =
  | 'lat'
  | 'lng'
  | 'latGrid'
  | 'lngGrid'
  | 'latitude'
  | 'longitude'
  | 'coordinate'
  | 'coordinates'
  | 'origin'
type AssertTrue<T extends true> = T
/** 类型级红线守卫：给任一对外视图加上坐标字段会让本类型编译报错 */
export type ViewsContainNoCoordinates = AssertTrue<
  Extract<
    | keyof SignalView
    | keyof NearbySignal
    | keyof ResponseView
    | keyof MeetRoom
    | keyof MeetRoomView
    | keyof MeetRoomLastMessage
    | keyof MeetRoomSnapshot
    | keyof BuddyState
    | keyof BuddyView
    | keyof MeetMessage
    | keyof Visitor
    | keyof Report
    | keyof Block
    | keyof PostView
    | keyof PostImage
    | keyof PostVideo
    | keyof PostPage
    | keyof StoredPostMarks
    | keyof StoredPostMarks['liked'][number],
    CoordinateField
  > extends never
    ? true
    : false
>

/** emitSignal 拒绝时出错的字段，界面据此定位（DATA §13.1） */
export type EmitField = 'slice' | 'note' | 'placeLabel' | 'need' | 'ttl' | 'place'

/** createPost 敏感词拒绝时出错的字段（DATA §25.1） */
export type PostField = 'title' | 'text'

export type DataErrorField = EmitField | PostField

export class DataError extends Error {
  readonly reason: string
  /** 错误类别（DATA §13.1），如 invalid_input、conflict、unauthorized、rate_limited、network、unavailable（地点搜索的上游不可用，§19.2） */
  readonly code?: string
  /** emitSignal 的拒绝带 EmitField；createPost 的敏感词拒绝带 PostField */
  readonly field?: DataErrorField
  constructor(reason: string, code?: string, field?: DataErrorField) {
    super(reason)
    this.name = 'DataError'
    this.reason = reason
    if (code !== undefined) this.code = code
    if (field !== undefined) this.field = field
  }
}

export interface EnsureVisitorInput {
  id?: string
  name?: string
  avatarSeed?: string
  ageConfirmedAt?: string | null
}

export interface EmitSignalInput {
  slice: SliceKey
  lat: number
  lng: number
  placeLabel: string
  note: string
  need: number
  ttlMinutes: TtlMinutes
  isDemo?: boolean
}

export interface NearbyQuery {
  slice: SliceKey
  origin: { lat: number; lng: number }
  radiusMeters: RadiusMeters
}

export interface ReportInput {
  targetType: ReportTargetType
  targetId: string
  reason: string
}

/**
 * 附近排序（DATA §18.2 修订 §3）：距离档位升序 → 搭子在前 → 真实在演示之前 → createdAt 降序。
 * 站点适配器合并本机演示信号时复用。
 */
export function compareNearby(a: NearbySignal, b: NearbySignal): number {
  return (
    bandOrder[a.distanceBand] - bandOrder[b.distanceBand] ||
    Number(b.initiatorIsBuddy) - Number(a.initiatorIsBuddy) ||
    Number(a.isDemo) - Number(b.isDemo) ||
    b.createdAt.localeCompare(a.createdAt)
  )
}

/** 同一访客同时进行中的信号上限（另加每切片 1 条） */
export const MAX_ACTIVE_SIGNALS = 3

/** 附近列表最多返回多少条（两套实现都截断，DATA §11.4） */
export const NEARBY_LIMIT = 100

/** 搭子列表最多返回多少条（DATA §18.2；两套实现都截断） */
export const BUDDIES_LIMIT = 100

/** 举报理由字数上限（DATA §18.4；两套实现一致） */
export const REPORT_REASON_MAX = 200

/** 地点搜索（DATA §19.1；两套实现一致） */
export const PLACE_QUERY_MAX = 40
export const PLACE_HITS_MAX = 10
export const PLACE_NAME_MAX = 40
export const PLACE_DETAIL_MAX = 60
export const POSTS_PAGE_SIZE = 60
export const POST_TEXT_MAX = 1000
export const POST_TITLE_MAX = 20
export const POST_IMAGES_MAX = 9
export const POST_IMAGE_SIDE_MAX = 4096
export const POST_REF_MAX = 200
/** 不同举报人达到这个数，帖子对作者以外的所有人不可见（DATA §25.1） */
export const POST_AUTO_HIDE_REPORTS = 3
/** 每位访客滚动 1 小时内最多发几帖（DATA §25.1） */
export const POST_HOURLY_LIMIT = 10

/** seed 访客可标记为演示访客；公开的 ensureVisitor 不接受 isDemo */
export interface SeedVisitorInput extends EnsureVisitorInput {
  isDemo?: boolean
}

export interface SeedSignalInput {
  id?: string
  visitorId: string
  slice: SliceKey
  lat: number
  lng: number
  placeLabel: string
  note: string
  need: number
  ttlMinutes: TtlMinutes
  isDemo?: boolean
  createdAt?: string
  expiresAt?: string
}

/** 同 id 已存在则跳过；保留结构校验（图片、切片、地点），不做频控与敏感词（DATA §20.2） */
export interface SeedPostInput {
  id?: string
  visitorId: string
  title?: string | null
  text?: string
  images?: PostImage[]
  video?: PostVideo | null
  slice?: SliceKey | null
  cityId?: string | null
  placeId?: string | null
  aspect?: PostAspect
  likeCount?: number
  isDemo?: boolean
  createdAt?: string
}

export interface SeedInput {
  visitors?: SeedVisitorInput[]
  signals?: SeedSignalInput[]
  posts?: SeedPostInput[]
}

export interface SeedResult {
  visitors: Visitor[]
  signals: SignalView[]
  /** 本次 seed 涉及的帖子（已存在的同 id 帖子也在其中，便于幂等恢复） */
  posts: PostView[]
}

export interface DataStore {
  ensureVisitor(input?: EnsureVisitorInput): Visitor
  getVisitor(visitorId: string): Visitor | null
  updateVisitorName(visitorId: string, name: string): Visitor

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
  getMeetRoomById(visitorId: string, roomId: string): MeetRoomView | null
  listMyMeetRooms(visitorId: string): MeetRoomView[]
  getMeetRoomSnapshot(visitorId: string, roomId: string): MeetRoomSnapshot | null
  listMeetMessages(visitorId: string, roomId: string): MeetMessage[]
  sendMeetMessage(visitorId: string, roomId: string, text: string): MeetMessage

  report(visitorId: string, input: ReportInput): Report
  block(visitorId: string, targetVisitorId: string): Block

  wishBuddy(visitorId: string, roomId: string): BuddyState
  listBuddies(visitorId: string): BuddyView[]
  removeBuddy(visitorId: string, peerId: string): void

  /** 搜索地点（DATA §19.1）：内存实现只搜内置地点表；站点实现代查高德 */
  searchPlaces(visitorId: string, query: string): PlaceHit[]

  /** 广场帖子（DATA §20.1） */
  createPost(visitorId: string, input: CreatePostInput): PostView
  listPosts(viewerId: string, query?: PostQuery): PostPage
  getPost(viewerId: string, postId: string): PostView | null
  deletePost(visitorId: string, postId: string): void

  /** 同感、收藏（DATA §25.1）：只改查看者本人的标记，返回更新后的视图 */
  setPostLike(visitorId: string, postId: string, on: boolean): PostView
  setPostFavorite(visitorId: string, postId: string, on: boolean): PostView
  listMarkedPosts(visitorId: string, kind: PostMarkKind): PostView[]

  /** 仅测试/演示数据注入：绕过敏感词，保留结构校验；站点实现不得提供本方法 */
  seed(input: SeedInput): SeedResult
}

/** 内存实现专属能力：按 id 移除数据。站点实现不提供（演示数据不得进公共库）。 */
export interface MemoryStorePrune {
  prune(input: { signalIds?: string[]; visitorIds?: string[]; postIds?: string[] }): void
}

/** 内存实现专属能力：同感、收藏与举报隐藏的导出与导入（DATA §25.2）。入参由 restoreLocalPostMarks 先校验 */
export interface MemoryStorePostMarks {
  exportPostMarks(visitorId: string): StoredPostMarks
  /** 已有的同一条标记保持原样（幂等）；访客不存在时什么都不做 */
  importPostMarks(visitorId: string, marks: StoredPostMarks): void
}

interface Post {
  id: string
  authorId: string
  title: string | null
  text: string
  images: PostImage[]
  video: PostVideo | null
  slice: SliceKey | null
  cityId: string | null
  placeId: string | null
  likeCount: number
  isDemo: boolean
  createdAt: string
  aspect: PostAspect
}

const POST_INVALID = '内容有误，换一个再试'

/**
 * 图片引用白名单（DATA §20.1 红线）：只认本机图 'idb:<key>' 与内置演示图路径，整串匹配。
 * 用白名单而不是拦 data:/blob:，因为 URL 解析会吞掉控制字符和协议名里的空白，黑名单拦不住；
 * 也挡住第三方地址（查看者的浏览器会去请求，等于跟踪像素）。站点存储的前缀到 M3.5-4 再加。
 */
const IDB_REF = /^idb:[A-Za-z0-9_-]{1,64}$/
const DEMO_REF = /^\/demo\/plaza\/[a-z0-9-]+\.(webp|svg)$/
const DEMO_VIDEO_REF = /^\/demo\/plaza\/[a-z0-9-]+\.(mp4|webm)$/

function isPostImageRef(ref: unknown): ref is string {
  return typeof ref === 'string' && ref.length <= POST_REF_MAX && (IDB_REF.test(ref) || DEMO_REF.test(ref))
}

function isPostVideoRef(ref: unknown): ref is string {
  return typeof ref === 'string' && ref.length <= POST_REF_MAX && (IDB_REF.test(ref) || DEMO_VIDEO_REF.test(ref))
}

/** 视频校验与规整（DATA §23.1）；focal 缺省补 0.5 */
function normalizeVideo(raw: unknown): PostVideo {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new DataError(POST_INVALID, 'invalid_input')
  const v = raw as Record<string, unknown>
  const side = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 8192
  const focal = (n: unknown): number => {
    if (n === undefined) return 0.5
    if (typeof n !== 'number' || !Number.isFinite(n) || n < 0 || n > 1) throw new DataError(POST_INVALID, 'invalid_input')
    return n
  }
  const { ref, posterRef, width, height, durationMs } = v
  if (!isPostVideoRef(ref) || !isPostImageRef(posterRef) || !side(width) || !side(height)) {
    throw new DataError(POST_INVALID, 'invalid_input')
  }
  if (typeof durationMs !== 'number' || !Number.isInteger(durationMs) || durationMs < 1) {
    throw new DataError(POST_INVALID, 'invalid_input')
  }
  if (durationMs > POST_VIDEO_MAX_MS + POST_VIDEO_TOLERANCE_MS) throw new DataError('视频最长 60 秒', 'invalid_input')
  return { ref, posterRef, width, height, durationMs, focalX: focal(v.focalX), focalY: focal(v.focalY) }
}

/**
 * 看不见的字符（DATA §25.1）：能凑字数、拆开敏感词、反转显示顺序。
 * STRIPPED 直接从存下来的文本里去掉：软连字符、组合用字形连接符、阿拉伯字母标记、韩文填充符、蒙古文元音分隔符、
 * 零宽空格与零宽不连字、方向标记与双向控制字符、词连接符与不可见运算符、BOM、语言标签。
 * EMOJI_GLUE 是组成表情的字符（零宽连接符、变体选择符、旗帜用的标签字符），去掉会把组合表情拆散，所以保留在存下来的文本里，
 * 只在判空与敏感词检查时按去掉后的文本算
 */
const STRIPPED_CHARS =
  /\u034F|[\u00AD\u061C\u115F\u1160\u180E\u200B\u200C\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\u3164\uFEFF\uFFA0\u{E0000}-\u{E001F}]/gu
const EMOJI_GLUE = /\u200D|[\uFE00-\uFE0F]|[\u{E0020}-\u{E007F}]/gu

/** 判空与敏感词检查用的文本：再去掉 EMOJI_GLUE */
function bareText(text: string): string {
  return text.replace(EMOJI_GLUE, '')
}

export interface NormalizedPostText {
  /** 空白折成一个空格后去首尾；'' = 没有标题 */
  title: string
  /** 去首尾空白；'' = 没有正文 */
  text: string
  /** 按存下来的文本的码点数，界面计数直接用 */
  titleLength: number
  textLength: number
}

/**
 * 帖子标题与正文的规整（DATA §25.1）：createPost、seed、restoreLocalPosts 共用，界面字数计数也用它。
 * 先去 STRIPPED_CHARS，再去首尾空白，再数字数；去掉 EMOJI_GLUE 后为空的按空处理。不是字符串的按空处理，类型由调用方另行校验。
 */
export function normalizePostText(input: { title?: unknown; text?: unknown }): NormalizedPostText {
  const clean = (value: unknown): string => (typeof value === 'string' ? value.replace(STRIPPED_CHARS, '') : '')
  const blankToEmpty = (value: string): string => (bareText(value).trim() === '' ? '' : value)
  const title = blankToEmpty(clean(input.title).replace(/\s+/g, ' ').trim())
  const text = blankToEmpty(clean(input.text).trim())
  return { title, text, titleLength: [...title].length, textLength: [...text].length }
}

/** 帖子结构校验（createPost 与 seed 共用，restoreLocalPosts 经 seed 也走这里）；返回规整后的字段 */
function normalizePost(input: CreatePostInput): {
  title: string | null
  text: string
  images: PostImage[]
  video: PostVideo | null
  slice: SliceKey | null
  cityId: string | null
  placeId: string | null
  aspect: PostAspect
} {
  const rawTitle = input.title ?? null
  if (rawTitle !== null && typeof rawTitle !== 'string') throw new DataError(POST_INVALID, 'invalid_input')
  const rawText = input.text ?? ''
  if (typeof rawText !== 'string') throw new DataError(POST_INVALID, 'invalid_input')
  const { title, text, titleLength, textLength } = normalizePostText({ title: rawTitle, text: rawText })
  if (titleLength > POST_TITLE_MAX) throw new DataError(`标题最多 ${POST_TITLE_MAX} 字`, 'invalid_input')
  if (textLength > POST_TEXT_MAX) throw new DataError(`最多 ${POST_TEXT_MAX} 字`, 'invalid_input')
  const rawImages = input.images ?? []
  if (!Array.isArray(rawImages)) throw new DataError(POST_INVALID, 'invalid_input')
  if (rawImages.length > POST_IMAGES_MAX) throw new DataError(`最多 ${POST_IMAGES_MAX} 张图`, 'invalid_input')
  const rawVideo = input.video ?? null
  if (rawVideo !== null && rawImages.length > 0) throw new DataError('图片和视频只能选一种', 'invalid_input')
  if (title === '' && text === '' && rawImages.length === 0 && rawVideo === null) {
    throw new DataError('写点什么，或者加一张图、一段视频', 'invalid_input')
  }
  const images: PostImage[] = rawImages.map((image) => {
    const ref = image?.ref
    const sideOk = (n: unknown): n is number =>
      typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= POST_IMAGE_SIDE_MAX
    if (!isPostImageRef(ref) || !sideOk(image.width) || !sideOk(image.height)) {
      throw new DataError(POST_INVALID, 'invalid_input')
    }
    return { ref, width: image.width, height: image.height }
  })
  const slice = input.slice ?? null
  if (slice !== null && !SLICES.some((item) => item.key === slice)) throw new DataError(POST_INVALID, 'invalid_input')
  let cityId = input.cityId ?? null
  const placeId = input.placeId ?? null
  if (cityId !== null && !CITIES.some((city) => city.id === cityId)) throw new DataError(POST_INVALID, 'invalid_input')
  if (placeId !== null) {
    const place = PLACES.find((item) => item.id === placeId)
    if (!place) throw new DataError(POST_INVALID, 'invalid_input')
    cityId = place.cityId // 两者矛盾按 placeId 为准
  }
  if (input.aspect !== undefined && !isPostAspect(input.aspect)) throw new DataError(POST_INVALID, 'invalid_input')
  const video = rawVideo === null ? null : normalizeVideo(rawVideo)
  const first = images[0]
  const aspect =
    input.aspect ??
    (first
      ? closestPostAspect(first.width, first.height)
      : video
        ? closestPostAspect(video.width, video.height)
        : POST_ASPECT_DEFAULT)
  return { title: title === '' ? null : title, text, images, video, slice, cityId, placeId, aspect }
}

export interface MemoryStoreOptions {
  now?: () => number
}

const SIGNAL_GRID_METERS = 200
const ORIGIN_GRID_METERS = 100
const ROOM_READONLY_MS = 2 * 60 * 60 * 1000
const AUTO_REMOVE_REPORTS = 3

const NAME_ADJECTIVES: readonly string[] = [
  '散步', '发呆', '晒太阳', '买咖啡', '夜跑', '投篮',
  '摸鱼', '元气满满', '遛弯', '拉伸', '追风', '看云',
  '哼歌', '蹦跶', '犯困', '充电', '冒雨', '追日落', '打哈欠', '躲进云里',
]
const NAME_ANIMALS: readonly string[] = [
  '企鹅', '柴犬', '橘猫', '柯基', '考拉', '羊驼',
  '海鸥', '刺猬', '松鼠', '仓鼠', '水獭', '火烈鸟',
  '熊猫', '浣熊', '兔子', '狐狸', '猫头鹰', '水豚', '小恐龙', '金毛',
]

function pick(list: readonly string[]): string {
  const item = list[Math.floor(Math.random() * list.length)]
  return item ?? '散步的企鹅'
}

function lengthProblem(text: string, max: number, label: string): string | null {
  return [...text].length > max ? `${label}不能超过 ${max} 字` : null
}

function textProblem(text: string, max: number, label: string): string | null {
  const tooLong = lengthProblem(text, max, label)
  if (tooLong) return tooLong
  const hit = containsSensitive(text)
  return hit ? `${label}包含敏感词「${hit}」，请修改后重试` : null
}

/** 按码点截断 */
function clipChars(text: string, max: number): string {
  const chars = [...text]
  return chars.length > max ? chars.slice(0, max).join('') : text
}

function checkLength(text: string, max: number, label: string): void {
  const problem = lengthProblem(text, max, label)
  if (problem) throw new DataError(problem)
}

function checkText(text: string, max: number, label: string): void {
  const problem = textProblem(text, max, label)
  if (problem) throw new DataError(problem)
}

function sliceProblem(slice: SliceKey): string | null {
  return SLICES.some((item) => item.key === slice) ? null : '未知的话题'
}

function needProblem(need: number): string | null {
  return Number.isInteger(need) && need >= 1 && need <= 9 ? null : '还缺的人数需要是 1–9 的整数'
}

function ttlProblem(ttlMinutes: TtlMinutes): string | null {
  return (TTL_MINUTES as readonly number[]).includes(ttlMinutes) ? null : '有效期只能是 15/30/60/120 分钟'
}

function latLngProblem(lat: number, lng: number): string | null {
  return Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180
    ? null
    : '定位坐标无效，请重新定位或手动选择地标'
}

/** emitSignal 的参数拒绝：code 与站点 400 对应，并带出错字段 */
function checkEmitField(field: EmitField, problem: string | null): void {
  if (problem) throw new DataError(problem, 'invalid_input', field)
}

interface BuddyWish {
  wisherId: string
  targetId: string
  roomId: string
  createdAt: string
}

/** aId < bId（按字符串排序），与站点表 app.buddies 一致（DATA §18.4） */
interface BuddyPair {
  aId: string
  bId: string
  roomId: string
  createdAt: string
}

function orderedPair(x: string, y: string): [string, string] {
  return x < y ? [x, y] : [y, x]
}

function pairKey(x: string, y: string): string {
  const [a, b] = orderedPair(x, y)
  return `${a}|${b}`
}

export function createMemoryStore(
  options: MemoryStoreOptions = {},
): DataStore & MemoryStorePrune & MemoryStorePostMarks {
  const now = options.now ?? ((): number => Date.now())
  const iso = (): string => new Date(now()).toISOString()

  const visitors = new Map<string, Visitor>()
  const signals = new Map<string, Signal>()
  const responses = new Map<string, Response>()
  const rooms = new Map<string, MeetRoom>()
  const messages = new Map<string, MeetMessage>()
  const reports = new Map<string, Report>()
  const blocks = new Map<string, Block>()
  const posts = new Map<string, Post>()
  /** 「下次还约」意愿，按「谁 → 对谁」一条，键 `${wisherId}:${targetId}`（DATA §18.1） */
  const wishes = new Map<string, BuddyWish>()
  /** 搭子关系，按无序的一对人一条，键见 pairKey */
  const buddies = new Map<string, BuddyPair>()
  /**
   * 帖子的同感、收藏（帖子 id → 访客 id → 点的时刻）与举报隐藏（帖子 id → 举报过的访客，DATA §25.1）。
   * 按帖子 id 记、不挂在帖子上：演示帖被清掉后记录仍在，同 id 重建后照常生效（修 L-2）
   */
  const postLikes = new Map<string, Map<string, string>>()
  const postFavorites = new Map<string, Map<string, string>>()
  const postHides = new Map<string, Set<string>>()

  function requireVisitor(visitorId: string): Visitor {
    const visitor = visitors.get(visitorId)
    if (!visitor) throw new DataError('访客不存在')
    return visitor
  }

  function isBlocked(a: string, b: string): boolean {
    return blocks.has(`${a}:${b}`) || blocks.has(`${b}:${a}`)
  }

  /** 互为搭子；有拉黑关系时一律不算（终态不变量本就保证两者不并存，这里再挡一次） */
  function areBuddies(a: string, b: string): boolean {
    return a !== b && buddies.has(pairKey(a, b)) && !isBlocked(a, b)
  }

  /** 删掉这对人的搭子关系与双方互相的意愿（removeBuddy、block 共用） */
  function dropBuddyPair(a: string, b: string): void {
    buddies.delete(pairKey(a, b))
    wishes.delete(`${a}:${b}`)
    wishes.delete(`${b}:${a}`)
  }

  /** 双方在这间房里各发过至少一条消息 */
  function isMet(room: MeetRoom): boolean {
    let initiatorSpoke = false
    let responderSpoke = false
    for (const message of messages.values()) {
      if (message.roomId !== room.id) continue
      if (message.senderId === room.initiatorId) initiatorSpoke = true
      else if (message.senderId === room.responderId) responderSpoke = true
      if (initiatorSpoke && responderSpoke) return true
    }
    return false
  }

  /** 读取时惰性过期：把到期仍 active 的信号落为 expired */
  function expireOverdue(): void {
    const t = now()
    for (const signal of signals.values()) {
      if (signal.status === 'active' && Date.parse(signal.expiresAt) <= t) {
        signal.status = 'expired'
        signal.endedAt = signal.expiresAt
      }
    }
  }

  function publicOf(visitor: Visitor): VisitorPublic {
    return { id: visitor.id, name: visitor.name, avatarSeed: visitor.avatarSeed, isDemo: visitor.isDemo }
  }

  function requirePostVisitor(visitorId: string): void {
    if (!visitors.has(visitorId)) throw new DataError('身份校验失败，请重新进入', 'unauthorized')
  }

  /** 举报过这条帖子的不同访客数（DATA §25.1）；恢复出来的隐藏记录不算举报 */
  function postReporterCount(postId: string): number {
    const reporters = new Set<string>()
    for (const report of reports.values()) {
      if (report.targetType === 'post' && report.targetId === postId) reporters.add(report.reporterId)
    }
    return reporters.size
  }

  /**
   * 帖子对查看者是否可见（getPost、listPosts、listMarkedPosts、同感收藏与举报共用，DATA §25.1）：
   * 作者本人恒可见；否则任一方向拉黑、本人举报过、或被 POST_AUTO_HIDE_REPORTS 个不同的人举报过都不可见
   */
  function canSeePost(post: Post, viewerId: string): boolean {
    if (post.authorId === viewerId) return true
    if (isBlocked(viewerId, post.authorId)) return false
    if (postHides.get(post.id)?.has(viewerId)) return false
    return postReporterCount(post.id) < POST_AUTO_HIDE_REPORTS
  }

  /** 可见的帖子；不存在与不可见不区分 */
  function requireVisiblePost(postId: string, viewerId: string): Post {
    const post = posts.get(postId)
    if (!post || !canSeePost(post, viewerId)) throw new DataError('帖子不存在', 'not_found')
    return post
  }

  /** 同感、收藏共用：on 为真时记下（已有则保留原时刻），为假时删掉 */
  function setMark(marks: Map<string, Map<string, string>>, postId: string, visitorId: string, on: boolean): void {
    const byVisitor = marks.get(postId)
    if (on) {
      if (byVisitor?.has(visitorId)) return
      if (byVisitor) byVisitor.set(visitorId, iso())
      else marks.set(postId, new Map([[visitorId, iso()]]))
      return
    }
    byVisitor?.delete(visitorId)
    if (byVisitor?.size === 0) marks.delete(postId)
  }

  /** 某位访客的全部标记，按点的时刻降序（同刻按帖子 id） */
  function marksOf(marks: Map<string, Map<string, string>>, visitorId: string): { postId: string; at: string }[] {
    const result: { postId: string; at: string }[] = []
    for (const [postId, byVisitor] of marks) {
      const at = byVisitor.get(visitorId)
      if (at !== undefined) result.push({ postId, at })
    }
    result.sort((a, b) => b.at.localeCompare(a.at) || a.postId.localeCompare(b.postId))
    return result
  }

  function hidePostFor(postId: string, visitorId: string): void {
    const hiders = postHides.get(postId)
    if (hiders) hiders.add(visitorId)
    else postHides.set(postId, new Set([visitorId]))
  }

  /** 举报帖子（DATA §25.1）：举报人立刻看不到；不同举报人够数后对作者以外的所有人不可见。演示帖同样可以举报 */
  function reportPost(visitorId: string, input: ReportInput): Report {
    const post = posts.get(input.targetId)
    if (!post) throw new DataError('举报目标不存在', 'not_found')
    // 重复举报返回原记录：举报后帖子对本人已不可见，所以先查重再看可见性
    for (const existing of reports.values()) {
      if (existing.reporterId === visitorId && existing.targetType === 'post' && existing.targetId === post.id) {
        hidePostFor(post.id, visitorId)
        return { ...existing }
      }
    }
    if (!canSeePost(post, visitorId)) throw new DataError('举报目标不存在', 'not_found')
    if (post.authorId === visitorId) throw new DataError('不能举报自己的帖子', 'forbidden')
    const report: Report = {
      id: newId(),
      reporterId: visitorId,
      targetType: 'post',
      targetId: post.id,
      reason: input.reason,
      createdAt: iso(),
    }
    reports.set(report.id, report)
    hidePostFor(post.id, visitorId)
    return { ...report }
  }

  /** 这条帖子的全部同感、收藏、举报隐藏与举报记录（deletePost 用） */
  function dropPostMarks(postId: string): void {
    postLikes.delete(postId)
    postFavorites.delete(postId)
    postHides.delete(postId)
    for (const [id, report] of reports) {
      if (report.targetType === 'post' && report.targetId === postId) reports.delete(id)
    }
  }

  function postView(post: Post, viewerId: string): PostView {
    const author = visitors.get(post.authorId)
    const city = post.cityId ? CITIES.find((item) => item.id === post.cityId) : undefined
    const place = post.placeId ? PLACES.find((item) => item.id === post.placeId) : undefined
    const placeLabel = city ? (place ? `${city.name} · ${place.name}` : city.name) : null
    const likers = postLikes.get(post.id)
    return {
      id: post.id,
      author: author ? publicOf(author) : fallbackPublic(post.authorId),
      title: post.title,
      text: post.text,
      images: post.images.map((image) => ({ ...image })),
      video: post.video ? { ...post.video } : null,
      slice: post.slice,
      cityId: post.cityId,
      placeId: post.placeId,
      placeLabel,
      // 隐私（DATA §25.1）：数量只含同感；收藏、举报都不进任何旁人能看到的字段
      likeCount: post.likeCount + (likers?.size ?? 0),
      liked: likers?.has(viewerId) ?? false,
      favorited: postFavorites.get(post.id)?.has(viewerId) ?? false,
      isDemo: post.isDemo,
      isMine: post.authorId === viewerId,
      createdAt: post.createdAt,
      aspect: post.aspect,
    }
  }

  function fallbackPublic(visitorId: string): VisitorPublic {
    return { id: visitorId, name: '未知访客', avatarSeed: visitorId, isDemo: false }
  }

  function responseCountOf(signalId: string, initiatorId?: string): number {
    let count = 0
    for (const response of responses.values()) {
      if (response.signalId !== signalId || response.status === 'declined') continue
      if (initiatorId !== undefined && isBlocked(initiatorId, response.responderId)) continue
      count += 1
    }
    return count
  }

  /** 还缺几人：已同意且未与发起人拉黑的回应才占名额；拉黑后名额回升（DATA §16.1） */
  function remainingOf(signal: Signal): number {
    let accepted = 0
    for (const response of responses.values()) {
      if (response.signalId !== signal.id || response.status !== 'accepted') continue
      if (isBlocked(signal.visitorId, response.responderId)) continue
      accepted += 1
    }
    return Math.max(0, signal.need - accepted)
  }

  function myResponseOf(signal: Signal, viewerId: string | undefined): ResponseStatus | null {
    if (viewerId === undefined || viewerId === signal.visitorId) return null
    return findResponse(signal.id, viewerId)?.status ?? null
  }

  function toView(signal: Signal, viewerId?: string): SignalView {
    const initiator = visitors.get(signal.visitorId)
    return {
      id: signal.id,
      slice: signal.slice,
      initiator: initiator ? publicOf(initiator) : fallbackPublic(signal.visitorId),
      placeLabel: signal.placeLabel,
      note: signal.note,
      need: signal.need,
      remaining: remainingOf(signal),
      ttlMinutes: signal.ttlMinutes,
      status: signal.status,
      isDemo: signal.isDemo,
      responseCount: responseCountOf(signal.id, signal.visitorId),
      myResponse: myResponseOf(signal, viewerId),
      initiatorIsBuddy: viewerId !== undefined && areBuddies(viewerId, signal.visitorId),
      expiresAt: signal.expiresAt,
      endedAt: signal.endedAt,
      createdAt: signal.createdAt,
    }
  }

  function checkSlice(slice: SliceKey): void {
    const problem = sliceProblem(slice)
    if (problem) throw new DataError(problem)
  }

  function checkNeed(need: number): void {
    const problem = needProblem(need)
    if (problem) throw new DataError(problem)
  }

  function checkTtl(ttlMinutes: TtlMinutes): void {
    const problem = ttlProblem(ttlMinutes)
    if (problem) throw new DataError(problem)
  }

  function checkLatLng(lat: number, lng: number): void {
    const problem = latLngProblem(lat, lng)
    if (problem) throw new DataError(problem)
  }

  function requireSignal(signalId: string): Signal {
    const signal = signals.get(signalId)
    if (!signal) throw new DataError('信号不存在', 'not_found')
    return signal
  }

  function findResponse(signalId: string, responderId: string): Response | undefined {
    for (const response of responses.values()) {
      if (response.signalId === signalId && response.responderId === responderId) return response
    }
    return undefined
  }

  function findRoom(signalId: string, responderId: string): MeetRoom | undefined {
    for (const room of rooms.values()) {
      if (room.signalId === signalId && room.responderId === responderId) return room
    }
    return undefined
  }

  /** 房间不存在与查看者不是双方之一（含查看者不存在）不可区分，一律 not_found（DATA §17.2） */
  function requireRoomParty(roomId: string, visitorId: string): MeetRoom {
    const room = rooms.get(roomId)
    if (!room || (room.initiatorId !== visitorId && room.responderId !== visitorId)) {
      throw new DataError('接头房间不存在', 'not_found')
    }
    return room
  }

  /** 信号结束（以 endedAt 为准）起满 2 小时的时刻；信号仍 active 或已不存在 → null */
  function readOnlyAtMs(signal: Signal | undefined): number | null {
    return signal?.endedAt ? Date.parse(signal.endedAt) + ROOM_READONLY_MS : null
  }

  function requireWritableRoom(roomId: string, visitorId: string): MeetRoom {
    const room = requireRoomParty(roomId, visitorId)
    if (isBlocked(room.initiatorId, room.responderId)) {
      throw new DataError('双方已拉黑，无法继续发消息', 'forbidden')
    }
    const readOnlyAt = readOnlyAtMs(signals.get(room.signalId))
    if (readOnlyAt !== null && now() > readOnlyAt) {
      throw new DataError('信号结束已超过 2 小时，接头房间已转为只读', 'conflict')
    }
    return room
  }

  /** 房间的最后一条消息；同刻取后写入的（messages 按写入顺序迭代） */
  function lastMessageOf(roomId: string): MeetMessage | undefined {
    let last: MeetMessage | undefined
    for (const message of messages.values()) {
      if (message.roomId !== roomId) continue
      if (!last || message.createdAt >= last.createdAt) last = message
    }
    return last
  }

  /** 按查看者视角组装房间视图；查看者须是双方之一，信号缺失（不应发生）返回 null */
  function toRoomView(room: MeetRoom, viewerId: string): MeetRoomView | null {
    const signal = signals.get(room.signalId)
    if (!signal) return null
    const role = room.initiatorId === viewerId ? 'initiator' : 'responder'
    const peerId = role === 'initiator' ? room.responderId : room.initiatorId
    const peer = visitors.get(peerId)
    const readOnlyAt = readOnlyAtMs(signal)
    const last = lastMessageOf(room.id)
    return {
      id: room.id,
      signalId: room.signalId,
      role,
      peer: peer ? publicOf(peer) : fallbackPublic(peerId),
      slice: signal.slice,
      placeLabel: signal.placeLabel,
      isDemo: signal.isDemo || peer?.isDemo === true,
      signalStatus: signal.status,
      readOnly: readOnlyAt !== null && now() > readOnlyAt,
      readOnlyAt: readOnlyAt === null ? null : new Date(readOnlyAt).toISOString(),
      lastMessage: last ? { senderId: last.senderId, text: last.text, createdAt: last.createdAt } : null,
      lastActivityAt: last?.createdAt ?? room.createdAt,
      createdAt: room.createdAt,
      met: isMet(room),
      // 只看查看者本人的意愿；对方点没点不影响查看者拿到的任何字段（DATA §18.1 红线）
      myWish: wishes.has(`${viewerId}:${peerId}`),
      isBuddy: areBuddies(viewerId, peerId),
    }
  }

  /** 房间消息，createdAt 升序；sort 稳定且 messages 按写入顺序迭代，同刻保持写入先后 */
  function messagesOf(roomId: string): MeetMessage[] {
    const result: MeetMessage[] = []
    for (const message of messages.values()) {
      if (message.roomId === roomId) result.push({ ...message })
    }
    result.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    return result
  }

  /** 查看者是双方之一且双方无拉黑关系 */
  function canSeeRoom(room: MeetRoom, viewerId: string): boolean {
    if (room.initiatorId !== viewerId && room.responderId !== viewerId) return false
    return !isBlocked(room.initiatorId, room.responderId)
  }

  function generateName(): string {
    const used = new Set<string>()
    for (const visitor of visitors.values()) used.add(visitor.name)
    for (let attempt = 0; attempt < 50; attempt += 1) {
      const name = `${pick(NAME_ADJECTIVES)}的${pick(NAME_ANIMALS)}`
      if (!used.has(name)) return name
    }
    return `${pick(NAME_ADJECTIVES)}的${pick(NAME_ANIMALS)}${Math.floor(1000 + Math.random() * 9000)}`
  }

  function checkVisitorName(raw: string): string {
    const name = raw.trim()
    if (!name) throw new DataError('代号不能为空')
    checkText(name, 20, '代号')
    return name
  }

  function requireAdult(visitor: Visitor): void {
    if (!visitor.ageConfirmedAt) throw new DataError('请先确认年满 18 岁', 'forbidden')
  }

  function ensureVisitorImpl(input: SeedVisitorInput, fromSeed = false): Visitor {
    if (input.id) {
      const existing = visitors.get(input.id)
      if (existing) {
        if (input.ageConfirmedAt && !existing.ageConfirmedAt) {
          existing.ageConfirmedAt = input.ageConfirmedAt
        }
        return { ...existing }
      }
    }
    return { ...createVisitor(input, fromSeed) }
  }

  function createVisitor(input: SeedVisitorInput, fromSeed: boolean): Visitor {
    const id = input.id ?? newId()
    const given = input.name?.trim()
    let name: string
    if (!given) name = generateName()
    else if (fromSeed) {
      checkLength(given, 20, '代号')
      name = given
    } else name = checkVisitorName(given)
    const visitor: Visitor = {
      id,
      name,
      avatarSeed: input.avatarSeed ?? newAvatarSeed(),
      ageConfirmedAt: input.ageConfirmedAt ?? null,
      // 只有 seed 能标演示访客；公开的 ensureVisitor 即使运行时多传 isDemo 也忽略
      isDemo: fromSeed && input.isDemo === true,
      createdAt: iso(),
    }
    visitors.set(id, visitor)
    return visitor
  }

  function buildSignal(input: {
    id?: string
    visitorId: string
    slice: SliceKey
    lat: number
    lng: number
    placeLabel: string
    note: string
    need: number
    ttlMinutes: TtlMinutes
    isDemo: boolean
    createdAt: string
    expiresAt?: string
  }): Signal {
    checkSlice(input.slice)
    checkLatLng(input.lat, input.lng)
    checkNeed(input.need)
    checkTtl(input.ttlMinutes)
    requireVisitor(input.visitorId)
    const createdAtMs = Date.parse(input.createdAt)
    if (Number.isNaN(createdAtMs)) throw new DataError('createdAt 时间无效')
    const expiresAt = input.expiresAt ?? new Date(createdAtMs + input.ttlMinutes * 60_000).toISOString()
    const expiresAtMs = Date.parse(expiresAt)
    if (Number.isNaN(expiresAtMs)) throw new DataError('expiresAt 时间无效')
    const snapped = snapToGrid(input.lat, input.lng, SIGNAL_GRID_METERS)
    const alreadyEnded = now() >= expiresAtMs
    return {
      id: input.id ?? newId(),
      visitorId: input.visitorId,
      slice: input.slice,
      latGrid: snapped.lat,
      lngGrid: snapped.lng,
      placeLabel: input.placeLabel,
      note: input.note,
      need: input.need,
      ttlMinutes: input.ttlMinutes,
      status: alreadyEnded ? 'expired' : 'active',
      isDemo: input.isDemo,
      expiresAt,
      createdAt: input.createdAt,
      endedAt: alreadyEnded ? expiresAt : null,
    }
  }

  return {
    ensureVisitor(input: EnsureVisitorInput = {}): Visitor {
      return ensureVisitorImpl(input)
    },

    getVisitor(visitorId: string): Visitor | null {
      const visitor = visitors.get(visitorId)
      return visitor ? { ...visitor } : null
    },

    updateVisitorName(visitorId: string, name: string): Visitor {
      const visitor = requireVisitor(visitorId)
      visitor.name = checkVisitorName(name)
      return { ...visitor }
    },

    getNearbySignals(viewerId: string, query: NearbyQuery): NearbySignal[] {
      expireOverdue()
      requireVisitor(viewerId)
      checkSlice(query.slice)
      checkLatLng(query.origin.lat, query.origin.lng)
      if (!(RADIUS_OPTIONS as readonly number[]).includes(query.radiusMeters)) {
        throw new DataError('无效的搜索半径')
      }
      const origin = snapToGrid(query.origin.lat, query.origin.lng, ORIGIN_GRID_METERS)
      const box = boundingBox(origin.lat, origin.lng, query.radiusMeters)
      const result: NearbySignal[] = []
      for (const signal of signals.values()) {
        if (signal.status !== 'active') continue
        if (signal.slice !== query.slice) continue
        if (signal.visitorId === viewerId) continue
        if (isBlocked(viewerId, signal.visitorId)) continue
        if (!inBoundingBox(signal.latGrid, signal.lngGrid, box)) continue
        const meters = haversineMeters(origin.lat, origin.lng, signal.latGrid, signal.lngGrid)
        if (meters > query.radiusMeters) continue
        result.push({ ...toView(signal, viewerId), distanceBand: distanceBand(meters) })
      }
      result.sort(compareNearby)
      return result.slice(0, NEARBY_LIMIT)
    },

    emitSignal(visitorId: string, input: EmitSignalInput): SignalView {
      expireOverdue()
      requireAdult(requireVisitor(visitorId))
      // 校验顺序与站点实现一致；每类拒绝带 code 与 field（DATA §13.1）
      const placeLabel = input.placeLabel.trim()
      checkEmitField('placeLabel', placeLabel ? textProblem(placeLabel, 30, '地标') : '请填写一个模糊地标')
      const note = input.note.trim()
      checkEmitField('note', textProblem(note, 40, '一句话'))
      checkEmitField('slice', sliceProblem(input.slice))
      checkEmitField('place', latLngProblem(input.lat, input.lng))
      checkEmitField('need', needProblem(input.need))
      checkEmitField('ttl', ttlProblem(input.ttlMinutes))
      const createdAtMs = now()
      const signal = buildSignal({
        visitorId,
        slice: input.slice,
        lat: input.lat,
        lng: input.lng,
        placeLabel,
        note,
        need: input.need,
        ttlMinutes: input.ttlMinutes,
        isDemo: input.isDemo ?? false,
        createdAt: new Date(createdAtMs).toISOString(),
      })
      // 同切片至多 1 条、总数至多 MAX_ACTIVE_SIGNALS；不结束旧信号
      let activeCount = 0
      for (const old of signals.values()) {
        if (old.visitorId !== visitorId || old.status !== 'active') continue
        if (old.slice === signal.slice) {
          const name = SLICES.find((def) => def.key === signal.slice)?.name ?? ''
          throw new DataError(`你已有一条进行中的「${name}」信号，结束它后再发`, 'conflict', 'slice')
        }
        activeCount += 1
      }
      if (activeCount >= MAX_ACTIVE_SIGNALS) {
        throw new DataError(`最多同时进行 ${MAX_ACTIVE_SIGNALS} 条信号，先结束一条再发`, 'conflict', 'slice')
      }
      signals.set(signal.id, signal)
      return toView(signal)
    },

    collapseSignal(visitorId: string, signalId: string): void {
      expireOverdue()
      requireVisitor(visitorId)
      const signal = requireSignal(signalId)
      if (signal.visitorId !== visitorId) throw new DataError('只能结束自己发起的信号')
      if (signal.status !== 'active') throw new DataError('该信号已经结束', 'conflict')
      signal.status = 'collapsed'
      signal.endedAt = iso()
    },

    getSignal(viewerId: string, signalId: string): SignalView | null {
      expireOverdue()
      const signal = signals.get(signalId)
      if (!signal) return null
      if (signal.visitorId !== viewerId) {
        if (signal.status === 'removed') return null
        if (isBlocked(viewerId, signal.visitorId)) return null
      }
      return toView(signal, viewerId)
    },

    listMySignals(visitorId: string): SignalView[] {
      expireOverdue()
      requireVisitor(visitorId)
      const mine: SignalView[] = []
      for (const signal of signals.values()) {
        if (signal.visitorId === visitorId) mine.push(toView(signal))
      }
      mine.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      return mine
    },

    respond(visitorId: string, signalId: string): Response {
      expireOverdue()
      requireAdult(requireVisitor(visitorId))
      const signal = requireSignal(signalId)
      if (signal.visitorId === visitorId) throw new DataError('不能回应自己发起的信号', 'forbidden')
      if (isBlocked(visitorId, signal.visitorId)) throw new DataError('双方存在拉黑关系，无法回应', 'forbidden')
      if (signal.status === 'removed') throw new DataError('该信号不可用', 'not_found')
      if (signal.status !== 'active') throw new DataError('该信号已经结束', 'conflict')
      const existing = findResponse(signalId, visitorId)
      // 幂等：pending/accepted 原样返回（人齐后也一样）
      if (existing && existing.status !== 'declined') return { ...existing }
      // 人齐后不再接受新举手，被婉拒的也不能再举手（DATA §16.1）
      if (remainingOf(signal) === 0) throw new DataError('人齐了，这条信号不再接受新的回应', 'conflict')
      if (existing) {
        // 只剩 declined：允许重新举手
        existing.status = 'pending'
        existing.createdAt = iso()
        return { ...existing }
      }
      const response: Response = {
        id: newId(),
        signalId,
        responderId: visitorId,
        status: 'pending',
        createdAt: iso(),
      }
      responses.set(response.id, response)
      return { ...response }
    },

    listResponses(viewerId: string, signalId: string): ResponseView[] {
      expireOverdue()
      requireVisitor(viewerId)
      const signal = requireSignal(signalId)
      if (signal.visitorId !== viewerId) throw new DataError('只有发起人能查看回应列表', 'forbidden')
      const result: ResponseView[] = []
      for (const response of responses.values()) {
        if (response.signalId !== signalId) continue
        if (isBlocked(signal.visitorId, response.responderId)) continue
        const responder = visitors.get(response.responderId)
        result.push({
          ...response,
          responder: responder ? publicOf(responder) : fallbackPublic(response.responderId),
        })
      }
      result.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      return result
    },

    accept(visitorId: string, responseId: string): MeetRoom {
      expireOverdue()
      const response = responses.get(responseId)
      if (!response) throw new DataError('回应记录不存在', 'not_found')
      const signal = requireSignal(response.signalId)
      if (signal.visitorId !== visitorId) throw new DataError('只有发起人能处理回应', 'forbidden')
      if (isBlocked(visitorId, response.responderId)) throw new DataError('双方存在拉黑关系，无法同意加入', 'forbidden')
      if (signal.status !== 'active') throw new DataError('信号已结束，无法再同意加入', 'conflict')
      if (response.status === 'declined') throw new DataError('该回应已被婉拒，无法再同意', 'conflict')
      const existingRoom = findRoom(response.signalId, response.responderId)
      if (response.status === 'accepted' && existingRoom) return { ...existingRoom }
      if (response.status !== 'accepted' && remainingOf(signal) === 0) {
        throw new DataError('人已经齐了，无法再同意', 'conflict')
      }
      response.status = 'accepted'
      if (existingRoom) return { ...existingRoom }
      const room: MeetRoom = {
        id: newId(),
        signalId: response.signalId,
        initiatorId: visitorId,
        responderId: response.responderId,
        createdAt: iso(),
      }
      rooms.set(room.id, room)
      return { ...room }
    },

    decline(visitorId: string, responseId: string): Response {
      expireOverdue()
      const response = responses.get(responseId)
      if (!response) throw new DataError('回应记录不存在', 'not_found')
      const signal = requireSignal(response.signalId)
      if (signal.visitorId !== visitorId) throw new DataError('只有发起人能处理回应', 'forbidden')
      if (response.status === 'accepted') throw new DataError('该回应已被同意，无法再婉拒', 'conflict')
      response.status = 'declined'
      return { ...response }
    },

    getMeetRoom(visitorId: string, signalId: string): MeetRoom | null {
      expireOverdue()
      if (!signals.has(signalId)) return null
      const matched: MeetRoom[] = []
      for (const room of rooms.values()) {
        if (room.signalId !== signalId) continue
        // 非双方、双方拉黑的房间都当作不存在（DATA §2.1）
        if (!canSeeRoom(room, visitorId)) continue
        matched.push(room)
      }
      matched.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      const latest = matched[0]
      return latest ? { ...latest } : null
    },

    getMeetRoomById(visitorId: string, roomId: string): MeetRoomView | null {
      expireOverdue()
      // 不存在、非双方、拉黑一律 null，不泄露房间是否存在（DATA §15.2）
      const room = rooms.get(roomId)
      if (!room || !canSeeRoom(room, visitorId)) return null
      return toRoomView(room, visitorId)
    },

    listMyMeetRooms(visitorId: string): MeetRoomView[] {
      expireOverdue()
      requireVisitor(visitorId)
      const result: MeetRoomView[] = []
      for (const room of rooms.values()) {
        if (!canSeeRoom(room, visitorId)) continue
        const view = toRoomView(room, visitorId)
        if (view) result.push(view)
      }
      result.sort(
        (a, b) => b.lastActivityAt.localeCompare(a.lastActivityAt) || b.createdAt.localeCompare(a.createdAt),
      )
      return result
    },

    getMeetRoomSnapshot(visitorId: string, roomId: string): MeetRoomSnapshot | null {
      expireOverdue()
      // 可见性与 getMeetRoomById 相同；先确认可见再读消息（DATA §17.1）
      const room = rooms.get(roomId)
      if (!room || !canSeeRoom(room, visitorId)) return null
      const view = toRoomView(room, visitorId)
      return view ? { room: view, messages: messagesOf(room.id) } : null
    },

    listMeetMessages(visitorId: string, roomId: string): MeetMessage[] {
      expireOverdue()
      const room = requireRoomParty(roomId, visitorId)
      if (isBlocked(room.initiatorId, room.responderId)) {
        throw new DataError('双方已拉黑，无法查看消息', 'forbidden')
      }
      return messagesOf(room.id)
    },

    sendMeetMessage(visitorId: string, roomId: string, text: string): MeetMessage {
      expireOverdue()
      const room = requireWritableRoom(roomId, visitorId)
      const trimmed = text.trim()
      if (!trimmed) throw new DataError('消息不能为空', 'invalid_input')
      const problem = textProblem(trimmed, 40, '消息')
      if (problem) throw new DataError(problem, 'invalid_input')
      const message: MeetMessage = {
        id: newId(),
        roomId: room.id,
        senderId: visitorId,
        text: trimmed,
        createdAt: iso(),
      }
      messages.set(message.id, message)
      return { ...message }
    },

    report(visitorId: string, input: ReportInput): Report {
      expireOverdue()
      requireVisitor(visitorId)
      // 校验顺序与 code 与站点实现一致（DATA §18.4、§18.6）
      if (input.targetType !== 'signal' && input.targetType !== 'visitor' && input.targetType !== 'post') {
        throw new DataError('未知的举报目标类型', 'invalid_input')
      }
      const reasonProblem = lengthProblem(input.reason, REPORT_REASON_MAX, '举报理由')
      if (reasonProblem) throw new DataError(reasonProblem, 'invalid_input')
      if (input.targetType === 'post') return reportPost(visitorId, input)
      if (input.targetType === 'signal' ? !signals.has(input.targetId) : !visitors.has(input.targetId)) {
        throw new DataError('举报目标不存在', 'not_found')
      }
      if (input.targetType === 'visitor' && input.targetId === visitorId) {
        throw new DataError('不能举报自己', 'forbidden')
      }
      if (input.targetType === 'signal' && signals.get(input.targetId)?.visitorId === visitorId) {
        throw new DataError('不能举报自己发起的信号', 'forbidden')
      }
      for (const existing of reports.values()) {
        if (
          existing.reporterId === visitorId &&
          existing.targetType === input.targetType &&
          existing.targetId === input.targetId
        ) {
          return { ...existing }
        }
      }
      const report: Report = {
        id: newId(),
        reporterId: visitorId,
        targetType: input.targetType,
        targetId: input.targetId,
        reason: input.reason,
        createdAt: iso(),
      }
      reports.set(report.id, report)
      if (input.targetType === 'signal') {
        const reporters = new Set<string>()
        for (const item of reports.values()) {
          if (item.targetType === 'signal' && item.targetId === input.targetId) {
            reporters.add(item.reporterId)
          }
        }
        const signal = signals.get(input.targetId)
        if (signal && signal.status !== 'removed' && reporters.size >= AUTO_REMOVE_REPORTS) {
          signal.status = 'removed'
          signal.endedAt = iso()
        }
      }
      return { ...report }
    },

    block(visitorId: string, targetVisitorId: string): Block {
      requireVisitor(visitorId)
      requireVisitor(targetVisitorId)
      if (visitorId === targetVisitorId) throw new DataError('不能拉黑自己', 'forbidden')
      const key = `${visitorId}:${targetVisitorId}`
      const existing = blocks.get(key)
      if (existing) return { ...existing }
      const record: Block = { blockerId: visitorId, blockedId: targetVisitorId, createdAt: iso() }
      blocks.set(key, record)
      // 有拉黑关系的两个人之间不存在搭子关系，双方意愿一并删（DATA §18.2）
      dropBuddyPair(visitorId, targetVisitorId)
      return { ...record }
    },

    wishBuddy(visitorId: string, roomId: string): BuddyState {
      expireOverdue()
      // 可见性同 getMeetRoomById：不存在、非双方、拉黑一律「不存在」
      const room = rooms.get(roomId)
      if (!room || !canSeeRoom(room, visitorId)) throw new DataError('接头房间不存在', 'not_found')
      const peerId = room.initiatorId === visitorId ? room.responderId : room.initiatorId
      if (areBuddies(visitorId, peerId)) return { wished: true, isBuddy: true }
      if (!isMet(room)) throw new DataError('双方都说过话后才能约下次', 'conflict')
      const mine = `${visitorId}:${peerId}`
      if (!wishes.has(mine)) wishes.set(mine, { wisherId: visitorId, targetId: peerId, roomId, createdAt: iso() })
      // 对方也有意愿才成立；没有时返回与「对方从没点过」完全相同的结果（单方意愿不暴露）
      if (!wishes.has(`${peerId}:${visitorId}`)) return { wished: true, isBuddy: false }
      const [aId, bId] = orderedPair(visitorId, peerId)
      buddies.set(pairKey(aId, bId), { aId, bId, roomId, createdAt: iso() })
      return { wished: true, isBuddy: true }
    },

    listBuddies(visitorId: string): BuddyView[] {
      requireVisitor(visitorId)
      const result: BuddyView[] = []
      for (const pair of buddies.values()) {
        if (pair.aId !== visitorId && pair.bId !== visitorId) continue
        const peerId = pair.aId === visitorId ? pair.bId : pair.aId
        if (isBlocked(visitorId, peerId)) continue
        const peer = visitors.get(peerId)
        const peerView = peer ? publicOf(peer) : fallbackPublic(peerId)
        result.push({ peer: peerView, since: pair.createdAt, isDemo: peerView.isDemo })
      }
      result.sort((a, b) => b.since.localeCompare(a.since))
      return result.slice(0, BUDDIES_LIMIT)
    },

    removeBuddy(visitorId: string, peerId: string): void {
      requireVisitor(visitorId)
      if (buddies.has(pairKey(visitorId, peerId))) {
        dropBuddyPair(visitorId, peerId)
        return
      }
      // 不是搭子：只清本人对此人的意愿，不动对方的（对方的意愿本人无从知道，也不该被本人改动）
      wishes.delete(`${visitorId}:${peerId}`)
    },

    searchPlaces(visitorId: string, query: string): PlaceHit[] {
      if (!visitors.has(visitorId)) throw new DataError('身份校验失败，请重新进入', 'unauthorized')
      const q = typeof query === 'string' ? query.trim() : ''
      if (q === '') throw new DataError('输入要搜索的地点', 'invalid_input')
      if ([...q].length > PLACE_QUERY_MAX) throw new DataError('搜索词太长了', 'invalid_input')
      const needle = q.toLowerCase()
      const seen = new Set<string>()
      const hits: PlaceHit[] = []
      for (const place of PLACES) {
        if (hits.length >= PLACE_HITS_MAX) break
        if (!place.name.toLowerCase().includes(needle)) continue
        const { lat, lng } = snapToGrid(place.lat, place.lng, ORIGIN_GRID_METERS)
        const name = clipChars(place.name, PLACE_NAME_MAX)
        const dedupeKey = `${name}|${lat},${lng}`
        if (seen.has(dedupeKey)) continue
        seen.add(dedupeKey)
        const city = CITIES.find((item) => item.id === place.cityId)?.name ?? ''
        hits.push({ id: place.id, name, detail: clipChars(city, PLACE_DETAIL_MAX), lat, lng })
      }
      return hits
    },

    createPost(visitorId: string, input: CreatePostInput): PostView {
      // 校验顺序（DATA §25.1）：访客 → 结构 → 敏感词 → 频控
      requirePostVisitor(visitorId)
      const fields = normalizePost(input)
      const titleHit = fields.title === null ? null : containsSensitive(bareText(fields.title))
      if (titleHit) throw new DataError(`标题包含敏感词「${titleHit}」，请修改后重试`, 'invalid_input', 'title')
      const textHit = containsSensitive(bareText(fields.text))
      if (textHit) throw new DataError(`正文包含敏感词「${textHit}」，请修改后重试`, 'invalid_input', 'text')
      // 按该访客现存帖子数（含恢复出来的），刷新后仍然生效
      const since = now() - 60 * 60 * 1000
      let recent = 0
      for (const post of posts.values()) {
        if (post.authorId === visitorId && Date.parse(post.createdAt) > since) recent += 1
      }
      if (recent >= POST_HOURLY_LIMIT) throw new DataError('发得太勤了，过一会儿再发', 'rate_limited')
      const post: Post = {
        id: newId(),
        authorId: visitorId,
        ...fields,
        likeCount: 0,
        isDemo: false,
        createdAt: iso(),
      }
      posts.set(post.id, post)
      return postView(post, visitorId)
    },

    listPosts(viewerId: string, query: PostQuery = {}): PostPage {
      requirePostVisitor(viewerId)
      const cityId = query.cityId ?? null
      const slice = query.slice ?? null
      const items: Post[] = []
      for (const post of posts.values()) {
        if (cityId !== null && post.cityId !== cityId) continue
        if (slice !== null && post.slice !== slice) continue
        if (!canSeePost(post, viewerId)) continue
        items.push(post)
      }
      const byLatest = (a: Post, b: Post): number => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id)
      if (query.sort === 'hot') {
        // 「最热」按实时 likeCount（预置值 + 同感人数，DATA §25.1）
        const likes = (post: Post): number => post.likeCount + (postLikes.get(post.id)?.size ?? 0)
        items.sort((a, b) => likes(b) - likes(a) || byLatest(a, b))
      } else {
        items.sort(byLatest)
      }
      return { items: items.slice(0, POSTS_PAGE_SIZE).map((post) => postView(post, viewerId)), nextCursor: null }
    },

    getPost(viewerId: string, postId: string): PostView | null {
      requirePostVisitor(viewerId)
      const post = posts.get(postId)
      if (!post || !canSeePost(post, viewerId)) return null
      return postView(post, viewerId)
    },

    deletePost(visitorId: string, postId: string): void {
      requirePostVisitor(visitorId)
      const post = posts.get(postId)
      if (!post || post.authorId !== visitorId || post.isDemo) throw new DataError('帖子不存在', 'not_found')
      posts.delete(postId)
      dropPostMarks(postId)
    },

    setPostLike(visitorId: string, postId: string, on: boolean): PostView {
      requirePostVisitor(visitorId)
      if (typeof on !== 'boolean') throw new DataError(POST_INVALID, 'invalid_input')
      const post = requireVisiblePost(postId, visitorId)
      setMark(postLikes, post.id, visitorId, on)
      return postView(post, visitorId)
    },

    setPostFavorite(visitorId: string, postId: string, on: boolean): PostView {
      requirePostVisitor(visitorId)
      if (typeof on !== 'boolean') throw new DataError(POST_INVALID, 'invalid_input')
      const post = requireVisiblePost(postId, visitorId)
      setMark(postFavorites, post.id, visitorId, on)
      return postView(post, visitorId)
    },

    listMarkedPosts(visitorId: string, kind: PostMarkKind): PostView[] {
      requirePostVisitor(visitorId)
      if (kind !== 'liked' && kind !== 'favorited') throw new DataError(POST_INVALID, 'invalid_input')
      const result: PostView[] = []
      for (const { postId } of marksOf(kind === 'liked' ? postLikes : postFavorites, visitorId)) {
        if (result.length >= POSTS_PAGE_SIZE) break
        const post = posts.get(postId)
        if (post && canSeePost(post, visitorId)) result.push(postView(post, visitorId))
      }
      return result
    },

    exportPostMarks(visitorId: string): StoredPostMarks {
      const hidden: string[] = []
      for (const [postId, hiders] of postHides) {
        if (hiders.has(visitorId)) hidden.push(postId)
      }
      return { liked: marksOf(postLikes, visitorId), favorited: marksOf(postFavorites, visitorId), hidden }
    },

    importPostMarks(visitorId: string, marks: StoredPostMarks): void {
      if (!visitors.has(visitorId)) return
      const put = (target: Map<string, Map<string, string>>, entries: { postId: string; at: string }[]): void => {
        for (const { postId, at } of entries) {
          const byVisitor = target.get(postId)
          if (byVisitor?.has(visitorId)) continue
          if (byVisitor) byVisitor.set(visitorId, at)
          else target.set(postId, new Map([[visitorId, at]]))
        }
      }
      put(postLikes, marks.liked)
      put(postFavorites, marks.favorited)
      for (const postId of marks.hidden) hidePostFor(postId, visitorId)
    },

    prune(input: { signalIds?: string[]; visitorIds?: string[]; postIds?: string[] }): void {
      const postIds = new Set(input.postIds ?? [])
      const signalIds = new Set(input.signalIds ?? [])
      const visitorIds = new Set(input.visitorIds ?? [])
      for (const id of signalIds) signals.delete(id)
      for (const [id, response] of responses) {
        if (signalIds.has(response.signalId) || visitorIds.has(response.responderId)) responses.delete(id)
      }
      const roomIds = new Set<string>()
      for (const [id, room] of rooms) {
        if (signalIds.has(room.signalId) || visitorIds.has(room.responderId)) {
          roomIds.add(id)
          rooms.delete(id)
        }
      }
      for (const [id, message] of messages) {
        if (roomIds.has(message.roomId)) messages.delete(id)
      }
      for (const [id, post] of posts) {
        if (visitorIds.has(post.authorId)) postIds.add(id)
      }
      for (const id of postIds) posts.delete(id)
      // 修 L-2（DATA §25.1）：被清掉的演示访客与演示帖 id 固定、会按同 id 重建，所以真实访客（本机有、非 isDemo、
      // 不在这次移除之列）对它们的拉黑、同感、收藏、举报隐藏都保留，重建后照常生效；被移除访客自己的记录照旧清掉
      const keeps = (actorId: string): boolean => !visitorIds.has(actorId) && visitors.get(actorId)?.isDemo === false
      for (const [key, record] of blocks) {
        if (visitorIds.has(record.blockerId)) blocks.delete(key)
        else if (visitorIds.has(record.blockedId) && !keeps(record.blockerId)) blocks.delete(key)
      }
      for (const marks of [postLikes, postFavorites]) {
        for (const [postId, byVisitor] of marks) {
          for (const actorId of byVisitor.keys()) {
            if (visitorIds.has(actorId) || (postIds.has(postId) && !keeps(actorId))) byVisitor.delete(actorId)
          }
          if (byVisitor.size === 0) marks.delete(postId)
        }
      }
      for (const [postId, hiders] of postHides) {
        for (const actorId of hiders) {
          if (visitorIds.has(actorId) || (postIds.has(postId) && !keeps(actorId))) hiders.delete(actorId)
        }
        if (hiders.size === 0) postHides.delete(postId)
      }
      for (const id of visitorIds) visitors.delete(id)
      // 搭子关系与意愿按人记，房间删了仍保留；涉及被移除访客的才删（DATA §18.2）
      for (const [key, wish] of wishes) {
        if (visitorIds.has(wish.wisherId) || visitorIds.has(wish.targetId)) wishes.delete(key)
      }
      for (const [key, pair] of buddies) {
        if (visitorIds.has(pair.aId) || visitorIds.has(pair.bId)) buddies.delete(key)
      }
      for (const [id, report] of reports) {
        if (visitorIds.has(report.reporterId)) reports.delete(id)
        else if (report.targetType === 'post') {
          // 帖子举报与举报隐藏同口径：真实访客对演示帖的举报保留（同 id 重建后仍计入 3 人隐藏）
          if (postIds.has(report.targetId) && !keeps(report.reporterId)) reports.delete(id)
        } else if ((report.targetType === 'signal' ? signalIds : visitorIds).has(report.targetId)) reports.delete(id)
      }
    },

    seed(input: SeedInput): SeedResult {
      expireOverdue()
      const createdVisitors: Visitor[] = []
      for (const seedVisitor of input.visitors ?? []) {
        createdVisitors.push(ensureVisitorImpl(seedVisitor, true))
      }
      const createdSignals: SignalView[] = []
      for (const seedSignal of input.signals ?? []) {
        const placeLabel = seedSignal.placeLabel.trim()
        if (!placeLabel) throw new DataError('地标不能为空')
        checkLength(placeLabel, 30, '地标')
        const note = seedSignal.note.trim()
        checkLength(note, 40, '一句话')
        const createdAt = seedSignal.createdAt ?? iso()
        const signal = buildSignal({
          id: seedSignal.id,
          visitorId: seedSignal.visitorId,
          slice: seedSignal.slice,
          lat: seedSignal.lat,
          lng: seedSignal.lng,
          placeLabel,
          note,
          need: seedSignal.need,
          ttlMinutes: seedSignal.ttlMinutes,
          isDemo: seedSignal.isDemo ?? false,
          createdAt,
          expiresAt: seedSignal.expiresAt,
        })
        signals.set(signal.id, signal)
        createdSignals.push(toView(signal))
      }
      const createdPosts: PostView[] = []
      for (const seedPost of input.posts ?? []) {
        if (!visitors.has(seedPost.visitorId)) throw new DataError('帖子作者不存在', 'unauthorized')
        const existing = seedPost.id ? posts.get(seedPost.id) : undefined
        if (existing) {
          createdPosts.push(postView(existing, seedPost.visitorId))
          continue
        }
        const fields = normalizePost(seedPost)
        const createdAt = seedPost.createdAt ?? iso()
        if (Number.isNaN(Date.parse(createdAt))) throw new DataError('createdAt 时间无效', 'invalid_input')
        const likeCount = seedPost.likeCount ?? 0
        if (!Number.isInteger(likeCount) || likeCount < 0) throw new DataError(POST_INVALID, 'invalid_input')
        const post: Post = {
          id: seedPost.id ?? newId(),
          authorId: seedPost.visitorId,
          ...fields,
          likeCount,
          isDemo: seedPost.isDemo ?? false,
          createdAt,
        }
        posts.set(post.id, post)
        createdPosts.push(postView(post, seedPost.visitorId))
      }
      return { visitors: createdVisitors, signals: createdSignals, posts: createdPosts }
    },
  }
}
