import { storage } from '@/app/storage'

/**
 * 本机系统通知横幅（DATA §38.5）：浏览器专属适配文件，`Notification` API 只出现在这里（做 App 时整个换成原生推送）。
 * - 「我的」里「系统通知横幅」开关默认关；只在用户点开关的那一下（用户手势内，Safari 要求）请求授权，首次绝不自动弹。
 * - 偏好只存布尔（gs.systemNotify.<visitorId>），clearVisitorArtifacts 清理。
 * - 只覆盖 App 开着或在后台标签页的情形；不注册 Service Worker 推送，不做离线推送。
 * - 横幅标题固定「引力切片」，正文只有成就名，不含人名、地点、坐标；tag = 通知 id，同一条不重复弹。
 */

export type SystemNotifyPermission = 'unsupported' | 'default' | 'granted' | 'denied'

function api(): typeof Notification | null {
  return typeof window !== 'undefined' && 'Notification' in window ? window.Notification : null
}

/** 此刻浏览器的授权状态；没有 Notification（部分 iOS Safari、内嵌浏览器）为 unsupported */
export function systemNotifyPermission(): SystemNotifyPermission {
  const N = api()
  if (!N) return 'unsupported'
  return N.permission === 'granted' ? 'granted' : N.permission === 'denied' ? 'denied' : 'default'
}

/**
 * 请求授权：必须在点击开关的同一个用户手势里调。已授权直接 true；已拒绝不再弹（浏览器也不会弹），返回 false。
 * 老 Safari 的 requestPermission 只认回调，这里两种都接。
 */
export async function requestSystemNotify(): Promise<boolean> {
  const N = api()
  if (!N) return false
  if (N.permission === 'granted') return true
  if (N.permission === 'denied') return false
  try {
    const result = await new Promise<NotificationPermission>((resolve) => {
      const maybe = N.requestPermission(resolve)
      if (maybe && typeof maybe.then === 'function') void maybe.then(resolve, () => resolve('default'))
    })
    return result === 'granted'
  } catch {
    return false
  }
}

// —— 偏好（只存布尔）与变更通知：开关与外壳里的监听共用 ——
const listeners = new Set<() => void>()

export function systemNotifyEnabled(visitorId: string): boolean {
  return storage.getSystemNotify(visitorId)
}

export function setSystemNotifyEnabled(visitorId: string, enabled: boolean): void {
  storage.setSystemNotify(visitorId, enabled)
  for (const listener of listeners) listener()
}

export function onSystemNotifyChange(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/**
 * 弹一条系统横幅。没授权、不支持、构造失败（部分安卓浏览器只允许经 Service Worker 弹）一律返回 false，调用方改站内轻提示。
 * 点横幅：聚焦窗口、关掉横幅，再交给 onClick（进足迹页）。
 */
export function showSystemBanner({ tag, body, onClick }: { tag: string; body: string; onClick: () => void }): boolean {
  const N = api()
  if (!N || N.permission !== 'granted') return false
  try {
    const notification = new N('引力切片', { body, tag, icon: '/icon-192.png', lang: 'zh-CN' })
    notification.onclick = () => {
      try {
        window.focus()
      } catch {
        // 有的浏览器不让脚本聚焦窗口：照样跳到足迹页
      }
      notification.close()
      onClick()
    }
    return true
  } catch {
    return false
  }
}
