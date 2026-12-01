import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { data, type SignalView, type VisitorPublic } from '@/data'
import { QUICK_POLL, startQuickPoll } from '@/app/shell/quickPoll'
import { meetPath } from '@/app/shell/ShellContext'
import { ACTION_TOAST_STYLE } from '@/components/toast-styles'
import { VisitorAvatar } from '@/components/VisitorAvatar'

/** 回应方要盯的那条信号：只用到这几项 */
export type WatchedSignal = Pick<SignalView, 'id' | 'isDemo'> & { initiator: VisitorPublic }

interface JoinWatchOptions {
  refreshMeetRooms: () => Promise<void>
  /** 回应方在这条信号上的房间 id；找不到为 null */
  findMeetRoom: (signalId: string) => string | null
}

/**
 * 回应方：「想加入」之后的快查与「对方同意了」轻提示（DATA §16.4）。外壳持有一份，离开附近页也照常提示。
 * - watchJoin：respond 成功且为 pending 后，对这条信号 getSignal，演示信号每 1 秒、真实信号每 5 秒，最多 30 秒，
 *   离开 pending 即停，页面隐藏时暂停。有了结果 settledTick 加一，附近页据此补查列表。
 *   真实信号同时最多查 QUICK_POLL.respondRealMaxConcurrent 条，新的进来挤掉最早的；演示信号不受限。
 *   快查停掉（换访客、被挤掉、超时）之后，已发出的那次查询回来不再更新状态、不再提示。
 * - announceAccepted：变成已同意时立刻刷新「我的房间」并轻提示「对方同意了」，带「去接头」；
 *   快查与附近页 15 秒兜底轮询谁先看到都调它，每条信号只提示一次。
 */
export function useJoinWatch(visitorId: string | null, { refreshMeetRooms, findMeetRoom }: JoinWatchOptions) {
  const navigate = useNavigate()
  const [settledTick, setSettledTick] = useState(0)
  /** 进行中的快查，按开始先后排（Map 保持插入顺序） */
  const stops = useRef(new Map<string, { stop: () => void; isDemo: boolean; nudge: () => void }>())
  const announced = useRef(new Set<string>())
  // 轻提示按钮在任意时刻被点：读最新的房间列表
  const findRef = useRef(findMeetRoom)
  useEffect(() => {
    findRef.current = findMeetRoom
  }, [findMeetRoom])

  // 换了访客或卸载：停掉所有快查，已提示记录清空
  useEffect(() => {
    const running = stops.current
    const done = announced.current
    return () => {
      // stop 会把自己从表里删掉，先拷一份再遍历
      for (const watch of [...running.values()]) watch.stop()
      running.clear()
      done.clear()
    }
  }, [visitorId])

  const announceAccepted = useCallback(
    (signal: Pick<WatchedSignal, 'id' | 'initiator'>) => {
      if (announced.current.has(signal.id)) return
      announced.current.add(signal.id)
      void refreshMeetRooms()
      toast('对方同意了', {
        id: `join-accepted-${signal.id}`,
        icon: <VisitorAvatar seed={signal.initiator.avatarSeed} avatarUrl={signal.initiator.avatarUrl} size={20} />,
        description: signal.initiator.name,
        duration: 2500,
        style: { ...ACTION_TOAST_STYLE, borderRadius: 'var(--radius-card)' },
        classNames: { description: 'text-xs! text-text-secondary!' },
        action: {
          label: '去接头',
          onClick: () => {
            // 房间一般在提示弹出前就已刷到；万一还没有，去「消息」页，那里会补拉
            const roomId = findRef.current(signal.id)
            navigate(roomId ? meetPath(roomId) : '/messages?tab=rooms')
          },
        },
      })
    },
    [refreshMeetRooms, navigate],
  )

  const watchJoin = useCallback(
    (signal: WatchedSignal) => {
      if (!visitorId) return
      const running = stops.current
      running.get(signal.id)?.stop()
      if (!signal.isDemo) {
        // 真实信号走网络：超出上限时挤掉最早开始的那条
        const real = [...running.values()].filter((watch) => !watch.isDemo)
        real.slice(0, Math.max(real.length - QUICK_POLL.respondRealMaxConcurrent + 1, 0)).forEach((watch) => watch.stop())
      }
      let live = true
      const check = async (): Promise<boolean> => {
        const view = await data.getSignal(visitorId, signal.id)
        // 等结果的时候快查已被停掉：丢弃这次结果
        if (!live) return true
        if (view?.myResponse === 'pending') return false
        if (view?.myResponse === 'accepted') announceAccepted(view)
        setSettledTick((tick) => tick + 1)
        return true
      }
      const stop = startQuickPoll({
        intervalMs: signal.isDemo ? QUICK_POLL.respondDemoMs : QUICK_POLL.respondRealMs,
        maxMs: QUICK_POLL.respondMaxMs,
        tick: check,
        onEnd: () => {
          live = false
          if (running.get(signal.id) === watch) running.delete(signal.id)
        },
      })
      const watch = {
        isDemo: signal.isDemo,
        stop,
        nudge: () => {
          void check()
            .then((done) => {
              if (done) watch.stop()
            })
            .catch(() => undefined)
        },
      }
      running.set(signal.id, watch)
    },
    [visitorId, announceAccepted],
  )

  const nudgeJoinWatch = useCallback(() => {
    for (const watch of [...stops.current.values()]) watch.nudge()
  }, [])

  return useMemo(
    () => ({ watchJoin, announceAccepted, nudgeJoinWatch, settledTick }),
    [watchJoin, announceAccepted, nudgeJoinWatch, settledTick],
  )
}
