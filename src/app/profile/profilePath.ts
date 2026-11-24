import type { FollowTab } from '@/data'

/**
 * 个人主页路径（DATA §33.5）：优先使用不可改专属引力号 `sliceId`，
 * 无 `sliceId`（游客 / 演示用户）回退使用访客 `id`。
 */
export function userProfilePath(user: { id: string; sliceId?: string | null }): string {
  const handle = user.sliceId?.trim() || user.id
  return `/u/${encodeURIComponent(handle)}`
}

/**
 * 关注 / 粉丝 / 互关列表路径（DATA §33.5）：
 * 本人且无 `sliceId` 可去 `/me/follows?tab=...`，其余统一去 `/u/:handle/follows?tab=...`。
 */
export function userFollowsPath(handle: string, tab?: FollowTab, isSelfGuest?: boolean): string {
  const query = tab ? `?tab=${tab}` : ''
  if (isSelfGuest) return `/me/follows${query}`
  return `/u/${encodeURIComponent(handle)}/follows${query}`
}

/**
 * 剪贴板复制工具：优先 navigator.clipboard，非安全上下文或被拒时回退到隐藏 textarea 选区复制。
 */
export async function copyText(text: string): Promise<boolean> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch {
      // 回退到选区复制
    }
  }
  try {
    const el = document.createElement('textarea')
    el.value = text
    el.setAttribute('readonly', '')
    el.style.position = 'fixed'
    el.style.opacity = '0'
    document.body.appendChild(el)
    el.select()
    const ok = document.execCommand('copy')
    document.body.removeChild(el)
    return ok
  } catch {
    return false
  }
}
