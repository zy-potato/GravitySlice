import type { AchievementKey } from '@/data'
import { watchSystemNotify } from '@/app/notify/watchSystemNotify'
import { connectRealtime, type RealtimeRefreshers } from '@/app/shell/realtimeWire'

/**
 * 外壳的后台工作（V1.2-5）：实时通道接线 + 成就系统横幅监听。两者都不进首包——
 * AppRoot 有会话（含游客）后在 effect 里 import() 本模块再启动，返回停止函数；换账号 / 退出时停掉再按新身份启动。
 */
export function startShellBackground(
  visitorId: string,
  refreshers: RealtimeRefreshers,
  onLive: (live: boolean) => void,
  onOpenAchievement: (key: AchievementKey | null) => void,
): () => void {
  const offRealtime = connectRealtime(refreshers, onLive)
  const offWatch = watchSystemNotify(visitorId, onOpenAchievement)
  return () => {
    offRealtime()
    offWatch()
  }
}
