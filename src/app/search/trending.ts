import { useEffect, useState } from 'react'
import { data, type SearchTrending } from '@/data'
import { normalizeSearchQuery } from '@/lib/searchText'
import type { SearchHistoryEntry } from '@/app/storage'

/**
 * 搜索探索页的数据（契约 v1.3-4 §4.5）：热榜请求与会话缓存、输入态本机联想。界面在 SearchExplore.tsx。
 */
export type TrendingState = { status: 'loading' } | { status: 'error' } | { status: 'ready'; value: SearchTrending }

/** 会话内缓存：同一访客、同一城市 5 分钟内回到搜索页不再请求（热榜有独立频控，也与服务端缓存同 TTL） */
const TRENDING_TTL_MS = 5 * 60_000
let cache: { key: string; at: number; value: SearchTrending } | null = null


/**
 * blockTick：外壳的拉黑计数并进缓存键——拉黑后回到搜索页立即重取，对方的帖子不会从 5 分钟缓存里冒出来
 * （服务端按查看者剔除，缓存的是剔除后的结果）。
 */
export function useSearchTrending(
  visitorId: string,
  cityId: string | null,
  prepare: () => Promise<void>,
  blockTick = 0,
): TrendingState {
  const key = `${visitorId}|${cityId ?? '_'}|${blockTick}`
  // 渲染期只认键（过期与否交给下面的 effect 判断并重取），过期旧值先顶着，不闪骨架
  const hit = cache && cache.key === key ? cache.value : null
  const [state, setState] = useState<{ key: string; value: TrendingState }>(() => ({
    key,
    value: hit ? { status: 'ready', value: hit } : { status: 'loading' },
  }))
  const current = state.key === key ? state.value : hit ? ({ status: 'ready', value: hit } as const) : ({ status: 'loading' } as const)

  useEffect(() => {
    if (cache && cache.key === key && Date.now() - cache.at < TRENDING_TTL_MS) return
    let alive = true
    // 本机模式先按原点建好演示帖，热榜才有内容（与搜索同一口径）
    void prepare()
      .then(() => data.getSearchTrending(visitorId, { cityId }))
      .then(
        (value) => {
          cache = { key, at: Date.now(), value }
          if (alive) setState({ key, value: { status: 'ready', value } })
        },
        () => {
          if (alive) setState({ key, value: { status: 'error' } })
        },
      )
    return () => {
      alive = false
    }
    // prepare 每次渲染都是新函数，但内部按访客只做一次；这里只按访客与城市重取
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, visitorId, cityId])

  return current
}


const SUGGEST_MAX = 6

/** 输入态联想：本机历史 + 已拉到的热门话题，前缀优先、其次包含；最多 6 条 */
export function suggestionsFor(
  draft: string,
  history: readonly SearchHistoryEntry[],
  trending: SearchTrending | null,
): { kind: 'history' | 'topic'; value: string }[] {
  const q = normalizeSearchQuery(draft).replace(/^#/, '').toLowerCase()
  if (!q) return []
  const pool: { kind: 'history' | 'topic'; value: string }[] = [
    ...history.map((entry) => ({ kind: 'history' as const, value: entry.q })),
    ...(trending?.topics ?? []).map((topic) => ({ kind: 'topic' as const, value: topic.tag })),
  ]
  const seen = new Set<string>()
  const scored: { kind: 'history' | 'topic'; value: string; rank: number }[] = []
  for (const item of pool) {
    const key = `${item.kind}|${item.value.toLowerCase()}`
    if (seen.has(key)) continue
    seen.add(key)
    const lower = item.value.toLowerCase()
    if (lower === q && item.kind === 'history') continue
    const at = lower.indexOf(q)
    if (at < 0) continue
    scored.push({ ...item, rank: at === 0 ? 0 : 1 })
  }
  return scored
    .sort((a, b) => a.rank - b.rank)
    .slice(0, SUGGEST_MAX)
    .map(({ kind, value }) => ({ kind, value }))
}

