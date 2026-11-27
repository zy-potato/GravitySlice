import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { DataError, SIGNAL_EXTEND_MINUTES, data, type SignalView } from '@/data'
import { getDataMode } from '@/app/dataMode'
import { persistLocalSession, restoreLocalPostsOnce } from '@/app/plaza/localPosts'
import { QUICK_POLL, startQuickPoll } from '@/app/shell/quickPoll'

export type MySignalsState =
  | { status: 'loading' }
  | { status: 'ready'; signals: SignalView[] }
  /** 刷新失败：保留上一次的列表（首次就失败则为空），界面显示原因与「重试」 */
  | { status: 'error'; signals: SignalView[]; reason: string }

/** 还在进行中的信号：状态 active 且倒计时没归零（数据层惰性过期，界面按共享时钟先行隐藏） */
export function isLive(signal: SignalView, now: number): boolean {
  return signal.status === 'active' && Date.parse(signal.expiresAt) > now
}

export function signalsOf(state: MySignalsState): SignalView[] {
  return state.status === 'loading' ? [] : state.signals
}

/** 与附近页同一节奏（DATA §9.4）：发起人靠它看到新举手的人（DATA §14.5） */
const POLL_MS = 15_000

type Loaded = { ok: true; signals: SignalView[] } | { ok: false; reason: string }

async function load(visitorId: string): Promise<Loaded> {
  try {
    // local / fallback 模式先等本机会话恢复完再拉，刷新后「我的信号」与置顶卡片立刻读到已恢复的信号（DATA §31）
    const mode = getDataMode()
    if (mode === 'local' || mode === 'fallback') await restoreLocalPostsOnce(visitorId)
    return { ok: true, signals: await data.listMySignals(visitorId) }
  } catch (error) {
    return { ok: false, reason: error instanceof DataError ? error.reason : '没加载出来，请稍后重试' }
  }
}

/**
 * 本人发起的全部信号（DATA §2.1 listMySignals，createdAt 降序）：外壳持有一份，附近页置顶卡片、
 * 电脑右栏「我的当前信号」、发起抽屉（标出进行中的切片）与「我的」页共用。
 * 发出（added）、结束（end）先改本地列表再后台刷新；请求带序号，只认最新一次的结果。
 * 每 15 秒轮询一次（M3-1：发起人要看到新举手的人）。
 * 发起后快查（DATA §16.4）：local 运行时模式（含退回本机的 fallback）下，刚发出的信号每 1 秒刷新一次，
 * 最多 20 秒，出现第一条回应（或信号已不在进行中）即停；site 模式不加快。
 */
export function useMySignals(visitorId: string | null) {
  const [state, setState] = useState<MySignalsState>({ status: 'loading' })
  const seq = useRef(0)

  // 换了访客（身份失效后换新身份）：渲染期清掉上一位的列表，不让旧信号闪一下；旧请求的结果由序号丢弃
  const [owner, setOwner] = useState(visitorId)
  if (owner !== visitorId) {
    setOwner(visitorId)
    setState({ status: 'loading' })
  }

  const apply = useCallback((ticket: number, result: Loaded) => {
    if (ticket !== seq.current) return
    setState((prev) => {
      if (!result.ok) return { status: 'error', signals: signalsOf(prev), reason: result.reason }
      // 内容没变就沿用旧对象：外壳 context 不变，附近页、右栏、「我的」页都不用重渲染（code D-2）
      if (prev.status === 'ready' && sameSignals(prev.signals, result.signals)) return prev
      return { status: 'ready', signals: result.signals }
    })
  }, [])

  const refresh = useCallback(async () => {
    if (!visitorId) return
    const ticket = ++seq.current
    apply(ticket, await load(visitorId))
  }, [visitorId, apply])

  useEffect(() => {
    if (!visitorId) return
    const ticket = ++seq.current
    void load(visitorId).then((result) => apply(ticket, result))
  }, [visitorId, apply])

  // 轮询：每 15 秒一次，页面隐藏时跳过、回到前台补一次。外壳只有这一个「我的信号」定时器，
  // 「想加入的人」跟着它走（useResponses 按回应数变化重拉），不另起定时器
  useEffect(() => {
    if (!visitorId) return
    const timer = setInterval(() => {
      if (!document.hidden) void refresh()
    }, POLL_MS)
    const onVisible = () => {
      if (!document.hidden) void refresh()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [visitorId, refresh])

  /** 写操作成功后先改本地列表，再后台刷新：刷新失败（站点模式断网）时界面也不会停在旧状态（code C-1） */
  const patch = useCallback((update: (signals: SignalView[]) => SignalView[]) => {
    setState((prev) =>
      prev.status === 'error'
        ? { ...prev, signals: update(prev.signals) }
        : { status: 'ready', signals: update(signalsOf(prev)) },
    )
  }, [])

  // 发起后快查：同一时刻只跟一条（再发一条就换成新的）；换访客或卸载时停
  const stopQuick = useRef<(() => void) | null>(null)
  useEffect(
    () => () => {
      stopQuick.current?.()
      stopQuick.current = null
    },
    [visitorId],
  )

  const watchEmitted = useCallback(
    (signalId: string) => {
      const mode = getDataMode()
      if (!visitorId || mode === 'site' || mode === 'api') return
      stopQuick.current?.()
      stopQuick.current = startQuickPoll({
        intervalMs: QUICK_POLL.emitMs,
        maxMs: QUICK_POLL.emitMaxMs,
        tick: async () => {
          const ticket = ++seq.current
          const result = await load(visitorId)
          apply(ticket, result)
          if (!result.ok) return false
          const signal = result.signals.find((item) => item.id === signalId)
          return !signal || signal.status !== 'active' || signal.responseCount > 0
        },
      })
    },
    [visitorId, apply],
  )

  /** 刚发出的一条（emitSignal 的返回值）插到最前面，置顶卡片不用等下一次请求；随后快查第一条回应 */
  const added = useCallback(
    (signal: SignalView) => {
      patch((signals) => [signal, ...signals.filter((item) => item.id !== signal.id)])
      void refresh()
      watchEmitted(signal.id)
    },
    [patch, refresh, watchEmitted],
  )

  /** 结束一条（DATA §2.1 collapseSignal）；失败 reject DataError，由调用方提示 */
  const end = useCallback(
    async (signalId: string) => {
      if (!visitorId) return
      try {
        await data.collapseSignal(visitorId, signalId)
      } catch (error) {
        // 失败多半是它已到期或已结束：刷新后界面与数据层一致，再把原因交给调用方
        await refresh()
        throw error
      }
      const endedAt = new Date().toISOString()
      void persistLocalSession(visitorId)
      patch((signals) =>
        signals.map((item) => (item.id === signalId ? { ...item, status: 'collapsed' as const, endedAt } : item)),
      )
      void refresh()
    },
    [visitorId, refresh, patch],
  )

  /** S3 发起人续时一条信号（+30 分钟，限 1 次）：失败刷新同步状态并上抛 */
  const extend = useCallback(
    async (signalId: string): Promise<SignalView> => {
      if (!visitorId) throw new DataError('请先进入', 'unauthorized')
      let updated: SignalView
      try {
        updated = await data.extendSignal(visitorId, signalId, SIGNAL_EXTEND_MINUTES)
      } catch (error) {
        await refresh()
        throw error
      }
      void persistLocalSession(visitorId)
      patch((signals) => signals.map((item) => (item.id === signalId ? updated : item)))
      void refresh()
      return updated
    },
    [visitorId, refresh, patch],
  )

  return useMemo(() => ({ state, refresh, added, end, extend }), [state, refresh, added, end, extend])
}

/** 列表内容是否相同（会变的只有状态、回应数、还缺人数、结束时间与 S3 续时状态） */
function sameSignals(a: readonly SignalView[], b: readonly SignalView[]): boolean {
  return (
    a.length === b.length &&
    a.every((item, i) => {
      const other = b[i]
      return (
        other !== undefined &&
        item.id === other.id &&
        item.status === other.status &&
        item.responseCount === other.responseCount &&
        item.remaining === other.remaining &&
        item.endedAt === other.endedAt &&
        item.expiresAt === other.expiresAt &&
        Boolean(item.extended) === Boolean(other.extended)
      )
    })
  )
}

export type MySignals = ReturnType<typeof useMySignals>
