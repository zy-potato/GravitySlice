import { useEffect, useRef, useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import { data, type AchievementKey } from '@/data'
import { achievementSentence } from '@/app/me/achievements'
import { restoreLocalPostsOnce } from '@/app/plaza/localPosts'
import { onLocalWrite } from '@/app/shell/localWrites'
import {
  onSystemNotifyChange,
  showSystemBanner,
  systemNotifyEnabled,
  systemNotifyPermission,
} from '@/app/notify/systemNotify'
import { ACTION_TOAST_STYLE } from '@/components/toast-styles'

/** 与外壳未读轮询同一节奏；横幅开着时页面隐藏也照常看（浏览器会把后台标签页的计时器放慢，够用） */
const POLL_MS = 15_000

/**
 * 系统横幅的监听（DATA §38.5）：只在「系统通知横幅」开着且浏览器已授权时工作。
 * 第一次读到的未读成就只记下、不弹（刷新页面不会把旧的再弹一遍）；之后出现的新的未读 achievement 通知：
 * 页面隐藏 → 弹系统横幅（tag = 通知 id）；页面可见 → 站内轻提示「解锁成就「…」」+「去看看」。
 * 「系统通知」开了免打扰时都不提醒。
 */
export function useSystemNotifyWatcher(visitorId: string | null, onOpen: (key: AchievementKey | null) => void): void {
  const active = useSyncExternalStore(
    onSystemNotifyChange,
    () => (visitorId ? systemNotifyEnabled(visitorId) && systemNotifyPermission() === 'granted' : false),
    () => false,
  )
  const openRef = useRef(onOpen)
  useEffect(() => {
    openRef.current = onOpen
  }, [onOpen])

  useEffect(() => {
    if (!active || !visitorId) return
    let alive = true
    let seen: Set<string> | null = null
    let running = false

    async function check() {
      if (running || !visitorId) return
      running = true
      try {
        await restoreLocalPostsOnce(visitorId)
        const [page, settings] = await Promise.all([
          data.listNotifications(visitorId, 'system'),
          data.getNotificationSettings(visitorId),
        ])
        if (!alive) return
        const unread = page.items.filter((item) => item.kind === 'achievement' && !item.read)
        if (seen === null) {
          seen = new Set(unread.map((item) => item.id))
          return
        }
        for (const item of unread) {
          if (seen.has(item.id)) continue
          seen.add(item.id)
          if (settings.system) continue
          const body = item.achievement ? achievementSentence(item.achievement) : '解锁了一枚新成就'
          const key = item.achievement
          if (document.hidden) {
            const shown = showSystemBanner({ tag: item.id, body, onClick: () => openRef.current(key) })
            if (shown) continue
          }
          toast(body, {
            id: `achievement-${item.id}`,
            duration: 4000,
            style: ACTION_TOAST_STYLE,
            action: { label: '去看看', onClick: () => openRef.current(key) },
          })
        }
      } catch {
        // 下一轮再看
      } finally {
        running = false
      }
    }

    void check()
    const timer = setInterval(() => void check(), POLL_MS)
    const onVisible = () => void check()
    document.addEventListener('visibilitychange', onVisible)
    const off = onLocalWrite(() => {
      // 本机写操作（发消息等）之后成就可能几秒内落地：稍后多看两次
      setTimeout(() => void check(), 1_500)
      setTimeout(() => void check(), 6_000)
    })
    return () => {
      alive = false
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
      off()
    }
  }, [active, visitorId])
}
