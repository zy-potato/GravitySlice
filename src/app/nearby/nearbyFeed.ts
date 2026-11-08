import { DataError, store, type NearbySignal, type RadiusMeters, type SliceKey } from '@/data'
import { clearDemoSignals, generateDemoSignals } from '@/demo'
import type { GridPoint } from '@/app/nearby/useOrigin'

export type FeedState =
  | { status: 'loading' }
  /** queryKey 标识这批结果对应的查询参数；界面据此区分「换了查询」与「同一查询的刷新」 */
  | { status: 'ready'; signals: NearbySignal[]; queryKey: string }
  | { status: 'error'; reason: string }

export interface FeedParams {
  visitorId: string
  origin: GridPoint | null
  slice: SliceKey
  radius: RadiusMeters
  demoHidden: boolean
}

const POLL_MS = 15_000
const FALLBACK_REASON = '加载失败，请稍后重试'

/** 仅开发环境：?simulate=error / ?simulate=loading 用于截图自查错误态与骨架，生产构建中恒为 null */
function readSimulate(): string | null {
  if (!import.meta.env.DEV) return null
  return new URLSearchParams(window.location.search).get('simulate')
}

function sameParams(a: FeedParams, b: FeedParams) {
  return (
    a.visitorId === b.visitorId &&
    a.slice === b.slice &&
    a.radius === b.radius &&
    a.demoHidden === b.demoHidden &&
    a.origin?.lat === b.origin?.lat &&
    a.origin?.lng === b.origin?.lng
  )
}

/**
 * 附近页数据源（DATA §9.4 第 3–5 步），React 之外的小型外部 store：
 * 原点或「隐藏演示」变化时重建 / 清理演示信号；参数变化立即重查；每 15 秒轮询一次，页面隐藏时跳过、回到前台补查。
 * 参数未变的重复 update 不触发查询（StrictMode 双调用、无关重渲染都会合流成一次）。
 * 当前数据层是同步内存实现，查询不会交叠；M2 切站点实现时在 refresh 里补请求序号。
 */
/** onError 只在「后台刷新失败、保留旧列表」时调用，供界面弹轻提示 */
export function createNearbyFeed(onError: (reason: string) => void) {
  const simulate = readSimulate()
  const listeners = new Set<() => void>()
  let state: FeedState = { status: 'loading' }
  let params: FeedParams | null = null
  let demoKey: string | null = null

  function emit(next: FeedState) {
    state = next
    listeners.forEach((listener) => listener())
  }

  function syncDemo(origin: GridPoint, hidden: boolean) {
    const key = hidden ? 'hidden' : `${origin.lat},${origin.lng}`
    if (key === demoKey) return
    if (hidden) clearDemoSignals()
    else generateDemoSignals({ origin })
    demoKey = key
  }

  function queryKeyOf(p: FeedParams & { origin: GridPoint }) {
    return `${p.slice}|${p.radius}|${p.origin.lat},${p.origin.lng}|${p.demoHidden}`
  }

  function refresh() {
    const current = params
    if (!current?.origin || simulate === 'loading') return
    const origin = current.origin
    const queryKey = queryKeyOf({ ...current, origin })
    try {
      if (simulate === 'error') throw new DataError('网络开小差了，请稍后重试')
      syncDemo(origin, current.demoHidden)
      const signals = store.getNearbySignals(current.visitorId, {
        slice: current.slice,
        origin,
        radiusMeters: current.radius,
      })
      emit({ status: 'ready', signals, queryKey })
    } catch (error) {
      const reason = error instanceof DataError ? error.reason : FALLBACK_REASON
      // DATA §9.4 第 6 步：同一查询已有列表、只是后台刷新失败 → 保留旧列表，用轻提示告知；
      // 其余情况（首次加载、换了查询、重试）→ 列表区内联错误，不再弹提示，同一句话不在同屏出现两遍
      if (state.status === 'ready' && state.queryKey === queryKey) {
        onError(reason)
      } else {
        emit({ status: 'error', reason })
      }
    }
  }

  return {
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    getSnapshot(): FeedState {
      return state
    },
    update(next: FeedParams) {
      const changed = params === null || !sameParams(params, next)
      params = next
      if (changed) refresh()
    },
    refresh,
    /** 开始轮询，返回停止函数 */
    start() {
      const timer = setInterval(() => {
        if (!document.hidden) refresh()
      }, POLL_MS)
      const onVisible = () => {
        if (!document.hidden) refresh()
      }
      document.addEventListener('visibilitychange', onVisible)
      return () => {
        clearInterval(timer)
        document.removeEventListener('visibilitychange', onVisible)
      }
    },
  }
}

export type NearbyFeed = ReturnType<typeof createNearbyFeed>
