import {
  ensureLocalViewer,
  exportLocalAccounts,
  exportLocalComments,
  exportLocalDirectMessages,
  exportLocalFootprint,
  exportLocalNotifications,
  exportLocalPost,
  exportLocalPostConversions,
  exportLocalPostMarks,
  exportLocalPostViews,
  exportLocalPrivacySettings,
  exportLocalSession,
  restoreLocalComments,
  restoreLocalDirectMessages,
  restoreLocalFootprint,
  restoreLocalNotifications,
  restoreLocalPostConversions,
  restoreLocalPostMarks,
  restoreLocalPostViews,
  restoreLocalPosts,
  restoreLocalPrivacySettings,
  restoreLocalSession,
  type PostView,
  type StoredPost,
} from '@/data'
import { getDataMode, resumeLocalDemoPartner } from '@/app/dataMode'
import { bootstrapLocalAccounts, persistLocalFollows } from '@/app/shell/identity'
import { emitLocalWrite } from '@/app/shell/localWrites'
import { storage } from '@/app/storage'
import { forgetImages, idbKeyOf, rememberImages, toStoredImage } from '@/app/plaza/localMedia'
import { BY_VISITOR, IMAGES, POSTS, openPlazaDb, openPlazaDbStatus, runTx } from '@/app/plaza/plazaDb'

/**
 * 自己发的帖子刷新后保留（DATA §20.2）：浏览器专属适配文件。只在 local（与 fallback）模式存取帖子；
 * site 模式帖子在站点上，这里只管演示帖的标记、评论与转换记录（DATA §29.2）。
 * createPost 成功后把图片和记录一起落盘；访客就绪后读出并交给 restoreLocalPosts 放回本机 store；deletePost 成功后一起删掉。
 * IndexedDB 不可用时这些都静默跳过：照常发帖，只是刷新后不保留（发帖抽屉里有一句说明）。
 *
 * 多个标签页同时开着也不能丢图，靠两条规矩（都别拆开）：
 * 1. 图片和引用它的记录永远在同一个读写事务里写入或删除，库里不会出现「有图没记录」的中间状态；
 * 2. 孤儿清理的读记录、读图片键、删除也在同一个读写事务里。IndexedDB 让范围重叠的读写事务排队执行，
 *    别的标签页的发帖只会整个落在清理之前或之后，插不进中间。
 *
 * 视频帖（DATA §23.2）：视频文件与封面帧和图片一样存进 images 表（ArrayBuffer + 类型，键是 ref 里的 key），
 * 同样和记录同一个事务。「被引用」的口径包括 video.ref 与 video.posterRef，孤儿清理不会误删。
 */
interface PostRecord {
  id: string
  visitorId: string
  post: StoredPost
}

/** 帖子在本机库里占的所有 key：图片、视频文件、视频封面帧 */
function mediaKeysOf(post: Pick<PostView, 'images' | 'video'>): string[] {
  const refs = post.images.map((image) => image.ref)
  if (post.video) refs.push(post.video.ref, post.video.posterRef)
  return refs.map(idbKeyOf).filter((key): key is string => key !== null)
}

/**
 * 仅开发环境：?simulate=quota 让发帖落盘的事务在写完之后自己中止，走一遍「写不下」的真实回滚路径（E2E 与截图自查用）。
 * 生产构建中恒为 false。
 */
function simulateQuota(): boolean {
  if (!import.meta.env.DEV) return false
  return new URLSearchParams(window.location.search).get('simulate') === 'quota'
}

/**
 * 落盘结果：saved 写进去了；unavailable 本机库整个用不了（无痕窗口等，本来就说过刷新后不保留）；
 * failed 库能用但这次没写进去（配额满等），事务已整体回滚，库里没有这篇的任何东西。
 */
export type CommitResult = 'saved' | 'unavailable' | 'failed'

/**
 * 发帖落盘（数据层 createPost 成功之后调用）：图片和记录一个事务写入，要么都在要么都不在。
 * 任何一步失败（转换、写图、写记录）就整体不保留，不会留下有记录没图的帖子。
 * 图片、视频先放进内存缓存，落盘失败这次打开期间也照常能看（视频帖写不下时由发帖抽屉删帖并 forgetImages）。
 */
/** api 模式所有业务数据均在独立后端，不触发本机演示/IndexedDB/localStorage 持久化 */
const isApiMode = () => getDataMode() === 'api'
/** site 与 api 均为远端模式：帖子与本机会话不存本机 IndexedDB */
const isRemoteMode = () => {
  const m = getDataMode()
  return m === 'site' || m === 'api'
}

export async function commitLocalPost(
  visitorId: string,
  post: PostView,
  media: readonly { key: string; blob: Blob }[],
): Promise<CommitResult> {
  if (isRemoteMode()) return 'saved'
  emitLocalWrite()
  rememberImages(media)
  const db = await openPlazaDb()
  if (!db) return 'unavailable'
  // 持久化字段一律以数据层导出为准（DATA §38.6）：含 editCount / viewCount / editedAt，不再从 PostView 拼
  const stored = exportLocalPost(post.id)
  if (!stored) return 'failed'
  const record: PostRecord = { id: post.id, visitorId, post: stored }
  const abort = simulateQuota()
  try {
    // 事务里不能等别的异步操作，先把文件都转成可存的形式
    const files = await Promise.all(media.map(async ({ key, blob }) => ({ key, value: await toStoredImage(blob) })))
    await runTx(db, [IMAGES, POSTS], 'readwrite', (tx) => {
      const table = tx.objectStore(IMAGES)
      for (const { key, value } of files) table.put(value, key)
      tx.objectStore(POSTS).put(record)
      if (abort) tx.abort()
    })
    return 'saved'
  } catch {
    return 'failed'
  }
}

/**
 * 删掉一条本机记录和它的图片（数据层删除成功之后调用），同一个事务：记录没删掉时图片也留着，不会留下破图帖。
 * site 模式帖子不在本机、环境无 IndexedDB（unavailable: true，本来就没存）或删干净了返回 true；
 * 库打开超时/出错（unavailable: false，M3.5-1 N-1）或事务失败返回 false = 本机副本可能还在，刷新后可能回来。
 */
export async function removeLocalPost(post: PostView): Promise<boolean> {
  const keys = mediaKeysOf(post)
  forgetImages(keys)
  if (isRemoteMode()) return true
  const { db, unavailable } = await openPlazaDbStatus()
  if (!db) return unavailable
  try {
    await runTx(db, [IMAGES, POSTS], 'readwrite', (tx) => {
      tx.objectStore(POSTS).delete(post.id)
      const table = tx.objectStore(IMAGES)
      for (const key of keys) table.delete(key)
    })
    return true
  } catch {
    return false
  }
}

async function readRecords(visitorId: string): Promise<StoredPost[]> {
  const db = await openPlazaDb()
  if (!db) return []
  try {
    const rows = await runTx<unknown[]>(db, POSTS, 'readonly', (tx) =>
      tx.objectStore(POSTS).index(BY_VISITOR).getAll(visitorId),
    )
    const posts: StoredPost[] = []
    for (const row of rows ?? []) {
      const record = row as Partial<PostRecord> | null
      if (record && record.visitorId === visitorId && typeof record.post === 'object' && record.post !== null) {
        posts.push(record.post)
      }
    }
    return posts
  } catch {
    return []
  }
}

/**
 * 本机所有帖子记录（不分访客）引用的 key（图片、视频、封面帧）：同一台设备换过身份，旧身份的文件也还被它的记录引用着。
 * 只要有一条记录看不懂（格式升级、被改坏）就返回 null：这时说不清哪些文件还在用，整轮不清。
 */
function referencedImageKeys(rows: readonly unknown[]): Set<string> | null {
  const keys = new Set<string>()
  const add = (ref: unknown): boolean => {
    if (typeof ref !== 'string') return false
    const key = idbKeyOf(ref)
    if (key) keys.add(key)
    return true
  }
  for (const row of rows) {
    const post = (row as Partial<PostRecord> | null)?.post as { images?: unknown; video?: unknown } | undefined
    const images = post?.images
    if (!Array.isArray(images)) return null
    for (const image of images as unknown[]) {
      if (!add((image as { ref?: unknown } | null)?.ref)) return null
    }
    // 旧记录没有 video 字段；有就必须两个引用都读得懂
    const video = post?.video
    if (video === undefined || video === null) continue
    if (typeof video !== 'object') return null
    const { ref, posterRef } = video as { ref?: unknown; posterRef?: unknown }
    if (!add(ref) || !add(posterRef)) return null
  }
  return keys
}

/** 收集本机账号注册表与当前内存账号引用的自定义头像键（DATA §32.5），防止刷新时被孤儿清理误删 */
function collectReferencedAvatarKeys(target: Set<string>): void {
  for (const acc of storage.getAccounts()) {
    if (typeof acc.avatarUrl === 'string') {
      const key = idbKeyOf(acc.avatarUrl)
      if (key) target.add(key)
    }
  }
  for (const acc of exportLocalAccounts()) {
    if (typeof acc.avatarUrl === 'string') {
      const key = idbKeyOf(acc.avatarUrl)
      if (key) target.add(key)
    }
  }
}

/**
 * 清掉没有任何帖子记录与账号头像引用的图片（旧版本发帖中途失败或未清干净留下的孤儿）。
 * 读记录、读图片键、删除都在同一个读写事务里（见文件头第 2 条）；读不出、看不懂就不清，宁可多占空间。
 */
async function pruneOrphanImages(): Promise<void> {
  const db = await openPlazaDb()
  if (!db) return
  try {
    await runTx(db, [IMAGES, POSTS], 'readwrite', (tx) => {
      const table = tx.objectStore(IMAGES)
      const rows = tx.objectStore(POSTS).getAll()
      rows.onsuccess = () => {
        const referenced = referencedImageKeys(rows.result as unknown[])
        if (!referenced) return
        collectReferencedAvatarKeys(referenced)
        const stored = table.getAllKeys()
        stored.onsuccess = () => {
          for (const key of stored.result) {
            if (typeof key === 'string' && !referenced.has(key)) table.delete(key)
          }
        }
      }
    })
  } catch {
    // 清不掉只是多占一点空间
  }
}

/**
 * 本机保留的标记已经恢复进本机 store 的访客（code 审查 P-1）：只有在这里的访客才往本机写标记。
 * 恢复没成（本机 store 里没补上这位访客等）就一直不写，免得一份空导出盖掉存着的同感、收藏、举报隐藏。
 */
const marksReady = new Set<string>()

/** 同上，本人评论（DATA §26.2）：恢复生效之后才往本机写 */
const commentsReady = new Set<string>()

/** 同上，本人「转成信号」的转换记录（DATA §27.2）：恢复生效之后才往本机写 */
const conversionsReady = new Set<string>()

/** 同上，local / fallback 模式的本机会话（信号、回应、拉黑、搭子，DATA §31）：恢复生效之后才往本机写 */
const sessionReady = new Set<string>()

/** 同上，local / fallback 模式的隐私开关（DATA §36.4）：恢复生效之后才往本机写 */
const privacyReady = new Set<string>()

/** 本机互动通知（DATA §34.6）：每个收件人每次页面加载只恢复一次；恢复生效（收件人在本机 store 里）之后才往本机写 */
const notificationsAttempted = new Set<string>()
const notificationsReady = new Set<string>()
/** 上一次写进本机的内容：没变就不再写（轮询每 15 秒一次，不必每次都写 localStorage） */
const notificationsWritten = new Map<string, string>()

/**
 * 本机组局足迹与浏览去重记录（DATA §38.5）：与通知同一套规矩，当前访客与本机其他账号各一份；
 * 恢复生效（访客在本机 store 里）之后才往本机写，内容没变不写。
 */
const footprintReady = new Set<string>()
const footprintWritten = new Map<string, string>()
const postViewsReady = new Set<string>()
const postViewsWritten = new Map<string, string>()

function restoreFootprintFor(id: string): void {
  if (footprintReady.has(id)) return
  if (restoreLocalFootprint(id, storage.getFootprint(id))) footprintReady.add(id)
}

function restorePostViewsFor(id: string): void {
  if (postViewsReady.has(id)) return
  if (restoreLocalPostViews(id, storage.getPostViews(id))) postViewsReady.add(id)
}

/** 本机私信（DATA §35.5）：全局键 gs.dm，在 accounts 与 follows 恢复之后只恢复一次；未恢复完不写入 */
let dmRestored = false
let dmReady = false
let dmWritten: string | null = null
let dmTimer: ReturnType<typeof setTimeout> | null = null

function restoreDmOnce(): void {
  if (dmRestored || isRemoteMode()) return
  dmRestored = true
  const raw = storage.getDm()
  if (raw !== null) restoreLocalDirectMessages(raw)
  dmReady = true
}

/**
 * 把本机保留的隐私开关放回本机 store（DATA §36.4）：仅在 local / fallback 模式下对当前访客与本机账号恢复。
 * 已有存储且访客暂不在 store 里时暂不放行写入，避免后续空写覆盖。
 */
function restorePrivacyFor(id: string): void {
  if (privacyReady.has(id)) return
  const raw = storage.getPrivacySettings(id)
  if (raw !== null) {
    if (restoreLocalPrivacySettings(id, raw)) privacyReady.add(id)
    return
  }
  privacyReady.add(id)
}

/**
 * 把本机保留的通知放回本机 store（DATA §34.4、§34.6）：在标记、评论、本机会话之后，关注在外壳引入时已恢复。
 * 收件人此刻不在本机 store 里（还没建好）就先不算尝试过，下次落盘前再试。
 */
function restoreNotificationsFor(recipientId: string): void {
  if (notificationsAttempted.has(recipientId)) return
  const raw = storage.getNotifications(recipientId)
  if (!restoreLocalNotifications(recipientId, raw)) return
  notificationsAttempted.add(recipientId)
  notificationsReady.add(recipientId)
}

/**
 * 顺序固定（DATA §25.2、§26.2、§27.2、§29.1、§31、code 审查 P-1）：先确保访客在本机 store 里（ensureLocalViewer：site 模式补本机访客，
 * local 模式什么都不做）→ 恢复帖子 → 恢复标记 → 恢复评论 → 恢复转换记录 → 恢复本机会话（仅 local / fallback）。
 * site 模式的帖子与会话在站点上（DATA §29.2、§31）：不读、不恢复、不写本机帖子记录与本机会话；演示帖上的标记、评论、转换记录照旧本机保留。
 * fallback（退回本机演示）按 local 处理：帖子与会话都存在本机，照常存取。
 * 3a L-8：直接依据各 restoreLocal* 返回值（访客存在即 true，即使条目全不合规或为空）决定是否放行写入，不再用「导出非空」判断。
 */
async function restore(visitorId: string): Promise<void> {
  if (isApiMode()) return
  const isSite = getDataMode() === 'site'
  const records = isSite ? [] : await readRecords(visitorId)
  const otherAccountPosts: { visitorId: string; records: StoredPost[] }[] = []
  if (!isSite) {
    bootstrapLocalAccounts()
    const seenIds = new Set<string>([visitorId])
    const otherIds: string[] = []
    for (const acc of storage.getAccounts()) {
      if (!seenIds.has(acc.id)) {
        seenIds.add(acc.id)
        otherIds.push(acc.id)
      }
    }
    if (otherIds.length > 0) {
      const loaded = await Promise.all(
        otherIds.map(async (id) => ({ visitorId: id, records: await readRecords(id) })),
      )
      for (const entry of loaded) {
        if (entry.records.length > 0) otherAccountPosts.push(entry)
      }
    }
  }
  const marks = storage.getPostMarks(visitorId)
  const comments = storage.getComments(visitorId)
  const conversions = storage.getPostConversions(visitorId)
  const session = isSite ? null : storage.getLocalSession(visitorId)
  const privacy = isSite ? null : storage.getPrivacySettings(visitorId)
  // 补不上（站点暂时连不上）也往下走：后面的 restoreLocal* 会返回 false，不放行写入
  if (
    records.length > 0 ||
    marks !== null ||
    comments !== null ||
    conversions !== null ||
    session !== null ||
    privacy !== null
  ) {
    await ensureLocalViewer(visitorId).catch(() => undefined)
  }
  if (!isSite && otherAccountPosts.length > 0) {
    for (const entry of otherAccountPosts) {
      await ensureLocalViewer(entry.visitorId).catch(() => undefined)
    }
  }
  if (records.length > 0) restoreLocalPosts(visitorId, records)
  for (const entry of otherAccountPosts) {
    restoreLocalPosts(entry.visitorId, entry.records)
  }
  if (marks !== null) {
    if (restoreLocalPostMarks(visitorId, marks)) marksReady.add(visitorId)
  } else {
    marksReady.add(visitorId)
  }
  if (comments !== null) {
    if (restoreLocalComments(visitorId, comments)) commentsReady.add(visitorId)
  } else {
    commentsReady.add(visitorId)
  }
  // 转换记录在标记之后恢复（DATA §27.2）；帖子此刻不在的（演示帖稍后才生成）数据层也收下
  if (conversions !== null) {
    if (restoreLocalPostConversions(visitorId, conversions)) conversionsReady.add(visitorId)
  } else {
    conversionsReady.add(visitorId)
  }
  // 本机会话只在 local / fallback 模式恢复与写入（DATA §31），恢复成功后补排演示伙伴动作；
  // 必须严格在 restoreNotificationsFor 之前执行，确保导入通知时能过滤已拉黑发起人（code-v1.1-2 L-2）
  if (!isSite) {
    if (session !== null) {
      if (restoreLocalSession(visitorId, session)) {
        sessionReady.add(visitorId)
        resumeLocalDemoPartner(visitorId)
      }
    } else {
      sessionReady.add(visitorId)
    }
    restorePrivacyFor(visitorId)
    for (const acc of storage.getAccounts()) {
      if (acc.id !== visitorId) restorePrivacyFor(acc.id)
    }
  }
  // 组局足迹 → 浏览去重记录（DATA §38.5）：在本机会话之后、互动通知之前；当前访客与本机其他账号各一份
  if (!isSite) {
    restoreFootprintFor(visitorId)
    for (const acc of storage.getAccounts()) restoreFootprintFor(acc.id)
    restorePostViewsFor(visitorId)
    for (const acc of storage.getAccounts()) restorePostViewsFor(acc.id)
  }
  // 互动通知最后恢复（DATA §34.6：在 follows / comments / session 之后）：当前访客与本机其他账号各一份，同机切换账号时互相产生的通知不丢
  if (!isSite) {
    restoreNotificationsFor(visitorId)
    for (const acc of storage.getAccounts()) restoreNotificationsFor(acc.id)
    // 文字私信在 accounts / follows / session 之后恢复（DATA §35.5）
    restoreDmOnce()
  }
  // 清孤儿图片与恢复结果无关，不等它（code 审查 S-3）：IndexedDB 打开卡住时恢复不必多等一次 3 秒超时。
  // 发帖写图片与帖子在同一个读写事务里，和这次清理按事务排队，不会误删新帖的图片
  void pruneOrphanImages().catch(() => undefined)
}

/**
 * 同感、收藏、举报帖子、删帖成功之后调（DATA §25.2）：把本人此刻的标记整份导出存进本机。
 * 先等这位访客的恢复做完（恢复中点的同感，等恢复完再一起导出）；恢复没成就不写。
 * 存不下时 storage 静默失败，只是刷新后不保留。
 */
export async function persistPostMarks(visitorId: string): Promise<void> {
  if (isApiMode()) return
  emitLocalWrite()
  await restoreLocalPostsOnce(visitorId)
  if (!marksReady.has(visitorId)) return
  storage.setPostMarks(visitorId, exportLocalPostMarks(visitorId))
}

/**
 * 发评论、删评论、举报评论、删帖成功之后调（DATA §26.2）：把本人此刻的评论与评论举报隐藏整份存进本机。
 * 同 persistPostMarks：先等恢复做完，恢复没成就不写；存不下时静默失败。
 */
export async function persistComments(visitorId: string): Promise<void> {
  if (isApiMode()) return
  emitLocalWrite()
  await restoreLocalPostsOnce(visitorId)
  if (!commentsReady.has(visitorId)) return
  storage.setComments(visitorId, exportLocalComments(visitorId))
}

/**
 * 带引用的信号发出成功、删帖成功之后调（DATA §27.2）：把本人此刻的转换记录整份存进本机，
 * 刷新后「已促成 N 个信号」不丢。同 persistPostMarks：先等恢复做完，恢复没成就不写；存不下时静默失败。
 */
export async function persistPostConversions(visitorId: string): Promise<void> {
  if (isApiMode()) return
  emitLocalWrite()
  await restoreLocalPostsOnce(visitorId)
  if (!conversionsReady.has(visitorId)) return
  storage.setPostConversions(visitorId, exportLocalPostConversions(visitorId))
}

/**
 * 信号、回应、拉黑、搭子变动之后调（DATA §31）：仅在 local / fallback 模式把本人此刻会话整份存进本机
 * （只含 200m 网格坐标信号与 id，绝不含精确坐标）；site / api 模式空操作，不污染 localStorage。
 */
export async function persistLocalSession(visitorId: string): Promise<void> {
  if (isApiMode()) return
  emitLocalWrite()
  if (getDataMode() === 'site') return
  await restoreLocalPostsOnce(visitorId)
  if (!sessionReady.has(visitorId)) return
  storage.setLocalSession(visitorId, exportLocalSession(visitorId))
}

/**
 * 隐私开关变动后调（DATA §36.4）：仅在 local / fallback 模式持久化（先等恢复完成，避免写空）。
 */
export async function persistPrivacySettings(visitorId: string): Promise<void> {
  if (isApiMode()) return
  emitLocalWrite()
  if (getDataMode() === 'site') return
  await restoreLocalPostsOnce(visitorId)
  if (!privacyReady.has(visitorId)) {
    restorePrivacyFor(visitorId)
    if (!privacyReady.has(visitorId)) return
  }
  storage.setPrivacySettings(visitorId, exportLocalPrivacySettings(visitorId))
}

/**
 * 互动通知落盘（DATA §34.6）：仅 local / fallback。当前访客与 gs.accounts 里本机其他账号各存一份
 * （A 关注了同机的 B，B 的通知也要留住）。先等当前访客的恢复做完；恢复没成的收件人不写，免得空导出盖掉存着的通知。
 * 内容没变就跳过；存不下时静默失败。
 */
export async function persistLocalNotifications(visitorId: string): Promise<void> {
  if (isRemoteMode()) return
  await restoreLocalPostsOnce(visitorId)
  const ids = new Set<string>([visitorId])
  for (const acc of storage.getAccounts()) ids.add(acc.id)
  for (const id of ids) {
    restoreNotificationsFor(id)
    if (!notificationsReady.has(id)) continue
    const state = exportLocalNotifications(id)
    const serialized = JSON.stringify(state)
    if (notificationsWritten.get(id) === serialized) continue
    notificationsWritten.set(id, serialized)
    storage.setNotifications(id, state)
  }
}

/**
 * 组局足迹与浏览去重记录落盘（DATA §38.5）：仅 local / fallback。当前访客与 gs.accounts 里本机其他账号各存一份；
 * 先等当前访客的恢复做完，恢复没成的不写；内容没变就跳过；存不下时静默失败。
 */
export async function persistLocalFootprint(visitorId: string): Promise<void> {
  if (isRemoteMode()) return
  await restoreLocalPostsOnce(visitorId)
  const ids = new Set<string>([visitorId])
  for (const acc of storage.getAccounts()) ids.add(acc.id)
  for (const id of ids) {
    restoreFootprintFor(id)
    if (footprintReady.has(id)) {
      const state = exportLocalFootprint(id)
      const serialized = JSON.stringify(state)
      if (footprintWritten.get(id) !== serialized) {
        footprintWritten.set(id, serialized)
        storage.setFootprint(id, state)
      }
    }
    restorePostViewsFor(id)
    if (postViewsReady.has(id)) {
      const views = exportLocalPostViews(id)
      const serialized = JSON.stringify(views)
      if (postViewsWritten.get(id) !== serialized) {
        postViewsWritten.set(id, serialized)
        storage.setPostViews(id, views)
      }
    }
  }
}

let footprintTimer: ReturnType<typeof setTimeout> | null = null

/** 去抖落盘足迹与浏览记录（≤ 1s）：通知轮询每次刷新、浏览上报之后调；导出是内存操作，内容没变不写 */
export function scheduleFootprintPersist(visitorId: string): void {
  if (isRemoteMode()) return
  if (footprintTimer) clearTimeout(footprintTimer)
  footprintTimer = setTimeout(() => {
    footprintTimer = null
    void persistLocalFootprint(visitorId).catch(() => undefined)
  }, 800)
}

/**
 * 重写一篇本机帖子的记录（DATA §38.5）：editPost 成功、recordPostView 之后调，去抖 ≤ 1s。
 * 只改库里已有的记录（作者是本机账号的帖子才在库里），文件不动；演示帖、站点帖、库里没有的跳过。
 */
const rewriteTimers = new Map<string, ReturnType<typeof setTimeout>>()
export function scheduleLocalPostRewrite(postId: string): void {
  if (isRemoteMode()) return
  const pending = rewriteTimers.get(postId)
  if (pending) clearTimeout(pending)
  rewriteTimers.set(
    postId,
    setTimeout(() => {
      rewriteTimers.delete(postId)
      void rewriteLocalPost(postId).catch(() => undefined)
    }, 600),
  )
}

async function rewriteLocalPost(postId: string): Promise<void> {
  const stored = exportLocalPost(postId)
  if (!stored) return
  const db = await openPlazaDb()
  if (!db) return
  await runTx(db, POSTS, 'readwrite', (tx) => {
    const table = tx.objectStore(POSTS)
    const request = table.get(postId)
    request.onsuccess = () => {
      const record = request.result as Partial<PostRecord> | undefined
      if (!record || record.id !== postId || typeof record.visitorId !== 'string') return
      table.put({ id: postId, visitorId: record.visitorId, post: stored } satisfies PostRecord)
    }
  })
}

let notificationsTimer: ReturnType<typeof setTimeout> | null = null

/** 去抖落盘（≤ 1s，DATA §34.6）：轮询结果变化、本机写操作、标记已读、改免打扰之后调 */
export function scheduleNotificationsPersist(visitorId: string): void {
  if (isRemoteMode()) return
  if (notificationsTimer) clearTimeout(notificationsTimer)
  notificationsTimer = setTimeout(() => {
    notificationsTimer = null
    void persistLocalNotifications(visitorId).catch(() => undefined)
  }, 800)
}

/**
 * 私信会话与请求策略落盘（DATA §35.5）：仅 local / fallback 模式。
 * 内容未变化时跳过写入；写操作后立即调用，轮询时通过 scheduleDirectMessagesPersist 去抖。
 */
export async function persistDirectMessages(visitorId?: string): Promise<void> {
  if (isRemoteMode()) return
  if (dmTimer) {
    clearTimeout(dmTimer)
    dmTimer = null
  }
  if (visitorId) await restoreLocalPostsOnce(visitorId)
  else bootstrapLocalAccounts()
  restoreDmOnce()
  if (!dmReady) return
  const state = exportLocalDirectMessages()
  const serialized = JSON.stringify(state)
  if (dmWritten === serialized) return
  dmWritten = serialized
  storage.setDm(state)
}

/** 去抖落盘私信（≤ 1s，DATA §35.5） */
export function scheduleDirectMessagesPersist(visitorId?: string): void {
  if (isRemoteMode()) return
  if (dmTimer) clearTimeout(dmTimer)
  dmTimer = setTimeout(() => {
    dmTimer = null
    void persistDirectMessages(visitorId).catch(() => undefined)
  }, 800)
}

/** 私信写操作成功后调用：通知外壳立即刷新未读数并落盘 gs.dm */
export function commitDmWrite(visitorId: string): void {
  if (isApiMode()) return
  emitLocalWrite()
  void persistDirectMessages(visitorId)
}

const restoring = new Map<string, Promise<void>>()

/**
 * 每个访客每次页面加载只恢复一次（外壳进入后就开始，广场页取列表前再等它一下）。
 * 恢复失败不影响使用：最多是刷新前发的帖子这次看不到。api 模式直接返回，不触达本机演示或 IndexedDB。
 */
export function restoreLocalPostsOnce(visitorId: string): Promise<void> {
  if (isApiMode()) return Promise.resolve()
  let pending = restoring.get(visitorId)
  if (!pending) {
    pending = restore(visitorId).catch(() => undefined)
    restoring.set(visitorId, pending)
  }
  return pending
}

/**
 * 游客「登录已有账号并合并数据」切换到 toVisitorId 时的本机落盘归并（DATA §32.5）：
 * 1. 先确保 toVisitorId 在本机原有的历史帖子与附表已恢复（与刚从 fromVisitorId 合并进内存的数据取并集）；
 * 2. 把 IndexedDB POSTS 表中 visitorId === fromVisitorId 的帖子记录改写归属到 toVisitorId；
 * 3. 将合并后的 marks / comments / conversions / localSession 持久化到 toVisitorId 名下，并清除 fromVisitorId 的旧键。
 * api 模式仅迁移设备本地草稿与清除原游客本地搜索历史等设备级附表。
 */
export async function migrateLocalVisitorData(fromVisitorId: string, toVisitorId: string): Promise<void> {
  if (!fromVisitorId || !toVisitorId || fromVisitorId === toVisitorId) return
  if (isApiMode()) {
    await (await import('@/app/plaza/drafts')).moveDrafts(fromVisitorId, toVisitorId)
    storage.clearVisitorArtifacts(fromVisitorId)
    return
  }
  const isSite = getDataMode() === 'site'
  if (!isSite && !privacyReady.has(toVisitorId)) {
    const current = exportLocalPrivacySettings(toVisitorId)
    const stored = storage.getPrivacySettings(toVisitorId)
    const combined = {
      hideFollowLists: current.hideFollowLists || stored?.hideFollowLists === true,
      hideFromNicknameSearch: current.hideFromNicknameSearch || stored?.hideFromNicknameSearch === true,
    }
    restoreLocalPrivacySettings(toVisitorId, combined)
    privacyReady.add(toVisitorId)
  }
  await restoreLocalPostsOnce(toVisitorId)

  if (!isSite) {
    const db = await openPlazaDb()
    if (db) {
      try {
        await runTx(db, POSTS, 'readwrite', (tx) => {
          const store = tx.objectStore(POSTS)
          const req = store.index(BY_VISITOR).getAll(fromVisitorId)
          req.onsuccess = () => {
            for (const raw of (req.result as unknown[]) ?? []) {
              const record = raw as Partial<PostRecord> | null
              if (record && typeof record.id === 'string' && record.visitorId === fromVisitorId && record.post) {
                store.put({ id: record.id, visitorId: toVisitorId, post: record.post } satisfies PostRecord)
              }
            }
          }
        })
      } catch {
        // IndexedDB 改写失败不影响当次内存态使用
      }
    }
  }

  marksReady.add(toVisitorId)
  commentsReady.add(toVisitorId)
  conversionsReady.add(toVisitorId)
  storage.setPostMarks(toVisitorId, exportLocalPostMarks(toVisitorId))
  storage.setComments(toVisitorId, exportLocalComments(toVisitorId))
  storage.setPostConversions(toVisitorId, exportLocalPostConversions(toVisitorId))
  if (!isSite) {
    sessionReady.add(toVisitorId)
    storage.setLocalSession(toVisitorId, exportLocalSession(toVisitorId))
    privacyReady.add(toVisitorId)
    storage.setPrivacySettings(toVisitorId, exportLocalPrivacySettings(toVisitorId))
    // 游客的通知已由数据层迁到账号名下（DATA §34.3）：账号那份整份落盘，游客的键随附表一起清掉
    notificationsAttempted.add(toVisitorId)
    notificationsReady.add(toVisitorId)
    const notifications = exportLocalNotifications(toVisitorId)
    notificationsWritten.set(toVisitorId, JSON.stringify(notifications))
    storage.setNotifications(toVisitorId, notifications)
    // 碰面记录、成就、浏览去重记录已由数据层迁到账号名下（DATA §38.2）：账号那份整份落盘
    footprintReady.add(toVisitorId)
    postViewsReady.add(toVisitorId)
    const footprint = exportLocalFootprint(toVisitorId)
    footprintWritten.set(toVisitorId, JSON.stringify(footprint))
    storage.setFootprint(toVisitorId, footprint)
    const views = exportLocalPostViews(toVisitorId)
    postViewsWritten.set(toVisitorId, JSON.stringify(views))
    storage.setPostViews(toVisitorId, views)
  }
  // 草稿箱（DATA §38.4）：游客的草稿改挂到账号名下（超过上限只留最新的）
  // 草稿模块（含压缩 / 裁剪）不进首包：用到时才加载（DATA §40.4）
  await (await import('@/app/plaza/drafts')).moveDrafts(fromVisitorId, toVisitorId)

  storage.clearVisitorArtifacts(fromVisitorId)
  footprintReady.delete(fromVisitorId)
  footprintWritten.delete(fromVisitorId)
  postViewsReady.delete(fromVisitorId)
  postViewsWritten.delete(fromVisitorId)
  notificationsAttempted.delete(fromVisitorId)
  notificationsReady.delete(fromVisitorId)
  notificationsWritten.delete(fromVisitorId)
  marksReady.delete(fromVisitorId)
  commentsReady.delete(fromVisitorId)
  conversionsReady.delete(fromVisitorId)
  sessionReady.delete(fromVisitorId)
  privacyReady.delete(fromVisitorId)
  restoring.delete(fromVisitorId)
  persistLocalFollows()
  if (!isSite) void persistDirectMessages(toVisitorId)
}

/**
 * 账号 7 天注销冷静期期满并彻底清理后，移除该访客在本机 IndexedDB 与 localStorage 残留的帖子、媒体及附表（DATA §32.5）。
 */
export async function purgeDeletedVisitorLocalData(visitorId: string): Promise<void> {
  storage.clearVisitorArtifacts(visitorId)
  footprintReady.delete(visitorId)
  footprintWritten.delete(visitorId)
  postViewsReady.delete(visitorId)
  postViewsWritten.delete(visitorId)
  // 草稿箱在 IndexedDB（DATA §38.4）：该账号的全部草稿及其文件
  await (await import('@/app/plaza/drafts')).deleteAllDrafts(visitorId)
  notificationsReady.delete(visitorId)
  notificationsWritten.delete(visitorId)
  marksReady.delete(visitorId)
  commentsReady.delete(visitorId)
  conversionsReady.delete(visitorId)
  sessionReady.delete(visitorId)
  privacyReady.delete(visitorId)
  restoring.delete(visitorId)

  if (isRemoteMode()) return
  const db = await openPlazaDb()
  if (db) {
    try {
      const removedMedia: string[] = []
      await runTx(db, [IMAGES, POSTS], 'readwrite', (tx) => {
        const postsStore = tx.objectStore(POSTS)
        const imagesStore = tx.objectStore(IMAGES)
        const req = postsStore.index(BY_VISITOR).getAll(visitorId)
        req.onsuccess = () => {
          for (const raw of (req.result as unknown[]) ?? []) {
            const record = raw as Partial<PostRecord> | null
            if (!record || typeof record.id !== 'string' || record.visitorId !== visitorId) continue
            postsStore.delete(record.id)
            if (record.post && typeof record.post === 'object') {
              for (const key of mediaKeysOf(record.post as Pick<PostView, 'images' | 'video'>)) {
                imagesStore.delete(key)
                removedMedia.push(key)
              }
            }
          }
        }
      })
      if (removedMedia.length > 0) forgetImages(removedMedia)
    } catch {
      // 静默兜底
    }
  }
  persistLocalFollows()
  if (!isRemoteMode()) void persistDirectMessages()
}
