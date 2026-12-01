import type { AchievementKey } from '@/data'
import { watchSystemNotify } from '@/app/notify/watchSystemNotify'
import type { RealtimeRefreshers } from '@/app/shell/realtimeWire'

/**
 * 外壳的后台工作（V1.2-5）：实时通道接线（仅 api 模式按需加载）+ 成就系统横幅监听。两者都不进首包——
 * AppRoot 有会话（含游客）后在 effect 里 import() 本模块再启动，返回停止函数；换账号 / 退出时停掉再按新身份启动。
 */
export function startShellBackground(
  visitorId: string,
  refreshers: RealtimeRefreshers,
  onLive: (live: boolean) => void,
  onOpenAchievement: (key: AchievementKey | null) => void,
  apiMode = false,
): () => void {
  let alive = true
  let offRealtime: (() => void) | null = null
  if (apiMode) {
    void import('@/app/shell/realtimeWire')
      .then((m) => {
        if (alive) offRealtime = m.connectRealtime(refreshers, onLive)
      })
      .catch(() => undefined)
  }
  const offWatch = watchSystemNotify(visitorId, onOpenAchievement)
  // 首屏进入后空闲时顺手预取 GsEmojiText，减少附近 / 右栏首次遇到短码时的闪烁（design-v1.2-5 低 6）
  const idleTimer = setTimeout(() => {
    void import('@/components/gsEmojiText').catch(() => undefined)
  }, 1500)
  return () => {
    alive = false
    clearTimeout(idleTimer)
    offRealtime?.()
    offWatch()
  }
}
