import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { DataError, data, type PostView } from '@/data'
import { restoreLocalPostsOnce } from '@/app/plaza/localPosts'
import { listKey, plazaSession, syncDemoPosts, type PlazaFilters } from '@/app/plaza/plazaSession'

/** 换筛选后约 300ms 新结果还没到，才把旧列表换成骨架（本机几乎同步，不闪） */
const SLOW_MS = 300
/** C3：广场后台检查新帖的静默轮询间隔（ms） */
const NEW_POSTS_POLL_MS = 45_000

/** 仅开发环境：?simulate=error 用于审查错误态，生产构建恒为 false */
function simulateError(): boolean {
  return import.meta.env.DEV && new URLSearchParams(window.location.search).get('simulate') === 'error'
}

function reasonOf(error: unknown): string {
  return error instanceof DataError ? error.reason : '网络开小差了，请稍后重试'
}

/**
 * code-v1.1-7 M-3：命中会话缓存返回时合并新第一页与已翻过的后续页，保留已加载页及游标，避免滚动恢复错位。
 */
function mergeFirstPage(fresh: PostView[], existing: PostView[]): PostView[] {
  const seen = new Set(fresh.map((item) => item.id))
  return [...fresh, ...existing.filter((item) => !seen.has(item.id))]
}

export interface PlazaFeedQuery {
  visitorId: string
  filters: PlazaFilters
  demoHidden: boolean
  /** 演示帖按哪个城市建（demoPostCityOf）；原点未就绪为 null */
  demoCityId: string | null
  /** 外部失效信号（拉黑、关注变化、刚发了帖）：数字变了等同 refresh() */
  epoch: string
}

export type PlazaFeedStatus = 'loading' | 'error' | 'ready'

export interface PlazaFeed {
  items: PostView[]
  /** 下一页游标（DATA §20.1）；local 恒为 null */
  nextCursor: string | null
  status: PlazaFeedStatus
  /** status = error 时的原因 */
  reason: string
  /** 正在取下一页 */
  loadingMore: boolean
  /** 下一页没取到（列表保留，给「重试」） */
  moreError: string | null
  /** 已有列表、正在重取第一页（筛选不变的刷新） */
  refreshing: boolean
  /** 取下一页：没有游标、正在取或列表未就绪时为空操作；结果按 id 去重后追加 */
  loadMore: () => void
  /** 重取第一页并整体替换；作废在途请求（含下一页） */
  refresh: () => void
  /** 就地改列表（同感等），同时改会话里记着的那份，从详情回来不闪回旧数 */
  patch: (update: (items: PostView[]) => PostView[]) => void
  /** C3：后台检查到的新帖数量（> 0 时广场顶部展示「有 N 条新帖」胶囊） */
  pendingNewCount: number
  /** C3：点击「N 条新帖」胶囊后立即合并到列表顶部，零额外网络请求 */
  applyPendingNewPosts: () => void
  /** C3：手动/可见性恢复时静默检查是否有新帖 */
  checkForNewPosts: () => Promise<number>
}

const EMPTY: PostView[] = []

/**
 * 广场列表（DATA §40.2、V1.2-3 P1）：第一页 + nextCursor 翻页 + 下拉刷新。
 * 修复 code-v1.1-7 M-2（换筛选窗口期禁止带旧游标 loadMore，被作废请求不重置新加载锁）
 * 与 M-3（命中缓存返回保留已翻页与游标）。
 */
export function usePlazaFeed(query: PlazaFeedQuery): PlazaFeed {
  const { visitorId, filters, demoHidden, demoCityId, epoch } = query
  const key = listKey(filters, demoHidden, visitorId)
  const cached = plazaSession.lastList?.key === key ? plazaSession.lastList : null
  const [state, setState] = useState<{
    key: string
    items: PostView[]
    nextCursor: string | null
    status: PlazaFeedStatus
    reason: string
  }>(() =>
    simulateError()
      ? { key, items: EMPTY, nextCursor: null, status: 'error', reason: '网络开小差了，请稍后重试' }
      : cached
        ? { key, items: cached.items, nextCursor: cached.nextCursor ?? null, status: 'ready', reason: '' }
        : { key, items: EMPTY, nextCursor: null, status: 'loading', reason: '' },
  )
  const [loadingMore, setLoadingMore] = useState(false)
  const [moreError, setMoreError] = useState<string | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [refreshTick, setRefreshTick] = useState(0)
  /** C3：静默轮询发现的新第一页缓存与新增条数（仅当前筛选 key 有效） */
  const [pendingNew, setPendingNew] = useState<{
    key: string
    items: PostView[]
    nextCursor: string | null
    count: number
  } | null>(null)
  const ticket = useRef(0)
  const loadingMoreRef = useRef(false)
  const checkingNewRef = useRef(false)
  const prevRef = useRef<{ key: string; epoch: string; refreshTick: number } | null>(null)

  // 第一页：进入、筛选变化、外部失效、refresh()
  useEffect(() => {
    const prev = prevRef.current
    const forceReplace =
      prev !== null && (prev.refreshTick !== refreshTick || prev.epoch !== epoch || prev.key !== key)
    prevRef.current = { key, epoch, refreshTick }

    const mine = ++ticket.current
    const alive = () => ticket.current === mine
    loadingMoreRef.current = false
    const slow = setTimeout(() => {
      if (alive()) setState((prevState) => ({ ...prevState, status: 'loading' }))
    }, SLOW_MS)
    const load = simulateError()
      ? Promise.reject(new DataError('网络开小差了，请稍后重试'))
      : restoreLocalPostsOnce(visitorId).then(() => {
          syncDemoPosts(demoCityId, demoHidden)
          return data.listPosts(visitorId, {
            tab: filters.tab,
            cityId: filters.tab === 'local' ? filters.cityId : undefined,
            category: filters.category,
            sort: filters.tab === 'local' ? filters.sort : undefined,
          })
        })
    load
      .then(
        (page) => {
          if (!alive()) return
          const sessionCached = plazaSession.lastList?.key === key ? plazaSession.lastList : null
          const shouldPreservePages = !forceReplace && sessionCached !== null && sessionCached.items.length > page.items.length
          const mergedItems = shouldPreservePages ? mergeFirstPage(page.items, sessionCached.items) : page.items
          const nextCursor = shouldPreservePages ? (sessionCached.nextCursor ?? page.nextCursor) : page.nextCursor
          plazaSession.lastList = { key, tab: filters.tab, items: mergedItems, nextCursor }
          setMoreError(null)
          setLoadingMore(false)
          setPendingNew(null)
          setState({ key, items: mergedItems, nextCursor, status: 'ready', reason: '' })
        },
        (error: unknown) => {
          if (alive()) setState((prevState) => ({ ...prevState, key, status: 'error', reason: reasonOf(error) }))
        },
      )
      .finally(() => {
        clearTimeout(slow)
        if (alive()) setRefreshing(false)
      })
    return () => {
      clearTimeout(slow)
      // 作废：之后回来的第一页与下一页都不再落地
      if (ticket.current === mine) ticket.current += 1
      loadingMoreRef.current = false
    }
  }, [visitorId, demoCityId, demoHidden, filters.tab, filters.cityId, filters.category, filters.sort, key, epoch, refreshTick])

  const latest = useRef(state)
  const pendingNewRef = useRef(pendingNew)
  useLayoutEffect(() => {
    latest.current = state
    pendingNewRef.current = pendingNew
  })

  const loadMore = useCallback(() => {
    const current = latest.current
    // M-2：仅当 state.key 与当前筛选 key 完全匹配时才允许取下一页，防止换筛选瞬间带旧游标发请求
    if (
      current.key !== key ||
      current.status !== 'ready' ||
      current.nextCursor === null ||
      loadingMoreRef.current
    ) {
      return
    }
    const mine = ticket.current
    const cursor = current.nextCursor
    loadingMoreRef.current = true
    setLoadingMore(true)
    setMoreError(null)
    data
      .listPosts(visitorId, {
        tab: filters.tab,
        cityId: filters.tab === 'local' ? filters.cityId : undefined,
        category: filters.category,
        sort: filters.tab === 'local' ? filters.sort : undefined,
        cursor,
      })
      .then(
        (page) => {
          if (ticket.current !== mine) return
          setState((prev) => {
            if (prev.key !== key) return prev
            const ids = new Set(prev.items.map((item) => item.id))
            const items = [...prev.items, ...page.items.filter((item) => !ids.has(item.id))]
            plazaSession.lastList = { key: prev.key, tab: filters.tab, items, nextCursor: page.nextCursor }
            return { ...prev, items, nextCursor: page.nextCursor }
          })
        },
        (error: unknown) => {
          if (ticket.current === mine) setMoreError(reasonOf(error))
        },
      )
      .finally(() => {
        // M-2：仅最新有效请求可释放锁，避免被作废请求提前解除新筛选的加载锁
        if (ticket.current === mine) {
          loadingMoreRef.current = false
          setLoadingMore(false)
        }
      })
  }, [visitorId, filters.tab, filters.cityId, filters.category, filters.sort, key])

  const refresh = useCallback(() => {
    setRefreshing(latest.current.status === 'ready')
    setPendingNew(null)
    // 失败后重试：立即换成骨架（与原先「重试」一致）；已有列表的刷新保留旧列表
    setState((prev) => (prev.status === 'error' ? { ...prev, status: 'loading' } : prev))
    setRefreshTick((tick) => tick + 1)
  }, [])

  // C3：静默检查当前筛选下是否有更新的帖子（严格比对 id 与创建时间，不因推荐洗牌误报）
  const checkForNewPosts = useCallback(async (): Promise<number> => {
    const current = latest.current
    if (
      checkingNewRef.current ||
      current.key !== key ||
      current.status !== 'ready' ||
      current.items.length === 0 ||
      simulateError()
    ) {
      return 0
    }
    const mine = ticket.current
    checkingNewRef.current = true
    try {
      const page = await data.listPosts(visitorId, {
        tab: filters.tab,
        cityId: filters.tab === 'local' ? filters.cityId : undefined,
        category: filters.category,
        sort: filters.tab === 'local' ? filters.sort : undefined,
      })
      if (ticket.current !== mine) return 0
      const nowItems = latest.current.items
      const existingIds = new Set(nowItems.map((item) => item.id))
      let newestCreatedAt = ''
      for (const item of nowItems) {
        if (item.createdAt > newestCreatedAt) newestCreatedAt = item.createdAt
      }
      const freshItems = page.items.filter(
        (item) => !existingIds.has(item.id) && (!newestCreatedAt || item.createdAt > newestCreatedAt),
      )
      if (freshItems.length > 0) {
        setPendingNew({ key, items: page.items, nextCursor: page.nextCursor, count: freshItems.length })
        return freshItems.length
      }
      return 0
    } catch {
      return 0
    } finally {
      checkingNewRef.current = false
    }
  }, [visitorId, filters.tab, filters.cityId, filters.category, filters.sort, key])

  const applyPendingNewPosts = useCallback(() => {
    // code-v1.4-6b M-2：从 ref 同步读取待合并页，避免在 setPendingNew 更新器内部嵌套 setState 或改模块副作用
    const pending = pendingNewRef.current
    if (!pending || pending.key !== key) return
    pendingNewRef.current = null
    setPendingNew(null)
    setState((prev) => {
      if (prev.key !== key || prev.status !== 'ready') return prev
      const merged = mergeFirstPage(pending.items, prev.items)
      const nextCursor = prev.nextCursor ?? pending.nextCursor
      plazaSession.lastList = { key, tab: filters.tab, items: merged, nextCursor }
      return { ...prev, items: merged, nextCursor }
    })
  }, [key, filters.tab])

  useEffect(() => {
    if (state.status !== 'ready' || state.key !== key) return
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void checkForNewPosts()
    }, NEW_POSTS_POLL_MS)
    const onVisible = () => {
      if (document.visibilityState === 'visible') void checkForNewPosts()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [state.status, state.key, key, checkForNewPosts])

  const patch = useCallback((update: (items: PostView[]) => PostView[]) => {
    setState((prev) => (prev.status === 'ready' ? { ...prev, items: update(prev.items) } : prev))
    if (plazaSession.lastList) plazaSession.lastList = { ...plazaSession.lastList, items: update(plazaSession.lastList.items) }
  }, [])

  // 渲染期同步兜底（M-2）：换筛选后新第一页尚未回来前把 nextCursor 视为 null，避免哨兵误触发
  const keyMatches = state.key === key
  return {
    items: state.status === 'ready' ? state.items : EMPTY,
    nextCursor: state.status === 'ready' && keyMatches ? state.nextCursor : null,
    status: state.status,
    reason: state.reason,
    loadingMore: keyMatches ? loadingMore : false,
    moreError: keyMatches ? moreError : null,
    refreshing,
    loadMore,
    refresh,
    patch,
    pendingNewCount: pendingNew && pendingNew.key === key ? pendingNew.count : 0,
    applyPendingNewPosts,
    checkForNewPosts,
  }
}
