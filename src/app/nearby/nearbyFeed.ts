import { DataError, data, type NearbySignal, type RadiusMeters, type SliceKey } from '@/data'
import type { GridPoint } from '@/app/nearby/useOrigin'

export type FeedState =
  | { status: 'loading' }
  /** queryKey 标识这批结果对应的查询参数；界面据此区分「换了查询」与「同一查询的刷新」 */
  /** ticket：这次查询的序号（发出时领取，单调递增）；界面据此判断「想加入」的本地状态是否已被更新的结果覆盖（DATA §14.5） */
  | { status: 'ready'; signals: NearbySignal[]; queryKey: string; ticket: number }
  | { status: 'error'; reason: string }

export interface FeedParams {
  visitorId: string
  origin: GridPoint | null
  slice: SliceKey
  radius: RadiusMeters
  demoHidden: boolean
}

const POLL_MS = 15_000
/** 换了查询、新结果迟迟不到（站点模式网络慢）时，过这么久把旧列表换成骨架，免得新切片下挂着上一个切片的信号 */
const STALE_MS = 300
/** 骨架一旦展示，至少停留这么久再换成结果，避免 1–2 帧闪屏（M2-4 C-1） */
const MIN_SKELETON_MS = 300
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
 * 原点或「隐藏演示」变化时重建 / 清理演示信号（demoSync，跨页面挂载只生成一次）；参数变化立即重查；每 15 秒轮询一次，页面隐藏时跳过、回到前台补查。
 * 参数未变的重复 update 不触发查询（StrictMode 双调用、无关重渲染都会合流成一次）。
 * 查询是异步的（DATA §11.1）：每次发起都领一个序号，只有最新一次的结果会落到界面；停止轮询（卸载）后
 * 迟到的结果一律丢弃。换查询时先保留旧列表、结果到了再整体替换（local 模式几乎同步，不闪骨架）；
 * 约 300ms 还没到（站点模式）就先换成骨架。同一查询的定时刷新失败不清空已有列表。
 */
/**
 * onError 只在「后台刷新失败、保留旧列表」时调用，供界面弹轻提示。
 * prepare：每次查询前、演示信号同步之后等它一下（附近页用它恢复本机帖子记录并顺带建演示帖，DATA §27.3），
 * 第一批结果里引用演示帖的信号就带着「来自一篇帖子」，不会晚一拍再撑高一行
 */
export function createNearbyFeed(
  onError: (reason: string) => void,
  prepare?: (params: FeedParams & { origin: GridPoint }) => Promise<void>,
) {
  const simulate = readSimulate()
  const listeners = new Set<() => void>()
  let state: FeedState = { status: 'loading' }
  let params: FeedParams | null = null
  /** 请求序号：只认最新一次 */
  let seq = 0
  /** 轮询是否在跑（页面是否挂着）；停掉后迟到的结果丢弃。StrictMode 的 停→启 之间在途的请求仍有效 */
  let active = false
  /** 后台轮询连续失败只提示一次，某次刷新成功后再复位（同 MeetRoomPage） */
  let pollFailed = false
  /** STALE_MS 真正切出骨架的时刻：用于保底展示 MIN_SKELETON_MS，普通快速查询始终为 0 不延迟 */
  let skeletonShownAt = 0
  let staleTimer: ReturnType<typeof setTimeout> | null = null
  let revealTimer: ReturnType<typeof setTimeout> | null = null

  function clearTimers() {
    if (staleTimer !== null) {
      clearTimeout(staleTimer)
      staleTimer = null
    }
    if (revealTimer !== null) {
      clearTimeout(revealTimer)
      revealTimer = null
    }
  }

  function emit(next: FeedState) {
    state = next
    listeners.forEach((listener) => listener())
  }

  function commit(next: FeedState, ticket: number) {
    if (skeletonShownAt > 0 && state.status === 'loading') {
      const wait = MIN_SKELETON_MS - (Date.now() - skeletonShownAt)
      if (wait > 0) {
        revealTimer = setTimeout(() => {
          revealTimer = null
          if (ticket !== seq || !active) return
          skeletonShownAt = 0
          emit(next)
        }, wait)
        return
      }
    }
    skeletonShownAt = 0
    emit(next)
  }

  function queryKeyOf(p: FeedParams & { origin: GridPoint }) {
    return `${p.slice}|${p.radius}|${p.origin.lat},${p.origin.lng}|${p.demoHidden}`
  }

  async function refresh() {
    const current = params
    if (!current?.origin || simulate === 'loading') return
    const origin = current.origin
    const queryKey = queryKeyOf({ ...current, origin })
    clearTimers()
    const ticket = ++seq
    if (state.status === 'ready' && state.queryKey !== queryKey) {
      staleTimer = setTimeout(() => {
        staleTimer = null
        if (ticket === seq && active && state.status === 'ready' && state.queryKey !== queryKey) {
          skeletonShownAt = Date.now()
          emit({ status: 'loading' })
        }
      }, STALE_MS)
    }
    try {
      if (simulate === 'error') throw new DataError('网络开小差了，请稍后重试')
      // 本机演示同步按需加载；api 构建期常量为 false 时整句剔除，demoSync 不进 api 首包（契约 v1.3-4 §7.4）
      if (import.meta.env.VITE_DATA_MODE !== 'api') {
        const { syncDemo } = await import('@/app/nearby/demoSync')
        await syncDemo(origin, current.demoHidden, current.visitorId)
      }
      if (prepare) await prepare({ ...current, origin })
      if (ticket !== seq || !active) return
      const signals = await data.getNearbySignals(current.visitorId, {
        slice: current.slice,
        origin,
        radiusMeters: current.radius,
      })
      if (ticket !== seq || !active) return
      clearTimers()
      pollFailed = false
      commit({ status: 'ready', signals, queryKey, ticket }, ticket)
    } catch (error) {
      if (ticket !== seq || !active) return
      clearTimers()
      const reason = error instanceof DataError ? error.reason : FALLBACK_REASON
      // DATA §9.4 第 6 步：同一查询已有列表、只是后台刷新失败 → 保留旧列表，用轻提示告知（连续失败只弹一次，成功后复位）；
      // 其余情况（首次加载、换了查询、重试）→ 列表区内联错误，不再弹提示，同一句话不在同屏出现两遍
      if (state.status === 'ready' && state.queryKey === queryKey) {
        if (!pollFailed) onError(reason)
        pollFailed = true
      } else {
        pollFailed = false
        commit({ status: 'error', reason }, ticket)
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
      if (changed) void refresh()
    },
    refresh() {
      void refresh()
    },
    /** 已发出的最新查询序号：之后发出的查询序号都更大 */
    currentTicket(): number {
      return seq
    },
    /** 错误态点「重试」：先回到骨架，让用户看到重试确实在进行 */
    retry() {
      clearTimers()
      skeletonShownAt = 0
      pollFailed = false
      if (state.status === 'error') emit({ status: 'loading' })
      void refresh()
    },
    /** 开始轮询，返回停止函数 */
    start() {
      active = true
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
        clearTimers()
        skeletonShownAt = 0
        active = false
      }
    },
  }
}

export type NearbyFeed = ReturnType<typeof createNearbyFeed>
