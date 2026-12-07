/**
 * VITE_DATA_MODE=api 专属轻量入口（DATA §41.5）：
 * 严禁引入 ./store、./site、./api 或 @/demo，彻底剥离本机内存与演示代码，让 api 构建首包 < 150KB gzip。
 * 为被界面跨模式引用的 local/site 辅助符号提供极轻量空桩。
 */
import type {
  DataApi,
  PostImage,
  PostView,
  PrivacySettings,
  PublicRuntimeConfig,
  StoredAccountRecord,
  StoredComments,
  StoredDmState,
  StoredFollowRecord,
  StoredFootprintState,
  StoredLocalSession,
  StoredNotificationState,
  StoredPost,
  StoredPostConversion,
  StoredPostMarks,
  StoredPostView,
} from './constants'
import { DataError } from './errors'

export * from './constants'
export { configureData, data } from './client'
export * from './http'
export type {
  RealtimeClient,
  RealtimeEvent,
  RealtimeEventMeta,
  RealtimeEventType,
  RealtimeListener,
  RealtimeRef,
  RealtimeStatus,
} from './realtime'

/**
 * V1.2-5 实时客户端（api 模式单例）：实现经 import() 动态加载，不进入 api 首包（预算 < 150KB gzip）。
 * 契约 §4 的同步 getRealtimeClient() 因首包余量不足改为异步加载。
 */
export const loadRealtimeClient = (): Promise<import('./realtime').RealtimeClient | null> =>
  import('./realtime').then((m) => m.getApiRealtimeClient())

let apiPublicConfigSnap: { value: PublicRuntimeConfig; fetchedAt: number } | null = null

export function peekPublicConfig(mode: 'local' | 'api'): PublicRuntimeConfig | null {
  if (mode !== 'api') return { authProviders: ['phone', 'email'], inviteRequired: false }
  if (apiPublicConfigSnap && Date.now() - apiPublicConfigSnap.fetchedAt < 30_000) {
    return apiPublicConfigSnap.value
  }
  return null
}

export const fetchPublicConfig = (mode: 'local' | 'api', baseUrl?: string) =>
  import('./publicConfig').then(async (m) => {
    const cfg = await m.fetchPublicConfig(mode, baseUrl)
    // 仅在 publicConfig 成功拉取并写入缓存时同步轻量快照，不缓存失败回退值（code-v1.4-4 M-1）
    if (mode === 'api') {
      const verified = m.peekPublicConfig(mode)
      if (verified) apiPublicConfigSnap = { value: verified, fetchedAt: Date.now() }
    }
    return cfg
  })

export const fetchActiveAnnouncement = (mode: 'local' | 'api', baseUrl?: string) =>
  import('./publicConfig').then((m) => m.fetchActiveAnnouncement(mode, baseUrl))

export const submitUnauthAppeal = (
  input: { sliceId: string; reason: string },
  mode: 'local' | 'api',
  baseUrl?: string,
) => import('./publicConfig').then((m) => m.submitUnauthAppeal(input, mode, baseUrl))

export const fetchPublicPostPreview = (
  postId: string,
  _mode: 'local' | 'api',
  baseUrl?: string,
): Promise<import('./constants').PublicPostPreview | null> =>
  import('./publicPost').then((m) => m.fetchApiPublicPostPreview(postId, baseUrl))

export const fetchPlazaCollections = (mode: 'local' | 'api', baseUrl?: string) =>
  import('./v13Curation').then((m) => m.fetchPlazaCollections(mode, baseUrl))

export const fetchPlazaCollectionDetail = (
  slug: string,
  mode: 'local' | 'api',
  visitorId?: string | null,
  baseUrl?: string,
) => import('./v13Curation').then((m) => m.fetchPlazaCollectionDetail(slug, mode, visitorId, baseUrl))

export const suggestSignalFromPost = (
  postId: string,
  mode: 'local' | 'api',
  opts?: { visitorId?: string | null; csrfToken?: string | null; baseUrl?: string },
) => import('./v13Curation').then((m) => m.suggestSignalFromPost(postId, mode, opts))

export type SitePostImageBody = Blob | ArrayBuffer | Uint8Array
export type SitePostImageUploader = (
  visitorId: string,
  body: SitePostImageBody,
  contentType: 'image/webp' | 'image/jpeg',
) => Promise<PostImage>

const unavailable = async (): Promise<never> => {
  throw new DataError('当前独立后端模式不启用本机内存适配器', 'not_implemented')
}

export const localData: DataApi = new Proxy({} as DataApi, {
  get: () => unavailable,
})

export async function ensureLocalViewer(_visitorId: string): Promise<void> {}

export function restoreLocalLegacyGuest(_input: {
  id: string
  name: string
  avatarSeed: string
  ageConfirmedAt: string | null
}): { id: string; name: string } | null {
  return null
}

export function exportLocalAccounts(): StoredAccountRecord[] {
  return []
}
export function restoreLocalAccounts(_raw: unknown): number {
  return 0
}
export function exportLocalFollows(): StoredFollowRecord[] {
  return []
}
export function restoreLocalFollows(_raw: unknown): number {
  return 0
}
export function exportLocalPost(_postId: string): StoredPost | null {
  return null
}
export function restoreLocalPosts(_visitorId: string, _records: StoredPost[]): PostView[] {
  return []
}
export function exportLocalPostMarks(_visitorId: string): StoredPostMarks {
  return { liked: [], favorited: [], hidden: [] }
}
export function restoreLocalPostMarks(_visitorId: string, _marks: StoredPostMarks): boolean {
  return true
}
export function exportLocalComments(_visitorId: string): StoredComments {
  return { mine: [], hidden: [] }
}
export function restoreLocalComments(_visitorId: string, _stored: StoredComments): boolean {
  return true
}
export function exportLocalPostConversions(_visitorId: string): StoredPostConversion[] {
  return []
}
export function restoreLocalPostConversions(_visitorId: string, _records: StoredPostConversion[]): boolean {
  return true
}
export function exportLocalSession(_visitorId: string): StoredLocalSession {
  return { signals: [], responses: [], blockedIds: [], buddyIds: [], wishedIds: [] }
}
export function restoreLocalSession(_visitorId: string, _raw: unknown): boolean {
  return true
}
export function exportLocalNotifications(_recipientId: string): StoredNotificationState {
  return {
    items: [],
    settings: { comments: false, reactions: false, follows: false, conversions: false, system: false },
  }
}
export function restoreLocalNotifications(_recipientId: string, _raw: unknown): boolean {
  return true
}
export function exportLocalDirectMessages(): StoredDmState {
  return { conversations: [], policies: {} }
}
export function restoreLocalDirectMessages(_raw: unknown): number {
  return 0
}
export function exportLocalPrivacySettings(_visitorId: string): PrivacySettings {
  return { hideFollowLists: false, hideFromNicknameSearch: false }
}
export function restoreLocalPrivacySettings(_visitorId: string, _raw: unknown): boolean {
  return true
}
export function exportLocalFootprint(_visitorId: string): StoredFootprintState {
  return { meetups: [], achievements: [] }
}
export function restoreLocalFootprint(_visitorId: string, _raw: unknown): boolean {
  return true
}
export function exportLocalPostViews(_viewerId: string): StoredPostView[] {
  return []
}
export function restoreLocalPostViews(_viewerId: string, _raw: unknown): boolean {
  return true
}
