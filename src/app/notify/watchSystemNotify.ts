import { toast } from 'sonner'
import { data, type AchievementKey } from '@/data'
import { achievementSentence } from '@/app/me/achievements'
import { restoreLocalPostsOnce } from '@/app/plaza/localPosts'
import { onLocalWrite } from '@/app/shell/localWrites'
import { subscribeRealtime } from '@/app/shell/realtimeWire'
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
 *
 * V1.2-5 起改为命令式、随实时接线一起按需加载（原 useSystemNotifyWatcher 钩子在首包里约 0.7KB）：
 * AppRoot 有会话后经 shellBackground 启动，返回停止函数；横幅开关变化时自行开始 / 停止检查。
 * 实时 signal / meet 事件（碰面、成组可能解锁成就）到达时立即看一次（300ms 合并）；通道 open 时轮询放宽到 60 秒。
 */
export function watchSystemNotify(visitorId: string, onOpen: (key: AchievementKey | null) => void): () => void {
  let stopChecks: (() => void) | null = null
  const sync = () => {
    const active = systemNotifyEnabled(visitorId) && systemNotifyPermission() === 'granted'
    if (active && !stopChecks) stopChecks = startChecks(visitorId, onOpen)
    else if (!active && stopChecks) {
      stopChecks()
      stopChecks = null
    }
  }
  const offChange = onSystemNotifyChange(sync)
  sync()
  return () => {
    offChange()
    stopChecks?.()
    stopChecks = null
  }
}

function startChecks(visitorId: string, onOpen: (key: AchievementKey | null) => void): () => void {
  let alive = true
  let seen: Set<string> | null = null
  let running = false

  async function check() {
    if (running) return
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
          const shown = showSystemBanner({ tag: item.id, body, onClick: () => onOpen(key) })
          if (shown) continue
        }
        toast(body, {
          id: `achievement-${item.id}`,
          duration: 4000,
          style: ACTION_TOAST_STYLE,
          action: { label: '去看看', onClick: () => onOpen(key) },
        })
      }
    } catch {
      // 下一轮再看
    } finally {
      running = false
    }
  }

  void check()
  let timer: ReturnType<typeof setInterval> | undefined
  const onVisible = () => void check()
  document.addEventListener('visibilitychange', onVisible)
  const offWrite = onLocalWrite(() => {
    // 本机写操作（发消息等）之后成就可能几秒内落地：稍后多看两次
    setTimeout(() => void check(), 1_500)
    setTimeout(() => void check(), 6_000)
  })
  // 实时通道 open 时轮询放宽到 60 秒安全网（订阅时立即回报一次当前状态，借此起表）
  const offRealtime = subscribeRealtime('signal|meet|notify', check, undefined, (live) => {
    clearInterval(timer)
    timer = setInterval(() => void check(), live ? 60_000 : POLL_MS)
  })
  return () => {
    alive = false
    clearInterval(timer)
    document.removeEventListener('visibilitychange', onVisible)
    offWrite()
    offRealtime()
  }
}
