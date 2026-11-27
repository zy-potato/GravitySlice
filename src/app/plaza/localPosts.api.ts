/**
 * VITE_DATA_MODE=api 专属轻量桩：与 localPosts.ts 对齐全部导出签名，
 * 避免在 api 首屏首包里静态引入 IndexedDB 同步代码与 plazaDb / localMedia（DATA §41.5）。
 */
import type { PostView } from '@/data'
import { storage } from '@/app/storage'

export type CommitResult = 'saved' | 'unavailable' | 'failed'

const noopAsync = async (): Promise<void> => {}
const noop = (): void => {}

export async function commitLocalPost(_visitorId: string, _post: PostView): Promise<CommitResult> {
  return 'saved'
}

export async function removeLocalPost(_post: PostView): Promise<boolean> {
  return true
}

export const persistPostMarks: (visitorId: string) => Promise<void> = noopAsync
export const persistComments: (visitorId: string) => Promise<void> = noopAsync
export const persistPostConversions: (visitorId: string) => Promise<void> = noopAsync
export const persistLocalSession: (visitorId: string) => Promise<void> = noopAsync
export const persistPrivacySettings: (visitorId: string) => Promise<void> = noopAsync
export const persistLocalNotifications: (visitorId: string) => Promise<void> = noopAsync
export const persistLocalFootprint: (visitorId: string) => Promise<void> = noopAsync
export const scheduleFootprintPersist: (visitorId: string) => void = noop
export const scheduleLocalPostRewrite: (postId: string) => void = noop
export const scheduleNotificationsPersist: (visitorId: string) => void = noop
export const persistDirectMessages: (visitorId?: string) => Promise<void> = noopAsync
export const scheduleDirectMessagesPersist: (visitorId?: string) => void = noop
export const commitDmWrite: (visitorId: string) => void = noop
export const restoreLocalPostsOnce: (visitorId: string) => Promise<void> = noopAsync
export const migrateLocalVisitorData: (fromVisitorId: string, toVisitorId: string) => Promise<void> = noopAsync

export async function purgeDeletedVisitorLocalData(visitorId: string): Promise<void> {
  storage.clearVisitorArtifacts(visitorId)
  await (await import('@/app/plaza/drafts')).deleteAllDrafts(visitorId).catch(() => undefined)
}
