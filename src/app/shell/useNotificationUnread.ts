import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { data, type NotificationFilter, type NotificationUnread } from '@/data'
import { getDataMode } from '@/app/dataMode'
import type { GridPoint } from '@/app/nearby/useOrigin'
import { scheduleFootprintPersist, scheduleNotificationsPersist } from '@/app/plaza/localPosts'
import { onLocalWrite } from '@/app/shell/localWrites'

/** 与「我的房间」同一节奏（DATA §34.6） */
const POLL_MS = 15_000
/**
 * 本机写操作之后加快几次（仅 local / fallback）：演示互动在 4–16 秒后落地（DATA §34.5），
 * 本机内存读一次很便宜，每 2 秒看一次、最多看 20 秒，红点就不必等满 15 秒。
 */
const BURST_MS = 2_000
const BURST_MAX_MS = 20_000

export const EMPTY_UNREAD: NotificationUnread = Object.freeze({
  total: 0,
  comments: 0,
  reactions: 0,
  follows: 0,
  conversions: 0,
  system: 0,
})

/**
 * 读通知之前先把本机帖子、关注与演示访客 / 演示帖备好（DATA §34.3 读时可见性：发起人与帖子须在内存里）。
 * 刷新后直接打开「消息」时演示数据还没生成，不备好的话演示互动的通知会被当成不可见而漏掉。
 */
export async function prepareNotificationReads(visitorId: string, originPoint: GridPoint | null): Promise<void> {
  if (getDataMode() === 'api') return
  try {
    const [{ prepareLocalSocialData }, { demoPostCityOf }] = await Promise.all([
      import('@/app/profile/profileHelpers'),
      import('@/app/plaza/plazaSession'),
    ])
    await prepareLocalSocialData(visitorId, originPoint, originPoint ? demoPostCityOf(originPoint) : null)
  } catch {
    // 浏览器刷新打断在途懒分块加载时静默跳过，避免 WebKit 抛出未捕获 module import 拒绝
  }
}

/** 某个筛选下的未读数：all = total（含转信号）；其余与筛选同名的分组 */
export function unreadOf(unread: NotificationUnread, filter: NotificationFilter): number {
  return filter === 'all' ? unread.total : unread[filter]
}

function sameUnread(a: NotificationUnread, b: NotificationUnread): boolean {
  return (
    a.total === b.total &&
    a.comments === b.comments &&
    a.reactions === b.reactions &&
    a.follows === b.follows &&
    a.conversions === b.conversions &&
    a.system === b.system
  )
}

/**
 * 互动通知未读数（DATA §34.6）：外壳持有一份，底栏 / 侧栏「消息」徽标与通知页的筛选计数共用。
 * - 每 15 秒轮询，页面隐藏时跳过、重新可见时补一次；请求带序号，只认最新一次。
 * - 本机写操作（localWrites）后立即刷新；local 模式再每 2 秒看一次、最多 20 秒，接住稍后落地的演示互动。
 * - 每次刷新或就地应用后去抖落盘本机通知（local / fallback，≤ 1s）。
 * 失败不提示：红点只是提醒，下一次轮询再来。
 */
export function useNotificationUnread(visitorId: string | null, originPoint: GridPoint | null, live = false) {
  const [state, setState] = useState<{ owner: string | null; unread: NotificationUnread }>({
    owner: null,
    unread: EMPTY_UNREAD,
  })
  const seq = useRef(0)
  const originRef = useRef(originPoint)
  const appliedRef = useRef<{ owner: string; unread: NotificationUnread } | null>(null)
  const hasLocalWriteRef = useRef(false)
  useEffect(() => {
    originRef.current = originPoint
  }, [originPoint])

  const apply = useCallback(
    (unread: NotificationUnread, ticket?: number) => {
      if (!visitorId) return
      if (ticket !== undefined && ticket !== seq.current) return
      if (ticket === undefined) seq.current += 1
      const changed =
        appliedRef.current === null ||
        appliedRef.current.owner !== visitorId ||
        !sameUnread(appliedRef.current.unread, unread)
      const shouldPersist = ticket === undefined || changed || hasLocalWriteRef.current
      appliedRef.current = { owner: visitorId, unread }
      // 组局足迹与浏览记录（DATA §38.5）：碰面可能由演示伙伴稍后回话促成、不改未读数，每次刷新都对比一次（内容没变不写）
      scheduleFootprintPersist(visitorId)
      if (shouldPersist) {
        hasLocalWriteRef.current = false
        scheduleNotificationsPersist(visitorId)
      }
      setState((prev) =>
        prev.owner === visitorId && sameUnread(prev.unread, unread) ? prev : { owner: visitorId, unread },
      )
    },
    [visitorId],
  )

  const refresh = useCallback(async () => {
    if (!visitorId) return
    const ticket = ++seq.current
    try {
      await prepareNotificationReads(visitorId, originRef.current)
      apply(await data.getNotificationUnread(visitorId), ticket)
    } catch {
      // 红点失败不打扰：下一次轮询再来
    }
  }, [visitorId, apply])

  // 首次 + 15 秒轮询（实时通道 open 时放宽到 60 秒安全网，notify 事件由 AppRoot 接到 refresh）+ 重新可见
  useEffect(() => {
    if (!visitorId) return
    void refresh()
    const timer = setInterval(() => {
      if (!document.hidden) void refresh()
    }, live ? 60_000 : POLL_MS)
    const onVisible = () => {
      if (!document.hidden) void refresh()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
      // 换访客或卸载：在途结果作废
      seq.current += 1
    }
  }, [visitorId, refresh, live])

  // 本机写操作：立即刷新；local / fallback 再短时加快
  useEffect(() => {
    if (!visitorId) return
    let burst: ReturnType<typeof setInterval> | null = null
    let until = 0
    const stopBurst = () => {
      if (burst) clearInterval(burst)
      burst = null
    }
    const unsubscribe = onLocalWrite(() => {
      hasLocalWriteRef.current = true
      void refresh()
      const mode = getDataMode()
      if (mode === 'site' || mode === 'api') return
      until = Date.now() + BURST_MAX_MS
      if (burst) return
      burst = setInterval(() => {
        if (Date.now() >= until) {
          stopBurst()
          return
        }
        if (!document.hidden) void refresh()
      }, BURST_MS)
    })
    return () => {
      unsubscribe()
      stopBurst()
    }
  }, [visitorId, refresh])

  const unread = state.owner === visitorId ? state.unread : EMPTY_UNREAD
  return useMemo(() => ({ unread, refresh, apply: (next: NotificationUnread) => apply(next) }), [unread, refresh, apply])
}
