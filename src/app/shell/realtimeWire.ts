import { useEffect, useState } from 'react'
import { loadRealtimeClient, type RealtimeClient, type RealtimeEvent } from '@/data'

/**
 * 实时通道的界面接线（V1.2-5，docs/data/v1.2-5-realtime.md §5）。
 * 本模块不进首包（api 首包只剩几百字节）：AppRoot 在 effect 里动态 import 后 connectRealtime()；懒加载的页面直接用 useRealtime。
 * - 客户端实现经 loadRealtimeClient() 再动态加载（api 单例；local / site 为 null，纯轮询，不连）。
 * - 只订一次 '*' 再分发；断线重连后的合成事件（resync）对所有订阅都算命中，各自全量拉一次。
 * - 连接状态挂在 <html data-rt-status>（connecting / open / reconnecting / closed …），供 E2E 等待 open。
 */
type Fire = (e: RealtimeEvent | null, resync?: boolean) => void
const subs = new Set<Fire>()
let open = false
/** 当前这次外壳连接（客户端是单例，同一时刻只认一次）；新的一次接上时先断开旧的 */
let current: (() => void) | null = null
const emit: Fire = (e, resync) => subs.forEach((fire) => fire(e, resync))

function setStatus(s: string) {
  document.documentElement.dataset.rtStatus = s
  open = s === 'open'
  emit(null)
}

/**
 * 订阅：types 为事件类型，多个用 | 连写（'signal|meet'）；id 只认这个会话 / 房间（ref.convId 或 ref.roomId，事件不带 id 也算命中）。
 * 命中（resync 一律命中）立即调 refresh；300ms 内再命中的合并成末尾一次。onLive 收连接是否 open。
 */
export function subscribeRealtime(
  types: string,
  refresh: () => unknown,
  id?: string,
  onLive?: (live: boolean) => void,
): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  let again = false
  const run = () => {
    void refresh()
    timer = setTimeout(() => {
      timer = undefined
      if (again) {
        again = false
        run()
      }
    }, 300)
  }
  const fire: Fire = (e, resync) => {
    if (!e) onLive?.(open)
    else if (resync || (types.includes(e.type) && (!id || id === (e.ref.convId ?? e.ref.roomId ?? id)))) {
      if (timer) again = true
      else run()
    }
  }
  onLive?.(open)
  subs.add(fire)
  return () => {
    subs.delete(fire)
    clearTimeout(timer)
  }
}

/**
 * 外壳各钩子的刷新入口（AppRoot 按这个顺序传进来，写成数组是为了首包里少几个字节）：
 * 私信未读、互动通知未读、我的房间、我的信号（含回应列表）。成就横幅检查由 watchSystemNotify 自己订阅
 */
export type RealtimeRefreshers = [
  dmUnread: () => unknown,
  notifyUnread: () => unknown,
  meetRooms: () => unknown,
  mySignals: () => unknown,
  nudgeJoinWatch?: () => unknown,
]
/** 事件类型 → 要刷新的外壳状态（下标对应 RealtimeRefreshers） */
const SHELL_ROUTES: [types: string, targets: number[]][] = [
  ['dm', [0]],
  ['notify', [1]],
  // 新消息 / 成员变化：房间列表
  ['meet', [2]],
  // 有人想加入 / 撤回 / 被处理：「我的信号」列表 + 回应方等待状态立即刷新（不等轮询）
  ['signal', [3, 4]],
]

/**
 * 外壳（shellBackground）：有会话（含游客）后连上；换账号 / 退出时 effect 清理先 stop，再按新身份 start。
 * 页面回到前台、网络恢复时 resume()。返回断开函数。
 */
export function connectRealtime(refreshers: RealtimeRefreshers, onLive: (live: boolean) => void): () => void {
  current?.()
  let alive = true
  let client: RealtimeClient | null = null
  const offs = SHELL_ROUTES.map(([types, targets], i) =>
    // 只让第一个订阅回报连接状态，外壳一份就够
    subscribeRealtime(types, () => targets.forEach((t) => void refreshers[t]?.()), undefined, i === 0 ? onLive : undefined),
  )
  const resume = () => {
    if (!document.hidden) client?.resume()
  }
  void loadRealtimeClient().then((c) => {
    if (!alive || !c) return
    client = c
    offs.push(c.on('*', (e, meta) => emit(e, meta.resync)), c.onStatus(setStatus))
    c.start()
  }, () => undefined)
  document.addEventListener('visibilitychange', resume)
  addEventListener('online', resume)
  const disconnect = () => {
    // 已被更新的一次取代（换号时旧的断开晚到）：什么都不做，免得把新身份的连接 stop 掉
    if (current !== disconnect) return
    current = null
    // 在途的 loadRealtimeClient 回来后不再接线
    alive = false
    document.removeEventListener('visibilitychange', resume)
    removeEventListener('online', resume)
    offs.forEach((off) => off())
    if (client) {
      client.stop()
      setStatus('closed')
    }
    onLive(false)
  }
  current = disconnect
  return disconnect
}

/** 懒加载页面用：订阅并返回连接是否 open（open 时轮询放宽到 60 秒安全网）。refresh 要稳定（useCallback） */
export function useRealtime(types: string, refresh: () => unknown, id?: string): boolean {
  const [live, setLive] = useState(open)
  useEffect(() => subscribeRealtime(types, refresh, id, setLive), [types, refresh, id])
  return live
}
