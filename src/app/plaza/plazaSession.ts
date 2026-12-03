import type { VirtualItem } from '@tanstack/react-virtual'
import type { PlazaFeedTab, PostCategory, PostView } from '@/data'
import { clearDemoPosts, ensureDemoPosts } from '@/demo'
import { snapToGrid } from '@/lib/grid'
import { nearestCity } from '@/lib/places'
import { getDataMode } from '@/app/dataMode'

/**
 * 广场的会话内记忆（只在内存，刷新即清）：筛选条件、上一次的列表、从哪张卡片点进详情。
 * 从详情返回时列表立刻有内容，滚动位置与焦点回到那张卡片。
 */
export type PostSort = 'latest' | 'hot'

export interface PlazaFilters {
  tab: PlazaFeedTab
  /** null = 全部城市 */
  cityId: string | null
  /** 内容分区（契约 v1.3-4 §1.1）；null = 全部分区。V1.3-4 起替代原切片筛选 */
  category: PostCategory | null
  sort: PostSort
}

export const plazaSession: {
  filters: PlazaFilters | null
  /** 用户自己改过城市：之后原点变了也不再跟着改 */
  cityTouched: boolean
  lastList: {
    key: string
    tab: PlazaFeedTab
    items: PostView[]
    /** 下一页游标（DATA §40.2）；local 恒为 null */
    nextCursor?: string | null
  } | null
  /** 点进详情的那张卡片与当时的滚动位置；回到列表用掉即清 */
  returnTo: { postId: string; scrollY: number; cardTop?: number } | null
  /** 虚拟列表离开时的实测布局（DATA §40.3）：回来按它排，滚动位置精确落回 */
  feedLayout: { key: string; layout: 'masonry' | 'grid'; viewport: number; items: VirtualItem[] } | null
} = {
  filters: null,
  cityTouched: false,
  lastList: null,
  returnTo: null,
  feedLayout: null,
}

export function listKey(filters: PlazaFilters, demoHidden: boolean, visitorId: string): string {
  const cityKey = filters.tab === 'local' ? (filters.cityId ?? '*') : '-'
  const sortKey = filters.tab === 'local' ? filters.sort : 'auto'
  return `${visitorId}|${filters.tab}|${cityKey}|${filters.category ?? '*'}|${sortKey}|${demoHidden ? 'nodemo' : 'demo'}`
}

/** 退出登录、切换账号、注销完成、身份失效或拉黑时清理广场会话缓存（CODE P1-1） */
export function resetPlazaSession(options?: { keepFilters?: boolean }): void {
  plazaSession.lastList = null
  plazaSession.returnTo = null
  plazaSession.feedLayout = null
  if (!options?.keepFilters) {
    plazaSession.filters = null
    plazaSession.cityTouched = false
  }
}

/** 关注关系变更时仅使「关注流」列表缓存失效 */
export function invalidateFollowingCache(): void {
  if (plazaSession.lastList?.tab === 'following') {
    plazaSession.lastList = null
  }
}

/**
 * 演示帖与当前城市、「隐藏演示数据」开关同步（DATA §20.3）：ensureDemoPosts 本身幂等，同城重复调用不重建；
 * 隐藏时清掉。附近页与广场共用 gs.demoHidden。
 */
export function syncDemoPosts(cityId: string | null, hidden: boolean): void {
  if (getDataMode() === 'api') return
  if (hidden) clearDemoPosts()
  else ensureDemoPosts({ cityId })
}

/**
 * 演示帖建在哪个城市（DATA §27.3）：与数据层生成引用演示帖的演示信号同一套规则——原点吸附 100m 后 nearestCity，
 * 取不到按上海。附近页、广场、详情页都用它，三处建出的演示帖一致：从信号点进原帖不会因为城市分界线附近
 * 两边算出不同城市、详情页重建演示帖而显示「帖子不存在」（code 审查 S-2）。
 * 广场「同城」筛选的缺省值另用 origin.city，不受影响。
 */
export function demoPostCityOf(origin: { lat: number; lng: number }): string {
  const point = snapToGrid(origin.lat, origin.lng, 100)
  return nearestCity(point.lat, point.lng)?.id ?? 'sh'
}

/**
 * 附近页同步演示数据时顺带建演示帖（DATA §27.3）：引用演示帖的演示信号要读得到原帖。
 * 用户在广场改过城市就不动（plazaSession.cityTouched），引用可能读成 null，可接受。
 */
export function syncDemoPostsForNearby(origin: { lat: number; lng: number }, hidden: boolean): void {
  if (getDataMode() === 'api' || plazaSession.cityTouched) return
  syncDemoPosts(demoPostCityOf(origin), hidden)
}
