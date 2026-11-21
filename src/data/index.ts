import { createLocalApi, type DataApi } from './api'
import {
  COMMENT_TEXT_MAX,
  createMemoryStore,
  isPostAspect,
  normalizeCommentText,
  normalizePostText,
  POST_TITLE_MAX,
  type PostVideo,
  type PostView,
  type StoredComment,
  type StoredComments,
  type StoredPost,
  type StoredPostConversion,
  type StoredPostMarks,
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
      const result = store.seed({
        posts: [{ id, visitorId, title, text, images, video, slice, cityId, placeId, createdAt, aspect, isDemo: false }],
      })
      restored.push(...result.posts)
    } catch {
      // 坏记录丢弃
    }
  }
  return restored
}

/** 每类标记最多恢复几条（DATA §25.2） */
const RESTORED_MARKS_MAX = 500

/** 标记里的帖子 id：非空字符串、有长度上限；演示帖 id 也收（演示帖可以同感、收藏、举报） */
function isMarkedPostId(id: unknown): id is string {
  return typeof id === 'string' && id.length >= 1 && id.length <= RESTORED_ID_MAX
}

/** 逐条校验同感或收藏记录；同一帖子只收第一条，合规的最多收 RESTORED_MARKS_MAX 条 */
function restorableMarks(raw: unknown): { postId: string; at: string }[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const result: { postId: string; at: string }[] = []
  for (const entry of raw as unknown[]) {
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
 * 访客在本机 store 里不存在时什么都不做。
 */
export function restoreLocalPostMarks(visitorId: string, marks: StoredPostMarks): void {
  if (store.getVisitor(visitorId) === null) return
  if (typeof marks !== 'object' || marks === null) return
  const raw = marks as { liked?: unknown; favorited?: unknown; hidden?: unknown }
  const hidden: string[] = []
  if (Array.isArray(raw.hidden)) {
    for (const postId of new Set(raw.hidden as unknown[])) {
      if (hidden.length >= RESTORED_MARKS_MAX) break
      if (isMarkedPostId(postId)) hidden.push(postId)
    }
  }
  store.importPostMarks(visitorId, { liked: restorableMarks(raw.liked), favorited: restorableMarks(raw.favorited), hidden })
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

/** 逐条校验本人评论；同一 id 只收第一条，合规的最多收 RESTORED_COMMENTS_MAX 条 */
function restorableComments(raw: unknown): StoredComment[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const result: StoredComment[] = []
  for (const entry of raw as unknown[]) {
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
 * 访客在本机 store 里不存在时什么都不做。
 */
export function restoreLocalComments(visitorId: string, stored: StoredComments): void {
  if (store.getVisitor(visitorId) === null) return
  if (typeof stored !== 'object' || stored === null) return
  const raw = stored as { mine?: unknown; hidden?: unknown }
  const hidden: string[] = []
  if (Array.isArray(raw.hidden)) {
    for (const commentId of new Set(raw.hidden as unknown[])) {
      if (hidden.length >= RESTORED_COMMENTS_MAX) break
      if (isMarkedPostId(commentId)) hidden.push(commentId)
    }
  }
  store.importComments(visitorId, { mine: restorableComments(raw.mine), hidden })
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
 * 访客在本机 store 里不存在时什么都不做。信号本身不恢复，只恢复「已促成 N 个信号」的计数依据
 */
export function restoreLocalPostConversions(visitorId: string, records: StoredPostConversion[]): void {
  if (store.getVisitor(visitorId) === null) return
  if (!Array.isArray(records)) return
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
}

/** 导出本人的转换记录（按 at 降序），前端存到本机（DATA §27.2）；访客不存在时为空 */
export function exportLocalPostConversions(visitorId: string): StoredPostConversion[] {
  if (store.getVisitor(visitorId) === null) return []
  return store.exportPostConversions(visitorId)
}
