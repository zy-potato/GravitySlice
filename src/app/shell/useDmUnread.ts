import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { data, type DmUnread } from '@/data'
import { restoreLocalPostsOnce, scheduleDirectMessagesPersist } from '@/app/plaza/localPosts'
import { onLocalWrite } from '@/app/shell/localWrites'

/** 与「我的房间」「互动通知」同一轮询节奏（DATA §35.5） */
const POLL_MS = 15_000

export const EMPTY_DM_UNREAD: DmUnread = Object.freeze({ normal: 0, requests: 0 })

function sameDmUnread(a: DmUnread, b: DmUnread): boolean {
  return a.normal === b.normal && a.requests === b.requests
}

/**
 * 私信未读数（DATA §35.5）：外壳持有一份，底栏 / 侧栏「消息」红点与「私信」分段 / 消息请求入口共用。
 * - 每 15 秒轮询，页面隐藏时跳过、重新可见时补一次；请求带序号，只认最新一次。
 * - 本机写操作（localWrites）后立即刷新；未读变更或本机写入后去抖落盘 gs.dm（≤ 1s）。
 * - requests 绝不计入主导航红点，仅在私信「消息请求」入口中性展示。
 */
export function useDmUnread(visitorId: string | null, live = false) {
  const [state, setState] = useState<{ owner: string | null; unread: DmUnread }>({
    owner: null,
    unread: EMPTY_DM_UNREAD,
  })
  const seq = useRef(0)
  const appliedRef = useRef<{ owner: string; unread: DmUnread } | null>(null)
  const hasLocalWriteRef = useRef(false)

  const apply = useCallback(
    (unread: DmUnread, ticket?: number) => {
      if (!visitorId) return
      if (ticket !== undefined && ticket !== seq.current) return
      if (ticket === undefined) seq.current += 1
      const changed =
        appliedRef.current === null ||
        appliedRef.current.owner !== visitorId ||
        !sameDmUnread(appliedRef.current.unread, unread)
      const shouldPersist = ticket === undefined || changed || hasLocalWriteRef.current
      appliedRef.current = { owner: visitorId, unread }
      if (shouldPersist) {
        hasLocalWriteRef.current = false
        scheduleDirectMessagesPersist(visitorId)
      }
      setState((prev) =>
        prev.owner === visitorId && sameDmUnread(prev.unread, unread) ? prev : { owner: visitorId, unread },
      )
    },
    [visitorId],
  )

  const refresh = useCallback(async () => {
    if (!visitorId) return
    const ticket = ++seq.current
    try {
      await restoreLocalPostsOnce(visitorId).catch(() => undefined)
      apply(await data.getDmUnread(visitorId), ticket)
    } catch {
      // 首次拉取异常时就地按 0 置位 ready，避免无 ?tab 时停留骨架屏（code-v1.1-3 L-3），不写存储
      if (ticket !== seq.current) return
      setState((prev) => (prev.owner === visitorId ? prev : { owner: visitorId, unread: EMPTY_DM_UNREAD }))
    }
  }, [visitorId, apply])

  // 实时通道 open 时轮询放宽到 60 秒安全网（dm 事件由 AppRoot 接到 refresh）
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
      seq.current += 1
    }
  }, [visitorId, refresh, live])

  useEffect(() => {
    if (!visitorId) return
    return onLocalWrite(() => {
      hasLocalWriteRef.current = true
      void refresh()
    })
  }, [visitorId, refresh])

  const ready = state.owner === visitorId
  const unread = ready ? state.unread : EMPTY_DM_UNREAD
  return useMemo(
    () => ({ unread, ready, refresh, apply: (next: DmUnread) => apply(next) }),
    [unread, ready, refresh, apply],
  )
}
