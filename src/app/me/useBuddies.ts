import { useCallback, useEffect, useRef, useState } from 'react'
import { DataError, data, type BuddyView } from '@/data'
import { getDataMode } from '@/app/dataMode'
import { syncDemo } from '@/app/nearby/demoSync'
import type { GridPoint } from '@/app/nearby/useOrigin'
import { persistLocalSession, restoreLocalPostsOnce } from '@/app/plaza/localPosts'
import { storage } from '@/app/storage'

export type BuddiesState =
  | { status: 'loading' }
  | { status: 'ready'; buddies: BuddyView[] }
  /** 刷新失败：保留上一次的列表（首次就失败则为空） */
  | { status: 'error'; buddies: BuddyView[]; reason: string }

export function buddiesOf(state: BuddiesState): BuddyView[] {
  return state.status === 'loading' ? [] : state.buddies
}

type Loaded = { ok: true; buddies: BuddyView[] } | { ok: false; reason: string }

async function load(visitorId: string, origin?: GridPoint | null): Promise<Loaded> {
  try {
    // local / fallback 模式先同步当前原点的演示访客并等待本机会话恢复，刷新直达「我的」页也能读到完整搭子（DATA §31）
    const mode = getDataMode()
    if (mode === 'local' || mode === 'fallback') {
      if (origin) await syncDemo(origin, storage.getDemoHidden(), visitorId)
      await restoreLocalPostsOnce(visitorId)
    }
    return { ok: true, buddies: await data.listBuddies(visitorId) }
  } catch (error) {
    return { ok: false, reason: error instanceof DataError ? error.reason : '没加载出来，请稍后重试' }
  }
}

/**
 * 「我的」页的搭子列表（DATA §18.8，listBuddies，since 降序）：打开页面取一次，回到前台补一次。
 * 成为搭子发生在接头房间里，回到本页时页面重挂就会取到，不另外轮询；拉黑成功（blockTick 变化）时重取。请求带序号，只认最新一次。
 * remove：解除成功后就地移除并再取一次；失败 reject，由调用方提示。
 */
export function useBuddies(visitorId: string, blockTick: number, origin?: GridPoint | null) {
  const [state, setState] = useState<BuddiesState>({ status: 'loading' })
  const seq = useRef(0)
  const originLat = origin?.lat
  const originLng = origin?.lng

  const apply = useCallback((ticket: number, result: Loaded) => {
    if (ticket !== seq.current) return
    setState((prev) =>
      result.ok
        ? { status: 'ready', buddies: result.buddies }
        : { status: 'error', buddies: buddiesOf(prev), reason: result.reason },
    )
  }, [])

  const refresh = useCallback(async () => {
    const ticket = ++seq.current
    const point = originLat === undefined || originLng === undefined ? null : { lat: originLat, lng: originLng }
    apply(ticket, await load(visitorId, point))
  }, [visitorId, originLat, originLng, apply])

  useEffect(() => {
    const ticket = ++seq.current
    const point = originLat === undefined || originLng === undefined ? null : { lat: originLat, lng: originLng }
    void load(visitorId, point).then((result) => apply(ticket, result))
    const onVisible = () => {
      if (!document.hidden) void refresh()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      document.removeEventListener('visibilitychange', onVisible)
      // 卸载或换访客：作废在途请求
      seq.current += 1
    }
  }, [visitorId, originLat, originLng, apply, refresh])

  // 拉黑成功（DATA §18.10）：被拉黑的人不再是搭子，重取一次
  useEffect(() => {
    if (blockTick > 0) void refresh()
  }, [blockTick, refresh])

  const remove = useCallback(
    async (peerId: string) => {
      await data.removeBuddy(visitorId, peerId)
      void persistLocalSession(visitorId)
      seq.current += 1
      setState((prev) => {
        const buddies = buddiesOf(prev).filter((buddy) => buddy.peer.id !== peerId)
        return prev.status === 'error' ? { ...prev, buddies } : { status: 'ready', buddies }
      })
      void refresh()
    },
    [visitorId, refresh],
  )

  return { state, refresh, remove }
}
