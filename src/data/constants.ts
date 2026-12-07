/**
 * 共享常量、对外视图/输入类型、类型级红线守卫与纯文本规整函数（DATA §41.5）。
 * 零依赖 store.ts、site.ts、React、DOM、window 或存储，供界面（含 VITE_DATA_MODE=api 瘦身入口）、
 * store.ts、site.ts、http.ts 与 server/ 独立后端共同复用。
 */
import type { AuthProvider } from '@/lib/auth'
import { bandOrder, type DistanceBand } from '@/lib/distance'
import type { GsStickerId } from '@/lib/gsStickers'
import { POST_SEARCH_TERMS_MAX, STRIPPED_CHARS } from '@/lib/searchText'
import type { SliceIdInspection } from '@/lib/sliceId'

import { DataError } from './errors'

export * from '@/lib/sliceId'
export * from '@/lib/auth'
export { PASSWORD_KDF_ITERATIONS, PASSWORD_MAX, PASSWORD_MIN, validatePassword } from '@/lib/password'
export { POST_SEARCH_TERMS_MAX }
export { POST_TAG_MAX_LEN, POST_TAGS_MAX } from '@/lib/tags'
export { DataError }

export type SliceKey = 'fresh-air' | 'coffee' | 'meal' | 'basketball' | 'badminton' | 'gaming' | 'other'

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
  { key: 'other', name: '其他', order: 7 },
]

export type TtlMinutes = 15 | 30 | 60 | 120
export const TTL_MINUTES: readonly TtlMinutes[] = [15, 30, 60, 120]

export type RadiusMeters = 500 | 2000 | 5000 | 50000 // 50000 = 同城
export const CITY_RADIUS_METERS = 50000 as const satisfies RadiusMeters
export const RADIUS_OPTIONS: readonly RadiusMeters[] = [500, 2000, 5000, CITY_RADIUS_METERS]

export const SIGNAL_EXTEND_MINUTES = 30
export const SIGNAL_MAX_EXTENDS = 1

export type SignalStatus = 'active' | 'collapsed' | 'expired' | 'removed'
export type ResponseStatus = 'pending' | 'accepted' | 'declined'
export type ReportTargetType = 'signal' | 'visitor' | 'post' | 'comment' | 'dm_message' | 'meet_message'

export type ChatMessageType = 'text' | 'image' | 'video' | 'sticker'
export type MediaPurpose = 'post' | 'chat'
export type VideoUploadStatus = 'presigned' | 'queued' | 'processing' | 'ready' | 'failed' | 'attached'

export interface ChatImageAttachment {
  ref: string
  width: number
  height: number
}

export interface ChatVideoAttachment {
  ref: string
  posterRef: string
  width: number
  height: number
  durationMs: number
}

export type ChatMessageAttachmentInput =
  | { type: 'image'; image: ChatImageAttachment }
  | { type: 'video'; video: ChatVideoAttachment }
  | { type: 'sticker'; stickerId: GsStickerId }

export interface VideoStatusView {
  id: string
  purpose: MediaPurpose
  status: VideoUploadStatus
  ref: string | null
  posterRef: string | null
  width: number
  height: number
  durationMs: number
  errorReason: string | null
}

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
  /** 发出时引用的帖子（DATA §27.1）；视图里的 sourcePostId 读取时再按查看者判断 */
  sourcePostId: string | null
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
  /** V1.2-6 富媒体消息类型（缺省视作 'text'） */
  type?: ChatMessageType
  image?: ChatImageAttachment | null
  video?: ChatVideoAttachment | null
  stickerId?: GsStickerId | null
  /** S1 多人共享房：发送者公开资料（含已离开成员历史消息，V1.2-3 群聊补全） */
  sender?: VisitorPublic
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
  sliceId?: string
  avatarUrl?: string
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
  /**
   * 引用的帖子（DATA §27.1）：只在原帖此刻存在且对查看者可见时给出，否则 null。
   * 每次读取按查看者计算（删帖、举报隐藏、任一方向拉黑、演示帖已清掉都读成 null）；站点信号恒为 null（§27.4）
   */
  sourcePostId: string | null
  /** S3：是否已续过时（V1.2-2 新增，可选） */
  extended?: boolean
}

export interface NearbySignal extends SignalView {
  distanceBand: DistanceBand
}

export interface ResponseView extends Response {
  responder: VisitorPublic
}

export interface MeetRoomLastMessage {
  senderId: string
  /** S1 多人共享房：发送者昵称 */
  senderName?: string
  text: string
  type?: ChatMessageType
  stickerId?: GsStickerId | null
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
  /** S1：多人局共享房标记（V1.2-2 新增，可选） */
  isGroup?: boolean
  /** S1：多人局在房未拉黑成员（不含本人，可选） */
  members?: VisitorPublic[]
  /** S1：多人局在房总人数（含发起人，可选） */
  memberCount?: number
  /** S1：多人局查看者对各在房成员的独立搭子意愿/互为搭子状态，key 为成员 visitorId（零坐标，可选） */
  memberBuddyStates?: Record<string, { myWish: boolean; isBuddy: boolean }>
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
  /** 城市名（DATA §29.1）：高德 cityname（直辖市给市名），内存实现给内置城市名；没有给 ''，最长 PLACE_CITY_MAX 字 */
  city: string
  /** WGS-84，已吸附 100m */
  lat: number
  lng: number
}

/** 地点搜索的可选参数（DATA §19.1）：只传粗粒度城市名偏置，绝不传坐标 */
export interface PlaceSearchOptions {
  city?: string
}

/** 广场帖子的一张图（DATA §20.1）。ref 是不透明引用：演示图是静态路径，本机图是 'idb:<key>'，站点图是 '/api/post-images/<uuid>'（§29.1） */
export interface PostImage {
  ref: string
  /** 压缩后的像素宽高，整数 1–4096；界面据此预留占位 */
  width: number
  height: number
}

/** 视频最长（界面文案「最长 60 分钟」）与手机拍摄的容差；数据层上限是两者之和（DATA §23.1） */
export const POST_VIDEO_MAX_MS = 60 * 60 * 1000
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
export const POST_ASPECT_RATIOS: Readonly<Record<PostAspect, number>> = Object.freeze({ '3:4': 3 / 4, '1:1': 1, '4:3': 4 / 3 })

/** 取与宽高对数距离最近的比例；相等取 POST_ASPECTS 中靠前的；宽高非正有限数返回默认 */
export function closestPostAspect(width: number, height: number): PostAspect {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return POST_ASPECT_DEFAULT
  const target = Math.log(width / height)
  let best: PostAspect = POST_ASPECT_DEFAULT
  let bestDiff = Infinity
  for (const aspect of POST_ASPECTS) {
    const diff = Math.abs(target - Math.log(POST_ASPECT_RATIOS[aspect]))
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

// ---- V1.3-4 广场内容分区（docs/data/v1.3-4-plaza-search-metrics.md §1）

/** 广场 6 个内容分区：与信号切片解耦，普通发帖不再强制选信号切片 */
export type PostCategory = 'video' | 'study' | 'share' | 'city-guide' | 'sports' | 'meetup'

export interface PostCategoryDef {
  key: PostCategory
  label: string
  order: number
}

export const POST_CATEGORIES: readonly PostCategoryDef[] = [
  { key: 'video', label: '精选视频', order: 1 },
  { key: 'study', label: '学习站', order: 2 },
  { key: 'share', label: '生活分享', order: 3 },
  { key: 'city-guide', label: '城市探索', order: 4 },
  { key: 'sports', label: '运动户外', order: 5 },
  { key: 'meetup', label: '约局返图', order: 6 },
]

const POST_CATEGORY_KEYS: readonly string[] = POST_CATEGORIES.map((item) => item.key)

export function isPostCategory(value: unknown): value is PostCategory {
  return typeof value === 'string' && POST_CATEGORY_KEYS.includes(value)
}

/** 约局返图资格窗口：作者近 30 天至少有 1 条真实碰面记录（契约 §1.3） */
export const MEETUP_CATEGORY_WINDOW_MS = 30 * 24 * 60 * 60_000

/**
 * 缺省分区推导（契约 §1.1 / §1.4，与 0011 迁移回填同口径）：
 * 有视频 → video；篮球/羽毛球 → sports；咖啡/约饭 → city-guide；其余（含无切片）→ share
 */
export function defaultPostCategory(input: { video: unknown; slice: SliceKey | null | undefined }): PostCategory {
  if (input.video) return 'video'
  switch (input.slice) {
    case 'basketball':
    case 'badminton':
      return 'sports'
    case 'coffee':
    case 'meal':
      return 'city-guide'
    default:
      return 'share'
  }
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
  /** 关联信号切片（V1.3-4 起语义收窄：仅约局返图预填与转信号预设使用，普通帖可为 null） */
  slice: SliceKey | null
  /** V1.3-4 内容分区（契约 §1.1） */
  category: PostCategory
  /** V1.3-4 后台加精（仅被加精时挂载，契约 §2.2） */
  featured?: true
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
  /** 对查看者可见的评论总数（一级 + 回复，DATA §26.1）；与 listComments 能翻到的条数一致 */
  commentCount: number
  /**
   * 「已促成 N 个信号」（DATA §27.1）：预置值 + 引用过这篇帖子的真实访客信号数（按信号 id 去重，含已结束、已到期）。
   * 演示信号的引用不计入；只是总数，不暴露是谁转的
   */
  signalCount: number
  /** 最后一次编辑时刻（DATA §38.1）；从未编辑为 null。所有查看者可见 */
  editedAt: string | null
  /** 只对作者本人：createdAt + POST_EDIT_WINDOW_MS；窗口外、次数用完、演示帖、账号非 guest / active 时为 null */
  editableUntil: string | null
  /** 只对作者本人：剩余可编辑次数；条件同 editableUntil，否则 null */
  editsLeft: number | null
  /** 只对作者本人：浏览数（预置值 + 真实浏览）；他人恒 null。绝不提供查看者列表 */
  viewCount: number | null
  /** 「促成 N 次线下局」：预置值 + 经该帖转出的真实信号所开房间中的真实碰面记录数；所有人可见 */
  meetCount: number
  /** P4 模糊联动（v1.2-3）：同城同切片当前存在其他未拉黑活跃信号时为 true；绝不泄露距离/数量/坐标 */
  nearbyActive?: boolean
  /** P6 广场轻量自由话题标签（v1.2-4）：正文提取 ≤5 个，非空时挂载 */
  tags?: string[]
  /** V1.4-6 D2：发帖正文被 `@` 的互关/搭子可见用户（非空时挂载；D1 未登录分享页绝不返回） */
  mentions?: VisitorPublic[]
}

/**
 * V1.4-5 D1 单帖只读分享落地最小视图（docs/data/v1.4-5-no-guest.md §2.2）：
 * 仅展示图文/视频与作者昵称；严禁包含坐标、author.id、author.sliceId、评论、点赞/收藏/浏览计数与任何互动状态。
 */
export interface PublicPostPreview {
  id: string
  authorName: string
  authorAvatarSeed: string
  authorAvatarUrl: string | null
  title: string | null
  text: string
  images: PostImage[]
  video: PostVideo | null
  category: PostCategory
  slice: SliceKey | null
  placeLabel: string | null
  aspect: PostAspect
  tags?: string[]
  isDemo: boolean
  createdAt: string
  editedAt: string | null
}

export type PostFeedbackReason = 'not_interested' | 'less_like_this'
export const POST_FEEDBACK_REASONS: readonly PostFeedbackReason[] = ['not_interested', 'less_like_this']

/** 评论视图（DATA §26.1）：红线——不含坐标，也不含举报数、是否被隐藏、谁举报过 */
export interface CommentView {
  id: string
  postId: string
  /** null = 一级评论；否则是所属一级评论的 id */
  parentId: string | null
  /** 只有「回复某条回复」时有值：被回复的那条回复的作者；那条回复已不在或对查看者不可见时为 null */
  replyTo: VisitorPublic | null
  author: VisitorPublic
  text: string
  isDemo: boolean
  isMine: boolean
  createdAt: string
  /** P5 评论点赞数（>0 时挂载） */
  likeCount?: number
  /** P5 查看者是否赞过（true 时挂载） */
  liked?: boolean
  /** P5 帖子作者是否赞过（true 时挂载） */
  authorLiked?: boolean
  /** P5 被 `@` 的互关/搭子可见用户（非空时挂载） */
  mentions?: VisitorPublic[]
}

export interface CommentThread {
  /** 一级评论 */
  comment: CommentView
  /** 最早的 COMMENT_REPLIES_PREVIEW 条回复，时间升序 */
  replies: CommentView[]
  /** 这条一级评论下对查看者可见的回复总数 */
  replyCount: number
}

export interface CommentPage {
  threads: CommentThread[]
  nextCursor: string | null
  /** 同 PostView.commentCount */
  total: number
}

export interface ReplyPage {
  replies: CommentView[]
  nextCursor: string | null
}

export interface PageOptions {
  /** 上一页返回的 nextCursor；不传或 null 从头开始 */
  cursor?: string | null
  /** 缺省按各接口的页大小，夹在 1–COMMENTS_LIMIT_MAX */
  limit?: number
}

export const COMMENT_MENTIONS_MAX = 5
/** V1.4-6 D2：发帖正文最多可 @ 的互关或搭子人数（与 COMMENT_MENTIONS_MAX 同口径） */
export const POST_MENTIONS_MAX = 5

export interface CreateCommentInput {
  postId: string
  text: string
  /** 回复的目标：一级评论或回复 */
  replyToId?: string | null
  /** P5 `@互关或搭子` 的访客 ID 列表（最多 COMMENT_MENTIONS_MAX 个） */
  mentionIds?: string[]
}

/** 本机保留的一条本人评论（DATA §26.2） */
export interface StoredComment {
  id: string
  postId: string
  parentId: string | null
  replyToId: string | null
  text: string
  createdAt: string
}

/** 本机保留的本人评论与举报隐藏（DATA §26.2），由前端存进本机，刷新后经 restoreLocalComments 恢复 */
export interface StoredComments {
  mine: StoredComment[]
  /** 本人举报过的评论 id */
  hidden: string[]
}

export type PostMarkKind = 'liked' | 'favorited'

/** 本机保留的同感、收藏与举报隐藏（DATA §25.2），由前端存进本机，刷新后经 restoreLocalPostMarks 恢复 */
export interface StoredPostMarks {
  liked: { postId: string; at: string }[]
  favorited: { postId: string; at: string }[]
  /** 本人举报过的帖子 id */
  hidden: string[]
}

/** 本机保留的转换记录（DATA §27.2）：只含本人发出的、带引用的信号；不含坐标 */
export interface StoredPostConversion {
  postId: string
  signalId: string
  at: string
}

/** 高德搜到的地点（DATA §29.1）：只存名字与城市，不存坐标 */
export interface SearchedPlace {
  name: string
  city: string
}

export interface CreatePostInput {
  title?: string | null
  text?: string
  images?: PostImage[]
  video?: PostVideo | null
  slice?: SliceKey | null
  /** V1.3-4 内容分区；缺省按 defaultPostCategory 推导 */
  category?: PostCategory
  cityId?: string | null
  placeId?: string | null
  aspect?: PostAspect
  /** 与 placeId 互斥；给了时 placeId 为 null，cityId 取同名的内置城市（去掉末尾「市」后相等），匹配不上为 null */
  searchedPlace?: SearchedPlace | null
  /** V1.4-6 D2：发帖正文 `@` 互关或搭子的访客 ID 列表（最多 POST_MENTIONS_MAX 个） */
  mentionIds?: string[]
}

/** 四列一级频道（V1.3-4 新增 featured 引力精选；同城 Key 沿用 local） */
export type PlazaFeedTab = 'discover' | 'following' | 'local' | 'featured'

export const PLAZA_FEED_TABS: readonly PlazaFeedTab[] = ['discover', 'following', 'local', 'featured']

export interface PostQuery {
  cityId?: string | null
  /** 兼容保留；V1.3-4 起界面改用 category */
  slice?: SliceKey | null
  /** V1.3-4 内容分区筛选；null / 缺省 = 全部 */
  category?: PostCategory | null
  /** P6 按轻量自由话题标签筛选（不含 `#`） */
  tag?: string | null
  sort?: 'latest' | 'hot'
  cursor?: string | null
  tab?: PlazaFeedTab
  /** 可选每页条数（V1.2-3 P1）：api 模式缺省 20，夹在 1..POSTS_PAGE_SIZE */
  limit?: number
}

export interface PostPage {
  items: PostView[]
  nextCursor: string | null
}

/** 本机保留的帖子记录（DATA §20.2），由前端存进 IndexedDB，刷新后经 restoreLocalPosts 恢复 */
export type StoredPost = Pick<PostView, 'id' | 'text' | 'images' | 'slice' | 'cityId' | 'placeId' | 'createdAt'> & {
  /** V1.3-4：旧记录没有；缺失或非法时恢复按 defaultPostCategory 补，不丢整条 */
  category?: PostCategory
  title?: string | null
  aspect?: PostAspect
  video?: PostVideo | null
  /** DATA §38.1：旧记录缺省兼容；恢复时非法值按缺省处理，不丢整条帖子 */
  editedAt?: string | null
  editCount?: number
  viewCount?: number
  /** V1.4-6 D2：本机持久化被提及访客 ID 列表（旧记录缺省兼容） */
  mentionIds?: string[]
}

// ---- V1.1-6 草稿箱、限时编辑与创作者足迹（DATA §38）

export const POST_EDIT_WINDOW_MS = 24 * 60 * 60_000
export const POST_EDIT_MAX = 5
export const POST_VIEW_DEDUPE_MS = 24 * 60 * 60_000
export const STORED_POST_VIEWS_MAX = 500
export const FOOTPRINT_RECENT_MAX = 50
export const STORED_MEETUPS_MAX = 200
export const FOOTPRINT_MONTH_OFFSET_MINUTES = 480
/** 每个账号本机草稿上限（frontend 使用） */
export const DRAFTS_MAX = 20
/** 浏览数的上限（防写坏的记录撑爆） */
export const POST_VIEW_COUNT_MAX = 10_000_000

export type AchievementKey = 'first-meet' | 'first-buddy' | 'new-slice' | 'month-3' | 'month-5' | 'post-meet'
export const ACHIEVEMENT_KEYS: readonly AchievementKey[] = [
  'first-meet',
  'first-buddy',
  'new-slice',
  'month-3',
  'month-5',
  'post-meet',
]

/** editPost 的补丁：缺省 = 不改。title: null 表示清空标题 */
export interface EditPostInput {
  title?: string | null
  text?: string
  slice?: SliceKey | null
  /** V1.3-4：与文字同受 24h / 5 次编辑窗口约束，校验同 createPost */
  category?: PostCategory
  /** V1.4-6 D2：不传 = 保持原提及不变；传数组 = 覆盖为新集合（空数组清空） */
  mentionIds?: string[]
}

/** 足迹里的一次碰面（只给本人看）；不含地点、坐标、信号 id */
export interface FootprintItem {
  id: string
  slice: SliceKey
  metAt: string
  /** 对方；对方已注销 / 不可见时为 null */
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
  totalMeets: number
  monthMeets: number
  slices: SliceKey[]
  buddyCount: number
  recent: FootprintItem[]
  /** 恒为 6 项，按 ACHIEVEMENT_KEYS 顺序 */
  achievements: AchievementView[]
}

/** 本机持久化的真实碰面记录（`gs.footprint.<visitorId>`）；不含地点、坐标、消息文本 */
export interface StoredMeetup {
  id: string
  signalId: string
  slice: SliceKey
  initiatorId: string
  responderId: string
  sourcePostId: string | null
  metAt: string
}
export interface StoredAchievement {
  key: AchievementKey
  unlockedAt: string
}
export interface StoredFootprintState {
  meetups: StoredMeetup[]
  achievements: StoredAchievement[]
}

/** 浏览去重记录（`gs.postViews.<viewerId>`）：只给本人去重用，没有任何按帖子列出查看者的接口 */
export interface StoredPostView {
  postId: string
  at: string
}

/** 本机保留的本人信号（DATA §31）：lat/lng 为 200m 网格吸附值，恢复时再吸附兜底，绝不存精确坐标 */
export interface StoredLocalSignal {
  id: string
  slice: SliceKey
  lat: number
  lng: number
  placeLabel: string
  note: string
  need: number
  ttlMinutes: TtlMinutes
  sourcePostId: string | null
  status: 'active' | 'collapsed' | 'expired'
  createdAt: string
  expiresAt: string
  endedAt: string | null
}

/** 本机保留的本人发出的回应（DATA §31）：对应非删除信号 */
export interface StoredLocalResponse {
  id: string
  signalId: string
  status: ResponseStatus
  createdAt: string
}

/** 本机保留的访客会话数据（DATA §31）：本人信号、回应、拉黑、搭子与意愿 */
export interface StoredLocalSession {
  signals: StoredLocalSignal[]
  responses: StoredLocalResponse[]
  blockedIds: string[]
  buddyIds: string[]
  wishedIds: string[]
}

/** 本机会话导出与恢复的各类条数上限（DATA §31） */
export const SESSION_SIGNALS_MAX = 50
export const SESSION_RESPONSES_MAX = 100
export const SESSION_BLOCKED_MAX = 500
export const SESSION_BUDDIES_MAX = 200
export const SESSION_WISHED_MAX = 200

/** V1.0-2 账号体系、引力号与注销常量（DATA §32） */
export const BIO_MAX = 80
export const NICKNAME_CHANGE_LIMIT = 2
export const NICKNAME_CHANGE_WINDOW_MS = 30 * 24 * 60 * 60 * 1000
export const AUTH_CODE_COOLDOWN_SECONDS = 60
export const AUTH_CODE_TTL_MS = 5 * 60 * 1000
export const AUTH_CODE_MAX_ATTEMPTS = 5
export const AUTH_CODE_HOURLY_LIMIT = 10
export const REBIND_TICKET_TTL_MS = 10 * 60 * 1000
export const ACCOUNT_DELETION_COOLING_MS = 7 * 24 * 60 * 60 * 1000
export const STORED_ACCOUNTS_MAX = 20

/** V1.3-3 引力号密码一步直登 / 三步改密 / 忘记密码失败锁（指数退避统计窗口 120 分钟 / 2 小时，完整覆盖 5→10 次累计锁定 75m） */
export const PASSWORD_LOGIN_MAX_FAILURES = 5
export const PASSWORD_LOGIN_LOCK_MS = 15 * 60 * 1000
export const PASSWORD_LOGIN_BACKOFF_WINDOW_MS = 120 * 60 * 1000

export type AccountStatus = 'guest' | 'active' | 'pending_deletion'
export type AuthCodePurpose =
  | 'login_or_register'
  | 'upgrade'
  | 'bind'
  | 'rebind_verify_old'
  | 'rebind_bind_new'
  | 'unbind'
  | 'delete_account'
  | 'set_password'
  | 'change_password'
  | 'reset_password'

export interface AuthIdentityView {
  id: string
  provider: AuthProvider
  maskedIdentifier: string
  verifiedAt: string
}

export interface NicknameQuotaView {
  limit: number
  remaining: number
  nextAvailableAt: string | null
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
  /** 是否已设置登录密码（DATA §39.1）；只给布尔与时间，绝不含哈希 */
  hasPassword: boolean
  passwordUpdatedAt: string | null
}

export interface SendAuthCodeInput {
  visitorId?: string
  /** purpose === 'reset_password' 时可省略，改传 account（引力号 / 邮箱 / 手机号） */
  provider?: AuthProvider
  identifier?: string
  identityId?: string
  /** V1.3-3：仅 purpose === 'reset_password' 使用，支持引力号、邮箱或手机号 */
  account?: string
  purpose: AuthCodePurpose
}

export interface SendAuthCodeResult {
  maskedTarget: string
  expiresAt: string
  cooldownSeconds: number
  demoCode?: string
}

export interface AuthenticateWithCodeInput {
  provider: AuthProvider
  identifier: string
  code: string
  ageConfirmed?: boolean
  guestVisitorId?: string | null
  mergeGuestData?: boolean
  adminReservedSliceId?: string
  /** V1.3-1：内测邀请码（GS_INVITE_REQUIRED=true 时新用户注册必填，老用户登录可省） */
  inviteCode?: string
}

export interface AuthenticateResult {
  account: AccountView
  isNewAccount: boolean
  restoredFromDeletion: boolean
  migratedFromVisitorId: string | null
}

export interface UpgradeGuestInput {
  provider: AuthProvider
  identifier: string
  code: string
  nickname?: string
  adminReservedSliceId?: string
  /** V1.3-1：内测邀请码（GS_INVITE_REQUIRED=true 时升级正式账号必填） */
  inviteCode?: string
}

/** V1.3-1 公开运行配置（GET /api/config/public） */
export interface PublicRuntimeConfig {
  /** V1.3-5：服务端 = 未开 GS_AUTH_EMAIL_ONLY 且短信通道已就绪才含 'phone' */
  authProviders: ('phone' | 'email')[]
  inviteRequired: boolean
  /** V1.3-5：真实短信下发（SMS_MODE=local_code）时的短信签名（系统赠送签名不是「引力切片」，登录页据此提示） */
  smsSignName?: string
}

/** V1.3-1 公开生效公告（GET /api/announcements/active） */
export interface PublicAnnouncementView {
  id: string
  title: string
  body: string
  startsAt: string
  endsAt: string | null
}

export interface BindIdentityInput {
  provider: AuthProvider
  identifier: string
  code: string
}

export interface VerifyOldIdentityInput {
  identityId: string
  code: string
}

export interface VerifyOldIdentityResult {
  rebindTicket: string
  expiresAt: string
}

export interface RebindIdentityInput {
  identityId: string
  rebindTicket: string
  newIdentifier: string
  code: string
}

export interface UnbindIdentityInput {
  identityId: string
  code: string
}

export interface UpdateProfileInput {
  name?: string
  bio?: string
  avatarUrl?: string | null
  avatarSeed?: string
}

export interface SliceIdCheckResult extends SliceIdInspection {
  available: boolean
}

export interface AdminAssignSliceIdInput {
  targetVisitorId: string
  sliceId: string
}

/** 引力号密码一步直登 / 三步改密 / 忘记密码（V1.3-3，docs/data/v1.3-3-auth-guest-slices.md §1） */
export interface SetPasswordInput {
  identityId: string
  code: string
  password: string
  /** 已设置过密码时必填；首次设置忽略 */
  oldPassword?: string
}

export interface PasswordLoginInput {
  sliceId: string
  password: string
  guestVisitorId?: string | null
  mergeGuestData?: boolean
}

export interface ResetPasswordInput {
  /** 引力号 / 邮箱 / 手机号 */
  account: string
  code: string
  password: string
}

export interface RequestAccountDeletionInput {
  identityId: string
  code: string
  reason?: string
}

export interface StoredAuthIdentity {
  id: string
  provider: AuthProvider
  identifierHash: string
  maskedIdentifier: string
  verifiedAt: string
}

export interface StoredAccountRecord {
  id: string
  name: string
  avatarSeed: string
  ageConfirmedAt: string | null
  createdAt: string
  isRegistered: boolean
  status: AccountStatus
  sliceId: string | null
  avatarUrl: string | null
  bio: string
  identities: StoredAuthIdentity[]
  nicknameChangedAt: string[]
  deletionRequestedAt: string | null
  deletionScheduledAt: string | null
  /** DATA §39.2：`pbkdf2-sha256$<iter>$<saltHex>$<hashHex>`，未设置为 null；仅本机演示闭环，V1.2-1 起凭证只存服务端 */
  passwordHash: string | null
  passwordUpdatedAt: string | null
}

/** V1.1-1 个人主页与关注 / 粉丝 / 互关常量与视图类型（DATA §33.2） */
export const FOLLOWS_PAGE_SIZE = 40
export const FOLLOWS_LIMIT_MAX = 100
export const FOLLOW_HOURLY_LIMIT = 60
export const STORED_FOLLOWS_MAX = 1000

export type FollowTab = 'following' | 'followers' | 'mutual'

export interface SocialCounts {
  followingCount: number
  followerCount: number
  mutualCount: number
  /** V1.4-6 C2：线下认证搭子数；他人开启隐藏关注与粉丝列表时恒返回 0 防探测 */
  buddyCount: number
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
  followListsHidden: boolean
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
  hidden?: boolean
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

// ---- 互动通知与楼层直达（DATA §34.1）

export const NOTIFICATIONS_PAGE_SIZE = 30
export const NOTIFICATIONS_LIMIT_MAX = 100
/** 聚合通知最多给出几个可见头像（最近在前） */
export const NOTIFICATION_ACTORS_PREVIEW = 3
/** 一条聚合通知内部最多记多少个 actorId（超出时最早的丢弃） */
export const NOTIFICATION_ACTORS_MAX = 50
/** 每个收件人最多保留多少条（超出按 updatedAt 最旧的丢弃） */
export const STORED_NOTIFICATIONS_MAX = 500
export const NOTIFICATION_RETENTION_DAYS = 90
/** 摘要截断长度（帖子与评论摘要，按字符计、不切代理对与组合表情） */
export const NOTIFICATION_EXCERPT_MAX = 40

export type NotificationKind =
  | 'follow'
  | 'like'
  | 'favorite'
  | 'comment'
  | 'reply'
  | 'mention'
  | 'conversion'
  | 'achievement'
  | 'system'
export const NOTIFICATION_KINDS: readonly NotificationKind[] = [
  'follow',
  'like',
  'favorite',
  'comment',
  'reply',
  'mention',
  'conversion',
  'achievement',
  'system',
]
/** 列表筛选：comments = comment + reply + mention；reactions = like + favorite；follows = follow；system = achievement + system；all = 全部（含 conversion） */
export type NotificationFilter = 'all' | 'comments' | 'reactions' | 'follows' | 'system'
export const NOTIFICATION_FILTERS: readonly NotificationFilter[] = ['all', 'comments', 'reactions', 'follows', 'system']
/** 免打扰分组：comments = comment + reply + mention；reactions = like + favorite；follows；conversions；system = achievement + system */
export type NotificationGroup = 'comments' | 'reactions' | 'follows' | 'conversions' | 'system'
export const NOTIFICATION_GROUPS: readonly NotificationGroup[] = ['comments', 'reactions', 'follows', 'conversions', 'system']
/** 每类通知所属的免打扰分组 */
export const NOTIFICATION_GROUP_OF: Readonly<Record<NotificationKind, NotificationGroup>> = Object.freeze({
  follow: 'follows',
  like: 'reactions',
  favorite: 'reactions',
  comment: 'comments',
  reply: 'comments',
  mention: 'comments',
  conversion: 'conversions',
  achievement: 'system',
  system: 'system',
})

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
  /** achievement：解锁的成就 key；其余 null（DATA §38.3）。achievement 类 actors 恒 []、post 恒 null */
  achievement: AchievementKey | null
  /** V1.3-1 system：系统通知（举报处理回执、违规资料重置等），actors 恒 []、post 恒 null，不含敏感细节 */
  system?: { title: string; body: string } | null
  /** 任一发起人是演示访客，或帖子是演示帖；achievement 为演示成就 */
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

/** 未读数：只统计未读、未免打扰、此刻可见的通知；total = 五组之和 */
export interface NotificationUnread {
  total: number
  comments: number
  reactions: number
  follows: number
  conversions: number
  system: number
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
  /** achievement 类的成就 key（DATA §38.3）；旧记录缺省为 null */
  achievement?: AchievementKey | null
  read: boolean
  createdAt: string
  updatedAt: string
}

export interface StoredNotificationState {
  items: StoredNotification[]
  settings: NotificationSettings
}

// ---- V1.1-3 文字私信与消息请求梯度（DATA §35.1）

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
  type?: ChatMessageType
  image?: ChatImageAttachment | null
  video?: ChatVideoAttachment | null
  stickerId?: GsStickerId | null
  createdAt: string
  isRequest: boolean
}

export interface DirectConversationLastMessage {
  id: string
  senderId: string
  text: string
  type?: ChatMessageType
  stickerId?: GsStickerId | null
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

export interface SendDirectMessageResult {
  conversation: DirectConversationView
  message: DirectMessageView
}

export interface StoredDirectMessage {
  id: string
  senderId: string
  text: string
  type?: ChatMessageType
  image?: ChatImageAttachment | null
  video?: ChatVideoAttachment | null
  stickerId?: GsStickerId | null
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

// ---- V1.1-4 隐私与安全中心与用户昵称搜索（DATA §36.1）

export const BLOCKED_USERS_PAGE_SIZE = 30
export const BLOCKED_USERS_LIMIT_MAX = 100
export const USER_SEARCH_QUERY_MAX = 20
export const USER_SEARCH_PAGE_SIZE = 20
export const USER_SEARCH_LIMIT_MAX = 50
export const USER_SEARCH_MINUTE_LIMIT = 20
export const USER_SEARCH_WINDOW_MS = 60_000

/** 用户隐私开关（默认值全 false；personalizeEnabled 缺省视为 true；不含任何坐标或凭证） */
export interface PrivacySettings {
  hideFollowLists: boolean
  hideFromNicknameSearch: boolean
  /** P2 个性化内容推荐总开关（缺省视为 true；关闭后发现流回退全局衰减热度排序） */
  personalizeEnabled?: boolean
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

// ---- V1.1-5 广场帖子搜索（DATA §37.1）；POST_SEARCH_TERMS_MAX 定义在 src/lib/searchText.ts，经本文件再导出

/** 与 USER_SEARCH_QUERY_MAX 一致，按码点计 */
export const POST_SEARCH_QUERY_MAX = 20
export const POST_SEARCH_PAGE_SIZE = 20
export const POST_SEARCH_LIMIT_MAX = 50
/** 与用户搜索分开计数 */
export const POST_SEARCH_MINUTE_LIMIT = 20
export const POST_SEARCH_WINDOW_MS = 60_000

export type PostSearchSort = 'relevance' | 'latest'

export interface PostSearchOptions extends PageOptions {
  /** 只看某个切片（兼容保留）；null / 缺省 = 全部 */
  slice?: SliceKey | null
  /** V1.3-4 内容分区筛选；null / 缺省 = 全部 */
  category?: PostCategory | null
  /** P6 按轻量自由话题标签筛选（不含 `#`） */
  tag?: string | null
  /** 缺省 'relevance' */
  sort?: PostSearchSort
}

export interface PostSearchPage {
  items: PostView[]
  nextCursor: string | null
}

// ---- V1.3-4 搜索探索页站内热榜（契约 §4）：只出排序与标签，绝不出任何数值

export const TRENDING_TOPICS_MAX = 10
export const TRENDING_POSTS_MAX = 10
export const TRENDING_CITY_SLICES_MAX = 5
/** 话题至少来自几位不同作者才上榜（防单人刷标签） */
export const TRENDING_TOPIC_MIN_AUTHORS = 2
/** 城市切片风向至少几位不同发起人才展示（防从风向反推个人） */
export const TRENDING_CITY_MIN_INITIATORS = 3
/** 热度统计窗口 */
export const TRENDING_WINDOW_MS = 24 * 60 * 60_000
/** 城市风向比较窗口：近 3h 对比前 3h */
export const TRENDING_CITY_WINDOW_MS = 3 * 60 * 60_000
/** 正文摘录长度 */
export const TRENDING_EXCERPT_MAX = 40

export type TrendingBadge = 'hot' | 'new' | null

export interface TrendingTopic {
  /** 不含 '#' */
  tag: string
  badge: TrendingBadge
}

export interface TrendingPost {
  id: string
  title: string | null
  excerpt: string
  category: PostCategory
  badge: TrendingBadge
  isDemo: boolean
}

export interface CitySliceTrend {
  slice: SliceKey
  trend: 'rising' | 'steady'
}

export interface SearchTrending {
  topics: TrendingTopic[]
  posts: TrendingPost[]
  /** 未传 cityId、城市未知或无一个切片达到门槛时为 null */
  citySignals: { cityId: string; cityName: string; items: CitySliceTrend[] } | null
  generatedAt: string
}

export interface SearchTrendingInput {
  cityId?: string | null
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
    | keyof VisitorPublic
    | keyof Report
    | keyof Block
    | keyof PostView
    | keyof PublicPostPreview
    | keyof PostImage
    | keyof PostVideo
    | keyof PostPage
    | keyof StoredPostMarks
    | keyof StoredPostMarks['liked'][number]
    | keyof StoredPostConversion
    | keyof CommentView
    | keyof CommentThread
    | keyof CommentPage
    | keyof ReplyPage
    | keyof StoredComment
    | keyof StoredComments
    | keyof AccountView
    | keyof AuthIdentityView
    | keyof NicknameQuotaView
    | keyof AuthenticateResult
    | keyof StoredAccountRecord
    | keyof StoredAuthIdentity
    | keyof SocialCounts
    | keyof SocialRelation
    | keyof UserProfileView
    | keyof FollowItemView
    | keyof FollowPage
    | keyof FollowMutationResult
    | keyof StoredFollowRecord
    | keyof NotificationView
    | keyof NotificationPage
    | keyof NotificationPostRef
    | keyof NotificationCommentRef
    | keyof NotificationUnread
    | keyof CommentContext
    | keyof StoredNotification
    | keyof StoredNotificationState
    | keyof DirectMessageView
    | keyof DirectConversationLastMessage
    | keyof DirectConversationView
    | keyof DirectConversationPage
    | keyof DirectMessagePage
    | keyof ChatImageAttachment
    | keyof ChatVideoAttachment
    | keyof VideoStatusView
    | keyof DmUnread
    | keyof DirectPeerState
    | keyof SendDirectMessageResult
    | keyof StoredDirectMessage
    | keyof StoredDirectConversation
    | keyof StoredDmState
    | keyof PrivacySettings
    | keyof BlockedUserView
    | keyof BlockedUserPage
    | keyof UserSearchHit
    | keyof UserSearchPage
    | keyof PostSearchOptions
    | keyof PostSearchPage
    | keyof EditPostInput
    | keyof FootprintItem
    | keyof AchievementView
    | keyof FootprintView
    | keyof StoredMeetup
    | keyof StoredAchievement
    | keyof StoredFootprintState
    | keyof StoredPostView,
    CoordinateField
  > extends never
    ? true
    : false
>

type RawCredentialField =
  | 'phone'
  | 'email'
  | 'identifierHash'
  | 'password'
  | 'passwordHash'
  | 'token'
  | 'secret'
  | 'demoCode'
  | 'code'
/** 类型级红线守卫：对外公共视图与账号视图严禁包含明文手机号、明文邮箱、凭证哈希、验证码或密钥（DATA §32） */
export type ViewsContainNoRawCredentials = AssertTrue<
  Extract<
    | keyof VisitorPublic
    | keyof SignalView
    | keyof PostView
    | keyof CommentView
    | keyof MeetRoomView
    | keyof BuddyView
    | keyof AccountView
    | keyof AuthIdentityView
    | keyof SocialCounts
    | keyof SocialRelation
    | keyof UserProfileView
    | keyof FollowItemView
    | keyof FollowPage
    | keyof FollowMutationResult
    | keyof StoredFollowRecord
    | keyof NotificationView
    | keyof NotificationPage
    | keyof NotificationPostRef
    | keyof NotificationCommentRef
    | keyof NotificationUnread
    | keyof CommentContext
    | keyof StoredNotification
    | keyof StoredNotificationState
    | keyof DirectMessageView
    | keyof DirectConversationLastMessage
    | keyof DirectConversationView
    | keyof DirectConversationPage
    | keyof DirectMessagePage
    | keyof ChatImageAttachment
    | keyof ChatVideoAttachment
    | keyof VideoStatusView
    | keyof DmUnread
    | keyof DirectPeerState
    | keyof SendDirectMessageResult
    | keyof StoredDirectMessage
    | keyof StoredDirectConversation
    | keyof StoredDmState
    | keyof PrivacySettings
    | keyof BlockedUserView
    | keyof BlockedUserPage
    | keyof UserSearchHit
    | keyof UserSearchPage
    | keyof PostSearchOptions
    | keyof PostSearchPage
    | keyof EditPostInput
    | keyof FootprintItem
    | keyof AchievementView
    | keyof FootprintView
    | keyof StoredMeetup
    | keyof StoredAchievement
    | keyof StoredFootprintState
    | keyof StoredPostView,
    RawCredentialField
  > extends never
    ? true
    : false
>

/** emitSignal 拒绝时出错的字段，界面据此定位（DATA §13.1） */
export type EmitField = 'slice' | 'note' | 'placeLabel' | 'need' | 'ttl' | 'place'

/** createPost 拒绝时出错的字段（DATA §25.1）：标题、正文、搜到的地点（§29.1）；'images' 是站点图片已过期或不可用（code C-2） */
export type PostField = 'title' | 'text' | 'place' | 'images' | 'video' | 'category'

/** createComment 的输入拒绝（空、超长、敏感词）与频控带的字段（DATA §26.1） */
export type CommentField = 'comment'

/** 账号与资料接口出错字段（DATA §32.3 / V1.3-1 / V1.3-3） */
export type AccountField =
  | 'phone'
  | 'email'
  | 'code'
  | 'bio'
  | 'avatar'
  | 'sliceId'
  | 'name'
  | 'password'
  | 'oldPassword'
  | 'inviteCode'

export type DataErrorField = EmitField | PostField | CommentField | AccountField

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
  /**
   * 引用的帖子（DATA §27.1）；缺省、null 或空串 = 不引用。帖子不存在或对发起人不可见时照常发出、只是不带引用；
   * 不是字符串或超过 SOURCE_POST_ID_MAX → invalid_input（不带 field）
   */
  sourcePostId?: string | null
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

/** 信号「一句话」字数上限（按码点数，规整去首尾空白后算；emitSignal、seed、signalDraftFromPost 同一口径） */
export const SIGNAL_NOTE_MAX = 40

/** 信号引用的帖子 id 长度上限（DATA §27.1，按 UTF-16 长度） */
export const SOURCE_POST_ID_MAX = 64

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
/** PlaceHit.city 与搜到的地点的城市名上限（DATA §29.1） */
export const PLACE_CITY_MAX = 20
/** 搜到的地点名上限（DATA §29.1） */
export const SEARCHED_PLACE_NAME_MAX = 40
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

/** 评论与回复（DATA §26.1；两套实现一致） */
export const COMMENT_TEXT_MAX = 200
export const COMMENTS_PAGE_SIZE = 20
export const COMMENT_REPLIES_PREVIEW = 3
export const REPLIES_PAGE_SIZE = 20
/** 每页条数 limit 的上限（DATA §26.1「夹在 1–50」） */
export const COMMENTS_LIMIT_MAX = 50
/** 每位访客滚动 1 分钟、1 小时内最多发几条评论 */
export const COMMENT_MINUTE_LIMIT = 5
export const COMMENT_HOURLY_LIMIT = 30
/** 不同举报人达到这个数，评论对作者以外的所有人不可见 */
export const COMMENT_AUTO_HIDE_REPORTS = 3

/** seed 访客可标记为演示访客与初始简介；公开的 ensureVisitor 不接受 isDemo */
export interface SeedVisitorInput extends EnsureVisitorInput {
  isDemo?: boolean
  bio?: string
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
  /**
   * 引用的帖子（DATA §27.3）：原样记下，不查帖子是否存在或可见（读取时再按查看者判断）。
   * 非演示信号且发起人不是演示访客时同时登记一条转换记录（计入 signalCount）；演示信号不登记
   */
  sourcePostId?: string | null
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
  /** V1.3-4 内容分区；缺省按 defaultPostCategory 推导 */
  category?: PostCategory
  /** V1.3-4 演示加精时刻（只供 local 演示种子） */
  featuredAt?: string | null
  cityId?: string | null
  placeId?: string | null
  aspect?: PostAspect
  searchedPlace?: SearchedPlace | null
  likeCount?: number
  /** 「已促成 N 个信号」的预置值（DATA §27.3）；缺省 0 */
  signalCount?: number
  /** 浏览数的预置值（DATA §38.1）；缺省 0 */
  viewCount?: number
  /** 「促成 N 次线下局」的预置值（DATA §38.1）；缺省 0 */
  meetCount?: number
  /** 恢复用：最后编辑时刻与已编辑次数（DATA §38.1） */
  editedAt?: string | null
  editCount?: number
  /** V1.4-6 D2（code-v1.4-6a M-3）：恢复用发帖正文 `@` 提及用户 ID 列表 */
  mentionIds?: string[]
  isDemo?: boolean
  createdAt?: string
}

/**
 * 同 id 已存在则跳过；只做结构校验（作者存在、文字 1–COMMENT_TEXT_MAX 字、时间），不做敏感词与频控（DATA §26.1）。
 * parentId、replyToId 原样记下，帖子与父评论此刻不在也收（可见性在读取时判断）
 */
export interface SeedCommentInput {
  id?: string
  postId: string
  visitorId: string
  parentId?: string | null
  replyToId?: string | null
  text: string
  isDemo?: boolean
  createdAt?: string
}

export interface SeedInput {
  visitors?: SeedVisitorInput[]
  signals?: SeedSignalInput[]
  posts?: SeedPostInput[]
  comments?: SeedCommentInput[]
  follows?: SeedFollowInput[]
}

export interface SeedResult {
  visitors: Visitor[]
  signals: SignalView[]
  /** 本次 seed 涉及的帖子（已存在的同 id 帖子也在其中，便于幂等恢复） */
  posts: PostView[]
  /** 本次 seed 新写入的评论 id（已存在的同 id 跳过、不在其中） */
  comments: string[]
}

export interface DataStore {
  /** @deprecated V1.4-5：生产 api 模式已退役（403 auth_required）；仅保留给 local 单测夹具与 D2 本机旧游客恢复 */
  ensureVisitor(input?: EnsureVisitorInput): Visitor
  getVisitor(visitorId: string): Visitor | null
  updateVisitorName(visitorId: string, name: string): Visitor

  getNearbySignals(viewerId: string, query: NearbyQuery): NearbySignal[]
  emitSignal(visitorId: string, input: EmitSignalInput): SignalView
  collapseSignal(visitorId: string, signalId: string): void
  extendSignal(visitorId: string, signalId: string, addMinutes?: 30): SignalView
  getSignal(viewerId: string, signalId: string): SignalView | null
  listMySignals(visitorId: string): SignalView[]

  respond(visitorId: string, signalId: string): Response
  withdrawResponse(visitorId: string, signalId: string): void
  listResponses(visitorId: string, signalId: string): ResponseView[]
  accept(visitorId: string, responseId: string): MeetRoom
  decline(visitorId: string, responseId: string): Response

  getMeetRoom(visitorId: string, signalId: string): MeetRoom | null
  getMeetRoomById(visitorId: string, roomId: string): MeetRoomView | null
  listMyMeetRooms(visitorId: string): MeetRoomView[]
  getMeetRoomSnapshot(visitorId: string, roomId: string): MeetRoomSnapshot | null
  listMeetMessages(visitorId: string, roomId: string): MeetMessage[]
  sendMeetMessage(
    visitorId: string,
    roomId: string,
    text: string,
    attachment?: ChatMessageAttachmentInput,
  ): MeetMessage
  leaveMeetRoom(visitorId: string, roomId: string): void

  report(visitorId: string, input: ReportInput): Report
  block(visitorId: string, targetVisitorId: string): Block

  wishBuddy(visitorId: string, roomId: string, targetVisitorId?: string): BuddyState
  listBuddies(visitorId: string): BuddyView[]
  removeBuddy(visitorId: string, peerId: string): void

  /** 搜索地点（DATA §19.1）：内存实现只搜内置地点表；站点实现代查高德；options.city 为可选粗粒度城市偏置 */
  searchPlaces(visitorId: string, query: string, options?: PlaceSearchOptions): PlaceHit[]

  /** 广场帖子（DATA §20.1） */
  createPost(visitorId: string, input: CreatePostInput): PostView
  listPosts(viewerId: string, query?: PostQuery): PostPage
  getPost(viewerId: string, postId: string): PostView | null
  deletePost(visitorId: string, postId: string): void

  /** 同感、收藏（DATA §25.1）：只改查看者本人的标记，返回更新后的视图 */
  setPostLike(visitorId: string, postId: string, on: boolean): PostView
  setPostFavorite(visitorId: string, postId: string, on: boolean): PostView
  listMarkedPosts(visitorId: string, kind: PostMarkKind): PostView[]

  /** 评论与回复（DATA §26.1）；可见性集中在 canSeeComment，计数与列表一致 */
  createComment(visitorId: string, input: CreateCommentInput): CommentView
  deleteComment(visitorId: string, commentId: string): void
  listComments(visitorId: string, postId: string, options?: PageOptions): CommentPage
  listReplies(visitorId: string, commentId: string, options?: PageOptions): ReplyPage
  /** 评论点赞（V1.2-4 P5）：返回最新评论视图（含 likeCount/liked/authorLiked） */
  setCommentLike(visitorId: string, commentId: string, on: boolean): CommentView

  /** 账号体系、不可改专属引力号与游客无损升级（DATA §32.4） */
  getAccount(visitorId: string): AccountView | null
  sendAuthCode(input: SendAuthCodeInput): SendAuthCodeResult
  authenticateWithCode(input: AuthenticateWithCodeInput): AuthenticateResult
  upgradeGuestAccount(visitorId: string, input: UpgradeGuestInput): AccountView
  bindIdentity(visitorId: string, input: BindIdentityInput): AccountView
  verifyOldIdentityForRebind(visitorId: string, input: VerifyOldIdentityInput): VerifyOldIdentityResult
  rebindIdentity(visitorId: string, input: RebindIdentityInput): AccountView
  unbindIdentity(visitorId: string, input: UnbindIdentityInput): AccountView
  updateProfile(visitorId: string, input: UpdateProfileInput): AccountView
  checkSliceIdAvailability(sliceId: string): SliceIdCheckResult
  adminAssignSliceId(input: AdminAssignSliceIdInput): AccountView
  requestAccountDeletion(visitorId: string, input: RequestAccountDeletionInput): AccountView
  cancelAccountDeletion(visitorId: string): AccountView

  /** 引力号密码体系（V1.3-3）：首次设密/三步改密、一步直登与忘记密码重置 */
  setPassword(visitorId: string, input: SetPasswordInput): AccountView
  loginWithPassword(input: PasswordLoginInput): AuthenticateResult
  resetPassword(input: ResetPasswordInput): void

  /** 个人主页与关注 / 粉丝 / 互关（DATA §33.3） */
  getUserProfile(viewerId: string, handle: string): UserProfileView | null
  listUserPosts(viewerId: string, targetVisitorId: string, options?: PageOptions): PostPage
  followUser(viewerId: string, targetVisitorId: string): FollowMutationResult
  unfollowUser(viewerId: string, targetVisitorId: string): FollowMutationResult
  listFollows(viewerId: string, targetVisitorId: string, tab: FollowTab, options?: PageOptions): FollowPage
  getSocialCounts(viewerId: string, targetVisitorId?: string): SocialCounts
  getSocialRelations(viewerId: string, targetVisitorIds: string[]): Record<string, SocialRelation>

  /** 互动通知与楼层直达（DATA §34.4）：通知只在既有写接口成功后内部产生，不新增写入 API */
  listNotifications(viewerId: string, filter: NotificationFilter, options?: PageOptions): NotificationPage
  getNotificationUnread(viewerId: string): NotificationUnread
  markNotificationsRead(viewerId: string, filter: NotificationFilter, upTo?: string): NotificationUnread
  getNotificationSettings(viewerId: string): NotificationSettings
  setNotificationSettings(viewerId: string, patch: Partial<NotificationSettings>): NotificationSettings
  getCommentContext(viewerId: string, commentId: string): CommentContext | null

  /** 文字私信与消息请求梯度（DATA §35.4） */
  getDirectPeerState(viewerId: string, targetVisitorId: string): DirectPeerState
  listDirectConversations(viewerId: string, box: DmBox, options?: PageOptions): DirectConversationPage
  getDirectConversation(viewerId: string, conversationId: string): DirectConversationView | null
  listDirectMessages(viewerId: string, conversationId: string, options?: PageOptions): DirectMessagePage
  sendDirectMessage(
    viewerId: string,
    targetVisitorId: string,
    text: string,
    attachment?: ChatMessageAttachmentInput,
  ): SendDirectMessageResult
  markDirectConversationRead(viewerId: string, conversationId: string): DmUnread
  ignoreDirectRequest(viewerId: string, conversationId: string): void
  deleteDirectConversation(visitorId: string, conversationId: string): void
  getDmUnread(viewerId: string): DmUnread
  getDmRequestPolicy(viewerId: string): DmRequestPolicy
  setDmRequestPolicy(viewerId: string, policy: DmRequestPolicy): DmRequestPolicy

  /** 隐私与安全中心与用户昵称搜索（DATA §36.2） */
  unblock(visitorId: string, targetVisitorId: string): void
  listBlockedUsers(viewerId: string, options?: PageOptions): BlockedUserPage
  getPrivacySettings(viewerId: string): PrivacySettings
  setPrivacySettings(viewerId: string, patch: PrivacySettingsPatch): PrivacySettings
  searchUsers(viewerId: string, query: string, options?: PageOptions): UserSearchPage

  /** 广场帖子搜索（DATA §37.2） */
  searchPosts(viewerId: string, query: string, options?: PostSearchOptions): PostSearchPage

  /** V1.3-4 搜索探索页站内热榜（契约 §4.1）；游客可读 */
  getSearchTrending(viewerId: string, input?: SearchTrendingInput): SearchTrending

  /** 限时编辑、浏览数与组局足迹（DATA §38.2） */
  editPost(viewerId: string, postId: string, patch: EditPostInput): PostView
  recordPostView(viewerId: string, postId: string): void
  getMyFootprint(visitorId: string): FootprintView

  /** 广场内容负反馈（V1.2-3 P2）：不感兴趣 / 减少此类内容 */
  submitPostFeedback(visitorId: string, postId: string, reason: PostFeedbackReason): void

  /** 仅测试/演示数据注入：绕过敏感词，保留结构校验；站点实现不得提供本方法 */
  seed(input: SeedInput): SeedResult
}

type Async<F> = F extends (...args: infer A) => infer R ? (...args: A) => Promise<R> : never

/** DataStore 去掉 seed 后，每个方法改为返回 Promise；错误以 DataError reject */
export type DataApi = { [K in Exclude<keyof DataStore, 'seed'>]: Async<DataStore[K]> }

/** 站点图片的引用（DATA §29.1）：'/api/post-images/<uuid>' */
export const SITE_IMAGE_REF = /^\/api\/post-images\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

const POST_INVALID = '内容有误，换一个再试'

/**
 * 看不见的字符（DATA §25.1）：STRIPPED_CHARS 定义在 src/lib/searchText.ts（与搜索共用，行为不变），直接从存下来的文本里去掉。
 * EMOJI_GLUE 是组成表情的字符（零宽连接符、变体选择符、旗帜用的标签字符），去掉会把组合表情拆散，所以保留在存下来的文本里，
 * 只在判空与敏感词检查时按去掉后的文本算
 */
const EMOJI_GLUE = /\u200D|[\uFE00-\uFE0F]|[\u{E0020}-\u{E007F}]/gu

/** 判空用的文本：再去掉 EMOJI_GLUE */
export function bareText(text: string): string {
  return text.replace(EMOJI_GLUE, '')
}

/** 敏感词检查用的文本（code 3b L-1 / L-3a）：先去掉不可见与表情连接符，再去空白、格式控制与组合附标，防止拆字绕过 */
export function sensitiveText(text: string): string {
  return bareText(text.replace(STRIPPED_CHARS, '')).replace(/(?:\s|\p{Cf}|\p{Mn})+/gu, '')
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

export interface NormalizedCommentText {
  /** 规整后存下来的文本；'' = 空 */
  text: string
  /** 按存下来的文本的码点数，界面计数直接用 */
  length: number
}

/**
 * 评论的规整（DATA §26.1）：createComment、seed、restoreLocalComments 共用，界面字数计数也用它。
 * 先去 STRIPPED_CHARS，连续空白与换行并成一个空格，去首尾空白，再数字数；去掉 EMOJI_GLUE 后为空的按空处理。
 * 不是字符串的按空处理
 */
export function normalizeCommentText(text: unknown): NormalizedCommentText {
  const raw = typeof text === 'string' ? text.replace(STRIPPED_CHARS, '') : ''
  const collapsed = raw.replace(/\s+/g, ' ').trim()
  const value = bareText(collapsed).trim() === '' ? '' : collapsed
  return { text: value, length: [...value].length }
}

export interface NormalizedDmText {
  /** 规整后存下来的文本；'' = 空 */
  text: string
  /** 按存下来的文本的码点数，界面计数直接用 */
  length: number
}

/**
 * 私信文本规整（DATA §35.2）：同 normalizePostText 的去 STRIPPED_CHARS + 去首尾空白 + 非空判定，
 * 保留换行；去掉 EMOJI_GLUE 后为空的按空处理；不是字符串的按空处理。
 */
export function normalizeDmText(text: unknown): NormalizedDmText {
  const { text: value, textLength } = normalizePostText({ text })
  return { text: value, length: textLength }
}

/** 「转成信号」的预填（DATA §27.1） */
export interface SignalDraftFromPost {
  /** 帖子的切片；null = 抽屉停在第 ① 步 */
  slice: SliceKey | null
  /** 规整并截到 SIGNAL_NOTE_MAX 字的「一句话」；'' = 由界面用该切片的第一条快捷短语 */
  note: string
  /** 帖子附的内置地点 id；null = 用转换者当前位置 */
  placeId: string | null
  need: 1
  ttlMinutes: 30
}

/** 换行（含 Unicode 行、段分隔符与 NEL） */
export const LINE_BREAK = /\r\n|[\r\n\u2028\u2029\u0085]/

/**
 * 按「用户看到的一个字」切分（扩展字素簇）：有 Intl.Segmenter 用它；没有时（部分 App 运行时）退回正则近似：
 * 一对区域指示符（旗帜），或一个基字符带上组合附标（含变体选择符）、肤色修饰、标签字符，再经零宽连接符接下一段
 */
const CLUSTER_EXTEND = '(?:[\\p{M}\\u{E0020}-\\u{E007F}]|\\p{Emoji_Modifier})'
const CLUSTER_BASE = '(?![\\p{M}\\u{E0020}-\\u{E007F}\\u200D]|\\p{Emoji_Modifier})[\\s\\S]'
const CLUSTER_FALLBACK = new RegExp(
  `\\p{Regional_Indicator}{2}|${CLUSTER_BASE}${CLUSTER_EXTEND}*(?:\\u200D${CLUSTER_BASE}${CLUSTER_EXTEND}*)*|[\\s\\S]`,
  'gu',
)

function graphemes(text: string): string[] {
  const Segmenter = (Intl as { Segmenter?: typeof Intl.Segmenter }).Segmenter
  if (typeof Segmenter === 'function') {
    return Array.from(new Segmenter(undefined, { granularity: 'grapheme' }).segment(text), (part) => part.segment)
  }
  return text.match(CLUSTER_FALLBACK) ?? []
}

/**
 * 截断后留在结尾会像没写完的字符（设计审查 A-4、code 3c L-9）：空白、零宽连接符（\u200D）、逗号顿号分号冒号（全角与半角）、各种开引号与开括号、连接号。
 * 收尾的标点（句号、问号、叹号、闭引号、闭括号、省略号）保留
 */
const DANGLING_TAIL = /[\s\u200D，、；：,;:（(【[「『“‘《〈{〔—–-]+$/u

/** 按码点数截到 max 以内，不切开字素簇（宁可少一个字） */
export function clipGraphemes(text: string, max: number): string {
  if ([...text].length <= max) return text
  let result = ''
  let length = 0
  for (const cluster of graphemes(text)) {
    const size = [...cluster].length
    if (length + size > max) break
    result += cluster
    length += size
  }
  return result
}

/**
 * 从帖子得出「转成信号」的预填（DATA §27.1）。平台无关的纯函数，界面与演示数据共用。
 * 一句话：有标题用标题，否则用正文第一个非空行；去看不见的字符（同 normalizePostText），空白与换行并成一个空格、去首尾空白，
 * 再按 emitSignal 的 note 口径（码点数）截到 SIGNAL_NOTE_MAX，不切开组合表情与代理对；截短时去掉结尾的半截标点（DANGLING_TAIL）。
 * 只剩组成表情的字符按空处理。不过敏感词
 */
export function signalDraftFromPost(post: Pick<PostView, 'title' | 'text' | 'slice' | 'placeId'>): SignalDraftFromPost {
  const source = typeof post === 'object' && post !== null ? post : ({} as Partial<PostView>)
  const isBlank = (value: string): boolean => bareText(value).trim() === ''
  const collapse = (value: string): string => value.replace(/\s+/g, ' ').trim()
  // 去掉不可见字符与 C0/C1 控制字符（保留 \t\r\n 与 U+0085 供切行与折空白，code 3c L-1）
  // eslint-disable-next-line no-control-regex
  const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u0084\u0086-\u009F]/g
  const clean = (value: unknown): string => (typeof value === 'string' ? value.replace(STRIPPED_CHARS, '').replace(CONTROL_CHARS, '') : '')
  let line = collapse(clean(source.title))
  if (isBlank(line)) {
    line = ''
    for (const raw of clean(source.text).split(LINE_BREAK)) {
      if (!isBlank(raw)) {
        line = collapse(raw)
        break
      }
    }
  }
  // 只有真的截短了才去掉结尾的半截标点；没截短的原样保留（那是作者自己写的）
  const cut = clipGraphemes(line, SIGNAL_NOTE_MAX)
  const clipped = (cut === line ? cut : cut.replace(DANGLING_TAIL, '')).trim()
  const slice = SLICES.some((item) => item.key === source.slice) ? (source.slice as SliceKey) : null
  const placeId = typeof source.placeId === 'string' && source.placeId !== '' ? source.placeId : null
  return { slice, note: isBlank(clipped) ? '' : clipped, placeId, need: 1, ttlMinutes: 30 }
}

/**
 * 信号引用的帖子 id 的结构校验（DATA §27.1；内存实现与站点适配器共用）：缺省、null、空串 → null（不引用）；
 * 不是字符串或超过 SOURCE_POST_ID_MAX → invalid_input「内容有误，换一个再试」，不带 field
 */
export function normalizeSourcePostId(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null
  if (typeof raw !== 'string' || raw.length > SOURCE_POST_ID_MAX) throw new DataError(POST_INVALID, 'invalid_input')
  return raw === '' ? null : raw
}

/** V1.3-2：大模型（DeepSeek / 本地规则降级）辅助帖子转信号建议，严禁含任何坐标字段 */
export interface PostSignalSuggestion {
  slice: SliceKey
  note: string
  need: number
  ttlMinutes: TtlMinutes
  source: 'deepseek' | 'fallback'
}

/** V1.3-2 P7：广场官方精选专题/合集摘要视图（零坐标） */
export interface PlazaCollectionView {
  id: string
  slug: string
  title: string
  subtitle: string
  coverUrl: string | null
  sortOrder: number
  postCount: number
  createdAt: string
}

/** V1.3-2 P7：广场官方精选专题详情视图（零坐标） */
export interface PlazaCollectionDetailView extends PlazaCollectionView {
  items: PostView[]
}
