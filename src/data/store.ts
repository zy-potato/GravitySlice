import {
  AUTH_PROVIDERS,
  hashIdentifier,
  maskEmail,
  maskPhone,
  normalizeEmail,
  normalizePhone,
  type ActiveAuthProvider,
  type AuthProvider,
} from '@/lib/auth'
import { bandOrder, boundingBox, distanceBand, inBoundingBox, type DistanceBand } from '@/lib/distance'
import { containsLinkOrContact } from '@/lib/dmFilter'
import { snapToGrid } from '@/lib/grid'
import { sha256Hex } from '@/lib/hash'
import { haversineMeters } from '@/lib/haversine'
import { newAvatarSeed, newId } from '@/lib/id'
import { hashPassword, isPasswordHashFormat, validatePassword, verifyPassword } from '@/lib/password'
import { CITIES, PLACES } from '@/lib/places'
import { containsSensitive } from '@/lib/sensitive'
import { matchesAllTerms, normalizeSearchQuery, POST_SEARCH_TERMS_MAX, searchTerms, STRIPPED_CHARS } from '@/lib/searchText'
import {
  generateRandomSliceId,
  inspectSliceId,
  isValidSliceId,
  normalizeSliceId,
  type SliceIdInspection,
} from '@/lib/sliceId'

import { DataError } from './errors'

export * from '@/lib/sliceId'
export * from '@/lib/auth'
export * from '@/lib/password'
export { POST_SEARCH_TERMS_MAX }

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
export const CITY_RADIUS_METERS = 50000 as const satisfies RadiusMeters
export const RADIUS_OPTIONS: readonly RadiusMeters[] = [500, 2000, 5000, CITY_RADIUS_METERS]

export type SignalStatus = 'active' | 'collapsed' | 'expired' | 'removed'
export type ResponseStatus = 'pending' | 'accepted' | 'declined'
export type ReportTargetType = 'signal' | 'visitor' | 'post' | 'comment' | 'dm_message'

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
}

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

export interface CreateCommentInput {
  postId: string
  text: string
  /** 回复的目标：一级评论或回复 */
  replyToId?: string | null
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
  cityId?: string | null
  placeId?: string | null
  aspect?: PostAspect
  /** 与 placeId 互斥；给了时 placeId 为 null，cityId 取同名的内置城市（去掉末尾「市」后相等），匹配不上为 null */
  searchedPlace?: SearchedPlace | null
}

export type PlazaFeedTab = 'discover' | 'local' | 'following'

export interface PostQuery {
  cityId?: string | null
  slice?: SliceKey | null
  sort?: 'latest' | 'hot'
  cursor?: string | null
  tab?: PlazaFeedTab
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
  /** DATA §38.1：旧记录缺省兼容；恢复时非法值按缺省处理，不丢整条帖子 */
  editedAt?: string | null
  editCount?: number
  viewCount?: number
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

/** editPost 的补丁：只能改这三项；缺省 = 不改。title: null 表示清空标题 */
export interface EditPostInput {
  title?: string | null
  text?: string
  slice?: SliceKey | null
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

/** V1.1-6b 引力号密码登录（DATA §39.1）：失败锁与第二步票据，只在内存 */
export const PASSWORD_LOGIN_MAX_FAILURES = 5
export const PASSWORD_LOGIN_LOCK_MS = 15 * 60 * 1000
export const PASSWORD_LOGIN_TICKET_TTL_MS = 10 * 60 * 1000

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
  | 'password_login'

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
  provider: AuthProvider
  identifier?: string
  identityId?: string
  purpose: AuthCodePurpose
  /** 仅 purpose === 'password_login' 使用（DATA §39.1） */
  loginTicket?: string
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

/** 引力号密码登录（DATA §39.1） */
export interface SetPasswordInput {
  identityId: string
  code: string
  password: string
}

export interface StartPasswordLoginInput {
  sliceId: string
  password: string
}

export interface StartPasswordLoginResult {
  loginTicket: string
  ticketExpiresAt: string
  identities: AuthIdentityView[]
}

export interface CompletePasswordLoginInput {
  loginTicket: string
  identityId: string
  code: string
  guestVisitorId?: string | null
  mergeGuestData?: boolean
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

export type NotificationKind = 'follow' | 'like' | 'favorite' | 'comment' | 'reply' | 'conversion' | 'achievement'
export const NOTIFICATION_KINDS: readonly NotificationKind[] = [
  'follow',
  'like',
  'favorite',
  'comment',
  'reply',
  'conversion',
  'achievement',
]
/** 列表筛选：comments = comment + reply；reactions = like + favorite；follows = follow；system = achievement；all = 全部（含 conversion） */
export type NotificationFilter = 'all' | 'comments' | 'reactions' | 'follows' | 'system'
export const NOTIFICATION_FILTERS: readonly NotificationFilter[] = ['all', 'comments', 'reactions', 'follows', 'system']
/** 免打扰分组：comments = comment + reply；reactions = like + favorite；follows；conversions；system = achievement */
export type NotificationGroup = 'comments' | 'reactions' | 'follows' | 'conversions' | 'system'
export const NOTIFICATION_GROUPS: readonly NotificationGroup[] = ['comments', 'reactions', 'follows', 'conversions', 'system']
/** 每类通知所属的免打扰分组 */
export const NOTIFICATION_GROUP_OF: Readonly<Record<NotificationKind, NotificationGroup>> = Object.freeze({
  follow: 'follows',
  like: 'reactions',
  favorite: 'reactions',
  comment: 'comments',
  reply: 'comments',
  conversion: 'conversions',
  achievement: 'system',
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

export interface SendDirectMessageResult {
  conversation: DirectConversationView
  message: DirectMessageView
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

// ---- V1.1-4 隐私与安全中心与用户昵称搜索（DATA §36.1）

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
  /** 只看某个切片（「话题」= 现有切片）；null / 缺省 = 全部 */
  slice?: SliceKey | null
  /** 缺省 'relevance' */
  sort?: PostSearchSort
}

export interface PostSearchPage {
  items: PostView[]
  nextCursor: string | null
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
    | keyof StartPasswordLoginResult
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
    | keyof StartPasswordLoginResult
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
export type PostField = 'title' | 'text' | 'place' | 'images'

/** createComment 的输入拒绝（空、超长、敏感词）与频控带的字段（DATA §26.1） */
export type CommentField = 'comment'

/** 账号与资料接口出错字段（DATA §32.3） */
export type AccountField = 'phone' | 'email' | 'code' | 'bio' | 'avatar' | 'sliceId' | 'name' | 'password'

export type DataErrorField = EmitField | PostField | CommentField | AccountField

export { DataError }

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

  /** 引力号密码登录（DATA §39.2）：设置 / 修改密码只认绑定验证码；登录须密码 + 绑定验证码两步 */
  setPassword(visitorId: string, input: SetPasswordInput): AccountView
  startPasswordLogin(input: StartPasswordLoginInput): StartPasswordLoginResult
  completePasswordLogin(input: CompletePasswordLoginInput): AuthenticateResult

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
  markNotificationsRead(viewerId: string, filter: NotificationFilter): NotificationUnread
  getNotificationSettings(viewerId: string): NotificationSettings
  setNotificationSettings(viewerId: string, patch: Partial<NotificationSettings>): NotificationSettings
  getCommentContext(viewerId: string, commentId: string): CommentContext | null

  /** 文字私信与消息请求梯度（DATA §35.4） */
  getDirectPeerState(viewerId: string, targetVisitorId: string): DirectPeerState
  listDirectConversations(viewerId: string, box: DmBox, options?: PageOptions): DirectConversationPage
  getDirectConversation(viewerId: string, conversationId: string): DirectConversationView | null
  listDirectMessages(viewerId: string, conversationId: string, options?: PageOptions): DirectMessagePage
  sendDirectMessage(viewerId: string, targetVisitorId: string, text: string): SendDirectMessageResult
  markDirectConversationRead(viewerId: string, conversationId: string): DmUnread
  ignoreDirectRequest(viewerId: string, conversationId: string): void
  deleteDirectConversation(viewerId: string, conversationId: string): void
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

  /** 限时编辑、浏览数与组局足迹（DATA §38.2） */
  editPost(viewerId: string, postId: string, patch: EditPostInput): PostView
  recordPostView(viewerId: string, postId: string): void
  getMyFootprint(viewerId: string): FootprintView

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

/** 内存实现专属能力：本人评论与评论举报隐藏的导出与导入（DATA §26.2）。入参由 restoreLocalComments 先校验 */
export interface MemoryStoreComments {
  exportComments(visitorId: string): StoredComments
  /** 同 id 已存在的评论跳过（幂等）；访客不存在时什么都不做 */
  importComments(visitorId: string, stored: StoredComments): void
}

/** 内存实现专属能力：本人转换记录的导出与导入（DATA §27.2）。入参由 restoreLocalPostConversions 先校验 */
export interface MemoryStorePostConversions {
  /** 本人的转换记录，按 at 降序（同刻按 signalId） */
  exportPostConversions(visitorId: string): StoredPostConversion[]
  /** 同 signalId 已有记录的跳过（幂等）；访客不存在时什么都不做 */
  importPostConversions(visitorId: string, records: StoredPostConversion[]): void
}

/** 内存实现专属能力：本人会话数据的导出与导入（DATA §31）。入参由 restoreLocalSession 先校验 */
export interface MemoryStoreSession {
  /** 本人（非演示）的信号、回应、拉黑、搭子与意愿；访客不存在返回全空数组 */
  exportSession(visitorId: string): StoredLocalSession
  /** 幂等导入（同 id 跳过，不覆盖已有记录）；跳过 demo- 开头的信号与回应；访客不存在时什么都不做 */
  importSession(visitorId: string, session: StoredLocalSession): void
}

/** 内存实现专属能力：本机账号注册表的导出与导入（DATA §32.5） */
export interface MemoryStoreAccounts {
  exportAccounts(): StoredAccountRecord[]
  importAccounts(records: StoredAccountRecord[]): number
}

/** 内存实现专属能力：本机关注关系的导出与导入（DATA §33.4） */
export interface MemoryStoreFollows {
  exportFollows(): StoredFollowRecord[]
  importFollows(records: StoredFollowRecord[]): number
}

/** 内存实现专属能力：本机互动通知的导出与导入（DATA §34.4）。入参由 restoreLocalNotifications 先校验 */
export interface MemoryStoreNotifications {
  /** 收件人现存通知（按 updatedAt 降序，≤ STORED_NOTIFICATIONS_MAX）与免打扰设置；访客不存在时为空与默认设置 */
  exportNotifications(recipientId: string): StoredNotificationState
  /** 同 id 已存在的跳过（幂等）；访客不存在或是演示访客时什么都不做；返回实际导入条数 */
  importNotifications(recipientId: string, state: StoredNotificationState): number
}

/** 内存实现专属能力：本机私信与请求策略的导出与导入（DATA §35.4） */
export interface MemoryStoreDirectMessages {
  exportDirectMessages(): StoredDmState
  importDirectMessages(state: StoredDmState): number
}

/** 内存实现专属能力：本机隐私开关的导出与导入（DATA §36.3） */
export interface MemoryStorePrivacy {
  exportPrivacySettings(visitorId: string): PrivacySettings
  importPrivacySettings(visitorId: string, raw: unknown): boolean
}

/** 内存实现专属能力：本机碰面记录与真实成就的导出与导入（DATA §38.2）。入参由 restoreLocalFootprint 先校验 */
export interface MemoryStoreFootprint {
  /** 本人参与的真实碰面记录（最新 STORED_MEETUPS_MAX 条）与真实成就；演示一律不导出 */
  exportFootprint(visitorId: string): StoredFootprintState
  /** 碰面记录按 id 幂等；成就同 key 取较早；访客不存在时什么都不做；返回实际导入的碰面条数 */
  importFootprint(visitorId: string, state: StoredFootprintState): number
}

/** 内存实现专属能力：按帖子 id 导出完整可持久化字段（DATA §38.5）；演示帖、已删帖、不存在返回 null */
export interface MemoryStorePostRecord {
  exportStoredPost(postId: string): StoredPost | null
}

/** 内存实现专属能力：本机浏览去重记录的导出与导入（DATA §38.2） */
export interface MemoryStorePostViews {
  /** 只导出 POST_VIEW_DEDUPE_MS 内、≤ STORED_POST_VIEWS_MAX 条 */
  exportPostViews(viewerId: string): StoredPostView[]
  /** 同帖保留较晚的一条；访客不存在时什么都不做；返回实际写入条数 */
  importPostViews(viewerId: string, records: StoredPostView[]): number
}

interface DirectMessageRecord {
  id: string
  senderId: string
  text: string
  createdAt: string
  createdAtMs: number
  isRequest: boolean
  /** 内存递增序号：保证同毫秒发送/删除/已读顺序确定，不修改对外 createdAt */
  seq: number
}

interface DirectConversationRecord {
  id: string
  aId: string
  bId: string
  status: DmConversationStatus
  requestInitiatorId: string | null
  ignoredByRecipientAt: string | null
  deletedBeforeA: string | null
  deletedBeforeAMs: number | null
  deletedBeforeASeq: number
  deletedBeforeB: string | null
  deletedBeforeBMs: number | null
  deletedBeforeBSeq: number
  readAtA: string | null
  readAtAMs: number | null
  readAtASeq: number
  readAtB: string | null
  readAtBMs: number | null
  readAtBSeq: number
  createdAt: string
  updatedAt: string
  updatedAtMs: number
  messages: DirectMessageRecord[]
}

/** 存储层的通知（DATA §34.1）：只存引用 id，不存文本快照；视图在读取时按收件人可见性现算 */
interface NotificationRecord {
  id: string
  kind: NotificationKind
  /** 最近在前，去重，≤ NOTIFICATION_ACTORS_MAX */
  actorIds: string[]
  postId: string | null
  commentId: string | null
  replyTargetId: string | null
  signalId: string | null
  /** achievement 类的成就 key（DATA §38.3）；其余 null */
  achievement: AchievementKey | null
  /** 演示成就通知：只在内存，不导出，prune 时删除 */
  demoAchievement: boolean
  read: boolean
  createdAt: string
  updatedAt: string
  /** updatedAt 的毫秒，排序、游标与保留期用 */
  updatedAtMs: number
}

const NOTIFICATION_FILTER_INVALID = '无效的通知类型'
const NOTIFICATION_SETTINGS_INVALID = '免打扰设置不正确'
const DAY_MS = 24 * 60 * 60 * 1000

/** 筛选 → 包含的通知类型 */
const NOTIFICATION_FILTER_KINDS: Readonly<Record<NotificationFilter, readonly NotificationKind[]>> = {
  all: NOTIFICATION_KINDS,
  comments: ['comment', 'reply'],
  reactions: ['like', 'favorite'],
  follows: ['follow'],
  system: ['achievement'],
}

function defaultNotificationSettings(): NotificationSettings {
  return { comments: false, reactions: false, follows: false, conversions: false, system: false }
}

function isNotificationFilter(value: unknown): value is NotificationFilter {
  return typeof value === 'string' && (NOTIFICATION_FILTERS as readonly string[]).includes(value)
}

/** 存储层的评论；replyToId 是被回复的那条评论（一级或回复），视图里的 replyTo 读取时再推出 */
interface Comment {
  id: string
  postId: string
  authorId: string
  parentId: string | null
  replyToId: string | null
  text: string
  isDemo: boolean
  createdAt: string
  /** createdAt 的毫秒，排序与游标用 */
  createdAtMs: number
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
  /** 搜到的地点（DATA §29.1）；有它时 placeId 为 null */
  placeName: string | null
  placeCity: string | null
  likeCount: number
  /** 「已促成 N 个信号」的预置值（演示帖的种子值，自己发的为 0） */
  signalCount: number
  /** 浏览数（预置值 + 真实浏览，DATA §38.1） */
  viewCount: number
  /** 「促成 N 次线下局」的预置值（演示帖的种子值，自己发的为 0） */
  meetCount: number
  /** 最后编辑时刻与已编辑次数（DATA §38.1） */
  editedAt: string | null
  editCount: number
  isDemo: boolean
  createdAt: string
  aspect: PostAspect
}

/** 碰面记录（DATA §38.2）：met 首次成立时写入；isDemo 的只在内存。不含地点、坐标、消息文本 */
interface MeetupRecord {
  id: string
  signalId: string
  slice: SliceKey
  initiatorId: string
  responderId: string
  sourcePostId: string | null
  metAt: string
  metAtMs: number
  isDemo: boolean
}

interface AchievementRecord {
  unlockedAt: string
  isDemo: boolean
}

/** 转换记录（DATA §27.1）：哪位访客把哪篇帖子转成了哪条信号；按 signalId 唯一 */
interface PostConversion {
  postId: string
  signalId: string
  visitorId: string
  at: string
}

const POST_INVALID = '内容有误，换一个再试'

/**
 * 图片引用白名单（DATA §20.1 红线）：只认本机图 'idb:<key>'、内置演示图路径与站点图片的同源路径（§29.1），整串匹配。
 * 用白名单而不是拦 data:/blob:，因为 URL 解析会吞掉控制字符和协议名里的空白，黑名单拦不住；
 * 也挡住第三方地址（查看者的浏览器会去请求，等于跟踪像素）。内存实现对站点图片只做格式校验
 */
const IDB_REF = /^idb:[A-Za-z0-9_-]{1,64}$/
const DEMO_REF = /^\/demo\/plaza\/[a-z0-9-]+\.(webp|svg)$/
const DEMO_VIDEO_REF = /^\/demo\/plaza\/[a-z0-9-]+\.(mp4|webm)$/
/** 站点图片的引用（DATA §29.1）：'/api/post-images/<uuid>' */
export const SITE_IMAGE_REF = /^\/api\/post-images\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

function isPostImageRef(ref: unknown): ref is string {
  return (
    typeof ref === 'string' && ref.length <= POST_REF_MAX && (IDB_REF.test(ref) || DEMO_REF.test(ref) || SITE_IMAGE_REF.test(ref))
  )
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
 * 看不见的字符（DATA §25.1）：STRIPPED_CHARS 定义在 src/lib/searchText.ts（与搜索共用，行为不变），直接从存下来的文本里去掉。
 * EMOJI_GLUE 是组成表情的字符（零宽连接符、变体选择符、旗帜用的标签字符），去掉会把组合表情拆散，所以保留在存下来的文本里，
 * 只在判空与敏感词检查时按去掉后的文本算
 */
const EMOJI_GLUE = /\u200D|[\uFE00-\uFE0F]|[\u{E0020}-\u{E007F}]/gu

/** 判空用的文本：再去掉 EMOJI_GLUE */
function bareText(text: string): string {
  return text.replace(EMOJI_GLUE, '')
}

/** 敏感词检查用的文本（code 3b L-1 / L-3a）：先去掉不可见与表情连接符，再去空白、格式控制与组合附标，防止拆字绕过 */
function sensitiveText(text: string): string {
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
const LINE_BREAK = /\r\n|[\r\n\u2028\u2029\u0085]/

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
function clipGraphemes(text: string, max: number): string {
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

const COMMENT_PAGE_INVALID = '分页参数不正确'

/** 游标：上一页最后一条的 (createdAt 毫秒, id)，形如 `<毫秒>.<id>`；对调用方不透明 */
function encodeCursor(comment: { createdAtMs: number; id: string }): string {
  return `${comment.createdAtMs}.${comment.id}`
}

function decodeCursor(cursor: unknown): { ms: number; id: string } | null {
  if (cursor === undefined || cursor === null) return null
  if (typeof cursor !== 'string' || cursor.length > 100) throw new DataError(COMMENT_PAGE_INVALID, 'invalid_input')
  const match = /^(\d{1,15})\.([\s\S]{1,64})$/.exec(cursor)
  if (!match) throw new DataError(COMMENT_PAGE_INVALID, 'invalid_input')
  return { ms: Number(match[1]), id: match[2] as string }
}

function pageLimit(limit: unknown, fallback: number, max = COMMENTS_LIMIT_MAX): number {
  if (limit === undefined || limit === null) return fallback
  if (typeof limit !== 'number' || !Number.isFinite(limit)) throw new DataError(COMMENT_PAGE_INVALID, 'invalid_input')
  return Math.min(max, Math.max(1, Math.floor(limit)))
}

/** 一级评论：新的在前，同刻按 id 升序 */
function compareTopLevel(a: { createdAtMs: number; id: string }, b: { createdAtMs: number; id: string }): number {
  return b.createdAtMs - a.createdAtMs || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
}

/** 回复：旧的在前，同刻按 id 升序 */
function compareReply(a: { createdAtMs: number; id: string }, b: { createdAtMs: number; id: string }): number {
  return a.createdAtMs - b.createdAtMs || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
}

/** 按 compare 排好的列表里，严格排在游标之后的一页；游标那条已被删也照样接得上（不重不漏） */
function pageAfter<T extends { createdAtMs: number; id: string }>(
  sorted: T[],
  cursor: { ms: number; id: string } | null,
  limit: number,
  compare: (a: { createdAtMs: number; id: string }, b: { createdAtMs: number; id: string }) => number,
): { items: T[]; nextCursor: string | null } {
  const key = cursor ? { createdAtMs: cursor.ms, id: cursor.id } : null
  const rest = key ? sorted.filter((item) => compare(item, key) > 0) : sorted
  const items = rest.slice(0, limit)
  const last = items[items.length - 1]
  return { items, nextCursor: rest.length > limit && last ? encodeCursor(last) : null }
}

/** 单行文字（搜到的地点名、城市名，DATA §29.1）：规整同标题（去看不见的字符、空白折成一个空格、去首尾），只剩组成表情的字符按空 */
function normalizeLine(value: unknown): string {
  const line = (typeof value === 'string' ? value.replace(STRIPPED_CHARS, '') : '').replace(/\s+/g, ' ').trim()
  return bareText(line).trim() === '' ? '' : line
}

/** 搜到的地点的城市名去掉末尾「市」后与内置城市同名 → 该城市 id（DATA §29.1） */
function cityIdByName(name: string): string | null {
  const key = name.replace(/市$/, '')
  if (!key) return null
  return CITIES.find((city) => city.name.replace(/市$/, '') === key)?.id ?? null
}

/** 搜到的地点（DATA §29.1）：只取 name、city（多出的字段丢弃，不收坐标）；name 1–40 字、city 0–20 字 */
function normalizeSearchedPlace(raw: unknown): SearchedPlace | null {
  if (raw === undefined || raw === null) return null
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new DataError(POST_INVALID, 'invalid_input')
  const { name: rawName, city: rawCity } = raw as { name?: unknown; city?: unknown }
  if (typeof rawName !== 'string') throw new DataError(POST_INVALID, 'invalid_input')
  if (rawCity !== undefined && rawCity !== null && typeof rawCity !== 'string') throw new DataError(POST_INVALID, 'invalid_input')
  const name = normalizeLine(rawName)
  const city = normalizeLine(rawCity ?? '')
  const nameLength = [...name].length
  if (nameLength < 1 || nameLength > SEARCHED_PLACE_NAME_MAX || [...city].length > PLACE_CITY_MAX) {
    throw new DataError(POST_INVALID, 'invalid_input')
  }
  return { name, city }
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
  placeName: string | null
  placeCity: string | null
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
  const searched = normalizeSearchedPlace(input.searchedPlace)
  if (placeId !== null) {
    if (searched) throw new DataError(POST_INVALID, 'invalid_input') // 与 searchedPlace 互斥
    const place = PLACES.find((item) => item.id === placeId)
    if (!place) throw new DataError(POST_INVALID, 'invalid_input')
    cityId = place.cityId // 两者矛盾按 placeId 为准
  }
  if (searched) cityId = cityIdByName(searched.city)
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
  return {
    title: title === '' ? null : title,
    text,
    images,
    video,
    slice,
    cityId,
    placeId,
    placeName: searched?.name ?? null,
    placeCity: searched?.city ?? null,
    aspect,
  }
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

/**
 * 信号引用的帖子 id 的结构校验（DATA §27.1；内存实现与站点适配器共用）：缺省、null、空串 → null（不引用）；
 * 不是字符串或超过 SOURCE_POST_ID_MAX → invalid_input「内容有误，换一个再试」，不带 field
 */
export function normalizeSourcePostId(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null
  if (typeof raw !== 'string' || raw.length > SOURCE_POST_ID_MAX) throw new DataError(POST_INVALID, 'invalid_input')
  return raw === '' ? null : raw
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

interface AccountState {
  id: string
  isRegistered: boolean
  status: AccountStatus
  sliceId: string | null
  avatarUrl: string | null
  bio: string
  identities: StoredAuthIdentity[]
  nicknameChangedAt: string[]
  deletionRequestedAt: string | null
  deletionScheduledAt: string | null
  passwordHash: string | null
  passwordUpdatedAt: string | null
}

interface AuthChallenge {
  provider: ActiveAuthProvider
  identifierHash: string
  purpose: AuthCodePurpose
  visitorId: string | null
  identityId: string | null
  codeHash: string
  expiresAtMs: number
  attempts: number
}

/** 密码登录第二步票据（DATA §39.2）：10 分钟单次，只在内存 */
interface PasswordLoginTicketRecord {
  ticket: string
  visitorId: string
  expiresAtMs: number
}

interface RebindTicketRecord {
  ticket: string
  visitorId: string
  identityId: string
  provider: ActiveAuthProvider
  expiresAtMs: number
}

const IDB_AVATAR_REF = /^idb:avatar-[A-Za-z0-9_-]{1,64}$/
const SITE_AVATAR_REF = /^\/api\/avatars\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const AVATAR_SEED_SAFE = /^[A-Za-z0-9_-]{1,64}$/
const SHA256_HEX_PATTERN = /^[0-9a-f]{64}$/
const ACCOUNT_RAW_SCAN_MAX = 2000

const AUTH_CODE_PURPOSES: readonly AuthCodePurpose[] = [
  'login_or_register',
  'upgrade',
  'bind',
  'rebind_verify_old',
  'rebind_bind_new',
  'unbind',
  'delete_account',
  'set_password',
  'password_login',
]

function isAvatarUrl(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= POST_REF_MAX &&
    (IDB_AVATAR_REF.test(value) || SITE_AVATAR_REF.test(value))
  )
}

function isStrictIsoString(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const ms = Date.parse(value)
  return !Number.isNaN(ms) && new Date(ms).toISOString() === value
}

function isActiveAuthProvider(provider: AuthProvider): provider is ActiveAuthProvider {
  return provider === 'phone' || provider === 'email'
}

function requireActiveProvider(provider: unknown): ActiveAuthProvider {
  if (typeof provider !== 'string' || !(AUTH_PROVIDERS as readonly string[]).includes(provider)) {
    throw new DataError('未知的登录方式', 'invalid_input')
  }
  if (!isActiveAuthProvider(provider as AuthProvider)) {
    throw new DataError('该登录方式将在后续版本开放', 'not_implemented')
  }
  return provider as ActiveAuthProvider
}

function normalizeAndMaskTarget(
  provider: ActiveAuthProvider,
  rawIdentifier: unknown,
): { normalized: string; identifierHash: string; maskedTarget: string } {
  const raw = typeof rawIdentifier === 'string' ? rawIdentifier : ''
  if (provider === 'phone') {
    const normalized = normalizePhone(raw)
    if (!normalized) throw new DataError('请输入正确的 11 位手机号', 'invalid_input', 'phone')
    return {
      normalized,
      identifierHash: hashIdentifier('phone', normalized),
      maskedTarget: maskPhone(normalized),
    }
  }
  const normalized = normalizeEmail(raw)
  if (!normalized) throw new DataError('请输入正确的邮箱地址', 'invalid_input', 'email')
  return {
    normalized,
    identifierHash: hashIdentifier('email', normalized),
    maskedTarget: maskEmail(normalized),
  }
}

function normalizeNicknameField(raw: unknown): string {
  if (typeof raw !== 'string') throw new DataError('昵称不能为空', 'invalid_input', 'name')
  const cleaned = raw.replace(STRIPPED_CHARS, '').replace(/\s+/g, ' ').trim()
  if (bareText(cleaned).trim() === '') throw new DataError('昵称不能为空', 'invalid_input', 'name')
  if ([...cleaned].length > 20) throw new DataError('昵称不能超过 20 字', 'invalid_input', 'name')
  const hit = containsSensitive(sensitiveText(cleaned))
  if (hit) throw new DataError(`昵称包含敏感词「${hit}」，请修改后重试`, 'invalid_input', 'name')
  return cleaned
}

function cleanBioText(raw: string): string {
  const collapsed = raw.replace(STRIPPED_CHARS, '').replace(/\s+/g, ' ').trim()
  return bareText(collapsed).trim() === '' ? '' : collapsed
}

function normalizeBioField(raw: unknown, checkSensitiveWords: boolean): string {
  if (typeof raw !== 'string') throw new DataError('简介格式无效', 'invalid_input', 'bio')
  const cleaned = cleanBioText(raw)
  if ([...cleaned].length > BIO_MAX) throw new DataError(`简介不能超过 ${BIO_MAX} 字`, 'invalid_input', 'bio')
  if (checkSensitiveWords && cleaned !== '') {
    const hit = containsSensitive(sensitiveText(cleaned))
    if (hit) throw new DataError(`简介包含敏感词「${hit}」，请修改后重试`, 'invalid_input', 'bio')
  }
  return cleaned
}

/** seed 专用简介规整：安全截断至 BIO_MAX，绕过敏感词检查 */
function sanitizeSeedBio(raw: string): string {
  const cleaned = cleanBioText(raw)
  return clipGraphemes(cleaned, BIO_MAX).trim()
}

function generateSixDigitCode(): string {
  const buf = new Uint32Array(1)
  const limit = Math.floor(0x1_0000_0000 / 1_000_000) * 1_000_000
  while (true) {
    globalThis.crypto.getRandomValues(buf)
    const val = buf[0]!
    if (val < limit) return String(val % 1_000_000).padStart(6, '0')
  }
}

export function createMemoryStore(
  options: MemoryStoreOptions = {},
): DataStore &
  MemoryStorePrune &
  MemoryStorePostMarks &
  MemoryStoreComments &
  MemoryStorePostConversions &
  MemoryStoreSession &
  MemoryStoreAccounts &
  MemoryStoreFollows &
  MemoryStoreNotifications &
  MemoryStoreDirectMessages &
  MemoryStorePrivacy &
  MemoryStoreFootprint &
  MemoryStorePostViews &
  MemoryStorePostRecord {
  const now = options.now ?? ((): number => Date.now())
  const iso = (): string => new Date(now()).toISOString()

  const visitors = new Map<string, Visitor>()
  const signals = new Map<string, Signal>()
  const responses = new Map<string, Response>()
  const rooms = new Map<string, MeetRoom>()
  const messages = new Map<string, MeetMessage>()
  const reports = new Map<string, Report>()
  /** 举报过某条帖子的不同访客集合（帖子 id → 举报人 id），供 postReporterCount O(1) 读取（3a L-4） */
  const postReporters = new Map<string, Set<string>>()
  const blocks = new Map<string, Block>()
  const posts = new Map<string, Post>()
  /** 「下次还约」意愿，按「谁 → 对谁」一条，键 `${wisherId}:${targetId}`（DATA §18.1） */
  const wishes = new Map<string, BuddyWish>()
  /** 搭子关系，按无序的一对人一条，键见 pairKey */
  const buddies = new Map<string, BuddyPair>()
  /** 关注有向边，键 `${followerId}:${followeeId}`（DATA §33） */
  const follows = new Map<string, StoredFollowRecord>()
  /** 新建关注频控事件时间戳，按 followerId 记（DATA §33） */
  const followRateEvents = new Map<string, number[]>()
  /**
   * 帖子的同感、收藏（帖子 id → 访客 id → 点的时刻）与举报隐藏（帖子 id → 举报过的访客，DATA §25.1）。
   * 按帖子 id 记、不挂在帖子上：演示帖被清掉后记录仍在，同 id 重建后照常生效（修 L-2）
   */
  const postLikes = new Map<string, Map<string, string>>()
  const postFavorites = new Map<string, Map<string, string>>()
  const postHides = new Map<string, Set<string>>()
  /** 评论（DATA §26.1） */
  const comments = new Map<string, Comment>()
  /**
   * 评论举报（评论 id → 举报人 → 举报记录）与举报隐藏（评论 id → 看不到它的访客：举报人与恢复出来的隐藏）。
   * 同帖子的口径：按评论 id 记，演示评论被清后记录仍在，同 id 重建后照常生效
   */
  const commentReports = new Map<string, Map<string, Report>>()
  const commentHides = new Map<string, Set<string>>()
  /**
   * 转换记录（DATA §27.1），按 signalId 唯一（计数按信号去重）；conversionsByPost 是按帖子的索引（帖子 id → signalId 集合）。
   * 同感的口径：按帖子 id 记、不挂在帖子上，演示帖被清掉后真实访客的记录仍在，同 id 重建后照常计数
   */
  const conversions = new Map<string, PostConversion>()
  const conversionsByPost = new Map<string, Set<string>>()
  /** 互动通知（DATA §34）：收件人 id → 通知 id → 记录；免打扰设置按收件人记，缺省全 false */
  const notifications = new Map<string, Map<string, NotificationRecord>>()
  const notificationSettings = new Map<string, NotificationSettings>()
  /** 碰面记录（DATA §38.2），按房间 id 唯一；meetupsByPost 只索引真实记录（帖子 id → 房间 id 集合），供 meetCount O(1) 读取 */
  const meetups = new Map<string, MeetupRecord>()
  const meetupsByPost = new Map<string, Set<string>>()
  /** 成就（DATA §38.2）：访客 id → key → 记录；演示成就只在内存，不导出 */
  const achievements = new Map<string, Map<AchievementKey, AchievementRecord>>()
  /** 浏览去重（DATA §38.2）：查看者 id → 帖子 id → 最近计入的毫秒；只给查看者本人去重，没有按帖子列出的接口 */
  const postViewRecords = new Map<string, Map<string, number>>()
  /** 文字私信与消息请求梯度（DATA §35） */
  const dmConversations = new Map<string, DirectConversationRecord>()
  const dmConversationsByPair = new Map<string, string>()
  const dmMessageIndex = new Map<string, string>()
  const dmPolicies = new Map<string, DmRequestPolicy>()
  const dmRequestEvents = new Map<string, { targetId: string; atMs: number }[]>()
  const dmNormalRateEvents = new Map<string, number[]>()
  let dmSeq = 0

  /** 隐私开关与用户搜索频控（DATA §36） */
  const privacySettings = new Map<string, PrivacySettings>()
  const userSearchRateEvents = new Map<string, number[]>()
  /** 帖子搜索频控（DATA §37.2）：与用户搜索分开的独立桶，只在内存不落盘 */
  const postSearchRateEvents = new Map<string, number[]>()
  const PRIVACY_SETTING_KEYS: readonly (keyof PrivacySettings)[] = ['hideFollowLists', 'hideFromNicknameSearch']
  const SLICE_ID_SEARCH_RE = /^(XL|GS)\d{8}$/i

  const defaultPrivacySettings = (): PrivacySettings => ({
    hideFollowLists: false,
    hideFromNicknameSearch: false,
  })

  const privacySettingsOf = (visitorId: string): PrivacySettings => {
    const saved = privacySettings.get(visitorId)
    return saved ? { ...saved } : defaultPrivacySettings()
  }

  interface UserSearchCandidate {
    visitor: Visitor
    acc: AccountState | undefined
    rank: 0 | 1 | 2
    demoRank: 0 | 1
    regRank: 0 | 1
    createdAtMs: number
    id: string
  }

  interface UserSearchCursor {
    rank: number
    demoRank: number
    regRank: number
    createdAtMs: number
    id: string
  }

  const compareUserSearch = (a: UserSearchCursor, b: UserSearchCursor): number =>
    a.rank - b.rank ||
    a.demoRank - b.demoRank ||
    a.regRank - b.regRank ||
    b.createdAtMs - a.createdAtMs ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

  const encodeUserSearchCursor = (entry: UserSearchCursor): string =>
    `${entry.rank}.${entry.demoRank}.${entry.regRank}.${entry.createdAtMs}.${entry.id}`

  const decodeUserSearchCursor = (cursor: unknown): UserSearchCursor | null => {
    if (cursor === undefined || cursor === null) return null
    if (typeof cursor !== 'string' || cursor.length > 160) throw new DataError(COMMENT_PAGE_INVALID, 'invalid_input')
    const match = /^([0-2])\.([01])\.([01])\.(\d{1,15})\.([\s\S]{1,100})$/.exec(cursor)
    if (!match) throw new DataError(COMMENT_PAGE_INVALID, 'invalid_input')
    return {
      rank: Number(match[1]),
      demoRank: Number(match[2]),
      regRank: Number(match[3]),
      createdAtMs: Number(match[4]),
      id: match[5]!,
    }
  }

  /** 帖子搜索（DATA §37.2）：rank 在 latest 下恒 0；排序键 (rank, createdAtMs DESC, id ASC) 是严格全序 */
  interface PostSearchEntry {
    post: Post
    rank: 0 | 1 | 2
    createdAtMs: number
    id: string
  }

  interface PostSearchCursor {
    rank: number
    createdAtMs: number
    id: string
  }

  const POST_SEARCH_CURSOR_INVALID = '搜索条件已变化，请重新搜索'

  const comparePostSearch = (a: PostSearchCursor, b: PostSearchCursor): number =>
    a.rank - b.rank || b.createdAtMs - a.createdAtMs || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

  /**
   * 查询键摘要：小写化的词序列 + slice + sort 的哈希前 16 位。
   * 游标只带摘要不带原词，翻页时搜索词不会出现在游标里（URL、日志都看不到）
   */
  const postSearchKeyOf = (terms: string[], slice: SliceKey | null, sort: PostSearchSort): string =>
    sha256Hex(`gs-post-search-v1\u0000${terms.join('\u0001')}\u0000${slice ?? ''}\u0000${sort}`).slice(0, 16)

  const encodePostSearchCursor = (key: string, entry: PostSearchCursor): string =>
    `p1.${key}.${entry.rank}.${entry.createdAtMs}.${entry.id}`

  const decodePostSearchCursor = (cursor: unknown, key: string): PostSearchCursor | null => {
    if (cursor === undefined || cursor === null) return null
    if (typeof cursor !== 'string' || cursor.length > 160) {
      throw new DataError(POST_SEARCH_CURSOR_INVALID, 'invalid_input')
    }
    const match = /^p1\.([0-9a-f]{16})\.([0-2])\.(\d{1,15})\.([\s\S]{1,100})$/.exec(cursor)
    if (!match || match[1] !== key) throw new DataError(POST_SEARCH_CURSOR_INVALID, 'invalid_input')
    return { rank: Number(match[2]), createdAtMs: Number(match[3]), id: match[4]! }
  }

  /** 账号与凭证索引（DATA §32）：只存单向哈希与脱敏串，绝不存明文手机号/邮箱/验证码 */
  const accounts = new Map<string, AccountState>()
  const sliceIdOwners = new Map<string, string>()
  const identityOwners = new Map<string, { visitorId: string; identityId: string }>()
  const pendingDeletionIds = new Set<string>()
  const authChallenges = new Map<string, AuthChallenge>()
  const authLastUnconsumedSentAt = new Map<string, number>()
  const authLastPurposeSentAt = new Map<string, number>()
  const authHourlySends = new Map<string, number[]>()
  const rebindTickets = new Map<string, RebindTicketRecord>()
  /** 引力号密码登录（DATA §39.2）：票据与失败计数只在内存，不落盘；失败按规整后的引力号计（不存在的号也计） */
  const passwordLoginTickets = new Map<string, PasswordLoginTicketRecord>()
  const passwordLoginFailures = new Map<string, number[]>()
  let dummyPasswordHash: string | null = null

  const identityKeyOf = (provider: AuthProvider, identifierHash: string): string => `${provider}:${identifierHash}`
  const challengeKeyOf = (provider: AuthProvider, identifierHash: string, purpose: AuthCodePurpose): string =>
    `${provider}:${identifierHash}:${purpose}`
  const codeDigestOf = (provider: AuthProvider, identifierHash: string, purpose: AuthCodePurpose, code: string): string =>
    sha256Hex(`gs-code-v1:${provider}:${identifierHash}:${purpose}:${code}`)

  function detachAccountIndexes(visitorId: string): void {
    const acc = accounts.get(visitorId)
    if (acc) {
      if (acc.sliceId && sliceIdOwners.get(acc.sliceId) === visitorId) {
        sliceIdOwners.delete(acc.sliceId)
      }
      for (const item of acc.identities) {
        const k = identityKeyOf(item.provider, item.identifierHash)
        if (identityOwners.get(k)?.visitorId === visitorId) {
          identityOwners.delete(k)
        }
      }
    }
    pendingDeletionIds.delete(visitorId)
    for (const [tKey, ticket] of rebindTickets) {
      if (ticket.visitorId === visitorId) rebindTickets.delete(tKey)
    }
    revokePasswordLoginTickets(visitorId)
    for (const [cKey, challenge] of authChallenges) {
      if (challenge.visitorId === visitorId) authChallenges.delete(cKey)
    }
  }

  function purgeAccountRecordOnly(visitorId: string): void {
    detachAccountIndexes(visitorId)
    const acc = accounts.get(visitorId)
    if (acc) {
      // 彻底注销 / 游客空壳回收时显式清掉密码哈希（DATA §39.2 生命周期）
      acc.passwordHash = null
      acc.passwordUpdatedAt = null
    }
    accounts.delete(visitorId)
  }

  function revokePasswordLoginTickets(visitorId: string): void {
    for (const [tKey, ticket] of passwordLoginTickets) {
      if (ticket.visitorId === visitorId) passwordLoginTickets.delete(tKey)
    }
  }

  /** 该引力号 15 分钟窗口内的失败时间戳（顺带修剪过期项；集合过大时整体清扫） */
  function recentPasswordFailures(sliceId: string, nowMs: number): number[] {
    if (passwordLoginFailures.size > 1000) {
      for (const [key, list] of passwordLoginFailures) {
        if (list.every((ts) => ts <= nowMs - PASSWORD_LOGIN_LOCK_MS)) passwordLoginFailures.delete(key)
      }
    }
    const list = (passwordLoginFailures.get(sliceId) ?? []).filter(
      (ts) => ts > nowMs - PASSWORD_LOGIN_LOCK_MS && ts <= nowMs,
    )
    if (list.length === 0) passwordLoginFailures.delete(sliceId)
    else passwordLoginFailures.set(sliceId, list)
    return list
  }

  /** 无账号 / 未设密码时用来跑一次等价耗时比对的占位哈希（随机盐，首次惰性生成） */
  function placeholderPasswordHash(): string {
    if (dummyPasswordHash === null) dummyPasswordHash = hashPassword(`gs-placeholder-${newId()}`)
    return dummyPasswordHash
  }

  /** 登录验证已过期（DATA §39.2）：票据无效 / 过期 / 不属于该账号统一口径 */
  const PASSWORD_LOGIN_EXPIRED = '登录验证已过期，请重新输入密码'

  /** 取出仍有效的密码登录票据与其账号；无效、过期或账号已不可密码登录时作废并抛 unauthorized */
  function requirePasswordLoginTicket(rawTicket: unknown): { ticket: PasswordLoginTicketRecord; account: AccountState } {
    const ticket = typeof rawTicket === 'string' && rawTicket ? passwordLoginTickets.get(rawTicket) : undefined
    if (!ticket) throw new DataError(PASSWORD_LOGIN_EXPIRED, 'unauthorized')
    const account = accounts.get(ticket.visitorId)
    const visitor = visitors.get(ticket.visitorId)
    if (
      now() >= ticket.expiresAtMs ||
      !account ||
      !account.isRegistered ||
      account.passwordHash === null ||
      !visitor ||
      visitor.isDemo
    ) {
      passwordLoginTickets.delete(ticket.ticket)
      throw new DataError(PASSWORD_LOGIN_EXPIRED, 'unauthorized')
    }
    return { ticket, account }
  }

  /** 彻底清理到期注销账号及其全部关联资产（DATA §32.4） */
  function purgeDeletedAccount(targetId: string): void {
    purgeAccountRecordOnly(targetId)

    // 1. 删除其发布的帖子（连带标记、举报、评论、转换）
    for (const [postId, post] of [...posts]) {
      if (post.authorId === targetId) {
        posts.delete(postId)
        dropPostMarks(postId)
      }
    }

    // 2. 删除其在他人帖子下发出的评论（一级评论连带删回复）
    for (const comment of [...comments.values()]) {
      if (comment.authorId !== targetId) continue
      if (comment.parentId === null) {
        for (const reply of [...comments.values()]) {
          if (reply.parentId === comment.id) dropComment(reply.id)
        }
      }
      dropComment(comment.id)
    }

    // 3. 清理同感、收藏、举报隐藏与转换记录
    for (const marks of [postLikes, postFavorites]) {
      for (const [postId, byVisitor] of marks) {
        byVisitor.delete(targetId)
        if (byVisitor.size === 0) marks.delete(postId)
      }
    }
    for (const [postId, hiders] of postHides) {
      hiders.delete(targetId)
      if (hiders.size === 0) postHides.delete(postId)
    }
    for (const [commentId, hiders] of commentHides) {
      hiders.delete(targetId)
      if (hiders.size === 0) commentHides.delete(commentId)
    }
    for (const [commentId, byReporter] of commentReports) {
      byReporter.delete(targetId)
      if (byReporter.size === 0) commentReports.delete(commentId)
    }
    for (const record of [...conversions.values()]) {
      if (record.visitorId === targetId) dropConversion(record.signalId)
    }

    // 4. 移除信号、回应、接头房间与消息
    const removedSignalIds = new Set<string>()
    for (const [sigId, sig] of signals) {
      if (sig.visitorId === targetId) {
        removedSignalIds.add(sigId)
        signals.delete(sigId)
      }
    }
    for (const [respId, resp] of responses) {
      if (resp.responderId === targetId || removedSignalIds.has(resp.signalId)) {
        responses.delete(respId)
      }
    }
    const removedRoomIds = new Set<string>()
    for (const [roomId, room] of rooms) {
      if (room.initiatorId === targetId || room.responderId === targetId || removedSignalIds.has(room.signalId)) {
        removedRoomIds.add(roomId)
        rooms.delete(roomId)
      }
    }
    for (const [msgId, msg] of messages) {
      if (removedRoomIds.has(msg.roomId) || msg.senderId === targetId) {
        messages.delete(msgId)
      }
    }

    // 5. 移除搭子、意愿、关注、拉黑与举报
    for (const [key, wish] of wishes) {
      if (wish.wisherId === targetId || wish.targetId === targetId) wishes.delete(key)
    }
    for (const [key, pair] of buddies) {
      if (pair.aId === targetId || pair.bId === targetId) buddies.delete(key)
    }
    for (const [key, record] of follows) {
      if (record.followerId === targetId || record.followeeId === targetId) follows.delete(key)
    }
    followRateEvents.delete(targetId)
    privacySettings.delete(targetId)
    userSearchRateEvents.delete(targetId)
    postSearchRateEvents.delete(targetId)
    // 互动通知（DATA §34.3）：删除其作为收件人的全部通知与设置，并从他人通知的 actorIds 中移除
    notifications.delete(targetId)
    notificationSettings.delete(targetId)
    dropNotificationActorEverywhere(targetId)
    // 碰面记录、本人成就与浏览去重记录（DATA §38.2）；其帖子已在第 1 步随帖子删除
    dropMeetupsWhere((record) => record.initiatorId === targetId || record.responderId === targetId)
    achievements.delete(targetId)
    postViewRecords.delete(targetId)
    // conversion 按信号清：其信号已随账号删除（不按 actor 清，DATA §34.3）
    dropNotificationsWhere((record) => record.signalId !== null && removedSignalIds.has(record.signalId))
    for (const [key, blk] of blocks) {
      if (blk.blockerId === targetId || blk.blockedId === targetId) blocks.delete(key)
    }
    const removedDmMessageIds = dropDmsForVisitor(targetId)
    for (const [repId, rep] of reports) {
      if (rep.reporterId === targetId || (rep.targetType === 'visitor' && rep.targetId === targetId)) {
        reports.delete(repId)
        if (rep.targetType === 'post') {
          const set = postReporters.get(rep.targetId)
          set?.delete(targetId)
          if (set?.size === 0) postReporters.delete(rep.targetId)
        }
      } else if (rep.targetType === 'signal' && removedSignalIds.has(rep.targetId)) {
        reports.delete(repId)
      } else if (rep.targetType === 'dm_message' && removedDmMessageIds.has(rep.targetId)) {
        reports.delete(repId)
      }
    }

    visitors.delete(targetId)
  }

  /** 惰性结算已满 7 天冷静期的注销申请；无待注销账号时 O(1) 返回 */
  function settleOverdueDeletions(): void {
    if (pendingDeletionIds.size === 0) return
    const t = now()
    for (const id of [...pendingDeletionIds]) {
      const acc = accounts.get(id)
      if (!acc || acc.status !== 'pending_deletion' || !acc.deletionScheduledAt) {
        pendingDeletionIds.delete(id)
        continue
      }
      const scheduledMs = Date.parse(acc.deletionScheduledAt)
      if (!Number.isNaN(scheduledMs) && scheduledMs <= t) {
        purgeDeletedAccount(id)
      }
    }
  }

  function findAccountByIdentity(provider: AuthProvider, identifierHash: string): AccountState | undefined {
    const owner = identityOwners.get(identityKeyOf(provider, identifierHash))
    if (!owner) return undefined
    const acc = accounts.get(owner.visitorId)
    return acc?.isRegistered ? acc : undefined
  }

  function ensureAccountState(visitor: Visitor): AccountState {
    let acc = accounts.get(visitor.id)
    if (!acc) {
      acc = {
        id: visitor.id,
        isRegistered: false,
        status: 'guest',
        sliceId: null,
        avatarUrl: null,
        bio: '',
        identities: [],
        nicknameChangedAt: [],
        deletionRequestedAt: null,
        deletionScheduledAt: null,
        passwordHash: null,
        passwordUpdatedAt: null,
      }
      accounts.set(visitor.id, acc)
    }
    return acc
  }

  function computeNicknameQuota(account: AccountState | undefined, nowMs: number): NicknameQuotaView {
    if (!account || !account.isRegistered) {
      return {
        limit: NICKNAME_CHANGE_LIMIT,
        remaining: NICKNAME_CHANGE_LIMIT,
        nextAvailableAt: null,
      }
    }
    const activeChanges = account.nicknameChangedAt
      .map((ts) => Date.parse(ts))
      .filter((ms) => !Number.isNaN(ms) && ms + NICKNAME_CHANGE_WINDOW_MS > nowMs)
      .sort((a, b) => a - b)
    const used = activeChanges.length
    const remaining = Math.max(0, NICKNAME_CHANGE_LIMIT - used)
    if (remaining > 0) {
      return { limit: NICKNAME_CHANGE_LIMIT, remaining, nextAvailableAt: null }
    }
    const earliestBlockingMs = activeChanges[used - NICKNAME_CHANGE_LIMIT]!
    return {
      limit: NICKNAME_CHANGE_LIMIT,
      remaining: 0,
      nextAvailableAt: new Date(earliestBlockingMs + NICKNAME_CHANGE_WINDOW_MS).toISOString(),
    }
  }

  function buildAccountView(visitor: Visitor): AccountView {
    const acc = accounts.get(visitor.id)
    const isRegistered = acc?.isRegistered === true
    return {
      id: visitor.id,
      isRegistered,
      status: acc?.status ?? 'guest',
      sliceId: isRegistered ? (acc?.sliceId ?? null) : null,
      name: visitor.name,
      avatarSeed: visitor.avatarSeed,
      avatarUrl: acc?.avatarUrl ?? null,
      bio: acc?.bio ?? '',
      ageConfirmedAt: visitor.ageConfirmedAt,
      createdAt: visitor.createdAt,
      identities: isRegistered
        ? (acc?.identities ?? []).map((item) => ({
            id: item.id,
            provider: item.provider,
            maskedIdentifier: item.maskedIdentifier,
            verifiedAt: item.verifiedAt,
          }))
        : [],
      nicknameQuota: computeNicknameQuota(acc, now()),
      deletionRequestedAt: acc?.status === 'pending_deletion' ? (acc.deletionRequestedAt ?? null) : null,
      deletionScheduledAt: acc?.status === 'pending_deletion' ? (acc.deletionScheduledAt ?? null) : null,
      hasPassword: isRegistered && typeof acc?.passwordHash === 'string',
      passwordUpdatedAt: isRegistered && typeof acc?.passwordHash === 'string' ? (acc.passwordUpdatedAt ?? null) : null,
    }
  }

  function requireRealAccountVisitor(visitorId: string): Visitor {
    const visitor = visitors.get(visitorId)
    if (!visitor || visitor.isDemo) {
      throw new DataError('身份校验失败，请重新进入', 'unauthorized')
    }
    return visitor
  }

  function allocateSliceId(adminReservedSliceId?: string): string {
    if (adminReservedSliceId !== undefined) {
      const info = inspectSliceId(adminReservedSliceId)
      if (!info.valid) {
        throw new DataError('引力号格式无效，需为 XL 或 GS 加 8 位数字', 'invalid_input', 'sliceId')
      }
      if (sliceIdOwners.has(info.normalized)) {
        throw new DataError('该引力号已被占用', 'conflict', 'sliceId')
      }
      return info.normalized
    }
    return generateRandomSliceId((id) => sliceIdOwners.has(id))
  }

  function checkAuthChallenge(
    provider: ActiveAuthProvider,
    identifierHash: string,
    purpose: AuthCodePurpose,
    rawCode: unknown,
    expectedVisitorId?: string,
  ): string {
    const trimmed = typeof rawCode === 'string' ? rawCode.trim() : ''
    if (!/^\d{6}$/.test(trimmed)) {
      throw new DataError('请输入 6 位数字验证码', 'invalid_input', 'code')
    }
    const key = challengeKeyOf(provider, identifierHash, purpose)
    const challenge = authChallenges.get(key)
    if (!challenge) {
      throw new DataError('验证码错误，请核对后重试', 'invalid_input', 'code')
    }
    if (now() >= challenge.expiresAtMs) {
      authChallenges.delete(key)
      throw new DataError('验证码已过期，请重新获取', 'invalid_input', 'code')
    }
    if (challenge.attempts >= AUTH_CODE_MAX_ATTEMPTS) {
      throw new DataError('验证码错误次数过多，请重新获取', 'invalid_input', 'code')
    }
    if (expectedVisitorId !== undefined && challenge.visitorId !== null && challenge.visitorId !== expectedVisitorId) {
      challenge.attempts += 1
      throw new DataError('验证码错误，请核对后重试', 'invalid_input', 'code')
    }
    const expectedHash = codeDigestOf(provider, identifierHash, purpose, trimmed)
    if (expectedHash !== challenge.codeHash) {
      challenge.attempts += 1
      throw new DataError('验证码错误，请核对后重试', 'invalid_input', 'code')
    }
    return key
  }

  function consumeAuthChallenge(challengeKey: string, provider: ActiveAuthProvider, identifierHash: string): void {
    authChallenges.delete(challengeKey)
    authLastUnconsumedSentAt.delete(identityKeyOf(provider, identifierHash))
  }

  /**
   * 登录已有正式账号的公共收尾（DATA §32.4 authenticateWithCode 分支 ①，§39.2 completePasswordLogin 复用）：
   * 冷静期自动恢复、可选补记 18 岁确认、未注册游客无损归并；commit 在归并之后、生成视图之前执行（消费验证码 / 作废票据）。
   */
  function loginExistingAccount(
    owner: AccountState,
    options: { ageConfirmed?: boolean; guestVisitorId?: string | null; mergeGuestData?: boolean },
    commit: () => void,
  ): AuthenticateResult {
    const targetVisitor = visitors.get(owner.id)
    if (!targetVisitor) {
      throw new DataError('身份校验失败，请重新进入', 'unauthorized')
    }
    const nowIso = iso()
    let restoredFromDeletion = false
    if (owner.status === 'pending_deletion') {
      owner.status = 'active'
      owner.deletionRequestedAt = null
      owner.deletionScheduledAt = null
      pendingDeletionIds.delete(owner.id)
      restoredFromDeletion = true
    }
    if (options.ageConfirmed === true && !targetVisitor.ageConfirmedAt) {
      targetVisitor.ageConfirmedAt = nowIso
    }

    let migratedFromVisitorId: string | null = null
    const guestId =
      typeof options.guestVisitorId === 'string' && options.guestVisitorId ? options.guestVisitorId : null
    if (guestId && guestId !== owner.id && options.mergeGuestData !== false) {
      const guestVisitor = visitors.get(guestId)
      if (guestVisitor && !guestVisitor.isDemo && !accounts.get(guestId)?.isRegistered) {
        mergeGuestIntoAccount(guestId, owner.id, nowIso)
        migratedFromVisitorId = guestId
      }
    }

    commit()
    return {
      account: buildAccountView(targetVisitor),
      isNewAccount: false,
      restoredFromDeletion,
      migratedFromVisitorId,
    }
  }

  /** 将未升级游客的全部资产无损归并到目标正式账号，并删除游客空壳（DATA §32.4） */
  function mergeGuestIntoAccount(guestId: string, targetId: string, nowIso: string): void {
    const guestVisitor = visitors.get(guestId)
    const targetVisitor = visitors.get(targetId)
    if (!guestVisitor || !targetVisitor || guestId === targetId) return

    // 1. 拉黑合并（优先执行，供后续可见性、搭子与关注冲突判断）
    for (const [key, blk] of [...blocks]) {
      if (blk.blockerId === guestId) {
        blocks.delete(key)
        if (blk.blockedId !== targetId) {
          const nextKey = `${targetId}:${blk.blockedId}`
          if (!blocks.has(nextKey)) {
            blocks.set(nextKey, { blockerId: targetId, blockedId: blk.blockedId, createdAt: blk.createdAt })
          }
          dropBuddyPair(targetId, blk.blockedId)
          dropFollowPair(targetId, blk.blockedId)
          dropDmBetween(targetId, blk.blockedId)
        }
      } else if (blk.blockedId === guestId) {
        blocks.delete(key)
        if (blk.blockerId !== targetId) {
          const nextKey = `${blk.blockerId}:${targetId}`
          if (!blocks.has(nextKey)) {
            blocks.set(nextKey, { blockerId: blk.blockerId, blockedId: targetId, createdAt: blk.createdAt })
          }
          dropBuddyPair(blk.blockerId, targetId)
          dropFollowPair(blk.blockerId, targetId)
          dropDmBetween(blk.blockerId, targetId)
        }
      }
    }

    // 2. 信号归并（遵守同切片 <= 1、进行中总数 <= MAX_ACTIVE_SIGNALS；超出自动 collapse 保留历史）
    let activeCount = 0
    const activeSlices = new Set<SliceKey>()
    for (const sig of signals.values()) {
      if (sig.visitorId === targetId && sig.status === 'active') {
        activeCount += 1
        activeSlices.add(sig.slice)
      }
    }
    const guestSignals = [...signals.values()]
      .filter((sig) => sig.visitorId === guestId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id))

    for (const sig of guestSignals) {
      if (sig.isDemo) {
        signals.delete(sig.id)
        continue
      }
      if (sig.status === 'active') {
        if (activeSlices.has(sig.slice) || activeCount >= MAX_ACTIVE_SIGNALS) {
          sig.status = 'collapsed'
          sig.endedAt = nowIso
        } else {
          activeSlices.add(sig.slice)
          activeCount += 1
        }
      }
      sig.visitorId = targetId
    }

    // 3. 帖子改挂 targetId（清理 targetId 此前对该帖的隐藏/自举报）
    for (const post of posts.values()) {
      if (post.authorId === guestId) {
        post.authorId = targetId
        const hiders = postHides.get(post.id)
        if (hiders) {
          hiders.delete(targetId)
          if (hiders.size === 0) postHides.delete(post.id)
        }
        const reporters = postReporters.get(post.id)
        if (reporters) {
          reporters.delete(targetId)
          if (reporters.size === 0) postReporters.delete(post.id)
        }
      }
    }

    // 4. 同感、收藏与举报隐藏合并去重
    for (const marks of [postLikes, postFavorites]) {
      for (const [, byVisitor] of marks) {
        const guestAt = byVisitor.get(guestId)
        if (guestAt === undefined) continue
        byVisitor.delete(guestId)
        const targetAt = byVisitor.get(targetId)
        if (targetAt === undefined || guestAt > targetAt) {
          byVisitor.set(targetId, guestAt)
        }
      }
    }
    for (const [postId, hiders] of postHides) {
      if (!hiders.has(guestId)) continue
      hiders.delete(guestId)
      const post = posts.get(postId)
      if (!post || post.authorId !== targetId) hiders.add(targetId)
      if (hiders.size === 0) postHides.delete(postId)
    }

    // 5. 评论、评论隐藏与转换记录归并
    for (const comment of comments.values()) {
      if (comment.authorId === guestId) {
        comment.authorId = targetId
        const hiders = commentHides.get(comment.id)
        if (hiders) {
          hiders.delete(targetId)
          if (hiders.size === 0) commentHides.delete(comment.id)
        }
        const byReporter = commentReports.get(comment.id)
        if (byReporter) {
          byReporter.delete(targetId)
          if (byReporter.size === 0) commentReports.delete(comment.id)
        }
      }
    }
    for (const [commentId, hiders] of commentHides) {
      if (!hiders.has(guestId)) continue
      hiders.delete(guestId)
      const c = comments.get(commentId)
      if (!c || c.authorId !== targetId) hiders.add(targetId)
      if (hiders.size === 0) commentHides.delete(commentId)
    }
    for (const conv of conversions.values()) {
      if (conv.visitorId === guestId) conv.visitorId = targetId
    }

    // 6. 回应归并（跳过指向本人信号或拉黑冲突项；同信号去重）
    for (const [respId, resp] of [...responses]) {
      const sig = signals.get(resp.signalId)
      if (sig?.visitorId === targetId && resp.responderId === targetId) {
        responses.delete(respId)
        continue
      }
      if (resp.responderId !== guestId) continue
      if (sig && (sig.visitorId === targetId || isBlocked(targetId, sig.visitorId))) {
        responses.delete(respId)
        continue
      }
      const existing = findResponse(resp.signalId, targetId)
      if (existing) {
        if (resp.status === 'accepted' && existing.status !== 'accepted') {
          existing.status = 'accepted'
        } else if (resp.status === 'pending' && existing.status === 'declined') {
          existing.status = 'pending'
        }
        responses.delete(respId)
      } else {
        resp.responderId = targetId
      }
    }

    // 7. 消息发送者重绑与接头房间归并（跳过自房间或拉黑冲突项，同信号同回应者合并消息）
    for (const msg of messages.values()) {
      if (msg.senderId === guestId) msg.senderId = targetId
    }
    for (const [roomId, room] of [...rooms]) {
      const nextInitiator = room.initiatorId === guestId ? targetId : room.initiatorId
      const nextResponder = room.responderId === guestId ? targetId : room.responderId
      if (nextInitiator === room.initiatorId && nextResponder === room.responderId) continue
      if (nextInitiator === nextResponder || isBlocked(nextInitiator, nextResponder)) {
        rooms.delete(roomId)
        for (const [msgId, msg] of messages) {
          if (msg.roomId === roomId) messages.delete(msgId)
        }
        continue
      }
      let duplicateRoom: MeetRoom | undefined
      for (const other of rooms.values()) {
        if (other.id !== roomId && other.signalId === room.signalId && other.responderId === nextResponder) {
          duplicateRoom = other
          break
        }
      }
      if (duplicateRoom) {
        for (const msg of messages.values()) {
          if (msg.roomId === roomId) msg.roomId = duplicateRoom.id
        }
        rooms.delete(roomId)
      } else {
        room.initiatorId = nextInitiator
        room.responderId = nextResponder
      }
    }

    // 8. 搭子意愿与搭子关系合并去重
    for (const [key, wish] of [...wishes]) {
      if (wish.wisherId !== guestId && wish.targetId !== guestId) continue
      wishes.delete(key)
      const wisherId = wish.wisherId === guestId ? targetId : wish.wisherId
      const otherId = wish.targetId === guestId ? targetId : wish.targetId
      if (wisherId === otherId || isBlocked(wisherId, otherId)) continue
      const nextKey = `${wisherId}:${otherId}`
      if (!wishes.has(nextKey)) {
        wishes.set(nextKey, { wisherId, targetId: otherId, roomId: wish.roomId, createdAt: wish.createdAt })
      }
    }
    for (const [key, pair] of [...buddies]) {
      if (pair.aId !== guestId && pair.bId !== guestId) continue
      buddies.delete(key)
      const peerId = pair.aId === guestId ? pair.bId : pair.aId
      if (peerId === targetId || isBlocked(targetId, peerId)) continue
      const [aId, bId] = orderedPair(targetId, peerId)
      const pKey = pairKey(aId, bId)
      if (!buddies.has(pKey)) {
        buddies.set(pKey, { aId, bId, roomId: pair.roomId, createdAt: pair.createdAt })
      }
      const mine = `${targetId}:${peerId}`
      if (!wishes.has(mine)) wishes.set(mine, { wisherId: targetId, targetId: peerId, roomId: pair.roomId, createdAt: pair.createdAt })
      const theirs = `${peerId}:${targetId}`
      if (!wishes.has(theirs)) wishes.set(theirs, { wisherId: peerId, targetId, roomId: pair.roomId, createdAt: pair.createdAt })
    }
    // 合并后若形成双向意愿则补齐搭子对
    for (const wish of wishes.values()) {
      if (wish.wisherId !== targetId) continue
      const peerId = wish.targetId
      if (wishes.has(`${peerId}:${targetId}`) && !isBlocked(targetId, peerId)) {
        const [aId, bId] = orderedPair(targetId, peerId)
        const pKey = pairKey(aId, bId)
        if (!buddies.has(pKey)) {
          buddies.set(pKey, { aId, bId, roomId: wish.roomId, createdAt: nowIso })
        }
      }
    }

    // 8.5 关注与粉丝关系归并去重（跳过自关注与拉黑，保留较早关注时间，清游客侧边与频控）
    for (const [key, rec] of [...follows]) {
      if (rec.followerId !== guestId && rec.followeeId !== guestId) continue
      follows.delete(key)
      const nextFollower = rec.followerId === guestId ? targetId : rec.followerId
      const nextFollowee = rec.followeeId === guestId ? targetId : rec.followeeId
      if (nextFollower === nextFollowee || isBlocked(nextFollower, nextFollowee)) continue
      const nextKey = `${nextFollower}:${nextFollowee}`
      const existing = follows.get(nextKey)
      if (!existing) {
        follows.set(nextKey, { followerId: nextFollower, followeeId: nextFollowee, createdAt: rec.createdAt })
      } else {
        const recMs = Date.parse(rec.createdAt)
        const existingMs = Date.parse(existing.createdAt)
        const recEarlier =
          !Number.isNaN(recMs) && !Number.isNaN(existingMs) ? recMs < existingMs : rec.createdAt < existing.createdAt
        if (recEarlier) {
          follows.set(nextKey, { ...existing, createdAt: rec.createdAt })
        }
      }
    }
    followRateEvents.delete(guestId)

    // 8.6 合并后若形成新的互关或搭子，升级已有私信消息请求（code-v1.1-3 L-4）
    const mergedPeers = new Set<string>()
    for (const pair of buddies.values()) {
      if (pair.aId === targetId) mergedPeers.add(pair.bId)
      else if (pair.bId === targetId) mergedPeers.add(pair.aId)
    }
    for (const rec of follows.values()) {
      if (rec.followerId === targetId) mergedPeers.add(rec.followeeId)
      else if (rec.followeeId === targetId) mergedPeers.add(rec.followerId)
    }
    for (const peerId of mergedPeers) {
      promoteTrustedDmBetween(targetId, peerId)
    }

    // 9. 举报记录归并去重（彻底消除正向与反向自举报，并清理空集合键）
    const isSelfReportTarget = (rep: Report): boolean =>
      (rep.targetType === 'visitor' && rep.targetId === targetId) ||
      (rep.targetType === 'signal' && signals.get(rep.targetId)?.visitorId === targetId) ||
      (rep.targetType === 'post' && posts.get(rep.targetId)?.authorId === targetId) ||
      (rep.targetType === 'comment' && comments.get(rep.targetId)?.authorId === targetId)

    for (const [repId, rep] of [...reports]) {
      if (rep.targetType === 'visitor' && rep.targetId === guestId) {
        if (rep.reporterId === targetId || rep.reporterId === guestId) {
          reports.delete(repId)
        } else {
          let duplicate = false
          for (const other of reports.values()) {
            if (other.id !== repId && other.reporterId === rep.reporterId && other.targetType === 'visitor' && other.targetId === targetId) {
              duplicate = true
              break
            }
          }
          if (duplicate) {
            reports.delete(repId)
          } else {
            rep.targetId = targetId
          }
        }
        continue
      }
      if (rep.reporterId === targetId) {
        if (isSelfReportTarget(rep)) {
          reports.delete(repId)
        }
        continue
      }
      if (rep.reporterId !== guestId) continue
      if (isSelfReportTarget(rep)) {
        reports.delete(repId)
        continue
      }
      let duplicate = false
      for (const other of reports.values()) {
        if (other.id !== repId && other.reporterId === targetId && other.targetType === rep.targetType && other.targetId === rep.targetId) {
          duplicate = true
          break
        }
      }
      if (duplicate) {
        reports.delete(repId)
      } else {
        rep.reporterId = targetId
      }
    }
    for (const [postId, set] of [...postReporters]) {
      if (posts.get(postId)?.authorId === targetId) {
        set.delete(guestId)
        set.delete(targetId)
      } else if (set.has(guestId)) {
        set.delete(guestId)
        set.add(targetId)
      }
      if (set.size === 0) postReporters.delete(postId)
    }
    for (const [commentId, byReporter] of [...commentReports]) {
      if (comments.get(commentId)?.authorId === targetId) {
        byReporter.delete(guestId)
        byReporter.delete(targetId)
      } else {
        const guestRep = byReporter.get(guestId)
        if (guestRep) {
          byReporter.delete(guestId)
          if (!byReporter.has(targetId)) {
            byReporter.set(targetId, { ...guestRep, reporterId: targetId })
          }
        }
      }
      if (byReporter.size === 0) commentReports.delete(commentId)
    }

    // 9.4 碰面记录、成就与浏览去重迁移（DATA §38.2）：自己与自己、拉黑冲突的碰面丢弃；成就同 key 取较早（真实优先于演示）
    for (const record of [...meetups.values()]) {
      if (record.initiatorId !== guestId && record.responderId !== guestId) continue
      const initiatorId = record.initiatorId === guestId ? targetId : record.initiatorId
      const responderId = record.responderId === guestId ? targetId : record.responderId
      if (initiatorId === responderId || isBlocked(initiatorId, responderId)) {
        dropMeetup(record.id)
        continue
      }
      record.initiatorId = initiatorId
      record.responderId = responderId
    }
    // 同信号同一对人的重复碰面（两间房被合并成一间时）只留较早的一条
    const meetupByPair = new Map<string, MeetupRecord>()
    for (const record of [...meetups.values()].sort((a, b) => a.metAtMs - b.metAtMs || (a.id < b.id ? -1 : 1))) {
      const pairId = `${record.signalId}|${record.initiatorId}|${record.responderId}`
      if (meetupByPair.has(pairId)) dropMeetup(record.id)
      else meetupByPair.set(pairId, record)
    }
    const guestAchievements = achievements.get(guestId)
    achievements.delete(guestId)
    if (guestAchievements && isRealVisitor(targetId)) {
      let targetAchievements = achievements.get(targetId)
      if (!targetAchievements) {
        targetAchievements = new Map()
        achievements.set(targetId, targetAchievements)
      }
      for (const [key, record] of guestAchievements) {
        const existing = targetAchievements.get(key)
        const better =
          !existing ||
          (existing.isDemo && !record.isDemo) ||
          (existing.isDemo === record.isDemo && Date.parse(record.unlockedAt) < Date.parse(existing.unlockedAt))
        if (better) targetAchievements.set(key, record)
      }
    }
    const guestViews = postViewRecords.get(guestId)
    postViewRecords.delete(guestId)
    if (guestViews) {
      let targetViews = postViewRecords.get(targetId)
      if (!targetViews) {
        targetViews = new Map()
        postViewRecords.set(targetId, targetViews)
      }
      for (const [postId, atMs] of guestViews) {
        if (posts.get(postId)?.authorId === targetId) continue
        if ((targetViews.get(postId) ?? 0) < atMs) targetViews.set(postId, atMs)
      }
    }

    // 9.5 互动通知迁移（DATA §34.3）：拉黑已在第 1 步合并，读时可见性会再挡一次
    mergeGuestNotifications(guestId, targetId)

    // 9.6 私信防残留清理（DATA §35.3）：游客本不可能有合法私信，安全起见不迁移，若意外残留一并清零
    const cleanedGuestDmIds = dropDmsForVisitor(guestId)
    if (cleanedGuestDmIds.size > 0) {
      for (const [repId, rep] of reports) {
        if (rep.targetType === 'dm_message' && cleanedGuestDmIds.has(rep.targetId)) reports.delete(repId)
      }
    }

    // 9.7 隐私开关按逻辑或继承，随后清理游客隐私设置与搜索频控（DATA §36.3）
    const guestPrivacy = privacySettings.get(guestId)
    const targetPrivacy = privacySettings.get(targetId)
    if (guestPrivacy || targetPrivacy) {
      privacySettings.set(targetId, {
        hideFollowLists: (targetPrivacy?.hideFollowLists ?? false) || (guestPrivacy?.hideFollowLists ?? false),
        hideFromNicknameSearch:
          (targetPrivacy?.hideFromNicknameSearch ?? false) || (guestPrivacy?.hideFromNicknameSearch ?? false),
      })
    }
    privacySettings.delete(guestId)
    userSearchRateEvents.delete(guestId)
    postSearchRateEvents.delete(guestId)

    // 10. 年龄确认与资料兜底继承，删除游客空壳
    if (!targetVisitor.ageConfirmedAt && guestVisitor.ageConfirmedAt) {
      targetVisitor.ageConfirmedAt = guestVisitor.ageConfirmedAt
    }
    const guestAcc = accounts.get(guestId)
    const targetAcc = ensureAccountState(targetVisitor)
    if (guestAcc) {
      if (!targetAcc.avatarUrl && guestAcc.avatarUrl) targetAcc.avatarUrl = guestAcc.avatarUrl
      if (!targetAcc.bio && guestAcc.bio) targetAcc.bio = guestAcc.bio
    }
    purgeAccountRecordOnly(guestId)
    visitors.delete(guestId)
  }

  function requireVisitor(visitorId: string): Visitor {
    settleOverdueDeletions()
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

  /** 双向清除这对人的关注关系（block、importSession、mergeGuestIntoAccount 共用） */
  function dropFollowPair(a: string, b: string): void {
    follows.delete(`${a}:${b}`)
    follows.delete(`${b}:${a}`)
  }

  function laterIso(a: string, b: string): string {
    const aMs = Date.parse(a)
    const bMs = Date.parse(b)
    if (!Number.isNaN(aMs) && !Number.isNaN(bMs)) return aMs >= bMs ? a : b
    return a >= b ? a : b
  }

  /** 关注边对端可见性：双方当前在内存，且与 viewerId 和 targetVisitorId 均无拉黑 */
  function isVisibleFollowPeer(viewerId: string, targetVisitorId: string, otherId: string): boolean {
    if (otherId === targetVisitorId || !visitors.has(otherId)) return false
    return !isBlocked(targetVisitorId, otherId) && !isBlocked(viewerId, otherId)
  }

  function collectFollowPeers(
    viewerId: string,
    targetVisitorId: string,
    tab: FollowTab,
  ): { peer: Visitor; followedAt: string; createdAtMs: number; id: string }[] {
    if (!visitors.has(targetVisitorId) || isBlocked(viewerId, targetVisitorId)) return []
    const entries: { peer: Visitor; followedAt: string; createdAtMs: number; id: string }[] = []
    for (const record of follows.values()) {
      let otherId: string
      let followedAt: string
      if (tab === 'following') {
        if (record.followerId !== targetVisitorId) continue
        otherId = record.followeeId
        followedAt = record.createdAt
      } else if (tab === 'followers') {
        if (record.followeeId !== targetVisitorId) continue
        otherId = record.followerId
        followedAt = record.createdAt
      } else {
        if (record.followerId !== targetVisitorId) continue
        otherId = record.followeeId
        const reverse = follows.get(`${otherId}:${targetVisitorId}`)
        if (!reverse) continue
        followedAt = laterIso(record.createdAt, reverse.createdAt)
      }
      if (!isVisibleFollowPeer(viewerId, targetVisitorId, otherId)) continue
      const peer = visitors.get(otherId)!
      entries.push({
        peer,
        followedAt,
        createdAtMs: Date.parse(followedAt),
        id: peer.id,
      })
    }
    return entries
  }

  function computeSocialCounts(viewerId: string, targetVisitorId: string): SocialCounts {
    if (!visitors.has(targetVisitorId) || isBlocked(viewerId, targetVisitorId)) {
      return { followingCount: 0, followerCount: 0, mutualCount: 0 }
    }
    let followingCount = 0
    let followerCount = 0
    let mutualCount = 0
    for (const record of follows.values()) {
      if (record.followerId === targetVisitorId) {
        const otherId = record.followeeId
        if (!isVisibleFollowPeer(viewerId, targetVisitorId, otherId)) continue
        followingCount += 1
        if (follows.has(`${otherId}:${targetVisitorId}`)) mutualCount += 1
      } else if (record.followeeId === targetVisitorId) {
        const otherId = record.followerId
        if (!isVisibleFollowPeer(viewerId, targetVisitorId, otherId)) continue
        followerCount += 1
      }
    }
    return { followingCount, followerCount, mutualCount }
  }

  function computeSocialRelation(viewerId: string, targetVisitorId: string): SocialRelation {
    if (!targetVisitorId || targetVisitorId === viewerId || !visitors.has(targetVisitorId) || isBlocked(viewerId, targetVisitorId)) {
      return { isFollowing: false, isFollower: false, isMutual: false, isBuddy: false }
    }
    const isFollowing = follows.has(`${viewerId}:${targetVisitorId}`)
    const isFollower = follows.has(`${targetVisitorId}:${viewerId}`)
    return {
      isFollowing,
      isFollower,
      isMutual: isFollowing && isFollower,
      isBuddy: areBuddies(viewerId, targetVisitorId),
    }
  }

  function resolveProfileTarget(handle: string): Visitor | undefined {
    if (typeof handle !== 'string') return undefined
    const trimmed = handle.trim()
    if (!trimmed) return undefined
    if (/^(XL|GS)\d{8}$/i.test(trimmed)) {
      const normalized = normalizeSliceId(trimmed)
      const ownerId = sliceIdOwners.get(normalized)
      if (!ownerId) return undefined
      const acc = accounts.get(ownerId)
      if (!acc || acc.sliceId !== normalized) return undefined
      return visitors.get(ownerId)
    }
    return visitors.get(trimmed)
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

  /** 读取时惰性过期：把到期仍 active 的信号落为 expired，并惰性结算到期注销账号 */
  function expireOverdue(): void {
    settleOverdueDeletions()
    const t = now()
    for (const signal of signals.values()) {
      if (signal.status === 'active' && Date.parse(signal.expiresAt) <= t) {
        signal.status = 'expired'
        signal.endedAt = signal.expiresAt
      }
    }
  }

  function publicOf(visitor: Visitor): VisitorPublic {
    const pub: VisitorPublic = {
      id: visitor.id,
      name: visitor.name,
      avatarSeed: visitor.avatarSeed,
      isDemo: visitor.isDemo,
    }
    const acc = accounts.get(visitor.id)
    if (acc) {
      if (typeof acc.sliceId === 'string' && acc.sliceId !== '') {
        pub.sliceId = acc.sliceId
      }
      if (typeof acc.avatarUrl === 'string' && acc.avatarUrl !== '') {
        pub.avatarUrl = acc.avatarUrl
      }
    }
    return pub
  }

  function requirePostVisitor(visitorId: string): void {
    settleOverdueDeletions()
    if (!visitors.has(visitorId)) throw new DataError('身份校验失败，请重新进入', 'unauthorized')
  }

  /** 举报过这条帖子的不同访客数（DATA §25.1，3a L-4 O(1)）；恢复出来的隐藏记录不算举报 */
  function postReporterCount(postId: string): number {
    return postReporters.get(postId)?.size ?? 0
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

  /** 登记一条转换记录；同 signalId 已有的保持原样（幂等） */
  function addConversion(record: PostConversion): void {
    if (conversions.has(record.signalId)) return
    conversions.set(record.signalId, record)
    const bySignal = conversionsByPost.get(record.postId)
    if (bySignal) bySignal.add(record.signalId)
    else conversionsByPost.set(record.postId, new Set([record.signalId]))
  }

  function dropConversion(signalId: string): void {
    const record = conversions.get(signalId)
    if (!record) return
    conversions.delete(signalId)
    const bySignal = conversionsByPost.get(record.postId)
    bySignal?.delete(signalId)
    if (bySignal?.size === 0) conversionsByPost.delete(record.postId)
  }

  /** 「已促成 N 个信号」（DATA §27.1）：预置值 + 真实访客的转换记录数（按 signalId 已去重）；演示访客与本机查不到的访客不计 */
  function signalCountOf(post: Post): number {
    let count = post.signalCount
    for (const signalId of conversionsByPost.get(post.id) ?? []) {
      const record = conversions.get(signalId)
      if (record && visitors.get(record.visitorId)?.isDemo === false) count += 1
    }
    return count
  }

  /** 信号视图里的引用（DATA §27.1）：原帖此刻存在且对查看者可见才给出，否则 null */
  function sourcePostIdFor(signal: Signal, viewerId: string): string | null {
    if (signal.sourcePostId === null) return null
    const post = posts.get(signal.sourcePostId)
    return post && canSeePost(post, viewerId) ? post.id : null
  }

  // ---- 碰面记录、成就与浏览去重（DATA §38.2）

  const isRealVisitor = (visitorId: string): boolean => visitors.get(visitorId)?.isDemo === false

  /** 自然月序号，按固定 UTC+8（FOOTPRINT_MONTH_OFFSET_MINUTES）；数据层平台无关，不用本机时区 */
  function monthIndexOf(ms: number): number {
    const shifted = new Date(ms + FOOTPRINT_MONTH_OFFSET_MINUTES * 60_000)
    return shifted.getUTCFullYear() * 12 + shifted.getUTCMonth()
  }

  /** 登记一条碰面记录；同房间 id 已有的保持原样（幂等）。真实记录同时进入按帖子的索引 */
  function addMeetup(record: MeetupRecord): boolean {
    if (meetups.has(record.id)) return false
    meetups.set(record.id, record)
    if (!record.isDemo && record.sourcePostId !== null) {
      const byPost = meetupsByPost.get(record.sourcePostId)
      if (byPost) byPost.add(record.id)
      else meetupsByPost.set(record.sourcePostId, new Set([record.id]))
    }
    return true
  }

  function dropMeetup(roomId: string): void {
    const record = meetups.get(roomId)
    if (!record) return
    meetups.delete(roomId)
    if (record.sourcePostId !== null) {
      const byPost = meetupsByPost.get(record.sourcePostId)
      byPost?.delete(roomId)
      if (byPost?.size === 0) meetupsByPost.delete(record.sourcePostId)
    }
  }

  function dropMeetupsWhere(match: (record: MeetupRecord) => boolean): number {
    let dropped = 0
    for (const record of [...meetups.values()]) {
      if (!match(record)) continue
      dropMeetup(record.id)
      dropped += 1
    }
    return dropped
  }

  /** 「促成 N 次线下局」（DATA §38.1）：预置值 + 经该帖转出的真实信号所开房间中的真实碰面记录数（按房间去重，信号结束后仍计） */
  function meetCountOf(post: Post): number {
    return post.meetCount + (meetupsByPost.get(post.id)?.size ?? 0)
  }

  function meetupsOf(visitorId: string, includeDemo: boolean): MeetupRecord[] {
    const result: MeetupRecord[] = []
    for (const record of meetups.values()) {
      if (record.initiatorId !== visitorId && record.responderId !== visitorId) continue
      if (record.isDemo && !includeDemo) continue
      result.push(record)
    }
    return result
  }

  function dropAchievementNotifications(recipientId: string, key: AchievementKey, demoOnly: boolean): void {
    const box = notifications.get(recipientId)
    if (!box) return
    for (const [id, record] of box) {
      if (record.kind !== 'achievement' || record.achievement !== key) continue
      if (demoOnly && !record.demoAchievement) continue
      box.delete(id)
    }
    if (box.size === 0) notifications.delete(recipientId)
  }

  /** 成就解锁时给本人写一条 achievement 通知（DATA §38.3）：同 key 真实通知终生一条，演示通知内存中一条；演示访客不收 */
  function addAchievementNotification(recipientId: string, key: AchievementKey, demo: boolean): void {
    const recipient = visitors.get(recipientId)
    if (!recipient || recipient.isDemo) return
    let box = notifications.get(recipientId)
    for (const existing of box?.values() ?? []) {
      if (existing.kind === 'achievement' && existing.achievement === key) return
    }
    const nowMs = now()
    const at = new Date(nowMs).toISOString()
    const record: NotificationRecord = {
      id: newId(),
      kind: 'achievement',
      actorIds: [],
      postId: null,
      commentId: null,
      replyTargetId: null,
      signalId: null,
      achievement: key,
      demoAchievement: demo,
      read: false,
      createdAt: at,
      updatedAt: at,
      updatedAtMs: nowMs,
    }
    if (!box) {
      box = new Map()
      notifications.set(recipientId, box)
    }
    box.set(record.id, record)
    trimNotifications(recipientId)
  }

  /** 解锁成就：真实成就永不撤销；同 key 已有真实解锁则不再重复；演示解锁被随后的真实解锁取代（并换掉通知） */
  function unlockAchievement(visitorId: string, key: AchievementKey, demo: boolean): void {
    if (!isRealVisitor(visitorId)) return
    const existing = achievements.get(visitorId)?.get(key)
    if (existing && (!existing.isDemo || demo)) return
    if (existing) dropAchievementNotifications(visitorId, key, true)
    let byKey = achievements.get(visitorId)
    if (!byKey) {
      byKey = new Map()
      achievements.set(visitorId, byKey)
    }
    byKey.set(key, { unlockedAt: iso(), isDemo: demo })
    addAchievementNotification(visitorId, key, demo)
  }

  /**
   * 新碰面写入后评估（DATA §38.2）：真实碰面只用真实记录给双方解锁真实成就；演示碰面用全部记录给真实一方解锁演示成就。
   * 月份按 UTC+8 取该碰面 metAt 所在自然月
   */
  function evaluateMeetupAchievements(record: MeetupRecord): void {
    const month = monthIndexOf(record.metAtMs)
    for (const visitorId of [record.initiatorId, record.responderId]) {
      if (!isRealVisitor(visitorId)) continue
      const mine = meetupsOf(visitorId, record.isDemo)
      if (mine.length >= 1) unlockAchievement(visitorId, 'first-meet', record.isDemo)
      if (new Set(mine.map((item) => item.slice)).size >= 2) unlockAchievement(visitorId, 'new-slice', record.isDemo)
      const inMonth = mine.filter((item) => monthIndexOf(item.metAtMs) === month).length
      if (inMonth >= 3) unlockAchievement(visitorId, 'month-3', record.isDemo)
      if (inMonth >= 5) unlockAchievement(visitorId, 'month-5', record.isDemo)
    }
    if (!record.isDemo && record.sourcePostId !== null) {
      const post = posts.get(record.sourcePostId)
      if (post && isRealVisitor(post.authorId)) unlockAchievement(post.authorId, 'post-meet', false)
    }
  }

  /** 接头房间 met 首次成立时写入一条碰面记录（不存地点、坐标、消息）；任一方或信号为演示 → 演示记录，只在内存 */
  function recordMeetup(room: MeetRoom): void {
    if (meetups.has(room.id)) return
    const signal = signals.get(room.signalId)
    const initiator = visitors.get(room.initiatorId)
    const responder = visitors.get(room.responderId)
    if (!signal || !initiator || !responder) return
    const demo = signal.isDemo || initiator.isDemo || responder.isDemo
    const metAtMs = now()
    const record: MeetupRecord = {
      id: room.id,
      signalId: signal.id,
      slice: signal.slice,
      initiatorId: room.initiatorId,
      responderId: room.responderId,
      sourcePostId: demo ? null : signal.sourcePostId,
      metAt: new Date(metAtMs).toISOString(),
      metAtMs,
      isDemo: demo,
    }
    addMeetup(record)
    evaluateMeetupAchievements(record)
  }

  /** 搭子成立后对双方真实访客评估 first-buddy；对方是演示访客时只解锁演示成就 */
  function evaluateBuddyAchievement(aId: string, bId: string): void {
    unlockAchievement(aId, 'first-buddy', !isRealVisitor(bId))
    unlockAchievement(bId, 'first-buddy', !isRealVisitor(aId))
  }

  /** 清掉这对人之间的全部碰面记录（真实与演示，block 用） */
  function dropMeetupsBetween(a: string, b: string): void {
    dropMeetupsWhere(
      (record) =>
        (record.initiatorId === a && record.responderId === b) || (record.initiatorId === b && record.responderId === a),
    )
  }

  /** 编辑窗口内且仍可编辑时给出截止时刻与剩余次数；否则 null（DATA §38.1，只对作者本人） */
  function editWindowOf(post: Post, viewerId: string): { until: string; left: number } | null {
    if (post.authorId !== viewerId || post.isDemo) return null
    const status = accounts.get(post.authorId)?.status ?? 'guest'
    if (status !== 'guest' && status !== 'active') return null
    const untilMs = Date.parse(post.createdAt) + POST_EDIT_WINDOW_MS
    if (Number.isNaN(untilMs) || now() >= untilMs) return null
    if (post.editCount >= POST_EDIT_MAX) return null
    return { until: new Date(untilMs).toISOString(), left: POST_EDIT_MAX - post.editCount }
  }

  /** 同感、收藏共用：on 为真时记下（已有则保留原时刻），为假时删掉；返回是否由未点变为已点（通知用） */
  function setMark(marks: Map<string, Map<string, string>>, postId: string, visitorId: string, on: boolean): boolean {
    const byVisitor = marks.get(postId)
    if (on) {
      if (byVisitor?.has(visitorId)) return false
      if (byVisitor) byVisitor.set(visitorId, iso())
      else marks.set(postId, new Map([[visitorId, iso()]]))
      return true
    }
    byVisitor?.delete(visitorId)
    if (byVisitor?.size === 0) marks.delete(postId)
    return false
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
    const reporters = postReporters.get(post.id)
    if (reporters) reporters.add(visitorId)
    else postReporters.set(post.id, new Set([visitorId]))
    hidePostFor(post.id, visitorId)
    return { ...report }
  }

  /** 这条帖子的全部同感、收藏、举报隐藏与举报记录，以及全部评论与评论举报（deletePost 用） */
  function dropPostMarks(postId: string): void {
    postLikes.delete(postId)
    postFavorites.delete(postId)
    postHides.delete(postId)
    postReporters.delete(postId)
    for (const [id, report] of reports) {
      if (report.targetType === 'post' && report.targetId === postId) reports.delete(id)
    }
    for (const comment of [...comments.values()]) {
      if (comment.postId === postId) dropComment(comment.id)
    }
    // 转换记录一并删掉（DATA §27.1）：已发出的信号不动，其 sourcePostId 随即读成 null
    for (const signalId of [...(conversionsByPost.get(postId) ?? [])]) dropConversion(signalId)
    // 该帖的全部通知（DATA §34.3）
    dropNotificationsWhere((record) => record.postId === postId)
  }

  // ---- 评论（DATA §26.1）

  /** 删一条评论及其举报与举报隐藏记录（不连带回复；连带由调用方决定） */
  function dropComment(commentId: string): void {
    comments.delete(commentId)
    commentReports.delete(commentId)
    commentHides.delete(commentId)
    // 引用这条评论的通知（DATA §34.3）；删一级评论时调用方逐条删回复，回复引用的通知随之清掉
    dropNotificationsForComment(commentId)
  }

  /**
   * 评论本身对查看者是否可见，前提是所属帖子已确认对查看者可见（canSeeComment 与按帖子批量计数共用，保证口径唯一）：
   * 回复要求所属一级评论存在、属于同一帖子、本身是一级评论且对查看者可见；
   * 作者本人恒可见；其他人在任一方向拉黑、本人举报过、或被 COMMENT_AUTO_HIDE_REPORTS 个不同的人举报后看不到
   */
  function commentVisibleOnVisiblePost(comment: Comment, viewerId: string): boolean {
    if (comment.parentId !== null) {
      const parent = comments.get(comment.parentId)
      if (!parent || parent.postId !== comment.postId || parent.parentId !== null) return false
      if (!commentVisibleOnVisiblePost(parent, viewerId)) return false
    }
    if (comment.authorId === viewerId) return true
    if (isBlocked(viewerId, comment.authorId)) return false
    if (commentHides.get(comment.id)?.has(viewerId)) return false
    return (commentReports.get(comment.id)?.size ?? 0) < COMMENT_AUTO_HIDE_REPORTS
  }

  /** 评论对查看者是否可见（DATA §26.1）：列表、计数、回复、举报、删除都走这里；帖子不可见则评论全部不可见 */
  function canSeeComment(comment: Comment, viewerId: string): boolean {
    const post = posts.get(comment.postId)
    if (!post || !canSeePost(post, viewerId)) return false
    return commentVisibleOnVisiblePost(comment, viewerId)
  }

  /** 可见的评论；不存在与不可见不区分 */
  function requireVisibleComment(commentId: unknown, viewerId: string): Comment {
    const comment = typeof commentId === 'string' ? comments.get(commentId) : undefined
    if (!comment || !canSeeComment(comment, viewerId)) throw new DataError('评论不存在', 'not_found')
    return comment
  }

  /** 帖子下对查看者可见的全部评论（一级与回复）；帖子不可见时为空 */
  function visibleCommentsOf(post: Post, viewerId: string): Comment[] {
    if (!canSeePost(post, viewerId)) return []
    const result: Comment[] = []
    for (const comment of comments.values()) {
      if (comment.postId === post.id && commentVisibleOnVisiblePost(comment, viewerId)) result.push(comment)
    }
    return result
  }

  /** 对查看者可见的评论数：PostView.commentCount 与 CommentPage.total 共用 */
  function commentCountOf(post: Post, viewerId: string): number {
    return visibleCommentsOf(post, viewerId).length
  }

  /**
   * 回复「某条回复」时被回复的人（DATA §26.1）：目标须是同一条一级评论下的回复，且对查看者可见；
   * 目标是一级评论、已不在、或查看者看不到它时为 null（不借这个字段透出看不到的人）
   */
  // 前提：调用方已确认帖子与该评论对 viewerId 可见（canSeeComment），本函数不再检查帖子可见性
  function replyToOf(comment: Comment, viewerId: string): VisitorPublic | null {
    if (comment.parentId === null || comment.replyToId === null) return null
    const target = comments.get(comment.replyToId)
    if (!target || target.parentId !== comment.parentId || target.postId !== comment.postId) return null
    if (!commentVisibleOnVisiblePost(target, viewerId)) return null
    const author = visitors.get(target.authorId)
    return author ? publicOf(author) : fallbackPublic(target.authorId)
  }

  // 前提同 replyToOf：调用方已通过 canSeeComment，新增调用点不得绕过
  function commentView(comment: Comment, viewerId: string): CommentView {
    const author = visitors.get(comment.authorId)
    return {
      id: comment.id,
      postId: comment.postId,
      parentId: comment.parentId,
      replyTo: replyToOf(comment, viewerId),
      author: author ? publicOf(author) : fallbackPublic(comment.authorId),
      text: comment.text,
      isDemo: comment.isDemo,
      isMine: comment.authorId === viewerId,
      createdAt: comment.createdAt,
    }
  }

  function hideCommentFor(commentId: string, visitorId: string): void {
    const hiders = commentHides.get(commentId)
    if (hiders) hiders.add(visitorId)
    else commentHides.set(commentId, new Set([visitorId]))
  }

  /** 举报评论（DATA §26.1）：校验顺序同帖子（§25.4）；举报人立刻看不到；不同举报人够数后对作者以外的所有人不可见 */
  function reportComment(visitorId: string, input: ReportInput): Report {
    const comment = comments.get(input.targetId)
    if (!comment) throw new DataError('举报目标不存在', 'not_found')
    // 重复举报返回原记录：举报后评论对本人已不可见，所以先查重再看可见性
    const existing = commentReports.get(comment.id)?.get(visitorId)
    if (existing) {
      hideCommentFor(comment.id, visitorId)
      return { ...existing }
    }
    if (!canSeeComment(comment, visitorId)) throw new DataError('举报目标不存在', 'not_found')
    if (comment.authorId === visitorId) throw new DataError('不能举报自己的评论', 'forbidden')
    const report: Report = {
      id: newId(),
      reporterId: visitorId,
      targetType: 'comment',
      targetId: comment.id,
      reason: input.reason,
      createdAt: iso(),
    }
    const byReporter = commentReports.get(comment.id)
    if (byReporter) byReporter.set(visitorId, report)
    else commentReports.set(comment.id, new Map([[visitorId, report]]))
    hideCommentFor(comment.id, visitorId)
    return { ...report }
  }

  /** 访客现存评论里 createdAt 落在 (sinceMs, nowMs] 内的条数（频控用，含恢复出来的；未来时钟偏差条目不占当前频控，3b L-2） */
  function recentCommentCount(visitorId: string, sinceMs: number, nowMs: number): number {
    let count = 0
    for (const comment of comments.values()) {
      if (comment.authorId === visitorId && comment.createdAtMs > sinceMs && comment.createdAtMs <= nowMs) count += 1
    }
    return count
  }

  function postView(post: Post, viewerId: string): PostView {
    const author = visitors.get(post.authorId)
    const city = post.cityId ? CITIES.find((item) => item.id === post.cityId) : undefined
    const place = post.placeId ? PLACES.find((item) => item.id === post.placeId) : undefined
    // 搜到的地点（DATA §29.1）：对上内置城市时用内置城市名（「北京 · 三里屯太古里」），对不上用高德的城市名
    const searchedCity = city?.name ?? post.placeCity
    const placeLabel = post.placeName
      ? searchedCity
        ? `${searchedCity} · ${post.placeName}`
        : post.placeName
      : city
        ? place
          ? `${city.name} · ${place.name}`
          : city.name
        : null
    const likers = postLikes.get(post.id)
    const editWindow = editWindowOf(post, viewerId)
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
      commentCount: commentCountOf(post, viewerId),
      signalCount: signalCountOf(post),
      editedAt: post.editedAt,
      editableUntil: editWindow?.until ?? null,
      editsLeft: editWindow?.left ?? null,
      viewCount: post.authorId === viewerId ? post.viewCount : null,
      meetCount: meetCountOf(post),
    }
  }

  function fallbackPublic(visitorId: string): VisitorPublic {
    return { id: visitorId, name: '未知访客', avatarSeed: visitorId, isDemo: false }
  }

  // ---- 互动通知（DATA §34）

  /**
   * 收件人能否收到 actorId 的通知（DATA §34.2 通用规则）：发起人 ≠ 收件人；收件人在内存且不是演示访客；
   * 双方任一方向都没有拉黑。写入时不看免打扰（免打扰只影响未读）
   */
  function canNotify(recipientId: string, actorId: string): boolean {
    if (!recipientId || !actorId || recipientId === actorId) return false
    const recipient = visitors.get(recipientId)
    if (!recipient || recipient.isDemo) return false
    return !isBlocked(recipientId, actorId)
  }

  function compareNotificationRecord(a: NotificationRecord, b: NotificationRecord): number {
    return b.updatedAtMs - a.updatedAtMs || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  }

  /** 收件人维度的保留期与上限裁剪：先丢超过保留期的，再按 updatedAt 保留最新 STORED_NOTIFICATIONS_MAX 条 */
  function trimNotifications(recipientId: string): void {
    const box = notifications.get(recipientId)
    if (!box) return
    const cutoff = now() - NOTIFICATION_RETENTION_DAYS * DAY_MS
    for (const [id, record] of box) {
      if (record.updatedAtMs < cutoff) box.delete(id)
    }
    if (box.size > STORED_NOTIFICATIONS_MAX) {
      const sorted = [...box.values()].sort(compareNotificationRecord)
      for (const record of sorted.slice(STORED_NOTIFICATIONS_MAX)) box.delete(record.id)
    }
    if (box.size === 0) notifications.delete(recipientId)
  }

  /**
   * 在写接口成功后写一条通知（DATA §34.2）。follow 同一人对同一收件人终生一次；like / favorite 同一人对同一帖同一动作终生一次，
   * 该帖有未读的同种通知时把 actor 放到首位并刷新 updatedAt，否则新建；comment / reply / conversion 每次一条
   */
  function addNotification(
    recipientId: string,
    kind: NotificationKind,
    actorId: string,
    refs: { postId?: string; commentId?: string; replyTargetId?: string; signalId?: string } = {},
  ): void {
    if (!canNotify(recipientId, actorId)) return
    const postId = refs.postId ?? null
    let box = notifications.get(recipientId)
    if (box && (kind === 'follow' || kind === 'like' || kind === 'favorite')) {
      let unread: NotificationRecord | undefined
      for (const record of box.values()) {
        if (record.kind !== kind) continue
        if (kind !== 'follow' && record.postId !== postId) continue
        // 终生一次：现存同键通知里已有此人 → 不新建、不置未读、不刷新
        if (record.actorIds.includes(actorId)) return
        if (kind !== 'follow' && !record.read && !unread) unread = record
      }
      if (unread) {
        const nowMs = now()
        unread.actorIds = [actorId, ...unread.actorIds].slice(0, NOTIFICATION_ACTORS_MAX)
        unread.updatedAtMs = nowMs
        unread.updatedAt = new Date(nowMs).toISOString()
        trimNotifications(recipientId)
        return
      }
    }
    const nowMs = now()
    const at = new Date(nowMs).toISOString()
    const record: NotificationRecord = {
      id: newId(),
      kind,
      actorIds: [actorId],
      postId,
      commentId: refs.commentId ?? null,
      replyTargetId: refs.replyTargetId ?? null,
      signalId: refs.signalId ?? null,
      achievement: null,
      demoAchievement: false,
      read: false,
      createdAt: at,
      updatedAt: at,
      updatedAtMs: nowMs,
    }
    if (!box) {
      box = new Map()
      notifications.set(recipientId, box)
    }
    box.set(record.id, record)
    trimNotifications(recipientId)
  }

  /** 删除满足条件的通知（删帖、删评、prune 共用） */
  function dropNotificationsWhere(match: (record: NotificationRecord) => boolean): void {
    for (const [recipientId, box] of notifications) {
      for (const [id, record] of box) {
        if (match(record)) box.delete(id)
      }
      if (box.size === 0) notifications.delete(recipientId)
    }
  }

  /** 从某位收件人的通知里移除 actorId：聚合通知去掉此人，移空则删整条（非聚合只有一位发起人，即直接删） */
  function dropNotificationActor(recipientId: string, actorId: string): void {
    const box = notifications.get(recipientId)
    if (!box) return
    for (const [id, record] of box) {
      // conversion 不按 actor 清理（DATA §34.3）：拉黑、注销、prune 后通知照留，免得由消失反推出转换人
      if (record.kind === 'conversion' || !record.actorIds.includes(actorId)) continue
      record.actorIds = record.actorIds.filter((item) => item !== actorId)
      if (record.actorIds.length === 0) box.delete(id)
    }
    if (box.size === 0) notifications.delete(recipientId)
  }

  /** 从所有人的通知里移除 actorId（注销永久清理、prune 用） */
  function dropNotificationActorEverywhere(actorId: string): void {
    for (const recipientId of [...notifications.keys()]) dropNotificationActor(recipientId, actorId)
  }

  /** 引用了这条评论（新评论或被回复的那条）的通知 */
  function dropNotificationsForComment(commentId: string): void {
    dropNotificationsWhere((record) => record.commentId === commentId || record.replyTargetId === commentId)
  }

  function settingsOf(recipientId: string): NotificationSettings {
    const saved = notificationSettings.get(recipientId)
    return saved ? { ...saved } : defaultNotificationSettings()
  }

  /** 列表、未读、已读共用的筛选校验 */
  function requireNotificationFilter(filter: unknown): readonly NotificationKind[] {
    if (!isNotificationFilter(filter)) throw new DataError(NOTIFICATION_FILTER_INVALID, 'invalid_input')
    return NOTIFICATION_FILTER_KINDS[filter]
  }

  /**
   * 读时可见性（DATA §34.3）：列表与未读同一口径。返回对收件人可见的发起人 id（最近在前）；条目此刻不可见时返回 null。
   * actor 须在内存、不是收件人本人、与收件人无任一方向拉黑；帖子、评论、被回复的评论须对收件人可见；conversion 的信号须仍存在
   */
  function visibleNotificationActors(record: NotificationRecord, recipientId: string): string[] | null {
    // achievement 恒可见（DATA §38.3）：不依赖任何帖子、人、信号
    if (record.kind === 'achievement') return record.achievement === null ? null : []
    // conversion 不看 actor 可见性（DATA §34.3）：只看帖子对收件人可见、信号仍存在；视图本就不给出 actor
    if (record.kind === 'conversion') {
      const post = record.postId === null ? undefined : posts.get(record.postId)
      if (!post || !canSeePost(post, recipientId)) return null
      if (record.signalId === null || !signals.has(record.signalId)) return null
      return []
    }
    const actorIds = record.actorIds.filter(
      (id) => id !== recipientId && visitors.has(id) && !isBlocked(recipientId, id),
    )
    if (actorIds.length === 0) return null
    if (record.kind !== 'follow') {
      const post = record.postId === null ? undefined : posts.get(record.postId)
      if (!post || !canSeePost(post, recipientId)) return null
    }
    for (const commentId of [record.commentId, record.replyTargetId]) {
      if (commentId === null) continue
      const comment = comments.get(commentId)
      if (!comment || comment.postId !== record.postId || !canSeeComment(comment, recipientId)) return null
    }
    if (record.kind === 'comment' || record.kind === 'reply') {
      if (record.commentId === null) return null
      if (record.kind === 'reply' && record.replyTargetId === null) return null
    }
    return actorIds
  }

  /** 摘要：去看不见的字符、空白折成一个空格，按 NOTIFICATION_EXCERPT_MAX 截断（不切字素簇）；只剩表情组成字符时为 '' */
  function notificationExcerpt(raw: string): string {
    const line = raw.replace(STRIPPED_CHARS, '').replace(/\s+/g, ' ').trim()
    if (bareText(line).trim() === '') return ''
    return clipGraphemes(line, NOTIFICATION_EXCERPT_MAX).trim()
  }

  function notificationPostRef(post: Post): NotificationPostRef {
    let source = post.title ?? ''
    if (bareText(source).trim() === '') {
      source = ''
      for (const line of post.text.split(LINE_BREAK)) {
        if (bareText(line).trim() !== '') {
          source = line
          break
        }
      }
    }
    const firstImage = post.images[0]
    const cover: PostImage | null = firstImage
      ? { ref: firstImage.ref, width: firstImage.width, height: firstImage.height }
      : post.video
        ? { ref: post.video.posterRef, width: post.video.width, height: post.video.height }
        : null
    return { id: post.id, excerpt: notificationExcerpt(source), slice: post.slice, cover, isDemo: post.isDemo }
  }

  function notificationCommentRef(commentId: string | null): NotificationCommentRef | null {
    const comment = commentId === null ? undefined : comments.get(commentId)
    if (!comment) return null
    return { id: comment.id, parentId: comment.parentId, excerpt: notificationExcerpt(comment.text) }
  }

  // 前提：调用方已通过 visibleNotificationActors 拿到 actorIds（非 null），新增调用点不得绕过
  function notificationView(
    record: NotificationRecord,
    recipientId: string,
    actorIds: string[],
    settings: NotificationSettings,
  ): NotificationView {
    const post = record.postId === null ? undefined : posts.get(record.postId)
    const isConversion = record.kind === 'conversion'
    const actors = isConversion
      ? []
      : actorIds.slice(0, NOTIFICATION_ACTORS_PREVIEW).map((id) => publicOf(visitors.get(id)!))
    let signal: NotificationView['signal'] = null
    if (isConversion && record.signalId !== null) {
      const source = signals.get(record.signalId)
      if (source) {
        const ongoing = source.status === 'active' && Date.parse(source.expiresAt) > now()
        signal = { slice: source.slice, status: ongoing ? 'active' : 'ended' }
      }
    }
    const isAchievement = record.kind === 'achievement'
    const isDemo = isAchievement
      ? record.demoAchievement
      : (post?.isDemo ?? false) || (!isConversion && actorIds.some((id) => visitors.get(id)?.isDemo === true))
    return {
      id: record.id,
      kind: record.kind,
      actors,
      actorCount: isConversion ? 0 : actorIds.length,
      post: record.kind === 'follow' || !post ? null : notificationPostRef(post),
      comment: record.kind === 'comment' || record.kind === 'reply' ? notificationCommentRef(record.commentId) : null,
      replyTarget: record.kind === 'reply' ? notificationCommentRef(record.replyTargetId) : null,
      signal,
      relation: record.kind === 'follow' && actorIds[0] ? computeSocialRelation(recipientId, actorIds[0]) : null,
      achievement: isAchievement ? record.achievement : null,
      isDemo,
      read: record.read,
      muted: settings[NOTIFICATION_GROUP_OF[record.kind]],
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    }
  }

  /** 未读数（DATA §34.4）：只数此刻可见、未读、未免打扰的；与 listNotifications 同一可见性口径 */
  function computeNotificationUnread(recipientId: string): NotificationUnread {
    const settings = settingsOf(recipientId)
    const unread: NotificationUnread = { total: 0, comments: 0, reactions: 0, follows: 0, conversions: 0, system: 0 }
    for (const record of notifications.get(recipientId)?.values() ?? []) {
      if (record.read) continue
      const group = NOTIFICATION_GROUP_OF[record.kind]
      if (settings[group]) continue
      if (visibleNotificationActors(record, recipientId) === null) continue
      unread[group] += 1
      unread.total += 1
    }
    return unread
  }

  function notificationPageLimit(limit: unknown): number {
    if (limit === undefined || limit === null) return NOTIFICATIONS_PAGE_SIZE
    if (typeof limit !== 'number' || !Number.isFinite(limit) || limit < 1) {
      throw new DataError(COMMENT_PAGE_INVALID, 'invalid_input')
    }
    return Math.min(NOTIFICATIONS_LIMIT_MAX, Math.floor(limit))
  }

  /** 合并与导入去重用的「同键」：follow 按发起人；其余按类型与引用 */
  function notificationKey(
    record: Pick<NotificationRecord, 'kind' | 'actorIds' | 'postId' | 'commentId' | 'replyTargetId' | 'signalId' | 'achievement'>,
  ): string {
    if (record.kind === 'follow') return `follow|${record.actorIds[0] ?? ''}`
    if (record.kind === 'achievement') return `achievement|${record.achievement ?? ''}`
    return [record.kind, record.postId, record.commentId, record.replyTargetId, record.signalId].join('|')
  }

  /** 把 source 并入 target（同键）：actorIds 取并集（较新的一方在前），createdAt 取较早，updatedAt 取较晚，read 取与 */
  function mergeNotificationInto(target: NotificationRecord, source: NotificationRecord): void {
    const [newer, older] = source.updatedAtMs > target.updatedAtMs ? [source, target] : [target, source]
    target.actorIds = [...new Set([...newer.actorIds, ...older.actorIds])].slice(0, NOTIFICATION_ACTORS_MAX)
    if (Date.parse(source.createdAt) < Date.parse(target.createdAt)) target.createdAt = source.createdAt
    if (source.updatedAtMs > target.updatedAtMs) {
      target.updatedAt = source.updatedAt
      target.updatedAtMs = source.updatedAtMs
    }
    target.read = target.read && source.read
  }

  /** 游客合并（DATA §34.3）：他人通知里的游客换成账号；游客收件箱迁到账号（同键去重）；发起人 = 收件人的丢弃 */
  function mergeGuestNotifications(guestId: string, targetId: string): void {
    const guestBox = notifications.get(guestId)
    notifications.delete(guestId)
    for (const [recipientId, box] of notifications) {
      const followByActor = new Map<string, NotificationRecord>()
      const ordered = [...box.values()].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
      for (const record of ordered) {
        if (record.kind === 'achievement') continue
        if (record.kind === 'conversion') {
          if (record.actorIds.includes(guestId)) {
            record.actorIds = [...new Set(record.actorIds.map((id) => (id === guestId ? targetId : id)))]
          }
          if (record.actorIds.length === 0 || record.actorIds.includes(recipientId)) {
            box.delete(record.id)
          }
          continue
        }
        if (record.actorIds.includes(guestId)) {
          record.actorIds = [...new Set(record.actorIds.map((id) => (id === guestId ? targetId : id)))]
        }
        record.actorIds = record.actorIds.filter((id) => id !== recipientId)
        if (record.actorIds.length === 0) {
          box.delete(record.id)
          continue
        }
        if (record.kind === 'follow') {
          const actorId = record.actorIds[0]!
          const earlier = followByActor.get(actorId)
          if (earlier) {
            mergeNotificationInto(earlier, record)
            box.delete(record.id)
          } else {
            followByActor.set(actorId, record)
          }
        }
      }
      const seenReactionActor = new Map<string, Set<string>>()
      for (const record of [...box.values()].sort(compareNotificationRecord)) {
        if (record.kind !== 'like' && record.kind !== 'favorite') continue
        const reactionKey = `${record.kind}|${record.postId ?? ''}`
        let seen = seenReactionActor.get(reactionKey)
        if (!seen) {
          seen = new Set<string>()
          seenReactionActor.set(reactionKey, seen)
        }
        record.actorIds = record.actorIds.filter((id) => !seen.has(id))
        if (record.actorIds.length === 0) {
          box.delete(record.id)
          continue
        }
        for (const id of record.actorIds) seen.add(id)
      }
      if (box.size === 0) notifications.delete(recipientId)
    }
    if (guestBox && visitors.get(targetId)?.isDemo !== true) {
      let targetBox = notifications.get(targetId)
      for (const record of guestBox.values()) {
        if (record.kind === 'achievement') {
          // 成就通知（DATA §38.3）：同 key 去重，保留较早的一条
        } else if (record.kind === 'conversion') {
          record.actorIds = [...new Set(record.actorIds.map((id) => (id === guestId ? targetId : id)))]
          if (record.actorIds.length === 0 || record.actorIds.includes(targetId)) continue
        } else {
          record.actorIds = [...new Set(record.actorIds.map((id) => (id === guestId ? targetId : id)))].filter(
            (id) => id !== targetId,
          )
          if (record.actorIds.length === 0) continue
        }
        const key = notificationKey(record)
        let same: NotificationRecord | undefined
        for (const existing of targetBox?.values() ?? []) {
          if (notificationKey(existing) === key) {
            same = existing
            break
          }
        }
        if (same) {
          mergeNotificationInto(same, record)
          if (record.kind === 'achievement' && !record.demoAchievement) same.demoAchievement = false
          continue
        }
        if (!targetBox) {
          targetBox = new Map()
          notifications.set(targetId, targetBox)
        }
        targetBox.set(record.id, record)
      }
      trimNotifications(targetId)
    }
    const guestSettings = notificationSettings.get(guestId)
    notificationSettings.delete(guestId)
    if (guestSettings && !notificationSettings.has(targetId)) notificationSettings.set(targetId, guestSettings)
  }

  // ---- 文字私信与消息请求梯度（DATA §35）

  function isActiveFormalAccount(visitorId: string): boolean {
    const visitor = visitors.get(visitorId)
    if (!visitor || visitor.isDemo) return false
    const acc = accounts.get(visitorId)
    return Boolean(acc && acc.isRegistered && acc.status === 'active' && typeof acc.sliceId === 'string' && acc.sliceId !== '')
  }

  function isKnownNonDemoAccount(visitorId: string): boolean {
    const visitor = visitors.get(visitorId)
    if (!visitor || visitor.isDemo) return false
    const acc = accounts.get(visitorId)
    return Boolean(acc && acc.isRegistered && typeof acc.sliceId === 'string' && acc.sliceId !== '')
  }

  function isDirectTrusted(a: string, b: string): boolean {
    if (a === b || isBlocked(a, b)) return false
    if (areBuddies(a, b)) return true
    return follows.has(`${a}:${b}`) && follows.has(`${b}:${a}`)
  }

  function promoteTrustedDmBetween(a: string, b: string): void {
    if (!isDirectTrusted(a, b)) return
    const convId = dmConversationsByPair.get(pairKey(a, b))
    const conv = convId ? dmConversations.get(convId) : undefined
    if (!conv || conv.status !== 'request') return
    conv.status = 'normal'
    conv.ignoredByRecipientAt = null
  }

  function dropDmBetween(a: string, b: string): void {
    const pKey = pairKey(a, b)
    const convId = dmConversationsByPair.get(pKey)
    if (!convId) return
    dmConversationsByPair.delete(pKey)
    const conv = dmConversations.get(convId)
    if (!conv) return
    for (const msg of conv.messages) {
      dmMessageIndex.delete(msg.id)
    }
    dmConversations.delete(convId)
  }

  function dropDmsForVisitor(targetId: string): Set<string> {
    const removedMessageIds = new Set<string>()
    for (const conv of [...dmConversations.values()]) {
      if (conv.aId !== targetId && conv.bId !== targetId) continue
      dmConversationsByPair.delete(pairKey(conv.aId, conv.bId))
      dmConversations.delete(conv.id)
      for (const msg of conv.messages) {
        dmMessageIndex.delete(msg.id)
        removedMessageIds.add(msg.id)
      }
    }
    dmPolicies.delete(targetId)
    dmRequestEvents.delete(targetId)
    dmNormalRateEvents.delete(targetId)
    return removedMessageIds
  }

  function isMessageAfterMarker(msg: DirectMessageRecord, markerMs: number | null, markerSeq: number): boolean {
    if (markerMs === null) return true
    if (msg.createdAtMs > markerMs) return true
    if (msg.createdAtMs < markerMs) return false
    return msg.seq > markerSeq
  }

  function visibleMessagesFor(conv: DirectConversationRecord, viewerId: string): DirectMessageRecord[] {
    const isA = conv.aId === viewerId
    const deletedMs = isA ? conv.deletedBeforeAMs : conv.deletedBeforeBMs
    const deletedSeq = isA ? conv.deletedBeforeASeq : conv.deletedBeforeBSeq
    return conv.messages.filter((msg) => isMessageAfterMarker(msg, deletedMs, deletedSeq))
  }

  function isMessageVisibleTo(msg: DirectMessageRecord, conv: DirectConversationRecord, viewerId: string): boolean {
    const isA = conv.aId === viewerId
    const deletedMs = isA ? conv.deletedBeforeAMs : conv.deletedBeforeBMs
    const deletedSeq = isA ? conv.deletedBeforeASeq : conv.deletedBeforeBSeq
    return isMessageAfterMarker(msg, deletedMs, deletedSeq)
  }

  function unreadCountFor(conv: DirectConversationRecord, viewerId: string, visible: DirectMessageRecord[]): number {
    const isA = conv.aId === viewerId
    const readMs = isA ? conv.readAtAMs : conv.readAtBMs
    const readSeq = isA ? conv.readAtASeq : conv.readAtBSeq
    let count = 0
    for (const msg of visible) {
      if (msg.senderId === viewerId) continue
      if (isMessageAfterMarker(msg, readMs, readSeq)) count += 1
    }
    return count
  }

  function setReadCursorFor(conv: DirectConversationRecord, viewerId: string, atIso: string, atMs: number, seq: number): void {
    if (conv.aId === viewerId) {
      if (conv.readAtAMs === null || atMs > conv.readAtAMs) {
        conv.readAtA = atIso
        conv.readAtAMs = atMs
        conv.readAtASeq = seq
      } else if (atMs === conv.readAtAMs) {
        conv.readAtASeq = Math.max(conv.readAtASeq, seq)
      }
    } else {
      if (conv.readAtBMs === null || atMs > conv.readAtBMs) {
        conv.readAtB = atIso
        conv.readAtBMs = atMs
        conv.readAtBSeq = seq
      } else if (atMs === conv.readAtBMs) {
        conv.readAtBSeq = Math.max(conv.readAtBSeq, seq)
      }
    }
  }

  function setDeletedCursorFor(conv: DirectConversationRecord, viewerId: string, atIso: string, atMs: number, seq: number): void {
    if (conv.aId === viewerId) {
      if (conv.deletedBeforeAMs === null || atMs > conv.deletedBeforeAMs) {
        conv.deletedBeforeA = atIso
        conv.deletedBeforeAMs = atMs
        conv.deletedBeforeASeq = seq
      } else if (atMs === conv.deletedBeforeAMs) {
        conv.deletedBeforeASeq = Math.max(conv.deletedBeforeASeq, seq)
      }
    } else {
      if (conv.deletedBeforeBMs === null || atMs > conv.deletedBeforeBMs) {
        conv.deletedBeforeB = atIso
        conv.deletedBeforeBMs = atMs
        conv.deletedBeforeBSeq = seq
      } else if (atMs === conv.deletedBeforeBMs) {
        conv.deletedBeforeBSeq = Math.max(conv.deletedBeforeBSeq, seq)
      }
    }
  }

  function conversationVisibleParts(
    conv: DirectConversationRecord,
    viewerId: string,
  ): { box: DmBox; visible: DirectMessageRecord[] } | null {
    if (conv.aId !== viewerId && conv.bId !== viewerId) return null
    if (!isActiveFormalAccount(conv.aId) || !isActiveFormalAccount(conv.bId)) return null
    if (isBlocked(conv.aId, conv.bId)) return null
    const visible = visibleMessagesFor(conv, viewerId)
    if (visible.length === 0) return null
    if (conv.status === 'normal') return { box: 'inbox', visible }
    if (conv.requestInitiatorId === viewerId) return { box: 'inbox', visible }
    if (conv.ignoredByRecipientAt !== null) return null
    return { box: 'requests', visible }
  }

  function toDmMessageView(conversationId: string, msg: DirectMessageRecord): DirectMessageView {
    return {
      id: msg.id,
      conversationId,
      senderId: msg.senderId,
      text: msg.text,
      createdAt: msg.createdAt,
      isRequest: msg.isRequest,
    }
  }

  function toDmConversationView(
    conv: DirectConversationRecord,
    viewerId: string,
    visible = visibleMessagesFor(conv, viewerId),
  ): DirectConversationView {
    const peerId = conv.aId === viewerId ? conv.bId : conv.aId
    const peer = visitors.get(peerId)
    const last = visible[visible.length - 1] ?? null
    return {
      id: conv.id,
      peer: peer ? publicOf(peer) : fallbackPublic(peerId),
      status: conv.status,
      requestInitiatorId: conv.requestInitiatorId,
      lastMessage: last
        ? {
            id: last.id,
            senderId: last.senderId,
            text: last.text,
            createdAt: last.createdAt,
          }
        : null,
      unreadCount: unreadCountFor(conv, viewerId, visible),
      updatedAt: conv.updatedAt,
      createdAt: conv.createdAt,
    }
  }

  function computeDmUnread(viewerId: string): DmUnread {
    if (!isActiveFormalAccount(viewerId)) return { normal: 0, requests: 0 }
    let normal = 0
    let requests = 0
    for (const conv of dmConversations.values()) {
      const parts = conversationVisibleParts(conv, viewerId)
      if (!parts) continue
      const count = unreadCountFor(conv, viewerId, parts.visible)
      if (parts.box === 'inbox') normal += count
      else requests += count
    }
    return { normal, requests }
  }

  function dmPageLimit(limit: unknown, fallback: number, max: number): number {
    if (limit === undefined || limit === null) return fallback
    if (typeof limit !== 'number' || !Number.isFinite(limit) || limit < 1) {
      throw new DataError(COMMENT_PAGE_INVALID, 'invalid_input')
    }
    return Math.min(max, Math.floor(limit))
  }

  function requireDmConversation(viewerId: string, conversationId: unknown, notFoundMessage: string): DirectConversationRecord {
    const conv = typeof conversationId === 'string' ? dmConversations.get(conversationId) : undefined
    if (!conv || (conv.aId !== viewerId && conv.bId !== viewerId)) {
      throw new DataError(notFoundMessage, 'not_found')
    }
    if (isBlocked(conv.aId, conv.bId) || !isActiveFormalAccount(conv.aId) || !isActiveFormalAccount(conv.bId)) {
      throw new DataError(notFoundMessage, 'not_found')
    }
    return conv
  }

  function reportDmMessage(visitorId: string, input: ReportInput): Report {
    const convId = typeof input.targetId === 'string' ? dmMessageIndex.get(input.targetId) : undefined
    const conv = convId ? dmConversations.get(convId) : undefined
    const msg = conv?.messages.find((item) => item.id === input.targetId)
    if (
      !conv ||
      !msg ||
      (conv.aId !== visitorId && conv.bId !== visitorId) ||
      isBlocked(conv.aId, conv.bId) ||
      !isActiveFormalAccount(conv.aId) ||
      !isActiveFormalAccount(conv.bId) ||
      !isMessageVisibleTo(msg, conv, visitorId)
    ) {
      throw new DataError('举报目标不存在', 'not_found')
    }
    if (msg.senderId === visitorId) {
      throw new DataError('不能举报自己', 'forbidden')
    }
    for (const existing of reports.values()) {
      if (existing.reporterId === visitorId && existing.targetType === 'dm_message' && existing.targetId === msg.id) {
        return { ...existing }
      }
    }
    const report: Report = {
      id: newId(),
      reporterId: visitorId,
      targetType: 'dm_message',
      targetId: msg.id,
      reason: input.reason,
      createdAt: iso(),
    }
    reports.set(report.id, report)
    return { ...report }
  }

  function resolveDirectPeerCheck(
    viewerId: string,
    targetVisitorId: unknown,
  ):
    | { ok: true; peer: Visitor; conv: DirectConversationRecord | undefined }
    | { ok: false; peer: Visitor | null; mode: DmSendMode; code: 'forbidden' | 'not_found'; reason: string } {
    if (typeof targetVisitorId !== 'string' || targetVisitorId.trim() === '') {
      throw new DataError('目标用户无效', 'invalid_input')
    }
    if (targetVisitorId === viewerId) {
      return { ok: false, peer: null, mode: 'unavailable', code: 'forbidden', reason: '不能给自己发私信' }
    }
    const target = visitors.get(targetVisitorId)
    const targetAcc = target ? accounts.get(target.id) : undefined
    if (!target || target.isDemo || targetAcc?.status === 'pending_deletion' || isBlocked(viewerId, targetVisitorId)) {
      return { ok: false, peer: null, mode: 'unavailable', code: 'not_found', reason: '找不到这位用户' }
    }
    const viewer = visitors.get(viewerId)
    const viewerAcc = viewer ? accounts.get(viewerId) : undefined
    if (!viewer || viewer.isDemo || !viewerAcc?.isRegistered) {
      return { ok: false, peer: target, mode: 'guest_self', code: 'forbidden', reason: '升级正式账号后才能发私信' }
    }
    if (viewerAcc.status !== 'active' || !viewerAcc.sliceId) {
      return {
        ok: false,
        peer: target,
        mode: 'unavailable',
        code: 'forbidden',
        reason: '账号正在注销冷静期，撤销注销后才能发私信',
      }
    }
    if (!targetAcc?.isRegistered || targetAcc.status !== 'active' || !targetAcc.sliceId) {
      return {
        ok: false,
        peer: target,
        mode: 'guest_peer',
        code: 'forbidden',
        reason: '对方还不是正式账号，暂不支持私信',
      }
    }
    const convId = dmConversationsByPair.get(pairKey(viewerId, targetVisitorId))
    const conv = convId ? dmConversations.get(convId) : undefined
    return { ok: true, peer: target, conv }
  }

  function isValidDmRecordId(id: unknown): id is string {
    return typeof id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(id) && !id.startsWith('demo-')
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

  /** 没传查看者时（emitSignal、seed 的返回）按发起人本人算 sourcePostId */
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
      sourcePostId: sourcePostIdFor(signal, viewerId ?? signal.visitorId),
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
        if (fromSeed && typeof input.bio === 'string') {
          ensureAccountState(existing).bio = sanitizeSeedBio(input.bio)
        }
        return { ...existing }
      }
    }
    const created = createVisitor(input, fromSeed)
    if (fromSeed && typeof input.bio === 'string') {
      ensureAccountState(created).bio = sanitizeSeedBio(input.bio)
    }
    return { ...created }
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
    sourcePostId?: string | null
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
      sourcePostId: input.sourcePostId ?? null,
    }
  }

  return {
    ensureVisitor(input: EnsureVisitorInput = {}): Visitor {
      settleOverdueDeletions()
      return ensureVisitorImpl(input)
    },

    getVisitor(visitorId: string): Visitor | null {
      settleOverdueDeletions()
      const visitor = visitors.get(visitorId)
      return visitor ? { ...visitor } : null
    },

    updateVisitorName(visitorId: string, name: string): Visitor {
      settleOverdueDeletions()
      const visitor = requireVisitor(visitorId)
      if (accounts.get(visitor.id)?.status === 'pending_deletion') {
        throw new DataError('账号正在注销冷静期，撤销注销后才能修改资料', 'forbidden')
      }
      const nextName = checkVisitorName(name)
      const obfuscatedHit = containsSensitive(sensitiveText(nextName))
      if (obfuscatedHit) throw new DataError(`代号包含敏感词「${obfuscatedHit}」，请修改后重试`)
      if (nextName !== visitor.name) {
        const acc = accounts.get(visitorId)
        if (acc?.isRegistered) {
          const nowMs = now()
          const quota = computeNicknameQuota(acc, nowMs)
          if (quota.remaining <= 0) {
            throw new DataError('昵称 30 天内最多修改 2 次，请稍后再试', 'rate_limited', 'name')
          }
          acc.nicknameChangedAt.push(new Date(nowMs).toISOString())
        }
        visitor.name = nextName
      }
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
      const visitor = requireVisitor(visitorId)
      requireAdult(visitor)
      if (accounts.get(visitor.id)?.status === 'pending_deletion') {
        throw new DataError('账号正在注销冷静期，撤销注销后才能发起信号', 'forbidden')
      }
      // 校验顺序与站点实现一致；每类拒绝带 code 与 field（DATA §13.1）
      const placeLabel = input.placeLabel.trim()
      checkEmitField('placeLabel', placeLabel ? textProblem(placeLabel, 30, '地标') : '请填写一个模糊地标')
      const note = input.note.trim()
      checkEmitField('note', textProblem(note, SIGNAL_NOTE_MAX, '一句话'))
      checkEmitField('slice', sliceProblem(input.slice))
      checkEmitField('place', latLngProblem(input.lat, input.lng))
      checkEmitField('need', needProblem(input.need))
      checkEmitField('ttl', ttlProblem(input.ttlMinutes))
      // 引用（DATA §27.1）：结构不对才报错；不存在、不可见、空串都照常发出，只是不带引用。引用不放宽任何限制
      const requestedSource = normalizeSourcePostId(input.sourcePostId)
      const sourcePost = requestedSource === null ? undefined : posts.get(requestedSource)
      const sourcePostId = sourcePost && canSeePost(sourcePost, visitorId) ? sourcePost.id : null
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
        sourcePostId,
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
      // 演示信号的引用不计入（DATA §27.1）：EmitSignalInput.isDemo 是公开字段，与 seed 同口径只给非演示信号登记
      if (sourcePostId !== null && !signal.isDemo) {
        addConversion({ postId: sourcePostId, signalId: signal.id, visitorId, at: signal.createdAt })
        // 转信号通知（DATA §34.2）：只记转换者 id（只存不展示），视图只给切片与状态
        if (sourcePost && !visitor.isDemo) {
          addNotification(sourcePost.authorId, 'conversion', visitorId, { postId: sourcePostId, signalId: signal.id })
        }
      }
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
      const wasMet = isMet(room)
      messages.set(message.id, message)
      // met 首次成立：写碰面记录并评估成就（DATA §38.2）；已成立的房间不重复
      if (!wasMet && isMet(room)) recordMeetup(room)
      return { ...message }
    },

    report(visitorId: string, input: ReportInput): Report {
      expireOverdue()
      requireVisitor(visitorId)
      // 校验顺序与 code 与站点实现一致（DATA §18.4、§18.6）
      if (
        input.targetType !== 'signal' &&
        input.targetType !== 'visitor' &&
        input.targetType !== 'post' &&
        input.targetType !== 'comment' &&
        input.targetType !== 'dm_message'
      ) {
        throw new DataError('未知的举报目标类型', 'invalid_input')
      }
      const reasonProblem = lengthProblem(input.reason, REPORT_REASON_MAX, '举报理由')
      if (reasonProblem) throw new DataError(reasonProblem, 'invalid_input')
      if (input.targetType === 'post') return reportPost(visitorId, input)
      if (input.targetType === 'comment') return reportComment(visitorId, input)
      if (input.targetType === 'dm_message') return reportDmMessage(visitorId, input)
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
      // 拉黑双向清理通知（DATA §34.3）：双方收件箱里对方作为发起人的部分移除
      dropNotificationActor(visitorId, targetVisitorId)
      dropNotificationActor(targetVisitorId, visitorId)
      // 拉黑清掉双方之间的全部碰面记录（真实与演示）；真实成就不撤（DATA §38.2）
      dropMeetupsBetween(visitorId, targetVisitorId)
      if (existing) {
        dropBuddyPair(visitorId, targetVisitorId)
        dropFollowPair(visitorId, targetVisitorId)
        dropDmBetween(visitorId, targetVisitorId)
        return { ...existing }
      }
      const record: Block = { blockerId: visitorId, blockedId: targetVisitorId, createdAt: iso() }
      blocks.set(key, record)
      // 有拉黑关系的两个人之间不存在搭子与关注关系，双向全清除（DATA §18.2、§33.1、§35.3）
      dropBuddyPair(visitorId, targetVisitorId)
      dropFollowPair(visitorId, targetVisitorId)
      dropDmBetween(visitorId, targetVisitorId)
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
      promoteTrustedDmBetween(visitorId, peerId)
      evaluateBuddyAchievement(visitorId, peerId)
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

    searchPlaces(visitorId: string, query: string, options?: PlaceSearchOptions): PlaceHit[] {
      settleOverdueDeletions()
      if (!visitors.has(visitorId)) throw new DataError('身份校验失败，请重新进入', 'unauthorized')
      const q = typeof query === 'string' ? query.trim() : ''
      if (q === '') throw new DataError('输入要搜索的地点', 'invalid_input')
      if ([...q].length > PLACE_QUERY_MAX) throw new DataError('搜索词太长了', 'invalid_input')
      const needle = q.toLowerCase()
      const rawCity = typeof options?.city === 'string' ? options.city.trim() : ''
      const cityKey = rawCity ? clipChars(rawCity, PLACE_CITY_MAX).replace(/市$/, '') : ''
      const seen = new Set<string>()
      const preferred: PlaceHit[] = []
      const others: PlaceHit[] = []
      for (const place of PLACES) {
        if (!cityKey && others.length >= PLACE_HITS_MAX) break
        if (!place.name.toLowerCase().includes(needle)) continue
        const { lat, lng } = snapToGrid(place.lat, place.lng, ORIGIN_GRID_METERS)
        const name = clipChars(place.name, PLACE_NAME_MAX)
        const dedupeKey = `${name}|${lat},${lng}`
        if (seen.has(dedupeKey)) continue
        seen.add(dedupeKey)
        const city = CITIES.find((item) => item.id === place.cityId)?.name ?? ''
        const hit: PlaceHit = { id: place.id, name, detail: clipChars(city, PLACE_DETAIL_MAX), city: clipChars(city, PLACE_CITY_MAX), lat, lng }
        if (cityKey && city.replace(/市$/, '') === cityKey) preferred.push(hit)
        else others.push(hit)
      }
      return (cityKey ? [...preferred, ...others] : others).slice(0, PLACE_HITS_MAX)
    },

    createPost(visitorId: string, input: CreatePostInput): PostView {
      // 校验顺序（DATA §25.1）：访客 → 结构 → 敏感词 → 频控
      requirePostVisitor(visitorId)
      const fields = normalizePost(input)
      const titleHit = fields.title === null ? null : containsSensitive(sensitiveText(fields.title))
      if (titleHit) throw new DataError(`标题包含敏感词「${titleHit}」，请修改后重试`, 'invalid_input', 'title')
      const textHit = containsSensitive(sensitiveText(fields.text))
      if (textHit) throw new DataError(`正文包含敏感词「${textHit}」，请修改后重试`, 'invalid_input', 'text')
      if (fields.placeName !== null) {
        const placeHit = containsSensitive(sensitiveText(fields.placeName)) ?? containsSensitive(sensitiveText(fields.placeCity ?? ''))
        if (placeHit) throw new DataError(`地点包含敏感词「${placeHit}」，请换一个`, 'invalid_input', 'place')
      }
      // 按该访客现存帖子数（含恢复出来的），刷新后仍然生效
      const since = now() - 60 * 60 * 1000
      let recent = 0
      for (const post of posts.values()) {
        if (post.authorId === visitorId && Date.parse(post.createdAt) > since) recent += 1
      }
      if (recent >= POST_HOURLY_LIMIT) throw new DataError(`一小时内最多发 ${POST_HOURLY_LIMIT} 篇，晚点再发`, 'rate_limited')
      const post: Post = {
        id: newId(),
        authorId: visitorId,
        ...fields,
        likeCount: 0,
        signalCount: 0,
        viewCount: 0,
        meetCount: 0,
        editedAt: null,
        editCount: 0,
        isDemo: false,
        createdAt: iso(),
      }
      posts.set(post.id, post)
      return postView(post, visitorId)
    },

    listPosts(viewerId: string, query: PostQuery = {}): PostPage {
      requirePostVisitor(viewerId)
      const tab: PlazaFeedTab = query.tab ?? 'local'
      const cityId = tab === 'local' ? (query.cityId ?? null) : null
      const slice = query.slice ?? null
      const items: Post[] = []
      for (const post of posts.values()) {
        if (cityId !== null && post.cityId !== cityId) continue
        if (slice !== null && post.slice !== slice) continue
        if (tab === 'following' && !follows.has(`${viewerId}:${post.authorId}`)) continue
        if (!canSeePost(post, viewerId)) continue
        items.push(post)
      }
      const byLatest = (a: Post, b: Post): number => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id)
      const likes = (post: Post): number => post.likeCount + (postLikes.get(post.id)?.size ?? 0)
      if (tab === 'discover' && query.sort !== 'latest' && query.sort !== 'hot') {
        const nowMs = now()
        const scored = items.map((post) => {
          const createdMs = Date.parse(post.createdAt)
          const ageHours = Number.isNaN(createdMs) ? 0 : Math.max(0, (nowMs - createdMs) / 3_600_000)
          const engagement = likes(post) + commentCountOf(post, viewerId) * 2 + signalCountOf(post) * 3 + 1
          return { post, score: engagement / (ageHours + 2) ** 0.75 }
        })
        scored.sort((a, b) => b.score - a.score || byLatest(a.post, b.post))
        return {
          items: scored.slice(0, POSTS_PAGE_SIZE).map((entry) => postView(entry.post, viewerId)),
          nextCursor: null,
        }
      }
      if (query.sort === 'hot') {
        // 「最热」按实时 likeCount（预置值 + 同感人数，DATA §25.1）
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
      // 取消不动通知；终生一次由 addNotification 保证（DATA §34.2）
      if (setMark(postLikes, post.id, visitorId, on)) addNotification(post.authorId, 'like', visitorId, { postId: post.id })
      return postView(post, visitorId)
    },

    setPostFavorite(visitorId: string, postId: string, on: boolean): PostView {
      requirePostVisitor(visitorId)
      if (typeof on !== 'boolean') throw new DataError(POST_INVALID, 'invalid_input')
      const post = requireVisiblePost(postId, visitorId)
      if (setMark(postFavorites, post.id, visitorId, on)) {
        addNotification(post.authorId, 'favorite', visitorId, { postId: post.id })
      }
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
      // 新的在前：恢复时有条数上限，超出时丢的是最旧的（3a L-5）
      hidden.reverse()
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
      // 逆序插入，保持再次导出倒序时最新举报仍在最前
      for (let i = marks.hidden.length - 1; i >= 0; i -= 1) hidePostFor(marks.hidden[i]!, visitorId)
    },

    createComment(visitorId: string, input: CreateCommentInput): CommentView {
      // 校验顺序（DATA §26.1）：访客 → 帖子可见 → 回复目标 → 规整后的结构校验 → 敏感词 → 频控
      requirePostVisitor(visitorId)
      if (typeof input !== 'object' || input === null) throw new DataError('帖子不存在', 'not_found')
      const postId = typeof input.postId === 'string' ? input.postId : ''
      const post = requireVisiblePost(postId, visitorId)
      let parentId: string | null = null
      let replyToId: string | null = null
      let replyTargetAuthorId: string | null = null
      if (input.replyToId !== undefined && input.replyToId !== null) {
        const target = requireVisibleComment(input.replyToId, visitorId)
        replyTargetAuthorId = target.authorId
        if (target.postId !== post.id) throw new DataError('评论不存在', 'not_found')
        // 只有两层：回复一级评论挂在它下面；回复某条回复挂在同一条一级评论下，并记下被回复的那条
        parentId = target.parentId ?? target.id
        replyToId = target.id
      }
      const { text, length } = normalizeCommentText(input.text)
      if (length === 0) throw new DataError('评论不能为空', 'invalid_input', 'comment')
      if (length > COMMENT_TEXT_MAX) throw new DataError(`最多 ${COMMENT_TEXT_MAX} 字`, 'invalid_input', 'comment')
      const hit = containsSensitive(sensitiveText(text))
      if (hit) throw new DataError(`评论包含敏感词「${hit}」，请修改后重试`, 'invalid_input', 'comment')
      const nowMs = now()
      if (
        recentCommentCount(visitorId, nowMs - 60_000, nowMs) >= COMMENT_MINUTE_LIMIT ||
        recentCommentCount(visitorId, nowMs - 60 * 60_000, nowMs) >= COMMENT_HOURLY_LIMIT
      ) {
        throw new DataError('评论得太勤了，过一会儿再说', 'rate_limited', 'comment')
      }
      const comment: Comment = {
        id: newId(),
        postId: post.id,
        authorId: visitorId,
        parentId,
        replyToId,
        text,
        // 演示访客经标准接口发的评论带演示标记（DATA §34.5）
        isDemo: visitors.get(visitorId)?.isDemo === true,
        createdAt: new Date(nowMs).toISOString(),
        createdAtMs: nowMs,
      }
      comments.set(comment.id, comment)
      // 通知（DATA §34.2）：一级评论通知帖子作者；回复只通知被回复那条的作者（帖子作者不因他人之间的回复收到通知）
      if (replyToId === null) {
        addNotification(post.authorId, 'comment', visitorId, { postId: post.id, commentId: comment.id })
      } else if (replyTargetAuthorId !== null) {
        addNotification(replyTargetAuthorId, 'reply', visitorId, {
          postId: post.id,
          commentId: comment.id,
          replyTargetId: replyToId,
        })
      }
      return commentView(comment, visitorId)
    },

    deleteComment(visitorId: string, commentId: string): void {
      requirePostVisitor(visitorId)
      const comment = typeof commentId === 'string' ? comments.get(commentId) : undefined
      // 别人的评论：看不到的与不存在不区分；看得到的才说「只能删自己的」
      if (!comment || (comment.authorId !== visitorId && !canSeeComment(comment, visitorId))) {
        throw new DataError('评论不存在', 'not_found')
      }
      if (comment.authorId !== visitorId) throw new DataError('只能删除自己的评论', 'forbidden')
      if (comment.parentId === null) {
        // 删一级评论连带删掉它下面的全部回复（含别人的）及这些回复的举报记录
        for (const reply of [...comments.values()]) {
          if (reply.parentId === comment.id) dropComment(reply.id)
        }
      }
      dropComment(comment.id)
    },

    listComments(visitorId: string, postId: string, options: PageOptions = {}): CommentPage {
      requirePostVisitor(visitorId)
      const post = requireVisiblePost(typeof postId === 'string' ? postId : '', visitorId)
      const opts: PageOptions = typeof options === 'object' && options !== null ? options : {}
      const cursor = decodeCursor(opts.cursor)
      const limit = pageLimit(opts.limit, COMMENTS_PAGE_SIZE)
      const visible = visibleCommentsOf(post, visitorId)
      const tops: Comment[] = []
      const repliesByParent = new Map<string, Comment[]>()
      for (const comment of visible) {
        if (comment.parentId === null) {
          tops.push(comment)
          continue
        }
        const group = repliesByParent.get(comment.parentId)
        if (group) group.push(comment)
        else repliesByParent.set(comment.parentId, [comment])
      }
      tops.sort(compareTopLevel)
      const page = pageAfter(tops, cursor, limit, compareTopLevel)
      const threads: CommentThread[] = page.items.map((top) => {
        const replies = (repliesByParent.get(top.id) ?? []).sort(compareReply)
        return {
          comment: commentView(top, visitorId),
          replies: replies.slice(0, COMMENT_REPLIES_PREVIEW).map((reply) => commentView(reply, visitorId)),
          replyCount: replies.length,
        }
      })
      return { threads, nextCursor: page.nextCursor, total: visible.length }
    },

    listReplies(visitorId: string, commentId: string, options: PageOptions = {}): ReplyPage {
      requirePostVisitor(visitorId)
      const top = requireVisibleComment(commentId, visitorId)
      // 只接一级评论：传回复的 id 与不存在同样处理
      if (top.parentId !== null) throw new DataError('评论不存在', 'not_found')
      const opts: PageOptions = typeof options === 'object' && options !== null ? options : {}
      const cursor = decodeCursor(opts.cursor)
      const limit = pageLimit(opts.limit, REPLIES_PAGE_SIZE)
      const replies: Comment[] = []
      for (const comment of comments.values()) {
        if (comment.parentId === top.id && comment.postId === top.postId && commentVisibleOnVisiblePost(comment, visitorId)) {
          replies.push(comment)
        }
      }
      replies.sort(compareReply)
      const page = pageAfter(replies, cursor, limit, compareReply)
      return { replies: page.items.map((reply) => commentView(reply, visitorId)), nextCursor: page.nextCursor }
    },

    exportComments(visitorId: string): StoredComments {
      const mine: StoredComment[] = []
      for (const comment of comments.values()) {
        if (comment.authorId !== visitorId) continue
        // 3b L-4：跳过父评论在当前已存在且非演示帖中已不存在的孤儿回复（保留帖子尚未加载的演示帖评论）
        if (comment.parentId !== null) {
          const post = posts.get(comment.postId)
          if (post && !post.isDemo) {
            const parent = comments.get(comment.parentId)
            if (!parent || parent.postId !== comment.postId || parent.parentId !== null) continue
          }
        }
        const { id, postId, parentId, replyToId, text, createdAt } = comment
        mine.push({ id, postId, parentId, replyToId, text, createdAt })
      }
      // 新的在前：恢复时有条数上限，超出时丢的是最旧的
      mine.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id))
      const hidden: string[] = []
      for (const [commentId, hiders] of commentHides) {
        if (hiders.has(visitorId)) hidden.push(commentId)
      }
      return { mine, hidden }
    },

    importComments(visitorId: string, stored: StoredComments): void {
      if (!visitors.has(visitorId)) return
      for (const record of stored.mine) {
        if (comments.has(record.id)) continue
        const { text, length } = normalizeCommentText(record.text)
        if (length === 0 || length > COMMENT_TEXT_MAX) continue
        const createdAtMs = Date.parse(record.createdAt)
        if (Number.isNaN(createdAtMs)) continue
        comments.set(record.id, {
          id: record.id,
          postId: record.postId,
          authorId: visitorId,
          parentId: record.parentId,
          // 一级评论没有被回复的对象
          replyToId: record.parentId === null ? null : record.replyToId,
          text,
          isDemo: false,
          createdAt: record.createdAt,
          createdAtMs,
        })
      }
      for (const commentId of stored.hidden) hideCommentFor(commentId, visitorId)
    },

    exportPostConversions(visitorId: string): StoredPostConversion[] {
      const result: StoredPostConversion[] = []
      for (const record of conversions.values()) {
        if (record.visitorId === visitorId) result.push({ postId: record.postId, signalId: record.signalId, at: record.at })
      }
      // 新的在前：恢复时有条数上限，超出时丢的是最旧的
      result.sort((a, b) => b.at.localeCompare(a.at) || a.signalId.localeCompare(b.signalId))
      return result
    },

    importPostConversions(visitorId: string, records: StoredPostConversion[]): void {
      if (!visitors.has(visitorId)) return
      for (const { postId, signalId, at } of records) addConversion({ postId, signalId, visitorId, at })
    },

    exportSession(visitorId: string): StoredLocalSession {
      if (!visitors.has(visitorId)) {
        return { signals: [], responses: [], blockedIds: [], buddyIds: [], wishedIds: [] }
      }
      expireOverdue()

      const exportedSignals: StoredLocalSignal[] = []
      for (const signal of signals.values()) {
        if (signal.visitorId !== visitorId || signal.isDemo || signal.status === 'removed') continue
        exportedSignals.push({
          id: signal.id,
          slice: signal.slice,
          lat: signal.latGrid,
          lng: signal.lngGrid,
          placeLabel: signal.placeLabel,
          note: signal.note,
          need: signal.need,
          ttlMinutes: signal.ttlMinutes,
          sourcePostId: signal.sourcePostId,
          status: signal.status,
          createdAt: signal.createdAt,
          expiresAt: signal.expiresAt,
          endedAt: signal.endedAt,
        })
      }
      exportedSignals.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id))

      const exportedResponses: StoredLocalResponse[] = []
      for (const response of responses.values()) {
        if (response.responderId !== visitorId || response.id.startsWith('demo-')) continue
        const target = signals.get(response.signalId)
        if (target?.status === 'removed') continue
        exportedResponses.push({
          id: response.id,
          signalId: response.signalId,
          status: response.status,
          createdAt: response.createdAt,
        })
      }
      exportedResponses.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id))

      const myBlocks: Block[] = []
      for (const record of blocks.values()) {
        if (record.blockerId === visitorId) myBlocks.push(record)
      }
      myBlocks.reverse()
      myBlocks.sort((a, b) => b.createdAt.localeCompare(a.createdAt))

      const myBuddies: { peerId: string; createdAt: string }[] = []
      for (const pair of buddies.values()) {
        if (pair.aId !== visitorId && pair.bId !== visitorId) continue
        const peerId = pair.aId === visitorId ? pair.bId : pair.aId
        if (isBlocked(visitorId, peerId)) continue
        myBuddies.push({ peerId, createdAt: pair.createdAt })
      }
      myBuddies.reverse()
      myBuddies.sort((a, b) => b.createdAt.localeCompare(a.createdAt))

      const myWishes: BuddyWish[] = []
      for (const wish of wishes.values()) {
        if (wish.wisherId !== visitorId || isBlocked(visitorId, wish.targetId)) continue
        myWishes.push(wish)
      }
      myWishes.reverse()
      myWishes.sort((a, b) => b.createdAt.localeCompare(a.createdAt))

      return {
        signals: exportedSignals.slice(0, SESSION_SIGNALS_MAX),
        responses: exportedResponses.slice(0, SESSION_RESPONSES_MAX),
        blockedIds: myBlocks.slice(0, SESSION_BLOCKED_MAX).map((b) => b.blockedId),
        buddyIds: myBuddies.slice(0, SESSION_BUDDIES_MAX).map((b) => b.peerId),
        wishedIds: myWishes.slice(0, SESSION_WISHED_MAX).map((w) => w.targetId),
      }
    },

    importSession(visitorId: string, session: StoredLocalSession): void {
      if (!visitors.has(visitorId)) return
      const nowMs = now()
      const nowIso = new Date(nowMs).toISOString()

      // 拉黑优先（逆序插入，保持再导出时最新在前）；同时清理对应搭子、意愿与关注保持不变量
      for (let i = session.blockedIds.length - 1; i >= 0; i -= 1) {
        const blockedId = session.blockedIds[i]!
        if (!blockedId || blockedId === visitorId) continue
        const key = `${visitorId}:${blockedId}`
        if (!blocks.has(key)) blocks.set(key, { blockerId: visitorId, blockedId, createdAt: nowIso })
        dropBuddyPair(visitorId, blockedId)
        dropFollowPair(visitorId, blockedId)
        dropDmBetween(visitorId, blockedId)
      }

      // 搭子意愿（逆序插入）
      for (let i = session.wishedIds.length - 1; i >= 0; i -= 1) {
        const targetId = session.wishedIds[i]!
        if (!targetId || targetId === visitorId || isBlocked(visitorId, targetId)) continue
        const key = `${visitorId}:${targetId}`
        if (!wishes.has(key)) wishes.set(key, { wisherId: visitorId, targetId, roomId: '', createdAt: nowIso })
      }

      // 搭子集合（逆序插入，并补齐双向意愿保持一致）
      for (let i = session.buddyIds.length - 1; i >= 0; i -= 1) {
        const peerId = session.buddyIds[i]!
        if (!peerId || peerId === visitorId || isBlocked(visitorId, peerId)) continue
        const [aId, bId] = orderedPair(visitorId, peerId)
        const pKey = pairKey(aId, bId)
        if (!buddies.has(pKey)) buddies.set(pKey, { aId, bId, roomId: '', createdAt: nowIso })
        const mine = `${visitorId}:${peerId}`
        if (!wishes.has(mine)) wishes.set(mine, { wisherId: visitorId, targetId: peerId, roomId: '', createdAt: nowIso })
        const theirs = `${peerId}:${visitorId}`
        if (!wishes.has(theirs)) wishes.set(theirs, { wisherId: peerId, targetId: visitorId, roomId: '', createdAt: nowIso })
        promoteTrustedDmBetween(visitorId, peerId)
      }

      // 本人信号：幂等、跳过 demo-、200m 网格吸附兜底；遵守 DATA §1.2 活跃信号唯一性（每切片 ≤1、总数 ≤MAX_ACTIVE_SIGNALS，C-1）
      expireOverdue()
      let activeCount = 0
      const activeSlices = new Set<SliceKey>()
      for (const existing of signals.values()) {
        if (existing.visitorId === visitorId && existing.status === 'active') {
          activeCount += 1
          activeSlices.add(existing.slice)
        }
      }
      for (const record of session.signals) {
        if (!record.id || record.id.startsWith('demo-') || signals.has(record.id)) continue
        if (
          sliceProblem(record.slice) !== null ||
          latLngProblem(record.lat, record.lng) !== null ||
          needProblem(record.need) !== null ||
          ttlProblem(record.ttlMinutes) !== null
        ) {
          continue
        }
        const placeLabel = record.placeLabel.trim()
        if (!placeLabel || lengthProblem(placeLabel, 30, '地标') !== null) continue
        const note = record.note.trim()
        if (lengthProblem(note, SIGNAL_NOTE_MAX, '一句话') !== null) continue
        const createdAtMs = Date.parse(record.createdAt)
        const expiresAtMs = Date.parse(record.expiresAt)
        if (Number.isNaN(createdAtMs) || Number.isNaN(expiresAtMs)) continue
        const snapped = snapToGrid(record.lat, record.lng, SIGNAL_GRID_METERS)
        const status: 'active' | 'collapsed' | 'expired' =
          record.status === 'active' && expiresAtMs <= nowMs ? 'expired' : record.status
        if (status === 'active' && (activeSlices.has(record.slice) || activeCount >= MAX_ACTIVE_SIGNALS)) continue
        const endedAt = status === 'active' ? null : (record.endedAt ?? record.expiresAt)
        signals.set(record.id, {
          id: record.id,
          visitorId,
          slice: record.slice,
          latGrid: snapped.lat,
          lngGrid: snapped.lng,
          placeLabel,
          note,
          need: record.need,
          ttlMinutes: record.ttlMinutes,
          status,
          isDemo: false,
          expiresAt: record.expiresAt,
          createdAt: record.createdAt,
          endedAt,
          sourcePostId: record.sourcePostId,
        })
        if (status === 'active') {
          activeCount += 1
          activeSlices.add(record.slice)
        }
      }

      // 本人回应：幂等、跳过 demo-、不覆写同信号已有回应、跳过已删除或本人信号
      for (const record of session.responses) {
        if (!record.id || record.id.startsWith('demo-') || responses.has(record.id)) continue
        if (findResponse(record.signalId, visitorId)) continue
        const target = signals.get(record.signalId)
        if (target && (target.status === 'removed' || target.visitorId === visitorId)) continue
        if (Number.isNaN(Date.parse(record.createdAt))) continue
        responses.set(record.id, {
          id: record.id,
          signalId: record.signalId,
          responderId: visitorId,
          status: record.status,
          createdAt: record.createdAt,
        })
      }
    },

    getAccount(visitorId: string): AccountView | null {
      settleOverdueDeletions()
      const visitor = visitors.get(visitorId)
      if (!visitor || visitor.isDemo) return null
      return buildAccountView(visitor)
    },

    sendAuthCode(input: SendAuthCodeInput): SendAuthCodeResult {
      settleOverdueDeletions()
      if (typeof input !== 'object' || input === null) {
        throw new DataError('请求内容无效', 'invalid_input')
      }
      const purpose = input.purpose
      if (typeof purpose !== 'string' || !(AUTH_CODE_PURPOSES as readonly string[]).includes(purpose)) {
        throw new DataError('验证码用途无效', 'invalid_input')
      }
      const provider = requireActiveProvider(input.provider)

      let identifierHash: string
      let maskedTarget: string
      let resolvedIdentityId: string | null = null
      let challengeVisitorId: string | null =
        typeof input.visitorId === 'string' && input.visitorId ? input.visitorId : null

      if (purpose === 'password_login') {
        // 密码登录第二步（DATA §39.2）：不带 visitorId，凭有效票据向该账号已绑定的方式发码
        const { account } = requirePasswordLoginTicket(input.loginTicket)
        const bound =
          typeof input.identityId === 'string' && input.identityId
            ? account.identities.find((item) => item.id === input.identityId)
            : undefined
        if (!bound) {
          throw new DataError(PASSWORD_LOGIN_EXPIRED, 'unauthorized')
        }
        if (bound.provider !== provider) {
          throw new DataError('未找到对应的绑定方式', 'not_found')
        }
        if (!isActiveAuthProvider(bound.provider)) {
          throw new DataError('该登录方式将在后续版本开放', 'not_implemented')
        }
        identifierHash = bound.identifierHash
        maskedTarget = bound.maskedIdentifier
        resolvedIdentityId = bound.id
        challengeVisitorId = account.id
      } else if (
        purpose === 'rebind_verify_old' ||
        purpose === 'unbind' ||
        purpose === 'delete_account' ||
        purpose === 'set_password'
      ) {
        if (typeof input.visitorId !== 'string' || !input.visitorId) {
          throw new DataError('身份校验失败，请重新进入', 'unauthorized')
        }
        const visitor = requireRealAccountVisitor(input.visitorId)
        const acc = accounts.get(visitor.id)
        if (!acc || !acc.isRegistered) {
          if (purpose === 'delete_account') {
            throw new DataError('当前为游客身份，无需注销正式账号', 'invalid_input')
          }
          throw new DataError('请先升级为正式账号', 'forbidden')
        }
        if (purpose === 'delete_account' && acc.status === 'pending_deletion') {
          throw new DataError('账号已处于注销冷静期', 'conflict')
        }
        if (acc.status === 'pending_deletion' && purpose !== 'delete_account') {
          throw new DataError('账号处于注销冷静期，请先撤销注销申请', 'conflict')
        }

        let bound: StoredAuthIdentity | undefined
        if (typeof input.identityId === 'string' && input.identityId) {
          bound = acc.identities.find((item) => item.id === input.identityId)
          if (bound && bound.provider !== provider) {
            throw new DataError('未找到对应的绑定方式', 'not_found')
          }
        } else if (typeof input.identifier === 'string' && input.identifier) {
          const parsed = normalizeAndMaskTarget(provider, input.identifier)
          bound = acc.identities.find(
            (item) => item.provider === provider && item.identifierHash === parsed.identifierHash,
          )
        }
        if (!bound) {
          throw new DataError('未找到对应的绑定方式', 'not_found')
        }
        if (!isActiveAuthProvider(bound.provider)) {
          throw new DataError('该登录方式将在后续版本开放', 'not_implemented')
        }
        if (purpose === 'unbind' && acc.identities.length <= 1) {
          throw new DataError('至少保留一种登录方式，无法解绑', 'conflict')
        }
        identifierHash = bound.identifierHash
        maskedTarget = bound.maskedIdentifier
        resolvedIdentityId = bound.id
      } else {
        let senderVisitor: Visitor | undefined
        if (purpose === 'upgrade' || purpose === 'bind' || purpose === 'rebind_bind_new') {
          const vid = typeof input.visitorId === 'string' && input.visitorId ? input.visitorId : null
          const found = vid ? visitors.get(vid) : undefined
          if (!found || found.isDemo) {
            throw new DataError('请先登录后再操作', 'unauthorized')
          }
          senderVisitor = found
        }

        const parsed = normalizeAndMaskTarget(provider, input.identifier)
        identifierHash = parsed.identifierHash
        maskedTarget = parsed.maskedTarget
        const existingOwner = findAccountByIdentity(provider, identifierHash)

        if (purpose === 'upgrade') {
          if (accounts.get(senderVisitor!.id)?.isRegistered) {
            throw new DataError('当前已是正式账号', 'conflict')
          }
          if (existingOwner) {
            throw new DataError(
              provider === 'phone'
                ? '该手机号已绑定其他账号，可直接登录并合并本机数据'
                : '该邮箱已绑定其他账号，可直接登录并合并本机数据',
              'conflict',
              provider,
            )
          }
        } else if (purpose === 'bind') {
          const acc = accounts.get(senderVisitor!.id)
          if (!acc || !acc.isRegistered) {
            throw new DataError('请先升级为正式账号', 'forbidden')
          }
          if (acc.status === 'pending_deletion') {
            throw new DataError('账号处于注销冷静期，请先撤销注销申请', 'conflict')
          }
          if (acc.identities.some((item) => item.provider === provider)) {
            throw new DataError('已绑定该类型登录方式，请使用换绑', 'conflict')
          }
          if (existingOwner) {
            throw new DataError(
              provider === 'phone' ? '该手机号已被其他账号绑定' : '该邮箱已被其他账号绑定',
              'conflict',
              provider,
            )
          }
        } else if (purpose === 'rebind_bind_new') {
          const acc = accounts.get(senderVisitor!.id)
          if (!acc || !acc.isRegistered) {
            throw new DataError('请先升级为正式账号', 'forbidden')
          }
          if (acc.status === 'pending_deletion') {
            throw new DataError('账号处于注销冷静期，请先撤销注销申请', 'conflict')
          }
          if (existingOwner && existingOwner.id === senderVisitor!.id) {
            throw new DataError(
              provider === 'phone' ? '新号码不能与当前绑定相同' : '新邮箱不能与当前绑定相同',
              'conflict',
              provider,
            )
          }
          if (existingOwner) {
            throw new DataError(
              provider === 'phone' ? '该手机号已被其他账号绑定' : '该邮箱已被其他账号绑定',
              'conflict',
              provider,
            )
          }
        }
      }

      const nowMs = now()
      const targetKey = identityKeyOf(provider, identifierHash)
      const purposeKey = challengeKeyOf(provider, identifierHash, purpose)

      const unconsumedAt = authLastUnconsumedSentAt.get(targetKey)
      if (unconsumedAt !== undefined && nowMs - unconsumedAt < AUTH_CODE_COOLDOWN_SECONDS * 1000) {
        throw new DataError('发送太频繁，请稍后再试', 'rate_limited', 'code')
      }
      const samePurposeAt = authLastPurposeSentAt.get(purposeKey)
      if (samePurposeAt !== undefined && nowMs - samePurposeAt < AUTH_CODE_COOLDOWN_SECONDS * 1000) {
        throw new DataError('发送太频繁，请稍后再试', 'rate_limited', 'code')
      }

      const recentSends = (authHourlySends.get(targetKey) ?? []).filter(
        (ts) => ts > nowMs - 60 * 60 * 1000 && ts <= nowMs,
      )
      if (recentSends.length >= AUTH_CODE_HOURLY_LIMIT) {
        throw new DataError('发送太频繁，请稍后再试', 'rate_limited', 'code')
      }
      recentSends.push(nowMs)
      authHourlySends.set(targetKey, recentSends)
      authLastUnconsumedSentAt.set(targetKey, nowMs)
      authLastPurposeSentAt.set(purposeKey, nowMs)

      const demoCode = generateSixDigitCode()
      const expiresAtMs = nowMs + AUTH_CODE_TTL_MS
      authChallenges.set(purposeKey, {
        provider,
        identifierHash,
        purpose,
        visitorId: challengeVisitorId,
        identityId: resolvedIdentityId,
        codeHash: codeDigestOf(provider, identifierHash, purpose, demoCode),
        expiresAtMs,
        attempts: 0,
      })

      return {
        maskedTarget,
        expiresAt: new Date(expiresAtMs).toISOString(),
        cooldownSeconds: AUTH_CODE_COOLDOWN_SECONDS,
        demoCode,
      }
    },

    authenticateWithCode(input: AuthenticateWithCodeInput): AuthenticateResult {
      expireOverdue()
      if (typeof input !== 'object' || input === null) {
        throw new DataError('请求内容无效', 'invalid_input')
      }
      const provider = requireActiveProvider(input.provider)
      const { identifierHash, maskedTarget } = normalizeAndMaskTarget(provider, input.identifier)
      const challengeKey = checkAuthChallenge(provider, identifierHash, 'login_or_register', input.code)

      const existingOwner = findAccountByIdentity(provider, identifierHash)
      const nowIso = iso()

      if (existingOwner) {
        return loginExistingAccount(
          existingOwner,
          { ageConfirmed: input.ageConfirmed, guestVisitorId: input.guestVisitorId, mergeGuestData: input.mergeGuestData },
          () => consumeAuthChallenge(challengeKey, provider, identifierHash),
        )
      }

      const guestId = typeof input.guestVisitorId === 'string' && input.guestVisitorId ? input.guestVisitorId : null
      const guestCandidate = guestId ? visitors.get(guestId) : undefined
      const upgradableGuest =
        input.mergeGuestData !== false &&
        guestCandidate &&
        !guestCandidate.isDemo &&
        !accounts.get(guestCandidate.id)?.isRegistered
          ? guestCandidate
          : undefined

      const isAdult = input.ageConfirmed === true || Boolean(upgradableGuest?.ageConfirmedAt)
      if (!isAdult) {
        throw new DataError('请先确认年满 18 岁', 'invalid_input')
      }

      const allocatedSliceId = allocateSliceId(input.adminReservedSliceId)
      consumeAuthChallenge(challengeKey, provider, identifierHash)

      let targetVisitor: Visitor
      let migratedFromVisitorId: string | null = null

      if (upgradableGuest) {
        if (!upgradableGuest.ageConfirmedAt) {
          upgradableGuest.ageConfirmedAt = nowIso
        }
        targetVisitor = upgradableGuest
        migratedFromVisitorId = upgradableGuest.id
      } else {
        targetVisitor = createVisitor({ ageConfirmedAt: nowIso }, false)
      }

      const acc = ensureAccountState(targetVisitor)
      const identity: StoredAuthIdentity = {
        id: newId(),
        provider,
        identifierHash,
        maskedIdentifier: maskedTarget,
        verifiedAt: nowIso,
      }
      acc.isRegistered = true
      acc.status = 'active'
      acc.sliceId = allocatedSliceId
      acc.identities = [identity]
      acc.deletionRequestedAt = null
      acc.deletionScheduledAt = null
      sliceIdOwners.set(allocatedSliceId, targetVisitor.id)
      identityOwners.set(identityKeyOf(provider, identifierHash), {
        visitorId: targetVisitor.id,
        identityId: identity.id,
      })

      return {
        account: buildAccountView(targetVisitor),
        isNewAccount: true,
        restoredFromDeletion: false,
        migratedFromVisitorId,
      }
    },

    upgradeGuestAccount(visitorId: string, input: UpgradeGuestInput): AccountView {
      settleOverdueDeletions()
      const visitor = requireRealAccountVisitor(visitorId)
      const existingAcc = accounts.get(visitorId)
      if (existingAcc?.isRegistered) {
        throw new DataError('当前已是正式账号', 'conflict')
      }
      requireAdult(visitor)
      if (typeof input !== 'object' || input === null) {
        throw new DataError('请求内容无效', 'invalid_input')
      }
      const provider = requireActiveProvider(input.provider)
      const { identifierHash, maskedTarget } = normalizeAndMaskTarget(provider, input.identifier)

      if (findAccountByIdentity(provider, identifierHash)) {
        throw new DataError(
          provider === 'phone'
            ? '该手机号已绑定其他账号，可直接登录并合并本机数据'
            : '该邮箱已绑定其他账号，可直接登录并合并本机数据',
          'conflict',
          provider,
        )
      }

      const challengeKey = checkAuthChallenge(provider, identifierHash, 'upgrade', input.code, visitorId)
      const nextNickname = input.nickname !== undefined ? normalizeNicknameField(input.nickname) : undefined
      const allocatedSliceId = allocateSliceId(input.adminReservedSliceId)

      consumeAuthChallenge(challengeKey, provider, identifierHash)

      if (nextNickname !== undefined) {
        visitor.name = nextNickname
      }
      const nowIso = iso()
      const acc = ensureAccountState(visitor)
      const identity: StoredAuthIdentity = {
        id: newId(),
        provider,
        identifierHash,
        maskedIdentifier: maskedTarget,
        verifiedAt: nowIso,
      }
      acc.isRegistered = true
      acc.status = 'active'
      acc.sliceId = allocatedSliceId
      acc.identities = [identity]
      acc.deletionRequestedAt = null
      acc.deletionScheduledAt = null
      sliceIdOwners.set(allocatedSliceId, visitor.id)
      identityOwners.set(identityKeyOf(provider, identifierHash), {
        visitorId: visitor.id,
        identityId: identity.id,
      })

      return buildAccountView(visitor)
    },

    bindIdentity(visitorId: string, input: BindIdentityInput): AccountView {
      settleOverdueDeletions()
      const visitor = requireRealAccountVisitor(visitorId)
      const acc = accounts.get(visitor.id)
      if (!acc || !acc.isRegistered) {
        throw new DataError('请先升级为正式账号', 'forbidden')
      }
      if (acc.status === 'pending_deletion') {
        throw new DataError('账号处于注销冷静期，请先撤销注销申请', 'conflict')
      }
      if (typeof input !== 'object' || input === null) {
        throw new DataError('请求内容无效', 'invalid_input')
      }
      const provider = requireActiveProvider(input.provider)
      const { identifierHash, maskedTarget } = normalizeAndMaskTarget(provider, input.identifier)

      if (acc.identities.some((item) => item.provider === provider)) {
        throw new DataError('已绑定该类型登录方式，请使用换绑', 'conflict')
      }
      if (findAccountByIdentity(provider, identifierHash)) {
        throw new DataError(
          provider === 'phone' ? '该手机号已被其他账号绑定' : '该邮箱已被其他账号绑定',
          'conflict',
          provider,
        )
      }

      const challengeKey = checkAuthChallenge(provider, identifierHash, 'bind', input.code, visitorId)
      consumeAuthChallenge(challengeKey, provider, identifierHash)

      const identity: StoredAuthIdentity = {
        id: newId(),
        provider,
        identifierHash,
        maskedIdentifier: maskedTarget,
        verifiedAt: iso(),
      }
      acc.identities.push(identity)
      identityOwners.set(identityKeyOf(provider, identifierHash), {
        visitorId: visitor.id,
        identityId: identity.id,
      })
      return buildAccountView(visitor)
    },

    verifyOldIdentityForRebind(visitorId: string, input: VerifyOldIdentityInput): VerifyOldIdentityResult {
      settleOverdueDeletions()
      const visitor = requireRealAccountVisitor(visitorId)
      const acc = accounts.get(visitor.id)
      if (!acc || !acc.isRegistered) {
        throw new DataError('请先升级为正式账号', 'forbidden')
      }
      if (acc.status === 'pending_deletion') {
        throw new DataError('账号处于注销冷静期，请先撤销注销申请', 'conflict')
      }
      if (typeof input !== 'object' || input === null) {
        throw new DataError('请求内容无效', 'invalid_input')
      }
      const bound = acc.identities.find((item) => item.id === input.identityId)
      if (!bound) {
        throw new DataError('未找到对应的绑定方式', 'not_found')
      }
      if (!isActiveAuthProvider(bound.provider)) {
        throw new DataError('该登录方式将在后续版本开放', 'not_implemented')
      }

      const challengeKey = checkAuthChallenge(
        bound.provider,
        bound.identifierHash,
        'rebind_verify_old',
        input.code,
        visitorId,
      )
      consumeAuthChallenge(challengeKey, bound.provider, bound.identifierHash)

      for (const [tKey, rec] of rebindTickets) {
        if (rec.visitorId === visitorId && rec.identityId === bound.id) {
          rebindTickets.delete(tKey)
        }
      }
      const rebindTicket = newId()
      const expiresAtMs = now() + REBIND_TICKET_TTL_MS
      rebindTickets.set(rebindTicket, {
        ticket: rebindTicket,
        visitorId,
        identityId: bound.id,
        provider: bound.provider,
        expiresAtMs,
      })

      return {
        rebindTicket,
        expiresAt: new Date(expiresAtMs).toISOString(),
      }
    },

    rebindIdentity(visitorId: string, input: RebindIdentityInput): AccountView {
      settleOverdueDeletions()
      const visitor = requireRealAccountVisitor(visitorId)
      const acc = accounts.get(visitor.id)
      if (!acc || !acc.isRegistered) {
        throw new DataError('请先升级为正式账号', 'forbidden')
      }
      if (acc.status === 'pending_deletion') {
        throw new DataError('账号处于注销冷静期，请先撤销注销申请', 'conflict')
      }
      if (typeof input !== 'object' || input === null) {
        throw new DataError('请求内容无效', 'invalid_input')
      }
      const bound = acc.identities.find((item) => item.id === input.identityId)
      if (!bound) {
        throw new DataError('未找到对应的绑定方式', 'not_found')
      }
      if (!isActiveAuthProvider(bound.provider)) {
        throw new DataError('该登录方式将在后续版本开放', 'not_implemented')
      }

      const ticketRecord = typeof input.rebindTicket === 'string' ? rebindTickets.get(input.rebindTicket) : undefined
      if (
        !ticketRecord ||
        ticketRecord.visitorId !== visitorId ||
        ticketRecord.identityId !== bound.id ||
        now() >= ticketRecord.expiresAtMs
      ) {
        if (ticketRecord && now() >= ticketRecord.expiresAtMs) {
          rebindTickets.delete(ticketRecord.ticket)
        }
        throw new DataError('换绑验证已过期，请重新验证原账号', 'unauthorized')
      }

      const { identifierHash: newHash, maskedTarget: newMasked } = normalizeAndMaskTarget(
        bound.provider,
        input.newIdentifier,
      )
      if (newHash === bound.identifierHash) {
        throw new DataError(
          bound.provider === 'phone' ? '新号码不能与当前绑定相同' : '新邮箱不能与当前绑定相同',
          'conflict',
          bound.provider,
        )
      }
      const owner = findAccountByIdentity(bound.provider, newHash)
      if (owner) {
        throw new DataError(
          bound.provider === 'phone' ? '该手机号已被其他账号绑定' : '该邮箱已被其他账号绑定',
          'conflict',
          bound.provider,
        )
      }

      const challengeKey = checkAuthChallenge(
        bound.provider,
        newHash,
        'rebind_bind_new',
        input.code,
        visitorId,
      )
      consumeAuthChallenge(challengeKey, bound.provider, newHash)

      identityOwners.delete(identityKeyOf(bound.provider, bound.identifierHash))
      bound.identifierHash = newHash
      bound.maskedIdentifier = newMasked
      bound.verifiedAt = iso()
      identityOwners.set(identityKeyOf(bound.provider, newHash), {
        visitorId: visitor.id,
        identityId: bound.id,
      })
      rebindTickets.delete(ticketRecord.ticket)

      return buildAccountView(visitor)
    },

    unbindIdentity(visitorId: string, input: UnbindIdentityInput): AccountView {
      settleOverdueDeletions()
      const visitor = requireRealAccountVisitor(visitorId)
      const acc = accounts.get(visitor.id)
      if (!acc || !acc.isRegistered) {
        throw new DataError('请先升级为正式账号', 'forbidden')
      }
      if (acc.status === 'pending_deletion') {
        throw new DataError('账号处于注销冷静期，请先撤销注销申请', 'conflict')
      }
      if (typeof input !== 'object' || input === null) {
        throw new DataError('请求内容无效', 'invalid_input')
      }
      const idx = acc.identities.findIndex((item) => item.id === input.identityId)
      if (idx === -1) {
        throw new DataError('未找到对应的绑定方式', 'not_found')
      }
      const bound = acc.identities[idx]!
      if (acc.identities.length <= 1) {
        throw new DataError('至少保留一种登录方式，无法解绑', 'conflict')
      }
      if (!isActiveAuthProvider(bound.provider)) {
        throw new DataError('该登录方式将在后续版本开放', 'not_implemented')
      }

      const challengeKey = checkAuthChallenge(bound.provider, bound.identifierHash, 'unbind', input.code, visitorId)
      consumeAuthChallenge(challengeKey, bound.provider, bound.identifierHash)

      acc.identities.splice(idx, 1)
      identityOwners.delete(identityKeyOf(bound.provider, bound.identifierHash))
      for (const [tKey, rec] of rebindTickets) {
        if (rec.visitorId === visitorId && rec.identityId === bound.id) {
          rebindTickets.delete(tKey)
        }
      }

      return buildAccountView(visitor)
    },

    updateProfile(visitorId: string, input: UpdateProfileInput): AccountView {
      settleOverdueDeletions()
      const visitor = requireRealAccountVisitor(visitorId)
      const acc = accounts.get(visitor.id)
      if (acc?.status === 'pending_deletion') {
        throw new DataError('账号正在注销冷静期，撤销注销后才能修改资料', 'forbidden')
      }
      if (typeof input !== 'object' || input === null) {
        throw new DataError('请求内容无效', 'invalid_input')
      }
      const currentSliceId = acc?.sliceId ?? null
      if ('sliceId' in input) {
        const rawSlice = (input as { sliceId?: unknown }).sliceId
        if (rawSlice !== undefined && rawSlice !== currentSliceId) {
          throw new DataError('引力号一经生成永久不可修改', 'forbidden', 'sliceId')
        }
      }

      const nowMs = now()
      let nextName: string | undefined
      if (input.name !== undefined) {
        nextName = normalizeNicknameField(input.name)
        if (nextName !== visitor.name && acc?.isRegistered) {
          const quota = computeNicknameQuota(acc, nowMs)
          if (quota.remaining <= 0) {
            throw new DataError('昵称 30 天内最多修改 2 次，请稍后再试', 'rate_limited', 'name')
          }
        }
      }

      let nextBio: string | undefined
      if (input.bio !== undefined) {
        nextBio = normalizeBioField(input.bio, true)
      }

      let nextAvatarUrl: string | null | undefined
      if (input.avatarUrl !== undefined) {
        if (input.avatarUrl !== null && !isAvatarUrl(input.avatarUrl)) {
          throw new DataError('头像地址无效，请重新上传', 'invalid_input', 'avatar')
        }
        nextAvatarUrl = input.avatarUrl
      }

      let nextAvatarSeed: string | undefined
      if (input.avatarSeed !== undefined) {
        if (typeof input.avatarSeed !== 'string' || !AVATAR_SEED_SAFE.test(input.avatarSeed)) {
          throw new DataError('头像地址无效，请重新上传', 'invalid_input', 'avatar')
        }
        nextAvatarSeed = input.avatarSeed
      }

      const state = ensureAccountState(visitor)
      if (nextName !== undefined && nextName !== visitor.name) {
        visitor.name = nextName
        if (state.isRegistered) {
          state.nicknameChangedAt.push(new Date(nowMs).toISOString())
        }
      }
      if (nextBio !== undefined) {
        state.bio = nextBio
      }
      if (nextAvatarUrl !== undefined) {
        state.avatarUrl = nextAvatarUrl
      }
      if (nextAvatarSeed !== undefined) {
        visitor.avatarSeed = nextAvatarSeed
      }

      return buildAccountView(visitor)
    },

    checkSliceIdAvailability(sliceId: string): SliceIdCheckResult {
      settleOverdueDeletions()
      const info = inspectSliceId(sliceId)
      const available = info.valid && !sliceIdOwners.has(info.normalized)
      return { ...info, available }
    },

    adminAssignSliceId(input: AdminAssignSliceIdInput): AccountView {
      settleOverdueDeletions()
      if (typeof input !== 'object' || input === null) {
        throw new DataError('请求内容无效', 'invalid_input')
      }
      const visitor =
        typeof input.targetVisitorId === 'string' ? visitors.get(input.targetVisitorId) : undefined
      if (!visitor || visitor.isDemo) {
        throw new DataError('目标账号不存在', 'not_found')
      }
      const acc = accounts.get(visitor.id)
      if (!acc || !acc.isRegistered) {
        throw new DataError('请先升级为正式账号', 'forbidden')
      }

      const info = inspectSliceId(input.sliceId)
      if (!info.valid) {
        throw new DataError('引力号格式无效，需为 XL 或 GS 加 8 位数字', 'invalid_input', 'sliceId')
      }
      const existingOwner = sliceIdOwners.get(info.normalized)
      if (existingOwner && existingOwner !== visitor.id) {
        throw new DataError('该引力号已被占用', 'conflict', 'sliceId')
      }

      if (acc.sliceId && acc.sliceId !== info.normalized && sliceIdOwners.get(acc.sliceId) === visitor.id) {
        sliceIdOwners.delete(acc.sliceId)
      }
      acc.sliceId = info.normalized
      sliceIdOwners.set(info.normalized, visitor.id)
      return buildAccountView(visitor)
    },

    requestAccountDeletion(visitorId: string, input: RequestAccountDeletionInput): AccountView {
      expireOverdue()
      const visitor = requireRealAccountVisitor(visitorId)
      const acc = accounts.get(visitor.id)
      if (!acc || !acc.isRegistered) {
        throw new DataError('当前为游客身份，无需注销正式账号', 'invalid_input')
      }
      if (acc.status === 'pending_deletion') {
        throw new DataError('账号已处于注销冷静期', 'conflict')
      }
      if (typeof input !== 'object' || input === null) {
        throw new DataError('请求内容无效', 'invalid_input')
      }
      if (input.reason !== undefined) {
        if (typeof input.reason !== 'string') {
          throw new DataError('请求内容无效', 'invalid_input')
        }
        const reasonProblem = lengthProblem(input.reason, REPORT_REASON_MAX, '注销原因')
        if (reasonProblem) throw new DataError(reasonProblem, 'invalid_input')
      }

      const bound = acc.identities.find((item) => item.id === input.identityId)
      if (!bound) {
        throw new DataError('未找到对应的绑定方式', 'not_found')
      }
      if (!isActiveAuthProvider(bound.provider)) {
        throw new DataError('该登录方式将在后续版本开放', 'not_implemented')
      }

      const challengeKey = checkAuthChallenge(
        bound.provider,
        bound.identifierHash,
        'delete_account',
        input.code,
        visitorId,
      )
      consumeAuthChallenge(challengeKey, bound.provider, bound.identifierHash)

      const nowMs = now()
      const nowIso = new Date(nowMs).toISOString()
      for (const signal of signals.values()) {
        if (signal.visitorId === visitorId && signal.status === 'active') {
          signal.status = 'collapsed'
          signal.endedAt = nowIso
        }
      }

      acc.status = 'pending_deletion'
      acc.deletionRequestedAt = nowIso
      acc.deletionScheduledAt = new Date(nowMs + ACCOUNT_DELETION_COOLING_MS).toISOString()
      pendingDeletionIds.add(visitorId)

      return buildAccountView(visitor)
    },

    cancelAccountDeletion(visitorId: string): AccountView {
      settleOverdueDeletions()
      const visitor = requireRealAccountVisitor(visitorId)
      const acc = accounts.get(visitor.id)
      if (!acc || !acc.isRegistered || acc.status !== 'pending_deletion') {
        throw new DataError('当前账号不在注销冷静期', 'conflict')
      }
      acc.status = 'active'
      acc.deletionRequestedAt = null
      acc.deletionScheduledAt = null
      pendingDeletionIds.delete(visitorId)
      return buildAccountView(visitor)
    },

    setPassword(visitorId: string, input: SetPasswordInput): AccountView {
      settleOverdueDeletions()
      const visitor = requireRealAccountVisitor(visitorId)
      const acc = accounts.get(visitor.id)
      if (!acc || !acc.isRegistered) {
        throw new DataError('请先升级为正式账号', 'forbidden')
      }
      if (acc.status === 'pending_deletion') {
        throw new DataError('账号正在注销冷静期，撤销注销后才能修改密码', 'forbidden')
      }
      if (typeof input !== 'object' || input === null) {
        throw new DataError('请求内容无效', 'invalid_input')
      }
      // 先校验密码规则，不扣验证码次数
      validatePassword(input.password, acc.sliceId)
      const bound =
        typeof input.identityId === 'string' ? acc.identities.find((item) => item.id === input.identityId) : undefined
      if (!bound) {
        throw new DataError('未找到对应的绑定方式', 'not_found')
      }
      if (!isActiveAuthProvider(bound.provider)) {
        throw new DataError('该登录方式将在后续版本开放', 'not_implemented')
      }
      const challengeKey = checkAuthChallenge(
        bound.provider,
        bound.identifierHash,
        'set_password',
        input.code,
        visitorId,
      )
      const passwordHash = hashPassword(input.password)
      consumeAuthChallenge(challengeKey, bound.provider, bound.identifierHash)

      acc.passwordHash = passwordHash
      acc.passwordUpdatedAt = iso()
      // 改密后作废全部未用的第二步票据，并清零该引力号的失败计数
      revokePasswordLoginTickets(acc.id)
      if (acc.sliceId) passwordLoginFailures.delete(acc.sliceId)
      return buildAccountView(visitor)
    },

    startPasswordLogin(input: StartPasswordLoginInput): StartPasswordLoginResult {
      settleOverdueDeletions()
      if (typeof input !== 'object' || input === null) {
        throw new DataError('请求内容无效', 'invalid_input')
      }
      const sliceId = normalizeSliceId(typeof input.sliceId === 'string' ? input.sliceId : '')
      if (!isValidSliceId(sliceId)) {
        throw new DataError('引力号格式无效，需为 XL 或 GS 加 8 位数字', 'invalid_input', 'sliceId')
      }
      const nowMs = now()
      const failures = recentPasswordFailures(sliceId, nowMs)
      if (failures.length >= PASSWORD_LOGIN_MAX_FAILURES) {
        throw new DataError('密码错误次数过多，请 15 分钟后再试，或改用验证码登录', 'rate_limited', 'password')
      }

      const password = typeof input.password === 'string' ? input.password : ''
      const ownerId = sliceIdOwners.get(sliceId)
      const acc = ownerId !== undefined ? accounts.get(ownerId) : undefined
      const visitor = acc ? visitors.get(acc.id) : undefined
      const candidate =
        acc && acc.isRegistered && acc.sliceId === sliceId && visitor && !visitor.isDemo && acc.passwordHash !== null
          ? acc
          : undefined
      // 无账号 / 已注销 / 未设密码也跑一次等价耗时的比对，防按耗时枚举
      let matched = false
      if (candidate && candidate.passwordHash !== null) {
        matched = verifyPassword(password, candidate.passwordHash)
      } else {
        verifyPassword(password, placeholderPasswordHash())
      }
      if (!candidate || !matched) {
        failures.push(nowMs)
        passwordLoginFailures.set(sliceId, failures)
        throw new DataError('引力号或密码错误', 'unauthorized', 'password')
      }

      passwordLoginFailures.delete(sliceId)
      // 同一账号只保留最新一张票据
      revokePasswordLoginTickets(candidate.id)
      const loginTicket = newId()
      const expiresAtMs = nowMs + PASSWORD_LOGIN_TICKET_TTL_MS
      passwordLoginTickets.set(loginTicket, { ticket: loginTicket, visitorId: candidate.id, expiresAtMs })
      return {
        loginTicket,
        ticketExpiresAt: new Date(expiresAtMs).toISOString(),
        identities: candidate.identities.map((item) => ({
          id: item.id,
          provider: item.provider,
          maskedIdentifier: item.maskedIdentifier,
          verifiedAt: item.verifiedAt,
        })),
      }
    },

    completePasswordLogin(input: CompletePasswordLoginInput): AuthenticateResult {
      expireOverdue()
      if (typeof input !== 'object' || input === null) {
        throw new DataError('请求内容无效', 'invalid_input')
      }
      const { ticket, account } = requirePasswordLoginTicket(input.loginTicket)
      const bound =
        typeof input.identityId === 'string' && input.identityId
          ? account.identities.find((item) => item.id === input.identityId)
          : undefined
      if (!bound) {
        throw new DataError(PASSWORD_LOGIN_EXPIRED, 'unauthorized')
      }
      const boundProvider = bound.provider
      if (!isActiveAuthProvider(boundProvider)) {
        throw new DataError('该登录方式将在后续版本开放', 'not_implemented')
      }
      // 输错计入该验证码 5 次上限，票据不作废
      const challengeKey = checkAuthChallenge(
        boundProvider,
        bound.identifierHash,
        'password_login',
        input.code,
        account.id,
      )
      return loginExistingAccount(
        account,
        { guestVisitorId: input.guestVisitorId, mergeGuestData: input.mergeGuestData },
        () => {
          consumeAuthChallenge(challengeKey, boundProvider, bound.identifierHash)
          passwordLoginTickets.delete(ticket.ticket)
        },
      )
    },

    getUserProfile(viewerId: string, handle: string): UserProfileView | null {
      requirePostVisitor(viewerId)
      const target = resolveProfileTarget(handle)
      if (!target || isBlocked(viewerId, target.id)) return null
      const acc = accounts.get(target.id)
      const isRegistered = acc?.isRegistered === true
      const isMe = target.id === viewerId
      const followListsHidden = !isMe && (privacySettings.get(target.id)?.hideFollowLists === true)
      let postCount = 0
      for (const post of posts.values()) {
        if (post.authorId === target.id && canSeePost(post, viewerId)) postCount += 1
      }
      return {
        visitor: publicOf(target),
        sliceId: isRegistered ? (acc?.sliceId ?? null) : null,
        bio: acc?.bio ?? '',
        isRegistered,
        isMe,
        isDemo: target.isDemo,
        followListsHidden,
        counts: computeSocialCounts(viewerId, target.id),
        relation: computeSocialRelation(viewerId, target.id),
        postCount,
        createdAt: target.createdAt,
      }
    },

    listUserPosts(viewerId: string, targetVisitorId: string, options: PageOptions = {}): PostPage {
      requirePostVisitor(viewerId)
      if (typeof targetVisitorId !== 'string' || !visitors.has(targetVisitorId) || isBlocked(viewerId, targetVisitorId)) {
        return { items: [], nextCursor: null }
      }
      const opts: PageOptions = typeof options === 'object' && options !== null ? options : {}
      const cursor = decodeCursor(opts.cursor)
      const limit = pageLimit(opts.limit, POSTS_PAGE_SIZE, POSTS_PAGE_SIZE)
      const visible: { post: Post; createdAtMs: number; id: string }[] = []
      for (const post of posts.values()) {
        if (post.authorId === targetVisitorId && canSeePost(post, viewerId)) {
          visible.push({ post, createdAtMs: Date.parse(post.createdAt), id: post.id })
        }
      }
      visible.sort(compareTopLevel)
      const page = pageAfter(visible, cursor, limit, compareTopLevel)
      return {
        items: page.items.map((entry) => postView(entry.post, viewerId)),
        nextCursor: page.nextCursor,
      }
    },

    followUser(viewerId: string, targetVisitorId: string): FollowMutationResult {
      requirePostVisitor(viewerId)
      if (accounts.get(viewerId)?.status === 'pending_deletion') {
        throw new DataError('账号正在注销冷静期，撤销注销后才能关注他人', 'forbidden')
      }
      if (targetVisitorId === viewerId) {
        throw new DataError('不能关注自己', 'forbidden')
      }
      if (typeof targetVisitorId !== 'string' || !visitors.has(targetVisitorId)) {
        throw new DataError('用户不存在', 'not_found')
      }
      if (isBlocked(viewerId, targetVisitorId)) {
        throw new DataError('暂时无法关注该用户', 'forbidden')
      }
      const key = `${viewerId}:${targetVisitorId}`
      if (!follows.has(key)) {
        const nowMs = now()
        const recent = (followRateEvents.get(viewerId) ?? []).filter((ts) => ts > nowMs - 60 * 60 * 1000 && ts <= nowMs)
        if (recent.length >= FOLLOW_HOURLY_LIMIT) {
          throw new DataError('关注操作太频繁了，稍后再试', 'rate_limited')
        }
        follows.set(key, {
          followerId: viewerId,
          followeeId: targetVisitorId,
          createdAt: new Date(nowMs).toISOString(),
        })
        recent.push(nowMs)
        followRateEvents.set(viewerId, recent)
        // 新建关注边才通知；同一人对同一收件人终生一次（DATA §34.2）
        addNotification(targetVisitorId, 'follow', viewerId)
      }
      promoteTrustedDmBetween(viewerId, targetVisitorId)
      return {
        targetVisitorId,
        relation: computeSocialRelation(viewerId, targetVisitorId),
        viewerCounts: computeSocialCounts(viewerId, viewerId),
        targetCounts: computeSocialCounts(viewerId, targetVisitorId),
      }
    },

    unfollowUser(viewerId: string, targetVisitorId: string): FollowMutationResult {
      requirePostVisitor(viewerId)
      if (targetVisitorId === viewerId) {
        throw new DataError('不能对当前账号执行此操作', 'forbidden')
      }
      const safeTargetId = typeof targetVisitorId === 'string' ? targetVisitorId : ''
      if (safeTargetId) {
        follows.delete(`${viewerId}:${safeTargetId}`)
      }
      return {
        targetVisitorId: safeTargetId,
        relation: computeSocialRelation(viewerId, safeTargetId),
        viewerCounts: computeSocialCounts(viewerId, viewerId),
        targetCounts: computeSocialCounts(viewerId, safeTargetId),
      }
    },

    listFollows(viewerId: string, targetVisitorId: string, tab: FollowTab, options: PageOptions = {}): FollowPage {
      requirePostVisitor(viewerId)
      if (tab !== 'following' && tab !== 'followers' && tab !== 'mutual') {
        throw new DataError('无效的列表类型', 'invalid_input')
      }
      if (typeof targetVisitorId !== 'string' || !visitors.has(targetVisitorId) || isBlocked(viewerId, targetVisitorId)) {
        return { items: [], nextCursor: null, total: 0 }
      }
      if (targetVisitorId !== viewerId && privacySettings.get(targetVisitorId)?.hideFollowLists === true) {
        return { items: [], nextCursor: null, total: 0, hidden: true }
      }
      const opts: PageOptions = typeof options === 'object' && options !== null ? options : {}
      const cursor = decodeCursor(opts.cursor)
      const limit = pageLimit(opts.limit, FOLLOWS_PAGE_SIZE, FOLLOWS_LIMIT_MAX)
      const all = collectFollowPeers(viewerId, targetVisitorId, tab)
      all.sort(compareTopLevel)
      const page = pageAfter(all, cursor, limit, compareTopLevel)
      const items: FollowItemView[] = page.items.map((entry) => {
        const acc = accounts.get(entry.peer.id)
        return {
          user: publicOf(entry.peer),
          bio: acc?.bio ?? '',
          isRegistered: acc?.isRegistered === true,
          followedAt: entry.followedAt,
          relation: computeSocialRelation(viewerId, entry.peer.id),
        }
      })
      return { items, nextCursor: page.nextCursor, total: all.length }
    },

    getSocialCounts(viewerId: string, targetVisitorId?: string): SocialCounts {
      requirePostVisitor(viewerId)
      const targetId = targetVisitorId === undefined ? viewerId : targetVisitorId
      if (typeof targetId !== 'string') {
        return { followingCount: 0, followerCount: 0, mutualCount: 0 }
      }
      return computeSocialCounts(viewerId, targetId)
    },

    getSocialRelations(viewerId: string, targetVisitorIds: string[]): Record<string, SocialRelation> {
      requirePostVisitor(viewerId)
      const result: Record<string, SocialRelation> = {}
      if (!Array.isArray(targetVisitorIds)) return result
      const seen = new Set<string>()
      for (const rawId of targetVisitorIds) {
        if (typeof rawId !== 'string' || rawId === '' || seen.has(rawId)) continue
        seen.add(rawId)
        if (seen.size > FOLLOWS_LIMIT_MAX) break
        result[rawId] = computeSocialRelation(viewerId, rawId)
      }
      return result
    },

    listNotifications(viewerId: string, filter: NotificationFilter, options: PageOptions = {}): NotificationPage {
      requirePostVisitor(viewerId)
      const kinds = requireNotificationFilter(filter)
      const opts: PageOptions = typeof options === 'object' && options !== null ? options : {}
      const cursor = decodeCursor(opts.cursor)
      const limit = notificationPageLimit(opts.limit)
      const settings = settingsOf(viewerId)
      const entries: { record: NotificationRecord; actorIds: string[]; createdAtMs: number; id: string }[] = []
      for (const record of notifications.get(viewerId)?.values() ?? []) {
        if (!kinds.includes(record.kind)) continue
        const actorIds = visibleNotificationActors(record, viewerId)
        if (actorIds === null) continue
        // 排序键是 updatedAt（DESC, id ASC），借评论分页的游标工具：createdAtMs 位放 updatedAtMs
        entries.push({ record, actorIds, createdAtMs: record.updatedAtMs, id: record.id })
      }
      entries.sort(compareTopLevel)
      const page = pageAfter(entries, cursor, limit, compareTopLevel)
      return {
        items: page.items.map((entry) => notificationView(entry.record, viewerId, entry.actorIds, settings)),
        nextCursor: page.nextCursor,
      }
    },

    getNotificationUnread(viewerId: string): NotificationUnread {
      requirePostVisitor(viewerId)
      return computeNotificationUnread(viewerId)
    },

    markNotificationsRead(viewerId: string, filter: NotificationFilter): NotificationUnread {
      requirePostVisitor(viewerId)
      const kinds = requireNotificationFilter(filter)
      for (const record of notifications.get(viewerId)?.values() ?? []) {
        if (record.read || !kinds.includes(record.kind)) continue
        if (visibleNotificationActors(record, viewerId) === null) continue
        record.read = true
      }
      return computeNotificationUnread(viewerId)
    },

    getNotificationSettings(viewerId: string): NotificationSettings {
      requirePostVisitor(viewerId)
      return settingsOf(viewerId)
    },

    setNotificationSettings(viewerId: string, patch: Partial<NotificationSettings>): NotificationSettings {
      requirePostVisitor(viewerId)
      if (typeof patch !== 'object' || patch === null || Array.isArray(patch)) {
        throw new DataError(NOTIFICATION_SETTINGS_INVALID, 'invalid_input')
      }
      const entries = Object.entries(patch as Record<string, unknown>)
      for (const [key, value] of entries) {
        if (!(NOTIFICATION_GROUPS as readonly string[]).includes(key) || typeof value !== 'boolean') {
          throw new DataError(NOTIFICATION_SETTINGS_INVALID, 'invalid_input')
        }
      }
      const next = settingsOf(viewerId)
      for (const [key, value] of entries) next[key as NotificationGroup] = value as boolean
      notificationSettings.set(viewerId, next)
      return { ...next }
    },

    getCommentContext(viewerId: string, commentId: string): CommentContext | null {
      requirePostVisitor(viewerId)
      const target = typeof commentId === 'string' ? comments.get(commentId) : undefined
      // 不存在与不可见（帖子不可见、拉黑、举报隐藏）不区分，一律 null，不泄露原因
      if (!target || !canSeeComment(target, viewerId)) return null
      const top = target.parentId === null ? target : comments.get(target.parentId)
      if (!top || !canSeeComment(top, viewerId)) return null
      // 回复口径与 listComments 一致：同帖、挂在这条一级评论下、对查看者可见
      const replies: Comment[] = []
      for (const comment of comments.values()) {
        if (comment.parentId === top.id && comment.postId === top.postId && commentVisibleOnVisiblePost(comment, viewerId)) {
          replies.push(comment)
        }
      }
      replies.sort(compareReply)
      const preview = replies.slice(0, COMMENT_REPLIES_PREVIEW)
      if (target.parentId !== null && !preview.some((reply) => reply.id === target.id)) {
        preview.push(target)
        preview.sort(compareReply)
      }
      return {
        postId: top.postId,
        targetId: target.id,
        thread: {
          comment: commentView(top, viewerId),
          replies: preview.map((reply) => commentView(reply, viewerId)),
          replyCount: replies.length,
        },
      }
    },

    getDirectPeerState(viewerId: string, targetVisitorId: string): DirectPeerState {
      requirePostVisitor(viewerId)
      const check = resolveDirectPeerCheck(viewerId, targetVisitorId)
      if (!check.ok) {
        return {
          peer: check.peer ? publicOf(check.peer) : null,
          conversation: null,
          mode: check.mode,
          maxLength: 0,
          reason: check.reason,
        }
      }
      const { peer, conv } = check
      const peerView = publicOf(peer)
      const visible = conv ? visibleMessagesFor(conv, viewerId) : []
      const conversation = conv && visible.length > 0 ? toDmConversationView(conv, viewerId, visible) : null
      if (isDirectTrusted(viewerId, peer.id) || conv?.status === 'normal') {
        return { peer: peerView, conversation, mode: 'normal', maxLength: DM_TEXT_MAX, reason: null }
      }
      if (conv && conv.status === 'request') {
        if (conv.requestInitiatorId === viewerId) {
          return {
            peer: peerView,
            conversation,
            mode: 'pending_sent',
            maxLength: 0,
            reason: '对方回复后才能继续发送',
          }
        }
        return { peer: peerView, conversation, mode: 'normal', maxLength: DM_TEXT_MAX, reason: null }
      }
      const policy = dmPolicies.get(peer.id) ?? 'everyone'
      if (policy === 'none') {
        return {
          peer: peerView,
          conversation: null,
          mode: 'blocked_by_policy',
          maxLength: 0,
          reason: '对方已关闭消息请求',
        }
      }
      if (policy === 'following' && !follows.has(`${peer.id}:${viewerId}`)) {
        return {
          peer: peerView,
          conversation: null,
          mode: 'blocked_by_policy',
          maxLength: 0,
          reason: '对方仅接收关注的人发来的消息请求',
        }
      }
      return { peer: peerView, conversation: null, mode: 'request', maxLength: DM_REQUEST_TEXT_MAX, reason: null }
    },

    listDirectConversations(viewerId: string, box: DmBox, options: PageOptions = {}): DirectConversationPage {
      requirePostVisitor(viewerId)
      if (box !== 'inbox' && box !== 'requests') {
        throw new DataError('无效的私信列表类型', 'invalid_input')
      }
      const opts: PageOptions = typeof options === 'object' && options !== null ? options : {}
      const cursor = decodeCursor(opts.cursor)
      const limit = dmPageLimit(opts.limit, DM_CONVERSATIONS_PAGE_SIZE, DM_CONVERSATIONS_LIMIT_MAX)
      if (!isActiveFormalAccount(viewerId)) {
        return { items: [], nextCursor: null }
      }
      const entries: {
        conv: DirectConversationRecord
        visible: DirectMessageRecord[]
        createdAtMs: number
        id: string
      }[] = []
      for (const conv of dmConversations.values()) {
        const parts = conversationVisibleParts(conv, viewerId)
        if (!parts || parts.box !== box) continue
        entries.push({ conv, visible: parts.visible, createdAtMs: conv.updatedAtMs, id: conv.id })
      }
      entries.sort(compareTopLevel)
      const page = pageAfter(entries, cursor, limit, compareTopLevel)
      return {
        items: page.items.map((entry) => toDmConversationView(entry.conv, viewerId, entry.visible)),
        nextCursor: page.nextCursor,
      }
    },

    getDirectConversation(viewerId: string, conversationId: string): DirectConversationView | null {
      requirePostVisitor(viewerId)
      const conv = typeof conversationId === 'string' ? dmConversations.get(conversationId) : undefined
      if (!conv || (conv.aId !== viewerId && conv.bId !== viewerId)) return null
      if (isBlocked(conv.aId, conv.bId) || !isActiveFormalAccount(conv.aId) || !isActiveFormalAccount(conv.bId)) {
        return null
      }
      const visible = visibleMessagesFor(conv, viewerId)
      if (visible.length === 0) return null
      return toDmConversationView(conv, viewerId, visible)
    },

    listDirectMessages(viewerId: string, conversationId: string, options: PageOptions = {}): DirectMessagePage {
      requirePostVisitor(viewerId)
      const conv = requireDmConversation(viewerId, conversationId, '私信会话不存在')
      const opts: PageOptions = typeof options === 'object' && options !== null ? options : {}
      const cursor = decodeCursor(opts.cursor)
      const limit = dmPageLimit(opts.limit, DM_MESSAGES_PAGE_SIZE, DM_MESSAGES_LIMIT_MAX)
      const visible = visibleMessagesFor(conv, viewerId)
      if (visible.length === 0) return { items: [], nextCursor: null }
      let pool = visible
      if (cursor) {
        const idx = visible.findIndex((msg) => msg.id === cursor.id && msg.createdAtMs === cursor.ms)
        if (idx !== -1) {
          pool = visible.slice(0, idx)
        } else {
          pool = visible.filter(
            (msg) => msg.createdAtMs < cursor.ms || (msg.createdAtMs === cursor.ms && msg.id < cursor.id),
          )
        }
      }
      if (pool.length === 0) return { items: [], nextCursor: null }
      const start = Math.max(0, pool.length - limit)
      const slice = pool.slice(start)
      const first = slice[0]
      return {
        items: slice.map((msg) => toDmMessageView(conv.id, msg)),
        nextCursor: start > 0 && first ? encodeCursor({ createdAtMs: first.createdAtMs, id: first.id }) : null,
      }
    },

    sendDirectMessage(viewerId: string, targetVisitorId: string, text: string): SendDirectMessageResult {
      requirePostVisitor(viewerId)
      const check = resolveDirectPeerCheck(viewerId, targetVisitorId)
      if (!check.ok) {
        throw new DataError(check.reason, check.code)
      }
      const { peer } = check
      let conv = check.conv
      const trusted = isDirectTrusted(viewerId, peer.id)
      const isNewRequest = !trusted && (!conv || conv.status === 'request')

      if (conv && conv.status === 'request' && !trusted && conv.requestInitiatorId === viewerId) {
        throw new DataError('对方回复后才能继续发送', 'conflict')
      }

      const isRequestSend = isNewRequest && !conv
      const nowMs = now()
      const nowIso = new Date(nowMs).toISOString()

      if (isRequestSend) {
        const policy = dmPolicies.get(peer.id) ?? 'everyone'
        if (policy === 'none') {
          throw new DataError('对方已关闭消息请求', 'forbidden')
        }
        if (policy === 'following' && !follows.has(`${peer.id}:${viewerId}`)) {
          throw new DataError('对方仅接收关注的人发来的消息请求', 'forbidden')
        }
        const recentReqs = (dmRequestEvents.get(viewerId) ?? []).filter(
          (entry) => entry.atMs > nowMs - DM_REQUEST_WINDOW_MS && entry.atMs <= nowMs,
        )
        const distinctTargets = new Set(recentReqs.map((entry) => entry.targetId))
        if (!distinctTargets.has(peer.id) && distinctTargets.size >= DM_REQUEST_DAILY_PEERS_MAX) {
          throw new DataError('今日向陌生人发送的消息请求已达上限，请明天再试', 'rate_limited')
        }
        const normalized = normalizeDmText(text)
        if (normalized.length === 0) {
          throw new DataError('私信内容不能为空', 'invalid_input')
        }
        if (normalized.length > DM_REQUEST_TEXT_MAX) {
          throw new DataError(`消息请求最多 ${DM_REQUEST_TEXT_MAX} 字`, 'invalid_input')
        }
        if (containsSensitive(sensitiveText(normalized.text))) {
          throw new DataError('内容包含不合适词句，请修改后再试', 'invalid_input')
        }
        if (containsLinkOrContact(normalized.text)) {
          throw new DataError('消息请求不能包含链接或联系方式', 'invalid_input')
        }
        const [aId, bId] = orderedPair(viewerId, peer.id)
        const msg: DirectMessageRecord = {
          id: newId(),
          senderId: viewerId,
          text: normalized.text,
          createdAt: nowIso,
          createdAtMs: nowMs,
          isRequest: true,
          seq: ++dmSeq,
        }
        conv = {
          id: newId(),
          aId,
          bId,
          status: 'request',
          requestInitiatorId: viewerId,
          ignoredByRecipientAt: null,
          deletedBeforeA: null,
          deletedBeforeAMs: null,
          deletedBeforeASeq: 0,
          deletedBeforeB: null,
          deletedBeforeBMs: null,
          deletedBeforeBSeq: 0,
          readAtA: aId === viewerId ? nowIso : null,
          readAtAMs: aId === viewerId ? nowMs : null,
          readAtASeq: aId === viewerId ? msg.seq : 0,
          readAtB: bId === viewerId ? nowIso : null,
          readAtBMs: bId === viewerId ? nowMs : null,
          readAtBSeq: bId === viewerId ? msg.seq : 0,
          createdAt: nowIso,
          updatedAt: nowIso,
          updatedAtMs: nowMs,
          messages: [msg],
        }
        dmConversations.set(conv.id, conv)
        dmConversationsByPair.set(pairKey(aId, bId), conv.id)
        dmMessageIndex.set(msg.id, conv.id)
        recentReqs.push({ targetId: peer.id, atMs: nowMs })
        dmRequestEvents.set(viewerId, recentReqs)
        return {
          conversation: toDmConversationView(conv, viewerId),
          message: toDmMessageView(conv.id, msg),
        }
      }

      const normalized = normalizeDmText(text)
      if (normalized.length === 0) {
        throw new DataError('私信内容不能为空', 'invalid_input')
      }
      if (normalized.length > DM_TEXT_MAX) {
        throw new DataError(`私信最多 ${DM_TEXT_MAX} 字`, 'invalid_input')
      }
      if (containsSensitive(sensitiveText(normalized.text))) {
        throw new DataError('内容包含不合适词句，请修改后再试', 'invalid_input')
      }
      const recentNormal = (dmNormalRateEvents.get(viewerId) ?? []).filter(
        (ts) => ts > nowMs - DM_NORMAL_RATE_WINDOW_MS && ts <= nowMs,
      )
      if (recentNormal.length >= DM_NORMAL_RATE_MAX) {
        throw new DataError('发送太频繁，请稍后再试', 'rate_limited')
      }

      const msg: DirectMessageRecord = {
        id: newId(),
        senderId: viewerId,
        text: normalized.text,
        createdAt: nowIso,
        createdAtMs: nowMs,
        isRequest: false,
        seq: ++dmSeq,
      }
      if (!conv) {
        const [aId, bId] = orderedPair(viewerId, peer.id)
        conv = {
          id: newId(),
          aId,
          bId,
          status: 'normal',
          requestInitiatorId: null,
          ignoredByRecipientAt: null,
          deletedBeforeA: null,
          deletedBeforeAMs: null,
          deletedBeforeASeq: 0,
          deletedBeforeB: null,
          deletedBeforeBMs: null,
          deletedBeforeBSeq: 0,
          readAtA: aId === viewerId ? nowIso : null,
          readAtAMs: aId === viewerId ? nowMs : null,
          readAtASeq: aId === viewerId ? msg.seq : 0,
          readAtB: bId === viewerId ? nowIso : null,
          readAtBMs: bId === viewerId ? nowMs : null,
          readAtBSeq: bId === viewerId ? msg.seq : 0,
          createdAt: nowIso,
          updatedAt: nowIso,
          updatedAtMs: nowMs,
          messages: [msg],
        }
        dmConversations.set(conv.id, conv)
        dmConversationsByPair.set(pairKey(aId, bId), conv.id)
      } else {
        if (conv.status === 'request') {
          conv.status = 'normal'
          conv.ignoredByRecipientAt = null
        }
        conv.messages.push(msg)
        if (nowMs >= conv.updatedAtMs) {
          conv.updatedAt = nowIso
          conv.updatedAtMs = nowMs
        }
        setReadCursorFor(conv, viewerId, nowIso, nowMs, msg.seq)
      }
      dmMessageIndex.set(msg.id, conv.id)
      recentNormal.push(nowMs)
      dmNormalRateEvents.set(viewerId, recentNormal)

      return {
        conversation: toDmConversationView(conv, viewerId),
        message: toDmMessageView(conv.id, msg),
      }
    },

    markDirectConversationRead(viewerId: string, conversationId: string): DmUnread {
      requirePostVisitor(viewerId)
      const conv = requireDmConversation(viewerId, conversationId, '私信会话不存在')
      const visible = visibleMessagesFor(conv, viewerId)
      if (visible.length === 0) {
        throw new DataError('私信会话不存在', 'not_found')
      }
      const nowMs = now()
      const latestMsg = visible[visible.length - 1]!
      const targetMs = Math.max(nowMs, latestMsg.createdAtMs)
      const targetIso = targetMs === nowMs ? new Date(nowMs).toISOString() : latestMsg.createdAt
      const targetSeq = Math.max(dmSeq, latestMsg.seq)
      setReadCursorFor(conv, viewerId, targetIso, targetMs, targetSeq)
      return computeDmUnread(viewerId)
    },

    ignoreDirectRequest(viewerId: string, conversationId: string): void {
      requirePostVisitor(viewerId)
      const conv = requireDmConversation(viewerId, conversationId, '消息请求不存在')
      const visible = visibleMessagesFor(conv, viewerId)
      if (visible.length === 0) {
        throw new DataError('消息请求不存在', 'not_found')
      }
      if (conv.status !== 'request' || conv.requestInitiatorId === viewerId) {
        throw new DataError('当前会话不能忽略', 'conflict')
      }
      const nowMs = now()
      const latestMsg = visible[visible.length - 1]!
      const targetMs = Math.max(nowMs, latestMsg.createdAtMs)
      const targetIso = targetMs === nowMs ? new Date(nowMs).toISOString() : latestMsg.createdAt
      const targetSeq = Math.max(dmSeq, latestMsg.seq)
      if (conv.ignoredByRecipientAt === null) {
        conv.ignoredByRecipientAt = new Date(nowMs).toISOString()
      }
      setReadCursorFor(conv, viewerId, targetIso, targetMs, targetSeq)
    },

    deleteDirectConversation(viewerId: string, conversationId: string): void {
      requirePostVisitor(viewerId)
      const conv = requireDmConversation(viewerId, conversationId, '私信会话不存在')
      const visible = visibleMessagesFor(conv, viewerId)
      if (visible.length === 0) return
      const nowMs = now()
      const latestMsg = visible[visible.length - 1]!
      const targetMs = Math.max(nowMs, latestMsg.createdAtMs)
      const targetIso = targetMs === nowMs ? new Date(nowMs).toISOString() : latestMsg.createdAt
      const targetSeq = Math.max(dmSeq, latestMsg.seq)
      setDeletedCursorFor(conv, viewerId, targetIso, targetMs, targetSeq)
      setReadCursorFor(conv, viewerId, targetIso, targetMs, targetSeq)
      if (conv.status === 'request' && conv.requestInitiatorId !== viewerId) {
        conv.ignoredByRecipientAt = targetIso
      }
    },

    getDmUnread(viewerId: string): DmUnread {
      requirePostVisitor(viewerId)
      return computeDmUnread(viewerId)
    },

    getDmRequestPolicy(viewerId: string): DmRequestPolicy {
      requirePostVisitor(viewerId)
      return dmPolicies.get(viewerId) ?? 'everyone'
    },

    setDmRequestPolicy(viewerId: string, policy: DmRequestPolicy): DmRequestPolicy {
      requirePostVisitor(viewerId)
      const viewer = visitors.get(viewerId)
      const acc = accounts.get(viewerId)
      if (!viewer || viewer.isDemo || !acc?.isRegistered) {
        throw new DataError('升级正式账号后才能设置私信权限', 'forbidden')
      }
      if (acc.status !== 'active' || !acc.sliceId) {
        throw new DataError('账号正在注销冷静期，撤销注销后才能修改设置', 'forbidden')
      }
      if (policy !== 'everyone' && policy !== 'following' && policy !== 'none') {
        throw new DataError('无效的私信请求策略', 'invalid_input')
      }
      dmPolicies.set(viewerId, policy)
      return policy
    },

    unblock(visitorId: string, targetVisitorId: string): void {
      requirePostVisitor(visitorId)
      if (typeof targetVisitorId !== 'string' || targetVisitorId.trim() === '') {
        throw new DataError('用户标识有误', 'invalid_input')
      }
      blocks.delete(`${visitorId}:${targetVisitorId}`)
    },

    listBlockedUsers(viewerId: string, options: PageOptions = {}): BlockedUserPage {
      requirePostVisitor(viewerId)
      const opts: PageOptions = typeof options === 'object' && options !== null ? options : {}
      const cursor = decodeCursor(opts.cursor)
      const limit = pageLimit(opts.limit, BLOCKED_USERS_PAGE_SIZE, BLOCKED_USERS_LIMIT_MAX)
      const entries: { record: Block; createdAtMs: number; id: string }[] = []
      for (const record of blocks.values()) {
        if (record.blockerId !== viewerId) continue
        const ms = Date.parse(record.createdAt)
        entries.push({ record, createdAtMs: Number.isNaN(ms) ? 0 : ms, id: record.blockedId })
      }
      entries.sort(compareTopLevel)
      const page = pageAfter(entries, cursor, limit, compareTopLevel)
      return {
        items: page.items.map(({ record }) => {
          const peer = visitors.get(record.blockedId)
          const acc = peer ? accounts.get(peer.id) : undefined
          return {
            user: peer ? publicOf(peer) : fallbackPublic(record.blockedId),
            bio: acc?.bio ?? '',
            isRegistered: acc?.isRegistered === true,
            blockedAt: record.createdAt,
          }
        }),
        nextCursor: page.nextCursor,
        total: entries.length,
      }
    },

    getPrivacySettings(viewerId: string): PrivacySettings {
      requirePostVisitor(viewerId)
      return privacySettingsOf(viewerId)
    },

    setPrivacySettings(viewerId: string, patch: PrivacySettingsPatch): PrivacySettings {
      requirePostVisitor(viewerId)
      const viewer = visitors.get(viewerId)
      if (!viewer || viewer.isDemo) {
        throw new DataError('演示账号不能修改隐私设置', 'forbidden')
      }
      if (accounts.get(viewerId)?.status === 'pending_deletion') {
        throw new DataError('账号正在注销冷静期，撤销注销后才能修改设置', 'forbidden')
      }
      if (typeof patch !== 'object' || patch === null || Array.isArray(patch)) {
        throw new DataError('无效的隐私设置', 'invalid_input')
      }
      const entries = Object.entries(patch as Record<string, unknown>)
      for (const [key, value] of entries) {
        if (!(PRIVACY_SETTING_KEYS as readonly string[]).includes(key) || typeof value !== 'boolean') {
          throw new DataError('无效的隐私设置', 'invalid_input')
        }
      }
      const next = privacySettingsOf(viewerId)
      for (const [key, value] of entries) {
        next[key as keyof PrivacySettings] = value as boolean
      }
      privacySettings.set(viewerId, next)
      return { ...next }
    },

    searchUsers(viewerId: string, query: string, options: PageOptions = {}): UserSearchPage {
      requirePostVisitor(viewerId)
      if (typeof query !== 'string') {
        throw new DataError('请输入昵称或引力号', 'invalid_input')
      }
      const cleaned = query.replace(STRIPPED_CHARS, '').replace(/\s+/g, ' ').trim()
      if (cleaned === '' || bareText(cleaned).trim() === '') {
        throw new DataError('请输入昵称或引力号', 'invalid_input')
      }
      if ([...cleaned].length > USER_SEARCH_QUERY_MAX) {
        throw new DataError(`搜索词最多 ${USER_SEARCH_QUERY_MAX} 字`, 'invalid_input')
      }
      const opts: PageOptions = typeof options === 'object' && options !== null ? options : {}
      const cursor = decodeUserSearchCursor(opts.cursor)
      const limit = pageLimit(opts.limit, USER_SEARCH_PAGE_SIZE, USER_SEARCH_LIMIT_MAX)

      const nowMs = now()
      const recent = (userSearchRateEvents.get(viewerId) ?? []).filter(
        (ts) => ts > nowMs - USER_SEARCH_WINDOW_MS && ts <= nowMs,
      )
      if (recent.length >= USER_SEARCH_MINUTE_LIMIT) {
        throw new DataError('搜索太频繁了，稍后再试', 'rate_limited')
      }
      recent.push(nowMs)
      userSearchRateEvents.set(viewerId, recent)

      const candidates: UserSearchCandidate[] = []
      if (SLICE_ID_SEARCH_RE.test(cleaned)) {
        const upper = normalizeSliceId(cleaned)
        const ownerId = sliceIdOwners.get(upper)
        if (ownerId && ownerId !== viewerId && !isBlocked(viewerId, ownerId)) {
          const visitor = visitors.get(ownerId)
          const acc = accounts.get(ownerId)
          if (visitor && !visitor.isDemo && acc?.isRegistered && acc.status === 'active' && acc.sliceId === upper) {
            const parsedMs = Date.parse(visitor.createdAt)
            candidates.push({
              visitor,
              acc,
              rank: 0,
              demoRank: 0,
              regRank: 0,
              createdAtMs: Number.isNaN(parsedMs) ? 0 : parsedMs,
              id: visitor.id,
            })
          }
        }
      } else {
        const needle = cleaned.toLowerCase()
        for (const visitor of visitors.values()) {
          if (visitor.id === viewerId || isBlocked(viewerId, visitor.id)) continue
          const acc = accounts.get(visitor.id)
          if (acc && acc.status !== 'guest' && acc.status !== 'active') continue
          if (privacySettings.get(visitor.id)?.hideFromNicknameSearch === true) continue
          const lowerName = visitor.name.toLowerCase()
          let rank: 0 | 1 | 2
          if (lowerName === needle) rank = 0
          else if (lowerName.startsWith(needle)) rank = 1
          else if (lowerName.includes(needle)) rank = 2
          else continue
          const parsedMs = Date.parse(visitor.createdAt)
          candidates.push({
            visitor,
            acc,
            rank,
            demoRank: visitor.isDemo ? 1 : 0,
            regRank: acc?.isRegistered === true ? 0 : 1,
            createdAtMs: Number.isNaN(parsedMs) ? 0 : parsedMs,
            id: visitor.id,
          })
        }
        candidates.sort(compareUserSearch)
      }

      const rest = cursor ? candidates.filter((entry) => compareUserSearch(entry, cursor) > 0) : candidates
      const pageItems = rest.slice(0, limit)
      const last = pageItems[pageItems.length - 1]
      return {
        items: pageItems.map((entry) => ({
          user: publicOf(entry.visitor),
          bio: entry.acc?.bio ?? '',
          isRegistered: entry.acc?.isRegistered === true,
          relation: computeSocialRelation(viewerId, entry.visitor.id),
        })),
        nextCursor: rest.length > limit && last ? encodeUserSearchCursor(last) : null,
      }
    },

    searchPosts(viewerId: string, query: string, options: PostSearchOptions = {}): PostSearchPage {
      // ① 身份（含注销冷静期结算）
      requirePostVisitor(viewerId)
      // ② 搜索词与条件
      if (typeof query !== 'string') throw new DataError('请输入关键词', 'invalid_input')
      const normalized = normalizeSearchQuery(query)
      if (normalized === '' || bareText(normalized).trim() === '') {
        throw new DataError('请输入关键词', 'invalid_input')
      }
      if ([...normalized].length > POST_SEARCH_QUERY_MAX) {
        throw new DataError(`搜索词最多 ${POST_SEARCH_QUERY_MAX} 字`, 'invalid_input')
      }
      const opts: PostSearchOptions = typeof options === 'object' && options !== null ? options : {}
      const rawSlice: unknown = opts.slice
      if (rawSlice !== undefined && rawSlice !== null && !SLICES.some((item) => item.key === rawSlice)) {
        throw new DataError('无效的搜索条件', 'invalid_input')
      }
      const slice = (rawSlice ?? null) as SliceKey | null
      const rawSort: unknown = opts.sort
      if (rawSort !== undefined && rawSort !== 'relevance' && rawSort !== 'latest') {
        throw new DataError('无效的搜索条件', 'invalid_input')
      }
      const sort: PostSearchSort = rawSort === 'latest' ? 'latest' : 'relevance'
      const terms = searchTerms(normalized)
      if (terms.length === 0) throw new DataError('请输入关键词', 'invalid_input')
      // ③ 游标绑定查询键：换词、换切片或换排序后拿旧游标翻页一律拒绝
      const key = postSearchKeyOf(terms, slice, sort)
      const cursor = decodePostSearchCursor(opts.cursor, key)
      const limit = pageLimit(opts.limit, POST_SEARCH_PAGE_SIZE, POST_SEARCH_LIMIT_MAX)

      // ④ 频控：只有首页扣次，独立桶；以上校验失败都不扣
      if (cursor === null) {
        const nowMs = now()
        const recent = (postSearchRateEvents.get(viewerId) ?? []).filter(
          (ts) => ts > nowMs - POST_SEARCH_WINDOW_MS && ts <= nowMs,
        )
        if (recent.length >= POST_SEARCH_MINUTE_LIMIT) {
          throw new DataError('搜索太频繁了，稍后再试', 'rate_limited')
        }
        recent.push(nowMs)
        postSearchRateEvents.set(viewerId, recent)
      }

      // ⑤ 候选集 + ⑥ AND 匹配 + ⑦ 排序档位
      const entries: PostSearchEntry[] = []
      for (const post of posts.values()) {
        if (slice !== null && post.slice !== slice) continue
        if (!canSeePost(post, viewerId)) continue
        if (post.authorId !== viewerId) {
          const authorAcc = accounts.get(post.authorId)
          if (authorAcc && authorAcc.status !== 'guest' && authorAcc.status !== 'active') continue
        }
        const title = post.title ?? ''
        if (!matchesAllTerms(`${title}\n${post.text}`, terms)) continue
        let rank: 0 | 1 | 2 = 0
        if (sort === 'relevance') {
          const lowerTitle = title.replace(STRIPPED_CHARS, '').toLowerCase()
          const inTitle = terms.filter((term) => lowerTitle.includes(term)).length
          rank = inTitle === terms.length ? 0 : inTitle > 0 ? 1 : 2
        }
        const parsedMs = Date.parse(post.createdAt)
        entries.push({ post, rank, createdAtMs: Number.isNaN(parsedMs) ? 0 : parsedMs, id: post.id })
      }
      entries.sort(comparePostSearch)

      // ⑧ 分页；⑨ 无副作用（不发通知、不改可见性、不记录搜索词）
      const rest = cursor ? entries.filter((entry) => comparePostSearch(entry, cursor) > 0) : entries
      const pageItems = rest.slice(0, limit)
      const last = pageItems[pageItems.length - 1]
      return {
        items: pageItems.map((entry) => postView(entry.post, viewerId)),
        nextCursor: rest.length > limit && last ? encodePostSearchCursor(key, last) : null,
      }
    },

    exportAccounts(): StoredAccountRecord[] {
      settleOverdueDeletions()
      const exported: StoredAccountRecord[] = []
      for (const [id, acc] of accounts) {
        const visitor = visitors.get(id)
        if (!visitor || visitor.isDemo) continue
        if (!acc.isRegistered && acc.avatarUrl === null && acc.bio === '') continue
        exported.push({
          id: visitor.id,
          name: visitor.name,
          avatarSeed: visitor.avatarSeed,
          ageConfirmedAt: visitor.ageConfirmedAt,
          createdAt: visitor.createdAt,
          isRegistered: acc.isRegistered,
          status: acc.status,
          sliceId: acc.sliceId,
          avatarUrl: acc.avatarUrl,
          bio: acc.bio,
          identities: acc.identities.map((item) => ({ ...item })),
          nicknameChangedAt: [...acc.nicknameChangedAt],
          deletionRequestedAt: acc.deletionRequestedAt,
          deletionScheduledAt: acc.deletionScheduledAt,
          passwordHash: acc.isRegistered ? acc.passwordHash : null,
          passwordUpdatedAt: acc.isRegistered && acc.passwordHash !== null ? acc.passwordUpdatedAt : null,
        })
      }
      // 正式账号优先，再按 createdAt 降序，最多保留 STORED_ACCOUNTS_MAX 条
      exported.sort(
        (a, b) =>
          Number(b.isRegistered) - Number(a.isRegistered) ||
          b.createdAt.localeCompare(a.createdAt) ||
          a.id.localeCompare(b.id),
      )
      return exported.slice(0, STORED_ACCOUNTS_MAX)
    },

    importAccounts(records: StoredAccountRecord[]): number {
      settleOverdueDeletions()
      if (!Array.isArray(records)) return 0
      const nowMs = now()
      const seenIds = new Set<string>()
      let imported = 0

      for (const raw of (records as unknown[]).slice(0, ACCOUNT_RAW_SCAN_MAX)) {
        if (imported >= STORED_ACCOUNTS_MAX) break
        if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) continue
        const rec = raw as Record<string, unknown>
        if (rec.isDemo === true) continue

        const id = rec.id
        if (typeof id !== 'string' || id.length < 1 || id.length > 64 || id.startsWith('demo-') || seenIds.has(id)) {
          continue
        }
        if (visitors.get(id)?.isDemo === true) continue

        if (typeof rec.name !== 'string') continue
        const cleanName = rec.name.replace(STRIPPED_CHARS, '').replace(/\s+/g, ' ').trim()
        if (bareText(cleanName).trim() === '' || [...cleanName].length > 20) continue

        const avatarSeed = rec.avatarSeed
        if (typeof avatarSeed !== 'string' || !AVATAR_SEED_SAFE.test(avatarSeed)) continue

        const createdAt = rec.createdAt
        if (!isStrictIsoString(createdAt)) continue

        const ageConfirmedAt = rec.ageConfirmedAt
        if (ageConfirmedAt !== null && !isStrictIsoString(ageConfirmedAt)) {
          continue
        }

        const isRegistered = rec.isRegistered
        if (typeof isRegistered !== 'boolean') continue

        const status = rec.status
        if (!isRegistered) {
          if (status !== 'guest') continue
        } else if (status !== 'active' && status !== 'pending_deletion') {
          continue
        }

        const sliceId = rec.sliceId
        if (!isRegistered) {
          if (sliceId !== null) continue
        } else {
          if (!isValidSliceId(sliceId)) continue
          const currentSliceOwner = sliceIdOwners.get(sliceId)
          if (currentSliceOwner && currentSliceOwner !== id) continue
        }

        const avatarUrl = rec.avatarUrl
        if (avatarUrl !== null && !isAvatarUrl(avatarUrl)) continue

        let cleanBio: string
        try {
          cleanBio = normalizeBioField(rec.bio, false)
        } catch {
          continue
        }

        if (!Array.isArray(rec.identities)) continue
        if (!isRegistered && rec.identities.length !== 0) continue
        if (isRegistered && (rec.identities.length < 1 || rec.identities.length > 10)) continue

        const validIdentities: StoredAuthIdentity[] = []
        const seenProviders = new Set<AuthProvider>()
        const seenIdentityIds = new Set<string>()
        let identitiesOk = true

        for (const rawIdentity of rec.identities as unknown[]) {
          if (typeof rawIdentity !== 'object' || rawIdentity === null || Array.isArray(rawIdentity)) {
            identitiesOk = false
            break
          }
          const item = rawIdentity as Record<string, unknown>
          const identId = item.id
          const provider = item.provider
          const identifierHash = item.identifierHash
          const maskedIdentifier = item.maskedIdentifier
          const verifiedAt = item.verifiedAt

          if (typeof identId !== 'string' || identId.length < 1 || identId.length > 64 || seenIdentityIds.has(identId)) {
            identitiesOk = false
            break
          }
          if (typeof provider !== 'string' || !(AUTH_PROVIDERS as readonly string[]).includes(provider)) {
            identitiesOk = false
            break
          }
          const typedProvider = provider as AuthProvider
          if (seenProviders.has(typedProvider)) {
            identitiesOk = false
            break
          }
          if (typeof identifierHash !== 'string' || !SHA256_HEX_PATTERN.test(identifierHash)) {
            identitiesOk = false
            break
          }
          if (typeof maskedIdentifier !== 'string' || maskedIdentifier.length < 3 || maskedIdentifier.length > 120) {
            identitiesOk = false
            break
          }
          if (typedProvider === 'phone' && !maskedIdentifier.includes('****')) {
            identitiesOk = false
            break
          }
          if (typedProvider === 'email' && !maskedIdentifier.includes('***')) {
            identitiesOk = false
            break
          }
          if (!isStrictIsoString(verifiedAt)) {
            identitiesOk = false
            break
          }
          const currentOwner = identityOwners.get(identityKeyOf(typedProvider, identifierHash))
          if (currentOwner && currentOwner.visitorId !== id) {
            identitiesOk = false
            break
          }

          seenProviders.add(typedProvider)
          seenIdentityIds.add(identId)
          validIdentities.push({
            id: identId,
            provider: typedProvider,
            identifierHash,
            maskedIdentifier,
            verifiedAt,
          })
        }
        if (!identitiesOk) continue

        if (!Array.isArray(rec.nicknameChangedAt)) continue
        const validNicknameTimes: string[] = []
        let nicknameTimesOk = true
        for (const rawTs of (rec.nicknameChangedAt as unknown[]).slice(0, 50)) {
          if (!isStrictIsoString(rawTs)) {
            nicknameTimesOk = false
            break
          }
          validNicknameTimes.push(rawTs)
        }
        if (!nicknameTimesOk) continue

        const deletionRequestedAt = rec.deletionRequestedAt
        const deletionScheduledAt = rec.deletionScheduledAt
        if (status !== 'pending_deletion') {
          if (deletionRequestedAt !== null || deletionScheduledAt !== null) continue
        } else {
          if (!isStrictIsoString(deletionRequestedAt) || !isStrictIsoString(deletionScheduledAt)) continue
          const reqMs = Date.parse(deletionRequestedAt)
          const schedMs = Date.parse(deletionScheduledAt)
          if (schedMs < reqMs) continue
          if (schedMs <= nowMs) {
            // 已过注销结算时刻：若本机已有残留记录则彻底清掉，不导入过期账号
            if (visitors.has(id) || accounts.has(id)) {
              purgeDeletedAccount(id)
            }
            continue
          }
        }

        // 密码哈希（DATA §39.2）：缺省或格式不符一律置 null（旧记录无此键兼容）；游客不带密码；
        // 哈希合法但更新时间不是严格 ISO 时同样丢弃密码，保持 hasPassword 与 passwordUpdatedAt 成对
        let passwordHash: string | null = null
        let passwordUpdatedAt: string | null = null
        if (isRegistered && isPasswordHashFormat(rec.passwordHash) && isStrictIsoString(rec.passwordUpdatedAt)) {
          passwordHash = rec.passwordHash
          passwordUpdatedAt = rec.passwordUpdatedAt
        }

        seenIds.add(id)
        detachAccountIndexes(id)

        const existingVisitor = visitors.get(id)
        if (existingVisitor) {
          existingVisitor.name = cleanName
          existingVisitor.avatarSeed = avatarSeed
          existingVisitor.ageConfirmedAt = ageConfirmedAt ?? existingVisitor.ageConfirmedAt
        } else {
          visitors.set(id, {
            id,
            name: cleanName,
            avatarSeed,
            ageConfirmedAt,
            isDemo: false,
            createdAt,
          })
        }

        const nextAcc: AccountState = {
          id,
          isRegistered,
          status: status as AccountStatus,
          sliceId: isRegistered ? (sliceId as string) : null,
          avatarUrl: avatarUrl as string | null,
          bio: cleanBio,
          identities: validIdentities,
          nicknameChangedAt: validNicknameTimes,
          deletionRequestedAt: deletionRequestedAt as string | null,
          deletionScheduledAt: deletionScheduledAt as string | null,
          passwordHash,
          passwordUpdatedAt,
        }
        accounts.set(id, nextAcc)
        if (nextAcc.sliceId) {
          sliceIdOwners.set(nextAcc.sliceId, id)
        }
        for (const item of validIdentities) {
          identityOwners.set(identityKeyOf(item.provider, item.identifierHash), {
            visitorId: id,
            identityId: item.id,
          })
        }
        if (nextAcc.status === 'pending_deletion') {
          pendingDeletionIds.add(id)
        }
        imported += 1
      }

      return imported
    },

    exportFollows(): StoredFollowRecord[] {
      settleOverdueDeletions()
      const exported: StoredFollowRecord[] = []
      for (const record of follows.values()) {
        if (record.followerId === record.followeeId) continue
        if (isBlocked(record.followerId, record.followeeId)) continue
        if (record.followerId.startsWith('demo-') || visitors.get(record.followerId)?.isDemo === true) continue
        exported.push({
          followerId: record.followerId,
          followeeId: record.followeeId,
          createdAt: record.createdAt,
        })
      }
      exported.sort(
        (a, b) =>
          b.createdAt.localeCompare(a.createdAt) ||
          a.followerId.localeCompare(b.followerId) ||
          a.followeeId.localeCompare(b.followeeId),
      )
      return exported.slice(0, STORED_FOLLOWS_MAX)
    },

    importFollows(records: StoredFollowRecord[]): number {
      settleOverdueDeletions()
      if (!Array.isArray(records)) return 0
      const maxFutureMs = now() + 24 * 60 * 60 * 1000
      let imported = 0
      for (const raw of (records as unknown[]).slice(0, ACCOUNT_RAW_SCAN_MAX)) {
        if (imported >= STORED_FOLLOWS_MAX) break
        if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) continue
        const { followerId, followeeId, createdAt } = raw as Record<string, unknown>
        if (typeof followerId !== 'string' || followerId.length < 1 || followerId.length > 64) continue
        if (typeof followeeId !== 'string' || followeeId.length < 1 || followeeId.length > 64) continue
        if (followerId === followeeId) continue
        if (followerId.startsWith('demo-') || visitors.get(followerId)?.isDemo === true) continue
        if (!isStrictIsoString(createdAt) || Date.parse(createdAt) > maxFutureMs) continue
        if (isBlocked(followerId, followeeId)) continue
        const key = `${followerId}:${followeeId}`
        if (follows.has(key)) continue
        follows.set(key, { followerId, followeeId, createdAt })
        promoteTrustedDmBetween(followerId, followeeId)
        imported += 1
      }
      return imported
    },

    exportNotifications(recipientId: string): StoredNotificationState {
      settleOverdueDeletions()
      if (typeof recipientId !== 'string' || !visitors.has(recipientId)) {
        return { items: [], settings: defaultNotificationSettings() }
      }
      trimNotifications(recipientId)
      // 演示成就通知不导出（DATA §38.3）：刷新即消失
      const items = [...(notifications.get(recipientId)?.values() ?? [])]
        .filter((record) => !record.demoAchievement)
        .sort(compareNotificationRecord)
        .slice(0, STORED_NOTIFICATIONS_MAX)
        .map(
          (record): StoredNotification => ({
            id: record.id,
            kind: record.kind,
            actorIds: [...record.actorIds],
            postId: record.postId,
            commentId: record.commentId,
            replyTargetId: record.replyTargetId,
            signalId: record.signalId,
            achievement: record.achievement,
            read: record.read,
            createdAt: record.createdAt,
            updatedAt: record.updatedAt,
          }),
        )
      return { items, settings: settingsOf(recipientId) }
    },

    importNotifications(recipientId: string, state: StoredNotificationState): number {
      settleOverdueDeletions()
      const recipient = typeof recipientId === 'string' ? visitors.get(recipientId) : undefined
      if (!recipient || recipient.isDemo || typeof state !== 'object' || state === null) return 0
      if (typeof state.settings === 'object' && state.settings !== null) {
        const next = settingsOf(recipientId)
        for (const group of NOTIFICATION_GROUPS) {
          const value = (state.settings as Record<string, unknown>)[group]
          if (typeof value === 'boolean') next[group] = value
        }
        notificationSettings.set(recipientId, next)
      }
      if (!Array.isArray(state.items)) return 0
      let box = notifications.get(recipientId)
      const keys = new Set<string>()
      for (const record of box?.values() ?? []) keys.add(notificationKey(record))
      let imported = 0
      for (const raw of state.items.slice(0, STORED_NOTIFICATIONS_MAX)) {
        if (typeof raw !== 'object' || raw === null) continue
        if (box?.has(raw.id)) continue
        if (!(NOTIFICATION_KINDS as readonly string[]).includes(raw.kind) || !Array.isArray(raw.actorIds)) continue
        const isAchievement = raw.kind === 'achievement'
        const achievementKey = isAchievement ? (raw.achievement ?? null) : null
        if (isAchievement && (achievementKey === null || !(ACHIEVEMENT_KEYS as readonly string[]).includes(achievementKey))) continue
        const actorIds = isAchievement
          ? []
          : [...new Set(raw.actorIds)].filter(
              (id) => typeof id === 'string' && id !== recipientId && (raw.kind === 'conversion' || !isBlocked(recipientId, id)),
            )
        if (!isAchievement && actorIds.length === 0) continue
        const updatedAtMs = Date.parse(raw.updatedAt)
        if (Number.isNaN(updatedAtMs) || Number.isNaN(Date.parse(raw.createdAt))) continue
        const record: NotificationRecord = {
          id: raw.id,
          kind: raw.kind,
          actorIds: actorIds.slice(0, NOTIFICATION_ACTORS_MAX),
          postId: raw.postId,
          commentId: raw.commentId,
          replyTargetId: raw.replyTargetId,
          signalId: raw.signalId,
          achievement: achievementKey,
          demoAchievement: false,
          read: raw.read === true,
          createdAt: raw.createdAt,
          updatedAt: raw.updatedAt,
          updatedAtMs,
        }
        // follow 终生一次：同一发起人已有通知时不再导入；achievement 同 key 终生一条（其余类型按 id 幂等）
        const key = notificationKey(record)
        if ((record.kind === 'follow' || record.kind === 'achievement') && keys.has(key)) continue
        keys.add(key)
        if (!box) {
          box = new Map()
          notifications.set(recipientId, box)
        }
        box.set(record.id, record)
        imported += 1
      }
      trimNotifications(recipientId)
      return imported
    },

    editPost(viewerId: string, postId: string, patch: EditPostInput): PostView {
      // 校验顺序（DATA §38.2）：访客 → 帖子可见 → 作者与状态 → 窗口与次数 → 补丁结构 → 合并后的结构与敏感词
      requirePostVisitor(viewerId)
      const post = typeof postId === 'string' ? posts.get(postId) : undefined
      if (!post || !canSeePost(post, viewerId)) throw new DataError('帖子不存在或已删除', 'not_found')
      const authorStatus = accounts.get(post.authorId)?.status ?? 'guest'
      if (post.authorId !== viewerId || post.isDemo || (authorStatus !== 'guest' && authorStatus !== 'active')) {
        throw new DataError('只能编辑自己的帖子', 'forbidden')
      }
      if (now() >= Date.parse(post.createdAt) + POST_EDIT_WINDOW_MS) {
        throw new DataError('发布超过 24 小时，不能再编辑', 'conflict')
      }
      if (post.editCount >= POST_EDIT_MAX) throw new DataError(`最多编辑 ${POST_EDIT_MAX} 次`, 'conflict')
      const invalid = (): DataError => new DataError('编辑内容不正确', 'invalid_input')
      if (typeof patch !== 'object' || patch === null || Array.isArray(patch)) throw invalid()
      const raw = patch as Record<string, unknown>
      if (Object.keys(raw).some((key) => key !== 'title' && key !== 'text' && key !== 'slice')) throw invalid()
      const hasTitle = raw.title !== undefined
      const hasText = raw.text !== undefined
      const hasSlice = raw.slice !== undefined
      if (hasTitle && raw.title !== null && typeof raw.title !== 'string') throw invalid()
      if (hasText && typeof raw.text !== 'string') throw invalid()
      if (hasSlice && raw.slice !== null && !SLICES.some((item) => item.key === raw.slice)) throw invalid()
      const nextSlice = hasSlice ? (raw.slice as SliceKey | null) : post.slice
      const normalized = normalizePostText({
        title: hasTitle ? raw.title : post.title,
        text: hasText ? raw.text : post.text,
      })
      if (normalized.titleLength > POST_TITLE_MAX) throw new DataError(`标题最多 ${POST_TITLE_MAX} 字`, 'invalid_input')
      if (normalized.textLength > POST_TEXT_MAX) throw new DataError(`最多 ${POST_TEXT_MAX} 字`, 'invalid_input')
      if (
        normalized.title === '' &&
        normalized.text === '' &&
        post.images.length === 0 &&
        post.video === null
      ) {
        throw new DataError('写点什么，或者加一张图、一段视频', 'invalid_input')
      }
      const nextTitle = normalized.title === '' ? null : normalized.title
      const titleChanged = nextTitle !== post.title
      const textChanged = normalized.text !== post.text
      // 三键都缺省或与现值完全相同：直接返回当前视图，不计次、不改 editedAt
      if (!titleChanged && !textChanged && nextSlice === post.slice) return postView(post, viewerId)
      const titleHit = titleChanged && nextTitle !== null ? containsSensitive(sensitiveText(nextTitle)) : null
      if (titleHit) throw new DataError(`标题包含敏感词「${titleHit}」，请修改后重试`, 'invalid_input', 'title')
      const textHit = textChanged ? containsSensitive(sensitiveText(normalized.text)) : null
      if (textHit) throw new DataError(`正文包含敏感词「${textHit}」，请修改后重试`, 'invalid_input', 'text')
      post.title = nextTitle
      post.text = normalized.text
      post.slice = nextSlice
      post.editCount += 1
      post.editedAt = iso()
      return postView(post, viewerId)
    },

    recordPostView(viewerId: string, postId: string): void {
      requirePostVisitor(viewerId)
      const post = typeof postId === 'string' ? posts.get(postId) : undefined
      // 不存在或不可见：静默返回，不泄露原因；作者本人不计
      if (!post || !canSeePost(post, viewerId) || post.authorId === viewerId) return
      const nowMs = now()
      let byPost = postViewRecords.get(viewerId)
      const last = byPost?.get(post.id)
      if (last !== undefined && nowMs - last < POST_VIEW_DEDUPE_MS) return
      if (!byPost) {
        byPost = new Map()
        postViewRecords.set(viewerId, byPost)
      }
      if (byPost.size >= STORED_POST_VIEWS_MAX) {
        for (const [id, at] of byPost) {
          if (nowMs - at >= POST_VIEW_DEDUPE_MS) byPost.delete(id)
        }
        if (byPost.size >= STORED_POST_VIEWS_MAX) {
          const oldest = [...byPost].sort((a, b) => a[1] - b[1] || (a[0] < b[0] ? -1 : 1))[0]
          if (oldest) byPost.delete(oldest[0])
        }
      }
      byPost.set(post.id, nowMs)
      post.viewCount = Math.min(post.viewCount + 1, POST_VIEW_COUNT_MAX)
    },

    getMyFootprint(viewerId: string): FootprintView {
      requirePostVisitor(viewerId)
      const mine = meetupsOf(viewerId, true).filter((record) => {
        const peerId = record.initiatorId === viewerId ? record.responderId : record.initiatorId
        return !isBlocked(viewerId, peerId)
      })
      mine.sort((a, b) => b.metAtMs - a.metAtMs || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      const month = monthIndexOf(now())
      const sliceSet = new Set(mine.map((record) => record.slice))
      let buddyCount = 0
      for (const pair of buddies.values()) {
        if (pair.aId !== viewerId && pair.bId !== viewerId) continue
        if (isBlocked(pair.aId, pair.bId)) continue
        buddyCount += 1
      }
      const recent = mine.slice(0, FOOTPRINT_RECENT_MAX).map((record): FootprintItem => {
        const peerId = record.initiatorId === viewerId ? record.responderId : record.initiatorId
        const peer = visitors.get(peerId)
        const hidden = !peer || accounts.get(peerId)?.status === 'pending_deletion'
        return {
          id: record.id,
          slice: record.slice,
          metAt: record.metAt,
          peer: hidden ? null : publicOf(peer),
          isBuddy: areBuddies(viewerId, peerId),
          isDemo: record.isDemo,
        }
      })
      const unlocked = achievements.get(viewerId)
      return {
        totalMeets: mine.length,
        monthMeets: mine.filter((record) => monthIndexOf(record.metAtMs) === month).length,
        slices: SLICES.map((item) => item.key).filter((key) => sliceSet.has(key)),
        buddyCount: Math.min(buddyCount, BUDDIES_LIMIT),
        recent,
        achievements: ACHIEVEMENT_KEYS.map((key): AchievementView => {
          const record = unlocked?.get(key)
          return record
            ? { key, unlockedAt: record.unlockedAt, isDemo: record.isDemo }
            : { key, unlockedAt: null, isDemo: false }
        }),
      }
    },

    exportFootprint(visitorId: string): StoredFootprintState {
      settleOverdueDeletions()
      if (typeof visitorId !== 'string' || !visitors.has(visitorId)) return { meetups: [], achievements: [] }
      const real = meetupsOf(visitorId, false)
      real.sort((a, b) => b.metAtMs - a.metAtMs || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      const unlocked = achievements.get(visitorId)
      const stored: StoredAchievement[] = []
      for (const key of ACHIEVEMENT_KEYS) {
        const record = unlocked?.get(key)
        if (record && !record.isDemo) stored.push({ key, unlockedAt: record.unlockedAt })
      }
      return {
        meetups: real.slice(0, STORED_MEETUPS_MAX).map(
          (record): StoredMeetup => ({
            id: record.id,
            signalId: record.signalId,
            slice: record.slice,
            initiatorId: record.initiatorId,
            responderId: record.responderId,
            sourcePostId: record.sourcePostId,
            metAt: record.metAt,
          }),
        ),
        achievements: stored,
      }
    },

    importFootprint(visitorId: string, state: StoredFootprintState): number {
      settleOverdueDeletions()
      const visitor = typeof visitorId === 'string' ? visitors.get(visitorId) : undefined
      if (!visitor || visitor.isDemo || typeof state !== 'object' || state === null) return 0
      let imported = 0
      if (Array.isArray(state.meetups)) {
        for (const raw of state.meetups.slice(0, STORED_MEETUPS_MAX)) {
          if (typeof raw !== 'object' || raw === null) continue
          if (typeof raw.id !== 'string' || raw.id === '' || meetups.has(raw.id)) continue
          if (typeof raw.signalId !== 'string' || typeof raw.initiatorId !== 'string' || typeof raw.responderId !== 'string') continue
          if (raw.initiatorId === raw.responderId) continue
          if (raw.initiatorId !== visitorId && raw.responderId !== visitorId) continue
          if (!SLICES.some((item) => item.key === raw.slice) || !isStrictIsoString(raw.metAt)) continue
          if (raw.sourcePostId !== null && typeof raw.sourcePostId !== 'string') continue
          if (raw.initiatorId.startsWith('demo-') || raw.responderId.startsWith('demo-')) continue
          if (isBlocked(raw.initiatorId, raw.responderId)) continue
          const added = addMeetup({
            id: raw.id,
            signalId: raw.signalId,
            slice: raw.slice,
            initiatorId: raw.initiatorId,
            responderId: raw.responderId,
            sourcePostId: raw.sourcePostId,
            metAt: raw.metAt,
            metAtMs: Date.parse(raw.metAt),
            isDemo: false,
          })
          if (added) imported += 1
        }
      }
      if (Array.isArray(state.achievements)) {
        let byKey = achievements.get(visitorId)
        for (const raw of state.achievements.slice(0, ACHIEVEMENT_KEYS.length * 2)) {
          if (typeof raw !== 'object' || raw === null) continue
          if (!(ACHIEVEMENT_KEYS as readonly string[]).includes(raw.key) || !isStrictIsoString(raw.unlockedAt)) continue
          const existing = byKey?.get(raw.key)
          if (existing && !existing.isDemo && Date.parse(existing.unlockedAt) <= Date.parse(raw.unlockedAt)) continue
          if (existing?.isDemo) dropAchievementNotifications(visitorId, raw.key, true)
          if (!byKey) {
            byKey = new Map()
            achievements.set(visitorId, byKey)
          }
          byKey.set(raw.key, { unlockedAt: raw.unlockedAt, isDemo: false })
        }
      }
      return imported
    },

    exportStoredPost(postId: string): StoredPost | null {
      settleOverdueDeletions()
      const post = typeof postId === 'string' ? posts.get(postId) : undefined
      if (!post || post.isDemo) return null
      return {
        id: post.id,
        title: post.title,
        text: post.text,
        images: post.images.map((image) => ({ ...image })),
        video: post.video ? { ...post.video } : null,
        slice: post.slice,
        cityId: post.cityId,
        placeId: post.placeId,
        createdAt: post.createdAt,
        aspect: post.aspect,
        editedAt: post.editedAt,
        editCount: post.editCount,
        viewCount: post.viewCount,
      }
    },

    exportPostViews(viewerId: string): StoredPostView[] {
      settleOverdueDeletions()
      const byPost = typeof viewerId === 'string' && visitors.has(viewerId) ? postViewRecords.get(viewerId) : undefined
      if (!byPost) return []
      const cutoff = now() - POST_VIEW_DEDUPE_MS
      return [...byPost]
        .filter(([, at]) => at > cutoff)
        .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
        .slice(0, STORED_POST_VIEWS_MAX)
        .map(([postId, at]): StoredPostView => ({ postId, at: new Date(at).toISOString() }))
    },

    importPostViews(viewerId: string, records: StoredPostView[]): number {
      settleOverdueDeletions()
      if (typeof viewerId !== 'string' || !visitors.has(viewerId) || !Array.isArray(records)) return 0
      const nowMs = now()
      let byPost = postViewRecords.get(viewerId)
      let imported = 0
      for (const raw of records.slice(0, STORED_POST_VIEWS_MAX)) {
        if (typeof raw !== 'object' || raw === null) continue
        if (typeof raw.postId !== 'string' || raw.postId === '' || !isStrictIsoString(raw.at)) continue
        const atMs = Date.parse(raw.at)
        if (nowMs - atMs >= POST_VIEW_DEDUPE_MS || atMs > nowMs + POST_VIEW_DEDUPE_MS) continue
        if ((byPost?.get(raw.postId) ?? 0) >= atMs) continue
        if (!byPost) {
          byPost = new Map()
          postViewRecords.set(viewerId, byPost)
        }
        byPost.set(raw.postId, atMs)
        imported += 1
      }
      return imported
    },

    exportDirectMessages(): StoredDmState {
      settleOverdueDeletions()
      const conversations: StoredDirectConversation[] = []
      for (const conv of dmConversations.values()) {
        if (conv.aId === conv.bId || isBlocked(conv.aId, conv.bId)) continue
        if (!isKnownNonDemoAccount(conv.aId) || !isKnownNonDemoAccount(conv.bId)) continue
        if (conv.messages.length === 0) continue
        const [aId, bId] = orderedPair(conv.aId, conv.bId)
        const swapped = aId !== conv.aId
        const recentMessages = conv.messages.slice(-STORED_DM_MESSAGES_PER_CONV_MAX).map(
          (msg): StoredDirectMessage => ({
            id: msg.id,
            senderId: msg.senderId,
            text: msg.text,
            createdAt: msg.createdAt,
            isRequest: msg.isRequest,
          }),
        )
        conversations.push({
          id: conv.id,
          aId,
          bId,
          status: conv.status,
          requestInitiatorId: conv.requestInitiatorId,
          ignoredByRecipientAt: conv.ignoredByRecipientAt,
          deletedBeforeA: swapped ? conv.deletedBeforeB : conv.deletedBeforeA,
          deletedBeforeB: swapped ? conv.deletedBeforeA : conv.deletedBeforeB,
          readAtA: swapped ? conv.readAtB : conv.readAtA,
          readAtB: swapped ? conv.readAtA : conv.readAtB,
          createdAt: conv.createdAt,
          updatedAt: conv.updatedAt,
          messages: recentMessages,
        })
      }
      conversations.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id))
      const policies: Record<string, DmRequestPolicy> = {}
      for (const [visitorId, policy] of dmPolicies) {
        if (!isKnownNonDemoAccount(visitorId)) continue
        if (policy !== 'everyone' && policy !== 'following' && policy !== 'none') continue
        policies[visitorId] = policy
      }
      return {
        conversations: conversations.slice(0, STORED_DM_CONVERSATIONS_MAX),
        policies,
      }
    },

    importDirectMessages(state: StoredDmState): number {
      settleOverdueDeletions()
      if (typeof state !== 'object' || state === null || Array.isArray(state)) return 0
      const nowMs = now()
      const maxFutureMs = nowMs + 24 * 60 * 60 * 1000
      const isRestorableTime = (val: unknown): val is string => isStrictIsoString(val) && Date.parse(val) <= maxFutureMs

      if (typeof state.policies === 'object' && state.policies !== null && !Array.isArray(state.policies)) {
        for (const [visitorId, policy] of Object.entries(state.policies).slice(0, ACCOUNT_RAW_SCAN_MAX)) {
          if (!isValidDmRecordId(visitorId) || !isKnownNonDemoAccount(visitorId)) continue
          if (policy !== 'everyone' && policy !== 'following' && policy !== 'none') continue
          if (!dmPolicies.has(visitorId)) dmPolicies.set(visitorId, policy)
        }
      }

      if (!Array.isArray(state.conversations)) return 0
      const candidates: DirectConversationRecord[] = []
      const seenConvIds = new Set<string>()
      const seenPairs = new Set<string>()
      const seenMsgIds = new Set<string>()

      for (const raw of (state.conversations as unknown[]).slice(0, ACCOUNT_RAW_SCAN_MAX)) {
        if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) continue
        const rec = raw as Record<string, unknown>
        const id = rec.id
        const aId = rec.aId
        const bId = rec.bId
        if (!isValidDmRecordId(id) || !isValidDmRecordId(aId) || !isValidDmRecordId(bId)) continue
        if (aId >= bId) continue
        if (!isKnownNonDemoAccount(aId) || !isKnownNonDemoAccount(bId)) continue
        if (isBlocked(aId, bId)) continue
        const pKey = pairKey(aId, bId)
        if (seenConvIds.has(id) || dmConversations.has(id)) continue
        if (seenPairs.has(pKey) || dmConversationsByPair.has(pKey)) continue

        const status = rec.status
        if (status !== 'request' && status !== 'normal') continue
        const requestInitiatorId = rec.requestInitiatorId
        if (status === 'request') {
          if (requestInitiatorId !== aId && requestInitiatorId !== bId) continue
        } else if (requestInitiatorId !== null && requestInitiatorId !== aId && requestInitiatorId !== bId) {
          continue
        }

        if (!isRestorableTime(rec.createdAt) || !isRestorableTime(rec.updatedAt)) continue
        const createdMs = Date.parse(rec.createdAt)
        const updatedMs = Date.parse(rec.updatedAt)
        if (updatedMs < createdMs) continue

        const parseNullableIso = (val: unknown): { ok: true; iso: string | null; ms: number | null } | { ok: false } => {
          if (val === null) return { ok: true, iso: null, ms: null }
          if (isRestorableTime(val)) return { ok: true, iso: val, ms: Date.parse(val) }
          return { ok: false }
        }
        const ignored = parseNullableIso(rec.ignoredByRecipientAt)
        const delA = parseNullableIso(rec.deletedBeforeA)
        const delB = parseNullableIso(rec.deletedBeforeB)
        const readA = parseNullableIso(rec.readAtA)
        const readB = parseNullableIso(rec.readAtB)
        if (!ignored.ok || !delA.ok || !delB.ok || !readA.ok || !readB.ok) continue

        if (!Array.isArray(rec.messages) || rec.messages.length === 0) continue
        const validMessages: DirectMessageRecord[] = []
        const convMsgIds = new Set<string>()
        for (const rawMsg of (rec.messages as unknown[]).slice(0, ACCOUNT_RAW_SCAN_MAX)) {
          if (typeof rawMsg !== 'object' || rawMsg === null || Array.isArray(rawMsg)) continue
          const m = rawMsg as Record<string, unknown>
          if (!isValidDmRecordId(m.id) || convMsgIds.has(m.id) || seenMsgIds.has(m.id) || dmMessageIndex.has(m.id)) {
            continue
          }
          if (m.senderId !== aId && m.senderId !== bId) continue
          if (!isRestorableTime(m.createdAt)) continue
          if (typeof m.isRequest !== 'boolean') continue
          if (status === 'request' && (m.senderId !== requestInitiatorId || m.isRequest !== true)) continue
          if (typeof m.text !== 'string') continue
          const normalized = normalizeDmText(m.text)
          const maxLen = m.isRequest ? DM_REQUEST_TEXT_MAX : DM_TEXT_MAX
          if (normalized.length < 1 || normalized.length > maxLen) continue
          convMsgIds.add(m.id)
          validMessages.push({
            id: m.id,
            senderId: m.senderId,
            text: normalized.text,
            createdAt: m.createdAt,
            createdAtMs: Date.parse(m.createdAt),
            isRequest: m.isRequest,
            seq: 0,
          })
        }
        if (validMessages.length === 0) continue
        validMessages.sort((x, y) => x.createdAtMs - y.createdAtMs || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0))
        const trimmedMessages =
          status === 'request' ? validMessages.slice(-1) : validMessages.slice(-STORED_DM_MESSAGES_PER_CONV_MAX)
        for (const msg of trimmedMessages) seenMsgIds.add(msg.id)

        const latestMsg = trimmedMessages[trimmedMessages.length - 1]!
        const finalUpdatedMs = Math.max(updatedMs, latestMsg.createdAtMs)
        const finalUpdatedAt = finalUpdatedMs === updatedMs ? rec.updatedAt : latestMsg.createdAt

        seenConvIds.add(id)
        seenPairs.add(pKey)
        candidates.push({
          id,
          aId,
          bId,
          status,
          requestInitiatorId: requestInitiatorId as string | null,
          ignoredByRecipientAt: status === 'normal' ? null : ignored.iso,
          deletedBeforeA: delA.iso,
          deletedBeforeAMs: delA.ms,
          deletedBeforeASeq: 0,
          deletedBeforeB: delB.iso,
          deletedBeforeBMs: delB.ms,
          deletedBeforeBSeq: 0,
          readAtA: readA.iso,
          readAtAMs: readA.ms,
          readAtASeq: 0,
          readAtB: readB.iso,
          readAtBMs: readB.ms,
          readAtBSeq: 0,
          createdAt: rec.createdAt,
          updatedAt: finalUpdatedAt,
          updatedAtMs: finalUpdatedMs,
          messages: trimmedMessages,
        })
      }

      candidates.sort((a, b) => b.updatedAtMs - a.updatedAtMs || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      const availableSlots = Math.max(0, STORED_DM_CONVERSATIONS_MAX - dmConversations.size)
      let imported = 0
      for (const conv of candidates.slice(0, availableSlots)) {
        if (conv.status === 'request' && isDirectTrusted(conv.aId, conv.bId)) {
          conv.status = 'normal'
          conv.ignoredByRecipientAt = null
        }
        dmConversations.set(conv.id, conv)
        dmConversationsByPair.set(pairKey(conv.aId, conv.bId), conv.id)
        for (const msg of conv.messages) {
          dmMessageIndex.set(msg.id, conv.id)
          if (msg.isRequest && msg.createdAtMs > nowMs - DM_REQUEST_WINDOW_MS && msg.createdAtMs <= nowMs) {
            const targetId = msg.senderId === conv.aId ? conv.bId : conv.aId
            const events = dmRequestEvents.get(msg.senderId) ?? []
            events.push({ targetId, atMs: msg.createdAtMs })
            dmRequestEvents.set(msg.senderId, events)
          } else if (!msg.isRequest && msg.createdAtMs > nowMs - DM_NORMAL_RATE_WINDOW_MS && msg.createdAtMs <= nowMs) {
            const events = dmNormalRateEvents.get(msg.senderId) ?? []
            events.push(msg.createdAtMs)
            dmNormalRateEvents.set(msg.senderId, events)
          }
        }
        imported += 1
      }
      return imported
    },

    exportPrivacySettings(visitorId: string): PrivacySettings {
      settleOverdueDeletions()
      if (typeof visitorId !== 'string') return defaultPrivacySettings()
      const visitor = visitors.get(visitorId)
      if (!visitor || visitor.isDemo) return defaultPrivacySettings()
      return privacySettingsOf(visitorId)
    },

    importPrivacySettings(visitorId: string, raw: unknown): boolean {
      settleOverdueDeletions()
      const visitor = typeof visitorId === 'string' ? visitors.get(visitorId) : undefined
      if (!visitor || visitor.isDemo) return false
      if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return false
      const input = raw as Record<string, unknown>
      const next = privacySettingsOf(visitorId)
      let updated = false
      for (const key of PRIVACY_SETTING_KEYS) {
        if (typeof input[key] === 'boolean') {
          next[key] = input[key] as boolean
          updated = true
        }
      }
      if (updated) {
        privacySettings.set(visitorId, next)
      }
      return true
    },

    prune(input: { signalIds?: string[]; visitorIds?: string[]; postIds?: string[] }): void {
      const postIds = new Set(input.postIds ?? [])
      const signalIds = new Set(input.signalIds ?? [])
      const visitorIds = new Set(input.visitorIds ?? [])
      // 保护真实正式账号（DATA §32）：清理演示访客时绝不误删真实正式账号及其 identities / sliceId
      for (const id of [...visitorIds]) {
        if (accounts.get(id)?.isRegistered === true && visitors.get(id)?.isDemo === false) {
          visitorIds.delete(id)
        }
      }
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
      // 关注同拉黑口径（DATA §33.4）：保护真实访客对固定 ID 演示用户的关注记录；被清理访客发起与非真实访客对演示访客的关注删除
      for (const [key, record] of follows) {
        if (visitorIds.has(record.followerId)) follows.delete(key)
        else if (visitorIds.has(record.followeeId) && !keeps(record.followerId)) follows.delete(key)
      }
      for (const id of visitorIds) followRateEvents.delete(id)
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
      // 评论（DATA §26.1）：被移除访客的评论一起清；被清帖子下非真实访客的评论也清。
      // 真实访客写在演示帖下的评论、对演示评论的举报与举报隐藏保留——演示帖与演示评论 id 固定，重建后照常生效；
      // 父评论此刻不在的回复读取时不可见（挂起），父评论回来后恢复显示
      const removedComments = new Set<string>()
      for (const [id, comment] of comments) {
        if (visitorIds.has(comment.authorId) || (postIds.has(comment.postId) && !keeps(comment.authorId))) {
          removedComments.add(id)
          comments.delete(id)
        }
      }
      for (const [commentId, byReporter] of commentReports) {
        for (const reporterId of byReporter.keys()) {
          if (visitorIds.has(reporterId) || (removedComments.has(commentId) && !keeps(reporterId))) {
            byReporter.delete(reporterId)
          }
        }
        if (byReporter.size === 0) commentReports.delete(commentId)
      }
      for (const [commentId, hiders] of commentHides) {
        for (const actorId of hiders) {
          if (visitorIds.has(actorId) || (removedComments.has(commentId) && !keeps(actorId))) hiders.delete(actorId)
        }
        if (hiders.size === 0) commentHides.delete(commentId)
      }
      // 转换记录（DATA §27.1）同口径：真实访客的保留（演示帖重建后照常计数）；被移除访客与其他非真实访客的清掉
      for (const record of [...conversions.values()]) {
        if (visitorIds.has(record.visitorId)) dropConversion(record.signalId)
        else if ((postIds.has(record.postId) || signalIds.has(record.signalId)) && !keeps(record.visitorId)) {
          dropConversion(record.signalId)
        }
      }
      // 互动通知（DATA §34.3）：被移除访客的收件箱与设置删掉；他们作为发起人的部分移除（移空删整条）；
      // 被清掉的帖子、评论、信号相关的通知一并删除
      for (const id of visitorIds) {
        notifications.delete(id)
        notificationSettings.delete(id)
        dropNotificationActorEverywhere(id)
        achievements.delete(id)
        postViewRecords.delete(id)
      }
      // 碰面记录与成就（DATA §38.2）：被清理的演示访客 / 信号相关的碰面记录删除；演示碰面一消失，演示成就（及其通知）随之清掉。
      // 真实成就与真实碰面记录不动
      const removedDemoMeetups = dropMeetupsWhere(
        (record) =>
          record.isDemo &&
          (signalIds.has(record.signalId) || visitorIds.has(record.initiatorId) || visitorIds.has(record.responderId)),
      )
      if (removedDemoMeetups > 0) {
        for (const [recipientId, byKey] of [...achievements]) {
          for (const [key, record] of [...byKey]) {
            if (!record.isDemo) continue
            byKey.delete(key)
            dropAchievementNotifications(recipientId, key, true)
          }
          if (byKey.size === 0) achievements.delete(recipientId)
        }
      }
      dropNotificationsWhere(
        (record) =>
          (record.postId !== null && postIds.has(record.postId)) ||
          (record.commentId !== null && removedComments.has(record.commentId)) ||
          (record.replyTargetId !== null && removedComments.has(record.replyTargetId)) ||
          (record.signalId !== null && signalIds.has(record.signalId)),
      )
      const removedDmMessageIds = new Set<string>()
      for (const id of visitorIds) {
        for (const msgId of dropDmsForVisitor(id)) removedDmMessageIds.add(msgId)
        privacySettings.delete(id)
        userSearchRateEvents.delete(id)
        postSearchRateEvents.delete(id)
        purgeAccountRecordOnly(id)
        visitors.delete(id)
      }
      // 搭子关系与意愿按人记，房间删了仍保留；涉及被移除访客的才删（DATA §18.2）
      for (const [key, wish] of wishes) {
        if (visitorIds.has(wish.wisherId) || visitorIds.has(wish.targetId)) wishes.delete(key)
      }
      for (const [key, pair] of buddies) {
        if (visitorIds.has(pair.aId) || visitorIds.has(pair.bId)) buddies.delete(key)
      }
      for (const [id, report] of reports) {
        if (visitorIds.has(report.reporterId)) {
          reports.delete(id)
          if (report.targetType === 'post') {
            const set = postReporters.get(report.targetId)
            set?.delete(report.reporterId)
            if (set?.size === 0) postReporters.delete(report.targetId)
          }
        } else if (report.targetType === 'post') {
          // 帖子举报与举报隐藏同口径：真实访客对演示帖的举报保留（同 id 重建后仍计入 3 人隐藏）
          if (postIds.has(report.targetId) && !keeps(report.reporterId)) {
            reports.delete(id)
            const set = postReporters.get(report.targetId)
            set?.delete(report.reporterId)
            if (set?.size === 0) postReporters.delete(report.targetId)
          }
        } else if (report.targetType === 'dm_message') {
          if (removedDmMessageIds.has(report.targetId)) reports.delete(id)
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
        checkLength(note, SIGNAL_NOTE_MAX, '一句话')
        const sourcePostId = normalizeSourcePostId(seedSignal.sourcePostId)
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
          sourcePostId,
        })
        signals.set(signal.id, signal)
        // 演示信号的引用不计入（DATA §27.1）：只给真实访客的非演示信号登记；同 signalId 已有记录的保持原样
        if (sourcePostId !== null && !signal.isDemo && visitors.get(signal.visitorId)?.isDemo === false) {
          addConversion({ postId: sourcePostId, signalId: signal.id, visitorId: signal.visitorId, at: signal.createdAt })
        }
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
        const signalCount = seedPost.signalCount ?? 0
        if (!Number.isInteger(signalCount) || signalCount < 0) throw new DataError(POST_INVALID, 'invalid_input')
        // 浏览数、碰面数、编辑信息（DATA §38.1）：非法值按缺省处理，不拒绝整条帖子（恢复入口不丢帖）
        const viewCount =
          Number.isInteger(seedPost.viewCount) && seedPost.viewCount! >= 0 ? Math.min(seedPost.viewCount!, POST_VIEW_COUNT_MAX) : 0
        const meetCount = Number.isInteger(seedPost.meetCount) && seedPost.meetCount! >= 0 ? seedPost.meetCount! : 0
        const editCount =
          Number.isInteger(seedPost.editCount) && seedPost.editCount! >= 0 ? Math.min(seedPost.editCount!, POST_EDIT_MAX) : 0
        const rawEditedAt = seedPost.editedAt
        const editedAt =
          typeof rawEditedAt === 'string' && !Number.isNaN(Date.parse(rawEditedAt)) && new Date(Date.parse(rawEditedAt)).toISOString() === rawEditedAt
            ? rawEditedAt
            : null
        const post: Post = {
          id: seedPost.id ?? newId(),
          authorId: seedPost.visitorId,
          ...fields,
          likeCount,
          signalCount,
          viewCount,
          meetCount,
          editedAt,
          editCount,
          isDemo: seedPost.isDemo ?? false,
          createdAt,
        }
        posts.set(post.id, post)
        createdPosts.push(postView(post, seedPost.visitorId))
      }
      const createdComments: string[] = []
      for (const seedComment of input.comments ?? []) {
        if (seedComment.id !== undefined && comments.has(seedComment.id)) continue
        if (!visitors.has(seedComment.visitorId)) throw new DataError('评论作者不存在', 'unauthorized')
        if (typeof seedComment.postId !== 'string' || seedComment.postId === '') {
          throw new DataError('评论不存在', 'invalid_input')
        }
        const { text, length } = normalizeCommentText(seedComment.text)
        if (length === 0) throw new DataError('评论不能为空', 'invalid_input', 'comment')
        if (length > COMMENT_TEXT_MAX) throw new DataError(`最多 ${COMMENT_TEXT_MAX} 字`, 'invalid_input', 'comment')
        const createdAt = seedComment.createdAt ?? iso()
        const createdAtMs = Date.parse(createdAt)
        if (Number.isNaN(createdAtMs)) throw new DataError('createdAt 时间无效', 'invalid_input')
        const parentId = seedComment.parentId ?? null
        const comment: Comment = {
          id: seedComment.id ?? newId(),
          postId: seedComment.postId,
          authorId: seedComment.visitorId,
          parentId,
          replyToId: parentId === null ? null : (seedComment.replyToId ?? null),
          text,
          isDemo: seedComment.isDemo ?? false,
          createdAt,
          createdAtMs,
        }
        comments.set(comment.id, comment)
        createdComments.push(comment.id)
      }
      for (const seedFollow of input.follows ?? []) {
        if (typeof seedFollow !== 'object' || seedFollow === null) continue
        const { followerId, followeeId, createdAt } = seedFollow
        if (typeof followerId !== 'string' || typeof followeeId !== 'string') continue
        if (!followerId || !followeeId || followerId === followeeId) continue
        if (!visitors.has(followerId) || !visitors.has(followeeId)) continue
        if (isBlocked(followerId, followeeId)) continue
        const key = `${followerId}:${followeeId}`
        if (follows.has(key)) continue
        const at = createdAt ?? iso()
        if (Number.isNaN(Date.parse(at))) throw new DataError('createdAt 时间无效', 'invalid_input')
        follows.set(key, { followerId, followeeId, createdAt: at })
        promoteTrustedDmBetween(followerId, followeeId)
      }
      return { visitors: createdVisitors, signals: createdSignals, posts: createdPosts, comments: createdComments }
    },
  }
}
