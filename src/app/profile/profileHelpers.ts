import { DataError } from '@/data'
import { getDataMode } from '@/app/dataMode'
import { syncDemo } from '@/app/nearby/demoSync'
import type { GridPoint } from '@/app/nearby/useOrigin'
import { restoreLocalPostsOnce } from '@/app/plaza/localPosts'
import { syncDemoPosts } from '@/app/plaza/plazaSession'
import { storage } from '@/app/storage'

/** 提取 DataError 面向用户的错误文案，非 DataError 回落至缺省提示 */
export function errorReason(error: unknown, fallback = '网络开小差了，请稍后重试'): string {
  return error instanceof DataError ? error.reason : fallback
}

/** 当前历史栈是否有站内上一页可返回 */
export function canHistoryBack(): boolean {
  const idx = (window.history.state as { idx?: unknown } | null)?.idx
  return typeof idx === 'number' && idx > 0
}

/**
 * 在读取个人主页、关注列表或「我的」社交计数前预热本机帖子、关注边与演示访客/帖子，
 * 保证刷新直达任意二级社交页面也能与主流程口径一致（CODE P2-5）。
 */
export async function prepareLocalSocialData(
  visitorId: string,
  originPoint: GridPoint | null,
  demoCityId: string | null,
): Promise<void> {
  const mode = getDataMode()
  if (mode === 'api') return
  await restoreLocalPostsOnce(visitorId)
  if (mode !== 'site' && originPoint) {
    await syncDemo(originPoint, storage.getDemoHidden(), visitorId)
  }
  syncDemoPosts(demoCityId, storage.getDemoHidden())
}
