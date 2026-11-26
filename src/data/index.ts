import { createLocalApi, type DataApi } from './api'
import {
  ACHIEVEMENT_KEYS,
  COMMENT_TEXT_MAX,
  POST_EDIT_MAX,
  POST_VIEW_COUNT_MAX,
  STORED_MEETUPS_MAX,
  STORED_POST_VIEWS_MAX,
  createMemoryStore,
  DM_REQUEST_TEXT_MAX,
  DM_TEXT_MAX,
  isPostAspect,
  NOTIFICATION_ACTORS_MAX,
  NOTIFICATION_GROUPS,
  NOTIFICATION_KINDS,
  NOTIFICATION_RETENTION_DAYS,
  normalizeCommentText,
  normalizeDmText,
  normalizePostText,
  POST_TITLE_MAX,
  SESSION_BLOCKED_MAX,
  SESSION_BUDDIES_MAX,
  SESSION_RESPONSES_MAX,
  SESSION_SIGNALS_MAX,
  SESSION_WISHED_MAX,
  SIGNAL_NOTE_MAX,
  SLICES,
  STORED_DM_CONVERSATIONS_MAX,
  STORED_DM_MESSAGES_PER_CONV_MAX,
  STORED_FOLLOWS_MAX,
  STORED_NOTIFICATIONS_MAX,
  TTL_MINUTES,
  type AchievementKey,
  type DmRequestPolicy,
  type PostVideo,
  type PostView,
  type PrivacySettings,
  type PrivacySettingsPatch,
  type ResponseStatus,
  type SliceKey,
  type StoredAccountRecord,
  type StoredAchievement,
  type StoredComment,
  type StoredComments,
  type StoredDirectConversation,
  type StoredDirectMessage,
  type StoredDmState,
  type StoredFollowRecord,
  type StoredFootprintState,
  type StoredMeetup,
  type StoredPostView,
  type StoredLocalResponse,
  type StoredLocalSession,
  type StoredLocalSignal,
  type NotificationKind,
  type NotificationSettings,
  type StoredNotification,
  type StoredNotificationState,
  type StoredPost,
  type StoredPostConversion,
  type StoredPostMarks,
  type TtlMinutes,
} from './store'

export * from './store'
export * from './api'
export * from './site'

/** 默认单例：同步 store 只给 src/demo 与 tests 使用 */
export const store = createMemoryStore()

/** local 模式实现：内存 store 的异步包装；站点模式下也是演示数据来源与退回本机时的目标（DATA §13.3） */
export const localData: DataApi = createLocalApi(store)

let current: DataApi = localData

/** 切换 data 转发到的实现；装配由前端适配文件做，src/data 不读构建变量 */
export function configureData(api: DataApi): void {
  current = api
}

/** 界面唯一入口：稳定对象，每次调用转发给当前实现（缺省 localData） */
export const data: DataApi = {
  ensureVisitor: (...a) => current.ensureVisitor(...a),
  getVisitor: (...a) => current.getVisitor(...a),
  updateVisitorName: (...a) => current.updateVisitorName(...a),
  getNearbySignals: (...a) => current.getNearbySignals(...a),
  emitSignal: (...a) => current.emitSignal(...a),
  collapseSignal: (...a) => current.collapseSignal(...a),
  getSignal: (...a) => current.getSignal(...a),
  listMySignals: (...a) => current.listMySignals(...a),
  respond: (...a) => current.respond(...a),
  listResponses: (...a) => current.listResponses(...a),
  accept: (...a) => current.accept(...a),
  decline: (...a) => current.decline(...a),
  getMeetRoom: (...a) => current.getMeetRoom(...a),
  getMeetRoomById: (...a) => current.getMeetRoomById(...a),
  listMyMeetRooms: (...a) => current.listMyMeetRooms(...a),
  getMeetRoomSnapshot: (...a) => current.getMeetRoomSnapshot(...a),
  listMeetMessages: (...a) => current.listMeetMessages(...a),
  sendMeetMessage: (...a) => current.sendMeetMessage(...a),
  report: (...a) => current.report(...a),
  block: (...a) => current.block(...a),
  wishBuddy: (...a) => current.wishBuddy(...a),
  listBuddies: (...a) => current.listBuddies(...a),
  removeBuddy: (...a) => current.removeBuddy(...a),
  searchPlaces: (...a) => current.searchPlaces(...a),
  createPost: (...a) => current.createPost(...a),
  listPosts: (...a) => current.listPosts(...a),
  getPost: (...a) => current.getPost(...a),
  deletePost: (...a) => current.deletePost(...a),
  setPostLike: (...a) => current.setPostLike(...a),
  setPostFavorite: (...a) => current.setPostFavorite(...a),
  listMarkedPosts: (...a) => current.listMarkedPosts(...a),
  createComment: (...a) => current.createComment(...a),
  deleteComment: (...a) => current.deleteComment(...a),
  listComments: (...a) => current.listComments(...a),
  listReplies: (...a) => current.listReplies(...a),
  getAccount: (...a) => current.getAccount(...a),
  sendAuthCode: (...a) => current.sendAuthCode(...a),
  authenticateWithCode: (...a) => current.authenticateWithCode(...a),
  upgradeGuestAccount: (...a) => current.upgradeGuestAccount(...a),
  bindIdentity: (...a) => current.bindIdentity(...a),
  verifyOldIdentityForRebind: (...a) => current.verifyOldIdentityForRebind(...a),
  rebindIdentity: (...a) => current.rebindIdentity(...a),
  unbindIdentity: (...a) => current.unbindIdentity(...a),
  updateProfile: (...a) => current.updateProfile(...a),
  checkSliceIdAvailability: (...a) => current.checkSliceIdAvailability(...a),
  adminAssignSliceId: (...a) => current.adminAssignSliceId(...a),
  requestAccountDeletion: (...a) => current.requestAccountDeletion(...a),
  cancelAccountDeletion: (...a) => current.cancelAccountDeletion(...a),
  setPassword: (...a) => current.setPassword(...a),
  startPasswordLogin: (...a) => current.startPasswordLogin(...a),
  completePasswordLogin: (...a) => current.completePasswordLogin(...a),
  getUserProfile: (...a) => current.getUserProfile(...a),
  listUserPosts: (...a) => current.listUserPosts(...a),
  followUser: (...a) => current.followUser(...a),
  unfollowUser: (...a) => current.unfollowUser(...a),
  listFollows: (...a) => current.listFollows(...a),
  getSocialCounts: (...a) => current.getSocialCounts(...a),
  getSocialRelations: (...a) => current.getSocialRelations(...a),
  listNotifications: (...a) => current.listNotifications(...a),
  getNotificationUnread: (...a) => current.getNotificationUnread(...a),
  markNotificationsRead: (...a) => current.markNotificationsRead(...a),
  getNotificationSettings: (...a) => current.getNotificationSettings(...a),
  setNotificationSettings: (...a) => current.setNotificationSettings(...a),
  getCommentContext: (...a) => current.getCommentContext(...a),
  getDirectPeerState: (...a) => current.getDirectPeerState(...a),
  listDirectConversations: (...a) => current.listDirectConversations(...a),
  getDirectConversation: (...a) => current.getDirectConversation(...a),
  listDirectMessages: (...a) => current.listDirectMessages(...a),
  sendDirectMessage: (...a) => current.sendDirectMessage(...a),
  markDirectConversationRead: (...a) => current.markDirectConversationRead(...a),
  ignoreDirectRequest: (...a) => current.ignoreDirectRequest(...a),
  deleteDirectConversation: (...a) => current.deleteDirectConversation(...a),
  getDmUnread: (...a) => current.getDmUnread(...a),
  getDmRequestPolicy: (...a) => current.getDmRequestPolicy(...a),
  setDmRequestPolicy: (...a) => current.setDmRequestPolicy(...a),
  unblock: (...a) => current.unblock(...a),
  listBlockedUsers: (...a) => current.listBlockedUsers(...a),
  getPrivacySettings: (...a) => current.getPrivacySettings(...a),
  setPrivacySettings: (...a) => current.setPrivacySettings(...a),
  searchUsers: (...a) => current.searchUsers(...a),
  searchPosts: (...a) => current.searchPosts(...a),
  editPost: (...a) => current.editPost(...a),
  recordPostView: (...a) => current.recordPostView(...a),
  getMyFootprint: (...a) => current.getMyFootprint(...a),
}

/**
 * 本机 store 里补上这位访客（DATA §29.1）：localPosts 恢复本机标记、评论、转换记录之前调。
 * 本机已有就什么都不做（local 模式恒如此）；没有时经当前实现读一次资料（site 模式即 GET /visitors/:id）补进本机 store。
 * 读不到或出错都静默返回：恢复入口见访客不在本机就什么都不做，不会报错
 */
export async function ensureLocalViewer(visitorId: string): Promise<void> {
  if (store.getVisitor(visitorId) !== null) return
  try {
    const visitor = await current.getVisitor(visitorId)
    if (!visitor || visitor.id !== visitorId || store.getVisitor(visitorId) !== null) return
    store.ensureVisitor({
      id: visitor.id,
      name: visitor.name,
      avatarSeed: visitor.avatarSeed,
      ageConfirmedAt: visitor.ageConfirmedAt,
    })
  } catch {
    // 站点读不到：本次不恢复，刷新后再试
  }
}

const RESTORED_ID_MAX = 64
/** 本机时钟回拨、跨设备时差的容忍度；再往后的 createdAt 视为写坏 */
const RESTORED_FUTURE_SKEW_MS = 24 * 60 * 60 * 1000

/** id：非空字符串、有长度上限、不冒充演示帖（demo- 开头会顶掉演示帖，换城市时又被当演示帖清掉） */
function isRestorableId(id: unknown): id is string {
  return typeof id === 'string' && id.length >= 1 && id.length <= RESTORED_ID_MAX && !id.startsWith('demo-')
}

/** createdAt：必须是 store 自己写出的 ISO 形式（与 toISOString 往返一致，排序按字符串才对），且不在太远的未来 */
function isRestorableCreatedAt(createdAt: unknown): createdAt is string {
  if (typeof createdAt !== 'string') return false
  const ms = Date.parse(createdAt)
  if (Number.isNaN(ms) || new Date(ms).toISOString() !== createdAt) return false
  return ms <= Date.now() + RESTORED_FUTURE_SKEW_MS
}

/**
 * 刷新后把本机保留的帖子恢复进本机 store（DATA §20.2）。只接受 isDemo 为假、作者是 visitorId 的记录；
 * 访客在本机 store 里不存在时返回空数组；单条结构不合规（含 id、createdAt 格式）则丢弃，不影响其余。
 */
export function restoreLocalPosts(visitorId: string, records: StoredPost[]): PostView[] {
  if (store.getVisitor(visitorId) === null) return []
  const restored: PostView[] = []
  for (const record of records) {
    if (typeof record !== 'object' || record === null) continue
    if ((record as { isDemo?: unknown }).isDemo === true) continue
    const author = (record as { visitorId?: unknown }).visitorId
    if (author !== undefined && author !== visitorId) continue
    if (!isRestorableId(record.id) || !isRestorableCreatedAt(record.createdAt)) continue
    try {
      const { id, text, images, slice, cityId, placeId, createdAt } = record
      // 标题类型不对或超长不丢整条，按没有标题处理；旧记录没有该字段（DATA §22.1）
      const rawTitle = (record as { title?: unknown }).title
      const title =
        typeof rawTitle === 'string' && normalizePostText({ title: rawTitle }).titleLength <= POST_TITLE_MAX ? rawTitle : null
      // 旧记录没有 aspect，不合规的也按缺省规则重算（DATA §21.1）
      const aspect = isPostAspect(record.aspect) ? record.aspect : undefined
      // 视频不合规或与图片并存：整条丢弃（DATA §23.1）；旧记录没有该字段
      const video = (record as { video?: PostVideo | null }).video ?? null
      if (video !== null && Array.isArray(images) && images.length > 0) continue
      // 编辑与浏览信息（DATA §38.1）：旧记录没有；非法值按缺省处理，不丢整条帖子
      const extra = record as { editedAt?: unknown; editCount?: unknown; viewCount?: unknown }
      const editedAt = isRestorableCreatedAt(extra.editedAt) ? extra.editedAt : null
      const editCount =
        typeof extra.editCount === 'number' && Number.isInteger(extra.editCount) && extra.editCount >= 0 && extra.editCount <= POST_EDIT_MAX
          ? extra.editCount
          : 0
      const viewCount =
        typeof extra.viewCount === 'number' && Number.isInteger(extra.viewCount) && extra.viewCount >= 0 && extra.viewCount <= POST_VIEW_COUNT_MAX
          ? extra.viewCount
          : 0
      const result = store.seed({
        posts: [
          { id, visitorId, title, text, images, video, slice, cityId, placeId, createdAt, aspect, editedAt, editCount, viewCount, isDemo: false },
        ],
      })
      restored.push(...result.posts)
    } catch {
      // 坏记录丢弃
    }
  }
  return restored
}

/** 恢复入口对输入数组先截断的最大扫描长度，防超大脏数据拖垮本机（3b L-5） */
const RESTORED_RAW_MAX = 2000

/** 每类标记最多恢复几条（DATA §25.2） */
const RESTORED_MARKS_MAX = 500

/** 标记里的帖子 id：非空字符串、有长度上限；演示帖 id 也收（演示帖可以同感、收藏、举报） */
function isMarkedPostId(id: unknown): id is string {
  return typeof id === 'string' && id.length >= 1 && id.length <= RESTORED_ID_MAX
}

/** 逐条校验同感或收藏记录；先截断输入上限，同一帖子只收第一条，合规的最多收 RESTORED_MARKS_MAX 条 */
function restorableMarks(raw: unknown): { postId: string; at: string }[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const result: { postId: string; at: string }[] = []
  for (const entry of (raw as unknown[]).slice(0, RESTORED_RAW_MAX)) {
    if (result.length >= RESTORED_MARKS_MAX) break
    if (typeof entry !== 'object' || entry === null) continue
    const { postId, at } = entry as { postId?: unknown; at?: unknown }
    if (!isMarkedPostId(postId) || !isRestorableCreatedAt(at) || seen.has(postId)) continue
    seen.add(postId)
    result.push({ postId, at })
  }
  return result
}

/**
 * 刷新后把本机保留的同感、收藏与举报隐藏恢复进本机 store（DATA §25.2），在 restoreLocalPosts 之后调。
 * 幂等：已有的同一条标记保持原样。单条不合规只丢那条；帖子此刻不存在的记录也收下（演示帖稍后才生成）。
 * 访客在本机 store 里不存在时返回 false，否则返回 true（含输入为空或全部不合规，3a L-8）。
 */
export function restoreLocalPostMarks(visitorId: string, marks: StoredPostMarks): boolean {
  if (store.getVisitor(visitorId) === null) return false
  if (typeof marks !== 'object' || marks === null) return true
  const raw = marks as { liked?: unknown; favorited?: unknown; hidden?: unknown }
  const hidden: string[] = []
  if (Array.isArray(raw.hidden)) {
    for (const postId of new Set((raw.hidden as unknown[]).slice(0, RESTORED_RAW_MAX))) {
      if (hidden.length >= RESTORED_MARKS_MAX) break
      if (isMarkedPostId(postId)) hidden.push(postId)
    }
  }
  store.importPostMarks(visitorId, { liked: restorableMarks(raw.liked), favorited: restorableMarks(raw.favorited), hidden })
  return true
}

/** 导出本人的同感、收藏（按点的时刻降序）与举报隐藏，前端存到本机（DATA §25.2）；访客不存在时三类都为空 */
export function exportLocalPostMarks(visitorId: string): StoredPostMarks {
  if (store.getVisitor(visitorId) === null) return { liked: [], favorited: [], hidden: [] }
  return store.exportPostMarks(visitorId)
}

/** 本人评论与评论举报隐藏各最多恢复几条（DATA §26.2） */
const RESTORED_COMMENTS_MAX = 500

/** 关联 id（帖子、父评论、被回复的评论）：不超过 64 位的非空字符串或 null；演示帖、演示评论的 id 也收 */
function isRestorableRef(id: unknown): id is string | null {
  return id === null || isMarkedPostId(id)
}

/** 逐条校验本人评论；先截断输入上限，同一 id 只收第一条，合规的最多收 RESTORED_COMMENTS_MAX 条 */
function restorableComments(raw: unknown): StoredComment[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const result: StoredComment[] = []
  for (const entry of (raw as unknown[]).slice(0, RESTORED_RAW_MAX)) {
    if (result.length >= RESTORED_COMMENTS_MAX) break
    if (typeof entry !== 'object' || entry === null) continue
    const { id, postId, parentId, replyToId, text, createdAt } = entry as Record<string, unknown>
    // 本人评论的 id 不能冒充演示评论（demo- 开头会顶掉同 id 的演示评论）
    if (!isRestorableId(id) || seen.has(id) || !isMarkedPostId(postId)) continue
    if (!isRestorableRef(parentId) || !isRestorableRef(replyToId) || !isRestorableCreatedAt(createdAt)) continue
    if (typeof text !== 'string') continue
    const normalized = normalizeCommentText(text)
    if (normalized.length < 1 || normalized.length > COMMENT_TEXT_MAX) continue
    seen.add(id)
    result.push({ id, postId, parentId, replyToId, text: normalized.text, createdAt })
  }
  return result
}

/**
 * 刷新后把本机保留的本人评论与评论举报隐藏恢复进本机 store（DATA §26.2），在 restoreLocalPostMarks 之后调。
 * 幂等：同 id 不重复。单条不合规只丢那条；不过敏感词与频控。帖子或父评论此刻不存在的也收下，等它们出现后生效。
 * 访客在本机 store 里不存在时返回 false，否则返回 true（含输入为空或全部不合规，3a L-8）。
 */
export function restoreLocalComments(visitorId: string, stored: StoredComments): boolean {
  if (store.getVisitor(visitorId) === null) return false
  if (typeof stored !== 'object' || stored === null) return true
  const raw = stored as { mine?: unknown; hidden?: unknown }
  const hidden: string[] = []
  if (Array.isArray(raw.hidden)) {
    for (const commentId of new Set((raw.hidden as unknown[]).slice(0, RESTORED_RAW_MAX))) {
      if (hidden.length >= RESTORED_COMMENTS_MAX) break
      if (isMarkedPostId(commentId)) hidden.push(commentId)
    }
  }
  store.importComments(visitorId, { mine: restorableComments(raw.mine), hidden })
  return true
}

/** 导出本人现存的评论（新的在前）与评论举报隐藏，前端存到本机（DATA §26.2）；访客不存在时两类都为空 */
export function exportLocalComments(visitorId: string): StoredComments {
  if (store.getVisitor(visitorId) === null) return { mine: [], hidden: [] }
  return store.exportComments(visitorId)
}

/** 转换记录最多恢复几条（DATA §27.2） */
const RESTORED_CONVERSIONS_MAX = 500

/**
 * 刷新后把本机保留的本人转换记录恢复进本机 store（DATA §27.2），在 restoreLocalPostMarks 之后调。
 * 先截到最多 RESTORED_CONVERSIONS_MAX 条再逐条校验（postId、signalId 为不超过 64 位的非空字符串，at 是严格 ISO 且不晚于当前 24 小时以上），
 * 单条不合规只丢那条；幂等（同 signalId 只收一次，已有的保持原样）；帖子此刻不存在的也收下（演示帖稍后才生成）。
 * 访客在本机 store 里不存在时返回 false，否则返回 true（含输入为空或全部不合规，3a L-8）。
 */
export function restoreLocalPostConversions(visitorId: string, records: StoredPostConversion[]): boolean {
  if (store.getVisitor(visitorId) === null) return false
  if (!Array.isArray(records)) return true
  const seen = new Set<string>()
  const accepted: StoredPostConversion[] = []
  for (const entry of (records as unknown[]).slice(0, RESTORED_CONVERSIONS_MAX)) {
    if (typeof entry !== 'object' || entry === null) continue
    const { postId, signalId, at } = entry as { postId?: unknown; signalId?: unknown; at?: unknown }
    if (!isMarkedPostId(postId) || !isMarkedPostId(signalId) || !isRestorableCreatedAt(at) || seen.has(signalId)) continue
    seen.add(signalId)
    accepted.push({ postId, signalId, at })
  }
  store.importPostConversions(visitorId, accepted)
  return true
}

/** 导出本人的转换记录（按 at 降序），前端存到本机（DATA §27.2）；访客不存在时为空 */
export function exportLocalPostConversions(visitorId: string): StoredPostConversion[] {
  if (store.getVisitor(visitorId) === null) return []
  return store.exportPostConversions(visitorId)
}

function isValidLatLng(lat: unknown, lng: unknown): lat is number {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  )
}

function isRestorableSignalStatus(status: unknown): status is StoredLocalSignal['status'] {
  return status === 'active' || status === 'collapsed' || status === 'expired'
}

function isRestorableResponseStatus(status: unknown): status is ResponseStatus {
  return status === 'pending' || status === 'accepted' || status === 'declined'
}

function restorableIdList(raw: unknown, max: number, selfId: string): string[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const result: string[] = []
  for (const id of (raw as unknown[]).slice(0, RESTORED_RAW_MAX)) {
    if (result.length >= max) break
    if (!isMarkedPostId(id) || id === selfId || seen.has(id)) continue
    seen.add(id)
    result.push(id)
  }
  return result
}

function restorableSignals(raw: unknown): StoredLocalSignal[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const result: StoredLocalSignal[] = []
  for (const entry of (raw as unknown[]).slice(0, RESTORED_RAW_MAX)) {
    if (result.length >= SESSION_SIGNALS_MAX) break
    if (typeof entry !== 'object' || entry === null) continue
    const {
      id,
      slice,
      lat,
      lng,
      placeLabel,
      note,
      need,
      ttlMinutes,
      sourcePostId,
      status,
      createdAt,
      expiresAt,
      endedAt,
    } = entry as Record<string, unknown>
    if (!isRestorableId(id) || seen.has(id)) continue
    if (typeof slice !== 'string' || !SLICES.some((item) => item.key === slice)) continue
    if (!isValidLatLng(lat, lng)) continue
    if (typeof placeLabel !== 'string') continue
    const trimmedPlace = placeLabel.trim()
    if (trimmedPlace.length === 0 || [...trimmedPlace].length > 30) continue
    if (typeof note !== 'string') continue
    const trimmedNote = note.trim()
    if ([...trimmedNote].length > SIGNAL_NOTE_MAX) continue
    if (typeof need !== 'number' || !Number.isInteger(need) || need < 1 || need > 9) continue
    if (typeof ttlMinutes !== 'number' || !(TTL_MINUTES as readonly number[]).includes(ttlMinutes)) continue
    if (sourcePostId !== null && sourcePostId !== undefined && !isMarkedPostId(sourcePostId)) continue
    if (!isRestorableSignalStatus(status)) continue
    if (!isRestorableCreatedAt(createdAt) || !isRestorableCreatedAt(expiresAt)) continue
    const createdMs = Date.parse(createdAt)
    const expiresMs = Date.parse(expiresAt)
    if (expiresMs < createdMs) continue
    let cleanEndedAt: string | null = null
    if (endedAt !== null && endedAt !== undefined) {
      if (status === 'active') continue
      if (!isRestorableCreatedAt(endedAt) || Date.parse(endedAt) < createdMs) continue
      cleanEndedAt = endedAt
    }
    seen.add(id)
    result.push({
      id,
      slice: slice as SliceKey,
      lat,
      lng: lng as number,
      placeLabel: trimmedPlace,
      note: trimmedNote,
      need,
      ttlMinutes: ttlMinutes as TtlMinutes,
      sourcePostId: sourcePostId === undefined ? null : sourcePostId,
      status,
      createdAt,
      expiresAt,
      endedAt: cleanEndedAt,
    })
  }
  return result
}

function restorableResponses(raw: unknown): StoredLocalResponse[] {
  if (!Array.isArray(raw)) return []
  const seenIds = new Set<string>()
  const seenSignals = new Set<string>()
  const result: StoredLocalResponse[] = []
  for (const entry of (raw as unknown[]).slice(0, RESTORED_RAW_MAX)) {
    if (result.length >= SESSION_RESPONSES_MAX) break
    if (typeof entry !== 'object' || entry === null) continue
    const { id, signalId, status, createdAt } = entry as Record<string, unknown>
    if (!isRestorableId(id) || seenIds.has(id)) continue
    if (!isMarkedPostId(signalId) || seenSignals.has(signalId)) continue
    if (!isRestorableResponseStatus(status)) continue
    if (!isRestorableCreatedAt(createdAt)) continue
    seenIds.add(id)
    seenSignals.add(signalId)
    result.push({ id, signalId, status, createdAt })
  }
  return result
}

/** 导出本人会话数据（非演示信号、回应、拉黑、搭子、意愿，DATA §31）；访客不存在时返回全空数组 */
export function exportLocalSession(visitorId: string): StoredLocalSession {
  if (store.getVisitor(visitorId) === null) {
    return { signals: [], responses: [], blockedIds: [], buddyIds: [], wishedIds: [] }
  }
  return store.exportSession(visitorId)
}

/**
 * 刷新后把本机保留的会话数据恢复进本机 store（DATA §31）。
 * 访客不在本机返回 false；先截断各数组上限再逐条校验（不合规单条丢弃不影响其余），导入后返回 true。
 */
export function restoreLocalSession(visitorId: string, raw: unknown): boolean {
  if (store.getVisitor(visitorId) === null) return false
  if (typeof raw !== 'object' || raw === null) return true
  const input = raw as Record<string, unknown>
  store.importSession(visitorId, {
    signals: restorableSignals(input.signals),
    responses: restorableResponses(input.responses),
    blockedIds: restorableIdList(input.blockedIds, SESSION_BLOCKED_MAX, visitorId),
    buddyIds: restorableIdList(input.buddyIds, SESSION_BUDDIES_MAX, visitorId),
    wishedIds: restorableIdList(input.wishedIds, SESSION_WISHED_MAX, visitorId),
  })
  return true
}

/** 导出本机账号注册表（DATA §32.5）：最多保留 STORED_ACCOUNTS_MAX 条，不含坐标或明文手机号/邮箱/验证码 */
export function exportLocalAccounts(): StoredAccountRecord[] {
  return store.exportAccounts()
}

/**
 * 刷新后把本机保留的账号注册表恢复进本机 store（DATA §32.5），同步补建或更新对应 Visitor 记录。
 * 逐条严格校验格式、ISO 时间、64 位哈希、引力号与凭证唯一性，脏条目单条丢弃不影响其余，返回实际导入条数。
 */
export function restoreLocalAccounts(raw: unknown): number {
  if (!Array.isArray(raw)) return 0
  return store.importAccounts(raw as StoredAccountRecord[])
}

/** 导出本机关注关系（DATA §33.4）：仅保留非演示发起方的关注记录（含对演示作者的关注），最多 STORED_FOLLOWS_MAX 条 */
export function exportLocalFollows(): StoredFollowRecord[] {
  return store.exportFollows()
}

/**
 * 刷新后把本机保留的关注关系恢复进本机 store（DATA §33.4）。
 * 先截断至 RESTORED_RAW_MAX 再逐条严格校验 ID、非自关注与 ISO 时间，最多导入 STORED_FOLLOWS_MAX 条，返回实际导入条数。
 * 允许目标演示作者此刻尚未加载（稍后 syncDemoPosts 生成后生效）。
 */
export function restoreLocalFollows(raw: unknown): number {
  if (!Array.isArray(raw)) return 0
  const seen = new Set<string>()
  const accepted: StoredFollowRecord[] = []
  for (const entry of (raw as unknown[]).slice(0, RESTORED_RAW_MAX)) {
    if (accepted.length >= STORED_FOLLOWS_MAX) break
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) continue
    const { followerId, followeeId, createdAt } = entry as Record<string, unknown>
    if (!isMarkedPostId(followerId) || !isMarkedPostId(followeeId) || followerId === followeeId) continue
    if (followerId.startsWith('demo-')) continue
    if (!isRestorableCreatedAt(createdAt)) continue
    const key = `${followerId}:${followeeId}`
    if (seen.has(key)) continue
    seen.add(key)
    accepted.push({ followerId, followeeId, createdAt })
  }
  return store.importFollows(accepted)
}

/** 通知记录里的 id（通知、发起人、帖子、评论、信号）：1–64 位字母数字、下划线、连字符；演示 id 也收 */
const NOTIFICATION_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/

function isNotificationId(id: unknown): id is string {
  return typeof id === 'string' && NOTIFICATION_ID_PATTERN.test(id)
}

function isNotificationRef(id: unknown): id is string | null {
  return id === null || isNotificationId(id)
}

/** 各类型必须有、必须没有的引用（DATA §34.2）：结构对不上的条目丢弃 */
const NOTIFICATION_REF_SHAPE: Readonly<
  Record<NotificationKind, { post: boolean; comment: boolean; replyTarget: boolean; signal: boolean; aggregated: boolean }>
> = {
  follow: { post: false, comment: false, replyTarget: false, signal: false, aggregated: false },
  like: { post: true, comment: false, replyTarget: false, signal: false, aggregated: true },
  favorite: { post: true, comment: false, replyTarget: false, signal: false, aggregated: true },
  comment: { post: true, comment: true, replyTarget: false, signal: false, aggregated: false },
  reply: { post: true, comment: true, replyTarget: true, signal: false, aggregated: false },
  conversion: { post: true, comment: false, replyTarget: false, signal: true, aggregated: false },
  achievement: { post: false, comment: false, replyTarget: false, signal: false, aggregated: false },
}

function restorableNotification(entry: unknown, recipientId: string, retentionCutoffMs: number): StoredNotification | null {
  if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) return null
  const { id, kind, actorIds, postId, commentId, replyTargetId, signalId, achievement, read, createdAt, updatedAt } =
    entry as Record<string, unknown>
  if (!isNotificationId(id)) return null
  if (typeof kind !== 'string' || !(NOTIFICATION_KINDS as readonly string[]).includes(kind)) return null
  const shape = NOTIFICATION_REF_SHAPE[kind as NotificationKind]
  // achievement 无发起人（DATA §38.3）：actorIds 必须为空，且带合法的成就 key；其余类型 achievement 必须缺省或 null
  const isAchievement = kind === 'achievement'
  if (isAchievement) {
    if (!Array.isArray(actorIds) || actorIds.length !== 0) return null
    if (typeof achievement !== 'string' || !(ACHIEVEMENT_KEYS as readonly string[]).includes(achievement)) return null
  } else if (achievement !== undefined && achievement !== null) {
    return null
  }
  if (!isAchievement) {
    if (!Array.isArray(actorIds) || actorIds.length < 1 || actorIds.length > NOTIFICATION_ACTORS_MAX) return null
    if (!shape.aggregated && actorIds.length !== 1) return null
  }
  if (!(actorIds as unknown[]).every((actor) => isNotificationId(actor) && actor !== recipientId)) return null
  if (new Set(actorIds as unknown[]).size !== (actorIds as unknown[]).length) return null
  if (!isNotificationRef(postId) || !isNotificationRef(commentId)) return null
  if (!isNotificationRef(replyTargetId) || !isNotificationRef(signalId)) return null
  if ((postId !== null) !== shape.post || (commentId !== null) !== shape.comment) return null
  if ((replyTargetId !== null) !== shape.replyTarget || (signalId !== null) !== shape.signal) return null
  if (typeof read !== 'boolean') return null
  if (!isRestorableCreatedAt(createdAt) || !isRestorableCreatedAt(updatedAt)) return null
  const updatedMs = Date.parse(updatedAt)
  if (updatedMs < Date.parse(createdAt) || updatedMs < retentionCutoffMs) return null
  return {
    id,
    kind: kind as NotificationKind,
    actorIds: [...(actorIds as string[])],
    postId,
    commentId,
    replyTargetId,
    signalId,
    achievement: isAchievement ? (achievement as AchievementKey) : null,
    read,
    createdAt,
    updatedAt,
  }
}

/** 导出收件人的本机通知与免打扰设置（DATA §34.4）；访客不存在时为空列表与默认设置。不含坐标、凭证与文本快照 */
export function exportLocalNotifications(recipientId: string): StoredNotificationState {
  return store.exportNotifications(recipientId)
}

/**
 * 刷新后把本机保留的通知恢复进本机 store（DATA §34.4），在 follows / comments 恢复之后调。
 * 先截断输入再逐条校验：kind 枚举、ID 格式、各类型的引用结构、严格 ISO 时间且不晚于未来 24h、updatedAt 不早于 createdAt、
 * actorIds 无重复且 1–NOTIFICATION_ACTORS_MAX 个且不含收件人本人、超过保留期的丢弃；同 id 只收第一条，最多 STORED_NOTIFICATIONS_MAX 条。
 * settings 只取五个分组键的布尔值（旧记录缺 system 键时沿用本机当前设置，缺省 false）。非法条目逐条丢弃，不整体失败。
 * 访客在本机 store 里不存在时返回 false，否则返回 true（含输入为空或全部不合规）。
 */
export function restoreLocalNotifications(recipientId: string, raw: unknown): boolean {
  if (typeof recipientId !== 'string' || store.getVisitor(recipientId) === null) return false
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return true
  const input = raw as { items?: unknown; settings?: unknown }
  // 缺的或非布尔的分组沿用本机当前设置（缺省全 false）
  const settings: NotificationSettings = store.getNotificationSettings(recipientId)
  if (typeof input.settings === 'object' && input.settings !== null && !Array.isArray(input.settings)) {
    for (const group of NOTIFICATION_GROUPS) {
      const value = (input.settings as Record<string, unknown>)[group]
      if (typeof value === 'boolean') settings[group] = value
    }
  }
  const items: StoredNotification[] = []
  if (Array.isArray(input.items)) {
    const cutoff = Date.now() - NOTIFICATION_RETENTION_DAYS * 24 * 60 * 60 * 1000
    const seen = new Set<string>()
    for (const entry of (input.items as unknown[]).slice(0, RESTORED_RAW_MAX)) {
      if (items.length >= STORED_NOTIFICATIONS_MAX) break
      const record = restorableNotification(entry, recipientId, cutoff)
      if (!record || seen.has(record.id)) continue
      seen.add(record.id)
      items.push(record)
    }
  }
  store.importNotifications(recipientId, { items, settings })
  return true
}

function isRestorableDmId(id: unknown): id is string {
  return isNotificationId(id) && !id.startsWith('demo-')
}

function isRestorableDmPolicy(policy: unknown): policy is DmRequestPolicy {
  return policy === 'everyone' || policy === 'following' || policy === 'none'
}

function isRestorableNullableTime(val: unknown): val is string | null {
  return val === null || isRestorableCreatedAt(val)
}

/** 导出本机全部文字私信会话与消息请求隐私策略（DATA §35.4），不含坐标、凭证 */
export function exportLocalDirectMessages(): StoredDmState {
  return store.exportDirectMessages()
}

/**
 * 刷新后把本机保留的私信会话与请求策略恢复进本机 store（DATA §35.4），在 accounts 与 follows 恢复之后调。
 * 校验 policy 枚举、ID 格式、严格 ISO 时间（不晚于未来 24h）、消息长度上限、去重 aId < bId 配对、
 * 跳过已拉黑/不存在账号或自己与自己、裁剪至 STORED_DM_CONVERSATIONS_MAX / STORED_DM_MESSAGES_PER_CONV_MAX；
 * 非法条目逐条丢弃，不整体失败，返回实际导入会话条数。
 */
export function restoreLocalDirectMessages(raw: unknown): number {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return 0
  const input = raw as { conversations?: unknown; policies?: unknown }

  const policies: Record<string, DmRequestPolicy> = {}
  if (typeof input.policies === 'object' && input.policies !== null && !Array.isArray(input.policies)) {
    for (const [visitorId, policy] of Object.entries(input.policies).slice(0, RESTORED_RAW_MAX)) {
      if (!isRestorableDmId(visitorId) || !isRestorableDmPolicy(policy)) continue
      policies[visitorId] = policy
    }
  }

  const conversations: StoredDirectConversation[] = []
  if (Array.isArray(input.conversations)) {
    const seenConvIds = new Set<string>()
    const seenPairs = new Set<string>()
    const seenMsgIds = new Set<string>()
    for (const entry of (input.conversations as unknown[]).slice(0, RESTORED_RAW_MAX)) {
      if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) continue
      const rec = entry as Record<string, unknown>
      const { id, aId, bId, status, requestInitiatorId, ignoredByRecipientAt, deletedBeforeA, deletedBeforeB, readAtA, readAtB, createdAt, updatedAt, messages } =
        rec
      if (!isRestorableDmId(id) || !isRestorableDmId(aId) || !isRestorableDmId(bId)) continue
      if (aId >= bId) continue
      const pair = `${aId}|${bId}`
      if (seenConvIds.has(id) || seenPairs.has(pair)) continue
      if (status !== 'request' && status !== 'normal') continue
      if (status === 'request') {
        if (requestInitiatorId !== aId && requestInitiatorId !== bId) continue
      } else if (requestInitiatorId !== null && requestInitiatorId !== aId && requestInitiatorId !== bId) {
        continue
      }
      if (!isRestorableCreatedAt(createdAt) || !isRestorableCreatedAt(updatedAt)) continue
      if (Date.parse(updatedAt) < Date.parse(createdAt)) continue
      if (
        !isRestorableNullableTime(ignoredByRecipientAt) ||
        !isRestorableNullableTime(deletedBeforeA) ||
        !isRestorableNullableTime(deletedBeforeB) ||
        !isRestorableNullableTime(readAtA) ||
        !isRestorableNullableTime(readAtB)
      ) {
        continue
      }
      if (!Array.isArray(messages) || messages.length === 0) continue

      const validMessages: StoredDirectMessage[] = []
      const convMsgIds = new Set<string>()
      for (const rawMsg of (messages as unknown[]).slice(0, RESTORED_RAW_MAX)) {
        if (typeof rawMsg !== 'object' || rawMsg === null || Array.isArray(rawMsg)) continue
        const m = rawMsg as Record<string, unknown>
        if (!isRestorableDmId(m.id) || convMsgIds.has(m.id) || seenMsgIds.has(m.id)) continue
        if (m.senderId !== aId && m.senderId !== bId) continue
        if (!isRestorableCreatedAt(m.createdAt) || typeof m.isRequest !== 'boolean') continue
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
          isRequest: m.isRequest,
        })
      }
      if (validMessages.length === 0) continue
      validMessages.sort((x, y) => Date.parse(x.createdAt) - Date.parse(y.createdAt) || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0))
      const trimmedMessages =
        status === 'request' ? validMessages.slice(-1) : validMessages.slice(-STORED_DM_MESSAGES_PER_CONV_MAX)
      for (const m of trimmedMessages) seenMsgIds.add(m.id)
      const latestAt = trimmedMessages[trimmedMessages.length - 1]!.createdAt
      const finalUpdatedAt = Date.parse(updatedAt) >= Date.parse(latestAt) ? updatedAt : latestAt

      seenConvIds.add(id)
      seenPairs.add(pair)
      conversations.push({
        id,
        aId,
        bId,
        status,
        requestInitiatorId: requestInitiatorId as string | null,
        ignoredByRecipientAt: status === 'normal' ? null : ignoredByRecipientAt,
        deletedBeforeA,
        deletedBeforeB,
        readAtA,
        readAtB,
        createdAt,
        updatedAt: finalUpdatedAt,
        messages: trimmedMessages,
      })
    }
    conversations.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id))
  }

  return store.importDirectMessages({
    conversations: conversations.slice(0, STORED_DM_CONVERSATIONS_MAX),
    policies,
  })
}

/** 导出本机用户的隐私开关（DATA §36.3）；访客不存在或为演示访客时返回全 false 默认值 */
export function exportLocalPrivacySettings(visitorId: string): PrivacySettings {
  if (typeof visitorId !== 'string') return { hideFollowLists: false, hideFromNicknameSearch: false }
  return store.exportPrivacySettings(visitorId)
}

/**
 * 刷新后把本机保留的隐私开关恢复进本机 store（DATA §36.3）。
 * 校验访客存在且非演示、只读取布尔键、忽略非法键值；访客不存在、为演示访客或输入非普通对象时返回 false，正常恢复返回 true。
 */
export function restoreLocalPrivacySettings(visitorId: string, raw: unknown): boolean {
  if (typeof visitorId !== 'string') return false
  const visitor = store.getVisitor(visitorId)
  if (!visitor || visitor.isDemo) return false
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return false
  const input = raw as Record<string, unknown>
  const patch: PrivacySettingsPatch = {}
  if (typeof input.hideFollowLists === 'boolean') patch.hideFollowLists = input.hideFollowLists
  if (typeof input.hideFromNicknameSearch === 'boolean') patch.hideFromNicknameSearch = input.hideFromNicknameSearch
  return store.importPrivacySettings(visitorId, patch)
}

/**
 * 导出本人的碰面记录（真实，最新 STORED_MEETUPS_MAX 条）与真实成就（DATA §38.2）；演示一律不导出。
 * 不含地点、坐标、消息文本；访客不存在时为空。
 */
export function exportLocalFootprint(visitorId: string): StoredFootprintState {
  if (typeof visitorId !== 'string') return { meetups: [], achievements: [] }
  return store.exportFootprint(visitorId)
}

/**
 * 刷新后把本机保留的碰面记录与真实成就恢复进本机 store（DATA §38.2），在 localSession 之后、notifications 之前调。
 * 先截断（最多扫 RESTORED_RAW_MAX 条）再逐条校验：ID 格式（不冒充演示）、切片枚举、严格 ISO 且不晚于未来 24h、
 * initiatorId / responderId 必须有一方是该访客且互不相同、成就 key 枚举且去重；非法条目逐条丢弃。
 * 碰面记录按 id 幂等（多个本机账号各存一份同一房间时只保留一条）。访客不在本机返回 false，否则返回 true。
 */
export function restoreLocalFootprint(visitorId: string, raw: unknown): boolean {
  if (typeof visitorId !== 'string' || store.getVisitor(visitorId) === null) return false
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return true
  const input = raw as { meetups?: unknown; achievements?: unknown }
  const sliceKeys = new Set<string>(SLICES.map((item) => item.key))
  const meetups: StoredMeetup[] = []
  if (Array.isArray(input.meetups)) {
    const seen = new Set<string>()
    for (const entry of (input.meetups as unknown[]).slice(0, RESTORED_RAW_MAX)) {
      if (meetups.length >= STORED_MEETUPS_MAX) break
      if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) continue
      const { id, signalId, slice, initiatorId, responderId, sourcePostId, metAt } = entry as Record<string, unknown>
      if (!isRestorableId(id) || seen.has(id) || !isRestorableId(signalId)) continue
      if (!isRestorableId(initiatorId) || !isRestorableId(responderId) || initiatorId === responderId) continue
      if (initiatorId !== visitorId && responderId !== visitorId) continue
      if (typeof slice !== 'string' || !sliceKeys.has(slice)) continue
      if (sourcePostId !== null && !isMarkedPostId(sourcePostId)) continue
      if (!isRestorableCreatedAt(metAt)) continue
      seen.add(id)
      meetups.push({ id, signalId, slice: slice as SliceKey, initiatorId, responderId, sourcePostId, metAt })
    }
  }
  const achievements: StoredAchievement[] = []
  if (Array.isArray(input.achievements)) {
    const seen = new Set<string>()
    for (const entry of (input.achievements as unknown[]).slice(0, RESTORED_RAW_MAX)) {
      if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) continue
      const { key, unlockedAt } = entry as Record<string, unknown>
      if (typeof key !== 'string' || !(ACHIEVEMENT_KEYS as readonly string[]).includes(key) || seen.has(key)) continue
      if (!isRestorableCreatedAt(unlockedAt)) continue
      seen.add(key)
      achievements.push({ key: key as StoredAchievement['key'], unlockedAt })
    }
  }
  store.importFootprint(visitorId, { meetups, achievements })
  return true
}

/** 导出本人 24 小时内的浏览去重记录（DATA §38.2）；只给本人去重用，访客不存在时为空 */
export function exportLocalPostViews(viewerId: string): StoredPostView[] {
  if (typeof viewerId !== 'string') return []
  return store.exportPostViews(viewerId)
}

/**
 * 刷新后把本机保留的浏览去重记录恢复进本机 store（DATA §38.2），在 footprint 之后调。
 * 先截断再逐条校验（帖子 id 格式、严格 ISO 且不晚于未来 24h），同帖只收一条，超过去重窗口的丢弃；访客不在本机返回 false。
 */
export function restoreLocalPostViews(viewerId: string, raw: unknown): boolean {
  if (typeof viewerId !== 'string' || store.getVisitor(viewerId) === null) return false
  if (!Array.isArray(raw)) return true
  const seen = new Set<string>()
  const records: StoredPostView[] = []
  for (const entry of (raw as unknown[]).slice(0, RESTORED_RAW_MAX)) {
    if (records.length >= STORED_POST_VIEWS_MAX) break
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) continue
    const { postId, at } = entry as Record<string, unknown>
    if (!isMarkedPostId(postId) || seen.has(postId) || !isRestorableCreatedAt(at)) continue
    seen.add(postId)
    records.push({ postId, at })
  }
  store.importPostViews(viewerId, records)
  return true
}

/** 导出一篇本机帖子的完整可持久化字段（含 editedAt / editCount / viewCount，DATA §38.5）；演示帖、已删帖、不存在返回 null */
export function exportLocalPost(postId: string): StoredPost | null {
  return store.exportStoredPost(postId)
}
