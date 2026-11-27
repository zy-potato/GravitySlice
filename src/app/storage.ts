import {
  RADIUS_OPTIONS,
  SLICES,
  STORED_FOLLOWS_MAX,
  type PrivacySettings,
  type RadiusMeters,
  type SliceKey,
  type StoredAccountRecord,
  type StoredComments,
  type StoredDmState,
  type StoredFollowRecord,
  type StoredFootprintState,
  type StoredLocalSession,
  type StoredNotificationState,
  type StoredPostConversion,
  type StoredPostMarks,
  type StoredPostView,
} from '@/data'
import { isAvatarSeed, isVisitorId, isVisitorKey } from '@/lib/id'
import { findPlace } from '@/lib/location'

/**
 * 本地持久化：只用 DATA.md §9.5 列出的 gs.* 键。
 * 禁止存精确坐标、禁止存他人数据。隐私窗口 / 禁用存储时读写静默失败，界面照常可用。
 */
/**
 * 原点记忆（DATA §9.5、§19.3）：内置地点存 id；定位或搜索到的地点存 200m 网格坐标。
 * label 只有搜索到的地点才有（地点名，恢复时照样显示）；旧数据没有 label，按「上次定位附近」恢复。
 */
export type StoredOrigin = { placeId: string } | { lat: number; lng: number; snapped: true; label?: string }

/** 本人资料缓存（DATA §11.2、§11.6）：只存本人，不存他人任何数据 */
export interface StoredProfile {
  name: string
  avatarSeed: string
  ageConfirmedAt: string
}

/** 代号上限与数据层一致：按码位计 20 字 */
const NAME_MAX = 20
/** 原点 label 上限与地点搜索结果的名称一致（DATA §19.1 PLACE_NAME_MAX） */
const ORIGIN_LABEL_MAX = 40
/** 本机账号注册表上限（DATA §32.5） */
const ACCOUNTS_MAX = 20

const KEYS = {
  visitorId: 'gs.visitorId',
  visitorKey: 'gs.visitorKey',
  profile: 'gs.profile',
  registeredHint: 'gs.registeredHint',
  accounts: 'gs.accounts',
  follows: 'gs.follows',
  /** 本机文字私信与请求策略（仅 local / fallback 模式读写，DATA §35.5） */
  dm: 'gs.dm',
  origin: 'gs.origin',
  radius: 'gs.radius',
  recentPlaces: 'gs.recentPlaces',
  slice: 'gs.slice',
  demoHidden: 'gs.demoHidden',
  demoBannerClosed: 'gs.demoBannerClosed',
  /** 后接访客 id：每位访客一份（DATA §25.2） */
  postMarksPrefix: 'gs.postMarks.',
  /** 后接访客 id：本人的评论与评论举报隐藏（DATA §26.2） */
  commentsPrefix: 'gs.comments.',
  /** 后接访客 id：本人「转成信号」的转换记录（DATA §27.2） */
  postConversionsPrefix: 'gs.postConversions.',
  /** 后接访客 id：local / fallback 模式的本机会话（200m 网格坐标信号、回应、拉黑、搭子，绝不含精确坐标，DATA §31） */
  localSessionPrefix: 'gs.localSession.',
  /** 后接收件人 id：本机互动通知与免打扰（只存引用 id 与时刻，不含文本快照、坐标与凭证，DATA §34.6） */
  notificationsPrefix: 'gs.notifications.',
  /** 后接访客 id：local / fallback 模式的隐私开关（仅含两个布尔字段，绝不含坐标或凭证，DATA §36.4） */
  privacyPrefix: 'gs.privacy.',
  /** 后接访客 id：/search 页的本机搜索历史（只存规范化搜索词与时间，绝不含坐标、结果或凭证，DATA §37.4） */
  searchHistoryPrefix: 'gs.searchHistory.',
  /** 后接访客 id：本人参与的真实碰面记录与真实成就（不含地点、坐标、消息文本，DATA §38.5） */
  footprintPrefix: 'gs.footprint.',
  /** 后接访客 id：本人 24 小时内的帖子浏览去重记录（只有帖子 id 与时刻，DATA §38.5） */
  postViewsPrefix: 'gs.postViews.',
  /** 后接访客 id：「系统通知横幅」开关（只存布尔，DATA §38.5） */
  systemNotifyPrefix: 'gs.systemNotify.',
  /** 待重试清理的本地头像媒体引用队列（code-v1.1-7 L-3，仅放 idb: 引用） */
  pendingAvatarCleanup: 'gs.pendingAvatarCleanup',
} as const

function readRaw(key: string): string | null {
  try {
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}

function read(key: string): unknown {
  const raw = readRaw(key)
  if (raw === null) return null
  try {
    return JSON.parse(raw) as unknown
  } catch {
    return null
  }
}

/** 字符串原样存（gs.visitorId、gs.visitorKey、gs.slice），其余 JSON 序列化 */
function write(key: string, value: unknown) {
  try {
    window.localStorage.setItem(key, typeof value === 'string' ? value : JSON.stringify(value))
  } catch {
    // 存储不可用时只是不记忆，不影响当次使用
  }
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function remove(key: string) {
  try {
    window.localStorage.removeItem(key)
  } catch {
    // 同 write
  }
}

function parseProfile(value: unknown): StoredProfile | null {
  if (typeof value !== 'object' || value === null) return null
  const v = value as Record<string, unknown>
  const { name, avatarSeed, ageConfirmedAt } = v
  if (typeof name !== 'string') return null
  const trimmed = name.trim()
  if (!trimmed || [...trimmed].length > NAME_MAX) return null
  if (!isAvatarSeed(avatarSeed)) return null
  if (typeof ageConfirmedAt !== 'string' || Number.isNaN(Date.parse(ageConfirmedAt))) return null
  return { name: trimmed, avatarSeed, ageConfirmedAt }
}

export const RECENT_PLACES_MAX = 5

/** 本机搜索历史（DATA §37.4）：最新在前，最多 10 条 */
export interface SearchHistoryEntry {
  q: string
  at: string
}
export const SEARCH_HISTORY_MAX = 10
/** 与 POST_SEARCH_QUERY_MAX 一致：按码点计 20 字 */
const SEARCH_HISTORY_QUERY_MAX = 20

function parseSearchHistory(value: unknown): SearchHistoryEntry[] | null {
  if (!Array.isArray(value)) return null
  const out: SearchHistoryEntry[] = []
  const seen = new Set<string>()
  for (const item of value) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) return null
    const { q, at } = item as Record<string, unknown>
    if (typeof q !== 'string' || typeof at !== 'string') return null
    const trimmed = q.trim()
    if (!trimmed || [...trimmed].length > SEARCH_HISTORY_QUERY_MAX || Number.isNaN(Date.parse(at))) return null
    const key = trimmed.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ q: trimmed, at })
    if (out.length === SEARCH_HISTORY_MAX) break
  }
  return out
}

export const storage = {
  /** 访客 id：只接受小写 UUID v4（src/lib/id.ts isVisitorId）；演示访客的 demo- 前缀、手改的值一律视为没有 */
  getVisitorId(): string | null {
    const value = readRaw(KEYS.visitorId)
    return isVisitorId(value) ? value : null
  },
  setVisitorId(id: string) {
    write(KEYS.visitorId, id)
  },

  /** 访客密钥（私密，只在本机与请求头里出现）：格式不合法视为没有，由调用方补生成 */
  getVisitorKey(): string | null {
    const value = readRaw(KEYS.visitorKey)
    return isVisitorKey(value) ? value : null
  },
  setVisitorKey(key: string) {
    write(KEYS.visitorKey, key)
  },

  /** 本人资料缓存：形状、代号长度、头像种子、确认时间任一不合法都视为没有（§11.6） */
  getProfile(): StoredProfile | null {
    return parseProfile(read(KEYS.profile))
  },
  setProfile(profile: StoredProfile) {
    write(KEYS.profile, profile)
  },

  /** api 模式轻量已注销回访提示标记（仅存正式账号小写 UUID v4，不含凭证/坐标） */
  getRegisteredHint(): string | null {
    const value = readRaw(KEYS.registeredHint)
    return isVisitorId(value) ? value : null
  },
  setRegisteredHint(id: string) {
    if (isVisitorId(id)) write(KEYS.registeredHint, id)
  },

  /** 身份失效（站点 401，DATA §11.2 第 5 步）：id、密钥、资料缓存一起清掉，下次进入用全新身份 */
  clearIdentity() {
    remove(KEYS.visitorId)
    remove(KEYS.visitorKey)
    remove(KEYS.profile)
    remove(KEYS.registeredHint)
  },

  getOrigin(): StoredOrigin | null {
    const value = read(KEYS.origin)
    if (value === null) return null
    if (typeof value !== 'object') {
      remove(KEYS.origin)
      return null
    }
    const v = value as Record<string, unknown>
    if (typeof v.placeId === 'string') return { placeId: v.placeId }
    const { lat, lng } = v
    if (
      v.snapped === true &&
      isFiniteNumber(lat) &&
      isFiniteNumber(lng) &&
      Math.abs(lat) <= 90 &&
      Math.abs(lng) <= 180
    ) {
      // label 不合法（非字符串、空、超长）只丢掉 label，坐标照用：按「上次定位附近」恢复
      const label = typeof v.label === 'string' ? v.label.trim() : ''
      return label && [...label].length <= ORIGIN_LABEL_MAX ? { lat, lng, snapped: true, label } : { lat, lng, snapped: true }
    }
    // 形状或范围不合法（如手改成 lat 999）：当作没有记忆值，并清掉坏数据
    remove(KEYS.origin)
    return null
  },
  /** 坐标形式只接受已吸附到 200m 网格的值（§9.2），由调用方保证；label 只存地点名，不存地址 */
  setOrigin(origin: StoredOrigin) {
    write(KEYS.origin, origin)
  },

  getRadius(): RadiusMeters {
    const value = read(KEYS.radius)
    return RADIUS_OPTIONS.find((r) => r === value) ?? 2000
  },
  setRadius(radius: RadiusMeters) {
    write(KEYS.radius, radius)
  },

  /** 最近使用的内置地点 id（最近的在前，最多 5 个）；失效 id、重复项、非字符串一律丢掉（DATA §9.5、§10.2） */
  getRecentPlaces(): string[] {
    const value = read(KEYS.recentPlaces)
    if (!Array.isArray(value)) return []
    const ids: string[] = []
    for (const item of value) {
      if (typeof item === 'string' && findPlace(item) && !ids.includes(item)) ids.push(item)
      if (ids.length === RECENT_PLACES_MAX) break
    }
    return ids
  },
  /** 只存内置地点 id，不存坐标 */
  setRecentPlaces(ids: readonly string[]) {
    write(KEYS.recentPlaces, ids.slice(0, RECENT_PLACES_MAX))
  },
  /** 「设置 → 本机数据 → 清除搜索历史与最近地点」（DATA §39.3）：最近地点是设备级，整键移除 */
  clearRecentPlaces() {
    remove(KEYS.recentPlaces)
  },

  getSlice(): SliceKey {
    const value = readRaw(KEYS.slice)
    return SLICES.find((s) => s.key === value)?.key ?? 'fresh-air'
  },
  setSlice(slice: SliceKey) {
    write(KEYS.slice, slice)
  },

  getDemoHidden(): boolean {
    return read(KEYS.demoHidden) === true
  },
  setDemoHidden(hidden: boolean) {
    write(KEYS.demoHidden, hidden)
  },

  getDemoBannerClosed(): boolean {
    return read(KEYS.demoBannerClosed) === true
  },
  setDemoBannerClosed(closed: boolean) {
    write(KEYS.demoBannerClosed, closed)
  },

  /**
   * 本人的同感、收藏与举报隐藏（DATA §25.2）：按访客 id 分开存。只看外层形状，逐条校验交给 restoreLocalPostMarks；
   * 不是对象时视为没有。只存帖子 id 与时刻，不存帖子内容。
   */
  getPostMarks(visitorId: string): StoredPostMarks | null {
    const value = read(KEYS.postMarksPrefix + visitorId)
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
    const v = value as Record<string, unknown>
    return {
      liked: Array.isArray(v.liked) ? (v.liked as StoredPostMarks['liked']) : [],
      favorited: Array.isArray(v.favorited) ? (v.favorited as StoredPostMarks['favorited']) : [],
      hidden: Array.isArray(v.hidden) ? (v.hidden as string[]) : [],
    }
  },
  /** 存不下（配额满、隐私窗口）时静默失败：只是刷新后不保留 */
  setPostMarks(visitorId: string, marks: StoredPostMarks) {
    write(KEYS.postMarksPrefix + visitorId, marks)
  },

  /**
   * 本人的评论与评论举报隐藏（DATA §26.2）：按访客 id 分开存。只看外层形状，逐条校验交给 restoreLocalComments；
   * 不是对象时视为没有。只存本人写的评论，不存别人的。
   */
  getComments(visitorId: string): StoredComments | null {
    const value = read(KEYS.commentsPrefix + visitorId)
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
    const v = value as Record<string, unknown>
    return {
      mine: Array.isArray(v.mine) ? (v.mine as StoredComments['mine']) : [],
      hidden: Array.isArray(v.hidden) ? (v.hidden as string[]) : [],
    }
  },
  /** 存不下时静默失败：只是刷新后不保留 */
  setComments(visitorId: string, stored: StoredComments) {
    write(KEYS.commentsPrefix + visitorId, stored)
  },

  /**
   * 本人「转成信号」的转换记录（DATA §27.2）：按访客 id 分开存，只存帖子 id、信号 id 与时刻（不含坐标）。
   * 只看外层是不是数组，逐条校验交给 restoreLocalPostConversions；不是数组时视为没有
   */
  getPostConversions(visitorId: string): StoredPostConversion[] | null {
    const value = read(KEYS.postConversionsPrefix + visitorId)
    return Array.isArray(value) ? (value as StoredPostConversion[]) : null
  },
  /** 存不下时静默失败：只是刷新后「已促成 N 个信号」少算本人转的那几条 */
  setPostConversions(visitorId: string, records: StoredPostConversion[]) {
    write(KEYS.postConversionsPrefix + visitorId, records)
  },

  /**
   * local / fallback 模式的本机会话（DATA §31、§9.5）：按访客 id 分开存，只存本人 200m 网格坐标信号、
   * 回应、拉黑、搭子与意愿，绝不含精确坐标。只看外层形状，逐条校验交给 restoreLocalSession；不是对象时视为没有
   */
  getLocalSession(visitorId: string): StoredLocalSession | null {
    const value = read(KEYS.localSessionPrefix + visitorId)
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
    const v = value as Record<string, unknown>
    return {
      signals: Array.isArray(v.signals) ? (v.signals as StoredLocalSession['signals']) : [],
      responses: Array.isArray(v.responses) ? (v.responses as StoredLocalSession['responses']) : [],
      blockedIds: Array.isArray(v.blockedIds) ? (v.blockedIds as string[]) : [],
      buddyIds: Array.isArray(v.buddyIds) ? (v.buddyIds as string[]) : [],
      wishedIds: Array.isArray(v.wishedIds) ? (v.wishedIds as string[]) : [],
    }
  },
  /** 存不下时静默失败：只是刷新后不保留 */
  setLocalSession(visitorId: string, session: StoredLocalSession) {
    write(KEYS.localSessionPrefix + visitorId, session)
  },

  /**
   * 本机账号注册表（DATA §32.5）：仅含脱敏展示串与单向摘要，绝不存明文手机号、邮箱、验证码或坐标。
   * 逐字段校验交由 restoreLocalAccounts 处理；外层非数组时返回空数组。
   */
  getAccounts(): StoredAccountRecord[] {
    const value = read(KEYS.accounts)
    if (!Array.isArray(value)) return []
    return value
      .filter((item): item is StoredAccountRecord => typeof item === 'object' && item !== null && !Array.isArray(item))
      .slice(0, ACCOUNTS_MAX)
  },
  setAccounts(records: readonly StoredAccountRecord[]) {
    if (records.length === 0) {
      remove(KEYS.accounts)
      return
    }
    write(KEYS.accounts, records.slice(0, ACCOUNTS_MAX))
  },

  /**
   * 本机关注关系（DATA §33.4）：仅含非演示发起方的关注记录（followerId, followeeId, createdAt），不含坐标或凭证。
   * 逐条校验交由 restoreLocalFollows 处理；空数组时移除键。
   */
  getFollows(): StoredFollowRecord[] {
    const value = read(KEYS.follows)
    if (!Array.isArray(value)) return []
    return value
      .filter(
        (item): item is StoredFollowRecord =>
          typeof item === 'object' && item !== null && !Array.isArray(item),
      )
      .slice(0, STORED_FOLLOWS_MAX)
  },
  setFollows(records: readonly StoredFollowRecord[]) {
    if (records.length === 0) {
      remove(KEYS.follows)
      return
    }
    write(KEYS.follows, records.slice(0, STORED_FOLLOWS_MAX))
  },

  /**
   * 本机互动通知（DATA §34.6）：按收件人 id 分开存。只看外层是不是对象，逐条校验交给 restoreLocalNotifications；
   * 不是对象时视为没有。
   */
  getNotifications(recipientId: string): StoredNotificationState | null {
    const value = read(KEYS.notificationsPrefix + recipientId)
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
    return value as StoredNotificationState
  },
  /** 存不下时静默失败：只是刷新后通知不保留 */
  setNotifications(recipientId: string, state: StoredNotificationState) {
    write(KEYS.notificationsPrefix + recipientId, state)
  },

  /**
   * 本机文字私信与请求策略（DATA §35.5）：全局键 gs.dm，仅 local / fallback 模式读写。
   * 只看外层是不是对象，逐条校验交给 restoreLocalDirectMessages。
   */
  getDm(): StoredDmState | null {
    const value = read(KEYS.dm)
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
    return value as StoredDmState
  },
  setDm(state: StoredDmState) {
    if (state.conversations.length === 0 && Object.keys(state.policies).length === 0) {
      remove(KEYS.dm)
      return
    }
    write(KEYS.dm, state)
  },

  /**
   * 本机隐私开关（DATA §36.4）：按访客 id 分开存，仅 local / fallback 模式读写。
   * 严格只含 hideFollowLists 与 hideFromNicknameSearch 两个布尔字段，绝不存坐标或凭证。
   */
  getPrivacySettings(visitorId: string): PrivacySettings | null {
    const value = read(KEYS.privacyPrefix + visitorId)
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
    const v = value as Record<string, unknown>
    if (
      typeof v.hideFollowLists !== 'boolean' &&
      typeof v.hideFromNicknameSearch !== 'boolean' &&
      typeof v.personalizeEnabled !== 'boolean'
    ) {
      return null
    }
    return {
      hideFollowLists: v.hideFollowLists === true,
      hideFromNicknameSearch: v.hideFromNicknameSearch === true,
      ...(typeof v.personalizeEnabled === 'boolean' ? { personalizeEnabled: v.personalizeEnabled } : {}),
    }
  },
  setPrivacySettings(visitorId: string, settings: PrivacySettings) {
    write(KEYS.privacyPrefix + visitorId, {
      hideFollowLists: settings.hideFollowLists === true,
      hideFromNicknameSearch: settings.hideFromNicknameSearch === true,
      ...(typeof settings.personalizeEnabled === 'boolean' ? { personalizeEnabled: settings.personalizeEnabled } : {}),
    } satisfies PrivacySettings)
  },

  /**
   * 本机搜索历史（DATA §37.4）：按访客 id 分开存，同机切换账号互相看不到。
   * 读到损坏数据（非数组、任一条形状不对）按空处理并清掉坏数据，下次写入时覆盖。
   */
  getSearchHistory(visitorId: string): SearchHistoryEntry[] {
    const key = KEYS.searchHistoryPrefix + visitorId
    const raw = readRaw(key)
    if (raw === null) return []
    const parsed = parseSearchHistory(read(key))
    if (parsed === null) {
      remove(key)
      return []
    }
    return parsed
  },
  /** 记一条首页成功返回的规范化搜索词：不区分大小写去重并移到最前，最多 10 条；返回最新列表 */
  pushSearchHistory(visitorId: string, query: string, at: string = new Date().toISOString()): SearchHistoryEntry[] {
    const q = query.trim()
    if (!q || [...q].length > SEARCH_HISTORY_QUERY_MAX) return this.getSearchHistory(visitorId)
    const lower = q.toLowerCase()
    const next = [{ q, at }, ...this.getSearchHistory(visitorId).filter((e) => e.q.toLowerCase() !== lower)].slice(
      0,
      SEARCH_HISTORY_MAX,
    )
    write(KEYS.searchHistoryPrefix + visitorId, next)
    return next
  },
  /** 单条删除（不区分大小写）；删空时移除键 */
  removeSearchHistory(visitorId: string, query: string): SearchHistoryEntry[] {
    const lower = query.trim().toLowerCase()
    const next = this.getSearchHistory(visitorId).filter((e) => e.q.toLowerCase() !== lower)
    if (next.length === 0) remove(KEYS.searchHistoryPrefix + visitorId)
    else write(KEYS.searchHistoryPrefix + visitorId, next)
    return next
  },
  clearSearchHistory(visitorId: string) {
    remove(KEYS.searchHistoryPrefix + visitorId)
  },

  /**
   * 本机组局足迹（DATA §38.5）：按访客 id 分开存。只看外层是不是对象，逐条校验交给 restoreLocalFootprint；
   * 不是对象时视为没有。
   */
  getFootprint(visitorId: string): StoredFootprintState | null {
    const value = read(KEYS.footprintPrefix + visitorId)
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
    return value as StoredFootprintState
  },
  /** 空记录时移除键；存不下时静默失败：只是刷新后足迹不保留 */
  setFootprint(visitorId: string, state: StoredFootprintState) {
    if (state.meetups.length === 0 && state.achievements.length === 0) {
      remove(KEYS.footprintPrefix + visitorId)
      return
    }
    write(KEYS.footprintPrefix + visitorId, state)
  },

  /** 本机浏览去重记录（DATA §38.5）：只看外层是不是数组，逐条校验交给 restoreLocalPostViews */
  getPostViews(viewerId: string): StoredPostView[] | null {
    const value = read(KEYS.postViewsPrefix + viewerId)
    return Array.isArray(value) ? (value as StoredPostView[]) : null
  },
  setPostViews(viewerId: string, records: readonly StoredPostView[]) {
    if (records.length === 0) {
      remove(KEYS.postViewsPrefix + viewerId)
      return
    }
    write(KEYS.postViewsPrefix + viewerId, records)
  },

  /** 「系统通知横幅」开关（DATA §38.5）：只认 true，其余（没存过、被改坏）一律按关 */
  getSystemNotify(visitorId: string): boolean {
    return read(KEYS.systemNotifyPrefix + visitorId) === true
  },
  setSystemNotify(visitorId: string, enabled: boolean) {
    if (enabled) write(KEYS.systemNotifyPrefix + visitorId, true)
    else remove(KEYS.systemNotifyPrefix + visitorId)
  },

  /** 待补清的本地头像引用（code-v1.1-7 L-3） */
  getPendingAvatarCleanup(): string[] {
    const raw = read(KEYS.pendingAvatarCleanup)
    return Array.isArray(raw) ? raw.filter((v): v is string => typeof v === 'string' && v.startsWith('idb:')) : []
  },
  setPendingAvatarCleanup(urls: string[]) {
    if (urls.length === 0) remove(KEYS.pendingAvatarCleanup)
    else write(KEYS.pendingAvatarCleanup, urls.slice(0, 50))
  },

  /** 清理单个访客在本机的附表缓存（游客合并登录或账号彻底注销后调用，DATA §32.5）；草稿箱在 IndexedDB，见 drafts.ts */
  clearVisitorArtifacts(visitorId: string) {
    remove(KEYS.footprintPrefix + visitorId)
    remove(KEYS.postViewsPrefix + visitorId)
    remove(KEYS.systemNotifyPrefix + visitorId)
    remove(KEYS.notificationsPrefix + visitorId)
    remove(KEYS.postMarksPrefix + visitorId)
    remove(KEYS.commentsPrefix + visitorId)
    remove(KEYS.postConversionsPrefix + visitorId)
    remove(KEYS.localSessionPrefix + visitorId)
    remove(KEYS.privacyPrefix + visitorId)
    remove(KEYS.searchHistoryPrefix + visitorId)
  },
}
