import {
  NOTIFICATION_FILTERS,
  NOTIFICATION_GROUPS,
  type MeetRoomView,
  type NotificationFilter,
  type NotificationSettings,
  type NotificationView,
} from '@/data'
import { footprintPath } from '@/app/me/achievements'
import { postPath } from '@/app/plaza/postLayout'
import { userProfilePath } from '@/app/profile/profilePath'

export function isNotificationFilter(value: string | null): value is NotificationFilter {
  return value !== null && (NOTIFICATION_FILTERS as readonly string[]).includes(value)
}

export function isRoomReadOnly(room: MeetRoomView, now: number): boolean {
  return room.readOnly || (room.readOnlyAt !== null && now >= Date.parse(room.readOnlyAt))
}

/** 开了免打扰的分组数 */
export function mutedCount(settings: NotificationSettings | null): number {
  return settings ? NOTIFICATION_GROUPS.filter((group) => settings[group]).length : 0
}

/** 通知点进去的地方（DATA §34.7）：评论 / 回复带楼层；关注去对方主页；成就去组局足迹；其余去帖子 */
export function notificationHref(item: NotificationView): string | null {
  // 成就（DATA §38.5）：去「我的 → 组局足迹」，并高亮那一枚；系统回执仅原地阅读
  if (item.kind === 'achievement') return item.achievement ? footprintPath(item.achievement) : footprintPath()
  if (item.kind === 'system') return null
  if (item.kind === 'follow') return item.actors[0] ? userProfilePath(item.actors[0]) : null
  if (!item.post) return null
  if ((item.kind === 'comment' || item.kind === 'reply' || item.kind === 'mention') && item.comment) {
    return `${postPath(item.post.id)}?comment=${encodeURIComponent(item.comment.id)}`
  }
  return postPath(item.post.id)
}

/** 私信对话页地址（DATA §35.5） */
export function dmPath(conversationId: string): string {
  return `/dm/${encodeURIComponent(conversationId)}`
}

/** 按对方访客 id 直达私信对话页地址 */
export function dmPeerPath(targetId: string): string {
  return `/dm/peer/${encodeURIComponent(targetId)}`
}
